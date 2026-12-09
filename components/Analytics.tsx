'use client'

import Script from 'next/script'
import { useEffect } from 'react'

import { trackContactClick } from '@/lib/analytics.ts'

/**
 * GA4 — вантажиться лише коли в налаштуваннях заповнено Measurement ID.
 * Порожнє поле — на сайті взагалі немає жодного зовнішнього скрипта, як
 * і з Telegram/Viber: той самий принцип «немає значення — немає коду».
 *
 * Домени AI-рушіїв позначаються окремою подією одразу при заході, а не
 * лише вгадуються з правил GA4 за замовчуванням: свій підпис читається
 * однаково, незалежно від того, як Google того тижня класифікує джерело.
 */

const AI_REFERRERS: Record<string, string> = {
  'chatgpt.com': 'chatgpt',
  'chat.openai.com': 'chatgpt',
  'perplexity.ai': 'perplexity',
  'claude.ai': 'claude',
  'gemini.google.com': 'gemini',
  'copilot.microsoft.com': 'copilot',
  'you.com': 'you',
}

function detectAiReferrer(): string | null {
  try {
    const ref = document.referrer
    if (!ref) return null
    const host = new URL(ref).hostname.replace(/^www\./, '')
    return AI_REFERRERS[host] || null
  } catch {
    return null
  }
}

/**
 * Друга перевірка формату — навмисне дублювання валідатора з Settings.ts.
 * Значення йде прямо у вбудований <script> без екранування нижче: якщо в
 * базі колись опиниться щось, записане в обхід адмінки (прямий запис у
 * базу, старий рядок до появи валідатора), сторінка не виконає його як код.
 */
const GA_ID = /^G-[A-Z0-9]{4,20}$/

/**
 * У полі може бути кілька ID через кому чи пробіл — тоді кожна подія йде в
 * усі ресурси разом. Так новий ресурс набирає історію, поки старий ще живий.
 */
export function parseGaIds(raw: string): string[] {
  return raw.split(/[\s,;]+/).map((s) => s.trim()).filter((s) => GA_ID.test(s)).slice(0, 3)
}

export default function Analytics({ measurementId }: { measurementId: string }) {
  useEffect(() => {
    const source = detectAiReferrer()
    if (source) window.gtag?.('event', 'ai_referral', { ai_source: source })

    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]')
      if (a) trackContactClick(a.getAttribute('href') || '', a)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  const ids = parseGaIds(measurementId)
  if (!ids.length) return null

  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${ids[0]}`} strategy="afterInteractive" />
      <Script id="ga4-init" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = gtag;
          gtag('js', new Date());
          ${ids.map((id) => `gtag('config', '${id}');`).join('\n          ')}`}
      </Script>
    </>
  )
}
