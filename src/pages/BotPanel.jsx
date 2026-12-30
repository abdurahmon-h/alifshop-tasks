import { useAgentCount } from '../lib/agentCount.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, MessageCircleQuestion, MessagesSquare, FolderOpen, Check, X, Play, FilePlus2, Send, Bot, Sparkles, Users, Pencil, ExternalLink, UserX, Megaphone, LayoutGrid } from 'lucide-react'
import { useApp } from '../store.js'
import { callFn } from '../supabase.js'
import { usePanel, loadPanel, act, waitingFor, parseBotTime, botDate } from '../lib/botPanel.js'
import { Empty, Dialog, SearchBox } from '../components/ui.jsx'
import { TemplatePicker, PartnerCard, Broadcast, Stats, Journal, Settings } from './BotManage.jsx'
import AgentTab from './AgentTab.jsx'

const ACTIVE = ['Новая', 'В работе', 'Черновик']
const STATUS_CLS = { 'Новая': 'c-blue', 'В работе': 'c-amber', 'Черновик': 'c-gray', 'Готово': 'c-green', 'Закрыта': 'c-gray' }

// ---------- Прогресс заявок ----------
const STAGES = ['Новая', 'В работе', 'Готово']
// этап 1–3; Черновик стоит на втором этапе (ждёт партнёра), Закрыта — без продолжения
function stageOf(st) { return st === 'Новая' ? 1 : st === 'В работе' || st === 'Черновик' ? 2 : st === 'Готово' || st === 'Закрыта' ? 3 : 0 }
function TaskStage({ status, compact }) {
  const n = stageOf(status)
  const tone = status === 'Закрыта' ? 'off' : status === 'Черновик' ? 'wait' : status === 'Готово' ? 'done' : 'on'
  const label = status === 'Закрыта' ? 'закрыта без результата' : status === 'Черновик' ? 'ждёт партнёра' : `этап ${n} из 3`
  return (
    <div className={`bot-stage ${tone}${compact ? ' compact' : ''}`} role="img" aria-label={`Ход заявки: ${status || 'нет статуса'}, ${label}`}>
      <div className="bot-stage-bar">{STAGES.map((x, i) => <i key={x} className={i < n ? 'on' : ''} />)}</div>
      {!compact && <div className="bot-stage-lbl">{STAGES.map((x, i) => <span key={x} className={i + 1 === n ? 'cur' : ''}>{i === 2 && status === 'Закрыта' ? 'Закрыта' : i === 1 && status === 'Черновик' ? 'Черновик' : x}</span>)}</div>}
    </div>
  )
}
function ItemsProgress({ items }) {
  const done = items.filter((x) => /добав|готов|заведен/i.test(x.status || '')).length
  const pct = Math.round((done / items.length) * 100)
  return (
    <div className="bot-items-prog">
      <div className="bot-prog" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label="Добавлено товаров"><i style={{ width: `${pct}%` }} /></div>
      <span className="small muted">добавлено {done} из {items.length}</span>
    </div>
  )
}
// сводка над списком: сколько заявок на каждом этапе
function TasksSummary({ tasks }) {
  const c = { 'Новая': 0, 'В работе': 0, 'Черновик': 0 }
  tasks.forEach((t) => { if (t.status in c) c[t.status]++ })
  const all = c['Новая'] + c['В работе'] + c['Черновик']
  const weekAgo = Date.now() - 7 * 864e5
  const done = tasks.filter((t) => t.status === 'Готово' && time(t.updatedAt) >= weekAgo).length
  if (!all && !done) return null
  const seg = [['Новая', 'new'], ['В работе', 'work'], ['Черновик', 'wait']]
  return (
    <div className="card bot-sum">
      <div className="bot-sum-h"><b>Открытых заявок: {all}</b><span className="small muted">готово за 7 дней: {done}</span></div>
      {all > 0 && <div className="bot-sum-bar" role="img" aria-label={seg.map(([k]) => `${k}: ${c[k]}`).join(', ')}>
        {seg.map(([k, cls]) => c[k] > 0 && <i key={k} className={cls} style={{ flexGrow: c[k] }} title={`${k}: ${c[k]}`} />)}
      </div>}
      <div className="bot-sum-leg">{seg.map(([k, cls]) => <span key={k}><i className={cls} />{k} <b>{c[k]}</b></span>)}</div>
    </div>
  )
}
const time = (s) => parseBotTime(s)?.getTime() || 0
// набранные ответы переживают обновление списка и переход между вкладками
const drafts = new Map()

