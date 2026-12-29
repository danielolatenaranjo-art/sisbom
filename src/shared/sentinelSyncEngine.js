/**
 * ============================================================================
 * SENTINEL V3 — MOTOR SINCRÓNICO TRANSVERSAL DEL ECOSISTEMA (SHARED SYNC ENGINE)
 * ============================================================================
 * Fuente única de verdad para operaciones Firebase Firestore + RTDB que cruzan
 * 2 o más sistemas del ecosistema (CAD, ONE, SCI, NAV, LINK, CORE, CREW, MED, SAAS):
 *   1. Telemetría GPS en vivo 100% en Realtime Database (RTDB), jamás en Firestore.
 *   2. Ubicación fija puntual del alertante 132 y emergencia en Firestore + tracking RTDB.
 *   3. Reubicación transversal del incidente entre NAV, SCI, CAD y ONE.
 *   4. Alertas canónicas CAD/SCI y compuertas anti-polling / backoff exponencial (>=15s).
 *   5. Fusión monotónica de snapshots ("Mayor Timestamp Gana" — Ley #4).
 */
import {
  doc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  documentId
} from 'firebase/firestore';
import {
  ref as rtdbRef,
  set as rtdbSet,
  update as rtdbUpdate,
  remove as rtdbRemove,
  onValue as rtdbOnValue
} from 'firebase/database';
import { setDoc, updateDoc } from '../config/firestoreMeta';
import {
  getEntityMaxTimestamp,
  calculateHaversineDistanceMeters,
  buildCanonicalCadAlertDoc,
  buildCanonicalCentralSciIncidentId,
  formatCanonicalDispatchId,
  parseDispatchIdParts,
  formatCanonicalBitacoraId,
  parseBitacoraIdParts,
  buildCanonicalEvacuarMap,
  buildCanonicalOutboundCallOrderDoc,
  normalizePatientMonitorTelemetry,
  extractIdentifiedPersonnelFromSalida,
  normalizeSaasClientDoc,
  extractCleanSosComunaName,
  normalizeSosComunaSlug,
  buildInterInstitutionSupportReportDoc
} from './sentinelCore';

// ============================================================================
// 1. RUTAS CANÓNICAS Y CONFIGURACIÓN RTDB
// ============================================================================

const sanitizeRtdbKey = (val = '') =>
  String(val || '')
    .trim()
    .replace(/[.#$/[\]]/g, '_');

export const SENTINEL_RTDB_PATHS = {
  porton: 'telemetria/porton',
  vehiclesRoot: 'telemetria/vehiculos',
  vehicle: (idCarro) => `telemetria/vehiculos/${sanitizeRtdbKey(String(idCarro || '').toUpperCase())}`,
  monitorsRoot: 'telemetria/monitores',
  monitor: (idCarro) => `telemetria/monitores/${sanitizeRtdbKey(String(idCarro || '').toUpperCase())}`,
  legacyCarrosRoot: 'telemetria/carros',
  legacyCarroMonitor: (idCarro) => `telemetria/carros/MON_${sanitizeRtdbKey(String(idCarro || '').toUpperCase())}`,
  bomberosRoot: 'telemetria/bomberos',
  bombero: (idRegistro) => `telemetria/bomberos/${sanitizeRtdbKey(idRegistro)}`,
  alertantesRoot: 'telemetria/alertantes',
  alertante: (idServicio) => `telemetria/alertantes/${sanitizeRtdbKey(idServicio)}`,
  sosRoot: 'telemetria/sos',
  sosReport: (idReporte) => `telemetria/sos/${sanitizeRtdbKey(idReporte)}`,
  sciInterCorpsUnitsRoot: (idIncidenteSci) =>
    `telemetria/sci_incidentes/${sanitizeRtdbKey(idIncidenteSci)}/unidades_apoyo`,
  sciInterCorpsUnit: (idIncidenteSci, unitKey) =>
    `telemetria/sci_incidentes/${sanitizeRtdbKey(idIncidenteSci)}/unidades_apoyo/${sanitizeRtdbKey(
      String(unitKey || '').toUpperCase()
    )}`
};

/**
 * Resuelve la URL canónica de Realtime Database de un proyecto cliente.
 */
export function resolveCanonicalRtdbUrl(firebaseConfig = {}) {
  if (!firebaseConfig || typeof firebaseConfig !== 'object') return '';
  if (firebaseConfig.databaseURL && String(firebaseConfig.databaseURL).trim()) {
    return String(firebaseConfig.databaseURL).trim();
  }
  const projectId = String(firebaseConfig.projectId || '').trim();
  return projectId ? `https://${projectId}-default-rtdb.firebaseio.com` : '';
}

// ============================================================================
// 2. TELEMETRÍA GPS EN VIVO (100% RTDB, CERO FIRESTORE, CON THROTTLING)
// ============================================================================

const lastTelemetrySentByKey = new Map();
const fixedAlertanteGeoCooldownByService = new Map();

function hasValidCoordinates(coords = {}) {
  const lat = Number(coords?.lat);
  const lng = Number(coords?.lng ?? coords?.long);
  return !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
}

function shouldPublishTelemetrySample(cacheKey, coords, options = {}) {
  const now = Date.now();
  const minIntervalMs = Math.max(1000, Number(options.minIntervalMs ?? 2500));
  const minDistanceMeters = Math.max(0, Number(options.minDistanceMeters ?? 4));
  const prev = lastTelemetrySentByKey.get(cacheKey);
  const force = Boolean(options.force);
  const stateSignature = String(options.stateSignature || '');

  if (force || !prev) {
    return { allow: true, now };
  }
  if (stateSignature && stateSignature !== prev.stateSignature) {
    return { allow: true, now };
  }
  if (now - prev.ts < minIntervalMs) {
    return { allow: false, now };
  }
  if (minDistanceMeters > 0) {
    const movedMeters = calculateHaversineDistanceMeters(prev.lat, prev.lng, coords.lat, coords.lng);
    if (movedMeters !== null && movedMeters < minDistanceMeters && now - prev.ts < Math.max(minIntervalMs * 4, 15_000)) {
      return { allow: false, now };
    }
  }
  return { allow: true, now };
}

function recordTelemetrySample(cacheKey, coords, now, stateSignature = '') {
  if (lastTelemetrySentByKey.size > 400) {
    const firstKey = lastTelemetrySentByKey.keys().next().value;
    if (firstKey) lastTelemetrySentByKey.delete(firstKey);
  }
  lastTelemetrySentByKey.set(cacheKey, {
    lat: Number(coords.lat),
    lng: Number(coords.lng ?? coords.long),
    ts: now,
    stateSignature: String(stateSignature || '')
  });
}

/**
 * Publica posición GPS continua de un carro en RTDB `telemetria/vehiculos/{idCarro}`.
 */
export async function publishVehicleTelemetryRtdb(rtdb, idCarro, coords, options = {}) {
  const cleanId = String(idCarro || '').trim().toUpperCase();
  if (!rtdb || !cleanId || !hasValidCoordinates(coords)) return false;

  const lat = Number(coords.lat);
  const lng = Number(coords.lng ?? coords.long);
  const stateSignature = `${options.estado || ''}|${options.enServicio || ''}`;
  const cacheKey = `veh:${cleanId}`;
  const check = shouldPublishTelemetrySample(cacheKey, { lat, lng }, {
    minIntervalMs: options.minIntervalMs ?? 2500,
    minDistanceMeters: options.minDistanceMeters ?? 4,
    force: options.force,
    stateSignature
  });
  if (!check.allow) return false;

  const payload = {
    idCarro: cleanId,
    lat,
    lng,
    speed: Number(coords.speed ?? coords.speedKmh ?? 0) || 0,
    heading: Number(coords.heading ?? 0) || 0,
    accuracy: Number(coords.accuracy ?? 12) || 12,
    estado: String(options.estado ?? coords.estado ?? ''),
    enServicio: String(options.enServicio ?? coords.enServicio ?? ''),
    updatedAt: check.now
  };
  await rtdbSet(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.vehicle(cleanId)), payload);
  recordTelemetrySample(cacheKey, { lat, lng }, check.now, stateSignature);
  return true;
}

/**
 * Publica posición GPS continua de un bombero en servicio en RTDB `telemetria/bomberos/{idRegistro}`.
 */
export async function publishBomberoTelemetryRtdb(rtdb, idRegistro, coords, options = {}) {
  const cleanId = String(idRegistro || '').trim();
  if (!rtdb || !cleanId || !hasValidCoordinates(coords)) return false;

  const lat = Number(coords.lat);
  const lng = Number(coords.lng ?? coords.long);
  const stateSignature = `${options.idServicio || ''}|${options.estadoAsistencia || ''}`;
  const cacheKey = `bom:${cleanId}`;
  const check = shouldPublishTelemetrySample(cacheKey, { lat, lng }, {
    minIntervalMs: options.minIntervalMs ?? 3000,
    minDistanceMeters: options.minDistanceMeters ?? 4,
    force: options.force,
    stateSignature
  });
  if (!check.allow) return false;

  const payload = {
    idRegistro: cleanId,
    nombre: String(options.nombre || coords.nombre || '').trim(),
    idRadial: String(options.idRadial || coords.idRadial || '').trim(),
    idServicio: String(options.idServicio || coords.idServicio || '').trim(),
    lat,
    lng,
    speed: Number(coords.speed ?? 0) || 0,
    heading: Number(coords.heading ?? 0) || 0,
    accuracy: Number(coords.accuracy ?? 15) || 15,
    updatedAt: check.now
  };
  await rtdbSet(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.bombero(cleanId)), payload);
  recordTelemetrySample(cacheKey, { lat, lng }, check.now, stateSignature);
  return true;
}

