# فصل البيئات: Android Staging vs Vercel Production

تم فصل بيئة تجربة تطبيق الأندرويد عن بيئة الإنتاج على Vercel بحيث يمكنك اختبار أي تعديل على الهاتف دون التأثير على المستخدمين الفعليين.

| البيئة | الغرض | معرّف التطبيق / الرابط | ملف الإعداد |
| :--- | :--- | :--- | :--- |
| **Web Production** | الموقع الفعلي للطلاب والمعلمين على Vercel | نطاق Vercel الخاص بك | `vercel.json` + `.env.production.example` |
| **Android Production** | نسخة الـ APK الرسمية للطلاب | `com.itqan.exams` («إتقان») | `capacitor.config.ts` |
| **Android Staging** | نسخة تجربة مستقلة على هاتفك قبل النشر | `com.itqan.exams.staging` («إتقان (تجريبي)») | `capacitor.config.staging.ts` + `.env.staging.example` |

## دورة النشر الموصى بها
1. عدّل الكود أو التصميم واختبره محلياً: `npm run dev` و `npm test`.
2. ابنِ نسخة **Android Staging** وثبتها بجانب النسخة الأصلية على هاتفك:
   ```bash
   npm run apk:staging
   ```
3. تحقق من الدخول المتدرج، المراقبة الذكية، الإشعارات المحلية، وتجربة المستخدم.
4. بعد اعتماد التعديل، ارفعه إلى الفرع الرئيسي (`main`) ليُنشر تلقائياً على **Vercel Production**.
5. عند الحاجة لإصدار تحديث APK للطلاب، ارفع `versionCode` وابنِ النسخة الموقّعة بنفس الـ Keystore:
   ```bash
   npm run cap:sync:prod
   cd android && ./gradlew assembleRelease -PappVersionCode=2 -PappVersionName=1.1.0
   ```
6. انشر رقم الإصدار ورابط التحميل من لوحة الأدمن (**تحديث التطبيق**) ليصل التنبيه تلقائياً للطلاب.
