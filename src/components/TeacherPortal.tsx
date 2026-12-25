import React, { useEffect, useState } from 'react';
import { Routes, Route, Link, useNavigate, useParams, useLocation } from 'react-router-dom';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { CHANNEL_META, IS_BETA, colName, getChannelStorageItem, setChannelStorageItem } from '../lib/channel';
import { db } from '../lib/firebase';
import { scheduleLocalNotification, seedBackgroundSeenNotificationIds } from '../lib/capacitorBridge';
import { saveExportedFile } from '../lib/fileDownload';
import {
  batchResetSubmissions,
  bulkImportBankQuestions,
  clearSubmissionsForTeacher,
  createBankQuestion,
  deleteBankQuestion,
  deleteQuiz,
  fetchQuestionBank,
  fetchQuizAssignments,
  fetchQuizById,
  fetchQuizQuestions,
  fetchQuizzesForTeacher,
  fetchStudentsForTeacher,
  fetchSubmissionsForTeacher,
  fetchTeacherSettings,
  grantExtraChance,
  saveQuizWithDetails,
  updateBankQuestion,
  updateSubmissionStatus,
} from '../lib/firestoreService';
import { BankQuestion, QuestionType, Quiz, StudentAccount, Submission } from '../types';
import { formatArabicDateTime, formatDurationArabic, toLocalISO } from '../lib/utils';
import { format } from 'date-fns';
import { ar } from 'date-fns/locale';
import {
  Plus,
  BookOpen,
  BarChart3,
  Settings,
  Trash2,
  Edit,
  ChevronLeft,
  LogOut,
  Users,
  AlertTriangle,
  FileDown,
  Calendar,
  Clock,
  CheckCircle2,
  FileSpreadsheet,
  Shield,
  ShieldCheck,
  Sparkles,
  X,
  Bell,
  RotateCcw,
  Video,
} from 'lucide-react';
import { TeacherAdministration } from './TeacherAdministration';
import { AiQuestionExtractor } from './AiQuestionExtractor';
import { AiLessonStudio } from './AiLessonStudio';
import { NotificationsManager, TEACHER_SEEN_NOTIFS_KEY } from './NotificationsManager';

