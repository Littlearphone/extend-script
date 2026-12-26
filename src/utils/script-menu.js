
const registeredIds = new Map()

export function menuCommandAvailable() {
  return typeof GM_registerMenuCommand === 'function'
}

/**
 * 注册/更新一条面板菜单。
 * @param key 本地标识（用来找回上一次的条目 id）
 * @param name 显示文案（下载中要改文字就再调一次）
 * @param handler 点它的时候干什么
 * @param options 透传给 GM_registerMenuCommand（accessKey / title / clickedFrame 等）
 */
export function setMenuCommand(key, name, handler, options = {}) {
  if (!menuCommandAvailable()) {
    return null
  }
  const id = registeredIds.get(key)
  const newId = GM_registerMenuCommand(name, handler, id === undefined ? options : { ...options, id })
  registeredIds.set(key, newId)
  return newId
}
