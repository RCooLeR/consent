// English source messages and the built-in Ukrainian administration catalog.
const ukrainian: Record<string, string> = {
  "Enable consent controls": "Увімкнути керування згодою",
  "Remember choices until changed or the policy is replaced":
    "Зберігати вибір до його зміни або заміни політики",
  Retention: "Зберігання",
  "Keep evidence while this policy is active. Check local renewal requirements first.":
    "Зберігайте підтвердження під час дії політики. Спершу перевірте місцеві вимоги до поновлення згоди.",
  "Choice lifetime (days)": "Строк дії вибору (днів)",
  "Receipt retention (days)": "Зберігання записів згоди (днів)",
  "Notice language": "Мова повідомлення",
  "Notice title": "Заголовок повідомлення",
  "Notice text": "Текст повідомлення",
  "Privacy policy URL": "Адреса політики конфіденційності",
  "Add language": "Додати мову",
  "Language tag": "Код мови",
  "Remove language": "Видалити мову",
  Services: "Сервіси",
  "Add service": "Додати сервіс",
  "Remove service": "Видалити сервіс",
  "Service ID": "Ідентифікатор сервісу",
  "Service name": "Назва сервісу",
  Purpose: "Мета",
  Provider: "Постачальник",
  Category: "Категорія",
  Integration: "Інтеграція",
  "Destination URL": "Адреса призначення",
  "Provider policy URL": "Політика постачальника",
  Necessary: "Необхідні",
  Preferences: "Налаштування",
  Analytics: "Аналітика",
  Marketing: "Маркетинг",
  "Embedded content": "Вбудований вміст",
  Script: "Скрипт",
  "Application integration": "Інтеграція застосунку",
  "Browser storage": "Сховище браузера",
  "Add storage item": "Додати елемент сховища",
  "Remove storage item": "Видалити елемент сховища",
  "Storage name": "Назва елемента сховища",
  "Storage type": "Тип сховища",
  "Cookie domain": "Домен cookie",
  "Cookie path": "Шлях cookie",
  "No optional services have been declared.": "Необов’язкові сервіси ще не оголошено.",
  "Services managed by this application": "Сервіси, якими керує застосунок",
  "Complete every service and notice before saving. Use unique service IDs and valid HTTPS URLs or local policy paths.":
    "Заповніть усі сервіси та повідомлення перед збереженням. Використовуйте унікальні ідентифікатори й коректні HTTPS-адреси або локальні шляхи політик.",
  "Adding a declaration does not load a service. Connect it through the site's consent integration.":
    "Оголошення не завантажує сервіс. Підключіть його через інтеграцію згоди на сайті.",
  "Changing purposes, services or notice text requires visitors to choose again.":
    "Після зміни цілей, сервісів або тексту повідомлення відвідувачі мають зробити вибір знову.",
  "Deleting a declaration does not remove scripts already installed in your site. Remove or disable its integration too.":
    "Видалення оголошення не прибирає вже встановлені скрипти. Також видаліть або вимкніть відповідну інтеграцію.",
  Preview: "Попередній перегляд",
  "Preview uses temporary choices and never activates services.":
    "Попередній перегляд використовує тимчасовий вибір і не запускає сервіси.",
  "Preview unavailable until the settings are valid.":
    "Попередній перегляд стане доступним після виправлення налаштувань.",
  "Regional settings": "Регіональні налаштування",
  "Location is a hint and does not determine which laws apply.":
    "Місцезнаходження є орієнтиром і не визначає застосовне законодавство.",
  "Your host provides the location. If unavailable, the strict global profile applies.":
    "Місцезнаходження надає сайт. Якщо воно недоступне, застосовується суворий глобальний профіль.",
  "Region profile": "Регіональний профіль",
  "Additional applicable profile": "Додатковий застосовний профіль",
  "Regional language": "Мова регіонального повідомлення",
  "Regional notices supplement the main notice.":
    "Регіональні повідомлення доповнюють основне повідомлення.",
  "Add regional notice": "Додати регіональне повідомлення",
  "Remove regional notice": "Видалити регіональне повідомлення",
  "Regional notice title": "Заголовок регіонального повідомлення",
  "Regional notice text": "Текст регіонального повідомлення",
  "Regional privacy policy URL": "Адреса регіональної політики конфіденційності",
  "Privacy rights request URL": "Адреса запиту щодо прав на конфіденційність",
  "Privacy rights appeal URL": "Адреса оскарження запиту",
  "Data uses": "Використання даних",
  "Unknown data uses are blocked when privacy restrictions apply.":
    "Невідоме використання даних блокується, коли діють обмеження конфіденційності.",
  "Data uses reviewed": "Використання даних перевірено",
  "Sale of personal information": "Продаж персональних даних",
  Sharing: "Передача даних",
  "Targeted advertising": "Таргетована реклама",
  "Sensitive data": "Чутливі дані",
  "Preview profile": "Профіль попереднього перегляду",
  "Preview country code": "Код країни для перегляду",
  "Preview Global Privacy Control": "Імітувати Global Privacy Control",
  "Measurement ID": "Ідентифікатор вимірювання",
  "Tag ID": "Ідентифікатор тегу",
  "YouTube video": "Відео YouTube",
  "Vendor tags": "Теги постачальників",
  "Loading mode": "Режим завантаження",
  "Load vendor tags only after permission": "Завантажувати теги лише після дозволу",
  "Load Google and Microsoft tags with denied signals before a choice":
    "Завантажувати теги Google і Microsoft із сигналами відмови ще до вибору",
  "GA4 delivery beside Tag Manager": "Підключення GA4 поряд із Tag Manager",
  "Not applicable": "Не застосовується",
  "The site loads GA4 itself": "GA4 завантажує сам сайт",
  "The Tag Manager container loads GA4": "GA4 завантажує контейнер Tag Manager",
  "Wait for consent update (milliseconds)": "Очікування оновлення згоди (мілісекунди)",
  "Redact ad click data while advertising is denied":
    "Приховувати дані рекламних переходів, доки рекламу заборонено",
  "Pass ad click information through links": "Передавати дані рекламних переходів у посиланнях",
  "Regional default": "Регіональне значення за замовчуванням",
  "Region codes": "Коди регіонів",
  "Add regional default": "Додати регіональне значення",
  "Remove regional default": "Видалити регіональне значення",
  "Denied signals can still send data to vendors before permission. Review every destination.":
    "Навіть із сигналом відмови дані можуть надсилатися постачальникам до отримання дозволу. Перевірте всіх одержувачів.",
  "Remove ignored regional grants": "Видалити регіональні дозволи, які більше не застосовуються",
  "Block services in this profile": "Заблокувати сервіси для цього профілю",
  "Localized service description": "Переклад опису сервісу",
  "Requires separate authorization": "Потребує окремого дозволу",
  "Services stay off until reviewed. Sensitive uses and uses requiring separate authorization stay off after category consent.":
    "Сервіси вимкнено до перевірки. Згода на категорію не дозволяє обробку чутливих даних або використання, яке потребує окремого дозволу.",
  "These rights links apply to the selected profile and language. Global links provide the fallback.":
    "Посилання діють для вибраного профілю та мови. За відсутності посилання використовується глобальне.",
};

/** Hosts may supply their own catalog; built-in text falls back to English. */
export function settingsTranslator(locale: string, translate?: (text: string) => string) {
  return (text: string): string =>
    translate?.(text) ?? (locale.startsWith("uk") ? ukrainian[text] : undefined) ?? text;
}
