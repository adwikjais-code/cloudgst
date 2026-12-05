package com.adwik.gstotp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Disabled in v1.5 (Battery-Saver Mode): GST OTP Notifier only runs while the app
 * is open or minimized, never auto-starting on boot to keep battery drain at 0%.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        // Intentionally a no-op — scanning starts only when the user opens the app.
    }
}
