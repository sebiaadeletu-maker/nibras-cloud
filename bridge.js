// جسر نبراس — نسخة سحابية. نفس منطق النسخة المحلية، والإعداد من متغيرات البيئة.
// لا أسرار في هذا الملف إطلاقاً.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileP = promisify(execFile);

const DIR = __dirname;
const PROJECT_DIR = process.env.PROJECT_DIR || "/app";
const BOT_TOKEN = process.env.BOT_TOKEN || "";
const ALLOWED = (process.env.ALLOWED_USERS || "").split(",").map((s) => s.trim()).filter(Boolean);
const MODEL = {
  providerID: process.env.MODEL_PROVIDER || "tokenharbor",
  id: process.env.MODEL_ID || "deepseek-v4.1-flash:free",
};
// Used when the active model hits a quota/plan limit (HTTP 429/402).
const FALLBACK_MODEL = {
  providerID: process.env.FALLBACK_MODEL_PROVIDER || "tokenharbor",
  id: process.env.FALLBACK_MODEL_ID || "deepseek-v4.1-flash:free",
};
const POLL = parseInt(process.env.POLL_SECONDS || "30", 10);
const WAIT = parseInt(process.env.WAIT_TIMEOUT_MS || "300000", 10);
const SERVER_URL = "http://127.0.0.1:" + (process.env.PORT || "10000");
const SERVER_PASS = process.env.OPENCODE_SERVER_PASSWORD || "nibras-internal-pass";
const AUTH_HEADER = "Basic " + Buffer.from("opencode:" + SERVER_PASS).toString("base64");
const OFFSET_FILE = path.join(DIR, "bridge-offset.txt");
const SESSIONS_FILE = path.join(DIR, "bridge-sessions.json");
const MODELS_FILE = path.join(DIR, "bridge-models.json");

const SELF_FILE = path.join(DIR, "bridge-self.json");
const SELF_ENABLED = process.env.SELF_TRIGGER === "1";
let SELF_TZ = process.env.SELF_TZ || "Africa/Cairo";
let SELF_WINDOWS = process.env.SELF_WINDOWS || "07:00-10:00,13:00-15:00,19:00-21:00";
const SELF_MAX_PER_DAY = Math.max(1, parseInt(process.env.SELF_MAX_PER_DAY || "1", 10) || 1);
const SELF_MIN_GAP_MIN = Math.max(0, parseInt(process.env.SELF_MIN_GAP_MIN || "180", 10) || 180);
const SELF_CHAT_ID = process.env.SELF_CHAT_ID || ALLOWED[0] || "";
const SELF_DRY = process.env.SELF_DRY === "1";
const selfTrigger = require("./selfTrigger");
const reminders = require("./reminders");
const modelUtil = require("./models");
const REMINDERS_FILE = process.env.NIBRAS_REMINDERS_FILE || path.join(DIR, "nibras-reminders.json");
const REMINDER_MAX_LATE_MIN = Math.max(0, parseInt(process.env.REMINDER_MAX_LATE_MINUTES || "30", 10) || 30);
const VAULT_DIR = process.env.VAULT_DIR || path.join(DIR, "vault");
let selfState = selfTrigger.loadState(SELF_FILE);
let selfBusy = false;
let reminderBusy = false;

const log = (m) => console.log(JSON.stringify({ t: new Date().toISOString(), m }));
if (!selfTrigger.isValidTimeZone(SELF_TZ)) {
  log("invalid SELF_TZ " + SELF_TZ + " — using Africa/Cairo");
  SELF_TZ = "Africa/Cairo";
}
if (!selfTrigger.parseWindows(SELF_WINDOWS).length) {
  log("invalid SELF_WINDOWS " + SELF_WINDOWS + " — using defaults");
  SELF_WINDOWS = "07:00-10:00,13:00-15:00,19:00-21:00";
}
function writeToday() {
  try {
    const now = new Date();
    const clock = reminders.localClock(now, SELF_TZ);
    const daily = path.join(VAULT_DIR, "التفريغ", clock.dateKey + ".md");
    fs.writeFileSync(path.join(DIR, "TODAY.md"), [
      "# TODAY",
      "",
      "- التاريخ: " + clock.dateKey,
      "- الوقت: " + clock.time + " (" + clock.offset + ")",
      "- المنطقة الزمنية: " + SELF_TZ,
      "- مجلد Obsidian: " + VAULT_DIR,
      "- ملاحظة اليوم: " + daily,
      "",
    ].join("\n"), "utf8");
  } catch (e) {
    log("TODAY.md write failed: " + e.message);
  }
}