/**
 * Publica seguimiento GPS continuo (`watchPosition`) del alertante 132 en RTDB `telemetria/alertantes/{idServicio}`.
 */
export async function publishAlertanteLiveTelemetryRtdb(rtdb, idServicio, coords, options = {}) {
  const cleanSvc = String(idServicio || '').trim();
  if (!rtdb || !cleanSvc || !hasValidCoordinates(coords)) return false;

  const lat = Number(coords.lat);
  const lng = Number(coords.lng ?? coords.long);
  const cacheKey = `alt:${cleanSvc}`;
  const check = shouldPublishTelemetrySample(cacheKey, { lat, lng }, {
    minIntervalMs: options.minIntervalMs ?? 2500,
    minDistanceMeters: options.minDistanceMeters ?? 4,
    force: options.force,
    stateSignature: String(options.telefono || '')
  });
  if (!check.allow) return false;

  const payload = {
    idServicio: cleanSvc,
    lat,
    lng,
    accuracy: Number(coords.accuracy ?? 12) || 12,
    telefono: String(options.telefono || coords.telefono || '').trim(),
    origen: String(options.origen || 'GPS_ALERTANTE_LIVE').trim(),
    updatedAt: check.now
  };
  await rtdbSet(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.alertante(cleanSvc)), payload);
  recordTelemetrySample(cacheKey, { lat, lng }, check.now, payload.telefono);
  return true;
}

/**
 * Publica ubicación GPS continua de alta precisión de un reporte comunitario SENTINEL SOS en RTDB `telemetria/sos/{idReporte}`.
 */
export async function publishSosLiveTelemetryRtdb(rtdb, idReporte, coords, options = {}) {
  const cleanRep = String(idReporte || '').trim();
  if (!rtdb || !cleanRep || !hasValidCoordinates(coords)) return false;

  const lat = Number(coords.lat);
  const lng = Number(coords.lng ?? coords.long);
  const cacheKey = `sos:${cleanRep}`;
  const stateSignature = `${options.estado || 'ACTIVO'}|${options.idUsuarioSos || ''}`;
  const check = shouldPublishTelemetrySample(cacheKey, { lat, lng }, {
    minIntervalMs: options.minIntervalMs ?? 2500,
    minDistanceMeters: options.minDistanceMeters ?? 4,
    force: options.force,
    stateSignature
  });
  if (!check.allow) return false;

  const payload = {
    idReporte: cleanRep,
    idUsuarioSos: String(options.idUsuarioSos || '').trim(),
    authUid: String(options.authUid || '').trim(),
    nombre: String(options.nombre || '').trim().toUpperCase(),
    telefono: String(options.telefono || '').trim(),
    estado: String(options.estado || 'ACTIVO').trim().toUpperCase(),
    lat,
    lng,
    accuracy: Number(coords.accuracy ?? 12) || 12,
    speed: Number(coords.speed ?? 0) || 0,
    heading: Number(coords.heading ?? 0) || 0,
    updatedAt: check.now
  };
  await rtdbSet(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.sosReport(cleanRep)), payload);
  recordTelemetrySample(cacheKey, { lat, lng }, check.now, stateSignature);
  return true;
}

/**
 * Detiene y limpia la telemetría GPS de un reporte SENTINEL SOS en RTDB.
 */
export async function stopSosLiveTelemetryRtdb(rtdb, idReporte) {
  const cleanRep = String(idReporte || '').trim();
  if (!rtdb || !cleanRep) return false;
  await rtdbRemove(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.sosReport(cleanRep))).catch(() => {});
  return true;
}

/**
 * Publica posición GPS continua de unidad en apoyo inter-cuerpos hacia RTDB central de `sisbom-central`.
 */
export async function publishInterCorpsUnitTelemetryRtdb(centralRtdb, idIncidenteSci, unitKey, coords, options = {}) {
  const cleanInc = String(idIncidenteSci || '').trim();
  const cleanUnit = String(unitKey || '').trim().toUpperCase();
  if (!centralRtdb || !cleanInc || !cleanUnit || !hasValidCoordinates(coords)) return false;

  const lat = Number(coords.lat);
  const lng = Number(coords.lng ?? coords.long);
  const cacheKey = `sci:${cleanInc}:${cleanUnit}`;
  const stateSignature = `${options.estado || ''}|${options.licenciaOrigen || ''}`;
  const check = shouldPublishTelemetrySample(cacheKey, { lat, lng }, {
    minIntervalMs: options.minIntervalMs ?? 3000,
    minDistanceMeters: options.minDistanceMeters ?? 5,
    force: options.force,
    stateSignature
  });
  if (!check.allow) return false;

  const payload = {
    unidad: cleanUnit,
    licenciaOrigen: String(options.licenciaOrigen || '').trim().toUpperCase(),
    cuerpoOrigen: String(options.cuerpoOrigen || '').trim().toUpperCase(),
    estado: String(options.estado || 'EN RUTA').trim().toUpperCase(),
    lat,
    lng,
    speed: Number(coords.speed ?? 0) || 0,
    heading: Number(coords.heading ?? 0) || 0,
    updatedAt: check.now
  };
  await rtdbSet(rtdbRef(centralRtdb, SENTINEL_RTDB_PATHS.sciInterCorpsUnit(cleanInc, cleanUnit)), payload);
  recordTelemetrySample(cacheKey, { lat, lng }, check.now, stateSignature);
  return true;
}

/**
 * Publica signos vitales en vivo de un monitor multiparámetro (ej. EDAN iM20) en RTDB `telemetria/monitores/{idCarro}`.
 */
const lastMonitorTelemetryByUnit = new Map();

export async function publishPatientMonitorTelemetryRtdb(rtdb, idCarro, vitals = {}, options = {}) {
  const cleanUnit = String(idCarro || vitals?.idCarro || '').trim().toUpperCase();
  if (!rtdb || !cleanUnit) return false;

  const norm = normalizePatientMonitorTelemetry(cleanUnit, {
    ...vitals,
    idCarro: cleanUnit,
    updatedAt: Number(vitals?.updatedAt) || Date.now()
  });
  if (!norm.hasAnyVital && !options.allowHeartbeatOnly) return false;

  const now = Date.now();
  const minIntervalMs = Math.max(800, Number(options.minIntervalMs ?? 1500));
  const sig = `${norm.fc}|${norm.fr}|${norm.paSist}|${norm.paDiast}|${norm.satO2}|${norm.temp}|${norm.conectado ? 1 : 0}`;
  const prev = lastMonitorTelemetryByUnit.get(cleanUnit);
  if (!options.force && prev && now - prev.ts < minIntervalMs && prev.sig === sig) {
    return false;
  }

  const payload = {
    idCarro: cleanUnit,
    modelo: norm.modelo,
    monitorIp: norm.monitorIp,
    navGatewayIp: norm.navGatewayIp,
    conectado: true,
    fc: norm.fc,
    fr: norm.fr,
    paSist: norm.paSist,
    paDiast: norm.paDiast,
    pam: norm.pam,
    satO2: norm.satO2,
    temp: norm.temp,
    etco2: norm.etco2,
    lastNibpAt: norm.lastNibpAt || 0,
    updatedAt: norm.updatedAt || now
  };

  try {
    await rtdbUpdate(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.monitor(cleanUnit)), payload);
  } catch {
    await rtdbUpdate(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.legacyCarroMonitor(cleanUnit)), payload);
  }
  lastMonitorTelemetryByUnit.set(cleanUnit, { ts: now, sig });
  return true;
}

