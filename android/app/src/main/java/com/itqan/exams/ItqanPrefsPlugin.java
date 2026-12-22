package com.itqan.exams;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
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
