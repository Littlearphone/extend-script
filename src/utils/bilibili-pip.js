// B 站：切到别的窗口/标签页时，正在播放的视频自动进画中画（PiP）。
//
// 走 **B 站播放器自己的画中画按钮**（`.bpx-player-ctrl-pip`，控制条上 title="画中画" 那个），
// 不直接调用原生 requestPictureInPicture —— 让 B 站完整的进入流程生效，弹出来的就是
// B 站自己的画中画窗口。只有页面上完全找不到这个按钮时，才退回原生 API。
//
// 多个窗口都在播时"以最后一次切换为准"：每个窗口各自是独立的脚本实例，
// 进 PiP 的窗口通过 BroadcastChannel + localStorage 广播"现在是我"，
// 其它正在 PiP 的窗口收到后主动退出自己的 PiP。
import { logger } from './logger.js'

const CHANNEL_NAME = 'nihility-bilibili-pip'
const STORAGE_KEY = 'nihility-bilibili-pip-owner'
const INSTALL_FLAG = '__nihilityAutoPiPInstalled'
const AWAY_SETTLE_MS = 120
const ENTER_WAIT_MS = 1500

function getPageWindow() {
  return typeof unsafeWindow === 'undefined' ? window : unsafeWindow
}

// 找出当前这个窗口里"正在播"的那个 video。忽略小窗推荐位里的预览视频，
// 多个候选时取可见面积最大的（主播放器）。
function pickPlayingVideo(doc) {
  let best = null
  let bestArea = 0
  for (const video of doc.querySelectorAll('video')) {
    if (!video.isConnected) continue
    if (video.closest('#hot_module_player')) continue
    if (video.disablePictureInPicture) continue
    if (video.paused || video.ended) continue
    if (video.readyState < 2) continue
    let area = 1
    try {
      const rect = video.getBoundingClientRect()
      area = Math.max(rect.width, 1) * Math.max(rect.height, 1)
    } catch (error) { /* 忽略 */ }
    if (!best || area > bestArea) {
      best = video
      bestArea = area
    }
  }
  return best
}

// B 站播放器控制条上的画中画按钮。优先在 main video 所属的播放器容器里找，
// 避免同页其它播放器（推荐位/广告）的按钮抢到。
function findBilibiliPipButton(doc, video) {
  let scope = null
  try {
    scope = video?.closest('.bpx-player-container, [class*="bpx-player-container"], #bilibili-player, [class*="player-container"]')
  } catch (error) { /* 忽略 */ }
  const local = scope?.querySelector?.('.bpx-player-ctrl-pip')
  if (local) return local
  return doc.querySelector('.bpx-player-ctrl-pip')
}

