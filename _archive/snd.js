(async () => {
  function detectArticle() {
    const main = document.querySelector('#ChapterMain')
    if (!main) {
      return requestAnimationFrame(detectArticle)
    }
    const titleElement = document.querySelector('.title')
    if (!titleElement) {
      return requestAnimationFrame(detectArticle)
    }
    let content = ''
    content += titleElement.innerText + '\n'
    const chapterElements = document.querySelectorAll('#ChapterContent .chapter')
    if (!chapterElements.length) {
      return requestAnimationFrame(detectArticle)
    }
    chapterElements.forEach(element => {
      const i = element.querySelector('i')
      if (i) {
        element.removeChild(i)
        content += element.innerText + '\n'
      }
    })
    if (top !== window) {
      return top.postMessage(content)
    }
  }

  function iterateLinks(links) {
    if (links.length) {
      const link = links.shift()
      const iframe = document.querySelector('.automation-frame') || (function () {
        const element = document.createElement('iframe')
        element.classList.add('automation-frame')
        document.body.appendChild(element)
        element.style.display = 'none'
        return element
      })()
      iframe.src = link.href
    }
  }

  function detectList() {
    const list = document.querySelectorAll('.chapter_list li a[href^=http]')
    if (!list.length) {
      return requestAnimationFrame(detectList)
    }

    async function callback() {
      document.body.removeEventListener('click', callback)
      const links = Array.from(list)
      const options = {
        suggestedName: 'test.txt',
        types: [
          {
            description: 'Text Files',
            accept: {
              'text/plain': ['.txt'],
            },
          },
        ],
      }
      const writeHandle = await window.showSaveFilePicker(options)
      const writable = await writeHandle.createWritable()
      window.addEventListener('message', async function (event) {
        await writable.write(event.data + '\n')
        if (links.length) {
          iterateLinks(links)
        } else {
          await writable.close()
        }
      })
      iterateLinks(links)
    }

    document.body.addEventListener('click', callback)
  }

  requestAnimationFrame(detectList)
  requestAnimationFrame(detectArticle)
})()
