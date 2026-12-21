import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const calls = [];
const account = (label, session, weekly) => ({ label, quotas: [
  { key: "session", pct: session, used: 100 - session, total: 100 },
  { key: "weekly", pct: weekly, used: 100 - weekly, total: 100 },
] });
const output = { byProvider: { codex: [account("a", 99, 60), account("b", 0, 87)] } };
const ui = new Proxy({}, { get: (_, kind) => (props, children) => ({kind, props, children}) });
let slot, dispose, poll, panel, pending;
const delayed = [];
const module = {};
runInNewContext(readFileSync(new URL("../gui/9router-quota/init.js", import.meta.url), "utf8"), {
  module,
  require: name => name === "@opencode/ui" ? ui : { defineWindow: setup => setup },
  task: { spawn: fn => { if (!poll) poll = fn; else pending = fn(); },
    delay: (_, fn) => delayed.push(fn), wait: () => { dispose(); } },
});
module.exports({
  GetService: () => ({ RpcAsync: async (id, method) => {
    calls.push([id, method]);
    return { ok: true, json: { output } };
  } }),
  CreateSignal: () => ({ Fire() {}, Version: () => 1 }),
  Disposing: { Connect: fn => { dispose = fn; } },
  AddSlot: spec => {
    if (spec.at === "window.overlay") panel = spec;
    else slot = spec;
    return { Refresh() {} };
  },
});
assert.equal(slot.at, "titlebar.end");
const view = { Memo: (_, __, build) => build(), Handler: fn => fn };
const root = slot.render(view);
root.props.key = "desktop-slot-root";
const trigger = root.children[0].props;
const overlay = () => panel.render(view, { width: 1280 });
assert.equal(overlay(), null);
trigger.onHover({ entered: true });
await pending;
trigger.onHover({ entered: false });
const card = overlay().children[0].props;
card.onHover({ entered: true });
delayed.shift()();
assert.ok(overlay());
card.onHover({ entered: false });
delayed.shift()();
assert.equal(overlay(), null);
trigger.onHover({ entered: true });
const hoverRequest = pending;
trigger.onPress();
await hoverRequest;
trigger.onHover({ entered: false });
assert.equal(delayed.length, 0);
assert.ok(overlay());
trigger.onPress();
assert.equal(overlay(), null);
trigger.onHover({ entered: true });
await pending;
await poll();
assert.deepEqual(calls, ["state", "state", "refresh", "state", "state"].map(method => ["ninerouter-quota", method]));
const cards = overlay().children[0].children.slice(1, -1);
assert.equal(cards.length, 2);
const rows = Array.from(cards, card => Array.from(card.children[2].children, row => {
  const [dot, label, meter] = row.children;
  const [bar, stats] = meter.children;
  const [amounts, , remaining] = stats.children;
  assert.equal(remaining.props, `${bar.props.value}%`);
  assert.equal(remaining.children.color, dot.props.fill);
  assert.equal(bar.kind, "progressBar");
  return [label.props, bar.props.value, amounts.props];
}));
assert.deepEqual(rows, [
  [["5h", 99, "1 / 100"], ["Weekly", 60, "40 / 100"]],
  [["5h", 0, "100 / 100"], ["Weekly", 87, "13 / 100"]],
]);
console.log("GUI mock: hover card, account rows and refresh passed");
