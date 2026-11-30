package com.sisbom.misisbom

import android.content.Context
import android.net.ConnectivityManager
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Puente receptor multiparámetro para monitor EDAN iM20 sobre Wi-Fi (SENTINEL ONE modo NAV):
 * 1. Escucha tramas HL7 v2.x (ORU^R01) por MLLP TCP en los puertos 2575 y 5000, respondiendo ACK^R01.
 * 2. Expone lectura instantánea en la red local Wi-Fi de la unidad en HTTP :18740 (/api/monitor/vitals)
 *    para que la tablet con SENTINEL MED conectada al Hotspot capture signos vitales en <20ms.
 * 3. Notifica a NavGpsTrackingService para publicar en tiempo real hacia Firebase RTDB
 *    (telemetria/monitores/{idCarro}), permitiendo supervisión remota en vivo del Departamento Médico.
 */
object EdanMonitorBridgeServer {
    const val HL7_PRIMARY_PORT = 2575
    const val HL7_ALT_PORT = 5000
    const val LAN_HTTP_PORT = 18740

    private val running = AtomicBoolean(false)
    private var hl7Server2575: ServerSocket? = null
    private var hl7Server5000: ServerSocket? = null
    private var lanHttpServer: ServerSocket? = null
    private var executor = Executors.newCachedThreadPool()

    @Volatile private var latestFc: String = ""
    @Volatile private var latestFr: String = ""
    @Volatile private var latestPaSist: String = ""
    @Volatile private var latestPaDiast: String = ""
    @Volatile private var latestPam: String = ""
    @Volatile private var latestSatO2: String = ""
    @Volatile private var latestTemp: String = ""
    @Volatile private var latestEtco2: String = ""
    @Volatile private var latestMonitorIp: String = ""
    @Volatile private var latestUpdatedAt: Long = 0L
    @Volatile private var latestNibpAt: Long = 0L
    @Volatile private var activeClientsCount: Int = 0
    @Volatile private var lastRtdbPublishAt: Long = 0L
    @Volatile private var lastRtdbSignature: String = ""

    var onVitalsUpdatedListener: ((Map<String, Any>) -> Unit)? = null

    @Synchronized
    fun start(context: Context) {
        if (running.getAndSet(true)) return
        if (executor.isShutdown) {
            executor = Executors.newCachedThreadPool()
        }
        val appCtx = context.applicationContext
        startHl7ServerOnPort(appCtx, HL7_PRIMARY_PORT, isPrimary = true)
        startHl7ServerOnPort(appCtx, HL7_ALT_PORT, isPrimary = false)
        startLanHttpServer(appCtx)
    }

    @Synchronized
    fun stop() {
        running.set(false)
        try { hl7Server2575?.close() } catch (_: Throwable) {}
        try { hl7Server5000?.close() } catch (_: Throwable) {}
        try { lanHttpServer?.close() } catch (_: Throwable) {}
        hl7Server2575 = null
        hl7Server5000 = null
        lanHttpServer = null
        activeClientsCount = 0
    }

    private fun startHl7ServerOnPort(context: Context, port: Int, isPrimary: Boolean) {
        executor.execute {
            while (running.get()) {
                var server: ServerSocket? = null
                try {
                    server = ServerSocket().apply {
                        reuseAddress = true
                        bind(InetSocketAddress("0.0.0.0", port))
                    }
                    if (isPrimary) hl7Server2575 = server else hl7Server5000 = server
                    while (running.get() && !server.isClosed) {
                        val client = server.accept()
                        executor.execute { handleHl7ClientSocket(context, client) }
                    }
                } catch (_: Throwable) {
                    try { server?.close() } catch (_: Throwable) {}
                    if (running.get()) {
                        try { Thread.sleep(3000L) } catch (_: InterruptedException) { break }
                    }
                }
            }
        }
    }

