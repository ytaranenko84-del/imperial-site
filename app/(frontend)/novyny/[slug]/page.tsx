import type { Metadata } from 'next'
import Image from 'next/image'
import { notFound } from 'next/navigation'

import { getSettings } from '@/lib/data.ts'
import { withLocale } from '@/lib/locale-utils.ts'
import { dateLabel, getNews, getNewsItem } from '@/lib/news.ts'
import SiteHeader from '@/components/SiteHeader'
import SiteFooter from '@/components/SiteFooter'
import NewsBody from '@/components/NewsBody'
import { BreadcrumbSchema } from '@/components/Schema.tsx'
import '@/components/News.css'

export const revalidate = 600

type L = 'uk' | 'ru'

/**
 * Акції з банером «велика цифра» замість картинки й додатковими рядками в картці збоку.
 * Тексти самої акції — в адмінці (body з таблицею); тут лише те, чого в колекції немає.
 */
type Extra = {
  who: string; where: string
  hero: { k: string; big: string; sub: [string, string, string]; cmp: [string, string, string][]; foot: string }
}
const PROMO_EXTRA: Record<string, Record<L, Extra>> = {
  'nul-novomyklienty': {
    uk: {
      who: 'нові клієнти', where: 'Дніпро, Павлоград',
      hero: {
        k: 'Акція · для нових клієнтів', big: '0%', sub: ['перші ', '7 днів', ' — позика до 30\u00a0000\u00a0грн'],
        cmp: [['10 000 грн на 7 днів', '630 грн', '0 грн'], ['30 000 грн на 7 днів', '1 470 грн', '0 грн']],
        foot: 'Дніпро · Павлоград · золото, техніка, годинники, інструмент',
      },
    },
    ru: {
      who: 'новые клиенты', where: 'Днепр, Павлоград',
      hero: {
        k: 'Акция · для новых клиентов', big: '0%', sub: ['первые ', '7 дней', ' — заём до 30\u00a0000\u00a0грн'],
        cmp: [['10 000 грн на 7 дней', '630 грн', '0 грн'], ['30 000 грн на 7 дней', '1 470 грн', '0 грн']],
        foot: 'Днепр · Павлоград · золото, техника, часы, инструмент',
      },
    },
  },
}

const T = {
  uk: {
    home: 'Головна', crumb: 'Новини та акції',
    promo: 'Акція', news: 'Новина', done: 'завершено',
    archNote: 'Матеріал в архіві: акція вже не діє. Що діє зараз — на',
    archLink: 'сторінці новин',
    others: 'Інші матеріали',
    metaSuffix: 'ломбард «Імперіал»',
    type: 'Тип', who: 'Для кого', term: 'Строк дії', where: 'Де діє', status: 'Статус', active: 'діє',
    calc: 'Дізнатися суму застави →', branches: 'Адреси відділень', hot: 'Гаряча лінія, цілодобово', all: '← Усі новини та акції',
  },
  ru: {
    home: 'Главная', crumb: 'Новости и акции',
    promo: 'Акция', news: 'Новость', done: 'завершено',
    archNote: 'Материал в архиве: акция уже не действует. Что действует сейчас — на',
    archLink: 'странице новостей',
    others: 'Другие материалы',
    metaSuffix: 'ломбард «Империал»',
    type: 'Тип', who: 'Для кого', term: 'Срок действия', where: 'Где действует', status: 'Статус', active: 'действует',
    calc: 'Узнать сумму залога →', branches: 'Адреса отделений', hot: 'Горячая линия, круглосуточно', all: '← Все новости и акции',
  },
} satisfies Record<L, unknown>

export async function generateStaticParams() {
  return (await getNews()).map((n) => ({ slug: n.slug }))
}

export async function novynyItemMetadata(slug: string, locale: L): Promise<Metadata> {
  const t = T[locale]
  const n = await getNewsItem(slug, locale)
  if (!n) return {}
  return {
    title: `${n.title} — ${t.metaSuffix}`,
    description: n.lead || n.body.slice(0, 160),
    alternates: {
      canonical: locale === 'ru' ? `/ru/novyny/${n.slug}` : `/novyny/${n.slug}`,
      languages: { 'uk-UA': `/novyny/${n.slug}`, 'ru-UA': `/ru/novyny/${n.slug}`, 'x-default': `/novyny/${n.slug}` },
    },
    openGraph: { type: 'article', publishedTime: n.publishedAt },
  }
}

