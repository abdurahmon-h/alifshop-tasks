// Построчное сравнение двух текстов (LCS). Возвращает куски изменений с 2 строками контекста.
export function lineDiff(a, b, ctx = 2) {
  const A = a.split('\n'), B = b.split('\n')
  // общие начало и конец отрезаем, чтобы таблица LCS была маленькой
  let s = 0
  while (s < A.length && s < B.length && A[s] === B[s]) s++
  let ea = A.length, eb = B.length
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb-- }
  const a2 = A.slice(s, ea), b2 = B.slice(s, eb)
  const n = a2.length, m = b2.length
  let ops = []
  if (n * m > 4e6) {
    // слишком большой кусок: показываем как замену целиком
    ops = [...a2.map((x) => ({ t: '-', s: x })), ...b2.map((x) => ({ t: '+', s: x }))]
  } else {
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a2[i] === b2[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    let i = 0, j = 0
    while (i < n || j < m) {
      if (i < n && j < m && a2[i] === b2[j]) { ops.push({ t: ' ', s: a2[i] }); i++; j++ }
      else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) { ops.push({ t: '-', s: a2[i] }); i++ }
      else { ops.push({ t: '+', s: b2[j] }); j++ }
    }
  }
  const all = [...A.slice(0, s).map((x) => ({ t: ' ', s: x })), ...ops, ...A.slice(ea).map((x) => ({ t: ' ', s: x }))]
  // номер строки в новом тексте для каждого элемента
  let ln = 1
  all.forEach((o) => { o.n = ln; if (o.t !== '-') ln++ })
  const hunks = []
  let cur = null, last = -1e9
  all.forEach((o, k) => {
    if (o.t === ' ') return
    const from = Math.max(0, k - ctx)
    if (cur && from <= last + ctx + 1) { for (let q = last + 1; q <= k; q++) cur.lines.push(all[q]) }
    else { cur = { at: all[from].n, lines: all.slice(from, k + 1) }; hunks.push(cur) }
    last = k
  })
  // хвост контекста у каждого куска
  hunks.forEach((h) => {
    const endIdx = all.indexOf(h.lines[h.lines.length - 1])
    for (let q = endIdx + 1; q <= Math.min(all.length - 1, endIdx + ctx); q++) { if (all[q].t !== ' ') break; h.lines.push(all[q]) }
  })
  return hunks
}
