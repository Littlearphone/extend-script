<template>
  <!-- 设置只从油猴面板菜单进（「脚本设置」）：浮动按钮在网页全屏时本来就够不着，
       而菜单永远挡不住，还省掉一个会盖在视频上的浮层。 -->
  <SettingsDialog v-if="settingsDialogOpen" title="脚本设置" @close="settingsDialogOpen = false">
    <SettingsContent
      v-model:inject-config="injectConfig"
      v-model:full-web-screen="fullWebScreen"
      v-model:playback-rate="playbackRate"
      v-model:playback-routing="playbackRouting"
      :speed-adjustable="speedAdjustable"
      :show-download="downloadEntryVisible"
      :download-text="downloadEntryText"
      @open-download="openDownloadFromSettings"/>
  </SettingsDialog>
  <VideoDownloadDialog v-if="videoDownloadState.dialogOpen"/>
</template>
<script setup>
import SettingsContent from '../components/SettingsContent.vue'
import SettingsDialog from '../components/SettingsDialog.vue'
import VideoDownloadDialog from '../components/VideoDownloadDialog.vue'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { openDownloadDialog, videoDownloadState } from '../utils/bilibili-download-state.js'
import { installPlaybackStats, isPlaybackRoutingEnabled, setPlaybackRouting } from '../utils/bilibili-playback.js'
import { setMenuCommand } from '../utils/script-menu.js'

const CONFIG_KEY = 'bilibili-hack-config'

const config = reactive(JSON.parse(GM_getValue(CONFIG_KEY, '{}')))
const injectConfig = ref(config.injectConfig || false)
const fullWebScreen = ref(config.fullWebScreen || false)
const playbackRouting = ref(isPlaybackRoutingEnabled())
watch(playbackRouting, value => {
  setPlaybackRouting(value)
  try { GM_setValue('bilibili-playback-route', value === true) } catch (error) { /* 本地开发没有 GM_* */ }
})
const playbackRate = ref(config.playbackRate || 1.25)
const speedAdjustable = ref(location.hostname !== 'live.bilibili.com')
const downloadEntryVisible = computed(() => location.hostname === 'www.bilibili.com')
const downloadEntryText = computed(() => videoDownloadState.running
  ? `下载中 ${videoDownloadState.finished}/${videoDownloadState.total}`
  : (videoDownloadState.finished ? `视频下载 · 已下 ${videoDownloadState.finished} 个` : '视频下载'))

const DOWNLOAD_MENU_KEY = 'bilibili-download'
const SETTINGS_MENU_KEY = 'bilibili-settings'
const settingsDialogOpen = ref(false)
const downloadMenuName = computed(() => videoDownloadState.running
  ? `视频下载（下载中 ${videoDownloadState.finished}/${videoDownloadState.total}）`
  : '视频下载')

function refreshScriptMenus() {
  if (window.top !== window) {
    return
  }
  const host = location.hostname
  const isVideoPage = host === 'www.bilibili.com' && /^\/(video|bangumi\/play)\//.test(location.pathname)
  const settingsAvailable = isVideoPage || (host === 'live.bilibili.com' && location.pathname.length > 1)
  if (settingsAvailable) {
    setMenuCommand(SETTINGS_MENU_KEY, '脚本设置', openSettingsList, {
      accessKey: 's',
      title: '打开脚本设置（与浮动面板同一套）',
      clickedFrame: true,
    })
  }
  if (isVideoPage) {
    setMenuCommand(DOWNLOAD_MENU_KEY, downloadMenuName.value, openDownloadList, {
      accessKey: 'd',
      title: '打开 B 站视频下载列表',
      clickedFrame: true,
    })
  }
}

async function exitFullscreenIfNeeded() {
  if (!document.fullscreenElement) {
    return
  }
  try {
    await document.exitFullscreen()
  } catch (error) {
    logger.debug('退出全屏失败，仍然尝试打开弹窗')
  }
}

async function openDownloadList() {
  await exitFullscreenIfNeeded()
  settingsDialogOpen.value = false
  openDownloadDialog()
}

