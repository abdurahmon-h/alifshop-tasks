import { useMemo, useState } from 'react'
import { supabase, notify } from '../supabase.js'
import { useApp } from '../store.js'
import { PRIORITIES } from '../constants.js'
import ProductsEditor from '../components/ProductsEditor.jsx'
import AssigneePicker from '../components/AssigneePicker.jsx'

const empty = { title: '', partner: '', category: '', description: '', models_count: '', new_category: false, priority: 'medium', due_date: '' }

export default function NewRequest({ embedded, onDone }) {
  // embedded: форма внутри очереди — задача всегда уходит в общую очередь
  const { me, types, teams, refresh } = useApp()
  const [form, setForm] = useState({ ...empty, type_id: types[0]?.id || '' })
  const [products, setProducts] = useState([])
  const [assignees, setAssignees] = useState([])
  const [forMe, setForMe] = useState(false)
  const [teamId, setTeamId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const type = useMemo(() => types.find((t) => t.id === Number(form.type_id)), [types, form.type_id])
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setMsg('')
    const isManager = me.role === 'manager'
    const direct = !embedded && ((isManager && assignees.length > 0) || (me.role === 'executor' && forMe))
    const row = {
      title: form.title.trim() || `${type?.name || 'Задача'}: ${form.partner}`.trim(),
      type_id: Number(form.type_id) || null,
      partner: form.partner.trim() || null,
      category: form.category.trim() || null,
      description: form.description.trim() || null,
      models_count: form.models_count ? Number(form.models_count) : null,
      new_category: form.new_category,
      due_date: form.due_date || null,
      created_by: me.id,
      in_queue: !(me.role === 'executor' && forMe && !embedded),
      ...(isManager ? { priority: form.priority, team_id: teamId ? Number(teamId) : null } : {}),
    }
    const { data, error } = await supabase.from('tasks').insert(row).select('id').single()
    if (error) {
      setMsg('Ошибка: ' + error.message)
      setBusy(false)
      return
    }
    const rows = products.filter((p) => p.name.trim() || p.sku?.trim())
    if (type?.has_products && rows.length)
      await supabase.from('task_products').insert(rows.map((p) => ({ task_id: data.id, name: p.name.trim(), sku: p.sku?.trim() || null, added: p.added, created_by: me.id })))
    if (direct) {
      const ids = me.role === 'executor' ? [me.id] : assignees
      const { error: aErr } = await supabase.from('task_assignees').insert(ids.map((u) => ({ task_id: data.id, user_id: u, assigned_by: me.id })))
      if (aErr) setMsg('Задача создана, но не назначена: ' + aErr.message)
      else if (me.role === 'manager') notify('assigned', data.id, { userIds: ids })
    } else {
      notify('created', data.id)
    }
    setForm({ ...empty, type_id: form.type_id })
    setProducts([])
    setAssignees([])
    setMsg(direct ? `Задача №${data.id} создана и назначена.` : `Заявка №${data.id} отправлена в очередь.`)
    setBusy(false)
    refresh()
    if (onDone) onDone(data.id)
  }

  return (
    <div className={embedded ? '' : 'page narrow'}>
      {!embedded && <h1>Новая заявка</h1>}
      <form className="card form" onSubmit={submit}>
        <div className="grid2">
          <label>
            Тип задачи
            <select value={form.type_id} onChange={set('type_id')} required>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <label>
            Партнёр (магазин)
            <input value={form.partner} onChange={set('partner')} list="partners" placeholder="Например, JYSK" />
          </label>
        </div>
        <label>
          Название задачи
          <input value={form.title} onChange={set('title')} placeholder="Если пусто — «Тип: Партнёр»" />
        </label>
        <div className="grid2">
          <label>
            Категория товара
            <input value={form.category} onChange={set('category')} />
          </label>
          <label>
            Количество моделей
            <input type="number" min="0" value={form.models_count} onChange={set('models_count')} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={form.new_category} onChange={set('new_category')} /> Нужна новая категория
        </label>
        <label>
          Описание, ссылки на файлы и фото
          <textarea rows={4} value={form.description} onChange={set('description')} />
        </label>
        <div className="grid2">
          <label>
            Желаемый срок
            <input type="date" value={form.due_date} onChange={set('due_date')} />
          </label>
          {me.role === 'manager' && (
            <label>
              Приоритет
              <select value={form.priority} onChange={set('priority')}>
                {PRIORITIES.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {type?.has_products && <ProductsEditor rows={products} onChange={setProducts} />}
        {me.role === 'manager' && !embedded && (
          <div className="grid2">
            <label>
              Команда
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">—</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </label>
            <div>
              <div className="label">Сразу назначить (иначе — в очередь)</div>
              <AssigneePicker value={assignees} onChange={setAssignees} />
            </div>
          </div>
        )}
        {me.role === 'executor' && !embedded && (
          <label className="check">
            <input type="checkbox" checked={forMe} onChange={(e) => setForMe(e.target.checked)} /> Это задача для меня (сразу на мою доску)
          </label>
        )}
        {msg && <div className={msg.startsWith('Ошибка') ? 'error' : 'ok'}>{msg}</div>}
        <button className="primary" disabled={busy}>{busy ? 'Отправляем…' : 'Отправить'}</button>
      </form>
    </div>
  )
}
