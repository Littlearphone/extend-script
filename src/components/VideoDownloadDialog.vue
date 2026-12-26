<template>
  <!-- 收起形态：只留一个小条，页面照常操作，下载不停 -->
  <div class="nihility-download-mini" v-if="state.collapsed" @click="expandDownloadDialog">
    <span class="mini-dot" :class="{ 'is-running': state.running }"></span>
    <span class="mini-text">{{ miniText }}</span>
    <!-- 下载中直接在收起的小条上给「停止」：弹窗已经自动收了，别让用户为了停止再点开 -->
    <span class="mini-stop" v-if="state.running" title="停止下载（当前这一集会被中断）" @click.stop="stopRequested = true">停止</span>
    <span class="mini-action">展开</span>
    <!-- 下载中不给"彻底关掉"：那会把循环一起带走 -->
    <span class="mini-close" v-if="!state.running" title="关掉（会丢掉这次的列表）" @click.stop="closeDownloadDialog">×</span>
  </div>

  <div class="nihility-download-mask" v-else @pointerdown="handleMaskPointerDown" @click.self="handleMaskClick">
    <div class="nihility-download-dialog">
      <header class="download-header">
        <div class="download-title">
          <span class="download-title-text">{{ listTitle || '视频下载' }}</span>
          <span class="download-title-sub" v-if="!loading && !loadError">共 {{ rows.length }} 个视频</span>
        </div>
        <!-- 「关闭」和「收起」对用户是同一件事：把窗口弄走、别打断下载。
             所以只留一个 ×（＝收起），要彻底结束这次会话时用底部那个「关闭」。 -->
        <button class="download-header-button is-close" title="收起（下载继续）"
                @click="collapseDownloadDialog">×</button>
      </header>

      <div class="download-loading display-flex-center" v-if="loading">正在读取视频列表…</div>
      <div class="download-loading download-error display-flex-center" v-else-if="loadError">{{ loadError }}</div>

      <template v-else>
        <div class="download-toolbar">
          <label class="download-select-all">
            <input type="checkbox" :checked="allChecked" @change="toggleAll($event.target.checked)"/>
            <span>全选</span>
          </label>
          <span class="download-selected">已选 {{ selectedCount }} 个</span>
          <!-- 清晰度：请求一律要"这个账号能给的最全一档"，所以换这个选择**不会多发任何请求**，
               只是在响应带回来的整个阶梯里本地挑（挑"不高于它、最接近的一档"）。 -->
          <label class="download-quality"
                 title="按“不高于此档、该集自己能给的最高档”下载：某集没有 4K 会自动降到它的最高档，不会失败。这是偏好不是保证，实际拿到哪一档看状态列。">
            <span>清晰度</span>
            <select :value="state.quality" :disabled="state.running"
                    @change="setDownloadQuality($event.target.value)">
              <option v-for="option in QUALITY_OPTIONS" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <label class="download-quality" title="单个文件的**分片**并发：把文件切成 4MB 的段并发拉，各段摊到不同镜像 host 上。和播放器**同一个 host** 时每个 host 最多 2 条连接（h1.1 每 host 6 条，播放器还要用），**不同 host** 时放开到 5 条（留 1 条给播放与页面请求）。分不清对面是 h1.1 还是 h2，所以默认不分片；某一片失败会先换镜像重试，全都失败才退回整段重下。注意：视频轨与音频轨**本来就并行**下，这个选项不管它们。">
            <span>并发</span>
            <select :value="state.concurrency" :disabled="state.running"
                    @change="setDownloadConcurrency($event.target.value)">
              <option v-for="option in CONCURRENCY_OPTIONS" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <!-- 记住的目录得能改：不点它的话用户没法知道下到哪、也没法换 -->
          <button class="download-dir" :disabled="state.running" @click="changeDirectory" :title="directoryTitle">
            {{ directoryName ? `目录：${directoryName}` : '选择目录' }}
          </button>
          <span class="download-hint">
            直接存进所选目录：<code>&lt;前缀&gt;_1.m4s</code> 视频轨、<code>&lt;前缀&gt;_2.m4s</code> 音频轨；合并用
            <a class="download-hint-link" :href="MERGE_PAGE" target="_blank" rel="noreferrer">ffmpeg-merge</a>
          </span>
          <button class="download-refresh" :disabled="state.running"
                  title="重新读取这一页的视频列表（会丢掉勾选、前缀改动和进度）" @click="load">刷新列表</button>
        </div>

        <div class="download-table-wrap">
          <table class="download-table">
            <colgroup>
              <col style="width: 34px"/>
              <col style="width: 42px"/>
              <col/>
              <col style="width: 340px"/>
              <col style="width: 58px"/>
              <col style="width: 186px"/>
            </colgroup>
            <thead>
            <tr>
              <th></th>
              <th>#</th>
              <th>文件名前缀</th>
              <th>状态</th>
              <th>时长</th>
              <th>操作</th>
            </tr>
            </thead>
            <tbody>
            <tr v-for="(row, index) in rows" :key="row.item.key" :class="`is-${row.phase}`">
              <td>
                <input type="checkbox" v-model="row.checked" style="margin-left: 8px;"/>
              </td>
              <td class="cell-index">{{ index + 1 }}</td>
              <td>
                <div class="prefix-cell">
                  <input class="download-prefix" type="text" v-model="row.prefix" :disabled="row.phase === 'running'"
                         :title="row.item.title" :placeholder="row.item.title"/>
                  <!-- 名字是兜底来的（页面上那个字段是投稿工具生成的编号）→ 显式提醒核对，别静默给个错名字 -->
                  <span class="prefix-warn" v-if="row.item.nameAuto"
                        title="页面上那一集显示的名字像是投稿工具生成的编号，这里已退回用视频标题/序号，建议核对">⚠</span>
                </div>
                <!-- 前缀本来就是从标题来的（title === name，prefix === safeFileName(name)），
                     所以平时不重复渲染标题；只有手改过前缀才把原标题补在下面，免得改完忘了原来叫什么 -->
                <div class="prefix-origin" v-if="row.prefix !== row.item.prefix" :title="row.item.title">
                  原标题：{{ row.item.title }}
                </div>
              </td>
              <td class="cell-status">
                <div class="status-text" :class="`is-${row.phase}`" :title="statusDetail(row)">
                  <span class="status-quality" v-if="row.quality && row.phase === 'running'">{{ row.quality }}</span>
                  {{ statusText(row) }}
                </div>
                <div class="status-bar" v-if="row.phase === 'running'">
                  <!-- 总量还没凑齐时**不画填充**：以前这里画的是"40% 宽的滑块左右扫"（is-unknown），
                       它的右边缘会从 40% 扫到 100% 再扫回来，看起来就是"先涨到 100% 又退回 0"。
                       没有真实百分比就不给假进度，宁可空着（状态行有字节数和速度）。 -->
                  <div class="status-bar-fill" v-if="row.tracksKnown"
                       :style="{ width: `${(row.percent * 100).toFixed(1)}%` }"></div>
                </div>
              </td>
              <td class="cell-duration">{{ formatDuration(row.item.duration) }}</td>
              <td>
                <div class="download-row-actions">
                  <button class="download-row-button" :disabled="state.running" @click="downloadRows([row])">
                    下载
                  </button>
                  <button class="download-row-button is-downloader" :disabled="sending" title="发送到本机下载器；DASH 会直接发音频+视频两条任务" @click="sendRowsToDownloader([row])">
                    发送到下载器
                  </button>
                </div>
              </td>
            </tr>
            </tbody>
          </table>
        </div>

        <footer class="download-footer">
          <span class="download-notice" :class="{ 'is-warn': !!notice }">{{ notice || defaultNotice }}</span>
          <div class="download-actions">
            <button class="download-button" :disabled="!selectedCount || state.running" @click="downloadSelected">
              {{ state.running ? `下载中… (${state.finished}/${state.total})` : `下载选中 (${selectedCount})` }}
            </button>
            <button class="download-button is-send" :disabled="!selectedCount || sending" @click="sendSelectedToDownloader">
              {{ sending ? '发送中…' : `发送到下载器 (${selectedCount})` }}
            </button>
            <button class="download-button is-plain" v-if="state.running" @click="stopRequested = true">停止</button>
            <button class="download-button is-plain" v-else @click="closeDownloadDialog">关闭</button>
          </div>
        </footer>
      </template>
    </div>
  </div>
