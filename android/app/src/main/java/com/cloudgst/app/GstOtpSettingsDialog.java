package com.cloudgst.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Native GST OTP Settings & History dialog for CloudGST Android.
 * Mirrors iPad OtpSettingsViewController:
 *  - Live status dot + Start/Stop + Check Now
 *  - Collapsible Gmail ID, 16-char App Password & custom Gmail folder/label
 *  - Auto-fill in GST Portal & Auto-copy to Clipboard toggles
 *  - Recent OTP history with 1-tap Copy & 1-tap Fill in Portal
 */
public final class GstOtpSettingsDialog {

    public interface FillCallback {
        void onFillOtpInPortal(GstOtpEngine.OtpEntry entry);
    }

    public interface PermissionRequester {
        void requestNotificationPermissionIfNeeded();
    }

    private final Activity activity;
    private final GstOtpEngine.OtpStore store;
    private final GstOtpEngine.ImapMonitor monitor;
    private final FillCallback fillCallback;
    private final PermissionRequester permissionRequester;

    private AlertDialog dialog;
    private View statusDot;
    private TextView statusTitle;
    private TextView statusSub;
    private Button toggleBtn;
    private Button checkBtn;
    private LinearLayout credsCard;
    private LinearLayout credsSummaryRow;
    private TextView credsSummaryLabel;
    private LinearLayout credsFormBox;
    private EditText emailEt;
    private EditText passEt;
    private EditText mailboxEt;
    private boolean credsExpanded;
    private LinearLayout historyContainer;

    private final GstOtpEngine.OtpStateListener stateListener = (status, running) -> refreshUi();
    private final GstOtpEngine.OtpArrivalListener arrivalListener = entry -> refreshUi();

    public static void show(Activity activity, FillCallback fillCallback, PermissionRequester permReq) {
        new GstOtpSettingsDialog(activity, fillCallback, permReq).open();
    }

    private GstOtpSettingsDialog(Activity activity, FillCallback fillCallback, PermissionRequester permReq) {
        this.activity = activity;
        this.store = GstOtpEngine.OtpStore.get(activity);
        this.monitor = GstOtpEngine.ImapMonitor.get(activity);
        this.fillCallback = fillCallback;
        this.permissionRequester = permReq;
        this.credsExpanded = !store.hasCredentials();
    }

