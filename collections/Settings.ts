import type { FieldAccess, GlobalConfig } from 'payload'

/** ID і назви робочих Telegram-груп — не для публічного /api/globals/settings. */
const staffOnly: FieldAccess = ({ req }) => Boolean(req.user)

/** Посилання на мережі приймаємо тільки http(s): решта схем на сторінці небезпечна. */
const link = (value: string | null | undefined) =>
  !value || /^https?:\/\//i.test(value.trim())
    ? true
    : 'Посилання має починатися з https://'

/**
 * Значення підставляється прямо у вбудований <script> без екранування
 * (components/Analytics.tsx) — суворий формат тут не косметика, а захист
 * від записаного XSS: будь-хто, хто зможе записати в це поле, інакше
 * виконав би довільний JS на кожній сторінці сайту.
 */
const GA_ID = /^G-[A-Z0-9]{4,20}$/
const gaId = (value: string | null | undefined) =>
  !value || value.trim().split(/[\s,;]+/).every((v) => GA_ID.test(v))
    ? true
    : 'Формат: G-XXXXXXXXXX (з analytics.google.com); кілька — через кому'

const CLARITY_ID = /^[a-z0-9]{6,20}$/i
const clarityId = (value: string | null | undefined) =>
  !value || CLARITY_ID.test(value.trim())
    ? true
    : 'Короткий код з clarity.microsoft.com (літери й цифри)'

