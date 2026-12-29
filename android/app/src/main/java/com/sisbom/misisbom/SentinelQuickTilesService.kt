package com.sisbom.misisbom

import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.Log
import android.widget.Toast
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.SetOptions
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

object SentinelQuickTilesManager {

    const val PREF_QS_STATUS_TILE_ADDED = "QS_STATUS_TILE_ADDED"
    const val PREF_QS_GATE_TILE_ADDED = "QS_GATE_TILE_ADDED"

    fun isStatusTileAdded(context: Context): Boolean {
        return try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            prefs.safePrefBool(PREF_QS_STATUS_TILE_ADDED, false)
        } catch (_: Throwable) {
            false
        }
    }

    fun isGateTileAdded(context: Context): Boolean {
        return try {
            val appCtx = context.applicationContext
            if (!isUserAuthorizedForGate(appCtx)) return false
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            prefs.safePrefBool(PREF_QS_GATE_TILE_ADDED, false)
        } catch (_: Throwable) {
            false
        }
    }

    fun markStatusTileAdded(context: Context, added: Boolean) {
        try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val prev = prefs.safePrefBool(PREF_QS_STATUS_TILE_ADDED, false)
            if (prev != added) {
                prefs.edit().putBoolean(PREF_QS_STATUS_TILE_ADDED, added).commit()
            }
            MainActivity.notifyWebViewQuickTilesState(appCtx)
        } catch (_: Throwable) {}
    }

    fun markGateTileAdded(context: Context, added: Boolean) {
        try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val prev = prefs.safePrefBool(PREF_QS_GATE_TILE_ADDED, false)
            if (prev != added) {
                prefs.edit().putBoolean(PREF_QS_GATE_TILE_ADDED, added).commit()
            }
            MainActivity.notifyWebViewQuickTilesState(appCtx)
        } catch (_: Throwable) {}
    }

    fun getQuickTilesAddedStateJson(context: Context): String {
        val appCtx = context.applicationContext
        syncQuickTileComponents(appCtx)
        return try {
            JSONObject().apply {
                put("statusTileAdded", isStatusTileAdded(appCtx))
                put("gateTileAdded", isGateTileAdded(appCtx))
            }.toString()
        } catch (_: Throwable) {
            "{\"statusTileAdded\":false,\"gateTileAdded\":false}"
        }
    }

    fun parseFlexibleDoorFlag(raw: Any?): Boolean {
        return when (raw) {
            is Boolean -> raw
            is Number -> raw.toInt() == 1
            is String -> {
                val s = raw.trim().lowercase(Locale.ROOT)
                s == "true" || s == "1" || s == "si" || s == "sí" || s == "s"
            }
            else -> false
        }
    }

    fun extractDoorPermissionFromDoc(doc: DocumentSnapshot): Boolean {
        if (!doc.exists()) return false
        return parseFlexibleDoorFlag(doc.get("puerta")) || parseFlexibleDoorFlag(doc.get("Puerta"))
    }

    fun isCommanderFromPrefsOrFields(
        idRadialRaw: String?,
        rangoRaw: String?,
        modoAdmin: Boolean
    ): Boolean {
        if (modoAdmin) return true
        val rad = (idRadialRaw ?: "").trim()
        if (rad == "1" || rad == "01") return true
        val rangoUp = (rangoRaw ?: "").trim().uppercase(Locale.ROOT)
        return rangoUp.contains("COMANDANTE")
    }

    /**
     * Evalúa estrictamente si el usuario activo tiene permiso para ver y usar el botón "Abrir Portón":
     * - Debe estar en modo `SENTINEL ONE` con sesión iniciada (`USER_ID` no vacío).
     * - Debe cumplir al menos una de las condiciones canónicas de `ProfileDrawer.jsx`:
     *   1) `USER_PUERTA_PERM == true` (campo `puerta` en `personal/{idRegistro}`),
     *   2) Comandante / Modo Admin (`idRadial == "1"`, `cargo` Comandante o `modoAdmin`),
     *   3) Operador de Central actualmente en turno (`IS_CENTRAL_ACTIVE == true`),
     *   4) `USER_CAN_OPEN_DOOR_OVERRIDE == true` sincronizado en vivo desde `SENTINEL ONE`.
     */
    fun isUserAuthorizedForGate(context: Context): Boolean {
        return try {
            val appCtx = context.applicationContext
            if (MainActivity.getEcosystemAppMode(appCtx) != "ONE") return false
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val userId = prefs.safePrefString("USER_ID", "").trim()
            if (userId.isEmpty()) return false

            val puertaPerm = prefs.safePrefBool("USER_PUERTA_PERM", false)
            val centralTurn = prefs.safePrefBool("IS_CENTRAL_ACTIVE", false)
            val modoAdmin = prefs.safePrefBool("USER_MODO_ADMIN", false)
            val explicitOverride = prefs.safePrefBool("USER_CAN_OPEN_DOOR_EFFECTIVE", false)
            val idRadial = prefs.safePrefString("USER_ID_RADIAL", "")
            val rango = prefs.safePrefString("USER_RANGO", "")

            puertaPerm ||
                centralTurn ||
                explicitOverride ||
                isCommanderFromPrefsOrFields(idRadial, rango, modoAdmin)
        } catch (_: Throwable) {
            false
        }
    }

    fun isStatusTileOperationalForSession(context: Context): Boolean {
        return try {
            val appCtx = context.applicationContext
            if (MainActivity.getEcosystemAppMode(appCtx) != "ONE") return false
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            prefs.safePrefString("USER_ID", "").trim().isNotEmpty()
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Habilita o deshabilita dinámicamente los `TileService` en Android PackageManager:
     * - `SentinelStatusTileService` (`0-9` / `0-8`): habilitado para TODOS los bomberos en modo `ONE`.
     * - `SentinelGateTileService` (`Abrir Portón`): habilitado ÚNICAMENTE para quienes están autorizados (`isUserAuthorizedForGate`).
     *   Si el bombero no tiene permiso de portón, el botón ni siquiera aparece en el Centro de Control de Android.
     */
    fun syncQuickTileComponents(context: Context) {
        try {
            val appCtx = context.applicationContext
            val pm = appCtx.packageManager
            val modeIsOne = MainActivity.getEcosystemAppMode(appCtx) == "ONE"
            val canGate = isUserAuthorizedForGate(appCtx)

            val statusComp = ComponentName(appCtx, SentinelStatusTileService::class.java)
            val desiredStatusState = if (modeIsOne) {
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            } else {
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            }
            if (pm.getComponentEnabledSetting(statusComp) != desiredStatusState) {
                pm.setComponentEnabledSetting(
                    statusComp,
                    desiredStatusState,
                    PackageManager.DONT_KILL_APP
                )
            }

            val gateComp = ComponentName(appCtx, SentinelGateTileService::class.java)
            val desiredGateState = if (canGate) {
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            } else {
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            }
            if (pm.getComponentEnabledSetting(gateComp) != desiredGateState) {
                pm.setComponentEnabledSetting(
                    gateComp,
                    desiredGateState,
                    PackageManager.DONT_KILL_APP
                )
            }
            if (!canGate) {
                val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
                if (prefs.safePrefBool(PREF_QS_GATE_TILE_ADDED, false)) {
                    prefs.edit().putBoolean(PREF_QS_GATE_TILE_ADDED, false).apply()
                    MainActivity.notifyWebViewQuickTilesState(appCtx)
                }
            }

            if (modeIsOne) {
                try {
                    TileService.requestListeningState(appCtx, statusComp)
                } catch (_: Throwable) {}
            }
            if (canGate) {
                try {
                    TileService.requestListeningState(appCtx, gateComp)
                } catch (_: Throwable) {}
            }
        } catch (e: Throwable) {
            Log.w("SENTINEL_TILES", "Aviso sincronizando Quick Settings Tiles: ${e.message}")
        }
    }

    /**
     * Genera un ícono monocromo blanco nítido de 96x96 px con el código objetivo ("09" o "08")
     * para que incluso en Centros de Control compactos (ej. Xiaomi HyperOS / Samsung One UI)
     * se lea claramente "09" cuando está en 0-8 y "08" cuando está en 0-9.
     */
    fun buildStatusActionBadgeIcon(codeText: String): Icon {
        val size = 96
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)

        val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = 6.5f
        }
        val rect = RectF(9f, 15f, size - 9f, size - 15f)
        canvas.drawRoundRect(rect, 20f, 20f, borderPaint)

        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.FILL
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textSize = 42f
            textAlign = Paint.Align.CENTER
            letterSpacing = -0.02f
        }
        val fm = textPaint.fontMetrics
        val centerY = (size / 2f) - ((fm.ascent + fm.descent) / 2f)
        canvas.drawText(codeText, size / 2f, centerY, textPaint)

        return Icon.createWithBitmap(bmp)
    }

    fun formatShortFirefighterName(fullNameRaw: String?): String {
        val parts = (fullNameRaw ?: "SENTINEL ONE")
            .trim()
            .uppercase(Locale.ROOT)
            .split(Regex("\\s+"))
            .filter { it.isNotEmpty() }
        return when {
            parts.isEmpty() -> "SENTINEL ONE"
            parts.size == 1 -> parts[0]
            parts.size == 2 -> "${parts[0]} ${parts[1]}"
            parts.size == 3 -> "${parts[0]} ${parts[1]}"
            else -> "${parts[0]} ${parts[parts.size - 2]}"
        }
    }

    fun vibratePattern(context: Context, pattern: LongArray) {
        try {
            val vib: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vib?.hasVibrator() == true) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if (pattern.size == 1) {
                        vib.vibrate(VibrationEffect.createOneShot(pattern[0], VibrationEffect.DEFAULT_AMPLITUDE))
                    } else {
                        vib.vibrate(VibrationEffect.createWaveform(pattern, -1))
                    }
                } else {
                    @Suppress("DEPRECATION")
                    if (pattern.size == 1) vib.vibrate(pattern[0]) else vib.vibrate(pattern, -1)
                }
            }
        } catch (_: Throwable) {}
    }

    fun requestAddStatusTile(context: Context) {
        val appCtx = context.applicationContext
        syncQuickTileComponents(appCtx)
        if (!isStatusTileOperationalForSession(appCtx)) {
            showMainToast(appCtx, "Inicie sesión primero en SENTINEL ONE.")
            return
        }
        val comp = ComponentName(appCtx, SentinelStatusTileService::class.java)
        requestSystemAddTile(
            context = context,
            comp = comp,
            label = "SENTINEL 0-9 / 0-8",
            icon = buildStatusActionBadgeIcon("09"),
            onConfirmedAdded = { markStatusTileAdded(appCtx, true) }
        )
    }

    fun requestAddGateTile(context: Context) {
        val appCtx = context.applicationContext
        syncQuickTileComponents(appCtx)
        if (!isUserAuthorizedForGate(appCtx)) {
            showMainToast(appCtx, "Su usuario no tiene habilitada la apertura de portón.")
            return
        }
        val comp = ComponentName(appCtx, SentinelGateTileService::class.java)
        requestSystemAddTile(
            context = context,
            comp = comp,
            label = "Abrir Portón Cuartel",
            icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_gate_closed),
            onConfirmedAdded = { markGateTileAdded(appCtx, true) }
        )
    }

    private fun requestSystemAddTile(
        context: Context,
        comp: ComponentName,
        label: String,
        icon: Icon,
        onConfirmedAdded: () -> Unit
    ) {
        val appCtx = context.applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                val sbm = context.getSystemService(StatusBarManager::class.java)
                if (sbm != null) {
                    sbm.requestAddTileService(
                        comp,
                        label,
                        icon,
                        context.mainExecutor
                    ) { resultCode ->
                        when (resultCode) {
                            StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED -> {
                                onConfirmedAdded()
                                showMainToast(appCtx, "Botón '$label' agregado al Centro de Control.")
                            }
                            StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED -> {
                                onConfirmedAdded()
                                showMainToast(appCtx, "El botón '$label' ya está en tu Centro de Control.")
                            }
                            StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED ->
                                Unit
                            else ->
                                showMainToast(
                                    appCtx,
                                    "Desliza el Centro de Control arriba a la derecha y toca Editar para agregar '$label'."
                                )
                        }
                    }
                    return
                }
            } catch (_: Throwable) {}
        }
        showMainToast(
            appCtx,
            "Desliza el Centro de Control arriba a la derecha y toca Editar (lápiz) para agregar '$label'."
        )
    }

    fun showMainToast(context: Context, message: String) {
        Handler(Looper.getMainLooper()).post {
            try {
                Toast.makeText(context.applicationContext, message, Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {}
        }
    }
}

/**
 * Quick Settings Tile 1 (Para TODOS los bomberos):
 * - Si el bombero está en `0-8`, muestra botón `09` ("Pasar a 0-9" / "Actual: 0-8") y al tocarlo pasa a `0-9`.
 * - Si el bombero está en `0-9`, muestra botón `08` ("Pasar a 0-8" / "Actual: 0-9") y al tocarlo pasa a `0-8`.
 */
class SentinelStatusTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        SentinelQuickTilesManager.markStatusTileAdded(applicationContext, true)
        refreshTileFromLocalPrefs()
        syncLiveStatusFromFirestoreAsync()
    }

    override fun onTileAdded() {
        super.onTileAdded()
        SentinelQuickTilesManager.markStatusTileAdded(applicationContext, true)
        refreshTileFromLocalPrefs()
    }

    override fun onTileRemoved() {
        super.onTileRemoved()
        SentinelQuickTilesManager.markStatusTileAdded(applicationContext, false)
    }

    private fun refreshTileFromLocalPrefs() {
        val tile = qsTile ?: return
        val appCtx = applicationContext
        repairSisBomPrefsTypes(appCtx)
        val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
        val mode = MainActivity.getEcosystemAppMode(appCtx)
        val userId = prefs.safePrefString("USER_ID", "").trim()

        if (mode != "ONE" || userId.isEmpty()) {
            tile.state = Tile.STATE_UNAVAILABLE
            tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_status_09)
            tile.label = "Estado 09 / 08"
            setTileSubtitle(tile, "Inicie sesión")
            tile.updateTile()
            return
        }

        val rango = prefs.safePrefString("USER_RANGO", "").trim().uppercase(Locale.ROOT)
        val userEstado = prefs.safePrefString("USER_ESTADO", "0-9").trim().uppercase(Locale.ROOT)
        val estadoEspecial = prefs.safePrefString("USER_ESTADO_ESPECIAL", "").trim().uppercase(Locale.ROOT)
        val isAirplane = prefs.safePrefBool("MODO_AVION", false) || prefs.safePrefBool("SILENCIO_ABSOLUTO", false)

        if (rango == "BOMBERO HONORARIO") {
            tile.state = Tile.STATE_UNAVAILABLE
            tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_status_09)
            tile.label = "Honorario"
            setTileSubtitle(tile, "Sin cambio 09/08")
            tile.updateTile()
            return
        }

        if (userEstado == "SUSPENDIDO" || estadoEspecial == "SUSPENDIDO") {
            tile.state = Tile.STATE_UNAVAILABLE
            tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_status_08)
            tile.label = "Suspendido"
            setTileSubtitle(tile, "No disponible")
            tile.updateTile()
            return
        }

        val isCurrently09 = (userEstado == "0-9") && !isAirplane
        if (isCurrently09) {
            // Está en 0-9 -> el botón ofrece pasar a 0-8 (ícono "08") y se muestra encendido
            tile.state = Tile.STATE_ACTIVE
            tile.icon = SentinelQuickTilesManager.buildStatusActionBadgeIcon("08")
            tile.label = "Pasar a 0-8"
            setTileSubtitle(tile, "Actual: 0-9")
        } else {
            // Está en 0-8 (o Permiso/Licencia/CDS) -> el botón ofrece pasar a 0-9 (ícono "09") y se muestra apagado
            tile.state = Tile.STATE_INACTIVE
            tile.icon = SentinelQuickTilesManager.buildStatusActionBadgeIcon("09")
            tile.label = "Pasar a 0-9"
            val currentDisplay = when {
                isAirplane -> "Modo Silencio"
                userEstado in listOf("PERMISO", "LICENCIA", "CDS") -> userEstado
                else -> "0-8"
            }
            setTileSubtitle(tile, "Actual: $currentDisplay")
        }
        tile.updateTile()
    }

    private fun syncLiveStatusFromFirestoreAsync() {
        val appCtx = applicationContext
        if (MainActivity.getEcosystemAppMode(appCtx) != "ONE") return
        val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
        val userId = prefs.safePrefString("USER_ID", "").trim()
        if (userId.isEmpty()) return

        MainActivity.ensureAuthenticatedFirestore(appCtx) { db ->
            db.collection("personal").document(userId).get()
                .addOnSuccessListener { doc ->
                    if (doc == null || !doc.exists()) return@addOnSuccessListener
                    val remoteEstadoRaw = doc.safeString("estado").trim().uppercase(Locale.ROOT)
                    if (remoteEstadoRaw.isEmpty()) return@addOnSuccessListener

                    val lastSelfTime = prefs.getLong("LAST_SELF_STATUS_TIME", 0L)
                    if (System.currentTimeMillis() - lastSelfTime < 6_000L) {
                        return@addOnSuccessListener
                    }

                    val remoteEnServicio = doc.safeString("enServicio").trim()
                    val remotePuerta = SentinelQuickTilesManager.extractDoorPermissionFromDoc(doc)
                    val remoteRango = doc.safeString("rango").ifEmpty { doc.safeString("cargo") }
                    val remoteRadial = doc.safeString("idRadial")
                    val remoteAdmin = doc.safeBool("modoAdmin") || doc.safeBool("ModoAdmin")

                    val edit = prefs.edit()
                        .putString("USER_ESTADO", remoteEstadoRaw)
                        .putString("IS_UNAVAILABLE", (remoteEstadoRaw != "0-9").toString())
                        .putString("USER_EN_SERVICIO", remoteEnServicio)
                        .putBoolean("USER_PUERTA_PERM", remotePuerta)
                        .putBoolean("USER_MODO_ADMIN", remoteAdmin)
                    if (remoteRango.isNotEmpty()) edit.putString("USER_RANGO", remoteRango)
                    if (remoteRadial.isNotEmpty()) edit.putString("USER_ID_RADIAL", remoteRadial)
                    edit.apply()

                    Handler(Looper.getMainLooper()).post {
                        try {
                            refreshTileFromLocalPrefs()
                            SentinelQuickTilesManager.syncQuickTileComponents(appCtx)
                        } catch (_: Throwable) {}
                    }
                }
        }
    }

    override fun onClick() {
        super.onClick()
        val appCtx = applicationContext
        SentinelQuickTilesManager.markStatusTileAdded(appCtx, true)
        repairSisBomPrefsTypes(appCtx)
        val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
        val mode = MainActivity.getEcosystemAppMode(appCtx)
        val userId = prefs.safePrefString("USER_ID", "").trim()

        if (mode != "ONE" || userId.isEmpty()) {
            SentinelQuickTilesManager.showMainToast(appCtx, "Inicie sesión en SENTINEL ONE.")
            refreshTileFromLocalPrefs()
            return
        }

        val rango = prefs.safePrefString("USER_RANGO", "").trim().uppercase(Locale.ROOT)
        val prevEstado = prefs.safePrefString("USER_ESTADO", "0-9").trim().uppercase(Locale.ROOT)
        val estadoEspecial = prefs.safePrefString("USER_ESTADO_ESPECIAL", "").trim().uppercase(Locale.ROOT)
        val isAirplane = prefs.safePrefBool("MODO_AVION", false) || prefs.safePrefBool("SILENCIO_ABSOLUTO", false)
        val enServicio = prefs.safePrefString("USER_EN_SERVICIO", "").trim()

        if (rango == "BOMBERO HONORARIO" || prevEstado == "SUSPENDIDO" || estadoEspecial == "SUSPENDIDO") {
            SentinelQuickTilesManager.vibratePattern(appCtx, longArrayOf(0, 70, 50, 70))
            refreshTileFromLocalPrefs()
            return
        }

        val isCurrently09 = (prevEstado == "0-9") && !isAirplane
        val isAttendingActiveService =
            enServicio.isNotEmpty() && enServicio != "0" && !enServicio.startsWith("-")

        if (isCurrently09 && isAttendingActiveService) {
            SentinelQuickTilesManager.vibratePattern(appCtx, longArrayOf(0, 70, 50, 70))
            SentinelQuickTilesManager.showMainToast(
                appCtx,
                "Estás asistiendo a un servicio activo — no puedes pasar a 0-8."
            )
            refreshTileFromLocalPrefs()
            return
        }

        val targetStatus = if (isCurrently09) "0-8" else "0-9"
        val optimisticTs = System.currentTimeMillis()
        val userName = prefs.safePrefString("USER_NOMBRE", "BOMBERO").trim().uppercase(Locale.ROOT)

        // 1. Actualización local instantánea (0ms) en Tile + SharedPreferences + WebView
        val editor = prefs.edit()
            .putString("USER_ESTADO", targetStatus)
            .putString("IS_UNAVAILABLE", (targetStatus != "0-9").toString())
            .putString("USER_ESTADO_ESPECIAL", "")
            .putString("LAST_SELF_STATUS_CHANGE", targetStatus)
            .putLong("LAST_SELF_STATUS_TIME", optimisticTs)

        if (targetStatus == "0-9") {
            editor.putBoolean("MODO_AVION", false)
            editor.putBoolean("SILENCIO_ABSOLUTO", false)
        } else {
            editor.putString("USER_EN_SERVICIO", "0")
            SoundPlayer.stop(appCtx)
        }

        for (storageKey in arrayOf("fire_user", "WEBSTORAGE_@sentinel_one_v3_user_session")) {
            val rawJson = prefs.getString(storageKey, null)
            if (!rawJson.isNullOrBlank()) {
                try {
                    val j = JSONObject(rawJson)
                    j.put("estado", targetStatus)
                    j.put("estadoEspecial", "")
                    if (targetStatus == "0-8") j.put("enServicio", "0")
                    j.put("_metaTimestamp", optimisticTs)
                    editor.putString(storageKey, j.toString())
                } catch (_: Throwable) {}
            }
        }
        editor.commit()

        SentinelQuickTilesManager.vibratePattern(
            appCtx,
            if (targetStatus == "0-9") longArrayOf(45L) else longArrayOf(0L, 40L, 45L, 40L)
        )
        refreshTileFromLocalPrefs()
        NotificationHelper.ensureChannels(appCtx)
        SentinelComunaGeofenceManager.cancelComunaStatusNotifications(appCtx)
        MainActivity.notifyWebViewStatusChange(targetStatus, optimisticTs)
        DispatchForegroundService.evaluateLocationTrackingNow(appCtx)

        val statusHuman = if (targetStatus == "0-9") "0-9 (En Servicio)" else "0-8 (Fuera de Servicio)"
        SentinelQuickTilesManager.showMainToast(appCtx, "SENTINEL ONE: $statusHuman")

        // 2. Escritura canónica autenticada en segundo plano a Firestore (`personal/{id}` + `personal/{id}/estados/{ts}`)
        Thread {
            try {
                val accurateNow = MainActivity.resolveAccurateEpochMsBlocking()
                val latch = CountDownLatch(1)
                MainActivity.ensureAuthenticatedFirestore(appCtx) { authedDb ->
                    val personUpdate = hashMapOf<String, Any>(
                        "estado" to targetStatus,
                        "licenciaMedica" to "",
                        "fechaSuspensionFin" to "",
                        "permiso" to 0,
                        "cds" to 0,
                        "_changedByCentral" to false,
                        "_metaTimestamp" to accurateNow,
                        "_fieldTimestamps" to mapOf("estado" to accurateNow)
                    )
                    if (targetStatus == "0-8") {
                        personUpdate["enServicio"] = "0"
                    }
                    val histDoc = hashMapOf<String, Any>(
                        "idEstado" to accurateNow.toString(),
                        "estado" to targetStatus,
                        "estadoAnterior" to prevEstado,
                        "origen" to "ONE_CENTRO_CONTROL",
                        "modificadoPor" to userName,
                        "enServicio" to if (targetStatus == "0-8") "0" else enServicio.ifEmpty { "0" },
                        "timestamp" to accurateNow,
                        "_metaTimestamp" to accurateNow
                    )
                    authedDb.collection("personal").document(userId)
                        .collection("estados").document(accurateNow.toString())
                        .set(histDoc, SetOptions.merge())

                    if (targetStatus == "0-8") {
                        try {
                            MainActivity.getActiveRtdb(appCtx)
                                ?.getReference("telemetria/bomberos/$userId")
                                ?.removeValue()
                        } catch (_: Throwable) {}
                    }

                    authedDb.collection("personal").document(userId)
                        .set(personUpdate, SetOptions.merge())
                        .addOnCompleteListener { latch.countDown() }
                }
                latch.await(5500, TimeUnit.MILLISECONDS)
            } catch (e: Throwable) {
                Log.w("SENTINEL_TILES", "Error sincronizando cambio 09/08 desde QuickTile: ${e.message}")
            }
        }.start()
    }

    private fun setTileSubtitle(tile: Tile, subtitle: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = subtitle
        }
    }
}

