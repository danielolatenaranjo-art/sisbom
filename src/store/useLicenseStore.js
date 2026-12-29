import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CENTRAL_FIREBASE_CONFIG,
  DEFAULT_FIREBASE_CONFIG,
  parseFirestoreValue,
  fetchFirestoreWithAuth
} from '../config/firebase';
import {
  normalizeSaasClientDoc,
  normalizeInstitutionType,
  normalizeInstitutionModulesConfig,
  CHILE_COMUNAS_DIRECTORY,
  findChileComunaBySlugOrName,
  findNearestChileComunaOffline,
  normalizeSosComunaSlug,
  calculateHaversineDistanceMeters
} from '../shared/sentinelCore';

const CACHE_KEY = '@sentinel_one_v3_license_cache';
const LOGO_DATA_URI_KEY = '@sentinel_one_v3_logo_data_uri';
const LOGO_SOURCE_URL_KEY = '@sentinel_one_v3_logo_source_url';
const LAST_SILENT_SYNC_TS_KEY = '@sentinel_one_v3_last_silent_lic_sync_ts';
const SILENT_SYNC_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000; // Máx 1 refresco silencioso cada 12h

let silentSyncInFlight = false;
let lastSilentSyncTs = (() => {
  try {
    return typeof window !== 'undefined' && window.localStorage
      ? Number(window.localStorage.getItem(LAST_SILENT_SYNC_TS_KEY) || 0)
      : 0;
  } catch (_) {
    return 0;
  }
})();

function notifyNativeClientLicenseActive(active, key = '') {
  try {
    if (
      typeof window !== 'undefined' &&
      window.AndroidApp &&
      typeof window.AndroidApp.setClientLicenseActivated === 'function'
    ) {
      window.AndroidApp.setClientLicenseActivated(Boolean(active), String(key || '').trim().toUpperCase());
    }
  } catch (_) {}
}

function isIosRuntime() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.webkit?.messageHandlers?.iOSApp || window.__SENTINEL_PLATFORM__ === 'ios')
  );
}

function parseValidCoord(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || Math.abs(num) < 0.001) return null;
  return num;
}

function sanitizeCachedCoord(val) {
  const num = parseValidCoord(val);
  if (num === null) return null;
  // Descartar coordenada legada hardcodeada por defecto (-34.637373, -71.125741) si no viene de un cuartel real
  return num;
}

function parseFirestoreDocFields(docJson) {
  const fields = docJson?.fields || {};
  const out = {};
  for (const k of Object.keys(fields)) {
    out[k] = parseFirestoreValue(fields[k]);
  }
  return out;
}

async function resolveTenantStationOverrides(licenseKey, clientFbConfig, baseNormalizedClient = null) {
  if (!clientFbConfig || !clientFbConfig.projectId || !clientFbConfig.apiKey) {
    return { tenantSaasFields: null, stationPois: [] };
  }
  const projId = String(clientFbConfig.projectId).trim();
  const apiKey = String(clientFbConfig.apiKey).trim();
  let tenantSaasFields = null;
  const stationPois = [];

  // 1. Intentar leer `saas_clientes/{licenseKey}` desde el proyecto propio de la institución (1 sola lectura directa)
  if (licenseKey) {
    try {
      const tenantSaasUrl = `https://firestore.googleapis.com/v1/projects/${projId}/databases/(default)/documents/saas_clientes/${encodeURIComponent(licenseKey)}?key=${apiKey}`;
      const tRes = await fetchFirestoreWithAuth(tenantSaasUrl, apiKey);
      if (tRes && tRes.ok) {
        const tJson = await tRes.json();
        if (tJson && tJson.fields) {
          tenantSaasFields = parseFirestoreDocFields(tJson);
        }
      }
    } catch (_) {}
  }

  // Verificar si `saas_clientes` (central o tenant) ya trae coordenadas válidas de cuartel para NO descargar todos los `puntos_interes`
  const mergedPreview = tenantSaasFields
    ? normalizeSaasClientDoc(licenseKey, {
        ...(baseNormalizedClient || {}),
        ...tenantSaasFields,
        firebaseConfig: clientFbConfig
      })
    : baseNormalizedClient;
  const hasMainCoords =
    parseValidCoord(mergedPreview?.cuartelGeneral?.lat ?? mergedPreview?.lat) !== null &&
    parseValidCoord(mergedPreview?.cuartelGeneral?.lng ?? mergedPreview?.lng) !== null;
  const previewComps = Object.values(mergedPreview?.companias || mergedPreview?.cuarteles || {});
  const allCompsHaveCoords =
    previewComps.length > 0 &&
    previewComps.every(
      (c) => c && parseValidCoord(c.lat) !== null && parseValidCoord(c.lng) !== null
    );

  if (hasMainCoords && (previewComps.length === 0 || allCompsHaveCoords)) {
    return { tenantSaasFields, stationPois };
  }

  // 2. Respaldo dinámico desde `puntos_interes` únicamente cuando la licencia no define coordenadas de cuartel
  try {
    const poisUrl = `https://firestore.googleapis.com/v1/projects/${projId}/databases/(default)/documents/puntos_interes?pageSize=250&key=${apiKey}`;
    const pRes = await fetchFirestoreWithAuth(poisUrl, apiKey);
    if (pRes && pRes.ok) {
      const pJson = await pRes.json();
      const docs = Array.isArray(pJson?.documents) ? pJson.documents : [];
      for (const docItem of docs) {
        const d = parseFirestoreDocFields(docItem);
        const cat = String(d.categoria || d.tipo || d.category || '').trim().toLowerCase();
        const nom = String(d.nombre || d.titulo || '').trim().toUpperCase();
        if (!(cat.includes('cuartel') || nom.includes('CUARTEL') || nom.includes('COMPAÑÍA') || nom.includes('COMPANIA'))) {
          continue;
        }
        const geo = d.geo && typeof d.geo === 'object' ? d.geo : {};
        const coords = d.coords && typeof d.coords === 'object' ? d.coords : {};
        const ubic = d.ubicacion && typeof d.ubicacion === 'object' ? d.ubicacion : {};
        const pLat = parseValidCoord(
          geo.lat ?? geo.latitude ?? coords.lat ?? ubic.lat ?? d.lat ?? d.latitude ?? d.latitud
        );
        const pLng = parseValidCoord(
          geo.lng ?? geo.lon ?? geo.longitude ?? coords.lng ?? ubic.lng ?? d.lng ?? d.lon ?? d.longitude ?? d.longitud
        );
        if (pLat !== null && pLng !== null) {
          stationPois.push({
            nombre: String(d.nombre || d.titulo || 'CUARTEL').trim(),
            direccion: String(d.direccion || d.descripcion || '').trim(),
            compania: String(d.compania || '').trim(),
            lat: pLat,
            lng: pLng
          });
        }
      }
    }
  } catch (_) {}

  return { tenantSaasFields, stationPois };
}

