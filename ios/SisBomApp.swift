import SwiftUI
import Combine
import UIKit
import WebKit
import UserNotifications
import AVFoundation
import AudioToolbox
import MediaPlayer
import CoreLocation
import Security
import FirebaseCore
import FirebaseAuth
import FirebaseFirestore
import FirebaseMessaging
import FirebaseDatabase

// ============================================================================
// 0. KEYCHAIN PERSISTENTE (SOBREVIVE A DESINSTALACIÓN Y REINSTALACIÓN EN iOS)
// ============================================================================
enum SentinelKeychain {
    private static let service = "com.misisbom.sisbom.v3.keychain"

    static func get(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func set(_ key: String, value: String) {
        guard let data = value.data(using: .utf8) else { return }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    static func remove(_ key: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
    }

    static func getOrCreateDeviceId() -> String {
        if let existing = get("hw_device_id"), !existing.isEmpty {
            return existing
        }
        let vendorId = UIDevice.current.identifierForVendor?.uuidString ?? UUID().uuidString
        let newId = "ios-hw-\(vendorId)"
        set("hw_device_id", value: newId)
        return newId
    }
}

// ============================================================================
// 1. GESTOR DE UBICACIÓN GPS EN SEGUNDO PLANO EN iOS -> EXCLUSIVAMENTE A RTDB
// ============================================================================
final class IOSLocationService: NSObject, CLLocationManagerDelegate {
    static let shared = IOSLocationService()
    private let manager = CLLocationManager()
    private(set) var isTracking: Bool = false
    private(set) var isStandbyKeepAlive: Bool = false
    private var isDispatchRequestWatching: Bool = false
    private var pendingOneShotGps: Bool = false
    private var activeServiceId: String?
    private var activeUserId: String?
    private var activeNombre: String?
    private var activeRango: String?
    private var activeCompania: String?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.pausesLocationUpdatesAutomatically = false
    }

    func requestAlwaysPermissions() {
        let status: CLAuthorizationStatus
        if #available(iOS 14.0, *) {
            status = manager.authorizationStatus
        } else {
            status = CLLocationManager.authorizationStatus()
        }
        let defaults = UserDefaults.standard
        if status == .notDetermined {
            defaults.set(true, forKey: "IOS_ASKED_WHEN_IN_USE_LOCATION")
            DispatchQueue.main.async {
                self.manager.requestWhenInUseAuthorization()
            }
        } else if status == .authorizedWhenInUse {
            if !defaults.bool(forKey: "IOS_ASKED_ALWAYS_LOCATION") {
                defaults.set(true, forKey: "IOS_ASKED_ALWAYS_LOCATION")
                DispatchQueue.main.async {
                    self.manager.requestAlwaysAuthorization()
                }
            }
        }
        syncPermissionsToWebView()
        updateStandbyKeepAlive()
    }

    func requestNotificationsPermission() {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            let needsCriticalUpgrade = (
                settings.authorizationStatus != .notDetermined &&
                settings.criticalAlertSetting == .notSupported &&
                !UserDefaults.standard.bool(forKey: "IOS_CRITICAL_ALERT_PROMPTED_V1")
            )
            if settings.authorizationStatus == .notDetermined || needsCriticalUpgrade {
                UserDefaults.standard.set(true, forKey: "IOS_CRITICAL_ALERT_PROMPTED_V1")
                var opts: UNAuthorizationOptions = [.alert, .badge, .sound, .criticalAlert]
                if #available(iOS 15.0, *) {
                    opts.insert(.timeSensitive)
                }
                center.requestAuthorization(options: opts) { _, _ in
                    UserDefaults.standard.set(true, forKey: "IOS_NOTIF_DETERMINED")
                    DispatchQueue.main.async {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                    self.syncPermissionsToWebView()
                }
            } else {
                UserDefaults.standard.set(true, forKey: "IOS_NOTIF_DETERMINED")
                DispatchQueue.main.async {
                    UIApplication.shared.registerForRemoteNotifications()
                }
                self.syncPermissionsToWebView()
            }
        }
    }

    func requestInitialIosPermissions() {
        let center = UNUserNotificationCenter.current()
        let requestLocIfNeeded = {
            DispatchQueue.main.async {
                let locStatus: CLAuthorizationStatus
                if #available(iOS 14.0, *) {
                    locStatus = self.manager.authorizationStatus
                } else {
                    locStatus = CLLocationManager.authorizationStatus()
                }
                if locStatus == .notDetermined {
                    UserDefaults.standard.set(true, forKey: "IOS_ASKED_WHEN_IN_USE_LOCATION")
                    self.manager.requestWhenInUseAuthorization()
                } else if locStatus == .authorizedWhenInUse && !UserDefaults.standard.bool(forKey: "IOS_ASKED_ALWAYS_LOCATION") {
                    UserDefaults.standard.set(true, forKey: "IOS_ASKED_ALWAYS_LOCATION")
                    self.manager.requestAlwaysAuthorization()
                }
                self.syncPermissionsToWebView()
                self.updateStandbyKeepAlive()
            }
        }

        center.getNotificationSettings { settings in
            let needsCriticalUpgrade = (
                settings.authorizationStatus != .notDetermined &&
                settings.criticalAlertSetting == .notSupported &&
                !UserDefaults.standard.bool(forKey: "IOS_CRITICAL_ALERT_PROMPTED_V1")
            )
            if settings.authorizationStatus == .notDetermined || needsCriticalUpgrade {
                UserDefaults.standard.set(true, forKey: "IOS_CRITICAL_ALERT_PROMPTED_V1")
                var opts: UNAuthorizationOptions = [.alert, .badge, .sound, .criticalAlert]
                if #available(iOS 15.0, *) {
                    opts.insert(.timeSensitive)
                }
                center.requestAuthorization(options: opts) { _, _ in
                    UserDefaults.standard.set(true, forKey: "IOS_NOTIF_DETERMINED")
                    DispatchQueue.main.async {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                    self.syncPermissionsToWebView()
                    requestLocIfNeeded()
                }
            } else {
                UserDefaults.standard.set(true, forKey: "IOS_NOTIF_DETERMINED")
                DispatchQueue.main.async {
                    UIApplication.shared.registerForRemoteNotifications()
                }
                requestLocIfNeeded()
            }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if #available(iOS 14.0, *) {
            let defaults = UserDefaults.standard
            if manager.authorizationStatus == .authorizedWhenInUse && !defaults.bool(forKey: "IOS_ASKED_ALWAYS_LOCATION") {
                defaults.set(true, forKey: "IOS_ASKED_ALWAYS_LOCATION")
                manager.requestAlwaysAuthorization()
            }
        }
        syncPermissionsToWebView()
        updateStandbyKeepAlive()
        syncComunaRegionMonitoring(force: false)
    }

    func currentSynchronousPerms() -> (fine: Bool, bg: Bool, notif: Bool, locNotDetermined: Bool, notifNotDetermined: Bool) {
        let status: CLAuthorizationStatus
        if #available(iOS 14.0, *) {
            status = manager.authorizationStatus
        } else {
            status = CLLocationManager.authorizationStatus()
        }
        let fine = (status == .authorizedAlways || status == .authorizedWhenInUse)
        let bg = (status == .authorizedAlways)
        let locNotDetermined = (status == .notDetermined)
        let notif = UserDefaults.standard.bool(forKey: "IOS_NOTIF_GRANTED")
        let notifDetermined = UserDefaults.standard.bool(forKey: "IOS_NOTIF_DETERMINED")
        return (fine, bg, notif, locNotDetermined, !notifDetermined)
    }

    func syncPermissionsToWebView() {
        let status: CLAuthorizationStatus
        if #available(iOS 14.0, *) {
            status = manager.authorizationStatus
        } else {
            status = CLLocationManager.authorizationStatus()
        }
        let fine = (status == .authorizedAlways || status == .authorizedWhenInUse)
        let bg = (status == .authorizedAlways)
        let locNotDetermined = (status == .notDetermined)
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let notifGranted = (
                settings.authorizationStatus == .authorized ||
                settings.authorizationStatus == .provisional ||
                settings.authorizationStatus == .ephemeral
            )
            let notifNotDetermined = (settings.authorizationStatus == .notDetermined)
            let defaults = UserDefaults.standard
            defaults.set(notifGranted, forKey: "IOS_NOTIF_GRANTED")
            defaults.set(!notifNotDetermined, forKey: "IOS_NOTIF_DETERMINED")
            if !locNotDetermined && !notifNotDetermined {
                defaults.set("true", forKey: "WEBSTORAGE_@sentinel_one_location_disclosed_v3")
            }
            DispatchQueue.main.async {
                guard let wv = AppDelegate.sharedWebView else { return }
                let js = """
                (function() {
                    try {
                        window.__SENTINEL_IOS_PERMS__ = {
                            fineLocation: \(fine ? "true" : "false"),
                            backgroundLocation: \(bg ? "true" : "false"),
                            overlay: true,
                            batteryUnrestricted: true,
                            notifications: \(notifGranted ? "true" : "false"),
                            locNotDetermined: \(locNotDetermined ? "true" : "false"),
                            notifNotDetermined: \(notifNotDetermined ? "true" : "false")
                        };
                        if (\(!locNotDetermined && !notifNotDetermined ? "true" : "false") && window.localStorage) {
                            window.localStorage.setItem('@sentinel_one_location_disclosed_v3', 'true');
                        }
                        window.dispatchEvent(new CustomEvent('sentinelPermissionsChanged'));
                    } catch (e) {}
                })();
                """
                wv.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    func updateStandbyKeepAlive() {
        let defaults = UserDefaults.standard
        let isAirplane = defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "SILENCIO_ABSOLUTO")
        let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "0").trimmingCharacters(in: .whitespacesAndNewlines)

        // REGLA ESTRICTA GPS: Jamás activar GPS en standby ni si enServicio == "0" o "-X" (permite GPS cuando fue identificado en servicio/salida desde CAD o NAV)
        if isAirplane || enServicio.isEmpty || enServicio == "0" || enServicio.hasPrefix("-") ||
           enServicio == "EN EL CUARTEL" || enServicio == "EN LA COMPAÑIA" || enServicio == "EN LA COMPAÑÍA" ||
           enServicio.hasPrefix("UNIDAD:") {
            if isStandbyKeepAlive {
                isStandbyKeepAlive = false
            }
            stopTracking()
            return
        }

        if !isTracking {
            if isStandbyKeepAlive {
                isStandbyKeepAlive = false
            }
            manager.stopUpdatingLocation()
            manager.stopMonitoringSignificantLocationChanges()
            manager.showsBackgroundLocationIndicator = false
        }
    }

    func startTracking(serviceId: String, userId: String, nombre: String, rango: String, compania: String) {
        let defaults = UserDefaults.standard
        let isAirplane = defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "SILENCIO_ABSOLUTO")
        let clean = serviceId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !isAirplane,
              !clean.isEmpty, clean != "0", !clean.hasPrefix("-"),
              clean != "EN EL CUARTEL", clean != "EN LA COMPAÑIA", clean != "EN LA COMPAÑÍA",
              !clean.hasPrefix("UNIDAD:") else {
            stopTracking()
            return
        }
        if isTracking && activeServiceId == clean { return }

        isStandbyKeepAlive = false
        activeServiceId = clean
        activeUserId = userId
        activeNombre = nombre
        activeRango = rango
        activeCompania = compania
        isTracking = true

        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.distanceFilter = 5.0
        manager.startUpdatingLocation()
    }

    func stopTracking() {
        let oldUserId = activeUserId ?? UserDefaults.standard.string(forKey: "USER_ID")
        isTracking = false
        isStandbyKeepAlive = false
        activeServiceId = nil
        activeUserId = nil
        if !isDispatchRequestWatching && !pendingOneShotGps {
            manager.stopUpdatingLocation()
        }
        manager.stopMonitoringSignificantLocationChanges()
        manager.showsBackgroundLocationIndicator = false
        if let uid = oldUserId, !uid.isEmpty {
            removeFromRtdb(userId: uid)
        }
    }

    private func emitLocationToWebView(_ loc: CLLocation) {
        let lat = loc.coordinate.latitude
        let lng = loc.coordinate.longitude
        let acc = max(5.0, loc.horizontalAccuracy)
        let spd = max(0.0, loc.speed)
        let hdg = max(0.0, loc.course)
        DispatchQueue.main.async {
            guard let wv = AppDelegate.sharedWebView else { return }
            let js = """
            (function() {
                try {
                    var detail = { lat: \(lat), lng: \(lng), accuracy: \(acc), speed: \(spd), heading: \(hdg), updatedAt: Date.now() };
                    window.__SENTINEL_LAST_NATIVE_GPS__ = detail;
                    window.dispatchEvent(new CustomEvent('sentinelNativeGpsFix', { detail: detail }));
                } catch (e) {}
            })();
            """
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func requestOneShotGps() {
        if let cached = manager.location, abs(cached.timestamp.timeIntervalSinceNow) < 20 {
            emitLocationToWebView(cached)
        }
        pendingOneShotGps = true
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.startUpdatingLocation()
    }

    func startDispatchRequestGps() {
        isDispatchRequestWatching = true
        if let cached = manager.location {
            emitLocationToWebView(cached)
        }
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.distanceFilter = 4.0
        manager.startUpdatingLocation()
    }

    func stopDispatchRequestGps() {
        isDispatchRequestWatching = false
        pendingOneShotGps = false
        if !isTracking {
            manager.stopUpdatingLocation()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let latest = locations.last, (isDispatchRequestWatching || pendingOneShotGps) {
            emitLocationToWebView(latest)
            if pendingOneShotGps {
                pendingOneShotGps = false
                if !isTracking && !isDispatchRequestWatching {
                    manager.stopUpdatingLocation()
                }
            }
        }
        let defaults = UserDefaults.standard
        let isAirplane = defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "SILENCIO_ABSOLUTO")
        let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "0").trimmingCharacters(in: .whitespacesAndNewlines)
        guard isTracking, !isAirplane,
              !enServicio.isEmpty, enServicio != "0", !enServicio.hasPrefix("-"),
              let loc = locations.last, let userId = activeUserId, !userId.isEmpty else {
            stopTracking()
            return
        }
        sendTelemetryToRtdbOnly(location: loc, userId: userId)
    }

    private func sendTelemetryToRtdbOnly(location: CLLocation, userId: String) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let payload: [String: Any] = [
            "id": userId,
            "idRegistro": userId,
            "nombre": activeNombre ?? "Bombero",
            "rango": activeRango ?? "Voluntario",
            "compania": activeCompania ?? "1",
            "lat": location.coordinate.latitude,
            "lng": location.coordinate.longitude,
            "heading": max(0.0, location.course),
            "speed": max(0.0, location.speed),
            "accuracy": location.horizontalAccuracy,
            "timestamp": nowMs,
            "idServicio": activeServiceId ?? ""
        ]

        guard let projectId = UserDefaults.standard.string(forKey: "saas_project_id"), !projectId.isEmpty else { return }
        let dbUrl = UserDefaults.standard.string(forKey: "saas_database_url") ?? "https://\(projectId)-default-rtdb.firebaseio.com"
        let cleanBase = dbUrl.hasSuffix("/") ? String(dbUrl.dropLast()) : dbUrl
        guard let url = URL(string: "\(cleanBase)/telemetria/bomberos/\(userId).json") else { return }

        var req = URLRequest(url: url)
        req.httpMethod = "PUT"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    func removeFromRtdb(userId: String) {
        guard let projectId = UserDefaults.standard.string(forKey: "saas_project_id"), !projectId.isEmpty else { return }
        let dbUrl = UserDefaults.standard.string(forKey: "saas_database_url") ?? "https://\(projectId)-default-rtdb.firebaseio.com"
        let cleanBase = dbUrl.hasSuffix("/") ? String(dbUrl.dropLast()) : dbUrl
        guard let url = URL(string: "\(cleanBase)/telemetria/bomberos/\(userId).json") else { return }

        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    func clearFinishedServiceNodesInRtdb() {
        guard let projectId = UserDefaults.standard.string(forKey: "saas_project_id"), !projectId.isEmpty else { return }
        let dbUrl = UserDefaults.standard.string(forKey: "saas_database_url") ?? "https://\(projectId)-default-rtdb.firebaseio.com"
        let cleanBase = dbUrl.hasSuffix("/") ? String(dbUrl.dropLast()) : dbUrl
        for path in ["telemetria/bomberos", "telemetria/alertantes"] {
            if let url = URL(string: "\(cleanBase)/\(path).json") {
                var req = URLRequest(url: url)
                req.httpMethod = "DELETE"
                URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
            }
        }
    }

    // ========================================================================
    // GEOCERCA COMUNAL PASIVA DE CERO CONSUMO DE BATERÍA (CLCircularRegion)
    // ========================================================================
    private var activeComunaGeofenceSig: String = ""
    private var lastComunaRegistrationMs: Int64 = 0
    private static let kComunaRegionInner = "sentinel_comuna_inner"
    private static let kComunaRegionOuter1 = "sentinel_comuna_outer_1"
    private static let kComunaRegionOuter2 = "sentinel_comuna_outer_2"
    private static let kComunaExitNotifId = "sentinel_comuna_exit_08"
    private static let kComunaEnterNotifId = "sentinel_comuna_enter_09"
    private static let kComunaCooldownMs: Int64 = 2 * 60 * 1000

    func isComunaAutoAlertEnabled() -> Bool {
        let defaults = UserDefaults.standard
        if defaults.object(forKey: "COMUNA_AUTO_ALERT_ENABLED") == nil {
            return true // Activado de fábrica por defecto
        }
        return defaults.bool(forKey: "COMUNA_AUTO_ALERT_ENABLED")
    }

    func setComunaAutoAlertEnabled(_ enabled: Bool) {
        let defaults = UserDefaults.standard
        defaults.set(enabled, forKey: "COMUNA_AUTO_ALERT_ENABLED")
        if !enabled {
            Self.cancelComunaStatusNotifications()
            stopComunaRegionMonitoring(clearPresence: false)
        } else {
            syncComunaRegionMonitoring(force: true)
        }
    }

    static func cancelComunaStatusNotifications() {
        let ids = [kComunaExitNotifId, kComunaEnterNotifId]
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: ids)
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    func updateComunaGeofenceConfig(_ configDict: [String: Any]?) {
        let defaults = UserDefaults.standard
        guard let cfg = configDict,
              let jsonData = try? JSONSerialization.data(withJSONObject: cfg),
              let jsonStr = String(data: jsonData, encoding: .utf8),
              !jsonStr.isEmpty else {
            defaults.removeObject(forKey: "COMUNA_GEO_CONFIG_JSON")
            stopComunaRegionMonitoring(clearPresence: true)
            return
        }

        let prevLic: String = {
            guard let prevRaw = defaults.string(forKey: "COMUNA_GEO_CONFIG_JSON"),
                  let d = prevRaw.data(using: .utf8),
                  let obj = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return "" }
            return AppDelegate.stringFromAny(obj["licenseKey"]).uppercased()
        }()
        let nextLic = AppDelegate.stringFromAny(cfg["licenseKey"]).uppercased()
        if !prevLic.isEmpty && !nextLic.isEmpty && prevLic != nextLic {
            defaults.set("UNKNOWN", forKey: "COMUNA_PRESENCE_STATE")
        }
        defaults.set(jsonStr, forKey: "COMUNA_GEO_CONFIG_JSON")
        syncComunaRegionMonitoring(force: false)
    }

    func stopComunaRegionMonitoring(clearPresence: Bool = false) {
        activeComunaGeofenceSig = ""
        lastComunaRegistrationMs = 0
        if clearPresence {
            UserDefaults.standard.set("UNKNOWN", forKey: "COMUNA_PRESENCE_STATE")
        }
        for region in manager.monitoredRegions {
            if region.identifier.hasPrefix("sentinel_comuna_") {
                manager.stopMonitoring(for: region)
            }
        }
    }

    private func resolveComunaConfigDict() -> [String: Any]? {
        let defaults = UserDefaults.standard
        if let raw = defaults.string(forKey: "COMUNA_GEO_CONFIG_JSON"),
           let data = raw.data(using: .utf8),
           let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            return dict
        }
        return nil
    }

    func syncComunaRegionMonitoring(force: Bool = false) {
        let defaults = UserDefaults.standard
        let ecoMode = (defaults.string(forKey: "APP_ECOSYSTEM_MODE") ?? "ONE").uppercased()
        let userId = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard ecoMode == "ONE", !userId.isEmpty, isComunaAutoAlertEnabled() else {
            stopComunaRegionMonitoring(clearPresence: false)
            return
        }
        guard CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }

        let authStatus: CLAuthorizationStatus
        if #available(iOS 14.0, *) {
            authStatus = manager.authorizationStatus
        } else {
            authStatus = CLLocationManager.authorizationStatus()
        }
        guard authStatus == .authorizedAlways else { return }

        guard let cfg = resolveComunaConfigDict() else { return }
        let lat = (cfg["centerLat"] as? Double) ?? (cfg["centerLat"] as? NSNumber)?.doubleValue ?? 0.0
        let lng = (cfg["centerLng"] as? Double) ?? (cfg["centerLng"] as? NSNumber)?.doubleValue ?? 0.0
        guard abs(lat) > 0.05, abs(lng) > 0.05 else { return }

        let licKey = AppDelegate.stringFromAny(cfg["licenseKey"]).uppercased()
        let comunaSlug = Self.normalizeComunaSlugIos(AppDelegate.stringFromAny(cfg["comunaSlug"], fallback: "COMUNA"))
        let maxR = max(5000.0, manager.maximumRegionMonitoringDistance)
        let innerR = min(maxR, max(1800.0, (cfg["innerRadiusMeters"] as? Double) ?? (cfg["innerRadiusMeters"] as? NSNumber)?.doubleValue ?? 3600.0))
        let outer1R = min(maxR, max(innerR + 1200.0, (cfg["outerRadiusMeters"] as? Double) ?? (cfg["outerRadiusMeters"] as? NSNumber)?.doubleValue ?? 5600.0))
        let outer2R = min(maxR, max(outer1R + 1500.0, (cfg["outerFarRadiusMeters"] as? Double) ?? (cfg["outerFarRadiusMeters"] as? NSNumber)?.doubleValue ?? 8200.0))

        let sig = String(format: "%@|%@|%.5f|%.5f|%.0f|%.0f|%.0f", licKey, comunaSlug, lat, lng, innerR, outer1R, outer2R)
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        if !force && sig == activeComunaGeofenceSig && (nowMs - lastComunaRegistrationMs) < 6 * 60 * 60 * 1000 {
            for existing in manager.monitoredRegions where existing.identifier.hasPrefix("sentinel_comuna_") {
                manager.requestState(for: existing)
            }
            return
        }

        for existing in manager.monitoredRegions where existing.identifier.hasPrefix("sentinel_comuna_") {
            manager.stopMonitoring(for: existing)
        }

        let center = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        let regInner = CLCircularRegion(center: center, radius: innerR, identifier: Self.kComunaRegionInner)
        regInner.notifyOnEntry = true
        regInner.notifyOnExit = false

        let regOuter1 = CLCircularRegion(center: center, radius: outer1R, identifier: Self.kComunaRegionOuter1)
        regOuter1.notifyOnEntry = true
        regOuter1.notifyOnExit = true

        let regOuter2 = CLCircularRegion(center: center, radius: outer2R, identifier: Self.kComunaRegionOuter2)
        regOuter2.notifyOnEntry = true
        regOuter2.notifyOnExit = true

        manager.startMonitoring(for: regInner)
        manager.startMonitoring(for: regOuter1)
        manager.startMonitoring(for: regOuter2)
        activeComunaGeofenceSig = sig
        lastComunaRegistrationMs = nowMs

        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            self?.manager.requestState(for: regOuter2)
            self?.manager.requestState(for: regOuter1)
            self?.manager.requestState(for: regInner)
        }
    }

    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        guard region.identifier == Self.kComunaRegionOuter1 || region.identifier == Self.kComunaRegionOuter2 else { return }
        handleComunaExitCandidate(regionId: region.identifier)
    }

    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        if region.identifier == Self.kComunaRegionInner {
            handleComunaReturnConfirmed()
        } else if region.identifier == Self.kComunaRegionOuter1 || region.identifier == Self.kComunaRegionOuter2 {
            handleComunaEnterCandidate(regionId: region.identifier)
        }
    }

    func locationManager(_ manager: CLLocationManager, didDetermineState state: CLRegionState, for region: CLRegion) {
        if region.identifier == Self.kComunaRegionOuter1 && state == .outside {
            handleComunaExitCandidate(regionId: region.identifier)
        } else if region.identifier == Self.kComunaRegionInner && state == .inside {
            let prev = (UserDefaults.standard.string(forKey: "COMUNA_PRESENCE_STATE") ?? "UNKNOWN").uppercased()
            let autoSwitched = UserDefaults.standard.bool(forKey: "COMUNA_AUTO_SWITCHED_TO_08")
            if prev == "UNKNOWN" && !autoSwitched {
                UserDefaults.standard.set("INSIDE", forKey: "COMUNA_PRESENCE_STATE")
            } else if prev == "OUTSIDE" || autoSwitched {
                handleComunaReturnConfirmed()
            }
        } else if (region.identifier == Self.kComunaRegionOuter1 || region.identifier == Self.kComunaRegionOuter2) && state == .inside {
            let prev = (UserDefaults.standard.string(forKey: "COMUNA_PRESENCE_STATE") ?? "UNKNOWN").uppercased()
            let autoSwitched = UserDefaults.standard.bool(forKey: "COMUNA_AUTO_SWITCHED_TO_08")
            if prev == "OUTSIDE" || autoSwitched {
                handleComunaEnterCandidate(regionId: region.identifier)
            }
        }
    }

    private static func normalizeComunaSlugIos(_ raw: String) -> String {
        let stripped = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "^(comuna\\s+de\\s+|municipalidad\\s+de\\s+|ilustre\\s+municipalidad\\s+de\\s+)", with: "", options: [.regularExpression, .caseInsensitive])
            .uppercased()
        let enyeProtected = stripped.replacingOccurrences(of: "Ñ", with: "__ENYE__")
        let folded = enyeProtected.folding(options: .diacriticInsensitive, locale: Locale(identifier: "es_CL"))
            .replacingOccurrences(of: "__ENYE__", with: "Ñ")
        let slug = folded.replacingOccurrences(of: "[^A-Z0-9Ñ]", with: "", options: .regularExpression)
        switch slug {
        case "MARCHIGUE": return "MARCHIHUE"
        case "SANVICENTEDETAGUATAGUA": return "SANVICENTE"
        case "LLAYLLAY": return "LLAILLAY"
        case "CALERA": return "LACALERA"
        default: return slug
        }
    }

    private func handleComunaExitCandidate(regionId: String) {
        let defaults = UserDefaults.standard
        guard (defaults.string(forKey: "APP_ECOSYSTEM_MODE") ?? "ONE").uppercased() == "ONE",
              isComunaAutoAlertEnabled(),
              let cfg = resolveComunaConfigDict() else { return }

        let homeSlug = Self.normalizeComunaSlugIos(AppDelegate.stringFromAny(cfg["comunaSlug"]))
        let cLat = (cfg["centerLat"] as? Double) ?? (cfg["centerLat"] as? NSNumber)?.doubleValue ?? 0.0
        let cLng = (cfg["centerLng"] as? Double) ?? (cfg["centerLng"] as? NSNumber)?.doubleValue ?? 0.0
        let outerFarR = (cfg["outerFarRadiusMeters"] as? Double) ?? (cfg["outerFarRadiusMeters"] as? NSNumber)?.doubleValue ?? 8200.0
        let homeLoc = CLLocation(latitude: cLat, longitude: cLng)
        let currentLoc = manager.location

        let confirmExitBlock: () -> Void = { [weak self] in
            guard let self = self else { return }
            let prev = (defaults.string(forKey: "COMUNA_PRESENCE_STATE") ?? "UNKNOWN").uppercased()
            defaults.set("OUTSIDE", forKey: "COMUNA_PRESENCE_STATE")
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.kComunaEnterNotifId])
            guard prev != "OUTSIDE" else { return }
            self.evaluateAndPostComunaPrompt(isExitTo08: true)
        }

        if regionId == Self.kComunaRegionOuter2 {
            confirmExitBlock()
            return
        }

        guard let loc = currentLoc, abs(loc.timestamp.timeIntervalSinceNow) < 300 else {
            confirmExitBlock()
            return
        }
        let distHome = loc.distance(from: homeLoc)
        if loc.horizontalAccuracy > 2800 && distHome < outerFarR + 1500 {
            return
        }
        if distHome >= outerFarR {
            confirmExitBlock()
            return
        }

        CLGeocoder().reverseGeocodeLocation(loc) { placemarks, _ in
            if let pm = placemarks?.first {
                for cand in [pm.locality, pm.subAdministrativeArea].compactMap({ $0 }) {
                    let slug = Self.normalizeComunaSlugIos(cand)
                    if slug.count >= 3 && !homeSlug.isEmpty && homeSlug != "COMUNA" {
                        let same = (slug == homeSlug) ||
                            (slug.replacingOccurrences(of: "Ñ", with: "N") == homeSlug.replacingOccurrences(of: "Ñ", with: "N"))
                        if same && distHome < outerFarR {
                            return
                        }
                        if !same {
                            confirmExitBlock()
                            return
                        }
                    }
                }
            }
            if let neighbors = cfg["neighbors"] as? [[String: Any]], !neighbors.isEmpty {
                var minNb = Double.greatestFiniteMagnitude
                for nb in neighbors {
                    let nLat = (nb["lat"] as? Double) ?? (nb["lat"] as? NSNumber)?.doubleValue ?? 0.0
                    let nLng = (nb["lng"] as? Double) ?? (nb["lng"] as? NSNumber)?.doubleValue ?? 0.0
                    if abs(nLat) > 0.05 && abs(nLng) > 0.05 {
                        let d = loc.distance(from: CLLocation(latitude: nLat, longitude: nLng))
                        if d < minNb { minNb = d }
                    }
                }
                if minNb <= distHome * 1.12 {
                    confirmExitBlock()
                    return
                }
            }
            confirmExitBlock()
        }
    }

    private func handleComunaEnterCandidate(regionId: String) {
        let defaults = UserDefaults.standard
        guard (defaults.string(forKey: "APP_ECOSYSTEM_MODE") ?? "ONE").uppercased() == "ONE",
              isComunaAutoAlertEnabled(),
              let cfg = resolveComunaConfigDict() else { return }

        let homeSlug = Self.normalizeComunaSlugIos(AppDelegate.stringFromAny(cfg["comunaSlug"]))
        let cLat = (cfg["centerLat"] as? Double) ?? (cfg["centerLat"] as? NSNumber)?.doubleValue ?? 0.0
        let cLng = (cfg["centerLng"] as? Double) ?? (cfg["centerLng"] as? NSNumber)?.doubleValue ?? 0.0
        let innerR = (cfg["innerRadiusMeters"] as? Double) ?? (cfg["innerRadiusMeters"] as? NSNumber)?.doubleValue ?? 3600.0
        let outerR = (cfg["outerRadiusMeters"] as? Double) ?? (cfg["outerRadiusMeters"] as? NSNumber)?.doubleValue ?? 5600.0
        let homeLoc = CLLocation(latitude: cLat, longitude: cLng)

        guard let loc = manager.location, abs(loc.timestamp.timeIntervalSinceNow) < 600 else {
            if regionId == Self.kComunaRegionInner {
                handleComunaReturnConfirmed()
            }
            return
        }

        let distHome = loc.distance(from: homeLoc)
        if distHome <= innerR * 1.15 {
            handleComunaReturnConfirmed()
            return
        }

        CLGeocoder().reverseGeocodeLocation(loc) { [weak self] placemarks, _ in
            guard let self = self else { return }
            if let pm = placemarks?.first {
                for cand in [pm.locality, pm.subAdministrativeArea].compactMap({ $0 }) {
                    let slug = Self.normalizeComunaSlugIos(cand)
                    if slug.count >= 3 && !homeSlug.isEmpty && homeSlug != "COMUNA" {
                        let same = (slug == homeSlug) ||
                            (slug.replacingOccurrences(of: "Ñ", with: "N") == homeSlug.replacingOccurrences(of: "Ñ", with: "N"))
                        if same {
                            self.handleComunaReturnConfirmed()
                        }
                        return
                    }
                }
            }
            if distHome < outerR, let neighbors = cfg["neighbors"] as? [[String: Any]], !neighbors.isEmpty {
                var minNb = Double.greatestFiniteMagnitude
                for nb in neighbors {
                    let nLat = (nb["lat"] as? Double) ?? (nb["lat"] as? NSNumber)?.doubleValue ?? 0.0
                    let nLng = (nb["lng"] as? Double) ?? (nb["lng"] as? NSNumber)?.doubleValue ?? 0.0
                    if abs(nLat) > 0.05 && abs(nLng) > 0.05 {
                        let d = loc.distance(from: CLLocation(latitude: nLat, longitude: nLng))
                        if d < minNb { minNb = d }
                    }
                }
                if distHome <= minNb * 0.94 {
                    self.handleComunaReturnConfirmed()
                }
            }
        }
    }

    private func handleComunaReturnConfirmed() {
        let defaults = UserDefaults.standard
        guard (defaults.string(forKey: "APP_ECOSYSTEM_MODE") ?? "ONE").uppercased() == "ONE",
              isComunaAutoAlertEnabled() else { return }
        let prev = (defaults.string(forKey: "COMUNA_PRESENCE_STATE") ?? "UNKNOWN").uppercased()
        let autoSwitched = defaults.bool(forKey: "COMUNA_AUTO_SWITCHED_TO_08")
        defaults.set("INSIDE", forKey: "COMUNA_PRESENCE_STATE")
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.kComunaExitNotifId])
        guard prev == "OUTSIDE" || autoSwitched else { return }
        evaluateAndPostComunaPrompt(isExitTo08: false)
    }

    private func evaluateAndPostComunaPrompt(isExitTo08: Bool) {
        let defaults = UserDefaults.standard
        guard !IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults) else { return }
        let userId = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else { return }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        let cooldownKey = isExitTo08 ? "COMUNA_LAST_EXIT_NOTIF_MS" : "COMUNA_LAST_ENTER_NOTIF_MS"
        let lastMs = Int64(defaults.double(forKey: cooldownKey))
        guard (nowMs - lastMs) >= Self.kComunaCooldownMs else { return }

        let est = (defaults.string(forKey: "USER_ESTADO") ?? "0-9").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let svc = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "0").trimmingCharacters(in: .whitespacesAndNewlines)

        if isExitTo08 {
            let isAttending = !svc.isEmpty && svc != "0" && !svc.hasPrefix("-")
            guard est == "0-9" && !isAttending else { return }
            defaults.set(Double(nowMs), forKey: cooldownKey)
            defaults.set(true, forKey: "COMUNA_AUTO_SWITCHED_TO_08")
            AppDelegate.applyNativeStatusChangeFromNotification(
                targetStatus: "0-8",
                motivo: "SALIDA AUTOMÁTICA DE COMUNA"
            ) {
                let content = UNMutableNotificationContent()
                content.title = "Fuera de la comuna • Estado 0-8"
                content.body = "Saliste de la comuna. Tu estado cambió automáticamente a 0-8."
                content.sound = .default
                content.categoryIdentifier = "STATUS_REMINDER_TO_09"
                if #available(iOS 15.0, *) {
                    content.interruptionLevel = .timeSensitive
                }
                let req = UNNotificationRequest(identifier: Self.kComunaExitNotifId, content: content, trigger: nil)
                UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
            }
        } else {
            guard est == "0-8" else { return }
            defaults.set(false, forKey: "COMUNA_AUTO_SWITCHED_TO_08")
            if AppDelegate.isCurrentlyInScheduled08Window() {
                return
            }
            defaults.set(Double(nowMs), forKey: cooldownKey)
            AppDelegate.applyNativeStatusChangeFromNotification(
                targetStatus: "0-9",
                motivo: "REGRESO AUTOMÁTICO A COMUNA"
            ) {
                let content = UNMutableNotificationContent()
                content.title = "En la comuna • Estado 0-9"
                content.body = "Volviste a la comuna. Tu estado cambió automáticamente a 0-9."
                content.sound = .default
                content.categoryIdentifier = "STATUS_REMINDER_TO_08"
                if #available(iOS 15.0, *) {
                    content.interruptionLevel = .timeSensitive
                }
                let req = UNNotificationRequest(identifier: Self.kComunaEnterNotifId, content: content, trigger: nil)
                UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
            }
        }
    }
}