export function installAutoPictureInPicture() {
  const win = getPageWindow()
  // 只在顶层窗口装：iframe 里多半是广告/嵌入页，不该抢着进画中画
  try {
    if (win.top !== win) return
  } catch (error) {
    return
  }
  if (win[INSTALL_FLAG]) return
  win[INSTALL_FLAG] = true

  const doc = win.document
  const windowTag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  let ownsPip = false
  let entering = false
  let awayTimer = 0
  let warned = false
  let lastMethod = ''
  let mediaSessionArmed = false

  let channel = null
  try {
    if (typeof win.BroadcastChannel === 'function') channel = new win.BroadcastChannel(CHANNEL_NAME)
  } catch (error) { /* 没 BroadcastChannel 就退回 storage 事件 */ }

  function documentPipWindow() {
    try {
      return win.documentPictureInPicture?.window || null
    } catch (error) {
      return null
    }
  }

  function isPipActive() {
    if (doc.pictureInPictureElement) return true
    if (documentPipWindow()) return true
    // B 站自己的画中画状态（原生/Document PiP 时它也会加这个类；自绘小窗也存在这里）
    return !!doc.querySelector('.bpx-player-ctrl-pip.bpx-state-entered')
  }

  function claim() {
    ownsPip = true
    try { channel?.postMessage({ type: 'pip-claim', owner: windowTag }) } catch (error) { /* 忽略 */ }
    try { win.localStorage.setItem(STORAGE_KEY, windowTag) } catch (error) { /* 忽略 */ }
  }

  async function exitOwnPip() {
    ownsPip = false
    try {
      if (doc.pictureInPictureElement) {
        await doc.exitPictureInPicture()
        return
      }
      const pipWindow = documentPipWindow()
      if (pipWindow) {
        pipWindow.close()
        return
      }
      // B 站自绘的画中画小窗：再点一次它的按钮收起
      const button = doc.querySelector('.bpx-player-ctrl-pip.bpx-state-entered')
      if (button) button.click()
    } catch (error) { /* 忽略 */ }
  }

  // 别的窗口刚进了 PiP：如果本窗口正占着 PiP，让位（以最后一次切换为准）
  function yieldTo(owner) {
    if (!owner || owner === windowTag) return
    if (!ownsPip) return
    logger.debug('自动画中画：让位给最后切换的窗口')
    exitOwnPip()
  }

  if (channel) {
    channel.onmessage = event => {
      if (event?.data?.type === 'pip-claim') yieldTo(event.data.owner)
    }
  }
  win.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY && event.newValue) yieldTo(event.newValue)
  })

  // 本窗口进/出原生视频 PiP
  doc.addEventListener('enterpictureinpicture', () => { claim() }, true)
  doc.addEventListener('leavepictureinpicture', () => {
    if (ownsPip && !isPipActive()) ownsPip = false
  }, true)

  // Document PiP（B 站若用这套弹窗）的进入/关闭
  try {
    const dpip = win.documentPictureInPicture
    dpip?.addEventListener?.('enter', () => {
      claim()
      try { dpip.window?.addEventListener('pagehide', () => { if (ownsPip) ownsPip = false }, { once: true }) } catch (error) { /* 忽略 */ }
    })
  } catch (error) { /* 忽略 */ }

  // 原生自动画中画属性：让浏览器在"页面被切走/被遮挡"时主动找我们。
  // 关键是同时注册了 mediaSession 的 enterpictureinpicture 处理器 —— 浏览器触发时会
  // 带上 Picture-in-Picture request token，这时不需要用户手势也能 requestPictureInPicture。
  function armVideos() {
    for (const video of doc.querySelectorAll('video')) {
      try {
        if (!video.autoPictureInPicture) video.autoPictureInPicture = true
      } catch (error) { /* 忽略 */ }
    }
  }
  armVideos()
  const armTimer = win.setInterval(armVideos, 1000)
  win.addEventListener('pagehide', () => win.clearInterval(armTimer), { once: true })

  // 浏览器（Chrome 134+ / 对应 Edge）自动触发画中画时调这个处理器。浏览器给的请求令牌让
  // 不需要"刚点过页面"也能进 PiP —— 这就是之前"必须先点一次暂停再点播放"的根源。
  async function handleMediaSessionPip(details) {
    const reason = details?.reason === 'contentoccluded' ? '页面被切走（浏览器自动画中画）' : '浏览器请求进入画中画'
    if (isPipActive()) return
    const video = pickPlayingVideo(doc)
    if (!video) return
    const button = findBilibiliPipButton(doc, video)
    if (button && typeof button.click === 'function') {
      button.click()
      lastMethod = 'bilibili-button'
      if (await waitForPip(ENTER_WAIT_MS)) {
        if (!ownsPip) claim()
        watchDocumentPipWindow()
        logger.debug(`自动画中画：${reason} → 通过 B 站画中画按钮进入`)
      } else {
        logger.debug(`自动画中画：${reason} → 点了 B 站按钮但没有进入`)
      }
      return
    }
    try {
      await video.requestPictureInPicture()
      lastMethod = 'native-fallback'
      if (!ownsPip) claim()
      logger.debug(`自动画中画：${reason} → 没有 B 站按钮，退回原生 PiP`)
    } catch (error) {
      logger.debug('自动画中画：浏览器自动进入失败', error)
    }
  }

  try {
    const session = win.navigator?.mediaSession
    if (session && typeof session.setActionHandler === 'function') {
      session.setActionHandler('enterpictureinpicture', details => { handleMediaSessionPip(details) })
      mediaSessionArmed = true
      logger.debug('自动画中画：已注册 mediaSession enterpictureinpicture（浏览器可免手势触发）')
    }
  } catch (error) {
    mediaSessionArmed = false
    logger.debug('自动画中画：浏览器不支持 mediaSession enterpictureinpicture', error)
  }

  async function waitForPip(timeoutMs) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (isPipActive()) return true
      await new Promise(resolve => win.setTimeout(resolve, 80))
    }
    return isPipActive()
  }

  async function enterPip(reason) {
    if (entering) return
    if (isPipActive()) return
    const video = pickPlayingVideo(doc)
    if (!video) return
    entering = true
    try {
      const button = findBilibiliPipButton(doc, video)
      if (button && typeof button.click === 'function') {
        // 走 B 站自己的画中画按钮：它内部该初始化什么、弹什么窗口，由它自己决定
        button.click()
        lastMethod = 'bilibili-button'
        if (await waitForPip(ENTER_WAIT_MS)) {
          if (!ownsPip) claim()
          watchDocumentPipWindow()
          logger.debug(`自动画中画：通过 B 站画中画按钮进入（${reason}）`)
        } else {
          logger.debug(`自动画中画：点了 B 站画中画按钮，但没有观察到 PiP 状态变化（${reason}）`)
        }
        return
      }

      // 页面上没有 B 站的画中画按钮（老播放器/未知页面）才退回原生 API
      if (typeof video.requestPictureInPicture !== 'function') return
      await video.requestPictureInPicture()
      lastMethod = 'native-fallback'
      logger.debug(`自动画中画：没有 B 站按钮，退回原生 PiP（${reason}）`)
    } catch (error) {
      // 浏览器要求调用当下有用户激活；不满足就安静放弃（同一次会话只提示一次）
      if (error?.name === 'NotAllowedError') {
        if (!warned) {
          warned = true
          logger.warn('自动画中画没能进入（NotAllowedError）：浏览器要求调用时有用户手势，这是浏览器限制')
        }
      } else {
        logger.debug('自动画中画：这次没进', error)
      }
    } finally {
      entering = false
    }
  }

  function watchDocumentPipWindow() {
    const pipWindow = documentPipWindow()
    if (!pipWindow || pipWindow.__nihilityPipWatched) return
    pipWindow.__nihilityPipWatched = true
    try {
      pipWindow.addEventListener('pagehide', () => { if (ownsPip) ownsPip = false }, { once: true })
    } catch (error) { /* 忽略 */ }
  }

  function onAway(reason) {
    if (isPipActive()) return
    win.clearTimeout(awayTimer)
    // 稍等一下：如果只是点到页面里的 iframe，hasFocus 还是 true，会在这里被拦掉
    awayTimer = win.setTimeout(() => {
      awayTimer = 0
      if (doc.visibilityState === 'visible' && doc.hasFocus()) return
      enterPip(reason)
    }, AWAY_SETTLE_MS)
  }

  function onReturn() {
    win.clearTimeout(awayTimer)
    awayTimer = 0
    if (!ownsPip) return
    exitOwnPip()
  }

  win.addEventListener('blur', () => onAway('切换到其它窗口'))
  win.addEventListener('focus', onReturn)
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') {
      onAway('切到后台标签页')
    } else {
      onReturn()
    }
  })

  // 调试快照（测试/排查用，只读）
  win.__nihilityAutoPipDebug = () => ({ ownsPip, entering, lastMethod, active: isPipActive(), mediaSessionArmed })

  logger.debug('自动画中画已安装（走 B 站播放器自己的画中画按钮）')
}
