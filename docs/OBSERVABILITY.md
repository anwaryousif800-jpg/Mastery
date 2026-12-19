# Observability — المراقبة والسجلات

هذه الوثيقة تخص فريق التطوير على المستودع فقط ولا تظهر أي سجلات أو مؤشرات تشغيل داخل واجهة التطبيق.

## 1. سجلات الخادم المهيكلة (Structured JSON Logs)
يُسجل `server.ts` كل حدث مهم بصيغة JSON موحّدة عبر `stdout`/`stderr`:
- `server_started`: عند بدء الخادم مع `port` و `mode`.
- `api_request`: كل طلب `/api/*` مع `method` و `path` و `status` و `durationMs` (دون تسجيل أجسام الطلبات أو التوكنات).
- `rate_limit_exceeded`: عند تجاوز الحد المسموح للطلبات لحماية الخدمة والتكلفة.
- `ai_proctor_fallback`: عند تعذّر استدعاء Gemini والرجوع لسياسة المراقبة الحتمية.
- `ai_student_help_failed` / `ai_extract_failed`: نوع الخطأ فقط (`missing_key` أو `provider_error`) بدون مفاتيح أو بيانات شخصية.
- `unhandled_server_error`: اسم الخطأ العام فقط مع إرجاع رسالة عربية عامة للمستخدم.

## 2. فحص الجاهزية (Health Check)
- المسار: `GET /api/health`
- الاستجابة السليمة: HTTP `200` مع `{"ok":true}`.

## 3. مراقبة قاعدة البيانات والتكاليف
- راقب Firebase Console > Usage & Billing (القراءات والكتابات اليومية).
- جميع قوائم `firestoreService.ts` مقيّدة بـ `limit()` لتفادي القراءات المفتوحة غير المحدودة.
- ضع تنبيه ميزانية (Budget Alert) على مشروع Google Cloud بقيمة شهرية مناسبة قبل فتح المنصة لعدد كبير من الطلاب.
- راقب Gemini API Quotas والحد الأقصى للأسئلة (`maxQuestions <= 60`) والحد اليومي/الدقيقي للطلبات (`createRateLimiter`).
