import crypto from 'node:crypto';
import {
  applyStrictCorsAndHeaders,
  checkRateLimit,
  computeChallengeId,
  detectEmailProvider,
  findStudentByIdentifier,
  generateOtpCode,
  getClientIp,
  getGoogleAccessToken,
  getOtpChallenge,
  getOtpHmacSecret,
  getServiceAccount,
  hashOtpValue,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  type ReqLike,
  type ResLike,
  resolveAppChannel,
  resolveOtpRecipientEmail,
  saveOtpChallenge,
  sendOtpEmail,
} from './_otpCore.ts';

const NEUTRAL_SENT_MESSAGE =
  'إذا كان الحساب مسجّلاً لدينا ومرتبطاً ببريد إلكتروني، فقد تم إرسال رمز تحقق (OTP) مكوّن من 6 أرقام إلى بريدك المسجّل. راجع صندوق الوارد أو الرسائل غير المرغوب فيها (Spam) خلال 10 دقائق.';

export default async function handler(req: ReqLike, res: ResLike) {
  if (applyStrictCorsAndHeaders(req, res)) return;

  if (req.method === 'GET') {
    const channel = resolveAppChannel(req.query?.channel);
    const saOk = Boolean(getServiceAccount(channel));
    const provider = detectEmailProvider();
    return res.status(200).json({
      configured: saOk && Boolean(provider),
      emailReady: Boolean(provider),
      smsReady: false,
      serviceAccountReady: saOk,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }

  const clientIp = getClientIp(req);
  if (!checkRateLimit('otp_req_ip', clientIp, 10, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم تجاوز الحد المسموح لطلبات رمز التحقق. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.',
    });
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    identifier?: unknown;
    appChannel?: unknown;
  };

  const identifier = typeof body.identifier === 'string' ? body.identifier.trim().slice(0, 200) : '';
  const channel = resolveAppChannel(body.appChannel);

  if (identifier.length < 2) {
    return res.status(400).json({
      error: 'يرجى إدخال اسم المستخدم أو كود الطالب أو البريد الإلكتروني أو رقم الهاتف المسجّل.',
    });
  }

  if (!checkRateLimit('otp_req_id', `${channel}:${identifier.toLowerCase()}`, 4, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم إرسال عدة رموز لهذا الحساب مؤخراً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.',
    });
  }

  const sa = getServiceAccount(channel);
  const emailProvider = detectEmailProvider();
  if (!sa) {
    return res.status(503).json({
      error:
        'خدمة إعادة تعيين كلمة المرور غير مفعّلة حالياً على الخادم (مفتاح FIREBASE_SERVICE_ACCOUNT_JSON غير مضبوط). يمكنك التواصل مع المعلم عبر المساعد الذكي.',
    });
  }
  if (!emailProvider) {
    return res.status(503).json({
      error:
        'لم يتم إعداد خدمة إرسال البريد المجاني (Gmail SMTP أو Brevo أو Resend) على الخادم بعد. يمكنك طلب المساعدة من المعلم عبر المساعد الذكي بالأسفل.',
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(sa);
    const student = await findStudentByIdentifier({ sa, accessToken, channel, identifier });

    const recipientEmail = student ? resolveOtpRecipientEmail(student) : '';
    // Anti-enumeration: always return the same neutral response if no account or no valid personal email
    if (!student || !recipientEmail) {
      return res.status(200).json({
        ok: true,
        cooldownSeconds: 60,
        message: NEUTRAL_SENT_MESSAGE,
      });
    }

    const challengeId = computeChallengeId(student.uid, channel);
    const existing = await getOtpChallenge({ sa, accessToken, channel, challengeId });
    const nowMs = Date.now();
    if (existing && !existing.used && nowMs - existing.createdAtMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.max(
        1,
        Math.ceil((OTP_RESEND_COOLDOWN_MS - (nowMs - existing.createdAtMs)) / 1000)
      );
      return res.status(429).json({
        error: `يرجى الانتظار ${waitSeconds} ثانية قبل طلب رمز تحقق جديد.`,
        cooldownSeconds: waitSeconds,
      });
    }

    const otpCode = generateOtpCode();
    const salt = crypto.randomBytes(16).toString('hex');
    const secret = getOtpHmacSecret(sa);
    const otpHash = hashOtpValue(otpCode, salt, secret);

    await saveOtpChallenge({
      sa,
      accessToken,
      channel,
      challengeId,
      challenge: {
        studentUid: student.uid,
        otpHash,
        salt,
        expiresAtMs: nowMs + OTP_TTL_MS,
        createdAtMs: nowMs,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        used: false,
      },
    });

    await sendOtpEmail({
      to: recipientEmail,
      studentName: student.name,
      otpCode,
      channel,
    });

    return res.status(200).json({
      ok: true,
      cooldownSeconds: 60,
      message: NEUTRAL_SENT_MESSAGE,
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        event: 'student_otp_request_failed',
        reason: err instanceof Error ? err.message.slice(0, 80) : 'unknown',
      })
    );
    return res.status(500).json({
      error: 'تعذر إرسال رمز التحقق حالياً. يرجى المحاولة بعد قليل أو مراجعة المعلم.',
    });
  }
}
