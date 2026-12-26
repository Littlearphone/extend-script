import { logger } from './logger.js'

const MEDIA_PATTERN = /\.(m4s|mp4)(\?|$)/i
const PLAYURL_PATTERN = /\/playurl\b/
const RATE_TTL = 10 * 60 * 1000
const MIN_SWITCH_GAIN = 1.5
const PROBE_BYTES = 512 * 1024
const PROBE_HOST_LIMIT = 8

function pageWindowRef() {
  return typeof unsafeWindow === 'undefined' ? window : unsafeWindow
}

const hostRates = new Map()
const pathUrls = new Map()
const badHosts = new Set()
let probing = 0
const probedHosts = new Set()
let rewriteCount = 0
let routingEnabled = false
const chosenHostByPath = new Map()
const SLOW_HOST_RATE = 3 * 1024 * 1024
const missedPaths = []
const loggedSwitches = new Map()
let lastMediaHost = ''
let lastMediaPath = ''

function recordRate(host, bytes, ms) {
  if (!host || !bytes || !ms || ms < 5) return
  const rate = bytes / ms
  const previous = hostRates.get(host)
  const next = previous && Date.now() - previous.at < RATE_TTL
    ? previous.rate * 0.5 + rate * 0.5
    : rate
  hostRates.set(host, { rate: next, at: Date.now() })
}

function rateOf(host) {
  const entry = hostRates.get(host)
  if (!entry || Date.now() - entry.at > RATE_TTL) return 0
  return entry.rate
}

function hostOf(url) {
  try { return new URL(url, location.href).host } catch (error) { return '' }
}

async function probeHost(win, url) {
  const host = hostOf(url)
  if (!host || badHosts.has(host) || rateOf(host) > 0) return
  if (probing >= 2 || probedHosts.size >= PROBE_HOST_LIMIT) return
  probedHosts.add(host)
  probing++
  try {
    const started = win.performance.now()
    let firstChunkAt = 0
    let bytes = 0
    const response = await win.fetch(url, { headers: { Range: `bytes=0-${PROBE_BYTES - 1}` } })
    if (response.status !== 206 && !response.ok) {
      badHosts.add(host)
      return
    }
    const reader = response.body.getReader()
    while (bytes < PROBE_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      if (!firstChunkAt) firstChunkAt = win.performance.now()
      bytes += value.length
    }
    try { await reader.cancel() } catch (error) { /* 忽略 */ }
    const transferMs = win.performance.now() - (firstChunkAt || started)
    recordRate(host, bytes, transferMs)
    logger.debug(`播放选路：探测 ${host} → ${(rateOf(host) * 1000 / 1024 / 1024).toFixed(2)} MB/s`)
  } catch (error) {
    badHosts.add(host)
  } finally {
    probing--
  }
}

function collectCandidates(json) {
  const data = json?.data || json?.result
  const dash = data?.dash || data?.video_info?.dash
  if (!dash && !data?.durl && !data?.video_info?.durl) return
  const streams = [...(dash?.video || []), ...(dash?.audio || [])]
  const durl = data?.durl?.[0] || data?.video_info?.durl?.[0]
  if (durl) streams.push(durl)
  for (const stream of streams) {
    const urls = [stream?.base_url || stream?.url, ...(stream?.backup_url || [])].filter(Boolean)
    for (const raw of urls) {
      let url
      try { url = new URL(raw) } catch (error) { continue }
      const key = url.pathname
      const hosts = pathUrls.get(key) || new Map()
      if (!hosts.has(url.host)) hosts.set(url.host, url.href)
      pathUrls.set(key, hosts)
    }
  }
}

function bestHostFor(pathname, currentHost) {
  const hosts = pathUrls.get(pathname)
  if (!hosts || hosts.size < 2) return ''
  const usable = [...hosts.keys()]
    .map(host => ({ host, rate: rateOf(host) }))
    .filter(item => item.rate > 0 && !badHosts.has(item.host))
  if (!usable.length) return ''
  usable.sort((a, b) => b.rate - a.rate)
  const best = usable[0]
  const current = rateOf(currentHost)
  if (!current || current >= SLOW_HOST_RATE) return ''
  if (best.rate < current * MIN_SWITCH_GAIN) return ''
  return best.host
}

