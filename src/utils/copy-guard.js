
const STOP_EVENTS = ['copy', 'cut', 'paste', 'selectstart', 'contextmenu', 'dragstart', 'beforecopy', 'beforecut', 'beforepaste']

const HANDLER_PROPS = [
  'oncopy', 'oncut', 'onpaste', 'onselectstart', 'oncontextmenu', 'ondragstart',
  'onbeforecopy', 'onbeforecut', 'onbeforepaste', 'onmousedown', 'onmouseup', 'onkeydown',
]

const INSTALLED_FLAG = '__nihilityCopyGuardInstalled'

function isEditable(target) {
  if (!target || !target.tagName) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || !!target.isContentEditable
}

function neutralizeHandlerProperties(target) {
  if (!target) return
  for (const prop of HANDLER_PROPS) {
    try {
      Object.defineProperty(target, prop, {
        configurable: true,
        get: () => null,
        set: () => undefined,
      })
    } catch (error) {
    }
  }
}

function stripInlineHandlers(element) {
  if (!element) return
  for (const prop of HANDLER_PROPS) {
    if (element.hasAttribute?.(prop)) element.removeAttribute(prop)
  }
}

export function installCopyGuard() {
  if (window[INSTALLED_FLAG]) return
  window[INSTALLED_FLAG] = true

  const doc = document
  const stop = event => {
    if (isEditable(event.target)) return
    event.stopImmediatePropagation()
  }

  for (const type of STOP_EVENTS) {
    doc.addEventListener(type, stop, true)
  }

  doc.addEventListener('keydown', event => {
    if (isEditable(event.target)) return
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && /^[cCxXaA]$/.test(event.key)) {
      event.stopImmediatePropagation()
    }
  }, true)

  neutralizeHandlerProperties(doc)
  neutralizeHandlerProperties(window)
  stripInlineHandlers(doc.documentElement)

  const guardBody = () => {
    if (!document.body) {
      requestAnimationFrame(guardBody)
      return
    }
    neutralizeHandlerProperties(document.body)
    stripInlineHandlers(document.body)
    document.querySelectorAll('[unselectable]').forEach(element => element.removeAttribute('unselectable'))
  }
  guardBody()
}
