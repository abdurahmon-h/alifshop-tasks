import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, Send, Plus, Trash2, Check, X, Activity, AlertTriangle, MessageSquareText, Megaphone, StickyNote, Save, Pencil, ChevronDown } from 'lucide-react'
import { useApp } from '../store.js'
import { supabase, callFn } from '../supabase.js'
import { usePanel, loadPanel, parseBotTime, botDate } from '../lib/botPanel.js'
import { Empty, Dialog, Select, Popover } from '../components/ui.jsx'

// Управление ботом заявок: шаблоны, карточка партнёра, рассылка, статистика, журнал, тексты и состояние бота.
// Данные бота (партнёры, переписка, тексты) приходят из бота заявок; шаблоны, заметки и журнал хранятся на сайте.

const time = (s) => parseBotTime(s)?.getTime() || 0

// ---------- Шаблоны ответов ----------
let tplCache = null
const tplSubs = new Set()
export async function loadTemplates() {
  const { data, error } = await supabase.from('bot_templates').select('id, title, body, sort').order('sort').order('id')
  if (error) throw error
  tplCache = data || []
  tplSubs.forEach((f) => f(tplCache))
  return tplCache
}
export function useTemplates() {
  const [list, setList] = useState(tplCache)
  useEffect(() => {
    tplSubs.add(setList)
    if (!tplCache) loadTemplates().catch(() => setList([]))
    return () => tplSubs.delete(setList)
  }, [])
  return list || []
}

// Кнопка «Шаблон»: меню в стиле сайта, у каждого шаблона — название и начало текста.
// Вставляет текст в поле ответа (к уже набранному — с новой строки).
export function TemplatePicker({ value, onPick, disabled }) {
  const list = useTemplates()
  if (!list.length) return null
  return (
    <Popover disabled={disabled} trigger={
      <button type="button" className="btn ghost sm bot-tpl-btn" disabled={disabled} aria-label="Вставить шаблон ответа" aria-haspopup="menu">
        <MessageSquareText size={14} /> Шаблон <ChevronDown size={13} />
      </button>
    }>
      {(close) => (
        <div className="sel-pop bot-tpl-pop" role="menu">
          {list.map((t) => (
            <button type="button" role="menuitem" key={t.id} className="pop-item bot-tpl-item"
              onClick={() => { close(); onPick(value && value.trim() ? `${value.trim()}\n\n${t.body}` : t.body) }}>
              <b>{t.title}</b><span className="bot-tpl-prev">{t.body}</span>
            </button>
          ))}
        </div>
      )}
    </Popover>
  )
}

