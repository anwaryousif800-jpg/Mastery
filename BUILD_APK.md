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

## 6. دورة التحديث عبر GitHub Releases (بروفا ثم نسخة أصلية) مع إبقاء المستودع خاصاً
يبني سير العمل `.github/workflows/build-android-apk.yml` ملف APK ويرفعه تلقائياً داخل تبويب **Releases** في GitHub:
1. **نسخة البروفا (staging):** تُبنى تلقائياً عند كل دفع إلى `main` أو عبر **Actions → Build Android APK → Run workflow** باختيار `staging` (`com.itqan.exams.staging` — اسم **«إتقان (تجريبي)»**) وتُنشر كـ *Pre-release* لتجربتها على هاتفك بجانب النسخة الأصلية.
2. **النسخة الأصلية (production):** بعد نجاح التجربة، شغّل **Build Android APK** باختيار `production` (أو ادفع Tag مثل `v1.1.0`) وتُرفع تلقائياً كإصدار رسمي داخل **Releases** برقم `versionCode` يرتفع تلقائياً في كل بناء.
3. **إبقاء المستودع مؤمّناً (Private):** لا تحتاج لجعل المستودع عاماً! أضف على الخادم فقط:
   - `GITHUB_RELEASES_REPO=owner/repo`
   - `GITHUB_RELEASES_TOKEN=` (توكن قراءة فقط للـ Releases)
   وعندها يتواصل التطبيق مع `/api/app-update/latest` ويقوم الخادم ببث ملف APK مباشرة عبر `/api/app-update/download`؛ فلا يرى الطلاب رابط المستودع أو الكود المصدري أبداً.
4. **تنبيه التحديث التلقائي:** يطلب التطبيق صلاحية الإشعارات على أندرويد، وعند توفر إصدار أحدث يصل إشعار تلقائي للهاتف؛ بالضغط عليه يبدأ تحميل ملف APK مباشرة ليضغط الطالب «تحديث».
5. لتوقيع نسخة **production** بمفتاح دائم واحد (لمنع رسالة «التطبيق غير مثبت»)، أضف في **Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64` (ناتج `base64 -w 0 android/app/itqan-release.jks`)
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`
   - (اختياري) `ANDROID_GOOGLE_SERVICES_JSON_BASE64` لملف `google-services.json`.

## 7. تفعيل تسجيل الدخول عبر Google داخل تطبيق الأندرويد (SHA-1 / SHA-256)
تم تحويل دخول المعلمين داخل تطبيق الأندرويد إلى **تسجيل دخول Google الأصلي (Native)** لتجنب مشاكل WebView، ولكي يعمل على الهاتف يجب تنفيذ هذه الخطوة مرة واحدة في **Firebase Console**:
1. افتح تشغيل **Build Android APK** في GitHub Actions واقرأ قسم **Summary**؛ ستجد بصمتي **SHA-1** و **SHA-256** مطبوعتين جاهزتين للنسخ.
2. ادخل إلى **Firebase Console → Project Settings → Your apps → Add app → Android**:
   - للنسخة الأصلية أدخل Package name: `com.itqan.exams` وأضف **SHA-1** و **SHA-256** الخاصين بمفتاح الإصدار.
   - لنسخة البروفا أدخل Package name: `com.itqan.exams.staging` وأضف **SHA-1** و **SHA-256** الخاصين بها.
3. نزّل ملف `google-services.json` (وضعه في `android/app/google-services.json` محلياً أو في سر GitHub باسم `ANDROID_GOOGLE_SERVICES_JSON_BASE64`).
4. تأكد أن مزود **Google** مفعّل في **Firebase Authentication → Sign-in method**.



   