async function openSettingsList() {
  await exitFullscreenIfNeeded()
  settingsDialogOpen.value = true
}

function openDownloadFromSettings() {
  settingsDialogOpen.value = false
  openDownloadDialog()
}

watch(downloadMenuName, refreshScriptMenus)
watch(injectConfig, value => {
  config.injectConfig = value
  GM_setValue(CONFIG_KEY, JSON.stringify({ ...config }))
  nextTick(() => top.location.reload())
})
watch(fullWebScreen, value => {
  config.fullWebScreen = value
  GM_setValue(CONFIG_KEY, JSON.stringify({ ...config }))
})
watch(playbackRate, value => {
  config.playbackRate = value || config.playbackRate
  GM_setValue(CONFIG_KEY, JSON.stringify({ ...config }))
})

function fullscreenButtonArea() {
  const selector = [
    '.squirtle-video-pagefullscreen',
    '.bilibili-player-video-web-fullscreen',
    '.bpx-player-ctrl-web:not(.bpx-state-entered)'
  ].join(',')
  return document.querySelector(selector)
}

let handlingVideoEnded = false
let livePollingActive = false
let autoPlayDone = false
let autoPlayAttempts = 0
const AUTO_PLAY_LIMIT = 8
let loopStartedAt = 0
const FULLSCREEN_WAIT_MS = 20000

function isLastEpisode() {
  const episodeContainers = [
    '.video-sections-content-list',      // 多P视频列表
    '.base-video-sections-v1',           // 新版合集
    '.video-pod__list',                  // 播单
  ]
  for (const selector of episodeContainers) {
    const container = document.querySelector(selector)
    if (!container) continue
    const activeItem = container.querySelector('.active, [class*="active"]')
    if (!activeItem) continue
    const nextSibling = activeItem.nextElementSibling
    if (nextSibling && nextSibling.matches('a, li, div')) {
      return false // 还有下一集
    }
    return true // 当前列表最后一项
  }
  return true
}

function playNextVideo(e) {
  if (handlingVideoEnded || !e.target.ended) {
    return
  }
  handlingVideoEnded = true
  logger.debug('视频播放结束', () => console.trace())

  const nextButton = document.querySelector('.bpx-player-ctrl-next')

  if (!nextButton || isLastEpisode()) {
    const cancelRelated = document.querySelector('.bpx-player-ending-related-item-cancel')
    if (cancelRelated) {
      cancelRelated.click()
    }
    handlingVideoEnded = false
    return
  }

  if (!document.querySelector('.bpx-player-ctrl-setting-loop input').checked) {
    nextButton.click()
  }
  handlingVideoEnded = false
  return detectVideoPlaying()
}

function listeningVideoFinish() {
  const video = document.querySelector('video')
  if (!video || video.closest('#hot_module_player')) return
  if (video.ended) {
    return playNextVideo({ target: video })
  }
  handlingVideoEnded = false
  video.addEventListener('ended', playNextVideo)
}

function triggerLiveWebFullScreen() {
  if (!livePollingActive || document.querySelector('.player-full-win')) {
    return
  }
  const video = document.querySelector('video')
  video?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
  const fullWebScreen = document.querySelector('.web-player-controller-wrap .right-area .tip-wrap:nth-child(2) svg')
  if (fullWebScreen) {
    fullWebScreen.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }
  return setTimeout(triggerLiveWebFullScreen, 100)
}

function triggerLiveHideRoomAside() {
  if (!livePollingActive || document.querySelector('.player-full-win.hide-aside-area')) {
    return
  }
  const asideButton = document.querySelector('.player-full-win #aside-area-toggle-btn')
  if (asideButton && !document.querySelector('.hide-aside-area')) {
    asideButton.click()
  }
  return setTimeout(triggerLiveHideRoomAside, 100)
}

