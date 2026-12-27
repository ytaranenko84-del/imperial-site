import { getPayload } from 'payload'
import config from '@payload-config'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { answerCallback, esc, normalizePhone, phoneCandidates, resolveTemplate, send, sumFromText, token } from '@/lib/telegram.ts'
import {
  asNetwork, botContext, cardTag, currentNet, NETWORK, netWhere, topPublicUrl, webhookSecretFor, type Network,
} from '@/lib/network.ts'
import { pushPricesToTop, topBranches, topConditionsText } from '@/lib/topSite.ts'
import { distanceKm } from '@/lib/geo.ts'
import { notifyRecipients } from '@/lib/push.ts'
import { logBotEvent, touchClient } from '@/lib/botEvents.ts'
import {
  clientClosedConversation, currentEvalFor, isEmptyEval, isEmptyHotline, itemLabel, NEW_ITEM_HINT, statusAfterStaffReply, type EvalDoc,
} from '@/lib/evalFlow.ts'
import { onixClientByPhone, onixClientInfo, tierEmoji, tierLabel } from '@/lib/onix.ts'
import { DEPT_LABEL, followTransfer } from '@/lib/transfer.ts'
import { kyivShort, kyivWhen } from '@/lib/kyiv.ts'
import { offHoursNow, shouldSendOffHours, type OffHours } from '@/lib/offHours.ts'

/**
 * Приймання подій від Telegram.
 *
 * Що вміє:
 *   • «Почати» — вітання, за посиланням із міткою заявки прив'язує клієнта;
 *   • кнопки меню — гаряча лінія, оцінка товару, брони, найближче відділення;
 *   • «Поділитися номером» — звіряє з робочими, або запам'ятовує клієнта
 *     (один раз назавжди — далі номер не перепитуємо);
 *   • відповідь на картку (Reply) — пересилає клієнтові й зберігає листування.
 *
 * Адреса приймання одна на бота, тож цей бот обслуговує лише сайт.
 *
 * Сюди ж приходить і бот ТОП (@topzajavka_bot) — адреса та сама з «?bot=top».
 * Він лише для клієнтів: картки співробітникам і їхні відповіді йдуть, як і
 * раніше, через бот Імперіалу, а клієнту ТОП відповідь іде його ботом.
 */

export const dynamic = 'force-dynamic'

type TgUser = { id: number; first_name?: string; username?: string }
type TgChatMember = {
  chat: { id: number; title?: string; type: string }
  from?: { id: number; first_name?: string; username?: string }
  new_chat_member?: { status: string }
}
type TgPhotoSize = { file_id: string; file_size?: number; width: number; height: number }

type TgMessage = {
  message_id: number
  chat: { id: number; type: string }
  from?: TgUser
  text?: string
  caption?: string
  photo?: TgPhotoSize[]
  document?: { file_id: string; mime_type?: string }
  // Решта типів лише розпізнаємо, щоб підказати клієнту: приймаємо текст і фото
  voice?: unknown
  audio?: unknown
  video?: unknown
  video_note?: unknown
  sticker?: unknown
  animation?: unknown
  contact?: { phone_number: string; user_id?: number }
  location?: { latitude: number; longitude: number }
  migrate_to_chat_id?: number
  reply_to_message?: { message_id: number; text?: string }
  message_thread_id?: number
}

/** Натискання інлайн-кнопки під повідомленням (наприклад, у «Історії»). */
type TgCallbackQuery = {
  id: string
  from?: TgUser
  message?: TgMessage
  data?: string
}

/** «-1001234:12» — чат і гілка теми, якщо чат є форумом. Той самий формат, що й в `send()`. */
function chatKeyOf(msg: Pick<TgMessage, 'chat' | 'message_thread_id'>): string {
  return msg.message_thread_id ? `${msg.chat.id}:${msg.message_thread_id}` : String(msg.chat.id)
}

const CONTACT_KEYBOARD = {
  keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
}

const LOCATION_KEYBOARD = {
  keyboard: [[{ text: '📍 Надіслати геолокацію', request_location: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
}

/** Кнопки постійного меню замість слеш-команд: клієнту нема чого набирати. */
const BTN = {
  hotline: '☎️ Гаряча лінія',
  otsinka: '📸 Оцінка речі',
  bron: '📋 Мої броні',
  viddilennya: '📍 Найближче відділення',
  umovy: '💰 Умови',
  review: '💬 Відгуки та побажання',
  goldPrice: '🪙 Ціна на золото',
  history: '📊 Історія',
  historyEval: '📸 Історія оцінок',
  historyHotline: '☎️ Історія гарячої лінії',
  historyReview: '💬 Історія відгуків',
  historyBooking: '📋 Всі брони',
  back: '⬅️ Назад',
  cabinet: '🔑 Особистий кабінет',
} as const
type Intent = keyof typeof BTN

const MENU_KEYBOARD = {
  keyboard: [
    [{ text: BTN.hotline }, { text: BTN.review }],
    [{ text: BTN.otsinka }, { text: BTN.bron }],
    [{ text: BTN.viddilennya }, { text: BTN.umovy }],
  ],
  resize_keyboard: true,
}

/** Меню бота ТОП: те саме, плюс вхід в «ТОП особистий кабінет» (перезалог, оплата, бонуси). */
const TOP_MENU_KEYBOARD = {
  keyboard: [...MENU_KEYBOARD.keyboard, [{ text: BTN.cabinet }]],
  resize_keyboard: true,
  // меню з кнопкою кабінету завжди розгорнуте, не ховається в значок (рішення власника 29.11.2026)
  is_persistent: true,
}

/** Меню клієнта тієї мережі, в чиєму боті він пише. */
const menuFor = (n: Network) => (n === 'top' ? TOP_MENU_KEYBOARD : MENU_KEYBOARD)
const clientMenu = () => menuFor(currentNet())

/**
 * Тимчасові клавіатури («Поділитися номером», «Надіслати геолокацію») замінюють меню.
 * У боті ТОП під ними лишається кнопка «Особистий кабінет» — вона видна завжди.
 */
const withCabinet = <K extends { keyboard: { text: string; request_contact?: boolean; request_location?: boolean }[][] }>(kb: K) =>
  currentNet() === 'top' ? { ...kb, keyboard: [...kb.keyboard, [{ text: BTN.cabinet }]] } : kb
const contactKb = () => withCabinet(CONTACT_KEYBOARD)
const locationKb = () => withCabinet(LOCATION_KEYBOARD)

/** Бот особистого кабінету ТОП — окремий, його ми не чіпаємо. */
const TOP_CABINET_BOT = process.env.TOP_CABINET_BOT || 'top_lombard_bot'

/** Те саме меню, плюс службові кнопки — бачить лише зареєстрований адміністратор. */
const ADMIN_MENU_KEYBOARD = {
  keyboard: [...MENU_KEYBOARD.keyboard, [{ text: BTN.goldPrice }, { text: BTN.history }]],
  resize_keyboard: true,
}

/** Підменю «Історія»: чотири звіти й повернення до основного меню. */
const HISTORY_KEYBOARD = {
  keyboard: [
    [{ text: BTN.historyEval }, { text: BTN.historyHotline }],
    [{ text: BTN.historyReview }, { text: BTN.historyBooking }],
    [{ text: BTN.back }],
  ],
  resize_keyboard: true,
}

const HISTORY_LIMIT = 12

/** Гранична вилка ціни за грам — щоб зайвий нуль у введенні не пройшов непоміченим. */
const GOLD_PRICE_MIN = 500
const GOLD_PRICE_MAX = 15000
/** Проби, де скупка дорівнює заставі — без надбавки, на відміну від решти проб. */
const NO_BUYOUT_MARKUP_PURITIES = [375, 333]
/** Проба, від якої рахується решта прайсу золота. */
const ANCHOR_PURITY = 585
const ANCHOR_BUYOUT_MARKUP = 50

const REVIEW_GREETING = [
  'Дякуємо, що хочете поділитися враженням!',
  '',
  'Напишіть відгук, побажання або скаргу — усе, що вважаєте за потрібне нам сказати. '
    + 'Байдуже, гарний був досвід чи ні: нам важливо знати і те, і інше.',
  '',
  'Кожне повідомлення читає особисто керівництво мережі — жодне не залишиться непоміченим.',
].join('\n')

const OTSINKA_GUIDE = [
  'Ви звернулися для оцінки товару.',
  '',
  'Напишіть, будь ласка:',
  '• предмет застави (наприклад: мобільний телефон, ноутбук, планшет, годинник, перфоратор, пральна машина, велосипед тощо)',
  '• повну модель',
  '• стан речі, комплектація (коробка, зарядка, документи — якщо є)',
  '',
  'Також надішліть фото самого предмета та фото дефектів, якщо вони є.',
  '',
  'Чим детальніше опишете річ і більше фото надішлете — тим точніше ми оцінимо. '
    + 'Втім, кінцева сума завжди визначається у відділенні: дистанційно неможливо '
    + 'побачити повний технічний стан речі.',
].join('\n')

const HELLO_NEW = [
  'Вітаємо в «Імперіалі» 👋',
  '',
  'Якщо ви <b>співробітник</b> — натисніть кнопку нижче, і я звірю номер із робочим.',
  '',
  'Якщо ви <b>клієнт</b> — поділіться номером: запам’ятаю його один раз і більше не питатиму.',
].join('\n')

/** Бот ТОП — лише для клієнтів: співробітники працюють через бот Імперіалу. */
const HELLO_NEW_TOP = [
  'Вітаємо в «ТОП» 👋',
  '',
  'Поділіться, будь ласка, номером телефону — запам’ятаю його один раз і більше не питатиму.',
].join('\n')

const helloNew = () => (currentNet() === 'top' ? HELLO_NEW_TOP : HELLO_NEW)

const HELLO_KNOWN = 'Раді бачити знову! Оберіть, будь ласка, що вас цікавить 👇'

/** Текст повідомлення незалежно від того, підпис це під фото чи звичайний текст. */
function textOf(msg: TgMessage): string {
  return String(msg.text || msg.caption || '').trim()
}

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif'])

/**
 * Фото середнього розміру: найбільше вантажиться довше, а тут важлива швидкість.
 * Якщо клієнт надіслав фото «без стиснення» (кнопка «Файл», а не «Фото»),
 * Telegram кладе його в msg.document, а не msg.photo — такий варіант раніше
 * тут не перевірявся взагалі, і фото мовчки губилось.
 */
function pickPhoto(msg: TgMessage): { fileId: string; mimeType: string } | null {
  const sizes = msg.photo
  if (sizes?.length) return { fileId: sizes[Math.max(0, sizes.length - 2)].file_id, mimeType: 'image/jpeg' }
  const doc = msg.document
  if (doc?.mime_type && IMAGE_MIME_TYPES.has(doc.mime_type)) return { fileId: doc.file_id, mimeType: doc.mime_type }
  return null
}

function displayName(from?: TgUser, fallback = 'клієнт') {
  return [from?.first_name, from?.username ? `@${from.username}` : ''].filter(Boolean).join(' ') || fallback
}

/** Команда з тексту: у групах Telegram дописує «@ім'я_бота»; лишаємо для сумісності зі старим меню. */
function commandFrom(text?: string): string | null {
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s|$)/i.exec(text || '')
  return m ? m[1].toLowerCase() : null
}

/** Кнопка меню з тексту повідомлення: або натиснута кнопка, або стара слеш-команда. */
function matchIntent(text?: string): Intent | null {
  const t = (text || '').trim()
  for (const [key, label] of Object.entries(BTN)) {
    // кнопка кабінету є лише в меню ТОП
    if (t === label && (key !== 'cabinet' || currentNet() === 'top')) return key as Intent
  }
  const cmd = commandFrom(text)
  if (cmd === 'bron') return 'bron'
  if (cmd === 'viddilennya') return 'viddilennya'
  if (cmd === 'otsinka') return 'otsinka'
  if (cmd === 'umovy') return 'umovy'
  if (cmd === 'liniya' || cmd === 'operator' || cmd === 'hotline') return 'hotline'
  if (cmd === 'vidhuky' || cmd === 'review') return 'review'
  return null
}

/** Номер заявки з картки: «Заявка №148» або «Бронь №12». */
function requestIdFrom(text?: string) {
  const m = /(?:Заявка|Бронь)\s*№(\d+)/i.exec(text || '')
  return m ? Number(m[1]) : null
}

/** Номер звернення з картки гарячої лінії чи відгуку: «Гаряча лінія №42» / «Відгук №42». */
function hotlineIdFrom(text?: string) {
  const m = /(?:Гаряча лінія|Відгук)\s*№(\d+)/i.exec(text || '')
  return m ? Number(m[1]) : null
}

/** Проба й нова ціна з тексту адміна: «585 3200» або «585 3200,50». */
function goldPriceInputFrom(text?: string): { purity: number; price: number } | null {
  const m = /^(\d{3}(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)$/.exec((text || '').trim())
  if (!m) return null
  const purity = Number(m[1].replace(',', '.'))
  const price = Number(m[2].replace(',', '.'))
  if (!Number.isFinite(purity) || !Number.isFinite(price)) return null
  return { purity, price }
}

/** Пропозиція зміни ціни з першого рядка картки-підтвердження: «Зміна ціни на золото 585° → 3200 грн». */
function goldPriceProposalFrom(text?: string): number | null {
  const m = /Зміна ціни на золото 585°\s*→\s*(\d+(?:[.,]\d+)?)\s*грн/.exec(text || '')
  if (!m) return null
  const price = Number(m[1].replace(',', '.'))
  return Number.isFinite(price) ? price : null
}

/** Підтверджувальні слова в тексті — і «так», і випадкове «Так, підтверджую» підходять. */
function isConfirmWord(text?: string): boolean {
  return /^(так|да|ок|окей|підтвер|confirm|yes)/i.test((text || '').trim())
}

function hotlineLabel(kind?: string) {
  return kind === 'review' ? 'Відгук' : 'Гаряча лінія'
}

async function hotlineRecipientsFor(payload: Awaited<ReturnType<typeof getPayload>>) {
  const { hotlineRecipients } = await import('@/lib/telegram.ts')
  return hotlineRecipients(payload)
}

// resolveTemplate() тепер спільна для бота й веб-робочого столу — див. lib/telegram.ts

/** Команда /шаблони — шпаргалка з кодами, щоб не тримати їх у голові. */
async function sendTemplatesList(payload: Awaited<ReturnType<typeof getPayload>>, chat: string) {
  const { docs } = await payload.find({
    collection: 'reply-templates', limit: 50, depth: 0, overrideAccess: true, sort: 'order',
  })
  if (!docs.length) {
    await send({ chat, text: 'Шаблонів ще немає — додайте їх в адмінці.' })
    return
  }
  const lines = docs.map((d) => `<b>${esc(String(d.code))}.</b> ${esc(String(d.title))}\n<i>${esc(String(d.text))}</i>`)
  await send({ chat, text: `<b>Шаблони відповідей</b>\n(у Reply пишіть «код. текст», напр. «2. 1200-1400грн»)\n\n${lines.join('\n\n')}` })
}

/**
 * Закриває чуже відкрите звернення (гаряча лінія чи відгук) того самого чату.
 * Без цього стара розмова й далі «перехоплювала» б повідомлення клієнта,
 * призначені вже для нового контексту (заявки на оцінку абощо).
 */
async function closeOpenHotline(payload: Awaited<ReturnType<typeof getPayload>>, chat: string) {
  const { docs } = await payload.find({
    collection: 'hotline-chats', limit: 5, depth: 0, overrideAccess: true,
    where: { clientChat: { equals: chat }, status: { not_equals: 'done' }, ...netWhere(currentNet()) },
  })
  for (const d of docs) {
    await payload.update({
      collection: 'hotline-chats', id: d.id, overrideAccess: true, data: { status: 'done' },
    }).catch(() => {})
  }
}

/** Чи це чат зареєстрованого співробітника (адмін, оцінювач, гаряча лінія). */
async function isRecipientChat(payload: Awaited<ReturnType<typeof getPayload>>, chat: string): Promise<boolean> {
  // Бот ТОП — лише клієнтський: співробітник, що пише туди, для нього звичайний клієнт
  // (номер чату той самий, що й у боті Імперіалу, тож без цього його б «впізнало»).
  if (currentNet() === 'top') return false
  const { docs } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, active: { equals: true } },
  })
  return docs.length > 0
}

