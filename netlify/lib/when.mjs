// «Напомни 4 января в 10»: достаёт из текста задачи время напоминания и убирает эти слова из названия.
// Считаем по Душанбе (UTC+5): «местное» время храним как UTC и сдвигаем в самом конце.
const H = 36e5, D = 24 * H, TZ = 5 * H
const L = '(?<![а-яёa-z\\d])', R = '(?![а-яёa-z\\d])' // \b не понимает кириллицу
const re = (s) => new RegExp(L + s + R, 'i')
const MONTHS = ['январ[яь]', 'феврал[яь]', 'марта?', 'апрел[яь]', 'ма[яй]', 'июн[яь]', 'июл[яь]', 'августа?', 'сентябр[яь]', 'октябр[яь]', 'ноябр[яь]', 'декабр[яь]']
const DAYS = ['воскресенье', 'понедельник', 'вторник', 'сред[ау]', 'четверг', 'пятниц[ау]', 'суббот[ау]']
const NUM = { один: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, десять: 10 }
const N = `\\d{1,3}|${Object.keys(NUM).join('|')}`
const num = (s) => (s ? NUM[s.toLowerCase()] || Number(s) : 1)
const PRE = '(?:(?:на|к|ко|до|в|во|с)\\s+)?'
const RANGE = '(\\d{1,2})(?:-?го)?(?:\\s*(?:,|-|–|—|или|и|либо|до)\\s*(\\d{1,2})(?:-?го)?)?'

// Просьба напомнить. «Напомнить партнёру…» сюда не входит: это сама задача, а не просьба к боту.
const ASK = new RegExp(`${L}(?:напомни(?:те|шь)?(?:\\s+(?:мне|нам))?|напомню(?!,?\\s+что${R})|напомнить\\s+(?:мне|нам)|(?:поставь|поставьте|сделай|добавь)\\s+(?:мне\\s+)?напоминание)${R}(?:,?\\s*пожалуйста${R})?(?:,?\\s*(?:о\\s+том,?\\s+)?(?:чтобы|что\\s+(?:нужно|надо))${R})?`, 'i')

const midnight = (t) => Math.floor(t / D) * D
function onDate(d, m, y, now) {
  const make = (yy) => { const t = Date.UTC(yy, m, d), x = new Date(t); return x.getUTCMonth() === m && x.getUTCDate() === d ? t : null }
  if (y) return make(y < 100 ? 2000 + y : y)
  const year = new Date(now).getUTCFullYear(), t = make(year)
  return t !== null && t < midnight(now) ? make(year + 1) : t // дата уже прошла — значит, следующий год
}
// Каждое правило: выражение → { day, last } (начало дня) или { exact } (точный момент)
const RULES = [
  [re(`${PRE}${RANGE}\\s+(${MONTHS.join('|')})(?:\\s+(\\d{4})(?:\\s+года)?)?`), (m, now) => {
    const mon = MONTHS.findIndex((x) => new RegExp(`^${x}$`, 'i').test(m[3])), y = Number(m[4]) || 0
    return { day: onDate(+m[1], mon, y, now), last: m[2] && onDate(+m[2], mon, y, now) }
  }],
  [re(`${PRE}(\\d{1,2})\\.(\\d{2})(?:\\.(\\d{4}|\\d{2}))?`), (m, now) => (+m[2] >= 1 && +m[2] <= 12 ? { day: onDate(+m[1], +m[2] - 1, Number(m[3]) || 0, now) } : null)],
  [re(`${PRE}${RANGE}\\s+числа`), (m, now) => {
    const x = new Date(now), of = (d) => { for (let i = 0; i < 3; i++) { const t = Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + i, d); if (new Date(t).getUTCDate() === d && t >= midnight(now)) return t } return null }
    return { day: of(+m[1]), last: m[2] && of(+m[2]) }
  }],
  [re(`${PRE}(послезавтра|завтра|сегодня)`), (m, now) => ({ day: midnight(now) + { сегодня: 0, завтра: 1, послезавтра: 2 }[m[1].toLowerCase()] * D })],
  [re('через\\s+(?:(полчаса)|(?:(' + N + ')(?:\\s*(?:-|–|или)\\s*(?:' + N + '))?\\s+)?(минут[уы]?|час(?:а|ов)?|день|дня|дней|недел[юиь]|месяц(?:а|ев)?))'), (m, now) => {
    if (m[1]) return { exact: now + H / 2 }
    const n = num(m[2]), u = m[3].toLowerCase()
    if (u.startsWith('мин')) return { exact: now + n * 6e4 }
    if (u.startsWith('час')) return { exact: now + n * H }
    if (u.startsWith('мес')) { const x = new Date(midnight(now)); const day = x.getUTCDate(); x.setUTCMonth(x.getUTCMonth() + n); if (x.getUTCDate() !== day) x.setUTCDate(0); return { day: x.getTime() } }
    return { day: midnight(now) + n * (u.startsWith('нед') ? 7 : 1) * D }
  }],
  [re(`${PRE}(?:(?:следующий|следующую|эту|этот)\\s+)?(${DAYS.join('|')})`), (m, now) => {
    const to = DAYS.findIndex((x) => new RegExp(`^${x}$`, 'i').test(m[1])), from = new Date(now).getUTCDay()
    return { day: midnight(now) + ((to - from + 7) % 7 || 7) * D }
  }],
]
const PART = '(утра|дня|вечера|ночи)'
const CLOCK = re(`(?:(?:в|к|на)\\s+)?(\\d{1,2}):(\\d{2})(?:\\s+${PART})?`)
const HOUR = re(`(?:в|к|на)\\s+(\\d{1,2})(?:\\s+час(?:а|ов)?(?:\\s+${PART})?|\\s+${PART})`)
const BARE = [/(?<=\u0001[\s,]*)(?:в|к|на)\s+(\d{1,2})(?![а-яё\d.:])/i, /(?:в|к|на)\s+(\d{1,2})(?=[\s,]*\u0001)/i] // «завтра в 10», «в 10 завтра»
const SOFT = [[re('утром|с утра'), 9], [re('в обед|дн[её]м'), 13], [re('вечером'), 18]]

