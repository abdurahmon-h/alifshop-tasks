import { useApp } from '../store.js'
import { PRIORITY_LABEL, fmtDate } from '../constants.js'

export default function TaskCard({ task, draggable, showAssignees }) {
  const { openTask, typeOf, nameOf } = useApp()
  const type = typeOf(task.type_id)
  const overdue = task.due_date && !task.closed_at && new Date(task.due_date) < new Date(new Date().toDateString())
  return (
    <div
      className={`task-card prio-${task.priority}`}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', String(task.id))}
      onClick={() => openTask(task.id)}
    >
      <div className="task-title">{task.title}</div>
      <div className="task-meta">
        <span className="muted">№{task.id}</span>
        {type && <span className="tag">{type.name}</span>}
        {task.priority === 'high' && <span className="tag red">{PRIORITY_LABEL.high}</span>}
        {task.due_date && <span className={`tag ${overdue ? 'red' : ''}`}>до {fmtDate(task.due_date)}</span>}
        {(task.labels || []).map((l) => (
          <span key={l} className="tag blue">{l}</span>
        ))}
      </div>
      {task.status === 'not_done' && task.reason && <div className="small error-text">{task.reason}</div>}
      {showAssignees && task.task_assignees?.length > 0 && (
        <div className="small muted">{task.task_assignees.map((a) => nameOf(a.user_id)).join(', ')}</div>
      )}
    </div>
  )
}
