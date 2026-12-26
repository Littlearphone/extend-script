<template>
  <!-- 主题切换：圆形图标按钮，贴右侧边缘竖着放；当前模式放 title 里，文字不占地方。
       图标用内联 SVG 而不是 ☀/☾ 这类字形——那些字形的"墨迹"不在 em 框中心，
       不管怎么 line-height/flex 都看着偏；SVG 的几何中心就是盒子中心。 -->
  <button class="v2ex-theme" :class="{ 'is-dark': isDark }" :title="themeTitle" :aria-label="themeTitle" @click="cycleTheme">
    <!-- 图标只反映**模式**（自动/浅色/深色），不反映"解析出来是明还是暗"：
         否则"自动 + 系统深色"会显示成月牙，和深色状态一模一样，看起来像重复了。 -->
    <svg v-if="themeMode === 'light'" class="v2ex-theme-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" fill="currentColor"/>
      <g stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M12 2.2v2.2M12 19.6v2.2M2.2 12h2.2M19.6 12h2.2M5.1 5.1l1.6 1.6M17.3 17.3l1.6 1.6M18.9 5.1l-1.6 1.6M6.7 17.3l-1.6 1.6"/>
      </g>
    </svg>
    <svg v-else-if="themeMode === 'dark'" class="v2ex-theme-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" fill="currentColor"/>
    </svg>
    <svg v-else class="v2ex-theme-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <!-- 自动＝左半描边 + 右半实心。左半的半径要**扣掉描边的一半**（7.5 + 1 = 8.5），
           否则描边外沿比实心半径多出 1px，两半对不齐，看着像画了两个圈。 -->
      <path d="M12 4.5a7.5 7.5 0 0 0 0 15" fill="none" stroke="currentColor" stroke-width="2"/>
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor"/>
    </svg>
  </button>

  <!-- 卡片化是纯 CSS（不动 V2EX 的 DOM，分页/排序都不受影响），这里只放两样东西：
       弹窗看帖、以及选中 base64 时那个小浮条。 -->
  <div class="v2ex-mask" v-if="topicOpen" @pointerdown.self="closeTopic" @click.self="closeTopic">
    <div class="v2ex-modal">
      <header class="v2ex-head">
        <img v-if="topic.avatar" class="v2ex-topic-avatar" :src="topic.avatar" :alt="topic.author" referrerpolicy="no-referrer">
        <div class="v2ex-head-main">
          <div class="v2ex-title">{{ topic.title || '加载中…' }}</div>
          <div class="v2ex-meta" v-if="topic.meta">{{ topic.meta }}</div>
        </div>
        <div class="v2ex-head-right">
          <a v-if="topic.url" class="v2ex-plain-link" :href="topic.url" target="_blank" rel="noreferrer">原页面</a>
          <button class="v2ex-close" title="关闭（Esc）" @click="closeTopic">×</button>
        </div>
      </header>
      <div class="v2ex-body" ref="bodyRef">
        <div class="v2ex-loading" v-if="loading">读取中…</div>
        <div class="v2ex-loading is-error" v-else-if="error">{{ error }}</div>
        <template v-else>
          <div class="v2ex-content" v-html="topic.content"></div>
          <div class="v2ex-replies" v-if="topic.replies.length">
            <div class="v2ex-reply" :class="{ 'is-op': reply.isOp }" v-for="reply in topic.replies" :key="reply.id">
              <img v-if="reply.avatar" class="v2ex-reply-avatar" :src="reply.avatar" :alt="reply.author"
                   loading="lazy" referrerpolicy="no-referrer">
              <div class="v2ex-reply-main">
                <div class="v2ex-reply-head">
                  <a class="v2ex-reply-author" :href="reply.memberUrl">{{ reply.author }}</a>
                  <span class="v2ex-op" v-if="reply.isOp">楼主</span>
                  <span class="v2ex-reply-floor">{{ reply.floor }}</span>
                  <span class="v2ex-reply-time">{{ reply.time }}</span>
                </div>
                <div class="v2ex-reply-body" v-html="reply.content"></div>
              </div>
            </div>
          </div>
          <div class="v2ex-body-foot">
            <span v-if="topic.totalReplies > topic.replies.length">
              只显示第一页的 {{ topic.replies.length }} 条回复（共 {{ topic.totalReplies }} 条）
            </span>
            <a v-if="topic.url" :href="topic.url" target="_blank" rel="noreferrer">在原页面查看全部</a>
          </div>
        </template>
      </div>
    </div>
  </div>

  <!-- 选中 base64 时的小浮条（点一下才解码，不自动弹） -->
  <div class="v2ex-b64" v-if="b64.open" :style="{ left: `${b64.x}px`, top: `${b64.y}px` }"
       @mousedown.prevent @click="decodeSelection">
    {{ b64.label }}
  </div>
  <div class="v2ex-b64-panel" v-if="b64.open && b64.result" :style="{ left: `${b64.x}px`, top: `${b64.y + 30}px` }"
       @click.stop>
    <div class="v2ex-b64-text">{{ b64.result }}</div>
    <div class="v2ex-b64-actions">
      <button @click="copyDecoded">复制</button>
      <button @click="b64.open = false">关闭</button>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, nextTick } from 'vue'

