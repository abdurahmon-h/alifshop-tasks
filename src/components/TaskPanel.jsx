import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { X, Maximize2, Minimize2, Link2, MoreHorizontal, Trash2, Undo2, CircleDot, Users, Tag, Flag, Store, FolderTree, Calendar, Hash, Layers, UserPen, Clock, Plus, ListChecks, MessageSquare, Receipt, Phone, Archive, ArchiveRestore, BellRing } from 'lucide-react'
import { supabase, notify } from '../supabase.js'
import { useApp } from '../store.js'
import { STATUSES, STATUS_LABEL, STATUS_VIEW, statusKey, PRIORITIES, PRIORITY_COLOR, fmtDateTime, typeIcon, typeColor, ago, isCaseType } from '../constants.js'
import { changeStatus } from '../statusChange.js'
import ProductsEditor from './ProductsEditor.jsx'
import TaskFiles from './TaskFiles.jsx'
import { RequestBanner } from './Requests.jsx'
import Reminders from './Reminders.jsx'
import { TaskNotes } from './Notes.jsx'
import ReasonDialog from './ReasonDialog.jsx'
import { Avatar, PeoplePicker, OptionPicker, Popover, Dialog, TypeMark, PartnerInput } from './ui.jsx'
import shops from '../shops.json'
import { CONTENT_GROUPS } from '../pages/NewRequest.jsx'

const HISTORY = {
  created: () => 'создал(а) задачу',
  status: (d) => `сменил(а) статус: ${STATUS_LABEL[d.from] || d.from} → ${STATUS_LABEL[d.to] || d.to}${d.reason && d.to === 'not_done' ? ` (${d.reason})` : ''}`,
  assigned: (d, nameOf) => `назначил(а) ${nameOf(d.user_id)}`,
  unassigned: (d, nameOf) => `снял(а) ${nameOf(d.user_id)}`,
  request: (d, nameOf) => `предложил(а) задачу: ${nameOf(d.user_id)}`,
  request_yes: () => 'принял(а) задачу',
  request_no: (d) => `отклонил(а) задачу${d.comment ? `: ${d.comment}` : ''}`,
  request_cancel: () => 'отозвал(а) запрос, задача в общей очереди',
  returned_to_queue: () => 'вернул(а) в очередь',
  bin: (d) => (d.to === 'archive' ? 'перенёс(ла) в архив' : d.to === 'trash' ? 'переместил(а) в корзину' : 'восстановил(а) задачу'),
}

