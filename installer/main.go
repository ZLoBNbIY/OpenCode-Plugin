package main

import (
	"bufio"
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

//go:embed 9router-sync.js
var embeddedPlugin string

//go:embed gui/init.js
var guiScript []byte

//go:embed gui/plugin.toml
var guiManifest []byte

var reader = bufio.NewReader(os.Stdin)

func prompt(label string, defaultVal string) string {
	if defaultVal != "" {
		fmt.Printf("%s [%s]: ", label, defaultVal)
	} else {
		fmt.Printf("%s: ", label)
	}
	line, err := reader.ReadString('\n')
	if err != nil && line == "" {
		fmt.Println("Ввод завершён. Установка отменена.")
		os.Exit(1)
	}
	line = strings.TrimSpace(line)
	if line == "" {
		return defaultVal
	}
	return line
}

func promptYesNo(label string, defaultYes bool) bool {
	hint := "[y/N]"
	if defaultYes {
		hint = "[Y/n]"
	}
	fmt.Printf("%s %s: ", label, hint)
	line, err := reader.ReadString('\n')
	if err != nil && line == "" {
		return false
	}
	line = strings.ToLower(strings.TrimSpace(line))
	if line == "" {
		return defaultYes
	}
	return line == "y" || line == "yes" || line == "д" || line == "да"
}

func waitExit() {
	fmt.Print("\nНажмите Enter для выхода...")
	_, _ = reader.ReadString('\n')
}

func stripJSONC(raw []byte) []byte {
	// Strip UTF-8 BOM
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})

	var out bytes.Buffer
	inString := false
	escaped := false
	inLineComment := false
	inBlockComment := false

	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		var next byte
		if i+1 < len(raw) {
			next = raw[i+1]
		}

		if inLineComment {
			if ch == '\n' {
				inLineComment = false
				out.WriteByte(ch)
			}
			continue
		}

		if inBlockComment {
			if ch == '*' && next == '/' {
				inBlockComment = false
				i++
			}
			continue
		}

		if inString {
			out.WriteByte(ch)
			if escaped {
				escaped = false
			} else if ch == '\\' {
				escaped = true
			} else if ch == '"' {
				inString = false
			}
			continue
		}

		if ch == '"' {
			inString = true
			out.WriteByte(ch)
			continue
		}

		if ch == '/' && next == '/' {
			inLineComment = true
			i++
			continue
		}

		if ch == '/' && next == '*' {
			inBlockComment = true
			i++
			continue
		}

		if ch == '}' || ch == ']' {
			trimmed := bytes.TrimRight(out.Bytes(), " \r\n\t")
			if len(trimmed) > 0 && trimmed[len(trimmed)-1] == ',' {
				out.Truncate(len(trimmed) - 1)
			}
		}
		out.WriteByte(ch)
	}

	return out.Bytes()
}

func testEndpoint(baseURL, apiKey string) (int, error) {
	url := strings.TrimRight(baseURL, "/") + "/models"
	client := &http.Client{Timeout: 10 * time.Second}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Accept", "application/json")
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}

	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return 0, err
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed any
	if err := json.Unmarshal(body, &parsed); err != nil {
		return 0, fmt.Errorf("некорректный JSON в ответе: %w", err)
	}

	switch v := parsed.(type) {
	case []any:
		return len(v), nil
	case map[string]any:
		if data, ok := v["data"].([]any); ok {
			return len(data), nil
		}
		if models, ok := v["models"].([]any); ok {
			return len(models), nil
		}
	}
	return 0, nil
}