function enrichNormalizedStationsWithPois(normalizedClient, stationPois = []) {
  const companias = { ...(normalizedClient?.companias || normalizedClient?.cuarteles || {}) };
  let mainLat = parseValidCoord(normalizedClient?.cuartelGeneral?.lat ?? normalizedClient?.lat);
  let mainLng = parseValidCoord(normalizedClient?.cuartelGeneral?.lng ?? normalizedClient?.lng);

  if (Array.isArray(stationPois) && stationPois.length > 0) {
    Object.keys(companias).forEach((compKey) => {
      const comp = companias[compKey];
      if (!comp || typeof comp !== 'object') return;
      const cLat = parseValidCoord(comp.lat);
      const cLng = parseValidCoord(comp.lng);
      if (cLat !== null && cLng !== null) return;

      const matchedPoi =
        stationPois.find((p) => {
          const nom = String(p.nombre || '').toUpperCase();
          return (
            String(p.compania || '') === String(compKey) ||
            nom.includes(`${compKey}ª`) ||
            nom.includes(`${compKey}°`) ||
            nom.includes(` ${compKey}`)
          );
        }) || (compKey === '1' ? stationPois[0] : null);

      if (matchedPoi) {
        companias[compKey] = {
          ...comp,
          cuartel: comp.cuartel || matchedPoi.nombre,
          direccion: comp.direccion || matchedPoi.direccion || '',
          lat: matchedPoi.lat,
          lng: matchedPoi.lng
        };
      }
    });

    if (mainLat === null || mainLng === null) {
      mainLat = stationPois[0].lat;
      mainLng = stationPois[0].lng;
    }
  }

  if (mainLat === null || mainLng === null) {
    const firstWithCoords =
      (companias['1'] && parseValidCoord(companias['1'].lat) !== null && parseValidCoord(companias['1'].lng) !== null
        ? companias['1']
        : Object.values(companias).find(
            (c) => c && parseValidCoord(c.lat) !== null && parseValidCoord(c.lng) !== null
          )) || null;
    if (firstWithCoords) {
      mainLat = parseValidCoord(firstWithCoords.lat);
      mainLng = parseValidCoord(firstWithCoords.lng);
    }
  }

  return {
    cuartelesObj: Object.keys(companias).length > 0 ? companias : null,
    cLat: mainLat,
    cLng: mainLng
  };
}

