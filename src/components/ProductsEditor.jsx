// Таблица товаров для задач типа «Добавление товаров»: название, SKU, добавлен
export default function ProductsEditor({ rows, onChange, readOnly }) {
  const set = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const remove = (i) => onChange(rows.filter((_, j) => j !== i))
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
    onChange([...rows.filter((r) => r.name || r.sku), ...parsed])
  }

  const done = rows.filter((r) => r.added).length
  return (
    <div className="products">
      <div className="products-head">
        <b>Товары</b>
        <span className="muted">
          добавлено {done} из {rows.length}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Название</th>
            <th style={{ width: 140 }}>SKU</th>
            <th style={{ width: 90 }}>Добавлен</th>
            {!readOnly && <th style={{ width: 30 }} />}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || `n${i}`}>
              <td>
                <input value={r.name} disabled={readOnly} onPaste={i === rows.length - 1 ? pasteMany : undefined}
                  onChange={(e) => set(i, { name: e.target.value })} placeholder="Название товара" />
              </td>
              <td>
                <input value={r.sku || ''} disabled={readOnly} onChange={(e) => set(i, { sku: e.target.value })} />
              </td>
              <td className="c">
                <input type="checkbox" checked={r.added} disabled={readOnly} onChange={(e) => set(i, { added: e.target.checked })} />
              </td>
              {!readOnly && (
                <td>
                  <button type="button" className="icon" onClick={() => remove(i)} title="Удалить">×</button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div className="row">
          <button type="button" onClick={add}>+ Товар</button>
          <span className="muted small">Можно вставить столбцы «название, SKU» из таблицы в последнюю строку.</span>
        </div>
      )}
    </div>
  )
}
