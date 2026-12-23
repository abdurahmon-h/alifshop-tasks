import { useEffect, useLayoutEffect, useState } from 'react'
import { Lightbulb, X } from 'lucide-react'
import { hintFor, tourSteps } from '../lib/help.js'

const HINT_KEY = (page) => `hint-off:${page}`
export const TOUR_KEY = (uid) => `tour-done:${uid}`

// Подсказка вверху раздела. Закрыли крестиком — больше не показывается (вернуть можно в «Как пользоваться»).
export function PageHint({ page, role }) {
  const text = hintFor(page, role)
  const [off, setOff] = useState(() => localStorage.getItem(HINT_KEY(page)) === '1')
  useEffect(() => setOff(localStorage.getItem(HINT_KEY(page)) === '1'), [page])
  if (!text || off) return null
  return (
    <div className="page-hint" role="note">
      <Lightbulb size={16} className="ph-ic" />
      <div className="ph-text">{text} <a href="#help">Подробнее</a></div>
      <button className="btn ghost icon sm" title="Скрыть подсказку" onClick={() => (localStorage.setItem(HINT_KEY(page), '1'), setOff(true))}><X size={14} /></button>
    </div>
  )
}

export function resetHints() {
  Object.keys(localStorage).filter((k) => k.startsWith('hint-off:')).forEach((k) => localStorage.removeItem(k))
}

// Короткий тур: подсвечивает элемент и показывает рядом карточку с текстом.
export function Tour({ role, onDone }) {
  const steps = tourSteps(role)
  const [i, setI] = useState(0)
  const [rect, setRect] = useState(null)
  const step = steps[i]

  useLayoutEffect(() => {
    const find = () => {
      const el = step.sel && [...document.querySelectorAll(step.sel)].find((e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0)
      if (!el) return setRect(null)
      el.scrollIntoView({ block: 'nearest' })
      setRect(el.getBoundingClientRect())
    }
    find()
    window.addEventListener('resize', find)
    return () => window.removeEventListener('resize', find)
  }, [i, step.sel])

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') onDone()
      if (e.key === 'ArrowRight' || e.key === 'Enter') next()
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1))
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const next = () => (i + 1 < steps.length ? setI(i + 1) : onDone())
  const pad = 6
  let pos = { left: '50%', top: '50%', transform: 'translate(-50%,-50%)' }
  if (rect) {
    const W = 320
    const vw = window.innerWidth
    const vh = window.innerHeight
    const right = rect.right + 14 + W < vw
    pos = right
      ? { left: rect.right + 14, top: Math.min(Math.max(12, rect.top - 8), vh - 220) }
      : { left: Math.min(Math.max(12, rect.left), vw - W - 12), top: rect.bottom + 14 > vh - 220 ? Math.max(12, rect.top - 214) : rect.bottom + 14 }
  }
  return (
    <div className="tour">
      {rect ? (
        <div className="tour-hole" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : (
        <div className="tour-dim" />
      )}
      <div className="tour-card" style={pos} role="dialog" aria-label={step.title}>
        <div className="tour-step">{i + 1} из {steps.length}</div>
        <h3>{step.title}</h3>
        <p>{step.text}</p>
        <div className="row">
          <button className="btn ghost sm" onClick={onDone}>Пропустить</button>
          <span className="grow" />
          {i > 0 && <button className="btn sm" onClick={() => setI(i - 1)}>Назад</button>}
          <button className="btn primary sm" onClick={next}>{i + 1 < steps.length ? 'Дальше' : 'Начать работу'}</button>
        </div>
      </div>
    </div>
  )
}
