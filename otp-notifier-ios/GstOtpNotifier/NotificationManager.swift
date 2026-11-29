import AudioToolbox
import Foundation
import UIKit
import UserNotifications

final class NotificationManager: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationManager()
    static let categoryId = "GST_OTP_CATEGORY"
    static let actionCopyId = "ACTION_COPY_OTP"

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self

        let copyAction = UNNotificationAction(
            identifier: Self.actionCopyId,
            title: "Copy OTP",
            options: []
        )
        let category = UNNotificationCategory(
            identifier: Self.categoryId,
            actions: [copyAction],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
    }

    func requestPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func notifyOtp(_ entry: OtpEntry, autoCopy: Bool) {
        if autoCopy {
            DispatchQueue.main.async {
                UIPasteboard.general.string = entry.otp
            }
        }
        AudioServicesPlaySystemSound(1007)

        let content = UNMutableNotificationContent()
        content.title = "\(entry.otp)  •  \(entry.clientName)"
        content.body = "\(entry.formRef)\(autoCopy ? " · Auto-copied" : " · Tap to copy")\nValid for 10 minutes"
        content.sound = .default
        content.categoryIdentifier = Self.categoryId
        content.userInfo = ["otp": entry.otp]
        if #available(iOS 15.0, *) {
            content.interruptionLevel = .active
        }

        let req = UNNotificationRequest(
            identifier: "gstotp_\(entry.otp)_\(Int(entry.timestampMs))",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if let otp = response.notification.request.content.userInfo["otp"] as? String, !otp.isEmpty {
            DispatchQueue.main.async {
                UIPasteboard.general.string = otp
            }
        }
        completionHandler()
    }
}
