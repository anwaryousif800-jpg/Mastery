import React, { useEffect, useRef, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useAuth, ROOT_ADMIN_EMAIL } from '../contexts/AuthContext';
import { auth } from '../lib/firebase';
import {
  isRealStudentEmail as isRealStudentLoginEmail,
  resolveStudentLoginEmail,
} from '../lib/firebase-email';
import {
  addTeacherInvite,
  createStudentAccount,
  deleteStudentAccount,
  deleteTeacherAccount,
  deleteTeacherInvite,
  fetchAccountRecoveryRequests,
  fetchAllTeachers,
  fetchApprovedTeachers,
  fetchStudentsForTeacher,
  fetchSubmissionAnswers,
  fetchSubmissionsForTeacher,
  fetchTeacherSettings,
  grantExtraChance,
  saveTeacherSettings,
  updateAnswerGrading,
  updateStudentAccount,
  updateSubmissionStatus,
  updateTeacherAccess,
  updateTeacherInvite,
} from '../lib/firestoreService';
import { AccountRecoveryManager } from './AccountRecoveryManager';
import { BackupManager } from './BackupManager';
import { StudentAccount, StudentAnswer, Submission, TeacherInvite, TeacherProfile } from '../types';
import { formatArabicDateTime } from '../lib/utils';
import { setNativeCopyPasteBlocked, setNativeScreenshotBlocked } from '../lib/capacitorBridge';
import { setGlobalCopyPastePolicy } from '../lib/copyPasteGuard';
import {
  Users,
  UserPlus,
  Trash2,
  Pencil,
  Shield,
  ShieldCheck,
  Crown,
  Settings,
  FileText,
  Search,
  BarChart3,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Ban,
  Power,
  X,
  RotateCcw,
  Database,
  KeyRound,
  Mail,
} from 'lucide-react';

