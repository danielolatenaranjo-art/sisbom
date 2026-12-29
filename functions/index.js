const {onDocumentCreated, onDocumentUpdated, onDocumentWritten} = require("firebase-functions/v2/firestore");
const {onRequest} = require("firebase-functions/v2/https");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {setGlobalOptions} = require("firebase-functions/v2");
const admin = require("firebase-admin");
const crypto = require("crypto");
const http2 = require("http2");

admin.initializeApp();
setGlobalOptions({maxInstances: 10});

// ============================================================================
// DIRECT HTTP/2 APNs SENDER (BYPASSES FIREBASE CONSOLE APNs CREDENTIAL ISSUES)
// Key ID: 5LAKW2U93F | Team ID: NFR3L3CC3L | Environment: Sandbox & Production
// ============================================================================
const APNS_KEY_ID = "5LAKW2U93F";
const APNS_TEAM_ID = "NFR3L3CC3L";
const APNS_BUNDLE_ID = "com.misisbom.sisbom.NFR3L3CC3L";
const APNS_LEGACY_BUNDLE_ID = "com.misisbom.sisbom";
const APNS_P8_KEY = [
  "-----BEGIN PRIVATE KEY-----",
  "MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQgZq+ZjJqT3FVw7uPJ",
  "asrKEqqdSX1W+Tw91JLjhNuO/gKgCgYIKoZIzj0DAQehRANCAAQqqufVBTeS4nD6",
  "u278mfmTx8IzESZBMjI33kiFaLES4bolidmABM12l4PIzIPrHSQzKBAxsk7mGNPP",
  "RqGC5IA9",
  "-----END PRIVATE KEY-----"
].join("\n");

let cachedApnsJwt = "";
let cachedApnsJwtIssuedAt = 0;

function getApnsJwt() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedApnsJwt && (nowSec - cachedApnsJwtIssuedAt) < 2700) {
    return cachedApnsJwt;
  }
  const header = Buffer.from(JSON.stringify({alg: "ES256", kid: APNS_KEY_ID})).toString("base64url");
  const claims = Buffer.from(JSON.stringify({iss: APNS_TEAM_ID, iat: nowSec})).toString("base64url");
  const sign = crypto.createSign("SHA256");
  sign.update(`${header}.${claims}`);
  const sig = sign.sign({key: APNS_P8_KEY, dsaEncoding: "ieee-p1363"}).toString("base64url");
  cachedApnsJwt = `${header}.${claims}.${sig}`;
  cachedApnsJwtIssuedAt = nowSec;
  return cachedApnsJwt;
}

function sendSingleApnsHttp2(
  host,
  apnsToken,
  payloadObj,
  collapseId,
  priority = "10",
  topic = APNS_BUNDLE_ID,
  ttlSeconds = 300,
  pushType = "alert"
) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };
    try {
      const client = http2.connect(host);
      client.on("error", (err) => {
        try { client.close(); } catch (_) {}
        finish({status: 0, reason: err.message});
      });
      client.setTimeout(6000, () => {
        try { client.close(); } catch (_) {}
        finish({status: 0, reason: "timeout"});
      });
      const safeTtl = Math.max(60, Math.min(3600, Number(ttlSeconds) || 300));
      const headers = {
        ":method": "POST",
        ":path": `/3/device/${apnsToken}`,
        "authorization": `bearer ${getApnsJwt()}`,
        "apns-topic": String(topic || APNS_BUNDLE_ID),
        "apns-push-type": String(pushType || "alert"),
        "apns-priority": String(priority),
        "apns-expiration": String(Math.floor(Date.now() / 1000) + safeTtl)
      };
      if (collapseId) {
        headers["apns-collapse-id"] = String(collapseId).slice(0, 64);
      }
      const req = client.request(headers);
      let status = 0;
      let respBody = "";
      req.on("response", (h) => { status = Number(h[":status"] || 0); });
      req.on("data", (chunk) => { respBody += chunk; });
      req.on("end", () => {
        try { client.close(); } catch (_) {}
        finish({status, body: respBody});
      });
      req.on("error", (err) => {
        try { client.close(); } catch (_) {}
        finish({status: 0, reason: err.message});
      });
      req.end(JSON.stringify(payloadObj));
    } catch (err) {
      finish({status: 0, reason: err.message});
    }
  });
}

async function sendDirectApnsToDevice(
  apnsToken,
  payloadObj,
  collapseId,
  priority = "10",
  ttlSeconds = 300,
  pushType = "alert"
) {
  const cleanHex = String(apnsToken || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    return {delivered: false, status: 0, body: "InvalidHex", via: "none"};
  }
  const prodRes = await sendSingleApnsHttp2("https://api.push.apple.com", cleanHex, payloadObj, collapseId, priority, APNS_BUNDLE_ID, ttlSeconds, pushType);
  if (prodRes.status === 200) {
    return {delivered: true, status: 200, body: "", via: "apns-prod"};
  }
  const prodBodyStr = String(prodRes.body || "");
  if (prodRes.status === 400 && prodBodyStr.includes("BadDeviceToken")) {
    const sandRes = await sendSingleApnsHttp2("https://api.sandbox.push.apple.com", cleanHex, payloadObj, collapseId, priority, APNS_BUNDLE_ID, ttlSeconds, pushType);
    if (sandRes.status === 200) {
      return {delivered: true, status: 200, body: "", via: "apns-sandbox"};
    }
  }
  if (prodRes.status === 400 && (prodBodyStr.includes("DeviceTokenNotForTopic") || prodBodyStr.includes("BadDeviceToken"))) {
    const legProdRes = await sendSingleApnsHttp2("https://api.push.apple.com", cleanHex, payloadObj, collapseId, priority, APNS_LEGACY_BUNDLE_ID, ttlSeconds, pushType);
    if (legProdRes.status === 200) {
      return {delivered: true, status: 200, body: "", via: "apns-legacy"};
    }
    if (legProdRes.status === 400 && String(legProdRes.body || "").includes("BadDeviceToken")) {
      const legSandRes = await sendSingleApnsHttp2("https://api.sandbox.push.apple.com", cleanHex, payloadObj, collapseId, priority, APNS_LEGACY_BUNDLE_ID, ttlSeconds, pushType);
      if (legSandRes.status === 200) {
        return {delivered: true, status: 200, body: "", via: "apns-legacy-sandbox"};
      }
    }
  }
  console.warn("[APNs] Rejected token", cleanHex.slice(0, 12), "status=", prodRes.status, "body=", prodRes.body || prodRes.reason || "");
  return {delivered: false, status: prodRes.status, body: String(prodRes.body || prodRes.reason || ""), via: "none"};
}

const APNS_CRITICAL_ALERTS_ENABLED =
  String(process.env.APNS_CRITICAL_ALERTS_ENABLED || "true").trim().toLowerCase() !== "false";

function buildApnsApsObject({
  title,
  body,
  sound = "despacho.mp3",
  category = "EMERGENCY_DISPATCH",
  interruptionLevel = "active",
  relevanceScore = 1.0,
  includeSound = true
}) {
  const isEmergencyCriticalCategory =
    String(category || "").trim().toUpperCase() === "EMERGENCY_DISPATCH";
  const useCriticalAlert =
    APNS_CRITICAL_ALERTS_ENABLED && isEmergencyCriticalCategory && Boolean(includeSound);
  const safeLevel = useCriticalAlert
    ? "critical"
    : (interruptionLevel === "passive"
        ? "passive"
        : (interruptionLevel === "time-sensitive" ? "time-sensitive" : "active"));
  const aps = {
    alert: {
      title: String(title || "SENTINEL ONE"),
      body: String(body || "")
    },
    badge: 1,
    category: String(category || "EMERGENCY_DISPATCH"),
    "interruption-level": safeLevel,
    "relevance-score": Number(relevanceScore || 1.0),
    "content-available": 1
  };
  if (includeSound && sound) {
    aps.sound = useCriticalAlert
      ? {critical: 1, name: String(sound), volume: 1.0}
      : String(sound);
  }
  return aps;
}

async function sendIosFcmFallbackToDevice(fcmToken, {
  title,
  body,
  sound = "despacho.mp3",
  category = "EMERGENCY_DISPATCH",
  interruptionLevel = "time-sensitive",
  relevanceScore = 1.0,
  priority = "10",
  collapseId = "",
  data = {},
  includeSound = true,
  ttlSeconds = 300,
  silentBackgroundOnly = false
}) {
  const tok = String(fcmToken || "").trim();
  if (!isValidFcmRegistrationToken(tok)) return false;

  const stringData = {};
  for (const [k, v] of Object.entries(data || {})) {
    stringData[k] = String(v ?? "");
  }

  const safeTtl = Math.max(60, Math.min(3600, Number(ttlSeconds) || 300));
  const aps = silentBackgroundOnly
    ? {"content-available": 1}
    : buildApnsApsObject({
        title,
        body,
        sound,
        category,
        interruptionLevel,
        relevanceScore,
        includeSound
      });

  const apnsHeaders = {
    "apns-priority": silentBackgroundOnly ? "5" : String(priority || "10"),
    "apns-push-type": silentBackgroundOnly ? "background" : "alert",
    "apns-expiration": String(Math.floor(Date.now() / 1000) + safeTtl)
  };
  if (collapseId) {
    apnsHeaders["apns-collapse-id"] = String(collapseId).slice(0, 64);
  }

  try {
    await admin.messaging().send({
      token: tok,
      data: stringData,
      apns: {
        headers: apnsHeaders,
        payload: {aps}
      }
    });
    return true;
  } catch (err) {
    console.warn("[iOS FCM Fallback] Failed for token", tok.slice(0, 16), err.message);
    return false;
  }
}