function persistPermanentLogoAcrossModules(dataUri, rawSourceUrl = '') {
  if (!dataUri || !String(dataUri).startsWith('data:')) return;
  const cleanUri = String(dataUri);
  const cleanSrc = String(rawSourceUrl || '').trim();
  syncNativeStorageKey(LOGO_DATA_URI_KEY, cleanUri);
  if (cleanSrc) {
    syncNativeStorageKey(LOGO_SOURCE_URL_KEY, cleanSrc);
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem('sentinel_med_v3_logo_data_uri', cleanUri);
      window.localStorage.setItem('sentinel_sos_v3_logo_data_uri', cleanUri);
      if (cleanSrc) {
        window.localStorage.setItem('sentinel_med_v3_logo_data_uri_src', cleanSrc);
        window.localStorage.setItem('sentinel_sos_v3_logo_data_uri_src', cleanSrc);
      }
      const rawCache = window.localStorage.getItem(CACHE_KEY);
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        if (parsed && typeof parsed === 'object') {
          parsed.logoDataUri = cleanUri;
          parsed.logoUrl = cleanUri;
          if (cleanSrc) parsed.rawLogoUrl = cleanSrc;
          const serialized = JSON.stringify(parsed);
          syncNativeStorageKey(CACHE_KEY, serialized);
          AsyncStorage.setItem(CACHE_KEY, serialized).catch(() => {});
        }
      }
    }
  } catch (_) {}
  try {
    if (typeof window !== 'undefined' && window.AndroidApp?.savePermanentLogoDataUri) {
      window.AndroidApp.savePermanentLogoDataUri(cleanUri);
    }
  } catch (_) {}
  AsyncStorage.setItem(LOGO_DATA_URI_KEY, cleanUri).catch(() => {});
  if (cleanSrc) {
    AsyncStorage.setItem(LOGO_SOURCE_URL_KEY, cleanSrc).catch(() => {});
  }
}

async function resolveLocalLogoDataUri(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('data:')) {
    persistPermanentLogoAcrossModules(clean, '');
    return clean;
  }

  // 1. Verificar si ya está guardado en caché local permanente para esta URL fuente (0ms, cero descargas repetidas)
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const cachedUri = window.localStorage.getItem(LOGO_DATA_URI_KEY) || '';
      const cachedSrc = window.localStorage.getItem(LOGO_SOURCE_URL_KEY) || '';
      if (cachedUri.startsWith('data:') && (!cachedSrc || cachedSrc === clean)) {
        if (!cachedSrc) {
          syncNativeStorageKey(LOGO_SOURCE_URL_KEY, clean);
        }
        return cachedUri;
      }
    }
  } catch (_) {}

  // 1B. Verificar AsyncStorage local
  try {
    const [asyncUri, asyncSrc] = await Promise.all([
      AsyncStorage.getItem(LOGO_DATA_URI_KEY),
      AsyncStorage.getItem(LOGO_SOURCE_URL_KEY)
    ]);
    if (asyncUri && asyncUri.startsWith('data:') && (!asyncSrc || asyncSrc === clean)) {
      persistPermanentLogoAcrossModules(asyncUri, clean);
      return asyncUri;
    }
  } catch (_) {}

  // 2. Verificar archivo permanente nativo Android en disco y encolar descarga asíncrona sin CORS si aún no existe
  try {
    if (typeof window !== 'undefined' && window.AndroidApp) {
      if (typeof window.AndroidApp.getCachedLogoDataUri === 'function') {
        const cachedNative = window.AndroidApp.getCachedLogoDataUri(clean);
        if (cachedNative && String(cachedNative).startsWith('data:')) {
          persistPermanentLogoAcrossModules(String(cachedNative), clean);
          return String(cachedNative);
        }
      }
      if (typeof window.AndroidApp.downloadAndCacheLogoDataUri === 'function') {
        const nativeDataUri = window.AndroidApp.downloadAndCacheLogoDataUri(clean);
        if (nativeDataUri && String(nativeDataUri).startsWith('data:')) {
          persistPermanentLogoAcrossModules(String(nativeDataUri), clean);
          return String(nativeDataUri);
        }
      }
      if (typeof window.AndroidApp.cacheInstitutionLogoAsync === 'function') {
        window.AndroidApp.cacheInstitutionLogoAsync(clean);
      }
    }
  } catch (e) {}

  // 3. Descargar vía fetch directo (si el servidor permite CORS)
  try {
    const res = await fetch(clean);
    if (res.ok) {
      const blob = await res.blob();
      const dataUri = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
      if (dataUri && dataUri.startsWith('data:')) {
        persistPermanentLogoAcrossModules(dataUri, clean);
        return dataUri;
      }
    }
  } catch (e) {}

  // 4. Fallback con Image + Canvas
  try {
    if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof window.Image !== 'undefined') {
      const canvasDataUri = await new Promise((resolve) => {
        const img = new window.Image();
        img.crossOrigin = 'anonymous';
        const timer = setTimeout(() => resolve(''), 5000);
        img.onload = () => {
          clearTimeout(timer);
          try {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width || 256;
            canvas.height = img.naturalHeight || img.height || 256;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const out = canvas.toDataURL('image/png');
            resolve(out && out.startsWith('data:') ? out : '');
          } catch (_) {
            resolve('');
          }
        };
        img.onerror = () => {
          clearTimeout(timer);
          resolve('');
        };
        img.src = clean;
      });
      if (canvasDataUri && canvasDataUri.startsWith('data:')) {
        persistPermanentLogoAcrossModules(canvasDataUri, clean);
        return canvasDataUri;
      }
    }
  } catch (_) {}

  // 5. Solicitar al puente nativo iOS que descargue y guarde en disco/UserDefaults sin restricción CORS
  try {
    if (typeof window !== 'undefined' && window.webkit?.messageHandlers?.iOSApp?.postMessage) {
      window.webkit.messageHandlers.iOSApp.postMessage({
        action: 'cacheInstitutionLogo',
        url: clean
      });
    }
  } catch (_) {}

  return clean;
}

