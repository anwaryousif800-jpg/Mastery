import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { colName, getChannelStorageItem, setChannelStorageItem } from './channel';
import { saveExportedFile } from './fileDownload';
import {
  BACKUP_FORMAT_ID,
  BACKUP_FORMAT_VERSION,
  BackupCollections,
  BackupEntry,
  BackupPayload,
  COLLECTION_KEYS,
  isTimestampWrapper,
  pickAllowedKeys,
} from './backupValidation';

const LAST_BACKUP_STORAGE_KEY = 'itqan_last_backup_meta_v1';

export interface LastBackupMeta {
  exportedAt: string;
  exportedByEmail: string;
  totalDocs: number;
  filename: string;
}

export interface RestoreOptions {
  mode: 'missing_only' | 'merge_update';
  dryRun: boolean;
  adminUid: string;
  adminEmail: string;
  onProgress?: (label: string, percent: number) => void;
}

export interface RestoreCollectionStat {
  key: keyof BackupCollections;
  label: string;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface RestoreReport {
  dryRun: boolean;
  mode: RestoreOptions['mode'];
  executedAt: string;
  stats: RestoreCollectionStat[];
  notes: string[];
  totalCreated: number;
  totalUpdated: number;
  totalSkipped: number;
  totalFailed: number;
}

export const COLLECTION_LABELS: Record<keyof BackupCollections, string> = {
  approved_teachers: 'المعلمون المصرح لهم',
  teachers: 'حسابات المعلمين المسجلة',
  settings: 'إعدادات المعلمين',
  students: 'الطلاب',
  question_bank: 'بنك الأسئلة',
  quizzes: 'الاختبارات',
  quiz_questions: 'أسئلة الاختبارات',
  quiz_assignments: 'تخصيص الاختبارات للطلاب',
  submissions: 'محاولات ونتائج الطلاب',
  submission_answers: 'إجابات الطلاب',
  notifications: 'الإشعارات',
  lessons: 'فيديوهات الشرح التعليمية',
  app_releases: 'بيانات تحديث الأندرويد',
};

function serializeValue(val: unknown): unknown {
  if (val instanceof Timestamp) {
    return { __itqanType: 'timestamp', iso: val.toDate().toISOString() };
  }
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return { __itqanType: 'timestamp', iso: (val as { toDate: () => Date }).toDate().toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (typeof val === 'object' && val !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = serializeValue(v);
      }
    }
    return out;
  }
  return val;
}

function deserializeValue(val: unknown): unknown {
  if (isTimestampWrapper(val)) {
    const parsed = new Date(val.iso);
    if (!Number.isNaN(parsed.getTime())) {
      return Timestamp.fromDate(parsed);
    }
    return serverTimestamp();
  }
  if (Array.isArray(val)) {
    return val.map(deserializeValue);
  }
  if (typeof val === 'object' && val !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = deserializeValue(v);
      }
    }
    return out;
  }
  return val;
}

function deserializeRecord(raw: Record<string, unknown>): Record<string, unknown> {
  return deserializeValue(raw) as Record<string, unknown>;
}

