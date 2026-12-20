import Image from 'next/image'
import { getHomePromo } from '@/lib/data.ts'
import { withLocale } from '@/lib/locale-utils.ts'
import TrackedLink from '@/components/TrackedLink.tsx'
import '@/components/HomePromo.css'

const CTA = { uk: 'Умови акції', ru: 'Условия акции' }

/**
 * Картка поточної акції на першому екрані головної. З'являється сама, коли в адмінці
 * в акції з позначкою «Показувати стрічкою» є зображення, і зникає, щойно акцію
 * переносять в архів — окремого вимикача в коді нема.
 */
export default async function HomePromo({ locale = 'uk' }: { locale?: 'uk' | 'ru' }) {
  const p = await getHomePromo(locale)
  if (!p) return null
  const href = withLocale(`/novyny/${p.slug}`, locale)
  return (
    <TrackedLink location="home_promo" className="hpromo" href={href}>
      <Image className="hpromo__img" src={p.cover.url} alt={p.cover.alt} width={p.cover.width} height={p.cover.height}
        sizes="(min-width: 700px) 180px, 30vw" />
      <span className="hpromo__t">
        <b className="hpromo__h">{p.title}</b>
        <span className="hpromo__p">{p.text}</span>
        <span className="hpromo__btn">{CTA[locale]} →</span>
      </span>
    </TrackedLink>
  )
}
