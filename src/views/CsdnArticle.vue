<template>
  <!-- 阅读模式开关：圆形图标按钮，位置固定，不抢正文的地方 -->
  <button class="csdn-read-toggle" :class="{ 'is-on': reading }" :title="buttonTitle" :aria-label="buttonTitle" @click="toggleReading">
    <svg class="csdn-read-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <!-- 打开的书：竖线是书脊，两侧页片 -->
      <path d="M12 6.4C10.2 5 7.7 4.3 4.2 4.6v13.2c3.4-.3 5.9.4 7.8 1.8 1.9-1.4 4.4-2.1 7.8-1.8V4.6c-3.5-.3-6 .4-7.8 1.8Z"
            fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M12 6.4v13.2" stroke="currentColor" stroke-width="1.8"/>
    </svg>
  </button>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { logger } from '../utils/logger.js'

const CONFIG_KEY = 'csdn-reading-mode'

const reading = ref(GM_getValue(CONFIG_KEY, true))
const buttonTitle = computed(() => (reading.value ? '退出干净阅读模式' : '进入干净阅读模式'))

const FOLD_SELECTORS = [
  '.hide-article-box',
  '.readmore-btn',
  '#btn-readmore',
  '#readmore_btn',
  '.article-read-more',
  '.read-more-box',
  '.hide-article-tip',
  '.hide-preCode-box',
]

const CLAMP_SELECTORS = ['#article_content', '#content_views', '.article_content', '.blog-content-box article']

let observer = null
let pending = 0
let stopped = false

function clearClamp(element) {
  for (const prop of ['max-height', 'height', 'overflow', 'overflow-y', 'overflow-x']) {
    element.style.removeProperty(prop)
  }
  element.removeAttribute('height')
  element.classList.remove('set-code-hide', 'is-fold', 'fold-hide', 'article-content-fold')
}

function looksFolded() {
  return !!document.querySelector(FOLD_SELECTORS.slice(0, 6).join(','))
}

function inlineClamped(element) {
  const style = element.getAttribute('style') || ''
  return /max-height|overflow\s*:\s*hidden/i.test(style)
}

function unseal() {
  if (stopped) return

  for (const selector of FOLD_SELECTORS) {
    document.querySelectorAll(selector).forEach(element => element.remove())
  }

  const folded = looksFolded()
  for (const selector of CLAMP_SELECTORS) {
    document.querySelectorAll(selector).forEach(element => {
      if (folded || inlineClamped(element)) clearClamp(element)
    })
  }

  document.querySelectorAll('pre.set-code-hide, pre.code-hide').forEach(pre => {
    clearClamp(pre)
    pre.querySelectorAll('.hide-preCode-box, .preCode-box').forEach(box => box.remove())
  })
  document.querySelectorAll('.set-code-show').forEach(button => button.remove())

  document.querySelectorAll('#lookFlodComment .look-more-flodcomment, .look-flod-comment a').forEach(link => {
    if (link.dataset.nihilityUnfolded) return
    link.dataset.nihilityUnfolded = '1'
    link.click()
    logger.debug('CSDN：已展开被折叠的评论')
  })

  document.querySelectorAll('#btnMoreComment').forEach(button => {
    if (button.dataset.nihilityClicked || !button.innerText.trim()) return
    button.dataset.nihilityClicked = '1'
    button.click()
    logger.debug('CSDN：已点开更多评论')
  })

  dedupeTitle()
  markAuthorLine()
  if (reading.value) renderReadHeader()
}

function normalizeTitle(text) {
  return (text || '').replace(/\s+/g, '').trim()
}

function dedupeTitle() {
  const header = document.querySelector('.article-title-box')
  const views = document.querySelector('#content_views')
  if (!header || !views) return
  const headerTitle = normalizeTitle(header.innerText)
  if (!headerTitle) return
  views.querySelectorAll('h1, h2, h3').forEach(heading => {
    const duplicated = normalizeTitle(heading.innerText) === headerTitle
    heading.classList.toggle('csdn-heading-duplicate', duplicated)
  })
}

const AUTHOR_LINE = /^(作者|原文|本文作者|作者简介|来源|译者|编辑)\s*[:：]/

function markAuthorLine() {
  const views = document.querySelector('#content_views')
  if (!views) return
  const firstParagraphs = [...views.querySelectorAll('p')].slice(0, 3)
  firstParagraphs.forEach(paragraph => {
    const matched = AUTHOR_LINE.test(paragraph.textContent.trim())
    paragraph.classList.toggle('csdn-author-line', matched)
  })
}

let readHeader = null