/**
 * Quick Settings Tile 2 (EXCLUSIVO para bomberos habilitados para abrir portón):
 * - Si el usuario NO está autorizado, el servicio permanece deshabilitado (`COMPONENT_ENABLED_STATE_DISABLED`)
 *   para que ni siquiera aparezca en la lista de botones de Android.
 * - Exige pantalla desbloqueada (`unlockAndRun`) y ejecuta la apertura directa en 1 solo toque con enfriamiento anti-rebote.
 */
class SentinelGateTileService : TileService() {

    private enum class GateVisualState {
        IDLE,
        OPENING,
        OPENED
    }

    private val uiHandler = Handler(Looper.getMainLooper())
    @Volatile
    private var visualState: GateVisualState = GateVisualState.IDLE

    override fun onStartListening() {
        super.onStartListening()
        if (SentinelQuickTilesManager.isUserAuthorizedForGate(applicationContext)) {
            SentinelQuickTilesManager.markGateTileAdded(applicationContext, true)
        }
        renderGateTile()
    }

    override fun onTileAdded() {
        super.onTileAdded()
        if (SentinelQuickTilesManager.isUserAuthorizedForGate(applicationContext)) {
            SentinelQuickTilesManager.markGateTileAdded(applicationContext, true)
        }
        renderGateTile()
    }

