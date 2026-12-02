# تتبع استخدام الهاتف — الطريقة الأسهل

## المكونات
- MacroDroid (مجاني) على أندرويد.
- Google Sheets + Apps Script (مجاني).
- تلغرام (نبراس).

## ماذا يسجل
- `Screen Unlocked` → عدد فتحات الهاتف وأوقاتها.
- `Screen Off` → نهاية جلسة الاستخدام.
- `Application Launched` → التطبيقات المستخدمة ومدتها التقريبية.

## 1) Google Sheet
1. أنشئ جدولا جديدا: https://sheets.new
2. من القائمة: Extensions → Apps Script.
3. الصق كامل محتوى `phone/apps-script.gs`.
4. املأ `CONFIG` في أعلى الملف:
   - `SECRET`: نص عشوائي طويل، نفس القيمة ستوضع في MacroDroid.
   - `TELEGRAM_BOT_TOKEN`: من الملف المحلي `.nibras-bot-token.txt`.
   - `TELEGRAM_CHAT_ID`: معرّف محادثتك مع البوت.
   - `GITHUB_TOKEN` و`GITHUB_REPO`: اختياريان، ليجلب نبراس التقرير إلى ذاكرته.
5. شغّل `installTrigger()` ثم `testReport()`، ووافق على الصلاحيات.
6. Deploy → New deployment → Web app:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - انسخ رابط الـ Web App.

## 2) MacroDroid
1. ثبّت MacroDroid.
2. امنحه: Usage Access، Accessibility، وأوقف تحسين البطارية له.
3. أنشئ 3 ماكروات. في كل واحد: Action → HTTP Request:
   - Method: `POST`
   - Content type: `application/json`

| Trigger | Body |
|---|---|
| Screen Unlocked | `{"secret":"SECRET","type":"unlock"}` |
| Screen Off | `{"secret":"SECRET","type":"off"}` |
| Application Launched | `{"secret":"SECRET","type":"app","app":"{app_name}"}` |

استبدل `SECRET` بالقيمة نفسها. ألصق رابط الـ Web App في كل ماكرو.

## 3) التحقق
1. افتح الهاتف واقفله، ثم افتح تطبيقا.
2. في Apps Script شغّل `testReport()`.
3. يجب أن يصل تقرير في تلغرام ويظهر في ورقة `Events`.

## ملاحظات
- عدد الفتحات ووقت الشاشة دقيقان. مدة كل تطبيق تقريبية لأنها تُحسب من تبديل التطبيقات.
- إن لم تصل الأحداث: تحقق من Accessibility، وإلغاء تحسين البطارية، وصحة `SECRET`.
- التقرير اليومي يعمل الساعة 23:55 بتوقيت المشروع.
- `GITHUB_TOKEN` يجب أن يملك صلاحية `Contents: Read and write` على `GITHUB_REPO` فقط.