/**
 * Publica o limpia en RTDB el estado de alerta crítica de paciente (`SENTINEL MED` -> `SENTINEL NAV`)
 * preservando signos vitales y solicitudes NIBP existentes en `telemetria/monitores/{idCarro}`.
 */
export async function publishPatientCriticalAlertRtdb(
  rtdb,
  idCarro,
  { active = false, reason = '' } = {}
) {
  const cleanUnit = String(idCarro || '')
    .trim()
    .toUpperCase()
    .replace(/^MON_/, '');
  if (!rtdb || !cleanUnit) return false;

  const now = Date.now();
  const payload = {
    idCarro: cleanUnit,
    alertaCriticaActiva: Boolean(active),
    alertaCriticaMotivo: active ? String(reason || 'PACIENTE EN ESTADO GRAVE').trim() : '',
    alertaCriticaAt: now
  };

  try {
    await rtdbUpdate(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.monitor(cleanUnit)), payload);
  } catch {
    await rtdbUpdate(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.legacyCarroMonitor(cleanUnit)), payload);
  }
  return true;
}

/**
 * Suscribe con throttling a las ramas RTDB de vehículos, bomberos, alertantes, SOS y/o monitores clínicos.
 */
export function subscribeTenantTelemetryRtdb(
  rtdb,
  { onVehicles, onBomberos, onAlertantes, onSosReports, onMonitors, throttleMs = 400 } = {}
) {
  if (!rtdb) return () => {};
  const unsubs = [];
  const timers = [];
  const safeThrottle = Math.max(150, Number(throttleMs) || 400);

  const attachBranch = (pathStr, callback) => {
    if (typeof callback !== 'function') return;
    let lastEmit = 0;
    let pendingData = null;
    let pendingTimer = null;

    const flush = () => {
      pendingTimer = null;
      if (pendingData !== null) {
        const dataToEmit = pendingData;
        pendingData = null;
        lastEmit = Date.now();
        callback(dataToEmit);
      }
    };

    const unsub = rtdbOnValue(
      rtdbRef(rtdb, pathStr),
      (snap) => {
        const val = snap.exists() ? snap.val() || {} : {};
        const elapsed = Date.now() - lastEmit;
        if (elapsed >= safeThrottle) {
          if (pendingTimer) {
            clearTimeout(pendingTimer);
            pendingTimer = null;
          }
          pendingData = null;
          lastEmit = Date.now();
          callback(val);
        } else {
          pendingData = val;
          if (!pendingTimer) {
            pendingTimer = setTimeout(flush, Math.max(50, safeThrottle - elapsed));
            timers.push(pendingTimer);
          }
        }
      },
      (err) => {
        console.warn(`[sentinelSyncEngine] Error listener RTDB (${pathStr}):`, err?.message || err);
      }
    );

    unsubs.push(() => {
      if (pendingTimer) clearTimeout(pendingTimer);
      try {
        unsub();
      } catch (_) {}
    });
  };

  attachBranch(SENTINEL_RTDB_PATHS.vehiclesRoot, onVehicles);
  attachBranch(SENTINEL_RTDB_PATHS.bomberosRoot, onBomberos);
  attachBranch(SENTINEL_RTDB_PATHS.alertantesRoot, onAlertantes);
  attachBranch(SENTINEL_RTDB_PATHS.sosRoot, onSosReports);

  if (typeof onMonitors === 'function') {
    let primaryMonitors = {};
    let fallbackCarrosMonitors = {};
    const emitMergedMonitors = () => {
      const merged = {};
      Object.entries(fallbackCarrosMonitors || {}).forEach(([k, v]) => {
        if (!String(k).startsWith('MON_') || !v || typeof v !== 'object') return;
        const norm = normalizePatientMonitorTelemetry(k, v);
        if (norm.idCarro) merged[norm.idCarro] = norm;
      });
      Object.entries(primaryMonitors || {}).forEach(([k, v]) => {
        if (!v || typeof v !== 'object') return;
        const norm = normalizePatientMonitorTelemetry(k, v);
        if (!norm.idCarro) return;
        const prev = merged[norm.idCarro];
        const normMaxTs = Math.max(norm.updatedAt || 0, norm.alertaCriticaAt || 0, norm.solicitudNibpAt || 0);
        const prevMaxTs = prev ? Math.max(prev.updatedAt || 0, prev.alertaCriticaAt || 0, prev.solicitudNibpAt || 0) : 0;
        if (!prev) {
          merged[norm.idCarro] = norm;
        } else if (norm.updatedAt >= prev.updatedAt) {
          const newerAlert = (prev.alertaCriticaAt || 0) > (norm.alertaCriticaAt || 0) ? prev : norm;
          merged[norm.idCarro] = {
            ...norm,
            alertaCriticaActiva: newerAlert.alertaCriticaActiva,
            alertaCriticaMotivo: newerAlert.alertaCriticaMotivo,
            alertaCriticaAt: newerAlert.alertaCriticaAt
          };
        } else if (normMaxTs > prevMaxTs && (norm.alertaCriticaAt || 0) > (prev.alertaCriticaAt || 0)) {
          merged[norm.idCarro] = {
            ...prev,
            alertaCriticaActiva: norm.alertaCriticaActiva,
            alertaCriticaMotivo: norm.alertaCriticaMotivo,
            alertaCriticaAt: norm.alertaCriticaAt
          };
        }
      });
      onMonitors(merged);
    };

    attachBranch(SENTINEL_RTDB_PATHS.monitorsRoot, (val) => {
      primaryMonitors = val || {};
      emitMergedMonitors();
    });
    attachBranch(SENTINEL_RTDB_PATHS.legacyCarrosRoot, (val) => {
      fallbackCarrosMonitors = val || {};
      emitMergedMonitors();
    });
  }

  return () => {
    timers.forEach((t) => clearTimeout(t));
    unsubs.forEach((fn) => {
      try {
        fn();
      } catch (_) {}
    });
  };
}

/**
 * Marca como desconectada/finalizada la sesión de geolocalización web (`geo.sistemasentinel.cl`)
 * de un pre-despacho o despacho cerrado, deteniendo de inmediato cualquier página que haya quedado abierta
 * e impidiendo re-escrituras posteriores por reglas de RTDB y Firestore.
 */
export async function terminateAlertanteGeoSessionCrossSystem(rtdb, db, serviceId) {
  const cleanSvc = String(serviceId || '').trim();
  const lowerSvc = cleanSvc.toLowerCase();
  if (
    !cleanSvc ||
    lowerSvc === 'draft-session' ||
    lowerSvc === 'direct_alert' ||
    lowerSvc === 'sin_id' ||
    lowerSvc.startsWith('draft-')
  ) {
    return false;
  }

  const nowMs = Date.now();
  const tasks = [];

  if (rtdb) {
    tasks.push(
      rtdbSet(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.alertante(cleanSvc)), {
        idServicio: cleanSvc,
        estado: 'desconectado',
        desconectado: true,
        finalizado: true,
        closedAt: nowMs,
        updatedAt: nowMs
      }).catch(() => {})
    );
  }

  if (db) {
    tasks.push(
      updateDoc(doc(db, 'geolocalizaciones_alertantes', cleanSvc), {
        estado: 'desconectado',
        desconectado: true,
        finalizadoAt: nowMs,
        _metaTimestamp: nowMs
      }).catch(() => {})
    );
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
  return true;
}

/**
 * Limpia nodos RTDB efímeros cuando finaliza un servicio.
 */
export async function cleanupServiceTelemetryRtdb(
  rtdb,
  { serviceId = '', remainingActiveServicesCount = 0, vehiclesMap = {}, bomberosMap = {}, db = null } = {}
) {
  if (!rtdb) return false;
  const cleanSvc = String(serviceId || '').trim();
  const tasks = [];

  if (cleanSvc) {
    tasks.push(terminateAlertanteGeoSessionCrossSystem(rtdb, db, cleanSvc).catch(() => {}));
  }

  if (remainingActiveServicesCount <= 0) {
    if (bomberosMap && typeof bomberosMap === 'object') {
      Object.keys(bomberosMap).forEach((bomKey) => {
        tasks.push(rtdbRemove(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.bombero(bomKey))).catch(() => {}));
      });
    }
    if (vehiclesMap && typeof vehiclesMap === 'object') {
      Object.entries(vehiclesMap).forEach(([vehKey, vehVal]) => {
        if (cleanSvc && String(vehVal?.enServicio || '') === cleanSvc) {
          tasks.push(rtdbRemove(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.vehicle(vehKey))).catch(() => {}));
        }
      });
    }
  } else if (cleanSvc && bomberosMap && typeof bomberosMap === 'object') {
    Object.entries(bomberosMap).forEach(([bomKey, bomVal]) => {
      if (String(bomVal?.idServicio || '') === cleanSvc) {
        tasks.push(rtdbRemove(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.bombero(bomKey))).catch(() => {}));
      }
    });
  }

  await Promise.all(tasks);
  return true;
}

