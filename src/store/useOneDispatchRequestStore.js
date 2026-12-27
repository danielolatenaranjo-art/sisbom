import { create } from 'zustand';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { ref as rtdbRef, onValue as rtdbOnValue } from 'firebase/database';
import { setDoc, updateDoc } from '../config/firestoreMeta';
import {
  CENTRAL_FIREBASE_CONFIG,
  getAuthInstance,
  getCentralDb,
  getDb,
  getRtdb,
  ensureFirebaseAuth,
  parseFirestoreValue
} from '../config/firebase';
import { useLicenseStore } from './useLicenseStore';
import {
  buildCanonicalSosReportDoc,
  buildEmergencyPhonesForComuna,
  calculateHaversineDistanceMeters,
  extractCleanSosComunaName,
  generateUniqueCanonicalSosReportId,
  normalizeSaasClientDoc,
  normalizeSosComunaSlug,
  normalizeSosReportDoc,
  resolveChileComunaFromCoords
} from '../shared/sentinelCore';
import {
  createExponentialReconnectScheduler,
  mergeSnapshotDocsMonotonic,
  publishSosLiveTelemetryRtdb,
  resolveCanonicalRtdbUrl,
  SENTINEL_RTDB_PATHS,
  stopSosLiveTelemetryRtdb
} from '../shared/sentinelSyncEngine';

export const FIREFIGHTER_DISPATCH_REQUEST_KEYS = [
  { key: '10-0', desc: 'INCENDIO ESTRUCTURAL', categoryId: 'INCENDIO_ESTRUCTURAL' },
  { key: '10-1', desc: 'INCENDIO DE VEHÍCULO', categoryId: 'INCENDIO_VEHICULO' },
  { key: '10-2', desc: 'PASTIZALES / BASURA', categoryId: 'INCENDIO_PASTIZAL' },
  { key: '10-3', desc: 'RESCATE DE PERSONAS', categoryId: 'RESCATE_PERSONA' },
  { key: '10-4', desc: 'RESCATE VEHICULAR', categoryId: 'ACCIDENTE_VEHICULAR' },
  { key: '10-5', desc: 'HAZMAT / MAT. PELIGROSOS', categoryId: 'MATERIALES_PELIGROSOS' },
  { key: '10-6', desc: 'EMANACIÓN DE GASES', categoryId: 'EMANACION_GAS' },
  { key: '10-7', desc: 'ACCIDENTE ELÉCTRICO', categoryId: 'EMERGENCIA_ELECTRICA' },
  { key: '10-8', desc: 'EMERGENCIA NO CLASIFICADA', categoryId: 'OTRA_EMERGENCIA' },
  { key: '10-9', desc: 'OTROS SERVICIOS', categoryId: 'OTRA_EMERGENCIA' },
  { key: '10-10', desc: 'REBROTE DE INCENDIO', categoryId: 'INCENDIO_ESTRUCTURAL' },
  { key: '10-12', desc: 'APOYO A OTROS CUERPOS', categoryId: 'OTRA_EMERGENCIA' }
];

export const FIREFIGHTER_SPECIAL_REQUEST_KEYS = [
  { key: 'ALARMA FORESTAL', label: '10-2 ALARMA FORESTAL', desc: 'INCENDIO FORESTAL', categoryId: 'INCENDIO_FORESTAL', variant: 'amber' },
  { key: '10-30', label: '10-30 INCENDIO DECLARADO', desc: 'INCENDIO DECLARADO', categoryId: 'INCENDIO_ESTRUCTURAL', variant: 'red' }
];

const ROAMING_TENANTS_CACHE_KEY = '@sentinel_one_v3_roaming_tenants_v1';
const ROAMING_COMUNA_PHONES_KEY = '@sentinel_one_v3_roaming_phones_v1';
const ACTIVE_ROAMING_ONE_REQ_KEY = '@sentinel_one_v3_active_roaming_req';

let reportsUnsub = null;
let roamingReportUnsub = null;
let activeRtdbUnsub = null;
let webWatchGeoId = null;
let iosNativeGpsUnsub = null;
let reportsSeedDone = false;
let activeSyncedFirefighterKey = '';
const notifiedDispatchedIds = new Set();
const reportsReconnect = createExponentialReconnectScheduler({ baseDelayMs: 15_000, maxDelayMs: 60_000 });
let roamingTenantsMapCache = null;
let roamingComunaPhonesCache = null;
let roamingDirectoryPromise = null;
let activeRoamingReqMetaCache = null;
let lastRoamingRtdbPushTs = 0;
let lastRoamingRtdbCoords = null;

function parseCentralRestDoc(docObj) {
  if (!docObj || !docObj.fields) return null;
  const docId = String(docObj.name || '').split('/').pop() || '';
  const raw = {};
  for (const k of Object.keys(docObj.fields)) {
    raw[k] = parseFirestoreValue(docObj.fields[k]);
  }
  return { docId, raw };
}

function loadCachedRoamingDirectory() {
  if (!roamingTenantsMapCache) {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ROAMING_TENANTS_CACHE_KEY) : '';
      roamingTenantsMapCache = raw ? JSON.parse(raw) || {} : {};
    } catch (_) {
      roamingTenantsMapCache = {};
    }
  }
  if (!roamingComunaPhonesCache) {
    try {
      const rawP = typeof localStorage !== 'undefined' ? localStorage.getItem(ROAMING_COMUNA_PHONES_KEY) : '';
      roamingComunaPhonesCache = rawP ? JSON.parse(rawP) || {} : {};
    } catch (_) {
      roamingComunaPhonesCache = {};
    }
  }
  return {
    tenantsBySlug: roamingTenantsMapCache,
    phonesBySlug: roamingComunaPhonesCache
  };
}

