package com.apnasahiwal.businessmanager;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.plugin.WebView;

public class MainActivity extends BridgeActivity {

    private static final String PREF_LAST_APK_CODE = "apna_last_apk_version_code";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        clearStaleOtaIfApkUpgraded();
        registerPlugin(BiometricAuthPlugin.class);
        registerPlugin(OtaUpdaterPlugin.class);
        registerPlugin(SmsGatewayPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /**
     * If a newer APK was installed over an older one, clear any stale OTA
     * CAP_SERVER_PATH so the app ALWAYS loads the fresh built-in bundle instead
     * of staying stuck on an older OTA version.
     */
    private void clearStaleOtaIfApkUpgraded() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            long currentCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;

            SharedPreferences prefs = getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
            long lastCode = prefs.getLong(PREF_LAST_APK_CODE, -1L);
            if (currentCode != lastCode) {
                prefs.edit()
                    .remove(WebView.CAP_SERVER_PATH)
                    .putLong(PREF_LAST_APK_CODE, currentCode)
                    .apply();
            }
        } catch (Exception ignored) {
            // Safe fallback: never block app startup
        }
    }
}