/** Чи це чат саме адміністратора — керування ціною на золото бачить лише він. */
async function isAdminChat(payload: Awaited<ReturnType<typeof getPayload>>, chat: string): Promise<boolean> {
  if (currentNet() === 'top') return false
  const { docs } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, active: { equals: true }, kind: { equals: 'admin' } },
  })
  return docs.length > 0
}

/**
 * Ім'я для answeredBy/thread: якщо чат прив'язаний до картки співробітника —
 * справжнє імʼя з Recipients, а не телеграм-нік. Інакше той самий оцінювач,
 * що пише то з бота, то з робочого стола, рахувався б у звітах як двоє
 * (виявлено на живих даних: «Micky» і «Назар» — одна й та сама людина).
 */
async function staffNameFor(
  payload: Awaited<ReturnType<typeof getPayload>>, chat: string, from: TgUser | undefined, fallback: string,
): Promise<string> {
  const { docs } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, active: { equals: true } },
  })
  const person = docs[0] as { title?: string } | undefined
  return person?.title || displayName(from, fallback)
}

/** Id співробітника за його чатом — автор відповіді для «Змінити / Видалити» на робочому столі. */
async function staffIdFor(payload: Awaited<ReturnType<typeof getPayload>>, chat: string): Promise<string | null> {
  const { docs } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, active: { equals: true } },
  })
  return docs[0] ? String((docs[0] as { id: unknown }).id) : null
}

type GoldRow = {
  id: string | number; purity: number; purityLabel: string
  oldBase: number; newBase: number; oldBuyout: number; newBuyout: number
}

/**
 * Прайс золота від однієї опорної проби (585): решта проб рахується за вмістом
 * золота (лінійно від 585), скупка — так само, але від «585-скупки»
 * (585-заства + 50 грн). 375 і 333 проба — виняток: скупка там дорівнює
 * заставі, без додаткової націнки. Перевірено на бойовому прайсі — цифри
 * збігаються день у день.
 */
async function computeGoldPrices(
  payload: Awaited<ReturnType<typeof getPayload>>,
  newAnchorBase: number,
): Promise<GoldRow[] | null> {
  const { docs } = await payload.find({
    collection: 'tariffs', limit: 100, depth: 0, overrideAccess: true,
    where: { metal: { equals: 'gold' } },
  })
  const anchor = docs.find((d) => Number(d.purity) === ANCHOR_PURITY)
  if (!anchor) return null

  const newAnchorBuyout = newAnchorBase + ANCHOR_BUYOUT_MARKUP
  const rows: GoldRow[] = []
  for (const d of docs) {
    const purity = Number(d.purity)
    if (!Number.isFinite(purity)) continue
    const oldBase = Number(d.basePrice || 0)
    const oldBuyout = Number(d.purchasePrice || oldBase)
    const noMarkup = NO_BUYOUT_MARKUP_PURITIES.includes(purity)

    const newBase = purity === ANCHOR_PURITY
      ? newAnchorBase
      : Math.round(newAnchorBase * (purity / ANCHOR_PURITY))
    const newBuyout = purity === ANCHOR_PURITY
      ? newAnchorBuyout
      : noMarkup ? newBase : Math.round(newAnchorBuyout * (purity / ANCHOR_PURITY))

    rows.push({
      id: d.id, purity, purityLabel: String(d.purityLabel || purity),
      oldBase, newBase, oldBuyout, newBuyout,
    })
  }
  return rows.sort((a, b) => b.purity - a.purity)
}

function goldRowLine(r: GoldRow): string {
  const buyout = r.oldBuyout === r.oldBase && r.newBuyout === r.newBase
    ? 'скупка = застава'
    : `скупка ${r.oldBuyout} → ${r.newBuyout}`
  return `${esc(r.purityLabel)}°: ${r.oldBase} → <b>${r.newBase}</b> грн (${buyout})`
}

/** Адмін ввів пробу й ціну — рахуємо весь перерахунок і показуємо на підтвердження. */
async function proposeGoldPrice(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  purity: number,
  price: number,
) {
  if (purity !== ANCHOR_PURITY) {
    await send({
      chat,
      text: `Наразі можна змінювати ціну лише через пробу ${ANCHOR_PURITY}° — решта проб перераховується від неї автоматично.`,
    })
    return
  }
  if (price < GOLD_PRICE_MIN || price > GOLD_PRICE_MAX) {
    await send({
      chat,
      text: `Перевірте число — ${price} грн за грам виглядає як помилка (очікую від ${GOLD_PRICE_MIN} до ${GOLD_PRICE_MAX}).`,
    })
    return
  }

  const rows = await computeGoldPrices(payload, price)
  if (!rows) {
    await send({ chat, text: `У прайсі не знайшлась проба ${ANCHOR_PURITY}° — перевірте таблицю тарифів в адмінці.` })
    return
  }

  const lines = rows.map(goldRowLine)
  await send({
    chat,
    text: `Зміна ціни на золото 585° → ${price} грн (скупка ${price + ANCHOR_BUYOUT_MARKUP} грн)\n\n`
      + `Буде перераховано:\n${lines.join('\n')}\n\n`
      + 'Підтвердіть — Reply "так" на це повідомлення, щоб застосувати.',
  })
}

/** Підтвердження отримано (Reply на пропозицію) — застосовуємо перерахунок насправді. */
async function confirmGoldPrice(
  payload: Awaited<ReturnType<typeof getPayload>>,
  msg: TgMessage,
  chat: string,
  newAnchorBase: number,
) {
  if (!(await isAdminChat(payload, chat))) return

  if (!isConfirmWord(textOf(msg))) {
    await send({ chat, text: 'Скасовано, нічого не змінено. Напишіть пробу і ціну ще раз, якщо потрібно.' })
    return
  }

  const rows = await computeGoldPrices(payload, newAnchorBase)
  if (!rows) {
    await send({ chat, text: `У прайсі не знайшлась проба ${ANCHOR_PURITY}° — перевірте таблицю тарифів в адмінці.` })
    return
  }

  // Дата прайсу — сьогоднішня (за Києвом): її показує сторінка «Ціна золота»
  const approvedAt = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  for (const r of rows) {
    await payload.update({
      collection: 'tariffs', id: r.id, overrideAccess: true,
      data: { basePrice: r.newBase, purchasePrice: r.newBuyout, approvedAt },
    }).catch(() => {})
  }

  const lines = rows.map((r) => `${esc(r.purityLabel)}°: <b>${r.newBase}</b> грн (скупка ${r.newBuyout})`)
  // Прайс ТОП = прайс Імперіалу: надсилаємо на сайт ТОП увесь прайс (золото й срібло)
  const all = await payload.find({ collection: 'tariffs', limit: 200, depth: 0, overrideAccess: true })
  const topOk = await pushPricesToTop(all.docs, approvedAt)
  await send({
    chat,
    text: `Готово, прайс на золото оновлено:\n\n${lines.join('\n')}\n\n`
      + (topOk ? '✅ Сайт ТОП теж оновлено (золото й срібло).' : '⚠️ Сайт ТОП не відповів — ціни там не змінились. Напишіть розробнику.'),
    replyMarkup: ADMIN_MENU_KEYBOARD,
  })
}

// ────────────────────────── історія для адміна ──────────────────────────

/** Дата й час коротко: «27.09 14:30». */
function shortWhen(iso: unknown): string {
  const d = new Date(String(iso || ''))
  if (Number.isNaN(d.getTime())) return ''
  return kyivShort(d) // київський час з урахуванням зимового/літнього
}

const EVAL_CATEGORY_LABEL: Record<string, string> = {
  watches: 'Годинники', digital: 'Цифрова техніка', home: 'Побутова техніка',
  tools: 'Інструмент', sport: 'Спорт і відпочинок', other: 'Інше',
}
const EVAL_STATUS_LABEL: Record<string, string> = {
  new: 'нова', work: 'в роботі', done: 'оцінено', reject: 'відмова',
}
const HOTLINE_STATUS_LABEL: Record<string, string> = {
  new: 'нове', work: 'в роботі', done: 'закрито',
}
const BOOKING_STATUS_LABEL: Record<string, string> = {
  new: 'нова', came: 'клієнт прийшов', done: 'оформлено', missed: 'не прийшов',
}

/** Список + кнопки під ним («№148», «№149» …) — по одній на кожен рядок списку. */
type HistoryReport = { text: string; buttons: { id: string | number; label: string }[] }

/** Інлайн-кнопки під списком «Історії»: по три в ряд, callback_data виду «hev:148». */
function historyInlineKeyboard(prefix: string, buttons: HistoryReport['buttons']) {
  if (!buttons.length) return undefined
  const rows: { text: string; callback_data: string }[][] = []
  for (let i = 0; i < buttons.length; i += 3) {
    rows.push(buttons.slice(i, i + 3).map((b) => ({ text: b.label, callback_data: `${prefix}:${b.id}` })))
  }
  return { inline_keyboard: rows }
}

async function historyEvalText(payload: Awaited<ReturnType<typeof getPayload>>): Promise<HistoryReport> {
  // Беремо із запасом: порожні чернетки (натиснув «Оцінка» й нічого не надіслав) в історію не йдуть
  const { docs: all } = await payload.find({
    collection: 'eval-requests', limit: HISTORY_LIMIT * 4, depth: 0, overrideAccess: true, sort: '-createdAt',
  })
  const docs = all.filter((d) => !isEmptyEval(d as Record<string, unknown>)).slice(0, HISTORY_LIMIT)
  if (!docs.length) return { text: 'Заявок на оцінку ще немає.', buttons: [] }
  const lines = docs.map((d) => {
    const cat = EVAL_CATEGORY_LABEL[String(d.category)] || String(d.category || '')
    const status = EVAL_STATUS_LABEL[String(d.status)] || String(d.status || '')
    const sum = Number(d.estimate || 0)
    return `${cardTag(asNetwork(d.network))}№${d.id} · ${shortWhen(d.createdAt)} · ${esc(cat)} · ${esc(d.name || '')} · ${status}`
      + (sum > 0 ? ` · ${sum.toLocaleString('uk-UA')} грн` : '')
  })
  return {
    text: `<b>Останні заявки на оцінку:</b>\n\n${lines.join('\n')}\n\nПовна переписка — за кнопкою нижче:`,
    buttons: docs.map((d) => ({ id: d.id, label: `№${d.id}` })),
  }
}

async function hotlineHistoryText(
  payload: Awaited<ReturnType<typeof getPayload>>,
  kind: 'hotline' | 'review',
  title: string,
  emptyText: string,
): Promise<HistoryReport> {
  // Із запасом: порожні звернення (натиснув кнопку й нічого не написав) в історію не йдуть
  const { docs: all } = await payload.find({
    collection: 'hotline-chats', limit: HISTORY_LIMIT * 4, depth: 0, overrideAccess: true, sort: '-createdAt',
    where: { kind: { equals: kind } },
  })
  const docs = all.filter((d) => !isEmptyHotline(d as Record<string, unknown>)).slice(0, HISTORY_LIMIT)
  if (!docs.length) return { text: emptyText, buttons: [] }
  const lines = docs.map((d) => {
    const status = HOTLINE_STATUS_LABEL[String(d.status)] || String(d.status || '')
    return `${cardTag(asNetwork(d.network))}№${d.id} · ${shortWhen(d.createdAt)} · ${esc(d.name || '')} · ${status}`
  })
  return {
    text: `<b>${esc(title)}:</b>\n\n${lines.join('\n')}\n\nПовна переписка — за кнопкою нижче:`,
    buttons: docs.map((d) => ({ id: d.id, label: `№${d.id}` })),
  }
}

async function historyHotlineText(payload: Awaited<ReturnType<typeof getPayload>>): Promise<HistoryReport> {
  return hotlineHistoryText(payload, 'hotline', 'Останні звернення на гарячу лінію', 'Звернень на гарячу лінію ще немає.')
}

