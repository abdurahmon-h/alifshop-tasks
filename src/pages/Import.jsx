import { useEffect, useState } from 'react'
import Papa from 'papaparse'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'

// Импорт старой Google-таблицы «Очередь на добавление».
// Колонки по порядку: A партнёр, B категория, C дата, D статус, E приоритет, F ответственный, G позиция, H заметки.
const STATUS_MAP = { 'добавлен': 'done', 'не добавлен': 'not_done', 'на потом': 'postponed', 'на паузе': 'postponed', 'в очереди': 'new', 'в обработке': 'in_progress' }
const PRIO_MAP = { 'высокий': 'high', 'средний': 'medium', 'низкий': 'low' }

// Даты в таблице бывают «2023-09-26 15:24:40», «12/9/2026 12:59:43» (месяц/день) и «11.03.2024»
const safe = (str) => {
  const d = new Date(str)
  return isNaN(d) || d.getFullYear() < 2020 || d.getFullYear() > 2035 ? null : d.toISOString()
}
const parseDate = (s) => {
  const v = String(s || '').trim()
  const t = (h, mi, se) => `${String(h || 0).padStart(2, '0')}:${mi || '00'}:${se || '00'}+05:00`
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return safe(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T${t(m[4], m[5], m[6])}`)
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return safe(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}T${t(m[4], m[5], m[6])}`)
  m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return safe(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${t(m[4], m[5], m[6])}`)
  return null
}
const readCsv = (src) =>
  typeof src === 'string'
    ? Promise.resolve(Papa.parse(src.trim(), { skipEmptyLines: true }).data)
    : new Promise((resolve, reject) => Papa.parse(src, { skipEmptyLines: true, complete: (r) => resolve(r.data), error: reject }))
const norm = (s) => String(s || '').replace(/[^\p{L}\p{N}\s]/gu, '').trim().toLowerCase().replace(/\s+/g, ' ')

export default function Import() {
  const { me, profiles, types, refresh } = useApp()
  const [queueFile, setQueueFile] = useState(null)
  const [reasonsFile, setReasonsFile] = useState(null)
  const [queueText, setQueueText] = useState('')
  const [reasonsText, setReasonsText] = useState('')
  const [preview, setPreview] = useState(null)
  const [progress, setProgress] = useState('')
  const [existing, setExisting] = useState(0)
  const [busy, setBusy] = useState(false)

  const countExisting = () =>
    supabase.from('tasks').select('id', { count: 'exact', head: true }).not('legacy_position', 'is', null).then(({ count }) => setExisting(count || 0))
  useEffect(() => {
    countExisting()
  }, [])

  const build = async () => {
    const productType = types.find((t) => t.has_products) || types[0]
    const rows = await readCsv(queueText.trim() ? queueText : queueFile)
    const reasonsSrc = reasonsText.trim() ? reasonsText : reasonsFile
    const reasons = reasonsSrc ? (await readCsv(reasonsSrc)).slice(1) : []
    // Сотрудник находится по полному имени или по первому слову имени («Munisa» → «Munisa Karimova»)
    const byName = new Map()
    profiles.forEach((p) => byName.set(norm(p.full_name).split(' ')[0], p.id))
    profiles.forEach((p) => byName.set(norm(p.full_name), p.id))
    let lastDate = null
    const tasks = []
    for (const r of rows.slice(1)) {
      const partner = String(r[0] || '').trim()
      if (!partner) continue
      const created = parseDate(r[2]) || lastDate
      if (created) lastDate = created
      const who = String(r[5] || '').trim()
      let status = STATUS_MAP[norm(r[3])] || 'new'
      // «В обработке» без найденного сотрудника возвращаем в очередь
      if (status === 'in_progress' && !byName.get(norm(who))) status = 'new'
      let reason = null, reason_comment = null
      if (status === 'not_done') {
        reason = 'Другое'
        const hit = reasons.find((x) => norm(x[1]) === norm(partner) && (!created || new Date(parseDate(x[0])) >= new Date(created)))
        reason_comment = hit ? String(hit[2]).trim() : 'Причина не указана в старой таблице'
      }
      tasks.push({
        row: {
          title: `${productType?.name || 'Задача'}: ${partner}`,
          type_id: productType?.id || null,
          partner,
          category: String(r[1] || '').trim() || null,
          description: String(r[7] || '').trim() || null,
          priority: PRIO_MAP[norm(r[4])] || 'medium',
          status,
          in_queue: status === 'new' || status === 'postponed',
          reason,
          reason_comment,
          created_at: created || new Date().toISOString(),
          created_by: me.id,
          legacy: status === 'done' || status === 'not_done',
          legacy_assignee: who || null,
          legacy_position: Number(r[6]) || -1, // метка «импортировано»
        },
        userId: status === 'new' || status === 'postponed' ? null : byName.get(norm(who)),
      })
    }
    const count = (s) => tasks.filter((t) => t.row.status === s).length
    setPreview({
      tasks,
      stats: { total: tasks.length, done: count('done'), not_done: count('not_done'), postponed: count('postponed'), queue: count('new'),
        matched: tasks.filter((t) => t.userId).length,
        names: [...new Set(tasks.map((t) => t.row.legacy_assignee).filter(Boolean))] },
    })
  }

  const run = async () => {
    setBusy(true)
    const { tasks } = preview
    for (let i = 0; i < tasks.length; i += 500) {
      const chunk = tasks.slice(i, i + 500)
      const { data, error } = await supabase.from('tasks').insert(chunk.map((t) => t.row)).select('id')
      if (error) {
        setProgress(`Ошибка на строках ${i + 1}–${i + chunk.length}: ${error.message}`)
        setBusy(false)
        return
      }
      const links = data.map((d, j) => chunk[j].userId && { task_id: d.id, user_id: chunk[j].userId, assigned_by: me.id }).filter(Boolean)
      if (links.length) await supabase.from('task_assignees').insert(links)
      setProgress(`Загружено ${Math.min(i + 500, tasks.length)} из ${tasks.length}`)
    }
    setProgress(`Готово: загружено ${tasks.length} строк.`)
    setPreview(null)
    setBusy(false)
    countExisting()
    refresh()
  }

  const removeOld = async () => {
    if (!confirm(`Удалить все ${existing} импортированных строк? Новые задачи не затронутся.`)) return
    setBusy(true)
    const { error } = await supabase.from('tasks').delete().not('legacy_position', 'is', null)
    setProgress(error ? 'Ошибка: ' + error.message : 'Импортированные строки удалены')
    setBusy(false)
    countExisting()
    refresh()
  }

  const names = profiles.map((p) => norm(p.full_name))
  return (
    <div className="page narrow">
      <div className="page-head"><h1>⬆️ Импорт старой очереди</h1></div>
      <div className="card stack">
        <ol className="small">
          <li>Откройте Google-таблицу «Очередь на добавление», лист «очередь на добавление».</li>
          <li>Файл → Скачать → CSV. Выберите файл ниже.</li>
          <li>По желанию так же скачайте лист «Ответы на статус 'Не добавлен'», чтобы подтянуть причины.</li>
          <li>Чтобы задачи привязались к людям, имена сотрудников в разделе «Команды и люди» должны совпадать с колонкой «Ответственный» (например, «Ulugbek Akhmedzhanov»). Иначе имя сохранится как текст.</li>
        </ol>
        <label className="field">
          CSV листа «очередь на добавление»
          <input type="file" accept=".csv,text/csv" onChange={(e) => (setQueueFile(e.target.files[0]), setPreview(null))} />
        </label>
        <label className="field">
          CSV листа с причинами (необязательно)
          <input type="file" accept=".csv,text/csv" onChange={(e) => (setReasonsFile(e.target.files[0]), setPreview(null))} />
        </label>
        <details>
          <summary className="small">Или вставить CSV текстом</summary>
          <label className="field">
            Текст CSV очереди
            <textarea rows={4} value={queueText} onChange={(e) => (setQueueText(e.target.value), setPreview(null))} />
          </label>
          <label className="field">
            Текст CSV причин (необязательно)
            <textarea rows={3} value={reasonsText} onChange={(e) => (setReasonsText(e.target.value), setPreview(null))} />
          </label>
        </details>
        <button className="btn" disabled={(!queueFile && !queueText.trim()) || busy} onClick={build}>Проверить</button>

        {preview && (
          <div className="peek-sec stack">
            <p>
              Строк: <b>{preview.stats.total}</b>. Завершены: {preview.stats.done}, не завершены: {preview.stats.not_done},
              отложены: {preview.stats.postponed}, без статуса (останутся в очереди): {preview.stats.queue}.
              Привязано к сотрудникам: {preview.stats.matched}.
            </p>
            <p className="small">
              Ответственные в таблице:{' '}
              {preview.stats.names.map((n) => (
                <span key={n} className={`pill ${names.includes(norm(n)) ? 'c-blue' : ''}`}>{n}</span>
              ))}
              <br />
              <span className="muted">Синие найдены среди сотрудников.</span>
            </p>
            {existing > 0 && <p className="error-text">Уже загружено {existing} строк. Повторная загрузка создаст дубли, сначала удалите старые.</p>}
            <button className="btn primary" disabled={busy} onClick={run}>Загрузить {preview.stats.total} строк</button>
          </div>
        )}
        {progress && <div className={progress.startsWith('Ошибка') ? 'error' : 'ok'}>{progress}</div>}
        {existing > 0 && (
          <div className="row">
            <span className="muted small">В базе {existing} импортированных строк.</span>
            <button className="btn danger" disabled={busy} onClick={removeOld}>Удалить импорт</button>
          </div>
        )}
      </div>
    </div>
  )
}