// Задача открывается справа, как страница в Notion. Все поля сохраняются сразу.
export default function TaskPanel({ id, onClose }) {
  const { me, types, teams, nameOf, refresh, toast, version } = useApp()
  const [task, setTask] = useState(null)
  const [form, setForm] = useState(null)
  const [assignees, setAssignees] = useState([])
  const [products, setProducts] = useState([])
  const productsQueue = useRef(Promise.resolve())
  const [checklist, setChecklist] = useState([])
  const [comments, setComments] = useState([])
  const [history, setHistory] = useState([])
  const [comment, setComment] = useState('')
  const [newCheck, setNewCheck] = useState('')
  const [labelInput, setLabelInput] = useState('')
  const [askReason, setAskReason] = useState(false)
  const [askDelete, setAskDelete] = useState(false)
  const [saved, setSaved] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const titleRef = useRef(null)

  const load = useCallback(async () => {
    const [t, a, p, cl, c, h] = await Promise.all([
      supabase.from('tasks').select('*').eq('id', id).maybeSingle(),
      supabase.from('task_assignees').select('user_id').eq('task_id', id),
      supabase.from('task_products').select('*').eq('task_id', id).order('sort', { nullsFirst: false }).order('id'),
      supabase.from('task_checklist').select('*').eq('task_id', id).order('sort').order('id'),
      supabase.from('task_comments').select('*').eq('task_id', id).order('created_at'),
      supabase.from('task_history').select('*').eq('task_id', id).order('created_at'),
    ])
    if (!t.data) return setNotFound(true)
    setTask(t.data)
    setForm(t.data)
    setAssignees((a.data || []).map((x) => x.user_id))
    setProducts(p.data || [])
    setChecklist(cl.data || [])
    setComments(c.data || [])
    setHistory(h.data || [])
  }, [id])

  useEffect(() => {
    setTask(null)
    setNotFound(false)
    load()
  }, [id, load])
  // чужие изменения в реальном времени: перечитываем, только если ничего не редактируем
  useEffect(() => {
    if (task && !document.activeElement?.closest?.('.peek')) load()
  }, [version]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && !askReason && !askDelete && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose, askReason, askDelete])

  useEffect(() => {
    const el = titleRef.current
    if (!el) return
    const fit = () => ((el.style.height = 'auto'), (el.style.height = el.scrollHeight + 'px'))
    fit()
    // шрифт и ширина панели меняются после первого показа — пересчитываем высоту
    document.fonts?.ready.then(fit)
    let w = el.clientWidth
    const ro = new ResizeObserver(() => el.clientWidth !== w && ((w = el.clientWidth), fit()))
    ro.observe(el)
    return () => ro.disconnect()
  }, [form?.title, task?.id])

  const flash = () => {
    setSaved('Сохранено')
    clearTimeout(window.__savedT)
    window.__savedT = setTimeout(() => setSaved(''), 1500)
  }
  const fail = (e) => {
    toast('Не сохранилось: ' + (e.message || e), true)
    load()
  }

  if (notFound)
    return (
      <Shell onClose={onClose}>
        <div className="empty">Задача не найдена или у вас нет доступа.</div>
      </Shell>
    )
  if (!task) return <Shell onClose={onClose}><div className="empty">Загрузка…</div></Shell>

  const isManager = me.role === 'manager'
  const isAssignee = assignees.includes(me.id)
  const isAuthorInQueue = task.created_by === me.id && task.in_queue
  const canBin = isManager || isAssignee || task.created_by === me.id
  const canPurge = isManager || task.created_by === me.id
  const type = types.find((t) => t.id === Number(form.type_id))
  const isCase = isCaseType(type)
  // ОРП ведёт кейсы и жалобы наравне с исполнителем
  const orpCase = me.role === 'requester' && isCaseType(types.find((t) => t.id === task.type_id))
  // исполнители могут править поля любой задачи, статус — только свои
  const canEdit = isManager || me.role === 'executor' || isAssignee || isAuthorInQueue || orpCase
  const canWork = isManager || isAssignee || orpCase
  // назначать ответственных могут руководитель и исполнители
  const canAssign = isManager || me.role === 'executor'
  const showContent = type?.has_products || CONTENT_GROUPS.includes(type?.grp) || task.category || task.new_category

  // Сохранить поля задачи сразу
  const save = async (patch) => {
    const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => (task[k] ?? null) !== (v ?? null)))
    if (!Object.keys(changed).length) return
    setTask({ ...task, ...changed })
    setForm((f) => ({ ...f, ...changed }))
    const { error } = await supabase.from('tasks').update(changed).eq('id', id)
    if (error) return fail(error)
    flash()
    refresh()
  }
  const setField = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const blurSave = (k, transform = (v) => (v === '' ? null : v)) => () => save({ [k]: transform(form[k]) })

  const saveAssignees = async (next) => {
    const added = next.filter((x) => !assignees.includes(x))
    const removed = assignees.filter((x) => !next.includes(x))
    setAssignees(next)
    if (removed.length) {
      const { error } = await supabase.from('task_assignees').delete().eq('task_id', id).in('user_id', removed)
      if (error) return fail(error)
    }
    if (added.length) {
      const { error } = await supabase.from('task_assignees').insert(added.map((u) => ({ task_id: id, user_id: u, assigned_by: me.id })))
      if (error) return fail(error)
      notify('assigned', id, { userIds: added.filter((u) => u !== me.id) })
    }
    flash()
    await load()
    refresh()
  }

  const setStatus = async (status, reason, reasonComment) => {
    if (status === 'not_done' && !reason) return setAskReason(true)
    try {
      await changeStatus(task, status, reason, reasonComment)
      flash()
      await load()
      refresh()
    } catch (e) {
      fail(e)
    }
  }

  // Товары: сравниваем с базой и сохраняем разницу (по очереди, чтобы не задвоить строки)
  const saveProducts = (rows) => {
    productsQueue.current = productsQueue.current.then(() => saveProductsNow(rows))
    return productsQueue.current
  }
  const saveProductsNow = async (rows) => {
    // пустые строки тоже храним: их добавляют заранее, чтобы потом вставить товары
    const keep = rows
    const { data: old } = await supabase.from('task_products').select('*').eq('task_id', id)
    const removed = (old || []).filter((o) => !keep.some((p) => p.id === o.id)).map((o) => o.id)
    try {
      if (removed.length) check(await supabase.from('task_products').delete().in('id', removed))
      for (const [i, p] of keep.entries()) {
        if (!p.id) continue
        const o = (old || []).find((x) => x.id === p.id)
        if (o && (o.name !== p.name || (o.sku || '') !== (p.sku || '') || o.added !== p.added || o.sort !== i))
          check(await supabase.from('task_products').update({ name: p.name, sku: p.sku || null, added: p.added, sort: i }).eq('id', p.id))
      }
      const fresh = keep.map((p, i) => ({ p, i })).filter(({ p }) => !p.id)
      if (fresh.length) {
        const { data: ins, error } = await supabase.from('task_products')
          .insert(fresh.map(({ p, i }) => ({ task_id: id, name: p.name, sku: p.sku || null, added: p.added, sort: i, created_by: me.id }))).select('id')
        if (error) throw error
        // запоминаем id новых строк, чтобы следующее сохранение их не задвоило
        fresh.forEach(({ p }, j) => { p.id = ins?.[j]?.id })
      }
      const { data } = await supabase.from('task_products').select('*').eq('task_id', id).order('sort', { nullsFirst: false }).order('id')
      // подмешиваем id и служебные поля, но не трогаем то, что человек успел напечатать
      const byId = new Map((data || []).map((d) => [d.id, d]))
      setProducts((cur) => cur.map((r) => {
        const d = r.id && byId.get(r.id)
        return d ? { ...d, name: r.name, sku: r.sku, added: r.added, _k: r._k } : r
      }))
      flash()
    } catch (e) {
      fail(e)
    }
  }
  const onProducts = (rows, commit) => {
    setProducts(rows)
    if (commit) saveProducts(rows)
  }

  // Чек-лист
  const addCheck = async () => {
    const body = newCheck.trim()
    if (!body) return
    setNewCheck('')
    const { data, error } = await supabase.from('task_checklist').insert({ task_id: id, body, sort: checklist.length, created_by: me.id }).select().single()
    if (error) return fail(error)
    setChecklist([...checklist, data])
    refresh()
  }
  const updCheck = async (item, patch) => {
    setChecklist(checklist.map((c) => (c.id === item.id ? { ...c, ...patch } : c)))
    const { error } = await supabase.from('task_checklist').update(patch).eq('id', item.id)
    if (error) return fail(error)
    refresh()
  }
  const delCheck = async (item) => {
    setChecklist(checklist.filter((c) => c.id !== item.id))
    const { error } = await supabase.from('task_checklist').delete().eq('id', item.id)
    if (error) return fail(error)
    refresh()
  }

  const addComment = async () => {
    const body = comment.trim()
    if (!body) return
    setComment('')
    const { error } = await supabase.from('task_comments').insert({ task_id: id, author_id: me.id, body })
    if (error) return fail(error)
    load()
    refresh()
  }
  const delComment = async (c) => {
    const { error } = await supabase.from('task_comments').delete().eq('id', c.id)
    if (error) return fail(error)
    load()
    refresh()
  }

  const addLabel = () => {
    const l = labelInput.trim()
    setLabelInput('')
    if (l && !(task.labels || []).includes(l)) save({ labels: [...(task.labels || []), l] })
  }

  const backToQueue = async () => {
    try {
      check(await supabase.from('task_assignees').delete().eq('task_id', id))
      check(await supabase.from('tasks').update({ in_queue: true, status: 'new', reason: null, reason_comment: null, assigned_at: null }).eq('id', id))
      toast('Задача возвращена в очередь')
      await load()
      refresh()
    } catch (e) {
      fail(e)
    }
  }

  const moveBin = async (target) => {
    const { error } = await supabase.rpc('set_task_bin', { task_id: id, target })
    if (error) return fail(error)
    toast(target === 'archive' ? `Задача №${id} в архиве` : target === 'trash' ? `Задача №${id} в корзине` : `Задача №${id} восстановлена`)
    refresh()
    if (target) onClose()
    else load()
  }

  const remove = async () => {
    const { error } = await supabase.rpc('purge_task', { task_id: id })
    if (error) return fail(error)
    toast(`Задача №${id} удалена навсегда`)
    refresh()
    onClose()
  }

  const copyLink = () => {
    const url = `${location.origin}${location.pathname}#task/${id}`
    navigator.clipboard?.writeText(url).then(() => toast('Ссылка скопирована'), () => toast(url))
  }

  const statusOptions = [
    ...(task.request_state ? [{ id: '__request', label: STATUS_VIEW[statusKey(task)], cls: `st-${statusKey(task)}`, dot: true }] : []),
    ...(task.in_queue ? [{ id: '__queue', label: 'В очереди', cls: 'st-queue', dot: true }] : []),
    ...STATUSES.map((s) => ({ id: s.id, label: s.label, cls: `st-${s.id}`, dot: true })),
  ]
  const feed = [
    ...comments.map((c) => ({ at: c.created_at, who: c.author_id, kind: 'comment', c })),
    ...(showHistory ? history.map((h) => ({ at: h.created_at, who: h.actor_id, kind: 'history', text: (HISTORY[h.action] || (() => h.action))(h.details || {}, nameOf) })) : []),
  ].sort((a, b) => new Date(a.at) - new Date(b.at))
  const checkDone = checklist.filter((c) => c.done).length

  return (
    <Shell
      onClose={onClose}
      crumb={<><TypeMark t={type} /> {type?.name || 'Задача'} · №{task.id}{task.legacy ? ' · из старой таблицы' : ''}</>}
      saved={saved}
      actions={
        <>
          <button className="btn ghost icon sm" title="Скопировать ссылку" onClick={copyLink}><Link2 size={16} /></button>
          {canBin && (
            <Popover right trigger={<button className="btn ghost icon sm" title="Ещё"><MoreHorizontal size={16} /></button>}>
              {(close) => (
                <>
                  {isManager && !task.in_queue && !task.bin && (
                    <button className="pop-item" onClick={() => (close(), backToQueue())}><Undo2 size={15} /> Вернуть в очередь</button>
                  )}
                  {task.bin ? (
                    <button className="pop-item" onClick={() => (close(), moveBin(null))}><ArchiveRestore size={15} /> Восстановить</button>
                  ) : (
                    <button className="pop-item" onClick={() => (close(), moveBin('archive'))}><Archive size={15} /> В архив</button>
                  )}
                  {task.bin !== 'trash' && (
                    <button className="pop-item" style={{ color: 'var(--red)' }} onClick={() => (close(), moveBin('trash'))}><Trash2 size={15} /> В корзину</button>
                  )}
                  {task.bin === 'trash' && canPurge && (
                    <button className="pop-item" style={{ color: 'var(--red)' }} onClick={() => (close(), setAskDelete(true))}><Trash2 size={15} /> Удалить навсегда</button>
                  )}
                </>
              )}
            </Popover>
          )}
        </>
      }
    >
      {task.bin && (
        <div className={`bin-banner ${task.bin}`}>
          {task.bin === 'trash' ? <Trash2 size={15} /> : <Archive size={15} />}
          <span>{task.bin === 'trash' ? 'Задача в корзине.' : 'Задача в архиве.'} Её не видно на доске и в очереди.</span>
          {canBin && <button className="btn sm" onClick={() => moveBin(null)}><ArchiveRestore size={14} /> Восстановить</button>}
          {task.bin === 'trash' && canPurge && <button className="btn sm danger-text" onClick={() => setAskDelete(true)}>Удалить навсегда</button>}
        </div>
      )}
      <RequestBanner task={task} onChange={load} />
      <div className="page-icon"><TypeMark t={type} /></div>
      <textarea
        ref={titleRef}
        rows={1}
        className="title-edit"
        value={form.title}
        disabled={!canEdit}
        onChange={setField('title')}
        onBlur={() => (form.title.trim() ? save({ title: form.title.trim() }) : setForm({ ...form, title: task.title }))}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.target.blur())}
      />

      <div className="props">
        <Prop icon={CircleDot} name="Статус">
          <OptionPicker
            value={task.request_state ? '__request' : task.in_queue && task.status === 'new' ? '__queue' : task.status === 'postponed' ? 'new' : task.status}
            options={statusOptions.filter((o) => o.id !== '__queue' || task.in_queue)}
            disabled={!canWork || !!task.request_state || (task.in_queue && !isManager)}
            onChange={(v) => v !== '__queue' && setStatus(v)}
          />
          {task.status === 'postponed' && <span className="pill st-postponed">Отложена{task.postponed_until ? ` до ${new Date(task.postponed_until).toLocaleDateString('ru-RU')}` : ''}</span>}
          {task.in_queue && canWork && <span className="faint small">{canAssign ? 'назначьте ответственного, чтобы начать' : ''}</span>}
        </Prop>
        {task.status === 'not_done' && (
          <Prop icon={X} name="Причина">
            <span className="error-text">{task.reason}{task.reason_comment ? ` — ${task.reason_comment}` : ''}</span>
          </Prop>
        )}
        <Prop icon={Users} name="Ответственные" editable={canAssign}>
          <PeoplePicker value={assignees} onChange={saveAssignees} disabled={!canAssign} />
          {task.legacy_assignee && <span className="faint small">в старой таблице: {task.legacy_assignee}</span>}
        </Prop>
        <Prop icon={Tag} name="Тип" editable={canEdit}>
          <OptionPicker
            value={Number(form.type_id) || null}
            options={types.filter((t) => t.active !== false || t.id === Number(form.type_id)).map((t) => ({ id: t.id, label: `${t.name}`, cls: `c-${typeColor(t)}` }))}
            disabled={!canEdit}
            onChange={(v) => save({ type_id: v })}
          />
        </Prop>
        <Prop icon={Flag} name="Приоритет" editable={isManager}>
          <OptionPicker
            value={task.priority}
            options={PRIORITIES.map((p) => ({ id: p.id, label: p.label, cls: `c-${PRIORITY_COLOR[p.id]}` }))}
            disabled={!isManager}
            onChange={(v) => save({ priority: v })}
          />
        </Prop>
        <Prop icon={Calendar} name="Срок" editable={canEdit}>
          <input type="date" value={form.due_date || ''} disabled={!canEdit} onChange={(e) => save({ due_date: e.target.value || null })} />
        </Prop>
        <Prop icon={Store} name="Партнёр" editable={canEdit}>
          <PartnerInput shops={shops} value={form.partner || ''} disabled={!canEdit} onChange={setField('partner')} onBlur={blurSave('partner', (v) => v?.trim() || null)} placeholder="Пусто" />
          {task.lead_id && <a className="link small ld-from" href={`#leads/${task.lead_id}`} onClick={onClose}>Карточка будущего партнёра</a>}
        </Prop>
        {(isCase || task.order_no) && (
          <Prop icon={Receipt} name="Номер заказа" editable={canEdit}>
            <input value={form.order_no || ''} disabled={!canEdit} onChange={setField('order_no')} onBlur={blurSave('order_no', (v) => v?.trim() || null)} placeholder="Пусто" />
          </Prop>
        )}
        {(isCase || task.contact) && (
          <Prop icon={Phone} name="Контакт клиента" editable={canEdit}>
            <input value={form.contact || ''} disabled={!canEdit} onChange={setField('contact')} onBlur={blurSave('contact', (v) => v?.trim() || null)} placeholder="Пусто" />
          </Prop>
        )}
        {showContent && (
          <Prop icon={FolderTree} name="Категория товара" editable={canEdit}>
            <input value={form.category || ''} disabled={!canEdit} onChange={setField('category')} onBlur={blurSave('category', (v) => v?.trim() || null)} placeholder="Пусто" />
          </Prop>
        )}
        {type?.has_products && (
          <Prop icon={Hash} name="Кол-во моделей" editable={canEdit}>
            <input type="number" min="0" value={form.models_count ?? ''} disabled={!canEdit} onChange={setField('models_count')} onBlur={blurSave('models_count', (v) => (v === '' || v == null ? null : Number(v)))} placeholder="Пусто" />
          </Prop>
        )}
        {showContent && (
          <Prop icon={Plus} name="Новая категория" editable={canEdit}>
            <label className="check"><input type="checkbox" checked={!!form.new_category} disabled={!canEdit} onChange={(e) => save({ new_category: e.target.checked })} /> нужна</label>
          </Prop>
        )}
        <Prop icon={Layers} name="Команда" editable={isManager}>
          <OptionPicker
            value={task.team_id || null}
            options={[{ id: null, label: '—' }, ...teams.map((t) => ({ id: t.id, label: t.name, cls: 'c-gray' }))]}
            disabled={!isManager}
            onChange={(v) => save({ team_id: v })}
          />
        </Prop>
        <Prop icon={Tag} name="Метки" editable={canWork}>
          {(task.labels || []).map((l) => (
            <span key={l} className="pill c-blue">
              {l}
              {canWork && <button className="link" style={{ color: 'inherit' }} onClick={() => save({ labels: task.labels.filter((x) => x !== l) })}>×</button>}
            </span>
          ))}
          {canWork ? (
            <input style={{ width: 140 }} placeholder={(task.labels || []).length ? '+ метка' : 'Пусто'} value={labelInput} onChange={(e) => setLabelInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addLabel())} onBlur={addLabel} />
          ) : !(task.labels || []).length && <span className="empty-val">Пусто</span>}
        </Prop>
        <Prop icon={UserPen} name="Автор">
          {task.legacy ? <span className="faint">из старой таблицы</span> : <><Avatar id={task.created_by} /> {nameOf(task.created_by)}</>}
        </Prop>
        <Prop icon={Clock} name="Создана">
          <span className="muted">{fmtDateTime(task.created_at)}{task.closed_at ? ` · закрыта ${fmtDateTime(task.closed_at)}` : ''}</span>
        </Prop>
      </div>

      {isCase || task.lead_id ? (
        <div className="peek-sec">
          <div className="peek-sec-head"><BellRing size={16} /> Таймер и напоминания</div>
          {task.lead_id ? <Reminders leadId={task.lead_id} onChange={refresh} /> : <Reminders taskId={task.id} quiet={!!task.closed_at || !!task.bin} onChange={refresh} />}
        </div>
      ) : (
        <Reminders key={task.id} taskId={task.id} quiet={!!task.closed_at || !!task.bin} onChange={refresh} hideEmpty head={<><BellRing size={16} /> Таймер и напоминания</>} />
      )}

      <TaskNotes taskId={task.id} />

      <div className="peek-sec">
        <AutoGrowArea
          className="desc-edit"
          value={form.description || ''}
          disabled={!canEdit}
          onChange={setField('description')}
          onBlur={blurSave('description', (v) => v?.trim() || null)}
          placeholder={canEdit ? 'Описание, ссылки, детали задачи…' : 'Без описания'}
        />
      </div>

      <div className="peek-sec">
        <TaskFiles taskId={task.id} canUpload={canEdit || canWork || isAuthorInQueue} />
      </div>

      <div className="peek-sec">
        <div className="peek-sec-head"><ListChecks size={16} /> Чек-лист {checklist.length > 0 && <span className="count">{checkDone} из {checklist.length}</span>}</div>
        {checklist.length > 0 && <div className="progress" style={{ marginBottom: 8 }}><div style={{ width: `${(checkDone / checklist.length) * 100}%` }} /></div>}
        {checklist.map((c) => (
          <CheckItem key={c.id} item={c} disabled={!(canWork || isAuthorInQueue)} onChange={updCheck} onDelete={delCheck} />
        ))}
        {(canWork || isAuthorInQueue) && (
          <div className="check-item">
            <Plus size={15} className="faint" />
            <input placeholder="Добавить пункт и нажать Enter" value={newCheck} onChange={(e) => setNewCheck(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCheck())} onBlur={addCheck} />
          </div>
        )}
        {!checklist.length && !(canWork || isAuthorInQueue) && <div className="faint small">Пунктов нет</div>}
      </div>

      {(type?.has_products || products.length > 0) && (
        <div className="peek-sec">
          <ProductsEditor rows={products} onChange={onProducts} onBlur={() => saveProducts(products)} readOnly={!(canEdit)} />
        </div>
      )}

      <div className="peek-sec">
        <div className="peek-sec-head">
          <MessageSquare size={16} /> Обсуждение <span className="count">{comments.length || ''}</span>
          <span className="grow" />
          <button className="btn ghost sm" onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Скрыть историю' : 'Показать историю'}</button>
        </div>
        <div className="feed">
          {feed.map((f, i) =>
            f.kind === 'comment' ? (
              <div key={'c' + f.c.id} className="comment">
                <Avatar id={f.who} lg />
                <div className="comment-body">
                  <div className="meta"><b>{nameOf(f.who)}</b> <span title={fmtDateTime(f.at)}>{ago(f.at)}</span></div>
                  <div className="text">{f.c.body}</div>
                </div>
                {(f.who === me.id || isManager) && (
                  <button className="btn ghost icon sm" title="Удалить комментарий" onClick={() => delComment(f.c)}><Trash2 size={14} /></button>
                )}
              </div>
            ) : (
              <div key={'h' + i} className="hist">
                <span>•</span> <b style={{ fontWeight: 500 }}>{nameOf(f.who)}</b> {f.text} <span className="faint">{ago(f.at)}</span>
              </div>
            )
          )}
          {!feed.length && <div className="faint small">Пока без комментариев</div>}
        </div>
        <div className="composer">
          <Avatar id={me.id} lg />
          <div className="grow stack" style={{ gap: 6 }}>
            <textarea rows={2} placeholder="Написать комментарий… (Ctrl+Enter — отправить)" value={comment} onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (e.preventDefault(), addComment())} />
            {comment.trim() && <div className="row end"><button className="btn primary sm" onClick={addComment}>Отправить</button></div>}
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
      {askDelete && (
        <Dialog title="Удалить навсегда?" onClose={() => setAskDelete(false)}>
          <p style={{ margin: 0 }}>«{task.title}» будет удалена вместе с комментариями. Восстановить её не получится.</p>
          <div className="row end">
            <button className="btn" onClick={() => setAskDelete(false)}>Отмена</button>
            <button className="btn primary" style={{ background: 'var(--red)', borderColor: 'var(--red)' }} onClick={remove}>Удалить навсегда</button>
          </div>
        </Dialog>
      )}
    </Shell>
  )
}

