// B 站：切到别的窗口时，正在播放的视频自动进画中画（PiP）。
//
// 两套机制一起用：
//   1) 给 <video> 打开原生 autoPictureInPicture 属性 —— 切标签页/最小化时由浏览器
//      自己进 PiP，最可靠，不依赖脚本的调用时机；
//   2) 监听 window.blur（切到别的桌面窗口）时主动调 requestPictureInPicture()。
//      注意：Chromium 要求调用当下有"瞬时用户激活"，隔了很久再切窗口可能被拒
//      （NotAllowedError）——这是浏览器限制，脚本这边只能尝试并只告警一次。
//
// 多个窗口都在播时"以最后一次切换为准"：每个窗口各自是独立的脚本实例，
// 进 PiP 的窗口通过 BroadcastChannel + localStorage 广播"现在是我"，
// 其它正在 PiP 的窗口收到后主动退出自己的 PiP。
import { logger } from './logger.js'

const CHANNEL_NAME = 'nihility-bilibili-pip'
const STORAGE_KEY = 'nihility-bilibili-pip-owner'
const INSTALL_FLAG = '__nihilityAutoPiPInstalled'
const AWAY_SETTLE_MS = 120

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

  let channel = null
  try {
    if (typeof win.BroadcastChannel === 'function') channel = new win.BroadcastChannel(CHANNEL_NAME)
  } catch (error) { /* 没 BroadcastChannel 就退回 storage 事件 */ }

  // 打开原生自动画中画：切标签/最小化时浏览器自己进 PiP（比脚本调用更稳）
  function armVideos() {
    for (const video of doc.querySelectorAll('video')) {
      try {
        if (!video.autoPictureInPicture) video.autoPictureInPicture = true
      } catch (error) { /* 个别 video 不许就算了 */ }
    }
  }
  armVideos()
  const armTimer = win.setInterval(armVideos, 1000)
  win.addEventListener('pagehide', () => win.clearInterval(armTimer), { once: true })

  function claim() {
    ownsPip = true
    try { channel?.postMessage({ type: 'pip-claim', owner: windowTag }) } catch (error) { /* 忽略 */ }
    try { win.localStorage.setItem(STORAGE_KEY, windowTag) } catch (error) { /* 忽略 */ }
  }

  // 别的窗口刚进了 PiP：如果本窗口正占着 PiP，让位（以最后一次切换为准）
  function yieldTo(owner) {
    if (!owner || owner === windowTag) return
    if (!ownsPip && !doc.pictureInPictureElement) return
    ownsPip = false
    if (doc.pictureInPictureElement) {
      logger.debug('自动画中画：让位给最后切换的窗口')
      doc.exitPictureInPicture().catch(() => undefined)
    }
  }

  if (channel) {
    channel.onmessage = event => {
      if (event?.data?.type === 'pip-claim') yieldTo(event.data.owner)
    }
  }
  win.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY && event.newValue) yieldTo(event.newValue)
  })

  // 本窗口进/出 PiP（不管是脚本主动调的还是浏览器原生触发的）
  doc.addEventListener('enterpictureinpicture', () => {
    claim()
  }, true)
  doc.addEventListener('leavepictureinpicture', () => {
    if (ownsPip) ownsPip = false
  }, true)

  async function enterPip(reason) {
    if (entering) return
    if (doc.pictureInPictureElement) return
    const video = pickPlayingVideo(doc)
    if (!video || typeof video.requestPictureInPicture !== 'function') return
    entering = true
    try {
      await video.requestPictureInPicture()
      logger.debug(`自动画中画：${reason}`)
    } catch (error) {
      // 浏览器要求调用当下有用户激活；不满足就安静放弃（同一次会话只提示一次）
      if (error?.name === 'NotAllowedError') {
        if (!warned) {
          warned = true
          logger.warn('自动画中画没能进入（NotAllowedError）：浏览器要求调用时有用户手势，这是浏览器限制；切标签页/最小化由原生 autoPictureInPicture 负责')
        }
      } else {
        logger.debug('自动画中画：这次没进（多半是浏览器已经自己进了）', error)
      }
    } finally {
      entering = false
    }
  }

  function onAway(reason) {
    if (ownsPip || doc.pictureInPictureElement) return
    win.clearTimeout(awayTimer)
    // 稍等一下：如果只是点到页面里的 iframe，hasFocus 还是 true，会在这里被拦掉
    awayTimer = win.setTimeout(() => {
      awayTimer = 0
      if (doc.visibilityState === 'visible' && doc.hasFocus()) return
      armVideos()
      enterPip(reason)
    }, AWAY_SETTLE_MS)
  }

  function onReturn() {
    win.clearTimeout(awayTimer)
    awayTimer = 0
    if (!ownsPip) return
    ownsPip = false
    if (doc.pictureInPictureElement) {
      doc.exitPictureInPicture().catch(() => undefined)
    }
  }

  win.addEventListener('blur', () => onAway('切换到其它窗口'))
  win.addEventListener('focus', onReturn)
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') onAway('切到后台标签页')
    else onReturn()
  })

  logger.debug('自动画中画已安装')
}
