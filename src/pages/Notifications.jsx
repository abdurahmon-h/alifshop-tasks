import { useCallback, useEffect, useState } from 'react'
import { CheckCheck } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { Empty } from '../components/ui.jsx'
import { NotifItem, onNotifChange, readAll, useOpenNotif } from '../components/Bell.jsx'

const PAGE = 50

// Раздел «Уведомления»: новые и прочитанные за последние 60 дней (старше база удаляет сама)
export default function Notifications() {
  const { me, toast } = useApp()
  const openNotif = useOpenNotif()
  const [tab, setTab] = useState('new')
  const [limit, setLimit] = useState(PAGE)
  const [data, setData] = useState(null) // { tab, items, fresh, read }
  const load = useCallback(async () => {
    const base = (head) => supabase.from('notifications').select(head ? 'id' : '*', { count: 'exact', head }).eq('user_id', me.id)
    const only = (q, t) => (t === 'new' ? q.is('read_at', null) : q.not('read_at', 'is', null))
    const [list, other] = await Promise.all([
      only(base(false), tab).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit),
      only(base(true), tab === 'new' ? 'read' : 'new'),
    ])
    const error = list.error || other.error
    if (error) return toast(`Уведомления не загрузились: ${error.message}`, true)
    setData({ tab, items: list.data, fresh: tab === 'new' ? list.count : other.count, read: tab === 'new' ? other.count : list.count })
  }, [me.id, tab, limit, toast])
  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    const off = onNotifChange(load)
    return () => { clearInterval(t); off() }
  }, [load])
  const pick = (t) => { setTab(t); setLimit(PAGE) }
  const ready = data?.tab === tab
  const total = tab === 'new' ? data?.fresh : data?.read
  const markAll = async () => {
    const err = await readAll(me.id, data.items[0].created_at)
    if (err) toast(`Не получилось: ${err.message}`, true)
  }
  return (
    <div className="page notif-page">
      <div className="page-head">
        <h1>Уведомления</h1>
        <span className="grow" />
        {ready && tab === 'new' && data.items.length > 0 && <button className="btn" onClick={markAll}><CheckCheck size={15} /> Прочитать все</button>}
      </div>
      <div className="views">
        {[['new', 'Новые', data?.fresh], ['read', 'Прочитанные', data?.read]].map(([k, l, c]) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => pick(k)}>{l} <span className="count">{c ?? ''}</span></button>
        ))}
      </div>
      {ready && (data.items.length ? (
        <div className="card notif-list">
          {data.items.map((n) => <NotifItem key={n.id} n={n} onClick={() => openNotif(n)} />)}
          {total > data.items.length && <button className="notif-all" onClick={() => setLimit(limit + PAGE)}>Показать ещё, осталось {total - data.items.length}</button>}
        </div>
      ) : (
        <Empty title={tab === 'new' ? 'Новых уведомлений нет' : 'Прочитанных пока нет'}>
          {tab === 'new' ? 'Здесь появятся назначения, комментарии, сроки, напоминания и «спасибо».' : 'Сюда попадают уведомления, которые вы открыли. Хранятся 60 дней.'}
        </Empty>
      ))}
    </div>
  )
}