const check = ({ error }) => {
  if (error) throw error
}

function Shell({ children, onClose, crumb, actions, saved }) {
  // Режим как в Notion: боковая панель или вся страница; выбор запоминается
  const [full, setFull] = useState(() => localStorage.getItem('peek') === 'full')
  const toggleFull = () => setFull((f) => (localStorage.setItem('peek', f ? 'side' : 'full'), !f))
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className={`peek${full ? ' full' : ''}`} role="dialog" aria-modal="true">
        <div className="peek-bar">
          <button className="btn ghost icon sm hide-mobile" onClick={toggleFull} title={full ? 'Открыть сбоку' : 'Открыть на всю страницу'}>
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <span className="crumb">{crumb}</span>
          {saved && <span className="saved-flag">{saved}</span>}
          {actions}
          <button className="btn ghost icon sm" onClick={onClose} title="Закрыть (Esc)"><X size={18} /></button>
        </div>
        <div className="peek-body"><div className="peek-inner">{children}</div></div>
      </aside>
    </>
  )
}

function Prop({ icon: Icon, name, children, editable }) {
  return (
    <div className="prop">
      <div className="prop-name"><Icon size={15} /> {name}</div>
      <div className={`prop-val${editable ? ' editable' : ''}`}>{children}</div>
    </div>
  )
}

function CheckItem({ item, disabled, onChange, onDelete }) {
  const [text, setText] = useState(item.body)
  useEffect(() => setText(item.body), [item.body])
  return (
    <div className={`check-item${item.done ? ' done' : ''}`}>
      <input type="checkbox" checked={item.done} disabled={disabled} onChange={(e) => onChange(item, { done: e.target.checked })} />
      <input value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() && text !== item.body && onChange(item, { body: text.trim() })}
        onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
      {!disabled && <button className="btn ghost icon sm" title="Удалить пункт" onClick={() => onDelete(item)}><X size={14} /></button>}
    </div>
  )
}

// Поле описания растёт по высоте текста: весь текст виден без прокрутки внутри поля
function AutoGrowArea(props) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px` }
    fit()
    let w = el.clientWidth
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit() } })
    ro.observe(el)
    return () => ro.disconnect()
  }, [props.value])
  return <textarea ref={ref} rows={3} {...props} />
}
