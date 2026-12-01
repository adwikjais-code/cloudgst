package com.adwik.gstotp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

public final class NotificationHelper {

    public static final String CHANNEL_OTP = "gst_otp_alerts_v1";
    public static final String CHANNEL_SERVICE = "gst_otp_service_v1";
    public static final int SERVICE_NOTIF_ID = 1001;

    private NotificationHelper() {}

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel otpChannel = new NotificationChannel(
                CHANNEL_OTP,
                "GST EVC OTP Alerts",
                NotificationManager.IMPORTANCE_HIGH
        );
        otpChannel.setDescription("Instant heads-up alerts with Copy button for incoming GST OTPs");
        otpChannel.enableVibration(true);
        otpChannel.setVibrationPattern(new long[]{0, 220, 120, 220});
        otpChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(otpChannel);

        NotificationChannel serviceChannel = new NotificationChannel(
                CHANNEL_SERVICE,
                "Background Gmail Monitor",
                NotificationManager.IMPORTANCE_LOW
        );
        serviceChannel.setDescription("Keeps Gmail IMAP connection alive for instant GST OTPs");
        serviceChannel.setShowBadge(false);
        nm.createNotificationChannel(serviceChannel);
    }

    public static Notification buildServiceNotification(Context context, String statusText) {
        ensureChannels(context);
        Intent openIntent = new Intent(context, MainActivity.class);
        PendingIntent contentPi = PendingIntent.getActivity(
                context, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent checkIntent = new Intent(context, ImapMonitorService.class);
        checkIntent.setAction(ImapMonitorService.ACTION_CHECK_NOW);
        PendingIntent checkPi;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            checkPi = PendingIntent.getForegroundService(
                    context, 1, checkIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
        } else {
            checkPi = PendingIntent.getService(
                    context, 1, checkIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
        }

        return new NotificationCompat.Builder(context, CHANNEL_SERVICE)
                .setSmallIcon(R.drawable.ic_otp_notif)
                .setContentTitle("GST OTP Monitor (Battery Saver)")
                .setContentText(statusText)
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(contentPi)
                .addAction(0, "Check Now", checkPi)
                .build();
    }

    public static void showOtpNotification(Context context, OtpStore.OtpEntry entry, boolean autoCopied) {
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int notifId = 2000 + (Math.abs((entry.otp + entry.timestampMs).hashCode()) % 50000);

        Intent copyIntent = new Intent(context, CopyOtpActivity.class);
        copyIntent.putExtra(CopyOtpActivity.EXTRA_OTP, entry.otp);
        copyIntent.putExtra(CopyOtpActivity.EXTRA_NOTIF_ID, notifId);
        copyIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent copyPi = PendingIntent.getActivity(
                context, notifId, copyIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent dismissIntent = new Intent(context, OtpActionReceiver.class);
        dismissIntent.setAction(OtpActionReceiver.ACTION_DISMISS);
        dismissIntent.putExtra(OtpActionReceiver.EXTRA_NOTIF_ID, notifId);
        PendingIntent dismissPi = PendingIntent.getBroadcast(
                context, notifId + 1, dismissIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String title = entry.otp + "  •  " + entry.clientName;
        String subtitle = entry.formRef + (autoCopied ? " · Auto-copied" : " · Tap Copy to use");

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_OTP)
                .setSmallIcon(R.drawable.ic_otp_notif)
                .setContentTitle(title)
                .setContentText(subtitle)
                .setStyle(new NotificationCompat.BigTextStyle()
                        .setBigContentTitle(title)
                        .bigText(subtitle + "\nValid for 10 minutes"))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(copyPi)
                .addAction(0, "Copy " + entry.otp, copyPi)
                .addAction(0, "Dismiss", dismissPi);

        nm.notify(notifId, builder.build());
    }
}
