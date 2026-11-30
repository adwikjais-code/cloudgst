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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

import javax.mail.Address;
import javax.mail.AuthenticationFailedException;
import javax.mail.BodyPart;
import javax.mail.FetchProfile;
import javax.mail.Folder;
import javax.mail.FolderClosedException;
import javax.mail.Message;
import javax.mail.MessagingException;
import javax.mail.Multipart;
import javax.mail.Session;
import javax.mail.Store;
import javax.mail.StoreClosedException;
import javax.mail.UIDFolder;
import javax.mail.event.MessageCountAdapter;
import javax.mail.event.MessageCountEvent;

public class ImapMonitorService extends Service {

    public static final String ACTION_START = "com.adwik.gstotp.START";
    public static final String ACTION_STOP = "com.adwik.gstotp.STOP";
    public static final String ACTION_CHECK_NOW = "com.adwik.gstotp.CHECK_NOW";
    public static final String ACTION_FAST_FETCH = "com.adwik.gstotp.FAST_FETCH";
    public static final String BROADCAST_UPDATE = "com.adwik.gstotp.UPDATE";

    // 8s fast keepalive defeats carrier NAT drops AND guarantees rapid pickup even if Gmail batches IDLE push
    private static final long KEEPALIVE_SECONDS = 8L;

    private static volatile boolean monitorActive = false;