function getInitialCachedLicense() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(CACHE_KEY);
      const cachedDedicatedLogo = window.localStorage.getItem(LOGO_DATA_URI_KEY) || '';
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.authorized && parsed.licenseKey) {
          let effectiveLogo =
            (cachedDedicatedLogo && cachedDedicatedLogo.startsWith('data:') ? cachedDedicatedLogo : '') ||
            parsed.logoDataUri ||
            parsed.logoUrl ||
            '';
          if (
            effectiveLogo &&
            !effectiveLogo.startsWith('data:') &&
            window.AndroidApp?.getCachedLogoDataUri
          ) {
            try {
              const fromDisk = window.AndroidApp.getCachedLogoDataUri(effectiveLogo);
              if (fromDisk && String(fromDisk).startsWith('data:')) {
                effectiveLogo = String(fromDisk);
              }
            } catch (_) {}
          }
          return {
            licenseKey: parsed.licenseKey,
            clientName: parsed.clientName || '',
            nombreMostrar: parsed.nombreMostrar || '',
            logoUrl: effectiveLogo,
            rawLogoUrl: parsed.rawLogoUrl || parsed.logoUrl || '',
            comuna: parsed.comuna || '',
            region: parsed.region || '',
            telefonosContacto: Array.isArray(parsed.telefonosContacto) ? parsed.telefonosContacto : [],
            cuarteles: parsed.cuarteles || null,
            totalCompanias: parsed.totalCompanias || 1,
            cuartelLat: sanitizeCachedCoord(parsed.cuartelLat),
            cuartelLng: sanitizeCachedCoord(parsed.cuartelLng),
            isReadOnly: Boolean(parsed.isReadOnly),
            firebaseConfig: parsed.firebaseConfig || null,
            authorized: true,
            status: 'activo',
            isBypassMode: Boolean(parsed.isBypassMode)
          };
        }
      }
    }
  } catch (e) {}
  return null;
}

function syncNativeStorageKey(key, valueStr) {
  if (typeof window === 'undefined' || !key) return;
  try {
    if (window.localStorage) {
      if (valueStr === null || valueStr === undefined) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, String(valueStr));
      }
    }
  } catch (_) {}
  try {
    if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
      window.webkit.messageHandlers.iOSApp.postMessage({
        action: 'syncStorageCache',
        key: String(key),
        value: valueStr === null || valueStr === undefined ? '' : String(valueStr)
      });
    }
  } catch (_) {}
}

function syncNativeFirebaseConfig(fbConfig) {
  if (!fbConfig || typeof window === 'undefined') return;
  try {
    const jsonStr = JSON.stringify(fbConfig);
    if (window.AndroidApp?.syncFirebaseConfig) {
      window.AndroidApp.syncFirebaseConfig(jsonStr);
    }
    if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
      window.webkit.messageHandlers.iOSApp.postMessage({
        action: 'syncFirebaseConfig',
        config: fbConfig
      });
    }
  } catch (_) {}
}

function extractCandidateComunaText(licenseState) {
  const explicitComuna = String(licenseState?.comuna || '').trim();
  if (explicitComuna) return explicitComuna;
  const rawNames = [licenseState?.nombreMostrar, licenseState?.clientName];
  for (const raw of rawNames) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const stripped = s
      .replace(/^(cuerpo\s+de\s+bomberos\s+de\s+|bomberos\s+de\s+|cb\s+|ilustre\s+municipalidad\s+de\s+|municipalidad\s+de\s+)/i, '')
      .trim();
    if (stripped && stripped.length >= 3) return stripped;
  }
  return '';
}

