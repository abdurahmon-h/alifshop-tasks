import { useAgentCount } from './lib/agentCount.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { LayoutGrid, SquareCheckBig, Inbox, Send, BarChart3, Users, Upload, UserRound, Plus, Menu, LogOut, MoreHorizontal, Home as HomeIcon, PanelLeftClose, PanelLeftOpen, Search, Siren, Archive, FileText, Trophy, LifeBuoy, StickyNote, Bot, Handshake, Bell as BellIcon } from 'lucide-react'
import { supabase, configured, callFn } from './supabase.js'
import { AppCtx, useApp as useAppCtx } from './store.js'
import { ROLE_LABEL, typeIcon } from './constants.js'
import { allowedSkins, getSkin, setSkin } from './skins.js'
import { setCelebrateEffect, celebrate } from './celebrate.js'
import { questById } from './lib/quests.js'
import Login from './pages/Login.jsx'
import NewRequest from './pages/NewRequest.jsx'
import MyRequests from './pages/MyRequests.jsx'
import Queue from './pages/Queue.jsx'
import TasksBoard from './pages/TasksBoard.jsx'
import People from './pages/People.jsx'
import Reports from './pages/Reports.jsx'
import Import from './pages/Import.jsx'
import Profile from './pages/Profile.jsx'
import Home from './pages/Home.jsx'
import Cases from './pages/Cases.jsx'
import Bin from './pages/Bin.jsx'
import Person from './pages/Person.jsx'
import WeeklyReport from './pages/WeeklyReport.jsx'
import Notes from './pages/Notes.jsx'
import Leads from './pages/Leads.jsx'
import Notifications from './pages/Notifications.jsx'
import Motivation from './pages/Motivation.jsx'
import BotPanel from './pages/BotPanel.jsx'
import { usePanel, usePanelRefresh, openCount, resetPanel } from './lib/botPanel.js'
import ClockWarning from './components/ClockWarning.jsx'
import Help from './pages/Help.jsx'
import ConnectClaude, { claudeAsk } from './pages/ConnectClaude.jsx'
import { PageHint, Tour, TOUR_KEY } from './components/Help.jsx'
import Bell from './components/Bell.jsx'
import TaskPanel from './components/TaskPanel.jsx'
import { Avatar, Dialog, ThemeToggle, Popover, TypeMark } from './components/ui.jsx'

const STAFF = ['manager', 'executor']
const PAGES = [
  { id: 'home', label: 'Главная', icon: HomeIcon, roles: STAFF, sec: 'Работа' },
  { id: 'tasks', label: 'Доска задач', icon: LayoutGrid, roles: STAFF, sec: 'Работа' },
  { id: 'board', label: 'Мои задачи', icon: SquareCheckBig, roles: STAFF, sec: 'Работа' },
  { id: 'notes', label: 'Заметки', icon: StickyNote, roles: STAFF, sec: 'Работа' },
  { id: 'report', label: 'Недельный отчёт', icon: FileText, roles: STAFF, sec: 'Работа' },
  { id: 'queue', label: 'Очередь', icon: Inbox, roles: STAFF, sec: 'Работа' },
  { id: 'mine', label: 'Мои заявки', icon: Send, roles: ['manager', 'executor', 'requester'], sec: 'Работа' },
  { id: 'new', label: 'Новая заявка', icon: Plus, roles: ['requester'], sec: 'Работа' },
  { id: 'cases', label: 'Кейсы и жалобы', icon: Siren, roles: ['manager', 'executor', 'requester'], sec: 'Работа' },
  { id: 'leads', label: 'Будущие партнёры', icon: Handshake, roles: ['manager', 'executor', 'requester'], sec: 'Работа' },
  // у отдела по работе с партнёрами первым разделом остаются «Мои заявки»
  { id: 'notes', label: 'Заметки', icon: StickyNote, roles: ['requester'], sec: 'Работа' },
  // доступ к «Боту заявок» выдаётся по сотрудникам (таблица bot_access), а не по роли
  { id: 'bot', label: 'Бот заявок', icon: Bot, roles: ['manager', 'executor', 'requester'], bot: true, sec: 'Работа' },
  { id: 'bin', label: 'Архив и корзина', icon: Archive, roles: ['manager', 'executor', 'requester'], sec: 'Работа' },
  { id: 'notifications', label: 'Уведомления', icon: BellIcon, roles: ['manager', 'executor', 'requester'], sec: 'Работа' },
  { id: 'person', label: 'Сотрудник', icon: UserRound, roles: STAFF, navFor: [], sec: 'Управление' },
  { id: 'motivation', label: 'KPI и награды', icon: Trophy, roles: STAFF, sec: 'Управление' },
  { id: 'reports', label: 'Аналитика', icon: BarChart3, roles: STAFF, sec: 'Управление' },
  { id: 'people', label: 'Команда и настройки', icon: Users, roles: ['manager'], sec: 'Управление' },
  { id: 'import', label: 'Импорт', icon: Upload, roles: ['manager'], sec: 'Управление' },
  { id: 'profile', label: 'Профиль', icon: UserRound, roles: ['requester', 'manager', 'executor'], navFor: ['requester'], sec: 'Управление' },
  { id: 'help', label: 'Как пользоваться', icon: LifeBuoy, roles: ['requester', 'manager', 'executor'], sec: 'Помощь' },
]
const ALIASES = { team: 'tasks' }

