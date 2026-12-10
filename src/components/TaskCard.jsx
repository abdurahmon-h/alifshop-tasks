import { useApp } from '../store.js'
import { PRIORITY_LABEL, PRIORITY_COLOR, STATUS_LABEL, fmtDate, typeIcon, typeColor, initials } from '../constants.js'

export const commentCount = (t) => t.task_comments?.[0]?.count || 0

// Карточка задачи в стиле Notion: иконка типа, название, цветные свойства, люди и счётчик комментариев
export default function TaskCard({ task, draggable, dragData, showAssignees = true, showStatus }) {
  const { openTask, typeOf, nameOf } = useApp()
  const type = typeOf(task.type_id)
  const overdue = task.due_date && !task.closed_at && new Date(task.due_date) < new Date(new Date().toDateString())
  const comments = commentCount(task)
  const people = task.task_assignees || []
  return (
    <div
      className={`task-card prio-${task.priority}`}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', dragData || String(task.id))}
      onClick={() => openTask(task.id)}
    >
      <div className="task-title">
        <span className="ticon">{typeIcon(type)}</span>
        {task.title}
      </div>
      <div className="task-meta">
        {showStatus && <span className={`pill st-${task.status}`}>{STATUS_LABEL[task.status]}</span>}
        {type && <span className={`pill c-${typeColor(type)}`}>{type.name}</span>}
        <span className={`pill c-${PRIORITY_COLOR[task.priority]}`}>{PRIORITY_LABEL[task.priority]}</span>
        {task.due_date && <span className={`pill ${overdue ? 'c-red' : 'c-gray'}`}>до {fmtDate(task.due_date)}</span>}
        {(task.labels || []).map((l) => (
          <span key={l} className="pill c-blue">{l}</span>
        ))}
      </div>
      {task.partner && <div className="small muted">🏬 {task.partner}</div>}
      {task.status === 'not_done' && task.reason && <div className="small error-text">{task.reason}</div>}
      <div className="task-foot">
        <div className="avatars">
          {showAssignees &&
            people.map((a) => (
              <span key={a.user_id} className="avatar" title={nameOf(a.user_id)}>{initials(nameOf(a.user_id))}</span>
            ))}
        </div>
        <span className="muted small">
          {comments > 0 && <span title="Комментарии">💬 {comments} · </span>}№{task.id}
        </span>
      </div>
    </div>
  )
}
