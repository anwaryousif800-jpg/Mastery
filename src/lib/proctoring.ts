export type ProctorEventType =
  | 'visibility_hidden'
  | 'window_blur'
  | 'app_background'
  | 'app_exit_return'
  | 'multi_tab'
  | 'active_call'
  | 'resize'
  | 'screenshot_shortcut'
  | 'devtools_shortcut';

export type ProctorAction = 'allow_call_grace' | 'warn' | 'disqualify';

export type ProctorClassification =
  | 'excuse_network'
  | 'excuse_battery'
  | 'excuse_call'
  | 'active_call'
  | 'intentional_exit'
  | 'multi_tab'
  | 'security_violation';

export type ProctorCallKind = 'voip' | 'cellular' | 'ringing' | 'mic_hijack' | '';

export interface ProctorDeviceSignals {
  isOnline?: boolean;
  wasOfflineDuringAway?: boolean;
  offlineBeforeExit?: boolean;
  connectionEffectiveType?: string;
  connectionRttMs?: number;
  batteryLevelBefore?: number | null;
  batteryLevelNow?: number | null;
  batteryChargingBefore?: boolean | null;
  batteryChargingNow?: boolean | null;
  audioInterrupted?: boolean;
  activeCallDetected?: boolean;
  callKind?: ProctorCallKind;
  multiTabDetected?: boolean;
  previousGraceCount?: number;
  exitCount?: number;
  studentNote?: string;
}

export interface ProctorDecisionInput {
  eventType: ProctorEventType;
  warningsUsed: number;
  maxWarnings: number;
  durationAwayMs?: number;
  isNativeMobile?: boolean;
  signals?: ProctorDeviceSignals;
}

export interface ProctorDecision {
  action: ProctorAction;
  severity: 'low' | 'medium' | 'high';
  classification: ProctorClassification;
  nextWarningsCount: number;
  message: string;
  reason: string;
}

const MAX_AUTO_GRACES_PER_EXAM = 2;

