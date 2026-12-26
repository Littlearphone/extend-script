export const PROTOCOL_BASE = 'oho://add/'
export const MAX_URL_LENGTH = 12000
export const MAX_BATCH_URL_LENGTH = 28000
export const OHO_ANCHOR_ATTR = 'data-nihility-oho-launch'

export function encodeBase64Url(text) {
  const bytes = new TextEncoder().encode(String(text))
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function downloaderRequestMeta(env = {}) {
  const loc = env.location || (typeof location !== 'undefined' ? location : null)
  const nav = env.navigator || (typeof navigator !== 'undefined' ? navigator : null)
  const cookie = env.cookie !== undefined
    ? String(env.cookie || '')
    : (typeof document !== 'undefined' ? String(document.cookie || '') : '')
  const referer = loc ? String(loc.href || '') : ''
  const headers = {
    'User-Agent': String((nav && nav.userAgent) || ''),
    'Accept': '*/*',
    'Accept-Language': String((nav && nav.language) || 'zh-CN'),
  }
  if (referer) headers.Referer = referer
  if (loc && loc.origin) headers.Origin = String(loc.origin)
  if (cookie) headers.Cookie = cookie
  return { headers, referer }
}

function firstUrl(group, label) {
  const url = Array.isArray(group && group.urls) ? group.urls[0] : ''
  if (!url) throw new Error(`${label}没有可用地址`)
  return url
}

function fileTask(group, name, label, common) {
  const src = firstUrl(group, label)
  const mirrors = [...new Set((group.urls || []).filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url)))]
  return {
    type: 'file',
    src,
    name,
    ...(mirrors.length > 1 ? { mirrors } : {}),
    ...common,
  }
}

export function tasksForStreams(prefix, streams, meta = {}) {
  const name = String(prefix || '').trim()
  if (!name) throw new Error('文件名前缀为空')
  if (!streams) throw new Error('没有可发送的流信息')
  const common = { headers: meta.headers || {}, referer: meta.referer || '' }
  if (streams.mode === 'progressive') {
    return [fileTask(streams.progressive, `${name}.mp4`, '整段视频', common)]
  }
  if (streams.mode === 'dash') {
    const out = []
    if (streams.audio) out.push(fileTask(streams.audio, `${name}_2.m4s`, '音频轨', common))
    out.push(fileTask(streams.video, `${name}_1.m4s`, '视频轨', common))
    return out
  }
  throw new Error(`不支持的流类型：${streams.mode || '未知'}`)
}

export function buildOhoUrl(tasks) {
  return PROTOCOL_BASE + encodeBase64Url(JSON.stringify(tasks))
}

export async function chooseFastestStreams(streams, probe) {
  if (!streams || typeof probe !== 'function') return streams
  const pick = async (group) => {
    if (!group || !Array.isArray(group.urls) || group.urls.length <= 1) return group
    let ranked = []
    let completeRanking = false
    try {
      const found = await probe(group.urls)
      const candidates = Array.isArray(found) ? found : (found ? [found] : [])
      completeRanking = Array.isArray(found) && candidates.length > 0
      ranked = candidates.filter((url, i) => group.urls.includes(url) && candidates.indexOf(url) === i)
    } catch (error) { /* 测速失败按原顺序回退 */ }
    if (!ranked.length) ranked = group.urls
    const extras = completeRanking ? [] : group.urls.filter((url) => !ranked.includes(url))
    return { ...group, urls: [...ranked, ...extras] }
  }
  if (streams.mode === 'progressive') {
    return { ...streams, progressive: await pick(streams.progressive) }
  }
  if (streams.mode === 'dash') {
    const [video, audio] = await Promise.all([pick(streams.video), streams.audio ? pick(streams.audio) : streams.audio])
    return { ...streams, video, audio }
  }
  return streams
}

export function chunkOhoUrls(tasks, maxLength = MAX_URL_LENGTH) {
  const urls = []
  let batch = []
  for (const task of tasks || []) {
    const next = [...batch, task]
    if (batch.length && buildOhoUrl(next).length > maxLength) {
      urls.push(buildOhoUrl(batch))
      batch = [task]
    } else {
      batch = next
    }
  }
  if (batch.length) urls.push(buildOhoUrl(batch))
  return urls
}

async function gzipBase64Url(text) {
  if (typeof CompressionStream !== 'function') throw new Error('当前浏览器不支持压缩批量发送')
  const compressed = new Blob([String(text)]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(compressed).arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export async function buildCompressedOhoUrl(tasks) {
  return 'oho://addz/' + await gzipBase64Url(JSON.stringify(tasks))
}

export async function packOhoTasks(tasks, maxLength = MAX_BATCH_URL_LENGTH) {
  if (!tasks || !tasks.length) return []
  const url = await buildCompressedOhoUrl(tasks)
  if (url.length > maxLength) {
    throw new Error(`一次发送 ${tasks.length} 个任务打包后 ${url.length} 字符，超过单次协议上限 ${maxLength}，请分批发送`)
  }
  return [url]
}

export function launchOhoUrls(urls) {
  for (const url of urls || []) {
    const a = document.createElement('a')
    a.href = url
    a.setAttribute(OHO_ANCHOR_ATTR, '1')
    a.style.display = 'none'
    const host = document.body || document.documentElement
    if (!host) throw new Error('页面尚未就绪，无法唤起本机下载器')
    host.appendChild(a)
    try {
      a.click()
    } finally {
      a.remove()
    }
  }
}