const TOPIC_PATH = /^\/t\/(\d+)/
const IMGUR_PROXY = 'https://img.noobzone.ru/getimg.php?url='
const BASE64_PATTERN = /[A-Za-z0-9+/=]{8,}/

const topicOpen = ref(false)
const loading = ref(false)
const error = ref('')
const bodyRef = ref(null)
let listPage = false
let requestId = 0

const topic = reactive({
  id: '',
  title: '',
  author: '',
  avatar: '',
  meta: '',
  content: '',
  url: '',
  replies: [],
  totalReplies: 0,
})

const b64 = reactive({ open: false, x: 0, y: 0, label: '', text: '', result: '' })

const THEME_KEY = 'siteTheme'
const themeMode = ref('auto')
const isDark = ref(false)
let darkMedia = null

const themeLabel = computed(() => (themeMode.value === 'auto' ? '自动' : (themeMode.value === 'dark' ? '深色' : '浅色')))
const themeTitle = computed(() => {
  const next = themeMode.value === 'auto' ? '浅色' : themeMode.value === 'light' ? '深色' : '自动'
  return `整站主题：${themeLabel.value}，点击切到${next}`
})

function pageWindow() {
  return typeof unsafeWindow === 'undefined' ? window : unsafeWindow
}

function siteThemeApi() {
  const api = pageWindow()?.setSiteThemeMedia
  return typeof api === 'function' ? api : null
}

function readStoredTheme() {
  try {
    const value = localStorage.getItem(THEME_KEY)
    if (['light', 'dark', 'auto'].includes(value)) return value
  } catch (error) {
  }
  const fromDom = document.documentElement.dataset.siteTheme
  return ['light', 'dark', 'auto'].includes(fromDom) ? fromDom : 'auto'
}

function backgroundIsDark() {
  let node = document.body
  while (node) {
    const color = getComputedStyle(node).backgroundColor
    const match = color.match(/rgba?\(([^)]+)\)/)
    if (match) {
      const [r, g, b, a = '1'] = match[1].split(',').map(part => part.trim())
      if (Number(a) > 0.1) {
        return (0.2126 * Number(r) + 0.7152 * Number(g) + 0.0722 * Number(b)) < 128
      }
    }
    node = node.parentElement
  }
  return null
}

function applyTheme() {
  const api = siteThemeApi()
  let dark
  if (api) {
    dark = api(themeMode.value)
  } else {
    document.documentElement.dataset.siteTheme = themeMode.value
    dark = themeMode.value === 'dark'
      || (themeMode.value === 'auto' && (darkMedia?.matches ?? backgroundIsDark() ?? false))
  }
  isDark.value = !!dark
  document.body.setAttribute('v2ex-theme', isDark.value ? 'dark' : 'light')
}

function cycleTheme() {
  themeMode.value = themeMode.value === 'auto' ? 'light' : themeMode.value === 'light' ? 'dark' : 'auto'
  try {
    localStorage.setItem(THEME_KEY, themeMode.value)
  } catch (error) {
  }
  applyTheme()
}

function topicIdOf(href) {
  try {
    const url = new URL(href, location.href)
    if (url.hostname !== location.hostname) return ''
    return url.pathname.match(TOPIC_PATH)?.[1] || ''
  } catch (error) {
    return ''
  }
}