function Templates({ canEdit }) {
  const { toast } = useApp()
  const list = useTemplates()
  const [edit, setEdit] = useState(null)
  const save = async () => {
    const title = edit.title.trim(), body = edit.body.trim()
    if (!title || !body) return
    setEdit({ ...edit, busy: true })
    const q = edit.id ? supabase.from('bot_templates').update({ title, body }).eq('id', edit.id) : supabase.from('bot_templates').insert({ title, body, sort: (list.at(-1)?.sort || 0) + 10 })
    const { error } = await q
    if (error) { toast(error.message, true); setEdit((x) => x && { ...x, busy: false }); return }
    toast('Шаблон сохранён'); setEdit(null); loadTemplates()
  }
  const remove = async (t) => {
    const { error } = await supabase.from('bot_templates').delete().eq('id', t.id)
    if (error) toast(error.message, true); else { toast(`Шаблон «${t.title}» удалён`); loadTemplates() }
  }
  return (
    <section className="card bot-set">
      <div className="bot-set-h"><h3><MessageSquareText size={16} /> Шаблоны ответов</h3>{canEdit && <button className="btn sm" onClick={() => setEdit({ title: '', body: '' })}><Plus size={14} /> Шаблон</button>}</div>
      <p className="small muted">Появляются в списке «Шаблон…» у поля ответа партнёру. Общие для всех, у кого есть доступ к разделу.</p>
      {list.length === 0 ? <p className="small muted">Шаблонов пока нет.</p> : (
        <ul className="bot-tpls">
          {list.map((t) => (
            <li key={t.id}>
              <div><b>{t.title}</b><div className="small muted bot-clip">{t.body}</div></div>
              {canEdit && <div className="row" style={{ gap: 4 }}>
                <button className="btn ghost icon sm" aria-label={`Изменить шаблон ${t.title}`} onClick={() => setEdit({ ...t })}><Pencil size={14} /></button>
                <button className="btn ghost icon sm" aria-label={`Удалить шаблон ${t.title}`} onClick={() => remove(t)}><Trash2 size={14} /></button>
              </div>}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <Dialog title={edit.id ? 'Шаблон ответа' : 'Новый шаблон'} onClose={() => !edit.busy && setEdit(null)}>
          <label className="field"><span>Название</span><input maxLength={60} value={edit.title} disabled={edit.busy} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Например: Фото без фона" autoFocus /></label>
          <label className="field"><span>Текст</span><textarea rows={5} maxLength={3500} value={edit.body} disabled={edit.busy} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost" disabled={edit.busy} onClick={() => setEdit(null)}>Отмена</button>
            <button className="btn primary" disabled={edit.busy || !edit.title.trim() || !edit.body.trim()} onClick={save}>{edit.busy ? 'Сохраняем…' : 'Сохранить'}</button>
          </div>
        </Dialog>
      )}
    </section>
  )
}

// ---------- Отправка с защитой от двойного нажатия ----------
function useOnce() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const run = async (fn) => {
    if (lock.current) return
    lock.current = true; setBusy(true)
    try { return await fn() } finally { lock.current = false; setBusy(false) }
  }
  return [busy, run]
}

// ---------- Карточка партнёра ----------
export function PartnerCard({ p, canAnswer, onClose, onChanged }) {
  const { toast } = useApp()
  const { data } = usePanel()
  const key = p.id || p.name || ''
  const [note, setNote] = useState(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [hist, setHist] = useState(null)
  const [text, setText] = useState('')
  const [busy, run] = useOnce()

  useEffect(() => {
    let live = true
    supabase.from('bot_partner_notes').select('note, updated_at, profiles:updated_by(full_name)').eq('partner_key', key).maybeSingle()
      .then(({ data: n }) => { if (live) { setNote(n || { note: '' }); setNoteDraft(n?.note || '') } })
    if (p.id) callFn('bot-panel', { op: 'partnerHistory', id: p.id }).then((r) => live && setHist(r.messages ? r : { messages: null })).catch((e) => live && setHist({ error: e.message }))
    else setHist({ messages: null })
    return () => { live = false }
  }, [key, p.id])

  const tasks = (data?.tasks || []).filter((t) => t.partner && t.partner === p.name).sort((a, b) => time(b.updatedAt || b.createdAt) - time(a.updatedAt || a.createdAt))
  // переписка: из бота, а пока он её не отдаёт — сообщения партнёра из панели
  const chat = hist?.messages || (data?.messages || []).filter((m) => m.partner && m.partner === p.name)
    .flatMap((m) => [{ at: m.createdAt, from: 'partner', text: m.text }, ...(m.botReply ? [{ at: m.createdAt, from: 'bot', text: m.botReply }] : []), ...(m.answer ? [{ at: m.answeredAt, from: 'staff', text: m.answer, by: m.by }] : [])])
  const saveNote = () => run(async () => {
    const { error } = await supabase.from('bot_partner_notes').upsert({ partner_key: key, note: noteDraft.trim(), updated_at: new Date().toISOString() })
    if (error) return toast(error.message, true)
    setNote({ note: noteDraft.trim() }); toast('Заметка сохранена')
  })
  const send = () => run(async () => {
    try {
      const r = await callFn('bot-panel', { op: 'sendToPartner', id: p.id, text: text.trim(), label: p.name || 'Без названия' })
      if (!r.done) return toast(r.message || 'Сообщение не ушло', true)
      toast('Сообщение отправлено партнёру'); setText('')
      setHist((h) => (h?.messages ? { messages: [...h.messages, { at: null, from: 'staff', text: text.trim(), by: 'вы' }] } : h))
      onChanged?.()
    } catch (e) { toast(e.message, true) }
  })
  return (
    <Dialog wide title={p.name || 'Без названия'} onClose={() => !busy && onClose()}>
      <div className="bot-detail">
        <div className="bot-facts">
          <div><span>Telegram</span><b>{p.username ? (p.username.startsWith('@') ? p.username : `@${p.username}`) : '—'}</b></div>
          <div><span>Подключён</span><b>{p.connectedAt ? botDate(p.connectedAt) : '—'}</b></div>
          <div><span>Последнее сообщение</span><b>{p.lastMessageAt ? botDate(p.lastMessageAt) : '—'}</b></div>
          <div><span>Заявок</span><b>{p.tasks ?? tasks.length}{p.openTasks ? ` · открыто ${p.openTasks}` : ''}</b></div>
          {p.contact && <div><span>Контакт</span><b>{p.contact}</b></div>}
          {p.status === 'blocked' && <div><span>Статус</span><b>заблокирован</b></div>}
        </div>

        <section>
          <h4><StickyNote size={13} /> Заметка о партнёре</h4>
          {note === null ? <p className="small muted">Загружаем…</p> : canAnswer ? (
            <div className="bot-note-edit">
              <textarea rows={2} maxLength={2000} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} aria-label="Заметка о партнёре" placeholder="Например: присылает фото без фона, контакт — Фарход" />
              <button className="btn sm" disabled={busy || noteDraft.trim() === (note.note || '')} onClick={saveNote}><Save size={14} /> Сохранить</button>
            </div>
          ) : <p className="bot-text">{note.note || <span className="muted">Заметки нет</span>}</p>}
          <p className="small muted">Видят только сотрудники, партнёру не уходит.</p>
        </section>

        {canAnswer && p.id && p.status !== 'blocked' && (
          <section>
            <h4><Send size={13} /> Написать партнёру</h4>
            <form className="bot-reply" onSubmit={(e) => (e.preventDefault(), text.trim() && send())}>
              <textarea rows={3} maxLength={3500} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} aria-label="Сообщение партнёру" placeholder="Сообщение уйдёт партнёру в Telegram от имени бота" />
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn primary" disabled={busy || !text.trim()}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить партнёру'}</button>
                <TemplatePicker value={text} onPick={setText} disabled={busy} />
              </div>
            </form>
          </section>
        )}

        <section>
          <h4>Переписка{hist?.messages ? '' : ' (последние сообщения из раздела)'}</h4>
          {hist === null ? <p className="small muted"><RefreshCw size={13} className="spin-ic" /> Загружаем…</p> : chat.length === 0 ? <p className="small muted">Сообщений нет.</p> : (
            <div className="bot-chat">
              {chat.slice(-60).map((m, i) => (
                <div key={i} className={`bot-msg ${m.from}`}>
                  <div className="bot-text">{m.text}</div>
                  <div className="small muted">{m.from === 'partner' ? 'партнёр' : m.from === 'bot' ? 'бот' : m.by || 'сотрудник'}{m.at ? ` · ${botDate(m.at)}` : ''}</div>
                </div>
              ))}
            </div>
          )}
          {hist?.error && <p className="small bot-agent-err">{hist.error}</p>}
        </section>

        {tasks.length > 0 && (
          <section>
            <h4>Заявки</h4>
            <ul className="bot-log">{tasks.slice(0, 30).map((t) => <li key={t.no}><b>№ {t.no}</b> · {t.type} · <span className="small">{t.status}</span> · <span className="small muted">{botDate(t.updatedAt || t.createdAt)}</span><div className="small muted bot-clip">{t.description}</div></li>)}</ul>
          </section>
        )}
      </div>
    </Dialog>
  )
}

// ---------- Рассылка ----------
export function Broadcast({ partners, onClose }) {
  const { toast } = useApp()
  const [text, setText] = useState('')
  const [step, setStep] = useState('write')
  const [busy, run] = useOnce()
  const send = () => run(async () => {
    try {
      const r = await callFn('bot-panel', { op: 'broadcast', ids: partners.map((p) => p.id), text: text.trim() })
      if (!r.done) return toast(r.message || 'Рассылка не ушла', true)
      toast(`Рассылка ушла: ${r.sent ?? partners.length}${r.failed ? `, не доставлено ${r.failed}` : ''}`)
      onClose(true)
    } catch (e) { toast(e.message, true) }
  })
  return (
    <Dialog wide title={`Рассылка: ${partners.length} ${plural(partners.length, 'партнёру', 'партнёрам', 'партнёрам')}`} onClose={() => !busy && onClose(false)}>
      {step === 'write' ? (
        <>
          <label className="field"><span>Сообщение</span>
            <textarea rows={5} maxLength={3500} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder="Например: в праздничные дни, 31 декабря – 2 января, отвечаем дольше обычного" />
          </label>
          <div className="row wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
            <TemplatePicker value={text} onPick={setText} />
            <div className="row" style={{ gap: 8 }}>
              <button className="btn ghost" onClick={() => onClose(false)}>Отмена</button>
              <button className="btn primary" disabled={!text.trim()} onClick={() => setStep('check')}>Дальше: проверить</button>
            </div>
          </div>
        </>
      ) : (
        <>
          <p className="small muted">Так сообщение увидит каждый партнёр в Telegram:</p>
          <div className="bot-preview bot-text">{text.trim()}</div>
          <p className="small"><b>Получатели:</b> {partners.map((p) => p.name || 'Без названия').join(', ')}</p>
          <p className="small muted">Отозвать рассылку нельзя.</p>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn ghost" disabled={busy} onClick={() => setStep('write')}>Изменить текст</button>
            <button className="btn primary" disabled={busy} onClick={send}><Megaphone size={15} /> {busy ? 'Отправляем…' : `Отправить ${partners.length}`}</button>
          </div>
        </>
      )}
    </Dialog>
  )
}
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many)

