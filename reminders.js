const fs = require("fs");
const path = require("path");

const MAX_TEXT = 1000;
const MAX_LOOKAHEAD_MS = 370 * 864e5;

function defaultState() {
  return { reminders: [] };
}

function normalizeState(raw) {
  const out = defaultState();
  if (!raw || !Array.isArray(raw.reminders)) return out;
  for (const item of raw.reminders) {
    if (!item || typeof item !== "object") continue;
    const at = Date.parse(item.at);
    if (!Number.isFinite(at)) continue;
    const text = String(item.text || "").trim();
    if (!text) continue;
    out.reminders.push({
      id: String(item.id || at),
      at: new Date(at).toISOString(),
      text: text.slice(0, MAX_TEXT),
      kind: item.kind === "plain" ? "plain" : "wake",
      fired: item.fired === true,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date(at).toISOString(),
    });
  }
  return out;
}

function loadState(file) {
  try {
    return normalizeState(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return defaultState();
  }
}

function saveState(file, state) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(normalizeState(state), null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function parseAt(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  const text = String(value || "").trim();
  if (!text) return NaN;
  return Date.parse(text);
}

function makeId(now = Date.now()) {
  return String(now) + "-" + Math.random().toString(36).slice(2, 8);
}

function addReminder(state, { at, text, kind = "wake", id, now = Date.now() } = {}) {
  const when = parseAt(at);
  if (!Number.isFinite(when)) throw new Error("invalid reminder time");
  if (when < now - 60e3) throw new Error("reminder time is in the past");
  if (when > now + MAX_LOOKAHEAD_MS) throw new Error("reminder is too far in the future");
  const body = String(text || "").trim();
  if (!body) throw new Error("reminder text is empty");
  const reminder = {
    id: String(id || makeId(now)),
    at: new Date(when).toISOString(),
    text: body.slice(0, MAX_TEXT),
    kind: kind === "plain" ? "plain" : "wake",
    fired: false,
    createdAt: new Date(now).toISOString(),
  };
  state.reminders.push(reminder);
  prune(state, now);
  return reminder;
}

function prune(state, now = Date.now()) {
  state.reminders = (state.reminders || []).filter((r) => {
    const at = Date.parse(r.at);
    return !Number.isFinite(at) || !r.fired || now - at < 7 * 864e5;
  });
  return state;
}

function collectDue(state, now = Date.now(), maxLateMin = 30) {
  const due = [];
  const late = [];
  for (const reminder of state.reminders || []) {
    if (reminder.fired) continue;
    const at = Date.parse(reminder.at);
    if (!Number.isFinite(at) || now < at) continue;
    const lateMin = (now - at) / 60000;
    if (lateMin > Math.max(0, Number(maxLateMin) || 0)) late.push({ reminder, lateMin });
    else due.push(reminder);
  }
  due.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { due, late };
}

function markFired(state, id) {
  const reminder = (state.reminders || []).find((r) => r.id === id);
  if (reminder) reminder.fired = true;
  return reminder;
}

function listPending(state, now = Date.now()) {
  return (state.reminders || [])
    .filter((r) => !r.fired && Date.parse(r.at) >= now)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function localClock(now, tz) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "longOffset",
  });
  const parts = {};
  for (const p of fmt.formatToParts(now)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return {
    dateKey: parts.year + "-" + parts.month + "-" + parts.day,
    time: hour + ":" + parts.minute,
    offset: parts.timeZoneName || "GMT",
  };
}

function buildReminderPrompt({ text, kind = "wake", tasks = "", now = new Date(), tz = "Africa/Cairo" } = {}) {
  const clock = localClock(now, tz);
  const taskBlock = String(tasks || "").trim()
    ? "مهام اليوم المفتوحة:\n" + String(tasks).trim().slice(0, 2000)
    : "لا توجد مهام مفتوحة ظاهرة.";
  const instruction = kind === "plain"
    ? "اكتب رسالة التذكير فقط بصيغة قصيرة وطبيعية. لا تذكر أنك جدولت التذكير."
    : "اكتب رسالة إيقاظ قصيرة وطبيعية. اذكر أهم مهمة اليوم إن كانت مناسبة. لا تبدأ بتحية عامة.";
  return [
    "[[NIBRAS_REMINDER]]",
    "هذه لحظة تنبيه جدولها صلاح بنفسه، وليست رسالة مستخدم جديدة.",
    "الوقت الآن: " + clock.dateKey + " " + clock.time + " (" + clock.offset + ") — " + tz + ".",
    "التذكير المطلوب: " + String(text || "").trim(),
    taskBlock,
    instruction,
    "لا تستدع أي أدوات. لا تذكر أنك استدعيت نفسك. الحد 3 أسطر.",
  ].join("\n");
}

module.exports = {
  defaultState,
  normalizeState,
  loadState,
  saveState,
  parseAt,
  addReminder,
  prune,
  collectDue,
  markFired,
  listPending,
  localClock,
  buildReminderPrompt,
};