function clock(s) {
  let m = CLOCK.exec(s), h, min = 0, part
  if (m) { h = +m[1]; min = +m[2]; part = m[3] } else if ((m = HOUR.exec(s))) { h = +m[1]; part = m[2] || m[3] } else if ((m = BARE[0].exec(s) || BARE[1].exec(s))) h = +m[1]
  else { for (const [x, at] of SOFT) if ((m = x.exec(s))) return { m, h: at, min: 0 } ; return null }
  if (h > 23 || min > 59) return null
  if (h < 12 && (/дня|вечера/i.test(part || '') || (!part && h >= 1 && h <= 6))) h += 12 // «в 3» днём, а не ночью
  if (h === 12 && /ночи/i.test(part || '')) h = 0
  return { m, h, min }
}
const cut = (s, m) => `${s.slice(0, m.index)}\u0001${s.slice(m.index + m[0].length)}`
const EMPTY = /^(?:об этом|про это|это|мне|нам|пожалуйста|и|а|чтобы|ещё|еще|потом)$/i
const tidy = (s) => s.replace(/\u0001/g, ' ').replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/^[\s,.;:–—-]+|[\s,;:–—-]+$/g, '').replace(/,+(?=[.!?]?$)/, '').trim()

function moment(s, now) {
  let hit = null
  for (const [x, f] of RULES) { const m = x.exec(s), v = m && f(m, now); if (v && (v.exact || v.day != null)) { hit = v; s = cut(s, m); break } }
  if (hit?.exact) return { at: hit.exact, last: hit.exact, rest: s }
  const c = clock(s)
  if (!hit && !c) return null
  if (c) s = cut(s, c.m)
  let day = hit ? hit.day : midnight(now), at = day + (c ? c.h * H + c.min * 6e4 : 9 * H)
  if (at <= now) {
    if (!hit) at += D // время сегодня уже прошло
    else if (!c) at = now + H // «сегодня» без времени
    else return null
  }
  return { at, last: Math.max(at, hit?.last || 0), rest: s }
}

// → null, если напомнить не просили; { text, at: null }, если просили, но срок непонятен;
// иначе { text без просьбы, at: Date, due: 'ГГГГ-ММ-ДД' }
export function readReminder(text, nowMs = Date.now()) {
  const now = nowMs + TZ
  const parts = text.split(/((?<=[.!?])\s+|\n+)/) // разделители остаются на нечётных местах
  const i = parts.findIndex((p, n) => n % 2 === 0 && ASK.test(p))
  if (i < 0) return null
  let got = moment(parts[i].replace(ASK, '\u0001'), now)
  const inside = !!got
  if (!got) for (let n = 0; n < parts.length && !got; n += 2) if (n !== i) got = moment(parts[n], now) // дата в соседней фразе
  if (!got) return /напомню/i.test(parts[i]) ? null : { text, at: null }
  const rest = tidy(inside ? got.rest : parts[i].replace(ASK, '\u0001'))
  const bare = rest.replace(/[.!?]+$/, '')
  if (!bare || EMPTY.test(bare)) parts.splice(Math.max(i - 1, 0), 2) // от фразы ничего не осталось
  else parts[i] = rest[0].toUpperCase() + rest.slice(1)
  return { text: parts.join('').trim() || text, at: new Date(got.at - TZ), due: new Date(got.last).toISOString().slice(0, 10) }
}

const NAMES = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
export function sayWhen(at) {
  const x = new Date(at.getTime() + TZ), p = (n) => String(n).padStart(2, '0')
  return `${x.getUTCDate()} ${NAMES[x.getUTCMonth()]} в ${x.getUTCHours()}:${p(x.getUTCMinutes())}`
}
