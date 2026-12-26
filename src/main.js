import './styles/index.scss'
import { createApp } from 'vue'
import { MAPPINGS } from './mappings'
import { logger } from './utils/logger.js'
import { installCopyGuard } from './utils/copy-guard.js'
import { installPlaybackTuning } from './utils/bilibili-playback.js'
import { installAutoPictureInPicture } from './utils/bilibili-pip.js'
import { matchNihilityRoute } from './mappings/patterns.js'
import { installGlobalDownloadCapture } from './utils/global-download-capture.js'

try {
  installGlobalDownloadCapture()
} catch (error) {
  logger.error('全局下载接管安装失败（不影响其它功能）', error)
}

if (/(^|\.)csdn\.net$/.test(location.hostname)) {
  try {
    installCopyGuard()
  } catch (error) {
    logger.error('解除复制限制失败（不影响其它功能）', error)
  }
}

if (/(^|\.)bilibili\.com$/.test(location.hostname)) {
  try {
    installPlaybackTuning()
  } catch (error) {
    logger.error('播放选路安装失败（不影响其它功能）', error)
  }
  try {
    installAutoPictureInPicture()
  } catch (error) {
    logger.error('自动画中画安装失败（不影响其它功能）', error)
  }
}


function loadModule(module) {
  if (!module) {
    return logger.info('没有合适的模块可启动')
  }

  function loadApp() {
    logger.debug(`页面结构加载完成，开始加载模块：${MAPPINGS[module].__name}`)
    document.removeEventListener('DOMContentLoaded', loadApp)
    try {
      if (top !== window) {
        document.body.setAttribute('nested-window', '')
      }
      document.body.setAttribute(location.hostname.replaceAll(/[.]/g, '-'), '')
      const dataId = 'nihility-entry'
      const nihilityEntry = document.createElement('div')
      nihilityEntry.setAttribute('data-id', dataId)
      Object.assign(nihilityEntry.style, {
        position: 'fixed',
        inset: '0',
        zIndex: '2147483647',
        pointerEvents: 'none',
      })
      document.body.appendChild(nihilityEntry)
      createApp(MAPPINGS[module]).mount(`[data-id="${dataId}"]`)
    } catch (error) {
      logger.error(`${MAPPINGS[module].__name} 挂载失败`, error)
      throw error
    }
  }

  if (!document.body) {
    logger.debug('页面结构加载中...')
    return document.addEventListener('DOMContentLoaded', loadApp)
  }
  loadApp()
}

const matched = matchNihilityRoute(location.href)?.pattern
try {
  loadModule(matched)
} catch (error) {
  logger.error('脚本初始化失败', error)
}
