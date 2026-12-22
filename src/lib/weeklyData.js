import { supabase } from '../supabase.js'
import { REPORT_FIELDS } from './weekly.js'

// Задачи для недельного отчёта: закрытые за неделю и все «в обработке»
export async function loadWeek(from, to) {
  const { data: tasks, error } = await supabase.from('tasks').select(REPORT_FIELDS)
    .in('status', ['done', 'not_done', 'in_progress'])
    .or(`status.eq.in_progress,and(closed_at.gte.${from.toISOString()},closed_at.lt.${to.toISOString()})`)
    .limit(5000)
  if (error) throw error
  const ids = tasks.map((t) => t.id)
  const prod = new Map()
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await supabase.from('task_products').select('task_id,added').in('task_id', ids.slice(i, i + 300)).limit(20000)
    for (const p of data || []) {
      const x = prod.get(p.task_id) || { added: 0, total: 0 }
      x.total++
      if (p.added) x.added++
      prod.set(p.task_id, x)
    }
  }
  return { tasks, prod }
}

// Товары (название и SKU) по задачам — для листа Excel
export async function loadProducts(ids) {
  const out = []
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await supabase.from('task_products').select('task_id,name,sku,added,sort,id').in('task_id', ids.slice(i, i + 300)).order('sort').order('id').limit(20000)
    out.push(...(data || []))
  }
  return out
}
