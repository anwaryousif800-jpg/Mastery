package com.itqan.exams;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;

public class ItqanBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
        ) {
            // Android 15 (API 35+) forbids starting dataSync foreground services from
            // BOOT_COMPLETED / background broadcasts and terminates the app if attempted.
            if (Build.VERSION.SDK_INT >= 35) {
                return;
            }
            try {
                Intent serviceIntent = new Intent(context, ItqanNotificationService.class);
                ContextCompat.startForegroundService(context, serviceIntent);
            } catch (Throwable ignored) {
                // Ignore background start restrictions on newer OEM ROMs
            }
        }
    }
}
