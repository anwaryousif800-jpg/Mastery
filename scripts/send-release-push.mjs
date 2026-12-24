import crypto from 'node:crypto';

const serviceAccountRaw =
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FCM_SERVICE_ACCOUNT_JSON || '';
const topic = process.env.FCM_TOPIC || '';
const title = process.env.FCM_TITLE || '';
const body = process.env.FCM_BODY || '';
const downloadUrl = process.env.FCM_DOWNLOAD_URL || '';
const versionCode = process.env.FCM_VERSION_CODE || '';
const versionName = process.env.FCM_VERSION_NAME || '';
const messageType = process.env.FCM_TYPE || 'app_update';
const priority = process.env.FCM_PRIORITY || 'normal';

if (!serviceAccountRaw || !topic || !title) {
  console.log('Skipping FCM push notification (FIREBASE_SERVICE_ACCOUNT_JSON or required fields not set).');
  process.exit(0);
}

let sa;
try {
  sa = JSON.parse(serviceAccountRaw);
} catch {
  console.error('Invalid JSON in FCM_SERVICE_ACCOUNT_JSON.');
  process.exit(1);
}

const projectId = sa.project_id;
const clientEmail = sa.client_email;
const privateKey = sa.private_key;

if (!projectId || !clientEmail || !privateKey) {
  console.error('FCM_SERVICE_ACCOUNT_JSON is missing project_id, client_email, or private_key.');
  process.exit(1);
}

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64url(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );
  const unsigned = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = base64url(signer.sign(privateKey));

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed with HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.access_token;
}

async function sendTopicPush() {
  const accessToken = await getAccessToken();
  const isBetaTopic = topic.toLowerCase().includes('beta');
  const channelId = isBetaTopic ? 'itqan_beta_updates' : 'itqan_updates';
  const channelName = isBetaTopic ? 'beta' : 'production';
  const accentColor = isBetaTopic ? '#F59E0B' : '#0284C7';
  const payload = {
    message: {
      topic,
      notification: {
        title,
        body: body || 'اضغط لتحميل أحدث نسخة من التطبيق وتثبيتها.',
      },
      android: {
        priority: 'HIGH',
        ttl: '86400s',
        notification: {
          channel_id: channelId,
          icon: 'ic_stat_itqan',
          color: accentColor,
          sound: 'default',
          default_vibrate_timings: true,
          notification_priority: 'PRIORITY_HIGH',
        },
      },
      data: {
        type: messageType,
        channel: channelName,
        priority,
        title,
        body: body || 'اضغط لتحميل أحدث نسخة من التطبيق وتثبيتها.',
        ...(downloadUrl ? { downloadUrl, actionUrl: downloadUrl } : {}),
        ...(versionCode ? { versionCode: String(versionCode) } : {}),
        ...(versionName ? { versionName: String(versionName) } : {}),
      },
    },
  };

  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`FCM send failed (${res.status}): ${text}`);
  }
  const result = await res.json();
  console.log(`FCM push sent to topic "${topic}":`, result.name || 'ok');
}

sendTopicPush().catch((err) => {
  console.error('Failed to send FCM push notification:', err instanceof Error ? err.message : err);
  process.exit(1);
});
