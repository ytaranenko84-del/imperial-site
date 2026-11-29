import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { getCityPage, getCitySlugs, getSiteData, type Branch, type Tariff } from '@/lib/data.ts'
import { withLocale } from '@/lib/locale-utils.ts'
import { branchesWord, inCity, worksWord } from '@/lib/cityForms.ts'
import SiteHeader from '@/components/SiteHeader'
import SiteFooter from '@/components/SiteFooter'
import Branches from '@/components/Branches'
import TrackedLink from '@/components/TrackedLink.tsx'
import { BranchesSchema, BreadcrumbSchema, FaqSchema } from '@/components/Schema.tsx'
import '@/components/Branches.css'
import '@/components/GoldPrice.css'

/**
 * Сторінка міста: «Ломбард у Дніпрі», «Ломбард у Кам'янському»…
 *
 * Навіщо: до переїзду 7.10.2026 за «ломбард днепр» Google тримав нас на ~2 місці
 * зі сторінкою старого сайту, де був список відділень Дніпра. Після переїзду
 * її замінила загальна «Відділення» на всі міста — і позиція сповзла до ~7.
 * Ескіз погоджено 29.11.2026 (imperial-lombard-u-dnipri-eskiz.pdf).
 *
 * Жодної цифри руками: відділення, графіки, ціни й ставки — з адмінки.
 * Заголовок і текст міста можна переписати в адмінці (Відділення → Міста).
 */

export const revalidate = 600

type L = 'uk' | 'ru'

const grn = (n: number) => Math.round(n).toLocaleString('uk-UA').replace(/ /g, ' ')
const pct = (n: number) => String(+n.toFixed(2)).replace('.', ',')

/** «До 24:00» — відділення, що зачиняються опівночі або працюють цілодобово. */
const isLate = (b: Branch) => b.roundClock || b.closeTime === '24:00' || b.closeTime === '00:00'

