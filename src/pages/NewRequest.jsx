import { useMemo, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { supabase, notify } from '../supabase.js'
import { useApp } from '../store.js'
import { PRIORITIES, TYPE_GROUPS, typeIcon, isCaseType } from '../constants.js'
import { sendRequest } from '../lib/requests.js'
import ProductsEditor from '../components/ProductsEditor.jsx'
import { PeoplePicker, TypeMark, PartnerInput } from '../components/ui.jsx'
import shops from '../shops.json'

const empty = { title: '', order_no: '', contact: '', partner: '', category: '', description: '', models_count: '', new_category: false, priority: 'medium', due_date: '' }
export const CONTENT_GROUPS = ['Контент', 'Категории']

// Форма новой задачи. embedded — внутри окна (для сотрудников), иначе отдельная страница (для ОРП)
export default function NewRequest({ embedded, defaults = {}, onDone }) {
  const { me, types, teams, refresh, toast, openTask, nameOf } = useApp()
  const activeTypes = types.filter((t) => t.active !== false)
  const [form, setForm] = useState({ ...empty, type_id: defaults.type_id || activeTypes.find((t) => t.name === 'Другое')?.id || activeTypes[0]?.id || '' })
  const [products, setProducts] = useState([])
  const isManager = me.role === 'manager'
  const isExecutor = me.role === 'executor'
  // куда ставим: queue — в общую очередь, assign — сразу людям, ask — коллеге, он примет или отклонит
  const [target, setTarget] = useState(defaults.assignees?.length || isExecutor ? 'assign' : 'queue')
  const [assignees, setAssignees] = useState(defaults.assignees || (isExecutor ? [me.id] : []))
  const [askTo, setAskTo] = useState([])
  const [teamId, setTeamId] = useState(defaults.team_id || '')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')
  const type = useMemo(() => types.find((t) => t.id === Number(form.type_id)), [types, form.type_id])
  const showContent = type?.has_products || CONTENT_GROUPS.includes(type?.grp)
  const isCase = isCaseType(type)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  const groups = TYPE_GROUPS.map((g) => ({ g, list: activeTypes.filter((t) => (t.grp || 'Общее') === g) })).filter((x) => x.list.length)
  const other = activeTypes.filter((t) => !TYPE_GROUPS.includes(t.grp || 'Общее'))
  if (other.length) groups.push({ g: 'Другие', list: other })
  const [groupTab, setGroupTab] = useState(null)
  const curGroup = groupTab || groups.find((x) => x.list.some((t) => t.id === Number(form.type_id)))?.g || groups[0]?.g

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!form.title.trim() && !form.partner.trim()) return setError('Напишите название задачи')
    const direct = target === 'assign' && assignees.length > 0 && (isManager || (isExecutor && assignees.length === 1 && assignees[0] === me.id))
    if (target === 'assign' && !direct) return setError(isManager ? 'Выберите, кому назначить' : 'Исполнитель может назначить задачу только себе')
    if (target === 'ask' && !askTo.length) return setError('Выберите, кому отправить задачу')
    setBusy(true)
    const row = {
      title: form.title.trim() || `${type?.name || 'Задача'}: ${form.partner.trim()}`,
      type_id: Number(form.type_id) || null,
      partner: form.partner.trim() || null,
      category: showContent ? form.category.trim() || null : null,
      description: form.description.trim() || null,
      models_count: type?.has_products && form.models_count ? Number(form.models_count) : null,
      new_category: showContent ? form.new_category : false,
      due_date: form.due_date || null,
      ...(isCase ? { order_no: form.order_no.trim() || null, contact: form.contact.trim() || null } : {}),
      created_by: me.id,
      in_queue: true, // триггер снимет с очереди при назначении
      ...(isManager ? { priority: form.priority, team_id: teamId ? Number(teamId) : null } : {}),
    }
    const { data, error } = await supabase.from('tasks').insert(row).select('id').single()
    if (error) {
      setBusy(false)
      return setError('Не получилось создать: ' + error.message)
    }
    const rows = products.filter((p) => p.name.trim() || p.sku?.trim())
    if (type?.has_products && rows.length)
      await supabase.from('task_products').insert(rows.map((p, i) => ({ task_id: data.id, sort: i, name: p.name.trim(), sku: p.sku?.trim() || null, added: p.added, created_by: me.id })))
    let msg = `Заявка №${data.id} отправлена в очередь`
    if (direct) {
      const { error: aErr } = await supabase.from('task_assignees').insert(assignees.map((u) => ({ task_id: data.id, user_id: u, assigned_by: me.id })))
      if (aErr) msg = `Задача №${data.id} создана, но не назначена: ${aErr.message}`
      else {
        msg = `Задача №${data.id} создана и назначена`
        if (isManager) notify('assigned', data.id, { userIds: assignees.filter((u) => u !== me.id) })
      }
    } else if (target === 'ask') {
      try {
        await sendRequest(data.id, askTo[0])
        msg = `Задача №${data.id} отправлена: ${nameOf(askTo[0])}. Ждём ответа`
      } catch (e) {
        // задача уже создана и осталась в очереди — пусть о ней узнает руководитель
        msg = `Не отправилось сотруднику (${e.message}). Задача №${data.id} осталась в общей очереди`
        notify('created', data.id)
      }
    } else notify('created', data.id)
    setBusy(false)
    refresh()
    toast(msg)
    if (embedded) {
      onDone?.(data.id)
      if (direct) openTask(data.id)
    } else {
      setDone({ id: data.id, msg, asked: target === 'ask' })
      setAskTo([])
      setForm({ ...empty, type_id: form.type_id })
      setProducts([])
    }
  }

  if (done && !embedded)
    return (
      <div className="page narrow">
        <div className="card stack" style={{ alignItems: 'flex-start', marginTop: 20 }}>
          
          <h2>{done.msg}</h2>
          <p className="muted" style={{ margin: 0 }}>{done.asked ? 'Когда сотрудник примет или отклонит задачу, придёт уведомление. Статус видно в «Моих заявках».' : 'Руководитель назначит ответственного. Статус видно в «Моих заявках».'}</p>
          <div className="row">
            <button className="btn primary" onClick={() => setDone(null)}>Создать ещё</button>
            <a className="btn" href="#mine">Мои заявки</a>
            <button className="btn ghost" onClick={() => openTask(done.id)}>Открыть заявку</button>
          </div>
        </div>
      </div>
    )

  const body = (
    <form className="stack" onSubmit={submit}>
      <div>
        <div className="small muted" style={{ fontWeight: 500, marginBottom: 6 }}>Тип задачи</div>
        <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
          {groups.map(({ g }) => (
            <button type="button" key={g} className={`chip-btn${g === curGroup ? ' on' : ''}`} onClick={() => setGroupTab(g)}>{g}</button>
          ))}
        </div>
        <div className="type-grid">
          {(groups.find((x) => x.g === curGroup)?.list || []).map((t) => (
            <button type="button" key={t.id} className={`type-opt${Number(form.type_id) === t.id ? ' on' : ''}`} onClick={() => setForm({ ...form, type_id: t.id })}>
              <TypeMark t={t} /> {t.name}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        Название
        <input value={form.title} onChange={set('title')} placeholder="Что нужно сделать?" autoFocus={embedded} />
      </label>
      <div className="form-grid">
        <label className="field">
          Партнёр (магазин), если есть
          <PartnerInput shops={shops} value={form.partner} onChange={set('partner')} placeholder="Например, JYSK" />
        </label>
        <label className="field">
          Срок
          <input type="date" value={form.due_date} onChange={set('due_date')} />
        </label>
        {isCase && (
          <label className="field">
            Номер заказа
            <input value={form.order_no} onChange={set('order_no')} placeholder="Если есть" />
          </label>
        )}
        {isCase && (
          <label className="field">
            Контакт клиента
            <input value={form.contact} onChange={set('contact')} placeholder="Имя, телефон" />
          </label>
        )}
        {showContent && (
          <label className="field">
            Категория товара
            <input value={form.category} onChange={set('category')} />
          </label>
        )}
        {type?.has_products && (
          <label className="field">
            Количество моделей
            <input type="number" min="0" value={form.models_count} onChange={set('models_count')} />
          </label>
        )}
        {isManager && (
          <label className="field">
            Приоритет
            <select value={form.priority} onChange={set('priority')}>
              {PRIORITIES.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
        )}
        {isManager && (
          <label className="field">
            Команда
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">—</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {showContent && (
        <label className="check">
          <input type="checkbox" checked={form.new_category} onChange={set('new_category')} /> Нужна новая категория
        </label>
      )}
      <label className="field">
        Описание, ссылки на файлы и фото
        <textarea rows={4} value={form.description} onChange={set('description')} placeholder={isCase ? 'Что случилось, что хочет клиент, что уже сделано…' : 'Подробности, ссылки на Google Диск, контакты…'} />
      </label>
      {type?.has_products && <ProductsEditor rows={products} onChange={setProducts} />}
      <div className="stack" style={{ gap: 8 }}>
        <div className="small muted" style={{ fontWeight: 500 }}>Куда поставить</div>
        <div className="row wrap">
          <button type="button" className={`chip-btn${target === 'queue' ? ' on' : ''}`} onClick={() => setTarget('queue')}>В общую очередь</button>
          {(isManager || isExecutor) && (
            <button type="button" className={`chip-btn${target === 'assign' ? ' on' : ''}`} onClick={() => setTarget('assign')}>
              {isManager ? 'Сразу назначить' : 'Себе на доску'}
            </button>
          )}
          <button type="button" className={`chip-btn${target === 'ask' ? ' on' : ''}`} onClick={() => setTarget('ask')}>Сотруднику</button>
        </div>
        {target === 'assign' && isManager && (
          <div className="row" style={{ minHeight: 32 }}>
            <PeoplePicker value={assignees} onChange={setAssignees} placeholder="Выберите людей" />
          </div>
        )}
        {target === 'ask' && (
          <div className="stack" style={{ gap: 4 }}>
            <div className="row rq-to" style={{ minHeight: 32 }}>
              <span className="chip-btn"><UserPlus size={14} /> <PeoplePicker everyone single exclude={[me.id]} value={askTo} onChange={(v) => (setAskTo(v), setError(''))} placeholder="Кому отправить" /></span>
            </div>
            <div className="small muted">Сотрудник сможет принять или отклонить задачу на сайте или в Telegram-боте.</div>
          </div>
        )}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="row end">
        {embedded && <button type="button" className="btn" onClick={() => onDone?.()}>Отмена</button>}
        <button className="btn primary" disabled={busy}>{busy ? 'Создаём…' : target === 'assign' ? 'Создать задачу' : target === 'ask' ? 'Отправить запрос' : 'Отправить в очередь'}</button>
      </div>
    </form>
  )

  if (embedded) return body
  return (
    <div className="page narrow">
      <div className="page-head"><h1>Новая заявка</h1></div>
      <p className="page-sub">Отправьте заявку в общую очередь, и руководитель назначит ответственного, или сразу конкретному сотруднику.</p>
      <div className="card">{body}</div>
    </div>
  )
}