async function ensureRoamingTenantsDirectoryLoaded(force = false) {
  const cached = loadCachedRoamingDirectory();
  if (!force && Object.keys(cached.tenantsBySlug || {}).length > 0) {
    return cached;
  }
  if (roamingDirectoryPromise) return roamingDirectoryPromise;

  roamingDirectoryPromise = (async () => {
    try {
      const proj = CENTRAL_FIREBASE_CONFIG.projectId;
      const key = CENTRAL_FIREBASE_CONFIG.apiKey;
      const [saasRes, comSosRes] = await Promise.all([
        fetch(
          `https://firestore.googleapis.com/v1/projects/${proj}/databases/(default)/documents/saas_clientes?pageSize=250&key=${key}`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null),
        fetch(
          `https://firestore.googleapis.com/v1/projects/${proj}/databases/(default)/documents/comunidades_sos?pageSize=350&key=${key}`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null)
      ]);

      if (saasRes && saasRes.ok) {
        const saasJson = await saasRes.json();
        const entries = (Array.isArray(saasJson?.documents) ? saasJson.documents : [])
          .map(parseCentralRestDoc)
          .filter(Boolean);
        const bySlug = {};
        for (const item of entries) {
          const docId = String(item.docId || '').trim().toUpperCase();
          const norm = normalizeSaasClientDoc(docId, item.raw || {});
          if (!norm || !norm.firebaseConfig?.projectId || !norm.firebaseConfig?.apiKey) continue;
          const sub = String(norm.estadoSuscripcion || item.raw?.estado || 'activo').toLowerCase();
          if (sub === 'bloqueado' || sub === 'suspendido') continue;

          const isPrueba = docId === 'PRUEBA' || norm.licencia === 'PRUEBA';
          const cleanComuna = extractCleanSosComunaName(
            norm.comuna || norm.nombreMostrar || norm.nombreCliente || ''
          );
          const slug = normalizeSosComunaSlug(cleanComuna);
          if (!slug || slug === 'SENTINEL' || slug === 'PRUEBA') continue;

          const priority = isPrueba ? 1 : 10;
          if (bySlug[slug] && bySlug[slug].priority > priority) continue;

          bySlug[slug] = {
            tenantDocId: docId,
            licencia: norm.licencia || docId,
            comuna: cleanComuna,
            comunaSlug: slug,
            region: norm.region || '',
            telefonosContacto: Array.isArray(norm.telefonosContacto) ? norm.telefonosContacto : [],
            projectId: norm.firebaseConfig.projectId,
            rtdbUrl: resolveCanonicalRtdbUrl(norm.firebaseConfig),
            priority
          };
        }
        if (Object.keys(bySlug).length > 0) {
          roamingTenantsMapCache = bySlug;
          try {
            localStorage.setItem(ROAMING_TENANTS_CACHE_KEY, JSON.stringify(bySlug));
          } catch (_) {}
        }
      }

      if (comSosRes && comSosRes.ok) {
        const comJson = await comSosRes.json();
        const docs = (Array.isArray(comJson?.documents) ? comJson.documents : [])
          .map(parseCentralRestDoc)
          .filter(Boolean);
        const phonesMap = { ...(roamingComunaPhonesCache || {}) };
        docs.forEach(({ docId, raw }) => {
          const slug = normalizeSosComunaSlug(raw?.comunaSlug || raw?.comunaNombre || docId);
          if (slug && Array.isArray(raw?.telefonosEmergencia) && raw.telefonosEmergencia.length > 0) {
            phonesMap[slug] = raw.telefonosEmergencia;
          }
        });
        roamingComunaPhonesCache = phonesMap;
        try {
          localStorage.setItem(ROAMING_COMUNA_PHONES_KEY, JSON.stringify(phonesMap));
        } catch (_) {}
      }
    } catch (_) {
    } finally {
      roamingDirectoryPromise = null;
    }
    return {
      tenantsBySlug: roamingTenantsMapCache || {},
      phonesBySlug: roamingComunaPhonesCache || {}
    };
  })();

  return roamingDirectoryPromise;
}

function loadPersistedOneRoamingMeta() {
  if (activeRoamingReqMetaCache) return activeRoamingReqMetaCache;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVE_ROAMING_ONE_REQ_KEY) : '';
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.idReporte && parsed?.targetTenantDocId) {
        activeRoamingReqMetaCache = parsed;
        return parsed;
      }
    }
  } catch (_) {}
  return null;
}

function savePersistedOneRoamingMeta(meta) {
  activeRoamingReqMetaCache = meta || null;
  try {
    if (typeof localStorage === 'undefined') return;
    if (meta && meta.idReporte && meta.targetTenantDocId) {
      localStorage.setItem(ACTIVE_ROAMING_ONE_REQ_KEY, JSON.stringify(meta));
    } else {
      localStorage.removeItem(ACTIVE_ROAMING_ONE_REQ_KEY);
    }
  } catch (_) {}
}

async function pushRoamingOneLiveTelemetryHttp(rtdbUrl, idReporte, payload, force = false) {
  const cleanBase = String(rtdbUrl || '').trim().replace(/\/+$/, '');
  const cleanId = String(idReporte || '').trim().replace(/[.#$/[\]\s]/g, '_');
  if (!cleanBase || !cleanId || !payload) return;

  const now = Date.now();
  if (!force && lastRoamingRtdbPushTs > 0 && now - lastRoamingRtdbPushTs < 3000) {
    if (lastRoamingRtdbCoords && payload.lat && payload.lng) {
      const moved = calculateHaversineDistanceMeters(
        lastRoamingRtdbCoords.lat,
        lastRoamingRtdbCoords.lng,
        payload.lat,
        payload.lng
      );
      if (moved !== null && moved < 5) return;
    } else {
      return;
    }
  }

  lastRoamingRtdbPushTs = now;
  if (payload.lat && payload.lng) {
    lastRoamingRtdbCoords = { lat: payload.lat, lng: payload.lng };
  }

  try {
    await fetch(`${cleanBase}/telemetria/alertantes/${encodeURIComponent(cleanId)}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        updatedAt: now
      })
    });
  } catch (_) {}
}

function isIosNativeShell() {
  try {
    if (typeof window === 'undefined') return false;
    return Boolean(
      window.webkit?.messageHandlers?.iOSApp || window.__SENTINEL_PLATFORM__ === 'ios'
    );
  } catch (_) {
    return false;
  }
}

async function reverseGeocodeIncidentFast(lat, lng, timeoutMs = 1700) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return '';
  let timer = null;
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) {
      timer = setTimeout(() => {
        try {
          ctrl.abort();
        } catch (_) {}
      }, timeoutMs);
    }
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${Number(lat)}&lon=${Number(lng)}&zoom=18&addressdetails=1`,
      {
        headers: { 'Accept-Language': 'es' },
        ...(ctrl ? { signal: ctrl.signal } : {})
      }
    );
    if (!res.ok) return '';
    const geoJson = await res.json();
    const addr = geoJson?.address || {};
    const roadOnly =
      addr.road ||
      addr.street ||
      addr.pedestrian ||
      addr.alley ||
      addr.footway ||
      addr.track ||
      addr.path ||
      addr.residential ||
      '';
    const subArea = addr.neighbourhood || addr.suburb || addr.hamlet || addr.village || '';
    const house = addr.house_number || '';
    const locality = addr.town || addr.city || addr.municipality || addr.village || '';
    const street = roadOnly || subArea;
    return [[street, house].filter(Boolean).join(' ').trim(), locality]
      .filter(Boolean)
      .join(', ')
      .trim()
      .toUpperCase();
  } catch (_) {
    return '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function showNativeOrWebToast(msg) {
  if (!msg) return;
  try {
    if (typeof window !== 'undefined' && window.AndroidApp?.showToast) {
      window.AndroidApp.showToast(String(msg));
    }
  } catch (_) {}
}

function playDispatchedConfirmationChime() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([180, 90, 180, 90, 320]);
    }
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.24);
    });
    setTimeout(() => {
      try {
        ctx.close();
      } catch (_) {}
    }, 1100);
  } catch (_) {}
}

