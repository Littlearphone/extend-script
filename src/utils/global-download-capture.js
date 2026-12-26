import {
  MAX_BATCH_URL_LENGTH,
  OHO_ANCHOR_ATTR,
  buildOhoUrl,
  launchOhoUrls,
  packOhoTasks,
} from './downloader-bridge.js'
import { setMenuCommand } from './script-menu.js'

export const CAPTURE_ENABLED_KEY = 'nihility-global-download-capture-enabled'
export const CAPTURE_TOAST_ID = 'nihility-global-capture-toast'
export const CAPTURE_MENU_KEY = 'global-download-capture'

export const DOWNLOAD_EXTENSIONS = [
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'tbz2', 'xz', 'txz', 'zst', 'lz', 'lzma', 'cab', 'arj',
  'iso', 'img', 'wim', 'vhd', 'vmdk',
  'exe', 'msi', 'msix', 'appx', 'apk', 'xapk', 'ipa', 'deb', 'rpm', 'pkg', 'dmg', 'jar', 'crx', 'xpi',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'rtf', 'odt', 'ods', 'odp', 'epub', 'mobi', 'azw3', 'cbz', 'cbr',
  'torrent', 'csv', 'nrg', 'mdf',
]
const DOWNLOAD_EXT_RE = new RegExp(`\\.(${DOWNLOAD_EXTENSIONS.join('|')})$`, 'i')
const MAX_NAME_CHARS = 180
const DEFAULT_DEDUPE_WINDOW_MS = 1200
const DEFAULT_COOKIE_TIMEOUT_MS = 1500
const TOAST_STYLE_BASE = [
  'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483646',
  'max-width:min(440px,calc(100vw - 32px))', 'padding:8px 12px', 'border-radius:8px',
  'background:rgba(17,24,39,.94)', 'box-shadow:0 8px 24px rgba(0,0,0,.28)',
  'font:12px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif',
  'pointer-events:none', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis',
].join(';')

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value))
  } catch (error) {
    return String(value)
  }
}

export function classifyDownloadLink(attrs = {}, pageHref = 'https://example.invalid/') {
  const rawHref = typeof attrs.href === 'string' ? attrs.href.trim() : ''
  if (!rawHref || rawHref.startsWith('#')) return null
  let url
  try {
    url = new URL(rawHref, pageHref)
  } catch (error) {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const hasDownloadAttr = attrs.download !== null && attrs.download !== undefined
  if (!hasDownloadAttr && !DOWNLOAD_EXT_RE.test(safeDecode(url.pathname))) return null
  return {
    url: url.href,
    explicit: hasDownloadAttr,
    downloadAttr: hasDownloadAttr ? String(attrs.download) : null,
  }
}

export function isPlainLeftClick(event) {
  if (!event) return false
  if (event.defaultPrevented) return false
  if (typeof event.button === 'number' && event.button !== 0) return false
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false
  return true
}

export function isOwnOhoAnchor(anchor) {
  if (!anchor) return false
  try {
    if (typeof anchor.getAttribute === 'function' && anchor.getAttribute(OHO_ANCHOR_ATTR) !== null) return true
    const href = typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') : anchor.href
    return /^\s*oho:/i.test(String(href || ''))
  } catch (error) {
    return false
  }
}

export function findAnchor(target) {
  let node = target
  if (!node) return null
  try {
    if (typeof node.closest === 'function') {
      const found = node.closest('a[href]')
      if (found) return found
    }
  } catch (error) {
  }
  while (node) {
    try {
      if (node.tagName && String(node.tagName).toLowerCase() === 'a') {
        if (typeof node.getAttribute !== 'function' || node.getAttribute('href') !== null) return node
      }
    } catch (error) {
      return null
    }
    node = node.parentElement || null
  }
  return null
}

export function sanitizeDownloadName(raw) {
  let name = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .replace(/[. ]+$/g, '')
  if (!name || name === '.' || name === '..') return ''
  const chars = [...name]
  if (chars.length <= MAX_NAME_CHARS) return name
  const dot = name.lastIndexOf('.')
  const tail = dot > 0 ? [...name.slice(dot)] : []
  const ext = tail.length > 0 && tail.length <= 16 ? name.slice(dot) : ''
  const stem = ext ? name.slice(0, dot) : name
  return [...stem].slice(0, MAX_NAME_CHARS - [...ext].length).join('') + ext
}

export function basenameFromUrl(href) {
  try {
    const url = new URL(String(href))
    const segment = url.pathname.split('/').filter(Boolean).pop() || ''
    return sanitizeDownloadName(safeDecode(segment) || segment)
  } catch (error) {
    return ''
  }
}

export function taskNameFromLink({ download, href } = {}, pageHref = 'https://example.invalid/') {
  const fromAttr = sanitizeDownloadName(download)
  if (fromAttr) return fromAttr
  let resolvedHref = href || ''
  try {
    resolvedHref = new URL(String(href || ''), pageHref).href
  } catch (error) {
  }
  return basenameFromUrl(resolvedHref) || 'download'
}

export function mergeCookieHeader(gmCookies, documentCookie = '') {
  const seen = new Set()
  const parts = []
  const list = Array.isArray(gmCookies)
    ? gmCookies.filter(cookie => cookie && typeof cookie.name === 'string' && cookie.name && cookie.value != null)
    : []
  list.sort((a, b) => String(b.path || '').length - String(a.path || '').length)
  for (const cookie of list) {
    if (seen.has(cookie.name)) continue
    seen.add(cookie.name)
    parts.push(`${cookie.name}=${cookie.value}`)
  }
  for (const chunk of String(documentCookie || '').split(';')) {
    const pair = chunk.trim()
    if (!pair) continue
    const eq = pair.indexOf('=')
    const name = (eq < 0 ? pair : pair.slice(0, eq)).trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    parts.push(eq < 0 ? pair : `${name}=${pair.slice(eq + 1).trim()}`)
  }
  return parts.join('; ')
}

export function listCookiesViaGm(gmCookie, url, timeoutMs = DEFAULT_COOKIE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (!gmCookie || typeof gmCookie.list !== 'function') {
      resolve(null)
      return
    }
    let done = false
    let timer = null
    const finish = (cookies) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve(Array.isArray(cookies) ? cookies : null)
    }
    timer = setTimeout(() => finish(null), timeoutMs)
    try {
      const maybe = gmCookie.list({ url }, (cookies) => finish(cookies))
      if (maybe && typeof maybe.then === 'function') {
        maybe.then(cookies => finish(cookies), () => finish(null))
      }
    } catch (error) {
      finish(null)
    }
  })
}

