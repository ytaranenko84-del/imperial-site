/**
 * Розсилка клієнтам у боті мережі: картинка + підпис + кнопки-посилання.
 *
 *   node --experimental-strip-types scripts/broadcast.mjs \
 *     --network imperial|top --photo /шлях/картинка.jpg --caption /шлях/текст.txt \
 *     --button "Умови акції|https://imperial24.com.ua/ny" [--button "…|…"] \
 *     [--test <chatId>] [--send] [--report <chatId>]
 *
 * Без --send нічого не надсилає клієнтам: лише рахує, скільки отримають.
 * --test <chatId> — надіслати одне повідомлення в указаний чат (перевірити вигляд).
 * --send — розіслати всім клієнтам мережі, крім тих, хто зараз заблокував бота.
 * Хто заблокував під час розсилки — записується подією bot_blocked, як і з вебхука.
 * Запускати в контейнері сайту (там токени ботів і DATABASE_URL).
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

process.env.NODE_ENV = 'production' // не 'development': інакше Payload звіряє й пушить схему бази
const { getPayload } = await import('payload')
const config = (await import('../payload.config.ts')).default
const { botTokenFor } = await import('../lib/network.ts')

const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const all = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []))
const network = opt('--network')
const photo = opt('--photo')
const caption = opt('--caption') ? readFileSync(opt('--caption'), 'utf8').trim() : ''
// Кнопки — в один ряд (як на макеті); більше двох — по дві в ряд
const btns = all('--button').map((b) => { const [text, url] = b.split('|'); return { text, url } })
const buttons = []
for (let i = 0; i < btns.length; i += 2) buttons.push(btns.slice(i, i + 2))
const test = opt('--test')
const doSend = args.includes('--send')
const report = opt('--report') // чат, куди надіслати підсумок (власнику) — ботом Імперіалу

if (!['imperial', 'top'].includes(network) || !photo || !caption) {
  console.error('потрібні --network imperial|top, --photo і --caption'); process.exit(1)
}
if (caption.length > 1024) { console.error(`підпис задовгий: ${caption.length} > 1024`); process.exit(1) }
const token = botTokenFor(network)
if (!token) { console.error('немає токена бота'); process.exit(1) }
const API = `${process.env.TELEGRAM_API_ORIGIN || 'https://api.telegram.org'}/bot${token}`

const payload = await getPayload({ config })

// Отримувачі: усі клієнти мережі, чия остання подія блокування — не «заблокував»
const clients = await payload.find({ collection: 'telegram-clients', where: { network: { equals: network } }, limit: 0, pagination: false, depth: 0, overrideAccess: true })
const events = await payload.find({ collection: 'bot-events', where: { eventType: { in: ['bot_blocked', 'bot_unblocked'] }, network: { equals: network } }, sort: 'createdAt', limit: 0, pagination: false, depth: 0, overrideAccess: true })
const lastState = new Map()
for (const e of events.docs) lastState.set(String(e.chatId), e.eventType)
const chats = [...new Set(clients.docs.map((c) => String(c.chatId)))].filter((id) => /^\d+$/.test(id) && lastState.get(id) !== 'bot_blocked')
console.log(`мережа ${network}: клієнтів у боті ${clients.docs.length}, зараз заблокували ${[...lastState.values()].filter((v) => v === 'bot_blocked').length}, отримають ${chats.length}`)

const markup = buttons.length ? { inline_keyboard: buttons } : undefined
let fileId = null
async function sendTo(chat) {
  const form = new FormData()
  form.set('chat_id', chat)
  form.set('caption', caption)
  form.set('parse_mode', 'HTML')
  if (markup) form.set('reply_markup', JSON.stringify(markup))
  if (fileId) form.set('photo', fileId)
  else form.set('photo', new Blob([readFileSync(photo)]), basename(photo))
  const r = await fetch(`${API}/sendPhoto`, { method: 'POST', body: form })
  const j = await r.json().catch(() => ({}))
  if (j.ok && !fileId) fileId = j.result.photo.at(-1).file_id
  return { status: r.status, j }
}

if (test) {
  const { status, j } = await sendTo(test)
  console.log('тест:', status, j.ok ? 'надіслано' : j.description)
  process.exit(j.ok ? 0 : 1)
}
if (!doSend) { console.log('Нічого не надіслано (без --send).'); process.exit(0) }

let ok = 0, blocked = 0, failed = 0
for (const chat of chats) {
  let res = await sendTo(chat)
  if (res.status === 429) { await new Promise((r) => setTimeout(r, ((res.j.parameters?.retry_after) || 5) * 1000)); res = await sendTo(chat) }
  if (res.j.ok) ok++
  else if (res.status === 403) {
    blocked++
    await payload.create({ collection: 'bot-events', overrideAccess: true, data: { chatId: chat, eventType: 'bot_blocked', payload: 'розсилка', network } }).catch(() => {})
  } else { failed++; console.log('помилка', chat, res.j.description) }
  await new Promise((r) => setTimeout(r, 60)) // до ~16 повідомлень на секунду — нижче ліміту Telegram
}
console.log(`готово: надіслано ${ok}, заблокували бота ${blocked}, інші помилки ${failed}`)
if (report) {
  const t = botTokenFor('imperial')
  const name = network === 'top' ? 'ТОП' : 'Імперіал'
  await fetch(`${process.env.TELEGRAM_API_ORIGIN || 'https://api.telegram.org'}/bot${t}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: report, text: `📣 Розсилка в боті ${name} завершена: надіслано ${ok}, заблокували бота ${blocked}, інші помилки ${failed}.` }),
  }).catch(() => {})
}
process.exit(0)
