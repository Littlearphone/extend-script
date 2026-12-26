import DouyuLive from '../views/DouyuLive.vue'
import DouyuFollow from '../views/DouyuFollow.vue'
import BingSearch from '../views/BingSearch.vue'
import BaiduSearch from '../views/BaiduSearch.vue'
import CsdnArticle from '../views/CsdnArticle.vue'
import SnippetHack from '../views/SnippetHack.vue'
import DouyinVideo from '../views/DouyinVideo.vue'
import BaiduArticle from '../views/BaiduArticle.vue'
import GoogleSearch from '../views/GoogleSearch.vue'
import ZhihuArticle from '../views/ZhihuArticle.vue'
import BilibiliVideo from '../views/BilibiliVideo.vue'
import V2exList from '../views/V2exList.vue'
import { ROUTE_PATTERNS } from './patterns.js'

if (location.hostname === 'localhost' && document.body) {
  document.body.setAttribute('www-baidu-com', '')
}

const VIEWS = {
  BilibiliVideo,
  SnippetHack,
  DouyinVideo,
  BaiduSearch,
  BaiduArticle,
  ZhihuArticle,
  GoogleSearch,
  V2exList,
  BingSearch,
  CsdnArticle,
  DouyuFollow,
  DouyuLive,
}

export const MAPPINGS = Object.fromEntries(ROUTE_PATTERNS.map(([pattern, name]) => {
  if (!VIEWS[name]) throw new Error(`mappings: 未知视图 ${name}`)
  return [pattern, VIEWS[name]]
}))