export function TeacherPortal() {
  const navigate = useNavigate();
  const location = useLocation();
  const { authReady, role, teacherProfile, signOut } = useAuth();
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);

  useEffect(() => {
    if (authReady && role !== 'teacher') {
      navigate('/teacher/login', { replace: true });
    }
  }, [authReady, role, navigate]);

  useEffect(() => {
    if (!authReady || role !== 'teacher' || !teacherProfile) {
      setUnreadInboxCount(0);
      return;
    }

    const uid = teacherProfile.uid;
    const seenKey = `${TEACHER_SEEN_NOTIFS_KEY}_${uid}`;
    const notifiedKey = `itqan_teacher_notified_${uid}`;

    const readIdSet = (key: string): Set<string> => {
      try {
        const raw = getChannelStorageItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
      } catch {
        return new Set();
      }
    };

    const writeIdSet = (key: string, set: Set<string>) => {
      setChannelStorageItem(key, JSON.stringify(Array.from(set).slice(-300)));
    };

    const itemsByKey = new Map<string, { id: string; title: string; body: string }>();
    const initializedStreams = { all: false, teachers: false };
    const alertedIds = readIdSet(notifiedKey);

    const handleDocs = (
      stream: 'all' | 'teachers',
      docs: Array<{ id: string; data: () => Record<string, unknown> }>
    ) => {
      const wasReady = initializedStreams[stream];
      initializedStreams[stream] = true;

      for (const d of docs) {
        const data = d.data();
        const title = String(
          data.title || (IS_BETA ? 'إشعار جديد من إتقان بروفا' : 'إشعار جديد من منصة إتقان')
        );
        const body = String(data.body || '');
        itemsByKey.set(d.id, { id: d.id, title, body });

        if (wasReady && !alertedIds.has(d.id)) {
          alertedIds.add(d.id);
          writeIdSet(notifiedKey, alertedIds);
          const numericId = Math.abs(
            d.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7)
          );
          scheduleLocalNotification({
            id: numericId || 900001,
            title,
            body,
            channelId: CHANNEL_META.notificationChannelId,
          })
            .then((sent) => {
              if (sent) {
                seedBackgroundSeenNotificationIds(uid, [d.id], true).catch(() => {});
              }
            })
            .catch(() => {});
        }
      }

      if (!wasReady) {
        docs.forEach((d) => alertedIds.add(d.id));
        writeIdSet(notifiedKey, alertedIds);
      }

      if (window.location.hash.includes('/teacher/notifications')) {
        setUnreadInboxCount(0);
        return;
      }
      const seenSet = readIdSet(seenKey);
      let unread = 0;
      itemsByKey.forEach((_v, id) => {
        if (!seenSet.has(id)) unread += 1;
      });
      setUnreadInboxCount(unread);
    };

    const qAll = query(
      collection(db, colName('notifications')),
      where('targetTeacherKey', '==', 'GLOBAL_ALL'),
      limit(100)
    );
    const qTeachers = query(
      collection(db, colName('notifications')),
      where('targetTeacherKey', '==', 'GLOBAL_TEACHERS'),
      limit(100)
    );

    const unsubAll = onSnapshot(
      qAll,
      (snap) => handleDocs('all', snap.docs),
      () => {}
    );
    const unsubTeachers = onSnapshot(
      qTeachers,
      (snap) => handleDocs('teachers', snap.docs),
      () => {}
    );

    return () => {
      unsubAll();
      unsubTeachers();
    };
  }, [authReady, role, teacherProfile?.uid]);

  useEffect(() => {
    if (location.pathname.startsWith('/teacher/notifications')) {
      setUnreadInboxCount(0);
    }
  }, [location.pathname]);

  if (!authReady) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (role !== 'teacher' || !teacherProfile) return null;

  async function handleLogout() {
    await signOut();
    navigate('/teacher/login');
  }

  const navItems = [
    { path: '/teacher', label: 'لوحة التحكم', icon: BarChart3, exact: true },
    { path: '/teacher/quizzes', label: 'إدارة الاختبارات', icon: BookOpen, exact: false },
    { path: '/teacher/bank', label: 'بنك الأسئلة', icon: Settings, exact: false },
    { path: '/teacher/lessons', label: 'فيديوهات الشرح', icon: Video, exact: false },
    { path: '/teacher/notifications', label: 'الإشعارات', icon: Bell, exact: false },
    { path: '/teacher/admin', label: 'الطلاب والإدارة', icon: ShieldCheck, exact: false },
  ];

  return (
    <div className="grid grid-cols-12 gap-6 lg:gap-8">
      <aside className="col-span-12 lg:col-span-3 grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-col gap-2">
        <div className="hidden lg:flex items-center gap-3 p-4 mb-2 glass-panel rounded-2xl">
          {teacherProfile.photoUrl ? (
            <img
              src={teacherProfile.photoUrl}
              alt={teacherProfile.name}
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-xl object-cover shrink-0"
            />
          ) : (
            <div className="w-11 h-11 rounded-xl bg-sky-500/20 text-sky-500 flex items-center justify-center font-bold shrink-0">
              {teacherProfile.name.charAt(0)}
            </div>
          )}
          <div className="min-w-0">
            <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{teacherProfile.name}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{teacherProfile.email}</p>
          </div>
        </div>

        {navItems.map((item) => {
          const active = item.exact
            ? location.pathname === item.path
            : location.pathname.startsWith(item.path);
          const Icon = item.icon;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={`min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 lg:px-4 lg:py-3 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
                active
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'glass-surface text-slate-700 dark:text-slate-200 hover:border-sky-500/40'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.path === '/teacher/notifications' && unreadInboxCount > 0 && (
                <span className="font-mono tabular-nums bg-red-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ms-auto shrink-0">
                  {unreadInboxCount}
                </span>
              )}
            </Link>
          );
        })}

        <button
          type="button"
          onClick={handleLogout}
          className="col-span-2 sm:col-span-3 lg:col-span-1 min-h-[44px] flex lg:w-full items-center justify-center lg:justify-start gap-2.5 px-4 py-2.5 lg:py-3 rounded-xl text-red-500 border border-red-500/20 lg:border-transparent hover:bg-red-500/10 transition-colors text-xs sm:text-sm font-bold lg:mt-4"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>تسجيل الخروج</span>
        </button>
      </aside>

      <div className="col-span-12 lg:col-span-9 min-w-0">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/quizzes" element={<QuizList />} />
          <Route path="/quizzes/new" element={<QuizForm />} />
          <Route path="/quizzes/edit/:id" element={<QuizForm />} />
          <Route path="/bank" element={<QuestionBank />} />
          <Route path="/lessons" element={<AiLessonStudio />} />
          <Route path="/notifications" element={<NotificationsManager />} />
          <Route path="/admin/*" element={<TeacherAdministration />} />
        </Routes>
      </div>
    </div>
  );
}

function Dashboard() {
  const { teacherProfile } = useAuth();
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'disqualified' | 'in_progress'>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [showOnlyRecent, setShowOnlyRecent] = useState(false);
  const [exportingType, setExportingType] = useState<'pdf' | 'excel' | null>(null);
  const [exportNotice, setExportNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (teacherProfile) {
      loadData();
    }
  }, [teacherProfile]);

  async function loadData() {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      // Strict teacher-student isolation: teachers only see results of their own students/quizzes
      const data = await fetchSubmissionsForTeacher(teacherProfile.uid, false);
      setSubmissions(data.filter((s) => s.status !== 'reset' && s.status !== 'archived'));
    } finally {
      setLoading(false);
    }
  }

  async function handleGrantExtraChance(sub: Submission) {
    if (!confirm(`هل أنت متأكد من منح الطالب "${sub.studentName}" فرصة إضافية وإعادة فتح الاختبار له؟`)) return;
    await grantExtraChance(sub);
    await loadData();
  }

  async function handleHideSubmission(id: string) {
    if (!confirm('هل أنت متأكد من أرشفة هذه النتيجة وإخفائها من اللوحة؟')) return;
    await updateSubmissionStatus(id, { status: 'archived' });
    await loadData();
  }

  const dashboardSubjects = Array.from(
    new Set(submissions.map((s) => s.quizSubject || 'عام'))
  ).sort();

  const filteredSubmissions = submissions.filter((s) => {
    const matchesSearch =
      s.studentName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.studentCode.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || s.status === statusFilter;
    const matchesSubject = subjectFilter === 'all' || (s.quizSubject || 'عام') === subjectFilter;

    let matchesRecent = true;
    if (showOnlyRecent && s.startedAt) {
      const diffHours = (Date.now() - new Date(s.startedAt).getTime()) / (1000 * 60 * 60);
      matchesRecent = diffHours <= 24;
    }

    return matchesSearch && matchesStatus && matchesSubject && matchesRecent;
  });

  async function handleResetAllVisible() {
    if (filteredSubmissions.length === 0) return;
    if (!confirm(`هل أنت متأكد من إعادة تعيين محاولات جميع الطلاب الظاهرين (${filteredSubmissions.length})؟`)) return;
    await batchResetSubmissions(filteredSubmissions.map((s) => s.id));
    await loadData();
  }

  async function clearAllSubmissions() {
    if (submissions.length === 0) return;
    if (!confirm('تحذير: هل أنت متأكد من حذف جميع نتائج الطلاب الظاهرة نهائياً؟')) return;
    await clearSubmissionsForTeacher(submissions.map((s) => s.id));
    setSubmissions([]);
  }

  async function downloadPDF() {
    if (exportingType) return;
    setExportNotice(null);
    setExportingType('pdf');
    const filename = `تقرير_نتائج_الطلاب_${format(new Date(), 'yyyy-MM-dd')}.pdf`;

    const escapeHtml = (value: unknown) =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const rowsHtml = filteredSubmissions
      .map((sub, index) => {
        const statusText =
          sub.status === 'completed'
            ? 'مكتمل'
            : sub.status === 'disqualified'
              ? 'مستبعد'
              : 'قيد الحل';
        const statusColor =
          sub.status === 'completed'
            ? '#0d9488'
            : sub.status === 'disqualified'
              ? '#dc2626'
              : '#d97706';
        const completedText = sub.completedAt
          ? format(new Date(sub.completedAt), 'yyyy-MM-dd HH:mm')
          : '-';
        const rowBg = index % 2 === 0 ? '#ffffff' : '#f8fafc';
        return `<tr style="background:${rowBg};">
          <td style="padding:8px 6px;border:1px solid #cbd5e1;text-align:center;">${index + 1}</td>
          <td style="padding:8px 8px;border:1px solid #cbd5e1;font-weight:700;">${escapeHtml(sub.studentName)}</td>
          <td style="padding:8px 6px;border:1px solid #cbd5e1;text-align:center;">${escapeHtml(sub.studentCode)}</td>
          <td style="padding:8px 8px;border:1px solid #cbd5e1;">${escapeHtml(sub.quizTitle)}</td>
          <td style="padding:8px 6px;border:1px solid #cbd5e1;text-align:center;font-weight:700;">${escapeHtml(sub.score)} / ${escapeHtml(sub.totalPoints)}</td>
          <td style="padding:8px 6px;border:1px solid #cbd5e1;text-align:center;font-weight:700;color:${statusColor};">${statusText}</td>
          <td style="padding:8px 6px;border:1px solid #cbd5e1;text-align:center;font-size:11px;color:#475569;">${escapeHtml(completedText)}</td>
        </tr>`;
      })
      .join('');

    const reportHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; color: #0f172a; }
    body { margin: 0; padding: 20px; background: #ffffff; font-family: Arial, Tahoma, sans-serif; direction: rtl; color: #0f172a; }
    h1 { margin: 0 0 6px; font-size: 20px; font-weight: 800; color: #0c4a6e; }
    .meta { margin: 0 0 16px; font-size: 12px; color: #475569; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; background: #ffffff; }
    thead tr { background: #0284c7; color: #ffffff; }
    th { padding: 9px 6px; border: 1px solid #0284c7; color: #ffffff; font-weight: 700; text-align: right; }
    th.center { text-align: center; }
    .footer { margin-top: 16px; font-size: 11px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div id="pdf-root" style="width:740px;background:#ffffff;padding:8px;">
    <h1>تقرير نتائج الطلاب — منصة إتقان</h1>
    <p class="meta">المعلم: ${escapeHtml(teacherProfile?.name || '-')} | تاريخ التصدير: ${escapeHtml(format(new Date(), 'yyyy-MM-dd HH:mm'))} | إجمالي السجلات: ${filteredSubmissions.length}</p>
    <table>
      <thead>
        <tr>
          <th class="center">#</th>
          <th>اسم الطالب</th>
          <th class="center">الكود</th>
          <th>الاختبار</th>
          <th class="center">الدرجة</th>
          <th class="center">الحالة</th>
          <th class="center">الانتهاء</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="7" style="padding:18px;text-align:center;border:1px solid #cbd5e1;color:#64748b;">لا توجد نتائج مطابقة للعرض حالياً</td></tr>'}
      </tbody>
    </table>
    <p class="footer">تم إنشاء هذا التقرير بواسطة منصة إتقان — JoTech (م. يوسف أنور فتحي)</p>
  </div>
</body>
</html>`;

    let iframe: HTMLIFrameElement | null = null;
    try {
      // Isolated iframe excludes Tailwind v4 oklch()/color-mix() stylesheets so html2canvas works on every Android WebView
      iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.top = '0';
      iframe.style.left = '-10000px';
      iframe.style.width = '794px';
      iframe.style.height = '1123px';
      iframe.style.border = '0';
      iframe.style.background = '#ffffff';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);

      const frameDoc = iframe.contentDocument;
      if (!frameDoc) {
        throw new Error('تعذر تهيئة مستند PDF.');
      }
      frameDoc.open();
      frameDoc.write(reportHtml);
      frameDoc.close();

      await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
      const rootEl = frameDoc.getElementById('pdf-root') || frameDoc.body;

      const opt = {
        margin: 8,
        filename,
        image: { type: 'jpeg' as const, quality: 0.95 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          letterRendering: true,
          backgroundColor: '#ffffff',
          windowWidth: 794,
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' as const },
      };

      const html2pdfModule = await import('html2pdf.js');
      const html2pdf = html2pdfModule.default;
      const pdfBlob = (await html2pdf().set(opt).from(rootEl).outputPdf('blob')) as Blob;
      const saved = await saveExportedFile({
        filename,
        mimeType: 'application/pdf',
        blob: pdfBlob,
      });
      setExportNotice({ type: 'success', text: saved.message });
    } catch {
      setExportNotice({
        type: 'error',
        text: 'تعذر تصدير ملف PDF حالياً. يمكنك استخدام زر تصدير Excel كبديل فوري.',
      });
    } finally {
      if (iframe && iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      setExportingType(null);
    }
  }

  async function downloadExcel() {
    if (exportingType) return;
    setExportNotice(null);
    setExportingType('excel');
    const filename = `تقرير_نتائج_الطلاب_${format(new Date(), 'yyyy-MM-dd')}.xlsx`;

    try {
      const data = filteredSubmissions.map((sub, index) => ({
        الترتيب: index + 1,
        'اسم الطالب': sub.studentName,
        الكود: sub.studentCode,
        الاختبار: sub.quizTitle,
        الدرجة: sub.score,
        'الدرجة النهائية': sub.totalPoints,
        الحالة:
          sub.status === 'completed'
            ? 'مكتمل'
            : sub.status === 'disqualified'
              ? 'مستبعد'
              : 'قيد الحل',
        'تاريخ البدء': sub.startedAt ? format(new Date(sub.startedAt), 'yyyy-MM-dd HH:mm:ss') : '-',
        'تاريخ الانتهاء': sub.completedAt ? format(new Date(sub.completedAt), 'yyyy-MM-dd HH:mm:ss') : '-',
        'سبب الاستبعاد': sub.disqualificationReason || '-',
      }));

      const XLSX = await import('xlsx');
      const worksheet = XLSX.utils.json_to_sheet(data);
      const workbook = XLSX.utils.book_new();
      if (!workbook.Workbook) workbook.Workbook = {};
      workbook.Workbook.Views = [{ RTL: true }];
      XLSX.utils.book_append_sheet(workbook, worksheet, 'نتائج الطلاب');

      const wbArray = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      const excelBlob = new Blob([wbArray], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const saved = await saveExportedFile({
        filename,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        blob: excelBlob,
      });
      setExportNotice({ type: 'success', text: saved.message });
    } catch (err: unknown) {
      setExportNotice({
        type: 'error',
        text: (err as Error)?.message || 'تعذر تصدير ملف Excel. يرجى المحاولة مرة أخرى.',
      });
    } finally {
      setExportingType(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-3xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">نتائج الطلاب وترتيبهم</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-1">
              إجمالي السجلات المعروضة: {filteredSubmissions.length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => void downloadPDF()}
              className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <FileDown className="w-4 h-4" />
              {exportingType === 'pdf' ? 'جاري تجهيز PDF...' : 'تصدير PDF'}
            </button>
            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => void downloadExcel()}
              className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <FileDown className="w-4 h-4" />
              {exportingType === 'excel' ? 'جاري تجهيز Excel...' : 'تصدير Excel'}
            </button>
            <button
              type="button"
              onClick={loadData}
              className="px-4 py-2.5 rounded-xl glass-surface text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-sky-500/40 whitespace-nowrap"
            >
              تحديث
            </button>
          </div>
        </div>

        {exportNotice && (
          <div
            className={`px-4 py-3 rounded-2xl text-xs font-bold border ${
              exportNotice.type === 'success'
                ? 'bg-teal-500/10 border-teal-500/25 text-teal-700 dark:text-teal-300'
                : 'bg-red-500/10 border-red-500/25 text-red-600 dark:text-red-400'
            }`}
          >
            {exportNotice.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-slate-200/70 dark:border-white/[0.08]">
          <div className="relative flex-1 min-w-[200px]">
            <input
              type="text"
              placeholder="بحث باسم الطالب أو الكود..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="glass-input pr-10 pl-4 py-2.5 rounded-xl text-sm"
            />
            <Users className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'completed' | 'disqualified' | 'in_progress')}
            className="glass-input w-auto px-4 py-2.5 rounded-xl text-xs font-bold"
          >
            <option value="all">كل الحالات</option>
            <option value="completed">المكتملة</option>
            <option value="disqualified">المستبعدون</option>
            <option value="in_progress">قيد الحل</option>
          </select>

          {dashboardSubjects.length > 1 && (
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="glass-input w-auto px-4 py-2.5 rounded-xl text-xs font-bold"
            >
              <option value="all">كل المواد</option>
              {dashboardSubjects.map((sub) => (
                <option key={sub} value={sub}>{sub}</option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowOnlyRecent(!showOnlyRecent)}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap ${
              showOnlyRecent
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                : 'glass-surface text-slate-600 dark:text-slate-300'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {showOnlyRecent ? 'آخر 24 ساعة' : 'كل الأوقات'}
          </button>

          <button
            type="button"
            onClick={handleResetAllVisible}
            className="px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25 text-xs font-bold hover:bg-amber-500/20 whitespace-nowrap"
          >
            إعادة تعيين الكل
          </button>

          <button
            type="button"
            onClick={clearAllSubmissions}
            className="px-4 py-2.5 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/25 text-xs font-bold hover:bg-red-500/20 whitespace-nowrap"
          >
            تفريغ النتائج
          </button>
        </div>
      </div>

      {/* Hidden Report Container for PDF Export */}
      <div id="submissions-report" style={{ display: 'none', padding: '20px', direction: 'rtl', fontFamily: 'Arial, sans-serif' }}>
        <div style={{ textAlign: 'center', marginBottom: '30px' }}>
          <h1 style={{ fontSize: '24px', fontWeight: 'bold', color: '#0284c7' }}>تقرير نتائج الطلاب - منصة إتقان</h1>
          <p style={{ color: '#6b7280' }}>تاريخ التقرير: {format(new Date(), 'PPPP', { locale: ar })}</p>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '20px' }}>
          <thead>
            <tr style={{ backgroundColor: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
              <th style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>الترتيب</th>
              <th style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>اسم الطالب</th>
              <th style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>الكود</th>
              <th style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>الدرجة</th>
              <th style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>الحالة</th>
              <th style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>الملاحظات</th>
            </tr>
          </thead>
          <tbody>
            {filteredSubmissions.map((sub, index) => (
              <tr key={`${sub.id}-${index}`} style={{ borderBottom: '1px solid #f3f4f6' }}>
                <td style={{ padding: '12px' }}>#{index + 1}</td>
                <td style={{ padding: '12px', fontWeight: 'bold' }}>{sub.studentName}</td>
                <td style={{ padding: '12px' }}>{sub.studentCode}</td>
                <td style={{ padding: '12px' }}>{sub.score} / {sub.totalPoints}</td>
                <td style={{ padding: '12px' }}>
                  {sub.status === 'completed' ? 'مكتمل' : sub.status === 'disqualified' ? 'مستبعد' : 'قيد الحل'}
                </td>
                <td style={{ padding: '12px', color: sub.status === 'disqualified' ? '#ef4444' : '#6b7280', fontSize: '12px' }}>
                  {sub.status === 'disqualified' ? sub.disqualificationReason : '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block glass-panel rounded-3xl overflow-hidden">
        <table className="w-full text-right text-sm">
          <thead className="border-b border-slate-200/70 dark:border-white/[0.10] bg-slate-100/60 dark:bg-white/[0.03]">
            <tr>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الترتيب</th>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الطالب</th>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الكود</th>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الدرجة</th>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الحالة</th>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">التوقيت</th>
              <th className="p-4 font-bold text-slate-600 dark:text-slate-300">الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filteredSubmissions.map((sub, index) => (
              <tr
                key={sub.id}
                className="border-b border-slate-200/50 dark:border-white/[0.06] hover:bg-slate-100/40 dark:hover:bg-white/[0.03] transition-colors"
              >
                <td className="p-4 font-mono tabular-nums font-bold text-sky-600 dark:text-sky-400">
                  #{index + 1}
                </td>
                <td className="p-4">
                  <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>{sub.studentName}</span>
                    {sub.status === 'disqualified' && <AlertTriangle className="w-4 h-4 text-red-500" />}
                  </div>
                  <p className="text-xs text-slate-400">
                    {sub.quizTitle}
                    {sub.quizSubject ? ` · ${sub.quizSubject}` : ''}
                    {(sub.warningsCount || 0) > 0 ? ` · تحذيرات: ${sub.warningsCount}` : ''}
                  </p>
                  {sub.status === 'disqualified' && (
                    <p className="text-[11px] text-red-500 font-semibold mt-0.5">
                      مخالفة: {sub.disqualificationReason}
                    </p>
                  )}
                </td>
                <td className="p-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {sub.studentCode}
                </td>
                <td className="p-4 font-mono tabular-nums">
                  <span className="font-extrabold text-base text-slate-900 dark:text-white">{sub.score}</span>
                  <span className="text-slate-400 text-xs"> / {sub.totalPoints}</span>
                </td>
                <td className="p-4 text-xs font-bold">
                  {sub.status === 'completed' ? (
                    <span className="text-teal-600 dark:text-teal-400">مكتمل</span>
                  ) : sub.status === 'disqualified' ? (
                    <span className="text-red-500">مستبعد</span>
                  ) : (
                    <span className="text-amber-500">قيد الحل</span>
                  )}
                </td>
                <td className="p-4 text-xs text-slate-400 tabular-nums">
                  {sub.completedAt ? formatArabicDateTime(sub.completedAt) : '-'}
                </td>
                <td className="p-4">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleGrantExtraChance(sub)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-lg transition-colors text-xs font-bold whitespace-nowrap"
                      title="منح فرصة إضافية وإعادة فتح الاختبار"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      فرصة إضافية
                    </button>
                    <button
                      type="button"
                      onClick={() => handleHideSubmission(sub.id)}
                      className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-colors"
                      title="إخفاء من اللوحة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-3">
        {filteredSubmissions.map((sub, index) => (
          <div key={sub.id} className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-mono tabular-nums font-bold text-sky-500">#{index + 1}</span>
                <h3 className="font-bold text-slate-900 dark:text-white">{sub.studentName}</h3>
                <p className="text-xs text-slate-400 font-mono">
                  {sub.studentCode} · {sub.quizTitle}
                </p>
              </div>
              <div className="text-left font-mono tabular-nums">
                <span className="text-xl font-extrabold text-sky-500">{sub.score}</span>
                <span className="text-xs text-slate-400"> / {sub.totalPoints}</span>
              </div>
            </div>
            {sub.status === 'disqualified' && (
              <p className="text-xs text-red-500 font-semibold">{sub.disqualificationReason}</p>
            )}
            <div className="flex items-center justify-between pt-3 border-t border-slate-200/60 dark:border-white/[0.08] text-xs">
              <span
                className={`font-bold ${
                  sub.status === 'completed'
                    ? 'text-teal-500'
                    : sub.status === 'disqualified'
                      ? 'text-red-500'
                      : 'text-amber-500'
                }`}
              >
                {sub.status === 'completed' ? 'مكتمل' : sub.status === 'disqualified' ? 'مستبعد' : 'قيد الحل'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleGrantExtraChance(sub)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-amber-600 dark:text-amber-400 bg-amber-500/10 text-xs font-bold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  فرصة إضافية
                </button>
                <button
                  type="button"
                  onClick={() => handleHideSubmission(sub.id)}
                  className="p-2 rounded-lg text-slate-400 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {filteredSubmissions.length === 0 && (
        <div className="glass-panel rounded-3xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {searchTerm ? 'لا توجد نتائج تطابق بحثك.' : 'لا توجد نتائج لعرضها حالياً.'}
        </div>
      )}
    </div>
  );
}

function QuizList() {
  const { teacherProfile, isAdmin, canEditQuizzes } = useAuth();
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const [subjectFilter, setSubjectFilter] = useState<string>('all');

  useEffect(() => {
    if (teacherProfile) loadQuizzes();
  }, [teacherProfile, isAdmin]);

  async function loadQuizzes() {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      // Admins have full visibility & control; regular teachers see only their own quizzes
      const data = await fetchQuizzesForTeacher(teacherProfile.uid, isAdmin);
      setQuizzes(data);
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('هل أنت متأكد من حذف هذا الاختبار وجميع أسئلته؟')) return;
    await deleteQuiz(id);
    await loadQuizzes();
  }

  const subjects = Array.from(new Set(quizzes.map((q) => q.subject || 'عام'))).sort();
  const visibleQuizzes =
    subjectFilter === 'all'
      ? quizzes
      : quizzes.filter((q) => (q.subject || 'عام') === subjectFilter);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">إدارة الاختبارات</h1>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {subjects.length > 1 && (
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="glass-input w-auto px-4 py-3 rounded-xl text-xs font-bold"
            >
              <option value="all">كل المواد ({quizzes.length})</option>
              {subjects.map((sub) => (
                <option key={sub} value={sub}>{sub}</option>
              ))}
            </select>
          )}
          <Link
            to="/teacher/quizzes/new"
            className="flex-1 sm:flex-initial px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            إنشاء اختبار جديد
          </Link>
        </div>
      </div>

      <div className="grid gap-4">
        {visibleQuizzes.map((quiz) => (
          <div
            key={quiz.id}
            className="glass-panel rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">{quiz.title}</h3>
                {quiz.subject && (
                  <span className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                    · {quiz.subject}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>المدة: {formatDurationArabic(quiz.durationMinutes)}</span>
                <span aria-hidden="true">·</span>
                <span>يبدأ: {formatArabicDateTime(quiz.startTime)}</span>
                <span aria-hidden="true">·</span>
                <span>يُغلق: {formatArabicDateTime(quiz.endTime)}</span>
                <span aria-hidden="true">·</span>
                <span>{quiz.questionCount || 0} سؤال</span>
                <span aria-hidden="true">·</span>
                <span>تحذيرات: {quiz.maxWarnings ?? 3}</span>
                {quiz.isPrivate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-500 font-semibold">اختبار خاص</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              {canEditQuizzes ? (
                <button
                  type="button"
                  onClick={() => navigate(`/teacher/quizzes/edit/${quiz.id}`)}
                  className="p-2.5 rounded-xl glass-surface text-slate-500 hover:text-sky-500 transition-colors"
                  title="تعديل"
                >
                  <Edit className="w-4 h-4" />
                </button>
              ) : (
                <span
                  className="px-2.5 py-1.5 rounded-xl glass-surface text-[11px] font-bold text-slate-400"
                  title="تعديل الاختبارات يحتاج صلاحية من الأدمن"
                >
                  التعديل مقفول
                </span>
              )}
              <button
                type="button"
                onClick={() => handleDelete(quiz.id)}
                className="p-2.5 rounded-xl glass-surface text-slate-500 hover:text-red-500 transition-colors"
                title="حذف"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}

        {quizzes.length === 0 && (
          <div className="glass-panel rounded-3xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد اختبارات حالياً. ابدأ بإنشاء أول اختبار لك.
          </div>
        )}
      </div>
    </div>
  );
}

function QuizForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { teacherProfile, isAdmin, canEditQuizzes } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ownerTeacherId, setOwnerTeacherId] = useState<string>('');

  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('عام');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [duration, setDuration] = useState(30);
  const [durationUnit, setDurationUnit] = useState<'minutes' | 'seconds'>('minutes');
  const [formError, setFormError] = useState('');
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [preventScreenshot, setPreventScreenshot] = useState(true);
  const [preventCopyPaste, setPreventCopyPaste] = useState(true);
  const [showResultsImmediately, setShowResultsImmediately] = useState(true);
  const [isRandomized, setIsRandomized] = useState(true);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [maxWarnings, setMaxWarnings] = useState(3);
  const [aiProctoringEnabled, setAiProctoringEnabled] = useState(true);
  const [cameraMicProctoringEnabled, setCameraMicProctoringEnabled] = useState(false);
  const [entryBatchWindowSeconds, setEntryBatchWindowSeconds] = useState(8);
  const [isPrivate, setIsPrivate] = useState(false);
  const [assignedStudentIds, setAssignedStudentIds] = useState<string[]>([]);

  const [allStudents, setAllStudents] = useState<StudentAccount[]>([]);
  const [bankQuestions, setBankQuestions] = useState<BankQuestion[]>([]);
  const [showBankModal, setShowBankModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [isAddingNewBankSubject, setIsAddingNewBankSubject] = useState(false);
  const [selectedBankSubject, setSelectedBankSubject] = useState<string>('all');
  const [newQuestion, setNewQuestion] = useState<{
    questionText: string;
    questionType: QuestionType;
    options: string[];
    correctAnswer: string;
    points: number;
    subject: string;
  }>({
    questionText: '',
    questionType: 'multiple_choice',
    options: ['', '', '', ''],
    correctAnswer: '',
    points: 1,
    subject: 'عام',
  });

  useEffect(() => {
    if (teacherProfile) {
      initForm();
    }
  }, [teacherProfile, id]);

  async function initForm() {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      const [studentsList, bankList, settings] = await Promise.all([
        fetchStudentsForTeacher(teacherProfile.uid, isAdmin),
        fetchQuestionBank(teacherProfile.uid, isAdmin),
        fetchTeacherSettings(teacherProfile.uid),
      ]);
      setAllStudents(studentsList);
      setBankQuestions(bankList);

      if (id) {
        const [quiz, quizQuestions, assignments] = await Promise.all([
          fetchQuizById(id),
          fetchQuizQuestions(id),
          fetchQuizAssignments(id),
        ]);
        if (quiz) {
          setOwnerTeacherId(quiz.teacherId);
          setTitle(quiz.title);
          setSubject(quiz.subject || 'عام');
          setStartTime(toLocalISO(quiz.startTime));
          setEndTime(toLocalISO(quiz.endTime));
          if (quiz.durationMinutes > 0 && quiz.durationMinutes < 1) {
            setDurationUnit('seconds');
            setDuration(Math.max(15, Math.round(quiz.durationMinutes * 60)));
          } else {
            setDurationUnit('minutes');
            setDuration(quiz.durationMinutes);
          }
          setPreventScreenshot(quiz.preventScreenshot);
          setPreventCopyPaste(quiz.preventCopyPaste);
          setShowResultsImmediately(quiz.showResultsImmediately);
          setIsRandomized(quiz.isRandomized);
          setMaxAttempts(quiz.maxAttempts);
          setMaxWarnings(quiz.maxWarnings ?? 3);
          setAiProctoringEnabled(quiz.aiProctoringEnabled !== false);
          setCameraMicProctoringEnabled(Boolean(quiz.cameraMicProctoringEnabled));
          setEntryBatchWindowSeconds(quiz.entryBatchWindowSeconds ?? 8);
          setIsPrivate(quiz.isPrivate);
          setAssignedStudentIds(assignments);
          setQuestions(
            quizQuestions.map((q) => ({
              id: q.sourceBankId || q.id,
              teacherId: q.teacherId,
              questionText: q.questionText,
              questionType: q.questionType,
              options: q.options,
              correctAnswer: q.correctAnswer,
              points: q.points,
              subject: q.subject,
            }))
          );
        }
      } else {
        const now = new Date();
        const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        setStartTime(toLocalISO(now));
        setEndTime(toLocalISO(tomorrow));
        setDurationUnit('minutes');
        setDuration(30);
        setPreventScreenshot(settings.defaultPreventScreenshot);
        setPreventCopyPaste(settings.defaultPreventCopyPaste);
        setShowResultsImmediately(settings.defaultShowResults);
        setMaxWarnings(settings.defaultMaxWarnings ?? 3);
        setAiProctoringEnabled(settings.defaultAiProctoring !== false);
        setCameraMicProctoringEnabled(Boolean(settings.defaultCameraMicProctoring));
        setEntryBatchWindowSeconds(settings.defaultEntryBatchWindowSeconds ?? 8);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateQuestionPoints(questionId: string, newPoints: number) {
    const validatedPoints = Math.max(0.5, newPoints);
    setBankQuestions((prev) =>
      prev.map((q) => (q.id === questionId ? { ...q, points: validatedPoints } : q))
    );
    setQuestions((prev) =>
      prev.map((q) => (q.id === questionId ? { ...q, points: validatedPoints } : q))
    );
    if (bankQuestions.some((q) => q.id === questionId)) {
      try {
        await updateBankQuestion(questionId, { points: validatedPoints });
      } catch {
        // Non-fatal: the updated point value is still saved on the quiz itself
      }
    }
  }

  const bankSubjects = Array.from(new Set(bankQuestions.map((q) => q.subject || 'عام'))).sort();
  const filteredBankQuestions =
    selectedBankSubject === 'all'
      ? bankQuestions
      : bankQuestions.filter((q) => (q.subject || 'عام') === selectedBankSubject);

  async function handleQuickCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!teacherProfile) return;
    const created = await createBankQuestion({
      teacherId: teacherProfile.uid,
      questionText: newQuestion.questionText,
      questionType: newQuestion.questionType,
      options: newQuestion.options,
      correctAnswer: newQuestion.correctAnswer,
      points: newQuestion.points,
      subject: newQuestion.subject || 'عام',
    });
    setQuestions((prev) => [...prev, created]);
    setBankQuestions((prev) => [created, ...prev]);
    setShowCreateModal(false);
    setNewQuestion({
      questionText: '',
      questionType: 'multiple_choice',
      options: ['', '', '', ''],
      correctAnswer: '',
      points: 1,
      subject: 'عام',
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!teacherProfile) return;
    setFormError('');

    const parsedStart = new Date(startTime);
    const parsedEnd = new Date(endTime);
    if (isNaN(parsedStart.getTime()) || isNaN(parsedEnd.getTime())) {
      setFormError('يرجى تحديد تاريخ ووقت البداية والنهاية بشكل صحيح.');
      return;
    }
    if (parsedEnd.getTime() <= parsedStart.getTime()) {
      setFormError('وقت نهاية الاختبار يجب أن يكون بعد وقت البداية.');
      return;
    }

    const rawDuration = Number(duration);
    if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
      setFormError(
        durationUnit === 'seconds'
          ? 'يرجى إدخال مدة الاختبار بالثواني (من 15 إلى 3600 ثانية).'
          : 'يرجى إدخال مدة الاختبار بالدقائق (من 1 إلى 1440 دقيقة).'
      );
      return;
    }

    const durationMinutes =
      durationUnit === 'seconds'
        ? Math.round((rawDuration / 60) * 1000) / 1000
        : rawDuration;

    if (durationMinutes < 0.25 || durationMinutes > 1440) {
      setFormError('مدة الاختبار يجب أن تكون بين 15 ثانية و 1440 دقيقة (24 ساعة).');
      return;
    }

    if (id && !canEditQuizzes) {
      setFormError('لا تملك صلاحية تعديل الاختبارات حالياً. اطلب من الأدمن تفعيل صلاحية التعديل لحسابك.');
      return;
    }

    setSaving(true);
    try {
      await saveQuizWithDetails({
        quizId: id,
        teacherId: teacherProfile.uid,
        ownerTeacherId: id ? ownerTeacherId || undefined : teacherProfile.uid,
        title,
        subject,
        startTime: parsedStart.toISOString(),
        endTime: parsedEnd.toISOString(),
        durationMinutes,
        preventScreenshot,
        preventCopyPaste,
        showResultsImmediately,
        isPrivate,
        isRandomized,
        maxAttempts,
        maxWarnings,
        aiProctoringEnabled,
        cameraMicProctoringEnabled,
        entryBatchWindowSeconds,
        questions,
        assignedStudentIds,
      });
      navigate('/teacher/quizzes');
    } catch (err: unknown) {
      setFormError('حدث خطأ أثناء حفظ الاختبار: ' + ((err as Error)?.message || 'حاول مجدداً'));
    } finally {
      setSaving(false);
    }
  }

  function toggleQuestionSelection(q: BankQuestion) {
    if (questions.some((existing) => existing.id === q.id)) {
      setQuestions(questions.filter((existing) => existing.id !== q.id));
    } else {
      setQuestions([...questions, q]);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (id && !canEditQuizzes) {
    return (
      <div className="glass-panel rounded-3xl p-10 text-center space-y-4">
        <p className="text-lg font-extrabold text-slate-900 dark:text-white">
          تعديل الاختبار غير متاح لحسابك حالياً
        </p>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          يمكنك إنشاء اختبارات جديدة، ولكن تعديل الاختبارات بعد إنشائها يتطلب منحك صلاحية من الأدمن.
        </p>
        <button
          type="button"
          onClick={() => navigate('/teacher/quizzes')}
          className="px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm"
        >
          العودة لقائمة الاختبارات
        </button>
      </div>
    );
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-6 pb-24">
        <div className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6">
          <h2 className="text-xl font-extrabold border-b border-slate-200/70 dark:border-white/[0.10] pb-4 text-slate-900 dark:text-white">
            {id ? 'تعديل الاختبار' : 'إعدادات الاختبار الجديد'}
          </h2>

          {formError && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl text-sm font-semibold">
              {formError}
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <BookOpen className="w-4 h-4 text-sky-500" />
                عنوان الاختبار
              </label>
              <input
                required
                placeholder="مثلاً: اختبار الشهر - الوحدة الأولى"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="glass-input px-4 py-3 rounded-xl text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <BookOpen className="w-4 h-4 text-teal-500" />
                المادة الدراسية
              </label>
              <input
                list="quiz-subjects-list"
                required
                placeholder="مثال: رياضيات، علوم، فيزياء..."
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="glass-input px-4 py-3 rounded-xl text-sm"
              />
              <datalist id="quiz-subjects-list">
                {bankSubjects.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <Clock className="w-4 h-4 text-sky-500" />
                مدة الاختبار ({durationUnit === 'seconds' ? 'بالثواني — أقل حد 15 ثانية' : 'بالدقائق'})
              </label>
              <div className="grid grid-cols-[minmax(0,1fr)_116px] gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  placeholder={durationUnit === 'seconds' ? '30' : '30'}
                  aria-label="مدة الاختبار"
                  value={Number.isFinite(duration) ? String(duration) : ''}
                  onChange={(e) => {
                    const normalized = e.target.value
                      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
                      .replace(/[^0-9]/g, '');
                    if (!normalized) {
                      setDuration(NaN);
                      return;
                    }
                    const parsed = parseInt(normalized, 10);
                    setDuration(Number.isFinite(parsed) ? parsed : NaN);
                  }}
                  className="glass-input min-w-0 px-4 py-3 rounded-xl text-base text-center font-mono font-bold tabular-nums"
                />
                <select
                  value={durationUnit}
                  onChange={(e) => {
                    const nextUnit = e.target.value === 'seconds' ? 'seconds' : 'minutes';
                    if (nextUnit !== durationUnit) {
                      setDurationUnit(nextUnit);
                      if (nextUnit === 'seconds') {
                        setDuration(Math.max(15, Math.min(3600, Math.round((duration || 1) * 60))));
                      } else {
                        setDuration(Math.max(1, Math.round((duration || 60) / 60)));
                      }
                    }
                  }}
                  aria-label="وحدة مدة الاختبار"
                  className="glass-input w-full px-3 py-3 rounded-xl text-sm font-bold"
                >
                  <option value="minutes">دقائق</option>
                  <option value="seconds">ثواني</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <Calendar className="w-4 h-4 text-sky-500" />
                تاريخ ووقت البداية
              </label>
              <input
                type="datetime-local"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="glass-input px-4 py-3 rounded-xl text-sm font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <Clock className="w-4 h-4 text-red-500" />
                تاريخ ووقت النهاية
              </label>
              <input
                type="datetime-local"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="glass-input px-4 py-3 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200/70 dark:border-white/[0.10] space-y-4">
            <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
              <Shield className="w-4 h-4 text-amber-500" />
              إعدادات الحماية والخصوصية
            </h3>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">منع لقطات الشاشة</span>
                  <span className="text-[11px] text-slate-400">استبعاد عند مغادرة الاختبار</span>
                </div>
                <input
                  type="checkbox"
                  checked={preventScreenshot}
                  onChange={(e) => setPreventScreenshot(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">منع النسخ واللصق</span>
                  <span className="text-[11px] text-slate-400">تعطيل التحديد والنقر الأيمن</span>
                </div>
                <input
                  type="checkbox"
                  checked={preventCopyPaste}
                  onChange={(e) => setPreventCopyPaste(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">إظهار النتيجة فوراً</span>
                  <span className="text-[11px] text-slate-400">عرض الدرجة بعد التسليم</span>
                </div>
                <input
                  type="checkbox"
                  checked={showResultsImmediately}
                  onChange={(e) => setShowResultsImmediately(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">عشوائية الأسئلة</span>
                  <span className="text-[11px] text-slate-400">ترتيب مختلف لكل طالب</span>
                </div>
                <input
                  type="checkbox"
                  checked={isRandomized}
                  onChange={(e) => setIsRandomized(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <div className="glass-surface rounded-2xl p-4 space-y-1.5">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">عدد المحاولات</span>
                <select
                  value={maxAttempts}
                  onChange={(e) => setMaxAttempts(parseInt(e.target.value, 10))}
                  className="glass-input px-3 py-1.5 rounded-lg text-xs font-bold"
                >
                  <option value={1}>محاولة واحدة فقط</option>
                  <option value={2}>محاولتان</option>
                  <option value={3}>3 محاولات</option>
                  <option value={5}>5 محاولات</option>
                  <option value={0}>غير محدود</option>
                </select>
              </div>

              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">اختبار خاص</span>
                  <span className="text-[11px] text-slate-400">مخصص لطلاب محددين</span>
                </div>
                <input
                  type="checkbox"
                  checked={isPrivate}
                  onChange={(e) => setIsPrivate(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <div className="glass-surface rounded-2xl p-4 space-y-1.5">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                  التحذيرات قبل الاستبعاد
                </span>
                <select
                  value={maxWarnings}
                  onChange={(e) => setMaxWarnings(parseInt(e.target.value, 10) || 3)}
                  className="glass-input px-3 py-1.5 rounded-lg text-xs font-bold"
                >
                  <option value={1}>تحذير واحد</option>
                  <option value={2}>تحذيران</option>
                  <option value={3}>3 تحذيرات</option>
                  <option value={4}>4 تحذيرات</option>
                  <option value={5}>5 تحذيرات</option>
                </select>
              </div>

              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">مراقبة ذكية عادلة</span>
                  <span className="text-[11px] text-slate-400">تقدير المكالمات الواردة العارضة</span>
                </div>
                <input
                  type="checkbox"
                  checked={aiProctoringEnabled}
                  onChange={(e) => setAiProctoringEnabled(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">مراقبة الكاميرا والميكروفون</span>
                  <span className="text-[11px] text-slate-400">فحص ذكي دوري دون تخزين الفيديو</span>
                </div>
                <input
                  type="checkbox"
                  checked={cameraMicProctoringEnabled}
                  onChange={(e) => setCameraMicProctoringEnabled(e.target.checked)}
                  className="w-5 h-5 accent-sky-600 rounded"
                />
              </label>

              <div className="glass-surface rounded-2xl p-4 space-y-1.5">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                  الدخول المتدرج (ثانية)
                </span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={entryBatchWindowSeconds}
                  onChange={(e) =>
                    setEntryBatchWindowSeconds(Math.max(0, Math.min(60, parseInt(e.target.value, 10) || 0)))
                  }
                  className="glass-input px-3 py-1.5 rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            {isPrivate && (
              <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.10] space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    الطلاب المصرح لهم ({assignedStudentIds.length} طالب)
                  </span>
                  <button
                    type="button"
                    onClick={() => setAssignedStudentIds(allStudents.map((s) => s.id))}
                    className="text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    اختيار جميع الطلاب
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                  {allStudents.map((student) => (
                    <label
                      key={student.id}
                      className="glass-surface rounded-xl p-2.5 flex items-center gap-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={assignedStudentIds.includes(student.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setAssignedStudentIds([...assignedStudentIds, student.id]);
                          } else {
                            setAssignedStudentIds(assignedStudentIds.filter((sid) => sid !== student.id));
                          }
                        }}
                        className="w-4 h-4 accent-sky-600 rounded"
                      />
                      <span className="text-xs font-bold truncate text-slate-800 dark:text-slate-200">
                        {student.name}
                      </span>
                    </label>
                  ))}
                  {allStudents.length === 0 && (
                    <p className="col-span-full text-center text-xs text-slate-400 py-4">
                      لم يتم إضافة طلاب في تبويب الإدارة بعد.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Selected Questions */}
        <div className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              أسئلة الاختبار ({questions.length})
            </h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsAddingNewBankSubject(false);
                  setShowCreateModal(true);
                }}
                className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                إنشاء سؤال جديد
              </button>
              <button
                type="button"
                onClick={() => setShowBankModal(true)}
                className="px-4 py-2.5 rounded-xl glass-surface text-sky-600 dark:text-sky-400 text-xs font-bold flex items-center gap-1.5 hover:border-sky-500/40 transition-colors"
              >
                <BookOpen className="w-4 h-4" />
                اختيار من البنك
              </button>
            </div>
          </div>

          {questions.length === 0 ? (
            <div className="glass-surface rounded-2xl p-10 text-center text-xs text-slate-400">
              لم يتم اختيار أي أسئلة لهذا الاختبار بعد.
            </div>
          ) : (
            <div className="grid gap-3">
              {questions.map((q, idx) => (
                <div
                  key={`${q.id}-${idx}`}
                  className="glass-surface rounded-2xl p-4 flex justify-between items-center gap-4"
                >
                  <div>
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{q.questionText}</p>
                    <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                      {q.points} نقاط · {q.subject}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setQuestions(questions.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-red-500 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {formError && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl text-sm font-semibold">
            {formError}
          </div>
        )}

        <div className="flex items-center gap-3 justify-end">
          <button
            type="button"
            onClick={() => navigate('/teacher/quizzes')}
            className="px-6 py-3 rounded-xl glass-surface text-slate-600 dark:text-slate-300 font-bold text-sm"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-8 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm transition-colors disabled:opacity-50"
          >
            {saving ? 'جاري الحفظ...' : 'حفظ الاختبار'}
          </button>
        </div>
      </form>

      {showBankModal && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="glass-panel bg-white/95 dark:bg-slate-900/95 w-full max-w-4xl rounded-3xl overflow-hidden flex flex-col h-[85vh]">
            <div className="p-5 border-b border-slate-200/70 dark:border-white/[0.10] flex justify-between items-center">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">اختر من بنك الأسئلة</h3>
              <button
                type="button"
                onClick={() => setShowBankModal(false)}
                className="p-2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex flex-1 overflow-hidden">
              <aside className="w-44 border-l border-slate-200/70 dark:border-white/[0.10] p-3 space-y-1.5 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => setSelectedBankSubject('all')}
                  className={`w-full text-right px-3 py-2 rounded-xl text-xs font-bold ${
                    selectedBankSubject === 'all'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  الكل ({bankQuestions.length})
                </button>
                {bankSubjects.map((subject) => (
                  <button
                    type="button"
                    key={subject}
                    onClick={() => setSelectedBankSubject(subject)}
                    className={`w-full text-right px-3 py-2 rounded-xl text-xs font-bold ${
                      selectedBankSubject === subject
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {subject} ({bankQuestions.filter((q) => (q.subject || 'عام') === subject).length})
                  </button>
                ))}
              </aside>
              <div className="flex-1 p-5 overflow-y-auto space-y-3">
                {filteredBankQuestions.map((q) => {
                  const selected = questions.some((existing) => existing.id === q.id);
                  return (
                    <div
                      key={q.id}
                      onClick={() => toggleQuestionSelection(q)}
                      className={`p-4 rounded-2xl border cursor-pointer transition-colors ${
                        selected
                          ? 'border-sky-500 bg-sky-500/10'
                          : 'glass-surface hover:border-sky-500/30'
                      }`}
                    >
                      <div className="flex justify-between items-center gap-3">
                        <div className="space-y-1">
                          <p className="font-bold text-sm text-slate-900 dark:text-white">{q.questionText}</p>
                          <div className="flex items-center gap-3 text-xs text-slate-400" onClick={(e) => e.stopPropagation()}>
                            <span>الدرجة:</span>
                            <input
                              type="number"
                              step="0.5"
                              min="0.5"
                              value={q.points}
                              onChange={(e) =>
                                handleUpdateQuestionPoints(q.id, parseFloat(e.target.value) || 0.5)
                              }
                              className="glass-input w-16 px-2 py-1 rounded-lg text-xs font-mono tabular-nums"
                            />
                            <span>· {q.subject}</span>
                          </div>
                        </div>
                        {selected && <CheckCircle2 className="w-5 h-5 text-sky-500 shrink-0" />}
                      </div>
                    </div>
                  );
                })}
                {filteredBankQuestions.length === 0 && (
                  <p className="text-center py-16 text-xs text-slate-400">لا توجد أسئلة في هذا المجلد.</p>
                )}
              </div>
            </div>
            <div className="p-4 border-t border-slate-200/70 dark:border-white/[0.10] flex justify-end">
              <button
                type="button"
                onClick={() => setShowBankModal(false)}
                className="bg-sky-600 text-white px-8 py-2.5 rounded-xl font-bold text-sm"
              >
                تم الاختيار
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickCreate}
            className="glass-panel bg-white/95 dark:bg-slate-900/95 w-full max-w-xl rounded-3xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-slate-200/70 dark:border-white/[0.10] flex justify-between items-center">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">إنشاء سؤال جديد</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">المادة</label>
                  {!isAddingNewBankSubject ? (
                    <select
                      value={newQuestion.subject}
                      onChange={(e) => {
                        if (e.target.value === 'NEW_SUBJECT') {
                          setIsAddingNewBankSubject(true);
                          setNewQuestion({ ...newQuestion, subject: '' });
                        } else {
                          setNewQuestion({ ...newQuestion, subject: e.target.value });
                        }
                      }}
                      className="glass-input px-3 py-2.5 rounded-xl text-sm"
                    >
                      {bankSubjects.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                      {!bankSubjects.includes('عام') && <option value="عام">عام</option>}
                      <option value="NEW_SUBJECT">+ إضافة مادة جديدة...</option>
                    </select>
                  ) : (
                    <input
                      required
                      autoFocus
                      placeholder="اسم المادة الجديدة..."
                      value={newQuestion.subject}
                      onChange={(e) => setNewQuestion({ ...newQuestion, subject: e.target.value })}
                      className="glass-input px-3 py-2.5 rounded-xl text-sm"
                    />
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الدرجة</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    required
                    value={newQuestion.points}
                    onChange={(e) =>
                      setNewQuestion({
                        ...newQuestion,
                        points: Math.max(0.5, parseFloat(e.target.value) || 0.5),
                      })
                    }
                    className="glass-input px-3 py-2.5 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نص السؤال</label>
                <textarea
                  required
                  rows={3}
                  value={newQuestion.questionText}
                  onChange={(e) => setNewQuestion({ ...newQuestion, questionText: e.target.value })}
                  className="glass-input px-3 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نوع السؤال</label>
                <select
                  value={newQuestion.questionType}
                  onChange={(e) => {
                    const type = e.target.value as QuestionType;
                    if (type === 'true_false') {
                      setNewQuestion({
                        ...newQuestion,
                        questionType: type,
                        options: ['صح', 'خطأ'],
                        correctAnswer: 'صح',
                      });
                    } else {
                      setNewQuestion({
                        ...newQuestion,
                        questionType: type,
                        options: ['', '', '', ''],
                        correctAnswer: '',
                      });
                    }
                  }}
                  className="glass-input px-3 py-2.5 rounded-xl text-sm"
                >
                  <option value="multiple_choice">اختيار من متعدد</option>
                  <option value="true_false">صح أو خطأ</option>
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الخيارات</label>
                {newQuestion.options.map((opt, idx) => (
                  <input
                    key={idx}
                    required
                    placeholder={`الخيار ${idx + 1}`}
                    value={opt}
                    onChange={(e) => {
                      const opts = [...newQuestion.options];
                      opts[idx] = e.target.value;
                      setNewQuestion({ ...newQuestion, options: opts });
                    }}
                    className="glass-input px-3 py-2 rounded-xl text-sm"
                  />
                ))}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الإجابة الصحيحة</label>
                <select
                  required
                  value={newQuestion.correctAnswer}
                  onChange={(e) => setNewQuestion({ ...newQuestion, correctAnswer: e.target.value })}
                  className="glass-input px-3 py-2.5 rounded-xl text-sm"
                >
                  <option value="">اختر الإجابة الصحيحة</option>
                  {newQuestion.options.map((opt, idx) => (
                    <option key={idx} value={opt}>
                      {opt || `الخيار ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="p-4 border-t border-slate-200/70 dark:border-white/[0.10] flex justify-end gap-3">
              <button type="button" onClick={() => setShowCreateModal(false)} className="px-5 py-2 rounded-xl text-xs font-bold text-slate-500">
                إلغاء
              </button>
              <button type="submit" className="bg-teal-600 text-white px-6 py-2 rounded-xl text-xs font-bold">
                حفظ وإضافة
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

function QuestionBank() {
  const { teacherProfile } = useAuth();
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [editingQuestion, setEditingQuestion] = useState<Partial<BankQuestion> | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [isAddingNewSubject, setIsAddingNewSubject] = useState(false);
  const [showAiExtractor, setShowAiExtractor] = useState(false);

  useEffect(() => {
    if (teacherProfile) loadQuestions();
  }, [teacherProfile]);

  async function loadQuestions() {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      // Strict teacher isolation: each teacher manages their own question bank
      const data = await fetchQuestionBank(teacherProfile.uid, false);
      setQuestions(data);
    } finally {
      setLoading(false);
    }
  }

  const subjects = Array.from(new Set(questions.map((q) => q.subject || 'عام'))).sort();
  const filteredQuestions =
    selectedSubject === 'all'
      ? questions
      : questions.filter((q) => (q.subject || 'عام') === selectedSubject);

  async function handleDelete(id: string) {
    if (!confirm('هل أنت متأكد من حذف هذا السؤال من البنك؟')) return;
    await deleteBankQuestion(id);
    await loadQuestions();
  }

  async function handleExcelImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !teacherProfile) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const XLSX = await import('xlsx');
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);

        const formatted = rows
          .map((row) => {
            const typeRaw = String(row['النوع'] || row['Type'] || '');
            const isTF = typeRaw === 'صح وخطأ' || typeRaw === 'true_false';
            const optsRaw = row['الخيارات'] ? String(row['الخيارات']) : '';
            return {
              teacherId: teacherProfile.uid,
              questionText: String(row['السؤال'] || row['Question'] || ''),
              questionType: (isTF ? 'true_false' : 'multiple_choice') as QuestionType,
              options: optsRaw
                ? optsRaw.split(',').map((o) => o.trim())
                : isTF
                  ? ['صح', 'خطأ']
                  : ['', '', '', ''],
              correctAnswer: String(row['الإجابة'] || row['Answer'] || ''),
              points: Math.max(0.5, parseFloat(String(row['الدرجة'] || row['Points'] || '1')) || 1),
              subject: String(
                row['المادة'] || row['Subject'] || (selectedSubject !== 'all' ? selectedSubject : 'عام')
              ),
            };
          })
          .filter((q) => q.questionText.trim().length > 0);

        if (formatted.length === 0) {
          alert('لم يتم العثور على أسئلة صالحة في الملف.');
          return;
        }
        if (confirm(`تم العثور على ${formatted.length} سؤال. هل تريد استيرادها الآن؟`)) {
          await bulkImportBankQuestions(formatted);
          await loadQuestions();
        }
      } catch {
        alert('تعذر قراءة ملف Excel. تأكد من الأعمدة: السؤال، النوع، الخيارات، الإجابة، الدرجة، المادة.');
      }
    };
    reader.readAsBinaryString(file);
    e.target.value = '';
  }

  function openAddModal() {
    setIsAddingNewSubject(false);
    setEditingQuestion({
      questionText: '',
      questionType: 'multiple_choice',
      options: ['', '', '', ''],
      correctAnswer: '',
      points: 1,
      subject: selectedSubject !== 'all' ? selectedSubject : 'عام',
    });
    setIsModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editingQuestion || !teacherProfile) return;

    let correct = editingQuestion.correctAnswer || '';
    if (editingQuestion.questionType === 'matching') {
      const pairs = (editingQuestion.options as { pairs?: unknown[] })?.pairs || [];
      correct = JSON.stringify(pairs);
    } else if (editingQuestion.questionType === 'ordering') {
      correct = JSON.stringify(editingQuestion.options || []);
    }

    if (editingQuestion.id) {
      await updateBankQuestion(editingQuestion.id, {
        questionText: editingQuestion.questionText || '',
        questionType: editingQuestion.questionType || 'multiple_choice',
        options: editingQuestion.options || [],
        correctAnswer: correct,
        points: editingQuestion.points || 1,
        subject: editingQuestion.subject || 'عام',
      });
    } else {
      await createBankQuestion({
        teacherId: teacherProfile.uid,
        questionText: editingQuestion.questionText || '',
        questionType: editingQuestion.questionType || 'multiple_choice',
        options: editingQuestion.options || [],
        correctAnswer: correct,
        points: editingQuestion.points || 1,
        subject: editingQuestion.subject || 'عام',
      });
    }
    setIsModalOpen(false);
    await loadQuestions();
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">بنك الأسئلة</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">تنظيم الأسئلة في مجلدات حسب المادة</p>
        </div>
        <div className="flex flex-wrap gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setShowAiExtractor(true)}
            className="px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            تفريغ ملف بالذكاء الاصطناعي
          </button>
          <label className="px-4 py-3 rounded-xl glass-surface text-teal-600 dark:text-teal-400 text-xs font-bold flex items-center gap-2 cursor-pointer hover:border-teal-500/40 whitespace-nowrap">
            <FileSpreadsheet className="w-4 h-4" />
            استيراد Excel
            <input type="file" accept=".xlsx, .xls" className="hidden" onChange={handleExcelImport} />
          </label>
          <button
            type="button"
            onClick={openAddModal}
            className="flex-1 sm:flex-initial px-5 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            إضافة سؤال جديد
          </button>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        <aside className="lg:w-60 space-y-1.5">
          <button
            type="button"
            onClick={() => setSelectedSubject('all')}
            className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-xs font-bold transition-colors ${
              selectedSubject === 'all'
                ? 'bg-sky-600 text-white'
                : 'glass-surface text-slate-600 dark:text-slate-300'
            }`}
          >
            <span className="flex items-center gap-2">
              <BookOpen className="w-4 h-4" />
              كل الأسئلة
            </span>
            <span className="font-mono tabular-nums opacity-75">{questions.length}</span>
          </button>
          {subjects.map((subject) => (
            <button
              type="button"
              key={subject}
              onClick={() => setSelectedSubject(subject)}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-xs font-bold transition-colors ${
                selectedSubject === subject
                  ? 'bg-sky-600 text-white'
                  : 'glass-surface text-slate-600 dark:text-slate-300'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{subject}</span>
              </span>
              <span className="font-mono tabular-nums opacity-75">
                {questions.filter((q) => (q.subject || 'عام') === subject).length}
              </span>
            </button>
          ))}
        </aside>

        <div className="flex-1 space-y-3">
          {filteredQuestions.map((q) => (
            <div
              key={q.id}
              className="glass-panel rounded-2xl p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4"
            >
              <div className="space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">{q.questionText}</p>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{q.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span>الدرجة: {q.points}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {q.questionType === 'multiple_choice'
                      ? 'اختيار من متعدد'
                      : q.questionType === 'true_false'
                        ? 'صح أو خطأ'
                        : q.questionType === 'matching'
                          ? 'توصيل'
                          : 'ترتيب'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-center">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingNewSubject(false);
                    setEditingQuestion({ ...q });
                    setIsModalOpen(true);
                  }}
                  className="p-2.5 rounded-xl glass-surface text-slate-500 hover:text-sky-500"
                >
                  <Edit className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(q.id)}
                  className="p-2.5 rounded-xl glass-surface text-slate-500 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}

          {filteredQuestions.length === 0 && (
            <div className="glass-panel rounded-3xl p-12 text-center text-sm text-slate-400">
              لا توجد أسئلة في هذا المجلد حالياً.
            </div>
          )}
        </div>
      </div>

      {isModalOpen && editingQuestion && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="glass-panel bg-white/95 dark:bg-slate-900/95 w-full max-w-2xl rounded-3xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-slate-200/70 dark:border-white/[0.10] flex justify-between items-center">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {editingQuestion.id ? 'تعديل سؤال' : 'إضافة سؤال جديد'}
              </h3>
              <button type="button" onClick={() => setIsModalOpen(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">المادة</label>
                  {!isAddingNewSubject ? (
                    <select
                      value={editingQuestion.subject || 'عام'}
                      onChange={(e) => {
                        if (e.target.value === 'NEW_SUBJECT') {
                          setIsAddingNewSubject(true);
                          setEditingQuestion({ ...editingQuestion, subject: '' });
                        } else {
                          setEditingQuestion({ ...editingQuestion, subject: e.target.value });
                        }
                      }}
                      className="glass-input px-3 py-2.5 rounded-xl text-sm"
                    >
                      {subjects.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                      {!subjects.includes('عام') && <option value="عام">عام</option>}
                      <option value="NEW_SUBJECT">+ إضافة مجلد جديد...</option>
                    </select>
                  ) : (
                    <input
                      required
                      autoFocus
                      placeholder="اسم المجلد الجديد..."
                      value={editingQuestion.subject || ''}
                      onChange={(e) => setEditingQuestion({ ...editingQuestion, subject: e.target.value })}
                      className="glass-input px-3 py-2.5 rounded-xl text-sm"
                    />
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الدرجة</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    required
                    value={editingQuestion.points ?? 1}
                    onChange={(e) =>
                      setEditingQuestion({
                        ...editingQuestion,
                        points: Math.max(0.5, parseFloat(e.target.value) || 0.5),
                      })
                    }
                    className="glass-input px-3 py-2.5 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نص السؤال</label>
                <textarea
                  required
                  rows={3}
                  value={editingQuestion.questionText || ''}
                  onChange={(e) => setEditingQuestion({ ...editingQuestion, questionText: e.target.value })}
                  className="glass-input px-3 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نوع السؤال</label>
                <select
                  value={editingQuestion.questionType || 'multiple_choice'}
                  onChange={(e) => {
                    const type = e.target.value as QuestionType;
                    if (type === 'true_false') {
                      setEditingQuestion({
                        ...editingQuestion,
                        questionType: type,
                        options: ['صح', 'خطأ'],
                        correctAnswer: 'صح',
                      });
                    } else if (type === 'matching') {
                      setEditingQuestion({
                        ...editingQuestion,
                        questionType: type,
                        options: { pairs: [{ left: '', right: '' }] },
                      });
                    } else if (type === 'ordering') {
                      setEditingQuestion({
                        ...editingQuestion,
                        questionType: type,
                        options: ['', '', ''],
                      });
                    } else {
                      setEditingQuestion({
                        ...editingQuestion,
                        questionType: type,
                        options: ['', '', '', ''],
                        correctAnswer: '',
                      });
                    }
                  }}
                  className="glass-input px-3 py-2.5 rounded-xl text-sm"
                >
                  <option value="multiple_choice">اختيار من متعدد</option>
                  <option value="true_false">صح أو خطأ</option>
                  <option value="matching">سؤال توصيل</option>
                  <option value="ordering">سؤال ترتيب</option>
                </select>
              </div>

              {editingQuestion.questionType === 'multiple_choice' && (
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block">الخيارات</label>
                  {(Array.isArray(editingQuestion.options)
                    ? editingQuestion.options
                    : ['', '', '', '']
                  ).map((opt, idx) => (
                    <input
                      key={idx}
                      required
                      placeholder={`الخيار ${idx + 1}`}
                      value={opt}
                      onChange={(e) => {
                        const opts = Array.isArray(editingQuestion.options)
                          ? [...editingQuestion.options]
                          : ['', '', '', ''];
                        opts[idx] = e.target.value;
                        setEditingQuestion({ ...editingQuestion, options: opts });
                      }}
                      className="glass-input px-3 py-2 rounded-xl text-sm"
                    />
                  ))}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الإجابة الصحيحة</label>
                    <select
                      required
                      value={editingQuestion.correctAnswer || ''}
                      onChange={(e) => setEditingQuestion({ ...editingQuestion, correctAnswer: e.target.value })}
                      className="glass-input px-3 py-2.5 rounded-xl text-sm"
                    >
                      <option value="">اختر الإجابة الصحيحة</option>
                      {(Array.isArray(editingQuestion.options) ? editingQuestion.options : []).map((opt, idx) => (
                        <option key={idx} value={opt}>
                          {opt || `الخيار ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {editingQuestion.questionType === 'true_false' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الإجابة الصحيحة</label>
                  <select
                    required
                    value={editingQuestion.correctAnswer || 'صح'}
                    onChange={(e) => setEditingQuestion({ ...editingQuestion, correctAnswer: e.target.value })}
                    className="glass-input px-3 py-2.5 rounded-xl text-sm"
                  >
                    <option value="صح">صح</option>
                    <option value="خطأ">خطأ</option>
                  </select>
                </div>
              )}

              {editingQuestion.questionType === 'matching' && (
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block">أزواج التوصيل</label>
                  {((editingQuestion.options as { pairs?: { left: string; right: string }[] })?.pairs || [
                    { left: '', right: '' },
                  ]).map((pair, idx) => (
                    <div key={idx} className="flex gap-2 items-center">
                      <input
                        placeholder="العنصر"
                        value={pair.left}
                        onChange={(e) => {
                          const pairs = [
                            ...((editingQuestion.options as { pairs?: { left: string; right: string }[] })?.pairs ||
                              []),
                          ];
                          pairs[idx] = { ...pair, left: e.target.value };
                          setEditingQuestion({ ...editingQuestion, options: { pairs } });
                        }}
                        className="glass-input px-3 py-2 rounded-xl text-sm"
                      />
                      <span className="text-slate-400">←</span>
                      <input
                        placeholder="الإجابة المقابلة"
                        value={pair.right}
                        onChange={(e) => {
                          const pairs = [
                            ...((editingQuestion.options as { pairs?: { left: string; right: string }[] })?.pairs ||
                              []),
                          ];
                          pairs[idx] = { ...pair, right: e.target.value };
                          setEditingQuestion({ ...editingQuestion, options: { pairs } });
                        }}
                        className="glass-input px-3 py-2 rounded-xl text-sm"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const pairs = [
                        ...((editingQuestion.options as { pairs?: { left: string; right: string }[] })?.pairs ||
                          []),
                        { left: '', right: '' },
                      ];
                      setEditingQuestion({ ...editingQuestion, options: { pairs } });
                    }}
                    className="text-xs font-bold text-sky-500 hover:underline"
                  >
                    + إضافة زوج جديد
                  </button>
                </div>
              )}

              {editingQuestion.questionType === 'ordering' && (
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block">
                    العناصر مرتبة (الترتيب الصحيح)
                  </label>
                  {(Array.isArray(editingQuestion.options) ? editingQuestion.options : ['']).map((item, idx) => (
                    <div key={idx} className="flex gap-2 items-center">
                      <span className="w-6 h-6 rounded-lg bg-sky-600 text-white text-xs font-mono font-bold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <input
                        required
                        value={item}
                        onChange={(e) => {
                          const opts = Array.isArray(editingQuestion.options)
                            ? [...editingQuestion.options]
                            : [];
                          opts[idx] = e.target.value;
                          setEditingQuestion({ ...editingQuestion, options: opts });
                        }}
                        className="glass-input px-3 py-2 rounded-xl text-sm"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const opts = Array.isArray(editingQuestion.options)
                        ? [...editingQuestion.options, '']
                        : [''];
                      setEditingQuestion({ ...editingQuestion, options: opts });
                    }}
                    className="text-xs font-bold text-sky-500 hover:underline"
                  >
                    + إضافة عنصر
                  </button>
                </div>
              )}
            </div>
            <div className="p-4 border-t border-slate-200/70 dark:border-white/[0.10] flex justify-end gap-3">
              <button type="button" onClick={() => setIsModalOpen(false)} className="px-5 py-2 rounded-xl text-xs font-bold text-slate-500">
                إلغاء
              </button>
              <button type="submit" className="bg-sky-600 text-white px-6 py-2 rounded-xl text-xs font-bold">
                حفظ السؤال
              </button>
            </div>
          </form>
        </div>
      )}

      {showAiExtractor && teacherProfile && (
        <AiQuestionExtractor
          teacherId={teacherProfile.uid}
          defaultSubject={selectedSubject !== 'all' ? selectedSubject : 'عام'}
          onClose={() => setShowAiExtractor(false)}
          onImported={loadQuestions}
        />
      )}
    </div>
  );
}
