import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import notificationsSendHandler from './api/notifications/send.ts';
import adminBroadcastPushHandler from './api/admin/broadcast-push.ts';
import lessonSceneHandler from './api/ai/lesson-scene.ts';
import studentOtpRequestHandler from './api/auth/student-otp-request.ts';
import studentOtpResetHandler from './api/auth/student-otp-reset.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(firebaseConfigPath)
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'))
  : {};

const isValidFirebaseProject =
  typeof firebaseConfig.projectId === 'string' &&
  firebaseConfig.projectId.length > 0 &&
  firebaseConfig.projectId !== 'remixed-project-id';

const adminApp = isValidFirebaseProject
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId })
  : null;

const adminAuth = adminApp ? getAdminAuth(adminApp) : null;

// Structured JSON logger for observability (never logs secrets, tokens, or passwords)
function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {}
) {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...meta,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 35_000,
    },
  });
}

let cachedAudioAi: GoogleGenAI | null = null;
function getGeminiAudioClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: 24_000,
      },
    });
  }
  return cachedAudioAi;
}

const LESSON_TTS_CACHE_LIMIT = 40;
const lessonTtsCache = new Map<string, string>();
function setLessonTtsCache(key: string, value: string) {
  if (lessonTtsCache.has(key)) {
    lessonTtsCache.delete(key);
  } else if (lessonTtsCache.size >= LESSON_TTS_CACHE_LIMIT) {
    const oldest = lessonTtsCache.keys().next().value;
    if (oldest) lessonTtsCache.delete(oldest);
  }
  lessonTtsCache.set(key, value);
}

type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: unknown;
    steps?: Array<{
      type?: unknown;
      content?: Array<{ type?: unknown; text?: unknown }>;
    }>;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (Array.isArray(obj.steps)) {
    const parts: string[] = [];
    for (const step of obj.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
    }
    const joined = parts.join('').trim();
    if (joined) return joined;
  }
  return '';
}

async function createInteractionWithFallback(
  params: {
    input: unknown;
    system_instruction?: string;
    thinking_level?: ThinkingLevel;
    response_format?: Record<string, unknown>;
    preferQuality?: boolean;
  },
  aiClient?: GoogleGenAI
): Promise<{ output_text: string }> {
  const ai = aiClient ?? getGeminiClient();
  const candidates: Array<{ model: string; thinkingLevel: ThinkingLevel }> = params.preferQuality
    ? [
        { model: 'gemini-helium', thinkingLevel: params.thinking_level ?? 'low' },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
      ]
    : [
        { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
        { model: 'gemini-helium', thinkingLevel: 'minimal' },
      ];

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const payload: Record<string, unknown> = {
        model: candidate.model,
        input: params.input,
        generation_config: { thinking_level: candidate.thinkingLevel },
        store: false,
      };
      if (params.system_instruction) {
        payload.system_instruction = params.system_instruction;
      }
      if (params.response_format) {
        payload.response_format = params.response_format;
      }
      const interaction = await ai.interactions.create(
        payload as Parameters<typeof ai.interactions.create>[0]
      );
      const text = extractInteractionText(interaction);
      if (text) {
        return { output_text: text };
      }
      logEvent('warn', 'gemini_model_empty_output', { model: candidate.model });
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('high demand') ||
        msg.includes('timeout') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('AbortError');
      logEvent('warn', 'gemini_model_attempt_failed', {
        model: candidate.model,
        retryable: isRetryable,
        message: msg.slice(0, 180),
      });
      if (!isRetryable) {
        throw err;
      }
    }
  }
  if (lastError) throw lastError;
  return { output_text: '' };
}

// Per-IP sliding window rate limiter with periodic cleanup
const rateBuckets = new Map<string, number[]>();
setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, timestamps] of rateBuckets.entries()) {
    const active = timestamps.filter((ts) => ts >= cutoff);
    if (active.length === 0) rateBuckets.delete(key);
    else rateBuckets.set(key, active);
  }
}, 60_000).unref();

