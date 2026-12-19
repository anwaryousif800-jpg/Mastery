# قائمة المراجعة الهندسية (Code Review Checklist)

تُستخدم هذه القائمة قبل دمج أي Pull Request على الفرع الرئيسي (`main`).

## الصلاحيات والبيانات
- [ ] كل استعلام Firestore للمعلمين يفلتر بـ `teacherId == teacherProfile.uid` (عزل كامل بين المعلمين).
- [ ] أي حقل جديد تمت إضافته في `firebase-blueprint.json` و `firestore.rules` واجتاز `npm run rules:lint`.
- [ ] صلاحيات الأدمن تُفحص في `firestore.rules` والخادم، وليس عبر إخفاء الأزرار فقط.

## الأمان والأسرار
- [ ] لا توجد مفاتيح سرية أو متغيرات `GEMINI_API_KEY` في كود الواجهة أو بادئة `VITE_`.
- [ ] ملفات `.env*` و `android/key.properties` و `*.jks` غير مرفوعة في Git.
- [ ] CORS مقيّد بـ `ALLOWED_ORIGINS` ولا يستخدم `*`.
- [ ] رسائل الخطأ الظاهرة للمستخدم باللغة العربية البسيطة ولا تكشف تفاصيل داخلية أو Stack Traces.

## الجودة والأداء
- [ ] `npm run lint` يمر بدون أخطاء TypeScript.
- [ ] `npm test` يمر بالكامل.
- [ ] `npm run security:check` يمر بدون تحذيرات حرجة.
- [ ] `npm run build` يكتمل بنجاح.
- [ ] عند تعديل تطبيق أندرويد: تم اختباره أولاً عبر بيئة Staging (`npm run cap:sync:staging`).
