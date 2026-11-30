package com.cloudgst.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

/**
 * Lightweight Foreground Service that keeps CloudGST's Turbo GST OTP IMAP listener
 * alive even when the user switches to another app or locks the screen.
 */
public class GstOtpService extends Service {

    private static volatile boolean serviceRunning = false;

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

        String sub = (statusText == null || statusText.isEmpty()) ? "Turbo GST OTP Listener Active" : statusText;
        return new NotificationCompat.Builder(ctx, GstOtpEngine.CHANNEL_OTP_STATUS)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("CloudGST · GST OTP Active")
                .setContentText(sub)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(pi)
                .build();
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
        return START_STICKY;
    }

    @Override
    public void onTimeout(int startId) {
        serviceRunning = false;
        stopSelf();
    }

    @Override
    public void onDestroy() {
        serviceRunning = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
