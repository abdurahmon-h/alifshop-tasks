import { useAgentCount, markAgentRead } from '../lib/agentCount.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { MessagesSquare, FlaskConical, BookOpen, Puzzle, GitPullRequest, Pencil, Plus, Download, Check, X, ArrowLeft, History, Undo2, Copy, Archive, CircleCheck, Clock } from 'lucide-react'
import { useApp } from '../store.js'
import { supabase } from '../supabase.js'
import { Empty, Dialog } from '../components/ui.jsx'
import { Markdown } from '../lib/markdown.jsx'
import { lineDiff } from '../lib/lineDiff.js'
import { ThreadList, ThreadView, NewThread, TaskDialog } from './AgentChat.jsx'

// Вкладка «Агент»: документация агента карточек, его навыки и запросы на изменения.
// Сайт хранит копию текстов навыков; в самого агента изменения вносит руководитель.

const ACTION = { edit: 'правка', create: 'новый', archive: 'убрать' }
const STATE = { pending: ['ждёт решения', 'c-amber'], approved: ['принято', 'c-green'], rejected: ['отклонено', 'c-red'], withdrawn: ['отозвано', 'c-gray'] }
const fmt = (s) => (s ? new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')

// Полный SKILL.md, как его ждёт Claude: имя и описание в шапке
export function skillFile(it) {
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `---\nname: "${it.slug}"\ndescription: "${esc(it.description)}"\n---\n\n${it.body}`
}
// Переход из колокольчика: sessionStorage agentView = 'thread:<id>' или 'change:<id>'
function readJump() {
  const u = new URL(window.location.href), a = Number(u.searchParams.get('agent'))
  if (a) { u.searchParams.delete('agent'); window.history.replaceState(null, '', u.href); return { v: 'thread', id: a } }
  const j = sessionStorage.getItem('agentView'); if (!j) return null
  sessionStorage.removeItem('agentView')
  const [k, id] = j.split(':')
  if (k === 'thread' && Number(id)) return { v: 'thread', id: Number(id) }
  if (k === 'change' && Number(id)) return { v: 'change', id: Number(id) }
  return null
}
function download(name, text) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export default function AgentTab() {
  const { me, toast, botLevel } = useApp()
  const isManager = me.role === 'manager'
  const agentN = useAgentCount(me.id, true, isManager || botLevel === 'answer')
  const [items, setItems] = useState(null)
  const [changes, setChanges] = useState([])
  const [err, setErr] = useState('')
  // doc | skills | skill(id) | changes | change(id) | edit(...) | chats | tests | thread(id) | new(kind, preset)
  const [view, setView] = useState(() => readJump() || { v: 'doc' })
  const [task, setTask] = useState(null) // { thread } — открыта форма «Задача агенту»
  useEffect(() => { const f = () => { const j = readJump(); if (j) setView(j) }; window.addEventListener('bot-tab', f); return () => window.removeEventListener('bot-tab', f) }, [])
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('agent_items').select('*').order('sort').order('title'),
      supabase.from('agent_changes').select('*').order('created_at', { ascending: false }).limit(300),
    ])
    if (a.error || b.error) return setErr((a.error || b.error).message)
    setErr(''); setItems(a.data); setChanges(b.data)
  }, [])
  useEffect(() => { load() }, [load])

  const pending = changes.filter((c) => c.status === 'pending')
  const toApply = changes.filter((c) => c.status === 'approved' && !c.applied_at)
  if (err) return <Empty title="Не удалось загрузить раздел агента">{err}</Empty>
  if (!items) return <div className="bot-loading">Загружаем…</div>
  const doc = items.find((x) => x.kind === 'doc' && x.slug === 'overview') || items.find((x) => x.kind === 'doc')
  const skills = items.filter((x) => x.kind === 'skill' && !x.archived)
  const sub = ['chats', 'tests', 'thread', 'new'].includes(view.v) ? view.sub || (view.kind === 'test' ? 'tests' : 'chats') : view.v === 'doc' ? 'doc' : view.v === 'skills' || view.v === 'skill' ? 'skills' : view.v === 'changes' || view.v === 'change' ? 'changes' : view.from || 'skills'
  const open = (id) => setView({ v: 'skill', id })

  return (
    <div className="agent-tab">
      <div className="bot-chips" role="tablist" aria-label="Агент">
        <button role="tab" aria-selected={sub === 'doc'} className={sub === 'doc' ? 'on' : ''} onClick={() => setView({ v: 'doc' })}><BookOpen size={14} /> Как работает</button>
        <button role="tab" aria-selected={sub === 'skills'} className={sub === 'skills' ? 'on' : ''} onClick={() => setView({ v: 'skills' })}><Puzzle size={14} /> Навыки <span className="count">{skills.length}</span></button>
        <button role="tab" aria-selected={sub === 'changes'} className={sub === 'changes' ? 'on' : ''} onClick={() => setView({ v: 'changes' })}><GitPullRequest size={14} /> Запросы {pending.length > 0 && <span className="count hot">{pending.length}</span>}</button>
        <button role="tab" aria-selected={sub === 'chats'} className={sub === 'chats' ? 'on' : ''} onClick={() => setView({ v: 'chats' })}><MessagesSquare size={14} /> Чат с агентом {agentN.chats > 0 && <span className="count hot">{agentN.chats}</span>}</button>
        <button role="tab" aria-selected={sub === 'tests'} className={sub === 'tests' ? 'on' : ''} onClick={() => setView({ v: 'tests' })}><FlaskConical size={14} /> Песочница</button>
      </div>
      {isManager && toApply.length > 0 && view.v !== 'change' && (
        <button className="agent-banner" onClick={() => setView({ v: 'changes', filter: 'apply' })}>
          <Clock size={15} /> Принято, но ещё не внесено в агента: <b>{toApply.length}</b>. Открыть список
        </button>
      )}

      {(view.v === 'chats' || view.v === 'tests') && <ThreadList key={view.v} kind={view.v === 'chats' ? 'chat' : 'test'} items={items}
        onOpen={(id) => setView({ v: 'thread', id, sub: view.v })} onNew={() => setView({ v: 'new', kind: view.v === 'chats' ? 'chat' : 'test', sub: view.v })} onTask={() => setTask({ thread: null })} />}
      {view.v === 'thread' && <ThreadView key={view.id} id={view.id} items={items} onBack={() => setView({ v: view.sub || 'chats' })} onTask={(thread) => setTask({ thread })} />}
      {view.v === 'new' && <NewThread kind={view.kind} items={items} preset={view.preset} onCancel={() => setView(view.back || { v: view.sub })}
        onDone={(id) => setView({ v: 'thread', id, sub: view.kind === 'test' ? 'tests' : 'chats' })} />}
      {task && <TaskDialog thread={task.thread} onClose={() => setTask(null)} onDone={(id) => { setTask(null); setView({ v: 'thread', id, sub: 'chats' }) }} />}
      {view.v === 'doc' && (doc ? <ItemView it={doc} changes={changes} onEdit={() => setView({ v: 'edit', it: doc, from: 'doc' })} onBack={null} isManager={isManager} />
        : <Empty title="Описания агента пока нет" />)}
      {view.v === 'skills' && <SkillList skills={skills} changes={changes} onOpen={open} onNew={() => setView({ v: 'edit', it: null, kind: 'skill', from: 'skills' })} />}
      {view.v === 'skill' && (() => {
        const it = items.find((x) => x.id === view.id)
        return it ? <ItemView it={it} changes={changes} isManager={isManager} onBack={() => setView({ v: 'skills' })}
          onEdit={() => setView({ v: 'edit', it, from: 'skills', back: { v: 'skill', id: it.id } })}
          onArchive={() => setView({ v: 'edit', it, archive: true, from: 'skills', back: { v: 'skill', id: it.id } })}
          onChange={(id) => setView({ v: 'change', id })}
          onTest={() => setView({ v: 'new', kind: 'test', sub: 'tests', preset: { item: it.id, title: `Проверка: ${it.title}` }, back: { v: 'skill', id: it.id } })} /> : <Empty title="Навык не найден" />
      })()}
      {view.v === 'changes' && <ChangeList changes={changes} items={items} initial={view.filter} onOpen={(id) => setView({ v: 'change', id })} />}
      {view.v === 'change' && (() => {
        const c = changes.find((x) => x.id === view.id)
        return c ? <ChangeView c={c} items={items} isManager={isManager} meId={me.id} onBack={() => setView({ v: 'changes' })} onDone={load}
          onTest={() => setView({ v: 'new', kind: 'test', sub: 'tests', preset: { item: c.item_id, change: c.id, title: `Проверка запроса: ${c.title}` }, back: { v: 'change', id: c.id } })} /> : <Empty title="Запрос не найден" />
      })()}
      {view.v === 'edit' && (
        <Editor it={view.it} kind={view.kind} archive={view.archive} isManager={isManager} items={items}
          onTest={view.it && view.it.kind === 'skill' && !view.archive ? (body) => setView({ v: 'new', kind: 'test', sub: 'tests', preset: { item: view.it.id, draft: body, title: `Проверка черновика: ${view.it.title}` }, back: view }) : null}
          onCancel={() => setView(view.back || { v: view.from })}
          onSent={async (id, applied) => { await load(); toast(applied ? 'Сохранено' : 'Запрос отправлен руководителю'); setView(applied && view.it ? view.back || { v: view.from } : { v: 'change', id }) }} />
      )}
    </div>
  )
}

