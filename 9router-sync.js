// Auto-sync and validate models for 9Router OpenAI-compatible provider ("VPS")
// Discovers models from GET <baseURL>/models, probes chat/completions,
// filters out broken models, and caches results in plugin storage.

const PROVIDER_ID = "VPS";
const STORAGE_MODELS_KEY = `models:${PROVIDER_ID}`;
const STORAGE_VALIDATION_KEY = `validation:v2:${PROVIDER_ID}`;
const STORAGE_QUOTA_KEY = `quota:${PROVIDER_ID}`;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const VALIDATION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const QUOTA_REFRESH_MS = 3 * 60 * 1000; // 3 minutes
const FETCH_TIMEOUT_MS = 10_000;
const PROBE_TIMEOUT_MS = 20_000;
const PROBE_CONCURRENCY = 4;
const QUOTA_RPC_ID = "ninerouter-quota";
const QUOTA_RPC_INPUT_SCHEMA = { type: "object", additionalProperties: false };
const QUOTA_RPC_OUTPUT_SCHEMA = { type: "object", additionalProperties: true };

function extractRawModels(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.models)) return payload.models;
  return [];
}

function toPositiveInt(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

const PROVIDER_PREFIX_NAMES = {
  ag: "Antigravity",
  ds: "DeepSeek",
  oc: "OpenCode",
  gh: "GitHub Copilot",
  gc: "Gemini CLI",
  cc: "Claude Code",
  cx: "Codex",
  qw: "Qwen",
  if: "iFlow",
  km: "Kimi",
  glm: "GLM",
  mm: "MiniMax",
  kr: "Kiro",
  cu: "Cursor",
  or: "OpenRouter",
  nv: "NVIDIA",
  nim: "NVIDIA",
  gq: "Groq",
  cf: "Cloudflare",
  az: "Azure",
  br: "Bedrock",
  vx: "Vertex",
  xai: "xAI",
  tg: "Together",
  together: "Together",
  fw: "Fireworks",
  fireworks: "Fireworks",
  cb: "Cerebras",
  cerebras: "Cerebras",
  mi: "Mistral",
  mistral: "Mistral",
  zai: "Z.AI",
  hc: "Hyperbolic",
  pp: "Perplexity",
  dp: "DeepInfra",
  co: "Cohere",
  ol: "Ollama",
  lm: "LM Studio",
  hf: "HuggingFace",
  rk: "Requesty",
};

const WORD_OVERRIDES = {
  deepseek: "DeepSeek",
  opencode: "OpenCode",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  codestral: "Codestral",
  devstral: "Devstral",
  mixtral: "Mixtral",
  mistral: "Mistral",
  minimax: "MiniMax",
  nemotron: "Nemotron",
  qwen: "Qwen",
  qwq: "QwQ",
  llama: "Llama",
  kimi: "Kimi",
  grok: "Grok",
  gpt: "GPT",
  oss: "OSS",
  vl: "VL",
  r1: "R1",
  k2: "K2",
  m2: "M2",
  exp: "Exp",
  pro: "Pro",
  flash: "Flash",
  mini: "Mini",
  nano: "Nano",
  max: "Max",
  ultra: "Ultra",
  turbo: "Turbo",
  lite: "Lite",
  thinking: "Thinking",
  reasoning: "Reasoning",
  free: "Free",
  exacto: "Exacto",
  ai: "AI",
  hy4: "HY4",
  glm: "GLM",
  swe: "SWE",
  it: "IT",
  fp8: "FP8",
  fp16: "FP16",
  bf16: "BF16",
  int4: "INT4",
  int8: "INT8",
  awq: "AWQ",
  gguf: "GGUF",
};

function formatModelSlug(slug) {
  let leaf = slug.includes("/") ? slug.slice(slug.lastIndexOf("/") + 1) : slug;
  // Extract colon tags like ":free", ":thinking", ":exacto"
  let colonTag = "";
  const colonIdx = leaf.indexOf(":");
  if (colonIdx > 0) {
    colonTag = leaf.slice(colonIdx + 1).trim();
    leaf = leaf.slice(0, colonIdx);
  }
  // Strip trailing YYYYMMDD date stamps (e.g. -20250514) or -001/-002 suffixes
  leaf = leaf.replace(/-20\d{6}$/, "").replace(/-\d{3}$/, "");

  const parts = leaf.split(/[-_]+/).filter(Boolean);
  if (colonTag) {
    parts.push(...colonTag.split(/[-_:]+/).filter(Boolean));
  }

  return parts
    .map((part) => {
      const lower = part.toLowerCase();
      if (WORD_OVERRIDES[lower]) return WORD_OVERRIDES[lower];
      if (/^v\d/.test(lower)) return "V" + lower.slice(1);
      if (/^\d+[a-z]*$/.test(lower)) return lower.toUpperCase();
      if (/^[a-z]\d+[a-z]+$/.test(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function formatDisplayName(id, rawName) {
  if (typeof rawName === "string" && rawName.trim() && rawName.trim() !== id && !rawName.includes("/")) {
    return rawName.trim();
  }
  const slash = id.indexOf("/");
  if (slash <= 0) return formatModelSlug(id);
  const prefix = id.slice(0, slash).toLowerCase();
  const slug = id.slice(slash + 1);
  const providerLabel = PROVIDER_PREFIX_NAMES[prefix] || prefix.toUpperCase();
  return `${formatModelSlug(slug)} (${providerLabel})`;
}

const PREFIX_TO_9ROUTER_PROVIDER = {
  ag: "antigravity",
  cx: "codex",
  cc: "claude",
  gh: "github",
  gc: "gemini-cli",
  kr: "kiro",
  qw: "qwen",
  if: "iflow",
  km: "kimi",
  cu: "cursor",
  ds: "deepseek",
};

function getRootApiUrl(baseURL) {
  return baseURL.replace(/\/+$/, "").replace(/\/v1(?:beta)?$/i, "");
}

function getOriginUrl(url) {
  try {
    return new URL(url).origin;
  } catch {
    return url.replace(/\/+$/, "");
  }
}

function getDashboardPassword(providerCfg) {
  const fromEnv = process.env.OPENCODE_9ROUTER_PASSWORD?.trim();
  if (fromEnv) return fromEnv;
  const fromCfg = providerCfg?.settings?.dashboardPassword;
  return typeof fromCfg === "string" && fromCfg.trim() ? fromCfg.trim() : undefined;
}

function extractCookieHeader(response) {
  const raw =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : response.headers.get("set-cookie")
        ? [response.headers.get("set-cookie")]
        : [];
  const pairs = raw
    .map((entry) => String(entry).split(";")[0]?.trim())
    .filter(Boolean);
  return pairs.length > 0 ? pairs.join("; ") : "";
}

async function fetch9RouterWithTimeout(url, options, timeoutMs, signal) {
  const timeoutController = new AbortController();
  const timeout = setTimeout(() => timeoutController.abort(), timeoutMs);
  const onAbort = () => timeoutController.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetch(url, { ...options, signal: timeoutController.signal });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}

function mergeCookieHeaders(...cookieHeaders) {
  const pairs = new Map();
  for (const header of cookieHeaders) {
    for (const part of String(header || "").split(";")) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      pairs.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
    }
  }
  return Array.from(pairs, ([name, value]) => `${name}=${value}`).join("; ");
}

// Prefix deployments (e.g. https://host/r9-xxxx/v1) redirect the dashboard root to the
// origin and hand out a gate cookie there. The JSON API only answers on the origin, and
// both the gate cookie and the session cookie must be sent with every request.
async function harvestGateCookie(rootURL, apiKey, signal) {
  const headers = { Accept: "text/html,application/xhtml+xml" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch9RouterWithTimeout(
    `${rootURL}/`,
    { method: "GET", headers, redirect: "manual" },
    FETCH_TIMEOUT_MS,
    signal,
  );
  try {
    await res.body?.cancel?.();
  } catch {
    // Draining the body is best-effort only.
  }
  return extractCookieHeader(res).split("; ").find(pair => pair.startsWith("r9_gate=")) || "";
}

async function login9RouterDashboard(rootURL, apiKey, password, signal, extraCookie = "") {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const requestCookie = mergeCookieHeaders(extraCookie);
  if (requestCookie) headers.Cookie = requestCookie;

  const res = await fetch9RouterWithTimeout(
    `${rootURL}/api/auth/login`,
    {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify({ password }),
    },
    FETCH_TIMEOUT_MS,
    signal,
  );
  if (!res.ok) {
    throw Object.assign(new Error(`Dashboard login failed: HTTP ${res.status}`), { status: res.status });
  }
  const sessionCookie = extractCookieHeader(res);
  if (!sessionCookie) {
    throw new Error("Dashboard login succeeded but no session cookie was returned");
  }
  return mergeCookieHeaders(extraCookie, sessionCookie);
}

async function login9Router(baseURL, apiKey, password, sessionState, signal) {
  const rootURL = getRootApiUrl(baseURL);
  const originURL = getOriginUrl(rootURL);
  const hasPathPrefix = originURL !== rootURL;

  if (!hasPathPrefix || sessionState.apiBase !== originURL) {
    try {
      sessionState.cookie = await login9RouterDashboard(rootURL, apiKey, password, signal);
      sessionState.apiBase = rootURL;
      return;
    } catch (err) {
      if (!hasPathPrefix || err.status !== 404) throw err;
    }
  }
  const gate = await harvestGateCookie(rootURL, apiKey, signal);
  if (!gate) throw new Error("Dashboard login failed: HTTP 404, missing r9_gate cookie");
  sessionState.cookie = await login9RouterDashboard(originURL, apiKey, password, signal, gate);
  sessionState.apiBase = originURL;
}

function computeQuotaPercent(q) {
  if (!q || typeof q !== "object") return null;
  if (q.unlimited) return 100;
  if (typeof q.remainingPercentage === "number" && Number.isFinite(q.remainingPercentage)) {
    return Math.max(0, Math.min(100, Math.round(q.remainingPercentage)));
  }
  if (typeof q.remaining === "number" && typeof q.total === "number" && q.total > 0) {
    return Math.max(0, Math.min(100, Math.round((q.remaining / q.total) * 100)));
  }
  if (typeof q.used === "number" && typeof q.total === "number" && q.total > 0) {
    return Math.max(0, Math.min(100, Math.round(((q.total - q.used) / q.total) * 100)));
  }
  return null;
}

function formatCreditBadge(q) {
  if (!q?.isCreditBalance || typeof q.total !== "number" || q.total <= 0) return null;
  const remaining = typeof q.used === "number" ? Math.max(0, q.total - q.used) : q.total;
  const symbol = q.currency === "CNY" ? "¥" : q.currency === "USD" ? "$" : `${q.currency || ""} `;
  return `${symbol}${remaining.toFixed(2)}`.trim();
}

const QUOTA_WINDOW_LABELS = {
  session: "5h",
  "5h": "5h",
  weekly: "Weekly",
  week: "Weekly",
  daily: "Daily",
  day: "Daily",
  monthly: "Monthly",
  month: "Monthly",
  credit: "Credits",
  credits: "Credits",
  spark: "Spark",
};

function getQuotaWindowLabel(key) {
  const raw = String(key ?? "").trim();
  if (!raw) return "Quota";
  const mapped = QUOTA_WINDOW_LABELS[raw.toLowerCase()];
  if (mapped) return mapped;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatQuotaNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(2)));
}

function formatResetCountdown(resetAt, now = Date.now()) {
  if (resetAt === null || resetAt === undefined || resetAt === "") return null;
  const ts = typeof resetAt === "number" ? resetAt : Date.parse(String(resetAt));
  if (!Number.isFinite(ts)) return null;
  const diffMs = ts - now;
  if (diffMs <= 0) return "now";
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

async function fetchQuotasFrom9Router(baseURL, apiKey, password, sessionState, signal) {
  if (sessionState.baseURL !== baseURL) {
    Object.assign(sessionState, { baseURL, apiBase: "", cookie: "" });
  }

  const callApi = async (path) => {
    if (!sessionState.cookie || !sessionState.apiBase) {
      await login9Router(baseURL, apiKey, password, sessionState, signal);
    }
    const buildHeaders = () => {
      const headers = { Accept: "application/json", Cookie: sessionState.cookie };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      return headers;
    };

    let res = await fetch9RouterWithTimeout(
      `${sessionState.apiBase}${path}`,
      { method: "GET", headers: buildHeaders() },
      FETCH_TIMEOUT_MS,
      signal,
    );
    if (res.status === 401) {
      await login9Router(baseURL, apiKey, password, sessionState, signal);
      res = await fetch9RouterWithTimeout(
        `${sessionState.apiBase}${path}`,
        { method: "GET", headers: buildHeaders() },
        FETCH_TIMEOUT_MS,
        signal,
      );
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${path}`);
    }
    return res.json();
  };

  const providersData = await callApi("/api/providers/client?pageSize=200&accountStatus=active");
  const connections = Array.isArray(providersData?.connections) ? providersData.connections : [];

  const byProvider = Object.create(null);
  let failures = 0;
  await runPool(
    connections,
    3,
    async (conn) => {
      if (!conn?.id || !conn?.provider) return;
      try {
        const usage = await callApi(`/api/usage/${encodeURIComponent(conn.id)}`);
        if (!usage?.quotas || typeof usage.quotas !== "object") return;
        const entries = Object.entries(usage.quotas)
          .map(([key, raw]) => {
            const val = raw && typeof raw === "object" ? raw : {};
            const isCreditBalance = Boolean(val.isCreditBalance);
            return {
              key,
              label: getQuotaWindowLabel(key),
              pct: computeQuotaPercent(val),
              used: typeof val.used === "number" && Number.isFinite(val.used) ? val.used : null,
              total: typeof val.total === "number" && Number.isFinite(val.total) ? val.total : null,
              remaining:
                typeof val.remaining === "number" && Number.isFinite(val.remaining)
                  ? val.remaining
                  : null,
              creditBadge: formatCreditBadge(val),
              isCreditBalance,
              unlimited: Boolean(val.unlimited),
              resetAt: val.resetAt || null,
            };
          })
          .filter((e) =>
            e.isCreditBalance ? e.creditBadge !== null || e.pct !== null : e.pct !== null,
          );
        if (entries.length === 0) return;
        if (!byProvider[conn.provider]) byProvider[conn.provider] = [];
        byProvider[conn.provider].push({
          connectionId: conn.id,
          label: conn.email || conn.displayName || conn.name || conn.id,
          plan: usage.plan || null,
          quotas: entries,
        });
      } catch {
        failures++;
      }
    },
    signal,
  );

  if (failures && !Object.keys(byProvider).length) throw new Error("Quota data unavailable");
  for (const accounts of Object.values(byProvider)) {
    accounts.sort((a, b) => a.label.localeCompare(b.label));
  }
  return { updatedAt: Date.now(), byProvider, failures };
}

function getQuotaBadgeForModel(modelId, quotaState) {
  const byProvider = quotaState?.byProvider;
  if (!byProvider || typeof byProvider !== "object") return null;

  const slash = modelId.indexOf("/");
  if (slash <= 0) return null;
  const prefix = modelId.slice(0, slash).toLowerCase();
  const slug = modelId.slice(slash + 1).toLowerCase();
  const providerKey = PREFIX_TO_9ROUTER_PROVIDER[prefix];
  if (!providerKey) return null;

  const accounts = byProvider[providerKey];
  if (!Array.isArray(accounts) || accounts.length === 0) return null;

  // One summary per quota window (5h, Weekly, ...) so separate limits are never merged.
  const byLabel = new Map();

  for (const acc of accounts) {
    if (!Array.isArray(acc.quotas)) continue;
    for (const q of acc.quotas) {
      if (!q?.key) continue;
      const key = q.key.toLowerCase();
      const shared = Object.hasOwn(QUOTA_WINDOW_LABELS, key) && key !== "spark";
      if (!shared && !q.isCreditBalance && !slug.includes(key)) continue;
      const label = q.label || getQuotaWindowLabel(q.key);
      const creditBadge = q.isCreditBalance && q.creditBadge ? q.creditBadge : null;
      const pct = typeof q.pct === "number" ? q.pct : null;
      if (creditBadge === null && pct === null) continue;
      const entry = byLabel.get(label) || { values: [], balances: new Set(), unlimited: false };
      if (q.unlimited) entry.unlimited = true;
      else if (creditBadge) entry.balances.add(creditBadge);
      else entry.values.push(pct);
      byLabel.set(label, entry);
    }
  }

  const parts = [];
  for (const [label, entry] of byLabel) {
    const values = [...entry.balances];
    if (entry.values.length) {
      const min = Math.min(...entry.values);
      const max = Math.max(...entry.values);
      values.push(min === max ? `${min}%` : `${min}–${max}%`);
    }
    if (entry.unlimited) values.push("∞");
    parts.push(`${label} ${values.join("/")}`);
  }
  if (parts.length === 0) return null;
  return parts.slice(0, 4).join(" · ");
}

function formatNameWithQuota(modelId, quotaState) {
  const base = formatDisplayName(modelId);
  const badge = getQuotaBadgeForModel(modelId, quotaState);
  if (!badge) return base;
  if (base.endsWith(")")) {
    return `${base.slice(0, -1)} · ${badge})`;
  }
  return `${base} (${badge})`;
}

function isNonChatUtilityModel(id) {
  const lower = id.toLowerCase();
  return (
    lower.includes("nvclip") ||
    lower.includes("parakeet") ||
    lower.includes("asr") ||
    lower.includes("whisper") ||
    lower.includes("tts") ||
    lower.includes("embed") ||
    lower.includes("rerank") ||
    lower.includes("guard") ||
    lower.includes("translate")
  );
}

function buildModelInfo(item) {
  const id = typeof item?.id === "string" ? item.id.trim() : "";
  if (!id || isNonChatUtilityModel(id)) return null;

  const kind = item?.kind || item?.type;
  if (kind && kind !== "llm" && kind !== "chat" && kind !== "imageToText" && kind !== "model") {
    return null;
  }

  const caps = item?.capabilities && typeof item.capabilities === "object" ? item.capabilities : {};
  const tools = typeof caps.tools === "boolean" ? caps.tools : true;
  const input = Array.isArray(caps.input)
    ? caps.input.filter((v) => typeof v === "string")
    : caps.vision === false
      ? ["text"]
      : ["text", "image"];
  const output = Array.isArray(caps.output)
    ? caps.output.filter((v) => typeof v === "string")
    : ["text"];

  const context = toPositiveInt(item?.context_length ?? caps.contextWindow, 200_000);
  const maxOutput = toPositiveInt(item?.max_completion_tokens ?? caps.maxOutput, 32_000);
  const released =
    typeof item?.created === "number" && Number.isFinite(item.created)
      ? item.created > 1e12
        ? Math.floor(item.created)
        : Math.floor(item.created * 1000)
      : 0;

  const model = {
    id,
    modelID: id,
    providerID: PROVIDER_ID,
    type: "chat",
    name: formatDisplayName(id, item?.name),
    capabilities: {
      tools,
      input: input.length > 0 ? input : ["text"],
      output: output.length > 0 ? output : ["text"],
    },
    variants: [],
    time: { released },
    cost: [],
    status: "active",
    enabled: true,
    limit: {
      context,
      output: maxOutput,
    },
  };

  return model;
}

function parseJsonc(raw) {
  const withoutBom = raw.replace(/^\uFEFF/, "");
  let stripped = "";
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < withoutBom.length; i++) {
    const ch = withoutBom[i];
    const next = withoutBom[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        stripped += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inString) {
      stripped += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      stripped += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }

    stripped += ch;
  }

  const sanitized = stripped.replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(sanitized);
}

async function resolveProviderConfig(ctx) {
  try {
    if (typeof ctx.config?.get === "function") {
      const res = await ctx.config.get();
      const cfg = res?.data ?? res;
      const providerCfg = cfg?.providers?.[PROVIDER_ID];
      if (providerCfg && typeof providerCfg === "object") {
        return providerCfg;
      }
    }
  } catch {
    // fall back to reading opencode.json / opencode.jsonc directly
  }

  try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const os = await import("node:os");
    const configDir = path.join(os.homedir(), ".config", "opencode");
    for (const filename of ["opencode.json", "opencode.jsonc"]) {
      const configPath = path.join(configDir, filename);
      try {
        const raw = await fs.readFile(configPath, "utf8");
        const cfg = parseJsonc(raw);
        const providerCfg = cfg?.providers?.[PROVIDER_ID];
        if (providerCfg && typeof providerCfg === "object") {
          return providerCfg;
        }
      } catch (err) {
        if (err?.code !== "ENOENT") {
          console.warn(`[9router-sync] failed to read ${filename}:`, err);
        }
      }
    }
  } catch (err) {
    console.warn("[9router-sync] failed to resolve provider config:", err);
  }
  return null;
}

async function resolveApiKey(ctx, providerCfg) {
  const integrationID = providerCfg?.integrationID || PROVIDER_ID;
  try {
    const connection = await ctx.integration.connection.active(integrationID);
    if (connection) {
      const credential = await ctx.integration.connection.resolve(connection);
      if (credential?.type === "key" && credential.key) return credential.key;
      if (credential?.type === "oauth" && credential.access) return credential.access;
    }
  } catch (err) {
    console.warn(`[9router-sync] failed to resolve integration credential for ${integrationID}:`, err);
  }

  if (typeof providerCfg?.settings?.apiKey === "string" && providerCfg.settings.apiKey.trim()) {
    return providerCfg.settings.apiKey.trim();
  }

  const authHeader =
    providerCfg?.headers?.Authorization || providerCfg?.headers?.authorization;
  if (typeof authHeader === "string" && authHeader.trim()) {
    return authHeader.replace(/^Bearer\s+/i, "").trim();
  }

  return undefined;
}

async function fetchModelsFrom9Router(baseURL, apiKey, signal) {
  const url = `${baseURL.replace(/\/+$/, "")}/models`;
  const headers = { Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const timeoutController = new AbortController();
  const timeout = setTimeout(() => timeoutController.abort(), FETCH_TIMEOUT_MS);
  const onAbort = () => timeoutController.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: timeoutController.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    const payload = await response.json();
    const raw = extractRawModels(payload);
    const seen = new Set();
    const models = [];
    for (const item of raw) {
      const model = buildModelInfo(item);
      if (!model || seen.has(model.id)) continue;
      seen.add(model.id);
      models.push(model);
    }
    return models;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function probeModel(baseURL, apiKey, modelID, signal) {
  const url = `${baseURL.replace(/\/+$/, "")}/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    Accept: "text/event-stream, application/json",
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const timeoutController = new AbortController();
  const timeout = setTimeout(() => timeoutController.abort(), PROBE_TIMEOUT_MS);
  const onAbort = () => timeoutController.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  const checkedAt = Date.now();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: modelID,
        messages: [{ role: "user", content: "Reply with: ok" }],
        stream: true,
      }),
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const text = await response.text();
        const parsed = JSON.parse(text);
        const msg = parsed?.error?.message || parsed?.error || parsed?.message;
        if (typeof msg === "string" && msg.trim()) {
          detail = `HTTP ${response.status}: ${msg.trim().slice(0, 160)}`;
        }
      } catch {
        // ignore body parse failure
      }
      const isPermanentHttp = [400, 401, 403, 404, 410, 422].includes(response.status);
      const isPermanentDetail =
        /NOT_FOUND|page not found|404|410|Gone|end of life|pricingUrl|403|401|Unauthorized|ModelProtocolUnsupported|RegionError/i.test(
          detail,
        );
      const transient = !isPermanentHttp && !isPermanentDetail;
      return { ok: transient, transient, status: response.status, error: detail, checkedAt };
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("text/event-stream") && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const data = trimmed.slice(5).trim();
            if (data === "[DONE]") {
              return { ok: true, status: response.status, checkedAt };
            }
            try {
              const evt = JSON.parse(data);
              if (evt?.error) {
                const msg = evt.error?.message || JSON.stringify(evt.error);
                return { ok: false, status: response.status, error: String(msg).slice(0, 160), checkedAt };
              }
              if (Array.isArray(evt?.choices)) {
                return { ok: true, status: response.status, checkedAt };
              }
            } catch {
              // wait for more data
            }
          }
          if (buffer.length > 8192) break;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      return { ok: true, status: response.status, checkedAt };
    }

    const data = await response.json().catch(() => null);
    if (data?.error) {
      const msg = data.error?.message || JSON.stringify(data.error);
      return { ok: false, status: response.status, error: String(msg).slice(0, 160), checkedAt };
    }
    return { ok: true, status: response.status, checkedAt };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isAbort = err?.name === "AbortError" || message.toLowerCase().includes("abort");
    return {
      ok: isAbort,
      transient: isAbort,
      error: isAbort ? "timeout" : message.slice(0, 160),
      checkedAt,
    };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function runPool(items, concurrency, worker, signal) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length && !signal?.aborted) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(workers);
}