async function taskSummary() {
  try {
    const { stdout } = await execFileP(process.execPath, [path.join(DIR, "tools", "todoist.js"), "list"], {
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      env: process.env,
    });
    const text = String(stdout || "").trim();
    if (!text || /^No open tasks/i.test(text)) return "";
    return text.split("\n").slice(0, 12).join("\n").slice(0, 2000);
  } catch {
    return "";
  }
}

const loadSessions = () => { try { return JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8")); } catch { return {}; } };
const saveSessions = (s) => fs.writeFileSync(SESSIONS_FILE, JSON.stringify(s, null, 2));
const loadModels = () => { try { return JSON.parse(fs.readFileSync(MODELS_FILE, "utf8")); } catch { return {}; } };
const saveModels = (m) => fs.writeFileSync(MODELS_FILE, JSON.stringify(m, null, 2));
const loadOffset = () => { try { return parseInt(fs.readFileSync(OFFSET_FILE, "utf8").trim(), 10) || 0; } catch { return 0; } };
const saveOffset = (o) => fs.writeFileSync(OFFSET_FILE, String(o));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

let promptChain = Promise.resolve();
function withPromptLock(fn) {
  const next = promptChain.then(fn, fn);
  promptChain = next.catch(() => {});
  return next;
}

function saveSelfState() { selfTrigger.saveState(SELF_FILE, selfState); }
function touchUser() {
  selfState.lastUserAt = Date.now();
  saveSelfState();
}
function recordSelfSend() {
  const today = selfTrigger.localClock(new Date(), SELF_TZ).dateKey;
  if (selfState.sentDate !== today) { selfState.sentDate = today; selfState.sentCount = 0; }
  selfState.sentCount += 1;
  selfState.lastSentAt = Date.now();
  saveSelfState();
}

async function tg(method, params = {}) {
  const r = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(POLL * 1000 + 20000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error("Telegram " + method + ": " + j.description);
  return j.result;
}

async function tgRetry(method, params = {}, attempts = 6) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try { return await tg(method, params); }
    catch (e) {
      lastErr = e;
      log("tg " + method + " attempt " + i + "/" + attempts + " failed: " + e.message);
      if (i < attempts) await delay(Math.min(15000, 1000 * i));
    }
  }
  throw lastErr;
}

async function oc(method, apiPath, data, timeoutMs) {
  const url = SERVER_URL + apiPath;
  const headers = {
    "Authorization": AUTH_HEADER,
    "Content-Type": "application/json",
  };
  const opts = {
    method: method.toUpperCase(),
    headers,
    signal: AbortSignal.timeout(timeoutMs || 60000),
  };
  if (data !== undefined) opts.body = JSON.stringify(data);
  const res = await fetch(url, opts);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OpenCode ${method} ${apiPath} HTTP ${res.status}: ${text}`);
  }
  const text = await res.text();
  return text.trim() ? JSON.parse(text) : {};
}

async function getSession(userId) {
  const sessions = loadSessions();
  if (sessions[userId]) return sessions[userId];
  const chosen = loadModels()[userId];
  const model = chosen ? modelUtil.toModel(chosen, MODEL) : MODEL;
  const s = await oc("post", "/api/session", {
    agent: "nibras", location: { directory: PROJECT_DIR }, model, title: "tg-" + userId,
  });
  sessions[userId] = s.data.id;
  saveSessions(sessions);
  log("new session for " + userId + ": " + s.data.id + " model " + model.providerID + "/" + model.id);
  return s.data.id;
}

async function setSessionModel(sessionId, model) {
  try {
    await oc("patch", "/api/session/" + sessionId, { model }, 30000);
    return true;
  } catch (e) {
    log("set session model failed: " + e.message);
    return false;
  }
}

async function askNibras(sessionId, text, chatId, withMeta = false, uid = null) {
  writeToday();
  const promptIds = [];
  const done = (value) => withMeta ? { text: value, promptIds: promptIds.filter(Boolean) } : value;
  const getMsgs = async () => {
    try {
      const res = await oc("get", "/api/session/" + sessionId + "/message", undefined, 30000);
      return res.data || [];
    } catch {
      return [];
    }
  };
  let fellBack = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const msgsBefore = await getMsgs();
    const before = msgsBefore.length;
    const prompt = await oc("post", "/api/session/" + sessionId + "/prompt", { text }, 60000);
    const promptId = prompt && prompt.data && prompt.data.id;
    if (promptId) promptIds.push(promptId);
    const t0 = Date.now();
    let stable = 0, lastId = null, best = null, switchedNow = false;
    for (;;) {
      if (Date.now() - t0 > WAIT) break;
      if (chatId) tg("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
      await delay(5000);
      const msgs = await getMsgs();
      if (!msgs.length) continue;
      const at = promptId ? msgs.findIndex((m) => m.id === promptId) : -1;
      const fresh = at >= 0 ? msgs.slice(at) : msgs.slice(before);
      const errs = fresh.filter((m) => m.type === "assistant" && m.finish === "error");
      if (errs.length) {
        const e = errs[errs.length - 1].error || {};
        log("model error: " + JSON.stringify(e).slice(0, 300));
        const quota = modelUtil.isQuotaError(e);
        if (quota && !fellBack) {
          fellBack = true;
          const switched = await setSessionModel(sessionId, FALLBACK_MODEL);
          if (switched) {
            if (uid) {
              try {
                const chosen = loadModels();
                chosen[uid] = { providerID: FALLBACK_MODEL.providerID, id: FALLBACK_MODEL.id, name: "auto-fallback" };
                saveModels(chosen);
              } catch {}
            }
            log("quota — switched " + (uid || sessionId) + " to " + FALLBACK_MODEL.providerID + "/" + FALLBACK_MODEL.id);
            switchedNow = true;
            break; // إعادة الإرسال بالنموذج البديل
          }
        }
        return done("quota"); // إشارة للجسر ليرد برسالة حصة منتهية
      }
      const stops = fresh.filter((m) => m.type === "assistant" && m.finish === "stop" && m.content && m.content.some((c) => c.type === "text" && c.text && c.text.trim()));
      if (stops.length) {
        best = stops[stops.length - 1].content.filter((c) => c.type === "text" && c.text).map((c) => c.text).join("\n").trim().slice(0, 20000);
        const newestId = msgs[msgs.length - 1].id;
        if (newestId === lastId) { stable++; if (stable >= 2 && best) return done(best); }
        else { stable = 0; lastId = newestId; }
      }
    }
    if (switchedNow) { await delay(2000); continue; }
    return done(best || "multiple");
  }
  return done("multiple");
}

function splitMessage(text, max = 3800) {
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < Math.floor(max / 2)) cut = max;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n+/, "");
  }
  if (rest.trim()) parts.push(rest);
  return parts;
}

async function sendLong(chatId, text) {
  let sent = 0;
  try {
    for (const part of splitMessage(text)) {
      await tg("sendMessage", { chat_id: chatId, text: part });
      sent += 1;
    }
  } catch (e) {
    e.sent = sent;
    throw e;
  }
  return sent;
}

async function revertSelfCheck(sessionId, promptId) {
  if (!promptId) return;
  try {
    await oc("post", "/api/session/" + sessionId + "/revert/stage", { messageID: promptId, files: false }, 30000);
    await oc("post", "/api/session/" + sessionId + "/revert/commit", undefined, 30000);
    log("self-check cleanup ok");
  } catch (e) {
    try { await oc("delete", "/api/session/" + sessionId + "/revert", undefined, 30000); } catch {}
    log("self-check cleanup failed: " + e.message);
  }
}

async function fetchModels() {
  const res = await oc("get", "/api/model", undefined, 30000);
  return (res.data || []).filter((m) => m && m.modelID && m.enabled !== false);
}

function matchModels(models, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return models;
  const exact = models.filter((m) => m.modelID.toLowerCase() === q || (m.providerID + "/" + m.modelID).toLowerCase() === q);
  if (exact.length) return exact;
  return models.filter((m) => (m.modelID + " " + (m.name || "") + " " + m.providerID).toLowerCase().includes(q));
}

function currentModel(uid) {
  const m = modelUtil.toModel(loadModels()[uid], MODEL);
  return m.providerID + "/" + m.id;
}

const modelChoices = new Map();

function modelRef(m) {
  return m.providerID + "/" + m.modelID;
}

function modelLabel(m, max = 55) {
  const label = modelRef(m) + (m.name ? " — " + m.name : "");
  return label.length > max ? label.slice(0, max - 1) + "…" : label;
}

function modelToken(m) {
  const token = crypto.randomBytes(9).toString("hex");
  modelChoices.set(token, modelUtil.toChoice(m, MODEL));
  if (modelChoices.size > 500) {
    const oldest = modelChoices.keys().next().value;
    if (oldest) modelChoices.delete(oldest);
  }
  return token;
}

function modelKeyboard(models, current) {
  return {
    inline_keyboard: models.slice(0, 30).map((m) => [{
      text: (modelRef(m) === current ? "✅ " : "") + modelLabel(m),
      callback_data: "m:" + modelToken(m),
    }]),
  };
}

async function sendModelMenu(chatId, models, query, uid) {
  const list = models.slice(0, 30);
  if (!list.length) {
    await tg("sendMessage", { chat_id: chatId, text: "لا توجد نماذج مطابقة" + (query ? ": " + query : ".") });
    return;
  }
  const cur = currentModel(uid);
  await tg("sendMessage", {
    chat_id: chatId,
    text: "اختر النموذج من الأزرار. الحالي: " + cur + (query ? "\nفلترة: " + query : ""),
    reply_markup: modelKeyboard(list, cur),
  });
}

function applyModel(uid, m) {
  const choice = modelUtil.toChoice(m, MODEL);
  if (!choice || !choice.id) return;
  const chosen = loadModels();
  chosen[uid] = choice;
  saveModels(chosen);
  const sessions = loadSessions();
  delete sessions[uid];
  saveSessions(sessions);
}

async function handleModels(uid, chatId, query) {
  const models = await fetchModels();
  await sendModelMenu(chatId, matchModels(models, query), query, uid);
}

async function handleModel(uid, chatId, arg) {
  const models = await fetchModels();
  if (!arg) {
    await sendModelMenu(chatId, models, "", uid);
    return;
  }
  if (arg === "reset" || arg === "default") {
    const chosen = loadModels(); delete chosen[uid]; saveModels(chosen);
    const sessions = loadSessions(); delete sessions[uid]; saveSessions(sessions);
    await tg("sendMessage", { chat_id: chatId, text: "عاد النموذج الافتراضي: " + MODEL.providerID + "/" + MODEL.id + ". أرسل رسالتك." });
    return;
  }
  const matches = matchModels(models, arg);
  if (!matches.length) { await tg("sendMessage", { chat_id: chatId, text: "لا يوجد نموذج يطابق: " + arg + "\nاعرض القائمة: /models" }); return; }
  if (matches.length > 1) {
    await sendModelMenu(chatId, matches, arg, uid);
    return;
  }
  const m = matches[0];
  const choice = modelUtil.toChoice(m, MODEL);
  if (!choice) { await tg("sendMessage", { chat_id: chatId, text: "النموذج غير صالح. اعرض القائمة: /models" }); return; }
  applyModel(uid, choice);
  await tg("sendMessage", { chat_id: chatId, text: "تم التبديل إلى: " + choice.providerID + "/" + choice.id + "\nأرسل رسالتك الآن." });
}

async function handleModelCallback(cq) {
  const uid = String((cq.from && cq.from.id) || "");
  if (!ALLOWED.includes(uid)) {
    await tg("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});
    return;
  }
  const data = typeof cq.data === "string" ? cq.data : "";
  if (!data.startsWith("m:")) {
    await tg("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});
    return;
  }
  const choice = modelChoices.get(data.slice(2));
  if (!choice) {
    await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "القائمة قديمة. أرسل /models" }).catch(() => {});
    return;
  }
  touchUser();
  applyModel(uid, choice);
  await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "تم اختيار " + choice.providerID + "/" + choice.id }).catch(() => {});
  if (cq.message && cq.message.message_id !== undefined) {
    const chatId = cq.message.chat ? cq.message.chat.id : uid;
    await tg("editMessageText", {
      chat_id: chatId,
      message_id: cq.message.message_id,
      text: "✅ تم اختيار: " + choice.providerID + "/" + choice.id + "\nابدأ رسالة جديدة.",
      reply_markup: { inline_keyboard: [] },
    }).catch(() => {});
  }
}

async function handleUpdate(u) {
  if (u.callback_query) {
    await handleModelCallback(u.callback_query);
    return;
  }
  const msg = u.message;
  if (!msg || !msg.from) return;
  const uid = String(msg.from.id);
  const preview = msg.text ? msg.text.slice(0, 80) : (msg.photo ? "[photo]" : "[non-text]");
  log("msg from " + uid + ": " + preview);
  if (!ALLOWED.includes(uid)) { log("ignored stranger " + uid); return; }
  touchUser();
  if (!msg.text) return;
  const chatId = msg.chat.id;
  try {
    if (msg.text === "/models" || msg.text.startsWith("/models ")) { await handleModels(uid, chatId, msg.text.slice(7).trim()); return; }
    if (msg.text === "/model" || msg.text.startsWith("/model ")) { await handleModel(uid, chatId, msg.text.slice(6).trim()); return; }
    if (msg.text === "/new") {
      await withPromptLock(async () => {
        const sessions = loadSessions(); delete sessions[uid]; saveSessions(sessions);
        await tg("sendMessage", { chat_id: chatId, text: "بدأت جلسة جديدة — ذاكرتك الدائمة محفوظة." });
      });
      return;
    }
    const sessionId = await getSession(uid);
    let reply = await withPromptLock(() => askNibras(sessionId, msg.text, chatId, false, uid));
    if (reply === "multiple") reply = "النموذج متعثر الآن — جرّب بعد دقيقة، أو غيّر النموذج: /models ثم /model <اسم>.";
    if (reply === "quota") reply = "حصة النموذج المجاني انتهت وتعذّر التبديل التلقائي. اختر نموذجاً مجانياً من: /models";
    await sendLong(chatId, reply);
  } catch (e) {
    log("error: " + e.message);
    await tg("sendMessage", { chat_id: chatId, text: "حدث خطأ غير متوقع أثناء معالجة رسالتك." }).catch(() => {});
  }
}

let lastIdleReason = "";
let lastDryWindow = "";
async function checkSelf() {
  if (!SELF_ENABLED || selfBusy || !SELF_CHAT_ID) return;
  let decision;
  try {
    decision = selfTrigger.shouldCheck({
      now: new Date(), tz: SELF_TZ, windows: SELF_WINDOWS,
      maxPerDay: SELF_MAX_PER_DAY, minGapMin: SELF_MIN_GAP_MIN, state: selfState,
    });
  } catch (e) {
    log("self-check schedule error: " + e.message);
    return;
  }
  if (!decision.run) {
    if (decision.reason !== lastIdleReason) {
      log("self-check idle: " + decision.reason);
      lastIdleReason = decision.reason;
    }
    return;
  }
  lastIdleReason = "";
  selfBusy = true;
  const key = decision.dateKey + ":" + decision.windowIndex;
  try {
    if (SELF_DRY) {
      if (lastDryWindow === key) return;
      lastDryWindow = key;
    } else {
      selfState.lastWindow = key;
      saveSelfState();
    }
    await withPromptLock(async () => {
      const sessionId = await getSession(SELF_CHAT_ID);
      const tasks = await taskSummary();
      const prompt = selfTrigger.buildSelfCheckPrompt() + (tasks ? "\n\nمهام اليوم المفتوحة:\n" + tasks : "");
      const result = await askNibras(sessionId, prompt, null, true, SELF_CHAT_ID);
      const reply = result.text;
      const promptId = result.promptIds[0];
      if (reply === "multiple" || reply === "quota") {
        log("self-check model error " + key);
        await revertSelfCheck(sessionId, promptId);
        return;
      }
      const parsed = selfTrigger.parseReply(reply);
      if (SELF_DRY) {
        log("self-check dry-run " + key + " text=" + parsed.text.slice(0, 300));
        await revertSelfCheck(sessionId, promptId);
        return;
      }
      if (parsed.skip) {
        log("self-check skip " + key);
        await revertSelfCheck(sessionId, promptId);
        return;
      }
      if (Date.now() - selfState.lastUserAt < SELF_MIN_GAP_MIN * 60000) {
        log("self-check skipped: user active " + key);
        await revertSelfCheck(sessionId, promptId);
        return;
      }
      try {
        await sendLong(SELF_CHAT_ID, parsed.text);
      } catch (e) {
        if (e.sent > 0) recordSelfSend();
        throw e;
      }
      recordSelfSend();
      log("self-check sent " + key);
    });
  } catch (e) {
    log("self-check error: " + e.message);
  } finally {
    selfBusy = false;
  }
}

async function composeReminder(reminder) {
  if (reminder.kind === "plain") return reminder.text;
  try {
    const tasks = await taskSummary();
    const prompt = reminders.buildReminderPrompt({
      text: reminder.text,
      kind: reminder.kind,
      tasks,
      now: new Date(),
      tz: SELF_TZ,
    });
    const sessionId = await getSession(SELF_CHAT_ID);
    const result = await withPromptLock(() => askNibras(sessionId, prompt, null, true, SELF_CHAT_ID));
    const text = result && typeof result.text === "string" ? result.text.trim() : "";
    if (text && text !== "multiple" && text !== "quota" && !/^SKIP\b/i.test(text)) return text;
    log("reminder compose fallback " + reminder.id + ": " + (text || "empty"));
  } catch (e) {
    log("reminder compose error " + reminder.id + ": " + e.message);
  }
  return reminder.text;
}

async function checkReminders() {
  if (reminderBusy || !SELF_CHAT_ID) return;
  reminderBusy = true;
  try {
    const state = reminders.loadState(REMINDERS_FILE);
    const { due, late } = reminders.collectDue(state, Date.now(), REMINDER_MAX_LATE_MIN);
    if (!due.length && !late.length) return;
    for (const item of late) {
      reminders.markFired(state, item.reminder.id);
      log("reminder skipped late " + item.reminder.id + " (" + Math.round(item.lateMin) + " min)");
    }
    for (const reminder of due) {
      reminders.markFired(state, reminder.id);
    }
    reminders.prune(state);
    reminders.saveState(REMINDERS_FILE, state);
    for (const reminder of due) {
      const body = await composeReminder(reminder);
      try {
        await sendLong(SELF_CHAT_ID, body);
        log("reminder sent " + reminder.id + " kind=" + reminder.kind);
      } catch (e) {
        log("reminder send failed " + reminder.id + ": " + e.message);
      }
    }
  } catch (e) {
    log("reminder loop error: " + e.message);
  } finally {
    reminderBusy = false;
  }
}

async function waitForServe() {
  const url = SERVER_URL + "/api/session";
  for (let i = 0; i < 24; i++) {
    try {
      const r = await fetch(url, {
        headers: { "Authorization": AUTH_HEADER },
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) { log("serve is up and authenticated"); return; }
    } catch {}
    await delay(5000);
  }
  log("serve not responding yet — continuing anyway");
}

async function main() {
  if (!BOT_TOKEN) { console.error("BOT_TOKEN missing"); process.exit(1); }
  await waitForServe();
  const me = await tgRetry("getMe");
  log("connected as @" + me.username);
  writeToday();
  if (SELF_ENABLED && !selfState.lastUserAt) {
    selfState.lastUserAt = Date.now();
    saveSelfState();
    log("self-check seeded quiet period after restart");
  }
  let offset = loadOffset();
  let backlog = [];
  if (!offset) {
    const old = await tgRetry("getUpdates", { timeout: 0 });
    if (old.length) {
      offset = old[old.length - 1].update_id + 1;
      // بعد النوم/إعادة النشر: عالج حديث آخر 30 دقيقة بدل رميه، وتجاهل الأقدم
      const now = Date.now() / 1000;
      backlog = old.filter((u) => u.message && u.message.text && now - (u.message.date || 0) < 1800);
      if (old.length !== backlog.length) log("skipped " + (old.length - backlog.length) + " stale messages");
    }
    saveOffset(offset);
  }
  for (const u of backlog) { await handleUpdate(u); }
  if (SELF_ENABLED) {
    setTimeout(() => { checkSelf().catch((e) => log("self-check tick error: " + e.message)); }, 15000);
    setInterval(() => { checkSelf().catch((e) => log("self-check tick error: " + e.message)); }, 60000);
  }
  setTimeout(() => { checkReminders().catch((e) => log("reminder tick error: " + e.message)); }, 5000);
  setInterval(() => { checkReminders().catch((e) => log("reminder tick error: " + e.message)); }, 30000);
  for (;;) {
    try {
      const updates = await tg("getUpdates", { offset, timeout: POLL });
      for (const u of updates) { offset = u.update_id + 1; saveOffset(offset); await handleUpdate(u); }
    } catch (e) { log("transient: " + e.message); await delay(5000); }
  }
}
main().catch((err) => {
  console.error(JSON.stringify({ t: new Date().toISOString(), fatal: err.message, stack: err.stack }));
  process.exit(1);
});
