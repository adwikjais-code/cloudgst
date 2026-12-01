package com.cloudgst.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;

/**
 * Battery-friendly Foreground Service for CloudGST's built-in Turbo GST OTP listener.
 * Runs ONLY while CloudGST is open or minimized (alive in Recents):
 *  - START_NOT_STICKY + android:stopWithTask="true" + onTaskRemoved() guarantees
 *    0% battery usage the instant the user closes or swipes CloudGST from Recents.
 *  - Dynamic ACTION_SCREEN_OFF / ACTION_SCREEN_ON receiver pauses the IMAP socket
 *    60s after the screen locks while minimized, and silently resumes on unlock.
 */
public class GstOtpService extends Service {

    private static volatile boolean serviceRunning = false;
    private static final long SCREEN_OFF_GRACE_MS = 60_000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable screenOffPauseRunnable = () -> {
        if (!GstOtpEngine.isAppForeground()) {
            GstOtpEngine.ImapMonitor.get(this).pauseForScreenOff();
        }
    };

    private BroadcastReceiver screenReceiver = null;

    public static void startServiceSafe(Context ctx) {
        try {
            Context appCtx = ctx.getApplicationContext();
            GstOtpEngine.OtpNotifier.ensureChannels(appCtx);
            Intent i = new Intent(appCtx, GstOtpService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                appCtx.startForegroundService(i);
            } else {
                appCtx.startService(i);
            }
        } catch (Throwable ignored) { }
    }

    public static void stopServiceSafe(Context ctx) {
        try {
            ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), GstOtpService.class));
        } catch (Throwable ignored) { }
    }

    public static void updateNotificationIfRunning(Context ctx, String statusText) {
        if (!serviceRunning) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(GstOtpEngine.NOTIF_STATUS_ID, buildStatusNotification(ctx, statusText));
            }
        } catch (Throwable ignored) { }
    }

    private static Notification buildStatusNotification(Context ctx, String statusText) {
        GstOtpEngine.OtpNotifier.ensureChannels(ctx);
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(ctx, 9102, openIntent, flags);

        String sub = (statusText == null || statusText.isEmpty())
                ? "Active while open/minimized · Stops on close"
                : statusText;
        return new NotificationCompat.Builder(ctx, GstOtpEngine.CHANNEL_OTP_STATUS)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("CloudGST · GST OTP (Battery Saver)")
                .setContentText(sub)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(pi)
                .build();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        registerScreenReceiver();
    }

    private void registerScreenReceiver() {
        if (screenReceiver != null) return;
        screenReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                String action = intent.getAction();
                if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    handler.removeCallbacks(screenOffPauseRunnable);
                    handler.postDelayed(screenOffPauseRunnable, SCREEN_OFF_GRACE_MS);
                } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                    handler.removeCallbacks(screenOffPauseRunnable);
                    GstOtpEngine.ImapMonitor.get(GstOtpService.this).resumeFromScreenOn();
                }
            }
        };
        try {
            IntentFilter f = new IntentFilter();
            f.addAction(Intent.ACTION_SCREEN_OFF);
            f.addAction(Intent.ACTION_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(screenReceiver, f, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenReceiver, f);
            }
        } catch (Throwable ignored) {
            screenReceiver = null;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        serviceRunning = true;
        GstOtpEngine.OtpStore store = GstOtpEngine.OtpStore.get(this);
        Notification n = buildStatusNotification(this, store.getStatus());
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(GstOtpEngine.NOTIF_STATUS_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(GstOtpEngine.NOTIF_STATUS_ID, n);
            }
        } catch (Throwable t) {
            stopSelf();
            return START_NOT_STICKY;
        }
        GstOtpEngine.ImapMonitor.get(this).startIfEnabled();
        // START_NOT_STICKY: NEVER resurrect in the background after the app is closed!
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // User swiped CloudGST out of Recents -> shut down OTP listener immediately (0% battery when closed)
        handler.removeCallbacksAndMessages(null);
        serviceRunning = false;
        GstOtpEngine.ImapMonitor.get(this).stopForAppExit();
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onTimeout(int startId) {
        handler.removeCallbacksAndMessages(null);
        serviceRunning = false;
        GstOtpEngine.ImapMonitor.get(this).stopForAppExit();
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        serviceRunning = false;
        if (screenReceiver != null) {
            try { unregisterReceiver(screenReceiver); } catch (Throwable ignored) { }
            screenReceiver = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