const EFFORT_SUFFIXES = ["none", "low", "medium", "high", "xhigh", "max"];
const EFFORT_ORDER = new Map(EFFORT_SUFFIXES.map((s, i) => [s, i]));
const EFFORT_RE = /^(.*)-(none|low|medium|high|xhigh|max)$/;

function groupEffortVariants(models) {
  const byId = new Map(models.map((m) => [m.id, m]));
  const groups = new Map();

  for (const model of models) {
    const match = EFFORT_RE.exec(model.id);
    if (!match) continue;
    const baseId = match[1];
    const effort = match[2];
    let entry = groups.get(baseId);
    if (!entry) {
      entry = { base: byId.get(baseId) || null, efforts: new Map() };
      groups.set(baseId, entry);
    }
    entry.efforts.set(effort, model);
  }

  const consumedIds = new Set();
  const grouped = [];

  for (const [baseId, entry] of groups.entries()) {
    const totalInFamily = (entry.base ? 1 : 0) + entry.efforts.size;
    if (totalInFamily < 2) continue;

    const primary =
      entry.base ||
      entry.efforts.get("medium") ||
      Array.from(entry.efforts.values())[0];

    if (entry.base) consumedIds.add(entry.base.id);
    for (const m of entry.efforts.values()) {
      consumedIds.add(m.id);
    }

    const variants = Array.from(entry.efforts.entries())
      .sort(([a], [b]) => (EFFORT_ORDER.get(a) ?? 99) - (EFFORT_ORDER.get(b) ?? 99))
      .map(([effort, m]) => ({
        id: effort,
        body: { model: m.modelID },
      }));

    grouped.push({
      ...primary,
      id: baseId,
      name: formatDisplayName(baseId),
      variants,
    });
  }

  const result = [];
  const emittedBases = new Set();
  for (const model of models) {
    if (!consumedIds.has(model.id)) {
      result.push(model);
      continue;
    }
    const match = EFFORT_RE.exec(model.id);
    const baseId = match ? match[1] : model.id;
    if (!emittedBases.has(baseId)) {
      emittedBases.add(baseId);
      const groupedModel = grouped.find((g) => g.id === baseId);
      if (groupedModel) result.push(groupedModel);
    }
  }
  return result;
}

