import { useEffect, useState } from 'react'
import Papa from 'papaparse'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'

// Импорт старой Google-таблицы «Очередь на добавление».
// Колонки по порядку: A партнёр, B категория, C дата, D статус, E приоритет, F ответственный, G позиция, H заметки.
const STATUS_MAP = { 'добавлен': 'done', 'не добавлен': 'not_done', 'на потом': 'postponed' }
const PRIO_MAP = { 'высокий': 'high', 'средний': 'medium', 'низкий': 'low' }

const parseDate = (s) => {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/)
  if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4].padStart(2, '0')}:${m[5]}:${m[6] || '00'}+05:00`).toISOString()
  const d = new Date(s)
  return isNaN(d) ? null : d.toISOString()
}
// Принимает файл или уже готовый текст CSV
const readCsv = (src) =>
  typeof src === 'string'
    ? Promise.resolve(Papa.parse(src.trim(), { skipEmptyLines: true }).data)
    : new Promise((resolve, reject) => Papa.parse(src, { skipEmptyLines: true, complete: (r) => resolve(r.data), error: reject }))
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')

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
    supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('legacy', true).then(({ count }) => setExisting(count || 0))
  useEffect(() => {
    countExisting()
  }, [])

  const build = async () => {
    const productType = types.find((t) => t.has_products) || types[0]
    const rows = await readCsv(queueText.trim() ? queueText : queueFile)
    const reasonsSrc = reasonsText.trim() ? reasonsText : reasonsFile
    const reasons = reasonsSrc ? (await readCsv(reasonsSrc)).slice(1) : []
    const byName = new Map(profiles.map((p) => [norm(p.full_name), p.id]))
    const tasks = []
    for (const r of rows.slice(1)) {
      const partner = String(r[0] || '').trim()
      if (!partner) continue
      const created = parseDate(r[2])
      const status = STATUS_MAP[norm(r[3])] || 'new'
      const who = String(r[5] || '').trim()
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
          legacy: true,
          legacy_assignee: who || null,
          legacy_position: Number(r[6]) || null,
        },
        userId: status === 'done' || status === 'not_done' ? byName.get(norm(who)) : null,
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
    const { error } = await supabase.from('tasks').delete().eq('legacy', true)
    setProgress(error ? 'Ошибка: ' + error.message : 'Импортированные строки удалены')
    setBusy(false)
    countExisting()
    refresh()
  }

  const names = profiles.map((p) => norm(p.full_name))
  return (
    <div className="page narrow">
      <h1>Импорт старой очереди</h1>
      <div className="card form">
        <ol className="small">
          <li>Откройте Google-таблицу «Очередь на добавление», лист «очередь на добавление».</li>
          <li>Файл → Скачать → CSV. Выберите файл ниже.</li>
          <li>По желанию так же скачайте лист «Ответы на статус 'Не добавлен'», чтобы подтянуть причины.</li>
          <li>Чтобы задачи привязались к людям, имена сотрудников в разделе «Команды и люди» должны совпадать с колонкой «Ответственный» (например, «Ulugbek Akhmedzhanov»). Иначе имя сохранится как текст.</li>
        </ol>
        <label>
          CSV листа «очередь на добавление»
          <input type="file" accept=".csv,text/csv" onChange={(e) => (setQueueFile(e.target.files[0]), setPreview(null))} />
        </label>
        <label>
          CSV листа с причинами (необязательно)
          <input type="file" accept=".csv,text/csv" onChange={(e) => (setReasonsFile(e.target.files[0]), setPreview(null))} />
        </label>
        <details>
          <summary className="small">Или вставить CSV текстом</summary>
          <label>
            Текст CSV очереди
            <textarea rows={4} value={queueText} onChange={(e) => (setQueueText(e.target.value), setPreview(null))} />
          </label>
          <label>
            Текст CSV причин (необязательно)
            <textarea rows={3} value={reasonsText} onChange={(e) => (setReasonsText(e.target.value), setPreview(null))} />
          </label>
        </details>
        <button disabled={(!queueFile && !queueText.trim()) || busy} onClick={build}>Проверить</button>

        {preview && (
          <div className="section">
            <p>
              Строк: <b>{preview.stats.total}</b>. Завершены: {preview.stats.done}, не завершены: {preview.stats.not_done},
              отложены: {preview.stats.postponed}, без статуса (останутся в очереди): {preview.stats.queue}.
              Привязано к сотрудникам: {preview.stats.matched}.
            </p>
            <p className="small">
              Ответственные в таблице:{' '}
              {preview.stats.names.map((n) => (
                <span key={n} className={`tag ${names.includes(norm(n)) ? 'blue' : ''}`}>{n}</span>
              ))}
              <br />
              <span className="muted">Синие найдены среди сотрудников.</span>
            </p>
            {existing > 0 && <p className="error-text">Уже загружено {existing} строк. Повторная загрузка создаст дубли, сначала удалите старые.</p>}
            <button className="primary" disabled={busy} onClick={run}>Загрузить {preview.stats.total} строк</button>
          </div>
        )}
        {progress && <div className={progress.startsWith('Ошибка') ? 'error' : 'ok'}>{progress}</div>}
        {existing > 0 && (
          <div className="row">
            <span className="muted small">В базе {existing} импортированных строк.</span>
            <button className="danger" disabled={busy} onClick={removeOld}>Удалить импорт</button>
          </div>
        )}
      </div>
    </div>
  )
}
