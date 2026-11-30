package com.adwik.gstotp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        OtpStore store = new OtpStore(context);
        if (store.isServiceEnabled() && !store.getEmail().isEmpty() && !store.getAppPassword().isEmpty()) {
            try {
                Intent svc = new Intent(context, ImapMonitorService.class);
                svc.setAction(ImapMonitorService.ACTION_START);
                ContextCompat.startForegroundService(context, svc);
            } catch (Exception e) {
                // On strict OEM / Android 15 boot restrictions, avoid crashing;
                // service will resume immediately when the user opens the app.
                store.setStatus("Tap Start to resume after reboot");
            }
        }
    }
}
