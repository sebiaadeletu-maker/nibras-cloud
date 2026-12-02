# خطة تنفيذ: رسائل نبراس الذاتية

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** يستبدل نبراس رسالة الصباح الثابتة ببدء حديث ذاتي قصير، بقرار من السياق، وحد أقصى رسالة واحدة يوميا.

**Architecture:** UptimeRobot يبقي خدمة Render صاحية. وحدة `selfTrigger.js` تحسب النوافذ والحدود والحالة. `bridge.js` يستدعيها كل دقيقة، ويرسل رسالة داخلية `[[NIBRAS_SELF_CHECK]]` إلى نفس جلسة نبراس، ثم يرسل الرد إلى تلغرام إلا إذا كان `SKIP`.

**Tech Stack:** Node.js 22، CommonJS، `node:test`، Telegram Bot API، OpenCode HTTP API، Render، UptimeRobot.

**Spec:** `docs/superpowers/specs/2026-12-02-self-initiated-messages-design.md`

## Global Constraints
- Node.js 22 داخل Docker. لا تبعيات جديدة.
- CommonJS (`require`)، لا ESM.
- لا أسرار في الكود أو الملفات أو السجلات.
- كل رسائل نبراس للمستخدم بالعربية.
- رسالة ذاتية واحدة يوميا كحد أقصى.
- المنطقة الزمنية `Africa/Cairo`، قابلة للتغيير من `SELF_TZ`.
- لا تعديل على الذاكرة أو المهام تلقائيا.
- Render المجاني: لا نضيف خدمة جديدة، والاعتماد على UptimeRobot.

## Review Focus
- **توقيت خاطئ بسبب التوقيت الصيفي:** رسالة في ساعة غير مناسبة. يغطيها اختبار `localClock` شتاء وصيفا.
- **مقاطعة المستخدم أثناء نشاطه:** رسالة قبل انتهاء فترة الهدوء. يغطيها اختبار `shouldCheck` مع `lastUserAt` قريب.
- **فقدان الحالة عند إعادة النشر:** قد تتكرر رسالة واحدة. مقبول ومعلن؛ يغطي الاختبار رجوع الحالة الافتراضية، والمراجعة اليدوية تتحقق من عدم التكرار بعد النشر.
- **رد النموذج `SKIP` أو خطأ حصة:** يجب ألا يصل أي شيء للمستخدم. يغطيها اختبار `parseReply` وحارس `multiple` في الجسر.
- **نوم Render أو تعطل UptimeRobot:** تتوقف الرسائل بهدوء. لا اختبار كود؛ فحص يدوي للمراقب بعد النشر.

---

### Task 0: تثبيت التصميم والخطة

**Files:**
- Add: `docs/superpowers/specs/2026-12-02-self-initiated-messages-design.md`
- Add: `docs/superpowers/plans/2026-12-02-self-initiated-messages.md`

- [ ] **Step 1: Commit**

```bash
git add docs/superpowers/specs/2026-12-02-self-initiated-messages-design.md docs/superpowers/plans/2026-12-02-self-initiated-messages.md
git commit -m "docs: add self-initiated messages design and plan"
```

---

### Task 1: وحدة الحساب والحالة

**Files:**
- Create: `selfTrigger.js`
- Create: `tests/selfTrigger.test.js`
- Modify: `package.json`

**Interfaces:**
- Produces:
  - `parseWindows(spec: string) -> Array<{start:number,end:number}>` بدقائق من منتصف الليل.
  - `localClock(now: Date, tz: string) -> {dateKey:string, minutes:number}`.
  - `windowOffset(dateKey: string, index: number, duration: number) -> number`.
  - `shouldCheck(input: {now:Date,tz:string,windows:string,maxPerDay:number,minGapMin:number,state:object}) -> {run:boolean,reason:string,dateKey?:string,windowIndex?:number}`.
  - `parseReply(text: string) -> {skip:boolean,text:string}`.
  - `buildSelfCheckPrompt() -> string`.
  - `loadState(file: string) -> object` و`saveState(file: string, state: object) -> void`.
  - شكل الحالة: `{lastUserAt:number,lastSentAt:number,sentDate:string,sentCount:number,lastWindow:string}`.

- [ ] **Step 1: كتابة الاختبارات الفاشلة**

```js
// tests/selfTrigger.test.js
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
```

- [ ] **Step 2: تشغيل الاختبار للتأكد من فشله**

Run: `node --test tests/selfTrigger.test.js`
Expected: FAIL بخطأ `Cannot find module '../selfTrigger'`.

- [ ] **Step 3: تنفيذ `selfTrigger.js`**