// ============================================================================
// 2. VALIDADOR TEMPORAL ANTI-FALSAS ALARMAS Y GESTOR DE SONIDOS EN iOS
// ============================================================================
enum IOSDispatchTimeValidator {
    static let maxDispatchAgeMs: Int64 = 5 * 60 * 1000 // 5 minutos máximo (paridad 100% con Android TimeValidation)
    static let maxSoundAgeMs: Int64 = 2 * 60 * 1000 // 2 minutos máximo para reproducir sirena sin retardo de señal
    static let maxPushTransitDelayMs: Int64 = 45 * 1000 // > 45s de retardo en tránsito APNs/FCM = mala cobertura
    static let maxLateBannerAgeMs: Int64 = 15 * 60 * 1000 // > 15 min: descartar en silencio absoluto (sin vibrar ni banner)

    static func parseEpochMs(_ raw: Any?) -> Int64 {
        guard let raw = raw, !(raw is NSNull) else { return 0 }
        if let ts = raw as? Timestamp {
            return Int64(ts.dateValue().timeIntervalSince1970 * 1000.0)
        }
        if let dt = raw as? Date {
            return Int64(dt.timeIntervalSince1970 * 1000.0)
        }
        if let num = raw as? NSNumber {
            let d = num.doubleValue
            if d > 1_000_000_000_000 { return Int64(d) }
            if d > 1_000_000_000 { return Int64(d * 1000.0) }
            return 0
        }
        if let str = raw as? String {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty || trimmed == "null" || trimmed == "<null>" { return 0 }
            if let d = Double(trimmed) {
                if d > 1_000_000_000_000 { return Int64(d) }
                if d > 1_000_000_000 { return Int64(d * 1000.0) }
            }
            let isoFrac = ISO8601DateFormatter()
            isoFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let dt = isoFrac.date(from: trimmed) {
                return Int64(dt.timeIntervalSince1970 * 1000.0)
            }
            let isoPlain = ISO8601DateFormatter()
            isoPlain.formatOptions = [.withInternetDateTime]
            if let dt = isoPlain.date(from: trimmed) {
                return Int64(dt.timeIntervalSince1970 * 1000.0)
            }
        }
        return 0
    }

    static func resolveEpochMs(from data: [AnyHashable: Any]) -> Int64 {
        for key in ["createdAt", "creadoEn", "timestamp", "horaCreacion", "horaDespachoUnix"] {
            let v = parseEpochMs(data[key])
            if v > 1_000_000_000_000 { return v }
        }
        let rawHoraNum = parseEpochMs(data["horaDespacho"])
        if rawHoraNum > 1_000_000_000_000 { return rawHoraNum }

        let fecha = AppDelegate.stringFromAny(data["fechaDespacho"] ?? data["fecha"])
        let hora = AppDelegate.stringFromAny(data["horaDespacho"] ?? data["hora"])
        if !fecha.isEmpty && !hora.isEmpty {
            let combined = "\(fecha) \(hora)"
            let tz = TimeZone(identifier: "America/Santiago") ?? .current
            let formats = [
                "dd-MM-yyyy HH:mm:ss",
                "dd-MM-yyyy HH:mm",
                "dd/MM/yyyy HH:mm:ss",
                "dd/MM/yyyy HH:mm",
                "yyyy-MM-dd HH:mm:ss",
                "yyyy-MM-dd HH:mm"
            ]
            let df = DateFormatter()
            df.locale = Locale(identifier: "en_US_POSIX")
            df.timeZone = tz
            for fmt in formats {
                df.dateFormat = fmt
                if let dt = df.date(from: combined) {
                    return Int64(dt.timeIntervalSince1970 * 1000.0)
                }
            }
        }
        return 0
    }

    static func isTooOld(data: [AnyHashable: Any], maxAgeMs: Int64 = maxDispatchAgeMs) -> Bool {
        let createdMs = resolveEpochMs(from: data)
        guard createdMs > 1_000_000_000_000 else {
            // Jamás confiar en un documento o push sin marca temporal válida como si fuera nuevo
            return true
        }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        return (nowMs - createdMs) > maxAgeMs
    }

    static func hasSignalTransitDelay(data: [AnyHashable: Any]) -> Bool {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        for key in ["sentAt", "sentTimestamp", "pushSentAt"] {
            let sentMs = parseEpochMs(data[key])
            if sentMs > 1_000_000_000_000 && (nowMs - sentMs) > maxPushTransitDelayMs {
                return true
            }
        }
        return isTooOld(data: data, maxAgeMs: maxSoundAgeMs)
    }

    static func isDispatchClosed(_ data: [AnyHashable: Any]) -> Bool {
        if let cerr = data["cerrado"] as? Bool, cerr { return true }
        if let cerrNum = data["cerrado"] as? NSNumber, cerrNum.boolValue { return true }
        if let vis = data["visibleMovil"] as? Bool, vis == false { return true }
        if let visNum = data["visibleMovil"] as? NSNumber, visNum.boolValue == false { return true }
        let opFinal = AppDelegate.stringFromAny(data["operadorFinal"])
        if !opFinal.isEmpty { return true }
        if parseEpochMs(data["finalizadoAt"]) > 0 { return true }
        let est = AppDelegate.stringFromAny(data["estado"]).lowercased()
        return [
            "cerrado", "cerrada",
            "finalizado", "finalizada",
            "cancelado", "cancelada",
            "anulado", "anulada",
            "terminado", "terminada"
        ].contains(est)
    }

    static func hasUserRespondedInDoc(_ data: [AnyHashable: Any], userId: String) -> Bool {
        let uid = userId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !uid.isEmpty else { return false }
        for field in ["asistentes", "noAsistentes"] {
            if let strArr = data[field] as? [String], strArr.contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines) == uid }) {
                return true
            }
            if let anyArr = data[field] as? [Any] {
                for item in anyArr {
                    if let s = item as? String, s.trimmingCharacters(in: .whitespacesAndNewlines) == uid {
                        return true
                    }
                    if let dict = item as? [String: Any] {
                        let cand = AppDelegate.stringFromAny(dict["idRegistro"] ?? dict["id"] ?? dict["bomberoId"])
                        if cand == uid { return true }
                    }
                }
            }
        }
        return false
    }

    static func isSilentUserRoleOrSpecialStatus(_ defaults: UserDefaults = .standard) -> Bool {
        if defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "IS_CENTRAL_ACTIVE") || defaults.bool(forKey: "SILENCIO_ABSOLUTO") {
            return true
        }
        let rango = (defaults.string(forKey: "USER_RANGO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let cargo = (defaults.string(forKey: "USER_CARGO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if rango == "BOMBERO HONORARIO" || cargo == "BOMBERO HONORARIO" {
            return true
        }
        let silentStates: Set<String> = ["CDS", "SUSPENDIDO", "LICENCIA", "SILENCIO_ABSOLUTO", "PERMISO", "COMISION_SERVICIO"]
        let est = (defaults.string(forKey: "USER_ESTADO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let estEsp = (defaults.string(forKey: "USER_ESTADO_ESPECIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if silentStates.contains(est) || silentStates.contains(estEsp) {
            return true
        }
        return false
    }
}

final class IOSSoundPlayer: NSObject, AVAudioPlayerDelegate {
    static let shared = IOSSoundPlayer()
    private static let kPlayedFirstToneKey = "PLAYED_FIRST_TONE_IDS"
    private static let kPlayedRepeat60sKey = "PLAYED_REPEAT_60S_IDS"
    private static let kPlayedUnitReqKey = "PLAYED_UNIT_REQ_IDS"

    private var audioPlayer: AVAudioPlayer?
    #if !APPSTORE_STRICT
    private var keepAlivePlayer: AVAudioPlayer?
    #endif
    private var repeatTimers: [String: Timer] = [:]
    private var repeatScheduledAtMs: [String: Int64] = [:]
    private var hiddenVolumeView: MPVolumeView?
    private(set) var lastAlarmStartMs: Int64 = 0
    private var lastPlayedSoundKey: String = ""
    private var vibrationBurstToken: Int = 0
    private var playedFirstToneDispatchIds = Set<String>()
    private var playedRepeat60sDispatchIds = Set<String>()
    private var playedUnitReqIds = Set<String>()

    private func persistOrderedSet(_ value: String, into set: inout Set<String>, defaultsKey: String) {
        set.insert(value)
        let defaults = UserDefaults.standard
        var arr = defaults.stringArray(forKey: defaultsKey) ?? []
        if !arr.contains(value) {
            arr.append(value)
        }
        if arr.count > 300 {
            arr = Array(arr.suffix(200))
            set = Set(arr)
        }
        defaults.set(arr, forKey: defaultsKey)
    }

    func hasAlreadySeenOrPlayedFirstTone(dispatchId: String) -> Bool {
        let clean = dispatchId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if playedFirstToneDispatchIds.contains(clean) { return true }
        let alerted = UserDefaults.standard.stringArray(forKey: "ALERTED_DISPATCH_IDS") ?? []
        return alerted.contains(clean)
    }

    func markDispatchSeenSilently(dispatchId: String) {
        let clean = dispatchId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        persistOrderedSet(clean, into: &playedFirstToneDispatchIds, defaultsKey: Self.kPlayedFirstToneKey)
    }

    func claimFirstToneIfNeeded(dispatchId: String) -> Bool {
        let clean = dispatchId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if playedFirstToneDispatchIds.contains(clean) {
            return false
        }
        persistOrderedSet(clean, into: &playedFirstToneDispatchIds, defaultsKey: Self.kPlayedFirstToneKey)
        return true
    }

    func claimRepeat60sIfNeeded(dispatchId: String) -> Bool {
        let clean = dispatchId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if playedRepeat60sDispatchIds.contains(clean) {
            return false
        }
        persistOrderedSet(clean, into: &playedRepeat60sDispatchIds, defaultsKey: Self.kPlayedRepeat60sKey)
        return true
    }

    func claimUnitRequestIfNeeded(reqKey: String) -> Bool {
        let clean = reqKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if playedUnitReqIds.contains(clean) {
            return false
        }
        persistOrderedSet(clean, into: &playedUnitReqIds, defaultsKey: Self.kPlayedUnitReqKey)
        return true
    }

    override init() {
        super.init()
        let defaults = UserDefaults.standard
        let storedFirst = defaults.stringArray(forKey: Self.kPlayedFirstToneKey) ?? []
        let storedAlerted = defaults.stringArray(forKey: "ALERTED_DISPATCH_IDS") ?? []
        let storedRepeat = defaults.stringArray(forKey: Self.kPlayedRepeat60sKey) ?? []
        let storedUnitReq = defaults.stringArray(forKey: Self.kPlayedUnitReqKey) ?? []
        playedFirstToneDispatchIds = Set(storedFirst).union(storedAlerted)
        playedRepeat60sDispatchIds = Set(storedRepeat)
        playedUnitReqIds = Set(storedUnitReq)

        #if !APPSTORE_STRICT
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAudioInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance()
        )
        #endif
    }

    #if !APPSTORE_STRICT
    @objc private func handleAudioInterruption(_ notification: Notification) {
        guard let info = notification.userInfo,
              let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeVal) else { return }
        if type == .ended {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
                self?.updateBackgroundKeepAlive()
            }
        }
    }
    #endif

    var isPlayingAlarm: Bool {
        return audioPlayer?.isPlaying == true
    }

    var isPlayingEvacuationLoop: Bool {
        return audioPlayer?.isPlaying == true && lastPlayedSoundKey == "evacuacion"
    }

    func isAlarmProtectedFromAutoStop(windowMs: Int64 = 25_000) -> Bool {
        guard let active = audioPlayer, active.isPlaying else { return false }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        return (nowMs - lastAlarmStartMs) < windowMs
    }

    func prepareVolumeViewInWindow() {
        let attachBlock: () -> Void = { [weak self] in
            guard let self = self else { return }
            if let existing = self.hiddenVolumeView, existing.window != nil {
                return
            }
            let vv = self.hiddenVolumeView ?? MPVolumeView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
            vv.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
            vv.alpha = 0.015
            vv.clipsToBounds = true
            vv.isUserInteractionEnabled = false
            vv.showsRouteButton = false
            if let winScene = UIApplication.shared.connectedScenes.first(where: { $0 is UIWindowScene }) as? UIWindowScene,
               let win = winScene.windows.first(where: { $0.isKeyWindow }) ?? winScene.windows.first {
                win.addSubview(vv)
                self.hiddenVolumeView = vv
            } else if let win = UIApplication.shared.windows.first {
                win.addSubview(vv)
                self.hiddenVolumeView = vv
            }
        }
        if Thread.isMainThread {
            attachBlock()
        } else {
            DispatchQueue.main.async(execute: attachBlock)
        }
    }

    private func findVolumeSliders(in view: UIView) -> [UISlider] {
        var sliders: [UISlider] = []
        for subview in view.subviews {
            if let slider = subview as? UISlider {
                sliders.append(slider)
            }
            sliders.append(contentsOf: findVolumeSliders(in: subview))
        }
        return sliders
    }

    func forceHardwareSystemVolumeToMax() {
        let applyMax: () -> Void = { [weak self] in
            guard let self = self else { return }
            self.prepareVolumeViewInWindow()
            guard let vv = self.hiddenVolumeView else { return }
            vv.setNeedsLayout()
            vv.layoutIfNeeded()
            for slider in self.findVolumeSliders(in: vv) {
                slider.setValue(1.0, animated: false)
                slider.sendActions(for: [.touchUpInside, .valueChanged])
            }
        }
        if Thread.isMainThread {
            applyMax()
        } else {
            DispatchQueue.main.async(execute: applyMax)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08, execute: applyMax)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: applyMax)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: applyMax)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.85, execute: applyMax)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.35, execute: applyMax)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.00, execute: applyMax)
    }

    func resolveSoundFileName(for claveOrName: String) -> String {
        let c = claveOrName.uppercased().trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: ".MP3", with: "")
        if c.hasPrefix("10-12") || c == "C10_12" { return "c10_12" }
        if c.contains("FORESTAL") || c == "C10_2FORESTAL" { return "c10_2Forestal" }
        if c.contains("10-30") || c == "C10_30" { return "c10_30" }
        if c.contains("9-0") || c == "C9_0" { return "c9_0" }
        if c.contains("LLAMADO") || c.contains("COMANDANCIA") || c == "C_LLAMADOCOMANDANCIA" { return "c_llamadoComandancia" }
        if c.hasPrefix("10-10") || c == "C10_10" { return "c10_10" }
        if c.hasPrefix("10-15") || c == "C10_15" { return "c10_15" }
        if c.hasPrefix("10-0") || c == "C10_0" { return "c10_0" }
        if c.hasPrefix("10-1") || c == "C10_1" { return "c10_1" }
        if c.hasPrefix("10-2") || c == "C10_2" { return "c10_2" }
        if c.hasPrefix("10-3") || c == "C10_3" { return "c10_3" }
        if c.hasPrefix("10-4") || c == "C10_4" { return "c10_4" }
        if c.hasPrefix("10-5") || c == "C10_5" { return "c10_5" }
        if c.hasPrefix("10-6") || c == "C10_6" { return "c10_6" }
        if c.hasPrefix("10-7") || c == "C10_7" { return "c10_7" }
        if c.hasPrefix("10-8") || c == "C10_8" { return "c10_8" }
        if c.hasPrefix("10-9") || c == "C10_9" { return "c10_9" }
        if c == "ALERTA" || c == "ALERTAS" { return "alertas" }
        if c == "IMPORTANTE" { return "importante" }
        if c == "EVACUACION" || c == "EVACUACION.WAV" { return "evacuacion" }
        return "despacho"
    }

    private func mapSoundKeyToCustomSlots(_ resolvedKey: String) -> [String] {
        switch resolvedKey {
        case "c10_0": return ["10_0", "TONO_BASE_DESPACHO"]
        case "c10_1": return ["10_1", "TONO_BASE_DESPACHO"]
        case "c10_2": return ["10_2", "TONO_BASE_DESPACHO"]
        case "c10_2Forestal": return ["ALARMA_FORESTAL", "10_2", "TONO_BASE_DESPACHO"]
        case "c10_3": return ["10_3", "TONO_BASE_DESPACHO"]
        case "c10_4": return ["10_4", "TONO_BASE_DESPACHO"]
        case "c10_5": return ["10_5", "TONO_BASE_DESPACHO"]
        case "c10_6": return ["10_6", "TONO_BASE_DESPACHO"]
        case "c10_7": return ["10_7", "TONO_BASE_DESPACHO"]
        case "c10_8": return ["10_8", "TONO_BASE_DESPACHO"]
        case "c10_9": return ["10_9", "TONO_BASE_DESPACHO"]
        case "c10_10": return ["10_10", "TONO_BASE_DESPACHO"]
        case "c10_12": return ["10_12", "TONO_BASE_DESPACHO"]
        case "c10_15": return ["10_15", "TONO_BASE_DESPACHO"]
        case "c10_30": return ["10_30", "TONO_BASE_DESPACHO"]
        case "c9_0": return ["9_0", "TONO_BASE_DESPACHO"]
        case "c_llamadoComandancia": return ["LLAMADO_DE_COMANDANCIA", "TONO_BASE_DESPACHO"]
        case "despacho": return ["TONO_BASE_DESPACHO"]
        case "importante", "alertas": return ["TONO_ORDEN_IMPORTANTE"]
        case "evacuacion": return ["TONO_EVACUACION"]
        default: return []
        }
    }

    private func resolveCustomLibrarySoundURL(for resolvedKey: String, rawName: String) -> URL? {
        let fm = FileManager.default
        guard let libDir = fm.urls(for: .libraryDirectory, in: .userDomainMask).first else { return nil }
        let soundsDir = libDir.appendingPathComponent("Sounds", isDirectory: true)

        let trimmed = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.lowercased().hasPrefix("snt_") {
            let directUrl = soundsDir.appendingPathComponent(trimmed)
            if fm.fileExists(atPath: directUrl.path) {
                return directUrl
            }
        }

        guard let customMap = UserDefaults.standard.dictionary(forKey: "CUSTOM_IOS_TONES_MAP") as? [String: String] else {
            return nil
        }
        for slot in mapSoundKeyToCustomSlots(resolvedKey) {
            if let customFile = customMap[slot], !customFile.isEmpty {
                let candidate = soundsDir.appendingPathComponent(customFile)
                if fm.fileExists(atPath: candidate.path) {
                    return candidate
                }
            }
        }
        return nil
    }

    func syncCustomInstitutionTones(_ manifestDict: [String: Any]?) {
        guard let entries = manifestDict?["entries"] as? [String: Any] else { return }
        DispatchQueue.global(qos: .utility).async {
            let fm = FileManager.default
            guard let libDir = fm.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
            let soundsDir = libDir.appendingPathComponent("Sounds", isDirectory: true)
            try? fm.createDirectory(at: soundsDir, withIntermediateDirectories: true)

            var customMap: [String: String] = [:]
            var activeFiles = Set<String>()

            for (slotId, val) in entries {
                guard let item = val as? [String: Any] else { continue }
                let iosFileName = (item["iosFileName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let iosWavUrlStr = (item["iosWavUrl"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let fallbackUrlStr = (item["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let downloadUrlStr = !iosWavUrlStr.isEmpty ? iosWavUrlStr : fallbackUrlStr
                if iosFileName.isEmpty || downloadUrlStr.isEmpty { continue }
                guard let remoteUrl = URL(string: downloadUrlStr) else { continue }

                let destUrl = soundsDir.appendingPathComponent(iosFileName)
                if !fm.fileExists(atPath: destUrl.path) {
                    if let data = try? Data(contentsOf: remoteUrl), data.count > 256 {
                        try? data.write(to: destUrl, options: .atomic)
                    }
                }
                if fm.fileExists(atPath: destUrl.path) {
                    customMap[slotId] = iosFileName
                    activeFiles.insert(iosFileName)
                }
            }

            UserDefaults.standard.set(customMap, forKey: "CUSTOM_IOS_TONES_MAP")

            if let files = try? fm.contentsOfDirectory(at: soundsDir, includingPropertiesForKeys: nil) {
                for f in files where f.lastPathComponent.hasPrefix("snt_") && !activeFiles.contains(f.lastPathComponent) {
                    try? fm.removeItem(at: f)
                }
            }
        }
    }

    #if !APPSTORE_STRICT
    private static func makeSilentWavData() -> Data {
        let sampleRate: UInt32 = 8000
        let numSamples: UInt32 = 8000 // 1 segundo de silencio digital puro (muestras PCM = 0)
        let bytesPerSample: UInt16 = 2
        let numChannels: UInt16 = 1
        let dataSize: UInt32 = numSamples * UInt32(bytesPerSample)
        let riffChunkSize: UInt32 = 36 + dataSize
        let byteRate: UInt32 = sampleRate * UInt32(numChannels) * UInt32(bytesPerSample)
        let blockAlign: UInt16 = numChannels * bytesPerSample
        let bitsPerSample: UInt16 = 16

        var data = Data(capacity: Int(44 + dataSize))
        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // "RIFF"
        var leRiff = riffChunkSize.littleEndian
        withUnsafeBytes(of: &leRiff) { data.append(contentsOf: $0) }
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // "WAVE"
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // "fmt "
        var subchunk1Size: UInt32 = 16
        withUnsafeBytes(of: &subchunk1Size) { data.append(contentsOf: $0) }
        var audioFormat: UInt16 = 1 // PCM
        withUnsafeBytes(of: &audioFormat) { data.append(contentsOf: $0) }
        var leChannels = numChannels.littleEndian
        withUnsafeBytes(of: &leChannels) { data.append(contentsOf: $0) }
        var leSampleRate = sampleRate.littleEndian
        withUnsafeBytes(of: &leSampleRate) { data.append(contentsOf: $0) }
        var leByteRate = byteRate.littleEndian
        withUnsafeBytes(of: &leByteRate) { data.append(contentsOf: $0) }
        var leBlockAlign = blockAlign.littleEndian
        withUnsafeBytes(of: &leBlockAlign) { data.append(contentsOf: $0) }
        var leBits = bitsPerSample.littleEndian
        withUnsafeBytes(of: &leBits) { data.append(contentsOf: $0) }
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // "data"
        var leDataSize = dataSize.littleEndian
        withUnsafeBytes(of: &leDataSize) { data.append(contentsOf: $0) }
        data.append(Data(count: Int(dataSize))) // 100% muestras en 0 (silencio absoluto)
        return data
    }
    #endif

    func updateBackgroundKeepAlive() {
        #if !APPSTORE_STRICT
        let defaults = UserDefaults.standard
        let estado = (defaults.string(forKey: "USER_ESTADO") ?? "0-9").uppercased().trimmingCharacters(in: .whitespacesAndNewlines)

        guard !IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults) && estado == "0-9" else {
            stopBackgroundKeepAlive()
            return
        }

        // En primer plano NO necesitamos reproducir ningún stream keep-alive
        if AppDelegate.isAppInForeground {
            stopBackgroundKeepAlive()
            return
        }

        // Si ya está sonando la alarma real o ya está corriendo el keep-alive silencioso, mantener activo
        if let active = audioPlayer, active.isPlaying {
            return
        }
        if let ka = keepAlivePlayer, ka.isPlaying {
            ka.volume = 0.0
            return
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try? session.setActive(true)
            let silentWav = Self.makeSilentWavData()
            let player = try AVAudioPlayer(data: silentWav, fileTypeHint: AVFileType.wav.rawValue)
            // Silencio PCM puro (muestras = 0) + volumen 0.0: jamás emite ningún tono ni ruido por el parlante
            player.volume = 0.0
            player.numberOfLoops = -1
            player.prepareToPlay()
            player.play()
            self.keepAlivePlayer = player
        } catch {}
        #endif
    }

    func stopBackgroundKeepAlive() {
        #if !APPSTORE_STRICT
        keepAlivePlayer?.stop()
        keepAlivePlayer = nil
        #endif
    }

    func play(nameOrClave: String, forceMaxVolume: Bool = true) {
        if !Thread.isMainThread {
            DispatchQueue.main.async { [weak self] in
                self?.play(nameOrClave: nameOrClave, forceMaxVolume: forceMaxVolume)
            }
            return
        }
        let defaults = UserDefaults.standard
        let upper = nameOrClave.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "SILENCIO_ABSOLUTO") {
            return
        }
        let isAdminOrEvacTone = (upper == "ALERTA" || upper == "ALERTAS" || upper == "IMPORTANTE" || upper.contains("EVACUAC"))
        if IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults) && !isAdminOrEvacTone {
            return
        }
        let fileName = resolveSoundFileName(for: nameOrClave)
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)

        // Evitar que Push + Firestore Snapshot disparen el mismo MP3 con segundos de diferencia generando doble reproducción con eco
        if let active = audioPlayer, active.isPlaying, fileName == lastPlayedSoundKey, (nowMs - lastAlarmStartMs) < 12_000 {
            if forceMaxVolume {
                forceHardwareSystemVolumeToMax()
            }
            return
        }

        audioPlayer?.stop()
        audioPlayer = nil
        stopBackgroundKeepAlive()

        guard let url = resolveCustomLibrarySoundURL(for: fileName, rawName: nameOrClave)
                ?? Bundle.main.url(forResource: fileName, withExtension: "mp3")
                ?? Bundle.main.url(forResource: fileName.lowercased(), withExtension: "mp3")
                ?? Bundle.main.url(forResource: fileName, withExtension: "wav")
                ?? Bundle.main.url(forResource: fileName.lowercased(), withExtension: "wav")
                ?? Bundle.main.url(forResource: "despacho", withExtension: "mp3")
                ?? Bundle.main.url(forResource: "alertas", withExtension: "mp3") else {
            vibrateEmergency()
            return
        }

        let session = AVAudioSession.sharedInstance()
        if forceMaxVolume {
            // CRÍTICO PARA iOS 0-9:
            // 1) Activar .playback SIN .mixWithOthers interrumpe y silencia al instante el sonido bajo de SpringBoard (cero eco doble).
            // 2) .playback ignora el interruptor físico de silencio del iPhone.
            // 3) Si en algún estado restringido iOS rechaza categoría exclusiva, cae de respaldo a [.mixWithOthers, .duckOthers].
            var exclusiveActivated = false
            do {
                try session.setCategory(.playback, mode: .default, options: [.duckOthers])
                try session.setActive(true, options: [])
                exclusiveActivated = true
            } catch {
                exclusiveActivated = false
            }
            if !exclusiveActivated {
                try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers, .duckOthers])
                try? session.setActive(true)
            }
            // Subir el volumen físico del sistema al 100% ANTES de la primera muestra de audio del 1er tono
            forceHardwareSystemVolumeToMax()
        } else {
            try? session.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
            try? session.setActive(true)
        }

        do {
            let player = try AVAudioPlayer(contentsOf: url)
            player.delegate = self
            player.volume = 1.0
            player.prepareToPlay()
            if forceMaxVolume {
                forceHardwareSystemVolumeToMax()
                let startAt = player.deviceCurrentTime + 0.14
                if !player.play(atTime: startAt) {
                    player.play()
                }
            } else {
                player.play()
            }
            self.audioPlayer = player
            self.lastAlarmStartMs = nowMs
            self.lastPlayedSoundKey = fileName
            if forceMaxVolume {
                forceHardwareSystemVolumeToMax()
            }
            vibrateEmergency()
        } catch {
            vibrateEmergency()
            updateBackgroundKeepAlive()
        }
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        if player === audioPlayer {
            audioPlayer = nil
            lastAlarmStartMs = 0
            lastPlayedSoundKey = ""
            updateBackgroundKeepAlive()
        }
    }

    func playEvacuationLoop(ignoreGuards: Bool = false) {
        if !Thread.isMainThread {
            DispatchQueue.main.async { [weak self] in
                self?.playEvacuationLoop(ignoreGuards: ignoreGuards)
            }
            return
        }
        let defaults = UserDefaults.standard
        if !ignoreGuards && (defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "IS_CENTRAL_ACTIVE")) {
            return
        }
        if let active = audioPlayer, active.isPlaying, lastPlayedSoundKey == "evacuacion", active.numberOfLoops < 0 {
            forceHardwareSystemVolumeToMax()
            return
        }
        audioPlayer?.stop()
        audioPlayer = nil
        stopBackgroundKeepAlive()

        guard let url = Bundle.main.url(forResource: "evacuacion", withExtension: "wav")
                ?? Bundle.main.url(forResource: "alertas", withExtension: "mp3") else {
            vibrateEmergency()
            return
        }

        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, options: [.duckOthers])
            try session.setActive(true, options: [])
        } catch {
            try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers, .duckOthers])
            try? session.setActive(true)
        }
        forceHardwareSystemVolumeToMax()

        do {
            let player = try AVAudioPlayer(contentsOf: url)
            player.delegate = self
            player.volume = 1.0
            player.numberOfLoops = -1
            player.prepareToPlay()
            player.play()
            self.audioPlayer = player
            self.lastAlarmStartMs = Int64(Date().timeIntervalSince1970 * 1000)
            self.lastPlayedSoundKey = "evacuacion"
            forceHardwareSystemVolumeToMax()
            vibrateEmergency()
        } catch {
            vibrateEmergency()
            updateBackgroundKeepAlive()
        }
    }

    func stop() {
        vibrationBurstToken &+= 1
        audioPlayer?.stop()
        audioPlayer = nil
        lastAlarmStartMs = 0
        lastPlayedSoundKey = ""
        updateBackgroundKeepAlive()
    }

    func vibrateEmergency() {
        vibrationBurstToken &+= 1
        let activeToken = vibrationBurstToken
        let isForeground = AppDelegate.isAppInForeground
        if isForeground {
            let gen = UIImpactFeedbackGenerator(style: .heavy)
            gen.prepare()
            gen.impactOccurred()
        }
        AudioServicesPlayAlertSound(kSystemSoundID_Vibrate)
        let delays: [Double] = isForeground
            ? [0.6, 1.2]
            : [0.65, 1.3, 2.0, 2.75, 3.5, 4.3, 5.1]
        for d in delays {
            DispatchQueue.main.asyncAfter(deadline: .now() + d) { [weak self] in
                guard let self = self, self.vibrationBurstToken == activeToken else { return }
                AudioServicesPlayAlertSound(kSystemSoundID_Vibrate)
            }
        }
    }

    func cancelRepeat(for dispatchId: String) {
        let cancelBlock: () -> Void = { [weak self] in
            guard let self = self else { return }
            let keys = self.repeatTimers.keys.filter { $0 == dispatchId || $0.hasPrefix("\(dispatchId)_") }
            for k in keys {
                self.repeatTimers[k]?.invalidate()
                self.repeatTimers.removeValue(forKey: k)
                self.repeatScheduledAtMs.removeValue(forKey: k)
            }
            self.repeatScheduledAtMs.removeValue(forKey: dispatchId)
            let notifIds = ["repeat_60s_\(dispatchId)", "disp_rep60_\(dispatchId)"]
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: notifIds)
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: notifIds)
        }
        if Thread.isMainThread {
            cancelBlock()
        } else {
            DispatchQueue.main.async(execute: cancelBlock)
        }
    }

    func cancelAllRepeats() {
        let clearBlock: () -> Void = { [weak self] in
            guard let self = self else { return }
            var legacyNotifIds: [String] = []
            for (k, t) in self.repeatTimers {
                t.invalidate()
                legacyNotifIds.append("repeat_60s_\(k)")
                legacyNotifIds.append("disp_rep60_\(k)")
            }
            self.repeatTimers.removeAll()
            self.repeatScheduledAtMs.removeAll()
            let center = UNUserNotificationCenter.current()
            if !legacyNotifIds.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: legacyNotifIds)
                center.removeDeliveredNotifications(withIdentifiers: legacyNotifIds)
            }
            center.getPendingNotificationRequests { reqs in
                let staleIds = reqs.map(\.identifier).filter { $0.hasPrefix("repeat_60s_") || $0.hasPrefix("disp_rep60_") }
                if !staleIds.isEmpty {
                    center.removePendingNotificationRequests(withIdentifiers: staleIds)
                }
            }
        }
        if Thread.isMainThread {
            clearBlock()
        } else {
            DispatchQueue.main.async(execute: clearBlock)
        }
    }

    func pruneExpiredRepeatTimers() {
        let pruneBlock: () -> Void = { [weak self] in
            guard let self = self else { return }
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
            var expiredKeys: [String] = []
            for (k, _) in self.repeatTimers {
                let scheduledAt = self.repeatScheduledAtMs[k] ?? 0
                if scheduledAt <= 0 || (nowMs - scheduledAt) > 95_000 {
                    expiredKeys.append(k)
                }
            }
            for k in expiredKeys {
                self.repeatTimers[k]?.invalidate()
                self.repeatTimers.removeValue(forKey: k)
                self.repeatScheduledAtMs.removeValue(forKey: k)
                UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["repeat_60s_\(k)", "disp_rep60_\(k)"])
            }
            let center = UNUserNotificationCenter.current()
            center.getPendingNotificationRequests { reqs in
                let legacyIds = reqs.map(\.identifier).filter { $0.hasPrefix("repeat_60s_") }
                if !legacyIds.isEmpty {
                    center.removePendingNotificationRequests(withIdentifiers: legacyIds)
                }
            }
        }
        if Thread.isMainThread {
            pruneBlock()
        } else {
            DispatchQueue.main.async(execute: pruneBlock)
        }
    }

    func scheduleRepeat(dispatchId: String, clave: String) {
        let cleanId = dispatchId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanId.isEmpty else { return }
        let scheduleBlock: () -> Void = { [weak self] in
            guard let self = self else { return }
            if self.playedRepeat60sDispatchIds.contains(cleanId) {
                return
            }
            self.cancelRepeat(for: cleanId)

            // IMPORTANTE ANTI-FALSAS ALARMAS iOS:
            // Jamás registrar UNTimeIntervalNotificationTrigger local con sonido ciego a 60s, porque si el operador
            // cancela el pre-despacho mientras el iPhone está suspendido o sin señal, iOS reproduciría el MP3 igual.
            // Si el proceso está suspendido, Cloud Functions (`enviarDespacho`) verifica Firestore en vivo a los 60s y envía
            // un APNs con TTL corto; si el proceso sigue activo, este Timer consulta el servidor en vivo (`source: .server`)
            // y valida reloj de pared (`elapsedMs <= 95_000`) para descartar timers congelados que despierten horas después.
            let scheduledAtMs = Int64(Date().timeIntervalSince1970 * 1000.0)
            self.repeatScheduledAtMs[cleanId] = scheduledAtMs

            let timer = Timer(timeInterval: 60.0, repeats: false) { [weak self] _ in
                guard let self = self else { return }
                self.repeatTimers.removeValue(forKey: cleanId)
                self.repeatScheduledAtMs.removeValue(forKey: cleanId)
                UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["repeat_60s_\(cleanId)"])

                // 1. Candado estricto de reloj real (evita que un RunLoop congelado en segundo plano suene minutos u horas después)
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
                let elapsedMs = nowMs - scheduledAtMs
                guard elapsedMs >= 45_000 && elapsedMs <= 95_000 else { return }

                let defaults = UserDefaults.standard
                if IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults) { return }
                let estado = (defaults.string(forKey: "USER_ESTADO") ?? "0-8").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                if estado != "0-9" { return }
                let declined = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
                let attended = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
                if declined.contains(cleanId) || attended.contains(cleanId) { return }

                let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if enServicio == cleanId || enServicio == "-\(cleanId)" { return }
                if self.playedRepeat60sDispatchIds.contains(cleanId) { return }

                let myUserId = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                guard AppDelegate.currentTenantProjectId != nil || FirebaseApp.app() != nil else { return }

                // 2. Verificación obligatoria contra el servidor en vivo (paridad 100% con MainActivity.kt en Android):
                // si el despacho fue cancelado/cerrado, tiene > 7 min o falla la red, NO suena jamás.
                AppDelegate.activeFirestore().collection("despachos").document(cleanId).getDocument(source: .server) { [weak self] snap, err in
                    guard let self = self else { return }
                    guard err == nil, let snap = snap, snap.exists, let raw = snap.data() else { return }

                    let postFetchNowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
                    guard (postFetchNowMs - scheduledAtMs) <= 105_000 else { return }
                    guard !IOSDispatchTimeValidator.isDispatchClosed(raw) else { return }
                    guard !IOSDispatchTimeValidator.isTooOld(data: raw, maxAgeMs: 420_000) else { return }
                    if !myUserId.isEmpty && IOSDispatchTimeValidator.hasUserRespondedInDoc(raw, userId: myUserId) {
                        return
                    }

                    let curDefaults = UserDefaults.standard
                    if IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(curDefaults) { return }
                    let curEst = (curDefaults.string(forKey: "USER_ESTADO") ?? "0-8").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                    guard curEst == "0-9" else { return }
                    let curDeclined = curDefaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
                    let curAttended = curDefaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
                    if curDeclined.contains(cleanId) || curAttended.contains(cleanId) { return }
                    let curSvc = (curDefaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    if curSvc == cleanId || curSvc == "-\(cleanId)" { return }

                    guard self.claimRepeat60sIfNeeded(dispatchId: cleanId) else { return }
                    let freshClave = AppDelegate.stringFromAny(raw["clave"], fallback: clave)
                    if AppDelegate.isAppInForeground {
                        self.vibrateEmergency()
                    } else {
                        self.play(nameOrClave: freshClave, forceMaxVolume: true)
                    }
                    AppDelegate.dispatchNativeIntentToWebView(dispatchId: cleanId, showFullscreen: true)
                }
            }
            RunLoop.main.add(timer, forMode: .common)
            self.repeatTimers[cleanId] = timer
        }
        if Thread.isMainThread {
            scheduleBlock()
        } else {
            DispatchQueue.main.async(execute: scheduleBlock)
        }
    }
}