async function historyReviewText(payload: Awaited<ReturnType<typeof getPayload>>): Promise<HistoryReport> {
  return hotlineHistoryText(payload, 'review', 'Останні відгуки та скарги', 'Відгуків і скарг ще немає.')
}

/** Повний текст, урізаний до безпечної довжини для одного повідомлення Telegram (ліміт — 4096). */
function trimThread(text: string): string {
  const LIMIT = 3500
  if (text.length <= LIMIT) return text
  return `…показано останні повідомлення…\n${text.slice(text.length - LIMIT)}`
}

/** Повна переписка по заявці на оцінку: опис клієнта (до першої відповіді) + вся гілка після. */
function evalThreadText(doc: Record<string, unknown>): string {
  const cat = EVAL_CATEGORY_LABEL[String(doc.category)] || String(doc.category || '')
  const status = EVAL_STATUS_LABEL[String(doc.status)] || String(doc.status || '')
  const sum = Number(doc.estimate || 0)
  const parts = [
    `<b>Заявка №${doc.id}</b> · ${esc(cat)} · ${esc(doc.name || '')}, ${esc(doc.phone || '')} · ${status}`
      + (sum > 0 ? ` · ${sum.toLocaleString('uk-UA')} грн` : ''),
  ]
  if (doc.comment) parts.push('', `<b>Клієнт (опис)</b>:\n${esc(String(doc.comment))}`)
  const thread = (doc.thread || []) as { from: string; text: string; at: string }[]
  if (thread.length) {
    parts.push('')
    for (const t of thread) parts.push(`<b>${esc(t.from)}</b> (${shortWhen(t.at)}): ${esc(t.text)}`)
  }
  if (!doc.comment && !thread.length) parts.push('', '(переписки ще немає)')
  return trimThread(parts.join('\n'))
}

/** Повна переписка по зверненню на гарячу лінію чи відгуку: вся гілка від першого повідомлення. */
function hotlineThreadText(doc: Record<string, unknown>): string {
  const label = hotlineLabel(String(doc.kind))
  const status = HOTLINE_STATUS_LABEL[String(doc.status)] || String(doc.status || '')
  const parts = [`<b>${esc(label)} №${doc.id}</b> · ${esc(doc.name || '')}, ${esc(doc.phone || '')} · ${status}`, '']
  const thread = (doc.thread || []) as { from: string; text: string; at: string }[]
  if (thread.length) {
    for (const t of thread) parts.push(`<b>${esc(t.from)}</b> (${shortWhen(t.at)}): ${esc(t.text)}`)
  } else {
    parts.push('(переписки ще немає)')
  }
  return trimThread(parts.join('\n'))
}

/** Натиснута кнопка «№…» під списком «Історії» — показує повну переписку саме цієї заявки. */
async function handleHistoryCallback(
  payload: Awaited<ReturnType<typeof getPayload>>,
  cq: TgCallbackQuery,
) {
  const msg = cq.message
  if (!msg) return
  const chat = chatKeyOf(msg)

  if (!(await isAdminChat(payload, chat))) {
    await answerCallback(cq.id, 'Лише для адміністратора')
    return
  }

  const [kind, idStr] = (cq.data || '').split(':')
  const id = Number(idStr)
  if (!id) {
    await answerCallback(cq.id)
    return
  }

  if (kind === 'hev') {
    const doc = await payload.findByID({ collection: 'eval-requests', id, depth: 0, overrideAccess: true }).catch(() => null)
    await answerCallback(cq.id)
    await send({ chat, text: doc ? evalThreadText(doc) : `Заявку №${id} не знайдено — можливо, видалена.` })
    return
  }

  if (kind === 'hho') {
    const doc = await payload.findByID({ collection: 'hotline-chats', id, depth: 0, overrideAccess: true }).catch(() => null)
    await answerCallback(cq.id)
    await send({ chat, text: doc ? hotlineThreadText(doc) : `Звернення №${id} не знайдено — можливо, видалене.` })
    return
  }

  await answerCallback(cq.id)
}

/** Кнопка «🗑 Видалити» під підтвердженням відповіді: callback_data виду «del:eval:128». */
async function handleDeleteCallback(
  payload: Awaited<ReturnType<typeof getPayload>>,
  cq: TgCallbackQuery,
) {
  const msg = cq.message
  if (!msg) return
  const chat = chatKeyOf(msg)

  if (!(await isRecipientChat(payload, chat))) {
    await answerCallback(cq.id, 'Недоступно')
    return
  }

  const [, kind, idStr, key] = (cq.data || '').split(':')
  const id = Number(idStr)
  if (!id) { await answerCallback(cq.id); return }

  const collection = kind === 'hotline' ? 'hotline-chats' : 'eval-requests'
  const doc = await payload.findByID({ collection, id, depth: 0, overrideAccess: true }).catch(() => null)
  const lastReply = (doc as {
    lastReply?: {
      clientChat?: string; clientMsgId?: number; staffCopies?: { chat: string; msgId: number }[]; key?: string; bot?: string
    } | null
  } | null)?.lastReply

  if (!lastReply?.clientMsgId) {
    await answerCallback(cq.id, 'Вже видалено або застаріло')
    return
  }
  /*
   * Хтось відповів на цю саму заявку пізніше — lastReply вже про ІНШУ
   * відповідь. Без цієї звірки стара кнопка видалила б чужий, новіший лист,
   * а не той, під яким її натиснули.
   */
  if (lastReply.key !== key) {
    await answerCallback(cq.id, 'Ця кнопка застаріла — з’явилася новіша відповідь')
    return
  }

  const { deleteMessage } = await import('@/lib/telegram.ts')
  if (lastReply.clientChat) {
    await deleteMessage(lastReply.clientChat, lastReply.clientMsgId, asNetwork(lastReply.bot)).catch(() => {})
  }
  for (const c of lastReply.staffCopies || []) {
    await deleteMessage(c.chat, c.msgId).catch(() => {})
  }

  // На робочому столі — той самий слід, що й при видаленні звідти: «хто й коли видалив»
  const thread = ((doc as { thread?: { tg?: { msg?: number } | null }[] }).thread || [])
  const gone = thread.find((t) => t.tg?.msg === lastReply.clientMsgId)
  const removedData = gone
    ? {
      thread: thread.filter((t) => t !== gone),
      removed: [
        ...(((doc as { removed?: unknown[] }).removed) || []),
        { ...gone, type: 'message', deletedAt: new Date().toISOString(), deletedBy: await staffNameFor(payload, chat, cq.from, 'співробітник') },
      ],
    }
    : {}
  await payload.update({ collection, id, overrideAccess: true, data: { lastReply: null, ...removedData } })
  await answerCallback(cq.id, '✓ Видалено у клієнта й колег')
}

async function historyBookingText(payload: Awaited<ReturnType<typeof getPayload>>): Promise<string> {
  const { docs } = await payload.find({
    collection: 'bookings', limit: HISTORY_LIMIT, depth: 1, overrideAccess: true, sort: '-createdAt',
  })
  if (!docs.length) return 'Броней ще немає.'
  const lines = docs.map((d) => {
    const status = BOOKING_STATUS_LABEL[String(d.status)] || String(d.status || '')
    const br = d.branch as { displayAddress?: string; address?: string } | null
    const addr = br?.displayAddress || br?.address || String(d.branchLabel || '')
    const sum = Number(d.amount || 0)
    return `${cardTag(asNetwork(d.network))}№${d.id} · ${shortWhen(d.createdAt)} · ${sum.toLocaleString('uk-UA')} грн`
      + (addr ? ` · ${esc(addr)}` : '') + ` · ${status}`
  })
  return `<b>Останні брони:</b>\n\n${lines.join('\n')}`
}

/**
 * Порівняння без підказки за часом: інакше ключ можна підібрати,
 * вимірюючи, як швидко приходить відмова.
 */
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export async function POST(req: Request) {
  // Бот ТОП приходить на ту саму адресу з «?bot=top» і своїм умовним словом
  const net: Network = new URL(req.url).searchParams.get('bot') === 'top' ? 'top' : 'imperial'
  return botContext.run(net, () => handleUpdate(req, net))
}

async function handleUpdate(req: Request, net: Network) {
  if (!token(net)) return Response.json({ ok: true })

  /**
   * Адреса приймання відкрита всьому інтернету, тож без перевірки будь-хто
   * міг би надіслути підроблену подію: прив'язати свій чат до відділення
   * або змусити бота написати клієнтові. Telegram додає до кожного запиту
   * умовне слово, яке ми задали разом із адресою.
   */
  const expected = webhookSecretFor(net)
  const given = req.headers.get('x-telegram-bot-api-secret-token') || ''
  if (!expected || !sameSecret(given, expected)) {
    return Response.json({ ok: false }, { status: 401 })
  }

  let update: { message?: TgMessage; my_chat_member?: TgChatMember; callback_query?: TgCallbackQuery }
  try {
    update = await req.json()
  } catch {
    return Response.json({ ok: true })
  }

  const payload = await getPayload({ config })

  // ── бота додали в групу або прибрали з неї (група оцінок — лише бот Імперіалу) ──
  if (update.my_chat_member) {
    // Особистий чат: клієнт заблокував або розблокував бота — лише облік, для обох ботів
    if (update.my_chat_member.chat.type === 'private') {
      await noteClientBlock(payload, update.my_chat_member).catch((e) => console.error('client block', e))
      return Response.json({ ok: true })
    }
    if (net === 'top') return Response.json({ ok: true })
    try {
      await handleGroupMembership(payload, update.my_chat_member)
    } catch (e) {
      console.error('group membership', e)
    }
    return Response.json({ ok: true })
  }

  // Будь-яка дія клієнта в особистому чаті — для ✓✓ «прочитано» під нашими відповідями
  const privateChat = update.callback_query?.message?.chat.type === 'private'
    ? String(update.callback_query.message.chat.id)
    : update.message?.chat.type === 'private' ? String(update.message.chat.id) : ''
  if (privateChat) await touchClient(payload, privateChat, net)

  // ── натиснута інлайн-кнопка («Історія», «Видалити») ──
  if (update.callback_query) {
    try {
      const cqData = update.callback_query.data || ''
      if (net === 'top' && !/^ev(s|n|ps|pn):/.test(cqData)) {
        // у боті ТОП лише кнопки клієнта «Та сама / Інша річ»
        await answerCallback(update.callback_query.id)
      } else if (cqData.startsWith('del:')) {
        await handleDeleteCallback(payload, update.callback_query)
      } else if (/^ev(s|n|ps|pn):/.test(cqData)) {
        await handleItemChoice(payload, update.callback_query)
      } else if (cqData.startsWith('authok:')) {
        await handleLoginConfirm(payload, update.callback_query)
      } else {
        await handleHistoryCallback(payload, update.callback_query)
      }
    } catch (e) {
      console.error('callback_query', e)
    }
    return Response.json({ ok: true })
  }

  const msg = update.message
  if (!msg) return Response.json({ ok: true })
  const chatKey = chatKeyOf(msg)

  try {
    /*
     * Група стала супергрупою — Telegram видає їй новий номер, а старий
     * перестає існувати. Без цього картки просто перестали б приходити,
     * і виглядало б це як «бот зламався».
     */
    if (msg.migrate_to_chat_id) {
      const settings = await payload.findGlobal({ slug: 'settings', overrideAccess: true }) as Record<string, unknown>
      if (String(settings.reviewChat || '') === String(msg.chat.id)) {
        await payload.updateGlobal({
          slug: 'settings', overrideAccess: true,
          data: { reviewChat: String(msg.migrate_to_chat_id) },
        })
      }
      return Response.json({ ok: true })
    }

    // ── поділився номером ──
    if (msg.contact) {
      /*
       * Telegram дозволяє вручну вписати «контакт» із будь-яким чужим номером
       * і надіслати його боту — це не те саме, що поділитися СВОЇМ номером.
       * У другому випадку (кнопка «Поділитися номером» чи власний контакт із
       * телефонної книги) Telegram сам проставляє user_id, що збігається
       * з відправником. Без цієї звірки хтось, хто просто знає чужий робочий
       * чи особистий номер, міг би «перехопити» чуже відділення чи роль.
       */
      if (msg.contact.user_id && msg.contact.user_id === msg.from?.id) {
        await handleContact(payload, chatKey, msg.contact.phone_number, msg.from, net)
      } else {
        await send({
          chat: chatKey,
          text: 'Це виглядає як чужий контакт, а не ваш власний номер. '
            + 'Натисніть кнопку «📱 Поділитися номером» — вона підтвердить саме ваш номер.',
          replyMarkup: contactKb(),
        })
      }
      return Response.json({ ok: true })
    }

    // ── поділився геолокацією: підказуємо найближче відділення ──
    if (msg.location) {
      await nearestBranch(payload, msg.location, chatKey, net)
      return Response.json({ ok: true })
    }

    // ── адмін ввів пробу і ціну на золото («585 3200») ──
    if (msg.chat.type === 'private' && msg.text) {
      const priceInput = goldPriceInputFrom(msg.text)
      if (priceInput && (await isAdminChat(payload, chatKey))) {
        await proposeGoldPrice(payload, chatKey, priceInput.purity, priceInput.price)
        return Response.json({ ok: true })
      }
    }

    // ── «Почати», можливо з міткою заявки ──
    if (msg.text?.startsWith('/start')) {
      const arg = msg.text.split(' ')[1] || ''

      const loginMatch = /^login_([A-Za-z0-9]{8,64})$/.exec(arg)
      if (loginMatch && net === 'imperial') {
        await handleLoginStart(payload, chatKey, loginMatch[1])
        return Response.json({ ok: true })
      }

      const m = /^eval_(\d+)_([A-Za-z0-9]{16,})$/.exec(arg)

      if (m) {
        const [, id, key] = m
        const found = await payload.findByID({
          collection: 'eval-requests', id, depth: 0, overrideAccess: true,
        }).catch(() => null)
        // посилання з «Дякуємо» сайту ТОП веде в бот ТОП — заявку Імперіалу ним не взяти, і навпаки
        const doc = found && asNetwork((found as { network?: string }).network) === net ? found : null

        // ключ із посилання має збігтися, і заявку ще не мають бути прив'язані
        const stored = String((doc as { clientKey?: string } | null)?.clientKey || '')
        const bound = String((doc as { clientChat?: string } | null)?.clientChat || '')
        const mine = bound === String(msg.chat.id)

        if (doc && stored && sameSecret(key, stored) && (!bound || mine)) {
          if (!bound) {
            await payload.update({
              collection: 'eval-requests', id, overrideAccess: true,
              data: { clientChat: String(msg.chat.id) },
            })
            // Старе відкрите звернення того самого чату більше не актуальне:
            // інакше воно й далі перехоплювало б повідомлення клієнта.
            await closeOpenHotline(payload, chatKey)

            /*
             * Картка вже пішла оцінювачу зі значком «клієнт не в боті» — його
             * не виправити заднім числом (Telegram не дає редагувати чужі
             * повідомлення). Тому шлемо коротке окреме уточнення.
             */
            const { recipientsFor } = await import('@/lib/telegram.ts')
            const chats = await recipientsFor(payload, String((doc as { category?: string }).category || ''))
            for (const target of chats.keys()) {
              await send({
                chat: target,
                bot: 'imperial',
                text: `${cardTag(net)}<b>Заявка №${id}</b> · клієнт приєднався до бота. Тепер можна відповідати тут напряму.`,
              }).catch(() => {})
            }
          }
          await send({
            chat: chatKey,
            text: `Ваша заявка №${id} прийнята. Надсилайте сюди фото й уточнення — додамо до неї. Відповідь оцінювача прийде сюди.`,
            replyMarkup: clientMenu(),
          })
        } else {
          await send({ chat: chatKey, text: 'Посилання застаріло. Зателефонуйте нам, будь ласка.', replyMarkup: clientMenu() })
        }
        return Response.json({ ok: true })
      }

      // Мітка «звідки прийшов» з посилання на сайті (components/BotSource.tsx): ny_sms, web…
      const source = /^[a-z0-9]{1,16}(_[a-z0-9]{1,16})?$/.test(arg) ? arg : undefined
      await logBotEvent(payload, chatKey, 'start', source)
      const known = await getKnownPhone(payload, chatKey)
      const menu = (await isAdminChat(payload, chatKey)) ? ADMIN_MENU_KEYBOARD : MENU_KEYBOARD
      if (known) {
        await send({ chat: chatKey, text: await helloKnown(payload, known), replyMarkup: menu })
      } else {
        await send({ chat: chatKey, text: helloNew(), replyMarkup: contactKb() })
      }
      return Response.json({ ok: true })
    }

    // ── шпаргалка з шаблонами відповідей ──
    if (msg.text?.trim() === '/шаблони' && (await isRecipientChat(payload, chatKey))) {
      await sendTemplatesList(payload, chatKey)
      return Response.json({ ok: true })
    }

    // ── кнопка меню (або стара слеш-команда) ──
    const intent = matchIntent(msg.text)
    if (intent) {
      await logBotEvent(payload, chatKey, 'menu_click', intent)
      await handleIntent(payload, chatKey, msg.from, intent)
      return Response.json({ ok: true })
    }

    // ── відповідь на картку (Reply) → клієнтові ──
    // У боті ТОП Reply робить лише клієнт (на повідомлення бота) — це звичайне повідомлення
    if (net === 'imperial' && msg.reply_to_message && (msg.text || msg.caption || msg.photo)) {
      await redirectTransferredReply(payload, msg, chatKey)
      const goldProposal = goldPriceProposalFrom(msg.reply_to_message.text)
      if (goldProposal != null) {
        await confirmGoldPrice(payload, msg, chatKey, goldProposal)
      } else if (hotlineIdFrom(msg.reply_to_message.text) != null) {
        await relayHotlineAnswer(payload, msg, chatKey)
      } else {
        await relayAnswer(payload, msg, chatKey)
      }
      return Response.json({ ok: true })
    }

    // ── звичайне повідомлення без Reply: текст і/або фото ──
    if (msg.chat.type === 'private' && (msg.text || msg.caption || msg.photo || pickPhoto(msg))) {
      /*
       * Співробітник написав напряму, не через Reply на конкретне повідомлення
       * клієнта, — бот не вгадає, кому це адресовано. Раніше таке повідомлення
       * мовчки йшло в обробку «від клієнта» і губилось.
       */
      if (await isRecipientChat(payload, chatKey)) {
        await send({
          chat: chatKey,
          text: 'Повідомлення не надіслано клієнту. Щоб відповісти — натисніть на його повідомлення → Reply, і напишіть текст.',
        })
      } else {
        await dispatchClientMessage(payload, msg, chatKey)
      }
    } else if (
      msg.chat.type === 'private'
      && (msg.voice || msg.audio || msg.video || msg.video_note || msg.sticker || msg.animation || msg.document)
      && !(await isRecipientChat(payload, chatKey))
    ) {
      // Голосові, відео, стікери й файли бот не розбирає — раніше вони мовчки губились
      await send({ chat: chatKey, text: UNSUPPORTED_HINT })
    }
  } catch (e) {
    payload.logger.error({ err: e }, 'telegram webhook')
  }

  return Response.json({ ok: true })
}

