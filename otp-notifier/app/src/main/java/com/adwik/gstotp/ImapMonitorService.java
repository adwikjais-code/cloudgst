package com.adwik.gstotp;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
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
    public static final String ACTION_APP_EXIT = "com.adwik.gstotp.APP_EXIT";
    public static final String ACTION_CHECK_NOW = "com.adwik.gstotp.CHECK_NOW";
    public static final String ACTION_FAST_FETCH = "com.adwik.gstotp.FAST_FETCH";
    public static final String BROADCAST_UPDATE = "com.adwik.gstotp.UPDATE";

    // Battery-saver adaptive IMAP IDLE keepalive: Gmail pushes * EXISTS immediately (<1s),
    // so 4 min (foreground) / 14 min (minimized) cuts radio wakeups by up to 105x vs 8s!
    private static final long KEEPALIVE_FOREGROUND_SECONDS = 240L;
    private static final long KEEPALIVE_MINIMIZED_SECONDS = 840L;
    private static final long SCREEN_OFF_GRACE_MS = 60_000L;
    private static final long OTP_FRESHNESS_MS = 10L * 60_000L;

    private static volatile boolean monitorActive = false;

    public static boolean isMonitorRunning() {
        return monitorActive;
    }

    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile boolean pausedForScreenOff = false;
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
    private BroadcastReceiver screenReceiver;
    private volatile long lastNetworkSwitchMs = 0L;

    private final Runnable screenOffPauseRunnable = () -> {
        if (!MainActivity.isForeground() && running.get()) {
            pauseForScreenOff();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        otpStore = new OtpStore(this);
        NotificationHelper.ensureChannels(this);
        registerNetworkWatcher();
        registerScreenWatcher();
    }

    private void registerScreenWatcher() {
        if (screenReceiver != null) return;
        screenReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                String action = intent.getAction();
                if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    mainHandler.removeCallbacks(screenOffPauseRunnable);
                    mainHandler.postDelayed(screenOffPauseRunnable, SCREEN_OFF_GRACE_MS);
                } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                    mainHandler.removeCallbacks(screenOffPauseRunnable);
                    resumeFromScreenOn();
                }
            }
        };
        try {
            IntentFilter f = new IntentFilter();
            f.addAction(Intent.ACTION_SCREEN_OFF);
            f.addAction(Intent.ACTION_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenReceiver, f, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenReceiver, f);
            }
        } catch (Exception ignored) {
            screenReceiver = null;
        }
    }

    private void pauseForScreenOff() {
        synchronized (lifecycleLock) {
            if (!running.get()) return;
            sessionGen.incrementAndGet();
            running.set(false);
            monitorActive = false;
            pausedForScreenOff = true;
            closeConnectionQuietly(null, null);
            if (workerThread != null) {
                workerThread.interrupt();
                workerThread = null;
            }
        }
        updateStatus("Paused (Screen Off · Battery Saver)");
    }

    private void resumeFromScreenOn() {
        if (pausedForScreenOff && otpStore.isServiceEnabled()
                && !otpStore.getEmail().isEmpty() && !otpStore.getAppPassword().isEmpty()) {
            pausedForScreenOff = false;
            startMonitoring();
        }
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

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // User swiped GST OTP Notifier out of Recents -> stop completely (0% battery when closed)
        mainHandler.removeCallbacks(screenOffPauseRunnable);
        pausedForScreenOff = false;
        stopMonitoring("Stopped (App Closed)");
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    // Android 15+ safety net: never crash if OS signals an FGS timeout
    @Override
    public void onTimeout(int startId, int fgsType) {
        mainHandler.removeCallbacks(screenOffPauseRunnable);
        pausedForScreenOff = false;
        stopMonitoring("Paused by Android — open app to resume");
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            mainHandler.removeCallbacks(screenOffPauseRunnable);
            pausedForScreenOff = false;
            otpStore.setServiceEnabled(false);
            stopMonitoring("Stopped");
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_APP_EXIT.equals(action)) {
            // App closed via Back exit -> stop scanning & service immediately without forgetting enabled preference
            mainHandler.removeCallbacks(screenOffPauseRunnable);
            pausedForScreenOff = false;
            stopMonitoring("Stopped (App Closed)");
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundCompat(
                NotificationHelper.buildServiceNotification(this, "Connecting to Gmail...")
        );

        if (ACTION_FAST_FETCH.equals(action)) {
            pausedForScreenOff = false;
            fastFetchRequested.set(true);
            interruptIdle();
            if (!running.get()) {
                startMonitoring();
            }
            return START_NOT_STICKY;
        }

        if (ACTION_CHECK_NOW.equals(action)) {
            pausedForScreenOff = false;
            forceCheckRequested.set(true);
            interruptIdle();
            if (!running.get()) {
                startMonitoring();
            }
            return START_NOT_STICKY;
        }

        pausedForScreenOff = false;
        otpStore.setServiceEnabled(true);
        startMonitoring();
        // START_NOT_STICKY: NEVER resurrect in background after the user closes the app!
        return START_NOT_STICKY;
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
                updateStatus("Listening (Battery Saver) · " + email);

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

                while (isSessionActive(myGen) && inboxRef.isOpen()) {
                    // Adaptive battery-friendly keepalive: 4 min foreground, 14 min minimized.
                    // Gmail still pushes * EXISTS in real time (~1s) during inboxRef.idle(true)!
                    long keepAliveSec = MainActivity.isForeground()
                            ? KEEPALIVE_FOREGROUND_SECONDS
                            : KEEPALIVE_MINIMIZED_SECONDS;
                    noopFuture = keepAliveExec.schedule(() -> {
                        try {
                            if (isSessionActive(myGen) && inboxRef.isOpen()) {
                                inboxRef.doCommand(protocol -> {
                                    protocol.simpleCommand("NOOP", null);
                                    return null;
                                });
                            }
                        } catch (Exception ignored) {
                        }
                    }, keepAliveSec, TimeUnit.SECONDS);

                    // Instant wake on Gmail * EXISTS push OR adaptive keepalive
                    inboxRef.idle(true);
                    if (noopFuture != null) {
                        noopFuture.cancel(false);
                        noopFuture = null;
                    }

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
                int maxBackoff = MainActivity.isForeground() ? 15 : 120;
                backoffSec = Math.min(backoffSec * 2, maxBackoff);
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
        int foundCount = 0;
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
        // Strict 10-minute freshness guard: expired OTP emails never re-trigger on app open/resume
        long cutoffMs = System.currentTimeMillis() - OTP_FRESHNESS_MS;

        for (Message msg : msgs) {
            long uid = inbox.getUID(msg);

            if (!manualCheck && lastUid > 0 && uid <= lastUid) {
                continue;
            }

            Date received = msg.getReceivedDate();
            if (received == null) received = msg.getSentDate();
            if (received != null && received.getTime() < cutoffMs) {
                if (uid > maxProcessedUid) maxProcessedUid = uid;
                continue;
            }

            if (processMessage(msg, uid)) {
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
        return foundCount;
    }

    private void showManualToast(int hits) {
        mainHandler.post(() -> Toast.makeText(
                getApplicationContext(),
                hits > 0 ? ("Found " + hits + " new GST OTP!") : "No new GST OTP in last 10 min",
                Toast.LENGTH_SHORT
        ).show());
    }

    private boolean processMessage(Message msg, long uid) throws MessagingException {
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
            if (isNew) {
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
        mainHandler.removeCallbacks(screenOffPauseRunnable);
        if (screenReceiver != null) {
            try { unregisterReceiver(screenReceiver); } catch (Exception ignored) { }
            screenReceiver = null;
        }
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
