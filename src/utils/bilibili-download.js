
function pageWindow() {
  return typeof unsafeWindow === 'undefined' ? window : unsafeWindow
}

function cdnFetch(url, init) {
  const fetchImpl = pageWindow().fetch || fetch
  return fetchImpl.call(pageWindow(), url, init)
}

function directoryPicker() {
  return pageWindow().showDirectoryPicker || window.showDirectoryPicker
}

export function supportsDirectoryPicker() {
  return typeof directoryPicker() === 'function'
}

let cachedDirectory = null

export function getCachedDirectory() {
  return cachedDirectory
}

const HANDLE_DB = 'nihility-script'
const HANDLE_STORE = 'directories'
const HANDLE_KEY = 'download-dir'

function openHandleDB() {
  const factory = pageWindow().indexedDB || indexedDB
  return new Promise((resolve, reject) => {
    const request = factory.open(HANDLE_DB, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(HANDLE_STORE)) db.createObjectStore(HANDLE_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readStoredHandle() {
  try {
    const db = await openHandleDB()
    return await new Promise((resolve, reject) => {
      const request = db.transaction(HANDLE_STORE, 'readonly').objectStore(HANDLE_STORE).get(HANDLE_KEY)
      request.onsuccess = () => resolve(request.result || null)
      request.onerror = () => reject(request.error)
    })
  } catch (error) {
    return null
  }
}

async function storeHandle(handle) {
  try {
    const db = await openHandleDB()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite')
      tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch (error) {
  }
}

export async function pickDirectory() {
  const picker = directoryPicker()
  if (typeof picker !== 'function') return null
  const host = pageWindow().showDirectoryPicker ? pageWindow() : window
  cachedDirectory = await picker.call(host, { mode: 'readwrite', startIn: 'downloads' })
  await storeHandle(cachedDirectory)
  return cachedDirectory
}

export async function peekDirectoryInfo() {
  const remembered = await readStoredHandle()
  if (!remembered) return { name: null, permission: 'none' }
  const name = typeof remembered.name === 'string' ? remembered.name : ''
  let permission = 'unknown'
  try {
    if (typeof remembered.queryPermission === 'function') {
      permission = await remembered.queryPermission({ mode: 'readwrite' })
    }
  } catch (error) {
  }
  return { name, permission }
}

export async function recallDirectory() {
  const remembered = await readStoredHandle()
  if (!remembered) return null
  try {
    if (typeof remembered.queryPermission === 'function') {
      let state = await remembered.queryPermission({ mode: 'readwrite' })
      if (state === 'prompt' && typeof remembered.requestPermission === 'function') {
        state = await remembered.requestPermission({ mode: 'readwrite' })
      }
      if (state !== 'granted') return null
    }
    cachedDirectory = remembered
    return remembered
  } catch (error) {
    return null
  }
}

const hostSlots = new Map()

function hostSlot(host) {
  let slot = hostSlots.get(host)
  if (!slot) {
    slot = { active: 0, waiters: [] }
    hostSlots.set(host, slot)
  }
  return slot
}

function acquireSlot(host, limit) {
  const slot = hostSlot(host)
  if (slot.active < limit) {
    slot.active++
    return Promise.resolve(() => releaseSlot(slot))
  }
  return new Promise(resolve => slot.waiters.push(resolve))
}

function releaseSlot(slot) {
  const next = slot.waiters.shift()
  if (next) {
    next(() => releaseSlot(slot))
    return
  }
  slot.active--
}

export function connectionStats() {
  let total = 0
  const byHost = {}
  for (const [host, slot] of hostSlots) {
    if (!slot.active) continue
    byHost[host] = slot.active
    total += slot.active
  }
  return { total, byHost }
}

function makeConnectionLimit() {
  const playingHosts = playingStreamHosts()
  return url => {
    if (!playingHosts.size) return CONNECTIONS_ON_PLAYING_HOST
    return playingHosts.has(hostOf(url)) ? CONNECTIONS_ON_PLAYING_HOST : CONNECTIONS_ON_MIRROR_HOST
  }
}

async function openFirstStream(urls, limitFor) {
  let lastError = null
  for (const url of urls) {
    const release = await acquireSlot(hostOf(url), limitFor(url))
    try {
      const response = await cdnFetch(url)
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
      return { response, release }
    } catch (error) {
      release()
      lastError = error
    }
  }
  throw lastError || new Error('没有可用的下载地址')
}

function abortError() {
  const error = new Error('已停止')
  error.name = 'AbortError'
  return error
}

function throwIfStopped(shouldStop) {
  if (shouldStop?.()) throw abortError()
}

const READ_IDLE_TIMEOUT = 15_000

function readWithTimeout(reader) {
  let timer = null
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('读取超时：15 秒没有新数据')), READ_IDLE_TIMEOUT)
  })
  return Promise.race([reader.read(), timeout]).finally(() => clearTimeout(timer))
}

const hostRates = new Map()   // host → { bytes, ms }（指数衰减，只代表最近的样本）

function recordHostRate(host, bytes, ms) {
  if (!bytes || ms <= 0) return
  const current = hostRates.get(host) || { bytes: 0, ms: 0 }
  current.bytes = current.bytes * 0.6 + bytes
  current.ms = current.ms * 0.6 + ms
  hostRates.set(host, current)
}

export async function probeMirrorSpeed(urls, {
  fetchImpl,
  sampleBytes = 1024 * 1024,
  timeoutMs = 3500,
  signal,
  returnRanked = false,
} = {}) {
  const mirrors = mirrorUrls((urls || []).filter(url => typeof url === 'string' && /^https?:\/\//i.test(url)))
  if (!mirrors.length) return ''
  const sample = Math.max(1, Number(sampleBytes) || 256 * 1024)
  const limit = Math.max(50, Number(timeoutMs) || 1800)
  const request = fetchImpl || (typeof cdnFetch === 'function' ? cdnFetch : null)
  if (!request) return mirrors[0]
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now())
  const safeFetch = fetchImpl ? fetchImpl : (url, init) => request(url, init)
  const measure = (url) => new Promise((resolve) => {
    const controller = new AbortController()
    let timer = null
    let finished = false
    let reader = null
    const cleanup = () => {
      if (timer) clearTimeout(timer)
      timer = null
      try { if (signal && onOuterAbort) signal.removeEventListener('abort', onOuterAbort) } catch (error) { /* 忽略 */ }
    }
    const finish = (result) => {
      if (finished) return
      finished = true
      cleanup()
      try { if (reader) reader.cancel().catch(() => {}) } catch (error) { /* 忽略 */ }
      try { controller.abort() } catch (error) { /* 忽略 */ }
      resolve(result)
    }
    const onOuterAbort = () => finish({ url, ok: false, error: 'aborted' })
    if (signal) {
      if (signal.aborted) {
        resolve({ url, ok: false, error: 'aborted' })
        return
      }
      signal.addEventListener('abort', onOuterAbort, { once: true })
    }
    timer = setTimeout(() => finish({ url, ok: false, error: 'timeout' }), limit)
    ;(async () => {
      const started = now()
      try {
        const response = await safeFetch(url, {
          headers: { Range: `bytes=0-${sample - 1}` },
          signal: controller.signal,
        })
        if (!response || !response.ok) throw new Error(`HTTP ${response ? response.status : '?'}`)
        let bytes = 0
        if (response.body && typeof response.body.getReader === 'function') {
          reader = response.body.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            bytes += value ? value.byteLength : 0
            if (bytes >= sample) break
          }
        } else if (typeof response.arrayBuffer === 'function') {
          const buffer = await response.arrayBuffer()
          bytes = buffer.byteLength || 0
        }
        const ms = Math.max(0.1, now() - started)
        if (!bytes) throw new Error('empty probe')
        recordHostRate(hostOf(url), Math.min(bytes, sample), ms)
        finish({ url, host: hostOf(url), ok: true, bytes, ms, rate: bytes / ms })
      } catch (error) {
        finish({ url, ok: false, error: error?.message || String(error) })
      }
    })()
  })
  const results = await Promise.all(mirrors.map(measure))
  const ranked = results.filter((result) => result.ok).sort((a, b) => b.rate - a.rate)
  if (returnRanked) return ranked.length ? ranked.map((result) => result.url) : mirrors.slice()
  return ranked.length ? ranked[0].url : mirrors[0]
}

function rateOf(host) {
  const stat = hostRates.get(host)
  return stat && stat.ms > 0 ? stat.bytes / stat.ms : 0   // bytes per ms
}

function chooseMirror(mirrors, sampled, index, attemptOffset, attempt) {
  if (mirrors.length === 1) return mirrors[0]
  if (attempt > 0) return mirrors[(index + attemptOffset + attempt) % mirrors.length]
  const fresh = mirrors.find(url => !sampled.has(hostOf(url)))
  if (fresh) {
    sampled.add(hostOf(fresh))
    return fresh
  }
  if (Math.random() < 0.05) return mirrors[Math.floor(Math.random() * mirrors.length)]
  const weights = mirrors.map(url => rateOf(hostOf(url)) ** 2)
  const sum = weights.reduce((total, weight) => total + weight, 0)
  if (!sum) return mirrors[Math.floor(Math.random() * mirrors.length)]
  let pick = Math.random() * sum
  for (let i = 0; i < mirrors.length; i++) {
    pick -= weights[i]
    if (pick <= 0) return mirrors[i]
  }
  return mirrors[mirrors.length - 1]
}

function logThroughput(filename, bytes, startedAt, links) {
  const seconds = Math.max((performance.now() - startedAt) / 1000, 0.001)
  log(`${filename}：${formatBytes(bytes)} / ${seconds.toFixed(1)}s = ${formatBytes(bytes / seconds)}/s（${links} 条连接）`)
}

export async function existsWithContent(directory, filename) {
  try {
    const handle = await directory.getFileHandle(filename)
    const file = await handle.getFile()
    return file.size > 0
  } catch (error) {
    return false
  }
}

export function tempNameFor(filename) {
  const dot = filename.lastIndexOf('.')
  return `${dot > 0 ? filename.slice(0, dot) : filename}.part`
}

export async function writeStreamToFile(directory, filename, urls, onProgress, { concurrency = 1, shouldStop } = {}) {
  const limitFor = makeConnectionLimit()
  if (concurrency > 1) {
    try {
      return await writeStreamChunked(directory, filename, urls, onProgress, concurrency, limitFor, shouldStop)
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      log(`并发分片改用整段：${error.message}`)
      onProgress?.({ received: 0, total: 0 })
    }
  }
  return writeStreamSerial(directory, filename, urls, onProgress, limitFor, shouldStop)
}

function log(message) {
  if (typeof logger !== 'undefined' && logger?.debug) {
    logger.debug(message)
  }
}

async function writeStreamSerial(directory, filename, urls, onProgress, limitFor, shouldStop) {
  const startedAt = performance.now()
  const tempName = tempNameFor(filename)
  const fileHandle = await directory.getFileHandle(tempName, { create: true })
  const writable = await fileHandle.createWritable()
  let release = null
  try {
    const opened = await openFirstStream(urls, limitFor)
    const { response } = opened
    release = opened.release
    const total = Number(response.headers.get('content-length')) || 0
    const reader = response.body.getReader()
    let received = 0
    onProgress?.({ received, total })
    for (;;) {
      throwIfStopped(shouldStop)
      const { done, value } = await readWithTimeout(reader)
      if (done) break
      await writable.write(value)
      received += value.byteLength
      onProgress?.({ received, total })
    }
    await writable.close()
    logThroughput(filename, total, startedAt, 1)
    return { fileHandle, directory, tempName, filename }
  } catch (error) {
    await writable.abort().catch(() => {})
    await directory.removeEntry(tempName).catch(() => {})
    throw error
  } finally {
    release?.()
  }
}

const CHUNK_SIZE = 4 * 1024 * 1024
const CHUNK_ATTEMPTS = 4
const CONNECTIONS_ON_PLAYING_HOST = 2
const CONNECTIONS_ON_MIRROR_HOST = 5

function hostOf(url) {
  try {
    return new URL(url).host
  } catch (error) {
    return url
  }
}

function mirrorUrls(urls) {
  const seen = new Set()
  const mirrors = []
  for (const url of urls) {
    const host = hostOf(url)
    if (seen.has(host)) continue
    seen.add(host)
    mirrors.push(url)
  }
  return mirrors
}

export function playingStreamHosts() {
  const hosts = new Set()
  let raw = null
  try {
    raw = pageWindow().__playinfo__
  } catch (error) {
    return hosts
  }
  const data = raw?.data?.dash || raw?.data?.durl ? raw.data : (raw?.result?.video_info || raw?.result)
  const pick = stream => {
    const url = stream?.base_url || stream?.url
    if (typeof url === 'string' && url.startsWith('http')) hosts.add(hostOf(url))
  }
  pick(data?.dash?.video?.[0])
  pick(data?.dash?.audio?.[0])
  pick(data?.durl?.[0])
  return hosts
}

const rangeIgnoringHosts = new Set()

async function probeTotalSize(urls, limitFor) {
  for (const url of urls) {
    const release = await acquireSlot(hostOf(url), limitFor(url))
    try {
      const response = await cdnFetch(url, { headers: { Range: 'bytes=0-0' } })
      if (response.status === 200) {
        rangeIgnoringHosts.add(hostOf(url))
      }
      if (response.status !== 206) {
        try {
          await response.body?.cancel()
        } catch (error) { /* 忽略 */ }
        continue
      }
      const total = Number((response.headers.get('content-range') || '').split('/')[1]) || 0
      try {
        await response.body?.cancel()
      } catch (error) { /* 忽略 */ }
      if (total > 0) return total
    } catch (error) {
    } finally {
      release()
    }
  }
  return 0
}

async function writeStreamChunked(directory, filename, urls, onProgress, concurrency, limitFor, shouldStop) {
  const startedAt = performance.now()
  const mirrors = mirrorUrls(urls).filter(url => !rangeIgnoringHosts.has(hostOf(url)))
  if (!mirrors.length) throw new Error('这些镜像不支持 Range（已记下，本页不再尝试分片）')
  const total = await probeTotalSize(mirrors, limitFor)
  if (!total) throw new Error('服务端不支持 Range')
  if (total < CHUNK_SIZE * 2) throw new Error('文件太小，不值得分片')

  const tempName = tempNameFor(filename)
  const fileHandle = await directory.getFileHandle(tempName, { create: true })
  const writable = await fileHandle.createWritable()
  const chunkCount = Math.ceil(total / CHUNK_SIZE)
  const workers = Math.min(concurrency, chunkCount)
  if (workers < 2) throw new Error('可用镜像不足')
  let received = 0
  let nextIndex = 0
  let failReason = null
  const done = new Set()
  const progressOfChunk = new Map()
  const sampledHosts = new Set()

  const fetchChunk = async (index, attemptOffset) => {
    const chunkStart = index * CHUNK_SIZE
    const end = Math.min(chunkStart + CHUNK_SIZE, total) - 1
    let lastError = null
    for (let attempt = 0; attempt < CHUNK_ATTEMPTS; attempt++) {
      throwIfStopped(shouldStop)
      const from = progressOfChunk.get(index) ?? chunkStart
      if (from > end) return true
      const url = chooseMirror(mirrors, sampledHosts, index, attemptOffset, attempt)
      const release = await acquireSlot(hostOf(url), limitFor(url))
      const fetchStartedAt = performance.now()
      let fetchedBytes = 0
      try {
        const response = await cdnFetch(url, {
          headers: { Range: `bytes=${from}-${end}` },
        })
        if (response.status === 200) {
          rangeIgnoringHosts.add(hostOf(url))
          throw new Error(`分片 ${index} 返回 200（该 host 忽略 Range）`)
        }
        if (response.status !== 206 || !response.body) {
          throw new Error(`分片 ${index} 返回 ${response.status}`)
        }
        const reader = response.body.getReader()
        let offset = from
        for (;;) {
          throwIfStopped(shouldStop)
          const { done: finished, value } = await readWithTimeout(reader)
          if (finished) break
          await writable.write({ type: 'write', position: offset, data: value })
          offset += value.byteLength
          received += value.byteLength
          fetchedBytes += value.byteLength
          progressOfChunk.set(index, offset)
          onProgress?.({ received, total })
        }
        if (offset <= end) throw new Error(`分片 ${index} 只到 ${offset}/${end}`)
        return true
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        lastError = error
        log(`分片 ${index} 走 ${hostOf(url)} 失败（${attempt + 1}/${CHUNK_ATTEMPTS}）：${error.message}`)
      } finally {
        recordHostRate(hostOf(url), fetchedBytes, performance.now() - fetchStartedAt)
        release()
      }
    }
    throw lastError || new Error(`分片 ${index} 下载失败`)
  }

  const runWorker = async workerIndex => {
    while (!failReason) {
      throwIfStopped(shouldStop)
      const index = nextIndex++
      if (index >= chunkCount) return
      try {
        await fetchChunk(index, workerIndex)
        done.add(index)
      } catch (error) {
        failReason = failReason || error
        return
      }
    }
  }

  const fillMissingSerially = async () => {
    for (let index = 0; index < chunkCount; index++) {
      throwIfStopped(shouldStop)
      if (done.has(index)) continue
      await fetchChunk(index, 0)
      done.add(index)
    }
  }

  try {
    await Promise.all(Array.from({ length: workers }, (_, index) => runWorker(index)))
    if (failReason) {
      log(`分片并发中止（${failReason.message}），改为串行补齐剩余分片（已下的字节保留）`)
      await fillMissingSerially()
    }
    await writable.truncate(total)
    await writable.close()
    logThroughput(filename, total, startedAt, workers)
    return { fileHandle, directory, tempName, filename }
  } catch (error) {
    await writable.abort().catch(() => {})
    await directory.removeEntry(tempName).catch(() => {})
    throw error
  }
}

export async function publishDownloadedFile({ fileHandle, directory, tempName, filename }) {
  if (typeof fileHandle.move === 'function') {
    await fileHandle.move(filename)
    return
  }
  const target = await directory.getFileHandle(filename, { create: true })
  const writable = await target.createWritable()
  try {
    await fileHandle.getFile().stream().pipeTo(writable)
  } catch (error) {
    await writable.abort().catch(() => {})
    throw error
  }
  await directory.removeEntry(tempName).catch(() => {})
}

export async function discardDownloadedFile({ directory, tempName }) {
  await directory.removeEntry(tempName).catch(() => {})
}

async function readAllToBlob(urls, onProgress, shouldStop) {
  const { response, release } = await openFirstStream(urls, makeConnectionLimit())
  try {
    const total = Number(response.headers.get('content-length')) || 0
    const reader = response.body.getReader()
    const BATCH = 16 * 1024 * 1024
    const parts = []
    let batch = []
    let batched = 0
    let received = 0
    for (;;) {
      throwIfStopped(shouldStop)
      const { done, value } = await readWithTimeout(reader)
      if (done) break
      batch.push(value)
      batched += value.byteLength
      received += value.byteLength
      onProgress?.({ received, total })
      if (batched >= BATCH) {
        parts.push(new Blob(batch))
        batch = []
        batched = 0
      }
    }
    if (batch.length) parts.push(new Blob(batch))
    return new Blob(parts, { type: response.headers.get('content-type') || 'application/octet-stream' })
  } finally {
    release()
  }
}

export async function saveStreamAsDownload(filename, urls, onProgress, shouldStop) {
  const blob = await readAllToBlob(urls, onProgress, shouldStop)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return blob.size
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = value / 1024
  let index = 0
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024
    index++
  }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[index]}`
}

export function formatPercent(received, total) {
  if (!total) return formatBytes(received)
  return `${((received / total) * 100).toFixed(1)}% (${formatBytes(received)} / ${formatBytes(total)})`
}

export function formatSpeed(bytesPerSecond) {
  const value = Number(bytesPerSecond) || 0
  if (value <= 0) return ''
  return `${formatBytes(value)}/s`
}