function SkillList({ skills, changes, onOpen, onNew }) {
  return (
    <>
      <div className="toolbar"><p className="small muted grow" style={{ margin: 0 }}>Навыки — это инструкции, по которым агент работает. Здесь их копия: читать может каждый, менять — через запрос.</p>
        <button className="btn" onClick={onNew}><Plus size={15} /> Предложить новый навык</button></div>
      <div className="agent-grid">
        {skills.map((s) => {
          const p = changes.filter((c) => c.item_id === s.id && c.status === 'pending').length
          return (
            <button key={s.id} className="card agent-skill" onClick={() => onOpen(s.id)}>
              <div className="agent-skill-h"><Puzzle size={16} /><b>{s.title}</b>{p > 0 && <span className="pill c-amber">запросов: {p}</span>}</div>
              <code className="small">{s.slug}</code>
              <p className="small muted bot-clip">{s.description}</p>
              <span className="small faint">версия {s.version} · {fmt(s.updated_at)}</span>
            </button>
          )
        })}
      </div>
    </>
  )
}

function Toc({ body }) {
  const hs = useMemo(() => body.split('\n').filter((l) => /^##\s/.test(l)).map((l) => l.replace(/^##\s+/, '').replace(/[*`]/g, '')), [body])
  if (hs.length < 3) return null
  const go = (i) => document.querySelectorAll('.agent-md h3')[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  return <nav className="agent-toc" aria-label="Содержание">{hs.map((h, i) => <button key={i} className="btn ghost sm" onClick={() => go(i)}>{h}</button>)}</nav>
}

function ItemView({ it, changes, isManager, onEdit, onBack, onArchive, onChange, onTest }) {
  const { nameOf, toast } = useApp()
  const [hist, setHist] = useState(false)
  const mine = changes.filter((c) => c.item_id === it.id)
  const pend = mine.filter((c) => c.status === 'pending')
  return (
    <div className="agent-item">
      <div className="agent-item-h">
        {onBack && <button className="btn ghost icon" onClick={onBack} aria-label="Назад к навыкам"><ArrowLeft size={16} /></button>}
        <div className="grow">
          <h2>{it.title}</h2>
          <div className="small muted">{it.kind === 'skill' && <><code>{it.slug}</code> · </>}версия {it.version} · обновлено {fmt(it.updated_at)}{it.updated_by ? ` · ${nameOf(it.updated_by)}` : ''}</div>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn primary" onClick={onEdit}><Pencil size={15} /> {isManager ? 'Изменить' : 'Предложить изменение'}</button>
          {it.kind === 'skill' && onTest && <button className="btn" onClick={onTest}><FlaskConical size={15} /> Проверить</button>}
          {it.kind === 'skill' && <button className="btn" onClick={() => download(`${it.slug}.md`, skillFile(it))}><Download size={15} /> SKILL.md</button>}
          {mine.length > 0 && onChange && <button className="btn ghost" onClick={() => setHist(!hist)} aria-expanded={hist}><History size={15} /> История ({mine.length})</button>}
          {it.kind === 'skill' && onArchive && <button className="btn ghost" onClick={onArchive}><Archive size={15} /> Убрать</button>}
        </div>
      </div>
      {it.description && it.kind === 'skill' && <p className="agent-desc">{it.description}</p>}
      {pend.length > 0 && onChange && <div className="bot-warn" role="status">По этому навыку ждут решения запросов: {pend.length}. <button className="link" onClick={() => onChange(pend[0].id)}>Открыть</button></div>}
      {hist && (
        <ul className="bot-log agent-hist">{mine.map((c) => <li key={c.id}><button className="link" onClick={() => onChange(c.id)}>{c.title}</button> <span className={`pill ${STATE[c.status][1]}`}>{STATE[c.status][0]}</span> <span className="small muted">· {nameOf(c.author_id)} · {fmt(c.created_at)}</span><div className="small muted bot-clip">{c.reason}</div></li>)}</ul>
      )}
      <Toc body={it.body} />
      <div className="card agent-md"><Markdown text={it.body} /></div>
      {it.kind === 'skill' && <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn ghost sm" onClick={() => navigator.clipboard.writeText(skillFile(it)).then(() => toast('Текст навыка скопирован'))}><Copy size={14} /> Скопировать текст</button></div>}
    </div>
  )
}

function Editor({ it, kind, archive, isManager, items, onCancel, onSent, onTest }) {
  const { toast } = useApp()
  const creating = !it
  const [f, setF] = useState(() => ({ title: it?.title || '', slug: '', description: it?.description || '', body: it?.body || (kind === 'skill' ? '# Название навыка\n\n## Когда использовать\n\n## Шаги\n1. \n' : ''), reason: '' }))
  const [mode, setMode] = useState(archive ? 'diff' : 'text')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const slugOk = !creating || /^[a-z0-9][a-z0-9-]{0,63}$/.test(f.slug)
  const slugTaken = creating && items.some((x) => x.slug === f.slug)
  const changed = archive || creating || f.body !== it.body || f.title !== it.title || f.description !== it.description
  const ok = f.title.trim() && f.reason.trim() && slugOk && !slugTaken && changed && (archive || f.body.trim())
  const send = async (applyNow) => {
    if (!ok || busy) return
    setBusy(true)
    const { data: id, error } = await supabase.rpc('agent_propose', {
      p_item: it?.id ?? null, p_action: archive ? 'archive' : creating ? 'create' : 'edit', p_kind: it?.kind || kind,
      p_slug: creating ? f.slug : null, p_title: f.title.trim(), p_description: f.description.trim(), p_body: f.body, p_reason: f.reason.trim(),
    })
    if (error) { setBusy(false); return toast(error.message, true) }
    if (applyNow) {
      const r = await supabase.rpc('agent_review', { p_id: id, p_approve: true, p_comment: null })
      if (r.error) { setBusy(false); return toast(r.error.message, true) }
    }
    setBusy(false); onSent(id, applyNow)
  }
  const what = archive ? `Убрать навык «${it.title}»` : creating ? (kind === 'skill' ? 'Новый навык' : 'Новая страница') : `Изменить «${it.title}»`
  return (
    <div className="agent-item agent-edit">
      <div className="agent-item-h">
        <button className="btn ghost icon" onClick={onCancel} aria-label="Отмена"><ArrowLeft size={16} /></button>
        <div className="grow"><h2>{what}</h2><div className="small muted">{isManager ? 'Вы руководитель: можно сохранить сразу или отправить как запрос.' : 'Изменение уйдёт руководителю на решение. Текущий текст не меняется, пока он не примет.'}</div></div>
      </div>
      {!archive && (
        <div className="card agent-form">
          <div className="agent-form-row">
            <label>Название<input value={f.title} maxLength={120} onChange={set('title')} placeholder="Например: Проверка цены" /></label>
            {creating && <label>Адрес навыка (латиница)<input value={f.slug} maxLength={64} onChange={(e) => setF((x) => ({ ...x, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') }))} placeholder="alifshop-price-check" aria-invalid={!!f.slug && (!slugOk || slugTaken)} />
              {slugTaken && <span className="small bot-agent-err">Такой адрес уже есть</span>}</label>}
          </div>
          {(it?.kind || kind) === 'skill' && <label>Когда использовать (описание навыка)<textarea rows={2} maxLength={1024} value={f.description} onChange={set('description')} placeholder="Одно предложение: что делает навык и когда агент его берёт" /></label>}
          <div className="seg agent-mode" role="radiogroup" aria-label="Вид">
            {[['text', 'Текст'], ['preview', 'Просмотр'], ...(creating ? [] : [['diff', 'Что изменится']])].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}
          </div>
          {mode === 'text' && <textarea className="agent-body" value={f.body} onChange={set('body')} aria-label="Текст навыка" spellCheck={false} />}
          {mode === 'preview' && <div className="agent-md agent-preview"><Markdown text={f.body} /></div>}
          {mode === 'diff' && <Diff a={it.body} b={f.body} />}
        </div>
      )}
      {archive && <div className="card agent-form"><p>Навык перестанет показываться в списке. Текст сохранится, его можно вернуть новой правкой.</p></div>}
      <div className="card agent-form">
        <label>Зачем это изменение<textarea rows={3} maxLength={2000} value={f.reason} onChange={set('reason')} placeholder="Например: агент путает объём и вес у парфюмерии, добавил правило" /></label>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary" disabled={!ok || busy} onClick={() => send(false)}><GitPullRequest size={15} /> {busy ? 'Отправляем…' : 'Отправить запрос'}</button>
          {isManager && <button className="btn" disabled={!ok || busy} onClick={() => send(true)}><Check size={15} /> Сохранить сразу</button>}
          {onTest && <button className="btn" disabled={busy || !changed || !f.body.trim()} onClick={() => onTest(f.body)} title="Агент попробует этот текст на вашем примере, до отправки запроса"><FlaskConical size={15} /> Проверить в песочнице</button>}
          <button className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
          {!changed && <span className="small muted">Текст пока не изменён</span>}
        </div>
      </div>
    </div>
  )
}

function Diff({ a, b }) {
  const hunks = useMemo(() => lineDiff(a || '', b || ''), [a, b])
  const add = hunks.reduce((n, h) => n + h.lines.filter((l) => l.t === '+').length, 0)
  const del = hunks.reduce((n, h) => n + h.lines.filter((l) => l.t === '-').length, 0)
  if (!hunks.length) return <p className="small muted">Отличий нет.</p>
  return (
    <div className="agent-diff" aria-label={`Добавлено строк: ${add}, убрано: ${del}`}>
      <div className="small"><span className="agent-add">+{add}</span> <span className="agent-del">−{del}</span> строк</div>
      {hunks.map((h, i) => (
        <div key={i} className="agent-hunk">
          <div className="agent-hunk-h small faint">строка {h.at}</div>
          {h.lines.map((l, j) => <div key={j} className={`agent-ln ${l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}`}><span aria-hidden="true">{l.t === ' ' ? ' ' : l.t === '+' ? '+' : '−'}</span>{l.s || ' '}</div>)}
        </div>
      ))}
    </div>
  )
}

function ChangeList({ changes, items, initial, onOpen }) {
  const { nameOf } = useApp()
  const [f, setF] = useState(initial || 'pending')
  const list = changes.filter((c) => (f === 'all' ? true : f === 'apply' ? c.status === 'approved' && !c.applied_at : c.status === f))
  const cnt = (k) => changes.filter((c) => (k === 'all' ? true : k === 'apply' ? c.status === 'approved' && !c.applied_at : c.status === k)).length
  return (
    <>
      <div className="bot-chips" role="group" aria-label="Какие запросы показать">
        {[['pending', 'Ждут решения'], ['apply', 'Внести в агента'], ['approved', 'Принятые'], ['rejected', 'Отклонённые'], ['all', 'Все']].map(([k, l]) => (
          <button key={k} className={f === k ? 'on' : ''} aria-pressed={f === k} onClick={() => setF(k)}>{l} <span className="count">{cnt(k)}</span></button>
        ))}
      </div>
      {list.length === 0 ? <Empty title={f === 'pending' ? 'Новых запросов нет' : 'Здесь пусто'}>Запрос создаётся кнопкой «Предложить изменение» в навыке.</Empty> : (
        <div className="bot-list">
          {list.map((c) => {
            const it = items.find((x) => x.id === c.item_id)
            return (
              <button key={c.id} className="card agent-ch" onClick={() => onOpen(c.id)}>
                <div className="agent-ch-h"><b>{c.title}</b><span className="pill c-gray">{ACTION[c.action]}</span><span className={`pill ${STATE[c.status][1]}`}>{STATE[c.status][0]}</span>
                  {c.status === 'approved' && (c.applied_at ? <span className="pill c-blue">внесено в агента</span> : <span className="pill c-amber">не внесено в агента</span>)}</div>
                <div className="small muted">{nameOf(c.author_id)} · {fmt(c.created_at)}{it && it.title !== c.title ? ` · ${it.title}` : ''}</div>
                <p className="small bot-clip" style={{ margin: 0 }}>{c.reason}</p>
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}

function ChangeView({ c, items, isManager, meId, onBack, onDone, onTest }) {
  const { nameOf, toast } = useApp()
  const it = items.find((x) => x.id === c.item_id)
  useEffect(() => { markAgentRead(meId, { change: c.id }) }, [c.id, meId])
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(c.action === 'create' ? 'preview' : 'diff')
  const [ask, setAsk] = useState(null)
  // для рассмотренных запросов текущий текст уже мог уйти дальше — сравниваем с тем, что было при отправке, если версии совпадают
  const base = it?.body || ''
  const stale = c.status === 'pending' && it && c.base_version != null && it.version !== c.base_version
  const rpc = async (fn, args, ok) => {
    setBusy(true)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false); setAsk(null)
    if (error) return toast(error.message, true)
    toast(ok); onDone()
  }
  const file = { slug: c.slug, description: c.description, body: c.body }
  return (
    <div className="agent-item">
      <div className="agent-item-h">
        <button className="btn ghost icon" onClick={onBack} aria-label="Назад к запросам"><ArrowLeft size={16} /></button>
        <div className="grow">
          <h2>{c.title} <span className="pill c-gray">{ACTION[c.action]}</span> <span className={`pill ${STATE[c.status][1]}`}>{STATE[c.status][0]}</span></h2>
          <div className="small muted">{nameOf(c.author_id)} · {fmt(c.created_at)}{c.slug ? <> · <code>{c.slug}</code></> : ''}</div>
        </div>
      </div>
      <div className="card agent-form">
        <div><span className="small muted">Зачем</span><p className="bot-text">{c.reason}</p></div>
        {c.reviewed_at && <div><span className="small muted">Решение · {nameOf(c.reviewer_id)} · {fmt(c.reviewed_at)}</span><p className="bot-text">{c.review_comment || <span className="muted">без комментария</span>}</p></div>}
        {c.status === 'approved' && (
          <div className="agent-apply">
            {c.applied_at ? <span><CircleCheck size={15} /> Внесено в агента · {nameOf(c.applied_by)} · {fmt(c.applied_at)}</span> : <span><Clock size={15} /> Принято на сайте, в агента ещё не внесено</span>}
            {c.kind === 'skill' && c.action !== 'archive' && <button className="btn sm" onClick={() => download(`${c.slug}.md`, skillFile(file))}><Download size={14} /> SKILL.md</button>}
            {isManager && <button className="btn sm" disabled={busy} onClick={() => rpc('agent_mark_applied', { p_id: c.id, p_applied: !c.applied_at }, c.applied_at ? 'Отметка снята' : 'Отмечено: внесено в агента')}>{c.applied_at ? <><Undo2 size={14} /> Снять отметку</> : <><Check size={14} /> Внесено в агента</>}</button>}
          </div>
        )}
      </div>
      {stale && <div className="bot-warn" role="status">Навык уже изменили после отправки запроса (версия {c.base_version} → {it.version}). Сравнение ниже — с текущим текстом.</div>}
      {c.action !== 'archive' && (
        <div className="card agent-form">
          <div className="seg agent-mode" role="radiogroup" aria-label="Вид">
            {[...(c.action === 'create' ? [] : [['diff', 'Что изменится']]), ['preview', 'Новый текст']].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}
          </div>
          {c.description && c.kind === 'skill' && (!it || it.description !== c.description) && <p className="agent-desc"><span className="small muted">Описание: </span>{c.description}</p>}
          {mode === 'diff' ? (c.status === 'pending' ? <Diff a={base} b={c.body} /> : c.prev_body != null ? <Diff a={c.prev_body} b={c.body} /> : <Diff a={base} b={c.body} />) : <div className="agent-md agent-preview"><Markdown text={c.body} /></div>}
          {mode === 'diff' && c.status !== 'pending' && c.prev_body == null && <p className="small muted">Сравнение с текущим текстом навыка.</p>}
        </div>
      )}
      {c.action === 'archive' && <div className="card agent-form"><p>Просят убрать навык «{it?.title || c.title}» из списка.</p></div>}
      {c.status === 'pending' && (isManager || c.author_id === meId) && (
        <div className="card agent-form">
          {isManager && <label>Комментарий автору<textarea rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Необязательно для «Принять», желательно для «Отклонить»" /></label>}
          <div className="row wrap" style={{ gap: 8 }}>
            {isManager && <button className="btn primary" disabled={busy} onClick={() => setAsk('yes')}><Check size={15} /> Принять</button>}
            {isManager && <button className="btn" disabled={busy} onClick={() => setAsk('no')}><X size={15} /> Отклонить</button>}
            {c.kind === 'skill' && c.action !== 'archive' && onTest && <button className="btn" disabled={busy} onClick={onTest}><FlaskConical size={15} /> Проверить в песочнице</button>}
            {c.author_id === meId && <button className="btn ghost" disabled={busy} onClick={() => rpc('agent_withdraw', { p_id: c.id }, 'Запрос отозван')}><Undo2 size={15} /> Отозвать</button>}
          </div>
        </div>
      )}
      {ask && (
        <Dialog title={ask === 'yes' ? 'Принять изменение?' : 'Отклонить изменение?'} onClose={() => !busy && setAsk(null)}>
          <p>{ask === 'yes' ? 'Текст на сайте станет текущим. В самого агента его нужно внести отдельно, потом отметьте «Внесено в агента».' : 'Автор получит уведомление с вашим комментарием.'}</p>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn ghost" onClick={() => setAsk(null)} disabled={busy}>Отмена</button>
            <button className="btn primary" disabled={busy} onClick={() => rpc('agent_review', { p_id: c.id, p_approve: ask === 'yes', p_comment: comment }, ask === 'yes' ? 'Изменение принято' : 'Изменение отклонено')}>{ask === 'yes' ? 'Принять' : 'Отклонить'}</button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
