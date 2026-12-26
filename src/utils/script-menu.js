
const registeredIds = new Map()

export function menuCommandAvailable() {
  return typeof GM_registerMenuCommand === 'function'
}

export function setMenuCommand(key, name, handler, options = {}) {
  if (!menuCommandAvailable()) {
    return null
  }
  const id = registeredIds.get(key)
  const newId = GM_registerMenuCommand(name, handler, id === undefined ? options : { ...options, id })
  registeredIds.set(key, newId)
  return newId
}
