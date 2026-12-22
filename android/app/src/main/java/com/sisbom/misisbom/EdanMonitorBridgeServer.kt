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
import java.net.SocketTimeoutException
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Puente receptor multiparámetro universal para monitor EDAN iM20 sobre Wi-Fi (SENTINEL ONE modo NAV y MED):
 * 1. Escucha simultáneamente en todos los puertos EDAN HL7 / XML / CMS:
 *    2575, 5000, 5510, 5525, 8000, 9000, 9100, 9500 y 9600.
 * 2. Soporta HL7 v2.x MLLP (0x0B..0x1C), HL7 sin envoltura, HL7-XML (<OBX>), JSON y negociación
 *    binaria nativa EDAN CMS (0xF8 0x8F con máscara XOR 0xA5 y checksum -sum).
 * 3. Expone lectura instantánea y telemetría de diagnóstico en vivo en HTTP :18740 (/api/monitor/vitals)
 *    para SENTINEL MED y publica hacia Firebase RTDB (telemetria/monitores/{idCarro}).
 */
object EdanMonitorBridgeServer {
    const val HL7_PRIMARY_PORT = 2575
    const val HL7_ALT_PORT = 5000
    const val EDAN_IM20_HL7_PORT = 9500
    const val EDAN_IM20_CMS_PORT = 9600
    const val LAN_HTTP_PORT = 18740
    private const val NIBP_MAX_AGE_MS = 20 * 60_000L

    val EDAN_LISTEN_PORTS = intArrayOf(2575, 5000, 5510, 5525, 8000, 9000, 9100, 9500, 9600)

    private val running = AtomicBoolean(false)
    private val listenServers = CopyOnWriteArrayList<ServerSocket>()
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
    @Volatile private var latestCriticalAlertActive: Boolean = false
    @Volatile private var latestCriticalAlertReason: String = ""
    @Volatile private var latestCriticalAlertAt: Long = 0L
    @Volatile private var rapidNibpPollUntilMs: Long = 0L
    @Volatile private var dismissedStalePaSig: String = ""
    @Volatile private var hasSeenBaselineMonitorFrame: Boolean = false
    @Volatile private var lastMonitorFrameAt: Long = 0L
    @Volatile private var activeClientsCount: Int = 0
    @Volatile private var lastRtdbPublishAt: Long = 0L
    @Volatile private var lastRtdbSignature: String = ""

    // Telemetría de diagnóstico en terreno (visible en vivo desde el panel "Red iM20" sin requerir PC)
    @Volatile private var lastConnectedPort: Int = 0
    @Volatile private var lastTcpConnectAt: Long = 0L
    private val tcpConnectCounter = AtomicInteger(0)
    @Volatile private var lastPacketBytes: Int = 0
    @Volatile private var lastProtocolHint: String = ""
    @Volatile private var lastHexPreview: String = ""
    private val cmsHandshakeAttempt = AtomicInteger(0)
    @Volatile private var lockedCmsAckVariant: Int = -1
    @Volatile private var cachedRemoteNavJsonStr: String = ""
    @Volatile private var cachedRemoteNavAt: Long = 0L
    private val navGatewayRefreshInFlight = AtomicBoolean(false)

    var onVitalsUpdatedListener: ((Map<String, Any>) -> Unit)? = null

    @Synchronized
    fun start(context: Context) {
        if (running.getAndSet(true)) return
        if (executor.isShutdown) {
            executor = Executors.newCachedThreadPool()
        }
        val appCtx = context.applicationContext
        for (port in EDAN_LISTEN_PORTS) {
            startHl7ServerOnPort(appCtx, port)
        }
        startLanHttpServer(appCtx)
        startOutboundMonitorPoller(appCtx)
    }

    @Synchronized
    fun stop() {
        running.set(false)
        for (srv in listenServers) {
            try { srv.close() } catch (_: Throwable) {}
        }
        listenServers.clear()
        try { lanHttpServer?.close() } catch (_: Throwable) {}
        lanHttpServer = null
        activeClientsCount = 0
    }

    private fun buildEdanBinaryFrame(pktType: Int, plainPayload: ByteArray, xorPayload: Boolean = true): ByteArray {
        val totalLen = 2 + 1 + 2 + plainPayload.size + 1
        val out = ByteArray(totalLen)
        out[0] = 0xF8.toByte()
        out[1] = 0x8F.toByte()
        out[2] = (pktType and 0xFF).toByte()
        out[3] = (totalLen and 0xFF).toByte()
        out[4] = ((totalLen shr 8) and 0xFF).toByte()
        for (i in plainPayload.indices) {
            val b = plainPayload[i].toInt() and 0xFF
            out[5 + i] = (if (xorPayload) (b xor 0xA5) else b).toByte()
        }
        var sum = 0
        for (i in 0 until totalLen - 1) {
            sum = (sum + (out[i].toInt() and 0xFF)) and 0xFF
        }
        out[totalLen - 1] = ((-sum) and 0xFF).toByte()
        return out
    }

