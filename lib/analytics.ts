/**
 * Одна крапка виходу в GA4 для всіх форм. Якщо лічильник не завантажений
 * (Measurement ID ще не заданий в адмінці) — виклик просто нічого не робить,
 * форма від цього не ламається.
 */

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void
    clarity?: (...args: unknown[]) => void
  }
}

/**
 * Та сама подія — ще й у Clarity: тоді в записах сесій одним фільтром видно
 * тих, хто подзвонив / залишив заявку / пішов у бот (і тих, хто не дійшов).
 */
function clarityEvent(name: string) {
  try { window.clarity?.('event', name) } catch { /* лічильник не має ламати сайт */ }
}

export function trackLead(method: string) {
  if (typeof window === 'undefined') return
  window.gtag?.('event', 'generate_lead', { method })
  clarityEvent('generate_lead')
}

/**
 * Клік по номеру телефону чи посиланню на месенджер — будь-де на сайті.
 * GA4 сам рахує лише переходи на інші сайти, а tel: — ні, тож дзвінки з
 * сайту без цього не видно взагалі. Ловимо одним слухачем на документі:
 * так враховуються й номери, що з'являються пізніше (картка відділення на мапі).
 */
export function trackContactClick(href: string, el: Element) {
  const zone = el.closest('[data-track], header, nav, footer, section, .mabar, .pop')
  const location = (zone?.getAttribute('data-track') || zone?.className?.toString().split(' ')[0]
    || zone?.tagName.toLowerCase() || 'page').slice(0, 40)
  if (href.startsWith('tel:')) {
    window.gtag?.('event', 'phone_click', { location, phone: href.slice(4).replace(/[^\d+]/g, '').slice(-10) })
    clarityEvent('phone_click')
    return
  }
  const messenger = /(^|\/\/)(t\.me|telegram\.me)\//i.test(href) || href.startsWith('tg:') ? 'telegram'
    : href.startsWith('viber:') || /viber\.(com|click)/i.test(href) ? 'viber' : null
  if (messenger) {
    window.gtag?.('event', 'messenger_click', { location, messenger })
    clarityEvent(`${messenger}_click`)
  }
}

/** Клік по кнопці «Оцінка» чи переходу в Telegram — ще до будь-якої форми. */
export function trackCta(location: string) {
  if (typeof window === 'undefined') return
  window.gtag?.('event', 'cta_click', { location })
}

/**
 * Початок заповнення форми — рівно один раз за сесію форми, інакше кожне
 * наступне поле рахувалося б як нова «спроба» і перекручувало воронку.
 *
 * Назва навмисне НЕ "form_start" — GA4 сам, без жодного коду тут, стежить
 * за будь-якою формою на сайті (Enhanced measurement) і шле подію з рівно
 * такою самою назвою. Однакові імена злились би в одну цифру без способу
 * їх розрізнити заднім числом.
 */
export function trackFormStart(form: string) {
  if (typeof window === 'undefined') return
  window.gtag?.('event', 'lead_form_start', { form })
}

/** Промайданий крок усередині форми (напр. дійшов до фото) — теж один раз. */
export function trackFormStep(form: string, step: string) {
  if (typeof window === 'undefined') return
  window.gtag?.('event', 'form_step', { form, step })
}

/** Калькулятор показав реальну суму — до того, як натиснули «Забронювати». */
export function trackCalcUsed() {
  if (typeof window === 'undefined') return
  window.gtag?.('event', 'calc_used')
}