async function compressImageFileToJpegBlob(file, maxDim = 1180, quality = 0.72) {
  if (!file || typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('Archivo inválido');
  }
  return new Promise((resolve, reject) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch (_) {}

    const decode = (src, revoke) => {
      const img = new window.Image();
      img.onerror = () => {
        if (revoke && src) {
          try { URL.revokeObjectURL(src); } catch (_) {}
        }
        reject(new Error('Imagen no soportada'));
      };
      img.onload = () => {
        if (revoke && src) {
          try { URL.revokeObjectURL(src); } catch (_) {}
        }
        try {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('Error comprimiendo imagen'))),
            'image/jpeg',
            quality
          );
        } catch (e) {
          reject(e);
        }
      };
      img.src = src;
    };

    if (objectUrl) {
      decode(objectUrl, true);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => decode(String(reader.result || ''), false);
    reader.readAsDataURL(file);
  });
}

async function compressImageFileToJpegDataUri(file, maxDim = 800, quality = 0.6) {
  if (!file) throw new Error('Archivo inválido');
  if (typeof file === 'string' && file.startsWith('data:image/')) return file;
  return new Promise((resolve, reject) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch (_) {}

    const decode = (src, revoke) => {
      const img = new window.Image();
      img.onerror = () => {
        if (revoke && src) {
          try { URL.revokeObjectURL(src); } catch (_) {}
        }
        reject(new Error('Imagen no soportada'));
      };
      img.onload = () => {
        if (revoke && src) {
          try { URL.revokeObjectURL(src); } catch (_) {}
        }
        try {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          let dataUri = canvas.toDataURL('image/jpeg', quality);
          if (dataUri.length > 150_000) {
            dataUri = canvas.toDataURL('image/jpeg', Math.max(0.45, quality - 0.14));
          }
          if (dataUri && dataUri.startsWith('data:image/')) resolve(dataUri);
          else reject(new Error('Error JPEG'));
        } catch (e) {
          reject(e);
        }
      };
      img.src = src;
    };

    if (objectUrl) {
      decode(objectUrl, true);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => decode(String(reader.result || ''), false);
    reader.readAsDataURL(file);
  });
}

async function uploadReportEvidencePhoto(idReporte, file, index = 0) {
  const cleanRep = String(idReporte || '').trim();
  const nowMs = Date.now();
  const inlineDataUri = await compressImageFileToJpegDataUri(file, 780, 0.58);

  try {
    const auth = getAuthInstance();
    const app = auth?.app;
    if (app) {
      const st = getStorage(app);
      const blob = await compressImageFileToJpegBlob(file, 1080, 0.7).catch(() => null);
      if (st && blob) {
        const path = `sos_evidencias/${cleanRep}/${nowMs}_${index}.jpg`;
        const fRef = storageRef(st, path);
        const uploadTask = (async () => {
          await uploadBytes(fRef, blob, { contentType: 'image/jpeg' });
          const url = await getDownloadURL(fRef);
          return { url, storagePath: path, uploadedAt: nowMs };
        })();
        const timeoutTask = new Promise((_, rej) =>
          setTimeout(() => rej(new Error('Storage timeout')), 3200)
        );
        const uploaded = await Promise.race([uploadTask, timeoutTask]);
        if (uploaded?.url) return uploaded;
      }
    }
  } catch (_) {}

  return {
    url: inlineDataUri,
    storagePath: `inline:${cleanRep}/${nowMs}_${index}.jpg`,
    uploadedAt: nowMs
  };
}

export function buildFirefighterReporterId(user) {
  const idReg = String(user?.idRegistro || user?.id || user?.idRadial || '').trim();
  return idReg ? `BOMBERO_${idReg}` : '';
}