function rewriteMediaUrl(fullUrl) {
  if (!routingEnabled) return fullUrl
  if (/-1-3\d{4,5}\.m4s/.test(fullUrl)) return fullUrl
  let url
  try { url = new URL(fullUrl, location.href) } catch (error) { return fullUrl }
  lastMediaHost = url.host
  lastMediaPath = url.pathname
  if (!pathUrls.has(url.pathname) && missedPaths.length < 12 && !missedPaths.includes(url.pathname)) missedPaths.push(url.pathname)
  const sticky = chosenHostByPath.get(url.pathname)
  if (sticky && sticky !== url.host) {
    url.host = sticky
    return url.href
  }
  const target = bestHostFor(url.pathname, url.host)
  if (!target) return fullUrl
  chosenHostByPath.set(url.pathname, target)
  url.host = target
  rewriteCount++
  const file = url.pathname.split('/').pop()
  if (loggedSwitches.get(file) !== target) {
    loggedSwitches.set(file, target)
    logger.debug(`播放选路：${file} 从 ${lastMediaHost} 换到 ${target}`)
  }
  return url.href
}

export function setPlaybackRouting(enabled) {
  routingEnabled = enabled === true
  chosenHostByPath.clear()
  logger.debug(`播放选路：${routingEnabled ? '开' : '关'}`)
}

export function isPlaybackRoutingEnabled() {
  return routingEnabled
}

export function installPlaybackTuning() {
  const win = pageWindowRef()
  if (win.__nihilityPlaybackTuned) return
  win.__nihilityPlaybackTuned = true

  try {
    const raw = GM_getValue('bilibili-playback-route', false)
    routingEnabled = raw === true || raw === 'true'
  } catch (error) { /* 本地开发没有 GM_* 就用默认值（关） */ }

  const prototype = win.XMLHttpRequest.prototype
  const rawOpen = prototype.open
  const rawSend = prototype.send

  prototype.open = function (method, url, ...rest) {
    try {
      const full = String(url)
      this.__nihilityMediaUrl = MEDIA_PATTERN.test(full) ? full : ''
      this.__nihilityPlayurl = PLAYURL_PATTERN.test(full) ? full : ''
      if (this.__nihilityMediaUrl && method === 'GET') {
        const rewritten = rewriteMediaUrl(full)
        if (rewritten !== full) {
          this.__nihilityRewrittenFrom = full
          return rawOpen.call(this, method, rewritten, ...rest)
        }
      }
    } catch (error) {
    }
    return rawOpen.call(this, method, url, ...rest)
  }

  prototype.send = function (...args) {
    const xhr = this
    if (xhr.__nihilityMediaUrl) {
      const startedAt = win.performance.now()
      xhr.addEventListener('loadend', () => {
        try {
          const bytes = xhr.response?.byteLength || Number(xhr.getResponseHeader('content-length')) || 0
          const host = hostOf(xhr.responseURL || xhr.__nihilityMediaUrl)
          recordRate(host, bytes, win.performance.now() - startedAt)
          if (xhr.status >= 400 && host) badHosts.add(host)
        } catch (error) { /* 忽略 */ }
      })
    }
    if (xhr.__nihilityPlayurl) {
      xhr.addEventListener('loadend', () => {
        try {
          let json = null
          if (xhr.responseType === '' || xhr.responseType === 'text') {
            json = JSON.parse(xhr.responseText)
          } else if (xhr.responseType === 'json') {
            json = xhr.response
          } else if (typeof xhr.response === 'string') {
            json = JSON.parse(xhr.response)
          }
          if (!json) return
          collectCandidates(json)
          scheduleProbes(win)
        } catch (error) { /* 不是 JSON 就算了 */ }
      })
    }
    return rawSend.apply(this, args)
  }

  pollPlayinfo(win)
  logger.debug('播放选路已安装')
  win.__nihilityPlaybackDebug = () => ({
    rates: [...hostRates.entries()].map(([host, item]) => [host, Number((item.rate * 1000).toFixed(1))]),
    paths: [...pathUrls.entries()].map(([pathname, hosts]) => [pathname.split('/').pop(), [...hosts.keys()]]),
    bad: [...badHosts],
    rewrites: rewriteCount,
    routing: routingEnabled,
    missed: missedPaths.map(item => item.split('/').pop()),
    lastPath: lastMediaPath.split('/').pop(),
  })
}

