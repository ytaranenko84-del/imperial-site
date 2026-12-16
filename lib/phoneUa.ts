/**
 * Перевірка номера з форм сайту (бронь, оцінка, годинники; ТОП пересилає сюди ж).
 * Приймаємо лише український мобільний: 0XXXXXXXXX, 380XXXXXXXXX, +380…,
 * або 9 цифр без нуля (на телефоні часто так вводять). Городські й іноземні — ні:
 * відповідаємо в Telegram чи SMS, а туди потрібен мобільний.
 *
 * Рішення власника 16.12.2026 — після того як хтось програмою надіслав броні
 * з номером +380 000 000 000.
 */

// Коди мобільних операторів України (дві цифри після 0)
const MOBILE_CODES = new Set([
  '39', '50', '63', '66', '67', '68', '73', '75', '77',
  '89', '91', '92', '93', '94', '95', '96', '97', '98', '99',
])

/** Повертає номер у вигляді +380XXXXXXXXX або null, якщо це не український мобільний. */
export function normalizeUaMobile(raw: unknown): string | null {
  const s = String(raw ?? '').trim()
  // Літери в номері — точно не номер
  if (/[a-zA-Zа-яА-ЯіїєґІЇЄҐ]/.test(s)) return null
  const d = s.replace(/\D/g, '')

  let nine: string
  if (d.length === 12 && d.startsWith('380')) nine = d.slice(3)
  else if (d.length === 11 && d.startsWith('80')) nine = d.slice(2) // старе «8 0XX…»
  else if (d.length === 10 && d.startsWith('0')) nine = d.slice(1)
  else if (d.length === 9 && d[0] !== '0') nine = d
  else return null

  if (!MOBILE_CODES.has(nine.slice(0, 2))) return null
  // Сам номер з однакових цифр: 000 00 00, 111 11 11…
  if (/^(\d)\1{6}$/.test(nine.slice(2))) return null

  return `+380${nine}`
}

export const PHONE_ERROR_UK = 'Перевірте номер телефону — потрібен український мобільний, наприклад 067 123 45 67'
export const PHONE_ERROR_RU = 'Проверьте номер телефона — нужен украинский мобильный, например 067 123 45 67'
