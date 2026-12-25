export const BACKUP_FORMAT_ID = 'itqan-firestore-backup';
export const BACKUP_FORMAT_VERSION = 1;

export interface BackupEntry {
  id: string;
  parentId?: string;
  data: Record<string, unknown>;
}

export interface BackupCollections {
  approved_teachers: BackupEntry[];
  teachers: BackupEntry[];
  settings: BackupEntry[];
  students: BackupEntry[];
  question_bank: BackupEntry[];
  quizzes: BackupEntry[];
  quiz_questions: BackupEntry[];
  quiz_assignments: BackupEntry[];
  submissions: BackupEntry[];
  submission_answers: BackupEntry[];
  notifications: BackupEntry[];
  lessons: BackupEntry[];
  app_releases: BackupEntry[];
}

export interface BackupPayload {
  format: typeof BACKUP_FORMAT_ID;
  version: typeof BACKUP_FORMAT_VERSION;
  exportedAt: string;
  exportedByEmail: string;
  counts: Record<keyof BackupCollections, number>;
  data: BackupCollections;
}

export interface BackupValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  payload?: BackupPayload;
  totalDocs: number;
}

export const COLLECTION_KEYS: (keyof BackupCollections)[] = [
  'approved_teachers',
  'teachers',
  'settings',
  'students',
  'question_bank',
  'quizzes',
  'quiz_questions',
  'quiz_assignments',
  'submissions',
  'submission_answers',
  'notifications',
  'lessons',
  'app_releases',
];

const SAFE_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const SAFE_EMAIL_REGEX = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/;

export function isTimestampWrapper(val: unknown): val is { __itqanType: 'timestamp'; iso: string } {
  return (
    typeof val === 'object' &&
    val !== null &&
    (val as Record<string, unknown>).__itqanType === 'timestamp' &&
    typeof (val as Record<string, unknown>).iso === 'string'
  );
}

export function validateBackupPayload(raw: unknown): BackupValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      valid: false,
      errors: ['ملف النسخة الاحتياطية ليس بصيغة JSON صالحة للكائن الرئيسي.'],
      warnings,
      totalDocs: 0,
    };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT_ID) {
    errors.push('صيغة الملف غير مطابقة لنسخ منصة إتقان الاحتياطية.');
  }
  if (obj.version !== BACKUP_FORMAT_VERSION) {
    errors.push('إصدار ملف النسخة الاحتياطية غير مدعوم.');
  }
  if (typeof obj.exportedAt !== 'string' || !obj.exportedAt.trim()) {
    warnings.push('تاريخ إنشاء النسخة الاحتياطية مفقود.');
  }

  const dataObj = obj.data;
  if (typeof dataObj !== 'object' || dataObj === null || Array.isArray(dataObj)) {
    return {
      valid: false,
      errors: [...errors, 'بيانات المجموعات داخل ملف النسخة غير موجودة أو تالفة.'],
      warnings,
      totalDocs: 0,
    };
  }

  const rawData = dataObj as Record<string, unknown>;
  const normalizedData = {} as BackupCollections;
  const counts = {} as Record<keyof BackupCollections, number>;
  let totalDocs = 0;

  for (const key of COLLECTION_KEYS) {
    const entries = rawData[key];
    if (!Array.isArray(entries)) {
      normalizedData[key] = [];
      counts[key] = 0;
      warnings.push(`القسم (${key}) غير موجود في الملف وسيُعامل كقسم فارغ.`);
      continue;
    }

    const cleanEntries: BackupEntry[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] as Record<string, unknown> | null;
      if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || typeof entry.data !== 'object' || entry.data === null || Array.isArray(entry.data)) {
        errors.push(`سجل غير صالح في القسم (${key}) عند الموضع ${i + 1}.`);
        continue;
      }

      const id = entry.id.trim();
      if (key === 'approved_teachers') {
        if (!SAFE_EMAIL_REGEX.test(id.toLowerCase())) {
          errors.push(`بريد إلكتروني غير صالح في قائمة المعلمين المصرح لهم: ${id}`);
          continue;
        }
      } else if (!SAFE_ID_REGEX.test(id) || id.length > 128) {
        errors.push(`معرّف غير صالح في القسم (${key}): ${id}`);
        continue;
      }

      if ((key === 'quiz_questions' || key === 'quiz_assignments' || key === 'submission_answers') && (typeof entry.parentId !== 'string' || !SAFE_ID_REGEX.test(entry.parentId))) {
        errors.push(`معرّف السجل الأب مفقود أو غير صالح في (${key}) عند الموضع ${i + 1}.`);
        continue;
      }

      cleanEntries.push({
        id: key === 'approved_teachers' ? id.toLowerCase() : id,
        ...(entry.parentId ? { parentId: String(entry.parentId) } : {}),
        data: entry.data as Record<string, unknown>,
      });
    }

    normalizedData[key] = cleanEntries;
    counts[key] = cleanEntries.length;
    totalDocs += cleanEntries.length;
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, totalDocs };
  }

  return {
    valid: true,
    errors: [],
    warnings,
    totalDocs,
    payload: {
      format: BACKUP_FORMAT_ID,
      version: BACKUP_FORMAT_VERSION,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      exportedByEmail: typeof obj.exportedByEmail === 'string' ? obj.exportedByEmail : 'غير معروف',
      counts,
      data: normalizedData,
    },
  };
}

export function pickAllowedKeys(
  source: Record<string, unknown>,
  allowedKeys: string[]
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (key in source && source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}