</template>
<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { collectVideoItems, formatDuration, resolveStreams, safeFileName } from '../utils/bilibili.js'
import {
  discardDownloadedFile,
  existsWithContent,
  formatBytes,
  formatPercent,
  formatSpeed,
  connectionStats,
  getCachedDirectory,
  peekDirectoryInfo,
  pickDirectory,
  probeMirrorSpeed,
  recallDirectory,
  publishDownloadedFile,
  saveStreamAsDownload,
  supportsDirectoryPicker,
  writeStreamToFile,
} from '../utils/bilibili-download.js'
import {
  closeDownloadDialog,
  collapseDownloadDialog,
  CONCURRENCY_OPTIONS,
  expandDownloadDialog,
  QUALITY_OPTIONS,
  setDownloadConcurrency,
  setDownloadQuality,
  videoDownloadList,
  videoDownloadState as state,
} from '../utils/bilibili-download-state.js'
import { chooseFastestStreams, downloaderRequestMeta, launchOhoUrls, packOhoTasks, tasksForStreams } from '../utils/downloader-bridge.js'

const MERGE_PAGE = 'https://littlearphone.github.io/ffmpeg-merge/'

const rows = ref(videoDownloadList.rows)
const listTitle = computed(() => videoDownloadList.title)
const loading = ref(true)
const loadError = ref('')
const notice = ref('')
const stopRequested = ref(false)
const sending = ref(false)