function pollPlayinfo(win) {
  let tries = 0
  const timer = setInterval(() => {
    tries++
    try {
      let raw = win.__playinfo__
      if (typeof raw === 'string') raw = JSON.parse(raw)
      if (raw) {
        collectCandidates(raw)
        scheduleProbes(win)
      }
    } catch (error) { /* 忽略 */ }
    if (pathUrls.size > 0 || tries >= 40) clearInterval(timer)
  }, 500)
}

const probeQueue = []
let probeScheduled = false

function scheduleProbes(win) {
  for (const hosts of pathUrls.values()) {
    for (const [host, url] of hosts.entries()) {
      if (rateOf(host) > 0 || badHosts.has(host)) continue
      if (probeQueue.some(item => item.url === url)) continue
      probeQueue.push({ url, win })
    }
  }
  if (probeScheduled) return
  probeScheduled = true
  setTimeout(runProbeQueue, 1500)
}

async function runProbeQueue() {
  probeScheduled = false
  while (probing < 2 && probeQueue.length) {
    const item = probeQueue.shift()
    await probeHost(item.win, item.url)
  }
  if (probeQueue.length) setTimeout(runProbeQueue, 800)
}

export function installPlaybackStats(video) {
  if (!video || video.dataset.nihilityStats) return
  video.dataset.nihilityStats = '1'

  const stats = {
    stalls: 0,
    stallMs: 0,
    droppedFrames: 0,
    lastHost: '',
    lastStallAt: 0,
  }
  win0().__nihilityPlaybackStats = stats

  let waitingSince = 0
  video.addEventListener('waiting', () => {
    waitingSince = performance.now()
    stats.stalls++
    stats.lastStallAt = Date.now()
    stats.lastHost = lastMediaHost
    const ahead = bufferedAhead(video)
    const stalledWithBuffer = Number(ahead) > 8
    logger.debug(`播放卡顿：第 ${stats.stalls} 次等待数据（缓冲 ${ahead}s，线路 ${lastMediaHost || '未知'}）`)
    if (stalledWithBuffer) {
      stats.stallsWithBuffer = (stats.stallsWithBuffer || 0) + 1
      const quality = video.getVideoPlaybackQuality?.() || {}
      logger.warn(`缓冲还有 ${ahead}s 却卡了（第 ${stats.stallsWithBuffer} 次）：丢帧 ${quality.droppedVideoFrames ?? '?'}/${quality.totalVideoFrames ?? '?'}` +
        '，这类多半是解码或音频轨，不是下载速度')
    }
  })
  video.addEventListener('playing', () => {
    if (!waitingSince) return
    stats.stallMs += Math.round(performance.now() - waitingSince)
    waitingSince = 0
  })
  const sampleQuality = () => {
    try {
      const quality = video.getVideoPlaybackQuality?.()
      if (quality) stats.droppedFrames = quality.droppedVideoFrames
    } catch (error) { /* 忽略 */ }
    setTimeout(sampleQuality, 5000)
  }
  sampleQuality()
}

function win0() {
  return pageWindowRef()
}

function bufferedAhead(video) {
  try {
    const time = video.currentTime
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= time && time <= video.buffered.end(i)) {
        return (video.buffered.end(i) - time).toFixed(1)
      }
    }
    return '0.0'
  } catch (error) {
    return '?'
  }
}
