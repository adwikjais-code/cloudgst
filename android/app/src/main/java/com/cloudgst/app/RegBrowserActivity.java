package com.cloudgst.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.provider.MediaStore;
import androidx.core.content.FileProvider;
import android.content.pm.ResolveInfo;
import android.os.Parcelable;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.List;
import java.util.Locale;

/**
 * GST naya registration (reg.gst.gov.in) ka lightweight in-app browser.
 * Koi login nahi chahiye — portal ka public registration form seedha isi window me khulta hai.
 * Android hardware Back button history se goBack() karta hai (history khatam to window band).
 */
public class RegBrowserActivity extends Activity {

    private static final String REG_URL = "https://reg.gst.gov.in/registration/";
    private static final int FILE_CHOOSER_REQ = 4210;
    private static final int REG_CAMERA_REQ = 4211;

    /** Share inbox (WhatsApp photos) se aaye files ka JSON [{name,mime,b64}] — page load par inject hote hain */
    static volatile String pendingImportFiles = null;
    /** Workbench (pageNewRegMain) se Part A/B autofill payload — page load par inject hota hai */
    static volatile String pendingRegData = null;
    /** Live reg window — openRegWithData seedha isme inject karta hai */
    static volatile WeakReference<RegBrowserActivity> activeInstance = null;

