// Pure-logic self test for the quota helpers in 9router-sync.js.
// Run with: node tests/quota-selftest.mjs  (or: bun tests/quota-selftest.mjs)

import assert from "node:assert/strict";
import {
  computeQuotaPercent,
  formatNameWithQuota,
  formatQuotaNumber,
  formatResetCountdown,
  getQuotaBadgeForModel,
  getQuotaWindowLabel,
  mergeCookieHeaders,
} from "../9router-sync.js";

const NOW = Date.parse("2026-12-21T09:00:00.000Z");

const quota = (key, label, pct, used, total, resetAt, extra = {}) => ({
  key,
  label,
  pct,
  used,
  total,
  remaining: pct === null ? null : Math.round((total * pct) / 100),
  creditBadge: null,
  isCreditBalance: false,
  unlimited: false,
  resetAt,
  ...extra,
});

// Shape returned by GET /api/usage/<id> for the deployment this plugin targets.
const realQuotaState = {
  updatedAt: NOW,
  byProvider: {
    codex: [
      {
        connectionId: "codex-a",
        label: "first@example.org",
        plan: "plus",
        quotas: [
          quota("session", "5h", 98, 2, 100, "2026-12-21T10:51:07.000Z"),
          quota("weekly", "Weekly", 80, 20, 100, "2026-12-27T08:10:41.000Z"),
        ],
      },
      {
        connectionId: "codex-b",
        label: "second@example.org",
        plan: "plus",
        quotas: [
          quota("session", "5h", 99, 1, 100, "2026-12-21T10:51:26.000Z"),
          quota("weekly", "Weekly", 87, 13, 100, "2026-12-27T08:10:52.000Z"),
        ],
      },
    ],
    kiro: [
      {
        connectionId: "kiro-a",
        label: "Account 1",
        plan: "KIRO FREE",
        quotas: [quota("credit", "Credits", 8, 45.8, 50, "2027-01-01T00:00:00.000Z")],
      },
    ],
  },
};

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("window labels are mapped per window, not merged", () => {
  assert.equal(getQuotaWindowLabel("session"), "5h");
  assert.equal(getQuotaWindowLabel("weekly"), "Weekly");
  assert.equal(getQuotaWindowLabel("credit"), "Credits");
  assert.equal(getQuotaWindowLabel("spark"), "Spark");
  assert.equal(getQuotaWindowLabel("custom_window"), "Custom_window");
  assert.equal(getQuotaWindowLabel(""), "Quota");
  assert.equal(getQuotaWindowLabel(undefined), "Quota");
});

test("computeQuotaPercent handles remaining/used/unlimited/invalid", () => {
  assert.equal(computeQuotaPercent({ used: 2, total: 100, remaining: 98 }), 98);
  assert.equal(computeQuotaPercent({ used: 45.8, total: 50 }), 8);
  assert.equal(computeQuotaPercent({ unlimited: true }), 100);
  assert.equal(computeQuotaPercent({ remainingPercentage: 150 }), 100);
  assert.equal(computeQuotaPercent({ remainingPercentage: -5 }), 0);
  assert.equal(computeQuotaPercent({}), null);
  assert.equal(computeQuotaPercent(null), null);
});

test("reset countdown matches the 9Router dashboard wording", () => {
  assert.equal(formatResetCountdown("2026-12-21T14:00:00.000Z", NOW), "5h 0m");
  assert.equal(formatResetCountdown("2026-12-27T09:00:00.000Z", NOW), "6d 0h 0m");
  assert.equal(formatResetCountdown("2026-12-28T09:00:00.000Z", NOW), "7d 0h 0m");
  assert.equal(formatResetCountdown("2026-12-21T09:45:30.000Z", NOW), "45m");
  assert.equal(formatResetCountdown("2026-12-21T08:59:00.000Z", NOW), "now");
  assert.equal(formatResetCountdown("not-a-date", NOW), null);
  assert.equal(formatResetCountdown(null, NOW), null);
});

test("quota numbers are trimmed to two decimals", () => {
  assert.equal(formatQuotaNumber(45.8), "45.8");
  assert.equal(formatQuotaNumber(4.200000000000003), "4.2");
  assert.equal(formatQuotaNumber(2), "2");
  assert.equal(formatQuotaNumber(0), "0");
  assert.equal(formatQuotaNumber(null), null);
  assert.equal(formatQuotaNumber(Number.NaN), null);
});

test("cookie headers merge gate + session cookies", () => {
  assert.equal(mergeCookieHeaders("r9_gate=abc", "auth_token=xyz"), "r9_gate=abc; auth_token=xyz");
  assert.equal(mergeCookieHeaders("a=1; b=2", "b=3"), "a=1; b=3");
  assert.equal(mergeCookieHeaders("", undefined), "");
});

