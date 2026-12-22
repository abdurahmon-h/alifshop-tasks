// Задания и награды. Один список для сайта (показ) и сервера (проверка и выдача).
export const QUESTS = [
  { id: 'telegram', title: 'Подключить Telegram-бота', skins: ['space', 'ocean', 'mountains', 'aurora'] },
  { id: 'avatar', title: 'Поставить фото в профиль', skins: ['sunset'] },
  { id: 'kudos3', title: 'Отправить 3 «Спасибо» коллегам', skins: ['notebook'], target: 3 },
  { id: 'ontime5', title: 'Закрыть 5 задач подряд в срок', skins: ['forest'], target: 5 },
  { id: 'products100', title: 'Добавить 100 товаров за месяц', skins: ['terminal'], rank: 'Контент-машина', target: 100 },
  { id: 'partners3', title: 'Подключить 3 новых партнёров', skins: ['samarkand'], rank: 'Охотник за партнёрами', target: 3 },
  { id: 'cases5', title: 'Закрыть 5 жалоб, каждую за 24 часа', skins: ['neon'], rank: 'Мастер жалоб', target: 5 },
  { id: 'cleanweek', title: 'Неделя без просрочек (от 3 закрытых задач)', skins: ['snow'] },
  { id: 'plan', title: 'Выполнить личный план месяца', skins: ['aurora-live'], rank: 'Человек-план' },
  { id: 'top', title: 'Первое место в рейтинге месяца', skins: ['saga'], rank: 'Лучший месяца', monthly: true },
]

// Рамки аватара и эффекты закрытия задачи открываются по числу выполненных заданий
export const FRAMES = [
  { id: 'bronze', label: 'Бронзовая', need: 3 },
  { id: 'silver', label: 'Серебряная', need: 6 },
  { id: 'gold', label: 'Золотая', need: 9 },
]
export const EFFECTS = [
  { id: 'stars', label: 'Звездопад', need: 2 },
  { id: 'fireworks', label: 'Салют', need: 5 },
]

export const questById = Object.fromEntries(QUESTS.map((q) => [q.id, q]))
export const skinsFor = (done) => [...new Set(done.flatMap((id) => questById[id]?.skins || []))]
export const ranksFor = (done) => done.map((id) => questById[id]?.rank).filter(Boolean)
export const framesFor = (done) => FRAMES.filter((f) => done.length >= f.need).map((f) => f.id)
export const effectsFor = (done) => EFFECTS.filter((f) => done.length >= f.need).map((f) => f.id)
export const RANK_OF = Object.fromEntries(QUESTS.filter((q) => q.rank).map((q) => [q.rank, q.id]))
