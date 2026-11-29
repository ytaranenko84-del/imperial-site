import { getSettings } from '@/lib/data.ts'
import { withLocale } from '@/lib/locale-utils.ts'
import SiteHeader from '@/components/SiteHeader'
import SiteFooter from '@/components/SiteFooter'

/**
 * «Сторінку не знайдено» в оформленні сайту — з шапкою, телефоном і шляхами
 * далі. До 29.11.2026 тут була англійська заглушка Next.js без жодного
 * посилання, а на неї з Google потрапляли старі адреси (/pay/, /reviews/…).
 * Код відповіді лишається 404 — для пошуковика нічого не змінюється.
 */
const T = {
  uk: {
    h1: 'Такої сторінки немає',
    lede: 'Можливо, адреса змінилась після оновлення сайту або в посиланні помилка. Ось що можна зробити:',
    calc: 'Оцінити онлайн', gold: 'Ціна золота', branches: 'Відділення', home: 'На головну',
    call: 'Або зателефонуйте — підкажемо:',
    other: 'Русская версия сайта',
  },
  ru: {
    h1: 'Такой страницы нет',
    lede: 'Возможно, адрес изменился после обновления сайта или в ссылке ошибка. Вот что можно сделать:',
    calc: 'Оценить онлайн', gold: 'Цена золота', branches: 'Отделения', home: 'На главную',
    call: 'Или позвоните — подскажем:',
    other: 'Українська версія сайту',
  },
} as const

export default async function NotFoundView({ locale = 'uk' }: { locale?: 'uk' | 'ru' }) {
  const t = T[locale]
  const settings = await getSettings(locale)
  const hotline = String(settings.hotline || '0 800 30 85 00')
  const telegram = (settings.telegram as string) || null
  return (
    <>
      <SiteHeader hotline={hotline} telegram={telegram} locale={locale} />
      <main>
        <section className="sec">
          <div className="wrap nf">
            <p className="nf__code" aria-hidden="true">404</p>
            <h1>{t.h1}</h1>
            <p className="nf__lede">{t.lede}</p>
            <div className="nf__links">
              <a className="pill" href={withLocale('/calc', locale)}>{t.calc}</a>
              <a className="pill nf__ghost" href={withLocale('/tsina-zolota', locale)}>{t.gold}</a>
              <a className="pill nf__ghost" href={withLocale('/viddilennya', locale)}>{t.branches}</a>
              <a className="pill nf__ghost" href={withLocale('/', locale)}>{t.home}</a>
            </div>
            <p className="nf__call">
              {t.call} <a href={`tel:${hotline.replace(/\s/g, '')}`}>{hotline}</a>
            </p>
            <p className="nf__other"><a href={locale === 'ru' ? '/' : '/ru'}>{t.other}</a></p>
          </div>
        </section>
      </main>
      <SiteFooter settings={settings} locale={locale} />
    </>
  )
}
