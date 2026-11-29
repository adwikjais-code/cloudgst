package com.cloudgst.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Calendar;
import java.util.Locale;

/**
 * GST portal app ke andar:
 * - ID + password pehle se bhare hue, aapko sirf captcha dalna hai.
 * - Login ke turant baad pichhle month ka GSTR-1 Prepare Online khud khul jata hai.
 * - Upar dono buttons (GSTR-1 & GSTR-3B) pichhle month ke Prepare Online page par seedha pahunchate hain.
 */
public class PortalLoginActivity extends Activity {

    private static final String LOGIN_URL = "https://services.gst.gov.in/services/login";
    private static final String AUTH_DASHBOARD_URL = "https://services.gst.gov.in/services/auth/dashboard";
    private static final String PORTAL_PROFILE = "gst_portal_ui";
    private static final String[] MONTH_NAMES = {
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
    };

    private WebView web;
    private CookieManager portalCookieManager;
    private String username = "";
    private String password = "";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int tries = 0;
    private boolean injected = false;

    // Resolved filing period (defaults to previous calendar month)
    private String targetFy = "";       // e.g. "2026-27"
    private String targetMonFull = "";  // e.g. "OCTOBER"
    private String targetMonShort = ""; // e.g. "OCT"
    private String targetMonTitle = ""; // e.g. "Oct"
    private String periodLabel = "";    // e.g. "October (2026-27)"

    private static final int FILE_CHOOSER_REQ = 4109;
    private String prepTarget = "";
    private int prepRunSeq = 0;
    private int prepTries = 0;
    private int prepNoneTicks = 0;
    private ValueCallback<Uri[]> fileChooserCallback = null;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        username = getIntent().getStringExtra("u");
        password = getIntent().getStringExtra("p");
        if (username == null) username = "";
        if (password == null) password = "";
        String rawFp = getIntent().getStringExtra("fp");
        String rawLabel = getIntent().getStringExtra("per");
        resolveTargetPeriod(rawFp, rawLabel);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0f172a"));

