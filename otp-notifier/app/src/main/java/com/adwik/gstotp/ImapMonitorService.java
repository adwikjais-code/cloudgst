package com.adwik.gstotp;

import android.app.NotificationManager;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import com.sun.mail.imap.IMAPFolder;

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
import javax.mail.Folder;
import javax.mail.Message;
import javax.mail.Multipart;
import javax.mail.Session;
import javax.mail.Store;
import javax.mail.event.MessageCountAdapter;
import javax.mail.event.MessageCountEvent;

public class ImapMonitorService extends Service {

    public static final String ACTION_START = "com.adwik.gstotp.START";
    public static final String ACTION_STOP = "com.adwik.gstotp.STOP";
    public static final String ACTION_CHECK_NOW = "com.adwik.gstotp.CHECK_NOW";
    public static final String BROADCAST_UPDATE = "com.adwik.gstotp.UPDATE";

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean forceCheckRequested = new AtomicBoolean(false);
    private Thread workerThread;
    private volatile IMAPFolder activeFolder;
    private volatile Store activeStore;
    private OtpStore otpStore;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService keepAliveExec = Executors.newSingleThreadScheduledExecutor();

    @Override
    public void onCreate() {
        super.onCreate();
        otpStore = new OtpStore(this);
        NotificationHelper.ensureChannels(this);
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

        startForeground(
                NotificationHelper.SERVICE_NOTIF_ID,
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
            // Restart with potentially updated credentials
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
        }).start();
    }

    private void monitorLoop() {
        int backoffSec = 3;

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
                props.put("mail.imaps.timeout", "20000");
                props.put("mail.imaps.connectiontimeout", "20000");

                Session session = Session.getInstance(props);
                Store store = session.getStore("imaps");
                store.connect("imap.gmail.com", email, pass);
                activeStore = store;

                IMAPFolder inbox = (IMAPFolder) store.getFolder("INBOX");
                inbox.open(Folder.READ_ONLY);
                activeFolder = inbox;

                backoffSec = 3;
                updateStatus("Listening · " + email);

                // Initial scan (only last 15 mins on fresh start, or everything newer than lastUid)
                scanRecentMessages(inbox, forceCheckRequested.getAndSet(false));

                inbox.addMessageCountListener(new MessageCountAdapter() {
                    @Override
                    public void messagesAdded(MessageCountEvent e) {
                        for (Message msg : e.getMessages()) {
                            processMessage(inbox, msg, false);
                        }
                    }
                });

                // Keep IDLE fresh every 4 minutes so Gmail doesn't silently drop TCP
                noopFuture = keepAliveExec.scheduleWithFixedDelay(() -> {
                    try {
                        if (inbox.isOpen()) {
                            inbox.doCommand(protocol -> {
                                protocol.simpleCommand("NOOP", null);
                                return null;
                            });
                        }
                    } catch (Exception ignored) {
                    }
                }, 4, 4, TimeUnit.MINUTES);

                while (running.get() && inbox.isOpen()) {
                    if (forceCheckRequested.getAndSet(false)) {
                        scanRecentMessages(inbox, true);
                    }
                    inbox.idle(true);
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
                backoffSec = Math.min(backoffSec * 2, 30);
            } finally {
                if (noopFuture != null) noopFuture.cancel(true);
                closeConnectionQuietly();
            }
        }
    }

    private void scanRecentMessages(IMAPFolder inbox, boolean manualCheck) {
        try {
            int total = inbox.getMessageCount();
            if (total <= 0) return;

            long lastUid = otpStore.getLastSeenUid();
            int lookback = manualCheck ? 15 : 10;
            int start = Math.max(1, total - lookback + 1);
            Message[] msgs = inbox.getMessages(start, total);

            long maxUid = lastUid;
            long cutoffMs = System.currentTimeMillis() - (manualCheck ? 30 * 60_000L : 10 * 60_000L);

            for (Message msg : msgs) {
                long uid = inbox.getUID(msg);
                if (uid > maxUid) maxUid = uid;

                if (!manualCheck && lastUid > 0 && uid <= lastUid) {
                    continue;
                }

                Date received = msg.getReceivedDate();
                if (received == null) received = msg.getSentDate();
                if (received != null && received.getTime() < cutoffMs) {
                    continue;
                }

                processMessage(inbox, msg, manualCheck);
            }

            if (maxUid > lastUid) {
                otpStore.setLastSeenUid(maxUid);
            }
        } catch (Exception ignored) {
        }
    }

    private void processMessage(IMAPFolder inbox, Message msg, boolean manualCheck) {
        try {
            long uid = inbox.getUID(msg);
            if (uid > otpStore.getLastSeenUid()) {
                otpStore.setLastSeenUid(uid);
            }

            String from = "";
            Address[] fromArr = msg.getFrom();
            if (fromArr != null && fromArr.length > 0) {
                from = fromArr[0].toString();
            }
            String subject = msg.getSubject() != null ? msg.getSubject() : "";

            if (!GstOtpParser.isLikelyGstOtpEmail(from, subject)) {
                return;
            }

            String body = extractText(msg);
            GstOtpParser.ParsedOtp parsed = GstOtpParser.parse(from, subject, body);
            if (parsed == null) return;

            Date date = msg.getReceivedDate() != null ? msg.getReceivedDate() : new Date();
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
            }
        } catch (Exception ignored) {
        }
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
        } catch (Exception ignored) {
        }
        return "";
    }

    private String extractFromMultipart(Multipart mp) throws Exception {
        String htmlFallback = "";
        for (int i = 0; i < mp.getCount(); i++) {
            BodyPart part = mp.getBodyPart(i);
            String ct = part.getContentType().toLowerCase();
            if (ct.contains("text/plain")) {
                Object c = part.getContent();
                if (c instanceof String) return (String) c;
            } else if (ct.contains("text/html")) {
                Object c = part.getContent();
                if (c instanceof String) htmlFallback = (String) c;
            } else if (part.getContent() instanceof Multipart) {
                String nested = extractFromMultipart((Multipart) part.getContent());
                if (!nested.isEmpty()) return nested;
            }
        }
        return htmlFallback;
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
        stopMonitoring();
        keepAliveExec.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
