package com.cloudgst.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;

/**
 * Handles the "Copy OTP" action button directly from the GST OTP Android notification.
 */
public class GstOtpCopyReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String otp = intent.getStringExtra("otp");
        if (otp != null && !otp.isEmpty()) {
            GstOtpEngine.OtpNotifier.copyToClipboard(context, otp);
            Toast.makeText(context, "🔑 OTP Copied: " + otp, Toast.LENGTH_SHORT).show();
        }
    }
}