    private val CMS_ACK_VARIANTS: Array<ByteArray> by lazy {
        arrayOf(
            buildEdanBinaryFrame(0x01, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00), xorPayload = true),
            buildEdanBinaryFrame(0x02, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00), xorPayload = true),
            buildEdanBinaryFrame(0x02, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x04), xorPayload = true),
            buildEdanBinaryFrame(0x81, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00), xorPayload = true),
            buildEdanBinaryFrame(0x01, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x04), xorPayload = true),
            buildEdanBinaryFrame(0x01, byteArrayOf(0x00), xorPayload = true)
        )
    }

    private fun startHl7ServerOnPort(context: Context, port: Int) {
        executor.execute {
            while (running.get()) {
                var server: ServerSocket? = null
                try {
                    server = ServerSocket().apply {
                        reuseAddress = true
                        bind(InetSocketAddress("0.0.0.0", port))
                    }
                    listenServers.add(server)
                    while (running.get() && !server.isClosed) {
                        val client = server.accept()
                        executor.execute { handleHl7ClientSocket(context, client, port) }
                    }
                } catch (_: Throwable) {
                    if (server != null) listenServers.remove(server)
                    try { server?.close() } catch (_: Throwable) {}
                    if (running.get()) {
                        try { Thread.sleep(3000L) } catch (_: InterruptedException) { break }
                    }
                }
            }
        }
    }

    private fun toHexPreview(bytes: ByteArray, length: Int): String {
        val cap = length.coerceAtMost(32).coerceAtMost(bytes.size)
        if (cap <= 0) return ""
        val sb = StringBuilder(cap * 2)
        for (i in 0 until cap) {
            sb.append(String.format(Locale.US, "%02x", bytes[i].toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun handleHl7ClientSocket(context: Context, socket: Socket, listenPort: Int) {
        val remoteIp = try { socket.inetAddress?.hostAddress ?: "" } catch (_: Throwable) { "" }
        if (remoteIp.isNotEmpty() && remoteIp != "127.0.0.1" && remoteIp != "::1") {
            latestMonitorIp = remoteIp
            lastConnectedPort = listenPort
            lastTcpConnectAt = System.currentTimeMillis()
        }
        val connSeq = tcpConnectCounter.incrementAndGet()
        synchronized(this) { activeClientsCount += 1 }
        try {
            socket.keepAlive = true
            socket.tcpNoDelay = true
            val input = socket.getInputStream()
            val output = socket.getOutputStream()
            val frameBuf = ByteArrayOutputStream(4096)
            var inMllpFrame = false
            var prevByte = -1
            var edanBinaryFramesSeen = 0
            var chosenCmsVariant = -1

            // En el puerto 9500 el monitor iM20 abre el socket y espera hasta 11s:
            // hacemos un primer sondeo pasivo de 2.8s y, si no habló primero, rotamos sondas suaves sin bloquear HL7 pasivo.
            socket.soTimeout = if (listenPort == EDAN_IM20_HL7_PORT) 2800 else 90_000

            val readChunk = ByteArray(2048)
            while (running.get() && !socket.isClosed) {
                val n = try {
                    input.read(readChunk)
                } catch (_: SocketTimeoutException) {
                    if (listenPort == EDAN_IM20_HL7_PORT && frameBuf.size() == 0 && !lastProtocolHint.startsWith("HL7")) {
                        socket.soTimeout = 25_000
                        if (lastProtocolHint.isEmpty()) {
                            lastProtocolHint = "TCP_9500_ENLAZADO_ESPERANDO_DATOS"
                        }
                        when (connSeq % 4) {
                            2 -> {
                                output.write(buildEdanBinaryFrame(0x01, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00), xorPayload = false))
                                output.flush()
                            }
                            3 -> {
                                output.write(buildEdanBinaryFrame(0x01, byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00), xorPayload = true))
                                output.flush()
                            }
                            0 -> {
                                val tsQry = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date())
                                val qry = "\u000BMSH|^~\\&|SENTINEL_NAV|HIS|EDAN|IM20|$tsQry||QRY^R02|$connSeq|P|2.6\rQRD|$tsQry|R|I|Q$connSeq|||1^RD|ALL|RES\r\u001C\r"
                                output.write(qry.toByteArray(Charsets.UTF_8))
                                output.flush()
                            }
                        }
                        continue
                    }
                    break
                }
                if (n < 0) break
                if (n == 0) continue

                socket.soTimeout = 90_000
                lastPacketBytes = n
                lastHexPreview = toHexPreview(readChunk, n)

                // Caso A: Trama binaria nativa EDAN CMS / Gateway (cabecera mágica 0xF8 0x8F en puerto 9600/9500/5510/5525)
                if (!inMllpFrame && frameBuf.size() == 0 && n >= 6 &&
                    (readChunk[0].toInt() and 0xFF) == 0xF8 &&
                    (readChunk[1].toInt() and 0xFF) == 0x8F
                ) {
                    edanBinaryFramesSeen += 1
                    lastProtocolHint = "EDAN_CMS_F88F_P$listenPort"
                    val pktType = readChunk[2].toInt() and 0xFF
                    val declLen = (readChunk[3].toInt() and 0xFF) or ((readChunk[4].toInt() and 0xFF) shl 8)
                    val safeEnd = declLen.coerceAtMost(n)
                    if (edanBinaryFramesSeen == 1 && pktType == 0x01) {
                        val vIdx = if (lockedCmsAckVariant >= 0) {
                            lockedCmsAckVariant
                        } else {
                            (cmsHandshakeAttempt.getAndIncrement() and 0x7FFFFFFF) % CMS_ACK_VARIANTS.size
                        }
                        chosenCmsVariant = vIdx
                        output.write(CMS_ACK_VARIANTS[vIdx])
                        output.flush()
                    } else if (edanBinaryFramesSeen >= 2 || safeEnd > 13) {
                        if (chosenCmsVariant >= 0 && lockedCmsAckVariant < 0) {
                            lockedCmsAckVariant = chosenCmsVariant
                        }
                        if (safeEnd > 6) {
                            val decBytes = ByteArray(safeEnd - 6)
                            for (k in 5 until safeEnd - 1) {
                                decBytes[k - 5] = ((readChunk[k].toInt() and 0xFF) xor 0xA5).toByte()
                            }
                            val decText = String(decBytes, Charsets.ISO_8859_1)
                            if (decText.contains("MSH|") || decText.contains("<OBX") || decText.contains("{")) {
                                processHl7OrJsonPayload(context, decText, remoteIp)
                            }
                        }
                    }
                    continue
                }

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
                            lastProtocolHint = "HL7_MLLP_P$listenPort"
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

                    // Soporte adicional si el monitor envía HL7 sin envoltura 0x0B/0x1C, HL7-XML o JSON
                    if (!inMllpFrame && frameBuf.size() > 24 && (b == 0x0A || b == 0x0D || b == '>'.code)) {
                        val currentStr = frameBuf.toString("UTF-8")
                        val trimmedCur = currentStr.trim()
                        if (trimmedCur.startsWith("{") && trimmedCur.endsWith("}")) {
                            frameBuf.reset()
                            lastProtocolHint = "JSON_P$listenPort"
                            processHl7OrJsonPayload(context, trimmedCur, remoteIp)
                        } else if (trimmedCur.contains("</ORU_R01>") || trimmedCur.contains("</HL7Message>")) {
                            frameBuf.reset()
                            lastProtocolHint = "HL7_XML_P$listenPort"
                            val ack = processHl7OrJsonPayload(context, currentStr, remoteIp)
                            if (ack != null) {
                                output.write(ack)
                                output.flush()
                            }
                        } else if (currentStr.contains("MSH|") && currentStr.contains("OBX|") &&
                            (currentStr.endsWith("\r\n\r\n") || (i == n - 1 && input.available() == 0))
                        ) {
                            frameBuf.reset()
                            lastProtocolHint = "HL7_RAW_P$listenPort"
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
                var explicitPamJson = false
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
                sanitizeRange(obj.optString("pam", obj.optString("map", "")), 15.0, 260.0, 0)?.let {
                    latestPam = it
                    explicitPamJson = true
                }
                if (!explicitPamJson && latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty() && (nibpChanged || latestPam.isEmpty())) {
                    computeMeanArterialPressure(latestPaSist, latestPaDiast)?.let { latestPam = it }
                }
                sanitizeRange(obj.optString("temp", ""), 24.0, 45.0, 1)?.let { latestTemp = it }
                if (nibpChanged) latestNibpAt = now
                if (remoteIp.isNotEmpty()) latestMonitorIp = remoteIp
                latestUpdatedAt = now
                publishUpdateIfNeeded(context, force = nibpChanged)
            } catch (_: Throwable) {}
            return null
        }

        // Caso HL7-XML (<OBX> ... <OBX.3> ... <OBX.5> ... <OBX.6>) nativo del EDAN iM20 en puerto 9100
        val normalizedInput = if (trimmed.contains("<OBX") && trimmed.contains("</OBX>")) {
            val xmlAsPipe = StringBuilder("MSH|^~\\&|EDAN|IM20|SENTINEL|BOMBEROS|||ORU^R01|1|P|2.6\r")
            val obxBlocks = Regex("<OBX>[\\s\\S]*?</OBX>", RegexOption.IGNORE_CASE).findAll(trimmed)
            for (m in obxBlocks) {
                val blk = m.value
                val ceId = Regex("<(?:CE\\.1|CWE\\.1)>([^<]+)<", RegexOption.IGNORE_CASE)
                    .find(blk)?.groupValues?.getOrElse(1) { "" }?.trim() ?: ""
                val rawObx3 = Regex("<OBX\\.3>([\\s\\S]*?)</OBX\\.3>", RegexOption.IGNORE_CASE)
                    .find(blk)?.groupValues?.getOrElse(1) { "" }
                    ?.replace(Regex("<[^>]+>"), " ")?.trim() ?: ""
                val idVal = ceId.ifEmpty { rawObx3 }
                val labelVal = Regex("<(?:CE\\.2|CWE\\.2)>([^<]+)<", RegexOption.IGNORE_CASE)
                    .find(blk)?.groupValues?.getOrElse(1) { "" }?.trim() ?: ""
                val obsVal = Regex("<OBX\\.5>([^<]+)<", RegexOption.IGNORE_CASE)
                    .find(blk)?.groupValues?.getOrElse(1) { "" }?.trim() ?: ""
                val unitVal = Regex("<OBX\\.6>([^<]+)<", RegexOption.IGNORE_CASE)
                    .find(blk)?.groupValues?.getOrElse(1) { "" }?.trim() ?: ""
                if (idVal.isNotEmpty() && obsVal.isNotEmpty()) {
                    xmlAsPipe.append("OBX|1|NM|$idVal^$labelVal||$obsVal|$unitVal|||||F\r")
                }
            }
            xmlAsPipe.toString()
        } else {
            trimmed
        }

        // Caso estándar EDAN iM20: HL7 v2.x (ORU^R01)
        val segments = normalizedInput.split('\r', '\n').map { it.trim() }.filter { it.isNotEmpty() }
        if (segments.isEmpty()) return null

        var msgControlId = "1"
        var hl7Version = "2.6"
        var sendingApp = "EDAN"
        var sendingFacility = "IM20"
        var parsedAny = false
        var sawObxSegment = false
        var nibpUpdatedInFrame = false
        var explicitPamInFrame = false
        var framePaSist = ""
        var framePaDiast = ""
        var framePam = ""

        for (seg in segments) {
            if (seg.startsWith("MSH|")) {
                val fields = seg.split("|")
                sendingApp = fields.getOrElse(2) { "EDAN" }.ifBlank { "EDAN" }
                sendingFacility = fields.getOrElse(3) { "IM20" }.ifBlank { "IM20" }
                msgControlId = fields.getOrElse(9) { "1" }.ifBlank { "1" }
                hl7Version = fields.getOrElse(11) { "2.6" }.ifBlank { "2.6" }
            } else if (seg.startsWith("OBX|")) {
                sawObxSegment = true
                val fields = seg.split("|")
                val idComposite = fields.getOrElse(3) { "" }
                val rawValue = fields.getOrElse(5) { "" }.trim()
                val rawUnits = fields.getOrElse(6) { "" }.trim().uppercase(Locale.ROOT)

                val idParts = idComposite.split("^").map { it.trim().uppercase(Locale.ROOT) }
                val code = idParts.getOrElse(0) { "" }
                val label = idParts.getOrElse(1) { "" }
                val combinedKey = "$code|$label"

                val isDisconnectedValue =
                    rawValue.isEmpty() || rawValue.startsWith("-") || rawValue == "---" || rawValue == "--" || rawValue == "?"

                if (isDisconnectedValue) {
                    when {
                        code in setOf("147842", "149530", "149546", "148066", "8867-4", "HR", "PR", "ECG_HR", "SPO2_PR", "PULSE") ||
                            label in setOf("HR", "PR", "PULSE", "MDC_ECG_HEART_RATE", "MDC_PULS_OXIM_PULS_RATE") ||
                            combinedKey.contains("HEART_RATE") || combinedKey.contains("PULS_RATE") -> {
                            latestFc = ""
                        }
                        code in setOf("150456", "59408-5", "2708-6", "SPO2", "SP02", "%SPO2") ||
                            label in setOf("SPO2", "SP02", "%SPO2", "MDC_PULS_OXIM_SAT_O2") ||
                            combinedKey.contains("SAT_O2") || combinedKey.contains("SPO2") -> {
                            latestSatO2 = ""
                        }
                        code in setOf("151562", "151578", "151594", "9279-1", "RR", "RESP", "AW_RR") ||
                            label in setOf("RR", "RESP", "AW_RR", "MDC_RESP_RATE", "MDC_TTHOR_RESP_RATE", "MDC_CO2_RESP_RATE") ||
                            combinedKey.contains("RESP_RATE") -> {
                            latestFr = ""
                        }
                        combinedKey.contains("NIBP") || combinedKey.contains("NONINV") || combinedKey.contains("CUFF") ||
                            ((combinedKey.contains("PRESS") || combinedKey.contains("NBP")) &&
                                (combinedKey.contains("SYS") || combinedKey.contains("DIA") || combinedKey.contains("MEAN") || combinedKey.contains("MAP"))) -> {
                            latestPaSist = ""
                            latestPaDiast = ""
                            latestPam = ""
                            latestNibpAt = 0L
                        }
                        (code in setOf("150344", "188420", "8310-5", "TEMP", "TEMP1", "TEMP2", "TEMP_1", "TEMP_2", "T1", "T2", "TRECT", "TSKIN", "TCORE", "TBODY") ||
                            ((combinedKey.contains("TEMP") || combinedKey.contains("TRECT") || combinedKey.contains("TSKIN")) && !combinedKey.contains("DIFF"))) && code != "TD" -> {
                            latestTemp = ""
                        }
                        code in setOf("151728", "151708", "ETCO2") || combinedKey.contains("ETCO2") || combinedKey.contains("CO2_ET") -> {
                            latestEtco2 = ""
                        }
                    }
                    continue
                }

                // Presión compuesta ej. "120/80" o "120/80(93)"
                if (combinedKey.contains("NIBP") || combinedKey.contains("NONINV") || combinedKey.contains("CUFF")) {
                    val slashMatch = Regex("(\\d{2,3})\\s*/\\s*(\\d{2,3})(?:\\s*\\((\\d{2,3})\\))?").find(rawValue)
                    if (slashMatch != null) {
                        sanitizeRange(slashMatch.groupValues[1], 25.0, 320.0, 0)?.let { framePaSist = it }
                        sanitizeRange(slashMatch.groupValues[2], 10.0, 240.0, 0)?.let { framePaDiast = it }
                        if (slashMatch.groupValues.size > 3 && slashMatch.groupValues[3].isNotEmpty()) {
                            sanitizeRange(slashMatch.groupValues[3], 15.0, 260.0, 0)?.let {
                                framePam = it
                                explicitPamInFrame = true
                            }
                        }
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
                    code in setOf("150021", "150301", "150017", "8480-6", "NIBP_SYS", "NIBP-S", "NIBPSYS", "NBP_SYS", "NBP-S", "NBPS", "NSYS", "SYS", "CUFF_SYS", "IBP_SYS", "ART_SYS") ||
                        label in setOf("NIBP_SYS", "NIBP-S", "NSYS", "SYS", "MDC_PRESS_CUFF_SYS", "MDC_PRESS_BLD_NONINV_SYS") ||
                        ((combinedKey.contains("PRESS") || combinedKey.contains("NIBP") || combinedKey.contains("NBP")) && combinedKey.contains("SYS")) -> {
                        sanitizeRange(rawValue, 25.0, 320.0, 0)?.let {
                            framePaSist = it
                        }
                    }

                    // P/A Diastólica (NIBP / IBP DIA)
                    code in setOf("150022", "150302", "150018", "8462-4", "NIBP_DIA", "NIBP-D", "NIBPDIA", "NBP_DIA", "NBP-D", "NBPD", "NDIA", "DIA", "CUFF_DIA", "IBP_DIA", "ART_DIA") ||
                        label in setOf("NIBP_DIA", "NIBP-D", "NDIA", "DIA", "MDC_PRESS_CUFF_DIA", "MDC_PRESS_BLD_NONINV_DIA") ||
                        ((combinedKey.contains("PRESS") || combinedKey.contains("NIBP") || combinedKey.contains("NBP")) && combinedKey.contains("DIA")) -> {
                        sanitizeRange(rawValue, 10.0, 240.0, 0)?.let {
                            framePaDiast = it
                        }
                    }

                    // Presión Arterial Media (PAM / MAP)
                    code in setOf("150023", "150303", "150019", "8478-0", "NIBP_MAP", "NIBP-M", "NIBPMAP", "NIBP_MEAN", "NBP_MAP", "NBP-M", "NBPM", "NBP_MEAN", "NMAP", "MAP", "PAM", "MEAN", "CUFF_MAP", "IBP_MAP", "ART_MAP") ||
                        label in setOf("NIBP_MAP", "NIBP-M", "MAP", "PAM", "MEAN", "MDC_PRESS_CUFF_MEAN", "MDC_PRESS_BLD_NONINV_MEAN") ||
                        ((combinedKey.contains("PRESS") || combinedKey.contains("NIBP") || combinedKey.contains("NBP")) && (combinedKey.contains("MEAN") || combinedKey.contains("MAP") || combinedKey.contains("PAM"))) -> {
                        sanitizeRange(rawValue, 15.0, 260.0, 0)?.let {
                            framePam = it
                            explicitPamInFrame = true
                        }
                    }

                    // Temperatura Corporal (T1 / T2 / Trect / Tskin / TEMP, excluyendo TD diferencial)
                    (code in setOf("150344", "188420", "8310-5", "TEMP", "TEMP1", "TEMP2", "TEMP_1", "TEMP_2", "T1", "T2", "TRECT", "TSKIN", "TCORE", "TBODY") ||
                        label in setOf("TEMP", "TEMP1", "TEMP2", "T1", "T2", "TRECT", "TSKIN", "MDC_TEMP", "MDC_TEMP_BODY", "MDC_TEMP_SKIN") ||
                        ((combinedKey.contains("TEMP") || combinedKey.contains("TRECT") || combinedKey.contains("TSKIN")) && !combinedKey.contains("DIFF"))) && code != "TD" -> {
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

        val isFirstOrReconnectedMonitorSession =
            !hasSeenBaselineMonitorFrame || (lastMonitorFrameAt > 0L && (now - lastMonitorFrameAt) > 90_000L)
        if (sawObxSegment) {
            hasSeenBaselineMonitorFrame = true
            lastMonitorFrameAt = now
        }

        // Evaluar NIBP de la trama evitando arrastrar la presión memorizada en pantalla del EDAN iM20 de pacientes anteriores
        val hasLiveContinuousSensor =
            latestFc.isNotEmpty() || latestSatO2.isNotEmpty() || latestFr.isNotEmpty() || latestTemp.isNotEmpty() || latestEtco2.isNotEmpty()

        if (framePaSist.isNotEmpty() && framePaDiast.isNotEmpty()) {
            val framePaSig = "$framePaSist/$framePaDiast"
            val isActiveNibpPoll = now < rapidNibpPollUntilMs

            // Si recién conectamos al monitor y ya traía una P/A vieja congelada en pantalla sin haberse pedido "Tomar P/A",
            // descartarla como memoria previa del monitor hasta que realmente cambie o se dispare una toma nueva.
            if (isFirstOrReconnectedMonitorSession && !isActiveNibpPoll && latestPaSist.isEmpty()) {
                dismissedStalePaSig = framePaSig
            }

            // Durante los primeros 22s tras presionar "Tomar P/A" el manguito sigue inflando y el monitor aún muestra la P/A vieja:
            // mantener ignorada la P/A congelada previa salvo que el valor cambie o hayan pasado >= 22s de medición real.
            val inflationSettled = isActiveNibpPoll && (rapidNibpPollUntilMs - now) <= 43_000L
            val isIgnoredStaleCuff =
                dismissedStalePaSig.isNotEmpty() && framePaSig == dismissedStalePaSig && !inflationSettled
            if (!isIgnoredStaleCuff) {
                if (framePaSist != latestPaSist || framePaDiast != latestPaDiast || inflationSettled) {
                    nibpUpdatedInFrame = true
                    dismissedStalePaSig = ""
                    latestNibpAt = now
                } else if (latestNibpAt <= 0L) {
                    latestNibpAt = now
                }
                if (latestNibpAt > 0L && (now - latestNibpAt) > NIBP_MAX_AGE_MS && !isActiveNibpPoll) {
                    dismissedStalePaSig = framePaSig
                    latestPaSist = ""
                    latestPaDiast = ""
                    latestPam = ""
                } else if (!hasLiveContinuousSensor && latestNibpAt > 0L && (now - latestNibpAt) > 5 * 60_000L && !isActiveNibpPoll) {
                    dismissedStalePaSig = framePaSig
                    latestPaSist = ""
                    latestPaDiast = ""
                    latestPam = ""
                } else {
                    latestPaSist = framePaSist
                    latestPaDiast = framePaDiast
                    if (explicitPamInFrame && framePam.isNotEmpty()) {
                        latestPam = framePam
                    } else {
                        computeMeanArterialPressure(latestPaSist, latestPaDiast)?.let { latestPam = it }
                    }
                    parsedAny = true
                }
            }
        } else if (latestNibpAt > 0L && (now - latestNibpAt) > NIBP_MAX_AGE_MS) {
            if (latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty()) {
                dismissedStalePaSig = "$latestPaSist/$latestPaDiast"
            }
            latestPaSist = ""
            latestPaDiast = ""
            latestPam = ""
        }

        if (parsedAny) {
            if (remoteIp.isNotEmpty()) latestMonitorIp = remoteIp
            latestUpdatedAt = now
            publishUpdateIfNeeded(context, force = nibpUpdatedInFrame)
        } else if (sawObxSegment) {
            // El monitor está encendido en espera pero sin paciente conectado (todos los OBX vacíos o "---"/"-100")
            if (latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty()) {
                dismissedStalePaSig = "$latestPaSist/$latestPaDiast"
            }
            val hadAnyBefore =
                latestFc.isNotEmpty() || latestFr.isNotEmpty() || latestSatO2.isNotEmpty() ||
                    latestPaSist.isNotEmpty() || latestPaDiast.isNotEmpty() || latestTemp.isNotEmpty() || latestUpdatedAt > 0L
            latestFc = ""
            latestFr = ""
            latestSatO2 = ""
            latestTemp = ""
            latestEtco2 = ""
            latestPaSist = ""
            latestPaDiast = ""
            latestPam = ""
            latestUpdatedAt = 0L
            if (hadAnyBefore) {
                publishUpdateIfNeeded(context, force = true)
            }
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

            var contentLength = 0
            while (true) {
                val h = reader.readLine() ?: break
                if (h.isEmpty()) break
                if (h.startsWith("Content-Length:", ignoreCase = true)) {
                    contentLength = h.substringAfter(":").trim().toIntOrNull()?.coerceIn(0, 8192) ?: 0
                }
            }
            val reqBody = if (contentLength > 0) {
                val cbuf = CharArray(contentLength)
                var totalRead = 0
                while (totalRead < contentLength) {
                    val r = reader.read(cbuf, totalRead, contentLength - totalRead)
                    if (r <= 0) break
                    totalRead += r
                }
                String(cbuf, 0, totalRead)
            } else {
                ""
            }

            if (method == "OPTIONS") {
                val resp = "HTTP/1.1 204 No Content\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: Content-Type, Accept\r\n" +
                    "Access-Control-Allow-Private-Network: true\r\n" +
                    "Content-Length: 0\r\n\r\n"
                socket.getOutputStream().write(resp.toByteArray(Charsets.UTF_8))
                socket.getOutputStream().flush()
                return
            }

            if (path == "/api/monitor/critical" || path == "/critical") {
                try {
                    val j = if (reqBody.trim().startsWith("{")) JSONObject(reqBody.trim()) else JSONObject()
                    val active = j.optBoolean("active", false)
                    val reason = j.optString("reason", "").trim()
                    latestCriticalAlertActive = active
                    latestCriticalAlertReason = if (active) reason else ""
                    latestCriticalAlertAt = System.currentTimeMillis()
                    publishUpdateIfNeeded(context, force = true)
                } catch (_: Throwable) {}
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
                return
            }

            if (path == "/api/monitor/nibp" || path == "/nibp") {
                val bodyBytes = triggerLocalMonitorNibp(context).toByteArray(Charsets.UTF_8)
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

    private fun collectCandidateMonitorIps(context: Context): LinkedHashSet<String> {
        val candidateIps = linkedSetOf<String>()
        if (latestMonitorIp.isNotBlank() && latestMonitorIp != "127.0.0.1") {
            candidateIps.add(latestMonitorIp)
        }
        val ownIp = resolveLocalHotspotOrLanIp()
        val gwIp = resolveConnectedWifiGatewayIp(context)
        val baseIp = ownIp.ifEmpty { gwIp }
        val lastDot = baseIp.lastIndexOf('.')
        if (lastDot > 0) {
            val prefix = baseIp.substring(0, lastDot)
            val static50 = "$prefix.50"
            if (static50 != ownIp && static50 != gwIp) candidateIps.add(static50)
        }
        // Autodescubrimiento de vecinos ARP por si el monitor usa DHCP en otra IP de la subred
        try {
            java.io.File("/proc/net/arp").forEachLine { line ->
                val cols = line.trim().split(Regex("\\s+"))
                val ip = cols.getOrElse(0) { "" }
                if ((ip.startsWith("10.") || ip.startsWith("192.168.") || ip.startsWith("172.")) &&
                    ip != ownIp && ip != gwIp
                ) {
                    candidateIps.add(ip)
                }
            }
        } catch (_: Throwable) {}
        return candidateIps
    }

    private fun startOutboundMonitorPoller(context: Context) {
        val outboundPorts = intArrayOf(9100, 2575, 5000, 8000, 9500)
        executor.execute {
            var firstCycle = true
            while (running.get()) {
                val isRapidWatch = System.currentTimeMillis() < rapidNibpPollUntilMs
                try {
                    Thread.sleep(if (firstCycle) 1200L else if (isRapidWatch) 1300L else 3500L)
                    firstCycle = false
                } catch (_: InterruptedException) {
                    break
                }
                if (!running.get()) break
                val now = System.currentTimeMillis()
                val minFreshGap = if (now < rapidNibpPollUntilMs) 950L else 2800L
                if (latestUpdatedAt > 0L && (now - latestUpdatedAt) <= minFreshGap) continue

                val candidateIps = collectCandidateMonitorIps(context)
                var gotAny = false

                // Vía rápida prioritaria: puerto 9100 nativo HL7-XML del EDAN iM20 (~150-250ms)
                for (targetIp in candidateIps) {
                    if (!running.get()) break
                    if (probeMonitorServerPortOnce(context, targetIp, 9100)) {
                        gotAny = true
                        break
                    }
                }
                if (gotAny) continue

                for (targetIp in candidateIps) {
                    if (!running.get()) break
                    for (port in outboundPorts) {
                        if (port == 9100 || !running.get()) continue
                        if (probeMonitorServerPortOnce(context, targetIp, port)) {
                            gotAny = true
                            break
                        }
                    }
                    if (gotAny) break
                }
            }
        }
    }

    private fun probeMonitorServerPortOnce(context: Context, targetIp: String, port: Int): Boolean {
        val sock = Socket()
        return try {
            sock.connect(InetSocketAddress(targetIp, port), 320)
            sock.tcpNoDelay = true
            sock.soTimeout = 1600
            latestMonitorIp = targetIp
            lastConnectedPort = port
            lastTcpConnectAt = System.currentTimeMillis()
            tcpConnectCounter.incrementAndGet()

            val input = sock.getInputStream()
            val output = sock.getOutputStream()
            val outBuf = ByteArrayOutputStream(2048)
            val chunk = ByteArray(2048)

            while (outBuf.size() < 65_536) {
                val r = try {
                    input.read(chunk)
                } catch (_: SocketTimeoutException) {
                    if (outBuf.size() == 0) {
                        val ts = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date())
                        val qry = "\u000BMSH|^~\\&|SENTINEL_NAV|HIS|EDAN|IM20|$ts||QRY^R02|1|P|2.6\rQRD|$ts|R|I|Q1|||1^RD|ALL|RES\r\u001C\r"
                        output.write(qry.toByteArray(Charsets.UTF_8))
                        output.flush()
                        sock.soTimeout = 1400
                        try { input.read(chunk) } catch (_: SocketTimeoutException) { -1 }
                    } else {
                        -1
                    }
                }
                if (r <= 0) break
                outBuf.write(chunk, 0, r)
                val partialStr = outBuf.toString("UTF-8")
                if (partialStr.contains("</ORU_R01>") || partialStr.contains("</HL7Message>") || partialStr.contains("\u001C")) {
                    break
                }
                sock.soTimeout = 450
            }

            val allBytes = outBuf.toByteArray()
            if (allBytes.isNotEmpty()) {
                lastPacketBytes = allBytes.size
                lastHexPreview = toHexPreview(allBytes, allBytes.size)
                lastProtocolHint = if (port == 9100) "HL7_XML_9100" else "MONITOR_SRV_P$port"
                val raw = String(allBytes, Charsets.UTF_8)
                    .replace("\u000B", "")
                    .replace("\u001C", "")
                val ack = processHl7OrJsonPayload(context, raw, targetIp)
                if (ack != null && port != 9100) {
                    try {
                        output.write(ack)
                        output.flush()
                    } catch (_: Throwable) {}
                }
                true
            } else {
                if (lastProtocolHint.isEmpty()) {
                    lastProtocolHint = "MONITOR_SRV_ABIERTO_P$port"
                }
                false
            }
        } catch (_: Throwable) {
            false
        } finally {
            try { sock.close() } catch (_: Throwable) {}
        }
    }

    private fun computeMeanArterialPressure(paSistStr: String, paDiastStr: String): String? {
        val s = paSistStr.trim().replace(',', '.').toDoubleOrNull() ?: return null
        val d = paDiastStr.trim().replace(',', '.').toDoubleOrNull() ?: return null
        if (!s.isFinite() || !d.isFinite() || s < 25.0 || s > 320.0 || d < 10.0 || d > 240.0 || s < d) return null
        return kotlin.math.round((s + 2.0 * d) / 3.0).toInt().toString()
    }

    private fun sendNibpOrderToMonitorIp(context: Context, targetIp: String): Boolean {
        var reachedAny = false
        val ts = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date())
        val hl7Order = "\u000BMSH|^~\\&|SENTINEL|BOMBEROS|EDAN|IM20|$ts||OMG^O19|NIBP$ts|P|2.6\r" +
            "ORC|NW|NIBP$ts|||||||${ts}\r" +
            "OBR|1|NIBP$ts||150020^MDC_PRESS_CUFF^MDC|||${ts}\r\u001C\r"
        val xmlOrder = "<NIBP_CONTROL><ACTION>START</ACTION></NIBP_CONTROL>\r\n"
        val cmsNibpCmd = buildEdanBinaryFrame(0x10, byteArrayOf(0x01, 0x01, 0x00, 0x01), xorPayload = true)

        for (port in intArrayOf(9100, 9500, 9600, 2575, 5000)) {
            val sock = Socket()
            try {
                sock.connect(InetSocketAddress(targetIp, port), 260)
                sock.tcpNoDelay = true
                sock.soTimeout = 750
                reachedAny = true
                val out = sock.getOutputStream()
                val inp = sock.getInputStream()
                when (port) {
                    9600 -> out.write(cmsNibpCmd)
                    9100 -> {
                        out.write(hl7Order.toByteArray(Charsets.UTF_8))
                        out.write(xmlOrder.toByteArray(Charsets.UTF_8))
                    }
                    else -> out.write(hl7Order.toByteArray(Charsets.UTF_8))
                }
                out.flush()
                val buf = ByteArray(4096)
                val r = try { inp.read(buf) } catch (_: SocketTimeoutException) { -1 }
                if (r > 0) {
                    val raw = String(buf, 0, r, Charsets.UTF_8).replace("\u000B", "").replace("\u001C", "")
                    processHl7OrJsonPayload(context, raw, targetIp)
                }
            } catch (_: Throwable) {
            } finally {
                try { sock.close() } catch (_: Throwable) {}
            }
        }
        return reachedAny
    }

    private fun triggerLocalMonitorNibp(context: Context): String {
        val now = System.currentTimeMillis()
        rapidNibpPollUntilMs = now + 65_000L
        var monitorReached = false
        for (monIp in collectCandidateMonitorIps(context)) {
            if (sendNibpOrderToMonitorIp(context, monIp)) {
                monitorReached = true
            }
            if (probeMonitorServerPortOnce(context, monIp, 9100)) {
                monitorReached = true
            }
        }
        val map = buildStatusMap(context)
        val obj = JSONObject()
        obj.put("ok", true)
        obj.put("triggeredAt", now)
        obj.put("rapidPollActive", true)
        obj.put("monitorReached", monitorReached)
        for ((k, v) in map) {
            obj.put(k, v)
        }
        return obj.toString()
    }

    fun triggerNibpMeasurementJson(context: Context, explicitHost: String? = null): String {
        val appCtx = context.applicationContext
        val now = System.currentTimeMillis()
        if (latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty()) {
            dismissedStalePaSig = "$latestPaSist/$latestPaDiast"
        }
        rapidNibpPollUntilMs = now + 65_000L
        val ownIp = resolveLocalHotspotOrLanIp()
        val gwIp = resolveConnectedWifiGatewayIp(appCtx)
        val candidates = linkedSetOf<String>()
        if (!explicitHost.isNullOrBlank()) candidates.add(explicitHost.trim())
        if (gwIp.isNotEmpty() && gwIp != ownIp) candidates.add(gwIp)
        if ("192.168.43.1" != ownIp) candidates.add("192.168.43.1")

        executor.execute {
            for (host in candidates) {
                if (host.isBlank()) continue
                try {
                    val url = URL("http://$host:$LAN_HTTP_PORT/api/monitor/nibp")
                    val conn = (url.openConnection() as HttpURLConnection).apply {
                        connectTimeout = 550
                        readTimeout = 900
                        requestMethod = "POST"
                        setRequestProperty("Accept", "application/json")
                    }
                    if (conn.responseCode in 200..299) {
                        val txt = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                        if (txt.trim().startsWith("{")) {
                            cachedRemoteNavJsonStr = txt
                            cachedRemoteNavAt = System.currentTimeMillis()
                            break
                        }
                    }
                } catch (_: Throwable) {}
            }
            triggerLocalMonitorNibp(appCtx)
        }

        val map = buildStatusMap(appCtx)
        val obj = JSONObject()
        obj.put("ok", true)
        obj.put("triggeredAt", now)
        obj.put("rapidPollActive", true)
        for ((k, v) in map) {
            obj.put(k, v)
        }
        return obj.toString()
    }

    fun setCriticalAlertJson(
        context: Context,
        active: Boolean,
        reason: String? = null,
        explicitHost: String? = null
    ): String {
        val appCtx = context.applicationContext
        val now = System.currentTimeMillis()
        val cleanReason = if (active) (reason ?: "").trim() else ""
        latestCriticalAlertActive = active
        latestCriticalAlertReason = cleanReason
        latestCriticalAlertAt = now
        publishUpdateIfNeeded(appCtx, force = true)

        val ownIp = resolveLocalHotspotOrLanIp()
        val gwIp = resolveConnectedWifiGatewayIp(appCtx)
        val candidates = linkedSetOf<String>()
        if (!explicitHost.isNullOrBlank()) candidates.add(explicitHost.trim())
        if (gwIp.isNotEmpty() && gwIp != ownIp) candidates.add(gwIp)
        if ("192.168.43.1" != ownIp) candidates.add("192.168.43.1")

        val postPayload = JSONObject()
            .put("active", active)
            .put("reason", cleanReason)
            .put("timestamp", now)
            .toString()
            .toByteArray(Charsets.UTF_8)

        executor.execute {
            for (host in candidates) {
                if (host.isBlank() || host == ownIp) continue
                try {
                    val url = URL("http://$host:$LAN_HTTP_PORT/api/monitor/critical")
                    val conn = (url.openConnection() as HttpURLConnection).apply {
                        connectTimeout = 500
                        readTimeout = 750
                        requestMethod = "POST"
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        setRequestProperty("Accept", "application/json")
                    }
                    conn.outputStream.use { it.write(postPayload) }
                    if (conn.responseCode in 200..299) {
                        break
                    }
                } catch (_: Throwable) {}
            }
        }

        return JSONObject(buildStatusJson(appCtx))
            .put("gatewayNotified", true)
            .toString()
    }

    fun clearCriticalAndStaleSession(context: Context): String {
        val appCtx = context.applicationContext
        val now = System.currentTimeMillis()
        val hadCrit = latestCriticalAlertActive
        val nibpExpired = latestNibpAt > 0L && (now - latestNibpAt) > NIBP_MAX_AGE_MS
        latestCriticalAlertActive = false
        latestCriticalAlertReason = ""
        latestCriticalAlertAt = now
        if (nibpExpired && latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty()) {
            dismissedStalePaSig = "$latestPaSist/$latestPaDiast"
            latestPaSist = ""
            latestPaDiast = ""
            latestPam = ""
        }
        if (hadCrit || nibpExpired) {
            publishUpdateIfNeeded(appCtx, force = true)
        }
        return buildStatusJson(appCtx)
    }

    fun dismissCurrentNibpForNewPatient(context: Context): String {
        val appCtx = context.applicationContext
        val now = System.currentTimeMillis()
        if (latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty()) {
            dismissedStalePaSig = "$latestPaSist/$latestPaDiast"
        }
        val hadPaOrCrit = latestPaSist.isNotEmpty() || latestPaDiast.isNotEmpty() || latestCriticalAlertActive
        latestPaSist = ""
        latestPaDiast = ""
        latestPam = ""
        latestNibpAt = 0L
        latestCriticalAlertActive = false
        latestCriticalAlertReason = ""
        latestCriticalAlertAt = now
        if (hadPaOrCrit) {
            publishUpdateIfNeeded(appCtx, force = true)
        }
        return buildStatusJson(appCtx)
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

    private fun refreshNavGatewayInBackground(context: Context, explicitHost: String?) {
        if (!navGatewayRefreshInFlight.compareAndSet(false, true)) return
        val appCtx = context.applicationContext
        executor.execute {
            try {
                val ownIp = resolveLocalHotspotOrLanIp()
                val gwIp = resolveConnectedWifiGatewayIp(appCtx)
                val candidates = linkedSetOf<String>()
                if (!explicitHost.isNullOrBlank()) candidates.add(explicitHost.trim())
                if (gwIp.isNotEmpty() && gwIp != ownIp) candidates.add(gwIp)
                if ("192.168.43.1" != ownIp) candidates.add("192.168.43.1")

                var bestJson: JSONObject? = null
                for (host in candidates) {
                    if (host.isBlank()) continue
                    try {
                        val url = URL("http://$host:$LAN_HTTP_PORT/api/monitor/vitals")
                        val conn = (url.openConnection() as HttpURLConnection).apply {
                            connectTimeout = 480
                            readTimeout = 650
                            requestMethod = "GET"
                            setRequestProperty("Accept", "application/json")
                        }
                        if (conn.responseCode in 200..299) {
                            val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                            if (text.trim().startsWith("{")) {
                                val remoteJson = JSONObject(text)
                                remoteJson.put("localMedIp", ownIp)
                                bestJson = remoteJson
                                if (remoteJson.optBoolean("conectado", false)) {
                                    break
                                }
                            }
                        }
                    } catch (_: Throwable) {}
                }

                if (bestJson != null) {
                    val nowTs = System.currentTimeMillis()
                    val remoteTcpTs = bestJson.optLong("lastTcpConnectAt", 0L)
                    if (lastTcpConnectAt > remoteTcpTs && (nowTs - lastTcpConnectAt) <= 35_000L) {
                        bestJson.put("tcpLinkAlive", true)
                        bestJson.put("monitorIp", latestMonitorIp)
                        bestJson.put("lastConnectedPort", lastConnectedPort)
                        bestJson.put("lastTcpConnectAt", lastTcpConnectAt)
                        bestJson.put("tcpConnectCount", tcpConnectCounter.get())
                        bestJson.put("lastPacketBytes", lastPacketBytes)
                        bestJson.put("lastProtocolHint", lastProtocolHint)
                        bestJson.put("lastHexPreview", lastHexPreview)
                    }
                    cachedRemoteNavJsonStr = bestJson.toString()
                    cachedRemoteNavAt = nowTs
                }
            } finally {
                navGatewayRefreshInFlight.set(false)
            }
        }
    }

    fun fetchMonitorFromNavGatewayJson(context: Context, explicitHost: String? = null): String {
        val now = System.currentTimeMillis()
        // 1. Si este propio dispositivo recibió datos directos del EDAN iM20 hace <= 45s, devolverlos de inmediato
        if (latestUpdatedAt > 0L && (now - latestUpdatedAt) <= 45_000L) {
            return buildStatusJson(context)
        }

        // 2. Sondear por Wi-Fi local la tablet NAV (:18740) en hilo de fondo sin bloquear jamás el hilo JS del WebView
        refreshNavGatewayInBackground(context, explicitHost)

        val cachedStr = cachedRemoteNavJsonStr
        if (cachedStr.isNotEmpty() && (now - cachedRemoteNavAt) <= 20_000L) {
            return cachedStr
        }

        val ownIp = resolveLocalHotspotOrLanIp()
        val gwIp = resolveConnectedWifiGatewayIp(context)
        val localTcpAlive = activeClientsCount > 0 || (lastTcpConnectAt > 0L && (now - lastTcpConnectAt) <= 35_000L)
        return JSONObject()
            .put("ok", localTcpAlive)
            .put("conectado", false)
            .put("tcpLinkAlive", localTcpAlive)
            .put("monitorIp", latestMonitorIp)
            .put("navGatewayIp", gwIp.ifEmpty { ownIp })
            .put("localMedIp", ownIp)
            .put("tcpPort", HL7_PRIMARY_PORT)
            .put("lastConnectedPort", lastConnectedPort)
            .put("lastTcpConnectAt", lastTcpConnectAt)
            .put("tcpConnectCount", tcpConnectCounter.get())
            .put("listeningPorts", EDAN_LISTEN_PORTS.joinToString(","))
            .put("lastPacketBytes", lastPacketBytes)
            .put("lastProtocolHint", lastProtocolHint)
            .put("lastHexPreview", lastHexPreview)
            .put("gatewayProbado", gwIp)
            .toString()
    }

    fun buildStatusMap(context: Context): HashMap<String, Any> {
        val prefs = context.getSharedPreferences("SisBomCarPrefs", Context.MODE_PRIVATE)
        val unitId = (prefs.getString("selected_unit_id", "") ?: "").trim().uppercase(Locale.ROOT)
        val now = System.currentTimeMillis()
        if (latestNibpAt > 0L && (now - latestNibpAt) > NIBP_MAX_AGE_MS && now >= rapidNibpPollUntilMs) {
            if (latestPaSist.isNotEmpty() && latestPaDiast.isNotEmpty()) {
                dismissedStalePaSig = "$latestPaSist/$latestPaDiast"
            }
            latestPaSist = ""
            latestPaDiast = ""
            latestPam = ""
        }
        val hasAnyVitalNow =
            latestFc.isNotEmpty() || latestFr.isNotEmpty() || latestSatO2.isNotEmpty() ||
                latestPaSist.isNotEmpty() || latestPaDiast.isNotEmpty() || latestTemp.isNotEmpty() || latestEtco2.isNotEmpty()
        val hasFreshVitals = hasAnyVitalNow && latestUpdatedAt > 0L && (now - latestUpdatedAt) <= 45_000L
        val tcpLinkAlive = activeClientsCount > 0 || (lastTcpConnectAt > 0L && (now - lastTcpConnectAt) <= 35_000L)
        val critValid = latestCriticalAlertActive && latestCriticalAlertAt > 0L && (now - latestCriticalAlertAt) <= 300_000L
        val ownIp = resolveLocalHotspotOrLanIp()
        val gwIp = resolveConnectedWifiGatewayIp(context)
        return hashMapOf(
            "idCarro" to unitId,
            "modelo" to "EDAN iM20",
            "conectado" to hasFreshVitals,
            "tcpLinkAlive" to tcpLinkAlive,
            "monitorIp" to latestMonitorIp,
            "navGatewayIp" to ownIp.ifEmpty { gwIp },
            "localMedIp" to ownIp,
            "tcpPort" to HL7_PRIMARY_PORT,
            "tcpAltPort" to HL7_ALT_PORT,
            "edanHl7Port" to EDAN_IM20_HL7_PORT,
            "edanCmsPort" to EDAN_IM20_CMS_PORT,
            "listeningPorts" to EDAN_LISTEN_PORTS.joinToString(","),
            "lastConnectedPort" to lastConnectedPort,
            "lastTcpConnectAt" to lastTcpConnectAt,
            "tcpConnectCount" to tcpConnectCounter.get(),
            "lastPacketBytes" to lastPacketBytes,
            "lastProtocolHint" to lastProtocolHint,
            "lastHexPreview" to lastHexPreview,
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
            "alertaCriticaActiva" to critValid,
            "alertaCriticaMotivo" to (if (critValid) latestCriticalAlertReason else ""),
            "alertaCriticaAt" to latestCriticalAlertAt,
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
        val sig = "$latestFc|$latestFr|$latestPaSist|$latestPaDiast|$latestPam|$latestSatO2|$latestTemp|$latestCriticalAlertActive|$latestCriticalAlertReason"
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
