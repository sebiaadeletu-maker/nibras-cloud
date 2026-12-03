const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const st = require("../selfTrigger");

const baseState = () => ({ lastUserAt: 0, lastSentAt: 0, sentDate: "", sentCount: 0, lastWindow: "" });

test("parseWindows accepts valid windows and rejects invalid", () => {
  assert.deepEqual(st.parseWindows("07:00-10:00,13:00-15:00"), [
    { start: 420, end: 600 },
    { start: 780, end: 900 },
  ]);
  assert.deepEqual(st.parseWindows("bad,10:00-09:00"), []);
});

test("localClock handles Cairo winter and summer", () => {
  const winter = st.localClock(new Date("2026-12-02T05:30:00Z"), "Africa/Cairo");
  assert.equal(winter.dateKey, "2026-12-02");
  assert.equal(winter.minutes, 7 * 60 + 30);
  const summer = st.localClock(new Date("2026-07-02T05:30:00Z"), "Africa/Cairo");
  assert.equal(summer.minutes, 8 * 60 + 30);
});

test("windowOffset is stable and inside the window", () => {
  const a = st.windowOffset("2026-12-02", 0, 180);
  const b = st.windowOffset("2026-12-02", 0, 180);
  assert.equal(a, b);
  assert.ok(a >= 0 && a < 180);
});

test("shouldCheck runs after the window offset, once per window", () => {
  const offset = st.windowOffset("2026-12-02", 0, 180);
  const now = new Date(Date.UTC(2026, 11, 2, 5, offset)); // 07:00 + offset in Cairo
  const state = baseState();
  const input = { now, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state };
  const first = st.shouldCheck(input);
  assert.equal(first.run, true);
  assert.equal(first.windowIndex, 0);
  state.lastWindow = first.dateKey + ":" + first.windowIndex;
  assert.equal(st.shouldCheck(input).run, false);
});

test("shouldCheck skips while the user is active or the daily cap is reached", () => {
  const now = new Date("2026-12-02T06:00:00Z");
  const active = { ...baseState(), lastUserAt: now.getTime() - 60 * 1000 };
  assert.equal(st.shouldCheck({ now, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state: active }).run, false);
  const capped = { ...baseState(), sentDate: "2026-12-02", sentCount: 1 };
  assert.equal(st.shouldCheck({ now, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state: capped }).run, false);
});

test("shouldCheck respects exact window boundaries", () => {
  const offset = st.windowOffset("2026-12-02", 0, 180);
  const before = new Date(Date.UTC(2026, 11, 2, 4, 59)); // 06:59 Cairo, before 07:00
  assert.equal(st.shouldCheck({ now: before, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state: baseState() }).run, false);
  const inside = new Date(Date.UTC(2026, 11, 2, 5, offset)); // exactly start + offset
  assert.equal(st.shouldCheck({ now: inside, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state: baseState() }).run, true);
  const end = new Date(Date.UTC(2026, 11, 2, 8, 0)); // 10:00 Cairo, end exclusive
  assert.equal(st.shouldCheck({ now: end, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state: baseState() }).run, false);
});

test("shouldCheck skips a recent self-send", () => {
  const offset = st.windowOffset("2026-12-02", 0, 180);
  const now = new Date(Date.UTC(2026, 11, 2, 5, offset));
  const state = { ...baseState(), lastSentAt: now.getTime() - 60 * 60 * 1000 };
  const r = st.shouldCheck({ now, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state });
  assert.equal(r.run, false);
  assert.equal(r.reason, "recent-send");
});

test("shouldCheck resets the daily count on the next local day", () => {
  const offset = st.windowOffset("2026-12-02", 0, 180);
  const now = new Date(Date.UTC(2026, 11, 2, 5, offset));
  const state = { ...baseState(), sentDate: "2026-12-01", sentCount: 1 };
  assert.equal(st.shouldCheck({ now, tz: "Africa/Cairo", windows: "07:00-10:00", maxPerDay: 1, minGapMin: 180, state }).run, true);
});

test("isValidTimeZone accepts Cairo and rejects unknown zones", () => {
  assert.equal(st.isValidTimeZone("Africa/Cairo"), true);
  assert.equal(st.isValidTimeZone("Not/AZone"), false);
});

test("parseReply treats SKIP variants as skip", () => {
  assert.equal(st.parseReply("SKIP").skip, true);
  assert.equal(st.parseReply("  skip ").skip, true);
  assert.equal(st.parseReply("SKIP.").skip, true);
  assert.equal(st.parseReply("").skip, true);
  assert.deepEqual(st.parseReply("صباح الخير، عندك مهمة اليوم"), { skip: false, text: "صباح الخير، عندك مهمة اليوم" });
});

test("buildSelfCheckPrompt contains the marker and SKIP instruction", () => {
  const p = st.buildSelfCheckPrompt();
  assert.match(p, /\[\[NIBRAS_SELF_CHECK\]\]/);
  assert.match(p, /SKIP/);
  assert.match(p, /لا تستدع أي أدوات/);
});

test("parseReply keeps a normal Arabic self-start", () => {
  const r = st.parseReply("عندك مهمتان اليوم. نبدأ بالأولى؟");
  assert.equal(r.skip, false);
  assert.equal(r.text, "عندك مهمتان اليوم. نبدأ بالأولى؟");
});

test("loadState returns defaults for missing or corrupt files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "self-state-"));
  const missing = st.loadState(path.join(dir, "missing.json"));
  assert.equal(missing.sentCount, 0);
  assert.equal(missing.lastWindow, "");
  const bad = path.join(dir, "bad.json");
  fs.writeFileSync(bad, "{not json");
  const corrupt = st.loadState(bad);
  assert.equal(corrupt.sentCount, 0);
  assert.equal(corrupt.lastWindow, "");
});

test("saveState writes a state that loadState reads back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "self-state-"));
  const file = path.join(dir, "state.json");
  const state = { lastUserAt: 123, lastSentAt: 456, sentDate: "2026-12-02", sentCount: 1, lastWindow: "2026-12-02:0" };
  st.saveState(file, state);
  assert.deepEqual(st.loadState(file), state);
  assert.deepEqual(fs.readdirSync(dir), ["state.json"]);
});
