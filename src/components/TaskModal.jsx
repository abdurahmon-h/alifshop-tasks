import { useEffect, useState } from 'react'
import { supabase, notify } from '../supabase.js'
import { useApp } from '../store.js'
import { STATUSES, STATUS_LABEL, PRIORITIES, fmtDateTime } from '../constants.js'
import { changeStatus } from '../statusChange.js'
import ProductsEditor from './ProductsEditor.jsx'
import AssigneePicker from './AssigneePicker.jsx'
import ReasonDialog from './ReasonDialog.jsx'

const HISTORY = {
  created: () => 'создал(а) заявку',
  status: (d) => `статус: ${STATUS_LABEL[d.from] || d.from} → ${STATUS_LABEL[d.to] || d.to}${d.reason && d.to === 'not_done' ? ` (${d.reason})` : ''}`,
  assigned: (d, nameOf) => `назначил(а) ${nameOf(d.user_id)}`,
  unassigned: (d, nameOf) => `снял(а) ${nameOf(d.user_id)}`,
  returned_to_queue: () => 'вернул(а) в очередь',
}

export default function TaskModal({ id, onClose }) {
  const { me, types, teams, nameOf, refresh } = useApp()
  const [task, setTask] = useState(null)
  const [form, setForm] = useState(null)
  const [assignees, setAssignees] = useState([])
  const [products, setProducts] = useState([])
  const [comments, setComments] = useState([])
  const [history, setHistory] = useState([])
  const [comment, setComment] = useState('')
  const [labelInput, setLabelInput] = useState('')
  const [askReason, setAskReason] = useState(false)
  const [msg, setMsg] = useState('')
  const [notFound, setNotFound] = useState(false)

  const load = async () => {
    const [t, a, p, c, h] = await Promise.all([
      supabase.from('tasks').select('*').eq('id', id).maybeSingle(),
      supabase.from('task_assignees').select('user_id').eq('task_id', id),
      supabase.from('task_products').select('*').eq('task_id', id).order('id'),
      supabase.from('task_comments').select('*').eq('task_id', id).order('created_at'),
      supabase.from('task_history').select('*').eq('task_id', id).order('created_at'),
    ])
    if (!t.data) return setNotFound(true)
    setTask(t.data)
    setForm(t.data)
    setAssignees((a.data || []).map((x) => x.user_id))
    setProducts(p.data || [])
    setComments(c.data || [])
    setHistory(h.data || [])
  }
  useEffect(() => {
    load()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (notFound)
    return (
      <div className="overlay" onClick={onClose}>
        <div className="card modal" onClick={(e) => e.stopPropagation()}>Задача не найдена или нет доступа.</div>
      </div>
    )
  if (!task) return <div className="overlay"><div className="card modal">Загрузка…</div></div>

  const isManager = me.role === 'manager'
  const isAssignee = assignees.includes(me.id)
  const isAuthorInQueue = task.created_by === me.id && task.in_queue
  const canEdit = isManager || isAuthorInQueue
  const canWork = isManager || isAssignee
  const type = types.find((t) => t.id === Number(form.type_id))
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  const saveFields = async () => {
    setMsg('')
    const patch = {}
    if (canEdit) {
      Object.assign(patch, {
        title: form.title, type_id: Number(form.type_id) || null, partner: form.partner || null, category: form.category || null,
        description: form.description || null, models_count: form.models_count ? Number(form.models_count) : null,
        new_category: form.new_category, due_date: form.due_date || null,
      })
      if (isManager) Object.assign(patch, { priority: form.priority, team_id: form.team_id ? Number(form.team_id) : null })
    }
    if (canWork) patch.labels = form.labels
    if (Object.keys(patch).length) {
      const { error } = await supabase.from('tasks').update(patch).eq('id', id)
      if (error) return setMsg('Ошибка: ' + error.message)
    }
    if (type?.has_products && (canWork || isAuthorInQueue)) {
      const keep = products.filter((p) => p.name.trim() || p.sku?.trim())
      const oldIds = (await supabase.from('task_products').select('id').eq('task_id', id)).data?.map((x) => x.id) || []
      const removed = oldIds.filter((x) => !keep.some((p) => p.id === x))
      if (removed.length) await supabase.from('task_products').delete().in('id', removed)
      for (const p of keep.filter((p) => p.id))
        await supabase.from('task_products').update({ name: p.name, sku: p.sku || null, added: p.added }).eq('id', p.id)
      const fresh = keep.filter((p) => !p.id)
      if (fresh.length)
        await supabase.from('task_products').insert(fresh.map((p) => ({ task_id: id, name: p.name, sku: p.sku || null, added: p.added, created_by: me.id })))
    }
    setMsg('Сохранено')
    await load()
    refresh()
  }

  const saveAssignees = async (next) => {
    const added = next.filter((x) => !assignees.includes(x))
    const removed = assignees.filter((x) => !next.includes(x))
    if (removed.length) await supabase.from('task_assignees').delete().eq('task_id', id).in('user_id', removed)
    if (added.length) {
      const { error } = await supabase.from('task_assignees').insert(added.map((u) => ({ task_id: id, user_id: u, assigned_by: me.id })))
      if (error) return setMsg('Ошибка: ' + error.message)
      notify('assigned', id, { userIds: added })
    }
    await load()
    refresh()
  }

  const setStatus = async (status, reason, comment) => {
    if (status === 'not_done' && !reason) return setAskReason(true)
    try {
      await changeStatus(task, status, reason, comment)
      await load()
      refresh()
    } catch (e) {
      setMsg('Ошибка: ' + e.message)
    }
  }

  const backToQueue = async () => {
    await supabase.from('task_assignees').delete().eq('task_id', id)
    await supabase.from('tasks').update({ in_queue: true, status: 'new', reason: null, reason_comment: null, assigned_at: null }).eq('id', id)
    await load()
    refresh()
  }

  const remove = async () => {
    if (!confirm('Удалить задачу без возможности восстановления?')) return
    const { error } = await supabase.from('tasks').delete().eq('id', id)
    if (error) return setMsg('Ошибка: ' + error.message)
    refresh()
    onClose()
  }

  const addComment = async () => {
    if (!comment.trim()) return
    const { error } = await supabase.from('task_comments').insert({ task_id: id, author_id: me.id, body: comment.trim() })
    if (error) return setMsg('Ошибка: ' + error.message)
    setComment('')
    load()
  }

  const addLabel = () => {
    const l = labelInput.trim()
    if (l && !form.labels.includes(l)) setForm({ ...form, labels: [...form.labels, l] })
    setLabelInput('')
  }

  const feed = [
    ...comments.map((c) => ({ at: c.created_at, who: c.author_id, text: c.body, kind: 'comment' })),
    ...history.map((h) => ({ at: h.created_at, who: h.actor_id, text: (HISTORY[h.action] || (() => h.action))(h.details || {}, nameOf), kind: 'history' })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at))

  return (
    <div className="overlay" onClick={onClose}>
      <div className="card modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="muted">№{task.id}{task.legacy ? ' · из старой таблицы' : ''}</span>
            <span className={`badge st-${task.status}`}>{task.in_queue && task.status === 'new' ? 'В очереди' : STATUS_LABEL[task.status]}</span>
          </div>
          <button className="icon" onClick={onClose}>×</button>
        </div>

        <input className="title-input" value={form.title} disabled={!canEdit} onChange={set('title')} />

        <div className="grid3">
          <label>
            Тип
            <select value={form.type_id || ''} disabled={!canEdit} onChange={set('type_id')}>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <label>
            Партнёр
            <input value={form.partner || ''} disabled={!canEdit} onChange={set('partner')} list="partners" />
          </label>
          <label>
            Категория товара
            <input value={form.category || ''} disabled={!canEdit} onChange={set('category')} />
          </label>
          <label>
            Приоритет
            <select value={form.priority} disabled={!isManager} onChange={set('priority')}>
              {PRIORITIES.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          <label>
            Срок
            <input type="date" value={form.due_date || ''} disabled={!canEdit} onChange={set('due_date')} />
          </label>
          <label>
            Кол-во моделей
            <input type="number" value={form.models_count ?? ''} disabled={!canEdit} onChange={set('models_count')} />
          </label>
          <label>
            Команда
            <select value={form.team_id || ''} disabled={!isManager} onChange={set('team_id')}>
              <option value="">—</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <div>
            <div className="label">Автор</div>
            <div>{task.legacy ? '—' : nameOf(task.created_by)}</div>
            <div className="small muted">{fmtDateTime(task.created_at)}</div>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.new_category} disabled={!canEdit} onChange={set('new_category')} /> Нужна новая категория
          </label>
        </div>

        <label>
          Описание
          <textarea rows={3} value={form.description || ''} disabled={!canEdit} onChange={set('description')} />
        </label>

        <div className="section">
          <div className="label">Ответственные</div>
          {task.legacy && task.legacy_assignee && <div className="small muted">В старой таблице: {task.legacy_assignee}</div>}
          <AssigneePicker value={assignees} onChange={saveAssignees} disabled={!isManager} />
        </div>

        <div className="section">
          <div className="label">Мои категории (метки)</div>
          <div className="assignees">
            {(form.labels || []).map((l) => (
              <span key={l} className="chip blue">
                {l}
                {canWork && <button type="button" onClick={() => setForm({ ...form, labels: form.labels.filter((x) => x !== l) })}>×</button>}
              </span>
            ))}
            {canWork && (
              <input className="small-input" placeholder="+ метка, Enter" value={labelInput} onChange={(e) => setLabelInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addLabel())} onBlur={addLabel} />
            )}
          </div>
        </div>

        {type?.has_products && (
          <ProductsEditor rows={products} onChange={setProducts} readOnly={!(canWork || isAuthorInQueue)} />
        )}

        {(canEdit || canWork) && (
          <div className="row">
            <button className="primary" onClick={saveFields}>Сохранить изменения</button>
            {msg && <span className={msg.startsWith('Ошибка') ? 'error-text' : 'ok-text'}>{msg}</span>}
          </div>
        )}

        {canWork && !task.in_queue && (
          <div className="section">
            <div className="label">Статус</div>
            <div className="row wrap">
              {STATUSES.map((s) => (
                <button key={s.id} className={task.status === s.id ? `badge-btn st-${s.id} on` : 'badge-btn'} onClick={() => task.status !== s.id && setStatus(s.id)}>
                  {s.label}
                </button>
              ))}
            </div>
            {task.status === 'not_done' && (
              <div className="small error-text">
                Причина: {task.reason}
                {task.reason_comment ? ` — ${task.reason_comment}` : ''}
              </div>
            )}
          </div>
        )}
        {!canWork && task.status === 'not_done' && <div className="small error-text">Причина: {task.reason} {task.reason_comment}</div>}

        {isManager && (
          <div className="row">
            {!task.in_queue && <button onClick={backToQueue}>Вернуть в очередь</button>}
            <button className="danger" onClick={remove}>Удалить</button>
          </div>
        )}
        {!isManager && isAuthorInQueue && (
          <div className="row">
            <button className="danger" onClick={remove}>Отозвать заявку</button>
          </div>
        )}

        <div className="section">
          <div className="label">Комментарии и история</div>
          <div className="feed">
            {feed.map((f, i) => (
              <div key={i} className={`feed-item ${f.kind}`}>
                <b>{nameOf(f.who)}</b> <span className="muted small">{fmtDateTime(f.at)}</span>
                <div>{f.text}</div>
              </div>
            ))}
          </div>
          <div className="row">
            <textarea rows={2} placeholder="Комментарий" value={comment} onChange={(e) => setComment(e.target.value)} />
            <button onClick={addComment}>Отправить</button>
          </div>
        </div>
      </div>
      {askReason && (
        <ReasonDialog
          onCancel={() => setAskReason(false)}
          onSave={(r, c) => {
            setAskReason(false)
            setStatus('not_done', r, c)
          }}
        />
      )}
    </div>
  )
}
