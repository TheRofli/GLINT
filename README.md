<p align="center">
  <img src="assets/glint-banner.svg" alt="GLINT v1.0.0 — Нативная AI-панель Material Design 3 для Яндекс Браузера" width="100%" />
</p>

<p align="center">
  <a href="#установка"><img src="assets/icons/nav-download.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Установка</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="#возможности"><img src="assets/icons/nav-sparkles.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Возможности</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="#провайдеры-и-голос"><img src="assets/icons/nav-layers.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Провайдеры</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="#безопасность"><img src="assets/icons/nav-shield.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Безопасность</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="CHANGELOG.md"><img src="assets/icons/nav-list.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>История версий</b></a>
</p>

<br>

**GLINT** — нативная боковая AI-панель в стиле **Material Design 3 Expressive** для Яндекс Браузера на Windows.
Работает на любом сайте и в поиске Google / Яндекса, объединяет **ChatGPT, Claude, Gemini и GigaChat** в одном окне,
поддерживает **мульти-вкладки**, **голосовой ввод RU/EN** и **живой поиск цен с карточками и фото**.
Локальные ключи шифруются через **Windows DPAPI** — без CDN, без телеметрии и без сторонних JS-зависимостей.

| Версия | Платформа | Интерфейс | Лицензия |
| --- | --- | --- | --- |
| `v1.0.0` | Яндекс Браузер · Windows 10/11 (x64) | `chrome.sidePanel` / `Оверлей` / `Окно` | [MIT](LICENSE) |

## Провайдеры и голос

| Сервис | Подключение | Возможности |
| --- | --- | --- |
| **ChatGPT** | OAuth 2.0 + PKCE ([Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)) | Подписка без API-ключа, стриминг, `effort`, `thinking`, фото и файлы |
| **Claude** | API-ключ Anthropic (`sk-ant-...`) | Живой `/v1/models`, `/v1/messages`, `effort`, `thinking`, PDF и фото |
| **Gemini** | API-ключ Google AI Studio (`AIza...`) | Живой `/v1beta/models`, SSE, `thinkingLevel`/`Budget`, фото, PDF и аудио |
| **GigaChat** | Authorization Key или `client_id:client_secret` | Выбор `scope` (`PERS` / `B2B` / `CORP`), авто-OAuth, обход НУЦ Минцифры |
| **Groq Whisper** | API-ключ Groq (`gsk_...`, бесплатный тариф) | `whisper-large-v3-turbo`, автоязык **RU/EN** независимо от раскладки, без окон ОС |
| **Диктовка Windows** | Встроена в ОС (`Win+H`) | Мгновенный ввод без ключей (язык определяется текущей раскладкой ПК) |

## Возможности

- **Нативная боковая панель как встроенный ассистент** — режим **`Боковая`** (`chrome.sidePanel`) сжимает веб-страницу справа без перезагрузок при переключении вкладок. В настройках также доступны **`Оверлей`** и отдельное **`Окно`**.
- **Мульти-вкладки в одном контексте** — прикрепляй текущую страницу и до 5 дополнительных вкладок через меню **`+ → Прикрепить другую вкладку`**. Полоса контекста автоматически делится на равные блоки (2, 3, 4+ колонки), а модель получает объединённый контекст всех выбранных страниц.
- **Живой поиск цен «Найти дешевле» (RU и AU)** — кнопка **`+ → Найти дешевле`** считывает JSON-LD товара и `og:image`, ищет предложения по точному артикулу (`cena7.ru` для РФ, `staticice.com.au` для Австралии), подбирает **равноценные альтернативы того же класса** и рендерит кликабельные карточки с проверенными фото и процентом экономии.
- **Единый вход из поиска Google / Яндекса** — кнопка **GLINT** в поисковой выдаче и `Alt+G` направляют запрос прямо в уже открытую боковую панель, не создавая дублирующих окон.
- **Файлы и скриншоты в один клик** — загрузка изображений, PDF, `.xlsx`, `.docx`, CSV/TXT/кода через диалог, `Ctrl+V` или drag-and-drop, плюс **«Скриншот вкладки»** с превью в модальном окне.
- **Material Design 3 Expressive** — встроенные вариативные шрифты `Google Sans Flex` и `Roboto Flex`, чистый волнистый индикатор загрузки без лишних подписей, кастомные скроллбары без стрелок, быстрое управление видимостью моделей (`Топ-3`, `Показать все`, `Только активная`) и сохранение истории чатов.

## Установка

Понадобятся **Яндекс Браузер**, **Windows 10/11 (x64)** с компилятором C# из .NET Framework 4 и **Python 3.11+**.

### 1. Клонируй репозиторий

