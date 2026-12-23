package com.itqan.exams;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "ItqanPrefs")
public class ItqanPrefsPlugin extends Plugin {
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
        prefs.edit()
            .remove("userRole")
            .remove("userUid")
            .remove("teacherId")
            .remove("studentUid")
            .remove("idToken")
            .remove("refreshToken")
            .remove("idTokenExpiryMs")
            .apply();
        call.resolve();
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
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Itqan");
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
                    savedLocation = "Downloads/Itqan/" + safeName;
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
