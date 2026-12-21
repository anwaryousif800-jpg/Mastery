package com.itqan.exams;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import androidx.core.content.ContextCompat;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;

public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {
  private static final String UPDATES_CHANNEL_ID = "itqan_updates";

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    registerPlugin(ItqanPrefsPlugin.class);
    super.onCreate(savedInstanceState);
    getWindow().setFlags(
      WindowManager.LayoutParams.FLAG_SECURE,
      WindowManager.LayoutParams.FLAG_SECURE
    );
    createUpdatesNotificationChannel();
    subscribeToUpdatesTopicSafely();
    startBackgroundNotificationServiceSafely();
  }

  @Override
  public void onResume() {
    super.onResume();
    startBackgroundNotificationServiceSafely();
  }

  private void startBackgroundNotificationServiceSafely() {
    try {
      Intent serviceIntent = new Intent(this, ItqanNotificationService.class);
      ContextCompat.startForegroundService(this, serviceIntent);
    } catch (Throwable ignored) {
      // Ignore if OS restricts foreground start before notification permission is granted
    }
  }

  private void createUpdatesNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
          UPDATES_CHANNEL_ID,
          "تحديثات وتنبيهات إتقان",
          NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("إشعارات التحديث التلقائي للتطبيق والتنبيهات الهامة");
        channel.enableVibration(true);
        channel.setShowBadge(true);
        manager.createNotificationChannel(channel);
      } catch (Throwable ignored) {
        // Ignore channel setup errors on older/restricted ROMs
      }
    }
  }

  private void subscribeToUpdatesTopicSafely() {
    try {
      int googleAppIdRes = getResources().getIdentifier("google_app_id", "string", getPackageName());
      if (googleAppIdRes == 0) return;
      if (FirebaseApp.getApps(this).isEmpty()) {
        FirebaseApp.initializeApp(this);
      }
      if (FirebaseApp.getApps(this).isEmpty()) return;
      String topic = getPackageName().endsWith(".staging")
        ? "itqan_updates_staging"
        : "itqan_updates_prod";
      FirebaseMessaging.getInstance().subscribeToTopic(topic);
    } catch (Throwable ignored) {
      // Do not crash if Firebase Messaging / google-services.json is not configured yet
    }
  }

  @Override
  public void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);

    if (
      requestCode >= GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MIN &&
      requestCode < GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MAX
    ) {
      PluginHandle pluginHandle = getBridge().getPlugin("SocialLogin");
      if (pluginHandle == null) {
        Log.i("Google Activity Result", "SocialLogin login handle is null");
        return;
      }
      Plugin plugin = pluginHandle.getInstance();
      if (!(plugin instanceof SocialLoginPlugin)) {
        Log.i("Google Activity Result", "SocialLogin plugin instance is not SocialLoginPlugin");
        return;
      }
      ((SocialLoginPlugin) plugin).handleGoogleLoginIntent(requestCode, data);
    }
  }

  @Override
  public void IHaveModifiedTheMainActivityForTheUseWithSocialLoginPlugin() {
    // Required marker method for @capgo/capacitor-social-login on Android
  }
}
