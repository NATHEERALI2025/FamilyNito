# خادم المساعد الذكي 🆘 (مشترك لكل برامج نيتو)

- `supabase/functions/nito-assistant`: دالة الخادم. تحمل مفتاح Anthropic سرًا، وتحدد 20 سؤالًا يوميًا لكل تثبيت (قابل للتغيير)، ولا تحفظ الأسئلة أو الصور.
- `supabase/migrations/001_assistant_usage.sql`: جدول العدّاد فقط.
- لإضافة برنامج آخر (معمل القطيف، ميريت نيتو…): أضف دليله في `guides.ts` باسم مفتاح، وأرسل `app` بنفس الاسم من البرنامج.

الأسرار في Supabase → Edge Functions → Secrets:
- `ANTHROPIC_API_KEY` (يضعه المالك بنفسه)
- اختياري: `ASSISTANT_MODEL`، `ASSISTANT_DAILY_LIMIT`، `ASSISTANT_GLOBAL_DAILY_LIMIT`
