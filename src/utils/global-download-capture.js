// 全局普通下载接管（任意 http(s) 页面，document-start 初始化）：
// 拦截“普通文件下载”的 <a> 左键点击与脚本 anchor.click()，生成 file 任务交给本机 fx 下载器（oho://addz/…）。
// 只接管下载入口：不嗅探媒体/网页；只认显式 download 属性或常见普通下载扩展名；失败回退浏览器默认下载。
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

// 常见“普通下载”文件类型；故意不含 mp4/m3u8/mp3/图片/html 等媒体与网页（交回浏览器或油猴嗅探）。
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

/**
 * 判断一个 <a> 是否属于“普通下载”：
 * 显式 download 属性（含空值）且 URL 为 http(s)，或 URL pathname 以常见下载扩展名结尾（忽略 query/hash/大小写）。
 * @param {{ href?: string|null, download?: string|null }} attrs getAttribute 原值（download 为 null 表示无属性）
 * @param {string} pageHref 当前页面 URL，用于解析相对地址
 * @returns {{ url: string, explicit: boolean, downloadAttr: string|null } | null}
 */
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

// 只接普通左键点击：修饰键（交给浏览器新标签/新窗口/另存等）、非左键、已被别处 preventDefault 的都不碰。
export function isPlainLeftClick(event) {
  if (!event) return false
  if (event.defaultPrevented) return false
  if (typeof event.button === 'number' && event.button !== 0) return false
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false
  return true
}

// 我们自己的隐藏 oho 唤起 anchor 必须跳过，否则会把“唤起下载器”的点击当成普通下载再接管一次。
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
    // 落到手工向上找 parent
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
  // 名字会进 fx 保存路径：截断时保留扩展名，给下载器的重名后缀留出 Windows 路径预算。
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
    // href 不合法时交给 basenameFromUrl 回落
  }
  return basenameFromUrl(resolvedHref) || 'download'
}

// 合并 Cookie：GM_cookie.list({url}) 的结果按 path 更长的优先并去重（同名取第一条），
// 再用 document.cookie 补齐 GM 拿不到的名字（GM_cookie 不可用/失败时就是纯 document.cookie）。
export function mergeCookieHeader(gmCookies, documentCookie = '') {
  const seen = new Set()
  const parts = []
  const list = Array.isArray(gmCookies)
    ? gmCookies.filter(cookie => cookie && typeof cookie.name === 'string' && cookie.name && cookie.value != null)
    : []
  // 稳定排序：path 长的在前，同一 path 保持 GM 返回顺序（RFC 6265 更具体的路径先发）。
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

// Tampermonkey 的 GM_cookie.list 支持 Promise 与回调两种；Violentmonkey 只有 Promise。
// 兼容两种形状；超时/报错/不是数组都返回 null，让调用方回退 document.cookie。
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

// 优先 oho://addz/<gzip base64url>（复用 downloader-bridge.packOhoTasks，含 28000 上限校验）；
// 压缩不可用（老浏览器/注入环境没有 CompressionStream）时兜底未压缩 oho://add/<base64url>。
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

/**
 * 安装全局下载接管。返回 { installed, dispose, readEnabled, writeEnabled }。
 * 依赖可通过 options 注入（测试用）；默认读浏览器全局与 Tampermonkey API。
 */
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
  const logInfo = options.logInfo || ((message) => { try { console.info('[nihility 下载接管]', message) } catch (error) { /* 日志失败忽略 */ } })
  const logWarn = options.logWarn || ((message, detail) => { try { console.warn('[nihility 下载接管]', message, detail || '') } catch (error) { /* 日志失败忽略 */ } })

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
      // 偏好读取失败按启用处理
    }
    return true
  }
  function writeEnabled(enabled) {
    try {
      if (typeof setPref === 'function') setPref(CAPTURE_ENABLED_KEY, enabled)
      else if (fallbackStorage) fallbackStorage.setItem(CAPTURE_ENABLED_KEY, enabled ? '1' : '0')
    } catch (error) {
      // 写偏好失败不影响本次接管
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
          // 页面已移除 toast
        }
      }, isError ? 5000 : 3000)
    } catch (error) {
      // 反馈失败不能影响下载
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
      // 忽略
    }
  }

  // 菜单只在顶层窗口注册：iframe 会各注册一份，同名条目合并但回调会在每个 frame 跑。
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

  // 只在“已 preventDefault 且投递失败”时回退：直接调保存的原生 click，绕过我们的 prototype 补丁；
  // 派发的 click 事件若冒泡，document 监听据 fallbackAnchors 放行，避免再次接管形成回环。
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

  // 用户左键点击：document 捕获阶段最先看到；命中才 preventDefault + 阻止同一事件继续传播
  // （站点自己的 click 处理器若再触发表单/导航会双下载，所以这里用 stopImmediatePropagation；
  // 代价是命中普通下载链接的那次点击不再传给站点统计/菜单类监听。未命中的点击完全不碰。）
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
        // 继续尝试 stopPropagation
      }
      try {
        if (typeof event.stopPropagation === 'function') event.stopPropagation()
      } catch (error) {
        // 已 preventDefault，仍继续投递
      }
      void deliver(anchor, target, pageHref)
    } catch (error) {
      logWarn('下载接管判断异常，保留浏览器默认行为', error && error.message ? error.message : String(error))
    }
  }

  // 脚本触发的 anchor.click()（含 detached anchor）：不调用原生 click，命中则自己投递；
  // 未命中/暂停/自己的 oho anchor 原样走原生 click。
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
      // 忽略
    }
    try {
      if (anchorProto.click === patchedClick) anchorProto.click = nativeClick
    } catch (error) {
      // 忽略
    }
    removeToast()
    recentKeys.clear()
    inFlightKeys.clear()
  }

  return { installed: true, dispose, readEnabled, writeEnabled }
}
