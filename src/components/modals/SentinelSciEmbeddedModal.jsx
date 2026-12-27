import React, { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useAuthStore } from '../../store/useAuthStore';
import { useLicenseStore } from '../../store/useLicenseStore';
import { useDispatchStore } from '../../store/useDispatchStore';
import {
  isCanonicalCommander,
  hasSciSystemAccess,
  hasAdminModeFlag,
  formatShortPersonName
} from '../../shared/sentinelCore';

function syncSciSessionBridge(activeUser) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const lic = useLicenseStore.getState();
    const fbConfig = lic.firebaseConfig || null;
    const key = String(lic.licenseKey || '').trim().toUpperCase();
    if (!key || !fbConfig) return;

    const fullName = String(
      activeUser?.nombreBombero || activeUser?.nombreCompleto || activeUser?.nombre || 'OFICIAL SCI'
    )
      .trim()
      .toUpperCase();
    const idReg = String(activeUser?.idRegistro || activeUser?.id || '').trim();
    const idRad = String(activeUser?.idRadial || '').trim();

    const navLicensePayload = {
      authorized: true,
      licenseKey: key,
      clientName: lic.clientName || '',
      nombreMostrar: lic.nombreMostrar || lic.clientName || '',
      logoUrl: lic.logoUrl || '',
      comuna: lic.comuna || '',
      region: lic.region || '',
      cuartelLat: lic.cuartelLat ?? null,
      cuartelLng: lic.cuartelLng ?? null,
      cuarteles: lic.cuarteles || {},
      companias: lic.cuarteles || {},
      totalCompanias: lic.totalCompanias || 1,
      firebaseConfig: fbConfig,
      cachedAt: Date.now()
    };

    window.localStorage.setItem('sentinel_nav_v3_license_cache', JSON.stringify(navLicensePayload));
    window.localStorage.setItem('saas_license_key', key);
    window.localStorage.setItem('saas_firebase_config', JSON.stringify(fbConfig));
    window.localStorage.setItem('firebaseConfig', JSON.stringify(fbConfig));

    const sanitizedUser = {
      ...activeUser,
      id: idReg,
      idRegistro: idReg,
      idRadial: idRad,
      nombre: fullName,
      nombreCorto: formatShortPersonName(fullName),
      nombreBombero: fullName,
      nombreCompleto: fullName,
      cargo: activeUser?.cargo || 'OFICIAL SCI',
      compania: activeUser?.compania ?? 1,
      accesoSci: hasSciSystemAccess(activeUser),
      modoAdmin: hasAdminModeFlag(activeUser),
      esComandante: isCanonicalCommander(activeUser)
    };
    delete sanitizedUser.contrasena;
    delete sanitizedUser.password;

    window.localStorage.setItem('sentinel_sci_v3_embedded_user', JSON.stringify(sanitizedUser));
  } catch (_) {}
}

function resolveHostSafeInsets() {
  if (typeof window === 'undefined') return { top: 0, bottom: 0 };
  const nativeInsets = window.__SENTINEL_SAFE_INSETS__;
  if (nativeInsets && typeof nativeInsets === 'object') {
    return {
      top: Number(nativeInsets.top) || 0,
      bottom: Number(nativeInsets.bottom) || 0
    };
  }
  const isIos = Boolean(
    window.webkit?.messageHandlers?.iOSApp || window.__SENTINEL_PLATFORM__ === 'ios'
  );
  if (isIos) {
    return { top: 47, bottom: 20 };
  }
  return { top: 38, bottom: 16 };
}

