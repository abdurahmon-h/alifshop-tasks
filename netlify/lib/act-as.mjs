import { createClient } from '@supabase/supabase-js'
import { admin, SUPABASE_URL } from './shared.mjs'

// Вход самого сотрудника на сервере: права проверяет база (RLS), в истории задачи стоит он.
const PUBLIC_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_MEHshlv-BiH0RA83Kcn1PQ_yICvrtOZ'

// Одноразовая ссылка у сотрудника одна: новая гасит прежнюю, а Claude вызывает действия и параллельно.
// Поэтому неудачный вход повторяем со случайной паузой, чтобы вызовы разошлись. Задач вход не касается.
export async function signInAs(me) {
  for (let n = 1; ; n++) {
    const db = createClient(SUPABASE_URL, PUBLIC_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const made = await admin.auth.admin.generateLink({ type: 'magiclink', email: me.email })
    const r = made.error ? made : await db.auth.verifyOtp({ token_hash: made.data.properties.hashed_token, type: 'email' })
    if (!r.error) {
      if (r.data.user?.id !== me.id) throw new Error('вход не того сотрудника')
      return { db, token: r.data.session.access_token }
    }
    if (r.error.status === 429 || n === 8) throw r.error // лимит запросов повтором не обойти
    await new Promise((ok) => setTimeout(ok, 50 + Math.random() * 300 * n))
  }
}
