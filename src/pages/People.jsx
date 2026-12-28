import { useEffect, useState } from 'react'
import { Plus, Trash2, KeyRound, Power, Save, Undo2, UserX } from 'lucide-react'
import { supabase, callFn } from '../supabase.js'
import { useApp } from '../store.js'
import { ROLES, COLORS, TYPE_GROUPS, typeIcon, typeColor } from '../constants.js'
import { Avatar, Dialog, OptionPicker } from '../components/ui.jsx'

export default function People() {
  const { me, profiles, teams, members, types, reloadRefs, toast, refresh } = useApp()
  const [tab, setTab] = useState('people')
  const [user, setUser] = useState({ full_name: '', email: '', password: '', role: 'executor' })
  const [teamName, setTeamName] = useState('')
  const [newType, setNewType] = useState({ name: '', icon: '📌', color: 'gray', grp: 'Общее', has_products: false })
  const [pwFor, setPwFor] = useState(null)
  const [pw, setPw] = useState('')
  const [delTeam, setDelTeam] = useState(null)
  const [delUser, setDelUser] = useState(null)
  const staffList = profiles.filter((p) => !p.deleted_at)
  // Черновик правок в таблице сотрудников: записывается по кнопке «Сохранить»
  const [draft, setDraft] = useState({})
  const [teamDraft, setTeamDraft] = useState({})
  const [saving, setSaving] = useState(false)
  const val = (p, k) => (draft[p.id] && k in draft[p.id] ? draft[p.id][k] : p[k])
  const setVal = (p, k, v) => {
    const next = { ...(draft[p.id] || {}), [k]: v }
    if (v === p[k]) delete next[k]
    const d = { ...draft, [p.id]: next }
    if (!Object.keys(next).length) delete d[p.id]
    setDraft(d)
  }
  const isMember = (teamId, userId) => members.some((m) => m.team_id === teamId && m.user_id === userId)
  const memberVal = (teamId, userId) => {
    const k = `${teamId}:${userId}`
    return k in teamDraft ? teamDraft[k] : isMember(teamId, userId)
  }
  const setMember = (teamId, userId, on) => {
    const k = `${teamId}:${userId}`
    const d = { ...teamDraft }
    if (on === isMember(teamId, userId)) delete d[k]
    else d[k] = on
    setTeamDraft(d)
  }
  // Доступ к разделу «Бот заявок»: нет / смотрит / отвечает. Не зависит от роли.
  const [botAccess, setBotAccess] = useState({})
  const [botDraft, setBotDraft] = useState({})
  const loadBotAccess = async () => {
    const { data } = await supabase.from('bot_access').select('user_id, level')
    setBotAccess(Object.fromEntries((data || []).map((r) => [r.user_id, r.level])))
  }
  useEffect(() => { loadBotAccess() }, [])
  const botVal = (id) => (id in botDraft ? botDraft[id] : botAccess[id] || '')
  const setBot = (id, v) => {
    const d = { ...botDraft }
    if (v === (botAccess[id] || '')) delete d[id]
    else d[id] = v
    setBotDraft(d)
  }
  const changes = Object.keys(draft).length + Object.keys(teamDraft).length + Object.keys(botDraft).length
  const saveAll = async () => {
    setSaving(true)
    try {
      for (const [id, patch] of Object.entries(draft)) {
        if ('full_name' in patch && !patch.full_name.trim()) delete patch.full_name
        if (Object.keys(patch).length) check(await supabase.from('profiles').update(patch).eq('id', id))
      }
      for (const [k, on] of Object.entries(teamDraft)) {
        const [teamId, userId] = k.split(':')
        check(on
          ? await supabase.from('team_members').insert({ team_id: Number(teamId), user_id: userId })
          : await supabase.from('team_members').delete().eq('team_id', Number(teamId)).eq('user_id', userId))
      }
      for (const [userId, level] of Object.entries(botDraft)) {
        check(level
          ? await supabase.from('bot_access').upsert({ user_id: userId, level, granted_by: me.id, granted_at: new Date().toISOString() })
          : await supabase.from('bot_access').delete().eq('user_id', userId))
      }
      setDraft({})
      setTeamDraft({})
      setBotDraft({})
      await loadBotAccess()
      refresh()
      await reloadRefs()
      toast('Изменения сохранены')
    } catch (e) {
      toast('Ошибка: ' + e.message, true)
    }
    setSaving(false)
  }
  const cancelAll = () => (setDraft({}), setTeamDraft({}), setBotDraft({}))

  const run = async (fn, ok) => {
    try {
      await fn()
      if (ok) toast(ok)
      await reloadRefs()
    } catch (e) {
      toast('Ошибка: ' + e.message, true)
    }
  }
  const check = ({ error }) => {
    if (error) throw error
  }

  const [adding, setAdding] = useState(false)
  const [addErr, setAddErr] = useState('')
  const createUser = async (e) => {
    e.preventDefault()
    setAdding(true)
    setAddErr('')
    try {
      const r = await callFn('admin-users', { action: 'create', ...user, email: user.email.trim().toLowerCase() })
      setUser({ full_name: '', email: '', password: '', role: 'executor' })
      toast(r.restored ? 'Сотрудник восстановлен с новым паролем' : 'Сотрудник добавлен. Передайте ему почту и пароль.')
      await reloadRefs()
    } catch (err) {
      setAddErr(err.message)
    }
    setAdding(false)
  }
  const updateProfile = (id, patch) => run(async () => check(await supabase.from('profiles').update(patch).eq('id', id)))
  const toggleMember = (teamId, userId, on) =>
    run(async () =>
      check(on
        ? await supabase.from('team_members').insert({ team_id: teamId, user_id: userId })
        : await supabase.from('team_members').delete().eq('team_id', teamId).eq('user_id', userId))
    )
  const updType = (id, patch) => run(async () => check(await supabase.from('task_types').update(patch).eq('id', id)))

  return (
    <div className="page">
      <div className="page-head"><h1>Команда и настройки</h1></div>
      <p className="page-sub">Сотрудники, команды, типы задач и Telegram-бот.</p>
      <div className="views">
        <button className={tab === 'people' ? 'on' : ''} onClick={() => setTab('people')}>Люди <span className="count">{staffList.length}</span></button>
        <button className={tab === 'teams' ? 'on' : ''} onClick={() => setTab('teams')}>Команды <span className="count">{teams.length}</span></button>
        <button className={tab === 'types' ? 'on' : ''} onClick={() => setTab('types')}>Типы задач <span className="count">{types.length}</span></button>
        <button className={tab === 'bot' ? 'on' : ''} onClick={() => setTab('bot')}>Telegram</button>
      </div>

      {tab === 'people' && (
        <>
          <form className="card" onSubmit={createUser}>
            <h3>Добавить сотрудника</h3>
            <div className="row wrap">
              <input placeholder="Имя и фамилия" value={user.full_name} onChange={(e) => setUser({ ...user, full_name: e.target.value })} required />
              <input type="email" placeholder="Почта (логин)" value={user.email} onChange={(e) => setUser({ ...user, email: e.target.value })} required />
              <input placeholder="Пароль, от 8 символов" minLength={8} value={user.password} onChange={(e) => setUser({ ...user, password: e.target.value })} required />
              <select value={user.role} onChange={(e) => setUser({ ...user, role: e.target.value })}>
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </select>
              <button className="btn primary" disabled={adding}><Plus size={16} /> {adding ? 'Добавляем…' : 'Добавить'}</button>
            </div>
            {addErr && <div className="error" style={{ marginTop: 10 }}>{addErr}</div>}
            <p className="small muted" style={{ marginBottom: 0 }}>Руководитель — всё видит и назначает. Исполнитель — работает со своими задачами и видит доску команды. Пользователь (ОРП) — только ставит заявки.</p>
          </form>

          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table className="tbl static">
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Роль</th>
                  {teams.map((t) => (
                    <th key={t.id} className="c">{t.name}</th>
                  ))}
                  <th>Telegram</th>
                  <th title="Доступ к разделу «Бот заявок»: вопросы и сообщения партнёров из бота заявок">Бот заявок</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {staffList.map((p) => (
                  <tr key={p.id} className={`${p.active ? '' : 'inactive'}${draft[p.id] || p.id in botDraft || Object.keys(teamDraft).some((k) => k.endsWith(':' + p.id)) ? ' dirty' : ''}`}>
                    <td>
                      <div className="row">
                        <Avatar id={p.id} lg />
                        <div>
                          <input style={{ border: 0, padding: 0, fontWeight: 600, background: 'none' }} value={val(p, 'full_name') || ''} onChange={(e) => setVal(p, 'full_name', e.target.value)} />
                          <div className="small muted">{p.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <select className={`role-sel r-${val(p, 'role')}`} title={p.id === me.id ? 'Свою роль поменять нельзя' : undefined} value={val(p, 'role')} disabled={p.id === me.id} onChange={(e) => setVal(p, 'role', e.target.value)}>
                        {ROLES.map((r) => (
                          <option key={r.id} value={r.id}>{r.label.replace(' (ставит задачи)', '')}</option>
                        ))}
                      </select>
                    </td>
                    {teams.map((t) => {
                      const on = memberVal(t.id, p.id)
                      return (
                        <td key={t.id} className="c">
                          <input type="checkbox" checked={on} onChange={() => setMember(t.id, p.id, !on)} />
                        </td>
                      )
                    })}
                    <td>{p.telegram_chat_id ? <span className="pill c-green">подключён</span> : <span className="faint small">нет</span>}</td>
                    <td>
                      <select className={`role-sel bot-sel${botVal(p.id) ? ' on' : ''}`} aria-label={`Бот заявок: доступ для ${p.full_name}`} value={botVal(p.id)} onChange={(e) => setBot(p.id, e.target.value)}>
                        <option value="">нет</option>
                        <option value="view">смотрит</option>
                        <option value="answer">отвечает</option>
                      </select>
                    </td>
                    <td className="nowrap">
                      <button className="btn ghost sm" onClick={() => (setPwFor(p), setPw(''))}><KeyRound size={14} /> Пароль</button>
                      {p.id !== me.id && (
                        <button className="btn ghost sm" onClick={() => run(() => callFn('admin-users', { action: p.active ? 'disable' : 'enable', userId: p.id }), p.active ? 'Доступ отключён' : 'Доступ включён')}>
                          <Power size={14} /> {p.active ? 'Отключить' : 'Включить'}
                        </button>
                      )}
                      {p.id !== me.id && (
                        <button className="btn ghost sm danger" onClick={() => setDelUser(p)}><UserX size={14} /> Удалить</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={`save-bar${changes ? ' show' : ''}`}>
            <span className="muted">{changes ? `Несохранённых изменений: ${changes}` : 'Все изменения сохранены'}</span>
            <span className="grow" />
            <button className="btn ghost" disabled={!changes || saving} onClick={cancelAll}><Undo2 size={15} /> Отменить</button>
            <button className="btn primary" disabled={!changes || saving} onClick={saveAll}><Save size={15} /> {saving ? 'Сохраняем…' : 'Сохранить'}</button>
          </div>
        </>
      )}

      {tab === 'teams' && (
        <div className="card">
          <form className="row" onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              check(await supabase.from('teams').insert({ name: teamName.trim(), created_by: me.id }))
              setTeamName('')
            }, 'Команда создана')
          }}>
            <input placeholder="Например, Аналитика" value={teamName} onChange={(e) => setTeamName(e.target.value)} required />
            <button className="btn primary"><Plus size={16} /> Создать команду</button>
          </form>
          <div className="stack" style={{ marginTop: 14, gap: 4 }}>
            {teams.map((t) => {
              const ids = members.filter((m) => m.team_id === t.id).map((m) => m.user_id)
              return (
                <div key={t.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                  <input style={{ border: 0, fontWeight: 600, width: 200 }} defaultValue={t.name} onBlur={(e) => e.target.value.trim() && e.target.value !== t.name && run(async () => check(await supabase.from('teams').update({ name: e.target.value.trim() }).eq('id', t.id)))} />
                  <span className="avatars">{ids.map((id) => <Avatar key={id} id={id} />)}</span>
                  <span className="muted small grow">{ids.length} чел.</span>
                  <button className="btn ghost sm danger" onClick={() => setDelTeam(t)}><Trash2 size={14} /></button>
                </div>
              )
            })}
          </div>
          <p className="small muted">Людей в команды добавляйте галочками во вкладке «Люди». У каждой команды появляется своя вкладка на «Доске задач».</p>
        </div>
      )}

      {tab === 'types' && (
        <>
          <form className="card" onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              check(await supabase.from('task_types').insert({ ...newType, name: newType.name.trim(), sort: 80 }))
              setNewType({ ...newType, name: '' })
            }, 'Тип добавлен')
          }}>
            <h3>Новый тип задачи</h3>
            <div className="row wrap">
              <input style={{ width: 56, textAlign: 'center' }} value={newType.icon} onChange={(e) => setNewType({ ...newType, icon: e.target.value })} title="Иконка (эмодзи)" />
              <input placeholder="Название" value={newType.name} onChange={(e) => setNewType({ ...newType, name: e.target.value })} required />
              <select value={newType.grp} onChange={(e) => setNewType({ ...newType, grp: e.target.value })}>
                {TYPE_GROUPS.map((g) => <option key={g}>{g}</option>)}
              </select>
              <select value={newType.color} onChange={(e) => setNewType({ ...newType, color: e.target.value })}>
                {COLORS.map((c) => <option key={c} value={c}>{COLOR_NAMES[c]}</option>)}
              </select>
              <label className="check"><input type="checkbox" checked={newType.has_products} onChange={(e) => setNewType({ ...newType, has_products: e.target.checked })} /> с таблицей товаров</label>
              <button className="btn primary"><Plus size={16} /> Добавить</button>
            </div>
          </form>
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table className="tbl static">
              <thead>
                <tr><th>Тип</th><th>Группа</th><th>Цвет</th><th>Товары</th><th>Используется</th></tr>
              </thead>
              <tbody>
                {TYPE_GROUPS.flatMap((g) => types.filter((t) => (t.grp || 'Общее') === g)).concat(types.filter((t) => !TYPE_GROUPS.includes(t.grp || 'Общее'))).map((t) => (
                  <tr key={t.id} className={t.active === false ? 'inactive' : ''}>
                    <td>
                      <div className="row">
                        <input style={{ width: 44, textAlign: 'center', border: 0 }} defaultValue={typeIcon(t)} onBlur={(e) => e.target.value !== t.icon && updType(t.id, { icon: e.target.value })} />
                        <input style={{ border: 0, fontWeight: 500, minWidth: 220 }} defaultValue={t.name} onBlur={(e) => e.target.value.trim() && e.target.value !== t.name && updType(t.id, { name: e.target.value.trim() })} />
                      </div>
                    </td>
                    <td>
                      <select value={t.grp || 'Общее'} onChange={(e) => updType(t.id, { grp: e.target.value })}>
                        {TYPE_GROUPS.map((g) => <option key={g}>{g}</option>)}
                      </select>
                    </td>
                    <td>
                      <OptionPicker value={typeColor(t)} options={COLORS.map((c) => ({ id: c, label: COLOR_NAMES[c], cls: `c-${c}` }))} onChange={(v) => updType(t.id, { color: v })} />
                    </td>
                    <td className="c"><input type="checkbox" checked={t.has_products} onChange={(e) => updType(t.id, { has_products: e.target.checked })} /></td>
                    <td><label className="check"><input type="checkbox" checked={t.active !== false} onChange={(e) => updType(t.id, { active: e.target.checked })} /> {t.active === false ? 'скрыт' : 'да'}</label></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">Скрытый тип не предлагается для новых задач, но старые задачи с ним остаются.</p>
        </>
      )}

      {tab === 'bot' && (
        <div className="card stack" style={{ alignItems: 'flex-start' }}>
          <h3 style={{ margin: 0 }}>Уведомления в Telegram</h3>
          <p className="small" style={{ margin: 0 }}>Нажмите один раз после того, как токен бота добавлен в настройки Cloudflare. Затем каждый сотрудник подключает Telegram в своём профиле.</p>
          <button className="btn" onClick={() => run(() => callFn('telegram-setup'), 'Бот подключён')}>Подключить бота</button>
          <p className="small muted" style={{ margin: 0 }}>Подключено сотрудников: {profiles.filter((p) => p.telegram_chat_id).length} из {profiles.length}.</p>
        </div>
      )}

      {pwFor && (
        <Dialog title={`Новый пароль: ${pwFor.full_name}`} onClose={() => setPwFor(null)}>
          <input type="text" autoFocus placeholder="Не короче 8 символов" value={pw} onChange={(e) => setPw(e.target.value)} />
          <div className="row end">
            <button className="btn" onClick={() => setPwFor(null)}>Отмена</button>
            <button className="btn primary" disabled={pw.length < 8} onClick={() => (run(() => callFn('admin-users', { action: 'password', userId: pwFor.id, password: pw }), 'Пароль изменён'), setPwFor(null))}>Сохранить</button>
          </div>
        </Dialog>
      )}
      {delUser && (
        <Dialog title={`Удалить сотрудника ${delUser.full_name}?`} onClose={() => setDelUser(null)}>
          <p style={{ margin: 0 }}>Он больше не сможет войти и пропадёт из списков и команд. Его задачи, комментарии и история останутся, имя будет видно в них.</p>
          <div className="row end">
            <button className="btn" onClick={() => setDelUser(null)}>Отмена</button>
            <button className="btn primary" style={{ background: 'var(--red)', borderColor: 'var(--red)', color: '#fff' }} onClick={() => (run(() => callFn('admin-users', { action: 'delete', userId: delUser.id }), 'Сотрудник удалён'), setDelUser(null))}>Удалить</button>
          </div>
        </Dialog>
      )}
      {delTeam && (
        <Dialog title={`Удалить команду «${delTeam.name}»?`} onClose={() => setDelTeam(null)}>
          <p style={{ margin: 0 }}>Задачи и люди останутся, пропадёт только сама команда и её вкладка.</p>
          <div className="row end">
            <button className="btn" onClick={() => setDelTeam(null)}>Отмена</button>
            <button className="btn primary" style={{ background: 'var(--red)', borderColor: 'var(--red)' }} onClick={() => (run(async () => check(await supabase.from('teams').delete().eq('id', delTeam.id)), 'Команда удалена'), setDelTeam(null))}>Удалить</button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

const COLOR_NAMES = { gray: 'Серый', red: 'Красный', amber: 'Оранжевый', yellow: 'Жёлтый', green: 'Зелёный', blue: 'Синий', purple: 'Фиолетовый', pink: 'Розовый' }
