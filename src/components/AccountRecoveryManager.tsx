import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  deleteAccountRecoveryRequest,
  fetchAccountRecoveryRequests,
  fetchStudentsForTeacher,
  updateAccountRecoveryRequestStatus,
} from '../lib/firestoreService';
import { formatArabicDateTime } from '../lib/utils';
import { AccountRecoveryRequest, StudentAccount } from '../types';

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
  const reqCode = (req.studentCode || '').trim().toLowerCase();
  const reqContact = (req.contactInfo || '').trim().toLowerCase();

  const matches: StudentMatch[] = [];

  for (const student of students) {
    let score = 0;
    const reasons: string[] = [];

    const stName = normalizeArabicText(student.name || '');
    const stCode = (student.code || '').trim().toLowerCase();
    const stContact = (student.contactEmail || '').trim().toLowerCase();

    if (reqCode && stCode && reqCode === stCode) {
      score += 2;
      reasons.push('تطابق كود الطالب');
    }

    if (reqContact && stContact && reqContact.includes(stContact)) {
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

interface AccountRecoveryManagerProps {
  onPendingCountChange?: (count: number) => void;
}

export function AccountRecoveryManager({ onPendingCountChange }: AccountRecoveryManagerProps) {
  const { teacherProfile } = useAuth();
  const [requests, setRequests] = useState<AccountRecoveryRequest[]>([]);
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'closed'>('pending');
  const [error, setError] = useState('');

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
      onPendingCountChange?.(reqs.filter((r) => r.status === 'pending').length);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل طلبات استرجاع الحسابات حالياً.'
      );
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange, teacherProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  );

  const visibleRequests = useMemo(() => {
    if (filter === 'pending') return requests.filter((r) => r.status === 'pending');
    if (filter === 'closed') return requests.filter((r) => r.status !== 'pending');
    return requests;
  }, [filter, requests]);

  async function handleCopyCredentials(key: string, req: AccountRecoveryRequest, st: StudentAccount) {
    const message = [
      `مرحباً ${st.name}،`,
      `بخصوص طلب استرجاع حسابك رقم ${req.requestCode} على منصة إتقان:`,
      `• اسم المستخدم (Username): ${st.username}`,
      `• كود الطالب: ${st.code}`,
      `ملاحظة: كلمة المرور مشفّرة بالكامل ولا يمكن عرضها نصاً؛ لو لم تتذكرها أخبرني لتعيين كلمة مرور جديدة لك.`,
    ].join('\n');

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

  async function handleStatusChange(reqId: string, status: 'resolved' | 'rejected') {
    if (!teacherProfile) return;
    setBusyId(reqId);
    setError('');
    try {
      await updateAccountRecoveryRequestStatus(reqId, status, teacherProfile.uid);
      setRequests((prev) => {
        const next = prev.map((r) =>
          r.id === reqId
            ? {
                ...r,
                status,
                resolvedByUid: teacherProfile.uid,
                resolvedAt: new Date().toISOString(),
              }
            : r
        );
        onPendingCountChange?.(next.filter((r) => r.status === 'pending').length);
        return next;
      });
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
      setRequests((prev) => {
        const next = prev.filter((r) => r.id !== reqId);
        onPendingCountChange?.(next.filter((r) => r.status === 'pending').length);
        return next;
      });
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
              يتم إرسالها من المساعد الذكي في شاشة الدخول بعد خطوات التحقق من هوية الطالب. طابق البيانات قبل إرسال اسم المستخدم.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl glass-surface text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-sky-500/40 shrink-0"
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
                ? 'bg-sky-600 text-white'
                : 'glass-surface text-slate-600 dark:text-slate-300 hover:border-sky-500/40'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 px-4 py-3 rounded-2xl text-xs font-bold">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-14">
          <Loader2 className="w-7 h-7 animate-spin text-sky-500" />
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

            return (
              <div key={req.id} className="glass-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-500/25">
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
                            ? 'تمت المعالجة'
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

                  <div className="flex items-center gap-2 shrink-0">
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

                {/* Automatic Roster Match Results */}
                {matches.length > 0 ? (
                  <div className="space-y-2 pt-3 border-t border-slate-200/70 dark:border-white/[0.08]">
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
                              <span className="font-mono text-sky-600 dark:text-sky-300">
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
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleCopyCredentials(copyId, req, m.student)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold shrink-0"
                          >
                            {copiedKey === copyId ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>تم النسخ</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>نسخ بيانات الدخول لإرسالها</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                    لم يتم العثور على طالب مطابق تلقائياً في القائمة. تأكد من تهجئة الاسم أو الكود قبل الرد.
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