    private fun handleHl7ClientSocket(context: Context, socket: Socket) {
        val remoteIp = try { socket.inetAddress?.hostAddress ?: "" } catch (_: Throwable) { "" }
        if (remoteIp.isNotEmpty()) latestMonitorIp = remoteIp
        synchronized(this) { activeClientsCount += 1 }
        try {
            socket.soTimeout = 90_000
            socket.keepAlive = true
            val input = socket.getInputStream()
            val output = socket.getOutputStream()
            val frameBuf = ByteArrayOutputStream(4096)
            var inMllpFrame = false
            var prevByte = -1

            val readChunk = ByteArray(2048)
            while (running.get() && !socket.isClosed) {
                val n = input.read(readChunk)
                if (n < 0) break
                for (i in 0 until n) {
                    val b = readChunk[i].toInt() and 0xFF
                    if (b == 0x0B) {
                        // Inicio de trama MLLP (<VT>)
                        frameBuf.reset()
                        inMllpFrame = true
                        prevByte = b
                        continue
                    }
                    if (b == 0x1C) {
                        // Fin de bloque MLLP (<FS>)
                        val rawMsg = frameBuf.toString("UTF-8")
                        frameBuf.reset()
                        inMllpFrame = false
                        if (rawMsg.isNotBlank()) {
                            val ackBytes = processHl7OrJsonPayload(context, rawMsg, remoteIp)
                            if (ackBytes != null) {
                                output.write(ackBytes)
                                output.flush()
                            }
                        }
                        prevByte = b
                        continue
                    }
                    if (!inMllpFrame && b == 0x0D && prevByte == 0x1C) {
                        prevByte = b
                        continue
                    }
                    frameBuf.write(b)
                    prevByte = b

                    // Soporte adicional si el monitor envía HL7 sin envoltura 0x0B/0x1C o JSON por línea
                    if (!inMllpFrame && frameBuf.size() > 24 && (b == 0x0A || b == 0x0D)) {
                        val currentStr = frameBuf.toString("UTF-8")
                        if (currentStr.trimStart().startsWith("{") && currentStr.trimEnd().endsWith("}")) {
                            frameBuf.reset()
                            processHl7OrJsonPayload(context, currentStr, remoteIp)
                        } else if (currentStr.contains("MSH|") && currentStr.contains("OBX|") && currentStr.endsWith("\r\n\r\n")) {
                            frameBuf.reset()
                            val ack = processHl7OrJsonPayload(context, currentStr, remoteIp)
                            if (ack != null) {
                                output.write(ack)
                                output.flush()
                            }
                        }
                    }
                    if (frameBuf.size() > 262_144) {
                        frameBuf.reset()
                        inMllpFrame = false
                    }
                }
            }

            if (frameBuf.size() > 0) {
                val leftover = frameBuf.toString("UTF-8")
                if (leftover.isNotBlank()) {
                    processHl7OrJsonPayload(context, leftover, remoteIp)
                }
            }
        } catch (_: Throwable) {
        } finally {
            synchronized(this) { activeClientsCount = (activeClientsCount - 1).coerceAtLeast(0) }
            try { socket.close() } catch (_: Throwable) {}
        }
    }

    private fun processHl7OrJsonPayload(context: Context, rawText: String, remoteIp: String): ByteArray? {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return null
        val now = System.currentTimeMillis()

        // Caso JSON directo
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
            try {
                val obj = JSONObject(trimmed)
                var nibpChanged = false
                sanitizeRange(obj.optString("fc", obj.optString("hr", "")), 15.0, 300.0, 0)?.let { latestFc = it }
                sanitizeRange(obj.optString("fr", obj.optString("rr", "")), 2.0, 120.0, 0)?.let { latestFr = it }
                sanitizeRange(obj.optString("satO2", obj.optString("spo2", "")), 10.0, 100.0, 0)?.let { latestSatO2 = it }
                sanitizeRange(obj.optString("paSist", obj.optString("sys", "")), 25.0, 320.0, 0)?.let {
                    if (it != latestPaSist) nibpChanged = true
                    latestPaSist = it
                }
                sanitizeRange(obj.optString("paDiast", obj.optString("dia", "")), 10.0, 240.0, 0)?.let {
                    if (it != latestPaDiast) nibpChanged = true
                    latestPaDiast = it
                }
                sanitizeRange(obj.optString("pam", obj.optString("map", "")), 15.0, 260.0, 0)?.let { latestPam = it }
                sanitizeRange(obj.optString("temp", ""), 24.0, 45.0, 1)?.let { latestTemp = it }
                if (nibpChanged) latestNibpAt = now
                if (remoteIp.isNotEmpty()) latestMonitorIp = remoteIp
                latestUpdatedAt = now
                publishUpdateIfNeeded(context, force = nibpChanged)
            } catch (_: Throwable) {}
            return null
        }

        // Caso estándar EDAN iM20: HL7 v2.x (ORU^R01)
        val segments = trimmed.split('\r', '\n').map { it.trim() }.filter { it.isNotEmpty() }
        if (segments.isEmpty()) return null

