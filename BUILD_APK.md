# بناء وتحديث تطبيق الأندرويد (APK) عبر Capacitor

تم تجهيز منصة **إتقان** لتعمل كموقع إلكتروني على **Vercel** وتطبيق أندرويد أصلي (**APK**) باستخدام **Capacitor 7** مع فصل بيئة التجارب (Staging) عن بيئة الإنتاج (Production).

## 1. المتطلبات الأساسية على جهاز البناء
- **Node.js 22+**
- **Android Studio** (مع Android SDK و Java 17+)

## 2. توقيع Release APK بشكل موحّد (لمنع خطأ «التطبيق غير مثبت»)
تظهر رسالة **«التطبيق غير مثبت» (App not installed)** عندما يُبنى التحديث بمفتاح توقيع مختلف عن النسخة المثبتة لدى الطالب أو عندما يكون `versionCode` أقل أو مساوياً للنسخة القديمة.

1. أنشئ مفتاح توقيع واحد واحتفظ بنسخة احتياطية آمنة منه خارج المستودع:
   ```bash
   keytool -genkey -v -keystore android/app/itqan-release.jks \
     -keyalg RSA -keysize 2048 -validity 10000 -alias itqan
   ```
2. انسخ الملف `android/key.properties.example` إلى `android/key.properties` واملأ بيانات المفتاح (**لا ترفع `key.properties` أو `*.jks` على GitHub أبداً**).
3. عند كل إصدار جديد، ارفع رقم `appVersionCode` و `appVersionName`:
   ```bash
   npm run cap:sync:prod
   cd android && ./gradlew assembleRelease -PappVersionCode=2 -PappVersionName=1.1.0
   ```
   سيظهر الملف الموقّع في:
   `android/app/build/outputs/apk/release/app-release.apk`

## 3. تفعيل إشعار التحديث التلقائي داخل التطبيق
1. ارفع ملف `app-release.apk` على استضافة HTTPS ثابتة وموثوقة.
2. ادخل من حساب **الأدمن** إلى تبويب **الطلاب والإدارة > تحديث التطبيق**.
3. حدّث:
   - `latestVersionCode` (نفس رقم `-PappVersionCode` تماماً).
   - `latestVersionName` (مثال: `1.1.0`).
   - رابط التحميل المباشر (`https://...`).
   - ملاحظات التحديث (واختر «تحديث إلزامي» إن لزم).
4. بمجرد فتح الطلاب للتطبيق، تظهر لهم رسالة التحديث التلقائي مع زر التحميل دون الحاجة لحذف النسخة القديمة.

## 4. تجربة نسخة الأندرويد بشكل منفصل (Staging) قبل الإنتاج
تستخدم نسخة التجارب معرّف حزمة مختلف `com.itqan.exams.staging` واسم **«إتقان (تجريبي)»** لتعمل بجانب النسخة الأصلية دون التأثير على موقع Vercel أو طلاب الإنتاج:
```bash
cp .env.staging.example .env.staging
npm run apk:staging
```
بعد التأكد من سلامة التجربة على الهاتف، يمكنك رفع التعديلات إلى بيئة الإنتاج على Vercel وإصدار APK الإنتاج (`npm run apk:release`).

## 5. إعداد Firebase Authentication
- فعّل **Google** (للمعلمين) و **Email/Password** (للطلاب) من Firebase Console.
- أضف نطاق `https://localhost` ونطاق Vercel إلى **Authorized domains**.
- أضف بصمة **SHA-1** لمفتاح التوقيع إذا فعّلت Google Sign-In الأصلي لاحقاً.

## 6. بناء وتحميل ملف APK تلقائياً من GitHub Actions
تم إضافة سير عمل جاهز في `.github/workflows/build-android-apk.yml` يبني ملف APK مباشرة على خوادم GitHub ويرفعه في قسم **Artifacts** للتحميل لمدة 30 يوماً:
1. ادخل إلى المستودع على GitHub ← **Actions** ← **Build Android APK** ← **Run workflow**.
2. اختر البيئة (`staging` للنسخة التجريبية أو `production` للإطلاق)، وأدخل `versionCode` و `versionName`.
3. بعد اكتمال البناء، حمّل ملف الـ APK من قسم **Artifacts** في أسفل صفحة التشغيل.
4. لتوقيع نسخة **production** بمفتاح دائم واحد (لمنع رسالة «التطبيق غير مثبت» عند تحديث الطلاب)، أضف الأسرار التالية في **Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64` (ناتج `base64 -w 0 android/app/itqan-release.jks`)
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`