// ============================================================================
// 2.5. SERVICIO NATIVO DE TIEMPO REAL EN iOS (DESPACHOS, CENTRAL Y ALERTAS)
// ============================================================================
final class IOSRealtimeService {
    static let shared = IOSRealtimeService()
    private var despachosListener: ListenerRegistration?
    private var centralListener: ListenerRegistration?
    private var vehiculosListener: ListenerRegistration?
    private var alertasListener: ListenerRegistration?
    private var personalListener: ListenerRegistration?
    private var sciIncidentesListener: ListenerRegistration?
    private var sciSubcolListeners: [String: ListenerRegistration] = [:]
    private var alertedSciIds = Set<String>()
    private var activeProjectId: String?
    private var isFirstDispatchSnapshot = true
    private var isFirstPersonalSnapshot = true
    private var knownDispatchIds = Set<String>()
    private var activeOpenDispatchIds = Set<String>()
    private var lastDispatchClaves: [String: String] = [:]
    private var lastDispatchEstados: [String: String] = [:]
    private var lastUnitConductorReq: [String: Int64] = [:]
    private var lastUnitPersonalReq: [String: Int64] = [:]
    private var latestCentralPayload: [String: Any]?
    private var latestDespachosPayload: [[String: Any]]?
    private var latestVehiculosPayload: [[String: Any]]?
    private var latestAlertasPayload: [[String: Any]]?
    private var latestPersonalPayload: [[String: Any]]?
    private var latestPersonalSelfPayload: [String: Any]?
    private var lastNativeSnapshotAt: TimeInterval = 0

    private init() {
        let defaults = UserDefaults.standard
        let alerted = defaults.stringArray(forKey: "ALERTED_DISPATCH_IDS") ?? []
        let played = defaults.stringArray(forKey: "PLAYED_FIRST_TONE_IDS") ?? []
        knownDispatchIds = Set(alerted).union(played)
    }

    func sanitizeFirestoreValue(_ val: Any?) -> Any {
        guard let v = val else { return NSNull() }
        if v is NSNull {
            return NSNull()
        }
        if let ts = v as? Timestamp {
            return Int64(ts.dateValue().timeIntervalSince1970 * 1000)
        }
        if let dt = v as? Date {
            return Int64(dt.timeIntervalSince1970 * 1000)
        }
        if let gp = v as? GeoPoint {
            return ["lat": gp.latitude, "lng": gp.longitude]
        }
        if let ref = v as? DocumentReference {
            return ref.path
        }
        if let dict = v as? [String: Any] {
            var out: [String: Any] = [:]
            for (k, subVal) in dict {
                out[k] = sanitizeFirestoreValue(subVal)
            }
            return out
        }
        if let arr = v as? [Any] {
            return arr.map { sanitizeFirestoreValue($0) }
        }
        if let str = v as? String {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed == "<null>" || trimmed == "null" {
                return NSNull()
            }
            return str
        }
        if v is NSNumber || v is Bool || v is Int || v is Int64 || v is Double {
            return v
        }
        return "\(v)"
    }

    func sanitizeDoc(_ dict: [String: Any]) -> [String: Any] {
        var out: [String: Any] = [:]
        for (k, v) in dict {
            out[k] = sanitizeFirestoreValue(v)
        }
        return out
    }

    func stopAll() {
        despachosListener?.remove()
        despachosListener = nil
        centralListener?.remove()
        centralListener = nil
        vehiculosListener?.remove()
        vehiculosListener = nil
        alertasListener?.remove()
        alertasListener = nil
        personalListener?.remove()
        personalListener = nil
        sciIncidentesListener?.remove()
        sciIncidentesListener = nil
        for (_, subL) in sciSubcolListeners { subL.remove() }
        sciSubcolListeners.removeAll()
        activeProjectId = nil
    }

    func ensureListenersRunning() {
        let currentPid = AppDelegate.currentTenantProjectId ?? FirebaseApp.app()?.options.projectID ?? ""
        let nowSec = Date().timeIntervalSince1970
        let isStale = (lastNativeSnapshotAt > 0) && ((nowSec - lastNativeSnapshotAt) > 120.0)
        if despachosListener != nil && centralListener != nil && !currentPid.isEmpty && activeProjectId == currentPid && !isStale {
            // Re-sincronizar los últimos snapshots cacheados al WebView sin reiniciar los listeners ni perder despachos en curso
            if let c = latestCentralPayload {
                pushSnapshotToWebView(collection: "central", payload: c)
            }
            if let d = latestDespachosPayload {
                pushSnapshotToWebView(collection: "despachos", payload: d)
            }
            if let v = latestVehiculosPayload {
                pushSnapshotToWebView(collection: "vehiculos", payload: v)
            }
            if let a = latestAlertasPayload {
                pushSnapshotToWebView(collection: "alertas", payload: a)
            }
            if let p = latestPersonalPayload {
                pushSnapshotToWebView(collection: "personal", payload: p)
            }
            if let ps = latestPersonalSelfPayload {
                pushSnapshotToWebView(collection: "personalSelf", payload: ps)
            }
            return
        }
        startListeners(resetFirstFlags: activeProjectId != currentPid)
    }

    func restartListenersPreservingState() {
        let currentPid = AppDelegate.currentTenantProjectId ?? FirebaseApp.app()?.options.projectID ?? ""
        guard !currentPid.isEmpty else { return }
        startListeners(resetFirstFlags: false)
    }