function collectHeaderInfo() {
  const titleBox = document.querySelector('.article-title-box .title-article, .article-title-box h1')
  const contentHeading = document.querySelector('#content_views h1, #content_views h2')
  const title = (titleBox?.innerText || contentHeading?.innerText || '').trim()

  const infoText = (document.querySelector('.article-info-box')?.innerText || '').replace(/\s+/g, ' ')
  const authorParagraph = [...document.querySelectorAll('#content_views p')]
    .slice(0, 3)
    .find(paragraph => AUTHOR_LINE.test(paragraph.textContent.trim()))
  const authorText = (authorParagraph?.textContent || '').trim()

  const authorFromInfo = (
    document.querySelector('.article-info-box .simple-author-name')
      ?.innerText
    || document.querySelector('.article-info-box .follow-nickName')?.innerText
    || document.querySelector('.article-info-box .simple-author-profile')?.innerText
    || ''
  ).trim()
  const author = authorText.replace(AUTHOR_LINE, '').split(/[，,]/)[0].trim() || authorFromInfo

  const date = infoText.match(/(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?)/)?.[1] || ''
  const views = infoText.match(/([\d.]+\s*[万亿wkWK]?)\s*(?:次)?阅读/)?.[1] || ''

  return { title, author, date, views, authorLineLength: authorText.length }
}

function renderReadHeader() {
  const content = document.querySelector('#article_content')
  if (!content) return
  const info = collectHeaderInfo()
  if (!info.title) return

  if (!readHeader || !readHeader.isConnected) {
    readHeader = document.createElement('div')
    readHeader.className = 'csdn-read-head'
    readHeader.innerHTML = '<h1 class="csdn-read-title"></h1><div class="csdn-read-meta"></div>'
    content.insertBefore(readHeader, content.firstChild)
  }

  const titleElement = readHeader.querySelector('.csdn-read-title')
  if (titleElement.textContent !== info.title) titleElement.textContent = info.title

  const metaElement = readHeader.querySelector('.csdn-read-meta')
  const parts = [info.author, info.date, info.views && `${info.views} 阅读`].filter(Boolean)
  const signature = parts.join('|')
  if (metaElement.dataset.signature !== signature) {
    metaElement.dataset.signature = signature
    metaElement.textContent = ''
    parts.forEach((part, index) => {
      if (index) {
        const dot = document.createElement('span')
        dot.className = 'csdn-read-dot'
        dot.textContent = '·'
        metaElement.appendChild(dot)
      }
      const span = document.createElement('span')
      span.textContent = part
      metaElement.appendChild(span)
    })
  }

  readHeader.dataset.absorbedAuthor = info.authorLineLength && info.authorLineLength <= 40 ? '1' : '0'
}

function removeReadHeader() {
  readHeader?.remove()
  readHeader = null
}

function scheduleUnseal() {
  if (stopped || pending) return
  pending = requestAnimationFrame(() => {
    pending = 0
    try {
      unseal()
    } catch (error) {
      logger.error('CSDN 展开失败', error)
    }
  })
}

function applyReading() {
  document.body.classList.toggle('csdn-reading', reading.value)
  if (reading.value) {
    scheduleUnseal()
  } else {
    removeReadHeader()
  }
}

function toggleReading() {
  reading.value = !reading.value
  GM_setValue(CONFIG_KEY, reading.value)
  applyReading()
  scheduleUnseal()
}

onMounted(() => {
  applyReading()
  unseal()

  observer = new MutationObserver(scheduleUnseal)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class'],
  })
})

onBeforeUnmount(() => {
  stopped = true
  observer?.disconnect()
  if (pending) cancelAnimationFrame(pending)
  document.body.classList.remove('csdn-reading')
})
</script>

<style lang="scss">
body[blog-csdn-net] {
  pre button,
  div[id^=Advert],
  div[id$=Advert],
  .toolbar-advert,
  #articleSearchTip,
  .passport-login-container,
  .passport-login-tip-container,
  .comment-rewarddialog-box,
  .mask-dark,
  .skin-boxshadow,
  .directory-boxshadow,
  #redEnvolope,
  #rewardNew,
  .pay-code,
  #keywordDecBox,
  .copy-tip,
  #copy-tip,
  .login-mark,
  .article-copyright,
  .more-toolbox {
    display: none !important;
  }

  #article_content,
  #article_content *,
  #content_views,
  #content_views *,
  .comment-list-container,
  .comment-list-container * {
    user-select: text !important;
    -webkit-user-select: text !important;
    -moz-user-select: text !important;
    -ms-user-select: text !important;
  }

  &.csdn-reading #article_content,
  &.csdn-reading #content_views {
    max-height: none !important;
    height: auto !important;
    overflow: visible !important;
  }
}

