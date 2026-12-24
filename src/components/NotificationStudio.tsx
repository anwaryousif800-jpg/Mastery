import React, { useState } from 'react';
import {
  ANIMATION_OPTIONS,
  NotificationPreferences,
  TONE_OPTIONS,
  getAnimationClassName,
  loadNotificationPrefs,
  playNotificationFeedback,
  saveNotificationPrefs,
} from '../lib/notificationPreferences';
import { Bell, Volume2, Vibrate, Sparkles, Check, Play } from 'lucide-react';

interface NotificationStudioProps {
  compact?: boolean;
}

export function NotificationStudio({ compact = false }: NotificationStudioProps) {
  const [prefs, setPrefs] = useState<NotificationPreferences>(() => loadNotificationPrefs());
  const [previewKey, setPreviewKey] = useState(0);
  const [showPreviewBanner, setShowPreviewBanner] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  function updatePrefs(patch: Partial<NotificationPreferences>, triggerPreview = false) {
    const next: NotificationPreferences = { ...prefs, ...patch };
    setPrefs(next);
    saveNotificationPrefs(next);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1600);
    if (triggerPreview) {
      triggerTest(next);
    }
  }

  function triggerTest(targetPrefs: NotificationPreferences = prefs) {
    playNotificationFeedback(targetPrefs, false);
    setShowPreviewBanner(true);
    setPreviewKey((k) => k + 1);
  }

  const animClass = getAnimationClassName(prefs.animation);

  return (
    <div className={compact ? 'space-y-4' : 'glass-panel rounded-3xl p-6 sm:p-8 space-y-6'}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 dark:border-white/[0.10] pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-500 shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              استوديو تخصيص نغمات وحركات الإشعار
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              اختر النغمة، مستوى الصوت، الاهتزاز، وحركة البانر العلوي — تُحفظ تفضيلاتك تلقائياً على جهازك.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-teal-600 dark:text-teal-400">
              <Check className="w-3.5 h-3.5" />
              تم الحفظ
            </span>
          )}
          <button
            type="button"
            onClick={() => triggerTest()}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            معاينة الإشعار
          </button>
        </div>
      </div>

      {showPreviewBanner && (
        <div
          key={previewKey}
          className={`${animClass} rounded-2xl p-4 bg-gradient-to-l from-sky-600/15 via-indigo-500/10 to-teal-500/10 border border-sky-500/35 flex items-center justify-between gap-3`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                معاينة حية لإشعار منصة إتقان
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                هذا هو الشكل والحركة والنغمة التي ستظهر عند وصول إعلان جديد.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowPreviewBanner(false)}
            className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white shrink-0 px-2 py-1"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Tones */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <Volume2 className="w-4 h-4 text-sky-500" />
          <span>نغمة الإشعار</span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {TONE_OPTIONS.map((tone) => {
            const active = prefs.tone === tone.id;
            return (
              <button
                key={tone.id}
                type="button"
                onClick={() => updatePrefs({ tone: tone.id }, tone.id !== 'silent')}
                className={`text-right rounded-2xl p-3.5 border transition-colors ${
                  active
                    ? 'bg-sky-500/12 border-sky-500/50 text-slate-900 dark:text-white'
                    : 'glass-surface border-transparent text-slate-600 dark:text-slate-300 hover:border-sky-500/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{tone.label}</span>
                  {active && <Check className="w-3.5 h-3.5 text-sky-500 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                  {tone.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Volume */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-bold">
          <span className="text-slate-700 dark:text-slate-200">مستوى صوت النغمة</span>
          <span className="font-mono tabular-nums text-sky-600 dark:text-sky-400">{prefs.volume}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={prefs.volume}
          disabled={prefs.tone === 'silent'}
          onChange={(e) => updatePrefs({ volume: Number(e.target.value) }, false)}
          className="w-full accent-sky-600 disabled:opacity-40"
        />
      </div>

      {/* Animations */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <Sparkles className="w-4 h-4 text-teal-500" />
          <span>حركة دخول البانر العلوي</span>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {ANIMATION_OPTIONS.map((anim) => {
            const active = prefs.animation === anim.id;
            return (
              <button
                key={anim.id}
                type="button"
                onClick={() => updatePrefs({ animation: anim.id }, true)}
                className={`text-right rounded-2xl p-3.5 border transition-colors ${
                  active
                    ? 'bg-teal-500/12 border-teal-500/50 text-slate-900 dark:text-white'
                    : 'glass-surface border-transparent text-slate-600 dark:text-slate-300 hover:border-teal-500/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{anim.label}</span>
                  {active && <Check className="w-3.5 h-3.5 text-teal-500 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                  {anim.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Toggles & Duration */}
      <div className="grid sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
        <label className="glass-surface rounded-2xl p-3.5 flex items-center justify-between gap-3 cursor-pointer">
          <span className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <Vibrate className="w-4 h-4 text-indigo-500 shrink-0" />
            الاهتزاز عند الوصول
          </span>
          <input
            type="checkbox"
            checked={prefs.vibrate}
            onChange={(e) => updatePrefs({ vibrate: e.target.checked }, e.target.checked)}
            className="w-4 h-4 accent-sky-600 rounded"
          />
        </label>

        <label className="glass-surface rounded-2xl p-3.5 flex items-center justify-between gap-3 cursor-pointer">
          <span className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <Bell className="w-4 h-4 text-sky-500 shrink-0" />
            إظهار البانر العلوي
          </span>
          <input
            type="checkbox"
            checked={prefs.showTopBanner}
            onChange={(e) => updatePrefs({ showTopBanner: e.target.checked }, false)}
            className="w-4 h-4 accent-sky-600 rounded"
          />
        </label>

        <div className="glass-surface rounded-2xl p-3 flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
            مدة البانر
          </span>
          <select
            value={prefs.durationSec}
            onChange={(e) =>
              updatePrefs(
                { durationSec: Number(e.target.value) as 4 | 7 | 12 | 0 },
                false
              )
            }
            className="glass-input w-auto px-2.5 py-1.5 rounded-lg text-xs font-bold"
          >
            <option value={4}>4 ثوانٍ</option>
            <option value={7}>7 ثوانٍ</option>
            <option value={12}>12 ثانية</option>
            <option value={0}>ثابت حتى الإغلاق</option>
          </select>
        </div>
      </div>
    </div>
  );
}
