/**
 * Київський час на сервері.
 *
 * Сервер працює в UTC, а все, що бачать клієнт і співробітники — години роботи
 * відділень, «бронь до …», час у картках, «сьогодні» у звітах, — живе за Києвом.
 * Різниця то дві години (взимку), то три (влітку), тому зсув не можна вписати
 * числом: до 29.11.2026 у картках стояло «+3 години», і всю зиму час у них
 * був на годину більший за справжній. Тут зсув береться з бази часових поясів.
 */

const TZ = 'Europe/Kyiv'

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/** Складові дати так, як їх показує годинник у Києві. */
export function kyivParts(d: Date) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]))
  return {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour), minute: Number(p.minute), second: Number(p.second),
  }
}

/** На скільки хвилин Київ попереду UTC у цю мить (120 взимку, 180 влітку). */
export function kyivOffsetMinutes(d: Date): number {
  const k = kyivParts(d)
  const asUtc = Date.UTC(k.year, k.month - 1, k.day, k.hour, k.minute, k.second)
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60_000)
}

/**
 * Момент, коли в Києві буде hh:mm того самого київського дня, що й `day`.
 * hh = 24 означає північ наприкінці цього дня.
 */
export function atKyivTime(day: Date, hh: number, mm = 0): Date {
  const k = kyivParts(day)
  const guess = Date.UTC(k.year, k.month - 1, k.day, hh, mm)
  // Зсув беремо на сам цей момент: у ніч переходу на літній час він інший
  const first = new Date(guess - kyivOffsetMinutes(new Date(guess)) * 60_000)
  return new Date(guess - kyivOffsetMinutes(first) * 60_000)
}

/** Початок сьогоднішнього дня за Києвом — для звітів «за сьогодні». */
export function startOfKyivDay(now = new Date()): Date {
  return atKyivTime(now, 0, 0)
}

const MONTHS_UA = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']
const pad = (n: number) => String(n).padStart(2, '0')

/** «4 вересня, 12:40» за Києвом. */
export function kyivWhen(d: Date): string {
  const k = kyivParts(d)
  return `${k.day} ${MONTHS_UA[k.month - 1]}, ${pad(k.hour)}:${pad(k.minute)}`
}

/** «27.09 14:30» за Києвом. */
export function kyivShort(d: Date): string {
  const k = kyivParts(d)
  return `${pad(k.day)}.${pad(k.month)} ${pad(k.hour)}:${pad(k.minute)}`
}

/** «29.11.2026, 16:24» за Києвом. */
export function kyivStamp(d: Date): string {
  const k = kyivParts(d)
  return `${pad(k.day)}.${pad(k.month)}.${k.year}, ${pad(k.hour)}:${pad(k.minute)}`
}
