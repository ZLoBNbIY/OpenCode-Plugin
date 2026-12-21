// 9Router quota pill for the OpenCode Desktop titlebar.
// Hovering the pill shows each account's quota windows (5h, Weekly, Credits) as progress
// bars, mirroring the 9Router dashboard. Data comes from the local server plugin
// 9router-sync.js over the "ninerouter-quota" RPC.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const RPC_ID = "ninerouter-quota";
const POLL_SECONDS = 30;

const PROVIDER_NAMES = {
  codex: "OpenAI Codex",
  kiro: "Kiro AI",
  antigravity: "Antigravity",
  claude: "Claude",
  github: "GitHub Copilot",
  "gemini-cli": "Gemini CLI",
  qwen: "Qwen",
  iflow: "iFlow",
  kimi: "Kimi",
  cursor: "Cursor",
  deepseek: "DeepSeek",
  opencode: "OpenCode",
};

const WINDOW_LABELS = {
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

function providerName(key) {
  const raw = String(key || "");
  if (PROVIDER_NAMES[raw]) return PROVIDER_NAMES[raw];
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "Provider";
}

function windowLabel(q) {
  if (q && typeof q.label === "string" && q.label.trim()) return q.label.trim();
  const raw = String((q && q.key) || "").trim();
  if (!raw) return "Quota";
  const mapped = WINDOW_LABELS[raw.toLowerCase()];
  if (mapped) return mapped;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function quotaPercent(q) {
  if (!q || typeof q !== "object") return null;
  if (typeof q.pct === "number" && Number.isFinite(q.pct)) {
    return Math.max(0, Math.min(100, Math.round(q.pct)));
  }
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

function quotaTone(q, pct) {
  if (q && q.unlimited) return "neutral";
  if (pct === null) return "neutral";
  if (pct >= 50) return "success";
  if (pct >= 20) return "warning";
  return "danger";
}

function formatNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(2)));
}

