import { getPayload } from 'payload'
import config from '@payload-config'

/** Дані для сайту беруться з адмінки. Змінили прайс — змінилось на сторінці. */
export type Tariff = {
  metal: 'gold' | 'silver'
  purity: number | null
  purityLabel: string
  basePrice: number
  purchasePrice: number | null
  note?: string | null
  /** Дата прайсу, з якого взято цифри (поле «Затверджено» в адмінці). */
  approvedAt?: string | null
}

export type RateTier = {
  amountFrom: number
  amountTo: number | null
  rate: number
  unit: 'percent' | 'uah'
}

export type LoyaltyTier = {
  name: string
  color?: string | null
  metalBonus: number
  techBonus: number
  discount: number
  cashback: number
  amountFrom: number
  amountTo?: number | null
}

export type City = {
  slug: string
  name: string
  order: number
}

export type Branch = {
  id: string
  city: City
  address: string
  displayAddress?: string | null
  formerName?: string | null
  phone?: string | null
  transport?: string | null
  lat?: number | null
  lng?: number | null
  roundClock: boolean
  openTime?: string | null
  closeTime?: string | null
}

export type SiteData = {
  tariffs: Tariff[]
  rateTiers: RateTier[]
  loyaltyTiers: LoyaltyTier[]
  branches: Branch[]
  settings: Record<string, unknown>
}

/** Порожні дані, якщо база недоступна: сторінка має відкриватись у будь-якому разі. */
const EMPTY: SiteData = { tariffs: [], rateTiers: [], loyaltyTiers: [], branches: [], settings: {} }

/**
 * Лише налаштування. Сторінкам категорій більше нічого не треба, а повний
 * getSiteData тягнув би ще чотири запити до бази за океан — на кожен показ.
 */
export async function getSettings(locale: 'uk' | 'ru' = 'uk'): Promise<Record<string, unknown>> {
  try {
    const payload = await getPayload({ config })
    return (await payload.findGlobal({ slug: 'settings', locale, depth: 0 })) as Record<string, unknown>
  } catch {
    return {}
  }
}

export async function getSiteData(locale: 'uk' | 'ru' = 'uk'): Promise<SiteData> {
  try {
    const payload = await getPayload({ config })
    const opts = { locale, depth: 0, overrideAccess: true }

    const [tariffs, rateTiers, loyaltyTiers, branches, settings] = await Promise.all([
      payload.find({ collection: 'tariffs', limit: 100, sort: 'order', where: { active: { equals: true } }, ...opts }),
      payload.find({ collection: 'rate-tiers', limit: 50, sort: 'order', ...opts }),
      payload.find({ collection: 'loyalty-tiers', limit: 50, sort: 'order', ...opts }),
      payload.find({
        collection: 'branches', limit: 200, sort: 'slug', where: { active: { equals: true } }, ...opts, depth: 1,
      }),
      payload.findGlobal({ slug: 'settings', ...opts }),
    ])

    return {
      tariffs: tariffs.docs.map((d) => ({
        metal: d.metal as 'gold' | 'silver',
        purity: d.purity ?? null,
        purityLabel: String(d.purityLabel),
        basePrice: Number(d.basePrice),
        purchasePrice: d.purchasePrice != null ? Number(d.purchasePrice) : null,
        note: d.note ?? null,
        approvedAt: (d.approvedAt as string | null | undefined) ?? null,
      })),
      rateTiers: rateTiers.docs.map((d) => ({
        amountFrom: Number(d.amountFrom),
        amountTo: d.amountTo != null ? Number(d.amountTo) : null,
        rate: Number(d.rate),
        unit: (d.unit as 'percent' | 'uah') || 'percent',
      })),
      loyaltyTiers: loyaltyTiers.docs.map((d) => ({
        name: String(d.name),
        color: d.color ?? null,
        metalBonus: Number(d.metalBonus ?? 0),
        techBonus: Number(d.techBonus ?? 0),
        discount: Number(d.discount ?? 0),
        cashback: Number(d.cashback ?? 0),
        amountFrom: Number(d.amountFrom ?? 0),
        amountTo: d.amountTo != null ? Number(d.amountTo) : null,
      })),
      branches: branches.docs.map((d) => {
        const s = (d.schedule || {}) as Record<string, unknown>
        const c = (d.coords || {}) as Record<string, unknown>
        const cityDoc = (typeof d.city === 'object' ? d.city : null) as Record<string, unknown> | null
        return {
          id: String(d.id),
          city: {
            slug: String(cityDoc?.slug || ''),
            name: String(cityDoc?.name || ''),
            order: Number(cityDoc?.order ?? 0),
          },
          address: String(d.address),
          displayAddress: (d.displayAddress as string) ?? null,
          formerName: (d.formerName as string) ?? null,
          phone: (d.phone as string) ?? null,
          transport: (d.transport as string) ?? null,
          lat: c.lat != null ? Number(c.lat) : null,
          lng: c.lng != null ? Number(c.lng) : null,
          roundClock: Boolean(s.roundClock),
          openTime: (s.openTime as string) ?? null,
          closeTime: (s.closeTime as string) ?? null,
        }
      }),
      settings: settings as Record<string, unknown>,
    }
  } catch {
    // База недоступна — віддаємо порожні дані замість помилки 500
    return EMPTY
  }
}

