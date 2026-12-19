import './styles/index.scss'
import { createApp } from 'vue'
import { MAPPINGS } from './mappings'
import { logger } from './utils/logger.js'
import { installCopyGuard } from './utils/copy-guard.js'
import { installPlaybackTuning } from './utils/bilibili-playback.js'
import { installAutoPictureInPicture } from './utils/bilibili-pip.js'

// 必须在 document-start 就装：页面的复制限制是解析阶段注册的监听器，
// 等 DOMContentLoaded 再装就晚了一步（详见 utils/copy-guard.js）。
// 这里一定不能让它把整个脚本带崩：它挂了只是"复制限制还在"，别的功能得照常。
if (/(^|\.)csdn\.net$/.test(location.hostname)) {
  try {
    installCopyGuard()
  } catch (error) {
    logger.error('解除复制限制失败（不影响其它功能）', error)
  }
}

// B 站播放选路：要在播放器发请求之前就把 XHR 钩好，所以同样得在 document-start 装
if (/(^|\.)bilibili\.com$/.test(location.hostname)) {
  try {
    installPlaybackTuning()
  } catch (error) {
    logger.error('播放选路安装失败（不影响其它功能）', error)
  }
  // 切到别的窗口/标签时自动画中画：同样尽早装好监听与原生 autoPictureInPicture 属性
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
      // 内联关键样式，确保不依赖外部 CSS 加载时序
      Object.assign(nihilityEntry.style, {
        position: 'fixed',
        inset: '0',
        zIndex: '2147483647',
        pointerEvents: 'none',
      })
      document.body.appendChild(nihilityEntry)
      createApp(MAPPINGS[module]).mount(`[data-id="${dataId}"]`)
    } catch (error) {
      // 挂载失败要能看见：吞掉错误会变成"所有功能突然都没了"却没有任何线索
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

const matched = Object.keys(MAPPINGS).find(key => new RegExp(key).test(location.href))
try {
  loadModule(matched)
} catch (error) {
  logger.error('脚本初始化失败', error)
}
