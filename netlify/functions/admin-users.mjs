import { admin, json, currentProfile, safe } from '../lib/shared.mjs'

// Управление аккаунтами: только руководитель
export default safe(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const me = await currentProfile(req)
  if (!me || me.role !== 'manager') return json({ error: 'Только для руководителя' }, 403)
  const body = await req.json().catch(() => ({}))

  if (body.action === 'create') {
    const { email, password, full_name, role } = body
    if (!email || !password || password.length < 8) return json({ error: 'Нужны почта и пароль от 8 символов' }, 400)
    if (!['manager', 'executor', 'requester'].includes(role)) return json({ error: 'Неизвестная роль' }, 400)
    const mail = email.trim().toLowerCase()
    // Сотрудник с такой почтой уже был: если его удаляли — восстанавливаем
    const { data: existing } = await admin.from('profiles').select('id, deleted_at, active').ilike('email', mail).maybeSingle()
    if (existing) {
      if (!existing.deleted_at && existing.active) return json({ error: 'Сотрудник с такой почтой уже есть в списке' }, 400)
      const { error: uErr } = await admin.auth.admin.updateUserById(existing.id, { password, ban_duration: 'none', email_confirm: true, user_metadata: { full_name } })
      if (uErr) return json({ error: uErr.message }, 400)
      const { error: rErr } = await admin.from('profiles')
        .update({ full_name: full_name || mail, role, active: true, deleted_at: null }).eq('id', existing.id)
      if (rErr) return json({ error: rErr.message }, 400)
      return json({ ok: true, id: existing.id, restored: true })
    }
    const { data, error } = await admin.auth.admin.createUser({
      email: mail,
      password,
      email_confirm: true,
      user_metadata: { full_name },
    })
    if (error) return json({ error: /already/i.test(error.message) ? 'Пользователь с такой почтой уже зарегистрирован' : error.message }, 400)
    const { error: pErr } = await admin.from('profiles').upsert({ id: data.user.id, full_name: full_name || email, email: data.user.email, role })
    if (pErr) return json({ error: pErr.message }, 400)
    return json({ ok: true, id: data.user.id })
  }

  if (body.action === 'password') {
    if (!body.password || body.password.length < 8) return json({ error: 'Пароль от 8 символов' }, 400)
    const { error } = await admin.auth.admin.updateUserById(body.userId, { password: body.password })
    return error ? json({ error: error.message }, 400) : json({ ok: true })
  }

  if (body.action === 'disable' || body.action === 'enable') {
    if (body.userId === me.id) return json({ error: 'Нельзя отключить себя' }, 400)
    const active = body.action === 'enable'
    const { error } = await admin.auth.admin.updateUserById(body.userId, { ban_duration: active ? 'none' : '876000h' })
    if (error) return json({ error: error.message }, 400)
    await admin.from('profiles').update({ active }).eq('id', body.userId)
    return json({ ok: true })
  }

  if (body.action === 'delete') {
    if (body.userId === me.id) return json({ error: 'Нельзя удалить себя' }, 400)
    // Мягкое удаление: вход закрыт, из списков пропадает, а имя остаётся в истории задач
    const { error } = await admin.auth.admin.updateUserById(body.userId, { ban_duration: '876000h' })
    if (error) return json({ error: error.message }, 400)
    await admin.from('team_members').delete().eq('user_id', body.userId)
    const { error: pErr } = await admin.from('profiles')
      .update({ active: false, deleted_at: new Date().toISOString(), telegram_chat_id: null }).eq('id', body.userId)
    if (pErr) return json({ error: pErr.message }, 400)
    return json({ ok: true })
  }

  return json({ error: 'Неизвестное действие' }, 400)
})