const selectedCount = computed(() => rows.value.filter(row => row.checked).length)
const allChecked = computed(() => rows.value.length > 0 && rows.value.every(row => row.checked))
const miniText = computed(() => {
  if (!state.running) return `已下载 ${state.finished} 个`
  const current = rows.value.find(row => row.phase === 'running')
  const percent = current?.tracksKnown && current.total
    ? `${((current.received / current.total) * 100).toFixed(0)}%`
    : ''
  const speed = formatSpeed(current?.speed)
  const extra = [percent, speed].filter(Boolean).join(' ')
  return `下载中 ${state.finished}/${state.total}${extra ? ` · ${extra}` : ''}`
})
const liveConnections = ref(0)
const directoryName = ref('')
const directoryIsDiskRoot = ref(false)
const directoryPermission = ref('unknown')
let liveTimer = null

function applyDirectoryName(name) {
  const raw = String(name ?? '')
  directoryIsDiskRoot.value = !raw || /^[\\/]+$/.test(raw)
  directoryName.value = directoryIsDiskRoot.value ? '磁盘根目录' : raw
}

const directoryTitle = computed(() => {
  if (!directoryName.value) return '选择下载目录（选一次就会记住）'
  const root = directoryIsDiskRoot.value ? '（浏览器不暴露盘符）' : ''
  const hint = {
    granted: '已授权，下载时直接写入',
    prompt: '下载时会再确认一次',
    denied: '权限已被拒绝，需要重选',
  }[directoryPermission.value] || ''
  return `当前下载目录：${directoryName.value}${root}${hint ? ` · ${hint}` : ''}，点击更换`
})
const defaultNotice = computed(() => supportsDirectoryPicker()
  ? '首次下载选一次目录，之后就记住它（可能只需确认一次「允许编辑文件」）'
  : '当前浏览器不支持选择目录，文件会直接进下载目录（两个文件请手动放到同一个文件夹）')

function toggleAll(checked) {
  rows.value.forEach(row => row.checked = checked)
}

function statusText(row) {
  if (row.phase === 'running') {
    const speed = formatSpeed(row.speed)
    const amount = row.tracksKnown && row.total
      ? `${((row.received / row.total) * 100).toFixed(1)}%`
      : formatBytes(row.received)
    const links = liveConnections.value > 0 ? ` · ${liveConnections.value} 连接` : ''
    return `${row.label || '准备中'} ${amount}${speed ? ` · ${speed}` : ''}${links}`
  }
  if (row.phase === 'done') {
    const note = row.qualityNote ? `（${row.qualityNote}）` : ''
    return `完成 · ${row.quality}${note}${row.skipped ? ' · 已存在跳过' : ''}`
  }
  if (row.phase === 'error') return row.message
  return '待下载'
}

