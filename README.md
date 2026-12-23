<p align="center">
  <img src="assets/glint-banner.jpg" alt="GLINT v1.1.0" width="100%" />
</p>

<p align="center">
  <a href="#установка"><img src="assets/icons/nav-download.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Установка</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="#что-умеет"><img src="assets/icons/nav-sparkles.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Что умеет</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="#провайдеры-и-голос"><img src="assets/icons/nav-layers.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Провайдеры</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="#безопасность"><img src="assets/icons/nav-shield.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Безопасность</b></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="CHANGELOG.md"><img src="assets/icons/nav-list.svg" width="16" height="16" alt="" align="absmiddle" />&nbsp;<b>Изменения</b></a>
</p>

<br>

**GLINT** это боковая AI-панель для Яндекс Браузера на Windows, сделанная в духе Material Design 3. Она открывается на любом сайте и прямо на страницах поиска Google или Яндекса. Внутри можно переключаться между ChatGPT, Claude, Gemini и GigaChat, прикреплять сразу несколько вкладок, диктовать вопросы голосом и искать, где купить открытый товар дешевле.

Все ключи и токены шифруются локально средствами Windows DPAPI. В расширении нет CDN, аналитики и лишних JS-библиотек.

| Версия | Где работает | Режимы панели | Лицензия |
| --- | --- | --- | --- |
| `v1.1.0` | Яндекс Браузер, Windows 10/11 (x64) | Боковая панель, Оверлей, Окно | [GPL-3.0](LICENSE) |

## Провайдеры и голос

| Сервис | Как подключить | Что поддерживает |
| --- | --- | --- |
| **ChatGPT** | OAuth 2.0 + PKCE ([Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)) | Подписка без API-ключа, стрим, `effort`, `thinking`, фото и файлы |
| **Claude** | API-ключ Anthropic (`sk-ant-...`) | Живой `/v1/models`, `/v1/messages`, `effort`, `thinking`, PDF и фото |
| **Gemini** | API-ключ Google AI Studio (`AIza...`) | Живой `/v1beta/models`, SSE, `thinking`, фото, PDF и аудио |
| **GigaChat** | Authorization Key или `client_id:client_secret` | `PERS` / `B2B` / `CORP`, авто-OAuth, опциональный обход НУЦ |
| **Telegram TinyASR** | Встроен (офлайн WASM) | Живой стрим прямо в поле ввода (`en-ru-uk` 32 МБ встроен), доп. языки по кнопке в настройках |

## Что умеет

- **Родная боковая панель.** По умолчанию GLINT открывается справа через `chrome.sidePanel` и сдвигает сайт, не перезагружая его при переключении вкладок. Если привычнее, в настройках есть режимы **Оверлей** и отдельное **Окно**.
- **Режим «Агент» и подсветка на странице.** Переключатель **Агент** в поле ввода позволяет просить модель показать элемент прямо на странице (неоновая рамка Material Design 3 и подсказка), перейти в папку на GitHub, прокрутить текст, заполнить форму (с подтверждением в один клик и блокировкой полей паролей/карт) или открыть найденные вкладки.
- **Несколько вкладок сразу.** Через `+` -> **Прикрепить другую вкладку** можно добавить к вопросу до 5 дополнительных вкладок. Полоса контекста делится на равные блоки (пополам, на три, на четыре), а модель видит содержимое всех выбранных страниц.
- **Поиск цен «Найти дешевле».** Работает для магазинов РФ (`cena7.ru`) и Австралии (`staticice.com.au`). Сначала показывает этот же товар дешевле по точному артикулу (плюс кнопка **Открыть 3 ↗**), а ниже предлагает альтернативы того же класса. Карточки приходят с проверенными фото и процентом экономии.
- **Один вход из поиска.** Кнопка **GLINT** на странице поиска Google или Яндекса отправляет запрос прямо в уже открытую панель справа и не плодит второе окно поверх страницы.
- **Файлы и скриншоты.** Можно прикрепить фото, PDF, `.xlsx`, `.docx`, CSV, TXT и код через меню, `Ctrl+V` или перетаскивание. Кнопка **Скриншот вкладки** снимает текущую страницу в один клик.
- **Спокойный интерфейс.** Локальные вариативные шрифты `Google Sans Flex` и `Roboto Flex`, чистая волнистая анимация загрузки без лишнего текста, скроллбары без стрелок, история чатов и пресеты видимости моделей (`Топ-3`, `Показать все`, `Только активная`).

## Установка

Потребуются Яндекс Браузер, Windows 10/11 (x64) с компилятором C# из .NET Framework 4 и Python 3.11+.

### 1. Скачай код

```powershell
git clone https://github.com/TheRofli/GLINT.git
Set-Location GLINT
```

### 2. Добавь расширение в браузер