// ============================================================================
// 3. OPERACIONES TRANSVERSALES MULTI-SISTEMA EN FIRESTORE
// ============================================================================

/**
 * Persiste UNA ubicación puntual fija del alertante en `geolocalizaciones_alertantes/{idServicio}`.
 * Incluye candado de cooldown de 10s para evitar uso accidental dentro de watchPosition sin filtro.
 */
export async function saveFixedAlertanteGeoFirestore(db, idServicio, geoPayload = {}) {
  const cleanSvc = String(idServicio || '').trim();
  if (!db || !cleanSvc || !hasValidCoordinates(geoPayload)) return false;

  const now = Date.now();
  const lastAt = fixedAlertanteGeoCooldownByService.get(cleanSvc) || 0;
  if (!geoPayload.force && now - lastAt < 10_000) {
    return false;
  }

  const lat = Number(geoPayload.lat);
  const lng = Number(geoPayload.lng ?? geoPayload.long);
  const docPayload = {
    idServicio: cleanSvc,
    lat,
    lng,
    accuracy: Number(geoPayload.accuracy ?? 10) || 10,
    telefono: String(geoPayload.telefono || '').trim(),
    nombre: String(geoPayload.nombre || '').trim().toUpperCase(),
    origen: String(geoPayload.origen || 'GPS_ALERTANTE').trim(),
    timestamp: now,
    _metaTimestamp: now
  };
  await setDoc(doc(db, 'geolocalizaciones_alertantes', cleanSvc), docPayload, { merge: true });
  fixedAlertanteGeoCooldownByService.set(cleanSvc, now);
  return true;
}

/**
 * Reubica el punto oficial de la emergencia sincronizando despachos, bitácora y SCI
 * (usado transversalmente por NAV, SCI, CAD y ONE).
 */
export async function relocateEmergencyLocationCrossSystem({
  tenantDb,
  centralDb = null,
  idServicio,
  idSalida = '',
  licenciaSolicitante = '',
  lat,
  lng,
  accuracy = 10,
  direccion = '',
  referencia = '',
  origen = 'REUBICACION_UNIDAD',
  syncLocalSci = false
} = {}) {
  const cleanSvc = String(idServicio || '').trim();
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!tenantDb || !cleanSvc || isNaN(nLat) || isNaN(nLng) || (nLat === 0 && nLng === 0)) {
    return false;
  }

  const now = Date.now();
  const canonicalGeo = {
    lat: nLat,
    lng: nLng,
    accuracy: Number(accuracy) || 10,
    origen: String(origen || 'REUBICACION_UNIDAD').trim()
  };

  const dispatchPatch = {
    geo: canonicalGeo,
    _metaTimestamp: now
  };
  if (direccion && String(direccion).trim()) {
    dispatchPatch.direccion = String(direccion).trim().toUpperCase();
  }
  if (referencia && String(referencia).trim()) {
    dispatchPatch.referencia = String(referencia).trim().toUpperCase();
  }

  const ops = [
    setDoc(doc(tenantDb, 'despachos', cleanSvc), dispatchPatch, { merge: true })
  ];

  const cleanSalida = String(idSalida || '').trim();
  if (cleanSalida) {
    const bitPatch = { geo: canonicalGeo, _metaTimestamp: now };
    if (dispatchPatch.direccion) bitPatch.direccion = dispatchPatch.direccion;
    ops.push(updateDoc(doc(tenantDb, 'bitacora', cleanSalida), bitPatch).catch(() => {}));
  }

  if (syncLocalSci) {
    const sciPatch = {
      geoEmergencia: { lat: nLat, lng: nLng },
      updatedAt: now,
      _metaTimestamp: now
    };
    if (dispatchPatch.direccion) sciPatch.direccionEmergencia = dispatchPatch.direccion;
    ops.push(setDoc(doc(tenantDb, 'sci_incidentes', cleanSvc), sciPatch, { merge: true }).catch(() => {}));
  }

  const cleanLic = String(licenciaSolicitante || '').trim().toUpperCase();
  if (centralDb && cleanLic) {
    const centralId = buildCanonicalCentralSciIncidentId(cleanLic, cleanSvc);
    const centralPatch = {
      geoEmergencia: { lat: nLat, lng: nLng },
      updatedAt: now,
      _metaTimestamp: now
    };
    if (dispatchPatch.direccion) centralPatch.direccionEmergencia = dispatchPatch.direccion;
    ops.push(setDoc(doc(centralDb, 'sci_incidentes', centralId), centralPatch, { merge: true }).catch(() => {}));
  }

  await Promise.all(ops);
  return true;
}

/**
 * Construye y publica una Alerta Canónica en `alertas/{idAlerta}` con esquema idéntico a SENTINEL CAD.
 */
export async function publishCanonicalCadAlert(db, rawAlertParams = {}) {
  if (!db) return null;
  const canonicalAlert = buildCanonicalCadAlertDoc(rawAlertParams);
  await setDoc(doc(db, 'alertas', String(canonicalAlert.idAlerta)), canonicalAlert, { merge: true });
  return canonicalAlert;
}

// ============================================================================
// 4. COMPUERTAS ANTI-POLLING, BACKOFF EXPONENCIAL Y FUSIÓN MONOTÓNICA
// ============================================================================

/**
 * Crea una compuerta con cooldown estricto (piso mínimo 15s) para hidrataciones puntuales REST.
 */
export function createCooldownGate(cooldownMs = 60_000) {
  const safeCooldownMs = Math.max(15_000, Number(cooldownMs) || 60_000);
  let lastRunAt = 0;
  let inFlightPromise = null;

  return {
    canRun() {
      return !inFlightPromise && Date.now() - lastRunAt >= safeCooldownMs;
    },
    getRemainingMs() {
      return Math.max(0, safeCooldownMs - (Date.now() - lastRunAt));
    },
    reset() {
      lastRunAt = 0;
    },
    async runIfAllowed(taskFn, force = false) {
      if (typeof taskFn !== 'function') return null;
      if (inFlightPromise) return inFlightPromise;
      const now = Date.now();
      if (!force && now - lastRunAt < safeCooldownMs) {
        return null;
      }
      inFlightPromise = Promise.resolve()
        .then(() => taskFn())
        .then((res) => {
          lastRunAt = Date.now();
          return res;
        })
        .finally(() => {
          inFlightPromise = null;
        });
      return inFlightPromise;
    }
  };
}

/**
 * Programador de reconexión con backoff exponencial obligatorio (piso mínimo 15s -> 30s -> 60s).
 */
export function createExponentialReconnectScheduler({ baseDelayMs = 15_000, maxDelayMs = 60_000 } = {}) {
  const safeBase = Math.max(15_000, Number(baseDelayMs) || 15_000);
  const safeMax = Math.max(safeBase, Number(maxDelayMs) || 60_000);
  let attempts = 0;
  let timerId = null;

  return {
    schedule(fn) {
      if (timerId) clearTimeout(timerId);
      const delay = Math.min(safeMax, safeBase * Math.pow(2, attempts));
      attempts = Math.min(attempts + 1, 6);
      timerId = setTimeout(() => {
        timerId = null;
        if (typeof fn === 'function') fn();
      }, delay);
      return delay;
    },
    reset() {
      attempts = 0;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
    },
    cancel() {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
    },
    getAttempts() {
      return attempts;
    }
  };
}

/**
 * Fusiona un mapa local con un QuerySnapshot de Firestore aplicando "Mayor Timestamp Gana" (Ley #4).
 */