function statusDetail(row) {
  if (row.phase !== 'running') return statusText(row)
  const speed = formatSpeed(row.speed)
  const perTrack = Object.entries(row.trackSpeeds || {})
    .filter(([, value]) => value > 0)
    .map(([name, value]) => `${name} ${formatSpeed(value)}`)
    .join(' · ')
  const perLink = row.speed && liveConnections.value > 0
    ? ` · 每条 ${formatSpeed(row.speed / liveConnections.value)}`
    : ''
  return `${row.label || '准备中'} ${formatPercent(row.received, row.total)}${speed ? ` · 合计 ${speed}` : ''}${perTrack ? ` · ${perTrack}` : ''}${perLink}`
}

let maskPressTarget = null

function handleMaskPointerDown(event) {
  maskPressTarget = event.target
}

function handleMaskClick(event) {
  if (maskPressTarget !== event.currentTarget) return
  maskPressTarget = null
  collapseDownloadDialog()
}

function handleKeydown(event) {
  if (event.key !== 'Escape') return
  collapseDownloadDialog()
}

function currentPageKey() {
  return `${location.pathname}${location.search}`
}

async function load() {
  if (state.running) {
    notice.value = '下载中不刷新列表'
    return
  }
  loading.value = true
  loadError.value = ''
  try {
    const result = await collectVideoItems()
    const newRows = result.items.map(item => ({
      item,
      checked: false,
      prefix: item.prefix,
      quality: '',
      qualityNote: '',
      phase: 'idle',
      message: '',
      label: '',
      percent: 0,
      speed: 0,
      trackSpeeds: {},
      tracksKnown: false,
      received: 0,
      total: 0,
      skipped: false,
    }))
    if (newRows.length === 1) newRows[0].checked = true
    videoDownloadList.title = result.title
    videoDownloadList.rows = newRows
    videoDownloadList.pageKey = currentPageKey()
    rows.value = newRows
  } catch (error) {
    loadError.value = error.message || String(error)
    logger.warn('读取 B 站视频列表失败', error)
  } finally {
    loading.value = false
  }
}

function validate(targets) {
  const prefixes = targets.map(row => safeFileName(row.prefix))
  const duplicated = prefixes.find((prefix, index) => prefixes.indexOf(prefix) !== index)
  if (duplicated) return `前缀重复：${duplicated}，同一个目录里会互相覆盖`
  if (prefixes.some(prefix => !prefix)) return '文件名前缀不能为空'
  return ''
}

async function downloadSelected() {
  await downloadRows(rows.value.filter(row => row.checked))
}

async function sendRowsToDownloader(targets) {
  if (sending.value) return
  const list = (targets || []).filter(row => row && row.item)
  if (!list.length) return
  const invalid = validate(list)
  if (invalid) {
    notice.value = invalid
    return
  }
  sending.value = true
  const tasks = []
  const failures = []
  let okVideos = 0
  try {
    for (let i = 0; i < list.length; i++) {
      const row = list[i]
      notice.value = `正在解析并发送 (${i + 1}/${list.length})：${row.prefix || row.item.title || '视频'}`
      try {
        const streams = await resolveStreams(row.item, { preferQn: state.quality })
        notice.value = `正在测速选择最快线路 (${i + 1}/${list.length})：${row.prefix || row.item.title || '视频'}`
        const fastest = await chooseFastestStreams(streams, (urls) => probeMirrorSpeed(urls, { returnRanked: true }))
        const meta = downloaderRequestMeta()
        const sent = tasksForStreams(safeFileName(row.prefix), fastest, meta)
        tasks.push(...sent)
        okVideos++
      } catch (error) {
        failures.push(`${row.prefix || row.item?.title || '视频'}：${error?.message || String(error)}`)
      }
    }
    if (tasks.length) {
      launchOhoUrls(await packOhoTasks(tasks))
      const detail = tasks.length > 1
        ? `共 ${tasks.length} 条轨道（音频轨在前，合并交给 oho 自动任务）`
        : `共 ${tasks.length} 条任务`
      notice.value = failures.length
        ? `已发送 ${okVideos} 个视频 / ${tasks.length} 条任务；${failures.length} 个失败：${failures[0]}`
        : `已交给本机下载器：${detail}`
    } else {
      notice.value = `发送到下载器失败：${failures[0] || '没有可发送的任务'}`
    }
  } catch (error) {
    notice.value = `发送到下载器失败：${error?.message || String(error)}`
    logger.warn('发送到下载器失败', error)
  } finally {
    sending.value = false
  }
}

