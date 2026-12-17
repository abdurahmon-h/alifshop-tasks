import { useState } from 'react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { ROLE_LABEL } from '../constants.js'
import { ThemeSwitch } from '../components/ui.jsx'

export default function Profile() {
  const { me, reloadRefs } = useApp()
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')
  const bot = import.meta.env.VITE_TELEGRAM_BOT

  const changePassword = async (e) => {
    e.preventDefault()
    const { error } = await supabase.auth.updateUser({ password })
    setMsg(error ? 'Ошибка: ' + error.message : 'Пароль изменён')
    setPassword('')
  }

  return (
    <div className="page narrow">
      <div className="page-head"><h1>👤 Профиль</h1></div>
      <div className="card stack">
        <div><b>{me.full_name}</b> · {ROLE_LABEL[me.role]}</div>
        <div className="muted">{me.email}</div>
      </div>
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Оформление</h3>
        <ThemeSwitch />
      </div>
      <div className="card stack">
        <h3>Уведомления в Telegram</h3>
        {me.telegram_chat_id ? (
          <p className="ok-text">Telegram подключён. Сообщения о назначении и закрытии задач приходят в бот.</p>
        ) : bot ? (
          <>
            <p className="small">Откройте бота по кнопке и нажмите «Start». После этого обновите страницу.</p>
            <div className="row">
              <a className="btn primary" href={`https://t.me/${bot}?start=${me.tg_link_code}`} target="_blank" rel="noreferrer">
                Подключить Telegram
              </a>
              <button className="btn" onClick={reloadRefs}>Проверить</button>
            </div>
          </>
        ) : (
          <p className="muted">Бот ещё не настроен руководителем.</p>
        )}
      </div>
      <form className="card stack" onSubmit={changePassword}>
        <h3>Сменить пароль</h3>
        <input type="password" minLength={8} placeholder="Новый пароль, от 8 символов" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <button>Сменить</button>
        {msg && <div className={msg.startsWith('Ошибка') ? 'error' : 'ok'}>{msg}</div>}
      </form>
    </div>
  )
}