function formatCountdown(resetAt, now) {
  if (resetAt === null || resetAt === undefined || resetAt === "") return null;
  const ts = typeof resetAt === "number" ? resetAt : Date.parse(String(resetAt));
  if (!Number.isFinite(ts)) return null;
  const diffMs = ts - now;
  if (diffMs <= 0) return "now";
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}д ${hours}ч ${minutes}м`;
  if (hours > 0) return `${hours}ч ${minutes}м`;
  return minutes ? `${minutes}м` : "< 1 мин";
}

function formatUpdated(updatedAt, now) {
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  const ageMinutes = Math.max(0, Math.floor((now - updatedAt) / 60000));
  if (ageMinutes < 1) return "обновлено только что";
  if (ageMinutes < 60) return `обновлено ${ageMinutes} мин назад`;
  const ageHours = Math.floor(ageMinutes / 60);
  if (ageHours < 24) return `обновлено ${ageHours} ч назад`;
  return `обновлено ${Math.floor(ageHours / 24)} дн назад`;
}

function compact(items) {
  return items.filter((item) => item !== null && item !== undefined && item !== false);
}

function providerIcon(key) {
  const white = ui.hex("#ffffff");
  if (key === "codex" || key === "kiro") {
    const codex = key === "codex";
    return ui.canvas({ w: 32, h: 32, viewBox: [32, 32], shapes: [
      { kind: "rect", rect: [0, 0, 32, 32], radius: 8, fill: ui.hex(codex ? "#111318" : "#8047EC") },
      ...(codex ? [
        { kind: "path", d: "M8 10 L14 16 L8 22 M16 22 H24", stroke: white, strokeWidth: 2.4 },
      ] : [
        { kind: "path", d: "M7 25 V15 C7 2 25 2 25 15 V24 L21 22 L18 25 L15 22 L11 25 L9 23 Z", fill: white },
        { kind: "rect", rect: [14, 12, 2, 5], radius: 1, fill: ui.hex("#392356") },
        { kind: "rect", rect: [19, 12, 2, 5], radius: 1, fill: ui.hex("#392356") },
      ]),
    ] });
  }
  return ui.row({ w: 32, h: 32, radius: 8, center: true, fill: ui.hex("#375FAE") }, [
    ui.text(providerName(key).slice(0, 1), { color: white, size: 16, weight: "bold" }),
  ]);
}

function buildQuotaRow(q, now, labelWidth) {
  const pct = quotaPercent(q);
  const label = windowLabel(q);
  const tone = quotaTone(q, pct);
  const value = q && q.unlimited ? 100 : pct === null ? 0 : pct;
  const usedText = formatNumber(q && q.used);
  const totalText = formatNumber(q && q.total);
  const amounts = usedText !== null && totalText !== null ? `${usedText} / ${totalText}` : "–";
  const creditBadge = q && q.isCreditBalance && q.creditBadge ? String(q.creditBadge) : null;
  const pctText = creditBadge || (q && q.unlimited ? "∞" : pct === null ? "–" : `${pct}%`);
  const countdown = formatCountdown(q && q.resetAt, now);
  const color = tone === "neutral" ? "text-weak" : `status-${tone}`;
  return ui.row({ key: `quota:${q.key || label}`, w: "full", align: "center", gap: 9 }, [
    ui.box({ w: 8, h: 8, radius: 4, fill: color }),
    ui.text(label, { w: labelWidth, size: 12, weight: "medium", truncate: true, help: label }),
    ui.col({ grow: 1, gap: 3, align: "stretch" }, [
      ui.progressBar({ value, max: 100, tone, height: 3, w: "full", label: `${label}: ${pctText}` }),
      ui.row({ w: "full", align: "center" }, [
        ui.text(amounts, { size: 11, tabular: true, color: "text-weak" }),
        ui.spacer(),
        ui.text(pctText, { size: 11, tabular: true, weight: "semibold", color }),
      ]),
    ]),
    ui.text(countdown === "now" ? "ожидается" : countdown ? `через ${countdown}` : "—", {
      w: 104, size: 11, tabular: true, noWrap: true, textAlign: "end",
    }),
  ]);
}

function buildAccountCard(providerKey, account, index, now) {
  const quotas = Array.isArray(account && account.quotas) ? account.quotas : [];
  const header = compact([
    providerIcon(providerKey),
    ui.col({ grow: 1, shrink: true, gap: 1 }, [
      ui.text(providerName(providerKey), { size: 13, weight: "semibold" }),
      ui.text(String(account.label || ""), { size: 11, color: "text-weak", truncate: true, noWrap: true }),
    ]),
    account.plan ? ui.badge({ text: String(account.plan).toUpperCase(), variant: "subtle" }) : null,
  ]);
  const labelWidth = quotas.some(q => windowLabel(q).length > 9) ? 136 : 64;
  const rows = quotas.map(q => buildQuotaRow(q, now, labelWidth));
  return ui.col(
    {
      key: `account:${providerKey}:${(account && account.connectionId) || index}`,
      w: "full", align: "stretch",
      fill: "surface-1",
      radius: 12,
      border: "border-weak",
    },
    [ui.row({ align: "center", gap: 10, px: 12, py: 9 }, header),
      ui.divider({ color: "border-weak" }), ui.col({ gap: 8, px: 12, py: 10 }, rows)],
  );
}

function buildQuotaCard(view, state, onHover, close) {
  const { data, error: requestError } = state;
  const now = Date.now();
  const byProvider =
    data && data.byProvider && typeof data.byProvider === "object" ? data.byProvider : {};
  const children = [];

  const header = [ui.text("Квоты 9Router", { size: 14, weight: "semibold" })];
  const updatedText = formatUpdated(data && data.updatedAt, now);
  if (updatedText) {
    header.push(ui.spacer());
    header.push(ui.text(updatedText, { size: 11, color: "text-weak" }));
  }
  children.push(ui.row({ align: "center", gap: 6 }, header));

  let accountCount = 0;
  for (const [providerKey, accounts] of Object.entries(byProvider)) {
    if (!Array.isArray(accounts)) continue;
    accounts.forEach((account, index) => {
      if (!account || !Array.isArray(account.quotas) || account.quotas.length === 0) return;
      accountCount += 1;
      children.push(buildAccountCard(providerKey, account, index, now));
    });
  }

  const message = requestError || (data && data.error) || null;
  if (accountCount === 0) {
    children.push(
      ui.col({ fill: "surface-1", radius: 8, pad: 10, gap: 4 }, [
        ui.text(message ? String(message) : "Нет данных о квотах", {
          size: 12,
          color: message ? "status-danger" : "text-weak",
          wrap: true,
        }),
      ]),
    );
  } else if (message) {
    children.push(ui.text(String(message), { size: 11, color: "status-danger", wrap: true }));
  }

  children.push(ui.row({ align: "center", gap: 8 }, [
    ui.text("Использовано / лимит", { size: 11, color: "text-weak" }),
    ui.spacer(),
    ui.button({ text: "Обновить", size: "small", loading: state.loading,
      onPress: view.Handler(() => state.refresh(true)) }),
    ui.button({ text: "Закрыть", size: "small", onPress: view.Handler(close) }),
  ]));
  return ui.col({ key: "quota-card", w: "full", align: "stretch", pad: 12, gap: 10, maxH: 570, scrollY: true,
    onHover: view.Handler(onHover) }, children);
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const changed = ctx.CreateSignal();
  const state = {
    data: null,
    error: null,
    loading: false,
    disposed: false,
    refresh: null,
  };

  let visible = false;
  let pinned = false;
  const inside = new Set();
  let hoverVersion = 0;
  function setVisible(next) {
    if (visible === next) return;
    visible = next;
    if (!visible) inside.delete("card");
    panel.Refresh();
  }
  function hover(target, event) {
    if (event.entered) {
      inside.add(target);
      hoverVersion++;
      if (!visible) {
        setVisible(true);
        task.spawn(() => state.refresh(false));
      }
      return;
    }
    if (!inside.delete(target) || inside.size || pinned) return;
    const version = ++hoverVersion;
    // Let the pointer cross the gap between the titlebar and the card.
    task.delay(0.35, () => {
      if (!state.disposed && version === hoverVersion && !pinned && !inside.size) {
        setVisible(false);
      }
    });
  }
  function close() {
    hoverVersion++;
    pinned = false;
    setVisible(false);
  }
  function press() {
    if (pinned) return close();
    hoverVersion++;
    pinned = true;
    setVisible(true);
    task.spawn(() => state.refresh(true));
  }
  // An overlay leaves pointer focus on the titlebar while the preview is open.
  const panel = ctx.AddSlot({ id: "quota-details", at: "window.overlay",
    render: (view, props) => {
      if (!visible) return null;
      return ui.box({ pin: { top: 44, right: 12 }, w: Math.min(536, (props.width || 560) - 24),
        fill: "bg-base", radius: 16, border: "border-weak", clip: true,
      }, [buildQuotaCard(view, state, event => hover("card", event), close)]);
    },
  });

  let refreshQueued = false;
  state.refresh = async (force) => {
    if (state.disposed) return;
    if (state.loading) {
      if (force) refreshQueued = true;
      return;
    }
    state.loading = true;
    if (force) panel.Refresh();
    try {
      const res = await Server.RpcAsync(RPC_ID, force ? "refresh" : "state", {});
      if (res && res.ok && res.json && typeof res.json === "object") {
        const payload =
          res.json.output && typeof res.json.output === "object" ? res.json.output : res.json;
        state.data = payload;
        state.error = payload && payload.error ? String(payload.error) : null;
      } else {
        const detail =
          res &&
          ((res.json && (res.json.message || res.json._tag)) || res.error || res.text);
        state.error = detail ? String(detail) : "9Router quota RPC failed";
      }
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err);
    } finally {
      state.loading = false;
      if (!state.disposed) {
        changed.Fire();
        if (visible) panel.Refresh();
        if (refreshQueued) {
          refreshQueued = false;
          await state.refresh(true);
        }
      }
    }
  };

  const poll = async () => {
    while (!state.disposed) {
      await state.refresh(false);
      if (state.disposed) break;
      await task.wait(POLL_SECONDS);
    }
  };

  ctx.Disposing.Connect(() => {
    state.disposed = true;
  });

  ctx.AddSlot({
    id: "quota-pill",
    at: "titlebar.end",
    render: view => ui.row({ align: "center" }, [
      ui.row({
        key: "quota-trigger", align: "center", px: 10, h: 26, radius: 13,
        fill: "surface-1", hover: "border-weak", focusable: true,
        onHover: view.Handler(event => hover("trigger", event)), onPress: view.Handler(press),
      }, [ui.text(state.error ? "9Router !" : "9Router", { size: 12, weight: "medium" })]),
    ]),
  });

  task.spawn(poll);
});
