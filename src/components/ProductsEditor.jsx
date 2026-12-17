import { X, Plus, Search, Check, Circle } from 'lucide-react'
import { useState } from 'react'
import { Avatar } from './ui.jsx'
import { useApp } from '../store.js'

const fmt = (d) =>
  d ? new Date(d).toLocaleString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

function Who({ id }) {
  const { nameOf } = useApp()
  if (!id) return <span className="faint">—</span>
  return (
    <span className="who"><Avatar id={id} /> <span className="who-n">{nameOf(id)}</span></span>
  )
}

// Таблица товаров как база данных в Notion: название, SKU, статус, кто и когда создал и изменил
export default function ProductsEditor({ rows, onChange, readOnly, onBlur }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const set = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i) => onChange(rows.filter((_, j) => j !== i), true)
  const add = () => onChange([...rows, { name: '', sku: '', added: false }])
  const toggle = (i) => onChange(rows.map((x, j) => (j === i ? { ...x, added: !x.added } : x)), true)
  const markAll = () => onChange(rows.map((x) => ({ ...x, added: true })), true)

  const pasteMany = (e) => {
    const text = e.clipboardData.getData('text')
    if (!text.includes('\n')) return
    e.preventDefault()
    const parsed = text
      .split(/\r?\n/)
      .map((l) => l.split('\t'))
      .filter((c) => c[0]?.trim())
      .map((c) => ({ name: c[0].trim(), sku: (c[1] || '').trim(), added: false }))
    onChange([...rows.filter((r) => r.name || r.sku), ...parsed], true)
  }

  const done = rows.filter((r) => r.added).length
  const pct = rows.length ? Math.round((done / rows.length) * 100) : 0
  const ql = q.trim().toLowerCase()
  const visible = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => (filter === 'all' || (filter === 'done' ? r.added : !r.added)) && (!ql || `${r.name} ${r.sku || ''}`.toLowerCase().includes(ql)))

  return (
    <div className="pdb">
      <div className="peek-sec-head">
        🛍️ Список товаров
        <span className="count">{done} из {rows.length} добавлено</span>
        {rows.length > 0 && <span className="pdb-bar"><i style={{ width: `${pct}%` }} /></span>}
      </div>
      {rows.length > 0 && (
        <div className="pdb-tools">
          <div className="theme-switch sm">
            {[['all', 'Все'], ['todo', 'Не добавлено'], ['done', 'Добавлено']].map(([k, l]) => (
              <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
          {rows.length > 6 && (
            <label className="pdb-search"><Search size={13} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти товар" /></label>
          )}
          <span className="grow" />
          {!readOnly && done < rows.length && (
            <button type="button" className="btn ghost sm" onClick={markAll}><Check size={14} /> Отметить все</button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="prod-table">
            <thead>
              <tr>
                <th style={{ minWidth: 200 }}>Aa Название</th>
                <th style={{ width: 130 }}># SKU</th>
                <th style={{ width: 130 }}>Статус</th>
                <th className="audit">Кем создано</th>
                <th className="audit">Дата создания</th>
                <th className="audit">Последний редактор</th>
                <th className="audit">Дата изменения</th>
                {!readOnly && <th style={{ width: 30 }} />}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ r, i }) => (
                <tr key={r.id || `n${i}`} className={r.added ? 'is-added' : ''}>
                  <td>
                    <input value={r.name} disabled={readOnly} onPaste={pasteMany} onBlur={onBlur}
                      onChange={(e) => set(i, { name: e.target.value })} placeholder="Название товара" />
                  </td>
                  <td>
                    <input value={r.sku || ''} disabled={readOnly} onBlur={onBlur} onChange={(e) => set(i, { sku: e.target.value })} placeholder="SKU" />
                  </td>
                  <td>
                    <button type="button" className={`st-toggle${r.added ? ' on' : ''}`} disabled={readOnly} onClick={() => toggle(i)}
                      title={r.added ? 'Снять отметку' : 'Отметить как добавленный'}>
                      {r.added ? <Check size={12} /> : <Circle size={10} />} {r.added ? 'Добавлено' : 'Не добавлено'}
                    </button>
                  </td>
                  <td className="audit"><Who id={r.created_by} /></td>
                  <td className="audit faint">{fmt(r.created_at)}</td>
                  <td className="audit"><Who id={r.updated_by} /></td>
                  <td className="audit faint">{fmt(r.updated_at)}</td>
                  {!readOnly && (
                    <td>
                      <button type="button" className="btn ghost icon sm row-x" onClick={() => remove(i)} title="Удалить"><X size={14} /></button>
                    </td>
                  )}
                </tr>
              ))}
              {visible.length === 0 && (
                <tr><td colSpan={8} className="faint small" style={{ padding: 10 }}>Ничего не найдено</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!readOnly && (
        <div className="row" style={{ marginTop: 6 }}>
          <button type="button" className="btn ghost sm" onClick={add}><Plus size={14} /> Товар</button>
          <span className="faint small hide-mobile">Можно вставить столбцы «название, SKU» прямо из Excel или Google-таблицы</span>
        </div>
      )}
    </div>
  )
}
