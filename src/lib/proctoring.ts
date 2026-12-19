export type ProctorEventType =
  | 'visibility_hidden'
  | 'window_blur'
  | 'app_background'
  | 'resize'
  | 'screenshot_shortcut'
  | 'devtools_shortcut';

export type ProctorAction = 'allow_call_grace' | 'warn' | 'disqualify';

export interface ProctorDecisionInput {
  eventType: ProctorEventType;
  warningsUsed: number;
  maxWarnings: number;
  durationAwayMs?: number;
  isNativeMobile?: boolean;
}

export interface ProctorDecision {
  action: ProctorAction;
  severity: 'low' | 'medium' | 'high';
  nextWarningsCount: number;
  message: string;
  reason: string;
}

/**
 * Deterministic policy fallback used alongside (or when offline from)
 * server-side AI proctoring evaluation. Guarantees fair handling of
 * accidental incoming phone calls / brief mobile interruptions and
 * strict enforcement once configured warnings are exhausted.
 */
export function evaluateProctorPolicy(input: ProctorDecisionInput): ProctorDecision {
  const maxWarnings = Math.max(1, Math.min(10, Math.round(input.maxWarnings || 3)));
  const currentWarnings = Math.max(0, Math.round(input.warningsUsed || 0));
  const durationMs = Math.max(0, input.durationAwayMs ?? 0);

  if (input.eventType === 'screenshot_shortcut' || input.eventType === 'devtools_shortcut') {
    const nextWarnings = currentWarnings + 1;
    const isFinal = nextWarnings >= maxWarnings;
    return {
      action: isFinal ? 'disqualify' : 'warn',
      severity: 'high',
      nextWarningsCount: nextWarnings,
      reason:
        input.eventType === 'screenshot_shortcut'
          ? 'محاولة أخذ لقطة شاشة أثناء الاختبار'
          : 'محاولة فتح أدوات المطور أثناء الاختبار',
      message: isFinal
        ? `تم استبعادك بعد استنفاد عدد التحذيرات المسموح (${maxWarnings}).`
        : `تحذير أمني (${nextWarnings}/${maxWarnings}): يُمنع تصوير الشاشة أو فتح أدوات المطور أثناء الاختبار.`,
    };
  }

  // Incoming phone calls or brief system interruptions on mobile apps/devices
  const looksLikeBriefCallOrSystemPopup =
    Boolean(input.isNativeMobile) &&
    (input.eventType === 'app_background' || input.eventType === 'window_blur') &&
    durationMs > 0 &&
    durationMs <= 12_000 &&
    currentWarnings === 0;

  if (looksLikeBriefCallOrSystemPopup) {
    return {
      action: 'allow_call_grace',
      severity: 'low',
      nextWarningsCount: currentWarnings,
      reason: 'انقطاع قصير محتمل (مكالمة واردة أو تنبيه نظام)',
      message:
        'لاحظنا انقطاعاً قصيراً عن شاشة الاختبار (قد يكون بسبب مكالمة واردة). سُمح لك بالعودة هذه المرة دون احتساب تحذير، يرجى البقاء داخل الاختبار.',
    };
  }

  const nextWarnings = currentWarnings + 1;
  const isFinal = nextWarnings >= maxWarnings;
  const reasonMap: Record<ProctorEventType, string> = {
    visibility_hidden: 'إخفاء نافذة الاختبار أو التبديل لتبويب آخر',
    window_blur: 'مغادرة نافذة الاختبار أو فقدان التركيز',
    app_background: 'نقل التطبيق إلى الخلفية أثناء الاختبار',
    resize: 'تغيير حجم الشاشة أو فتح نافذة عائمة',
    screenshot_shortcut: 'محاولة أخذ لقطة شاشة',
    devtools_shortcut: 'محاولة فتح أدوات المطور',
  };

  return {
    action: isFinal ? 'disqualify' : 'warn',
    severity: isFinal ? 'high' : 'medium',
    nextWarningsCount: nextWarnings,
    reason: reasonMap[input.eventType] || 'مخالفة قواعد الاختبار',
    message: isFinal
      ? `تم استبعادك من الاختبار بعد الوصول للحد الأقصى من التحذيرات (${maxWarnings}/${maxWarnings}).`
      : `تحذير (${nextWarnings}/${maxWarnings}): يرجى عدم مغادرة شاشة الاختبار. تكرار المخالفة سيؤدي للاستبعاد.`,
  };
}

/**
 * Computes a deterministic staggered admission delay in seconds based on student code
 * and configurable batch window to prevent thundering-herd spikes at exam start.
 */
export function computeStaggeredEntryDelay(studentCode: string, batchWindowSeconds = 8): number {
  const safeWindow = Math.max(0, Math.min(60, Math.round(batchWindowSeconds || 0)));
  if (safeWindow === 0) return 0;
  const clean = (studentCode || 'student').trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) | 0;
  }
  const minDelay = safeWindow <= 3 ? 1 : 2;
  const span = Math.max(1, safeWindow - minDelay + 1);
  return minDelay + (Math.abs(hash) % span);
}

/**
 * Compares installed Android versionCode/versionName against remote release metadata.
 */
export function isUpdateAvailable(
  installedVersionCode: number,
  latestVersionCode: number
): boolean {
  if (!Number.isFinite(latestVersionCode) || latestVersionCode <= 0) return false;
  if (!Number.isFinite(installedVersionCode) || installedVersionCode <= 0) return true;
  return Math.round(latestVersionCode) > Math.round(installedVersionCode);
}

/**
 * Formats a bounded warning history string stored inside the Submission document.
 */
export function appendWarningHistory(
  existing: string | undefined,
  entry: { reason: string; action: ProctorAction; atIso?: string }
): string {
  const stamp = (entry.atIso || new Date().toISOString()).slice(11, 19);
  const label = entry.action === 'allow_call_grace' ? 'عذر مكالمة' : entry.action === 'disqualify' ? 'استبعاد' : 'تحذير';
  const line = `[${stamp}] ${label}: ${entry.reason.trim().slice(0, 120)}`;
  const combined = existing ? `${existing}\n${line}` : line;
  return combined.length > 1950 ? combined.slice(combined.length - 1950) : combined;
}