        var msgControlId = "1"
        var hl7Version = "2.6"
        var sendingApp = "EDAN"
        var sendingFacility = "IM20"
        var parsedAny = false
        var nibpUpdatedInFrame = false

        for (seg in segments) {
            if (seg.startsWith("MSH|")) {
                val fields = seg.split("|")
                sendingApp = fields.getOrElse(2) { "EDAN" }.ifBlank { "EDAN" }
                sendingFacility = fields.getOrElse(3) { "IM20" }.ifBlank { "IM20" }
                msgControlId = fields.getOrElse(9) { "1" }.ifBlank { "1" }
                hl7Version = fields.getOrElse(11) { "2.6" }.ifBlank { "2.6" }
                parsedAny = true
            } else if (seg.startsWith("OBX|")) {
                val fields = seg.split("|")
                val idComposite = fields.getOrElse(3) { "" }
                val rawValue = fields.getOrElse(5) { "" }.trim()
                val rawUnits = fields.getOrElse(6) { "" }.trim().uppercase(Locale.ROOT)
                if (rawValue.isEmpty() || rawValue == "---" || rawValue == "--" || rawValue == "-100") continue

                val idParts = idComposite.split("^").map { it.trim().uppercase(Locale.ROOT) }
                val code = idParts.getOrElse(0) { "" }
                val label = idParts.getOrElse(1) { "" }
                val combinedKey = "$code|$label"

                // Presión compuesta ej. "120/80" o "120/80(93)"
                if (combinedKey.contains("NIBP") || combinedKey.contains("NONINV") || combinedKey.contains("CUFF")) {
                    val slashMatch = Regex("(\\d{2,3})\\s*/\\s*(\\d{2,3})(?:\\s*\\((\\d{2,3})\\))?").find(rawValue)
                    if (slashMatch != null) {
                        sanitizeRange(slashMatch.groupValues[1], 25.0, 320.0, 0)?.let {
                            if (it != latestPaSist) nibpUpdatedInFrame = true
                            latestPaSist = it
                        }
                        sanitizeRange(slashMatch.groupValues[2], 10.0, 240.0, 0)?.let {
                            if (it != latestPaDiast) nibpUpdatedInFrame = true
                            latestPaDiast = it
                        }
                        if (slashMatch.groupValues.size > 3 && slashMatch.groupValues[3].isNotEmpty()) {
                            sanitizeRange(slashMatch.groupValues[3], 15.0, 260.0, 0)?.let { latestPam = it }
                        }
                        parsedAny = true
                        continue
                    }
                }

                when {
                    // Frecuencia Cardíaca (ECG HR / SpO2 PR)
                    code in setOf("147842", "149530", "149546", "148066", "8867-4", "HR", "PR", "ECG_HR", "SPO2_PR", "PULSE") ||
                        label in setOf("HR", "PR", "PULSE", "MDC_ECG_HEART_RATE", "MDC_PULS_OXIM_PULS_RATE") ||
                        combinedKey.contains("HEART_RATE") || combinedKey.contains("PULS_RATE") -> {
                        sanitizeRange(rawValue, 15.0, 300.0, 0)?.let {
                            latestFc = it
                            parsedAny = true
                        }
                    }

                    // Saturación de Oxígeno (SpO2)
                    code in setOf("150456", "59408-5", "2708-6", "SPO2", "SP02", "%SPO2") ||
                        label in setOf("SPO2", "SP02", "%SPO2", "MDC_PULS_OXIM_SAT_O2") ||
                        combinedKey.contains("SAT_O2") || combinedKey.contains("SPO2") -> {
                        sanitizeRange(rawValue, 10.0, 100.0, 0)?.let {
                            latestSatO2 = it
                            parsedAny = true
                        }
                    }

                    // Frecuencia Respiratoria (RR / RESP)
                    code in setOf("151562", "151578", "151594", "9279-1", "RR", "RESP", "AW_RR") ||
                        label in setOf("RR", "RESP", "AW_RR", "MDC_RESP_RATE", "MDC_TTHOR_RESP_RATE", "MDC_CO2_RESP_RATE") ||
                        combinedKey.contains("RESP_RATE") -> {
                        sanitizeRange(rawValue, 2.0, 120.0, 0)?.let {
                            latestFr = it
                            parsedAny = true
                        }
                    }

                    // P/A Sistólica (NIBP / IBP SYS)
                    code in setOf("150021", "150301", "150017", "8480-6", "NIBP_SYS", "NIBP-S", "NSYS", "SYS", "IBP_SYS", "ART_SYS") ||
                        label in setOf("NIBP_SYS", "NIBP-S", "NSYS", "SYS", "MDC_PRESS_CUFF_SYS", "MDC_PRESS_BLD_NONINV_SYS") ||
                        (combinedKey.contains("PRESS") && combinedKey.contains("SYS")) -> {
                        sanitizeRange(rawValue, 25.0, 320.0, 0)?.let {
                            if (it != latestPaSist) nibpUpdatedInFrame = true
                            latestPaSist = it
                            parsedAny = true
                        }
                    }

                    // P/A Diastólica (NIBP / IBP DIA)
                    code in setOf("150022", "150302", "150018", "8462-4", "NIBP_DIA", "NIBP-D", "NDIA", "DIA", "IBP_DIA", "ART_DIA") ||
                        label in setOf("NIBP_DIA", "NIBP-D", "NDIA", "DIA", "MDC_PRESS_CUFF_DIA", "MDC_PRESS_BLD_NONINV_DIA") ||
                        (combinedKey.contains("PRESS") && combinedKey.contains("DIA")) -> {
                        sanitizeRange(rawValue, 10.0, 240.0, 0)?.let {
                            if (it != latestPaDiast) nibpUpdatedInFrame = true
                            latestPaDiast = it
                            parsedAny = true
                        }
                    }

                    // Presión Arterial Media (MAP)
                    code in setOf("150023", "150303", "150019", "8478-0", "NIBP_MAP", "NIBP-M", "NMAP", "MAP", "MEAN") ||
                        label in setOf("NIBP_MAP", "NIBP-M", "MAP", "MEAN", "MDC_PRESS_CUFF_MEAN", "MDC_PRESS_BLD_NONINV_MEAN") ||
                        (combinedKey.contains("PRESS") && combinedKey.contains("MEAN")) -> {
                        sanitizeRange(rawValue, 15.0, 260.0, 0)?.let {
                            latestPam = it
                            parsedAny = true
                        }
                    }

                    // Temperatura Corporal (T1 / T2 / TEMP)
                    code in setOf("150344", "188420", "8310-5", "TEMP", "TEMP1", "TEMP2", "T1", "T2") ||
                        label in setOf("TEMP", "TEMP1", "TEMP2", "T1", "T2", "MDC_TEMP", "MDC_TEMP_BODY", "MDC_TEMP_SKIN") ||
                        (combinedKey.contains("TEMP") && !combinedKey.contains("DIFF")) -> {
                        val numVal = rawValue.replace(',', '.').toDoubleOrNull()
                        if (numVal != null) {
                            val celsius = if (rawUnits.contains("F") || numVal > 75.0) (numVal - 32.0) * 5.0 / 9.0 else numVal
                            sanitizeRange(celsius.toString(), 24.0, 45.0, 1)?.let {
                                latestTemp = it
                                parsedAny = true
                            }
                        }
                    }

                    // Capnografía (EtCO2)
                    code in setOf("151728", "151708", "ETCO2") ||
                        label in setOf("ETCO2", "MDC_AWAY_CO2_ET") ||
                        combinedKey.contains("ETCO2") || combinedKey.contains("CO2_ET") -> {
                        sanitizeRange(rawValue, 1.0, 150.0, 0)?.let {
                            latestEtco2 = it
                            parsedAny = true
                        }
                    }
                }
            }
        }

