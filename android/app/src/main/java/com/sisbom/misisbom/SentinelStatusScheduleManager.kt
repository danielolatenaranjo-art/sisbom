package com.sisbom.misisbom

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Programador Nativo Automático de Estado `0-8` / `0-9` por Días y Horarios (`AlarmManager`).
 *
 * - 0% consumo continuo de batería (sin servicios en primer plano ni polling: despierta por `AlarmManager`
 *   únicamente en el minuto exacto de inicio o término de cada bloque horario).
 * - Disparo por flanco (`STATUS_SCHEDULE_APPLIED_SLOTS_JSON`): si el bombero cambia manualmente su estado
 *   a mitad de jornada (ej. sale temprano del trabajo y marca `0-9`), el sistema respeta su cambio manual
 *   y NO lo fuerza de vuelta a `0-8` hasta el siguiente día programado.
 */
object SentinelStatusScheduleManager {

    private const val TAG = "SentinelStatusSched"
    const val ACTION_STATUS_SCHEDULE_ALARM = "com.sisbom.misisbom.ACTION_STATUS_SCHEDULE_ALARM"

    const val PREF_STATUS_SCHEDULE_JSON = "STATUS_SCHEDULE_CONFIG_JSON"
    private const val PREF_APPLIED_SLOTS_JSON = "STATUS_SCHEDULE_APPLIED_SLOTS_JSON"
    private const val SCHEDULE_ALARM_REQ_CODE = 3185
    private const val NOTIF_ID_SCHEDULE_AUTO = 3188
    private const val CHANNEL_ID_SCHEDULE_AUTO = "sisbom_status_schedule_auto_v1"

    data class ScheduleRule(
        val id: String,
        val enabled: Boolean,
        val days: Set<Int>, // 0 = Domingo, 1 = Lunes .. 6 = Sábado (idéntico a JS Date.getDay())
        val startHour: Int,
        val startMinute: Int,
        val endHour: Int,
        val endMinute: Int,
        val targetStatus: String, // "0-8" o "0-9"
        val revertOnEnd: Boolean
    ) {
        val startTotalMin: Int get() = startHour * 60 + startMinute
        val endTotalMin: Int get() = endHour * 60 + endMinute
        val isOvernight: Boolean get() = endTotalMin <= startTotalMin

        fun formatRangeLabel(): String {
            return String.format(
                Locale.US,
                "%02d:%02d - %02d:%02d",
                startHour,
                startMinute,
                endHour,
                endMinute
            )
        }
    }

    data class StatusScheduleConfig(
        val enabled: Boolean,
        val rules: List<ScheduleRule>,
        val updatedAt: Long
    )

    private fun parseTimeParts(raw: String?, fallbackH: Int, fallbackM: Int): Pair<Int, Int> {
        val clean = (raw ?: "").trim()
        val parts = clean.split(":")
        if (parts.size >= 2) {
            val h = parts[0].trim().toIntOrNull()
            val m = parts[1].trim().toIntOrNull()
            if (h != null && m != null && h in 0..23 && m in 0..59) {
                return Pair(h, m)
            }
        }
        return Pair(fallbackH, fallbackM)
    }

    fun getStoredConfigJson(context: Context): String {
        return try {
            val prefs = context.applicationContext.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            prefs.safePrefString(PREF_STATUS_SCHEDULE_JSON, "")
        } catch (_: Throwable) {
            ""
        }
    }