// ────────────────────────── пам'ять про номер клієнта ──────────────────────────

async function findTelegramClient(payload: Awaited<ReturnType<typeof getPayload>>, chat: string) {
  const { docs } = await payload.find({
    collection: 'telegram-clients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, ...netWhere(currentNet()) },
  })
  return docs[0] as { id: string | number; phone?: string; pendingIntent?: string; pendingLogin?: string } | undefined
}

async function getKnownPhone(payload: Awaited<ReturnType<typeof getPayload>>, chat: string): Promise<string | null> {
  const doc = await findTelegramClient(payload, chat)
  return doc?.phone ? String(doc.phone) : null
}

async function saveKnownPhone(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  phone: string,
  name: string,
) {
  const doc = await findTelegramClient(payload, chat)
  const data = { chatId: chat, phone, name, linkedAt: new Date().toISOString(), network: currentNet() }
  if (doc) {
    await payload.update({ collection: 'telegram-clients', id: doc.id, overrideAccess: true, data })
  } else {
    await payload.create({ collection: 'telegram-clients', overrideAccess: true, data })
  }
}

async function setPendingIntent(payload: Awaited<ReturnType<typeof getPayload>>, chat: string, intent: Intent) {
  const doc = await findTelegramClient(payload, chat)
  if (doc) {
    await payload.update({ collection: 'telegram-clients', id: doc.id, overrideAccess: true, data: { pendingIntent: intent } })
  } else {
    await payload.create({ collection: 'telegram-clients', overrideAccess: true, data: { chatId: chat, pendingIntent: intent, network: currentNet() } })
  }
}

/** Читає й одразу очищує намір: щоб той самий намір не «спрацював» повторно. */
async function takePendingIntent(payload: Awaited<ReturnType<typeof getPayload>>, chat: string): Promise<Intent | null> {
  const doc = await findTelegramClient(payload, chat)
  if (!doc?.pendingIntent) return null
  await payload.update({ collection: 'telegram-clients', id: doc.id, overrideAccess: true, data: { pendingIntent: null } })
  return doc.pendingIntent as Intent
}

// ────────────────────────── вхід на робочий стіл ──────────────────────────

/**
 * Токен входу «переживає» крок «поділіться номером» так само, як і намір
 * клієнта (pendingIntent) — окреме поле, щоб не плутати з переліком Intent.
 */
async function setPendingLogin(payload: Awaited<ReturnType<typeof getPayload>>, chat: string, loginToken: string) {
  const doc = await findTelegramClient(payload, chat)
  if (doc) {
    await payload.update({ collection: 'telegram-clients', id: doc.id, overrideAccess: true, data: { pendingLogin: loginToken } })
  } else {
    await payload.create({ collection: 'telegram-clients', overrideAccess: true, data: { chatId: chat, pendingLogin: loginToken } })
  }
}

async function takePendingLogin(payload: Awaited<ReturnType<typeof getPayload>>, chat: string): Promise<string | null> {
  const doc = await findTelegramClient(payload, chat)
  if (!doc?.pendingLogin) return null
  await payload.update({ collection: 'telegram-clients', id: doc.id, overrideAccess: true, data: { pendingLogin: null } })
  return String(doc.pendingLogin)
}

const LOGIN_TTL_MS = 10 * 60 * 1000

function loginExpired(createdAt: unknown): boolean {
  return Date.now() - new Date(String(createdAt || 0)).getTime() > LOGIN_TTL_MS
}

/** «Windows, Chrome» тощо — щоб співробітник міг впізнати не свій пристрій. */
function deviceHint(ua: string): string {
  const os = /iPhone|iPad/i.test(ua) ? 'iOS'
    : /Android/i.test(ua) ? 'Android'
    : /Windows/i.test(ua) ? 'Windows'
    : /Macintosh/i.test(ua) ? 'Mac'
    : /Linux/i.test(ua) ? 'Linux' : ''
  const browser = /Edg\//i.test(ua) ? 'Edge'
    : /Chrome\//i.test(ua) ? 'Chrome'
    : /Firefox\//i.test(ua) ? 'Firefox'
    : /Safari\//i.test(ua) ? 'Safari' : ''
  return [os, browser].filter(Boolean).join(', ') || 'невідомий пристрій'
}

type PendingLogin = { id: string | number; code?: string; ip?: string; userAgent?: string; createdAt?: string }

async function sendLoginConfirm(
  chat: string,
  loginToken: string,
  recipient: { title?: string },
  login: PendingLogin,
) {
  await send({
    chat,
    /*
     * Код і пристрій — головний захист від фішингу: зловмисник теж може
     * відкрити сторінку входу й переслати посилання на бота. Підтверджувати
     * можна, лише коли код тут збігається з тим, що на екрані браузера.
     */
    text: `Вхід на робочий стіл «Імперіал» для <b>${esc(recipient.title || '')}</b>.\n`
      + `Код підтвердження: <b>${esc(login.code || '')}</b>\n`
      + `Пристрій: ${esc(deviceHint(login.userAgent || ''))}${login.ip ? `, IP ${esc(login.ip)}` : ''}\n\n`
      + `Підтверджуйте, лише якщо бачите цей самий код на своєму екрані.`,
    replyMarkup: { inline_keyboard: [[{ text: '✅ Підтвердити вхід', callback_data: `authok:${loginToken}` }]] },
  })
}

/**
 * «/start login_<токен>» із посилання на сторінці робочого столу. Особу
 * підтверджуємо тим самим номером, що й для заявок, — жодного пароля.
 */
async function handleLoginStart(payload: Awaited<ReturnType<typeof getPayload>>, chat: string, loginToken: string) {
  const { docs: logins } = await payload.find({
    collection: 'staff-logins', limit: 1, depth: 0, overrideAccess: true,
    where: { token: { equals: loginToken }, status: { equals: 'pending' } },
  })
  const login = logins[0] as PendingLogin | undefined
  if (!login || loginExpired(login.createdAt)) {
    await send({ chat, text: 'Посилання для входу застаріле. Відкрийте сторінку робочого столу ще раз.' })
    return
  }

  const { docs: recipients } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, active: { equals: true } },
  })
  const recipient = recipients[0] as { title?: string } | undefined

  if (recipient) {
    await sendLoginConfirm(chat, loginToken, recipient, login)
    return
  }

  await setPendingLogin(payload, chat, loginToken)
  await send({
    chat,
    text: 'Щоб увійти на робочий стіл, спершу підтвердьте свій робочий номер:',
    replyMarkup: contactKb(),
  })
}

/** Кнопка «Підтвердити вхід» під повідомленням від handleLoginStart. */
async function handleLoginConfirm(payload: Awaited<ReturnType<typeof getPayload>>, cq: TgCallbackQuery) {
  const loginToken = (cq.data || '').slice('authok:'.length)
  const chat = cq.message ? chatKeyOf(cq.message) : ''
  if (!chat || !loginToken) return

  const { docs: logins } = await payload.find({
    collection: 'staff-logins', limit: 1, depth: 0, overrideAccess: true,
    where: { token: { equals: loginToken }, status: { equals: 'pending' } },
  })
  const login = logins[0] as PendingLogin | undefined
  if (!login || loginExpired(login.createdAt)) {
    await answerCallback(cq.id, 'Посилання застаріле')
    return
  }

  const { docs: recipients } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: chat }, active: { equals: true } },
  })
  const recipient = recipients[0]
  if (!recipient) {
    await answerCallback(cq.id, 'Спершу поділіться номером')
    return
  }

  await payload.update({
    collection: 'staff-logins', id: login.id, overrideAccess: true,
    data: { status: 'confirmed', recipient: recipient.id },
  })
  await answerCallback(cq.id, 'Вхід підтверджено')
  await send({ chat, text: '✅ Вхід на робочий стіл підтверджено. Можете повернутись у браузер.' })
}

// ────────────────────────── кнопки меню ──────────────────────────

/** «ломбарду «Імперіал»» / «ломбарду «ТОП»» — у текстах бота тієї мережі, де пише клієнт. */
const brandOf = () => `«${NETWORK[currentNet()].label}»`

const PHONE_PROMPT: Record<Intent, string> = {
  hotline: 'Добрий день! Це гаряча лінія ломбарду {brand}. Щоб оператор зміг вам відповісти, '
    + 'поділіться, будь ласка, номером телефону:',
  otsinka: 'Щоб оформити заявку на оцінку, спершу поділіться, будь ласка, номером телефону:',
  bron: 'Щоб показати ваші активні брони, поділіться, будь ласка, номером телефону:',
  review: 'Щоб ми могли зв’язатися з вами за потреби, поділіться, будь ласка, номером телефону:',
  viddilennya: '', // геолокація, телефон не потрібен
  umovy: '', // без телефону
  goldPrice: '', // лише для адміна, номер уже прив'язаний
  history: '', // лише для адміна, без телефону
  historyEval: '', // лише для адміна, без телефону
  historyHotline: '', // лише для адміна, без телефону
  historyReview: '', // лише для адміна, без телефону
  historyBooking: '', // лише для адміна, без телефону
  back: '', // лише для адміна, без телефону
  cabinet: '', // посилання на інший бот, телефон не потрібен
}