    func startListeners(resetFirstFlags: Bool = true) {
        stopAll()
        guard AppDelegate.currentTenantProjectId != nil || FirebaseApp.app() != nil else { return }
        activeProjectId = AppDelegate.currentTenantProjectId ?? FirebaseApp.app()?.options.projectID
        if resetFirstFlags {
            isFirstDispatchSnapshot = true
            isFirstPersonalSnapshot = true
        }
        let db = AppDelegate.activeFirestore()
        db.enableNetwork(completion: nil)

        // 1. Listener nativo de accesos/central
        centralListener = db.collection("accesos").document("central").addSnapshotListener { [weak self] snap, error in
            guard let self = self else { return }
            if error != nil {
                self.centralListener?.remove()
                self.centralListener = nil
                return
            }
            self.lastNativeSnapshotAt = Date().timeIntervalSince1970
            let raw = snap?.data() ?? [:]
            let clean = self.sanitizeDoc(raw)

            let estadoCentral = ((clean["estado"] as? String) ?? "").lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
            let isClosed = estadoCentral.isEmpty || estadoCentral == "cerrado" || estadoCentral == "inactivo" || estadoCentral == "finalizado"
            let rawOpId = clean["idRegistro"]
            let opId = isClosed ? "" : (rawOpId != nil && !(rawOpId is NSNull) ? "\(rawOpId!)" : "").trimmingCharacters(in: .whitespacesAndNewlines)
            let rawOpRadial = clean["idRadial"]
            let opRadial = isClosed ? "" : (rawOpRadial != nil && !(rawOpRadial is NSNull) ? "\(rawOpRadial!)" : "").trimmingCharacters(in: .whitespacesAndNewlines)

            let defaults = UserDefaults.standard
            let myId = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let myRadial = (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

            let isMeCentral: Bool
            if isClosed {
                isMeCentral = false
            } else if !opId.isEmpty && !myId.isEmpty {
                let idMatches = opId.caseInsensitiveCompare(myId) == .orderedSame
                let radialConflict = !opRadial.isEmpty && !myRadial.isEmpty && opRadial.caseInsensitiveCompare(myRadial) != .orderedSame
                isMeCentral = idMatches && !radialConflict
            } else if !opRadial.isEmpty && !myRadial.isEmpty {
                isMeCentral = opRadial.caseInsensitiveCompare(myRadial) == .orderedSame
            } else {
                isMeCentral = false
            }
            defaults.set(isMeCentral, forKey: "IS_CENTRAL_ACTIVE")
            if isMeCentral {
                IOSSoundPlayer.shared.stop()
            }

            self.latestCentralPayload = clean
            self.pushSnapshotToWebView(collection: "central", payload: clean)
        }

        // 2. Listener nativo de despachos activos
        despachosListener = db.collection("despachos")
            .whereField("estado", in: ["activa", "ACTIVA", "activo", "ACTIVO", "pre-despacho", "PRE-DESPACHO", "en curso", "EN CURSO"])
            .addSnapshotListener(includeMetadataChanges: true) { [weak self] snap, error in
            guard let self = self else { return }
            if error != nil {
                self.despachosListener?.remove()
                self.despachosListener = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) {
                    AppDelegate.authenticateNativeApp(AppDelegate.activeFirebaseApp(), forceRefresh: true) {
                        self.restartListenersPreservingState()
                    }
                }
                return
            }
            guard let snap = snap else { return }
            let isFromCache = snap.metadata.isFromCache
            if !isFromCache {
                self.lastNativeSnapshotAt = Date().timeIntervalSince1970
            }
            let documents = snap.documents
            var rawDocsArray: [[String: Any]] = []
            for doc in documents {
                rawDocsArray.append([
                    "id": doc.documentID,
                    "data": self.sanitizeDoc(doc.data()),
                    "hasPendingWrites": doc.metadata.hasPendingWrites
                ])
            }

            // REGLA CRÍTICA ANTI-FALSAS ALARMAS iOS:
            // Al reconectar o despertar en segundo plano, Firestore iOS SDK emite primero documentos viejos desde caché SQLite
            // (`isFromCache == true`) antes de consultar al servidor. Jamás emitir audio, vibración, banners ni programar
            // timers de 60s con datos de caché local; solo actualizar la vista UI y esperar confirmación real del servidor.
            if isFromCache {
                self.latestDespachosPayload = rawDocsArray
                self.pushSnapshotToWebView(collection: "despachos", payload: rawDocsArray)
                return
            }

            let defaults = UserDefaults.standard
            let isSilentUser = IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults)
            let myUserId = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let isCommanderDevice = ((defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines) == "1") || defaults.bool(forKey: "USER_MODO_ADMIN")
            let userEstado = (defaults.string(forKey: "USER_ESTADO") ?? "0-9").uppercased().trimmingCharacters(in: .whitespacesAndNewlines)
            let is09 = (userEstado == "0-9")
            let isConductor = defaults.bool(forKey: "USER_CONDUCTOR")
            let attendedIds = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
            let declinedIds = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
            var alertedIds = defaults.stringArray(forKey: "ALERTED_DISPATCH_IDS") ?? []
            var didModifyAlerted = false
            let userEnServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            var currentOpenIds = Set<String>()

            for item in rawDocsArray {
                guard let docId = item["id"] as? String,
                      let cleanData = item["data"] as? [String: Any] else { continue }

                if IOSDispatchTimeValidator.isDispatchClosed(cleanData) {
                    IOSSoundPlayer.shared.cancelRepeat(for: docId)
                    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["disp_\(docId)", "repeat_60s_\(docId)", "disp_rep60_\(docId)"])
                    continue
                }

                currentOpenIds.insert(docId)
                let estado = ((cleanData["estado"] as? String) ?? "activa").lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
                let clave = ((cleanData["clave"] as? String) ?? "10-0").trimmingCharacters(in: .whitespacesAndNewlines)
                let rawDir = ((cleanData["direccion"] as? String) ?? (cleanData["lugar"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let direccion = !rawDir.isEmpty ? rawDir : (estado == "pre-despacho" ? "Pre-despacho en preparación..." : "Ubicación en curso")

                let isLateFiveMin = IOSDispatchTimeValidator.isTooOld(data: cleanData, maxAgeMs: IOSDispatchTimeValidator.maxDispatchAgeMs)
                let isLateTwoMinSound = IOSDispatchTimeValidator.isTooOld(data: cleanData, maxAgeMs: IOSDispatchTimeValidator.maxSoundAgeMs)
                let isVeryOld15Min = IOSDispatchTimeValidator.isTooOld(data: cleanData, maxAgeMs: IOSDispatchTimeValidator.maxLateBannerAgeMs)
                let isSciCommanderSilent = !AppDelegate.stringFromAny(cleanData["idIncidenteSci"]).isEmpty && isCommanderDevice
                let respondedInDoc = IOSDispatchTimeValidator.hasUserRespondedInDoc(cleanData, userId: myUserId)
                let isAttending = attendedIds.contains(docId) || userEnServicio == docId
                let hasDeclined = declinedIds.contains(docId) || userEnServicio == "-\(docId)" || respondedInDoc
                let alreadySeenOrPlayed = alertedIds.contains(docId) || IOSSoundPlayer.shared.hasAlreadySeenOrPlayedFirstTone(dispatchId: docId)

                if self.isFirstDispatchSnapshot {
                    self.knownDispatchIds.insert(docId)
                    self.lastDispatchClaves[docId] = clave
                    self.lastDispatchEstados[docId] = estado
                    if let unidades = (cleanData["unidades"] as? [String: Any]) ?? (cleanData["unidadesEnServicio"] as? [String: Any]) {
                        for (uName, uVal) in unidades {
                            if let uMap = uVal as? [String: Any] {
                                let cTs = IOSDispatchTimeValidator.parseEpochMs(uMap["solicitudConductorTimestamp"])
                                let pTs = IOSDispatchTimeValidator.parseEpochMs(uMap["solicitudPersonalTimestamp"])
                                self.lastUnitConductorReq["\(docId)_\(uName)"] = cTs
                                self.lastUnitPersonalReq["\(docId)_\(uName)"] = pTs
                            }
                        }
                    }
                    if !alreadySeenOrPlayed && !isAttending && !hasDeclined && !isSilentUser && !isSciCommanderSilent {
                        alertedIds.append(docId)
                        didModifyAlerted = true
                        if isVeryOld15Min {
                            // Despacho antiguo (> 15 min o sin timestamp): registrar como visto en silencio total
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                        } else if isLateTwoMinSound {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                            IOSSoundPlayer.shared.vibrateEmergency()
                            if !AppDelegate.isAppInForeground {
                                self.postLocalBanner(
                                    id: "disp_\(docId)",
                                    title: "⚠️ ALERTA CON RETARDO POR MALA SEÑAL",
                                    body: "DESPACHO \(clave): \(direccion)",
                                    soundName: nil,
                                    playDefaultIfNil: false,
                                    userInfo: ["type": "DISPATCH", "payloadId": docId, "clave": clave]
                                )
                            }
                        } else if AppDelegate.isAppInForeground {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                            IOSSoundPlayer.shared.vibrateEmergency()
                            if is09 {
                                AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                            }
                        } else {
                            if is09 {
                                if IOSSoundPlayer.shared.claimFirstToneIfNeeded(dispatchId: docId) {
                                    IOSSoundPlayer.shared.play(nameOrClave: clave, forceMaxVolume: true)
                                    IOSSoundPlayer.shared.scheduleRepeat(dispatchId: docId, clave: clave)
                                }
                                AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                            } else {
                                IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                                IOSSoundPlayer.shared.vibrateEmergency()
                            }
                            self.postLocalBanner(
                                id: "disp_\(docId)",
                                title: "🚨 DESPACHO \(clave)",
                                body: direccion,
                                soundName: nil,
                                playDefaultIfNil: false,
                                userInfo: ["type": "DISPATCH", "payloadId": docId, "clave": clave]
                            )
                        }
                    } else {
                        IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                    }
                    continue
                }

                if isSilentUser || isSciCommanderSilent {
                    self.knownDispatchIds.insert(docId)
                    self.lastDispatchClaves[docId] = clave
                    self.lastDispatchEstados[docId] = estado
                    IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                    if !alertedIds.contains(docId) {
                        alertedIds.append(docId)
                        didModifyAlerted = true
                    }
                    continue
                }

                // A. Nuevo despacho o pre-despacho en vivo confirmado por el servidor
                if !self.knownDispatchIds.contains(docId) {
                    self.knownDispatchIds.insert(docId)
                    self.lastDispatchClaves[docId] = clave
                    self.lastDispatchEstados[docId] = estado
                    if !alertedIds.contains(docId) {
                        alertedIds.append(docId)
                        didModifyAlerted = true
                    }
                    if !alreadySeenOrPlayed && !isAttending && !hasDeclined {
                        if isVeryOld15Min {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                        } else if isLateTwoMinSound {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                            IOSSoundPlayer.shared.vibrateEmergency()
                            self.postLocalBanner(
                                id: "disp_\(docId)",
                                title: "⚠️ ALERTA CON RETARDO POR MALA SEÑAL",
                                body: "DESPACHO \(clave): \(direccion)",
                                soundName: nil,
                                playDefaultIfNil: false,
                                userInfo: ["type": "DISPATCH", "payloadId": docId, "clave": clave]
                            )
                        } else if AppDelegate.isAppInForeground {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                            IOSSoundPlayer.shared.vibrateEmergency()
                            if is09 {
                                IOSSoundPlayer.shared.scheduleRepeat(dispatchId: docId, clave: clave)
                                AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                            }
                        } else {
                            if is09 {
                                if IOSSoundPlayer.shared.claimFirstToneIfNeeded(dispatchId: docId) {
                                    IOSSoundPlayer.shared.play(nameOrClave: clave, forceMaxVolume: true)
                                    IOSSoundPlayer.shared.scheduleRepeat(dispatchId: docId, clave: clave)
                                }
                                AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                            } else {
                                IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                                IOSSoundPlayer.shared.vibrateEmergency()
                            }
                            self.postLocalBanner(
                                id: "disp_\(docId)",
                                title: "🚨 DESPACHO \(clave)",
                                body: direccion,
                                soundName: nil,
                                playDefaultIfNil: false,
                                userInfo: ["type": "DISPATCH", "payloadId": docId, "clave": clave]
                            )
                        }
                    } else {
                        IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: docId)
                    }
                } else {
                    // A2. Transición de pre-despacho -> activa / en curso:
                    // NO debe volver a sonar ni reiniciar el contador de 60 segundos; el segundo tono es únicamente a los 60s del primer tono.
                    let prevEstado = self.lastDispatchEstados[docId] ?? ""
                    self.lastDispatchEstados[docId] = estado
                    let isPreToActive = (prevEstado == "pre-despacho") && (estado == "activa" || estado == "activo" || estado == "en curso")
                    if isPreToActive && !isAttending && !hasDeclined && is09 && !isLateFiveMin {
                        AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                    }

                    // B. Escalamiento (10-30 / FORESTAL / 9-0) — exige cambio reciente (<= 5 min)
                    let prevClave = self.lastDispatchClaves[docId] ?? ""
                    if !prevClave.isEmpty && prevClave != clave {
                        self.lastDispatchClaves[docId] = clave
                        let cUp = clave.uppercased()
                        let isEscalation = !cUp.hasPrefix("10-12") && (cUp.contains("10-30") || cUp.contains("FORESTAL") || cUp.contains("9-0") || cUp.contains("COMANDANCIA"))
                        let metaTs = IOSDispatchTimeValidator.parseEpochMs(cleanData["_metaTimestamp"])
                        let isRecentEsc = (metaTs > 1_000_000_000_000 && (nowMs - metaTs) <= 300_000) || !isLateFiveMin
                        if isEscalation && !isAttending && isRecentEsc && IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: "esc_\(docId)_\(clave)") {
                            AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                            if AppDelegate.isAppInForeground {
                                IOSSoundPlayer.shared.vibrateEmergency()
                            } else {
                                IOSSoundPlayer.shared.play(nameOrClave: clave, forceMaxVolume: true)
                                self.postLocalBanner(
                                    id: "esc_\(docId)_\(clave)",
                                    title: "🔥 CAMBIO DE CLAVE A \(clave)",
                                    body: "\(direccion) - ¡SE REQUIERE PERSONAL!",
                                    soundName: nil,
                                    playDefaultIfNil: false,
                                    userInfo: ["type": "DISPATCH_UPDATE", "payloadId": docId, "clave": clave]
                                )
                            }
                        }
                    } else {
                        self.lastDispatchClaves[docId] = clave
                    }
                }

                // C. Solicitudes 12-10 (Conductor) y 6-6 (Personal) — solo si la marca temporal tiene <= 90 segundos
                if let unidades = (cleanData["unidades"] as? [String: Any]) ?? (cleanData["unidadesEnServicio"] as? [String: Any]) {
                    for (uName, uVal) in unidades {
                        guard let uMap = uVal as? [String: Any] else { continue }
                        let uEst = AppDelegate.stringFromAny(uMap["estado"]).trimmingCharacters(in: .whitespacesAndNewlines)
                        if uEst == "6-9" || uEst == "6-10" { continue }
                        let cTs = IOSDispatchTimeValidator.parseEpochMs(uMap["solicitudConductorTimestamp"])
                        let pTs = IOSDispatchTimeValidator.parseEpochMs(uMap["solicitudPersonalTimestamp"])
                        let key = "\(docId)_\(uName)"

                        let prevCTs = self.lastUnitConductorReq[key] ?? 0
                        if cTs > prevCTs && cTs > 0 {
                            self.lastUnitConductorReq[key] = cTs
                            let isFresh1210 = (nowMs - cTs) >= -15_000 && (nowMs - cTs) <= 90_000
                            if isFresh1210 && isConductor && !isAttending && !hasDeclined && IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: "req1210_\(key)_\(cTs)") {
                                if AppDelegate.isAppInForeground {
                                    IOSSoundPlayer.shared.vibrateEmergency()
                                    if is09 {
                                        AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                                    }
                                } else {
                                    if is09 {
                                        IOSSoundPlayer.shared.play(nameOrClave: clave.isEmpty ? "despacho" : clave, forceMaxVolume: true)
                                        AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                                    } else {
                                        IOSSoundPlayer.shared.vibrateEmergency()
                                    }
                                    self.postLocalBanner(
                                        id: "req1210_\(key)_\(cTs)",
                                        title: "🚨 SOLICITUD 12-10 (\(uName))",
                                        body: "Se solicita conductor para unidad \(uName) en \(direccion)",
                                        soundName: nil,
                                        playDefaultIfNil: false,
                                        userInfo: ["type": "DISPATCH_UPDATE", "payloadId": docId, "clave": clave]
                                    )
                                }
                            }
                        } else if prevCTs == 0 {
                            self.lastUnitConductorReq[key] = cTs
                        }

                        let prevPTs = self.lastUnitPersonalReq[key] ?? 0
                        if pTs > prevPTs && pTs > 0 {
                            self.lastUnitPersonalReq[key] = pTs
                            let isFresh66 = (nowMs - pTs) >= -15_000 && (nowMs - pTs) <= 90_000
                            if isFresh66 && !isAttending && !hasDeclined && IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: "req66_\(key)_\(pTs)") {
                                if AppDelegate.isAppInForeground {
                                    IOSSoundPlayer.shared.vibrateEmergency()
                                    if is09 {
                                        AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                                    }
                                } else {
                                    if is09 {
                                        IOSSoundPlayer.shared.play(nameOrClave: clave.isEmpty ? "despacho" : clave, forceMaxVolume: true)
                                        AppDelegate.dispatchNativeIntentToWebView(dispatchId: docId, showFullscreen: true)
                                    } else {
                                        IOSSoundPlayer.shared.vibrateEmergency()
                                    }
                                    self.postLocalBanner(
                                        id: "req66_\(key)_\(pTs)",
                                        title: "🚨 SOLICITUD 6-6 (\(uName))",
                                        body: "Se solicita personal para unidad \(uName) en \(direccion)",
                                        soundName: nil,
                                        playDefaultIfNil: false,
                                        userInfo: ["type": "DISPATCH_UPDATE", "payloadId": docId, "clave": clave]
                                    )
                                }
                            }
                        } else if prevPTs == 0 {
                            self.lastUnitPersonalReq[key] = pTs
                        }
                    }
                }
            }

            // CRÍTICO: Cuando un pre-despacho o despacho pasa a "cancelado" o "finalizado", desaparece de `whereField("estado", in: ...)`.
            // Debemos cancelar de inmediato su Timer de 60s y limpiar sus notificaciones para que jamás suene atrasado.
            let closedOrRemovedIds = self.activeOpenDispatchIds.subtracting(currentOpenIds)
            for closedId in closedOrRemovedIds {
                IOSSoundPlayer.shared.cancelRepeat(for: closedId)
                UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["disp_\(closedId)", "repeat_60s_\(closedId)", "disp_rep60_\(closedId)"])
            }
            self.activeOpenDispatchIds = currentOpenIds

            if didModifyAlerted {
                if alertedIds.count > 200 {
                    alertedIds = Array(alertedIds.suffix(150))
                }
                defaults.set(alertedIds, forKey: "ALERTED_DISPATCH_IDS")
            }

            if currentOpenIds.isEmpty {
                IOSSoundPlayer.shared.cancelAllRepeats()
                if IOSSoundPlayer.shared.isPlayingAlarm && !IOSSoundPlayer.shared.isPlayingEvacuationLoop {
                    IOSSoundPlayer.shared.stop()
                }
                let curSvc = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "0").trimmingCharacters(in: .whitespacesAndNewlines)
                if !curSvc.isEmpty && curSvc != "0" {
                    defaults.set("0", forKey: "USER_EN_SERVICIO")
                }
                IOSLocationService.shared.stopTracking()
                IOSLocationService.shared.clearFinishedServiceNodesInRtdb()
            }

            self.isFirstDispatchSnapshot = false
            self.latestDespachosPayload = rawDocsArray
            self.pushSnapshotToWebView(collection: "despachos", payload: rawDocsArray)
        }

        // 3. Listener nativo individual de personal/{myId} (sincronización de estado y aviso si la Central cambia el estado del usuario, 1 solo documento igual que en Android)
        let currentDefaults = UserDefaults.standard
        let currentMyId = (currentDefaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !currentMyId.isEmpty {
            personalListener = db.collection("personal").document(currentMyId).addSnapshotListener(includeMetadataChanges: true) { [weak self] doc, error in
                guard let self = self else { return }
                if error != nil {
                    self.personalListener?.remove()
                    self.personalListener = nil
                    return
                }
                guard let doc = doc, doc.exists, let rawData = doc.data() else { return }
                let isFromCache = doc.metadata.isFromCache
                let defaults = UserDefaults.standard
                let cleanData = self.sanitizeDoc(rawData)
                let rawCargo = AppDelegate.stringFromAny(cleanData["cargo"])
                if !rawCargo.isEmpty {
                    defaults.set(rawCargo, forKey: "USER_CARGO")
                }
                let rawRango = AppDelegate.stringFromAny(cleanData["rango"])
                if !rawRango.isEmpty {
                    defaults.set(rawRango, forKey: "USER_RANGO")
                }
                let silencioAbs = (cleanData["silencioAbsoluto"] as? Bool) ?? false
                defaults.set(silencioAbs, forKey: "SILENCIO_ABSOLUTO")
                if silencioAbs {
                    IOSSoundPlayer.shared.stop()
                    IOSSoundPlayer.shared.cancelAllRepeats()
                }
                let rawEst = ((cleanData["estado"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let newEst = (!rawEst.isEmpty ? rawEst : (((cleanData["disponible"] as? Bool) == true) ? "0-9" : "0-8")).uppercased()
                let oldEst = (defaults.string(forKey: "USER_ESTADO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                let newSvc = AppDelegate.stringFromAny(cleanData["enServicio"])
                defaults.set(newSvc, forKey: "USER_EN_SERVICIO")
                if newEst != "0-9" {
                    IOSSoundPlayer.shared.cancelAllRepeats()
                }
                let isAirplaneNow = defaults.bool(forKey: "MODO_AVION") || silencioAbs
                if isAirplaneNow || newSvc.isEmpty || newSvc == "0" || newSvc.hasPrefix("-") {
                    IOSLocationService.shared.stopTracking()
                } else {
                    IOSLocationService.shared.startTracking(
                        serviceId: newSvc,
                        userId: doc.documentID,
                        nombre: defaults.string(forKey: "USER_NOMBRE") ?? "Bombero",
                        rango: defaults.string(forKey: "USER_RANGO") ?? "Voluntario",
                        compania: defaults.string(forKey: "USER_COMPANIA") ?? "1"
                    )
                }
                let changedByCentral = (cleanData["_changedByCentral"] as? Bool) ?? false

                if !newEst.isEmpty && newEst != oldEst {
                    defaults.set(newEst, forKey: "USER_ESTADO")
                    AppDelegate.scheduleDailyReminders()
                    IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                    IOSLocationService.shared.updateStandbyKeepAlive()

                    if !isFromCache && !self.isFirstPersonalSnapshot && changedByCentral {
                        let lastSelfStatus = (defaults.string(forKey: "LAST_SELF_STATUS_CHANGE") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                        let lastSelfTime = defaults.double(forKey: "LAST_SELF_STATUS_TIME")
                        let nowMs = Date().timeIntervalSince1970 * 1000.0
                        let isSelfChange = (newEst == lastSelfStatus) && ((nowMs - lastSelfTime) < 20_000.0)

                        let lastNotifStatus = (defaults.string(forKey: "LAST_NOTIFIED_STATUS_CHANGE") ?? "").uppercased()
                        let lastNotifTime = defaults.double(forKey: "LAST_NOTIFIED_STATUS_TIME")
                        let alreadyNotified = (newEst == lastNotifStatus) && ((nowMs - lastNotifTime) < 10_000.0)

                        if !isSelfChange && !alreadyNotified && !defaults.bool(forKey: "MODO_AVION") {
                            defaults.set(newEst, forKey: "LAST_NOTIFIED_STATUS_CHANGE")
                            defaults.set(nowMs, forKey: "LAST_NOTIFIED_STATUS_TIME")
                            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
                            self.postLocalBanner(
                                id: "status_\(Int(nowMs))",
                                title: "ESTADO ACTUALIZADO",
                                body: "Tu estado ha sido cambiado a \(newEst) por la Central",
                                soundName: nil,
                                userInfo: ["type": "STATUS_CHANGE", "newStatus": newEst]
                            )
                        }
                    }
                }
                var selfPayload = cleanData
                selfPayload["idRegistro"] = doc.documentID
                self.latestPersonalSelfPayload = selfPayload
                self.pushSnapshotToWebView(collection: "personalSelf", payload: selfPayload)

                if let rawSession = defaults.string(forKey: "WEBSTORAGE_@sentinel_one_v3_user_session"),
                   let sessData = rawSession.data(using: .utf8),
                   var sessDict = (try? JSONSerialization.jsonObject(with: sessData)) as? [String: Any] {
                    if !newEst.isEmpty {
                        sessDict["estado"] = newEst
                    }
                    sessDict["enServicio"] = newSvc.isEmpty ? "0" : newSvc
                    if let updatedData = try? JSONSerialization.data(withJSONObject: sessDict),
                       let updatedStr = String(data: updatedData, encoding: .utf8) {
                        defaults.set(updatedStr, forKey: "WEBSTORAGE_@sentinel_one_v3_user_session")
                    }
                }

                if !isFromCache {
                    self.isFirstPersonalSnapshot = false
                }

                // Auto-sanación en tiempo real: si Firestore perdió apnsToken, restaurarlo sin pisar sesiones Android en cuentas multiDispositivo/Admin
                let localApns = (AppDelegate.cachedApnsDeviceToken?.map { String(format: "%02x", $0) }.joined()
                    ?? defaults.string(forKey: "APNS_DEVICE_TOKEN_HEX")
                    ?? SentinelKeychain.get("apns_token_hex")
                    ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                let remoteApns = AppDelegate.stringFromAny(cleanData["apnsToken"]).lowercased()
                let remotePlat = AppDelegate.stringFromAny(cleanData["platform"]).lowercased()
                let isMultiOrAdmin = (cleanData["multiDispositivo"] as? Bool) == true
                    || (cleanData["modoAdmin"] as? Bool) == true
                    || AppDelegate.stringFromAny(cleanData["idRadial"]) == "1"
                    || defaults.bool(forKey: "USER_MODO_ADMIN")
                let needsHeal = isMultiOrAdmin
                    ? (remoteApns != localApns)
                    : (remoteApns != localApns || remotePlat != "ios")
                if !isFromCache && localApns.count == 64 && needsHeal {
                    defaults.removeObject(forKey: "LAST_SYNCED_APNS_COMBO")
                    defaults.removeObject(forKey: "LAST_SYNCED_FCM_COMBO")
                    AppDelegate.syncFcmTopicsAndToken(userId: currentMyId)
                }
            }
        }

        // 4. Listener nativo de vehiculos (sincronización hacia WebView)
        vehiculosListener = db.collection("vehiculos").addSnapshotListener { [weak self] snap, error in
            guard let self = self else { return }
            if error != nil {
                self.vehiculosListener?.remove()
                self.vehiculosListener = nil
                return
            }
            self.lastNativeSnapshotAt = Date().timeIntervalSince1970
            guard let documents = snap?.documents else { return }
            var docsArr: [[String: Any]] = []
            for doc in documents {
                docsArr.append([
                    "id": doc.documentID,
                    "data": self.sanitizeDoc(doc.data()),
                    "hasPendingWrites": doc.metadata.hasPendingWrites
                ])
            }
            self.latestVehiculosPayload = docsArr
            self.pushSnapshotToWebView(collection: "vehiculos", payload: docsArr)
        }

        // 5. Listener nativo de alertas (sincronización hacia WebView)
        alertasListener = db.collection("alertas").addSnapshotListener { [weak self] snap, error in
            guard let self = self else { return }
            if error != nil {
                self.alertasListener?.remove()
                self.alertasListener = nil
                return
            }
            self.lastNativeSnapshotAt = Date().timeIntervalSince1970
            guard let documents = snap?.documents else { return }
            var docsArr: [[String: Any]] = []
            for doc in documents {
                docsArr.append([
                    "id": doc.documentID,
                    "data": self.sanitizeDoc(doc.data()),
                    "hasPendingWrites": doc.metadata.hasPendingWrites
                ])
            }
            self.latestAlertasPayload = docsArr
            self.pushSnapshotToWebView(collection: "alertas", payload: docsArr)
        }

        // 6. Listener nativo de sisbom-central/sci_incidentes (para Comandante idRadial == "1" en segundo plano)
        startCentralSciListenerIfNeeded()
    }

    func startCentralSciListenerIfNeeded() {
        let defaults = UserDefaults.standard
        let idRadial = (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let modoAdmin = defaults.bool(forKey: "USER_MODO_ADMIN")
        let licenseKey = (defaults.string(forKey: "LICENSE_KEY") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard (idRadial == "1" || modoAdmin), !licenseKey.isEmpty else {
            sciIncidentesListener?.remove()
            sciIncidentesListener = nil
            for (_, subL) in sciSubcolListeners { subL.remove() }
            sciSubcolListeners.removeAll()
            return
        }
        if sciIncidentesListener != nil { return }
        guard let centralDb = AppDelegate.centralFirestore() else { return }

        sciIncidentesListener = centralDb.collection("sci_incidentes").addSnapshotListener { [weak self] snap, error in
            guard let self = self, error == nil, let docs = snap?.documents else { return }
            let myLic = (UserDefaults.standard.string(forKey: "LICENSE_KEY") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            guard !myLic.isEmpty else { return }

            var activeIds = Set<String>()
            for incDoc in docs {
                let rawInc = incDoc.data()
                let estInc = AppDelegate.stringFromAny(rawInc["estado"]).uppercased()
                let activoFlag = rawInc["activo"] as? Bool
                let cerrado = activoFlag == false || (rawInc["cerrado"] as? Bool) == true || ["FINALIZADO", "FINALIZADA", "CERRADO", "CERRADA", "CANCELADO", "CANCELADA"].contains(estInc)
                if cerrado { continue }
                let origenLic = AppDelegate.stringFromAny(rawInc["licenciaSolicitante"] ?? rawInc["licenciaOrigen"] ?? rawInc["cuerpoSolicitanteLicencia"]).uppercased()
                if origenLic == myLic { continue }

                let incId = incDoc.documentID
                activeIds.insert(incId)
                if self.sciSubcolListeners[incId] == nil {
                    let subL = centralDb.collection("sci_incidentes").document(incId).collection("solicitudes").addSnapshotListener(includeMetadataChanges: true) { [weak self] solSnap, solErr in
                        guard let self = self, solErr == nil, let solSnap = solSnap else { return }
                        if solSnap.metadata.isFromCache { return }
                        let solDocs = solSnap.documents
                        let curLic = (UserDefaults.standard.string(forKey: "LICENSE_KEY") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                        let isAirplane = UserDefaults.standard.bool(forKey: "MODO_AVION")
                        guard !curLic.isEmpty, !isAirplane else { return }

                        var storedIds = Set(UserDefaults.standard.stringArray(forKey: "ALERTED_SCI_REQ_IDS") ?? [])
                        var didAdd = false
                        for solDoc in solDocs {
                            let sData = solDoc.data()
                            let destLic = AppDelegate.stringFromAny(sData["licenciaApoyo"] ?? sData["licenciaDestino"] ?? sData["cuerpoReceptorLicencia"] ?? sData["idCuerpo"]).uppercased()
                            if destLic != curLic { continue }
                            let estSol = AppDelegate.stringFromAny(sData["estado"]).uppercased()
                            if ["RECHAZADA", "RECHAZADO", "CANCELADA", "CANCELADO", "CERRADO", "CERRADA"].contains(estSol) { continue }
                            if estSol == "PENDIENTE" || estSol == "ALERTA" || estSol == "SOLICITADA" || estSol.isEmpty {
                                let alertKey = "sci_req_\(solDoc.documentID)"
                                if !self.alertedSciIds.contains(alertKey) && !storedIds.contains(alertKey) {
                                    self.alertedSciIds.insert(alertKey)
                                    storedIds.insert(alertKey)
                                    didAdd = true
                                    if IOSDispatchTimeValidator.isTooOld(data: sData, maxAgeMs: 300_000) {
                                        continue
                                    }
                                    let cSol = AppDelegate.stringFromAny(sData["cuerpoSolicitante"] ?? sData["cuerpoSolicitanteNombre"] ?? rawInc["cuerpoSolicitante"] ?? rawInc["cuerpoSolicitanteNombre"], fallback: "Cuerpo Vecino")
                                    let uSol = AppDelegate.stringFromAny(sData["idCarroSolicitado"] ?? sData["unidad"])
                                    let claveInc = AppDelegate.stringFromAny(sData["claveEmergencia"] ?? rawInc["claveEmergencia"] ?? rawInc["clave"], fallback: "SCI")
                                    let dirInc = AppDelegate.stringFromAny(sData["direccionEmergencia"] ?? rawInc["direccionEmergencia"] ?? rawInc["direccion"] ?? rawInc["lugar"])
                                    let tipoSol = AppDelegate.stringFromAny(sData["tipoSolicitud"]).uppercased()
                                    let isGeneral = tipoSol == "ALERTA_PREVENTIVA" || uSol.isEmpty || uSol.uppercased() == "ALERTA GENERAL" || uSol.uppercased() == "CUALQUIERA"
                                    let title = !isGeneral ? "🚨 SOLICITUD SCI [\(uSol)] [\(solDoc.documentID)]" : "🚨 ALERTA PREVENTIVA SCI [\(solDoc.documentID)]"
                                    let body = !isGeneral ? "\(cSol) solicita despacho de \(uSol) (\(claveInc) \(dirInc))" : "\(cSol) solicita apoyo inter-cuerpos (\(claveInc) \(dirInc))"
                                    IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
                                    if !AppDelegate.isAppInForeground {
                                        self.postLocalBanner(
                                            id: alertKey,
                                            title: title,
                                            body: body,
                                            soundName: "alertas.mp3",
                                            playDefaultIfNil: false,
                                            userInfo: ["type": "SCI_ALERT", "payloadId": solDoc.documentID]
                                        )
                                    }
                                }
                            }
                        }
                        if didAdd {
                            UserDefaults.standard.set(Array(storedIds.suffix(150)), forKey: "ALERTED_SCI_REQ_IDS")
                        }
                    }
                    self.sciSubcolListeners[incId] = subL
                }
            }
            for oldKey in Array(self.sciSubcolListeners.keys) where !activeIds.contains(oldKey) {
                self.sciSubcolListeners[oldKey]?.remove()
                self.sciSubcolListeners.removeValue(forKey: oldKey)
            }
        }
    }

    func postLocalBanner(id: String, title: String, body: String, soundName: String?, playDefaultIfNil: Bool = true, userInfo: [String: Any]) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.userInfo = userInfo
        content.categoryIdentifier = "EMERGENCY_DISPATCH"
        let hasAudibleEmergencySound = (soundName != nil && !(soundName ?? "").isEmpty) || playDefaultIfNil
        if #available(iOS 15.0, *) {
            content.interruptionLevel = hasAudibleEmergencySound ? .critical : .timeSensitive
            content.relevanceScore = 1.0
        }
        if let sName = soundName, !sName.isEmpty {
            content.sound = UNNotificationSound.criticalSoundNamed(
                UNNotificationSoundName(rawValue: sName),
                withAudioVolume: 1.0
            )
        } else if playDefaultIfNil {
            content.sound = UNNotificationSound.defaultCriticalSound(withAudioVolume: 1.0)
        } else {
            content.sound = nil
        }
        let req = UNNotificationRequest(identifier: id, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    func pushSnapshotToWebView(collection: String, payload: Any) {
        let envelope: [String: Any] = [
            "collection": collection,
            "payload": payload,
            "timestamp": Int64(Date().timeIntervalSince1970 * 1000)
        ]
        guard JSONSerialization.isValidJSONObject(envelope),
              let data = try? JSONSerialization.data(withJSONObject: envelope),
              let jsonStr = String(data: data, encoding: .utf8) else { return }

        DispatchQueue.main.async {
            guard let wv = AppDelegate.sharedWebView else { return }
            let js = """
            (function() {
                try {
                    var msg = \(jsonStr);
                    window.__SENTINEL_NATIVE_SNAPSHOTS__ = window.__SENTINEL_NATIVE_SNAPSHOTS__ || {};
                    window.__SENTINEL_NATIVE_SNAPSHOTS__[msg.collection] = msg.payload;
                    window.dispatchEvent(new CustomEvent('sentinelNativeFirestoreSync', { detail: msg }));
                } catch (e) {}
            })();
            """
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

// ============================================================================
// 3. APP DELEGATE: FIREBASE DINÁMICO, RECORDATORIOS DIARIOS Y NOTIFICACIONES PUSH
// ============================================================================
class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate, MessagingDelegate {
    static weak var shared: AppDelegate?
    static var sharedWebView: WKWebView?
    static var currentTenantProjectId: String?
    static var cachedApnsDeviceToken: Data?
    static var isAppInForeground: Bool = true
    static var lastBackgroundTimestamp: TimeInterval = 0
    private var bgTaskId: UIBackgroundTaskIdentifier = .invalid

    private static let knownIosAppIdsByProject: [String: String] = [
        "sisbom-central": "1:432594591351:ios:a2be8d98704f46d5beb072",
        "pruebas-sisbom": "1:306101642399:ios:a7ba95a2a0a0130c91aeaa",
        "sisbom-de5f8": "1:39449538456:ios:784ffe39d1b3b8857485ed",
        "sentinel-chepica": "1:283428732908:ios:9aa7a59ccc5e091db60ac9",
        "sentinel-placilla-oh": "1:31539944174:ios:26b38a3ceb0f87be0531ff",
        "sentinel-san-fernando": "1:776472119634:ios:ba11d488c2b17a7e3f928b"
    ]

    static func resolveValidIosAppId(projectId: String, configDict: [String: Any]) -> String {
        if let explicitIos = configDict["iosAppId"] as? String, explicitIos.contains(":ios:") {
            return explicitIos
        }
        if let mapped = knownIosAppIdsByProject[projectId] {
            return mapped
        }
        if let rawAppId = configDict["appId"] as? String, rawAppId.contains(":ios:") {
            return rawAppId
        }
        let senderId = (configDict["messagingSenderId"] as? String) ?? "432594591351"
        return "1:\(senderId):ios:a2be8d98704f46d5beb072"
    }

    static func unlinkPreviousProjectSessionIfNeeded(newProjectId: String) {
        let prevPid = SentinelKeychain.get("last_project_id") ?? ""
        let prevApiKey = SentinelKeychain.get("last_api_key") ?? ""
        let prevUid = SentinelKeychain.get("last_user_id") ?? ""
        guard !prevPid.isEmpty, !prevApiKey.isEmpty, !prevUid.isEmpty, prevPid != newProjectId else {
            return
        }
        // Al desinstalar/reinstalar e ingresar a OTRA licencia distinta, desvincular automáticamente el usuario del proyecto anterior vía REST
        let authUrlStr = "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=\(prevApiKey)"
        guard let authUrl = URL(string: authUrlStr) else { return }
        var authReq = URLRequest(url: authUrl)
        authReq.httpMethod = "POST"
        authReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let authBody: [String: Any] = [
            "email": "v304.app@sisbom.com",
            "password": "SentinelOne_V304_Auth!2026",
            "returnSecureToken": true
        ]
        authReq.httpBody = try? JSONSerialization.data(withJSONObject: authBody)
        URLSession.shared.dataTask(with: authReq) { data, _, error in
            guard let data = data, error == nil,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let idToken = json["idToken"] as? String, !idToken.isEmpty else {
                return
            }
            let encodedUid = prevUid.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? prevUid
            let patchUrlStr = "https://firestore.googleapis.com/v1/projects/\(prevPid)/databases/(default)/documents/personal/\(encodedUid)?updateMask.fieldPaths=deviceId&updateMask.fieldPaths=apnsToken&updateMask.fieldPaths=_metaTimestamp"
            guard let patchUrl = URL(string: patchUrlStr) else { return }
            var patchReq = URLRequest(url: patchUrl)
            patchReq.httpMethod = "PATCH"
            patchReq.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            patchReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            let patchPayload: [String: Any] = [
                "fields": [
                    "deviceId": ["stringValue": ""],
                    "apnsToken": ["stringValue": ""],
                    "_metaTimestamp": ["integerValue": "\(nowMs)"]
                ]
            ]
            patchReq.httpBody = try? JSONSerialization.data(withJSONObject: patchPayload)
            URLSession.shared.dataTask(with: patchReq) { _, _, _ in
                SentinelKeychain.remove("last_user_id")
            }.resume()
        }.resume()
    }

    static func configureDynamicFirebase(configDict: [String: Any]) {
        guard let apiKey = configDict["apiKey"] as? String, !apiKey.isEmpty,
              let projectId = configDict["projectId"] as? String, !projectId.isEmpty else {
            return
        }
        unlinkPreviousProjectSessionIfNeeded(newProjectId: projectId)
        SentinelKeychain.set("last_project_id", value: projectId)
        SentinelKeychain.set("last_api_key", value: apiKey)
        let iosAppId = resolveValidIosAppId(projectId: projectId, configDict: configDict)
        let senderId = (configDict["messagingSenderId"] as? String) ?? "306101642399"
        let storageBucket = (configDict["storageBucket"] as? String) ?? "\(projectId).firebasestorage.app"
        let dbUrl = (configDict["databaseURL"] as? String) ?? "https://\(projectId)-default-rtdb.firebaseio.com"
        let bundleId = Bundle.main.bundleIdentifier ?? "com.misisbom.sisbom.NFR3L3CC3L"

        var enrichedConfig = configDict
        enrichedConfig["iosAppId"] = iosAppId

        UserDefaults.standard.set(projectId, forKey: "saas_project_id")
        UserDefaults.standard.set(dbUrl, forKey: "saas_database_url")
        if let jsonData = try? JSONSerialization.data(withJSONObject: enrichedConfig),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            UserDefaults.standard.set(jsonStr, forKey: "saas_firebase_config")
        }

        let options = FirebaseOptions(googleAppID: iosAppId, gcmSenderID: senderId)
        options.apiKey = apiKey
        options.projectID = projectId
        options.storageBucket = storageBucket
        options.databaseURL = dbUrl
        options.bundleID = bundleId

        let finalizeTenantSetup: () -> Void = {
            currentTenantProjectId = projectId
            if let delegate = shared {
                Messaging.messaging().delegate = delegate
            }
            if let apnsTok = cachedApnsDeviceToken {
                Messaging.messaging().apnsToken = apnsTok
            }
            restoreUserDefaultsFromCachedWebSessionIfNeeded()
            let targetApp = activeFirebaseApp()
            authenticateNativeApp(targetApp) {
                IOSRealtimeService.shared.ensureListenersRunning()
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
                let userId = UserDefaults.standard.string(forKey: "USER_ID") ?? ""
                if !userId.isEmpty {
                    syncFcmTopicsAndToken(userId: userId)
                }
            }
        }

        if FirebaseApp.app() == nil {
            FirebaseApp.configure(options: options)
            finalizeTenantSetup()
        } else if FirebaseApp.app()?.options.projectID != projectId {
            IOSRealtimeService.shared.stopAll()
            let appName = "tenant_\(projectId)"
            if FirebaseApp.app(name: appName) == nil {
                FirebaseApp.configure(name: appName, options: options)
            }
            finalizeTenantSetup()
        } else {
            finalizeTenantSetup()
        }
    }

    static func activeFirebaseApp() -> FirebaseApp? {
        if let pid = currentTenantProjectId, let namedApp = FirebaseApp.app(name: "tenant_\(pid)") {
            return namedApp
        }
        return FirebaseApp.app()
    }

    static func stringFromAny(_ val: Any?, fallback: String = "") -> String {
        guard let v = val, !(v is NSNull) else { return fallback }
        if let s = v as? String {
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return (trimmed == "<null>" || trimmed == "null") ? fallback : trimmed
        }
        return "\(v)".trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func restoreUserDefaultsFromCachedWebSessionIfNeeded() {
        let defaults = UserDefaults.standard
        guard let rawSession = defaults.string(forKey: "WEBSTORAGE_@sentinel_one_v3_user_session"),
              let data = rawSession.data(using: .utf8),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }
        let userId = stringFromAny(dict["idRegistro"] ?? dict["id"])
        if !userId.isEmpty {
            defaults.set(userId, forKey: "USER_ID")
        }
        let nombre = stringFromAny(dict["nombre"], fallback: "Bombero")
        if !nombre.isEmpty {
            defaults.set(nombre, forKey: "USER_NOMBRE")
        }
        let rango = stringFromAny(dict["rango"], fallback: "Voluntario")
        if !rango.isEmpty {
            defaults.set(rango, forKey: "USER_RANGO")
        }
        let compania = stringFromAny(dict["compania"], fallback: "1")
        if !compania.isEmpty {
            defaults.set(compania, forKey: "USER_COMPANIA")
        }
        let estado = stringFromAny(dict["estado"])
        if !estado.isEmpty {
            defaults.set(estado.uppercased(), forKey: "USER_ESTADO")
        }
        if let cond = dict["conductor"] as? Bool {
            defaults.set(cond, forKey: "USER_CONDUCTOR")
        } else if let condNum = dict["conductor"] as? NSNumber {
            defaults.set(condNum.boolValue, forKey: "USER_CONDUCTOR")
        }
    }

    static func authenticateNativeApp(_ app: FirebaseApp?, forceRefresh: Bool = false, completion: (() -> Void)? = nil) {
        guard let targetApp = app else {
            completion?()
            return
        }
        let auth = Auth.auth(app: targetApp)
        // IMPORTANTE: firestore.rules bloquea usuarios anónimos (sign_in_provider != 'anonymous').
        // Si hay una sesión anónima cacheada de versiones anteriores, debemos reemplazarla por login autenticado.
        if let currentUser = auth.currentUser, !currentUser.isAnonymous {
            if forceRefresh {
                currentUser.getIDTokenForcingRefresh(true) { token, error in
                    if error == nil && token != nil {
                        completion?()
                    } else {
                        signInNativeWithStoredCredentials(auth: auth, completion: completion)
                    }
                }
                return
            }
            completion?()
            return
        }
        signInNativeWithStoredCredentials(auth: auth, completion: completion)
    }

    private static func signInNativeWithStoredCredentials(auth: Auth, completion: (() -> Void)?) {
        if let rawSession = UserDefaults.standard.string(forKey: "WEBSTORAGE_@sentinel_one_v3_user_session"),
           let data = rawSession.data(using: .utf8),
           let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let idReg = stringFromAny(dict["idRegistro"] ?? dict["id"])
            let pass = stringFromAny(dict["contrasena"] ?? dict["password"])
            if !idReg.isEmpty && !pass.isEmpty {
                let email = idReg.contains("@") ? idReg : "\(idReg)@sisbom.com"
                let securePass = pass.hasSuffix("_secure_sisbom") ? pass : "\(pass)_secure_sisbom"
                auth.signIn(withEmail: email, password: securePass) { result, error in
                    if error != nil || result == nil {
                        auth.signIn(withEmail: "v304.app@sisbom.com", password: "SentinelOne_V304_Auth!2026") { _, _ in
                            completion?()
                        }
                    } else {
                        completion?()
                    }
                }
                return
            }
        }
        auth.signIn(withEmail: "v304.app@sisbom.com", password: "SentinelOne_V304_Auth!2026") { _, _ in
            completion?()
        }
    }

    static var cachedServerClockOffsetMs: Int64 = 0
    static var hasCalibratedServerClock: Bool = false

    static func resolveAccurateEpochMs(explicitTs: Int64? = nil, completion: @escaping (Int64) -> Void) {
        if let exp = explicitTs, exp > 1_700_000_000_000 {
            let diff = exp - Int64(Date().timeIntervalSince1970 * 1000)
            cachedServerClockOffsetMs = abs(diff) > 4000 ? diff : 0
            hasCalibratedServerClock = true
            completion(exp)
            return
        }
        if hasCalibratedServerClock {
            completion(Int64(Date().timeIntervalSince1970 * 1000) + cachedServerClockOffsetMs)
            return
        }
        guard let url = URL(string: "https://www.googleapis.com/generate_204") else {
            completion(Int64(Date().timeIntervalSince1970 * 1000))
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "HEAD"
        req.timeoutInterval = 1.4
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            if let httpResp = resp as? HTTPURLResponse,
               let dateStr = httpResp.value(forHTTPHeaderField: "Date") {
                let fmt = DateFormatter()
                fmt.locale = Locale(identifier: "en_US_POSIX")
                fmt.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
                if let srvDate = fmt.date(from: dateStr) {
                    let srvMs = Int64(srvDate.timeIntervalSince1970 * 1000)
                    let diff = srvMs - Int64(Date().timeIntervalSince1970 * 1000)
                    cachedServerClockOffsetMs = abs(diff) > 4000 ? diff : 0
                    hasCalibratedServerClock = true
                }
            }
            let finalMs = Int64(Date().timeIntervalSince1970 * 1000) + (hasCalibratedServerClock ? cachedServerClockOffsetMs : 0)
            completion(finalMs)
        }.resume()
    }

    static func triggerNativeDoorOpen(
        requestId: String? = nil,
        customUserName: String? = nil,
        customUserReg: String? = nil,
        customCompania: Int? = nil,
        explicitAccurateTs: Int64? = nil
    ) {
        let targetApp = activeFirebaseApp()
        let writeDoorCommands: (Int64) -> Void = { nowMs in
            let defaults = UserDefaults.standard
            let resolvedUser = stringFromAny(customUserName).isEmpty
                ? stringFromAny(defaults.string(forKey: "USER_NOMBRE"), fallback: "SENTINEL ONE")
                : stringFromAny(customUserName)
            let resolvedReg = stringFromAny(customUserReg).isEmpty
                ? stringFromAny(defaults.string(forKey: "USER_ID_REGISTRO"), fallback: stringFromAny(defaults.string(forKey: "USER_ID")))
                : stringFromAny(customUserReg)
            let resolvedComp = customCompania ?? Int(stringFromAny(defaults.string(forKey: "USER_COMPANIA"), fallback: "1")) ?? 1
            let logId = "SOL-\(nowMs)"
            let db = activeFirestore()

            db.collection("accesos").document("central").setData([
                "puerta": true,
                "idSolicitudPuerta": logId,
                "timestampPuerta": nowMs,
                "solicitantePuerta": resolvedUser,
                "idRegistroPuerta": resolvedReg,
                "companiaPuerta": resolvedComp,
                "_metaTimestamp": nowMs
            ], merge: true)

            db.collection("configuracion").document("porton").setData([
                "comando": "ABRIR",
                "idSolicitud": logId,
                "idRegistro": resolvedReg,
                "compania": resolvedComp,
                "timestamp": nowMs,
                "autorizadoPor": resolvedUser,
                "_metaTimestamp": nowMs
            ], merge: true)

            let cleanReqId = stringFromAny(requestId)
            if !cleanReqId.isEmpty {
                db.collection("solicitudes_puerta").document(cleanReqId).setData([
                    "estado": "APROBADA",
                    "autorizadoPorId": resolvedReg,
                    "autorizadoPorNombre": resolvedUser,
                    "autorizadoPor": resolvedUser,
                    "timestampRespuesta": nowMs,
                    "_metaTimestamp": nowMs
                ], merge: true)
            } else {
                db.collection("solicitudes_puerta").document(logId).setData([
                    "idSolicitud": logId,
                    "idRegistro": resolvedReg,
                    "nombreBombero": resolvedUser.uppercased(),
                    "compania": resolvedComp,
                    "estado": "abierta",
                    "timestamp": nowMs,
                    "_metaTimestamp": nowMs
                ], merge: true)
            }

            if let app = targetApp {
                let rawDbUrl = (app.options.databaseURL ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let fallbackPid = (app.options.projectID ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let effectiveDbUrl = !rawDbUrl.isEmpty
                    ? rawDbUrl
                    : (!fallbackPid.isEmpty ? "https://\(fallbackPid)-default-rtdb.firebaseio.com" : "")
                if !effectiveDbUrl.isEmpty {
                    let rtdbRef = Database.database(app: app, url: effectiveDbUrl).reference().child("telemetria/porton")
                    rtdbRef.setValue([
                        "trigger": true,
                        "comando": "ABRIR",
                        "idSolicitud": logId,
                        "idRegistro": resolvedReg,
                        "solicitante": resolvedUser,
                        "compania": resolvedComp,
                        "timestamp": nowMs
                    ])
                }
            }
        }

        resolveAccurateEpochMs(explicitTs: explicitAccurateTs) { calibratedMs in
            if let app = targetApp {
                authenticateNativeApp(app) {
                    writeDoorCommands(calibratedMs)
                }
            } else if let tenantDict = resolveStoredTenantConfig() {
                configureDynamicFirebase(configDict: tenantDict)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    if let retryApp = activeFirebaseApp() {
                        authenticateNativeApp(retryApp) {
                            writeDoorCommands(calibratedMs)
                        }
                    }
                }
            }
        }
    }

    static func triggerNativeDoorBellRequest(solId: String, idRegistro: String, nombreBombero: String, compania: Int) {
        let targetApp = activeFirebaseApp()
        let writeBellRequest = {
            let cleanId = stringFromAny(solId).isEmpty ? "\(Int64(Date().timeIntervalSince1970 * 1000))" : stringFromAny(solId)
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            activeFirestore().collection("solicitudes_puerta").document(cleanId).setData([
                "idSolicitud": cleanId,
                "idRegistro": stringFromAny(idRegistro),
                "nombreBombero": stringFromAny(nombreBombero, fallback: "BOMBERO"),
                "compania": compania > 0 ? compania : 1,
                "estado": "pendiente",
                "timestamp": nowMs,
                "_metaTimestamp": nowMs
            ], merge: true)
        }
        if let app = targetApp {
            authenticateNativeApp(app) {
                writeBellRequest()
            }
        }
    }

    static func activeFirestore() -> Firestore {
        if let pid = currentTenantProjectId, let namedApp = FirebaseApp.app(name: "tenant_\(pid)") {
            return Firestore.firestore(app: namedApp)
        }
        return Firestore.firestore()
    }

    static func verifyLiveDispatchBeforeSound(
        dispatchId: String,
        timeoutSec: Double = 2.2,
        completion: @escaping (_ isClosedOnServer: Bool, _ freshClave: String?) -> Void
    ) {
        let cleanId = dispatchId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanId.isEmpty, (currentTenantProjectId != nil || FirebaseApp.app() != nil) else {
            completion(false, nil)
            return
        }
        let lock = NSLock()
        var didFinish = false
        let finishOnce: (Bool, String?) -> Void = { closed, clave in
            lock.lock()
            let already = didFinish
            didFinish = true
            lock.unlock()
            if !already {
                DispatchQueue.main.async {
                    completion(closed, clave)
                }
            }
        }
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + timeoutSec) {
            finishOnce(false, nil)
        }
        activeFirestore().collection("despachos").document(cleanId).getDocument(source: .server) { snap, err in
            guard err == nil, let snap = snap else {
                finishOnce(false, nil)
                return
            }
            if !snap.exists {
                finishOnce(true, nil)
                return
            }
            let raw = snap.data() ?? [:]
            let isClosed = IOSDispatchTimeValidator.isDispatchClosed(raw)
            let liveClave = stringFromAny(raw["clave"])
            finishOnce(isClosed, liveClave.isEmpty ? nil : liveClave)
        }
    }

    static func centralFirestore() -> Firestore? {
        let appName = "sentinel_central_saas"
        if let existing = FirebaseApp.app(name: appName) {
            return Firestore.firestore(app: existing)
        }
        let options = FirebaseOptions(googleAppID: "1:432594591351:ios:a2be8d98704f46d5beb072", gcmSenderID: "432594591351")
        options.apiKey = "AIzaSyBjjSBwmUevGC0vT0GdxtQUw-yvawdrH44"
        options.projectID = "sisbom-central"
        options.storageBucket = "sisbom-central.firebasestorage.app"
        options.bundleID = Bundle.main.bundleIdentifier ?? "com.misisbom.sisbom.NFR3L3CC3L"
        FirebaseApp.configure(name: appName, options: options)
        if let created = FirebaseApp.app(name: appName) {
            return Firestore.firestore(app: created)
        }
        return nil
    }

    private static func resolveStoredTenantConfig() -> [String: Any]? {
        let defaults = UserDefaults.standard
        if let cachedStr = defaults.string(forKey: "saas_firebase_config"),
           let data = cachedStr.data(using: .utf8),
           let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let pid = dict["projectId"] as? String, !pid.isEmpty {
            return dict
        }
        if let webLic = defaults.string(forKey: "WEBSTORAGE_@sentinel_one_v3_license_cache"),
           let data = webLic.data(using: .utf8),
           let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let fbCfg = dict["firebaseConfig"] as? [String: Any],
               let pid = fbCfg["projectId"] as? String, !pid.isEmpty {
                return fbCfg
            }
            if let pid = dict["projectId"] as? String, !pid.isEmpty {
                return dict
            }
        }
        return nil
    }

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        Self.shared = self
        Self.isAppInForeground = (application.applicationState != .background)
        URLCache.shared = URLCache(
            memoryCapacity: 64 * 1024 * 1024,
            diskCapacity: 256 * 1024 * 1024,
            diskPath: "sentinel_one_url_cache"
        )
        UIApplication.shared.isIdleTimerDisabled = true
        Self.restoreUserDefaultsFromCachedWebSessionIfNeeded()
        UNUserNotificationCenter.current().delegate = self

        // CRÍTICO: Solo configurar FirebaseApp([DEFAULT]) cuando ya existe una licencia de cliente anexada.
        // Jamás llamar FirebaseApp.configure() con GoogleService-Info.plist por defecto antes de anexar licencia,
        // para que FirebaseApp.app() ([DEFAULT]) y Messaging.messaging() pertenezcan siempre al Sender ID del cliente.
        if let tenantDict = Self.resolveStoredTenantConfig() {
            Self.configureDynamicFirebase(configDict: tenantDict)
        }

        configureNotificationCategories()
        requestNotificationPermissions(application: application)
        Self.scheduleDailyReminders()
        IOSSoundPlayer.shared.pruneExpiredRepeatTimers()
        IOSSoundPlayer.shared.prepareVolumeViewInWindow()
        IOSSoundPlayer.shared.updateBackgroundKeepAlive()
        IOSLocationService.shared.updateStandbyKeepAlive()
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        Self.isAppInForeground = false
        if Self.lastBackgroundTimestamp == 0 {
            Self.lastBackgroundTimestamp = Date().timeIntervalSince1970
        }
        // Al pasar a Recientes / segundo plano, mantener vivo el canal de audio, GPS standby y tarea de fondo si está en 0-9
        IOSSoundPlayer.shared.prepareVolumeViewInWindow()
        IOSSoundPlayer.shared.updateBackgroundKeepAlive()
        IOSLocationService.shared.updateStandbyKeepAlive()
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        Self.isAppInForeground = false
        if Self.lastBackgroundTimestamp == 0 {
            Self.lastBackgroundTimestamp = Date().timeIntervalSince1970
        }
        IOSSoundPlayer.shared.pruneExpiredRepeatTimers()
        IOSSoundPlayer.shared.updateBackgroundKeepAlive()
        IOSLocationService.shared.updateStandbyKeepAlive()
        if bgTaskId != .invalid {
            application.endBackgroundTask(bgTaskId)
            bgTaskId = .invalid
        }
        bgTaskId = application.beginBackgroundTask(withName: "SentinelRealtimeKeepAlive") { [weak self] in
            guard let self = self else { return }
            IOSSoundPlayer.shared.pruneExpiredRepeatTimers()
            IOSSoundPlayer.shared.updateBackgroundKeepAlive()
            IOSLocationService.shared.updateStandbyKeepAlive()
            if self.bgTaskId != .invalid {
                application.endBackgroundTask(self.bgTaskId)
                self.bgTaskId = .invalid
            }
        }
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        Self.isAppInForeground = true
        let bgSeconds = Self.lastBackgroundTimestamp > 0 ? max(0, Date().timeIntervalSince1970 - Self.lastBackgroundTimestamp) : 0
        Self.lastBackgroundTimestamp = 0
        if bgTaskId != .invalid {
            application.endBackgroundTask(bgTaskId)
            bgTaskId = .invalid
        }
        IOSSoundPlayer.shared.pruneExpiredRepeatTimers()
        // Al abrir o volver a la app en primer plano: NUNCA debe sonar la alarma fuerte, se detiene el audio y solo vibra
        let wasPlaying = IOSSoundPlayer.shared.isPlayingAlarm
        IOSSoundPlayer.shared.stop()
        if wasPlaying {
            IOSSoundPlayer.shared.vibrateEmergency()
        }
        IOSSoundPlayer.shared.prepareVolumeViewInWindow()
        IOSLocationService.shared.syncPermissionsToWebView()
        SentinelWebBridge.syncSafeInsetsToWebView(Self.sharedWebView)
        IOSLocationService.shared.updateStandbyKeepAlive()
        application.registerForRemoteNotifications()
        if Self.currentTenantProjectId != nil {
            Self.activeFirestore().enableNetwork(completion: nil)
            let shouldRefresh = bgSeconds >= 15.0
            Self.authenticateNativeApp(Self.activeFirebaseApp(), forceRefresh: shouldRefresh) {
                if shouldRefresh {
                    IOSRealtimeService.shared.restartListenersPreservingState()
                } else {
                    IOSRealtimeService.shared.ensureListenersRunning()
                }
                let uid = UserDefaults.standard.string(forKey: "USER_ID") ?? ""
                if !uid.isEmpty {
                    Self.syncFcmTopicsAndToken(userId: uid)
                }
            }
        } else if let tenantDict = Self.resolveStoredTenantConfig() {
            Self.configureDynamicFirebase(configDict: tenantDict)
        }

        // Notificar al WKWebView para que reactive de inmediato los canales Long-Polling y refresque tokens
        DispatchQueue.main.async {
            guard let wv = Self.sharedWebView else { return }
            let js = """
            (function() {
                try {
                    window.dispatchEvent(new CustomEvent('sentinelAppResume', {
                        detail: { backgroundSeconds: \(Int(bgSeconds)), timestamp: Date.now() }
                    }));
                } catch (e) {}
            })();
            """
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    static func scheduleDailyReminders() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [
            "sentinel_reminder_0800",
            "sentinel_reminder_1830",
            "sentinel_reminder_2200"
        ])

        let defaults = UserDefaults.standard
        if defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "SILENCIO_ABSOLUTO") { return }
        let uid = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if uid.isEmpty { return }
        let userRango = (defaults.string(forKey: "USER_RANGO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if userRango == "BOMBERO HONORARIO" { return }

        let userEstado = (defaults.string(forKey: "USER_ESTADO") ?? "0-8").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let estadoEspecial = (defaults.string(forKey: "USER_ESTADO_ESPECIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !estadoEspecial.isEmpty || (userEstado != "0-8" && userEstado != "0-9") { return }

        let isCurrently08 = (userEstado == "0-8")

        // 1. 08:00 y 18:30 -> Recordatorio cambio de estado con sonido normal + botón directo 0-9 / 0-8
        let normalTimes = [
            ("sentinel_reminder_0800", 8, 0),
            ("sentinel_reminder_1830", 18, 30)
        ]
        for (id, hour, minute) in normalTimes {
            let content = UNMutableNotificationContent()
            content.title = "Actualizar Estado 🚨"
            content.body = isCurrently08
                ? "Te encuentras en 0-8 (No Disponible). ¿Deseas cambiar a 0-9?"
                : "Te encuentras en 0-9 (Disponible). Recuerda pasar a 0-8 si no estás disponible."
            content.sound = .default
            content.categoryIdentifier = isCurrently08 ? "STATUS_REMINDER_TO_09" : "STATUS_REMINDER_TO_08"

            var comps = DateComponents()
            comps.hour = hour
            comps.minute = minute
            let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
            let req = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
            center.add(req, withCompletionHandler: nil)
        }

        // 2. 22:00 -> Si está en 0-8, recordatorio nocturno silencioso (sin sonido) con botón directo CAMBIAR A 0-9
        if isCurrently08 {
            let nightContent = UNMutableNotificationContent()
            nightContent.title = "Recordatorio de Disponibilidad"
            nightContent.body = "¿Pasarás la noche en la comuna? Puedes ponerte disponible para emergencias."
            nightContent.sound = nil
            nightContent.categoryIdentifier = "STATUS_REMINDER_TO_09"

            var nightComps = DateComponents()
            nightComps.hour = 22
            nightComps.minute = 0
            let nightTrigger = UNCalendarNotificationTrigger(dateMatching: nightComps, repeats: true)
            let nightReq = UNNotificationRequest(identifier: "sentinel_reminder_2200", content: nightContent, trigger: nightTrigger)
            center.add(nightReq, withCompletionHandler: nil)
        }

        // 3. 10:00 AM (Anual) -> Saludo institucional de Feliz Cumpleaños al bombero
        scheduleBirthdayReminder()
    }

    static func scheduleBirthdayReminder() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["sentinel_birthday_1000"])

        let defaults = UserDefaults.standard
        if defaults.bool(forKey: "MODO_AVION") || defaults.bool(forKey: "SILENCIO_ABSOLUTO") { return }
        let uid = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if uid.isEmpty { return }

        let bDay = defaults.integer(forKey: "USER_BIRTH_DAY_\(uid)")
        let bMonth = defaults.integer(forKey: "USER_BIRTH_MONTH_\(uid)")
        guard (1...31).contains(bDay), (1...12).contains(bMonth) else { return }

        let shortName = (defaults.string(forKey: "USER_BIRTH_SHORT_NAME_\(uid)")
            ?? defaults.string(forKey: "USER_NOMBRE")
            ?? "Bombero").trimmingCharacters(in: .whitespacesAndNewlines)
        let corpsTitle = (defaults.string(forKey: "USER_BIRTH_CORPS_TITLE_\(uid)")
            ?? "Cuerpo de Bomberos").trimmingCharacters(in: .whitespacesAndNewlines)

        let bdayContent = UNMutableNotificationContent()
        bdayContent.title = "🎂 ¡Feliz Cumpleaños, \(shortName.isEmpty ? "Bombero" : shortName)!"
        bdayContent.body = "Todo el \(corpsTitle.isEmpty ? "Cuerpo de Bomberos" : corpsTitle) te desea un excelente día y agradece tu entrega y vocación de servicio. 🚒"
        bdayContent.sound = .default

        var bdayComps = DateComponents()
        bdayComps.month = bMonth
        bdayComps.day = bDay
        bdayComps.hour = 10
        bdayComps.minute = 0
        let bdayTrigger = UNCalendarNotificationTrigger(dateMatching: bdayComps, repeats: true)
        let bdayReq = UNNotificationRequest(identifier: "sentinel_birthday_1000", content: bdayContent, trigger: bdayTrigger)
        center.add(bdayReq, withCompletionHandler: nil)

        // Si hoy mismo ya es su cumpleaños y abrió sesión entre las 10:00 y 21:59 sin haber recibido el saludo este año, mostrarlo una sola vez
        let nowCal = Calendar.current
        let nowDate = Date()
        let curYear = nowCal.component(.year, from: nowDate)
        let curMonth = nowCal.component(.month, from: nowDate)
        let curDay = nowCal.component(.day, from: nowDate)
        let curHour = nowCal.component(.hour, from: nowDate)
        let isLeap = ((curYear % 4 == 0) && (curYear % 100 != 0)) || (curYear % 400 == 0)
        let effectiveDay = (bMonth == 2 && bDay == 29 && !isLeap) ? 28 : bDay
        let yearKey = "LAST_BIRTHDAY_NOTIF_YEAR_\(uid)"
        if curMonth == bMonth && curDay == effectiveDay && (10...21).contains(curHour) {
            if defaults.integer(forKey: yearKey) != curYear {
                defaults.set(curYear, forKey: yearKey)
                let immTrigger = UNTimeIntervalNotificationTrigger(timeInterval: 1.5, repeats: false)
                let immReq = UNNotificationRequest(
                    identifier: "sentinel_birthday_now_\(curYear)",
                    content: bdayContent,
                    trigger: immTrigger
                )
                center.add(immReq, withCompletionHandler: nil)
            }
        }
    }

    static func isCurrentlyInScheduled08Window(at date: Date = Date()) -> Bool {
        let defaults = UserDefaults.standard
        guard let raw = defaults.string(forKey: "STATUS_SCHEDULE_CONFIG_JSON"),
              let data = raw.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              (obj["enabled"] as? Bool) == true,
              let rules = obj["rules"] as? [[String: Any]] else {
            return false
        }
        let cal = Calendar.current
        let todayJs = (cal.component(.weekday, from: date) - 1) // 0=Dom .. 6=Sab
        let yesterdayDate = cal.date(byAdding: .day, value: -1, to: date) ?? date
        let yesterdayJs = (cal.component(.weekday, from: yesterdayDate) - 1)
        let nowMin = cal.component(.hour, from: date) * 60 + cal.component(.minute, from: date)

        for r in rules {
            guard (r["enabled"] as? Bool ?? true) else { continue }
            let target = AppDelegate.stringFromAny(r["targetStatus"], fallback: "0-8").uppercased()
            guard target == "0-8" else { continue }
            let daysArr = (r["days"] as? [Any] ?? []).compactMap { ($0 as? Int) ?? ($0 as? NSNumber)?.intValue }
            let startParts = AppDelegate.stringFromAny(r["startTime"], fallback: "08:00").split(separator: ":")
            let endParts = AppDelegate.stringFromAny(r["endTime"], fallback: "18:00").split(separator: ":")
            guard startParts.count >= 2, endParts.count >= 2,
                  let sh = Int(startParts[0]), let sm = Int(startParts[1]),
                  let eh = Int(endParts[0]), let em = Int(endParts[1]) else { continue }
            let sMin = sh * 60 + sm
            let eMin = eh * 60 + em
            if eMin > sMin {
                if daysArr.contains(todayJs) && nowMin >= sMin && nowMin < eMin { return true }
            } else {
                if (daysArr.contains(todayJs) && nowMin >= sMin) || (daysArr.contains(yesterdayJs) && nowMin < eMin) {
                    return true
                }
            }
        }
        return false
    }

    static func syncStatusScheduleConfig(_ configDict: [String: Any]?) {
        let defaults = UserDefaults.standard
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { reqs in
            let oldIds = reqs.map { $0.identifier }.filter { $0.hasPrefix("sentinel_sched_auto_") }
            if !oldIds.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: oldIds)
            }
        }
        guard let cfg = configDict,
              let jsonData = try? JSONSerialization.data(withJSONObject: cfg),
              let jsonStr = String(data: jsonData, encoding: .utf8) else {
            defaults.removeObject(forKey: "STATUS_SCHEDULE_CONFIG_JSON")
            return
        }
        defaults.set(jsonStr, forKey: "STATUS_SCHEDULE_CONFIG_JSON")
        guard (cfg["enabled"] as? Bool) == true,
              let rules = cfg["rules"] as? [[String: Any]] else { return }

        // Programar notificaciones puntuales por día de la semana en iOS como respaldo cuando la app esté cerrada
        for (idx, r) in rules.enumerated() {
            guard (r["enabled"] as? Bool ?? true) else { continue }
            let daysArr = (r["days"] as? [Any] ?? []).compactMap { ($0 as? Int) ?? ($0 as? NSNumber)?.intValue }
            let target = AppDelegate.stringFromAny(r["targetStatus"], fallback: "0-8").uppercased()
            let revert = (r["revertOnEnd"] as? Bool) ?? true
            let startStr = AppDelegate.stringFromAny(r["startTime"], fallback: "08:00")
            let endStr = AppDelegate.stringFromAny(r["endTime"], fallback: "18:00")
            let sp = startStr.split(separator: ":")
            let ep = endStr.split(separator: ":")
            guard sp.count >= 2, ep.count >= 2,
                  let sh = Int(sp[0]), let sm = Int(sp[1]),
                  let eh = Int(ep[0]), let em = Int(ep[1]) else { continue }
            let isOvernight = (eh * 60 + em) <= (sh * 60 + sm)

            for jsDay in daysArr where (0...6).contains(jsDay) {
                var cStart = DateComponents()
                cStart.weekday = jsDay + 1
                cStart.hour = sh
                cStart.minute = sm
                let nStart = UNMutableNotificationContent()
                nStart.title = "Horario programado (\(startStr))"
                nStart.body = "Horario \(startStr) - \(endStr): toque para confirmar o abra SENTINEL ONE (\(target))."
                nStart.sound = .default
                nStart.categoryIdentifier = target == "0-8" ? "STATUS_REMINDER_TO_08" : "STATUS_REMINDER_TO_09"
                let reqStart = UNNotificationRequest(
                    identifier: "sentinel_sched_auto_\(idx)_\(jsDay)_start",
                    content: nStart,
                    trigger: UNCalendarNotificationTrigger(dateMatching: cStart, repeats: true)
                )
                center.add(reqStart, withCompletionHandler: nil)

                if revert {
                    let revStatus = target == "0-8" ? "0-9" : "0-8"
                    let endJsDay = isOvernight ? ((jsDay + 1) % 7) : jsDay
                    var cEnd = DateComponents()
                    cEnd.weekday = endJsDay + 1
                    cEnd.hour = eh
                    cEnd.minute = em
                    let nEnd = UNMutableNotificationContent()
                    nEnd.title = "Fin de horario (\(endStr))"
                    nEnd.body = "Término de horario programado: cambiar a \(revStatus)."
                    nEnd.sound = .default
                    nEnd.categoryIdentifier = revStatus == "0-8" ? "STATUS_REMINDER_TO_08" : "STATUS_REMINDER_TO_09"
                    let reqEnd = UNNotificationRequest(
                        identifier: "sentinel_sched_auto_\(idx)_\(jsDay)_end",
                        content: nEnd,
                        trigger: UNCalendarNotificationTrigger(dateMatching: cEnd, repeats: true)
                    )
                    center.add(reqEnd, withCompletionHandler: nil)
                }
            }
        }
    }

    static func applyNativeStatusChangeFromNotification(
        targetStatus: String,
        motivo: String = "CAMBIO DESDE NOTIFICACIÓN",
        completion: @escaping () -> Void
    ) {
        let cleanStatus = targetStatus.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard cleanStatus == "0-9" || cleanStatus == "0-8" else {
            completion()
            return
        }
        let defaults = UserDefaults.standard
        let userId = (defaults.string(forKey: "USER_ID") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            completion()
            return
        }
        let userName = (defaults.string(forKey: "USER_NOMBRE") ?? "BOMBERO").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()

        var finished = false
        let finishOnce: () -> Void = {
            DispatchQueue.main.async {
                if !finished {
                    finished = true
                    completion()
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.5) {
            finishOnce()
        }

        resolveAccurateEpochMs(explicitTs: nil) { nowMs in
            IOSLocationService.cancelComunaStatusNotifications()
            defaults.set(cleanStatus, forKey: "USER_ESTADO")
            defaults.set("", forKey: "USER_ESTADO_ESPECIAL")
            defaults.set(cleanStatus, forKey: "LAST_SELF_STATUS_CHANGE")
            defaults.set(Double(nowMs), forKey: "LAST_SELF_STATUS_TIME")
            if cleanStatus == "0-9" {
                defaults.set(false, forKey: "MODO_AVION")
            } else {
                defaults.set("0", forKey: "USER_EN_SERVICIO")
                IOSSoundPlayer.shared.stop()
                IOSSoundPlayer.shared.cancelAllRepeats()
                IOSLocationService.shared.stopTracking()
            }

            if let rawSess = defaults.string(forKey: "WEBSTORAGE_@sentinel_one_v3_user_session"),
               let sessData = rawSess.data(using: .utf8),
               var sessDict = (try? JSONSerialization.jsonObject(with: sessData)) as? [String: Any] {
                sessDict["estado"] = cleanStatus
                sessDict["estadoEspecial"] = ""
                if cleanStatus == "0-8" { sessDict["enServicio"] = "0" }
                sessDict["_metaTimestamp"] = nowMs
                if let updatedData = try? JSONSerialization.data(withJSONObject: sessDict),
                   let updatedStr = String(data: updatedData, encoding: .utf8) {
                    defaults.set(updatedStr, forKey: "WEBSTORAGE_@sentinel_one_v3_user_session")
                }
            }

            DispatchQueue.main.async {
                SentinelWebBridge.refreshBootUserScript(on: sharedWebView)
                if let wv = sharedWebView {
                    let js = """
                    (function() {
                        try {
                            window.dispatchEvent(new CustomEvent('sentinelNativeStatusChange', { detail: { estado: "\(cleanStatus)", timestamp: \(nowMs) } }));
                        } catch (e) {}
                    })();
                    """
                    wv.evaluateJavaScript(js, completionHandler: nil)
                }
                scheduleDailyReminders()
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
            }

            let writeStatusToFirestore: () -> Void = {
                let db = activeFirestore()
                var personPatch: [String: Any] = [
                    "estado": cleanStatus,
                    "licenciaMedica": "",
                    "fechaSuspensionFin": "",
                    "permiso": 0,
                    "cds": 0,
                    "_changedByCentral": false,
                    "_metaTimestamp": nowMs,
                    "_fieldTimestamps": ["estado": nowMs]
                ]
                if cleanStatus == "0-8" {
                    personPatch["enServicio"] = "0"
                    if let app = activeFirebaseApp(), let dbUrl = app.options.databaseURL, !dbUrl.isEmpty {
                        Database.database(app: app, url: dbUrl).reference().child("telemetria/bomberos/\(userId)").removeValue()
                    }
                }
                let dt = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
                let fDate = DateFormatter()
                fDate.dateFormat = "dd/MM/yyyy"
                let fTime = DateFormatter()
                fTime.dateFormat = "HH:mm"
                let histPatch: [String: Any] = [
                    "idRegistro": userId,
                    "nombreBombero": userName,
                    "estado": cleanStatus,
                    "motivo": motivo,
                    "origen": "BOMBERO",
                    "timestamp": nowMs,
                    "fechaStr": fDate.string(from: dt),
                    "horaStr": fTime.string(from: dt),
                    "_metaTimestamp": nowMs
                ]
                db.collection("personal").document(userId).collection("estados").document("\(nowMs)").setData(histPatch, merge: true)
                db.collection("personal").document(userId).setData(personPatch, merge: true) { _ in
                    finishOnce()
                }
            }

            if let app = activeFirebaseApp() {
                authenticateNativeApp(app) {
                    writeStatusToFirestore()
                }
            } else if let tenantDict = resolveStoredTenantConfig() {
                configureDynamicFirebase(configDict: tenantDict)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    if let retryApp = activeFirebaseApp() {
                        authenticateNativeApp(retryApp) {
                            writeStatusToFirestore()
                        }
                    } else {
                        finishOnce()
                    }
                }
            } else {
                finishOnce()
            }
        }
    }

    private func configureNotificationCategories() {
        let attendAction = UNNotificationAction(
            identifier: "ACTION_ATTEND_DISPATCH",
            title: "ASISTIR",
            options: [.foreground]
        )
        let declineAction = UNNotificationAction(
            identifier: "ACTION_DECLINE_DISPATCH",
            title: "NO ASISTO",
            options: [.destructive]
        )
        let dispatchCategory = UNNotificationCategory(
            identifier: "EMERGENCY_DISPATCH",
            actions: [attendAction, declineAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let openDoorAction = UNNotificationAction(
            identifier: "ACTION_OPEN_DOOR",
            title: "ABRIR PUERTA",
            options: [.authenticationRequired]
        )
        let doorCategory = UNNotificationCategory(
            identifier: "DOOR_REQUEST_ALERT",
            actions: [openDoorAction],
            intentIdentifiers: [],
            options: []
        )

        let replyAction = UNTextInputNotificationAction(
            identifier: "ACTION_REPLY_CHAT",
            title: "Responder",
            options: [],
            textInputButtonTitle: "Enviar",
            textInputPlaceholder: "Escribir respuesta..."
        )
        let chatCategory = UNNotificationCategory(
            identifier: "CHAT_ALERT",
            actions: [replyAction],
            intentIdentifiers: [],
            options: []
        )

        let ackAction = UNNotificationAction(
            identifier: "ACTION_ACK_ALERT",
            title: "Dar Conforme",
            options: []
        )
        let generalAlertCategory = UNNotificationCategory(
            identifier: "GENERAL_ALERT",
            actions: [ackAction],
            intentIdentifiers: [],
            options: []
        )

        let set09Action = UNNotificationAction(
            identifier: "ACTION_SET_STATUS_09",
            title: "CAMBIAR A 0-9",
            options: []
        )
        let reminderTo09Category = UNNotificationCategory(
            identifier: "STATUS_REMINDER_TO_09",
            actions: [set09Action],
            intentIdentifiers: [],
            options: []
        )

        let set08Action = UNNotificationAction(
            identifier: "ACTION_SET_STATUS_08",
            title: "CAMBIAR A 0-8",
            options: []
        )
        let reminderTo08Category = UNNotificationCategory(
            identifier: "STATUS_REMINDER_TO_08",
            actions: [set08Action],
            intentIdentifiers: [],
            options: []
        )

        UNUserNotificationCenter.current().setNotificationCategories([
            dispatchCategory,
            doorCategory,
            chatCategory,
            generalAlertCategory,
            reminderTo09Category,
            reminderTo08Category
        ])
    }

    private func requestNotificationPermissions(application: UIApplication) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            let isDetermined = (settings.authorizationStatus != .notDetermined)
            UserDefaults.standard.set(isDetermined, forKey: "IOS_NOTIF_DETERMINED")
            let isGranted = (
                settings.authorizationStatus == .authorized ||
                settings.authorizationStatus == .provisional ||
                settings.authorizationStatus == .ephemeral
            )
            UserDefaults.standard.set(isGranted, forKey: "IOS_NOTIF_GRANTED")
            if isGranted && settings.criticalAlertSetting == .notSupported && !UserDefaults.standard.bool(forKey: "IOS_CRITICAL_ALERT_PROMPTED_V1") {
                UserDefaults.standard.set(true, forKey: "IOS_CRITICAL_ALERT_PROMPTED_V1")
                var opts: UNAuthorizationOptions = [.alert, .badge, .sound, .criticalAlert]
                if #available(iOS 15.0, *) {
                    opts.insert(.timeSensitive)
                }
                center.requestAuthorization(options: opts) { _, _ in
                    DispatchQueue.main.async {
                        application.registerForRemoteNotifications()
                    }
                    IOSLocationService.shared.syncPermissionsToWebView()
                }
                return
            }
            DispatchQueue.main.async {
                application.registerForRemoteNotifications()
            }
            IOSLocationService.shared.syncPermissionsToWebView()
        }
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Self.cachedApnsDeviceToken = deviceToken
        let apnsHex = deviceToken.map { String(format: "%02x", $0) }.joined().lowercased()
        if !apnsHex.isEmpty {
            UserDefaults.standard.set(apnsHex, forKey: "APNS_DEVICE_TOKEN_HEX")
            SentinelKeychain.set("apns_token_hex", value: apnsHex)
            DispatchQueue.main.async {
                if let wv = Self.sharedWebView {
                    let js = """
                    (function() {
                        try {
                            window.__SENTINEL_APNS_TOKEN__ = "\(apnsHex)";
                            window.dispatchEvent(new CustomEvent('sentinelNativeApnsToken', { detail: { token: "\(apnsHex)" } }));
                        } catch(e) {}
                    })();
                    """
                    wv.evaluateJavaScript(js, completionHandler: nil)
                }
            }
        }
        guard FirebaseApp.app() != nil else { return }
        Messaging.messaging().apnsToken = deviceToken
        let userId = UserDefaults.standard.string(forKey: "USER_ID") ?? ""
        if !userId.isEmpty {
            Self.syncFcmTopicsAndToken(userId: userId)
        }
    }

    func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        guard let token = fcmToken, !token.isEmpty else { return }
        UserDefaults.standard.set(token, forKey: "FCM_TOKEN")
        let userId = UserDefaults.standard.string(forKey: "USER_ID") ?? ""
        if !userId.isEmpty {
            Self.syncFcmTopicsAndToken(userId: userId, tokenOverride: token)
        }
        Self.emitFcmTokenToWebView(token)
    }

    static func emitFcmTokenToWebView(_ token: String) {
        guard !token.isEmpty else { return }
        let escaped = token.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        DispatchQueue.main.async {
            guard let wv = sharedWebView else { return }
            let js = """
            (function() {
                try {
                    window.__SENTINEL_FCM_TOKEN__ = "\(escaped)";
                    window.dispatchEvent(new CustomEvent('sentinelNativeFcmToken', { detail: { token: "\(escaped)" } }));
                } catch (e) {}
            })();
            """
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private static var lastNativeTokenPatchMs: Int64 = 0
    private static var lastNativeTokenPatchSig: String = ""

    private static func isStoredSessionMultiDevice() -> Bool {
        let defaults = UserDefaults.standard
        if defaults.bool(forKey: "USER_MODO_ADMIN") || (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines) == "1" {
            return true
        }
        guard let rawSession = defaults.string(forKey: "WEBSTORAGE_@sentinel_one_v3_user_session"),
              let data = rawSession.data(using: .utf8),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return false
        }
        if let b = dict["multiDispositivo"] as? Bool, b { return true }
        if let n = dict["multiDispositivo"] as? NSNumber, n.boolValue { return true }
        if let s = dict["multiDispositivo"] as? String {
            let lower = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if lower == "true" || lower == "1" || lower == "si" || lower == "sí" { return true }
        }
        if let b = dict["modoAdmin"] as? Bool, b { return true }
        if AppDelegate.stringFromAny(dict["idRadial"]) == "1" { return true }
        return false
    }

    private static func patchPersonalTokensViaRest(projectId: String, userId: String, apnsHex: String, fcmToken: String, includeDeviceId: Bool, isMultiDev: Bool = false) {
        guard !projectId.isEmpty, !userId.isEmpty else { return }
        let apiKey = SentinelKeychain.get("last_api_key") ?? activeFirebaseApp()?.options.apiKey ?? ""
        guard !apiKey.isEmpty else { return }

        let authUrlStr = "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=\(apiKey)"
        guard let authUrl = URL(string: authUrlStr) else { return }
        var authReq = URLRequest(url: authUrl)
        authReq.httpMethod = "POST"
        authReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let authBody: [String: Any] = [
            "email": "v304.app@sisbom.com",
            "password": "SentinelOne_V304_Auth!2026",
            "returnSecureToken": true
        ]
        authReq.httpBody = try? JSONSerialization.data(withJSONObject: authBody)
        URLSession.shared.dataTask(with: authReq) { data, _, error in
            guard let data = data, error == nil,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let idToken = json["idToken"] as? String, !idToken.isEmpty else {
                return
            }
            let encodedUid = userId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? userId
            var masks = ["_metaTimestamp"]
            var fields: [String: Any] = [
                "_metaTimestamp": ["integerValue": "\(Int64(Date().timeIntervalSince1970 * 1000))"]
            ]
            if !isMultiDev {
                masks.append("platform")
                fields["platform"] = ["stringValue": "ios"]
            }
            if !apnsHex.isEmpty {
                masks.append("apnsToken")
                fields["apnsToken"] = ["stringValue": apnsHex]
            }
            if includeDeviceId && !fcmToken.isEmpty {
                masks.append("deviceId")
                fields["deviceId"] = ["stringValue": fcmToken]
            }
            let maskQuery = masks.map { "updateMask.fieldPaths=\($0)" }.joined(separator: "&")
            let patchUrlStr = "https://firestore.googleapis.com/v1/projects/\(projectId)/databases/(default)/documents/personal/\(encodedUid)?\(maskQuery)"
            guard let patchUrl = URL(string: patchUrlStr) else { return }
            var patchReq = URLRequest(url: patchUrl)
            patchReq.httpMethod = "PATCH"
            patchReq.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
            patchReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            patchReq.httpBody = try? JSONSerialization.data(withJSONObject: ["fields": fields])
            URLSession.shared.dataTask(with: patchReq) { _, _, _ in }.resume()
        }.resume()
    }

    static func syncFcmTopicsAndToken(userId: String, tokenOverride: String? = nil) {
        guard !userId.isEmpty, FirebaseApp.app() != nil else { return }
        if let apnsTok = cachedApnsDeviceToken {
            Messaging.messaging().apnsToken = apnsTok
        }
        let defaults = UserDefaults.standard
        let isConductor = defaults.bool(forKey: "USER_CONDUCTOR")
        let isCentral = defaults.bool(forKey: "IS_CENTRAL_ACTIVE")
        let activePid = currentTenantProjectId ?? FirebaseApp.app()?.options.projectID ?? ""
        let isMultiDev = isStoredSessionMultiDevice()

        let apnsHex = (cachedApnsDeviceToken?.map { String(format: "%02x", $0) }.joined()
            ?? defaults.string(forKey: "APNS_DEVICE_TOKEN_HEX")
            ?? SentinelKeychain.get("apns_token_hex")
            ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        // En iOS, cuando hay apnsToken directo (`apnsHex`), las notificaciones push llegan por HTTP/2 directo
        // (`sendDirectApnsToIosUsers`) filtradas por estado 0-9 / 0-8. Desuscribimos los tópicos grupales FCM
        // para eliminar cualquier eco o doble notificación FCM + APNs.
        let syncTopics: () -> Void = {
            if !apnsHex.isEmpty {
                for t in [
                    "all",
                    "despachos",
                    "alertas",
                    "alertas_generales",
                    "conductores",
                    "central_operador",
                    "usuario_\(userId)",
                    "personal_\(userId)"
                ] {
                    Messaging.messaging().unsubscribe(fromTopic: t)
                }
            } else {
                var topics = [
                    "all",
                    "despachos",
                    "alertas",
                    "alertas_generales",
                    "usuario_\(userId)",
                    "personal_\(userId)"
                ]
                if isConductor { topics.append("conductores") }
                if isCentral { topics.append("central_operador") }
                for t in topics {
                    Messaging.messaging().subscribe(toTopic: t)
                }
                if !isConductor { Messaging.messaging().unsubscribe(fromTopic: "conductores") }
                if !isCentral { Messaging.messaging().unsubscribe(fromTopic: "central_operador") }
            }
        }
        let _ = SentinelKeychain.getOrCreateDeviceId()
        if !apnsHex.isEmpty {
            defaults.set(apnsHex, forKey: "APNS_DEVICE_TOKEN_HEX")
            SentinelKeychain.set("apns_token_hex", value: apnsHex)
            syncTopics()
            DispatchQueue.main.async {
                if let wv = sharedWebView {
                    let js = """
                    (function() {
                        try {
                            window.__SENTINEL_APNS_TOKEN__ = "\(apnsHex)";
                            window.dispatchEvent(new CustomEvent('sentinelNativeApnsToken', { detail: { token: "\(apnsHex)" } }));
                        } catch(e) {}
                    })();
                    """
                    wv.evaluateJavaScript(js, completionHandler: nil)
                }
            }
            let lastSyncedApnsKey = "\(activePid):\(userId):\(apnsHex)"
            let nowAttemptMs = Int64(Date().timeIntervalSince1970 * 1000)
            let recentlyAttemptedSame = (lastNativeTokenPatchSig == lastSyncedApnsKey) && ((nowAttemptMs - lastNativeTokenPatchMs) < 20_000)
            if !recentlyAttemptedSame && defaults.string(forKey: "LAST_SYNCED_APNS_COMBO") != lastSyncedApnsKey {
                lastNativeTokenPatchSig = lastSyncedApnsKey
                lastNativeTokenPatchMs = nowAttemptMs
                authenticateNativeApp(activeFirebaseApp()) {
                    let db = activeFirestore()
                    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                    var apnsPatch: [String: Any] = [
                        "apnsToken": apnsHex,
                        "_metaTimestamp": nowMs
                    ]
                    if !isMultiDev {
                        apnsPatch["platform"] = "ios"
                    }
                    db.collection("personal").document(userId).setData(apnsPatch, merge: true) { err in
                        if err == nil {
                            defaults.set(lastSyncedApnsKey, forKey: "LAST_SYNCED_APNS_COMBO")
                        } else {
                            patchPersonalTokensViaRest(
                                projectId: activePid,
                                userId: userId,
                                apnsHex: apnsHex,
                                fcmToken: "",
                                includeDeviceId: false,
                                isMultiDev: isMultiDev
                            )
                        }
                    }
                }
            }
        }

        let saveTokenToFirestore: (String) -> Void = { token in
            defaults.set(token, forKey: "FCM_TOKEN")
            if !activePid.isEmpty {
                defaults.set(activePid, forKey: "FCM_TOKEN_PROJECT_ID")
                SentinelKeychain.set("last_project_id", value: activePid)
            }
            SentinelKeychain.set("last_user_id", value: userId)
            emitFcmTokenToWebView(token)
            syncTopics()
            let lastSyncedFcmKey = "\(activePid):\(userId):\(token):\(apnsHex):\(isMultiDev)"
            if tokenOverride != nil || defaults.string(forKey: "LAST_SYNCED_FCM_COMBO") != lastSyncedFcmKey {
                authenticateNativeApp(activeFirebaseApp()) {
                    let db = activeFirestore()
                    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                    var patch: [String: Any] = [
                        "_metaTimestamp": nowMs
                    ]
                    if !isMultiDev {
                        patch["platform"] = "ios"
                        patch["deviceId"] = token
                    }
                    if !apnsHex.isEmpty {
                        patch["apnsToken"] = apnsHex
                    }
                    db.collection("personal").document(userId).setData(patch, merge: true) { err in
                        if err == nil {
                            defaults.set(lastSyncedFcmKey, forKey: "LAST_SYNCED_FCM_COMBO")
                            if !apnsHex.isEmpty {
                                defaults.set("\(activePid):\(userId):\(apnsHex)", forKey: "LAST_SYNCED_APNS_COMBO")
                            }
                        } else {
                            patchPersonalTokensViaRest(
                                projectId: activePid,
                                userId: userId,
                                apnsHex: apnsHex,
                                fcmToken: token,
                                includeDeviceId: !isMultiDev,
                                isMultiDev: isMultiDev
                            )
                        }
                    }
                }
            }
        }

        let storedTokenPid = defaults.string(forKey: "FCM_TOKEN_PROJECT_ID") ?? ""
        if !activePid.isEmpty && storedTokenPid != activePid && tokenOverride == nil {
            // Si el token previo en Keychain fue emitido para otro proyecto (ej. pruebas-sisbom), regenerarlo para el proyecto activo
            Messaging.messaging().deleteToken { _ in
                if let apnsTok = cachedApnsDeviceToken {
                    Messaging.messaging().apnsToken = apnsTok
                }
                Messaging.messaging().token { tok, _ in
                    if let tok = tok, !tok.isEmpty {
                        saveTokenToFirestore(tok)
                    }
                }
            }
            return
        }

        if let tok = tokenOverride, !tok.isEmpty {
            saveTokenToFirestore(tok)
        } else {
            Messaging.messaging().token { tok, _ in
                if let tok = tok, !tok.isEmpty {
                    saveTokenToFirestore(tok)
                }
            }
        }
    }

    // Recepción de Push silencioso / background
    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        if FirebaseApp.app() != nil {
            Messaging.messaging().appDidReceiveMessage(userInfo)
        }
        let defaults = UserDefaults.standard
        if defaults.bool(forKey: "MODO_AVION") {
            completionHandler(.noData)
            return
        }

        let type = (userInfo["type"] as? String) ?? ""
        let payloadId = ((userInfo["payloadId"] as? String) ?? (userInfo["dispatchId"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let clave = (userInfo["clave"] as? String) ?? ""
        let title = (userInfo["title"] as? String) ?? ""
        let body = (userInfo["body"] as? String) ?? ""
        let is1210or66 = title.contains("12-10") || title.contains("6-6") || body.contains("12-10") || body.contains("6-6")

        IOSSoundPlayer.shared.pruneExpiredRepeatTimers()

        if type == "DISPATCH_CLOSED" {
            if !payloadId.isEmpty {
                IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [
                    "disp_\(payloadId)",
                    "repeat_60s_\(payloadId)",
                    "disp_rep60_\(payloadId)"
                ])
            }
            IOSSoundPlayer.shared.stop()
            completionHandler(.newData)
            return
        }

        if type == "STATUS_CHANGE" {
            let newStatus = ((userInfo["newStatus"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            if !newStatus.isEmpty {
                defaults.set(newStatus, forKey: "USER_ESTADO")
                Self.scheduleDailyReminders()
                if newStatus != "0-9" {
                    IOSSoundPlayer.shared.cancelAllRepeats()
                }
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()

                let lastSelfStatus = (defaults.string(forKey: "LAST_SELF_STATUS_CHANGE") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                let lastSelfTime = defaults.double(forKey: "LAST_SELF_STATUS_TIME")
                let nowMs = Date().timeIntervalSince1970 * 1000.0
                let isSelfChange = (newStatus == lastSelfStatus) && ((nowMs - lastSelfTime) < 20_000.0)
                if !isSelfChange {
                    defaults.set(newStatus, forKey: "LAST_NOTIFIED_STATUS_CHANGE")
                    defaults.set(nowMs, forKey: "LAST_NOTIFIED_STATUS_TIME")
                    AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
                }
            }
            completionHandler(.newData)
            return
        }

        if type == "SCI_ALERT" || type == "SCI_CHAT" {
            let idRadial = (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let modoAdmin = defaults.bool(forKey: "USER_MODO_ADMIN")
            if (idRadial == "1" || modoAdmin) && !IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: 300_000) {
                IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
            }
            completionHandler(.newData)
            return
        }

        if type == "SOS_OPERATOR_ALERT" {
            let isCentral = defaults.bool(forKey: "IS_CENTRAL_ACTIVE")
            let allowFallback = ((userInfo["allowCommanderFallback"] as? String) == "true")
            let idRadial = (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if (isCentral || (allowFallback && idRadial == "1")) && !IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: 300_000) {
                IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
            }
            completionHandler(.newData)
            return
        }

        if type == "SOS_COMMUNITY_EVACUATION" {
            IOSSoundPlayer.shared.playEvacuationLoop()
            completionHandler(.newData)
            return
        }

        if type == "SOS_COMMUNITY_ALERT" || type == "SOS_DISPATCHED" || type == "SOS_STATUS_UPDATE" {
            IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
            completionHandler(.newData)
            return
        }

        if type == "EVACUATION_ALERT" {
            if defaults.bool(forKey: "IS_CENTRAL_ACTIVE") {
                completionHandler(.noData)
                return
            }
            let targetDispatchId = ((userInfo["dispatchId"] as? String) ?? payloadId).trimmingCharacters(in: .whitespacesAndNewlines)
            let attended = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
            let declined = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
            let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let isInIncident = !targetDispatchId.isEmpty &&
                !declined.contains(targetDispatchId) &&
                enServicio != "-\(targetDispatchId)" &&
                enServicio != "0" &&
                (enServicio == targetDispatchId || attended.contains(targetDispatchId))
            if isInIncident {
                IOSSoundPlayer.shared.playEvacuationLoop()
            }
            completionHandler(.newData)
            return
        }

        // Si el usuario es Operador Central activo, Honorario o tiene estado especial silencioso, NO hacer sonar el teléfono
        if IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults) && (type == "DISPATCH" || type == "DISPATCH_UPDATE" || type.isEmpty) {
            if !payloadId.isEmpty {
                IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
            }
            completionHandler(.noData)
            return
        }
        if IOSDispatchTimeValidator.isDispatchClosed(userInfo) {
            if !payloadId.isEmpty {
                IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
            }
            completionHandler(.noData)
            return
        }

        let userEstado = (defaults.string(forKey: "USER_ESTADO") ?? "0-9").uppercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let is09 = (userEstado == "0-9")
        let isEscalation = type == "DISPATCH_UPDATE" && !clave.uppercased().hasPrefix("10-12") && (clave.contains("10-30") || clave.contains("FORESTAL") || clave.contains("9-0"))

        let attended = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
        let declined = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
        let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let isAttending = !payloadId.isEmpty && (attended.contains(payloadId) || enServicio == payloadId)
        let hasDeclined = !payloadId.isEmpty && (declined.contains(payloadId) || enServicio == "-\(payloadId)")

        if isAttending {
            completionHandler(.noData)
            return
        }
        if type == "DISPATCH_UPDATE" && !isEscalation && !is1210or66 {
            completionHandler(.noData)
            return
        }
        if hasDeclined && !isEscalation {
            completionHandler(.noData)
            return
        }

        let isRepeat60s = ((userInfo["isRepeat60s"] as? String) == "true")
        let maxAgeForPush: Int64 = isRepeat60s ? 420_000 : IOSDispatchTimeValidator.maxDispatchAgeMs
        let isLateDispatch = IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: maxAgeForPush)
        let isVeryOldPush = IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: IOSDispatchTimeValidator.maxLateBannerAgeMs)

        if is1210or66 {
            guard !isLateDispatch else {
                completionHandler(.noData)
                return
            }
            let reqDedupKey = "push_121066_\(payloadId)_\(IOSDispatchTimeValidator.resolveEpochMs(from: userInfo))"
            guard IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: reqDedupKey) else {
                completionHandler(.noData)
                return
            }
            if Self.isAppInForeground {
                IOSSoundPlayer.shared.vibrateEmergency()
            } else if is09 {
                IOSSoundPlayer.shared.play(nameOrClave: clave.isEmpty ? "despacho" : clave, forceMaxVolume: true)
            }
            if is09 && !payloadId.isEmpty {
                Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: true)
            }
        } else if (type == "DISPATCH" || isEscalation) && (is09 || isEscalation) {
            if isVeryOldPush {
                if !payloadId.isEmpty {
                    IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                }
                completionHandler(.noData)
                return
            }
            let hasSignalDelay = !isRepeat60s && !isEscalation && IOSDispatchTimeValidator.hasSignalTransitDelay(data: userInfo)
            if isLateDispatch || hasSignalDelay {
                // Si llega tardío o con retardo de señal: JAMÁS sonar sirena, solo vibrar y mostrar aviso de retardo
                if !isRepeat60s {
                    if !payloadId.isEmpty {
                        IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                        IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                    }
                    IOSSoundPlayer.shared.vibrateEmergency()
                    if !Self.isAppInForeground {
                        IOSRealtimeService.shared.postLocalBanner(
                            id: payloadId.isEmpty ? "late_disp_\(Int(Date().timeIntervalSince1970))" : "disp_\(payloadId)",
                            title: "⚠️ ALERTA CON RETARDO POR MALA SEÑAL",
                            body: body.isEmpty ? "El despacho \(clave) llegó con retraso por mala cobertura." : body,
                            soundName: nil,
                            playDefaultIfNil: false,
                            userInfo: ["type": "DISPATCH_LATE", "payloadId": payloadId, "clave": clave]
                        )
                    }
                }
                completionHandler(.newData)
                return
            } else if Self.isAppInForeground && !isRepeat60s {
                if !payloadId.isEmpty {
                    IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                }
                IOSSoundPlayer.shared.vibrateEmergency()
                if !payloadId.isEmpty {
                    IOSSoundPlayer.shared.scheduleRepeat(dispatchId: payloadId, clave: clave)
                    Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: true)
                }
            } else {
                Self.verifyLiveDispatchBeforeSound(dispatchId: payloadId) { isClosedOnServer, freshClave in
                    if isClosedOnServer {
                        if !payloadId.isEmpty {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                            IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [
                                "disp_\(payloadId)",
                                "repeat_60s_\(payloadId)",
                                "disp_rep60_\(payloadId)"
                            ])
                        }
                        IOSSoundPlayer.shared.stop()
                        IOSSoundPlayer.shared.vibrateEmergency()
                        IOSRealtimeService.shared.postLocalBanner(
                            id: payloadId.isEmpty ? "closed_late_\(Int(Date().timeIntervalSince1970))" : "disp_late_\(payloadId)",
                            title: "⚠️ ALERTA CON RETARDO POR MALA SEÑAL",
                            body: "El despacho \(clave.isEmpty ? payloadId : clave) llegó cuando el servicio ya había finalizado.",
                            soundName: nil,
                            playDefaultIfNil: false,
                            userInfo: ["type": "DISPATCH_LATE", "payloadId": payloadId, "clave": clave]
                        )
                        completionHandler(.newData)
                        return
                    }
                    let shouldPlayNow: Bool
                    if isEscalation {
                        shouldPlayNow = IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: "esc_\(payloadId)_\(clave)")
                    } else if isRepeat60s {
                        if !payloadId.isEmpty {
                            IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                        }
                        shouldPlayNow = IOSSoundPlayer.shared.claimRepeat60sIfNeeded(dispatchId: payloadId)
                    } else {
                        shouldPlayNow = IOSSoundPlayer.shared.claimFirstToneIfNeeded(dispatchId: payloadId)
                    }
                    let effectiveClave = freshClave ?? (clave.isEmpty ? "despacho" : clave)
                    if shouldPlayNow {
                        IOSSoundPlayer.shared.play(nameOrClave: effectiveClave, forceMaxVolume: true)
                    }
                    if !payloadId.isEmpty {
                        if !isRepeat60s && !isEscalation {
                            IOSSoundPlayer.shared.scheduleRepeat(dispatchId: payloadId, clave: effectiveClave)
                        }
                        Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: true)
                    }
                    completionHandler(.newData)
                }
                return
            }
        }
        completionHandler(.newData)
    }

    // Recepción de Push con la app en primer plano o segundo plano
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let userInfo = notification.request.content.userInfo
        let type = (userInfo["type"] as? String) ?? ""
        let payloadId = ((userInfo["payloadId"] as? String) ?? (userInfo["dispatchId"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let clave = (userInfo["clave"] as? String) ?? ""
        let isRepeat60s = ((userInfo["isRepeat60s"] as? String) == "true")
        let defaults = UserDefaults.standard

        IOSSoundPlayer.shared.pruneExpiredRepeatTimers()

        if defaults.bool(forKey: "MODO_AVION") {
            completionHandler([])
            return
        }

        if type == "DISPATCH_CLOSED" {
            if !payloadId.isEmpty {
                IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [
                    "disp_\(payloadId)",
                    "repeat_60s_\(payloadId)",
                    "disp_rep60_\(payloadId)"
                ])
            }
            IOSSoundPlayer.shared.stop()
            completionHandler([])
            return
        }

        if type == "STATUS_CHANGE" {
            let newStatus = ((userInfo["newStatus"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            if !newStatus.isEmpty {
                defaults.set(newStatus, forKey: "USER_ESTADO")
                Self.scheduleDailyReminders()
                if newStatus != "0-9" {
                    IOSSoundPlayer.shared.cancelAllRepeats()
                }
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
            }
            let lastSelfStatus = (defaults.string(forKey: "LAST_SELF_STATUS_CHANGE") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            let lastSelfTime = defaults.double(forKey: "LAST_SELF_STATUS_TIME")
            let nowMs = Date().timeIntervalSince1970 * 1000.0
            let isSelfChange = !newStatus.isEmpty && (newStatus == lastSelfStatus) && ((nowMs - lastSelfTime) < 20_000.0)
            if isSelfChange {
                completionHandler([])
            } else {
                defaults.set(newStatus, forKey: "LAST_NOTIFIED_STATUS_CHANGE")
                defaults.set(nowMs, forKey: "LAST_NOTIFIED_STATUS_TIME")
                AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
                completionHandler([.banner, .list, .sound])
            }
            return
        }

        if type == "SCI_ALERT" || type == "SCI_CHAT" {
            let idRadial = (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let modoAdmin = defaults.bool(forKey: "USER_MODO_ADMIN")
            if (idRadial == "1" || modoAdmin) && !IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: 300_000) {
                IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
                completionHandler([.banner, .list])
            } else {
                completionHandler([])
            }
            return
        }

        if type == "SOS_OPERATOR_ALERT" {
            let isCentral = defaults.bool(forKey: "IS_CENTRAL_ACTIVE")
            let allowFallback = ((userInfo["allowCommanderFallback"] as? String) == "true")
            let idRadial = (defaults.string(forKey: "USER_ID_RADIAL") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if (isCentral || (allowFallback && idRadial == "1")) && !IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: 300_000) {
                IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
                completionHandler([.banner, .list])
            } else {
                completionHandler([])
            }
            return
        }

        if type == "SOS_COMMUNITY_EVACUATION" {
            IOSSoundPlayer.shared.playEvacuationLoop()
            completionHandler([.banner, .list])
            return
        }

        if type == "SOS_COMMUNITY_ALERT" || type == "SOS_DISPATCHED" || type == "SOS_STATUS_UPDATE" {
            IOSSoundPlayer.shared.play(nameOrClave: "alertas", forceMaxVolume: true)
            completionHandler([.banner, .list, .sound])
            return
        }

        if type == "EVACUATION_ALERT" {
            if defaults.bool(forKey: "IS_CENTRAL_ACTIVE") {
                completionHandler([])
                return
            }
            let targetDispatchId = ((userInfo["dispatchId"] as? String) ?? payloadId).trimmingCharacters(in: .whitespacesAndNewlines)
            let attended = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
            let declined = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
            let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let isInIncident = !targetDispatchId.isEmpty &&
                !declined.contains(targetDispatchId) &&
                enServicio != "-\(targetDispatchId)" &&
                enServicio != "0" &&
                (enServicio == targetDispatchId || attended.contains(targetDispatchId))
            if isInIncident {
                IOSSoundPlayer.shared.playEvacuationLoop()
                completionHandler([.banner, .list])
            } else {
                completionHandler([])
            }
            return
        }

        if IOSDispatchTimeValidator.isSilentUserRoleOrSpecialStatus(defaults) && (type == "DISPATCH" || type == "DISPATCH_UPDATE") {
            if !payloadId.isEmpty {
                IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
            }
            completionHandler([])
            return
        }
        if IOSDispatchTimeValidator.isDispatchClosed(userInfo) {
            if !payloadId.isEmpty {
                IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
            }
            completionHandler([])
            return
        }

        let attended = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
        let declined = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
        let enServicio = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let isAttending = !payloadId.isEmpty && (attended.contains(payloadId) || enServicio == payloadId)
        let hasDeclined = !payloadId.isEmpty && (declined.contains(payloadId) || enServicio == "-\(payloadId)")

        let userEstado = (defaults.string(forKey: "USER_ESTADO") ?? "0-9").uppercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let is09 = (userEstado == "0-9")
        let isEscalation = type == "DISPATCH_UPDATE" && !clave.uppercased().hasPrefix("10-12") && (clave.contains("10-30") || clave.contains("FORESTAL") || clave.contains("9-0"))
        let title = notification.request.content.title
        let body = notification.request.content.body
        let is1210or66 = title.contains("12-10") || title.contains("6-6") || body.contains("12-10") || body.contains("6-6")

        if type == "DISPATCH" || type == "DISPATCH_UPDATE" {
            if isAttending || (type == "DISPATCH_UPDATE" && !isEscalation && !is1210or66) || (hasDeclined && !isEscalation) {
                completionHandler([])
                return
            }
            let maxAgeForPush: Int64 = isRepeat60s ? 420_000 : IOSDispatchTimeValidator.maxDispatchAgeMs
            let isLateDispatch = IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: maxAgeForPush)
            let isVeryOldPush = IOSDispatchTimeValidator.isTooOld(data: userInfo, maxAgeMs: IOSDispatchTimeValidator.maxLateBannerAgeMs)

            if isVeryOldPush {
                if !payloadId.isEmpty {
                    IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                }
                completionHandler([])
                return
            }
            let hasSignalDelay = !isRepeat60s && !isEscalation && !is1210or66 && IOSDispatchTimeValidator.hasSignalTransitDelay(data: userInfo)
            if isLateDispatch || hasSignalDelay {
                if isRepeat60s || is1210or66 {
                    completionHandler([])
                    return
                }
                if !payloadId.isEmpty {
                    IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                    IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                }
                IOSSoundPlayer.shared.vibrateEmergency()
                IOSRealtimeService.shared.postLocalBanner(
                    id: payloadId.isEmpty ? "late_disp_\(Int(Date().timeIntervalSince1970))" : "disp_late_\(payloadId)",
                    title: "⚠️ ALERTA CON RETARDO POR MALA SEÑAL",
                    body: body.isEmpty ? "El despacho \(clave) llegó con retraso por mala cobertura." : body,
                    soundName: nil,
                    playDefaultIfNil: false,
                    userInfo: ["type": "DISPATCH_LATE", "payloadId": payloadId, "clave": clave]
                )
                completionHandler([])
                return
            }
            if Self.isAppInForeground && !isRepeat60s {
                if !payloadId.isEmpty && (is09 || isEscalation) {
                    Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: true)
                }
                if !payloadId.isEmpty {
                    IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                }
                IOSSoundPlayer.shared.vibrateEmergency()
                if !payloadId.isEmpty && is09 && !is1210or66 {
                    IOSSoundPlayer.shared.scheduleRepeat(dispatchId: payloadId, clave: clave)
                }
                completionHandler([])
                return
            }
            if is09 || isEscalation {
                Self.verifyLiveDispatchBeforeSound(dispatchId: payloadId) { isClosedOnServer, freshClave in
                    if isClosedOnServer {
                        if !payloadId.isEmpty {
                            IOSSoundPlayer.shared.markDispatchSeenSilently(dispatchId: payloadId)
                            IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [
                                "disp_\(payloadId)",
                                "repeat_60s_\(payloadId)",
                                "disp_rep60_\(payloadId)"
                            ])
                        }
                        IOSSoundPlayer.shared.stop()
                        IOSSoundPlayer.shared.vibrateEmergency()
                        IOSRealtimeService.shared.postLocalBanner(
                            id: payloadId.isEmpty ? "closed_late_\(Int(Date().timeIntervalSince1970))" : "disp_late_\(payloadId)",
                            title: "⚠️ ALERTA CON RETARDO POR MALA SEÑAL",
                            body: "El despacho \(clave.isEmpty ? payloadId : clave) llegó cuando el servicio ya había finalizado.",
                            soundName: nil,
                            playDefaultIfNil: false,
                            userInfo: ["type": "DISPATCH_LATE", "payloadId": payloadId, "clave": clave]
                        )
                        completionHandler([])
                        return
                    }
                    if !payloadId.isEmpty {
                        Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: true)
                    }
                    let shouldPlayNow: Bool
                    if is1210or66 {
                        let reqDedupKey = "push_121066_\(payloadId)_\(IOSDispatchTimeValidator.resolveEpochMs(from: userInfo))"
                        shouldPlayNow = IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: reqDedupKey)
                    } else if isEscalation {
                        shouldPlayNow = IOSSoundPlayer.shared.claimUnitRequestIfNeeded(reqKey: "esc_\(payloadId)_\(clave)")
                    } else if isRepeat60s {
                        if !payloadId.isEmpty {
                            IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
                        }
                        shouldPlayNow = IOSSoundPlayer.shared.claimRepeat60sIfNeeded(dispatchId: payloadId)
                    } else {
                        shouldPlayNow = IOSSoundPlayer.shared.claimFirstToneIfNeeded(dispatchId: payloadId)
                    }
                    let effectiveClave = freshClave ?? (clave.isEmpty ? "despacho" : clave)
                    if shouldPlayNow {
                        IOSSoundPlayer.shared.play(nameOrClave: effectiveClave, forceMaxVolume: true)
                    }
                    if !payloadId.isEmpty && !isRepeat60s && !isEscalation && !is1210or66 {
                        IOSSoundPlayer.shared.scheduleRepeat(dispatchId: payloadId, clave: effectiveClave)
                    }
                    completionHandler([.banner, .list])
                }
                return
            }
            // En estado 0-8: solo mostrar banner silencioso, jamás reproducir sonido de notificación
            completionHandler([.banner, .list])
            return
        }
        completionHandler([.banner, .list, .sound])
    }

    // Respuesta a botones interactivos o tap en notificación Push
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let payloadId = (userInfo["payloadId"] as? String) ?? (userInfo["dispatchId"] as? String) ?? ""
        let userId = UserDefaults.standard.string(forKey: "USER_ID") ?? ""

        IOSSoundPlayer.shared.stop()
        if !payloadId.isEmpty {
            IOSSoundPlayer.shared.cancelRepeat(for: payloadId)
        }

        switch response.actionIdentifier {
        case "ACTION_ATTEND_DISPATCH":
            if !userId.isEmpty && !payloadId.isEmpty {
                var attended = UserDefaults.standard.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
                var declined = UserDefaults.standard.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
                if !attended.contains(payloadId) { attended.append(payloadId) }
                declined.removeAll { $0 == payloadId }
                UserDefaults.standard.set(attended, forKey: "ATTENDED_DISPATCH_IDS")
                UserDefaults.standard.set(declined, forKey: "DECLINED_DISPATCH_IDS")
                UserDefaults.standard.set(payloadId, forKey: "USER_EN_SERVICIO")
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                Self.activeFirestore().collection("personal").document(userId).setData([
                    "enServicio": payloadId,
                    "_metaTimestamp": nowMs
                ], merge: true)
                Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: false)
            }
        case "ACTION_DECLINE_DISPATCH":
            if !userId.isEmpty && !payloadId.isEmpty {
                var declined = UserDefaults.standard.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
                var attended = UserDefaults.standard.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
                if !declined.contains(payloadId) { declined.append(payloadId) }
                attended.removeAll { $0 == payloadId }
                UserDefaults.standard.set(declined, forKey: "DECLINED_DISPATCH_IDS")
                UserDefaults.standard.set(attended, forKey: "ATTENDED_DISPATCH_IDS")
                UserDefaults.standard.set("-\(payloadId)", forKey: "USER_EN_SERVICIO")
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                Self.activeFirestore().collection("personal").document(userId).setData([
                    "enServicio": "-\(payloadId)",
                    "_metaTimestamp": nowMs,
                    "_fieldTimestamps": ["enServicio": nowMs]
                ], merge: true)
                Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: false)
            }
        case "ACTION_SET_STATUS_09":
            Self.applyNativeStatusChangeFromNotification(targetStatus: "0-9") {
                completionHandler()
            }
            return
        case "ACTION_SET_STATUS_08":
            Self.applyNativeStatusChangeFromNotification(targetStatus: "0-8") {
                completionHandler()
            }
            return
        case "ACTION_OPEN_DOOR":
            Self.triggerNativeDoorOpen(requestId: payloadId)
        default:
            if !payloadId.isEmpty {
                Self.dispatchNativeIntentToWebView(dispatchId: payloadId, showFullscreen: true)
            }
        }
        completionHandler()
    }

    static func dispatchNativeIntentToWebView(dispatchId: String, showFullscreen: Bool) {
        guard let wv = sharedWebView else { return }
        let js = """
        (function() {
            try {
                var payload = { dispatchId: "\(dispatchId)", showFullscreenAlert: \(showFullscreen ? "true" : "false"), timestamp: Date.now() };
                window.__SENTINEL_PENDING_INTENT__ = payload;
                window.dispatchEvent(new CustomEvent('sentinelNativeIntent', { detail: payload }));
            } catch (e) {}
        })();
        """
        DispatchQueue.main.async {
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

// ============================================================================
// 4. PUENTE WKWEBVIEW <-> SWIFT (SENTINEL ONE V3)
// ============================================================================
final class SentinelWebBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static func handleExternalUrl(_ url: URL) -> Bool {
        let scheme = (url.scheme ?? "").lowercased()
        let host = (url.host ?? "").lowercased()

        if scheme == "sentinel" || scheme == "file" || scheme == "about" || scheme == "data" || scheme == "blob" {
            return false
        }
        if (scheme == "https" || scheme == "http") && host == "appassets.androidplatform.net" {
            return false
        }

        DispatchQueue.main.async {
            if scheme == "geo" {
                let raw = url.absoluteString.replacingOccurrences(of: "geo:", with: "")
                let coords = raw.components(separatedBy: "?").first ?? ""
                if let appleMapsUrl = URL(string: "http://maps.apple.com/?ll=\(coords)&q=\(coords)") {
                    UIApplication.shared.open(appleMapsUrl, options: [:], completionHandler: nil)
                    return
                }
            }

            if scheme == "whatsapp" || host.contains("wa.me") || host.contains("whatsapp.com") {
                var waSchemeUrl: URL? = (scheme == "whatsapp") ? url : nil
                var waUniversalUrl: URL? = (scheme == "https" || scheme == "http") ? url : nil

                if waSchemeUrl == nil, let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
                    let queryItems = components.queryItems ?? []
                    let phoneParam = queryItems.first(where: { $0.name == "phone" })?.value
                        ?? url.path.replacingOccurrences(of: "/", with: "")
                    let textParam = queryItems.first(where: { $0.name == "text" })?.value ?? ""
                    let cleanDigits = phoneParam.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()
                    if !cleanDigits.isEmpty {
                        var comps = URLComponents()
                        comps.scheme = "whatsapp"
                        comps.host = "send"
                        var items = [URLQueryItem(name: "phone", value: cleanDigits)]
                        if !textParam.isEmpty {
                            items.append(URLQueryItem(name: "text", value: textParam))
                        }
                        comps.queryItems = items
                        waSchemeUrl = comps.url
                    }
                }

                if waUniversalUrl == nil, let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
                    let queryItems = components.queryItems ?? []
                    let phoneParam = queryItems.first(where: { $0.name == "phone" })?.value ?? ""
                    let textParam = queryItems.first(where: { $0.name == "text" })?.value ?? ""
                    let cleanDigits = phoneParam.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()
                    if !cleanDigits.isEmpty {
                        var comps = URLComponents(string: "https://wa.me/\(cleanDigits)")
                        if !textParam.isEmpty {
                            comps?.queryItems = [URLQueryItem(name: "text", value: textParam)]
                        }
                        waUniversalUrl = comps?.url
                    }
                }

                if let primaryUrl = waSchemeUrl {
                    UIApplication.shared.open(primaryUrl, options: [:]) { success in
                        if !success, let fallbackUrl = waUniversalUrl {
                            UIApplication.shared.open(fallbackUrl, options: [:], completionHandler: nil)
                        }
                    }
                    return
                }
            }

            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        return true
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = (url.scheme ?? "").lowercased()
        let host = (url.host ?? "").lowercased()

        // Permitir siempre el esquema local de la app y recursos embebidos
        if scheme == "sentinel" || scheme == "file" || scheme == "about" || scheme == "data" || scheme == "blob" {
            decisionHandler(.allow)
            return
        }

        // Permitir iframes secundarios (como el mapa táctico Leaflet y tiles de Google Maps dentro de srcDoc)
        if let targetFrame = navigationAction.targetFrame, !targetFrame.isMainFrame {
            if scheme == "https" || scheme == "http" {
                decisionHandler(.allow)
                return
            }
        }

        if scheme == "geo" || scheme == "tel" || scheme == "mailto" || scheme == "sms" || scheme == "whatsapp" || scheme == "maps" ||
           host.contains("wa.me") || host.contains("whatsapp.com") || host.contains("maps.apple.com") ||
           (host.contains("google.com") && url.path.contains("/maps")) {
            _ = Self.handleExternalUrl(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    static func currentSafeInsets() -> (top: Int, bottom: Int) {
        if !Thread.isMainThread {
            return (47, 20)
        }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let activeScene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
        let rawInsets: UIEdgeInsets?
        if let win = activeScene?.windows.first(where: { $0.isKeyWindow }) ?? activeScene?.windows.first {
            rawInsets = win.safeAreaInsets
        } else {
            rawInsets = UIApplication.shared.windows.first?.safeAreaInsets
        }
        guard let insets = rawInsets, (insets.top > 0 || insets.bottom > 0) else {
            return (47, 20)
        }
        let top = Int(ceil(insets.top))
        let bottom = Int(ceil(insets.bottom))
        return (top > 0 ? top : 20, max(0, bottom))
    }

    static func syncSafeInsetsToWebView(_ webView: WKWebView? = AppDelegate.sharedWebView) {
        let applyBlock = {
            guard let wv = webView ?? AppDelegate.sharedWebView else { return }
            let insets = currentSafeInsets()
            let js = """
            (function() {
                try {
                    window.__SENTINEL_SAFE_INSETS__ = { top: \(insets.top), bottom: \(insets.bottom) };
                    window.dispatchEvent(new CustomEvent('sentinelSafeInsetsChanged', { detail: window.__SENTINEL_SAFE_INSETS__ }));
                } catch (e) {}
            })();
            """
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
        if Thread.isMainThread {
            applyBlock()
        } else {
            DispatchQueue.main.async(execute: applyBlock)
        }
    }

    // Si iOS termina el proceso WebContent en segundo plano tras muchas horas de inactividad,
    // recargar automáticamente el WebView local para que nunca quede congelado ni obligue a cerrar la app de Recientes.
    static func refreshBootUserScript(on webView: WKWebView?) {
        guard let wv = webView else { return }
        let defaults = UserDefaults.standard
        let storageKeys = [
            "@sentinel_one_v3_license_cache",
            "@sentinel_one_v3_logo_data_uri",
            "@sentinel_one_v3_logo_source_url",
            "@sentinel_one_v3_user_session",
            "@sentinel_one_v3_user_prefs",
            "@sentinel_one_location_disclosed_v3",
            "@sentinel_one_intro_video_seen_v3",
            "@sentinel_one_guided_tour_seen_v3",
            "@sentinel_one_whats_new_autoconfig_v2",
            "@sentinel_one_v3_status_schedule",
            "@sentinel_one_v3_status_schedule_slots",
            "sentinel_med_v3_logo_data_uri",
            "sentinel_med_v3_logo_data_uri_src",
            "sentinel_sos_v3_license_cache",
            "sentinel_sos_v3_logo_data_uri",
            "sentinel_sos_v3_logo_data_uri_src",
            "sentinel_sos_v3_user_session",
            "sentinel_sos_theme_mode",
            "sentinel_sos_v3_last_silent_sync_ts",
            "sentinel_sos_v3_tenants_dir_v1",
            "sentinel_sos_v3_comuna_phones_v1",
            "sentinel_sos_v3_comuna_cfg_cache",
            "sentinel_sos_v3_comuna_ctx_cache_v1",
            "sentinel_sos_v3_reports_cache_v1",
            "sentinel_sos_v3_alerts_cache_v1",
            "@sentinel_sos_disclosed_v3",
            "sentinel_pending_sos_license"
        ]
        var storageMap: [String: String] = [:]
        for k in storageKeys {
            if let val = defaults.string(forKey: "WEBSTORAGE_\(k)"), !val.isEmpty {
                storageMap[k] = val
            }
        }
        if storageMap["@sentinel_one_v3_logo_data_uri"] == nil {
            if let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
                let logoFile = docsDir.appendingPathComponent("sentinel_client_logo.b64")
                if let savedLogo = try? String(contentsOf: logoFile, encoding: .utf8),
                   savedLogo.hasPrefix("data:") {
                    storageMap["@sentinel_one_v3_logo_data_uri"] = savedLogo
                    storageMap["sentinel_med_v3_logo_data_uri"] = savedLogo
                    storageMap["sentinel_sos_v3_logo_data_uri"] = savedLogo
                }
            }
        }
        // Asegurar que la sesión inyectada tenga siempre el último USER_ESTADO conocido en UserDefaults
        if let rawSess = storageMap["@sentinel_one_v3_user_session"],
           let sessData = rawSess.data(using: .utf8),
           var sessDict = (try? JSONSerialization.jsonObject(with: sessData)) as? [String: Any] {
            let latestEst = (defaults.string(forKey: "USER_ESTADO") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            if !latestEst.isEmpty {
                sessDict["estado"] = latestEst
            }
            if let updatedData = try? JSONSerialization.data(withJSONObject: sessDict),
               let updatedStr = String(data: updatedData, encoding: .utf8) {
                storageMap["@sentinel_one_v3_user_session"] = updatedStr
                defaults.set(updatedStr, forKey: "WEBSTORAGE_@sentinel_one_v3_user_session")
            }
        }
        let syncPerms = IOSLocationService.shared.currentSynchronousPerms()
        if !syncPerms.locNotDetermined && !syncPerms.notifNotDetermined {
            storageMap["@sentinel_one_location_disclosed_v3"] = "true"
            defaults.set("true", forKey: "WEBSTORAGE_@sentinel_one_location_disclosed_v3")
        }
        let storageJson: String
        if let jsonData = try? JSONSerialization.data(withJSONObject: storageMap),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            storageJson = jsonStr
        } else {
            storageJson = "{}"
        }
        let hwId = SentinelKeychain.getOrCreateDeviceId()
        let apnsHex = AppDelegate.cachedApnsDeviceToken?.map { String(format: "%02x", $0) }.joined()
            ?? defaults.string(forKey: "APNS_DEVICE_TOKEN_HEX")
            ?? SentinelKeychain.get("apns_token_hex")
            ?? ""
        let lastKeychainPid = SentinelKeychain.get("last_project_id") ?? ""
        let lastKeychainUid = SentinelKeychain.get("last_user_id") ?? ""
        let lastSessionStr = (!lastKeychainPid.isEmpty && !lastKeychainUid.isEmpty) ? "\(lastKeychainPid):\(lastKeychainUid)" : ""
        let safeInsets = currentSafeInsets()
        let appVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "3.3.11"

        let bootJs = """
        (function() {
            try {
                window.__SENTINEL_PLATFORM__ = 'ios';
                window.__SENTINEL_APP_VERSION__ = "\(appVer)";
                window.__SENTINEL_HW_DEVICE_ID__ = "\(hwId)";
                window.__SENTINEL_APNS_TOKEN__ = "\(apnsHex)";
                window.__SENTINEL_KEYCHAIN_LAST_SESSION__ = "\(lastSessionStr)";
                window.__SENTINEL_SAFE_INSETS__ = { top: \(safeInsets.top), bottom: \(safeInsets.bottom) };
                window.__SENTINEL_IOS_PERMS__ = {
                    fineLocation: \(syncPerms.fine ? "true" : "false"),
                    backgroundLocation: \(syncPerms.bg ? "true" : "false"),
                    overlay: true,
                    batteryUnrestricted: true,
                    notifications: \(syncPerms.notif ? "true" : "false"),
                    locNotDetermined: \(syncPerms.locNotDetermined ? "true" : "false"),
                    notifNotDetermined: \(syncPerms.notifNotDetermined ? "true" : "false")
                };
                var restored = \(storageJson);
                if (window.localStorage && restored) {
                    Object.keys(restored).forEach(function(k) {
                        if (!window.localStorage.getItem(k) && restored[k]) {
                            window.localStorage.setItem(k, restored[k]);
                        }
                    });
                }
            } catch (e) {}
        })();
        """
        let ucc = wv.configuration.userContentController
        ucc.removeAllUserScripts()
        let userScript = WKUserScript(source: bootJs, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(userScript)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        DispatchQueue.main.async {
            Self.refreshBootUserScript(on: webView)
            if let startUrl = URL(string: "sentinel://appassets.androidplatform.net/index.html") {
                webView.load(URLRequest(url: startUrl))
            } else {
                webView.reload()
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                IOSLocationService.shared.syncPermissionsToWebView()
                IOSRealtimeService.shared.ensureListenersRunning()
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any],
              let action = dict["action"] as? String else { return }
        let defaults = UserDefaults.standard

        switch action {
        case "openExternalUrl":
            if let rawUrl = dict["url"] as? String,
               let url = URL(string: rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)) {
                _ = Self.handleExternalUrl(url)
            }
        case "syncFirebaseConfig":
            if let cfg = dict["config"] as? [String: Any] {
                AppDelegate.configureDynamicFirebase(configDict: cfg)
            }
        case "requestLocationAlways":
            IOSLocationService.shared.requestAlwaysPermissions()
        case "requestNotificationsPermission":
            IOSLocationService.shared.requestNotificationsPermission()
        case "requestInitialIosPermissions":
            IOSLocationService.shared.requestInitialIosPermissions()
        case "openDoor":
            DispatchQueue.main.async {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            }
            let reqId = AppDelegate.stringFromAny(dict["requestId"])
            let uName = AppDelegate.stringFromAny(dict["userName"])
            let uReg = AppDelegate.stringFromAny(dict["idRegistro"])
            let uComp = (dict["compania"] as? Int) ?? Int(AppDelegate.stringFromAny(dict["compania"]))
            let accTs = (dict["accurateTs"] as? Int64) ?? Int64(AppDelegate.stringFromAny(dict["accurateTs"]))
            AppDelegate.triggerNativeDoorOpen(
                requestId: reqId.isEmpty ? nil : reqId,
                customUserName: uName.isEmpty ? nil : uName,
                customUserReg: uReg.isEmpty ? nil : uReg,
                customCompania: uComp,
                explicitAccurateTs: accTs
            )
        case "requestDoorBell":
            DispatchQueue.main.async {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            }
            let solId = AppDelegate.stringFromAny(dict["solId"])
            let idReg = AppDelegate.stringFromAny(dict["idRegistro"])
            let nom = AppDelegate.stringFromAny(dict["nombreBombero"], fallback: "BOMBERO")
            let comp = (dict["compania"] as? Int) ?? Int(AppDelegate.stringFromAny(dict["compania"], fallback: "1")) ?? 1
            AppDelegate.triggerNativeDoorBellRequest(
                solId: solId,
                idRegistro: idReg,
                nombreBombero: nom,
                compania: comp
            )
        case "openAppSettings":
            DispatchQueue.main.async {
                if let settingsUrl = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(settingsUrl, options: [:], completionHandler: nil)
                }
            }
        case "syncUserSession":
            if let user = dict["user"] as? [String: Any] {
                let userId = AppDelegate.stringFromAny(user["idRegistro"] ?? user["id"])
                let idRadial = AppDelegate.stringFromAny(user["idRadial"])
                let licenseKey = AppDelegate.stringFromAny(user["licenseKey"]).uppercased()
                let nombre = AppDelegate.stringFromAny(user["nombre"], fallback: "Bombero")
                let rango = AppDelegate.stringFromAny(user["rango"], fallback: "Voluntario")
                let cargo = AppDelegate.stringFromAny(user["cargo"])
                let compania = AppDelegate.stringFromAny(user["compania"], fallback: "1")
                let estado = AppDelegate.stringFromAny(user["estado"], fallback: "0-9").uppercased()
                let conductor = (user["conductor"] as? Bool) ?? (user["conductor"] as? NSNumber)?.boolValue ?? false
                let modoAdmin = (user["modoAdmin"] as? Bool) ?? (user["modoAdmin"] as? NSNumber)?.boolValue ?? false
                let silencioAbs = (user["silencioAbsoluto"] as? Bool) ?? (user["silencioAbsoluto"] as? NSNumber)?.boolValue ?? false
                let estadoEspecial = AppDelegate.stringFromAny(user["estadoEspecial"])
                let enServicio = AppDelegate.stringFromAny(user["enServicio"])

                defaults.set(userId, forKey: "USER_ID")
                if !idRadial.isEmpty { defaults.set(idRadial, forKey: "USER_ID_RADIAL") }
                if !licenseKey.isEmpty { defaults.set(licenseKey, forKey: "LICENSE_KEY") }
                defaults.set(nombre, forKey: "USER_NOMBRE")
                defaults.set(rango, forKey: "USER_RANGO")
                if !cargo.isEmpty { defaults.set(cargo, forKey: "USER_CARGO") }
                defaults.set(compania, forKey: "USER_COMPANIA")
                defaults.set(estado, forKey: "USER_ESTADO")
                defaults.set(conductor, forKey: "USER_CONDUCTOR")
                defaults.set(modoAdmin, forKey: "USER_MODO_ADMIN")
                defaults.set(silencioAbs, forKey: "SILENCIO_ABSOLUTO")
                defaults.set(estadoEspecial, forKey: "USER_ESTADO_ESPECIAL")
                defaults.set(enServicio, forKey: "USER_EN_SERVICIO")
                if estado != "0-9" || silencioAbs {
                    IOSSoundPlayer.shared.cancelAllRepeats()
                }

                if !userId.isEmpty {
                    SentinelKeychain.set("last_user_id", value: userId)
                    if let pid = AppDelegate.currentTenantProjectId, !pid.isEmpty {
                        SentinelKeychain.set("last_project_id", value: pid)
                    }
                }

                AppDelegate.syncFcmTopicsAndToken(userId: userId)
                IOSRealtimeService.shared.startCentralSciListenerIfNeeded()
                AppDelegate.scheduleDailyReminders()
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
                IOSLocationService.shared.syncComunaRegionMonitoring(force: false)
                let isAirplaneSession = defaults.bool(forKey: "MODO_AVION") || silencioAbs
                if !isAirplaneSession && !enServicio.isEmpty && enServicio != "0" && !enServicio.hasPrefix("-") {
                    IOSLocationService.shared.startTracking(
                        serviceId: enServicio,
                        userId: userId,
                        nombre: nombre,
                        rango: rango,
                        compania: compania
                    )
                } else {
                    IOSLocationService.shared.stopTracking()
                }
            }
        case "clearUserSession":
            let oldId = defaults.string(forKey: "USER_ID") ?? SentinelKeychain.get("last_user_id") ?? ""
            if !oldId.isEmpty {
                Messaging.messaging().unsubscribe(fromTopic: "usuario_\(oldId)")
                Messaging.messaging().unsubscribe(fromTopic: "personal_\(oldId)")
                Messaging.messaging().unsubscribe(fromTopic: "conductores")
                Messaging.messaging().unsubscribe(fromTopic: "central_operador")
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                AppDelegate.activeFirestore().collection("personal").document(oldId).setData([
                    "deviceId": "",
                    "apnsToken": "",
                    "_metaTimestamp": nowMs
                ], merge: true)
            }
            SentinelKeychain.remove("last_user_id")
            defaults.removeObject(forKey: "USER_ID")
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["sentinel_birthday_1000"])
            IOSSoundPlayer.shared.stop()
            IOSSoundPlayer.shared.stopBackgroundKeepAlive()
            IOSLocationService.shared.stopTracking()
            IOSLocationService.cancelComunaStatusNotifications()
            IOSLocationService.shared.stopComunaRegionMonitoring(clearPresence: true)
        case "setCentralOperatorMode":
            let active = (dict["active"] as? Bool) ?? false
            defaults.set(active, forKey: "IS_CENTRAL_ACTIVE")
            if active {
                IOSSoundPlayer.shared.stop()
                IOSSoundPlayer.shared.stopBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
                Messaging.messaging().subscribe(toTopic: "central_operador")
            } else {
                Messaging.messaging().unsubscribe(fromTopic: "central_operador")
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
            }
        case "setAirplaneMode":
            let active = (dict["active"] as? Bool) ?? false
            defaults.set(active, forKey: "MODO_AVION")
            if active {
                defaults.set("0-8", forKey: "USER_ESTADO")
                defaults.set("0", forKey: "USER_EN_SERVICIO")
                defaults.set("0-8", forKey: "LAST_SELF_STATUS_CHANGE")
                defaults.set(Date().timeIntervalSince1970 * 1000.0, forKey: "LAST_SELF_STATUS_TIME")
                IOSSoundPlayer.shared.stop()
                IOSSoundPlayer.shared.stopBackgroundKeepAlive()
                IOSLocationService.shared.stopTracking()
                IOSLocationService.cancelComunaStatusNotifications()
            } else {
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
            }
            AppDelegate.scheduleDailyReminders()
        case "markSelfStatusChange":
            let st = AppDelegate.stringFromAny(dict["status"]).uppercased()
            if !st.isEmpty {
                defaults.set(st, forKey: "USER_ESTADO")
                defaults.set(st, forKey: "LAST_SELF_STATUS_CHANGE")
                defaults.set(Date().timeIntervalSince1970 * 1000.0, forKey: "LAST_SELF_STATUS_TIME")
                if st != "0-9" {
                    defaults.set("0", forKey: "USER_EN_SERVICIO")
                    IOSLocationService.shared.stopTracking()
                }
                if let rawSess = defaults.string(forKey: "WEBSTORAGE_@sentinel_one_v3_user_session"),
                   let sessData = rawSess.data(using: .utf8),
                   var sessDict = (try? JSONSerialization.jsonObject(with: sessData)) as? [String: Any] {
                    sessDict["estado"] = st
                    if st == "0-8" { sessDict["enServicio"] = "0" }
                    if let updatedData = try? JSONSerialization.data(withJSONObject: sessDict),
                       let updatedStr = String(data: updatedData, encoding: .utf8) {
                        defaults.set(updatedStr, forKey: "WEBSTORAGE_@sentinel_one_v3_user_session")
                    }
                }
                Self.refreshBootUserScript(on: AppDelegate.sharedWebView)
                IOSLocationService.cancelComunaStatusNotifications()
                AppDelegate.scheduleDailyReminders()
                IOSSoundPlayer.shared.updateBackgroundKeepAlive()
                IOSLocationService.shared.updateStandbyKeepAlive()
            }
        case "syncComunaGeofenceConfig":
            let cfgDict = dict["config"] as? [String: Any]
            IOSLocationService.shared.updateComunaGeofenceConfig(cfgDict)
        case "syncCustomInstitutionTones":
            let manifestDict = dict["manifest"] as? [String: Any]
            IOSSoundPlayer.shared.syncCustomInstitutionTones(manifestDict)
        case "setComunaAutoAlertEnabled":
            let active = (dict["active"] as? Bool) ?? true
            IOSLocationService.shared.setComunaAutoAlertEnabled(active)
        case "syncStatusScheduleConfig":
            let cfgDict = dict["config"] as? [String: Any]
            AppDelegate.syncStatusScheduleConfig(cfgDict)
        case "acknowledgeDispatch":
            let dispatchId = AppDelegate.stringFromAny(dict["dispatchId"]).trimmingCharacters(in: .whitespacesAndNewlines)
            let declined = (dict["declined"] as? Bool) ?? false
            IOSSoundPlayer.shared.stop()
            if !dispatchId.isEmpty {
                var declinedSet = defaults.stringArray(forKey: "DECLINED_DISPATCH_IDS") ?? []
                var attendedSet = defaults.stringArray(forKey: "ATTENDED_DISPATCH_IDS") ?? []
                if dispatchId == "0" || dispatchId.uppercased() == "LIBRE" {
                    let prevSvc = (defaults.string(forKey: "USER_EN_SERVICIO") ?? "").replacingOccurrences(of: "-", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !prevSvc.isEmpty {
                        IOSSoundPlayer.shared.cancelRepeat(for: prevSvc)
                        attendedSet.removeAll { $0 == prevSvc }
                        declinedSet.removeAll { $0 == prevSvc }
                    }
                    defaults.set("0", forKey: "USER_EN_SERVICIO")
                    IOSLocationService.shared.stopTracking()
                } else if declined {
                    IOSSoundPlayer.shared.cancelRepeat(for: dispatchId)
                    if !declinedSet.contains(dispatchId) { declinedSet.append(dispatchId) }
                    attendedSet.removeAll { $0 == dispatchId }
                    defaults.set("-\(dispatchId)", forKey: "USER_EN_SERVICIO")
                    IOSLocationService.shared.stopTracking()
                } else {
                    IOSSoundPlayer.shared.cancelRepeat(for: dispatchId)
                    if !attendedSet.contains(dispatchId) { attendedSet.append(dispatchId) }
                    declinedSet.removeAll { $0 == dispatchId }
                    defaults.set(dispatchId, forKey: "USER_EN_SERVICIO")
                }
                defaults.set(declinedSet, forKey: "DECLINED_DISPATCH_IDS")
                defaults.set(attendedSet, forKey: "ATTENDED_DISPATCH_IDS")
            }
        case "showLocalNotification":
            let title = AppDelegate.stringFromAny(dict["title"], fallback: "🚨 ALERTA SENTINEL")
            let body = AppDelegate.stringFromAny(dict["body"])
            let soundName = AppDelegate.stringFromAny(dict["soundName"], fallback: "alertas")
            let fileName = IOSSoundPlayer.shared.resolveSoundFileName(for: soundName)
            let isSciOrEvac = title.contains("SCI") || title.contains("EVACUAC") || title.contains("SOS")
            if AppDelegate.isAppInForeground && !isSciOrEvac {
                IOSSoundPlayer.shared.vibrateEmergency()
            } else {
                IOSSoundPlayer.shared.play(nameOrClave: fileName, forceMaxVolume: true)
                if !AppDelegate.isAppInForeground {
                    IOSRealtimeService.shared.postLocalBanner(
                        id: "local_\(Int(Date().timeIntervalSince1970 * 1000))",
                        title: title,
                        body: body,
                        soundName: "\(fileName).mp3",
                        playDefaultIfNil: false,
                        userInfo: ["type": "SCI_ALERT"]
                    )
                }
            }
        case "setStatusBarLightAppearance":
            let isLight = (dict["isLight"] as? Bool) ?? (AppDelegate.stringFromAny(dict["isLight"]).lowercased() == "true")
            DispatchQueue.main.async {
                IOSStatusBarThemeStore.shared.isLightBackground = isLight
                AppDelegate.sharedWebView?.backgroundColor = isLight
                    ? UIColor(red: 248/255, green: 250/255, blue: 252/255, alpha: 1.0)
                    : UIColor(red: 6/255, green: 9/255, blue: 17/255, alpha: 1.0)
                for scene in UIApplication.shared.connectedScenes {
                    if let ws = scene as? UIWindowScene {
                        for win in ws.windows {
                            win.overrideUserInterfaceStyle = isLight ? .light : .dark
                            win.rootViewController?.setNeedsStatusBarAppearanceUpdate()
                        }
                    }
                }
            }
        case "switchEcosystemAppMode":
            let rawMode = AppDelegate.stringFromAny(dict["mode"], fallback: "ONE").uppercased()
            let sosKey = AppDelegate.stringFromAny(dict["sosKey"]).uppercased()
            let targetMode = (rawMode == "SOS" || rawMode.hasPrefix("SOS")) ? "SOS" : "ONE"
            defaults.set(targetMode, forKey: "APP_ECOSYSTEM_MODE")
            if !sosKey.isEmpty {
                defaults.set(sosKey, forKey: "WEBSTORAGE_sentinel_pending_sos_license")
            }
            DispatchQueue.main.async {
                guard let wv = AppDelegate.sharedWebView else { return }
                Self.refreshBootUserScript(on: wv)
                var urlStr = targetMode == "SOS"
                    ? "sentinel://appassets.androidplatform.net/sos/index.html"
                    : "sentinel://appassets.androidplatform.net/index.html"
                if targetMode == "SOS" && !sosKey.isEmpty,
                   let enc = sosKey.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                    urlStr += "?sosKey=\(enc)"
                }
                if let navUrl = URL(string: urlStr) {
                    wv.load(URLRequest(url: navUrl))
                }
            }
        case "requestSosPushTokens":
            if let cfg = dict["config"] as? [String: Any] {
                AppDelegate.configureDynamicFirebase(configDict: cfg)
            }
            IOSLocationService.shared.requestNotificationsPermission()
            let apnsHex = (AppDelegate.cachedApnsDeviceToken?.map { String(format: "%02x", $0) }.joined()
                ?? defaults.string(forKey: "APNS_DEVICE_TOKEN_HEX")
                ?? SentinelKeychain.get("apns_token_hex")
                ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let appVer = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "3.3.15"
            let activePid = FirebaseApp.app()?.options.projectID ?? ""
            let emitSosTokens: (String) -> Void = { fcmTok in
                DispatchQueue.main.async {
                    guard let wv = AppDelegate.sharedWebView else { return }
                    let safeFcm = fcmTok.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                    let safeApns = apnsHex.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                    let safeVer = appVer.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                    let safePid = activePid.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                    let js = """
                    (function() {
                        try {
                            window.__SENTINEL_PLATFORM__ = "ios";
                            window.__SENTINEL_APP_VERSION__ = "\(safeVer)";
                            window.__SENTINEL_APNS_TOKEN__ = "\(safeApns)";
                            window.__SENTINEL_FCM_TOKEN__ = "\(safeFcm)";
                            window.dispatchEvent(new CustomEvent('sentinelNativePushTokens', {
                                detail: { tokenFcm: "\(safeFcm)", apnsToken: "\(safeApns)", platform: "ios", appVersion: "\(safeVer)", fcmProjectId: "\(safePid)" }
                            }));
                        } catch (e) {}
                    })();
                    """
                    wv.evaluateJavaScript(js, completionHandler: nil)
                }
            }
            if FirebaseApp.app() != nil {
                if let apnsData = AppDelegate.cachedApnsDeviceToken {
                    Messaging.messaging().apnsToken = apnsData
                }
                Messaging.messaging().token { tok, _ in
                    emitSosTokens(tok ?? (defaults.string(forKey: "FCM_TOKEN") ?? ""))
                }
            } else {
                emitSosTokens(defaults.string(forKey: "FCM_TOKEN") ?? "")
            }
        case "playEvacuationAlarm":
            IOSSoundPlayer.shared.playEvacuationLoop()
        case "startSosEvacuationAlarm":
            IOSSoundPlayer.shared.playEvacuationLoop(ignoreGuards: true)
        case "stopEvacuationAlarm", "stopSosEvacuationAlarm":
            IOSSoundPlayer.shared.stop()
        case "playSound":
            let soundName = (dict["soundName"] as? String) ?? "despacho"
            let forceMax = (dict["forceMaxVolume"] as? Bool) ?? true
            let upperS = soundName.uppercased()
            let isAlertMsg = upperS.contains("ALERTA") || upperS.contains("IMPORTANTE") || upperS.contains("EVACUAC")
            if AppDelegate.isAppInForeground && !isAlertMsg {
                IOSSoundPlayer.shared.vibrateEmergency()
            } else if upperS.contains("EVACUAC") {
                IOSSoundPlayer.shared.playEvacuationLoop()
            } else {
                IOSSoundPlayer.shared.play(nameOrClave: soundName, forceMaxVolume: forceMax)
            }
        case "stopSound":
            IOSSoundPlayer.shared.stop()
        case "requestOneShotGps":
            IOSLocationService.shared.requestOneShotGps()
        case "startDispatchRequestGps":
            IOSLocationService.shared.startDispatchRequestGps()
        case "stopDispatchRequestGps":
            IOSLocationService.shared.stopDispatchRequestGps()
        case "vibrate":
            IOSSoundPlayer.shared.vibrateEmergency()
        case "syncStorageCache":
            if let key = dict["key"] as? String, !key.isEmpty {
                if let val = dict["value"] as? String, !val.isEmpty {
                    defaults.set(val, forKey: "WEBSTORAGE_\(key)")
                } else {
                    defaults.removeObject(forKey: "WEBSTORAGE_\(key)")
                }
                Self.refreshBootUserScript(on: AppDelegate.sharedWebView)
            }
        case "syncUserBirthdate":
            let uid = AppDelegate.stringFromAny(dict["userId"])
            let day = (dict["day"] as? Int) ?? (dict["day"] as? NSNumber)?.intValue ?? 0
            let month = (dict["month"] as? Int) ?? (dict["month"] as? NSNumber)?.intValue ?? 0
            let shortName = AppDelegate.stringFromAny(dict["shortName"], fallback: "Bombero")
            let corpsTitle = AppDelegate.stringFromAny(dict["corpsTitle"], fallback: "Cuerpo de Bomberos")
            if !uid.isEmpty && (1...31).contains(day) && (1...12).contains(month) {
                defaults.set(day, forKey: "USER_BIRTH_DAY_\(uid)")
                defaults.set(month, forKey: "USER_BIRTH_MONTH_\(uid)")
                defaults.set(shortName, forKey: "USER_BIRTH_SHORT_NAME_\(uid)")
                defaults.set(corpsTitle, forKey: "USER_BIRTH_CORPS_TITLE_\(uid)")
                AppDelegate.scheduleBirthdayReminder()
            }
        case "cacheInstitutionLogo":
            if let rawUrl = dict["url"] as? String {
                let cleanSrc = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
                if let url = URL(string: cleanSrc) {
                    URLSession.shared.dataTask(with: url) { data, response, error in
                        guard let data = data, !data.isEmpty, error == nil else { return }
                        let mime = response?.mimeType ?? "image/png"
                        let b64 = data.base64EncodedString()
                        let dataUri = "data:\(mime);base64,\(b64)"
                        if let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
                            let logoFile = docsDir.appendingPathComponent("sentinel_client_logo.b64")
                            try? dataUri.write(to: logoFile, atomically: true, encoding: .utf8)
                        }
                        UserDefaults.standard.set(dataUri, forKey: "WEBSTORAGE_@sentinel_one_v3_logo_data_uri")
                        UserDefaults.standard.set(cleanSrc, forKey: "WEBSTORAGE_@sentinel_one_v3_logo_source_url")
                        UserDefaults.standard.set(dataUri, forKey: "WEBSTORAGE_sentinel_med_v3_logo_data_uri")
                        UserDefaults.standard.set(cleanSrc, forKey: "WEBSTORAGE_sentinel_med_v3_logo_data_uri_src")
                        UserDefaults.standard.set(dataUri, forKey: "WEBSTORAGE_sentinel_sos_v3_logo_data_uri")
                        UserDefaults.standard.set(cleanSrc, forKey: "WEBSTORAGE_sentinel_sos_v3_logo_data_uri_src")
                        DispatchQueue.main.async {
                            guard let wv = AppDelegate.sharedWebView else { return }
                            Self.refreshBootUserScript(on: wv)
                            let escaped = dataUri.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                            let escapedSrc = cleanSrc.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                            let js = """
                            (function() {
                                try {
                                    var uri = "\(escaped)";
                                    var src = "\(escapedSrc)";
                                    if (window.localStorage) {
                                        window.localStorage.setItem('@sentinel_one_v3_logo_data_uri', uri);
                                        window.localStorage.setItem('@sentinel_one_v3_logo_source_url', src);
                                        window.localStorage.setItem('sentinel_med_v3_logo_data_uri', uri);
                                        window.localStorage.setItem('sentinel_med_v3_logo_data_uri_src', src);
                                        window.localStorage.setItem('sentinel_sos_v3_logo_data_uri', uri);
                                        window.localStorage.setItem('sentinel_sos_v3_logo_data_uri_src', src);
                                    }
                                    window.dispatchEvent(new CustomEvent('sentinelNativeLogoCached', { detail: { dataUri: uri, sourceUrl: src } }));
                                } catch (e) {}
                            })();
                            """
                            wv.evaluateJavaScript(js, completionHandler: nil)
                        }
                    }.resume()
                }
            }
        case "printDocument":
            let jobTitle = AppDelegate.stringFromAny(dict["title"], fallback: "SENTINEL_MED_Documento")
            let htmlContent = AppDelegate.stringFromAny(dict["htmlContent"])
            DispatchQueue.main.async {
                if !htmlContent.isEmpty {
                    SentinelPdfExportController.exportAndPresent(title: jobTitle, htmlContent: htmlContent)
                } else {
                    guard let wv = AppDelegate.sharedWebView else { return }
                    let printInfo = UIPrintInfo(dictionary: nil)
                    printInfo.jobName = jobTitle
                    printInfo.outputType = .general
                    let printController = UIPrintInteractionController.shared
                    printController.printInfo = printInfo
                    printController.printFormatter = wv.viewPrintFormatter()
                    printController.present(animated: true, completionHandler: nil)
                }
            }
        default:
            break
        }
    }
}

final class SentinelPdfExportController: NSObject, WKNavigationDelegate {
    private static var activeExporter: SentinelPdfExportController?
    private var renderWebView: WKWebView?
    private var documentTitle: String = "SENTINEL_MED_Documento"
    private var didFinishLoad: Bool = false

    static func exportAndPresent(title: String, htmlContent: String) {
        activeExporter?.cleanup()
        let exporter = SentinelPdfExportController()
        exporter.documentTitle = title
        activeExporter = exporter
        exporter.start(htmlContent: htmlContent)
    }

    private static func findKeyWindow() -> UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let keyWin = scenes.flatMap({ $0.windows }).first(where: { $0.isKeyWindow }) {
            return keyWin
        }
        return scenes.flatMap({ $0.windows }).first
    }

    private static func topMostViewController() -> UIViewController? {
        guard var top = findKeyWindow()?.rootViewController else { return nil }
        while let presented = top.presentedViewController {
            top = presented
        }
        return top
    }

    private func cleanup() {
        renderWebView?.navigationDelegate = nil
        renderWebView?.removeFromSuperview()
        renderWebView = nil
    }

    private func start(htmlContent: String) {
        let cfg = WKWebViewConfiguration()
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 794, height: 1028), configuration: cfg)
        wv.navigationDelegate = self
        wv.isOpaque = true
        wv.backgroundColor = .white
        wv.scrollView.backgroundColor = .white
        wv.isUserInteractionEnabled = false
        if let keyWin = Self.findKeyWindow() {
            // Insertar detrás de la vista principal para que WebKit rasterice el 100% de celdas/tablas/fondos sin parpadeo visual
            keyWin.insertSubview(wv, at: 0)
        }
        self.renderWebView = wv
        wv.loadHTMLString(htmlContent, baseURL: URL(string: "https://sistemasentinel.cl/"))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !didFinishLoad else { return }
        didFinishLoad = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            self?.measureAndCapturePdf(webView: webView)
        }
    }

    private func measureAndCapturePdf(webView: WKWebView) {
        let heightJs = "Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement ? document.documentElement.scrollHeight : 0)"
        webView.evaluateJavaScript(heightJs) { [weak self] val, _ in
            guard let self = self else { return }
            let rawHeight: Double
            if let d = val as? Double {
                rawHeight = d
            } else if let n = val as? NSNumber {
                rawHeight = n.doubleValue
            } else {
                rawHeight = 1028.0
            }
            let totalHeight = max(650.0, CGFloat(rawHeight) + 20.0)
            webView.frame = CGRect(x: 0, y: 0, width: 794.0, height: totalHeight)
            webView.setNeedsLayout()
            webView.layoutIfNeeded()

            DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) { [weak self] in
                self?.captureLetterSlices(webView: webView, totalHeight: totalHeight)
            }
        }
    }

    private func captureLetterSlices(webView: WKWebView, totalHeight: CGFloat) {
        let sliceHeight: CGFloat = 1027.5
        let pageCount = max(1, Int(ceil((totalHeight - 8.0) / sliceHeight)))
        var slices: [Data] = []

        func nextSlice(_ idx: Int) {
            if idx >= pageCount {
                self.presentGeneratedPdf(slices: slices)
                return
            }
            let pdfCfg = WKPDFConfiguration()
            pdfCfg.rect = CGRect(x: 0, y: CGFloat(idx) * sliceHeight, width: 794.0, height: sliceHeight)
            webView.createPDF(configuration: pdfCfg) { result in
                if case .success(let data) = result, !data.isEmpty {
                    slices.append(data)
                }
                nextSlice(idx + 1)
            }
        }

        nextSlice(0)
    }

    private func presentGeneratedPdf(slices: [Data]) {
        cleanup()
        guard !slices.isEmpty else {
            Self.activeExporter = nil
            return
        }

        let letterBounds = CGRect(x: 0, y: 0, width: 612, height: 792)
        let renderer = UIGraphicsPDFRenderer(bounds: letterBounds)
        let combinedData = renderer.pdfData { ctx in
            for sliceData in slices {
                guard let provider = CGDataProvider(data: sliceData as CFData),
                      let doc = CGPDFDocument(provider),
                      let page = doc.page(at: 1) else { continue }
                ctx.beginPage()
                let cg = ctx.cgContext
                cg.saveGState()
                let box = page.getBoxRect(.mediaBox)
                let sx = letterBounds.width / max(1.0, box.width)
                let sy = letterBounds.height / max(1.0, box.height)
                cg.translateBy(x: 0, y: letterBounds.height)
                cg.scaleBy(x: sx, y: -sy)
                cg.translateBy(x: -box.origin.x, y: -box.origin.y)
                cg.drawPDFPage(page)
                cg.restoreGState()
            }
        }

        let finalPdfData = combinedData.isEmpty ? slices[0] : combinedData
        let sanitizedName = documentTitle
            .replacingOccurrences(of: "[^A-Za-z0-9_-]", with: "_", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        let fileName = (sanitizedName.isEmpty ? "SENTINEL_MED_Documento" : sanitizedName) + ".pdf"
        let fileUrl = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)

        do {
            try finalPdfData.write(to: fileUrl, options: .atomic)
        } catch {
            Self.activeExporter = nil
            return
        }

        guard let topVC = Self.topMostViewController() else {
            Self.activeExporter = nil
            return
        }

        let activityVC = UIActivityViewController(activityItems: [fileUrl], applicationActivities: nil)
        if let pop = activityVC.popoverPresentationController {
            pop.sourceView = topVC.view
            pop.sourceRect = CGRect(x: topVC.view.bounds.midX, y: 64, width: 1, height: 1)
            pop.permittedArrowDirections = .any
        }
        activityVC.completionWithItemsHandler = { _, _, _, _ in
            Self.activeExporter = nil
        }
        topVC.present(activityVC, animated: true, completion: nil)
    }
}

