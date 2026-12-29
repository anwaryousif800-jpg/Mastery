import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  getChannelSessionItem,
  getChannelStorageItem,
  removeChannelSessionItem,
  removeChannelStorageItem,
  setChannelSessionItem,
  setChannelStorageItem,
  storageKey,
} from '../lib/channel';
import { auth } from '../lib/firebase';
import { resolveApiUrl } from '../lib/api';
import {
  checkStudentQuizAssignment,
  completeSubmission,
  createSubmission,
  disqualifySubmission,
  fetchQuizById,
  fetchQuizQuestions,
  fetchStudentSubmissionsForQuiz,
  recordSubmissionWarning,
} from '../lib/firestoreService';
import {
  getNativeCallState,
  isNativeMobileApp,
  restoreNativeScreenshotPolicy,
  setNativeExamCallMonitor,
  setNativeScreenshotBlocked,
  subscribeNativeAppBackground,
  subscribeNativeAppForeground,
} from '../lib/capacitorBridge';
import {
  appendWarningHistory,
  computeStaggeredEntryDelay,
  evaluateProctorPolicy,
  ProctorCallKind,
  ProctorClassification,
  ProctorDeviceSignals,
  ProctorEventType,
} from '../lib/proctoring';
import { MediaProctorResult, ProctorEvaluationResult, Quiz, QuizQuestion, StudentAnswer } from '../types';
import { seededShuffle } from '../lib/utils';
import {
  Timer,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  PhoneIncoming,
  Sparkles,
  Camera,
  Mic,
  WifiOff,
  BatteryWarning,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface ActiveWarningModal {
  action: 'allow_call_grace' | 'warn';
  classification?: ProctorClassification;
  message: string;
  reason: string;
  warningsUsed: number;
  maxWarnings: number;
}

interface PersistedExamGuard {
  subId: string;
  awayStartedAt: number | null;
  awayReason?: ProctorEventType;
  exitCount: number;
  graceCount: number;
  offlineBeforeExit: boolean;
  wasOfflineDuringAway: boolean;
  batteryLevelBefore: number | null;
  batteryChargingBefore: boolean | null;
  audioInterrupted: boolean;
  lastHeartbeatAt: number;
  answers: Record<string, string>;
  examEndsAt: number | null;
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

interface NavigatorWithDeviceHints extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
  connection?: {
    effectiveType?: string;
    rtt?: number;
  };
}

function isExamLockEnabled(q: Quiz | null | undefined): boolean {
  if (!q) return false;
  return Boolean(
    q.preventScreenshot || q.cameraMicProctoringEnabled || q.aiProctoringEnabled !== false
  );
}

async function retryWithBackoff<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      if (attempt > maxRetries) throw err;
      const delay = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
      await new Promise((res) => setTimeout(res, delay));
    }
  }
}

