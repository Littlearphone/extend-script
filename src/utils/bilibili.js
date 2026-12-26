
const QUALITY_LABELS = {
  126: '杜比视界', 125: 'HDR', 120: '4K', 116: '1080P60', 112: '1080P+', 100: '智能修复',
  80: '1080P', 74: '720P60', 64: '720P', 32: '480P', 16: '360P', 6: '240P',
}

const AUDIO_IDS = [30280, 30232, 30216]

function pageWindow() {
  return typeof unsafeWindow === 'undefined' ? window : unsafeWindow
}

function pageFetch(url, init) {
  const fetchImpl = pageWindow().fetch || fetch
  return fetchImpl.call(pageWindow(), url, init)
}

export function safeFileName(name) {
  return String(name ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || '未命名'
}

function toSeconds(duration, { milliseconds = false } = {}) {
  const value = Number(duration) || 0
  if (milliseconds) return Math.round(value / 1000)
  return value > 24 * 3600 ? Math.round(value / 1000) : Math.round(value)
}

export function formatDuration(duration) {
  const total = toSeconds(duration)
  if (!total) return ''
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = value => String(value).padStart(2, '0')
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

export function isBangumiPage() {
  return /\/bangumi\/play\//.test(location.pathname)
}

export function currentPlayingKey() {
  const epId = location.pathname.match(/\/bangumi\/play\/ep(\d+)/)?.[1]
  if (epId) return `b_${epId}`
  const params = new URLSearchParams(location.search)
  const bvid = location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1] || params.get('bvid')
  if (!bvid) return ''
  return `v_${Number(params.get('p') || 1)}_${bvid}`
}

function isPlaceholderName(name) {
  const value = String(name || '').trim()
  if (!value) return true
  if (/^\d{6,}$/.test(value)) return true
  if (/^[a-z0-9_\-.\s]+$/i.test(value) && /\d{6,}/.test(value)) return true
  if (/^[a-z]{2,}[_-][a-z]{2,}[_-]\d+$/i.test(value)) return true
  return false
}

function flattenSeason(season) {
  const episodes = []
  for (const section of season?.sections || []) {
    for (const episode of section.episodes || []) {
      const page = episode.page || {}
      episodes.push({
        bvid: episode.bvid || page.bvid,
        aid: episode.aid ?? page.aid,
        cid: episode.cid ?? page.cid,
        page: page.page,
        duration: page.duration || episode.arc?.duration,
        names: [episode.title, episode.long_title, episode.arc?.title, page.part],
      })
    }
  }
  return episodes
}

function pickName(candidates, fallback) {
  for (const candidate of candidates) {
    if (candidate && !isPlaceholderName(candidate)) {
      return { name: candidate, auto: false }
    }
  }
  return { name: fallback, auto: true }
}

function cleanSeasonTitle(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  return text
    .replace(/\s*[-_|]\s*(番剧|bilibili|哔哩哔哩|高清正版).*$/i, '')
    .replace(/[-_|]\s*番剧.*$/i, '')
    .trim()
}

function collectUgcItems(state) {
  const videoData = state?.videoData
  if (!videoData?.bvid) {
    throw new Error('拿不到这个页面的视频信息（__INITIAL_STATE__ 不在，试试刷新页面）')
  }
  const episodes = flattenSeason(videoData.ugc_season)
  const usingSeason = episodes.length > 1
  const title = (usingSeason && videoData.ugc_season?.title) || videoData.title || document.title
  const list = usingSeason
    ? episodes
    : (videoData.pages || []).map(page => ({
      bvid: page.bvid || videoData.bvid,
      aid: page.aid ?? videoData.aid,
      cid: page.cid,
      page: page.page,
      duration: page.duration,
      names: [page.part],
    }))
  const multiple = list.length > 1
  const items = list.map((entry, index) => {
    const page = Number(entry.page) || index + 1
    const part = entry.part || (entry.names || [])[0] || ''
    const order = String(index + 1).padStart(2, '0')
    const picked = usingSeason
      ? pickName(entry.names || [], `${title}_${order}`)
      : (multiple
        ? pickName([part], `${title}_P${page}`)
        : (videoData.title ? { name: videoData.title, auto: false } : pickName([part], `${title}`)))
    return {
      key: `v_${page}_${entry.bvid}`,
      kind: 'video',
      title: picked.name,
      nameAuto: picked.auto,
      prefix: safeFileName(picked.name),
      bvid: entry.bvid,
      aid: entry.aid,
      cid: entry.cid,
      page,
      duration: toSeconds(entry.duration),
    }
  })
  return { title, items }
}

function bangumiEpisodeList(state) {
  const candidates = [state?.epList, state?.episodes, state?.mediaInfo?.episodes]
  return candidates.find(list => Array.isArray(list) && list.length) || []
}

function normalizeBangumiEpisode(episode) {
  return {
    epId: episode.id || episode.ep_id,
    aid: episode.aid,
    bvid: episode.bvid,
    cid: episode.cid,
    title: episode.long_title || episode.share_copy || episode.title || '',
    duration: episode.duration,
  }
}

function currentEpId() {
  return Number(location.pathname.match(/\/bangumi\/play\/ep(\d+)/)?.[1]) || 0
}

function currentSeasonIdFromUrl() {
  return Number(location.pathname.match(/\/bangumi\/play\/ss(\d+)/)?.[1]) || 0
}

function findDeep(value, key, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return undefined
  if (Object.prototype.hasOwnProperty.call(value, key)) return value[key]
  for (const child of Object.values(value)) {
    const found = findDeep(child, key, depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

function bangumiSeasonId(state) {
  return state?.mediaInfo?.season_id
    || pageWindow().__playinfo__?.result?.view_info?.report?.season_id
    || currentSeasonIdFromUrl()
    || findDeep(pageWindow().__NEXT_DATA__, 'season_id')
    || 0
}

async function fetchBangumiEpisodes(seasonId) {
  const json = await requestJSON(`https://api.bilibili.com/pgc/view/web/ep/list?season_id=${seasonId}`)
  return json.result?.episodes || []
}

async function fetchBangumiSeasonByEp(epId) {
  const json = await requestJSON(`https://api.bilibili.com/pgc/view/web/season?ep_id=${epId}`)
  return {
    seasonId: json.result?.season_id || 0,
    title: json.result?.title || '',
    episodes: json.result?.episodes || [],
  }
}

async function collectBangumiItems(state) {
  let seasonTitle = state?.mediaInfo?.title || state?.h1Title || ''
  let list = bangumiEpisodeList(state).map(normalizeBangumiEpisode)

  if (!list.length) {
    const epId = currentEpId()
    if (epId) {
      const season = await fetchBangumiSeasonByEp(epId)
      list = season.episodes.map(normalizeBangumiEpisode)
      seasonTitle = seasonTitle || season.title
    }
    if (!list.length) {
      const seasonId = bangumiSeasonId(state)
      if (seasonId) list = (await fetchBangumiEpisodes(seasonId)).map(normalizeBangumiEpisode)
    }
  }

  if (!list.length) throw new Error('拿不到这个番剧的剧集列表（ep_id 和 season_id 都没取到）')
  seasonTitle = cleanSeasonTitle(seasonTitle) || cleanSeasonTitle(document.title)
  const multiple = list.length > 1
  const orderWidth = String(list.length).length
  const items = list.map((entry, index) => {
    const order = String(index + 1).padStart(orderWidth, '0')
    const episodeName = String(entry.title || '').trim()
    let fullName
    if (multiple) {
      const numbered = `${seasonTitle}第${order}集`
      fullName = [numbered, episodeName].filter(Boolean).join(' ')
    } else {
      fullName = seasonTitle && episodeName && !episodeName.includes(seasonTitle)
        ? `${seasonTitle} ${episodeName}`
        : (episodeName || seasonTitle)
    }
    const picked = pickName([fullName], multiple ? `${seasonTitle}_${order}` : (seasonTitle || episodeName))
    return {
      key: `b_${entry.epId}`,
      kind: 'bangumi',
      title: picked.name,
      nameAuto: picked.auto,
      prefix: safeFileName(picked.name),
      epId: entry.epId,
      bvid: entry.bvid,
      aid: entry.aid,
      cid: entry.cid,
      page: index + 1,
      duration: toSeconds(entry.duration, { milliseconds: true }),
    }
  })
  return { title: seasonTitle, items }
}

export async function collectVideoItems() {
  const state = pageWindow().__INITIAL_STATE__
  return isBangumiPage() ? collectBangumiItems(state) : collectUgcItems(state)
}

async function requestJSON(url) {
  const response = await pageFetch(url, { credentials: 'include' })
  if (!response.ok) throw new Error(`接口返回 HTTP ${response.status}`)
  const json = await response.json()
  if (json.code) throw new Error(`${json.message || '接口报错'}（code ${json.code}）`)
  return json
}

function streamUrls(stream) {
  const urls = [stream?.base_url || stream?.url, ...(stream?.backup_url || [])].filter(Boolean)
  return [...new Set(urls.map(url => url.startsWith('http://') ? `https://${url.slice(7)}` : url))]
}

function pickVideoStream(videos, codecid, preferQn) {
  const matched = codecid ? videos.filter(video => video.codecid === codecid) : []
  const pool = (matched.length ? matched : videos).slice().sort((a, b) => a.id - b.id)
  if (!pool.length) return null
  if (!preferQn) return pool[pool.length - 1]
  const notAbove = pool.filter(video => video.id <= preferQn)
  return notAbove.length ? notAbove[notAbove.length - 1] : pool[0]
}

function pickAudioStream(audios) {
  const preferred = audios.filter(audio => AUDIO_IDS.includes(audio.id))
  const pool = preferred.length ? preferred : audios
  return pool.reduce((best, current) => (current.id > best.id ? current : best), pool[0])
}

function normalizeStreams(data, preferQn) {
  const dash = data?.dash
  if (dash?.video?.length) {
    const video = pickVideoStream(dash.video, data.video_codecid, preferQn)
    const audio = dash.audio?.length ? pickAudioStream(dash.audio) : null
    return {
      mode: 'dash',
      quality: QUALITY_LABELS[video.id] || `qn${video.id}`,
      codecid: video.codecid,
      video: { urls: streamUrls(video), size: video.size || 0 },
      audio: audio ? { urls: streamUrls(audio), size: audio.size || 0, id: audio.id } : null,
    }
  }
  const durl = data?.durl?.[0]
  if (durl?.url) {
    return {
      mode: 'progressive',
      quality: QUALITY_LABELS[data.quality] || data.quality || '未知',
      codecid: null,
      progressive: { urls: streamUrls(durl), size: durl.size || 0 },
    }
  }
  return null
}

function playinfoStreams(item, preferQn) {
  if (item.key !== currentPlayingKey()) return null
  const raw = pageWindow().__playinfo__
  const data = raw?.data?.dash || raw?.data?.durl ? raw.data : (raw?.result?.video_info || raw?.result)
  if (!data) return null
  return normalizeStreams(data, preferQn)
}

async function ugcStreams(item, qn, preferQn) {
  const params = new URLSearchParams({ qn: String(qn), fnver: '0', fnval: '4048', fourk: '1' })
  if (item.aid) params.set('avid', String(item.aid))
  if (item.bvid) params.set('bvid', item.bvid)
  if (item.cid) params.set('cid', String(item.cid))
  const json = await requestJSON(`https://api.bilibili.com/x/player/wbi/playurl?${params}`)
  const streams = normalizeStreams(json.data, preferQn)
  if (!streams) throw new Error('这个视频没有给出可用的流地址（可能是付费或地区限制）')
  return streams
}

async function bangumiStreams(item, qn, preferQn) {
  const params = new URLSearchParams({
    support_multi_audio: 'true',
    ep_id: String(item.epId),
    qn: String(qn),
    fnver: '0',
    fnval: '16',
    fourk: '1',
    from_client: 'BROWSER',
  })
  const json = await requestJSON(`https://api.bilibili.com/pgc/player/web/v2/playurl?${params}`)
  const streams = normalizeStreams(json.result?.video_info || json.result, preferQn)
  if (!streams) throw new Error('这个剧集没有给出可用的流地址（可能是付费或地区限制）')
  return streams
}

const MAX_QUALITY = 120

export async function resolveStreams(item, { preferQn } = {}) {
  try {
    return item.kind === 'bangumi'
      ? await bangumiStreams(item, MAX_QUALITY, preferQn)
      : await ugcStreams(item, MAX_QUALITY, preferQn)
  } catch (error) {
    const fallback = playinfoStreams(item, preferQn)
    if (fallback) return fallback
    throw error
  }
}
