import { useState } from 'react'
import { REASONS } from '../constants.js'
import { Dialog } from './ui.jsx'

// Причина для статуса «Не завершена»
export default function ReasonDialog({ onCancel, onSave }) {
  const [reason, setReason] = useState(REASONS[0])
  const [comment, setComment] = useState('')
  return (
    <Dialog title="Почему задача не завершена?" onClose={onCancel}>
      <div className="stack" style={{ gap: 6 }}>
        {REASONS.map((r) => (
          <label key={r} className="check"><input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>
        ))}
      </div>
      <label className="field">
        Комментарий{reason === 'Другое' ? ' (обязательно)' : ''}
        <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="row end">
        <button className="btn" onClick={onCancel}>Отмена</button>
        <button className="btn primary" disabled={reason === 'Другое' && !comment.trim()} onClick={() => onSave(reason, comment.trim())}>Сохранить</button>
      </div>
    </Dialog>
  )
}
