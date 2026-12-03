const fs = require("fs");

const DEFAULT_STATE = {
  lastUserAt: 0,
  lastSentAt: 0,
  sentDate: "",
  sentCount: 0,
  lastWindow: "",
};

function defaultState() {
  return { ...DEFAULT_STATE };
}

function parseWindows(spec) {
  const out = [];
  for (const raw of String(spec || "").split(",")) {
    const m = raw.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) return [];
    const start = Number(m[1]) * 60 + Number(m[2]);
    const end = Number(m[3]) * 60 + Number(m[4]);
    if (start < 0 || start >= 1440 || end <= start || end > 1440) return [];
    out.push({ start, end });
  }
  return out;
}

function isValidTimeZone(tz) {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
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
  });
  const parts = {};
  for (const p of fmt.formatToParts(now)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  return {
    dateKey: parts.year + "-" + parts.month + "-" + parts.day,
    minutes: hour * 60 + Number(parts.minute),
  };
}

function windowOffset(dateKey, index, duration) {
  if (!(duration > 0)) return 0;
  let h = 2166136261;
  for (const ch of dateKey + ":" + index) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % duration;
}

function shouldCheck({ now, tz, windows, maxPerDay, minGapMin, state }) {
  const parsed = parseWindows(windows);
  if (!parsed.length) return { run: false, reason: "no-windows" };

  const clock = localClock(now, tz);
  const s = state || defaultState();
  const count = Number(s.sentCount) || 0;
  if (s.sentDate === clock.dateKey && count >= maxPerDay) {
    return { run: false, reason: "daily-cap" };
  }

  const gapMs = Math.max(0, Number(minGapMin) || 0) * 60000;
  const ms = now.getTime();
  if (s.lastUserAt && ms - s.lastUserAt < gapMs) {
    return { run: false, reason: "user-active" };
  }
  if (s.lastSentAt && ms - s.lastSentAt < gapMs) {
    return { run: false, reason: "recent-send" };
  }

  for (let i = 0; i < parsed.length; i++) {
    const w = parsed[i];
    const at = w.start + windowOffset(clock.dateKey, i, w.end - w.start);
    if (clock.minutes < at || clock.minutes >= w.end) continue;
    const key = clock.dateKey + ":" + i;
    if (s.lastWindow === key) continue;
    return { run: true, reason: "window", dateKey: clock.dateKey, windowIndex: i };
  }
  return { run: false, reason: "no-window" };
}

function parseReply(text) {
  const t = String(text || "").trim();
  if (!t || /^SKIP\b/i.test(t)) return { skip: true, text: "" };
  return { skip: false, text: t };
}

function buildSelfCheckPrompt() {
  return [
    "[[NIBRAS_SELF_CHECK]]",
    "هذه لحظة بدء ذاتي، ليست رسالة من المستخدم.",
    "راجع ما تعرفه عن المستخدم من الذاكرة المحقونة، وما ظهر في آخر محادثة.",
    "لا تستدع أي أدوات في هذا الفحص؛ اعتمد فقط على السياق المتاح.",
    "إن كان هناك ما يستحق أن تبدأ به حديثا قصيرا ومفيدا الآن، فاكتب الرسالة فقط.",
    "إن لم يكن هناك شيء مفيد، فاكتب: SKIP",
    "لا تذكر أنك استدعيت نفسك. لا تبدأ بتحية عامة. لا تكرر رسالة سابقة. الحد 3 أسطر.",
  ].join("\n");
}

function loadState(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      lastUserAt: Number(raw.lastUserAt) || 0,
      lastSentAt: Number(raw.lastSentAt) || 0,
      sentDate: typeof raw.sentDate === "string" ? raw.sentDate : "",
      sentCount: Number(raw.sentCount) || 0,
      lastWindow: typeof raw.lastWindow === "string" ? raw.lastWindow : "",
    };
  } catch {
    return defaultState();
  }
}

function saveState(file, state) {
  const tmp = file + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

module.exports = {
  parseWindows,
  isValidTimeZone,
  localClock,
  windowOffset,
  shouldCheck,
  parseReply,
  buildSelfCheckPrompt,
  loadState,
  saveState,
  defaultState,
};
