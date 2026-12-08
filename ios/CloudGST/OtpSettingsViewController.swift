import UIKit

/// Native iPad / iPhone modal sheet to configure Built-in GST OTP Auto-Fill (Gmail IMAP IDLE)
/// and view/copy/fill recent GST OTPs without losing the active GST Portal session.
final class OtpSettingsViewController: UIViewController {
    /// Optional callback supplied when opened from inside GST Portal (`PortalLoginViewController`)
    /// so the user can 1-tap "Fill" any recent OTP directly into the open portal page.
    var onFillOtpInPortal: ((GstOtpEntry) -> Void)?

    private let store = GstOtpStore.shared
    private let monitor = GstOtpImapMonitor.shared

    private let brandPrimary = UIColor(red: 0x0F / 255.0, green: 0x52 / 255.0, blue: 0xBA / 255.0, alpha: 1.0)
    private let surfaceBg = UIColor(red: 0xF4 / 255.0, green: 0xF6 / 255.0, blue: 0xFA / 255.0, alpha: 1.0)

    private let scrollView = UIScrollView()
    private let contentStack = UIStackView()

    private let statusDot = UIView()
    private let statusLabel = UILabel()
    private let toggleMonitorBtn = UIButton(type: .system)
    private let checkNowBtn = UIButton(type: .system)

    private let emailField = UITextField()
    private let passField = UITextField()
    private let mailboxField = UITextField()
    private let autoFillSwitch = UISwitch()
    private let autoCopySwitch = UISwitch()
    private let credsContainer = UIStackView()
    private let toggleCredsBtn = UIButton(type: .system)
    private var credsExpanded = true

    private let historyStack = UIStackView()
    private let emptyLabel = UILabel()
    private let clearHistoryBtn = UIButton(type: .system)

