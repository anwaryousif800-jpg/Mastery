package com.itqan.exams;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.util.Log;
import android.view.ActionMode;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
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
  private Object screenCaptureCallback = null;

  private boolean isBetaBuild() {
    String pkg = getPackageName();
    return pkg.endsWith(".beta") || pkg.endsWith(".staging");
  }

  private String getUpdatesChannelId() {
    return isBetaBuild() ? BETA_UPDATES_CHANNEL_ID : PROD_UPDATES_CHANNEL_ID;
  }

  private static final String PREF_SCREENSHOT_BLOCKED = "screenshotBlocked";
  private static final String PREF_COPY_PASTE_BLOCKED = "copyPasteBlocked";
  private static final String PREF_UI_IS_DARK = "uiIsDark";
  private static final String PREF_UI_BAR_COLOR = "uiBarColor";
  private static final String DEFAULT_DARK_BG = "#0B0C0E";
  private static final String DEFAULT_LIGHT_BG = "#F5F4F0";
  private volatile Boolean tempScreenshotOverride = null;
  private volatile Boolean tempCopyPasteOverride = null;

  public boolean isScreenshotBlockedEffective() {
    Boolean overrideVal = tempScreenshotOverride;
    if (overrideVal != null) return overrideVal;
    try {
      android.content.SharedPreferences prefs = getSharedPreferences(
        ItqanNotificationService.PREFS_NAME,
        MODE_PRIVATE
      );
      return prefs.getBoolean(PREF_SCREENSHOT_BLOCKED, true);
    } catch (Throwable ignored) {
      return true;
    }
  }

  public void setTempScreenshotOverride(Boolean overrideBlocked) {
    tempScreenshotOverride = overrideBlocked;
    runOnUiThread(this::applyScreenshotPolicy);
  }

  public boolean isCopyPasteBlockedEffective() {
    Boolean overrideVal = tempCopyPasteOverride;
    if (overrideVal != null) return overrideVal;
    try {
      android.content.SharedPreferences prefs = getSharedPreferences(
        ItqanNotificationService.PREFS_NAME,
        MODE_PRIVATE
      );
      return prefs.getBoolean(PREF_COPY_PASTE_BLOCKED, true);
    } catch (Throwable ignored) {
      return true;
    }
  }

  public void setTempCopyPasteOverride(Boolean overrideBlocked) {
    tempCopyPasteOverride = overrideBlocked;
    runOnUiThread(this::applyCopyPastePolicy);
  }

  public void applyCopyPastePolicy() {
    final boolean blocked = isCopyPasteBlockedEffective();
    try {
      if (getBridge() != null && getBridge().getWebView() != null) {
        WebView webView = getBridge().getWebView();
        webView.setLongClickable(!blocked);
        webView.setHapticFeedbackEnabled(!blocked);
        if (blocked) {
          webView.setOnLongClickListener(v -> true);
        } else {
          webView.setOnLongClickListener(null);
        }
      }
    } catch (Throwable ignored) {
      // Ignore on restricted WebViews
    }
  }

  @Override
  public void onActionModeStarted(ActionMode mode) {
    super.onActionModeStarted(mode);
    if (isCopyPasteBlockedEffective() && mode != null) {
      try {
        mode.finish();
      } catch (Throwable ignored) {
        // Ignore finish errors on custom OEM ROMs
      }
    }
  }

  public void applyScreenshotPolicy() {
    final boolean blocked = isScreenshotBlockedEffective();
    try {
      if (getWindow() != null) {
        if (blocked) {
          getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
          getWindow().setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
          );
        } else {
          getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
      }
    } catch (Throwable ignored) {
      // Ignore on restricted ROMs
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      try {
        setRecentsScreenshotEnabled(!blocked);
      } catch (Throwable ignored) {
        // Ignore if OEM disables this API
      }
    }
    try {
      if (getWindow() != null && getWindow().getDecorView() != null) {
        setSurfaceViewsSecure(getWindow().getDecorView(), blocked);
        getWindow().getDecorView().invalidate();
      }
    } catch (Throwable ignored) {
      // Ignore traversal failures
    }
    if (blocked) {
      registerCaptureWatcher();
    } else {
      unregisterCaptureWatcher();
    }
  }

  private void setSurfaceViewsSecure(View view, boolean secure) {
    if (view instanceof SurfaceView) {
      try {
        ((SurfaceView) view).setSecure(secure);
      } catch (Throwable ignored) {
        // Ignore on older GPUs
      }
    } else if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) {
        setSurfaceViewsSecure(group.getChildAt(i), secure);
      }
    }
  }

  private static final class CaptureWatcherApi34 {
    static Object register(final MainActivity activity) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null;
      final Activity.ScreenCaptureCallback callback = () -> activity.runOnUiThread(() -> {
        if (!activity.isScreenshotBlockedEffective()) return;
        activity.applyScreenshotPolicy();
        try {
          if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
            activity.getBridge().getWebView().evaluateJavascript(
              "window.dispatchEvent(new CustomEvent('itqan-screenshot-attempt'));",
              null
            );
          }
        } catch (Throwable ignored) {}
      });
      activity.registerScreenCaptureCallback(activity.getMainExecutor(), callback);
      return callback;
    }

    static void unregister(final MainActivity activity, final Object callback) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || callback == null) return;
      activity.unregisterScreenCaptureCallback((Activity.ScreenCaptureCallback) callback);
    }
  }

  private void registerCaptureWatcher() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      try {
        if (screenCaptureCallback != null) return;
        screenCaptureCallback = CaptureWatcherApi34.register(this);
      } catch (Throwable ignored) {
        // Ignore if callback registration is restricted
      }
    }
  }

  private void unregisterCaptureWatcher() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && screenCaptureCallback != null) {
      try {
        CaptureWatcherApi34.unregister(this, screenCaptureCallback);
      } catch (Throwable ignored) {}
      screenCaptureCallback = null;
    }
  }

  private void hideSystemActionBar() {
    try {
      if (getSupportActionBar() != null) {
        getSupportActionBar().hide();
      }
    } catch (Throwable ignored) {}
    try {
      if (getActionBar() != null) {
        getActionBar().hide();
      }
    } catch (Throwable ignored) {}
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    registerPlugin(ItqanPrefsPlugin.class);
    super.onCreate(savedInstanceState);
    hideSystemActionBar();
    applySystemBarsTheme();
    applySystemBarInsets();
    applyScreenshotPolicy();
    applyCopyPastePolicy();
    setupWebViewMediaPermissions();
    createUpdatesNotificationChannel();
    subscribeToUpdatesTopicSafely();
    startBackgroundNotificationServiceSafely();
  }

  public boolean getEffectiveUiIsDark() {
    try {
      SharedPreferences prefs = getSharedPreferences(
        ItqanNotificationService.PREFS_NAME,
        MODE_PRIVATE
      );
      if (prefs.contains(PREF_UI_IS_DARK)) {
        return prefs.getBoolean(PREF_UI_IS_DARK, false);
      }
    } catch (Throwable ignored) {
      // Fallback to OS night mode
    }
    int nightModeFlags = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
    return nightModeFlags == Configuration.UI_MODE_NIGHT_YES;
  }

  public int getEffectiveSystemBarColor() {
    boolean isDark = getEffectiveUiIsDark();
    String fallback = isDark ? DEFAULT_DARK_BG : DEFAULT_LIGHT_BG;
    try {
      SharedPreferences prefs = getSharedPreferences(
        ItqanNotificationService.PREFS_NAME,
        MODE_PRIVATE
      );
      String saved = prefs.getString(PREF_UI_BAR_COLOR, fallback);
      if (saved != null && saved.trim().startsWith("#")) {
        return Color.parseColor(saved.trim());
      }
    } catch (Throwable ignored) {
      // Fallback below
    }
    return Color.parseColor(fallback);
  }

  public void setSystemBarsTheme(boolean isDark, String hexColor) {
    String fallback = isDark ? DEFAULT_DARK_BG : DEFAULT_LIGHT_BG;
    String safeHex = fallback;
    int parsedColor;
    try {
      if (hexColor != null && hexColor.trim().startsWith("#")) {
        parsedColor = Color.parseColor(hexColor.trim());
        safeHex = hexColor.trim();
      } else {
        parsedColor = Color.parseColor(fallback);
      }
    } catch (Throwable ignored) {
      parsedColor = Color.parseColor(fallback);
    }

    try {
      SharedPreferences prefs = getSharedPreferences(
        ItqanNotificationService.PREFS_NAME,
        MODE_PRIVATE
      );
      prefs.edit()
        .putBoolean(PREF_UI_IS_DARK, isDark)
        .putString(PREF_UI_BAR_COLOR, safeHex)
        .apply();
    } catch (Throwable ignored) {
      // Non-fatal persistence error
    }

    final int finalColor = parsedColor;
    final boolean finalIsDark = isDark;
    runOnUiThread(() -> applySystemBarsTheme(finalIsDark, finalColor));
  }

  public void applySystemBarsTheme() {
    applySystemBarsTheme(getEffectiveUiIsDark(), getEffectiveSystemBarColor());
  }

  @SuppressWarnings("deprecation")
  public void applySystemBarsTheme(boolean isDark, int color) {
    try {
      Window window = getWindow();
      if (window != null) {
        window.setBackgroundDrawable(new ColorDrawable(color));
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.clearFlags(
          WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS |
          WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION
        );
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          window.setStatusBarContrastEnforced(false);
          window.setNavigationBarContrastEnforced(false);
        }
        View decor = window.getDecorView();
        if (decor != null) {
          decor.setBackgroundColor(color);
          WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
          controller.setAppearanceLightStatusBars(!isDark);
          controller.setAppearanceLightNavigationBars(!isDark);
        }
      }
      View content = findViewById(android.R.id.content);
      if (content != null) {
        content.setBackgroundColor(color);
        if (content instanceof ViewGroup && ((ViewGroup) content).getChildCount() > 0) {
          View rootChild = ((ViewGroup) content).getChildAt(0);
          if (rootChild != null) {
            rootChild.setBackgroundColor(color);
          }
        }
      }
      if (getBridge() != null && getBridge().getWebView() != null) {
        getBridge().getWebView().setBackgroundColor(color);
      }
    } catch (Throwable ignored) {
      // Ignore on restricted OEM ROMs
    }
  }

  private void applySystemBarInsets() {
    try {
      View content = findViewById(android.R.id.content);
      if (content == null) return;
      content.setBackgroundColor(getEffectiveSystemBarColor());
      ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
        Insets insets = windowInsets.getInsets(
          WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
        );
        v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
        v.setBackgroundColor(getEffectiveSystemBarColor());
        return WindowInsetsCompat.CONSUMED;
      });
      ViewCompat.requestApplyInsets(content);
    } catch (Throwable ignored) {
      // Ignore on restricted ROMs without inset dispatch
    }
  }

  @Override
  public void onStart() {
    super.onStart();
    applySystemBarsTheme();
    applyScreenshotPolicy();
    applyCopyPastePolicy();
  }

  @Override
  public void onStop() {
    unregisterCaptureWatcher();
    super.onStop();
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    if (hasFocus) {
      applySystemBarsTheme();
      applyScreenshotPolicy();
      applyCopyPastePolicy();
    }
  }

  private void setupWebViewMediaPermissions() {
    try {
      if (getBridge() == null || getBridge().getWebView() == null) return;
      getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
          // Keep all embedded video navigation strictly inside the app (block popups/external redirects)
          return false;
        }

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
  public void onPause() {
    ItqanPrefsPlugin.snapshotCallState(this);
    super.onPause();
  }

  @Override
  public void onResume() {
    super.onResume();
    ItqanPrefsPlugin.snapshotCallState(this);
    applySystemBarsTheme();
    applyScreenshotPolicy();
    applyCopyPastePolicy();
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