func testDashboardLogin(baseURL, apiKey, password string) error {
	rootURL := strings.TrimRight(baseURL, "/")
	rootURL = strings.TrimSuffix(rootURL, "/v1beta")
	rootURL = strings.TrimSuffix(rootURL, "/v1")

	payload, _ := json.Marshal(map[string]string{"password": password})
	client := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	req, err := http.NewRequest(http.MethodPost, rootURL+"/api/auth/login", bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	if resp.StatusCode == http.StatusNotFound && req.URL.Path != "/api/auth/login" {
		resp.Body.Close()
		gateReq, err := http.NewRequest(http.MethodGet, rootURL+"/", nil)
		if err != nil {
			return err
		}
		if apiKey != "" {
			gateReq.Header.Set("Authorization", "Bearer "+apiKey)
		}
		gate, err := client.Do(gateReq)
		if err != nil {
			return err
		}
		gate.Body.Close()
		var cookie *http.Cookie
		for _, c := range gate.Cookies() {
			if c.Name == "r9_gate" {
				cookie = c
			}
		}
		if cookie == nil {
			return fmt.Errorf("HTTP 404: missing r9_gate cookie")
		}
		req.URL.Path, req.URL.RawPath = "/api/auth/login", ""
		req.Body, err = req.GetBody()
		if err != nil {
			return err
		}
		req.AddCookie(cookie)
		resp, err = client.Do(req)
		if err != nil {
			return err
		}
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func main() {
	fmt.Println("====================================================")
	fmt.Println("   OpenCode 9Router Auto-Sync Plugin — Установщик   ")
	fmt.Println("====================================================")
	fmt.Println()

	home, err := os.UserHomeDir()
	if err != nil {
		fmt.Println(err)
		waitExit()
		return
	}
	root := os.Getenv("XDG_CONFIG_HOME")
	if root == "" {
		root = filepath.Join(home, ".config")
	}
	install(filepath.Join(root, "opencode"))
	waitExit()
}

var providerLine = regexp.MustCompile(`(?m)^[ \t]*const\s+PROVIDER_ID\s*=\s*("(?:\\.|[^"\\])*")`)

func install(configDir string) {
	pluginsDir := filepath.Join(configDir, "plugins")
	old, err := os.ReadFile(filepath.Join(pluginsDir, "9router-sync.js"))
	var installedID string
	if err == nil {
		match := providerLine.FindSubmatch(bytes.TrimPrefix(old, []byte("\xef\xbb\xbf")))
		if match == nil || json.Unmarshal(match[1], &installedID) != nil || installedID == "" {
			fmt.Println("[Ошибка] Не удалось определить PROVIDER_ID установленного плагина. Файлы не изменены.")
			return
		}
	} else if !os.IsNotExist(err) {
		fmt.Println("[Ошибка]", err)
		return
	}

	jsonPath := filepath.Join(configDir, "opencode.json")
	cfg := map[string]any{}
	found := false
	for _, path := range []string{jsonPath, jsonPath + "c"} {
		raw, err := os.ReadFile(path)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			fmt.Println("[Ошибка]", err)
			return
		}
		var parsed map[string]any
		if json.Unmarshal(stripJSONC(raw), &parsed) != nil || parsed == nil {
			fmt.Println("[Ошибка] Проверьте конфигурацию:", path)
			return
		}
		if !found {
			cfg, jsonPath, found = parsed, path, true
		}
		if installedID == "" {
			break
		}
		providers, _ := parsed["providers"].(map[string]any)
		provider, _ := providers[installedID].(map[string]any)
		settings, _ := provider["settings"].(map[string]any)
		url, _ := settings["baseURL"].(string)
		if provider != nil {
			cfg, jsonPath = parsed, path
		}
		if strings.TrimSpace(url) == "" {
			continue
		}
		fmt.Printf("Найден 9Router для провайдера %q. Конфигурация: %s\n", installedID, path)
		if !promptYesNo("Обновить 9Router Sync и 9Router Quota с сохранением всех настроек?", true) {
			fmt.Println("Обновление отменено.")
			return
		}
		if err := writePlugins(pluginsDir, installedID); err != nil {
			fmt.Println("[Ошибка]", err)
			return
		}
		fmt.Println("[OK] Оба компонента обновлены. Настройки и данные подключения сохранены.")
		fmt.Println("Для графиков разрешите 9Router Quota доступ server-rpc в OpenCode Desktop.")
		return
	}
	if installedID != "" {
		if !promptYesNo("Плагин найден, но нет настроек подключения. Запустить мастер настройки?", false) {
			return
		}
	} else {
		installedID = "VPS"
	}
	// 1. Provider ID
	var providerID string
	for {
		providerID = prompt("1. Название провайдера в OpenCode", installedID)
		if providerID == "" {
			fmt.Println("   [!] Название провайдера не может быть пустым.")
			continue
		}
		if strings.ContainsAny(providerID, " /\\") {
			fmt.Println("   [!] Избегайте пробелов и слэшей в названии провайдера.")
			continue
		}
		break
	}

	// 2. Endpoint (baseURL)
	var baseURL string
	for {
		baseURL = prompt("2. Endpoint (baseURL, например https://example.com/v1)", "")
		baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
		if baseURL == "" {
			fmt.Println("   [!] Endpoint обязателен.")
			continue
		}
		if !strings.HasPrefix(baseURL, "http://") && !strings.HasPrefix(baseURL, "https://") {
			fmt.Println("   [!] Endpoint должен начинаться с http:// или https://")
			continue
		}
		if !strings.HasSuffix(baseURL, "/v1") {
			if promptYesNo("   Endpoint не заканчивается на /v1. Добавить /v1 автоматически?", true) {
				baseURL += "/v1"
			}
		}
		break
	}

	// 3. API Key
	apiKey := prompt("3. API-ключ (Enter — пропустить и ввести позже через /connect)", "")

	// 4. Dashboard password (optional, for model quotas)
	dashboardPassword := prompt("4. Пароль от дашборда 9Router для квот (Enter — пропустить)", "")

	// 5. Connection check
	fmt.Printf("\nПроверка подключения к %s/models...\n", baseURL)
	count, err := testEndpoint(baseURL, apiKey)
	if err != nil {
		fmt.Printf("[!] Не удалось проверить подключение: %v\n", err)
		if !promptYesNo("Продолжить установку с этими параметрами?", true) {
			fmt.Println("Установка отменена.")
			return
		}
	} else {
		fmt.Printf("[OK] Подключение успешно! Найдено моделей: %d\n", count)
	}

	if dashboardPassword != "" {
		if loginErr := testDashboardLogin(baseURL, apiKey, dashboardPassword); loginErr != nil {
			fmt.Printf("[!] Не удалось проверить вход в дашборд 9Router (квоты): %v\n", loginErr)
		} else {
			fmt.Println("[OK] Авторизация в дашборде 9Router успешна — квоты будут отображаться!")
		}
	}

	if _, ok := cfg["$schema"]; !ok {
		cfg["$schema"] = "https://opencode.ai/config.json"
	}

	providers, ok := cfg["providers"].(map[string]any)
	if !ok || providers == nil {
		providers = map[string]any{}
	}

	providerCfg, _ := providers[providerID].(map[string]any)
	if providerCfg == nil {
		providerCfg = map[string]any{}
	}
	providerCfg["name"] = providerID
	providerCfg["package"] = "@opencode/ai/providers/openai-compatible"

	settings, _ := providerCfg["settings"].(map[string]any)
	if settings == nil {
		settings = map[string]any{}
	}
	settings["baseURL"] = baseURL
	if apiKey != "" {
		settings["apiKey"] = apiKey
	}
	if dashboardPassword != "" {
		settings["dashboardPassword"] = dashboardPassword
	}
	providerCfg["settings"] = settings

	providers[providerID] = providerCfg
	cfg["providers"] = providers

	outBytes, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		fmt.Printf("[Ошибка] Не удалось сериализовать opencode.json: %v\n", err)
		return
	}
	outBytes = append(outBytes, '\n')

	if err := writePlugins(pluginsDir, providerID); err != nil {
		fmt.Println("[Ошибка]", err)
		return
	}
	if err := os.WriteFile(jsonPath, outBytes, 0o600); err != nil {
		fmt.Printf("[Ошибка] Не удалось записать %s: %v\n", jsonPath, err)
		return
	}
	fmt.Printf("[OK] Конфигурация обновлена: %s\n", jsonPath)

	fmt.Println("\n----------------------------------------------------")
	fmt.Println("Установка завершена!")
	fmt.Printf("Провайдер: %s\n", providerID)
	fmt.Printf("Endpoint:  %s\n", baseURL)
	if apiKey != "" {
		fmt.Println("API-ключ:  сохранён в opencode.json")
	} else {
		fmt.Println("API-ключ:  не указан (используйте /connect в OpenCode)")
	}
	if dashboardPassword != "" {
		fmt.Println("Квоты:     включены (dashboardPassword сохранён в opencode.json)")
	} else {
		fmt.Println("Квоты:     не настроены (при желании задайте OPENCODE_9ROUTER_PASSWORD)")
	}
	fmt.Println("Для графиков разрешите 9Router Quota доступ server-rpc в OpenCode Desktop.")
}

func writePlugins(dir, id string) error {
	gui := filepath.Join(dir, "ninerouter-quota")
	if err := os.MkdirAll(gui, 0755); err != nil {
		return err
	}
	encoded, _ := json.Marshal(id)
	pos := providerLine.FindStringSubmatchIndex(embeddedPlugin)
	if pos == nil {
		return fmt.Errorf("В релизе отсутствует PROVIDER_ID")
	}
	js := embeddedPlugin[:pos[2]] + string(encoded) + embeddedPlugin[pos[3]:]
	for _, file := range []struct {
		path string
		data []byte
	}{
		{filepath.Join(gui, "init.js"), guiScript},
		{filepath.Join(gui, "plugin.toml"), guiManifest},
		{filepath.Join(dir, "9router-sync.js"), []byte(js)},
	} {
		if err := os.WriteFile(file.path, file.data, 0644); err != nil {
			return err
		}
	}
	return nil
}