const T = {
  uk: {
    home: 'Головна', branches: 'Відділення',
    h1: (inC: string) => `Ломбард ${inC}`,
    title: (inC: string, n: number, late: number) => `Ломбард ${inC} — ${n} ${branchesWord(n, 'uk')} «Імперіал»`
      + (late ? `, ${late} ${worksWord(late, 'uk')} до 24:00` : ''),
    description: (buy: string, rate: string) => `Адреси на карті, графік, ціна золота сьогодні${buy ? `: скупка 585 — ${buy} грн/г` : ''}. `
      + `${rate ? `Застава від ${rate}% на день. ` : ''}Гаряча лінія цілодобово.`,
    lede: (n: number, late: number) => (n > 1
      ? `${n} ${branchesWord(n, 'uk')} «Імперіал» у місті`
        + (late ? `, ${late} з них ${worksWord(late, 'uk')} до 24:00` : '') + '. '
      : 'Відділення «Імперіал» у місті. ')
      + 'Застава і скупка золота, срібла й техніки; оцінка за єдиним прайсом мережі — однакова в кожному відділенні.',
    fBranches: 'Відділень у місті', fLate: 'Працюють до 24:00', fBuy: 'Скупка 585 сьогодні', fHot: 'Гаряча лінія, цілодобово',
    gpg: 'грн/г',
    ctaCalc: 'Порахувати суму', ctaGold: 'Ціна золота',
    listH2: (inC: string) => `Відділення ${inC}`,
    listLead: 'Натисніть на відділення — карта підведе до нього. Пошук розуміє й старі назви вулиць.',
    priceH2: (inC: string) => `Ціна золота ${inC} сьогодні`,
    priceLead: (n: number) => `За 1 грам. Однакова ${n > 1 ? `в усіх ${n} ${branchesWord(n, 'uk')} міста` : 'в усій мережі'} й змінюється разом з ціною золота на біржі.`,
    thPurity: 'Проба', thPledge: 'Застава, грн/г', thBuy: 'Скупка, грн/г', silver: 'Срібло',
    fullPrice: 'Повний прайс, статуси й калькулятор ваги →',
    pledgeH: (inC: string) => `Застава ${inC}`,
    pledgeV: (r: string) => `від ${r}% на день`,
    pledgeP: 'Гроші під заставу золота, срібла, годинників чи техніки. Річ зберігається у відділенні, поки ви її не викупите.',
    pledgeBtn: 'Порахувати заставу',
    buyH: (inC: string) => `Скупка золота ${inC}`,
    buyV: (p: string) => `${p} грн/г за 585`,
    buyP: 'Продаж без повернення — ціна вища, ніж під заставу. Гроші одразу після оцінки.',
    buyBtn: 'Дізнатися суму продажу',
    textH2: (name: string) => `«Імперіал» — ${name}`,
    text: (n: number, late: number, inC: string) => [
      `${inC.charAt(0).toUpperCase() + inC.slice(1)} ${n > 1 ? `${worksWord(n, 'uk')} ${n} ${branchesWord(n, 'uk')}` : 'працює відділення'} мережі ломбардів «Імперіал».`
        + (late ? ` ${late} з них ${worksWord(late, 'uk')} до півночі, тож здати чи викупити річ можна і до, і після роботи.` : ''),
      'Оцінка не залежить від відділення: прайс за грам один для всієї мережі й оновлюється щодня. '
        + 'Суму можна порахувати заздалегідь у калькуляторі й забронювати — вона тримається 24 години, але не довше, ніж до закриття відділення.',
    ],
    faqH2: (inC: string) => `Питання про ломбард ${inC}`,
    faq: (n: number, late: number, inC: string, buy: string) => [
      { q: `Скільки відділень «Імперіал» ${inC}?`, a: `${n} ${branchesWord(n, 'uk')}. Адреси, графік і маршрут — у списку на цій сторінці.` },
      ...(late ? [{ q: 'Які відділення працюють до 24:00?', a: `${late} ${branchesWord(late, 'uk')} ${worksWord(late, 'uk')} до 24:00 — у списку вище в них графік «…–24:00».` }] : []),
      { q: 'Чи відрізняється ціна золота в різних відділеннях?', a: 'Ні. Ціна за грам однакова в усіх відділеннях «Імперіалу» — прайс спільний для мережі.' },
      { q: 'Що потрібно, щоб здати золото?', a: 'Паспорт або ID-картка — договір оформлюється на документ, це вимога закону. Оцінювач зважить виріб і перевірить пробу на місці.' },
      { q: 'Чи можна продати золото, а не закласти?', a: `Так, скупка є в кожному відділенні.${buy ? ` Ціна продажу вища за ціну застави: 585 проба — ${buy} грн/г.` : ''}` },
    ],
    othersH2: '«Імперіал» в інших містах',
  },
  ru: {
    home: 'Главная', branches: 'Отделения',
    h1: (inC: string) => `Ломбард ${inC}`,
    title: (inC: string, n: number, late: number) => `Ломбард ${inC} — ${n} ${branchesWord(n, 'ru')} «Империал»`
      + (late ? `, ${late} ${worksWord(late, 'ru')} до 24:00` : ''),
    description: (buy: string, rate: string) => `Адреса на карте, график, цена золота сегодня${buy ? `: скупка 585 — ${buy} грн/г` : ''}. `
      + `${rate ? `Залог от ${rate}% в день. ` : ''}Горячая линия круглосуточно.`,
    lede: (n: number, late: number) => (n > 1
      ? `${n} ${branchesWord(n, 'ru')} «Империал» в городе`
        + (late ? `, ${late} из них ${worksWord(late, 'ru')} до 24:00` : '') + '. '
      : 'Отделение «Империал» в городе. ')
      + 'Залог и скупка золота, серебра и техники; оценка по единому прайсу сети — одинаковая в каждом отделении.',
    fBranches: 'Отделений в городе', fLate: 'Работают до 24:00', fBuy: 'Скупка 585 сегодня', fHot: 'Горячая линия, круглосуточно',
    gpg: 'грн/г',
    ctaCalc: 'Посчитать сумму', ctaGold: 'Цена золота',
    listH2: (inC: string) => `Отделения ${inC}`,
    listLead: 'Нажмите на отделение — карта подведёт к нему. Поиск понимает и старые названия улиц.',
    priceH2: (inC: string) => `Цена золота ${inC} сегодня`,
    priceLead: (n: number) => `За 1 грамм. Одинаковая ${n > 1 ? `во всех ${n} ${branchesWord(n, 'ru')} города` : 'во всей сети'} и меняется вместе с ценой золота на бирже.`,
    thPurity: 'Проба', thPledge: 'Залог, грн/г', thBuy: 'Скупка, грн/г', silver: 'Серебро',
    fullPrice: 'Полный прайс, статусы и калькулятор веса →',
    pledgeH: (inC: string) => `Залог ${inC}`,
    pledgeV: (r: string) => `от ${r}% в день`,
    pledgeP: 'Деньги под залог золота, серебра, часов или техники. Вещь хранится в отделении, пока вы её не выкупите.',
    pledgeBtn: 'Посчитать залог',
    buyH: (inC: string) => `Скупка золота ${inC}`,
    buyV: (p: string) => `${p} грн/г за 585`,
    buyP: 'Продажа без возврата — цена выше, чем под залог. Деньги сразу после оценки.',
    buyBtn: 'Узнать сумму продажи',
    textH2: (name: string) => `«Империал» — ${name}`,
    text: (n: number, late: number, inC: string) => [
      `${inC.charAt(0).toUpperCase() + inC.slice(1)} ${n > 1 ? `${worksWord(n, 'ru')} ${n} ${branchesWord(n, 'ru')}` : 'работает отделение'} сети ломбардов «Империал».`
        + (late ? ` ${late} из них ${worksWord(late, 'ru')} до полуночи, так что сдать или выкупить вещь можно и до, и после работы.` : ''),
      'Оценка не зависит от отделения: прайс за грамм один для всей сети и обновляется ежедневно. '
        + 'Сумму можно посчитать заранее в калькуляторе и забронировать — она держится 24 часа, но не дольше, чем до закрытия отделения.',
    ],
    faqH2: (inC: string) => `Вопросы о ломбарде ${inC}`,
    faq: (n: number, late: number, inC: string, buy: string) => [
      { q: `Сколько отделений «Империал» ${inC}?`, a: `${n} ${branchesWord(n, 'ru')}. Адреса, график и маршрут — в списке на этой странице.` },
      ...(late ? [{ q: 'Какие отделения работают до 24:00?', a: `${late} ${branchesWord(late, 'ru')} ${worksWord(late, 'ru')} до 24:00 — в списке выше у них график «…–24:00».` }] : []),
      { q: 'Отличается ли цена золота в разных отделениях?', a: 'Нет. Цена за грамм одинакова во всех отделениях «Империала» — прайс общий для сети.' },
      { q: 'Что нужно, чтобы сдать золото?', a: 'Паспорт или ID-карта — договор оформляется на документ, это требование закона. Оценщик взвесит изделие и проверит пробу на месте.' },
      { q: 'Можно ли продать золото, а не заложить?', a: `Да, скупка есть в каждом отделении.${buy ? ` Цена продажи выше цены залога: 585 проба — ${buy} грн/г.` : ''}` },
    ],
    othersH2: '«Империал» в других городах',
  },
} satisfies Record<L, unknown>

