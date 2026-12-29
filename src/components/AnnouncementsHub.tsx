import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { APP_CHANNEL, colName } from '../lib/channel';
import { openExternalDownload } from '../lib/capacitorBridge';
import {
  NotificationPreferences,
  getAnimationClassName,
  loadNotificationPrefs,
  loadReadAnnouncementIds,
  loadSeenBannerAnnouncementIds,
  playNotificationFeedback,
  saveReadAnnouncementIds,
  saveSeenBannerAnnouncementIds,
} from '../lib/notificationPreferences';
import { Announcement } from '../types';
import { formatArabicDateTime } from '../lib/utils';
import { NotificationStudio } from './NotificationStudio';
import {
  Bell,
  X,
  CheckCheck,
  Download,
  AlertTriangle,
  Info,
  Sparkles,
  ExternalLink,
  Sliders,
  Inbox,
} from 'lucide-react';

interface AnnouncementsContextValue {
  announcements: Announcement[];
  unreadIds: Set<string>;
  unreadCount: number;
  activeBanner: Announcement | null;
  prefs: NotificationPreferences;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  dismissBanner: () => void;
}

const AnnouncementsContext = createContext<AnnouncementsContextValue | null>(null);

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function AnnouncementsProvider({ children }: { children: React.ReactNode }) {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(() => loadReadAnnouncementIds());
  const [activeBanner, setActiveBanner] = useState<Announcement | null>(null);
  const [prefs, setPrefs] = useState<NotificationPreferences>(() => loadNotificationPrefs());
  const initializedRef = useRef(false);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onPrefsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<NotificationPreferences>).detail;
      if (detail) setPrefs(detail);
      else setPrefs(loadNotificationPrefs());
    };
    window.addEventListener('itqan:notif-prefs-changed', onPrefsChanged);
    return () => window.removeEventListener('itqan:notif-prefs-changed', onPrefsChanged);
  }, []);

  useEffect(() => {
    const q = query(
      collection(db, colName('announcements')),
      where('channel', '==', APP_CHANNEL),
      limit(40)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const items: Announcement[] = snap.docs
          .map((docSnap): Announcement => {
            const d = docSnap.data() as Record<string, unknown>;
            const priority: Announcement['priority'] =
              d.priority === 'urgent' || d.priority === 'important' ? d.priority : 'normal';
            const type: Announcement['type'] =
              d.type === 'warning' || d.type === 'update' ? d.type : 'info';
            const channel: Announcement['channel'] = d.channel === 'beta' ? 'beta' : 'production';
            const target: Announcement['target'] =
              d.target === 'updates' || d.target === 'teachers' || d.target === 'students'
                ? d.target
                : 'all';
            return {
              id: docSnap.id,
              title: String(d.title || ''),
              body: String(d.body || ''),
              priority,
              type,
              channel,
              target,
              actionUrl: typeof d.actionUrl === 'string' ? d.actionUrl : undefined,
              actionLabel: typeof d.actionLabel === 'string' ? d.actionLabel : undefined,
              senderName: String(d.senderName || 'الإدارة'),
              senderEmail: String(d.senderEmail || ''),
              createdByUid: String(d.createdByUid || ''),
              createdAt: toIso(d.createdAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        setAnnouncements(items);

        const seenBannerIds = loadSeenBannerAnnouncementIds();
        const currentRead = loadReadAnnouncementIds();
        const latestPrefs = loadNotificationPrefs();

        if (!initializedRef.current) {
          initializedRef.current = true;
          const newestUnread = items.find((item) => !currentRead.has(item.id) && !seenBannerIds.has(item.id));
          if (newestUnread && latestPrefs.showTopBanner) {
            setActiveBanner(newestUnread);
            seenBannerIds.add(newestUnread.id);
            saveSeenBannerAnnouncementIds(seenBannerIds);
          }
          items.forEach((item) => seenBannerIds.add(item.id));
          saveSeenBannerAnnouncementIds(seenBannerIds);
          return;
        }

        const newlyArrived = items.find((item) => !seenBannerIds.has(item.id));
        if (newlyArrived) {
          seenBannerIds.add(newlyArrived.id);
          saveSeenBannerAnnouncementIds(seenBannerIds);
          const isInExam = window.location.hash.includes('/exam/');
          if (!isInExam) {
            playNotificationFeedback(latestPrefs, newlyArrived.priority === 'urgent');
            if (latestPrefs.showTopBanner) {
              setActiveBanner(newlyArrived);
            }
          }
        }
      },
      () => {
        // Silently ignore transient listener errors on restricted networks
      }
    );

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (bannerTimerRef.current) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    if (activeBanner && prefs.durationSec > 0) {
      bannerTimerRef.current = window.setTimeout(() => {
        setActiveBanner(null);
      }, prefs.durationSec * 1000);
    }
    return () => {
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    };
  }, [activeBanner, prefs.durationSec]);

  const markAsRead = (id: string) => {
    setReadIds((prev) => {
      const next = new Set<string>(prev);
      next.add(id);
      saveReadAnnouncementIds(next);
      return next;
    });
    if (activeBanner?.id === id) setActiveBanner(null);
  };

  const markAllAsRead = () => {
    setReadIds((prev) => {
      const next = new Set<string>(prev);
      announcements.forEach((a) => next.add(a.id));
      saveReadAnnouncementIds(next);
      return next;
    });
    setActiveBanner(null);
  };

  const dismissBanner = () => {
    if (activeBanner) markAsRead(activeBanner.id);
    else setActiveBanner(null);
  };

  const unreadCount = useMemo(
    () => announcements.reduce((acc, item) => acc + (readIds.has(item.id) ? 0 : 1), 0),
    [announcements, readIds]
  );

  return (
    <AnnouncementsContext.Provider
      value={{
        announcements,
        unreadIds: readIds,
        unreadCount,
        activeBanner,
        prefs,
        markAsRead,
        markAllAsRead,
        dismissBanner,
      }}
    >
      {children}
    </AnnouncementsContext.Provider>
  );
}

export function useAnnouncements() {
  const ctx = useContext(AnnouncementsContext);
  if (!ctx) {
    throw new Error('useAnnouncements must be used within AnnouncementsProvider');
  }
  return ctx;
}

export function TopAnnouncementBanner() {
  const { activeBanner, prefs, dismissBanner, markAsRead } = useAnnouncements();
  if (!activeBanner || !prefs.showTopBanner) return null;

  const animClass = getAnimationClassName(prefs.animation);
  const isUrgent = activeBanner.priority === 'urgent' || activeBanner.type === 'warning';
  const isUpdate = activeBanner.type === 'update';

  const toneStyle = isUrgent
    ? 'bg-red-500/12 border-red-500/40 text-red-900 dark:text-red-100'
    : isUpdate
      ? 'bg-[#E85D3F]/12 dark:bg-[#B8F25A]/12 border-[#E85D3F]/40 text-[#0B0C0E] dark:text-[#F5F5F7]'
      : 'bg-[#E85D3F]/12 border-[#E85D3F]/40 text-slate-900 dark:text-white';

  const iconWrap = isUrgent
    ? 'bg-red-600 text-white'
    : isUpdate
      ? 'bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E]'
      : 'bg-[#E85D3F] text-white';

  const Icon = isUrgent ? AlertTriangle : isUpdate ? Sparkles : Info;

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3">
      <div
        key={activeBanner.id}
        role="status"
        className={`${animClass} ${toneStyle} rounded-2xl border backdrop-blur-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconWrap}`}>
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-extrabold">{activeBanner.title}</p>
              {activeBanner.priority === 'urgent' && (
                <span className="text-[10px] font-bold text-red-600 dark:text-red-300">· عاجل</span>
              )}
            </div>
            <p className="text-xs opacity-90 leading-relaxed whitespace-pre-wrap break-words">
              {activeBanner.body}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          {activeBanner.actionUrl && /^https:\/\//i.test(activeBanner.actionUrl) && (
            <button
              type="button"
              onClick={() => {
                openExternalDownload(activeBanner.actionUrl!).catch(() => {});
                markAsRead(activeBanner.id);
              }}
              className="px-3.5 py-2 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              {isUpdate ? <Download className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
              <span>{activeBanner.actionLabel || (isUpdate ? 'تحميل التحديث' : 'فتح الرابط')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="إغلاق الإشعار"
            className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function AnnouncementsInboxButton() {
  const { announcements, unreadIds, unreadCount, markAsRead, markAllAsRead } = useAnnouncements();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'inbox' | 'studio'>('inbox');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTab('inbox');
          setOpen(true);
        }}
        aria-label="صندوق الإشعارات والإعلانات"
        className="relative h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-full bg-white/80 dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.10] flex items-center justify-center text-[#141416] dark:text-slate-200 hover:border-[#E85D3F]/50 hover:text-[#E85D3F] transition-colors"
      >
        <Bell className="w-4 h-4 stroke-[2]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E85D3F] text-white text-[10px] font-extrabold font-mono tabular-nums flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950/55 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-6"
          onClick={() => setOpen(false)}
        >
          <div
            className="glass-panel rounded-3xl w-full max-w-2xl max-h-[86vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-black/[0.06] dark:border-white/[0.10] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab('inbox')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors ${
                    tab === 'inbox'
                      ? 'bg-[#E85D3F] text-white'
                      : 'glass-surface text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Inbox className="w-3.5 h-3.5" />
                  صندوق الإشعارات ({announcements.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('studio')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors ${
                    tab === 'studio'
                      ? 'bg-[#E85D3F] text-white'
                      : 'glass-surface text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                  النغمات والحركات
                </button>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="إغلاق"
                className="p-2 rounded-xl glass-surface text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
              {tab === 'studio' ? (
                <NotificationStudio compact />
              ) : announcements.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد إعلانات عامة حالياً.
                </div>
              ) : (
                <>
                  {unreadCount > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={markAllAsRead}
                        className="text-xs font-bold text-[#D44C2F] dark:text-[#FF7A5C] hover:underline flex items-center gap-1.5"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        تحديد الكل كمقروء
                      </button>
                    </div>
                  )}
                  {announcements.map((item) => {
                    const isRead = unreadIds.has(item.id);
                    const isUrgent = item.priority === 'urgent' || item.type === 'warning';
                    const isUpdate = item.type === 'update';
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl p-4 border space-y-2 transition-colors ${
                          isRead
                            ? 'glass-surface border-black/[0.05] dark:border-white/[0.06] opacity-80'
                            : isUrgent
                              ? 'bg-red-500/8 border-red-500/35'
                              : isUpdate
                                ? 'bg-[#E85D3F]/8 dark:bg-[#B8F25A]/8 border-[#E85D3F]/35'
                                : 'bg-[#E85D3F]/8 border-[#E85D3F]/35'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                                {item.title}
                              </h3>
                              {!isRead && (
                                <span className="text-[10px] font-bold text-[#D44C2F] dark:text-[#FF7A5C]">
                                  · جديد
                                </span>
                              )}
                              {item.priority === 'urgent' && (
                                <span className="text-[10px] font-bold text-red-500">· عاجل</span>
                              )}
                              {item.priority === 'important' && (
                                <span className="text-[10px] font-bold text-amber-500">· مهم</span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words">
                              {item.body}
                            </p>
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              {item.senderName} · {formatArabicDateTime(item.createdAt)}
                            </p>
                          </div>
                          {!isRead && (
                            <button
                              type="button"
                              onClick={() => markAsRead(item.id)}
                              className="text-[11px] font-bold text-[#D44C2F] dark:text-[#FF7A5C] hover:underline whitespace-nowrap shrink-0"
                            >
                              تمت القراءة
                            </button>
                          )}
                        </div>
                        {item.actionUrl && /^https:\/\//i.test(item.actionUrl) && (
                          <button
                            type="button"
                            onClick={() => {
                              openExternalDownload(item.actionUrl!).catch(() => {});
                              markAsRead(item.id);
                            }}
                            className="px-3.5 py-2 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            {isUpdate ? (
                              <Download className="w-3.5 h-3.5" />
                            ) : (
                              <ExternalLink className="w-3.5 h-3.5" />
                            )}
                            <span>{item.actionLabel || (isUpdate ? 'تحميل التحديث' : 'فتح الرابط')}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
