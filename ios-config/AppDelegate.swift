import UIKit
import Capacitor
import UserNotifications
import BackgroundTasks
#if canImport(GoogleSignIn)
import GoogleSignIn
#endif

/*
 * ios/App/App/AppDelegate.swift
 * Capacitor 6 + APNs (Slot Merkezi & diğer uzak bildirimler) + iOS BGAppRefreshTask
 * (cihaz içi arka plan Slot Merkezi yedeği) + Yerel Kilit Ekranı GPX Bildirimi
 * + Yerel Google Sign-In URL yönlendirmesi.
 */
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?
    private let slotRefreshTaskId = "com.eeteam.aviadox.slotrefresh"

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        if #available(iOS 13.0, *) {
            BGTaskScheduler.shared.register(
                forTaskWithIdentifier: slotRefreshTaskId,
                using: nil
            ) { [weak self] task in
                guard let refreshTask = task as? BGAppRefreshTask else {
                    task.setTaskCompleted(success: false)
                    return
                }
                self?.handleSlotAppRefresh(task: refreshTask)
            }
        }
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        scheduleSlotAppRefresh()
    }

    private func scheduleSlotAppRefresh() {
        if #available(iOS 13.0, *) {
            let request = BGAppRefreshTaskRequest(identifier: slotRefreshTaskId)
            request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
            do {
                try BGTaskScheduler.shared.submit(request)
            } catch {
                print("AviaDoX BGAppRefreshTask planlanamadı: \(error)")
            }
        }
    }

    @available(iOS 13.0, *)
    private func handleSlotAppRefresh(task: BGAppRefreshTask) {
        scheduleSlotAppRefresh()

        var finished = false
        let finish: (Bool) -> Void = { success in
            if !finished {
                finished = true
                task.setTaskCompleted(success: success)
            }
        }

        task.expirationHandler = {
            finish(false)
        }

        DispatchQueue.main.async { [weak self] in
            if let bridgeVC = self?.window?.rootViewController as? CAPBridgeViewController,
               let webView = bridgeVC.webView {
                webView.evaluateJavaScript(
                    "window.dispatchEvent(new Event('aviadox:slot-bg-refresh'));"
                ) { _, err in
                    DispatchQueue.main.asyncAfter(deadline: .now() + 8.0) {
                        finish(err == nil)
                    }
                }
            } else {
                finish(false)
            }
        }
    }

    // APNs cihaz token'ını Capacitor PushNotifications eklentisine iletir (Slot Merkezi ve diğer push bildirimleri için)
    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        NotificationCenter.default.post(
            name: .capacitorDidRegisterForRemoteNotifications,
            object: deviceToken
        )
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        NotificationCenter.default.post(
            name: .capacitorDidFailToRegisterForRemoteNotifications,
            object: error
        )
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        #if canImport(GoogleSignIn)
        if GIDSignIn.sharedInstance.handle(url) {
            return true
        }
        #endif
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(
            application,
            continue: userActivity,
            restorationHandler: restorationHandler
        )
    }
}
