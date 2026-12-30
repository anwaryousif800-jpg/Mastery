import {
  applyStrictCorsAndHeaders,
  checkRateLimit,
  computeChallengeId,
  evaluateOtpChallenge,
  findStudentByIdentifier,
  getClientIp,
  getGoogleAccessToken,
  getOtpChallenge,
  getOtpHmacSecret,
  getServiceAccount,
  type ReqLike,
  type ResLike,
  resolveAppChannel,
  saveOtpChallenge,
  updateFirebaseAuthPassword,
} from './_otpCore.ts';

export default async function handler(req: ReqLike, res: ResLike) {
  if (applyStrictCorsAndHeaders(req, res)) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }

  const clientIp = getClientIp(req);
  if (!checkRateLimit('otp_reset_ip', clientIp, 15, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم تجاوز عدد المحاولات المسموح بها مؤقتاً. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.',
    });
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    identifier?: unknown;
    otp?: unknown;
    newPassword?: unknown;
    appChannel?: unknown;
  };

  const identifier = typeof body.identifier === 'string' ? body.identifier.trim().slice(0, 200) : '';
  const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const channel = resolveAppChannel(body.appChannel);

  if (identifier.length < 2) {
    return res.status(400).json({ error: 'بيانات الحساب غير مكتملة.' });
  }
  if (!/^\d{6}$/.test(otp)) {
    return res.status(400).json({ error: 'يجب إدخال رمز تحقق (OTP) مكوّن من 6 أرقام.' });
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    return res.status(400).json({
      error: 'كلمة المرور الجديدة يجب أن تتكون من 6 إلى 128 حرفاً أو رقماً.',
    });
  }

  if (!checkRateLimit('otp_reset_id', `${channel}:${identifier.toLowerCase()}`, 10, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم تجاوز عدد محاولات التحقق لهذا الحساب. يرجى طلب رمز جديد بعد قليل.',
    });
  }

  const sa = getServiceAccount(channel);
  if (!sa) {
    return res.status(503).json({
      error: 'خدمة إعادة تعيين كلمة المرور غير مفعّلة حالياً على الخادم.',
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(sa);
    const student = await findStudentByIdentifier({ sa, accessToken, channel, identifier });
    if (!student) {
      return res.status(400).json({
        error: 'رمز التحقق غير صحيح أو منتهي الصلاحية. تأكد من البيانات أو اطلب رمزاً جديداً.',
      });
    }

    const challengeId = computeChallengeId(student.uid, channel);
    const challenge = await getOtpChallenge({ sa, accessToken, channel, challengeId });
    const secret = getOtpHmacSecret(sa);
    const decision = evaluateOtpChallenge({
      challenge,
      otp,
      secret,
      nowMs: Date.now(),
    });

    if (!decision.ok) {
      if (challenge && decision.code !== 'used') {
        await saveOtpChallenge({
          sa,
          accessToken,
          channel,
          challengeId,
          challenge: {
            ...challenge,
            attempts: decision.nextAttempts ?? challenge.attempts + 1,
            used: decision.shouldLock ? true : challenge.used,
          },
        });
      }

      if (decision.code === 'expired') {
        return res.status(400).json({
          error: 'انتهت صلاحية رمز التحقق. يرجى طلب رمز OTP جديد.',
        });
      }
      if (decision.code === 'locked') {
        return res.status(429).json({
          error: 'تم إيقاف هذا الرمز بعد عدة محاولات خاطئة. يرجى طلب رمز OTP جديد.',
        });
      }
      return res.status(400).json({
        error: 'رمز التحقق غير صحيح أو منتهي الصلاحية. تأكد من الرمز وأعد المحاولة.',
      });
    }

    // Mark OTP as used BEFORE updating password to prevent replay races
    await saveOtpChallenge({
      sa,
      accessToken,
      channel,
      challengeId,
      challenge: {
        ...challenge!,
        attempts: challenge!.attempts + 1,
        used: true,
      },
    });

    await updateFirebaseAuthPassword({
      sa,
      accessToken,
      uid: student.uid,
      newPassword,
    });

    return res.status(200).json({
      ok: true,
      message: 'تم تغيير كلمة المرور بنجاح! يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.',
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        event: 'student_otp_reset_failed',
        reason: err instanceof Error ? err.message.slice(0, 80) : 'unknown',
      })
    );
    return res.status(500).json({
      error: 'تعذر تحديث كلمة المرور حالياً. يرجى طلب رمز جديد والمحاولة مرة أخرى.',
    });
  }
}