body[blog-csdn-net].csdn-reading {
  &,
  #csdn-main-father-root {
    background: #fff !important;
    background-image: none !important;
  }

  #csdn-main-father-root {
    padding-left: 0 !important;
    padding-right: 0 !important;
  }

  #toolbarBox,
  #csdn-toolbar,
  #csdn-blog-sidebar,
  .article-aside-container,
  .blog_container_aside,
  .recommend-box,
  .recommend-item-box,
  .simple-recommend,
  .simple-recommend__item,
  #blogExtensionBox,
  .simple-blue-card,
  .simple-article-meta,
  #simple-article-nav,
  .blog-footer-bottom,
  .toolbox-middle,
  .recommend-right,
  .comment-side-box-shadow,
  .simple-ad-slot,
  .simple-ad-slot__fixed,
  .simple-ad-bg,
  #csdn-scratch-ad,
  .scratch-track,
  .csdn-vip-motion {
    display: none !important;
  }

  .article-info-box {
    display: none !important;
  }

  #mainBox.container {
    max-width: 860px !important;
    margin: 0 auto !important;
    padding: 0 16px !important;
  }

  main {
    display: block;
  }

  .blog-content-box {
    background: transparent;
    border: 0;
    box-shadow: none;
  }

  .article-header-box {
    display: none !important;
  }

  .article-title-box .title-article,
  #article_content h1 {
    font-size: 28px;
    font-weight: 700;
    line-height: 1.4;
    margin: 0 0 14px;
  }

  .csdn-read-head {
    margin: 10px 0 30px;
    padding-bottom: 18px;
    border-bottom: 1px solid rgba(127, 127, 127, .25);

    .csdn-read-title {
      margin: 0 0 14px;
      font-size: 34px;
      font-weight: 800;
      line-height: 1.34;
      letter-spacing: .2px;
      color: #1a1a1a;
      word-break: break-word;
    }

    .csdn-read-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      font-size: 13px;
      line-height: 1.6;
      color: #8b8b8b;

      .csdn-read-dot {
        color: #c4c4c4;
      }
    }
  }

  .csdn-read-head[data-absorbed-author="1"] ~ #content_views .csdn-author-line,
  .csdn-read-head[data-absorbed-author="1"] ~ .markdown_views .csdn-author-line {
    display: none !important;
  }

  .csdn-heading-duplicate {
    display: none !important;
  }

  #article_content {
    padding: 0 0 8px !important;
  }

  #content_views {
    font-size: 16px;
    line-height: 1.85;
    color: #1f2328;

    p {
      margin: 0 0 16px;
    }

    p.csdn-author-line {
      margin: 0 0 24px;
      font-size: 13.5px !important;
      line-height: 1.6;
      color: #8b8b8b !important;
    }

    h1, h2, h3, h4, h5 {
      margin: 32px 0 12px;
      line-height: 1.4;
    }

    h2 { font-size: 22px; }
    h3 { font-size: 19px; }

    img {
      max-width: 100%;
      height: auto;
    }

    ul, ol {
      margin: 0 0 16px;
      padding-left: 1.6em;
    }

    li {
      margin: 6px 0;
    }

    blockquote {
      margin: 16px 0;
      padding: 8px 16px;
      color: inherit;
      opacity: .85;
      border-left: 3px solid rgba(127, 127, 127, .45);
    }

    pre {
      margin: 16px 0;
      padding: 14px 16px;
      overflow: auto;
      font-size: 13.5px;
      line-height: 1.6;
      border-radius: 6px;
      background: rgba(127, 127, 127, .12);
    }

    code {
      font-family: Consolas, "Panic Sans", "Bitstream Vera Sans Mono", Menlo, monospace;
    }

    table {
      display: block;
      max-width: 100%;
      overflow: auto;
    }
  }

  .comment-list-container {
    margin-top: 40px;
    padding-top: 24px;
    border-top: 1px solid rgba(127, 127, 127, .25);

    .comment-list-box {
      padding: 0;
    }
  }
}

.csdn-read-toggle {
  position: fixed;
  right: 20px;
  bottom: 120px;
  z-index: 3;
  display: flex;
  width: 34px;
  height: 34px;
  padding: 0;
  color: #555;
  cursor: pointer;
  pointer-events: auto;
  align-items: center;
  justify-content: center;
  border: 1px solid #00000014;
  border-radius: 50%;
  background: #ffffffe6;
  box-shadow: 0 6px 18px #0000001f;
  backdrop-filter: blur(6px);
  transition: transform .12s ease, color .12s ease, background .12s ease;

  &:hover {
    color: #111;
    transform: scale(1.06);
  }

  .csdn-read-icon {
    display: block;
    width: 16px;
    height: 16px;
    flex: none;
  }

  &.is-on {
    color: #fff;
    border-color: #fc5531;
    background: #fc5531;

    &:hover {
      color: #fff;
    }
  }
}
</style>