async function handleIntent(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  from: TgUser | undefined,
  intent: Intent,
) {
  if (intent === 'viddilennya') {
    await send({
      chat,
      text: 'Надішліть геолокацію — підкажу найближче відділення й маршрут до нього:',
      replyMarkup: locationKb(),
    })
    return
  }

  if (intent === 'umovy') {
    // ТОП: ставки, строк і ціни — з адмінки сайту ТОП. Імперіал — як і було, поки готується.
    const topText = currentNet() === 'top' ? await topConditionsText().catch(() => null) : null
    await send({
      chat,
      text: topText || 'Ця функція ще готується. Актуальні умови — на сайті або запитайте на гарячій лінії ☎️',
      replyMarkup: clientMenu(),
    })
    return
  }

  if (intent === 'cabinet') {
    await send({
      chat,
      text: 'Перезалог, оплата відсотків, ваші договори й бонусний рахунок — в окремому боті «ТОП особистий кабінет»:',
      // reply-клавіатура меню лишається на місці: кнопку «Особистий кабінет» видно й після цього повідомлення
      replyMarkup: { inline_keyboard: [[{ text: '🔑 Відкрити особистий кабінет', url: `https://t.me/${TOP_CABINET_BOT}` }]] },
    })
    return
  }

  if (intent === 'goldPrice') {
    if (!(await isAdminChat(payload, chat))) return
    await send({
      chat,
      text: `Напишіть пробу і нову базову ціну через пробіл, наприклад: «${ANCHOR_PURITY} 3200». `
        + 'Решта проб золота перерахується автоматично, я покажу перелік на підтвердження перед тим, як застосувати.',
      replyMarkup: ADMIN_MENU_KEYBOARD,
    })
    return
  }

  if (intent === 'history') {
    if (!(await isAdminChat(payload, chat))) return
    await send({ chat, text: 'Що показати?', replyMarkup: HISTORY_KEYBOARD })
    return
  }

  if (intent === 'historyEval') {
    if (!(await isAdminChat(payload, chat))) return
    const { text, buttons } = await historyEvalText(payload)
    await send({ chat, text, replyMarkup: historyInlineKeyboard('hev', buttons) })
    return
  }

  if (intent === 'historyHotline') {
    if (!(await isAdminChat(payload, chat))) return
    const { text, buttons } = await historyHotlineText(payload)
    await send({ chat, text, replyMarkup: historyInlineKeyboard('hho', buttons) })
    return
  }

  if (intent === 'historyReview') {
    if (!(await isAdminChat(payload, chat))) return
    const { text, buttons } = await historyReviewText(payload)
    await send({ chat, text, replyMarkup: historyInlineKeyboard('hho', buttons) })
    return
  }

  if (intent === 'historyBooking') {
    if (!(await isAdminChat(payload, chat))) return
    await send({ chat, text: await historyBookingText(payload), replyMarkup: HISTORY_KEYBOARD })
    return
  }

  if (intent === 'back') {
    if (!(await isAdminChat(payload, chat))) return
    await send({ chat, text: 'Головне меню:', replyMarkup: ADMIN_MENU_KEYBOARD })
    return
  }

  const known = await getKnownPhone(payload, chat)
  if (!known) {
    await setPendingIntent(payload, chat, intent)
    await send({ chat, text: PHONE_PROMPT[intent].replace('{brand}', brandOf()), replyMarkup: contactKb() })
    return
  }

  await startIntent(payload, chat, from, intent, known)
}

async function startIntent(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  from: TgUser | undefined,
  intent: Intent,
  phone: string,
) {
  if (intent === 'bron') {
    await showBookings(payload, chat, phone)
    return
  }
  if (intent === 'hotline') {
    const { reused } = await openHotlineDraft(payload, chat, displayName(from), phone, 'hotline')
    await send({ chat, text: reused ? CONTINUE_HINT : `Добрий день! Це гаряча лінія ломбарду ${brandOf()}. Чим можемо допомогти?`, replyMarkup: clientMenu() })
    return
  }
  if (intent === 'review') {
    const { reused } = await openHotlineDraft(payload, chat, displayName(from), phone, 'review')
    await send({ chat, text: reused ? CONTINUE_HINT : REVIEW_GREETING, replyMarkup: clientMenu() })
    return
  }
  if (intent === 'otsinka') {
    // Клієнт явно переходить в інший сценарій — старе звернення більше не має «перехоплювати» його повідомлення
    await closeOpenHotline(payload, chat)

    /*
     * Раніше кожне натискання створювало нову заявку — звідси дублі й
     * порожні заявки (третина всіх). Тепер: є свіжа заявка — питаємо, про ту
     * саму річ чи про іншу; порожня чернетка вже є — просто ще раз підказка.
     */
    const current = await currentEvalFor(payload, chat, currentNet())
    if (current && isEmptyEval(current)) {
      await send({ chat, text: OTSINKA_GUIDE, replyMarkup: clientMenu() })
      return
    }
    if (current) {
      await send({
        chat,
        text: `У вас уже є заявка <b>№${current.id}</b> — ${esc(itemLabel(current))}.\nЦе про ту саму річ чи про іншу?`,
        replyMarkup: { inline_keyboard: [[
          { text: 'Та сама річ', callback_data: `evs:${current.id}` },
          { text: 'Інша річ', callback_data: `evn:${current.id}` },
        ]] },
      })
      return
    }
    await createEvalDraft(payload, chat, displayName(from), phone)
    await send({ chat, text: OTSINKA_GUIDE, replyMarkup: clientMenu() })
  }
}

/** Скільки після останнього руху звернення гарячої лінії ще вважається тією самою розмовою. */
const HOTLINE_SAME_CONVERSATION_MS = 24 * 60 * 60 * 1000

/**
 * Звернення на гарячу лінію / відгук для натиснутої кнопки.
 *
 * Розмова вже йде (відкрита, того самого відділу, рух за добу) — продовжуємо
 * її: клієнти гортають меню й тиснуть «Гаряча лінія» знову посеред розмови,
 * і кожне натискання давало окреме звернення — у робочому столі одна розмова
 * розсипалась на п'ять. Інакше — нова чернетка: сюди ляже перше повідомлення,
 * до нього команда звернення не бачить (isEmptyHotline). Попередні порожні
 * чернетки чату закриваємо, щоб не плодити їх і щоб повідомлення не потрапило в стару.
 */
async function openHotlineDraft(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  name: string,
  phone: string,
  kind: 'hotline' | 'review',
): Promise<{ reused: boolean }> {
  const { docs } = await payload.find({
    collection: 'hotline-chats', limit: 10, depth: 0, overrideAccess: true, pagination: false, sort: '-updatedAt',
    where: { clientChat: { equals: chat }, status: { not_equals: 'done' }, ...netWhere(currentNet()) },
  })
  const since = Date.now() - HOTLINE_SAME_CONVERSATION_MS
  const ongoing = (docs as Record<string, unknown>[]).find((d) => (d.kind || 'hotline') === kind
    && !isEmptyHotline(d) && d.mergedInto == null && !d.transferredTo
    && new Date(String(d.updatedAt || 0)).getTime() >= since)
  for (const d of docs) {
    if (!isEmptyHotline(d as Record<string, unknown>)) continue
    await payload.update({ collection: 'hotline-chats', id: d.id, overrideAccess: true, data: { status: 'done' } }).catch(() => {})
  }
  if (ongoing) {
    // Оновлюємо updatedAt — наступне повідомлення клієнта має лягти саме сюди, а не в свіжішу заявку на оцінку
    await payload.update({
      collection: 'hotline-chats', id: ongoing.id as number, overrideAccess: true,
      data: { name: String(ongoing.name || '') || name, phone: String(ongoing.phone || '') || phone },
    })
    return { reused: true }
  }
  await payload.create({
    collection: 'hotline-chats', overrideAccess: true,
    data: { clientChat: chat, name, phone, status: 'new', kind, network: currentNet() },
  })
  return { reused: false }
}

/**
 * Чернетка — місце, куди ляже перше фото чи опис. У робочому столі порожніх
 * не видно: заявкою для команди вона стає лише з першим вмістом.
 */
async function createEvalDraft(payload: Awaited<ReturnType<typeof getPayload>>, chat: string, name: string, phone: string) {
  return payload.create({
    collection: 'eval-requests', overrideAccess: true,
    data: {
      category: 'other', source: 'bot', clientChat: chat,
      name, phone, status: 'new', comment: '', photos: [], network: currentNet(),
    },
  })
}

/**
 * Кнопки «Та сама річ» / «Інша річ»:
 *   evs/evn — після повторного натискання «Оцінка»;
 *   evps/evpn — після нових фото до вже оціненої заявки (evpn переносить ці фото в нову заявку).
 */
async function handleItemChoice(payload: Awaited<ReturnType<typeof getPayload>>, cq: TgCallbackQuery) {
  const msg = cq.message
  if (!msg) return
  const chat = chatKeyOf(msg)
  const [kind, idStr, photoFromStr, threadFromStr] = (cq.data || '').split(':')
  const doc = await payload.findByID({ collection: 'eval-requests', id: idStr, depth: 0, overrideAccess: true })
    .catch(() => null) as EvalDoc | null
  if (!doc || String(doc.clientChat || '') !== chat || asNetwork((doc as { network?: string }).network) !== currentNet()) {
    await answerCallback(cq.id, 'Заявка вже недоступна')
    return
  }
  await answerCallback(cq.id)

  if (kind === 'evs' || kind === 'evps') {
    await send({
      chat,
      text: kind === 'evs'
        ? `Добре — надсилайте, додамо до заявки <b>№${doc.id}</b>.`
        : `Добре, це до заявки <b>№${doc.id}</b>.`,
      replyMarkup: clientMenu(),
    })
    return
  }

  if (kind === 'evn') {
    const current = await currentEvalFor(payload, chat, currentNet())
    if (!current || !isEmptyEval(current)) await createEvalDraft(payload, chat, String(doc.name || 'клієнт'), String(doc.phone || ''))
    await send({ chat, text: 'Добре, це нова річ. Опишіть її й надішліть фото — створимо окрему заявку.', replyMarkup: clientMenu() })
    return
  }

  // evpn — фото, що прийшли після оцінки, насправді про іншу річ: виносимо їх в окрему заявку
  const photoFrom = Number(photoFromStr) || 0
  const threadFrom = Number(threadFromStr) || 0
  const photos = ((doc.photos || []) as (string | number)[])
  const thread = doc.thread || []
  const movedPhotos = photos.slice(photoFrom)
  const movedEntries = thread.slice(threadFrom).filter((t) => t.from === 'клієнт')
  if (!movedPhotos.length && !movedEntries.length) {
    await send({ chat, text: 'Добре, це нова річ. Опишіть її й надішліть фото — створимо окрему заявку.', replyMarkup: clientMenu() })
    await createEvalDraft(payload, chat, String(doc.name || 'клієнт'), String(doc.phone || ''))
    return
  }
  const movedText = movedEntries.map((t) => String(t.text || '').replace(/\s*\[фото\]$/, '').replace(/^\[фото\]$/, '')).filter(Boolean).join('\n')
  const keptThread = thread.slice(0, threadFrom).concat(thread.slice(threadFrom).filter((t) => t.from !== 'клієнт'))
  const keptLast = keptThread[keptThread.length - 1]
  // Заявку знову відкрило саме це фото — воно поїхало, тож повертаємо «Оцінено».
  const restoreDone = doc.status === 'work' && Number(doc.estimate || 0) > 0 && keptLast && keptLast.from !== 'клієнт'
  await payload.update({
    collection: 'eval-requests', id: doc.id, overrideAccess: true,
    data: {
      photos: photos.slice(0, photoFrom),
      thread: keptThread,
      ...(restoreDone ? { status: 'done' } : {}),
    },
  })
  const created = await payload.create({
    collection: 'eval-requests', overrideAccess: true,
    data: {
      category: 'other', source: 'bot', clientChat: chat, name: String(doc.name || 'клієнт'), phone: String(doc.phone || ''),
      status: 'new', comment: movedText, photos: movedPhotos, network: currentNet(),
    },
  })
  await send({ chat, text: `Створили окрему заявку <b>№${created.id}</b> для нової речі — оцінювач скоро відповість.`, replyMarkup: clientMenu() })

  const { recipientsFor, evalCard, mediaUrl, sendPhotos } = await import('@/lib/telegram.ts')
  const chats = await recipientsFor(payload, 'other')
  const onix = await onixClientInfo(payload, doc.phone)
  const cardDoc = { ...(created as Record<string, unknown>) }
  if (onix.fullName) cardDoc.name = onix.fullName
  for (const target of chats.keys()) {
    await send({ chat: target, bot: 'imperial', text: evalCard(cardDoc, { clientInBot: true, clientLine: onix.line }) }).catch(() => {})
  }
  await notifyRecipients(payload, chats, { title: 'Нова заявка на оцінку', body: movedText || `Окрема річ із заявки №${doc.id}` })
  if (movedPhotos.length) {
    const media = await payload.find({
      collection: 'media', where: { id: { in: movedPhotos } }, limit: movedPhotos.length, depth: 0, overrideAccess: true, pagination: false,
    })
    const urls = media.docs.map((m) => String((m as unknown as { filename?: string }).filename || '')).filter(Boolean).map(mediaUrl)
    for (const target of chats.keys()) await sendPhotos(target, urls, 'imperial').catch(() => {})
  }
}