export function getLastBackupMeta(): LastBackupMeta | null {
  try {
    const raw = getChannelStorageItem(LAST_BACKUP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastBackupMeta;
    if (!parsed || typeof parsed.exportedAt !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveLastBackupMeta(meta: LastBackupMeta): void {
  setChannelStorageItem(LAST_BACKUP_STORAGE_KEY, JSON.stringify(meta));
}

export async function fetchDatabaseCountsSummary(): Promise<Record<keyof BackupCollections, number>> {
  const counts = {} as Record<keyof BackupCollections, number>;
  for (const key of COLLECTION_KEYS) counts[key] = 0;

  try {
    const [approvedSnap, teachersSnap, studentsSnap, bankSnap, quizzesSnap, subsSnap, notifSnap, lessonsSnap, relSnap] =
      await Promise.all([
        getDocs(query(collection(db, colName('approved_teachers')), limit(500))),
        getDocs(query(collection(db, colName('teachers')), limit(500))),
        getDocs(query(collection(db, colName('students')), limit(2000))),
        getDocs(query(collection(db, colName('question_bank')), limit(2000))),
        getDocs(query(collection(db, colName('quizzes')), limit(1000))),
        getDocs(query(collection(db, colName('submissions')), limit(3000))),
        getDocs(query(collection(db, colName('notifications')), limit(1000))),
        getDocs(query(collection(db, colName('lessons')), limit(500))),
        getDoc(doc(db, colName('app_releases'), 'android')),
      ]);

    counts.approved_teachers = approvedSnap.size;
    counts.teachers = teachersSnap.size;
    counts.students = studentsSnap.size;
    counts.question_bank = bankSnap.size;
    counts.quizzes = quizzesSnap.size;
    counts.submissions = subsSnap.size;
    counts.notifications = notifSnap.size;
    counts.lessons = lessonsSnap.size;
    counts.app_releases = relSnap.exists() ? 1 : 0;

    // Approximate settings count matches active teachers docs; exact count calculated during full backup
    counts.settings = teachersSnap.size;
    return counts;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'backup_summary');
  }
}

export async function createFullBackup(
  adminEmail: string,
  onProgress?: (label: string, percent: number) => void
): Promise<BackupPayload> {
  try {
    onProgress?.('جاري قراءة المعلمين والطلاب...', 15);
    const [approvedSnap, teachersSnap, studentsSnap, bankSnap] = await Promise.all([
      getDocs(query(collection(db, colName('approved_teachers')), limit(500))),
      getDocs(query(collection(db, colName('teachers')), limit(500))),
      getDocs(query(collection(db, colName('students')), limit(2000))),
      getDocs(query(collection(db, colName('question_bank')), limit(2000))),
    ]);

    onProgress?.('جاري قراءة إعدادات المعلمين...', 30);
    const settingsEntries: BackupEntry[] = [];
    for (const tDoc of teachersSnap.docs) {
      const sSnap = await getDoc(doc(db, colName('settings'), tDoc.id));
      if (sSnap.exists()) {
        settingsEntries.push({
          id: sSnap.id,
          data: serializeValue(sSnap.data()) as Record<string, unknown>,
        });
      }
    }

    onProgress?.('جاري قراءة الاختبارات وأسئلتها...', 50);
    const quizzesSnap = await getDocs(query(collection(db, colName('quizzes')), limit(1000)));
    const quizQuestions: BackupEntry[] = [];
    const quizAssignments: BackupEntry[] = [];
    for (const qDoc of quizzesSnap.docs) {
      const [qqSnap, qaSnap] = await Promise.all([
        getDocs(query(collection(db, colName('quizzes'), qDoc.id, 'questions'), limit(500))),
        getDocs(query(collection(db, colName('quizzes'), qDoc.id, 'assignments'), limit(1000))),
      ]);
      qqSnap.docs.forEach((d) => {
        quizQuestions.push({
          id: d.id,
          parentId: qDoc.id,
          data: serializeValue(d.data()) as Record<string, unknown>,
        });
      });
      qaSnap.docs.forEach((d) => {
        quizAssignments.push({
          id: d.id,
          parentId: qDoc.id,
          data: serializeValue(d.data()) as Record<string, unknown>,
        });
      });
    }

    onProgress?.('جاري قراءة محاولات وإجابات الطلاب...', 75);
    const submissionsSnap = await getDocs(query(collection(db, colName('submissions')), limit(3000)));
    const submissionAnswers: BackupEntry[] = [];
    for (const sDoc of submissionsSnap.docs) {
      const aSnap = await getDocs(query(collection(db, colName('submissions'), sDoc.id, 'answers'), limit(500)));
      aSnap.docs.forEach((d) => {
        submissionAnswers.push({
          id: d.id,
          parentId: sDoc.id,
          data: serializeValue(d.data()) as Record<string, unknown>,
        });
      });
    }

    onProgress?.('جاري قراءة الإشعارات والدروس وبيانات التطبيق...', 90);
    const [notifSnap, lessonsSnap, relSnap] = await Promise.all([
      getDocs(query(collection(db, colName('notifications')), limit(1000))),
      getDocs(query(collection(db, colName('lessons')), limit(500))),
      getDoc(doc(db, colName('app_releases'), 'android')),
    ]);

    const data: BackupCollections = {
      approved_teachers: approvedSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      teachers: teachersSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      settings: settingsEntries,
      students: studentsSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      question_bank: bankSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      quizzes: quizzesSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      quiz_questions: quizQuestions,
      quiz_assignments: quizAssignments,
      submissions: submissionsSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      submission_answers: submissionAnswers,
      notifications: notifSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      lessons: lessonsSnap.docs.map((d) => ({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      })),
      app_releases: relSnap.exists()
        ? [{ id: relSnap.id, data: serializeValue(relSnap.data()) as Record<string, unknown> }]
        : [],
    };

    const counts = {} as Record<keyof BackupCollections, number>;
    for (const key of COLLECTION_KEYS) {
      counts[key] = data[key].length;
    }

    onProgress?.('اكتمل تجهيز النسخة الاحتياطية', 100);

    return {
      format: BACKUP_FORMAT_ID,
      version: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      exportedByEmail: adminEmail.toLowerCase(),
      counts,
      data,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'full_backup');
  }
}

export async function downloadBackupJson(payload: BackupPayload): Promise<{ filename: string; message: string }> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const filename = `itqan-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}.json`;

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const saved = await saveExportedFile({
    filename,
    mimeType: 'application/json',
    blob,
  });

  const totalDocs = COLLECTION_KEYS.reduce((sum, key) => sum + (payload.counts[key] || 0), 0);
  saveLastBackupMeta({
    exportedAt: payload.exportedAt,
    exportedByEmail: payload.exportedByEmail,
    totalDocs,
    filename,
  });

  return { filename, message: saved.message };
}

export async function restoreBackupData(
  payload: BackupPayload,
  options: RestoreOptions
): Promise<RestoreReport> {
  const statsMap = new Map<keyof BackupCollections, RestoreCollectionStat>();
  for (const key of COLLECTION_KEYS) {
    statsMap.set(key, {
      key,
      label: COLLECTION_LABELS[key],
      total: payload.data[key].length,
      created: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
    });
  }

  const notes: string[] = [
    'كلمات مرور الطلاب محفوظة بأمان داخل نظام المصادقة (Firebase Auth) ولا تُخزّن داخل ملف النسخة الاحتياطية.',
  ];

  const getStat = (key: keyof BackupCollections) => statsMap.get(key)!;

  async function processEntries(
    key: keyof BackupCollections,
    entries: BackupEntry[],
    getRef: (entry: BackupEntry) => ReturnType<typeof doc>,
    buildCreate: (entry: BackupEntry, cleanData: Record<string, unknown>) => Record<string, unknown>,
    buildUpdate: ((entry: BackupEntry, cleanData: Record<string, unknown>) => Record<string, unknown>) | null,
    skipCreateReason?: (entry: BackupEntry) => string | null
  ) {
    const stat = getStat(key);
    for (const entry of entries) {
      try {
        const ref = getRef(entry);
        const existingSnap = await getDoc(ref);
        const cleanData = deserializeRecord(entry.data);

        if (existingSnap.exists()) {
          if (options.mode === 'missing_only' || !buildUpdate) {
            stat.skipped += 1;
            continue;
          }
          const updatePayload = buildUpdate(entry, cleanData);
          if (Object.keys(updatePayload).length === 0) {
            stat.skipped += 1;
            continue;
          }
          if (!options.dryRun) {
            await updateDoc(ref, updatePayload);
          }
          stat.updated += 1;
        } else {
          const skipReason = skipCreateReason ? skipCreateReason(entry) : null;
          if (skipReason) {
            stat.skipped += 1;
            continue;
          }
          const createPayload = buildCreate(entry, cleanData);
          if (!options.dryRun) {
            await setDoc(ref, createPayload);
          }
          stat.created += 1;
        }
      } catch (err) {
        console.error(`Restore error in ${key}/${entry.id}:`, err);
        stat.failed += 1;
      }
    }
  }

  options.onProgress?.('معالجة قائمة المعلمين المصرح لهم...', 10);
  await processEntries(
    'approved_teachers',
    payload.data.approved_teachers,
    (e) => doc(db, colName('approved_teachers'), e.id.toLowerCase()),
    (e, d) => ({
      email: e.id.toLowerCase(),
      name: String(d.name || 'معلم'),
      role: d.role === 'admin' ? 'admin' : 'teacher',
      active: d.active !== false,
      addedByUid: options.adminUid,
      addedByEmail: options.adminEmail.toLowerCase(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
    (_e, d) => ({
      name: String(d.name || 'معلم'),
      role: d.role === 'admin' ? 'admin' : 'teacher',
      active: d.active !== false,
      updatedAt: serverTimestamp(),
    })
  );

  // Teacher profile docs are self-created on Google Sign-In by security rules; admin can update existing ones only.
  if (payload.data.teachers.length > 0) {
    notes.push(
      'حسابات المعلمين غير المسجلة تُنشأ تلقائياً عند تسجيل دخول المعلم عبر Google اعتماداً على قائمة المعلمين المصرح لهم المستعادة.'
    );
  }
  await processEntries(
    'teachers',
    payload.data.teachers,
    (e) => doc(db, colName('teachers'), e.id),
    (_e, d) => d,
    (_e, d) => pickAllowedKeys(d, ['name', 'photoUrl', 'role', 'active']),
    () => 'يُنشأ تلقائياً عند دخول المعلم عبر Google'
  );

  options.onProgress?.('معالجة إعدادات المعلمين...', 20);
  await processEntries(
    'settings',
    payload.data.settings,
    (e) => doc(db, colName('settings'), e.id),
    (e, d) => ({
      ...pickAllowedKeys(d, [
        'defaultPreventScreenshot',
        'defaultPreventCopyPaste',
        'defaultShowResults',
        'defaultMaxWarnings',
        'defaultAiProctoring',
        'defaultCameraMicProctoring',
        'defaultEntryBatchWindowSeconds',
      ]),
      teacherId: e.id,
      defaultPreventScreenshot: Boolean(d.defaultPreventScreenshot ?? true),
      defaultPreventCopyPaste: Boolean(d.defaultPreventCopyPaste ?? true),
      defaultShowResults: Boolean(d.defaultShowResults ?? true),
      updatedAt: serverTimestamp(),
    }),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'defaultPreventScreenshot',
        'defaultPreventCopyPaste',
        'defaultShowResults',
        'defaultMaxWarnings',
        'defaultAiProctoring',
        'defaultCameraMicProctoring',
        'defaultEntryBatchWindowSeconds',
      ]),
      updatedAt: serverTimestamp(),
    })
  );

  options.onProgress?.('معالجة سجلات الطلاب...', 35);
  await processEntries(
    'students',
    payload.data.students,
    (e) => doc(db, colName('students'), e.id),
    (e, d) => ({
      ...pickAllowedKeys(d, ['name', 'code', 'username', 'email', 'contactEmail', 'phone', 'subjectTag', 'teacherId']),
      uid: e.id,
      createdAt: serverTimestamp(),
    }),
    (_e, d) => pickAllowedKeys(d, ['name', 'code', 'username', 'email', 'contactEmail', 'phone', 'subjectTag'])
  );

  options.onProgress?.('معالجة بنك الأسئلة...', 45);
  await processEntries(
    'question_bank',
    payload.data.question_bank,
    (e) => doc(db, colName('question_bank'), e.id),
    (_e, d) => ({
      ...pickAllowedKeys(d, ['teacherId', 'questionText', 'questionType', 'options', 'correctAnswer', 'points', 'subject']),
      createdAt: serverTimestamp(),
    }),
    (_e, d) => pickAllowedKeys(d, ['questionText', 'questionType', 'options', 'correctAnswer', 'points', 'subject'])
  );

  options.onProgress?.('معالجة الاختبارات والأسئلة المرتبطة...', 60);
  await processEntries(
    'quizzes',
    payload.data.quizzes,
    (e) => doc(db, colName('quizzes'), e.id),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'teacherId', 'title', 'subject', 'description', 'startTime', 'endTime', 'durationMinutes',
        'preventScreenshot', 'preventCopyPaste', 'showResultsImmediately',
        'isPrivate', 'isRandomized', 'maxAttempts', 'maxWarnings', 'aiProctoringEnabled',
        'cameraMicProctoringEnabled', 'entryBatchWindowSeconds', 'questionCount', 'totalPoints',
      ]),
      createdAt: serverTimestamp(),
    }),
    (_e, d) =>
      pickAllowedKeys(d, [
        'title', 'subject', 'description', 'startTime', 'endTime', 'durationMinutes',
        'preventScreenshot', 'preventCopyPaste', 'showResultsImmediately',
        'isPrivate', 'isRandomized', 'maxAttempts', 'maxWarnings', 'aiProctoringEnabled',
        'cameraMicProctoringEnabled', 'entryBatchWindowSeconds', 'questionCount', 'totalPoints',
      ])
  );

  await processEntries(
    'quiz_questions',
    payload.data.quiz_questions,
    (e) => doc(db, colName('quizzes'), e.parentId!, 'questions', e.id),
    (_e, d) =>
      pickAllowedKeys(d, [
        'teacherId', 'sourceBankId', 'questionText', 'questionType',
        'options', 'correctAnswer', 'points', 'subject', 'orderIndex',
      ]),
    (_e, d) =>
      pickAllowedKeys(d, [
        'sourceBankId', 'questionText', 'questionType',
        'options', 'correctAnswer', 'points', 'subject', 'orderIndex',
      ])
  );

  await processEntries(
    'quiz_assignments',
    payload.data.quiz_assignments,
    (e) => doc(db, colName('quizzes'), e.parentId!, 'assignments', e.id),
    (e, d) => ({
      quizId: e.parentId!,
      studentId: e.id,
      teacherId: String(d.teacherId || ''),
      assignedAt: serverTimestamp(),
    }),
    null
  );

  options.onProgress?.('معالجة محاولات وإجابات الطلاب...', 78);
  await processEntries(
    'submissions',
    payload.data.submissions,
    (e) => doc(db, colName('submissions'), e.id),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'quizId', 'quizTitle', 'quizSubject', 'teacherId', 'studentId', 'studentName',
        'studentCode', 'score', 'totalPoints', 'status', 'disqualificationReason',
        'warningsCount', 'warningHistory', 'extraChanceCount', 'extraChanceGranted',
        'completedAt',
      ]),
      startedAt: serverTimestamp(),
    }),
    (_e, d) =>
      pickAllowedKeys(d, [
        'score', 'status', 'disqualificationReason', 'completedAt',
        'warningsCount', 'warningHistory', 'extraChanceCount', 'extraChanceGranted',
      ])
  );

  await processEntries(
    'submission_answers',
    payload.data.submission_answers,
    (e) => doc(db, colName('submissions'), e.parentId!, 'answers', e.id),
    (e, d) => ({
      ...pickAllowedKeys(d, [
        'questionId', 'questionText', 'questionType',
        'correctAnswer', 'points', 'answerText', 'isCorrect', 'pointsEarned',
      ]),
      submissionId: e.parentId!,
    }),
    (_e, d) => pickAllowedKeys(d, ['isCorrect', 'pointsEarned'])
  );

  options.onProgress?.('معالجة الإشعارات وبيانات التحديث...', 92);
  await processEntries(
    'notifications',
    payload.data.notifications,
    (e) => doc(db, colName('notifications'), e.id),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'teacherId', 'senderName', 'senderRole', 'title', 'body',
        'subject', 'priority', 'targetType', 'targetTeacherKey', 'targetStudentIds',
      ]),
      createdAt: serverTimestamp(),
    }),
    null
  );

  await processEntries(
    'lessons',
    payload.data.lessons,
    (e) => doc(db, colName('lessons'), e.id),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'teacherId', 'teacherName', 'title', 'subject', 'summary',
        'voice', 'status', 'slides', 'durationEstimateSeconds',
      ]),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'title', 'subject', 'summary', 'voice', 'status', 'slides', 'durationEstimateSeconds',
      ]),
      updatedAt: serverTimestamp(),
    })
  );

  await processEntries(
    'app_releases',
    payload.data.app_releases,
    () => doc(db, colName('app_releases'), 'android'),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'latestVersionCode', 'latestVersionName', 'apkDownloadUrl', 'releaseNotes', 'forceUpdate',
      ]),
      platform: 'android',
      updatedByUid: options.adminUid,
      updatedAt: serverTimestamp(),
    }),
    (_e, d) => ({
      ...pickAllowedKeys(d, [
        'latestVersionCode', 'latestVersionName', 'apkDownloadUrl', 'releaseNotes', 'forceUpdate',
      ]),
      platform: 'android',
      updatedByUid: options.adminUid,
      updatedAt: serverTimestamp(),
    })
  );

  options.onProgress?.('اكتملت العملية', 100);

  const stats = Array.from(statsMap.values());
  return {
    dryRun: options.dryRun,
    mode: options.mode,
    executedAt: new Date().toISOString(),
    stats,
    notes,
    totalCreated: stats.reduce((s, x) => s + x.created, 0),
    totalUpdated: stats.reduce((s, x) => s + x.updated, 0),
    totalSkipped: stats.reduce((s, x) => s + x.skipped, 0),
    totalFailed: stats.reduce((s, x) => s + x.failed, 0),
  };
}
