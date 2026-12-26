// B 站：切换到别的窗口/标签页导致页面被切走或遮挡时，正在播放的视频自动进画中画（PiP）。
//
// 触发条件只有"页面真的 hidden"（visibilitychange → hidden，或浏览器自动画中画通过
// MediaSession 的 enterpictureinpicture 请求）。
// **不监听 window.blur**：其它程序弹个窗、点一下别的窗口导致的短暂失焦不算切换窗口，
// 不能因此弹出画中画（用户实报的误触发）。
//
// 走 **B 站播放器自己的画中画按钮**（`.bpx-player-ctrl-pip`，控制条上 title="画中画" 那个），
// 绝不直接调用原生 requestPictureInPicture —— 否则弹出的就是浏览器原生视频 PiP，不是 B 站
// 自己的（Rich / Document）画中画窗口。找不到按钮就等它恢复，实在没有就放弃，不退原生。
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
  // 这一轮 hidden 里浏览器是否已经通过 MediaSession 自动画中画请求过（只对当前这一轮有效）。
  // 不能用"最近 3 秒调用过"来去重：切回来后再快速切走会被误判成浏览器已处理而永远不触发。
  let mediaRequestedThisHide = false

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
    // 只认浏览器里真正存在的 PiP（原生 video PiP / Document PiP）。
    // 不再把 B 站按钮的 .bpx-state-entered 当判据：B 站自己的 UI 状态在网页全屏 + PiP
    // 往返后可能残留/错乱，类名还在不代表浏览器真的在画中画里，信它会让下次永远不进。
    if (doc.pictureInPictureElement) return true
    return !!documentPipWindow()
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
      // 原生退出后按钮类名可能还在过渡态：不要在这种情况下再点按钮（那是 toggle，可能把播放器点坏）。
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

  // 不再给 <video> 设 autoPictureInPicture 属性、也不在普通 window.blur 上触发：
  // 别的程序弹个窗口/被点一下只是让浏览器"失焦"，标签页仍然是可见的，那不是切换窗口。
  // 只有页面真的 hidden（切标签、最小化、被别的窗口完全遮挡）才进画中画。
  // 浏览器（Chrome 134+ / 对应 Edge）自动画中画时调这个处理器。浏览器给的请求令牌让
  // 不需要"刚点过页面"也能进 PiP —— 这就是之前"必须先点一次暂停再点播放"的根源。
  // Rich PiP 关闭/恢复时播放器和按钮可能短暂不在主文档里。不能因为这一下找不到按钮就
  // 退回原生 requestPictureInPicture（那会弹浏览器原生视频 PiP）；等按钮恢复后再点它。
  async function waitForBilibiliPipButton(timeoutMs) {
    const deadline = Date.now() + timeoutMs
    while (true) {
      const video = pickPlayingVideo(doc) || doc.querySelector('video')
      const button = video ? findBilibiliPipButton(doc, video) : doc.querySelector('.bpx-player-ctrl-pip')
      if (button?.isConnected) return button
      if (Date.now() >= deadline) return null
      await new Promise(resolve => win.setTimeout(resolve, 60))
    }
  }

  async function handleMediaSessionPip(details) {
    if (doc.visibilityState === 'hidden') mediaRequestedThisHide = true
    const reason = details?.reason === 'contentoccluded' ? '页面被切走（浏览器自动画中画）' : '浏览器请求进入画中画'
    if (isPipActive()) return
    const video = pickPlayingVideo(doc)
    if (!video) return
    // 按钮在时同步点击，不能先 await：MediaSession 的 Picture-in-Picture request token
    // 需要在这次 handler 调用的任务里立刻消费掉。
    let button = findBilibiliPipButton(doc, video)
    if (!button) button = await waitForBilibiliPipButton(800)
    if (!button) {
      logger.debug(`自动画中画：${reason} → 找不到 B 站画中画按钮，放弃（不会退原生 PiP）`)
      return
    }
    button.click()
    lastMethod = 'bilibili-button'
    if (await waitForPip(ENTER_WAIT_MS)) {
      if (!ownsPip) claim()
      watchDocumentPipWindow()
      logger.debug(`自动画中画：${reason} → 通过 B 站画中画按钮进入`)
    } else {
      logger.debug(`自动画中画：${reason} → 点了 B 站按钮但没有进入`)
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
      // 只走 B 站自己的画中画按钮。按钮暂时被 Rich PiP 的恢复流程移走就等它回来；
      // 找不到就放弃，绝不直接用 video.requestPictureInPicture() 弹原生视频 PiP。
      let button = findBilibiliPipButton(doc, video)
      if (!button) button = await waitForBilibiliPipButton(800)
      if (!button) {
        logger.debug(`自动画中画：没有找到 B 站画中画按钮，放弃（${reason}）`)
        return
      }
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

  // 只在页面真的隐藏后（visibilitychange → hidden）才尝试；没有任何基于 blur 的触发。
  function onHidden(reason) {
    // 新一轮隐藏：清掉上一轮的"浏览器已处理"标记，否则快速切回再切走会被误跳过
    mediaRequestedThisHide = false
    if (isPipActive()) return
    win.clearTimeout(awayTimer)
    awayTimer = win.setTimeout(() => {
      awayTimer = 0
      if (doc.visibilityState !== 'hidden') return
      // 浏览器（MediaSession handler）已经为这一轮隐藏请求过，别再点一次按钮
      if (mediaRequestedThisHide) return
      enterPip(reason)
    }, AWAY_SETTLE_MS)
  }

  function onReturn() {
    win.clearTimeout(awayTimer)
    awayTimer = 0
    mediaRequestedThisHide = false
    if (!ownsPip) return
    // 不能在 focus 或 hidden→visible 的半路里退：B 站把 video 挪进了 Document PiP 窗口，
    // 那时就 close 会把页面留在"video 已经搬走"的黑屏状态。等页面真的可见、再给浏览器/
    // B 站自己的恢复逻辑一点时间；只有还占着 PiP 才由我们收尾。
    win.setTimeout(() => {
      if (doc.visibilityState !== 'visible') return
      if (!ownsPip) return
      exitOwnPip()
    }, 80)
  }

  // 不再监听 window.focus：PiP 窗口关闭/弹出时 page 也可能收到 focus，那时页面还是 hidden 或
  // 正在恢复，提前退出会打断 B 站的恢复，留下黑屏。
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') {
      onHidden('页面切到后台/被遮挡')
    } else {
      onReturn()
    }
  })

  // 调试快照（测试/排查用，只读）
  win.__nihilityAutoPipDebug = () => ({ ownsPip, entering, lastMethod, active: isPipActive(), mediaSessionArmed, mediaRequestedThisHide })

  logger.debug('自动画中画已安装（走 B 站播放器自己的画中画按钮）')
}