// ---------- Статистика ----------
const PERIODS = [['1', 'Сегодня'], ['7', '7 дней'], ['30', '30 дней']]
const fmtMin = (m) => (m == null ? '—' : m < 60 ? `${Math.round(m)} мин` : m < 1440 ? `${Math.floor(m / 60)} ч ${Math.round(m % 60)} мин` : `${Math.floor(m / 1440)} дн ${Math.round((m % 1440) / 60)} ч`)
export function Stats({ data }) {
  const [period, setPeriod] = useState('7')
  const s = useMemo(() => {
    const now = Date.now()
    const since = period === '1' ? (() => { const d = new Date(now + 5 * 3600e3); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 5 * 3600e3 })() : now - Number(period) * 86400e3
    const inP = (x) => time(x) >= since
    const msgs = data.messages.filter((m) => inP(m.createdAt))
    const qs = data.questions.filter((q) => inP(q.createdAt))
    const tasks = data.tasks.filter((t) => inP(t.createdAt))
    const answered = [...msgs.filter((m) => m.status === 'answered' && m.answeredAt), ...qs.filter((q) => q.answeredAt && q.by)]
    const waits = answered.map((x) => (time(x.answeredAt) - time(x.createdAt)) / 60000).filter((v) => v >= 0)
    const people = new Map()
    for (const x of [...msgs, ...qs]) if (x.by && x.answeredAt) { const p = people.get(x.by) || { n: 0, wait: [] }; p.n++; p.wait.push((time(x.answeredAt) - time(x.createdAt)) / 60000); people.set(x.by, p) }
    const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] }
    return {
      msgs: msgs.length, qs: qs.length, tasks: tasks.length,
      byBot: msgs.filter((m) => m.botReply).length,
      byStaff: answered.length,
      closed: msgs.filter((m) => m.status === 'closed').length,
      toTask: msgs.filter((m) => m.status === 'task').length,
      waitMedian: median(waits),
      open: data.questions.filter((q) => q.status === 'open').length + data.messages.filter((m) => m.status === 'new').length,
      people: [...people.entries()].map(([name, p]) => ({ name, n: p.n, wait: median(p.wait) })).sort((a, b) => b.n - a.n),
      done: data.tasks.filter((t) => t.status === 'Готово' && inP(t.updatedAt)).length,
    }
  }, [data, period])
  const Tile = ({ label, value, sub }) => <div className="kpi"><span className="kpi-label">{label}</span><span className="kpi-num">{value}</span>{sub && <span className="kpi-sub">{sub}</span>}</div>
  return (
    <>
      <div className="bot-chips" role="group" aria-label="Период">
        {PERIODS.map(([v, l]) => <button key={v} className={period === v ? 'on' : ''} aria-pressed={period === v} onClick={() => setPeriod(v)}>{l}</button>)}
      </div>
      <div className="kpis bot-kpis">
        <Tile label="Сообщений от партнёров" value={s.msgs} sub={`бот ответил сам: ${s.byBot}`} />
        <Tile label="Вопросов обработки" value={s.qs} />
        <Tile label="Новых заявок" value={s.tasks} sub={`готово за период: ${s.done}`} />
        <Tile label="Ответили сотрудники" value={s.byStaff} sub={`закрыто без ответа: ${s.closed} · стало заявкой: ${s.toTask}`} />
        <Tile label="Время ответа сотрудника" value={fmtMin(s.waitMedian)} sub="медиана: от сообщения до ответа" />
        <Tile label="Ждут ответа сейчас" value={s.open} />
      </div>
      <section className="card bot-set">
        <h3>Кто отвечал</h3>
        {s.people.length === 0 ? <p className="small muted">За этот период сотрудники не отвечали.</p> : (
          <div className="table-wrap"><table className="tbl static">
            <thead><tr><th>Сотрудник</th><th className="c">Ответов</th><th>Время ответа (медиана)</th></tr></thead>
            <tbody>{s.people.map((p) => <tr key={p.name}><td>{p.name}</td><td className="c num">{p.n}</td><td className="num">{fmtMin(p.wait)}</td></tr>)}</tbody>
          </table></div>
        )}
        <p className="small muted">Считается по данным, которые бот заявок отдаёт сайту: обычно это последние недели.</p>
      </section>
    </>
  )
}

