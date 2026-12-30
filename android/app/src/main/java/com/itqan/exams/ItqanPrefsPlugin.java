package com.itqan.exams;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.media.AudioRecordingConfiguration;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;
import java.util.List;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "ItqanPrefs")
public class ItqanPrefsPlugin extends Plugin {
    private static volatile boolean callMonitorActive = false;
    private static volatile boolean callMonitorAppUsesMic = false;
    private static volatile boolean latchedCallDetected = false;
    private static volatile String latchedCallKind = "";
    private static volatile Object modeChangedListener = null;

    private static final class CallModeWatcherApi31 {
        static Object register(final Context ctx, final Runnable onCallDetected) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null;
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return null;
            final AudioManager.OnModeChangedListener listener = mode -> {
                if (!callMonitorActive) return;
                if (mode == AudioManager.MODE_IN_CALL) {
                    latchedCallDetected = true;
                    latchedCallKind = "cellular";
                    if (onCallDetected != null) onCallDetected.run();
                } else if (mode == AudioManager.MODE_IN_COMMUNICATION && !callMonitorAppUsesMic) {
                    latchedCallDetected = true;
                    latchedCallKind = "voip";
                    if (onCallDetected != null) onCallDetected.run();
                } else if (mode == AudioManager.MODE_IN_COMMUNICATION && isOwnMicSilenced(ctx)) {
                    latchedCallDetected = true;
                    latchedCallKind = "voip";
                    if (onCallDetected != null) onCallDetected.run();
                }
            };
            am.addOnModeChangedListener(ctx.getMainExecutor(), listener);
            return listener;
        }

