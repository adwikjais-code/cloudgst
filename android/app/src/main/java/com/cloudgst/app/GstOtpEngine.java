package com.cloudgst.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * CloudGST Android Built-in Turbo GST OTP Engine (Zero external dependencies).
 *
 * Parity with CloudGST iPad v6.3.30:
 *  - Android Keystore AES-256-GCM encrypted Gmail App Password
 *  - Native TLS IMAP IDLE socket (TCP_NODELAY + SO_KEEPALIVE)
 *  - Single-Packet 8 KB Fetch (UID FETCH <next>:* (UID INTERNALDATE BODY.PEEK[]<0.8192>))
 *  - Turbo Burst (1.5s micro-sync for 25s when user taps FILE WITH EVC / GENERATE OTP / RESEND OTP)
 *  - Silent wakeAndCheckNewMail() on foreground resume (zero repeat old OTP toast/clipboard!)
 *  - Strict 10-minute freshness cutoff across all scan modes + isNew-only dispatch
 *  - Custom Gmail folder/label support with INBOX fallback
 */
public final class GstOtpEngine {

    private static final String TAG = "CloudGstOtp";
    private static final long OTP_FRESHNESS_MS = 10L * 60L * 1000L; // 10 minutes (GST OTP validity)

    public static final String CHANNEL_OTP_ALERTS = "cloudgst_otp_alerts";
    public static final String CHANNEL_OTP_STATUS = "cloudgst_otp_status";
    public static final int NOTIF_STATUS_ID = 9101;

    private static volatile boolean appInForeground = false;

    public static void setAppForeground(boolean fg) {
        appInForeground = fg;
    }

    public static boolean isAppForeground() {
        return appInForeground;
    }

    // ==================== Data Models ====================

    public static final class OtpEntry {
        public final String otp;
        public final String clientName;
        public final String formRef;
        public final long timestampMs;
        public final long emailUid;

        public OtpEntry(String otp, String clientName, String formRef, long timestampMs, long emailUid) {
            this.otp = otp == null ? "" : otp;
            this.clientName = (clientName == null || clientName.trim().isEmpty()) ? "GST Taxpayer" : clientName.trim();
            this.formRef = (formRef == null || formRef.trim().isEmpty()) ? "GST EVC OTP" : formRef.trim();
            this.timestampMs = timestampMs;
            this.emailUid = emailUid;
        }