export function buildCaptureTask({ href, download, pageHref, userAgent, language, cookieHeader } = {}) {
  const target = classifyDownloadLink({ href, download }, pageHref)
  if (!target) return null
  const referer = String(pageHref || '')
  const headers = {
    'User-Agent': String(userAgent || ''),
    'Accept-Language': String(language || 'zh-CN'),
    Referer: referer,
  }
  if (cookieHeader) headers.Cookie = cookieHeader
  return {
    type: 'file',
    src: target.url,
    name: taskNameFromLink({ download: target.downloadAttr, href: target.url }, pageHref),
    headers,
    referer,
  }
}

export async function buildDownloadOhoUrl(task, deps = {}) {
  const pack = deps.packOhoTasks || packOhoTasks
  const build = deps.buildOhoUrl || buildOhoUrl
  const limit = deps.maxUrlLength || MAX_BATCH_URL_LENGTH
  let packedError = null
  try {
    const urls = await pack([task], limit)
    if (urls && urls[0]) return urls[0]
  } catch (error) {
    packedError = error
  }
  const fallback = build([task])
  if (fallback.length > limit) {
    throw packedError instanceof Error
      ? packedError
      : new Error(`下载任务打包后 ${fallback.length} 字符，超过单次协议上限 ${limit}`)
  }
  return fallback
}