        if (parsedAny) {
            if (remoteIp.isNotEmpty()) latestMonitorIp = remoteIp
            if (nibpUpdatedInFrame) latestNibpAt = now
            latestUpdatedAt = now
            publishUpdateIfNeeded(context, force = nibpUpdatedInFrame)
        }

        val tsHl7 = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date(now))
        val ackHl7 = "MSH|^~\\&|SENTINEL_NAV|BOMBEROS|$sendingApp|$sendingFacility|$tsHl7||ACK^R01|$msgControlId|P|$hl7Version\r" +
            "MSA|AA|$msgControlId\r"
        val ackOut = ByteArrayOutputStream()
        ackOut.write(0x0B)
        ackOut.write(ackHl7.toByteArray(Charsets.UTF_8))
        ackOut.write(0x1C)
        ackOut.write(0x0D)
        return ackOut.toByteArray()
    }

    private fun startLanHttpServer(context: Context) {
        executor.execute {
            while (running.get()) {
                var server: ServerSocket? = null
                try {
                    server = ServerSocket().apply {
                        reuseAddress = true
                        bind(InetSocketAddress("0.0.0.0", LAN_HTTP_PORT))
                    }
                    lanHttpServer = server
                    while (running.get() && !server.isClosed) {
                        val client = server.accept()
                        executor.execute { handleLanHttpClient(context, client) }
                    }
                } catch (_: Throwable) {
                    try { server?.close() } catch (_: Throwable) {}
                    if (running.get()) {
                        try { Thread.sleep(3000L) } catch (_: InterruptedException) { break }
                    }
                }
            }
        }
    }

    private fun handleLanHttpClient(context: Context, socket: Socket) {
        try {
            socket.soTimeout = 5000
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))
            val requestLine = reader.readLine() ?: return
            val parts = requestLine.split(" ")
            val method = parts.getOrElse(0) { "GET" }.uppercase(Locale.ROOT)
            val path = parts.getOrElse(1) { "/" }.substringBefore("?")

            while (true) {
                val h = reader.readLine() ?: break
                if (h.isEmpty()) break
            }

            if (method == "OPTIONS") {
                val resp = "HTTP/1.1 204 No Content\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: Content-Type, Accept\r\n" +
                    "Access-Control-Allow-Private-Network: true\r\n" +
                    "Content-Length: 0\r\n\r\n"
                socket.getOutputStream().write(resp.toByteArray(Charsets.UTF_8))
                socket.getOutputStream().flush()
                return
            }

            if (path == "/" || path == "/vitals" || path == "/api/monitor/vitals" || path == "/api/monitor/status") {
                val bodyBytes = buildStatusJson(context).toByteArray(Charsets.UTF_8)
                val header = "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: application/json; charset=utf-8\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Access-Control-Allow-Private-Network: true\r\n" +
                    "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n" +
                    "Content-Length: ${bodyBytes.size}\r\n\r\n"
                val out = socket.getOutputStream()
                out.write(header.toByteArray(Charsets.UTF_8))
                out.write(bodyBytes)
                out.flush()
            } else {
                val notFound = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"
                socket.getOutputStream().write(notFound.toByteArray(Charsets.UTF_8))
                socket.getOutputStream().flush()
            }
        } catch (_: Throwable) {
        } finally {
            try { socket.close() } catch (_: Throwable) {}
        }
    }

    private fun sanitizeRange(raw: String?, min: Double, max: Double, decimals: Int): String? {
        if (raw.isNullOrBlank()) return null
        val cleaned = raw.trim().replace(',', '.')
        val num = cleaned.toDoubleOrNull() ?: return null
        if (!num.isFinite() || num < min || num > max) return null
        return if (decimals <= 0) {
            kotlin.math.round(num).toInt().toString()
        } else {
            String.format(Locale.US, "%.${decimals}f", num)
        }
    }

    fun resolveLocalHotspotOrLanIp(): String {
        return try {
            var bestScore = -1
            var bestIp = ""
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return ""
            for (nif in interfaces) {
                if (!nif.isUp || nif.isLoopback) continue
                val name = (nif.name ?: "").lowercase(Locale.ROOT)
                val addresses = nif.inetAddresses ?: continue
                for (addr in addresses) {
                    if (addr !is Inet4Address || addr.isLoopbackAddress) continue
                    val ip = addr.hostAddress ?: continue
                    val isPrivate = ip.startsWith("192.168.") || ip.startsWith("10.") ||
                        Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\.").containsMatchIn(ip)
                    if (!isPrivate) continue
                    val score = when {
                        name.startsWith("ap") || name.contains("swlan") || name.contains("tether") || name.startsWith("wlan1") -> 100
                        ip == "192.168.43.1" -> 95
                        name.startsWith("wlan") -> 80
                        name.startsWith("rndis") || name.startsWith("eth") -> 60
                        else -> 20
                    }
                    if (score > bestScore) {
                        bestScore = score
                        bestIp = ip
                    }
                }
            }
            bestIp
        } catch (_: Throwable) {
            ""
        }
    }

    fun resolveConnectedWifiGatewayIp(context: Context): String {
        try {
            val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            if (cm != null) {
                val activeNet = cm.activeNetwork
                val linkProps = if (activeNet != null) cm.getLinkProperties(activeNet) else null
                if (linkProps != null) {
                    for (route in linkProps.routes) {
                        val gw = route.gateway
                        if (gw is Inet4Address && !gw.isLoopbackAddress) {
                            val ip = gw.hostAddress ?: ""
                            if (ip.isNotBlank() && ip != "0.0.0.0") return ip
                        }
                    }
                }
            }
        } catch (_: Throwable) {}

        try {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? android.net.wifi.WifiManager
            @Suppress("DEPRECATION")
            val gwInt = wm?.dhcpInfo?.gateway ?: 0
            if (gwInt != 0) {
                return String.format(
                    Locale.US,
                    "%d.%d.%d.%d",
                    gwInt and 0xff,
                    gwInt shr 8 and 0xff,
                    gwInt shr 16 and 0xff,
                    gwInt shr 24 and 0xff
                )
            }
        } catch (_: Throwable) {}
        return ""
    }

    fun fetchMonitorFromNavGatewayJson(context: Context, explicitHost: String? = null): String {
        // 1. Si este propio dispositivo recibió datos directos del EDAN iM20 hace <= 45s, devolverlos de inmediato
        val now = System.currentTimeMillis()
        if (latestUpdatedAt > 0L && (now - latestUpdatedAt) <= 45_000L) {
            return buildStatusJson(context)
        }

        // 2. Consultar por Wi-Fi local la tablet NAV (Gateway del Hotspot) en :18740
        val candidates = linkedSetOf<String>()
        if (!explicitHost.isNullOrBlank()) candidates.add(explicitHost.trim())
        val gwIp = resolveConnectedWifiGatewayIp(context)
        if (gwIp.isNotEmpty()) candidates.add(gwIp)
        candidates.add("192.168.43.1")

        for (host in candidates) {
            if (host.isBlank()) continue
            try {
                val url = URL("http://$host:$LAN_HTTP_PORT/api/monitor/vitals")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    connectTimeout = 900
                    readTimeout = 1200
                    requestMethod = "GET"
                    setRequestProperty("Accept", "application/json")
                }
                if (conn.responseCode in 200..299) {
                    val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    if (text.trim().startsWith("{")) {
                        return text
                    }
                }
            } catch (_: Throwable) {}
        }

        return JSONObject()
            .put("ok", false)
            .put("conectado", false)
            .put("gatewayProbado", gwIp)
            .toString()
    }

    fun buildStatusMap(context: Context): HashMap<String, Any> {
        val prefs = context.getSharedPreferences("SisBomCarPrefs", Context.MODE_PRIVATE)
        val unitId = (prefs.getString("selected_unit_id", "") ?: "").trim().uppercase(Locale.ROOT)
        val now = System.currentTimeMillis()
        val isConnected = activeClientsCount > 0 || (latestUpdatedAt > 0L && (now - latestUpdatedAt) <= 45_000L)
        return hashMapOf(
            "idCarro" to unitId,
            "modelo" to "EDAN iM20",
            "conectado" to isConnected,
            "monitorIp" to latestMonitorIp,
            "navGatewayIp" to resolveLocalHotspotOrLanIp(),
            "tcpPort" to HL7_PRIMARY_PORT,
            "tcpAltPort" to HL7_ALT_PORT,
            "lanHttpPort" to LAN_HTTP_PORT,
            "fc" to latestFc,
            "fr" to latestFr,
            "paSist" to latestPaSist,
            "paDiast" to latestPaDiast,
            "pam" to latestPam,
            "satO2" to latestSatO2,
            "temp" to latestTemp,
            "etco2" to latestEtco2,
            "updatedAt" to latestUpdatedAt,
            "lastNibpAt" to latestNibpAt,
            "origen" to "LAN_NAV_WIFI"
        )
    }

    fun buildStatusJson(context: Context): String {
        val map = buildStatusMap(context)
        val obj = JSONObject()
        obj.put("ok", true)
        for ((k, v) in map) {
            obj.put(k, v)
        }
        return obj.toString()
    }

    private fun publishUpdateIfNeeded(context: Context, force: Boolean) {
        val now = System.currentTimeMillis()
        val sig = "$latestFc|$latestFr|$latestPaSist|$latestPaDiast|$latestSatO2|$latestTemp"
        if (!force && (now - lastRtdbPublishAt) < 1500L && sig == lastRtdbSignature) {
            return
        }
        lastRtdbPublishAt = now
        lastRtdbSignature = sig
        val snapshotMap = buildStatusMap(context)
        try {
            onVitalsUpdatedListener?.invoke(snapshotMap)
        } catch (_: Throwable) {}
    }
}
