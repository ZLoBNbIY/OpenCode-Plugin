import assert from "node:assert/strict";
import {
  computeQuotaPercent, formatCreditBadge, formatDisplayName, formatQuotaNumber,
  formatResetCountdown, getQuotaWindowLabel, mergeCookieHeaders,
} from "../9router-sync.js";

assert.equal(formatDisplayName("cx/gpt-5.1-codex"), "GPT 5.1 Codex (Codex)");
assert.equal(formatDisplayName("kr/claude-sonnet-4.5"), "Claude Sonnet 4.5 (Kiro)");
assert.equal(getQuotaWindowLabel("session"), "5h");
assert.equal(getQuotaWindowLabel("weekly"), "Weekly");
assert.equal(getQuotaWindowLabel("credit"), "Credits");
assert.equal(getQuotaWindowLabel("spark"), "Spark");
assert.equal(getQuotaWindowLabel("custom_window"), "Custom_window");
assert.equal(getQuotaWindowLabel(""), "Quota");
assert.equal(getQuotaWindowLabel(undefined), "Quota");

assert.equal(computeQuotaPercent({ used: 2, total: 100, remaining: 98 }), 98);
assert.equal(computeQuotaPercent({ used: 45.8, total: 50 }), 8);
assert.equal(computeQuotaPercent({ unlimited: true }), 100);
assert.equal(computeQuotaPercent({ remainingPercentage: 150 }), 100);
assert.equal(computeQuotaPercent({ remainingPercentage: -5 }), 0);
assert.equal(computeQuotaPercent({}), null);
assert.equal(computeQuotaPercent(null), null);
assert.equal(formatCreditBadge({ isCreditBalance: true, currency: "USD", total: 10, used: 6.5 }), "$3.50");

const now = Date.parse("2026-12-21T09:00:00.000Z");
assert.equal(formatResetCountdown("2026-12-21T14:00:00.000Z", now), "5h 0m");
assert.equal(formatResetCountdown("2026-12-27T09:00:00.000Z", now), "6d 0h 0m");
assert.equal(formatResetCountdown("2026-12-21T09:45:30.000Z", now), "45m");
assert.equal(formatResetCountdown("2026-12-21T08:59:00.000Z", now), "now");
assert.equal(formatResetCountdown("not-a-date", now), null);
assert.equal(formatResetCountdown(null, now), null);
assert.equal(formatQuotaNumber(45.8), "45.8");
assert.equal(formatQuotaNumber(4.200000000000003), "4.2");
assert.equal(formatQuotaNumber(0), "0");
assert.equal(formatQuotaNumber(null), null);
assert.equal(formatQuotaNumber(Number.NaN), null);
assert.equal(mergeCookieHeaders("r9_gate=abc", "auth_token=xyz"), "r9_gate=abc; auth_token=xyz");
assert.equal(mergeCookieHeaders("a=1; b=2", "b=3"), "a=1; b=3");
assert.equal(mergeCookieHeaders("", undefined), "");
console.log("Model names and quota helpers passed");
