package com.itqan.exams;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import androidx.core.content.ContextCompat;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {
  private static final String PROD_UPDATES_CHANNEL_ID = "itqan_updates";
  private static final String BETA_UPDATES_CHANNEL_ID = "itqan_beta_updates";
  private static final int REQ_MEDIA_PERMS = 9042;
  private PermissionRequest pendingWebPermissionRequest = null;

  private boolean isBetaBuild() {
    String pkg = getPackageName();
    return pkg.endsWith(".beta") || pkg.endsWith(".staging");
  }

  private String getUpdatesChannelId() {
    return isBetaBuild() ? BETA_UPDATES_CHANNEL_ID : PROD_UPDATES_CHANNEL_ID;
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    registerPlugin(ItqanPrefsPlugin.class);
    super.onCreate(savedInstanceState);
    getWindow().setFlags(
      WindowManager.LayoutParams.FLAG_SECURE,
      WindowManager.LayoutParams.FLAG_SECURE
    );
    setupWebViewMediaPermissions();
    createUpdatesNotificationChannel();
    subscribeToUpdatesTopicSafely();
    startBackgroundNotificationServiceSafely();
  }

  private void setupWebViewMediaPermissions() {
    try {
      if (getBridge() == null || getBridge().getWebView() == null) return;
      getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
          runOnUiThread(() -> {
            String[] resources = request.getResources();
            List<String> neededAndroid = new ArrayList<>();
            boolean wantsCamera = false;
            boolean wantsMic = false;
            for (String res : resources) {
              if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                wantsCamera = true;
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                    != PackageManager.PERMISSION_GRANTED) {
                  neededAndroid.add(Manifest.permission.CAMERA);
                }
              }
              if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                wantsMic = true;
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                  neededAndroid.add(Manifest.permission.RECORD_AUDIO);
                }
              }
            }
            if (!wantsCamera && !wantsMic) {
              super.onPermissionRequest(request);
              return;
            }
            if (neededAndroid.isEmpty()) {
              request.grant(resources);
            } else {
              pendingWebPermissionRequest = request;
              ActivityCompat.requestPermissions(
                MainActivity.this,
                neededAndroid.toArray(new String[0]),
                REQ_MEDIA_PERMS
              );
            }
          });
        }
      });
    } catch (Throwable ignored) {
      // Ignore WebChromeClient customization failures on restricted WebViews
    }
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode == REQ_MEDIA_PERMS && pendingWebPermissionRequest != null) {
      PermissionRequest req = pendingWebPermissionRequest;
      pendingWebPermissionRequest = null;
      boolean allGranted = grantResults.length > 0;
      for (int res : grantResults) {
        if (res != PackageManager.PERMISSION_GRANTED) {
          allGranted = false;
          break;
        }
      }
      if (allGranted) {
        req.grant(req.getResources());
      } else {
        req.deny();
      }
    }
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
        String channelId = getUpdatesChannelId();
        String channelName = isBetaBuild() ? "تحديثات وتنبيهات إتقان بروفا" : "تحديثات وتنبيهات إتقان";
        NotificationChannel channel = new NotificationChannel(
          channelId,
          channelName,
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
      String googleAppId = getString(googleAppIdRes);
      if (googleAppId == null || googleAppId.trim().isEmpty()) return;
      if (FirebaseApp.getApps(this).isEmpty()) {
        FirebaseApp.initializeApp(this);
      }
      if (FirebaseApp.getApps(this).isEmpty()) return;
      String prefix = isBetaBuild() ? "itqan_beta" : "itqan";
      FirebaseMessaging messaging = FirebaseMessaging.getInstance();
      String updatesTopic = prefix + "_updates";
      String allTopic = prefix + "_all";
      messaging.subscribeToTopic(updatesTopic).addOnCompleteListener(task ->
        Log.i("ItqanFCM", "Topic " + updatesTopic + " subscribe ok=" + task.isSuccessful())
      );
      messaging.subscribeToTopic(allTopic).addOnCompleteListener(task ->
        Log.i("ItqanFCM", "Topic " + allTopic + " subscribe ok=" + task.isSuccessful())
      );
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
      if (getBridge() == null) return;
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