export function ExamRoom() {
  const { quizId } = useParams<{ quizId: string }>();
  const navigate = useNavigate();
  const { authReady, role, studentProfile } = useAuth();

  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [timeLeft, setTimeLeft] = useState(0);
  const [isDisqualified, setIsDisqualified] = useState(false);
  const [disqualificationReason, setDisqualificationReason] = useState('');
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isPreparing, setIsPreparing] = useState(false);
  const [queueTime, setQueueTime] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [warningsUsed, setWarningsUsed] = useState(0);
  const [warningModal, setWarningModal] = useState<ActiveWarningModal | null>(null);
  const [evaluatingViolation, setEvaluatingViolation] = useState(false);
  const [mediaConsentRequired, setMediaConsentRequired] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [mediaRequesting, setMediaRequesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [proctorStatus, setProctorStatus] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle');
  const [lastProctorCheckTime, setLastProctorCheckTime] = useState<string>('');
  const [proctorErrorText, setProctorErrorText] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const isDisqualifiedRef = useRef(false);
  const isSubmittedRef = useRef(false);
  const startTimeRef = useRef(0);
  const submissionIdRef = useRef<string | null>(null);
  const focusIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const warningsUsedRef = useRef(0);
  const warningHistoryRef = useRef('');
  const awayStartedAtRef = useRef<number | null>(null);
  const awayReasonRef = useRef<ProctorEventType>('app_exit_return');
  const lastEvaluatedAtRef = useRef(0);
  const lastMultiTabAtRef = useRef(0);
  const handlingEventRef = useRef(false);
  const quizRef = useRef<Quiz | null>(null);
  const answersRef = useRef<Record<string, string>>({});
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const snapshotIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamRecoveringRef = useRef(false);
  const lastStreamRecoverAtRef = useRef(0);
  const loudStreakMsRef = useRef(0);
  const peakMicLevelRef = useRef(0);
  const lastMediaCheckAtRef = useRef(0);
  const mediaCheckInFlightRef = useRef(false);
  const proctorConsecutiveErrorsRef = useRef(0);
  const proctorNextRetryAtRef = useRef(0);
  const micLevelRef = useRef(0);
  const examEndsAtRef = useRef<number | null>(null);
  const exitCountRef = useRef(0);
  const graceCountRef = useRef(0);
  const isOnlineRef = useRef<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const lastOfflineAtRef = useRef<number>(0);
  const offlineBeforeExitRef = useRef(false);
  const wasOfflineDuringAwayRef = useRef(false);
  const batteryLevelRef = useRef<number | null>(null);
  const batteryChargingRef = useRef<boolean | null>(null);
  const batteryLevelBeforeExitRef = useRef<number | null>(null);
  const batteryChargingBeforeExitRef = useRef<boolean | null>(null);
  const audioInterruptedRef = useRef(false);
  const activeCallDetectedRef = useRef(false);
  const activeCallKindRef = useRef<ProctorCallKind>('');
  const lastCallWarnAtRef = useRef(0);
  const callPollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micHijackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const questionSeedRef = useRef('');
  const tabIdRef = useRef(`tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
  const pendingExitEvalRef = useRef<{
    eventType: ProctorEventType;
    durationAwayMs: number;
    signals: ProctorDeviceSignals;
  } | null>(null);

  const guardStorageKey = quizId ? `exam_guard_${quizId}` : '';
  const tabPingStorageKey = quizId ? `exam_tab_ping_${quizId}` : '';

  function readPersistedGuard(): PersistedExamGuard | null {
    if (!guardStorageKey) return null;
    try {
      const raw = getChannelStorageItem(guardStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PersistedExamGuard>;
      if (!parsed || typeof parsed.subId !== 'string') return null;
      return {
        subId: parsed.subId,
        awayStartedAt: typeof parsed.awayStartedAt === 'number' ? parsed.awayStartedAt : null,
        awayReason: parsed.awayReason,
        exitCount: typeof parsed.exitCount === 'number' ? parsed.exitCount : 0,
        graceCount: typeof parsed.graceCount === 'number' ? parsed.graceCount : 0,
        offlineBeforeExit: Boolean(parsed.offlineBeforeExit),
        wasOfflineDuringAway: Boolean(parsed.wasOfflineDuringAway),
        batteryLevelBefore:
          typeof parsed.batteryLevelBefore === 'number' ? parsed.batteryLevelBefore : null,
        batteryChargingBefore:
          typeof parsed.batteryChargingBefore === 'boolean' ? parsed.batteryChargingBefore : null,
        audioInterrupted: Boolean(parsed.audioInterrupted),
        lastHeartbeatAt:
          typeof parsed.lastHeartbeatAt === 'number' ? parsed.lastHeartbeatAt : Date.now(),
        answers:
          parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
        examEndsAt: typeof parsed.examEndsAt === 'number' ? parsed.examEndsAt : null,
      };
    } catch {
      return null;
    }
  }

  function persistGuardState(overrides: Partial<PersistedExamGuard> = {}) {
    const subId = overrides.subId ?? submissionIdRef.current;
    if (!guardStorageKey || !subId || isSubmittedRef.current || isDisqualifiedRef.current) return;
    const payload: PersistedExamGuard = {
      subId,
      awayStartedAt:
        overrides.awayStartedAt !== undefined ? overrides.awayStartedAt : awayStartedAtRef.current,
      awayReason: overrides.awayReason ?? awayReasonRef.current,
      exitCount: overrides.exitCount ?? exitCountRef.current,
      graceCount: overrides.graceCount ?? graceCountRef.current,
      offlineBeforeExit: overrides.offlineBeforeExit ?? offlineBeforeExitRef.current,
      wasOfflineDuringAway: overrides.wasOfflineDuringAway ?? wasOfflineDuringAwayRef.current,
      batteryLevelBefore:
        overrides.batteryLevelBefore !== undefined
          ? overrides.batteryLevelBefore
          : batteryLevelBeforeExitRef.current ?? batteryLevelRef.current,
      batteryChargingBefore:
        overrides.batteryChargingBefore !== undefined
          ? overrides.batteryChargingBefore
          : batteryChargingBeforeExitRef.current ?? batteryChargingRef.current,
      audioInterrupted: overrides.audioInterrupted ?? audioInterruptedRef.current,
      lastHeartbeatAt: Date.now(),
      answers: overrides.answers ?? answersRef.current,
      examEndsAt: overrides.examEndsAt ?? examEndsAtRef.current,
    };
    try {
      setChannelStorageItem(guardStorageKey, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearPersistedGuard() {
    if (guardStorageKey) removeChannelStorageItem(guardStorageKey);
  }

  function collectDeviceSignals(extra: Partial<ProctorDeviceSignals> = {}): ProctorDeviceSignals {
    const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithDeviceHints) : undefined;
    const conn = nav?.connection;
    const wentOfflineRecently =
      lastOfflineAtRef.current > 0 && Date.now() - lastOfflineAtRef.current <= 20_000;
    return {
      isOnline: isOnlineRef.current,
      wasOfflineDuringAway: wasOfflineDuringAwayRef.current || wentOfflineRecently,
      offlineBeforeExit: offlineBeforeExitRef.current || wentOfflineRecently,
      connectionEffectiveType: conn?.effectiveType,
      connectionRttMs: typeof conn?.rtt === 'number' ? conn.rtt : undefined,
      batteryLevelBefore: batteryLevelBeforeExitRef.current ?? batteryLevelRef.current,
      batteryLevelNow: batteryLevelRef.current,
      batteryChargingBefore: batteryChargingBeforeExitRef.current ?? batteryChargingRef.current,
      batteryChargingNow: batteryChargingRef.current,
      audioInterrupted: audioInterruptedRef.current,
      activeCallDetected: activeCallDetectedRef.current,
      callKind: activeCallKindRef.current,
      previousGraceCount: graceCountRef.current,
      exitCount: exitCountRef.current,
      ...extra,
    };
  }

  useEffect(() => {
    isDisqualifiedRef.current = isDisqualified;
    isSubmittedRef.current = isSubmitted;
  }, [isDisqualified, isSubmitted]);

  useEffect(() => {
    quizRef.current = quiz;
  }, [quiz]);

  useEffect(() => {
    answersRef.current = answers;
    if (submissionIdRef.current && !isSubmittedRef.current && !isDisqualifiedRef.current) {
      persistGuardState({ answers });
    }
  }, [answers]);

  // Monitor genuine network state + reset proctor backoff on reconnect
  useEffect(() => {
    const handleOnline = () => {
      isOnlineRef.current = true;
      setIsOnline(true);
      proctorConsecutiveErrorsRef.current = 0;
      proctorNextRetryAtRef.current = 0;
      if (quizRef.current?.cameraMicProctoringEnabled && mediaStreamRef.current) {
        void runMediaProctorCheck(false, undefined, true);
      }
    };
    const handleOffline = () => {
      isOnlineRef.current = false;
      setIsOnline(false);
      lastOfflineAtRef.current = Date.now();
      if (awayStartedAtRef.current) {
        wasOfflineDuringAwayRef.current = true;
      } else {
        offlineBeforeExitRef.current = true;
      }
      persistGuardState({
        offlineBeforeExit: offlineBeforeExitRef.current,
        wasOfflineDuringAway: wasOfflineDuringAwayRef.current,
      });
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Monitor genuine Battery API when supported (Android WebView / Chrome)
  useEffect(() => {
    const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithDeviceHints) : undefined;
    if (!nav?.getBattery) return;
    let mounted = true;
    let batteryObj: BatteryManagerLike | null = null;
    const syncBattery = () => {
      if (!mounted || !batteryObj) return;
      batteryLevelRef.current = Math.round(batteryObj.level * 100);
      batteryChargingRef.current = Boolean(batteryObj.charging);
    };
    nav
      .getBattery()
      .then((b) => {
        if (!mounted) return;
        batteryObj = b;
        syncBattery();
        b.addEventListener('levelchange', syncBattery);
        b.addEventListener('chargingchange', syncBattery);
      })
      .catch(() => {});
    return () => {
      mounted = false;
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', syncBattery);
        batteryObj.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (role !== 'student' || !studentProfile || !quizId) {
      navigate('/student', { replace: true });
      return;
    }

    initExam();

    return () => {
      cleanupAntiCheating();
      stopMediaProctoring();
    };
  }, [authReady, role, studentProfile, quizId]);

  async function initExam() {
    if (!studentProfile || !quizId) return;
    setLoading(true);
    setError(null);
    try {
      const quizData = await retryWithBackoff(() => fetchQuizById(quizId), 2);
      if (!quizData) throw new Error('الاختبار غير موجود.');

      const nowMs = Date.now();
      const startMs = new Date(quizData.startTime).getTime();
      const endMs = new Date(quizData.endTime).getTime();
      if (!isNaN(startMs) && nowMs < startMs) {
        throw new Error('لم يبدأ وقت هذا الاختبار بعد.');
      }
      if (!isNaN(endMs) && nowMs > endMs) {
        throw new Error('انتهى الوقت المحدد لدخول هذا الاختبار.');
      }

      if (quizData.isPrivate) {
        const assigned = await checkStudentQuizAssignment(quizId, studentProfile.uid);
        if (!assigned) {
          throw new Error('عذراً، هذا الاختبار خاص ولم يتم إضافتك إليه.');
        }
      }

      const submissions = await retryWithBackoff(
        () => fetchStudentSubmissionsForQuiz(studentProfile.uid, quizId),
        2
      );
      const latestSub = submissions[0];
      const maxAllowed = quizData.maxAttempts ?? 1;
      const completedCount = submissions.filter((s) => s.status === 'completed').length;
      const activeExtraGrants = submissions.filter((s) => s.extraChanceGranted).length;

      if (latestSub) {
        // Only block if latest attempt itself is disqualified (if teacher granted extra chance / reset, allow entry!)
        if (latestSub.status === 'disqualified') {
          clearPersistedGuard();
          removeChannelSessionItem(`active_sub_${quizId}`);
          setIsDisqualified(true);
          isDisqualifiedRef.current = true;
          setDisqualificationReason(
            latestSub.disqualificationReason || 'تم استبعادك مسبقاً من هذا الامتحان'
          );
          setLoading(false);
          return;
        }

        if (latestSub.status === 'in_progress') {
          const activeSubId = getChannelSessionItem(`active_sub_${quizId}`);
          const savedGuard = readPersistedGuard();
          const hasMatchingGuard = savedGuard?.subId === latestSub.id;
          if (activeSubId === latestSub.id || hasMatchingGuard) {
            setSubmissionId(latestSub.id);
            submissionIdRef.current = latestSub.id;
            setChannelSessionItem(`active_sub_${quizId}`, latestSub.id);
            const prevWarnings = latestSub.warningsCount || 0;
            warningsUsedRef.current = prevWarnings;
            setWarningsUsed(prevWarnings);
            warningHistoryRef.current = latestSub.warningHistory || '';

            if (savedGuard) {
              exitCountRef.current = savedGuard.exitCount;
              graceCountRef.current = savedGuard.graceCount;
              if (savedGuard.answers && Object.keys(savedGuard.answers).length > 0) {
                setAnswers(savedGuard.answers);
                answersRef.current = savedGuard.answers;
              }
              if (savedGuard.examEndsAt && savedGuard.examEndsAt > Date.now()) {
                examEndsAtRef.current = savedGuard.examEndsAt;
              }
              // Student exited/reloaded/killed app (or battery died) and came back: evaluate strictly!
              if (isExamLockEnabled(quizData)) {
                const awayOrigin = savedGuard.awayStartedAt || savedGuard.lastHeartbeatAt;
                const durationAwayMs = Math.max(0, Date.now() - awayOrigin);
                if (savedGuard.awayStartedAt || durationAwayMs >= 4_000 || !activeSubId) {
                  exitCountRef.current += 1;
                  batteryLevelBeforeExitRef.current = savedGuard.batteryLevelBefore;
                  batteryChargingBeforeExitRef.current = savedGuard.batteryChargingBefore;
                  offlineBeforeExitRef.current = savedGuard.offlineBeforeExit;
                  wasOfflineDuringAwayRef.current = savedGuard.wasOfflineDuringAway;
                  audioInterruptedRef.current = savedGuard.audioInterrupted;
                  pendingExitEvalRef.current = {
                    eventType: savedGuard.awayReason || 'app_exit_return',
                    durationAwayMs,
                    signals: collectDeviceSignals({
                      offlineBeforeExit: savedGuard.offlineBeforeExit,
                      wasOfflineDuringAway: savedGuard.wasOfflineDuringAway,
                      batteryLevelBefore: savedGuard.batteryLevelBefore,
                      batteryChargingBefore: savedGuard.batteryChargingBefore,
                      audioInterrupted: savedGuard.audioInterrupted,
                      previousGraceCount: savedGuard.graceCount,
                      exitCount: exitCountRef.current,
                    }),
                  };
                  persistGuardState({
                    subId: latestSub.id,
                    awayStartedAt: null,
                    exitCount: exitCountRef.current,
                  });
                }
              }
            }
          } else {
            const totalAttempts = submissions.filter((s) => s.status !== 'reset' && s.status !== 'archived').length;
            if (maxAllowed > 0 && totalAttempts >= maxAllowed + activeExtraGrants) {
              throw new Error(
                'لقد بدأت محاولتك بالفعل. يمكنك طلب فرصة إضافية من المعلم لإعادة الدخول.'
              );
            }
          }
        } else if (latestSub.status === 'completed') {
          clearPersistedGuard();
          if (maxAllowed > 0 && completedCount >= maxAllowed + activeExtraGrants) {
            setFinalScore(latestSub.score || 0);
            setIsSubmitted(true);
            setLoading(false);
            return;
          }
        }
      }

      const rawQuestions = await retryWithBackoff(() => fetchQuizQuestions(quizId), 2);
      if (!rawQuestions || rawQuestions.length === 0) {
        throw new Error('هذا الاختبار لا يحتوي على أسئلة حالياً.');
      }

      const normalized = rawQuestions.map((q) => {
        let opts = q.options;
        if (q.questionType === 'true_false' && (!Array.isArray(opts) || opts.length === 0)) {
          opts = ['صح', 'خطأ'];
        }
        return { ...q, options: opts };
      });

      let finalQuestions = normalized;
      if (quizData.isRandomized) {
        const studentKey = [studentProfile.uid || '', studentProfile.code || '']
          .filter(Boolean)
          .join(':');
        const attemptSeed =
          latestSub && latestSub.status === 'in_progress'
            ? latestSub.id
            : `attempt_${completedCount + 1}`;
        const quizSeed = `${studentKey}:${quizId}:${attemptSeed}`;
        questionSeedRef.current = quizSeed;
        finalQuestions = seededShuffle(normalized, quizSeed).map((q) => {
          if ((q.questionType === 'multiple_choice' || q.questionType === 'ordering') && Array.isArray(q.options)) {
            return {
              ...q,
              options: seededShuffle(q.options, `${quizSeed}:opt:${q.id}`),
            };
          }
          if (q.questionType === 'matching' && q.options && !Array.isArray(q.options) && Array.isArray(q.options.pairs)) {
            return {
              ...q,
              options: {
                pairs: seededShuffle(q.options.pairs, `${quizSeed}:pair:${q.id}`),
              },
            };
          }
          return q;
        });
      } else {
        questionSeedRef.current = `${studentProfile.uid || studentProfile.code || 'seed'}:${quizId}`;
      }

      setQuiz(quizData);
      quizRef.current = quizData;
      setQuestions(finalQuestions);
      const durationSecs = Math.max(15, Math.round((Number(quizData.durationMinutes) || 1) * 60));
      const quizEndMs = new Date(quizData.endTime).getTime();
      const secsUntilWindowEnd = !isNaN(quizEndMs)
        ? Math.max(1, Math.floor((quizEndMs - Date.now()) / 1000))
        : durationSecs;
      setTimeLeft(Math.min(durationSecs, secsUntilWindowEnd));

      if (quizData.cameraMicProctoringEnabled && !mediaStreamRef.current) {
        setMediaConsentRequired(true);
        setLoading(false);
        return;
      }

      if (!submissionIdRef.current) {
        await finalizeExamStart(quizData, normalized);
      }
    } catch (err: unknown) {
      setError((err as Error)?.message || 'حدث خطأ أثناء تحميل الاختبار.');
    } finally {
      setLoading(false);
      setIsPreparing(false);
    }
  }

  async function finalizeExamStart(quizData: Quiz, normalizedQuestions: QuizQuestion[]) {
    if (!studentProfile || !quizId || submissionIdRef.current) return;
    setIsPreparing(true);
    const batchWindow = quizData.entryBatchWindowSeconds ?? 8;
    const totalWaitSeconds = computeStaggeredEntryDelay(studentProfile.code, batchWindow);
    for (let i = totalWaitSeconds; i > 0; i--) {
      setQueueTime(i);
      await new Promise((res) => setTimeout(res, 1000));
    }
    setQueueTime(0);

    const totalPts = normalizedQuestions.reduce((acc, q) => acc + (Number(q.points) || 1), 0);
    const newSubId = await retryWithBackoff(
      () =>
        createSubmission({
          quizId,
          quizTitle: quizData.title,
          quizSubject: quizData.subject,
          teacherId: quizData.teacherId,
          studentId: studentProfile.uid,
          studentName: studentProfile.name,
          studentCode: studentProfile.code,
          totalPoints: totalPts,
        }),
      3
    );

    setSubmissionId(newSubId);
    submissionIdRef.current = newSubId;
    setChannelSessionItem(`active_sub_${quizId}`, newSubId);
    const durationSecs = Math.max(15, Math.round((Number(quizData.durationMinutes) || 1) * 60));
    const windowEndMs = new Date(quizData.endTime).getTime();
    const byDuration = Date.now() + durationSecs * 1000;
    examEndsAtRef.current = !isNaN(windowEndMs) ? Math.min(byDuration, windowEndMs) : byDuration;
    setTimeLeft(Math.max(1, Math.ceil((examEndsAtRef.current - Date.now()) / 1000)));
    persistGuardState({
      subId: newSubId,
      awayStartedAt: null,
      exitCount: 0,
      graceCount: 0,
      examEndsAt: examEndsAtRef.current,
    });
    setIsPreparing(false);
  }

  function stopMediaProctoring() {
    if (micIntervalRef.current) {
      clearInterval(micIntervalRef.current);
      micIntervalRef.current = null;
    }
    if (snapshotIntervalRef.current) {
      clearInterval(snapshotIntervalRef.current);
      snapshotIntervalRef.current = null;
    }
    if (micHijackTimerRef.current) {
      clearTimeout(micHijackTimerRef.current);
      micHijackTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.onstatechange = null;
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.onmute = null;
        t.stop();
      });
      mediaStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    loudStreakMsRef.current = 0;
    setMediaReady(false);
    setMicLevel(0);
  }

  function attachAudioAnalyser(stream: MediaStream) {
    if (micIntervalRef.current) {
      clearInterval(micIntervalRef.current);
      micIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      ctx.onstatechange = () => {
        if ((ctx.state as string) === 'interrupted') {
          audioInterruptedRef.current = true;
          persistGuardState({ audioInterrupted: true });
          scheduleMicHijackCheck();
        }
      };
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      micIntervalRef.current = setInterval(() => {
        if (isSubmittedRef.current || isDisqualifiedRef.current) return;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        analyser.getByteTimeDomainData(buffer);
        let sumSq = 0;
        for (let i = 0; i < buffer.length; i++) {
          const v = (buffer[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / buffer.length);
        const scaled = Math.min(100, Math.round(rms * 380));
        micLevelRef.current = scaled;
        setMicLevel(scaled);

        if (scaled >= 16) {
          peakMicLevelRef.current = Math.max(peakMicLevelRef.current, scaled);
          loudStreakMsRef.current += 250;
          if (loudStreakMsRef.current >= 900) {
            const peak = peakMicLevelRef.current;
            loudStreakMsRef.current = 0;
            peakMicLevelRef.current = 0;
            void runMediaProctorCheck(true, peak);
          }
        } else {
          loudStreakMsRef.current = Math.max(0, loudStreakMsRef.current - 150);
          if (loudStreakMsRef.current === 0) peakMicLevelRef.current = 0;
        }
      }, 250);
    } catch {
      // Keep camera active even if Web Audio API analyser is unavailable
    }
  }

  function clearMicHijackCheck() {
    if (micHijackTimerRef.current) {
      clearTimeout(micHijackTimerRef.current);
      micHijackTimerRef.current = null;
    }
  }

  function scheduleMicHijackCheck() {
    if (!isExamLockEnabled(quizRef.current)) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;
    if (micHijackTimerRef.current) return;
    micHijackTimerRef.current = setTimeout(async () => {
      micHijackTimerRef.current = null;
      if (isSubmittedRef.current || isDisqualifiedRef.current) return;
      if (!isExamLockEnabled(quizRef.current)) return;
      const nativeState = await getNativeCallState(true);
      if (
        nativeState &&
        (nativeState.inCall ||
          nativeState.inCommunication ||
          nativeState.ownMicSilenced ||
          (nativeState.wasCallDetected && nativeState.callKind !== 'ringing'))
      ) {
        triggerActiveCallViolation(nativeState.callKind || 'voip');
        return;
      }
      const stream = mediaStreamRef.current;
      const tracks = stream ? stream.getAudioTracks() : [];
      const stillInterrupted =
        tracks.length === 0 ||
        tracks.every((t) => t.muted || t.readyState === 'ended') ||
        (audioCtxRef.current && (audioCtxRef.current.state as string) === 'interrupted');
      if (stillInterrupted) {
        triggerActiveCallViolation('mic_hijack');
      }
    }, 3_500);
  }

  function triggerActiveCallViolation(callKind: ProctorCallKind) {
    if (!isExamLockEnabled(quizRef.current)) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;
    const now = Date.now();
    // Throttle repeated warnings for the same ongoing call while still escalating every ~20s
    if (now - lastCallWarnAtRef.current < 20_000) return;
    lastCallWarnAtRef.current = now;
    activeCallDetectedRef.current = true;
    activeCallKindRef.current = callKind || 'voip';
    const signals = collectDeviceSignals({
      activeCallDetected: true,
      callKind: callKind || 'voip',
      audioInterrupted: true,
    });
    activeCallDetectedRef.current = false;
    activeCallKindRef.current = '';
    void processProctorEvent('active_call', 0, signals, true);
  }

  function attachStreamLifecycleListeners(stream: MediaStream) {
    stream.getVideoTracks().forEach((track) => {
      track.onended = () => {
        if (!isSubmittedRef.current && !isDisqualifiedRef.current) {
          void recoverMediaStream();
        }
      };
    });
    stream.getAudioTracks().forEach((track) => {
      track.onmute = () => {
        if (!isSubmittedRef.current && !isDisqualifiedRef.current) {
          audioInterruptedRef.current = true;
          persistGuardState({ audioInterrupted: true });
          scheduleMicHijackCheck();
        }
      };
      track.onunmute = () => {
        clearMicHijackCheck();
      };
      track.onended = () => {
        if (!isSubmittedRef.current && !isDisqualifiedRef.current) {
          audioInterruptedRef.current = true;
          persistGuardState({ audioInterrupted: true });
          scheduleMicHijackCheck();
          void recoverMediaStream();
        }
      };
    });
  }

  async function recoverMediaStream() {
    if (!quizRef.current?.cameraMicProctoringEnabled) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;
    if (streamRecoveringRef.current) return;
    if (Date.now() - lastStreamRecoverAtRef.current < 4_000) return;

    streamRecoveringRef.current = true;
    lastStreamRecoverAtRef.current = Date.now();
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      const oldStream = mediaStreamRef.current;
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (oldStream) {
        oldStream.getTracks().forEach((t) => {
          t.onended = null;
          t.onmute = null;
          t.stop();
        });
      }
      mediaStreamRef.current = newStream;
      attachStreamLifecycleListeners(newStream);
      attachAudioAnalyser(newStream);
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = newStream;
        await previewVideoRef.current.play().catch(() => {});
      }
      setMediaReady(true);
      proctorConsecutiveErrorsRef.current = 0;
      proctorNextRetryAtRef.current = 0;
      void runMediaProctorCheck(false, undefined, true);
    } catch {
      // Will retry automatically on next tick / foreground
    } finally {
      streamRecoveringRef.current = false;
    }
  }

  function ensureSnapshotLoopRunning() {
    if (!quizRef.current?.cameraMicProctoringEnabled) return;
    if (snapshotIntervalRef.current) return;
    snapshotIntervalRef.current = setInterval(() => {
      void runMediaProctorCheck(false);
    }, 6_000);
  }

  async function requestCameraMicAndStart() {
    if (!quizRef.current || mediaRequesting) return;
    setMediaError('');
    setMediaRequesting(true);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('المتصفح أو الجهاز لا يدعم تشغيل الكاميرا والميكروفون.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      mediaStreamRef.current = stream;
      attachStreamLifecycleListeners(stream);
      setMediaReady(true);
      setMediaConsentRequired(false);
      setLoading(true);
      attachAudioAnalyser(stream);

      if (!submissionIdRef.current) {
        await finalizeExamStart(quizRef.current, questions);
      }

      // Start responsive AI camera snapshot inspection every 6s (first check after 2.5s)
      if (snapshotIntervalRef.current) {
        clearInterval(snapshotIntervalRef.current);
        snapshotIntervalRef.current = null;
      }
      ensureSnapshotLoopRunning();
      setTimeout(() => {
        void runMediaProctorCheck(false);
      }, 2_500);
    } catch (err: unknown) {
      stopMediaProctoring();
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMediaError('تم رفض صلاحية الكاميرا أو الميكروفون. يجب السماح بهما لدخول هذا الاختبار.');
      } else if (errName === 'NotFoundError') {
        setMediaError('لم يتم العثور على كاميرا أو ميكروفون على هذا الجهاز.');
      } else {
        setMediaError((err as Error)?.message || 'تعذر تشغيل الكاميرا والميكروفون. حاول مجدداً.');
      }
    } finally {
      setLoading(false);
      setMediaRequesting(false);
      setIsPreparing(false);
    }
  }

  useEffect(() => {
    if (mediaReady && mediaStreamRef.current && previewVideoRef.current) {
      previewVideoRef.current.srcObject = mediaStreamRef.current;
      previewVideoRef.current.play().catch(() => {});
    }
  }, [mediaReady, mediaConsentRequired, loading]);

  async function runMediaProctorCheck(
    micSpeechDetected: boolean,
    peakLevelOverride?: number,
    force = false
  ) {
    const q = quizRef.current;
    if (!q?.cameraMicProctoringEnabled) return;
    if (!auth.currentUser) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;

    // Self-heal camera/mic stream if paused or ended after background/incoming call
    const currentStream = mediaStreamRef.current;
    const hasEndedTrack =
      !currentStream ||
      currentStream.getVideoTracks().every((t) => t.readyState === 'ended') ||
      currentStream.getAudioTracks().every((t) => t.readyState === 'ended');
    if (hasEndedTrack) {
      void recoverMediaStream();
      return;
    }

    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }

    const video = previewVideoRef.current;
    if (video) {
      if (video.srcObject !== currentStream) {
        video.srcObject = currentStream;
      }
      if (video.paused) {
        await video.play().catch(() => {});
      }
    }

    if (mediaCheckInFlightRef.current) return;
    const now = Date.now();
    if (!force && now < proctorNextRetryAtRef.current) return;
    const minCooldownMs = micSpeechDetected ? 4_000 : 5_500;
    if (!force && now - lastMediaCheckAtRef.current < minCooldownMs) return;

    let imageBase64 = '';
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = Math.max(288, Math.round((video.videoHeight / video.videoWidth) * 512));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          imageBase64 = canvas.toDataURL('image/jpeg', 0.72);
        }
      } catch {
        // Ignore transient canvas capture failures
      }
    }

    if (!imageBase64 && !micSpeechDetected) {
      if (video && video.paused) {
        video.play().catch(() => {});
      }
      return;
    }

    mediaCheckInFlightRef.current = true;
    lastMediaCheckAtRef.current = now;
    setProctorStatus('checking');
    const reportedMicLevel = Math.max(micLevelRef.current, peakLevelOverride || 0);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const token = await auth.currentUser.getIdToken();
      const resp = await fetch(await resolveApiUrl('/api/ai/media-proctor-check'), {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageBase64,
          mimeType: 'image/jpeg',
          micSpeechDetected,
          micLevel: reportedMicLevel,
          warningsUsed: warningsUsedRef.current,
          maxWarnings: Math.max(1, Math.min(10, Math.round(q.maxWarnings ?? 3))),
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      if (!resp.ok) {
        let serverMsg = '';
        if (isJson) {
          const errPayload = (await resp.json().catch(() => null)) as { error?: unknown } | null;
          if (typeof errPayload?.error === 'string') serverMsg = errPayload.error;
        }
        proctorConsecutiveErrorsRef.current += 1;
        const backoffMs = Math.min(20_000, 7_000 * proctorConsecutiveErrorsRef.current);
        proctorNextRetryAtRef.current = Date.now() + backoffMs;
        setProctorStatus('error');
        if (resp.status === 401) {
          setProctorErrorText('انتهت جلسة الدخول — يرجى إعادة تسجيل الدخول');
        } else if (resp.status === 429) {
          setProctorErrorText('ضغط مؤقت على خادم المراقبة — سيُعاد الفحص تلقائياً');
        } else if (resp.status === 404) {
          setProctorErrorText('خدمة المراقبة غير منشورة على الخادم (404)');
        } else if (resp.status >= 500 && !isJson) {
          setProctorErrorText('خادم المراقبة على Vercel غير محدّث (500) — يرجى إعادة نشر الموقع');
        } else {
          setProctorErrorText(serverMsg || `تعذر فحص المراقبة (${resp.status})`);
        }
        return;
      }
      if (!isJson) {
        proctorConsecutiveErrorsRef.current += 1;
        proctorNextRetryAtRef.current = Date.now() + 15_000;
        setProctorStatus('error');
        setProctorErrorText('استجابة غير متوقعة من خادم المراقبة — تأكد من نشر آخر تحديث');
        return;
      }
      const result = (await resp.json()) as MediaProctorResult;
      proctorConsecutiveErrorsRef.current = 0;
      proctorNextRetryAtRef.current = 0;
      const checkLabel = new Date().toLocaleTimeString('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastProctorCheckTime(checkLabel);
      setProctorStatus('ok');
      setProctorErrorText('');
      if (!result.violationDetected || result.action === 'ok') return;
      if (isSubmittedRef.current || isDisqualifiedRef.current) return;

      const maxWarnings = Math.max(1, Math.min(10, Math.round(q.maxWarnings ?? 3)));
      const nextCount = warningsUsedRef.current + 1;
      const isFinal = result.action === 'disqualify' || nextCount >= maxWarnings;
      const updatedHistory = appendWarningHistory(warningHistoryRef.current, {
        reason: result.reason || 'مخالفة كاميرا/ميكروفون',
        action: isFinal ? 'disqualify' : 'warn',
      });
      warningHistoryRef.current = updatedHistory;
      warningsUsedRef.current = nextCount;
      setWarningsUsed(nextCount);

      if (isFinal) {
        setWarningModal(null);
        await disqualify(result.reason || 'مخالفة مراقبة الكاميرا أو الميكروفون', nextCount, updatedHistory);
      } else {
        setWarningModal({
          action: 'warn',
          message:
            result.message ||
            `تحذير مراقبة (${nextCount}/${maxWarnings}): ${result.reason || 'يرجى الالتزام بقواعد الاختبار.'}`,
          reason: result.reason || 'مراقبة الكاميرا والميكروفون',
          warningsUsed: nextCount,
          maxWarnings,
        });
        const subId = submissionIdRef.current;
        if (subId) {
          recordSubmissionWarning(subId, nextCount, updatedHistory).catch(() => {});
        }
      }
    } catch (err: unknown) {
      proctorConsecutiveErrorsRef.current += 1;
      const backoffMs = Math.min(20_000, 8_000 * proctorConsecutiveErrorsRef.current);
      proctorNextRetryAtRef.current = Date.now() + backoffMs;
      setProctorStatus('error');
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProctorErrorText('تأخر رد خادم المراقبة — سيُعاد الفحص تلقائياً');
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setProctorErrorText('لا يوجد اتصال بالإنترنت — ستُستأنف المراقبة عند عودته');
      } else {
        let diagMessage = 'تعذر الاتصال بخادم المراقبة (تحقق من الإنترنت أو تحديث الخادم)';
        try {
          const probeController = new AbortController();
          const probeTimer = window.setTimeout(() => probeController.abort(), 3_500);
          const healthResp = await fetch(await resolveApiUrl('/api/health'), {
            method: 'GET',
            signal: probeController.signal,
            cache: 'no-store',
          }).finally(() => window.clearTimeout(probeTimer));
          if (healthResp.status === 404) {
            diagMessage = 'الخادم على Vercel غير محدّث — يرجى إعادة نشر آخر نسخة من GitHub';
          } else if (healthResp.ok) {
            diagMessage = 'الخادم يعمل لكن مسار المراقبة يحتاج إعادة نشر أو يواجه ضغطاً مؤقتاً';
          }
        } catch {
          diagMessage = 'الخادم على Vercel لا يستجيب أو يحتاج إعادة نشر (تحقق من لوحة Vercel)';
        }
        setProctorErrorText(diagMessage);
      }
    } finally {
      window.clearTimeout(timeoutId);
      mediaCheckInFlightRef.current = false;
    }
  }

  // Anti-cheating, multi-tab guard, persisted exit recovery, and native app listeners
  useEffect(() => {
    if (!quiz || loading || isPreparing || mediaConsentRequired || isSubmitted || isDisqualified) {
      return;
    }
    if (!startTimeRef.current) {
      startTimeRef.current = Date.now();
    }
    if (quiz.cameraMicProctoringEnabled) {
      ensureSnapshotLoopRunning();
    }

    setupAntiCheating(quiz);

    const lockActive = isExamLockEnabled(quiz);

    // Heartbeat persists answers & timestamp so even sudden OS kill / dead battery is caught on reopen
    if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
    heartbeatIntervalRef.current = setInterval(() => {
      if (isSubmittedRef.current || isDisqualifiedRef.current) return;
      persistGuardState();
      if (quizRef.current?.cameraMicProctoringEnabled) {
        ensureSnapshotLoopRunning();
      }
    }, 4_000);

    // Multi-tab detector (BroadcastChannel + localStorage fallback)
    let bc: BroadcastChannel | null = null;
    const triggerMultiTabViolation = () => {
      if (!lockActive || isSubmittedRef.current || isDisqualifiedRef.current) return;
      const now = Date.now();
      if (now - lastMultiTabAtRef.current < 3_000) return;
      lastMultiTabAtRef.current = now;
      void processProctorEvent('multi_tab', 0, collectDeviceSignals({ multiTabDetected: true }), true);
    };
    const handleStoragePing = (e: StorageEvent) => {
      if (!tabPingStorageKey || e.key !== storageKey(tabPingStorageKey) || !e.newValue) return;
      try {
        const msg = JSON.parse(e.newValue) as { tabId?: string; subId?: string; type?: string };
        if (
          msg?.tabId &&
          msg.tabId !== tabIdRef.current &&
          (!msg.subId || !submissionIdRef.current || msg.subId === submissionIdRef.current)
        ) {
          triggerMultiTabViolation();
        }
      } catch {
        // Ignore malformed storage ping
      }
    };
    if (lockActive && quizId) {
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          bc = new BroadcastChannel(`itqan_exam_${storageKey(quizId)}`);
          bc.onmessage = (ev) => {
            const msg = ev.data as { type?: string; tabId?: string; subId?: string } | null;
            if (!msg || !msg.tabId || msg.tabId === tabIdRef.current) return;
            if (msg.subId && submissionIdRef.current && msg.subId !== submissionIdRef.current) return;
            if (msg.type === 'CLAIM_EXAM') {
              bc?.postMessage({
                type: 'EXAM_ALREADY_OPEN',
                tabId: tabIdRef.current,
                subId: submissionIdRef.current,
              });
              triggerMultiTabViolation();
            } else if (msg.type === 'EXAM_ALREADY_OPEN') {
              triggerMultiTabViolation();
            }
          };
          bc.postMessage({
            type: 'CLAIM_EXAM',
            tabId: tabIdRef.current,
            subId: submissionIdRef.current,
          });
        }
      } catch {
        // Fallback to storage event only
      }
      if (tabPingStorageKey) {
        setChannelStorageItem(
          tabPingStorageKey,
          JSON.stringify({
            type: 'CLAIM_EXAM',
            tabId: tabIdRef.current,
            subId: submissionIdRef.current,
            at: Date.now(),
          })
        );
        window.addEventListener('storage', handleStoragePing);
      }
    }

    // Native mobile Capacitor background/foreground listeners
    const unsubscribeNativeBg = lockActive
      ? subscribeNativeAppBackground(() => {
          markAwayStart('app_background');
        })
      : () => {};

    const unsubscribeNativeFg = lockActive
      ? subscribeNativeAppForeground(() => {
          proctorConsecutiveErrorsRef.current = 0;
          proctorNextRetryAtRef.current = 0;
          if (quizRef.current?.cameraMicProctoringEnabled) {
            void recoverOrResumeVideo();
          }
          handleReturnFromAway('app_background');
        })
      : () => {};

    // Native Android zero-permission VoIP / cellular call monitor (catches WhatsApp/Messenger even in background/floating bubble)
    const handleNativeCallDetected = (ev: Event) => {
      if (!lockActive || isSubmittedRef.current || isDisqualifiedRef.current) return;
      const detail = (ev as CustomEvent<{ callKind?: string }>).detail;
      const rawKind = detail?.callKind;
      const callKind: ProctorCallKind =
        rawKind === 'cellular' || rawKind === 'voip' || rawKind === 'ringing' ? rawKind : 'voip';
      if (callKind === 'ringing') return;
      triggerActiveCallViolation(callKind);
    };
    if (lockActive) {
      void setNativeExamCallMonitor(true, Boolean(quiz.cameraMicProctoringEnabled));
      window.addEventListener('itqan-call-detected', handleNativeCallDetected);
      if (callPollIntervalRef.current) clearInterval(callPollIntervalRef.current);
      callPollIntervalRef.current = setInterval(async () => {
        if (isSubmittedRef.current || isDisqualifiedRef.current) return;
        const callState = await getNativeCallState(true);
        if (!callState) return;
        if (
          callState.inCall ||
          callState.inCommunication ||
          callState.ownMicSilenced ||
          (callState.wasCallDetected && callState.callKind !== 'ringing')
        ) {
          const kind: ProctorCallKind = callState.inCall
            ? 'cellular'
            : callState.callKind === 'cellular'
              ? 'cellular'
              : 'voip';
          triggerActiveCallViolation(kind);
        }
      }, 2_500);
    }

    // Evaluate any persisted exit/reload detected during initExam()
    if (pendingExitEvalRef.current && lockActive) {
      const pending = pendingExitEvalRef.current;
      pendingExitEvalRef.current = null;
      void processProctorEvent(pending.eventType, pending.durationAwayMs, pending.signals, true);
    }

    return () => {
      cleanupAntiCheating();
      unsubscribeNativeBg();
      unsubscribeNativeFg();
      window.removeEventListener('itqan-call-detected', handleNativeCallDetected);
      clearMicHijackCheck();
      if (callPollIntervalRef.current) {
        clearInterval(callPollIntervalRef.current);
        callPollIntervalRef.current = null;
      }
      void setNativeExamCallMonitor(false, false);
      void restoreNativeScreenshotPolicy();
      if (heartbeatIntervalRef.current) {
        clearInterval(heartbeatIntervalRef.current);
        heartbeatIntervalRef.current = null;
      }
      if (bc) {
        bc.close();
      }
      window.removeEventListener('storage', handleStoragePing);
    };
  }, [quiz, loading, isPreparing, mediaConsentRequired, isSubmitted, isDisqualified]);

  async function recoverOrResumeVideo() {
    if (!quizRef.current?.cameraMicProctoringEnabled) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;
    ensureSnapshotLoopRunning();
    const stream = mediaStreamRef.current;
    const ended =
      !stream ||
      stream.getVideoTracks().every((t) => t.readyState === 'ended') ||
      stream.getAudioTracks().every((t) => t.readyState === 'ended');
    if (ended) {
      await recoverMediaStream();
      return;
    }
    if (previewVideoRef.current) {
      if (previewVideoRef.current.srcObject !== stream) {
        previewVideoRef.current.srcObject = stream;
      }
      if (previewVideoRef.current.paused) {
        previewVideoRef.current.play().catch(() => {});
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    void runMediaProctorCheck(false, undefined, true);
  }

  function markAwayStart(eventType: ProctorEventType) {
    if (!isExamLockEnabled(quizRef.current)) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;
    if (!awayStartedAtRef.current) {
      awayStartedAtRef.current = Date.now();
      awayReasonRef.current = eventType;
      batteryLevelBeforeExitRef.current = batteryLevelRef.current;
      batteryChargingBeforeExitRef.current = batteryChargingRef.current;
      const recentlyOffline =
        lastOfflineAtRef.current > 0 && Date.now() - lastOfflineAtRef.current <= 15_000;
      offlineBeforeExitRef.current = !isOnlineRef.current || recentlyOffline;
      wasOfflineDuringAwayRef.current = !isOnlineRef.current;
    } else if (eventType === 'app_exit_return' || eventType === 'app_background') {
      awayReasonRef.current = eventType;
    }
    if (!isOnlineRef.current) {
      wasOfflineDuringAwayRef.current = true;
    }
    persistGuardState({
      awayStartedAt: awayStartedAtRef.current,
      awayReason: awayReasonRef.current,
      offlineBeforeExit: offlineBeforeExitRef.current,
      wasOfflineDuringAway: wasOfflineDuringAwayRef.current,
      batteryLevelBefore: batteryLevelBeforeExitRef.current,
      batteryChargingBefore: batteryChargingBeforeExitRef.current,
    });
  }

  function handleReturnFromAway(eventType: ProctorEventType, minDurationMs = 900) {
    if (!isExamLockEnabled(quizRef.current)) return;
    const started = awayStartedAtRef.current;
    if (!started) return;
    awayStartedAtRef.current = null;
    if (isSubmittedRef.current || isDisqualifiedRef.current) return;

    const now = Date.now();
    const awayMs = Math.max(0, now - started);
    const savedReason = awayReasonRef.current;
    void (async () => {
      const callState = await getNativeCallState(true);
      const hasActiveCall = Boolean(
        callState &&
          (callState.inCall ||
            callState.inCommunication ||
            callState.ownMicSilenced ||
            (callState.wasCallDetected && callState.callKind !== 'ringing'))
      );

      // Never ignore a short exit (< 900ms) if the student switched to answer a WhatsApp/Messenger/cellular call
      if (!hasActiveCall && awayMs < minDurationMs) {
        persistGuardState({ awayStartedAt: null });
        return;
      }
      // Deduplicate overlapping visibilitychange / focus / appStateChange events (except new active calls)
      if (!hasActiveCall && Date.now() - lastEvaluatedAtRef.current < 1_500) {
        persistGuardState({ awayStartedAt: null });
        return;
      }
      exitCountRef.current += 1;
      const detectedCallKind: ProctorCallKind = hasActiveCall
        ? callState?.inCall || callState?.callKind === 'cellular'
          ? 'cellular'
          : 'voip'
        : '';
      const finalEventType: ProctorEventType = hasActiveCall
        ? 'active_call'
        : savedReason === 'app_exit_return' || savedReason === 'app_background'
          ? savedReason
          : eventType;
      const signals = collectDeviceSignals({
        exitCount: exitCountRef.current,
        activeCallDetected: hasActiveCall,
        callKind: detectedCallKind,
      });
      persistGuardState({
        awayStartedAt: null,
        exitCount: exitCountRef.current,
      });
      // Reset transient per-exit flags after snapshotting
      offlineBeforeExitRef.current = false;
      wasOfflineDuringAwayRef.current = false;
      audioInterruptedRef.current = false;
      activeCallDetectedRef.current = false;
      activeCallKindRef.current = '';
      batteryLevelBeforeExitRef.current = null;
      batteryChargingBeforeExitRef.current = null;
      if (hasActiveCall) {
        lastCallWarnAtRef.current = Date.now();
      }

      void processProctorEvent(finalEventType, awayMs, signals, true);
    })();
  }

  const preventDefaultHandler = (e: Event) => e.preventDefault();

  function setupAntiCheating(currentQuiz: Quiz) {
    // Strictly follow this quiz's screenshot policy during the exam without overwriting Admin's global default
    void setNativeScreenshotBlocked(Boolean(currentQuiz.preventScreenshot), false);
    if (isExamLockEnabled(currentQuiz)) {
      window.addEventListener('blur', handleWindowBlur);
      window.addEventListener('focus', handleWindowFocus);
      window.addEventListener('resize', handleResize);
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('keydown', blockShortcuts);
      window.addEventListener('pagehide', handlePageHide);
      if (currentQuiz.preventScreenshot) {
        window.addEventListener('itqan-screenshot-attempt', handleNativeScreenshotAttempt);
      }

      focusIntervalRef.current = setInterval(() => {
        if (
          isSubmittedRef.current ||
          isDisqualifiedRef.current ||
          handlingEventRef.current
        ) {
          return;
        }
        const hiddenOrBlurred = !document.hasFocus() || document.visibilityState === 'hidden';
        if (!hiddenOrBlurred) return;
        const elapsed = Date.now() - startTimeRef.current;
        if (elapsed <= 3_500) return;
        if (!awayStartedAtRef.current) {
          markAwayStart(document.visibilityState === 'hidden' ? 'visibility_hidden' : 'window_blur');
        } else if (Date.now() - awayStartedAtRef.current >= 5_000) {
          handleReturnFromAway(
            document.visibilityState === 'hidden' ? 'visibility_hidden' : 'window_blur',
            1_000
          );
        }
      }, 1_000);
    }

    if (currentQuiz.preventCopyPaste) {
      document.addEventListener('contextmenu', preventDefaultHandler);
      document.addEventListener('copy', preventDefaultHandler);
      document.addEventListener('paste', preventDefaultHandler);
      document.addEventListener('selectstart', preventDefaultHandler);
    }
  }

  function cleanupAntiCheating() {
    window.removeEventListener('blur', handleWindowBlur);
    window.removeEventListener('focus', handleWindowFocus);
    window.removeEventListener('resize', handleResize);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('keydown', blockShortcuts);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('itqan-screenshot-attempt', handleNativeScreenshotAttempt);
    document.removeEventListener('contextmenu', preventDefaultHandler);
    document.removeEventListener('copy', preventDefaultHandler);
    document.removeEventListener('paste', preventDefaultHandler);
    document.removeEventListener('selectstart', preventDefaultHandler);
    if (focusIntervalRef.current) {
      clearInterval(focusIntervalRef.current);
      focusIntervalRef.current = null;
    }
    void restoreNativeScreenshotPolicy();
  }

  function handleWindowBlur() {
    if (!isExamLockEnabled(quizRef.current)) return;
    if (Date.now() - startTimeRef.current < 3_000) return;
    markAwayStart('window_blur');
  }

  function handleWindowFocus() {
    if (!isExamLockEnabled(quizRef.current)) return;
    if (quizRef.current?.cameraMicProctoringEnabled) {
      void recoverOrResumeVideo();
    }
    handleReturnFromAway('window_blur', 1_000);
  }

  function handleNativeScreenshotAttempt() {
    if (isSubmittedRef.current || isDisqualifiedRef.current || !isExamLockEnabled(quizRef.current)) {
      return;
    }
    void processProctorEvent('screenshot_shortcut', 0, collectDeviceSignals(), true);
  }

  function handlePageHide() {
    if (!isExamLockEnabled(quizRef.current)) return;
    // Synchronously persist exit timestamp so force-close/reload is caught immediately on reopen
    markAwayStart('app_exit_return');
  }

  function handleVisibilityChange() {
    if (!isExamLockEnabled(quizRef.current)) return;
    if (document.visibilityState === 'hidden') {
      markAwayStart('visibility_hidden');
    } else if (document.visibilityState === 'visible') {
      proctorConsecutiveErrorsRef.current = 0;
      proctorNextRetryAtRef.current = 0;
      if (quizRef.current?.cameraMicProctoringEnabled) {
        void recoverOrResumeVideo();
      }
      handleReturnFromAway('visibility_hidden', 600);
    }
  }

  function handleResize() {
    if (!isExamLockEnabled(quizRef.current)) return;
    const elapsed = Date.now() - startTimeRef.current;
    if (elapsed < 3_000) return;
    if (!document.hasFocus() || document.visibilityState === 'hidden') {
      void processProctorEvent('resize', 0, collectDeviceSignals());
    }
  }

  function blockShortcuts(e: KeyboardEvent) {
    if (isSubmittedRef.current || isDisqualifiedRef.current || !isExamLockEnabled(quizRef.current)) {
      return;
    }

    const isScreenshot =
      e.key === 'PrintScreen' ||
      (e.ctrlKey && e.shiftKey && e.key === 'S') ||
      (e.metaKey && e.shiftKey && (e.key === 'S' || e.key === '4' || e.key === '3'));

    if (isScreenshot) {
      e.preventDefault();
      void processProctorEvent('screenshot_shortcut', 0, collectDeviceSignals(), true);
      return;
    }

    const isDevTools =
      e.key === 'F12' ||
      (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'J' || e.key === 'C')) ||
      (e.ctrlKey && e.key === 'u');

    if (isDevTools) {
      e.preventDefault();
      void processProctorEvent('devtools_shortcut', 0, collectDeviceSignals(), true);
    }
  }

  async function processProctorEvent(
    eventType: ProctorEventType,
    durationAwayMs: number,
    signalsOverride?: ProctorDeviceSignals,
    bypassStartupGrace = false
  ) {
    const q = quizRef.current;
    if (!q || !isExamLockEnabled(q)) return;
    if (isSubmittedRef.current || isDisqualifiedRef.current || handlingEventRef.current) return;
    if (!bypassStartupGrace && Date.now() - startTimeRef.current < 3_000) return;

    handlingEventRef.current = true;
    lastEvaluatedAtRef.current = Date.now();
    const maxWarnings = Math.max(1, Math.min(10, Math.round(q.maxWarnings ?? 3)));
    const currentWarnings = warningsUsedRef.current;
    const signals = signalsOverride ?? collectDeviceSignals();

    let decision = evaluateProctorPolicy({
      eventType,
      warningsUsed: currentWarnings,
      maxWarnings,
      durationAwayMs,
      isNativeMobile: isNativeMobileApp(),
      signals,
    });

    if (q.aiProctoringEnabled !== false && auth.currentUser && isOnlineRef.current) {
      setEvaluatingViolation(true);
      try {
        const token = await auth.currentUser.getIdToken();
        const controller = new AbortController();
        const aiTimeout = window.setTimeout(() => controller.abort(), 14_000);
        const resp = await fetch(await resolveApiUrl('/api/ai/proctor-evaluate'), {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            eventType,
            warningsUsed: currentWarnings,
            maxWarnings,
            durationAwayMs,
            isNativeMobile: isNativeMobileApp(),
            previousHistory: warningHistoryRef.current.slice(-600),
            signals,
          }),
        }).finally(() => window.clearTimeout(aiTimeout));
        if (resp.ok) {
          const aiResult = (await resp.json()) as ProctorEvaluationResult;
          const nextCount =
            aiResult.action === 'allow_call_grace' ? currentWarnings : currentWarnings + 1;
          decision = {
            action: aiResult.action,
            severity: aiResult.severity,
            classification: aiResult.classification || decision.classification,
            nextWarningsCount: nextCount,
            message: aiResult.message || decision.message,
            reason: aiResult.reason || decision.reason,
          };
        }
      } catch {
        // Fallback to deterministic policy cleanly
      } finally {
        setEvaluatingViolation(false);
      }
    }

    const updatedHistory = appendWarningHistory(warningHistoryRef.current, {
      reason: decision.reason,
      action: decision.action,
      classification: decision.classification,
    });
    warningHistoryRef.current = updatedHistory;
    const subId = submissionIdRef.current;

    if (decision.action === 'disqualify') {
      warningsUsedRef.current = decision.nextWarningsCount;
      setWarningsUsed(decision.nextWarningsCount);
      setWarningModal(null);
      await disqualify(decision.reason, decision.nextWarningsCount, updatedHistory);
    } else if (decision.action === 'allow_call_grace') {
      graceCountRef.current += 1;
      persistGuardState({ graceCount: graceCountRef.current, awayStartedAt: null });
      setWarningModal({
        action: 'allow_call_grace',
        classification: decision.classification,
        message: decision.message,
        reason: decision.reason,
        warningsUsed: currentWarnings,
        maxWarnings,
      });
      if (subId) {
        recordSubmissionWarning(subId, currentWarnings, updatedHistory).catch(() => {});
      }
    } else {
      warningsUsedRef.current = decision.nextWarningsCount;
      setWarningsUsed(decision.nextWarningsCount);
      persistGuardState({ awayStartedAt: null });
      setWarningModal({
        action: 'warn',
        classification: decision.classification,
        message: decision.message,
        reason: decision.reason,
        warningsUsed: decision.nextWarningsCount,
        maxWarnings,
      });
      if (subId) {
        recordSubmissionWarning(subId, decision.nextWarningsCount, updatedHistory).catch(() => {});
      }
    }

    setTimeout(() => {
      handlingEventRef.current = false;
    }, 1_000);
  }

  async function disqualify(reason: string, count: number, history: string) {
    if (isDisqualifiedRef.current) return;
    setIsDisqualified(true);
    isDisqualifiedRef.current = true;
    setDisqualificationReason(reason);

    const subId = submissionIdRef.current;
    clearPersistedGuard();
    stopMediaProctoring();
    clearMicHijackCheck();
    if (callPollIntervalRef.current) {
      clearInterval(callPollIntervalRef.current);
      callPollIntervalRef.current = null;
    }
    void setNativeExamCallMonitor(false, false);
    if (subId && quizId) {
      removeChannelSessionItem(`active_sub_${quizId}`);
      await disqualifySubmission(subId, reason, count, history);
    }
  }

  useEffect(() => {
    if (!quiz || loading || isPreparing || mediaConsentRequired || isSubmitted || isDisqualified) {
      return;
    }

    if (!examEndsAtRef.current) {
      const durationSecs = Math.max(15, Math.round((Number(quiz.durationMinutes) || 1) * 60));
      const windowEndMs = new Date(quiz.endTime).getTime();
      const byDuration = Date.now() + durationSecs * 1000;
      examEndsAtRef.current = !isNaN(windowEndMs) ? Math.min(byDuration, windowEndMs) : byDuration;
    }

    const updateRemaining = () => {
      const deadline = examEndsAtRef.current;
      if (!deadline || isSubmittedRef.current || isDisqualifiedRef.current) return;
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setTimeLeft(remaining);
      if (remaining <= 0) {
        void submitExam();
      }
    };

    updateRemaining();
    const timer = setInterval(updateRemaining, 250);
    return () => clearInterval(timer);
  }, [quiz, loading, isPreparing, mediaConsentRequired, isSubmitted, isDisqualified]);

  async function submitExam() {
    if (isSubmitted || isDisqualified || isSubmittedRef.current) return;
    isSubmittedRef.current = true;

    let score = 0;
    const answerRecords: Omit<StudentAnswer, 'id'>[] = [];
    const activeSubId = submissionIdRef.current || submissionId || '';

    questions.forEach((q) => {
      let isCorrect = false;
      if (q.questionType === 'matching') {
        try {
          const correctPairs = JSON.parse(q.correctAnswer);
          const studentAns = answers[q.id] ? JSON.parse(answers[q.id]) : {};
          if (Array.isArray(correctPairs) && studentAns && typeof studentAns === 'object') {
            isCorrect = correctPairs.every(
              (pair: { left: string; right: string }) => studentAns[pair.left] === pair.right
            );
          }
        } catch {
          isCorrect = false;
        }
      } else if (q.questionType === 'ordering') {
        try {
          const correctOrder = JSON.parse(q.correctAnswer);
          const studentOrder = answers[q.id] ? JSON.parse(answers[q.id]) : [];
          if (Array.isArray(correctOrder) && Array.isArray(studentOrder)) {
            isCorrect = JSON.stringify(correctOrder) === JSON.stringify(studentOrder);
          }
        } catch {
          isCorrect = false;
        }
      } else {
        isCorrect = answers[q.id] === q.correctAnswer;
      }

      if (isCorrect) score += q.points;

      answerRecords.push({
        submissionId: activeSubId,
        questionId: q.id,
        questionText: q.questionText,
        questionType: q.questionType,
        correctAnswer: q.correctAnswer,
        points: q.points,
        answerText: answers[q.id] || '',
        isCorrect,
        pointsEarned: isCorrect ? q.points : 0,
      });
    });

    setFinalScore(score);
    setIsSubmitted(true);
    setWarningModal(null);
    clearPersistedGuard();
    stopMediaProctoring();
    if (quizId) removeChannelSessionItem(`active_sub_${quizId}`);

    if (activeSubId) {
      await retryWithBackoff(
        () =>
          completeSubmission({
            submissionId: activeSubId,
            score,
            answerRecords,
            warningsCount: warningsUsedRef.current,
            warningHistory: warningHistoryRef.current,
          }),
        3
      );
    }
  }

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  if (loading) {
    return (
      <div className="max-w-xl mx-auto py-12 space-y-6 text-center">
        <div className="glass-panel rounded-3xl p-8 space-y-6">
          <div className="relative w-20 h-20 mx-auto">
            <div className="w-20 h-20 border-4 border-sky-500/20 rounded-full" />
            <div className="w-20 h-20 border-4 border-sky-500 border-t-transparent rounded-full animate-spin absolute inset-0" />
            {queueTime > 0 && (
              <div className="absolute inset-0 flex items-center justify-center font-mono tabular-nums font-extrabold text-2xl text-sky-500">
                {queueTime}
              </div>
            )}
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {isPreparing ? 'دخول متدرج لحماية القاعة' : 'جاري تحميل الأسئلة...'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {isPreparing
                ? `يتم إدخالك ضمن دفعة منظمة لتفادي الضغط. ستبدأ خلال ${queueTime} ثانية.`
                : 'يرجى البقاء في هذه الصفحة وعدم إغلاقها.'}
            </p>
          </div>
          <div className="glass-surface rounded-2xl p-5 text-right space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <ShieldCheck className="w-4 h-4 text-sky-500" />
              تعليمات المراقبة الذكية والنزاهة
            </div>
            <p>1. يُمنع مغادرة شاشة الاختبار أو فتح تطبيقات أخرى.</p>
            <p>2. النظام يوجّه تحذيرات تدريجية محددة من المعلم، ويقدّر المكالمات الواردة العارضة.</p>
            <p>3. استنفاد جميع التحذيرات يؤدي للاستبعاد حتى يمنحك المعلم فرصة إضافية.</p>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-lg mx-auto py-16">
        <div className="glass-panel rounded-3xl p-8 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center mx-auto text-amber-500">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">تعذر دخول الاختبار</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
          <button
            type="button"
            onClick={() => navigate('/student')}
            className="px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm"
          >
            العودة إلى بوابة الطالب
          </button>
        </div>
      </div>
    );
  }

  if (mediaConsentRequired && quiz) {
    return (
      <div className="max-w-lg mx-auto py-12 px-4">
        <div className="glass-panel rounded-3xl p-8 text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center mx-auto text-sky-500 gap-1">
            <Camera className="w-6 h-6" />
            <Mic className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
              تفعيل المراقبة الذكية للاختبار
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              يتطلب هذا الاختبار ({quiz.title}) تشغيل الكاميرا الأمامية والميكروفون للتحقق الدوري من نزاهة الامتحان عبر الذكاء الاصطناعي.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              خصوصيتك محفوظة: لا يتم تسجيل الفيديو أو حفظ الصوت إطلاقاً، بل تُفحص لقطة لحظية فقط عند الحاجة ثم تُحذف فوراً.
            </p>
          </div>
          {mediaError && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3 rounded-xl text-xs font-bold">
              {mediaError}
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              type="button"
              disabled={mediaRequesting}
              onClick={() => void requestCameraMicAndStart()}
              className="px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm disabled:opacity-50"
            >
              {mediaRequesting ? 'جاري طلب الصلاحية...' : 'السماح وبدء الاختبار'}
            </button>
            <button
              type="button"
              onClick={() => {
                stopMediaProctoring();
                navigate('/student');
              }}
              className="px-6 py-3 rounded-xl glass-surface text-slate-700 dark:text-slate-200 font-bold text-sm"
            >
              إلغاء والعودة
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isDisqualified) {
    return (
      <div className="max-w-lg mx-auto py-16">
        <div className="glass-panel rounded-3xl p-8 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-red-500/15 border border-red-500/25 flex items-center justify-center mx-auto text-red-500">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-extrabold text-red-500">تم إيقاف المحاولة</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">السبب: {disqualificationReason}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            إذا كان الانقطاع لسبب طارئ، يمكنك التواصل مع المعلم لمنحك فرصة إضافية وإعادة فتح الاختبار.
          </p>
          <button
            type="button"
            onClick={() => navigate('/student')}
            className="px-6 py-3 rounded-xl glass-surface text-slate-700 dark:text-slate-200 font-bold text-sm"
          >
            العودة لبوابة الطالب
          </button>
        </div>
      </div>
    );
  }

  if (isSubmitted) {
    const totalPts = questions.reduce((acc, q) => acc + q.points, 0);
    return (
      <div className="max-w-lg mx-auto py-16">
        <div className="glass-panel rounded-3xl p-8 text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-teal-500/15 border border-teal-500/25 flex items-center justify-center mx-auto text-teal-500">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-extrabold text-teal-500">تم تسليم الامتحان بنجاح</h1>
          {quiz?.showResultsImmediately ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-500 dark:text-slate-400">درجتك النهائية</p>
              <div className="text-5xl font-extrabold font-mono tabular-nums text-sky-500">
                {finalScore} <span className="text-xl text-slate-400">/ {totalPts}</span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              تم حفظ إجاباتك وسيقوم المعلم بإعلان النتائج لاحقاً.
            </p>
          )}
          <button
            type="button"
            onClick={() => navigate('/student')}
            className="px-8 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm"
          >
            العودة لبوابة الطالب
          </button>
        </div>
      </div>
    );
  }

  const currentQuestion = questions[currentQuestionIndex];
  const answeredCount = Object.keys(answers).length;
  const maxWarnings = Math.max(1, Math.min(10, Math.round(quiz?.maxWarnings ?? 3)));

  return (
    <div className={`max-w-3xl mx-auto space-y-6 ${quiz?.preventCopyPaste ? 'no-select' : ''}`}>
      {/* Sticky Exam Bar */}
      <div className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-3 sticky top-3 z-40">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex items-center gap-2 text-white px-4 py-2 rounded-xl font-mono tabular-nums font-bold shrink-0 transition-colors ${
              timeLeft <= 15
                ? 'bg-red-600 animate-pulse'
                : timeLeft <= 30
                  ? 'bg-amber-600'
                  : 'bg-sky-600'
            }`}
          >
            <Timer className="w-4 h-4" />
            <span>{formatTime(timeLeft)}</span>
          </div>
          <div className="hidden sm:block min-w-0">
            <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{quiz?.title}</p>
            <p className="text-xs text-slate-400 truncate">
              {studentProfile?.name}
              {quiz?.subject ? ` · ${quiz.subject}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isExamLockEnabled(quiz) && (
            <div
              className={`px-3 py-2 rounded-xl text-xs font-mono tabular-nums font-bold flex items-center gap-1.5 border ${
                warningsUsed === 0
                  ? 'bg-teal-500/10 border-teal-500/25 text-teal-600 dark:text-teal-400'
                  : warningsUsed + 1 >= maxWarnings
                    ? 'bg-red-500/15 border-red-500/35 text-red-500'
                    : 'bg-amber-500/15 border-amber-500/35 text-amber-600 dark:text-amber-400'
              }`}
              title="عداد التحذيرات"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>
                {warningsUsed}/{maxWarnings}
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              if (confirm('هل أنت متأكد من إنهاء الاختبار وتسليم الإجابات؟')) {
                submitExam();
              }
            }}
            className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
          >
            إنهاء وتسليم
          </button>
        </div>
      </div>

      {!isOnline && (
        <div className="glass-surface border border-amber-500/35 bg-amber-500/10 rounded-2xl p-3 flex items-center justify-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-300">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>انقطع الإنترنت مؤقتاً — إجاباتك محفوظة محلياً ولن يُحتسب هذا الانقطاع كمخالفة</span>
        </div>
      )}

      {evaluatingViolation && (
        <div className="glass-surface rounded-2xl p-3 flex items-center justify-center gap-2 text-xs font-bold text-sky-600 dark:text-sky-400">
          <Sparkles className="w-4 h-4 animate-pulse" />
          جاري مراجعة الحدث عبر المراقب الذكي...
        </div>
      )}

      {quiz?.cameraMicProctoringEnabled && mediaReady && (
        <div className="glass-surface rounded-2xl p-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-16 h-12 rounded-xl overflow-hidden bg-slate-900 shrink-0 border border-slate-300/40 dark:border-white/10">
              <video
                ref={previewVideoRef}
                muted
                playsInline
                autoPlay
                className="w-full h-full object-cover scale-x-[-1]"
              />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Camera
                  className={`w-3.5 h-3.5 shrink-0 ${
                    proctorStatus === 'error'
                      ? 'text-red-500'
                      : proctorStatus === 'checking'
                        ? 'text-sky-500 animate-pulse'
                        : 'text-teal-500'
                  }`}
                />
                <span>
                  {proctorStatus === 'error'
                    ? proctorErrorText || 'تعذر الاتصال بالمراقب'
                    : proctorStatus === 'checking'
                      ? 'جاري فحص اللقطة الآن...'
                      : 'المراقبة الذكية نشطة'}
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {proctorStatus === 'error'
                    ? 'ستتم إعادة المحاولة تلقائياً دون تكرار مزعج'
                    : lastProctorCheckTime
                      ? `آخر فحص ناجح: ${lastProctorCheckTime} · كل 6 ثوانٍ دون حفظ الفيديو`
                      : 'فحص لحظي كل 6 ثوانٍ وعند رصد كلام دون حفظ الفيديو'}
                </span>
                {proctorStatus === 'error' && (
                  <button
                    type="button"
                    onClick={() => void runMediaProctorCheck(false, undefined, true)}
                    className="px-2 py-0.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-[10px] transition-colors"
                  >
                    إعادة الفحص الآن
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 pl-1">
            {micLevel >= 16 && (
              <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                رُصد صوت
              </span>
            )}
            <Mic className={`w-4 h-4 ${micLevel >= 16 ? 'text-amber-500 animate-pulse' : 'text-teal-500'}`} />
            <div className="w-14 h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  micLevel >= 16 ? 'bg-amber-500' : 'bg-teal-500'
                }`}
                style={{ width: `${Math.max(4, micLevel)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Question Card */}
      <AnimatePresence mode="wait">
        {currentQuestion && (
          <motion.div
            key={currentQuestion.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="glass-panel rounded-3xl p-6 sm:p-10 space-y-7"
          >
            <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                سؤال {currentQuestionIndex + 1} / {questions.length}
              </span>
              <span className="font-mono tabular-nums text-sky-500">
                {currentQuestion.points} {currentQuestion.points === 1 ? 'نقطة' : 'نقاط'}
              </span>
            </div>

            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white leading-relaxed">
              {currentQuestion.questionText}
            </h2>

            <div className="space-y-3">
              {(currentQuestion.questionType === 'multiple_choice' ||
                currentQuestion.questionType === 'true_false') &&
                Array.isArray(currentQuestion.options) &&
                currentQuestion.options.map((option, idx) => {
                  const chosen = answers[currentQuestion.id] === option;
                  return (
                    <label
                      key={idx}
                      className={`flex items-center justify-between p-4 rounded-2xl border cursor-pointer transition-colors ${
                        chosen
                          ? 'border-sky-500 bg-sky-500/15 text-slate-900 dark:text-white'
                          : 'glass-surface hover:border-sky-500/30 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="font-semibold text-base">{option}</span>
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          chosen ? 'border-sky-500 bg-sky-500' : 'border-slate-400'
                        }`}
                      >
                        {chosen && <span className="w-2 h-2 rounded-full bg-white" />}
                      </span>
                      <input
                        type="radio"
                        name={currentQuestion.id}
                        value={option}
                        checked={chosen}
                        onChange={() => setAnswers({ ...answers, [currentQuestion.id]: option })}
                        className="hidden"
                      />
                    </label>
                  );
                })}

              {currentQuestion.questionType === 'short_answer' && (
                <textarea
                  rows={4}
                  placeholder="اكتب إجابتك هنا..."
                  value={answers[currentQuestion.id] || ''}
                  onChange={(e) => setAnswers({ ...answers, [currentQuestion.id]: e.target.value })}
                  className="glass-input px-4 py-3 rounded-2xl text-sm"
                />
              )}

              {currentQuestion.questionType === 'matching' &&
                !Array.isArray(currentQuestion.options) &&
                Array.isArray(currentQuestion.options?.pairs) && (
                  <div className="space-y-3">
                    {currentQuestion.options.pairs.map((pair, idx) => {
                      const currentSelection = answers[currentQuestion.id]
                        ? JSON.parse(answers[currentQuestion.id])
                        : {};
                      const allPairs =
                        (!Array.isArray(currentQuestion.options) && currentQuestion.options?.pairs) || [];
                      const rightOptions = seededShuffle(
                        allPairs.map((p) => p.right),
                        `${questionSeedRef.current || studentProfile?.uid || studentProfile?.code || 'seed'}:right:${currentQuestion.id}`
                      );
                      return (
                        <div
                          key={idx}
                          className="glass-surface rounded-2xl p-4 flex flex-col sm:flex-row items-center gap-3"
                        >
                          <span className="flex-1 font-bold text-sm text-slate-900 dark:text-white">
                            {pair.left}
                          </span>
                          <select
                            value={currentSelection[pair.left] || ''}
                            onChange={(e) => {
                              const next = { ...currentSelection, [pair.left]: e.target.value };
                              setAnswers({ ...answers, [currentQuestion.id]: JSON.stringify(next) });
                            }}
                            className="glass-input flex-1 px-3 py-2.5 rounded-xl text-sm font-bold"
                          >
                            <option value="">-- اختر الإجابة --</option>
                            {rightOptions.map((opt, oIdx) => (
                              <option key={oIdx} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}

              {currentQuestion.questionType === 'ordering' &&
                Array.isArray(currentQuestion.options) && (
                  <div className="space-y-2.5">
                    {(() => {
                      const items: string[] = answers[currentQuestion.id]
                        ? JSON.parse(answers[currentQuestion.id])
                        : [...currentQuestion.options];
                      return items.map((item, idx) => (
                        <div
                          key={idx}
                          className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3">
                            <span className="w-7 h-7 rounded-lg bg-sky-600 text-white text-xs font-mono font-bold flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <span className="font-bold text-sm text-slate-900 dark:text-white">{item}</span>
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => {
                                const next = [...items];
                                [next[idx], next[idx - 1]] = [next[idx - 1], next[idx]];
                                setAnswers({ ...answers, [currentQuestion.id]: JSON.stringify(next) });
                              }}
                              className="px-2.5 py-1.5 rounded-lg glass-surface text-xs font-bold disabled:opacity-30"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={idx === items.length - 1}
                              onClick={() => {
                                const next = [...items];
                                [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                                setAnswers({ ...answers, [currentQuestion.id]: JSON.stringify(next) });
                              }}
                              className="px-2.5 py-1.5 rounded-lg glass-surface text-xs font-bold disabled:opacity-30"
                            >
                              ↓
                            </button>
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Navigation & Progress */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          disabled={currentQuestionIndex === 0}
          onClick={() => setCurrentQuestionIndex((p) => p - 1)}
          className="px-6 py-3 rounded-xl glass-surface font-bold text-sm disabled:opacity-30"
        >
          السابق
        </button>

        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          تمت الإجابة: {answeredCount} / {questions.length}
        </div>

        <button
          type="button"
          disabled={currentQuestionIndex === questions.length - 1}
          onClick={() => setCurrentQuestionIndex((p) => p + 1)}
          className="px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm disabled:opacity-30"
        >
          التالي
        </button>
      </div>

      {/* Warning / Smart Excuse Grace Modal */}
      {warningModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[120] flex items-center justify-center p-4">
          <div className="glass-panel bg-white/95 dark:bg-slate-900/95 rounded-3xl p-7 max-w-md w-full text-center space-y-5">
            <div
              className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border ${
                warningModal.action === 'allow_call_grace'
                  ? 'bg-sky-500/15 border-sky-500/30 text-sky-500'
                  : warningModal.classification === 'multi_tab' ||
                      warningModal.classification === 'security_violation' ||
                      warningModal.classification === 'active_call'
                    ? 'bg-red-500/15 border-red-500/30 text-red-500'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-500'
              }`}
            >
              {warningModal.classification === 'excuse_network' ? (
                <WifiOff className="w-8 h-8" />
              ) : warningModal.classification === 'excuse_battery' ? (
                <BatteryWarning className="w-8 h-8" />
              ) : warningModal.action === 'allow_call_grace' || warningModal.classification === 'active_call' ? (
                <PhoneIncoming className="w-8 h-8" />
              ) : (
                <AlertTriangle className="w-8 h-8" />
              )}
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                {warningModal.classification === 'excuse_network'
                  ? 'عذر تقني: انقطاع أو ضعف الإنترنت'
                  : warningModal.classification === 'excuse_battery'
                    ? 'عذر تقني: انخفاض/نفاد البطارية'
                    : warningModal.action === 'allow_call_grace'
                      ? 'ملاحظة: مكالمة واردة عارضة'
                      : warningModal.classification === 'active_call'
                        ? `تحذير: مكالمة نشطة (${warningModal.warningsUsed}/${warningModal.maxWarnings})`
                        : warningModal.classification === 'multi_tab'
                          ? `تحذير: فتح تبويب ثانٍ (${warningModal.warningsUsed}/${warningModal.maxWarnings})`
                          : warningModal.classification === 'security_violation'
                            ? `تحذير أمني (${warningModal.warningsUsed}/${warningModal.maxWarnings})`
                            : `تحذير مراقبة (${warningModal.warningsUsed}/${warningModal.maxWarnings})`}
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {warningModal.message}
              </p>
              <p className="text-xs text-slate-400">{warningModal.reason}</p>
            </div>
            <button
              type="button"
              onClick={() => setWarningModal(null)}
              className="w-full py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm transition-colors"
            >
              فهمت، متابعة الاختبار
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