    public static boolean isMonitorRunning() {
        return monitorActive;
    }

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicLong sessionGen = new AtomicLong(0L);
    private final AtomicBoolean forceCheckRequested = new AtomicBoolean(false);
    private final AtomicBoolean fastFetchRequested = new AtomicBoolean(false);
    private final AtomicBoolean mailArrived = new AtomicBoolean(false);
    private final Object lifecycleLock = new Object();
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
                        interruptIdle();
                    }
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception ignored) {
        }
    }

    private void startForegroundCompat(Notification notif) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Android 14/15+: specialUse avoids the 6-hour dataSync limit and boot FGS block
            ServiceCompat.startForeground(
                    this,
                    NotificationHelper.SERVICE_NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            );
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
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

    // Android 15+ safety net: never crash if OS signals an FGS timeout
    @Override
    public void onTimeout(int startId, int fgsType) {
        stopMonitoring("Paused by Android — open app to resume");
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            otpStore.setServiceEnabled(false);
            stopMonitoring("Stopped");
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundCompat(
                NotificationHelper.buildServiceNotification(this, "Connecting to Gmail...")
        );

        if (ACTION_FAST_FETCH.equals(action)) {
            fastFetchRequested.set(true);
            interruptIdle();
            if (!running.get()) {
                startMonitoring();
            }
            return START_STICKY;
        }

        if (ACTION_CHECK_NOW.equals(action)) {
            forceCheckRequested.set(true);
            interruptIdle();
            if (!running.get()) {
                startMonitoring();
            }
            return START_STICKY;
        }

        otpStore.setServiceEnabled(true);
        startMonitoring();
        return START_STICKY;
    }

    private void startMonitoring() {
        synchronized (lifecycleLock) {
            // Invalidate any previous worker generation so zombie threads can never overlap
            long myGen = sessionGen.incrementAndGet();
            running.set(true);
            monitorActive = true;
            closeConnectionQuietly(null, null);
            if (workerThread != null) {
                workerThread.interrupt();
            }
            workerThread = new Thread(() -> monitorLoop(myGen), "GstImapWorker-" + myGen);
            workerThread.start();
        }
    }

    private void stopMonitoring(String finalStatus) {
        synchronized (lifecycleLock) {
            sessionGen.incrementAndGet();
            running.set(false);
            monitorActive = false;
            closeConnectionQuietly(null, null);
            if (workerThread != null) {
                workerThread.interrupt();
                workerThread = null;
            }
        }
        updateStatus(finalStatus);
    }

    private boolean isSessionActive(long myGen) {
        return running.get() && sessionGen.get() == myGen;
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

    private void monitorLoop(long myGen) {
        int backoffSec = 2;

        while (isSessionActive(myGen)) {
            String email = otpStore.getEmail();
            String pass = otpStore.getAppPassword();

            if (email.isEmpty() || pass.isEmpty()) {
                updateStatus("Enter Gmail ID & App Password");
                if (sessionGen.get() == myGen) {
                    running.set(false);
                    monitorActive = false;
                }
                break;
            }

            ScheduledFuture<?> noopFuture = null;
            Store localStore = null;
            IMAPFolder localInbox = null;
            try {
                updateStatus("Connecting to Gmail...");
                Properties props = new Properties();
                props.put("mail.store.protocol", "imaps");
                props.put("mail.imaps.host", "imap.gmail.com");
                props.put("mail.imaps.port", "993");
                props.put("mail.imaps.ssl.enable", "true");
                props.put("mail.imaps.timeout", "10000");
                props.put("mail.imaps.connectiontimeout", "10000");
                props.put("mail.imaps.writetimeout", "10000");
                props.put("mail.imaps.partialfetch", "false");
                props.put("mail.imaps.fetchsize", "131072");

                Session session = Session.getInstance(props);
                localStore = session.getStore("imaps");
                localStore.connect("imap.gmail.com", email, pass);

                if (!isSessionActive(myGen)) break;
                activeStore = localStore;

                localInbox = (IMAPFolder) localStore.getFolder("INBOX");
                localInbox.open(Folder.READ_ONLY);

                if (!isSessionActive(myGen)) break;
                activeFolder = localInbox;

                backoffSec = 2;
                updateStatus("Listening (Turbo) · " + email);

                final IMAPFolder inboxRef = localInbox;
                // Listener ONLY sets flag — never performs IMAP I/O on JavaMail's event thread!
                inboxRef.addMessageCountListener(new MessageCountAdapter() {
                    @Override
                    public void messagesAdded(MessageCountEvent e) {
                        mailArrived.set(true);
                    }
                });

                boolean wasManual = forceCheckRequested.getAndSet(false);
                fastFetchRequested.set(false);
                scanRecentMessages(inboxRef, wasManual);
                int lastCount = inboxRef.getMessageCount();
                long lastUidNext = safeUidNext(inboxRef);

                // 8-second fast NOOP keepalive beats carrier NAT and triggers immediate count/UID sync
                noopFuture = keepAliveExec.scheduleWithFixedDelay(() -> {
                    try {
                        if (isSessionActive(myGen) && inboxRef.isOpen()) {
                            inboxRef.doCommand(protocol -> {
                                protocol.simpleCommand("NOOP", null);
                                return null;
                            });
                        }
                    } catch (Exception ignored) {
                    }
                }, KEEPALIVE_SECONDS, KEEPALIVE_SECONDS, TimeUnit.SECONDS);

                while (isSessionActive(myGen) && inboxRef.isOpen()) {
                    // Instant wake on Gmail * EXISTS push OR 8s NOOP sync
                    inboxRef.idle(true);

                    if (!isSessionActive(myGen) || !inboxRef.isOpen()) break;

                    boolean manual = forceCheckRequested.getAndSet(false);
                    boolean fast = fastFetchRequested.getAndSet(false);
                    boolean arrived = mailArrived.getAndSet(false);
                    int curCount = inboxRef.getMessageCount();
                    long curUidNext = safeUidNext(inboxRef);

                    if (manual || fast || arrived || curCount != lastCount || (curUidNext > 0 && curUidNext != lastUidNext)) {
                        lastCount = curCount;
                        if (curUidNext > 0) lastUidNext = curUidNext;
                        scanRecentMessages(inboxRef, manual);
                    }
                }

            } catch (AuthenticationFailedException authEx) {
                if (isSessionActive(myGen)) {
                    updateStatus("Login failed — check Gmail & 16-digit App Password");
                    running.set(false);
                    monitorActive = false;
                    otpStore.setServiceEnabled(false);
                }
                break;
            } catch (Exception ex) {
                if (!isSessionActive(myGen)) break;
                updateStatus("Reconnecting in " + backoffSec + "s...");
                try {
                    Thread.sleep(backoffSec * 1000L);
                } catch (InterruptedException ie) {
                    break;
                }
                backoffSec = Math.min(backoffSec * 2, 10);
            } finally {
                if (noopFuture != null) noopFuture.cancel(true);
                closeConnectionQuietly(localInbox, localStore);
            }
        }
    }

    private long safeUidNext(IMAPFolder inbox) {
        try {
            return inbox.getUIDNext();
        } catch (Exception e) {
            return -1L;
        }
    }

    private int scanRecentMessages(IMAPFolder inbox, boolean manualCheck) throws Exception {
        PowerManager.WakeLock wl = null;
        int foundCount = 0;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GstOtpNotifier:ScanLock");
                wl.acquire(15_000L);
            }

            int total = inbox.getMessageCount();
            if (total <= 0) {
                if (manualCheck) showManualToast(0);
                return 0;
            }

            long lastUid = otpStore.getLastSeenUid();
            Message[] msgs;

            // Fast incremental UID fetch: fetches ONLY brand-new emails (typically 1 message = ~120ms!)
            if (!manualCheck && lastUid > 0) {
                msgs = inbox.getMessagesByUID(lastUid + 1, UIDFolder.LASTUID);
            } else {
                int lookback = manualCheck ? 20 : 10;
                int start = Math.max(1, total - lookback + 1);
                msgs = inbox.getMessages(start, total);
            }

            if (msgs == null || msgs.length == 0) {
                if (manualCheck) showManualToast(0);
                return 0;
            }

            // Batch-fetch ENVELOPE + UID in ONE single IMAP round-trip
            FetchProfile fp = new FetchProfile();
            fp.add(FetchProfile.Item.ENVELOPE);
            fp.add(UIDFolder.FetchProfileItem.UID);
            inbox.fetch(msgs, fp);

            long maxProcessedUid = lastUid;
            long cutoffMs = System.currentTimeMillis() - (manualCheck ? 60 * 60_000L : 15 * 60_000L);

            for (Message msg : msgs) {
                long uid = inbox.getUID(msg);

                if (!manualCheck && lastUid > 0 && uid <= lastUid) {
                    continue;
                }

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
                showManualToast(foundCount);
            }
        } finally {
            try {
                if (wl != null && wl.isHeld()) wl.release();
            } catch (Exception ignored) {
            }
        }
        return foundCount;
    }

    private void showManualToast(int hits) {
        mainHandler.post(() -> Toast.makeText(
                getApplicationContext(),
                hits > 0 ? ("Found " + hits + " GST OTP!") : "No new GST OTP in last 60 min",
                Toast.LENGTH_SHORT
        ).show());
    }

    private boolean processMessage(Message msg, long uid, boolean manualCheck) throws MessagingException {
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
        } catch (FolderClosedException | StoreClosedException connEx) {
            // Propagate connection drop so monitorLoop reconnects instead of sitting on a dead socket
            throw connEx;
        } catch (Exception ignored) {
        }
        return false;
    }

    /**
     * Android 10+ (API 29+) restricts background clipboard writes unless the app is in the foreground.
     * Return true ONLY when clipboard write actually succeeded so the notification never lies.
     */
    private boolean tryAutoCopy(String otp) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !MainActivity.isForeground()) {
            return false;
        }
        final AtomicBoolean ok = new AtomicBoolean(false);
        final CountDownLatch latch = new CountDownLatch(1);
        mainHandler.post(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("GST OTP", otp));
                    ok.set(true);
                }
            } catch (Exception ignored) {
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(300L, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
        }
        return ok.get();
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

    private void closeConnectionQuietly(IMAPFolder targetFolder, Store targetStore) {
        IMAPFolder f = targetFolder != null ? targetFolder : activeFolder;
        if (f != null && f == activeFolder) activeFolder = null;
        try {
            if (f != null && f.isOpen()) f.close(false);
        } catch (Exception ignored) {
        }
        Store s = targetStore != null ? targetStore : activeStore;
        if (s != null && s == activeStore) activeStore = null;
        try {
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
        stopMonitoring("Stopped");
        keepAliveExec.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
