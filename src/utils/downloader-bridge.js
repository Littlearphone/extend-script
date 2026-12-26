// 本机下载器协议：oho://add/<base64url(任务 JSON 数组)>。
// B 站 DASH 直接发两条 file 任务（音频先入队、视频后入队），文件名保留 _1/_2，交给 oho 自动合并任务配对。
export const PROTOCOL_BASE = 'oho://add/'
export const MAX_URL_LENGTH = 12000
export const MAX_BATCH_URL_LENGTH = 28000
// 我们自己的隐藏 oho 唤起 anchor 用这个属性标记；全局下载接管据此跳过，避免拦截自己。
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

// progressive：一条完整 mp4；DASH：先音频轨 _2.m4s、后视频轨 _1.m4s。
// oho mix 按同词干（去掉末尾 _数字）配对，且只让音频轨先落地可避免视频先落盘找不到配套。
// mirrors 保留所有实测可用的候选线路：下载器按小块轮转，个别线路慢/断时还能换。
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

// 发送前为每条轨选最快镜像：probe(urls) 返回最快 URL（通常是 bilibili-download 的
// probeMirrorSpeed）；结果移到 urls[0]，tasksForStreams 仍只发送选中的那一条。
// 测速异常或没有返回地址时保留原顺序，不阻止发送。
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

// 与 ohohoho 同一套批量投递：一次用户手势只够唤起一次自定义协议，多个 oho:// 会被浏览器静默丢弃。
// gzip 后放进 oho://addz/ 单条 URL；超过上限时抛明确错误让用户分批，而不是只送达第一批。
export async function packOhoTasks(tasks, maxLength = MAX_BATCH_URL_LENGTH) {
  if (!tasks || !tasks.length) return []
  const url = await buildCompressedOhoUrl(tasks)
  if (url.length > maxLength) {
    throw new Error(`一次发送 ${tasks.length} 个任务打包后 ${url.length} 字符，超过单次协议上限 ${maxLength}，请分批发送`)
  }
  return [url]
}

// 点击隐藏 <a> 交给系统自定义协议；浏览器限制一次手势的唤起次数时可能只成功前几条。
export function launchOhoUrls(urls) {
  for (const url of urls || []) {
    const a = document.createElement('a')
    a.href = url
    a.setAttribute(OHO_ANCHOR_ATTR, '1')
    a.style.display = 'none'
    // document-start 的脚本点击可能早于 <body>；退回 documentElement，避免自己的唤起在早期抛错。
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
