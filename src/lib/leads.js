import Papa from 'papaparse'
import shops from '../shops.json'

export const LEAD_FIELDS = [
  { id: 'name', label: 'Название магазина', re: /назван|магазин|партн|компан|бренд|name|shop/i },
  { id: 'address', label: 'Адрес', re: /адрес|город|локац|address/i },
  { id: 'person', label: 'Контактное лицо', re: /контакт|лицо|человек|^имя$|фио|менеджер|person/i },
  { id: 'phone', label: 'Телефон', re: /тел|номер|phone|whatsapp/i },
  { id: 'link', label: 'Ссылка', re: /ссыл|сайт|инстаграм|instagram|link|url|site/i },
  { id: 'goods', label: 'Категория товаров', re: /категор|товар|продают|ассортимент|goods/i },
  { id: 'note', label: 'Заметка', re: /замет|коммент|примеч|note/i },
]
// порядок проверки: «Контактный телефон» — телефон, «Адрес магазина» — адрес, «Контакт партнёра» — человек
const HEAD_ORDER = ['phone', 'link', 'address', 'goods', 'note', 'person', 'name']

export const normName = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const PARTNERS = new Set(shops.map(normName))
export const isPartner = (name) => PARTNERS.has(normName(name))

// Разобрать вставку из Excel, Google Таблиц или CSV. Есть строка заголовков — раскладываем по ней,
// нет — колонки идут по порядку LEAD_FIELDS.
export function parseLeads(text) {
  if (!text.trim()) return { rows: [], headed: false }
  // одна колонка без табов — это просто список названий, запятые в нём не разделители
  const first = text.split('\n')[0]
  const delimiter = text.includes('\t') ? '\t' : first.includes(';') ? ';' : first.includes(',') ? ',' : '\t'
  const data = Papa.parse(text.replace(/^\uFEFF/, ''), { delimiter, skipEmptyLines: 'greedy' }).data.map((r) => r.map((c) => String(c).trim()))
  const head = (data[0] || []).map((c) => (c.length <= 40 ? HEAD_ORDER.find((id) => LEAD_FIELDS.find((f) => f.id === id).re.test(c)) : undefined))
  const uniq = new Set(head.filter(Boolean))
  const filled = (data[0] || []).filter(Boolean).length
  // заголовок: узнали колонку названия и большинство остальных, и в строке нет цифр телефона
  const headed = uniq.has('name') && uniq.size * 2 > filled && !data[0].some((c) => /\d{5}/.test(c))
    && (filled > 1 || /^(название|магазин|партн[её]р)(\s+(магазина|партн[её]ра))?$/i.test(data[0].find(Boolean)))
  const cols = headed ? head.map((id, i) => (head.indexOf(id) === i ? id : undefined)) : LEAD_FIELDS.map((f) => f.id)
  const rows = (headed ? data.slice(1) : data)
    .map((r) => Object.fromEntries(LEAD_FIELDS.map((f) => [f.id, r[cols.indexOf(f.id)] || ''])))
    .filter((r) => r.name)
  return { rows, headed }
}

// Ссылка из поля: открываем только http(s), «сайт.tj» дополняем до https://
export const linkHref = (s) => {
  const v = String(s || '').trim()
  if (/^https?:\/\/\S+$/i.test(v)) return v
  return /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(\/\S*)?$/u.test(v) ? `https://${v}` : null
}
export const linkLabel = (s) => String(s || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
// звонок возможен, если в поле один номер
export const telHref = (s) => {
  const v = String(s || '').trim()
  const digits = v.replace(/\D/g, '')
  return /^[+\d\s()-]+$/.test(v) && digits.length >= 5 && digits.length <= 15 ? `tel:${v.startsWith('+') ? '+' : ''}${digits}` : null
}

export const LEAD_STATUS = {
  free: { label: 'Свободен', cls: 'c-gray' },
  work: { label: 'В работе', cls: 'c-blue' },
  talked: { label: 'Задача закрыта', cls: 'c-amber' },
  agreed: { label: 'Договорились', cls: 'c-green' },
  refused: { label: 'Отказ', cls: 'c-red' },
}
const isOpenTask = (t) => t.status !== 'done' && t.status !== 'not_done'
// задачи приходят от новых к старым
export const leadState = (lead, tasks = []) => {
  const open = tasks.find(isOpenTask)
  return { id: lead.result || (open ? 'work' : tasks.length ? 'talked' : 'free'), open, last: open || tasks[0] }
}