/** Те, що існує в одному екземплярі: ставки, контакти, гарантія, графік чату. */
export const Settings: GlobalConfig = {
  slug: 'settings',
  label: 'Загальні налаштування',
  admin: { group: 'Система' },
  access: { read: () => true },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Ставки й умови',
          fields: [
            { name: 'dailyRate', type: 'number', label: 'Ставка на день, %', defaultValue: 0.4, required: true },
            { name: 'maxAnnualRate', type: 'number', label: 'Максимальна річна ставка, %', defaultValue: 146,
              admin: { description: 'Не використовується: сайт рахує річну ставку сам — найвищий денний тариф × 365. Лишається запасним значенням, якщо тарифів немає.' } },
            { name: 'minTermDays', type: 'number', label: 'Мінімальний строк, днів', defaultValue: 5 },
            { name: 'maxTermDays', type: 'number', label: 'Максимальний строк, днів', defaultValue: 30,
              admin: { description: 'Після цього строку клієнт приходить сплатити відсотки й перезакласти річ' } },
            { name: 'valuationShare', type: 'number', label: 'Оцінка, % від ринкової', defaultValue: 80 },
            { name: 'bonusWeightLimit', type: 'number', label: 'Надбавка статусу діє до, г', defaultValue: 20,
              admin: { description: 'Понад цю вагу виріб оцінюється за звичайним прайсом, без надбавки статусу. '
                + 'Порожнє поле або 0 — обмеження немає. Знижка на відсотки діє завжди.' } },
            { name: 'bonusWeightPurity', type: 'number', label: '…для проби', defaultValue: 585,
              admin: { description: 'Проба, для якої задано межу. Для інших проб межа перераховується '
                + 'за вмістом золота: 20 г 585-ї = 11,7 г 999-ї = 31,2 г 375-ї.' } },
            { name: 'processingMinutes', type: 'number', label: 'Оформлення, хвилин', defaultValue: 6 },
            { name: 'calcTerms', type: 'text', label: 'Строки в калькуляторі', defaultValue: '5,7,10,14,21,30',
              admin: { description: 'Через кому — кнопки вибору строку в днях' } },
            { name: 'disclaimer', type: 'textarea', label: 'Застереження під розрахунком', localized: true },
          ],
        },
        {
          label: 'Гарантія оцінки',
          fields: [
            { name: 'guaranteeOn', type: 'checkbox', label: 'Показувати гарантію', defaultValue: true,
              admin: { description: 'Рішення власника мережі: онлайн-оцінка — гарантований мінімум, '
                + 'у відділенні можуть дати більше залежно від стану виробу' } },
            { name: 'guaranteeText', type: 'textarea', label: 'Текст гарантії', localized: true,
              defaultValue: 'У відділенні ви отримаєте суму не меншу за онлайн-оцінку — це гарантований '
                + 'мінімум. Остаточна сума може бути вищою: усе залежить від стану виробу.' },
          ],
        },
        {
          label: 'Контакти',
          fields: [
            { name: 'hotline', type: 'text', label: 'Гаряча лінія', defaultValue: '0 800 30 85 00' },
            { name: 'email', type: 'email', label: 'Пошта', defaultValue: 'support@imperial24.com.ua' },
            { name: 'telegram', type: 'text', label: 'Telegram-бот', validate: link },
            { name: 'viber', type: 'text', label: 'Viber', validate: link },
            { name: 'instagram', type: 'text', label: 'Instagram', validate: link },
            { name: 'facebook', type: 'text', label: 'Facebook', validate: link },
            { name: 'botUsername', type: 'text', label: 'Ім’я бота', defaultValue: 'imperialzajavka_bot',
              admin: { description: 'Без @. Потрібне для посилання «Отримати відповідь у Telegram»' } },
            { name: 'telegramChatDefault', access: { read: staffOnly }, type: 'text', label: 'Загальний Telegram-чат',
              admin: { description: 'Сюди йдуть заявки, якщо у відділення чат не заданий. '
                + 'Токен бота зберігається в налаштуваннях хостингу, не тут' } },
            { name: 'reviewChat', access: { read: staffOnly }, type: 'text', label: 'Спільна група оцінок',
              admin: { readOnly: true, description: 'Заповнюється сама, коли бота додають у групу. '
                + 'Туди йде копія кожної оціненої заявки — без телефона й імені клієнта' } },
            { name: 'reviewChatTitle', access: { read: staffOnly }, type: 'text', label: 'Назва групи', admin: { readOnly: true } },
            { name: 'license', type: 'text', label: 'Ліцензія НБУ', localized: true },
            { name: 'legalEntity', type: 'text', label: 'Юридична особа, ЄДРПОУ', localized: true },
          ],
        },
        {
          label: 'Чат',
          fields: [
            { name: 'chatFrom', type: 'text', label: 'Онлайн з', defaultValue: '09:00',
              admin: { description: 'Робочий час за Києвом, щодня. Поза ним бот раз за ніч відповідає клієнту текстом нижче' } },
            { name: 'chatTo', type: 'text', label: 'Онлайн до', defaultValue: '20:00' },
            { name: 'chatOffline', type: 'textarea', label: 'Відповідь поза графіком', localized: true,
              defaultValue: 'Ми зараз офлайн. Залиште контакт — відповімо зранку.',
              admin: { description: 'Автовідповідь у боті по оцінці й гарячій лінії. {from} і {to} замінюються на години вище. Без {from} у тексті бот бере стандартний текст.' } },
          ],
        },
        {
          label: 'Аналітика',
          fields: [
            { name: 'gaMeasurementId', type: 'text', label: 'GA4 Measurement ID', validate: gaId,
              admin: { description: 'З analytics.google.com → Адміністрування → Потоки даних → '
                + 'ваш потік. Вигляд: G-XXXXXXXXXX (кілька ресурсів — через кому). Поки поле порожнє, лічильник на сайт не '
                + 'вантажиться взагалі' } },
            { name: 'clarityId', type: 'text', label: 'Microsoft Clarity Project ID', validate: clarityId,
              admin: { description: 'З clarity.microsoft.com → Settings → Setup → код проєкту. '
                + 'Безкоштовний запис реальних сесій відвідувачів. Поки поле порожнє, нічого не '
                + 'вантажиться' } },
          ],
        },
      ],
    },
  ],
}
