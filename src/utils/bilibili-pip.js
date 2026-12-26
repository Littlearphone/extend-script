import { logger } from './logger.js'

const CHANNEL_NAME = 'nihility-bilibili-pip'
const STORAGE_KEY = 'nihility-bilibili-pip-owner'
const INSTALL_FLAG = '__nihilityAutoPiPInstalled'
const AWAY_SETTLE_MS = 120
const ENTER_WAIT_MS = 1500

function getPageWindow() {
  return typeof unsafeWindow === 'undefined' ? window : unsafeWindow
}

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
    } catch (error) { }
    if (!best || area > bestArea) {
      best = video
      bestArea = area
    }
  }
  return best
}

function findBilibiliPipButton(doc, video) {
  let scope = null
  try {
    scope = video?.closest('.bpx-player-container, [class*="bpx-player-container"], #bilibili-player, [class*="player-container"]')
  } catch (error) { }
  const local = scope?.querySelector?.('.bpx-player-ctrl-pip')
  if (local) return local
  return doc.querySelector('.bpx-player-ctrl-pip')
}

export function installAutoPictureInPicture() {
  const win = getPageWindow()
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
  let mediaRequestedThisHide = false

  let channel = null
  try {
    if (typeof win.BroadcastChannel === 'function') channel = new win.BroadcastChannel(CHANNEL_NAME)
  } catch (error) { }

  function documentPipWindow() {
    try {
      return win.documentPictureInPicture?.window || null
    } catch (error) {
      return null
    }
  }

  function enableBilibiliRichPip() {
    try {
      if (!win.webAbTest || typeof win.webAbTest !== 'object') win.webAbTest = {}
      win.webAbTest.new_pip = '1'
    } catch (error) { }
  }

  function isPipActive() {
    if (doc.pictureInPictureElement) return true
    return !!documentPipWindow()
  }

  function claim() {
    ownsPip = true
    try { channel?.postMessage({ type: 'pip-claim', owner: windowTag }) } catch (error) { }
    try { win.localStorage.setItem(STORAGE_KEY, windowTag) } catch (error) { }
  }

  let layoutFixTimer = 0
  let layoutFixUntil = 0

  function fixWebFullscreenLayout() {
    const container = doc.querySelector('.bpx-player-container')
    if (!container || container.getAttribute('data-screen') !== 'web') return
    const center = container.querySelector('.bpx-player-control-bottom-center')
    const bar = container.querySelector('.bpx-player-sending-bar')
    if (!center || !bar || bar.parentElement === center) return
    center.appendChild(bar)
    logger.debug('自动画中画：已修复网页全屏下弹幕发送栏的位置')
  }

  function startWebFullscreenLayoutFix() {
    layoutFixUntil = Date.now() + 3000
    if (layoutFixTimer) return
    const tick = () => {
      layoutFixTimer = 0
      fixWebFullscreenLayout()
      if (Date.now() < layoutFixUntil) layoutFixTimer = win.setTimeout(tick, 100)
    }
    tick()
  }

  async function exitOwnPip() {
    ownsPip = false
    let exited = false
    try {
      if (doc.pictureInPictureElement) {
        await doc.exitPictureInPicture()
        exited = true
      } else {
        const pipWindow = documentPipWindow()
        if (pipWindow) {
          pipWindow.close()
          exited = true
        }
      }
    } catch (error) { }
    if (exited) startWebFullscreenLayoutFix()
  }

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

  doc.addEventListener('enterpictureinpicture', () => { claim() }, true)
  doc.addEventListener('leavepictureinpicture', () => {
    if (ownsPip && !isPipActive()) ownsPip = false
    startWebFullscreenLayoutFix()
  }, true)

  try {
    const dpip = win.documentPictureInPicture
    dpip?.addEventListener?.('enter', () => {
      claim()
      try {
        dpip.window?.addEventListener('pagehide', () => {
          if (ownsPip) ownsPip = false
          startWebFullscreenLayoutFix()
        }, { once: true })
      } catch (error) { }
    })
  } catch (error) { }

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
    enableBilibiliRichPip()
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
      enableBilibiliRichPip()
      let button = findBilibiliPipButton(doc, video)
      if (!button) button = await waitForBilibiliPipButton(800)
      if (!button) {
        logger.debug(`自动画中画：没有找到 B 站画中画按钮，放弃（${reason}）`)
        return
      }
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
      pipWindow.addEventListener('pagehide', () => {
        if (ownsPip) ownsPip = false
        startWebFullscreenLayoutFix()
      }, { once: true })
    } catch (error) { }
  }

  function onHidden(reason) {
    mediaRequestedThisHide = false
    if (isPipActive()) return
    win.clearTimeout(awayTimer)
    awayTimer = win.setTimeout(() => {
      awayTimer = 0
      if (doc.visibilityState !== 'hidden') return
      if (mediaRequestedThisHide) return
      enterPip(reason)
    }, AWAY_SETTLE_MS)
  }

  function onReturn() {
    win.clearTimeout(awayTimer)
    awayTimer = 0
    mediaRequestedThisHide = false
    if (!ownsPip) return
    win.setTimeout(() => {
      if (doc.visibilityState !== 'visible') return
      if (!ownsPip) return
      exitOwnPip()
    }, 80)
  }

  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') {
      onHidden('页面切到后台/被遮挡')
    } else {
      onReturn()
    }
  })

  win.__nihilityAutoPipDebug = () => ({ ownsPip, entering, lastMethod, active: isPipActive(), mediaSessionArmed, mediaRequestedThisHide })

  logger.debug('自动画中画已安装（走 B 站播放器自己的画中画按钮）')
}
