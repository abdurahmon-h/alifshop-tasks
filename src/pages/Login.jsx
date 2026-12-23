import { useState } from 'react'
import { supabase } from '../supabase.js'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    if (error) setError(error.message?.includes('fetch') ? 'Нет связи с сервером. Проверьте интернет.' : 'Неверная почта или пароль')
    setBusy(false)
  }

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={submit}>
        <img className="ws-logo ws-mark" src="/favicon.svg" alt="" />
        <div>
          <h1 style={{ fontSize: 24 }}>shop.tasks<span className="ws-dot">.</span></h1>
          <div className="muted">Таск-менеджер команды Alif Shop</div>
        </div>
        <label className="field">
          Почта
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label className="field">
          Пароль
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary" style={{ height: 38 }} disabled={busy}>{busy ? 'Входим…' : 'Войти'}</button>
        <p className="muted small" style={{ margin: 0 }}>Аккаунт выдаёт руководитель. Забыли пароль — напишите ему.</p>
      </form>
    </div>
  )
}
