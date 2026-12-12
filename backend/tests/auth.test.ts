import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { checkPasswordRules, hashPassword, verifyPassword } from '../src/auth/password.ts'
import { LoginThrottle } from '../src/auth/throttle.ts'
import { sessions } from '../src/db/schema.ts'
import { json, login, makeUser, PASSWORD, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp()

describe('Passwörter', () => {
  it('hasht mit Salt und prüft richtig', async () => {
    const a = await hashPassword('geheimes-passwort')
    const b = await hashPassword('geheimes-passwort')
    expect(a).not.toBe('geheimes-passwort')
    expect(a).not.toBe(b)
    expect(a.startsWith('$argon2id$')).toBe(true)
    expect(await verifyPassword(a, 'geheimes-passwort')).toBe(true)
    expect(await verifyPassword(a, 'falsch')).toBe(false)
    expect(await verifyPassword('kaputter-hash', 'x')).toBe(false)
  })
  it('kennt die Regeln', () => {
    expect(checkPasswordRules('kurz')).toHaveLength(1)
    expect(checkPasswordRules(' mit-leerzeichen ')).toHaveLength(1)
    expect(checkPasswordRules('lang-genug-ok')).toEqual([])
  })
})

describe('LoginThrottle', () => {
  it('sperrt nach 5 Fehlversuchen und gibt nach Ablauf wieder frei', () => {
    let now = 0
    const t = new LoginThrottle(5, 60_000, () => now)
    for (let i = 0; i < 5; i++) t.fail(['ip:1'])
    expect(t.retryAfter(['ip:1'])).toBe(60)
    now = 60_001
    expect(t.retryAfter(['ip:1'])).toBe(0)
  })
})

describe('Anmeldung', () => {
  it('ohne Anmeldung ist alles außer Health und Login gesperrt', async () => {
    for (const url of [
      '/api/auth/me',
      '/api/models',
      '/api/documents',
      '/api/wishlists/me',
      '/api/group',
      '/api/users',
    ]) {
      const res = await ctx.app.inject({ url })
      expect(res.statusCode, url).toBe(401)
      expect(json<{ error: { code: string } }>(res).error.code).toBe('UNAUTHENTICATED')
    }
    expect((await ctx.app.inject({ url: '/api/health' })).statusCode).toBe(200)
  })

  it('Login setzt ein sicheres Cookie, me liefert den Benutzer ohne Passwort-Hash', async () => {
    await makeUser(ctx.db, 'anna')
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'Anna', password: PASSWORD },
    })
    expect(res.statusCode).toBe(200)
    const cookie = res.cookies.find((c) => c.name === 'session')
    expect(cookie?.httpOnly).toBe(true)
    expect(cookie?.sameSite).toBe('Lax')
    const me = await ctx.app.inject({ url: '/api/auth/me', headers: { cookie: `session=${cookie?.value}` } })
    expect(json<{ user: { username: string } }>(me).user.username).toBe('anna')
    expect(me.body).not.toContain('password')
  })

  it('gleiche Antwort für falsches Passwort und unbekannten Benutzer', async () => {
    await makeUser(ctx.db, 'bert')
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'bert', password: 'falsch-falsch' },
    })
    const unknown = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'niemand', password: 'falsch-falsch' },
    })
    expect(wrong.statusCode).toBe(401)
    expect(wrong.body).toBe(unknown.body)
  })

  it('deaktivierte Benutzer können sich nicht anmelden und werden abgemeldet', async () => {
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    const user = await userWithCookie(ctx, 'carl')
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${user.user.id}`,
      headers: admin.headers,
      payload: { isActive: false },
    })
    expect(res.statusCode).toBe(200)
    expect((await ctx.app.inject({ url: '/api/auth/me', headers: user.headers })).statusCode).toBe(401)
    const again = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'carl', password: PASSWORD },
    })
    expect(again.statusCode).toBe(401)
  })

  it('Logout beendet die Session, abgelaufene Sessions gelten nicht', async () => {
    const { headers } = await userWithCookie(ctx, 'dora')
    expect((await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers })).statusCode).toBe(200)
    expect((await ctx.app.inject({ url: '/api/auth/me', headers })).statusCode).toBe(401)
    const second = await login(ctx.app, 'dora')
    await ctx.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) })
    expect((await ctx.app.inject({ url: '/api/auth/me', headers: second })).statusCode).toBe(401)
  })

  it('in der Datenbank steht nur der Hash des Tokens', async () => {
    const { headers } = await userWithCookie(ctx, 'emil')
    const token = headers.cookie.split('=')[1]
    const rows = await ctx.db.execute(sql`select id from sessions`)
    expect(rows.rows[0]?.id).toMatch(/^[0-9a-f]{64}$/)
    expect(rows.rows[0]?.id).not.toBe(token)
  })

  it('sperrt nach 5 Fehlversuchen mit 429', async () => {
    await makeUser(ctx.db, 'fritz')
    for (let i = 0; i < 5; i++) {
      await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'fritz', password: 'falsch-falsch' },
      })
    }
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'fritz', password: PASSWORD },
    })
    expect(res.statusCode).toBe(429)
    expect(res.headers['retry-after']).toBeDefined()
  })

  it('lehnt ändernde Anfragen von fremden Seiten ab', async () => {
    await makeUser(ctx.db, 'gina')
    const evil = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://boese.example' },
      payload: { username: 'gina', password: PASSWORD },
    })
    expect(evil.statusCode).toBe(403)
    const own = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'http://localhost:80', host: 'localhost:80' },
      payload: { username: 'gina', password: PASSWORD },
    })
    expect(own.statusCode).toBe(200)
  })
})

describe('Profil', () => {
  it('Anzeigename ändern, Rolle nicht', async () => {
    const { headers } = await userWithCookie(ctx, 'hans')
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers,
      payload: { displayName: 'Hans M.', role: 'admin' },
    })
    expect(res.statusCode).toBe(200)
    expect(json<{ user: { displayName: string; role: string } }>(res).user).toMatchObject({
      displayName: 'Hans M.',
      role: 'user',
    })
  })

  it('Passwort ändern: altes prüfen, Regeln prüfen, andere Sessions beenden', async () => {
    const { headers } = await userWithCookie(ctx, 'ida')
    const other = await login(ctx.app, 'ida')
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers,
      payload: { currentPassword: 'falsch', newPassword: 'neues-langes-passwort' },
    })
    expect(json<{ error: { code: string } }>(wrong).error.code).toBe('WRONG_PASSWORD')
    const weak = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers,
      payload: { currentPassword: PASSWORD, newPassword: 'kurz' },
    })
    expect(weak.statusCode).toBe(400)
    const ok = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers,
      payload: { currentPassword: PASSWORD, newPassword: 'neues-langes-passwort' },
    })
    expect(ok.statusCode).toBe(200)
    expect((await ctx.app.inject({ url: '/api/auth/me', headers })).statusCode).toBe(200)
    expect((await ctx.app.inject({ url: '/api/auth/me', headers: other })).statusCode).toBe(401)
    await login(ctx.app, 'ida', 'neues-langes-passwort')
  })
})
