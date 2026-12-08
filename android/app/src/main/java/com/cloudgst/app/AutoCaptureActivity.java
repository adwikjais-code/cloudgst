package com.cloudgst.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.media.Image;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.util.Size;
import android.widget.FrameLayout;
import android.widget.Button;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.SurfaceRequest;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;
import androidx.lifecycle.LifecycleRegistry;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import java.io.File;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * ATM-jaisa auto-capture: card frame me aate hi (QR ya card-jaisa text detect hote hi) photo khud le jaata hai,
 * phir existing pipeline chalti hai (QR -> OCR -> autofill) aur camera band ho jaata hai.
 * Neeche safed shutter button hamesha manual capture ke liye maujood hai.
 * Result: RESULT_OK (output_path par JPEG likha) ya RESULT_CANCELED (band) ya RESULT_FIRST_USER + extra camera_fallback.
 *
 * Note: yeh activity plain framework Activity hai (baaki app jaisi) — app ka theme framework
 * Theme.DeviceDefault hai; AppCompatActivity crash deta isliye TextureView + manual SurfaceProvider use kiya.
 */
public class AutoCaptureActivity extends Activity {

    static final String EXTRA_KIND = "kind";
    static final String EXTRA_OUTPUT_PATH = "output_path";
    static final String EXTRA_CAMERA_FALLBACK = "camera_fallback";
    private static final int REQ_CAMERA = 4301;

    private static final Pattern PAN_PATTERN = Pattern.compile("[A-Z]{5}[0-9]{4}[A-Z]");
    private static final Pattern AADHAAR_PATTERN = Pattern.compile("(?<!\\d)\\d{4}\\s?\\d{4}\\s?\\d{4}(?!\\d)");

    private String kind = "pan";
    private File outputFile;

    private TextureView textureView;
    private TextView statusText;

    private ImageCapture imageCapture;
    private ExecutorService analysisExecutor;

    private BarcodeScanner barcodeScanner;
    private TextRecognizer textRecognizer;

    private volatile int detectionCount = 0;
    private volatile long lastAnalysisMs = 0L;
    private volatile boolean capturing = false;

    /** CameraX ke liye LifecycleOwner — plain Activity androidx LifecycleOwner nahi hoti. */
    private static final class SimpleOwner implements LifecycleOwner {
        private final LifecycleRegistry registry = new LifecycleRegistry(this);

        @Override
        public Lifecycle getLifecycle() {
            return registry;
        }

        void event(Lifecycle.Event e) {
            registry.handleLifecycleEvent(e);
        }
    }

