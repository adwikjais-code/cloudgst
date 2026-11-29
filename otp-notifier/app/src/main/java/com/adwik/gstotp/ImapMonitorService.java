package com.adwik.gstotp;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.core.app.ServiceCompat;

import com.sun.mail.imap.IMAPFolder;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.Properties;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.mail.Address;
import javax.mail.AuthenticationFailedException;
import javax.mail.BodyPart;
import javax.mail.FetchProfile;
import javax.mail.Folder;
import javax.mail.Message;
import javax.mail.Multipart;
import javax.mail.Session;
import javax.mail.Store;
import javax.mail.UIDFolder;
import javax.mail.event.MessageCountAdapter;
import javax.mail.event.MessageCountEvent;

public class ImapMonitorService extends Service {

    public static final String ACTION_START = "com.adwik.gstotp.START";
    public static final String ACTION_STOP = "com.adwik.gstotp.STOP";
    public static final String ACTION_CHECK_NOW = "com.adwik.gstotp.CHECK_NOW";
    public static final String BROADCAST_UPDATE = "com.adwik.gstotp.UPDATE";

    private static final long KEEPALIVE_SECONDS = 25L;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean forceCheckRequested = new AtomicBoolean(false);
    private final AtomicBoolean mailArrived = new AtomicBoolean(false);
    private Thread workerThread;
    private volatile IMAPFolder activeFolder;
    private volatile Store activeStore;
    private OtpStore otpStore;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService keepAliveExec = Executors.newSingleThreadScheduledExecutor();
    private ConnectivityManager.NetworkCallback networkCallback;
    private volatile long lastNetworkSwitchMs = 0L;

    @Override
    public void onCreate() {
        super.onCreate();
        otpStore = new OtpStore(this);
        NotificationHelper.ensureChannels(this);
        registerNetworkWatcher();
    }

