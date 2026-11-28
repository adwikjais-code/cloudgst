package com.adwik.gstotp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.content.ContextCompat;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        OtpStore store = new OtpStore(context);
        if (store.isServiceEnabled() && !store.getEmail().isEmpty() && !store.getAppPassword().isEmpty()) {
            Intent svc = new Intent(context, ImapMonitorService.class);
            svc.setAction(ImapMonitorService.ACTION_START);
            ContextCompat.startForegroundService(context, svc);
        }
    }
}