1. Открой `browser://extensions/` и включи **Режим разработчика**.
2. Нажми **Загрузить распакованное расширение** и выбери папку `GLINT` (ту, где лежит `manifest.json`).
3. Скопируй **ID расширения** с карточки **GLINT** и закрепи иконку на панели.

### 3. Подключи локальный модуль Windows

```powershell
$venv = Join-Path $env:LOCALAPPDATA 'SearchGPTPanel\venv'
python.exe -m venv $venv
$env:PATH = (Join-Path $venv 'Scripts') + ';' + $env:PATH
python.exe -m pip install -r native/requirements.txt
$extensionId = Read-Host 'ID расширения'
.\native\register.ps1 -ExtensionId $extensionId
```

Если обновление пришло поверх уже установленной копии, просто нажми перезагрузку (`↻`) на карточке **GLINT** в `browser://extensions/`.

## Горячие клавиши

| Клавиши | Действие |
| --- | --- |
| `Alt+G` или иконка **GLINT** | Открыть или свернуть панель на любом сайте |
| `←` | Вернуться из настроек или истории в чат |
| `Esc` | Закрыть окно, остановить генерацию или свернуть панель |
| `Enter` / `Shift+Enter` | Отправить вопрос / перенести строку |
| `↑` в пустом поле | Вернуть последний отправленный вопрос |
| Левый край панели | Потянуть, чтобы изменить ширину (в режимах Оверлей и Окно) |

## Как устроен проект

```text
.
├── manifest.json                 # Манифест MV3 (GLINT v1.1.0)
├── LICENSE                       # Лицензия MIT
├── CHANGELOG.md                  # История версий
├── src/
│   ├── background/
│   │   └── worker.js             # Service worker: sidePanel, вкладки, скриншоты, роутинг поиска
│   ├── content/
│   │   └── search.js             # Кнопка в Google/Яндексе и чтение JSON-LD со страниц товаров
│   └── ui/
│       ├── panel.html            # Разметка панели
│       ├── panel.css             # Тема Material Design 3 и карточки товаров
│       ├── panel.js              # Чат, мульти-вкладки, голос, настройки и карточки
│       ├── markdown.js           # Безопасный DOM-рендерер Markdown со стримингом
│       └── ui.js                 # Иконки и фирменный знак GLINT
├── assets/
│   ├── glint-banner.jpg          # Обложка репозитория
│   ├── fonts/                    # Локальные шрифты WOFF2
│   └── icons/                    # Иконки расширения и навигации
├── native/
│   ├── bridge.py                 # Нативный хост: DPAPI, API провайдеров, голос и поиск цен
│   ├── Host.cs                   # Обёртка stdio для Chrome Native Messaging
│   ├── register.ps1              # Сборка PanelHost.exe и запись в HKCU
│   └── requirements.txt          # Зависимости Python
└── tests/
    ├── test_bridge.py            # Юнит-тесты Python-хоста
    └── test_markdown.mjs         # Юнит-тесты Markdown-рендерера
```

## Безопасность

- Все ключи и OAuth-токены лежат в **Windows DPAPI** (`%LOCALAPPDATA%\SearchGPTPanel\account.bin`).
- В панели действует строгий CSP: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; object-src 'none'; connect-src 'self'; base-uri 'none'; form-action 'none'`. UI не обращается во внешнюю сеть.
- Голосовой ввод работает локально в браузере через WebAssembly (`Telegram TinyASR`): аудио не покидает устройство. Дополнительные языковые пакеты качаются по запросу и хранятся в `IndexedDB`.
- Фото в карточках товаров скачиваются нативным хостом по HTTPS с проверкой сигнатуры файла (`JPEG`, `PNG`, `WebP`, `GIF`, `AVIF`), лимитом 180 КБ и передаются как `data:` URI.
- Без `innerHTML`, без CDN и без телеметрии. При разборе `.xlsx` и `.docx` включена защита от zip-бомб.
- Разрешения `<all_urls>`, `tabs` и `scripting` нужны, чтобы панель не закрывалась при смене вкладок, умела читать выбранные страницы и снимала скриншот активной вкладки.

## Проверка кода

```powershell
python -m py_compile native/bridge.py tests/test_bridge.py
python -m unittest discover -s tests -v
node --check src/ui/ui.js; node --check src/ui/markdown.js; node --check src/ui/panel.js; node --check src/ui/asr-worker.js; node --check src/ui/asr-worklet.js; node --check src/content/search.js; node --check src/background/worker.js
node tests/test_tinyasr_wasm.mjs
node tests/test_dom_agent.mjs
node tests/test_markdown.mjs
```

## Лицензия

Распространяется под лицензией [GPL-3.0](LICENSE) (в связи со встроенным движком и моделью `TinyASR`).