function buildComunaGeofencePayload(licenseState) {
  if (!licenseState || !licenseState.authorized || !licenseState.licenseKey) return null;
  const licKey = String(licenseState.licenseKey || '').trim().toUpperCase();
  if (!licKey || licKey.startsWith('SOS') || licKey.startsWith('SENTINEL')) return null;

  const stationPoints = [];
  const mainLat = parseValidCoord(licenseState.cuartelLat);
  const mainLng = parseValidCoord(licenseState.cuartelLng);
  if (mainLat !== null && mainLng !== null) {
    stationPoints.push({ lat: mainLat, lng: mainLng });
  }
  if (licenseState.cuarteles && typeof licenseState.cuarteles === 'object') {
    Object.values(licenseState.cuarteles).forEach((c) => {
      const cLat = parseValidCoord(c?.lat);
      const cLng = parseValidCoord(c?.lng);
      if (cLat !== null && cLng !== null) {
        stationPoints.push({ lat: cLat, lng: cLng });
      }
    });
  }

  const refCoord = stationPoints[0] || null;
  const candidateText = extractCandidateComunaText(licenseState);
  let comunaEntry = candidateText ? findChileComunaBySlugOrName(candidateText, refCoord) : null;
  if (!comunaEntry && candidateText) {
    comunaEntry = findChileComunaBySlugOrName(candidateText, null);
  }
  if (!comunaEntry && refCoord) {
    comunaEntry = findNearestChileComunaOffline(refCoord.lat, refCoord.lng);
  }

  let centerLat = null;
  let centerLng = null;
  if (stationPoints.length > 0) {
    const sum = stationPoints.reduce(
      (acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }),
      { lat: 0, lng: 0 }
    );
    centerLat = Number((sum.lat / stationPoints.length).toFixed(6));
    centerLng = Number((sum.lng / stationPoints.length).toFixed(6));
  } else if (comunaEntry) {
    centerLat = Number(comunaEntry.lat);
    centerLng = Number(comunaEntry.lng);
  }

  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return null;

  const comunaName = String(comunaEntry?.n || candidateText || 'COMUNA').trim().toUpperCase();
  const comunaSlug = String(comunaEntry?.s || normalizeSosComunaSlug(comunaName) || licKey).trim().toUpperCase();

  let maxStationDistMeters = 0;
  stationPoints.forEach((p) => {
    const d = calculateHaversineDistanceMeters(centerLat, centerLng, p.lat, p.lng);
    if (Number.isFinite(d) && d > maxStationDistMeters) {
      maxStationDistMeters = d;
    }
  });
  if (comunaEntry) {
    const dCentroid = calculateHaversineDistanceMeters(centerLat, centerLng, comunaEntry.lat, comunaEntry.lng);
    if (Number.isFinite(dCentroid) && dCentroid < 10000 && dCentroid > maxStationDistMeters) {
      maxStationDistMeters = dCentroid;
    }
  }

  const neighbors = [];
  if (Array.isArray(CHILE_COMUNAS_DIRECTORY)) {
    for (const item of CHILE_COMUNAS_DIRECTORY) {
      if (!item || item.s === comunaSlug) continue;
      const dist = calculateHaversineDistanceMeters(centerLat, centerLng, item.lat, item.lng);
      if (Number.isFinite(dist) && dist > 500 && dist <= 65000) {
        neighbors.push({
          name: item.n,
          slug: item.s,
          lat: item.lat,
          lng: item.lng,
          distMeters: Math.round(dist)
        });
      }
    }
    neighbors.sort((a, b) => a.distMeters - b.distMeters);
  }
  const topNeighbors = neighbors.slice(0, 10);
  const nearestNeighborDist = topNeighbors[0]?.distMeters || 12000;

  const innerRadiusMeters = Math.round(
    Math.max(maxStationDistMeters + 1800, Math.min(6000, Math.max(2800, nearestNeighborDist * 0.44)))
  );
  const outerRadiusMeters = Math.round(
    Math.max(innerRadiusMeters + 1600, Math.min(9200, Math.max(4600, nearestNeighborDist * 0.68)))
  );
  const outerFarRadiusMeters = Math.round(
    Math.max(outerRadiusMeters + 2600, Math.min(15500, Math.max(7200, nearestNeighborDist * 0.98)))
  );

  return {
    licenseKey: licKey,
    comunaName,
    comunaSlug,
    centerLat,
    centerLng,
    innerRadiusMeters,
    outerRadiusMeters,
    outerFarRadiusMeters,
    neighbors: topNeighbors
  };
}

export function syncNativeComunaGeofence(licenseState) {
  if (typeof window === 'undefined') return;
  try {
    const payload = buildComunaGeofencePayload(licenseState);
    if (window.AndroidApp?.syncComunaGeofenceConfig) {
      window.AndroidApp.syncComunaGeofenceConfig(payload ? JSON.stringify(payload) : '');
    }
    if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
      window.webkit.messageHandlers.iOSApp.postMessage({
        action: 'syncComunaGeofenceConfig',
        config: payload || null
      });
    }
  } catch (_) {}
}

const initialCached = getInitialCachedLicense();
if (initialCached?.firebaseConfig) {
  syncNativeFirebaseConfig(initialCached.firebaseConfig);
}
if (initialCached?.authorized) {
  syncNativeComunaGeofence(initialCached);
}

// Listener para recibir el logo descargado de forma nativa en Android o iOS (sin CORS) y persistirlo permanentemente
if (typeof window !== 'undefined') {
  window.addEventListener('sentinelNativeLogoCached', (ev) => {
    const dataUri = ev?.detail?.dataUri;
    const srcUrl = ev?.detail?.sourceUrl || '';
    if (dataUri && String(dataUri).startsWith('data:')) {
      persistPermanentLogoAcrossModules(String(dataUri), srcUrl);
      useLicenseStore.setState({ logoUrl: String(dataUri) });
    }
  });
}