async function sendDirectApnsToIosUsers({
  title,
  body,
  sound = "despacho.mp3",
  category = "EMERGENCY_DISPATCH",
  interruptionLevel = "time-sensitive",
  relevanceScore = 1.0,
  priority = "10",
  collapseId = "",
  data = {},
  targetUserIds = null,
  excludeUserIds = null,
  onlyConductors = false,
  respectStatus09ForSound = true,
  unrespondedOnlyForDispatchId = "",
  respondedUserIds = null,
  ttlSeconds = 300,
  silentBackgroundOnly = false
}) {
  try {
    const db = admin.firestore();
    let docs = [];
    if (Array.isArray(targetUserIds)) {
      if (targetUserIds.length === 0) return;
      const snaps = await Promise.all(
        targetUserIds.map((uid) => db.collection("personal").doc(String(uid).trim()).get().catch(() => null))
      );
      docs = snaps.filter((s) => s && s.exists);
    } else {
      const snap = await db.collection("personal").get();
      docs = snap.docs;
    }

    const excludeSet = new Set(
      Array.isArray(excludeUserIds) ? excludeUserIds.map((id) => String(id || "").trim()).filter(Boolean) : []
    );

    const targetsMap = new Map();
    for (const d of docs) {
      const p = d.data() || {};
      if (d.id === "init" || p.placeholder === true) continue;
      const actStr = String(p.activo ?? "SI").trim().toUpperCase();
      if (p.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO") continue;
      if (p.modoAvion === true || p.silencioAbsoluto === true) continue;
      const docUid = String(p.idRegistro || d.id || "").trim();
      if (docUid && excludeSet.has(docUid)) continue;
      const cleanApns = String(p.apnsToken || "").trim().toLowerCase();
      const hasApns = /^[0-9a-f]{64}$/.test(cleanApns);
      const rawPlat = String(p.platform || "").trim().toLowerCase();
      if (rawPlat === "android" && !hasApns) continue;
      if (onlyConductors && !isConductorFlag(p)) continue;
      const est = String(p.estado || (p.disponible === false ? "0-8" : "0-9")).trim().toUpperCase();
      if (unrespondedOnlyForDispatchId) {
        if (est !== "0-9") continue;
        const enSvc = String(p.enServicio || "").trim();
        if (enSvc === unrespondedOnlyForDispatchId || enSvc === `-${unrespondedOnlyForDispatchId}`) continue;
        const uid = String(p.idRegistro || d.id || "").trim();
        if (respondedUserIds && respondedUserIds.has(uid)) continue;
      }

      const fcmTok = String(p.deviceId || p.fcmToken || p.tokenFcm || p.tokenIos || "").trim();
      const hasFcm = rawPlat !== "android" && isValidFcmRegistrationToken(fcmTok);
      if (!(rawPlat === "ios" || hasApns)) continue;
      if (!hasApns && !hasFcm) continue;

      const includeSound = !respectStatus09ForSound || est === "0-9";
      const targetKey = hasApns ? `apns:${cleanApns}` : `fcm:${fcmTok}`;
      const prev = targetsMap.get(targetKey);
      if (!prev) {
        targetsMap.set(targetKey, {cleanApns, hasApns, fcmTok, hasFcm, includeSound});
      } else if (includeSound && !prev.includeSound) {
        prev.includeSound = true;
      }
    }

    if (targetsMap.size === 0) return;

    const buildApnsPayload = (includeSound) => Object.assign({}, data, {
      aps: silentBackgroundOnly
        ? {"content-available": 1}
        : buildApnsApsObject({
            title,
            body,
            sound,
            category,
            interruptionLevel,
            relevanceScore,
            includeSound
          })
    });

    const audiblePayload = buildApnsPayload(true);
    const silentPayload = buildApnsPayload(false);
    const effectivePriority = silentBackgroundOnly ? "5" : priority;
    const effectivePushType = silentBackgroundOnly ? "background" : "alert";

    let apnsOk = 0;
    let fcmFallbackOk = 0;
    let failed = 0;

    await Promise.all(Array.from(targetsMap.values()).map(async (target) => {
      const payloadObj = (target.includeSound && !silentBackgroundOnly) ? audiblePayload : silentPayload;
      if (target.hasApns) {
        const res = await sendDirectApnsToDevice(
          target.cleanApns,
          payloadObj,
          collapseId,
          effectivePriority,
          ttlSeconds,
          effectivePushType
        );
        if (res.delivered) {
          apnsOk += 1;
          return;
        }
        if (target.hasFcm) {
          const okFcm = await sendIosFcmFallbackToDevice(target.fcmTok, {
            title,
            body,
            sound,
            category,
            interruptionLevel,
            relevanceScore,
            priority: effectivePriority,
            collapseId,
            data,
            includeSound: target.includeSound,
            ttlSeconds,
            silentBackgroundOnly
          });
          if (okFcm) {
            fcmFallbackOk += 1;
            return;
          }
        }
        failed += 1;
        return;
      }

      if (target.hasFcm) {
        const okFcm = await sendIosFcmFallbackToDevice(target.fcmTok, {
          title,
          body,
          sound,
          category,
          interruptionLevel,
          relevanceScore,
          priority: effectivePriority,
          collapseId,
          data,
          includeSound: target.includeSound,
          ttlSeconds,
          silentBackgroundOnly
        });
        if (okFcm) {
          fcmFallbackOk += 1;
        } else {
          failed += 1;
        }
      }
    }));

    console.info("[iOS Push Summary]", JSON.stringify({
      collapseId,
      targets: targetsMap.size,
      apnsOk,
      fcmFallbackOk,
      failed
    }));
  } catch (err) {
    console.warn("APNs direct send warning:", err.message);
  }
}

function isConductorFlag(p) {
  if (!p || typeof p !== "object") return false;
  if (p.conductor === true || p.esConductor === true) return true;
  if (typeof p.conductor === "number" && p.conductor !== 0) return true;
  const s = String(p.conductor ?? p.esConductor ?? "").trim().toUpperCase();
  return s === "SI" || s === "SÍ" || s === "TRUE" || s === "1";
}

function isCommanderFlag(p) {
  if (!p || typeof p !== "object") return false;
  const rad = String(p.idRadial ?? "").trim();
  const modoAdmin =
    p.modoAdmin === true ||
    p.ModoAdmin === true ||
    String(p.modoAdmin || "").trim().toUpperCase() === "SI" ||
    String(p.modoAdmin || "").trim().toUpperCase() === "TRUE";
  return rad === "1" || parseInt(rad, 10) === 1 || modoAdmin;
}

async function resolveActiveCentralOperatorId(db) {
  try {
    const centralSnap = await db.collection("accesos").doc("central").get();
    if (!centralSnap || !centralSnap.exists) return "";
    const cData = centralSnap.data() || {};
    const estado = String(cData.estado || "").trim().toLowerCase();
    const idReg = String(cData.idRegistro || "").trim();
    return (estado === "activo" && idReg) ? idReg : "";
  } catch (_) {
    return "";
  }
}

async function sendDirectFcmToAndroidUsers({
  data = {},
  priority = "high",
  ttl = 300000,
  targetUserIds = null,
  excludeUserIds = null,
  onlyConductors = false,
  onlyCentralOperator = false,
  tag = "push"
}) {
  try {
    const db = admin.firestore();
    let effectiveTargetIds = targetUserIds;

    if (onlyCentralOperator) {
      const centralId = await resolveActiveCentralOperatorId(db);
      if (!centralId) {
        console.info("[Android Push Summary]", JSON.stringify({
          tag,
          targets: 0,
          successCount: 0,
          failureCount: 0,
          reason: "no-active-central-operator"
        }));
        return;
      }
      effectiveTargetIds = Array.isArray(effectiveTargetIds)
        ? effectiveTargetIds.filter((id) => String(id).trim() === centralId)
        : [centralId];
    }

    let docs = [];
    if (Array.isArray(effectiveTargetIds)) {
      const cleanTargets = Array.from(new Set(
        effectiveTargetIds.map((uid) => String(uid || "").trim()).filter(Boolean)
      ));
      if (cleanTargets.length === 0) return;
      const snaps = await Promise.all(
        cleanTargets.map((uid) => db.collection("personal").doc(uid).get().catch(() => null))
      );
      docs = snaps.filter((s) => s && s.exists);
      if (docs.length < cleanTargets.length) {
        const foundIds = new Set(docs.map((s) => {
          const pd = s.data() || {};
          return String(pd.idRegistro || s.id || "").trim();
        }));
        const missing = cleanTargets.filter((uid) => !foundIds.has(uid));
        if (missing.length > 0) {
          const fullSnap = await db.collection("personal").get();
          const missingSet = new Set(missing);
          fullSnap.docs.forEach((d) => {
            const pd = d.data() || {};
            const pUid = String(pd.idRegistro || d.id || "").trim();
            if (missingSet.has(pUid)) {
              docs.push(d);
            }
          });
        }
      }
    } else {
      const snap = await db.collection("personal").get();
      docs = snap.docs;
    }

    const excludeSet = new Set(
      Array.isArray(excludeUserIds)
        ? excludeUserIds.map((id) => String(id || "").trim()).filter(Boolean)
        : []
    );

    const tokenSet = new Set();
    const tokenOwnerByTok = new Map();
    for (const d of docs) {
      const p = d.data() || {};
      if (d.id === "init" || p.placeholder === true) continue;
      const actStr = String(p.activo ?? "SI").trim().toUpperCase();
      if (p.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO") continue;
      if (p.modoAvion === true || p.silencioAbsoluto === true) continue;

      const uid = String(p.idRegistro || d.id || "").trim();
      if (uid && excludeSet.has(uid)) continue;
      if (onlyConductors && !isConductorFlag(p)) continue;

      const rawMulti = p.multiDispositivo;
      const isMulti =
        rawMulti === true ||
        ["true", "1", "si", "sí"].includes(String(rawMulti || "").trim().toLowerCase()) ||
        isCommanderFlag(p);

      // Si es usuario multi-dispositivo / Comandante / modoAdmin, permitir que su Android reciba FCM
      // aunque también tenga iniciada sesión en iOS (apnsToken / platform === "ios").
      if (!isMulti && resolveEffectivePlatform(p) === "ios") continue;

      if (isMulti) {
        const candidates = [
          p.deviceId,
          p.fcmToken,
          p.tokenFcm,
          ...(Array.isArray(p.deviceIds) ? p.deviceIds : [])
        ];
        for (const cand of candidates) {
          const cleanTok = String(cand || "").trim();
          if (isValidFcmRegistrationToken(cleanTok)) {
            tokenSet.add(cleanTok);
            if (!tokenOwnerByTok.has(cleanTok)) tokenOwnerByTok.set(cleanTok, uid);
          }
        }
      } else {
        const fcmTok = String(p.deviceId || p.fcmToken || p.tokenFcm || "").trim();
        if (isValidFcmRegistrationToken(fcmTok)) {
          tokenSet.add(fcmTok);
          if (!tokenOwnerByTok.has(fcmTok)) tokenOwnerByTok.set(fcmTok, uid);
        }
      }
    }

    const tokens = Array.from(tokenSet);
    if (tokens.length === 0) {
      console.info("[Android Push Summary]", JSON.stringify({
        tag,
        targets: 0,
        successCount: 0,
        failureCount: 0
      }));
      return;
    }

    const stringData = {};
    for (const [k, v] of Object.entries(data || {})) {
      stringData[k] = String(v ?? "");
    }

    const androidConfig = Number(ttl) > 0
      ? {priority: String(priority || "high"), ttl: Number(ttl)}
      : {priority: String(priority || "high")};

    let successCount = 0;
    let failureCount = 0;
    const sampleErrors = [];

    for (let i = 0; i < tokens.length; i += 500) {
      const chunk = tokens.slice(i, i + 500);
      const batchRes = await admin.messaging().sendEachForMulticast({
        tokens: chunk,
        data: stringData,
        android: androidConfig
      });
      successCount += Number(batchRes.successCount || 0);
      failureCount += Number(batchRes.failureCount || 0);
      if (Array.isArray(batchRes.responses)) {
        for (let idx = 0; idx < batchRes.responses.length; idx++) {
          const resp = batchRes.responses[idx];
          if (!resp.success && resp.error && sampleErrors.length < 5) {
            sampleErrors.push({
              uid: tokenOwnerByTok.get(chunk[idx]) || "",
              code: resp.error.code || "",
              message: resp.error.message || ""
            });
          }
        }
      }
    }

    console.info("[Android Push Summary]", JSON.stringify({
      tag,
      targets: tokens.length,
      successCount,
      failureCount,
      ...(sampleErrors.length > 0 ? {sampleErrors} : {})
    }));
  } catch (err) {
    console.warn("FCM direct send warning:", err.message);
  }
}

function resolveApnsSound(clave) {
  if (!clave) return "despacho.mp3";
  const c = String(clave).toUpperCase().trim();
  if (c.startsWith("10-12")) return "c10_12.mp3";
  if (c.includes("FORESTAL")) return "c10_2Forestal.mp3";
  if (c.includes("10-30")) return "c10_30.mp3";
  if (c.includes("9-0")) return "c9_0.mp3";
  if (c.includes("LLAMADO") && c.includes("COMANDANCIA")) return "c_llamadoComandancia.mp3";
  if (c.startsWith("10-10")) return "c10_10.mp3";
  if (c.startsWith("10-15")) return "c10_15.mp3";
  if (c.startsWith("10-0")) return "c10_0.mp3";
  if (c.startsWith("10-1")) return "c10_1.mp3";
  if (c.startsWith("10-2")) return "c10_2.mp3";
  if (c.startsWith("10-3")) return "c10_3.mp3";
  if (c.startsWith("10-4")) return "c10_4.mp3";
  if (c.startsWith("10-5")) return "c10_5.mp3";
  if (c.startsWith("10-6")) return "c10_6.mp3";
  if (c.startsWith("10-7")) return "c10_7.mp3";
  if (c.startsWith("10-8")) return "c10_8.mp3";
  if (c.startsWith("10-9")) return "c10_9.mp3";
  return "despacho.mp3";
}

let cachedCustomRadioDispatchCfg = null;
let cachedCustomRadioDispatchTs = 0;

function normalizeFunctionToneSlotId(rawKey = "") {
  const c = String(rawKey || "").toUpperCase().trim();
  if (!c) return "";
  if (c.includes("FORESTAL")) return "ALARMA_FORESTAL";
  if (c.includes("LLAMADO") && c.includes("COMANDANCIA")) return "LLAMADO_DE_COMANDANCIA";
  return c.replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

async function getCustomRadioDispatchCfg() {
  const now = Date.now();
  if (cachedCustomRadioDispatchCfg && (now - cachedCustomRadioDispatchTs) < 60000) {
    return cachedCustomRadioDispatchCfg;
  }
  try {
    const snap = await admin.firestore().collection("configuracion").doc("radio_despacho").get();
    cachedCustomRadioDispatchCfg = snap.exists ? (snap.data() || {}) : {};
    cachedCustomRadioDispatchTs = now;
    return cachedCustomRadioDispatchCfg;
  } catch (_) {
    return cachedCustomRadioDispatchCfg || {};
  }
}

async function resolveInstitutionApnsAndAndroidTone(clave, claveApoyo = "") {
  const effectiveKey =
    String(clave || "").toUpperCase().startsWith("10-12") && String(claveApoyo || "").trim()
      ? String(claveApoyo).trim()
      : String(clave || "").trim();
  const fallbackBundled = resolveApnsSound(effectiveKey || clave);
  const cfg = await getCustomRadioDispatchCfg();
  const tonos = (cfg && typeof cfg.tonos === "object" && cfg.tonos) ? cfg.tonos : {};
  const botones = Array.isArray(cfg && cfg.botonesConsola) ? cfg.botonesConsola : [];
  const slotId = normalizeFunctionToneSlotId(effectiveKey);

  let matched = (slotId && tonos[slotId]) ? tonos[slotId] : null;
  if (!matched && slotId) {
    matched = botones.find((b) => normalizeFunctionToneSlotId(b && (b.slotId || b.clave)) === slotId && (b.iosFileName || b.url)) || null;
  }
  if (!matched && tonos.TONO_BASE_DESPACHO && (tonos.TONO_BASE_DESPACHO.iosFileName || tonos.TONO_BASE_DESPACHO.url)) {
    matched = tonos.TONO_BASE_DESPACHO;
  }

  if (matched && (matched.iosFileName || matched.url || matched.iosWavUrl)) {
    return {
      iosSound: String(matched.iosFileName || fallbackBundled).trim(),
      customToneUrl: String(matched.url || matched.iosWavUrl || "").trim(),
      customToneSlot: String(slotId || "TONO_BASE_DESPACHO")
    };
  }
  return {
    iosSound: fallbackBundled,
    customToneUrl: "",
    customToneSlot: ""
  };
}

async function resolveInstitutionGlobalSlotSound(slotId, fallbackBundled) {
  const cfg = await getCustomRadioDispatchCfg();
  const tonos = (cfg && typeof cfg.tonos === "object" && cfg.tonos) ? cfg.tonos : {};
  const item = tonos[slotId];
  if (item && (item.iosFileName || item.url || item.iosWavUrl)) {
    return {
      iosSound: String(item.iosFileName || fallbackBundled).trim(),
      customToneUrl: String(item.url || item.iosWavUrl || "").trim()
    };
  }
  return {
    iosSound: fallbackBundled,
    customToneUrl: ""
  };
}

function isValidFcmRegistrationToken(raw) {
  const tok = String(raw || "").trim();
  return tok.length > 60 && tok.includes(":");
}

function resolveEffectivePlatform(docData) {
  const raw = String((docData && docData.platform) || "").trim().toLowerCase();
  if (raw === "android") return "android";
  const hasApns = /^[0-9a-f]{64}$/.test(String((docData && docData.apnsToken) || "").trim().toLowerCase());
  if (hasApns || raw === "ios") return "ios";
  return "";
}

const MAX_DISPATCH_PUSH_AGE_MS = 5 * 60 * 1000; // 5 minutos máximo (Idéntico a TimeValidation.kt de Android)
const MAX_UNIT_REQ_PUSH_AGE_MS = 90 * 1000; // 90s máximo para solicitudes 12-10 y 6-6

function parseDispatchEpochMs(data) {
  if (!data || typeof data !== "object") return 0;
  const candidates = [data.createdAt, data.timestamp, data.creadoEn, data.horaCreacion];
  for (const val of candidates) {
    if (val === null || val === undefined) continue;
    if (typeof val === "number" && Number.isFinite(val) && val > 1000000000000) {
      return Math.floor(val);
    }
    if (typeof val === "object" && typeof val.toMillis === "function") {
      const ms = val.toMillis();
      if (ms > 1000000000000) return ms;
    }
    if (typeof val === "object" && typeof val.seconds === "number") {
      const ms = val.seconds * 1000;
      if (ms > 1000000000000) return ms;
    }
    if (typeof val === "string") {
      const clean = val.trim();
      if (/^\d{13,15}(\.\d+)?$/.test(clean)) {
        return Math.floor(Number(clean));
      }
      const isoMs = Date.parse(clean);
      if (!Number.isNaN(isoMs) && isoMs > 1000000000000) {
        return isoMs;
      }
    }
  }
  return 0;
}

function isDispatchDataTooOld(data, maxAgeMs = MAX_DISPATCH_PUSH_AGE_MS) {
  const createdMs = parseDispatchEpochMs(data);
  if (createdMs <= 0) return false;
  return (Date.now() - createdMs) > maxAgeMs;
}

function isDispatchClosedState(data) {
  if (!data || typeof data !== "object") return true;
  const est = String(data.estado || "").toLowerCase().trim();
  const opFinal = String(data.operadorFinal || "").trim();
  const finAt = Number(data.finalizadoAt || 0);
  return (
    data.cerrado === true ||
    data.visibleMovil === false ||
    (opFinal !== "" && opFinal !== "null" && opFinal !== "<null>") ||
    finAt > 0 ||
    ["cerrado", "cerrada", "finalizado", "finalizada", "cancelado", "cancelada", "anulado", "anulada", "terminado", "terminada"].includes(est)
  );
}

async function subscribeFcmTokenForUser(token, userId, isConductor, isCentral, platform = "", hasValidApns = false) {
  if (!isValidFcmRegistrationToken(token)) return;
  const cleanId = String(userId || "").trim().replace(/\s+/g, "");
  const topics = ["all", "despachos", "alertas", "alertas_generales"];
  if (cleanId) {
    topics.push(`usuario_${cleanId}`);
    topics.push(`personal_${cleanId}`);
  }
  if (isConductor) topics.push("conductores");
  if (isCentral) topics.push("central_operador");

  const isIosDevice = String(platform || "").trim().toLowerCase() === "ios";
  if (isIosDevice && hasValidApns) {
    // Los dispositivos iOS con apnsToken directo reciben push individualizado vía sendDirectApnsToIosUsers (con filtro 0-9/0-8).
    // Desuscribirlos de los tópicos FCM grupales evita recibir doble push y doble audio (eco).
    await Promise.all(
      topics.map((t) =>
        admin.messaging().unsubscribeFromTopic([token], t).catch(() => null)
      )
    );
    return;
  }

  const subResults = await Promise.all(
    topics.map((t) =>
      admin.messaging().subscribeToTopic([token], t)
        .then((res) => ({topic: t, res}))
        .catch((err) => ({topic: t, err: err.message}))
    )
  );
  for (const item of subResults) {
    if (item.err) {
      console.warn("[FCM Topic Subscribe Error]", item.topic, item.err);
    } else if (item.res && item.res.failureCount > 0) {
      const firstErr = item.res.errors && item.res.errors[0] ? item.res.errors[0].error : {};
      console.warn("[FCM Topic Subscribe Warning]", item.topic, JSON.stringify(firstErr));
    }
  }
  if (!isConductor) {
    await admin.messaging().unsubscribeFromTopic([token], "conductores").catch(() => null);
  }
  if (!isCentral) {
    await admin.messaging().unsubscribeFromTopic([token], "central_operador").catch(() => null);
  }
}

function extractUnitsString(data) {
  if (!data) return "";
  if (Array.isArray(data.carros) && data.carros.length > 0) {
    return data.carros.join(" / ");
  }
  if (typeof data.carrosTexto === "string" && data.carrosTexto.trim() !== "") {
    return data.carrosTexto.split(/[,/]+/).map((s) => s.trim()).filter(Boolean).join(" / ");
  }
  if (typeof data.carros === "string" && data.carros.trim() !== "") {
    return data.carros.split(/[,/]+/).map((s) => s.trim()).filter(Boolean).join(" / ");
  }
  if (Array.isArray(data.unidades)) {
    return data.unidades.join(" / ");
  }
  if (data.unidades && typeof data.unidades === "object") {
    return Object.keys(data.unidades).join(" / ");
  }
  return "";
}

function getChileDateTimeStrings(epochMs) {
  const ts = Number(epochMs) > 0 ? Number(epochMs) : Date.now();
  const d = new Date(ts);
  try {
    const parts = new Intl.DateTimeFormat("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).formatToParts(d);
    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const day = (map.day || "01").padStart(2, "0");
    const month = (map.month || "01").padStart(2, "0");
    const year = map.year || String(d.getUTCFullYear());
    let hour = (map.hour || "00").padStart(2, "0");
    if (hour === "24") hour = "00";
    const minute = (map.minute || "00").padStart(2, "0");
    return {
      fechaDespacho: `${day}-${month}-${year}`,
      horaDespacho: `${hour}:${minute}`
    };
  } catch (e) {
    const cl = new Date(ts - 3 * 3600 * 1000);
    const day = String(cl.getUTCDate()).padStart(2, "0");
    const month = String(cl.getUTCMonth() + 1).padStart(2, "0");
    const year = String(cl.getUTCFullYear());
    const hour = String(cl.getUTCHours()).padStart(2, "0");
    const minute = String(cl.getUTCMinutes()).padStart(2, "0");
    return {
      fechaDespacho: `${day}-${month}-${year}`,
      horaDespacho: `${hour}:${minute}`
    };
  }
}

// 2. ACTUALIZACIÓN DE DESPACHO (Escalamiento 10-0 -> 10-30, 10-2 -> FORESTAL, Solicitudes 12-10 / 6-6 y Liberación enServicio al finalizar)
const onDispatchUpdated = onDocumentUpdated("despachos/{dispatchId}", async (event) => {
  const before = event.data.before.data() || {};
  const after = event.data.after.data() || {};
  const dispatchId = String(event.params.dispatchId || "").trim();

  if (isDispatchClosedState(after)) {
    if (!isDispatchClosedState(before) && dispatchId) {
      try {
        const db = admin.firestore();
        const closeNowMs = Date.now();
        const candidateValues = new Set([
          dispatchId,
          `+${dispatchId}`,
          `-${dispatchId}`,
          dispatchId.toUpperCase(),
          `-${dispatchId.toUpperCase()}`
        ]);
        if (dispatchId.includes("-")) {
          const tailNum = parseInt(dispatchId.split("-").pop(), 10);
          if (Number.isFinite(tailNum) && tailNum > 0) {
            candidateValues.add(String(tailNum));
            candidateValues.add(`-${tailNum}`);
            candidateValues.add(`+${tailNum}`);
          }
        }

        // 1. Cerrar cualquier `bitacora` huérfana de este despacho que haya quedado sin `tiempos.h68`
        //    y recolectar también `idSalida` como candidato de liberación en `personal.enServicio`
        try {
          const bitSnap = await db.collection("bitacora").where("idServicio", "==", dispatchId).get();
          if (!bitSnap.empty) {
            const bitBatch = db.batch();
            let bitUpdates = 0;
            bitSnap.forEach((bDoc) => {
              const bData = bDoc.data() || {};
              if (bDoc.id) candidateValues.add(String(bDoc.id).trim());
              const h68 = Number((bData.tiempos && bData.tiempos.h68) || bData.h68 || 0);
              const h610 = Number((bData.tiempos && bData.tiempos.h610) || bData.h610 || 0);
              if (!(h68 > 0)) {
                bitBatch.update(bDoc.ref, {
                  "tiempos.h610": h610 > 0 ? h610 : closeNowMs,
                  "tiempos.h68": closeNowMs,
                  estadoMovil: "en cuartel",
                  _metaTimestamp: closeNowMs
                });
                bitUpdates += 1;
              }
            });
            if (bitUpdates > 0) {
              await bitBatch.commit();
              console.log(`[Dispatch Closed Cleanup] Cerradas ${bitUpdates} bitácoras huérfanas de ${dispatchId}`);
            }
          }
        } catch (bitErr) {
          console.warn(`[Dispatch Closed Bitacora Warning] ${dispatchId}:`, bitErr?.message || bitErr);
        }

        // 2. Si el despacho tenía `operadorFinal` o `finalizadoAt` pero `estado` seguía en `activa`, normalizar `estado: "finalizado"`
        const rawEstAfter = String(after.estado || "").trim().toLowerCase();
        if (rawEstAfter === "activa" || rawEstAfter === "activo" || rawEstAfter === "pre-despacho" || rawEstAfter === "en curso") {
          await event.data.after.ref.update({
            estado: "finalizado",
            _allowFinalizedEdit: closeNowMs,
            _metaTimestamp: closeNowMs
          }).catch(() => {});
        }

        // 3. Liberar `enServicio = "0"` en `personal` (en bloques de hasta 10 valores para Firestore `in`)
        const allTokens = Array.from(candidateValues).filter(Boolean);
        const freedIdsSet = new Set();
        const persBatch = db.batch();
        for (let i = 0; i < allTokens.length; i += 10) {
          const chunk = allTokens.slice(i, i + 10);
          if (chunk.length === 0) continue;
          const persSnap = await db.collection("personal").where("enServicio", "in", chunk).get();
          persSnap.forEach((pDoc) => {
            if (!freedIdsSet.has(pDoc.id)) {
              freedIdsSet.add(pDoc.id);
              persBatch.update(pDoc.ref, {
                enServicio: "0",
                "_fieldTimestamps.enServicio": closeNowMs,
                _metaTimestamp: closeNowMs
              });
            }
          });
        }

        const freedIds = Array.from(freedIdsSet);
        if (freedIds.length > 0) {
          await persBatch.commit();
          try {
            const rtdb = admin.database();
            await Promise.all(
              freedIds.map((uid) => rtdb.ref(`telemetria/bomberos/${uid}`).remove().catch(() => {}))
            );
          } catch (_) {}
          console.log(
            `[Dispatch Closed Cleanup] Liberados ${freedIds.length} bomberos (ASISTIR / NO ASISTO / TRIPULACIÓN) de ${dispatchId}:`,
            freedIds.join(", ")
          );
        }

        // 4. Apagar de inmediato cualquier página web `geo.sistemasentinel.cl` abierta para este pre-despacho/despacho
        try {
          const rtdb = admin.database();
          await Promise.all([
            rtdb
              .ref(`telemetria/alertantes/${dispatchId}`)
              .set({
                idServicio: dispatchId,
                estado: "desconectado",
                desconectado: true,
                finalizado: true,
                closedAt: closeNowMs,
                updatedAt: closeNowMs
              })
              .catch(() => {}),
            db
              .collection("geolocalizaciones_alertantes")
              .doc(dispatchId)
              .update({
                estado: "desconectado",
                desconectado: true,
                finalizadoAt: closeNowMs,
                _metaTimestamp: closeNowMs
              })
              .catch(() => {})
          ]);
        } catch (_) {}
      } catch (cleanupErr) {
        console.warn(`[Dispatch Closed Cleanup Warning] ${dispatchId}:`, cleanupErr?.message || cleanupErr);
      }
    }
    return;
  }

  const estadoAfter = String(after.estado || "").toUpperCase().trim();
  const clave = after.clave || "Emergencia";
  const direccion = after.direccion || after.lugar || (estadoAfter === "PRE-DESPACHO" ? "Pre-despacho en preparación..." : "Sin dirección");
  const unidadesStr = extractUnitsString(after);
  const fechaDespacho = String(after.fechaDespacho || after.fecha || "");
  const horaDespacho = String(after.horaDespacho || after.hora || "");
  const nowEpochMs = Date.now();
  const baseEpochMs = parseDispatchEpochMs(after) || nowEpochMs;

  // B. Detectar escalamiento (10-30 / ALARMA FORESTAL)
  const oldClave = String(before.clave || "").trim();
  const newClave = String(after.clave || "").trim();
  const metaTsAfter = Number(after._metaTimestamp || nowEpochMs);
  if (oldClave && oldClave !== newClave && (nowEpochMs - metaTsAfter) <= MAX_DISPATCH_PUSH_AGE_MS) {
    const newClaveUp = newClave.toUpperCase();
    const isEscalation =
      !newClaveUp.startsWith("10-12") &&
      (newClaveUp.includes("10-30") ||
        newClaveUp.includes("FORESTAL") ||
        newClaveUp.includes("9-0"));
    if (isEscalation) {
      const escData = {
        type: "DISPATCH_UPDATE",
        payloadId: String(dispatchId),
        clave: newClave,
        title: `CAMBIO DE CLAVE A ${newClave}`,
        body: `${direccion} (${unidadesStr}) - ¡SE REQUIERE PERSONAL!`,
        fechaDespacho,
        horaDespacho,
        createdAt: String(nowEpochMs)
      };
      const escTone = await resolveInstitutionApnsAndAndroidTone(newClave);
      if (escTone.customToneUrl) {
        escData.customToneUrl = escTone.customToneUrl;
      }
      await Promise.all([
        sendDirectFcmToAndroidUsers({
          data: escData,
          priority: "high",
          ttl: 300000,
          tag: `esc_${dispatchId}`
        }),
        sendDirectApnsToIosUsers({
          title: `🔥 CAMBIO DE CLAVE A ${newClave}`,
          body: `${direccion} (${unidadesStr}) - ¡SE REQUIERE PERSONAL!`,
          sound: escTone.iosSound,
          category: "EMERGENCY_DISPATCH",
          collapseId: `esc_${dispatchId}_${newClave}`,
          respectStatus09ForSound: false,
          ttlSeconds: 300,
          data: escData
        })
      ]);
    }
  }

  // C. Detectar solicitudes 12-10 (Conductor) y 6-6 (Personal) en unidades o unidadesEnServicio (solo si el timestamp es reciente <= 90s)
  const uBefore = before.unidadesEnServicio || (typeof before.unidades === "object" && !Array.isArray(before.unidades) ? before.unidades : {});
  const uAfter = after.unidadesEnServicio || (typeof after.unidades === "object" && !Array.isArray(after.unidades) ? after.unidades : {});

  for (const unitName of Object.keys(uAfter)) {
    const unitB = uBefore[unitName] || {};
    const unitA = uAfter[unitName] || {};

    const cTsBefore = Number(unitB.solicitudConductorTimestamp || 0);
    const cTsAfter = Number(unitA.solicitudConductorTimestamp || 0);
    if (cTsAfter > cTsBefore && cTsAfter > 0 && (nowEpochMs - cTsAfter) <= MAX_UNIT_REQ_PUSH_AGE_MS) {
      const req1210Data = {
        type: "DISPATCH_UPDATE",
        payloadId: String(dispatchId),
        clave: String(clave),
        title: `SOLICITUD 12-10 (${unitName})`,
        body: `Se solicita conductor para unidad ${unitName} en ${direccion}`,
        fechaDespacho,
        horaDespacho,
        createdAt: String(cTsAfter)
      };
      await Promise.all([
        sendDirectFcmToAndroidUsers({
          data: req1210Data,
          priority: "high",
          ttl: 180000,
          onlyConductors: true,
          tag: `req1210_${dispatchId}_${unitName}`
        }),
        sendDirectApnsToIosUsers({
          title: `🚨 SOLICITUD 12-10 (${unitName})`,
          body: `Se solicita conductor para unidad ${unitName} en ${direccion}`,
          sound: "importante.mp3",
          category: "EMERGENCY_DISPATCH",
          collapseId: `req1210_${dispatchId}_${unitName}`,
          onlyConductors: true,
          ttlSeconds: 180,
          data: req1210Data
        })
      ]);
    }

    const pTsBefore = Number(unitB.solicitudPersonalTimestamp || 0);
    const pTsAfter = Number(unitA.solicitudPersonalTimestamp || 0);
    if (pTsAfter > pTsBefore && pTsAfter > 0 && (nowEpochMs - pTsAfter) <= MAX_UNIT_REQ_PUSH_AGE_MS) {
      const req66Data = {
        type: "DISPATCH_UPDATE",
        payloadId: String(dispatchId),
        clave: String(clave),
        title: `SOLICITUD 6-6 (${unitName})`,
        body: `Se solicita personal para unidad ${unitName} en ${direccion}`,
        fechaDespacho,
        horaDespacho,
        createdAt: String(pTsAfter)
      };
      await Promise.all([
        sendDirectFcmToAndroidUsers({
          data: req66Data,
          priority: "high",
          ttl: 180000,
          tag: `req66_${dispatchId}_${unitName}`
        }),
        sendDirectApnsToIosUsers({
          title: `🚨 SOLICITUD 6-6 (${unitName})`,
          body: `Se solicita personal para unidad ${unitName} en ${direccion}`,
          sound: "importante.mp3",
          category: "EMERGENCY_DISPATCH",
          collapseId: `req66_${dispatchId}_${unitName}`,
          ttlSeconds: 180,
          data: req66Data
        })
      ]);
    }
  }

  // D. Detectar orden de EVACUACIÓN (`evacuar.evacuacion === true`) — SOLO para bomberos en este incidente
  const evacBefore = (before.evacuar && typeof before.evacuar === "object")
    ? before.evacuar
    : ((before.evacuationAlert && typeof before.evacuationAlert === "object")
      ? {evacuacion: Boolean(before.evacuationAlert.active), triggeredAt: before.evacuationAlert.triggeredAt}
      : {});
  const evacAfter = (after.evacuar && typeof after.evacuar === "object")
    ? after.evacuar
    : ((after.evacuationAlert && typeof after.evacuationAlert === "object")
      ? {
          evacuacion: Boolean(after.evacuationAlert.active),
          lat: after.evacuationAlert.lat ?? null,
          lng: after.evacuationAlert.lng ?? null,
          instrucciones: after.evacuationAlert.motivo || "",
          triggeredAt: after.evacuationAlert.triggeredAt || null
        }
      : {});

  const isNewEvacOrder =
    evacAfter.evacuacion === true &&
    (evacBefore.evacuacion !== true || Number(evacAfter.triggeredAt || 0) !== Number(evacBefore.triggeredAt || 0));

  if (isNewEvacOrder) {
    try {
      const db = admin.firestore();
      const targetUserIdsSet = new Set();
      const targetRadialsSet = new Set();

      // 1. Asistentes directos en el despacho
      if (Array.isArray(after.asistentes)) {
        for (const item of after.asistentes) {
          if (!item) continue;
          if (typeof item === "string" || typeof item === "number") {
            targetUserIdsSet.add(String(item).trim());
          } else if (typeof item === "object") {
            const uid = String(item.idRegistro || item.id || item.bomberoId || "").trim();
            const rad = String(item.idRadial || "").trim().toUpperCase();
            if (uid) targetUserIdsSet.add(uid);
            if (rad) targetRadialsSet.add(rad);
          }
        }
      }

      // 2. Tripulación en bitácoras activas (sin h68) de este despacho
      const bitSnap = await db.collection("bitacora").where("idServicio", "==", String(dispatchId)).get().catch(() => null);
      if (bitSnap && !bitSnap.empty) {
        bitSnap.forEach((bDoc) => {
          const b = bDoc.data() || {};
          if (b?.tiempos?.h68 || b?.h68 || b?.hora68) return;
          const extractRad = (v) => {
            if (!v) return "";
            if (typeof v === "object") return String(v.idRadial || v.id || "").trim().toUpperCase();
            return String(v).split(/[•-]/)[0].trim().toUpperCase();
          };
          const cRad = extractRad(b.conductor);
          const oRad = extractRad(b.obac);
          if (cRad) targetRadialsSet.add(cRad);
          if (oRad) targetRadialsSet.add(oRad);
          if (Array.isArray(b.tripulacion)) {
            for (const m of b.tripulacion) {
              const mRad = extractRad(m);
              const mReg = typeof m === "object" ? String(m?.idRegistro || "").trim() : "";
              if (mRad) targetRadialsSet.add(mRad);
              if (mReg) targetUserIdsSet.add(mReg);
            }
          }
        });
      }

      // 3. Personal con `enServicio == dispatchId` o radial en tripulación activa
      const persSnap = await db.collection("personal").get();
      persSnap.forEach((pDoc) => {
        const p = pDoc.data() || {};
        const uid = String(p.idRegistro || pDoc.id || "").trim();
        const rad = String(p.idRadial || "").trim().toUpperCase();
        const enSvc = String(p.enServicio || "").trim();
        if (!uid) return;
        if (enSvc === `-${dispatchId}`) return;
        if (enSvc === String(dispatchId) || (rad && targetRadialsSet.has(rad))) {
          targetUserIdsSet.add(uid);
        }
      });

      const incidentUserIds = Array.from(targetUserIdsSet).filter(Boolean);
      if (incidentUserIds.length > 0) {
        const instr = String(
          evacAfter.instrucciones || "ABANDONAR ZONA DE RIESGO DE INMEDIATO Y DIRIGIRSE AL PUNTO DE EVACUACIÓN"
        ).trim();
        const evacPayloadData = {
          type: "EVACUATION_ALERT",
          payloadId: String(dispatchId),
          dispatchId: String(dispatchId),
          idServicio: String(dispatchId),
          evacuacion: "true",
          lat: evacAfter.lat != null ? String(evacAfter.lat) : "",
          lng: evacAfter.lng != null ? String(evacAfter.lng) : "",
          instrucciones: instr,
          triggeredAt: String(evacAfter.triggeredAt || Date.now()),
          title: `🚨 EVACUACIÓN INMEDIATA (${clave})`,
          body: instr
        };

        const evacTone = await resolveInstitutionGlobalSlotSound("TONO_EVACUACION", "importante.mp3");
        if (evacTone.customToneUrl) {
          evacPayloadData.customToneUrl = evacTone.customToneUrl;
        }

        await Promise.all([
          sendDirectFcmToAndroidUsers({
            data: evacPayloadData,
            priority: "high",
            ttl: 300000,
            targetUserIds: incidentUserIds,
            tag: `evac_${dispatchId}`
          }),
          sendDirectApnsToIosUsers({
            title: `🚨 EVACUACIÓN INMEDIATA (${clave})`,
            body: instr,
            sound: evacTone.iosSound,
            category: "EMERGENCY_DISPATCH",
            interruptionLevel: "time-sensitive",
            relevanceScore: 1.0,
            priority: "10",
            collapseId: `evac_${dispatchId}_${evacAfter.triggeredAt || Date.now()}`,
            targetUserIds: incidentUserIds,
            respectStatus09ForSound: false,
            data: evacPayloadData
          })
        ]);
      }
    } catch (evacErr) {
      console.warn("Error enviando push selectivo de evacuacion:", evacErr.message);
    }
  }
});

// 3. NUEVA ALERTA U ORDEN DEL DÍA (onDocumentWritten para soportar IDs reutilizados como alertas/1)
const onNewAlert = onDocumentWritten("alertas/{alertId}", async (event) => {
  const afterSnap = event.data && event.data.after;
  const beforeSnap = event.data && event.data.before;
  if (!afterSnap || !afterSnap.exists) return;

  const after = afterSnap.data() || {};
  const alertId = String(event.params.alertId || "").trim();
  if (!alertId || alertId === "init" || after.placeholder === true) return;
  if (alertId.startsWith("SCI_CHAT_")) return;

  const isOrden = String(after.tipo || "").toLowerCase() === "orden" || Boolean(after.numeroOrden);
  const duracionRaw = String(after.duracion ?? "").replace(/^['"]+|['"]+$/g, "").trim();
  const estadoRaw = String(after.estado || "").trim().toUpperCase();
  if (
    duracionRaw.toUpperCase() === "C" ||
    (after.duracion !== undefined && duracionRaw === "" && !isOrden) ||
    estadoRaw === "CANCELADA" ||
    estadoRaw === "ELIMINADA" ||
    after.eliminada === true ||
    String(after.oculta || "") === "1"
  ) {
    return;
  }

  if (beforeSnap && beforeSnap.exists) {
    const before = beforeSnap.data() || {};
    const wasPlaceholder = before.placeholder === true;
    const timeChanged =
      String(after.fechaAlerta || "") !== String(before.fechaAlerta || "") ||
      String(after.horaAlerta || "") !== String(before.horaAlerta || "") ||
      Number(after.timestamp || after.createdAt || 0) !== Number(before.timestamp || before.createdAt || 0);
    const hasNoConforme = String(after.conforme || "").replace(/^['"]+|['"]+$/g, "").trim() === "";
    const hasNoLeido = !Array.isArray(after.leidoPor) || after.leidoPor.length === 0;
    const hasActiveDuracion = duracionRaw !== "";
    const isFreshOverwrite = wasPlaceholder || (timeChanged && hasNoConforme && hasNoLeido && hasActiveDuracion);
    if (!isFreshOverwrite) return;
  }

  const titulo = isOrden
    ? `ORDEN DEL DÍA N° ${after.numeroOrden || ""}`.trim()
    : (after.titulo || after.razonAlerta || "Nueva Alerta");
  const mensaje = String(after.cuerpo || after.mensaje || after.mensajeAlerta || "Revisa el muro de alertas")
    .replace(/\|/g, " ")
    .slice(0, 140);
  const grado = isOrden ? "3" : String(after.grado || after.gradoAlerta || "1").replace(/^['"]+|['"]+$/g, "").trim();
  const senderId = String(after.creadorId || after.autorId || after.idRegistroEmisor || "").trim();

  const rawDest = after.destinatarios !== undefined ? after.destinatarios : after.aQuienAlerta;
  let parsedDestList = null;
  if (Array.isArray(rawDest)) {
    parsedDestList = rawDest.map((id) => String(id || "").replace(/^['"]+|['"]+$/g, "").trim()).filter(Boolean);
  } else if (typeof rawDest === "string") {
    const cleanStr = rawDest.replace(/^['"]+|['"]+$/g, "").trim();
    if (cleanStr && cleanStr.toUpperCase() !== "TODOS" && cleanStr.toUpperCase() !== "TC") {
      parsedDestList = cleanStr.split(",").map((id) => id.replace(/^['"]+|['"]+$/g, "").trim()).filter(Boolean);
    }
  }

  let targetIds = null;
  if (Array.isArray(parsedDestList) && parsedDestList.length > 0 && !parsedDestList.some((x) => x.toUpperCase() === "TODOS" || x.toUpperCase() === "TC")) {
    const db = admin.firestore();
    const resolvedSet = new Set();
    for (const tid of parsedDestList) {
      if (tid === "1") {
        const p1Snap = await db.collection("personal").doc("1").get().catch(() => null);
        if (p1Snap && p1Snap.exists) {
          const p1Data = p1Snap.data() || {};
          const p1Act = String(p1Data.activo ?? "SI").trim().toUpperCase();
          if (p1Data.activo !== false && p1Act !== "NO" && p1Act !== "0" && p1Act !== "INACTIVO") {
            resolvedSet.add(String(p1Data.idRegistro || "1").trim());
          }
        }
        const fullPersSnap = await db.collection("personal").get();
        fullPersSnap.forEach((docSnap) => {
          const p = docSnap.data() || {};
          if (docSnap.id === "init" || p.placeholder === true) return;
          const actStr = String(p.activo ?? "SI").trim().toUpperCase();
          if (p.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO") return;
          if (isCommanderFlag(p)) {
            const uid = String(p.idRegistro || docSnap.id || "").trim();
            if (uid) resolvedSet.add(uid);
          }
        });
      } else {
        resolvedSet.add(tid);
      }
    }
    if (senderId) resolvedSet.delete(senderId);
    targetIds = Array.from(resolvedSet);
    if (targetIds.length === 0) return;
  }

  const isG3 = String(grado) === "3";
  const isG2 = String(grado) === "2";
  const alertTitle = isOrden ? `📋 ${titulo}` : `ALERTA GRADO ${grado}: ${titulo}`;
  const alertData = {
    type: isOrden ? "ORDEN" : "ALERT",
    payloadId: String(alertId),
    gradoAlerta: String(grado),
    senderId: String(senderId),
    title: alertTitle,
    body: mensaje
  };

  const orderAlertTone = (isG3 || isG2)
    ? await resolveInstitutionGlobalSlotSound("TONO_ORDEN_IMPORTANTE", "importante.mp3")
    : {iosSound: "alertas.mp3", customToneUrl: ""};
  if (orderAlertTone.customToneUrl) {
    alertData.customToneUrl = orderAlertTone.customToneUrl;
  }

  await Promise.all([
    sendDirectFcmToAndroidUsers({
      data: alertData,
      priority: (isG3 || isG2) ? "high" : "normal",
      ttl: 300000,
      targetUserIds: targetIds,
      excludeUserIds: senderId ? [senderId] : [],
      tag: `alert_${alertId}`
    }),
    sendDirectApnsToIosUsers({
      title: isOrden ? `📋 ${titulo}` : `🔔 ALERTA GRADO ${grado}: ${titulo}`,
      body: mensaje,
      sound: orderAlertTone.iosSound,
      category: "GENERAL_ALERT",
      interruptionLevel: (isG3 || isG2) ? "time-sensitive" : "active",
      relevanceScore: isG3 ? 1.0 : 0.8,
      priority: (isG3 || isG2) ? "10" : "5",
      collapseId: `alert_${alertId}`,
      targetUserIds: targetIds,
      excludeUserIds: senderId ? [senderId] : [],
      data: alertData
    })
  ]);
});

// 4. SINCRONIZACIÓN DE ESTADO DE PERSONAL (0-9 / 0-8) DESDE LA CENTRAL (CON VIBRACIÓN Y NOTIFICACIÓN VISUAL)
exports.onPersonalUpdated = onDocumentUpdated("personal/{userId}", async (event) => {
  const before = event.data.before.data() || {};
  const after = event.data.after.data() || {};
  const userId = String(after.idRegistro || event.params.userId || "").trim();
  if (!userId) return;

  const estadoBefore = String(before.estado || (before.disponible ? "0-9" : "0-8")).trim().toUpperCase();
  const estadoAfter = String(after.estado || (after.disponible ? "0-9" : "0-8")).trim().toUpperCase();
  if (estadoBefore === estadoAfter) return;
  if (after._changedByCentral !== true) return;

  const titleText = "ESTADO ACTUALIZADO";
  const bodyText = `Tu estado ha sido cambiado a ${estadoAfter} por la Central`;
  const statusData = {
    title: titleText,
    body: bodyText,
    type: "STATUS_CHANGE",
    newStatus: String(estadoAfter),
    idRegistro: String(userId)
  };

  await Promise.all([
    sendDirectFcmToAndroidUsers({
      data: statusData,
      priority: "high",
      ttl: 300000,
      targetUserIds: [userId],
      tag: `status_${userId}`
    }),
    sendDirectApnsToIosUsers({
      title: titleText,
      body: bodyText,
      sound: "default",
      category: "GENERAL_ALERT",
      collapseId: `status_${userId}`,
      targetUserIds: [userId],
      data: statusData
    })
  ]);
});

// 4B. SUSCRIPCIÓN AUTOMÁTICA DE TOKENS FCM A TÓPICOS EN CREACIÓN Y ACTUALIZACIÓN DE PERSONAL
exports.subscribeTokenToTopics = onDocumentCreated("personal/{userId}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const data = snap.data() || {};
  const userId = String(data.idRegistro || event.params.userId || "").trim();
  const tok = String(data.deviceId || "").trim();
  const isConductor = Boolean(data.conductor);
  const platform = resolveEffectivePlatform(data);
  const hasValidApns = /^[0-9a-f]{64}$/.test(String(data.apnsToken || "").trim().toLowerCase());
  if (isValidFcmRegistrationToken(tok)) {
    await subscribeFcmTokenForUser(tok, userId, isConductor, false, platform, hasValidApns);
  }
});

exports.syncTokenTopicsOnUpdate = onDocumentUpdated("personal/{userId}", async (event) => {
  const before = event.data.before.data() || {};
  const after = event.data.after.data() || {};
  const userId = String(after.idRegistro || event.params.userId || "").trim();
  const tokAfter = String(after.deviceId || "").trim();
  const tokBefore = String(before.deviceId || "").trim();
  const condAfter = Boolean(after.conductor);
  const condBefore = Boolean(before.conductor);
  const platAfter = resolveEffectivePlatform(after);
  const platBefore = resolveEffectivePlatform(before);
  const apnsAfterValid = /^[0-9a-f]{64}$/.test(String(after.apnsToken || "").trim().toLowerCase());
  const apnsBeforeValid = /^[0-9a-f]{64}$/.test(String(before.apnsToken || "").trim().toLowerCase());
  if (
    isValidFcmRegistrationToken(tokAfter) &&
    (tokAfter !== tokBefore || condAfter !== condBefore || platAfter !== platBefore || apnsAfterValid !== apnsBeforeValid)
  ) {
    await subscribeFcmTokenForUser(tokAfter, userId, condAfter, false, platAfter, apnsAfterValid);
  }
});

// 5. SOLICITUD DE APERTURA DE PUERTA (TIMBRE CUARTEL)
const onDoorRequestCreated = onDocumentCreated("solicitudes_puerta/{requestId}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const data = snap.data() || {};
  const requestId = event.params.requestId;

  const estado = String(data.estado || "PENDIENTE").toUpperCase();
  if (estado !== "PENDIENTE") return;

  const solicitanteNombre = data.solicitanteNombre || data.nombreBombero || data.nombre || "Un bombero";
  const solicitanteId = String(data.solicitanteId || data.idRegistro || "").trim();
  const doorBody = `${solicitanteNombre} solicita abrir el portón del cuartel.`;
  const doorData = {
    type: "DOOR_REQUEST",
    payloadId: String(requestId),
    senderId: solicitanteId,
    title: "SOLICITUD DE APERTURA DE PUERTA",
    body: doorBody
  };

  const db = admin.firestore();
  const centralId = await resolveActiveCentralOperatorId(db);
  const excludeIds = solicitanteId ? [solicitanteId] : [];
  const tasks = [
    sendDirectFcmToAndroidUsers({
      data: doorData,
      priority: "high",
      ttl: 300000,
      onlyCentralOperator: true,
      excludeUserIds: excludeIds,
      tag: `door_${requestId}`
    })
  ];

  if (centralId && centralId !== solicitanteId) {
    tasks.push(
      sendDirectApnsToIosUsers({
        title: "🚪 SOLICITUD DE APERTURA DE PUERTA",
        body: doorBody,
        sound: "importante.mp3",
        category: "DOOR_REQUEST_ALERT",
        interruptionLevel: "time-sensitive",
        relevanceScore: 1.0,
        priority: "10",
        collapseId: `door_${requestId}`,
        targetUserIds: [centralId],
        respectStatus09ForSound: false,
        data: doorData
      })
    );
  }

  await Promise.all(tasks);
});

// Alias compatibles con despliegue existente en proyectos Firebase (enviarDespacho / actualizarDespacho / enviarAlerta / etc.)
exports.enviarDespacho = onDocumentWritten({document: "despachos/{dispatchId}", timeoutSeconds: 120}, async (event) => {
  const beforeSnap = event.data.before;
  const afterSnap = event.data.after;
  if (!afterSnap || !afterSnap.exists) return;

  const before = (beforeSnap && beforeSnap.exists) ? (beforeSnap.data() || {}) : null;
  const after = afterSnap.data() || {};
  const dispatchId = event.params.dispatchId;

  const estadoAfterLower = String(after.estado || "").toLowerCase().trim();
  const wasOpenBefore = before ? !isDispatchClosedState(before) : false;
  const isClosedAfter = isDispatchClosedState(after);

  if (isClosedAfter) {
    // Si el despacho o pre-despacho acaba de cerrarse o cancelarse, enviar señal background silenciosa
    // tanto a iOS como a Android (con el mismo tag/collapseKey `disp_${dispatchId}` para reemplazar cualquier
    // push retenido en cola por mala señal y que Android solo vibre con aviso de retardo sin sonar alarma).
    if (wasOpenBefore) {
      const closedClave = String(after.clave || after.key || (before && (before.clave || before.key)) || "10-0").trim();
      const closedDir = String(after.direccion || after.lugar || (before && (before.direccion || before.lugar)) || "").trim();
      const closedUnits = extractUnitsString(after) || (before ? extractUnitsString(before) : "");
      await Promise.all([
        sendDirectFcmToAndroidUsers({
          data: {
            type: "DISPATCH_CLOSED",
            payloadId: String(dispatchId),
            dispatchId: String(dispatchId),
            idServicio: String(dispatchId),
            clave: closedClave,
            key: closedClave,
            direccion: closedDir,
            lugar: closedDir,
            body: closedUnits ? `${closedDir} (${closedUnits})` : (closedDir || "Servicio finalizado"),
            estado: String(after.estado || "finalizado"),
            finalizadoAt: String(after.finalizadoAt || Date.now())
          },
          priority: "high",
          ttl: 180000,
          tag: `disp_${dispatchId}`
        }).catch(() => {}),
        sendDirectApnsToIosUsers({
          title: "",
          body: "",
          collapseId: `disp_close_${dispatchId}`,
          ttlSeconds: 180,
          silentBackgroundOnly: true,
          respectStatus09ForSound: false,
          data: {
            type: "DISPATCH_CLOSED",
            payloadId: String(dispatchId),
            dispatchId: String(dispatchId)
          }
        }).catch(() => {})
      ]);
    }
    return;
  }

  const epochMs = parseDispatchEpochMs(after) || Date.now();
  const clDt = getChileDateTimeStrings(epochMs);
  const clave = String(after.clave || after.key || "10-0").trim();
  const claveApoyo = String(after.claveApoyo || "").trim();
  const direccionCanonica = String(after.direccion || after.lugar || "").trim();
  const direccion = direccionCanonica || (estadoAfterLower === "pre-despacho" ? "PRE-DESPACHO EN CURSO" : "Sin ubicación");
  const unidades = extractUnitsString(after);
  const fechaDespacho = String(after.fechaDespacho || after.fecha || clDt.fechaDespacho).trim();
  const horaDespacho = String(after.horaDespacho || after.hora || clDt.horaDespacho).trim();
  const createdAt = String(epochMs);

  // El primer tono suena UNA SOLA VEZ al crearse el despacho (ya sea en pre-despacho o activa).
  // El paso de pre-despacho a activa NO vuelve a disparar tono; el segundo tono es estrictamente a los 60 segundos si no ha respondido.
  const alreadySent = after.pushSent === true || (before && before.pushSent === true);
  const tooOldForPush = isDispatchDataTooOld(after, MAX_DISPATCH_PUSH_AGE_MS);

  const shouldSendPush =
    (estadoAfterLower === "pre-despacho" || estadoAfterLower === "activa" || estadoAfterLower === "activo" || estadoAfterLower === "en curso") &&
    after.visibleMovil !== false &&
    !alreadySent &&
    !tooOldForPush;

  if (!shouldSendPush) {
    if (tooOldForPush && !alreadySent) {
      await afterSnap.ref.update({
        pushSent: true,
        _metaTimestamp: Date.now()
      }).catch(() => {});
    }
    return;
  }

  let titleText = "";
  let bodyText = unidades || "Unidades en despacho";
  if (estadoAfterLower === "pre-despacho") {
    titleText = (clave === "10-12" && claveApoyo) ? `PRE-DESPACHO: ${clave} (${claveApoyo})` : `PRE-DESPACHO: ${clave}`;
    if (direccionCanonica && direccionCanonica !== "Sin ubicación" && direccionCanonica !== "Cuartel General") {
      titleText += ` en ${direccionCanonica}`;
    }
    if (!unidades) bodyText = "PRE-DESPACHO EN CURSO";
  } else {
    titleText = (clave === "10-12" && claveApoyo) ? `${clave} (${claveApoyo}) en ${direccion}` : `${clave} en ${direccion}`;
  }

  const resolvedTone = await resolveInstitutionApnsAndAndroidTone(clave, claveApoyo);
  const apnsSound = resolvedTone.iosSound;

  const dispatchData = {
    type: "DISPATCH",
    payloadId: String(dispatchId),
    dispatchId: String(dispatchId),
    idServicio: String(dispatchId),
    clave: String(clave),
    key: String(clave),
    claveApoyo: String(claveApoyo),
    lugar: String(direccion),
    direccion: String(direccion),
    carrosTexto: String(unidades),
    unidades: String(unidades),
    estado: String(after.estado || "activa"),
    title: String(titleText),
    body: String(bodyText),
    fechaDespacho,
    horaDespacho,
    createdAt: String(createdAt),
    ...(resolvedTone.customToneUrl ? {customToneUrl: resolvedTone.customToneUrl} : {})
  };

  await Promise.all([
    sendDirectFcmToAndroidUsers({
      data: dispatchData,
      priority: "high",
      ttl: 300000,
      tag: `disp_${dispatchId}`
    }),
    sendDirectApnsToIosUsers({
      title: `🚨 ${titleText}`,
      body: String(bodyText),
      sound: apnsSound,
      category: "EMERGENCY_DISPATCH",
      collapseId: `disp_${dispatchId}`,
      ttlSeconds: 300,
      data: dispatchData
    }),
    afterSnap.ref.update({
      pushSent: true,
      _metaTimestamp: Date.now()
    })
  ]);

  // Segundo tono exactamente a los 60 segundos después del primer tono,
  // únicamente para los bomberos en 0-9 que NO hayan marcado Asistir ni No Asistir.
  await new Promise((resolve) => setTimeout(resolve, 60000));

  try {
    const freshSnap = await afterSnap.ref.get();
    if (!freshSnap || !freshSnap.exists) return;
    const fresh = freshSnap.data() || {};
    if (isDispatchClosedState(fresh) || isDispatchDataTooOld(fresh, MAX_DISPATCH_PUSH_AGE_MS)) {
      return;
    }

    const respondedSet = new Set();
    const collectIds = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item) continue;
        if (typeof item === "string") respondedSet.add(item.trim());
        else if (typeof item === "object") {
          const idVal = String(item.id || item.idRegistro || item.bomberoId || "").trim();
          if (idVal) respondedSet.add(idVal);
        }
      }
    };
    collectIds(fresh.asistentes);
    collectIds(fresh.noAsistentes);

    const freshClave = String(fresh.clave || clave || "10-0").trim();
    const freshClaveApoyo = String(fresh.claveApoyo || claveApoyo || "").trim();
    const freshDir = String(fresh.direccion || fresh.lugar || direccion || "Ubicación en curso").trim();
    const freshUnidades = extractUnitsString(fresh) || unidades || "Unidades en despacho";
    const freshTitle = `${freshClave} en ${freshDir}`;
    const freshTone = await resolveInstitutionApnsAndAndroidTone(freshClave, freshClaveApoyo);
    const freshSound = freshTone.iosSound;

    await sendDirectApnsToIosUsers({
      title: `🚨 ${freshTitle}`,
      body: String(freshUnidades),
      sound: freshSound,
      category: "EMERGENCY_DISPATCH",
      collapseId: `disp_rep60_${dispatchId}`,
      ttlSeconds: 180,
      unrespondedOnlyForDispatchId: String(dispatchId),
      respondedUserIds: respondedSet,
      data: Object.assign({}, dispatchData, {
        clave: freshClave,
        direccion: freshDir,
        lugar: freshDir,
        unidades: freshUnidades,
        carrosTexto: freshUnidades,
        estado: String(fresh.estado || "activa"),
        isRepeat60s: "true"
      })
    });
  } catch (repErr) {
    console.warn("Repeat 60s APNs warning:", repErr.message);
  }
});

exports.actualizarDespacho = onDispatchUpdated;
exports.enviarAlerta = onNewAlert;
exports.actualizarEstadoPersonal = onDocumentUpdated("personal/{userId}", async () => {});
exports.solicitarAperturaPuerta = onDoorRequestCreated;

// 6. RELAY PUSH DE ALERTAS Y CHAT INTER-CUERPOS SCI DESDE sisbom-central (GARANTIZA SENDER_ID NATIVO EN ANDROID)
exports.enviarPushSciRelay = onDocumentCreated(
  "sci_incidentes/{incidentId}/notificaciones_push/{pushId}",
  async (event) => {
    const snap = event.data;
    if (!snap) return null;
    const data = snap.data() || {};
    const title = String(data.title || "🚨 ALERTA SCI").trim();
    const body = String(data.body || "Nueva notificación en Sistema de Comando de Incidentes").trim();
    const type = String(data.type || "SCI_ALERT").trim();

    let extra = {};
    if (typeof data.payloadJson === "string" && data.payloadJson.trim()) {
      try {
        extra = JSON.parse(data.payloadJson) || {};
      } catch (_) {}
    }

    const db = admin.firestore();
    const targetIds = new Set();
    if (Array.isArray(data.commanderIds)) {
      data.commanderIds.forEach((id) => {
        const clean = String(id || "").trim();
        if (clean) targetIds.add(clean);
      });
    }

    if (targetIds.size === 0 || (targetIds.size === 1 && targetIds.has("1"))) {
      targetIds.clear();
      const persSnap = await db.collection("personal").get();
      persSnap.forEach((docSnap) => {
        const p = docSnap.data() || {};
        if (docSnap.id === "init" || p.placeholder === true) return;
        const actStr = String(p.activo ?? "SI").trim().toUpperCase();
        if (p.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO") return;
        if (isCommanderFlag(p) && p.modoAvion !== true && p.silencioAbsoluto !== true) {
          const uid = String(p.idRegistro || docSnap.id || "").trim();
          if (uid) {
            targetIds.add(uid);
          }
        }
      });
    }

    const stringData = {};
    for (const [k, v] of Object.entries(Object.assign({}, extra, {
      type,
      title,
      body,
      gradoAlerta: "3"
    }))) {
      stringData[k] = String(v ?? "");
    }

    const targetList = Array.from(targetIds).filter(Boolean);
    if (targetList.length === 0) return null;

    await Promise.all([
      sendDirectFcmToAndroidUsers({
        data: stringData,
        priority: "high",
        ttl: 300000,
        targetUserIds: targetList,
        tag: `sci_${event.params.pushId}`
      }),
      sendDirectApnsToIosUsers({
        title,
        body,
        sound: String(data.sound || "importante.mp3").trim(),
        category: type === "EVACUATION_ALERT" ? "EMERGENCY_DISPATCH" : "GENERAL_ALERT",
        interruptionLevel: "time-sensitive",
        relevanceScore: 1.0,
        priority: "10",
        collapseId: String(event.params.pushId || ""),
        targetUserIds: targetList,
        respectStatus09ForSound: false,
        data: stringData
      })
    ]);
    return null;
  }
);

// 7. SINCRONIZACION AUTOMATICA FIRESTORE -> FIREBASE AUTH PARA PERSONAL
// Mantiene creadas/actualizadas las cuentas ${idRegistro}@sisbom.com (${contrasena}_secure_sisbom)
// sin modificar Firestore (cero riesgo de bucles) cuando se crea o edita personal en CORE/ONE.
exports.sincronizarAuthPersonal = onDocumentWritten("personal/{userId}", async (event) => {
  const userId = String(event.params?.userId || "").trim();
  const afterSnap = event.data && event.data.after;
  const beforeSnap = event.data && event.data.before;

  if (!afterSnap || !afterSnap.exists) {
    if (userId && userId !== "init") {
      await admin.auth().deleteUser(userId).catch(() => {});
    }
    return null;
  }

  const after = afterSnap.data() || {};
  if (userId === "init" || after.placeholder === true) {
    return null;
  }

  const uid = String(after.idRegistro || userId).trim();
  if (!uid) return null;

  const rawPass = String(after.contrasena ?? "").trim();
  const actStr = String(after.activo ?? "SI").trim().toUpperCase();
  const disabled = after.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO";
  const displayName = String(after.nombreBombero || after.nombre || uid).trim();

  if (beforeSnap && beforeSnap.exists) {
    const before = beforeSnap.data() || {};
    const prevUid = String(before.idRegistro || userId).trim();
    const prevRawPass = String(before.contrasena ?? "").trim();
    const prevActStr = String(before.activo ?? "SI").trim().toUpperCase();
    const prevDisabled = before.activo === false || prevActStr === "NO" || prevActStr === "0" || prevActStr === "INACTIVO";
    const prevDisplayName = String(before.nombreBombero || before.nombre || prevUid).trim();

    if (
      prevUid === uid &&
      prevRawPass === rawPass &&
      prevDisabled === disabled &&
      prevDisplayName === displayName
    ) {
      return null;
    }
  }

  const email = `${uid}@sisbom.com`.toLowerCase();
  const securePass = rawPass
    ? (rawPass.endsWith("_secure_sisbom") ? rawPass : `${rawPass}_secure_sisbom`)
    : "";

  try {
    if (!securePass || securePass.length < 6) {
      try {
        await admin.auth().getUser(uid);
        await admin.auth().updateUser(uid, { displayName, disabled });
      } catch (err) {
        if (err && err.code !== "auth/user-not-found") {
          console.warn(`sincronizarAuthPersonal update metadata ${uid} warning:`, err.message);
        }
      }
      return null;
    }

    try {
      await admin.auth().getUser(uid);
      await admin.auth().updateUser(uid, {
        email,
        emailVerified: true,
        password: securePass,
        displayName,
        disabled
      });
    } catch (getErr) {
      if (!getErr || getErr.code !== "auth/user-not-found") {
        throw getErr;
      }

      try {
        const existingByEmail = await admin.auth().getUserByEmail(email);
        if (existingByEmail && existingByEmail.uid !== uid) {
          await admin.auth().deleteUser(existingByEmail.uid);
        }
      } catch (_) {}

      try {
        await admin.auth().createUser({
          uid,
          email,
          emailVerified: true,
          password: securePass,
          displayName,
          disabled
        });
      } catch (createErr) {
        if (createErr && (createErr.code === "auth/uid-already-exists" || createErr.code === "auth/email-already-exists")) {
          await admin.auth().updateUser(uid, {
            email,
            emailVerified: true,
            password: securePass,
            displayName,
            disabled
          }).catch(() => {});
        } else {
          throw createErr;
        }
      }
    }
  } catch (err) {
    console.warn(`sincronizarAuthPersonal(${uid}) error:`, err.message);
  }

  return null;
});

// ============================================================================
// 8. ECOSISTEMA COMUNITARIO SENTINEL SOS — PUSH OPERADOR, EVACUACIÓN Y VECINOS
// ============================================================================

function calculateHaversineMetersSos(lat1, lng1, lat2, lng2) {
  const nLat1 = Number(lat1);
  const nLng1 = Number(lng1);
  const nLat2 = Number(lat2);
  const nLng2 = Number(lng2);
  if ([nLat1, nLng1, nLat2, nLng2].some((v) => Number.isNaN(v))) return null;
  if (Math.abs(nLat1) < 0.0001 && Math.abs(nLng1) < 0.0001) return null;
  if (Math.abs(nLat2) < 0.0001 && Math.abs(nLng2) < 0.0001) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(nLat2 - nLat1);
  const dLng = toRad(nLng2 - nLng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(nLat1)) * Math.cos(toRad(nLat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatSosVulnerabilityShort(vuln) {
  if (!vuln || typeof vuln !== "object") return "";
  const flags = [];
  if (vuln.electrodependiente) flags.push("ELECTRODEPENDIENTE");
  if (vuln.movilidadReducida) flags.push("MOVILIDAD REDUCIDA");
  if (vuln.adultoMayorSolo) flags.push("ADULTO MAYOR SOLO");
  if (vuln.detalle) flags.push(String(vuln.detalle).trim().toUpperCase());
  return flags.join(", ");
}

function hasValidPushDeviceOnPersonalDoc(p) {
  if (!p || typeof p !== "object") return false;
  if (p.modoAvion === true || p.silencioAbsoluto === true) return false;
  const cleanApns = String(p.apnsToken || "").trim().toLowerCase();
  if (/^[0-9a-f]{64}$/.test(cleanApns)) return true;
  const candidates = [
    p.deviceId,
    p.fcmToken,
    p.tokenFcm,
    ...(Array.isArray(p.deviceIds) ? p.deviceIds : [])
  ];
  return candidates.some((c) => isValidFcmRegistrationToken(c));
}

async function resolveSosOperatorOrCommanderTargets(db) {
  const centralId = await resolveActiveCentralOperatorId(db);
  if (centralId) {
    const cSnap = await db.collection("personal").doc(centralId).get().catch(() => null);
    if (cSnap && cSnap.exists && hasValidPushDeviceOnPersonalDoc(cSnap.data() || {})) {
      return {
        centralId,
        targetIds: [centralId],
        allowCommanderFallback: false
      };
    }
  }

  // Respaldo automático exclusivamente al Comandante canónico (`idRadial == "1"`, jamás a otros bomberos ni admins de compañía) si Central no tiene turno móvil activo
  const fallbackSet = new Set();
  if (centralId) fallbackSet.add(centralId);
  const persSnap = await db.collection("personal").get().catch(() => null);
  if (persSnap) {
    persSnap.forEach((docSnap) => {
      const p = docSnap.data() || {};
      if (docSnap.id === "init" || p.placeholder === true) return;
      const actStr = String(p.activo ?? "SI").trim().toUpperCase();
      if (p.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO") return;
      const rad = String(p.idRadial ?? "").trim();
      const isStrictCommander = rad === "1" || (/^\d+$/.test(rad) && parseInt(rad, 10) === 1);
      if (isStrictCommander && hasValidPushDeviceOnPersonalDoc(p)) {
        const uid = String(p.idRegistro || docSnap.id || "").trim();
        if (uid) fallbackSet.add(uid);
      }
    });
  }

  return {
    centralId,
    targetIds: Array.from(fallbackSet).filter(Boolean),
    allowCommanderFallback: true
  };
}

async function sendSosAlertToOperatorAndFallback({
  db,
  title,
  body,
  payloadId,
  collapseId = "",
  extraData = {}
}) {
  const { targetIds, allowCommanderFallback } = await resolveSosOperatorOrCommanderTargets(db);
  if (!Array.isArray(targetIds) || targetIds.length === 0) {
    console.info("[SOS Operator Push] Sin operador activo ni comandante con dispositivo registrado.");
    return;
  }

  const safeCollapse = String(collapseId || `sos_op_${payloadId || Date.now()}`).slice(0, 64);
  const stringData = {};
  const merged = Object.assign({}, extraData, {
    type: "SOS_OPERATOR_ALERT",
    payloadId: String(payloadId || ""),
    allowCommanderFallback: allowCommanderFallback ? "true" : "false",
    gradoAlerta: "3",
    soundName: "alertas",
    createdAt: String(Date.now()),
    title: String(title || ""),
    body: String(body || "")
  });
  for (const [k, v] of Object.entries(merged)) {
    stringData[k] = String(v ?? "");
  }

  await Promise.all([
    sendDirectFcmToAndroidUsers({
      data: stringData,
      priority: "high",
      ttl: 300000,
      targetUserIds: targetIds,
      tag: safeCollapse
    }),
    sendDirectApnsToIosUsers({
      title: String(title),
      body: String(body),
      sound: "importante.mp3",
      category: "GENERAL_ALERT",
      interruptionLevel: "time-sensitive",
      relevanceScore: 1.0,
      priority: "10",
      collapseId: safeCollapse,
      targetUserIds: targetIds,
      respectStatus09ForSound: false,
      ttlSeconds: 300,
      data: stringData
    })
  ]);
}

async function sendPushToSosCommunityUsers({
  sosUsers = [],
  title,
  body,
  type = "SOS_COMMUNITY_ALERT",
  payloadId = "",
  sound = "alertas.mp3",
  collapseId = "",
  ttlSeconds = 600,
  extraData = {}
}) {
  if (!Array.isArray(sosUsers) || sosUsers.length === 0) return;

  const safeCollapse = String(collapseId || `sos_com_${payloadId || Date.now()}`).slice(0, 64);
  const stringData = {};
  const merged = Object.assign({}, extraData, {
    type: String(type),
    payloadId: String(payloadId || ""),
    createdAt: String(Date.now()),
    title: String(title || ""),
    body: String(body || "")
  });
  for (const [k, v] of Object.entries(merged)) {
    stringData[k] = String(v ?? "");
  }

  const androidTokensSet = new Set();
  const iosTargetsMap = new Map();
  const fcmOwnerMap = new Map();
  const apnsOwnerMap = new Map();

  for (const rawUser of sosUsers) {
    const u = rawUser && typeof rawUser.data === "function" ? (rawUser.data() || {}) : (rawUser || {});
    if (!u || u.activo === false) continue;

    const uidSos = String(u.idUsuarioSos || "").trim();
    const uComunaSlug = String(u.comunaSlug || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const uLastVer = String(u.appVersion || u.ultimoAppVersion || "").trim();

    const rawDevice = String(u.deviceId || "").trim();
    const rawFcm = String(u.tokenFcm || "").trim();
    const rawApnsField = String(u.apnsToken || "").trim().toLowerCase();
    const lowerDevice = rawDevice.toLowerCase();

    let cleanApns = /^[0-9a-f]{64}$/.test(rawApnsField) ? rawApnsField : "";
    if (!cleanApns && lowerDevice.startsWith("apns:")) {
      const candidate = lowerDevice.slice(5).trim();
      if (/^[0-9a-f]{64}$/.test(candidate)) cleanApns = candidate;
    } else if (!cleanApns && /^[0-9a-f]{64}$/.test(lowerDevice)) {
      cleanApns = lowerDevice;
    }

    const validFcm = isValidFcmRegistrationToken(rawFcm)
      ? rawFcm
      : (isValidFcmRegistrationToken(rawDevice) ? rawDevice : "");
    const extraFcmList = Array.isArray(u.tokensFcm)
      ? u.tokensFcm.map((t) => String(t || "").trim()).filter((t) => isValidFcmRegistrationToken(t))
      : [];

    if (uidSos) {
      if (cleanApns) apnsOwnerMap.set(cleanApns, { idUsuarioSos: uidSos, comunaSlug: uComunaSlug, ultimoAppVersion: uLastVer });
      if (validFcm) fcmOwnerMap.set(validFcm, { idUsuarioSos: uidSos, comunaSlug: uComunaSlug, ultimoAppVersion: uLastVer });
      extraFcmList.forEach((tok) => {
        fcmOwnerMap.set(tok, { idUsuarioSos: uidSos, comunaSlug: uComunaSlug, ultimoAppVersion: uLastVer });
      });
    }

    if (cleanApns || lowerDevice === "ios") {
      const key = cleanApns ? `apns:${cleanApns}` : (validFcm ? `fcm:${validFcm}` : "");
      if (key && !iosTargetsMap.has(key)) {
        iosTargetsMap.set(key, {
          hasApns: Boolean(cleanApns),
          cleanApns,
          hasFcm: Boolean(validFcm),
          fcmTok: validFcm
        });
      }
      extraFcmList.forEach((tok) => {
        if (tok !== validFcm) androidTokensSet.add(tok);
      });
    } else {
      if (validFcm) androidTokensSet.add(validFcm);
      extraFcmList.forEach((tok) => androidTokensSet.add(tok));
    }
  }

  const androidTokens = Array.from(androidTokensSet);
  const uninstalledOwnersMap = new Map();
  let androidOk = 0;
  let androidFail = 0;
  let iosApnsOk = 0;
  let iosFcmOk = 0;
  let iosFail = 0;

  const tasks = [];

  if (androidTokens.length > 0) {
    tasks.push((async () => {
      const ttlMs = Math.max(60000, Math.min(3600000, Number(ttlSeconds || 600) * 1000));
      for (let i = 0; i < androidTokens.length; i += 500) {
        const chunk = androidTokens.slice(i, i + 500);
        try {
          const batchRes = await admin.messaging().sendEachForMulticast({
            tokens: chunk,
            data: stringData,
            android: {
              priority: "high",
              ttl: ttlMs
            }
          });
          androidOk += Number(batchRes.successCount || 0);
          androidFail += Number(batchRes.failureCount || 0);
          if (Array.isArray(batchRes.responses)) {
            batchRes.responses.forEach((resp, idx) => {
              if (!resp || resp.success) return;
              const code = String((resp.error && resp.error.code) || "");
              if (
                code === "messaging/registration-token-not-registered" ||
                code === "messaging/invalid-registration-token"
              ) {
                const owner = fcmOwnerMap.get(chunk[idx]);
                if (owner && owner.idUsuarioSos) {
                  uninstalledOwnersMap.set(owner.idUsuarioSos, owner);
                }
              }
            });
          }
        } catch (err) {
          console.warn("[SOS Android Multicast] Error:", err.message);
          androidFail += chunk.length;
        }
      }
    })());
  }

  if (iosTargetsMap.size > 0) {
    const apnsPayload = Object.assign({}, stringData, {
      aps: buildApnsApsObject({
        title: String(title),
        body: String(body),
        sound,
        category: type === "SOS_COMMUNITY_EVACUATION" ? "EMERGENCY_DISPATCH" : "GENERAL_ALERT",
        interruptionLevel: "time-sensitive",
        relevanceScore: 1.0,
        includeSound: true
      })
    });

    tasks.push(
      Promise.all(
        Array.from(iosTargetsMap.values()).map(async (target) => {
          let apnsUnregistered = false;
          if (target.hasApns) {
            const res = await sendDirectApnsToDevice(
              target.cleanApns,
              apnsPayload,
              safeCollapse,
              "10",
              ttlSeconds,
              "alert"
            );
            if (res && res.delivered) {
              iosApnsOk += 1;
              return;
            }
            if (
              res &&
              (res.status === 410 ||
                String(res.body || "").includes("Unregistered") ||
                String(res.body || "").includes("BadDeviceToken"))
            ) {
              apnsUnregistered = true;
            }
          }
          if (target.hasFcm) {
            const ok = await sendIosFcmFallbackToDevice(target.fcmTok, {
              title: String(title),
              body: String(body),
              sound,
              category: type === "SOS_COMMUNITY_EVACUATION" ? "EMERGENCY_DISPATCH" : "GENERAL_ALERT",
              interruptionLevel: "time-sensitive",
              relevanceScore: 1.0,
              priority: "10",
              collapseId: safeCollapse,
              data: stringData,
              includeSound: true,
              ttlSeconds,
              silentBackgroundOnly: false
            });
            if (ok) {
              iosFcmOk += 1;
              return;
            }
          } else if (apnsUnregistered && target.cleanApns) {
            const owner = apnsOwnerMap.get(target.cleanApns);
            if (owner && owner.idUsuarioSos) {
              uninstalledOwnersMap.set(owner.idUsuarioSos, owner);
            }
          }
          iosFail += 1;
        })
      )
    );
  }

  await Promise.all(tasks);

  if (uninstalledOwnersMap.size > 0) {
    const nowMs = Date.now();
    const db = admin.firestore();
    await Promise.all(
      Array.from(uninstalledOwnersMap.values()).map(async (owner) => {
        const patch = {
          appInstalada: false,
          appEstadoInstalacion: "DESINSTALADA",
          appDesinstaladaAt: nowMs,
          appVerificadaAt: nowMs,
          ...(owner.ultimoAppVersion ? { ultimoAppVersion: owner.ultimoAppVersion } : {}),
          deviceId: "",
          apnsToken: "",
          tokenFcm: "",
          tokensFcm: [],
          _metaTimestamp: nowMs
        };
        await db.collection("usuarios_sos").doc(owner.idUsuarioSos).set(patch, { merge: true }).catch(() => {});
        if (owner.comunaSlug) {
          const maskParams = [
            "appInstalada",
            "appEstadoInstalacion",
            "appDesinstaladaAt",
            "appVerificadaAt",
            "deviceId",
            "apnsToken",
            "tokenFcm",
            "tokensFcm",
            "_metaTimestamp",
            ...(owner.ultimoAppVersion ? ["ultimoAppVersion"] : [])
          ]
            .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
            .join("&");
          const centralUrl = `https://firestore.googleapis.com/v1/projects/sisbom-central/databases/(default)/documents/comunidades_sos/${encodeURIComponent(owner.comunaSlug)}/usuarios_sos/${encodeURIComponent(owner.idUsuarioSos)}?${maskParams}`;
          const fields = {
            appInstalada: { booleanValue: false },
            appEstadoInstalacion: { stringValue: "DESINSTALADA" },
            appDesinstaladaAt: { integerValue: String(nowMs) },
            appVerificadaAt: { integerValue: String(nowMs) },
            deviceId: { stringValue: "" },
            apnsToken: { stringValue: "" },
            tokenFcm: { stringValue: "" },
            tokensFcm: { arrayValue: { values: [] } },
            _metaTimestamp: { integerValue: String(nowMs) },
            ...(owner.ultimoAppVersion ? { ultimoAppVersion: { stringValue: String(owner.ultimoAppVersion) } } : {})
          };
          await fetch(centralUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields })
          }).catch(() => {});
        }
      })
    );
  }

  console.info("[SOS Community Push Summary]", JSON.stringify({
    type,
    collapseId: safeCollapse,
    androidTargets: androidTokens.length,
    androidOk,
    androidFail,
    iosTargets: iosTargetsMap.size,
    iosApnsOk,
    iosFcmOk,
    iosFail
  }));
}

async function findSosUserDocForReport(db, reportData = {}) {
  const repMap = reportData && typeof reportData.reportante === "object" ? reportData.reportante : {};
  const idUsuarioSos = String(repMap.idUsuarioSos || "").trim();
  if (idUsuarioSos) {
    const directSnap = await db.collection("usuarios_sos").doc(idUsuarioSos).get().catch(() => null);
    if (directSnap && directSnap.exists) return directSnap.data() || null;
  }
  const authUid = String(repMap.authUid || "").trim();
  if (authUid) {
    const qSnap = await db.collection("usuarios_sos").where("authUid", "==", authUid).limit(1).get().catch(() => null);
    if (qSnap && !qSnap.empty) return qSnap.docs[0].data() || null;
  }
  return null;
}

// 8A. ALERTA DEL VECINO AL OPERADOR CENTRAL (Y RESPALDO COMANDANTE) AL CREAR REPORTE SOS
exports.alertarOperadorSos = onDocumentCreated("sos_reportes/{reporteId}", async (event) => {
  const snap = event.data;
  if (!snap) return null;
  const data = snap.data() || {};
  const estado = String(data.estado || "PENDIENTE").trim().toUpperCase();
  if (estado !== "PENDIENTE") return null;

  const db = admin.firestore();
  const repId = String(data.idReporte || event.params.reporteId || "").trim();
  const repMap = data.reportante && typeof data.reportante === "object" ? data.reportante : {};
  const nombreVecino = String(repMap.nombre || repMap.nombreCompleto || "VECINO").trim().toUpperCase();
  const tipoInc = String(data.tipoIncidenteNombre || "EMERGENCIA COMUNITARIA").trim().toUpperCase();
  const claveSug = String(data.claveSugeridaCad || "10-0").trim().toUpperCase();
  const sector = String(repMap.sector || "").trim().toUpperCase();
  const telefono = String(repMap.telefono || "").trim();
  const vulnTxt = formatSosVulnerabilityShort(repMap.vulnerabilidadHogar);

  const title = `🆘 ALERTA VECINO SOS (${claveSug})`;
  const parts = [`${nombreVecino}: ${tipoInc}`];
  if (sector) parts.push(`Sector ${sector}`);
  if (vulnTxt) parts.push(`⚠️ ${vulnTxt}`);
  if (telefono) parts.push(`Tel: ${telefono}`);
  const body = parts.join(" • ").slice(0, 220);

  await sendSosAlertToOperatorAndFallback({
    db,
    title,
    body,
    payloadId: repId,
    collapseId: `sos_rep_${repId}`,
    extraData: {
      subtype: "SOS_NEW_REPORT",
      idReporte: repId,
      claveSugeridaCad: claveSug,
      telefono
    }
  });
  return null;
});

// 8B. CONFIRMACIÓN PUSH AL VECINO ("BOMBEROS AL LUGAR" / CIERRE DE REPORTE)
exports.notificarVecinoSosActualizado = onDocumentUpdated("sos_reportes/{reporteId}", async (event) => {
  const before = (event.data && event.data.before && event.data.before.data()) || {};
  const after = (event.data && event.data.after && event.data.after.data()) || {};
  const repId = String(after.idReporte || event.params.reporteId || "").trim();
  if (!repId) return null;

  const estBefore = String(before.estado || "").trim().toUpperCase();
  const estAfter = String(after.estado || "").trim().toUpperCase();
  const svcBefore = String(before.idServicioVinculado || "").trim();
  const svcAfter = String(after.idServicioVinculado || "").trim();

  const wasDispatched = estBefore === "DESPACHADO" || Boolean(svcBefore);
  const isDispatched = estAfter === "DESPACHADO" || Boolean(svcAfter);

  const db = admin.firestore();

  if (!wasDispatched && isDispatched) {
    const sosUser = await findSosUserDocForReport(db, after);
    if (!sosUser) return null;

    const msgCentral = String(after.mensajeCentral || "Bomberos al lugar. Unidades en camino hacia su ubicación.").trim();
    await sendPushToSosCommunityUsers({
      sosUsers: [sosUser],
      title: "🚒 BOMBEROS AL LUGAR",
      body: msgCentral,
      type: "SOS_DISPATCHED",
      payloadId: repId,
      sound: "alertas.mp3",
      collapseId: `sos_disp_${repId}`,
      ttlSeconds: 600,
      extraData: {
        idReporte: repId,
        idServicio: svcAfter
      }
    });
    return null;
  }

  const motivoBefore = String(before.motivoCierre || "").trim().toUpperCase();
  const motivoAfter = String(after.motivoCierre || "").trim().toUpperCase();
  const atendidoBefore = String(before.atendidoPor || "").trim().toUpperCase();
  const atendidoAfter = String(after.atendidoPor || "").trim().toUpperCase();
  const closedByCentral =
    Boolean(
      motivoAfter &&
        motivoAfter !== motivoBefore &&
        !motivoAfter.includes("VECINO") &&
        !motivoAfter.includes("APP")
    ) || Boolean(atendidoAfter && atendidoAfter !== atendidoBefore);

  // Si la alerta se finaliza desde la propia app del vecino, NO debe enviarse notificación push de reporte SOS atendido
  if (estBefore !== "FINALIZADO" && estAfter === "FINALIZADO" && !svcAfter && closedByCentral) {
    const sosUser = await findSosUserDocForReport(db, after);
    if (!sosUser) return null;
    const msgCierre = String(after.mensajeCentral || "Su reporte SOS fue revisado y finalizado por la Central de Bomberos.").trim();
    await sendPushToSosCommunityUsers({
      sosUsers: [sosUser],
      title: "ℹ️ REPORTE SOS ATENDIDO",
      body: msgCierre,
      type: "SOS_STATUS_UPDATE",
      payloadId: repId,
      sound: "alertas.mp3",
      collapseId: `sos_fin_${repId}`,
      ttlSeconds: 300,
      extraData: {
        idReporte: repId
      }
    });
  }

  return null;
});

// 8C. ALERTA COMUNITARIA DE EVACUACIÓN Y AVISOS PREVENTIVOS A VECINOS (`alertas_comunidad/{alertaId}`)
exports.enviarAlertaComunidadSos = onDocumentWritten(
  { document: "alertas_comunidad/{alertaId}", timeoutSeconds: 120 },
  async (event) => {
    const afterSnap = event.data && event.data.after;
    const beforeSnap = event.data && event.data.before;
    if (!afterSnap || !afterSnap.exists) return null;

    const after = afterSnap.data() || {};
    const alertaId = String(after.idAlerta || event.params.alertaId || "").trim();
    if (!alertaId || alertaId === "init" || after.placeholder === true) return null;

    // Solo notificar cuando la alerta está activa y no finalizada ni expirada
    if (after.activa === false) return null;
    if (after.finalizadaAt && Number(after.finalizadaAt) > 0) return null;
    const nowMs = Date.now();
    if (after.expiraAt && Number(after.expiraAt) > 0 && nowMs > Number(after.expiraAt)) return null;

    if (beforeSnap && beforeSnap.exists) {
      const before = beforeSnap.data() || {};
      const wasActiveBefore = before.activa !== false && !(before.finalizadaAt && Number(before.finalizadaAt) > 0);
      const createdChanged = Number(after.createdAt || 0) !== Number(before.createdAt || 0);
      if (wasActiveBefore && !createdChanged) {
        return null;
      }
    }

    const db = admin.firestore();
    const usersSnap = await db.collection("usuarios_sos").get();
    if (usersSnap.empty) return null;

    const rawSectores = Array.isArray(after.sectoresDestino) ? after.sectoresDestino : ["TODOS"];
    const sectoresUpper = rawSectores.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean);
    const targetsAll =
      sectoresUpper.length === 0 ||
      sectoresUpper.includes("TODOS") ||
      sectoresUpper.includes("ALL");

    const geoObj = after.geoObjetivo && typeof after.geoObjetivo === "object" ? after.geoObjetivo : null;
    const targetRadius = Number((geoObj && geoObj.radioMetros) || 1500) || 1500;

    const matchedUsers = [];
    usersSnap.forEach((docSnap) => {
      const u = docSnap.data() || {};
      if (docSnap.id === "init" || u.placeholder === true || u.activo === false) return;

      if (targetsAll) {
        matchedUsers.push(u);
        return;
      }

      const uSector = String(u.sector || "").trim().toUpperCase();
      if (uSector && sectoresUpper.includes(uSector)) {
        matchedUsers.push(u);
        return;
      }

      if (geoObj && u.geoDomicilio && u.geoDomicilio.lat != null && u.geoDomicilio.lng != null) {
        const dist = calculateHaversineMetersSos(
          geoObj.lat,
          geoObj.lng,
          u.geoDomicilio.lat,
          u.geoDomicilio.lng
        );
        if (dist !== null && dist <= targetRadius) {
          matchedUsers.push(u);
        }
      }
    });

    if (matchedUsers.length === 0) return null;

    const tipo = String(after.tipo || "EVACUACION").trim().toUpperCase();
    const severidad = String(after.severidad || "").trim().toUpperCase();
    const isEvac = tipo === "EVACUACION" || severidad === "CRITICA";

    const rawTitulo = String(after.titulo || (isEvac ? "ORDEN DE EVACUACIÓN" : "AVISO PREVENTIVO")).trim();
    const mensaje = String(after.mensaje || "").trim();
    const instrucciones = String(after.instrucciones || "").trim();
    const puntoSeguroNombre =
      after.puntoSeguro && after.puntoSeguro.nombre ? String(after.puntoSeguro.nombre).trim() : "";

    const pushTitle = isEvac ? `🚨 EVACUACIÓN: ${rawTitulo}` : `⚠️ AVISO BOMBEROS: ${rawTitulo}`;
    const bodyParts = [mensaje, instrucciones];
    if (puntoSeguroNombre) bodyParts.push(`Punto Seguro: ${puntoSeguroNombre}`);
    const pushBody = bodyParts.filter(Boolean).join(" — ").slice(0, 230) || "Revise instrucciones urgentes en SENTINEL SOS.";

    await sendPushToSosCommunityUsers({
      sosUsers: matchedUsers,
      title: pushTitle,
      body: pushBody,
      type: isEvac ? "SOS_COMMUNITY_EVACUATION" : "SOS_COMMUNITY_ALERT",
      payloadId: alertaId,
      sound: isEvac ? "importante.mp3" : "alertas.mp3",
      collapseId: `sos_alr_${alertaId}`,
      ttlSeconds: isEvac ? 1800 : 900,
      extraData: {
        idAlerta: alertaId,
        tipoAlerta: tipo,
        severidad: severidad || (isEvac ? "CRITICA" : "ALTA"),
        idServicio: String(after.idServicio || ""),
        titulo: rawTitulo,
        mensaje,
        instrucciones,
        puntoSeguroNombre,
        sectoresDestino: JSON.stringify(sectoresUpper.length > 0 ? sectoresUpper : ["TODOS"]),
        alertCreatedAt: String(after.createdAt || Date.now())
      }
    });

    return null;
  }
);

// 8D. AUXILIO URGENTE EN EVACUACIÓN: VECINO PRESIONA "NECESITO AYUDA PARA EVACUAR"
exports.alertarOperadorAyudaEvacuacionSos = onDocumentWritten(
  "alertas_comunidad/{alertaId}/respuestas/{idUsuarioSos}",
  async (event) => {
    const afterSnap = event.data && event.data.after;
    const beforeSnap = event.data && event.data.before;
    if (!afterSnap || !afterSnap.exists) return null;

    const after = afterSnap.data() || {};
    const before = beforeSnap && beforeSnap.exists ? (beforeSnap.data() || {}) : null;

    const estAfter = String(after.estado || "").trim().toUpperCase();
    const estBefore = before ? String(before.estado || "").trim().toUpperCase() : "";
    if (estAfter !== "NECESITA_AYUDA" || estBefore === "NECESITA_AYUDA") {
      return null;
    }

    const db = admin.firestore();
    const alertaId = String(after.idAlerta || event.params.alertaId || "").trim();
    const idUsuarioSos = String(after.idUsuarioSos || event.params.idUsuarioSos || "").trim();
    const nombre = String(after.nombreCompleto || after.nombre || "VECINO").trim().toUpperCase();
    const sector = String(after.sector || "").trim().toUpperCase();
    const telefono = String(after.telefono || "").trim();
    const vulnTxt = formatSosVulnerabilityShort(after.vulnerabilidadHogar);

    const title = "🆘 AUXILIO URGENTE PARA EVACUAR";
    const parts = [`${nombre} solicita rescate/apoyo para evacuar`];
    if (sector) parts.push(`Sector ${sector}`);
    if (vulnTxt) parts.push(`⚠️ ${vulnTxt}`);
    if (telefono) parts.push(`Tel: ${telefono}`);
    const body = parts.join(" • ").slice(0, 220);

    await sendSosAlertToOperatorAndFallback({
      db,
      title,
      body,
      payloadId: `${alertaId}_${idUsuarioSos}`,
      collapseId: `sos_evachelp_${alertaId}_${idUsuarioSos}`,
      extraData: {
        subtype: "SOS_EVACUATION_HELP",
        idAlerta: alertaId,
        idUsuarioSos,
        telefono
      }
    });

    return null;
  }
);

// 8E. SINCRONIZACIÓN DE ESTADO ACTIVO / ELIMINACIÓN EN FIREBASE AUTH PARA `usuarios_sos`
exports.sincronizarEstadoAuthUsuarioSos = onDocumentWritten("usuarios_sos/{idUsuarioSos}", async (event) => {
  const idUsuarioSos = String(event.params.idUsuarioSos || "").trim().replace(/\D/g, "");
  if (!idUsuarioSos) return null;

  const afterSnap = event.data && event.data.after;
  const beforeSnap = event.data && event.data.before;
  const email = `sos.${idUsuarioSos}@sisbom.com`.toLowerCase();

  try {
    if (!afterSnap || !afterSnap.exists) {
      const before = beforeSnap && beforeSnap.exists ? (beforeSnap.data() || {}) : {};
      const prevUid = String(before.authUid || "").trim();
      if (prevUid) {
        await admin.auth().deleteUser(prevUid).catch(() => {});
      } else {
        const uRec = await admin.auth().getUserByEmail(email).catch(() => null);
        if (uRec && uRec.uid) {
          await admin.auth().deleteUser(uRec.uid).catch(() => {});
        }
      }
      return null;
    }

    const after = afterSnap.data() || {};
    const before = beforeSnap && beforeSnap.exists ? (beforeSnap.data() || {}) : null;
    const isDisabled = after.activo === false;
    const displayName = String(after.nombreCompleto || after.nombres || idUsuarioSos).trim();

    if (before) {
      const wasDisabled = before.activo === false;
      const prevName = String(before.nombreCompleto || before.nombres || idUsuarioSos).trim();
      if (wasDisabled === isDisabled && prevName === displayName) {
        return null;
      }
    }

    const targetUid = String(after.authUid || "").trim();
    if (targetUid) {
      await admin.auth().updateUser(targetUid, { disabled: isDisabled, displayName }).catch(async () => {
        const byEmail = await admin.auth().getUserByEmail(email).catch(() => null);
        if (byEmail && byEmail.uid) {
          await admin.auth().updateUser(byEmail.uid, { disabled: isDisabled, displayName }).catch(() => {});
        }
      });
    } else {
      const byEmail = await admin.auth().getUserByEmail(email).catch(() => null);
      if (byEmail && byEmail.uid) {
        await admin.auth().updateUser(byEmail.uid, { disabled: isDisabled, displayName }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn(`sincronizarEstadoAuthUsuarioSos(${idUsuarioSos}) warning:`, err.message);
  }
  return null;
});

// 8F. VERIFICACIÓN SILENCIOSA `dryRun: true` (`validate_only`) DE TOKENS FCM SOS (0 NOTIFICACIONES / $0 COSTO)
exports.verificarTokensFcmSos = onRequest({ cors: true }, async (req, res) => {
  if (req.method === "OPTIONS") {
    return res.status(204).send("");
  }
  try {
    const body = typeof req.body === "object" && req.body !== null ? req.body : {};
    const rawTokens = Array.isArray(body.tokens) ? body.tokens : [];
    const tokens = Array.from(
      new Set(
        rawTokens
          .map((t) => String(t || "").trim())
          .filter((t) => t.length > 20)
      )
    ).slice(0, 300);

    const results = {};
    const chunkSize = 25;
    for (let i = 0; i < tokens.length; i += chunkSize) {
      const slice = tokens.slice(i, i + chunkSize);
      await Promise.all(
        slice.map(async (tok) => {
          try {
            await admin.messaging().send(
              {
                token: tok,
                data: { type: "SOS_DRY_RUN_INSTALL_CHECK" }
              },
              true
            );
            results[tok] = "VALID";
          } catch (err) {
            const code = String((err && err.code) || "");
            const msg = String((err && err.message) || "");
            if (
              code === "messaging/registration-token-not-registered" ||
              code === "messaging/invalid-registration-token" ||
              msg.includes("Requested entity was not found") ||
              msg.includes("NotRegistered") ||
              msg.includes("UNREGISTERED")
            ) {
              results[tok] = "UNREGISTERED";
            } else if (
              code === "messaging/mismatched-credential" ||
              msg.includes("SenderId mismatch")
            ) {
              results[tok] = "SENDER_MISMATCH";
            } else {
              results[tok] = "TRANSIENT_ERROR";
            }
          }
        })
      );
    }

    return res.status(200).json({
      ok: true,
      projectId: process.env.GCLOUD_PROJECT || "",
      results
    });
  } catch (err) {
    console.error("[verificarTokensFcmSos] Error:", err);
    return res.status(500).json({ ok: false, error: err.message || "Error verificando tokens." });
  }
});

// ============================================================================
// 9. RESPALDO EN SERVIDOR DE CAMBIO DE HORARIO AUTOMÁTICO 0-8 / 0-9
//    Garantiza ejecución puntual en iPhone con la app cerrada y en cualquier
//    teléfono (iOS o Android) apagado o sin señal a la hora programada.
//    Consulta únicamente documentos con `horarioAutomatico.enabled == true`.
// ============================================================================
function getChileCivilClockParts(nowDate = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
  const map = {};
  for (const part of fmt.formatToParts(nowDate)) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);
  let hour = parseInt(map.hour, 10);
  if (hour === 24) hour = 0;
  const minute = parseInt(map.minute, 10);
  const second = parseInt(map.second, 10);
  const civilMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  return { year, month, day, hour, minute, second, civilMs };
}

function formatUtcCivilYyyyMmDd(civilUtcMs) {
  const d = new Date(civilUtcMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

function parseRuleHhMm(raw, fallbackHh, fallbackMm) {
  const m = String(raw || "").trim().match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) {
    return {
      hh: fallbackHh,
      mm: fallbackMm,
      norm: `${String(fallbackHh).padStart(2, "0")}:${String(fallbackMm).padStart(2, "0")}`
    };
  }
  const hh = Math.max(0, Math.min(23, parseInt(m[1], 10)));
  const mm = Math.max(0, Math.min(59, parseInt(m[2], 10)));
  return {
    hh,
    mm,
    norm: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
  };
}

exports.procesarHorariosAutomaticosPersonal = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "America/Santiago",
    maxInstances: 1
  },
  async () => {
    const db = admin.firestore();
    const snap = await db
      .collection("personal")
      .where("horarioAutomatico.enabled", "==", true)
      .get();

    if (snap.empty) {
      return;
    }

    const realNowMs = Date.now();
    const chileNow = getChileCivilClockParts(new Date(realNowMs));

    for (const docSnap of snap.docs) {
      try {
        if (docSnap.id === "init") continue;
        const p = docSnap.data() || {};
        if (p.placeholder === true) continue;

        const actStr = String(p.activo ?? "SI").trim().toUpperCase();
        if (p.activo === false || actStr === "NO" || actStr === "0" || actStr === "INACTIVO") {
          continue;
        }
        if (p.modoAvion === true || p.silencioAbsoluto === true) {
          continue;
        }

        const sched = p.horarioAutomatico;
        if (!sched || sched.enabled !== true || !Array.isArray(sched.rules) || sched.rules.length === 0) {
          continue;
        }

        const curEst = String(p.estado || (p.disponible === false ? "0-8" : "0-9"))
          .trim()
          .toUpperCase();
        // Jamás sobrescribir estados disciplinarios, médicos o licencias especiales
        if (curEst !== "0-9" && curEst !== "0-8") {
          continue;
        }

        const enSvc = String(p.enServicio || "0").trim();
        const isAttendingEmergency = Boolean(enSvc && enSvc !== "0" && !enSvc.startsWith("-"));
        const userId = String(p.idRegistro || docSnap.id || "").trim();
        if (!userId) continue;

        const effPlatform = resolveEffectivePlatform(p);
        const appliedSlots = Array.isArray(sched.appliedSlots)
          ? sched.appliedSlots.map((s) => String(s || "").trim()).filter(Boolean)
          : [];

        let matchedTransition = null;

        for (let rIdx = 0; rIdx < sched.rules.length; rIdx++) {
          const r = sched.rules[rIdx];
          if (!r || r.enabled === false || !Array.isArray(r.days) || r.days.length === 0) {
            continue;
          }
          const validDays = r.days
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
          if (validDays.length === 0) continue;

          const ruleId = String(r.id || `sch_${rIdx + 1}`).trim() || `sch_${rIdx + 1}`;
          const startParsed = parseRuleHhMm(r.startTime, 8, 0);
          const endParsed = parseRuleHhMm(r.endTime, 18, 0);
          const targetStatus =
            String(r.targetStatus || "0-8").trim().toUpperCase() === "0-9" ? "0-9" : "0-8";
          const revertOnEnd = r.revertOnEnd !== false;
          const overnight =
            endParsed.hh * 60 + endParsed.mm <= startParsed.hh * 60 + startParsed.mm;

          for (const dayOff of [-1, 0]) {
            const baseMidUtc = Date.UTC(
              chileNow.year,
              chileNow.month - 1,
              chileNow.day + dayOff,
              0,
              0,
              0,
              0
            );
            const baseDow = new Date(baseMidUtc).getUTCDay();
            if (!validDays.includes(baseDow)) continue;

            const startCivilMs = Date.UTC(
              chileNow.year,
              chileNow.month - 1,
              chileNow.day + dayOff,
              startParsed.hh,
              startParsed.mm,
              0,
              0
            );
            const endCivilMs = Date.UTC(
              chileNow.year,
              chileNow.month - 1,
              chileNow.day + dayOff + (overnight ? 1 : 0),
              endParsed.hh,
              endParsed.mm,
              0,
              0
            );

            const startSlot = `${formatUtcCivilYyyyMmDd(startCivilMs)}_${ruleId}_START_${startParsed.norm}`;
            const endSlot = `${formatUtcCivilYyyyMmDd(endCivilMs)}_${ruleId}_END_${endParsed.norm}`;

            if (
              chileNow.civilMs >= startCivilMs &&
              chileNow.civilMs < endCivilMs &&
              !appliedSlots.includes(startSlot) &&
              chileNow.civilMs - startCivilMs <= 12 * 3600 * 1000
            ) {
              // Dar 40s de margen en Android por si su AlarmManager local está ejecutando el cambio en ese instante
              if (effPlatform === "android" && chileNow.civilMs - startCivilMs < 40 * 1000) {
                continue;
              }
              matchedTransition = {
                slotKey: startSlot,
                desiredStatus: targetStatus,
                phase: "START",
                timeLabel: startParsed.norm
              };
              break;
            }

            if (
              revertOnEnd &&
              chileNow.civilMs >= endCivilMs &&
              chileNow.civilMs - endCivilMs <= 4 * 3600 * 1000 &&
              !appliedSlots.includes(endSlot)
            ) {
              if (effPlatform === "android" && chileNow.civilMs - endCivilMs < 40 * 1000) {
                continue;
              }
              matchedTransition = {
                slotKey: endSlot,
                desiredStatus: targetStatus === "0-8" ? "0-9" : "0-8",
                phase: "END",
                timeLabel: endParsed.norm
              };
              break;
            }
          }

          if (matchedTransition) break;
        }

        if (!matchedTransition) continue;

        const nextAppliedSlots = [
          ...appliedSlots.filter((s) => s !== matchedTransition.slotKey),
          matchedTransition.slotKey
        ].slice(-48);

        // Si está en una emergencia activa y el horario intenta pasarlo a 0-8, registramos el slot pero respetamos su emergencia activa
        if (matchedTransition.desiredStatus === "0-8" && isAttendingEmergency) {
          await docSnap.ref.update({
            "horarioAutomatico.appliedSlots": nextAppliedSlots,
            "horarioAutomatico.lastEvaluatedAt": realNowMs
          });
          continue;
        }

        // Si el teléfono (ej. AlarmManager de Android) o el usuario ya tenía ese estado, solo marcamos el slot sin duplicar notificación
        if (curEst === matchedTransition.desiredStatus) {
          await docSnap.ref.update({
            "horarioAutomatico.appliedSlots": nextAppliedSlots,
            "horarioAutomatico.lastEvaluatedAt": realNowMs
          });
          continue;
        }

        const nextStatus = matchedTransition.desiredStatus;
        const isDisp = nextStatus === "0-9";

        await docSnap.ref.update({
          estado: nextStatus,
          disponible: isDisp,
          _changedByCentral: false,
          _changedByAutoSchedule: true,
          _metaTimestamp: realNowMs,
          "_fieldTimestamps.estado": realNowMs,
          "_fieldTimestamps.disponible": realNowMs,
          "horarioAutomatico.appliedSlots": nextAppliedSlots,
          "horarioAutomatico.lastAutoAppliedAt": realNowMs,
          "horarioAutomatico.lastAutoSlot": matchedTransition.slotKey
        });

        await db
          .collection("historial_estados_personal")
          .add({
            idRegistro: userId,
            idRadial: String(p.idRadial || "").trim(),
            nombreBombero: String(p.nombreBombero || p.nombre || "").trim(),
            compania: Number(p.compania || 1) || 1,
            estadoAnterior: curEst,
            estadoNuevo: nextStatus,
            origen: "HORARIO_AUTOMATICO_CLOUD",
            timestamp: realNowMs,
            _metaTimestamp: realNowMs
          })
          .catch(() => {});

        const notifTitle = "HORARIO AUTOMÁTICO";
        const notifBody =
          matchedTransition.phase === "END"
            ? `Horario finalizado (${matchedTransition.timeLabel}): volviste automáticamente a ${nextStatus}.`
            : `Horario programado (${matchedTransition.timeLabel}): tu estado cambió automáticamente a ${nextStatus}.`;

        const statusData = {
          title: notifTitle,
          body: notifBody,
          type: "STATUS_CHANGE",
          newStatus: nextStatus,
          idRegistro: userId,
          autoSchedule: "true"
        };

        await Promise.all([
          sendDirectFcmToAndroidUsers({
            data: statusData,
            priority: "high",
            ttl: 4 * 3600 * 1000,
            targetUserIds: [userId],
            tag: `autosched_${userId}`
          }),
          sendDirectApnsToIosUsers({
            title: notifTitle,
            body: notifBody,
            sound: "default",
            category: "GENERAL_ALERT",
            interruptionLevel: "time-sensitive",
            collapseId: `autosched_${userId}`,
            ttlSeconds: 4 * 3600,
            targetUserIds: [userId],
            data: statusData
          })
        ]);
      } catch (personErr) {
        console.warn("[procesarHorariosAutomaticosPersonal] user warning:", docSnap.id, personErr.message);
      }
    }
  }
);