async function sendSelectedToDownloader() {
  await sendRowsToDownloader(rows.value.filter(row => row.checked))
}

async function changeDirectory() {
  if (state.running) return
  try {
    const handle = await pickDirectory()
    if (handle) {
      applyDirectoryName(handle.name)
      directoryPermission.value = 'granted'
    }
  } catch (error) {
    if (error?.name !== 'AbortError') {
      notice.value = '更换目录失败'
    }
  }
}

async function downloadRows(targets) {
  if (state.running) return
  const list = (targets || []).filter(row => row && row.phase !== 'running')
  if (!list.length) return
  const invalid = validate(list)
  if (invalid) {
    notice.value = invalid
    return
  }
  notice.value = ''
  let directory = getCachedDirectory()
  if (!directory) {
    directory = await recallDirectory()
  }
  if (!directory && supportsDirectoryPicker()) {
    try {
      directory = await pickDirectory()
    } catch (error) {
      notice.value = '没有选择目录，已取消下载'
      return
    }
  }
  if (directory) {
    applyDirectoryName(directory.name)
    directoryPermission.value = 'granted'
  }
  state.running = true
  state.finished = 0
  state.total = list.length
  state.dialogOpen = true
  stopRequested.value = false
  collapseDownloadDialog()
  let stopped = false
  try {
    for (const row of list) {
      if (stopRequested.value) {
        stopped = true
        notice.value = `已停止，还剩 ${state.total - state.finished} 个没下`
        break
      }
      await downloadRow(row, directory)
      if (stopRequested.value) {
        stopped = true
        notice.value = `已停止，还剩 ${state.total - state.finished} 个没下`
        break
      }
      state.finished++
    }
  } finally {
    state.running = false
    state.dialogOpen = true
    if (stopped) expandDownloadDialog()
  }
}