function triggerLiveQualityOriginal() {
  if (!livePollingActive) return
  const selectedQuality = document.querySelector('.quality-wrap .selected-qn')
  if (!selectedQuality) {
    const video = document.querySelector('video')
    video?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    return setTimeout(triggerLiveQualityOriginal, 100)
  }
  if (selectedQuality.innerText.trim() === '原画') {
    return
  }
  const asideButton = document.querySelector('.web-player-controller-wrap .right-area .quality-wrap .list-it')
  if (asideButton) {
    asideButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    if (asideButton.innerText.trim() !== '原画') {
      return
    }
  }
  selectedQuality.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
  return setTimeout(triggerLiveQualityOriginal, 100)
}

function detectVideoPlaying() {
  const video = document.querySelector('video')
  if (!video) {
    return requestAnimationFrame(detectVideoPlaying)
  }
  try {
    installPlaybackStats(video)
  } catch (error) {
    logger.debug('播放诊断安装失败', error)
  }
  if (video.closest('#hot_module_player')) {
    return
  }
  if (location.hostname === 'live.bilibili.com') {
    if (document.querySelector('#room-card-list')) {
      return
    }
    logger.debug('启动网页全屏', () => console.trace())
    livePollingActive = true
    triggerLiveWebFullScreen()
    triggerLiveHideRoomAside()
    triggerLiveQualityOriginal()
    return
  }
  if (video.paused) {
    if (autoPlayDone) {
      logger.debug('用户暂停，停止自动布置')
      return setTimeout(listeningVideoFinish, 100)
    }
    if (autoPlayAttempts < AUTO_PLAY_LIMIT) {
      autoPlayAttempts++
      logger.debug('视频自动开播', () => console.trace())
      video.play()
    }
    return requestAnimationFrame(detectVideoPlaying)
  }
  autoPlayDone = true
  if (document.querySelector('.web-player-icon-roomStatus svg')) {
    speedAdjustable.value = false
  }
  if (speedAdjustable.value && video.playbackRate !== playbackRate.value) {
    logger.debug('视频倍率调节', () => console.trace())
    video.playbackRate = playbackRate.value
    return requestAnimationFrame(detectVideoPlaying)
  }
  if (!fullWebScreen.value) {
    return setTimeout(listeningVideoFinish, 100)
  }
  if (applyWebFullScreen(loopStartedAt + FULLSCREEN_WAIT_MS)) {
    return setTimeout(listeningVideoFinish, 100)
  }
  return requestAnimationFrame(detectVideoPlaying)
}

function isWebFullScreen() {
  return !!document.querySelector('.bpx-player-ctrl-web.bpx-state-entered, .player-full-win')
}

function applyWebFullScreen(deadline) {
  if (isWebFullScreen()) {
    logger.debug('启动网页全屏', () => console.trace())
    return true
  }
  const buttonArea = fullscreenButtonArea()
  if (!buttonArea) {
    if (document.querySelector('.bpx-player-ctrl-web.bpx-state-entered')) return true
    if (deadline && Date.now() > deadline) {
      logger.debug('等待网页全屏按钮超时，停止自动布置')
      return true
    }
    return false
  }
  const selector = [
    '.bpx-player-ctrl-web-enter',
    '.squirtle-pagefullscreen-inactive',
    '.bilibili-player-iconfont-web-fullscreen-off'
  ].join(',')
  const fullscreenButton = buttonArea.querySelector(selector)
  if (fullscreenButton?.offsetWidth) fullscreenButton.click()
  const classList = buttonArea.classList
  if (classList.contains('closed') || classList.contains('active') || classList.contains('bpx-state-entered')) {
    logger.debug('启动网页全屏', () => console.trace())
    return true
  }
  return false
}

function restoreWebFullScreen(deadline) {
  if (!fullWebScreen.value || isWebFullScreen()) return
  if (applyWebFullScreen(deadline)) return
  requestAnimationFrame(() => restoreWebFullScreen(deadline))
}

const LOGIN_MODAL_SELECTOR = '.bili-mini-mask:has(.login-agreement-wp)'
let lastPlayingAt = 0
let loginModalObserver = null
let modalResumeTimeout = null

