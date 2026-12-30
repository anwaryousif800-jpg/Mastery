import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  createSecondaryAuthAccount,
  buildStudentLoginEmail,
} from './firebase';
import { IS_BETA, colName } from './channel';
import { sanitizeSceneSvg } from './sceneSvg';
import { parseExternalVideoUrl } from './videoEmbed';
import { isValidOptionalPhone, normalizePhoneNumber } from './studentContact';
import {
  AccountRecoveryRequest,
  AppNotification,
  AppRelease,
  BankQuestion,
  EducationalLesson,
  LessonAccent,
  LessonSlide,
  LessonSourceType,
  LessonVoice,
  Quiz,
  QuizQuestion,
  StudentAccount,
  StudentAnswer,
  Submission,
  TeacherInvite,
  TeacherProfile,
  TeacherSettings,
} from '../types';

function toIso(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return String(val);
}

// ====================
// Students
// ====================
export async function fetchStudentsForTeacher(teacherId: string, isAdmin = false): Promise<StudentAccount[]> {
  const path = colName('students');
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(500))
      : query(collection(db, path), where('teacherId', '==', teacherId), limit(500));
    const snap = await getDocs(q);
    const items: StudentAccount[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        uid: data.uid,
        name: data.name,
        code: data.code,
        username: data.username,
        email: data.email,
        contactEmail: data.contactEmail,
        phone: data.phone || undefined,
        subjectTag: data.subjectTag || undefined,
        teacherId: data.teacherId,
        createdAt: toIso(data.createdAt),
      };
    });
    return items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createStudentAccount(params: {
  teacherId: string;
  name: string;
  code: string;
  username: string;
  contactEmail?: string;
  phone?: string;
  subjectTag?: string;
  password: string;
}): Promise<StudentAccount> {
  const loginEmail = buildStudentLoginEmail(params.username);
  const cleanCode = params.code.trim();
  const cleanUsername = params.username.trim().toLowerCase();
  const cleanPhone = normalizePhoneNumber(params.phone || '');

  if (cleanPhone && !isValidOptionalPhone(cleanPhone)) {
    throw new Error('رقم الهاتف غير صحيح. أدخل من 8 إلى 15 رقماً (يمكن إضافة رمز الدولة +).');
  }

  // Check duplicate username or code in teacher's roster
  const existingStudents = await fetchStudentsForTeacher(params.teacherId, false);
  if (existingStudents.some((s) => s.username.toLowerCase() === cleanUsername)) {
    throw new Error('اسم المستخدم مسجل مسبقاً لطالب آخر');
  }
  if (existingStudents.some((s) => s.code.toLowerCase() === cleanCode.toLowerCase())) {
    throw new Error('كود الطالب مسجل مسبقاً لطالب آخر');
  }

  const uid = await createSecondaryAuthAccount(loginEmail, params.password);
  const path = `${colName('students')}/${uid}`;
  const docPayload: Record<string, unknown> = {
    uid,
    name: params.name.trim(),
    code: cleanCode,
    username: cleanUsername,
    email: loginEmail,
    teacherId: params.teacherId,
    createdAt: serverTimestamp(),
  };
  const cleanContactEmail = params.contactEmail ? params.contactEmail.trim().toLowerCase().slice(0, 200) : '';
  if (cleanContactEmail) {
    docPayload.contactEmail = cleanContactEmail;
  }
  if (cleanPhone) {
    docPayload.phone = cleanPhone;
  }
  if (params.subjectTag && params.subjectTag.trim()) {
    docPayload.subjectTag = params.subjectTag.trim().slice(0, 100);
  }

  try {
    await setDoc(doc(db, colName('students'), uid), docPayload);
    return {
      id: uid,
      uid,
      name: params.name.trim(),
      code: cleanCode,
      username: cleanUsername,
      email: loginEmail,
      contactEmail: cleanContactEmail || undefined,
      phone: cleanPhone || undefined,
      subjectTag: params.subjectTag?.trim() || undefined,
      teacherId: params.teacherId,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStudentAccount(params: {
  studentId: string;
  teacherId: string;
  name: string;
  code: string;
  username: string;
  email: string;
  contactEmail?: string;
  phone?: string;
  subjectTag?: string;
  existingRoster?: StudentAccount[];
}): Promise<StudentAccount> {
  const cleanName = params.name.trim().slice(0, 120);
  const cleanCode = params.code.trim();
  const cleanUsername = params.username.trim().toLowerCase();
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanContactEmail = (params.contactEmail || '').trim().toLowerCase().slice(0, 200);
  const cleanPhone = normalizePhoneNumber(params.phone || '');
  const cleanSubjectTag = (params.subjectTag || '').trim().slice(0, 100);

  if (cleanName.length < 2) {
    throw new Error('اسم الطالب يجب أن يتكون من حرفين على الأقل.');
  }
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cleanCode)) {
    throw new Error('كود الطالب يجب أن يتكون من 2 إلى 64 حرفاً إنجليزياً أو أرقاماً أو شرطة فقط.');
  }
  if (cleanUsername.length < 2 || cleanUsername.length > 100) {
    throw new Error('اسم المستخدم يجب أن يكون بين حرفين و100 حرف.');
  }
  if (
    cleanEmail.length < 3 ||
    cleanEmail.length > 200 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
  ) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }
  if (cleanContactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanContactEmail)) {
    throw new Error('البريد الإلكتروني الشخصي غير صحيح.');
  }
  if (cleanPhone && !isValidOptionalPhone(cleanPhone)) {
    throw new Error('رقم الهاتف غير صحيح. أدخل من 8 إلى 15 رقماً (يمكن إضافة رمز الدولة +).');
  }

  // Check duplicate username or code within the same teacher's roster
  const roster =
    params.existingRoster?.filter((s) => s.teacherId === params.teacherId) ??
    (await fetchStudentsForTeacher(params.teacherId, false));
  if (
    roster.some(
      (s) => s.id !== params.studentId && s.username.toLowerCase() === cleanUsername
    )
  ) {
    throw new Error('اسم المستخدم مستخدم بالفعل لطالب آخر لدى نفس المعلم.');
  }
  if (
    roster.some(
      (s) => s.id !== params.studentId && s.code.toLowerCase() === cleanCode.toLowerCase()
    )
  ) {
    throw new Error('كود الطالب مستخدم بالفعل لطالب آخر لدى نفس المعلم.');
  }

  const path = `${colName('students')}/${params.studentId}`;
  try {
    await updateDoc(doc(db, colName('students'), params.studentId), {
      name: cleanName,
      code: cleanCode,
      username: cleanUsername,
      email: cleanEmail,
      contactEmail: cleanContactEmail,
      phone: cleanPhone,
      subjectTag: cleanSubjectTag,
    });
    return {
      id: params.studentId,
      uid: params.studentId,
      name: cleanName,
      code: cleanCode,
      username: cleanUsername,
      email: cleanEmail,
      contactEmail: cleanContactEmail || undefined,
      phone: cleanPhone || undefined,
      subjectTag: cleanSubjectTag || undefined,
      teacherId: params.teacherId,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStudentAccount(studentId: string): Promise<void> {
  const path = `${colName('students')}/${studentId}`;
  try {
    await deleteDoc(doc(db, colName('students'), studentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ====================
// Question Bank
// ====================
export async function fetchQuestionBank(teacherId: string, isAdmin = false): Promise<BankQuestion[]> {
  const path = colName('question_bank');
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(500))
      : query(collection(db, path), where('teacherId', '==', teacherId), limit(500));
    const snap = await getDocs(q);
    const list: BankQuestion[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        teacherId: data.teacherId,
        questionText: data.questionText,
        questionType: data.questionType,
        options: data.options ?? [],
        correctAnswer: data.correctAnswer || '',
        points: Number(data.points) || 1,
        subject: data.subject || 'عام',
        createdAt: toIso(data.createdAt),
      };
    });
    return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createBankQuestion(
  question: Omit<BankQuestion, 'id' | 'createdAt'>
): Promise<BankQuestion> {
  const path = colName('question_bank');
  const payload: Record<string, unknown> = {
    teacherId: question.teacherId,
    questionText: question.questionText.trim(),
    questionType: question.questionType,
    options: question.options,
    correctAnswer: question.correctAnswer ?? '',
    points: Math.max(0.5, Number(question.points) || 1),
    subject: (question.subject || 'عام').trim(),
    createdAt: serverTimestamp(),
  };
  try {
    const ref = await addDoc(collection(db, path), payload);
    return {
      ...question,
      id: ref.id,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateBankQuestion(
  questionId: string,
  updates: Partial<Omit<BankQuestion, 'id' | 'teacherId' | 'createdAt'>>
): Promise<void> {
  const path = `${colName('question_bank')}/${questionId}`;
  try {
    await updateDoc(doc(db, colName('question_bank'), questionId), updates as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteBankQuestion(questionId: string): Promise<void> {
  const path = `${colName('question_bank')}/${questionId}`;
  try {
    await deleteDoc(doc(db, colName('question_bank'), questionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function bulkImportBankQuestions(
  questions: Omit<BankQuestion, 'id' | 'createdAt'>[]
): Promise<void> {
  const path = colName('question_bank');
  try {
    const chunkSize = 400;
    for (let i = 0; i < questions.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = questions.slice(i, i + chunkSize);
      for (const q of chunk) {
        const ref = doc(collection(db, path));
        batch.set(ref, {
          teacherId: q.teacherId,
          questionText: q.questionText.trim(),
          questionType: q.questionType,
          options: q.options,
          correctAnswer: q.correctAnswer ?? '',
          points: Math.max(0.5, Number(q.points) || 1),
          subject: (q.subject || 'عام').trim(),
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ====================
// Quizzes
// ====================
function mapQuizDoc(id: string, data: Record<string, unknown>): Quiz {
  return {
    id,
    teacherId: String(data.teacherId || ''),
    title: String(data.title || ''),
    subject: data.subject ? String(data.subject) : 'عام',
    description: data.description ? String(data.description) : '',
    startTime: String(data.startTime || ''),
    endTime: String(data.endTime || ''),
    durationMinutes: Number(data.durationMinutes) || 30,
    preventScreenshot: Boolean(data.preventScreenshot),
    preventCopyPaste: Boolean(data.preventCopyPaste),
    showResultsImmediately: Boolean(data.showResultsImmediately),
    isPrivate: Boolean(data.isPrivate),
    isRandomized: Boolean(data.isRandomized),
    maxAttempts: Number(data.maxAttempts ?? 1),
    maxWarnings: Number(data.maxWarnings ?? 3),
    aiProctoringEnabled: data.aiProctoringEnabled !== false,
    cameraMicProctoringEnabled: Boolean(data.cameraMicProctoringEnabled),
    entryBatchWindowSeconds: Number(data.entryBatchWindowSeconds ?? 8),
    questionCount: Number(data.questionCount ?? 0),
    totalPoints: Number(data.totalPoints ?? 0),
    createdAt: toIso(data.createdAt),
  };
}

export async function fetchQuizzesForTeacher(teacherId: string, isAdmin = false): Promise<Quiz[]> {
  const path = colName('quizzes');
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(200))
      : query(collection(db, path), where('teacherId', '==', teacherId), limit(200));
    const snap = await getDocs(q);
    const items: Quiz[] = snap.docs.map((d) => mapQuizDoc(d.id, d.data()));
    return items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchQuizzesForStudent(teacherId: string): Promise<Quiz[]> {
  const path = colName('quizzes');
  try {
    const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(200));
    const snap = await getDocs(q);
    const items: Quiz[] = snap.docs.map((d) => mapQuizDoc(d.id, d.data()));
    return items.sort((a, b) => a.startTime.localeCompare(b.startTime));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchQuizById(quizId: string): Promise<Quiz | null> {
  const path = `${colName('quizzes')}/${quizId}`;
  try {
    const snap = await getDoc(doc(db, colName('quizzes'), quizId));
    if (!snap.exists()) return null;
    return mapQuizDoc(snap.id, snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchQuizQuestions(quizId: string): Promise<QuizQuestion[]> {
  const path = `${colName('quizzes')}/${quizId}/questions`;
  try {
    const snap = await getDocs(query(collection(db, colName('quizzes'), quizId, 'questions'), limit(300)));
    const list: QuizQuestion[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        teacherId: data.teacherId,
        sourceBankId: data.sourceBankId,
        questionText: data.questionText,
        questionType: data.questionType,
        options: data.options ?? [],
        correctAnswer: data.correctAnswer || '',
        points: Number(data.points) || 1,
        subject: data.subject || 'عام',
        orderIndex: Number(data.orderIndex ?? 0),
      };
    });
    return list.sort((a, b) => a.orderIndex - b.orderIndex);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchQuizAssignments(quizId: string): Promise<string[]> {
  const path = `${colName('quizzes')}/${quizId}/assignments`;
  try {
    const snap = await getDocs(query(collection(db, colName('quizzes'), quizId, 'assignments'), limit(500)));
    return snap.docs.map((d) => d.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function checkStudentQuizAssignment(quizId: string, studentId: string): Promise<boolean> {
  const path = `${colName('quizzes')}/${quizId}/assignments/${studentId}`;
  try {
    const snap = await getDoc(doc(db, colName('quizzes'), quizId, 'assignments', studentId));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveQuizWithDetails(params: {
  quizId?: string;
  teacherId: string;
  ownerTeacherId?: string;
  title: string;
  subject?: string;
  description?: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  preventScreenshot: boolean;
  preventCopyPaste: boolean;
  showResultsImmediately: boolean;
  isPrivate: boolean;
  isRandomized: boolean;
  maxAttempts: number;
  maxWarnings?: number;
  aiProctoringEnabled?: boolean;
  cameraMicProctoringEnabled?: boolean;
  entryBatchWindowSeconds?: number;
  questions: BankQuestion[];
  assignedStudentIds: string[];
}): Promise<string> {
  const totalPoints = params.questions.reduce((acc, q) => acc + (Number(q.points) || 1), 0);
  const safeTitle = params.title.trim().slice(0, 200) || 'اختبار بدون عنوان';
  const safeDescription = (params.description || '').trim().slice(0, 1000);
  const safeSubject = (params.subject || 'عام').trim().slice(0, 100) || 'عام';
  const safeDuration = Math.max(0.25, Math.min(1440, Number(params.durationMinutes) || 30));
  const safeMaxAttempts = Math.max(0, Math.min(100, Math.round(Number(params.maxAttempts) || 0)));
  const safeMaxWarnings = Math.max(1, Math.min(10, Math.round(params.maxWarnings ?? 3)));
  const safeAiProctoring = params.aiProctoringEnabled !== false;
  const safeCameraMicProctoring = Boolean(params.cameraMicProctoringEnabled);
  const safeEntryWindow = Math.max(0, Math.min(60, Math.round(params.entryBatchWindowSeconds ?? 8)));
  const safeTotalPoints = Math.max(0, Math.min(100000, totalPoints));

  let targetQuizId = params.quizId;
  let ownerTeacherId = params.ownerTeacherId || params.teacherId;

  if (targetQuizId) {
    const path = `${colName('quizzes')}/${targetQuizId}`;
    // Always preserve the quiz's real owner teacherId so Admin edits pass Firestore subcollection rules
    try {
      const existingQuizSnap = await getDoc(doc(db, colName('quizzes'), targetQuizId));
      if (existingQuizSnap.exists()) {
        const existingOwner = existingQuizSnap.data()?.teacherId;
        if (typeof existingOwner === 'string' && existingOwner.trim()) {
          ownerTeacherId = existingOwner.trim();
        }
      }
    } catch {
      // Fall back to provided ownerTeacherId / teacherId
    }
    try {
      await updateDoc(doc(db, colName('quizzes'), targetQuizId), {
        title: safeTitle,
        subject: safeSubject,
        description: safeDescription,
        startTime: String(params.startTime).slice(0, 64),
        endTime: String(params.endTime).slice(0, 64),
        durationMinutes: safeDuration,
        preventScreenshot: Boolean(params.preventScreenshot),
        preventCopyPaste: Boolean(params.preventCopyPaste),
        showResultsImmediately: Boolean(params.showResultsImmediately),
        isPrivate: Boolean(params.isPrivate),
        isRandomized: Boolean(params.isRandomized),
        maxAttempts: safeMaxAttempts,
        maxWarnings: safeMaxWarnings,
        aiProctoringEnabled: safeAiProctoring,
        cameraMicProctoringEnabled: safeCameraMicProctoring,
        entryBatchWindowSeconds: safeEntryWindow,
        questionCount: Math.min(1000, params.questions.length),
        totalPoints: safeTotalPoints,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  } else {
    const path = colName('quizzes');
    try {
      const ref = await addDoc(collection(db, path), {
        teacherId: params.teacherId,
        title: safeTitle,
        subject: safeSubject,
        description: safeDescription,
        startTime: String(params.startTime).slice(0, 64),
        endTime: String(params.endTime).slice(0, 64),
        durationMinutes: safeDuration,
        preventScreenshot: Boolean(params.preventScreenshot),
        preventCopyPaste: Boolean(params.preventCopyPaste),
        showResultsImmediately: Boolean(params.showResultsImmediately),
        isPrivate: Boolean(params.isPrivate),
        isRandomized: Boolean(params.isRandomized),
        maxAttempts: safeMaxAttempts,
        maxWarnings: safeMaxWarnings,
        aiProctoringEnabled: safeAiProctoring,
        cameraMicProctoringEnabled: safeCameraMicProctoring,
        entryBatchWindowSeconds: safeEntryWindow,
        questionCount: Math.min(1000, params.questions.length),
        totalPoints: safeTotalPoints,
        createdAt: serverTimestamp(),
      });
      targetQuizId = ref.id;
      ownerTeacherId = params.teacherId;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  // Sync subcollection questions
  const qPath = `${colName('quizzes')}/${targetQuizId}/questions`;
  try {
    const existingQSnap = await getDocs(collection(db, colName('quizzes'), targetQuizId, 'questions'));
    const batch = writeBatch(db);
    existingQSnap.docs.forEach((d) => batch.delete(d.ref));

    params.questions.forEach((q, idx) => {
      const newQRef = doc(collection(db, colName('quizzes'), targetQuizId!, 'questions'));
      const cleanOptions = Array.isArray(q.options)
        ? q.options.slice(0, 20).map((opt) => String(opt ?? ''))
        : q.options && typeof q.options === 'object' && Array.isArray(q.options.pairs)
          ? { pairs: q.options.pairs.slice(0, 20) }
          : [];
      batch.set(newQRef, {
        teacherId: ownerTeacherId,
        sourceBankId: String(q.id || '').slice(0, 128),
        questionText: String(q.questionText || '').trim().slice(0, 2000) || 'سؤال',
        questionType: q.questionType,
        options: cleanOptions,
        correctAnswer: String(q.correctAnswer || '').slice(0, 2000),
        points: Math.max(0.5, Math.min(1000, Number(q.points) || 1)),
        subject: String(q.subject || 'عام').trim().slice(0, 100) || 'عام',
        orderIndex: Math.min(1000, idx),
      });
    });

    // Sync assignments via diff so unchanged assignments don't trigger update on delete+set
    const existingAssignSnap = await getDocs(collection(db, colName('quizzes'), targetQuizId, 'assignments'));
    const desiredIds = new Set(
      params.isPrivate
        ? params.assignedStudentIds.map((sid) => String(sid || '').trim()).filter(Boolean)
        : []
    );
    const existingAssignIds = new Set<string>();
    existingAssignSnap.docs.forEach((d) => {
      existingAssignIds.add(d.id);
      if (!desiredIds.has(d.id)) {
        batch.delete(d.ref);
      }
    });

    desiredIds.forEach((cleanSid) => {
      if (existingAssignIds.has(cleanSid)) return;
      const assignRef = doc(db, colName('quizzes'), targetQuizId!, 'assignments', cleanSid);
      batch.set(assignRef, {
        quizId: targetQuizId,
        studentId: cleanSid,
        teacherId: ownerTeacherId,
        assignedAt: serverTimestamp(),
      });
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, qPath);
  }

  return targetQuizId;
}

export async function deleteQuiz(quizId: string): Promise<void> {
  const path = `${colName('quizzes')}/${quizId}`;
  try {
    const batch = writeBatch(db);
    const qSnap = await getDocs(collection(db, colName('quizzes'), quizId, 'questions'));
    qSnap.docs.forEach((d) => batch.delete(d.ref));
    const aSnap = await getDocs(collection(db, colName('quizzes'), quizId, 'assignments'));
    aSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, colName('quizzes'), quizId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ====================
// Submissions & Answers
// ====================
function mapSubmissionDoc(id: string, data: Record<string, unknown>): Submission {
  return {
    id,
    quizId: String(data.quizId || ''),
    quizTitle: String(data.quizTitle || ''),
    quizSubject: data.quizSubject ? String(data.quizSubject) : undefined,
    teacherId: String(data.teacherId || ''),
    studentId: String(data.studentId || ''),
    studentName: String(data.studentName || ''),
    studentCode: String(data.studentCode || ''),
    score: Number(data.score ?? 0),
    totalPoints: Number(data.totalPoints ?? 0),
    status: data.status as Submission['status'],
    disqualificationReason: data.disqualificationReason ? String(data.disqualificationReason) : undefined,
    warningsCount: Number(data.warningsCount ?? 0),
    warningHistory: data.warningHistory ? String(data.warningHistory) : '',
    extraChanceCount: Number(data.extraChanceCount ?? 0),
    extraChanceGranted: Boolean(data.extraChanceGranted),
    startedAt: toIso(data.startedAt),
    completedAt: data.completedAt ? toIso(data.completedAt) : undefined,
  };
}

export async function fetchSubmissionsForTeacher(teacherId: string, isAdmin = false): Promise<Submission[]> {
  const path = colName('submissions');
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(500))
      : query(collection(db, path), where('teacherId', '==', teacherId), limit(500));
    const snap = await getDocs(q);
    const items: Submission[] = snap.docs.map((d) => mapSubmissionDoc(d.id, d.data()));
    return items.sort((a, b) => b.score - a.score);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchStudentSubmissionsForQuiz(studentId: string, quizId: string): Promise<Submission[]> {
  const path = colName('submissions');
  try {
    const q = query(collection(db, path), where('studentId', '==', studentId), limit(200));
    const snap = await getDocs(q);
    const items: Submission[] = snap.docs
      .map((d) => mapSubmissionDoc(d.id, d.data()))
      .filter((s) => s.quizId === quizId);
    return items.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchSubmissionsForStudent(studentId: string): Promise<Submission[]> {
  const path = colName('submissions');
  try {
    const q = query(collection(db, path), where('studentId', '==', studentId), limit(150));
    const snap = await getDocs(q);
    const items: Submission[] = snap.docs.map((d) => mapSubmissionDoc(d.id, d.data()));
    return items.sort((a, b) =>
      (b.completedAt || b.startedAt || '').localeCompare(a.completedAt || a.startedAt || '')
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSubmission(params: {
  quizId: string;
  quizTitle: string;
  quizSubject?: string;
  teacherId: string;
  studentId: string;
  studentName: string;
  studentCode: string;
  totalPoints: number;
}): Promise<string> {
  const path = colName('submissions');
  try {
    const payload: Record<string, unknown> = {
      quizId: params.quizId,
      quizTitle: params.quizTitle,
      teacherId: params.teacherId,
      studentId: params.studentId,
      studentName: params.studentName,
      studentCode: params.studentCode,
      score: 0,
      totalPoints: params.totalPoints,
      status: 'in_progress',
      warningsCount: 0,
      warningHistory: '',
      extraChanceCount: 0,
      extraChanceGranted: false,
      startedAt: serverTimestamp(),
    };
    if (params.quizSubject) {
      payload.quizSubject = params.quizSubject.trim().slice(0, 100);
    }
    const ref = await addDoc(collection(db, path), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function completeSubmission(params: {
  submissionId: string;
  score: number;
  answerRecords: Omit<StudentAnswer, 'id'>[];
  warningsCount?: number;
  warningHistory?: string;
}): Promise<void> {
  const path = `${colName('submissions')}/${params.submissionId}`;
  try {
    const batch = writeBatch(db);
    for (const ans of params.answerRecords) {
      const ansRef = doc(collection(db, colName('submissions'), params.submissionId, 'answers'));
      const ansPayload: Record<string, unknown> = {
        submissionId: params.submissionId,
        questionId: ans.questionId,
        questionText: ans.questionText,
        questionType: ans.questionType,
        points: ans.points,
        answerText: ans.answerText,
        isCorrect: ans.isCorrect,
        pointsEarned: ans.pointsEarned,
      };
      if (ans.correctAnswer) {
        ansPayload.correctAnswer = ans.correctAnswer;
      }
      batch.set(ansRef, ansPayload);
    }

    const updatePayload: Record<string, unknown> = {
      score: params.score,
      status: 'completed',
      completedAt: serverTimestamp(),
    };
    if (typeof params.warningsCount === 'number') {
      updatePayload.warningsCount = Math.max(0, Math.min(50, Math.round(params.warningsCount)));
    }
    if (typeof params.warningHistory === 'string') {
      updatePayload.warningHistory = params.warningHistory.slice(0, 2000);
    }

    batch.update(doc(db, colName('submissions'), params.submissionId), updatePayload);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordSubmissionWarning(
  submissionId: string,
  warningsCount: number,
  warningHistory: string
): Promise<void> {
  const path = `${colName('submissions')}/${submissionId}`;
  try {
    await updateDoc(doc(db, colName('submissions'), submissionId), {
      warningsCount: Math.max(0, Math.min(50, Math.round(warningsCount))),
      warningHistory: warningHistory.slice(0, 2000),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function disqualifySubmission(
  submissionId: string,
  reason: string,
  warningsCount?: number,
  warningHistory?: string
): Promise<void> {
  const path = `${colName('submissions')}/${submissionId}`;
  try {
    const payload: Record<string, unknown> = {
      status: 'disqualified',
      disqualificationReason: reason.slice(0, 500),
      completedAt: serverTimestamp(),
    };
    if (typeof warningsCount === 'number') {
      payload.warningsCount = Math.max(0, Math.min(50, Math.round(warningsCount)));
    }
    if (typeof warningHistory === 'string') {
      payload.warningHistory = warningHistory.slice(0, 2000);
    }
    await updateDoc(doc(db, colName('submissions'), submissionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function grantExtraChance(submission: Submission): Promise<void> {
  const path = `${colName('submissions')}/${submission.id}`;
  try {
    await updateDoc(doc(db, colName('submissions'), submission.id), {
      status: 'reset',
      extraChanceGranted: true,
      extraChanceCount: (submission.extraChanceCount || 0) + 1,
      warningsCount: 0,
      disqualificationReason: '',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSubmissionStatus(
  submissionId: string,
  updates: { status?: Submission['status']; score?: number }
): Promise<void> {
  const path = `${colName('submissions')}/${submissionId}`;
  try {
    await updateDoc(doc(db, colName('submissions'), submissionId), updates as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function batchResetSubmissions(submissionIds: string[]): Promise<void> {
  const path = colName('submissions');
  try {
    const chunkSize = 400;
    for (let i = 0; i < submissionIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      submissionIds.slice(i, i + chunkSize).forEach((id) => {
        batch.update(doc(db, colName('submissions'), id), { status: 'reset' });
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function clearSubmissionsForTeacher(submissionIds: string[]): Promise<void> {
  const path = colName('submissions');
  try {
    const chunkSize = 400;
    for (let i = 0; i < submissionIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      submissionIds.slice(i, i + chunkSize).forEach((id) => {
        batch.delete(doc(db, colName('submissions'), id));
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchSubmissionAnswers(submissionId: string): Promise<StudentAnswer[]> {
  const path = `${colName('submissions')}/${submissionId}/answers`;
  try {
    const snap = await getDocs(query(collection(db, colName('submissions'), submissionId, 'answers'), limit(300)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        submissionId: data.submissionId,
        questionId: data.questionId,
        questionText: data.questionText,
        questionType: data.questionType,
        correctAnswer: data.correctAnswer,
        points: Number(data.points ?? 0),
        answerText: data.answerText || '',
        isCorrect: Boolean(data.isCorrect),
        pointsEarned: Number(data.pointsEarned ?? 0),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateAnswerGrading(
  submissionId: string,
  answerId: string,
  isCorrect: boolean,
  pointsEarned: number,
  newSubmissionScore: number
): Promise<void> {
  const path = `${colName('submissions')}/${submissionId}/answers/${answerId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, colName('submissions'), submissionId, 'answers', answerId), {
      isCorrect,
      pointsEarned,
    });
    batch.update(doc(db, colName('submissions'), submissionId), {
      score: newSubmissionScore,
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ====================
// Teacher Settings
// ====================
export async function fetchTeacherSettings(teacherId: string): Promise<TeacherSettings> {
  const path = `${colName('settings')}/${teacherId}`;
  try {
    const snap = await getDoc(doc(db, colName('settings'), teacherId));
    if (!snap.exists()) {
      return {
        teacherId,
        defaultPreventScreenshot: true,
        defaultPreventCopyPaste: true,
        defaultShowResults: true,
        defaultMaxWarnings: 3,
        defaultAiProctoring: true,
        defaultCameraMicProctoring: false,
        defaultEntryBatchWindowSeconds: 8,
      };
    }
    const data = snap.data();
    return {
      teacherId: data.teacherId,
      defaultPreventScreenshot: Boolean(data.defaultPreventScreenshot),
      defaultPreventCopyPaste: Boolean(data.defaultPreventCopyPaste),
      defaultShowResults: Boolean(data.defaultShowResults),
      defaultMaxWarnings: Number(data.defaultMaxWarnings ?? 3),
      defaultAiProctoring: data.defaultAiProctoring !== false,
      defaultCameraMicProctoring: Boolean(data.defaultCameraMicProctoring),
      defaultEntryBatchWindowSeconds: Number(data.defaultEntryBatchWindowSeconds ?? 8),
      updatedAt: toIso(data.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveTeacherSettings(settings: Omit<TeacherSettings, 'updatedAt'>): Promise<void> {
  const path = `${colName('settings')}/${settings.teacherId}`;
  try {
    await setDoc(doc(db, colName('settings'), settings.teacherId), {
      teacherId: settings.teacherId,
      defaultPreventScreenshot: settings.defaultPreventScreenshot,
      defaultPreventCopyPaste: settings.defaultPreventCopyPaste,
      defaultShowResults: settings.defaultShowResults,
      defaultMaxWarnings: Math.max(1, Math.min(10, Math.round(settings.defaultMaxWarnings ?? 3))),
      defaultAiProctoring: settings.defaultAiProctoring !== false,
      defaultCameraMicProctoring: Boolean(settings.defaultCameraMicProctoring),
      defaultEntryBatchWindowSeconds: Math.max(0, Math.min(60, Math.round(settings.defaultEntryBatchWindowSeconds ?? 8))),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ====================
// Admin: Approved Teachers & Teacher Role Management
// ====================
export async function fetchApprovedTeachers(): Promise<TeacherInvite[]> {
  const path = colName('approved_teachers');
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    const items: TeacherInvite[] = snap.docs.map((d) => {
      const data = d.data();
      const role: 'admin' | 'teacher' = data.role === 'admin' ? 'admin' : 'teacher';
      return {
        id: d.id,
        email: String(data.email || d.id).toLowerCase(),
        name: String(data.name || ''),
        role,
        active: data.active !== false,
        canEditQuizzes: role === 'admin' ? true : data.canEditQuizzes === true,
        addedByUid: String(data.addedByUid || ''),
        addedByEmail: String(data.addedByEmail || ''),
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
      };
    });
    return items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllTeachers(): Promise<TeacherProfile[]> {
  const path = colName('teachers');
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    const items: TeacherProfile[] = snap.docs.map((d) => {
      const data = d.data();
      const role: 'admin' | 'teacher' = data.role === 'admin' ? 'admin' : 'teacher';
      return {
        uid: String(data.uid || d.id),
        email: String(data.email || '').toLowerCase(),
        name: String(data.name || 'معلم'),
        photoUrl: data.photoUrl ? String(data.photoUrl) : undefined,
        role,
        active: data.active !== false,
        canEditQuizzes: role === 'admin' ? true : data.canEditQuizzes === true,
        createdAt: toIso(data.createdAt),
      };
    });
    return items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addTeacherInvite(params: {
  email: string;
  name: string;
  role: 'teacher' | 'admin';
  canEditQuizzes?: boolean;
  addedByUid: string;
  addedByEmail: string;
}): Promise<void> {
  const cleanEmail = params.email.trim().toLowerCase();
  const path = `${colName('approved_teachers')}/${cleanEmail}`;
  const allowEdit = params.role === 'admin' ? true : Boolean(params.canEditQuizzes);
  try {
    await setDoc(doc(db, colName('approved_teachers'), cleanEmail), {
      email: cleanEmail,
      name: params.name.trim(),
      role: params.role,
      active: true,
      canEditQuizzes: allowEdit,
      addedByUid: params.addedByUid,
      addedByEmail: params.addedByEmail.toLowerCase(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTeacherInvite(
  email: string,
  updates: { name?: string; role?: 'teacher' | 'admin'; active?: boolean; canEditQuizzes?: boolean }
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const path = `${colName('approved_teachers')}/${cleanEmail}`;
  try {
    await updateDoc(doc(db, colName('approved_teachers'), cleanEmail), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTeacherInvite(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const path = `${colName('approved_teachers')}/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, colName('approved_teachers'), cleanEmail));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateTeacherAccess(
  teacherId: string,
  updates: { role?: 'teacher' | 'admin'; active?: boolean; canEditQuizzes?: boolean }
): Promise<void> {
  const path = `${colName('teachers')}/${teacherId}`;
  try {
    await updateDoc(doc(db, colName('teachers'), teacherId), updates as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTeacherAccount(teacherId: string): Promise<void> {
  const path = `${colName('teachers')}/${teacherId}`;
  try {
    await deleteDoc(doc(db, colName('teachers'), teacherId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ====================
// Notifications (Teacher/Admin -> Isolated Students)
// ====================
function mapNotificationDoc(id: string, data: Record<string, unknown>): AppNotification {
  const rawTarget = String(data.targetType || 'all');
  const targetType: AppNotification['targetType'] =
    rawTarget === 'selected' ||
    rawTarget === 'global_all' ||
    rawTarget === 'global_teachers' ||
    rawTarget === 'global_students'
      ? rawTarget
      : 'all';
  return {
    id,
    teacherId: String(data.teacherId || ''),
    senderName: String(data.senderName || 'المعلم'),
    senderRole: data.senderRole === 'admin' ? 'admin' : 'teacher',
    title: String(data.title || ''),
    body: String(data.body || ''),
    subject: data.subject ? String(data.subject) : undefined,
    priority:
      data.priority === 'urgent' || data.priority === 'important' ? data.priority : 'normal',
    targetType,
    targetTeacherKey: data.targetTeacherKey ? String(data.targetTeacherKey) : undefined,
    targetStudentIds: Array.isArray(data.targetStudentIds)
      ? data.targetStudentIds.map((v) => String(v))
      : [],
    createdAt: toIso(data.createdAt),
  };
}

export async function fetchNotificationsForTeacher(teacherId: string): Promise<AppNotification[]> {
  const path = colName('notifications');
  try {
    const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapNotificationDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchInboxNotificationsForTeacher(): Promise<AppNotification[]> {
  const path = colName('notifications');
  try {
    const [allSnap, teachersSnap] = await Promise.all([
      getDocs(
        query(collection(db, path), where('targetTeacherKey', '==', 'GLOBAL_ALL'), limit(100))
      ),
      getDocs(
        query(collection(db, path), where('targetTeacherKey', '==', 'GLOBAL_TEACHERS'), limit(100))
      ),
    ]);
    const map = new Map<string, AppNotification>();
    allSnap.docs.forEach((d) => map.set(d.id, mapNotificationDoc(d.id, d.data())));
    teachersSnap.docs.forEach((d) => map.set(d.id, mapNotificationDoc(d.id, d.data())));
    return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchNotificationsForStudent(
  teacherId: string,
  studentUid: string
): Promise<AppNotification[]> {
  const path = colName('notifications');
  try {
    const [teacherAllSnap, globalAllSnap, globalStudentsSnap, targetedSnap] = await Promise.all([
      getDocs(
        query(collection(db, path), where('targetTeacherKey', '==', `${teacherId}_all`), limit(100))
      ),
      getDocs(
        query(collection(db, path), where('targetTeacherKey', '==', 'GLOBAL_ALL'), limit(100))
      ),
      getDocs(
        query(collection(db, path), where('targetTeacherKey', '==', 'GLOBAL_STUDENTS'), limit(100))
      ),
      getDocs(
        query(collection(db, path), where('targetStudentIds', 'array-contains', studentUid), limit(100))
      ),
    ]);
    const map = new Map<string, AppNotification>();
    teacherAllSnap.docs.forEach((d) => map.set(d.id, mapNotificationDoc(d.id, d.data())));
    globalAllSnap.docs.forEach((d) => map.set(d.id, mapNotificationDoc(d.id, d.data())));
    globalStudentsSnap.docs.forEach((d) => map.set(d.id, mapNotificationDoc(d.id, d.data())));
    targetedSnap.docs.forEach((d) => {
      const n = mapNotificationDoc(d.id, d.data());
      if (n.teacherId === teacherId) map.set(d.id, n);
    });
    return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAppNotification(params: {
  teacherId: string;
  senderName: string;
  senderRole: 'teacher' | 'admin';
  title: string;
  body: string;
  subject?: string;
  priority: 'normal' | 'important' | 'urgent';
  targetType: AppNotification['targetType'];
  targetStudentIds: string[];
}): Promise<void> {
  const path = colName('notifications');
  const isGlobal =
    params.targetType === 'global_all' ||
    params.targetType === 'global_teachers' ||
    params.targetType === 'global_students';
  const payload: Record<string, unknown> = {
    teacherId: params.teacherId,
    senderName: params.senderName.trim().slice(0, 120),
    senderRole: params.senderRole,
    title: params.title.trim().slice(0, 160),
    body: params.body.trim().slice(0, 1500),
    priority: params.priority,
    targetType: params.targetType,
    targetStudentIds:
      !isGlobal && params.targetType === 'selected' ? params.targetStudentIds.slice(0, 500) : [],
    createdAt: serverTimestamp(),
  };
  if (params.targetType === 'all') {
    payload.targetTeacherKey = `${params.teacherId}_all`;
  } else if (params.targetType === 'global_all') {
    payload.targetTeacherKey = 'GLOBAL_ALL';
  } else if (params.targetType === 'global_teachers') {
    payload.targetTeacherKey = 'GLOBAL_TEACHERS';
  } else if (params.targetType === 'global_students') {
    payload.targetTeacherKey = 'GLOBAL_STUDENTS';
  }
  if (params.subject && params.subject.trim()) {
    payload.subject = params.subject.trim().slice(0, 100);
  }
  try {
    await addDoc(collection(db, path), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteAppNotification(notificationId: string): Promise<void> {
  const path = `${colName('notifications')}/${notificationId}`;
  try {
    await deleteDoc(doc(db, colName('notifications'), notificationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ====================
// Android App Release Metadata (Auto-Update Alert)
// ====================
export async function fetchAndroidRelease(): Promise<AppRelease | null> {
  const path = `${colName('app_releases')}/android`;
  try {
    const snap = await getDoc(doc(db, colName('app_releases'), 'android'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      platform: 'android',
      latestVersionCode: Number(data.latestVersionCode ?? 1),
      latestVersionName: String(data.latestVersionName || '1.0'),
      apkDownloadUrl: String(data.apkDownloadUrl || ''),
      releaseNotes: String(data.releaseNotes || ''),
      forceUpdate: Boolean(data.forceUpdate),
      updatedByUid: String(data.updatedByUid || ''),
      updatedAt: toIso(data.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveAndroidRelease(params: {
  latestVersionCode: number;
  latestVersionName: string;
  apkDownloadUrl: string;
  releaseNotes: string;
  forceUpdate: boolean;
  updatedByUid: string;
}): Promise<void> {
  const path = `${colName('app_releases')}/android`;
  const cleanUrl = params.apkDownloadUrl.trim();
  if (!cleanUrl.startsWith('https://')) {
    throw new Error('يجب أن يبدأ رابط تحميل ملف APK بـ https:// لضمان أمان التحديث.');
  }
  try {
    await setDoc(doc(db, colName('app_releases'), 'android'), {
      platform: 'android',
      latestVersionCode: Math.max(1, Math.round(params.latestVersionCode)),
      latestVersionName: params.latestVersionName.trim().slice(0, 32),
      apkDownloadUrl: cleanUrl.slice(0, 500),
      releaseNotes: params.releaseNotes.trim().slice(0, 1000),
      forceUpdate: params.forceUpdate,
      updatedByUid: params.updatedByUid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ====================
// Educational Video Lessons (Strict Per-Teacher Isolation)
// ====================
const VALID_LESSON_VOICES = new Set<LessonVoice>(['Charon', 'Kore', 'Puck', 'Fenrir', 'Zephyr']);
const VALID_LESSON_ACCENTS = new Set<LessonAccent>(['sky', 'teal', 'amber', 'indigo', 'emerald', 'rose']);
const VALID_DIAGRAM_TYPES = new Set([
  'none',
  'steps',
  'cycle',
  'compare',
  'timeline',
  'hierarchy',
  'bars',
  'equation',
]);
const VALID_VISUAL_ICONS = new Set([
  'lightbulb',
  'briefcase',
  'flask',
  'gear',
  'compass',
  'chart',
  'shield',
  'layers',
  'heart',
  'rocket',
  'scale',
  'cpu',
]);

function sanitizeLessonSlides(slides: LessonSlide[]): LessonSlide[] {
  const accentOrder: LessonAccent[] = ['sky', 'teal', 'indigo', 'amber', 'emerald', 'rose'];
  return slides.slice(0, 10).map((s, idx) => {
    const title = String(s.title || `الجزء ${idx + 1}`).trim().slice(0, 160) || `الجزء ${idx + 1}`;
    const bullets = (Array.isArray(s.bulletPoints) ? s.bulletPoints : [])
      .map((b) => String(b || '').trim().slice(0, 260))
      .filter(Boolean)
      .slice(0, 5);
    if (bullets.length === 0) bullets.push(title);
    const keyConcept = String(s.keyConcept || '').trim().slice(0, 320);
    const narrationScript = (
      String(s.narrationScript || '').trim() ||
      `${title}. ${bullets.join('. ')}. ${keyConcept}`
    )
      .trim()
      .slice(0, 1200);
    const visualAccent: LessonAccent = VALID_LESSON_ACCENTS.has(s.visualAccent)
      ? s.visualAccent
      : accentOrder[idx % accentOrder.length];
    const suggestedDurationSec = Math.max(
      6,
      Math.min(120, Math.round(Number(s.suggestedDurationSec) || 18))
    );

    const out: LessonSlide = {
      title,
      bulletPoints: bullets,
      keyConcept,
      narrationScript,
      visualAccent,
      suggestedDurationSec,
    };

    const rawDiagramType = String(s.diagramType || '').trim();
    if (VALID_DIAGRAM_TYPES.has(rawDiagramType) && rawDiagramType !== 'none') {
      const items = (Array.isArray(s.diagramItems) ? s.diagramItems : [])
        .map((item) => {
          const obj = (item && typeof item === 'object' ? item : {}) as {
            label?: unknown;
            detail?: unknown;
            value?: unknown;
          };
          const label = String(obj.label || '').trim().slice(0, 80);
          if (!label) return null;
          const cleanItem: { label: string; detail?: string; value?: number } = { label };
          const detail = String(obj.detail || '').trim().slice(0, 140);
          if (detail) cleanItem.detail = detail;
          const numVal = Number(obj.value);
          if (Number.isFinite(numVal) && numVal >= 0 && numVal <= 100) {
            cleanItem.value = Math.round(numVal);
          }
          return cleanItem;
        })
        .filter((x): x is { label: string; detail?: string; value?: number } => x !== null)
        .slice(0, 5);

      if (items.length >= 2) {
        out.diagramType = rawDiagramType as LessonSlide['diagramType'];
        const diagramTitle = String(s.diagramTitle || '').trim().slice(0, 100);
        if (diagramTitle) out.diagramTitle = diagramTitle;
        out.diagramItems = items;
      }
    }

    if (s.realWorldScenario && typeof s.realWorldScenario === 'object') {
      const ctxText = String(s.realWorldScenario.context || '').trim().slice(0, 90);
      const sitText = String(s.realWorldScenario.situation || '').trim().slice(0, 260);
      const outText = String(s.realWorldScenario.outcome || '').trim().slice(0, 200);
      if (sitText) {
        out.realWorldScenario = {
          context: ctxText || 'تطبيق عملي',
          situation: sitText,
          outcome: outText,
        };
      }
    }

    const rawIcon = String(s.visualIcon || '').trim();
    if (VALID_VISUAL_ICONS.has(rawIcon)) {
      out.visualIcon = rawIcon as LessonSlide['visualIcon'];
    }

    if (typeof s.sceneSvg === 'string' && s.sceneSvg.trim()) {
      const cleanSvg = sanitizeSceneSvg(s.sceneSvg);
      if (cleanSvg) {
        out.sceneSvg = cleanSvg;
      }
    }

    return out;
  });
}

function mapLessonDoc(id: string, data: Record<string, unknown>): EducationalLesson {
  const rawVoice = String(data.voice || 'Charon') as LessonVoice;
  const voice: LessonVoice = VALID_LESSON_VOICES.has(rawVoice) ? rawVoice : 'Charon';
  const rawSource = String(data.sourceType || 'ai_slides');
  const sourceType: LessonSourceType =
    rawSource === 'youtube' || rawSource === 'google_drive' ? rawSource : 'ai_slides';
  const rawSlides = Array.isArray(data.slides) ? (data.slides as LessonSlide[]) : [];
  const slides = rawSlides.length > 0 ? sanitizeLessonSlides(rawSlides) : [];
  const lesson: EducationalLesson = {
    id,
    teacherId: String(data.teacherId || ''),
    teacherName: String(data.teacherName || 'المعلم'),
    title: String(data.title || 'درس تعليمي'),
    subject: String(data.subject || 'عام'),
    summary: String(data.summary || ''),
    voice,
    status: data.status === 'published' ? 'published' : 'draft',
    sourceType,
    slides,
    durationEstimateSeconds: Math.max(
      10,
      Math.min(86400, Math.round(Number(data.durationEstimateSeconds) || 60))
    ),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
  if (typeof data.externalVideoUrl === 'string' && data.externalVideoUrl.trim()) {
    lesson.externalVideoUrl = data.externalVideoUrl.trim();
  }
  if (typeof data.externalVideoId === 'string' && data.externalVideoId.trim()) {
    lesson.externalVideoId = data.externalVideoId.trim();
  }
  return lesson;
}

export async function fetchLessonsForTeacher(
  teacherId: string,
  isAdmin = false
): Promise<EducationalLesson[]> {
  const path = colName('lessons');
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(50))
      : query(collection(db, path), where('teacherId', '==', teacherId), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapLessonDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchPublishedLessonsForStudent(
  teacherId: string
): Promise<EducationalLesson[]> {
  const path = colName('lessons');
  try {
    const q = query(
      collection(db, path),
      where('teacherId', '==', teacherId),
      where('status', '==', 'published'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapLessonDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createEducationalLesson(params: {
  teacherId: string;
  teacherName: string;
  title: string;
  subject: string;
  summary: string;
  voice: LessonVoice;
  status: 'draft' | 'published';
  sourceType?: LessonSourceType;
  externalVideoUrl?: string;
  durationEstimateSeconds?: number;
  slides: LessonSlide[];
}): Promise<string> {
  const path = colName('lessons');
  const voice: LessonVoice = VALID_LESSON_VOICES.has(params.voice) ? params.voice : 'Charon';
  const requestedSource: LessonSourceType = params.sourceType || 'ai_slides';
  const isExternal = requestedSource === 'youtube' || requestedSource === 'google_drive';

  const docData: Record<string, unknown> = {
    teacherId: params.teacherId,
    teacherName: params.teacherName.trim().slice(0, 120) || 'المعلم',
    title: params.title.trim().slice(0, 200) || 'درس تعليمي',
    subject: params.subject.trim().slice(0, 100) || 'عام',
    summary: params.summary.trim().slice(0, 1000),
    voice,
    status: params.status === 'published' ? 'published' : 'draft',
    sourceType: requestedSource,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (isExternal) {
    const parsed = parseExternalVideoUrl(params.externalVideoUrl || '');
    if (!parsed) {
      throw new Error('رابط الفيديو غير صالح. يرجى لصق رابط YouTube أو Google Drive صحيح.');
    }
    docData.sourceType = parsed.sourceType;
    docData.externalVideoUrl = parsed.normalizedUrl;
    docData.externalVideoId = parsed.videoId;
    docData.slides = [];
    docData.durationEstimateSeconds = Math.max(
      10,
      Math.min(86400, Math.round(Number(params.durationEstimateSeconds) || 600))
    );
  } else {
    const slides = sanitizeLessonSlides(params.slides);
    if (slides.length === 0) {
      throw new Error('يجب أن يحتوي الدرس على شريحة واحدة على الأقل.');
    }
    docData.slides = slides;
    docData.durationEstimateSeconds = Math.max(
      10,
      Math.min(
        86400,
        slides.reduce((sum, s) => sum + s.suggestedDurationSec, 0)
      )
    );
  }

  try {
    const ref = await addDoc(collection(db, path), docData);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateEducationalLesson(
  lessonId: string,
  updates: {
    title?: string;
    subject?: string;
    summary?: string;
    voice?: LessonVoice;
    status?: 'draft' | 'published';
    sourceType?: LessonSourceType;
    externalVideoUrl?: string;
    durationEstimateSeconds?: number;
    slides?: LessonSlide[];
  }
): Promise<void> {
  const path = `${colName('lessons')}/${lessonId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.title !== undefined) {
    payload.title = updates.title.trim().slice(0, 200) || 'درس تعليمي';
  }
  if (updates.subject !== undefined) {
    payload.subject = updates.subject.trim().slice(0, 100) || 'عام';
  }
  if (updates.summary !== undefined) {
    payload.summary = updates.summary.trim().slice(0, 1000);
  }
  if (updates.voice !== undefined) {
    payload.voice = VALID_LESSON_VOICES.has(updates.voice) ? updates.voice : 'Charon';
  }
  if (updates.status !== undefined) {
    payload.status = updates.status === 'published' ? 'published' : 'draft';
  }
  const isExternalUpdate =
    updates.sourceType === 'youtube' ||
    updates.sourceType === 'google_drive' ||
    updates.externalVideoUrl !== undefined;

  if (isExternalUpdate && updates.externalVideoUrl !== undefined) {
    const parsed = parseExternalVideoUrl(updates.externalVideoUrl);
    if (!parsed) {
      throw new Error('رابط الفيديو غير صالح. يرجى لصق رابط YouTube أو Google Drive صحيح.');
    }
    payload.sourceType = parsed.sourceType;
    payload.externalVideoUrl = parsed.normalizedUrl;
    payload.externalVideoId = parsed.videoId;
    payload.slides = [];
  } else if (updates.slides !== undefined) {
    const cleanSlides = sanitizeLessonSlides(updates.slides);
    if (cleanSlides.length === 0) {
      throw new Error('يجب أن يحتوي الدرس على شريحة واحدة على الأقل.');
    }
    payload.slides = cleanSlides;
    payload.durationEstimateSeconds = Math.max(
      10,
      Math.min(
        86400,
        cleanSlides.reduce((sum, s) => sum + s.suggestedDurationSec, 0)
      )
    );
  }
  if (updates.durationEstimateSeconds !== undefined) {
    payload.durationEstimateSeconds = Math.max(
      10,
      Math.min(86400, Math.round(Number(updates.durationEstimateSeconds) || 600))
    );
  }
  try {
    await updateDoc(doc(db, colName('lessons'), lessonId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteEducationalLesson(lessonId: string): Promise<void> {
  const path = `${colName('lessons')}/${lessonId}`;
  try {
    await deleteDoc(doc(db, colName('lessons'), lessonId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ==========================================
// Account Recovery Requests (Pre-login flow)
// ==========================================
function randomFromAlphabet(alphabet: string, length: number): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function generateRecoveryCode(): string {
  return `RC-${randomFromAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6)}`;
}

function generateRecoveryDocId(): string {
  // 48-char CSPRNG ID (>= 32 chars required by firestore.rules for unauthenticated single-doc get)
  return `rec_${randomFromAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 44)}`;
}

function mapRecoveryDoc(id: string, data: Record<string, unknown>): AccountRecoveryRequest {
  const createdAt =
    data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : undefined;
  const resolvedAt =
    data.resolvedAt instanceof Timestamp ? data.resolvedAt.toDate().toISOString() : undefined;
  return {
    id,
    requestCode: String(data.requestCode || ''),
    fullName: String(data.fullName || ''),
    studentCode: typeof data.studentCode === 'string' ? data.studentCode : undefined,
    contactInfo: typeof data.contactInfo === 'string' ? data.contactInfo : undefined,
    channel: data.channel === 'beta' ? 'beta' : 'production',
    status: data.status === 'resolved' || data.status === 'rejected' ? data.status : 'pending',
    adminReply: typeof data.adminReply === 'string' ? data.adminReply : undefined,
    resolvedByUid: typeof data.resolvedByUid === 'string' ? data.resolvedByUid : undefined,
    createdAt,
    resolvedAt,
  };
}

export async function submitAccountRecoveryRequest(params: {
  fullName: string;
  studentCode?: string;
  contactInfo?: string;
}): Promise<{ id: string; requestCode: string }> {
  const cleanName = params.fullName.trim().slice(0, 120);
  if (cleanName.length < 2) {
    throw new Error('يرجى إدخال الاسم الكامل (حرفين على الأقل).');
  }
  const cleanCode = (params.studentCode || '').trim().slice(0, 64);
  const cleanContact = (params.contactInfo || '').trim().slice(0, 160);
  const requestCode = generateRecoveryCode();
  const docId = generateRecoveryDocId();
  const colPath = colName('recovery_requests');
  const docRef = doc(db, colPath, docId);

  const payload: Record<string, unknown> = {
    requestCode,
    fullName: cleanName,
    channel: IS_BETA ? 'beta' : 'production',
    status: 'pending',
    createdAt: serverTimestamp(),
  };
  if (cleanCode) payload.studentCode = cleanCode;
  if (cleanContact) payload.contactInfo = cleanContact;

  try {
    await setDoc(docRef, payload);
    return { id: docId, requestCode };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${colPath}/${docId}`);
  }
}

export async function fetchRecoveryRequestById(
  requestId: string
): Promise<AccountRecoveryRequest | null> {
  if (!requestId || requestId.length < 32) return null;
  const colPath = colName('recovery_requests');
  try {
    const snap = await getDoc(doc(db, colPath, requestId));
    if (!snap.exists()) return null;
    return mapRecoveryDoc(snap.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${colPath}/${requestId}`);
  }
}

export async function fetchAccountRecoveryRequests(): Promise<AccountRecoveryRequest[]> {
  const colPath = colName('recovery_requests');
  try {
    const snap = await getDocs(query(collection(db, colPath), limit(100)));
    const rows = snap.docs.map((d) =>
      mapRecoveryDoc(d.id, d.data() as Record<string, unknown>)
    );
    return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function updateAccountRecoveryRequestStatus(
  requestId: string,
  status: 'resolved' | 'rejected',
  adminUid: string,
  adminReply?: string
): Promise<void> {
  const path = `${colName('recovery_requests')}/${requestId}`;
  const payload: Record<string, unknown> = {
    status,
    resolvedByUid: adminUid,
    resolvedAt: serverTimestamp(),
  };
  if (adminReply !== undefined) {
    payload.adminReply = adminReply.trim().slice(0, 800);
  }
  try {
    await updateDoc(doc(db, colName('recovery_requests'), requestId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAccountRecoveryRequest(requestId: string): Promise<void> {
  const path = `${colName('recovery_requests')}/${requestId}`;
  try {
    await deleteDoc(doc(db, colName('recovery_requests'), requestId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}



