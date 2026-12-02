---
name: Todoist
description: مهام صلاح في Todoist — اعرض وأضف وأكمل المهام عبر سكربت مساعد
---

## متى تُستخدم
- عندما يسأل صلاح عن مهامه، أو يطلب إضافة مهمة أو إكمالها أو حذفها.

## الأوامر (عبر bash)
- `node /app/tools/todoist.js list`
- `node /app/tools/todoist.js projects`
- `node /app/tools/todoist.js add "نص المهمة" --due "غدا" --project <id>`
- `node /app/tools/todoist.js done <id>`
- `node /app/tools/todoist.js delete <id>`

## قواعد
- لا تطبع `TODOIST_API_TOKEN` ولا تذكره في الرد.
- عند الخطأ، اذكر رمز HTTP فقط.
- لخّص النتيجة بالعربية.
- اسأل قبل الحذف.
- عند الإكمال، تأكد من المهمة إذا كان الاسم غامضا.
