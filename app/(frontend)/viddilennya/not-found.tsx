import type { Metadata } from 'next'
import NotFoundView from '@/components/NotFoundView'

export const metadata: Metadata = { title: 'Сторінку не знайдено — ломбард «Імперіал»', robots: { index: false } }

export default async function NotFound() {
  return <NotFoundView locale="uk" />
}
