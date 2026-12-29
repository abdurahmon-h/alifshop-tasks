import { useEffect, useState } from 'react'
import { Copy, Unplug } from 'lucide-react'
import { callFn } from '../supabase.js'

// Запрос из Claude: сайт открыт с ?claude=<подписанный запрос>
export const claudeAsk = () => new URLSearchParams(window.location.search).get('claude')

// Страница «Разрешить доступ» — сюда Claude приводит человека при подключении
export default function ConnectClaude({ me, ask }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const answer = async (action) => {
    setBusy(true); setError('')
    try { window.location.assign((await callFn('claude-manage', { action, ask })).url) } catch (e) { setError(e.message); setBusy(false) }
  }
  return (
    <div className="login-page">
      <div className="card login-card">
        <img className="ws-logo ws-mark" src="/favicon.svg" alt="" />
        <h1 style={{ fontSize: 22 }}>Подключить Claude к задачам?</h1>
        <p style={{ margin: 0 }}>Claude сможет от имени <b>{me.full_name}</b> искать задачи, создавать, назначать, менять, комментировать и убирать их в архив. Коллеги получат обычные уведомления.</p>
        <p className="muted small" style={{ margin: 0 }}>Пароль, отчёты, заявки партнёров и настройки ему недоступны. После ответа вы вернётесь на claude.ai. Отключить можно в «Профиле».</p>
        {error && <div className="error">{error}</div>}
        <button className="btn primary" style={{ height: 38 }} disabled={busy} onClick={() => answer('allow')}>Разрешить</button>
        <button className="btn" disabled={busy} onClick={() => answer('deny')}>Не разрешать</button>
        {error && <a className="small" href="/">Открыть shop.tasks</a>}
      </div>
    </div>
  )
}

// Карточка в «Профиле» руководителя
export function ClaudeCard() {
  const [on, setOn] = useState(null)
  const [msg, setMsg] = useState('')
  const url = `${window.location.origin}/api/claude`
  const run = (action) => callFn('claude-manage', { action }).then((r) => setOn(r.on)).catch((e) => setMsg(e.message))
  useEffect(() => { run('status') }, [])
  return (
    <div className="card stack">
      <h3 style={{ margin: 0 }}>Claude</h3>
      <p className="small muted" style={{ margin: 0 }}>{on ? 'Подключён: Claude работает с задачами от вашего имени.' : 'Ставьте задачи голосом или текстом прямо в Claude. В Claude откройте Customize → Connectors → Add custom connector и вставьте этот адрес:'}</p>
      {on
        ? <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => run('off')}><Unplug size={14} /> Отключить</button>
        : <div className="row wrap"><code style={{ overflowWrap: 'anywhere' }}>{url}</code><button className="btn sm" onClick={() => navigator.clipboard?.writeText(url).then(() => setMsg('Скопировано'))}><Copy size={14} /> Копировать</button></div>}
      {msg && <span className="small muted">{msg}</span>}
    </div>
  )
}
