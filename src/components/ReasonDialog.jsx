import { useState } from 'react'
import { REASONS } from '../constants.js'

// Причина для статуса «Не завершена»
export default function ReasonDialog({ onCancel, onSave }) {
  const [reason, setReason] = useState(REASONS[0])
  const [comment, setComment] = useState('')
  return (
    <div className="overlay" onClick={(e) => (e.stopPropagation(), onCancel())}>
      <div className="card dialog" onClick={(e) => e.stopPropagation()}>
        <h3>Почему задача не завершена?</h3>
        <label>
          Причина
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Комментарий
          <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} required={reason === 'Другое'} />
        </label>
        <div className="row end">
          <button onClick={onCancel}>Отмена</button>
          <button className="primary" disabled={reason === 'Другое' && !comment.trim()} onClick={() => onSave(reason, comment.trim())}>
            Сохранить
          </button>
        </div>
      </div>
    </div>
  )
}
