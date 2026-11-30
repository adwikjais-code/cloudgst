package com.adwik.gstotp;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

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

    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "gst_otp_app_pass_aes_v1";
    private static final String ENC_PREFIX = "enc:v1:";
    private static final int GCM_IV_LEN = 12;
    private static final int GCM_TAG_BITS = 128;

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
        String stored = prefs.getString(KEY_APP_PASS, "");
        if (stored == null || stored.isEmpty()) return "";
        if (stored.startsWith(ENC_PREFIX)) {
            String plain = decryptPassword(stored.substring(ENC_PREFIX.length()));
            return plain.replaceAll("\\s+", "");
        }
        // Seamless upgrade from v1.3 plaintext preference -> encrypt at rest in-place
        String clean = stored.replaceAll("\\s+", "");
        if (!clean.isEmpty()) {
            String encrypted = encryptPassword(clean);
            if (encrypted != null) {
                prefs.edit().putString(KEY_APP_PASS, ENC_PREFIX + encrypted).apply();
            }
        }
        return clean;
    }

    public void saveCredentials(String email, String appPassword) {
        String cleanEmail = email == null ? "" : email.trim();
        String cleanPass = appPassword == null ? "" : appPassword.replaceAll("\\s+", "");
        String oldEmail = getEmail();
        String toStore = cleanPass;
        if (!cleanPass.isEmpty()) {
            String encrypted = encryptPassword(cleanPass);
            if (encrypted != null) {
                toStore = ENC_PREFIX + encrypted;
            }
        }
        SharedPreferences.Editor ed = prefs.edit()
                .putString(KEY_EMAIL, cleanEmail)
                .putString(KEY_APP_PASS, toStore);
        if (!cleanEmail.equalsIgnoreCase(oldEmail)) {
            ed.putLong(KEY_LAST_UID, 0L);
        }
        ed.apply();
    }

    private static SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private static String encryptPassword(String plaintext) {
        try {
            SecretKey key = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(ct, 0, combined, iv.length, ct.length);
            return Base64.encodeToString(combined, Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    private static String decryptPassword(String base64Payload) {
        try {
            byte[] combined = Base64.decode(base64Payload, Base64.NO_WRAP);
            if (combined.length <= GCM_IV_LEN) return "";
            byte[] iv = new byte[GCM_IV_LEN];
            byte[] ct = new byte[combined.length - GCM_IV_LEN];
            System.arraycopy(combined, 0, iv, 0, GCM_IV_LEN);
            System.arraycopy(combined, GCM_IV_LEN, ct, 0, ct.length);
            SecretKey key = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plain = cipher.doFinal(ct);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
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
