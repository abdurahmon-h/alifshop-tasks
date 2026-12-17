// Разбор вставленного текста в строки «название + SKU».
// Понимает: столбцы из Excel / Google Таблиц / админки (через Tab),
// «Название 100073865» в одной строке, и название и артикул на соседних строках.

const isCode = (s) => {
  const t = s.trim().replace(/^(sku|арт(икул)?\.?)[:\s#№]*/i, '')
  return /^[A-Za-z0-9][A-Za-z0-9\-_./]{2,39}$/.test(t) && /\d/.test(t) && !/^\d{1,4}$/.test(t)
}
const cleanCode = (s) => s.trim().replace(/^(sku|арт(икул)?\.?)[:\s#№]*/i, '')
// ячейки, которые точно не название: цены, числа, даты, «Да/Нет», статусы
const isJunk = (s) => /^[\d\s.,]+(с\.|сом|tjs|₽|\$|%)?$/i.test(s.trim()) || /^\d{1,2}[./]\d{1,2}[./]\d{2,4}/.test(s.trim()) || /^(да|нет|yes|no|true|false)$/i.test(s.trim())

function fromCells(cells) {
  cells = cells.map((c) => c.trim()).filter(Boolean)
  if (!cells.length) return null
  if (cells.length === 1) return fromSingle(cells[0])
  // SKU — ячейка, похожая на код; предпочитаем длинные цифровые артикулы
  const codes = cells.map((c, i) => ({ c, i })).filter(({ c }) => isCode(c) && !/\s/.test(c.trim()))
  codes.sort((a, b) => (/^\d+$/.test(cleanCode(b.c)) ? 1 : 0) - (/^\d+$/.test(cleanCode(a.c)) ? 1 : 0) || cleanCode(b.c).length - cleanCode(a.c).length)
  const sku = codes[0]
  const rest = cells.filter((_, i) => i !== sku?.i && !isJunk(cells[i]))
  const name = rest.sort((a, b) => b.length - a.length)[0] || ''
  return { name, sku: sku ? cleanCode(sku.c) : '' }
}

function fromSingle(line) {
  const t = line.trim()
  if (isCode(t) && !/\s/.test(t)) return { name: '', sku: cleanCode(t) }
  // «Название ... 100073865» (длинный цифровой артикул в конце) или «Название SKU: AB-123»
  let m = t.match(/^(.*?\S)[\s,;|—–-]+(?:sku|арт(?:икул)?\.?)[:\s#№]*([A-Za-z0-9][A-Za-z0-9\-_./]*)$/i)
  if (m && /\d/.test(m[2])) return { name: m[1].replace(/[\s,;|—–-]+$/, ''), sku: m[2] }
  m = t.match(/^(.*?\S)[\s,;|—–-]+(\d{6,})$/)
  if (m) return { name: m[1].replace(/[\s,;|—–-]+$/, ''), sku: m[2] }
  // «100073865 Название»
  m = t.match(/^(\d{6,})[\s,;|—–-]+(.+)$/)
  if (m) return { name: m[2], sku: m[1] }
  return { name: t, sku: '' }
}

export function parseProducts(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim())
  if (!lines.length) return []
  const hasTabs = lines.some((l) => l.includes('\t'))
  if (hasTabs) {
    const rows = lines.map((l) => fromCells(l.split('\t'))).filter(Boolean)
    // строка заголовков из таблицы
    if (rows.length > 1 && /^(название|наименование|name|товар)/i.test(rows[0].name) && /^(sku|артикул|код)?$/i.test(rows[0].sku)) rows.shift()
    return rows.filter((r) => r.name || r.sku)
  }
  // название и артикул на соседних строках (так часто копируется из админки)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i].trim()
    const b = lines[i + 1]?.trim()
    if (!isCode(a) && b && isCode(b) && !/\s/.test(b)) {
      out.push({ name: a, sku: cleanCode(b) })
      i++
    } else out.push(fromSingle(a))
  }
  return out.filter((r) => r.name || r.sku)
}

export const toClipboardText = (rows) => rows.map((r) => [r.name, r.sku || ''].join('\t')).join('\n')
