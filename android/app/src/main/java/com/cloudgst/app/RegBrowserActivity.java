package com.cloudgst.app;

import android.annotation.SuppressLint;
import android.app.Activity;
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
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import org.json.JSONObject;

import java.util.Locale;

/**
 * GST naya registration (reg.gst.gov.in) ka lightweight in-app browser.
 * Koi login nahi chahiye — portal ka public registration form seedha isi window me khulta hai.
 * Android hardware Back button history se goBack() karta hai (history khatam to window band).
 */
public class RegBrowserActivity extends Activity {

    private static final String REG_URL = "https://reg.gst.gov.in/registration/";
    private static final int FILE_CHOOSER_REQ = 4210;

    private WebView web;
    private ValueCallback<Uri[]> fileChooserCallback = null;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
        close.setOnClickListener(v -> finish());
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
                    Intent intent = params != null ? params.createIntent() : null;
                    if (intent == null) {
                        intent = new Intent(Intent.ACTION_GET_CONTENT);
                        intent.setType("*/*");
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                    }
                    startActivityForResult(intent, FILE_CHOOSER_REQ);
                    return true;
                } catch (Exception e) {
                    try {
                        Intent fallback = params != null ? params.createIntent() : new Intent(Intent.ACTION_GET_CONTENT);
                        if (fallback.getType() == null) fallback.setType("*/*");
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
                final android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) {
                    deliverProcess(k, null, "ERROR");
                    return;
                }
                final InputImage image = InputImage.fromBitmap(bmp, 0);
                try {
                    com.google.mlkit.vision.barcode.BarcodeScanner scanner = com.google.mlkit.vision.barcode.BarcodeScanning.getClient(
                            new com.google.mlkit.vision.barcode.BarcodeScannerOptions.Builder()
                                    .setBarcodeFormats(com.google.mlkit.vision.barcode.common.Barcode.FORMAT_QR_CODE)
                                    .build());
                    scanner.process(image)
                            .addOnSuccessListener(barcodes -> {
                                String qr = null;
                                if (barcodes != null) {
                                    for (com.google.mlkit.vision.barcode.common.Barcode b : barcodes) {
                                        String raw = b.getRawValue();
                                        if (raw != null && !raw.isEmpty()) { qr = raw; break; }
                                    }
                                }
                                if (qr != null) {
                                    deliverProcess(k, qr, null);
                                } else {
                                    runTextOcr(k, image);
                                }
                            })
                            .addOnFailureListener(e -> runTextOcr(k, image));
                } catch (Throwable t) {
                    runTextOcr(k, image);
                }
            } catch (Throwable t) {
                deliverProcess(k, null, "ERROR");
            }
        }

        private void runTextOcr(final String k, final InputImage image) {
            try {
                TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                recognizer.process(image)
                        .addOnSuccessListener(text ->
                                deliverProcess(k, null, text == null || text.getText() == null || text.getText().trim().isEmpty() ? "ERROR" : text.getText()))
                        .addOnFailureListener(e -> deliverProcess(k, null, "ERROR"));
            } catch (Throwable t) {
                deliverProcess(k, null, "ERROR");
            }
        }

        private void deliverProcess(final String kind, final String qr, final String text) {
            final JSONObject obj = new JSONObject();
            try {
                if (qr != null) obj.put("qr", qr);
                if (text != null) obj.put("text", text);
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
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