const readHash = () => window.location.hash.replace(/^#\/?/, '').split('/')
// открытая поверх страницы задача хранится в адресе (?task=ID), чтобы пережить обновление страницы
const taskInUrl = () => Number(new URLSearchParams(window.location.search).get('task')) || null
const setTaskInUrl = (id) => {
  const u = new URL(window.location.href)
  if (id) u.searchParams.set('task', id)
  else u.searchParams.delete('task')
  if (u.href !== window.location.href) window.history.replaceState(null, '', u.href)
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [me, setMe] = useState(null)
  const [profiles, setProfiles] = useState([])
  const [teams, setTeams] = useState([])
  const [members, setMembers] = useState([])
  const [types, setTypes] = useState([])
  const [route, setRoute] = useState(readHash())
  const [openTaskId, setOpenTaskId] = useState(null)
  const [newTask, setNewTask] = useState(null) // { defaults } — открыта форма новой задачи
  const [version, setVersion] = useState(0)
  const [queueCount, setQueueCount] = useState(0)
  const [askedCount, setAskedCount] = useState(0) // запросы на задачи, которые ждут моего ответа
  const [toastMsg, setToastMsg] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  // уровень доступа к «Боту заявок»: undefined — ещё грузится, null — нет
  const [botLevel, setBotLevel] = useState(undefined)
  // тур по сайту при первом входе (на этом устройстве)
  const [tour, setTour] = useState(false)
  useEffect(() => {
    if (me?.id && me.active && !localStorage.getItem(TOUR_KEY(me.id)) && !navigator.webdriver) {
      // отмечаем сразу при показе: тур не должен возвращаться при каждом обновлении страницы
      const t = setTimeout(() => (localStorage.setItem(TOUR_KEY(me.id), '1'), setTour(true)), 900)
      return () => clearTimeout(t)
    }
  }, [me?.id, me?.active])
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'collapsed')
  // тема-скин только если она открыта сотруднику: иначе сбрасываем сохранённую
  useEffect(() => { const s = getSkin(); if (me && s) allowedSkins(me).then((ok) => !ok.includes(s.id) && setSkin(null)) }, [me])
  useEffect(() => { setCelebrateEffect(me?.effect) }, [me?.effect])
  const toggleSidebar = useCallback(() => setCollapsed((c) => (localStorage.setItem('sidebar', c ? 'open' : 'collapsed'), !c)), [])
  useEffect(() => {
    // «[» — скрыть или показать боковую панель, как в Linear
    const k = (e) => e.key === '[' && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.activeElement?.isContentEditable && toggleSidebar()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [toggleSidebar])

  useEffect(() => {
    if (!configured) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    const onHash = () => {
      const r = readHash()
      if (r[0] === 'task' && r[1]) setOpenTaskId(Number(r[1]))
      else (setOpenTaskId(null), setTaskInUrl(null))
      setRoute(r)
      setMenuOpen(false)
    }
    window.addEventListener('hashchange', onHash)
    const r = readHash()
    if (r[0] === 'task' && r[1]) setOpenTaskId(Number(r[1]))
    else if (taskInUrl()) setOpenTaskId(taskInUrl())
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
      supabase.from('task_types').select('*').order('sort').order('name'),
    ])
    setProfiles(p.data || [])
    setTeams(t.data || [])
    setMembers(m.data || [])
    setTypes(ty.data || [])
    return p.data || []
  }, [])

  useEffect(() => {
    if (!session) return
    loadRefs().then((list) => setMe(list.find((x) => x.id === session.user.id) || false))
  }, [session, loadRefs])

  // Живые обновления: правка задач у кого-то → перечитать
  useEffect(() => {
    if (!session) return
    let timer
    const bump = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setVersion((v) => v + 1), 500)
    }
    const ch = supabase.channel('tasks-live')
    for (const table of ['tasks', 'task_assignees', 'task_comments', 'task_checklist'])
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, bump)
    ch.subscribe()
    return () => supabase.removeChannel(ch)
  }, [session])

  useEffect(() => {
    if (!me || !STAFF.includes(me.role)) return
    supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('in_queue', true)
      .eq('status', 'new')
      .is('bin', null)
      .then(({ count }) => setQueueCount(count || 0))
  }, [me, version])

  useEffect(() => {
    if (!me?.id) return
    supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('request_to', me.id)
      .eq('request_state', 'pending')
      .is('bin', null)
      .then(({ count }) => setAskedCount(count || 0))
  }, [me?.id, version])

  useEffect(() => {
    if (!me?.id) return
    supabase.from('bot_access').select('level').eq('user_id', me.id).maybeSingle()
      .then(({ data, error }) => setBotLevel(error ? null : data?.level || null))
  }, [me?.id, version])
  useEffect(() => { if (!botLevel) resetPanel() }, [botLevel])
  usePanelRefresh(!!botLevel)
  const panel = usePanel()
  const agentN = useAgentCount(me?.id, !!botLevel || me?.role === 'manager', botLevel === 'answer' || me?.role === 'manager')
  const botCount = openCount(panel.data) + agentN.total

  const toast = useCallback((text, err) => {
    setToastMsg({ text, err })
    clearTimeout(window.__toastT)
    window.__toastT = setTimeout(() => setToastMsg(null), err ? 5000 : 2500)
  }, [])

  // задания: сервер проверяет при входе и выдаёт награды
  const meId = me?.id
  useEffect(() => {
    if (!meId) return
    callFn('quests', { action: 'check' }).then(async (r) => {
      if (!r.granted?.length) return
      celebrate()
      toast(`Задание выполнено: ${r.granted.map((id) => questById[id]?.title).join(', ')}. Награда — в Профиле.`)
      // без полной перезагрузки справочников, чтобы не мешать открытой задаче
      setMe((m) => (m ? { ...m, quests: r.quests, skins: r.skins } : m))
    }).catch((e) => console.warn('quests:', e.message))
  }, [meId])

  const ctx = useMemo(
    () => ({
      me,
      botLevel,
      profiles,
      teams,
      members,
      types,
      version,
      toast,
      refresh: () => setVersion((v) => v + 1),
      reloadRefs: async () => {
        const list = await loadRefs()
        setMe(list.find((x) => x.id === session?.user.id) || false)
      },
      openTask: (id) => (setOpenTaskId(id), readHash()[0] !== 'task' && setTaskInUrl(id)),
      newTask: (defaults = {}) => setNewTask({ defaults }),
      nameOf: (id) => profiles.find((p) => p.id === id)?.full_name || '—',
      typeOf: (id) => types.find((t) => t.id === id),
      go: (page) => (window.location.hash = page),
    }),
    [me, botLevel, profiles, teams, members, types, version, loadRefs, session, toast]
  )

  if (!configured)
    return (
      <div className="center-box">
        <h2>Сайт ещё не подключён к базе</h2>
        <p>Добавьте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY в настройки хостинга и пересоберите сайт.</p>
      </div>
    )
  if (session === undefined) return <div className="center-box">Загрузка…</div>
  if (!session) return <><ClockWarning /><Login /></>
  if (me === null) return <div className="center-box">Загрузка профиля…</div>
  if (!me || !me.active)
    return (
      <div className="center-box">
        <p>{me ? 'Доступ отключён.' : 'Профиль не найден.'} Обратитесь к руководителю.</p>
        <button className="btn" onClick={() => supabase.auth.signOut()}>Выйти</button>
      </div>
    )

  if (claudeAsk()) return <ConnectClaude me={me} ask={claudeAsk()} />

  const pages = PAGES.filter((p) => p.roles.includes(me.role) && (!p.bot || botLevel))
  const wanted = ALIASES[route[0]] || route[0]
  // при обновлении страницы на #bot ждём уровень доступа, а не перебрасываем на главную
  if (wanted === 'bot' && botLevel === undefined) return <div className="center-box">Загрузка…</div>
  const current = pages.find((p) => p.id === wanted) || pages[0]
  const isStaff = STAFF.includes(me.role)
  const openNew = () => (isStaff ? setNewTask({ defaults: {} }) : ctx.go('new'))

  const navPages = pages.filter((p) => !p.navFor || p.navFor.includes(me.role))
  const sections = [...new Set(navPages.map((p) => p.sec))]

  return (
    <AppCtx.Provider value={ctx}>
      <div className="layout">
        {menuOpen && <div className="side-scrim" onClick={() => setMenuOpen(false)} />}
        <aside className={`sidebar${menuOpen ? ' open' : ''}${collapsed ? ' collapsed' : ''}`}>
          <div className="ws">
            <img className="ws-logo ws-mark" src="/favicon.svg" alt="" />
            <div className="ws-text">
              <div className="ws-name">shop.tasks<span className="ws-dot">.</span></div>
              <div className="ws-sub">Задачи Alif Shop</div>
            </div>
            <button className="btn ghost icon sm side-toggle" title={collapsed ? 'Показать панель  [' : 'Скрыть панель  ['} onClick={toggleSidebar}>
              {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>
          <div className="side-new">
            <button className="btn primary" title={isStaff ? 'Новая задача' : 'Новая заявка'} onClick={() => (setMenuOpen(false), openNew())}>
              <Plus size={16} /> <span className="lbl">{isStaff ? 'Новая задача' : 'Новая заявка'}</span>
            </button>
          </div>
          <nav className="nav">
            {sections.map((sec) => (
              <div key={sec} style={{ display: 'contents' }}>
                <div className="nav-sec">{sec}</div>
                {pages
                  .filter((p) => p.sec === sec && p.id !== 'new' && (!p.navFor || p.navFor.includes(me.role)))
                  .map((p) => (
                    <a key={p.id} href={`#${p.id}`} title={p.label} className={p.id === current.id ? 'active' : ''} onClick={() => setMenuOpen(false)}>
                      <p.icon size={17} /> <span className="lbl">{p.label}</span>
                      {p.id === 'queue' && queueCount > 0 && <span className="badge">{queueCount}</span>}
                      {p.id === 'bot' && botCount > 0 && <span className="badge" title="Открытые вопросы, новые сообщения и ответы агента">{botCount}</span>}
                      {p.id === (isStaff ? 'board' : 'mine') && askedCount > 0 && <span className="badge" title="Ждут вашего ответа">{askedCount}</span>}
                    </a>
                  ))}
              </div>
            ))}
          </nav>
        </aside>

        <main className="content">
          <ClockWarning />
          <header className="header">

            {isStaff && <GlobalSearch />}
            <span className="grow" />
            <Bell />
            <ThemeToggle />
            <MeMenu me={me} />
          </header>
          <div className="topbar">
            <button className="btn ghost icon" onClick={() => setMenuOpen(true)} aria-label="Меню"><Menu size={20} /></button>
            <div className="t">{current.label}</div>
            <Bell />
            <ThemeToggle />
            <MeMenu me={me} compact />
          </div>
          {current.id !== 'help' && <PageHint page={current.id} role={me.role} />}
          {current.id === 'home' && <Home />}
          {current.id === 'tasks' && <TasksBoard key="all" />}
          {current.id === 'board' && <TasksBoard key="mine" mine />}
          {current.id === 'notes' && <Notes />}
          {current.id === 'notifications' && <Notifications />}
          {current.id === 'leads' && <Leads openId={Number(route[1]) || null} />}
          {current.id === 'queue' && <Queue />}
          {current.id === 'new' && <NewRequest />}
          {current.id === 'mine' && <MyRequests />}
          {current.id === 'cases' && <Cases />}
          {current.id === 'bin' && <Bin />}
          {current.id === 'person' && <Person id={route[1]} />}
          {current.id === 'report' && <WeeklyReport route={route} />}
            {current.id === 'motivation' && <Motivation />}
          {current.id === 'bot' && <BotPanel />}
          {current.id === 'reports' && <Reports />}
          {current.id === 'people' && <People />}
          {current.id === 'import' && <Import />}
          {current.id === 'profile' && <Profile />}
          {current.id === 'help' && <Help onTour={() => setTour(true)} />}
        </main>

        <nav className="bottom-nav">
          {isStaff ? (
            <>
              <a href="#home" className={current.id === 'home' ? 'active' : ''}><HomeIcon size={20} />Главная</a>
              <a href="#tasks" className={current.id === 'tasks' ? 'active' : ''}><LayoutGrid size={20} />Доска</a>
              <button onClick={openNew} aria-label="Новая задача"><span className="plus"><Plus size={20} /></span></button>
              <a href="#queue" className={current.id === 'queue' ? 'active' : ''}>
                <Inbox size={20} />Очередь{queueCount > 0 && <span className="badge">{queueCount}</span>}
              </a>
              <button onClick={() => setMenuOpen(true)}><MoreHorizontal size={20} />Ещё</button>
            </>
          ) : (
            <>
              <a href="#mine" className={current.id === 'mine' ? 'active' : ''}><Send size={20} />Заявки{askedCount > 0 && <span className="badge">{askedCount}</span>}</a>
              <a href="#cases" className={current.id === 'cases' ? 'active' : ''}><Siren size={20} />Кейсы</a>
              <a href="#new" aria-label="Новая заявка"><span className="plus"><Plus size={20} /></span></a>
              <a href="#profile" className={current.id === 'profile' ? 'active' : ''}><UserRound size={20} />Профиль</a>
            </>
          )}
        </nav>
      </div>

      {openTaskId && (
        <TaskPanel
          id={openTaskId}
          onClose={() => {
            setOpenTaskId(null)
            setTaskInUrl(null)
            if (route[0] === 'task') window.location.hash = isStaff ? 'tasks' : 'mine'
          }}
        />
      )}
      {newTask && (
        <Dialog title="Новая задача" wide onClose={() => setNewTask(null)}>
          <NewRequest embedded defaults={newTask.defaults} onDone={() => setNewTask(null)} />
        </Dialog>
      )}
      {tour && <Tour role={me.role} onDone={() => (localStorage.setItem(TOUR_KEY(me.id), '1'), setTour(false))} />}
      {toastMsg && <div className={`toast${toastMsg.err ? ' err' : ''}`}>{toastMsg.text}</div>}
    </AppCtx.Provider>
  )
}