export default {
  id: "local.9router-sync",
  async setup(ctx) {
    const registrations = [];
    const controller = new AbortController();

    let latestProviderCfg = null;
    let discoveredModels = [];
    let validationMap = {};
    let quotaState = null;
    const dashboardSession = {};
    let lastQuotaError = null;
    let lastQuotaMissingPassword = false;
    let lastFingerprint = "";
    let syncing = false;
    let validating = false;
    let fetchingQuotas = false;

    function getActiveModels() {
      const valid = discoveredModels.filter((m) => validationMap[m.id]?.ok !== false);
      return groupEffortVariants(valid).map((m) => ({
        ...m,
        name: formatNameWithQuota(m.id, quotaState),
      }));
    }

    function computeFingerprint(models) {
      return JSON.stringify(
        models.map((m) => [
          m.id,
          m.name,
          m.limit?.context,
          m.limit?.output,
          (m.variants || []).map((v) => v.id),
        ]),
      );
    }

    try {
      const [cachedModels, cachedValidation, cachedQuota] = await Promise.all([
        ctx.storage.get(STORAGE_MODELS_KEY),
        ctx.storage.get(STORAGE_VALIDATION_KEY),
        ctx.storage.get(STORAGE_QUOTA_KEY),
      ]);
      if (cachedValidation && typeof cachedValidation === "object") {
        validationMap = cachedValidation;
      }
      if (cachedQuota && typeof cachedQuota === "object") {
        quotaState = cachedQuota;
      }
      if (Array.isArray(cachedModels) && cachedModels.length > 0) {
        discoveredModels = cachedModels.map((m) => ({
          ...m,
          name: formatDisplayName(m.id),
        }));
        lastFingerprint = computeFingerprint(getActiveModels());
      }
    } catch (err) {
      console.warn("[9router-sync] failed to read cached state:", err);
    }

    latestProviderCfg = await resolveProviderConfig(ctx);

    registrations.push(
      await ctx.provider.transform((editor) => {
        const activeModels = getActiveModels();
        if (activeModels.length === 0) return;

        const existing = editor.get(PROVIDER_ID);
        if (existing) {
          const merged = new Map();
          for (const model of activeModels) {
            merged.set(model.id, model);
          }
          for (const [id, manualModel] of existing.models.entries()) {
            merged.set(id, manualModel);
          }
          editor.models.set(PROVIDER_ID, Array.from(merged.values()));
          return;
        }

        const baseURL = latestProviderCfg?.settings?.baseURL;
        if (!baseURL) return;

        editor.add({
          info: {
            id: PROVIDER_ID,
            name: latestProviderCfg?.name || PROVIDER_ID,
            source: "config",
            env: [],
            package: latestProviderCfg?.package || "@opencode/ai/providers/openai-compatible",
            settings: { ...(latestProviderCfg?.settings || {}), baseURL },
            headers: latestProviderCfg?.headers || {},
            integrationID: latestProviderCfg?.integrationID || PROVIDER_ID,
          },
          models: activeModels,
        });
      }),
    );

    async function validateModels({ force = false } = {}) {
      if (validating || controller.signal.aborted) return { ok: false, skipped: true };
      validating = true;
      try {
        const providerCfg = await resolveProviderConfig(ctx);
        if (providerCfg) latestProviderCfg = providerCfg;
        const baseURL = latestProviderCfg?.settings?.baseURL;
        if (typeof baseURL !== "string" || !baseURL.trim()) {
          return { ok: false, error: `Provider ${PROVIDER_ID} has no baseURL` };
        }
        const apiKey = await resolveApiKey(ctx, latestProviderCfg);
        const now = Date.now();

        const toCheck = discoveredModels.filter((m) => {
          if (force) return true;
          const entry = validationMap[m.id];
          if (!entry) return true;
          if (entry.transient) return true;
          return now - (entry.checkedAt || 0) > VALIDATION_TTL_MS;
        });

        if (toCheck.length > 0) {
          await runPool(
            toCheck,
            PROBE_CONCURRENCY,
            async (model) => {
              const res = await probeModel(baseURL, apiKey, model.id, controller.signal);
              validationMap[model.id] = res;
            },
            controller.signal,
          );
          await ctx.storage.set(STORAGE_VALIDATION_KEY, validationMap).catch(() => {});
        }

        const activeModels = getActiveModels();
        const removed = discoveredModels.filter((m) => validationMap[m.id]?.ok === false);
        const fingerprint = computeFingerprint(activeModels);

        if (fingerprint !== lastFingerprint || force) {
          lastFingerprint = fingerprint;
          await ctx.provider.reload();
        }

        return {
          ok: true,
          total: discoveredModels.length,
          working: activeModels.length,
          removed: removed.length,
          checked: toCheck.length,
        };
      } finally {
        validating = false;
      }
    }

    async function refreshQuotas({ force = false } = {}) {
      if (fetchingQuotas || controller.signal.aborted) return { ok: false, skipped: true };
      const providerCfg = latestProviderCfg || (await resolveProviderConfig(ctx));
      if (providerCfg) latestProviderCfg = providerCfg;
      const baseURL = latestProviderCfg?.settings?.baseURL;
      const password = getDashboardPassword(latestProviderCfg);
      if (!baseURL || !password) {
        lastQuotaMissingPassword = !password;
        lastQuotaError = !password
          ? "OPENCODE_9ROUTER_PASSWORD is not set (or providers.VPS.settings.dashboardPassword)"
          : `Provider ${PROVIDER_ID} has no baseURL`;
        return {
          ok: false,
          missingPassword: !password,
          error: lastQuotaError,
        };
      }
      if (
        !force &&
        quotaState?.updatedAt &&
        Date.now() - quotaState.updatedAt < QUOTA_REFRESH_MS
      ) {
        return { ok: true, cached: true, quotaState };
      }

      fetchingQuotas = true;
      try {
        const apiKey = await resolveApiKey(ctx, latestProviderCfg);
        const nextQuota = await fetchQuotasFrom9Router(
          baseURL,
          apiKey,
          password,
          dashboardSession,
          controller.signal,
        );
        quotaState = nextQuota;
        lastQuotaError = nextQuota.failures ? `Не удалось получить квоты: ${nextQuota.failures} подключений` : null;
        lastQuotaMissingPassword = false;
        await ctx.storage.set(STORAGE_QUOTA_KEY, nextQuota).catch(() => {});

        const fingerprint = computeFingerprint(getActiveModels());
        if (fingerprint !== lastFingerprint) {
          lastFingerprint = fingerprint;
          await ctx.provider.reload();
        }
        return { ok: true, quotaState: nextQuota };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        lastQuotaError = message;
        lastQuotaMissingPassword = false;
        console.warn(`[9router-sync] quota refresh failed: ${message}`);
        return { ok: false, error: message };
      } finally {
        fetchingQuotas = false;
      }
    }

    async function sync(reason, { validate = false, forceValidate = false } = {}) {
      if (syncing || controller.signal.aborted) return { ok: false, skipped: true };
      syncing = true;
      try {
        const providerCfg = await resolveProviderConfig(ctx);
        if (providerCfg) latestProviderCfg = providerCfg;

        const baseURL = latestProviderCfg?.settings?.baseURL;
        if (typeof baseURL !== "string" || !baseURL.trim()) {
          return { ok: false, error: `Provider ${PROVIDER_ID} has no baseURL` };
        }

        const apiKey = await resolveApiKey(ctx, latestProviderCfg);
        const models = await fetchModelsFrom9Router(baseURL, apiKey, controller.signal);

        if (models.length === 0) {
          return { ok: false, error: "9Router returned 0 models" };
        }

        discoveredModels = models;
        await ctx.storage.set(STORAGE_MODELS_KEY, models).catch(() => {});

        const activeModels = getActiveModels();
        const fingerprint = computeFingerprint(activeModels);

        if (fingerprint !== lastFingerprint) {
          lastFingerprint = fingerprint;
          await ctx.provider.reload();
        } else if (reason === "manual") {
          await ctx.provider.reload();
        }

        if (validate || forceValidate) {
          void validateModels({ force: forceValidate });
        }
        if (reason !== "interval") void refreshQuotas({ force: reason === "manual" });

        return { ok: true, count: activeModels.length, totalRaw: models.length };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[9router-sync] sync failed (${reason}): ${message}`);
        return { ok: false, error: message };
      } finally {
        syncing = false;
      }
    }

    registrations.push(
      await ctx.command.transform((editor) => {
        editor.add({
          name: "9router-sync",
          description: `Sync models from 9Router for provider ${PROVIDER_ID}`,
          execute: async ({ sessionID }) => {
            const result = await sync("manual", { validate: true });
            const text = result.ok
              ? `9Router sync complete: ${result.count} active models loaded for ${PROVIDER_ID} (background validation running for new models).`
              : `9Router sync failed: ${result.error || "unknown error"}.`;
            await ctx.session.synthetic({ sessionID, text });
          },
        });
        editor.add({
          name: "9router-validate",
          description: `Validate all 9Router models for provider ${PROVIDER_ID} and hide broken ones`,
          execute: async ({ sessionID }) => {
            await sync("validate");
            const res = await validateModels({ force: true });
            const text = res.ok
              ? `9Router validation complete: ${res.working}/${res.total} working, ${res.removed} broken models hidden.`
              : `9Router validation failed: ${res.error || "unknown error"}.`;
            await ctx.session.synthetic({ sessionID, text });
          },
        });
        editor.add({
          name: "9router-quota",
          description: `Show remaining provider quotas from 9Router for ${PROVIDER_ID}`,
          execute: async ({ sessionID }) => {
            const res = await refreshQuotas({ force: true });
            if (!res.ok) {
              await ctx.session.synthetic({
                sessionID,
                text: `9Router quota check failed: ${res.error || "unknown error"}.`,
              });
              return;
            }
            const formatQuotaItem = (q) => {
              const label = q.label || getQuotaWindowLabel(q.key);
              const parts = [];
              if (q.isCreditBalance && q.creditBadge) {
                parts.push(`**${label}**: ${q.creditBadge} left`);
              } else if (q.unlimited) {
                parts.push(`**${label}**: ∞`);
              } else {
                parts.push(`**${label}**: ${q.pct}% left`);
              }
              const used = formatQuotaNumber(q.used);
              const total = formatQuotaNumber(q.total);
              if (used !== null && total !== null) {
                parts.push(`(${used} / ${total})`);
              }
              const countdown = formatResetCountdown(q.resetAt);
              if (countdown) parts.push(`resets in ${countdown}`);
              return parts.join(" ");
            };
            const byProvider = res.quotaState?.byProvider || {};
            const lines = [];
            for (const [prov, accounts] of Object.entries(byProvider)) {
              for (const acc of accounts) {
                const items = acc.quotas.map(formatQuotaItem).join("; ");
                lines.push(`- **${prov}** (${acc.label}): ${items}`);
              }
            }
            const text =
              lines.length > 0
                ? `**9Router Quotas (${PROVIDER_ID}):**\n${lines.join("\n")}`
                : `9Router returned no active OAuth quota data for ${PROVIDER_ID}.`;
            await ctx.session.synthetic({ sessionID, text });
          },
        });
      }),
    );

    try {
      if (ctx.rpc && typeof ctx.rpc.register === "function") {
        const rpcModule = await import("@opencode/plugin/rpc");
        const Rpc = rpcModule?.Rpc || rpcModule?.default || rpcModule;
        if (Rpc && typeof Rpc.define === "function") {
          const quotaRpc = Rpc.define({
            id: QUOTA_RPC_ID,
            methods: {
              state: { input: QUOTA_RPC_INPUT_SCHEMA, output: QUOTA_RPC_OUTPUT_SCHEMA },
              refresh: { input: QUOTA_RPC_INPUT_SCHEMA, output: QUOTA_RPC_OUTPUT_SCHEMA },
            },
            events: {},
          });
          const buildQuotaRpcPayload = (ok, error = lastQuotaError) => ({
            ok: Boolean(ok),
            updatedAt: typeof quotaState?.updatedAt === "number" ? quotaState.updatedAt : null,
            byProvider:
              quotaState?.byProvider && typeof quotaState.byProvider === "object"
                ? quotaState.byProvider
                : {},
            error: error ?? null,
            missingPassword: Boolean(lastQuotaMissingPassword),
          });
          const quotaRpcRegistration = await ctx.rpc.register(quotaRpc, {
            state: async () => buildQuotaRpcPayload(true),
            refresh: async () => {
              const res = await refreshQuotas({ force: true });
              return buildQuotaRpcPayload(Boolean(res.ok), lastQuotaError);
            },
          });
          if (quotaRpcRegistration && typeof quotaRpcRegistration.dispose === "function") {
            registrations.push(quotaRpcRegistration);
          }
        }
      }
    } catch (err) {
      console.warn(
        `[9router-sync] quota RPC registration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    void sync("startup", { validate: true });
    const quotaTimer = setInterval(() => void refreshQuotas({ force: true }), QUOTA_REFRESH_MS);

    const timer = setInterval(() => {
      void sync("interval", { validate: true });
    }, REFRESH_INTERVAL_MS);

    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["credential.updated", "credential.switched", "config.updated"],
          signal: controller.signal,
        })) {
          void sync(event.type, { validate: true });
        }
      } catch {
        // Subscription aborted on unload
      }
    })();

    return async () => {
      controller.abort();
      clearInterval(timer);
      clearInterval(quotaTimer);
      for (const registration of registrations) {
        await registration.dispose();
      }
    };
  },
};

export {
  computeQuotaPercent,
  formatCreditBadge,
  formatNameWithQuota,
  formatQuotaNumber,
  formatResetCountdown,
  getQuotaBadgeForModel,
  getQuotaWindowLabel,
  mergeCookieHeaders,
};
