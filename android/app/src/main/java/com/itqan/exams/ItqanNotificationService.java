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
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public class ItqanNotificationService extends Service {
    private static final String TAG = "ItqanNotifService";
    public static final String PREFS_NAME = "itqan_notif_prefs";
    public static final String STATUS_CHANNEL_ID = "itqan_service_status";
    public static final String UPDATES_CHANNEL_ID = "itqan_updates";
    private static final int STATUS_NOTIFICATION_ID = 77001;

    private ScheduledExecutorService scheduler;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels();
        startInForegroundSafely();
        startPollingLoop();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels();
        startInForegroundSafely();
        if (intent != null && "CHECK_NOW".equals(intent.getAction()) && scheduler != null && !scheduler.isShutdown()) {
            scheduler.execute(this::runChecksSafely);
        }
        return START_STICKY;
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
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;

        NotificationChannel statusChannel = new NotificationChannel(
            STATUS_CHANNEL_ID,
            "حالة استقبال الإشعارات",
            NotificationManager.IMPORTANCE_LOW
        );
        statusChannel.setDescription("إشعار ثابت لضمان وصول التحديثات والتنبيهات الفورية في الخلفية");
        statusChannel.setShowBadge(false);
        statusChannel.setSound(null, null);
        statusChannel.enableVibration(false);
        manager.createNotificationChannel(statusChannel);

        NotificationChannel updatesChannel = new NotificationChannel(
            UPDATES_CHANNEL_ID,
            "تحديثات وتنبيهات إتقان",
            NotificationManager.IMPORTANCE_HIGH
        );
        updatesChannel.setDescription("إشعارات التحديث التلقائي للتطبيق وإشعارات المعلمين والإدارة");
        updatesChannel.enableVibration(true);
        updatesChannel.setShowBadge(true);
        updatesChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(updatesChannel);
    }

    private void startInForegroundSafely() {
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
        } catch (Throwable t) {
            Log.w(TAG, "Could not start foreground notification: " + t.getMessage());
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

        boolean isStaging = getPackageName().endsWith(".staging");
        String title = isStaging ? "إتقان (بروفا)" : "إتقان";

        return new NotificationCompat.Builder(this, STATUS_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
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
        scheduler.scheduleWithFixedDelay(this::runChecksSafely, 8, 60, TimeUnit.SECONDS);
    }

    private void runChecksSafely() {
        try {
            checkAppUpdates();
        } catch (Throwable t) {
            Log.w(TAG, "Update check error: " + t.getMessage());
        }
        try {
            checkTeacherNotifications();
        } catch (Throwable t) {
            Log.w(TAG, "Teacher notification check error: " + t.getMessage());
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

    private void checkAppUpdates() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String apiBase = getEffectiveApiBaseUrl(prefs);
        if (apiBase.isEmpty() || (!apiBase.startsWith("https://") && !apiBase.startsWith("http://"))) {
            return;
        }

        boolean isStaging = getPackageName().endsWith(".staging");
        String channel = isStaging ? "staging" : "production";
        String response = httpGet(apiBase + "/api/app-update/latest?channel=" + channel);
        if (response == null || response.isEmpty()) return;

        try {
            JSONObject json = new JSONObject(response);
            if (!json.optBoolean("available", false)) return;

            long remoteVersionCode = json.optLong("latestVersionCode", 0);
            long installedCode = getInstalledVersionCode();
            long lastNotifiedCode = prefs.getLong("last_notified_version_" + channel, 0);

            if (remoteVersionCode <= installedCode || remoteVersionCode <= lastNotifiedCode) {
                return;
            }

            String versionName = json.optString("latestVersionName", String.valueOf(remoteVersionCode));
            String notes = json.optString("releaseNotes", "اضغط هنا لتحميل أحدث نسخة من التطبيق وتثبيتها.");
            String downloadUrl = json.optString("downloadUrl", "");
            if (downloadUrl.isEmpty()) return;
            String fullDownloadUrl = downloadUrl.startsWith("/") ? apiBase + downloadUrl : downloadUrl;

            String title = isStaging
                ? "تحديث جديد لنسخة البروفا (" + versionName + ")"
                : "تحديث جديد لتطبيق إتقان (" + versionName + ")";

            showUpdateNotification((int) (880000 + (remoteVersionCode % 100000)), title, notes, fullDownloadUrl);
            prefs.edit().putLong("last_notified_version_" + channel, remoteVersionCode).apply();
        } catch (Throwable t) {
            Log.w(TAG, "Failed parsing update response: " + t.getMessage());
        }
    }

    private void showUpdateNotification(int id, String title, String body, String downloadUrl) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        Intent downloadIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl));
        downloadIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            id,
            downloadIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notification = new NotificationCompat.Builder(this, UPDATES_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build();

        manager.notify(id, notification);
    }

    private String ensureFreshIdToken(SharedPreferences prefs) {
        String apiKey = prefs.getString("firebaseApiKey", "").trim();
        String idToken = prefs.getString("idToken", "").trim();
        String refreshToken = prefs.getString("refreshToken", "").trim();
        long expiresAtMs = prefs.getLong("idTokenExpiryMs", 0L);

        if (!idToken.isEmpty() && System.currentTimeMillis() < expiresAtMs - 120_000L) {
            return idToken;
        }
        if (apiKey.isEmpty() || refreshToken.isEmpty()) {
            return idToken;
        }

        try {
            String form = "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refreshToken, "UTF-8");
            String body = httpPost(
                "https://securetoken.googleapis.com/v1/token?key=" + URLEncoder.encode(apiKey, "UTF-8"),
                form,
                "application/x-www-form-urlencoded",
                null
            );
            if (body == null) return idToken;
            JSONObject obj = new JSONObject(body);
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

    private void checkTeacherNotifications() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String teacherId = prefs.getString("teacherId", "").trim();
        String studentUid = prefs.getString("studentUid", "").trim();
        String projectId = prefs.getString("firebaseProjectId", "").trim();
        String dbId = prefs.getString("firebaseDatabaseId", "(default)").trim();
        if (teacherId.isEmpty() || studentUid.isEmpty() || projectId.isEmpty()) return;

        String idToken = ensureFreshIdToken(prefs);
        if (idToken.isEmpty()) return;

        try {
            String endpoint = "https://firestore.googleapis.com/v1/projects/"
                + URLEncoder.encode(projectId, "UTF-8")
                + "/databases/"
                + URLEncoder.encode(dbId, "UTF-8")
                + "/documents:runQuery";

            JSONObject filterField = new JSONObject().put("fieldPath", "teacherId");
            JSONObject filterValue = new JSONObject().put("stringValue", teacherId);
            JSONObject fieldFilter = new JSONObject()
                .put("field", filterField)
                .put("op", "EQUAL")
                .put("value", filterValue);
            JSONObject where = new JSONObject().put("fieldFilter", fieldFilter);
            JSONArray from = new JSONArray().put(new JSONObject().put("collectionId", "notifications"));
            JSONObject structuredQuery = new JSONObject()
                .put("from", from)
                .put("where", where)
                .put("limit", 25);
            JSONObject payload = new JSONObject().put("structuredQuery", structuredQuery);

            String resp = httpPost(endpoint, payload.toString(), "application/json", idToken);
            if (resp == null || resp.isEmpty()) return;

            JSONArray results = new JSONArray(resp);
            String seenKey = "seen_notif_ids_" + studentUid;
            boolean initialized = prefs.getBoolean("seen_notif_init_" + studentUid, false);
            Set<String> seenIds = new HashSet<>(prefs.getStringSet(seenKey, new HashSet<>()));
            boolean changed = false;

            for (int i = 0; i < results.length(); i++) {
                JSONObject row = results.optJSONObject(i);
                if (row == null || !row.has("document")) continue;
                JSONObject doc = row.getJSONObject("document");
                String fullName = doc.optString("name", "");
                int lastSlash = fullName.lastIndexOf('/');
                if (lastSlash < 0 || lastSlash >= fullName.length() - 1) continue;
                String docId = fullName.substring(lastSlash + 1);
                if (seenIds.contains(docId)) continue;

                JSONObject fields = doc.optJSONObject("fields");
                if (fields == null) continue;
                if (!matchesStudent(fields, studentUid)) {
                    seenIds.add(docId);
                    changed = true;
                    continue;
                }

                String title = readStringField(fields, "title", "إشعار جديد من المعلم");
                String body = readStringField(fields, "body", "");

                if (initialized) {
                    int notifId = Math.abs(docId.hashCode());
                    if (notifId == STATUS_NOTIFICATION_ID) notifId += 1;
                    showTeacherNotification(notifId, title, body);
                }

                seenIds.add(docId);
                changed = true;
            }

            if (!initialized || changed) {
                prefs.edit()
                    .putBoolean("seen_notif_init_" + studentUid, true)
                    .putStringSet(seenKey, seenIds)
                    .apply();
            }
        } catch (Throwable t) {
            Log.w(TAG, "Firestore REST notifications check failed: " + t.getMessage());
        }
    }

    private boolean matchesStudent(JSONObject fields, String studentUid) {
        String targetType = readStringField(fields, "targetType", "ALL");
        if ("ALL".equalsIgnoreCase(targetType) || "all".equalsIgnoreCase(targetType)) return true;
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

    private void showTeacherNotification(int id, String title, String body) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this,
            id,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notification = new NotificationCompat.Builder(this, UPDATES_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build();

        manager.notify(id, notification);
    }

    private String httpGet(String urlStr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return null;
            return readStream(conn.getInputStream());
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String httpPost(String urlStr, String body, String contentType, @Nullable String bearerToken) {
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
            if (code < 200 || code >= 300) return null;
            return readStream(conn.getInputStream());
        } catch (Throwable ignored) {
            return null;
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
}
