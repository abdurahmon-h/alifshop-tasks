import { useEffect, useState } from 'react'
import { Archive, ArchiveRestore, Trash2 } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp, TASK_FIELDS } from '../store.js'
import { STATUS_VIEW, statusKey, typeIcon, ago, fmtDateTime } from '../constants.js'
import { Empty, SearchBox, Dialog } from '../components/ui.jsx'

const TABS = [
  { id: 'archive', label: 'Архив', icon: Archive },
  { id: 'trash', label: 'Корзина', icon: Trash2 },
]

// Архив и корзина: свои задачи (автор, ответственный или кто убрал), руководитель видит все.
export default function Bin() {
  const { me, version, nameOf, openTask, typeOf, refresh, toast } = useApp()
  const [tab, setTab] = useState('archive')
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [askPurge, setAskPurge] = useState(null)
  const isManager = me.role === 'manager'

  useEffect(() => {
    setLoading(true)
    supabase
      .from('tasks')
      .select(`${TASK_FIELDS},binned_at,binned_by`)
      .eq('bin', tab)
      .order('binned_at', { ascending: false })
      .limit(1000)
      .then(({ data }) => (setTasks(data || []), setLoading(false)))
  }, [tab, version])

  const mine = (t) => isManager || t.created_by === me.id || t.binned_by === me.id || t.task_assignees.some((a) => a.user_id === me.id)
  const q = search.toLowerCase()
  const list = tasks.filter(mine).filter((t) => !q || `${t.title} ${t.partner || ''} ${t.id}`.toLowerCase().includes(q))

  const restore = async (e, t) => {
    e.stopPropagation()
    const { error } = await supabase.rpc('set_task_bin', { task_id: t.id, target: null })
    if (error) return toast(error.message)
    toast(`Задача №${t.id} восстановлена`)
    refresh()
  }
  const purge = async () => {
    const t = askPurge
    setAskPurge(null)
    const { error } = await supabase.rpc('purge_task', { task_id: t.id })
    if (error) return toast(error.message)
    toast(`Задача №${t.id} удалена навсегда`)
    refresh()
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>🗂️ Архив и корзина</h1>
      </div>
      <p className="page-sub">
        {tab === 'archive'
          ? 'Задачи, которые убрали с доски, но хотят сохранить. Их можно вернуть в любой момент.'
          : 'Удалённые задачи. Отсюда их можно восстановить или удалить навсегда.'}
        {!isManager && ' Здесь только ваши задачи: поставленные вами или назначенные на вас.'}
      </p>
      <div className="toolbar">
        <div className="row" style={{ gap: 6 }}>
          {TABS.map((x) => (
            <button key={x.id} className={`chip-btn${tab === x.id ? ' on' : ''}`} onClick={() => setTab(x.id)}>
              <x.icon size={14} /> {x.label}
            </button>
          ))}
        </div>
        <SearchBox value={search} onChange={setSearch} placeholder="Поиск" />
      </div>
      <div className="table-wrap">
        <table className="tbl cards">
          <thead>
            <tr>
              <th>Задача</th>
              <th>Статус</th>
              <th>{tab === 'archive' ? 'В архиве' : 'В корзине'}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const sk = statusKey(t)
              const canPurge = isManager || t.created_by === me.id
              return (
                <tr key={t.id} onClick={() => openTask(t.id)}>
                  <td className="title-cell">
                    {typeIcon(typeOf(t.type_id))} {t.title}
                    <div className="small muted" style={{ fontWeight: 400 }}>№{t.id} · {typeOf(t.type_id)?.name}{t.partner ? ` · 🏬 ${t.partner}` : ''}</div>
                  </td>
                  <td><span className={`pill st-${sk}`}><span className="dot" />{STATUS_VIEW[sk]}</span></td>
                  <td className="nowrap muted small" title={fmtDateTime(t.binned_at)}>
                    {ago(t.binned_at)}{t.binned_by ? ` · ${nameOf(t.binned_by)}` : ''}
                  </td>
                  <td className="nowrap" style={{ textAlign: 'right' }}>
                    <button className="btn sm" onClick={(e) => restore(e, t)}><ArchiveRestore size={14} /> Восстановить</button>
                    {tab === 'trash' && canPurge && (
                      <button className="btn sm ghost danger-text" style={{ marginLeft: 6 }} onClick={(e) => (e.stopPropagation(), setAskPurge(t))}>
                        <Trash2 size={14} /> Удалить
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && !loading && (
          <Empty icon={tab === 'archive' ? '🗂️' : '🗑️'} title={tab === 'archive' ? 'Архив пуст' : 'Корзина пуста'}>
            Убрать задачу можно в её меню «…» → «В архив» или «В корзину».
          </Empty>
        )}
      </div>
      {askPurge && (
        <Dialog title="Удалить навсегда?" onClose={() => setAskPurge(null)}>
          <p style={{ margin: 0 }}>«{askPurge.title}» будет удалена вместе с комментариями и товарами. Восстановить её не получится.</p>
          <div className="row end">
            <button className="btn" onClick={() => setAskPurge(null)}>Отмена</button>
            <button className="btn primary" style={{ background: 'var(--red)', borderColor: 'var(--red)' }} onClick={purge}>Удалить навсегда</button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
