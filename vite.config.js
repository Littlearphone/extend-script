import moment from 'moment'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { ROUTE_PATTERNS } from './src/mappings/patterns.js'

const UPDATE_URL = 'https://littlearphone.github.io/extend-script/nihility.umd.user.js'

const monthStart = moment().startOf('month').toDate()
monthStart.setHours(0, 0, 0, 0)

const TARGET_ROUTE_SOURCE = ROUTE_PATTERNS.map(([pattern]) => `(?:${pattern})`).join('|')

const buildVersion = () => {
  const now = new Date()
  const elapsed = now.getTime() - monthStart.getTime()
  return `${now.getFullYear()}.${now.getMonth() + 1}.${Math.floor(elapsed / 1000)}.${elapsed % 1000}`
}
// 模板里的 // @ 行是油猴头部数据，不是注释，清注释时不能删。
const description = (version) => `// ==UserScript==
// @name         裁之刃-无
// @namespace    com.littelearphone.nihility
// @version      ${version}
// @description  群体攻击技能
// @author       littelearphone
// @downloadURL  ${UPDATE_URL}
// @updateURL    ${UPDATE_URL}
// @require      https://code.jquery.com/jquery-3.7.1.slim.min.js
// @include      /https?://t.bilibili.com/.*/
// @include      /https?://juejin.cn/post/.*/
// @include      /https?://www.douyin.com/.*/
// @include      /https?://www.baidu.com/s[?].*/
// @include      /https?://www.jianshu.com/p/.*/
// @include      /https?://tieba.baidu.com/p/.*/
// @include      /https?://www.jb51.net/.*.html?/
// @include      /https?://zhuanlan.zhihu.com/p/.*/
// @include      /https?://blog.51cto.com/[^/]+/.*/
// @include      /https?://www.zhihu.com/question/.*/
// @include      /https?://baijiahao.baidu.com/s[?].*/
// @include      /https?://(live|www).bilibili.com/.*/
// @include      /https?://www.google.com/search[?].*/
// @include      /https?://www.bilibili.com/video/BV.*/
// @include      /https?://(cn|www).bing.com/search[?].*/
// @include      /https?://www.51cto.com/article/.+.html/
// @include      /https?://stackoverflow.com/questions/.*/
// @include      /https?://developer.aliyun.com/article/.*/
// @include      /https?://www.360doc.com/content/.*.shtml/
// @include      /https?://www.douyu.com/directory/myFollow/
// @include      /https?://jingyan.baidu.com/article/.*.html/
// @include      /https?://dba.stackexchange.com/questions/.*/
// @include      /https?://blog.csdn.net/[^/]+/article/details/.*/
// @include      /https?://www.douyu.com/([0-9]+|topic/.*[?]rid=[0-9]+)/
// @include      /https?://cloud.tencent.com.cn/developer/(information|article)/.*/
// @include      /https?://developer.baidu.com/article/detail([.]html[?]id=.*|s/.*)/
// @include      /https?://([a-z]+[.])?v2ex[.]com/.*/
// @match        *://*/*
// @grant        GM.setValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM_getValue
// @grant        GM.addStyle
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM.registerMenuCommand
// @grant        GM_cookie
// @run-at       document-start
// ==/UserScript==
`

const inlineCss = rawCss => `(function () {
  const TARGET_ROUTE = new RegExp(${JSON.stringify(TARGET_ROUTE_SOURCE)})
  function isTargetPage() {
    try {
      const matched = TARGET_ROUTE.exec(location.href)
      return !!matched && matched.index === 0
    } catch (error) {
      return false
    }
  }
  function insertCommonStyle() {
    try {
      if (!isTargetPage()) {
        return
      }
      if (document.getElementById('nihility.common.style')) {
        return setTimeout(insertCommonStyle, 100)
      }
      const head = document.head || document.documentElement
      if (!head) {
        return setTimeout(insertCommonStyle, 50)
      }
      const element = document.createElement('style')
      element.id = 'nihility.common.style'
      element.textContent = ${JSON.stringify(rawCss)}
      head.appendChild(element)
    } catch (error) {
    }
    return setTimeout(insertCommonStyle, 100)
  }
  return setTimeout(insertCommonStyle, 100)
})();\n`
export default defineConfig(({ mode }) => {
  return {
    plugins: [vue()],
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production'),
    },
    css: {
      preprocessorOptions: {
        scss: { api: 'modern-compiler' }
      }
    },
    build: {
      outDir: 'docs',
      lib: {
        name: 'nihility',
        formats: ['umd'],
        entry: 'src/main.js',
        fileName: () => 'nihility.umd.user.js'
      },
      rollupOptions: {
        plugins: [
          {
            apply: 'build',
            enforce: 'post',
            name: 'pack-css',
            generateBundle(opts, bundle) {
              const {
                [`nihility-script.css`]: { source: rawCss },
                [`nihility.umd.user.js`]: component
              } = bundle
              component.code = description(buildVersion()) + inlineCss(rawCss) + component.code
              delete bundle[`nihility-script.css`]
            }
          }
        ]
      }
    },
    server: {
      port: 4567
    }
  }
})
