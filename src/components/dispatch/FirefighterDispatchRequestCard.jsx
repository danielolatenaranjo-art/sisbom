import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Image,
  ScrollView,
  Platform
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Flame,
  MapPin,
  Camera,
  Image as ImageIcon,
  Send,
  X,
  Check,
  CheckCircle2,
  Crosshair,
  Radio,
  Layers,
  Phone,
  AlertTriangle
} from 'lucide-react-native';
import { useAuthStore } from '../../store/useAuthStore';
import { useLicenseStore } from '../../store/useLicenseStore';
import {
  useOneDispatchRequestStore,
  FIREFIGHTER_DISPATCH_REQUEST_KEYS,
  FIREFIGHTER_SPECIAL_REQUEST_KEYS
} from '../../store/useOneDispatchRequestStore';
import { SentinelSlideButton } from '../common/SentinelSlideButton';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';
import { SentinelNavZoomControls } from '../common/SentinelNavZoomControls';
import { GeminiLiveRing } from '../common/GeminiLiveRing';
import {
  FoldSendButton,
  StarBorder,
  triggerClickSpark
} from '../reactbits/ReactBitsKit';

const DEFAULT_FALLBACK_GEO = { lat: -34.6367, lng: -71.1203 };

function buildGoogleInteractiveMapHtml({
  centerLat,
  centerLng,
  userLat,
  userLng,
  hasUserDot,
  layer = 'hybrid',
  interactive = true,
  mapBgColor = '#060911',
  messageType = 'SENTINEL_ONE_REQ_MAP_PICK'
}) {
  const isSat = layer !== 'streets';
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: ${mapBgColor}; overflow: hidden; user-select: none; -webkit-user-select: none; }
    .leaflet-control-attribution, .leaflet-control-zoom { display: none !important; }
    .inc-pin {
      width: 32px; height: 32px; border-radius: 9999px;
      background: #dc2626; border: 3.5px solid #ffffff;
      box-shadow: 0 0 20px rgba(239,68,68,0.95);
      display: flex; align-items: center; justify-content: center;
    }
    .inc-pin-dot { width: 9px; height: 9px; border-radius: 9999px; background: #ffffff; }
    .gps-dot {
      width: 15px; height: 15px; border-radius: 9999px;
      background: #38bdf8; border: 2.5px solid #ffffff;
      box-shadow: 0 0 14px rgba(56,189,248,0.95);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var isSat = ${isSat ? 'true' : 'false'};
    var interactive = ${interactive ? 'true' : 'false'};
    var cLat = ${Number(centerLat)};
    var cLng = ${Number(centerLng)};
    var hasUser = ${hasUserDot ? 'true' : 'false'};
    var uLat = ${Number(userLat || 0)};
    var uLng = ${Number(userLng || 0)};

    var map = L.map('map', {
      zoomControl: false,
      attributionControl: false,
      dragging: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      touchZoom: interactive
    }).setView([cLat, cLng], 17);

    var satUrl = 'https://mt{s}.google.com/vt/lyrs=y&hl=es&x={x}&y={y}&z={z}';
    var streetsUrl = 'https://mt{s}.google.com/vt/lyrs=m&hl=es&x={x}&y={y}&z={z}';
    var baseTileLayer = L.tileLayer(isSat ? satUrl : streetsUrl, { maxZoom: 21, subdomains: ['0', '1', '2', '3'] }).addTo(map);

    var gpsIcon = L.divIcon({ className: '', html: '<div class="gps-dot"></div>', iconSize: [15, 15], iconAnchor: [7, 7] });
    var userMarker = hasUser
      ? L.marker([uLat, uLng], { icon: gpsIcon, interactive: false }).addTo(map)
      : null;

    var pinIcon = L.divIcon({ className: '', html: '<div class="inc-pin"><div class="inc-pin-dot"></div></div>', iconSize: [32, 32], iconAnchor: [16, 16] });
    var marker = L.marker([cLat, cLng], { icon: pinIcon, draggable: interactive, interactive: interactive }).addTo(map);

    function emitPick(lat, lng) {
      try {
        window.parent.postMessage({ type: '${messageType}', lat: lat, lng: lng }, '*');
      } catch (e) {}
    }

    if (interactive) {
      marker.on('dragend', function(ev) {
        var p = ev.target.getLatLng();
        emitPick(p.lat, p.lng);
      });
      map.on('click', function(ev) {
        marker.setLatLng(ev.latlng);
        emitPick(ev.latlng.lat, ev.latlng.lng);
      });
      window.addEventListener('message', function(ev) {
        try {
          var d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          if (!d || d.type !== 'SENTINEL_ONE_REQ_MAP_ACTION') return;
          map.invalidateSize();
          if (d.action === 'ZOOM_IN') {
            map.zoomIn();
          } else if (d.action === 'ZOOM_OUT') {
            map.zoomOut();
          } else if (d.action === 'SET_LAYER') {
            var nextSat = d.layer !== 'streets';
            baseTileLayer.setUrl(nextSat ? satUrl : streetsUrl);
          } else if (d.action === 'SET_PIN' && isFinite(Number(d.lat)) && isFinite(Number(d.lng))) {
            var nLat = Number(d.lat);
            var nLng = Number(d.lng);
            marker.setLatLng([nLat, nLng]);
            if (d.isUserGps) {
              if (userMarker) userMarker.setLatLng([nLat, nLng]);
              else userMarker = L.marker([nLat, nLng], { icon: gpsIcon, interactive: false }).addTo(map);
            }
            if (d.pan !== false) {
              map.panTo([nLat, nLng]);
            }
          }
        } catch (err) {}
      });
    }
  </script>
</body>
</html>`;
}

export const FirefighterDispatchRequestCard = ({
  isDarkMode = true,
  isPinkMode = false,
  glassSurfaceBg = 'rgba(15, 23, 42, 0.56)',
  glassSurfaceBorder = 'rgba(255, 255, 255, 0.14)',
  onModalOpenChange
}) => {
  const isWeb = Platform.OS === 'web' || typeof document !== 'undefined';
  const { user } = useAuthStore();
  const { cuartelLat, cuartelLng, cuarteles } = useLicenseStore();
  const {
    activeReport,
    currentCoords,
    detectedComunaContext,
    isTrackingRtdb,
    isSubmittingReport,
    isUploadingPhotos,
    feedbackBanner,
    requestSingleGpsFix,
    evaluateDispatchComunaForCoords,
    startFirefighterRequestSync,
    stopFirefighterRequestSync,
    submitFirefighterDispatchRequest,
    appendPhotosToActiveRequest,
    finishActiveRequestTracking
  } = useOneDispatchRequestStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [selectedKeyCode, setSelectedKeyCode] = useState('');
  const [locationMode, setLocationMode] = useState('GPS'); // 'GPS' | 'MAP'
  const [incidentCoords, setIncidentCoords] = useState(null);
  const [mapPinComunaContext, setMapPinComunaContext] = useState(null);
  const [mapLayer, setMapLayer] = useState('hybrid'); // 'hybrid' | 'streets'
  const [detalle, setDetalle] = useState('');
  const [photos, setPhotos] = useState([]); // [{ file, previewUrl }]
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);

  const camInputRef = useRef(null);
  const galInputRef = useRef(null);
  const activeCamInputRef = useRef(null);
  const pickerIframeRef = useRef(null);

  const postPickerMapAction = (payload) => {
    try {
      const win = pickerIframeRef.current?.contentWindow;
      if (win) {
        win.postMessage({ type: 'SENTINEL_ONE_REQ_MAP_ACTION', ...payload }, '*');
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (user?.idRegistro || user?.idRadial) {
      startFirefighterRequestSync(user);
    }
    return () => {
      stopFirefighterRequestSync();
    };
  }, [user?.idRegistro, user?.idRadial]);

  useEffect(() => {
    if (typeof onModalOpenChange === 'function') {
      onModalOpenChange(Boolean(menuOpen || mapModalOpen));
    }
  }, [menuOpen, mapModalOpen]);

  useEffect(() => {
    if (!isWeb || typeof window === 'undefined') return undefined;
    const onMsg = (ev) => {
      const d = ev?.data;
      if (!d || typeof d !== 'object') return;
      if (
        d.type === 'SENTINEL_ONE_REQ_MAP_PICK' &&
        Number.isFinite(Number(d.lat)) &&
        Number.isFinite(Number(d.lng))
      ) {
        setLocationMode('MAP');
        setIncidentCoords({ lat: Number(d.lat), lng: Number(d.lng), accuracy: 8 });
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [isWeb]);

  useEffect(() => {
    if (locationMode !== 'MAP' || !incidentCoords?.lat || !incidentCoords?.lng) {
      setMapPinComunaContext(null);
      return undefined;
    }
    let cancelled = false;
    evaluateDispatchComunaForCoords(incidentCoords, { updateCurrentContext: false })
      .then((ctx) => {
        if (!cancelled) setMapPinComunaContext(ctx);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [locationMode, incidentCoords?.lat, incidentCoords?.lng, evaluateDispatchComunaForCoords]);

  const effectiveTargetComunaCtx =
    locationMode === 'MAP' && mapPinComunaContext
      ? mapPinComunaContext
      : detectedComunaContext;
  const isTargetRoamingSentinel = effectiveTargetComunaCtx?.status === 'ROAMING_SENTINEL';
  const isTargetOutsideCoverage = effectiveTargetComunaCtx?.status === 'OUTSIDE_COVERAGE';

  const handleOpenExternalPhone = (telHref) => {
    if (!telHref || typeof window === 'undefined') return;
    try {
      if (window.AndroidApp?.openExternalUrl) {
        window.AndroidApp.openExternalUrl(telHref);
        return;
      }
      if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
        window.webkit.messageHandlers.iOSApp.postMessage({
          action: 'openExternalUrl',
          url: telHref
        });
        return;
      }
    } catch (_) {}
    window.location.href = telHref;
  };

  const allKeysCatalog = useMemo(
    () => [...FIREFIGHTER_DISPATCH_REQUEST_KEYS, ...FIREFIGHTER_SPECIAL_REQUEST_KEYS],
    []
  );

  const selectedKeyObj = useMemo(
    () => allKeysCatalog.find((k) => k.key === selectedKeyCode) || null,
    [allKeysCatalog, selectedKeyCode]
  );

  const fallbackCenter = useMemo(() => {
    if (incidentCoords?.lat && incidentCoords?.lng) return incidentCoords;
    if (currentCoords?.lat && currentCoords?.lng) return currentCoords;
    const cLat = Number(cuartelLat || cuarteles?.[0]?.lat || 0);
    const cLng = Number(cuartelLng || cuarteles?.[0]?.lng || 0);
    if (Math.abs(cLat) > 0.1 && Math.abs(cLng) > 0.1) {
      return { lat: cLat, lng: cLng };
    }
    return DEFAULT_FALLBACK_GEO;
  }, [incidentCoords, currentCoords, cuartelLat, cuartelLng, cuarteles]);

  const triggerHaptic = (type = 'medium') => {
    try {
      if (Platform.OS !== 'web') {
        if (type === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(type === 'success' ? 40 : 20);
      }
    } catch (_) {}
  };

  const handleOpenRequestMenuBySlide = () => {
    setSelectedKeyCode('');
    setDetalle('');
    setLocationMode('GPS');
    setIncidentCoords(currentCoords || null);
    requestSingleGpsFix().then((fix) => {
      if (fix) {
        setIncidentCoords((prev) => prev || fix);
      }
    });
    setMenuOpen(true);
  };

  const handleCloseMenu = () => {
    setMapModalOpen(false);
    setMenuOpen(false);
    setSelectedKeyCode('');
    setDetalle('');
    photos.forEach((p) => {
      try {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      } catch (_) {}
    });
    setPhotos([]);
  };

  const handleAddFiles = (fileList) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).slice(0, Math.max(0, 3 - photos.length));
    const mapped = incoming.map((file) => ({
      file,
      previewUrl: URL.createObjectURL(file)
    }));
    setPhotos((prev) => [...prev, ...mapped].slice(0, 3));
  };

  const handleRemovePhoto = (idx) => {
    setPhotos((prev) => {
      const target = prev[idx];
      if (target?.previewUrl) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch (_) {}
      }
      return prev.filter((_, i) => i !== idx);
    });
  };

  const handleSubmit = async () => {
    if (!selectedKeyObj || isSubmittingReport) return;
    triggerHaptic('success');
    const res = await submitFirefighterDispatchRequest({
      user,
      selectedKeyObj,
      detalle,
      enElLugar: locationMode === 'GPS',
      geoIncidente:
        locationMode === 'MAP' && incidentCoords
          ? incidentCoords
          : currentCoords || incidentCoords,
      photoFiles: photos.map((p) => p.file)
    });
    if (res?.success) {
      handleCloseMenu();
    }
  };

  const reqTheme = useMemo(() => {
    if (isPinkMode) {
      return {
        overlayBg: 'rgba(29, 6, 23, 0.86)',
        mapShellBg: '#1D0617',
        mapBarBg: 'rgba(42, 8, 30, 0.94)',
        divider: 'rgba(244, 114, 182, 0.34)',
        titleText: '#FDF2F8',
        subtitleIdle: '#F9A8D4',
        subtitleSelected: '#34D399',
        cancelBg: 'rgba(88, 18, 62, 0.72)',
        cancelBorder: 'rgba(244, 114, 182, 0.48)',
        cancelText: '#FDF2F8',
        cancelIcon: '#F9A8D4',
        keyBg: 'rgba(88, 18, 62, 0.56)',
        keyBorder: 'rgba(244, 114, 182, 0.38)',
        keyCode: '#FDF2F8',
        keyDesc: '#FBCFE8',
        keySelBg: '#DB2777',
        keySelBorder: '#FBCFE8',
        keySelDesc: '#FCE7F3',
        specialAmberBg: 'rgba(120, 53, 15, 0.52)',
        specialAmberBorder: '#F59E0B',
        specialAmberText: '#FDE68A',
        specialRedBg: 'rgba(136, 19, 55, 0.58)',
        specialRedBorder: '#FB7185',
        specialRedText: '#FECDD3',
        specialRedSelBg: '#E11D48',
        photoCountText: '#6EE7B7',
        photoThumbBorder: 'rgba(244, 114, 182, 0.45)',
        locIdleBg: 'rgba(12, 74, 110, 0.62)',
        locIdleBorder: 'rgba(56, 189, 248, 0.52)',
        locIdleIcon: '#7DD3FC',
        locIdleText: '#F8FAFC',
        locActiveBg: 'rgba(120, 53, 15, 0.84)',
        locActiveBorder: '#FBBF24',
        locActiveIcon: '#FDE68A',
        locActiveText: '#FFFFFF',
        actionBg: 'rgba(88, 18, 62, 0.58)',
        actionBorder: 'rgba(244, 114, 182, 0.38)',
        actionText: '#FDF2F8',
        cameraIcon: '#F472B6',
        galleryIcon: '#38BDF8',
        inputBg: 'rgba(58, 12, 42, 0.68)',
        inputBorder: 'rgba(244, 114, 182, 0.38)',
        inputText: '#FDF2F8',
        inputPlaceholder: 'rgba(249, 168, 212, 0.72)',
        submitIdleBg: 'rgba(68, 16, 48, 0.64)',
        submitIdleBorder: 'rgba(244, 114, 182, 0.28)',
        submitIdleText: '#F9A8D4',
        submitActiveBg: '#DB2777',
        submitActiveBorder: 'rgba(251, 207, 232, 0.78)',
        mapPillIdleBg: 'rgba(42, 8, 30, 0.88)',
        mapPillIdleBorder: 'rgba(244, 114, 182, 0.40)',
        mapPillIdleText: '#FDF2F8',
        mapCloseBg: 'rgba(88, 18, 62, 0.78)',
        mapCloseBorder: 'rgba(244, 114, 182, 0.42)',
        mapCloseText: '#FDF2F8',
        activeCardBg: 'rgba(58, 12, 42, 0.74)',
        activeCardDispatchedBg: 'rgba(6, 120, 62, 0.84)',
        activeInnerBg: 'rgba(42, 8, 30, 0.62)',
        activeInnerBorder: 'rgba(244, 114, 182, 0.26)',
        activeSecondaryBtnBg: 'rgba(88, 18, 62, 0.68)',
        activeSecondaryBtnBorder: 'rgba(244, 114, 182, 0.36)',
        activeSecondaryBtnText: '#FDF2F8'
      };
    }

    if (isDarkMode) {
      return {
        overlayBg: 'rgba(10, 15, 26, 0.86)',
        mapShellBg: '#060911',
        mapBarBg: 'rgba(10, 15, 26, 0.95)',
        divider: 'rgba(255, 255, 255, 0.10)',
        titleText: '#F8FAFC',
        subtitleIdle: '#94A3B8',
        subtitleSelected: '#34D399',
        cancelBg: 'rgba(239, 68, 68, 0.16)',
        cancelBorder: 'rgba(248, 113, 113, 0.38)',
        cancelText: '#FECACA',
        cancelIcon: '#F87171',
        keyBg: 'rgba(30, 41, 59, 0.68)',
        keyBorder: 'rgba(148, 163, 184, 0.22)',
        keyCode: '#FFFFFF',
        keyDesc: '#94A3B8',
        keySelBg: '#DC2626',
        keySelBorder: '#FCA5A5',
        keySelDesc: '#FEE2E2',
        specialAmberBg: 'rgba(217, 119, 6, 0.22)',
        specialAmberBorder: '#F59E0B',
        specialAmberText: '#FDE68A',
        specialRedBg: 'rgba(220, 38, 38, 0.24)',
        specialRedBorder: '#EF4444',
        specialRedText: '#FECACA',
        specialRedSelBg: '#DC2626',
        photoCountText: '#6EE7B7',
        photoThumbBorder: 'rgba(255, 255, 255, 0.28)',
        locIdleBg: 'rgba(12, 74, 110, 0.68)',
        locIdleBorder: 'rgba(56, 189, 248, 0.50)',
        locIdleIcon: '#7DD3FC',
        locIdleText: '#F8FAFC',
        locActiveBg: 'rgba(120, 53, 15, 0.84)',
        locActiveBorder: '#FBBF24',
        locActiveIcon: '#FDE68A',
        locActiveText: '#FFFFFF',
        actionBg: 'rgba(30, 41, 59, 0.72)',
        actionBorder: 'rgba(148, 163, 184, 0.22)',
        actionText: '#F8FAFC',
        cameraIcon: '#F87171',
        galleryIcon: '#38BDF8',
        inputBg: 'rgba(15, 23, 42, 0.76)',
        inputBorder: 'rgba(148, 163, 184, 0.24)',
        inputText: '#F8FAFC',
        inputPlaceholder: '#94A3B8',
        submitIdleBg: 'rgba(30, 41, 59, 0.82)',
        submitIdleBorder: 'rgba(148, 163, 184, 0.20)',
        submitIdleText: '#94A3B8',
        submitActiveBg: '#DC2626',
        submitActiveBorder: 'rgba(254, 202, 202, 0.70)',
        mapPillIdleBg: 'rgba(15, 23, 42, 0.88)',
        mapPillIdleBorder: 'rgba(255, 255, 255, 0.22)',
        mapPillIdleText: '#FFFFFF',
        mapCloseBg: '#1E293B',
        mapCloseBorder: 'rgba(255, 255, 255, 0.20)',
        mapCloseText: '#FFFFFF',
        activeCardBg: 'rgba(14, 18, 30, 0.76)',
        activeCardDispatchedBg: 'rgba(14, 58, 26, 0.74)',
        activeInnerBg: 'rgba(2, 6, 23, 0.58)',
        activeInnerBorder: 'rgba(255, 255, 255, 0.10)',
        activeSecondaryBtnBg: 'rgba(30, 41, 59, 0.85)',
        activeSecondaryBtnBorder: 'rgba(255, 255, 255, 0.15)',
        activeSecondaryBtnText: '#E2E8F0'
      };
    }

    // Modo Claro (!isDarkMode && !isPinkMode)
    return {
      overlayBg: 'rgba(248, 250, 252, 0.88)',
      mapShellBg: '#F1F5F9',
      mapBarBg: 'rgba(248, 250, 252, 0.96)',
      divider: 'rgba(15, 23, 42, 0.12)',
      titleText: '#0F172A',
      subtitleIdle: '#475569',
      subtitleSelected: '#059669',
      cancelBg: 'rgba(254, 226, 226, 0.92)',
      cancelBorder: 'rgba(220, 38, 38, 0.35)',
      cancelText: '#991B1B',
      cancelIcon: '#DC2626',
      keyBg: 'rgba(255, 255, 255, 0.88)',
      keyBorder: 'rgba(15, 23, 42, 0.14)',
      keyCode: '#0F172A',
      keyDesc: '#475569',
      keySelBg: '#DC2626',
      keySelBorder: '#B91C1C',
      keySelDesc: '#FEE2E2',
      specialAmberBg: 'rgba(254, 243, 199, 0.94)',
      specialAmberBorder: 'rgba(217, 119, 6, 0.60)',
      specialAmberText: '#92400E',
      specialRedBg: 'rgba(254, 226, 226, 0.94)',
      specialRedBorder: 'rgba(220, 38, 38, 0.55)',
      specialRedText: '#991B1B',
      specialRedSelBg: '#DC2626',
      photoCountText: '#047857',
      photoThumbBorder: 'rgba(15, 23, 42, 0.22)',
      locIdleBg: 'rgba(224, 242, 254, 0.94)',
      locIdleBorder: 'rgba(2, 132, 199, 0.45)',
      locIdleIcon: '#0284C7',
      locIdleText: '#0C4A6E',
      locActiveBg: 'rgba(254, 243, 199, 0.95)',
      locActiveBorder: '#D97706',
      locActiveIcon: '#B45309',
      locActiveText: '#78350F',
      actionBg: 'rgba(255, 255, 255, 0.90)',
      actionBorder: 'rgba(15, 23, 42, 0.14)',
      actionText: '#0F172A',
      cameraIcon: '#DC2626',
      galleryIcon: '#0284C7',
      inputBg: 'rgba(255, 255, 255, 0.94)',
      inputBorder: 'rgba(15, 23, 42, 0.16)',
      inputText: '#0F172A',
      inputPlaceholder: '#64748B',
      submitIdleBg: 'rgba(226, 232, 240, 0.94)',
      submitIdleBorder: 'rgba(15, 23, 42, 0.12)',
      submitIdleText: '#64748B',
      submitActiveBg: '#DC2626',
      submitActiveBorder: '#B91C1C',
      mapPillIdleBg: 'rgba(255, 255, 255, 0.92)',
      mapPillIdleBorder: 'rgba(15, 23, 42, 0.20)',
      mapPillIdleText: '#0F172A',
      mapCloseBg: '#E2E8F0',
      mapCloseBorder: '#CBD5E1',
      mapCloseText: '#0F172A',
      activeCardBg: 'rgba(255, 255, 255, 0.88)',
      activeCardDispatchedBg: 'rgba(200, 230, 201, 0.82)',
      activeInnerBg: 'rgba(241, 245, 249, 0.88)',
      activeInnerBorder: 'rgba(15, 23, 42, 0.10)',
      activeSecondaryBtnBg: '#E2E8F0',
      activeSecondaryBtnBorder: '#CBD5E1',
      activeSecondaryBtnText: '#0F172A'
    };
  }, [isDarkMode, isPinkMode]);

  const pickerMapHtml = useMemo(() => {
    if (!mapModalOpen) return '';
    const startCenter =
      locationMode === 'MAP' && incidentCoords?.lat && incidentCoords?.lng
        ? incidentCoords
        : currentCoords?.lat && currentCoords?.lng
          ? currentCoords
          : fallbackCenter;
    return buildGoogleInteractiveMapHtml({
      centerLat: startCenter.lat,
      centerLng: startCenter.lng,
      userLat: currentCoords?.lat || 0,
      userLng: currentCoords?.lng || 0,
      hasUserDot: Boolean(currentCoords?.lat && currentCoords?.lng),
      layer: mapLayer,
      interactive: true,
      mapBgColor: reqTheme.mapShellBg
    });
  }, [mapModalOpen, reqTheme.mapShellBg]);

  const activeMiniMapHtml = useMemo(() => {
    if (!activeReport) return '';
    const incLat = Number(activeReport.geoIncidente?.lat || fallbackCenter.lat);
    const incLng = Number(activeReport.geoIncidente?.lng || fallbackCenter.lng);
    return buildGoogleInteractiveMapHtml({
      centerLat: incLat,
      centerLng: incLng,
      userLat: currentCoords?.lat || 0,
      userLng: currentCoords?.lng || 0,
      hasUserDot: Boolean(currentCoords?.lat && currentCoords?.lng),
      layer: 'hybrid',
      interactive: false,
      mapBgColor: reqTheme.mapShellBg
    });
  }, [activeReport?.idReporte, activeReport?.geoIncidente?.lat, activeReport?.geoIncidente?.lng, fallbackCenter, reqTheme.mapShellBg]);

  const renderFullScreenMenuPortal = () => {
    if (!isWeb || typeof document === 'undefined') return null;

    return (
      <AnimatedBlurModal
        visible={Boolean(menuOpen)}
        onRequestClose={handleCloseMenu}
        blurPx={16}
        saturatePct={155}
        tintColor={reqTheme.overlayBg}
        animationVariant="slide"
        overlayStyle={{ padding: 0, justifyContent: 'stretch', alignItems: 'stretch' }}
      >
        <div
          data-sentinel-no-tab-swipe="1"
          style={{
            boxSizing: 'border-box',
            flex: 1,
            width: '100%',
            maxWidth: '100%',
            height: '100%',
            maxHeight: '100%',
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            paddingTop: 'max(14px, calc(10px + var(--sentinel-safe-top, env(safe-area-inset-top, 0px))))',
            paddingBottom: 'max(16px, calc(12px + var(--sentinel-safe-bottom, env(safe-area-inset-bottom, 0px))))',
            paddingLeft: 14,
            paddingRight: 14,
            userSelect: 'none',
            WebkitUserSelect: 'none'
          }}
        >
        <View style={{ width: '100%', maxWidth: 500, alignSelf: 'center', flex: 1, minHeight: 0, gap: 9 }}>
          {/* 1. CABECERA */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingBottom: 8,
              borderBottomWidth: 1,
              borderBottomColor: reqTheme.divider
            }}
          >
            <View style={{ flex: 1, minWidth: 0, paddingRight: 6 }}>
              <Text
                style={{
                  color: reqTheme.titleText,
                  fontSize: 13.2,
                  fontWeight: '900',
                  letterSpacing: -0.15
                }}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
              >
                SOLICITAR DESPACHO A CENTRAL
              </Text>
              <Text
                style={{
                  color: isTargetOutsideCoverage
                    ? isDarkMode
                      ? '#FCD34D'
                      : '#B45309'
                    : selectedKeyObj
                      ? reqTheme.subtitleSelected
                      : isTargetRoamingSentinel
                        ? isDarkMode
                          ? '#7DD3FC'
                          : '#0369A1'
                        : reqTheme.subtitleIdle,
                  fontSize: 11,
                  fontWeight: '800',
                  marginTop: 2
                }}
                numberOfLines={1}
              >
                {isTargetOutsideCoverage
                  ? `⚠ Sin cobertura SENTINEL en ${effectiveTargetComunaCtx?.comunaNombre || 'esa comuna'}`
                  : selectedKeyObj
                    ? `✓ ${selectedKeyObj.key} — ${selectedKeyObj.desc}${isTargetRoamingSentinel && effectiveTargetComunaCtx?.comunaNombre ? ` • Central ${effectiveTargetComunaCtx.comunaNombre}` : ''}`
                    : isTargetRoamingSentinel && effectiveTargetComunaCtx?.comunaNombre
                      ? `En tránsito • Destino: Central ${effectiveTargetComunaCtx.comunaNombre}`
                      : 'Seleccione la clave radial de la emergencia'}
              </Text>
            </View>

            <TouchableOpacity
              onPress={handleCloseMenu}
              activeOpacity={0.8}
              style={{
                flexShrink: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 3,
                paddingHorizontal: 9,
                paddingVertical: 7,
                borderRadius: 11,
                backgroundColor: reqTheme.cancelBg,
                borderWidth: 1,
                borderColor: reqTheme.cancelBorder
              }}
            >
              <X size={14} color={reqTheme.cancelIcon} />
              <Text style={{ color: reqTheme.cancelText, fontSize: 10.5, fontWeight: '900' }}>CANCELAR</Text>
            </TouchableOpacity>
          </View>

          {/* AVISO DE ROAMING COMUNAL O DIRECTORIO DIRECTO SI NO HAY SENTINEL EN LA COMUNA */}
          {isTargetRoamingSentinel && effectiveTargetComunaCtx?.comunaNombre ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: 11,
                backgroundColor: isDarkMode ? 'rgba(12, 74, 110, 0.52)' : '#E0F2FE',
                borderWidth: 1,
                borderColor: isDarkMode ? 'rgba(56, 189, 248, 0.48)' : '#7DD3FC'
              }}
            >
              <MapPin size={13} color={isDarkMode ? '#7DD3FC' : '#0369A1'} />
              <Text
                style={{
                  color: isDarkMode ? '#BAE6FD' : '#0369A1',
                  fontSize: 10.5,
                  fontWeight: '900'
                }}
                numberOfLines={1}
              >
                {`CONECTADO EN TRÁNSITO A CENTRAL DE ${effectiveTargetComunaCtx.comunaNombre}`}
              </Text>
            </View>
          ) : null}

          {/* 2. GRILLA DE CLAVES RADIALES CHILENAS (O DIRECTORIO DE EMERGENCIAS SI LA COMUNA NO TIENE SENTINEL) */}
          {isTargetOutsideCoverage ? (
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
              showsVerticalScrollIndicator={false}
            >
              <View
                style={{
                  padding: 11,
                  borderRadius: 12,
                  backgroundColor: isDarkMode ? 'rgba(120, 53, 15, 0.36)' : '#FEF3C7',
                  borderWidth: 1,
                  borderColor: isDarkMode ? 'rgba(251, 191, 36, 0.45)' : '#F59E0B',
                  gap: 4
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <AlertTriangle size={14} color={isDarkMode ? '#FCD34D' : '#B45309'} />
                  <Text
                    style={{
                      color: isDarkMode ? '#FDE68A' : '#92400E',
                      fontSize: 11,
                      fontWeight: '900'
                    }}
                  >
                    {`SIN RECEPCIÓN SENTINEL EN ${effectiveTargetComunaCtx?.comunaNombre || 'ESTA COMUNA'}`}
                  </Text>
                </View>
                <Text
                  style={{
                    color: isDarkMode ? '#F8FAFC' : '#1E293B',
                    fontSize: 11.5,
                    fontWeight: '600',
                    lineHeight: 16
                  }}
                >
                  {`SENTINEL aún no está activo en ${effectiveTargetComunaCtx?.comunaNombre}. Llame directo a los números de emergencia de esa comuna o marque "Otra Ubicación" si el siniestro ocurre en otra comuna:`}
                </Text>
              </View>

              {(effectiveTargetComunaCtx?.emergencyPhones || []).map((p) => {
                const bgBtn =
                  p.destacado === 'red'
                    ? '#DC2626'
                    : p.destacado === 'emerald'
                      ? '#047857'
                      : p.destacado === 'teal'
                        ? '#0F766E'
                        : p.destacado === 'amber'
                          ? '#D97706'
                          : '#075985';
                return (
                  <View
                    key={p.id || `${p.etiqueta}-${p.numero}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingHorizontal: 11,
                      paddingVertical: 9,
                      borderRadius: 12,
                      backgroundColor: reqTheme.keyBg,
                      borderWidth: 1,
                      borderColor: reqTheme.keyBorder
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={{
                          color: reqTheme.keyDesc,
                          fontSize: 10,
                          fontWeight: '900'
                        }}
                        numberOfLines={1}
                      >
                        {String(p.etiqueta || 'EMERGENCIA').toUpperCase()}
                      </Text>
                      <Text
                        style={{
                          color: reqTheme.keyCode,
                          fontSize: 13.5,
                          fontWeight: '900',
                          marginTop: 2
                        }}
                      >
                        {p.numero}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleOpenExternalPhone(p.telHref || `tel:${p.digits || p.numero}`)}
                      activeOpacity={0.82}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 12,
                        height: 36,
                        borderRadius: 10,
                        backgroundColor: bgBtn
                      }}
                    >
                      <Phone size={14} color="#FFFFFF" />
                      <Text style={{ color: '#FFFFFF', fontSize: 10.5, fontWeight: '900' }}>LLAMAR</Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </ScrollView>
          ) : (
          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                rowGap: 7
              }}
            >
              {FIREFIGHTER_DISPATCH_REQUEST_KEYS.map((item) => {
                const isSel = selectedKeyCode === item.key;
                return (
                  <div
                    key={item.key}
                    className={isSel ? 'rb-jelly-pop' : undefined}
                    style={{ width: '31.8%', display: 'flex' }}
                  >
                  <TouchableOpacity
                    onPress={(e) => {
                      triggerHaptic('medium');
                      triggerClickSpark(e, '#F87171');
                      setSelectedKeyCode((prev) => (prev === item.key ? '' : item.key));
                    }}
                    activeOpacity={0.8}
                    style={{
                      width: '100%',
                      minHeight: 58,
                      borderRadius: 12,
                      paddingVertical: 8,
                      paddingHorizontal: 6,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isSel ? reqTheme.keySelBg : reqTheme.keyBg,
                      borderWidth: isSel ? 2 : 1,
                      borderColor: isSel ? reqTheme.keySelBorder : reqTheme.keyBorder
                    }}
                  >
                    <Text
                      style={{
                        color: isSel ? '#FFFFFF' : reqTheme.keyCode,
                        fontSize: 16,
                        fontWeight: '900',
                        letterSpacing: 0.3
                      }}
                      numberOfLines={1}
                    >
                      {item.key}
                    </Text>
                    <Text
                      style={{
                        color: isSel ? reqTheme.keySelDesc : reqTheme.keyDesc,
                        fontSize: 8.8,
                        fontWeight: '800',
                        textAlign: 'center',
                        marginTop: 2,
                        lineHeight: 11
                      }}
                      numberOfLines={2}
                    >
                      {item.desc}
                    </Text>
                  </TouchableOpacity>
                  </div>
                );
              })}
            </View>

            {/* Claves Especiales: 10-2 Alarma Forestal y 10-30 Incendio Declarado */}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {FIREFIGHTER_SPECIAL_REQUEST_KEYS.map((sp) => {
                const isSel = selectedKeyCode === sp.key;
                const isAmber = sp.variant === 'amber';
                return (
                  <div
                    key={sp.key}
                    className={isSel ? 'rb-jelly-pop' : undefined}
                    style={{ flex: 1, display: 'flex' }}
                  >
                  <TouchableOpacity
                    onPress={(e) => {
                      triggerHaptic('medium');
                      triggerClickSpark(e, isAmber ? '#FBBF24' : '#F87171');
                      setSelectedKeyCode((prev) => (prev === sp.key ? '' : sp.key));
                    }}
                    activeOpacity={0.82}
                    style={{
                      width: '100%',
                      minHeight: 50,
                      borderRadius: 12,
                      paddingHorizontal: 8,
                      paddingVertical: 8,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isSel
                        ? isAmber
                          ? '#D97706'
                          : reqTheme.specialRedSelBg
                        : isAmber
                          ? reqTheme.specialAmberBg
                          : reqTheme.specialRedBg,
                      borderWidth: isSel ? 2 : 1.2,
                      borderColor: isSel
                        ? '#FFFFFF'
                        : isAmber
                          ? reqTheme.specialAmberBorder
                          : reqTheme.specialRedBorder
                    }}
                  >
                    <Text
                      style={{
                        color: isSel
                          ? '#FFFFFF'
                          : isAmber
                            ? reqTheme.specialAmberText
                            : reqTheme.specialRedText,
                        fontSize: 10.5,
                        fontWeight: '900',
                        textAlign: 'center'
                      }}
                      numberOfLines={1}
                    >
                      {isAmber ? `🌲 ${sp.label}` : `🔥 ${sp.label}`}
                    </Text>
                  </TouchableOpacity>
                  </div>
                );
              })}
            </View>
          </ScrollView>
          )}

          {/* 3. MINIATURAS DE FOTOS ADJUNTAS */}
          {photos.length > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {photos.map((p, idx) => (
                <View key={p.previewUrl} style={{ position: 'relative', width: 46, height: 46 }}>
                  <Image
                    source={{ uri: p.previewUrl }}
                    style={{
                      width: 46,
                      height: 46,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: reqTheme.photoThumbBorder
                    }}
                  />
                  <TouchableOpacity
                    onPress={() => handleRemovePhoto(idx)}
                    style={{
                      position: 'absolute',
                      top: -5,
                      right: -5,
                      width: 19,
                      height: 19,
                      borderRadius: 10,
                      backgroundColor: '#DC2626',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <X size={11} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              ))}
              <Text style={{ color: reqTheme.photoCountText, fontSize: 11, fontWeight: '800' }}>
                {photos.length}/3 foto(s) lista(s)
              </Text>
            </View>
          ) : null}

          {/* 4. FILA DE 3 BOTONES IGUALES (1:1 SENTINEL SOS): OTRA UBICACIÓN + TOMAR FOTO + GALERÍA */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={() => {
                triggerHaptic('light');
                setMapModalOpen(true);
              }}
              activeOpacity={0.82}
              style={{
                flex: 1,
                height: 50,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                backgroundColor:
                  locationMode === 'MAP'
                    ? reqTheme.locActiveBg
                    : reqTheme.locIdleBg,
                borderWidth: locationMode === 'MAP' ? 1.8 : 1,
                borderColor: locationMode === 'MAP' ? reqTheme.locActiveBorder : reqTheme.locIdleBorder
              }}
            >
              <MapPin size={17} color={locationMode === 'MAP' ? reqTheme.locActiveIcon : reqTheme.locIdleIcon} />
              <Text
                style={{
                  color: locationMode === 'MAP' ? reqTheme.locActiveText : reqTheme.locIdleText,
                  fontSize: 9.5,
                  fontWeight: '900'
                }}
                numberOfLines={1}
              >
                {locationMode === 'MAP' ? 'PUNTO MAPA ✓' : 'OTRA UBICACIÓN'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={photos.length >= 3}
              onPress={() => camInputRef.current?.click?.()}
              activeOpacity={0.82}
              style={{
                flex: 1,
                height: 50,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                backgroundColor: reqTheme.actionBg,
                borderWidth: 1,
                borderColor: reqTheme.actionBorder,
                opacity: photos.length >= 3 ? 0.45 : 1
              }}
            >
              <Camera size={17} color={reqTheme.cameraIcon} />
              <Text style={{ color: reqTheme.actionText, fontSize: 9.5, fontWeight: '900' }}>TOMAR FOTO</Text>
              <input
                ref={camInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleAddFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </TouchableOpacity>

            <TouchableOpacity
              disabled={photos.length >= 3}
              onPress={() => galInputRef.current?.click?.()}
              activeOpacity={0.82}
              style={{
                flex: 1,
                height: 50,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                backgroundColor: reqTheme.actionBg,
                borderWidth: 1,
                borderColor: reqTheme.actionBorder,
                opacity: photos.length >= 3 ? 0.45 : 1
              }}
            >
              <ImageIcon size={17} color={reqTheme.galleryIcon} />
              <Text style={{ color: reqTheme.actionText, fontSize: 9.5, fontWeight: '900' }}>GALERÍA</Text>
              <input
                ref={galInputRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleAddFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </TouchableOpacity>
          </View>

          {/* 5. PREINFORME / REFERENCIA OPCIONAL EN 1 LÍNEA */}
          <TextInput
            value={detalle}
            onChangeText={setDetalle}
            placeholder="Preinforme o referencia (opcional)"
            placeholderTextColor={reqTheme.inputPlaceholder}
            style={{
              width: '100%',
              height: 43,
              borderRadius: 12,
              backgroundColor: reqTheme.inputBg,
              borderWidth: 1,
              borderColor: reqTheme.inputBorder,
              paddingHorizontal: 13,
              color: reqTheme.inputText,
              fontSize: 12.5,
              fontWeight: '600'
            }}
          />

          {/* 6. BOTÓN PRINCIPAL DE ENVÍO A CENTRAL CON FOLD SEND + STAR BORDER */}
          {isTargetOutsideCoverage ? (
            <TouchableOpacity
              onPress={() => handleOpenExternalPhone('tel:132')}
              activeOpacity={0.85}
              style={{
                width: '100%',
                height: 52,
                borderRadius: 14,
                backgroundColor: '#DC2626',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8
              }}
            >
              <Phone size={18} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900' }}>
                {`SIN SENTINEL EN ${effectiveTargetComunaCtx?.comunaNombre || 'COMUNA'} • LLAMAR 132`}
              </Text>
            </TouchableOpacity>
          ) : (
          <div style={{ position: 'relative', width: '100%', borderRadius: 14, overflow: 'hidden' }}>
            <StarBorder
              active={Boolean(selectedKeyObj && !isSubmittingReport)}
              primaryColor="#FDE047"
              secondaryColor="#FFFFFF"
              speedSec={2.4}
              borderRadius={14}
            />
            <FoldSendButton
              disabled={isSubmittingReport || !selectedKeyObj}
              sending={isSubmittingReport}
              onPress={handleSubmit}
              size={52}
              borderRadius={14}
              activeBg={reqTheme.submitActiveBg}
              idleBg={reqTheme.submitIdleBg}
              idleTextColor={reqTheme.submitIdleText}
              label={
                isSubmittingReport
                  ? 'ENVIANDO SOLICITUD A CENTRAL...'
                  : selectedKeyObj
                    ? isTargetRoamingSentinel && effectiveTargetComunaCtx?.comunaNombre
                      ? `ENVIAR A CENTRAL ${effectiveTargetComunaCtx.comunaNombre} (${selectedKeyObj.key})`
                      : `SOLICITAR DESPACHO ${selectedKeyObj.key}`
                    : ''
              }
              idleLabel="SELECCIONE ARRIBA LA CLAVE RADIAL"
            />
          </div>
          )}
        </View>
        </div>
      </AnimatedBlurModal>
    );
  };

  const renderMapPickerPortal = () => {
    if (!isWeb || typeof document === 'undefined') return null;

    return (
      <AnimatedBlurModal
        visible={Boolean(mapModalOpen)}
        onRequestClose={() => setMapModalOpen(false)}
        blurPx={14}
        saturatePct={145}
        tintColor="rgba(2, 6, 23, 0.72)"
        animationVariant="scale"
        overlayStyle={{ padding: 0, justifyContent: 'stretch', alignItems: 'stretch' }}
      >
        <div
          data-sentinel-no-tab-swipe="1"
          style={{
            boxSizing: 'border-box',
            flex: 1,
            width: '100%',
            maxWidth: '100%',
            height: '100%',
            maxHeight: '100%',
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
            backgroundColor: reqTheme.mapBarBg,
            display: 'flex',
            flexDirection: 'column',
            paddingTop: 'max(14px, calc(10px + var(--sentinel-safe-top, env(safe-area-inset-top, 0px))))',
            paddingBottom: 'max(16px, calc(12px + var(--sentinel-safe-bottom, env(safe-area-inset-bottom, 0px))))'
          }}
        >
        <View
          style={{
            paddingHorizontal: 14,
            paddingBottom: 10,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottomWidth: 1,
            borderBottomColor: reqTheme.divider
          }}
        >
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={{ color: reqTheme.titleText, fontSize: 13.5, fontWeight: '900' }}>
              UBICACIÓN DE LA EMERGENCIA
            </Text>
            <Text style={{ color: reqTheme.subtitleIdle, fontSize: 11, fontWeight: '700', marginTop: 1 }}>
              Toque en el mapa el punto exacto o use su GPS actual
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setMapModalOpen(false)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 11,
              backgroundColor: reqTheme.mapCloseBg,
              borderWidth: 1,
              borderColor: reqTheme.mapCloseBorder,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4
            }}
          >
            <X size={15} color={reqTheme.mapCloseText} />
            <Text style={{ color: reqTheme.mapCloseText, fontSize: 11, fontWeight: '900' }}>CERRAR</Text>
          </TouchableOpacity>
        </View>

        <View style={{ flex: 1, position: 'relative', backgroundColor: reqTheme.mapShellBg }}>
          <iframe
            ref={pickerIframeRef}
            key={mapModalOpen ? 'req-picker-open' : 'req-picker-closed'}
            title="Ubicacion Emergencia Sentinel One"
            srcDoc={pickerMapHtml}
            style={{ width: '100%', height: '100%', border: 'none' }}
          />

          <View
            style={{
              position: 'absolute',
              top: 10,
              left: 12,
              right: 12,
              flexDirection: 'row',
              gap: 8
            }}
          >
            <TouchableOpacity
              onPress={async () => {
                triggerHaptic('medium');
                setLocationMode('GPS');
                const fix = await requestSingleGpsFix();
                const targetCoords = fix || currentCoords;
                if (targetCoords?.lat && targetCoords?.lng) {
                  setIncidentCoords(targetCoords);
                  postPickerMapAction({
                    action: 'SET_PIN',
                    lat: targetCoords.lat,
                    lng: targetCoords.lng,
                    isUserGps: true,
                    pan: true
                  });
                }
              }}
              style={{
                flex: 1,
                height: 42,
                borderRadius: 11,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: locationMode === 'GPS' ? '#0284C7' : reqTheme.mapPillIdleBg,
                borderWidth: 1,
                borderColor: locationMode === 'GPS' ? '#BAE6FD' : reqTheme.mapPillIdleBorder
              }}
            >
              <Crosshair size={15} color={locationMode === 'GPS' ? '#FFFFFF' : reqTheme.mapPillIdleText} />
              <Text style={{ color: locationMode === 'GPS' ? '#FFFFFF' : reqTheme.mapPillIdleText, fontSize: 11, fontWeight: '900' }}>
                USAR MI GPS
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                triggerHaptic('medium');
                setMapLayer((prev) => {
                  const nextLayer = prev === 'hybrid' ? 'streets' : 'hybrid';
                  postPickerMapAction({ action: 'SET_LAYER', layer: nextLayer });
                  return nextLayer;
                });
              }}
              style={{
                flex: 1,
                height: 42,
                borderRadius: 11,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: reqTheme.mapPillIdleBg,
                borderWidth: 1,
                borderColor: reqTheme.mapPillIdleBorder
              }}
            >
              <Layers size={15} color={isDarkMode ? '#FBBF24' : '#D97706'} />
              <Text style={{ color: reqTheme.mapPillIdleText, fontSize: 11, fontWeight: '900' }}>
                {mapLayer === 'hybrid' ? 'VER CALLES' : 'VER SATÉLITE'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Controles de Zoom (+) y (-) abajo a la derecha — Reutilizando 1:1 el diseño oficial de SENTINEL NAV */}
          <SentinelNavZoomControls
            isDarkMode={isDarkMode}
            isPinkMode={isPinkMode}
            onZoomIn={() => {
              triggerHaptic('light');
              postPickerMapAction({ action: 'ZOOM_IN' });
            }}
            onZoomOut={() => {
              triggerHaptic('light');
              postPickerMapAction({ action: 'ZOOM_OUT' });
            }}
            style={{
              position: 'absolute',
              right: 12,
              bottom: 14,
              zIndex: 30
            }}
          />
        </View>

        <View
          style={{
            paddingHorizontal: 14,
            paddingTop: 10,
            borderTopWidth: 1,
            borderTopColor: reqTheme.divider,
            backgroundColor: reqTheme.mapBarBg
          }}
        >
          <TouchableOpacity
            onPress={() => setMapModalOpen(false)}
            activeOpacity={0.85}
            style={{
              width: '100%',
              height: 50,
              borderRadius: 14,
              backgroundColor: '#059669',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8
            }}
          >
            <Check size={19} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '900' }}>
              {locationMode === 'MAP'
                ? 'CONFIRMAR PUNTO MARCADO EN MAPA'
                : 'CONFIRMAR MI UBICACIÓN GPS'}
            </Text>
          </TouchableOpacity>
        </View>
        </div>
      </AnimatedBlurModal>
    );
  };

  if (activeReport) {
    const isDispatched =
      activeReport.estado === 'DESPACHADO' || Boolean(activeReport.idServicioVinculado);
    const isReviewed = activeReport.estado === 'EN_ATENCION';

    return (
      <View
        dataSet={{ rbCard: 'overflow-visible', sentinelNoTabSwipe: '1' }}
        style={[
          styles.cardContainer,
          {
            backgroundColor: isDispatched ? reqTheme.activeCardDispatchedBg : reqTheme.activeCardBg,
            borderColor: isDispatched
              ? 'rgba(52, 211, 153, 0.72)'
              : isPinkMode
                ? 'rgba(244, 114, 182, 0.52)'
                : 'rgba(239, 68, 68, 0.48)',
            overflow: 'visible'
          }
        ]}
      >
        <GeminiLiveRing
          variant={isDispatched ? 'telemetry' : 'emergency'}
          borderRadius={20}
        />

        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <View
              style={{
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 9,
                paddingVertical: 3.5,
                borderRadius: 999,
                backgroundColor: isDispatched
                  ? 'rgba(16, 185, 129, 0.22)'
                  : 'rgba(220, 38, 38, 0.22)',
                borderWidth: 1,
                borderColor: isDispatched
                  ? 'rgba(52, 211, 153, 0.5)'
                  : 'rgba(248, 113, 113, 0.45)'
              }}
            >
              <Radio size={12} color={isDispatched ? '#34D399' : '#FCA5A5'} />
              <Text
                style={{
                  color: isDispatched
                    ? isDarkMode
                      ? '#6EE7B7'
                      : '#065F46'
                    : isDarkMode
                      ? '#FECACA'
                      : '#991B1B',
                  fontSize: 9.8,
                  fontWeight: '900',
                  letterSpacing: 0.4
                }}
              >
                {isDispatched
                  ? `DESPACHADO POR CENTRAL${activeReport.esRoaming && activeReport.comunaIncidente ? ` ${activeReport.comunaIncidente}` : ''}${activeReport.idServicioVinculado ? ` (#${activeReport.idServicioVinculado})` : ''}`
                  : isReviewed
                    ? `EN REVISIÓN POR CENTRAL${activeReport.esRoaming && activeReport.comunaIncidente ? ` ${activeReport.comunaIncidente}` : ''}`
                    : activeReport.esRoaming && activeReport.comunaIncidente
                      ? `ENVIADA A CENTRAL ${activeReport.comunaIncidente} — ESPERANDO`
                      : 'SOLICITUD ENVIADA — ESPERANDO CENTRAL'}
              </Text>
            </View>

            <Text
              style={{
                color: isDarkMode ? '#FFFFFF' : '#0F172A',
                fontSize: 15,
                fontWeight: '900',
                marginTop: 7
              }}
            >
              {activeReport.tipoIncidenteNombre}
            </Text>

            {activeReport.detalle ? (
              <Text
                style={{
                  color: isDarkMode ? '#CBD5E1' : '#334155',
                  fontSize: 11.5,
                  fontWeight: '600',
                  marginTop: 3
                }}
              >
                {activeReport.detalle}
              </Text>
            ) : null}
          </View>

          <CheckCircle2 size={24} color={isDispatched ? '#10B981' : '#F87171'} />
        </View>

        {isWeb && activeMiniMapHtml ? (
          <View
            style={{
              height: 122,
              borderRadius: 12,
              overflow: 'hidden',
              marginTop: 10,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.14)',
              backgroundColor: '#020617'
            }}
          >
            <iframe
              title="Ubicacion Solicitud Activa"
              srcDoc={activeMiniMapHtml}
              style={{ width: '100%', height: '100%', border: 'none', pointerEvents: 'none' }}
            />
          </View>
        ) : null}

        <View
          style={{
            marginTop: 9,
            paddingHorizontal: 11,
            paddingVertical: 8,
            borderRadius: 11,
            backgroundColor: reqTheme.activeInnerBg,
            borderWidth: 1,
            borderColor: reqTheme.activeInnerBorder,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Crosshair size={14} color="#38BDF8" />
            <Text style={{ color: isPinkMode ? '#FBCFE8' : isDarkMode ? '#CBD5E1' : '#334155', fontSize: 11, fontWeight: '800' }}>
              Ubicación GPS en vivo
            </Text>
          </View>
          <Text
            style={{
              color: isTrackingRtdb ? (isDarkMode ? '#34D399' : '#059669') : '#F59E0B',
              fontSize: 10.5,
              fontWeight: '900'
            }}
          >
            {isTrackingRtdb ? 'TRANSMITIENDO' : 'CONECTANDO'}
          </Text>
        </View>

        {/* Evidencia fotográfica en vivo */}
        <View style={{ marginTop: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text
              style={{
                color: isPinkMode ? '#FBCFE8' : isDarkMode ? '#CBD5E1' : '#334155',
                fontSize: 10.5,
                fontWeight: '800'
              }}
            >
              FOTOGRAFÍAS ({activeReport.fotos?.length || 0})
            </Text>

            {isWeb ? (
              <TouchableOpacity
                disabled={isUploadingPhotos}
                onPress={() => activeCamInputRef.current?.click?.()}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 9,
                  backgroundColor: reqTheme.activeSecondaryBtnBg,
                  borderWidth: 1,
                  borderColor: reqTheme.activeSecondaryBtnBorder,
                  opacity: isUploadingPhotos ? 0.5 : 1
                }}
              >
                <Camera size={13} color={reqTheme.activeSecondaryBtnText} />
                <Text
                  style={{
                    color: reqTheme.activeSecondaryBtnText,
                    fontSize: 10,
                    fontWeight: '900'
                  }}
                >
                  {isUploadingPhotos ? 'SUBIENDO...' : '+ TOMAR FOTO'}
                </Text>
                <input
                  ref={activeCamInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      appendPhotosToActiveRequest(activeReport.idReporte, Array.from(e.target.files));
                      e.target.value = '';
                    }
                  }}
                />
              </TouchableOpacity>
            ) : null}
          </View>

          {Array.isArray(activeReport.fotos) && activeReport.fotos.length > 0 ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              {activeReport.fotos.map((f, idx) => (
                <Image
                  key={f.storagePath || idx}
                  source={{ uri: f.url }}
                  style={{
                    width: 68,
                    height: 54,
                    borderRadius: 9,
                    borderWidth: 1,
                    borderColor: reqTheme.photoThumbBorder
                  }}
                />
              ))}
            </View>
          ) : null}
        </View>

        <View
          style={{
            marginTop: 10,
            paddingTop: 10,
            borderTopWidth: 1,
            borderTopColor: reqTheme.divider
          }}
        >
          {!confirmFinishOpen ? (
            <TouchableOpacity
              onPress={() => setConfirmFinishOpen(true)}
              style={{
                height: 40,
                borderRadius: 11,
                backgroundColor: reqTheme.activeSecondaryBtnBg,
                borderWidth: 1,
                borderColor: reqTheme.activeSecondaryBtnBorder,
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Text
                style={{
                  color: reqTheme.activeSecondaryBtnText,
                  fontSize: 11,
                  fontWeight: '800'
                }}
              >
                FINALIZAR SOLICITUD DE DESPACHO
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setConfirmFinishOpen(false)}
                style={{
                  flex: 1,
                  height: 40,
                  borderRadius: 11,
                  backgroundColor: reqTheme.activeSecondaryBtnBg,
                  borderWidth: 1,
                  borderColor: reqTheme.activeSecondaryBtnBorder,
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Text style={{ color: reqTheme.activeSecondaryBtnText, fontSize: 11, fontWeight: '800' }}>VOLVER</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setConfirmFinishOpen(false);
                  finishActiveRequestTracking(activeReport.idReporte);
                }}
                style={{
                  flex: 1,
                  height: 40,
                  borderRadius: 11,
                  backgroundColor: reqTheme.submitActiveBg,
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>
                  CONFIRMAR CIERRE
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    );
  }

  return (
    <>
      <View
        dataSet={{ rbCard: '1', sentinelNoTabSwipe: '1' }}
        style={[
          styles.cardContainer,
          {
            backgroundColor: glassSurfaceBg,
            borderColor: glassSurfaceBorder
          }
        ]}
      >
        <SentinelSlideButton
          label="DESLIZAR PARA SOLICITAR DESPACHO"
          sublabel="Seleccionar clave radial, GPS y fotos >>>"
          variant="red"
          height={54}
          isDarkMode={isDarkMode}
          isPinkMode={isPinkMode}
          icon={<Flame size={21} color="#FFFFFF" />}
          onSlideComplete={handleOpenRequestMenuBySlide}
        />

        {feedbackBanner?.message ? (
          <Text
            style={{
              marginTop: 7,
              fontSize: 10.5,
              fontWeight: '800',
              textAlign: 'center',
              color:
                feedbackBanner.type === 'error'
                  ? '#F87171'
                  : feedbackBanner.type === 'warning'
                    ? '#FBBF24'
                    : '#34D399'
            }}
          >
            {feedbackBanner.message}
          </Text>
        ) : null}
      </View>

      {renderFullScreenMenuPortal()}
      {renderMapPickerPortal()}
    </>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 10,
    marginBottom: 0,
    position: 'relative'
  }
});
