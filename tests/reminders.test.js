const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const r = require("../reminders");

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nibras-reminders-"));
  return path.join(dir, "nibras-reminders.json");
}

test("adds, saves, and loads a reminder", () => {
  const file = tempFile();
  const state = r.defaultState();
  const now = Date.parse("2026-12-03T10:00:00Z");
  const item = r.addReminder(state, {
    at: "2026-12-04T06:30:00+02:00",
    text: "أيقظني",
    kind: "wake",
    now,
  });
  r.saveState(file, state);
  const loaded = r.loadState(file);
  assert.equal(loaded.reminders.length, 1);
  assert.equal(loaded.reminders[0].id, item.id);
  assert.equal(loaded.reminders[0].kind, "wake");
  assert.equal(loaded.reminders[0].fired, false);
});

test("rejects past and empty reminders", () => {
  const state = r.defaultState();
  const now = Date.parse("2026-12-03T10:00:00Z");
  assert.throws(() => r.addReminder(state, { at: "2026-12-02T10:00:00Z", text: "x", now }));
  assert.throws(() => r.addReminder(state, { at: "2026-12-04T10:00:00Z", text: " ", now }));
});

test("collectDue separates due from late reminders", () => {
  const state = r.defaultState();
  const createdAt = Date.parse("2026-12-03T07:00:00Z");
  const now = Date.parse("2026-12-03T10:00:00Z");
  r.addReminder(state, { at: "2026-12-03T09:55:00Z", text: "a", now: createdAt });
  r.addReminder(state, { at: "2026-12-03T08:00:00Z", text: "b", now: createdAt });
  r.addReminder(state, { at: "2026-12-03T11:00:00Z", text: "c", now: createdAt });
  const { due, late } = r.collectDue(state, now, 30);
  assert.deepEqual(due.map((x) => x.text), ["a"]);
  assert.deepEqual(late.map((x) => x.reminder.text), ["b"]);
});

test("markFired stops a reminder from being due again", () => {
  const state = r.defaultState();
  const createdAt = Date.parse("2026-12-03T09:50:00Z");
  const now = Date.parse("2026-12-03T10:00:00Z");
  const item = r.addReminder(state, { at: "2026-12-03T09:55:00Z", text: "a", now: createdAt });
  r.markFired(state, item.id);
  assert.equal(r.collectDue(state, now, 30).due.length, 0);
});

test("buildReminderPrompt contains marker, time, tasks, and no-tools rule", () => {
  const prompt = r.buildReminderPrompt({
    text: "أيقظني لأخذ الدواء",
    kind: "wake",
    tasks: "مراجعة Analyse 1",
    now: new Date("2026-12-03T10:00:00Z"),
    tz: "Africa/Cairo",
  });
  assert.match(prompt, /\[\[NIBRAS_REMINDER\]\]/);
  assert.match(prompt, /2026-12-03 12:00/);
  assert.match(prompt, /مراجعة Analyse 1/);
  assert.match(prompt, /لا تستدع أي أدوات/);
});