    override fun onTileRemoved() {
        super.onTileRemoved()
        SentinelQuickTilesManager.markGateTileAdded(applicationContext, false)
    }

    override fun onStopListening() {
        super.onStopListening()
    }

    private fun renderGateTile() {
        val tile = qsTile ?: return
        val appCtx = applicationContext

        if (!SentinelQuickTilesManager.isUserAuthorizedForGate(appCtx)) {
            tile.state = Tile.STATE_UNAVAILABLE
            tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_gate_closed)
            tile.label = "Abrir Portón"
            setTileSubtitle(tile, "No habilitado")
            tile.updateTile()
            SentinelQuickTilesManager.syncQuickTileComponents(appCtx)
            return
        }

        when (visualState) {
            GateVisualState.IDLE -> {
                tile.state = Tile.STATE_INACTIVE
                tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_gate_closed)
                tile.label = "Abrir Portón"
                setTileSubtitle(tile, "Toque para abrir")
            }
            GateVisualState.OPENING -> {
                tile.state = Tile.STATE_ACTIVE
                tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_gate_open)
                tile.label = "Abriendo..."
                setTileSubtitle(tile, "Enviando orden")
            }
            GateVisualState.OPENED -> {
                tile.state = Tile.STATE_ACTIVE
                tile.icon = Icon.createWithResource(appCtx, R.drawable.ic_qs_gate_open)
                tile.label = "Portón Abierto"
                setTileSubtitle(tile, "Orden enviada")
            }
        }
        tile.updateTile()
    }

    override fun onClick() {
        super.onClick()
        val appCtx = applicationContext
        if (!SentinelQuickTilesManager.isUserAuthorizedForGate(appCtx)) {
            SentinelQuickTilesManager.vibratePattern(appCtx, longArrayOf(0, 70, 50, 70))
            SentinelQuickTilesManager.showMainToast(appCtx, "No tiene habilitada la apertura de portón.")
            renderGateTile()
            return
        }

        if (isLocked) {
            unlockAndRun {
                handleUnlockedAuthorizedTap()
            }
        } else {
            handleUnlockedAuthorizedTap()
        }
    }

    private fun handleUnlockedAuthorizedTap() {
        val appCtx = applicationContext
        if (!SentinelQuickTilesManager.isUserAuthorizedForGate(appCtx)) {
            renderGateTile()
            return
        }
        if (visualState == GateVisualState.OPENING || visualState == GateVisualState.OPENED) {
            return
        }

        // Apertura inmediata en 1 toque hacia SENTINEL CAD / ESP32 (sin demora previa de lectura)
        visualState = GateVisualState.OPENING
        SentinelQuickTilesManager.vibratePattern(appCtx, longArrayOf(0L, 50L))
        renderGateTile()

        val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
        val userId = prefs.safePrefString("USER_ID", "").trim()
        val fullName = prefs.safePrefString("USER_NOMBRE", "SENTINEL ONE")
        val shortCaller = SentinelQuickTilesManager.formatShortFirefighterName(fullName)
        val compania = prefs.safePrefString("USER_COMPANIA", "1").ifBlank { "1" }

        Thread {
            try {
                val accurateTs = MainActivity.resolveAccurateEpochMsBlocking()
                val logId = "SOL-$accurateTs"
                val delivered = MainActivity.executeAuthenticatedDoorOpenBlocking(
                    appCtx,
                    shortCaller,
                    userId,
                    compania,
                    logId,
                    null,
                    accurateTs
                )

                uiHandler.post {
                    if (delivered) {
                        visualState = GateVisualState.OPENED
                        SentinelQuickTilesManager.vibratePattern(appCtx, longArrayOf(0L, 45L, 55L, 80L))
                        renderGateTile()
                        SentinelQuickTilesManager.showMainToast(
                            appCtx,
                            "Portón del cuartel: orden de apertura enviada."
                        )
                        uiHandler.postDelayed({
                            visualState = GateVisualState.IDLE
                            renderGateTile()
                        }, 2400L)
                    } else {
                        visualState = GateVisualState.IDLE
                        SentinelQuickTilesManager.vibratePattern(appCtx, longArrayOf(0L, 70L, 50L, 70L))
                        renderGateTile()
                        SentinelQuickTilesManager.showMainToast(
                            appCtx,
                            "Sin conexión para enviar la apertura de portón."
                        )
                    }
                }

                // Sincronizar permiso en segundo plano sin retrasar el pulso de apertura
                if (userId.isNotEmpty()) {
                    MainActivity.ensureAuthenticatedFirestore(appCtx) { db ->
                        db.collection("personal").document(userId).get()
                            .addOnSuccessListener { doc ->
                                if (doc != null && doc.exists()) {
                                    val isActivo = doc.get("activo") != false
                                    val hasPuerta = SentinelQuickTilesManager.extractDoorPermissionFromDoc(doc)
                                    val idRad = doc.safeString("idRadial")
                                    val cargo = doc.safeString("rango").ifEmpty { doc.safeString("cargo") }
                                    val isAdmin = doc.safeBool("modoAdmin") || doc.safeBool("ModoAdmin")
                                    val isCentralTurn = prefs.safePrefBool("IS_CENTRAL_ACTIVE", false)
                                    val isCmd = SentinelQuickTilesManager.isCommanderFromPrefsOrFields(idRad, cargo, isAdmin)
                                    val allowedNow = isActivo && (hasPuerta || isCmd || isCentralTurn)
                                    prefs.edit()
                                        .putBoolean("USER_PUERTA_PERM", hasPuerta)
                                        .putBoolean("USER_MODO_ADMIN", isAdmin)
                                        .putBoolean("USER_CAN_OPEN_DOOR_EFFECTIVE", allowedNow)
                                        .apply()
                                    if (!allowedNow) {
                                        SentinelQuickTilesManager.syncQuickTileComponents(appCtx)
                                    }
                                }
                            }
                    }
                }
            } catch (e: Throwable) {
                Log.w("SENTINEL_TILES", "Error abriendo portón desde QuickTile: ${e.message}")
                uiHandler.post {
                    visualState = GateVisualState.IDLE
                    renderGateTile()
                    SentinelQuickTilesManager.showMainToast(
                        appCtx,
                        "No se pudo enviar la orden de apertura. Verifique conexión."
                    )
                }
            }
        }.start()
    }

    private fun setTileSubtitle(tile: Tile, subtitle: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = subtitle
        }
    }
}
