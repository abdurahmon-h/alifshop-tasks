import { useCallback, useEffect, useState } from 'react'
import { Bell as BellIcon, UserPlus, MessageSquare, Play, CircleCheck, CalendarClock, AlertTriangle, Heart, CheckCheck, List, Palette, Target, Handshake, CircleX, Bot, BellRing, Hourglass } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { ago } from '../constants.js'
import { Popover } from './ui.jsx'

const KIND = {
  assigned: { icon: UserPlus, cls: 't-blue', text: (who) => `${who} назначил(а) вам задачу` },
  request: { icon: Handshake, cls: 't-acc', text: (who) => `${who} предлагает вам задачу` },
  request_yes: { icon: CircleCheck, cls: 't-green', text: (who) => `${who} принял(а) вашу задачу` },
  request_no: { icon: CircleX, cls: 't-red', text: (who) => `${who} отклонил(а) вашу задачу` },
  comment: { icon: MessageSquare, cls: 't-violet', text: (who) => `${who} оставил(а) комментарий` },
  taken: { icon: Play, cls: 't-acc', text: (who) => `${who} взял(а) вашу заявку в работу` },
  closed: { icon: CircleCheck, cls: 't-green', text: (who) => `${who} закрыл(а) задачу` },
  task_done: { icon: CircleCheck, cls: 't-green', text: () => 'Задача, которую вы поставили, выполнена' },
  timer: { icon: Hourglass, cls: 't-orange', text: () => 'Таймер закончился' },
  remind: { icon: BellRing, cls: 't-acc', text: () => 'Напоминание' },
  due: { icon: CalendarClock, cls: 't-orange', text: () => 'Завтра срок' },
  overdue: { icon: AlertTriangle, cls: 't-red', text: () => 'Срок прошёл' },
  kudos: { icon: Heart, cls: 't-red', text: (who) => `${who} говорит спасибо` },
  reward: { icon: Palette, cls: 't-violet', text: () => 'Награда открыта' },
  bot: { icon: Bot, cls: 't-acc', text: () => 'Бот заявок: нужен ответ' },
  quest: { icon: Target, cls: 't-orange', text: () => 'Новое задание' },
  agent: { icon: Bot, cls: 't-violet', text: (who, n) => (n?.ref?.startsWith('agent-r:') ? 'Агент: решение по вашему запросу' : n?.ref?.startsWith('agent-c:') ? 'AI Content Manager ответил' : `${who} предлагает изменить агента`) },
}

const now = () => new Date().toISOString()
// колокольчик и раздел «Уведомления» узнают друг от друга, что прочитано
const EVT = 'notif-changed'
export const onNotifChange = (f) => (window.addEventListener(EVT, f), () => window.removeEventListener(EVT, f))
const changed = () => { window.dispatchEvent(new Event(EVT)); window.dispatchEvent(new Event('agent-count')) }

// Прочитать все непрочитанные, созданные не позже последнего показанного: новые, которых человек не видел, остаются
export async function readAll(userId, last) {
  const { error } = await supabase.from('notifications').update({ read_at: now() }).eq('user_id', userId).is('read_at', null).lte('created_at', last)
  changed()
  return error
}

// Отметить прочитанным и открыть то, о чём уведомление
export function useOpenNotif() {
  const { openTask, go } = useApp()
  return (n) => {
    if (!n.read_at) supabase.from('notifications').update({ read_at: now() }).eq('id', n.id).then(changed)
    if (n.task_id) openTask(n.task_id)
    else if (n.ref?.startsWith('lead:')) go(`leads/${n.ref.split(':')[1]}`)
    else if (n.kind === 'bot') go('bot')
    else if (n.kind === 'agent') { const r = (n.ref || '').split(':'); sessionStorage.setItem('agentView', r[0] === 'agent-c' ? `thread:${r[1]}` : `change:${r[1]}`); sessionStorage.setItem('botTab', 'a'); go('bot'); window.dispatchEvent(new Event('bot-tab')) }
    else if (n.kind === 'kudos') go('motivation')
    else if (n.kind === 'reward' || n.kind === 'quest') go('profile')
  }
}

export function NotifItem({ n, onClick }) {
  const { nameOf } = useApp()
  const k = KIND[n.kind] || KIND.assigned
  const I = k.icon
  const who = n.actor_id ? nameOf(n.actor_id).split(' ')[0] : 'Система'
  return (
    <button className={`notif-item${n.read_at ? '' : ' unread'}`} onClick={onClick}>
      <span className={`ib ${k.cls}`}><I size={14} /></span>
      <span className="notif-body">
        <span className="notif-t">{k.text(who, n)}</span>
        {n.text && <span className={`notif-s${n.kind === 'remind' ? ' full' : ''}`}>{n.text}</span>}
        <span className="notif-at">{ago(n.created_at)}</span>
      </span>
      {!n.read_at && <span className="notif-dot" />}
    </button>
  )
}

// Колокольчик: только непрочитанные, обновляется раз в минуту и при возврате на вкладку. Все — в разделе «Уведомления»
export default function Bell() {
  const { me, go, toast, version } = useApp()
  const openNotif = useOpenNotif()
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(false)
  const load = useCallback(async () => {
    const { data } = await supabase.from('notifications').select('*').eq('user_id', me.id).is('read_at', null).order('created_at', { ascending: false }).limit(40)
    if (data) setItems(data)
  }, [me.id])
  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    const vis = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', vis)
    const off = onNotifChange(load)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); off() }
  }, [load, version])
  const unread = items.length
  const markAll = async () => {
    const err = await readAll(me.id, items[0].created_at)
    if (err) toast(`Не получилось: ${err.message}`, true)
  }
  return (
    <Popover right open={open} onOpenChange={(v) => (setOpen(v), v && load())} trigger={
      <button className="btn ghost icon bell-btn" title="Уведомления" aria-label={`Уведомления${unread ? `, непрочитанных: ${unread}` : ''}`}>
        <BellIcon size={18} />
        {unread > 0 && <span className="bell-cnt">{unread > 9 ? '9+' : unread}</span>}
      </button>
    }>
      {(close) => (
        <div className="notif">
          <div className="notif-head">
            <b>Уведомления</b>
            {unread > 0 && <button className="btn ghost sm" onClick={markAll}><CheckCheck size={14} /> Прочитать все</button>}
          </div>
          {items.map((n) => <NotifItem key={n.id} n={n} onClick={() => (close(), setItems(items.filter((x) => x.id !== n.id)), openNotif(n))} />)}
          {!items.length && <div className="notif-empty">Новых уведомлений нет. Прочитанные лежат в разделе «Уведомления».</div>}
          <button className="notif-all" onClick={() => (close(), go('notifications'))}><List size={15} /> Все уведомления</button>
        </div>
      )}
    </Popover>
  )
}