        // ---- top bar ----
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(10), dp(10), dp(8), dp(10));
        bar.setBackgroundColor(Color.parseColor("#0f172a"));

        TextView title = new TextView(this);
        title.setText("GST Portal • " + periodLabel);
        title.setTextColor(Color.parseColor("#e2e8f0"));
        title.setTextSize(11.5f);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        bar.addView(title, lp);

        // ---- GSTR-1 / GSTR-3B Prepare Online shortcuts ----
        Button g1 = new Button(this);
        g1.setText("📄 GSTR-1 (" + targetMonTitle + ")");
        g1.setTextColor(Color.parseColor("#052e1b"));
        g1.setTextSize(10f);
        g1.setAllCaps(false);
        g1.setBackgroundColor(Color.parseColor("#22c55e"));
        g1.setPadding(dp(8), 0, dp(8), 0);
        g1.setOnClickListener(v -> openPrepare("GSTR-1", false));
        LinearLayout.LayoutParams lp1 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp1.rightMargin = dp(4);
        bar.addView(g1, lp1);

        Button g3 = new Button(this);
        g3.setText("📄 GSTR-3B (" + targetMonTitle + ")");
        g3.setTextColor(Color.parseColor("#052236"));
        g3.setTextSize(10f);
        g3.setAllCaps(false);
        g3.setBackgroundColor(Color.parseColor("#38bdf8"));
        g3.setPadding(dp(8), 0, dp(8), 0);
        g3.setOnClickListener(v -> openPrepare("GSTR-3B", false));
        LinearLayout.LayoutParams lp3 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp3.rightMargin = dp(6);
        bar.addView(g3, lp3);

        Button close = new Button(this);
        close.setText("✕");
        close.setTextColor(Color.WHITE);
        close.setTextSize(14f);
        close.setBackgroundColor(Color.parseColor("#334155"));
        close.setPadding(dp(10), 0, dp(10), 0);
        close.setOnClickListener(v -> finish());
        bar.addView(close, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- webview ----
        web = new WebView(this);
        if (PhoneLogin.multiProfileSupported()) {
            try {
                WebViewCompat.setProfile(web, PORTAL_PROFILE);
                Profile prof = ProfileStore.getInstance().getOrCreateProfile(PORTAL_PROFILE);
                portalCookieManager = prof.getCookieManager();
            } catch (Throwable ignored) {
                portalCookieManager = CookieManager.getInstance();
            }
        } else {
            portalCookieManager = CookieManager.getInstance();
        }
        root.addView(web, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setUserAgentString(s.getUserAgentString().replace("; wv", ""));
        portalCookieManager.setAcceptCookie(true);
        portalCookieManager.setAcceptThirdPartyCookies(web, true);
        web.addJavascriptInterface(new PortalDownloadBridge(), "CloudGSTPortalDl");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                injectBlobHook(view);
                String u = url == null ? "" : url.toLowerCase(Locale.US);
                if (u.contains("/login")) {
                    tries = 0;
                    injected = false;
                    fillLoginFields();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.US);
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.US);
                boolean isGstHost = ("https".equals(scheme) || "http".equals(scheme))
                        && (host.equals("gst.gov.in") || host.endsWith(".gst.gov.in"));
                if (isGstHost) return false;
                if (!"https".equals(scheme) && !"http".equals(scheme)) return true;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileChooserCallback != null) {
                    try { fileChooserCallback.onReceiveValue(null); } catch (Exception ignored) { }
                    fileChooserCallback = null;
                }
                fileChooserCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(Intent.createChooser(intent, "File chunein"), FILE_CHOOSER_REQ);
                    return true;
                } catch (Exception e) {
                    try {
                        Intent fallback = params != null ? params.createIntent() : new Intent(Intent.ACTION_GET_CONTENT);
                        if (fallback.getType() == null) fallback.setType("*/*");
                        startActivityForResult(fallback, FILE_CHOOSER_REQ);
                        return true;
                    } catch (Exception e2) {
                        if (fileChooserCallback != null) {
                            fileChooserCallback.onReceiveValue(null);
                            fileChooserCallback = null;
                        }
                        Toast.makeText(PortalLoginActivity.this, "File picker khol nahi paye", Toast.LENGTH_SHORT).show();
                        return false;
                    }
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                try {
                    final WebView popup = new WebView(PortalLoginActivity.this);
                    if (PhoneLogin.multiProfileSupported()) {
                        try { WebViewCompat.setProfile(popup, PORTAL_PROFILE); } catch (Throwable ignored) { }
                    }
                    WebSettings ps = popup.getSettings();
                    ps.setJavaScriptEnabled(true);
                    ps.setDomStorageEnabled(true);
                    ps.setUserAgentString(view.getSettings().getUserAgentString());
                    if (portalCookieManager != null) {
                        portalCookieManager.setAcceptCookie(true);
                        portalCookieManager.setAcceptThirdPartyCookies(popup, true);
                    }
                    popup.addJavascriptInterface(new PortalDownloadBridge(), "CloudGSTPortalDl");
                    popup.setDownloadListener((url, userAgent, disposition, mime, size) -> {
                        handlePortalDownload(popup, url, userAgent, disposition, mime);
                        handler.postDelayed(() -> {
                            try { popup.destroy(); } catch (Throwable ignored) { }
                        }, 8000);
                    });
                    popup.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageFinished(WebView pv, String purl) {
                            injectBlobHook(pv);
                            if (purl != null && (purl.startsWith("http://") || purl.startsWith("https://"))
                                    && !purl.toLowerCase(Locale.US).contains("download")) {
                                handler.postDelayed(() -> {
                                    try {
                                        if (web != null) web.loadUrl(purl);
                                        pv.destroy();
                                    } catch (Throwable ignored) { }
                                }, 1200);
                            }
                        }
                    });
                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(popup);
                    resultMsg.sendToTarget();
                    return true;
                } catch (Throwable t) {
                    return false;
                }
            }
        });

        web.setDownloadListener((url, userAgent, disposition, mime, size) ->
                handlePortalDownload(web, url, userAgent, disposition, mime));

        // Har client ke liye fresh isolated portal session (purane client ke cookies clear)
        try {
            portalCookieManager.removeAllCookies(ignored -> {
                try { portalCookieManager.flush(); } catch (Throwable ignored2) { }
                if (web != null) web.loadUrl(LOGIN_URL);
            });
        } catch (Throwable ignored) {
            web.loadUrl(LOGIN_URL);
        }
    }

    private void injectBlobHook(WebView target) {
        if (target == null) return;
        String js = "(function(){"
                + "if(window.__cgPortalBlobHook)return;window.__cgPortalBlobHook=1;"
                + "var blobs=window.__cgBlobs=window.__cgBlobs||Object.create(null);"
                + "var oc=URL.createObjectURL,or=URL.revokeObjectURL;"
                + "if(typeof oc==='function'){URL.createObjectURL=function(o){var u=oc.apply(this,arguments);try{if(u&&o instanceof Blob)blobs[u]=o;}catch(_){}return u;};}"
                + "if(typeof or==='function'){URL.revokeObjectURL=function(u){if(u&&blobs[u]){setTimeout(function(){try{delete blobs[u];}catch(_){}try{or.call(URL,u);}catch(_){}},15000);return;}return or.apply(this,arguments);};}"
                + "function sendB(b,rn){try{var fn=String(rn||'').trim();if(!fn||fn==='undefined'||fn==='null')fn='GST_Download';"
                + "var fr=new FileReader();fr.onload=function(){var s=String(fr.result||'');var i=s.indexOf(',');"
                + "if(window.CloudGSTPortalDl)window.CloudGSTPortalDl.saveBlob(fn,i>=0?s.slice(i+1):'',String((b&&b.type)||''));};fr.readAsDataURL(b);}catch(_){}}"
                + "var ock=HTMLAnchorElement.prototype.click;"
                + "HTMLAnchorElement.prototype.click=function(){try{var h=String(this.href||'');if(h.indexOf('blob:')===0){"
                + "var fn=this.getAttribute('download')||this.download||'';"
                + "if(blobs[h]){sendB(blobs[h],fn);return;}"
                + "if(this.hasAttribute('download')||this.download){fetch(h).then(function(r){return r.blob();}).then(function(b){sendB(b,fn);}).catch(function(){});return;}"
                + "}}catch(_){}return ock.apply(this,arguments);};"
                + "})()";
        try { target.evaluateJavascript(js, null); } catch (Throwable ignored) { }
    }

    private void handlePortalDownload(WebView sourceWeb, String url, String userAgent, String disposition, String mime) {
        if (url == null || url.isEmpty()) return;
        final WebView src = sourceWeb != null ? sourceWeb : web;
        final String fname = guessDownloadName(url, disposition, mime);
        final String safeMime = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime;
        if (url.startsWith("blob:")) {
            captureBlobDownload(src, url, fname, safeMime);
            return;
        }
        if (url.startsWith("data:")) {
            saveDataUriDownload(url, fname, safeMime);
            return;
        }
        Uri u = Uri.parse(url);
        String scheme = u == null || u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.US);
        if (!"https".equals(scheme) && !"http".equals(scheme)) {
            Toast.makeText(PortalLoginActivity.this, "Invalid download URI scheme",
                    Toast.LENGTH_SHORT).show();
            return;
        }
        Toast.makeText(PortalLoginActivity.this, "⬇️ Download ho raha hai: " + fname, Toast.LENGTH_SHORT).show();
        // First try in-WebView fetch() so Chromium's real TLS/Akamai session & cookies are used (avoids HTTP 403 WAF block!)
        if (src != null) {
            String js = "(function(){try{fetch(" + JSONObject.quote(url) + ",{credentials:'include'}).then(function(r){"
                    + "if(!r.ok)throw new Error('HTTP '+r.status);"
                    + "var cd=r.headers.get('content-disposition')||'';var ct=r.headers.get('content-type')||" + JSONObject.quote(safeMime) + ";"
                    + "var m=cd.match(/filename\\*?=(?:UTF-8'')?\"?([^\";\\r\\n]+)\"?/i);"
                    + "var fn=(m&&m[1])?decodeURIComponent(m[1].trim()):" + JSONObject.quote(fname) + ";"
                    + "return r.blob().then(function(b){return {b:b,fn:fn,ct:ct};});"
                    + "}).then(function(res){"
                    + "var fr=new FileReader();fr.onload=function(){var s=String(fr.result||'');var i=s.indexOf(',');"
                    + "if(window.CloudGSTPortalDl)window.CloudGSTPortalDl.saveBlob(res.fn,i>=0?s.slice(i+1):'',res.ct);};"
                    + "fr.readAsDataURL(res.b);"
                    + "}).catch(function(){"
                    + "if(window.CloudGSTPortalDl)window.CloudGSTPortalDl.fallbackHttp(" + JSONObject.quote(url) + "," + JSONObject.quote(fname) + "," + JSONObject.quote(safeMime) + ");"
                    + "});}catch(e){"
                    + "if(window.CloudGSTPortalDl)window.CloudGSTPortalDl.fallbackHttp(" + JSONObject.quote(url) + "," + JSONObject.quote(fname) + "," + JSONObject.quote(safeMime) + ");"
                    + "}})()";
            try {
                src.evaluateJavascript(js, null);
                return;
            } catch (Throwable ignored) { }
        }
        startHttpFallbackDownload(url, userAgent, fname, safeMime);
    }

    private void startHttpFallbackDownload(String url, String userAgent, String fname, String safeMime) {
        try { if (portalCookieManager != null) portalCookieManager.flush(); } catch (Throwable ignored) { }
        final String referer = web != null ? web.getUrl() : LOGIN_URL;
        final String ua = (userAgent == null || userAgent.isEmpty())
                ? (web != null ? web.getSettings().getUserAgentString() : "") : userAgent;
        new Thread(() -> downloadAuthenticatedUrl(url, ua, referer, fname, safeMime)).start();
    }

    private class PortalDownloadBridge {
        @JavascriptInterface
        public void saveBlob(final String name, final String b64, final String mime) {
            if (b64 == null || b64.isEmpty()) {
                runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this, "❌ Download khaali mila", Toast.LENGTH_SHORT).show());
                return;
            }
            new Thread(() -> {
                try {
                    byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                    saveBytesToDownloads(bytes, sanitizeDlName(name), mime);
                } catch (Throwable t) {
                    runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this,
                            "❌ Download save fail: " + t.getMessage(), Toast.LENGTH_LONG).show());
                }
            }).start();
        }

        @JavascriptInterface
        public void fallbackHttp(final String url, final String fname, final String mime) {
            runOnUiThread(() -> startHttpFallbackDownload(url, null, fname, mime));
        }
    }

    private void captureBlobDownload(WebView src, String blobUrl, String fname, String mime) {
        if (src == null) return;
        Toast.makeText(this, "⬇️ Download ho raha hai: " + fname, Toast.LENGTH_SHORT).show();
        String js = "(function(){try{"
                + "var b=(window.__cgBlobs&&window.__cgBlobs[" + JSONObject.quote(blobUrl) + "])||null;"
                + "var go=function(bl){var fr=new FileReader();fr.onload=function(){var s=String(fr.result||'');var i=s.indexOf(',');"
                + "if(window.CloudGSTPortalDl)window.CloudGSTPortalDl.saveBlob(" + JSONObject.quote(fname)
                + ",i>=0?s.slice(i+1):'',String((bl&&bl.type)||" + JSONObject.quote(mime) + "));};fr.readAsDataURL(bl);};"
                + "if(b){go(b);return;}"
                + "fetch(" + JSONObject.quote(blobUrl) + ").then(function(r){return r.blob();}).then(go);"
                + "}catch(e){}})()";
        src.evaluateJavascript(js, null);
    }

    private void saveDataUriDownload(String dataUrl, String fname, String mime) {
        new Thread(() -> {
            try {
                int cut = dataUrl.indexOf(',');
                if (cut < 0) return;
                String meta = dataUrl.substring(5, cut);
                String payload = dataUrl.substring(cut + 1);
                byte[] bytes = meta.contains(";base64")
                        ? Base64.decode(payload, Base64.DEFAULT)
                        : Uri.decode(payload).getBytes("UTF-8");
                saveBytesToDownloads(bytes, sanitizeDlName(fname), mime);
            } catch (Throwable t) {
                runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this,
                        "❌ Download save fail: " + t.getMessage(), Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    private void downloadAuthenticatedUrl(String urlStr, String ua, String referer,
                                          String fallbackName, String fallbackMime) {
        HttpURLConnection conn = null;
        try {
            String curUrl = urlStr;
            int code = 0;
            for (int hop = 0; hop < 6; hop++) {
                if (conn != null) { conn.disconnect(); conn = null; }
                URL u = new URL(curUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(25000);
                conn.setReadTimeout(45000);
                if (ua != null && !ua.isEmpty()) conn.setRequestProperty("User-Agent", ua);
                String hopCookie = portalCookieManager != null ? portalCookieManager.getCookie(curUrl) : "";
                if (hopCookie != null && !hopCookie.isEmpty()) conn.setRequestProperty("Cookie", hopCookie);
                if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) break;
                    curUrl = new URL(u, loc).toString();
                    continue;
                }
                break;
            }
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            String disp = conn.getHeaderField("Content-Disposition");
            String ctype = conn.getContentType();
            String finalMime = (ctype != null && !ctype.isEmpty()) ? ctype.split(";")[0].trim() : fallbackMime;
            String finalName = (disp != null && !disp.isEmpty())
                    ? guessDownloadName(curUrl, disp, finalMime) : fallbackName;
            InputStream in = conn.getInputStream();
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                bos.write(buf, 0, n);
                if (bos.size() > 35 * 1024 * 1024) throw new Exception("File > 35MB");
            }
            in.close();
            saveBytesToDownloads(bos.toByteArray(), sanitizeDlName(finalName), finalMime);
        } catch (Throwable t) {
            runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this,
                    "❌ Download fail: " + t.getMessage(), Toast.LENGTH_LONG).show());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void saveBytesToDownloads(byte[] data, String fileName, String mime) throws Exception {
        final String portalErr = portalErrorJsonMessage(data);
        if (portalErr != null) {
            runOnUiThread(() -> {
                try {
                    new AlertDialog.Builder(PortalLoginActivity.this)
                            .setTitle("GST Portal ne PDF nahi bheja")
                            .setMessage("Portal ka jawab:\n" + portalErr
                                    + "\n\nTip: Certificate PDF ke liye upar menu se Services → User Services → View/Download Certificates khol kar Download icon dabayein.")
                            .setPositiveButton("OK", null)
                            .show();
                } catch (Throwable ignored) {
                    Toast.makeText(PortalLoginActivity.this, "⚠️ " + portalErr, Toast.LENGTH_LONG).show();
                }
            });
            return;
        }
        String safeMime = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime;
        String finalName = fileName;
        // Magic-bytes check: %PDF- -> .pdf, PK.. -> .zip (never save PDF as .json!)
        if (data != null && data.length >= 5
                && data[0] == '%' && data[1] == 'P' && data[2] == 'D' && data[3] == 'F' && data[4] == '-') {
            safeMime = "application/pdf";
            finalName = ensureExt(finalName, ".pdf", new String[]{".json", ".txt", ".bin", ".html", ".htm"});
        } else if (data != null && data.length >= 4
                && data[0] == 'P' && data[1] == 'K' && data[2] == 3 && data[3] == 4) {
            if (!finalName.toLowerCase(Locale.US).endsWith(".xlsx") && !finalName.toLowerCase(Locale.US).endsWith(".docx")) {
                safeMime = "application/zip";
                finalName = ensureExt(finalName, ".zip", new String[]{".json", ".txt", ".bin"});
            }
        } else if (safeMime.toLowerCase(Locale.US).contains("pdf")) {
            finalName = ensureExt(finalName, ".pdf", new String[]{".json", ".txt", ".bin", ".html", ".htm"});
        } else if (safeMime.toLowerCase(Locale.US).contains("json")) {
            finalName = ensureExt(finalName, ".json", new String[]{".txt", ".bin"});
        } else if (safeMime.toLowerCase(Locale.US).contains("csv")) {
            finalName = ensureExt(finalName, ".csv", new String[]{".txt", ".bin"});
        }

        final String savedName = finalName;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Downloads.DISPLAY_NAME, savedName);
            cv.put(MediaStore.Downloads.MIME_TYPE, safeMime);
            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CloudGST");
            Uri outUri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (outUri == null) throw new Exception("Downloads write failed");
            try (OutputStream os = getContentResolver().openOutputStream(outUri)) {
                if (os == null) throw new Exception("Stream null");
                os.write(data);
                os.flush();
            }
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "CloudGST");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, savedName);
            try (FileOutputStream fos = new FileOutputStream(f)) {
                fos.write(data);
                fos.flush();
            }
        }
        runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this,
                "✅ Downloads/CloudGST me save hua: " + savedName, Toast.LENGTH_LONG).show());
    }

    private String portalErrorJsonMessage(byte[] data) {
        if (data == null || data.length == 0 || data.length > 8192) return null;
        try {
            String txt = new String(data, "UTF-8").trim();
            if (!txt.startsWith("{") || !txt.endsWith("}")) return null;
            String low = txt.toLowerCase(Locale.US);
            if (low.contains("\"gstin\"") || low.contains("\"b2b\"") || low.contains("\"b2cs\"")
                    || low.contains("\"exp\"") || low.contains("\"docdata\"") || low.contains("\"fp\"")
                    || low.contains("\"sup_details\"") || low.contains("\"itc_elg\"")
                    || low.contains("\"hsn\"") || low.contains("\"ctin\"")) {
                return null;
            }
            try {
                JSONObject obj = new JSONObject(txt);
                JSONObject err = obj.optJSONObject("error");
                if (err != null) {
                    String m = err.optString("message", err.optString("desc", ""));
                    if (!m.isEmpty()) return m;
                }
                for (String k : new String[]{"message", "msg", "error", "errorMessage", "desc", "status"}) {
                    String v = obj.optString(k, "");
                    if (!v.isEmpty() && !v.startsWith("{")) return v;
                }
            } catch (Throwable ignored) { }
            return txt.length() > 160 ? txt.substring(0, 160) : txt;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private String sanitizeDlName(String name) {
        String s = (name == null ? "" : name).replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        String low = s.toLowerCase(Locale.US);
        if (s.isEmpty() || low.equals("undefined") || low.equals("null")
                || low.startsWith("undefined.") || low.startsWith("null.")) {
            return "GST_File_" + System.currentTimeMillis();
        }
        return s;
    }

    private String ensureExt(String name, String ext, String[] badExts) {
        String low = name.toLowerCase(Locale.US);
        if (low.endsWith(ext)) return name;
        for (String bad : badExts) {
            if (low.endsWith(bad)) {
                return name.substring(0, name.length() - bad.length()) + ext;
            }
        }
        int dot = name.lastIndexOf('.');
        if (dot > 0 && (name.length() - dot) >= 2 && (name.length() - dot) <= 6) {
            return name;
        }
        return name + ext;
    }

    private String guessDownloadName(String url, String disposition, String mime) {
        try {
            String guess = URLUtil.guessFileName(url, disposition, mime);
            if (guess != null && !guess.trim().isEmpty()) return sanitizeDlName(guess);
        } catch (Throwable ignored) { }
        String ext = (mime != null && mime.toLowerCase(Locale.US).contains("pdf")) ? ".pdf"
                : (mime != null && mime.toLowerCase(Locale.US).contains("json")) ? ".json"
                : (mime != null && mime.toLowerCase(Locale.US).contains("zip")) ? ".zip" : "";
        return "GST_File_" + System.currentTimeMillis() + ext;
    }

    private void resolveTargetPeriod(String rawFp, String rawLabel) {
        int month = -1;
        int year = -1;
        String fp = rawFp == null ? "" : rawFp.trim();
        if (fp.length() == 6) {
            try {
                int m = Integer.parseInt(fp.substring(0, 2));
                int y = Integer.parseInt(fp.substring(2, 6));
                if (m >= 1 && m <= 12 && y >= 2017) {
                    month = m;
                    year = y;
                }
            } catch (Exception ignored) { }
        }
        if (month < 0) {
            Calendar cal = Calendar.getInstance();
            cal.add(Calendar.MONTH, -1);
            month = cal.get(Calendar.MONTH) + 1;
            year = cal.get(Calendar.YEAR);
        }
        String name = MONTH_NAMES[Math.max(0, Math.min(11, month - 1))];
        int fyStart = month >= 4 ? year : year - 1;
        targetFy = String.format(Locale.US, "%d-%02d", fyStart, (fyStart + 1) % 100);
        targetMonFull = name.toUpperCase(Locale.US);
        targetMonShort = targetMonFull.substring(0, 3);
        targetMonTitle = name.substring(0, 3);
        periodLabel = (rawLabel != null && !rawLabel.trim().isEmpty())
                ? rawLabel.trim()
                : (name + " (" + targetFy + ")");
    }

    /** Login page ke fields dhoondh kar ID/password bharta hai; har 1.2s me 10 baar tak retry. */
    private void fillLoginFields() {
        if (web == null) return;
        final String js = buildFillScript();
        web.evaluateJavascript(js, value -> {
            boolean ok = value != null && value.startsWith("true");
            if (ok) {
                injected = true;
                Toast.makeText(PortalLoginActivity.this,
                        "ID/password bhar diye — ab sirf captcha dalein", Toast.LENGTH_SHORT).show();
                return;
            }
            if (tries < 10) {
                tries++;
                handler.postDelayed(this::fillLoginFields, 1200);
            }
        });
    }

    // ================= GSTR-1 / GSTR-3B "Prepare Online" shortcut =================

    private void openPrepare(final String type, final boolean autoTriggered) {
        if (web == null) return;
        String url = web.getUrl() == null ? "" : web.getUrl().toLowerCase(Locale.US);
        if (url.contains("/login")) {
            if (!autoTriggered) {
                Toast.makeText(this, "Pehle captcha dalein aur Login dabayein — phir yeh button chalega",
                        Toast.LENGTH_LONG).show();
            }
            return;
        }
        prepRunSeq++;
        final int seq = prepRunSeq;
        prepTarget = (type == null || type.isEmpty()) ? "GSTR-1" : type;
        prepTries = 0;
        prepNoneTicks = 0;
        Toast.makeText(this, prepTarget + " Prepare Online (" + periodLabel + ") khol rahe hain…",
                Toast.LENGTH_SHORT).show();
        handler.postDelayed(() -> stepPrepare(seq), 350);
    }

    private void stepPrepare(final int seq) {
        if (web == null || seq != prepRunSeq) return;
        final String type = prepTarget;
        prepTries++;
        web.evaluateJavascript(buildPrepareScript(type), value -> {
            if (web == null || seq != prepRunSeq) return;
            String tok = value == null ? "NONE" : value.replace("\"", "").trim();

            if ("LOGIN".equals(tok)) {
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "Pehle captcha dalein aur Login dabayein", Toast.LENGTH_SHORT).show();
                return;
            }
            if ("DONE".equals(tok) || "CLICKED_PREPARE".equals(tok)) {
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "✅ " + type + " Prepare Online khul raha hai (" + periodLabel + ")",
                        Toast.LENGTH_LONG).show();
                return;
            }
            if ("ALREADY_FILED".equals(tok)) {
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "ℹ️ " + periodLabel + " ka " + type + " pehle se Filed hai",
                        Toast.LENGTH_LONG).show();
                return;
            }

            long delay = 1250;
            if ("GOTO_DASH".equals(tok)) {
                prepNoneTicks = 0;
                delay = 1450;
            } else if ("SETTING".equals(tok)) {
                prepNoneTicks = 0;
                delay = 1000;
            } else if ("SEARCHED".equals(tok) || "WAIT_TILES".equals(tok)) {
                prepNoneTicks = 0;
                delay = 1300;
            } else {
                prepNoneTicks++;
                if (prepNoneTicks == 3) {
                    web.loadUrl(AUTH_DASHBOARD_URL);
                    handler.postDelayed(() -> stepPrepare(seq), 1800);
                    return;
                }
            }

            if (prepTries >= 24) {
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "⚠️ Portal ne " + type + " khud nahi khola — Returns Dashboard par " + targetMonTitle + " select karein",
                        Toast.LENGTH_LONG).show();
                return;
            }
            handler.postDelayed(() -> stepPrepare(seq), delay);
        });
    }

    private String buildPrepareScript(String type) {
        boolean is3b = type != null && type.toUpperCase(Locale.US).contains("3B");
        String targetKey = (is3b ? "GSTR-3B" : "GSTR-1") + "|" + targetFy + "|" + targetMonFull;
        return "(function(){try{"
                + "var IS3B=" + (is3b ? "true" : "false") + ";"
                + "var FY=" + JSONObject.quote(targetFy) + ";"
                + "var MONF=" + JSONObject.quote(targetMonFull) + ";"
                + "var MONS=" + JSONObject.quote(targetMonShort) + ";"
                + "var TKEY=" + JSONObject.quote(targetKey) + ";"
                + "var D=document,W=window;"
                + "var Q=function(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));};"
                + "var vis=function(e){try{return !!(e&&e.offsetParent!==null);}catch(_){return false;}};"
                + "var flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};"
                + "var href=String(location.href||'').toLowerCase();"
                + "if(href.indexOf('gst.gov.in')<0)return 'NONE';"
                + "if(href.indexOf('/login')>=0||D.querySelector('input[type=\"password\"]'))return 'LOGIN';"
                + "var bodyU=flat(D.body).toUpperCase(),isDash=href.indexOf('/dashboard')>=0;"
                + "if(/ACCESS\\s+DENIED/i.test(bodyU)){W.__cgPrepSearchedKey='';var dn=D.querySelector('a[href*=\"/services/auth/dashboard\"]')||Q('a,button').find(function(e){return vis(e)&&/^DASHBOARD$/i.test(flat(e));});if(dn){dn.click();return 'GOTO_DASH';}location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}"
                + "if(IS3B){"
                + "if(((href.indexOf('gstr3b')>=0||href.indexOf('return3b')>=0)&&!isDash)||/DO YOU WANT TO FILE NIL RETURN|3\\.1\\s*\\(?[A-Z]?\\)?\\s*DETAILS OF OUTWARD|SAVE GSTR-?3B|SYSTEM GENERATED SUMMARY FOR GSTR-?3B/i.test(bodyU))return 'DONE';"
                + "}else{"
                + "if((href.indexOf('gstr1')>=0&&href.indexOf('gstr1a')<0&&href.indexOf('offline')<0&&!isDash)||(/B2B,\\s*SEZ,\\s*DE|ADD RECORD DETAILS|GENERATE SUMMARY|SAVE GSTR-?1|GSTR-?1\\s*\\/\\s*IFF/i.test(bodyU)&&!/GSTR-?3B/i.test(bodyU)))return 'DONE';"
                + "}"
                + "if(!isDash&&(href.indexOf('/returns/auth/gstr')>=0||href.indexOf('/returns2/')>=0||href.indexOf('/return3b')>=0||href.indexOf('offline')>=0)){"
                + "W.__cgPrepSearchedKey='';var rdl=D.querySelector('a[href*=\"/returns/auth/dash\"]');if(rdl&&vis(rdl)){rdl.click();return 'GOTO_DASH';}"
                + "var md=D.querySelector('a[href*=\"/services/auth/dashboard\"]')||Q('a,button').find(function(e){return vis(e)&&/^DASHBOARD$/i.test(flat(e));});if(md){md.click();return 'GOTO_DASH';}"
                + "location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}"
                + "Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});"
                + "var bs=Q('button,a');"
                + "if(href.indexOf('/returns')>=0){"
                + "var sels=Q('select').filter(vis);"
                + "if(sels.length){"
                + "var changed=false,qn=(Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9))+1;"
                + "var qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>=3?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):null;"
                + "sels.forEach(function(sl){var ops=sl.options||[],allTxt=flat(sl).toUpperCase(),isFY=/20\\d{2}/.test(allTxt),isQ=/QUARTER|APR.*JUN/.test(allTxt);"
                + "for(var o=0;o<ops.length;o++){var ot=String(ops[o].text||'').toUpperCase().trim();if(!ot||/^SELECT/.test(ot))continue;"
                + "var hit=(isFY&&ot.indexOf(FY)>=0)||(isQ&&qn>0&&(ot.indexOf('QUARTER '+qn)>=0||(qR[qn]&&qR[qn].test(ot))))||(!isFY&&!isQ&&(ot.indexOf(MONF)>=0||(mR&&mR.test(ot))));"
                + "if(hit){if(sl.selectedIndex!==o){sl.selectedIndex=o;sl.dispatchEvent(new Event('change',{bubbles:true}));try{if(W.angular&&W.angular.element)W.angular.element(sl).triggerHandler('change');}catch(_){}changed=true;}break;}}});"
                + "if(changed){W.__cgPrepSearchedKey='';return 'SETTING';}"
                + "if(W.__cgPrepSearchedKey!==TKEY){var sb=bs.find(function(b){return vis(b)&&/^SEARCH$/i.test(flat(b));});if(sb){W.__cgPrepSearchedKey=TKEY;sb.click();return 'SEARCHED';}}"
                + "for(var i=0;i<bs.length;i++){var b=bs[i];if(!vis(b)||!/PREPARE\\s+ONLINE/i.test(flat(b)))continue;"
                + "for(var p=b.parentNode,h=0;p&&h<6;p=p.parentNode,h++){var pt=flat(p);if(pt.length>1500)break;"
                + "var mc=IS3B?/GSTR-?3B\\b/i.test(pt):(/GSTR-?1(?!A)\\b/i.test(pt)&&!/GSTR-?1A/i.test(pt)&&!/GSTR-?3B/i.test(pt));"
                + "if(mc){W.__cgPrepSearchedKey='';try{b.scrollIntoView({block:'center'});}catch(_){}b.click();return 'CLICKED_PREPARE';}}}"
                + "for(var j=0;j<bs.length;j++){var vb=bs[j];if(!vis(vb)||!/^VIEW$/i.test(flat(vb)))continue;"
                + "for(var vp=vb.parentNode,vh=0;vp&&vh<6;vp=vp.parentNode,vh++){var vpt=flat(vp);if(vpt.length>1500)break;"
                + "var mf=IS3B?(/GSTR-?3B\\b/i.test(vpt)&&/FILED/i.test(vpt)):(/GSTR-?1(?!A)\\b/i.test(vpt)&&!/GSTR-?1A/i.test(vpt)&&!/GSTR-?3B/i.test(vpt)&&/FILED/i.test(vpt));"
                + "if(mf)return 'ALREADY_FILED';}}"
                + "return 'WAIT_TILES';}}"
                + "var rl=D.querySelector('a[href*=\"/returns/auth/dash\"]');if(rl&&vis(rl)){rl.click();return 'GOTO_DASH';}"
                + "var rb=Q('a,button,span,li').find(function(e){return vis(e)&&/^RETURNS?\\s+DASHBOARD$/i.test(flat(e));});if(rb){rb.click();return 'GOTO_DASH';}"
                + "return 'NONE';}catch(e){return 'NONE';}})()";
    }

    /** Login page ke fields dhoondh kar ID/password bharta hai. */
    private String buildFillScript() {
        String u = JSONObject.quote(username);
        String p = JSONObject.quote(password);
        StringBuilder js = new StringBuilder();
        js.append("(function(){try{");
        js.append("var U=").append(u).append(",P=").append(p).append(";");
        js.append("function fill(el,v){if(!el)return false;if(el.value===v)return true;");
        js.append("var d=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value');");
        js.append("try{d.set.call(el,v);}catch(e){el.value=v;}");
        js.append("el.dispatchEvent(new Event('input',{bubbles:true}));");
        js.append("el.dispatchEvent(new Event('change',{bubbles:true}));");
        js.append("el.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true}));");
        js.append("el.dispatchEvent(new Event('blur',{bubbles:true}));return true;}");
        js.append("function byId(ids){for(var i=0;i<ids.length;i++){var e=document.getElementById(ids[i]);");
        js.append("if(e&&e.offsetParent!==null)return e;}return null;}");
        js.append("var pass=byId(['user_pass','password','pwd','pass','userPassword_u'])");
        js.append("||document.querySelector('input[type=password]');");
        js.append("var user=byId(['username','user_name','userid','userID','login_name','userId'])");
        js.append("||document.querySelector('input[name*=user i],input[id*=user i]');");
        js.append("if(!user&&pass){var all=Array.prototype.slice.call(document.querySelectorAll('input'));");
        js.append("var idx=all.indexOf(pass);");
        js.append("for(var i=idx-1;i>=0;i--){var t=(all[i].type||'text');");
        js.append("if(t==='text'&&all[i].offsetParent!==null){user=all[i];break;}}}");
        js.append("var a=fill(user,U);var b=fill(pass,P);");
        js.append("if(a&&b){var cap=document.getElementById('captcha')||document.querySelector('input[name*=captcha i],input[id*=captcha i]');if(cap){try{cap.focus();}catch(_){}}}");
        js.append("return (a&&b)?'true':'false';");
        js.append("}catch(e){return 'false';}})()");
        return js.toString();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_ESCAPE) {
            finish();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ) {
            ValueCallback<Uri[]> cb = fileChooserCallback;
            fileChooserCallback = null;
            if (cb != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
                    if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int n = data.getClipData().getItemCount();
                        results = new Uri[n];
                        for (int i = 0; i < n; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[] { data.getData() };
                    }
                }
                try { cb.onReceiveValue(results); } catch (Exception ignored) { }
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        prepRunSeq++;
        handler.removeCallbacksAndMessages(null);
        if (fileChooserCallback != null) {
            try { fileChooserCallback.onReceiveValue(null); } catch (Exception ignored) { }
            fileChooserCallback = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