final class SentinelLocalAssetSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: "SentinelAsset", code: 400))
            return
        }
        var relPath = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if relPath.isEmpty { relPath = "index.html" }

        let wwwUrl = Bundle.main.resourceURL?.appendingPathComponent("Resources/www", isDirectory: true)
            ?? Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true)
            ?? Bundle.main.bundleURL.appendingPathComponent("www", isDirectory: true)
        var targetFile = wwwUrl.appendingPathComponent(relPath)

        // Si pide /_expo/ o /expo_bundle/, soportar ambos nombres de carpeta de forma transparente
        if !FileManager.default.fileExists(atPath: targetFile.path) {
            let swappedPath: String
            if relPath.hasPrefix("_expo/") {
                swappedPath = "expo_bundle/" + String(relPath.dropFirst("_expo/".count))
            } else if relPath.hasPrefix("expo_bundle/") {
                swappedPath = "_expo/" + String(relPath.dropFirst("expo_bundle/".count))
            } else {
                swappedPath = relPath
            }
            let swappedCandidate = wwwUrl.appendingPathComponent(swappedPath)
            if FileManager.default.fileExists(atPath: swappedCandidate.path) {
                targetFile = swappedCandidate
            }
        }

        if !FileManager.default.fileExists(atPath: targetFile.path) {
            let altWww = Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true)
            if let altFile = altWww?.appendingPathComponent(relPath),
               FileManager.default.fileExists(atPath: altFile.path) {
                targetFile = altFile
            }
        }

        if !FileManager.default.fileExists(atPath: targetFile.path) {
            let alt = relPath.replacingOccurrences(of: "assets/assets/", with: "assets/")
            let altFile = wwwUrl.appendingPathComponent(alt)
            if FileManager.default.fileExists(atPath: altFile.path) {
                targetFile = altFile
            } else if let rootAlt = Bundle.main.resourceURL?.appendingPathComponent(relPath),
                      FileManager.default.fileExists(atPath: rootAlt.path) {
                targetFile = rootAlt
            }
        }

        // Si aún no existe el archivo JS con hash exacto (por ejemplo tras actualización de versión), buscar cualquier index-*.js en expo_bundle/static/js/web/
        if !FileManager.default.fileExists(atPath: targetFile.path) && relPath.hasSuffix(".js") && (relPath.contains("expo_bundle/") || relPath.contains("_expo/")) {
            let candidateDirs = [
                wwwUrl.appendingPathComponent("expo_bundle/static/js/web", isDirectory: true),
                wwwUrl.appendingPathComponent("_expo/static/js/web", isDirectory: true)
            ]
            for dir in candidateDirs {
                if let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil),
                   let firstJs = files.first(where: { $0.lastPathComponent.hasPrefix("index-") && $0.pathExtension.lowercased() == "js" }) {
                    targetFile = firstJs
                    break
                }
            }
        }

        guard let data = try? Data(contentsOf: targetFile) else {
            urlSchemeTask.didFailWithError(NSError(domain: "SentinelAsset", code: 404))
            return
        }

        let ext = targetFile.pathExtension.lowercased()
        let mime: String
        switch ext {
        case "html": mime = "text/html"
        case "js", "mjs": mime = "application/javascript"
        case "css": mime = "text/css"
        case "json": mime = "application/json"
        case "png": mime = "image/png"
        case "jpg", "jpeg": mime = "image/jpeg"
        case "gif": mime = "image/gif"
        case "svg": mime = "image/svg+xml"
        case "ico": mime = "image/x-icon"
        case "mp3": mime = "audio/mpeg"
        case "wav": mime = "audio/wav"
        case "mp4": mime = "video/mp4"
        case "webm": mime = "video/webm"
        case "ttf": mime = "font/ttf"
        case "woff": mime = "font/woff"
        case "woff2": mime = "font/woff2"
        default: mime = "application/octet-stream"
        }

        if let rangeHeader = urlSchemeTask.request.value(forHTTPHeaderField: "Range"),
           rangeHeader.hasPrefix("bytes="),
           data.count > 0 {
            let spec = String(rangeHeader.dropFirst("bytes=".count))
            let parts = spec.split(separator: "-", omittingEmptySubsequences: false)
            let start = Int(parts.first ?? "") ?? 0
            let requestedEnd = (parts.count > 1 && !parts[1].isEmpty) ? (Int(parts[1]) ?? (data.count - 1)) : (data.count - 1)
            let clampedStart = max(0, min(start, data.count - 1))
            let clampedEnd = max(clampedStart, min(requestedEnd, data.count - 1))
            let slice = data.subdata(in: clampedStart..<(clampedEnd + 1))
            let partialResponse = HTTPURLResponse(
                url: url,
                statusCode: 206,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": mime,
                    "Content-Length": "\(slice.count)",
                    "Content-Range": "bytes \(clampedStart)-\(clampedEnd)/\(data.count)",
                    "Accept-Ranges": "bytes",
                    "Access-Control-Allow-Origin": "*"
                ]
            )!
            urlSchemeTask.didReceive(partialResponse)
            urlSchemeTask.didReceive(slice)
            urlSchemeTask.didFinish()
            return
        }

        let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mime,
                "Content-Length": "\(data.count)",
                "Accept-Ranges": "bytes",
                "Access-Control-Allow-Origin": "*"
            ]
        )!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

