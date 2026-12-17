import { useEffect, useState } from 'react'

// Если часы на устройстве сбиты, вход в Supabase постоянно «истекает» и сбрасывается.
// Сверяем время устройства со временем сервера и предупреждаем.
export default function ClockWarning() {
  const [skew, setSkew] = useState(0)
  useEffect(() => {
    const t0 = Date.now()
    fetch(`/favicon.svg?t=${t0}`, { method: 'HEAD', cache: 'no-store' })
      .then((r) => {
        const d = r.headers.get('date')
        if (!d) return
        const local = (t0 + Date.now()) / 2
        setSkew(local - new Date(d).getTime())
      })
      .catch(() => {})
  }, [])
  if (Math.abs(skew) < 3 * 60 * 1000) return null
  const min = Math.round(Math.abs(skew) / 60000)
  const human = min >= 60 ? `${Math.round(min / 60)} ч` : `${min} мин`
  return (
    <div className="clock-warn">
      ⏰ Время на этом устройстве {skew > 0 ? 'спешит' : 'отстаёт'} на {human}. Из-за этого сайт может выкидывать из аккаунта.
      Включите в настройках «Дата и время» → «Устанавливать автоматически» и обновите страницу.
    </div>
  )
}