Implement the exported functions. Use `Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })`. For `windowOffset`, use a small deterministic FNV-1a hash of `` `${dateKey}:${index}` `` modulo `duration`. `shouldCheck` returns `{run:false, reason}` when disabled by cap, gap, or no window; returns `{run:true,dateKey,windowIndex}` otherwise. `parseReply` trims and matches `/^SKIP\b/i` or empty.

- [ ] **Step 4: إضافة أمر الاختبار**

```json
{
  "name": "nibras-cloud",
  "private": true,
  "version": "1.0.0",
  "scripts": { "test": "node --test" },
  "dependencies": { "@opencode/plugin": "2.0.14" }
}
```

- [ ] **Step 5: تشغيل الاختبارات**

Run: `npm test`
Expected: PASS لكل الاختبارات.

- [ ] **Step 6: Commit**

```bash
git add selfTrigger.js tests/selfTrigger.test.js package.json
git commit -m "feat: add self-trigger scheduling logic"
```

---

### Task 2: ربط الجسر وإضافة قاعدة الوكيل

**Files:**
- Modify: `bridge.js`
- Modify: `.opencode/agents/nibras.md`

**Interfaces:**
- Consumes: كل exports من Task 1.
- Produces: `checkSelf() -> Promise<void>` داخل `bridge.js`؛ لا تصدير خارجي.

- [ ] **Step 1: إضافة اختبار لحارس الرد**

أضف إلى `tests/selfTrigger.test.js`:

```js
test("parseReply keeps a normal Arabic self-start", () => {
  const r = st.parseReply("عندك مهمتان اليوم. نبدأ بالأولى؟");
  assert.equal(r.skip, false);
  assert.equal(r.text, "عندك مهمتان اليوم. نبدأ بالأولى؟");
});
```

- [ ] **Step 2: تشغيل الاختبار**

Run: `npm test`
Expected: PASS (الاختبار يوثق العقد، لا يحتاج كودا جديدا).

- [ ] **Step 3: تعديل `bridge.js`**

أضف بعد `MODELS_FILE`:

```js
const SELF_FILE = path.join(DIR, "bridge-self.json");
const SELF_ENABLED = process.env.SELF_TRIGGER === "1";
const SELF_TZ = process.env.SELF_TZ || "Africa/Cairo";
const SELF_WINDOWS = process.env.SELF_WINDOWS || "07:00-10:00,13:00-15:00,19:00-21:00";
const SELF_MAX_PER_DAY = Math.max(1, parseInt(process.env.SELF_MAX_PER_DAY || "1", 10) || 1);
const SELF_MIN_GAP_MIN = Math.max(0, parseInt(process.env.SELF_MIN_GAP_MIN || "180", 10) || 180);
const SELF_CHAT_ID = process.env.SELF_CHAT_ID || ALLOWED[0] || "";
const SELF_DRY = process.env.SELF_DRY === "1";
const selfTrigger = require("./selfTrigger");
let selfState = selfTrigger.loadState(SELF_FILE);
let selfBusy = false;
```

أضف دوال الحالة:

```js
function saveSelfState() { selfTrigger.saveState(SELF_FILE, selfState); }
function touchUser() {
  selfState.lastUserAt = Date.now();
  saveSelfState();
}
```

في `handleUpdate`، بعد التحقق `if (!ALLOWED.includes(uid)) ...`، أضف `touchUser();`.

أضف دالة `checkSelf`:

```js
async function checkSelf() {
  if (!SELF_ENABLED || selfBusy || !SELF_CHAT_ID) return;
  const decision = selfTrigger.shouldCheck({
    now: new Date(), tz: SELF_TZ, windows: SELF_WINDOWS,
    maxPerDay: SELF_MAX_PER_DAY, minGapMin: SELF_MIN_GAP_MIN, state: selfState,
  });
  if (!decision.run) return;
  selfBusy = true;
  const key = decision.dateKey ? decision.dateKey + ":" + decision.windowIndex : "";
  if (key) { selfState.lastWindow = key; saveSelfState(); }
  try {
    const sessionId = await getSession(SELF_CHAT_ID);
    const prompt = selfTrigger.buildSelfCheckPrompt();
    if (SELF_DRY) { log("self-check dry-run " + key); return; }
    const reply = await askNibras(sessionId, prompt, null);
    if (reply === "multiple") { log("self-check model error"); return; }
    const parsed = selfTrigger.parseReply(reply);
    if (parsed.skip) { log("self-check skip " + key); return; }
    await sendLong(SELF_CHAT_ID, parsed.text);
    const today = selfTrigger.localClock(new Date(), SELF_TZ).dateKey;
    if (selfState.sentDate !== today) { selfState.sentDate = today; selfState.sentCount = 0; }
    selfState.sentCount += 1;
    selfState.lastSentAt = Date.now();
    saveSelfState();
    log("self-check sent " + key);
  } catch (e) {
    log("self-check error: " + e.message);
  } finally {
    selfBusy = false;
  }
}
```