    private final SimpleOwner lifecycleOwner = new SimpleOwner();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        lifecycleOwner.event(Lifecycle.Event.ON_CREATE);
        try { getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN); } catch (Throwable ignored) { }

        kind = getIntent().getStringExtra(EXTRA_KIND);
        if (kind == null) kind = "pan";
        String outputPath = getIntent().getStringExtra(EXTRA_OUTPUT_PATH);
        outputFile = outputPath != null ? new File(outputPath) : null;

        analysisExecutor = Executors.newSingleThreadExecutor();
        barcodeScanner = BarcodeScanning.getClient();
        textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);

        buildUi();

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            initCamera();
        } else {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        lifecycleOwner.event(Lifecycle.Event.ON_START);
    }

    @Override
    protected void onStop() {
        lifecycleOwner.event(Lifecycle.Event.ON_STOP);
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        lifecycleOwner.event(Lifecycle.Event.ON_DESTROY);
        super.onDestroy();
        try { if (barcodeScanner != null) barcodeScanner.close(); } catch (Throwable ignored) { }
        try { if (textRecognizer != null) textRecognizer.close(); } catch (Throwable ignored) { }
        try { if (analysisExecutor != null) analysisExecutor.shutdown(); } catch (Throwable ignored) { }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                initCamera();
            } else {
                cameraFallback();
            }
        }
    }

    // MARK: - UI

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.setBackgroundColor(Color.BLACK);

        textureView = new TextureView(this);
        textureView.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(textureView);

        boolean isPan = "pan".equals(kind);
        String hintText = isPan
                ? "PAN card ko frame me rakhein — scan auto hoga"
                : "Aadhaar card ko frame me rakhein — scan auto hoga";

        TextView hint = new TextView(this);
        FrameLayout.LayoutParams hintLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintLp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        hintLp.topMargin = dp(48);
        hint.setLayoutParams(hintLp);
        hint.setText(hintText + "\n(ya neeche button se capture karein)");
        hint.setTextColor(Color.WHITE);
        hint.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        hint.setTextSize(13f);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(dp(16), dp(10), dp(16), dp(10));
        hint.setBackground(rounded(0x99000000, dp(14)));
        root.addView(hint);

        Button close = new Button(this);
        FrameLayout.LayoutParams closeLp = new FrameLayout.LayoutParams(dp(38), dp(38));
        closeLp.gravity = Gravity.TOP | Gravity.START;
        closeLp.topMargin = dp(48);
        closeLp.leftMargin = dp(14);
        close.setLayoutParams(closeLp);
        close.setText("✕");
        close.setTextColor(Color.WHITE);
        close.setTextSize(15f);
        close.setAllCaps(false);
        close.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        close.setBackground(oval(0x99000000));
        close.setOnClickListener(v -> cameraCancel());
        root.addView(close);

        statusText = new TextView(this);
        FrameLayout.LayoutParams statusLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        statusLp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        statusLp.bottomMargin = dp(130);
        statusLp.leftMargin = dp(24);
        statusLp.rightMargin = dp(24);
        statusText.setLayoutParams(statusLp);
        statusText.setText("Card frame ke andar laayein");
        statusText.setTextColor(0xEEFFFFFF);
        statusText.setTextSize(12f);
        statusText.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        statusText.setGravity(Gravity.CENTER);
        root.addView(statusText);

        Button shutter = new Button(this);
        FrameLayout.LayoutParams shutterLp = new FrameLayout.LayoutParams(dp(78), dp(78));
        shutterLp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        shutterLp.bottomMargin = dp(28);
        shutter.setLayoutParams(shutterLp);
        shutter.setBackground(oval(Color.WHITE));
        shutter.setContentDescription("Photo lo");
        shutter.setOnClickListener(v -> triggerCapture());
        root.addView(shutter);

        setContentView(root);
    }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density + 0.5f); }

    private android.graphics.drawable.GradientDrawable rounded(int color, float radius) {
        android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(radius);
        return d;
    }

    private android.graphics.drawable.GradientDrawable oval(int color) {
        android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
        d.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        d.setColor(color);
        return d;
    }

    // MARK: - Camera

    private void initCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                ProcessCameraProvider provider = future.get();
                Preview preview = new Preview.Builder().build();
                preview.setSurfaceProvider(this::provideSurface);

                imageCapture = new ImageCapture.Builder()
                        .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                        .build();

                ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();
                analysis.setAnalyzer(analysisExecutor, this::analyzeFrame);

                provider.unbindAll();
                provider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, imageCapture, analysis);
            } catch (Throwable t) {
                cameraFallback();
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void provideSurface(SurfaceRequest request) {
        final Size size = request.getResolution();
        SurfaceTexture texture = textureView.getSurfaceTexture();
        if (texture == null) {
            // TextureView abhi ready nahi — ready hote hi provide karenge
            textureView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
                @Override
                public void onSurfaceTextureAvailable(SurfaceTexture t, int w, int h) {
                    textureView.setSurfaceTextureListener(null);
                    provideSurfaceWith(t, request, size);
                }

                @Override
                public void onSurfaceTextureSizeChanged(SurfaceTexture t, int w, int h) { }

                @Override
                public boolean onSurfaceTextureDestroyed(SurfaceTexture t) { return false; }

                @Override
                public void onSurfaceTextureUpdated(SurfaceTexture t) { }
            });
            return;
        }
        provideSurfaceWith(texture, request, size);
    }

    private void provideSurfaceWith(SurfaceTexture texture, SurfaceRequest request, Size size) {
        texture.setDefaultBufferSize(size.getWidth(), size.getHeight());
        final Surface surface = new Surface(texture);
        request.provideSurface(surface, ContextCompat.getMainExecutor(this), result -> surface.release());
    }

    private void analyzeFrame(ImageProxy imageProxy) {
        long now = SystemClock.elapsedRealtime();
        if (capturing || now - lastAnalysisMs < 220) {
            imageProxy.close();
            return;
        }
        lastAnalysisMs = now;

        Image mediaImage = imageProxy.getImage();
        if (mediaImage == null) {
            imageProxy.close();
            return;
        }
        int rotation = imageProxy.getImageInfo().getRotationDegrees();
        InputImage input = InputImage.fromMediaImage(mediaImage, rotation);

        barcodeScanner.process(input).addOnCompleteListener(bt -> {
            boolean hit = false;
            if (bt.isSuccessful() && bt.getResult() != null) {
                for (Barcode b : bt.getResult()) {
                    if (b.getFormat() == Barcode.FORMAT_QR_CODE && b.getRawValue() != null && !b.getRawValue().isEmpty()) {
                        hit = true;
                        break;
                    }
                }
            }
            if (hit) {
                registerDetection(true);
                imageProxy.close();
                return;
            }
            // QR nahi mila — card-jaisa text check (back-side pe bhi helpful)
            textRecognizer.process(input).addOnCompleteListener(tt -> {
                boolean th = false;
                if (tt.isSuccessful() && tt.getResult() != null) {
                    String tx = tt.getResult().getText();
                    if (tx != null) {
                        String upper = tx.toUpperCase(Locale.US);
                        if ("pan".equals(kind)) {
                            th = PAN_PATTERN.matcher(upper).find() || upper.contains("INCOME TAX") || upper.contains("PERMANENT ACCOUNT");
                        } else {
                            th = AADHAAR_PATTERN.matcher(tx).find()
                                    || upper.contains("AADHAAR") || upper.contains("UIDAI") || upper.contains("GOVERNMENT OF INDIA");
                        }
                    }
                }
                registerDetection(th);
                imageProxy.close();
            });
        });
    }

    private void registerDetection(boolean hit) {
        if (capturing) return;
        if (hit) detectionCount++;
        else if (detectionCount > 0) detectionCount--;

        if (detectionCount >= 2) {
            triggerCapture();
            return;
        }
        final String msg = detectionCount == 1 ? "Card detect ho raha hai… steady rakhein" : "Card frame ke andar laayein";
        runOnUiThread(() -> { if (statusText != null) statusText.setText(msg); });
    }

    private void triggerCapture() {
        if (capturing) return;
        final ImageCapture capture = imageCapture;
        if (capture == null || outputFile == null) return;
        capturing = true;
        runOnUiThread(() -> { if (statusText != null) statusText.setText("Scan ho raha hai…"); });

        ImageCapture.OutputFileOptions options = new ImageCapture.OutputFileOptions.Builder(outputFile).build();
        ExecutorService executor = analysisExecutor != null ? analysisExecutor : Executors.newSingleThreadExecutor();
        capture.takePicture(options, executor,
                new ImageCapture.OnImageSavedCallback() {
                    @Override
                    public void onImageSaved(@NonNull ImageCapture.OutputFileResults outputFileResults) {
                        setResult(RESULT_OK);
                        finish();
                    }

                    @Override
                    public void onError(@NonNull ImageCaptureException exception) {
                        capturing = false;
                        runOnUiThread(() -> {
                            if (statusText != null) statusText.setText("Capture fail — phir tap karein");
                        });
                    }
                });
    }

    private void cameraCancel() {
        capturing = true;
        setResult(RESULT_CANCELED);
        finish();
    }

    private void cameraFallback() {
        capturing = true;
        Intent data = new Intent();
        data.putExtra(EXTRA_CAMERA_FALLBACK, true);
        setResult(RESULT_FIRST_USER, data);
        finish();
    }
}