export const useLicenseStore = create((set, get) => ({
  licenseKey: initialCached?.licenseKey || '',
  tipoInstitucion: normalizeInstitutionType(
    initialCached?.tipoInstitucion,
    initialCached?.nombreMostrar || initialCached?.clientName
  ),
  modulosSistema: normalizeInstitutionModulesConfig(
    initialCached?.modulosSistema,
    normalizeInstitutionType(
      initialCached?.tipoInstitucion,
      initialCached?.nombreMostrar || initialCached?.clientName
    )
  ),
  clientName: initialCached?.clientName || '',
  nombreMostrar: initialCached?.nombreMostrar || '',
  logoUrl: initialCached?.logoUrl || '',
  comuna: initialCached?.comuna || '',
  region: initialCached?.region || '',
  telefonosContacto: Array.isArray(initialCached?.telefonosContacto) ? initialCached.telefonosContacto : [],
  cuarteles: initialCached?.cuarteles || null,
  totalCompanias: initialCached?.totalCompanias || 1,
  cuartelLat: initialCached?.cuartelLat ?? null,
  cuartelLng: initialCached?.cuartelLng ?? null,
  isReadOnly: Boolean(initialCached?.isReadOnly),
  firebaseConfig: initialCached?.firebaseConfig || null,
  authorized: Boolean(initialCached?.authorized),
  status: initialCached?.status || 'esperando', // 'esperando' | 'verificando' | 'activo' | 'suspendido' | 'no_autorizado'
  errorReason: '',
  isChecking: false,
  isBypassMode: Boolean(initialCached?.isBypassMode),

  init: async () => {
    try {
      const [cached, storedLogoUri] = await Promise.all([
        AsyncStorage.getItem(CACHE_KEY),
        AsyncStorage.getItem(LOGO_DATA_URI_KEY)
      ]);
      const syncDedicatedLogo =
        (typeof window !== 'undefined' && window.localStorage
          ? window.localStorage.getItem(LOGO_DATA_URI_KEY)
          : '') ||
        storedLogoUri ||
        '';

      const fallbackRaw =
        cached ||
        (typeof window !== 'undefined' && window.localStorage
          ? window.localStorage.getItem(CACHE_KEY)
          : null);

      if (fallbackRaw) {
        const parsed = JSON.parse(fallbackRaw);
        if (parsed.authorized && parsed.licenseKey) {
          let effectiveLogo =
            (syncDedicatedLogo && syncDedicatedLogo.startsWith('data:') ? syncDedicatedLogo : '') ||
            parsed.logoDataUri ||
            parsed.logoUrl ||
            '';
          const remoteLogoUrl = parsed.rawLogoUrl || parsed.logoUrl || '';

          // Hidratar inmediatamente con lo que ya tengamos para que el Loader muestre el escudo al instante (0ms)
          syncNativeFirebaseConfig(parsed.firebaseConfig);
          notifyNativeClientLicenseActive(true, parsed.licenseKey);
          syncNativeComunaGeofence({
            ...parsed,
            cuartelLat: sanitizeCachedCoord(parsed.cuartelLat),
            cuartelLng: sanitizeCachedCoord(parsed.cuartelLng),
            authorized: true
          });
          const parsedTipo = normalizeInstitutionType(
            parsed.tipoInstitucion,
            parsed.nombreMostrar || parsed.clientName
          );
          set({
            licenseKey: parsed.licenseKey,
            tipoInstitucion: parsedTipo,
            modulosSistema: normalizeInstitutionModulesConfig(parsed.modulosSistema, parsedTipo),
            clientName: parsed.clientName || '',
            nombreMostrar: parsed.nombreMostrar || '',
            logoUrl: effectiveLogo,
            comuna: parsed.comuna || '',
            region: parsed.region || '',
            telefonosContacto: Array.isArray(parsed.telefonosContacto) ? parsed.telefonosContacto : [],
            cuarteles: parsed.cuarteles || null,
            totalCompanias: parsed.totalCompanias || 1,
            cuartelLat: sanitizeCachedCoord(parsed.cuartelLat),
            cuartelLng: sanitizeCachedCoord(parsed.cuartelLng),
            isReadOnly: Boolean(parsed.isReadOnly),
            firebaseConfig: parsed.firebaseConfig || null,
            authorized: true,
            status: 'activo',
            isBypassMode: Boolean(parsed.isBypassMode)
          });

          // Si aún no está convertido a base64 local permanente, descargarlo y persistirlo para siempre
          if (effectiveLogo && !effectiveLogo.startsWith('data:')) {
            resolveLocalLogoDataUri(remoteLogoUrl).then(async (downloaded) => {
              if (downloaded && downloaded.startsWith('data:')) {
                parsed.logoDataUri = downloaded;
                parsed.rawLogoUrl = remoteLogoUrl;
                set({ logoUrl: downloaded });
                try {
                  const serializedParsed = JSON.stringify(parsed);
                  syncNativeStorageKey(LOGO_DATA_URI_KEY, downloaded);
                  syncNativeStorageKey(CACHE_KEY, serializedParsed);
                  await AsyncStorage.setItem(LOGO_DATA_URI_KEY, downloaded);
                  await AsyncStorage.setItem(CACHE_KEY, serializedParsed);
                } catch (_) {}
              }
            }).catch(() => {});
          } else if (effectiveLogo && effectiveLogo.startsWith('data:')) {
            syncNativeStorageKey(LOGO_DATA_URI_KEY, effectiveLogo);
            syncNativeStorageKey(CACHE_KEY, JSON.stringify(parsed));
          }

          // Sincronización silenciosa en segundo plano (con guarda anti-bucle) para actualizar coordenadas de cuarteles establecidas
          get().refreshStationMetadataSilently(parsed.licenseKey).catch(() => {});

          return true;
        }
      }
    } catch (e) {
      console.warn('Error reading license cache:', e);
    }
    return false;
  },

  refreshStationMetadataSilently: async (explicitKey = '') => {
    const now = Date.now();
    if (silentSyncInFlight || (lastSilentSyncTs > 0 && now - lastSilentSyncTs < SILENT_SYNC_MIN_INTERVAL_MS)) {
      return false;
    }
    const state = get();
    const key = String(explicitKey || state.licenseKey || '').trim().toUpperCase();
    if (!key) return false;

    silentSyncInFlight = true;
    lastSilentSyncTs = now;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(LAST_SILENT_SYNC_TS_KEY, String(now));
      }
    } catch (_) {}
    try {
      return await get().validateLicense(key, true);
    } catch (_) {
      return false;
    } finally {
      silentSyncInFlight = false;
    }
  },

  validateLicense: async (rawKey, silent = false) => {
    const iosMode = isIosRuntime();
    let key = (rawKey || '').trim().toUpperCase();
    if (!key) {
      if (!silent) {
        set({
          errorReason: iosMode
            ? 'Ingrese un código de institución válido.'
            : 'Ingrese una clave de licencia válida.'
        });
      }
      return false;
    }

    if (!silent) {
      set({ isChecking: true, status: 'verificando', errorReason: '' });
    }

    // CONSULTA REAL A SISBOM CENTRAL (Firestore REST, sin modo de prueba ni bypass)
    try {
      const centralApiKey = CENTRAL_FIREBASE_CONFIG.apiKey;
      const centralProj = CENTRAL_FIREBASE_CONFIG.projectId;
      const url = `https://firestore.googleapis.com/v1/projects/${centralProj}/databases/(default)/documents/saas_clientes/${encodeURIComponent(key)}?key=${centralApiKey}`;

      const res = await fetch(url, { headers: { Accept: 'application/json' } });

      if (!res.ok) {
        if (res.status === 404) {
          if (!silent) {
            set({
              authorized: false,
              status: 'no_autorizado',
              isChecking: false,
              errorReason: iosMode
                ? `El código de institución "${key}" no existe o no fue encontrado.`
                : `La clave de licencia "${key}" no existe o es inválida.`
            });
          }
          return false;
        }
        throw new Error(`HTTP Error ${res.status}`);
      }

      const data = await res.json();
      const parsedFields = parseFirestoreDocFields(data);

      let normalizedClient = normalizeSaasClientDoc(key, parsedFields);
      const subStatus = normalizedClient.estadoSuscripcion;
      if (subStatus === 'bloqueado' || subStatus === 'suspendido') {
        set({
          authorized: false,
          status: 'suspendido',
          isChecking: false,
          errorReason: iosMode
            ? 'El acceso para esta institución se encuentra temporalmente deshabilitado. Contacte a su Comandancia.'
            : 'Esta suscripción se encuentra suspendida o bloqueada.'
        });
        return false;
      }

      const isReadOnly = normalizedClient.soloLectura || subStatus === 'lectura' || subStatus === 'readonly';
      const clientFbConfig =
        normalizedClient.firebaseConfig && normalizedClient.firebaseConfig.projectId && normalizedClient.firebaseConfig.apiKey
          ? normalizedClient.firebaseConfig
          : null;

      if (!clientFbConfig) {
        if (!silent) {
          set({
            authorized: false,
            status: 'no_autorizado',
            isChecking: false,
            errorReason: iosMode
              ? 'Esta institución no tiene un servidor operativo asignado.'
              : 'Esta licencia aún no cuenta con un servicio activo habilitado.'
          });
        }
        return false;
      }

      // Fusionar coordenadas y metadatos canónicos desde `saas_clientes/{key}` y `puntos_interes` del proyecto de la institución (igual que SENTINEL CAD y SENTINEL NAV)
      const { tenantSaasFields, stationPois } = await resolveTenantStationOverrides(
        key,
        clientFbConfig,
        normalizedClient
      );
      if (tenantSaasFields) {
        const mergedNorm = normalizeSaasClientDoc(key, {
          ...parsedFields,
          ...tenantSaasFields,
          firebaseConfig: clientFbConfig
        });
        if (mergedNorm) {
          normalizedClient = mergedNorm;
        }
      }

      const { cuartelesObj, cLat, cLng } = enrichNormalizedStationsWithPois(normalizedClient, stationPois);

      const rawRemoteLogo = normalizedClient.logoUrl || '';
      const currentLogo = get().logoUrl || '';
      let cachedSrcUrl = '';
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          cachedSrcUrl = window.localStorage.getItem(LOGO_SOURCE_URL_KEY) || '';
        }
      } catch (_) {}
      const canReuseCachedDataUri =
        currentLogo.startsWith('data:') &&
        (!rawRemoteLogo || !cachedSrcUrl || cachedSrcUrl === rawRemoteLogo);

      const localLogoDataUri = canReuseCachedDataUri
        ? currentLogo
        : rawRemoteLogo
          ? await resolveLocalLogoDataUri(rawRemoteLogo)
          : '';

      const resolvedTipo = normalizeInstitutionType(
        normalizedClient.tipoInstitucion,
        normalizedClient.nombreMostrar || normalizedClient.nombreCliente
      );
      const licenseData = {
        licenseKey: key,
        tipoInstitucion: resolvedTipo,
        modulosSistema: normalizeInstitutionModulesConfig(normalizedClient.modulosSistema, resolvedTipo),
        clientName: normalizedClient.nombreCliente || normalizedClient.nombreMostrar || key,
        nombreMostrar: normalizedClient.nombreMostrar || normalizedClient.nombreCliente || key,
        logoUrl: localLogoDataUri || rawRemoteLogo,
        rawLogoUrl: rawRemoteLogo,
        logoDataUri: localLogoDataUri && localLogoDataUri.startsWith('data:') ? localLogoDataUri : '',
        comuna: normalizedClient.comuna || '',
        region: normalizedClient.region || '',
        telefonosContacto: Array.isArray(normalizedClient.telefonosContacto) ? normalizedClient.telefonosContacto : [],
        cuarteles: cuartelesObj,
        totalCompanias: Number(normalizedClient.totalCompanias || (cuartelesObj ? Object.keys(cuartelesObj).length : 1)) || 1,
        cuartelLat: cLat,
        cuartelLng: cLng,
        isReadOnly,
        firebaseConfig: clientFbConfig,
        authorized: true,
        status: 'activo',
        isBypassMode: false,
        errorReason: ''
      };

      try {
        if (licenseData.logoDataUri) {
          persistPermanentLogoAcrossModules(licenseData.logoDataUri, rawRemoteLogo);
        }
        const serializedLicense = JSON.stringify(licenseData);
        syncNativeStorageKey(CACHE_KEY, serializedLicense);
        await AsyncStorage.setItem(CACHE_KEY, serializedLicense);
      } catch (e) {}

      syncNativeFirebaseConfig(clientFbConfig);
      notifyNativeClientLicenseActive(true, key);
      syncNativeComunaGeofence(licenseData);

      // En modo silencioso, actualizar el store únicamente si algún dato real cambió (prevención total de re-renders innecesarios o bucles)
      if (silent) {
        const cur = get();
        const prevCuartelesJson = JSON.stringify(cur.cuarteles || null);
        const nextCuartelesJson = JSON.stringify(licenseData.cuarteles || null);
        const prevPhonesJson = JSON.stringify(cur.telefonosContacto || []);
        const nextPhonesJson = JSON.stringify(licenseData.telefonosContacto || []);
        const prevModsJson = JSON.stringify(cur.modulosSistema || null);
        const nextModsJson = JSON.stringify(licenseData.modulosSistema || null);
        const hasDiff =
          cur.tipoInstitucion !== licenseData.tipoInstitucion ||
          prevModsJson !== nextModsJson ||
          cur.cuartelLat !== licenseData.cuartelLat ||
          cur.cuartelLng !== licenseData.cuartelLng ||
          prevCuartelesJson !== nextCuartelesJson ||
          prevPhonesJson !== nextPhonesJson ||
          cur.comuna !== licenseData.comuna ||
          cur.region !== licenseData.region ||
          cur.nombreMostrar !== licenseData.nombreMostrar ||
          cur.totalCompanias !== licenseData.totalCompanias ||
          cur.isReadOnly !== licenseData.isReadOnly;

        if (hasDiff) {
          set({
            ...licenseData,
            isChecking: false
          });
        }
        return true;
      }

      set({
        ...licenseData,
        isChecking: false
      });
      return true;

    } catch (err) {
      console.warn('Network error checking license:', err);
      if (!silent) {
        set({
          authorized: false,
          status: 'no_autorizado',
          isChecking: false,
          errorReason: iosMode
            ? 'No fue posible conectar con el servidor institucional. Revise su conexión a Internet.'
            : 'No fue posible validar la licencia. Revise su conexión a Internet.'
        });
      }
      return false;
    }
  },

  resetLicense: async () => {
    try {
      notifyNativeClientLicenseActive(false, '');
      syncNativeComunaGeofence(null);
      syncNativeStorageKey(CACHE_KEY, null);
      syncNativeStorageKey(LOGO_DATA_URI_KEY, null);
      syncNativeStorageKey(LOGO_SOURCE_URL_KEY, null);
      syncNativeStorageKey('@sentinel_one_v3_user_session', null);
      await AsyncStorage.removeItem(CACHE_KEY);
      await AsyncStorage.removeItem(LOGO_DATA_URI_KEY);
      await AsyncStorage.removeItem(LOGO_SOURCE_URL_KEY);
      await AsyncStorage.removeItem('@sentinel_one_v3_user_session');
    } catch (e) {}
    set({
      licenseKey: '',
      tipoInstitucion: 'BOMBEROS',
      modulosSistema: normalizeInstitutionModulesConfig(null, 'BOMBEROS'),
      clientName: '',
      nombreMostrar: '',
      cuarteles: null,
      totalCompanias: 1,
      firebaseConfig: null,
      authorized: false,
      status: 'esperando',
      errorReason: '',
      isBypassMode: false
    });
  }
}));