export const useOneDispatchRequestStore = create((set, get) => ({
  reports: [],
  activeReport: null,
  currentCoords: null,
  detectedComunaContext: null,
  gpsError: '',
  isTrackingRtdb: false,
  isSubmittingReport: false,
  isUploadingPhotos: false,
  feedbackBanner: null,

  evaluateDispatchComunaForCoords: async (coords, { updateCurrentContext = true } = {}) => {
    if (!coords || !Number.isFinite(Number(coords.lat)) || !Number.isFinite(Number(coords.lng))) {
      return null;
    }
    const licState = useLicenseStore.getState();
    const homeComunaClean = extractCleanSosComunaName(
      licState?.comuna || licState?.nombreMostrar || licState?.clientName || ''
    );
    const homeSlug = normalizeSosComunaSlug(homeComunaClean);

    const [{ tenantsBySlug, phonesBySlug }, comunaEntry] = await Promise.all([
      ensureRoamingTenantsDirectoryLoaded(false),
      resolveChileComunaFromCoords(coords.lat, coords.lng)
    ]);
    if (!comunaEntry) return null;

    const cloudOverrides = phonesBySlug?.[comunaEntry.s] || [];
    let ctx = null;

    if (!homeSlug || comunaEntry.s === homeSlug) {
      const homePhones = Array.isArray(licState?.telefonosContacto) ? licState.telefonosContacto : [];
      ctx = {
        status: 'HOME',
        comunaNombre: comunaEntry.n,
        comunaSlug: comunaEntry.s,
        regionNombre: comunaEntry.regionNombre || comunaEntry.r,
        targetTenant: null,
        telefonosContacto: homePhones,
        emergencyPhones: buildEmergencyPhonesForComuna(comunaEntry, cloudOverrides, homePhones)
      };
    } else {
      const roamingTenant = tenantsBySlug?.[comunaEntry.s] || null;
      if (roamingTenant && roamingTenant.tenantDocId) {
        const visitedPhones = Array.isArray(roamingTenant.telefonosContacto)
          ? roamingTenant.telefonosContacto
          : [];
        ctx = {
          status: 'ROAMING_SENTINEL',
          comunaNombre: comunaEntry.n,
          comunaSlug: comunaEntry.s,
          regionNombre: comunaEntry.regionNombre || comunaEntry.r,
          targetTenant: roamingTenant,
          telefonosContacto: visitedPhones,
          emergencyPhones: buildEmergencyPhonesForComuna(comunaEntry, cloudOverrides, visitedPhones)
        };
      } else {
        ctx = {
          status: 'OUTSIDE_COVERAGE',
          comunaNombre: comunaEntry.n,
          comunaSlug: comunaEntry.s,
          regionNombre: comunaEntry.regionNombre || comunaEntry.r,
          targetTenant: null,
          telefonosContacto: [],
          emergencyPhones: buildEmergencyPhonesForComuna(comunaEntry, cloudOverrides, [])
        };
      }
    }

    if (updateCurrentContext) {
      set({ detectedComunaContext: ctx });
    }
    return ctx;
  },

  showFeedback: (message, type = 'info') => {
    const id = Date.now();
    set({ feedbackBanner: { id, message, type } });
    showNativeOrWebToast(message);
    setTimeout(() => {
      if (get().feedbackBanner?.id === id) {
        set({ feedbackBanner: null });
      }
    }, 4200);
  },

  requestSingleGpsFix: () => {
    return new Promise((resolve) => {
      if (typeof window !== 'undefined' && window.__SENTINEL_LAST_NATIVE_GPS__?.lat) {
        const cachedNative = window.__SENTINEL_LAST_NATIVE_GPS__;
        if (Date.now() - Number(cachedNative.updatedAt || 0) < 15_000) {
          set({ currentCoords: cachedNative, gpsError: '' });
          get().evaluateDispatchComunaForCoords(cachedNative, { updateCurrentContext: true }).catch(() => {});
          resolve(cachedNative);
          return;
        }
      }

      if (isIosNativeShell()) {
        let settled = false;
        const onIosGps = (ev) => {
          if (settled) return;
          const d = ev?.detail;
          if (d && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng))) {
            settled = true;
            window.removeEventListener('sentinelNativeGpsFix', onIosGps);
            const coords = {
              lat: Number(d.lat),
              lng: Number(d.lng),
              accuracy: Math.round(Number(d.accuracy || 12)),
              speed: Number(d.speed || 0),
              heading: Number(d.heading || 0),
              updatedAt: Date.now()
            };
            window.__SENTINEL_LAST_NATIVE_GPS__ = coords;
            set({ currentCoords: coords, gpsError: '' });
            get().evaluateDispatchComunaForCoords(coords, { updateCurrentContext: true }).catch(() => {});
            resolve(coords);
          }
        };
        window.addEventListener('sentinelNativeGpsFix', onIosGps);
        try {
          window.webkit?.messageHandlers?.iOSApp?.postMessage({
            action: 'requestOneShotGps'
          });
        } catch (_) {}
        setTimeout(() => {
          if (!settled) {
            settled = true;
            window.removeEventListener('sentinelNativeGpsFix', onIosGps);
            resolve(get().currentCoords || null);
          }
        }, 3400);
        return;
      }

      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        set({ gpsError: 'GPS no disponible en este dispositivo.' });
        resolve(null);
        return;
      }

      const parsePos = (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude),
          lng: Number(pos.coords.longitude),
          accuracy: Math.round(Number(pos.coords.accuracy || 12)),
          speed: Number(pos.coords.speed || 0),
          heading: Number(pos.coords.heading || 0),
          updatedAt: Date.now()
        };
        set({ currentCoords: coords, gpsError: '' });
        get().evaluateDispatchComunaForCoords(coords, { updateCurrentContext: true }).catch(() => {});
        return coords;
      };

      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(parsePos(pos)),
        () => {
          navigator.geolocation.getCurrentPosition(
            (pos2) => resolve(parsePos(pos2)),
            (err) => {
              let msg = 'No se pudo obtener ubicación GPS.';
              if (err?.code === 1) msg = 'Permiso de ubicación denegado. Active el GPS.';
              set({ gpsError: msg });
              resolve(null);
            },
            { enableHighAccuracy: false, timeout: 2400, maximumAge: 30000 }
          );
        },
        { enableHighAccuracy: true, timeout: 3600, maximumAge: 8000 }
      );
    });
  },

  startLiveRtdbTrackingForReport: (reportObj, userObj) => {
    const isRoamingReport = Boolean(reportObj?.esRoaming);
    const roamingMeta = isRoamingReport ? loadPersistedOneRoamingMeta() : null;
    const rtdb = getRtdb();
    const idReporte = String(reportObj?.idReporte || '').trim();
    if ((!rtdb && !roamingMeta?.targetRtdbUrl) || !idReporte) return;

    get().stopLiveRtdbTracking();
    set({ isTrackingRtdb: true });

    const reporterKey = buildFirefighterReporterId(userObj) || reportObj?.reportante?.idUsuarioSos || '';
    const rad = String(userObj?.idRadial || '').trim();
    const fullName = String(userObj?.nombreBombero || userObj?.nombre || '').trim().toUpperCase();
    const displayReporter = rad ? `[${rad}] ${fullName}` : fullName;

    const pushCoords = (coords, force = false) => {
      if (!coords?.lat || !coords?.lng) return;
      if (isRoamingReport && roamingMeta?.targetRtdbUrl) {
        pushRoamingOneLiveTelemetryHttp(
          roamingMeta.targetRtdbUrl,
          idReporte,
          {
            lat: Number(coords.lat),
            lng: Number(coords.lng),
            accuracy: Number(coords.accuracy || 12),
            speed: Number(coords.speed || 0),
            heading: Number(coords.heading || 0),
            idUsuarioSos: reporterKey,
            nombre: displayReporter || reportObj?.reportante?.nombre || '',
            telefono: userObj?.telefono || reportObj?.reportante?.telefono || '',
            comunaOrigen: reportObj?.comunaOrigenReportante || '',
            origenSistema: 'SENTINEL_ONE',
            esRoaming: true,
            estado: reportObj?.estado || 'ACTIVO'
          },
          force
        ).catch(() => {});
      } else if (rtdb) {
        publishSosLiveTelemetryRtdb(rtdb, idReporte, coords, {
          idUsuarioSos: reporterKey,
          authUid: reportObj?.reportante?.authUid || '',
          nombre: displayReporter || reportObj?.reportante?.nombre || '',
          telefono: userObj?.telefono || reportObj?.reportante?.telefono || '',
          estado: reportObj?.estado || 'ACTIVO',
          minIntervalMs: 2500,
          minDistanceMeters: 4
        }).catch(() => {});
      }
    };

    if (get().currentCoords) {
      pushCoords({ ...get().currentCoords }, true);
    }

    if (isIosNativeShell()) {
      const onIosWatch = (ev) => {
        const d = ev?.detail;
        if (!d || !Number.isFinite(Number(d.lat)) || !Number.isFinite(Number(d.lng))) return;
        const coords = {
          lat: Number(d.lat),
          lng: Number(d.lng),
          accuracy: Math.round(Number(d.accuracy || 12)),
          speed: Number(d.speed || 0),
          heading: Number(d.heading || 0),
          updatedAt: Date.now()
        };
        window.__SENTINEL_LAST_NATIVE_GPS__ = coords;
        set({ currentCoords: coords, gpsError: '' });
        pushCoords(coords);
      };
      window.addEventListener('sentinelNativeGpsFix', onIosWatch);
      try {
        window.webkit?.messageHandlers?.iOSApp?.postMessage({
          action: 'startDispatchRequestGps'
        });
      } catch (_) {}
      iosNativeGpsUnsub = () => {
        window.removeEventListener('sentinelNativeGpsFix', onIosWatch);
        try {
          window.webkit?.messageHandlers?.iOSApp?.postMessage({
            action: 'stopDispatchRequestGps'
          });
        } catch (_) {}
      };
    } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
      webWatchGeoId = navigator.geolocation.watchPosition(
        (pos) => {
          const coords = {
            lat: Number(pos.coords.latitude),
            lng: Number(pos.coords.longitude),
            accuracy: Math.round(Number(pos.coords.accuracy || 12)),
            speed: Number(pos.coords.speed || 0),
            heading: Number(pos.coords.heading || 0),
            updatedAt: Date.now()
          };
          set({ currentCoords: coords, gpsError: '' });
          pushCoords(coords);
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
      );
    }

    if (!isRoamingReport && rtdb) {
      activeRtdbUnsub = rtdbOnValue(
        rtdbRef(rtdb, SENTINEL_RTDB_PATHS.sosReport(idReporte)),
        (snap) => {
          const val = snap.val();
          if (val && String(val.estado || '').toUpperCase() === 'DESCONECTADO') {
            get().stopLiveRtdbTracking();
          }
        }
      );
    }
  },

  stopLiveRtdbTracking: (idReporteToClear = '') => {
    if (webWatchGeoId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(webWatchGeoId);
      } catch (_) {}
      webWatchGeoId = null;
    }
    if (iosNativeGpsUnsub) {
      try {
        iosNativeGpsUnsub();
      } catch (_) {}
      iosNativeGpsUnsub = null;
    }
    if (activeRtdbUnsub) {
      try {
        activeRtdbUnsub();
      } catch (_) {}
      activeRtdbUnsub = null;
    }
    if (idReporteToClear) {
      const roamingMeta = loadPersistedOneRoamingMeta();
      if (roamingMeta && roamingMeta.idReporte === idReporteToClear && roamingMeta.targetRtdbUrl) {
        pushRoamingOneLiveTelemetryHttp(
          roamingMeta.targetRtdbUrl,
          idReporteToClear,
          {
            lat: lastRoamingRtdbCoords?.lat || 0,
            lng: lastRoamingRtdbCoords?.lng || 0,
            estado: 'FINALIZADO',
            finalizado: true,
            desconectado: true
          },
          true
        ).catch(() => {});
      } else {
        const rtdb = getRtdb();
        if (rtdb) {
          stopSosLiveTelemetryRtdb(rtdb, idReporteToClear).catch(() => {});
        }
      }
    }
    set({ isTrackingRtdb: false });
  },

  startFirefighterRequestSync: async (user) => {
    const reporterKey = buildFirefighterReporterId(user);
    if (!reporterKey) return;
    if (activeSyncedFirefighterKey === reporterKey && reportsUnsub) return;

    get().stopFirefighterRequestSync();
    activeSyncedFirefighterKey = reporterKey;

    try {
      await ensureFirebaseAuth();
    } catch (_) {}

    const db = getDb();
    if (!db) return;

    let reportsMap = {};
    let roamingActiveReport = null;

    ensureRoamingTenantsDirectoryLoaded(false).catch(() => {});

    const recomputeCombinedState = () => {
      const combinedMap = { ...reportsMap };
      if (roamingActiveReport?.idReporte) {
        combinedMap[roamingActiveReport.idReporte] = roamingActiveReport;
      }
      const list = Object.values(combinedMap).sort(
        (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
      );
      const active = list.find((r) => String(r.estado || '').toUpperCase() !== 'FINALIZADO') || null;

      if (!reportsSeedDone) {
        list.forEach((r) => {
          const isDisp = r.estado === 'DESPACHADO' || Boolean(r.idServicioVinculado);
          const recent = isDisp && r.atendidoAt && Math.abs(Date.now() - Number(r.atendidoAt)) < 45_000;
          if (isDisp && !recent) {
            notifiedDispatchedIds.add(r.idReporte);
          }
        });
        reportsSeedDone = true;
      }

      if (
        active &&
        (active.estado === 'DESPACHADO' || Boolean(active.idServicioVinculado)) &&
        !notifiedDispatchedIds.has(active.idReporte)
      ) {
        notifiedDispatchedIds.add(active.idReporte);
        playDispatchedConfirmationChime();
        const centralLabel = active.esRoaming && active.comunaIncidente
          ? `Central ${active.comunaIncidente}`
          : 'Central';
        get().showFeedback(
          `🚒 ${centralLabel} despachó unidades al lugar (${active.idServicioVinculado ? `#${active.idServicioVinculado}` : active.claveSugeridaCad})`,
          'success'
        );
      }

      set({ reports: list, activeReport: active });

      if (active && !get().isTrackingRtdb) {
        get().startLiveRtdbTrackingForReport(active, user);
      } else if (!active && get().isTrackingRtdb) {
        get().stopLiveRtdbTracking();
      }
    };

    const bindRoamingListenerIfAny = (metaInput = null) => {
      const meta = metaInput || loadPersistedOneRoamingMeta();
      if (roamingReportUnsub) {
        try {
          roamingReportUnsub();
        } catch (_) {}
        roamingReportUnsub = null;
      }
      if (!meta?.idReporte || !meta?.targetTenantDocId) return;
      try {
        const centralDb = getCentralDb();
        if (!centralDb) return;
        roamingReportUnsub = onSnapshot(
          doc(
            centralDb,
            'saas_clientes',
            meta.targetTenantDocId,
            'sos_roaming_reportes',
            meta.idReporte
          ),
          (docSnap) => {
            if (!docSnap.exists()) {
              roamingActiveReport = null;
              savePersistedOneRoamingMeta(null);
              recomputeCombinedState();
              return;
            }
            const normalized = normalizeSosReportDoc(docSnap.id, {
              ...(docSnap.data() || {}),
              esRoaming: true,
              licenciaDestino: meta.targetTenantDocId
            });
            if (!normalized || String(normalized.estado || '').toUpperCase() === 'FINALIZADO') {
              roamingActiveReport = normalized;
              savePersistedOneRoamingMeta(null);
            } else {
              roamingActiveReport = normalized;
            }
            recomputeCombinedState();
          },
          () => {}
        );
      } catch (_) {}
    };
    get()._bindRoamingListener = bindRoamingListenerIfAny;

    const attach = () => {
      const qReports = query(
        collection(db, 'sos_reportes'),
        where('reportante.idUsuarioSos', '==', reporterKey)
      );
      reportsUnsub = onSnapshot(
        qReports,
        (snap) => {
          reportsReconnect.reset();
          const snapIds = new Set(snap.docs.map((d) => d.id));
          const merged = mergeSnapshotDocsMonotonic(
            reportsMap,
            snap,
            normalizeSosReportDoc
          );
          const optimisticId =
            get().isSubmittingReport && !get().activeReport?.esRoaming && get().activeReport?.idReporte
              ? String(get().activeReport.idReporte)
              : '';
          const pruned = {};
          for (const [docId, docVal] of Object.entries(merged)) {
            if (snapIds.has(docId) || (optimisticId && docId === optimisticId)) {
              pruned[docId] = docVal;
            }
          }
          reportsMap = pruned;
          recomputeCombinedState();
        },
        () => {
          reportsReconnect.schedule(attach);
        }
      );
    };

    bindRoamingListenerIfAny();
    attach();
  },

  stopFirefighterRequestSync: () => {
    reportsReconnect.cancel();
    activeSyncedFirefighterKey = '';
    if (reportsUnsub) {
      try {
        reportsUnsub();
      } catch (_) {}
      reportsUnsub = null;
    }
    if (roamingReportUnsub) {
      try {
        roamingReportUnsub();
      } catch (_) {}
      roamingReportUnsub = null;
    }
    get().stopLiveRtdbTracking();
  },

  submitFirefighterDispatchRequest: async ({
    user,
    selectedKeyObj,
    detalle = '',
    enElLugar = true,
    geoIncidente = null,
    photoFiles = []
  }) => {
    if (!user || !selectedKeyObj?.key) {
      get().showFeedback('Seleccione la clave de emergencia antes de enviar.', 'warning');
      return { success: false };
    }

    set({ isSubmittingReport: true });

    try {
      await ensureFirebaseAuth().catch(() => {});
      const db = getDb();
      const auth = getAuthInstance();
      if (!db) {
        set({ isSubmittingReport: false });
        get().showFeedback('Sin conexión con el servidor de la Central.', 'error');
        return { success: false };
      }

      const liveAuthUid = String(auth?.currentUser?.uid || user?.idRegistro || '').trim();
      const hasExplicitMapPin = Boolean(!enElLugar && geoIncidente?.lat && geoIncidente?.lng);
      const gpsNow = hasExplicitMapPin
        ? get().currentCoords
        : get().currentCoords || (await get().requestSingleGpsFix());

      const licState = useLicenseStore.getState();
      const hqLat = Number(licState?.cuartelLat || licState?.cuarteles?.[0]?.lat || 0);
      const hqLng = Number(licState?.cuartelLng || licState?.cuarteles?.[0]?.lng || 0);
      const hqFallback =
        Math.abs(hqLat) > 0.1 && Math.abs(hqLng) > 0.1 ? { lat: hqLat, lng: hqLng, accuracy: 120 } : null;

      const finalIncGeo = hasExplicitMapPin
        ? geoIncidente
        : gpsNow?.lat && gpsNow?.lng
          ? gpsNow
          : geoIncidente?.lat && geoIncidente?.lng
            ? geoIncidente
            : hqFallback;

      if (!finalIncGeo?.lat || !finalIncGeo?.lng) {
        set({ isSubmittingReport: false });
        get().showFeedback('Active el GPS o marque en "Otra Ubicación" dónde ocurre la emergencia.', 'warning');
        return { success: false };
      }

      // Evaluar comuna exacta de la emergencia (comuna propia, roaming SENTINEL en otra comuna, o fuera de cobertura)
      const homeComunaOrigin = extractCleanSosComunaName(
        licState?.comuna || licState?.nombreMostrar || licState?.clientName || ''
      );
      const incidentComunaCtx = await get().evaluateDispatchComunaForCoords(finalIncGeo, {
        updateCurrentContext: Boolean(enElLugar)
      });

      if (incidentComunaCtx && incidentComunaCtx.status === 'OUTSIDE_COVERAGE') {
        set({ isSubmittingReport: false });
        const msg = `SENTINEL no está activo en ${incidentComunaCtx.comunaNombre}. Utilice los números de emergencia de esa comuna.`;
        get().showFeedback(msg, 'warning');
        return {
          success: false,
          outsideCoverage: true,
          comunaContext: incidentComunaCtx,
          error: msg
        };
      }

      const isRoamingIncident = Boolean(
        incidentComunaCtx?.status === 'ROAMING_SENTINEL' &&
          incidentComunaCtx?.targetTenant?.tenantDocId
      );
      const targetRoamingTenant = isRoamingIncident ? incidentComunaCtx.targetTenant : null;
      const targetComunaNombre = incidentComunaCtx?.comunaNombre || homeComunaOrigin || '';

      const reporterKey = buildFirefighterReporterId(user);
      const idRadial = String(user?.idRadial || user?.idRegistro || '').trim();
      const idReporte = generateUniqueCanonicalSosReportId(`B${idRadial || user?.idRegistro || '1'}`, new Date());

      const files = Array.isArray(photoFiles) ? photoFiles.slice(0, 3) : [];
      let initialInlineFotos = [];
      if (files.length > 0) {
        const nowFotoMs = Date.now();
        const inlineList = await Promise.all(
          files.map(async (f, idx) => {
            try {
              const dataUri = await compressImageFileToJpegDataUri(f, 760, 0.58);
              return {
                url: dataUri,
                storagePath: `inline:${idReporte}/${nowFotoMs}_${idx}.jpg`,
                uploadedAt: nowFotoMs
              };
            } catch (_) {
              return null;
            }
          })
        );
        initialInlineFotos = inlineList.filter(Boolean);
      }

      const fullName = String(user?.nombreBombero || user?.nombre || 'BOMBERO').trim().toUpperCase();
      const displayReporterName = idRadial ? `[${idRadial}] ${fullName}` : fullName;
      const compNum = Number(user?.compania || 0);
      const claveClean = String(selectedKeyObj.key).trim().toUpperCase();
      const descClean = String(selectedKeyObj.desc || '').trim().toUpperCase();
      const initialResolvedAddr = await reverseGeocodeIncidentFast(finalIncGeo.lat, finalIncGeo.lng, 1600);
      const rawUserRut = String(user?.rut || '').trim().toUpperCase();
      const cargoParts = [
        isRoamingIncident && homeComunaOrigin
          ? `BOMBERO EN TRÁNSITO (${homeComunaOrigin})`
          : 'BOMBERO SENTINEL ONE'
      ];
      if (user?.cargo) cargoParts.push(String(user.cargo).trim().toUpperCase());
      if (compNum > 0) cargoParts.push(`${compNum}ª CÍA`);

      const reportPayload = buildCanonicalSosReportDoc({
        idReporte,
        origenSistema: 'SENTINEL_ONE',
        esRoaming: isRoamingIncident,
        licenciaDestino: targetRoamingTenant?.tenantDocId || '',
        comunaIncidente: targetComunaNombre,
        comunaOrigenReportante: homeComunaOrigin,
        estado: 'PENDIENTE',
        tipoIncidenteId: selectedKeyObj.categoryId || 'OTRA_EMERGENCIA',
        tipoIncidenteNombre: descClean ? `${claveClean} • ${descClean}` : claveClean,
        claveSugeridaCad: claveClean,
        direccionIncidente: initialResolvedAddr,
        detalle: String(detalle || '').trim(),
        enElLugar,
        geoIncidente: {
          lat: Number(finalIncGeo.lat),
          lng: Number(finalIncGeo.lng),
          accuracy: Number(finalIncGeo.accuracy || 12),
          origen: !enElLugar ? 'MAPA_BOMBERO_ONE' : 'GPS_BOMBERO_ONE'
        },
        geoReportanteInicial: gpsNow?.lat && gpsNow?.lng
          ? { lat: Number(gpsNow.lat), lng: Number(gpsNow.lng), accuracy: Number(gpsNow.accuracy || 12) }
          : null,
        reportante: {
          idUsuarioSos: reporterKey,
          authUid: liveAuthUid,
          idRadial,
          compania: compNum,
          rut: rawUserRut,
          nombre: displayReporterName,
          telefono: String(user?.telefono || '').trim(),
          cargo: cargoParts.join(' • '),
          sector: isRoamingIncident && homeComunaOrigin ? `ORIGEN: CB ${homeComunaOrigin}` : '',
          direccionDomicilio: ''
        },
        fotos: initialInlineFotos
      });

      const centralDb = isRoamingIncident ? getCentralDb() : null;
      const targetDocRef =
        isRoamingIncident && centralDb
          ? doc(
              centralDb,
              'saas_clientes',
              targetRoamingTenant.tenantDocId,
              'sos_roaming_reportes',
              idReporte
            )
          : doc(db, 'sos_reportes', idReporte);

      if (isRoamingIncident && centralDb) {
        const roamingMeta = {
          idReporte,
          targetTenantDocId: targetRoamingTenant.tenantDocId,
          targetProjectId: targetRoamingTenant.projectId || '',
          targetRtdbUrl: targetRoamingTenant.rtdbUrl || '',
          targetComuna: targetComunaNombre
        };
        savePersistedOneRoamingMeta(roamingMeta);
        await setDoc(targetDocRef, reportPayload);
        get()._bindRoamingListener?.(roamingMeta);
      } else {
        await setDoc(targetDocRef, reportPayload);
      }

      if (!initialResolvedAddr) {
        reverseGeocodeIncidentFast(finalIncGeo.lat, finalIncGeo.lng, 5000)
          .then((bgAddr) => {
            if (bgAddr) {
              updateDoc(targetDocRef, {
                direccionIncidente: bgAddr,
                _metaTimestamp: Date.now()
              }).catch(() => {});
            }
          })
          .catch(() => {});
      }

      set((st) => ({
        activeReport: reportPayload,
        reports: [reportPayload, ...st.reports.filter((r) => r.idReporte !== idReporte)],
        isSubmittingReport: false
      }));

      get().startLiveRtdbTrackingForReport(reportPayload, user);

      if (files.length > 0 && !isRoamingIncident) {
        set({ isUploadingPhotos: true });
        Promise.all(
          files.map((f, idx) =>
            uploadReportEvidencePhoto(idReporte, f, idx).catch(() => initialInlineFotos[idx] || null)
          )
        )
          .then(async (uploaded) => {
            const valid = uploaded.filter((item) => item && item.url);
            const hasCloud = valid.some((item) => String(item.url).startsWith('https://'));
            if (valid.length > 0 && (hasCloud || initialInlineFotos.length === 0)) {
              const nowUpd = Date.now();
              await updateDoc(targetDocRef, {
                fotos: valid,
                _metaTimestamp: nowUpd
              }).catch(() => {});
              set((st) => ({
                activeReport:
                  st.activeReport?.idReporte === idReporte
                    ? { ...st.activeReport, fotos: valid, _metaTimestamp: nowUpd }
                    : st.activeReport,
                reports: st.reports.map((r) =>
                  r.idReporte === idReporte ? { ...r, fotos: valid, _metaTimestamp: nowUpd } : r
                )
              }));
            }
          })
          .finally(() => set({ isUploadingPhotos: false }));
      }

      get().showFeedback(
        isRoamingIncident
          ? `Solicitud (${claveClean}) enviada en tránsito a Central de ${targetComunaNombre}.`
          : `Solicitud de despacho (${claveClean}) enviada a Central.`,
        'success'
      );
      return { success: true, idReporte };
    } catch (err) {
      set({ isSubmittingReport: false });
      get().showFeedback(err?.message || 'No se pudo enviar la solicitud a Central.', 'error');
      return { success: false };
    }
  },

  appendPhotosToActiveRequest: async (idReporte, photoFiles = []) => {
    const db = getDb();
    const cleanRep = String(idReporte || '').trim();
    if (!cleanRep || !Array.isArray(photoFiles) || photoFiles.length === 0) return false;

    const current =
      get().reports.find((r) => r.idReporte === cleanRep) ||
      (get().activeReport?.idReporte === cleanRep ? get().activeReport : null);
    const isRoamingRep = Boolean(current?.esRoaming);
    const roamingMeta = isRoamingRep ? loadPersistedOneRoamingMeta() : null;
    if (!isRoamingRep && !db) return false;

    set({ isUploadingPhotos: true });
    try {
      const existing = Array.isArray(current?.fotos) ? current.fotos : [];
      const uploaded = await Promise.all(
        photoFiles.slice(0, 3).map(async (f, idx) => {
          if (isRoamingRep) {
            try {
              const nowFoto = Date.now();
              const dataUri = await compressImageFileToJpegDataUri(f, 760, 0.58);
              return {
                url: dataUri,
                storagePath: `inline:${cleanRep}/${nowFoto}_${existing.length + idx}.jpg`,
                uploadedAt: nowFoto
              };
            } catch (_) {
              return null;
            }
          }
          return uploadReportEvidencePhoto(cleanRep, f, existing.length + idx).catch(() => null);
        })
      );
      const nextFotos = [...existing, ...uploaded.filter((x) => x && x.url)].slice(0, 5);
      if (nextFotos.length > existing.length) {
        const nowUpd = Date.now();
        const targetDoc =
          isRoamingRep && (current?.licenciaDestino || roamingMeta?.targetTenantDocId)
            ? doc(
                getCentralDb(),
                'saas_clientes',
                current?.licenciaDestino || roamingMeta?.targetTenantDocId,
                'sos_roaming_reportes',
                cleanRep
              )
            : doc(db, 'sos_reportes', cleanRep);
        await updateDoc(targetDoc, {
          fotos: nextFotos,
          _metaTimestamp: nowUpd
        });
        set((st) => ({
          activeReport:
            st.activeReport?.idReporte === cleanRep
              ? { ...st.activeReport, fotos: nextFotos, _metaTimestamp: nowUpd }
              : st.activeReport,
          reports: st.reports.map((r) =>
            r.idReporte === cleanRep ? { ...r, fotos: nextFotos, _metaTimestamp: nowUpd } : r
          )
        }));
        get().showFeedback('Fotografía adjuntada a la solicitud.', 'success');
        return true;
      }
      return false;
    } catch (_) {
      get().showFeedback('Error al adjuntar fotografía.', 'error');
      return false;
    } finally {
      set({ isUploadingPhotos: false });
    }
  },

  finishActiveRequestTracking: async (idReporte) => {
    const db = getDb();
    const cleanRep = String(idReporte || '').trim();
    if (!cleanRep) return;
    const current =
      get().reports.find((r) => r.idReporte === cleanRep) ||
      (get().activeReport?.idReporte === cleanRep ? get().activeReport : null);
    const isRoamingRep = Boolean(current?.esRoaming);
    const roamingMeta = loadPersistedOneRoamingMeta();
    const nowMs = Date.now();
    get().stopLiveRtdbTracking(cleanRep);
    if (isRoamingRep && (current?.licenciaDestino || roamingMeta?.targetTenantDocId)) {
      const targetDocId = current?.licenciaDestino || roamingMeta?.targetTenantDocId;
      savePersistedOneRoamingMeta(null);
      await updateDoc(
        doc(getCentralDb(), 'saas_clientes', targetDocId, 'sos_roaming_reportes', cleanRep),
        {
          estado: 'FINALIZADO',
          finalizadoAt: nowMs,
          _metaTimestamp: nowMs
        }
      ).catch(() => {});
    } else if (db) {
      await updateDoc(doc(db, 'sos_reportes', cleanRep), {
        estado: 'FINALIZADO',
        finalizadoAt: nowMs,
        _metaTimestamp: nowMs
      }).catch(() => {});
    }
    set((st) => ({
      activeReport: st.activeReport?.idReporte === cleanRep ? null : st.activeReport,
      reports: st.reports.map((r) =>
        r.idReporte === cleanRep ? { ...r, estado: 'FINALIZADO', finalizadoAt: nowMs } : r
      )
    }));
    get().showFeedback('Solicitud de despacho finalizada.', 'info');
  }
}));
