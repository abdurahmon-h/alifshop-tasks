import { useState } from 'react'
import { MessageSquare, CalendarDays, ListChecks } from 'lucide-react'
import { useApp } from '../store.js'
import { PRIORITY_LABEL, PRIORITY_COLOR, STATUS_VIEW, statusKey, fmtShort, typeIcon, typeColor, isOverdue } from '../constants.js'
import { Avatar } from './ui.jsx'

export const commentCount = (t) => t.task_comments?.[0]?.count || 0
export const checklistDone = (t) => [(t.task_checklist || []).filter((c) => c.done).length, (t.task_checklist || []).length]

// Карточка задачи на доске: какие свойства показать, решает доска (hide)
export default function TaskCard({ task, dragData, draggable, hide = [] }) {
  const { openTask, typeOf } = useApp()
  const [dragging, setDragging] = useState(false)
  const type = typeOf(task.type_id)
  const comments = commentCount(task)
  const [cd, ct] = checklistDone(task)
  const people = task.task_assignees || []
  const sk = statusKey(task)
  return (
    <div
      className={`tcard${dragging ? ' dragging' : ''}`}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', dragData || String(task.id))
        e.dataTransfer.effectAllowed = 'move'
        setDragging(true)
      }}
      onDragEnd={() => setDragging(false)}
      onClick={() => openTask(task.id)}
    >
      <div className="tcard-title">
        <span className="ico">{typeIcon(type)}</span>
        <span>{task.title}</span>
      </div>
      <div className="tcard-props">
        {!hide.includes('status') && <span className={`pill st-${sk}`}><span className="dot" />{STATUS_VIEW[sk]}</span>}
        {!hide.includes('type') && type && <span className={`pill c-${typeColor(type)}`}>{type.name}</span>}
        {!hide.includes('priority') && task.priority !== 'medium' && <span className={`pill c-${PRIORITY_COLOR[task.priority]}`}>{PRIORITY_LABEL[task.priority]}</span>}
        {(task.labels || []).map((l) => (
          <span key={l} className="pill c-blue">{l}</span>
        ))}
      </div>
      {task.partner && <div className="small muted">🏬 {task.partner}</div>}
      {task.status === 'not_done' && task.reason && <div className="small error-text">⛔ {task.reason}</div>}
      {ct > 0 && (
        <div className="progress" title={`Чек-лист: ${cd} из ${ct}`}><div style={{ width: `${(cd / ct) * 100}%` }} /></div>
      )}
      <div className="tcard-foot">
        {!hide.includes('assignee') && people.length > 0 && (
          <span className="avatars">{people.slice(0, 4).map((a) => <Avatar key={a.user_id} id={a.user_id} />)}</span>
        )}
        <span className="grow" />
        {task.due_date && <span className={isOverdue(task) ? 'overdue' : ''}><CalendarDays size={12} />{fmtShort(task.due_date)}</span>}
        {ct > 0 && <span><ListChecks size={12} />{cd}/{ct}</span>}
        {comments > 0 && <span><MessageSquare size={12} />{comments}</span>}
        <span>№{task.id}</span>
      </div>
    </div>
  )
}
