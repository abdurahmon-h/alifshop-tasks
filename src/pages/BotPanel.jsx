import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, MessageCircleQuestion, MessagesSquare, FolderOpen, Check, X, Play, FilePlus2, Send, Bot } from 'lucide-react'
import { useApp } from '../store.js'
import { usePanel, loadPanel, act, waitingFor, parseBotTime } from '../lib/botPanel.js'
import { Empty, Dialog, SearchBox, Select } from '../components/ui.jsx'

const ACTIVE = ['Новая', 'В работе', 'Черновик']
const STATUS_CLS = { 'Новая': 'c-blue', 'В работе': 'c-amber', 'Черновик': 'c-gray', 'Готово': 'c-green', 'Закрыта': 'c-gray' }
const time = (s) => parseBotTime(s)?.getTime() || 0
// набранные ответы переживают обновление списка и переход между вкладками
const drafts = new Map()

// Раздел «Бот заявок»: решения по заявкам, сообщения партнёров, заявки из бота
export default function BotPanel() {
  const { botLevel } = useApp()
  const { data, loading, error, notConnected, at } = usePanel()
  // при открытии раздела всегда перечитываем; дальше обновляет общий таймер (раз в 3 минуты и при возврате на вкладку)
  useEffect(() => { loadPanel() }, [])
  const [tab, setTab] = useState('q')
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
      </div>

      {notConnected ? (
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
          {tab === 't' && <Tasks tasks={data.tasks} canAnswer={canAnswer} />}
          {tab === 'h' && <History data={data} />}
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
        <span title={q.createdAt}>ждёт {waitingFor(q.createdAt)}</span>
      </div>
      <h3 className="bot-title">{q.title}</h3>
      {q.note && <p className="bot-note">{q.note}</p>}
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
        <span className="bot-kind"><MessagesSquare size={14} /> Сообщение партнёра{m.partner ? ` · ${m.partner}` : ''}{m.author ? ` · ${m.author}` : ''}</span>
        <span title={m.createdAt}>ждёт {waitingFor(m.createdAt)}</span>
      </div>
      <p className="bot-text">{m.text}</p>
      {m.botReply && (
        <div className="bot-said"><Bot size={14} /> <span><b>Бот ответил:</b> {m.botReply}</span></div>
      )}
      {canAnswer && (
        <form className="bot-reply" onSubmit={(e) => (e.preventDefault(), text.trim() && go('answerPartner', { text: text.trim() }, 'Ответ отправлен партнёру'))}>
          <label>
            <span>Ответ партнёру</span>
            <textarea rows={3} maxLength={3500} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Текст уйдёт партнёру в Telegram от имени бота" />
          </label>
          <div className="row wrap">
            <button className="btn primary" disabled={busy || !text.trim()}><Send size={15} /> {busy ? 'Отправляем…' : 'Отправить партнёру'}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => go('messageToTask', {}, 'Сообщение стало заявкой «Создать карточки»')}><FilePlus2 size={15} /> Сделать заявкой</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => go('closeMessage', {}, 'Сообщение закрыто, партнёру ничего не ушло')}><X size={15} /> Закрыть без ответа</button>
          </div>
        </form>
      )}
    </section>
  )
}

function Tasks({ tasks, canAnswer }) {
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [ask, setAsk] = useState(null)
  const [busy, setBusy] = useState(null)
  const statuses = [...new Set(tasks.map((t) => t.status).filter(Boolean))]
  const list = tasks
    .filter((t) => (!status || t.status === status) && (!q.trim() || `${t.no} ${t.partner}`.toLowerCase().includes(q.trim().toLowerCase())))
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
        <SearchBox value={q} onChange={setQ} placeholder="Номер или партнёр" />
        <Select label="Статус:" value={status} onChange={setStatus} options={[{ value: '', label: 'все' }, ...statuses.map((s) => ({ value: s, label: s }))]} />
        <span className="grow" />
        <span className="small faint">{list.length} заявок</span>
      </div>
      {list.length === 0 ? (
        <Empty title={tasks.length ? 'Ничего не нашлось' : 'Заявок пока нет'} />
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
                <tr key={t.no}>
                  <td className="nowrap"><b>{t.no}</b></td>
                  <td>{t.partner}</td>
                  <td className="nowrap">{t.type}</td>
                  <td className="bot-desc">{t.description}{t.result && <div className="small muted">{t.result}</div>}</td>
                  <td className="c">{t.materials ?? ''}</td>
                  <td><span className={`pill ${STATUS_CLS[t.status] || 'c-gray'}`}>{t.status}</span></td>
                  <td className="nowrap small muted">{t.updatedAt || t.createdAt}</td>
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
      meta: `${q.taskNo ? `Заявка № ${q.taskNo}` : 'Вопрос'}${q.partner ? ` · ${q.partner}` : ''}`, title: q.title, answer: q.answer, by: q.by, when: q.answeredAt, state: Q_STATE(q), ok: !!q.pickedAt,
    })),
    ...data.messages.filter((m) => m.status !== 'new').map((m) => ({
      key: `m:${m.row}:${m.messageId}`, at: time(m.answeredAt || m.createdAt), icon: MessagesSquare,
      meta: `Сообщение партнёра${m.partner ? ` · ${m.partner}` : ''}`, title: m.text, answer: m.answer, by: m.by, when: m.answeredAt, state: M_STATE[m.status] || m.status, ok: m.status === 'answered',
    })),
  ].sort((a, b) => b.at - a.at)
  if (!list.length) return <Empty title="Истории пока нет">Ответьте на вопрос, и он появится здесь.</Empty>
  return (
    <div className="card bot-hist">
      {list.map((h) => (
        <div key={h.key} className="bot-hist-row">
          <div className="bot-meta"><span className="bot-kind"><h.icon size={14} /> {h.meta}</span>{h.when && <span>{h.by ? `${h.by} · ` : ''}{h.when}</span>}</div>
          <div className="bot-hist-t">{h.title}</div>
          {h.answer && <div className="bot-hist-a">{h.answer}</div>}
          <div className={`small ${h.ok ? "bot-ok" : "muted"}`}>{h.ok && <Check size={13} />} {h.state}</div>
        </div>
      ))}
    </div>
  )
}