export async function NovynyItemContent({ slug, locale }: { slug: string; locale: L }) {
  const t = T[locale]
  const [n, settings] = await Promise.all([getNewsItem(slug, locale), getSettings(locale)])
  if (!n) notFound()
  const hotline = String(settings.hotline || '0 800 30 85 00')
  const telegram = (settings.telegram as string) || null
  const promoView = n.kind === 'promo' && !n.archived
  const extra = promoView ? PROMO_EXTRA[n.slug]?.[locale] ?? null : null

  // Спершу діючі: пропонувати завершені акції — марно витрачати увагу
  const others = (await getNews(locale))
    .filter((o) => o.slug !== n.slug)
    .sort((a, b) => Number(a.archived) - Number(b.archived))
    .slice(0, 3)

  return (
    <>
      <BreadcrumbSchema items={[
        { name: t.home, href: withLocale('/', locale) },
        { name: t.crumb, href: withLocale('/novyny', locale) },
        { name: n.title, href: withLocale(`/novyny/${n.slug}`, locale) },
      ]} />
      <SiteHeader hotline={hotline} telegram={telegram} locale={locale} />

      <main>
        <article className="sec">
          <div className={`wrap nart${promoView ? ' nart--promo' : ''}`}>
            <nav className="crumbs" aria-label={locale === 'ru' ? 'Путь' : 'Шлях'}>
              <a href={withLocale('/', locale)}>{t.home}</a><span aria-hidden="true">/</span>
              <a href={withLocale('/novyny', locale)}>{t.crumb}</a><span aria-hidden="true">/</span>
              <span>{n.title}</span>
            </nav>

            {!promoView && n.cover && (
              <Image className={`nart__cover${n.cover.height > n.cover.width ? ' nart__cover--tall' : ''}`} src={n.cover.url} alt={n.cover.alt || n.title}
                width={n.cover.width} height={n.cover.height} priority sizes="(min-width: 900px) 68ch, 100vw" />
            )}

            <span className={`ncard__kind${n.kind === 'promo' ? ' ncard__kind--promo' : ''}`}>
              {n.kind === 'promo' ? t.promo : t.news}
            </span>
            <h1>{n.title}</h1>
            <p className="nmeta">
              {dateLabel(n.publishedAt, locale)}
              {n.term ? ` · ${n.term}` : ''}
              {n.archived ? ` · ${t.done}` : ''}
            </p>

            {n.archived && (
              <p className="nold">
                {t.archNote}{' '}
                <a href={withLocale('/novyny', locale)}>{t.archLink}</a>.
              </p>
            )}

            {promoView ? (
              // Діюча акція: текст ліворуч, картка з умовами й кнопками — праворуч (на телефоні — одразу під банером)
              <div className="npromo">
                {(extra || n.cover) && (
                  <div className="npromo__top">
                    {extra ? (
                      <div className="nhero">
                        <span className="nhero__k">{extra.hero.k}</span>
                        <div className="nhero__big">{extra.hero.big}</div>
                        <div className="nhero__sub">{extra.hero.sub[0]}<b>{extra.hero.sub[1]}</b>{extra.hero.sub[2]}</div>
                        <div className="nhero__row">
                          {extra.hero.cmp.map(([what, was, now]) => (
                            <div className="nhero__cmp" key={what}><small>{what}</small><s>{was}</s><b>{now}</b></div>
                          ))}
                        </div>
                        <div className="nhero__foot">{extra.hero.foot}</div>
                      </div>
                    ) : n.cover && (
                      <Image className={`nart__cover${n.cover.height > n.cover.width ? ' nart__cover--tall' : ''}`} src={n.cover.url} alt={n.cover.alt || n.title}
                        width={n.cover.width} height={n.cover.height} priority sizes="(min-width: 900px) 760px, 100vw" />
                    )}
                  </div>
                )}
                <aside className="npromo__side">
                  <div className="npromo__stick">
                    <dl>
                      <div><dt>{t.type}</dt><dd>{t.promo}</dd></div>
                      {extra && <div><dt>{t.who}</dt><dd>{extra.who}</dd></div>}
                      {n.term && <div><dt>{t.term}</dt><dd>{n.term}</dd></div>}
                      {extra && <div><dt>{t.where}</dt><dd>{extra.where}</dd></div>}
                      <div><dt>{t.status}</dt><dd className="npromo__ok">{t.active}</dd></div>
                    </dl>
                    <a className="npromo__btn" href={withLocale('/calc', locale)}>{t.calc}</a>
                    <a className="npromo__btn npromo__btn--out" href={withLocale('/viddilennya', locale)}>
                      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>
                      {t.branches}
                    </a>
                    <p className="npromo__hot">{t.hot}<a href={`tel:${hotline.replace(/\D/g, '')}`}>{hotline}</a></p>
                  </div>
                  <a className="npromo__back" href={withLocale('/novyny', locale)}>{t.all}</a>
                </aside>
                <div className="npromo__main"><NewsBody body={n.body} /></div>
              </div>
            ) : (
              <NewsBody body={n.body} />
            )}
          </div>
        </article>

        {others.length > 0 && (
          <section className="sec sec--tight">
            <div className="wrap">
              <h2 className="narch">{t.others}</h2>
              <div className="nlist">
                {others.map((o) => (
                  <a className="ncard" key={o.id} href={withLocale(`/novyny/${o.slug}`, locale)}>
                    <span className={`ncard__kind${o.kind === 'promo' ? ' ncard__kind--promo' : ''}`}>
                      {o.kind === 'promo' ? t.promo : t.news}
                    </span>
                    <b>{o.title}</b>
                    <span className="ncard__meta">{dateLabel(o.publishedAt, locale)}</span>
                  </a>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>

      <SiteFooter settings={settings} locale={locale} />
    </>
  )
}

export default async function NewsItemPage({ params }: PageProps<'/novyny/[slug]'>) {
  const { slug } = await params
  return await NovynyItemContent({ slug, locale: 'uk' })
}

export async function generateMetadata({ params }: PageProps<'/novyny/[slug]'>): Promise<Metadata> {
  const { slug } = await params
  return novynyItemMetadata(slug, 'uk')
}
