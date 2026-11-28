package com.adwik.gstotp;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public final class OtpStore {

    private static final String PREFS_NAME = "gst_otp_notifier_prefs";
    private static final String KEY_EMAIL = "gmail_id";
    private static final String KEY_APP_PASS = "gmail_app_password";
    private static final String KEY_ENABLED = "service_enabled";
    private static final String KEY_AUTO_COPY = "auto_copy_enabled";
    private static final String KEY_LAST_UID = "last_seen_uid";
    private static final String KEY_STATUS = "last_status";
    private static final String KEY_HISTORY = "otp_history_json";
    private static final int MAX_HISTORY = 25;

    public static final class OtpEntry {
        public final String otp;
        public final String clientName;
        public final String formRef;
        public final long timestampMs;
        public final long emailUid;

        public OtpEntry(String otp, String clientName, String formRef, long timestampMs, long emailUid) {
            this.otp = otp;
            this.clientName = clientName;
            this.formRef = formRef;
            this.timestampMs = timestampMs;
            this.emailUid = emailUid;
        }
    }

    private final SharedPreferences prefs;

    public OtpStore(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public String getEmail() {
        return prefs.getString(KEY_EMAIL, "").trim();
    }

    public String getAppPassword() {
        return prefs.getString(KEY_APP_PASS, "").replaceAll("\\s+", "");
    }

    public void saveCredentials(String email, String appPassword) {
        String cleanEmail = email == null ? "" : email.trim();
        String cleanPass = appPassword == null ? "" : appPassword.replaceAll("\\s+", "");
        String oldEmail = getEmail();
        SharedPreferences.Editor ed = prefs.edit()
                .putString(KEY_EMAIL, cleanEmail)
                .putString(KEY_APP_PASS, cleanPass);
        if (!cleanEmail.equalsIgnoreCase(oldEmail)) {
            ed.putLong(KEY_LAST_UID, 0L);
        }
        ed.apply();
    }

    public boolean isServiceEnabled() {
        return prefs.getBoolean(KEY_ENABLED, false);
    }

    public void setServiceEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply();
    }

    public boolean isAutoCopyEnabled() {
        return prefs.getBoolean(KEY_AUTO_COPY, true);
    }

    public void setAutoCopyEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_AUTO_COPY, enabled).apply();
    }

    public long getLastSeenUid() {
        return prefs.getLong(KEY_LAST_UID, 0L);
    }

    public void setLastSeenUid(long uid) {
        prefs.edit().putLong(KEY_LAST_UID, uid).apply();
    }

    public String getStatus() {
        return prefs.getString(KEY_STATUS, "Stopped");
    }

    public void setStatus(String status) {
        prefs.edit().putString(KEY_STATUS, status).apply();
    }

    public synchronized boolean addOtpIfNew(OtpEntry entry) {
        List<OtpEntry> list = getHistory();
        for (OtpEntry existing : list) {
            if (entry.emailUid > 0 && existing.emailUid == entry.emailUid) {
                return false;
            }
            if (existing.otp.equals(entry.otp) && Math.abs(existing.timestampMs - entry.timestampMs) < 120_000L) {
                return false;
            }
        }
        list.add(0, entry);
        if (list.size() > MAX_HISTORY) {
            list = list.subList(0, MAX_HISTORY);
        }
        saveHistory(list);
        return true;
    }

    public synchronized List<OtpEntry> getHistory() {
        List<OtpEntry> result = new ArrayList<>();
        String raw = prefs.getString(KEY_HISTORY, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                result.add(new OtpEntry(
                        o.optString("otp", ""),
                        o.optString("clientName", "GST Taxpayer"),
                        o.optString("formRef", "GST OTP"),
                        o.optLong("timestampMs", 0L),
                        o.optLong("emailUid", 0L)
                ));
            }
        } catch (Exception ignored) {
        }
        return result;
    }

    public synchronized void clearHistory() {
        prefs.edit().putString(KEY_HISTORY, "[]").apply();
    }

    private void saveHistory(List<OtpEntry> list) {
        JSONArray arr = new JSONArray();
        try {
            for (OtpEntry e : list) {
                JSONObject o = new JSONObject();
                o.put("otp", e.otp);
                o.put("clientName", e.clientName);
                o.put("formRef", e.formRef);
                o.put("timestampMs", e.timestampMs);
                o.put("emailUid", e.emailUid);
                arr.put(o);
            }
        } catch (Exception ignored) {
        }
        prefs.edit().putString(KEY_HISTORY, arr.toString()).apply();
    }
}
