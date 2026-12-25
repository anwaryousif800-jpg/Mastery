# مراجعة الـ 15 بند قبل الإطلاق — منصة إتقان

مرجع المراجعة الكاملة بناءً على قائمة التحقق المرفقة قبل الإطلاق:

| # | البند | الحالة | التفاصيل والملفات |
| :--- | :--- | :--- | :--- |
| 01 | **قواعد الحماية مفعّلة على كل المجموعات** | مكتمل | `firestore.rules` يبدأ بـ `allow read, write: if false;` ويفحص كل مجموعة (`approved_teachers`, `teachers`, `students`, `question_bank`, `quizzes`, `submissions`, `settings`, `notifications`, `lessons`, `announcements`, `app_releases` ونظائرها المعزولة `beta_*`). الاستثناء الوحيد هو `test/connection` للقراءة فقط. |
| 02 | **كل مستخدم يرى بياناته فقط** | مكتمل | عزل كامل للمعلمين في `firestore.rules` و `TeacherPortal.tsx` و `TeacherAdministration.tsx` و `AiLessonStudio.tsx`، والطالب لا يرى إلا اختبارات وإشعارات وفيديوهات الشرح المنشورة الخاصة بمعلمه فقط ومحاولاته الخاصة. |
| 03 | **صلاحيات الأدمن تُفحص في الخادم والقواعد** | مكتمل | `isRootAdmin()` و `isAdmin()` داخل `firestore.rules`، والتحقق من Google ID Token الموثق عبر `adminAuth.verifyIdToken()` في `server.ts`. |
| 04 | **CORS غير مفتوح لأي موقع (`*`)** | مكتمل | `server.ts` يستخدم قائمة بيضاء `ALLOWED_ORIGINS` (نطاقات Capacitor/localhost + متغير `ALLOWED_ORIGINS` على الخادم) ولا يستخدم `*`. |
| 05 | **عدم وجود مفاتيح سرية في كود الواجهة** | مكتمل | `GEMINI_API_KEY` يُقرأ على الخادم فقط في `server.ts` و `api/ai/*`، وتمت إزالة تعريفه من `vite.config.ts`. الفحص الآلي في `scripts/check-security.mjs`. |
| 06 | **ملف `.env` غير مرفوع على GitHub** | مكتمل | `.gitignore` يستبعد `.env*` و `android/key.properties` و `*.jks` مع إبقاء ملفات `.example` فقط. |
| 07 | **منع الخصم المزدوج للدفع (Idempotency)** | غير منطبق حالياً | المنصة حالياً مجانية بدون بوابة دفع. عند إضافة دفع مستقبلاً يجب تطبيق مفتاح `Idempotency-Key` في الخادم. |
| 08 | **تأكيد الدفع من الخادم (Webhook Signature)** | غير منطبق حالياً | لا توجد مدفوعات حالياً. عند تفعيل الاشتراكات يجب التحقق من توقيع Webhook من الخادم قبل تفعيل الحساب. |
| 09 | **جميع مكتبات `package.json` حقيقية ومعروفة** | مكتمل | تم التحقق من جميع الاعتماديات (`react`, `firebase`, `firebase-admin`, `@google/genai`, `@capacitor/*`, `express`, `mammoth`, `xlsx`, إلخ) وهي حزم npm رسمية. |
| 10 | **رسائل الخطأ للمستخدم بدون تفاصيل داخلية** | مكتمل | تم تحديث `src/lib/firebase.ts` و `src/components/ErrorBoundary.tsx` و `server.ts` لإرجاع رسائل عربية نظيفة فقط دون عرض JSON داخلي أو Stack Traces. |
| 11 | **حد لعدد الطلبات (Rate Limit)** | مكتمل | `createRateLimiter` في `server.ts` و `api/ai/*` يطبّق حداً عاماً على `/api` (120/دقيقة) وحدوداً أضيق على الذكاء الاصطناعي (`10/دقيقة` لتوليد الدروس، `15–30/دقيقة` للتفريغ والصوت والمراقبة). |
| 12 | **خطة Rollback مجربة وواضحة** | مكتمل | موثقة في `docs/ROLLBACK.md` (Vercel, Git revert, Firestore rules, واستراتيجية إصلاح أندرويد). |
| 13 | **وجود Logs للمراقبة ومعرفة الأعطال** | مكتمل | سجلات JSON مهيكلة في `server.ts` مع `GET /api/health` وموثقة في `docs/OBSERVABILITY.md`. |
| 14 | **تقدير التكلفة وحدود الصرف** | مكتمل | استخدام `limit()` في كل استعلام Firestore، منع تخزين ملفات صوت أو فيديو Base64 داخل Firestore (تخزين نص الشرائح فقط ~10KB)، ذاكرة مؤقتة LRU على الخادم للصوت (40 مقطعاً)، وموديلات اقتصادية (`gemini-helium` / `gemini-3.5-flash-lite` / `gemini-3.8-flash-lite-tts`). |
| 15 | **نسخ احتياطي (Backup) وخطة استعادة** | مكتمل | متاح داخل التطبيق للمسؤولين فقط (تبويب «النسخ الاحتياطي» في `BackupManager.tsx` و `backupService.ts`) شاملاً فيديوهات الشرح `lessons`، بجانب أوامر `gcloud firestore export/import` في `docs/ROLLBACK.md`. |

## ملاحظة مراجعة نهائية قبل الإطلاق العام
- راجع `firestore.rules` وحدد `ALLOWED_ORIGINS` في بيئة الإنتاج على Vercel/الخادم.
- قم بتنفيذ تجربة استعادة واحدة (Restore Drill) على قاعدة بيانات تجريبية قبل فتح الاختبارات لعدد كبير من الطلاب.
