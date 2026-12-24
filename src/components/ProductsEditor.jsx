import { X, Plus, Search, Check, Circle, Copy, Trash2, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Avatar, Popover } from './ui.jsx'
import { useApp } from '../store.js'
import { parseProducts, toClipboardText } from '../lib/pasteProducts.js'

const fmt = (d) =>
  d ? new Date(d).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const newKey = () => 'n' + Math.random().toString(36).slice(2, 9)
const blank = () => ({ _k: newKey(), name: '', sku: '', added: false })
const keyOf = (r) => r._k || r.id

function Who({ id }) {
  const { nameOf } = useApp()
  if (!id) return <span className="faint">—</span>
  return (
    <span className="who"><Avatar id={id} /> <span className="who-n">{nameOf(id)}</span></span>
  )
}

// Название переносится на новые строки, высота подстраивается
function AutoText({ value, onChange, ...rest }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el || CSS.supports?.('field-sizing', 'content')) return
    const fit = () => {
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [value])
  return <textarea ref={ref} rows={1} value={value} onChange={onChange} {...rest} />
}

// Таблица товаров: вставка «название + SKU» из админки и Excel, выделение и копирование, статус «добавлено»
export default function ProductsEditor({ rows, onChange, readOnly, onBlur }) {
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [sel, setSel] = useState(() => new Set())
  const wrap = useRef(null)
  const focusNext = useRef(null)

  // у новых строк должен быть ключ, чтобы выделение и фокус не прыгали
  const list = rows.map((r) => (r.id || r._k ? r : Object.assign(r, { _k: newKey() })))

  useEffect(() => {
    if (!focusNext.current) return
    const el = wrap.current?.querySelector(`[data-k="${focusNext.current}"] textarea`)
    focusNext.current = null
    el?.focus()
  })
  useEffect(() => {
    // убираем из выделения удалённые строки
    const keys = new Set(list.map(keyOf))
    if ([...sel].some((k) => !keys.has(k))) setSel(new Set([...sel].filter((k) => keys.has(k))))
  }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (i, patch) => onChange(list.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i) => onChange(list.filter((_, j) => j !== i), true)
  const addRows = (n = 1) => {
    const fresh = Array.from({ length: n }, blank)
    focusNext.current = fresh[0]._k
    onChange([...list, ...fresh], true)
  }
  const toggle = (i) => onChange(list.map((x, j) => (j === i ? { ...x, added: !x.added } : x)), true)

  // Вставка: раскладываем по столбцам и строкам, начиная с текущей строки
  const onPaste = (i, field) => (e) => {
    const text = e.clipboardData.getData('text')
    const parsed = parseProducts(text)
    const single = parsed.length === 1 && !(parsed[0].name && parsed[0].sku)
    if (!parsed.length || single) return // обычная вставка в одно поле
    e.preventDefault()
    const cur = list[i]
    const items = parsed.map((p) => ({ name: p.name, sku: p.sku }))
    const isEmpty = (r) => r && !r.name.trim() && !(r.sku || '').trim()
    const next = [...list]
    let pos = i
    // одна строка с названием без SKU и вставка «название+SKU» в название — заменяем её
    if (!isEmpty(cur) && !(field === 'name' && !cur.sku && items.length === 1)) pos = i + 1
    for (const it of items) {
      if (pos < next.length && (isEmpty(next[pos]) || (pos === i && field === 'name' && !cur.sku))) next[pos] = { ...next[pos], ...it }
      else next.splice(pos, 0, { _k: newKey(), added: false, ...it })
      pos++
    }
    onChange(next, true)
    toast(parsed.length > 1 ? `Добавлено товаров: ${parsed.length}` : 'Название и SKU разложены по столбцам')
  }

  const onKey = (i, field) => (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (i === list.length - 1) addRows(1)
      else {
        focusNext.current = keyOf(list[i + 1])
        onChange([...list])
      }
    }
    if (e.key === 'Backspace' && field === 'name' && !list[i].name && !list[i].sku && list.length > 1 && !list[i].id) {
      e.preventDefault()
      focusNext.current = keyOf(list[Math.max(0, i - 1)])
      onChange(list.filter((_, j) => j !== i))
    }
  }

  const done = list.filter((r) => r.added).length
  const filled = list.filter((r) => r.name.trim() || (r.sku || '').trim())
  const pct = filled.length ? Math.round((done / filled.length) * 100) : 0
  const ql = q.trim().toLowerCase()
  const visible = list
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => (filter === 'all' || (filter === 'done' ? r.added : !r.added)) && (!ql || `${r.name} ${r.sku || ''}`.toLowerCase().includes(ql)))
  const visibleFilled = visible.filter(({ r }) => r.name.trim() || (r.sku || '').trim())
  const selected = list.filter((r) => sel.has(keyOf(r)))
  const allOn = visibleFilled.length > 0 && visibleFilled.every(({ r }) => sel.has(keyOf(r)))
  const selectAll = () => setSel(allOn ? new Set() : new Set(visibleFilled.map(({ r }) => keyOf(r))))
  const toggleSel = (r) => {
    const s = new Set(sel)
    s.has(keyOf(r)) ? s.delete(keyOf(r)) : s.add(keyOf(r))
    setSel(s)
  }

  const copy = async (what) => {
    const src = selected.length ? selected : filled
    const text = what === 'sku' ? src.map((r) => r.sku || '').filter(Boolean).join('\n') : what === 'name' ? src.map((r) => r.name).join('\n') : toClipboardText(src)
    try {
      await navigator.clipboard.writeText(text)
      toast(`Скопировано: ${src.length} ${what === 'sku' ? 'SKU' : 'товаров'}`)
    } catch {
      toast('Браузер не дал скопировать. Разрешите доступ к буферу обмена.', true)
    }
  }
  // Cmd/Ctrl+C при выделенных строках копирует их
  useEffect(() => {
    const h = (e) => {
      if (!selected.length || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'c') return
      if (!wrap.current?.contains(document.activeElement) && document.activeElement !== document.body) return
      if (window.getSelection()?.toString() && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') return
      const a = document.activeElement
      if ((a?.tagName === 'INPUT' || a?.tagName === 'TEXTAREA') && a.type !== 'checkbox' && a.selectionStart !== a.selectionEnd) return
      e.preventDefault()
      copy('all')
    }
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  })

  const markSel = (added) => onChange(list.map((r) => (sel.has(keyOf(r)) ? { ...r, added } : r)), true)
  const delSel = () => {
    const n = selected.length
    onChange(list.filter((r) => !sel.has(keyOf(r))), true)
    setSel(new Set())
    toast(`Удалено строк: ${n}`)
  }
  // Delete или Backspace при выделенных строках (когда курсор не в поле) удаляет их
  useEffect(() => {
    if (readOnly) return
    const h = (e) => {
      if (!selected.length || (e.key !== 'Delete' && e.key !== 'Backspace')) return
      const a = document.activeElement
      if ((a?.tagName === 'INPUT' && a.type !== 'checkbox') || a?.tagName === 'TEXTAREA' || a?.isContentEditable) return
      if (a !== document.body && !wrap.current?.contains(a)) return
      e.preventDefault()
      delSel()
    }
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  })

  return (
    <div className="pdb" ref={wrap}>
      <div className="peek-sec-head">
        Список товаров
        <span className="count">{done} из {filled.length} добавлено</span>
        {filled.length > 0 && <span className="pdb-bar"><i style={{ width: `${pct}%` }} /></span>}
      </div>
      <div className="pdb-tools">
        {list.length > 0 && (
          <div className="theme-switch sm">
            {[['all', 'Все'], ['todo', 'Не добавлено'], ['done', 'Добавлено']].map(([k, l]) => (
              <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
        )}
        {list.length > 6 && (
          <label className="pdb-search"><Search size={13} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти товар" /></label>
        )}
        <span className="grow" />
        {filled.length > 0 && (
          <Popover right trigger={<button type="button" className="btn ghost sm"><Copy size={14} /> {selected.length ? `Копировать (${selected.length})` : 'Копировать все'} <ChevronDown size={13} /></button>}>
            {(close) => (
              <>
                <button className="pop-item" onClick={() => (close(), copy('all'))}><Copy size={15} /> Название и SKU</button>
                <button className="pop-item" onClick={() => (close(), copy('sku'))}># Только SKU</button>
                <button className="pop-item" onClick={() => (close(), copy('name'))}>Aa Только названия</button>
              </>
            )}
          </Popover>
        )}
      </div>

      {selected.length > 0 && !readOnly && (
        <div className="pdb-selbar">
          <b>Выбрано: {selected.length}</b>
          <button type="button" className="btn sm" onClick={() => markSel(true)}><Check size={14} /> Добавлено</button>
          <button type="button" className="btn sm" onClick={() => markSel(false)}><Circle size={11} /> Не добавлено</button>
          <button type="button" className="btn sm danger" onClick={delSel} title="Удалить выбранные строки (клавиша Delete)"><Trash2 size={14} /> Удалить</button>
          <span className="grow" />
          <button type="button" className="btn ghost sm" onClick={() => setSel(new Set())}>Снять выделение</button>
        </div>
      )}

      {list.length > 0 && (
        <div className="table-wrap pdb-wrap">
          <table className="prod-table">
            <colgroup>
              <col style={{ width: 36 }} />
              <col className="c-name" />
              <col style={{ width: 150 }} />
              <col style={{ width: 132 }} />
              <col className="audit" style={{ width: 150 }} />
              <col className="audit" style={{ width: 130 }} />
              <col className="audit" style={{ width: 150 }} />
              <col className="audit" style={{ width: 130 }} />
              {!readOnly && <col style={{ width: 34 }} />}
            </colgroup>
            <thead>
              <tr>
                <th className="c"><input type="checkbox" checked={allOn} onChange={selectAll} title="Выделить все" /></th>
                <th>Aa Название</th>
                <th># SKU</th>
                <th>Статус</th>
                <th className="audit">Кем создано</th>
                <th className="audit">Создано</th>
                <th className="audit">Последний редактор</th>
                <th className="audit">Изменено</th>
                {!readOnly && <th className="row-x-cell" />}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ r, i }) => {
                const k = keyOf(r)
                const empty = !r.name.trim() && !(r.sku || '').trim()
                return (
                  <tr key={k} data-k={k} className={`${r.added ? 'is-added' : ''}${sel.has(k) ? ' is-sel' : ''}`}>
                    <td className="c">{!empty && <input type="checkbox" checked={sel.has(k)} onChange={() => toggleSel(r)} />}</td>
                    <td>
                      <AutoText value={r.name} disabled={readOnly} onPaste={onPaste(i, 'name')} onBlur={onBlur} onKeyDown={onKey(i, 'name')}
                        onChange={(e) => set(i, { name: e.target.value.replace(/\n/g, ' ') })} placeholder="Название товара" />
                    </td>
                    <td>
                      <input value={r.sku || ''} disabled={readOnly} onPaste={onPaste(i, 'sku')} onBlur={onBlur} onKeyDown={onKey(i, 'sku')}
                        onChange={(e) => set(i, { sku: e.target.value })} placeholder="SKU" />
                    </td>
                    <td>
                      <button type="button" className={`st-toggle${r.added ? ' on' : ''}`} disabled={readOnly || empty} onClick={() => toggle(i)}
                        title={r.added ? 'Снять отметку' : 'Отметить как добавленный'}>
                        {r.added ? <Check size={12} /> : <Circle size={10} />} {r.added ? 'Добавлено' : 'Не добавлено'}
                      </button>
                    </td>
                    <td className="audit"><Who id={r.created_by} /></td>
                    <td className="audit faint">{fmt(r.created_at)}</td>
                    <td className="audit"><Who id={r.updated_by} /></td>
                    <td className="audit faint">{fmt(r.updated_at)}</td>
                    {!readOnly && (
                      <td className="row-x-cell">
                        <button type="button" className="btn ghost icon sm row-x" onClick={() => remove(i)} title="Удалить строку"><X size={14} /></button>
                      </td>
                    )}
                  </tr>
                )
              })}
              {visible.length === 0 && (
                <tr><td colSpan={9} className="faint small" style={{ padding: 10 }}>Ничего не найдено</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!readOnly && (
        <div className="row wrap" style={{ marginTop: 6, gap: 4 }}>
          <button type="button" className="btn ghost sm" onClick={() => addRows(1)}><Plus size={14} /> Товар</button>
          <button type="button" className="btn ghost sm" onClick={() => addRows(5)}>+5 строк</button>
          <button type="button" className="btn ghost sm" onClick={() => addRows(10)}>+10 строк</button>
          <span className="faint small hide-mobile" style={{ marginLeft: 6 }}>
            Вставьте сразу «название + SKU» из админки, Excel или Google Таблиц: всё разложится по столбцам и строкам. Enter — следующая строка.
          </span>
        </div>
      )}
    </div>
  )
}
