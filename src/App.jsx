import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, configured } from './supabase.js'
import { AppCtx } from './store.js'
import { ROLE_LABEL } from './constants.js'
import Login from './pages/Login.jsx'
import NewRequest from './pages/NewRequest.jsx'
import MyRequests from './pages/MyRequests.jsx'
import Queue from './pages/Queue.jsx'
import Board from './pages/Board.jsx'
import TasksBoard from './pages/TasksBoard.jsx'
import People from './pages/People.jsx'
import Reports from './pages/Reports.jsx'
import Import from './pages/Import.jsx'
import Profile from './pages/Profile.jsx'
import TaskModal from './components/TaskModal.jsx'
import shops from './shops.json'

const PAGES = [
  { id: 'tasks', label: 'Доска задач', roles: ['manager', 'executor'] },
  { id: 'board', label: 'Моя доска', roles: ['manager', 'executor'] },
  { id: 'queue', label: 'Очередь', roles: ['manager', 'executor'] },
  { id: 'new', label: 'Новая заявка', roles: ['manager', 'executor', 'requester'] },
  { id: 'mine', label: 'Мои заявки', roles: ['manager', 'executor', 'requester'] },
  { id: 'reports', label: 'Отчёты', roles: ['manager'] },
  { id: 'people', label: 'Команды и люди', roles: ['manager'] },
  { id: 'import', label: 'Импорт', roles: ['manager'] },
  { id: 'profile', label: 'Профиль', roles: ['manager', 'executor', 'requester'] },
]

const readHash = () => window.location.hash.replace('#', '').split('/')

export default function App() {
  const [session, setSession] = useState(undefined)
  const [me, setMe] = useState(null)
  const [profiles, setProfiles] = useState([])
  const [teams, setTeams] = useState([])
  const [members, setMembers] = useState([])
  const [types, setTypes] = useState([])
  const [route, setRoute] = useState(readHash())
  const [openTaskId, setOpenTaskId] = useState(null)
  const [version, setVersion] = useState(0) // увеличиваем, чтобы страницы перечитали задачи

  useEffect(() => {
    if (!configured) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    const onHash = () => setRoute(readHash())
    window.addEventListener('hashchange', onHash)
    return () => {
      data.subscription.unsubscribe()
      window.removeEventListener('hashchange', onHash)
    }
  }, [])

  const loadRefs = useCallback(async () => {
    const [p, t, m, ty] = await Promise.all([
      supabase.from('profiles').select('*').order('full_name'),
      supabase.from('teams').select('*').order('name'),
      supabase.from('team_members').select('*'),
      supabase.from('task_types').select('*').order('sort'),
    ])
    setProfiles(p.data || [])
    setTeams(t.data || [])
    setMembers(m.data || [])
    setTypes(ty.data || [])
    return p.data || []
  }, [])

  useEffect(() => {
    if (!session) return
    loadRefs().then((list) => setMe(list.find((x) => x.id === session.user.id) || null))
  }, [session, loadRefs])

  // Живые обновления: любая правка задач у кого-то → перечитать
  useEffect(() => {
    if (!session) return
    let timer
    const bump = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setVersion((v) => v + 1), 400)
    }
    const ch = supabase
      .channel('tasks-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_assignees' }, bump)
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [session])

  const ctx = useMemo(
    () => ({
      me,
      profiles,
      teams,
      members,
      types,
      version,
      refresh: () => setVersion((v) => v + 1),
      reloadRefs: async () => {
        const list = await loadRefs()
        setMe(list.find((x) => x.id === session?.user.id) || null)
      },
      openTask: setOpenTaskId,
      nameOf: (id) => profiles.find((p) => p.id === id)?.full_name || '—',
      typeOf: (id) => types.find((t) => t.id === id),
      go: (page) => (window.location.hash = page),
    }),
    [me, profiles, teams, members, types, version, loadRefs, session]
  )

  if (!configured)
    return (
      <div className="center-box">
        <h2>Сайт ещё не подключён к базе</h2>
        <p>Добавьте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY в настройки Netlify и пересоберите сайт.</p>
      </div>
    )
  if (session === undefined) return <div className="center-box">Загрузка…</div>
  if (!session) return <Login />
  if (!me) return <div className="center-box">Загрузка профиля…</div>
  if (!me.active)
    return (
      <div className="center-box">
        <p>Доступ отключён. Обратитесь к руководителю.</p>
        <button onClick={() => supabase.auth.signOut()}>Выйти</button>
      </div>
    )

  const pages = PAGES.filter((p) => p.roles.includes(me.role))
  const current = pages.find((p) => p.id === (route[0] === 'team' ? 'tasks' : route[0])) || pages[0]

  return (
    <AppCtx.Provider value={ctx}>
      <div className="layout">
        <aside className="sidebar">
          <div className="brand">Alif Shop · Задачи</div>
          <nav>
            {pages.map((p) => (
              <a key={p.id} href={`#${p.id}`} className={p.id === current.id ? 'active' : ''}>
                {p.label}
              </a>
            ))}
          </nav>
          <div className="me">
            <div>{me.full_name}</div>
            <div className="muted">{ROLE_LABEL[me.role]}</div>
            <button className="link" onClick={() => supabase.auth.signOut()}>
              Выйти
            </button>
          </div>
        </aside>
        <main className="content">
          {current.id === 'board' && <Board />}
          {current.id === 'queue' && <Queue />}
          {current.id === 'tasks' && <TasksBoard />}
          {current.id === 'new' && <NewRequest />}
          {current.id === 'mine' && <MyRequests />}
          {current.id === 'reports' && <Reports />}
          {current.id === 'people' && <People />}
          {current.id === 'import' && <Import />}
          {current.id === 'profile' && <Profile />}
        </main>
      </div>
      <datalist id="partners">
        {shops.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {openTaskId && <TaskModal id={openTaskId} onClose={() => setOpenTaskId(null)} />}
    </AppCtx.Provider>
  )
}
