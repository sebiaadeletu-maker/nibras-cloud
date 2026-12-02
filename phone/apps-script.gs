/**
 * Nibras phone usage collector.
 * الصق هذا الملف في مشروع Apps Script مرتبط بجدول Google.
 * املأ CONFIG، ثم شغّل installTrigger()، ثم انشر كتطبيق ويب.
 */

const CONFIG = {
  SECRET: "CHANGE_ME_LONG_RANDOM",
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_CHAT_ID: "",
  // اختياري: توكن GitHub بصلاحية Contents: Read and write على مستودع الذاكرة.
  GITHUB_TOKEN: "",
  GITHUB_REPO: "sebiaadeletu-maker/nibras-memory",
};

const SHEET_NAME = "Events";

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(["timestamp", "type", "app"]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (body.secret !== CONFIG.SECRET) return ContentService.createTextOutput("forbidden");
    const type = String(body.type || "");
    if (type !== "unlock" && type !== "off" && type !== "app") {
      return ContentService.createTextOutput("bad type");
    }
    sheet_().appendRow([new Date(), type, String(body.app || "")]);
    return ContentService.createTextOutput("ok");
  } catch (err) {
    return ContentService.createTextOutput("error");
  }
}

function dailyReport() {
  const rows = sheet_().getDataRange().getValues().slice(1).filter((r) => r[0] instanceof Date);
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = start + 24 * 60 * 60 * 1000;

  const events = rows
    .map((r) => ({ t: r[0].getTime(), type: String(r[1] || ""), app: String(r[2] || "") }))
    .filter((ev) => ev.t >= start && ev.t < end)
    .sort((a, b) => a.t - b.t);

  let unlocks = 0;
  let screenMs = 0;
  let firstUnlock = null;
  let lastUnlock = null;
  let screenStart = null;
  let currentApp = null;
  let appStart = null;
  let lastApp = null;
  const appMs = {};

  const closeApp = (t) => {
    if (currentApp && appStart) appMs[currentApp] = (appMs[currentApp] || 0) + (t - appStart);
    currentApp = null;
    appStart = null;
  };

  for (const ev of events) {
    if (ev.type === "unlock") {
      unlocks++;
      if (firstUnlock === null) firstUnlock = ev.t;
      lastUnlock = ev.t;
      if (screenStart === null) screenStart = ev.t;
      if (!currentApp && lastApp) {
        currentApp = lastApp;
        appStart = ev.t;
      }
    } else if (ev.type === "off") {
      if (screenStart !== null) {
        screenMs += ev.t - screenStart;
        screenStart = null;
      }
      closeApp(ev.t);
    } else if (ev.type === "app") {
      if (screenStart === null) screenStart = ev.t;
      closeApp(ev.t);
      currentApp = ev.app || "غير معروف";
      appStart = ev.t;
      lastApp = currentApp;
    }
  }

  const nowMs = Date.now();
  if (screenStart !== null) screenMs += nowMs - screenStart;
  closeApp(nowMs);

  const fmt = (ms) => {
    const m = Math.round(ms / 60000);
    return Math.floor(m / 60) + " س " + (m % 60) + " د";
  };
  const hhmm = (t) => Utilities.formatDate(new Date(t), tz, "HH:mm");
  const top = Object.keys(appMs)
    .map((k) => [k, appMs[k]])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  let msg = "تقرير الهاتف — " + Utilities.formatDate(now, tz, "yyyy-MM-dd") + "\n";
  msg += "وقت الشاشة: " + fmt(screenMs) + "\n";
  msg += "عدد فتحات الهاتف: " + unlocks + "\n";
  if (firstUnlock !== null) {
    msg += "أول استخدام: " + hhmm(firstUnlock) + "\n";
    msg += "آخر استخدام: " + hhmm(lastUnlock) + "\n";
  }
  if (top.length) {
    msg += "أكثر التطبيقات:\n";
    for (const item of top) msg += "- " + item[0] + ": " + fmt(item[1]) + "\n";
  }
  if (!events.length) msg += "لا أحداث مسجلة اليوم.\n";

  sendTelegram_(msg);
  updateGitHub_(msg);
  Logger.log(msg);
}

function sendTelegram_(text) {
  if (!CONFIG.TELEGRAM_BOT_TOKEN || !CONFIG.TELEGRAM_CHAT_ID) return;
  UrlFetchApp.fetch("https://api.telegram.org/bot" + CONFIG.TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ chat_id: CONFIG.TELEGRAM_CHAT_ID, text: text }),
    muteHttpExceptions: true,
  });
}

function updateGitHub_(summary) {
  if (!CONFIG.GITHUB_TOKEN) return;
  const api = "https://api.github.com/repos/" + CONFIG.GITHUB_REPO + "/contents/PHONE.md";
  const headers = { Authorization: "token " + CONFIG.GITHUB_TOKEN };
  let sha = null;
  let old = "";
  const res = UrlFetchApp.fetch(api, { headers: headers, muteHttpExceptions: true });
  if (res.getResponseCode() === 200) {
    const data = JSON.parse(res.getContentText());
    sha = data.sha;
    old = Utilities.newBlob(Utilities.base64Decode(String(data.content).replace(/\s/g, ""))).getDataAsString();
  }
  const entry =
    "## " + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd") + "\n" + summary;
  let content = entry + "\n\n" + old;
  if (content.length > 60000) content = content.slice(0, 60000);
  const payload = {
    message: "phone report " + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd"),
    content: Utilities.base64Encode(Utilities.newBlob(content).getBytes()),
  };
  if (sha) payload.sha = sha;
  UrlFetchApp.fetch(api, {
    method: "put",
    contentType: "application/json",
    headers: headers,
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
}

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("dailyReport").timeBased().atHour(23).nearMinute(55).everyDays(1).create();
  Logger.log("daily trigger installed");
}

function testReport() {
  dailyReport();
}
