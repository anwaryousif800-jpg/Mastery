package com.itqan.exams;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;

public class ItqanNotificationService extends Service {
    private static final String TAG = "ItqanNotifService";
    public static final String PREFS_NAME = "itqan_notif_prefs";
    public static final String PROD_STATUS_CHANNEL_ID = "itqan_service_status";
    public static final String BETA_STATUS_CHANNEL_ID = "itqan_beta_service_status";
    public static final String PROD_UPDATES_CHANNEL_ID = "itqan_updates";
    public static final String BETA_UPDATES_CHANNEL_ID = "itqan_beta_updates";
    private static final int STATUS_NOTIFICATION_ID = 77001;

    private boolean isBetaBuild() {
        String pkg = getPackageName();
        return pkg.endsWith(".beta") || pkg.endsWith(".staging");
    }

    private String getStatusChannelId() {
        return isBetaBuild() ? BETA_STATUS_CHANNEL_ID : PROD_STATUS_CHANNEL_ID;
    }

    private String getUpdatesChannelId() {
        return isBetaBuild() ? BETA_UPDATES_CHANNEL_ID : PROD_UPDATES_CHANNEL_ID;
    }

    private String getNotificationsCollectionId() {
        return isBetaBuild() ? "beta_notifications" : "notifications";
    }
    private static final long TEACHER_POLL_INTERVAL_SECONDS = 10L;
    private static final long APP_UPDATE_MIN_INTERVAL_MS = 60_000L;
    private static final long RECENT_UNINIT_GRACE_MS = 15L * 60_000L;

    private ScheduledExecutorService scheduler;
    private final AtomicLong lastAppUpdateCheckMs = new AtomicLong(0L);
    private volatile long serviceCreatedAtMs = 0L;