    private void registerNetworkWatcher() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    long now = System.currentTimeMillis();
                    if (running.get() && now - lastNetworkSwitchMs > 4000L) {
                        lastNetworkSwitchMs = now;
                        // Re-wake or reconnect immediately when network changes (5G <-> Wi-Fi)
                        interruptIdle();
                    }
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception ignored) {
        }
    }

    private void startForegroundCompat(Notification notif) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                    this,
                    NotificationHelper.SERVICE_NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(NotificationHelper.SERVICE_NOTIF_ID, notif);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            otpStore.setServiceEnabled(false);
            stopMonitoring();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundCompat(
                NotificationHelper.buildServiceNotification(this, "Connecting to Gmail...")
        );

        if (ACTION_CHECK_NOW.equals(action)) {
            forceCheckRequested.set(true);
            interruptIdle();
            if (!running.get()) {
                startMonitoring();
            }
            return START_STICKY;
        }

        otpStore.setServiceEnabled(true);
        if (!running.get()) {
            startMonitoring();
        } else {
            stopMonitoring();
            startMonitoring();
        }
        return START_STICKY;
    }

    private void startMonitoring() {
        running.set(true);
        workerThread = new Thread(this::monitorLoop, "GstImapWorker");
        workerThread.start();
    }

    private void stopMonitoring() {
        running.set(false);
        closeConnectionQuietly();
        if (workerThread != null) {
            workerThread.interrupt();
            workerThread = null;
        }
        updateStatus("Stopped");
    }

    private void interruptIdle() {
        new Thread(() -> {
            try {
                IMAPFolder f = activeFolder;
                if (f != null && f.isOpen()) {
                    f.doCommand(protocol -> {
                        protocol.simpleCommand("NOOP", null);
                        return null;
                    });
                }
            } catch (Exception ignored) {
            }
        }, "GstImapWake").start();
    }

    private void monitorLoop() {
        int backoffSec = 2;

        while (running.get()) {
            String email = otpStore.getEmail();
            String pass = otpStore.getAppPassword();

            if (email.isEmpty() || pass.isEmpty()) {
                updateStatus("Enter Gmail ID & App Password");
                running.set(false);
                break;
            }

            ScheduledFuture<?> noopFuture = null;
            try {
                updateStatus("Connecting to Gmail...");
                Properties props = new Properties();
                props.put("mail.store.protocol", "imaps");
                props.put("mail.imaps.host", "imap.gmail.com");
                props.put("mail.imaps.port", "993");
                props.put("mail.imaps.ssl.enable", "true");
                props.put("mail.imaps.timeout", "15000");
                props.put("mail.imaps.connectiontimeout", "15000");
                props.put("mail.imaps.writetimeout", "15000");
                props.put("mail.imaps.fetchsize", "65536");

                Session session = Session.getInstance(props);
                Store store = session.getStore("imaps");
                store.connect("imap.gmail.com", email, pass);
                activeStore = store;

                IMAPFolder inbox = (IMAPFolder) store.getFolder("INBOX");
                inbox.open(Folder.READ_ONLY);
                activeFolder = inbox;

                backoffSec = 2;
                updateStatus("Listening (Instant) · " + email);

                // Listener ONLY sets a flag — never fetches body/UID on JavaMail's event thread during IDLE!
                inbox.addMessageCountListener(new MessageCountAdapter() {
                    @Override
                    public void messagesAdded(MessageCountEvent e) {
                        mailArrived.set(true);
                    }
                });

                // Initial scan right after connect
                boolean wasManual = forceCheckRequested.getAndSet(false);
                scanRecentMessages(inbox, wasManual);
                int lastCount = inbox.getMessageCount();

                // 25-second keepalive defeats Jio/Airtel/Vi mobile NAT timeouts (usually 60-90s)
                // and also forces a quick check even if an IDLE push packet was dropped by the carrier.
                noopFuture = keepAliveExec.scheduleWithFixedDelay(() -> {
                    try {
                        if (running.get() && inbox.isOpen()) {
                            inbox.doCommand(protocol -> {
                                protocol.simpleCommand("NOOP", null);
                                return null;
                            });
                        }
                    } catch (Exception ignored) {
                    }
                }, KEEPALIVE_SECONDS, KEEPALIVE_SECONDS, TimeUnit.SECONDS);

                while (running.get() && inbox.isOpen()) {
                    // Block in IMAP IDLE until Gmail pushes * EXISTS (sub-second!) or 25s NOOP wakes it
                    inbox.idle(true);

                    if (!running.get() || !inbox.isOpen()) break;

                    boolean manual = forceCheckRequested.getAndSet(false);
                    boolean arrived = mailArrived.getAndSet(false);
                    int curCount = inbox.getMessageCount();

                    if (manual || arrived || curCount != lastCount) {
                        lastCount = curCount;
                        scanRecentMessages(inbox, manual);
                    }
                }

            } catch (AuthenticationFailedException authEx) {
                updateStatus("Login failed — check Gmail & 16-digit App Password");
                running.set(false);
                otpStore.setServiceEnabled(false);
                break;
            } catch (Exception ex) {
                if (!running.get()) break;
                updateStatus("Reconnecting in " + backoffSec + "s...");
                try {
                    Thread.sleep(backoffSec * 1000L);
                } catch (InterruptedException ie) {
                    break;
                }
                backoffSec = Math.min(backoffSec * 2, 15);
            } finally {
                if (noopFuture != null) noopFuture.cancel(true);
                closeConnectionQuietly();
            }
        }
    }

    private void scanRecentMessages(IMAPFolder inbox, boolean manualCheck) {
        PowerManager.WakeLock wl = null;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GstOtpNotifier:ScanLock");
                wl.acquire(15_000L);
            }

            int total = inbox.getMessageCount();
            if (total <= 0) return;

            long lastUid = otpStore.getLastSeenUid();
            int lookback = manualCheck ? 20 : 12;
            int start = Math.max(1, total - lookback + 1);
            Message[] msgs = inbox.getMessages(start, total);

            // Batch-fetch ENVELOPE + UID in ONE single fast IMAP round-trip (<150ms)
            FetchProfile fp = new FetchProfile();
            fp.add(FetchProfile.Item.ENVELOPE);
            fp.add(UIDFolder.FetchProfileItem.UID);
            inbox.fetch(msgs, fp);

            long maxProcessedUid = lastUid;
            long cutoffMs = System.currentTimeMillis() - (manualCheck ? 60 * 60_000L : 15 * 60_000L);
            int foundCount = 0;

            for (Message msg : msgs) {
                long uid = inbox.getUID(msg);

                if (!manualCheck && lastUid > 0 && uid <= lastUid) {
                    continue;
                }

                // For fresh start (lastUid == 0) or manual check, skip old emails outside window.
                // For real-time arrivals (lastUid > 0 && uid > lastUid), NEVER drop by clock skew!
                if (manualCheck || lastUid == 0) {
                    Date received = msg.getReceivedDate();
                    if (received == null) received = msg.getSentDate();
                    if (received != null && received.getTime() < cutoffMs) {
                        if (uid > maxProcessedUid) maxProcessedUid = uid;
                        continue;
                    }
                }

                if (processMessage(msg, uid, manualCheck)) {
                    foundCount++;
                }

                if (uid > maxProcessedUid) {
                    maxProcessedUid = uid;
                }
            }

            if (maxProcessedUid > lastUid) {
                otpStore.setLastSeenUid(maxProcessedUid);
            }

            if (manualCheck) {
                final int hits = foundCount;
                mainHandler.post(() -> Toast.makeText(
                        getApplicationContext(),
                        hits > 0 ? ("Found " + hits + " GST OTP!") : "No new GST OTP in last 60 min",
                        Toast.LENGTH_SHORT
                ).show());
            }
        } catch (Exception ignored) {
        } finally {
            try {
                if (wl != null && wl.isHeld()) wl.release();
            } catch (Exception ignored) {
            }
        }
    }

    private boolean processMessage(Message msg, long uid, boolean manualCheck) {
        try {
            String from = "";
            Address[] fromArr = msg.getFrom();
            if (fromArr != null && fromArr.length > 0) {
                from = fromArr[0].toString();
            }
            String subject = msg.getSubject() != null ? msg.getSubject() : "";

            if (!GstOtpParser.isLikelyGstOtpEmail(from, subject)) {
                return false;
            }

            String body = extractText(msg);
            GstOtpParser.ParsedOtp parsed = GstOtpParser.parse(from, subject, body);
            if (parsed == null) return false;

            Date date = msg.getReceivedDate();
            if (date == null) date = msg.getSentDate();
            if (date == null) date = new Date();

            OtpStore.OtpEntry entry = new OtpStore.OtpEntry(
                    parsed.otp,
                    parsed.clientName,
                    parsed.formRef,
                    date.getTime(),
                    uid
            );

            boolean isNew = otpStore.addOtpIfNew(entry);
            if (isNew || manualCheck) {
                boolean copied = false;
                if (otpStore.isAutoCopyEnabled()) {
                    copied = tryAutoCopy(entry.otp);
                }
                NotificationHelper.showOtpNotification(this, entry, copied);
                notifyUi();
                return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private boolean tryAutoCopy(String otp) {
        try {
            mainHandler.post(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        cm.setPrimaryClip(ClipData.newPlainText("GST OTP", otp));
                    }
                } catch (Exception ignored) {
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String extractText(Message msg) {
        try {
            Object content = msg.getContent();
            if (content instanceof String) {
                return (String) content;
            }
            if (content instanceof Multipart) {
                return extractFromMultipart((Multipart) content);
            }
            if (content instanceof InputStream) {
                return readStream((InputStream) content);
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private String extractFromMultipart(Multipart mp) throws Exception {
        String htmlFallback = "";
        for (int i = 0; i < mp.getCount(); i++) {
            BodyPart part = mp.getBodyPart(i);
            String ct = part.getContentType() != null ? part.getContentType().toLowerCase() : "";
            Object c = part.getContent();
            if (ct.contains("text/plain")) {
                if (c instanceof String) return (String) c;
                if (c instanceof InputStream) return readStream((InputStream) c);
            } else if (ct.contains("text/html")) {
                if (c instanceof String) htmlFallback = (String) c;
                else if (c instanceof InputStream) htmlFallback = readStream((InputStream) c);
            } else if (c instanceof Multipart) {
                String nested = extractFromMultipart((Multipart) c);
                if (!nested.isEmpty()) return nested;
            }
        }
        return htmlFallback;
    }

    private String readStream(InputStream is) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            int total = 0;
            while ((n = is.read(buf)) != -1 && total < 256 * 1024) {
                out.write(buf, 0, n);
                total += n;
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    private void closeConnectionQuietly() {
        try {
            IMAPFolder f = activeFolder;
            activeFolder = null;
            if (f != null && f.isOpen()) f.close(false);
        } catch (Exception ignored) {
        }
        try {
            Store s = activeStore;
            activeStore = null;
            if (s != null && s.isConnected()) s.close();
        } catch (Exception ignored) {
        }
    }

    private void updateStatus(String status) {
        otpStore.setStatus(status);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && running.get()) {
            nm.notify(
                    NotificationHelper.SERVICE_NOTIF_ID,
                    NotificationHelper.buildServiceNotification(this, status)
            );
        }
        notifyUi();
    }

    private void notifyUi() {
        Intent i = new Intent(BROADCAST_UPDATE);
        i.setPackage(getPackageName());
        sendBroadcast(i);
    }

    @Override
    public void onDestroy() {
        try {
            if (networkCallback != null) {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            }
        } catch (Exception ignored) {
        }
        stopMonitoring();
        keepAliveExec.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
