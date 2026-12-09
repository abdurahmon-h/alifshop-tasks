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
