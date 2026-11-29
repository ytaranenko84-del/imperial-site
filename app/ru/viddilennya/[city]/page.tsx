import type { Metadata } from 'next'
import { CityContent, cityMetadata } from '@/app/(frontend)/viddilennya/[city]/page.tsx'
import { getCitySlugs } from '@/lib/data.ts'
import '@/components/Branches.css'
import '@/components/GoldPrice.css'

export const revalidate = 600

export async function generateStaticParams() {
  return (await getCitySlugs()).map((city) => ({ city }))
}

export default async function CityPage({ params }: { params: Promise<{ city: string }> }) {
  const { city } = await params
  return await CityContent({ slug: city, locale: 'ru' })
}

export async function generateMetadata({ params }: { params: Promise<{ city: string }> }): Promise<Metadata> {
  const { city } = await params
  return cityMetadata(city, 'ru')
}
