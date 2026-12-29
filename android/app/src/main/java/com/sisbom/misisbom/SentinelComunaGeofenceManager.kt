package com.sisbom.misisbom

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Geocerca Comunal Pasiva de Cero Consumo de Batería (`GeofencingClient` de Google Play Services).
 *
 * - NO mantiene el GPS encendido ni usa `ForegroundService`.
 * - Opera por triangulación pasiva del sistema operativo (antenas celulares + redes Wi-Fi).
 * - Activado de fábrica (`COMUNA_AUTO_ALERT_ENABLED = true` por defecto), desactivable desde el menú lateral.
 * - Al salir de la comuna (si el bombero está en `0-9` y NO asiste a un servicio activo):
 *     "Saliste de la comuna, ¿cambiar a 0-8?" -> Botón rápido [CAMBIAR A 0-8]
 * - Al volver a la comuna (si previamente salió de la comuna y está en `0-8` normal):
 *     "Volviste a la comuna, ¿cambiar a 0-9?" -> Botón rápido [CAMBIAR A 0-9]
 */
object SentinelComunaGeofenceManager {

    private const val TAG = "SentinelComunaGeo"
    const val ACTION_COMUNA_GEOFENCE_EVENT = "com.sisbom.misisbom.ACTION_COMUNA_GEOFENCE_EVENT"

    const val PREF_COMUNA_GEO_CONFIG_JSON = "COMUNA_GEO_CONFIG_JSON"
    const val PREF_COMUNA_AUTO_ALERT_ENABLED = "COMUNA_AUTO_ALERT_ENABLED"
    const val PREF_COMUNA_PRESENCE_STATE = "COMUNA_PRESENCE_STATE" // "UNKNOWN" | "INSIDE" | "OUTSIDE"
    const val PREF_COMUNA_LAST_EXIT_NOTIF_MS = "COMUNA_LAST_EXIT_NOTIF_MS"
    const val PREF_COMUNA_LAST_ENTER_NOTIF_MS = "COMUNA_LAST_ENTER_NOTIF_MS"

    const val GEOFENCE_ID_INNER = "SENTINEL_COMUNA_INNER"
    const val GEOFENCE_ID_OUTER_1 = "SENTINEL_COMUNA_OUTER_1"
    const val GEOFENCE_ID_OUTER_2 = "SENTINEL_COMUNA_OUTER_2"

    const val NOTIF_ID_COMUNA_EXIT_08 = 3080
    const val NOTIF_ID_COMUNA_ENTER_09 = 3090
    private const val GEOFENCE_PI_REQ_CODE = 3085
    private const val MIN_NOTIF_COOLDOWN_MS = 10 * 60 * 1000L // 10 min anti-rebote en borde comunal

    private const val CHANNEL_ID_COMUNA_GEO = "sisbom_comuna_geofence_v1"

    @Volatile
    private var activeRegisteredSignature: String = ""

    @Volatile
    private var lastRegistrationEpochMs: Long = 0L

    data class NeighborComuna(
        val name: String,
        val slug: String,
        val lat: Double,
        val lng: Double
    )

    data class ComunaGeofenceConfig(
        val licenseKey: String,
        val comunaName: String,
        val comunaSlug: String,
        val centerLat: Double,
        val centerLng: Double,
        val innerRadiusMeters: Float,
        val outerRadiusMeters: Float,
        val outerFarRadiusMeters: Float,
        val neighbors: List<NeighborComuna>
    ) {
        fun signature(): String {
            return String.format(
                Locale.US,
                "%s|%s|%.5f|%.5f|%.0f|%.0f|%.0f",
                licenseKey,
                comunaSlug,
                centerLat,
                centerLng,
                innerRadiusMeters,
                outerRadiusMeters,
                outerFarRadiusMeters
            )
        }
    }