    fun parseConfig(rawJson: String?): StatusScheduleConfig {
        val clean = (rawJson ?: "").trim()
        if (clean.isEmpty() || clean == "null") {
            return StatusScheduleConfig(enabled = false, rules = emptyList(), updatedAt = 0L)
        }
        return try {
            val obj = JSONObject(clean)
            val masterEnabled = obj.optBoolean("enabled", false)
            val updatedAt = obj.optLong("updatedAt", 0L)
            val arr = obj.optJSONArray("rules") ?: JSONArray()
            val parsedRules = ArrayList<ScheduleRule>()

            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                val id = r.optString("id", "rule_${i + 1}").trim().ifEmpty { "rule_${i + 1}" }
                val ruleEnabled = r.optBoolean("enabled", true)
                val daysSet = HashSet<Int>()
                val rawDays = r.optJSONArray("days")
                if (rawDays != null) {
                    for (dIdx in 0 until rawDays.length()) {
                        val dVal = rawDays.optInt(dIdx, -1)
                        if (dVal in 0..6) daysSet.add(dVal)
                    }
                }
                if (daysSet.isEmpty()) continue

                val (sh, sm) = parseTimeParts(r.optString("startTime", "08:00"), 8, 0)
                val (eh, em) = parseTimeParts(r.optString("endTime", "18:00"), 18, 0)
                val rawTarget = r.optString("targetStatus", "0-8").trim().uppercase(Locale.ROOT)
                val targetStatus = if (rawTarget == "0-9") "0-9" else "0-8"
                val revertOnEnd = r.optBoolean("revertOnEnd", true)

                parsedRules.add(
                    ScheduleRule(
                        id = id,
                        enabled = ruleEnabled,
                        days = daysSet,
                        startHour = sh,
                        startMinute = sm,
                        endHour = eh,
                        endMinute = em,
                        targetStatus = targetStatus,
                        revertOnEnd = revertOnEnd
                    )
                )
            }
            StatusScheduleConfig(
                enabled = masterEnabled,
                rules = parsedRules,
                updatedAt = updatedAt
            )
        } catch (_: Throwable) {
            StatusScheduleConfig(enabled = false, rules = emptyList(), updatedAt = 0L)
        }
    }

    fun resolveStoredConfig(context: Context): StatusScheduleConfig {
        return parseConfig(getStoredConfigJson(context))
    }

    private fun calendarDayToJsDay(cal: Calendar): Int {
        // Calendar.SUNDAY == 1 .. Calendar.SATURDAY == 7 -> 0..6
        return (cal.get(Calendar.DAY_OF_WEEK) - 1).coerceIn(0, 6)
    }

    fun hasActiveRuleForToday(context: Context): Boolean {
        val cfg = resolveStoredConfig(context)
        if (!cfg.enabled) return false
        val cal = Calendar.getInstance()
        val todayJs = calendarDayToJsDay(cal)
        return cfg.rules.any { it.enabled && it.days.contains(todayJs) }
    }

    /**
     * Verifica si en este instante exacto el usuario se encuentra dentro de una ventana horaria activa
     * cuyo `targetStatus` coincide con `expectedStatus` (ej. `"0-8"`), para que el regreso a la comuna
     * no lo cambie a `0-9` en medio de su horario laboral `0-8`.
     */
    fun isCurrentlyInScheduledStatusWindow(
        context: Context,
        expectedStatus: String = "0-8",
        nowMillis: Long = System.currentTimeMillis()
    ): Boolean {
        val cfg = resolveStoredConfig(context)
        if (!cfg.enabled) return false
        val wanted = expectedStatus.trim().uppercase(Locale.ROOT)
        val cal = Calendar.getInstance().apply { timeInMillis = nowMillis }
        val todayJs = calendarDayToJsDay(cal)
        val prevDayCal = (cal.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }
        val yesterdayJs = calendarDayToJsDay(prevDayCal)
        val nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)

        for (rule in cfg.rules) {
            if (!rule.enabled || rule.targetStatus != wanted) continue
            if (!rule.isOvernight) {
                if (rule.days.contains(todayJs) && nowMin >= rule.startTotalMin && nowMin < rule.endTotalMin) {
                    return true
                }
            } else {
                val inTodayLate = rule.days.contains(todayJs) && nowMin >= rule.startTotalMin
                val inYesterdayEarly = rule.days.contains(yesterdayJs) && nowMin < rule.endTotalMin
                if (inTodayLate || inYesterdayEarly) {
                    return true
                }
            }
        }
        return false
    }

    fun updateConfigFromWeb(context: Context, configJson: String?) {
        try {
            val appCtx = context.applicationContext
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val clean = (configJson ?: "").trim()
            if (clean.isEmpty() || clean == "null") {
                prefs.edit().remove(PREF_STATUS_SCHEDULE_JSON).apply()
                cancelScheduledAlarm(appCtx)
                return
            }

            val prevCfg = resolveStoredConfig(appCtx)
            val nextCfg = parseConfig(clean)
            val editor = prefs.edit().putString(PREF_STATUS_SCHEDULE_JSON, clean)
            // Si el usuario acaba de editar o reactivar su horario, limpiar marcas del día actual para aplicar de inmediato si corresponde
            if (nextCfg.updatedAt != prevCfg.updatedAt || (nextCfg.enabled && !prevCfg.enabled)) {
                editor.remove(PREF_APPLIED_SLOTS_JSON)
            }
            editor.apply()

            if (!nextCfg.enabled || nextCfg.rules.none { it.enabled }) {
                cancelScheduledAlarm(appCtx)
                return
            }

            Thread {
                evaluateAndScheduleNext(appCtx, applyImmediateIfInsideWindow = true)
            }.start()
        } catch (t: Throwable) {
            Log.w(TAG, "Error guardando programación horaria 0-8/0-9: ${t.message}")
        }
    }

    fun syncAlarms(context: Context, applyImmediateIfInsideWindow: Boolean = false) {
        val appCtx = context.applicationContext
        val cfg = resolveStoredConfig(appCtx)
        if (!cfg.enabled || cfg.rules.none { it.enabled }) {
            cancelScheduledAlarm(appCtx)
            return
        }
        Thread {
            evaluateAndScheduleNext(appCtx, applyImmediateIfInsideWindow = applyImmediateIfInsideWindow)
        }.start()
    }

    private fun buildAlarmPendingIntent(context: Context): PendingIntent {
        val appCtx = context.applicationContext
        val intent = Intent(appCtx, SentinelStatusScheduleReceiver::class.java).apply {
            action = ACTION_STATUS_SCHEDULE_ALARM
        }
        return PendingIntent.getBroadcast(
            appCtx,
            SCHEDULE_ALARM_REQ_CODE,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    fun cancelScheduledAlarm(context: Context) {
        try {
            val appCtx = context.applicationContext
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            am.cancel(buildAlarmPendingIntent(appCtx))
        } catch (_: Throwable) {}
    }

    private fun readAppliedSlots(prefs: android.content.SharedPreferences): MutableList<String> {
        val out = ArrayList<String>()
        val raw = prefs.safePrefString(PREF_APPLIED_SLOTS_JSON, "")
        if (raw.isNotEmpty()) {
            try {
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i, "").trim()
                    if (s.isNotEmpty()) out.add(s)
                }
            } catch (_: Throwable) {}
        }
        return out
    }

    private fun markSlotApplied(prefs: android.content.SharedPreferences, slotKey: String) {
        val list = readAppliedSlots(prefs)
        if (!list.contains(slotKey)) {
            list.add(slotKey)
        }
        val trimmed = if (list.size > 48) list.takeLast(48) else list
        val arr = JSONArray()
        trimmed.forEach { arr.put(it) }
        prefs.edit().putString(PREF_APPLIED_SLOTS_JSON, arr.toString()).apply()
    }

    private data class CandidateWindow(
        val rule: ScheduleRule,
        val startMs: Long,
        val endMs: Long,
        val startSlotKey: String,
        val endSlotKey: String
    )

    private fun buildCandidateWindowsAroundNow(cfg: StatusScheduleConfig, nowMs: Long): List<CandidateWindow> {
        val sdfDay = SimpleDateFormat("yyyyMMdd", Locale.US)
        val baseDayStart = Calendar.getInstance().apply {
            timeInMillis = nowMs
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }

        val windows = ArrayList<CandidateWindow>()
        for (dayOffset in -1..8) {
            val dayCal = (baseDayStart.clone() as Calendar).apply {
                add(Calendar.DAY_OF_YEAR, dayOffset)
            }
            val jsDay = calendarDayToJsDay(dayCal)
            val dayKey = sdfDay.format(Date(dayCal.timeInMillis))

            for (rule in cfg.rules) {
                if (!rule.enabled || !rule.days.contains(jsDay)) continue

                val startCal = (dayCal.clone() as Calendar).apply {
                    set(Calendar.HOUR_OF_DAY, rule.startHour)
                    set(Calendar.MINUTE, rule.startMinute)
                }
                val endCal = (dayCal.clone() as Calendar).apply {
                    if (rule.isOvernight) {
                        add(Calendar.DAY_OF_YEAR, 1)
                    }
                    set(Calendar.HOUR_OF_DAY, rule.endHour)
                    set(Calendar.MINUTE, rule.endMinute)
                }
                val endDayKey = sdfDay.format(Date(endCal.timeInMillis))
                windows.add(
                    CandidateWindow(
                        rule = rule,
                        startMs = startCal.timeInMillis,
                        endMs = endCal.timeInMillis,
                        startSlotKey = "${dayKey}_${rule.id}_START_${rule.startHour}_${rule.startMinute}",
                        endSlotKey = "${endDayKey}_${rule.id}_END_${rule.endHour}_${rule.endMinute}"
                    )
                )
            }
        }
        return windows
    }

    @Synchronized
    fun evaluateAndScheduleNext(context: Context, applyImmediateIfInsideWindow: Boolean = false) {
        try {
            val appCtx = context.applicationContext
            if (MainActivity.getEcosystemAppMode(appCtx) != "ONE") {
                cancelScheduledAlarm(appCtx)
                return
            }
            repairSisBomPrefsTypes(appCtx)
            val prefs = appCtx.getSharedPreferences("SisBomPrefs", Context.MODE_PRIVATE)
            val userId = prefs.safePrefString("USER_ID", "").trim()
            val cfg = resolveStoredConfig(appCtx)
            if (userId.isEmpty() || !cfg.enabled || cfg.rules.none { it.enabled }) {
                cancelScheduledAlarm(appCtx)
                return
            }

            val nowMs = System.currentTimeMillis()
            val windows = buildCandidateWindowsAroundNow(cfg, nowMs)
            val appliedSlots = readAppliedSlots(prefs)

            val suppressChanges = SentinelComunaGeofenceManager.shouldSuppressPromptsForRoleOrSilence(prefs)
            val curEst = prefs.safePrefString("USER_ESTADO", "0-9").trim().uppercase(Locale.ROOT)
            val curEsp = prefs.safePrefString("USER_ESTADO_ESPECIAL", "").trim().uppercase(Locale.ROOT)
            val curSvc = prefs.safePrefString("USER_EN_SERVICIO", "0").trim()
            val hasSpecial = SentinelComunaGeofenceManager.hasBlockingSpecialStatus(curEst, curEsp)
            val isAttendingEmergency = curSvc.isNotEmpty() && curSvc != "0" && !curSvc.startsWith("-")

            if (!suppressChanges && !hasSpecial) {
                // 1. Evaluar si estamos dentro de una ventana activa cuyo inicio aún no se ha aplicado hoy
                val activeWindow = windows
                    .filter { nowMs >= it.startMs && nowMs < it.endMs }
                    .maxByOrNull { it.startMs }

                if (activeWindow != null && !appliedSlots.contains(activeWindow.startSlotKey)) {
                    val sinceStartMs = nowMs - activeWindow.startMs
                    // Aplicar si acaba de cumplirse la hora (o el teléfono estaba apagado) o si el usuario acaba de guardar el horario
                    if (applyImmediateIfInsideWindow || sinceStartMs <= 12 * 60 * 60 * 1000L) {
                        markSlotApplied(prefs, activeWindow.startSlotKey)
                        val target = activeWindow.rule.targetStatus
                        if (!(target == "0-8" && isAttendingEmergency) && curEst != target) {
                            MainActivity.executeAutomaticStatusChangeBlocking(
                                appCtx,
                                target,
                                "HORARIO AUTOMÁTICO (${activeWindow.rule.formatRangeLabel()})"
                            )
                            postScheduleAppliedNotification(
                                appCtx,
                                newStatus = target,
                                subtitle = "Horario programado (${activeWindow.rule.formatRangeLabel()}): cambiado automáticamente a $target."
                            )
                        }
                    }
                } else {
                    // 2. Evaluar si acaba de finalizar una ventana con `revertOnEnd == true` (margen de recuperación hasta 4h si estaba apagado)
                    val recentlyEnded = windows
                        .filter {
                            it.rule.revertOnEnd &&
                                nowMs >= it.endMs &&
                                (nowMs - it.endMs) <= 4 * 60 * 60 * 1000L &&
                                !appliedSlots.contains(it.endSlotKey)
                        }
                        .maxByOrNull { it.endMs }

                    if (recentlyEnded != null) {
                        markSlotApplied(prefs, recentlyEnded.endSlotKey)
                        val revertTarget = if (recentlyEnded.rule.targetStatus == "0-8") "0-9" else "0-8"
                        // Si el horario termina pero sigue otra ventana activa del estado opuesto o está fuera de la comuna, respetar
                        val blockedByOtherActive08 = revertTarget == "0-9" &&
                            isCurrentlyInScheduledStatusWindow(appCtx, "0-8", nowMs)
                        val presence = prefs.safePrefString(
                            SentinelComunaGeofenceManager.PREF_COMUNA_PRESENCE_STATE,
                            "UNKNOWN"
                        ).trim().uppercase(Locale.ROOT)
                        val blockedByOutsideComuna = revertTarget == "0-9" &&
                            SentinelComunaGeofenceManager.isAutoAlertEnabled(appCtx) &&
                            presence == "OUTSIDE"

                        if (!blockedByOtherActive08 &&
                            !blockedByOutsideComuna &&
                            !(revertTarget == "0-8" && isAttendingEmergency) &&
                            curEst != revertTarget
                        ) {
                            val endTimeStr = String.format(
                                Locale.US,
                                "%02d:%02d",
                                recentlyEnded.rule.endHour,
                                recentlyEnded.rule.endMinute
                            )
                            MainActivity.executeAutomaticStatusChangeBlocking(
                                appCtx,
                                revertTarget,
                                "FIN DE HORARIO AUTOMÁTICO ($endTimeStr)"
                            )
                            postScheduleAppliedNotification(
                                appCtx,
                                newStatus = revertTarget,
                                subtitle = "Fin de horario programado ($endTimeStr): cambiado automáticamente a $revertTarget."
                            )
                        }
                    }
                }
            }

            // 3. Programar en AlarmManager el próximo instante exacto de transición (inicio o término)
            var nextTriggerMs = Long.MAX_VALUE
            val checkBase = System.currentTimeMillis() + 1500L
            for (w in windows) {
                if (w.startMs >= checkBase && w.startMs < nextTriggerMs) {
                    nextTriggerMs = w.startMs
                }
                if (w.rule.revertOnEnd && w.endMs >= checkBase && w.endMs < nextTriggerMs) {
                    nextTriggerMs = w.endMs
                }
            }

            if (nextTriggerMs < Long.MAX_VALUE) {
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val pi = buildAlarmPendingIntent(appCtx)
                val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try {
                        am.canScheduleExactAlarms()
                    } catch (_: Throwable) {
                        false
                    }
                } else {
                    true
                }
                if (canExact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextTriggerMs, pi)
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextTriggerMs, pi)
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, nextTriggerMs, pi)
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Error en evaluateAndScheduleNext: ${t.message}")
        }
    }

    private fun ensureScheduleChannel(nm: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (nm.getNotificationChannel(CHANNEL_ID_SCHEDULE_AUTO) == null) {
                val defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                val audioAttrs = AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build()
                val channel = NotificationChannel(
                    CHANNEL_ID_SCHEDULE_AUTO,
                    "Horario Automático (0-8 / 0-9)",
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = "Avisos informativos de cambio automático de estado por horario programado"
                    setSound(defaultSoundUri, audioAttrs)
                    enableVibration(true)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    fun postScheduleAppliedNotification(context: Context, newStatus: String, subtitle: String) {
        try {
            val appCtx = context.applicationContext
            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureScheduleChannel(nm)

            val openIntent = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val openPi = PendingIntent.getActivity(
                appCtx,
                NOTIF_ID_SCHEDULE_AUTO,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            val isNow08 = newStatus == "0-8"
            val revertActionStr = if (isNow08) "ACTION_SET_STATUS_09" else "ACTION_SET_STATUS_08"
            val revertLabel = if (isNow08) "VOLVER A 0-9" else "PASAR A 0-8"
            val revertIcon = if (isNow08) {
                android.R.drawable.checkbox_on_background
            } else {
                android.R.drawable.ic_menu_close_clear_cancel
            }
            val revertIntent = Intent(appCtx, NotificationActionReceiver::class.java).apply {
                setPackage(appCtx.packageName)
                action = revertActionStr
                putExtra("NOTIF_ID", NOTIF_ID_SCHEDULE_AUTO)
            }
            val revertPi = PendingIntent.getBroadcast(
                appCtx,
                NOTIF_ID_SCHEDULE_AUTO + 50,
                revertIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            val builder = NotificationCompat.Builder(appCtx, CHANNEL_ID_SCHEDULE_AUTO)
                .setSmallIcon(R.drawable.logo)
                .setContentTitle("Horario automático • Estado $newStatus")
                .setContentText(subtitle)
                .setStyle(NotificationCompat.BigTextStyle().bigText(subtitle))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setContentIntent(openPi)
                .addAction(revertIcon, revertLabel, revertPi)

            nm.notify(NOTIF_ID_SCHEDULE_AUTO, builder.build())
        } catch (t: Throwable) {
            Log.w(TAG, "Error publicando notificación de horario automático: ${t.message}")
        }
    }
}

class SentinelStatusScheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pendingResult = goAsync()
        val appCtx = context.applicationContext
        Thread {
            try {
                SentinelStatusScheduleManager.evaluateAndScheduleNext(
                    appCtx,
                    applyImmediateIfInsideWindow = false
                )
            } catch (_: Throwable) {
            } finally {
                try {
                    pendingResult.finish()
                } catch (_: Throwable) {}
            }
        }.start()
    }
}