    private var stateObserver: NSObjectProtocol?

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "GST OTP Auto-Fill"
        view.backgroundColor = surfaceBg

        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: "Done",
            style: .done,
            target: self,
            action: #selector(closeTapped)
        )
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: "Test",
            style: .plain,
            target: self,
            action: #selector(testTapped)
        )

        setupLayout()
        loadInitialValues()
        refreshUI()

        stateObserver = NotificationCenter.default.addObserver(
            forName: .cloudGstOtpStateChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.refreshUI()
        }
    }

    deinit {
        if let obs = stateObserver {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    private func setupLayout() {
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.keyboardDismissMode = .interactive
        view.addSubview(scrollView)

        contentStack.axis = .vertical
        contentStack.spacing = 14
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(contentStack)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            contentStack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 16),
            contentStack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 16),
            contentStack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -16),
            contentStack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -24)
        ])

        contentStack.addArrangedSubview(buildStatusCard())
        contentStack.addArrangedSubview(buildInfoBanner())
        contentStack.addArrangedSubview(buildSetupCard())
        contentStack.addArrangedSubview(buildHistorySection())
    }

    private func makeCard() -> UIView {
        let v = UIView()
        v.backgroundColor = .white
        v.layer.cornerRadius = 14
        v.layer.borderWidth = 1
        v.layer.borderColor = UIColor.black.withAlphaComponent(0.08).cgColor
        return v
    }

    private func buildStatusCard() -> UIView {
        let card = makeCard()
        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(row)

        statusDot.layer.cornerRadius = 5.5
        statusDot.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            statusDot.widthAnchor.constraint(equalToConstant: 11),
            statusDot.heightAnchor.constraint(equalToConstant: 11)
        ])

        statusLabel.font = .systemFont(ofSize: 14, weight: .bold)
        statusLabel.textColor = UIColor(red: 0x11 / 255.0, green: 0x18 / 255.0, blue: 0x27 / 255.0, alpha: 1.0)
        statusLabel.numberOfLines = 2
        statusLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        checkNowBtn.setTitle("Check", for: .normal)
        checkNowBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        checkNowBtn.setTitleColor(brandPrimary, for: .normal)
        checkNowBtn.layer.cornerRadius = 8
        checkNowBtn.layer.borderWidth = 1
        checkNowBtn.layer.borderColor = brandPrimary.withAlphaComponent(0.45).cgColor
        checkNowBtn.contentEdgeInsets = UIEdgeInsets(top: 7, left: 12, bottom: 7, right: 12)
        checkNowBtn.addTarget(self, action: #selector(checkNowTapped), for: .touchUpInside)

        toggleMonitorBtn.setTitle("Start", for: .normal)
        toggleMonitorBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        toggleMonitorBtn.setTitleColor(.white, for: .normal)
        toggleMonitorBtn.backgroundColor = brandPrimary
        toggleMonitorBtn.layer.cornerRadius = 8
        toggleMonitorBtn.contentEdgeInsets = UIEdgeInsets(top: 7, left: 14, bottom: 7, right: 14)
        toggleMonitorBtn.addTarget(self, action: #selector(toggleMonitorTapped), for: .touchUpInside)

        row.addArrangedSubview(statusDot)
        row.addArrangedSubview(statusLabel)
        row.addArrangedSubview(checkNowBtn)
        row.addArrangedSubview(toggleMonitorBtn)

        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            row.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            row.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            row.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14)
        ])
        return card
    }

    private func buildInfoBanner() -> UIView {
        let v = UIView()
        v.backgroundColor = UIColor(red: 0xEF / 255.0, green: 0xF6 / 255.0, blue: 0xFF / 255.0, alpha: 1.0)
        v.layer.cornerRadius = 12
        v.layer.borderWidth = 1
        v.layer.borderColor = brandPrimary.withAlphaComponent(0.22).cgColor

        let lbl = UILabel()
        lbl.text = "⚡ Built-in GST Portal Auto-Fill: Jaise hi GST Portal par EVC ya Login OTP aayega (~1 sec me), CloudGST khud OTP box me fill kar dega. Final VALIDATE/VERIFY tap aap khud karein."
        lbl.font = .systemFont(ofSize: 12.5, weight: .medium)
        lbl.textColor = UIColor(red: 0x1E / 255.0, green: 0x3A / 255.0, blue: 0x8A / 255.0, alpha: 1.0)
        lbl.numberOfLines = 0
        lbl.translatesAutoresizingMaskIntoConstraints = false
        v.addSubview(lbl)

        NSLayoutConstraint.activate([
            lbl.topAnchor.constraint(equalTo: v.topAnchor, constant: 10),
            lbl.leadingAnchor.constraint(equalTo: v.leadingAnchor, constant: 12),
            lbl.trailingAnchor.constraint(equalTo: v.trailingAnchor, constant: -12),
            lbl.bottomAnchor.constraint(equalTo: v.bottomAnchor, constant: -10)
        ])
        return v
    }

    private func buildSetupCard() -> UIView {
        let card = makeCard()
        let outer = UIStackView()
        outer.axis = .vertical
        outer.spacing = 10
        outer.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(outer)

        let hdr = UIStackView()
        hdr.axis = .horizontal
        hdr.alignment = .center
        let titleLbl = UILabel()
        titleLbl.text = "Gmail Account Setup (iOS Keychain)"
        titleLbl.font = .systemFont(ofSize: 14, weight: .bold)
        titleLbl.textColor = UIColor(red: 0x11 / 255.0, green: 0x18 / 255.0, blue: 0x27 / 255.0, alpha: 1.0)
        toggleCredsBtn.setTitle("Hide", for: .normal)
        toggleCredsBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .semibold)
        toggleCredsBtn.setTitleColor(brandPrimary, for: .normal)
        toggleCredsBtn.addTarget(self, action: #selector(toggleCredsTapped), for: .touchUpInside)
        hdr.addArrangedSubview(titleLbl)
        hdr.addArrangedSubview(UIView())
        hdr.addArrangedSubview(toggleCredsBtn)
        outer.addArrangedSubview(hdr)

        credsContainer.axis = .vertical
        credsContainer.spacing = 10

        styleInput(emailField, placeholder: "Gmail ID (e.g. yourname@gmail.com)", isSecure: false)
        emailField.keyboardType = .emailAddress
        styleInput(passField, placeholder: "16-digit Google App Password", isSecure: true)
        styleInput(mailboxField, placeholder: "Gmail Folder / Label (default: INBOX)", isSecure: false)

        autoFillSwitch.onTintColor = brandPrimary
        autoFillSwitch.addTarget(self, action: #selector(autoFillChanged), for: .valueChanged)
        let autoFillRow = makeToggleRow("Auto-fill OTP in GST Portal", toggle: autoFillSwitch)

        autoCopySwitch.onTintColor = brandPrimary
        autoCopySwitch.addTarget(self, action: #selector(autoCopyChanged), for: .valueChanged)
        let autoCopyRow = makeToggleRow("Auto-copy OTP to Clipboard", toggle: autoCopySwitch)

        let saveBtn = UIButton(type: .system)
        saveBtn.setTitle("Save & Start Turbo OTP Monitor", for: .normal)
        saveBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        saveBtn.setTitleColor(.white, for: .normal)
        saveBtn.backgroundColor = brandPrimary
        saveBtn.layer.cornerRadius = 10
        saveBtn.contentEdgeInsets = UIEdgeInsets(top: 12, left: 16, bottom: 12, right: 16)
        saveBtn.addTarget(self, action: #selector(saveAndStartTapped), for: .touchUpInside)

        credsContainer.addArrangedSubview(emailField)
        credsContainer.addArrangedSubview(passField)
        credsContainer.addArrangedSubview(mailboxField)
        credsContainer.addArrangedSubview(autoFillRow)
        credsContainer.addArrangedSubview(autoCopyRow)
        credsContainer.addArrangedSubview(saveBtn)

        outer.addArrangedSubview(credsContainer)

        NSLayoutConstraint.activate([
            outer.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            outer.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            outer.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            outer.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14)
        ])
        return card
    }

    private func styleInput(_ tf: UITextField, placeholder: String, isSecure: Bool) {
        tf.placeholder = placeholder
        tf.isSecureTextEntry = isSecure
        tf.autocapitalizationType = .none
        tf.autocorrectionType = .no
        tf.font = .systemFont(ofSize: 14)
        tf.backgroundColor = surfaceBg
        tf.layer.cornerRadius = 9
        tf.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
        tf.leftViewMode = .always
        tf.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
        tf.rightViewMode = .always
        tf.heightAnchor.constraint(equalToConstant: 44).isActive = true
    }

    private func makeToggleRow(_ title: String, toggle: UISwitch) -> UIView {
        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        let lbl = UILabel()
        lbl.text = title
        lbl.font = .systemFont(ofSize: 13.5, weight: .medium)
        lbl.textColor = UIColor(red: 0x1F / 255.0, green: 0x29 / 255.0, blue: 0x37 / 255.0, alpha: 1.0)
        row.addArrangedSubview(lbl)
        row.addArrangedSubview(UIView())
        row.addArrangedSubview(toggle)
        return row
    }

    private func buildHistorySection() -> UIView {
        let wrap = UIStackView()
        wrap.axis = .vertical
        wrap.spacing = 8

        let hdr = UIStackView()
        hdr.axis = .horizontal
        hdr.alignment = .center
        let lbl = UILabel()
        lbl.text = "Recent GST OTPs"
        lbl.font = .systemFont(ofSize: 14, weight: .bold)
        lbl.textColor = UIColor(red: 0x11 / 255.0, green: 0x18 / 255.0, blue: 0x27 / 255.0, alpha: 1.0)
        clearHistoryBtn.setTitle("Clear", for: .normal)
        clearHistoryBtn.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .semibold)
        clearHistoryBtn.setTitleColor(.systemGray, for: .normal)
        clearHistoryBtn.addTarget(self, action: #selector(clearHistoryTapped), for: .touchUpInside)
        hdr.addArrangedSubview(lbl)
        hdr.addArrangedSubview(UIView())
        hdr.addArrangedSubview(clearHistoryBtn)
        wrap.addArrangedSubview(hdr)

        emptyLabel.text = "No GST OTPs received yet."
        emptyLabel.font = .systemFont(ofSize: 13)
        emptyLabel.textColor = .systemGray
        emptyLabel.textAlignment = .center
        emptyLabel.backgroundColor = .white
        emptyLabel.layer.cornerRadius = 14
        emptyLabel.layer.masksToBounds = true
        emptyLabel.heightAnchor.constraint(equalToConstant: 64).isActive = true
        wrap.addArrangedSubview(emptyLabel)

        historyStack.axis = .vertical
        historyStack.spacing = 8
        wrap.addArrangedSubview(historyStack)
        return wrap
    }

    private func loadInitialValues() {
        emailField.text = store.email
        passField.text = store.appPassword
        mailboxField.text = store.mailbox
        autoFillSwitch.isOn = store.isAutoFillEnabled
        autoCopySwitch.isOn = store.isAutoCopyEnabled
        credsExpanded = !store.hasCredentials || !store.isServiceEnabled
        applyCredsVisibility()
    }

    private func applyCredsVisibility() {
        credsContainer.isHidden = !credsExpanded
        toggleCredsBtn.setTitle(credsExpanded ? "Hide" : "Edit", for: .normal)
    }

    private func refreshUI() {
        let st = store.status
        let active = store.isServiceEnabled
        statusLabel.text = st
        toggleMonitorBtn.setTitle(active ? "Stop" : "Start", for: .normal)
        toggleMonitorBtn.backgroundColor = active
            ? UIColor(red: 0xDC / 255.0, green: 0x26 / 255.0, blue: 0x26 / 255.0, alpha: 1.0)
            : brandPrimary

        if st.hasPrefix("Listening") {
            statusDot.backgroundColor = UIColor(red: 0x16 / 255.0, green: 0xA3 / 255.0, blue: 0x4A / 255.0, alpha: 1.0)
        } else if st.hasPrefix("Login failed") {
            statusDot.backgroundColor = UIColor(red: 0xDC / 255.0, green: 0x26 / 255.0, blue: 0x26 / 255.0, alpha: 1.0)
        } else if active {
            statusDot.backgroundColor = UIColor(red: 0xD9 / 255.0, green: 0x77 / 255.0, blue: 0x06 / 255.0, alpha: 1.0)
        } else {
            statusDot.backgroundColor = .systemGray
        }

        renderHistory()
    }

    private func renderHistory() {
        historyStack.arrangedSubviews.forEach {
            historyStack.removeArrangedSubview($0)
            $0.removeFromSuperview()
        }
        let list = store.getHistory()
        emptyLabel.isHidden = !list.isEmpty
        clearHistoryBtn.isHidden = list.isEmpty

        let fmt = DateFormatter()
        fmt.dateFormat = "hh:mm a"
        let now = Date()

        for (idx, entry) in list.enumerated() {
            let card = makeCard()
            let row = UIStackView()
            row.axis = .horizontal
            row.alignment = .center
            row.spacing = 10
            row.translatesAutoresizingMaskIntoConstraints = false
            card.addSubview(row)

            let info = UIStackView()
            info.axis = .vertical
            info.spacing = 2

            let otpLbl = UILabel()
            otpLbl.text = entry.otp
            otpLbl.font = .monospacedSystemFont(ofSize: 22, weight: .bold)
            otpLbl.textColor = brandPrimary

            let clientLbl = UILabel()
            clientLbl.text = entry.clientName
            clientLbl.font = .systemFont(ofSize: 13.5, weight: .bold)
            clientLbl.textColor = UIColor(red: 0x11 / 255.0, green: 0x18 / 255.0, blue: 0x27 / 255.0, alpha: 1.0)

            let d = Date(timeIntervalSince1970: entry.timestampMs / 1000.0)
            let ageMin = max(0, Int(now.timeIntervalSince(d) / 60))
            let validity = ageMin < 10 ? "~\(10 - ageMin)m left" : "Expired"
            let metaLbl = UILabel()
            metaLbl.text = "\(entry.formRef) · \(fmt.string(from: d)) · \(validity)"
            metaLbl.font = .systemFont(ofSize: 11.5)
            metaLbl.textColor = .systemGray

            info.addArrangedSubview(otpLbl)
            info.addArrangedSubview(clientLbl)
            info.addArrangedSubview(metaLbl)

            row.addArrangedSubview(info)
            row.addArrangedSubview(UIView())

            if onFillOtpInPortal != nil {
                let fillBtn = UIButton(type: .system)
                fillBtn.setTitle("Fill", for: .normal)
                fillBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
                fillBtn.setTitleColor(.white, for: .normal)
                fillBtn.backgroundColor = UIColor(red: 0x16 / 255.0, green: 0xA3 / 255.0, blue: 0x4A / 255.0, alpha: 1.0)
                fillBtn.layer.cornerRadius = 8
                fillBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
                fillBtn.tag = idx
                fillBtn.addTarget(self, action: #selector(fillEntryTapped(_:)), for: .touchUpInside)
                row.addArrangedSubview(fillBtn)
            }

            let copyBtn = UIButton(type: .system)
            copyBtn.setTitle("Copy", for: .normal)
            copyBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
            copyBtn.setTitleColor(.white, for: .normal)
            copyBtn.backgroundColor = brandPrimary
            copyBtn.layer.cornerRadius = 8
            copyBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
            copyBtn.tag = idx
            copyBtn.addTarget(self, action: #selector(copyEntryTapped(_:)), for: .touchUpInside)
            row.addArrangedSubview(copyBtn)

            NSLayoutConstraint.activate([
                row.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
                row.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
                row.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
                row.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12)
            ])
            historyStack.addArrangedSubview(card)
        }
    }

    @objc private func closeTapped() {
        dismiss(animated: true)
    }

    @objc private func testTapped() {
        GstOtpNotificationCenter.shared.requestPermission()
        let demo = GstOtpEntry(
            otp: "F94EDF",
            clientName: "ASHIQUE ALI",
            formRef: "GSTR-3B EVC",
            timestampMs: Date().timeIntervalSince1970 * 1000.0,
            emailUid: 0
        )
        // Test ke liye fake OTP kabhi clipboard/portal ke asli OTP box me na jaye
        // (auto-copy + auto-fill dono default ON hote hain, isliye Test dabate hi galat OTP
        //  validate hone chala jata tha) — sirf notification + sound test hota hai.
        GstOtpNotificationCenter.shared.dispatchOtpArrival(demo, autoActions: false)
        showToast("Test notification bheja (clipboard/auto-fill skip)")
    }

    @objc private func toggleCredsTapped() {
        credsExpanded.toggle()
        applyCredsVisibility()
    }

    @objc private func autoFillChanged() {
        store.setAutoFillEnabled(autoFillSwitch.isOn)
    }

    @objc private func autoCopyChanged() {
        store.setAutoCopyEnabled(autoCopySwitch.isOn)
    }

    @objc private func toggleMonitorTapped() {
        if store.isServiceEnabled {
            monitor.stop()
            refreshUI()
        } else {
            saveAndStartTapped()
        }
    }

    @objc private func saveAndStartTapped() {
        view.endEditing(true)
        let email = (emailField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let pass = (passField.text ?? "").replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
        if email.isEmpty || !email.contains("@") {
            showToast("Valid Gmail ID daalein")
            return
        }
        if pass.count < 16 {
            showToast("16-character Google App Password daalein")
            return
        }
        GstOtpNotificationCenter.shared.requestPermission()
        store.saveCredentials(email: email, appPassword: pass)
        store.setMailbox(mailboxField.text ?? "INBOX")
        store.setAutoFillEnabled(autoFillSwitch.isOn)
        store.setAutoCopyEnabled(autoCopySwitch.isOn)
        monitor.start()
        credsExpanded = false
        applyCredsVisibility()
        refreshUI()
        showToast("Turbo GST OTP Monitor started!")
    }

    @objc private func checkNowTapped() {
        guard store.hasCredentials else {
            credsExpanded = true
            applyCredsVisibility()
            showToast("Pehle Gmail ID aur App Password save karein")
            return
        }
        showToast("Checking recent GST emails...")
        monitor.checkNow { [weak self] hits in
            if hits > 0 {
                self?.showToast("Found \(hits) new GST OTP!")
            } else {
                self?.showToast("No new GST OTP in last 10 min")
            }
            self?.refreshUI()
        }
    }

    @objc private func clearHistoryTapped() {
        store.clearHistory()
        refreshUI()
    }

    @objc private func copyEntryTapped(_ sender: UIButton) {
        let list = store.getHistory()
        guard sender.tag >= 0, sender.tag < list.count else { return }
        let entry = list[sender.tag]
        UIPasteboard.general.string = entry.otp
        showToast("Copied: \(entry.otp)")
    }

    @objc private func fillEntryTapped(_ sender: UIButton) {
        let list = store.getHistory()
        guard sender.tag >= 0, sender.tag < list.count else { return }
        let entry = list[sender.tag]
        UIPasteboard.general.string = entry.otp
        let handler = onFillOtpInPortal
        dismiss(animated: true) {
            handler?(entry)
        }
    }

    private func showToast(_ msg: String) {
        let lbl = UILabel()
        lbl.text = "  \(msg)  "
        lbl.font = .systemFont(ofSize: 13, weight: .semibold)
        lbl.textColor = .white
        lbl.backgroundColor = UIColor.black.withAlphaComponent(0.84)
        lbl.layer.cornerRadius = 18
        lbl.clipsToBounds = true
        lbl.textAlignment = .center
        lbl.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(lbl)
        NSLayoutConstraint.activate([
            lbl.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            lbl.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -18),
            lbl.heightAnchor.constraint(equalToConstant: 36),
            lbl.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.9)
        ])
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) {
            UIView.animate(withDuration: 0.25, animations: { lbl.alpha = 0 }) { _ in lbl.removeFromSuperview() }
        }
    }
}
