import type { Metadata } from 'next'
import NotFoundView from '@/components/NotFoundView'

export const metadata: Metadata = { title: 'Страница не найдена — ломбард «Империал»', robots: { index: false } }

export default async function NotFound() {
  return <NotFoundView locale="ru" />
}