/** Рядки таблиці цін: головні проби золота і срібло одним рядком. */
function priceRows(tariffs: Tariff[]) {
  const gold = tariffs.filter((t) => t.metal === 'gold')
  const pick = (f: (t: Tariff) => boolean) => gold.find(f)
  const rows = [
    pick((t) => t.purityLabel.startsWith('585')),
    pick((t) => t.purityLabel.startsWith('750')),
    pick((t) => (t.purity ?? 0) > 990),
    pick((t) => t.purityLabel.startsWith('375')),
  ].filter((t): t is Tariff => Boolean(t))
  const silver = tariffs.find((t) => t.metal === 'silver' && t.purityLabel.startsWith('925'))
    ?? tariffs.find((t) => t.metal === 'silver')
  return { rows, silver, t585: rows[0]?.purityLabel.startsWith('585') ? rows[0] : null }
}

/** Найменша ставка — так само, як на «Ціні золота»: найнижчий тариф мінус найбільша знижка статусу. */
function minRateOf(data: Awaited<ReturnType<typeof getSiteData>>) {
  const pctTiers = data.rateTiers.filter((r) => r.unit === 'percent')
  if (!pctTiers.length) return ''
  const maxDiscount = data.loyaltyTiers.reduce((m, x) => Math.max(m, x.discount), 0)
  return pct(Math.min(...pctTiers.map((r) => r.rate)) * (1 - maxDiscount / 100))
}

