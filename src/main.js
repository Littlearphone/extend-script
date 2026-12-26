import './styles/index.scss'
import { createApp } from 'vue'
import { MAPPINGS } from './mappings'
import { logger } from './utils/logger.js'
import { installCopyGuard } from './utils/copy-guard.js'
import { installPlaybackTuning } from './utils/bilibili-playback.js'
import { installAutoPictureInPicture } from './utils/bilibili-pip.js'
import { matchNihilityRoute } from './mappings/patterns.js'
import { installGlobalDownloadCapture } from './utils/global-download-capture.js'

// 全局普通下载接管：@match *://*/* 让脚本在所有 http(s) 页面运行，这一行必须在 document-start 最早装好
// （用户点击/脚本 anchor.click 从此刻起被捕获）。失败只回退浏览器默认下载，不能把原 nihility 带崩。
try {
  installGlobalDownloadCapture()
} catch (error) {
  logger.error('全局下载接管安装失败（不影响其它功能）', error)
}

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

// 只认“从 URL 开头匹配”的原目标页：防止别的站点把目标地址塞进查询参数时误挂原页面功能。
const matched = matchNihilityRoute(location.href)?.pattern
try {
  loadModule(matched)
} catch (error) {
  logger.error('脚本初始化失败', error)
}
