// Темы оформления (скины). Пока доступны только владельцу; позже станут наградами.
import { applyTheme } from './theme.js'

export const SKINS = [
  { id: 'saga', label: 'Звёздная сага', mode: 'dark', anim: true, sw: ['#05060b', '#ff4d4d', '#3fa9ff'] },
  { id: 'space', label: 'Космос', mode: 'dark', sw: ['#0b0820', '#8b7bff', '#ff7bd5'] },
  { id: 'ocean', label: 'Океан', mode: 'light', sw: ['#c6eaf1', '#00a6c8', '#005f80'] },
  { id: 'mountains', label: 'Горы', mode: 'light', sw: ['#f8efe2', '#9bb5c9', '#2f4f45'] },
  { id: 'aurora', label: 'Северное сияние', mode: 'dark', sw: ['#071c22', '#4ff0bd', '#8a7bff'] },
  { id: 'forest', label: 'Лес', mode: 'light', sw: ['#eef2ea', '#8bc26a', '#3d5e3a'] },
  { id: 'sunset', label: 'Закат', mode: 'light', sw: ['#ffe9d6', '#ff8a4c', '#c99ac9'] },
  { id: 'neon', label: 'Неоновый город', mode: 'dark', sw: ['#0d0716', '#ff3ec8', '#00e5ff'] },
  { id: 'terminal', label: 'Терминал', mode: 'dark', sw: ['#030a04', '#39ff78', '#2a7d43'] },
  { id: 'notebook', label: 'Блокнот', mode: 'light', sw: ['#fbf8f1', '#fff3a8', '#2f5bd3'] },
  { id: 'blueprint', label: 'Чертёж', mode: 'dark', sw: ['#0f3a78', '#ffffff', '#a9c3ec'] },
  { id: 'brutal', label: 'Брутализм', mode: 'light', sw: ['#ff90e8', '#90f0ff', '#111111'] },
  { id: 'arcade', label: 'Аркада', mode: 'dark', sw: ['#1a1033', '#ffde00', '#ff3b6b'] },
  { id: 'samarkand', label: 'Самарканд', mode: 'light', sw: ['#0c2a4a', '#1a5fa8', '#e8b43a'] },
  { id: 'snow', label: 'Снегопад', mode: 'light', anim: true, sw: ['#1a2c4c', '#ffffff', '#2a7de1'] },
  { id: 'cosmos', label: 'Живой космос', mode: 'dark', anim: true, sw: ['#070514', '#7840ff', '#00a0ff'] },
  { id: 'aquarium', label: 'Аквариум', mode: 'light', anim: true, sw: ['#0a7aa0', '#8fdcec', '#033148'] },
  { id: 'aurora-live', label: 'Живое сияние', mode: 'dark', anim: true, sw: ['#050d12', '#4ff0bd', '#8a7bff'] },
]

// Хэш почты владельца (SHA-256), чтобы не хранить саму почту в коде сайта
const OWNERS = ['91ea8fea18ad28b02dab08ac37736cb5f1b3cdb97319c3b6a190613cead538db', ...(import.meta.env.VITE_SKIN_OWNERS || '').split(',').filter(Boolean)]

export async function canUseSkins(email) {
  if (!email || !crypto?.subtle) return false
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()))
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return OWNERS.includes(hex)
}

// Темы-награды: открываются за задания (сейчас — подключить Telegram-бота)
export const REWARD_SKINS = ['space', 'ocean', 'mountains', 'aurora']
export const QUEST = { id: 'telegram', title: 'Подключите Telegram-бота', task: 'подключить Telegram-бота', hint: 'Откроются 4 темы. Кнопка — в блоке «Уведомления в Telegram» ниже.' }

// Какие темы доступны сотруднику: владельцу — все, остальным — открытые наградой
export async function allowedSkins(me) {
  if (!me) return []
  if (await canUseSkins(me.email)) return SKINS.map((s) => s.id)
  return me.skins || []
}

export const getSkin = () => SKINS.find((s) => s.id === localStorage.getItem('skin')) || null

export function setSkin(id) {
  if (id) localStorage.setItem('skin', id)
  else localStorage.removeItem('skin')
  applyTheme()
  window.dispatchEvent(new Event('themechange'))
}
