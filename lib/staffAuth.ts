import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Сесія робочого столу: підписана кука, а не пароль — вхід підтверджує
 * бот, а браузер після цього «пам'ятає» співробітника.
 *
 * Строк — 30 днів від останнього користування: поки людина відкриває робочий
 * стіл, кука раз на добу тихо оновлюється (refreshedSessionCookie), а забутий
 * чи загублений пристрій сам втрачає доступ за місяць. До 08.12.2026 сесія
 * жила рік без продовження — загублений телефон лишався з доступом до
 * телефонів клієнтів аж до вимкнення співробітника.
 */
export const SESSION_COOKIE = 'imperial_staff'
export const VERIFIER_COOKIE = 'imperial_staff_verifier'
const SESSION_MAX_AGE_SEC = 30 * 24 * 3600
/** Не частіше, ніж раз на добу, видаємо свіжу куку — щоб не слати її на кожне опитування */
const SESSION_REFRESH_AFTER_SEC = 24 * 3600
/** Перехідне вікно зі старих річних сесій — до 15.12.2026 включно; після цієї дати блок можна прибрати */
const LEGACY_CUTOVER_MS = Date.UTC(2026, 11, 8, 15, 0)
const LEGACY_GRACE_UNTIL_MS = Date.UTC(2026, 11, 15, 22, 0)
const LEGACY_MAX_AGE_SEC = 365 * 24 * 3600
const VERIFIER_MAX_AGE_SEC = 10 * 60

function secret(): string {
  const s = process.env.PAYLOAD_SECRET
  // Порожній ключ підписував би сесію передбачувано — краще впасти явно,
  // ніж мовчки видавати підробні сесії всім охочим.
  if (!s) throw new Error('PAYLOAD_SECRET не задано — підпис сесії неможливий')
  return s
}

function sign(value: string): string {
  return createHmac('sha256', secret()).update(value).digest('base64url')
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export function createSessionToken(recipientId: string): string {
  const payload = `${recipientId}.${Date.now()}`
  return `${payload}.${sign(payload)}`
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [recipientId, issuedAt, sig] = parts
  const expected = sign(`${recipientId}.${issuedAt}`)
  if (!safeEqual(expected, sig)) return null
  const age = (Date.now() - Number(issuedAt)) / 1000
  if (!Number.isFinite(age) || age < 0) return null
  if (age > SESSION_MAX_AGE_SEC) {
    // Перехід з річної сесії: куки, видані до зміни, ще тиждень приймаємо —
    // хто працює, отримає свіжу 30-денну при першому ж відкритті й нічого не
    // помітить; на покинутих пристроях старий вхід згасне разом з цим вікном.
    const legacy = Number(issuedAt) < LEGACY_CUTOVER_MS && Date.now() < LEGACY_GRACE_UNTIL_MS
      && age <= LEGACY_MAX_AGE_SEC
    if (!legacy) return null
  }
  return recipientId
}

/**
 * Свіжа кука для чинної сесії, якщо їй більше доби; інакше null.
 * Викликати там, де робочий стіл і так регулярно ходить на сервер.
 */
export function refreshedSessionCookie(token: string | undefined | null): string | null {
  const recipientId = verifySessionToken(token)
  if (!recipientId || !token) return null
  const issuedAt = Number(token.split('.')[1])
  if ((Date.now() - issuedAt) / 1000 < SESSION_REFRESH_AFTER_SEC) return null
  return sessionCookieHeader(createSessionToken(recipientId))
}

export function sessionCookieHeader(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SEC}${secure}`
}

export function clearCookieHeader(): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
}

/**
 * Verifier — секрет входу, який знає лише браузер, що його розпочав.
 * Бот його ніколи не бачить і не передає, тож самого токена з посилання
 * замало, щоб забрати сесію: її отримає лише той, хто сам натиснув
 * «Увійти» на цій сторінці.
 */
export function verifierCookieHeader(verifier: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${VERIFIER_COOKIE}=${verifier}; Path=/api/staff-auth; HttpOnly; SameSite=Lax; Max-Age=${VERIFIER_MAX_AGE_SEC}${secure}`
}

export function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null
  const m = cookieHeader.match(new RegExp(`(?:^|; )${name}=([^;]+)`))
  return m ? decodeURIComponent(m[1]) : null
}

export function verifierMatches(stored: string | null | undefined, given: string | null): boolean {
  if (!stored || !given) return false
  return safeEqual(stored, given)
}
