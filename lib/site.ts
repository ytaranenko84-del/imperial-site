/** Адреса сайту. Поки він живе на службовому домені, після переїзду міняється одним рядком. */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SERVER_URL || 'https://imperial-lombard-ua.netlify.app'
  return raw.replace(/\/$/, '')
}

/**
 * Чи це бойовий сайт. Лічильники (Google Analytics, Clarity) вмикаються лише
 * на ньому: тестова копія new.imperial24.com.ua бере налаштування з копії
 * бойової бази разом з ID лічильників і до 29.11.2026 писала свої візити й
 * тестові заявки в бойову статистику.
 */
export function isProductionSite(): boolean {
  try {
    return new URL(siteUrl()).hostname === 'imperial24.com.ua'
  } catch {
    return false
  }
}
