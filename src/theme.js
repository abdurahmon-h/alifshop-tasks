// Светлая / тёмная тема. Выбор хранится в браузере: light, dark или system
const mq = window.matchMedia('(prefers-color-scheme: dark)')
export const getThemePref = () => localStorage.getItem('theme') || 'system'
export const resolvedTheme = (pref = getThemePref()) => (pref === 'system' ? (mq.matches ? 'dark' : 'light') : pref)
export function applyTheme(pref = getThemePref()) {
  const t = resolvedTheme(pref)
  document.documentElement.dataset.theme = t
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#111114' : '#f4f5f7')
}
export function setThemePref(pref) {
  localStorage.setItem('theme', pref)
  applyTheme(pref)
  window.dispatchEvent(new Event('themechange'))
}
mq.addEventListener?.('change', () => getThemePref() === 'system' && (applyTheme(), window.dispatchEvent(new Event('themechange'))))
