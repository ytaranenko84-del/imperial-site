import type { Metadata } from 'next'
import './(frontend)/globals.css'
import NotFoundView from '@/components/NotFoundView'
import { inter } from '@/lib/fonts.ts'

/**
 * Адреси, які не збігаються з жодним маршрутом (/pay/, /reviews/, /щось-ще).
 * У сайту кілька кореневих layout'ів — (frontend), ru, (payload) — тому
 * спільний 404 живе тут, окремим повним документом (experimental.globalNotFound
 * у next.config.ts). Мова — українська, з посиланням на російську версію.
 */
export const metadata: Metadata = { title: 'Сторінку не знайдено — ломбард «Імперіал»', robots: { index: false } }

export default async function GlobalNotFound() {
  return (
    <html lang="uk" className={inter.variable}>
      <body>
        <NotFoundView locale="uk" />
      </body>
    </html>
  )
}