export type ActivePromo = { slug: string; text: string }

/**
 * Акція для стрічки над шапкою. Керується прапорцем «Показувати стрічкою» —
 * знявши його чи заархівувавши новину, стрічка зникає сама, без правок коду.
 * Текст стрічки — поле «Короткий опис» (lead), не заголовок: заголовок
 * лишається окремим, довшим, для сторінки самої новини.
 */
export async function getActivePromo(locale: 'uk' | 'ru' = 'uk'): Promise<ActivePromo | null> {
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({
      collection: 'news', limit: 1, depth: 0, locale, overrideAccess: true,
      sort: '-publishedAt',
      where: { kind: { equals: 'promo' }, pinnedOnHome: { equals: true }, archived: { equals: false } },
    })
    const d = docs[0]
    const text = d ? String(d.lead || d.title || '') : ''
    return d && text ? { slug: String(d.slug), text } : null
  } catch {
    return null
  }
}

export type CityPage = { slug: string; name: string; seoTitle: string | null; seoText: string | null }

/**
 * Місто для його окремої сторінки: заголовок і текст, які вписують в адмінці
 * (Відділення → Міста). Порожні — сторінка підставляє свої.
 */
export async function getCityPage(slug: string, locale: 'uk' | 'ru' = 'uk'): Promise<CityPage | null> {
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({
      collection: 'cities', limit: 1, depth: 0, locale, overrideAccess: true, where: { slug: { equals: slug } },
    })
    const d = docs[0]
    if (!d) return null
    return {
      slug: String(d.slug),
      name: String(d.name),
      seoTitle: (d.seoTitle as string)?.trim() || null,
      seoText: (d.seoText as string)?.trim() || null,
    }
  } catch {
    return null
  }
}

/** Адреси всіх міст — для карти сайту й попередньої збірки сторінок міст. */
export async function getCitySlugs(): Promise<string[]> {
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({ collection: 'cities', limit: 100, depth: 0, overrideAccess: true })
    return docs.map((d) => String(d.slug)).filter(Boolean)
  } catch {
    return []
  }
}

export type HomePromo = {
  slug: string
  title: string
  text: string
  cover: { url: string; width: number; height: number; alt: string }
}

/**
 * Блок акції на головній: та сама акція, що й у стрічці (найновіша з позначкою
 * «Показувати стрічкою», не в архіві), але лише якщо в неї є зображення —
 * акції без картинки обходяться самою стрічкою. Текст — перший абзац «Тексту».
 */
export async function getHomePromo(locale: 'uk' | 'ru' = 'uk'): Promise<HomePromo | null> {
  try {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({
      collection: 'news', limit: 1, depth: 1, locale, overrideAccess: true,
      sort: '-publishedAt',
      where: { kind: { equals: 'promo' }, pinnedOnHome: { equals: true }, archived: { equals: false } },
    })
    const d = docs[0] as Record<string, any> | undefined
    const c = d?.cover
    if (!d || !c || typeof c !== 'object' || !c.url) return null
    const card = c.sizes?.card?.url ? c.sizes.card : c
    const first = String(d.body || '').split('\n').map((l: string) => l.trim()).find((l: string) => l && !l.startsWith('•') && !l.startsWith('##')) || String(d.lead || '')
    return {
      slug: String(d.slug), title: String(d.title || ''), text: first,
      cover: { url: String(card.url), width: Number(card.width) || 800, height: Number(card.height) || 1130, alt: String(c.alt || d.title || '') },
    }
  } catch {
    return null
  }
}
