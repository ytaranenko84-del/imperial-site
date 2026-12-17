import type { getPayload } from 'payload'

/**
 * Захист форм від напливу.
 *
 * Сервер без пам'яті між запитами — лічильник у змінній тут не працює, тож
 * рахуємо хіти в окремій таблиці. Три незалежні межі: з одного номера
 * телефону (де він є), з однієї IP-адреси, і всього на форму — без перевірки
 * по IP досить просто щоразу підставляти новий номер телефону, щоб обійти
 * ліміт «з одного номера», а спільний ліміт «на всю форму» без цього ж сам
 * стає зброєю: один повільний скрипт тримає його заповненим і блокує форму
 * геть усім справжнім клієнтам.
 */

export type Limits = {
  /** Скільки за годину з одного номера телефону (форми без телефону — пропускають) */
  perPhone?: number
  /** Скільки за десять хвилин з однієї IP */
  perIp: number
  /** Скільки за десять хвилин узагалі на цю форму */
  perSite: number
  /**
   * Скільки за годину з однієї IP. Хто перевищив — блок цієї IP на цій формі
   * на blockHours (за замовчуванням добу). Від скриптів, що повільно перебирають
   * (15.12.2026: 8 броней і 13 спроб входу з одного сервера — під старими межами).
   */
  perIpHour?: number
  blockHours?: number
}

type Identity = { phone?: string; ip?: string }

export async function tooManyRequests(
  payload: Awaited<ReturnType<typeof getPayload>>,
  scope: string,
  identity: Identity,
  limits: Limits,
): Promise<string | null> {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()

  try {
    const digits = identity.phone ? identity.phone.replace(/\D/g, '').slice(-9) : ''
    if (digits && limits.perPhone) {
      // Рахуємо лише справді прийняті заявки з цього номера (recordAccepted),
      // а не спроби: інакше після кількох невдалих відправок (погана мережа,
      // не той формат фото) клієнт чув «вже прийнято», хоча не збереглось нічого.
      const { totalDocs } = await payload.count({
        collection: 'rate-limit-hits', overrideAccess: true,
        where: {
          and: [
            { scope: { equals: `${scope}:accepted` } },
            { phone: { equals: digits } },
            { createdAt: { greater_than: hourAgo } },
          ],
        },
      })
      if (totalDocs >= limits.perPhone) {
        return 'Ми вже отримали ваші заявки з цього номера — зв’яжемось найближчим часом.'
      }
    }

    if (identity.ip && limits.perIpHour) {
      const blockedSince = new Date(Date.now() - (limits.blockHours ?? 24) * 60 * 60 * 1000).toISOString()
      const blockMsg = 'Забагато запитів з вашої мережі. Спробуйте пізніше або зателефонуйте нам.'
      const { totalDocs: blocked } = await payload.count({
        collection: 'rate-limit-hits', overrideAccess: true,
        where: {
          and: [
            { scope: { equals: `${scope}:blocked` } },
            { ip: { equals: identity.ip } },
            { createdAt: { greater_than: blockedSince } },
          ],
        },
      })
      if (blocked > 0) return blockMsg
      const { totalDocs: lastHour } = await payload.count({
        collection: 'rate-limit-hits', overrideAccess: true,
        where: {
          and: [
            { scope: { equals: scope } },
            { ip: { equals: identity.ip } },
            { createdAt: { greater_than: hourAgo } },
          ],
        },
      })
      if (lastHour >= limits.perIpHour) {
        await payload.create({
          collection: 'rate-limit-hits', overrideAccess: true,
          data: { scope: `${scope}:blocked`, ip: identity.ip },
        })
        return blockMsg
      }
    }

    if (identity.ip) {
      const { totalDocs } = await payload.count({
        collection: 'rate-limit-hits', overrideAccess: true,
        where: {
          and: [
            { scope: { equals: scope } },
            { ip: { equals: identity.ip } },
            { createdAt: { greater_than: tenMinAgo } },
          ],
        },
      })
      if (totalDocs >= limits.perIp) {
        return 'Забагато запитів з вашої мережі. Спробуйте, будь ласка, за кілька хвилин.'
      }
    }

    const { totalDocs: recent } = await payload.count({
      collection: 'rate-limit-hits', overrideAccess: true,
      where: { and: [{ scope: { equals: scope } }, { createdAt: { greater_than: tenMinAgo } }] },
    })
    if (recent >= limits.perSite) {
      return 'Зараз надто багато звернень. Спробуйте, будь ласка, за кілька хвилин.'
    }
  } catch {
    // Перевірка не має ставати причиною відмови в заявці
    return null
  }
  return null
}

/**
 * Пише хіт лічильника спроб (межі по IP і на всю форму). Викликати одразу після
 * tooManyRequests. Телефон сюди не передавати — для нього recordAccepted.
 */
export async function recordHit(
  payload: Awaited<ReturnType<typeof getPayload>>,
  scope: string,
  identity: Identity,
) {
  try {
    await payload.create({
      collection: 'rate-limit-hits', overrideAccess: true,
      data: {
        scope,
        ...(identity.phone ? { phone: identity.phone.replace(/\D/g, '').slice(-9) } : {}),
        ...(identity.ip ? { ip: identity.ip } : {}),
      },
    })
  } catch {
    // Хіт не критичний — головне, щоб сама заявка не постраждала
  }
}

/** Заявку з цього номера збережено — тепер вона рахується в межу «з одного номера». */
export async function recordAccepted(
  payload: Awaited<ReturnType<typeof getPayload>>,
  scope: string,
  phone: string,
) {
  const digits = phone.replace(/\D/g, '').slice(-9)
  if (!digits) return
  try {
    await payload.create({
      collection: 'rate-limit-hits', overrideAccess: true,
      data: { scope: `${scope}:accepted`, phone: digits },
    })
  } catch {
    // Не критично: у гіршому разі номер просто не впреться в межу
  }
}

/** IP клієнта з заголовків: Netlify підставляє свій, інакше — перший з x-forwarded-for. */
export function clientIp(req: Request): string {
  const nf = req.headers.get('x-nf-client-connection-ip')
  if (nf) return nf
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  return ''
}
