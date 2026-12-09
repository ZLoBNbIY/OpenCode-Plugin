# OpenCode 9Router Auto-Sync Plugin

Локальный серверный плагин для **OpenCode V2**, который автоматически подгружает, проверяет и группирует модели из **9Router** (`GET <baseURL>/models`) для OpenAI-совместимого провайдера, избавляя от необходимости вручную прописывать список моделей в `opencode.json`.

## Возможности

- **Автоматическая синхронизация моделей** из 9Router при запуске OpenCode, каждые 5 минут в фоне и при изменении учётных данных/конфигурации.
- **Проверка работоспособности (Health-check):** плагин отправляет короткий тестовый запрос к каждой модели и автоматически скрывает нерабочие/удалённые у апстрима модели (404, 410, неподдерживаемые протоколы и т.п.), не скрывая при этом модели из-за временных ошибок (`429`, `503`, таймауты).
- **Группировка вариантов усилия (Thinking / Effort):** модели с суффиксами `-none`, `-low`, `-medium`, `-high`, `-xhigh`, `-max` объединяются в одну модель с переключаемыми вариантами (например, `Gemini 4 Hydrogen (Antigravity)` с вариантами `low`, `medium`, `high`, `xhigh`).
- **Читаемые названия провайдеров:** префиксы 9Router преобразуются в понятные названия (`ag/` → `(Antigravity)`, `ds/` → `(DeepSeek)`, `oc/` → `(OpenCode)`, `gh/` → `(GitHub Copilot)`, `or/` → `(OpenRouter)` и др.).
- **Фильтрация служебных моделей:** автоматически исключаются эмбеддинги, ASR, TTS, rerank, guard и переводчики.
- **Кэширование:** список моделей и результаты проверки сохраняются во внутреннем хранилище OpenCode (`ctx.storage`), поэтому модели доступны сразу при старте.
- **Slash-команды в чате:**
  - `/9router-sync` — принудительно обновить список моделей из 9Router.
  - `/9router-validate` — принудительно перепроверить все модели заново.

---

## Требования

- **OpenCode V2**
- Настроенный **9Router** (с OpenAI-совместимым эндпоинтом `/v1`)
- API-ключ от 9Router, добавленный в OpenCode (через `/connect` для провайдера или в конфиге)

---

## Установка на другом ПК

### Способ 1. Через готовый установщик для Windows (`.exe`)

1. Скачайте **`OpenCode-9Router-Setup.exe`** со страницы [Releases](https://github.com/ZLoBNbIY/OpenCode-Plugin/releases/latest/download/OpenCode-9Router-Setup.exe).
2. Запустите файл — установщик в интерактивном режиме спросит:
   - **Название провайдера** (по умолчанию `VPS`)
   - **Endpoint (`baseURL`)** вашего 9Router (например, `https://example.com/v1`)
   - **API-ключ** (можно сразу сохранить или пропустить для ввода через `/connect`)
3. Установщик проверит подключение к `/models`, сам установит `9router-sync.js` с выбранным именем провайдера и аккуратно обновит `%USERPROFILE%\.config\opencode\opencode.json`.

---

### Способ 2. Вручную

#### 1. Скачайте плагин в папку плагинов OpenCode

**Windows (PowerShell):**
```powershell
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.config\opencode\plugins" | Out-Null
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ZLoBNbIY/OpenCode-Plugin/main/9router-sync.js" -OutFile "$env:USERPROFILE\.config\opencode\plugins\9router-sync.js"
```

**macOS / Linux:**
```bash
mkdir -p ~/.config/opencode/plugins
curl -fsSL "https://raw.githubusercontent.com/ZLoBNbIY/OpenCode-Plugin/main/9router-sync.js" -o ~/.config/opencode/plugins/9router-sync.js
```

*(Либо клонируйте репозиторий и скопируйте `9router-sync.js` в `~/.config/opencode/plugins/`.)*

---

### 2. Настройте провайдер в `opencode.json`

Откройте конфигурацию OpenCode:
- **Windows:** `%USERPROFILE%\.config\opencode\opencode.json`
- **macOS / Linux:** `~/.config/opencode/opencode.json`

Добавьте (или оставьте) только базовую конфигурацию провайдера `VPS` **без ручного блока `models`**:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "VPS/ds/deepseek-v4-pro",
  "providers": {
    "VPS": {
      "name": "VPS",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://<ваш-домен-или-ip>/<путь-к-9router>/v1"
      }
    }
  }
}
```

> **Примечание:** если в вашем `opencode.json` провайдер называется иначе (не `VPS`), откройте `9router-sync.js` и измените значение константы `PROVIDER_ID` в 5-й строке на имя вашего провайдера.

---

### 3. Подключите API-ключ и запустите OpenCode

1. Запустите OpenCode (или перезагрузите окно приложения, если оно уже открыто).
2. Если API-ключ ещё не сохранён на новом ПК, выполните `/connect`, выберите провайдер `VPS` и вставьте ваш ключ от 9Router.
3. Плагин автоматически загрузит модели, проверит их и добавит в список `/models`.

При первом запуске фоновая проверка всех моделей может занять 10–30 секунд, после чего результаты кэшируются на 6 часов.
