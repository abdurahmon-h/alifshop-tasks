import { useApp } from '../store.js'

// Выбор одного или нескольких исполнителей
export default function AssigneePicker({ value, onChange, disabled }) {
  const { profiles, nameOf } = useApp()
  const options = profiles.filter((p) => p.active && p.role !== 'requester' && !value.includes(p.id))
  return (
    <div className="assignees">
      {value.map((id) => (
        <span key={id} className="chip">
          {nameOf(id)}
          {!disabled && (
            <button type="button" onClick={() => onChange(value.filter((x) => x !== id))}>×</button>
          )}
        </span>
      ))}
      {!disabled && options.length > 0 && (
        <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">+ добавить</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>{p.full_name}</option>
          ))}
        </select>
      )}
    </div>
  )
}