    private WebView web;
    private AlertDialog closePrompt;
    private ValueCallback<Uri[]> fileChooserCallback = null;
    private Uri cameraOutputUri = null;
    private File cameraOutputFile = null;
    private String cameraScanKind = "pan";
    // aadhaar_dual: FRONT shot ke turant baad BACK camera khud khulta hai (JS round-trip ka wait nahi)
    private int dualCameraStage = 0;          // 0 = normal, 1 = front intezaar, 2 = back intezaar
    private byte[] dualFrontBytes = null;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBackPressed);
        }
        activeInstance = new WeakReference<>(this);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#12265C"));

        // ---- top bar ----
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(8), dp(8), dp(6), dp(8));
        bar.setBackgroundColor(Color.parseColor("#12265C"));

        TextView title = new TextView(this);
        title.setText("📝 New GST Registration");
        title.setTextColor(Color.parseColor("#ffffff"));
        title.setTextSize(13f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tlp.rightMargin = dp(4);
        bar.addView(title, tlp);

        Button close = makeBarBtn("✕", "#ffffff", "#334155");
        close.setTextSize(13f);
        close.setContentDescription("Close");
        close.setOnClickListener(v -> confirmClose());
        bar.addView(close, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));

        root.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- webview ----
        web = new WebView(this);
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
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, true);

    // New Reg PAN/Aadhaar scanner bridge — data sirf device pe (SharedPreferences), scan/OCR on-device (ML Kit)
    web.addJavascriptInterface(new RegScanBridge(), "CloudGSTNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                try {
                    String js = loadRegAutofillJS();
                    if (js != null) view.evaluateJavascript(js, null);
                    String jsqr = loadAssetUtf8("app/vendor/jsQR.js");
                    if (jsqr != null) view.evaluateJavascript(jsqr, null);
                    String scan = loadAssetUtf8("app/js/reg-scan.js");
                    if (scan != null) view.evaluateJavascript(scan, null);
                    flushRegImports(view);
                    flushRegData(view);
                } catch (Throwable ignored) { }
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
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                // window.open(...) -> transient webview ka URL main webview me hi kholo
                try {
                    WebView transientView = new WebView(RegBrowserActivity.this);
                    transientView.setWebViewClient(new WebViewClient() {
                        @Override
                        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                            try { if (web != null && req.getUrl() != null) web.loadUrl(req.getUrl().toString()); } catch (Throwable ignored) { }
                            return true;
                        }
                    });
                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(transientView);
                    resultMsg.sendToTarget();
                    return true;
                } catch (Throwable t) {
                    return false;
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileChooserCallback != null) {
                    try { fileChooserCallback.onReceiveValue(null); } catch (Exception ignored) { }
                    fileChooserCallback = null;
                }
                fileChooserCallback = callback;
                try {
                    Intent gallery = params != null ? params.createIntent() : null;
                    if (gallery == null) {
                        gallery = new Intent(Intent.ACTION_GET_CONTENT);
                        gallery.setType("image/*");
                        gallery.addCategory(Intent.CATEGORY_OPENABLE);
                    } else {
                        try { gallery.addCategory(Intent.CATEGORY_OPENABLE); } catch (Throwable ignored) { }
                    }
                    if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        gallery.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        if (params.getAcceptTypes().length > 1) {
                            gallery.setType("*/*");
                            gallery.putExtra(Intent.EXTRA_MIME_TYPES, params.getAcceptTypes());
                        }
                    }
                    // Camera option bhi chooser me dikhao ("Take photo")
                    try {
                        cameraOutputFile = newCameraOutputFile("chooser-");
                        cameraOutputUri = FileProvider.getUriForFile(RegBrowserActivity.this,
                                getPackageName() + ".fileprovider", cameraOutputFile);
                        Intent cameraIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                        cameraIntent.putExtra(MediaStore.EXTRA_OUTPUT, cameraOutputUri);
                        cameraIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        List<ResolveInfo> ris = getPackageManager()
                                .queryIntentActivities(cameraIntent, PackageManager.MATCH_DEFAULT_ONLY);
                        for (ResolveInfo ri : ris) {
                            grantUriPermission(ri.activityInfo.packageName, cameraOutputUri,
                                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        }
                        Intent chooser = Intent.createChooser(gallery, "Photo kahan se?");
                        chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Parcelable[]{ cameraIntent });
                        startActivityForResult(chooser, FILE_CHOOSER_REQ);
                        return true;
                    } catch (Throwable camFail) {
                        startActivityForResult(gallery, FILE_CHOOSER_REQ);
                        return true;
                    }
                } catch (Exception e) {
                    try {
                        Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                        fallback.setType("image/*");
                        if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                            fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                            if (params.getAcceptTypes().length > 1) {
                                fallback.setType("*/*");
                                fallback.putExtra(Intent.EXTRA_MIME_TYPES, params.getAcceptTypes());
                            }
                        }
                        fallback.addCategory(Intent.CATEGORY_OPENABLE);
                        startActivityForResult(fallback, FILE_CHOOSER_REQ);
                        return true;
                    } catch (Exception ignored) {
                        fileChooserCallback = null;
                        return false;
                    }
                }
            }
        });

        web.loadUrl(REG_URL);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REG_CAMERA_REQ) {
            String k = cameraScanKind == null ? "pan" : cameraScanKind;
            cameraScanKind = "pan";
            // Auto-capture permission/init fail -> legacy ACTION_IMAGE_CAPTURE path
            if (resultCode == RESULT_FIRST_USER && data != null && data.getBooleanExtra(AutoCaptureActivity.EXTRA_CAMERA_FALLBACK, false)) {
                launchLegacyCameraIntent(k);
                return;
            }
            if (resultCode == RESULT_OK && cameraOutputFile != null && cameraOutputFile.exists()
                    && cameraOutputFile.length() > 0) {
                byte[] bytes = readFileBytes(cameraOutputFile);
                cameraOutputFile = null;
                cameraOutputUri = null;
                if ("aadhaar_dual".equals(k)) {
                    if (bytes != null && (dualCameraStage <= 1 || dualFrontBytes == null)) {
                        // FRONT capture hua — BACK ka camera turant dobara khulega (back-to-back)
                        dualFrontBytes = bytes;
                        dualCameraStage = 2;
                        runOnUiThread(() -> launchCameraIntent("aadhaar_dual"));
                        return;
                    }
                    byte[] front = dualFrontBytes;
                    dualFrontBytes = null;
                    dualCameraStage = 0;
                    if (front != null) processScanBytes("aadhaar", front, "front");
                    if (bytes != null) processScanBytes("aadhaar", bytes, "back");
                    else if (front == null && web != null) {
                        web.evaluateJavascript("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()", null);
                    }
                    return;
                }
                if (bytes != null && bytes.length > 0) {
                    processScanBytes(k, bytes, null);
                } else if (web != null) {
                    web.evaluateJavascript("window.__cgRegScanProcessed && window.__cgRegScanProcessed("
                            + JSONObject.quote(k) + ",'{\"text\":\"ERROR\"}')", null);
                }
            } else {
                // Cancel — agar dual ke BACK pe tha to FRONT process karke cancel bhi batao (front-only merge)
                if ("aadhaar_dual".equals(k)) {
                    if (dualCameraStage == 2 && dualFrontBytes != null) {
                        byte[] front = dualFrontBytes;
                        dualFrontBytes = null;
                        dualCameraStage = 0;
                        processScanBytes("aadhaar", front, "front");
                        if (web != null) {
                            web.evaluateJavascript("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()", null);
                        }
                    } else {
                        dualFrontBytes = null;
                        dualCameraStage = 0;
                        if (web != null) {
                            web.evaluateJavascript("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()", null);
                        }
                    }
                    cameraOutputFile = null;
                    cameraOutputUri = null;
                    return;
                }
                if (web != null) {
                    web.evaluateJavascript("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()", null);
                }
            }
            cameraOutputFile = null;
            cameraOutputUri = null;
            return;
        }
        if (requestCode == FILE_CHOOSER_REQ) {
            ValueCallback<Uri[]> cb = fileChooserCallback;
            fileChooserCallback = null;
            if (cb != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK) {
                    if (data != null && data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int n = data.getClipData().getItemCount();
                        results = new Uri[n];
                        for (int i = 0; i < n; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data != null && data.getData() != null) {
                        results = new Uri[] { data.getData() };
                    } else if (cameraOutputUri != null) {
                        // Camera (EXTRA_OUTPUT) se photo — content:// URI hamara hi FileProvider ka hai
                        results = new Uri[] { cameraOutputUri };
                    }
                }
                cameraOutputFile = null;
                cameraOutputUri = null;
                try { cb.onReceiveValue(results); } catch (Exception ignored) { }
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private void confirmClose() {
        if (isFinishing() || isDestroyed() || (closePrompt != null && closePrompt.isShowing())) return;
        closePrompt = new AlertDialog.Builder(this)
                .setTitle("GST रजिस्ट्रेशन बंद करें?")
                .setMessage("बिना सेव की गई जानकारी हट सकती है।")
                .setNegativeButton("No · नहीं", null)
                .setPositiveButton("Yes · हाँ", (dialog, which) -> finish())
                .show();
        closePrompt.getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_ESCAPE) {
            confirmClose();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            confirmClose();
        }
    }

    @Override
    protected void onDestroy() {
        if (closePrompt != null) closePrompt.dismiss();
        try {
            if (activeInstance != null && activeInstance.get() == this) activeInstance = null;
        } catch (Throwable ignored) { }
        super.onDestroy();
    }

    /** Workbench se aaya Part A/B autofill data — portal page ke fill engine ko do */
    void applyRegData(final String json) {
        try {
            final WebView v = web;
            if (v == null) return;
            runOnUiThread(() -> {
                try {
                    v.evaluateJavascript("window.__cgRegApplyRegDataRaw&&window.__cgRegApplyRegDataRaw("
                            + jsQuote(json == null ? "{}" : json) + ");", null);
                } catch (Throwable ignored) { }
            });
        } catch (Throwable ignored) { }
    }

    private void flushRegData(WebView view) {
        try {
            String json = pendingRegData;
            pendingRegData = null;
            if (json == null || json.isEmpty() || view == null) return;
            view.evaluateJavascript("window.__cgRegApplyRegDataRaw&&window.__cgRegApplyRegDataRaw("
                    + jsQuote(json) + ");", null);
        } catch (Throwable ignored) { }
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

    /** app bundle ke web assets (app/js/reg-autofill.js) se shared autofill script padhta hai. */
    private String loadRegAutofillJS() {
        return loadAssetUtf8("app/js/reg-autofill.js");
    }

    /**
     * Share-inbox se aaye photos panel ke "Shared Photos" box me inject karta hai —
     * bade base64 payloads 200k chunks me (Binder size limit se safe).
     */
    private void flushRegImports(WebView view) {
        try {
            if (view == null || view.getUrl() == null || !view.getUrl().startsWith("https://reg.gst.gov.in/")) return;
            String json = pendingImportFiles;
            pendingImportFiles = null;
            if (json == null || json.isEmpty() || "[]".equals(json) || view == null) return;
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String name = o.optString("name", "document");
                String mime = o.optString("mime", "");
                String b64 = o.optString("b64", "");
                if (b64.isEmpty()) continue;
                view.evaluateJavascript("window.__cgRegShareTmp='';", null);
                for (int off = 0; off < b64.length(); off += 200000) {
                    String part = b64.substring(off, Math.min(b64.length(), off + 200000));
                    view.evaluateJavascript("window.__cgRegShareTmp+=" + jsQuote(part) + ";", null);
                }
                view.evaluateJavascript("window.__cgRegShareImport&&window.__cgRegShareImport("
                        + jsQuote(name) + "," + jsQuote(mime)
                        + ",window.__cgRegShareTmp||'');window.__cgRegShareTmp='';", null);
            }
        } catch (Throwable ignored) { }
    }

    private static String jsQuote(String s) {
        if (s == null) return "\"\"";
        StringBuilder sb = new StringBuilder(s.length() + 8);
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' || c == '"') sb.append('\\');
            if (c == '\n') { sb.append("\\n"); continue; }
            if (c == '\r') { sb.append("\\r"); continue; }
            sb.append(c);
        }
        sb.append('"');
        return sb.toString();
    }

    private String loadAssetUtf8(String assetPath) {
        try (java.io.InputStream is = getAssets().open(assetPath)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = is.read(chunk)) != -1) {
                out.write(chunk, 0, n);
            }
            String js = new String(out.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
            return js.isEmpty() ? null : js;
        } catch (Throwable t) {
            return null;
        }
    }

    /** New Registration PAN/Aadhaar scanner — window.CloudGSTNative.*; data sirf device pe rehta hai. */
    public final class RegScanBridge {
        private static final String PREF = "cg_reg_scan_store";
        private static final String KEY_DATA = "reg_scan_json";

        @JavascriptInterface
        public void toast(final String msg) {
            try {
                runOnUiThread(() -> Toast.makeText(RegBrowserActivity.this,
                        String.valueOf(msg), Toast.LENGTH_SHORT).show());
            } catch (Throwable ignored) { }
        }

        @JavascriptInterface
        public void regBasketSave(final String json) {
            runOnUiThread(() -> {
                MainActivity host = MainActivity.basketHost == null ? null : MainActivity.basketHost.get();
                if (host != null && web != null && web.getUrl() != null && web.getUrl().startsWith("https://reg.gst.gov.in/")) {
                    host.receiveBasket(json);
                }
            });
        }

        @JavascriptInterface
        public void regScanSave(final String json) {
            try {
                getSharedPreferences(PREF, MODE_PRIVATE).edit()
                        .putString(KEY_DATA, json == null ? "" : json)
                        .apply();
            } catch (Throwable ignored) { }
        }

        @JavascriptInterface
        public void regScanLoad() {
            final String v;
            try {
                v = getSharedPreferences(PREF, MODE_PRIVATE).getString(KEY_DATA, "");
            } catch (Throwable t) {
                return;
            }
            final String safe = v == null ? "" : v;
            runOnUiThread(() -> {
                if (web != null) {
                    web.evaluateJavascript(
                            "window.__cgRegScanLoaded && window.__cgRegScanLoaded(" + JSONObject.quote(safe) + ")",
                            null);
                }
            });
        }

        @JavascriptInterface
        public void regScanClear() {
            try {
                getSharedPreferences(PREF, MODE_PRIVATE).edit().remove(KEY_DATA).apply();
            } catch (Throwable ignored) { }
        }

        @JavascriptInterface
        public void regScanProcess(final String kind, final String base64Jpeg) {
            final String k = String.valueOf(kind == null ? "" : kind);
            try {
                byte[] bytes = Base64.decode(base64Jpeg == null ? "" : base64Jpeg, Base64.DEFAULT);
                RegBrowserActivity.this.processScanBytes(k, bytes, null);
            } catch (Throwable t) {
                deliverProcess(k, null, "ERROR", null);
            }
        }

        @JavascriptInterface
        public void regScanCamera(final String kind) {
            final String k = String.valueOf(kind == null ? "pan" : kind);
            try {
                if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                    deliverCameraFallback("aadhaar_dual".equals(k) ? "aadhaar" : k);
                    if ("aadhaar_dual".equals(k)) {
                        dualFrontBytes = null;
                        dualCameraStage = 0;
                    }
                    return;
                }
                cameraScanKind = k;
                launchCameraIntent(k);
            } catch (Throwable t) {
                deliverCameraFallback("aadhaar_dual".equals(k) ? "aadhaar" : k);
                if ("aadhaar_dual".equals(k)) {
                    dualFrontBytes = null;
                    dualCameraStage = 0;
                }
            }
        }


    }

    /** ATM-jaisa auto-capture camera kholo — card frame me aate hi photo khud hoti hai, camera khud band. */
    private void launchCameraIntent(final String k) {
        try {
            cameraScanKind = k;
            cameraOutputFile = newCameraOutputFile("camera-");
            cameraOutputUri = null;
            Intent auto = new Intent(RegBrowserActivity.this, AutoCaptureActivity.class);
            auto.putExtra(AutoCaptureActivity.EXTRA_KIND, k);
            auto.putExtra(AutoCaptureActivity.EXTRA_OUTPUT_PATH, cameraOutputFile.getAbsolutePath());
            runOnUiThread(() -> startActivityForResult(auto, REG_CAMERA_REQ));
        } catch (Throwable t) {
            deliverCameraFallback("aadhaar_dual".equals(k) ? "aadhaar" : k);
            if ("aadhaar_dual".equals(k)) {
                dualFrontBytes = null;
                dualCameraStage = 0;
            }
        }
    }

    /** Legacy system camera (ACTION_IMAGE_CAPTURE) — auto-capture fail ho to fallback. */
    private void launchLegacyCameraIntent(final String k) {
        try {
            cameraScanKind = k;
            cameraOutputFile = newCameraOutputFile("camera-");
            cameraOutputUri = FileProvider.getUriForFile(RegBrowserActivity.this,
                    getPackageName() + ".fileprovider", cameraOutputFile);
            Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            capture.putExtra(MediaStore.EXTRA_OUTPUT, cameraOutputUri);
            capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            List<ResolveInfo> ris = getPackageManager()
                    .queryIntentActivities(capture, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo ri : ris) {
                grantUriPermission(ri.activityInfo.packageName, cameraOutputUri,
                        Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            }
            final Intent finalCapture = capture;
            runOnUiThread(() -> startActivityForResult(finalCapture, REG_CAMERA_REQ));
        } catch (Throwable t) {
            cameraScanKind = "pan";
            cameraOutputFile = null;
            cameraOutputUri = null;
            deliverCameraFallback("aadhaar_dual".equals(k) ? "aadhaar" : k);
            if ("aadhaar_dual".equals(k)) {
                dualFrontBytes = null;
                dualCameraStage = 0;
            }
        }
    }

    private void deliverCameraFallback(final String k) {
        runOnUiThread(() -> {
            if (web != null) {
                web.evaluateJavascript("window.__cgRegScanCameraFallback && window.__cgRegScanCameraFallback("
                        + JSONObject.quote(k) + ")", null);
            }
        });
    }

    private File newCameraOutputFile(String prefix) throws Exception {
        File dir = new File(getCacheDir(), "camera-scans");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, prefix + System.currentTimeMillis() + ".jpg");
    }

    private static byte[] readFileBytes(File f) {
        try {
            FileInputStream in = new FileInputStream(f);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            in.close();
            return out.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    /** QR/OCR ke liye image enhance: grayscale + contrast + upscale (chhoti/blur photos fail hoti thin). */
    private Bitmap preprocessForOcr(Bitmap src) {
        try {
            int w = src.getWidth(), h = src.getHeight();
            if (w <= 1 || h <= 1) return src;
            float maxSide = Math.max(w, h);
            float scale = 1f;
            if (maxSide < 1800) scale = Math.min(3f, 1800f / maxSide);
            else if (maxSide > 3000) scale = 3000f / maxSide;
            Bitmap scaled = scale == 1f ? src
                    : Bitmap.createScaledBitmap(src, Math.max(1, Math.round(w * scale)),
                        Math.max(1, Math.round(h * scale)), true);
            Bitmap gray = Bitmap.createBitmap(scaled.getWidth(), scaled.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas c1 = new Canvas(gray);
            Paint p1 = new Paint();
            ColorMatrix sat = new ColorMatrix();
            sat.setSaturation(0f);
            p1.setColorFilter(new ColorMatrixColorFilter(sat));
            c1.drawBitmap(scaled, 0, 0, p1);
            if (scaled != src) scaled.recycle();
            Bitmap out = Bitmap.createBitmap(gray.getWidth(), gray.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas c2 = new Canvas(out);
            Paint p2 = new Paint();
            float ct = 1.35f, t = (1f - ct) * 127.5f;
            ColorMatrix contrast = new ColorMatrix(new float[]{
                    ct, 0, 0, 0, t,
                    0, ct, 0, 0, t,
                    0, 0, ct, 0, t,
                    0, 0, 0, 1, 0 });
            p2.setColorFilter(new ColorMatrixColorFilter(contrast));
            c2.drawBitmap(gray, 0, 0, p2);
            gray.recycle();
            return out;
        } catch (Throwable t) {
            return src;
        }
    }

    private int exifRotationDegrees(byte[] bytes) {
        try {
            android.media.ExifInterface exif = new android.media.ExifInterface(new ByteArrayInputStream(bytes));
            int o = exif.getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,
                    android.media.ExifInterface.ORIENTATION_NORMAL);
            if (o == android.media.ExifInterface.ORIENTATION_ROTATE_90) return 90;
            if (o == android.media.ExifInterface.ORIENTATION_ROTATE_180) return 180;
            if (o == android.media.ExifInterface.ORIENTATION_ROTATE_270) return 270;
            return 0;
        } catch (Throwable t) {
            return 0;
        }
    }

    // QR pehle original pe, phir enhanced pe; dono fail to enhanced pe OCR
    private void processScanBytes(final String k, final byte[] bytes, final String side) {
        try {
            final Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bmp == null) {
                deliverProcess(k, null, "ERROR", side);
                return;
            }
            final int rotation = exifRotationDegrees(bytes);
            final Bitmap enhanced = preprocessForOcr(bmp);
            scanQrThenOcr(k, bmp, enhanced, rotation, side);
        } catch (Throwable t) {
            deliverProcess(k, null, "ERROR", side);
        }
    }

    private com.google.mlkit.vision.barcode.BarcodeScanner newQrScanner() {
        return com.google.mlkit.vision.barcode.BarcodeScanning.getClient(
                new com.google.mlkit.vision.barcode.BarcodeScannerOptions.Builder()
                        .setBarcodeFormats(com.google.mlkit.vision.barcode.common.Barcode.FORMAT_QR_CODE)
                        .build());
    }

    private void scanQrThenOcr(final String k, final Bitmap original, final Bitmap enhanced, final int rotation, final String side) {
        try {
            InputImage originalImage = InputImage.fromBitmap(original, rotation);
            newQrScanner().process(originalImage)
                    .addOnSuccessListener(barcodes -> {
                        String qr = firstQrValue(barcodes);
                        if (qr != null) { runDualOcr(k, originalImage, InputImage.fromBitmap(enhanced, rotation), qr, side); return; }
                        scanEnhancedQrThenOcr(k, original, enhanced, rotation, side);
                    })
                    .addOnFailureListener(e -> scanEnhancedQrThenOcr(k, original, enhanced, rotation, side));
        } catch (Throwable t) {
            scanEnhancedQrThenOcr(k, original, enhanced, rotation, side);
        }
    }

    private void scanEnhancedQrThenOcr(final String k, final Bitmap original, final Bitmap enhanced, final int rotation, final String side) {
        try {
            newQrScanner().process(InputImage.fromBitmap(enhanced, rotation))
                    .addOnSuccessListener(barcodes -> {
                        String qr = firstQrValue(barcodes);
                        if (qr != null) { runDualOcr(k, InputImage.fromBitmap(original, rotation), InputImage.fromBitmap(enhanced, rotation), qr, side); return; }
                        runDualOcr(k, InputImage.fromBitmap(original, rotation), InputImage.fromBitmap(enhanced, rotation), side);
                    })
                    .addOnFailureListener(e -> runDualOcr(k, InputImage.fromBitmap(original, rotation), InputImage.fromBitmap(enhanced, rotation), side));
        } catch (Throwable t) {
            runDualOcr(k, InputImage.fromBitmap(original, rotation), InputImage.fromBitmap(enhanced, rotation), side);
        }
    }

    private static String firstQrValue(List<com.google.mlkit.vision.barcode.common.Barcode> barcodes) {
        if (barcodes != null) {
            for (com.google.mlkit.vision.barcode.common.Barcode b : barcodes) {
                String raw = b.getRawValue();
                if (raw != null && !raw.isEmpty()) return raw;
            }
        }
        return null;
    }

    // Original + enhanced dono pe OCR — jo zyada signal (PAN/DOB/naam words) de, wahi deliver karo
    private void runDualOcr(final String k, final InputImage original, final InputImage enhanced, final String side) {
        runDualOcr(k, original, enhanced, null, side);
    }

    // qr diya ho to {qr, bestOcr} dono deliver karo (page merge karega); nahi to sirf bestText
    private void runDualOcr(final String k, final InputImage original, final InputImage enhanced, final String qr, final String side) {
        final String[] texts = new String[2];
        final java.util.concurrent.atomic.AtomicInteger done = new java.util.concurrent.atomic.AtomicInteger(0);
        try {
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(original)
                    .addOnSuccessListener(t -> { texts[0] = mlKitText(t); checkDualOcrDone(k, texts, done, qr, side); })
                    .addOnFailureListener(e -> { texts[0] = null; checkDualOcrDone(k, texts, done, qr, side); });
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(enhanced)
                    .addOnSuccessListener(t -> { texts[1] = mlKitText(t); checkDualOcrDone(k, texts, done, qr, side); })
                    .addOnFailureListener(e -> { texts[1] = null; checkDualOcrDone(k, texts, done, qr, side); });
        } catch (Throwable t) {
            if (qr != null) deliverProcess(k, qr, null, side);
            else deliverProcess(k, null, "ERROR", side);
        }
    }

    private void checkDualOcrDone(final String k, final String[] texts,
                                  final java.util.concurrent.atomic.AtomicInteger done,
                                  final String qr, final String side) {
        if (done.incrementAndGet() != 2) return;
        int s0 = ocrSignalScore(texts[0]), s1 = ocrSignalScore(texts[1]);
        String best = s1 > s0 ? texts[1] : texts[0];
        boolean hasBest = best != null && !best.trim().isEmpty();
        if (qr != null) {
            deliverProcess(k, qr, hasBest ? best : null, side);
            return;
        }
        deliverProcess(k, null, hasBest ? best : "ERROR", side);
    }

    private static String mlKitText(com.google.mlkit.vision.text.Text text) {
        if (text == null) return null;
        String t = text.getText();
        return (t == null || t.trim().isEmpty()) ? null : t;
    }

    private static int ocrSignalScore(String t) {
        if (t == null) return -1;
        int score = 0;
        if (java.util.regex.Pattern.compile("[A-Za-z]{5}[0-9]{4}[A-Za-z]").matcher(t).find()) score += 6;
        java.util.regex.Matcher dm = java.util.regex.Pattern.compile("\\b\\d{1,2}[/\\-.]\\d{1,2}[/\\-.]\\d{4}\\b").matcher(t);
        int d = 0;
        while (dm.find() && d < 3) { d++; score += 3; }
        java.util.regex.Matcher wm = java.util.regex.Pattern.compile("[A-Za-z]{3,}").matcher(t);
        int w = 0;
        while (wm.find() && w < 35) w++;
        if (w > 22) w = 22;   // sirf "bahut latin words" wala pass jeetne se rokta hai (gibberish OCR)
        // Asli Aadhaar signals — inhe zyada weight (naam/DOB/gender wala sahi pass jeete)
        if (java.util.regex.Pattern.compile("(?i)(DOB|MALE|FEMALE|GOVERNMENT|UIDAI|AADHAAR|ADDRESS|पता|जन्म|पुरुष|महिला)").matcher(t).find()) score += 12;
        return score + w;
    }

    private void deliverProcess(final String kind, final String qr, final String text, final String side) {
        final JSONObject obj = new JSONObject();
        try {
            if (qr != null) obj.put("qr", qr);
            if (text != null) obj.put("text", text);
            if (side != null) obj.put("side", side);
        } catch (Throwable ignored) { }
        final String jsonString = obj.toString();
        final String jk = JSONObject.quote(String.valueOf(kind));
        final String jt = JSONObject.quote(jsonString);
        runOnUiThread(() -> {
            if (web != null) {
                web.evaluateJavascript(
                        "window.__cgRegScanProcessed && window.__cgRegScanProcessed(" + jk + "," + jt + ")",
                        null);
            }
        });
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
