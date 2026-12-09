import { useState } from 'react'
import { supabase, callFn } from '../supabase.js'
import { useApp } from '../store.js'
import { ROLES, ROLE_LABEL } from '../constants.js'

export default function People() {
  const { me, profiles, teams, members, types, reloadRefs } = useApp()
  const [user, setUser] = useState({ full_name: '', email: '', password: '', role: 'executor' })
  const [teamName, setTeamName] = useState('')
  const [typeName, setTypeName] = useState('')
  const [typeProducts, setTypeProducts] = useState(false)
  const [msg, setMsg] = useState('')

  const run = async (fn, ok) => {
    setMsg('')
    try {
      await fn()
      if (ok) setMsg(ok)
      await reloadRefs()
    } catch (e) {
      setMsg('Ошибка: ' + e.message)
    }
  }
  const check = ({ error }) => {
    if (error) throw error
  }

  const createUser = (e) => {
    e.preventDefault()
    run(async () => {
      await callFn('admin-users', { action: 'create', ...user })
      setUser({ full_name: '', email: '', password: '', role: 'executor' })
    }, 'Пользователь создан. Передайте ему почту и пароль.')
  }

  const updateProfile = (id, patch) => run(async () => check(await supabase.from('profiles').update(patch).eq('id', id)))
  const resetPassword = (p) => {
    const password = prompt(`Новый пароль для ${p.full_name} (не короче 8 символов):`)
    if (password) run(() => callFn('admin-users', { action: 'password', userId: p.id, password }), 'Пароль изменён')
  }
  const toggleMember = (teamId, userId, on) =>
    run(async () =>
      check(on
        ? await supabase.from('team_members').insert({ team_id: teamId, user_id: userId })
        : await supabase.from('team_members').delete().eq('team_id', teamId).eq('user_id', userId))
    )

  return (
    <div className="page">
      <h1>Команды и люди</h1>
      {msg && <div className={msg.startsWith('Ошибка') ? 'error' : 'ok'}>{msg}</div>}

      <div className="card">
        <h3>Новый пользователь</h3>
        <form className="row wrap" onSubmit={createUser}>
          <input placeholder="Имя и фамилия" value={user.full_name} onChange={(e) => setUser({ ...user, full_name: e.target.value })} required />
          <input type="email" placeholder="Почта (логин)" value={user.email} onChange={(e) => setUser({ ...user, email: e.target.value })} required />
          <input placeholder="Пароль, от 8 символов" minLength={8} value={user.password} onChange={(e) => setUser({ ...user, password: e.target.value })} required />
          <select value={user.role} onChange={(e) => setUser({ ...user, role: e.target.value })}>
            {ROLES.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
          <button className="primary">Создать</button>
        </form>
      </div>

      <div className="card table-wrap">
        <h3>Люди</h3>
        <table className="list">
          <thead>
            <tr>
              <th>Имя</th>
              <th>Почта</th>
              <th>Роль</th>
              {teams.map((t) => (
                <th key={t.id} className="c">{t.name}</th>
              ))}
              <th>Telegram</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'inactive'}>
                <td>
                  <input defaultValue={p.full_name} onBlur={(e) => e.target.value !== p.full_name && updateProfile(p.id, { full_name: e.target.value })} />
                </td>
                <td>{p.email}</td>
                <td>
                  <select value={p.role} disabled={p.id === me.id} onChange={(e) => updateProfile(p.id, { role: e.target.value })}>
                    {ROLES.map((r) => (
                      <option key={r.id} value={r.id}>{ROLE_LABEL[r.id]}</option>
                    ))}
                  </select>
                </td>
                {teams.map((t) => {
                  const on = members.some((m) => m.team_id === t.id && m.user_id === p.id)
                  return (
                    <td key={t.id} className="c">
                      <input type="checkbox" checked={on} onChange={() => toggleMember(t.id, p.id, !on)} />
                    </td>
                  )
                })}
                <td>{p.telegram_chat_id ? 'подключён' : <span className="muted">нет</span>}</td>
                <td className="nowrap">
                  <button onClick={() => resetPassword(p)}>Пароль</button>
                  {p.id !== me.id && (
                    <button onClick={() => run(() => callFn('admin-users', { action: p.active ? 'disable' : 'enable', userId: p.id }))}>
                      {p.active ? 'Отключить' : 'Включить'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Команды</h3>
          <form className="row" onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              check(await supabase.from('teams').insert({ name: teamName.trim(), created_by: me.id }))
              setTeamName('')
            })
          }}>
            <input placeholder="Название команды" value={teamName} onChange={(e) => setTeamName(e.target.value)} required />
            <button className="primary">Создать</button>
          </form>
          <ul className="plain">
            {teams.map((t) => (
              <li key={t.id} className="row">
                <span>{t.name} <span className="muted small">({members.filter((m) => m.team_id === t.id).length} чел.)</span></span>
                <button className="link" onClick={() => confirm(`Удалить команду «${t.name}»? Задачи останутся.`) && run(async () => check(await supabase.from('teams').delete().eq('id', t.id)))}>удалить</button>
              </li>
            ))}
          </ul>
          <p className="muted small">Людей в команду добавляйте галочками в таблице выше.</p>
        </div>

        <div className="card">
          <h3>Типы задач</h3>
          <form className="row wrap" onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              check(await supabase.from('task_types').insert({ name: typeName.trim(), has_products: typeProducts }))
              setTypeName('')
              setTypeProducts(false)
            })
          }}>
            <input placeholder="Новый тип" value={typeName} onChange={(e) => setTypeName(e.target.value)} required />
            <label className="check">
              <input type="checkbox" checked={typeProducts} onChange={(e) => setTypeProducts(e.target.checked)} /> с таблицей товаров
            </label>
            <button className="primary">Добавить</button>
          </form>
          <ul className="plain">
            {types.map((t) => (
              <li key={t.id} className="row">
                <span>{t.name}{t.has_products && <span className="tag">товары</span>}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card">
        <h3>Telegram-бот</h3>
        <p className="small">Нажмите один раз после того, как токен бота добавлен в Netlify. Бот начнёт принимать команду /start от сотрудников.</p>
        <button onClick={() => run(() => callFn('telegram-setup'), 'Бот подключён')}>Подключить бота</button>
      </div>
    </div>
  )
}
