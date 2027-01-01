import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { auth } from '../lib/firebase';
import { isRealStudentEmail as isRealLoginEmail } from '../lib/firebase-email';
import {
  deleteAccountRecoveryRequest,
  fetchAccountRecoveryRequests,
  fetchStudentsForTeacher,
  updateAccountRecoveryRequestStatus,
} from '../lib/firestoreService';
import { formatArabicDateTime } from '../lib/utils';
import { AccountRecoveryRequest, StudentAccount } from '../types';

function toAsciiDigits(raw: string): string {
  return String(raw || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function normalizeArabicText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/\s+/g, ' ');
}

interface StudentMatch {
  student: StudentAccount;
  score: number;
  reasons: string[];
}

function findMatchingStudents(
  req: AccountRecoveryRequest,
  students: StudentAccount[]
): StudentMatch[] {
  const reqName = normalizeArabicText(req.fullName || '');
  const reqCode = toAsciiDigits(req.studentCode || '').trim().toLowerCase();
  const reqContact = toAsciiDigits(req.contactInfo || '').trim().toLowerCase();

  const matches: StudentMatch[] = [];

  for (const student of students) {
    let score = 0;
    const reasons: string[] = [];

    const stName = normalizeArabicText(student.name || '');
    const stCode = (student.code || '').trim().toLowerCase();
    const stUsername = (student.username || '').trim().toLowerCase();
    const stContact = (student.contactEmail || '').trim().toLowerCase();
    const stEmail = (student.email || '').trim().toLowerCase();

    if (reqCode && stCode && reqCode === stCode) {
      score += 2;
      reasons.push('تطابق كود الطالب');
    }

    if (reqCode && stUsername && reqCode === stUsername) {
      score += 2;
      reasons.push('تطابق اسم المستخدم');
    }

    if (
      reqContact &&
      ((stContact && reqContact.includes(stContact)) ||
        (isRealLoginEmail(stEmail) && reqContact.includes(stEmail)))
    ) {
      score += 2;
      reasons.push('تطابق البريد المسجّل');
    }

    if (reqName && stName) {
      if (reqName === stName) {
        score += 2;
        reasons.push('تطابق الاسم الكامل');
      } else if (stName.includes(reqName) || reqName.includes(stName)) {
        score += 1;
        reasons.push('تطابق جزئي في الاسم');
      }
    }

    if (score >= 1) {
      matches.push({ student, score, reasons });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, 3);
}

function buildStudentReplyMessage(req: AccountRecoveryRequest, st: StudentAccount): string {
  const loginLine = isRealLoginEmail(st.email)
    ? `• بريد تسجيل الدخول: ${st.email} (ادخل بهذا البريد كاملاً وليس اسم المستخدم)`
    : `• اسم المستخدم (Username): ${st.username}`;
  return [
    `مرحباً ${st.name}،`,
    `بخصوص طلب استرجاع حسابك رقم ${req.requestCode} على منصة إتقان:`,
    loginLine,
    `• كود الطالب: ${st.code}`,
    `ملاحظة: كلمة المرور مشفّرة بالكامل ولا يمكن عرضها نصاً؛ لو لم تتذكرها تواصل معي لتعيين كلمة مرور جديدة لك.`,
  ].join('\n');
}

interface AccountRecoveryManagerProps {
  onPendingCountChange?: (count: number) => void;
}

export function AccountRecoveryManager({ onPendingCountChange }: AccountRecoveryManagerProps) {
  const { teacherProfile, isRootAdmin } = useAuth();
  const [requests, setRequests] = useState<AccountRecoveryRequest[]>([]);
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'closed'>('pending');
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [openComposerId, setOpenComposerId] = useState<string | null>(null);
  const [sendingResetFor, setSendingResetFor] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [error, setError] = useState('');

  const [hasLoaded, setHasLoaded] = useState(false);

  const loadData = useCallback(async () => {
    if (!teacherProfile) return;
    setLoading(true);
    setError('');
    try {
      const [reqs, roster] = await Promise.all([
        fetchAccountRecoveryRequests(),
        fetchStudentsForTeacher(teacherProfile.uid, true),
      ]);
      setRequests(reqs);
      setStudents(roster);
      setHasLoaded(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل طلبات استرجاع الحسابات حالياً.'
      );
    } finally {
      setLoading(false);
    }
  }, [teacherProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  );

  useEffect(() => {
    if (!hasLoaded) return;
    onPendingCountChange?.(pendingCount);
  }, [hasLoaded, pendingCount, onPendingCountChange]);

  const visibleRequests = useMemo(() => {
    if (filter === 'pending') return requests.filter((r) => r.status === 'pending');
    if (filter === 'closed') return requests.filter((r) => r.status !== 'pending');
    return requests;
  }, [filter, requests]);

  async function handleCopyCredentials(key: string, req: AccountRecoveryRequest, st: StudentAccount) {
    const message = buildStudentReplyMessage(req, st);
    try {
      await navigator.clipboard.writeText(message);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      // Ignore clipboard denial on restricted WebViews
    }
  }

  async function handleSendPasswordResetLink(req: AccountRecoveryRequest, st: StudentAccount) {
    if (!isRootAdmin || !isRealLoginEmail(st.email)) return;
    const key = `${req.id}_${st.id}`;
    setSendingResetFor(key);
    setError('');
    setSuccessMsg('');
    try {
      auth.languageCode = 'ar';
      await sendPasswordResetEmail(auth, st.email.trim().toLowerCase());
      const replyText = [
        `مرحباً ${st.name}،`,
        `بخصوص طلب استرجاع حسابك رقم ${req.requestCode} على منصة إتقان:`,
        `• بريد تسجيل الدخول: ${st.email}`,
        `• كود الطالب: ${st.code}`,
        `تم إرسال رابط مجاني لإعادة تعيين كلمة المرور إلى بريدك الإلكتروني (${st.email}). راجع صندوق الوارد أو الرسائل غير المرغوب فيها (Spam) لاختيار كلمة مرور جديدة، ثم سجّل الدخول باستخدام بريدك الإلكتروني كاملاً (${st.email}) وليس اسم المستخدم.`,
      ].join('\n');
      setDraftReplies((prev) => ({ ...prev, [req.id]: replyText }));
      setOpenComposerId(req.id);
      setSuccessMsg(
        `تم إرسال رابط تغيير كلمة المرور مجاناً إلى ${st.email} وتجهيز رسالة التأكيد لإرسالها داخل شات المساعد الذكي للطالب.`
      );
    } catch {
      setError('تعذر إرسال رابط إعادة تعيين كلمة المرور حالياً. تحقق من الإنترنت وحاول مجدداً.');
    } finally {
      setSendingResetFor(null);
    }
  }

  function handlePrefillComposer(req: AccountRecoveryRequest, st?: StudentAccount) {
    const text = st
      ? buildStudentReplyMessage(req, st)
      : req.adminReply ||
        `مرحباً ${req.fullName}،\nبخصوص طلب استرجاع حسابك رقم ${req.requestCode}، `;
    setDraftReplies((prev) => ({ ...prev, [req.id]: text }));
    setOpenComposerId(req.id);
    setSuccessMsg('');
    setError('');
  }

  async function handleSendInChatReply(
    reqId: string,
    status: 'resolved' | 'rejected',
    replyText: string
  ) {
    if (!teacherProfile) return;
    const cleanReply = replyText.trim().slice(0, 800);
    if (!cleanReply) {
      setError('يرجى كتابة نص الرد أولاً قبل الإرسال داخل شات الطالب.');
      return;
    }

    setBusyId(reqId);
    setError('');
    setSuccessMsg('');
    try {
      await updateAccountRecoveryRequestStatus(reqId, status, teacherProfile.uid, cleanReply);
      setRequests((prev) =>
        prev.map((r) =>
          r.id === reqId
            ? {
                ...r,
                status,
                adminReply: cleanReply,
                resolvedByUid: teacherProfile.uid,
                resolvedAt: new Date().toISOString(),
              }
            : r
        )
      );
      setOpenComposerId(null);
      setSuccessMsg('تم إرسال الرد داخل شات الطالب بنجاح، وسيظهر له مباشرة عند فتح المساعد أو الضغط على تحديث الرد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرد داخل الشات.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleStatusChange(reqId: string, status: 'resolved' | 'rejected') {
    if (!teacherProfile) return;
    setBusyId(reqId);
    setError('');
    try {
      await updateAccountRecoveryRequestStatus(reqId, status, teacherProfile.uid);
      setRequests((prev) =>
        prev.map((r) =>
          r.id === reqId
            ? {
                ...r,
                status,
                resolvedByUid: teacherProfile.uid,
                resolvedAt: new Date().toISOString(),
              }
            : r
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الطلب.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(reqId: string) {
    setBusyId(reqId);
    setError('');
    try {
      await deleteAccountRecoveryRequest(reqId);
      setRequests((prev) => prev.filter((r) => r.id !== reqId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف الطلب.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              طلبات استرجاع بيانات الدخول ({pendingCount} معلّق)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              طابق هوية الطالب ثم اضغط «إرسال داخل الشات» ليصل ردك مباشرة داخل شات المساعد الذكي عند الطالب في تبويب الطلاب.
              {isRootAdmin && ' وبصفتك الأدمن الكبير يمكنك إرسال رابط تغيير كلمة المرور المجاني لأي طالب مسجّل ببريد حقيقي.'}
            </p>
            {isRootAdmin && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                ملاحظة: الطريقة المجانية تدعم إرسال رابط إعادة التعيين عبر Firebase Auth للحسابات المسجّلة ببريد حقيقي، بينما تعيين كلمة مرور مباشرة لحسابات{' '}
                <span dir="ltr" className="font-mono">@student.itqan.app</span> يتطلب ترقية مشروع Firebase.
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl glass-surface text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-[#E85D3F]/40 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {[
          { id: 'pending' as const, label: `المعلّقة (${pendingCount})` },
          { id: 'closed' as const, label: `المُعالَجة (${requests.length - pendingCount})` },
          { id: 'all' as const, label: `الكل (${requests.length})` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              filter === item.id
                ? 'bg-[#E85D3F] text-white'
                : 'glass-surface text-slate-600 dark:text-slate-300 hover:border-[#E85D3F]/40'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {successMsg && (
        <div className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 px-4 py-3 rounded-2xl text-xs font-bold">
          {successMsg}
        </div>
      )}

      {error && (
        <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 px-4 py-3 rounded-2xl text-xs font-bold">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-14">
          <Loader2 className="w-7 h-7 animate-spin text-[#E85D3F]" />
        </div>
      ) : visibleRequests.length === 0 ? (
        <div className="glass-panel rounded-3xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          لا توجد طلبات استرجاع في هذا القسم حالياً.
        </div>
      ) : (
        <div className="grid gap-3">
          {visibleRequests.map((req) => {
            const matches = findMatchingStudents(req, students);
            const isBusy = busyId === req.id;
            const composerOpen = openComposerId === req.id;
            const currentDraft = draftReplies[req.id] ?? req.adminReply ?? '';

            return (
              <div key={req.id} className="glass-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-lg bg-[#E85D3F]/15 text-[#D44C2F] dark:text-[#FF8A6E] border border-[#E85D3F]/25">
                        {req.requestCode}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg ${
                          req.status === 'pending'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : req.status === 'resolved'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {req.status === 'pending'
                          ? 'قيد المراجعة'
                          : req.status === 'resolved'
                            ? 'تم الرد'
                            : 'مرفوض'}
                      </span>
                      {req.createdAt && (
                        <span className="text-[11px] text-slate-400">
                          {formatArabicDateTime(req.createdAt)}
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                      {req.fullName}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <span>
                        كود الطالب:{' '}
                        <strong className="font-mono">
                          {req.studentCode || 'غير مذكور (نسي الكود)'}
                        </strong>
                      </span>
                      {req.contactInfo && (
                        <span>
                          التأكيد والتواصل: <strong>{req.contactInfo}</strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePrefillComposer(req, matches[0]?.student)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-xs font-bold disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{req.adminReply ? 'تعديل الرد' : 'رد داخل الشات'}</span>
                    </button>
                    {req.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(req.id, 'resolved')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>تم</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(req.id, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-xs font-bold disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>رفض</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(req.id)}
                      title="حذف الطلب"
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Previously sent in-chat reply */}
                {req.adminReply && !composerOpen && (
                  <div className="rounded-xl p-3 bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border border-[#E85D3F]/25 text-xs text-slate-700 dark:text-slate-200 space-y-1">
                    <p className="font-extrabold text-[#141416] dark:text-[#B8F25A]">
                      الرد المرسَل داخل شات الطالب:
                    </p>
                    <p className="whitespace-pre-wrap leading-relaxed">{req.adminReply}</p>
                  </div>
                )}

                {/* In-Chat Reply Composer */}
                {composerOpen && (
                  <div className="rounded-2xl p-4 bg-[#E85D3F]/10 border border-[#E85D3F]/30 space-y-3">
                    <div className="space-y-1">
                      <label className="text-xs font-extrabold text-slate-900 dark:text-white block">
                        الرسالة التي ستظهر للطالب داخل شات المساعد مباشرة:
                      </label>
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                        تنبيه أمني: أرسل اسم المستخدم والكود أو تعليمات إعادة التعيين فقط — لا تكتب كلمات مرور قديمة أو ثابتة.
                      </p>
                    </div>
                    <textarea
                      rows={4}
                      maxLength={800}
                      value={currentDraft}
                      onChange={(e) =>
                        setDraftReplies((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="اكتب ردك للطالب هنا..."
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {currentDraft.length}/800
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setOpenComposerId(null)}
                          className="px-3.5 py-2 rounded-xl glass-surface text-xs font-bold text-slate-600 dark:text-slate-300"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !currentDraft.trim()}
                          onClick={() => void handleSendInChatReply(req.id, 'rejected', currentDraft)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-700 dark:text-rose-200 text-xs font-bold disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>رفض مع إرسال الرد</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !currentDraft.trim()}
                          onClick={() => void handleSendInChatReply(req.id, 'resolved', currentDraft)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-xs font-extrabold disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>إرسال داخل شات الطالب</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Automatic Roster Match Results */}
                {matches.length > 0 ? (
                  <div className="space-y-2 pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
                    {matches.map((m) => {
                      const strong = m.score >= 3;
                      const copyId = `${req.id}_${m.student.id}`;
                      return (
                        <div
                          key={m.student.id}
                          className={`rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border ${
                            strong
                              ? 'bg-emerald-500/10 border-emerald-500/25'
                              : 'bg-amber-500/10 border-amber-500/25'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                              {strong ? (
                                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                              ) : (
                                <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                              )}
                              <span className="text-slate-900 dark:text-white">
                                {m.student.name}
                              </span>
                              <span className="font-mono text-[#D44C2F] dark:text-[#FF8A6E]">
                                @{m.student.username}
                              </span>
                              <span className="font-mono text-slate-500 dark:text-slate-300">
                                ({m.student.code})
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              {strong ? 'مطابقة قوية: ' : 'مطابقة جزئية: '}
                              {m.reasons.join(' · ')}
                              {m.student.contactEmail ? ` · ${m.student.contactEmail}` : ''}
                            </p>
                            {isRootAdmin && !isRealLoginEmail(m.student.email) && (
                              <p className="text-[10.5px] text-amber-700 dark:text-amber-300 font-semibold leading-snug">
                                إيميل الدخول في Firebase هو{' '}
                                <span dir="ltr" className="font-mono">
                                  {m.student.email || `${m.student.username}@student.itqan.app`}
                                </span>{' '}
                                (داخلي) — البريد الظاهر للتواصل فقط، لذلك لا يعمل عليه رابط إعادة تعيين كلمة المرور المجاني.
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {isRootAdmin && isRealLoginEmail(m.student.email) && (
                              <button
                                type="button"
                                disabled={sendingResetFor === copyId}
                                onClick={() => void handleSendPasswordResetLink(req, m.student)}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50"
                              >
                                {sendingResetFor === copyId ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Mail className="w-3.5 h-3.5" />
                                )}
                                <span>إرسال رابط كلمة سر</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePrefillComposer(req, m.student)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-[11px] font-bold"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>إرسال داخل الشات</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyCredentials(copyId, req, m.student)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#E85D3F] hover:bg-[#E85D3F] text-white text-[11px] font-bold"
                            >
                              {copiedKey === copyId ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>تم النسخ</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>نسخ</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                    لم يتم العثور على طالب مطابق تلقائياً في القائمة. يمكنك استخدام «رد داخل الشات» لإرسال رد مخصص للطالب.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
