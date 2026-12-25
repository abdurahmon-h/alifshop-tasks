export const STATUSES = [
  { id: 'new', label: 'Новая' },
  { id: 'in_progress', label: 'В обработке' },
  { id: 'done', label: 'Завершена' },
  { id: 'not_done', label: 'Не завершена' },
]
export const STATUS_LABEL = { new: 'Новая', in_progress: 'В обработке', done: 'Завершена', not_done: 'Не завершена', postponed: 'Отложена' }

export const PRIORITIES = [
  { id: 'high', label: 'Высокий' },
  { id: 'medium', label: 'Средний' },
  { id: 'low', label: 'Низкий' },
]
export const PRIORITY_LABEL = { high: 'Высокий', medium: 'Средний', low: 'Низкий' }
export const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 }

export const ROLES = [
  { id: 'manager', label: 'Руководитель' },
  { id: 'executor', label: 'Исполнитель' },
  { id: 'requester', label: 'Пользователь (ставит задачи)' },
]
export const ROLE_LABEL = { manager: 'Руководитель', executor: 'Исполнитель', requester: 'Пользователь' }

export const REASONS = [
  'Партнёр не прислал фото',
  'Партнёр не прислал данные о товаре',
  'Нет нужной категории',
  'Товар нельзя добавить',
  'Дубль задачи',
  'Отменено партнёром',
  'Другое',
]

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('ru-RU') : '')
export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

// Иконки и цвета типов задач: берём из базы, для старых записей — по названию
const TYPE_LOOK = {
  'Добавление товаров': ['🛍️', 'purple'],
  'Создание категории': ['📂', 'amber'],
  'Исправление карточек': ['🛠️', 'purple'],
  'Виджеты и баннеры': ['🖼️', 'pink'],
  'Другое': ['📌', 'gray'],
}
export const typeIcon = (t) => (t ? t.icon || (TYPE_LOOK[t.name] || ['📋'])[0] : '📋')
export const typeColor = (t) => (t ? t.color || (TYPE_LOOK[t.name] || [0, 'gray'])[1] : 'gray')
export const PRIORITY_COLOR = { high: 'red', medium: 'amber', low: 'gray' }
export const COLORS = ['gray', 'red', 'amber', 'yellow', 'green', 'blue', 'purple', 'pink']
export const TYPE_GROUPS = ['Партнёры', 'Контент', 'Категории', 'Маркетинг', 'Аналитика', 'Менеджмент', 'Жалобы', 'Общее']
export const CASE_GROUP = 'Жалобы'
export const isCaseType = (t) => t?.grp === CASE_GROUP
export const initials = (name = '') =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?'
const AV = ['#4c6ef5', '#e64980', '#12b886', '#fd7e14', '#7950f2', '#15aabf']
export const avatarColor = (id = '') => {
  let h = 0
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return AV[h % AV.length]
}
// Статус для показа: задача без исполнителя в очереди — «В очереди»
export const statusKey = (t) => (t.request_state ? (t.request_state === 'pending' ? 'asked' : 'declined') : t.in_queue && (t.status === 'new' || t.status === 'postponed') ? (t.status === 'postponed' ? 'postponed' : 'queue') : t.status)
export const STATUS_VIEW = { queue: 'В очереди', new: 'Новая', in_progress: 'В обработке', done: 'Завершена', not_done: 'Не завершена', postponed: 'Отложена', asked: 'Ждёт ответа', declined: 'Отклонена' }
export const isOverdue = (t) => t.due_date && !t.closed_at && new Date(t.due_date) < new Date(new Date().toDateString())
export const fmtShort = (d) => (d ? new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '')
export const ago = (d) => {
  const s = (Date.now() - new Date(d)) / 1000
  if (s < 60) return 'только что'
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} дн назад`
  return fmtDateTime(d)
}