في `main`، بعد معالجة `backlog` وقبل حلقة `for (;;)`:

```js
if (SELF_ENABLED) {
  setTimeout(() => { checkSelf().catch(() => {}); }, 15000);
  setInterval(() => { checkSelf().catch(() => {}); }, 60000);
}
```

- [ ] **Step 4: إضافة قاعدة الوكيل**

أضف إلى `.opencode/agents/nibras.md` بعد قاعدة تبديل النموذج:

```md
- Self-check: if the message starts with `[[NIBRAS_SELF_CHECK]]`, it is an internal self-initiated check, not a user message. Review memory and open tasks. If nothing is worth saying, reply exactly `SKIP`. Otherwise write a short natural message (max 3 lines) that starts a useful conversation; never mention the check, never use a generic greeting, never repeat a previous message.
```

- [ ] **Step 5: التحقق**

Run: `node --check bridge.js && npm test`
Expected: `bridge.js` بلا أخطاء صياغة، وكل الاختبارات PASS.

- [ ] **Step 6: Commit**

```bash
git add bridge.js .opencode/agents/nibras.md tests/selfTrigger.test.js
git commit -m "feat: let Nibras start conversations on its own"
```

---

### Task 3: الإعداد والتوثيق

**Files:**
- Modify: `.env.example`
- Modify: `README.md`

**Interfaces:**
- Produces: قيم env موثقة، وخطوات UptimeRobot.

- [ ] **Step 1: تحديث `.env.example`**

أضف:

```env
# رسائل نبراس الذاتية
SELF_TRIGGER=0
SELF_TZ=Africa/Cairo
SELF_WINDOWS=07:00-10:00,13:00-15:00,19:00-21:00
SELF_MAX_PER_DAY=1
SELF_MIN_GAP_MIN=180
SELF_DRY=1
```

- [ ] **Step 2: إضافة قسم إلى `README.md`**

```md
## الرسائل الذاتية

نبراس يبدأ حديثا قصيرا بنفسه بدل رسالة الصباح الثابتة.

1. أنشئ مراقبا في UptimeRobot على `https://nibras-cloud.onrender.com/` كل 5 دقائق.
2. أضف في Render: `SELF_TRIGGER=1`، `SELF_TZ=Africa/Cairo`، و`SELF_DRY=1` أولا.
3. بعد نشر ناجح، راجع السجلات ثم اجعل `SELF_DRY=0`.
4. للاختبار، اجعل `SELF_WINDOWS` يغطي الوقت الحالي مؤقتا.
```

- [ ] **Step 3: التحقق**

Run: `git diff --check`
Expected: بلا مسافات زائدة أو أخطاء.

- [ ] **Step 4: Commit**

```bash
git add .env.example README.md
git commit -m "docs: document self-initiated message setup"
```

---

### Task 4: النشر والتحقق

**Files:** لا ملفات.

- [ ] **Step 1: دفع الفروع**

```bash
git push origin main
```

- [ ] **Step 2: ضبط متغيرات Render**

من لوحة Render أو API: `SELF_TRIGGER=1`، `SELF_TZ=Africa/Cairo`، `SELF_MAX_PER_DAY=1`، `SELF_MIN_GAP_MIN=180`، `SELF_DRY=1`.

- [ ] **Step 3: نشر ومراقبة**

انتظر `live`، ثم افحص السجلات بحثا عن `self-check dry-run`. لا يجب أن تصل رسالة.

- [ ] **Step 4: تفعيل الإرسال**

اجعل `SELF_DRY=0`. في نافذة قريبة، يجب أن تصل رسالة واحدة قصيرة. رد عليها وتأكد أن المحادثة تكمل.

- [ ] **Step 5: إنشاء UptimeRobot**

Monitor type: HTTPS، URL: `https://nibras-cloud.onrender.com/`، interval: 5 minutes. تحقق من حالته `Up`.

- [ ] **Step 6: التحقق النهائي**

- [ ] رسالة واحدة فقط في اليوم.
- [ ] لا رسالة أثناء نشاط المستخدم.
- [ ] `SKIP` لا يرسل شيئا.
- [ ] السجلات تحتوي `self-check` بلا أسرار.
