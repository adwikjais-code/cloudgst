import Combine
import SwiftUI
import UIKit

struct ContentView: View {
    @ObservedObject private var store = OtpStore.shared
    private let monitor = ImapMonitor.shared

    @State private var emailInput: String = ""
    @State private var passInput: String = ""
    @State private var settingsExpanded: Bool = true
    @State private var toastMessage: String? = nil
    @State private var now: Date = Date()

    private let refreshTimer = Timer.publish(every: 30, on: .main, in: .common).autoconnect()

    private let brandPrimary = Color(red: 15/255, green: 82/255, blue: 186/255)
    private let surfaceBg = Color(red: 244/255, green: 246/255, blue: 250/255)

    var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                headerBar
                ScrollView {
                    VStack(spacing: 14) {
                        statusCard
                        ipadTipBanner
                        gmailSetupCard
                        recentOtpsSection
                    }
                    .padding(16)
                    .frame(maxWidth: 720)
                    .frame(maxWidth: .infinity)
                }
                .background(surfaceBg)
            }
            .background(surfaceBg.ignoresSafeArea())

            if let msg = toastMessage {
                Text(msg)
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .background(Color.black.opacity(0.82))
                    .cornerRadius(22)
                    .padding(.bottom, 22)
                    .transition(.opacity)
            }
        }
        .onAppear {
            emailInput = store.email
            passInput = store.appPassword
            let hasCreds = !emailInput.isEmpty && !passInput.isEmpty
            settingsExpanded = !hasCreds || !store.isServiceEnabled
            NotificationManager.shared.requestPermission()
            monitor.startIfEnabled()
        }
        .onReceive(refreshTimer) { date in
            now = date
        }
    }

    private var headerBar: some View {
        HStack {
            Text("GST OTP Notifier")
                .font(.title3.bold())
                .foregroundColor(.white)
            Spacer()
            Button("Test") {
                NotificationManager.shared.requestPermission()
                let demo = OtpEntry(
                    otp: "F94EDF",
                    clientName: "ASHIQUE ALI",
                    formRef: "GST REG-01",
                    timestampMs: Date().timeIntervalSince1970 * 1000,
                    emailUid: 0
                )
                NotificationManager.shared.notifyOtp(demo, autoCopy: store.isAutoCopyEnabled)
                showToast("Test OTP notification sent!")
            }
            .font(.subheadline.weight(.semibold))
            .foregroundColor(Color(red: 220/255, green: 232/255, blue: 1))
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .background(brandPrimary.ignoresSafeArea(edges: .top))
    }

    private var statusCard: some View {
        HStack(spacing: 10) {
            Circle()
                .fill(statusDotColor)
                .frame(width: 11, height: 11)
            Text(store.status)
                .font(.subheadline.bold())
                .foregroundColor(Color(red: 17/255, green: 24/255, blue: 39/255))
                .lineLimit(2)
            Spacer(minLength: 6)
            Button("Check") {
                if store.email.isEmpty || store.appPassword.isEmpty {
                    settingsExpanded = true
                    showToast("Pehle Gmail ID aur App Password save karein")
                    return
                }
                showToast("Checking recent GST emails...")
                monitor.checkNow { hits in
                    if hits > 0 {
                        showToast("Found \(hits) GST OTP!")
                    } else if hits == 0 {
                        showToast("No new GST OTP in last 60 min")
                    }
                }
            }
            .font(.caption.bold())
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(brandPrimary.opacity(0.45), lineWidth: 1))
            .foregroundColor(brandPrimary)

            Button(store.isServiceEnabled ? "Stop" : "Start") {
                if store.isServiceEnabled {
                    monitor.stop()
                } else {
                    saveAndStart()
                }
            }
            .font(.caption.bold())
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(brandPrimary)
            .foregroundColor(.white)
            .cornerRadius(8)
        }
        .padding(14)
        .background(Color.white)
        .cornerRadius(14)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.gray.opacity(0.18), lineWidth: 1))
    }

    private var ipadTipBanner: some View {
        HStack(alignment: .top, spacing: 10) {
            Text("⚡")
                .font(.subheadline)
            Text("iPad Tip: Split View ya Slide Over me CloudGST ke bagal me khula rakhein — mail aate hi 1 sec me instant OTP + Auto-Copy milega!")
                .font(.caption)
                .foregroundColor(Color(red: 30/255, green: 58/255, blue: 138/255))
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 239/255, green: 246/255, blue: 255/255))
        .cornerRadius(12)
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(brandPrimary.opacity(0.22), lineWidth: 1))
    }

    private var gmailSetupCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Gmail Account Setup")
                    .font(.subheadline.bold())
                    .foregroundColor(Color(red: 17/255, green: 24/255, blue: 39/255))
                Spacer()
                Button(settingsExpanded ? "Hide" : "Edit") {
                    withAnimation { settingsExpanded.toggle() }
                }
                .font(.subheadline.weight(.semibold))
                .foregroundColor(brandPrimary)
            }

            if settingsExpanded {
                TextField("Gmail ID (e.g. yourname@gmail.com)", text: $emailInput)
                    .keyboardType(.emailAddress)
                    .autocapitalization(.none)
                    .disableAutocorrection(true)
                    .padding(11)
                    .background(surfaceBg)
                    .cornerRadius(9)

                SecureField("16-digit Google App Password", text: $passInput)
                    .autocapitalization(.none)
                    .disableAutocorrection(true)
                    .padding(11)
                    .background(surfaceBg)
                    .cornerRadius(9)

                Toggle("Auto-copy OTP to clipboard on arrival", isOn: Binding(
                    get: { store.isAutoCopyEnabled },
                    set: { store.setAutoCopyEnabled($0) }
                ))
                .font(.footnote)
                .tint(brandPrimary)

                Button(action: saveAndStart) {
                    Text("Save & Start Monitoring")
                        .font(.subheadline.bold())
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(brandPrimary)
                        .foregroundColor(.white)
                        .cornerRadius(10)
                }
            }
        }
        .padding(14)
        .background(Color.white)
        .cornerRadius(14)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.gray.opacity(0.18), lineWidth: 1))
    }

    private var recentOtpsSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Recent GST OTPs")
                    .font(.subheadline.bold())
                    .foregroundColor(Color(red: 17/255, green: 24/255, blue: 39/255))
                Spacer()
                if !store.history.isEmpty {
                    Button("Clear") {
                        store.clearHistory()
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundColor(.gray)
                }
            }

            if store.history.isEmpty {
                Text("No GST OTPs received yet.")
                    .font(.footnote)
                    .foregroundColor(.gray)
                    .frame(maxWidth: .infinity)
                    .padding(24)
                    .background(Color.white)
                    .cornerRadius(14)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.gray.opacity(0.18), lineWidth: 1))
            } else {
                ForEach(store.history) { entry in
                    otpRow(entry)
                }
            }
        }
    }

    private func otpRow(_ entry: OtpEntry) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(entry.otp)
                    .font(.system(size: 24, weight: .bold, design: .monospaced))
                    .foregroundColor(brandPrimary)
                Text(entry.clientName)
                    .font(.subheadline.bold())
                    .foregroundColor(Color(red: 17/255, green: 24/255, blue: 39/255))
                Text(metaLine(for: entry))
                    .font(.caption)
                    .foregroundColor(.gray)
            }
            Spacer()
            Button("Copy") {
                UIPasteboard.general.string = entry.otp
                showToast("Copied: \(entry.otp)")
            }
            .font(.subheadline.bold())
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(brandPrimary)
            .foregroundColor(.white)
            .cornerRadius(9)
        }
        .padding(14)
        .background(Color.white)
        .cornerRadius(14)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.gray.opacity(0.18), lineWidth: 1))
    }

    private var statusDotColor: Color {
        if store.status.hasPrefix("Listening") { return Color(red: 22/255, green: 163/255, blue: 74/255) }
        if store.status.hasPrefix("Login failed") { return Color(red: 220/255, green: 38/255, blue: 38/255) }
        if store.isServiceEnabled { return Color(red: 217/255, green: 119/255, blue: 6/255) }
        return Color.gray
    }

    private func metaLine(for entry: OtpEntry) -> String {
        let entryDate = Date(timeIntervalSince1970: entry.timestampMs / 1000.0)
        let ageMin = max(0, Int(now.timeIntervalSince(entryDate) / 60))
        let validity = ageMin < 10 ? "~\(10 - ageMin)m left" : "Expired"
        let fmt = DateFormatter()
        fmt.dateFormat = "hh:mm a"
        return "\(entry.formRef)  ·  \(fmt.string(from: entryDate))  ·  \(validity)"
    }

    private func saveAndStart() {
        let email = emailInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let pass = passInput.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
        if email.isEmpty || !email.contains("@") {
            showToast("Valid Gmail ID daalein")
            return
        }
        if pass.count < 16 {
            showToast("16-character Google App Password daalein")
            return
        }
        NotificationManager.shared.requestPermission()
        store.saveCredentials(email: email, appPassword: pass)
        monitor.start()
        withAnimation { settingsExpanded = false }
        showToast("GST OTP Monitor started")
    }

    private func showToast(_ msg: String) {
        withAnimation { toastMessage = msg }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) {
            if toastMessage == msg {
                withAnimation { toastMessage = nil }
            }
        }
    }
}
