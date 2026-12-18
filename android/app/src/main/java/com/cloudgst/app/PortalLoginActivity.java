package com.cloudgst.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.provider.MediaStore;
import android.text.TextUtils;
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
import android.widget.PopupMenu;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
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

    // Always previous calendar month from today (for Download dropdown)
    private String prevFy = "";         // e.g. "2026-27"
    private String prevMonFull = "";    // e.g. "OCTOBER"
    private String prevMonShort = "";   // e.g. "OCT"
    private String prevMonTitle = "";   // e.g. "Oct"
    private String prevMonthYear = "";  // e.g. "Oct 2026"

    private static final int FILE_CHOOSER_REQ = 4109;
    private String prepTarget = "";
    private int prepRunSeq = 0;
    private boolean prepRunning = false;
    private int prepTries = 0;
    private int prepNoneTicks = 0;
    private boolean dlOpenedView = false;
    private boolean dlOpenedSummary = false;
    private int accessDeniedCount = 0;
    private volatile boolean pageLoading = false;
    private volatile long pageLoadStartedMs = 0L;
    private ValueCallback<Uri[]> fileChooserCallback = null;

    // Built-in Turbo GST OTP Auto-Fill UI & State
    private static final int REQ_PORTAL_NOTIF = 4112;
    private Button otpBarBtn;
    private Button backBtn;
    private Button fwdBtn;
    private LinearLayout otpBannerBox;
    private TextView otpBannerText;
    private Button otpFillBtn;
    private Button otpCopyBtn;
    private GstOtpEngine.OtpEntry latestBannerOtp = null;
    private Runnable hideTurboWatchRunnable = null;
    private final GstOtpEngine.OtpArrivalListener portalOtpArrivalListener = entry -> onPortalOtpArrived(entry);
    private final GstOtpEngine.OtpStateListener portalOtpStateListener = (status, running) -> refreshOtpBarButton();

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
        root.setBackgroundColor(Color.parseColor("#12265C"));

        // ---- top bar ----
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(8), dp(8), dp(6), dp(8));
        bar.setBackgroundColor(Color.parseColor("#12265C"));

        // ---- browser-style back / forward navigation ----
        backBtn = makeBarBtn("◀", "#ffffff", "#334155");
        backBtn.setTextSize(13f);
        backBtn.setContentDescription("Back");
        backBtn.setOnClickListener(v -> { if (web != null && web.canGoBack()) { web.goBack(); updateNavButtons(); } });
        LinearLayout.LayoutParams lpb = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lpb.rightMargin = dp(2);
        bar.addView(backBtn, lpb);

        fwdBtn = makeBarBtn("▶", "#ffffff", "#334155");
        fwdBtn.setTextSize(13f);
        fwdBtn.setContentDescription("Forward");
        fwdBtn.setOnClickListener(v -> { if (web != null && web.canGoForward()) { web.goForward(); updateNavButtons(); } });
        LinearLayout.LayoutParams lpf = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lpf.rightMargin = dp(6);
        bar.addView(fwdBtn, lpf);

        TextView title = new TextView(this);
        title.setText("Portal • " + targetMonTitle);
        title.setTextColor(Color.parseColor("#e2e8f0"));
        title.setTextSize(11f);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lp.rightMargin = dp(4);
        bar.addView(title, lp);

        // ---- GSTR-1 / GSTR-3B Prepare Online + Download dropdown ----
        Button g1 = makeBarBtn("GSTR-1", "#052e1b", "#22c55e");
        g1.setOnClickListener(v -> openPrepare("GSTR-1", false));
        LinearLayout.LayoutParams lp1 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lp1.rightMargin = dp(4);
        bar.addView(g1, lp1);

        Button g3 = makeBarBtn("GSTR-3B", "#052236", "#38bdf8");
        g3.setOnClickListener(v -> openPrepare("GSTR-3B", false));
        LinearLayout.LayoutParams lp3 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lp3.rightMargin = dp(4);
        bar.addView(g3, lp3);

        Button dlBtn = makeBarBtn("⬇ DL ▾", "#ffffff", "#7c3aed");
        dlBtn.setOnClickListener(v -> showDownloadMenu(v));
        LinearLayout.LayoutParams lpd = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lpd.rightMargin = dp(4);
        bar.addView(dlBtn, lpd);

        otpBarBtn = makeBarBtn("🔑 OTP", "#e2e8f0", "#1e293b");
        otpBarBtn.setOnClickListener(v -> GstOtpSettingsDialog.show(
                this,
                entry -> {
                    latestBannerOtp = entry;
                    showOtpReadyBanner(entry);
                    autoFillOtpInPortal(entry.otp, 0);
                },
                this::requestOtpNotifPermIfNeeded));
        LinearLayout.LayoutParams lpo = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lpo.rightMargin = dp(4);
        bar.addView(otpBarBtn, lpo);

        Button stopBot = makeBarBtn("⏹", "#ffffff", "#dc2626");
        stopBot.setTextSize(12f);
        stopBot.setContentDescription("Stop the running GST portal automation");
        stopBot.setOnClickListener(v -> stopPortalAutomation());
        LinearLayout.LayoutParams lps = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lps.rightMargin = dp(4);
        bar.addView(stopBot, lps);

        Button close = makeBarBtn("✕", "#ffffff", "#334155");
        close.setTextSize(13f);
        close.setOnClickListener(v -> finish());
        bar.addView(close, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

        root.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- Turbo Watch / Incoming GST OTP Banner (hidden until EVC clicked or OTP arrives) ----
        otpBannerBox = buildOtpBanner();
        otpBannerBox.setVisibility(View.GONE);
        root.addView(otpBannerBox, new LinearLayout.LayoutParams(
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
        updateNavButtons();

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
        web.addJavascriptInterface(new PortalOtpBridge(), "CloudGSTPortalOtp");

        // Hook live Turbo GST OTP listener while portal is open
        GstOtpEngine.ImapMonitor.get(this).addArrivalListener(portalOtpArrivalListener);
        GstOtpEngine.ImapMonitor.get(this).addStateListener(portalOtpStateListener);
        GstOtpEngine.ImapMonitor.get(this).startIfEnabled();
        refreshOtpBarButton();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                pageLoading = true;
                pageLoadStartedMs = System.currentTimeMillis();
                updateNavButtons();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoading = false;
                updateNavButtons();
                injectBlobHook(view);
                injectOtpDetectorHook(view);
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
                    popup.addJavascriptInterface(new PortalOtpBridge(), "CloudGSTPortalOtp");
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
                            injectOtpDetectorHook(pv);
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

        web.setDownloadListener((url, userAgent, disposition, mime, size) -> {
            pageLoading = false;
            handlePortalDownload(web, url, userAgent, disposition, mime);
        });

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
                + "document.addEventListener('click',function(ev){try{var a=ev.target&&ev.target.closest?ev.target.closest('a[href^=\"blob:\"]'):null;if(!a)return;var h=String(a.href||'');var fn=a.getAttribute('download')||a.download||'';if(blobs[h]){ev.preventDefault();ev.stopPropagation();sendB(blobs[h],fn);}}catch(_){}},true);"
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
        final String shareMime = safeMime;
        shareDownloadedFile(data, savedName, shareMime);
        runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this,
                "✅ Downloads/CloudGST me save hua: " + savedName, Toast.LENGTH_LONG).show());
    }

    private void shareDownloadedFile(byte[] data, String fileName, String mime) {
        try {
            File shareDir = new File(getCacheDir(), "share");
            if (!shareDir.exists() && !shareDir.mkdirs()) throw new Exception("Share cache folder nahi bana");
            File shareFile = new File(shareDir, sanitizeDlName(fileName));
            try (FileOutputStream out = new FileOutputStream(shareFile)) {
                out.write(data);
                out.flush();
            }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", shareFile);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType((mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newUri(getContentResolver(), shareFile.getName(), uri));
            Intent chooser = Intent.createChooser(send, "Downloaded file share karein");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            runOnUiThread(() -> {
                try {
                    startActivity(chooser);
                } catch (Throwable t) {
                    Toast.makeText(PortalLoginActivity.this,
                            "File save ho gayi, share menu nahi khul paya", Toast.LENGTH_LONG).show();
                }
            });
        } catch (Throwable t) {
            runOnUiThread(() -> Toast.makeText(PortalLoginActivity.this,
                    "File save ho gayi, share menu nahi khul paya", Toast.LENGTH_LONG).show());
        }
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

        // Always previous calendar month from today for Download dropdown
        Calendar prevCal = Calendar.getInstance();
        prevCal.add(Calendar.MONTH, -1);
        int pm = prevCal.get(Calendar.MONTH) + 1;
        int py = prevCal.get(Calendar.YEAR);
        String pName = MONTH_NAMES[Math.max(0, Math.min(11, pm - 1))];
        int pFyStart = pm >= 4 ? py : py - 1;
        prevFy = String.format(Locale.US, "%d-%02d", pFyStart, (pFyStart + 1) % 100);
        prevMonFull = pName.toUpperCase(Locale.US);
        prevMonShort = prevMonFull.substring(0, 3);
        prevMonTitle = pName.substring(0, 3);
        prevMonthYear = prevMonTitle + " " + py;
    }

    private void updateNavButtons() {
        boolean canBack = web != null && web.canGoBack();
        boolean canFwd = web != null && web.canGoForward();
        if (backBtn != null) {
            backBtn.setEnabled(canBack);
            backBtn.setAlpha(canBack ? 1f : 0.35f);
        }
        if (fwdBtn != null) {
            fwdBtn.setEnabled(canFwd);
            fwdBtn.setAlpha(canFwd ? 1f : 0.35f);
        }
    }

    private Button makeBarBtn(String text, String fgHex, String bgHex) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(Color.parseColor(fgHex));
        b.setTextSize(10.5f);
        b.setAllCaps(false);
        b.setBackgroundColor(Color.parseColor(bgHex));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setPadding(dp(8), 0, dp(8), 0);
        return b;
    }

    private void showDownloadMenu(View anchor) {
        PopupMenu pm = new PopupMenu(this, anchor);
        pm.getMenu().add(0, 1, 0, "📄 GSTR-1 PDF (" + prevMonthYear + ")");
        pm.getMenu().add(0, 2, 1, "📄 GSTR-3B PDF (" + prevMonthYear + ")");
        pm.getMenu().add(0, 3, 2, "📜 GST Registration Certificate (PDF)");
        pm.setOnMenuItemClickListener(item -> {
            int id = item.getItemId();
            if (id == 1) openPrepare("DL_GSTR1", false);
            else if (id == 2) openPrepare("DL_GSTR3B", false);
            else if (id == 3) openPrepare("DL_CERT", false);
            return true;
        });
        pm.show();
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

    // ================= GSTR-1 / GSTR-3B Prepare & Download shortcuts =================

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
        prepRunning = true;
        prepTarget = (type == null || type.isEmpty()) ? "GSTR-1" : type;
        prepTries = 0;
        prepNoneTicks = 0;
        dlOpenedView = false;
        dlOpenedSummary = false;
        accessDeniedCount = 0;
        String startMsg;
        if ("DL_GSTR1".equals(prepTarget)) {
            startMsg = "⬇️ GSTR-1 PDF (" + prevMonthYear + ") download kar rahe hain…";
        } else if ("DL_GSTR3B".equals(prepTarget)) {
            startMsg = "⬇️ GSTR-3B PDF (" + prevMonthYear + ") download kar rahe hain…";
        } else if ("DL_CERT".equals(prepTarget)) {
            startMsg = "⬇️ GST Registration Certificate (PDF) khol rahe hain…";
        } else {
            startMsg = prepTarget + " Prepare Online (" + periodLabel + ") khol rahe hain…";
        }
        Toast.makeText(this, startMsg, Toast.LENGTH_SHORT).show();
        handler.postDelayed(() -> stepPrepare(seq), 350);
    }

    private void stopPortalAutomation() {
        if (!prepRunning) {
            Toast.makeText(this, "⚠️ Abhi koi bot run nahi chal raha", Toast.LENGTH_SHORT).show();
            return;
        }
        prepRunning = false;
        prepRunSeq++;
        if (web != null && pageLoading) {
            try { web.stopLoading(); } catch (Throwable ignored) { }
        }
        Toast.makeText(this,
                "⏹ Portal bot rok diya — agar download shuru ho chuka hai to woh complete ho sakta hai",
                Toast.LENGTH_LONG).show();
    }

    private void stepPrepare(final int seq) {
        if (web == null || seq != prepRunSeq) return;
        if (pageLoading && (System.currentTimeMillis() - pageLoadStartedMs) < 9000L) {
            handler.postDelayed(() -> stepPrepare(seq), 700);
            return;
        }
        final String type = prepTarget;
        prepTries++;
        final String js;
        if ("DL_GSTR1".equals(type)) {
            js = buildDownloadReturnScript(false, seq);
        } else if ("DL_GSTR3B".equals(type)) {
            js = buildDownloadReturnScript(true, seq);
        } else if ("DL_CERT".equals(type)) {
            js = buildDownloadCertScript(seq);
        } else {
            js = buildPrepareScript(type, seq);
        }
        web.evaluateJavascript(js, value -> {
            if (web == null || seq != prepRunSeq) return;
            String tok = value == null ? "NONE" : value.replace("\"", "").trim();

            if ("LOGIN".equals(tok)) {
                prepRunning = false;
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "Pehle captcha dalein aur Login dabayein", Toast.LENGTH_SHORT).show();
                return;
            }
            if ("DONE".equals(tok) || "CLICKED_PREPARE".equals(tok)) {
                prepRunning = false;
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "✅ " + type + " Prepare Online khul raha hai (" + periodLabel + ")",
                        Toast.LENGTH_LONG).show();
                return;
            }
            if ("ALREADY_FILED".equals(tok)) {
                prepRunning = false;
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "ℹ️ " + periodLabel + " ka " + type + " pehle se Filed hai",
                        Toast.LENGTH_LONG).show();
                return;
            }
            if ("CLICKED_DOWNLOAD".equals(tok)) {
                prepRunning = false;
                prepRunSeq++;
                String lbl = "DL_CERT".equals(type) ? "GST Certificate"
                        : ("DL_GSTR3B".equals(type) ? "GSTR-3B PDF (" + prevMonthYear + ")" : "GSTR-1 PDF (" + prevMonthYear + ")");
                Toast.makeText(PortalLoginActivity.this,
                        "✅ " + lbl + " download start ho gaya!", Toast.LENGTH_LONG).show();
                return;
            }
            if ("NOT_FILED".equals(tok)) {
                prepRunning = false;
                prepRunSeq++;
                String lbl = "DL_GSTR3B".equals(type) ? "GSTR-3B" : "GSTR-1";
                Toast.makeText(PortalLoginActivity.this,
                        "ℹ️ " + prevMonthYear + " ka " + lbl + " abhi Filed nahi hai", Toast.LENGTH_LONG).show();
                return;
            }
            if ("NO_CERT".equals(tok)) {
                prepRunning = false;
                prepRunSeq++;
                Toast.makeText(PortalLoginActivity.this,
                        "ℹ️ Portal par abhi koi Certificate record nahi mila", Toast.LENGTH_LONG).show();
                return;
            }

            if ("ACCESS_DENIED".equals(tok)) {
                prepNoneTicks = 0;
                dlOpenedView = false;
                dlOpenedSummary = false;
                accessDeniedCount++;
                if (accessDeniedCount >= 2) {
                    prepRunning = false;
                    prepRunSeq++;
                    Toast.makeText(PortalLoginActivity.this,
                            "⚠️ GST Portal ne Access Denied diya — Dashboard par 'Return Dashboard' khud tap karein",
                            Toast.LENGTH_LONG).show();
                    return;
                }
                handler.postDelayed(() -> stepPrepare(seq), 2600);
                return;
            }
            if ("OPENED_VIEW".equals(tok)) {
                prepNoneTicks = 0;
                dlOpenedView = true;
                handler.postDelayed(() -> stepPrepare(seq), 1800);
                return;
            }
            if ("OPENED_SUMMARY".equals(tok)) {
                prepNoneTicks = 0;
                dlOpenedView = true;
                dlOpenedSummary = true;
                handler.postDelayed(() -> stepPrepare(seq), 1800);
                return;
            }

            long delay = 1250;
            if ("WAIT_NAV".equals(tok)) {
                prepNoneTicks = 0;
                delay = 1000;
            } else if ("GOTO_DASH".equals(tok) || "GOTO_CERT".equals(tok)) {
                prepNoneTicks = 0;
                delay = 2000;
            } else if ("SETTING".equals(tok)) {
                prepNoneTicks = 0;
                delay = 1000;
            } else if ("SEARCHED".equals(tok) || "WAIT_TILES".equals(tok) || "WAIT_CERT".equals(tok)) {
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

            if (prepTries >= 26) {
                prepRunning = false;
                prepRunSeq++;
                String tip = "DL_CERT".equals(type)
                        ? "⚠️ Certificate auto-download nahi hua — Services → User Services → View/Download Certificates kholein"
                        : "⚠️ Portal ne auto-open nahi kiya — Returns Dashboard par month select karein";
                Toast.makeText(PortalLoginActivity.this, tip, Toast.LENGTH_LONG).show();
                return;
            }
            handler.postDelayed(() -> stepPrepare(seq), delay);
        });
    }

    private String buildPrepareScript(String type, int seq) {
        boolean is3b = type != null && type.toUpperCase(Locale.US).contains("3B");
        String targetKey = "PREP|" + seq + "|" + (is3b ? "GSTR-3B" : "GSTR-1") + "|" + targetFy + "|" + targetMonFull;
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
                + "if(/ACCESS\\s+DENIED/i.test(bodyU)){W.__cgPrepSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'ACCESS_DENIED';}"
                + "if(IS3B){"
                + "if(((href.indexOf('gstr3b')>=0||href.indexOf('return3b')>=0)&&!isDash)||/DO YOU WANT TO FILE NIL RETURN|3\\.1\\s*\\(?[A-Z]?\\)?\\s*DETAILS OF OUTWARD|SAVE GSTR-?3B|SYSTEM GENERATED SUMMARY FOR GSTR-?3B/i.test(bodyU))return 'DONE';"
                + "}else{"
                + "if((href.indexOf('gstr1')>=0&&href.indexOf('gstr1a')<0&&href.indexOf('offline')<0&&!isDash)||(/B2B,\\s*SEZ,\\s*DE|ADD RECORD DETAILS|GENERATE SUMMARY|SAVE GSTR-?1|GSTR-?1\\s*\\/\\s*IFF/i.test(bodyU)&&!/GSTR-?3B/i.test(bodyU)))return 'DONE';"
                + "}"
                + "if(!isDash&&(href.indexOf('/returns/auth/gstr')>=0||href.indexOf('/returns2/')>=0||href.indexOf('/return3b')>=0||href.indexOf('offline')>=0||href.indexOf('cert')>=0||href.indexOf('profile')>=0)){"
                + "W.__cgPrepSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;"
                + "if(String(location.hostname||'').toLowerCase()==='return.gst.gov.in'){var br=Q('.breadcrumb a,ol.breadcrumb a').find(function(a){var ah=String(a.getAttribute('href')||'').trim().toLowerCase();if(!vis(a)||!ah||ah==='#'||ah.indexOf('javascript:')===0)return false;return /^RETURNS?$/i.test(flat(a))||ah.indexOf('/returns/auth/dashboard')>=0;});if(br){br.click();return 'GOTO_DASH';}}"
                + "location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}"
                + "Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});"
                + "var bs=Q('button,a');"
                + "if(href.indexOf('/returns')>=0){"
                + "var sels=Q('select').filter(vis);"
                + "if(sels.length){"
                + "var changed=false,qn=(Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9))+1;"
                + "var qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>=3?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):null;"
                + "sels.forEach(function(sl){var ops=sl.options||[],allTxt=flat(sl).toUpperCase(),isFY=/20\\d{2}/.test(allTxt),isQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));"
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
                + "if(D.readyState!=='complete')return 'WAIT_NAV';"
                + "if(W.__cgRetDashKey===TKEY)return 'WAIT_NAV';"
                + "var rb=Q('button,a').find(function(e){return vis(e)&&/^RETURNS?\\s+DASHBOARD$/i.test(flat(e));});if(rb){W.__cgRetDashKey=TKEY;rb.click();return 'GOTO_DASH';}"
                + "var rl=Q('a').find(function(a){return vis(a)&&String(a.getAttribute('href')||'').indexOf('/returns/auth/dash')>=0;});if(rl){W.__cgRetDashKey=TKEY;rl.click();return 'GOTO_DASH';}"
                + "return 'NONE';}catch(e){return 'NONE';}})()";
    }

    private String buildDownloadReturnScript(boolean is3b, int seq) {
        String targetKey = "DL|" + seq + "|" + (is3b ? "GSTR-3B" : "GSTR-1") + "|" + prevFy + "|" + prevMonFull;
        return "(function(){try{"
                + "var IS3B=" + (is3b ? "true" : "false") + ";"
                + "var OPENED_VIEW=" + (dlOpenedView ? "true" : "false") + ";"
                + "var OPENED_SUMMARY=" + (dlOpenedSummary ? "true" : "false") + ";"
                + "var FY=" + JSONObject.quote(prevFy) + ";"
                + "var MONF=" + JSONObject.quote(prevMonFull) + ";"
                + "var MONS=" + JSONObject.quote(prevMonShort) + ";"
                + "var TKEY=" + JSONObject.quote(targetKey) + ";"
                + "var D=document,W=window;"
                + "var Q=function(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));};"
                + "var vis=function(e){try{return !!(e&&e.offsetParent!==null);}catch(_){return false;}};"
                + "var flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};"
                + "var href=String(location.href||'').toLowerCase();"
                + "if(href.indexOf('gst.gov.in')<0)return 'NONE';"
                + "if(href.indexOf('/login')>=0||D.querySelector('input[type=\"password\"]'))return 'LOGIN';"
                + "var bodyU=flat(D.body).toUpperCase(),isDash=href.indexOf('/dashboard')>=0;"
                + "if(/ACCESS\\s+DENIED/i.test(bodyU)){W.__cgDlSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'ACCESS_DENIED';}"
                + "Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});"
                + "var bs=Q('button,a');"
                + "var isEn=function(el){try{if(el.disabled)return false;if(String(el.getAttribute('disabled')||'').toLowerCase()==='disabled')return false;if(/\\bdisabled\\b/i.test(String(el.className||'')))return false;return true;}catch(_){return true;}};"
                + "var alreadyG1Sum=!IS3B&&!isDash&&bs.some(function(b){return vis(b)&&isEn(b)&&/^DOWNLOAD\\s*\\(\\s*PDF\\s*\\)$/i.test(flat(b));})&&(/GSTR-?1/i.test(bodyU)||/OUTWARD\\s+SUPPLIES/i.test(bodyU))&&(bodyU.indexOf(MONF)>=0||OPENED_VIEW);"
                + "var onTargetView=alreadyG1Sum||(!isDash&&OPENED_VIEW&&(IS3B?(href.indexOf('gstr3b')>=0||href.indexOf('return3b')>=0||/GSTR-?3B/i.test(bodyU)):(href.indexOf('gstr1')>=0||href.indexOf('returns2')>=0||href.indexOf('summary')>=0||/GSTR-?1|OUTWARD\\s+SUPPLIES/i.test(bodyU))));"
                + "if(onTargetView){"
                + "if(!IS3B){"
                + "var g1Pdf=bs.find(function(b){if(!vis(b)||!isEn(b))return false;var bt=flat(b).toUpperCase();if(/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|E-INVOICE/.test(bt))return false;return /^DOWNLOAD\\s*\\(\\s*PDF\\s*\\)$|DOWNLOAD\\s+SUMMARY\\s*\\(\\s*PDF\\s*\\)|DOWNLOAD.*\\(\\s*PDF\\s*\\)/.test(bt);});"
                + "if(g1Pdf){try{g1Pdf.scrollIntoView({block:'center'});}catch(_){}g1Pdf.click();return 'CLICKED_DOWNLOAD';}"
                + "if(!OPENED_SUMMARY&&W.__cgDlSummaryKey!==TKEY){var sb=bs.find(function(b){return vis(b)&&isEn(b)&&/^VIEW\\s+SUMMARY$/i.test(flat(b));})||bs.find(function(b){return vis(b)&&isEn(b)&&/VIEW\\s+SUMMARY/i.test(flat(b))&&!/DOWNLOAD/i.test(flat(b));});if(sb){W.__cgDlSummaryKey=TKEY;try{sb.scrollIntoView({block:'center'});}catch(_){}sb.click();return 'OPENED_SUMMARY';}}"
                + "return OPENED_SUMMARY?'OPENED_SUMMARY':'OPENED_VIEW';"
                + "}else{"
                + "var dl3b=bs.find(function(b){if(!vis(b)||!isEn(b))return false;var bt=flat(b).toUpperCase();if(/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|NIL|CHALLAN/.test(bt))return false;return /DOWNLOAD\\s+FILED\\s+GSTR-?3B|DOWNLOAD.*PDF|DOWNLOAD\\s+SUMMARY|SYSTEM\\s+GENERATED.*PDF/.test(bt);})"
                + "||bs.find(function(b){if(!vis(b)||!isEn(b))return false;var bt=flat(b).toUpperCase();if(/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|CHALLAN/.test(bt))return false;return /^DOWNLOAD(\\s+GSTR-?3B)?$/.test(bt);});"
                + "if(dl3b){try{dl3b.scrollIntoView({block:'center'});}catch(_){}dl3b.click();return 'CLICKED_DOWNLOAD';}"
                + "return 'OPENED_VIEW';}}"
                + "if(!isDash&&(href.indexOf('/returns/auth/gstr')>=0||href.indexOf('/returns2/')>=0||href.indexOf('/return3b')>=0||href.indexOf('offline')>=0||href.indexOf('cert')>=0||href.indexOf('profile')>=0)){"
                + "W.__cgDlSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;"
                + "if(String(location.hostname||'').toLowerCase()==='return.gst.gov.in'){var br=Q('.breadcrumb a,ol.breadcrumb a').find(function(a){var ah=String(a.getAttribute('href')||'').trim().toLowerCase();if(!vis(a)||!ah||ah==='#'||ah.indexOf('javascript:')===0)return false;return /^RETURNS?$/i.test(flat(a))||ah.indexOf('/returns/auth/dashboard')>=0;});if(br){br.click();return 'GOTO_DASH';}}"
                + "location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}"
                + "if(href.indexOf('/returns')>=0){"
                + "var sels=Q('select').filter(vis);"
                + "if(sels.length){"
                + "var changed=false,qn=(Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9))+1;"
                + "var qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>=3?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):null;"
                + "sels.forEach(function(sl){var ops=sl.options||[],allTxt=flat(sl).toUpperCase(),isFY=/20\\d{2}/.test(allTxt),isQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));"
                + "for(var o=0;o<ops.length;o++){var ot=String(ops[o].text||'').toUpperCase().trim();if(!ot||/^SELECT/.test(ot))continue;"
                + "var hit=(isFY&&ot.indexOf(FY)>=0)||(isQ&&qn>0&&(ot.indexOf('QUARTER '+qn)>=0||(qR[qn]&&qR[qn].test(ot))))||(!isFY&&!isQ&&(ot.indexOf(MONF)>=0||(mR&&mR.test(ot))));"
                + "if(hit){if(sl.selectedIndex!==o){sl.selectedIndex=o;sl.dispatchEvent(new Event('change',{bubbles:true}));try{if(W.angular&&W.angular.element)W.angular.element(sl).triggerHandler('change');}catch(_){}changed=true;}break;}}});"
                + "if(changed){W.__cgDlSearchedKey='';return 'SETTING';}"
                + "if(W.__cgDlSearchedKey!==TKEY){var sb2=bs.find(function(b){return vis(b)&&/^SEARCH$/i.test(flat(b));});if(sb2){W.__cgDlSearchedKey=TKEY;sb2.click();return 'SEARCHED';}}"
                + "var mcFn=function(pt){return IS3B?/GSTR-?3B\\b/i.test(pt):(/GSTR-?1(?!A)\\b/i.test(pt)&&!/GSTR-?1A/i.test(pt)&&!/GSTR-?3B/i.test(pt));};"
                + "if(IS3B){for(var i=0;i<bs.length;i++){var b=bs[i];if(!vis(b)||!isEn(b))continue;var bt=flat(b).toUpperCase();if(/OFFLINE|JSON|EXCEL|CSV/.test(bt))continue;if(!/^DOWNLOAD(\\s*\\(PDF\\)|\\s+FILED|\\s+GSTR-?3B)?$/.test(bt))continue;"
                + "for(var p=b.parentNode,h=0;p&&h<6;p=p.parentNode,h++){var pt=flat(p);if(pt.length>1500)break;if(mcFn(pt)){try{b.scrollIntoView({block:'center'});}catch(_){}b.click();return 'CLICKED_DOWNLOAD';}}}}"
                + "for(var j=0;j<bs.length;j++){var vb=bs[j];if(!vis(vb)||!isEn(vb)||!/^VIEW$/i.test(flat(vb)))continue;"
                + "for(var vp=vb.parentNode,vh=0;vp&&vh<6;vp=vp.parentNode,vh++){var vpt=flat(vp);if(vpt.length>1500)break;if(mcFn(vpt)){W.__cgDlOpenedViewKey=TKEY;W.__cgDlSummaryKey='';try{vb.scrollIntoView({block:'center'});}catch(_){}vb.click();return 'OPENED_VIEW';}}}"
                + "for(var k=0;k<bs.length;k++){var pb=bs[k];if(!vis(pb)||!/PREPARE\\s+ONLINE/i.test(flat(pb)))continue;"
                + "for(var pp=pb.parentNode,ph=0;pp&&ph<6;pp=pp.parentNode,ph++){var ppt=flat(pp);if(ppt.length>1500)break;if(mcFn(ppt))return 'NOT_FILED';}}"
                + "return 'WAIT_TILES';}}"
                + "if(D.readyState!=='complete')return 'WAIT_NAV';"
                + "if(W.__cgRetDashKey===TKEY)return 'WAIT_NAV';"
                + "var rb=Q('button,a').find(function(e){return vis(e)&&/^RETURNS?\\s+DASHBOARD$/i.test(flat(e));});if(rb){W.__cgRetDashKey=TKEY;rb.click();return 'GOTO_DASH';}"
                + "var rl=Q('a').find(function(a){return vis(a)&&String(a.getAttribute('href')||'').indexOf('/returns/auth/dash')>=0;});if(rl){W.__cgRetDashKey=TKEY;rl.click();return 'GOTO_DASH';}"
                + "return 'NONE';}catch(e){return 'NONE';}})()";
    }

    private String buildDownloadCertScript(int seq) {
        String targetKey = "CERT|" + seq;
        return "(function(){try{"
                + "var TKEY=" + JSONObject.quote(targetKey) + ";"
                + "var D=document,W=window;"
                + "var Q=function(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));};"
                + "var vis=function(e){try{return !!(e&&e.offsetParent!==null);}catch(_){return false;}};"
                + "var flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};"
                + "var href=String(location.href||'').toLowerCase();"
                + "if(href.indexOf('gst.gov.in')<0)return 'NONE';"
                + "if(href.indexOf('/login')>=0||D.querySelector('input[type=\"password\"]'))return 'LOGIN';"
                + "var bodyU=flat(D.body).toUpperCase();"
                + "if(/ACCESS\\s+DENIED/i.test(bodyU)){if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'ACCESS_DENIED';}"
                + "Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});"
                + "var onCert=(href.indexOf('cert')>=0&&href.indexOf('dsc')<0)||(/VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?/i.test(bodyU)&&/FORM\\s+DESCRIPTION|DATE\\s+OF\\s+ISSUE|REG-?06|REGISTRATION\\s+CERTIFICATE|NO\\s+RECORDS/i.test(bodyU));"
                + "if(onCert){"
                + "var rows=Q('table tr').filter(function(tr){return tr.querySelectorAll('td').length>0;});"
                + "var findDl=function(tr){var cs=Q('a,button,i.fa-download,span.fa-download,.glyphicon-download,.glyphicon-download-alt,[title*=\"Download\" i],[ng-click*=\"down\" i],[ng-click*=\"cert\" i]',tr);for(var i=0;i<cs.length;i++){var el=cs[i];if(!vis(el))continue;return el.closest?(el.closest('a,button')||el):el;}return null;};"
                + "for(var r=0;r<rows.length;r++){if(/REG-?06|REGISTRATION\\s+CERTIFICATE/.test(flat(rows[r]).toUpperCase())){var btn=findDl(rows[r]);if(btn){try{btn.scrollIntoView({block:'center'});}catch(_){}btn.click();return 'CLICKED_DOWNLOAD';}}}"
                + "for(var r2=0;r2<rows.length;r2++){var btn2=findDl(rows[r2]);if(btn2){try{btn2.scrollIntoView({block:'center'});}catch(_){}btn2.click();return 'CLICKED_DOWNLOAD';}}"
                + "if(/NO\\s+RECORDS?\\s+FOUND|NO\\s+CERTIFICATES?\\s+AVAILABLE/i.test(bodyU))return 'NO_CERT';"
                + "return 'WAIT_CERT';}"
                + "if(String(location.hostname||'').toLowerCase()!=='services.gst.gov.in'){if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}"
                + "if(D.readyState!=='complete')return 'WAIT_NAV';"
                + "if(W.__cgCertNavKey===TKEY)return 'WAIT_NAV';"
                + "var links=Q('a');"
                + "var vcl=links.find(function(a){return vis(a)&&/^VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?$/i.test(flat(a));});"
                + "if(vcl){W.__cgCertNavKey=TKEY;vcl.click();return 'GOTO_CERT';}"
                + "if(W.__cgCertUserKey!==TKEY){var us=Q('a,button,span,li').find(function(e){return vis(e)&&/^USER\\s+SERVICES$/i.test(flat(e));});if(us){W.__cgCertUserKey=TKEY;try{us.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));}catch(_){}try{us.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));}catch(_){}us.click();try{var uli=us.closest('li');if(uli&&!uli.classList.contains('open'))uli.classList.add('open');}catch(_){}return 'GOTO_CERT';}}"
                + "if(W.__cgCertSvcKey!==TKEY){var svc=Q('a,button,span,li').find(function(e){return vis(e)&&/^SERVICES$/i.test(flat(e));});if(svc){W.__cgCertSvcKey=TKEY;try{svc.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));}catch(_){}try{svc.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));}catch(_){}svc.click();try{var sli=svc.closest('li');if(sli&&!sli.classList.contains('open'))sli.classList.add('open');}catch(_){}return 'GOTO_CERT';}}"
                + "if(W.__cgCertMenuKey!==TKEY){var mb=Q('button.navbar-toggle,.navbar-toggler').find(function(e){return vis(e);});if(mb){W.__cgCertMenuKey=TKEY;mb.click();return 'GOTO_CERT';}}"
                + "var scl=links.find(function(a){var rh=String(a.href||'').toLowerCase();return rh.indexOf('https://services.gst.gov.in/services/auth/')===0&&(/^VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?$/i.test(flat(a))||(rh.indexOf('cert')>=0&&rh.indexOf('dsc')<0));});"
                + "if(scl){W.__cgCertNavKey=TKEY;scl.click();return 'GOTO_CERT';}"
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
    protected void onResume() {
        super.onResume();
        GstOtpEngine.setAppForeground(true);
        refreshOtpBarButton();
    }

    @Override
    protected void onPause() {
        super.onPause();
        GstOtpEngine.setAppForeground(false);
    }

    @Override
    protected void onDestroy() {
        try {
            GstOtpEngine.ImapMonitor.get(this).removeArrivalListener(portalOtpArrivalListener);
            GstOtpEngine.ImapMonitor.get(this).removeStateListener(portalOtpStateListener);
        } catch (Throwable ignored) { }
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

    // ================= Built-in Turbo GST OTP Auto-Fill (Parity with iPad v6.3.30) =================

    private final class PortalOtpBridge {
        @JavascriptInterface
        public void onEvcClicked() {
            handler.post(() -> {
                GstOtpEngine.OtpStore store = GstOtpEngine.OtpStore.get(PortalLoginActivity.this);
                if (!store.isServiceEnabled() || !store.hasCredentials()) return;
                GstOtpEngine.ImapMonitor.get(PortalLoginActivity.this).triggerTurboBurst(25);
                showTurboWatchingBanner();
            });
        }
    }

    private LinearLayout buildOtpBanner() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(10), dp(6), dp(8), dp(6));
        box.setBackgroundColor(Color.parseColor("#065f46"));

        otpBannerText = new TextView(this);
        otpBannerText.setTextColor(Color.WHITE);
        otpBannerText.setTextSize(12f);
        otpBannerText.setTypeface(null, Typeface.BOLD);
        otpBannerText.setSingleLine(true);
        otpBannerText.setEllipsize(TextUtils.TruncateAt.END);
        box.addView(otpBannerText, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        otpFillBtn = makeBarBtn("Fill", "#052e1b", "#22c55e");
        otpFillBtn.setOnClickListener(v -> {
            GstOtpEngine.OtpEntry e = latestBannerOtp != null
                    ? latestBannerOtp : GstOtpEngine.OtpStore.get(this).getLatestFreshOtp();
            if (e != null) autoFillOtpInPortal(e.otp, 0);
        });
        LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28));
        flp.leftMargin = dp(6);
        box.addView(otpFillBtn, flp);

        otpCopyBtn = makeBarBtn("Copy", "#ffffff", "#0f766e");
        otpCopyBtn.setOnClickListener(v -> {
            GstOtpEngine.OtpEntry e = latestBannerOtp != null
                    ? latestBannerOtp : GstOtpEngine.OtpStore.get(this).getLatestFreshOtp();
            if (e != null) {
                GstOtpEngine.OtpNotifier.copyToClipboard(this, e.otp);
                Toast.makeText(this, "Copied: " + e.otp, Toast.LENGTH_SHORT).show();
            }
        });
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28));
        clp.leftMargin = dp(4);
        box.addView(otpCopyBtn, clp);

        Button dismissBtn = makeBarBtn("✕", "#ffffff", "#064e3b");
        dismissBtn.setOnClickListener(v -> hideOtpBanner());
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28));
        dlp.leftMargin = dp(4);
        box.addView(dismissBtn, dlp);

        return box;
    }

    private void showTurboWatchingBanner() {
        if (otpBannerBox == null) return;
        cancelHideTurboWatch();
        otpBannerBox.setBackgroundColor(Color.parseColor("#1e3a8a"));
        otpBannerText.setText("⚡ Watching Gmail (Turbo)... waiting for GST OTP");
        otpFillBtn.setVisibility(View.GONE);
        otpCopyBtn.setVisibility(View.GONE);
        otpBannerBox.setVisibility(View.VISIBLE);
        hideTurboWatchRunnable = () -> {
            if (otpBannerBox != null && otpFillBtn.getVisibility() == View.GONE) {
                otpBannerBox.setVisibility(View.GONE);
            }
        };
        handler.postDelayed(hideTurboWatchRunnable, 26_000L);
    }

    private void showOtpReadyBanner(GstOtpEngine.OtpEntry entry) {
        if (otpBannerBox == null || entry == null) return;
        cancelHideTurboWatch();
        otpBannerBox.setBackgroundColor(Color.parseColor("#065f46"));
        otpBannerText.setText("🔑 " + entry.otp + "  ·  " + entry.clientName);
        otpFillBtn.setVisibility(View.VISIBLE);
        otpCopyBtn.setVisibility(View.VISIBLE);
        otpBannerBox.setVisibility(View.VISIBLE);
    }

    private void hideOtpBanner() {
        cancelHideTurboWatch();
        if (otpBannerBox != null) otpBannerBox.setVisibility(View.GONE);
    }

    private void cancelHideTurboWatch() {
        if (hideTurboWatchRunnable != null) {
            handler.removeCallbacks(hideTurboWatchRunnable);
            hideTurboWatchRunnable = null;
        }
    }

    private void refreshOtpBarButton() {
        if (otpBarBtn == null) return;
        GstOtpEngine.OtpStore store = GstOtpEngine.OtpStore.get(this);
        String st = store.getStatus();
        boolean active = GstOtpEngine.ImapMonitor.get(this).isRunning() || store.isServiceEnabled();
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(6));
        if (st.startsWith("Listening")) {
            otpBarBtn.setText("🟢 OTP");
            otpBarBtn.setTextColor(Color.parseColor("#052e1b"));
            bg.setColor(Color.parseColor("#22c55e"));
        } else if (active) {
            otpBarBtn.setText("🟡 OTP");
            otpBarBtn.setTextColor(Color.parseColor("#451a03"));
            bg.setColor(Color.parseColor("#fbbf24"));
        } else {
            otpBarBtn.setText("🔑 OTP");
            otpBarBtn.setTextColor(Color.parseColor("#e2e8f0"));
            bg.setColor(Color.parseColor("#1e293b"));
        }
        otpBarBtn.setBackground(bg);
    }

    private void onPortalOtpArrived(GstOtpEngine.OtpEntry entry) {
        if (isFinishing() || entry == null) return;
        latestBannerOtp = entry;
        showOtpReadyBanner(entry);
        if (GstOtpEngine.OtpStore.get(this).isAutoFillEnabled()) {
            autoFillOtpInPortal(entry.otp, 0);
        }
    }

    private void injectOtpDetectorHook(WebView target) {
        if (target == null) return;
        String js = "(function(){"
                + "if(window.__cgOtpClickHooked) return;"
                + "window.__cgOtpClickHooked = true;"
                + "document.addEventListener('click', function(ev){"
                + "  try{"
                + "    var el = ev.target;"
                + "    for(var i=0; i<4 && el; i++){"
                + "      var txt = ((el.innerText||el.textContent||el.value||'')+'').toUpperCase();"
                + "      if(/FILE\\s+WITH\\s+EVC|GENERATE\\s+OTP|RESEND\\s+OTP|SEND\\s+OTP|VERIFY\\s+WITH\\s+EVC|PROCEED\\s+WITH\\s+EVC/.test(txt)){"
                + "        if(window.CloudGSTPortalOtp && window.CloudGSTPortalOtp.onEvcClicked){ window.CloudGSTPortalOtp.onEvcClicked(); }"
                + "        break;"
                + "      }"
                + "      el = el.parentElement;"
                + "    }"
                + "  }catch(e){}"
                + "}, true);"
                + "})();";
        try { target.evaluateJavascript(js, null); } catch (Throwable ignored) { }
    }

    private void autoFillOtpInPortal(String otp, int attempt) {
        if (web == null || isFinishing() || otp == null || otp.isEmpty()) return;
        String escaped = JSONObject.quote(otp);
        String js = "(function(code){"
                + "function vis(el){"
                + "  if(!el||el.disabled||el.readOnly) return false;"
                + "  var st=getComputedStyle(el);"
                + "  if(st.display==='none'||st.visibility==='hidden'||parseFloat(st.opacity)===0) return false;"
                + "  var r=el.getBoundingClientRect();"
                + "  return r.width>10 && r.height>10;"
                + "}"
                + "function fill(el,val){"
                + "  try{"
                + "    el.focus();"
                + "    var proto=window.HTMLInputElement&&window.HTMLInputElement.prototype;"
                + "    var desc=proto&&Object.getOwnPropertyDescriptor(proto,'value');"
                + "    if(desc&&desc.set){desc.set.call(el,val);}else{el.value=val;}"
                + "    el.dispatchEvent(new Event('input',{bubbles:true}));"
                + "    el.dispatchEvent(new Event('change',{bubbles:true}));"
                + "    el.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true}));"
                + "    return true;"
                + "  }catch(e){return false;}"
                + "}"
                + "function meta(el){"
                + "  var lbl='';"
                + "  if(el.id){var l=document.querySelector('label[for=\"'+el.id+'\"]');if(l)lbl=l.textContent||'';}"
                + "  if(!lbl&&el.closest){var p=el.closest('.form-group,.modal-body,div');if(p)lbl=(p.textContent||'').slice(0,120);}"
                + "  return ((el.id||'')+' '+(el.name||'')+' '+(el.placeholder||'')+' '+(el.getAttribute('aria-label')||'')+' '+(el.getAttribute('ng-model')||'')+' '+lbl).toLowerCase();"
                + "}"
                + "var inputs=Array.prototype.slice.call(document.querySelectorAll('input'));"
                + "var cands=inputs.filter(function(el){"
                + "  var t=(el.type||'text').toLowerCase();"
                + "  if(t!=='text'&&t!=='tel'&&t!=='number'&&t!=='password') return false;"
                + "  if(!vis(el)) return false;"
                + "  var m=meta(el);"
                + "  var isOtpField=/otp|evc|verification\\s*code/.test(m);"
                + "  if(!isOtpField) return false;"
                + "  var isForbidden=/captcha|username|user\\s*name|gstin|\\bpan\\b|aadhaar|password/.test(m) && !/one\\s*time\\s*password|otp|evc/.test(m);"
                + "  if(isForbidden) return false;"
                + "  return true;"
                + "});"
                + "if(cands.length){"
                + "  cands.sort(function(a,b){"
                + "    var ma=meta(a), mb=meta(b);"
                + "    var sa=(/evc/.test(ma)?3:0)+(/email/.test(ma)?2:0)+(/otp/.test(ma)?2:0)+(a.maxLength===6?2:0);"
                + "    var sb=(/evc/.test(mb)?3:0)+(/email/.test(mb)?2:0)+(/otp/.test(mb)?2:0)+(b.maxLength===6?2:0);"
                + "    return sb-sa;"
                + "  });"
                + "  if(fill(cands[0],code)) return 'FILLED';"
                + "}"
                + "return 'NO_BOX';"
                + "})(" + escaped + ");";

        web.evaluateJavascript(js, res -> {
            if (res != null && res.contains("FILLED")) {
                Toast.makeText(this, "✅ OTP Auto-Filled: " + otp, Toast.LENGTH_SHORT).show();
                handler.postDelayed(this::hideOtpBanner, 3500L);
            } else if (attempt < 12) {
                handler.postDelayed(() -> autoFillOtpInPortal(otp, attempt + 1), 400L);
            }
        });
    }

    private void requestOtpNotifPermIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_PORTAL_NOTIF);
            }
        }
    }
}