export function TeacherAdministration() {
  const { isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<
    'students' | 'submissions' | 'global_settings' | 'recovery' | 'teachers' | 'backup'
  >('students');
  const [pendingRecoveryCount, setPendingRecoveryCount] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    void fetchAccountRecoveryRequests()
      .then((rows) => setPendingRecoveryCount(rows.filter((r) => r.status === 'pending').length))
      .catch(() => {});
  }, [isAdmin]);

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-[22px] p-1.5 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('students')}
          className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-2 transition-colors ${
            activeTab === 'students'
              ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
              : 'text-[#5B5B63] dark:text-[#A4AAB8] hover:bg-[#ECEAE3] dark:hover:bg-white/[0.06] hover:text-[#141416] dark:hover:text-white'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="truncate">إدارة الطلاب</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('submissions')}
          className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-2 transition-colors ${
            activeTab === 'submissions'
              ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
              : 'text-[#5B5B63] dark:text-[#A4AAB8] hover:bg-[#ECEAE3] dark:hover:bg-white/[0.06] hover:text-[#141416] dark:hover:text-white'
          }`}
        >
          <BarChart3 className="w-4 h-4 shrink-0" />
          <span className="truncate">مراجعة الإجابات</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('global_settings')}
          className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-2 transition-colors ${
            activeTab === 'global_settings'
              ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
              : 'text-[#5B5B63] dark:text-[#A4AAB8] hover:bg-[#ECEAE3] dark:hover:bg-white/[0.06] hover:text-[#141416] dark:hover:text-white'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          <span className="truncate">إعدادات النظام</span>
        </button>
        {isAdmin && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('recovery')}
              className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-2 transition-colors ${
                activeTab === 'recovery'
                  ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                  : 'text-[#5B5B63] dark:text-[#A4AAB8] hover:bg-[#ECEAE3] dark:hover:bg-white/[0.06] hover:text-[#141416] dark:hover:text-white'
              }`}
            >
              <KeyRound className="w-4 h-4 shrink-0" />
              <span className="truncate">استرجاع الحسابات</span>
              {pendingRecoveryCount > 0 && (
                <span className="font-mono tabular-nums bg-[#E85D3F] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                  {pendingRecoveryCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('teachers')}
              className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-2 transition-colors ${
                activeTab === 'teachers'
                  ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                  : 'text-[#5B5B63] dark:text-[#A4AAB8] hover:bg-[#ECEAE3] dark:hover:bg-white/[0.06] hover:text-[#141416] dark:hover:text-white'
              }`}
            >
              <Crown className="w-4 h-4 shrink-0" />
              <span className="truncate">المعلمون والصلاحيات</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backup')}
              className={`min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-2 transition-colors ${
                activeTab === 'backup'
                  ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                  : 'text-[#5B5B63] dark:text-[#A4AAB8] hover:bg-[#ECEAE3] dark:hover:bg-white/[0.06] hover:text-[#141416] dark:hover:text-white'
              }`}
            >
              <Database className="w-4 h-4 shrink-0" />
              <span className="truncate">النسخ الاحتياطي</span>
            </button>
          </>
        )}
      </div>

      {activeTab === 'students' && <StudentManagement />}
      {activeTab === 'submissions' && <SubmissionManagement />}
      {activeTab === 'global_settings' && <GlobalSettings />}
      {activeTab === 'recovery' && isAdmin && (
        <AccountRecoveryManager onPendingCountChange={setPendingRecoveryCount} />
      )}
      {activeTab === 'teachers' && isAdmin && <TeacherAccessManagement />}
      {activeTab === 'backup' && isAdmin && <BackupManager />}
    </div>
  );
}

function StudentManagement() {
  const { teacherProfile, isAdmin, isRootAdmin } = useAuth();
  const canManageAll = isRootAdmin || isAdmin;
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [teacherNames, setTeacherNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentAccount | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    code: '',
    username: '',
    email: '',
    contactEmail: '',
    subjectTag: '',
  });
  const [editError, setEditError] = useState('');
  const [allowSyncLoginEmail, setAllowSyncLoginEmail] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [formError, setFormError] = useState('');
  const addModalBodyRef = useRef<HTMLDivElement | null>(null);
  const editModalBodyRef = useRef<HTMLDivElement | null>(null);
  const [resetError, setResetError] = useState('');
  const [sendingResetId, setSendingResetId] = useState<string | null>(null);
  const [newStudent, setNewStudent] = useState({
    name: '',
    code: '',
    username: '',
    contactEmail: '',
    subjectTag: '',
    password: '',
  });

  useEffect(() => {
    if (teacherProfile) {
      loadStudents();
    }
  }, [teacherProfile, canManageAll]);

  async function loadStudents() {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      const data = await fetchStudentsForTeacher(teacherProfile.uid, canManageAll);
      setStudents(data);
      if (canManageAll) {
        try {
          const allTeachers = await fetchAllTeachers();
          const map: Record<string, string> = {};
          allTeachers.forEach((t) => {
            map[t.uid] = t.name;
          });
          setTeacherNames(map);
        } catch {
          // Non-fatal: still display students
        }
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleSendStudentPasswordReset(student: StudentAccount) {
    if (!isRootAdmin || !isRealStudentLoginEmail(student.email)) return;
    setSendingResetId(student.id);
    setSuccessMsg('');
    setResetError('');
    try {
      auth.languageCode = 'ar';
      await sendPasswordResetEmail(auth, student.email.trim().toLowerCase());
      setSuccessMsg(
        `تم إرسال رابط إعادة تعيين كلمة المرور مجاناً إلى بريد الطالب "${student.name}" (${student.email}).`
      );
    } catch {
      setResetError(`تعذر إرسال رابط إعادة التعيين للطالب "${student.name}" حالياً. حاول مرة أخرى.`);
    } finally {
      setSendingResetId(null);
    }
  }

  function openEditStudent(student: StudentAccount) {
    setEditError('');
    setAllowSyncLoginEmail(false);
    setSuccessMsg('');
    setEditingStudent(student);
    setEditForm({
      name: student.name || '',
      code: student.code || '',
      username: student.username || '',
      email: student.email || '',
      contactEmail: student.contactEmail || '',
      subjectTag: student.subjectTag || '',
    });
  }

  async function handleSaveEditStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!editingStudent) return;
    setEditError('');
    setSuccessMsg('');
    setSaving(true);
    try {
      const updated = await updateStudentAccount({
        studentId: editingStudent.id,
        teacherId: editingStudent.teacherId,
        name: editForm.name,
        code: editForm.code,
        username: editForm.username,
        email: editForm.email,
        contactEmail: editForm.contactEmail,
        subjectTag: editForm.subjectTag,
        existingRoster: students,
      });
      setStudents((prev) =>
        prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s))
      );
      setEditingStudent(null);
      setSuccessMsg(`تم تحديث بيانات الطالب "${updated.name}" بنجاح.`);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'تعذر تحديث بيانات الطالب.');
      editModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  }

  async function handleAddStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!teacherProfile) return;
    setFormError('');
    setSuccessMsg('');

    const scrollAddErrorToTop = () => {
      window.requestAnimationFrame(() => {
        addModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      });
    };

    if (newStudent.password.length < 6) {
      setFormError('كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.');
      scrollAddErrorToTop();
      return;
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(newStudent.code.trim())) {
      setFormError('كود الطالب يجب أن يحتوي على أحرف إنجليزية أو أرقام أو شرطة فقط.');
      scrollAddErrorToTop();
      return;
    }

    const attemptedEmail = resolveStudentLoginEmail(newStudent.username, newStudent.contactEmail);

    setSaving(true);
    try {
      const created = await createStudentAccount({
        teacherId: teacherProfile.uid,
        name: newStudent.name,
        code: newStudent.code,
        username: newStudent.username,
        contactEmail: newStudent.contactEmail,
        subjectTag: newStudent.subjectTag,
        password: newStudent.password,
      });
      setShowAddModal(false);
      setNewStudent({ name: '', code: '', username: '', contactEmail: '', subjectTag: '', password: '' });
      setSuccessMsg(
        isRealStudentLoginEmail(created.email)
          ? `تم إنشاء حساب الطالب بنجاح. بريد الدخول: ${created.email} — يسجّل الطالب الدخول بهذا البريد كاملاً (وليس اسم المستخدم) ويدعم استعادة كلمة المرور المجانية.`
          : `تم إنشاء حساب الطالب بنجاح. بريد الدخول الداخلي: ${created.email} (اسم المستخدم: ${created.username}).`
      );
      await loadStudents();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const msg = (err as { message?: string })?.message || '';
      if (code === 'auth/email-already-in-use') {
        const matched = students.find(
          (s) => s.email.trim().toLowerCase() === attemptedEmail.trim().toLowerCase()
        );
        if (matched) {
          setFormError(
            `البريد "${attemptedEmail}" مسجّل بالفعل للطالب "${matched.name}" (@${matched.username}) في هذه القائمة.`
          );
        } else {
          setFormError(
            `البريد "${attemptedEmail}" محجوز بالفعل في Firebase Authentication (غالباً من طالب حُذف سابقاً من القائمة فقط، أو مسجّل في النسخة الأساسية/التجريبية، أو بحساب Google). لإعادة استخدامه احذفه من Firebase Console > Authentication > Users، أو أدخل بريداً جديداً لم يُستخدم من قبل.`
          );
        }
      } else if (code === 'auth/invalid-email') {
        setFormError(`صيغة البريد الإلكتروني "${attemptedEmail}" غير صحيحة.`);
      } else if (code === 'auth/operation-not-allowed') {
        setFormError(
          'يرجى تفعيل مزود "Email/Password" في Firebase Console (Authentication > Sign-in method) أولاً.'
        );
      } else if (code === 'auth/weak-password') {
        setFormError('كلمة المرور ضعيفة جداً، يرجى اختيار 6 أحرف أو أرقام على الأقل.');
      } else {
        setFormError(msg || 'تعذر إنشاء حساب الطالب.');
      }
      scrollAddErrorToTop();
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteStudent(id: string) {
    if (
      !confirm(
        'هل أنت متأكد من حذف ملف هذا الطالب؟\nملاحظة: الحذف يزيل الطالب من المنصة فقط؛ إذا أردت إعادة استخدام نفس البريد الإلكتروني لاحقاً فاحذفه أيضاً من Firebase Authentication.'
      )
    ) {
      return;
    }
    await deleteStudentAccount(id);
    await loadStudents();
  }

  const qLower = searchTerm.toLowerCase();
  const filteredStudents = students.filter(
    (s) =>
      s.name.toLowerCase().includes(qLower) ||
      s.username.toLowerCase().includes(qLower) ||
      s.code.toLowerCase().includes(qLower) ||
      s.email.toLowerCase().includes(qLower) ||
      (s.contactEmail || '').toLowerCase().includes(qLower)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-4">
        <div className="relative flex-1 sm:max-w-sm">
          <input
            type="text"
            placeholder="بحث بالاسم أو الكود أو البريد أو اسم المستخدم..."
            className="glass-input pr-10 pl-4 py-3 rounded-xl text-sm"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          <Search className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError('');
            setShowAddModal(true);
          }}
          className="px-6 py-3 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-4 h-4" />
          إضافة طالب جديد
        </button>
      </div>

      {successMsg && (
        <div className="bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border border-[#E85D3F]/25 dark:border-[#B8F25A]/25 text-[#141416] dark:text-[#B8F25A] px-4 py-3 rounded-2xl flex items-center justify-between gap-3 text-xs font-bold">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button
            type="button"
            onClick={() => setSuccessMsg('')}
            className="text-[#5B5B63]/70 hover:text-[#5B5B63]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {resetError && (
        <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 px-4 py-3 rounded-2xl flex items-center justify-between gap-3 text-xs font-bold">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {resetError}
          </span>
          <button
            type="button"
            onClick={() => setResetError('')}
            className="text-red-500/70 hover:text-red-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-8 h-8 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filteredStudents.length === 0 ? (
        <div className="glass-panel rounded-3xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          لا يوجد طلاب مضافون حالياً. ابدأ بإضافة أول طالب لتمكينه من الدخول.
        </div>
      ) : (
        <div className="grid gap-3">
          {filteredStudents.map((student) => (
            <div
              key={student.id}
              className="glass-panel rounded-2xl p-5 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-[#E85D3F]/15 border border-[#E85D3F]/25 flex items-center justify-center text-[#E85D3F] font-extrabold text-lg shrink-0">
                  {student.name.charAt(0)}
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 className="font-bold text-slate-900 dark:text-white truncate">{student.name}</h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono tabular-nums text-[#D44C2F] dark:text-[#FF7A5C] font-semibold">
                      {student.code}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">@{student.username}</span>
                    {student.subjectTag && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#5B5B63] dark:text-[#B8F25A] font-semibold">
                          {student.subjectTag}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono truncate">{student.email}</span>
                    {student.contactEmail &&
                      student.contactEmail.trim().toLowerCase() !== student.email.trim().toLowerCase() && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-amber-600 dark:text-amber-400 truncate">
                            {student.contactEmail}
                          </span>
                        </>
                      )}
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                        isRealStudentLoginEmail(student.email)
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {isRealStudentLoginEmail(student.email) ? 'يدعم استعادة البريد' : 'دخول داخلي'}
                    </span>
                    {canManageAll && teacherNames[student.teacherId] && student.teacherId !== teacherProfile?.uid && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400 font-semibold">
                          المعلم: {teacherNames[student.teacherId]}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {isRootAdmin && isRealStudentLoginEmail(student.email) && (
                  <button
                    type="button"
                    disabled={sendingResetId === student.id}
                    onClick={() => void handleSendStudentPasswordReset(student)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-emerald-500 hover:text-emerald-600 hover:bg-emerald-500/10 transition-colors shrink-0 disabled:opacity-50"
                    title="إرسال رابط تغيير كلمة المرور مجاناً (صلاحية الأدمن الكبير)"
                  >
                    <Mail className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEditStudent(student)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#E85D3F] hover:bg-[#E85D3F]/10 transition-colors shrink-0"
                  title="تعديل بيانات الطالب"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteStudent(student.id)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-colors shrink-0"
                  title="حذف الطالب"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editingStudent && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md max-h-[86dvh] flex flex-col overflow-hidden rounded-3xl bg-white/98 dark:bg-[#15181F]/98 shadow-2xl">
            <div className="shrink-0 px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-extrabold flex items-center gap-2 text-slate-900 dark:text-white min-w-0 truncate">
                <Pencil className="text-[#E85D3F] w-5 h-5 shrink-0" />
                <span className="truncate">تعديل بيانات الطالب</span>
              </h2>
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                aria-label="إغلاق"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              ref={editModalBodyRef}
              className="flex-1 overflow-y-auto overscroll-contain px-5 py-4"
            >
              {editError && (
                <div className="mb-4 bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-2xl flex items-start gap-2.5 text-xs font-semibold leading-relaxed text-right">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{editError}</span>
                </div>
              )}

              <form id="edit-student-form" onSubmit={handleSaveEditStudent} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    الاسم الكامل للطالب
                  </label>
                  <input
                    autoFocus
                    required
                    minLength={2}
                    maxLength={120}
                    type="text"
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                      كود الطالب
                    </label>
                    <input
                      required
                      minLength={2}
                      maxLength={64}
                      type="text"
                      dir="ltr"
                      className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left"
                      value={editForm.code}
                      onChange={(e) => setEditForm({ ...editForm, code: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                      اسم المستخدم
                    </label>
                    <input
                      required
                      minLength={2}
                      maxLength={100}
                      type="text"
                      dir="ltr"
                      className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left"
                      value={editForm.username}
                      onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    البريد الإلكتروني الشخصي / للتواصل (اختياري)
                  </label>
                  <input
                    type="email"
                    maxLength={200}
                    dir="ltr"
                    placeholder="student@example.com"
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left"
                    value={editForm.contactEmail}
                    onChange={(e) => setEditForm({ ...editForm, contactEmail: e.target.value })}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                      بريد الدخول في Firebase (للقراءة فقط)
                    </label>
                    <button
                      type="button"
                      onClick={() => setAllowSyncLoginEmail((prev) => !prev)}
                      className="text-[11px] font-bold text-[#D44C2F] dark:text-[#FF8A6E] hover:underline shrink-0"
                    >
                      {allowSyncLoginEmail ? 'قفل الحقل' : 'مزامنة يدوية'}
                    </button>
                  </div>
                  <input
                    required
                    readOnly={!allowSyncLoginEmail}
                    type="email"
                    maxLength={200}
                    dir="ltr"
                    className={`glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left ${
                      !allowSyncLoginEmail ? 'opacity-70 cursor-not-allowed' : ''
                    }`}
                    value={editForm.email}
                    onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  />
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">
                    مهم جداً: تعديل هذا الحقل يحدّث سجل المنصة فقط ولا يغيّر بريد تسجيل الدخول في Firebase Authentication (لذلك لن يصلك رابط إعادة تعيين كلمة المرور إذا غيّرته هنا فقط).
                    {!isRealStudentLoginEmail(editingStudent.email) &&
                      ' لتحويل هذا الحساب لاستخدام رابط الاستعادة المجاني، احذفه (ومن Firebase Console أيضاً) وأعد إنشاءه ببريده الحقيقي.'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    المادة / المجموعة (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    placeholder="رياضيات / فيزياء..."
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm"
                    value={editForm.subjectTag}
                    onChange={(e) => setEditForm({ ...editForm, subjectTag: e.target.value })}
                  />
                </div>
              </form>
            </div>

            <div className="shrink-0 px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center gap-2.5 bg-white/95 dark:bg-[#15181F]/95">
              <button
                type="submit"
                form="edit-student-form"
                disabled={saving}
                className="flex-1 min-h-[44px] bg-[#E85D3F] hover:bg-[#d94e30] text-white px-4 py-2.5 rounded-xl font-bold text-sm transition-colors disabled:opacity-50"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
              <button
                onClick={() => setEditingStudent(null)}
                type="button"
                className="min-h-[44px] px-5 py-2.5 rounded-xl glass-surface text-slate-600 dark:text-slate-300 font-bold text-sm shrink-0"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md max-h-[86dvh] flex flex-col overflow-hidden rounded-3xl bg-white/98 dark:bg-[#15181F]/98 shadow-2xl">
            <div className="shrink-0 px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-extrabold flex items-center gap-2 text-slate-900 dark:text-white min-w-0 truncate">
                <UserPlus className="text-[#E85D3F] w-5 h-5 shrink-0" />
                <span className="truncate">إضافة حساب طالب جديد</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="إغلاق"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              ref={addModalBodyRef}
              className="flex-1 overflow-y-auto overscroll-contain px-5 py-4"
            >
              {formError && (
                <div className="mb-4 bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-2xl flex items-start gap-2.5 text-xs font-semibold leading-relaxed text-right">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{formError}</span>
                </div>
              )}

              <form id="add-student-form" onSubmit={handleAddStudent} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    الاسم الكامل للطالب
                  </label>
                  <input
                    autoFocus
                    required
                    type="text"
                    placeholder="مثال: أحمد محمد علي"
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm"
                    value={newStudent.name}
                    onChange={(e) => setNewStudent({ ...newStudent, name: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                      كود الطالب
                    </label>
                    <input
                      required
                      type="text"
                      dir="ltr"
                      placeholder="ST-101"
                      className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left"
                      value={newStudent.code}
                      onChange={(e) => setNewStudent({ ...newStudent, code: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                      اسم المستخدم
                    </label>
                    <input
                      required
                      type="text"
                      dir="ltr"
                      placeholder="ahmed_101"
                      className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left"
                      value={newStudent.username}
                      onChange={(e) => setNewStudent({ ...newStudent, username: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    البريد الإلكتروني الحقيقي (للدخول واستعادة كلمة المرور)
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    placeholder="student@gmail.com"
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm font-mono text-left"
                    value={newStudent.contactEmail}
                    onChange={(e) => setNewStudent({ ...newStudent, contactEmail: e.target.value })}
                  />
                  {(() => {
                    const previewEmail = resolveStudentLoginEmail(
                      newStudent.username,
                      newStudent.contactEmail
                    );
                    const previewIsReal = isRealStudentLoginEmail(previewEmail);
                    if (!newStudent.username.trim() && !newStudent.contactEmail.trim()) {
                      return (
                        <p className="text-[11px] text-emerald-600 dark:text-emerald-400 leading-relaxed">
                          أضف بريد الطالب الحقيقي ليعمل تسجيل الدخول ورابط «إرسال رابط كلمة سر» المجاني من Firebase.
                        </p>
                      );
                    }
                    return previewIsReal ? (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold leading-relaxed break-words">
                        بريد الدخول في Firebase:{' '}
                        <span dir="ltr" className="font-mono inline-block">
                          {previewEmail}
                        </span>{' '}
                        — يدعم استعادة كلمة المرور المجانية.
                      </p>
                    ) : (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold leading-relaxed break-words">
                        بريد الدخول سيكون داخلياً (
                        <span dir="ltr" className="font-mono inline-block">
                          {previewEmail}
                        </span>
                        ) ولا يدعم رابط الاستعادة المجاني. أضف البريد الحقيقي أعلاه لتفعيله.
                      </p>
                    );
                  })()}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    المادة / المجموعة (اختياري)
                  </label>
                  <input
                    type="text"
                    placeholder="رياضيات / فيزياء..."
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm"
                    value={newStudent.subjectTag}
                    onChange={(e) => setNewStudent({ ...newStudent, subjectTag: e.target.value })}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                    كلمة المرور (6 أحرف فأكثر)
                  </label>
                  <input
                    required
                    minLength={6}
                    type="password"
                    dir="ltr"
                    placeholder="••••••"
                    className="glass-input w-full min-w-0 px-3.5 py-2.5 rounded-xl text-sm text-left"
                    value={newStudent.password}
                    onChange={(e) => setNewStudent({ ...newStudent, password: e.target.value })}
                  />
                </div>
              </form>
            </div>

            <div className="shrink-0 px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center gap-2.5 bg-white/95 dark:bg-[#15181F]/95">
              <button
                type="submit"
                form="add-student-form"
                disabled={saving}
                className="flex-1 min-h-[44px] bg-[#E85D3F] hover:bg-[#d94e30] text-white px-4 py-2.5 rounded-xl font-bold text-sm transition-colors disabled:opacity-50"
              >
                {saving ? 'جاري الإنشاء...' : 'حفظ حساب الطالب'}
              </button>
              <button
                onClick={() => setShowAddModal(false)}
                type="button"
                className="min-h-[44px] px-5 py-2.5 rounded-xl glass-surface text-slate-600 dark:text-slate-300 font-bold text-sm shrink-0"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GlobalSettings() {
  const { teacherProfile } = useAuth();
  const [settings, setSettings] = useState({
    defaultPreventScreenshot: true,
    defaultPreventCopyPaste: true,
    defaultShowResults: true,
    defaultMaxWarnings: 3,
    defaultAiProctoring: true,
    defaultCameraMicProctoring: false,
    defaultEntryBatchWindowSeconds: 8,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (teacherProfile) {
      fetchTeacherSettings(teacherProfile.uid)
        .then((s) => {
          setSettings({
            defaultPreventScreenshot: s.defaultPreventScreenshot,
            defaultPreventCopyPaste: s.defaultPreventCopyPaste,
            defaultShowResults: s.defaultShowResults,
            defaultMaxWarnings: s.defaultMaxWarnings ?? 3,
            defaultAiProctoring: s.defaultAiProctoring !== false,
            defaultCameraMicProctoring: Boolean(s.defaultCameraMicProctoring),
            defaultEntryBatchWindowSeconds: s.defaultEntryBatchWindowSeconds ?? 8,
          });
          void setNativeScreenshotBlocked(Boolean(s.defaultPreventScreenshot), true);
          void setNativeCopyPasteBlocked(Boolean(s.defaultPreventCopyPaste), true);
          setGlobalCopyPastePolicy(Boolean(s.defaultPreventCopyPaste));
        })
        .finally(() => setLoading(false));
    }
  }, [teacherProfile]);

  async function handleSaveSettings() {
    if (!teacherProfile) return;
    setSaving(true);
    setSavedMsg('');
    try {
      await saveTeacherSettings({
        teacherId: teacherProfile.uid,
        ...settings,
      });
      await setNativeScreenshotBlocked(Boolean(settings.defaultPreventScreenshot), true);
      await setNativeCopyPasteBlocked(Boolean(settings.defaultPreventCopyPaste), true);
      setGlobalCopyPastePolicy(Boolean(settings.defaultPreventCopyPaste));
      const shotText = settings.defaultPreventScreenshot ? 'منع لقطات الشاشة' : 'السماح بلقطات الشاشة';
      const copyText = settings.defaultPreventCopyPaste ? 'منع النسخ واللصق' : 'السماح بالنسخ واللصق';
      setSavedMsg(`تم الحفظ وتفعيل (${shotText} · ${copyText}) فوراً.`);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6">
      <div className="flex items-center gap-3.5">
        <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-500">
          <Shield className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">إعدادات حماية الاختبارات الافتراضية</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            تُطبّق هذه الخيارات تلقائياً عند إنشاء أي اختبار جديد.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-3">
            <Settings className="w-5 h-5 text-[#E85D3F] shrink-0" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-sm text-slate-900 dark:text-white">منع لقطات الشاشة وتغيير التبويب</p>
                <span
                  className={`text-[11px] font-bold ${
                    settings.defaultPreventScreenshot
                      ? 'text-red-500 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {settings.defaultPreventScreenshot ? '· ممنوع حالياً' : '· مسموح حالياً'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                عند الإيقاف يُسمح فوراً بالتقاط الشاشة على التطبيق، وعند التفعيل يُمنع فوراً وتُطبّق كخيار افتراضي للاختبارات الجديدة.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.defaultPreventScreenshot}
            onChange={(e) => {
              const nextBlocked = e.target.checked;
              setSettings({ ...settings, defaultPreventScreenshot: nextBlocked });
              void setNativeScreenshotBlocked(nextBlocked, true);
            }}
            className="w-5 h-5 accent-[#E85D3F] rounded"
          />
        </label>

        <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-3">
            <FileText className="w-5 h-5 text-[#E85D3F] shrink-0" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-sm text-[#141416] dark:text-white">منع النسخ واللصق</p>
                <span
                  className={`text-[11px] font-bold ${
                    settings.defaultPreventCopyPaste
                      ? 'text-red-500 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {settings.defaultPreventCopyPaste ? '· ممنوع حالياً' : '· مسموح حالياً'}
                </span>
              </div>
              <p className="text-xs text-[#626269] dark:text-[#9FA5B2]">
                يُطبّق فوراً على تحديد النصوص والقائمة السريعة (وداخل حقول الإجابة في الاختبارات)، وتُعتمد كخيار افتراضي للاختبارات الجديدة.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.defaultPreventCopyPaste}
            onChange={(e) => {
              const nextBlocked = e.target.checked;
              setSettings({ ...settings, defaultPreventCopyPaste: nextBlocked });
              setGlobalCopyPastePolicy(nextBlocked);
              void setNativeCopyPasteBlocked(nextBlocked, true);
            }}
            className="w-5 h-5 accent-[#E85D3F] rounded"
          />
        </label>

        <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-3">
            <BarChart3 className="w-5 h-5 text-[#E85D3F] shrink-0" />
            <div>
              <p className="font-bold text-sm text-slate-900 dark:text-white">إظهار النتيجة فوراً</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                عرض الدرجة النهائية للطالب مباشرة بعد التسليم.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.defaultShowResults}
            onChange={(e) =>
              setSettings({ ...settings, defaultShowResults: e.target.checked })
            }
            className="w-5 h-5 accent-[#E85D3F] rounded"
          />
        </label>

        <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-[#E85D3F] shrink-0" />
            <div>
              <p className="font-bold text-sm text-slate-900 dark:text-white">
                تفعيل المراقبة الذكية العادلة (تقدير المكالمات الواردة)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                تمييز الانقطاع القصير بسبب المكالمات الواردة عن محاولات الغش المتعمدة.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.defaultAiProctoring}
            onChange={(e) =>
              setSettings({ ...settings, defaultAiProctoring: e.target.checked })
            }
            className="w-5 h-5 accent-[#E85D3F] rounded"
          />
        </label>

        <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-[#E85D3F] shrink-0" />
            <div>
              <p className="font-bold text-sm text-slate-900 dark:text-white">
                مراقبة الكاميرا والميكروفون بالذكاء الاصطناعي (افتراضياً)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يطلب موافقة الطالب ويحلّل لقطات دورية ومستوى الصوت لرصد الغش دون تسجيل أو حفظ الفيديو.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.defaultCameraMicProctoring}
            onChange={(e) =>
              setSettings({ ...settings, defaultCameraMicProctoring: e.target.checked })
            }
            className="w-5 h-5 accent-[#E85D3F] rounded"
          />
        </label>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="glass-surface rounded-2xl p-4 space-y-2">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
              عدد التحذيرات الافتراضي قبل الاستبعاد
            </label>
            <select
              value={settings.defaultMaxWarnings}
              onChange={(e) =>
                setSettings({ ...settings, defaultMaxWarnings: parseInt(e.target.value, 10) || 3 })
              }
              className="glass-input px-3 py-2 rounded-xl text-sm font-bold"
            >
              <option value={1}>تحذير واحد (استبعاد من أول مخالفة)</option>
              <option value={2}>تحذيران</option>
              <option value={3}>3 تحذيرات</option>
              <option value={4}>4 تحذيرات</option>
              <option value={5}>5 تحذيرات</option>
            </select>
          </div>
          <div className="glass-surface rounded-2xl p-4 space-y-2">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
              نافذة الدخول المتدرج الافتراضية (ثانية)
            </label>
            <input
              type="number"
              min={0}
              max={60}
              value={settings.defaultEntryBatchWindowSeconds}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  defaultEntryBatchWindowSeconds: Math.max(0, Math.min(60, parseInt(e.target.value, 10) || 0)),
                })
              }
              className="glass-input px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
            />
          </div>
        </div>
      </div>

      {savedMsg && (
        <p className="text-xs font-bold text-[#5B5B63] dark:text-[#B8F25A]">{savedMsg}</p>
      )}

      <button
        type="button"
        disabled={saving}
        onClick={handleSaveSettings}
        className="w-full py-3.5 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white font-bold text-sm transition-colors disabled:opacity-50"
      >
        {saving ? 'جاري الحفظ...' : 'حفظ إعدادات النظام'}
      </button>
    </div>
  );
}

function SubmissionManagement() {
  const { teacherProfile } = useAuth();
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSubmission, setSelectedSubmission] = useState<Submission | null>(null);
  const [answers, setAnswers] = useState<StudentAnswer[]>([]);
  const [isEditingScore, setIsEditingScore] = useState(false);
  const [newScore, setNewScore] = useState(0);

  useEffect(() => {
    if (teacherProfile) {
      loadSubmissions();
    }
  }, [teacherProfile]);

  async function loadSubmissions() {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      // Strict teacher-student isolation: every teacher reviews only their own students' submissions
      const data = await fetchSubmissionsForTeacher(teacherProfile.uid, false);
      setSubmissions(data.sort((a, b) => (b.completedAt || b.startedAt).localeCompare(a.completedAt || a.startedAt)));
    } finally {
      setLoading(false);
    }
  }

  async function handleGrantExtraChance(sub: Submission) {
    if (!confirm(`هل تريد منح الطالب "${sub.studentName}" فرصة إضافية لإعادة دخول الاختبار؟`)) return;
    await grantExtraChance(sub);
    setSelectedSubmission(null);
    await loadSubmissions();
  }

  async function loadAnswers(subId: string) {
    const data = await fetchSubmissionAnswers(subId);
    setAnswers(data);
  }

  async function handleSaveManualScore() {
    if (!selectedSubmission) return;
    await updateSubmissionStatus(selectedSubmission.id, { score: newScore });
    setIsEditingScore(false);
    setSelectedSubmission({ ...selectedSubmission, score: newScore });
    setSubmissions((prev) =>
      prev.map((s) => (s.id === selectedSubmission.id ? { ...s, score: newScore } : s))
    );
  }

  async function handleToggleAnswer(answer: StudentAnswer, newCorrect: boolean) {
    if (!selectedSubmission) return;
    const earned = newCorrect ? answer.points : 0;
    const updatedAnswers = answers.map((a) =>
      a.id === answer.id ? { ...a, isCorrect: newCorrect, pointsEarned: earned } : a
    );
    const totalScore = updatedAnswers.reduce((acc, a) => acc + (a.isCorrect ? a.points : 0), 0);

    await updateAnswerGrading(selectedSubmission.id, answer.id, newCorrect, earned, totalScore);
    setAnswers(updatedAnswers);
    setSelectedSubmission({ ...selectedSubmission, score: totalScore });
    setSubmissions((prev) =>
      prev.map((s) => (s.id === selectedSubmission.id ? { ...s, score: totalScore } : s))
    );
  }

  function formatDisplayValue(val?: string) {
    if (!val) return '(بدون إجابة)';
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.join(' ← ');
      if (typeof parsed === 'object' && parsed !== null) {
        return Object.entries(parsed)
          .map(([k, v]) => `${k} : ${v}`)
          .join(' | ');
      }
      return val;
    } catch {
      return val;
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {submissions.length === 0 ? (
        <div className="glass-panel rounded-3xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          لا توجد محاولات طلاب مسجلة بعد.
        </div>
      ) : (
        <div className="grid gap-3">
          {submissions.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => {
                setSelectedSubmission(sub);
                setNewScore(sub.score || 0);
                setIsEditingScore(false);
                loadAnswers(sub.id);
              }}
              className="glass-panel rounded-2xl p-5 flex items-center justify-between gap-4 text-right hover:border-[#E85D3F]/40 transition-colors"
            >
              <div className="space-y-1">
                <h3 className="font-bold text-slate-900 dark:text-white">{sub.studentName}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {sub.quizTitle} · <span className="font-mono">{sub.studentCode}</span>
                </p>
              </div>
              <div className="text-left shrink-0 space-y-1">
                <p className="font-mono tabular-nums font-extrabold text-[#D44C2F] dark:text-[#FF7A5C]">
                  {sub.score} / {sub.totalPoints}
                </p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  {sub.completedAt ? formatArabicDateTime(sub.completedAt) : 'قيد التنفيذ'}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {selectedSubmission && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="glass-panel bg-white/95 dark:bg-[#15181F]/95 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="flex justify-between items-start gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {selectedSubmission.studentName}
                </h2>
                <p className="text-sm font-semibold text-[#D44C2F] dark:text-[#FF7A5C]">
                  {selectedSubmission.quizTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSubmission(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="glass-surface rounded-2xl p-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">الدرجة النهائية</p>
                {isEditingScore ? (
                  <div className="flex items-center gap-2 mt-2">
                    <input
                      type="number"
                      step="0.5"
                      value={newScore}
                      onChange={(e) => setNewScore(parseFloat(e.target.value) || 0)}
                      className="glass-input w-24 px-3 py-1.5 rounded-lg text-sm font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleSaveManualScore}
                      className="bg-[#E85D3F] text-white px-4 py-1.5 rounded-lg text-xs font-bold"
                    >
                      حفظ
                    </button>
                  </div>
                ) : (
                  <p className="text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                    {selectedSubmission.score}{' '}
                    <span className="text-sm text-slate-400">/ {selectedSubmission.totalPoints}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-col items-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingScore(!isEditingScore)}
                  className="text-xs text-[#D44C2F] dark:text-[#FF7A5C] font-bold hover:underline"
                >
                  تعديل الدرجة يدوياً
                </button>
                <button
                  type="button"
                  onClick={() => handleGrantExtraChance(selectedSubmission)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 text-xs font-bold hover:bg-amber-500/25 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  منح فرصة إضافية
                </button>
              </div>
            </div>

            {selectedSubmission.warningHistory && (
              <div className="glass-surface rounded-2xl p-4 space-y-1.5 border border-amber-500/25">
                <p className="text-xs font-bold text-amber-600 dark:text-amber-400">
                  سجل التحذيرات ({selectedSubmission.warningsCount || 0})
                </p>
                <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {selectedSubmission.warningHistory}
                </pre>
              </div>
            )}

            <div className="space-y-4">
              <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200 border-b border-black/[0.06] dark:border-white/[0.10] pb-2">
                تفاصيل الإجابات ({answers.length})
              </h3>
              {answers.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">لا توجد إجابات مسجلة لهذه المحاولة.</p>
              ) : (
                answers.map((answer, idx) => (
                  <div
                    key={answer.id}
                    className={`glass-surface rounded-2xl p-4 space-y-3 border ${
                      answer.isCorrect
                        ? 'border-[#E85D3F]/30'
                        : answer.answerText
                          ? 'border-red-500/30'
                          : 'border-amber-500/30'
                    }`}
                  >
                    <div className="flex justify-between items-start gap-3">
                      <div>
                        <span className="text-[11px] font-bold text-slate-400 block mb-1">
                          سؤال {idx + 1} · {answer.points} نقاط
                        </span>
                        <p className="font-bold text-sm text-slate-900 dark:text-white">
                          {answer.questionText}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleAnswer(answer, true)}
                          className={`p-1.5 rounded-lg transition-colors ${
                            answer.isCorrect
                              ? 'bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E]'
                              : 'text-slate-400 hover:bg-[#ECEAE3] dark:hover:bg-white/[0.08]'
                          }`}
                          title="اعتبار الإجابة صحيحة"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleAnswer(answer, false)}
                          className={`p-1.5 rounded-lg transition-colors ${
                            !answer.isCorrect
                              ? 'bg-red-600 text-white'
                              : 'text-slate-400 hover:bg-[#ECEAE3] dark:hover:bg-white/[0.08]'
                          }`}
                          title="اعتبار الإجابة خاطئة"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-xl bg-[#ECEAE3]/70 dark:bg-white/[0.04]">
                        <span className="text-slate-400 block mb-1">إجابة الطالب</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {formatDisplayValue(answer.answerText)}
                        </span>
                      </div>
                      {answer.correctAnswer && (
                        <div className="p-3 rounded-xl bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10">
                          <span className="text-[#5B5B63] dark:text-[#B8F25A] block mb-1">الإجابة الصحيحة</span>
                          <span className="font-bold text-[#141416] dark:text-[#B8F25A]">
                            {formatDisplayValue(answer.correctAnswer)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TeacherAccessManagement() {
  const { teacherProfile, isRootAdmin } = useAuth();
  const [invites, setInvites] = useState<TeacherInvite[]>([]);
  const [teachers, setTeachers] = useState<TeacherProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState<{
    name: string;
    email: string;
    role: 'teacher' | 'admin';
    canEditQuizzes: boolean;
  }>({
    name: '',
    email: '',
    role: 'teacher',
    canEditQuizzes: false,
  });

  useEffect(() => {
    loadAll();
  }, []);

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [inviteList, teacherList] = await Promise.all([
        fetchApprovedTeachers(),
        fetchAllTeachers(),
      ]);
      setInvites(inviteList);
      setTeachers(teacherList);
    } catch (err: unknown) {
      console.error('Error loading teacher access lists:', err);
      setError('تعذر جلب قائمة المعلمين المصرح لهم.');
    } finally {
      setLoading(false);
    }
  }

  async function handleAddInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!teacherProfile) return;
    setError('');
    setSuccess('');

    const cleanEmail = form.email.trim().toLowerCase();
    const cleanName = form.name.trim();
    if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(cleanEmail)) {
      setError('يرجى إدخال بريد إلكتروني (Google) صحيح.');
      return;
    }
    if (!cleanName) {
      setError('يرجى إدخال اسم المعلم.');
      return;
    }

    setSaving(true);
    try {
      const effectiveCanEdit = form.role === 'admin' ? true : form.canEditQuizzes;
      await addTeacherInvite({
        email: cleanEmail,
        name: cleanName,
        role: form.role,
        canEditQuizzes: effectiveCanEdit,
        addedByUid: teacherProfile.uid,
        addedByEmail: teacherProfile.email,
      });

      // If teacher already registered before, keep their profile role, active & edit permission synced
      const existingTeacher = teachers.find((t) => t.email === cleanEmail);
      if (existingTeacher && (cleanEmail !== ROOT_ADMIN_EMAIL || isRootAdmin)) {
        await updateTeacherAccess(existingTeacher.uid, {
          role: form.role,
          active: true,
          canEditQuizzes: effectiveCanEdit,
        });
      }

      setForm({ name: '', email: '', role: 'teacher', canEditQuizzes: false });
      setSuccess(`تمت إضافة ${cleanName} إلى قائمة المصرح لهم بنجاح.`);
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة البريد الإلكتروني.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleInviteRole(invite: TeacherInvite) {
    if (invite.email === ROOT_ADMIN_EMAIL) return;
    const nextRole: 'teacher' | 'admin' = invite.role === 'admin' ? 'teacher' : 'admin';
    const updates =
      nextRole === 'admin'
        ? { role: nextRole, canEditQuizzes: true }
        : { role: nextRole };
    await updateTeacherInvite(invite.email, updates);
    const existingTeacher = teachers.find((t) => t.email === invite.email);
    if (existingTeacher) {
      await updateTeacherAccess(existingTeacher.uid, updates);
    }
    await loadAll();
  }

  async function handleToggleInviteEditQuizzes(invite: TeacherInvite) {
    if (invite.email === ROOT_ADMIN_EMAIL || invite.role === 'admin') return;
    const nextCanEdit = !(invite.canEditQuizzes === true);
    await updateTeacherInvite(invite.email, { canEditQuizzes: nextCanEdit });
    const existingTeacher = teachers.find((t) => t.email === invite.email);
    if (existingTeacher) {
      await updateTeacherAccess(existingTeacher.uid, { canEditQuizzes: nextCanEdit });
    }
    await loadAll();
  }

  async function handleToggleInviteActive(invite: TeacherInvite) {
    if (invite.email === ROOT_ADMIN_EMAIL) return;
    const nextActive = !invite.active;
    await updateTeacherInvite(invite.email, { active: nextActive });
    const existingTeacher = teachers.find((t) => t.email === invite.email);
    if (existingTeacher) {
      await updateTeacherAccess(existingTeacher.uid, { active: nextActive });
    }
    await loadAll();
  }

  async function handleDeleteInvite(invite: TeacherInvite) {
    if (invite.email === ROOT_ADMIN_EMAIL) return;
    if (!confirm(`هل أنت متأكد من حذف صلاحية الدخول للبريد ${invite.email}؟`)) return;
    await deleteTeacherInvite(invite.email);
    await loadAll();
  }

  async function handleToggleTeacherRole(t: TeacherProfile) {
    if (t.email === ROOT_ADMIN_EMAIL) return;
    const nextRole: 'teacher' | 'admin' = t.role === 'admin' ? 'teacher' : 'admin';
    const updates =
      nextRole === 'admin'
        ? { role: nextRole, canEditQuizzes: true }
        : { role: nextRole };
    await updateTeacherAccess(t.uid, updates);
    const matchingInvite = invites.find((i) => i.email === t.email);
    if (matchingInvite) {
      await updateTeacherInvite(t.email, updates);
    }
    await loadAll();
  }

  async function handleToggleTeacherEditQuizzes(t: TeacherProfile) {
    if (t.email === ROOT_ADMIN_EMAIL || t.role === 'admin') return;
    const nextCanEdit = !(t.canEditQuizzes === true);
    await updateTeacherAccess(t.uid, { canEditQuizzes: nextCanEdit });
    const matchingInvite = invites.find((i) => i.email === t.email);
    if (matchingInvite) {
      await updateTeacherInvite(t.email, { canEditQuizzes: nextCanEdit });
    }
    await loadAll();
  }

  async function handleToggleTeacherActive(t: TeacherProfile) {
    if (t.email === ROOT_ADMIN_EMAIL) return;
    const nextActive = !t.active;
    await updateTeacherAccess(t.uid, { active: nextActive });
    const matchingInvite = invites.find((i) => i.email === t.email);
    if (matchingInvite) {
      await updateTeacherInvite(t.email, { active: nextActive });
    }
    await loadAll();
  }

  async function handleDeleteTeacher(t: TeacherProfile) {
    if (t.email === ROOT_ADMIN_EMAIL) return;
    if (!confirm(`هل أنت متأكد من إزالة حساب المعلم ${t.name} (${t.email}) من النظام؟`)) return;
    await deleteTeacherAccount(t.uid);
    const matchingInvite = invites.find((i) => i.email === t.email);
    if (matchingInvite) {
      await deleteTeacherInvite(t.email);
    }
    await loadAll();
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Add Teacher Form */}
      <form onSubmit={handleAddInvite} className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-500 shrink-0">
            <Crown className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
              إضافة معلم مصرح له وتحديد الصلاحيات
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              لا يمكن لأي حساب Google دخول لوحة المعلمين إلا بعد إضافته هنا. يمكنك منح صلاحية مسؤول أعلى (أدمن) للمعلمين الموثوقين.
            </p>
          </div>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border border-[#E85D3F]/25 dark:border-[#B8F25A]/25 text-[#141416] dark:text-[#B8F25A] p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        <div className="grid sm:grid-cols-12 gap-3">
          <input
            type="text"
            required
            placeholder="اسم المعلم (مثال: أ. محمد أحمد)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="glass-input sm:col-span-4 px-4 py-3 rounded-xl text-sm"
          />
          <input
            type="email"
            required
            placeholder="بريد Google (teacher@gmail.com)"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="glass-input sm:col-span-4 px-4 py-3 rounded-xl text-sm font-mono"
          />
          <select
            value={form.role}
            onChange={(e) => {
              const nextRole = e.target.value === 'admin' ? 'admin' : 'teacher';
              setForm({
                ...form,
                role: nextRole,
                canEditQuizzes: nextRole === 'admin' ? true : form.canEditQuizzes,
              });
            }}
            className="glass-input sm:col-span-2 px-3 py-3 rounded-xl text-sm font-bold"
          >
            <option value="teacher">معلم عادي</option>
            <option value="admin">مسؤول أعلى (أدمن)</option>
          </select>
          <button
            type="submit"
            disabled={saving}
            className="sm:col-span-2 px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {saving ? 'جاري الحفظ...' : 'إضافة'}
          </button>
        </div>

        {form.role === 'teacher' && (
          <label className="glass-surface rounded-2xl px-4 py-3 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                السماح لهذا المعلم بتعديل الاختبارات بعد إنشائها
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                الأدمن يملك كامل الصلاحيات دائماً، ويمكنك تغيير هذا الخيار للمعلم في أي وقت.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.canEditQuizzes}
              onChange={(e) => setForm({ ...form, canEditQuizzes: e.target.checked })}
              className="w-5 h-5 accent-[#E85D3F] rounded shrink-0"
            />
          </label>
        )}

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          طريقة الدخول السرية للوحة الإدارة: اضغط <span className="font-bold">5 ضغطات متتالية على شعار إتقان</span> أو استخدم الاختصار <span className="font-mono font-bold">Ctrl+Shift+L</span> (أو <span className="font-mono font-bold">/#/teacher/login</span>).
        </p>
      </form>

      {/* Registered Teachers */}
      <div className="glass-panel rounded-3xl p-6 space-y-4">
        <div className="flex items-center gap-2 border-b border-black/[0.06] dark:border-white/[0.10] pb-3">
          <ShieldCheck className="w-5 h-5 text-[#E85D3F]" />
          <h3 className="font-extrabold text-slate-900 dark:text-white">
            الحسابات المسجلة فعلياً ({teachers.length})
          </h3>
        </div>
        {teachers.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6">
            لا توجد حسابات معلمين مسجلة بعد.
          </p>
        ) : (
          <div className="grid gap-3">
            {teachers.map((t) => {
              const isOwner = t.email === ROOT_ADMIN_EMAIL;
              return (
                <div
                  key={t.uid}
                  className="glass-surface rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {t.photoUrl ? (
                      <img
                        src={t.photoUrl}
                        alt={t.name}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-xl object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-xl bg-[#E85D3F]/15 text-[#E85D3F] flex items-center justify-center font-bold shrink-0">
                        {t.name.charAt(0)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">{t.name}</p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono truncate">{t.email}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            t.role === 'admin'
                              ? 'text-amber-600 dark:text-amber-400 font-bold'
                              : 'text-[#D44C2F] dark:text-[#FF7A5C] font-semibold'
                          }
                        >
                          {isOwner ? 'المالك الأساسي (أدمن)' : t.role === 'admin' ? 'مسؤول أعلى (أدمن)' : 'معلم'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            t.active
                              ? 'text-[#5B5B63] dark:text-[#B8F25A] font-semibold'
                              : 'text-red-500 font-semibold'
                          }
                        >
                          {t.active ? 'مفعّل' : 'موقوف'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            isOwner || t.role === 'admin' || t.canEditQuizzes
                              ? 'text-[#D44C2F] dark:text-[#FF7A5C] font-semibold'
                              : 'text-slate-400 font-semibold'
                          }
                        >
                          {isOwner || t.role === 'admin' || t.canEditQuizzes
                            ? 'يحق له تعديل الاختبارات'
                            : 'بدون صلاحية تعديل'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!isOwner && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {t.role !== 'admin' && (
                        <button
                          type="button"
                          onClick={() => handleToggleTeacherEditQuizzes(t)}
                          className={`px-3 py-2 rounded-xl glass-surface text-xs font-bold flex items-center gap-1.5 ${
                            t.canEditQuizzes
                              ? 'text-[#D44C2F] dark:text-[#FF7A5C] hover:bg-[#E85D3F]/10'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-[#E85D3F]/10'
                          }`}
                        >
                          <Shield className="w-3.5 h-3.5" />
                          {t.canEditQuizzes ? 'سحب صلاحية التعديل' : 'منح صلاحية التعديل'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleTeacherRole(t)}
                        className="px-3 py-2 rounded-xl glass-surface text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 flex items-center gap-1.5"
                      >
                        <Crown className="w-3.5 h-3.5" />
                        {t.role === 'admin' ? 'تحويل لمعلم' : 'ترقية لأدمن'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleTeacherActive(t)}
                        className={`px-3 py-2 rounded-xl glass-surface text-xs font-bold flex items-center gap-1.5 ${
                          t.active
                            ? 'text-slate-600 dark:text-slate-300 hover:bg-amber-500/10'
                            : 'text-[#5B5B63] dark:text-[#B8F25A] hover:bg-[#E85D3F]/10'
                        }`}
                      >
                        {t.active ? <Ban className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
                        {t.active ? 'إيقاف' : 'تفعيل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTeacher(t)}
                        className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                        title="حذف المعلم"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Approved Invites Allowlist */}
      <div className="glass-panel rounded-3xl p-6 space-y-4">
        <div className="flex items-center gap-2 border-b border-black/[0.06] dark:border-white/[0.10] pb-3">
          <UserPlus className="w-5 h-5 text-amber-500" />
          <h3 className="font-extrabold text-slate-900 dark:text-white">
            قائمة الإيميلات المصرح لها ({invites.length})
          </h3>
        </div>
        {invites.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6">
            لم تتم إضافة أي بريد معلم بعد. أضف إيميلات المعلمين من النموذج أعلاه ليتمكنوا من الدخول.
          </p>
        ) : (
          <div className="grid gap-3">
            {invites.map((inv) => {
              const isOwner = inv.email === ROOT_ADMIN_EMAIL;
              return (
                <div
                  key={inv.email}
                  className="glass-surface rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{inv.name}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono truncate">{inv.email}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          inv.role === 'admin'
                            ? 'text-amber-600 dark:text-amber-400 font-bold'
                            : 'text-[#D44C2F] dark:text-[#FF7A5C] font-semibold'
                        }
                      >
                        {inv.role === 'admin' ? 'مسؤول أعلى (أدمن)' : 'معلم'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          inv.active
                            ? 'text-[#5B5B63] dark:text-[#B8F25A] font-semibold'
                            : 'text-red-500 font-semibold'
                        }
                      >
                        {inv.active ? 'مسموح بالدخول' : 'معطّل'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isOwner || inv.role === 'admin' || inv.canEditQuizzes
                            ? 'text-[#D44C2F] dark:text-[#FF7A5C] font-semibold'
                            : 'text-slate-400 font-semibold'
                        }
                      >
                        {isOwner || inv.role === 'admin' || inv.canEditQuizzes
                          ? 'تعديل: مسموح'
                          : 'تعديل: مقفول'}
                      </span>
                    </div>
                  </div>
                  {!isOwner && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {inv.role !== 'admin' && (
                        <button
                          type="button"
                          onClick={() => handleToggleInviteEditQuizzes(inv)}
                          className="px-3 py-1.5 rounded-xl glass-surface text-xs font-bold text-[#D44C2F] dark:text-[#FF7A5C] hover:bg-[#E85D3F]/10"
                        >
                          {inv.canEditQuizzes ? 'سحب التعديل' : 'منح التعديل'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleInviteRole(inv)}
                        className="px-3 py-1.5 rounded-xl glass-surface text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                      >
                        {inv.role === 'admin' ? 'تحويل لمعلم' : 'ترقية لأدمن'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleInviteActive(inv)}
                        className="px-3 py-1.5 rounded-xl glass-surface text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-[#ECEAE3] dark:hover:bg-white/[0.08]"
                      >
                        {inv.active ? 'تعطيل' : 'تفعيل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteInvite(inv)}
                        className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                        title="حذف الدعوة"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