// Раздел «Бот заявок»: решения по заявкам, сообщения партнёров, заявки из бота
export default function BotPanel() {
  const { botLevel, me } = useApp()
  const agentN = useAgentCount(me?.id, true, botLevel === 'answer' || me?.role === 'manager')
  const { data, loading, error, notConnected, at } = usePanel()
  // при открытии раздела всегда перечитываем; дальше обновляет общий таймер (раз в 3 минуты и при возврате на вкладку)
  useEffect(() => { loadPanel() }, [])
  // колокольчик «Агент» открывает сразу нужную вкладку
  const [tab, setTab] = useState(() => { const t = sessionStorage.getItem('botTab'); sessionStorage.removeItem('botTab'); return t || (new URLSearchParams(window.location.search).get('agent') ? 'a' : 'q') })
  useEffect(() => { const f = () => { const t = sessionStorage.getItem('botTab'); if (t) { sessionStorage.removeItem('botTab'); setTab(t) } }; window.addEventListener('bot-tab', f); return () => window.removeEventListener('bot-tab', f) }, [])
  const canAnswer = botLevel === 'answer'

  const open = useMemo(() => {
    if (!data) return []
    return [
      ...data.questions.filter((q) => q.status === 'open').map((q) => ({ kind: 'q', key: `q:${q.id}`, at: time(q.createdAt), q })),
      ...data.messages.filter((m) => m.status === 'new').map((m) => ({ kind: 'm', key: `m:${m.row}:${m.messageId}`, at: time(m.createdAt), m })),
    ].sort((a, b) => a.at - b.at)
  }, [data])
  const activeTasks = data ? data.tasks.filter((t) => ACTIVE.includes(t.status)).length : 0

  return (
    <div className="page bot-page">
      <div className="page-head">
        <h1>Бот заявок</h1>
        <div className="row" style={{ gap: 8 }}>
          {at > 0 && <span className="small faint hide-mobile">обновлено в {new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span>}
          <button className="btn" onClick={() => loadPanel()} disabled={loading} aria-label="Обновить">
            <RefreshCw size={15} className={loading ? 'spin-ic' : ''} /> <span className="hide-mobile">{loading ? 'Обновляем…' : 'Обновить'}</span>
          </button>
        </div>
      </div>
      <p className="page-sub">Вопросы по заявкам и сообщения партнёров из @alifshop_content_bot. {canAnswer ? 'Ответ отсюда сразу уходит в обработку или партнёру.' : 'У вас доступ на просмотр.'}</p>

      <div className="views">
        <button className={tab === 'q' ? 'on' : ''} onClick={() => setTab('q')}>Вопросы {data && <span className="count">{open.length}</span>}</button>
        <button className={tab === 't' ? 'on' : ''} onClick={() => setTab('t')}>Заявки {data && <span className="count">{activeTasks}</span>}</button>
        <button className={tab === 'h' ? 'on' : ''} onClick={() => setTab('h')}>История</button>
        <button className={tab === 'p' ? 'on' : ''} onClick={() => setTab('p')}>Партнёры</button>
        <button className={tab === 's' ? 'on' : ''} onClick={() => setTab('s')}>Статистика</button>
        <button className={tab === 'j' ? 'on' : ''} onClick={() => setTab('j')}>Журнал</button>
        <button className={tab === 'c' ? 'on' : ''} onClick={() => setTab('c')}>Настройки</button>
        <button className={tab === 'a' ? 'on' : ''} onClick={() => setTab('a')}>Агент {agentN.total > 0 && <span className="count hot">{agentN.total}</span>}</button>
      </div>

      {tab === 'a' ? <AgentTab /> : notConnected ? (
        <Empty title="Раздел ещё не подключён к боту заявок">Когда ключ бота заявок появится в настройках сайта, здесь появятся вопросы и заявки.</Empty>
      ) : !data ? (
        error ? (
          <Empty title="Нет связи с ботом заявок">
            {error}
            <div style={{ marginTop: 12 }}><button className="btn" onClick={() => loadPanel()}><RefreshCw size={15} /> Попробовать ещё раз</button></div>
          </Empty>
        ) : (
          <div className="bot-loading"><RefreshCw size={16} className="spin-ic" /> Загружаем данные из бота заявок…</div>
        )
      ) : (
        <>
          {error && <div className="bot-warn" role="status">Не удалось обновить: {error} Показаны данные на {new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}.</div>}
          {tab === 'q' && <Questions items={open} canAnswer={canAnswer} />}
          {tab === 't' && <Tasks tasks={data.tasks} data={data} canAnswer={canAnswer} />}
          {tab === 'h' && <History data={data} />}
          {tab === 'p' && <Partners canAnswer={canAnswer} />}
          {tab === 's' && <Stats data={data} />}
          {tab === 'j' && <Journal />}
          {tab === 'c' && <Settings canAnswer={canAnswer} />}
        </>
      )}
    </div>
  )
}

function Questions({ items, canAnswer }) {
  const [filter, setFilter] = useState('all')
  const shown = items.filter((x) => filter === 'all' || x.kind === filter)
  return (
    <>
      <div className="bot-chips" role="group" aria-label="Какие вопросы показать">
        {[['all', 'Все'], ['q', 'По заявкам'], ['m', 'От партнёров']].map(([id, label]) => (
          <button key={id} className={filter === id ? 'on' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label} <span className="count">{id === 'all' ? items.length : items.filter((x) => x.kind === id).length}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Empty title="Всё разобрано">Новый вопрос придёт в Telegram и появится здесь.</Empty>
      ) : (
        <div className="bot-list">
          {shown.map((x) => (x.kind === 'q' ? <QuestionCard key={x.key} id={x.key} q={x.q} canAnswer={canAnswer} /> : <MessageCard key={x.key} id={x.key} m={x.m} canAnswer={canAnswer} />))}
        </div>
      )}
    </>
  )
}

// Общая логика отправки: кнопки заблокированы на время запроса, текст не теряется при ошибке
function useSend(id) {
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [text, setTextState] = useState(drafts.get(id) || '')
  const setText = (v) => (drafts.set(id, v), setTextState(v))
  const send = async (op, fields, okText) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const r = await act(op, fields)
      if (r.done) {
        drafts.delete(id)
        toast(okText)
        return true
      }
      toast(r.message || 'Не получилось. Список обновлён.', true)
    } catch (e) {
      toast(e.message, true)
    } finally {
      lock.current = false
      setBusy(false)
    }
    return false
  }
  return { busy, text, setText, send }
}