export function mergeSnapshotDocsMonotonic(prevMap = {}, querySnapshot, normalizeDocFn = null) {
  const next = { ...(prevMap && typeof prevMap === 'object' ? prevMap : {}) };
  if (!querySnapshot) return next;

  const entries = [];
  if (typeof querySnapshot.forEach === 'function') {
    querySnapshot.forEach((docSnap) => {
      const id = docSnap?.id;
      const rawData = typeof docSnap?.data === 'function' ? docSnap.data() : docSnap;
      if (id && rawData) entries.push([id, rawData]);
    });
  } else if (Array.isArray(querySnapshot)) {
    querySnapshot.forEach((item) => {
      if (item && item.id) entries.push([item.id, item]);
    });
  }

  for (const [docId, rawData] of entries) {
    const incoming = typeof normalizeDocFn === 'function' ? normalizeDocFn(docId, rawData) : { id: docId, ...rawData };
    if (!incoming) continue;
    const existing = next[docId];
    if (!existing) {
      next[docId] = incoming;
      continue;
    }
    const existingTs = getEntityMaxTimestamp(existing);
    const incomingTs = getEntityMaxTimestamp(incoming);
    if (incomingTs >= existingTs) {
      next[docId] = incoming;
    }
  }

  return next;
}

// ============================================================================
// 6. CORRELATIVOS CANÓNICOS DE DESPACHOS (`AAAA-00000`) — CERO CONTAMINACIÓN
// ============================================================================

/**
 * Calcula y persiste localmente el siguiente ID canónico de despacho `AAAA-00000`
 * leyendo ÚNICAMENTE `despachos` (nunca `bitacora`). Cuando Firestore responde con éxito,
 * reconcilia cualquier caché local obsoleto hacia el máximo real existente en la nube.
 */
