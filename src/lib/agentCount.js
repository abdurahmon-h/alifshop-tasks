import { useEffect, useState } from 'react'
import { supabase } from '../supabase.js'

// Сколько во вкладке «Агент» ждёт внимания: вопросы агента без ответа и непрочитанные
// уведомления по агенту (ответ агента, запрос на изменение, решение). Обновляется раз в минуту
// и сразу по событию 'agent-count' (открыли разговор, ответили).
export async function agentCount(meId, canAnswer) {
  const [n, a] = await Promise.all([
    supabase.from('notifications').select('ref').eq('user_id', meId).eq('kind', 'agent').is('read_at', null).limit(200),
    canAnswer ? supabase.from('agent_threads').select('id').eq('kind', 'ask').eq('status', 'answered').limit(200) : Promise.resolve({ data: [] }),
  ])
  const keys = new Set((a.data || []).map((t) => `t${t.id}`))
  for (const x of n.data || []) {
    const r = (x.ref || '').split(':')
    keys.add(r[0] === 'agent-c' ? `t${r[1]}` : x.ref)
  }
  return { total: keys.size, chats: [...keys].filter((k) => k.startsWith('t')).length }
}

export function useAgentCount(meId, enabled = true, canAnswer = true) {
  const [c, setC] = useState({ total: 0, chats: 0 })
  useEffect(() => {
    if (!meId || !enabled) return
    let off = false
    const load = () => agentCount(meId, canAnswer).then((x) => !off && setC(x)).catch(() => {})
    load()
    const h = setInterval(load, 60000)
    window.addEventListener('agent-count', load)
    return () => { off = true; clearInterval(h); window.removeEventListener('agent-count', load) }
  }, [meId, enabled, canAnswer])
  return c
}

// Отметить прочитанными уведомления по разговору или запросу
export async function markAgentRead(meId, refs) {
  let q = supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', meId).eq('kind', 'agent').is('read_at', null)
  q = refs.thread ? q.like('ref', `agent-c:${refs.thread}:%`) : q.in('ref', [`agent:${refs.change}`, `agent-r:${refs.change}`])
  await q
  window.dispatchEvent(new Event('agent-count'))
  window.dispatchEvent(new Event('notif-changed'))
}