function QuestionCard({ id, q, canAnswer }) {
  const { busy, text, setText, send } = useSend(id)
  const [sent, setSent] = useState(false)
  const options = Array.isArray(q.options) ? q.options : []
  const go = async (fields) => { if (await send('answerQuestion', { id: q.id, ...fields }, 'Ответ передан в обработку заявки')) setSent(true) }
  if (sent) return null
  return (
    <section className="card bot-card" aria-busy={busy}>
      <div className="bot-meta">
        <span className="bot-kind"><MessageCircleQuestion size={14} /> {q.taskNo ? `Заявка № ${q.taskNo}` : 'Вопрос по заявке'}{q.partner ? ` · ${q.partner}` : ''}</span>
        <span className="bot-when"><time title={q.createdAt}>{botDate(q.createdAt)}</time> · ждёт {waitingFor(q.createdAt)}</span>
      </div>
      <h3 className="bot-title">{q.title}</h3>
      {q.note && <p className="bot-note">{q.note}</p>}
      <AskAgent id={id} ctx={{ questionId: q.id, ...(q.taskNo ? { taskNo: q.taskNo } : {}) }} />
      {options.length > 0 && (
        <div className="bot-opts">
          {options.map((o, i) => (
            <button key={i} type="button" className={`bot-opt${i === q.rec ? ' rec' : ''}`} disabled={!canAnswer || busy} onClick={() => go({ option: i })}>
              <span className="bot-opt-l">{o.label}{i === q.rec && <span className="pill c-yellow">советуем</span>}</span>
              {o.sub && <span className="bot-opt-s">{o.sub}</span>}
            </button>
          ))}
        </div>
      )}
      {canAnswer && (
        <form className="bot-reply" onSubmit={(e) => (e.preventDefault(), text.trim() && go({ text: text.trim() }))}>
          <label>
            <span>{options.length ? 'Или ответьте своими словами' : 'Ваш ответ'}</span>
            <textarea rows={2} maxLength={3500} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Например: создай, но укажи в описании, что б/у" />
          </label>
          <div className="row wrap">
            <button className="btn primary" disabled={busy || !text.trim()}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить ответ'}</button>
            <TemplatePicker value={text} onPick={setText} disabled={busy} />
          </div>
        </form>
      )}
    </section>
  )
}

function MessageCard({ id, m, canAnswer }) {
  const { busy, text, setText, send } = useSend(id)
  const [sent, setSent] = useState(false)
  const base = { row: m.row, messageId: m.messageId }
  const go = async (op, fields, ok) => { if (await send(op, { ...base, ...fields }, ok)) setSent(true) }
  if (sent) return null
  return (
    <section className="card bot-card" aria-busy={busy}>
      <div className="bot-meta">
        <span className="bot-kind"><MessagesSquare size={14} /> Сообщение партнёра{m.offTopic ? <span className="pill c-gray" style={{ marginLeft: 6 }}>не по работе</span> : null}{m.partner ? ` · ${m.partner}` : ''}{m.author ? ` · ${m.author}` : ''}</span>
        <span className="bot-when"><time title={m.createdAt}>{botDate(m.createdAt)}</time> · ждёт {waitingFor(m.createdAt)}</span>
      </div>
      <p className="bot-text">{m.text}</p>
      {m.botReply && (
        <div className="bot-said"><Bot size={14} /> <span><b>Бот ответил:</b> {m.botReply}</span></div>
      )}
      <Suggest id={id} m={m} onUse={canAnswer ? (a) => setText(a) : null} />
      <AskAgent id={id} ctx={{ row: m.row, messageId: m.messageId }} onUse={canAnswer ? (a) => setText(a) : null} />
      {canAnswer && (
        <form className="bot-reply" onSubmit={(e) => (e.preventDefault(), text.trim() && go('answerPartner', { text: text.trim() }, 'Ответ отправлен партнёру'))}>
          <label>
            <span>Ответ партнёру</span>
            <textarea rows={3} maxLength={3500} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Текст уйдёт партнёру в Telegram от имени бота" />
          </label>
          <div className="row wrap">
            <button className="btn primary" disabled={busy || !text.trim()}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить партнёру'}</button>
            <TemplatePicker value={text} onPick={setText} disabled={busy} />
            <button type="button" className="btn" disabled={busy} onClick={() => go('messageToTask', {}, 'Сообщение стало заявкой «Создать карточки»')}><FilePlus2 size={15} /> Сделать заявкой</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => go('closeMessage', {}, 'Сообщение закрыто, партнёру ничего не ушло')}><X size={15} /> Закрыть без ответа</button>
          </div>
        </form>
      )}
    </section>
  )
}

// листы раздела «Заявки»: общий и по каждому статусу
const SHEETS = [['', 'Все'], ['Новая', 'Новые'], ['В работе', 'В работе'], ['Черновик', 'Черновики'], ['Готово', 'Готовые'], ['Закрыта', 'Закрытые']]