// Профиль справа сверху: имя, роль, профиль и выход
function MeMenu({ me, compact }) {
  return (
    <Popover right trigger={
      <button className="me-btn" title="Профиль">
        <Avatar id={me.id} name={me.full_name} lg />
        {!compact && <span className="nm">{me.full_name}</span>}
      </button>
    }>
      {(close) => (
        <>
          <div className="me-card">
            <Avatar id={me.id} name={me.full_name} lg />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{me.full_name}</div>
              <div className="muted small">{ROLE_LABEL[me.role]} · {me.email}</div>
            </div>
          </div>
          <div className="pop-sep" />
          <a className="pop-item" href="#profile" onClick={close} style={{ color: 'inherit' }}><UserRound size={15} /> Профиль и уведомления</a>
          <button className="pop-item" onClick={() => supabase.auth.signOut()}><LogOut size={15} /> Выйти</button>
        </>
      )}
    </Popover>
  )
}

// Быстрый поиск задачи по названию, партнёру или номеру
function GlobalSearch() {
  const [q, setQ] = useState('')
  const [res, setRes] = useState([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) return setRes([])
    const t = setTimeout(async () => {
      const safe = term.replace(/[%,()]/g, ' ')
      let req = supabase.from('tasks').select('id,title,partner,status,in_queue,type_id').or('bin.is.null,bin.neq.trash').order('created_at', { ascending: false }).limit(8)
      req = /^\d+$/.test(safe) ? req.or(`id.eq.${safe},title.ilike.%${safe}%`) : req.or(`title.ilike.%${safe}%,partner.ilike.%${safe}%`)
      const { data } = await req
      setRes(data || [])
    }, 200)
    return () => clearTimeout(t)
  }, [q])
  return (
    <Popover open={open && q.trim().length >= 2} onOpenChange={setOpen} trigger={
      <div className="gsearch">
        <Search size={15} />
        <input placeholder="Найти задачу, партнёра или №…" value={q} onChange={(e) => (setQ(e.target.value), setOpen(true))} onFocus={() => setOpen(true)} />
      </div>
    }>
      {(close) => (
        <SearchResults res={res} onPick={() => (close(), setQ(''))} />
      )}
    </Popover>
  )
}

function SearchResults({ res, onPick }) {
  const { openTask, typeOf } = useAppCtx()
  if (!res.length) return <div className="faint small" style={{ padding: 8 }}>Ничего не найдено</div>
  return res.map((t) => (
    <button key={t.id} className="pop-item" onClick={() => (onPick(), openTask(t.id))}>
      <TypeMark t={typeOf(t.type_id)} />
      <span className="grow">{t.title}{t.partner ? <span className="faint"> · {t.partner}</span> : ''}</span>
      <span className="faint small">№{t.id}</span>
    </button>
  ))
}