        public JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("otp", otp);
                o.put("clientName", clientName);
                o.put("formRef", formRef);
                o.put("timestampMs", timestampMs);
                o.put("emailUid", emailUid);
            } catch (Exception ignored) { }
            return o;
        }

        public static OtpEntry fromJson(JSONObject o) {
            if (o == null) return null;
            String otp = o.optString("otp", "");
            if (otp.isEmpty()) return null;
            return new OtpEntry(
                    otp,
                    o.optString("clientName", "GST Taxpayer"),
                    o.optString("formRef", "GST EVC OTP"),
                    o.optLong("timestampMs", 0L),
                    o.optLong("emailUid", 0L)
            );
        }
    }

    public interface OtpArrivalListener {
        void onOtpArrived(OtpEntry entry);
    }

    public interface OtpStateListener {
        void onOtpStateChanged(String status, boolean running);
    }

    public interface CheckCallback {
        void onCheckDone(int newHits);
    }

    // ==================== Encrypted Persistent Store ====================

    public static final class OtpStore {
        private static final String PREFS = "cloudgst_otp_prefs";
        private static final String KEY_EMAIL = "email";
        private static final String KEY_PASS = "app_password";
        private static final String KEY_ENABLED = "enabled";
        private static final String KEY_AUTO_FILL = "auto_fill";
        private static final String KEY_AUTO_COPY = "auto_copy";
        private static final String KEY_MAILBOX = "mailbox";
        private static final String KEY_LAST_UID = "last_seen_uid";
        private static final String KEY_HISTORY = "history_json";
        private static final String KEYSTORE_ALIAS = "cloudgst_otp_aes_key";
        private static final String ENC_PREFIX = "enc:v1:";
        private static final int MAX_HISTORY = 20;

        private static volatile OtpStore instance;

        private final Context appCtx;
        private final SharedPreferences prefs;
        private final Object lock = new Object();
        private volatile String status = "Stopped";

        private OtpStore(Context ctx) {
            this.appCtx = ctx.getApplicationContext();
            this.prefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            if (!prefs.contains(KEY_AUTO_FILL)) {
                prefs.edit().putBoolean(KEY_AUTO_FILL, true).apply();
            }
            if (!prefs.contains(KEY_AUTO_COPY)) {
                prefs.edit().putBoolean(KEY_AUTO_COPY, true).apply();
            }
            if (isServiceEnabled() && hasCredentials()) {
                status = "Ready";
            } else {
                status = "Stopped";
            }
        }

        public static OtpStore get(Context ctx) {
            if (instance == null) {
                synchronized (OtpStore.class) {
                    if (instance == null) {
                        instance = new OtpStore(ctx);
                    }
                }
            }
            return instance;
        }

        public String getStatus() {
            return status;
        }

        public void setStatus(String s) {
            this.status = s == null ? "" : s;
            ImapMonitor.get(appCtx).notifyStateChanged();
        }

        public String getEmail() {
            return prefs.getString(KEY_EMAIL, "").trim();
        }

        public String getAppPassword() {
            String raw = prefs.getString(KEY_PASS, "");
            if (raw == null || raw.isEmpty()) return "";
            String plain;
            if (raw.startsWith(ENC_PREFIX)) {
                plain = decryptPassword(raw.substring(ENC_PREFIX.length()));
            } else {
                plain = raw;
                // Seamless upgrade to Keystore-encrypted storage
                String enc = encryptPassword(plain);
                if (enc != null) {
                    prefs.edit().putString(KEY_PASS, ENC_PREFIX + enc).apply();
                }
            }
            return plain == null ? "" : plain.replaceAll("\\s+", "");
        }

        public boolean hasCredentials() {
            return !getEmail().isEmpty() && getAppPassword().length() >= 16;
        }

        public boolean isServiceEnabled() {
            return prefs.getBoolean(KEY_ENABLED, false);
        }

        public void setServiceEnabled(boolean enabled) {
            prefs.edit().putBoolean(KEY_ENABLED, enabled).apply();
            ImapMonitor.get(appCtx).notifyStateChanged();
        }

        public boolean isAutoFillEnabled() {
            return prefs.getBoolean(KEY_AUTO_FILL, true);
        }

        public void setAutoFillEnabled(boolean enabled) {
            prefs.edit().putBoolean(KEY_AUTO_FILL, enabled).apply();
        }

        public boolean isAutoCopyEnabled() {
            return prefs.getBoolean(KEY_AUTO_COPY, true);
        }

        public void setAutoCopyEnabled(boolean enabled) {
            prefs.edit().putBoolean(KEY_AUTO_COPY, enabled).apply();
        }

        public String getMailbox() {
            String raw = prefs.getString(KEY_MAILBOX, "INBOX").trim();
            return raw.isEmpty() ? "INBOX" : raw;
        }

        public void setMailbox(String rawMailbox) {
            String clean = rawMailbox == null ? "" : rawMailbox.trim();
            String target = clean.isEmpty() ? "INBOX" : clean;
            String old = getMailbox();
            SharedPreferences.Editor ed = prefs.edit().putString(KEY_MAILBOX, target);
            if (!target.equalsIgnoreCase(old)) {
                ed.putLong(KEY_LAST_UID, 0L);
            }
            ed.apply();
        }

        public long getLastSeenUid() {
            return prefs.getLong(KEY_LAST_UID, 0L);
        }

        public void setLastSeenUid(long uid) {
            prefs.edit().putLong(KEY_LAST_UID, uid).apply();
        }

        public void saveCredentials(String rawEmail, String rawPass) {
            String cleanEmail = rawEmail == null ? "" : rawEmail.trim();
            String cleanPass = rawPass == null ? "" : rawPass.replaceAll("\\s+", "");
            String oldEmail = getEmail();
            String storedPass = cleanPass;
            if (!cleanPass.isEmpty()) {
                String enc = encryptPassword(cleanPass);
                if (enc != null) {
                    storedPass = ENC_PREFIX + enc;
                }
            }
            SharedPreferences.Editor ed = prefs.edit()
                    .putString(KEY_EMAIL, cleanEmail)
                    .putString(KEY_PASS, storedPass);
            if (!cleanEmail.equalsIgnoreCase(oldEmail)) {
                ed.putLong(KEY_LAST_UID, 0L);
            }
            ed.apply();
            ImapMonitor.get(appCtx).notifyStateChanged();
        }

        public List<OtpEntry> getHistory() {
            synchronized (lock) {
                return loadHistoryUnlocked();
            }
        }

        public OtpEntry getLatestFreshOtp() {
            List<OtpEntry> list = getHistory();
            if (list.isEmpty()) return null;
            OtpEntry first = list.get(0);
            long ageMs = System.currentTimeMillis() - first.timestampMs;
            return ageMs < OTP_FRESHNESS_MS ? first : null;
        }

        public boolean addOtpIfNew(OtpEntry entry) {
            synchronized (lock) {
                List<OtpEntry> list = loadHistoryUnlocked();
                for (OtpEntry existing : list) {
                    if (entry.emailUid > 0 && existing.emailUid == entry.emailUid) {
                        return false;
                    }
                    if (existing.otp.equals(entry.otp)
                            && Math.abs(existing.timestampMs - entry.timestampMs) < 120_000L) {
                        return false;
                    }
                }
                list.add(0, entry);
                if (list.size() > MAX_HISTORY) {
                    list = new ArrayList<>(list.subList(0, MAX_HISTORY));
                }
                saveHistoryUnlocked(list);
            }
            ImapMonitor.get(appCtx).notifyStateChanged();
            return true;
        }

        public void clearHistory() {
            synchronized (lock) {
                saveHistoryUnlocked(new ArrayList<>());
            }
            ImapMonitor.get(appCtx).notifyStateChanged();
        }

        private List<OtpEntry> loadHistoryUnlocked() {
            List<OtpEntry> out = new ArrayList<>();
            String raw = prefs.getString(KEY_HISTORY, "[]");
            try {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    OtpEntry e = OtpEntry.fromJson(arr.optJSONObject(i));
                    if (e != null) out.add(e);
                }
            } catch (Exception ignored) { }
            return out;
        }

        private void saveHistoryUnlocked(List<OtpEntry> list) {
            JSONArray arr = new JSONArray();
            for (OtpEntry e : list) {
                arr.put(e.toJson());
            }
            prefs.edit().putString(KEY_HISTORY, arr.toString()).apply();
        }

        private SecretKey getOrCreateKey() {
            try {
                KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                ks.load(null);
                if (ks.containsAlias(KEYSTORE_ALIAS)) {
                    KeyStore.Entry entry = ks.getEntry(KEYSTORE_ALIAS, null);
                    if (entry instanceof KeyStore.SecretKeyEntry) {
                        return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
                    }
                }
                KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
                kg.init(new KeyGenParameterSpec.Builder(
                        KEYSTORE_ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build());
                return kg.generateKey();
            } catch (Throwable t) {
                Log.w(TAG, "Keystore key unavailable: " + t.getMessage());
                return null;
            }
        }

        private String encryptPassword(String plain) {
            try {
                SecretKey key = getOrCreateKey();
                if (key == null) return null;
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key);
                byte[] iv = cipher.getIV();
                byte[] ct = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
                byte[] combined = new byte[1 + iv.length + ct.length];
                combined[0] = (byte) iv.length;
                System.arraycopy(iv, 0, combined, 1, iv.length);
                System.arraycopy(ct, 0, combined, 1 + iv.length, ct.length);
                return Base64.encodeToString(combined, Base64.NO_WRAP);
            } catch (Throwable t) {
                return null;
            }
        }

        private String decryptPassword(String b64) {
            try {
                SecretKey key = getOrCreateKey();
                if (key == null) return "";
                byte[] combined = Base64.decode(b64, Base64.DEFAULT);
                if (combined.length < 14) return "";
                int ivLen = combined[0] & 0xFF;
                if (ivLen < 12 || 1 + ivLen >= combined.length) return "";
                byte[] iv = new byte[ivLen];
                System.arraycopy(combined, 1, iv, 0, ivLen);
                byte[] ct = new byte[combined.length - 1 - ivLen];
                System.arraycopy(combined, 1 + ivLen, ct, 0, ct.length);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                byte[] plain = cipher.doFinal(ct);
                return new String(plain, StandardCharsets.UTF_8);
            } catch (Throwable t) {
                return "";
            }
        }
    }

    // ==================== Notifications & Auto-Copy ====================

    public static final class OtpNotifier {
        private static final AtomicInteger alertNotifSeq = new AtomicInteger(9200);

        public static void ensureChannels(Context ctx) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            NotificationChannel alertCh = new NotificationChannel(
                    CHANNEL_OTP_ALERTS,
                    "GST OTP Alerts",
                    NotificationManager.IMPORTANCE_HIGH
            );
            alertCh.setDescription("Instant heads-up alerts for incoming GST Portal OTPs");
            alertCh.enableVibration(true);
            nm.createNotificationChannel(alertCh);

            NotificationChannel statusCh = new NotificationChannel(
                    CHANNEL_OTP_STATUS,
                    "GST OTP Listener Status",
                    NotificationManager.IMPORTANCE_LOW
            );
            statusCh.setDescription("Background Gmail listener status");
            statusCh.setSound(null, null);
            nm.createNotificationChannel(statusCh);
        }

        public static void copyToClipboard(Context ctx, String otp) {
            try {
                ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("GST OTP", otp));
                }
            } catch (Throwable ignored) { }
        }

        public static void dispatchOtpArrival(Context ctx, OtpEntry entry) {
            Context appCtx = ctx.getApplicationContext();
            ensureChannels(appCtx);
            OtpStore store = OtpStore.get(appCtx);
            boolean autoCopy = store.isAutoCopyEnabled();
            boolean copiedNow = false;

            if (autoCopy && (isAppForeground() || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q)) {
                new Handler(Looper.getMainLooper()).post(() -> copyToClipboard(appCtx, entry.otp));
                copiedNow = true;
            }

            // Notify active UI listeners (MainActivity toast + PortalLoginActivity auto-fill!)
            ImapMonitor.get(appCtx).notifyOtpArrived(entry);

            // Post heads-up Android notification with 1-tap "Copy OTP" action
            try {
                NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;

                Intent copyIntent = new Intent(appCtx, GstOtpCopyReceiver.class);
                copyIntent.putExtra("otp", entry.otp);
                int reqCode = alertNotifSeq.incrementAndGet();
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
                PendingIntent copyPi = PendingIntent.getBroadcast(appCtx, reqCode, copyIntent, piFlags);

                Intent openIntent = new Intent(appCtx, MainActivity.class);
                openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent openPi = PendingIntent.getActivity(appCtx, reqCode + 1, openIntent, piFlags);

                String body = entry.formRef + (copiedNow ? " · Auto-copied" : " · Tap Copy OTP")
                        + "\nValid for 10 minutes";
                Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);

                NotificationCompat.Builder nb = new NotificationCompat.Builder(appCtx, CHANNEL_OTP_ALERTS)
                        .setSmallIcon(R.mipmap.ic_launcher)
                        .setContentTitle(entry.otp + "  •  " + entry.clientName)
                        .setContentText(entry.formRef + (copiedNow ? " · Auto-copied" : " · Tap Copy"))
                        .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                        .setPriority(NotificationCompat.PRIORITY_HIGH)
                        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                        .setAutoCancel(true)
                        .setSound(sound)
                        .setContentIntent(openPi)
                        .addAction(0, "Copy OTP", copyPi);

                nm.notify(reqCode, nb.build());
            } catch (Throwable ignored) { }
        }
    }

    // ==================== MIME & GST OTP Regex Parser ====================

    public static final class ParsedOtp {
        public final String otp;
        public final String clientName;
        public final String formRef;

        public ParsedOtp(String otp, String clientName, String formRef) {
            this.otp = otp;
            this.clientName = clientName;
            this.formRef = formRef;
        }
    }

    public static final class OtpParser {
        private static final Pattern P_EVC_EXACT = Pattern.compile(
                "Electronic\\s+Verification.{0,60}?Form\\s+is\\s*[:\\-]?\\s*([A-Za-z0-9]{6})\\b",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
        private static final Pattern P_OTP_GENERAL = Pattern.compile(
                "(?:One\\s+Time\\s+Password\\s*(?:\\(OTP\\))?|EVC\\s*OTP|Email\\s*OTP|Verification\\s*Code|\\bOTP\\b).{0,120}?\\bis\\s*[:\\-]?\\s*([A-Za-z0-9]{6})\\b",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
        private static final Pattern P_OTP_COLON = Pattern.compile(
                "(?:\\bOTP\\b|Verification\\s*Code|One\\s+Time\\s+Password(?:\\s*\\(OTP\\))?)\\s*[:\\-]\\s*([A-Za-z0-9]{6})\\b",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
        private static final Pattern P_OTP_REVERSE = Pattern.compile(
                "\\b([A-Za-z0-9]{6})\\s+is\\s+(?:your|the)\\s+(?:One\\s+Time\\s+Password|OTP|EVC)",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
        private static final Pattern P_CLIENT_NEXT_LINE = Pattern.compile(
                "Dear\\s+Sir/Madam\\s*,?\\s*[\\r\\n]+\\s*([^\\r\\n,]{2,60})",
                Pattern.CASE_INSENSITIVE);
        private static final Pattern P_CLIENT_SAME_LINE = Pattern.compile(
                "Dear\\s+(?!Sir/Madam|Applicant|Taxpayer|User)([^\\r\\n,]{2,60})",
                Pattern.CASE_INSENSITIVE);
        private static final Pattern P_FORM_CODE = Pattern.compile(
                "\\b((?:GST\\s+)?(?:REG|RFD|DRC|CMP|ITC|PMT|TRAN|PCT|ADT|APL|ASMT|SPL)-\\d+[A-Z]?|GSTR-\\d+[A-Z]?)\\b",
                Pattern.CASE_INSENSITIVE);
        private static final Pattern P_REF_LINE = Pattern.compile(
                "in\\s+reference\\s+to\\s+(?:the\\s+)?([^.\\r\\n]{4,70})",
                Pattern.CASE_INSENSITIVE);
        private static final Pattern P_RFC2047 = Pattern.compile("=\\?([^?]+)\\?([BbQq])\\?([^?]+)\\?=");
        private static final Pattern P_BOUNDARY = Pattern.compile("boundary=\"?([^\"\\s;]+)\"?", Pattern.CASE_INSENSITIVE);

        private static final Set<String> COMMON_WORDS = new HashSet<>();
        static {
            Collections.addAll(COMMON_WORDS,
                    "PLEASE", "REGARD", "SYSTEM", "NUMBER", "PORTAL", "VALIDA", "VERIFY", "ONLINE",
                    "HEREBY", "ISSUED", "RETURN", "FILING", "ACCESS", "SUBMIT", "ACTIVE", "STATUS",
                    "FACADE", "DECADE", "DEFACE", "EFFACE", "BEADED", "CABBED", "DABBED", "ACCEDE",
                    "DEEDED", "FEEDED", "BEEFED", "BADDED");
        }

        public static boolean isLikelyGstOtpEmail(String from, String subject) {
            String f = from == null ? "" : from.toLowerCase(Locale.US);
            String s = subject == null ? "" : subject.toLowerCase(Locale.US);

            boolean fromGst = f.contains("gst.gov.in")
                    || f.contains("gstn")
                    || f.contains("donotreply")
                    || f.contains("noreply")
                    || f.contains("no-reply");

            boolean otpSubject = s.contains("otp")
                    || s.contains("one time password")
                    || s.contains("evc")
                    || s.contains("verification")
                    || s.contains("validation");

            boolean gstSubject = s.contains("gst") || s.contains("evc") || s.contains("gstr");
            return (fromGst && otpSubject) || (gstSubject && otpSubject);
        }

        public static Map<String, String> parseHeaders(String raw) {
            Map<String, String> map = new HashMap<>();
            if (raw == null || raw.isEmpty()) return map;
            String unfolded = raw.replace("\r\n", "\n").replaceAll("\n[ \t]+", " ");
            for (String line : unfolded.split("\n")) {
                int idx = line.indexOf(':');
                if (idx <= 0) continue;
                String key = line.substring(0, idx).trim().toLowerCase(Locale.US);
                String val = line.substring(idx + 1).trim();
                map.put(key, decodeRfc2047(val));
            }
            return map;
        }

        private static String decodeRfc2047(String input) {
            if (input == null || !input.contains("=?")) return input == null ? "" : input;
            Matcher m = P_RFC2047.matcher(input);
            StringBuffer sb = new StringBuffer();
            while (m.find()) {
                String enc = m.group(2).toUpperCase(Locale.US);
                String payload = m.group(3);
                String decoded = null;
                try {
                    if ("B".equals(enc)) {
                        byte[] data = Base64.decode(payload, Base64.DEFAULT);
                        decoded = new String(data, StandardCharsets.UTF_8);
                    } else if ("Q".equals(enc)) {
                        decoded = decodeQuotedPrintable(payload.replace('_', ' '));
                    }
                } catch (Throwable ignored) { }
                m.appendReplacement(sb, Matcher.quoteReplacement(decoded != null ? decoded : m.group(0)));
            }
            m.appendTail(sb);
            return sb.toString();
        }

        public static String extractBodyFromRawMime(String raw) {
            if (raw == null || raw.isEmpty()) return "";
            String normalized = raw.replace("\r\n", "\n");
            int split = normalized.indexOf("\n\n");
            if (split < 0) return normalized;
            String headerBlock = normalized.substring(0, split);
            String bodyBlock = normalized.substring(split + 2);
            Map<String, String> headers = parseHeaders(headerBlock);
            String contentType = headers.containsKey("content-type") ? headers.get("content-type") : "text/plain";
            String encoding = headers.containsKey("content-transfer-encoding")
                    ? headers.get("content-transfer-encoding").toLowerCase(Locale.US) : "";

            if (contentType != null && contentType.toLowerCase(Locale.US).contains("multipart/")) {
                Matcher bm = P_BOUNDARY.matcher(contentType);
                if (bm.find()) {
                    String delimiter = "--" + bm.group(1);
                    String[] parts = bodyBlock.split(Pattern.quote(delimiter));
                    String htmlFallback = "";
                    for (int i = 1; i < parts.length; i++) {
                        String part = parts[i];
                        if (part.startsWith("--")) break;
                        String trimmed = part.startsWith("\n") ? part.substring(1) : part;
                        int pSplit = trimmed.indexOf("\n\n");
                        if (pSplit < 0) continue;
                        Map<String, String> pHeaders = parseHeaders(trimmed.substring(0, pSplit));
                        String pBodyRaw = trimmed.substring(pSplit + 2);
                        String pType = (pHeaders.containsKey("content-type") ? pHeaders.get("content-type") : "text/plain")
                                .toLowerCase(Locale.US);
                        String pEnc = (pHeaders.containsKey("content-transfer-encoding") ? pHeaders.get("content-transfer-encoding") : "")
                                .toLowerCase(Locale.US);
                        if (pType.contains("multipart/")) {
                            String nested = extractBodyFromRawMime(trimmed);
                            if (!nested.isEmpty()) return nested;
                        } else if (pType.contains("text/plain")) {
                            return decodeBody(pBodyRaw, pEnc);
                        } else if (pType.contains("text/html")) {
                            htmlFallback = decodeBody(pBodyRaw, pEnc);
                        }
                    }
                    return htmlFallback;
                }
            }
            return decodeBody(bodyBlock, encoding);
        }

        private static String decodeBody(String body, String encoding) {
            if (body == null) return "";
            if (encoding.contains("base64")) {
                String clean = body.replaceAll("\\s+", "");
                try {
                    return new String(Base64.decode(clean, Base64.DEFAULT), StandardCharsets.UTF_8);
                } catch (Throwable ignored) { }
                // Handle single-packet <0.8192> truncation mid-quantum
                int aligned = (clean.length() / 4) * 4;
                if (aligned >= 4) {
                    try {
                        return new String(Base64.decode(clean.substring(0, aligned), Base64.DEFAULT), StandardCharsets.UTF_8);
                    } catch (Throwable ignored) { }
                }
            } else if (encoding.contains("quoted-printable")) {
                return decodeQuotedPrintable(body);
            }
            return body;
        }

        private static String decodeQuotedPrintable(String input) {
            String joined = input.replace("=\r\n", "").replace("=\n", "");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] bytes = joined.getBytes(StandardCharsets.ISO_8859_1);
            int i = 0;
            while (i < bytes.length) {
                if (bytes[i] == '=' && i + 2 < bytes.length) {
                    int hi = Character.digit((char) bytes[i + 1], 16);
                    int lo = Character.digit((char) bytes[i + 2], 16);
                    if (hi >= 0 && lo >= 0) {
                        out.write((hi << 4) | lo);
                        i += 3;
                        continue;
                    }
                }
                out.write(bytes[i++]);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }

        public static String stripHtml(String raw) {
            if (raw == null) return "";
            String text = raw;
            text = text.replaceAll("(?is)<style[^>]*>.*?</style>", " ");
            text = text.replaceAll("(?is)<script[^>]*>.*?</script>", " ");
            text = text.replaceAll("(?i)<br\\s*/?>", "\n");
            text = text.replaceAll("(?i)</p>|</div>|</tr>|</li>", "\n");
            text = text.replaceAll("<[^>]+>", " ");
            text = text.replace("&nbsp;", " ")
                    .replace("&amp;", "&")
                    .replace("&lt;", "<")
                    .replace("&gt;", ">")
                    .replace("&quot;", "\"")
                    .replace("&#39;", "'");
            return text.replaceAll("[ \\t\\x0B\\f]+", " ").trim();
        }

        public static ParsedOtp parse(String from, String subject, String bodyText) {
            if (bodyText == null || bodyText.trim().isEmpty()) return null;
            String clean = stripHtml(bodyText.trim());
            String combinedLower = ((from == null ? "" : from) + " " + (subject == null ? "" : subject) + " " + clean)
                    .toLowerCase(Locale.US);
            if (!combinedLower.contains("gst")
                    && !combinedLower.contains("evc")
                    && !combinedLower.contains("goods and services tax")
                    && !combinedLower.contains("electronic verification")) {
                return null;
            }
            String otp = matchOtp(P_EVC_EXACT, clean);
            if (otp == null) otp = matchOtp(P_OTP_GENERAL, clean);
            if (otp == null) otp = matchOtp(P_OTP_COLON, clean);
            if (otp == null) otp = matchOtp(P_OTP_REVERSE, clean);
            if (otp == null) return null;

            String clientName = extractClientName(clean);
            String formRef = extractFormRef(subject, clean);
            return new ParsedOtp(otp.toUpperCase(Locale.US), clientName, formRef);
        }

        private static String matchOtp(Pattern p, String text) {
            Matcher m = p.matcher(text);
            while (m.find()) {
                String candidate = m.group(1);
                if (isValidOtpCandidate(candidate)) {
                    return candidate;
                }
            }
            return null;
        }

        private static boolean isValidOtpCandidate(String candidate) {
            if (candidate == null || candidate.length() != 6) return false;
            String up = candidate.toUpperCase(Locale.US);
            if (COMMON_WORDS.contains(up)) return false;
            boolean hasDigit = false;
            boolean allUpperHex = true;
            for (int i = 0; i < candidate.length(); i++) {
                char c = candidate.charAt(i);
                if (c >= '0' && c <= '9') hasDigit = true;
                if (!(c >= 'A' && c <= 'F')) allUpperHex = false;
            }
            return hasDigit || allUpperHex;
        }

        private static String extractClientName(String text) {
            Matcher m1 = P_CLIENT_NEXT_LINE.matcher(text);
            if (m1.find()) {
                String n = cleanName(m1.group(1));
                if (!n.isEmpty()) return n;
            }
            Matcher m2 = P_CLIENT_SAME_LINE.matcher(text);
            if (m2.find()) {
                String n = cleanName(m2.group(1));
                if (!n.isEmpty()) return n;
            }
            return "GST Taxpayer";
        }

        private static String cleanName(String raw) {
            if (raw == null) return "";
            String n = raw.replaceAll("[,.:]+$", "").trim();
            if (n.length() < 2) return "";
            String lower = n.toLowerCase(Locale.US);
            if (lower.startsWith("this mail")
                    || lower.startsWith("this email")
                    || lower.startsWith("your ")
                    || lower.startsWith("thank you")
                    || lower.startsWith("thanks")
                    || lower.startsWith("greetings")
                    || lower.startsWith("please ")
                    || lower.startsWith("we have")
                    || lower.startsWith("with reference")
                    || lower.startsWith("in reference")
                    || lower.startsWith("otp ")
                    || lower.startsWith("one time password")
                    || lower.contains("applicant")
                    || lower.contains("taxpayer")
                    || lower.contains("electronic verification")
                    || lower.contains("one time password")) {
                return "";
            }
            return n;
        }

        private static String extractFormRef(String subject, String text) {
            Matcher mForm = P_FORM_CODE.matcher(text);
            if (mForm.find()) {
                return mForm.group(1).toUpperCase(Locale.US).replaceAll("\\s+", " ");
            }
            Matcher mRef = P_REF_LINE.matcher(text);
            if (mRef.find()) {
                String ref = mRef.group(1).trim();
                return ref.length() > 36 ? ref.substring(0, 36) + "…" : ref;
            }
            String s = subject == null ? "" : subject.trim();
            if (!s.isEmpty()) {
                String low = s.toLowerCase(Locale.US);
                if (low.contains("evc")) return "EVC Signature";
                if (low.contains("validation")) return "Email Validation OTP";
                return s.length() > 36 ? s.substring(0, 36) + "…" : s;
            }
            return "GST EVC OTP";
        }
    }

    // ==================== Native TLS IMAP IDLE Monitor ====================

    private static final class AuthFailedException extends IOException {
        AuthFailedException(String msg) { super(msg); }
    }

    private static final class ImapSocket {
        private final SSLSocket socket;
        private final BufferedInputStream in;
        private final OutputStream out;

        ImapSocket(String host, int port) throws IOException {
            SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
            SSLSocket s = (SSLSocket) factory.createSocket();
            s.connect(new InetSocketAddress(host, port), 12_000);
            s.setTcpNoDelay(true);
            s.setKeepAlive(true);
            s.setSoTimeout(12_000);
            s.startHandshake();
            this.socket = s;
            this.in = new BufferedInputStream(s.getInputStream(), 16384);
            this.out = s.getOutputStream();
        }

        synchronized void send(String text) throws IOException {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.flush();
        }

        String readLine(int timeoutMs) throws IOException {
            socket.setSoTimeout(Math.max(100, timeoutMs));
            ByteArrayOutputStream baos = new ByteArrayOutputStream(128);
            int prev = -1;
            while (true) {
                int b = in.read();
                if (b < 0) {
                    if (baos.size() == 0) throw new EOFException("IMAP socket closed");
                    break;
                }
                if (b == '\n' && prev == '\r') {
                    byte[] arr = baos.toByteArray();
                    int len = Math.max(0, arr.length - 1); // strip trailing \r
                    return new String(arr, 0, len, StandardCharsets.UTF_8);
                }
                baos.write(b);
                prev = b;
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        }

        byte[] readExact(int count, int timeoutMs) throws IOException {
            socket.setSoTimeout(Math.max(1000, timeoutMs));
            byte[] buf = new byte[count];
            int offset = 0;
            while (offset < count) {
                int n = in.read(buf, offset, count - offset);
                if (n < 0) throw new EOFException("IMAP EOF reading literal");
                offset += n;
            }
            return buf;
        }

        void close() {
            try { socket.close(); } catch (Throwable ignored) { }
        }
    }

    private static final class FetchItem {
        final long uid;
        final Date internalDate;
        final String literal;

        FetchItem(long uid, Date internalDate, String literal) {
            this.uid = uid;
            this.internalDate = internalDate;
            this.literal = literal;
        }
    }

    public static final class ImapMonitor {
        private static volatile ImapMonitor instance;

        private final Context appCtx;
        private final OtpStore store;
        private final Handler mainHandler = new Handler(Looper.getMainLooper());
        private final CopyOnWriteArrayList<OtpArrivalListener> arrivalListeners = new CopyOnWriteArrayList<>();
        private final CopyOnWriteArrayList<OtpStateListener> stateListeners = new CopyOnWriteArrayList<>();

        private final Object stateLock = new Object();
        private final AtomicLong sessionGen = new AtomicLong(0);
        private final AtomicInteger tagCounter = new AtomicInteger(0);
        private volatile boolean running = false;
        private volatile boolean pausedForScreenOff = false;
        private volatile ImapSocket activeSocket = null;
        private boolean inIdle = false;
        private boolean idleDoneSent = false;
        private boolean manualCheckPending = false;
        private boolean silentSyncPending = false;
        private final List<CheckCallback> manualCallbacks = new ArrayList<>();
        private long turboBurstUntilMs = 0L;

        private static final long IDLE_WINDOW_TURBO_MS = 1_500L;
        private static final long IDLE_WINDOW_FOREGROUND_MS = 240_000L; // 4 min while CloudGST is open
        private static final long IDLE_WINDOW_MINIMIZED_MS = 840_000L;  // 14 min while minimized (33x fewer radio wakeups!)

        private ImapMonitor(Context ctx) {
            this.appCtx = ctx.getApplicationContext();
            this.store = OtpStore.get(appCtx);
        }

        public static ImapMonitor get(Context ctx) {
            if (instance == null) {
                synchronized (ImapMonitor.class) {
                    if (instance == null) {
                        instance = new ImapMonitor(ctx);
                    }
                }
            }
            return instance;
        }

        public void addArrivalListener(OtpArrivalListener l) {
            if (l != null && !arrivalListeners.contains(l)) arrivalListeners.add(l);
        }

        public void removeArrivalListener(OtpArrivalListener l) {
            arrivalListeners.remove(l);
        }

        public void addStateListener(OtpStateListener l) {
            if (l != null && !stateListeners.contains(l)) stateListeners.add(l);
        }

        public void removeStateListener(OtpStateListener l) {
            stateListeners.remove(l);
        }

        void notifyOtpArrived(OtpEntry entry) {
            mainHandler.post(() -> {
                for (OtpArrivalListener l : arrivalListeners) {
                    try { l.onOtpArrived(entry); } catch (Throwable ignored) { }
                }
            });
        }

        void notifyStateChanged() {
            String st = store.getStatus();
            boolean r = running;
            mainHandler.post(() -> {
                for (OtpStateListener l : stateListeners) {
                    try { l.onOtpStateChanged(st, r); } catch (Throwable ignored) { }
                }
            });
            try { GstOtpService.updateNotificationIfRunning(appCtx, st); } catch (Throwable ignored) { }
        }

        public boolean isListening() {
            return store.getStatus().startsWith("Listening");
        }

        public boolean isRunning() {
            return running;
        }

        public void startIfEnabled() {
            if (!store.isServiceEnabled() || !store.hasCredentials()) return;
            boolean already;
            synchronized (stateLock) {
                already = running;
            }
            if (!already) {
                start();
            }
        }

        public void start() {
            store.setServiceEnabled(true);
            final long myGen;
            final ImapSocket oldSock;
            synchronized (stateLock) {
                myGen = sessionGen.incrementAndGet();
                running = true;
                pausedForScreenOff = false;
                oldSock = activeSocket;
                activeSocket = null;
                inIdle = false;
                idleDoneSent = false;
                silentSyncPending = false;
            }
            if (oldSock != null) {
                new Thread(oldSock::close, "CloudGstOtpCloseOld").start();
            }
            try { GstOtpService.startServiceSafe(appCtx); } catch (Throwable ignored) { }

            Thread t = new Thread(() -> monitorLoop(myGen), "CloudGstOtpWorker-" + myGen);
            t.setDaemon(true);
            t.start();
        }

        public void stop(boolean updateUiStatus) {
            final ImapSocket sock;
            final List<CheckCallback> pending;
            synchronized (stateLock) {
                sessionGen.incrementAndGet();
                running = false;
                pausedForScreenOff = false;
                sock = activeSocket;
                activeSocket = null;
                inIdle = false;
                idleDoneSent = false;
                manualCheckPending = false;
                silentSyncPending = false;
                pending = new ArrayList<>(manualCallbacks);
                manualCallbacks.clear();
            }
            if (sock != null) {
                new Thread(sock::close, "CloudGstOtpClose").start();
            }
            finishCallbacks(0, pending);
            if (updateUiStatus) {
                store.setServiceEnabled(false);
                store.setStatus("Stopped");
                try { GstOtpService.stopServiceSafe(appCtx); } catch (Throwable ignored) { }
            }
        }

        /**
         * Called when CloudGST is closed (Back-exit or swiped from Recents).
         * Stops worker, socket, and foreground service completely (0% battery when closed),
         * while preserving service_enabled=true so OTP auto-starts next time the user opens CloudGST.
         */
        public void stopForAppExit() {
            stop(false);
            store.setStatus("Stopped (App Closed)");
            try { GstOtpService.stopServiceSafe(appCtx); } catch (Throwable ignored) { }
        }

        /**
         * Battery saver: called after phone screen stays OFF for 60s while CloudGST is minimized.
         * Closes the IMAP socket cleanly so zero radio/CPU drain happens while phone sleeps.
         */
        public void pauseForScreenOff() {
            if (isAppForeground()) return;
            if (!store.isServiceEnabled() || !running) return;
            final ImapSocket sock;
            synchronized (stateLock) {
                if (!running) return;
                sessionGen.incrementAndGet();
                running = false;
                pausedForScreenOff = true;
                sock = activeSocket;
                activeSocket = null;
                inIdle = false;
                idleDoneSent = false;
            }
            if (sock != null) {
                new Thread(sock::close, "CloudGstOtpSleep").start();
            }
            store.setStatus("Paused (Screen Off · Battery Saver)");
        }

        /**
         * Auto-resumes silently when screen turns back ON while CloudGST is still open/minimized.
         */
        public void resumeFromScreenOn() {
            if (!store.isServiceEnabled() || !store.hasCredentials()) return;
            if (pausedForScreenOff && !running) {
                pausedForScreenOff = false;
                start();
            }
        }

        /**
         * Triggered when user taps "FILE WITH EVC" / "GENERATE OTP" / "RESEND OTP" in GST Portal.
         * Wakes IDLE immediately and switches to 1.5s micro-sync burst until OTP arrives.
         */
        public void triggerTurboBurst(int seconds) {
            if (!store.isServiceEnabled() || !store.hasCredentials()) return;
            startIfEnabled();
            ImapSocket sockToWake = null;
            synchronized (stateLock) {
                long target = System.currentTimeMillis() + (seconds * 1000L);
                if (target > turboBurstUntilMs) turboBurstUntilMs = target;
                if (inIdle && !idleDoneSent && activeSocket != null) {
                    idleDoneSent = true;
                    sockToWake = activeSocket;
                }
            }
            sendDoneAsync(sockToWake);
        }

        private void clearTurboBurst() {
            synchronized (stateLock) {
                turboBurstUntilMs = 0L;
            }
        }

        /**
         * Silent incremental sync for app foreground resume — checks ONLY genuinely new emails
         * (UID > lastSeenUid within 10 min) without ever re-notifying or re-copying old OTPs.
         */
        public void wakeAndCheckNewMail() {
            if (!store.isServiceEnabled() || !store.hasCredentials()) return;
            ImapSocket sockToWake = null;
            boolean isRun;
            synchronized (stateLock) {
                pausedForScreenOff = false;
                isRun = running;
                if (isRun) {
                    silentSyncPending = true;
                    if (inIdle && !idleDoneSent && activeSocket != null) {
                        idleDoneSent = true;
                        sockToWake = activeSocket;
                    }
                }
            }
            if (isRun) {
                sendDoneAsync(sockToWake);
            } else {
                startIfEnabled();
            }
        }

        public void checkNow(CheckCallback cb) {
            ImapSocket sockToWake = null;
            boolean isRun;
            synchronized (stateLock) {
                isRun = running;
                if (isRun) {
                    manualCheckPending = true;
                    if (cb != null) manualCallbacks.add(cb);
                    if (inIdle && !idleDoneSent && activeSocket != null) {
                        idleDoneSent = true;
                        sockToWake = activeSocket;
                    }
                }
            }
            if (isRun) {
                sendDoneAsync(sockToWake);
            } else {
                new Thread(() -> {
                    int hits = oneShotCheck(true);
                    if (cb != null) {
                        mainHandler.post(() -> cb.onCheckDone(hits));
                    }
                }, "CloudGstOtpOneShot").start();
            }
        }

        private void sendDoneAsync(ImapSocket sock) {
            if (sock == null) return;
            new Thread(() -> {
                try { sock.send("DONE\r\n"); } catch (Throwable ignored) { }
            }, "CloudGstOtpDone").start();
        }

        private void sendIdleDoneIfNeeded(ImapSocket sock) throws IOException {
            boolean need;
            synchronized (stateLock) {
                need = !idleDoneSent;
                if (need) idleDoneSent = true;
            }
            if (need) {
                sock.send("DONE\r\n");
            }
        }

        private void finishCallbacks(int hits, List<CheckCallback> cbs) {
            if (cbs == null || cbs.isEmpty()) return;
            mainHandler.post(() -> {
                for (CheckCallback cb : cbs) {
                    try { cb.onCheckDone(hits); } catch (Throwable ignored) { }
                }
            });
        }

        private boolean isStillRunning(long gen) {
            synchronized (stateLock) {
                return running && sessionGen.get() == gen;
            }
        }

        private String nextTag() {
            return String.format(Locale.US, "A%04d", tagCounter.incrementAndGet());
        }

        public int oneShotCheck(boolean manual) {
            String email = store.getEmail();
            String pass = store.getAppPassword();
            if (email.isEmpty() || pass.isEmpty()) return 0;
            ImapSocket s = null;
            try {
                s = new ImapSocket("imap.gmail.com", 993);
                s.readLine(12_000);
                login(s, email, pass);
                int[] boxInfo = new int[1];
                examineMailbox(s, boxInfo);
                int hits = scanInbox(s, boxInfo[0], manual);
                try { s.send(nextTag() + " LOGOUT\r\n"); } catch (Throwable ignored) { }
                s.close();
                return hits;
            } catch (Throwable t) {
                if (s != null) s.close();
                return 0;
            }
        }

        private void monitorLoop(long gen) {
            int backoffSec = 2;
            while (isStillRunning(gen)) {
                String email = store.getEmail();
                String pass = store.getAppPassword();
                if (email.isEmpty() || pass.isEmpty()) {
                    store.setStatus("Enter Gmail ID & App Password");
                    stop(false);
                    break;
                }

                ImapSocket s = null;
                try {
                    store.setStatus("Connecting to Gmail...");
                    s = new ImapSocket("imap.gmail.com", 993);
                    synchronized (stateLock) {
                        if (!running || sessionGen.get() != gen) {
                            s.close();
                            break;
                        }
                        activeSocket = s;
                    }

                    s.readLine(12_000);
                    login(s, email, pass);
                    int[] existsHolder = new int[1];
                    String activeBox = examineMailbox(s, existsHolder);
                    int exists = existsHolder[0];

                    backoffSec = 2;
                    if (isStillRunning(gen)) {
                        String boxTag = "INBOX".equalsIgnoreCase(activeBox) ? "" : " [" + activeBox + "]";
                        store.setStatus("Listening (Turbo) · " + email + boxTag);
                    }

                    boolean initialManual;
                    List<CheckCallback> initialCbs;
                    synchronized (stateLock) {
                        initialManual = manualCheckPending;
                        manualCheckPending = false;
                        silentSyncPending = false;
                        initialCbs = new ArrayList<>(manualCallbacks);
                        manualCallbacks.clear();
                    }
                    int initHits = scanInbox(s, exists, initialManual);
                    if (initHits > 0) clearTurboBurst();
                    finishCallbacks(initHits, initialCbs);

                    while (isStillRunning(gen)) {
                        String idleTag = nextTag();
                        s.send(idleTag + " IDLE\r\n");
                        String cont = s.readLine(10_000);
                        if (!cont.startsWith("+")) {
                            throw new IOException("IDLE rejected: " + cont);
                        }

                        boolean burstActive;
                        synchronized (stateLock) {
                            inIdle = true;
                            idleDoneSent = false;
                            burstActive = System.currentTimeMillis() < turboBurstUntilMs;
                        }

                        long idleWindowMs = burstActive
                                ? IDLE_WINDOW_TURBO_MS
                                : (isAppForeground() ? IDLE_WINDOW_FOREGROUND_MS : IDLE_WINDOW_MINIMIZED_MS);
                        boolean newMailSignaled = false;
                        long deadline = System.currentTimeMillis() + idleWindowMs;

                        while (isStillRunning(gen)) {
                            boolean wantsWake;
                            synchronized (stateLock) {
                                wantsWake = manualCheckPending || silentSyncPending || idleDoneSent;
                            }
                            if (wantsWake) {
                                sendIdleDoneIfNeeded(s);
                                break;
                            }
                            long remaining = deadline - System.currentTimeMillis();
                            if (remaining <= 0) {
                                sendIdleDoneIfNeeded(s);
                                break;
                            }
                            try {
                                String line = s.readLine((int) Math.min(remaining, idleWindowMs));
                                if (line.startsWith(idleTag + " ")) {
                                    synchronized (stateLock) { idleDoneSent = true; }
                                    break;
                                }
                                Integer parsedExists = parseExistsLine(line);
                                if (parsedExists != null && parsedExists != exists) {
                                    exists = parsedExists;
                                    newMailSignaled = true;
                                    sendIdleDoneIfNeeded(s);
                                    break;
                                }
                            } catch (SocketTimeoutException ste) {
                                sendIdleDoneIfNeeded(s);
                                break;
                            }
                        }

                        synchronized (stateLock) {
                            inIdle = false;
                        }
                        if (!isStillRunning(gen)) break;

                        // Drain remaining untagged lines until idleTag OK
                        while (true) {
                            String line = s.readLine(8_000);
                            Integer parsedExists = parseExistsLine(line);
                            if (parsedExists != null && parsedExists != exists) {
                                exists = parsedExists;
                                newMailSignaled = true;
                            }
                            if (line.startsWith(idleTag + " ")) {
                                break;
                            }
                        }

                        // Skip NOOP when Gmail already pushed * EXISTS during IDLE (~120ms saved!)
                        if (!newMailSignaled) {
                            List<String> noopLines = sendCommand(s, "NOOP");
                            for (String l : noopLines) {
                                Integer parsedExists = parseExistsLine(l);
                                if (parsedExists != null && parsedExists != exists) {
                                    exists = parsedExists;
                                    newMailSignaled = true;
                                }
                            }
                        }

                        boolean manualNow;
                        boolean silentNow;
                        List<CheckCallback> cbsNow;
                        synchronized (stateLock) {
                            manualNow = manualCheckPending;
                            manualCheckPending = false;
                            silentNow = silentSyncPending;
                            silentSyncPending = false;
                            cbsNow = new ArrayList<>(manualCallbacks);
                            manualCallbacks.clear();
                        }

                        if (manualNow || silentNow || newMailSignaled) {
                            int hits = scanInbox(s, exists, manualNow);
                            if (hits > 0) clearTurboBurst();
                            finishCallbacks(hits, cbsNow);
                        } else {
                            finishCallbacks(0, cbsNow);
                        }
                    }
                } catch (AuthFailedException afe) {
                    if (isStillRunning(gen)) {
                        store.setStatus("Login failed — check Gmail & App Password");
                        store.setServiceEnabled(false);
                        List<CheckCallback> cbs;
                        synchronized (stateLock) {
                            running = false;
                            cbs = new ArrayList<>(manualCallbacks);
                            manualCallbacks.clear();
                        }
                        finishCallbacks(0, cbs);
                        try { GstOtpService.stopServiceSafe(appCtx); } catch (Throwable ignored) { }
                    }
                    if (s != null) s.close();
                    break;
                } catch (Throwable err) {
                    if (s != null) s.close();
                    List<CheckCallback> cbs;
                    synchronized (stateLock) {
                        if (activeSocket == s) activeSocket = null;
                        inIdle = false;
                        idleDoneSent = false;
                        cbs = new ArrayList<>(manualCallbacks);
                        manualCallbacks.clear();
                    }
                    finishCallbacks(0, cbs);
                    if (!isStillRunning(gen)) break;
                    store.setStatus("Reconnecting in " + backoffSec + "s...");
                    try { Thread.sleep(backoffSec * 1000L); } catch (InterruptedException ignored) { }
                    int maxBackoff = isAppForeground() ? 15 : 120;
                    backoffSec = Math.min(backoffSec * 2, maxBackoff);
                }
            }
        }

        private String imapEscape(String s) {
            return s.replace("\\", "\\\\").replace("\"", "\\\"");
        }

        private void login(ImapSocket s, String email, String pass) throws IOException {
            String tag = nextTag();
            s.send(tag + " LOGIN \"" + imapEscape(email) + "\" \"" + imapEscape(pass) + "\"\r\n");
            while (true) {
                String line = s.readLine(12_000);
                if (line.startsWith(tag + " ")) {
                    String up = line.toUpperCase(Locale.US);
                    if (up.contains(tag + " OK")) return;
                    if (up.contains("AUTHENTICATIONFAILED")
                            || up.contains("INVALID CREDENTIALS")
                            || up.contains(tag + " NO")) {
                        throw new AuthFailedException(line);
                    }
                    throw new IOException(line);
                }
            }
        }

        private String examineMailbox(ImapSocket s, int[] existsOut) throws IOException {
            String desired = store.getMailbox();
            String active = desired;
            List<String> lines;
            try {
                lines = sendCommand(s, "EXAMINE \"" + imapEscape(desired) + "\"");
            } catch (IOException e) {
                if (!"INBOX".equalsIgnoreCase(desired)) {
                    active = "INBOX";
                    lines = sendCommand(s, "EXAMINE INBOX");
                } else {
                    throw e;
                }
            }
            int exists = 0;
            for (String l : lines) {
                Integer ex = parseExistsLine(l);
                if (ex != null) exists = ex;
            }
            existsOut[0] = exists;
            return active;
        }

        private List<String> sendCommand(ImapSocket s, String cmd) throws IOException {
            String tag = nextTag();
            s.send(tag + " " + cmd + "\r\n");
            List<String> out = new ArrayList<>();
            while (true) {
                String line = s.readLine(12_000);
                if (line.startsWith(tag + " ")) {
                    if (!line.toUpperCase(Locale.US).startsWith(tag + " OK")) {
                        throw new IOException(line);
                    }
                    return out;
                }
                out.add(line);
            }
        }

        private List<FetchItem> fetchWithLiterals(ImapSocket s, String cmd) throws IOException {
            String tag = nextTag();
            s.send(tag + " " + cmd + "\r\n");
            List<FetchItem> items = new ArrayList<>();
            while (true) {
                String line = s.readLine(15_000);
                if (line.startsWith(tag + " ")) return items;
                if (!line.startsWith("* ") || !line.toUpperCase(Locale.US).contains("FETCH")) continue;

                String fullMeta = line;
                String literal = "";
                int litSize = parseTrailingLiteralSize(line);
                if (litSize > 0) {
                    byte[] data = s.readExact(litSize, 20_000);
                    literal = new String(data, StandardCharsets.UTF_8);
                    String tail = s.readLine(10_000);
                    fullMeta = fullMeta + " " + tail;
                }
                long uid = parseUid(fullMeta);
                if (uid > 0) {
                    Date internalDate = parseInternalDate(fullMeta);
                    items.add(new FetchItem(uid, internalDate, literal));
                }
            }
        }

        private int scanInbox(ImapSocket s, int exists, boolean manual) throws IOException {
            if (exists <= 0) return 0;
            long lastUid = store.getLastSeenUid();
            boolean singlePacketMode = (!manual && lastUid > 0);
            String fetchCmd;
            if (singlePacketMode) {
                fetchCmd = "UID FETCH " + (lastUid + 1) + ":* (UID INTERNALDATE BODY.PEEK[]<0.8192>)";
            } else {
                int lookback = manual ? 20 : 10;
                int start = Math.max(1, exists - lookback + 1);
                fetchCmd = "FETCH " + start + ":" + exists + " (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])";
            }

            List<FetchItem> items = fetchWithLiterals(s, fetchCmd);
            Collections.sort(items, Comparator.comparingLong(a -> a.uid));

            long maxProcessedUid = lastUid;
            long cutoffMs = System.currentTimeMillis() - OTP_FRESHNESS_MS;
            int foundCount = 0;

            for (FetchItem item : items) {
                if (!manual && lastUid > 0 && item.uid <= lastUid) continue;
                if (item.internalDate != null && item.internalDate.getTime() < cutoffMs) {
                    if (item.uid > maxProcessedUid) maxProcessedUid = item.uid;
                    continue;
                }

                String rawNorm = item.literal.replace("\r\n", "\n");
                int split = rawNorm.indexOf("\n\n");
                String headerPart = split >= 0 ? rawNorm.substring(0, split) : rawNorm;

                Map<String, String> headers = OtpParser.parseHeaders(headerPart);
                String from = headers.containsKey("from") ? headers.get("from") : "";
                String subject = headers.containsKey("subject") ? headers.get("subject") : "";

                if (OtpParser.isLikelyGstOtpEmail(from, subject)) {
                    ParsedOtp parsed = null;
                    if (singlePacketMode && !item.literal.isEmpty()) {
                        String bodyText = OtpParser.extractBodyFromRawMime(item.literal);
                        parsed = OtpParser.parse(from, subject, bodyText);
                    }
                    if (parsed == null) {
                        List<FetchItem> bodyItems = fetchWithLiterals(s, "UID FETCH " + item.uid + " (UID BODY.PEEK[])");
                        if (!bodyItems.isEmpty() && !bodyItems.get(0).literal.isEmpty()) {
                            String bodyText = OtpParser.extractBodyFromRawMime(bodyItems.get(0).literal);
                            parsed = OtpParser.parse(from, subject, bodyText);
                        }
                    }

                    if (parsed != null) {
                        long tsMs = item.internalDate != null ? item.internalDate.getTime() : System.currentTimeMillis();
                        OtpEntry entry = new OtpEntry(parsed.otp, parsed.clientName, parsed.formRef, tsMs, item.uid);
                        boolean isNew = store.addOtpIfNew(entry);
                        if (isNew) {
                            OtpNotifier.dispatchOtpArrival(appCtx, entry);
                            foundCount++;
                        }
                    }
                }

                if (item.uid > maxProcessedUid) {
                    maxProcessedUid = item.uid;
                }
            }

            if (maxProcessedUid > lastUid) {
                store.setLastSeenUid(maxProcessedUid);
            }
            return foundCount;
        }

        private Integer parseExistsLine(String line) {
            if (line == null) return null;
            String[] parts = line.trim().split("\\s+");
            if (parts.length == 3 && "*".equals(parts[0]) && "EXISTS".equalsIgnoreCase(parts[2])) {
                try { return Integer.parseInt(parts[1]); } catch (NumberFormatException ignored) { }
            }
            return null;
        }

        private int parseTrailingLiteralSize(String line) {
            if (line == null || !line.endsWith("}")) return -1;
            int open = line.lastIndexOf('{');
            if (open < 0) return -1;
            try { return Integer.parseInt(line.substring(open + 1, line.length() - 1)); }
            catch (NumberFormatException e) { return -1; }
        }

        private long parseUid(String text) {
            if (text == null) return 0L;
            String up = text.toUpperCase(Locale.US);
            int idx = up.indexOf("UID ");
            if (idx < 0) return 0L;
            int i = idx + 4;
            StringBuilder sb = new StringBuilder();
            while (i < text.length() && Character.isDigit(text.charAt(i))) {
                sb.append(text.charAt(i++));
            }
            if (sb.length() == 0) return 0L;
            try { return Long.parseLong(sb.toString()); } catch (NumberFormatException e) { return 0L; }
        }

        private Date parseInternalDate(String text) {
            if (text == null) return null;
            String up = text.toUpperCase(Locale.US);
            int idx = up.indexOf("INTERNALDATE \"");
            if (idx < 0) return null;
            int start = idx + 14;
            int end = text.indexOf('"', start);
            if (end <= start) return null;
            String dateStr = text.substring(start, end).trim();
            try {
                SimpleDateFormat sdf = new SimpleDateFormat("d-MMM-yyyy HH:mm:ss Z", Locale.US);
                return sdf.parse(dateStr);
            } catch (Throwable t) {
                return null;
            }
        }
    }
}