function Tasks({ tasks, data, canAnswer }) {
  const [openNo, setOpenNo] = useState(null)
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [ask, setAsk] = useState(null)
  const [busy, setBusy] = useState(null)
  // незнакомый статус из бота тоже получает свой лист
  const extra = [...new Set(tasks.map((t) => t.status))].filter((s) => s && !SHEETS.some(([k]) => k === s))
  const sheets = [...SHEETS, ...extra.map((s) => [s, s])]
  const found = tasks.filter((t) => !q.trim() || `${t.no} ${t.partner}`.toLowerCase().includes(q.trim().toLowerCase()))
  const list = found
    .filter((t) => !status || t.status === status)
    .sort((a, b) => (ACTIVE.includes(b.status) - ACTIVE.includes(a.status)) || time(b.updatedAt) - time(a.updatedAt))
  const run = async (op, t, ok) => {
    if (busy) return
    setBusy(t.no)
    try {
      const r = await act(op, { no: t.no })
      toast(r.done ? ok : r.message || 'Не получилось. Список обновлён.', !r.done)
    } catch (e) {
      toast(e.message, true)
    }
    setBusy(null)
  }
  return (
    <>
      <div className="toolbar">
        <div className="views bot-sheets" role="group" aria-label="Заявки по статусам">
          {sheets.map(([k, label]) => (
            <button key={k} className={status === k ? 'on' : ''} aria-pressed={status === k} onClick={() => setStatus(k)}>
              {label} <span className="count">{k ? found.filter((t) => t.status === k).length : found.length}</span>
            </button>
          ))}
        </div>
        <SearchBox value={q} onChange={setQ} placeholder="Номер или партнёр" />
      </div>
      {!status && <TasksSummary tasks={tasks} />}
      {list.length === 0 ? (
        <Empty title={q.trim() ? 'Ничего не нашлось' : status ? 'На этом листе заявок нет' : 'Заявок пока нет'} />
      ) : (
        <div className="table-wrap">
          <table className="tbl static bot-tbl">
            <thead>
              <tr>
                <th>№</th><th>Партнёр</th><th>Тип</th><th>Описание</th><th className="c">Материалов</th><th>Статус</th><th>Обновлена</th><th aria-label="Папка" />
                {canAnswer && <th aria-label="Действия" />}
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.no} className="bot-row" tabIndex={0} aria-label={`Открыть заявку № ${t.no}`}
                  onClick={(e) => !e.target.closest('a,button') && setOpenNo(t.no)}
                  onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setOpenNo(t.no)}>
                  <td className="nowrap"><b>{t.no}</b></td>
                  <td>{t.partner}</td>
                  <td className="nowrap">{t.type}</td>
                  <td className="bot-desc">{t.description}{t.result && <div className="small muted">{t.result}</div>}</td>
                  <td className="c">{t.materials ?? ''}</td>
                  <td><span className={`pill ${STATUS_CLS[t.status] || 'c-gray'}`}>{t.status}</span><TaskStage status={t.status} compact /></td>
                  <td className="nowrap small muted"><time title={t.updatedAt || t.createdAt}>{botDate(t.updatedAt || t.createdAt)}</time></td>
                  <td>{/^https:\/\//.test(t.folder || '') && <a className="btn ghost icon sm" href={t.folder} target="_blank" rel="noreferrer" title="Папка в Google Drive" aria-label={`Папка заявки ${t.no} в Google Drive`}><FolderOpen size={15} /></a>}</td>
                  {canAnswer && (
                    <td className="nowrap">
                      {t.status === 'Новая' && <button className="btn sm" disabled={!!busy} onClick={() => run('takeTask', t, `Заявка № ${t.no} в работе`)}><Play size={14} /> Взять</button>}
                      {ACTIVE.includes(t.status) && <button className="btn ghost sm" disabled={!!busy} onClick={() => setAsk(t)}><X size={14} /> Закрыть</button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {openNo && tasks.find((t) => t.no === openNo) && (
        <TaskDetail t={tasks.find((t) => t.no === openNo)} data={data} canAnswer={canAnswer} busy={busy}
          onClose={() => setOpenNo(null)} onTake={(t) => run('takeTask', t, `Заявка № ${t.no} в работе`)} onAskClose={(t) => setAsk(t)} />
      )}
      {ask && (
        <Dialog title={`Закрыть заявку № ${ask.no}?`} onClose={() => setAsk(null)}>
          <p>Партнёр получит сообщение, что заявка закрыта.</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost" onClick={() => setAsk(null)}>Отмена</button>
            <button className="btn danger" onClick={() => { const t = ask; setAsk(null); run('closeTask', t, `Заявка № ${t.no} закрыта`) }}><X size={15} /> Закрыть заявку</button>
          </div>
        </Dialog>
      )}
    </>
  )
}

const Q_STATE = (q) => (q.status === 'withdrawn' ? 'Вопрос снят, ответ не нужен' : q.pickedAt ? `Обработка приняла · ${q.pickedAt}` : 'Передано в обработку')
const M_STATE = { answered: 'Отправлено партнёру', closed: 'Закрыто без ответа', task: 'Стало заявкой' }

function History({ data }) {
  const list = [
    ...data.questions.filter((q) => q.status !== 'open').map((q) => ({
      key: `q:${q.id}`, at: time(q.answeredAt || q.createdAt), icon: MessageCircleQuestion,
      meta: `${q.taskNo ? `Заявка № ${q.taskNo}` : 'Вопрос'}${q.partner ? ` · ${q.partner}` : ''}`, title: q.title, answer: q.answer, by: q.by, when: q.answeredAt, came: q.createdAt, state: Q_STATE(q), ok: !!q.pickedAt,
    })),
    ...data.messages.filter((m) => m.status !== 'new').map((m) => ({
      key: `m:${m.row}:${m.messageId}`, at: time(m.answeredAt || m.createdAt), icon: MessagesSquare,
      meta: `Сообщение партнёра${m.partner ? ` · ${m.partner}` : ''}`, title: m.text, answer: m.answer, by: m.by, when: m.answeredAt, came: m.createdAt, state: M_STATE[m.status] || m.status, ok: m.status === 'answered',
    })),
  ].sort((a, b) => b.at - a.at)
  if (!list.length) return <Empty title="Истории пока нет">Ответьте на вопрос, и он появится здесь.</Empty>
  return (
    <div className="card bot-hist">
      {list.map((h) => (
        <div key={h.key} className="bot-hist-row">
          <div className="bot-meta"><span className="bot-kind"><h.icon size={14} /> {h.meta}</span>{h.came && <time className="bot-when" title={h.came}>пришло {botDate(h.came)}</time>}</div>
          <div className="bot-hist-t">{h.title}</div>
          {h.answer && <div className="bot-hist-a">{h.answer}</div>}
          {h.when && <div className="small muted">{h.by ? `${h.by} · ` : ''}<time title={h.when}>{botDate(h.when)}</time></div>}
          <div className={`small ${h.ok ? "bot-ok" : "muted"}`}>{h.ok && <Check size={13} />} {h.state}</div>
        </div>
      ))}
    </div>
  )
}

// Вопрос агенту бота заявок по этой карточке. Ответ видите только вы, партнёру ничего не уходит.
const asked = new Map()
function AskAgent({ id, ctx, onUse }) {
  const [open, setOpen] = useState(asked.has(id))
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState(asked.get(id) || [])
  const lock = useRef(false)
  const ask = async () => {
    const text = q.trim()
    if (!text || lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const r = await callFn('bot-panel', { op: 'askAgent', text, ...ctx })
      const next = [...log, { q: text, a: r.answer }]
      asked.set(id, next)
      setLog(next)
      setQ('')
    } catch (e) {
      const next = [...log, { q: text, err: e.message }]
      setLog(next)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  if (!open) {
    return (
      <div><button type="button" className="btn ghost small bot-ask-btn" onClick={() => setOpen(true)}><Sparkles size={14} /> Спросить агента</button></div>
    )
  }
  return (
    <div className="bot-agent" aria-busy={busy}>
      <div className="bot-agent-h"><Sparkles size={14} /> <b>Агент бота заявок</b> <span className="small muted">видите только вы, партнёру не уходит</span>
        <button type="button" className="btn ghost icon" aria-label="Скрыть вопрос агенту" onClick={() => setOpen(false)}><X size={14} /></button>
      </div>
      {log.map((x, i) => (
        <div key={i} className="bot-agent-qa">
          <div className="bot-agent-q">{x.q}</div>
          {x.err ? <div className="bot-agent-err" role="alert">{x.err}</div> : (
            <div className="bot-agent-a">
              <div className="bot-text">{x.a}</div>
              {onUse && <button type="button" className="btn small" onClick={() => onUse(x.a)}>Вставить в ответ партнёру</button>}
            </div>
          )}
        </div>
      ))}
      <form className="bot-agent-f" onSubmit={(e) => (e.preventDefault(), ask())}>
        <textarea rows={2} maxLength={2000} value={q} disabled={busy} aria-label="Вопрос агенту" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (e.preventDefault(), ask())}
          placeholder="Например: что этот партнёр уже присылал? Как ему лучше ответить?" />
        <button className="btn" disabled={busy || !q.trim()}><Send size={15} /> {busy ? 'Агент думает…' : 'Спросить'}</button>
      </form>
    </div>
  )
}

// Партнёры, подключённые к боту заявок
function Partners({ canAnswer }) {
  const { toast } = useApp()
  const [edit, setEdit] = useState(null)
  const [off, setOff] = useState(null)
  const [card, setCard] = useState(null)
  const [pick, setPick] = useState(() => new Set())
  const [bc, setBc] = useState(false)
  const [st, setSt] = useState({ list: null, error: null, unsupported: false, loading: true })
  const [q, setQ] = useState('')
  const load = () => {
    setSt((x) => ({ ...x, loading: true }))
    callFn('bot-panel', { op: 'partners' })
      .then((r) => setSt({ list: r.partners, unsupported: !!r.unsupported, error: null, loading: false }))
      .catch((e) => setSt((x) => ({ ...x, error: e.message, loading: false })))
  }
  useEffect(load, [])
  if (st.unsupported) return <Empty title="Список партнёров скоро появится">Бот заявок пока не отдаёт сайту список подключённых партнёров.</Empty>
  if (!st.list) {
    return st.error ? (
      <Empty title="Нет связи с ботом заявок">{st.error}<div style={{ marginTop: 12 }}><button className="btn" onClick={load}><RefreshCw size={15} /> Попробовать ещё раз</button></div></Empty>
    ) : <div className="bot-loading"><RefreshCw size={16} className="spin-ic" /> Загружаем партнёров…</div>
  }
  const needle = q.trim().toLowerCase()
  const list = st.list
    .filter((p) => !needle || `${p.name || ''} ${p.username || ''} ${p.contact || ''}`.toLowerCase().includes(needle))
    .sort((a, b) => time(b.lastMessageAt || b.connectedAt) - time(a.lastMessageAt || a.connectedAt))
  return (
    <>
      <div className="row wrap" style={{ gap: 8, margin: '4px 0 12px' }}>
        <SearchBox value={q} onChange={setQ} placeholder="Партнёр или @username" />
        <span className="small muted"><Users size={14} style={{ verticalAlign: -2 }} /> подключено: {st.list.length}</span>
        {st.error && <span className="small bot-agent-err">Не удалось обновить: {st.error}</span>}
        <span className="grow" />
        {canAnswer && <button className="btn sm" disabled={!st.list.some((p) => p.id && p.status !== 'blocked')} onClick={() => setBc(true)}><Megaphone size={14} /> {pick.size ? `Рассылка выбранным (${pick.size})` : 'Рассылка всем'}</button>}
      </div>
      {list.length === 0 ? <Empty title={st.list.length ? 'Никого не нашли' : 'К боту пока никто не подключён'} /> : (
        <div className="card tbl-wrap">
          <table className="tbl static bot-tbl">
            <thead><tr>{canAnswer && <th aria-label="Выбрать для рассылки" />}<th>Партнёр</th><th>Telegram</th><th>Подключён</th><th>Последнее сообщение</th><th>Заявок</th>{canAnswer && <th aria-label="Действия" />}</tr></thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={`${p.name}-${p.username}-${i}`} className="bot-row" tabIndex={0} aria-label={`Открыть партнёра ${p.name || 'без названия'}`}
                  onClick={(e) => !e.target.closest('a,button,input,label') && setCard(p)}
                  onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setCard(p)}>
                  {canAnswer && <td>{p.id && p.status !== 'blocked' && <input type="checkbox" aria-label={`Выбрать ${p.name || 'партнёра'} для рассылки`} checked={pick.has(p.id)}
                    onChange={(e) => setPick((x) => { const n = new Set(x); e.target.checked ? n.add(p.id) : n.delete(p.id); return n })} />}</td>}
                  <td><b className={p.name ? '' : 'muted'}>{p.name || 'Без названия'}</b>{p.status === 'blocked' && <span className="pill c-gray" style={{ marginLeft: 6 }}>заблокирован</span>}{!p.name && <div className="small muted">написал боту, но ещё не назвал магазин</div>}{p.contact && <div className="small muted">{p.contact}</div>}</td>
                  <td className="nowrap">{p.username ? (p.username.startsWith('@') ? p.username : `@${p.username}`) : '—'}</td>
                  <td className="nowrap small muted">{p.connectedAt ? <time title={p.connectedAt}>{botDate(p.connectedAt)}</time> : '—'}</td>
                  <td className="nowrap small muted">{p.lastMessageAt ? <time title={p.lastMessageAt}>{botDate(p.lastMessageAt)}</time> : '—'}</td>
                  <td className="nowrap">{p.tasks ?? '—'}{p.openTasks ? <span className="small muted"> · открыто {p.openTasks}</span> : ''}</td>
                  {canAnswer && <td className="nowrap">{p.id && <button className="btn ghost sm" onClick={() => setEdit({ id: p.id, old: p.name || '', name: p.name || '' })} aria-label={`Переименовать ${p.name || 'партнёра'}`}><Pencil size={14} /> Переименовать</button>}{p.id && p.status === 'blocked' ? <button className="btn ghost sm" disabled={!!off?.busy} onClick={async () => {
                    try { const r = await callFn('bot-panel', { op: 'disconnectPartner', id: p.id, mode: 'unblock', label: p.name || 'Без названия' }); toast(r.done ? `«${p.name || 'Партнёр'}» снова может писать боту` : r.message || 'Не получилось', !r.done); load() } catch (err) { toast(err.message, true) }
                  }}><Check size={14} /> Разблокировать</button> : p.id && <button className="btn ghost sm bot-danger" onClick={() => setOff({ id: p.id, name: p.name || 'Без названия', mode: 'disconnect' })} aria-label={`Отключить ${p.name || 'партнёра'} от бота`}><UserX size={14} /> Отключить</button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {card && <PartnerCard p={card} canAnswer={canAnswer} onClose={() => setCard(null)} onChanged={load} />}
      {bc && <Broadcast partners={st.list.filter((p) => p.id && p.status !== 'blocked' && (!pick.size || pick.has(p.id)))} onClose={(sent) => { setBc(false); if (sent) setPick(new Set()) }} />}
      {off && (
        <Dialog title={`Отключить «${off.name}» от бота?`} onClose={() => !off.busy && setOff(null)}>
          <div className="bot-modes" role="radiogroup" aria-label="Как отключить">
            {[['disconnect', 'Отключить', 'Партнёр пропадёт из списка. Если снова напишет боту, пройдёт регистрацию заново.'],
              ['block', 'Заблокировать', 'Бот перестанет принимать от него сообщения и заявки. Партнёр останется в списке, вернуть можно кнопкой «Разблокировать».']].map(([v, l, d]) => (
              <label key={v} className={`bot-mode${off.mode === v ? ' on' : ''}`}>
                <input type="radio" name="off-mode" checked={off.mode === v} disabled={off.busy} onChange={() => setOff({ ...off, mode: v })} />
                <span><b>{l}</b><span className="small muted">{d}</span></span>
              </label>
            ))}
          </div>
          <p className="small muted">Прошлые заявки и переписка останутся. Партнёру ничего не отправится.</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost" disabled={off.busy} onClick={() => setOff(null)}>Отмена</button>
            <button className="btn danger" disabled={off.busy} onClick={async () => {
              if (off.busy) return
              setOff({ ...off, busy: true })
              try {
                const r = await callFn('bot-panel', { op: 'disconnectPartner', id: off.id, mode: off.mode, label: off.name })
                if (r.done) { toast(off.mode === 'block' ? `«${off.name}» заблокирован в боте` : `«${off.name}» отключён от бота`); setOff(null); load(); loadPanel() }
                else { toast(r.message || 'Не получилось отключить', true); setOff((x) => x && { ...x, busy: false }) }
              } catch (err) { toast(err.message, true); setOff((x) => x && { ...x, busy: false }) }
            }}><UserX size={15} /> {off.busy ? 'Отключаем…' : off.mode === 'block' ? 'Заблокировать' : 'Отключить'}</button>
          </div>
        </Dialog>
      )}
      {edit && (
        <Dialog title="Название магазина партнёра" onClose={() => !edit.busy && setEdit(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault()
            const name = edit.name.trim()
            if (!name || name === edit.old || edit.busy) return
            setEdit({ ...edit, busy: true })
            try {
              const r = await callFn('bot-panel', { op: 'renamePartner', id: edit.id, name, label: edit.old || 'Без названия' })
              if (r.done) { toast(`Магазин теперь называется «${name}»`); setEdit(null); load(); loadPanel() }
              else { toast(r.message || 'Не получилось переименовать', true); setEdit((x) => x && { ...x, busy: false }) }
            } catch (err) { toast(err.message, true); setEdit((x) => x && { ...x, busy: false }) }
          }}>
            <label className="field"><span>Название</span>
              <input autoFocus maxLength={80} value={edit.name} disabled={edit.busy} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Например: Samsung Store" />
            </label>
            <p className="small muted">Новое название увидят в заявках, вопросах и в боте. Партнёру ничего не отправится.</p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost" disabled={edit.busy} onClick={() => setEdit(null)}>Отмена</button>
              <button className="btn primary" disabled={edit.busy || !edit.name.trim() || edit.name.trim() === edit.old}>{edit.busy ? 'Сохраняем…' : 'Сохранить'}</button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  )
}

// Карточка заявки: всё, что знает бот, связанные вопросы и сообщения партнёра, вопрос агенту.
// Подробности (товары, ход работы) бот отдаёт по команде task — если он её ещё не знает, показываем то, что есть в списке.
function TaskDetail({ t, data, canAnswer, busy, onClose, onTake, onAskClose }) {
  const { openTask } = useApp()
  const [more, setMore] = useState(null)
  useEffect(() => {
    let live = true
    callFn('bot-panel', { op: 'task', no: t.no }).then((r) => live && setMore(r.task || null)).catch(() => live && setMore(null))
    return () => { live = false }
  }, [t.no])
  const qs = data.questions.filter((q) => String(q.taskNo) === String(t.no))
  const ms = data.messages.filter((m) => m.partner && m.partner === t.partner).sort((a, b) => time(b.createdAt) - time(a.createdAt)).slice(0, 5)
  const items = Array.isArray(more?.items) ? more.items : []
  const log = Array.isArray(more?.log) ? more.log : []
  return (
    <Dialog wide title={`Заявка № ${t.no}${t.partner ? ` · ${t.partner}` : ''}`} onClose={onClose}>
      <div className="bot-detail">
        <div className="bot-facts">
          <div><span>Тип</span><b>{t.type || '—'}</b></div>
          <div><span>Статус</span><b><span className={`pill ${STATUS_CLS[t.status] || 'c-gray'}`}>{t.status || '—'}</span></b></div>
          <div><span>Материалов</span><b>{t.materials ?? '—'}</b></div>
          <div><span>Создана</span><b>{t.createdAt ? <time title={t.createdAt}>{botDate(t.createdAt)}</time> : '—'}</b></div>
          <div><span>Обновлена</span><b>{t.updatedAt ? <time title={t.updatedAt}>{botDate(t.updatedAt)}</time> : '—'}</b></div>
          {more?.author && <div><span>Прислал</span><b>{more.author}</b></div>}
        </div>
        <TaskStage status={t.status} />
        {t.description && <section><h4>Описание</h4><p className="bot-text">{t.description}</p></section>}
        {t.result && <section><h4>Заметка обработки</h4><p className="bot-text">{t.result}</p></section>}
        {items.length > 0 && (
          <section><h4>Товары ({items.length})</h4>
            <ItemsProgress items={items} />
            <ul className="bot-items">{items.map((x, i) => <li key={i}><b>{x.name || '—'}</b>{x.sku && <span className="small muted"> · SKU {x.sku}</span>}{x.status && <span className="pill c-gray">{x.status}</span>}{x.note && <div className="small muted">{x.note}</div>}</li>)}</ul>
          </section>
        )}
        {log.length > 0 && (
          <section><h4>Ход работы</h4>
            <ul className="bot-log">{log.map((x, i) => <li key={i}><time className="small muted">{botDate(x.at)}</time> {x.text}{x.by && <span className="small muted"> · {x.by}</span>}</li>)}</ul>
          </section>
        )}
        {qs.length > 0 && (
          <section><h4>Вопросы по заявке</h4>
            <ul className="bot-log">{qs.map((q) => <li key={q.id}><time className="small muted">{botDate(q.createdAt)}</time> {q.title}<div className="small muted">{q.status === 'open' ? 'ждёт ответа на вкладке «Вопросы»' : `${q.answer ? `Ответ: ${q.answer}` : Q_STATE(q)}${q.by ? ` · ${q.by}` : ''}`}</div></li>)}</ul>
          </section>
        )}
        {ms.length > 0 && (
          <section><h4>Последние сообщения партнёра</h4>
            <ul className="bot-log">{ms.map((m) => <li key={`${m.row}:${m.messageId}`}><time className="small muted">{botDate(m.createdAt)}</time> <span className="bot-text">{m.text}</span>{m.answer && <div className="small muted">Ответ: {m.answer}{m.by ? ` · ${m.by}` : ''}</div>}</li>)}</ul>
          </section>
        )}
        {canAnswer && ACTIVE.includes(t.status) && <TaskStatusForm t={t} />}
        <AskAgent id={`t:${t.no}`} ctx={{ taskNo: t.no }} />
        <div className="row wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>
          {data.links?.[t.no] && <button type="button" className="btn" onClick={() => { onClose(); openTask(data.links[t.no]) }}><LayoutGrid size={15} /> Задача на доске</button>}
          {/^https:\/\//.test(t.folder || '') && <a className="btn" href={t.folder} target="_blank" rel="noreferrer"><FolderOpen size={15} /> Папка в Google Drive <ExternalLink size={13} /></a>}
          {canAnswer && t.status === 'Новая' && <button className="btn" disabled={!!busy} onClick={() => onTake(t)}><Play size={14} /> Взять</button>}
          {canAnswer && ACTIVE.includes(t.status) && <button className="btn ghost" disabled={!!busy} onClick={() => onAskClose(t)}><X size={14} /> Закрыть заявку</button>}
        </div>
      </div>
    </Dialog>
  )
}

// Рекомендация ответа от ИИ бота заявок. Бот присылает её сам (suggestedReply) — особенно для сообщений не по работе;
// если её нет, сотрудник может попросить одной кнопкой. Партнёру ничего не уходит, пока сотрудник сам не отправит.
const suggested = new Map()
const SUGGEST_PROMPT = 'Предложи короткий вежливый ответ партнёру на это сообщение от имени Alif Shop. Если вопрос не про заявки и карточки товаров, ответь по существу, если знаешь, или вежливо подскажи, куда обратиться. Только текст ответа, без пояснений.'
function Suggest({ id, m, onUse }) {
  const [st, setSt] = useState(suggested.get(id) || null)
  const ready = typeof m.suggestedReply === 'string' && m.suggestedReply.trim() ? m.suggestedReply.trim() : st?.text
  const ask = async () => {
    if (st?.busy) return
    setSt({ busy: true })
    try {
      const r = await callFn('bot-panel', { op: 'askAgent', text: SUGGEST_PROMPT, row: m.row, messageId: m.messageId })
      const v = { text: r.answer }
      suggested.set(id, v)
      setSt(v)
    } catch (e) {
      setSt({ error: e.message })
    }
  }
  if (!ready && !m.offTopic && !st) {
    return <div><button type="button" className="btn ghost small bot-ask-btn" onClick={ask}><Sparkles size={14} /> Предложить ответ</button></div>
  }
  return (
    <div className="bot-suggest" aria-busy={!!st?.busy}>
      <div className="bot-agent-h"><Sparkles size={14} /> <b>ИИ советует ответ</b>{m.offTopic && <span className="small muted">вопрос не по работе</span>}</div>
      {ready ? (
        <>
          <div className="bot-text">{ready}</div>
          <div className="row wrap" style={{ gap: 8 }}>
            {onUse && <button type="button" className="btn small" onClick={() => onUse(ready)}>Вставить в ответ партнёру</button>}
            {!m.suggestedReply && <button type="button" className="btn ghost small" onClick={ask} disabled={st?.busy}><RefreshCw size={13} /> Другой вариант</button>}
          </div>
        </>
      ) : st?.busy ? (
        <div className="small muted"><RefreshCw size={13} className="spin-ic" /> ИИ готовит ответ…</div>
      ) : st?.error ? (
        <div className="row wrap" style={{ gap: 8 }}><span className="bot-agent-err small">{st.error}</span><button type="button" className="btn ghost small" onClick={ask}>Ещё раз</button></div>
      ) : (
        <div><button type="button" className="btn small" onClick={ask}><Sparkles size={13} /> Предложить ответ</button></div>
      )}
      <div className="small muted">Проверьте перед отправкой: ИИ может ошибаться.</div>
    </div>
  )
}

// Смена статуса заявки и комментарий партнёру. «Готово» ставит обработка, с сайта — только Новая / В работе / Черновик.
function TaskStatusForm({ t }) {
  const { toast } = useApp()
  const [status, setStatus] = useState(t.status)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const changed = status !== t.status || comment.trim()
  const save = async () => {
    if (lock.current || !changed) return
    lock.current = true; setBusy(true)
    try {
      const r = await act('setTaskStatus', { no: t.no, ...(status !== t.status ? { status } : {}), ...(comment.trim() ? { comment: comment.trim() } : {}) })
      if (r.done) { toast(comment.trim() ? 'Сохранено, партнёр получил комментарий' : `Статус: ${status}`); setComment('') }
      else toast(r.message || 'Не получилось', true)
    } catch (e) { toast(e.message, true) } finally { lock.current = false; setBusy(false) }
  }
  return (
    <section>
      <h4>Статус и комментарий партнёру</h4>
      <div className="bot-status-f">
        <div className="seg" role="radiogroup" aria-label="Статус заявки">
          {ACTIVE.map((v) => <button key={v} type="button" role="radio" aria-checked={status === v} className={status === v ? 'on' : ''} disabled={busy} onClick={() => setStatus(v)}>{v}</button>)}
        </div>
        <textarea rows={2} maxLength={1500} value={comment} disabled={busy} onChange={(e) => setComment(e.target.value)} aria-label="Комментарий партнёру" placeholder="Например: ждём фото без фона (уйдёт партнёру в Telegram)" />
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn primary sm" disabled={busy || !changed} onClick={save}><Check size={14} /> {busy ? 'Сохраняем…' : comment.trim() ? 'Сохранить и отправить' : 'Сохранить'}</button>
          <TemplatePicker value={comment} onPick={setComment} disabled={busy} />
        </div>
      </div>
    </section>
  )
}