async function load(slug: string, locale: L) {
  const [city, data] = await Promise.all([getCityPage(slug, locale), getSiteData(locale)])
  if (!city) return null
  const branches = data.branches.filter((b) => b.city?.slug === slug)
  if (!branches.length) return null
  return { city, data, branches }
}

export async function cityMetadata(slug: string, locale: L): Promise<Metadata> {
  const got = await load(slug, locale)
  if (!got) return {}
  const t = T[locale]
  const { city, data, branches } = got
  const inC = inCity(slug, city.name, locale)
  const late = branches.filter(isLate).length
  const { t585 } = priceRows(data.tariffs)
  const buy = t585 ? grn(t585.purchasePrice ?? t585.basePrice) : ''
  const path = `/viddilennya/${slug}`
  return {
    title: { absolute: city.seoTitle || t.title(inC, branches.length, late) },
    description: t.description(buy, minRateOf(data)),
    alternates: {
      canonical: withLocale(path, locale),
      languages: { 'uk-UA': path, 'ru-UA': `/ru${path}`, 'x-default': path },
    },
  }
}

export async function CityContent({ slug, locale }: { slug: string; locale: L }) {
  const got = await load(slug, locale)
  if (!got) notFound()
  const t = T[locale]
  const { city, data, branches } = got
  const s = data.settings as Record<string, string | number | undefined>
  const hotline = String(s.hotline || '0 800 30 85 00')
  const telegram = (s.telegram as string) || null

  const inC = inCity(slug, city.name, locale)
  const n = branches.length
  const late = branches.filter(isLate).length
  // Спершу ті, що працюють до півночі, — їх шукають найчастіше
  const sorted = [...branches].sort((a, b) => Number(isLate(b)) - Number(isLate(a)))
  const { rows, silver, t585 } = priceRows(data.tariffs)
  const buy = t585 ? grn(t585.purchasePrice ?? t585.basePrice) : ''
  const rate = minRateOf(data)
  const faq = t.faq(n, late, inC, buy)
  const paragraphs = city.seoText
    ? city.seoText.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
    : t.text(n, late, inC)

  // Інші міста — у порядку з адмінки
  const others = new Map<string, { name: string; order: number; n: number }>()
  for (const b of data.branches) {
    if (!b.city?.slug || b.city.slug === slug) continue
    const c = others.get(b.city.slug)
    if (c) c.n++
    else others.set(b.city.slug, { name: b.city.name, order: b.city.order, n: 1 })
  }
  const otherCities = [...others.entries()].sort((a, b) => a[1].order - b[1].order)

  return (
    <>
      <BranchesSchema branches={branches} hotline={hotline} locale={locale} />
      <FaqSchema items={faq} />
      <BreadcrumbSchema items={[
        { name: t.home, href: withLocale('/', locale) },
        { name: t.branches, href: withLocale('/viddilennya', locale) },
        { name: city.name, href: withLocale(`/viddilennya/${slug}`, locale) },
      ]} />

      <SiteHeader hotline={hotline} telegram={telegram} locale={locale} />

      <main className="gp">
        <section className="sec">
          <div className="wrap">
            <nav className="crumbs" aria-label={locale === 'ru' ? 'Путь' : 'Шлях'}>
              <a href={withLocale('/', locale)}>{t.home}</a>
              <span aria-hidden="true">/</span>
              <a href={withLocale('/viddilennya', locale)}>{t.branches}</a>
              <span aria-hidden="true">/</span>
              <span>{city.name}</span>
            </nav>

            <div className="shead bhead">
              <h1>{t.h1(inC)}</h1>
              <p>{t.lede(n, late)}</p>
            </div>

            <dl className="bfacts">
              <div><dt>{t.fBranches}</dt><dd>{n}</dd></div>
              {late > 0 && <div><dt>{t.fLate}</dt><dd>{late}</dd></div>}
              {buy && <div><dt>{t.fBuy}</dt><dd className="gp__gold">{buy} {t.gpg}</dd></div>}
              <div><dt>{t.fHot}</dt><dd><a className="city__tel" href={`tel:${hotline.replace(/\s/g, '')}`}>{hotline}</a></dd></div>
            </dl>

            <div className="city__cta">
              <TrackedLink location="city_hero_calc" className="pill" href={withLocale('/calc', locale)}>{t.ctaCalc}</TrackedLink>
              <a className="pill gp__ghost" href={withLocale('/tsina-zolota', locale)}>{t.ctaGold}</a>
            </div>
          </div>
        </section>

        <section className="sec sec--tight" style={{ paddingBottom: 0 }}>
          <div className="wrap">
            <h2 className="gp__h2">{t.listH2(inC)}</h2>
            <p className="gp__sub">{t.listLead}</p>
          </div>
        </section>
        <Branches branches={sorted} heading={null} lead={null} locale={locale} />

        {rows.length > 0 && (
          <section className="sec sec--gray">
            <div className="wrap">
              <h2 className="gp__h2">{t.priceH2(inC)}</h2>
              <p className="gp__sub">{t.priceLead(n)}</p>
              <div className="gp__scroll">
                <table className="gp__t gp__t--plain">
                  <thead><tr><th>{t.thPurity}</th><th>{t.thPledge}</th><th>{t.thBuy}</th></tr></thead>
                  <tbody>
                    {rows.map((g) => (
                      <tr key={g.purityLabel} className={g === t585 ? 'is-main' : undefined}>
                        <td>{g.purityLabel.replace('.', ',')}</td>
                        <td>{grn(g.basePrice)}</td>
                        <td>{grn(g.purchasePrice ?? g.basePrice)}</td>
                      </tr>
                    ))}
                    {silver && (
                      <tr className="is-silver">
                        <td>{t.silver} {silver.purityLabel.replace(/^\D+/, '').replace('.', ',')}</td>
                        <td>{grn(silver.basePrice)}</td>
                        <td>{grn(silver.purchasePrice ?? silver.basePrice)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="gp__note"><a href={withLocale('/tsina-zolota', locale)}>{t.fullPrice}</a></p>
            </div>
          </section>
        )}

        <section className="sec">
          <div className="wrap">
            <div className="gp__vs">
              <div className="gp__card">
                <h3>{t.pledgeH(inC)}</h3>
                {rate && <div className="gp__card-v gp__gold">{t.pledgeV(rate)}</div>}
                <p>{t.pledgeP}</p>
                <p style={{ marginTop: '1rem' }}><a className="pill" href={withLocale('/calc', locale)}>{t.pledgeBtn}</a></p>
              </div>
              <div className="gp__card">
                <h3>{t.buyH(inC)}</h3>
                {buy && <div className="gp__card-v gp__gold">{t.buyV(buy)}</div>}
                <p>{t.buyP}</p>
                <p style={{ marginTop: '1rem' }}><a className="pill gp__ghost" href={`${withLocale('/tsina-zolota', locale)}#calc`}>{t.buyBtn}</a></p>
              </div>
            </div>
          </div>
        </section>

        <section className="sec sec--gray">
          <div className="wrap bnote">
            <h2>{t.textH2(city.name)}</h2>
            {paragraphs.map((p) => <p key={p}>{p}</p>)}
          </div>
        </section>

        <section className="sec">
          <div className="wrap">
            <h2 className="gp__h2">{t.faqH2(inC)}</h2>
            <div className="faq">
              {faq.map(({ q, a }) => (
                <details className="q" key={q}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>

            {otherCities.length > 0 && (
              <>
                <h2 className="gp__h2" style={{ marginTop: 'clamp(2.4rem,5vw,3.6rem)' }}>{t.othersH2}</h2>
                <div className="gp__cities">
                  {otherCities.map(([s2, c]) => (
                    <a key={s2} href={withLocale(`/viddilennya/${s2}`, locale)}>{c.name}{c.n > 1 ? <i> · {c.n}</i> : null}</a>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
      </main>

      <SiteFooter settings={data.settings} locale={locale} />
    </>
  )
}

export async function generateStaticParams() {
  return (await getCitySlugs()).map((city) => ({ city }))
}

export default async function CityPage({ params }: { params: Promise<{ city: string }> }) {
  const { city } = await params
  return await CityContent({ slug: city, locale: 'uk' })
}

export async function generateMetadata({ params }: { params: Promise<{ city: string }> }): Promise<Metadata> {
  const { city } = await params
  return cityMetadata(city, 'uk')
}
