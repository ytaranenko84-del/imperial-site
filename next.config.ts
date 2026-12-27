import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Спільна сторінка «не знайдено» для адрес поза всіма маршрутами:
  // у сайту кілька кореневих layout'ів, див. app/global-not-found.tsx
  experimental: { globalNotFound: true },
  /*
   * Мітка поточної збірки: Netlify підставляє SHA коміту під час білда.
   * Робочий стіл звіряє це значення (вшите в код при збірці) з тим, що
   * повертає сервер — вкладка, відкрита до нового деплою, лишається зі
   * старим BUILD_ID і показує кнопку "Оновити".
   */
  env: {
    BUILD_ID: process.env.COMMIT_REF || String(Date.now()),
  },

  // Медіа з адмінки (обкладинки новин тощо) на бойовому лежать у Supabase
  // Storage через S3-сумісний ендпоінт — без цього next/image відмовляється
  // оптимізувати «чужий» домен і кидає помилку замість картинки.
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '*.storage.supabase.co', pathname: '/**' },
    ],
  },

  /*
   * Заголовки безпеки. Задаються тут, а не в netlify.toml: правила хостингу
   * діють на статику, а сторінки віддає Next — на бойовому їх не було видно.
   *
   * X-Frame-Options: без нього адмінку можна показати в невидимому вікні
   * поверх чужої сторінки й ловити натискання.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), payment=(), geolocation=(self)' },
        ],
      },
    ]
  },

  // Редиректи зі старих адрес — розділ «Карта редиректів» у routes.md
  async redirects() {
    return [
      // Новорічна акція: окрема коротка адреса на кожен канал — у GA видно, звідки прийшли (utm),
      // а в журналі Caddy — точна кількість переходів. /ny — SMS (70 символів), /nyb — бот, /nyi — Instagram, /nyk — бот особистого кабінету, /nyf — Facebook.
      // Шапка профілю Instagram (/ig) і Facebook (/fb) → головна з міткою (постійне посилання, не акційне).
      { source: '/ig', destination: '/?utm_source=instagram&utm_medium=bio&utm_campaign=profile', permanent: false },
      { source: '/fb', destination: '/?utm_source=facebook&utm_medium=bio&utm_campaign=profile', permanent: false },
      { source: '/nyf', destination: '/novyny/novorichni-podarunky?utm_source=facebook&utm_medium=social&utm_campaign=ny2026', permanent: false },
      { source: '/ny', destination: '/novyny/novorichni-podarunky?utm_source=sms&utm_medium=sms&utm_campaign=ny2026', permanent: false },
      { source: '/nyb', destination: '/novyny/novorichni-podarunky?utm_source=telegram&utm_medium=bot&utm_campaign=ny2026', permanent: false },
      { source: '/nyi', destination: '/novyny/novorichni-podarunky?utm_source=instagram&utm_medium=social&utm_campaign=ny2026', permanent: false },
      // Акція «0% для нових клієнтів» (Дніпро, Павлоград)
      { source: '/0i', destination: '/novyny/nul-novomyklienty?utm_source=instagram&utm_medium=social&utm_campaign=zero2026', permanent: false },
      { source: '/0f', destination: '/novyny/nul-novomyklienty?utm_source=facebook&utm_medium=social&utm_campaign=zero2026', permanent: false },
      { source: '/0b', destination: '/novyny/nul-novomyklienty?utm_source=telegram&utm_medium=bot&utm_campaign=zero2026', permanent: false },
      { source: '/0s', destination: '/novyny/nul-novomyklienty?utm_source=sms&utm_medium=sms&utm_campaign=zero2026', permanent: false },
      { source: '/0k', destination: '/novyny/nul-novomyklienty?utm_source=kabinet&utm_medium=bot&utm_campaign=zero2026', permanent: false },
      { source: '/ru/ny', destination: '/ru/novyny/novorichni-podarunky?utm_source=sms&utm_medium=sms&utm_campaign=ny2026', permanent: false },
      { source: '/ru/nyb', destination: '/ru/novyny/novorichni-podarunky?utm_source=telegram&utm_medium=bot&utm_campaign=ny2026', permanent: false },
      { source: '/nyk', destination: '/novyny/novorichni-podarunky?utm_source=kabinet&utm_medium=bot&utm_campaign=ny2026', permanent: false },
      { source: '/ru/nyk', destination: '/ru/novyny/novorichni-podarunky?utm_source=kabinet&utm_medium=bot&utm_campaign=ny2026', permanent: false },
      // Кожен матеріал зі старого сайту веде на свою нову адресу. Загальне
      // правило нижче ловить решту — переліки й те, чого вже немає.
      // Спершу конкретні адреси, і лише потім загальне правило /ua/* — інакше
      // воно зрізає /ua раніше, і український матеріал не знаходить свою пару:
      // /ua/news-shares/qr-kod ставало /news-shares/qr-kod, чого не існує.
      { source: '/news-shares/diskontnaya_programma_dlya_postoyannykh_klientov', destination: '/novyny/dyskontna-prohrama', permanent: true },
      { source: '/ua/news-shares/diskontna_motivatsiyna_programa_dlya_postiynikh_kli-ntiv', destination: '/novyny/dyskontna-prohrama', permanent: true },
      { source: '/news-shares/news4', destination: '/novyny/vysoka-otsinka', permanent: true },
      { source: '/ua/news-shares/visoka_otsinka_dlya_nashikh_kli-ntiv', destination: '/novyny/vysoka-otsinka', permanent: true },
      { source: '/news-shares/qr-kod_dlya_otzyvov_i_predlozheniy', destination: '/novyny/qr-kod-vidhuky', permanent: true },
      { source: '/ua/news-shares/qr-kod', destination: '/novyny/qr-kod-vidhuky', permanent: true },
      { source: '/news-shares/lichnyy_kabinet', destination: '/novyny/kabinet-u-telehram', permanent: true },
      { source: '/ua/news-shares/osobystyy_kabinet', destination: '/novyny/kabinet-u-telehram', permanent: true },
      { source: '/news-shares/apple-leto', destination: '/novyny/apple-lito-2020', permanent: true },
      { source: '/news-shares/obsluzhivanie_klientov_vo_vremya_karantina', destination: '/novyny/robota-pid-chas-karantynu', permanent: true },
      { source: '/ua/news-shares/novorichna_lotereya', destination: '/novyny/novorichna-lotereya-2024', permanent: true },
      { source: '/ua/news-shares/svyatkovyy_rozigrash_podarunkiv', destination: '/novyny/svyatkovyi-rozihrash', permanent: true },
      // Гола /ua потрапляла під узагальнене правило з порожнім хвостом і
      // віддавала перенаправлення в порожнє місце — 12,3 % переглядів старого
      // сайту крутились у нікуди. Окреме правило мусить стояти перед ним.
      // Сторінки 2–3 старого переліку відділень — це Дніпро (за Search Console
      // їх знаходили за «ломбард днепр»: 121 клік за 2.09–6.10, ~2 місце).
      // Ведемо на сторінку міста, а не на загальну «Відділення». Мають стояти
      // перед узагальненими правилами для /ua і /contacts.
      { source: '/ua/contacts', has: [{ type: 'query', key: 'PAGEN_1', value: '(2|3)' }], destination: '/viddilennya/dnipro', permanent: true },
      { source: '/ua', destination: '/', permanent: true },
      { source: '/ua/:path*', destination: '/:path*', permanent: true },
      { source: '/news-shares/:path*', destination: '/novyny', permanent: true },
      // На старому сайті /contacts був переліком адрес відділень — ведемо туди ж
      // Старий /contacts (без /ua) був російською — тому на /ru-версію міста.
      { source: '/contacts', has: [{ type: 'query', key: 'PAGEN_1', value: '(2|3)' }], destination: '/ru/viddilennya/dnipro', permanent: true },
      { source: '/contacts', destination: '/viddilennya', permanent: true },
      // Золото й срібло — на сторінку ціни за грам (там і калькулятор);
      // /zastava/zoloto ніколи не існувало. До 19.11.2026 вело на /calc.
      { source: '/loans/yuvelirnye-izdeliya/:path*', destination: '/tsina-zolota', permanent: true },
      // /redemption/contacts на старому сайті — той самий перелік відділень, що й
      // /contacts (з пагінацією ?PAGEN_1). За Search Console — 216 кліків за 3 місяці,
      // а віддавав 404. Сам /redemption (викуп авто) лишається без правила, див. нижче.
      // Сторінки переліку на /redemption/contacts: 2-га — Кам'янське («ломбард каменское»),
      // 3-тя — Дніпро. Перша змішана (Кременчук, Полтава, Горішні Плавні) — лишається на загальну.
      { source: '/redemption/contacts', has: [{ type: 'query', key: 'PAGEN_1', value: '2' }], destination: '/ru/viddilennya/kamianske', permanent: true },
      { source: '/redemption/contacts', has: [{ type: 'query', key: 'PAGEN_1', value: '3' }], destination: '/ru/viddilennya/dnipro', permanent: true },
      { source: '/redemption/contacts', destination: '/viddilennya', permanent: true },
      // Старий лендинг калькулятора золота — за Search Console, 88 кліків і
      // 3784 покази за 3 місяці, реальний трафік, без правила йшов би в 404.
      // З 18.11.2026 веде на окрему сторінку з ціною за грам — там і калькулятор.
      { source: '/imperial-landing/calculator_zoloto/:path*', destination: '/tsina-zolota', permanent: true },
      { source: '/loans/tsifrovaya-tekhnika/:path*', destination: '/zastava/tekhnika', permanent: true },
      { source: '/loans/bytovaya-tekhnika/:path*', destination: '/zastava/pobutova-tekhnika', permanent: true },
      { source: '/loans/instrumenty-i-oborudovanie/:path*', destination: '/zastava/instrument', permanent: true },
      { source: '/loans/tovary-dlya-otdykha-i-sporta/:path*', destination: '/zastava/sport', permanent: true },
      { source: '/about', destination: '/pro-nas', permanent: true },
      /*
       * /bonus не отримує окремої сторінки: точні відсотки знижок, кешбеку й
       * надбавок за статусами вже відкрито показані в калькуляторі при кожному
       * розрахунку — на головній і на /calc. Окрема сторінка нічого додатково
       * не приховала б і не розкрила б: цих цифр і так не сховати, calculator
       * саме так і задумано — усі статуси видно одразу.
       */
      { source: '/bonus', destination: '/calc', permanent: true },
      { source: '/loans', destination: '/zastava', permanent: true },
      /*
       * Тут навмисно немає правил для /reviews, /vacancy і /redemption (крім /redemption/contacts вище).
       * Сторінок, на які вони вели, не існує, а постійне перенаправлення на 404
       * пошуковик читає як видалення сторінки й знімає її з позицій разом із
       * накопиченою вагою. Чесна 404 відновлюється легше.
       * Правила повертаються разом зі сторінками — черга в tz-pereizd-404.md.
       */
      { source: '/thanks.php', destination: '/dyakuyemo', permanent: true },
      { source: '/index.php', destination: '/', permanent: true },
      // Правил під адреси зі скісною рискою тут немає: Next прибирає її сам,
      // до того як дивиться на правила, тож такі правила не спрацьовували б.
      // Старий лінк іде у два переходи, і це нормально.
    ]
  },

  /*
   * Лендинг Полтави — окрема статична сторінка з рекламних кампаній (Meta,
   * Google), лежить у public/poltava/. Next віддає public-файли лише за повним
   * іменем, тож /poltava (куди Next переводить /poltava/) веде на index.html.
   */
  async rewrites() {
    return [{ source: '/poltava', destination: '/poltava/index.html' }]
  },
}

export default withPayload(nextConfig)
