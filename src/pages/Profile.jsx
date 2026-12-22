import { useState, useEffect } from 'react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { ROLE_LABEL } from '../constants.js'
import { ThemeSwitch, Avatar } from '../components/ui.jsx'
import { Camera, Trash2, Sparkles, Lock, Check, Target } from 'lucide-react'
import { SKINS, REWARD_SKINS, canUseSkins, getSkin, setSkin } from '../skins.js'
import { QUESTS, FRAMES, EFFECTS, ranksFor, framesFor, effectsFor } from '../lib/quests.js'
import { callFn } from '../supabase.js'
import { celebrate } from '../celebrate.js'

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
          <div><b>{me.full_name}</b> · {ROLE_LABEL[me.role]} {me.rank && <span className="rank-tag">{me.rank}</span>}</div>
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
      <Quests me={me} reloadRefs={reloadRefs} />
      <div className="card stack" id="tg-card">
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
  const questOf = (id) => QUESTS.find((q) => q.skins?.includes(id))
  const pick = (id) => open.includes(id) && setSkin(cur === id ? null : id)
  return (
    <div className="skin-pick">
      <div className="skin-head"><b>Темы</b><span className="faint small">{owner ? 'все темы открыты вам · повторный клик выключает тему' : 'повторный клик выключает тему'}</span></div>
      <div className="skin-grid">
        {list.map((s) => {
          const lk = !open.includes(s.id)
          return (
            <button type="button" key={s.id} className={`skin-tile${cur === s.id ? ' on' : ''}${lk ? ' locked' : ''}`} onClick={() => pick(s.id)} title={lk ? `Закрыто. Задание: ${questOf(s.id)?.title}` : s.label} aria-disabled={lk}>
              <span className="skin-sw" style={{ background: `linear-gradient(135deg, ${s.sw[0]} 0 45%, ${s.sw[1]} 45% 72%, ${s.sw[2]} 72%)` }}>{lk && <span className="skin-lock"><Lock size={18} /></span>}</span>
              <span className="skin-name">{s.label}{s.anim && <Sparkles size={12} />}</span>
              {lk && <span className="skin-why">{questOf(s.id)?.title}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Задания: прогресс считает сервер, он же выдаёт награды. Звание, рамку и эффект сотрудник выбирает сам
function Quests({ me, reloadRefs }) {
  const [st, setSt] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    callFn('quests', { action: 'check' }).then((r) => {
      setSt(r)
      if (r.granted?.length) { celebrate(); reloadRefs() }
    }).catch((e) => setErr(e.message))
  }, [me.id])
  const done = st?.quests || me.quests || []
  const save = async (patch) => {
    const { error } = await supabase.from('profiles').update(patch).eq('id', me.id)
    if (error) setErr(error.message)
    else { reloadRefs(); if (patch.effect) celebrate(patch.effect) }
  }
  const ranks = ranksFor(done), frames = framesFor(done), effects = effectsFor(done)
  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>Задания и награды</h3>
        <span className="muted small">выполнено {done.length} из {QUESTS.length}</span>
      </div>
      {err && <p className="error-text small">{err}</p>}
      <div className="quest-list">
        {QUESTS.map((q) => {
          const ok = done.includes(q.id)
          const pr = st?.progress?.[q.id]
          const rew = [q.skins?.length && `тема ${q.skins.map((id) => `«${SKINS.find((s) => s.id === id)?.label}»`).join(', ')}`, q.rank && `звание «${q.rank}»`].filter(Boolean).join(' и ')
          return (
            <div key={q.id} className={`quest${ok ? ' done' : ''}`}>
              <span className="quest-ic">{ok ? <Check size={15} /> : <Target size={14} />}</span>
              <div><div className="quest-t">{q.title}</div><div className="quest-r">Награда: {rew}{q.monthly ? ' · на месяц' : ''}</div></div>
              <div className="quest-p">
                {ok ? 'выполнено' : pr?.target ? <>{pr.cur} из {pr.target}<div className="pbar"><span style={{ width: `${(pr.cur / pr.target) * 100}%` }} /></div></> : q.id === 'telegram' ? <a href="#profile" onClick={(e) => { e.preventDefault(); document.getElementById('tg-card')?.scrollIntoView({ behavior: 'smooth' }) }}>подключить</a> : ''}
              </div>
            </div>
          )
        })}
      </div>
      <div className="reward-row"><span className="lbl">Звание</span>
        <button type="button" className={`chip-opt${!me.rank ? ' on' : ''}`} onClick={() => save({ rank: null })}>Без звания</button>
        {QUESTS.filter((q) => q.rank).map((q) => (
          <button type="button" key={q.rank} className={`chip-opt${me.rank === q.rank ? ' on' : ''}`} disabled={!ranks.includes(q.rank)} title={ranks.includes(q.rank) ? '' : `Задание: ${q.title}`} onClick={() => save({ rank: q.rank })}>{!ranks.includes(q.rank) && <Lock size={12} />}{q.rank}</button>
        ))}
      </div>
      <div className="reward-row"><span className="lbl">Рамка аватара</span>
        <button type="button" className={`chip-opt${!me.frame ? ' on' : ''}`} onClick={() => save({ frame: null })}>Без рамки</button>
        {FRAMES.map((f) => (
          <button type="button" key={f.id} className={`chip-opt${me.frame === f.id ? ' on' : ''}`} disabled={!frames.includes(f.id)} title={`Откроется за ${f.need} выполненных заданий`} onClick={() => save({ frame: f.id })}>{!frames.includes(f.id) && <Lock size={12} />}{f.label} · {f.need}</button>
        ))}
      </div>
      <div className="reward-row"><span className="lbl">Закрытие задачи</span>
        <button type="button" className={`chip-opt${!me.effect ? ' on' : ''}`} onClick={() => save({ effect: null })}>Конфетти</button>
        {EFFECTS.map((f) => (
          <button type="button" key={f.id} className={`chip-opt${me.effect === f.id ? ' on' : ''}`} disabled={!effects.includes(f.id)} title={`Откроется за ${f.need} выполненных заданий`} onClick={() => save({ effect: f.id })}>{!effects.includes(f.id) && <Lock size={12} />}{f.label} · {f.need}</button>
        ))}
      </div>
    </div>
  )
}
