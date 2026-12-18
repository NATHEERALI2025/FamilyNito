# خادم المساعد الذكي 🆘 (مشترك لكل برامج نيتو)

- `supabase/functions/nito-assistant`: دالة الخادم. تحمل مفتاح Anthropic سرًا، وتحدد 20 سؤالًا يوميًا لكل تثبيت (قابل للتغيير)، ولا تحفظ الأسئلة أو الصور.
- `supabase/migrations/001_assistant_usage.sql`: جدول العدّاد فقط.
- لإضافة برنامج آخر (معمل القطيف، ميريت نيتو…): أضف دليله في `guides.ts` باسم مفتاح، وأرسل `app` بنفس الاسم من البرنامج.

الأسرار في Supabase → Edge Functions → Secrets:
- `ANTHROPIC_API_KEY` (يضعه المالك بنفسه)
- اختياري: `ASSISTANT_MODEL`، `ASSISTANT_DAILY_LIMIT`، `ASSISTANT_GLOBAL_DAILY_LIMIT`

## ملف معرفة الراوترات (تحديث تلقائي)
- جدول `router_knowledge` للقراءة العامة فقط. البرامج تقرأ أحدث إصدار أسبوعيًا.
- لإصدار جديد: انسخ `knowledge/v1.json` إلى `vN.json`، عدّل، ثم أضف صفًا جديدًا برقم إصدار أكبر:
  `insert into router_knowledge (version, data) values (N, '<محتوى الملف>'::jsonb);`
- كلمات بحث نصية فقط (بدون تعابير نمطية)، ويتحقق البرنامج من كل حقل قبل استخدامه.