test("model badge shows every window separately (no 5h/weekly mixing)", () => {
  const badge = getQuotaBadgeForModel("cx/gpt-5.1-codex", realQuotaState);
  assert.equal(badge, "5h 98–99% · Weekly 80–87%");
});

test("credit window keeps its own label", () => {
  assert.equal(getQuotaBadgeForModel("kr/claude-sonnet-4.5", realQuotaState), "Credits 8%");
});

test("unknown provider or empty state yields no badge", () => {
  assert.equal(getQuotaBadgeForModel("zz/some-model", realQuotaState), null);
  assert.equal(getQuotaBadgeForModel("cx/gpt-5.1-codex", null), null);
  assert.equal(getQuotaBadgeForModel("cx/gpt-5.1-codex", { byProvider: {} }), null);
  assert.equal(getQuotaBadgeForModel("no-slash", realQuotaState), null);
});

test("model-specific limits do not hide shared windows", () => {
  const state = { byProvider: { codex: [{ quotas: [
    {key:"session", pct:0}, {key:"weekly", pct:80}, {key:"spark", pct:12},
  ] }] } };
  assert.equal(getQuotaBadgeForModel("cx/gpt", state), "5h 0% · Weekly 80%");
  assert.equal(getQuotaBadgeForModel("cx/gpt-spark", state), "5h 0% · Weekly 80% · Spark 12%");
});

test("cached quota entries without labels still render from their key", () => {
  const legacyState = {
    updatedAt: NOW,
    byProvider: {
      codex: [
        {
          connectionId: "a",
          label: "a@example.com",
          plan: "plus",
          quotas: [
            { key: "session", pct: 98, creditBadge: null, isCreditBalance: false, unlimited: false, resetAt: null },
            { key: "weekly", pct: 80, creditBadge: null, isCreditBalance: false, unlimited: false, resetAt: null },
          ],
        },
      ],
    },
  };
  assert.equal(getQuotaBadgeForModel("cx/gpt-5.1-codex", legacyState), "5h 98% · Weekly 80%");
});

test("unlimited is only shown as infinity when every account is unlimited", () => {
  const state = (bothUnlimited) => ({
    updatedAt: NOW,
    byProvider: {
      codex: [
        {
          connectionId: "a",
          label: "a",
          plan: "plus",
          quotas: [quota("session", "5h", 100, 0, 100, null, { unlimited: true })],
        },
        {
          connectionId: "b",
          label: "b",
          plan: "plus",
          quotas: [quota("session", "5h", bothUnlimited ? 100 : 99, 0, 100, null, { unlimited: bothUnlimited })],
        },
      ],
    },
  });
  assert.equal(getQuotaBadgeForModel("cx/gpt-5.1-codex", state(true)), "5h ∞");
  assert.equal(getQuotaBadgeForModel("cx/gpt-5.1-codex", state(false)), "5h 99%/∞");
});

test("credit balance entries show their currency badge", () => {
  const state = {
    updatedAt: NOW,
    byProvider: {
      codex: [
        {
          connectionId: "a",
          label: "a",
          plan: "plus",
          quotas: [
            quota("credit", "Credits", 90, 1, 10, null, {
              isCreditBalance: true,
              creditBadge: "$3.50",
            }),
            quota("weekly", "Weekly", 80, 20, 100, null),
          ],
        },
      ],
    },
  };
  assert.equal(getQuotaBadgeForModel("cx/gpt-5.1-codex", state), "Credits $3.50 · Weekly 80%");
});

test("formatNameWithQuota appends labelled windows to the model name", () => {
  assert.equal(
    formatNameWithQuota("cx/gpt-5.1-codex", realQuotaState),
    "GPT 5.1 Codex (Codex · 5h 98–99% · Weekly 80–87%)",
  );
  assert.match(formatNameWithQuota("kr/claude-sonnet-4.5", realQuotaState), /\(Kiro · Credits 8%\)$/);
  assert.equal(formatNameWithQuota("cx/gpt-5.1-codex", null), "GPT 5.1 Codex (Codex)");
});

export function runQuotaSelftest() {
  let failed = 0;
  const messages = [];
  for (const { name, fn } of tests) {
    try {
      fn();
      messages.push(`ok - ${name}`);
    } catch (err) {
      failed += 1;
      messages.push(`not ok - ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  messages.push(`${tests.length - failed}/${tests.length} passed`);
  return { passed: tests.length - failed, total: tests.length, failed, messages };
}

{
  const report = runQuotaSelftest();
  for (const line of report.messages) {
    if (line.startsWith("not ok")) console.error(line);
    else console.log(line);
  }
  if (report.failed > 0) {
    throw new Error(`quota selftest: ${report.failed} of ${report.total} failed`);
  }
}
