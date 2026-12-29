// Небольшой безопасный просмотр Markdown: заголовки, списки, таблицы, код, цитаты, **жирный**, `код`, ссылки.
// HTML из текста не вставляется: всё собирается из React-элементов.
import { Fragment } from 'react'

function inline(s, key = 'i') {
  const out = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s<>()]+[^\s<>().,;:!?»"'])/g
  let last = 0, m, n = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const t = m[0]
    const k = `${key}-${n++}`
    if (t.startsWith('**')) out.push(<b key={k}>{inline(t.slice(2, -2), k)}</b>)
    else if (t.startsWith('`')) out.push(<code key={k}>{t.slice(1, -1)}</code>)
    else if (t.startsWith('[')) out.push(<a key={k} href={m[2]} target="_blank" rel="noreferrer">{t.slice(1, t.indexOf(']'))}</a>)
    else out.push(<a key={k} href={t} target="_blank" rel="noreferrer">{t}</a>)
    last = m.index + t.length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

const isRow = (l) => /^\s*\|.*\|\s*$/.test(l)
const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

export function Markdown({ text }) {
  const lines = String(text || '').replace(/\r/g, '').split('\n')
  const blocks = []
  let i = 0, k = 0
  while (i < lines.length) {
    const l = lines[i]
    if (!l.trim()) { i++; continue }
    const fence = l.match(/^\s*```/)
    if (fence) {
      const buf = []; i++
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++])
      i++
      blocks.push(<pre key={k++}><code>{buf.join('\n')}</code></pre>)
      continue
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/)
    if (h) { const T = `h${Math.min(4, h[1].length + 1)}`; blocks.push(<T key={k++}>{inline(h[2], `h${k}`)}</T>); i++; continue }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) { blocks.push(<hr key={k++} />); i++; continue }
    if (isRow(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const head = cells(l); i += 2
      const rows = []
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]))
      blocks.push(
        <div key={k++} className="table-wrap"><table className="tbl static">
          <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `th${k}${j}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `td${k}${ri}${j}`)}</td>)}</tr>)}</tbody>
        </table></div>)
      continue
    }
    if (/^\s*>/.test(l)) {
      const buf = []
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push(<blockquote key={k++}>{inline(buf.join(' '), `q${k}`)}</blockquote>)
      continue
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const items = []
      while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const x = lines[i]
        const m = x.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
        if (m) items.push({ depth: Math.floor(m[1].replace(/\t/g, '  ').length / 2), num: /\d/.test(m[2]) ? m[2] : null, text: m[3] })
        else items[items.length - 1].text += ' ' + x.trim()
        i++
      }
      blocks.push(
        <div key={k++} className="md-list">
          {items.map((it, j) => (
            <div key={j} className="md-li" style={{ paddingLeft: 18 + it.depth * 18 }}>
              <span className="md-mark" aria-hidden="true">{it.num || '•'}</span>{inline(it.text, `li${k}${j}`)}
            </div>
          ))}
        </div>)
      continue
    }
    const buf = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*```|\s*>|\s*([-*+]|\d+[.)])\s+)/.test(lines[i]) && !isRow(lines[i])) buf.push(lines[i++])
    if (!buf.length) { buf.push(lines[i++]) }
    blocks.push(<p key={k++}>{buf.map((x, j) => <Fragment key={j}>{j > 0 && <br />}{inline(x, `p${k}${j}`)}</Fragment>)}</p>)
  }
  return <div className="md">{blocks}</div>
}
