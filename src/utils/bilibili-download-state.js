import { reactive } from 'vue'

const QUALITY_KEY = 'bilibili-download-quality'
const CONCURRENCY_KEY = 'bilibili-download-concurrency'

function readQualityPreference() {
  if (typeof GM_getValue !== 'function') {
    return 120
  }
  return Number(GM_getValue(QUALITY_KEY, 120)) || 120
}

function readConcurrencyPreference() {
  if (typeof GM_getValue !== 'function') {
    return 1
  }
  return Number(GM_getValue(CONCURRENCY_KEY, 1)) || 1
}

export const CONCURRENCY_OPTIONS = [
  { value: 1, label: '不分片' },
  { value: 2, label: '2' },
  { value: 4, label: '4' },
  { value: 5, label: '5' },
  { value: 8, label: '8' },
]

export const QUALITY_OPTIONS = [
  { value: 120, label: '最高' },
  { value: 116, label: '1080P60' },
  { value: 112, label: '1080P+' },
  { value: 80, label: '1080P' },
  { value: 74, label: '720P60' },
  { value: 64, label: '720P' },
  { value: 32, label: '480P' },
  { value: 16, label: '360P' },
]

export const videoDownloadState = reactive({
  dialogOpen: false,
  collapsed: false,
  running: false,
  finished: 0,
  total: 0,
  quality: readQualityPreference(),
  concurrency: readConcurrencyPreference(),
})

export function setDownloadQuality(qn) {
  videoDownloadState.quality = Number(qn) || 120
  if (typeof GM_setValue === 'function') {
    GM_setValue(QUALITY_KEY, String(videoDownloadState.quality))
  }
}

export function setDownloadConcurrency(value) {
  videoDownloadState.concurrency = Number(value) || 1
  if (typeof GM_setValue === 'function') {
    GM_setValue(CONCURRENCY_KEY, String(videoDownloadState.concurrency))
  }
}

export const videoDownloadList = reactive({
  title: '',
  rows: [],
  pageKey: '',
})

export function openDownloadDialog() {
  videoDownloadState.dialogOpen = true
  videoDownloadState.collapsed = false
}

export function collapseDownloadDialog() {
  videoDownloadState.collapsed = true
}

export function expandDownloadDialog() {
  videoDownloadState.collapsed = false
}

export function closeDownloadDialog() {
  if (videoDownloadState.running) {
    videoDownloadState.collapsed = true
    return
  }
  videoDownloadState.dialogOpen = false
  videoDownloadState.collapsed = false
}
