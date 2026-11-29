package com.adwik.gstotp;

import android.app.Notification;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import androidx.core.content.ContextCompat;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Ultra-fast Engine 1 (~50ms - 300ms):
 * Intercepts incoming Gmail / email notifications the instant FCM delivers them to the phone.
 * 1) If the notification text already contains the GST OTP -> alerts & copies in ~50ms (0 network wait).
 * 2) Otherwise, if it looks like a GST email -> immediately wakes ImapMonitorService for a 1-message fast fetch.
 */
public class GmailNotifListenerService extends NotificationListenerService {

    private static final Set<String> MAIL_PACKAGES = new HashSet<>(Arrays.asList(
            "com.google.android.gm",
            "com.google.android.gm.lite",
            "com.microsoft.office.outlook",
            "com.samsung.android.email.provider",
            "com.yahoo.mobile.client.android.mail",
            "com.fsck.k9",
            "net.thunderbird.android"
    ));

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || !MAIL_PACKAGES.contains(pkg)) return;

        Notification notif = sbn.getNotification();
        if (notif == null || notif.extras == null) return;

        // Ignore Gmail summary group notifications to avoid redundant scans
        if ((notif.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;

        Bundle extras = notif.extras;
        String title = charSeq(extras.getCharSequence(Notification.EXTRA_TITLE));
        String text = charSeq(extras.getCharSequence(Notification.EXTRA_TEXT));
        String bigText = charSeq(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        String subText = charSeq(extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
        String infoText = charSeq(extras.getCharSequence(Notification.EXTRA_INFO_TEXT));

        StringBuilder lines = new StringBuilder();
        CharSequence[] textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (textLines != null) {
            for (CharSequence cs : textLines) {
                if (cs != null) lines.append('\n').append(cs);
            }
        }

        String combinedBody = (bigText.isEmpty() ? text : bigText) + "\n" + text + lines;
        String fullLower = (title + " " + subText + " " + infoText + " " + combinedBody).toLowerCase(Locale.ROOT);

        boolean looksGst = fullLower.contains("gst")
                || fullLower.contains("evc")
                || fullLower.contains("donotreply")
                || fullLower.contains("one time password")
                || fullLower.contains("electronic verification");

        if (!looksGst) return;

        OtpStore store = new OtpStore(this);

        // Path A (~50ms): OTP is already visible right inside Gmail's notification preview!
        GstOtpParser.ParsedOtp parsed = GstOtpParser.parse(title, title + " " + text, combinedBody);
        if (parsed != null) {
            OtpStore.OtpEntry entry = new OtpStore.OtpEntry(
                    parsed.otp,
                    parsed.clientName,
                    parsed.formRef,
                    System.currentTimeMillis(),
                    0L
            );
            if (store.addOtpIfNew(entry)) {
                boolean copied = false;
                if (store.isAutoCopyEnabled()) {
                    copied = true;
                    final String otpVal = entry.otp;
                    mainHandler.post(() -> {
                        try {
                            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("GST OTP", otpVal));
                        } catch (Exception ignored) {
                        }
                    });
                }
                NotificationHelper.showOtpNotification(this, entry, copied);
                Intent upd = new Intent(ImapMonitorService.BROADCAST_UPDATE);
                upd.setPackage(getPackageName());
                sendBroadcast(upd);
            }
            return;
        }

        // Path B (~250ms): Gmail notification had subject/sender only -> wake IMAP immediately for 1-mail fetch
        if (!store.getEmail().isEmpty() && !store.getAppPassword().isEmpty()) {
            try {
                Intent wake = new Intent(this, ImapMonitorService.class);
                wake.setAction(ImapMonitorService.ACTION_FAST_FETCH);
                ContextCompat.startForegroundService(this, wake);
            } catch (Exception ignored) {
            }
        }
    }

    private static String charSeq(CharSequence cs) {
        return cs == null ? "" : cs.toString().trim();
    }
}
