package com.adwik.gstotp;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.android.material.switchmaterial.SwitchMaterial;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    private static final int REQ_NOTIF_PERM = 101;

    private OtpStore store;
    private TextView tvStatus;
    private View viewStatusDot;
    private Button btnToggleService;
    private Button btnToggleSettings;
    private Button btnBattery;
    private Button btnNotifAccess;
    private LinearLayout layoutSettingsBody;
    private EditText etEmail;
    private EditText etAppPassword;
    private SwitchMaterial switchAutoCopy;
    private LinearLayout layoutOtpList;
    private TextView tvEmptyState;

    private final SimpleDateFormat timeFmt = new SimpleDateFormat("hh:mm a", Locale.getDefault());

    private final BroadcastReceiver updateReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            refreshUi();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        View topBar = findViewById(R.id.topHeaderBar);
        if (topBar != null) {
            final int pLeft = topBar.getPaddingLeft();
            final int pTop = topBar.getPaddingTop();
            final int pRight = topBar.getPaddingRight();
            final int pBottom = topBar.getPaddingBottom();
            ViewCompat.setOnApplyWindowInsetsListener(topBar, (v, insets) -> {
                Insets bars = insets.getInsets(WindowInsetsCompat.Type.statusBars());
                v.setPadding(pLeft, pTop + bars.top, pRight, pBottom);
                return insets;
            });
        }
        store = new OtpStore(this);
        NotificationHelper.ensureChannels(this);

        tvStatus = findViewById(R.id.tvStatus);
        viewStatusDot = findViewById(R.id.viewStatusDot);
        btnToggleService = findViewById(R.id.btnToggleService);
        btnToggleSettings = findViewById(R.id.btnToggleSettings);
        btnBattery = findViewById(R.id.btnBattery);
        btnNotifAccess = findViewById(R.id.btnNotifAccess);
        layoutSettingsBody = findViewById(R.id.layoutSettingsBody);
        etEmail = findViewById(R.id.etEmail);
        etAppPassword = findViewById(R.id.etAppPassword);
        switchAutoCopy = findViewById(R.id.switchAutoCopy);
        layoutOtpList = findViewById(R.id.layoutOtpList);
        tvEmptyState = findViewById(R.id.tvEmptyState);

        etEmail.setText(store.getEmail());
        etAppPassword.setText(store.getAppPassword());
        switchAutoCopy.setChecked(store.isAutoCopyEnabled());

        // Keep settings collapsed once configured & active for an uncluttered view
        boolean hasCreds = !store.getEmail().isEmpty() && !store.getAppPassword().isEmpty();
        setSettingsExpanded(!hasCreds || !store.isServiceEnabled());

        btnToggleSettings.setOnClickListener(v -> {
            boolean isVisible = layoutSettingsBody.getVisibility() == View.VISIBLE;
            setSettingsExpanded(!isVisible);
        });

        switchAutoCopy.setOnCheckedChangeListener((btn, checked) -> store.setAutoCopyEnabled(checked));

        findViewById(R.id.btnSaveAndStart).setOnClickListener(v -> saveAndStartService());

        btnToggleService.setOnClickListener(v -> {
            if (store.isServiceEnabled()) {
                Intent stop = new Intent(this, ImapMonitorService.class);
                stop.setAction(ImapMonitorService.ACTION_STOP);
                startService(stop);
            } else {
                saveAndStartService();
            }
        });

        findViewById(R.id.btnCheckNow).setOnClickListener(v -> {
            if (store.getEmail().isEmpty() || store.getAppPassword().isEmpty()) {
                Toast.makeText(this, "Pehle Gmail ID aur App Password save karein", Toast.LENGTH_SHORT).show();
                setSettingsExpanded(true);
                return;
            }
            Intent check = new Intent(this, ImapMonitorService.class);
            check.setAction(ImapMonitorService.ACTION_CHECK_NOW);
            ContextCompat.startForegroundService(this, check);
            Toast.makeText(this, "Checking recent GST emails...", Toast.LENGTH_SHORT).show();
        });

        findViewById(R.id.btnTestNotif).setOnClickListener(v -> {
            requestNotificationPermissionIfNeeded();
            OtpStore.OtpEntry demo = new OtpStore.OtpEntry(
                    "F94EDF", "ASHIQUE ALI", "GST REG-01", System.currentTimeMillis(), 0L
            );
            NotificationHelper.showOtpNotification(this, demo, store.isAutoCopyEnabled());
            Toast.makeText(this, "Test OTP notification sent!", Toast.LENGTH_SHORT).show();
        });

        findViewById(R.id.btnClearHistory).setOnClickListener(v -> {
            store.clearHistory();
            refreshUi();
        });

        btnBattery.setOnClickListener(v -> requestBatteryExemption());
        btnNotifAccess.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
                Toast.makeText(this, "GST OTP Notifier ON karein (0.2s instant trigger)", Toast.LENGTH_LONG).show();
            } catch (Exception e) {
                Toast.makeText(this, "Settings > Notification Access me GST OTP Notifier ON karein", Toast.LENGTH_LONG).show();
            }
        });

        requestNotificationPermissionIfNeeded();
        refreshUi();
    }

    private void setSettingsExpanded(boolean expanded) {
        layoutSettingsBody.setVisibility(expanded ? View.VISIBLE : View.GONE);
        btnToggleSettings.setText(expanded ? "Hide" : "Edit");
    }

    private void saveAndStartService() {
        String email = etEmail.getText().toString().trim();
        String pass = etAppPassword.getText().toString().replaceAll("\\s+", "");

        if (email.isEmpty() || !email.contains("@")) {
            etEmail.setError("Valid Gmail ID daalein");
            return;
        }
        if (pass.length() < 16) {
            etAppPassword.setError("16-character Google App Password daalein");
            return;
        }

        requestNotificationPermissionIfNeeded();
        store.saveCredentials(email, pass);
        store.setAutoCopyEnabled(switchAutoCopy.isChecked());

        Intent svc = new Intent(this, ImapMonitorService.class);
        svc.setAction(ImapMonitorService.ACTION_START);
        ContextCompat.startForegroundService(this, svc);

        setSettingsExpanded(false);
        Toast.makeText(this, "GST OTP Monitor started", Toast.LENGTH_SHORT).show();
        refreshUi();
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQ_NOTIF_PERM
                );
            }
        }
    }

    private void requestBatteryExemption() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            }
        }
    }

    private void updateBatteryButtonVisibility() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            boolean ignoring = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            btnBattery.setVisibility(ignoring ? View.GONE : View.VISIBLE);
        } else {
            btnBattery.setVisibility(View.GONE);
        }
    }

    private void refreshUi() {
        String status = store.getStatus();
        boolean active = store.isServiceEnabled();

        tvStatus.setText(status);
        btnToggleService.setText(active ? "Stop" : "Start");

        int dotColor;
        if (status.startsWith("Listening")) {
            dotColor = ContextCompat.getColor(this, R.color.status_green);
        } else if (status.startsWith("Login failed")) {
            dotColor = ContextCompat.getColor(this, R.color.status_red);
        } else if (active) {
            dotColor = ContextCompat.getColor(this, R.color.status_amber);
        } else {
            dotColor = ContextCompat.getColor(this, R.color.status_gray);
        }
        viewStatusDot.getBackground().setTint(dotColor);

        updateBatteryButtonVisibility();
        boolean notifListenerOn = NotificationManagerCompat.getEnabledListenerPackages(this).contains(getPackageName());
        if (btnNotifAccess != null) {
            btnNotifAccess.setVisibility(notifListenerOn ? View.GONE : View.VISIBLE);
        }
        if (notifListenerOn && status.startsWith("Listening")) {
            tvStatus.setText("⚡ " + status + " + 0.2s Trigger");
        }
        renderOtpList();
    }

    private void renderOtpList() {
        layoutOtpList.removeAllViews();
        List<OtpStore.OtpEntry> list = store.getHistory();

        if (list.isEmpty()) {
            tvEmptyState.setVisibility(View.VISIBLE);
            return;
        }
        tvEmptyState.setVisibility(View.GONE);

        LayoutInflater inflater = LayoutInflater.from(this);
        long now = System.currentTimeMillis();

        for (OtpStore.OtpEntry entry : list) {
            View row = inflater.inflate(R.layout.item_otp, layoutOtpList, false);
            TextView tvOtp = row.findViewById(R.id.tvOtpCode);
            TextView tvClient = row.findViewById(R.id.tvClientName);
            TextView tvMeta = row.findViewById(R.id.tvMeta);
            Button btnCopy = row.findViewById(R.id.btnCopyOtp);

            tvOtp.setText(entry.otp);
            tvClient.setText(entry.clientName);

            long ageMin = Math.max(0, (now - entry.timestampMs) / 60_000L);
            String validity = ageMin < 10 ? ("~" + (10 - ageMin) + "m left") : "Expired";
            String timeStr = timeFmt.format(new Date(entry.timestampMs));
            tvMeta.setText(entry.formRef + "  ·  " + timeStr + "  ·  " + validity);

            btnCopy.setOnClickListener(v -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("GST OTP", entry.otp));
                }
                Toast.makeText(this, "Copied: " + entry.otp, Toast.LENGTH_SHORT).show();
            });

            layoutOtpList.addView(row);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter filter = new IntentFilter(ImapMonitorService.BROADCAST_UPDATE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(updateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(updateReceiver, filter);
        }
        refreshUi();
    }

    @Override
    protected void onPause() {
        super.onPause();
        try {
            unregisterReceiver(updateReceiver);
        } catch (Exception ignored) {
        }
    }
}
