import { X, Plus } from 'lucide-react'

// Таблица товаров для задач с товарами: название, SKU, добавлен
export default function ProductsEditor({ rows, onChange, readOnly, onBlur }) {
  const set = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i) => onChange(rows.filter((_, j) => j !== i), true)
  const add = () => onChange([...rows, { name: '', sku: '', added: false }])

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
  return (
    <div>
      <div className="peek-sec-head">
        🛍️ Товары <span className="count">{done} из {rows.length} добавлено</span>
      </div>
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="prod-table">
            <thead>
              <tr>
                <th style={{ width: 34 }} className="c">✓</th>
                <th>Название</th>
                <th style={{ width: 150 }}>SKU</th>
                {!readOnly && <th style={{ width: 30 }} />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id || `n${i}`}>
                  <td className="c">
                    <input type="checkbox" checked={r.added} disabled={readOnly} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, added: e.target.checked } : x)), true)} />
                  </td>
                  <td>
                    <input value={r.name} disabled={readOnly} onPaste={pasteMany} onBlur={onBlur}
                      onChange={(e) => set(i, { name: e.target.value })} placeholder="Название товара" />
                  </td>
                  <td>
                    <input value={r.sku || ''} disabled={readOnly} onBlur={onBlur} onChange={(e) => set(i, { sku: e.target.value })} placeholder="SKU" />
                  </td>
                  {!readOnly && (
                    <td>
                      <button type="button" className="btn ghost icon sm" onClick={() => remove(i)} title="Удалить"><X size={14} /></button>
                    </td>
                  )}
                </tr>
              ))}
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