    private void open() {
        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.parseColor("#f1f5f9"));

        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(14), dp(14), dp(14), dp(14));
        scroll.addView(root, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- Header ----
        LinearLayout header = new LinearLayout(activity);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(4), 0, dp(4), dp(10));

        TextView title = new TextView(activity);
        title.setText("🔑 GST OTP Auto-Fill (Turbo)");
        title.setTextSize(16f);
        title.setTypeface(null, Typeface.BOLD);
        title.setTextColor(Color.parseColor("#0f172a"));
        header.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button closeBtn = makePillButton("✕", "#e2e8f0", "#334155");
        closeBtn.setOnClickListener(v -> { if (dialog != null) dialog.dismiss(); });
        header.addView(closeBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)));
        root.addView(header);

        // ---- Status Card ----
        LinearLayout statusCard = makeCard();
        LinearLayout statusRow = new LinearLayout(activity);
        statusRow.setOrientation(LinearLayout.HORIZONTAL);
        statusRow.setGravity(Gravity.CENTER_VERTICAL);

        statusDot = new View(activity);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(12), dp(12));
        dotLp.rightMargin = dp(10);
        statusRow.addView(statusDot, dotLp);

        LinearLayout statusTextCol = new LinearLayout(activity);
        statusTextCol.setOrientation(LinearLayout.VERTICAL);
        statusTitle = new TextView(activity);
        statusTitle.setTextSize(14f);
        statusTitle.setTypeface(null, Typeface.BOLD);
        statusTitle.setTextColor(Color.parseColor("#0f172a"));
        statusSub = new TextView(activity);
        statusSub.setTextSize(12f);
        statusSub.setTextColor(Color.parseColor("#64748b"));
        statusTextCol.addView(statusTitle);
        statusTextCol.addView(statusSub);
        statusRow.addView(statusTextCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        statusCard.addView(statusRow);

        LinearLayout btnRow = new LinearLayout(activity);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams btnRowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        btnRowLp.topMargin = dp(12);

        toggleBtn = makePillButton("Start Listening", "#16a34a", "#ffffff");
        toggleBtn.setOnClickListener(v -> onToggleTapped());
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(0, dp(38), 1f);
        tLp.rightMargin = dp(8);
        btnRow.addView(toggleBtn, tLp);

        checkBtn = makePillButton("Check Now", "#e0e7ff", "#1d4ed8");
        checkBtn.setOnClickListener(v -> onCheckNowTapped());
        btnRow.addView(checkBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38)));
        statusCard.addView(btnRow, btnRowLp);

        TextView batteryNote = new TextView(activity);
        batteryNote.setText("🔋 Battery-Saver Active: OTP listener sirf tabhi chalta hai jab CloudGST open ya minimize ho. App close karte hi (ya screen lock ke 1 min baad) apne aap band ho jata hai.");
        batteryNote.setTextSize(11f);
        batteryNote.setTextColor(Color.parseColor("#047857"));
        batteryNote.setPadding(dp(8), dp(6), dp(8), dp(6));
        GradientDrawable bnBg = new GradientDrawable();
        bnBg.setCornerRadius(dp(8));
        bnBg.setColor(Color.parseColor("#ecfdf5"));
        batteryNote.setBackground(bnBg);
        LinearLayout.LayoutParams bnLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bnLp.topMargin = dp(10);
        statusCard.addView(batteryNote, bnLp);
        root.addView(statusCard, cardLp());

        // ---- Gmail Credentials Card ----
        credsCard = makeCard();
        credsSummaryRow = new LinearLayout(activity);
        credsSummaryRow.setOrientation(LinearLayout.HORIZONTAL);
        credsSummaryRow.setGravity(Gravity.CENTER_VERTICAL);
        credsSummaryLabel = new TextView(activity);
        credsSummaryLabel.setTextSize(13f);
        credsSummaryLabel.setTypeface(null, Typeface.BOLD);
        credsSummaryLabel.setTextColor(Color.parseColor("#0f172a"));
        credsSummaryRow.addView(credsSummaryLabel, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button editCredsBtn = makePillButton("Edit", "#f1f5f9", "#334155");
        editCredsBtn.setOnClickListener(v -> {
            credsExpanded = !credsExpanded;
            applyCredsVisibility();
        });
        credsSummaryRow.addView(editCredsBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)));
        credsCard.addView(credsSummaryRow);

        credsFormBox = new LinearLayout(activity);
        credsFormBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams formLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        formLp.topMargin = dp(10);

        credsFormBox.addView(makeFieldLabel("Gmail Address (jaha GST OTP aata hai)"));
        emailEt = makeInput("example@gmail.com", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        emailEt.setText(store.getEmail());
        credsFormBox.addView(emailEt, fieldLp());

        credsFormBox.addView(makeFieldLabel("16-Digit Gmail App Password (AES Encrypted)"));
        passEt = makeInput("xxxx xxxx xxxx xxxx", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passEt.setText(store.getAppPassword());
        credsFormBox.addView(passEt, fieldLp());

        credsFormBox.addView(makeFieldLabel("Gmail Folder / Label (Optional — default INBOX)"));
        mailboxEt = makeInput("INBOX", InputType.TYPE_CLASS_TEXT);
        mailboxEt.setText(store.getMailbox());
        credsFormBox.addView(mailboxEt, fieldLp());

        TextView helpTxt = new TextView(activity);
        helpTxt.setText("Google Account → Security → 2-Step Verification → App Passwords se 16-letter password banakar dalein.");
        helpTxt.setTextSize(11f);
        helpTxt.setTextColor(Color.parseColor("#64748b"));
        LinearLayout.LayoutParams helpLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        helpLp.topMargin = dp(4);
        helpLp.bottomMargin = dp(8);
        credsFormBox.addView(helpTxt, helpLp);

        Button saveBtn = makePillButton("Save & Start Listening", "#12265C", "#ffffff");
        saveBtn.setOnClickListener(v -> onSaveTapped());
        credsFormBox.addView(saveBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40)));
        credsCard.addView(credsFormBox, formLp);
        root.addView(credsCard, cardLp());

        // ---- Switches Card ----
        LinearLayout optCard = makeCard();
        optCard.addView(makeSwitchRow("⚡ Auto-fill OTP in GST Portal", store.isAutoFillEnabled(),
                checked -> store.setAutoFillEnabled(checked)));
        View div = new View(activity);
        div.setBackgroundColor(Color.parseColor("#e2e8f0"));
        LinearLayout.LayoutParams divLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1));
        divLp.topMargin = dp(8);
        divLp.bottomMargin = dp(8);
        optCard.addView(div, divLp);
        optCard.addView(makeSwitchRow("📋 Auto-copy OTP to Clipboard", store.isAutoCopyEnabled(),
                checked -> store.setAutoCopyEnabled(checked)));
        root.addView(optCard, cardLp());

        // ---- History Card ----
        LinearLayout histCard = makeCard();
        LinearLayout histHead = new LinearLayout(activity);
        histHead.setOrientation(LinearLayout.HORIZONTAL);
        histHead.setGravity(Gravity.CENTER_VERTICAL);
        TextView histTitle = new TextView(activity);
        histTitle.setText("Recent GST OTPs");
        histTitle.setTextSize(14f);
        histTitle.setTypeface(null, Typeface.BOLD);
        histTitle.setTextColor(Color.parseColor("#0f172a"));
        histHead.addView(histTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button clearBtn = makePillButton("Clear", "#f1f5f9", "#64748b");
        clearBtn.setOnClickListener(v -> {
            store.clearHistory();
            refreshUi();
        });
        histHead.addView(clearBtn, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)));
        histCard.addView(histHead);

        historyContainer = new LinearLayout(activity);
        historyContainer.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams hcLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hcLp.topMargin = dp(8);
        histCard.addView(historyContainer, hcLp);
        root.addView(histCard, cardLp());

        dialog = new AlertDialog.Builder(activity)
                .setView(scroll)
                .create();
        dialog.setOnDismissListener(d -> {
            monitor.removeStateListener(stateListener);
            monitor.removeArrivalListener(arrivalListener);
        });
        monitor.addStateListener(stateListener);
        monitor.addArrivalListener(arrivalListener);
        applyCredsVisibility();
        refreshUi();
        dialog.show();
    }

    private void onSaveTapped() {
        String em = emailEt.getText().toString().trim();
        String pw = passEt.getText().toString().replaceAll("\\s+", "");
        String mb = mailboxEt.getText().toString().trim();
        if (em.isEmpty() || !em.contains("@")) {
            toast("Sahi Gmail ID dalein");
            return;
        }
        if (pw.length() < 16) {
            toast("16-character Gmail App Password dalein");
            return;
        }
        store.saveCredentials(em, pw);
        store.setMailbox(mb.isEmpty() ? "INBOX" : mb);
        credsExpanded = false;
        applyCredsVisibility();
        if (permissionRequester != null) permissionRequester.requestNotificationPermissionIfNeeded();
        monitor.start();
        toast("✅ Saved! Turbo GST OTP Listener ON");
        refreshUi();
    }

    private void onToggleTapped() {
        if (monitor.isRunning() || store.isServiceEnabled()) {
            monitor.stop(true);
            toast("OTP Listener stopped");
        } else {
            if (!store.hasCredentials()) {
                credsExpanded = true;
                applyCredsVisibility();
                toast("Pehle Gmail ID aur App Password save karein");
                return;
            }
            if (permissionRequester != null) permissionRequester.requestNotificationPermissionIfNeeded();
            monitor.start();
            toast("⚡ Turbo GST OTP Listener started");
        }
        refreshUi();
    }

    private void onCheckNowTapped() {
        if (!store.hasCredentials()) {
            credsExpanded = true;
            applyCredsVisibility();
            toast("Pehle Gmail ID aur App Password save karein");
            return;
        }
        toast("Checking recent GST emails...");
        monitor.checkNow(hits -> {
            if (hits > 0) {
                toast("Found " + hits + " new GST OTP!");
            } else {
                toast("No new GST OTP in last 10 min");
            }
            refreshUi();
        });
    }

    private void applyCredsVisibility() {
        boolean has = store.hasCredentials();
        credsSummaryRow.setVisibility(has ? View.VISIBLE : View.GONE);
        if (has) {
            String box = store.getMailbox();
            String boxSuffix = "INBOX".equalsIgnoreCase(box) ? "" : " [" + box + "]";
            credsSummaryLabel.setText("📧 " + store.getEmail() + boxSuffix);
        }
        credsFormBox.setVisibility(credsExpanded || !has ? View.VISIBLE : View.GONE);
    }

    private void refreshUi() {
        if (activity.isFinishing()) return;
        String status = store.getStatus();
        boolean active = monitor.isRunning() || store.isServiceEnabled();
        boolean listening = status.startsWith("Listening");

        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        if (listening) {
            dotBg.setColor(Color.parseColor("#22c55e"));
        } else if (active) {
            dotBg.setColor(Color.parseColor("#f59e0b"));
        } else {
            dotBg.setColor(Color.parseColor("#94a3b8"));
        }
        statusDot.setBackground(dotBg);

        statusTitle.setText(listening ? "Live Turbo Push Active" : (active ? "Connecting..." : "Listener Stopped"));
        statusSub.setText(status.isEmpty() ? "Configure Gmail below" : status);

        toggleBtn.setText(active ? "Stop Listener" : "Start Listening");
        GradientDrawable tBg = new GradientDrawable();
        tBg.setCornerRadius(dp(10));
        tBg.setColor(Color.parseColor(active ? "#dc2626" : "#16a34a"));
        toggleBtn.setBackground(tBg);

        // History list
        historyContainer.removeAllViews();
        List<GstOtpEngine.OtpEntry> list = store.getHistory();
        if (list.isEmpty()) {
            TextView empty = new TextView(activity);
            empty.setText("Abhi koi GST OTP nahi aaya. GST Portal me EVC / OTP generate karein — ~1 sec me yahan aur clipboard me aa jayega.");
            empty.setTextSize(12f);
            empty.setTextColor(Color.parseColor("#64748b"));
            empty.setPadding(0, dp(6), 0, dp(6));
            historyContainer.addView(empty);
            return;
        }

        SimpleDateFormat tf = new SimpleDateFormat("hh:mm a", Locale.US);
        for (GstOtpEngine.OtpEntry entry : list) {
            LinearLayout row = new LinearLayout(activity);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(10), dp(8), dp(10), dp(8));
            GradientDrawable rBg = new GradientDrawable();
            rBg.setCornerRadius(dp(10));
            rBg.setColor(Color.parseColor("#f8fafc"));
            rBg.setStroke(dp(1), Color.parseColor("#e2e8f0"));
            row.setBackground(rBg);

            LinearLayout info = new LinearLayout(activity);
            info.setOrientation(LinearLayout.VERTICAL);

            TextView otpTv = new TextView(activity);
            otpTv.setText(entry.otp + "  •  " + entry.clientName);
            otpTv.setTextSize(14f);
            otpTv.setTypeface(null, Typeface.BOLD);
            otpTv.setTextColor(Color.parseColor("#0f172a"));
            otpTv.setSingleLine(true);
            otpTv.setEllipsize(TextUtils.TruncateAt.END);

            TextView metaTv = new TextView(activity);
            metaTv.setText(entry.formRef + " · " + tf.format(new Date(entry.timestampMs)));
            metaTv.setTextSize(11f);
            metaTv.setTextColor(Color.parseColor("#64748b"));
            info.addView(otpTv);
            info.addView(metaTv);
            row.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            Button copyB = makePillButton("Copy", "#e0e7ff", "#1d4ed8");
            copyB.setOnClickListener(v -> {
                GstOtpEngine.OtpNotifier.copyToClipboard(activity, entry.otp);
                toast("Copied: " + entry.otp);
            });
            LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
            cLp.leftMargin = dp(6);
            row.addView(copyB, cLp);

            if (fillCallback != null) {
                Button fillB = makePillButton("Fill", "#16a34a", "#ffffff");
                fillB.setOnClickListener(v -> {
                    fillCallback.onFillOtpInPortal(entry);
                    if (dialog != null) dialog.dismiss();
                });
                LinearLayout.LayoutParams fLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
                fLp.leftMargin = dp(6);
                row.addView(fillB, fLp);
            }

            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rowLp.topMargin = dp(6);
            historyContainer.addView(row, rowLp);
        }
    }

    private LinearLayout makeCard() {
        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(Color.WHITE);
        bg.setStroke(dp(1), Color.parseColor("#e2e8f0"));
        card.setBackground(bg);
        return card;
    }

    private LinearLayout.LayoutParams cardLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(10);
        return lp;
    }

    private TextView makeFieldLabel(String text) {
        TextView tv = new TextView(activity);
        tv.setText(text);
        tv.setTextSize(11.5f);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setTextColor(Color.parseColor("#334155"));
        tv.setPadding(0, dp(6), 0, dp(3));
        return tv;
    }

    private EditText makeInput(String hint, int inputType) {
        EditText et = new EditText(activity);
        et.setHint(hint);
        et.setInputType(inputType);
        et.setTextSize(13.5f);
        et.setTextColor(Color.parseColor("#0f172a"));
        et.setHintTextColor(Color.parseColor("#94a3b8"));
        et.setSingleLine(true);
        et.setPadding(dp(10), dp(8), dp(10), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(8));
        bg.setColor(Color.parseColor("#f8fafc"));
        bg.setStroke(dp(1), Color.parseColor("#cbd5e1"));
        et.setBackground(bg);
        return et;
    }

    private LinearLayout.LayoutParams fieldLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(4);
        return lp;
    }

    private View makeSwitchRow(String label, boolean initial, OnSwitchChange listener) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        TextView tv = new TextView(activity);
        tv.setText(label);
        tv.setTextSize(13.5f);
        tv.setTextColor(Color.parseColor("#0f172a"));
        row.addView(tv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Switch sw = new Switch(activity);
        sw.setChecked(initial);
        sw.setOnCheckedChangeListener((b, isChecked) -> listener.onChange(isChecked));
        row.addView(sw);
        return row;
    }

    private interface OnSwitchChange {
        void onChange(boolean checked);
    }

    private Button makePillButton(String text, String bgHex, String textHex) {
        Button b = new Button(activity);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(12.5f);
        b.setTypeface(null, Typeface.BOLD);
        b.setTextColor(Color.parseColor(textHex));
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(12), dp(4), dp(12), dp(4));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(10));
        bg.setColor(Color.parseColor(bgHex));
        b.setBackground(bg);
        return b;
    }

    private void toast(String msg) {
        Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show();
    }

    private int dp(int v) {
        return Math.round(v * activity.getResources().getDisplayMetrics().density);
    }
}