```powershell
git clone https://github.com/TheRofli/ChatGPT_Search_Extension.git
Set-Location ChatGPT_Search_Extension
```

### 2. Загрузи расширение

1. Открой `browser://extensions/` и включи **Режим разработчика**.
2. Нажми **Загрузить распакованное расширение** и выбери корень репозитория (папку с `manifest.json`).
3. Скопируй **ID расширения** с карточки **GLINT** и закрепи иконку на панели браузера.

### 3. Подключи локальный модуль Windows

```powershell
$venv = Join-Path $env:LOCALAPPDATA 'SearchGPTPanel\venv'
python.exe -m venv $venv
$env:PATH = (Join-Path $venv 'Scripts') + ';' + $env:PATH
python.exe -m pip install -r native/requirements.txt
$extensionId = Read-Host 'ID расширения'
.\native\register.ps1 -ExtensionId $extensionId
```

> При обновлении уже установленного расширения достаточно нажать **`↻`** на карточке **GLINT** в `browser://extensions/` — переустанавливать модуль не нужно.

## Горячие клавиши

| Действие | Результат |
| --- | --- |
| `Alt+G` или иконка **GLINT** | Открыть или свернуть панель на любом сайте |
| `←` Назад | Вернуться из настроек или истории в чат |
| `Esc` | Закрыть превью / поповер / настройки → остановить генерацию → свернуть |
| `Enter` / `Shift+Enter` | Отправить сообщение / перенос строки |
| `↑` в пустом поле | Подставить последний вопрос |
| Перетащить левый край | Изменить ширину панели (сохраняется в режимах `Оверлей` и `Окно`) |

## Структура репозитория

```text
.
├── manifest.json                 # Манифест MV3 (GLINT v1.0.0)
├── LICENSE                       # Лицензия MIT
├── CHANGELOG.md                  # История релизов
├── src/
│   ├── background/
│   │   └── worker.js             # Service worker: sidePanel, вкладки, скриншоты, роутинг поиска
│   ├── content/
│   │   └── search.js             # Контент-скрипт Google/Яндекс и JSON-LD экстрактор товара
│   └── ui/
│       ├── panel.html            # Разметка боковой панели
│       ├── panel.css             # Тема Material Design 3 Expressive и карточки товаров
│       ├── panel.js              # Логика чата, мульти-вкладок, настроек, голоса и карточек
│       ├── markdown.js           # XSS-безопасный DOM-рендерер Markdown со стримингом
│       └── ui.js                 # Векторные иконки и фирменный знак GLINT
├── assets/
│   ├── glint-banner.svg          # Баннер репозитория
│   ├── fonts/                    # Локальные вариативные шрифты (WOFF2)
│   └── icons/                    # Иконки расширения и навигации
├── native/
│   ├── bridge.py                 # Нативный хост: DPAPI, API провайдеров, голос, поиск цен
│   ├── Host.cs                   # Лёгкая обёртка stdio для Chrome Native Messaging
│   ├── register.ps1              # Сборка PanelHost.exe и регистрация в HKCU
│   └── requirements.txt          # Минимальные Python-зависимости
└── tests/
    ├── test_bridge.py            # Юнит-тесты Python-хоста (27 проверок)
    └── test_markdown.mjs         # Юнит-тесты Markdown-рендерера
```

## Безопасность

- **Шифрование секретов:** все API-ключи и OAuth-токены (включая Groq Whisper) хранятся исключительно в **Windows DPAPI** (`%LOCALAPPDATA%\SearchGPTPanel\account.bin`).
- **Строгий CSP панели:** `default-src 'self'; script-src 'self'; img-src 'self' data:; object-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'`. Расширение не делает прямых сетевых запросов из UI.
- **Проверенные миниатюры:** фото товаров в карточках скачиваются нативным хостом по HTTPS с проверкой magic bytes (`JPEG`, `PNG`, `WebP`, `GIF`, `AVIF`) и лимитом размера `180 КБ` и передаются как `data:` URI.
- **Чистый DOM:** ноль `innerHTML`, ноль внешних CDN, ноль сторонних JS-библиотек, проверка `zip`-бомб при чтении `.xlsx`/`.docx`.
- **Права `<all_urls>` + `tabs` + `scripting`:** необходимы для постоянной работы боковой панели между вкладками, чтения контекста выбранных страниц и съёмки скриншота активной вкладки.

## Проверка (для разработчиков)

```powershell
python -m py_compile native/bridge.py tests/test_bridge.py
python -m unittest discover -s tests -v
node --check src/ui/ui.js; node --check src/ui/markdown.js; node --check src/ui/panel.js; node --check src/content/search.js; node --check src/background/worker.js
node tests/test_markdown.mjs
```

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
