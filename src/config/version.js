export const SENTINEL_ONE_VERSION = '3.3.10';
export const SENTINEL_ONE_VERSION_DISPLAY = `V.${SENTINEL_ONE_VERSION}`;

export function resolveRuntimeAppVersion() {
  try {
    if (typeof window !== 'undefined') {
      const nativeVer =
        window.__SENTINEL_APP_VERSION__ ||
        (typeof window.AndroidApp?.getAppVersionName === 'function'
          ? window.AndroidApp.getAppVersionName()
          : '');
      const cleanNative = String(nativeVer || '')
        .trim()
        .replace(/^[vV]\.?\s*/, '');
      if (/^\d+\.\d+\.\d+/.test(cleanNative)) {
        return cleanNative;
      }
    }
  } catch (_) {}
  return SENTINEL_ONE_VERSION;
}

export function resolveRuntimeAppPlatform() {
  try {
    if (typeof window !== 'undefined') {
      const nativePlat = String(window.__SENTINEL_PLATFORM__ || '')
        .trim()
        .toLowerCase();
      if (nativePlat === 'ios' || nativePlat === 'android') return nativePlat;
      if (window.webkit?.messageHandlers?.iOSApp) return 'ios';
      if (window.AndroidApp) return 'android';
    }
  } catch (_) {}
  return '';
}
