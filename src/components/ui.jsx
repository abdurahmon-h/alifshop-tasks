import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Search, Check, Sun, Moon, Monitor, ChevronDown } from 'lucide-react'
import { getThemePref, setThemePref, resolvedTheme } from '../theme.js'
import { useApp } from '../store.js'
import { supabase } from '../supabase.js'
import shops from '../shops.json'
import { initials, avatarColor, typeColor } from '../constants.js'

export function Avatar({ id, name, lg, xl }) {
  const { nameOf, profiles } = useApp()
  const n = name || nameOf(id)
  const prof = id ? profiles?.find((p) => p.id === id) : null
  const img = prof?.avatar_url
  const cls = `avatar${lg ? ' lg' : ''}${xl ? ' xl' : ''}${img ? ' img' : ''}${prof?.frame ? ` fr-${prof.frame}` : ''}`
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
export function PeoplePicker({ value, onChange, disabled, placeholder = 'Пусто', single, everyone, exclude = [] }) {
  const { profiles } = useApp()
  const [q, setQ] = useState('')
  // everyone — вместе с отделом по работе с партнёрами
  const staff = profiles.filter((p) => p.active && !p.deleted_at && (everyone || p.role !== 'requester') && !exclude.includes(p.id))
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
  // порталом в body: внутри блоков с прокруткой или backdrop-filter окно иначе съезжает
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? ' wide' : ''}`}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="btn ghost icon sm" onClick={onClose} aria-label="Закрыть"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>, document.body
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

// Звание сотрудника (награда за задание)
export function RankTag({ id }) {
  const { profiles } = useApp()
  const r = profiles?.find((p) => p.id === id)?.rank
  return r ? <span className="rank-tag">{r}</span> : null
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

const partnerKey = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Наши партнёры: общий список магазинов и названия, которые уже вписывали в последние задачи
let used = { at: 0, names: [] }
function usePartners(on) {
  const [names, setNames] = useState(used.names)
  useEffect(() => {
    if (!on || Date.now() - used.at < 60000) return on ? setNames(used.names) : undefined
    let live = true
    supabase.from('tasks').select('partner').not('partner', 'is', null).order('created_at', { ascending: false }).limit(1000)
      .then(({ data }) => { if (data) { used = { at: Date.now(), names: data.map((t) => t.partner) }; if (live) setNames(used.names) } })
    return () => { live = false }
  }, [on])
  return useMemo(() => {
    if (!on) return []
    const seen = new Map()
    for (const n of [...shops, ...names]) {
      const k = partnerKey(n)
      if (k && !seen.has(k)) seen.set(k, n.trim())
    }
    return [...seen.values()].sort((x, y) => x.localeCompare(y, 'ru', { sensitivity: 'base', numeric: true }))
  }, [on, names])
}

// Выпадающий список партнёров с поиском. При открытии виден весь список, набор текста его сужает;
// названия, которого в списке нет, можно вписать как есть.
export function PartnerInput(props) {
  const ref = useRef(null)
  const listRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [hl, setHl] = useState(0)
  const [pos, setPos] = useState(null)
  const [typed, setTyped] = useState(false) // пока не печатали, показываем всех, а не только совпавших с текущим
  const all = usePartners(open)
  const value = String(props.value || '').trim()
  const cur = partnerKey(value)
  const q = typed ? value.toLowerCase() : ''
  const items = useMemo(() => {
    if (!q) return all
    const hit = all.filter((s) => s.toLowerCase().includes(q) || (cur && partnerKey(s).includes(cur)))
    const rank = (s) => (partnerKey(s) === cur ? 0 : s.toLowerCase().startsWith(q) ? 1 : 2)
    return hit.sort((x, y) => rank(x) - rank(y))
  }, [all, q, cur])
  useLayoutEffect(() => {
    if (!open) return setPos(null)
    const place = () => {
      const r = ref.current?.getBoundingClientRect()
      if (!r) return
      const below = window.innerHeight - r.bottom - 12
      const up = below < 200 && r.top > below
      setPos({ left: r.left, width: r.width, top: up ? undefined : r.bottom + 4, bottom: up ? window.innerHeight - r.top + 4 : undefined, maxHeight: Math.min(300, up ? r.top - 12 : below) })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open])
  // открыли — стоим на текущем партнёре, печатаем — на первом совпадении
  useEffect(() => setHl(q ? 0 : items.findIndex((s) => partnerKey(s) === cur)), [q, open, items.length])
  const choose = (s) => {
    const input = ref.current
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, s)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    setOpen(false); setTyped(false)
    setTimeout(() => input.blur(), 0)
  }
  const onKeyDown = (e) => {
    if (open && items.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHl((h) => Math.min(items.length - 1, h + 1)); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHl((h) => Math.max(0, h - 1)); return }
      if (e.key === 'Enter' && items[hl]) { e.preventDefault(); choose(items[hl]); return }
    }
    if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); return }
    props.onKeyDown?.(e)
  }
  useEffect(() => { listRef.current?.querySelector('.hl')?.scrollIntoView({ block: 'nearest' }) }, [hl, !!pos])
  return (
    <span className="combo-field">
      <input {...props} ref={ref} autoComplete="off" role="combobox" aria-expanded={open} onKeyDown={onKeyDown}
        onFocus={(e) => (setTyped(false), setOpen(true), e.target.select(), props.onFocus?.(e))}
        onClick={() => setOpen(true)}
        onChange={(e) => (setTyped(true), setOpen(true), props.onChange?.(e))}
        onBlur={(e) => { if (listRef.current?.contains(e.relatedTarget)) return; setOpen(false); props.onBlur?.(e) }} />
      {!props.disabled && <ChevronDown size={15} className="combo-chev" />}
      {open && !props.disabled && pos && createPortal(
        <div ref={listRef} className="pop floating combo" style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxWidth: 'none', maxHeight: pos.maxHeight }}
          onMouseDown={(e) => e.preventDefault()}>
          {!q && value && <button type="button" tabIndex={-1} className="pop-item muted" onClick={() => choose('')}><X size={14} /> Без партнёра</button>}
          {items.map((s, i) => (
            <button type="button" key={s} tabIndex={-1} className={`pop-item${i === hl ? ' hl' : ''}`} onMouseMove={() => i !== hl && setHl(i)} onClick={() => choose(s)}>
              <span className="grow">{s}</span>
              {partnerKey(s) === cur && <Check size={15} />}
            </button>
          ))}
          {q && !items.length && <div className="muted small" style={{ padding: 8 }}>В списке такого нет. Название сохранится так, как вы его написали.</div>}
        </div>,
        document.body,
      )}
    </span>
  )
}

// Выпадающий список в стиле сайта вместо системного <select>.
// options: [{ value, label, group?, mark? }]. Поиск появляется, когда вариантов больше 8.
export function Select({ value, onChange, options, label, className = '', title }) {
  const [q, setQ] = useState('')
  const cur = options.find((o) => String(o.value) === String(value)) || options[0]
  const ql = q.trim().toLowerCase()
  const list = ql ? options.filter((o) => String(o.label).toLowerCase().includes(ql)) : options
  const groups = []
  for (const o of list) {
    const g = o.group || ''
    if (!groups.length || groups[groups.length - 1].g !== g) groups.push({ g, items: [] })
    groups[groups.length - 1].items.push(o)
  }
  return (
    <Popover trigger={
      <button type="button" className={`chip-btn sel-btn ${className}`} title={title}>
        {label && <span className="sel-lbl">{label}</span>}
        {cur?.mark}<span className="sel-val">{cur?.label}</span>
        <ChevronDown size={14} className="sel-chev" />
      </button>
    }>
      {(close) => (
        <div className="sel-pop">
          {options.length > 8 && (
            <input autoFocus className="sel-search" placeholder="Поиск" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) { close(); setQ(''); onChange(list[0].value) } }} />
          )}
          {groups.map(({ g, items }) => (
            <div key={g || '_'}>
              {g && <div className="sel-grp">{g}</div>}
              {items.map((o) => (
                <button type="button" key={String(o.value)} className={`pop-item${String(o.value) === String(value) ? ' on' : ''}`}
                  onClick={() => { close(); setQ(''); if (String(o.value) !== String(value)) onChange(o.value) }}>
                  {o.mark}<span className="grow">{o.label}</span>
                  {String(o.value) === String(value) && <Check size={15} />}
                </button>
              ))}
            </div>
          ))}
          {!list.length && <div className="sel-empty">Ничего не найдено</div>}
        </div>
      )}
    </Popover>
  )
}

// Варианты для фильтра по типу задач: сгруппированы, с цветной меткой
export const typeOptions = (types, allLabel = 'все') => [
  { value: '', label: allLabel },
  ...types.map((t) => ({ value: t.id, label: t.name, group: t.grp || 'Общее', mark: <TypeMark t={t} /> })),
]