        static void unregister(final Context ctx, final Object listenerObj) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || listenerObj == null) return;
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            am.removeOnModeChangedListener((AudioManager.OnModeChangedListener) listenerObj);
        }
    }

    private static boolean isOwnMicSilenced(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            List<AudioRecordingConfiguration> configs = am.getActiveRecordingConfigurations();
            if (configs == null) return false;
            for (AudioRecordingConfiguration cfg : configs) {
                if (cfg != null && cfg.isClientSilenced()) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
            // Ignore on restricted ROMs
        }
        return false;
    }

    private static boolean hasVoiceCommPlayback(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            List<AudioPlaybackConfiguration> configs = am.getActivePlaybackConfigurations();
            if (configs == null) return false;
            for (AudioPlaybackConfiguration cfg : configs) {
                if (cfg == null) continue;
                AudioAttributes attrs = cfg.getAudioAttributes();
                if (attrs == null) continue;
                int usage = attrs.getUsage();
                if (usage == AudioAttributes.USAGE_VOICE_COMMUNICATION
                    || usage == AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
            // Ignore on restricted ROMs
        }
        return false;
    }

    public static void snapshotCallState(Context ctx) {
        if (!callMonitorActive || ctx == null) return;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            int mode = am.getMode();
            boolean micSilenced = isOwnMicSilenced(ctx);
            boolean voipPlayback = !callMonitorAppUsesMic && hasVoiceCommPlayback(ctx);
            if (mode == AudioManager.MODE_IN_CALL) {
                latchedCallDetected = true;
                latchedCallKind = "cellular";
            } else if ((mode == AudioManager.MODE_IN_COMMUNICATION && (!callMonitorAppUsesMic || micSilenced)) || voipPlayback) {
                latchedCallDetected = true;
                latchedCallKind = "voip";
            }
        } catch (Throwable ignored) {
            // Ignore audio inspection errors
        }
    }

    @PluginMethod
    public void ensureServiceRunning(PluginCall call) {
        startNotificationService(false);
        call.resolve();
    }

    @PluginMethod
    public void checkNow(PluginCall call) {
        startNotificationService(true);
        call.resolve();
    }

    @PluginMethod
    public void isFcmConfigured(PluginCall call) {
        boolean configured = getFirebaseMessagingOrNull() != null;
        JSObject result = new JSObject();
        result.put("configured", configured);
        call.resolve(result);
    }

    @PluginMethod
    public void getApiBaseUrl(PluginCall call) {
        String apiBaseUrl = "";
        try {
            int resId = getContext().getResources().getIdentifier("itqan_api_base_url", "string", getContext().getPackageName());
            if (resId != 0) {
                String fromRes = getContext().getString(resId);
                if (fromRes != null && !fromRes.trim().isEmpty()) {
                    apiBaseUrl = fromRes.trim();
                }
            }
            if (apiBaseUrl.isEmpty()) {
                SharedPreferences prefs = getContext().getSharedPreferences(ItqanNotificationService.PREFS_NAME, Context.MODE_PRIVATE);
                String fromPrefs = prefs.getString("apiBaseUrl", "");
                if (fromPrefs != null && !fromPrefs.trim().isEmpty()) {
                    apiBaseUrl = fromPrefs.trim();
                }
            }
        } catch (Throwable ignored) {}
        com.getcapacitor.JSObject result = new com.getcapacitor.JSObject();
        result.put("apiBaseUrl", apiBaseUrl);
        call.resolve(result);
    }

    @PluginMethod
    public void syncConfig(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(ItqanNotificationService.PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();

        String apiBaseUrl = call.getString("apiBaseUrl");
        if (apiBaseUrl != null && !apiBaseUrl.trim().isEmpty()) {
            editor.putString("apiBaseUrl", apiBaseUrl.trim());
        }
        String userRole = call.getString("userRole");
        if (userRole != null && !userRole.trim().isEmpty()) {
            String normalizedRole = userRole.trim();
            editor.putString("userRole", normalizedRole);
            if ("teacher".equalsIgnoreCase(normalizedRole)) {
                editor.remove("studentUid");
            }
        }
        String userUid = call.getString("userUid");
        if (userUid != null && !userUid.trim().isEmpty()) {
            editor.putString("userUid", userUid.trim());
        }
        String teacherId = call.getString("teacherId");
        if (teacherId != null) editor.putString("teacherId", teacherId.trim());
        String studentUid = call.getString("studentUid");
        if (studentUid != null) {
            editor.putString("studentUid", studentUid.trim());
            if ((userUid == null || userUid.trim().isEmpty()) && !studentUid.trim().isEmpty()) {
                editor.putString("userUid", studentUid.trim());
            }
            if ((userRole == null || userRole.trim().isEmpty()) && !studentUid.trim().isEmpty()) {
                editor.putString("userRole", "student");
            }
        }
        String firebaseProjectId = call.getString("firebaseProjectId");
        if (firebaseProjectId != null) editor.putString("firebaseProjectId", firebaseProjectId.trim());
        String firebaseDatabaseId = call.getString("firebaseDatabaseId");
        if (firebaseDatabaseId != null) editor.putString("firebaseDatabaseId", firebaseDatabaseId.trim());
        String firebaseApiKey = call.getString("firebaseApiKey");
        if (firebaseApiKey != null) editor.putString("firebaseApiKey", firebaseApiKey.trim());
        String idToken = call.getString("idToken");
        if (idToken != null && !idToken.trim().isEmpty()) {
            editor.putString("idToken", idToken.trim());
            editor.putLong("idTokenExpiryMs", System.currentTimeMillis() + 50L * 60L * 1000L);
        }
        String refreshToken = call.getString("refreshToken");
        if (refreshToken != null && !refreshToken.trim().isEmpty()) {
            editor.putString("refreshToken", refreshToken.trim());
        }
        editor.apply();

        syncFcmTopicsSafely(
            prefs.getString("userRole", ""),
            prefs.getString("userUid", ""),
            prefs.getString("teacherId", ""),
            prefs.getString("studentUid", ""),
            prefs
        );

        startNotificationService(true);
        call.resolve();
    }

    @PluginMethod
    public void seedSeenIds(PluginCall call) {
        String studentUid = call.getString("studentUid", "").trim();
        JSArray ids = call.getArray("ids");
        boolean markInitialized = call.getBoolean("markInitialized", true);
        if (!studentUid.isEmpty()) {
            SharedPreferences prefs = getContext().getSharedPreferences(ItqanNotificationService.PREFS_NAME, Context.MODE_PRIVATE);
            String seenKey = "seen_notif_ids_" + studentUid;
            Set<String> seen = new HashSet<>(prefs.getStringSet(seenKey, new HashSet<>()));
            if (ids != null) {
                for (int i = 0; i < ids.length(); i++) {
                    try {
                        String id = ids.getString(i);
                        if (id != null && !id.trim().isEmpty()) seen.add(id.trim());
                    } catch (Exception ignored) {}
                }
            }
            SharedPreferences.Editor editor = prefs.edit().putStringSet(seenKey, seen);
            if (markInitialized) {
                editor.putBoolean("seen_notif_init_" + studentUid, true);
            }
            editor.apply();
        }
        call.resolve();
    }

    @PluginMethod
    public void clearSession(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(ItqanNotificationService.PREFS_NAME, Context.MODE_PRIVATE);
        unsubscribeSessionFcmTopicsSafely(prefs);
        prefs.edit()
            .remove("userRole")
            .remove("userUid")
            .remove("teacherId")
            .remove("studentUid")
            .remove("idToken")
            .remove("refreshToken")
            .remove("idTokenExpiryMs")
            .remove("subscribed_fcm_topics")
            .apply();
        call.resolve();
    }

    private String sanitizeTopicSegment(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("[^a-zA-Z0-9_\\-.~%]", "");
        return cleaned.length() > 120 ? cleaned.substring(0, 120) : cleaned;
    }

    private String getFcmTopicPrefix() {
        String pkg = getContext().getPackageName();
        return (pkg.endsWith(".beta") || pkg.endsWith(".staging")) ? "itqan_beta" : "itqan";
    }

    private FirebaseMessaging getFirebaseMessagingOrNull() {
        try {
            int googleAppIdRes = getContext().getResources().getIdentifier(
                "google_app_id", "string", getContext().getPackageName()
            );
            if (googleAppIdRes == 0) return null;
            String googleAppId = getContext().getString(googleAppIdRes);
            if (googleAppId == null || googleAppId.trim().isEmpty()) return null;
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                FirebaseApp.initializeApp(getContext());
            }
            if (FirebaseApp.getApps(getContext()).isEmpty()) return null;
            return FirebaseMessaging.getInstance();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private void syncFcmTopicsSafely(
        String userRole,
        String userUid,
        String teacherId,
        String studentUid,
        SharedPreferences prefs
    ) {
        FirebaseMessaging messaging = getFirebaseMessagingOrNull();
        if (messaging == null) return;
        try {
            String prefix = getFcmTopicPrefix();
            Set<String> desired = new HashSet<>();
            desired.add(prefix + "_updates");
            desired.add(prefix + "_all");

            boolean isTeacher = "teacher".equalsIgnoreCase(userRole);
            if (isTeacher) {
                desired.add(prefix + "_teachers");
            } else if (!studentUid.trim().isEmpty() || "student".equalsIgnoreCase(userRole)) {
                desired.add(prefix + "_students");
                String safeTeacher = sanitizeTopicSegment(teacherId.trim());
                if (!safeTeacher.isEmpty()) {
                    desired.add(prefix + "_t_" + safeTeacher);
                }
            }

            String effectiveUid = !studentUid.trim().isEmpty() ? studentUid.trim() : userUid.trim();
            String safeUid = sanitizeTopicSegment(effectiveUid);
            if (!safeUid.isEmpty()) {
                desired.add(prefix + "_u_" + safeUid);
            }

            Set<String> previous = new HashSet<>(
                prefs.getStringSet("subscribed_fcm_topics", new HashSet<>())
            );
            for (String oldTopic : previous) {
                if (!desired.contains(oldTopic)
                    && !oldTopic.equals(prefix + "_updates")
                    && !oldTopic.equals(prefix + "_all")) {
                    final String topicToRemove = oldTopic;
                    messaging.unsubscribeFromTopic(topicToRemove).addOnCompleteListener(task -> {
                        if (task.isSuccessful()) {
                            Set<String> current = new HashSet<>(
                                prefs.getStringSet("subscribed_fcm_topics", new HashSet<>())
                            );
                            if (current.remove(topicToRemove)) {
                                prefs.edit().putStringSet("subscribed_fcm_topics", current).apply();
                            }
                        }
                    });
                }
            }
            for (String topic : desired) {
                final String topicToAdd = topic;
                messaging.subscribeToTopic(topicToAdd).addOnCompleteListener(task -> {
                    if (task.isSuccessful()) {
                        Set<String> current = new HashSet<>(
                            prefs.getStringSet("subscribed_fcm_topics", new HashSet<>())
                        );
                        if (current.add(topicToAdd)) {
                            prefs.edit().putStringSet("subscribed_fcm_topics", current).apply();
                        }
                    }
                });
            }
        } catch (Throwable ignored) {
            // Do not crash if Play Services or FCM is unavailable
        }
    }

    private void unsubscribeSessionFcmTopicsSafely(SharedPreferences prefs) {
        FirebaseMessaging messaging = getFirebaseMessagingOrNull();
        if (messaging == null) return;
        try {
            String prefix = getFcmTopicPrefix();
            Set<String> previous = new HashSet<>(
                prefs.getStringSet("subscribed_fcm_topics", new HashSet<>())
            );
            for (String oldTopic : previous) {
                if (!oldTopic.equals(prefix + "_updates")
                    && !oldTopic.equals(prefix + "_all")) {
                    messaging.unsubscribeFromTopic(oldTopic);
                }
            }
        } catch (Throwable ignored) {
            // Ignore unsubscribe failures on logout
        }
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        final String rawFilename = call.getString("filename", "export_file");
        final String rawMime = call.getString("mimeType", "application/octet-stream");
        final String rawBase64 = call.getString("base64Data", "");
        final boolean openAfterSave = Boolean.TRUE.equals(call.getBoolean("openAfterSave", true));

        if (rawBase64 == null || rawBase64.trim().isEmpty()) {
            call.reject("بيانات الملف فارغة.");
            return;
        }

        final String safeName = sanitizeFilename(rawFilename);
        final String mimeType = (rawMime != null && !rawMime.trim().isEmpty())
            ? rawMime.trim()
            : "application/octet-stream";

        new Thread(() -> {
            try {
                String cleanBase64 = rawBase64.trim();
                int commaIdx = cleanBase64.indexOf(',');
                if (commaIdx >= 0 && cleanBase64.substring(0, commaIdx).contains("base64")) {
                    cleanBase64 = cleanBase64.substring(commaIdx + 1);
                }

                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                if (bytes == null || bytes.length == 0) {
                    call.reject("تعذر قراءة محتوى الملف.");
                    return;
                }
                if (bytes.length > 25 * 1024 * 1024) {
                    call.reject("حجم الملف أكبر من الحد المسموح (25 ميجابايت).");
                    return;
                }

                Context ctx = getContext();
                Uri savedUri;
                String savedLocation;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    String downloadSubdir = (ctx.getPackageName().endsWith(".beta") || ctx.getPackageName().endsWith(".staging")) ? "ItqanBeta" : "Itqan";
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + downloadSubdir);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    savedUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (savedUri == null) {
                        call.reject("تعذر إنشاء الملف في مجلد التنزيلات.");
                        return;
                    }
                    try (OutputStream out = resolver.openOutputStream(savedUri)) {
                        if (out == null) {
                            resolver.delete(savedUri, null, null);
                            call.reject("تعذر فتح مجرى الكتابة للملف.");
                            return;
                        }
                        out.write(bytes);
                        out.flush();
                    } catch (Throwable writeErr) {
                        resolver.delete(savedUri, null, null);
                        throw writeErr;
                    }

                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(savedUri, done, null, null);
                    savedLocation = "Downloads/" + downloadSubdir + "/" + safeName;
                } else {
                    File exportDir = new File(ctx.getCacheDir(), "exports");
                    if (!exportDir.exists() && !exportDir.mkdirs()) {
                        call.reject("تعذر إنشاء مجلد حفظ الملف.");
                        return;
                    }
                    File outFile = new File(exportDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    savedUri = FileProvider.getUriForFile(
                        ctx,
                        ctx.getPackageName() + ".fileprovider",
                        outFile
                    );
                    savedLocation = safeName;
                }

                final Uri finalUri = savedUri;
                final String finalLocation = savedLocation;

                if (getActivity() != null) {
                    getActivity().runOnUiThread(() -> {
                        try {
                            Toast.makeText(ctx, "تم حفظ الملف: " + finalLocation, Toast.LENGTH_LONG).show();
                        } catch (Throwable ignored) {}
                        if (openAfterSave) {
                            openOrShareUri(finalUri, mimeType, safeName);
                        }
                    });
                }

                JSObject result = new JSObject();
                result.put("saved", true);
                result.put("filename", safeName);
                result.put("location", finalLocation);
                result.put("uri", finalUri.toString());
                call.resolve(result);
            } catch (Throwable err) {
                call.reject("تعذر حفظ الملف على الهاتف.");
            }
        }).start();
    }

    private void openOrShareUri(Uri uri, String mimeType, String filename) {
        try {
            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
            viewIntent.setDataAndType(uri, mimeType);
            viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(viewIntent, "فتح " + filename).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Throwable ignored) {
            try {
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(mimeType);
                shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(Intent.createChooser(shareIntent, "مشاركة " + filename).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Throwable ignored2) {
                // File is already safely saved in Downloads/Itqan
            }
        }
    }

    private String sanitizeFilename(String input) {
        String base = (input == null ? "export_file" : input.trim())
            .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_")
            .replace("..", "_");
        if (base.isEmpty() || ".".equals(base)) {
            return "export_file";
        }
        return base.length() > 120 ? base.substring(base.length() - 120) : base;
    }

    @PluginMethod
    public void setOrientation(PluginCall call) {
        final String mode = call.getString("mode", "auto");
        if (getActivity() == null) {
            call.resolve();
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                if ("landscape".equalsIgnoreCase(mode)) {
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                } else if ("portrait".equalsIgnoreCase(mode)) {
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                } else {
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            } catch (Throwable ignored) {
                // Ignore orientation denial on restricted multi-window devices
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setExamCallMonitor(PluginCall call) {
        final boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        final boolean appUsesMic = Boolean.TRUE.equals(call.getBoolean("appUsesMic", false));
        callMonitorActive = active;
        callMonitorAppUsesMic = appUsesMic;
        if (!active) {
            latchedCallDetected = false;
            latchedCallKind = "";
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && modeChangedListener != null) {
                    CallModeWatcherApi31.unregister(getContext(), modeChangedListener);
                    modeChangedListener = null;
                }
            } catch (Throwable ignored) {}
            call.resolve();
            return;
        }
        latchedCallDetected = false;
        latchedCallKind = "";
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (modeChangedListener != null) {
                    CallModeWatcherApi31.unregister(getContext(), modeChangedListener);
                    modeChangedListener = null;
                }
                modeChangedListener = CallModeWatcherApi31.register(getContext(), () -> {
                    if (getActivity() == null) return;
                    getActivity().runOnUiThread(() -> {
                        try {
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                final String kind = latchedCallKind == null ? "voip" : latchedCallKind;
                                getBridge().getWebView().evaluateJavascript(
                                    "window.dispatchEvent(new CustomEvent('itqan-call-detected',{detail:{callKind:'" + kind + "'}}));",
                                    null
                                );
                            }
                        } catch (Throwable ignored) {}
                    });
                });
            }
        } catch (Throwable ignored) {}
        snapshotCallState(getContext());
        call.resolve();
    }

    @PluginMethod
    public void getCallState(PluginCall call) {
        final boolean consumeLatch = Boolean.TRUE.equals(call.getBoolean("consumeLatch", false));
        Context ctx = getContext();
        int mode = AudioManager.MODE_NORMAL;
        boolean inCall = false;
        boolean inCommunication = false;
        boolean inRingtone = false;
        boolean ownMicSilenced = false;
        boolean voipPlayback = false;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                mode = am.getMode();
            }
            ownMicSilenced = isOwnMicSilenced(ctx);
            voipPlayback = !callMonitorAppUsesMic && hasVoiceCommPlayback(ctx);
            inCall = (mode == AudioManager.MODE_IN_CALL);
            inRingtone = (mode == AudioManager.MODE_RINGTONE);
            inCommunication = (mode == AudioManager.MODE_IN_COMMUNICATION && (!callMonitorAppUsesMic || ownMicSilenced)) || voipPlayback;
            if (callMonitorActive) {
                if (inCall) {
                    latchedCallDetected = true;
                    latchedCallKind = "cellular";
                } else if (inCommunication || ownMicSilenced) {
                    latchedCallDetected = true;
                    latchedCallKind = "voip";
                }
            }
        } catch (Throwable ignored) {}

        boolean wasDetected = latchedCallDetected;
        String callKind = "";
        if (inCall) {
            callKind = "cellular";
        } else if (inCommunication || ownMicSilenced) {
            callKind = "voip";
        } else if (wasDetected && latchedCallKind != null && !latchedCallKind.isEmpty()) {
            callKind = latchedCallKind;
        } else if (inRingtone) {
            callKind = "ringing";
        }

        if (consumeLatch && wasDetected) {
            latchedCallDetected = false;
            latchedCallKind = "";
        }

        JSObject result = new JSObject();
        result.put("inCall", inCall);
        result.put("inCommunication", inCommunication);
        result.put("inRingtone", inRingtone);
        result.put("ownMicSilenced", ownMicSilenced);
        result.put("wasCallDetected", wasDetected);
        result.put("callKind", callKind);
        result.put("androidMode", mode);
        call.resolve(result);
    }

    @PluginMethod
    public void setScreenshotBlocked(PluginCall call) {
        final boolean blocked = Boolean.TRUE.equals(call.getBoolean("blocked", true));
        final boolean persist = Boolean.TRUE.equals(call.getBoolean("persist", true));
        if (persist) {
            try {
                SharedPreferences prefs = getContext().getSharedPreferences(
                    ItqanNotificationService.PREFS_NAME,
                    Context.MODE_PRIVATE
                );
                prefs.edit().putBoolean("screenshotBlocked", blocked).apply();
            } catch (Throwable ignored) {}
        }
        if (getActivity() instanceof MainActivity) {
            MainActivity main = (MainActivity) getActivity();
            if (persist) {
                main.setTempScreenshotOverride(null);
            } else {
                main.setTempScreenshotOverride(blocked);
            }
        }
        JSObject result = new JSObject();
        result.put("blocked", blocked);
        result.put("persisted", persist);
        call.resolve(result);
    }

    @PluginMethod
    public void restoreScreenshotPolicy(PluginCall call) {
        boolean effective = true;
        if (getActivity() instanceof MainActivity) {
            MainActivity main = (MainActivity) getActivity();
            main.setTempScreenshotOverride(null);
            effective = main.isScreenshotBlockedEffective();
        }
        JSObject result = new JSObject();
        result.put("blocked", effective);
        call.resolve(result);
    }

    @PluginMethod
    public void getScreenshotBlocked(PluginCall call) {
        boolean blocked = true;
        try {
            if (getActivity() instanceof MainActivity) {
                blocked = ((MainActivity) getActivity()).isScreenshotBlockedEffective();
            } else {
                SharedPreferences prefs = getContext().getSharedPreferences(
                    ItqanNotificationService.PREFS_NAME,
                    Context.MODE_PRIVATE
                );
                blocked = prefs.getBoolean("screenshotBlocked", true);
            }
        } catch (Throwable ignored) {}
        JSObject result = new JSObject();
        result.put("blocked", blocked);
        call.resolve(result);
    }

    @PluginMethod
    public void setCopyPasteBlocked(PluginCall call) {
        final boolean blocked = Boolean.TRUE.equals(call.getBoolean("blocked", true));
        final boolean persist = Boolean.TRUE.equals(call.getBoolean("persist", true));
        if (persist) {
            try {
                SharedPreferences prefs = getContext().getSharedPreferences(
                    ItqanNotificationService.PREFS_NAME,
                    Context.MODE_PRIVATE
                );
                prefs.edit().putBoolean("copyPasteBlocked", blocked).apply();
            } catch (Throwable ignored) {}
        }
        if (getActivity() instanceof MainActivity) {
            MainActivity main = (MainActivity) getActivity();
            if (persist) {
                main.setTempCopyPasteOverride(null);
            } else {
                main.setTempCopyPasteOverride(blocked);
            }
        }
        JSObject result = new JSObject();
        result.put("blocked", blocked);
        result.put("persisted", persist);
        call.resolve(result);
    }

    @PluginMethod
    public void restoreCopyPastePolicy(PluginCall call) {
        boolean effective = true;
        if (getActivity() instanceof MainActivity) {
            MainActivity main = (MainActivity) getActivity();
            main.setTempCopyPasteOverride(null);
            effective = main.isCopyPasteBlockedEffective();
        }
        JSObject result = new JSObject();
        result.put("blocked", effective);
        call.resolve(result);
    }

    @PluginMethod
    public void getCopyPasteBlocked(PluginCall call) {
        boolean blocked = true;
        try {
            if (getActivity() instanceof MainActivity) {
                blocked = ((MainActivity) getActivity()).isCopyPasteBlockedEffective();
            } else {
                SharedPreferences prefs = getContext().getSharedPreferences(
                    ItqanNotificationService.PREFS_NAME,
                    Context.MODE_PRIVATE
                );
                blocked = prefs.getBoolean("copyPasteBlocked", true);
            }
        } catch (Throwable ignored) {}
        JSObject result = new JSObject();
        result.put("blocked", blocked);
        call.resolve(result);
    }

    @PluginMethod
    public void setSystemBarsTheme(PluginCall call) {
        boolean isDark = Boolean.TRUE.equals(call.getBoolean("isDark", true));
        String color = call.getString("color", isDark ? "#0B0C0E" : "#F5F4F0");
        if (getActivity() instanceof MainActivity) {
            ((MainActivity) getActivity()).applySystemBarsTheme(isDark, color, true);
        }
        JSObject result = new JSObject();
        result.put("isDark", isDark);
        result.put("color", color);
        call.resolve(result);
    }

    private void startNotificationService(boolean checkNow) {
        try {
            Intent intent = new Intent(getContext(), ItqanNotificationService.class);
            if (checkNow) intent.setAction("CHECK_NOW");
            ContextCompat.startForegroundService(getContext(), intent);
        } catch (Throwable ignored) {
            // Ignore background restriction errors gracefully
        }
    }
}