export function installGlobalDownloadCapture(options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  const win = options.window || (typeof window !== 'undefined' ? window : null)
  const loc = options.location || (typeof location !== 'undefined' ? location : null)
  const nav = options.navigator || (typeof navigator !== 'undefined' ? navigator : null)
  const anchorProto = options.anchorProto || (typeof HTMLAnchorElement !== 'undefined' ? HTMLAnchorElement.prototype : null)
  if (!doc || !loc || !anchorProto || typeof anchorProto.click !== 'function' || typeof doc.addEventListener !== 'function') {
    return { installed: false, dispose() {}, readEnabled: () => true, writeEnabled() {} }
  }

  const gmCookie = options.gmCookie !== undefined
    ? options.gmCookie
    : (typeof GM_cookie !== 'undefined' ? GM_cookie : (typeof GM !== 'undefined' && GM && GM.cookie ? GM.cookie : null))
  const launch = options.launchOho || launchOhoUrls
  const buildUrl = options.buildUrl || buildDownloadOhoUrl
  const cookieTimeoutMs = Number.isFinite(options.cookieTimeoutMs) ? options.cookieTimeoutMs : DEFAULT_COOKIE_TIMEOUT_MS
  const dedupeWindowMs = Number.isFinite(options.dedupeWindowMs) ? options.dedupeWindowMs : DEFAULT_DEDUPE_WINDOW_MS
  const logInfo = options.logInfo || ((message) => { try { console.info('[nihility 下载接管]', message) } catch (error) {  } })
  const logWarn = options.logWarn || ((message, detail) => { try { console.warn('[nihility 下载接管]', message, detail || '') } catch (error) {  } })

  const getPref = options.getValue || (typeof GM_getValue === 'function' ? GM_getValue : null)
  const setPref = options.setValue || (typeof GM_setValue === 'function' ? GM_setValue : null)
  let fallbackStorage = null
  try {
    fallbackStorage = options.storage || win.localStorage || null
  } catch (error) {
    fallbackStorage = null
  }
  function readEnabled() {
    try {
      if (typeof getPref === 'function') {
        const value = getPref(CAPTURE_ENABLED_KEY, true)
        return !(value === false || value === 'false' || value === '0' || value === 0)
      }
      if (fallbackStorage) {
        const value = fallbackStorage.getItem(CAPTURE_ENABLED_KEY)
        return !(value === '0' || value === 'false')
      }
    } catch (error) {
    }
    return true
  }
  function writeEnabled(enabled) {
    try {
      if (typeof setPref === 'function') setPref(CAPTURE_ENABLED_KEY, enabled)
      else if (fallbackStorage) fallbackStorage.setItem(CAPTURE_ENABLED_KEY, enabled ? '1' : '0')
    } catch (error) {
    }
  }

  let toastTimer = null
  function showToast(message, kind = 'info') {
    try {
      const host = doc.body || doc.documentElement
      if (!host) return
      let el = typeof doc.getElementById === 'function' ? doc.getElementById(CAPTURE_TOAST_ID) : null
      if (!el) {
        el = doc.createElement('div')
        el.id = CAPTURE_TOAST_ID
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('role', 'status')
          el.setAttribute('aria-live', 'polite')
        }
        host.appendChild(el)
      }
      const isError = kind === 'error'
      el.textContent = message
      el.style.cssText = `${TOAST_STYLE_BASE};color:${isError ? '#fecaca' : '#d1fae5'};border:1px solid ${isError ? 'rgba(248,113,113,.55)' : 'rgba(52,211,153,.45)'}`
      if (toastTimer) clearTimeout(toastTimer)
      toastTimer = setTimeout(() => {
        toastTimer = null
        try {
          if (el && typeof el.remove === 'function') el.remove()
        } catch (error) {
        }
      }, isError ? 5000 : 3000)
    } catch (error) {
    }
  }

  function removeToast() {
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    try {
      const el = typeof doc.getElementById === 'function' ? doc.getElementById(CAPTURE_TOAST_ID) : null
      if (el && typeof el.remove === 'function') el.remove()
    } catch (error) {
    }
  }

  let menuTitle = ''
  function isTopWindow() {
    try {
      return Boolean(win) && win.top === win
    } catch (error) {
      return false
    }
  }
  function refreshMenu() {
    if (!isTopWindow() || typeof setMenuCommand !== 'function') return
    const title = readEnabled() ? '暂停全局下载接管' : '启用全局下载接管'
    if (title === menuTitle) return
    menuTitle = title
    try {
      setMenuCommand(CAPTURE_MENU_KEY, title, () => {
        const next = !readEnabled()
        writeEnabled(next)
        menuTitle = ''
        refreshMenu()
        showToast(next ? '已启用全局下载接管' : '已暂停全局下载接管（下载链接交回浏览器）', 'info')
        logInfo(next ? '已启用全局下载接管' : '已暂停全局下载接管')
      })
    } catch (error) {
      menuTitle = ''
    }
  }

  const nativeClick = anchorProto.click
  const fallbackAnchors = new WeakSet()
  const inFlightKeys = new Set()
  const recentKeys = new Map()
  let disposed = false

  function readAnchor(anchor) {
    try {
      return {
        href: anchor.getAttribute('href'),
        download: anchor.getAttribute('download'),
      }
    } catch (error) {
      return { href: null, download: null }
    }
  }

  function fallbackToBrowser(anchor) {
    if (!anchor || typeof nativeClick !== 'function') return
    fallbackAnchors.add(anchor)
    try {
      nativeClick.call(anchor)
    } catch (error) {
      logWarn('回退浏览器默认下载失败', error && error.message ? error.message : String(error))
    } finally {
      fallbackAnchors.delete(anchor)
    }
  }

  async function deliver(anchor, target, pageHref) {
    const name = taskNameFromLink({ download: target.downloadAttr, href: target.url }, pageHref)
    const key = `${target.url}\n${name}`
    const now = Date.now()
    for (const [recentKey, at] of recentKeys) {
      if (now - at > dedupeWindowMs) recentKeys.delete(recentKey)
    }
    if (inFlightKeys.has(key) || recentKeys.has(key)) {
      logInfo(`忽略重复的下载点击：${name}`)
      return { status: 'duplicate', name }
    }
    inFlightKeys.add(key)
    recentKeys.set(key, now)
    let launched = false
    try {
      let cookieHeader = ''
      try {
        const gmCookies = await listCookiesViaGm(gmCookie, target.url, cookieTimeoutMs)
        let docCookie = ''
        try {
          docCookie = String(doc.cookie || '')
        } catch (error) {
          docCookie = ''
        }
        cookieHeader = mergeCookieHeader(gmCookies, docCookie)
      } catch (error) {
        cookieHeader = ''
      }
      const task = buildCaptureTask({
        href: target.url,
        download: target.downloadAttr,
        pageHref,
        userAgent: nav ? nav.userAgent : '',
        language: (nav && nav.language) || 'zh-CN',
        cookieHeader,
      })
      if (!task) throw new Error('无法构造下载任务')
      const ohoUrl = await buildUrl(task)
      if (typeof ohoUrl !== 'string' || !/^oho:\/\//i.test(ohoUrl)) throw new Error('下载器协议 URL 无效')
      launch([ohoUrl])
      launched = true
      showToast(`已交给 fx 下载器：${task.name}`, 'info')
      logInfo(`已交给 fx 下载器：${task.name}`)
      return { status: 'sent', name: task.name, task }
    } catch (error) {
      recentKeys.delete(key)
      if (launched) {
        logWarn('下载器已唤起，但反馈/收尾出现异常', error && error.message ? error.message : String(error))
        return { status: 'sent', name }
      }
      const reason = error && error.message ? String(error.message) : String(error)
      logWarn('交给 fx 下载器失败，回退浏览器默认下载', reason)
      showToast(`交给 fx 下载器失败，已回退浏览器下载：${reason.slice(0, 100)}`, 'error')
      fallbackToBrowser(anchor)
      return { status: 'failed', name, error }
    } finally {
      inFlightKeys.delete(key)
    }
  }

  function onClick(event) {
    try {
      if (disposed || !readEnabled()) return
      if (!isPlainLeftClick(event)) return
      const anchor = findAnchor(event.target)
      if (!anchor || fallbackAnchors.has(anchor) || isOwnOhoAnchor(anchor)) return
      const pageHref = String(loc.href || '')
      const target = classifyDownloadLink(readAnchor(anchor), pageHref)
      if (!target) return
      event.preventDefault()
      try {
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
      } catch (error) {
      }
      try {
        if (typeof event.stopPropagation === 'function') event.stopPropagation()
      } catch (error) {
      }
      void deliver(anchor, target, pageHref)
    } catch (error) {
      logWarn('下载接管判断异常，保留浏览器默认行为', error && error.message ? error.message : String(error))
    }
  }

  function patchedClick(...args) {
    try {
      if (!disposed && readEnabled() && !fallbackAnchors.has(this) && !isOwnOhoAnchor(this)) {
        const pageHref = String(loc.href || '')
        const target = classifyDownloadLink(readAnchor(this), pageHref)
        if (target) {
          void deliver(this, target, pageHref)
          return undefined
        }
      }
    } catch (error) {
      logWarn('脚本点击接管判断异常，回退浏览器默认下载', error && error.message ? error.message : String(error))
    }
    return nativeClick.apply(this, args)
  }

  try {
    doc.addEventListener('click', onClick, true)
    anchorProto.click = patchedClick
    refreshMenu()
  } catch (error) {
    logWarn('安装全局下载接管失败', error && error.message ? error.message : String(error))
    return { installed: false, dispose() {}, readEnabled, writeEnabled }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    try {
      doc.removeEventListener('click', onClick, true)
    } catch (error) {
    }
    try {
      if (anchorProto.click === patchedClick) anchorProto.click = nativeClick
    } catch (error) {
    }
    removeToast()
    recentKeys.clear()
    inFlightKeys.clear()
  }

  return { installed: true, dispose, readEnabled, writeEnabled }
}
