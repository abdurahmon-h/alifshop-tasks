import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Search, Check, Sun, Moon, Monitor } from 'lucide-react'
import { getThemePref, setThemePref, resolvedTheme } from '../theme.js'
import { useApp } from '../store.js'
import { initials, avatarColor, typeColor } from '../constants.js'

export function Avatar({ id, name, lg, xl }) {
  const { nameOf, profiles } = useApp()
  const n = name || nameOf(id)
  const img = id ? profiles?.find((p) => p.id === id)?.avatar_url : null
  const cls = `avatar${lg ? ' lg' : ''}${xl ? ' xl' : ''}${img ? ' img' : ''}`
  if (img) return <img className={cls} src={img} alt={n} title={n} />
  return (
    <span className={cls} style={{ background: avatarColor(id || n) }} title={n}>
      {initials(n)}
    </span>
  )
}

// Всплывающее меню: рисуется поверх страницы (не обрезается таблицами), закрывается по клику вне и по Esc
export function Popover({ trigger, children, right, open: ctrlOpen, onOpenChange, disabled }) {
  const [own, setOwn] = useState(false)
  const open = ctrlOpen ?? own
  const setOpen = (v) => (onOpenChange ? onOpenChange(v) : setOwn(v))
  const ref = useRef(null)
  const popRef = useRef(null)
  const [pos, setPos] = useState(null)
  useLayoutEffect(() => {
    if (!open) return setPos(null)
    const place = () => {
      const r = ref.current?.getBoundingClientRect()
      if (!r) return
      const pw = popRef.current?.offsetWidth || 240, ph = popRef.current?.offsetHeight || 200
      const vw = window.innerWidth, vh = window.innerHeight
      let left = right ? r.right - pw : r.left
      left = Math.max(8, Math.min(left, vw - pw - 8))
      let top = r.bottom + 4
      if (top + ph > vh - 8 && r.top - ph - 4 > 8) top = r.top - ph - 4
      setPos({ left, top })
    }
    place()
    const id = requestAnimationFrame(place)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { cancelAnimationFrame(id); window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open, right])
  useEffect(() => {
    if (!open) return
    const off = (e) => ref.current && !ref.current.contains(e.target) && !popRef.current?.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))
    document.addEventListener('mousedown', off)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('mousedown', off)
      document.removeEventListener('keydown', esc, true)
    }
  }) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="pop-wrap" ref={ref}>
      <span onClick={() => !disabled && setOpen(!open)} style={{ display: 'contents' }}>{trigger}</span>
      {open && createPortal(
        <div ref={popRef} className="pop floating" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()} style={{ position: 'fixed', left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>,
        document.body,
      )}
    </span>
  )
}

// Выбор людей (один или несколько) с поиском
export function PeoplePicker({ value, onChange, disabled, placeholder = 'Пусто', single }) {
  const { profiles } = useApp()
  const [q, setQ] = useState('')
  const staff = profiles.filter((p) => p.active && p.role !== 'requester')
  const list = staff.filter((p) => !q || p.full_name.toLowerCase().includes(q.toLowerCase()))
  const toggle = (id, close) => {
    if (single) return onChange(value.includes(id) ? [] : [id]), close()
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  }
  const chips = value.length ? (
    <span className="row wrap" style={{ gap: 6 }}>
      {value.map((id) => (
        <span key={id} className="row" style={{ gap: 5 }}>
          <Avatar id={id} /> <PersonName id={id} />
        </span>
      ))}
    </span>
  ) : (
    <span className="empty-val">{placeholder}</span>
  )
  if (disabled) return chips
  return (
    <Popover trigger={<button type="button" className="link" style={{ color: 'inherit', textAlign: 'left' }}>{chips}</button>}>
      {(close) => (
        <>
          <input autoFocus placeholder="Найти человека…" value={q} onChange={(e) => setQ(e.target.value)} />
          {list.map((p) => (
            <button type="button" key={p.id} className="pop-item" onClick={() => toggle(p.id, close)}>
              <Avatar id={p.id} /> <span className="grow">{p.full_name}</span>
              {value.includes(p.id) && <Check size={15} />}
            </button>
          ))}
          {!list.length && <div className="muted small" style={{ padding: 8 }}>Никого не найдено</div>}
        </>
      )}
    </Popover>
  )
}

