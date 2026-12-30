package com.apnasahiwal.businessmanager;

import android.app.Activity;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "ApnaOta")
public class OtaUpdaterPlugin extends Plugin {

    @PluginMethod
    public void applyUpdate(PluginCall call) {
        String downloadUrl = call.getString("url", "");
        String version = call.getString("version", "");

        if (downloadUrl == null || downloadUrl.trim().isEmpty()) {
            call.reject("Missing OTA download URL");
            return;
        }

        String sanitizedVersion = (version != null ? version : "latest").replaceAll("[^a-zA-Z0-9._-]", "_");
        final String safeVersion = sanitizedVersion.isEmpty() ? "latest" : sanitizedVersion;
        final String folderName = "v_" + safeVersion + "_" + System.currentTimeMillis();

        new Thread(() -> {
            File bundlesRoot = new File(getContext().getFilesDir(), "ota_bundles");
            File targetDir = new File(bundlesRoot, folderName);
            HttpURLConnection conn = null;

            try {
                if (!targetDir.exists() && !targetDir.mkdirs()) {
                    throw new IOException("Could not create OTA directory");
                }

                URL url = new URL(downloadUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                conn.setRequestProperty("Cache-Control", "no-cache");

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new IOException("Server returned HTTP " + code);
                }

                String targetCanonical = targetDir.getCanonicalPath() + File.separator;
                byte[] buffer = new byte[8192];

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     ZipInputStream zis = new ZipInputStream(in)) {
                    ZipEntry entry;
                    while ((entry = zis.getNextEntry()) != null) {
                        File outFile = new File(targetDir, entry.getName());
                        String outCanonical = outFile.getCanonicalPath();
                        if (!outCanonical.startsWith(targetCanonical)) {
                            throw new SecurityException("Blocked invalid zip path: " + entry.getName());
                        }
                        if (entry.isDirectory()) {
                            if (!outFile.exists() && !outFile.mkdirs()) {
                                throw new IOException("Failed to create dir: " + outFile.getName());
                            }
                        } else {
                            File parent = outFile.getParentFile();
                            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                                throw new IOException("Failed to create parent dir");
                            }
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                int len;
                                while ((len = zis.read(buffer)) > 0) {
                                    fos.write(buffer, 0, len);
                                }
                            }
                        }
                        zis.closeEntry();
                    }
                }

                File indexFile = new File(targetDir, "index.html");
                if (!indexFile.exists()) {
                    deleteRecursive(targetDir);
                    throw new IOException("Update bundle is missing index.html");
                }

                String bundlePath = targetDir.getAbsolutePath();

                // Persist so Capacitor Bridge automatically loads this bundle on future launches
                SharedPreferences prefs = getContext().getSharedPreferences(
                    WebView.WEBVIEW_PREFS_NAME,
                    Activity.MODE_PRIVATE
                );
                prefs.edit().putString(WebView.CAP_SERVER_PATH, bundlePath).apply();

                // Clean up older OTA bundles to save phone storage
                File[] existing = bundlesRoot.listFiles();
                if (existing != null) {
                    for (File dir : existing) {
                        if (!dir.getAbsolutePath().equals(bundlePath)) {
                            deleteRecursive(dir);
                        }
                    }
                }

                JSObject ret = new JSObject();
                ret.put("updated", true);
                ret.put("version", safeVersion);
                ret.put("path", bundlePath);
                call.resolve(ret);

                // Switch WebView immediately to the new bundle
                Activity activity = getActivity();
                if (activity != null) {
                    activity.runOnUiThread(() -> getBridge().setServerBasePath(bundlePath));
                }
            } catch (Exception e) {
                deleteRecursive(targetDir);
                call.reject(e.getMessage() != null ? e.getMessage() : "OTA update failed");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }

    @PluginMethod
    public void resetToBuiltIn(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
            WebView.WEBVIEW_PREFS_NAME,
            Activity.MODE_PRIVATE
        );
        prefs.edit().remove(WebView.CAP_SERVER_PATH).apply();
        call.resolve();
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> getBridge().setServerAssetPath("public"));
        }
    }

    private void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        file.delete();
    }
}
