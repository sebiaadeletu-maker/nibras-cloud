# nibras-cloud

## الرسائل الذاتية

نبراس يبدأ حديثا قصيرا بنفسه بدل رسالة الصباح الثابتة.

1. أنشئ مراقبا في UptimeRobot على `https://nibras-cloud.onrender.com/` كل 5 دقائق.
2. أضف في Render: `SELF_TRIGGER=1`، `SELF_TZ=Africa/Cairo`، و`SELF_DRY=1` أولا.
3. بعد نشر ناجح، راجع السجلات ثم اجعل `SELF_DRY=0`.
4. للاختبار، اجعل `SELF_WINDOWS` يغطي الوقت الحالي مؤقتا.