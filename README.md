<div align="center">

# OpenCode 9Router Auto-Sync Plugin

**Автоматическая синхронизация, health-check и группировка моделей 9Router для OpenCode V2**

[![Latest Release](https://img.shields.io/github/v/release/ZLoBNbIY/OpenCode-Plugin?label=Release&style=for-the-badge&color=blue)](https://github.com/ZLoBNbIY/OpenCode-Plugin/releases/latest)
[![Build & Release](https://img.shields.io/github/actions/workflow/status/ZLoBNbIY/OpenCode-Plugin/release.yml?branch=main&label=Build&style=for-the-badge)](https://github.com/ZLoBNbIY/OpenCode-Plugin/actions/workflows/release.yml)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=for-the-badge)](#установка)

[Скачать установщик (.exe)](https://github.com/ZLoBNbIY/OpenCode-Plugin/releases/latest/download/OpenCode-9Router-Setup.exe) · [Возможности](#возможности) · [Установка](#установка) · [Slash-команды](#slash-команды) · [Сборка](#сборка-из-исходников)

</div>

---

## О плагине

Локальный серверный плагин для **OpenCode V2**, который автоматически загружает список моделей из **9Router** (`GET <baseURL>/models`), проверяет их работоспособность и группирует варианты рассуждений — больше не нужно вручную поддерживать десятки моделей в `opencode.json`.

---

## Возможности

| Функция | Описание |
| :--- | :--- |
| **Автосинхронизация** | Загружает модели при старте OpenCode, каждые **5 минут** в фоне и при изменении учётных данных или конфига. |
| **Health-check моделей** | Отправляет короткий тестовый запрос и скрывает нерабочие/удалённые у апстрима модели (`404`, `410` и т.п.), не отключая модели при временных лимитах (`429`, `503`, таймауты). |
| **Группировка Effort** | Объединяет суффиксы `-none`, `-low`, `-medium`, `-high`, `-xhigh`, `-max` в одну модель с переключаемым уровнем усилия. |
| **Читаемые имена** | Преобразует префиксы 9Router: `ag/` → `(Antigravity)`, `ds/` → `(DeepSeek)`, `oc/` → `(OpenCode)`, `gh/` → `(GitHub Copilot)`, `or/` → `(OpenRouter)` и др. |
| **Квоты и баланс** | Наведите курсор на **9Router** в OpenCode Desktop, чтобы увидеть расход, остаток и время сброса каждого лимита по аккаунтам. |
| **Фильтрация мусора** | Автоматически исключает эмбеддинги, ASR, TTS, rerank, guard и переводчики. |
| **Устойчивый парсинг** | Поддерживает `opencode.json` и `opencode.jsonc` (включая **UTF-8 BOM**, комментарии `//`, `/* */` и trailing commas). |
| **Кэширование** | Сохраняет модели и результаты проверок в `ctx.storage` — модели доступны мгновенно при запуске. |
| **Windows-установщик** | Готовый `.exe` со встроенным плагином, интерактивной настройкой и проверкой подключения. |

---

## Slash-команды

| Команда | Действие |
| :--- | :--- |
| `/9router-sync` | Принудительно обновить список моделей из 9Router |
| `/9router-validate` | Принудительно перепроверить работоспособность всех моделей |
| `/9router-quota` | Показать актуальные остатки квот и балансов по всем активным подключениям |

---

## Требования

- **OpenCode V2**
- Развёрнутый **9Router** с OpenAI-совместимым эндпоинтом (`/v1`)
- API-ключ от 9Router *(указывается при установке или через `/connect`)*

---

## Установка

### Вариант 1. Готовый установщик для Windows (рекомендуется)

1. Скачайте **`OpenCode-9Router-Setup.exe`** из последнего релиза:  
   👉 [**Скачать OpenCode-9Router-Setup.exe**](https://github.com/ZLoBNbIY/OpenCode-Plugin/releases/latest/download/OpenCode-9Router-Setup.exe)
2. Запустите установщик. **Для обновления** подтвердите замену 9Router Sync и 9Router Quota клавишей Enter. Установщик определит ID из `plugins/9router-sync.js` и найдёт `providers.<ID>.settings.baseURL` в глобальном `opencode.json` или `opencode.jsonc`. Он не изменит конфигурацию, не запросит секреты и не будет подключаться к серверу. Для отмены введите `n`. Если настройки подключения отсутствуют, мастер запустится только с вашего согласия.

   **При первой установке** ответьте на 4 вопроса:
   - **Название провайдера** *(по умолчанию `VPS`)*
   - **Endpoint (`baseURL`)** *(например, `https://example.com/v1` — если `/v1` не указан, установщик предложит добавить его сам)*
   - **API-ключ** *(можно сохранить сразу или пропустить и ввести позже через `/connect`)*
   - **Пароль от дашборда 9Router** *(опционально — для получения квот и балансов)*
3. При первой установке мастер проверит соединение, установит `9router-sync.js` и расширение **9Router Quota**, затем запишет настройки в глобальную конфигурацию OpenCode. При этом файл переформатируется, комментарии JSONC удаляются.
4. Для графиков квот укажите пароль дашборда на шаге 2 или задайте `OPENCODE_9ROUTER_PASSWORD`. В OpenCode Desktop подтвердите разрешение `server-rpc` для **9Router Quota** и наведите курсор на **9Router** в верхней панели.

---

### Вариант 2. Ручная установка (Windows / macOS / Linux)

<details>
<summary><b>Развернуть пошаговую инструкцию для ручной установки</b></summary>

#### 1. Скачайте `9router-sync.js` в папку плагинов OpenCode

**Windows (PowerShell):**
```powershell
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.config\opencode\plugins" | Out-Null
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ZLoBNbIY/OpenCode-Plugin/main/9router-sync.js" -OutFile "$env:USERPROFILE\.config\opencode\plugins\9router-sync.js"
$gui = "$env:USERPROFILE\.config\opencode\plugins\ninerouter-quota"
New-Item -ItemType Directory -Force -Path $gui | Out-Null
foreach ($file in 'init.js', 'plugin.toml') {
  Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ZLoBNbIY/OpenCode-Plugin/main/gui/9router-quota/$file" -OutFile "$gui\$file"
}
```

**macOS / Linux:**
```bash
mkdir -p ~/.config/opencode/plugins
curl -fsSL "https://raw.githubusercontent.com/ZLoBNbIY/OpenCode-Plugin/main/9router-sync.js" -o ~/.config/opencode/plugins/9router-sync.js
gui="$HOME/.config/opencode/plugins/ninerouter-quota"
mkdir -p "$gui"
for file in init.js plugin.toml; do
  curl -fsSL "https://raw.githubusercontent.com/ZLoBNbIY/OpenCode-Plugin/main/gui/9router-quota/$file" -o "$gui/$file"
done
```

#### 2. Настройте провайдер в `opencode.json`

Путь к файлу конфигурации:
- **Windows:** `%USERPROFILE%\.config\opencode\opencode.json` *(или `opencode.jsonc`)*
- **macOS / Linux:** `~/.config/opencode/opencode.json` *(или `opencode.jsonc`)*

Добавьте базовую конфигурацию провайдера **без ручного блока `models`**:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "VPS/ds/deepseek-v4-pro",
  "providers": {
    "VPS": {
      "name": "VPS",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://<ваш-домен-или-ip>/<путь-к-9router>/v1",
        "apiKey": "<ваш-api-ключ>"
      }
    }
  }
}
```

> **Совет:**
> - Поле `"apiKey"` в `settings` необязательно, если вы добавляете ключ через `/connect`.
> - Если провайдер называется иначе (не `VPS`), измените `PROVIDER_ID` в 5-й строке файла `9router-sync.js`.

#### 3. Запустите OpenCode

Перезапустите OpenCode. При первом запуске фоновая проверка моделей займёт **10–30 секунд**, после чего результаты кэшируются на **6 часов**.

</details>

---

## Отображение квот и балансов (опционально)

В OpenCode Desktop (контракт GUI **1.22**) наведите курсор на **9Router** в верхней панели. Для каждого аккаунта показаны тариф, использованный объём / лимит, полоса и процент **остатка**, время до сброса. Для Codex `5h` означает пятичасовой лимит, `Weekly` — недельный. Щелчок по кнопке закрепляет карточку и запрашивает свежие данные. Чтобы закрыть карточку, нажмите **Закрыть** или ещё раз нажмите **9Router**.

Серверный плагин запрашивает квоты у 9Router при запуске и каждые **5 минут**, даже когда карточка закрыта. Расширение читает данные сервера OpenCode при наведении и каждые 30 секунд. Кнопка **Обновить** запрашивает квоты напрямую у 9Router через серверный плагин.

Названия моделей остаются без процентов. Без графического расширения данные по аккаунтам доступны через `/9router-quota`.

Установщик включает графическое расширение. При ручной установке скопируйте папку `gui/9router-quota` из репозитория в `~/.config/opencode/plugins/ninerouter-quota/` так, чтобы `plugin.toml` и `init.js` лежали непосредственно в ней. В **Settings → Extensions → Plugins** включите **9Router Quota** и подтвердите разрешение `server-rpc`. Расширение получает данные от `9router-sync.js`; вводить в него пароль не требуется. В карточках видны адреса аккаунтов, учитывайте это при демонстрации экрана.

1. **Укажите пароль от дашборда 9Router** одним из способов:
   - Через переменную окружения **`OPENCODE_9ROUTER_PASSWORD`** *(рекомендуется)*:
     ```powershell
     [Environment]::SetEnvironmentVariable("OPENCODE_9ROUTER_PASSWORD", "ваш-пароль", "User")
     ```
   - Или в `opencode.json` в блоке `providers.VPS.settings`:
     ```json
     "dashboardPassword": "ваш-пароль"
     ```
2. Если 9Router находится за **Nginx**, убедитесь, что помимо `/v1` проксируются (желательно с проверкой `Authorization: Bearer <api-key>`) эндпоинты:
   - `/api/auth/login`
   - `/api/providers/client`
   - `/api/usage/<connectionId>`

---

## Сборка из исходников

Релизы собираются автоматически через **GitHub Actions** при каждом пуше в `main` с автоинкрементом тегов (`v1.0` → `v1.1` → `v1.2` → ...).

Для локальной сборки `.exe` потребуется **Go 1.23+**:

```bash
cp 9router-sync.js installer/9router-sync.js
mkdir -p installer/gui
cp gui/9router-quota/{init.js,plugin.toml} installer/gui/
cd installer
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../dist/OpenCode-9Router-Setup.exe .
```