function onDocumentClick(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (!listPage) return
  if (event.target?.closest?.('.v2ex-modal, .v2ex-b64-panel')) return
  const anchor = event.target?.closest?.('a[href]')
  if (!anchor) return
  if (anchor.target === '_blank' || anchor.hasAttribute('download')) return
  const id = topicIdOf(anchor.getAttribute('href'))
  if (!id) return
  if (anchor.closest('.cell.item') && !anchor.closest('.item_title, .topic_info')) return
  event.preventDefault()
  openTopic(id)
}

async function openTopic(id) {
  const current = ++requestId
  topicOpen.value = true
  loading.value = true
  error.value = ''
  topic.id = id
  topic.title = ''
  topic.author = ''
  topic.avatar = ''
  topic.meta = ''
  topic.content = ''
  topic.replies = []
  topic.totalReplies = 0
  topic.url = `${location.origin}/t/${id}`
  try {
    const response = await fetch(topic.url, { credentials: 'same-origin' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const html = await response.text()
    if (current !== requestId) return
    fillTopic(new DOMParser().parseFromString(html, 'text/html'))
  } catch (err) {
    if (current === requestId) error.value = `读取失败：${err.message || err}`
  } finally {
    if (current === requestId) loading.value = false
  }
  await nextTick()
  processImages(bodyRef.value)
}

function fillTopic(doc) {
  const main = doc.querySelector('#Main') || doc.body
  topic.title = main.querySelector('.header h1')?.textContent.trim() || doc.title.replace(/ - V2EX$/, '')
  const authorLink = main.querySelector('.header small.gray a, .header .gray a')
  topic.author = authorLink?.textContent.trim() || ''
  topic.avatar = main.querySelector('.header img.avatar')?.getAttribute('src') || ''
  topic.meta = main.querySelector('.header small.gray, .header .gray')?.textContent.replace(/\s+/g, ' ').trim() || ''
  topic.content = main.querySelector('.topic_content')?.innerHTML || '<p class="v2ex-empty">（这条没有正文）</p>'

  const replies = []
  main.querySelectorAll('.cell[id^="r_"]').forEach(cell => {
    const content = cell.querySelector('.reply_content')
    if (!content) return
    const replyAuthor = cell.querySelector('.dark')
    const author = replyAuthor?.textContent.trim() || '匿名'
    replies.push({
      id: cell.id,
      author,
      isOp: !!topic.author && author === topic.author,
      avatar: cell.querySelector('img.avatar')?.getAttribute('src') || '',
      memberUrl: replyAuthor?.getAttribute('href') || '#',
      floor: cell.querySelector('.no')?.textContent.trim().replace(/^#?/, '#') || '',
      time: cell.querySelector('.ago')?.getAttribute('title') || cell.querySelector('.ago')?.textContent.trim() || '',
      content: content.innerHTML,
    })
  })
  topic.replies = replies
  const totalText = main.querySelector('#topic-replies .gray')?.textContent || ''
  topic.totalReplies = Number(totalText.match(/(\d+)/)?.[1]) || replies.length
}

function closeTopic() {
  topicOpen.value = false
  requestId++
}


const IMAGE_URL = /https?:\/\/(?:(?:i\.)?imgur\.com\/(?!a\/|gallery\/|t\/|album\/)[A-Za-z0-9]{5,}(?:\.(?:png|jpe?g|gif|webp))?|[^\s<>"']+?\.(?:png|jpe?g|gif|webp))(?:\?[^\s<>"']*)?/gi

function directImageUrl(url) {
  const imgur = url.match(/^https?:\/\/(?:i\.)?imgur\.com\/([A-Za-z0-9]{5,})(?:\.(png|jpe?g|gif|webp))?/i)
  if (imgur) {
    return `https://i.imgur.com/${imgur[1]}.${(imgur[2] || 'png').toLowerCase()}`
  }
  return url
}

function createImageLink(url) {
  const anchor = document.createElement('a')
  anchor.className = 'v2ex-image-link'
  anchor.href = directImageUrl(url)
  anchor.target = '_blank'
  anchor.rel = 'noreferrer'
  anchor.title = url
  const image = document.createElement('img')
  image.dataset.imageUrl = url
  image.alt = ''
  image.setAttribute('loading', 'lazy')
  anchor.appendChild(image)
  return anchor
}

function textNodesWithUrl(root) {
  const nodes = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('a, pre, code, script, style, svg, iframe, textarea')) return NodeFilter.FILTER_REJECT
      return /https?:\/\//i.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })
  while (walker.nextNode()) nodes.push(walker.currentNode)
  return nodes
}

function convertImageLinks(root) {
  root.querySelectorAll('a[href]').forEach(anchor => {
    if (anchor.children.length) return
    const href = anchor.getAttribute('href') || ''
    const text = anchor.textContent.trim()
    if (text !== href) return
    IMAGE_URL.lastIndex = 0
    if (!IMAGE_URL.test(href)) return
    IMAGE_URL.lastIndex = 0
    anchor.replaceWith(createImageLink(href))
  })

  textNodesWithUrl(root).forEach(node => {
    const text = node.nodeValue
    IMAGE_URL.lastIndex = 0
    const matches = [...text.matchAll(IMAGE_URL)]
    if (!matches.length) return
    const fragment = document.createDocumentFragment()
    let cursor = 0
    matches.forEach(match => {
      if (match.index > cursor) {
        fragment.appendChild(document.createTextNode(text.slice(cursor, match.index)))
      }
      fragment.appendChild(createImageLink(match[0]))
      cursor = match.index + match[0].length
    })
    if (cursor < text.length) {
      fragment.appendChild(document.createTextNode(text.slice(cursor)))
    }
    node.replaceWith(fragment)
  })
}

function applyImgurProxy(root) {
  root.querySelectorAll('img').forEach(image => {
    image.setAttribute('loading', 'lazy')
    image.setAttribute('referrerpolicy', 'no-referrer')
    const raw = image.dataset.imageUrl || image.getAttribute('src') || ''
    if (!raw) return
    const isImgur = /imgur\.com/i.test(raw)
    const direct = directImageUrl(raw)
    image.dataset.originUrl = direct

    image.addEventListener('error', () => {
      if (isImgur && !image.dataset.proxied) {
        image.dataset.proxied = '1'
        image.src = IMGUR_PROXY + direct
        return
      }
      const link = document.createElement('a')
      link.href = image.dataset.originUrl
      link.textContent = image.dataset.originUrl
      link.target = '_blank'
      link.rel = 'noreferrer'
      link.className = 'v2ex-broken-image'
      const wrapper = image.closest('.v2ex-image-link')
      if (wrapper) wrapper.replaceWith(link)
      else image.replaceWith(link)
    })

    if (direct !== image.getAttribute('src')) image.src = direct
  })
}

function processImages(root) {
  if (!root) return
  convertImageLinks(root)
  applyImgurProxy(root)
}

function onMouseUp(event) {
  const text = window.getSelection()?.toString() || ''
  const matched = text.match(BASE64_PATTERN)
  if (!matched) {
    b64.open = false
    return
  }
  b64.text = matched[0]
  b64.result = ''
  b64.open = true
  b64.label = `解码这段 Base64（${b64.text.length} 字符）`
  b64.x = Math.min(event.clientX, window.innerWidth - 280)
  b64.y = Math.min(event.clientY + 10, window.innerHeight - 60)
}

async function decodeSelection() {
  try {
    const binary = atob(b64.text)
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
    const text = await new Blob([bytes]).text()
    b64.result = text.trim() || '（解出来是空内容）'
  } catch (err) {
    b64.result = '解码失败：这段不是合法的 Base64'
  }
}

async function copyDecoded() {
  try {
    await navigator.clipboard.writeText(b64.result)
  } catch (err) {
    const area = document.createElement('textarea')
    area.value = b64.result
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
}

function onKeydown(event) {
  if (event.key === 'Escape' && topicOpen.value) closeTopic()
  else if (event.key === 'Escape' && b64.open) b64.open = false
}

function onPointerDownOutside(event) {
  if (!b64.open) return
  if (event.target.closest('.v2ex-b64, .v2ex-b64-panel')) return
  b64.open = false
}

onMounted(() => {
  listPage = !!document.querySelector('#Main .cell.item')
  document.body.setAttribute('v2ex-view', listPage ? 'list' : 'topic')
  themeMode.value = readStoredTheme()
  applyTheme()
  if (!listPage) processImages(document.querySelector('#Main') || document.body)
  darkMedia = window.matchMedia?.('(prefers-color-scheme: dark)')
  darkMedia?.addEventListener?.('change', () => {
    if (themeMode.value === 'auto') applyTheme()
  })
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('mouseup', onMouseUp)
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onPointerDownOutside)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onPointerDownOutside)
  document.body.removeAttribute('v2ex-view')
  document.body.removeAttribute('v2ex-theme')
})
</script>

<style lang="scss">
html:has([v2ex-view=list]) {
  #Main {
    .box {
      background: transparent;
      border: 0;
      box-shadow: none;
    }

    .cell.item {
      margin-bottom: 10px;
      padding: 14px 16px;
      background: var(--box-background-color, #fff);
      color: var(--box-foreground-color, #1a1a1a);
      border-radius: 10px;
      border: 1px solid var(--box-border-color, #0000000f);
      box-shadow: 0 1px 2px #0000000a;
      transition: transform .12s ease, box-shadow .12s ease, border-color .12s ease;
      cursor: pointer;

      &:hover {
        transform: translateY(-1px);
        border-color: var(--box-border-focus-color, #0000001a);
        box-shadow: 0 6px 18px #00000012;
      }

      table, tr, td {
        border: 0 !important;
        background: transparent !important;
      }

      .item_title a {
        font-size: 16px;
        font-weight: 600;
        color: var(--box-foreground-color, #1a1a1a);
        text-decoration: none;

        &:hover {
          color: var(--link-hover-color, #333);
          text-decoration: underline;
        }
      }

      .topic_info {
        display: inline-block;
        margin-top: 6px;
        font-size: 12.5px;
        color: var(--color-gray, #8d8d8d);

        a {
          color: var(--color-gray, #6a6a6a);
        }

        .node {
          padding: 1px 6px;
          border-radius: 4px;
          color: inherit;
          background: var(--box-background-alt-color, #f3f3f3);
        }
      }

      .count_livid {
        display: inline-block;
        min-width: 2.2em;
        padding: 2px 7px;
        font-size: 12px;
        text-align: center;
        color: var(--link-color, #4f86d6);
        border-radius: 999px;
        background: #4f86d61f;
      }
    }
  }
}

.v2ex-mask {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  background: #00000059;
  backdrop-filter: blur(2px);
}

.v2ex-modal {
  display: flex;
  flex-direction: column;
  width: min(860px, 92vw);
  max-height: 86vh;
  overflow: hidden;
  font-size: 14px;
  color: var(--box-foreground-color, #1a1a1a);
  background: var(--box-background-color, #fff);
  border-radius: 12px;
  box-shadow: 0 18px 60px #00000040;
}

.v2ex-head {
  display: flex;
  flex: none;
  gap: 12px;
  padding: 14px 16px;
  align-items: flex-start;
  justify-content: space-between;
  border-bottom: 1px solid var(--box-border-color, #0000000f);

  .v2ex-topic-avatar {
    flex: none;
    width: 40px;
    height: 40px;
    object-fit: cover;
    border-radius: 6px;
    background: var(--box-background-alt-color, #f3f3f3);
  }

  .v2ex-head-main {
    flex: 1;
    min-width: 0;
  }

  .v2ex-title {
    font-size: 17px;
    font-weight: 700;
    line-height: 1.45;
    word-break: break-word;
  }

  .v2ex-head-right {
    display: flex;
    flex: none;
    gap: 8px;
    align-items: center;
  }

  .v2ex-plain-link {
    font-size: 12px;
    color: var(--link-color, #4f86d6);
    white-space: nowrap;
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }

  .v2ex-close {
    flex: none;
    width: 26px;
    height: 26px;
    font-size: 18px;
    line-height: 1;
    color: var(--color-gray, #666);
    cursor: pointer;
    border: 0;
    border-radius: 6px;
    background: var(--box-background-alt-color, #0000000a);

    &:hover {
      color: var(--box-foreground-color, #111);
      background: var(--box-background-hover-color, #00000014);
    }
  }
}

.v2ex-meta {
  margin-top: 4px;
  font-size: 12px;
  color: var(--color-gray, #8d8d8d);
}

.v2ex-body {
  flex: 1;
  padding: 4px 16px 16px;
  overflow: auto;
  overscroll-behavior: contain;
}

.v2ex-loading {
  padding: 40px 0;
  color: var(--color-gray, #999);
  text-align: center;

  &.is-error {
    color: #d9534f;
  }
}

.v2ex-content,
.v2ex-reply-body {
  line-height: 1.75;
  word-break: break-word;

  img {
    max-width: 100%;
    height: auto;
    margin: 8px 0;
    border-radius: 6px;
  }

  .v2ex-image-link {
    display: inline-block;
    max-width: 100%;
    line-height: 0;
  }

  a {
    color: var(--link-color, #4f86d6);
    word-break: break-all;
  }

  pre {
    padding: 10px;
    overflow: auto;
    font-size: 12.5px;
    border-radius: 6px;
    background: var(--box-background-alt-color, #f6f6f6);
  }

  blockquote {
    margin: 8px 0;
    padding: 4px 12px;
    color: var(--color-gray, #666);
    border-left: 3px solid var(--box-border-color, #e0e0e0);
  }
}

.v2ex-content {
  padding: 12px 0 16px;
  font-size: 14.5px;
}

.v2ex-replies {
  border-top: 1px solid var(--box-border-color, #0000000f);
}

.v2ex-reply {
  display: flex;
  gap: 10px;
  padding: 12px 0;
  align-items: flex-start;
  border-bottom: 1px solid var(--box-border-color, #00000008);

  &:last-child {
    border-bottom: 0;
  }

  .v2ex-reply-avatar {
    flex: none;
    width: 32px;
    height: 32px;
    object-fit: cover;
    border-radius: 6px;
    background: var(--box-background-alt-color, #f3f3f3);
  }

  .v2ex-reply-main {
    flex: 1;
    min-width: 0;
  }
}

.v2ex-reply-head {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 4px;
  font-size: 12.5px;

  .v2ex-reply-author {
    font-weight: 600;
    color: var(--box-foreground-color, #333);
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }

  .v2ex-op {
    padding: 0 5px;
    font-size: 11px;
    line-height: 16px;
    color: #fff;
    border-radius: 4px;
    background: var(--link-color, #4f86d6);
  }

  .v2ex-reply-floor {
    color: var(--link-color, #4f86d6);
  }

  .v2ex-reply-time {
    color: var(--color-gray, #aaa);
  }
}

.v2ex-body-foot {
  display: flex;
  gap: 12px;
  padding-top: 14px;
  font-size: 12.5px;
  color: #999;

  a {
    color: #4f86d6;
  }
}

.v2ex-empty {
  color: #aaa;
}

.v2ex-broken-image {
  word-break: break-all;
  color: #d9534f;
}

.v2ex-b64 {
  position: fixed;
  z-index: 3;
  padding: 6px 12px;
  font-size: 12.5px;
  color: #fff;
  cursor: pointer;
  border-radius: 999px;
  pointer-events: auto;
  white-space: nowrap;
  background: #4f86d6;
  box-shadow: 0 6px 20px #00000026;

  &:hover {
    background: #3f74c4;
  }
}

.v2ex-b64-panel {
  position: fixed;
  z-index: 3;
  width: min(460px, 86vw);
  padding: 10px 12px;
  font-size: 13px;
  color: #1a1a1a;
  pointer-events: auto;
  background: #fff;
  border-radius: 10px;
  box-shadow: 0 10px 30px #00000033;

  .v2ex-b64-text {
    max-height: 40vh;
    overflow: auto;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .v2ex-b64-actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;

    button {
      padding: 3px 10px;
      font-size: 12px;
      color: #4f86d6;
      cursor: pointer;
      border: 1px solid #4f86d640;
      border-radius: 6px;
      background: #4f86d614;

      &:hover {
        background: #4f86d626;
      }
    }
  }
}

.v2ex-theme {
  position: fixed;
  top: 50%;
  right: 12px;
  z-index: 3;
  display: flex;
  width: 34px;
  height: 34px;
  padding: 0;
  font-size: 15px;
  color: #555;
  cursor: pointer;
  pointer-events: auto;
  align-items: center;
  justify-content: center;
  border: 1px solid #00000014;
  border-radius: 50%;
  background: #ffffffe6;
  transform: translateY(-50%);
  box-shadow: 0 6px 18px #0000001f;
  backdrop-filter: blur(6px);
  transition: transform .12s ease, color .12s ease, background .12s ease;

  &:hover {
    color: #111;
    transform: translateY(-50%) scale(1.06);
  }

  .v2ex-theme-icon {
    display: block;
    width: 16px;
    height: 16px;
    flex: none;
  }

  &.is-dark {
    color: #d8d8d8;
    border-color: #ffffff1f;
    background: #26262be6;

    &:hover {
      color: #fff;
    }
  }
}

</style>