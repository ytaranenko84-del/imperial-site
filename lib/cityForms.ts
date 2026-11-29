/**
 * Місто в місцевому відмінку — для заголовків «Ломбард у Дніпрі».
 *
 * Окремого поля в адмінці під це немає навмисно: міст дев'ять, нові
 * з'являються раз на роки, а поле в колекції — це ще й зміна схеми бази
 * на проді. Для міста, якого тут немає, береться «у місті Назва» —
 * граматично правильно, просто менш природно; тоді варто дописати рядок сюди.
 */
const FORMS: Record<string, { uk: string; ru: string }> = {
  dnipro: { uk: 'у Дніпрі', ru: 'в Днепре' },
  kamianske: { uk: 'у Кам’янському', ru: 'в Каменском' },
  pavlograd: { uk: 'у Павлограді', ru: 'в Павлограде' },
  kremenchuk: { uk: 'у Кременчуці', ru: 'в Кременчуге' },
  poltava: { uk: 'у Полтаві', ru: 'в Полтаве' },
  nikopol: { uk: 'у Нікополі', ru: 'в Никополе' },
  marganets: { uk: 'у Марганці', ru: 'в Марганце' },
  pokrov: { uk: 'у Покрові', ru: 'в Покрове' },
  'horishni-plavni': { uk: 'у Горішніх Плавнях', ru: 'в Горишних Плавнях' },
}

export function inCity(slug: string, name: string, locale: 'uk' | 'ru'): string {
  const f = FORMS[slug]
  if (f) return f[locale]
  return locale === 'ru' ? `в городе ${name}` : `у місті ${name}`
}

/** «1 відділення», «3 відділення», «28 відділень» — і так само російською. */
export function branchesWord(n: number, locale: 'uk' | 'ru'): string {
  const m10 = n % 10
  const m100 = n % 100
  const few = m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)
  if (locale === 'ru') {
    if (m10 === 1 && m100 !== 11) return 'отделение'
    return few ? 'отделения' : 'отделений'
  }
  // українською «1 відділення» і «3 відділення» збігаються
  if ((m10 === 1 && m100 !== 11) || few) return 'відділення'
  return 'відділень'
}

/** «працює» / «працюють» — дієслово до кількості відділень. */
export function worksWord(n: number, locale: 'uk' | 'ru'): string {
  const one = n % 10 === 1 && n % 100 !== 11
  if (locale === 'ru') return one ? 'работает' : 'работают'
  return one ? 'працює' : 'працюють'
}
