import type { Payload } from 'payload'
import { atKyivTime, kyivParts } from './kyiv.ts'

/**
 * Автовідповідь у неробочий час.
 *
 * Клієнт пише в бот уночі по оцінці чи на гарячу лінію — заявка, як і завжди,
 * одразу йде на робочий стіл і оцінювачам, а клієнт отримує одне коротке
 * повідомлення, що відповідь буде в робочий час. Години й текст — в адмінці:
 * Налаштування → «Онлайн з / Онлайн до / Відповідь поза графіком»
 * ({from} і {to} у тексті замінюються на години).
 */

const DEFAULT_TEXT = '🌙 Ми отримали ваше повідомлення. Відповімо в робочий час — щодня з {from} до {to}.'

/** «09:00» → хвилини від півночі; сміття → null. */
function minutesOf(v: unknown): number | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(v ?? ''))
  if (!m) return null
  const h = Number(m[1]); const mm = Number(m[2])
  return h <= 24 && mm < 60 ? h * 60 + mm : null
}

/** «09:00» → «9:00» — так, як пишуть людям. */
const human = (mins: number) => `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`

/**
 * Початок поточного неробочого проміжку (момент закриття) або null, якщо зараз
 * робочий час. Усе за Києвом. Чиста функція — щоб перевірялась без бази.
 */
export function offHoursStart(now: Date, from: unknown, to: unknown): Date | null {
  const f = minutesOf(from); const t = minutesOf(to)
  if (f == null || t == null || f >= t) return null // години не задані чи задані навиворіт — мовчимо
  const k = kyivParts(now)
  const cur = k.hour * 60 + k.minute
  if (cur >= f && cur < t) return null
  // після закриття — від сьогоднішнього закриття; до відкриття — від учорашнього
  const day = cur >= t ? now : new Date(now.getTime() - 24 * 3600_000)
  return atKyivTime(day, Math.floor(t / 60), t % 60)
}

export type OffHours = { start: Date; text: string }

/** Чи зараз неробочий час — і який текст надіслати клієнту. */
export async function offHoursNow(payload: Payload, now = new Date()): Promise<OffHours | null> {
  try {
    const s = await payload.findGlobal({ slug: 'settings', locale: 'uk', depth: 0, overrideAccess: true }) as Record<string, unknown>
    const start = offHoursStart(now, s.chatFrom, s.chatTo)
    if (!start) return null
    const f = minutesOf(s.chatFrom) as number; const t = minutesOf(s.chatTo) as number
    const tpl = String(s.chatOffline || '').includes('{from}') ? String(s.chatOffline) : DEFAULT_TEXT
    return { start, text: tpl.replace(/\{from\}/g, human(f)).replace(/\{to\}/g, human(t)) }
  } catch {
    return null // автовідповідь не має ламати сам бот
  }
}

type ThreadEntry = { from?: string; at?: string }

/**
 * Чи слати автовідповідь цьому клієнту зараз: один раз за неробочий проміжок
 * і лише якщо за цей проміжок йому ще ніхто з команди не відповів.
 */
export async function shouldSendOffHours(
  payload: Payload, chat: string, off: OffHours, thread?: ThreadEntry[] | null,
): Promise<boolean> {
  const since = off.start.getTime()
  const staffReplied = (thread || []).some((e) => e.from && e.from !== 'клієнт' && new Date(String(e.at)).getTime() >= since)
  if (staffReplied) return false
  try {
    const { totalDocs } = await payload.count({
      collection: 'bot-events', overrideAccess: true,
      where: { and: [
        { chatId: { equals: chat } },
        { eventType: { equals: 'offhours_notice' } },
        { createdAt: { greater_than: off.start.toISOString() } },
      ] },
    })
    return totalDocs === 0
  } catch {
    return false
  }
}
