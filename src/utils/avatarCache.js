// ============================================================================
// CACHÉ PERSISTENTE DE FOTOS DE BOMBEROS EN SENTINEL ONE (RAM 0ms + Cache Storage)
// Evita re-descargar avatares cada vez que se entra a la pestaña Disponibles.
// ============================================================================

const AVATAR_CACHE_NAME = 'sentinel-one-avatars-v2';
const MAX_DECODED_RETENTION = 280;

// Nivel 1: Mapa síncrono en memoria RAM (remoteUrl -> blobUrl o remoteUrl ya precargado)
const memoryAvatarMap = new Map();
const inFlightMap = new Map();
const decodedImageRetentionMap = new Map();
const warmedUrlsSet = new Set();

export function normalizePhotoUri(foto) {
  if (!foto) return '';
  const str = String(foto).trim();
  if (!str || str === 'null' || str === 'undefined') return '';
  if (
    str.startsWith('http://') ||
    str.startsWith('https://') ||
    str.startsWith('data:image') ||
    str.startsWith('blob:') ||
    str.startsWith('/')
  ) {
    return str;
  }
  return `data:image/jpeg;base64,${str}`;
}

function retainDecodedImageInRam(src) {
  if (!src || typeof window === 'undefined' || typeof window.Image !== 'function') return;
  if (decodedImageRetentionMap.has(src)) return;
  try {
    if (decodedImageRetentionMap.size >= MAX_DECODED_RETENTION) {
      const oldestKey = decodedImageRetentionMap.keys().next().value;
      if (oldestKey) decodedImageRetentionMap.delete(oldestKey);
    }
    const img = new window.Image();
    img.decoding = 'async';
    img.src = src;
    decodedImageRetentionMap.set(src, img);
  } catch (_) {}
}

/**
 * Lectura síncrona (0ms) para renderizado instantáneo sin parpadeo al cambiar de pestaña.
 */
export function getCachedAvatarUriSync(rawFoto) {
  const normalized = normalizePhotoUri(rawFoto);
  if (!normalized) return '';
  if (normalized.startsWith('data:image') || normalized.startsWith('blob:') || normalized.startsWith('/')) {
    return normalized;
  }
  return memoryAvatarMap.get(normalized) || '';
}

/**
 * Descarga una sola vez la imagen, la persiste en Cache Storage del dispositivo y
 * mantiene su ObjectURL + bitmap decodificado en RAM durante toda la sesión.
 */
export async function resolveAndCacheAvatarUri(rawFoto) {
  const normalized = normalizePhotoUri(rawFoto);
  if (!normalized) return '';
  if (normalized.startsWith('data:image') || normalized.startsWith('blob:') || normalized.startsWith('/')) {
    return normalized;
  }

  const memHit = memoryAvatarMap.get(normalized);
  if (memHit) return memHit;

  const existingPromise = inFlightMap.get(normalized);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const hasCacheApi =
      typeof window !== 'undefined' &&
      typeof window.caches !== 'undefined' &&
      typeof window.URL?.createObjectURL === 'function';

    if (hasCacheApi) {
      try {
        const cache = await window.caches.open(AVATAR_CACHE_NAME);
        const cachedResp = await cache.match(normalized);
        if (cachedResp && cachedResp.ok) {
          const blob = await cachedResp.blob();
          if (blob && blob.size > 64) {
            const objUrl = window.URL.createObjectURL(blob);
            memoryAvatarMap.set(normalized, objUrl);
            retainDecodedImageInRam(objUrl);
            return objUrl;
          }
        }

        const netResp = await fetch(normalized, { mode: 'cors', credentials: 'omit' });
        if (netResp && netResp.ok) {
          const cloned = netResp.clone();
          const blob = await netResp.blob();
          if (blob && blob.size > 64) {
            cache.put(normalized, cloned).catch(() => {});
            const objUrl = window.URL.createObjectURL(blob);
            memoryAvatarMap.set(normalized, objUrl);
            retainDecodedImageInRam(objUrl);
            return objUrl;
          }
        }
      } catch (_) {
        // Si el servidor externo no envía cabeceras CORS a fetch(), usar precarga directa <img>
        // (en Android WebView es interceptada igualmente en disco por MainActivity.kt sentinel_avatar_cache).
      }
    }

    memoryAvatarMap.set(normalized, normalized);
    retainDecodedImageInRam(normalized);
    return normalized;
  })().finally(() => {
    inFlightMap.delete(normalized);
  });

  inFlightMap.set(normalized, task);
  return task;
}

/**
 * Precarga en segundo plano (en lotes pequeños de 4) las fotografías de la dotación activa
 * para que al entrar a Disponibles ya estén 100% descargadas en el dispositivo.
 */
export async function warmUpFirefighterAvatars(firefightersList = [], institutionalLogoUrl = '') {
  const candidates = [];
  if (institutionalLogoUrl) {
    const cleanLogo = normalizePhotoUri(institutionalLogoUrl);
    if (cleanLogo && !warmedUrlsSet.has(cleanLogo)) {
      warmedUrlsSet.add(cleanLogo);
      candidates.push(cleanLogo);
    }
  }

  if (Array.isArray(firefightersList)) {
    for (let i = 0; i < firefightersList.length; i += 1) {
      const f = firefightersList[i];
      if (!f || f.activo === false) continue;
      const uri = normalizePhotoUri(f.foto);
      if (uri && uri.startsWith('http') && !warmedUrlsSet.has(uri)) {
        warmedUrlsSet.add(uri);
        candidates.push(uri);
      }
    }
  }

  if (candidates.length === 0) return;

  const BATCH_SIZE = 4;
  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const slice = candidates.slice(i, i + BATCH_SIZE);
    await Promise.all(slice.map((u) => resolveAndCacheAvatarUri(u).catch(() => {})));
  }
}