function onVideoTimeUpdate(event) {
  const video = event.target
  if (video && !video.paused && !video.ended) lastPlayingAt = Date.now()
}

function bindPlayingClock(video) {
  if (!video || video.dataset.nihilityClock) return
  video.dataset.nihilityClock = '1'
  video.addEventListener('timeupdate', onVideoTimeUpdate)
}

function closeLoginModal() {
  const mask = document.querySelector(LOGIN_MODAL_SELECTOR)
  if (!mask) return
  const video = document.querySelector('video')
  const shouldResume = !!video && video.paused && !video.ended
    && (!autoPlayDone || Date.now() - lastPlayingAt < 2000)
  const closeButton = mask.querySelector('.bili-mini-close-icon')
  if (closeButton) {
    closeButton.click()
    logger.debug('已关闭登录弹框')
    setTimeout(() => {
      if (mask.isConnected) mask.remove()
    }, 350)
  } else {
    mask.remove()
  }
  if (shouldResume) {
    video.play().catch(() => undefined)
    logger.debug('登录弹框关闭后继续播放')
  }
  if (shouldResume || !video?.paused) restoreWebFullScreen(Date.now() + 5000)
}

function watchLoginModal() {
  if (loginModalObserver) return
  bindPlayingClock(document.querySelector('video'))
  loginModalObserver = new MutationObserver(mutations => {
    let hit = false
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== 1) continue
        if (node.matches?.('.bili-mini-mask') || node.querySelector?.('.bili-mini-mask')) {
          hit = true
          break
        }
      }
      if (hit) break
    }
    if (!hit) return
    bindPlayingClock(document.querySelector('video'))
    clearTimeout(modalResumeTimeout)
    modalResumeTimeout = setTimeout(closeLoginModal, 120)
  })
  loginModalObserver.observe(document.body, { childList: true, subtree: true })
  closeLoginModal()
}

function stopLoginModalWatch() {
  loginModalObserver?.disconnect()
  loginModalObserver = null
  clearTimeout(modalResumeTimeout)
}

function createCollapseButton() {
  const publishSection = document.querySelector('section:has(.bili-dyn-publishing)')
  if (!publishSection) {
    return setTimeout(createCollapseButton, 100)
  }
  const node = document.createElement('div')
  node.classList.add('collapse-button', 'is-collapsed')
  node.onclick = () => node.classList.toggle('is-collapsed')
  publishSection.appendChild(node)
}

let autoCancelObserver = null

function watchRecommendationOverlay() {
  if (autoCancelObserver) return
  const player = document.querySelector('#bilibili-player, .bpx-player-video-wrap, .player-module')
  if (!player) return

  autoCancelObserver = new MutationObserver(() => {
    const cancelBtn = document.querySelector('.bpx-player-ending-related-item-cancel')
    if (cancelBtn) {
      cancelBtn.click()
      logger.debug('MutationObserver 自动关闭推荐倒计时')
    }
  })
  autoCancelObserver.observe(player, { childList: true, subtree: true })
}

function mounted() {
  logger.debug('[]~(￣▽￣)~* 脚本已准备就绪')
  refreshScriptMenus()
  if (location.hostname === 'www.bilibili.com' || (location.hostname === 'live.bilibili.com' && location.pathname.length > 1)) {
    livePollingActive = true
    autoPlayDone = false
    autoPlayAttempts = 0
    loopStartedAt = Date.now()
    try {
      detectVideoPlaying()
    } catch (error) {
      logger.error('自动布置失败', error)
    }
    try {
      watchLoginModal()
    } catch (error) {
      logger.error('登录弹窗处理失败', error)
    }
    try {
      watchRecommendationOverlay()
    } catch (error) {
      logger.error('推荐弹窗监听失败', error)
    }
  } else if (location.hostname === 't.bilibili.com') {
    return setTimeout(createCollapseButton, 100)
  }
}

window.addEventListener('beforeunload', () => {
  livePollingActive = false
})

