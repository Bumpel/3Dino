import { describe, expect, it } from 'vitest'
import { json, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp()
type ErrorBody = { error: { code: string; details?: { path: string }[] } }

describe('Benutzerverwaltung', () => {
  it('nur Admins dürfen verwalten', async () => {
    const { headers } = await userWithCookie(ctx, 'nutzer')
    expect((await ctx.app.inject({ url: '/api/users', headers })).statusCode).toBe(403)
    const res = await ctx.app.inject({ method: 'POST', url: '/api/users', headers, payload: {} })
    expect(res.statusCode).toBe(403)
  })

  it('anlegen, doppelte Namen (auch Groß/Klein), ungültige Namen', async () => {
    const { headers } = await userWithCookie(ctx, 'chef', 'admin')
    const payload = { username: 'Anna', displayName: 'Anna', password: 'langes-passwort-1' }
    const created = await ctx.app.inject({ method: 'POST', url: '/api/users', headers, payload })
    expect(created.statusCode).toBe(201)
    expect(json<{ user: { username: string; role: string } }>(created).user).toMatchObject({
      username: 'anna',
      role: 'user',
    })
    expect(created.body).not.toContain('password')
    const dup = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers,
      payload: { ...payload, username: 'ANNA' },
    })
    expect(json<ErrorBody>(dup).error.code).toBe('USERNAME_TAKEN')
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers,
      payload: { ...payload, username: 'A B' },
    })
    expect(bad.statusCode).toBe(400)
    expect(json<ErrorBody>(bad).error.details?.[0]?.path).toBe('username')
  })

  it('ändern, unbekannte ID, letzter Admin', async () => {
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    const anna = await userWithCookie(ctx, 'anna')
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${anna.user.id}`,
      headers: admin.headers,
      payload: { role: 'admin', displayName: 'Anna B.' },
    })
    expect(json<{ user: { role: string } }>(res).user.role).toBe('admin')
    expect(
      (await ctx.app.inject({ method: 'PATCH', url: '/api/users/999', headers: admin.headers, payload: {} }))
        .statusCode,
    ).toBe(404)
    // Anna wieder zurückstufen geht, weil chef Admin bleibt; chef selbst zurückstufen danach nicht mehr
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${anna.user.id}`,
      headers: admin.headers,
      payload: { role: 'user' },
    })
    const last = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${admin.user.id}`,
      headers: admin.headers,
      payload: { isActive: false },
    })
    expect(json<ErrorBody>(last).error.code).toBe('LAST_ADMIN')
  })

  it('Admin setzt ein Passwort zurück, alte Sessions enden', async () => {
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    const bert = await userWithCookie(ctx, 'bert')
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/users/${bert.user.id}/password`,
      headers: admin.headers,
      payload: { password: 'neues-langes-passwort' },
    })
    expect(res.statusCode).toBe(200)
    expect((await ctx.app.inject({ url: '/api/auth/me', headers: bert.headers })).statusCode).toBe(401)
  })

  it('Gruppenseite zählt Wünsche, Modelle und Dokumente', async () => {
    const anna = await userWithCookie(ctx, 'anna')
    await ctx.app.inject({
      method: 'POST',
      url: '/api/wishlist/items',
      headers: anna.headers,
      payload: { name: 'Pinsel' },
    })
    await ctx.app.inject({
      method: 'POST',
      url: '/api/wishlist/items',
      headers: anna.headers,
      payload: { name: 'Shop', category: 'links' },
    })
    const bert = await userWithCookie(ctx, 'bert')
    for (const name of ['a', 'b', 'c']) {
      await ctx.app.inject({ method: 'POST', url: '/api/wishlist/items', headers: bert.headers, payload: { name } })
    }
    const res = await ctx.app.inject({ url: '/api/group', headers: anna.headers })
    const members = json<{ members: { username: string; openWishes: number; models: number }[] }>(res).members
    // Regression: Zähler müssen je Benutzer stimmen (nicht für alle gleich)
    expect(members.map((m) => [m.username, m.openWishes, m.models])).toEqual([
      ['anna', 1, 0],
      ['bert', 3, 0],
    ])
  })
})

describe('Fehlerformat', () => {
  it('404 und kaputtes JSON im einheitlichen Format', async () => {
    const notFound = await ctx.app.inject({ url: '/api/gibtsnicht' })
    expect(json<ErrorBody>(notFound).error.code).toBe('NOT_FOUND')
    const broken = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{kaputt',
    })
    expect(broken.statusCode).toBe(400)
    expect(json<ErrorBody>(broken).error.code).toBe('BAD_REQUEST')
  })
})
