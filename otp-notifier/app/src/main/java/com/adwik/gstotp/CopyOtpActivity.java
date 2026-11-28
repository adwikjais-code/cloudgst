package com.adwik.gstotp;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Bundle;
import android.widget.Toast;

/**
 * Translucent 1ms trampoline Activity so tapping "Copy OTP" on a notification
 * always has foreground focus and writes to Clipboard reliably on Android 10-15+.
 */
public class CopyOtpActivity extends Activity {

    public static final String EXTRA_OTP = "extra_otp";
    public static final String EXTRA_NOTIF_ID = "extra_notif_id";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String otp = getIntent().getStringExtra(EXTRA_OTP);
        int notifId = getIntent().getIntExtra(EXTRA_NOTIF_ID, -1);

        if (otp != null && !otp.isEmpty()) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("GST OTP", otp));
            }
            Toast.makeText(getApplicationContext(), "Copied GST OTP: " + otp, Toast.LENGTH_SHORT).show();
        }

        if (notifId > 0) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(notifId);
            }
        }
        finish();
    }
}