    @Override
    public void onCreate() {
        super.onCreate();
        serviceCreatedAtMs = System.currentTimeMillis();
        ensureChannels();
        if (!startInForegroundSafely()) {
            stopSelf();
            return;
        }
        startPollingLoop();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels();
        if (!startInForegroundSafely()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (scheduler == null || scheduler.isShutdown()) {
            startPollingLoop();
        }
        if (intent != null && "CHECK_NOW".equals(intent.getAction()) && scheduler != null && !scheduler.isShutdown()) {
            scheduler.execute(() -> runChecksSafely(true));
        }
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // Android 12+ (API 31+) restricts starting foreground services from background/task removal.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return;
        }
        try {
            Intent restartIntent = new Intent(getApplicationContext(), ItqanNotificationService.class);
            androidx.core.content.ContextCompat.startForegroundService(getApplicationContext(), restartIntent);
        } catch (Throwable ignored) {
            // Best-effort restart on older Android versions
        }
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        Log.i(TAG, "Foreground service timeout reached; stopping cleanly.");
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;

            NotificationChannel statusChannel = new NotificationChannel(
                getStatusChannelId(),
                isBetaBuild() ? "حالة إشعارات إتقان بروفا" : "حالة استقبال الإشعارات",
                NotificationManager.IMPORTANCE_LOW
            );
            statusChannel.setDescription("إشعار ثابت لضمان وصول التحديثات والتنبيهات الفورية في الخلفية");
            statusChannel.setShowBadge(false);
            statusChannel.setSound(null, null);
            statusChannel.enableVibration(false);
            manager.createNotificationChannel(statusChannel);

            NotificationChannel updatesChannel = new NotificationChannel(
                getUpdatesChannelId(),
                isBetaBuild() ? "تحديثات وتنبيهات إتقان بروفا" : "تحديثات وتنبيهات إتقان",
                NotificationManager.IMPORTANCE_HIGH
            );
            updatesChannel.setDescription("إشعارات التحديث التلقائي للتطبيق وإشعارات المعلمين والإدارة");
            updatesChannel.enableVibration(true);
            updatesChannel.setShowBadge(true);
            updatesChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            manager.createNotificationChannel(updatesChannel);
        } catch (Throwable t) {
            Log.w(TAG, "Could not create notification channels: " + t.getMessage());
        }
    }

    private boolean startInForegroundSafely() {
        try {
            Notification notification = buildStatusNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    STATUS_NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                );
            } else {
                startForeground(STATUS_NOTIFICATION_ID, notification);
            }
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "Could not start foreground notification: " + t.getMessage());
            return false;
        }
    }

    private Notification buildStatusNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            STATUS_NOTIFICATION_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        boolean isBeta = isBetaBuild();
        String title = isBeta ? "إتقان بروفا" : "إتقان";

        int accentColor = isBeta ? 0xFFF59E0B : 0xFF0284C7;
        return new NotificationCompat.Builder(this, getStatusChannelId())
            .setSmallIcon(R.drawable.ic_stat_itqan)
            .setColor(accentColor)
            .setContentTitle(title)
            .setContentText("استقبال الإشعارات الفورية مفعّل")
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build();
    }

    private void startPollingLoop() {
        if (scheduler != null && !scheduler.isShutdown()) return;
        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(
            () -> runChecksSafely(false),
            3,
            TEACHER_POLL_INTERVAL_SECONDS,
            TimeUnit.SECONDS
        );
    }

    private void runChecksSafely(boolean forceUpdateCheck) {
        PowerManager.WakeLock wakeLock = null;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "itqan:notif_poll");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(10_000L);
            }
        } catch (Throwable ignored) {}

        try {
            long now = System.currentTimeMillis();
            long lastUpd = lastAppUpdateCheckMs.get();
            if (forceUpdateCheck || (now - lastUpd >= APP_UPDATE_MIN_INTERVAL_MS)) {
                lastAppUpdateCheckMs.set(now);
                try {
                    checkAppUpdates();
                } catch (Throwable t) {
                    Log.w(TAG, "Update check error: " + t.getMessage());
                }
            }

            try {
                checkTeacherNotifications();
            } catch (Throwable t) {
                Log.w(TAG, "Teacher notification check error: " + t.getMessage());
            }
        } finally {
            if (wakeLock != null && wakeLock.isHeld()) {
                try {
                    wakeLock.release();
                } catch (Throwable ignored) {}
            }
        }
    }

    private long getInstalledVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 1L;
        }
    }

    private String getEffectiveApiBaseUrl(SharedPreferences prefs) {
        String saved = prefs.getString("apiBaseUrl", "").trim();
        if (!saved.isEmpty()) return saved.replaceAll("/+$", "");
        try {
            int resId = getResources().getIdentifier("itqan_api_base_url", "string", getPackageName());
            if (resId != 0) {
                String fromRes = getString(resId).trim();
                if (!fromRes.isEmpty()) return fromRes.replaceAll("/+$", "");
            }
        } catch (Throwable ignored) {}
        return "";
    }

    private String getGitHubReleasesRepo() {
        try {
            int resId = getResources().getIdentifier("itqan_github_releases_repo", "string", getPackageName());
            if (resId != 0) {
                String fromRes = getString(resId).trim();
                if (!fromRes.isEmpty()) return fromRes;
            }
        } catch (Throwable ignored) {}
        return "anwaryousif800-jpg/Mastery";
    }

    private void checkAppUpdates() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String apiBase = getEffectiveApiBaseUrl(prefs);
        boolean isBeta = isBetaBuild();
        String channel = isBeta ? "beta" : "production";

        long remoteVersionCode = 0;
        String versionName = "";
        String notes = "";
        String fullDownloadUrl = "";

        // 1) Try public GitHub Releases API directly FIRST (zero proxy dependency; always send User-Agent)
        String repo = getGitHubReleasesRepo();
        if (!repo.isEmpty()) {
            Map<String, String> ghHeaders = new LinkedHashMap<>();
            ghHeaders.put("Accept", "application/vnd.github+json");
            ghHeaders.put("User-Agent", "itqan-android-app");
            ghHeaders.put("X-GitHub-Api-Version", "2022-11-28");
            String ghResp = httpGetWithHeaders(
                "https://api.github.com/repos/" + repo + "/releases?per_page=30",
                ghHeaders
            );
            if (ghResp != null && !ghResp.isEmpty()) {
                try {
                    JSONArray releases = new JSONArray(ghResp);
                    for (int i = 0; i < releases.length(); i++) {
                        JSONObject rel = releases.optJSONObject(i);
                        if (rel == null || rel.optBoolean("draft", false)) continue;
                        boolean prerelease = rel.optBoolean("prerelease", false);
                        String tag = rel.optString("tag_name", "");
                        boolean isBetaRelease = prerelease || tag.startsWith("beta-") || tag.startsWith("staging-");
                        if (isBeta != isBetaRelease) continue;
                        JSONArray assets = rel.optJSONArray("assets");
                        if (assets == null) continue;
                        for (int j = 0; j < assets.length(); j++) {
                            JSONObject asset = assets.optJSONObject(j);
                            if (asset == null) continue;
                            String assetName = asset.optString("name", "");
                            String browserUrl = asset.optString("browser_download_url", "");
                            if (assetName.toLowerCase(Locale.US).endsWith(".apk") && !browserUrl.isEmpty()) {
                                long candidateCode = parseVersionCode(tag, assetName);
                                if (candidateCode > remoteVersionCode) {
                                    remoteVersionCode = candidateCode;
                                    versionName = parseVersionName(tag);
                                    notes = rel.optString("body", "").replace("[FORCE_UPDATE]", "").trim();
                                    fullDownloadUrl = browserUrl;
                                }
                                break;
                            }
                        }
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "Failed parsing GitHub Releases response: " + t.getMessage());
                }
            }
        }

        // 2) Fallback to server proxy (useful if repo is switched back to Private with GITHUB_RELEASES_TOKEN)
        if (remoteVersionCode <= 0 || fullDownloadUrl.isEmpty()) {
            if (!apiBase.isEmpty() && (apiBase.startsWith("https://") || apiBase.startsWith("http://"))) {
                String response = httpGet(apiBase + "/api/app-update/latest?channel=" + channel);
                if (response != null && !response.isEmpty()) {
                    try {
                        JSONObject json = new JSONObject(response);
                        if (json.optBoolean("available", false)) {
                            remoteVersionCode = json.optLong("latestVersionCode", 0);
                            versionName = json.optString("latestVersionName", String.valueOf(remoteVersionCode));
                            notes = json.optString("releaseNotes", "");
                            String downloadUrl = json.optString("downloadUrl", "");
                            if (!downloadUrl.isEmpty()) {
                                fullDownloadUrl = downloadUrl.startsWith("/") ? apiBase + downloadUrl : downloadUrl;
                            }
                        }
                    } catch (Throwable t) {
                        Log.w(TAG, "Failed parsing proxy update response: " + t.getMessage());
                    }
                }
            }
        }

        if (remoteVersionCode <= 0 || fullDownloadUrl.isEmpty()) return;

        long installedCode = getInstalledVersionCode();
        long lastNotifiedCode = prefs.getLong("last_notified_version_" + channel, 0);
        if (remoteVersionCode <= installedCode || remoteVersionCode <= lastNotifiedCode) {
            return;
        }

        if (notes.isEmpty()) {
            notes = "اضغط هنا لتحميل أحدث نسخة من التطبيق وتثبيتها.";
        }
        String title = isBeta
            ? "تحديث جديد لنسخة البروفا (" + versionName + ")"
            : "تحديث جديد لتطبيق إتقان (" + versionName + ")";

        boolean posted = showUpdateNotification(
            (int) (880000 + (remoteVersionCode % 100000)),
            title,
            notes,
            fullDownloadUrl
        );
        if (posted) {
            prefs.edit().putLong("last_notified_version_" + channel, remoteVersionCode).apply();
        }
    }

    private long parseVersionCode(String tagName, String assetName) {
        try {
            java.util.regex.Matcher m1 = java.util.regex.Pattern.compile("(?:build[.\\-_]|-)(\\d+)$", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(tagName);
            if (m1.find()) return Long.parseLong(m1.group(1));
            java.util.regex.Matcher m2 = java.util.regex.Pattern.compile("-(\\d+)\\.apk$", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(assetName);
            if (m2.find()) return Long.parseLong(m2.group(1));
        } catch (Throwable ignored) {}
        return 1L;
    }

    private String parseVersionName(String tagName) {
        try {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("v?(\\d+\\.\\d+(?:\\.\\d+)?)", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(tagName);
            if (m.find()) return m.group(1);
        } catch (Throwable ignored) {}
        return tagName.replaceFirst("^(?:beta|staging)-", "").replaceFirst("^v", "");
    }

    private boolean showUpdateNotification(int id, String title, String body, String downloadUrl) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            Log.w(TAG, "Notifications are disabled at OS level; cannot display update alert.");
            return false;
        }

        Intent downloadIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl));
        downloadIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            id,
            downloadIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        int accentColor = isBetaBuild() ? 0xFFF59E0B : 0xFF0284C7;
        Notification notification = new NotificationCompat.Builder(this, getUpdatesChannelId())
            .setSmallIcon(R.drawable.ic_stat_itqan)
            .setColor(accentColor)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build();

        manager.notify(id, notification);
        Log.i(TAG, "Displayed update notification id=" + id + " url=" + downloadUrl);
        return true;
    }

    private String ensureFreshIdToken(SharedPreferences prefs, boolean forceRefresh) {
        String apiKey = prefs.getString("firebaseApiKey", "").trim();
        String idToken = prefs.getString("idToken", "").trim();
        String refreshToken = prefs.getString("refreshToken", "").trim();
        long expiresAtMs = prefs.getLong("idTokenExpiryMs", 0L);

        if (!forceRefresh && !idToken.isEmpty() && System.currentTimeMillis() < expiresAtMs - 120_000L) {
            return idToken;
        }
        if (apiKey.isEmpty() || refreshToken.isEmpty()) {
            return idToken;
        }

        try {
            String form = "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refreshToken, "UTF-8");
            HttpResult res = httpPost(
                "https://securetoken.googleapis.com/v1/token?key=" + URLEncoder.encode(apiKey, "UTF-8"),
                form,
                "application/x-www-form-urlencoded",
                null
            );
            if (!res.ok() || res.body == null) {
                Log.w(TAG, "Token refresh HTTP " + res.statusCode);
                return idToken;
            }
            JSONObject obj = new JSONObject(res.body);
            String newIdToken = obj.optString("id_token", "");
            String newRefresh = obj.optString("refresh_token", refreshToken);
            long expiresInSec = obj.optLong("expires_in", 3600L);
            if (!newIdToken.isEmpty()) {
                prefs.edit()
                    .putString("idToken", newIdToken)
                    .putString("refreshToken", newRefresh)
                    .putLong("idTokenExpiryMs", System.currentTimeMillis() + expiresInSec * 1000L)
                    .apply();
                return newIdToken;
            }
        } catch (Throwable t) {
            Log.w(TAG, "Token refresh error: " + t.getMessage());
        }
        return idToken;
    }

    private JSONObject buildRunQueryPayload(String fieldPath, String op, String stringValue) throws Exception {
        JSONObject filterField = new JSONObject().put("fieldPath", fieldPath);
        JSONObject filterValue = new JSONObject().put("stringValue", stringValue);
        JSONObject fieldFilter = new JSONObject()
            .put("field", filterField)
            .put("op", op)
            .put("value", filterValue);
        JSONObject where = new JSONObject().put("fieldFilter", fieldFilter);
        JSONArray from = new JSONArray().put(new JSONObject().put("collectionId", getNotificationsCollectionId()));
        JSONObject structuredQuery = new JSONObject()
            .put("from", from)
            .put("where", where)
            .put("limit", 200);
        return new JSONObject().put("structuredQuery", structuredQuery);
    }

    private HttpResult runNotificationsQuery(
        String endpoint,
        JSONObject payload,
        SharedPreferences prefs,
        String initialToken
    ) {
        HttpResult res = httpPost(endpoint, payload.toString(), "application/json", initialToken);
        if (res.statusCode == 401) {
            String refreshed = ensureFreshIdToken(prefs, true);
            if (!refreshed.isEmpty() && !refreshed.equals(initialToken)) {
                res = httpPost(endpoint, payload.toString(), "application/json", refreshed);
            }
        }
        return res;
    }

    private void collectDocs(String responseBody, @Nullable String expectedTeacherId, boolean allowGlobalKeys, Map<String, JSONObject> out) {
        if (responseBody == null || responseBody.isEmpty()) return;
        try {
            JSONArray results = new JSONArray(responseBody);
            for (int i = 0; i < results.length(); i++) {
                JSONObject row = results.optJSONObject(i);
                if (row == null || !row.has("document")) continue;
                JSONObject doc = row.getJSONObject("document");
                String fullName = doc.optString("name", "");
                int lastSlash = fullName.lastIndexOf('/');
                if (lastSlash < 0 || lastSlash >= fullName.length() - 1) continue;
                String docId = fullName.substring(lastSlash + 1);
                JSONObject fields = doc.optJSONObject("fields");
                if (fields == null) continue;
                String targetKey = readStringField(fields, "targetTeacherKey", "");
                boolean isGlobal = "GLOBAL_ALL".equals(targetKey)
                    || "GLOBAL_TEACHERS".equals(targetKey)
                    || "GLOBAL_STUDENTS".equals(targetKey);
                if (!(allowGlobalKeys && isGlobal) && expectedTeacherId != null && !expectedTeacherId.isEmpty()) {
                    String docTeacherId = readStringField(fields, "teacherId", "");
                    if (!expectedTeacherId.equals(docTeacherId)) continue;
                }
                out.put(docId, fields);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed parsing Firestore notification rows: " + t.getMessage());
        }
    }

    private void checkTeacherNotifications() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String userRole = prefs.getString("userRole", "").trim();
        String studentUid = prefs.getString("studentUid", "").trim();
        String userUid = prefs.getString("userUid", studentUid).trim();
        String teacherId = prefs.getString("teacherId", "").trim();
        String projectId = prefs.getString("firebaseProjectId", "").trim();
        String dbId = prefs.getString("firebaseDatabaseId", "(default)").trim();
        if (dbId.isEmpty()) dbId = "(default)";
        if (userUid.isEmpty() || projectId.isEmpty()) return;
        if (userRole.isEmpty()) {
            userRole = !studentUid.isEmpty() ? "student" : "teacher";
        }
        boolean isTeacherUser = "teacher".equalsIgnoreCase(userRole);
        if (!isTeacherUser && (teacherId.isEmpty() || studentUid.isEmpty())) return;

        String idToken = ensureFreshIdToken(prefs, false);
        if (idToken.isEmpty()) return;

        try {
            String endpoint = "https://firestore.googleapis.com/v1/projects/"
                + URLEncoder.encode(projectId, "UTF-8")
                + "/databases/"
                + URLEncoder.encode(dbId, "UTF-8")
                + "/documents:runQuery";

            Map<String, JSONObject> merged = new LinkedHashMap<>();
            boolean anyOk = false;

            if (isTeacherUser) {
                // Separate simple EQUAL queries avoid Firestore Rules IN-query evaluation quirks
                String[] teacherKeys = new String[] { "GLOBAL_ALL", "GLOBAL_TEACHERS" };
                for (String key : teacherKeys) {
                    JSONObject q = buildRunQueryPayload("targetTeacherKey", "EQUAL", key);
                    String activeToken = prefs.getString("idToken", idToken);
                    HttpResult res = runNotificationsQuery(endpoint, q, prefs, activeToken);
                    if (res.ok()) {
                        anyOk = true;
                        collectDocs(res.body, null, true, merged);
                    } else {
                        Log.w(TAG, "Teacher notification query (" + key + ") HTTP " + res.statusCode + ": " + res.errorSnippet());
                    }
                }
            } else {
                String[] studentKeys = new String[] { teacherId + "_all", "GLOBAL_ALL", "GLOBAL_STUDENTS" };
                for (String key : studentKeys) {
                    JSONObject q = buildRunQueryPayload("targetTeacherKey", "EQUAL", key);
                    String activeToken = prefs.getString("idToken", idToken);
                    HttpResult res = runNotificationsQuery(endpoint, q, prefs, activeToken);
                    if (res.ok()) {
                        anyOk = true;
                        collectDocs(res.body, teacherId, true, merged);
                    } else {
                        Log.w(TAG, "Student notification query (" + key + ") HTTP " + res.statusCode + ": " + res.errorSnippet());
                    }
                }

                JSONObject targetedPayload = buildRunQueryPayload("targetStudentIds", "ARRAY_CONTAINS", studentUid);
                String activeToken = prefs.getString("idToken", idToken);
                HttpResult targetedRes = runNotificationsQuery(endpoint, targetedPayload, prefs, activeToken);
                if (targetedRes.ok()) {
                    anyOk = true;
                    collectDocs(targetedRes.body, teacherId, false, merged);
                } else {
                    Log.w(TAG, "Notifications (targeted) query failed HTTP " + targetedRes.statusCode + ": " + targetedRes.errorSnippet());
                }
            }

            if (!anyOk) return;

            String seenKey = "seen_notif_ids_" + userUid;
            boolean initialized = prefs.getBoolean("seen_notif_init_" + userUid, false);
            Set<String> seenIds = new HashSet<>(prefs.getStringSet(seenKey, new HashSet<>()));
            boolean changed = false;

            for (Map.Entry<String, JSONObject> entry : merged.entrySet()) {
                String docId = entry.getKey();
                if (seenIds.contains(docId)) continue;

                JSONObject fields = entry.getValue();
                if (!isTeacherUser && !matchesStudent(fields, studentUid)) {
                    seenIds.add(docId);
                    changed = true;
                    continue;
                }

                boolean shouldNotify = initialized;
                if (!shouldNotify) {
                    long createdMs = parseTimestampMs(fields, "createdAt");
                    if (createdMs > 0 && createdMs >= (serviceCreatedAtMs - RECENT_UNINIT_GRACE_MS)) {
                        shouldNotify = true;
                    }
                }

                if (shouldNotify) {
                    String defaultTitle = isBetaBuild() ? "إشعار جديد من إتقان بروفا" : "إشعار جديد من منصة إتقان";
                    String title = readStringField(fields, "title", defaultTitle);
                    String body = readStringField(fields, "body", "");
                    int notifId = (docId.hashCode() & 0x7fffffff);
                    if (notifId == 0 || notifId == STATUS_NOTIFICATION_ID) notifId += 1;
                    boolean posted = showTeacherNotification(notifId, title, body);
                    if (posted) {
                        seenIds.add(docId);
                        changed = true;
                    }
                } else {
                    seenIds.add(docId);
                    changed = true;
                }
            }

            if (!initialized || changed) {
                prefs.edit()
                    .putBoolean("seen_notif_init_" + userUid, true)
                    .putStringSet(seenKey, seenIds)
                    .putLong("last_notif_ok_ms", System.currentTimeMillis())
                    .apply();
            }
        } catch (Throwable t) {
            Log.w(TAG, "Firestore REST notifications check failed: " + t.getMessage());
        }
    }

    private long parseTimestampMs(JSONObject fields, String key) {
        JSONObject f = fields.optJSONObject(key);
        if (f == null) return 0L;
        String iso = f.optString("timestampValue", "");
        if (iso.isEmpty()) return 0L;
        try {
            String normalized = iso.replaceAll("(\\.\\d{3})\\d+", "$1");
            String pattern = normalized.contains(".")
                ? "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
                : "yyyy-MM-dd'T'HH:mm:ss'Z'";
            SimpleDateFormat sdf = new SimpleDateFormat(pattern, Locale.US);
            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date parsed = sdf.parse(normalized);
            return parsed != null ? parsed.getTime() : 0L;
        } catch (Throwable ignored) {
            return 0L;
        }
    }

    private boolean matchesStudent(JSONObject fields, String studentUid) {
        String targetType = readStringField(fields, "targetType", "all");
        if (
            "all".equalsIgnoreCase(targetType)
            || "global_all".equalsIgnoreCase(targetType)
            || "global_students".equalsIgnoreCase(targetType)
        ) {
            return true;
        }
        JSONObject arrField = fields.optJSONObject("targetStudentIds");
        if (arrField == null) return false;
        JSONObject arrayValue = arrField.optJSONObject("arrayValue");
        if (arrayValue == null) return false;
        JSONArray values = arrayValue.optJSONArray("values");
        if (values == null) return false;
        for (int i = 0; i < values.length(); i++) {
            JSONObject item = values.optJSONObject(i);
            if (item != null && studentUid.equals(item.optString("stringValue", ""))) {
                return true;
            }
        }
        return false;
    }

    private String readStringField(JSONObject fields, String key, String fallback) {
        JSONObject f = fields.optJSONObject(key);
        if (f == null) return fallback;
        String v = f.optString("stringValue", fallback);
        return v.isEmpty() ? fallback : v;
    }

    private boolean showTeacherNotification(int id, String title, String body) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            Log.w(TAG, "Notifications are disabled at OS level; cannot display teacher alert.");
            return false;
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            id,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        int accentColor = isBetaBuild() ? 0xFFF59E0B : 0xFF0284C7;
        Notification notification = new NotificationCompat.Builder(this, getUpdatesChannelId())
            .setSmallIcon(R.drawable.ic_stat_itqan)
            .setColor(accentColor)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build();

        manager.notify(id, notification);
        Log.i(TAG, "Displayed teacher notification id=" + id);
        return true;
    }

    private String httpGet(String urlStr) {
        return httpGetWithHeaders(urlStr, null);
    }

    private String httpGetWithHeaders(String urlStr, @Nullable Map<String, String> headers) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "itqan-android-app");
            if (headers != null) {
                for (Map.Entry<String, String> e : headers.entrySet()) {
                    conn.setRequestProperty(e.getKey(), e.getValue());
                }
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                Log.w(TAG, "GET " + urlStr + " returned HTTP " + code);
                return null;
            }
            return readStream(conn.getInputStream());
        } catch (Throwable t) {
            Log.w(TAG, "GET error: " + t.getMessage());
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private HttpResult httpPost(String urlStr, String body, String contentType, @Nullable String bearerToken) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Content-Type", contentType);
            conn.setRequestProperty("Accept", "application/json");
            if (bearerToken != null && !bearerToken.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + bearerToken);
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                return new HttpResult(code, readStream(conn.getInputStream()), null);
            }
            String err = null;
            try {
                InputStream es = conn.getErrorStream();
                if (es != null) err = readStream(es);
            } catch (Throwable ignored) {}
            return new HttpResult(code, null, err);
        } catch (Throwable t) {
            Log.w(TAG, "POST error: " + t.getMessage());
            return new HttpResult(0, null, t.getMessage());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String readStream(InputStream stream) throws Exception {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            return sb.toString();
        }
    }

    private static class HttpResult {
        final int statusCode;
        @Nullable final String body;
        @Nullable final String error;

        HttpResult(int statusCode, @Nullable String body, @Nullable String error) {
            this.statusCode = statusCode;
            this.body = body;
            this.error = error;
        }

        boolean ok() {
            return statusCode >= 200 && statusCode < 300;
        }

        String errorSnippet() {
            if (error == null) return "";
            String clean = error.replace('\n', ' ').trim();
            return clean.length() > 180 ? clean.substring(0, 180) : clean;
        }
    }
}