async function downloadRow(row, directory) {
  row.phase = 'running'
  row.label = '取流地址'
  row.percent = 0
  row.speed = 0
  row.trackSpeeds = {}
  const pending = []
  const trackProgress = new Map()
  let expectedTracks = 1
  let sampledAt = 0
  let sampledBytes = 0
  let lastEmitAt = 0
  const trackSamples = new Map()
  const reportOf = label => progress => {
    trackProgress.set(label, progress)
    const trackNow = performance.now()
    const trackSample = trackSamples.get(label)
    if (!trackSample) {
      trackSamples.set(label, { at: trackNow, bytes: progress.received, speed: 0 })
    } else if (trackNow - trackSample.at >= 300) {
      const instant = (progress.received - trackSample.bytes) / ((trackNow - trackSample.at) / 1000)
      trackSample.speed = trackSample.speed > 0 ? trackSample.speed * 0.65 + instant * 0.35 : instant
      trackSample.at = trackNow
      trackSample.bytes = progress.received
    }
    const now = performance.now()
    if (now - lastEmitAt < 100) return
    lastEmitAt = now
    let received = 0
    let total = 0
    for (const item of trackProgress.values()) {
      received += item.received
      total += item.total
    }
    const known = [...trackProgress.values()].filter(item => (item.total || 0) > 0).length
    const allKnown = known >= expectedTracks
    row.received = received
    row.total = total
    row.tracksKnown = allKnown
    row.percent = allKnown && total ? received / total : 0
    row.label = trackProgress.size > 1 ? '视频+音频' : label
    if (!sampledAt) {
      sampledAt = now
      sampledBytes = received
    } else if (now - sampledAt >= 300) {
      const instant = (received - sampledBytes) / ((now - sampledAt) / 1000)
      row.speed = row.speed > 0 ? row.speed * 0.65 + instant * 0.35 : instant
      sampledAt = now
      sampledBytes = received
    }
    row.trackSpeeds = Object.fromEntries(
      [...trackSamples].map(([name, sample]) => [name, sample.speed]).filter(([, speed]) => speed > 0)
    )
  }
  try {
    const streams = await resolveStreams(row.item, { preferQn: state.quality })
    row.quality = streams.quality
    const wanted = QUALITY_OPTIONS.find(option => option.value === Number(state.quality))?.label
    row.qualityNote = wanted && wanted !== '最高' && streams.quality !== wanted ? `此集没有 ${wanted}` : ''
    const prefix = safeFileName(row.prefix)
    row.skipped = false
    const tasks = []
    if (streams.mode === 'progressive') {
      expectedTracks = 1
      trackProgress.set('整段', { received: 0, total: streams.progressive.size || 0 })
    } else {
      expectedTracks = streams.audio ? 2 : 1
      trackProgress.set('视频', { received: 0, total: streams.video.size || 0 })
      if (streams.audio) trackProgress.set('音频', { received: 0, total: streams.audio.size || 0 })
    }
    const seededTotal = [...trackProgress.values()].reduce((sum, item) => sum + (item.total || 0), 0)
    if (seededTotal) {
      row.total = seededTotal
      row.percent = 0
    }
    if (streams.mode === 'progressive') {
      tasks.push(saveTrack(row, directory, `${prefix}.mp4`, streams.progressive.urls, '整段', reportOf('整段')))
    } else {
      tasks.push(saveTrack(row, directory, `${prefix}_1.m4s`, streams.video.urls, '视频', reportOf('视频')))
      if (streams.audio) {
        tasks.push(saveTrack(row, directory, `${prefix}_2.m4s`, streams.audio.urls, '音频', reportOf('音频')))
      }
    }
    const settled = await Promise.allSettled(tasks)
    for (const result of settled) {
      if (result.status === 'fulfilled' && result.value) pending.push(result.value)
    }
    const failed = settled.find(result => result.status === 'rejected')
    if (failed) throw failed.reason
    for (const task of [...pending].reverse()) {
      await publishDownloadedFile(task)
    }
    row.phase = 'done'
    row.percent = 1
    row.received = row.total
    row.speed = 0
  } catch (error) {
    for (const task of pending) {
      await discardDownloadedFile(task).catch(() => {})
    }
    row.speed = 0
    if (error?.name === 'AbortError') {
      row.phase = 'idle'
      row.percent = 0
      row.received = 0
      row.tracksKnown = false
      row.label = ''
      return
    }
    row.phase = 'error'
    row.message = error.message || String(error)
    logger.warn(`下载失败：${row.item.title}`, error)
  }
}

async function saveTrack(row, directory, filename, urls, label, report) {
  row.label = label
  const shouldStop = () => stopRequested.value
  if (!directory) {
    await saveStreamAsDownload(filename, urls, report, shouldStop)
    return null
  }
  if (await existsWithContent(directory, filename)) {
    row.skipped = true
    return null
  }
  return writeStreamToFile(directory, filename, urls, report, { concurrency: state.concurrency, shouldStop })
}

onMounted(() => {
  if (videoDownloadList.rows.length && videoDownloadList.pageKey === currentPageKey()) {
    loading.value = false
  } else {
    load()
  }
  window.addEventListener('keydown', handleKeydown)
  peekDirectoryInfo().then(info => {
    if (info.name !== null && !directoryName.value) applyDirectoryName(info.name)
    directoryPermission.value = info.permission
  })
  liveTimer = setInterval(() => {
    liveConnections.value = state.running ? connectionStats().total : 0
  }, 400)
})
onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  clearInterval(liveTimer)
})
</script>
<style lang="scss" scoped>
.nihility-download-mini {
  right: 24px;
  bottom: 24px;
  display: flex;
  z-index: 200;
  color: #f0f0f0;
  cursor: pointer;
  font-size: 13px;
  padding: .5em 1em;
  position: fixed;
  border-radius: 999px;
  pointer-events: all;
  align-items: center;
  gap: .5em;
  background-color: #16161af2;
  box-shadow: 0 6px 24px #000000aa;

  &:hover {
    background-color: #1f1f28;
  }

  .mini-dot {
    width: .55em;
    height: .55em;
    border-radius: 50%;
    background-color: #8ee08e;

    &.is-running {
      background-color: #409eff;
      animation: download-pulse 1s ease-in-out infinite;
    }
  }

  .mini-stop {
    color: #ffb36b;
    padding: 0 .1em;

    &:hover {
      color: #ffd479;
    }
  }

  .mini-action {
    color: #b5dcff;
  }

  .mini-close {
    color: #fff6;
    padding: 0 .1em;
    font-size: 15px;
    line-height: 1;

    &:hover {
      color: #fff;
    }
  }
}

