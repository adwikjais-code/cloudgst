package com.adwik.gstotp;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class OtpActionReceiver extends BroadcastReceiver {

    public static final String ACTION_DISMISS = "com.adwik.gstotp.ACTION_DISMISS";
    public static final String EXTRA_NOTIF_ID = "extra_notif_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (ACTION_DISMISS.equals(intent.getAction())) {
            int notifId = intent.getIntExtra(EXTRA_NOTIF_ID, -1);
            if (notifId > 0) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(notifId);
            }
        }
    }
}