async function showBookings(payload: Awaited<ReturnType<typeof getPayload>>, chat: string, phone: string) {
  const digits = normalizePhone(phone)
  const { docs: bookings } = await payload.find({
    collection: 'bookings', limit: 200, depth: 1, overrideAccess: true, sort: '-createdAt',
    where: netWhere(currentNet()),
  })
  const now = Date.now()
  const mine = bookings.filter((b) => {
    const bb = b as { phone?: string; expiresAt?: string }
    return normalizePhone(bb.phone) === digits && new Date(String(bb.expiresAt || 0)).getTime() > now
  })

  if (!mine.length) {
    await send({ chat, text: 'Активних бронь на цей номер не знайшли.', replyMarkup: clientMenu() })
    return
  }

  const lines = mine.slice(0, 5).map((b) => {
    const bb = b as { amount?: number; expiresAt?: string; branch?: unknown; branchLabel?: string }
    const br = bb.branch as { displayAddress?: string; address?: string } | null
    const addr = br?.displayAddress || br?.address || bb.branchLabel || ''
    const till = bb.expiresAt
      ? kyivWhen(new Date(bb.expiresAt))
      : ''
    return `• <b>${Number(bb.amount || 0).toLocaleString('uk-UA')} грн</b>${addr ? ` · ${esc(addr)}` : ''}`
      + `${till ? `\n  діє до ${till}` : ''}`
  })
  await send({ chat, text: `<b>Ваші активні брони:</b>\n\n${lines.join('\n\n')}`, replyMarkup: clientMenu() })
}

/** Найближче активне відділення за геолокацією клієнта, з маршрутом. */
async function nearestBranch(
  payload: Awaited<ReturnType<typeof getPayload>>,
  loc: { latitude: number; longitude: number },
  chat: string,
  net: Network,
) {
  type B = { id: string; address: string; displayAddress?: string; phone?: string; paused?: boolean
    pauseReason?: string; coords?: { lat?: number; lng?: number }
    schedule?: { roundClock?: boolean; openTime?: string; closeTime?: string } }
  // Відділення ТОП — з адмінки сайту ТОП, Імперіалу — з цієї бази
  const docs: B[] = net === 'top'
    ? await topBranches().catch(() => [])
    : (await payload.find({
      collection: 'branches', limit: 300, depth: 0, overrideAccess: true,
      where: { active: { equals: true } },
    })).docs as unknown as B[]
  const withCoords = docs.filter(
    (b) => typeof b.coords?.lat === 'number' && typeof b.coords?.lng === 'number',
  )

  if (!withCoords.length) {
    await send({ chat, text: 'Не вдалось підібрати відділення. Зателефонуйте нам, будь ласка.', replyMarkup: clientMenu() })
    return
  }

  let best = withCoords[0]
  let min = Infinity
  for (const b of withCoords) {
    const d = distanceKm({ lat: loc.latitude, lng: loc.longitude }, { lat: b.coords!.lat as number, lng: b.coords!.lng as number })
    if (d < min) { min = d; best = b }
  }

  const hours = best.schedule?.roundClock
    ? 'цілодобово'
    : `${best.schedule?.openTime || '09:00'}–${best.schedule?.closeTime || '20:00'}`
  const pausedNote = best.paused
    ? `\n⚠️ Тимчасово не працює${best.pauseReason ? `: ${esc(best.pauseReason)}` : ''}`
    : ''
  const route = `https://www.google.com/maps/dir/?api=1&destination=${best.coords!.lat},${best.coords!.lng}`

  await send({
    chat,
    text: `Найближче відділення (${min < 1 ? Math.round(min * 1000) + ' м' : min.toFixed(1) + ' км'}):\n`
      + `<b>${esc(best.displayAddress || best.address)}</b>\n`
      + `Графік: ${esc(hours)}${best.phone ? `\nТелефон: ${esc(best.phone)}` : ''}${pausedNote}\n\n`
      + `<a href="${esc(route)}">Маршрут →</a>`,
    replyMarkup: clientMenu(),
  })
}

/** Рядок «яка роль» — щоб співробітник одразу бачив, у якій якості прив'язався. */
function recipientRoleLine(person: { kind?: string; categories?: string[] }): string {
  if (person.kind === 'admin') return 'Роль: <b>адміністратор</b> — бачите копії всіх заявок і звернень.'
  if (person.kind === 'hotline') return 'Роль: <b>оператор гарячої лінії</b>.'
  const cats = person.categories || []
  const catsLabel = cats.length ? cats.map((c) => EVAL_CATEGORY_LABEL[c] || c).join(', ') : 'усі напрямки'
  return `Роль: <b>оцінювач</b> (${esc(catsLabel)}).`
}

/** Поділився номером: спершу перевіряємо, чи це співробітник, потім — намір клієнта. */
async function handleContact(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  phone: string,
  from: TgUser | undefined,
  net: Network,
) {
  const digits = normalizePhone(phone)
  const who = displayName(from, '')

  await logBotEvent(payload, chat, 'contact_shared')
  await saveKnownPhone(payload, chat, phone, who)

  // Бот ТОП робочі номери не звіряє: відділення й співробітники підключаються лише в боті Імперіалу
  if (net === 'top') {
    await finishClientContact(payload, chat, phone, digits, from)
    return
  }

  const branches = await payload.find({
    collection: 'branches', limit: 300, depth: 0, overrideAccess: true,
    where: { active: { equals: true } },
  })
  const branch = branches.docs.find(
    (b) => normalizePhone((b as { workPhone?: string }).workPhone) === digits,
  )

  if (branch) {
    await payload.update({
      collection: 'branches', id: branch.id, overrideAccess: true,
      data: { telegramChat: chat },
    })
    await send({
      chat,
      text: `Готово. Броні відділення <b>${esc(branch.address)}</b> надходитимуть сюди.`,
    })
    return
  }

  const recipients = await payload.find({
    collection: 'recipients', limit: 200, depth: 0, overrideAccess: true,
    where: { active: { equals: true } },
  })
  const person = recipients.docs.find(
    (r) => normalizePhone((r as { phone?: string }).phone) === digits,
  )

  if (person) {
    await payload.update({
      collection: 'recipients', id: person.id, overrideAccess: true,
      data: { chatId: chat, linked: new Date().toISOString(), tgName: who },
    })

    // Номер підтверджували заради входу на робочий стіл — одразу показуємо кнопку.
    const pendingLoginToken = await takePendingLogin(payload, chat)
    if (pendingLoginToken) {
      const { docs: pendingLogins } = await payload.find({
        collection: 'staff-logins', limit: 1, depth: 0, overrideAccess: true,
        where: { token: { equals: pendingLoginToken }, status: { equals: 'pending' } },
      })
      const login = pendingLogins[0] as PendingLogin | undefined
      if (login && !loginExpired(login.createdAt)) {
        await sendLoginConfirm(chat, pendingLoginToken, person as { title?: string }, login)
        return
      }
    }

    await send({
      chat,
      text: `Готово, <b>${esc((person as { title?: string }).title)}</b>. Заявки надходитимуть сюди.\n`
        + recipientRoleLine(person as { kind?: string; categories?: string[] }),
    })
    return
  }

  /*
   * Клієнт заповнив форму на сайті, а в бота зайшов не за посиланням зі
   * сторінки «Дякуємо» — знаходимо його свіжу заявку з сайту за номером,
   * щойно Telegram підтвердив, що номер саме його.
   */
  await finishClientContact(payload, chat, phone, digits, from)
}

/** Клієнт підтвердив номер: привʼязуємо його заявки з сайту й продовжуємо те, що він натискав. */
async function finishClientContact(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  phone: string,
  digits: string,
  from: TgUser | undefined,
) {
  await bindSiteRequestsByPhone(payload, chat, digits)

  const intent = await takePendingIntent(payload, chat)
  if (intent) {
    await startIntent(payload, chat, from, intent, phone)
    return
  }

  const status = await statusGreeting(payload, phone)
  await send({ chat, text: status ? `Дякуємо! ${status}\nОсь що я вмію:` : 'Дякуємо! Ось що я вмію:', replyMarkup: clientMenu() })
}

/**
 * Постійному клієнту — його статус з Оникса. Лише в боті: номер тут підтвердив
 * сам Telegram, тож чужого статусу ніхто не підгляне (на сайті — ні).
 */
async function statusGreeting(payload: Awaited<ReturnType<typeof getPayload>>, phone: string): Promise<string> {
  const c = await onixClientByPhone(payload, phone).catch(() => null)
  if (!c || !['diamond', 'ruby', 'emerald'].includes(c.tier)) return ''
  return `${tierEmoji(c.tier)} Ваш статус — <b>${tierLabel(c.tier)}</b>${c.discount ? `, знижка <b>${c.discount}%</b>` : ''}.`
}

async function helloKnown(payload: Awaited<ReturnType<typeof getPayload>>, phone: string): Promise<string> {
  const status = await statusGreeting(payload, phone)
  return status ? `Раді бачити знову! ${status}\nОберіть, будь ласка, що вас цікавить 👇` : HELLO_KNOWN
}

async function bindSiteRequestsByPhone(payload: Awaited<ReturnType<typeof getPayload>>, chat: string, digits: string) {
  if (!digits) return
  const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
  const { docs } = await payload.find({
    collection: 'eval-requests', limit: 50, depth: 0, overrideAccess: true, pagination: false, sort: '-createdAt',
    where: { and: [
      { source: { equals: 'site' } },
      netWhere(currentNet()),
      // номер з сайту часто записаний з пробілами й дужками — точний збіг нижче
      phoneCandidates(digits),
      { createdAt: { greater_than: since } },
      { or: [{ clientChat: { exists: false } }, { clientChat: { equals: '' } }] },
    ] },
  }).catch(() => ({ docs: [] as unknown[] }))
  for (const d of docs as { id: string | number; phone?: string }[]) {
    if (normalizePhone(d.phone) !== digits) continue
    await payload.update({ collection: 'eval-requests', id: d.id, overrideAccess: true, data: { clientChat: chat } }).catch(() => {})
  }
}

/**
 * Бота додали в групу — запамʼятовуємо її як спільну групу оцінок.
 *
 * Привʼязати може лише той, хто вже підтвердив себе робочим номером: інакше
 * будь-хто додав би бота у свою групу й отримував копії заявок.
 */
/**
 * Клієнт заблокував бота («kicked») або повернувся («member»). Нічого не
 * робимо, лише пишемо подію в службовий журнал: коли це сталось, у якому
 * зверненні, хто писав останнім, скільки минуло і що саме було останнім
 * повідомленням. З цього видно, після яких відповідей люди йдуть.
 */
async function noteClientBlock(
  payload: Awaited<ReturnType<typeof getPayload>>,
  ev: TgChatMember,
) {
  const status = ev.new_chat_member?.status || ''
  if (status !== 'kicked' && status !== 'member') return
  const chat = String(ev.chat.id)
  // співробітники теж у особистому чаті з ботом — їх у статистику клієнтів не беремо
  if (await isRecipientChat(payload, chat)) return
  if (status === 'member') {
    await logBotEvent(payload, chat, 'bot_unblocked')
    return
  }

  type Doc = { id: string | number; updatedAt?: string; thread?: { from?: string; text?: string; at?: string }[] }
  const find = (collection: 'eval-requests' | 'hotline-chats') => payload.find({
    collection, limit: 1, depth: 0, overrideAccess: true, pagination: false, sort: '-updatedAt',
    where: { and: [{ clientChat: { equals: chat } }, netWhere(currentNet())] },
  }).then((r) => r.docs[0] as unknown as Doc | undefined).catch(() => undefined)
  const [ev1, ho1] = await Promise.all([find('eval-requests'), find('hotline-chats')])
  const at = (d?: Doc) => (d?.updatedAt ? new Date(d.updatedAt).getTime() : -1)
  const kind = at(ev1) >= at(ho1) ? 'eval' : 'hotline'
  const doc = kind === 'eval' ? ev1 : ho1
  if (!doc) {
    await logBotEvent(payload, chat, 'bot_blocked', 'без звернень')
    return
  }
  const last = (doc.thread || []).slice(-1)[0]
  const mins = last?.at ? Math.max(0, Math.round((Date.now() - new Date(last.at).getTime()) / 60_000)) : null
  const who = !last ? 'без переписки' : last.from === 'клієнт' ? 'після свого повідомлення' : 'після відповіді команди'
  const detail = [
    `${kind}:${doc.id}`,
    who,
    mins != null ? `${mins} хв` : '',
    last?.text ? `«${String(last.text).replace(/\s+/g, ' ').slice(0, 140)}»` : '',
  ].filter(Boolean).join(' · ')
  await logBotEvent(payload, chat, 'bot_blocked', detail)
}

async function handleGroupMembership(
  payload: Awaited<ReturnType<typeof getPayload>>,
  ev: TgChatMember,
) {
  const status = ev.new_chat_member?.status || ''
  const chat = String(ev.chat.id)
  const isGroup = ev.chat.type === 'group' || ev.chat.type === 'supergroup'
  if (!isGroup) return

  const settings = await payload.findGlobal({ slug: 'settings', overrideAccess: true }) as Record<string, unknown>

  // Прибрали з групи — забуваємо її
  if (status === 'left' || status === 'kicked') {
    if (String(settings.reviewChat || '') === chat) {
      await payload.updateGlobal({
        slug: 'settings', overrideAccess: true,
        data: { reviewChat: '', reviewChatTitle: '' },
      })
    }
    return
  }

  if (status !== 'member' && status !== 'administrator') return

  const addedBy = String(ev.from?.id || '')
  const { docs } = await payload.find({
    collection: 'recipients', limit: 1, depth: 0, overrideAccess: true,
    where: { chatId: { equals: addedBy } },
  })
  if (!docs.length) {
    await send({
      chat,
      text: 'Щоб ця група отримувала оцінки, додати бота має співробітник, '
        + 'який уже підтвердив свій робочий номер у боті.',
    })
    return
  }

  await payload.updateGlobal({
    slug: 'settings', overrideAccess: true,
    data: { reviewChat: chat, reviewChatTitle: ev.chat.title || '' },
  })
  await send({
    chat,
    text: '<b>Групу підключено.</b>\nСюди приходитиме кожна оцінена заявка з сайту: '
      + 'річ, фото, сума й час оцінки. Телефон і імʼя клієнта не показуються. '
      + 'Відповіді в цій групі клієнту не йдуть.',
  })
}

