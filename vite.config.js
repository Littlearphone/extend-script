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
  return `${now.getFullYear()}.${now.getMonth()}.${Math.floor(elapsed / 1000)}.${elapsed % 1000}`
}
const description = (version) => `// ==UserScript==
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
