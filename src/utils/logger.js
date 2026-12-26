import { isNihilityTarget } from '../mappings/patterns.js'

const CONSOLE_BLUE = 'color: white;background: #409eff;padding: 0 8px;'
const CONSOLE_DEBUG = 'color: white;background: #909399;padding: 0 4px'
const CONSOLE_INFO = 'color: white;background: #67C23A;padding: 0 4px'
const CONSOLE_WARN = 'color: white;background: #E6A23C;padding: 0 4px'
const CONSOLE_ERROR = 'color: white;background: #F56C6C;padding: 0 4px'

function mergeArguments(from, to) {
  if (from && from.length) {
    Array.from(from).forEach(parameter => to.push(parameter))
  }
  return to
}

function createLogger() {
  const instance = {
    depth: 0,
    debug() {
      formatMessage.apply(this, mergeArguments(arguments, [CONSOLE_DEBUG]))
    },
    info() {
      formatMessage.apply(this, mergeArguments(arguments, [CONSOLE_INFO]))
    },
    warn() {
      formatMessage.apply(this, mergeArguments(arguments, [CONSOLE_WARN]))
    },
    error() {
      formatMessage.apply(this, mergeArguments(arguments, [CONSOLE_ERROR]))
    },
    table(name, data, columns) {
      console.log(`%c${name}`, CONSOLE_BLUE)
      console.table(data, columns)
    },
  }

  function formatMessage() {
    const parameters = Array.from(arguments)
    const level = parameters.shift()
    let message = document.title || location.hostname
    if (typeof parameters[0] === 'string' && parameters[0]) {
      message = parameters.shift()
    }
    let extraAction = null
    if (typeof parameters[0] === 'function') {
      extraAction = parameters.shift()
    }
    const prefix = instance.depth ? '' : '%cTuner-crx%c []~(￣▽￣)~* '
    const args = [
      prefix + `%c# ${message} %c`,
      CONSOLE_BLUE,
      '',
      level,
      '',
    ]
    if (instance.depth) {
      args.splice(1, 2)
    }
    if (parameters && parameters.length) {
      parameters.forEach(parameter => args.push(parameter))
    }
    if (!extraAction) {
      return console.log.apply(window, args)
    }
    console.groupCollapsed.apply(window, args)
    console.trace(location.href)
    if (typeof extraAction === 'function') {
      instance.depth++
      const result = extraAction()
      if (typeof result === 'string') {
        instance.debug(result)
      }
      instance.depth--
    }
    console.groupEnd()
  }

  return instance
}

// @match 全站后，window.logger / window.tuner / window.CONSOLE_* 这些通用名字只在 nihility 原目标页面保留
// （既有调试脚本可能依赖），其它站点用模块内实例，不往宿主的 window 上塞全局。
let isTarget = false
try {
  isTarget = typeof location !== 'undefined' && isNihilityTarget(location.href)
} catch (error) {
  isTarget = false
}

let exportedLogger
let exportedTuner
if (isTarget) {
  window.CONSOLE_BLUE = CONSOLE_BLUE
  window.CONSOLE_DEBUG = CONSOLE_DEBUG
  window.CONSOLE_INFO = CONSOLE_INFO
  window.CONSOLE_WARN = CONSOLE_WARN
  window.CONSOLE_ERROR = CONSOLE_ERROR
  if (!window.tuner) {
    window.tuner = { logger: createLogger() }
  }
  window.logger = window.tuner.logger
  exportedLogger = window.logger
  exportedTuner = window.tuner
} else {
  exportedLogger = createLogger()
  exportedTuner = { logger: exportedLogger }
}

export const logger = exportedLogger
export const tuner = exportedTuner
