# Rollback والنسخ الاحتياطي والاستعادة

## 1. التراجع السريع عن إصدار الويب (Vercel)
1. افتح لوحة Vercel > المشروع > تبويب **Deployments**.
2. اختر آخر نسخة مستقرة سابقة واضغط **Promote to Production** (أو **Rollback**).
3. يتم التبديل خلال ثوانٍ مع الحفاظ على سجل الإصدارات.

## 2. التراجع عن الكود في Git
```bash
git log --oneline -n 10
git revert <commit_sha>
git push origin main
```

## 3. التراجع عن قواعد أمان Firestore
```bash
git show <previous_commit_sha>:firestore.rules > firestore.rules
npm run rules:lint
firebase deploy --only firestore:rules
```

## 4. التراجع عن تحديث تطبيق أندرويد (APK)
- لا يسمح أندرويد بتثبيت `versionCode` أقل فوق إصدار أعلى مباشرةً.
- **التراجع التلقائي لنسخة البروفا (Staging Rollback):**
  1. افتح GitHub > تبويب **Actions** > **`Rollback Staging (Prova) APK`**.
  2. اضغط **Run workflow** واكتب وسم النسخة السابقة السليمة (مثل `staging-v1.0.0-4`).
  3. يعيد النظام بناء تلك النسخة تلقائياً برقم `versionCode` أعلى، وبنفس مفتاح التوقيع الثابت، وينشرها في **Releases** مع إرسال إشعار FCM فوري لهواتف البروفا.
- **التراجع التلقائي للنسخة الأصلية (Production Rollback):**
  1. افتح GitHub > تبويب **Actions** > **`Rollback Production APK`**.
  2. أدخل وسم الإصدار الأصلي المستقر السابق (مثل `v1.0.0-build.4`)، واكتب `ROLLBACK` للتأكيد.
  3. يعيد النظام بناء تلك النسخة برقم `versionCode` أعلى وبنفس مفتاح التوقيع وينشرها كأحدث إصدار (`make_latest: true`) في **Releases**؛ فيصل إشعار التحديث تلقائياً لهواتف جميع الطلاب عبر خدمة الإشعارات الدائمة في التطبيق (وعبر FCM `itqan_updates_prod` إن كان مفعّلاً).

## 5. النسخ الاحتياطي واستعادة البيانات (Backup & Restore)
- **تصدير نسخة احتياطية يدوية أو مجدولة من Firestore**:
  ```bash
  gcloud firestore export gs://<BACKUP_BUCKET_NAME>/backups/$(date +%Y-%m-%d) \
    --database='ai-studio-7b056376-6666-4af6-9b42-4e90cf388f97'
  ```
- **اختبار الاستعادة على بيئة تجربة (Dry-run Restore)**:
  ```bash
  gcloud firestore import gs://<BACKUP_BUCKET_NAME>/backups/<DATE> \
    --database='<STAGING_DATABASE_ID>'
  ```
- **توصية دورية**: اختبر استعادة نسخة احتياطية مرة واحدة شهرياً وتأكد من سلامة مجموعات `teachers`, `students`, `quizzes`, `submissions`, `question_bank`, `notifications`, و `app_releases`.
