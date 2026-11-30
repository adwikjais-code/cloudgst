import BackgroundTasks
import SwiftUI

@main
struct GstOtpNotifierApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var wasBackgrounded = false
    private static let bgTaskId = "com.adwik.gstotp.refresh"

    init() {
        NotificationManager.shared.configure()
        Self.registerBackgroundRefresh()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .onChange(of: scenePhase) { phase in
                    switch phase {
                    case .active:
                        ImapMonitor.shared.startIfEnabled()
                        if wasBackgrounded && OtpStore.shared.isServiceEnabled {
                            wasBackgrounded = false
                            ImapMonitor.shared.checkNow()
                        }
                    case .background:
                        wasBackgrounded = true
                        Self.scheduleBackgroundRefresh()
                    default:
                        break
                    }
                }
        }
    }

    private static func registerBackgroundRefresh() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: bgTaskId, using: nil) { task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            scheduleBackgroundRefresh()
            DispatchQueue.global(qos: .utility).async {
                _ = ImapMonitor.shared.oneShotCheck(manual: false)
                refreshTask.setTaskCompleted(success: true)
            }
            refreshTask.expirationHandler = {
                refreshTask.setTaskCompleted(success: false)
            }
        }
    }

    private static func scheduleBackgroundRefresh() {
        guard OtpStore.shared.isServiceEnabled else { return }
        let req = BGAppRefreshTaskRequest(identifier: bgTaskId)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(req)
    }
}
