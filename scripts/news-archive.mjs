/**
 * Перевести публікацію в архив (стрічка над шапкою й картка на головній повертаються до попередньої акції).
 *   node --experimental-strip-types scripts/news-archive.mjs <slug>
 * Запускає cron на сервері в день завершення акції.
 */
process.env.NODE_ENV = 'production' // не 'development': інакше Payload звіряє й пушить схему бази
const { getPayload } = await import('payload')
const config = (await import('../payload.config.ts')).default
const payload = await getPayload({ config })
const slug = process.argv[2]
if (!slug) { console.error('потрібна адреса (slug)'); process.exit(1) }
const { docs } = await payload.find({ collection: 'news', where: { slug: { equals: slug } }, limit: 1, depth: 0, overrideAccess: true })
if (!docs[0]) { console.error('не знайдено', slug); process.exit(1) }
await payload.update({ collection: 'news', id: docs[0].id, overrideAccess: true, data: { archived: true, pinnedOnHome: false } })
console.log('archived', slug, docs[0].id)
process.exit(0)