export async function generateNextCanonicalDispatchId(
  db,
  {
    localDispatches = [],
    year = new Date().getFullYear(),
    storageKeyPrefix = 'sentinel_last_dispatch_seq',
    ensureAuthFn = null
  } = {}
) {
  const targetYear = parseInt(year, 10) || new Date().getFullYear();
  let maxSeq = 0;
  let firestoreOk = false;

  const inspectRecord = (docId, data = {}, allowFallbackYear = true) => {
    const createdTs = Number(data?.createdAt || data?.timestamp || data?._metaTimestamp || 0);
    let inferredYear = createdTs > 1000000000 ? new Date(createdTs).getFullYear() : null;
    if (!inferredYear && data?.fechaDespacho) {
      const mY = String(data.fechaDespacho).match(/(20\d{2})/);
      if (mY) inferredYear = parseInt(mY[1], 10);
    }
    const fallbackYear = inferredYear ?? (allowFallbackYear ? targetYear : null);
    const parsedDoc = parseDispatchIdParts(docId, fallbackYear);
    if (parsedDoc && parsedDoc.year === targetYear && parsedDoc.seq > maxSeq) {
      maxSeq = parsedDoc.seq;
    }
    const fieldId = String(data?.idServicio || data?.idDespacho || '').trim();
    if (fieldId && fieldId !== docId) {
      const parsedField = parseDispatchIdParts(fieldId, fallbackYear);
      if (parsedField && parsedField.year === targetYear && parsedField.seq > maxSeq) {
        maxSeq = parsedField.seq;
      }
    }
  };

  let hintSeq = 0;
  if (Array.isArray(localDispatches)) {
    localDispatches.forEach((s) => {
      const sId = String(s?.id || s?.idDespacho || s?.idServicio || '').trim();
      const p = parseDispatchIdParts(sId, targetYear);
      if (p && p.year === targetYear && p.seq > hintSeq) hintSeq = p.seq;
    });
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const localHint = parseInt(localStorage.getItem(`${storageKeyPrefix}_${targetYear}`) || '0', 10);
      if (!isNaN(localHint) && localHint > hintSeq && localHint < 100000) hintSeq = localHint;
    } catch (_) {}
  }

  if (db) {
    try {
      if (typeof ensureAuthFn === 'function') {
        await ensureAuthFn().catch(() => {});
      }
      // 1) Consultar últimos 8 modificados por _metaTimestamp DESC (índice automático universal de Firestore)
      try {
        const metaQ = query(collection(db, 'despachos'), orderBy('_metaTimestamp', 'desc'), limit(8));
        const metaSnap = await getDocs(metaQ);
        firestoreOk = true;
        metaSnap.forEach((docSnap) => {
          inspectRecord(docSnap.id, docSnap.data() || {}, true);
        });
      } catch (_) {}

      // 2) Sondeo por clave primaria ASCENDING (__name__ ASC, sin requerir índice __name__ DESC)
      const effectiveFloor = Math.max(0, Math.max(hintSeq, maxSeq) - 5);
      const endId = `${targetYear}-99999`;
      if (effectiveFloor > 0) {
        const floorId = `${targetYear}-${String(effectiveFloor).padStart(5, '0')}`;
        const ascSnap = await getDocs(
          query(collection(db, 'despachos'), where(documentId(), '>=', floorId), where(documentId(), '<=', endId))
        );
        firestoreOk = true;
        if (!ascSnap.empty) {
          ascSnap.forEach((docSnap) => {
            inspectRecord(docSnap.id, docSnap.data() || {}, true);
          });
        } else {
          const fullYearSnap = await getDocs(
            query(collection(db, 'despachos'), where(documentId(), '>=', `${targetYear}-00000`), where(documentId(), '<=', endId))
          );
          fullYearSnap.forEach((docSnap) => {
            inspectRecord(docSnap.id, docSnap.data() || {}, true);
          });
        }
      } else {
        const fullYearSnap = await getDocs(
          query(collection(db, 'despachos'), where(documentId(), '>=', `${targetYear}-00000`), where(documentId(), '<=', endId))
        );
        firestoreOk = true;
        fullYearSnap.forEach((docSnap) => {
          inspectRecord(docSnap.id, docSnap.data() || {}, true);
        });
      }
    } catch (e) {
      firestoreOk = false;
      console.warn('[sentinelSyncEngine] Error consultando correlativo de despachos en Firestore:', e?.message || e);
    }
  }

  // Solo considerar caché/servicios locales pendientes; ignorar valores obsoletos de localStorage si Firestore respondió
  if (Array.isArray(localDispatches)) {
    localDispatches.forEach((s) => {
      if (!s || typeof s !== 'object') return;
      const st = String(s.estado || '').trim().toLowerCase();
      const isPendingLocal = !firestoreOk || !st || st === 'activa' || st === 'pre-despacho' || st === 'en curso';
      if (isPendingLocal) {
        const sId = String(s.id || s.idDespacho || s.idServicio || '').trim();
        inspectRecord(sId, s, false);
      }
    });
  }

  if (!firestoreOk && typeof localStorage !== 'undefined') {
    try {
      const localLast = parseInt(localStorage.getItem(`${storageKeyPrefix}_${targetYear}`) || '0', 10);
      if (!isNaN(localLast) && localLast > maxSeq && localLast < 100000) {
        maxSeq = localLast;
      }
      const rawServices = localStorage.getItem('activeServices');
      if (rawServices) {
        const parsedServices = JSON.parse(rawServices);
        if (Array.isArray(parsedServices)) {
          parsedServices.forEach((s) => {
            const sId = String(s?.id || s?.idDespacho || s?.idServicio || '').trim();
            inspectRecord(sId, s, false);
          });
        }
      }
    } catch (_) {}
  }

  const nextSeq = maxSeq + 1;
  const nextId = formatCanonicalDispatchId(targetYear, nextSeq);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${storageKeyPrefix}_${targetYear}`, String(nextSeq));
    } catch (_) {}
  }

  return nextId;
}

/**
 * Genera el siguiente correlativo canónico `AAAA-00000` para `bitacora/{idSalida}`
 * consultando Firestore primero para evitar colisiones entre carros o estaciones,
 * y reconciliando contadores locales obsoletos en `localStorage`.
 */
export async function generateNextCanonicalBitacoraId(
  db,
  {
    localBitacoras = [],
    year = null,
    storageKeyPrefix = 'sentinel_last_bitacora_seq',
    ensureAuthFn = null
  } = {}
) {
  const targetYear = parseInt(year, 10) || new Date().getFullYear();
  let maxSeq = 0;
  let firestoreOk = false;

  const inspectRecord = (rawId, data = null, isRemote = false) => {
    const cleanDocId = String(rawId || '').trim();
    const h60Ts = Number(data?.tiempos?.h60 || data?.h60 || data?._metaTimestamp || 0);
    const fallbackYear = h60Ts > 1000000000 ? new Date(h60Ts).getFullYear() : (isRemote ? targetYear : targetYear);

    const parsedDoc = parseBitacoraIdParts(cleanDocId, fallbackYear);
    if (parsedDoc && parsedDoc.year === targetYear && parsedDoc.seq > maxSeq) {
      maxSeq = parsedDoc.seq;
    }
    const fieldId = String(data?.idSalida || data?.ID || '').trim();
    if (fieldId && fieldId !== cleanDocId) {
      const parsedField = parseBitacoraIdParts(fieldId, fallbackYear);
      if (parsedField && parsedField.year === targetYear && parsedField.seq > maxSeq) {
        maxSeq = parsedField.seq;
      }
    }
  };

  let hintSeq = 0;
  if (localBitacoras && typeof localBitacoras.forEach === 'function') {
    localBitacoras.forEach((b) => {
      const bId = String(b?.idSalida || b?.ID || b?.id || '').trim();
      const p = parseBitacoraIdParts(bId, targetYear);
      if (p && p.year === targetYear && p.seq > hintSeq) hintSeq = p.seq;
    });
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const localHint = parseInt(localStorage.getItem(`${storageKeyPrefix}_${targetYear}`) || '0', 10);
      if (!isNaN(localHint) && localHint > hintSeq && localHint < 100000) hintSeq = localHint;
    } catch (_) {}
  }

  if (db) {
    try {
      if (typeof ensureAuthFn === 'function') {
        await ensureAuthFn().catch(() => {});
      }
      // 1) Consultar últimos 8 modificados por _metaTimestamp DESC (índice automático universal)
      try {
        const metaQ = query(collection(db, 'bitacora'), orderBy('_metaTimestamp', 'desc'), limit(8));
        const metaSnap = await getDocs(metaQ);
        firestoreOk = true;
        metaSnap.forEach((docSnap) => {
          inspectRecord(docSnap.id, docSnap.data() || {}, true);
        });
      } catch (_) {}

      // 2) Sondeo por clave primaria ASCENDING (__name__ ASC, sin requerir índice __name__ DESC)
      const effectiveFloor = Math.max(0, Math.max(hintSeq, maxSeq) - 5);
      const endId = `${targetYear}-99999`;
      if (effectiveFloor > 0) {
        const floorId = `${targetYear}-${String(effectiveFloor).padStart(5, '0')}`;
        const ascSnap = await getDocs(
          query(collection(db, 'bitacora'), where(documentId(), '>=', floorId), where(documentId(), '<=', endId))
        );
        firestoreOk = true;
        if (!ascSnap.empty) {
          ascSnap.forEach((docSnap) => {
            inspectRecord(docSnap.id, docSnap.data() || {}, true);
          });
        } else {
          const fullYearSnap = await getDocs(
            query(collection(db, 'bitacora'), where(documentId(), '>=', `${targetYear}-00000`), where(documentId(), '<=', endId))
          );
          fullYearSnap.forEach((docSnap) => {
            inspectRecord(docSnap.id, docSnap.data() || {}, true);
          });
        }
      } else {
        const fullYearSnap = await getDocs(
          query(collection(db, 'bitacora'), where(documentId(), '>=', `${targetYear}-00000`), where(documentId(), '<=', endId))
        );
        firestoreOk = true;
        fullYearSnap.forEach((docSnap) => {
          inspectRecord(docSnap.id, docSnap.data() || {}, true);
        });
      }
    } catch (e) {
      firestoreOk = false;
      console.warn('[sentinelSyncEngine] Error consultando correlativo de bitacora en Firestore:', e?.message || e);
    }
  }

  if (localBitacoras && typeof localBitacoras.forEach === 'function') {
    localBitacoras.forEach((b) => {
      if (!b || typeof b !== 'object') return;
      const isClosed = Boolean(b?.tiempos?.h68 || b?.h68 || b?.hora68);
      if (!firestoreOk || !isClosed) {
        const bId = String(b.idSalida || b.ID || b.id || '').trim();
        inspectRecord(bId, b, false);
      }
    });
  }

  if (!firestoreOk && typeof localStorage !== 'undefined') {
    try {
      const localLastMain = parseInt(localStorage.getItem(`${storageKeyPrefix}_${targetYear}`) || '0', 10);
      const localLastNav = parseInt(localStorage.getItem(`sentinel_nav_last_bitacora_seq_${targetYear}`) || '0', 10);
      [localLastMain, localLastNav].forEach((val) => {
        if (!isNaN(val) && val > maxSeq && val < 100000) {
          maxSeq = val;
        }
      });
    } catch (_) {}
  }

  const nextSeq = maxSeq + 1;
  const nextId = formatCanonicalBitacoraId(targetYear, nextSeq);

  if (typeof localStorage !== 'undefined') {
    try {
      const prevMain = parseInt(localStorage.getItem(`${storageKeyPrefix}_${targetYear}`) || '0', 10) || 0;
      const prevNav = parseInt(localStorage.getItem(`sentinel_nav_last_bitacora_seq_${targetYear}`) || '0', 10) || 0;
      localStorage.setItem(`${storageKeyPrefix}_${targetYear}`, String(Math.max(prevMain, nextSeq)));
      localStorage.setItem(`sentinel_nav_last_bitacora_seq_${targetYear}`, String(Math.max(prevNav, nextSeq)));
    } catch (_) {}
  }

  return nextId;
}

// ============================================================================
// 8. ORDEN TRANSVERSAL DE EVACUACIÓN (`evacuar`) ENTRE SCI, ONE Y NAV
// ============================================================================

/**
 * Emite o desactiva el mapa canónico `evacuar` de forma atómica en:
 * 1. `despachos/{idServicio}` (para `SENTINEL ONE` y `SENTINEL NAV` del Cuerpo local + Cloud Function push)
 * 2. `sci_incidentes/{idServicio}` (estado táctico local de `SENTINEL SCI` y `SENTINEL NAV`)
 * 3. `sisbom-central/sci_incidentes/{LICENCIA}_{idServicio}` y subcolección `solicitudes` activas (para unidades/personal en apoyo inter-cuerpos)
 */
export async function emitEvacuationOrderCrossSystem({
  tenantDb = null,
  centralDb = null,
  idServicio = '',
  licenciaSolicitante = '',
  evacuacion = true,
  lat = null,
  lng = null,
  instrucciones = '',
  emitidoPor = 'COMANDANTE INCIDENTE',
  targetSector = 'TODOS',
  activeInterCorpsRequestIds = []
} = {}) {
  const cleanServiceId = String(idServicio || '').trim();
  if (!cleanServiceId) {
    return { ok: false, error: 'Sin idServicio activo para evacuar' };
  }

  const nowMs = Date.now();
  const evacuarMap = buildCanonicalEvacuarMap({
    evacuacion: Boolean(evacuacion),
    lat,
    lng,
    instrucciones,
    triggeredAt: evacuacion ? nowMs : null,
    emitidoPor,
    updatedAt: nowMs
  });

  const legacyEvacuationAlert = {
    active: evacuarMap.evacuacion,
    targetSector: String(targetSector || 'TODOS').trim().toUpperCase(),
    motivo: evacuarMap.instrucciones,
    lat: evacuarMap.lat,
    lng: evacuarMap.lng,
    triggeredAt: evacuarMap.triggeredAt,
    emitidoPor: evacuarMap.emitidoPor,
    updatedAt: nowMs
  };

  const tasks = [];

  if (tenantDb) {
    tasks.push(
      setDoc(
        doc(tenantDb, 'despachos', cleanServiceId),
        {
          evacuar: evacuarMap,
          _fieldTimestamps: { evacuar: nowMs },
          _metaTimestamp: nowMs
        },
        { merge: true }
      ).catch((e) => {
        console.warn('[sentinelSyncEngine] Error escribiendo evacuar en despachos:', e?.message || e);
      })
    );

    tasks.push(
      setDoc(
        doc(tenantDb, 'sci_incidentes', cleanServiceId),
        {
          idServicio: cleanServiceId,
          evacuar: evacuarMap,
          evacuationAlert: legacyEvacuationAlert,
          updatedAt: nowMs,
          _fieldTimestamps: { evacuar: nowMs },
          _metaTimestamp: nowMs
        },
        { merge: true }
      ).catch((e) => {
        console.warn('[sentinelSyncEngine] Error escribiendo evacuar en sci_incidentes local:', e?.message || e);
      })
    );
  }

  const cleanOwnLic = String(licenciaSolicitante || '').trim().toUpperCase();
  if (centralDb && cleanOwnLic) {
    const centralIncId = buildCanonicalCentralSciIncidentId(cleanOwnLic, cleanServiceId);
    tasks.push(
      setDoc(
        doc(centralDb, 'sci_incidentes', centralIncId),
        {
          evacuar: evacuarMap,
          evacuationAlert: legacyEvacuationAlert,
          updatedAt: nowMs,
          _metaTimestamp: nowMs
        },
        { merge: true }
      ).catch((e) => {
        console.warn('[sentinelSyncEngine] Error escribiendo evacuar en sisbom-central/sci_incidentes:', e?.message || e);
      })
    );

    if (Array.isArray(activeInterCorpsRequestIds)) {
      activeInterCorpsRequestIds.forEach((reqId) => {
        const cleanReqId = String(reqId || '').trim();
        if (!cleanReqId) return;
        tasks.push(
          setDoc(
            doc(centralDb, 'sci_incidentes', centralIncId, 'solicitudes', cleanReqId),
            {
              evacuar: evacuarMap,
              evacuationAlert: legacyEvacuationAlert,
              updatedAt: nowMs,
              _metaTimestamp: nowMs
            },
            { merge: true }
          ).catch(() => {})
        );
      });
    }
  }

  await Promise.all(tasks);
  return { ok: true, evacuar: evacuarMap, evacuationAlert: legacyEvacuationAlert };
}

/**
 * Registra respuesta rápida comunitaria ("A_SALVO" o "NECESITA_AYUDA") en `alertas_comunidad/{idAlerta}/respuestas/{idUsuarioSos}`.
 */
export async function submitCommunityAlertResponse(db, idAlerta, idUsuarioSos, responsePayload = {}) {
  const cleanAlertId = String(idAlerta || '').trim();
  const cleanUserId = String(idUsuarioSos || '').trim();
  if (!db || !cleanAlertId || !cleanUserId) return false;
  const nowMs = Date.now();
  const payload = {
    ...(responsePayload || {}),
    idAlerta: cleanAlertId,
    idUsuarioSos: cleanUserId,
    timestamp: Number(responsePayload?.timestamp || nowMs),
    _metaTimestamp: nowMs
  };
  await setDoc(doc(db, 'alertas_comunidad', cleanAlertId, 'respuestas', cleanUserId), payload, { merge: true });
  return true;
}

/**
 * Envía una orden directa de llamada telefónica saliente desde `SENTINEL CAD` hacia `SENTINEL LINK`
 * (`llamadas/central_saliente`), para que el teléfono de Central marque automáticamente al vecino.
 */
export async function requestSentinelLinkOutboundCall(
  db,
  { telefono = '', nombreDestino = '', idReporte = '', operador = '', origen = 'SENTINEL_CAD_SOS' } = {}
) {
  if (!db) return { ok: false, error: 'Base de datos no disponible.' };
  const payload = buildCanonicalOutboundCallOrderDoc({
    telefono,
    nombreDestino,
    idReporte,
    operador,
    origen,
    estado: 'PENDIENTE',
    timestamp: Date.now()
  });
  if (!payload.telefono || payload.telefono.replace(/\D/g, '').length < 8) {
    return { ok: false, error: 'Número telefónico inválido.' };
  }
  await setDoc(doc(db, 'llamadas', 'central_saliente'), payload);
  return { ok: true, order: payload };
}

/**
 * Marca uno o más reportes comunitarios `sos_reportes/{idReporte}` como `'EN_ATENCION'`
 * cuando el operador presiona el ícono SOS en `SENTINEL CAD` o revisa/abre `SENTINEL LINK`,
 * silenciando inmediatamente la alarma continua en `SENTINEL LINK` sin alterar reportes ya
 * `'DESPACHADO'` o `'FINALIZADO'`.
 */
export async function acknowledgeSosReportReviewCrossSystem(
  db,
  reportsOrIds,
  { atendidoPor = 'OPERADOR CENTRAL', centralDb = null } = {}
) {
  if (!db && !centralDb) return { ok: false, updatedIds: [] };
  const rawList = Array.isArray(reportsOrIds) ? reportsOrIds : [reportsOrIds];
  const targetEntries = [];
  const seen = new Set();

  for (const item of rawList) {
    if (!item) continue;
    if (typeof item === 'object') {
      const est = String(item.estado || '').trim().toUpperCase();
      if (est && est !== 'PENDIENTE') continue;
      const id = String(item.idReporte || item.id || '').trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        targetEntries.push({
          idReporte: id,
          esRoaming: Boolean(item.esRoaming),
          licenciaDestino: String(item.licenciaDestino || '').trim().toUpperCase()
        });
      }
    } else {
      const id = String(item).trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        targetEntries.push({ idReporte: id, esRoaming: false, licenciaDestino: '' });
      }
    }
  }

  if (targetEntries.length === 0) {
    return { ok: true, updatedIds: [] };
  }

  const nowMs = Date.now();
  const opUpper = String(atendidoPor || 'OPERADOR CENTRAL').trim().toUpperCase();
  const patchPayload = {
    estado: 'EN_ATENCION',
    atendidoPor: opUpper,
    atendidoAt: nowMs
  };

  const tasks = [];
  for (const entry of targetEntries) {
    if (db) {
      tasks.push(
        setDoc(doc(db, 'sos_reportes', entry.idReporte), patchPayload, { merge: true }).catch(() => {})
      );
    }
    if (centralDb && entry.esRoaming && entry.licenciaDestino) {
      tasks.push(
        setDoc(
          doc(
            centralDb,
            'saas_clientes',
            entry.licenciaDestino,
            'sos_roaming_reportes',
            entry.idReporte
          ),
          patchPayload,
          { merge: true }
        ).catch(() => {})
      );
    }
  }

  await Promise.all(tasks);

  return { ok: true, updatedIds: targetEntries.map((e) => e.idReporte) };
}

/**
 * Evalúa si el campo `enServicio` de un documento de `personal` apunta a `dispatchId`,
 * cubriendo tanto confirmación de asistencia (`"2026-00167"`, `"+2026-00167"`, `"167"`)
 * como declinación `"NO ASISTO"` (`"-2026-00167"`, `"-167"`).
 */
export function doesEnServicioMatchDispatch(rawEnServicio, dispatchId) {
  const cleanDisp = String(dispatchId || '').trim().toUpperCase();
  const rawStr = String(rawEnServicio ?? '').trim();
  if (!cleanDisp || !rawStr || rawStr === '0') return false;

  const stripped = rawStr.replace(/^[+-]+\s*/, '').trim().toUpperCase();
  if (!stripped || stripped === '0') return false;
  if (stripped === cleanDisp) return true;

  if (cleanDisp.includes('-')) {
    const tail = cleanDisp.split('-').pop();
    const num = parseInt(tail, 10);
    if (Number.isFinite(num) && num > 0 && stripped === String(num)) {
      return true;
    }
  }
  return false;
}

/**
 * Libera transversalmente a `"0"` el campo `enServicio` de todos los bomberos que hayan marcado
 * `"ASISTIR"` (`idServicio`) o `"NO ASISTO"` (`-idServicio`) en un Pre-Despacho o Despacho finalizado,
 * limpiando además su nodo de telemetría GPS en RTDB (`telemetria/bomberos/{idRegistro}`).
 */
export async function releasePersonnelEnServicioForClosedDispatch(
  db,
  dispatchId,
  { rtdb = null, localPersonnelList = null, closeOrphanBitacoras = true } = {}
) {
  const rawId = String(dispatchId || '').trim();
  if (!db || !rawId) return { ok: false, releasedIds: [] };

  const targetDocIds = new Set();
  const nowMs = Date.now();

  if (Array.isArray(localPersonnelList)) {
    localPersonnelList.forEach((p) => {
      if (!p) return;
      if (doesEnServicioMatchDispatch(p.enServicio, rawId)) {
        const docId = String(p.idRegistro || p.id || '').trim();
        if (docId) targetDocIds.add(docId);
      }
    });
  }

  // Cerrar cualquier bitácora huérfana de este despacho que haya quedado sin `tiempos.h68` y liberar a su dotación
  if (closeOrphanBitacoras) {
    try {
      const bitSnap = await getDocs(query(collection(db, 'bitacora'), where('idServicio', '==', rawId)));
      const orphanCloseTasks = [];
      bitSnap.forEach((bDoc) => {
        const bData = bDoc.data() || {};
        const h68 = Number(bData?.tiempos?.h68 ?? bData?.h68 ?? 0);
        const h610 = Number(bData?.tiempos?.h610 ?? bData?.h610 ?? 0);
        if (!(h68 > 0)) {
          orphanCloseTasks.push(
            updateDoc(doc(db, 'bitacora', bDoc.id), {
              'tiempos.h610': h610 > 0 ? h610 : nowMs,
              'tiempos.h68': nowMs,
              estadoMovil: 'en cuartel',
              _metaTimestamp: nowMs
            }).catch(() => {})
          );
        }
        if (Array.isArray(localPersonnelList) && localPersonnelList.length > 0) {
          extractIdentifiedPersonnelFromSalida(bData, localPersonnelList).forEach((pDoc) => {
            const pId = String(pDoc?.idRegistro || pDoc?.id || '').trim();
            const pServ = String(pDoc?.enServicio ?? '0').trim();
            if (pId && pServ && (doesEnServicioMatchDispatch(pServ, rawId) || pServ === bDoc.id)) {
              targetDocIds.add(pId);
            }
          });
        }
      });
      if (orphanCloseTasks.length > 0) {
        await Promise.all(orphanCloseTasks);
      }
    } catch (_) {}
  }

  const candidateValues = new Set([rawId, `+${rawId}`, `-${rawId}`]);
  const upperId = rawId.toUpperCase();
  candidateValues.add(upperId);
  candidateValues.add(`-${upperId}`);
  if (rawId.includes('-')) {
    const num = parseInt(rawId.split('-').pop(), 10);
    if (Number.isFinite(num) && num > 0) {
      candidateValues.add(String(num));
      candidateValues.add(`-${num}`);
      candidateValues.add(`+${num}`);
    }
  }

  try {
    const tokens = Array.from(candidateValues).filter(Boolean).slice(0, 10);
    if (tokens.length > 0) {
      const snap = await getDocs(query(collection(db, 'personal'), where('enServicio', 'in', tokens)));
      snap.forEach((d) => {
        if (d?.id) targetDocIds.add(String(d.id).trim());
      });
    }
  } catch (_) {}

  const ids = Array.from(targetDocIds).filter(Boolean);
  await terminateAlertanteGeoSessionCrossSystem(rtdb, db, rawId).catch(() => {});
  if (ids.length === 0) {
    return { ok: true, releasedIds: [] };
  }

  await Promise.all(
    ids.map(async (docId) => {
      try {
        await updateDoc(doc(db, 'personal', docId), {
          enServicio: '0',
          '_fieldTimestamps.enServicio': nowMs,
          _metaTimestamp: nowMs
        });
      } catch (_) {
        await setDoc(
          doc(db, 'personal', docId),
          { enServicio: '0', _metaTimestamp: nowMs },
          { merge: true }
        ).catch(() => {});
      }
      if (rtdb) {
        await rtdbRemove(rtdbRef(rtdb, SENTINEL_RTDB_PATHS.bombero(docId))).catch(() => {});
      }
    })
  );

  return { ok: true, releasedIds: ids };
}

// ============================================================================
// 8. PUENTE TRANSVERSAL DE APOYO Y DESPACHO INTER-INSTITUCIONAL EN LA MISMA COMUNA
//    (BOMBEROS <-> MUNICIPALIDAD <-> SERVICIOS DE EMERGENCIA — CERO HARDCODE)
// ============================================================================

const sisterInstitutionsCacheByKey = new Map();

export async function findSisterInstitutionsInSameComuna(
  centralDb,
  { currentLicenseKey = '', comuna = '', forceRefresh = false } = {}
) {
  if (!centralDb) return [];
  const cleanLic = String(currentLicenseKey || '').trim().toUpperCase();
  const cleanComuna = extractCleanSosComunaName(comuna);
  const comunaSlug = normalizeSosComunaSlug(cleanComuna);
  if (!comunaSlug) return [];

  const cacheKey = `${cleanLic}::${comunaSlug}`;
  const cached = sisterInstitutionsCacheByKey.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.ts < 60_000) {
    return cached.items;
  }

  try {
    const snap = await getDocs(collection(centralDb, 'saas_clientes'));
    const items = [];
    snap.forEach((docSnap) => {
      const id = String(docSnap.id || '').trim().toUpperCase();
      if (!id || id === cleanLic || id.startsWith('SOS')) return;
      const norm = normalizeSaasClientDoc(id, docSnap.data() || {});
      if (!norm || norm.estadoSuscripcion === 'suspendido' || norm.estadoSuscripcion === 'inactivo') {
        return;
      }
      if (!norm.firebaseConfig?.projectId) return;
      const itemComunaSlug = normalizeSosComunaSlug(
        extractCleanSosComunaName(norm.comuna || norm.nombreMostrar || norm.nombreCliente || '')
      );
      if (itemComunaSlug && itemComunaSlug === comunaSlug) {
        items.push({
          licencia: norm.licencia,
          tipoInstitucion: norm.tipoInstitucion || 'BOMBEROS',
          nombreMostrar: norm.nombreMostrar || norm.nombreCliente || norm.licencia,
          nombreCliente: norm.nombreCliente || norm.nombreMostrar || norm.licencia,
          comuna: norm.comuna,
          logoUrl: norm.logoUrl || '',
          firebaseConfig: norm.firebaseConfig,
          telefonosContacto: norm.telefonosContacto || []
        });
      }
    });
    sisterInstitutionsCacheByKey.set(cacheKey, { ts: Date.now(), items });
    return items;
  } catch {
    return cached?.items || [];
  }
}

export async function emitInterInstitutionSupportRequestCrossSystem(centralDb, params = {}) {
  if (!centralDb) return { ok: false, error: 'BD Central no conectada.' };
  const targetLicense = String(params.licenciaDestino || '').trim().toUpperCase();
  if (!targetLicense) {
    return { ok: false, error: 'Seleccione la institución destino.' };
  }

  const reportDoc = buildInterInstitutionSupportReportDoc(params);
  await setDoc(
    doc(centralDb, 'saas_clientes', targetLicense, 'sos_roaming_reportes', reportDoc.idReporte),
    reportDoc,
    { merge: true }
  );

  // Espejo en la institución solicitante para trazabilidad en vivo del estado de respuesta
  const originLicense = String(params.licenciaOrigen || '').trim().toUpperCase();
  if (originLicense) {
    await setDoc(
      doc(centralDb, 'saas_clientes', originLicense, 'apoyos_interinstitucionales_enviados', reportDoc.idReporte),
      {
        ...reportDoc,
        licenciaDestino: targetLicense
      },
      { merge: true }
    ).catch(() => {});
  }

  return { ok: true, report: reportDoc };
}

export async function respondInterInstitutionSupportRequestCrossSystem({
  centralDb,
  tenantDb = null,
  targetLicenseKey = '',
  report = null,
  nuevoEstado = 'EN_CAMINO',
  mensajeCentral = '',
  idServicioVinculado = null,
  respondidoPorInstitucion = '',
  operadorNombre = ''
} = {}) {
  const idReporte = String(report?.idReporte || '').trim();
  if (!centralDb || !idReporte) return { ok: false };
  const nowMs = Date.now();
  const cleanEst = String(nuevoEstado || 'EN_CAMINO').trim().toUpperCase();
  const patch = {
    estado: cleanEst === 'DESPACHADO' ? 'DESPACHADO' : cleanEst === 'RECHAZADO' ? 'FINALIZADO' : 'EN_ATENCION',
    estadoRespuestaApoyo: cleanEst,
    mensajeCentral:
      String(mensajeCentral || '').trim() ||
      (cleanEst === 'DESPACHADO' || cleanEst === 'EN_CAMINO'
        ? `Apoyo confirmado en camino por ${respondidoPorInstitucion || 'Institución Hermana'}`
        : cleanEst === 'RECHAZADO'
          ? 'Sin disponibilidad actual para el apoyo solicitado'
          : 'Solicitud en revisión'),
    ...(idServicioVinculado ? { idServicioVinculado: String(idServicioVinculado).trim() } : {}),
    respondidoPorInstitucion: String(respondidoPorInstitucion || '').trim().toUpperCase(),
    atendidoPor: String(operadorNombre || '').trim().toUpperCase(),
    respondidoAt: nowMs,
    atendidoAt: nowMs,
    ...(cleanEst === 'RECHAZADO' ? { finalizadoAt: nowMs, motivoCierre: 'SIN_DISPONIBILIDAD' } : {}),
    _metaTimestamp: nowMs
  };

  if (tenantDb) {
    await setDoc(doc(tenantDb, 'sos_reportes', idReporte), patch, { merge: true }).catch(() => {});
  }

  const destLic = String(report?.licenciaDestino || targetLicenseKey || '').trim().toUpperCase();
  if (destLic) {
    await setDoc(
      doc(centralDb, 'saas_clientes', destLic, 'sos_roaming_reportes', idReporte),
      patch,
      { merge: true }
    ).catch(() => {});
  }

  const originLic = String(report?.licenciaInstitucionOrigen || '').trim().toUpperCase();
  if (originLic) {
    await setDoc(
      doc(centralDb, 'saas_clientes', originLic, 'apoyos_interinstitucionales_enviados', idReporte),
      patch,
      { merge: true }
    ).catch(() => {});
  }

  return { ok: true, patch };
}




