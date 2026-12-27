package com.sisbom.misisbom

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.Granularity
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.SetOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

data class NavGpsFixData(
    val lat: Double,
    val lng: Double,
    val speedKmH: Float,
    val heading: Float,
    val accuracy: Float,
    val timestamp: Long
)

class NavGpsTrackingService : Service(), LocationListener {

    private var fusedLocationClient: FusedLocationProviderClient? = null
    private var locationCallback: LocationCallback? = null
    private var locationManager: LocationManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: android.net.wifi.WifiManager.WifiLock? = null

    private var lastSentLat = 0.0
    private var lastSentLng = 0.0
    private var lastRtdbSentTime = 0L
    private var vehicleWakeListener: ListenerRegistration? = null
    private var dispatchesWakeListener: ListenerRegistration? = null
    private var bitacoraWakeListener: ListenerRegistration? = null
    private var connectivityManager: android.net.ConnectivityManager? = null
    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null
    private val reconnectHandler = android.os.Handler(Looper.getMainLooper())
    private var lastWokenDispatchKey = ""
    private var lastWokenBitacoraKey = ""
    private var lastWokenVehicleEnServicio = "0"
    private var lastTriggeredEvacKey = ""
    private var activeWatcherSignature = ""
    private val syncBgExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    @Volatile private var lastPushedVehJson = ""
    @Volatile private var lastPushedDespJson = ""
    @Volatile private var lastPushedBitJson = ""
    private var lastWebViewGpsPushMs = 0L
    private var wasStationaryOnLastPush = false
    private var lastValidMovementHeading = 0f

    // Grabador interno local de Ruta GPS + Velocidad por Salida (6-0 -> 6-8, $0 costo en nube hasta dar 6-8)
    private val tripRecorderLock = Any()
    private var activeTripSalidaId = ""
    private var activeTripCarro = ""
    private var activeTripServicioId = ""
    private var activeTripClave = ""
    private var activeTripLugar = ""
    private var activeTripBaseEpochMs = 0L
    private var activeTripHas60 = false
    private val activeTripPoints = ArrayList<String>()
    private var lastTripPtLat = 0.0
    private var lastTripPtLng = 0.0
    private var lastTripPtTimeMs = 0L
    private var lastTripPtSpeedKmh = -1
    private var lastTripPtHeading = 0f
    private var activeTripMaxSpeedKmh = 0
    private var activeTripMovingSpeedSum = 0L
    private var activeTripMovingSpeedCount = 0
    private var activeTripTotalMeters = 0.0
    private var lastActiveTripDiskFlushMs = 0L
    @Volatile private var isFlushingPendingTraces = false