struct SentinelWebViewContainer: UIViewRepresentable {
    private let bridge = SentinelWebBridge()
    private let schemeHandler = SentinelLocalAssetSchemeHandler()

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(bridge, name: "iOSApp")
        config.setURLSchemeHandler(schemeHandler, forURLScheme: "sentinel")

        // Pre-inyectar plataforma iOS y restaurar caché nativo en window.localStorage antes de que arranque React
        let defaults = UserDefaults.standard
        let storageKeys = [
            "@sentinel_one_v3_license_cache",
            "@sentinel_one_v3_logo_data_uri",
            "@sentinel_one_v3_logo_source_url",
            "@sentinel_one_v3_user_session",
            "@sentinel_one_v3_user_prefs",
            "@sentinel_one_location_disclosed_v3",
            "@sentinel_one_intro_video_seen_v3",
            "@sentinel_one_guided_tour_seen_v3",
            "@sentinel_one_whats_new_autoconfig_v2",
            "@sentinel_one_v3_status_schedule",
            "@sentinel_one_v3_status_schedule_slots",
            "sentinel_med_v3_logo_data_uri",
            "sentinel_med_v3_logo_data_uri_src",
            "sentinel_sos_v3_license_cache",
            "sentinel_sos_v3_logo_data_uri",
            "sentinel_sos_v3_logo_data_uri_src",
            "sentinel_sos_v3_user_session",
            "sentinel_sos_theme_mode",
            "sentinel_sos_v3_last_silent_sync_ts",
            "sentinel_sos_v3_tenants_dir_v1",
            "sentinel_sos_v3_comuna_phones_v1",
            "sentinel_sos_v3_comuna_cfg_cache",
            "sentinel_sos_v3_comuna_ctx_cache_v1",
            "sentinel_sos_v3_reports_cache_v1",
            "sentinel_sos_v3_alerts_cache_v1",
            "@sentinel_sos_disclosed_v3",
            "sentinel_pending_sos_license"
        ]
        var storageMap: [String: String] = [:]
        for k in storageKeys {
            if let val = defaults.string(forKey: "WEBSTORAGE_\(k)"), !val.isEmpty {
                storageMap[k] = val
            }
        }
        if storageMap["@sentinel_one_v3_logo_data_uri"] == nil {
            if let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
                let logoFile = docsDir.appendingPathComponent("sentinel_client_logo.b64")
                if let savedLogo = try? String(contentsOf: logoFile, encoding: .utf8),
                   savedLogo.hasPrefix("data:") {
                    storageMap["@sentinel_one_v3_logo_data_uri"] = savedLogo
                    storageMap["sentinel_med_v3_logo_data_uri"] = savedLogo
                    storageMap["sentinel_sos_v3_logo_data_uri"] = savedLogo
                }
            }
        }
        let syncPerms = IOSLocationService.shared.currentSynchronousPerms()
        if !syncPerms.locNotDetermined && !syncPerms.notifNotDetermined {
            storageMap["@sentinel_one_location_disclosed_v3"] = "true"
            defaults.set("true", forKey: "WEBSTORAGE_@sentinel_one_location_disclosed_v3")
        }
        let storageJson: String
        if let jsonData = try? JSONSerialization.data(withJSONObject: storageMap),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            storageJson = jsonStr
        } else {
            storageJson = "{}"
        }

        let hwId = SentinelKeychain.getOrCreateDeviceId()
        let apnsHex = AppDelegate.cachedApnsDeviceToken?.map { String(format: "%02x", $0) }.joined()
            ?? defaults.string(forKey: "APNS_DEVICE_TOKEN_HEX")
            ?? SentinelKeychain.get("apns_token_hex")
            ?? ""
        let lastKeychainPid = SentinelKeychain.get("last_project_id") ?? ""
        let lastKeychainUid = SentinelKeychain.get("last_user_id") ?? ""
        let lastSessionStr = (!lastKeychainPid.isEmpty && !lastKeychainUid.isEmpty) ? "\(lastKeychainPid):\(lastKeychainUid)" : ""
        let safeInsets = SentinelWebBridge.currentSafeInsets()
        let appVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "3.3.11"

        let bootJs = """
        (function() {
            try {
                window.__SENTINEL_PLATFORM__ = 'ios';
                window.__SENTINEL_APP_VERSION__ = "\(appVer)";
                window.__SENTINEL_HW_DEVICE_ID__ = "\(hwId)";
                window.__SENTINEL_APNS_TOKEN__ = "\(apnsHex)";
                window.__SENTINEL_KEYCHAIN_LAST_SESSION__ = "\(lastSessionStr)";
                window.__SENTINEL_SAFE_INSETS__ = { top: \(safeInsets.top), bottom: \(safeInsets.bottom) };
                window.__SENTINEL_IOS_PERMS__ = {
                    fineLocation: \(syncPerms.fine ? "true" : "false"),
                    backgroundLocation: \(syncPerms.bg ? "true" : "false"),
                    overlay: true,
                    batteryUnrestricted: true,
                    notifications: \(syncPerms.notif ? "true" : "false"),
                    locNotDetermined: \(syncPerms.locNotDetermined ? "true" : "false"),
                    notifNotDetermined: \(syncPerms.notifNotDetermined ? "true" : "false")
                };
                var restored = \(storageJson);
                if (window.localStorage && restored) {
                    Object.keys(restored).forEach(function(k) {
                        if (!window.localStorage.getItem(k) && restored[k]) {
                            window.localStorage.setItem(k, restored[k]);
                        }
                    });
                }
            } catch (e) {}
        })();
        """
        let userScript = WKUserScript(source: bootJs, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(userScript)

        let hideScrollbarsJs = """
        (function() {
            try {
                if (document && document.head && !document.getElementById('sentinel-global-no-scrollbars')) {
                    var st = document.createElement('style');
                    st.id = 'sentinel-global-no-scrollbars';
                    st.textContent = '* { scrollbar-width: none !important; -ms-overflow-style: none !important; } *::-webkit-scrollbar { width: 0px !important; height: 0px !important; display: none !important; background: transparent !important; }';
                    document.head.appendChild(st);
                }
            } catch (e) {}
        })();
        """
        let noScrollbarsScript = WKUserScript(source: hideScrollbarsJs, injectionTime: .atDocumentEnd, forMainFrameOnly: false)
        config.userContentController.addUserScript(noScrollbarsScript)

        let wv = WKWebView(frame: .zero, configuration: config)
        wv.navigationDelegate = bridge
        wv.isOpaque = false
        var initialIosBg = UIColor(red: 6/255, green: 9/255, blue: 17/255, alpha: 1.0)
        var initialIosLight = false
        let savedEcoForTheme = (UserDefaults.standard.string(forKey: "APP_ECOSYSTEM_MODE") ?? "ONE").uppercased()
        if savedEcoForTheme == "ONE",
           let sessStr = storageMap["@sentinel_one_v3_user_session"],
           !sessStr.isEmpty,
           let prefsRaw = storageMap["@sentinel_one_v3_user_prefs"],
           let prefsData = prefsRaw.data(using: .utf8),
           let prefsObj = (try? JSONSerialization.jsonObject(with: prefsData)) as? [String: Any] {
            let isPink = (prefsObj["isPinkMode"] as? Bool) ?? false
            let isDark = (prefsObj["isDarkMode"] as? Bool) ?? true
            if isPink {
                initialIosBg = UIColor(red: 29/255, green: 6/255, blue: 23/255, alpha: 1.0)
            } else if !isDark {
                initialIosBg = UIColor(red: 248/255, green: 250/255, blue: 252/255, alpha: 1.0)
                initialIosLight = true
            }
        } else if savedEcoForTheme == "SOS",
                  let sosSess = storageMap["sentinel_sos_v3_user_session"],
                  !sosSess.isEmpty {
            let sosTheme = (storageMap["sentinel_sos_theme_mode"] ?? "dark").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if sosTheme == "pink" {
                initialIosBg = UIColor(red: 29/255, green: 6/255, blue: 23/255, alpha: 1.0)
            } else if sosTheme == "light" {
                initialIosBg = UIColor(red: 248/255, green: 250/255, blue: 252/255, alpha: 1.0)
                initialIosLight = true
            }
        }
        IOSStatusBarThemeStore.shared.isLightBackground = initialIosLight
        wv.backgroundColor = initialIosBg
        wv.scrollView.bounces = false
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.scrollView.showsVerticalScrollIndicator = false
        wv.scrollView.showsHorizontalScrollIndicator = false

        AppDelegate.sharedWebView = wv

        let savedEcoMode = (UserDefaults.standard.string(forKey: "APP_ECOSYSTEM_MODE") ?? "ONE").uppercased()
        let initialPath = savedEcoMode == "SOS" ? "sos/index.html" : "index.html"
        if let startUrl = URL(string: "sentinel://appassets.androidplatform.net/\(initialPath)") {
            wv.load(URLRequest(url: startUrl))
        } else if let indexUrl = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "www") {
            wv.loadFileURL(indexUrl, allowingReadAccessTo: indexUrl.deletingLastPathComponent())
        }
        IOSLocationService.shared.syncPermissionsToWebView()
        SentinelWebBridge.syncSafeInsetsToWebView(wv)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            IOSLocationService.shared.syncPermissionsToWebView()
            SentinelWebBridge.syncSafeInsetsToWebView(wv)
            IOSSoundPlayer.shared.prepareVolumeViewInWindow()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            IOSLocationService.shared.syncPermissionsToWebView()
            SentinelWebBridge.syncSafeInsetsToWebView(wv)
            IOSSoundPlayer.shared.prepareVolumeViewInWindow()
        }
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

final class IOSStatusBarThemeStore: ObservableObject {
    static let shared = IOSStatusBarThemeStore()
    @Published var isLightBackground: Bool = false
}

@main
struct SisBomApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var statusBarTheme = IOSStatusBarThemeStore.shared

    var body: some Scene {
        WindowGroup {
            SentinelWebViewContainer()
                .ignoresSafeArea()
                .preferredColorScheme(statusBarTheme.isLightBackground ? .light : .dark)
        }
    }
}
