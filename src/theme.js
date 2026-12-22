// Светлая / тёмная тема. Выбор хранится в браузере: light, dark или system
const mq = window.matchMedia('(prefers-color-scheme: dark)')
export const getThemePref = () => localStorage.getItem('theme') || 'system'
export const resolvedTheme = (pref = getThemePref()) => (pref === 'system' ? (mq.matches ? 'dark' : 'light') : pref)
// Тёмные скины (список тем — в skins.js)
export const DARK_SKINS = ['saga', 'space', 'aurora', 'neon', 'terminal', 'blueprint', 'arcade', 'cosmos', 'aurora-live']
const skinMode = () => {
  const id = localStorage.getItem('skin')
  if (!id) return null
  return DARK_SKINS.includes(id) ? 'dark' : 'light'
}
export function applyTheme(pref = getThemePref()) {
  const id = localStorage.getItem('skin')
  const t = id ? skinMode() : resolvedTheme(pref)
  document.documentElement.dataset.theme = t
  if (id) document.documentElement.dataset.skin = id
  else delete document.documentElement.dataset.skin
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#111114' : '#f8f7f3')
}
export function setThemePref(pref) {
  localStorage.setItem('theme', pref)
  localStorage.removeItem('skin') // выбор светлой/тёмной выключает скин
  applyTheme(pref)
  window.dispatchEvent(new Event('themechange'))
}
mq.addEventListener?.('change', () => getThemePref() === 'system' && (applyTheme(), window.dispatchEvent(new Event('themechange'))))