let resumeOnVisible = false

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    const video = document.querySelector('video')
    resumeOnVisible = !!video && !video.paused && !video.ended
    return
  }
  const cancelRelated = document.querySelector('.bpx-player-ending-related-item-cancel')
  if (cancelRelated) cancelRelated.click()
  if (!livePollingActive) {
    return
  }
  if (location.hostname === 'live.bilibili.com') {
    logger.debug('恢复可见：直播页不重跑布置')
    return
  }
  if (resumeOnVisible) {
    handlingVideoEnded = false
    listeningVideoFinish()
  } else {
    logger.debug('恢复可见：切走时本就没在播，不碰任何状态')
  }
})

onMounted(() => {
  mounted()
  sessionStorage.removeItem('lastVideoSrc')
  if (!unsafeWindow.history.pushState.__hijacked__) {
    const pushState = unsafeWindow.history.pushState
    unsafeWindow.history.pushState = function (state, unused, url) {
      try {
        return pushState.apply(this, [state, unused, url])
      } finally {
        setTimeout(mounted, 2000)
      }
    }
    unsafeWindow.history.pushState.__hijacked__ = true
  }
  if (!unsafeWindow.history.replaceState.__hijacked__) {
    const replaceState = unsafeWindow.history.replaceState
    unsafeWindow.history.replaceState = function (state, unused, url) {
      try {
        return replaceState.apply(this, [state, unused, url])
      } finally {
        setTimeout(mounted, 2000)
      }
    }
    unsafeWindow.history.replaceState.__hijacked__ = true
  }
})
</script>
<style lang="scss">
html:has([www-bilibili-com]) {
  .floor-single-card,
  .desktop-download-tip,
  .recommended-swipe ~ .bili-video-card:not(.enable-no-interest),
  :not(.feed-card) > .bili-feed-card:has([data-target-url]) {
    display: none;
  }

  .nihility-config-item {
    .slider-tips {
      white-space: nowrap;
    }
  }
}

html:has([t-bilibili-com]) {
  body[t-bilibili-com] {
    [data-id=nihility-entry],
    section:has(.bili-dyn-banner) {
      display: none;
    }

    section:has(.bili-dyn-publishing) {
      position: relative;

      .collapse-button {
        left: 0;
        right: 0;
        width: 24px;
        bottom: -4px;
        height: 12px;
        margin: 0 auto;
        cursor: pointer;
        position: absolute;
        border-radius: 4px;
        align-items: center;
        display: inline-flex;
        justify-content: center;
        backdrop-filter: blur(8px);
        background-color: transparent;
        box-shadow: 0 0 10px 2px #4444;

        &::before {
          content: '';
          margin-bottom: 6px;
          display: inline-block;
          border: 6px solid transparent;
          border-bottom: 6px solid #0005;
        }

        &.is-collapsed::before {
          margin-top: 8px;
          margin-bottom: 0;
          border-top: 6px solid #0005;
          border-bottom: 6px solid transparent;
        }
      }

      &:has(.is-collapsed) {
        margin: 0;
        overflow: visible;

        .bili-dyn-publishing {
          height: 0;
          padding: 0;
          overflow: hidden;
        }

        .collapse-button {
          z-index: 1;
          bottom: -12px;
        }
      }
    }
  }
}

html:has([live-bilibili-com]) {
  #sections-vm,
  #link-footer-vm,
  .user-info .user-panel ~ *,
  #main-ctnr div.showmore-link,
  #main-ctnr div.nav-items-ctnr,
  .header-info-ctnr .lower-row .right-ctnr {
    display: none;
  }
}

body[www-bilibili-com],
body[live-bilibili-com] {
  &.player-full-win,
  &:has([class*='video_playerFullScreen__']),
  &:has(.mode-webscreen,[class*=video_playerFullScreen]) {
    [data-id=nihility-entry] {
      .nihility-config-button,
      .nihility-config-panel {
        display: none;
      }

      .nihility-download-mini {
        display: none;
      }
    }
  }
}

body[nested-window] {
  [data-id=nihility-entry] {
    display: none;
  }
}
</style>
