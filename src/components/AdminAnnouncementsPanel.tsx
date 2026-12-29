import React, { useEffect, useState } from 'react';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { APP_CHANNEL, AppChannel, getCollectionName } from '../lib/channel';
import { resolveApiUrl } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Announcement } from '../types';
import { formatArabicDateTime } from '../lib/utils';
import {
  Megaphone,
  Send,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Radio,
  Download,
} from 'lucide-react';

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function AdminAnnouncementsPanel() {
  const { teacherProfile, isRootAdmin } = useAuth();
  const [channel, setChannel] = useState<AppChannel>(APP_CHANNEL);
  const [target, setTarget] = useState<Announcement['target']>('all');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState<Announcement['priority']>('important');
  const [type, setType] = useState<Announcement['type']>('info');
  const [actionUrl, setActionUrl] = useState('');
  const [actionLabel, setActionLabel] = useState('');
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [fcmStatus, setFcmStatus] = useState<{ production: boolean; beta: boolean } | null>(null);

  useEffect(() => {
    if (!isRootAdmin) return;
    let cancelled = false;
    resolveApiUrl('/api/admin/broadcast-push')
      .then((url) => fetch(url, { method: 'GET', cache: 'no-store' }))
      .then(async (resp) => {
        if (!resp.ok) return null;
        const ct = resp.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return null;
        return (await resp.json()) as { production?: boolean; beta?: boolean };
      })
      .then((data) => {
        if (!cancelled && data) {
          setFcmStatus({
            production: Boolean(data.production),
            beta: Boolean(data.beta),
          });
        }
      })
      .catch(() => {
        if (!cancelled) setFcmStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isRootAdmin]);

  useEffect(() => {
    if (!isRootAdmin) return;
    setLoading(true);
    const col = getCollectionName('announcements', channel);
    const q = query(collection(db, col), where('channel', '==', channel), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: Announcement[] = snap.docs
          .map((d): Announcement => {
            const data = d.data() as Record<string, unknown>;
            const priority: Announcement['priority'] =
              data.priority === 'urgent' || data.priority === 'important'
                ? data.priority
                : 'normal';
            const type: Announcement['type'] =
              data.type === 'warning' || data.type === 'update' ? data.type : 'info';
            const ch: Announcement['channel'] = data.channel === 'beta' ? 'beta' : 'production';
            const tgt: Announcement['target'] =
              data.target === 'updates' ||
              data.target === 'teachers' ||
              data.target === 'students'
                ? data.target
                : 'all';
            return {
              id: d.id,
              title: String(data.title || ''),
              body: String(data.body || ''),
              priority,
              type,
              channel: ch,
              target: tgt,
              actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
              actionLabel: typeof data.actionLabel === 'string' ? data.actionLabel : undefined,
              senderName: String(data.senderName || 'الإدارة'),
              senderEmail: String(data.senderEmail || ''),
              createdByUid: String(data.createdByUid || ''),
              createdAt: toIso(data.createdAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setItems(list);
        setLoading(false);
      },
      () => {
        setLoading(false);
      }
    );
    return () => unsub();
  }, [channel, isRootAdmin]);

  if (!isRootAdmin || !teacherProfile) {
    return null;
  }

  const isChannelFcmReady = fcmStatus ? (channel === 'beta' ? fcmStatus.beta : fcmStatus.production) : null;

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    const cleanUrl = actionUrl.trim();
    const cleanLabel = actionLabel.trim();

    if (!cleanTitle || !cleanBody) {
      setError('يرجى إدخال عنوان الإعلان ونص الرسالة.');
      return;
    }
    if (cleanUrl && !/^https:\/\/[^\s]+$/i.test(cleanUrl)) {
      setError('الرابط الاختياري يجب أن يبدأ بـ https://');
      return;
    }

    setSending(true);
    try {
      const targetCol = getCollectionName('announcements', channel);
      const payload: Record<string, unknown> = {
        title: cleanTitle.slice(0, 160),
        body: cleanBody.slice(0, 1500),
        priority,
        type,
        channel,
        target,
        senderName: (teacherProfile.name || 'الإدارة').slice(0, 120),
        senderEmail: teacherProfile.email.toLowerCase(),
        createdByUid: teacherProfile.uid,
        createdAt: serverTimestamp(),
      };
      if (cleanUrl) {
        payload.actionUrl = cleanUrl.slice(0, 500);
        if (cleanLabel) payload.actionLabel = cleanLabel.slice(0, 80);
      }

      await addDoc(collection(db, targetCol), payload);

      let pushInfo: { pushed?: boolean; configured?: boolean; topic?: string; error?: string } | null =
        null;
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          const url = await resolveApiUrl('/api/admin/broadcast-push');
          const resp = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              channel,
              target,
              title: cleanTitle.slice(0, 160),
              body: cleanBody.slice(0, 1500),
              priority,
              type,
              actionUrl: cleanUrl || undefined,
            }),
          });
          const ct = resp.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            pushInfo = (await resp.json()) as {
              pushed?: boolean;
              configured?: boolean;
              topic?: string;
              error?: string;
            };
          }
        }
      } catch {
        pushInfo = null;
      }

      setTitle('');
      setBody('');
      setActionUrl('');
      setActionLabel('');

      const colLabel = channel === 'beta' ? 'beta_announcements' : 'announcements';
      if (pushInfo?.pushed) {
        setSuccess(
          `تم نشر الإعلان في ${colLabel} وإرساله فوراً عبر FCM إلى قناة (${pushInfo.topic}) — يصل حتى عند إغلاق التطبيق!`
        );
      } else if (pushInfo?.configured === false) {
        setSuccess(
          `تم نشر الإعلان لحظياً داخل التطبيق (${colLabel})، لكن مفتاح FIREBASE_SERVICE_ACCOUNT_JSON غير مضبوط في Vercel لإرسال دفع FCM للهواتف المقفولة.`
        );
      } else {
        setSuccess(
          `تم نشر الإعلان لحظياً داخل التطبيق (${colLabel}). ${pushInfo?.error || 'تأكد من ضبط FIREBASE_SERVICE_ACCOUNT_JSON على الخادم لوصول الدفع والموبايل مقفول.'}`
        );
      }
    } catch (err: unknown) {
      setError((err as Error)?.message || 'تعذر نشر الإعلان العام.');
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('هل تريد حذف هذا الإعلان من التطبيق نهائياً؟')) return;
    try {
      const targetCol = getCollectionName('announcements', channel);
      await deleteDoc(doc(db, targetCol, id));
    } catch (err: unknown) {
      setError((err as Error)?.message || 'تعذر حذف الإعلان.');
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handlePublish} className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] dark:border-white/[0.10] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center text-indigo-500 shrink-0">
              <Megaphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                لوحة البث العام والإعلانات الفورية (الإدارة فقط)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                تُنشر في{' '}
                <span dir="ltr" className="font-mono">
                  {channel === 'beta' ? 'beta_announcements' : 'announcements'}
                </span>{' '}
                ببث لحظي داخل التطبيق + دفع FCM فوري عبر{' '}
                <span dir="ltr" className="font-mono">
                  /api/admin/broadcast-push
                </span>
                .
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs font-bold">
            <Radio className="w-3.5 h-3.5" />
            {isChannelFcmReady === true ? (
              <span className="text-[#5B5B63] dark:text-[#B8F25A]">FCM جاهز على {channel}</span>
            ) : isChannelFcmReady === false ? (
              <span className="text-amber-600 dark:text-amber-400">
                FCM غير مفعّل ({channel})
              </span>
            ) : (
              <span className="text-slate-400">جاري فحص حالة FCM...</span>
            )}
          </div>
        </div>

        {isChannelFcmReady === false && (
          <div className="bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              لإيقاظ الهواتف المقفولة، أضف متغير{' '}
              <span dir="ltr" className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span>{' '}
              في Vercel (Production وPreview) وفي GitHub Secrets، واربط ملف{' '}
              <span dir="ltr" className="font-mono">google-services.json</span> عند بناء الـ APK. الإعلانات ستصل الآن فورياً لكل من يفتح التطبيق عبر البانر العلوي وصندوق الإشعارات.
            </span>
          </div>
        )}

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

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">القناة</label>
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as AppChannel)}
              className="glass-input px-3 py-2.5 rounded-xl text-xs font-bold"
            >
              <option value="production">النسخة العامة (production)</option>
              <option value="beta">نسخة البروفا (beta)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              FCM Topic / الجمهور
            </label>
            <select
              value={target}
              onChange={(e) => setTarget(e.target.value as Announcement['target'])}
              className="glass-input px-3 py-2.5 rounded-xl text-xs font-bold"
            >
              <option value="all">الجميع ({channel === 'beta' ? 'itqan_beta_all' : 'itqan_all'})</option>
              <option value="updates">
                التحديثات ({channel === 'beta' ? 'itqan_beta_updates' : 'itqan_updates'})
              </option>
              <option value="teachers">
                المعلمون ({channel === 'beta' ? 'itqan_beta_teachers' : 'itqan_teachers'})
              </option>
              <option value="students">
                الطلاب ({channel === 'beta' ? 'itqan_beta_students' : 'itqan_students'})
              </option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">النوع</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as Announcement['type'])}
              className="glass-input px-3 py-2.5 rounded-xl text-xs font-bold"
            >
              <option value="info">إعلان عام</option>
              <option value="warning">تنبيه مهم / تحذير</option>
              <option value="update">تحديث جديد للتطبيق</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الأهمية</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Announcement['priority'])}
              className="glass-input px-3 py-2.5 rounded-xl text-xs font-bold"
            >
              <option value="normal">عادي</option>
              <option value="important">مهم</option>
              <option value="urgent">عاجل</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">عنوان الإعلان</label>
          <input
            required
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="مثال: تحديث جديد أو تنبيه هام للاختبارات"
            className="glass-input px-4 py-3 rounded-xl text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نص الرسالة</label>
          <textarea
            required
            rows={4}
            maxLength={1500}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="اكتب الرسالة التي ستظهر في البانر العلوي وصندوق الإشعارات وتُرسل لهواتف المستخدمين..."
            className="glass-input px-4 py-3 rounded-xl text-sm"
          />
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              رابط اختياري (APK أو صفحة خارجية https://)
            </label>
            <input
              type="url"
              dir="ltr"
              maxLength={500}
              value={actionUrl}
              onChange={(e) => setActionUrl(e.target.value)}
              placeholder="https://mastery-steel.vercel.app/api/app-update/..."
              className="glass-input px-3 py-2.5 rounded-xl text-xs font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              نص زر الرابط (اختياري)
            </label>
            <input
              maxLength={80}
              value={actionLabel}
              onChange={(e) => setActionLabel(e.target.value)}
              placeholder="تحميل التحديث الآن"
              className="glass-input px-3 py-2.5 rounded-xl text-xs"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={sending}
          className="w-full sm:w-auto px-8 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          {sending ? 'جاري النشر والإرسال...' : 'نشر الإعلان وإرسال Push فوري'}
        </button>
      </form>

      <div className="glass-panel rounded-3xl p-6 space-y-4">
        <h3 className="text-base font-extrabold text-slate-900 dark:text-white border-b border-black/[0.06] dark:border-white/[0.10] pb-3">
          الإعلانات المنشورة في {channel === 'beta' ? 'beta_announcements' : 'announcements'} (
          {items.length})
        </h3>
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
            لا توجد إعلانات منشورة في هذه القناة بعد.
          </p>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item.id}
                className="glass-surface rounded-2xl p-4 flex items-start justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      {item.title}
                    </h4>
                    <span className="text-[11px] font-bold text-indigo-500">· {item.target}</span>
                    {item.priority === 'urgent' && (
                      <span className="text-[11px] font-bold text-red-500">· عاجل</span>
                    )}
                    {item.type === 'update' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#5B5B63] dark:text-[#B8F25A]">
                        <Download className="w-3 h-3" /> تحديث
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {item.body}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {formatArabicDateTime(item.createdAt)} · {item.senderEmail}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(item.id)}
                  title="حذف الإعلان"
                  className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