    companion object {
        private const val NOTIFICATION_ID = 8844
        private const val CHANNEL_ID = "sisbom_car_gps"
        private const val UPDATE_INTERVAL_MS = 50L
        private const val MIN_DISTANCE_M = 0f

        @Volatile
        var isServiceRunning = false
        var currentLat = 0.0
        var currentLng = 0.0
        var currentSpeedKmH = 0f
        var currentHeading = 0f

        @Volatile
        var onNativeGpsFixListener: ((NavGpsFixData) -> Unit)? = null

        fun startService(context: Context) {
            try {
                if (MainActivity.getEcosystemAppMode(context) != "NAV") return
                val hasFine = ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                val hasCoarse = ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                if (!hasFine && !hasCoarse) return
                if (!MainActivity.isAppInForeground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val hasBg = ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
                    if (!hasBg) return
                }

                val intent = Intent(context, NavGpsTrackingService::class.java)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ContextCompat.startForegroundService(context, intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Throwable) {}
        }

        fun stopService(context: Context) {
            try {
                context.stopService(Intent(context, NavGpsTrackingService::class.java))
            } catch (_: Exception) {}
        }
    }

    override fun onCreate() {
        super.onCreate()
        if (MainActivity.getEcosystemAppMode(this) != "NAV") {
            stopSelf()
            return
        }
        isServiceRunning = true

        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SisBomCar:NavGpsWakeLock")?.apply {
                setReferenceCounted(false)
                acquire(24 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {}

        try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? android.net.wifi.WifiManager
            @Suppress("DEPRECATION")
            wifiLock = wm?.createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "SisBomCar:NavWifiLock")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {}

        try {
            createNotificationChannel()
            val notification = buildForegroundNotification("SENTINEL NAV Activo", "Monitoreo GPS continuo de Carro Bomba")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (t: Throwable) {
            android.util.Log.w("NavGpsService", "No se pudo iniciar ForegroundService NAV: ${t.message}")
            isServiceRunning = false
            try { stopSelf() } catch (_: Throwable) {}
            return
        }

        loadPersistedActiveTripFromDisk()
        startLocationUpdates()
        startNativeDispatchWakeWatcher()
        registerCellularAndWifiNetworkMonitor()
        startEdanMonitorBridge()
        syncBgExecutor.execute { flushPendingTripTracesToFirestore() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (MainActivity.getEcosystemAppMode(this) != "NAV") {
            try { stopSelf() } catch (_: Throwable) {}
            return START_NOT_STICKY
        }
        try {
            val notification = buildForegroundNotification("SENTINEL NAV Activo", "Monitoreo GPS continuo de Carro Bomba")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (t: Throwable) {
            android.util.Log.w("NavGpsService", "Error en onStartCommand NAV: ${t.message}")
            isServiceRunning = false
            try { stopSelf() } catch (_: Throwable) {}
            return START_NOT_STICKY
        }
        startNativeDispatchWakeWatcher()
        startEdanMonitorBridge()
        if (intent?.action == "ACTION_FORCE_UPDATE") {
            sendForceUpdate()
        }
        return START_STICKY
    }

    private fun handleNavForegroundTimeout(startId: Int, fgsType: Int) {
        android.util.Log.w("NavGpsService", "onTimeout NAV (startId=$startId, fgsType=$fgsType)")
        isServiceRunning = false
        try {
            locationCallback?.let { fusedLocationClient?.removeLocationUpdates(it) }
            locationManager?.removeUpdates(gpsListener)
            locationManager?.removeUpdates(networkListener)
            locationManager?.removeUpdates(this)
        } catch (_: Throwable) {}
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Throwable) {}
        try { stopSelf(startId) } catch (_: Throwable) {
            try { stopSelf() } catch (_: Throwable) {}
        }
    }

    override fun onTimeout(startId: Int) {
        handleNavForegroundTimeout(startId, 0)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        handleNavForegroundTimeout(startId, fgsType)
    }

    private var hadNetworkInternet = true
    private var lastNetworkReconnectNotifyMs = 0L

    private fun registerCellularAndWifiNetworkMonitor() {
        try {
            val cm = applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return
            connectivityManager = cm
            val cb = object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) {
                    val now = System.currentTimeMillis()
                    val shouldNotify = !hadNetworkInternet || (now - lastNetworkReconnectNotifyMs > 60_000L)
                    hadNetworkInternet = true
                    reconnectHandler.post {
                        try { MainActivity.getActiveRtdb(applicationContext)?.goOnline() } catch (_: Exception) {}
                        try { MainActivity.getActiveFirestore(applicationContext).enableNetwork() } catch (_: Exception) {}
                        startNativeDispatchWakeWatcher(forceRestart = false)
                        if (shouldNotify) {
                            lastNetworkReconnectNotifyMs = now
                            MainActivity.notifyNavWebViewNetworkReconnected()
                        }
                        sendForceUpdate()
                        syncBgExecutor.execute { flushPendingTripTracesToFirestore() }
                    }
                }

                override fun onLost(network: android.net.Network) {
                    hadNetworkInternet = false
                }
            }
            networkCallback = cb
            cm.registerDefaultNetworkCallback(cb)
        } catch (_: Exception) {}
    }

    private fun scheduleNativeWakeWatcherRetry() {
        activeWatcherSignature = ""
        reconnectHandler.removeCallbacksAndMessages("NAV_WAKE_RETRY")
        reconnectHandler.postAtTime(
            { startNativeDispatchWakeWatcher(forceRestart = true) },
            "NAV_WAKE_RETRY",
            android.os.SystemClock.uptimeMillis() + 4000L
        )
    }

    private fun ensureNavFirebaseAuthenticated(onReady: () -> Unit) {
        try {
            val auth = MainActivity.getActiveAuth(applicationContext)
            val cur = auth.currentUser
            if (cur != null && !cur.isAnonymous) {
                onReady()
                return
            }
            val prefs = getSharedPreferences("SisBomCarPrefs", Context.MODE_PRIVATE)
            val storedId = (prefs.getString("auth_comandante_id", "") ?: "").trim()
            val storedPass = (prefs.getString("auth_comandante_pass", "") ?: "").trim()
            if (storedId.isNotEmpty() && storedPass.isNotEmpty()) {
                val email = if (storedId.contains("@")) storedId else "$storedId@sisbom.com"
                val cleanRawPass = storedPass.removeSuffix("_secure_sisbom")
                val securePass = "${cleanRawPass}_secure_sisbom"
                auth.signInWithEmailAndPassword(email, securePass)
                    .addOnSuccessListener { onReady() }
                    .addOnFailureListener {
                        auth.signInWithEmailAndPassword(email, cleanRawPass)
                            .addOnSuccessListener { onReady() }
                            .addOnFailureListener {
                                auth.signInWithEmailAndPassword("v304.app@sisbom.com", "SentinelOne_V304_Auth!2026")
                                    .addOnCompleteListener { onReady() }
                            }
                    }
            } else {
                auth.signInWithEmailAndPassword("v304.app@sisbom.com", "SentinelOne_V304_Auth!2026")
                    .addOnCompleteListener { onReady() }
            }
        } catch (_: Exception) {}
    }

    private fun toSafeJsonElement(value: Any?): Any? {
        return when (value) {
            null -> JSONObject.NULL
            is Boolean, is Int, is Long, is Double, is Float, is String -> value
            is com.google.firebase.Timestamp -> value.toDate().time
            is java.util.Date -> value.time
            is Map<*, *> -> {
                val obj = JSONObject()
                for ((k, v) in value.entries) {
                    if (k != null) obj.put(k.toString(), toSafeJsonElement(v))
                }
                obj
            }
            is Iterable<*> -> {
                val arr = JSONArray()
                for (item in value) arr.put(toSafeJsonElement(item))
                arr
            }
            else -> value.toString()
        }
    }

    private fun startNativeDispatchWakeWatcher(forceRestart: Boolean = false) {
        try {
            if (MainActivity.getEcosystemAppMode(this) != "NAV") return
            val prefs = getSharedPreferences("SisBomCarPrefs", Context.MODE_PRIVATE)
            val fbConfig = prefs.getString("saas_firebase_config", "") ?: ""
            val unitId = (prefs.getString("selected_unit_id", "") ?: "").trim().uppercase()
            if (fbConfig.isNotEmpty()) {
                MainActivity.initializeDynamicFirebase(applicationContext, fbConfig)
            }
            if (unitId.isEmpty()) return

            val watcherSignature = "${fbConfig.hashCode()}|$unitId"
            if (
                !forceRestart &&
                watcherSignature == activeWatcherSignature &&
                vehicleWakeListener != null &&
                dispatchesWakeListener != null &&
                bitacoraWakeListener != null
            ) {
                return
            }

            ensureNavFirebaseAuthenticated {
                try {
                    val firestore = MainActivity.getActiveFirestore(applicationContext)
                    val cleanTarget = unitId.replace("-", "").replace(" ", "").uppercase()

                    if (
                        !forceRestart &&
                        watcherSignature == activeWatcherSignature &&
                        vehicleWakeListener != null &&
                        dispatchesWakeListener != null &&
                        bitacoraWakeListener != null
                    ) {
                        return@ensureNavFirebaseAuthenticated
                    }
                    activeWatcherSignature = watcherSignature

                    vehicleWakeListener?.remove()
                    vehicleWakeListener = firestore.collection("vehiculos")
                        .addSnapshotListener { snap, err ->
                            if (err != null) {
                                scheduleNativeWakeWatcherRetry()
                                return@addSnapshotListener
                            }
                            if (snap == null) return@addSnapshotListener
                            val docsSnapshot = snap.documents.map { Pair(it.id, it.data ?: emptyMap<String, Any?>()) }
                            syncBgExecutor.execute {
                                try {
                                    val vehArr = JSONArray()
                                    for ((docId, dataMap) in docsSnapshot) {
                                        val vJson = toSafeJsonElement(dataMap) as? JSONObject ?: JSONObject()
                                        vJson.put("_docId", docId)
                                        vehArr.put(vJson)

                                        val docCarro = ((dataMap["idCarro"]?.toString() ?: docId)).replace("-", "").replace(" ", "").trim().uppercase()
                                        if (docCarro == cleanTarget) {
                                            val rawServ = (dataMap["enServicio"]?.toString() ?: "0").trim()
                                            val isActiveServ = rawServ.isNotEmpty() &&
                                                rawServ != "0" &&
                                                rawServ != "0-9" &&
                                                rawServ != "0-8" &&
                                                rawServ != "6-8" &&
                                                !rawServ.equals("false", ignoreCase = true)

                                            if (isActiveServ && rawServ != lastWokenVehicleEnServicio) {
                                                lastWokenVehicleEnServicio = rawServ
                                                prefs.edit()
                                                    .putString("unit_en_servicio", rawServ)
                                                    .putBoolean("is_en_cuartel", false)
                                                    .apply()
                                                MainActivity.wakeUpNavScreenAndStayAwake(applicationContext)
                                                reconnectHandler.post { sendForceUpdate() }
                                            } else if (!isActiveServ) {
                                                lastWokenVehicleEnServicio = "0"
                                                prefs.edit()
                                                    .putString("unit_en_servicio", "0")
                                                    .putBoolean("is_en_cuartel", true)
                                                    .apply()
                                            }
                                        }
                                    }
                                    val syncMsg = JSONObject()
                                    syncMsg.put("type", "vehiculos")
                                    syncMsg.put("docs", vehArr)
                                    val payloadStr = syncMsg.toString()
                                    if (payloadStr != lastPushedVehJson) {
                                        lastPushedVehJson = payloadStr
                                        MainActivity.pushNativeNavFirestoreSyncToWebView(payloadStr)
                                    }
                                } catch (_: Exception) {}
                            }
                        }

                    dispatchesWakeListener?.remove()
                    dispatchesWakeListener = firestore.collection("despachos")
                        .whereIn("estado", listOf("activa", "ACTIVA", "activo", "ACTIVO", "pre-despacho", "PRE-DESPACHO", "en curso", "EN CURSO"))
                        .addSnapshotListener { snap, err ->
                            if (err != null) {
                                scheduleNativeWakeWatcherRetry()
                                return@addSnapshotListener
                            }
                            if (snap == null) return@addSnapshotListener
                            val docsSnapshot = snap.documents.map { Pair(it.id, it.data ?: emptyMap<String, Any?>()) }
                            syncBgExecutor.execute {
                                try {
                                    var foundActiveKey = ""
                                    var foundEvacKey = ""
                                    val despArr = JSONArray()
                                    for ((docId, dataMap) in docsSnapshot) {
                                        val dJson = toSafeJsonElement(dataMap) as? JSONObject ?: JSONObject()
                                        dJson.put("_docId", docId)
                                        despArr.put(dJson)

                                        val estado = (dataMap["estado"]?.toString() ?: "activa").trim().lowercase()
                                        if (estado in listOf("finalizado", "finalizada", "cancelado", "cancelada", "cerrado")) continue
                                        val h67 = (dataMap["h67"]?.toString() ?: "").trim()
                                        if (h67.isNotEmpty() && h67 != "0" && !h67.equals("null", ignoreCase = true)) continue

                                        val unidadesMap = dataMap["unidades"] as? Map<*, *>
                                        val carrosRaw = dataMap["carros"]
                                        var unitMatched = false
                                        var unitClosed = false
                                        var idSalida = ""

                                        if (unidadesMap != null) {
                                            for ((k, v) in unidadesMap.entries) {
                                                val kNorm = (k?.toString() ?: "").replace("-", "").replace(" ", "").trim().uppercase()
                                                if (kNorm == cleanTarget) {
                                                    unitMatched = true
                                                    val vMap = v as? Map<*, *>
                                                    idSalida = (vMap?.get("idSalida")?.toString() ?: "").trim()
                                                    val st = (vMap?.get("status")?.toString() ?: "").trim().lowercase()
                                                    val h68 = (vMap?.get("hora68")?.toString() ?: vMap?.get("h68")?.toString() ?: "").trim()
                                                    if (st == "6-8" || st == "finalizado" || h68.isNotEmpty()) {
                                                        unitClosed = true
                                                    }
                                                    break
                                                }
                                            }
                                        }

                                        if (!unitMatched && carrosRaw != null) {
                                            val carrosList = when (carrosRaw) {
                                                is List<*> -> carrosRaw.mapNotNull { it?.toString() }
                                                is String -> carrosRaw.split(",", ";", "/", "|", " ")
                                                else -> emptyList()
                                            }
                                            unitMatched = carrosList.any {
                                                it.replace("-", "").replace(" ", "").trim().uppercase() == cleanTarget
                                            }
                                        }

                                        if (unitMatched && !unitClosed) {
                                            val idServ = (dataMap["idServicio"]?.toString() ?: docId).trim()
                                            if (foundActiveKey.isEmpty()) {
                                                foundActiveKey = "$idServ:$idSalida"
                                            }
                                            val evacMap = dataMap["evacuar"] as? Map<*, *>
                                            val isEvacActive = (evacMap?.get("evacuacion") as? Boolean) == true
                                            if (isEvacActive && foundEvacKey.isEmpty()) {
                                                val trigTs = (evacMap?.get("triggeredAt") as? Number)?.toLong()
                                                    ?: (evacMap?.get("updatedAt") as? Number)?.toLong()
                                                    ?: 1L
                                                foundEvacKey = "$idServ:$trigTs"
                                            }
                                        }
                                    }

                                    val syncMsg = JSONObject()
                                    syncMsg.put("type", "despachos")
                                    syncMsg.put("docs", despArr)
                                    val payloadStr = syncMsg.toString()
                                    if (payloadStr != lastPushedDespJson) {
                                        lastPushedDespJson = payloadStr
                                        MainActivity.pushNativeNavFirestoreSyncToWebView(payloadStr)
                                    }

                                    if (foundActiveKey.isNotEmpty() && foundActiveKey != lastWokenDispatchKey) {
                                        lastWokenDispatchKey = foundActiveKey
                                        MainActivity.wakeUpNavScreenAndStayAwake(applicationContext)
                                        reconnectHandler.post { sendForceUpdate() }
                                    } else if (foundActiveKey.isEmpty()) {
                                        lastWokenDispatchKey = ""
                                    }

                                    if (foundEvacKey.isNotEmpty() && foundEvacKey != lastTriggeredEvacKey) {
                                        lastTriggeredEvacKey = foundEvacKey
                                        MainActivity.wakeUpNavScreenAndStayAwake(applicationContext)
                                        SoundPlayer.playEvacuationMaxVolume(applicationContext)
                                    } else if (foundEvacKey.isEmpty() && lastTriggeredEvacKey.isNotEmpty()) {
                                        lastTriggeredEvacKey = ""
                                        SoundPlayer.stop(applicationContext)
                                    }
                                } catch (_: Exception) {}
                            }
                        }

                    val withDashUnit = unitId.replace(Regex("^([A-Z]+)(\\d+)$"), "$1-$2")
                    val noDashUnit = unitId.replace("-", "").replace(" ", "")
                    val carroVariants = listOf(unitId, withDashUnit, noDashUnit).distinct().filter { it.isNotEmpty() }

                    bitacoraWakeListener?.remove()
                    bitacoraWakeListener = firestore.collection("bitacora")
                        .whereIn("carro", carroVariants)
                        .addSnapshotListener { snap, err ->
                            if (err != null || snap == null) return@addSnapshotListener
                            val docsSnapshot = snap.documents.map { Pair(it.id, it.data ?: emptyMap<String, Any?>()) }
                            syncBgExecutor.execute {
                                try {
                                    val bitArr = JSONArray()
                                    var openSalidaId = ""
                                    var openSalidaMetaTs = -1L
                                    var openSalidaServId = ""
                                    var openSalidaClave = ""
                                    var openSalidaLugar = ""
                                    var openSalidaHas60 = false
                                    var openSalidaEpoch60 = 0L
                                    val closedSalidaIds = HashSet<String>()
                                    val recentCutoffMs = System.currentTimeMillis() - 12L * 3600L * 1000L
                                    for ((docId, dataMap) in docsSnapshot) {
                                        val sId = (dataMap["idSalida"]?.toString() ?: docId).trim()
                                        val tiemposMap = dataMap["tiempos"] as? Map<*, *>
                                        val h60Str = (tiemposMap?.get("h60")?.toString() ?: dataMap["h60"]?.toString() ?: dataMap["hora60"]?.toString() ?: "").trim()
                                        val h68 = (tiemposMap?.get("h68")?.toString() ?: dataMap["h68"]?.toString() ?: dataMap["hora68"]?.toString() ?: "").trim()
                                        val has60 = h60Str.isNotEmpty() && h60Str != "0" && !h60Str.equals("null", ignoreCase = true)
                                        val isOpen = h68.isEmpty() || h68 == "0" || h68.equals("null", ignoreCase = true)
                                        val metaTs = (dataMap["_metaTimestamp"] as? Number)?.toLong() ?: 0L
                                        if (isOpen) {
                                            if (sId.isNotEmpty() && metaTs >= openSalidaMetaTs) {
                                                openSalidaMetaTs = metaTs
                                                openSalidaId = sId
                                                openSalidaServId = (dataMap["idServicio"]?.toString() ?: "").trim()
                                                openSalidaClave = (dataMap["clave"]?.toString() ?: "").trim().uppercase()
                                                openSalidaLugar = (dataMap["direccion"]?.toString() ?: dataMap["lugar"]?.toString() ?: "").trim()
                                                openSalidaHas60 = has60
                                                openSalidaEpoch60 = (tiemposMap?.get("h60") as? Number)?.toLong()
                                                    ?: (dataMap["h60"] as? Number)?.toLong()
                                                    ?: 0L
                                            }
                                        } else if (sId.isNotEmpty()) {
                                            closedSalidaIds.add(sId)
                                        }
                                        if (isOpen || metaTs >= recentCutoffMs) {
                                            val bJson = toSafeJsonElement(dataMap) as? JSONObject ?: JSONObject()
                                            bJson.put("_docId", docId)
                                            bitArr.put(bJson)
                                        }
                                    }

                                    evaluateLocalTripRecorderLifecycle(
                                        unitId = unitId,
                                        openSalidaId = openSalidaId,
                                        openServicioId = openSalidaServId,
                                        openClave = openSalidaClave,
                                        openLugar = openSalidaLugar,
                                        openHas60 = openSalidaHas60,
                                        openEpoch60 = openSalidaEpoch60,
                                        closedSalidaIds = closedSalidaIds
                                    )

                                    val syncMsg = JSONObject()
                                    syncMsg.put("type", "bitacora")
                                    syncMsg.put("docs", bitArr)
                                    val payloadStr = syncMsg.toString()
                                    if (payloadStr != lastPushedBitJson) {
                                        lastPushedBitJson = payloadStr
                                        MainActivity.pushNativeNavFirestoreSyncToWebView(payloadStr)
                                    }

                                    if (openSalidaId.isNotEmpty() && openSalidaId != lastWokenBitacoraKey) {
                                        lastWokenBitacoraKey = openSalidaId
                                        MainActivity.wakeUpNavScreenAndStayAwake(applicationContext)
                                        reconnectHandler.post { sendForceUpdate() }
                                    } else if (openSalidaId.isEmpty()) {
                                        lastWokenBitacoraKey = ""
                                    }
                                } catch (_: Exception) {}
                            }
                        }
                } catch (_: Exception) {
                    activeWatcherSignature = ""
                    scheduleNativeWakeWatcherRetry()
                }
            }
        } catch (_: Exception) {}
    }

    @SuppressLint("MissingPermission")
    private fun sendForceUpdate() {
        try {
            fusedLocationClient?.lastLocation?.addOnSuccessListener { loc ->
                if (loc != null) {
                    onLocationChanged(loc)
                    sendLocationToFirebase(loc, isForced = true)
                } else {
                    val lm = locationManager ?: (getSystemService(Context.LOCATION_SERVICE) as? LocationManager) ?: return@addOnSuccessListener
                    val lastGps = try { lm.getLastKnownLocation(LocationManager.GPS_PROVIDER) } catch (_: SecurityException) { null }
                    val lastNet = try { lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER) } catch (_: SecurityException) { null }
                    val best = if (lastGps != null && lastNet != null) {
                        if (lastGps.time > lastNet.time) lastGps else lastNet
                    } else lastGps ?: lastNet
                    if (best != null) {
                        onLocationChanged(best)
                        sendLocationToFirebase(best, isForced = true)
                    }
                }
            }
        } catch (_: Exception) {}
    }