export const SentinelSciEmbeddedModal = ({ visible, serviceId = '', onClose }) => {
  const { user, isDarkMode, isPinkMode } = useAuthStore();
  const { licenseKey } = useLicenseStore();
  const { firefightersList } = useDispatchStore();

  const resolvedTheme = isPinkMode ? 'pink' : isDarkMode === false ? 'light' : 'dark';
  const modalBackdropBg =
    resolvedTheme === 'pink' ? '#1D0617' : resolvedTheme === 'light' ? '#F8FAFC' : '#060911';

  const iframeRef = useRef(null);
  const [hasMountedOnce, setHasMountedOnce] = useState(false);
  const [isEntered, setIsEntered] = useState(false);
  const [isVisibleOnDom, setIsVisibleOnDom] = useState(false);
  const hideTimerRef = useRef(null);

  const initialServiceIdRef = useRef(String(serviceId || '').trim());
  const sessionSignature = `${String(licenseKey || '').trim().toUpperCase()}:${String(
    user?.idRegistro || user?.id || ''
  ).trim()}`;

  const pushInsetsAndStateToIframe = (activeFlag, explicitServiceId = serviceId) => {
    try {
      const cw = iframeRef.current?.contentWindow;
      const cd = iframeRef.current?.contentDocument;
      const insets = resolveHostSafeInsets();
      if (cd?.documentElement) {
        cd.documentElement.style.setProperty('--sentinel-safe-top', `${insets.top}px`);
        cd.documentElement.style.setProperty('--sentinel-safe-bottom', `${insets.bottom}px`);
      }
      if (cw) {
        cw.postMessage({ type: 'SENTINEL_SAFE_INSETS', ...insets }, '*');
        cw.postMessage({ type: 'SENTINEL_EMBEDDED_ACTIVE', active: Boolean(activeFlag) }, '*');
        cw.postMessage(
          {
            type: 'SENTINEL_THEME_CHANGE',
            theme: resolvedTheme,
            isDarkMode: isDarkMode !== false,
            isPinkMode: Boolean(isPinkMode)
          },
          '*'
        );
        if (activeFlag) {
          cw.postMessage(
            {
              type: 'SENTINEL_OPEN_SCI_SERVICE',
              serviceId: String(explicitServiceId || '').trim()
            },
            '*'
          );
        }
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (!hasMountedOnce) return;
    pushInsetsAndStateToIframe(visible, serviceId);
  }, [resolvedTheme, isDarkMode, isPinkMode, hasMountedOnce, serviceId]);

  useEffect(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (visible) {
      const myIdReg = String(user?.idRegistro || '').trim();
      const liveUser =
        (myIdReg &&
          Array.isArray(firefightersList) &&
          firefightersList.find((p) => String(p.idRegistro).trim() === myIdReg)) ||
        user;

      syncSciSessionBridge(liveUser || user);
      setIsVisibleOnDom(true);
      if (!hasMountedOnce) {
        initialServiceIdRef.current = String(serviceId || '').trim();
        setHasMountedOnce(true);
      } else {
        pushInsetsAndStateToIframe(true, serviceId);
      }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => setIsEntered(true));
        });
      } else {
        setTimeout(() => setIsEntered(true), 16);
      }
    } else if (hasMountedOnce) {
      setIsEntered(false);
      pushInsetsAndStateToIframe(false);
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        setIsVisibleOnDom(false);
      }, 250);
    }
    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [visible, hasMountedOnce, sessionSignature]);

  useEffect(() => {
    if (!visible || typeof window === 'undefined') return undefined;

    window.__SENTINEL_CLOSE_EMBEDDED_SCI__ = () => {
      if (onClose) onClose();
    };

    const onMsg = (ev) => {
      const msg = ev?.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'SENTINEL_SCI_ACTIVATED' && msg.serviceId) {
        const svcKey = String(msg.serviceId).trim();
        if (svcKey) {
          useDispatchStore.setState((s) => ({
            localSciIncidentsMap: {
              ...(s.localSciIncidentsMap || {}),
              [svcKey]: {
                ...(s.localSciIncidentsMap?.[svcKey] || {}),
                ...(msg.sciDoc && typeof msg.sciDoc === 'object' ? msg.sciDoc : {}),
                idServicio: svcKey,
                activo: true
              }
            }
          }));
        }
      }
      if (msg.type === 'SENTINEL_SCI_DEACTIVATED' && msg.serviceId) {
        const svcKey = String(msg.serviceId).trim();
        if (svcKey) {
          useDispatchStore.setState((s) => {
            const nextMap = { ...(s.localSciIncidentsMap || {}) };
            delete nextMap[svcKey];
            return { localSciIncidentsMap: nextMap };
          });
        }
      }
      if (msg.type === 'SENTINEL_CLOSE_EMBEDDED_SCI') {
        if (onClose) onClose();
      }
    };

    const onNativeBack = (ev) => {
      if (ev?.stopImmediatePropagation) ev.stopImmediatePropagation();
      if (onClose) onClose();
    };

    window.addEventListener('message', onMsg);
    window.addEventListener('sentinelBackButton', onNativeBack, true);

    return () => {
      delete window.__SENTINEL_CLOSE_EMBEDDED_SCI__;
      window.removeEventListener('message', onMsg);
      window.removeEventListener('sentinelBackButton', onNativeBack, true);
    };
  }, [visible, onClose]);

  if (!hasMountedOnce || Platform.OS !== 'web') return null;

  const bootServiceId = initialServiceIdRef.current;
  const iframeSrc = `./nav/index.html?mode=sci&embedded=1&theme=${encodeURIComponent(resolvedTheme)}${
    bootServiceId ? `&serviceId=${encodeURIComponent(bootServiceId)}` : ''
  }`;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        zIndex: 9999,
        backgroundColor: modalBackdropBg,
        opacity: isEntered ? 1 : 0,
        transform: isEntered ? 'none' : 'scale(0.975) translateY(12px)',
        visibility: visible || isVisibleOnDom ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        transition: 'opacity 240ms cubic-bezier(0.22, 1, 0.36, 1), transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
        willChange: isEntered ? 'auto' : 'opacity, transform',
        overflow: 'hidden'
      }}
    >
      <iframe
        key={sessionSignature}
        ref={iframeRef}
        src={iframeSrc}
        title="SENTINEL SCI"
        onLoad={() => pushInsetsAndStateToIframe(visible, serviceId)}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          margin: 0,
          padding: 0,
          backgroundColor: modalBackdropBg,
          display: 'block'
        }}
        allow="geolocation; clipboard-read; clipboard-write"
      />
    </div>
  );
};
