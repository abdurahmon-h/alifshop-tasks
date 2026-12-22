import { useState, useEffect } from 'react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { ROLE_LABEL } from '../constants.js'
import { ThemeSwitch, Avatar } from '../components/ui.jsx'
import { Camera, Trash2, Sparkles, Lock } from 'lucide-react'
import { SKINS, REWARD_SKINS, QUEST, canUseSkins, getSkin, setSkin } from '../skins.js'

export default function Profile() {
  const { me, reloadRefs } = useApp()
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')
  const bot = import.meta.env.VITE_TELEGRAM_BOT

  const [busy, setBusy] = useState(false)
  // Фото уменьшаем до 192×192 прямо в браузере и храним в профиле
  const pickAvatar = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image()
        i.onload = () => res(i)
        i.onerror = () => rej(new Error('Не удалось открыть картинку'))
        i.src = URL.createObjectURL(file)
      })
      const size = 192
      const c = document.createElement('canvas')
      c.width = c.height = size
      const s = Math.min(img.width, img.height)
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size)
      const url = c.toDataURL('image/jpeg', 0.85)
      const { error } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', me.id)
      setMsg(error ? 'Ошибка: ' + error.message : 'Фото обновлено')
      await reloadRefs()
    } catch (err) {
      setMsg('Ошибка: ' + err.message)
    }
    setBusy(false)
  }
  const removeAvatar = async () => {
    await supabase.from('profiles').update({ avatar_url: null }).eq('id', me.id)
    await reloadRefs()
  }

  const changePassword = async (e) => {
    e.preventDefault()
    const { error } = await supabase.auth.updateUser({ password })
    setMsg(error ? 'Ошибка: ' + error.message : 'Пароль изменён')
    setPassword('')
  }

  return (
    <div className="page narrow">
      <div className="page-head"><h1>Профиль</h1></div>
      <div className="card profile-card">
        <label className="avatar-edit" title="Загрузить фото">
          <Avatar id={me.id} xl />
          <span className="avatar-cam"><Camera size={14} /></span>
          <input type="file" accept="image/*" hidden onChange={pickAvatar} disabled={busy} />
        </label>
        <div className="grow">
          <div><b>{me.full_name}</b> · {ROLE_LABEL[me.role]}</div>
          <div className="muted">{me.email}</div>
          <div className="row" style={{ marginTop: 8 }}>
            <label className="btn sm"><Camera size={14} /> {busy ? 'Загружаем…' : me.avatar_url ? 'Сменить фото' : 'Загрузить фото'}
              <input type="file" accept="image/*" hidden onChange={pickAvatar} disabled={busy} />
            </label>
            {me.avatar_url && <button className="btn ghost sm" onClick={removeAvatar}><Trash2 size={14} /> Убрать</button>}
          </div>
        </div>
      </div>
      <div className="card stack">
        <h3 style={{ margin: 0 }}>Оформление</h3>
        <ThemeSwitch />
        <SkinPicker me={me} />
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

// Темы оформления: владельцу видны все, остальным — темы-награды (закрытые, пока не выполнено задание)
function SkinPicker({ me }) {
  const [owner, setOwner] = useState(false)
  const [cur, setCur] = useState(getSkin()?.id || null)
  useEffect(() => { canUseSkins(me.email).then(setOwner) }, [me.email])
  useEffect(() => {
    const on = () => setCur(getSkin()?.id || null)
    window.addEventListener('themechange', on)
    return () => window.removeEventListener('themechange', on)
  }, [])
  const open = owner ? SKINS.map((s) => s.id) : me.skins || []
  const list = owner ? SKINS : SKINS.filter((s) => REWARD_SKINS.includes(s.id))
  const locked = list.some((s) => !open.includes(s.id))
  const pick = (id) => open.includes(id) && setSkin(cur === id ? null : id)
  return (
    <div className="skin-pick">
      <div className="skin-head"><b>Темы</b><span className="faint small">{owner ? 'все темы открыты вам · повторный клик выключает тему' : 'повторный клик выключает тему'}</span></div>
      {locked && (
        <div className="skin-quest">
          <Lock size={16} />
          <div><b>Задание: {QUEST.task}</b><div className="small muted">{QUEST.hint}</div></div>
        </div>
      )}
      <div className="skin-grid">
        {list.map((s) => {
          const lk = !open.includes(s.id)
          return (
            <button type="button" key={s.id} className={`skin-tile${cur === s.id ? ' on' : ''}${lk ? ' locked' : ''}`} onClick={() => pick(s.id)} title={lk ? `Закрыто. Задание: ${QUEST.task}` : s.label} aria-disabled={lk}>
              <span className="skin-sw" style={{ background: `linear-gradient(135deg, ${s.sw[0]} 0 45%, ${s.sw[1]} 45% 72%, ${s.sw[2]} 72%)` }}>{lk && <span className="skin-lock"><Lock size={18} /></span>}</span>
              <span className="skin-name">{s.label}{s.anim && <Sparkles size={12} />}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