export function PersonName({ id }) {
  const { nameOf } = useApp()
  return <span>{nameOf(id)}</span>
}

// Выбор одного значения из списка с цветными метками
export function OptionPicker({ value, options, onChange, disabled, placeholder = 'Пусто' }) {
  const cur = options.find((o) => o.id === value)
  const view = cur ? <span className={`pill ${cur.cls || ''}`}>{cur.dot && <span className="dot" />}{cur.label}</span> : <span className="empty-val">{placeholder}</span>
  if (disabled) return view
  return (
    <Popover trigger={<button type="button" className="link" style={{ color: 'inherit' }}>{view}</button>}>
      {(close) =>
        options.map((o) => (
          <button type="button" key={o.id ?? 'none'} className="pop-item" onClick={() => (close(), o.id !== value && onChange(o.id))}>
            <span className={`pill ${o.cls || ''}`}>{o.dot && <span className="dot" />}{o.label}</span>
            <span className="grow" />
            {o.id === value && <Check size={15} />}
          </button>
        ))
      }
    </Popover>
  )
}

export function Dialog({ title, onClose, children, wide }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && (e.stopPropagation(), onClose())
    document.addEventListener('keydown', esc, true)
    return () => document.removeEventListener('keydown', esc, true)
  }, [onClose])
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? ' wide' : ''}`}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="btn ghost icon sm" onClick={onClose} aria-label="Закрыть"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function SearchBox({ value, onChange, placeholder = 'Поиск' }) {
  return (
    <div className="search">
      <Search size={14} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  )
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <div style={{ fontWeight: 600, color: 'var(--text)' }}>{title}</div>
      {children && <div className="small" style={{ marginTop: 4 }}>{children}</div>}
    </div>
  )
}

export function useTheme() {
  const [pref, setPref] = useState(getThemePref())
  const [, force] = useState(0)
  useEffect(() => {
    const on = () => (setPref(getThemePref()), force((x) => x + 1))
    window.addEventListener('themechange', on)
    return () => window.removeEventListener('themechange', on)
  }, [])
  return [pref, setThemePref, resolvedTheme(pref)]
}

// Переключатель: светлая / тёмная / как в системе
export function ThemeSwitch() {
  const [pref, set] = useTheme()
  const opts = [['light', Sun, 'Светлая'], ['dark', Moon, 'Тёмная'], ['system', Monitor, 'Как в системе']]
  return (
    <div className="theme-switch">
      {opts.map(([id, I, l]) => (
        <button type="button" key={id} className={pref === id ? 'on' : ''} onClick={() => set(id)}><I size={14} /> {l}</button>
      ))}
    </div>
  )
}

// Кнопка-иконка: быстро переключить светлую и тёмную
export function ThemeToggle() {
  const [, set, theme] = useTheme()
  return (
    <button className="btn ghost icon sm" title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'} onClick={() => set(theme === 'dark' ? 'light' : 'dark')}>
      {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  )
}

// Имя сотрудника-ссылка: открывает его страницу с задачами
export function PersonLink({ id, children, className = '' }) {
  const { nameOf } = useApp()
  if (!id) return <span className={className}>{children || '—'}</span>
  return (
    <a className={`person-link ${className}`} href={`#person/${id}`} onClick={(e) => e.stopPropagation()} draggable={false}>
      {children || nameOf(id)}
    </a>
  )
}

// Цветная метка типа задачи вместо эмодзи
export function TypeMark({ t }) {
  return <span className={`tdot c-${typeColor(t)}`} title={t?.name || ''} />
}