.nihility-download-mask {
  inset: 0;
  display: flex;
  z-index: 200;
  position: fixed;
  pointer-events: all;
  align-items: center;
  justify-content: center;
  background-color: #00000080;
  backdrop-filter: blur(4px);
}

.nihility-download-dialog {
  width: min(1240px, 94vw);
  display: flex;
  color: #f0f0f0;
  overflow: hidden;
  max-height: 84vh;
  font-size: 13px;
  border-radius: 12px;
  flex-direction: column;
  background-color: #16161af2;
  box-shadow: 0 12px 48px #000000aa;

  .download-header {
    display: flex;
    flex: none;
    padding: .8em 1em;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid #ffffff1a;

    .download-title {
      display: flex;
      gap: .6em;
      align-items: baseline;
      min-width: 0;

      .download-title-text {
        font-size: 15px;
        font-weight: bold;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }

      .download-title-sub {
        color: #ffffff80;
        white-space: nowrap;
      }
    }

    .download-header-button {
      border: 0;
      color: #fff9;
      cursor: pointer;
      padding: .25em .6em;
      border-radius: 4px;
      background-color: #ffffff14;

      &:hover:not(:disabled) {
        color: #fff;
        background-color: #ffffff26;
      }

      &.is-close {
        font-size: 18px;
        line-height: 1.1;
        background: none;

        &:disabled {
          cursor: not-allowed;
          opacity: .3;
        }
      }
    }
  }

  .download-loading {
    flex: 1;
    padding: 3em;
    color: #fff9;

    &.download-error {
      color: #ff9a9a;
    }
  }

  .download-toolbar {
    gap: .8em;
    display: flex;
    flex: none;
    padding: .6em 1em;
    align-items: center;
    border-bottom: 1px solid #ffffff1a;

    .download-select-all {
      gap: .3em;
      display: flex;
      cursor: pointer;
      align-items: center;
      white-space: nowrap;
    }

    .download-selected {
      color: #b5dcff;
      white-space: nowrap;
    }

    .download-hint {
      color: #ffffff66;
      overflow: hidden;
      margin-left: auto;
      white-space: nowrap;
      text-overflow: ellipsis;

      code {
        padding: 0 .3em;
        color: #b5dcff;
        border-radius: 3px;
        background-color: #ffffff14;
      }

      .download-hint-link {
        color: #b5dcff;
        text-decoration: underline;
        text-underline-offset: 2px;

        &:hover {
          color: #fff;
        }
      }
    }

    .download-dir {
      flex: none;
      overflow: hidden;
      max-width: 12em;
      color: #fff9;
      cursor: pointer;
      white-space: nowrap;
      text-overflow: ellipsis;
      padding: .25em .6em;
      border-radius: 4px;
      border: 0;
      background-color: #ffffff14;

      &:hover:not(:disabled) {
        color: #fff;
        background-color: #ffffff26;
      }

      &:disabled {
        cursor: not-allowed;
        opacity: .4;
      }
    }

    .download-refresh {
      flex: none;
      color: #fff9;
      cursor: pointer;
      padding: .25em .6em;
      border-radius: 4px;
      border: 0;
      background-color: #ffffff14;

      &:hover:not(:disabled) {
        color: #fff;
        background-color: #ffffff26;
      }

      &:disabled {
        cursor: not-allowed;
        opacity: .4;
      }
    }

    .download-quality {
      flex: none;
      gap: .35em;
      display: flex;
      color: #ffffff99;
      align-items: center;

      select {
        color: #f0f0f0;
        cursor: pointer;
        padding: .2em .3em;
        border-radius: 4px;
        border: 1px solid #ffffff33;
        background-color: #ffffff14;

        &:disabled {
          cursor: not-allowed;
          opacity: .5;
        }

        option {
          color: #1a1a1a;
        }
      }
    }
  }

  .download-table-wrap {
    flex: 1;
    overflow: auto;
  }

  .download-table {
    width: 100%;
    border-spacing: 0;
    table-layout: fixed;

    th, td {
      padding: .4em .5em;
      text-align: left;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      border-bottom: 1px solid #ffffff0f;
    }

    thead th {
      top: 0;
      z-index: 1;
      color: #ffffff99;
      position: sticky;
      font-weight: normal;
      background-color: #1e1e24;
    }

    tbody tr:hover {
      background-color: #ffffff0a;
    }

    .cell-index,
    .cell-duration {
      color: #ffffff80;
    }

    .cell-duration {
      text-align: left;
    }

    .download-prefix {
      flex: 1;
      min-width: 0;
      color: #f0f0f0;
      padding: .25em .4em;
      padding-right: 1.25em;
      border-radius: 4px;
      border: 1px solid #ffffff33;
      background-color: #ffffff0f;

      &:focus {
        outline: none;
        border-color: #409eff;
      }
    }

    .prefix-cell {
      gap: .3em;
      display: flex;
      position: relative;
      align-items: center;
    }

    .prefix-origin {
      color: #ffffff66;
      overflow: hidden;
      font-size: 11px;
      margin-top: .2em;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .prefix-warn {
      top: 50%;
      right: .45em;
      cursor: help;
      color: #ffb36b;
      position: absolute;
      transform: translateY(-50%);
    }

    .cell-status {
      .status-quality {
        color: #ffd479;
        margin-right: .4em;
        padding: 0 .3em;
        border-radius: 3px;
        background-color: #ffd47922;
      }

      .status-text {
        color: #ffffff99;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;

        &.is-done {
          color: #8ee08e;
        }

        &.is-error {
          color: #ff9a9a;
        }

        &.is-running {
          color: #b5dcff;
        }
      }

      .status-bar {
        height: 3px;
        margin-top: .3em;
        overflow: hidden;
        border-radius: 2px;
        background-color: #ffffff1f;

        .status-bar-fill {
          height: 100%;
          background-color: #409eff;
          transition: width .2s linear;
        }
      }
    }

    .download-row-button {
      cursor: pointer;
      color: #b5dcff;
      padding: .25em .6em;
      border-radius: 4px;
      border: 1px solid #409eff66;
      background-color: #409eff1f;

      &:hover:not(:disabled) {
        background-color: #409eff3d;
      }

      &:disabled {
        cursor: not-allowed;
        opacity: .5;
      }

      &.is-downloader {
        color: #ffe0b2;
        border-color: #ffb36b66;
        background-color: #ffb36b1f;

        &:hover:not(:disabled) {
          color: #1f1608;
          border-color: #ffb36b;
          background-color: #ffb36b;
        }
      }
    }

    .download-row-actions {
      display: flex;
      gap: .35em;
      align-items: center;
      justify-content: flex-end;
      white-space: nowrap;
    }
  }

  .download-footer {
    gap: 1em;
    display: flex;
    flex: none;
    padding: .7em 1em;
    align-items: center;
    border-top: 1px solid #ffffff1a;

    .download-notice {
      color: #ffffff80;

      &.is-warn {
        color: #ffb36b;
      }
    }

    .download-actions {
      gap: .6em;
      display: flex;
      flex: none;
      margin-left: auto;
    }

    .download-button {
      cursor: pointer;
      color: #fff;
      padding: .45em 1.1em;
      border-radius: 6px;
      border: 1px solid transparent;
      background-color: #409eff;

      &:hover:not(:disabled) {
        background-color: #66b1ff;
      }

      &.is-send {
        color: #ffe0b2;
        border-color: #ffb36b66;
        background-color: #ffb36b1f;

        &:hover:not(:disabled) {
          color: #1f1608;
          border-color: #ffb36b;
          background-color: #ffb36b;
        }
      }

      &:disabled {
        cursor: not-allowed;
        opacity: .5;
      }

      &.is-plain {
        color: #fff9;
        background-color: #ffffff14;

        &:hover {
          color: #fff;
          background-color: #ffffff26;
        }
      }
    }
  }
}

@keyframes download-pulse {
  0%, 100% {
    opacity: .3;
  }
  50% {
    opacity: 1;
  }
}

</style>
