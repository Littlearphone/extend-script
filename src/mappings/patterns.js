// 原 nihility 目标页面的 URL 正则表（纯数据，不 import .vue、不碰 DOM）。
// 为什么单独抽出来：@match *://*/* 之后脚本会在所有 http(s) 页面运行，入口 gate 和 vite 的公共样式注入
// 都要用同一份“哪些页面才是原目标站点”；vite.config.js 在 Node 里不能加载 .vue。
export const ROUTE_PATTERNS = [
  ['https?://localhost(:\\d+)?.*', 'BilibiliVideo'],
  ['https?://juejin.cn/post/.*', 'SnippetHack'],
  ['https?://www.douyin.com/.*', 'DouyinVideo'],
  ['https?://t.bilibili.com/.*', 'BilibiliVideo'],
  ['https?://www.jianshu.com/p/.*', 'SnippetHack'],
  ['https?://www.baidu.com/s[?].*', 'BaiduSearch'],
  ['https?://tieba.baidu.com/p/.*', 'BaiduArticle'],
  ['https?://www.jb51.net/.*.html?', 'SnippetHack'],
  ['https?://blog.51cto.com/[^/]+/.*', 'SnippetHack'],
  ['https?://zhuanlan.zhihu.com/p/.*', 'ZhihuArticle'],
  ['https?://www.zhihu.com/question/.*', 'ZhihuArticle'],
  ['https?://baijiahao.baidu.com/s[?].*', 'BaiduArticle'],
  ['https?://www.google.com/search[?].*', 'GoogleSearch'],
  ['https?://(www|live).bilibili.com/.*', 'BilibiliVideo'],
  ['https?://([a-z]+[.])?v2ex[.]com/.*', 'V2exList'],
  ['https?://(cn|www).bing.com/search[?].*', 'BingSearch'],
  ['https?://www.51cto.com/article/.+.html', 'SnippetHack'],
  ['https?://stackoverflow.com/questions/.*', 'SnippetHack'],
  ['https?://www.360doc.com/content/.*.shtml', 'SnippetHack'],
  ['https?://developer.aliyun.com/article/.*', 'SnippetHack'],
  ['https?://www.douyu.com/directory/myFollow', 'DouyuFollow'],
  ['https?://jingyan.baidu.com/article/.*.html', 'BaiduArticle'],
  ['https?://dba.stackexchange.com/questions/.*', 'SnippetHack'],
  ['https?://blog.csdn.net/[^/]+/article/details/.*', 'CsdnArticle'],
  ['https?://www.douyu.com/([0-9]+|topic/.*[?]rid=[0-9]+)', 'DouyuLive'],
  ['https?://cloud.tencent.com.cn/developer/(information|article)/.*', 'SnippetHack'],
  ['https?://developer.baidu.com/article/detail([.]html[?]id=.*|s/.*)', 'BaiduArticle'],
]

// 只认“从 URL 开头就匹配”的目标页：@match 全站后，别的站点把目标地址塞进查询参数/路径时绝不能误挂原功能。
export function matchNihilityRoute(href, patterns = ROUTE_PATTERNS) {
  const value = String(href || '')
  if (!/^https?:\/\//i.test(value)) return null
  for (const [pattern, view] of patterns) {
    const matched = new RegExp(pattern).exec(value)
    if (matched && matched.index === 0) return { pattern, view }
  }
  return null
}

export function isNihilityTarget(href, patterns = ROUTE_PATTERNS) {
  return matchNihilityRoute(href, patterns) !== null
}