// ---------- Журнал действий ----------
const OP_LABEL = {
  answerQuestion: 'ответил на вопрос', answerPartner: 'ответил партнёру', closeMessage: 'закрыл сообщение без ответа', messageToTask: 'сделал заявку из сообщения',
  takeTask: 'взял заявку', closeTask: 'закрыл заявку', setTaskStatus: 'сменил статус заявки', renamePartner: 'переименовал партнёра',
  disconnectPartner: 'отключил партнёра', sendToPartner: 'написал партнёру', broadcast: 'сделал рассылку', setText: 'изменил текст бота',
}
const MODE = { disconnect: 'отключил партнёра', block: 'заблокировал партнёра', unblock: 'разблокировал партнёра' }
export function Journal() {
  const [st, setSt] = useState({ list: null, error: null })
  const [who, setWho] = useState('')
  const [op, setOp] = useState('')
  const load = () => supabase.from('bot_log').select('id, at, op, target, details, profiles:user_id(full_name)').order('at', { ascending: false }).limit(300)
    .then(({ data, error }) => setSt({ list: data || [], error: error?.message || null }))
  useEffect(() => { load() }, [])
  if (!st.list) return <div className="bot-loading"><RefreshCw size={16} className="spin-ic" /> Загружаем журнал…</div>
  const people = [...new Set(st.list.map((x) => x.profiles?.full_name).filter(Boolean))]
  const list = st.list.filter((x) => (!who || x.profiles?.full_name === who) && (!op || x.op === op))
  return (
    <>
      <div className="toolbar">
        <Select label="Сотрудник:" value={who} onChange={setWho} options={[{ value: '', label: 'все' }, ...people.map((p) => ({ value: p, label: p }))]} />
        <Select label="Действие:" value={op} onChange={setOp} options={[{ value: '', label: 'все' }, ...Object.entries(OP_LABEL).map(([v, l]) => ({ value: v, label: l }))]} />
        <span className="grow" />
        <button className="btn sm" onClick={load}><RefreshCw size={14} /> Обновить</button>
      </div>
      {st.error && <div className="bot-warn">{st.error}</div>}
      {list.length === 0 ? <Empty title="Действий пока нет">Здесь появится, кто из сотрудников что ответил, закрыл, переименовал или заблокировал.</Empty> : (
        <div className="card bot-hist">
          {list.map((x) => {
            const d = x.details || {}
            const what = x.op === 'disconnectPartner' ? MODE[d.mode] || OP_LABEL[x.op] : OP_LABEL[x.op] || x.op
            const extra = d.name ? `→ «${d.name}»` : d.status ? `→ ${d.status}` : d.sent != null ? `доставлено ${d.sent}${d.failed ? `, не доставлено ${d.failed}` : ''}` : ''
            return (
              <div key={x.id} className="bot-hist-row">
                <div className="bot-meta"><span><b>{x.profiles?.full_name || 'Сотрудник'}</b> {what}{d.label ? ` «${d.label}»` : x.target ? ` · ${/Task/.test(x.op) ? '№ ' : ''}${x.target}` : ''} {extra}</span>
                  <time className="small muted">{new Date(x.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></div>
                {(d.text || d.comment) && <div className="small muted bot-clip">{d.text || d.comment}</div>}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

// ---------- Настройки: состояние бота, тексты бота, шаблоны ----------
export function Settings({ canAnswer }) {
  const { at, error } = usePanel()
  const [health, setHealth] = useState(null)
  const checkHealth = () => { setHealth({ busy: true }); callFn('bot-panel', { op: 'health' }).then(setHealth).catch((e) => setHealth({ reachable: false, error: e.message })) }
  useEffect(checkHealth, [])
  return (
    <div className="bot-settings">
      <section className="card bot-set">
        <div className="bot-set-h"><h3><Activity size={16} /> Состояние бота</h3><button className="btn sm" disabled={health?.busy} onClick={checkHealth}><RefreshCw size={14} className={health?.busy ? 'spin-ic' : ''} /> Проверить</button></div>
        {!health || health.busy ? <p className="small muted">Проверяем связь…</p> : (
          <ul className="bot-health">
            <li className={health.reachable ? 'ok' : 'bad'}>{health.reachable ? <Check size={14} /> : <X size={14} />} {health.reachable ? `Бот заявок отвечает (${(health.ms / 1000).toFixed(1)} с)` : health.error || 'Бот заявок не отвечает'}</li>
            {health.reachable && health.unsupported && <li className="muted">Подробное состояние бот пока не отдаёт.</li>}
            {health.lastCheckAt && <li>Последняя проверка сообщений: <b>{botDate(health.lastCheckAt)}</b></li>}
            {health.lastMessageAt && <li>Последнее сообщение от партнёра: <b>{botDate(health.lastMessageAt)}</b></li>}
            {health.queue != null && <li>В очереди обработки: <b>{health.queue}</b></li>}
            {health.version && <li className="muted">Версия бота: {health.version}</li>}
            <li>Сайт обновил данные: <b>{at ? new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—'}</b>{error ? <span className="bot-agent-err"> · ошибка: {error}</span> : ''}</li>
            {(health.errors || []).length > 0 && <li className="bad"><AlertTriangle size={14} /> Ошибки бота:
              <ul className="bot-log">{health.errors.map((e, i) => <li key={i}><span className="small muted">{botDate(e.at)}</span> {e.text}</li>)}</ul></li>}
          </ul>
        )}
      </section>
      <BotTexts canEdit={canAnswer} />
      <Templates canEdit={canAnswer} />
    </div>
  )
}

function BotTexts({ canEdit }) {
  const { toast } = useApp()
  const [st, setSt] = useState(null)
  const [draft, setDraft] = useState({})
  const [busy, run] = useOnce()
  const load = () => callFn('bot-panel', { op: 'texts' }).then((r) => { setSt(r); setDraft({}) }).catch((e) => setSt({ error: e.message }))
  useEffect(() => { load() }, [])
  const save = (t) => run(async () => {
    try {
      const r = await callFn('bot-panel', { op: 'setText', textKey: t.key, text: draft[t.key].trim(), label: t.title || t.key })
      if (!r.done) return toast(r.message || 'Не сохранилось', true)
      toast(`Текст «${t.title || t.key}» сохранён в боте`); load()
    } catch (e) { toast(e.message, true) }
  })
  return (
    <section className="card bot-set">
      <h3><MessageSquareText size={16} /> Тексты бота</h3>
      <p className="small muted">Что бот пишет партнёрам: приветствие, часы работы, сообщение о закрытии заявки. Изменения сразу начинают действовать в боте.</p>
      {!st ? <p className="small muted">Загружаем…</p> : st.error ? <p className="small bot-agent-err">{st.error}</p> : st.unsupported ? <p className="small muted">Бот заявок пока не отдаёт свои тексты сайту.</p> : (
        <div className="bot-texts">
          {st.texts.map((t) => {
            const v = draft[t.key] ?? t.text
            return (
              <label key={t.key} className="field">
                <span>{t.title || t.key}{t.hint && <span className="small muted"> · {t.hint}</span>}</span>
                <textarea rows={3} maxLength={3500} value={v} disabled={!canEdit || busy} onChange={(e) => setDraft({ ...draft, [t.key]: e.target.value })} />
                {canEdit && draft[t.key] !== undefined && draft[t.key].trim() !== t.text && draft[t.key].trim() && (
                  <div className="row" style={{ gap: 8 }}>
                    <button type="button" className="btn sm primary" disabled={busy} onClick={() => save(t)}><Save size={14} /> Сохранить</button>
                    <button type="button" className="btn sm ghost" disabled={busy} onClick={() => setDraft(({ [t.key]: _, ...rest }) => rest)}>Отменить</button>
                  </div>
                )}
              </label>
            )
          })}
        </div>
      )}
    </section>
  )
}
