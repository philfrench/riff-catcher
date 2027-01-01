package uk.riffcatcher.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import org.json.JSONArray;
import org.json.JSONObject;

/** Riff Catcher: the page in assets/web, plus the microphone, Android's share sheet and in-app updates. */
public class Main extends Activity {
    static final String REPO = "philfrench/riff-catcher", HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/index.html";
    static final int MIC = 1, SONG = 2;

    private WebView web;
    private PermissionRequest asking;
    private android.webkit.ValueCallback<Uri[]> choosing;
    private String apkUrl;
    private volatile boolean downloading;
    private boolean waitingToInstall;
    private File apk;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        apk = new File(Files.root(this), "update/riff-catcher.apk");
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0xFF17181A);
        // keep clear of the status bar, the gesture bar and the keyboard
        frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
                return in.consumeSystemWindowInsets();
            }
        });
        web = new WebView(this);
        web.setBackgroundColor(0xFF17181A);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Bridge(), "RiffNative");
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        web.loadUrl(HOME);
    }

    private class Pages extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (HOST.equals(u.getHost())) {
                String p = u.getPath();
                try {
                    if (p == null || p.contains("..")) throw new IOException();
                    String type = p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
                    return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, getAssets().open("web" + p));
                } catch (IOException e) { return none(); }
            }
            return "blob".equals(u.getScheme()) || "data".equals(u.getScheme()) ? null : none(); // the page itself never uses the network
        }
        private WebResourceResponse none() { return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0])); }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (HOST.equals(r.getUrl().getHost())) return false;
            if ("https".equals(r.getUrl().getScheme())) try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) { }
            return true;
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    }

    private class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (choosing != null) choosing.onReceiveValue(null);
            choosing = cb;
            try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*"), SONG); } catch (Exception e) { choosing = null; return false; }
            return true;
        }
        @Override public void onPermissionRequest(final PermissionRequest r) {
            boolean mic = false;
            for (String k : r.getResources()) mic |= PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(k);
            if (!mic || !HOST.equals(r.getOrigin().getHost())) { r.deny(); return; }
            if (hasMic()) { grant(r); return; }
            asking = r;
            requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC);
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest r) { asking = null; }
    }

    private boolean hasMic() { return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED; }
    private static void grant(PermissionRequest r) { r.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE }); }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] res) {
        if (code != MIC || asking == null) return;
        if (hasMic()) grant(asking); else asking.deny();
        asking = null;
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != SONG || choosing == null) return;
        choosing.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[] { data.getData() } : null);
        choosing = null;
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.riffBack ? riffBack() : false", new android.webkit.ValueCallback<String>() {
            @Override public void onReceiveValue(String used) { if (!"true".equals(used)) moveTaskToBack(true); }
        });
    }

    @Override protected void onResume() {
        super.onResume();
        if (waitingToInstall && getPackageManager().canRequestPackageInstalls()) { waitingToInstall = false; install(); }
    }

    @Override protected void onDestroy() {
        if (web != null) { ((FrameLayout) web.getParent()).removeView(web); web.destroy(); web = null; }
        super.onDestroy();
    }

    private void tell(final String state, final int n) {
        runOnUiThread(new Runnable() { @Override public void run() { if (web != null) web.evaluateJavascript("window.riffUpdate && riffUpdate('" + state + "'," + n + ")", null); } });
    }

    private PackageInfo me() throws PackageManager.NameNotFoundException { return getPackageManager().getPackageInfo(getPackageName(), 0); }

    /** Called from the page. */
    private class Bridge {
        private File dir;
        private OutputStream out;
        private ArrayList<File> made = new ArrayList<File>();

        @JavascriptInterface public String version() { try { return me().versionName; } catch (Exception e) { return ""; } }

        @JavascriptInterface public void awake(final boolean on) {
            runOnUiThread(new Runnable() { @Override public void run() { if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } });
        }

        @JavascriptInterface public void openSettings() { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))); }

        @JavascriptInterface public void shareBegin() {
            File shares = new File(Files.root(Main.this), "share");
            File[] old = shares.listFiles();
            if (old != null) for (File d : old) if (System.currentTimeMillis() - d.lastModified() > 86400000L) { // uploads may still be reading newer ones
                File[] fs = d.listFiles(); if (fs != null) for (File f : fs) f.delete(); d.delete(); }
            dir = new File(shares, String.valueOf(System.currentTimeMillis())); dir.mkdirs(); made.clear();
        }

        @JavascriptInterface public boolean fileOpen(String name) {
            try {
                if (name.isEmpty() || name.startsWith(".") || name.contains("/") || dir == null) return false;
                File f = new File(dir, name); out = new FileOutputStream(f); made.add(f); return true;
            } catch (IOException e) { return false; }
        }

        @JavascriptInterface public boolean fileWrite(String b64) { try { out.write(Base64.decode(b64, Base64.DEFAULT)); return true; } catch (Exception e) { return false; } }
        @JavascriptInterface public void fileClose() { try { out.close(); } catch (Exception ignored) { } }

        @JavascriptInterface public boolean shareEnd(String title) {
            if (made.isEmpty()) return false;
            ArrayList<Uri> uris = new ArrayList<Uri>(); ClipData clip = null;
            for (File f : made) { Uri u = Files.uri(Main.this, f); uris.add(u); if (clip == null) clip = ClipData.newUri(getContentResolver(), title, u); else clip.addItem(new ClipData.Item(u)); }
            Intent i = new Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris).putExtra(Intent.EXTRA_SUBJECT, title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.setClipData(clip);
            final Intent pick = Intent.createChooser(i, title); pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            runOnUiThread(new Runnable() { @Override public void run() { startActivity(pick); } });
            return true;
        }

        @JavascriptInterface public void check() { new Thread(new Runnable() { @Override public void run() { look(); } }).start(); }
        @JavascriptInterface public void update() { if (!downloading && apkUrl != null) { downloading = true; new Thread(new Runnable() { @Override public void run() { fetch(); } }).start(); } }
    }

    /* ---------- updates: the newest release on GitHub ---------- */
    private HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setRequestProperty("User-Agent", "RiffCatcher");
        if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
        return c;
    }

    private void look() {
        try {
            HttpURLConnection c = open("https://api.github.com/repos/" + REPO + "/releases/latest");
            ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
            InputStream in = c.getInputStream(); while ((n = in.read(buf)) > 0) b.write(buf, 0, n); in.close();
            JSONObject r = new JSONObject(b.toString("UTF-8"));
            int latest = Integer.parseInt(r.getString("tag_name").replaceAll("\\D", ""));
            if (latest <= me().versionCode) { tell("none", 0); return; }
            JSONArray a = r.getJSONArray("assets");
            for (int i = 0; i < a.length(); i++) {
                String u = a.getJSONObject(i).getString("browser_download_url");
                if (u.startsWith("https://github.com/" + REPO + "/releases/download/") && u.endsWith(".apk")) { apkUrl = u; tell("ready", latest); return; }
            }
            tell("none", 0);
        } catch (Exception e) { tell("offline", 0); }
    }

    private void fetch() {
        try {
            HttpURLConnection c = open(apkUrl);
            apk.getParentFile().mkdirs();
            long total = c.getContentLength(), got = 0; int shown = -1, n; byte[] buf = new byte[65536];
            InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk);
            try { while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); got += n; int p = total > 0 ? (int) (got * 100 / total) : 0; if (p != shown) tell("loading", shown = p); } } finally { out.close(); in.close(); }
            PackageInfo i = getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
            if (i == null || !getPackageName().equals(i.packageName) || i.versionCode <= me().versionCode) throw new IOException("not an update");
            tell("ready", 0);
            runOnUiThread(new Runnable() { @Override public void run() { install(); } });
        } catch (Exception e) { apk.delete(); tell("failed", 0); }
        downloading = false;
    }

    /** Android shows its own confirmation, and refuses anything not signed with this app's key. */
    private void install() {
        if (!getPackageManager().canRequestPackageInstalls()) {
            waitingToInstall = true; tell("allow", 0);
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            return;
        }
        startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(Files.uri(this, apk), "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