    private var hasRecentGpsFix = false
    private var lastGpsFixTimestamp = 0L
    private var stationaryAnchorLat = 0.0
    private var stationaryAnchorLng = 0.0
    private var prevLocationForBearing: Location? = null

    private val gpsListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            handleLocationFix(location, isFromGps = true)
        }
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    }

    private val networkListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            val now = System.currentTimeMillis()
            if (!hasRecentGpsFix || (now - lastGpsFixTimestamp > 15000L)) {
                handleLocationFix(location, isFromGps = false)
            }
        }
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates() {
        try {
            fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
            val locationRequest = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, UPDATE_INTERVAL_MS).apply {
                setMinUpdateIntervalMillis(25L)
                setMaxUpdateDelayMillis(0L)
                setMinUpdateDistanceMeters(MIN_DISTANCE_M)
                setGranularity(Granularity.GRANULARITY_FINE)
                setWaitForAccurateLocation(false)
            }.build()

            locationCallback = object : LocationCallback() {
                override fun onLocationResult(result: LocationResult) {
                    val loc = result.lastLocation ?: return
                    handleLocationFix(loc, isFromGps = true)
                }
            }

            fusedLocationClient?.requestLocationUpdates(
                locationRequest,
                locationCallback!!,
                Looper.getMainLooper()
            )
            fusedLocationClient?.lastLocation?.addOnSuccessListener { loc ->
                if (loc != null) handleLocationFix(loc, isFromGps = true)
            }
        } catch (_: Exception) {}

        try {
            locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            val lm = locationManager ?: return
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    UPDATE_INTERVAL_MS,
                    MIN_DISTANCE_M,
                    gpsListener,
                    Looper.getMainLooper()
                )
                lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)?.let { handleLocationFix(it, isFromGps = true) }
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    UPDATE_INTERVAL_MS,
                    MIN_DISTANCE_M,
                    networkListener,
                    Looper.getMainLooper()
                )
                if (currentLat == 0.0) {
                    lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)?.let { handleLocationFix(it, isFromGps = false) }
                }
            }
        } catch (_: Exception) {}
    }

    override fun onLocationChanged(location: Location) {
        handleLocationFix(location, isFromGps = location.provider == LocationManager.GPS_PROVIDER)
    }

    private fun handleLocationFix(location: Location, isFromGps: Boolean) {
        val now = System.currentTimeMillis()
        if (isFromGps && location.accuracy > 0 && location.accuracy <= 45f) {
            hasRecentGpsFix = true
            lastGpsFixTimestamp = now
        }
        if (location.accuracy > 45f && location.accuracy > 0f) return
        if (!isFromGps && hasRecentGpsFix && (now - lastGpsFixTimestamp < 10000L)) return

        val rawSpeedKmH = if (location.hasSpeed()) location.speed * 3.6f else 0f
        val distFromAnchor = FloatArray(1)
        if (stationaryAnchorLat != 0.0 && stationaryAnchorLng != 0.0) {
            Location.distanceBetween(stationaryAnchorLat, stationaryAnchorLng, location.latitude, location.longitude, distFromAnchor)
        } else {
            stationaryAnchorLat = location.latitude
            stationaryAnchorLng = location.longitude
            distFromAnchor[0] = 0f
        }
        val distanceFromAnchorM = distFromAnchor[0]
        val isVehicleStationary = rawSpeedKmH < 0.8f && distanceFromAnchorM < 1.2f

        if (isVehicleStationary && stationaryAnchorLat != 0.0) {
            currentLat = stationaryAnchorLat
            currentLng = stationaryAnchorLng
            currentSpeedKmH = 0f
            val stableHeading = when {
                lastValidMovementHeading > 0f -> lastValidMovementHeading
                currentHeading > 0f -> currentHeading
                else -> 0f
            }
            currentHeading = stableHeading

            val fixData = NavGpsFixData(
                lat = stationaryAnchorLat,
                lng = stationaryAnchorLng,
                speedKmH = 0f,
                heading = stableHeading,
                accuracy = location.accuracy,
                timestamp = now
            )
            if (!wasStationaryOnLastPush || now - lastWebViewGpsPushMs >= 5000L) {
                wasStationaryOnLastPush = true
                lastWebViewGpsPushMs = now
                try { onNativeGpsFixListener?.invoke(fixData) } catch (_: Exception) {}
            }
            recordLocalTripSampleIfActive(
                lat = stationaryAnchorLat,
                lng = stationaryAnchorLng,
                speedKmH = 0f,
                heading = stableHeading,
                nowMs = now
            )
            if (now - lastRtdbSentTime >= 30000L) {
                val anchorLoc = Location(location).apply {
                    latitude = stationaryAnchorLat
                    longitude = stationaryAnchorLng
                    speed = 0f
                    bearing = stableHeading
                }
                sendLocationToFirebase(anchorLoc, isForced = false)
            }
            return
        }

        stationaryAnchorLat = location.latitude
        stationaryAnchorLng = location.longitude
        currentSpeedKmH = rawSpeedKmH

        var resolvedMovementHeading: Float? = null
        if (location.hasBearing() && location.bearing != 0f && rawSpeedKmH >= 2.2f) {
            resolvedMovementHeading = (location.bearing + 360f) % 360f
        }
        val prevLoc = prevLocationForBearing
        if (prevLoc != null) {
            val distMoved = prevLoc.distanceTo(location)
            if (distMoved >= 1.5f) {
                val calcB = (prevLoc.bearingTo(location) + 360f) % 360f
                resolvedMovementHeading = if (resolvedMovementHeading == null) {
                    calcB
                } else {
                    val diff = ((calcB - resolvedMovementHeading + 540f) % 360f) - 180f
                    (resolvedMovementHeading + diff * 0.45f + 360f) % 360f
                }
                prevLocationForBearing = Location(location)
            }
        } else {
            prevLocationForBearing = Location(location)
        }

        if (resolvedMovementHeading != null && resolvedMovementHeading > 0f) {
            lastValidMovementHeading = if (lastValidMovementHeading == 0f) {
                resolvedMovementHeading
            } else {
                val diff = ((resolvedMovementHeading - lastValidMovementHeading + 540f) % 360f) - 180f
                (lastValidMovementHeading + diff * 0.55f + 360f) % 360f
            }
        }

        val filteredHeading = when {
            rawSpeedKmH >= 2.2f && resolvedMovementHeading != null -> resolvedMovementHeading
            lastValidMovementHeading > 0f -> lastValidMovementHeading
            else -> currentHeading
        }
        currentHeading = filteredHeading
        currentLat = location.latitude
        currentLng = location.longitude

        val fixData = NavGpsFixData(
            lat = location.latitude,
            lng = location.longitude,
            speedKmH = currentSpeedKmH,
            heading = filteredHeading,
            accuracy = location.accuracy,
            timestamp = now
        )
        if (wasStationaryOnLastPush || now - lastWebViewGpsPushMs >= 100L) {
            wasStationaryOnLastPush = false
            lastWebViewGpsPushMs = now
            try { onNativeGpsFixListener?.invoke(fixData) } catch (_: Exception) {}
        }

        recordLocalTripSampleIfActive(
            lat = location.latitude,
            lng = location.longitude,
            speedKmH = currentSpeedKmH,
            heading = filteredHeading,
            nowMs = now
        )
        sendLocationToFirebase(location, isForced = false)
    }

    // =========================================================================
    // GRABADOR INTERNO LOCAL DE RUTA GPS Y VELOCIDAD POR SALIDA ($0 COSTO NUBE)
    // Se registra 100% en memoria/disco de la tablet mientras la salida está activa
    // y se sube en 1 única escritura (`bitacora/{idSalida}/traza/recorrido`) al dar 6-8.
    // =========================================================================
    private fun getActiveTripFile(): File = File(filesDir, "nav_active_trip.json")

    private fun getPendingTracesDir(): File {
        val dir = File(filesDir, "nav_pending_traces")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun loadPersistedActiveTripFromDisk() {
        synchronized(tripRecorderLock) {
            try {
                val f = getActiveTripFile()
                if (!f.exists()) return
                val raw = f.readText(Charsets.UTF_8)
                if (raw.isBlank()) return
                val obj = JSONObject(raw)
                val sId = obj.optString("idSalida", "").trim()
                if (sId.isEmpty()) return
                activeTripSalidaId = sId
                activeTripCarro = obj.optString("carro", "").trim().uppercase()
                activeTripServicioId = obj.optString("idServicio", "").trim()
                activeTripClave = obj.optString("clave", "").trim().uppercase()
                activeTripLugar = obj.optString("lugar", "").trim()
                activeTripBaseEpochMs = obj.optLong("baseEpochMs", System.currentTimeMillis())
                activeTripHas60 = obj.optBoolean("has60", false)
                activeTripMaxSpeedKmh = obj.optInt("velMaxKmh", 0)
                activeTripMovingSpeedSum = obj.optLong("movingSpeedSum", 0L)
                activeTripMovingSpeedCount = obj.optInt("movingSpeedCount", 0)
                activeTripTotalMeters = obj.optDouble("totalMeters", 0.0)
                lastTripPtLat = obj.optDouble("lastLat", 0.0)
                lastTripPtLng = obj.optDouble("lastLng", 0.0)
                lastTripPtTimeMs = obj.optLong("lastTimeMs", 0L)
                lastTripPtSpeedKmh = obj.optInt("lastSpeedKmh", -1)
                activeTripPoints.clear()
                val compact = obj.optString("trazaCompacta", "").trim()
                if (compact.isNotEmpty()) {
                    compact.split(";").forEach { token ->
                        val clean = token.trim()
                        if (clean.isNotEmpty()) activeTripPoints.add(clean)
                    }
                }
            } catch (_: Throwable) {}
        }
    }

    private fun persistActiveTripToDiskLocked(force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - lastActiveTripDiskFlushMs < 12_000L) return
        lastActiveTripDiskFlushMs = now
        try {
            val f = getActiveTripFile()
            if (activeTripSalidaId.isEmpty()) {
                if (f.exists()) f.delete()
                return
            }
            val obj = JSONObject().apply {
                put("idSalida", activeTripSalidaId)
                put("carro", activeTripCarro)
                put("idServicio", activeTripServicioId)
                put("clave", activeTripClave)
                put("lugar", activeTripLugar)
                put("baseEpochMs", activeTripBaseEpochMs)
                put("has60", activeTripHas60)
                put("velMaxKmh", activeTripMaxSpeedKmh)
                put("movingSpeedSum", activeTripMovingSpeedSum)
                put("movingSpeedCount", activeTripMovingSpeedCount)
                put("totalMeters", activeTripTotalMeters)
                put("lastLat", lastTripPtLat)
                put("lastLng", lastTripPtLng)
                put("lastTimeMs", lastTripPtTimeMs)
                put("lastSpeedKmh", lastTripPtSpeedKmh)
                put("trazaCompacta", activeTripPoints.joinToString(";"))
            }
            f.writeText(obj.toString(), Charsets.UTF_8)
        } catch (_: Throwable) {}
    }

    private fun clearActiveTripLocked() {
        activeTripSalidaId = ""
        activeTripCarro = ""
        activeTripServicioId = ""
        activeTripClave = ""
        activeTripLugar = ""
        activeTripBaseEpochMs = 0L
        activeTripHas60 = false
        activeTripPoints.clear()
        lastTripPtLat = 0.0
        lastTripPtLng = 0.0
        lastTripPtTimeMs = 0L
        lastTripPtSpeedKmh = -1
        lastTripPtHeading = 0f
        activeTripMaxSpeedKmh = 0
        activeTripMovingSpeedSum = 0L
        activeTripMovingSpeedCount = 0
        activeTripTotalMeters = 0.0
        try {
            val f = getActiveTripFile()
            if (f.exists()) f.delete()
        } catch (_: Throwable) {}
    }

    private fun appendTripPointLocked(lat: Double, lng: Double, kmh: Int, heading: Float, nowMs: Long, distM: Float) {
        if (activeTripBaseEpochMs <= 0L) activeTripBaseEpochMs = nowMs
        val offsetSec = kotlin.math.max(0L, (nowMs - activeTripBaseEpochMs) / 1000L)
        val latStr = String.format(Locale.US, "%.5f", lat)
        val lngStr = String.format(Locale.US, "%.5f", lng)
        activeTripPoints.add("$offsetSec,$latStr,$lngStr,$kmh")

        if (distM > 0f && distM < 25_000f) {
            activeTripTotalMeters += distM.toDouble()
        }
        if (kmh > activeTripMaxSpeedKmh) {
            activeTripMaxSpeedKmh = kmh
        }
        if (kmh >= 3) {
            activeTripMovingSpeedSum += kmh.toLong()
            activeTripMovingSpeedCount += 1
        }

        lastTripPtLat = lat
        lastTripPtLng = lng
        lastTripPtTimeMs = nowMs
        lastTripPtSpeedKmh = kmh
        lastTripPtHeading = heading

        // Si es un servicio forestal de varias horas (>3400 muestras), compactar puntos intermedios manteniendo inicio, peaks y fin (<45 KB)
        if (activeTripPoints.size >= 3400) {
            val compacted = ArrayList<String>(1800)
            for (i in activeTripPoints.indices) {
                if (i == 0 || i == activeTripPoints.lastIndex || i % 2 == 0) {
                    compacted.add(activeTripPoints[i])
                } else {
                    val cols = activeTripPoints[i].split(",")
                    val ptKmh = cols.getOrNull(3)?.toIntOrNull() ?: 0
                    if (ptKmh >= activeTripMaxSpeedKmh && activeTripMaxSpeedKmh > 0) {
                        compacted.add(activeTripPoints[i])
                    }
                }
            }
            activeTripPoints.clear()
            activeTripPoints.addAll(compacted)
        }
    }

    private fun recordLocalTripSampleIfActive(
        lat: Double,
        lng: Double,
        speedKmH: Float,
        heading: Float,
        nowMs: Long
    ) {
        if (lat == 0.0 || lng == 0.0) return
        synchronized(tripRecorderLock) {
            if (activeTripSalidaId.isEmpty()) return
            val kmh = kotlin.math.max(0, kotlin.math.round(speedKmH).toInt())

            if (activeTripPoints.isEmpty() || lastTripPtLat == 0.0 || lastTripPtLng == 0.0) {
                appendTripPointLocked(lat, lng, kmh, heading, nowMs, 0f)
                persistActiveTripToDiskLocked(force = true)
                return
            }

            val distArr = FloatArray(1)
            Location.distanceBetween(lastTripPtLat, lastTripPtLng, lat, lng, distArr)
            val distM = distArr[0]
            val dtMs = nowMs - lastTripPtTimeMs
            val dSpeed = kotlin.math.abs(kmh - lastTripPtSpeedKmh)
            val rawHeadingDiff = kotlin.math.abs(heading - lastTripPtHeading) % 360f
            val dHeading = if (rawHeadingDiff > 180f) 360f - rawHeadingDiff else rawHeadingDiff

            val justStopped = lastTripPtSpeedKmh >= 4 && kmh == 0 && dtMs >= 1400L
            val movedEnough = distM >= 11f
            val movingDetailChange = kmh >= 3 && dtMs >= 2200L && (distM >= 5.5f || dSpeed >= 4 || dHeading >= 12f)

            if (justStopped || movedEnough || movingDetailChange) {
                appendTripPointLocked(lat, lng, kmh, heading, nowMs, distM)
                persistActiveTripToDiskLocked(force = false)
            }
        }
    }

    private fun finalizeAndQueueActiveTripLocked(endedAtMs: Long) {
        val sId = activeTripSalidaId.trim()
        if (sId.isEmpty()) {
            clearActiveTripLocked()
            return
        }
        if (currentLat != 0.0 && currentLng != 0.0) {
            val distArr = FloatArray(1)
            if (lastTripPtLat != 0.0 && lastTripPtLng != 0.0) {
                Location.distanceBetween(lastTripPtLat, lastTripPtLng, currentLat, currentLng, distArr)
            }
            if (activeTripPoints.isEmpty() || distArr[0] >= 4f || lastTripPtSpeedKmh > 0) {
                appendTripPointLocked(currentLat, currentLng, 0, currentHeading, endedAtMs, distArr[0])
            }
        }

        // Si fue un borrador cancelado antes del 6-0 sin movimiento real, descartar sin escribir en Firestore
        if (activeTripPoints.size < 2 && !activeTripHas60 && activeTripTotalMeters < 20.0) {
            clearActiveTripLocked()
            return
        }

        if (activeTripPoints.size == 1 && currentLat != 0.0 && currentLng != 0.0) {
            appendTripPointLocked(currentLat, currentLng, 0, currentHeading, endedAtMs, 0f)
        }

        if (activeTripPoints.size >= 2) {
            try {
                val avgKmh = if (activeTripMovingSpeedCount > 0) {
                    kotlin.math.round(activeTripMovingSpeedSum.toDouble() / activeTripMovingSpeedCount.toDouble()).toInt()
                } else 0
                val distKm = kotlin.math.round((activeTripTotalMeters / 1000.0) * 100.0) / 100.0
                val durSec = kotlin.math.max(0L, (endedAtMs - activeTripBaseEpochMs) / 1000L)

                val outObj = JSONObject().apply {
                    put("idSalida", sId)
                    put("carro", activeTripCarro)
                    put("idServicio", activeTripServicioId)
                    put("clave", activeTripClave)
                    put("lugar", activeTripLugar)
                    put("baseEpochMs", activeTripBaseEpochMs)
                    put("startedAt", activeTripBaseEpochMs)
                    put("endedAt", endedAtMs)
                    put("totalPuntos", activeTripPoints.size)
                    put("velMaxKmh", activeTripMaxSpeedKmh)
                    put("velPromedioKmh", avgKmh)
                    put("distanciaKm", distKm)
                    put("duracionSeg", durSec)
                    put("trazaCompacta", activeTripPoints.joinToString(";"))
                    put("_metaTimestamp", endedAtMs)
                }
                val safeFileName = sId.replace(Regex("[^A-Za-z0-9_\\-]"), "_") + ".json"
                File(getPendingTracesDir(), safeFileName).writeText(outObj.toString(), Charsets.UTF_8)
            } catch (_: Throwable) {}
        }

        clearActiveTripLocked()
    }

    private fun evaluateLocalTripRecorderLifecycle(
        unitId: String,
        openSalidaId: String,
        openServicioId: String,
        openClave: String,
        openLugar: String,
        openHas60: Boolean,
        openEpoch60: Long,
        closedSalidaIds: Set<String>
    ) {
        var shouldFlushPending = false
        val now = System.currentTimeMillis()

        synchronized(tripRecorderLock) {
            if (activeTripSalidaId.isNotEmpty() && closedSalidaIds.contains(activeTripSalidaId)) {
                // La salida activa acaba de recibir 6-8: empaquetar y encolar subida única
                finalizeAndQueueActiveTripLocked(now)
                shouldFlushPending = true
            } else if (activeTripSalidaId.isNotEmpty() && openSalidaId.isEmpty()) {
                // El documento abierto desapareció (ej. cancelado en pre-despacho antes de 6-0 o cerrado fuera de ventana)
                if (activeTripHas60 || activeTripTotalMeters >= 35.0) {
                    finalizeAndQueueActiveTripLocked(now)
                    shouldFlushPending = true
                } else {
                    clearActiveTripLocked()
                }
            }

            if (openSalidaId.isNotEmpty()) {
                if (activeTripSalidaId != openSalidaId) {
                    if (activeTripSalidaId.isNotEmpty() && (activeTripHas60 || activeTripTotalMeters >= 35.0)) {
                        finalizeAndQueueActiveTripLocked(now)
                        shouldFlushPending = true
                    } else if (activeTripSalidaId.isNotEmpty()) {
                        clearActiveTripLocked()
                    }

                    activeTripSalidaId = openSalidaId
                    activeTripCarro = unitId
                    activeTripServicioId = openServicioId
                    activeTripClave = openClave
                    activeTripLugar = openLugar
                    activeTripHas60 = openHas60
                    activeTripBaseEpochMs = if (openEpoch60 > 1_000_000_000_000L) openEpoch60 else now
                    if (currentLat != 0.0 && currentLng != 0.0) {
                        val initKmh = kotlin.math.max(0, kotlin.math.round(currentSpeedKmH).toInt())
                        appendTripPointLocked(currentLat, currentLng, initKmh, currentHeading, now, 0f)
                    }
                    persistActiveTripToDiskLocked(force = true)
                } else {
                    if (openHas60 && !activeTripHas60) {
                        activeTripHas60 = true
                        // Si aún estaba estacionado en cuartel esperando el 6-0, alinear el inicio exacto al timestamp del 6-0
                        if (activeTripTotalMeters < 15.0 && activeTripMaxSpeedKmh < 3) {
                            activeTripPoints.clear()
                            activeTripBaseEpochMs = if (openEpoch60 > 1_000_000_000_000L) openEpoch60 else now
                            if (currentLat != 0.0 && currentLng != 0.0) {
                                appendTripPointLocked(currentLat, currentLng, 0, currentHeading, now, 0f)
                            }
                        }
                    }
                    if (openServicioId.isNotEmpty()) activeTripServicioId = openServicioId
                    if (openClave.isNotEmpty()) activeTripClave = openClave
                    if (openLugar.isNotEmpty()) activeTripLugar = openLugar
                }
            }
        }

        if (shouldFlushPending || getPendingTracesDir().listFiles()?.isNotEmpty() == true) {
            flushPendingTripTracesToFirestore()
        }
    }

    private fun flushPendingTripTracesToFirestore() {
        if (isFlushingPendingTraces) return
        val files = getPendingTracesDir().listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: return
        if (files.isEmpty()) return

        isFlushingPendingTraces = true
        ensureNavFirebaseAuthenticated {
            syncBgExecutor.execute {
                try {
                    val firestore = MainActivity.getActiveFirestore(applicationContext)
                    for (file in files) {
                        try {
                            val raw = file.readText(Charsets.UTF_8)
                            if (raw.isBlank()) {
                                file.delete()
                                continue
                            }
                            val obj = JSONObject(raw)
                            val sId = obj.optString("idSalida", "").trim()
                            val compact = obj.optString("trazaCompacta", "").trim()
                            if (sId.isEmpty() || compact.isEmpty()) {
                                file.delete()
                                continue
                            }

                            val nowMeta = System.currentTimeMillis()
                            val velMax = obj.optInt("velMaxKmh", 0)
                            val velProm = obj.optInt("velPromedioKmh", 0)
                            val distKm = obj.optDouble("distanciaKm", 0.0)

                            val traceMap = hashMapOf<String, Any>(
                                "idSalida" to sId,
                                "carro" to obj.optString("carro", ""),
                                "idServicio" to obj.optString("idServicio", ""),
                                "clave" to obj.optString("clave", ""),
                                "lugar" to obj.optString("lugar", ""),
                                "baseEpochMs" to obj.optLong("baseEpochMs", nowMeta),
                                "startedAt" to obj.optLong("startedAt", nowMeta),
                                "endedAt" to obj.optLong("endedAt", nowMeta),
                                "totalPuntos" to obj.optInt("totalPuntos", 0),
                                "velMaxKmh" to velMax,
                                "velPromedioKmh" to velProm,
                                "distanciaKm" to distKm,
                                "duracionSeg" to obj.optLong("duracionSeg", 0L),
                                "trazaCompacta" to compact,
                                "_metaTimestamp" to nowMeta
                            )

                            val bitSummaryPatch = hashMapOf<String, Any>(
                                "tieneTrazaGps" to true,
                                "velMaxKmh" to velMax,
                                "velPromedioKmh" to velProm,
                                "distanciaGpsKm" to distKm,
                                "_metaTimestamp" to nowMeta
                            )

                            firestore.collection("bitacora")
                                .document(sId)
                                .collection("traza")
                                .document("recorrido")
                                .set(traceMap)
                                .addOnSuccessListener {
                                    try { file.delete() } catch (_: Throwable) {}
                                    try {
                                        firestore.collection("bitacora")
                                            .document(sId)
                                            .set(bitSummaryPatch, SetOptions.merge())
                                    } catch (_: Throwable) {}
                                }
                        } catch (_: Throwable) {}
                    }
                } catch (_: Throwable) {
                } finally {
                    isFlushingPendingTraces = false
                }
            }
        }
    }

    private fun sendLocationToFirebase(location: Location, isForced: Boolean) {
        val now = System.currentTimeMillis()
        val prefs = getSharedPreferences("SisBomCarPrefs", Context.MODE_PRIVATE)
        val unitId = (prefs.getString("selected_unit_id", "") ?: "").trim().uppercase()
        if (unitId.isEmpty() || location.latitude == 0.0 || location.longitude == 0.0) return

        val distResults = FloatArray(1)
        if (lastSentLat != 0.0 && lastSentLng != 0.0) {
            Location.distanceBetween(lastSentLat, lastSentLng, location.latitude, location.longitude, distResults)
        } else {
            distResults[0] = 999f
        }
        val distanceMoved = distResults[0]
        val timeSinceLastRtdb = now - lastRtdbSentTime

        val shouldSendRtdb = when {
            isForced -> true
            lastRtdbSentTime == 0L -> true
            (currentSpeedKmH >= 1.2f || distanceMoved >= 1.2f) && timeSinceLastRtdb >= 450L -> true
            timeSinceLastRtdb >= 15000L -> true
            else -> false
        }

        if (shouldSendRtdb) {
            lastRtdbSentTime = now
            lastSentLat = location.latitude
            lastSentLng = location.longitude

            try {
                val roundedLat = kotlin.math.round(location.latitude * 1000000.0) / 1000000.0
                val roundedLng = kotlin.math.round(location.longitude * 1000000.0) / 1000000.0
                val roundedHeading = kotlin.math.round(currentHeading).toInt()
                val roundedSpeed = kotlin.math.round(currentSpeedKmH).toInt()
                val unitEnServicio = (prefs.getString("unit_en_servicio", "0") ?: "0").trim()

                val cleanKey = unitId.replace(Regex("[.#$/\\[\\]]"), "_")
                val telemetria = hashMapOf<String, Any>(
                    "idCarro" to unitId,
                    "lat" to roundedLat,
                    "lng" to roundedLng,
                    "speed" to roundedSpeed,
                    "heading" to roundedHeading,
                    "accuracy" to kotlin.math.round(location.accuracy).toInt(),
                    "enServicio" to unitEnServicio,
                    "timestamp" to now,
                    "updatedAt" to now
                )
                MainActivity.getActiveRtdb(applicationContext)
                    ?.getReference("telemetria/vehiculos")
                    ?.child(cleanKey)
                    ?.setValue(telemetria)
            } catch (_: Exception) {}
        }
    }

    private fun startEdanMonitorBridge() {
        try {
            EdanMonitorBridgeServer.onVitalsUpdatedListener = { snapshotMap ->
                publishEdanMonitorToFirebaseAndWebView(snapshotMap)
            }
            EdanMonitorBridgeServer.start(applicationContext)
        } catch (_: Throwable) {}
    }

    private fun publishEdanMonitorToFirebaseAndWebView(snapshotMap: Map<String, Any>) {
        try {
            val prefs = getSharedPreferences("SisBomCarPrefs", Context.MODE_PRIVATE)
            val unitId = (prefs.getString("selected_unit_id", "") ?: "").trim().uppercase()
            val payloadObj = JSONObject()
            for ((k, v) in snapshotMap) {
                payloadObj.put(k, v)
            }
            if (unitId.isNotEmpty()) {
                payloadObj.put("idCarro", unitId)
            }
            MainActivity.pushNativeNavMonitorSyncToWebView(payloadObj.toString())

            if (unitId.isEmpty()) return
            val cleanKey = unitId.replace(Regex("[.#$/\\[\\]]"), "_")
            val rtdbMap = HashMap<String, Any?>(snapshotMap)
            rtdbMap["idCarro"] = unitId
            val critTs = (snapshotMap["alertaCriticaAt"] as? Number)?.toLong() ?: 0L
            if (critTs <= 0L) {
                rtdbMap.remove("alertaCriticaActiva")
                rtdbMap.remove("alertaCriticaMotivo")
                rtdbMap.remove("alertaCriticaAt")
            }

            ensureNavFirebaseAuthenticated {
                try {
                    val rtdb = MainActivity.getActiveRtdb(applicationContext) ?: return@ensureNavFirebaseAuthenticated
                    rtdb.getReference("telemetria/monitores")
                        .child(cleanKey)
                        .updateChildren(rtdbMap)
                        .addOnFailureListener {
                            try {
                                rtdb.getReference("telemetria/carros")
                                    .child("MON_$cleanKey")
                                    .updateChildren(rtdbMap)
                            } catch (_: Throwable) {}
                        }
                } catch (_: Throwable) {}
            }
        } catch (_: Throwable) {}
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "SENTINEL NAV GPS",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Transmisión GPS de carro bomba"
                setShowBadge(false)
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }
    }

    private fun buildForegroundNotification(title: String, text: String): Notification {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(R.drawable.logo)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        isServiceRunning = false
        try {
            reconnectHandler.removeCallbacksAndMessages(null)
            networkCallback?.let { cb -> connectivityManager?.unregisterNetworkCallback(cb) }
            networkCallback = null
        } catch (_: Exception) {}
        try {
            activeWatcherSignature = ""
            vehicleWakeListener?.remove()
            vehicleWakeListener = null
            dispatchesWakeListener?.remove()
            dispatchesWakeListener = null
            bitacoraWakeListener?.remove()
            bitacoraWakeListener = null
            syncBgExecutor.shutdownNow()
        } catch (_: Exception) {}
        try {
            locationCallback?.let { fusedLocationClient?.removeLocationUpdates(it) }
        } catch (_: Exception) {}
        try {
            locationManager?.removeUpdates(gpsListener)
            locationManager?.removeUpdates(networkListener)
            locationManager?.removeUpdates(this)
        } catch (_: Exception) {}
        try {
            EdanMonitorBridgeServer.onVitalsUpdatedListener = null
            EdanMonitorBridgeServer.stop()
        } catch (_: Throwable) {}
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
            wakeLock = null
        } catch (_: Exception) {}
        try {
            wifiLock?.let { if (it.isHeld) it.release() }
            wifiLock = null
        } catch (_: Exception) {}
        super.onDestroy()
    }

    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
}