function createRateLimiter(bucketName: string, maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucketName}:${ip}`;
    const now = Date.now();
    const recent = (rateBuckets.get(key) || []).filter((ts) => now - ts < 60_000);
    if (recent.length >= maxPerMinute) {
      logEvent('warn', 'rate_limit_exceeded', { bucket: bucketName, path: req.path });
      res.status(429).json({
        error: 'تم تجاوز الحد المسموح من الطلبات. يرجى الانتظار دقيقة ثم المحاولة مجدداً.',
      });
      return;
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    next();
  };
}

interface DecodedToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  firebase?: { sign_in_provider?: string };
}

async function requireSignedInUser(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!adminAuth) {
    res.status(503).json({ error: 'الخدمة غير متاحة حالياً.' });
    return;
  }
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });
    return;
  }
  try {
    const decoded = (await adminAuth.verifyIdToken(token)) as unknown as DecodedToken;
    (req as Request & { authToken?: DecodedToken }).authToken = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
  }
}

async function requireVerifiedGoogleTeacher(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!adminAuth) {
    res.status(503).json({ error: 'إعدادات الخادم غير مكتملة حالياً.' });
    return;
  }
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'يجب تسجيل الدخول بحساب معلم مصرح له لاستخدام هذه الميزة.' });
    return;
  }
  try {
    const decoded = (await adminAuth.verifyIdToken(token)) as unknown as DecodedToken;
    if (
      !decoded.email_verified ||
      decoded.firebase?.sign_in_provider !== 'google.com'
    ) {
      res.status(403).json({ error: 'هذه الميزة متاحة فقط للمعلمين المسجلين بحساب Google موثق.' });
      return;
    }
    (req as Request & { teacherToken?: DecodedToken }).teacherToken = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
  }
}

const DEFAULT_ORIGINS = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'http://localhost:3000',
  'https://mastery-steel.vercel.app',
];

const envOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const ALLOWED_ORIGINS = new Set([...DEFAULT_ORIGINS, ...envOrigins]);

function fallbackProctorDecision(input: {
  eventType: string;
  warningsUsed: number;
  maxWarnings: number;
  durationAwayMs: number;
  isNativeMobile: boolean;
  activeCallDetected?: boolean;
  callKind?: string;
}) {
  const maxWarnings = Math.max(1, Math.min(10, Math.round(input.maxWarnings || 3)));
  const current = Math.max(0, Math.round(input.warningsUsed || 0));

  if (input.eventType === 'screenshot_shortcut' || input.eventType === 'devtools_shortcut') {
    const next = current + 1;
    const isFinal = next >= maxWarnings;
    return {
      action: isFinal ? 'disqualify' : 'warn',
      severity: 'high' as const,
      classification: 'security_violation' as const,
      reason:
        input.eventType === 'screenshot_shortcut'
          ? 'محاولة أخذ لقطة شاشة أثناء الاختبار'
          : 'محاولة فتح أدوات المطور أثناء الاختبار',
      message: isFinal
        ? `تم استبعادك بعد استنفاد عدد التحذيرات المسموح (${maxWarnings}).`
        : `تحذير أمني (${next}/${maxWarnings}): يُمنع تصوير الشاشة أو استخدام أدوات المطور.`,
    };
  }

  if (
    input.eventType === 'active_call' ||
    (Boolean(input.activeCallDetected) && input.callKind !== 'ringing')
  ) {
    const next = current + 1;
    const isFinal = next >= maxWarnings;
    const callLabel =
      input.callKind === 'voip'
        ? 'مكالمة تطبيق (مثل واتساب أو ماسنجر)'
        : input.callKind === 'cellular'
          ? 'مكالمة هاتفية نشطة'
          : input.callKind === 'mic_hijack'
            ? 'استخدام الميكروفون من مكالمة أو تطبيق آخر'
            : 'مكالمة صوتية أو مرئية نشطة';
    return {
      action: isFinal ? ('disqualify' as const) : ('warn' as const),
      severity: 'high' as const,
      classification: 'active_call' as const,
      reason: `رصد ${callLabel} أثناء الاختبار`,
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بسبب إجراء أو الاستمرار في ${callLabel} (${maxWarnings}/${maxWarnings}).`
        : `تحذير (${next}/${maxWarnings}): تم رصد ${callLabel} أثناء الاختبار. يُرجى إنهاء المكالمة فوراً لتجنب الاستبعاد النهائي.`,
    };
  }

  if (
    input.isNativeMobile &&
    (input.eventType === 'app_background' || input.eventType === 'window_blur') &&
    input.durationAwayMs > 0 &&
    input.durationAwayMs <= 12_000 &&
    current === 0
  ) {
    return {
      action: 'allow_call_grace' as const,
      severity: 'low' as const,
      reason: 'انقطاع قصير محتمل (مكالمة واردة أو تنبيه نظام)',
      message:
        'لاحظنا انقطاعاً قصيراً (قد يكون مكالمة واردة أو إشعار هاتف). سُمح لك بالعودة هذه المرة دون خصم تحذير.',
    };
  }

  const next = current + 1;
  const isFinal = next >= maxWarnings;
  return {
    action: isFinal ? ('disqualify' as const) : ('warn' as const),
    severity: isFinal ? ('high' as const) : ('medium' as const),
    reason: 'مغادرة شاشة الاختبار أثناء المحاولة',
    message: isFinal
      ? `تم استبعادك من الاختبار بعد الوصول للحد الأقصى من التحذيرات (${maxWarnings}/${maxWarnings}).`
      : `تحذير (${next}/${maxWarnings}): يرجى عدم مغادرة شاشة الاختبار لتجنب الاستبعاد.`,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));

  // Basic security headers + strict CORS allowlist (never wildcard '*')
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('X-Frame-Options', 'DENY');
    }
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // Request observability logging for /api/*
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/health') return;
      logEvent('info', 'api_request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  // Global /api rate limit baseline
  app.use('/api', createRateLimiter('api_global', 120));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // ============================================
  // Secure Android App Update Proxy (Private GitHub Releases)
  // Streams APK directly so students never see the GitHub repo URL.
  // ============================================
  const DEFAULT_GITHUB_RELEASES_REPO = 'anwaryousif800-jpg/Mastery';

  function getGitHubReleasesConfig() {
    const repo = String(
      process.env.GITHUB_RELEASES_REPO || process.env.GITHUB_REPO || DEFAULT_GITHUB_RELEASES_REPO
    )
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\/+$/, '');
    const token = String(process.env.GITHUB_RELEASES_TOKEN || '').trim();
    const isValidRepo = /^[a-zA-Z0-9_.\-]+\/[a-zA-Z0-9_.\-]+$/.test(repo);
    return { repo: isValidRepo ? repo : '', token };
  }

  function parseReleaseVersion(tagName: string, assetName: string) {
    // Expected tag formats: "v1.2.0-build.5", "beta-v1.2.0-5", "staging-v1.2.0-5", or "v1.2.0"
    const buildFromTag = tagName.match(/(?:build[.\-_]|-)(\d+)$/i);
    const buildFromAsset = assetName.match(/-(\d+)\.apk$/i);
    const versionFromTag = tagName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
    const versionCode = Number(buildFromTag?.[1] || buildFromAsset?.[1] || 0);
    const versionName =
      versionFromTag?.[1] ||
      tagName.replace(/^(?:beta|staging)-/i, '').replace(/^v/i, '');
    return {
      versionCode: Number.isFinite(versionCode) && versionCode > 0 ? versionCode : 1,
      versionName: versionName.slice(0, 32) || '1.0.0',
    };
  }

  app.get(
    '/api/app-update/latest',
    createRateLimiter('app_update_latest', 40),
    async (req: Request, res: Response) => {
      const { repo, token } = getGitHubReleasesConfig();
      if (!repo) {
        res.json({ available: false, reason: 'not_configured' });
        return;
      }

      const rawChannel = String(req.query.channel || '').toLowerCase();
      const channel = rawChannel === 'beta' || rawChannel === 'staging' ? 'beta' : 'production';
      try {
        const headers: Record<string, string> = {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'itqan-update-proxy',
          'X-GitHub-Api-Version': '2022-11-28',
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const ghRes = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
          headers,
        });
        if (!ghRes.ok) {
          logEvent('warn', 'github_releases_fetch_failed', { status: ghRes.status, channel });
          res.json({ available: false, reason: 'upstream_error' });
          return;
        }

        const releases = (await ghRes.json()) as Array<{
          tag_name: string;
          name?: string;
          body?: string;
          draft?: boolean;
          prerelease?: boolean;
          assets?: Array<{ id: number; name: string; size?: number }>;
        }>;

        let match: (typeof releases)[number] | null = null;
        let matchApk: { id: number; name: string; size?: number } | null = null;
        let matchVersionCode = 0;
        let matchVersionName = '';
        for (const rel of releases) {
          if (rel.draft) continue;
          const isBetaRelease = Boolean(rel.prerelease) || /^(?:beta|staging)-/i.test(rel.tag_name || '');
          if (channel === 'beta' ? !isBetaRelease : isBetaRelease) continue;
          const apk = rel.assets?.find((a) => a.name.toLowerCase().endsWith('.apk'));
          if (!apk) continue;
          const parsed = parseReleaseVersion(rel.tag_name, apk.name);
          if (!match || parsed.versionCode > matchVersionCode) {
            match = rel;
            matchApk = apk;
            matchVersionCode = parsed.versionCode;
            matchVersionName = parsed.versionName;
          }
        }

        if (!match || !matchApk) {
          res.json({ available: false, reason: 'no_matching_release', channel });
          return;
        }

        const rawNotes = String(match.body || '').trim();
        const forceUpdate = rawNotes.includes('[FORCE_UPDATE]');
        const cleanNotes = rawNotes.replace(/\[FORCE_UPDATE\]/g, '').trim().slice(0, 1000);

        res.json({
          available: true,
          channel,
          latestVersionCode: matchVersionCode,
          latestVersionName: matchVersionName,
          releaseNotes: cleanNotes || `تحديث جديد لمنصة إتقان (${matchVersionName}).`,
          forceUpdate,
          downloadUrl: `/api/app-update/download?assetId=${encodeURIComponent(String(matchApk.id))}`,
        });
      } catch (err) {
        logEvent('error', 'app_update_latest_error', { type: err instanceof Error ? err.name : 'Error' });
        res.json({ available: false, reason: 'network_error' });
      }
    }
  );

  app.get(
    '/api/app-update/download',
    createRateLimiter('app_update_download', 20),
    async (req: Request, res: Response) => {
      const { repo, token } = getGitHubReleasesConfig();
      const assetId = String(req.query.assetId || '').trim();
      if (!repo || !/^\d{1,20}$/.test(assetId)) {
        res.status(400).json({ error: 'رابط تحميل التحديث غير صالح.' });
        return;
      }

      try {
        const headers: Record<string, string> = {
          Accept: 'application/octet-stream',
          'User-Agent': 'itqan-update-proxy',
          'X-GitHub-Api-Version': '2022-11-28',
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const upstream = await fetch(
          `https://api.github.com/repos/${repo}/releases/assets/${assetId}`,
          { headers, redirect: 'follow' }
        );
        if (!upstream.ok || !upstream.body) {
          logEvent('warn', 'apk_proxy_download_failed', { status: upstream.status });
          res.status(404).json({ error: 'ملف التحديث غير متاح حالياً.' });
          return;
        }

        const contentLength = upstream.headers.get('content-length');
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', 'attachment; filename="itqan-update.apk"');
        res.setHeader('Cache-Control', 'private, max-age=300');
        if (contentLength) res.setHeader('Content-Length', contentLength);

        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
      } catch (err) {
        logEvent('error', 'apk_proxy_stream_error', { type: err instanceof Error ? err.name : 'Error' });
        if (!res.headersSent) {
          res.status(500).json({ error: 'تعذر تنزيل ملف التحديث. يرجى المحاولة لاحقاً.' });
        } else {
          res.end();
        }
      }
    }
  );

  // ============================================
  // AI Endpoint 1: Student Login Help Assistant
  // ============================================
  app.post(
    '/api/ai/student-help',
    createRateLimiter('ai_student_help', 25),
    async (req: Request, res: Response) => {
      try {
        const body = req.body as {
          message?: unknown;
          history?: unknown;
          context?: {
            currentError?: unknown;
            enteredIdentifier?: unknown;
            studentAccount?: {
              name?: unknown;
              code?: unknown;
              username?: unknown;
              contactEmail?: unknown;
              subjectTag?: unknown;
            };
          };
        };

        const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1000) : '';
        if (!message) {
          res.status(400).json({ error: 'يرجى كتابة سؤالك أو المشكلة التي تواجهها.' });
          return;
        }

        const rawHistory = Array.isArray(body?.history) ? body.history.slice(-8) : [];
        const currentError =
          typeof body?.context?.currentError === 'string'
            ? body.context.currentError.trim().slice(0, 300)
            : '';
        const enteredIdentifier =
          typeof body?.context?.enteredIdentifier === 'string'
            ? body.context.enteredIdentifier.trim().slice(0, 120)
            : '';

        // Allowlist non-secret fields only for signed-in student context (never accept password)
        const rawAccount = body?.context?.studentAccount;
        const safeStudentLines: string[] = [];
        if (rawAccount && typeof rawAccount === 'object') {
          const sName =
            typeof rawAccount.name === 'string' ? rawAccount.name.trim().slice(0, 120) : '';
          const sUsername =
            typeof rawAccount.username === 'string' ? rawAccount.username.trim().slice(0, 100) : '';
          const sCode =
            typeof rawAccount.code === 'string' ? rawAccount.code.trim().slice(0, 60) : '';
          const sEmail =
            typeof rawAccount.contactEmail === 'string'
              ? rawAccount.contactEmail.trim().slice(0, 160)
              : '';
          const sSubject =
            typeof rawAccount.subjectTag === 'string'
              ? rawAccount.subjectTag.trim().slice(0, 100)
              : '';
          if (sUsername && sCode) {
            if (sName) safeStudentLines.push(`الاسم: ${sName}`);
            safeStudentLines.push(`اسم المستخدم (Username): ${sUsername}`);
            safeStudentLines.push(`كود الطالب: ${sCode}`);
            if (sEmail) safeStudentLines.push(`البريد المسجّل: ${sEmail}`);
            if (sSubject) safeStudentLines.push(`المادة / المجموعة: ${sSubject}`);
          }
        }

        const systemInstruction = `أنت المساعد الذكي الرسمي للدعم الفني في منصة "إتقان" للاختبارات الإلكترونية، ومهمتك الوحيدة هي مساعدة الطلاب الذين يواجهون صعوبة في تسجيل الدخول أو دخول الاختبار.

حقائق النظام الدقيقة في منصة إتقان:
1. الطالب لا ينشئ حسابه بنفسه؛ بل يقوم المعلم بإضافة حساب الطالب مسبقاً وتسليمه:
   - اسم المستخدم (Username) بالحروف الإنجليزية بدون مسافات (مثل: ahmed_101) أو البريد المرتبط بالمنصة.
   - كلمة المرور (6 أحرف/أرقام على الأقل).
   - كود الطالب (مثل ST-101) هو رقم تعريفي للامتحان وليس بالضرورة اسم المستخدم.
2. أسباب وحلول أشهر الأخطاء:
   - "اسم المستخدم أو كلمة المرور غير صحيحة": تأكد من تحويل لوحة المفاتيح للإنجليزية، إغلاق Caps Lock، عدم وجود مسافات زائدة، أو كتابة اسم المستخدم (وليس الاسم الكامل بالعربية أو كود الطالب). إذا استمر الخطأ تواصل مع المعلم لتأكيد أو تجديد كلمة المرور.
   - "لم يتم العثور على ملف الطالب": الحساب غير مكتمل في قاعدة بيانات المعلم، يجب مراجعة المعلم.
   - "لا توجد اختبارات متاحة": إما لم ينشر المعلم اختباراً بعد أو حسابك مرتبط بمعلم آخر.
   - "الاختبار خاص ولم يتم إضافتك إليه": هذا الاختبار مخصص لطلاب محددين ويجب أن يضيفك المعلم إلى قائمة طلاب الاختبار.
   - "لم يبدأ وقت هذا الاختبار بعد" أو "انتهى الوقت المحدد": يجب الالتزام بنافذة الوقت المحددة من المعلم.
   - "تم استبعادك" أو "استنفدت جميع المحاولات": اطلب من المعلم منحك فرصة إضافية (إعادة فتح المحاولة) من لوحة التحكم.
3. مشاركة بيانات حساب الطالب:
   - إذا توفرت في السياق "بيانات الحساب الموثّق للطالب المسجّل حالياً"، فأجب بكل وضوح وأرسل له بياناته الشخصية المسموح بها عند السؤال عنها (الاسم، اسم المستخدم Username، كود الطالب، البريد المسجّل إن وُجد، المادة أو المجموعة إن وُجدت).
   - لا تشارك أبداً بيانات أي طالب آخر غير الطالب المسجّل حالياً.
   - إذا لم تكن هناك بيانات حساب موثّق في السياق (المستخدم لم يسجّل الدخول بعد)، فلا تخترع أو تخمن أو تعرض أي بيانات حسابات، ووجّه الطالب لكتابة عبارة "نسيت بيانات الدخول" هنا ليبدأ المساعد معه خطوات التحقق من الهوية (الاسم الكامل، كود الطالب، وسيلة التواصل) وإرسال طلب استرجاع آمن لإدارة المنصة.
   - بالنسبة لكلمة المرور: تُحفظ مشفّرة بالكامل داخل نظام المصادقة ولا يمكن عرضها نصاً أبداً؛ إذا سأل عنها الطالب أو نسيها فأخبره بصراحة أن كلمة المرور مشفّرة ولا يمكن إرسالها نصاً، ووجّهه للتواصل مع المعلم لتعيين كلمة مرور جديدة.
4. أسلوب الرد:
   - تحدث بالعربية الواضحة والمطمئنة وبخطوات مرقمة قصيرة ومباشرة.
   - لا تطلب من الطالب إرسال كلمة مروره الحقيقية.
   - إذا سألك الطالب خارج نطاق تسجيل الدخول أو بيانات حسابه أو الاختبارات، أرشده بلطف أنك مخصص لحل مشاكل الدخول والحساب والامتحان فقط.`;

        const inputItems: Array<{
          type: 'user_input' | 'model_output';
          content: Array<{ type: 'text'; text: string }>;
        }> = [];

        for (const turn of rawHistory) {
          if (!turn || typeof turn !== 'object') continue;
          const t = turn as { role?: unknown; text?: unknown };
          const text = typeof t.text === 'string' ? t.text.trim().slice(0, 1200) : '';
          if (!text) continue;
          const type = t.role === 'assistant' ? 'model_output' : 'user_input';
          if (inputItems.length === 0 && type === 'model_output') continue;
          inputItems.push({
            type,
            content: [{ type: 'text', text }],
          });
        }

        const contextNoteParts: string[] = [];
        if (safeStudentLines.length > 0) {
          contextNoteParts.push(
            `بيانات الحساب الموثّق للطالب المسجّل حالياً (يمكنك إرسالها له عند سؤاله):\n${safeStudentLines.join('\n')}`
          );
        }
        if (currentError) contextNoteParts.push(`رسالة الخطأ الظاهرة حالياً للطالب: "${currentError}"`);
        if (enteredIdentifier) {
          contextNoteParts.push(`ما كتبه الطالب في خانة اسم المستخدم: "${enteredIdentifier}"`);
        }

        const enrichedMessage = contextNoteParts.length
          ? `${contextNoteParts.join('\n\n')}\n\nسؤال الطالب: ${message}`
          : message;

        inputItems.push({
          type: 'user_input',
          content: [{ type: 'text', text: enrichedMessage }],
        });

        const interaction = await createInteractionWithFallback({
          system_instruction: systemInstruction,
          input: inputItems,
          thinking_level: 'low',
        });

        const reply = interaction.output_text?.trim();
        if (!reply) {
          res.status(502).json({ error: 'لم يتمكن المساعد من توليد رد في الوقت الحالي.' });
          return;
        }

        res.json({ reply });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'unknown_error';
        logEvent('error', 'ai_student_help_failed', { reason: msg === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : 'provider_error' });
        if (msg === 'GEMINI_API_KEY_MISSING') {
          res.status(503).json({
            error: 'خدمة المساعد الذكي غير مفعّلة حالياً. يرجى مراجعة المعلم.',
          });
          return;
        }
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({
            error: 'الخدمة مزدحمة مؤقتاً. يرجى المحاولة بعد لحظات.',
          });
          return;
        }
        res.status(500).json({ error: 'حدث خطأ أثناء الاتصال بالمساعد. يرجى المحاولة بعد قليل.' });
      }
    }
  );

  // ============================================
  // AI Endpoint 2: Smart Exam Proctoring Advisor (Student Authenticated)
  // ============================================
  app.post(
    '/api/ai/proctor-evaluate',
    createRateLimiter('ai_proctor', 30),
    requireSignedInUser,
    async (req: Request, res: Response) => {
      const body = req.body as {
        eventType?: unknown;
        warningsUsed?: unknown;
        maxWarnings?: unknown;
        durationAwayMs?: unknown;
        isNativeMobile?: unknown;
        studentNote?: unknown;
        previousHistory?: unknown;
        signals?: Record<string, unknown>;
      };

      const allowedEvents = new Set([
        'visibility_hidden',
        'window_blur',
        'app_background',
        'app_exit_return',
        'multi_tab',
        'active_call',
        'resize',
        'screenshot_shortcut',
        'devtools_shortcut',
      ]);
      const eventType =
        typeof body?.eventType === 'string' && allowedEvents.has(body.eventType)
          ? body.eventType
          : 'window_blur';
      const warningsUsed =
        typeof body?.warningsUsed === 'number' && Number.isFinite(body.warningsUsed)
          ? Math.max(0, Math.min(20, Math.round(body.warningsUsed)))
          : 0;
      const maxWarnings =
        typeof body?.maxWarnings === 'number' && Number.isFinite(body.maxWarnings)
          ? Math.max(1, Math.min(10, Math.round(body.maxWarnings)))
          : 3;
      const durationAwayMs =
        typeof body?.durationAwayMs === 'number' && Number.isFinite(body.durationAwayMs)
          ? Math.max(0, Math.min(600_000, Math.round(body.durationAwayMs)))
          : 0;
      const isNativeMobile = Boolean(body?.isNativeMobile);
      const rawSignals = body?.signals && typeof body.signals === 'object' ? body.signals : {};
      const activeCallDetected = Boolean(rawSignals.activeCallDetected);
      const callKind =
        rawSignals.callKind === 'voip' ||
        rawSignals.callKind === 'cellular' ||
        rawSignals.callKind === 'ringing' ||
        rawSignals.callKind === 'mic_hijack'
          ? rawSignals.callKind
          : '';
      const studentNote =
        typeof body?.studentNote === 'string' ? body.studentNote.trim().slice(0, 300) : '';
      const previousHistory =
        typeof body?.previousHistory === 'string'
          ? body.previousHistory.trim().slice(0, 800)
          : '';

      const fallback = fallbackProctorDecision({
        eventType,
        warningsUsed,
        maxWarnings,
        durationAwayMs,
        isNativeMobile,
        activeCallDetected,
        callKind,
      });

      // Deterministic guard: screenshot/devtools/active_call/multi_tab or exhausted warnings always enforce policy
      if (
        eventType === 'screenshot_shortcut' ||
        eventType === 'devtools_shortcut' ||
        eventType === 'multi_tab' ||
        eventType === 'active_call' ||
        (activeCallDetected && callKind !== 'ringing') ||
        warningsUsed + 1 > maxWarnings
      ) {
        res.json(fallback);
        return;
      }

      try {
        const ai = getGeminiClient();
        const prompt = `أنت مراقب امتحانات ذكي وعادل في منصة "إتقان". قيّم الحدث التالي وأصدر قراراً منظماً بصيغة JSON فقط.

تفاصيل الحدث:
- نوع الحدث: ${eventType}
- التحذيرات المستخدمة حتى الآن: ${warningsUsed}
- الحد الأقصى للتحذيرات قبل الاستبعاد: ${maxWarnings}
- مدة الابتعاد عن شاشة الاختبار بالملي ثانية: ${durationAwayMs}
- هل الطالب على تطبيق أندرويد أصلي: ${isNativeMobile ? 'نعم' : 'لا'}
- توضيح الطالب (إن وجد): ${studentNote || 'لا يوجد'}
- سجل الأحداث السابق: ${previousHistory || 'لا يوجد'}

قواعد الحكم العادل:
1. إذا بدا أن الحدث ناتج عن مكالمة هاتفية واردة غير مقصودة أو تنبيه نظام عابر على الهاتف (مثل انقطاع قصير أقل من 15 ثانية مع عدم وجود سوابق أو وجود عذر منطقي أول مرة)، اختر action = "allow_call_grace" و severity = "low" ولا تخصم تحذيراً.
2. إذا كان هناك شك بمغادرة الاختبار أو تشتت، اختر action = "warn" (طالما التحذيرات المستخدمة + 1 أقل من الحد الأقصى) و severity = "medium".
3. إذا كانت التحذيرات المستخدمة + 1 وصلت إلى أو تجاوزت الحد الأقصى ${maxWarnings}، اختر action = "disqualify" و severity = "high".
4. اكتب message قصيرة ومهنية بالعربية للطالب توضح القرار ورقم التحذير إن وجد.
5. اكتب reason مختصراً جداً بالعربية لتسجيله للمعلم.`;

        const interaction = await createInteractionWithFallback({
          system_instruction:
            'أنت نظام مراقبة اختبارات عادل ودقيق يفرّق بين المكالمات الواردة العارضة ومخالفات الغش المتعمدة ويعيد JSON مطابق للمخطط.',
          input: prompt,
          thinking_level: 'low',
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                action: {
                  type: 'string',
                  enum: ['allow_call_grace', 'warn', 'disqualify'],
                },
                severity: {
                  type: 'string',
                  enum: ['low', 'medium', 'high'],
                },
                message: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['action', 'severity', 'message', 'reason'],
            },
          },
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          res.json(fallback);
          return;
        }
        const parsed = JSON.parse(rawJson) as {
          action?: string;
          severity?: string;
          message?: string;
          reason?: string;
        };
        const validActions = new Set(['allow_call_grace', 'warn', 'disqualify']);
        const action = validActions.has(parsed.action || '')
          ? (parsed.action as 'allow_call_grace' | 'warn' | 'disqualify')
          : fallback.action;
        const enforcedAction =
          action === 'warn' && warningsUsed + 1 >= maxWarnings ? 'disqualify' : action;
        const severity =
          enforcedAction === 'disqualify'
            ? 'high'
            : enforcedAction === 'allow_call_grace'
              ? 'low'
              : 'medium';

        res.json({
          action: enforcedAction,
          severity,
          message:
            typeof parsed.message === 'string' && parsed.message.trim()
              ? parsed.message.trim().slice(0, 350)
              : fallback.message,
          reason:
            typeof parsed.reason === 'string' && parsed.reason.trim()
              ? parsed.reason.trim().slice(0, 200)
              : fallback.reason,
        });
      } catch (err: unknown) {
        logEvent('warn', 'ai_proctor_fallback', {
          reason: err instanceof Error && err.message === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : 'provider_error',
        });
        res.json(fallback);
      }
    }
  );

  // ============================================
  // AI Endpoint 3: Teacher Multi-Format File-to-Questions Extractor
  // ============================================
  app.post(
    '/api/ai/extract-questions',
    createRateLimiter('ai_extract', 15),
    requireVerifiedGoogleTeacher,
    async (req: Request, res: Response) => {
      try {
        const body = req.body as {
          fileName?: unknown;
          mimeType?: unknown;
          base64Data?: unknown;
          textContent?: unknown;
          subject?: unknown;
          defaultPoints?: unknown;
          maxQuestions?: unknown;
          extraInstructions?: unknown;
        };

        const fileName = typeof body?.fileName === 'string' ? body.fileName.trim() : 'notes';
        const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
        const base64Data = typeof body?.base64Data === 'string' ? body.base64Data.trim() : '';
        const rawTextContent =
          typeof body?.textContent === 'string' ? body.textContent.trim() : '';
        const defaultSubject =
          typeof body?.subject === 'string' && body.subject.trim()
            ? body.subject.trim().slice(0, 80)
            : 'عام';
        const defaultPoints =
          typeof body?.defaultPoints === 'number' && body.defaultPoints >= 0.5 && body.defaultPoints <= 100
            ? body.defaultPoints
            : 1;
        const maxQuestions =
          typeof body?.maxQuestions === 'number'
            ? Math.min(60, Math.max(1, Math.round(body.maxQuestions)))
            : 25;
        const extraInstructions =
          typeof body?.extraInstructions === 'string'
            ? body.extraInstructions.trim().slice(0, 500)
            : '';

        if (!base64Data && !rawTextContent) {
          res.status(400).json({ error: 'يرجى رفع ملف أو لصق محتوى المذكرة أولاً.' });
          return;
        }

        type AllowedImageMime = 'image/png' | 'image/webp' | 'image/jpeg' | 'image/heic' | 'image/heif';
        const ext = path.extname(fileName).toLowerCase();
        const multimodalBlocks: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: AllowedImageMime; data: string }
          | { type: 'document'; mime_type: 'application/pdf'; data: string }
        > = [];

        if (rawTextContent) {
          multimodalBlocks.push({
            type: 'text',
            text: `محتوى النص المرفق:\n${rawTextContent.slice(0, 120000)}`,
          });
        }

        if (base64Data) {
          const buffer = Buffer.from(base64Data, 'base64');
          if (buffer.byteLength > 20 * 1024 * 1024) {
            res.status(413).json({ error: 'حجم الملف كبير جداً. الحد الأقصى المسموح 20 ميجابايت.' });
            return;
          }

          if (mimeType === 'application/pdf' || ext === '.pdf') {
            multimodalBlocks.push({
              type: 'document',
              mime_type: 'application/pdf',
              data: base64Data,
            });
          } else if (
            mimeType.startsWith('image/') ||
            ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'].includes(ext)
          ) {
            const allowedImgMimes: AllowedImageMime[] = [
              'image/png',
              'image/webp',
              'image/jpeg',
              'image/heic',
              'image/heif',
            ];
            let resolvedImgMime: AllowedImageMime = 'image/jpeg';
            if (allowedImgMimes.includes(mimeType as AllowedImageMime)) {
              resolvedImgMime = mimeType as AllowedImageMime;
            } else if (ext === '.png') {
              resolvedImgMime = 'image/png';
            } else if (ext === '.webp') {
              resolvedImgMime = 'image/webp';
            } else if (ext === '.heic') {
              resolvedImgMime = 'image/heic';
            } else if (ext === '.heif') {
              resolvedImgMime = 'image/heif';
            }
            multimodalBlocks.push({
              type: 'image',
              mime_type: resolvedImgMime,
              data: base64Data,
            });
          } else if (
            ext === '.docx' ||
            mimeType ===
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          ) {
            const result = await mammoth.extractRawText({ buffer });
            const extractedText = result.value?.trim() || '';
            if (!extractedText) {
              res.status(400).json({
                error: 'تعذر استخراج نص من ملف Word. تأكد من أن الملف غير فارغ أو محمي.',
              });
              return;
            }
            multimodalBlocks.push({
              type: 'text',
              text: `نص مستخرج من ملف Word (${fileName}):\n${extractedText.slice(0, 120000)}`,
            });
          } else if (
            ['.xlsx', '.xls', '.csv'].includes(ext) ||
            mimeType.includes('spreadsheet') ||
            mimeType.includes('excel') ||
            mimeType === 'text/csv'
          ) {
            const wb = XLSX.read(buffer, { type: 'buffer' });
            const sheetsText = wb.SheetNames.map((name) => {
              const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
              return `--- ورقة: ${name} ---\n${csv}`;
            }).join('\n\n');
            if (!sheetsText.trim()) {
              res.status(400).json({ error: 'ملف الجداول فارغ.' });
              return;
            }
            multimodalBlocks.push({
              type: 'text',
              text: `محتوى مستخرج من ملف الجداول (${fileName}):\n${sheetsText.slice(0, 120000)}`,
            });
          } else if (
            mimeType.startsWith('text/') ||
            ['.txt', '.md', '.json', '.html', '.htm', '.rtf'].includes(ext)
          ) {
            const textDecoded = buffer.toString('utf-8').trim();
            if (!textDecoded) {
              res.status(400).json({ error: 'الملف النصي فارغ.' });
              return;
            }
            multimodalBlocks.push({
              type: 'text',
              text: `محتوى الملف (${fileName}):\n${textDecoded.slice(0, 120000)}`,
            });
          } else if (ext === '.doc') {
            res.status(400).json({
              error: 'ملفات .doc القديمة غير مدعومة مباشرة. يرجى حفظ الملف بصيغة .docx أو PDF ثم إعادة المحاولة.',
            });
            return;
          } else {
            res.status(400).json({
              error:
                'صيغة الملف غير مدعومة. الصيغ المدعومة: PDF، صور (PNG/JPG/WEBP)، Word (.docx)، Excel/CSV، أو ملفات نصية (.txt/.md).',
            });
            return;
          }
        }

        const prompt = `حلل المحتوى المرفق واستخرج منه أسئلة اختبار منظمة ودقيقة بصيغة JSON.
المادة الافتراضية: "${defaultSubject}"
الدرجة الافتراضية لكل سؤال: ${defaultPoints}
الحد الأقصى للأسئلة المطلوب استخراجها: ${maxQuestions}
${extraInstructions ? `تعليمات إضافية من المعلم: ${extraInstructions}` : ''}

قواعد الاستخراج:
1. إذا كانت المذكرة تحتوي على أسئلة جاهزة (اختيار من متعدد، صح أو خطأ، توصيل، ترتيب، مقالي قصير)، استخرجها بدقة كما هي مع استخراج الإجابة الصحيحة إن وُجدت أو استنتاجها علمياً بدقة.
2. إذا كانت المذكرة عبارة عن شرح دروس فقط بدون أسئلة جاهزة، قم بتوليد أسئلة اختبار عالية الجودة تغطي أهم المفاهيم في المذكرة.
3. بالنسبة لنوع "multiple_choice": يجب أن يحتوي options على 3 أو 4 خيارات واضحة، ويجب أن يكون correctAnswer مطابقاً تماماً حرفياً لأحد عناصر options.
4. بالنسبة لنوع "true_false": اجعل options دائماً ["صح", "خطأ"] واجعل correctAnswer إما "صح" أو "خطأ".
5. بالنسبة لنوع "matching": ضع أزواج التوصيل في matchingPairs (كل عنصر فيه left و right).
6. بالنسبة لنوع "ordering": ضع العناصر بالترتيب الصحيح في options.
7. بالنسبة لنوع "short_answer": ضع الإجابة النموذجية المختصرة في correctAnswer و options فارغاً [].
8. اكتب الأسئلة بنفس لغة المذكرة (العربية للمذكرات العربية، والإنجليزية لمذكرات اللغات/العلوم الإنجليزية).`;

        multimodalBlocks.push({ type: 'text', text: prompt });

        const interaction = await createInteractionWithFallback({
          system_instruction:
            'أنت خبير تربوي متخصص في استخراج وتفريغ الأسئلة التعليمية من المذكرات والصور وملفات PDF والمستندات بدقة تامة وتنسيقها في بنية JSON صالحة لبنك الأسئلة.',
          input: multimodalBlocks,
          thinking_level: 'low',
          preferQuality: true,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      questionText: { type: 'string' },
                      questionType: {
                        type: 'string',
                        enum: [
                          'multiple_choice',
                          'true_false',
                          'short_answer',
                          'matching',
                          'ordering',
                        ],
                      },
                      options: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                      matchingPairs: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            left: { type: 'string' },
                            right: { type: 'string' },
                          },
                          required: ['left', 'right'],
                        },
                      },
                      correctAnswer: { type: 'string' },
                      points: { type: 'number' },
                      subject: { type: 'string' },
                    },
                    required: ['questionText', 'questionType', 'correctAnswer'],
                  },
                },
              },
              required: ['questions'],
            },
          },
        });

        const rawJson = interaction.output_text?.trim() || '{"questions":[]}';
        let parsed: { questions?: Array<Record<string, unknown>> } = { questions: [] };
        try {
          parsed = JSON.parse(rawJson);
        } catch {
          res.status(502).json({ error: 'تعذر تحليل مخرجات الذكاء الاصطناعي. حاول بملف أوضح أو صفحة أقل.' });
          return;
        }

        const normalized = (Array.isArray(parsed.questions) ? parsed.questions : [])
          .slice(0, maxQuestions)
          .map((q) => {
            const qText = String(q.questionText || '').trim();
            const rawType = String(q.questionType || 'multiple_choice');
            const validTypes = [
              'multiple_choice',
              'true_false',
              'short_answer',
              'matching',
              'ordering',
            ];
            const questionType = validTypes.includes(rawType) ? rawType : 'multiple_choice';
            const points = Math.max(0.5, Number(q.points) || defaultPoints);
            const subject = String(q.subject || defaultSubject).trim() || defaultSubject;

            if (questionType === 'true_false') {
              const ansRaw = String(q.correctAnswer || '').trim();
              const isFalse =
                ansRaw.includes('خطأ') ||
                ansRaw.toLowerCase() === 'false' ||
                ansRaw.toLowerCase() === 'no';
              return {
                questionText: qText,
                questionType: 'true_false',
                options: ['صح', 'خطأ'],
                correctAnswer: isFalse ? 'خطأ' : 'صح',
                points,
                subject,
              };
            }

            if (questionType === 'matching') {
              const pairs = Array.isArray(q.matchingPairs)
                ? q.matchingPairs
                    .map((p: Record<string, unknown>) => ({
                      left: String(p.left || '').trim(),
                      right: String(p.right || '').trim(),
                    }))
                    .filter((p) => p.left && p.right)
                : [];
              return {
                questionText: qText,
                questionType: 'matching',
                options: { pairs },
                correctAnswer: JSON.stringify(pairs),
                points,
                subject,
              };
            }

            if (questionType === 'ordering') {
              const items = Array.isArray(q.options)
                ? q.options.map((o) => String(o).trim()).filter(Boolean)
                : [];
              return {
                questionText: qText,
                questionType: 'ordering',
                options: items,
                correctAnswer: JSON.stringify(items),
                points,
                subject,
              };
            }

            if (questionType === 'short_answer') {
              return {
                questionText: qText,
                questionType: 'short_answer',
                options: [],
                correctAnswer: String(q.correctAnswer || '').trim(),
                points,
                subject,
              };
            }

            const opts = Array.isArray(q.options)
              ? q.options.map((o) => String(o).trim()).filter(Boolean)
              : [];
            let correct = String(q.correctAnswer || '').trim();
            if (opts.length > 0 && !opts.includes(correct)) {
              correct = opts[0];
            }
            return {
              questionText: qText,
              questionType: 'multiple_choice',
              options: opts,
              correctAnswer: correct,
              points,
              subject,
            };
          })
          .filter((q) => q.questionText.length > 0);

        res.json({ questions: normalized });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'unknown_error';
        logEvent('error', 'ai_extract_failed', { reason: msg === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : 'provider_error' });
        if (msg === 'GEMINI_API_KEY_MISSING') {
          res.status(503).json({
            error: 'خدمة تفريغ الأسئلة غير مفعّلة حالياً على الخادم.',
          });
          return;
        }
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({
            error: 'تم بلوغ الحد المؤقت للطلبات. يرجى الانتظار قليلاً ثم إعادة المحاولة.',
          });
          return;
        }
        res.status(500).json({ error: 'تعذر تفريغ الملف بالذكاء الاصطناعي. تأكد من وضوح المحتوى.' });
      }
    }
  );

  // ============================================
  // AI Endpoint 4: Camera & Microphone Proctoring Check (Student Authenticated)
  // Transient snapshot inspection only — never stores video or audio on server.
  // ============================================
  app.post(
    '/api/ai/media-proctor-check',
    createRateLimiter('ai_media_proctor', 30),
    requireSignedInUser,
    async (req: Request, res: Response) => {
      try {
        const body = req.body as {
          imageBase64?: unknown;
          mimeType?: unknown;
          micSpeechDetected?: unknown;
          micLevel?: unknown;
          warningsUsed?: unknown;
          maxWarnings?: unknown;
        };

        const rawImage = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
        const cleanBase64 = rawImage.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        const mimeType =
          body?.mimeType === 'image/png' || body?.mimeType === 'image/webp'
            ? body.mimeType
            : 'image/jpeg';
        const micSpeechDetected = Boolean(body?.micSpeechDetected);
        const micLevel =
          typeof body?.micLevel === 'number' && Number.isFinite(body.micLevel)
            ? Math.max(0, Math.min(100, Math.round(body.micLevel)))
            : 0;
        const warningsUsed =
          typeof body?.warningsUsed === 'number' && Number.isFinite(body.warningsUsed)
            ? Math.max(0, Math.min(20, Math.round(body.warningsUsed)))
            : 0;
        const maxWarnings =
          typeof body?.maxWarnings === 'number' && Number.isFinite(body.maxWarnings)
            ? Math.max(1, Math.min(10, Math.round(body.maxWarnings)))
            : 3;

        if (!cleanBase64 && !micSpeechDetected) {
          res.json({
            violationDetected: false,
            violationType: 'ok',
            action: 'ok',
            severity: 'low',
            message: '',
            reason: '',
          });
          return;
        }

        if (cleanBase64 && cleanBase64.length > 600_000) {
          res.status(413).json({ error: 'حجم لقطة الكاميرا كبير جداً.' });
          return;
        }

        const blocks: Array<
          | { type: 'image'; mime_type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }
          | { type: 'text'; text: string }
        > = [];

        if (cleanBase64) {
          blocks.push({
            type: 'image',
            mime_type: mimeType,
            data: cleanBase64,
          });
        }

        blocks.push({
          type: 'text',
          text: `أنت مراقب امتحانات ذكي ودقيق في منصة "إتقان". افحص لقطة الكاميرا الحالية للطالب (إن وُجدت) وبيانات الميكروفون ثم أعد JSON فقط.

بيانات الميكروفون الحالية:
- هل رُصد كلام/صوت واضح من الميكروفون؟ ${micSpeechDetected ? 'نعم' : 'لا'}
- مستوى الصوت الأقصى النسبي (0-100): ${micLevel}
- التحذيرات المستخدمة حالياً: ${warningsUsed} / ${maxWarnings}

معايير المراقبة الدقيقة:
1. إذا كان "رُصد كلام/صوت واضح" = نعم ومستوى الصوت >= 16 => هذه مخالفة صوتية واضحة (احتمال حديث الطالب أو سؤال شخص بجانبه عن الإجابة). يجب إرجاع violationDetected = true و violationType = "voice_detected".
2. افحص اتجاه رأس الطالب ونظره في الصورة بدقة:
   - "looking_away": إذا كان الطالب يلتفت برأسه أو ينظر بعينيه بشكل واضح لليمين أو اليسار أو للأسفل أو بعيداً عن الشاشة (حتى بدون ظهور هاتف).
   - "camera_blocked": الكاميرا مغطاة أو سوداء أو غير واضحة عمداً.
   - "no_face": وجه الطالب غير ظاهر أو غادر الكادر.
   - "multiple_faces": ظهور أكثر من شخص في الصورة.
   - "phone_or_notes": هاتف أو ورقة/كتاب بيد الطالب أو أمامه.
3. فقط إذا كان وجه الطالب موجّهاً مباشرة للشاشة وحده ولا يوجد هاتف/ملاحظات و"رُصد كلام/صوت" = لا => violationDetected = false و violationType = "ok" و action = "ok".
4. عند وجود مخالفة: إذا كانت (${warningsUsed} + 1) >= ${maxWarnings} اجعل action = "disqualify" وإلا "warn".
5. اكتب message عربية قصيرة ومباشرة للطالب توضّح السبب، وreason مختصراً للمعلم.`,
        });

        const interaction = await createInteractionWithFallback({
          system_instruction:
            'أنت نظام مراقبة بصرية وصوتية عادل للامتحانات الإلكترونية. لا تُبلّغ عن مخالفات إلا بدليل واضح وتُعيد JSON مطابقاً للمخطط فقط.',
          input: blocks,
          thinking_level: 'low',
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                violationDetected: { type: 'boolean' },
                violationType: {
                  type: 'string',
                  enum: [
                    'ok',
                    'camera_blocked',
                    'no_face',
                    'multiple_faces',
                    'phone_or_notes',
                    'looking_away',
                    'voice_detected',
                  ],
                },
                action: {
                  type: 'string',
                  enum: ['ok', 'warn', 'disqualify'],
                },
                severity: {
                  type: 'string',
                  enum: ['low', 'medium', 'high'],
                },
                message: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['violationDetected', 'violationType', 'action', 'severity', 'message', 'reason'],
            },
          },
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          res.status(503).json({
            error: 'تعذر تحليل لقطة الكاميرا عبر الخادم مؤقتاً.',
          });
          return;
        }

        const cleanedJson = rawJson
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();

        const parsed = JSON.parse(cleanedJson) as {
          violationDetected?: boolean;
          violationType?: string;
          action?: string;
          severity?: string;
          message?: string;
          reason?: string;
        };

        const allowedTypes = new Set([
          'ok',
          'camera_blocked',
          'no_face',
          'multiple_faces',
          'phone_or_notes',
          'looking_away',
          'voice_detected',
        ]);
        let violationType = allowedTypes.has(parsed.violationType || '')
          ? parsed.violationType!
          : 'ok';
        let hasViolation = Boolean(parsed.violationDetected) && violationType !== 'ok';

        if (!hasViolation && micSpeechDetected && micLevel >= 18) {
          hasViolation = true;
          violationType = 'voice_detected';
        }

        if (!hasViolation) {
          res.json({
            violationDetected: false,
            violationType: 'ok',
            action: 'ok',
            severity: 'low',
            message: '',
            reason: '',
          });
          return;
        }

        const enforcedAction = warningsUsed + 1 >= maxWarnings ? 'disqualify' : 'warn';
        const fallbackReasons: Record<string, string> = {
          camera_blocked: 'تغطية أو حجب الكاميرا أثناء الاختبار',
          no_face: 'عدم ظهور الطالب أمام الكاميرا',
          multiple_faces: 'ظهور أكثر من شخص في نطاق الكاميرا',
          phone_or_notes: 'رصد هاتف أو ملاحظات غير مسموح بها',
          looking_away: 'إبعاد النظر أو الالتفات بعيداً عن شاشة الاختبار',
          voice_detected: 'رصد صوت كلام أو همس أثناء الاختبار',
        };
        const reason =
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim().slice(0, 160)
            : fallbackReasons[violationType] || 'مخالفة مراقبة الكاميرا أو الميكروفون';
        const message =
          typeof parsed.message === 'string' && parsed.message.trim()
            ? parsed.message.trim().slice(0, 300)
            : enforcedAction === 'disqualify'
              ? `تم استبعادك بعد استنفاد التحذيرات (${maxWarnings}/${maxWarnings}): ${reason}.`
              : `تحذير مراقبة (${warningsUsed + 1}/${maxWarnings}): ${reason}.`;

        res.json({
          violationDetected: true,
          violationType,
          action: enforcedAction,
          severity: enforcedAction === 'disqualify' ? 'high' : 'medium',
          message,
          reason,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'unknown_error';
        logEvent('warn', 'ai_media_proctor_failed', {
          reason: msg === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : 'provider_error',
        });
        res.status(503).json({
          error: 'تعذر فحص لقطة المراقبة مؤقتاً.',
        });
      }
    }
  );

  // ============================================
  // AI Endpoint 5: Extract File/Text -> Arabic Educational Lesson (Teacher Authenticated)
  // ============================================
  app.post(
    '/api/ai/lesson-generate',
    createRateLimiter('ai_lesson_generate', 10),
    requireVerifiedGoogleTeacher,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
          fileName?: unknown;
          mimeType?: unknown;
          base64Data?: unknown;
          rawTextContent?: unknown;
          defaultSubject?: unknown;
          slideCount?: unknown;
          instructions?: unknown;
          includeVisuals?: unknown;
          workContext?: unknown;
        };

        const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
        const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
        const base64Data = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
        const rawTextContent =
          typeof body.rawTextContent === 'string' ? body.rawTextContent.trim() : '';
        const defaultSubject =
          typeof body.defaultSubject === 'string' && body.defaultSubject.trim()
            ? body.defaultSubject.trim().slice(0, 100)
            : 'عام';
        const slideCount =
          typeof body.slideCount === 'number' && Number.isFinite(body.slideCount)
            ? Math.max(4, Math.min(10, Math.round(body.slideCount)))
            : 6;
        const instructions =
          typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 1000) : '';
        const includeVisuals = body.includeVisuals !== false;
        const workContext =
          typeof body.workContext === 'string' ? body.workContext.trim().slice(0, 120) : '';

        if (!base64Data && !rawTextContent) {
          res.status(400).json({ error: 'يرجى رفع ملف أو لصق نص الدرس لتحويله إلى فيديو تعليمي.' });
          return;
        }

        type AllowedImageMime = 'image/png' | 'image/webp' | 'image/jpeg' | 'image/heic' | 'image/heif';
        const ext = path.extname(fileName).toLowerCase();
        const multimodalBlocks: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: AllowedImageMime; data: string }
          | { type: 'document'; mime_type: 'application/pdf'; data: string }
        > = [];

        if (rawTextContent) {
          multimodalBlocks.push({
            type: 'text',
            text: `نص الدرس المرفق:\n${rawTextContent.slice(0, 120000)}`,
          });
        }

        if (base64Data) {
          const buffer = Buffer.from(base64Data, 'base64');
          if (buffer.byteLength > 20 * 1024 * 1024) {
            res.status(413).json({ error: 'حجم الملف كبير جداً. الحد الأقصى المسموح 20 ميجابايت.' });
            return;
          }

          if (mimeType === 'application/pdf' || ext === '.pdf') {
            multimodalBlocks.push({
              type: 'document',
              mime_type: 'application/pdf',
              data: base64Data,
            });
          } else if (
            mimeType.startsWith('image/') ||
            ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'].includes(ext)
          ) {
            const allowedImgMimes: AllowedImageMime[] = [
              'image/png',
              'image/webp',
              'image/jpeg',
              'image/heic',
              'image/heif',
            ];
            let resolvedImgMime: AllowedImageMime = 'image/jpeg';
            if (allowedImgMimes.includes(mimeType as AllowedImageMime)) {
              resolvedImgMime = mimeType as AllowedImageMime;
            } else if (ext === '.png') resolvedImgMime = 'image/png';
            else if (ext === '.webp') resolvedImgMime = 'image/webp';
            else if (ext === '.heic') resolvedImgMime = 'image/heic';
            else if (ext === '.heif') resolvedImgMime = 'image/heif';

            multimodalBlocks.push({
              type: 'image',
              mime_type: resolvedImgMime,
              data: base64Data,
            });
          } else if (
            ext === '.docx' ||
            mimeType ===
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          ) {
            const result = await mammoth.extractRawText({ buffer });
            const extractedText = result.value?.trim() || '';
            if (!extractedText) {
              res.status(400).json({
                error: 'تعذر استخراج نص من ملف Word. تأكد من أن الملف غير فارغ أو محمي.',
              });
              return;
            }
            multimodalBlocks.push({
              type: 'text',
              text: `نص مستخرج من ملف Word (${fileName}):\n${extractedText.slice(0, 120000)}`,
            });
          } else if (
            ['.xlsx', '.xls', '.csv'].includes(ext) ||
            mimeType.includes('spreadsheet') ||
            mimeType.includes('excel') ||
            mimeType === 'text/csv'
          ) {
            const wb = XLSX.read(buffer, { type: 'buffer' });
            const sheetsText = wb.SheetNames.map((name) => {
              const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
              return `--- ورقة: ${name} ---\n${csv}`;
            }).join('\n\n');
            if (!sheetsText.trim()) {
              res.status(400).json({ error: 'ملف الجداول فارغ.' });
              return;
            }
            multimodalBlocks.push({
              type: 'text',
              text: `محتوى مستخرج من ملف الجداول (${fileName}):\n${sheetsText.slice(0, 120000)}`,
            });
          } else if (
            mimeType.startsWith('text/') ||
            ['.txt', '.md', '.json', '.html', '.htm', '.rtf'].includes(ext)
          ) {
            const textDecoded = buffer.toString('utf-8').trim();
            if (!textDecoded) {
              res.status(400).json({ error: 'الملف النصي فارغ.' });
              return;
            }
            multimodalBlocks.push({
              type: 'text',
              text: `محتوى الملف (${fileName}):\n${textDecoded.slice(0, 120000)}`,
            });
          } else if (ext === '.doc') {
            res.status(400).json({
              error: 'ملفات .doc القديمة غير مدعومة مباشرة. يرجى حفظ الملف بصيغة .docx أو PDF ثم إعادة المحاولة.',
            });
            return;
          } else {
            res.status(400).json({
              error:
                'صيغة الملف غير مدعومة. الصيغ المدعومة: PDF، صور (PNG/JPG/WEBP)، Word (.docx)، Excel/CSV، أو ملفات نصية (.txt/.md).',
            });
            return;
          }
        }

        const visualsRules = includeVisuals
          ? `6. الرسومات التوضيحية والأشكال البصرية (مهم جداً — نوّع الأشكال بين الشرائح ولا تكرر نفس الشكل مرتين متتاليتين):
   - "diagramType": اختر أنسب رسم توضيحي للفكرة من:
     * "steps" (خطوات متسلسلة بأسهم)
     * "cycle" (دورة متكررة أو عملية مستمرة)
     * "compare" (مقارنة بين عنصرين أو قبل/بعد أو مميزات/عيوب)
     * "timeline" (تسلسل زمني أو مراحل تاريخية)
     * "hierarchy" (فكرة رئيسية تتفرع لمكونات)
     * "bars" (رسم بياني بالأعمدة لقيم/أوزان نسبية من 10 إلى 100)
     * "equation" (معادلة بصرية: سبب + عامل = نتيجة)
     * "none" (فقط لشريحة الترحيب البسيطة إذا لم يلزم رسم)
   - "diagramTitle": عنوان قصير ومعبّر للرسم التوضيحي (بحد أقصى 60 حرفاً).
   - "diagramItems": من 2 إلى 4 عناصر مختصرة جداً للرسم، كل عنصر يحتوي على:
     * "label": عنوان العنصر (2-4 كلمات قصيرة واضحة).
     * "detail": وصف موجز جداً (بحد أقصى 80 حرفاً).
     * "value": رقم بين 10 و 100 (إجباري عند اختيار "bars" ومناسب للمقارنة الرقمية).
   - "visualIcon": أيقونة تعبّر عن موضوع الشريحة من (lightbulb, briefcase, flask, gear, compass, chart, shield, layers, heart, rocket, scale, cpu).
7. مواقف حقيقية من أرض الواقع وبيئة العمل (إجباري في معظم شرائح الشرح):
   - "realWorldScenario": كائن يربط المفهوم بموقف عملي حقيقي ملموس في ${workContext ? `مجال "${workContext}"` : 'الحياة العملية وبيئة العمل المناسبة لمادة الدرس (مثل: موقع هندسي، عيادة/مستشفى، شركة/متجر، مصنع، مختبر، فريق برمجة، أو مواقف الحياة اليومية)'}:
     * "context": اسم المكان أو بيئة العمل (2-4 كلمات، مثال: "في موقع البناء" أو "في قسم خدمة العملاء").
     * "situation": وصف مختصر ومشوّق للموقف الحقيقي الذي واجه العامل أو الطالب وكيف طبّق الفكرة (بحد أقصى 220 حرفاً).
     * "outcome": النتيجة الملموسة أو الدرس العملي المستفاد (بحد أقصى 160 حرفاً).
   - اربط النص الصوتي "narrationScript" بشكل طبيعي بهذا الموقف الواقعي والرسم التوضيحي حتى يشعر الطالب أنه يشاهد فيديو شرح عملي حي!`
          : `6. يمكنك ترك "diagramType" بقيمة "none" إذا لم تتطلب الشريحة رسماً توضيحياً.`;

        const prompt = `اقرأ المحتوى المرفق وفرّغه بدقة، ثم حوّله إلى سيناريو فيديو تعليمي احترافي ومشوّق باللغة العربية الفصحى السلسة المبسطة للطلاب، مدعّم برسومات توضيحية ومواقف حقيقية من أرض الواقع وبيئة العمل.

الإعدادات المطلوبة:
- المادة الدراسية المقترحة: "${defaultSubject}"
- عدد الشرائح (المشاهد) المطلوب: ${slideCount} شرائح (الحد الأقصى 10).
${workContext ? `- مجال التطبيق العملي المطلوب: "${workContext}"` : ''}
${instructions ? `- تعليمات إضافية من المعلم: "${instructions}"` : ''}

قواعد الإخراج الصارمة:
1. "title": عنوان جذاب وواضح للدرس (بحد أقصى 120 حرفاً).
2. "subject": اسم المادة الدراسية بالعربية.
3. "summary": ملخص مركز للدرس في جملتين إلى 3 جمل واضحة (بحد أقصى 600 حرف).
4. "slides": مصفوفة مرتبة تبدأ بشريحة مقدمة وترحيب بالطلاب، تليها شرائح الشرح المتسلسل للأفكار الأساسية والأشكال التوضيحية والأمثلة العملية، وتنتهي بشريحة خلاصة ونصيحة تطبيقية.
5. لكل شريحة:
   - "title": عنوان مختصر للشريحة (بحد أقصى 100 حرف).
   - "bulletPoints": من 2 إلى 3 نقاط قصيرة ومباشرة وواضحة للعرض على الشاشة (كل نقطة بحد أقصى 150 حرفاً).
   - "keyConcept": أهم معلومة أو قاعدة أو تعريف يجب أن يتذكره الطالب (بحد أقصى 200 حرف).
   - "narrationScript": نص صوتي طبيعي جداً يشرحه المعلم للطلاب وكأنه يتحدث معهم في حصة تفاعلية باللغة العربية الواضحة ويشير إلى المثال الواقعي والشكل التوضيحي (من 40 إلى 110 كلمات تقريباً، بدون رموز أو إيموجي أو تنسيق Markdown).
   - "visualAccent": اختر واحداً من (sky, teal, amber, indigo, emerald, rose).
   - "suggestedDurationSec": المدة التقريبية لقراءة الشرح الصوتي بالثواني (بين 14 و 60 ثانية).
${visualsRules}`;

        multimodalBlocks.push({ type: 'text', text: prompt });

        const interaction = await createInteractionWithFallback({
          preferQuality: true,
          thinking_level: 'low',
          system_instruction:
            'أنت خبير تربوي ومصمم محتوى فيديو تعليمي باللغة العربية لمنصة إتقان. مهمتك تفريغ الملفات التعليمية بدقة وتحويلها إلى شرائح واضحة وسيناريو صوتي جذاب بصيغة JSON فقط بدون أي نص خارجي.',
          input: multimodalBlocks,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                subject: { type: 'string' },
                summary: { type: 'string' },
                slides: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      bulletPoints: { type: 'array', items: { type: 'string' } },
                      keyConcept: { type: 'string' },
                      narrationScript: { type: 'string' },
                      visualAccent: {
                        type: 'string',
                        enum: ['sky', 'teal', 'amber', 'indigo', 'emerald', 'rose'],
                      },
                      suggestedDurationSec: { type: 'number' },
                      diagramType: {
                        type: 'string',
                        enum: ['none', 'steps', 'cycle', 'compare', 'timeline', 'hierarchy', 'bars', 'equation'],
                      },
                      diagramTitle: { type: 'string' },
                      diagramItems: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            label: { type: 'string' },
                            detail: { type: 'string' },
                            value: { type: 'number' },
                          },
                          required: ['label'],
                        },
                      },
                      realWorldScenario: {
                        type: 'object',
                        properties: {
                          context: { type: 'string' },
                          situation: { type: 'string' },
                          outcome: { type: 'string' },
                        },
                        required: ['context', 'situation', 'outcome'],
                      },
                      visualIcon: {
                        type: 'string',
                        enum: [
                          'lightbulb',
                          'briefcase',
                          'flask',
                          'gear',
                          'compass',
                          'chart',
                          'shield',
                          'layers',
                          'heart',
                          'rocket',
                          'scale',
                          'cpu',
                        ],
                      },
                    },
                    required: [
                      'title',
                      'bulletPoints',
                      'keyConcept',
                      'narrationScript',
                      'visualAccent',
                      'suggestedDurationSec',
                    ],
                  },
                },
              },
              required: ['title', 'subject', 'summary', 'slides'],
            },
          },
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          throw new Error('EMPTY_LESSON_RESPONSE');
        }

        const cleanedJson = rawJson
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;

        const allowedAccents = new Set(['sky', 'teal', 'amber', 'indigo', 'emerald', 'rose']);
        const accentOrder = ['sky', 'teal', 'indigo', 'amber', 'emerald', 'rose'];
        const allowedDiagramTypes = new Set([
          'none',
          'steps',
          'cycle',
          'compare',
          'timeline',
          'hierarchy',
          'bars',
          'equation',
        ]);
        const allowedIcons = new Set([
          'lightbulb',
          'briefcase',
          'flask',
          'gear',
          'compass',
          'chart',
          'shield',
          'layers',
          'heart',
          'rocket',
          'scale',
          'cpu',
        ]);

        const title = String(parsed.title || 'درس تعليمي').trim().slice(0, 200) || 'درس تعليمي';
        const subject = String(parsed.subject || defaultSubject || 'عام').trim().slice(0, 100) || 'عام';
        const summary = String(parsed.summary || '').trim().slice(0, 1000);
        const rawSlides = Array.isArray(parsed.slides) ? parsed.slides : [];

        const slides = rawSlides.slice(0, Math.max(1, Math.min(10, slideCount))).map((item, idx) => {
          const s = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const slideTitle =
            String(s.title || `الجزء ${idx + 1}`).trim().slice(0, 160) || `الجزء ${idx + 1}`;
          const bulletPoints = (Array.isArray(s.bulletPoints) ? s.bulletPoints : [])
            .map((b) => String(b || '').trim().slice(0, 260))
            .filter((b) => b.length > 0)
            .slice(0, 5);
          if (bulletPoints.length === 0) bulletPoints.push(slideTitle);
          const keyConcept = String(s.keyConcept || '').trim().slice(0, 320);
          const narrationScript = (
            String(s.narrationScript || '').trim() ||
            `${slideTitle}. ${bulletPoints.join('. ')}. ${keyConcept}`
          )
            .trim()
            .slice(0, 1200);
          const rawAccent = String(s.visualAccent || '').trim().toLowerCase();
          const visualAccent = allowedAccents.has(rawAccent)
            ? rawAccent
            : accentOrder[idx % accentOrder.length];
          const wordCount = narrationScript.split(/\s+/).filter(Boolean).length;
          const fallbackSec = Math.max(8, Math.min(90, Math.round(wordCount / 2.2) + 3));
          const suggestedRaw = Number(s.suggestedDurationSec);
          const suggestedDurationSec =
            Number.isFinite(suggestedRaw) && suggestedRaw >= 6 && suggestedRaw <= 120
              ? Math.round(suggestedRaw)
              : fallbackSec;

          const slideOut: Record<string, unknown> = {
            title: slideTitle,
            bulletPoints,
            keyConcept,
            narrationScript,
            visualAccent,
            suggestedDurationSec,
          };

          const rawDiagramType = String(s.diagramType || '').trim().toLowerCase();
          if (allowedDiagramTypes.has(rawDiagramType) && rawDiagramType !== 'none') {
            const rawItems = Array.isArray(s.diagramItems) ? s.diagramItems : [];
            const diagramItems = rawItems
              .map((dItem) => {
                const dObj = (dItem && typeof dItem === 'object' ? dItem : {}) as Record<
                  string,
                  unknown
                >;
                const label = String(dObj.label || '').trim().slice(0, 80);
                if (!label) return null;
                const cleanItem: Record<string, unknown> = { label };
                const detail = String(dObj.detail || '').trim().slice(0, 140);
                if (detail) cleanItem.detail = detail;
                const num = Number(dObj.value);
                if (Number.isFinite(num) && num >= 0 && num <= 100) {
                  cleanItem.value = Math.round(num);
                }
                return cleanItem;
              })
              .filter((x): x is Record<string, unknown> => x !== null)
              .slice(0, 5);

            if (diagramItems.length >= 2) {
              slideOut.diagramType = rawDiagramType;
              const diagramTitle = String(s.diagramTitle || '').trim().slice(0, 100);
              if (diagramTitle) slideOut.diagramTitle = diagramTitle;
              slideOut.diagramItems = diagramItems;
            }
          }

          if (s.realWorldScenario && typeof s.realWorldScenario === 'object') {
            const rws = s.realWorldScenario as Record<string, unknown>;
            const ctxText = String(rws.context || '').trim().slice(0, 90);
            const sitText = String(rws.situation || '').trim().slice(0, 260);
            const outText = String(rws.outcome || '').trim().slice(0, 200);
            if (sitText) {
              slideOut.realWorldScenario = {
                context: ctxText || 'تطبيق عملي',
                situation: sitText,
                outcome: outText,
              };
            }
          }

          const rawIcon = String(s.visualIcon || '').trim().toLowerCase();
          if (allowedIcons.has(rawIcon)) {
            slideOut.visualIcon = rawIcon;
          }

          return slideOut;
        });

        if (slides.length === 0) {
          res.status(422).json({
            error: 'تعذر استخراج شرائح تعليمية واضحة من الملف. جرّب ملفاً أوضح أو نصاً أطول.',
          });
          return;
        }

        const durationEstimateSeconds = Math.max(
          10,
          Math.min(
            3600,
            slides.reduce((sum, s) => sum + Number(s.suggestedDurationSec || 18), 0)
          )
        );

        logEvent('info', 'ai_lesson_generated', { slideCount: slides.length });
        res.json({
          lesson: {
            title,
            subject,
            summary,
            slides,
            durationEstimateSeconds,
          },
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'unknown_error';
        logEvent('error', 'ai_lesson_generate_failed', {
          reason: msg === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : msg.slice(0, 120),
        });
        if (msg === 'GEMINI_API_KEY_MISSING') {
          res.status(503).json({ error: 'خدمة المساعد الذكي غير مفعّلة حالياً على الخادم.' });
          return;
        }
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({
            error: 'تم بلوغ الحد المؤقت للطلبات. يرجى الانتظار قليلاً ثم إعادة المحاولة.',
          });
          return;
        }
        res.status(500).json({
          error: 'تعذر تفريغ الملف وتحويله إلى درس تعليمي. تأكد من وضوح المحتوى ثم أعد المحاولة.',
        });
      }
    }
  );

  // ============================================
  // AI Endpoint 5b: Free AI Real-World SVG Scene Illustration (Teacher Authenticated)
  // ============================================
  app.post('/api/ai/lesson-scene', (req: Request, res: Response) => {
    void lessonSceneHandler(req, res);
  });

  // ============================================
  // AI Endpoint 6: Arabic Teacher Narration TTS (Signed-In Teachers & Students)
  // Cached in bounded server LRU Map (max 40 WAV entries).
  // ============================================
  app.post(
    '/api/ai/lesson-tts',
    createRateLimiter('ai_lesson_tts', 30),
    requireSignedInUser,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
          text?: unknown;
          voice?: unknown;
        };

        const text = typeof body.text === 'string' ? body.text.trim() : '';
        const allowedVoices = new Set(['Charon', 'Kore', 'Puck', 'Fenrir', 'Zephyr']);
        const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : 'Charon';
        const voice = allowedVoices.has(requestedVoice) ? requestedVoice : 'Charon';

        if (!text || text.length > 1200) {
          res.status(400).json({ error: 'نص الشرح الصوتي غير صالح (الحد الأقصى 1200 حرف).' });
          return;
        }

        const cacheKey = crypto.createHash('sha256').update(`${voice}:${text}`).digest('hex');
        const cached = lessonTtsCache.get(cacheKey);
        if (cached) {
          setLessonTtsCache(cacheKey, cached);
          res.json({ audioBase64: cached, mimeType: 'audio/wav', cached: true });
          return;
        }

        const audioAi = getGeminiAudioClient();
        const interaction = (await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: 'Clear, warm Arabic teacher explaining a lesson clearly at a steady pace',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ language: 'ar-EG', voice }],
          },
          store: false,
        } as Parameters<typeof audioAi.interactions.create>[0])) as {
          output_audio?: { data?: unknown };
          outputs?: Array<{ type?: unknown; data?: unknown }>;
          steps?: Array<{
            type?: unknown;
            content?: Array<{ type?: unknown; data?: unknown }>;
          }>;
        };

        let audioBase64 = '';
        if (
          typeof interaction?.output_audio?.data === 'string' &&
          interaction.output_audio.data.length > 0
        ) {
          audioBase64 = interaction.output_audio.data;
        } else if (Array.isArray(interaction?.outputs)) {
          for (const out of interaction.outputs) {
            if (out?.type === 'audio' && typeof out.data === 'string' && out.data.length > 0) {
              audioBase64 = out.data;
              break;
            }
          }
        } else if (Array.isArray(interaction?.steps)) {
          for (const step of interaction.steps) {
            if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
            for (const block of step.content) {
              if (
                block?.type === 'audio' &&
                typeof block.data === 'string' &&
                block.data.length > 0
              ) {
                audioBase64 = block.data;
                break;
              }
            }
            if (audioBase64) break;
          }
        }

        if (!audioBase64) {
          throw new Error('EMPTY_AUDIO_RESPONSE');
        }

        setLessonTtsCache(cacheKey, audioBase64);
        res.json({ audioBase64, mimeType: 'audio/wav', cached: false });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'unknown_error';
        logEvent('warn', 'ai_lesson_tts_failed', {
          reason: msg === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : msg.slice(0, 100),
        });
        if (msg === 'GEMINI_API_KEY_MISSING') {
          res.status(503).json({ error: 'خدمة النطق الصوتي غير مفعّلة حالياً على الخادم.' });
          return;
        }
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({ error: 'تم بلوغ الحد المؤقت للخدمة الصوتية. حاول بعد قليل.' });
          return;
        }
        res.status(503).json({ error: 'تعذر توليد الصوت العربي مؤقتاً.' });
      }
    }
  );

  // ============================================
  // Push Notifications Endpoint (FCM HTTP v1)
  // ============================================
  app.all('/api/notifications/send', async (req: Request, res: Response) => {
    await notificationsSendHandler(req, res);
  });

  app.all('/api/admin/broadcast-push', async (req: Request, res: Response) => {
    await adminBroadcastPushHandler(req, res);
  });

  // ============================================
  // Student Password Reset via Free Email OTP
  // ============================================
  app.all('/api/auth/student-otp-request', async (req: Request, res: Response) => {
    await studentOtpRequestHandler(req, res);
  });

  app.all('/api/auth/student-otp-reset', async (req: Request, res: Response) => {
    await studentOtpResetHandler(req, res);
  });

  // Unknown API route JSON 404 (never leak HTML or stack traces)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
  });

  // Global error handler returning clean generic Arabic message
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logEvent('error', 'unhandled_server_error', { type: err?.name || 'Error' });
    res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم. يرجى المحاولة لاحقاً.' });
  });

  // ============================================
  // Frontend Serving (Vite in dev / dist in prod)
  // ============================================
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    logEvent('info', 'server_started', { port, mode: process.env.NODE_ENV || 'development' });
  });
}

startServer().catch((err) => {
  logEvent('error', 'server_start_failed', { type: err instanceof Error ? err.name : 'Error' });
  process.exit(1);
});