export function hasNetworkIssueSignal(signals?: ProctorDeviceSignals): boolean {
  if (!signals) return false;
  if (signals.wasOfflineDuringAway || signals.offlineBeforeExit) return true;
  if (signals.isOnline === false) return true;
  const eff = (signals.connectionEffectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g') return true;
  if (typeof signals.connectionRttMs === 'number' && signals.connectionRttMs >= 900) return true;
  return false;
}

export function hasBatteryIssueSignal(
  signals: ProctorDeviceSignals | undefined,
  durationMs: number
): boolean {
  if (!signals) return false;
  const beforeLvl = signals.batteryLevelBefore;
  const nowLvl = signals.batteryLevelNow;
  const wasLow =
    typeof beforeLvl === 'number' &&
    beforeLvl >= 0 &&
    beforeLvl <= 12 &&
    signals.batteryChargingBefore !== true;
  if (!wasLow) return false;
  const pluggedInAfter = signals.batteryChargingNow === true;
  const stillCriticallyLow = typeof nowLvl === 'number' && nowLvl <= 15;
  return pluggedInAfter || stillCriticallyLow || durationMs >= 30_000;
}

/**
 * Deterministic policy fallback used alongside (or when offline from)
 * server-side AI proctoring evaluation. Separates real technical issues
 * (network outage/weakness, dead battery, incoming phone calls) from
 * intentional app exits, tab switching, multi-tab sessions, and security violations.
 */
export function evaluateProctorPolicy(input: ProctorDecisionInput): ProctorDecision {
  const maxWarnings = Math.max(1, Math.min(10, Math.round(input.maxWarnings || 3)));
  const currentWarnings = Math.max(0, Math.round(input.warningsUsed || 0));
  const durationMs = Math.max(0, input.durationAwayMs ?? 0);
  const signals = input.signals;
  const graceCount = Math.max(0, Math.round(signals?.previousGraceCount ?? 0));

  // 1) Security shortcuts are never excused
  if (input.eventType === 'screenshot_shortcut' || input.eventType === 'devtools_shortcut') {
    const nextWarnings = currentWarnings + 1;
    const isFinal = nextWarnings >= maxWarnings;
    return {
      action: isFinal ? 'disqualify' : 'warn',
      severity: 'high',
      classification: 'security_violation',
      nextWarningsCount: nextWarnings,
      reason:
        input.eventType === 'screenshot_shortcut'
          ? 'محاولة أخذ لقطة شاشة أثناء الاختبار'
          : 'محاولة فتح أدوات المطور أثناء الاختبار',
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بعد استنفاد عدد التحذيرات المسموح (${maxWarnings}).`
        : `تحذير أمني (${nextWarnings}/${maxWarnings}): يُمنع تصوير الشاشة أو فتح أدوات المطور أثناء الاختبار.`,
    };
  }

  // 2) Opening the same exam in a second tab is a direct cheat violation
  if (input.eventType === 'multi_tab' || signals?.multiTabDetected) {
    const nextWarnings = currentWarnings + 1;
    const isFinal = nextWarnings >= maxWarnings;
    return {
      action: isFinal ? 'disqualify' : 'warn',
      severity: 'high',
      classification: 'multi_tab',
      nextWarningsCount: nextWarnings,
      reason: 'فتح تبويب ثانٍ لنفس الاختبار أثناء المحاولة',
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بسبب فتح أكثر من تبويب للاختبار (${maxWarnings}/${maxWarnings}).`
        : `تحذير (${nextWarnings}/${maxWarnings}): تم رصد فتح تبويب ثانٍ للاختبار. يُمنع فتح الاختبار في أكثر من نافذة.`,
    };
  }

  // 2.5) Active VoIP (WhatsApp/Messenger/Telegram) or ongoing phone call is NEVER excused
  const isConfirmedActiveCall =
    input.eventType === 'active_call' ||
    (Boolean(signals?.activeCallDetected) && signals?.callKind !== 'ringing');
  if (isConfirmedActiveCall) {
    const nextWarnings = currentWarnings + 1;
    const isFinal = nextWarnings >= maxWarnings;
    const kind = signals?.callKind || '';
    const callLabel =
      kind === 'voip'
        ? 'مكالمة تطبيق (مثل واتساب أو ماسنجر)'
        : kind === 'cellular'
          ? 'مكالمة هاتفية نشطة'
          : kind === 'mic_hijack'
            ? 'استخدام الميكروفون من مكالمة أو تطبيق آخر'
            : 'مكالمة صوتية أو مرئية نشطة';
    return {
      action: isFinal ? 'disqualify' : 'warn',
      severity: 'high',
      classification: 'active_call',
      nextWarningsCount: nextWarnings,
      reason: `رصد ${callLabel} أثناء الاختبار`,
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بسبب إجراء أو الاستمرار في ${callLabel} (${maxWarnings}/${maxWarnings}).`
        : `تحذير (${nextWarnings}/${maxWarnings}): تم رصد ${callLabel} أثناء الاختبار. يُرجى إنهاء المكالمة فوراً لتجنب الاستبعاد النهائي.`,
    };
  }

  // 3) Genuine low-battery shutdown / phone power loss
  if (hasBatteryIssueSignal(signals, durationMs) && graceCount < MAX_AUTO_GRACES_PER_EXAM) {
    return {
      action: 'allow_call_grace',
      severity: 'low',
      classification: 'excuse_battery',
      nextWarningsCount: currentWarnings,
      reason: 'انقطاع بسبب نفاد البطارية أو انخفاض شديد في الشحن',
      message:
        'رصد النظام انخفاضاً حرجاً في البطارية قبل الانقطاع. سُمح لك باستكمال الاختبار دون خصم تحذير، مع توثيق السبب للمعلم.',
    };
  }

  // 4) Genuine internet loss or severe instability
  if (hasNetworkIssueSignal(signals) && graceCount < MAX_AUTO_GRACES_PER_EXAM) {
    return {
      action: 'allow_call_grace',
      severity: 'low',
      classification: 'excuse_network',
      nextWarningsCount: currentWarnings,
      reason: 'انقطاع أو ضعف شديد في اتصال الإنترنت',
      message:
        'رصد النظام انقطاعاً أو ضعفاً شديداً في الإنترنت أثناء المحاولة. سُمح لك بالاستكمال دون خصم تحذير، مع إشعار المعلم بالتقرير.',
    };
  }

  // 5) Incoming phone call or brief OS interruption on mobile
  const realCallInterruption = Boolean(signals?.audioInterrupted) && durationMs <= 45_000;
  const looksLikeBriefCallOrSystemPopup =
    Boolean(input.isNativeMobile) &&
    (input.eventType === 'app_background' || input.eventType === 'window_blur') &&
    durationMs > 0 &&
    durationMs <= 12_000 &&
    currentWarnings === 0;

  if ((realCallInterruption || looksLikeBriefCallOrSystemPopup) && graceCount < MAX_AUTO_GRACES_PER_EXAM) {
    return {
      action: 'allow_call_grace',
      severity: 'low',
      classification: 'excuse_call',
      nextWarningsCount: currentWarnings,
      reason: realCallInterruption
        ? 'انقطاع بسبب مكالمة هاتفية واردة (توقف الصوت مؤقتاً)'
        : 'انقطاع قصير محتمل (مكالمة واردة أو تنبيه نظام)',
      message:
        'لاحظنا انقطاعاً قصيراً عن شاشة الاختبار (قد يكون بسبب مكالمة واردة أو إشعار هاتف). سُمح لك بالعودة هذه المرة دون احتساب تحذير، يرجى البقاء داخل الاختبار.',
    };
  }

  // 6) Intentional app exit, tab switch, or repeated exits after exhausting graces
  const nextWarnings = currentWarnings + 1;
  const isFinal = nextWarnings >= maxWarnings;
  const reasonMap: Record<ProctorEventType, string> = {
    visibility_hidden: 'التبديل إلى تبويب آخر أو إخفاء شاشة الاختبار',
    window_blur: 'مغادرة نافذة الاختبار أو فقدان التركيز',
    app_background: 'الخروج من التطبيق إلى تطبيق آخر أثناء الاختبار',
    app_exit_return: 'إغلاق التطبيق أو الخروج منه ثم العودة للاختبار',
    multi_tab: 'فتح تبويب ثانٍ لنفس الاختبار',
    active_call: 'رصد مكالمة نشطة (واتساب / ماسنجر / هاتف) أثناء الاختبار',
    resize: 'تغيير حجم الشاشة أو فتح نافذة عائمة',
    screenshot_shortcut: 'محاولة أخذ لقطة شاشة',
    devtools_shortcut: 'محاولة فتح أدوات المطور',
  };

  return {
    action: isFinal ? 'disqualify' : 'warn',
    severity: isFinal ? 'high' : 'medium',
    classification: 'intentional_exit',
    nextWarningsCount: nextWarnings,
    reason: reasonMap[input.eventType] || 'مغادرة شاشة الاختبار بدون عذر تقني',
    message: isFinal
      ? `تم إغلاق الاختبار واستبعادك بعد الوصول للحد الأقصى من التحذيرات (${maxWarnings}/${maxWarnings}).`
      : `تحذير (${nextWarnings}/${maxWarnings}): تم رصد خروج من شاشة الاختبار بدون عذر تقني (لا توجد مشكلة نت أو بطارية). تكرار الخروج سيغلق الاختبار نهائياً.`,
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
  entry: {
    reason: string;
    action: ProctorAction;
    classification?: ProctorClassification;
    atIso?: string;
  }
): string {
  const stamp = (entry.atIso || new Date().toISOString()).slice(11, 19);
  const labelMap: Record<ProctorClassification, string> = {
    excuse_network: 'عذر نت',
    excuse_battery: 'عذر بطارية',
    excuse_call: 'عذر مكالمة',
    active_call: 'مكالمة نشطة',
    intentional_exit: 'خروج متعمد',
    multi_tab: 'تبويب ثانٍ',
    security_violation: 'مخالفة أمنية',
  };
  const label =
    entry.action === 'disqualify'
      ? entry.classification
        ? `استبعاد (${labelMap[entry.classification]})`
        : 'استبعاد'
      : entry.classification
        ? labelMap[entry.classification]
        : entry.action === 'allow_call_grace'
          ? 'عذر مكالمة'
          : 'تحذير';
  const line = `[${stamp}] ${label}: ${entry.reason.trim().slice(0, 120)}`;
  const combined = existing ? `${existing}\n${line}` : line;
  return combined.length > 1950 ? combined.slice(combined.length - 1950) : combined;
}