/** Відповідь співробітника на картку заявки на оцінку пересилаємо клієнтові. */
/**
 * Reply на стару картку звернення, яке вже передали в інший відділ: відповідь
 * має піти туди, де розмова тепер, — інакше вона лягла б у закрите звернення
 * й знову відкрила б його. Підміняємо заголовок картки на актуальний і
 * підказуємо співробітнику, куди пішла відповідь.
 */
async function redirectTransferredReply(
  payload: Awaited<ReturnType<typeof getPayload>>,
  msg: TgMessage,
  chat: string,
) {
  const reply = msg.reply_to_message
  if (!reply?.text) return
  const hotlineId = hotlineIdFrom(reply.text)
  const evalId = hotlineId == null && /Заявка\s*№\d+/i.test(reply.text) ? requestIdFrom(reply.text) : null
  const kind = hotlineId != null ? 'hotline' : evalId != null ? 'eval' : null
  if (!kind) return
  const moved = await followTransfer(payload, kind, Number(hotlineId ?? evalId)).catch(() => null)
  if (!moved) return
  const label = moved.kind === 'eval' ? 'Заявка' : moved.dept === 'review' ? 'Відгук' : 'Гаряча лінія'
  reply.text = `${label} №${moved.id}`
  await send({ chat, text: `ℹ️ Звернення вже передано: ${DEPT_LABEL[moved.dept]} №${moved.id} — відповідь пішла туди.` }).catch(() => {})
}

async function relayAnswer(
  payload: Awaited<ReturnType<typeof getPayload>>,
  msg: TgMessage,
  chat: string,
) {
  const id = requestIdFrom(msg.reply_to_message?.text)
  if (!id) return

  const doc = await payload.findByID({
    collection: 'eval-requests', id, depth: 0, overrideAccess: true,
  }).catch(() => null)
  if (!doc) return

  const who = await staffNameFor(payload, chat, msg.from, 'оцінювач')
  // Мережа заявки: клієнту ТОП відповідь іде ботом ТОП, з його підписом і шаблонами
  const net = asNetwork((doc as { network?: string }).network)
  const rawText = textOf(msg)
  const resolved = await resolveTemplate(payload, rawText, net)
  if ('warn' in resolved) {
    await send({ chat, text: resolved.warn })
    return
  }
  const text = resolved.text
  const clientChat = String((doc as { clientChat?: string }).clientChat || '')
  const answeredBy = String((doc as { answeredBy?: string }).answeredBy || '')

  /*
   * Сума з відповіді — щоб не вписувати її ще раз руками в адмінці. Числа
   * самої заявки не рахуємо: модель годинника теж складається з цифр.
   * Коли сума вже була, виправлення ловимо лише з явною валютою («12000
   * грн») — інакше випадкове число в подальшій переписці тихо переписало б
   * правильну оцінку.
   */
  const already = Number((doc as { estimate?: number }).estimate || 0)
  const own = [doc.brand, doc.model, doc.year].filter(Boolean).join(' ')
  const sum = sumFromText(text, own, { requireCurrency: already > 0 })
  const changed = sum != null && sum !== already
  // Статус за змістом відповіді: сума — «Оцінено», відмова — «Відмова», решта — «В роботі».
  const newStatus = statusAfterStaffReply({
    templateTitle: resolved.title, hasAmount: Boolean(resolved.amount), sumDetected: sum != null,
  })
  const clientText = newStatus === 'done' ? `${text}\n\n${NEW_ITEM_HINT}` : text

  if (answeredBy && answeredBy !== who) {
    await send({ chat, text: `На цю заявку вже відповів ${esc(answeredBy)}. Ваше повідомлення теж надіслано.` })
  }

  let clientMsgId: number | undefined
  const replyKey = randomBytes(4).toString('hex')
  if (clientChat) {
    if (text) {
      const r = await send({ chat: clientChat, bot: net, text: `<b>${NETWORK[net].brand}</b>\n${esc(clientText)}`, replyMarkup: menuFor(net) })
      clientMsgId = r.message_id
    }
    const delKeyboard = clientMsgId
      ? { inline_keyboard: [[{ text: '🗑 Видалити', callback_data: `del:eval:${id}:${replyKey}` }]] }
      : undefined
    await send({ chat, text: '✓ Надіслано клієнту', replyMarkup: delKeyboard })
  } else {
    const phone = String((doc as { phone?: string }).phone || '')
    if (text) {
      try {
        const { sendSms } = await import('@/lib/sms.ts')
        await sendSms(phone, text, net)
        await send({ chat, text: `✓ Клієнт не в боті — надіслано SMS на ${esc(phone)}` })
      } catch (e) {
        payload.logger.error({ err: e, phone }, 'sms fallback failed')
        // Причина — короткий код від TurboSMS (наприклад REQUIRED_BALANCE), не секрет:
        // показуємо прямо тут, щоб не лізти за нею окремо в логи чи базу.
        const reason = (e as Error).message || 'невідома помилка'
        await send({
          chat,
          text: `Клієнт не підключений до бота, і SMS не надіслалось (${esc(reason)}). Зателефонуйте: ${esc(phone)}`,
        })
      }
    } else {
      await send({ chat, text: `Клієнт не підключений до бота. Телефон: ${esc(phone)}` })
    }
  }

  /*
   * Копія відповіді решті отримувачів заявки: адміну й оцінювачу напрямку.
   * Без цього кожен відповідає наосліп і не бачить, що заявку вже взяли —
   * звідси дублі й суперечливі відповіді клієнту.
   */
  const { recipientsFor } = await import('@/lib/telegram.ts')
  const others = await recipientsFor(payload, String((doc as { category?: string }).category || ''))
  const staffCopies: { chat: string; msgId: number }[] = []
  for (const target of others.keys()) {
    if (target === chat) continue
    try {
      const r = await send({
        chat: target,
        text: `${cardTag(net)}<b>Заявка №${id}</b> · ${esc(who)} відповів:\n${esc(text)}`,
      })
      staffCopies.push({ chat: target, msgId: r.message_id })
    } catch { /* копія не критична — головне, щоб дійшло клієнту */ }
  }

  const lastReply = clientMsgId ? { clientChat, clientMsgId, staffCopies, key: replyKey, bot: net } : null
  const thread = ((doc as { thread?: unknown[] }).thread || []) as unknown[]
  // Де ця відповідь у Telegram — щоб її можна було змінити чи видалити з робочого столу
  const tg = clientMsgId ? { chat: clientChat, msg: clientMsgId, via: 'telegram', copies: staffCopies, hint: clientText !== text, label: 'Заявка', bot: net } : null
  const authorId = await staffIdFor(payload, chat).catch(() => null)

  await payload.update({
    collection: 'eval-requests', id, overrideAccess: true,
    data: {
      status: newStatus,
      answeredBy: who,
      answeredAt: new Date().toISOString(),
      // Хто відповідає — той і бачив заявку, тож заразом знімаємо «непрочитане».
      lastViewedAt: new Date().toISOString(),
      lastReply,
      ...(changed ? { estimate: sum } : {}),
      thread: [...thread, { from: who, authorId, text, at: new Date().toISOString(), tg }],
    },
  })

  if (changed) {
    const label = already > 0 ? 'Виправив оцінку' : 'Записав оцінку'
    // Показуємо те, що фактично написано («2000-2500 грн»), а не звужене
    // до однієї цифри число — воно лишається лише службовим полем у базі.
    const shown = 'amount' in resolved && resolved.amount ? esc(resolved.amount) : `${sum.toLocaleString('uk-UA')} грн`
    await send({ chat, text: `${label}: <b>${shown}</b>` })
  }
}

/** Відповідь оператора на картку гарячої лінії пересилаємо клієнтові. */
async function relayHotlineAnswer(
  payload: Awaited<ReturnType<typeof getPayload>>,
  msg: TgMessage,
  chat: string,
) {
  const id = hotlineIdFrom(msg.reply_to_message?.text)
  if (!id) return

  const doc = await payload.findByID({
    collection: 'hotline-chats', id, depth: 0, overrideAccess: true,
  }).catch(() => null)
  if (!doc) return

  const who = await staffNameFor(payload, chat, msg.from, 'оператор')
  const net = asNetwork((doc as { network?: string }).network)
  const rawText = textOf(msg)
  const resolved = await resolveTemplate(payload, rawText, net)
  if ('warn' in resolved) {
    await send({ chat, text: resolved.warn })
    return
  }
  const text = resolved.text
  const photo = pickPhoto(msg)
  const clientChat = String((doc as { clientChat?: string }).clientChat || '')
  const answeredBy = String((doc as { answeredBy?: string }).answeredBy || '')
  const kind = String((doc as { kind?: string }).kind || 'hotline')
  const label = hotlineLabel(kind)

  if (answeredBy && answeredBy !== who) {
    await send({ chat, text: `На це звернення вже відповів ${esc(answeredBy)}. Ваше повідомлення теж надіслано.` })
  }

  let clientMsgId: number | undefined
  const replyKey = randomBytes(4).toString('hex')
  if (clientChat) {
    const { sendPhoto, downloadTelegramFile, sendPhotoFile } = await import('@/lib/telegram.ts')
    if (text) {
      const r = await send({ chat: clientChat, bot: net, text: `<b>${NETWORK[net].brand}</b>\n${esc(text)}`, replyMarkup: menuFor(net) })
      clientMsgId = r.message_id
    }
    if (photo && net === 'imperial') await sendPhoto(clientChat, photo.fileId).catch(() => {})
    if (photo && net !== 'imperial') {
      // file_id бота Імперіалу боту ТОП не годиться — передаємо саме фото
      const file = await downloadTelegramFile(photo.fileId, 'imperial').catch(() => null)
      if (file) await sendPhotoFile(clientChat, file.data, file.name, net).catch(() => {})
    }
    const delKeyboard = clientMsgId
      ? { inline_keyboard: [[{ text: '🗑 Видалити', callback_data: `del:hotline:${id}:${replyKey}` }]] }
      : undefined
    await send({ chat, text: '✓ Надіслано клієнту', replyMarkup: delKeyboard })
  } else {
    await send({
      chat,
      text: `Клієнт не підключений до бота. Телефон: ${esc((doc as { phone?: string }).phone)}`,
    })
  }

  const others = await hotlineRecipientsFor(payload)
  const staffCopies: { chat: string; msgId: number }[] = []
  for (const target of others.keys()) {
    if (target === chat) continue
    try {
      const r = await send({
        chat: target,
        text: `${cardTag(net)}<b>${esc(label)} №${id}</b> · ${esc(who)} відповів:\n${esc(text || '[фото]')}`,
      })
      staffCopies.push({ chat: target, msgId: r.message_id })
    } catch { /* копія не критична — головне, щоб дійшло клієнту */ }
  }

  const lastReply = clientMsgId ? { clientChat, clientMsgId, staffCopies, key: replyKey, bot: net } : null
  const thread = ((doc as { thread?: unknown[] }).thread || []) as unknown[]
  // Лише текст (фото змінити не можна); копії колегам — з тим самим підписом
  const tg = clientMsgId && text
    ? { chat: clientChat, msg: clientMsgId, via: 'telegram', copies: staffCopies, hint: false, label, bot: net }
    : !clientChat ? { via: 'none', error: 'клієнта немає в боті' } : null
  const authorId = await staffIdFor(payload, chat).catch(() => null)
  await payload.update({
    collection: 'hotline-chats', id, overrideAccess: true,
    data: {
      status: 'work',
      answeredBy: who,
      answeredAt: new Date().toISOString(),
      lastViewedAt: new Date().toISOString(),
      lastReply,
      thread: [...thread, { from: who, authorId, text: text || '[фото]', at: new Date().toISOString(), tg }],
    },
  })
}

/**
 * Фото клієнта співробітнику. У боті Імперіалу — за file_id, як і було;
 * file_id з бота ТОП боту Імперіалу не годиться, тож тоді — збережений файл за посиланням.
 */
async function staffPhoto(target: string, fileId: string, mediaFile: string) {
  const { mediaUrl, sendPhoto, sendPhotos } = await import('@/lib/telegram.ts')
  if (currentNet() === 'imperial') {
    await sendPhoto(target, fileId, undefined, 'imperial').catch(() => {})
  } else if (mediaFile) {
    await sendPhotos(target, [mediaUrl(mediaFile)], 'imperial').catch(() => {})
  }
}

/**
 * Звичайне повідомлення клієнта (без Reply): розбираємось, куди воно —
 * у відкрите звернення на гарячу лінію, у чернетку оцінки з бота, у вже
 * привʼязану заявку із сайту, чи це взагалі щось нове без вибраного пункту.
 */
async function dispatchClientMessage(
  payload: Awaited<ReturnType<typeof getPayload>>,
  msg: TgMessage,
  chat: string,
) {
  /*
   * Той самий клієнт міг за час тестів лишити відкритими одразу кілька
   * «гілок» — чернетку оцінки з бота, звернення на гарячу лінію, заявку
   * з сайту. Раніше кожен варіант перевірявся окремо й безумовно (перший-
   * знайдений вигравав), тому давно покинута чернетка назавжди «забирала
   * собі» повідомлення клієнта, навіть коли реальна розмова точилась зовсім
   * в іншій заявці. Тепер порівнюємо всі відкриті варіанти за часом
   * останньої активності — хто оновлювався останнім (відповідь оцінювача,
   * будь-яка зміна), той і виграє.
   */
  /*
   * Поточна заявка на оцінку — одна: найсвіжіша за 3 дні, хоч і вже оцінена
   * (вчорашнє «а можна дорожче?» — та сама розмова). Чернетка з бота, якій
   * ще не відповідали, збирає опис і фото; решта — продовження переписки.
   */
  const [hotlineRes, current] = await Promise.all([
    payload.find({
      collection: 'hotline-chats', limit: 1, depth: 0, overrideAccess: true,
      sort: '-updatedAt', where: { clientChat: { equals: chat }, status: { not_equals: 'done' }, ...netWhere(currentNet()) },
    }),
    currentEvalFor(payload, chat, currentNet()),
  ])

  type Candidate = { updatedAt?: string } & Record<string, unknown>
  const at = (d?: Candidate) => (d?.updatedAt ? new Date(d.updatedAt).getTime() : -1)
  const candidates: { doc: Candidate; run: () => Promise<void> }[] = []
  if (hotlineRes.docs[0]) {
    candidates.push({ doc: hotlineRes.docs[0], run: () => appendHotline(payload, hotlineRes.docs[0] as HotlineDoc, msg) })
  }
  if (current) {
    const collectingDraft = current.source === 'bot' && current.status === 'new' && !(current.thread || []).length
    candidates.push({
      doc: current as unknown as Candidate,
      run: () => (collectingDraft
        ? appendOtsinka(payload, current as EvalDraft, msg)
        : noteClientMessage(payload, msg, current as EvalDraft)),
    })
  }

  if (candidates.length) {
    candidates.sort((a, b) => at(b.doc) - at(a.doc))
    await candidates[0].run()
    return
  }

  await send({
    chat,
    text: 'Будь ласка, оберіть один із пунктів нижче — так я зможу допомогти швидше 👇',
    replyMarkup: clientMenu(),
  })
}