    fun isAutoAlertEnabled(context: Context): Boolean {
        return try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            if (!prefs.contains(PREF_COMUNA_AUTO_ALERT_ENABLED)) {
                true // Activado de fábrica por defecto
            } else {
                prefs.safePrefBool(PREF_COMUNA_AUTO_ALERT_ENABLED, true)
            }
        } catch (_: Throwable) {
            true
        }
    }

    fun setAutoAlertEnabled(context: Context, enabled: Boolean) {
        try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            prefs.edit().putBoolean(PREF_COMUNA_AUTO_ALERT_ENABLED, enabled).apply()
            if (!enabled) {
                cancelComunaStatusNotifications(appCtx)
                removeGeofences(appCtx, clearPresence = false)
            } else {
                syncGeofences(appCtx, force = true)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Error actualizando preferencia de geocerca comunal: ${t.message}")
        }
    }

    fun updateConfigFromWeb(context: Context, configJson: String?) {
        try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val clean = (configJson ?: "").trim()
            if (clean.isEmpty() || clean == "null" || clean == "{}") {
                prefs.edit()
                    .remove(PREF_COMUNA_GEO_CONFIG_JSON)
                    .remove(PREF_COMUNA_PRESENCE_STATE)
                    .apply()
                removeGeofences(appCtx, clearPresence = true)
                return
            }

            val prevRaw = prefs.safePrefString(PREF_COMUNA_GEO_CONFIG_JSON, "")
            val prevLic = try {
                if (prevRaw.isNotEmpty()) JSONObject(prevRaw).optString("licenseKey", "") else ""
            } catch (_: Exception) {
                ""
            }
            val nextObj = JSONObject(clean)
            val nextLic = nextObj.optString("licenseKey", "")

            val editor = prefs.edit().putString(PREF_COMUNA_GEO_CONFIG_JSON, clean)
            if (prevLic.isNotEmpty() && nextLic.isNotEmpty() && !prevLic.equals(nextLic, ignoreCase = true)) {
                editor.putString(PREF_COMUNA_PRESENCE_STATE, "UNKNOWN")
            }
            editor.apply()
            syncGeofences(appCtx, force = false)
        } catch (t: Throwable) {
            Log.w(TAG, "Error guardando configuración de geocerca comunal: ${t.message}")
        }
    }

    fun cancelComunaStatusNotifications(context: Context) {
        try {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.cancel(NOTIF_ID_COMUNA_EXIT_08)
            nm?.cancel(NOTIF_ID_COMUNA_ENTER_09)
        } catch (_: Throwable) {}
    }

    private fun buildGeofencePendingIntent(context: Context): PendingIntent {
        val appCtx = context.applicationContext
        val intent = Intent(appCtx, SentinelComunaGeofenceReceiver::class.java).apply {
            action = ACTION_COMUNA_GEOFENCE_EVENT
        }
        // Android 12+ (S..API 36): GeofencingClient exige FLAG_MUTABLE para inyectar GeofencingEvent,
        // y Android 14+ exige Intent explícito cuando se usa FLAG_MUTABLE.
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getBroadcast(appCtx, GEOFENCE_PI_REQ_CODE, intent, flags)
    }

    fun removeGeofences(context: Context, clearPresence: Boolean = false) {
        try {
            val appCtx = context.applicationContext
            activeRegisteredSignature = ""
            lastRegistrationEpochMs = 0L
            if (clearPresence) {
                appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
                    .edit()
                    .putString(PREF_COMUNA_PRESENCE_STATE, "UNKNOWN")
                    .apply()
            }
            LocationServices.getGeofencingClient(appCtx)
                .removeGeofences(
                    listOf(
                        GEOFENCE_ID_INNER,
                        GEOFENCE_ID_OUTER_1,
                        GEOFENCE_ID_OUTER_2
                    )
                )
        } catch (_: Throwable) {}
    }

    fun resolveStoredConfig(context: Context): ComunaGeofenceConfig? {
        val appCtx = context.applicationContext
        val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
        val rawCfg = prefs.safePrefString(PREF_COMUNA_GEO_CONFIG_JSON, "").trim()

        if (rawCfg.isNotEmpty()) {
            try {
                val obj = JSONObject(rawCfg)
                val lat = obj.optDouble("centerLat", Double.NaN)
                val lng = obj.optDouble("centerLng", Double.NaN)
                if (!lat.isNaN() && !lng.isNaN() && kotlin.math.abs(lat) > 0.05 && kotlin.math.abs(lng) > 0.05) {
                    val licKey = obj.optString("licenseKey", "").trim().uppercase(Locale.ROOT)
                    val comunaName = obj.optString("comunaName", "COMUNA").trim().uppercase(Locale.ROOT)
                    val comunaSlug = normalizeComunaSlug(
                        obj.optString("comunaSlug", comunaName).ifEmpty { comunaName }
                    )
                    val innerR = obj.optDouble("innerRadiusMeters", 3600.0).toFloat().coerceIn(1800f, 12000f)
                    val outer1R = obj.optDouble("outerRadiusMeters", 5600.0).toFloat().coerceIn(innerR + 1200f, 18000f)
                    val outer2R = obj.optDouble("outerFarRadiusMeters", (outer1R + 2600f).toDouble())
                        .toFloat()
                        .coerceIn(outer1R + 1500f, 25000f)

                    val neighborsList = ArrayList<NeighborComuna>()
                    val rawNeighbors: JSONArray? = obj.optJSONArray("neighbors")
                    if (rawNeighbors != null) {
                        for (i in 0 until rawNeighbors.length()) {
                            val nObj = rawNeighbors.optJSONObject(i) ?: continue
                            val nLat = nObj.optDouble("lat", Double.NaN)
                            val nLng = nObj.optDouble("lng", Double.NaN)
                            if (!nLat.isNaN() && !nLng.isNaN()) {
                                val nName = nObj.optString("name", "").trim().uppercase(Locale.ROOT)
                                val nSlug = normalizeComunaSlug(nObj.optString("slug", nName))
                                neighborsList.add(NeighborComuna(nName, nSlug, nLat, nLng))
                            }
                        }
                    }

                    return ComunaGeofenceConfig(
                        licenseKey = licKey,
                        comunaName = comunaName,
                        comunaSlug = comunaSlug,
                        centerLat = lat,
                        centerLng = lng,
                        innerRadiusMeters = innerR,
                        outerRadiusMeters = outer1R,
                        outerFarRadiusMeters = outer2R,
                        neighbors = neighborsList
                    )
                }
            } catch (_: Exception) {}
        }

        // Respaldo post-reinicio desde el caché de licencia si aún no se ha abierto el WebView
        val licCacheRaw = prefs.safePrefString("WEBSTORAGE_@sentinel_one_v3_license_cache", "").trim()
        if (licCacheRaw.isNotEmpty()) {
            try {
                val licObj = JSONObject(licCacheRaw)
                val licKey = licObj.optString("licenseKey", "").trim().uppercase(Locale.ROOT)
                if (licKey.isNotEmpty() && !licKey.startsWith("SOS") && !licKey.startsWith("SENTINEL")) {
                    val lat = licObj.optDouble("cuartelLat", Double.NaN)
                    val lng = licObj.optDouble("cuartelLng", Double.NaN)
                    if (!lat.isNaN() && !lng.isNaN() && kotlin.math.abs(lat) > 0.05 && kotlin.math.abs(lng) > 0.05) {
                        val rawComuna = licObj.optString("comuna", "").trim()
                            .ifEmpty {
                                licObj.optString("nombreMostrar", licObj.optString("clientName", ""))
                                    .replace(
                                        Regex(
                                            "^(cuerpo\\s+de\\s+bomberos\\s+de\\s+|bomberos\\s+de\\s+|cb\\s+)",
                                            RegexOption.IGNORE_CASE
                                        ),
                                        ""
                                    )
                                    .trim()
                            }
                        val comunaName = rawComuna.ifEmpty { "COMUNA" }.uppercase(Locale.ROOT)
                        val comunaSlug = normalizeComunaSlug(comunaName)
                        return ComunaGeofenceConfig(
                            licenseKey = licKey,
                            comunaName = comunaName,
                            comunaSlug = comunaSlug,
                            centerLat = lat,
                            centerLng = lng,
                            innerRadiusMeters = 3600f,
                            outerRadiusMeters = 5800f,
                            outerFarRadiusMeters = 8400f,
                            neighbors = emptyList()
                        )
                    }
                }
            } catch (_: Exception) {}
        }

        return null
    }

    private fun hasRequiredBackgroundLocationPermissions(context: Context): Boolean {
        val fineGranted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!fineGranted) return false

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    @SuppressLint("MissingPermission")
    fun syncGeofences(context: Context, force: Boolean = false) {
        try {
            val appCtx = context.applicationContext
            if (MainActivity.getEcosystemAppMode(appCtx) != "ONE") {
                removeGeofences(appCtx, clearPresence = false)
                return
            }
            if (!isAutoAlertEnabled(appCtx)) {
                removeGeofences(appCtx, clearPresence = false)
                return
            }
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val userId = prefs.safePrefString("USER_ID", "").trim()
            if (userId.isEmpty()) {
                removeGeofences(appCtx, clearPresence = false)
                return
            }
            if (!hasRequiredBackgroundLocationPermissions(appCtx)) {
                return
            }
            val cfg = resolveStoredConfig(appCtx) ?: return
            val sig = cfg.signature()
            val nowMs = System.currentTimeMillis()
            if (!force && sig == activeRegisteredSignature && (nowMs - lastRegistrationEpochMs) < 6 * 60 * 60 * 1000L) {
                return
            }

            val geofences = listOf(
                Geofence.Builder()
                    .setRequestId(GEOFENCE_ID_INNER)
                    .setCircularRegion(cfg.centerLat, cfg.centerLng, cfg.innerRadiusMeters)
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER)
                    .setNotificationResponsiveness(15_000)
                    .build(),
                Geofence.Builder()
                    .setRequestId(GEOFENCE_ID_OUTER_1)
                    .setCircularRegion(cfg.centerLat, cfg.centerLng, cfg.outerRadiusMeters)
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
                    .setNotificationResponsiveness(15_000)
                    .build(),
                Geofence.Builder()
                    .setRequestId(GEOFENCE_ID_OUTER_2)
                    .setCircularRegion(cfg.centerLat, cfg.centerLng, cfg.outerFarRadiusMeters)
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
                    .setNotificationResponsiveness(15_000)
                    .build()
            )

            val request = GeofencingRequest.Builder()
                .setInitialTrigger(
                    GeofencingRequest.INITIAL_TRIGGER_EXIT or GeofencingRequest.INITIAL_TRIGGER_ENTER
                )
                .addGeofences(geofences)
                .build()

            val client = LocationServices.getGeofencingClient(appCtx)
            val pi = buildGeofencePendingIntent(appCtx)
            client.addGeofences(request, pi)
                .addOnSuccessListener {
                    activeRegisteredSignature = sig
                    lastRegistrationEpochMs = System.currentTimeMillis()
                    Log.d(
                        TAG,
                        "Geocerca comunal pasiva activa para ${cfg.comunaName} (inner=${cfg.innerRadiusMeters.toInt()}m, outer1=${cfg.outerRadiusMeters.toInt()}m, outer2=${cfg.outerFarRadiusMeters.toInt()}m)"
                    )
                }
                .addOnFailureListener { e ->
                    Log.w(TAG, "No se pudo registrar geocerca comunal: ${e.message}")
                }
        } catch (t: Throwable) {
            Log.w(TAG, "Error en syncGeofences: ${t.message}")
        }
    }

    fun normalizeComunaSlug(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        val trimmed = raw.trim()
            .replace(
                Regex(
                    "^(comuna\\s+de\\s+|municipalidad\\s+de\\s+|ilustre\\s+municipalidad\\s+de\\s+)",
                    RegexOption.IGNORE_CASE
                ),
                ""
            )
            .uppercase(Locale("es", "CL"))
        val protectedEnye = trimmed.replace("Ñ", "__ENYE__")
        val decomposed = Normalizer.normalize(protectedEnye, Normalizer.Form.NFD)
            .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
        val restored = decomposed.replace("__ENYE__", "Ñ")
        val slug = restored.replace(Regex("[^A-Z0-9Ñ]"), "")
        return when (slug) {
            "MARCHIGUE" -> "MARCHIHUE"
            "SANVICENTEDETAGUATAGUA" -> "SANVICENTE"
            "LLAYLLAY" -> "LLAILLAY"
            "CALERA" -> "LACALERA"
            else -> slug
        }
    }

    fun haversineMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val r = 6371000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val a = sin(dLat / 2.0) * sin(dLat / 2.0) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLng / 2.0) * sin(dLng / 2.0)
        val c = 2.0 * atan2(sqrt(a), sqrt(1.0 - a))
        return r * c
    }

    /**
     * Confirma si una transición `EXIT` corresponde realmente a haber salido de la comuna base
     * (evitando falsos positivos en sectores rurales dentro de la misma comuna cuando cruza `OUTER_1`).
     */
    fun isConfirmedOutsideHomeComuna(
        context: Context,
        cfg: ComunaGeofenceConfig,
        triggeredIds: List<String>,
        triggeringLocation: Location?
    ): Boolean {
        val hitOuter2 = triggeredIds.contains(GEOFENCE_ID_OUTER_2)
        if (triggeringLocation == null) {
            return true
        }
        // Descartar saltos gruesos de antena celular (> 2.8 km de incertidumbre) salvo que supere holgadamente el anillo exterior
        val distHome = haversineMeters(
            cfg.centerLat,
            cfg.centerLng,
            triggeringLocation.latitude,
            triggeringLocation.longitude
        )
        if (triggeringLocation.hasAccuracy() && triggeringLocation.accuracy > 2800f && distHome < cfg.outerFarRadiusMeters + 1500f) {
            return false
        }
        if (distHome < cfg.outerRadiusMeters * 0.88) {
            return false
        }

        // 1. Consulta gratuita al Geocoder nativo del sistema operativo (0 costo, verifica nombre real de la comuna)
        if (cfg.comunaSlug.isNotEmpty() && cfg.comunaSlug != "COMUNA") {
            try {
                if (Geocoder.isPresent()) {
                    val geocoder = Geocoder(context, Locale("es", "CL"))
                    @Suppress("DEPRECATION")
                    val results = geocoder.getFromLocation(
                        triggeringLocation.latitude,
                        triggeringLocation.longitude,
                        2
                    )
                    if (!results.isNullOrEmpty()) {
                        for (addr in results) {
                            val candidates = listOfNotNull(
                                addr.locality,
                                addr.subAdminArea
                            )
                            for (cand in candidates) {
                                val resolvedSlug = normalizeComunaSlug(cand)
                                if (resolvedSlug.length >= 3) {
                                    val sameSlug = resolvedSlug == cfg.comunaSlug ||
                                        resolvedSlug.replace("Ñ", "N") == cfg.comunaSlug.replace("Ñ", "N")
                                    if (sameSlug && !hitOuter2 && distHome < cfg.outerFarRadiusMeters) {
                                        // Sigue en un sector rural perteneciente a su propia comuna: esperar a OUTER_2
                                        return false
                                    }
                                    if (!sameSlug) {
                                        return true
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (_: Throwable) {}
        }

        // 2. Respaldo Voronoi offline contra las comunas vecinas más cercanas
        if (hitOuter2 || distHome >= cfg.outerFarRadiusMeters) {
            return true
        }
        if (cfg.neighbors.isNotEmpty()) {
            var nearestNeighborDist = Double.MAX_VALUE
            for (nb in cfg.neighbors) {
                val dNb = haversineMeters(
                    nb.lat,
                    nb.lng,
                    triggeringLocation.latitude,
                    triggeringLocation.longitude
                )
                if (dNb < nearestNeighborDist) {
                    nearestNeighborDist = dNb
                }
            }
            if (nearestNeighborDist <= distHome * 1.12) {
                return true
            }
        }

        return distHome >= cfg.outerRadiusMeters
    }

    private fun ensureComunaChannel(nm: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (nm.getNotificationChannel(CHANNEL_ID_COMUNA_GEO) == null) {
                val defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                val audioAttrs = AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build()
                val channel = NotificationChannel(
                    CHANNEL_ID_COMUNA_GEO,
                    "Aviso Automático Comuna (0-8 / 0-9)",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Sugerencia rápida para cambiar a 0-8 al salir de la comuna o a 0-9 al regresar"
                    setSound(defaultSoundUri, audioAttrs)
                    enableVibration(true)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    fun postComunaPromptNotification(context: Context, isExitTo08: Boolean) {
        try {
            val appCtx = context.applicationContext
            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureComunaChannel(nm)

            val notifId = if (isExitTo08) NOTIF_ID_COMUNA_EXIT_08 else NOTIF_ID_COMUNA_ENTER_09
            val oppositeNotifId = if (isExitTo08) NOTIF_ID_COMUNA_ENTER_09 else NOTIF_ID_COMUNA_EXIT_08
            nm.cancel(oppositeNotifId)

            val openIntent = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val openPi = PendingIntent.getActivity(
                appCtx,
                notifId,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            // El cambio a 0-8 / 0-9 ya se efectuó automáticamente: el botón ofrece revertirlo en 1 toque si lo desea
            val actionStr = if (isExitTo08) "ACTION_SET_STATUS_09" else "ACTION_SET_STATUS_08"
            val actionLabel = if (isExitTo08) "VOLVER A 0-9" else "MANTENER 0-8"
            val actionIcon = if (isExitTo08) {
                android.R.drawable.checkbox_on_background
            } else {
                android.R.drawable.ic_menu_close_clear_cancel
            }

            val statusActionIntent = Intent(appCtx, NotificationActionReceiver::class.java).apply {
                setPackage(appCtx.packageName)
                action = actionStr
                putExtra("NOTIF_ID", notifId)
            }
            val statusActionPi = PendingIntent.getBroadcast(
                appCtx,
                notifId + 70,
                statusActionIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            val title = if (isExitTo08) "Fuera de la comuna • Estado 0-8" else "En la comuna • Estado 0-9"
            val body = if (isExitTo08) {
                "Saliste de la comuna. Tu estado cambió automáticamente a 0-8."
            } else {
                "Volviste a la comuna. Tu estado cambió automáticamente a 0-9."
            }

            val defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val builder = NotificationCompat.Builder(appCtx, CHANNEL_ID_COMUNA_GEO)
                .setSmallIcon(R.drawable.logo)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
                .setSound(defaultSoundUri)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setContentIntent(openPi)
                .addAction(actionIcon, actionLabel, statusActionPi)

            nm.notify(notifId, builder.build())

            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            prefs.edit()
                .putLong(
                    if (isExitTo08) PREF_COMUNA_LAST_EXIT_NOTIF_MS else PREF_COMUNA_LAST_ENTER_NOTIF_MS,
                    System.currentTimeMillis()
                )
                .apply()
        } catch (t: Throwable) {
            Log.w(TAG, "Error publicando notificación de geocerca comunal: ${t.message}")
        }
    }

    fun shouldSuppressPromptsForRoleOrSilence(prefs: android.content.SharedPreferences): Boolean {
        if (prefs.safePrefBool("MODO_AVION", false) ||
            prefs.safePrefBool("SILENCIO_ABSOLUTO", false) ||
            prefs.safePrefBool("IS_CENTRAL_ACTIVE", false)
        ) {
            return true
        }
        val rango = prefs.safePrefString("USER_RANGO", "").trim().uppercase(Locale.ROOT)
        if (rango == "BOMBERO HONORARIO") return true
        return false
    }

    fun hasBlockingSpecialStatus(estadoRaw: String, especialRaw: String): Boolean {
        val specialSet = setOf(
            "CDS",
            "SUSPENDIDO",
            "LICENCIA",
            "SILENCIO_ABSOLUTO",
            "PERMISO",
            "COMISION_SERVICIO"
        )
        val e1 = estadoRaw.trim().uppercase(Locale.ROOT)
        val e2 = especialRaw.trim().uppercase(Locale.ROOT)
        return specialSet.contains(e1) || (e2.isNotEmpty() && specialSet.contains(e2))
    }

    fun isCooldownElapsed(prefs: android.content.SharedPreferences, isExitTo08: Boolean): Boolean {
        val key = if (isExitTo08) PREF_COMUNA_LAST_EXIT_NOTIF_MS else PREF_COMUNA_LAST_ENTER_NOTIF_MS
        val lastMs = prefs.getLong(key, 0L)
        return (System.currentTimeMillis() - lastMs) >= MIN_NOTIF_COOLDOWN_MS
    }
}

class SentinelComunaGeofenceReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        try {
            val appCtx = context.applicationContext
            if (MainActivity.getEcosystemAppMode(appCtx) != "ONE") return
            if (!SentinelComunaGeofenceManager.isAutoAlertEnabled(appCtx)) return

            val event = GeofencingEvent.fromIntent(intent) ?: return
            if (event.hasError()) {
                Log.w("SentinelComunaGeo", "GeofencingEvent error code=${event.errorCode}")
                return
            }

            val transition = event.geofenceTransition
            if (transition != Geofence.GEOFENCE_TRANSITION_EXIT &&
                transition != Geofence.GEOFENCE_TRANSITION_ENTER
            ) {
                return
            }

            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val userId = prefs.safePrefString("USER_ID", "").trim()
            if (userId.isEmpty()) return

            val cfg = SentinelComunaGeofenceManager.resolveStoredConfig(appCtx) ?: return
            val triggeredIds = event.triggeringGeofences?.mapNotNull { it.requestId } ?: emptyList()
            val trigLoc = event.triggeringLocation

            val pendingResult = goAsync()
            Thread {
                val finished = AtomicBoolean(false)
                val finishPending = {
                    if (finished.compareAndSet(false, true)) {
                        try {
                            pendingResult.finish()
                        } catch (_: Throwable) {}
                    }
                }

                // Timeout máximo de seguridad para BroadcastReceiver (6.5s)
                Handler(Looper.getMainLooper()).postDelayed({ finishPending() }, 6500L)

                try {
                    val prevPresence = prefs.safePrefString(
                        SentinelComunaGeofenceManager.PREF_COMUNA_PRESENCE_STATE,
                        "UNKNOWN"
                    ).trim().uppercase(Locale.ROOT)

                    if (transition == Geofence.GEOFENCE_TRANSITION_EXIT) {
                        val isOuterExit = triggeredIds.contains(SentinelComunaGeofenceManager.GEOFENCE_ID_OUTER_1) ||
                            triggeredIds.contains(SentinelComunaGeofenceManager.GEOFENCE_ID_OUTER_2)
                        if (!isOuterExit) {
                            finishPending()
                            return@Thread
                        }

                        val confirmedOutside = SentinelComunaGeofenceManager.isConfirmedOutsideHomeComuna(
                            appCtx,
                            cfg,
                            triggeredIds,
                            trigLoc
                        )
                        if (!confirmedOutside) {
                            finishPending()
                            return@Thread
                        }

                        // Registrar siempre que salió de la comuna (incluso si ya iba en 0-8, para poder avisarle al volver)
                        prefs.edit()
                            .putString(SentinelComunaGeofenceManager.PREF_COMUNA_PRESENCE_STATE, "OUTSIDE")
                            .apply()

                        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                        nm?.cancel(SentinelComunaGeofenceManager.NOTIF_ID_COMUNA_ENTER_09)

                        // Si ya estaba marcado OUTSIDE o está silenciado / con cooldown activo, no repetir notificación
                        if (prevPresence == "OUTSIDE" ||
                            SentinelComunaGeofenceManager.shouldSuppressPromptsForRoleOrSilence(prefs) ||
                            !SentinelComunaGeofenceManager.isCooldownElapsed(prefs, isExitTo08 = true)
                        ) {
                            finishPending()
                            return@Thread
                        }

                        evaluateLiveStatusAndNotify(appCtx, prefs, userId, isExitTo08 = true, onDone = finishPending)
                        return@Thread
                    }

                    if (transition == Geofence.GEOFENCE_TRANSITION_ENTER) {
                        if (!triggeredIds.contains(SentinelComunaGeofenceManager.GEOFENCE_ID_INNER)) {
                            finishPending()
                            return@Thread
                        }

                        prefs.edit()
                            .putString(SentinelComunaGeofenceManager.PREF_COMUNA_PRESENCE_STATE, "INSIDE")
                            .apply()

                        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                        nm?.cancel(SentinelComunaGeofenceManager.NOTIF_ID_COMUNA_EXIT_08)

                        // Solo sugerir 0-9 si previamente había salido de la comuna (OUTSIDE -> INSIDE)
                        if (prevPresence != "OUTSIDE" ||
                            SentinelComunaGeofenceManager.shouldSuppressPromptsForRoleOrSilence(prefs) ||
                            !SentinelComunaGeofenceManager.isCooldownElapsed(prefs, isExitTo08 = false)
                        ) {
                            finishPending()
                            return@Thread
                        }

                        evaluateLiveStatusAndNotify(appCtx, prefs, userId, isExitTo08 = false, onDone = finishPending)
                        return@Thread
                    }

                    finishPending()
                } catch (t: Throwable) {
                    Log.w("SentinelComunaGeo", "Error procesando evento comunal: ${t.message}")
                    finishPending()
                }
            }.start()
        } catch (t: Throwable) {
            Log.w("SentinelComunaGeo", "Error en SentinelComunaGeofenceReceiver: ${t.message}")
        }
    }

    private fun evaluateLiveStatusAndNotify(
        appCtx: Context,
        prefs: android.content.SharedPreferences,
        userId: String,
        isExitTo08: Boolean,
        onDone: () -> Unit
    ) {
        val evaluated = AtomicBoolean(false)
        val cachedEstado = prefs.safePrefString("USER_ESTADO", "0-9").trim().uppercase(Locale.ROOT)
        val cachedEspecial = prefs.safePrefString("USER_ESTADO_ESPECIAL", "").trim().uppercase(Locale.ROOT)
        val cachedEnServicio = prefs.safePrefString("USER_EN_SERVICIO", "0").trim()

        val decideAndDeliver = { rawEst: String, rawEsp: String, rawSvc: String ->
            if (evaluated.compareAndSet(false, true)) {
                try {
                    val est = rawEst.trim().uppercase(Locale.ROOT)
                    val esp = rawEsp.trim().uppercase(Locale.ROOT)
                    val svc = rawSvc.trim()

                    if (!SentinelComunaGeofenceManager.hasBlockingSpecialStatus(est, esp) &&
                        !SentinelComunaGeofenceManager.shouldSuppressPromptsForRoleOrSilence(prefs)
                    ) {
                        if (isExitTo08) {
                            val isAttendingEmergency =
                                svc.isNotEmpty() && svc != "0" && !svc.startsWith("-")
                            if (est == "0-9" && !isAttendingEmergency) {
                                prefs.edit().putBoolean("COMUNA_AUTO_SWITCHED_TO_08", true).apply()
                                MainActivity.executeAutomaticStatusChangeBlocking(
                                    appCtx,
                                    "0-8",
                                    "SALIDA AUTOMÁTICA DE COMUNA"
                                )
                                SentinelComunaGeofenceManager.postComunaPromptNotification(
                                    appCtx,
                                    isExitTo08 = true
                                )
                            }
                        } else {
                            if (est == "0-8") {
                                val inScheduled08 = SentinelStatusScheduleManager.isCurrentlyInScheduledStatusWindow(
                                    appCtx,
                                    "0-8"
                                )
                                prefs.edit().putBoolean("COMUNA_AUTO_SWITCHED_TO_08", false).apply()
                                if (!inScheduled08) {
                                    MainActivity.executeAutomaticStatusChangeBlocking(
                                        appCtx,
                                        "0-9",
                                        "REGRESO AUTOMÁTICO A COMUNA"
                                    )
                                    SentinelComunaGeofenceManager.postComunaPromptNotification(
                                        appCtx,
                                        isExitTo08 = false
                                    )
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {
                } finally {
                    onDone()
                }
            }
        }

        // Respaldo rápido offline a los 2.8s si hay poca señal en carretera
        Handler(Looper.getMainLooper()).postDelayed({
            decideAndDeliver(cachedEstado, cachedEspecial, cachedEnServicio)
        }, 2800L)

        try {
            MainActivity.initializeDynamicFirebase(appCtx)
            MainActivity.ensureAuthenticatedFirestore(appCtx) { db ->
                db.collection("personal").document(userId).get()
                    .addOnSuccessListener { doc ->
                        if (doc != null && doc.exists()) {
                            val lastSelfMs = prefs.getLong("LAST_SELF_STATUS_TIME", 0L)
                            val useLocalRecent = (System.currentTimeMillis() - lastSelfMs) < 12_000L
                            val liveEst = if (useLocalRecent) {
                                cachedEstado
                            } else {
                                doc.safeString("estado", cachedEstado).ifEmpty { cachedEstado }
                            }
                            val liveEsp = doc.safeString("estadoEspecial", cachedEspecial)
                            val liveSvc = doc.safeString("enServicio", cachedEnServicio)
                            val licencia = doc.safeString("licenciaMedica", "")
                            val susp = doc.safeString("fechaSuspensionFin", "")
                            val perm = (doc.get("permiso") as? Number)?.toInt() ?: 0
                            val cds = (doc.get("cds") as? Number)?.toInt() ?: 0
                            val effectiveEsp = when {
                                liveEsp.isNotEmpty() -> liveEsp
                                susp.isNotEmpty() -> "SUSPENDIDO"
                                licencia.isNotEmpty() -> "LICENCIA"
                                cds == 1 -> "CDS"
                                perm > 0 -> "PERMISO"
                                else -> ""
                            }
                            prefs.edit()
                                .putString("USER_ESTADO", liveEst.trim().uppercase(Locale.ROOT))
                                .putString("USER_ESTADO_ESPECIAL", effectiveEsp)
                                .putString("USER_EN_SERVICIO", liveSvc)
                                .apply()
                            decideAndDeliver(liveEst, effectiveEsp, liveSvc)
                        } else {
                            decideAndDeliver(cachedEstado, cachedEspecial, cachedEnServicio)
                        }
                    }
                    .addOnFailureListener {
                        decideAndDeliver(cachedEstado, cachedEspecial, cachedEnServicio)
                    }
            }
        } catch (_: Throwable) {
            decideAndDeliver(cachedEstado, cachedEspecial, cachedEnServicio)
        }
    }
}