/**
 * Неробочий час: одне коротке «відповімо в робочий час» на клієнта за ніч.
 * Заявка при цьому йде команді як завжди — це лише відповідь клієнту.
 */
async function offHoursReply(
  payload: Awaited<ReturnType<typeof getPayload>>,
  chat: string,
  off: OffHours | null,
  thread?: { from?: string; at?: string }[] | null,
) {
  if (!off || !chat) return
  if (!(await shouldSendOffHours(payload, chat, off, thread))) return
  await logBotEvent(payload, chat, 'offhours_notice')
  await send({ chat, text: off.text, replyMarkup: clientMenu() }).catch(() => {})
}

type HotlineDoc = { id: string | number; clientChat?: string; name?: string; phone?: string
  status?: string; kind?: string; thread?: { from: string; text: string; at: string; photo?: number | null }[]
  transfers?: unknown[] }

/** Клієнт знову натиснув кнопку посеред розмови — продовжуємо ту саму. */
const CONTINUE_HINT = 'Ми на зв’язку 🙂 Напишіть, будь ласка, ваше питання — оператор бачить усе попереднє листування.'

const UNSUPPORTED_HINT = 'Вибачте, голосові, відео, стікери й файли я поки не можу передати 🙏\nНапишіть, будь ласка, текстом або надішліть фото — і ми одразу відповімо.'

const FIRST_ACK: Record<string, string> = {
  hotline: 'Дякуємо за звернення! Передаю оператору — він ознайомиться і незабаром напише вам особисто.',
  review: 'Дякуємо! Ваше повідомлення передано і обов’язково буде розглянуте.',
}

/** Додає повідомлення клієнта у відкрите звернення (гаряча лінія або відгук). */
async function appendHotline(
  payload: Awaited<ReturnType<typeof getPayload>>,
  doc: HotlineDoc,
  msg: TgMessage,
) {
  const text = textOf(msg)
  const photo = pickPhoto(msg)
  const entryText = photo ? (text ? `${text} [фото]` : '[фото]') : text
  // Перше саме від клієнта: у порожню чернетку хтось із команди міг написати першим
  const isFirst = !(doc.thread || []).some((t) => t.from === 'клієнт')
  const kind = doc.kind || 'hotline'
  const label = hotlineLabel(kind)

  // Фото зберігаємо в медіатеку, як в оцінці: інакше воно лишалось лише в
  // Telegram і губилось би, коли звернення передають в оцінку.
  let mediaId: number | null = null
  let mediaFile = ''
  if (photo) {
    const { downloadTelegramFile } = await import('@/lib/telegram.ts')
    const file = await downloadTelegramFile(photo.fileId).catch(() => null)
    if (file) {
      const created = await payload.create({
        collection: 'media', overrideAccess: true,
        data: { alt: `${label} №${doc.id}: фото від клієнта` },
        file: { data: file.data, name: file.name, mimetype: photo.mimeType, size: file.data.length },
      }).catch(() => null)
      if (created) {
        mediaId = Number(created.id)
        mediaFile = String((created as { filename?: string }).filename || '')
      }
    }
  }

  const thread = [...(doc.thread || []), { from: 'клієнт', text: entryText, at: new Date().toISOString(), ...(mediaId ? { photo: mediaId } : {}) }]
  await payload.update({ collection: 'hotline-chats', id: doc.id, overrideAccess: true, data: { thread } })

  const { hotlineCard } = await import('@/lib/telegram.ts')
  const chats = await hotlineRecipientsFor(payload)
  // Клієнт є в Ониксі — у картці ПІБ звідти замість ніка з Telegram
  const onix = isFirst ? await onixClientInfo(payload, doc.phone) : { fullName: '', line: '' }

  const net = currentNet()
  for (const target of chats.keys()) {
    const text2 = isFirst
      ? hotlineCard({ id: doc.id, name: onix.fullName || doc.name, phone: doc.phone, network: net }, text, label, onix.line)
      : `${cardTag(net)}<b>${esc(label)} №${doc.id}</b> · клієнт додав:\n${esc(entryText)}`
    await send({ chat: target, bot: 'imperial', text: text2 }).catch(() => {})
    if (photo) await staffPhoto(target, photo.fileId, mediaFile)
  }
  if (isFirst) {
    await notifyRecipients(payload, chats, { title: `Нове звернення: ${label}`, body: entryText || doc.name || '' })
    // «Довів до кінця» — коли клієнт справді написав, а не просто натиснув кнопку
    if (!(doc.transfers || []).length) await logBotEvent(payload, String(doc.clientChat), 'form_completed', kind)
  }

  // Гаряча лінія в неробочий час: замість «оператор незабаром напише» — чесне
  // «відповімо в робочий час», один раз за ніч. Відгуки лишаються як були.
  const off = kind === 'review' ? null : await offHoursNow(payload)

  // Передане звернення: клієнту вже написали, куди передали, — не повторюємо
  if (!off && (doc.status || 'new') === 'new' && !(doc.transfers || []).length) {
    await send({
      chat: String(doc.clientChat),
      text: FIRST_ACK[kind] || FIRST_ACK.hotline,
      replyMarkup: clientMenu(),
    })
  }
  await offHoursReply(payload, String(doc.clientChat || ''), off, thread)
}

type EvalDraft = { id: string | number; clientChat?: string; category?: string; brand?: string
  model?: string; year?: string; comment?: string; photos?: (string | number)[]; name?: string
  phone?: string; status?: string; estimate?: number | null; source?: string
  thread?: { from: string; text: string; at: string; photo?: number | null }[] }

/** Додає текст і/або фото до чернетки заявки на оцінку, створеної з бота. */
async function appendOtsinka(
  payload: Awaited<ReturnType<typeof getPayload>>,
  doc: EvalDraft,
  msg: TgMessage,
) {
  const text = textOf(msg)
  const photo = pickPhoto(msg)
  const isFirst = !doc.comment && !(doc.photos || []).length

  let mediaId: string | number | null = null
  if (photo) {
    const { downloadTelegramFile } = await import('@/lib/telegram.ts')
    const file = await downloadTelegramFile(photo.fileId)
    if (file) {
      const created = await payload.create({
        collection: 'media', overrideAccess: true,
        data: { alt: `Заявка з бота: фото ${(doc.photos || []).length + 1}` },
        file: { data: file.data, name: file.name, mimetype: photo.mimeType, size: file.data.length },
      }).catch(() => null)
      if (created) mediaId = created.id
    }
  }

  const comment = [doc.comment, text].filter(Boolean).join('\n')
  const photos = [...(doc.photos || []), ...(mediaId != null ? [mediaId] : [])]

  await payload.update({
    collection: 'eval-requests', id: doc.id, overrideAccess: true,
    data: { comment, photos },
  })
  // Кнопка «Оцінка речі» створює порожню чернетку — заявкою вона стає лише тут,
  // у момент першого реального опису чи фото.
  const off = await offHoursNow(payload)
  if (isFirst && doc.clientChat) {
    await logBotEvent(payload, doc.clientChat, 'form_completed', 'otsinka')
    await send({
      chat: String(doc.clientChat),
      // уночі «скоро відповість» — неправда: про час відповіді скаже автовідповідь нижче
      text: off
        ? `Дякуємо! Створили заявку <b>№${doc.id}</b>. Можете надіслати ще фото чи деталі — додамо до неї.`
        : `Дякуємо! Створили заявку <b>№${doc.id}</b> — оцінювач скоро відповість. Можете надіслати ще фото чи деталі — додамо до неї.`,
      replyMarkup: clientMenu(),
    }).catch(() => {})
  }
  await offHoursReply(payload, String(doc.clientChat || ''), off, doc.thread)

  const { recipientsFor, evalCard, mediaUrl, sendPhotos } = await import('@/lib/telegram.ts')
  const chats = await recipientsFor(payload, 'other')
  const onix = isFirst ? await onixClientInfo(payload, doc.phone) : { fullName: '', line: '' }

  const net = currentNet()
  for (const target of chats.keys()) {
    const cardText = isFirst
      ? evalCard({ ...doc, comment, photos, name: onix.fullName || doc.name, network: net }, { clientInBot: true, clientLine: onix.line })
      : `${cardTag(net)}<b>Заявка №${doc.id}</b> · клієнт додав:\n${esc(text || '[фото]')}`
    await send({ chat: target, bot: 'imperial', text: cardText }).catch(() => {})
  }
  if (isFirst) {
    await notifyRecipients(payload, chats, { title: 'Нова заявка на оцінку', body: comment || 'Заявка з бота' })
  }

  if (mediaId != null) {
    const media = await payload.findByID({ collection: 'media', id: mediaId, depth: 0, overrideAccess: true }).catch(() => null)
    const filename = (media as { filename?: string } | null)?.filename
    if (filename) {
      const url = mediaUrl(filename)
      for (const target of chats.keys()) {
        await sendPhotos(target, [url], 'imperial').catch(() => {})
      }
    }
  }
}

/**
 * Повідомлення клієнта у вже привʼязаній заявці — звичайне продовження переписки.
 * Фото тепер зберігаються в заявку (раніше лише пересилались у Telegram, а в
 * робочому столі стояло «[фото]»). Після оцінки: «дякую» лишає заявку закритою,
 * будь-що інше знову відкриває; нові фото — питаємо, чи це не інша річ.
 */
async function noteClientMessage(
  payload: Awaited<ReturnType<typeof getPayload>>,
  msg: TgMessage,
  doc: EvalDraft,
) {
  const text = textOf(msg)
  const photo = pickPhoto(msg)
  const entryText = photo ? (text ? `${text} [фото]` : '[фото]') : text
  const prevPhotos = (doc.photos || []) as (string | number)[]
  const prevThread = doc.thread || []

  let mediaId: number | null = null
  let mediaFile = ''
  if (photo) {
    const { downloadTelegramFile } = await import('@/lib/telegram.ts')
    const file = await downloadTelegramFile(photo.fileId).catch(() => null)
    if (file) {
      const created = await payload.create({
        collection: 'media', overrideAccess: true,
        data: { alt: `Заявка №${doc.id}: фото від клієнта` },
        file: { data: file.data, name: file.name, mimetype: photo.mimeType, size: file.data.length },
      }).catch(() => null)
      if (created) {
        mediaId = Number(created.id)
        mediaFile = String((created as { filename?: string }).filename || '')
      }
    }
  }

  const status = String(doc.status || 'new')
  const closed = status === 'done' || status === 'reject'
  const newEntry = { from: 'клієнт', text: entryText, at: new Date().toISOString(), ...(mediaId ? { photo: mediaId } : {}) }
  // «Дякую» / «ні, спасибі» лишає заявку закритою; питання, торг, фото — знову відкривають
  const reopen = closed && !clientClosedConversation([...prevThread, newEntry])

  await payload.update({
    collection: 'eval-requests', id: doc.id, overrideAccess: true,
    data: {
      thread: [...prevThread, newEntry],
      ...(mediaId ? { photos: [...prevPhotos, mediaId] } : {}),
      ...(reopen ? { status: 'work' } : {}),
    },
  })

  const { recipientsFor } = await import('@/lib/telegram.ts')
  const chats = await recipientsFor(payload, String(doc.category || ''))
  for (const target of chats.keys()) {
    await send({
      chat: target,
      bot: 'imperial',
      text: `${cardTag(currentNet())}<b>Заявка №${doc.id}</b> · клієнт відповів:\n${esc(entryText)}`,
    }).catch(() => {})
    if (photo) await staffPhoto(target, photo.fileId, mediaFile)
  }

  // Неробочий час — раз за ніч кажемо, коли відповімо. На «дякую» в закритій
  // заявці не відповідаємо: розмову клієнт завершив сам.
  if (!(closed && !reopen)) {
    await offHoursReply(payload, String(doc.clientChat || ''), await offHoursNow(payload), prevThread)
  }

  /*
   * Нові фото до вже оціненої заявки — найчастіша ознака іншої речі. Питаємо
   * один раз на «пачку» (альбом приходить кількома повідомленнями поспіль).
   */
  if (photo && status === 'done' && Number(doc.estimate || 0) > 0 && doc.clientChat) {
    const since = new Date(Date.now() - 3 * 60 * 1000).toISOString()
    const recent = await payload.find({
      collection: 'bot-events', limit: 1, depth: 0, overrideAccess: true, pagination: false,
      where: { and: [{ chatId: { equals: String(doc.clientChat) } }, { eventType: { equals: 'item_question' } }, { createdAt: { greater_than: since } }] },
    }).catch(() => null)
    if (!recent?.docs.length) {
      await logBotEvent(payload, String(doc.clientChat), 'item_question', String(doc.id))
      await send({
        chat: String(doc.clientChat),
        text: `Це ще про <b>${esc(itemLabel(doc as EvalDoc))}</b> (заявка №${doc.id}) чи нова річ?`,
        replyMarkup: { inline_keyboard: [[
          { text: 'Та сама річ', callback_data: `evps:${doc.id}` },
          { text: 'Інша річ', callback_data: `evpn:${doc.id}:${prevPhotos.length}:${prevThread.length}` },
        ]] },
      }).catch(() => {})
    }
  }
}
