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
  Layers
} from 'lucide-react-native';
import { useAuthStore } from '../../store/useAuthStore';
import { useLicenseStore } from '../../store/useLicenseStore';
import {
  useOneDispatchRequestStore,
  FIREFIGHTER_DISPATCH_REQUEST_KEYS,
  FIREFIGHTER_SPECIAL_REQUEST_KEYS
} from '../../store/useOneDispatchRequestStore';
import { SentinelSlideButton } from '../common/SentinelSlideButton';
import { GeminiLiveRing } from '../common/GeminiLiveRing';

const DEFAULT_FALLBACK_GEO = { lat: -34.6367, lng: -71.1203 };

function buildGoogleInteractiveMapHtml({
  centerLat,
  centerLng,
  userLat,
  userLng,
  hasUserDot,
  layer = 'hybrid',
  interactive = true,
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
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #060911; overflow: hidden; user-select: none; -webkit-user-select: none; }
    .leaflet-control-attribution { display: none !important; }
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
      zoomControl: interactive,
      attributionControl: false,
      dragging: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      touchZoom: interactive
    }).setView([cLat, cLng], 17);

    var tileUrl = isSat
      ? 'https://mt{s}.google.com/vt/lyrs=y&hl=es&x={x}&y={y}&z={z}'
      : 'https://mt{s}.google.com/vt/lyrs=m&hl=es&x={x}&y={y}&z={z}';
    L.tileLayer(tileUrl, { maxZoom: 21, subdomains: ['0', '1', '2', '3'] }).addTo(map);

    if (hasUser) {
      var gpsIcon = L.divIcon({ className: '', html: '<div class="gps-dot"></div>', iconSize: [15, 15], iconAnchor: [7, 7] });
      L.marker([uLat, uLng], { icon: gpsIcon, interactive: false }).addTo(map);
    }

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
    isTrackingRtdb,
    isSubmittingReport,
    isUploadingPhotos,
    feedbackBanner,
    requestSingleGpsFix,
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
  const [mapLayer, setMapLayer] = useState('hybrid'); // 'hybrid' | 'streets'
  const [detalle, setDetalle] = useState('');
  const [photos, setPhotos] = useState([]); // [{ file, previewUrl }]
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);

  const camInputRef = useRef(null);
  const galInputRef = useRef(null);
  const activeCamInputRef = useRef(null);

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

  const pickerMapHtml = useMemo(() => {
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
      interactive: true
    });
  }, [mapModalOpen, mapLayer, locationMode, incidentCoords?.lat, incidentCoords?.lng, currentCoords?.lat, currentCoords?.lng, fallbackCenter]);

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
      interactive: false
    });
  }, [activeReport?.idReporte, activeReport?.geoIncidente?.lat, activeReport?.geoIncidente?.lng, fallbackCenter]);

  const renderFullScreenMenuPortal = () => {
    if (!menuOpen || !isWeb || typeof document === 'undefined') return null;

    return createPortal(
      <div
        data-sentinel-no-tab-swipe="1"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 9600,
          backgroundColor: 'rgba(6, 9, 17, 0.92)',
          backdropFilter: 'blur(12px) saturate(145%)',
          WebkitBackdropFilter: 'blur(12px) saturate(145%)',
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
              borderBottomColor: 'rgba(255,255,255,0.12)'
            }}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 14.5, fontWeight: '900', letterSpacing: 0.4 }} numberOfLines={1}>
                SOLICITAR DESPACHO A CENTRAL
              </Text>
              <Text
                style={{
                  color: selectedKeyObj ? '#34D399' : '#FBBF24',
                  fontSize: 11,
                  fontWeight: '800',
                  marginTop: 2
                }}
                numberOfLines={1}
              >
                {selectedKeyObj
                  ? `✓ Clave seleccionada: ${selectedKeyObj.key} — ${selectedKeyObj.desc}`
                  : 'Seleccione la clave radial de la emergencia'}
              </Text>
            </View>

            <TouchableOpacity
              onPress={handleCloseMenu}
              activeOpacity={0.8}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 11,
                paddingVertical: 8,
                borderRadius: 11,
                backgroundColor: 'rgba(24, 12, 14, 0.92)',
                borderWidth: 1,
                borderColor: 'rgba(239, 68, 68, 0.38)'
              }}
            >
              <X size={15} color="#FCA5A5" />
              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>CANCELAR</Text>
            </TouchableOpacity>
          </View>

          {/* 2. GRILLA DE CLAVES RADIALES CHILENAS (3x4 + 2 ESPECIALES) */}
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
                  <TouchableOpacity
                    key={item.key}
                    onPress={() => {
                      triggerHaptic('medium');
                      setSelectedKeyCode((prev) => (prev === item.key ? '' : item.key));
                    }}
                    activeOpacity={0.8}
                    style={{
                      width: '31.8%',
                      minHeight: 58,
                      borderRadius: 12,
                      paddingVertical: 8,
                      paddingHorizontal: 6,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isSel ? '#DC2626' : 'rgba(18, 12, 16, 0.86)',
                      borderWidth: isSel ? 2 : 1,
                      borderColor: isSel ? '#FFFFFF' : 'rgba(239, 68, 68, 0.24)'
                    }}
                  >
                    <Text
                      style={{
                        color: '#FFFFFF',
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
                        color: isSel ? '#FEE2E2' : '#94A3B8',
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
                );
              })}
            </View>

            {/* Claves Especiales: 10-2 Alarma Forestal y 10-30 Incendio Declarado */}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {FIREFIGHTER_SPECIAL_REQUEST_KEYS.map((sp) => {
                const isSel = selectedKeyCode === sp.key;
                const isAmber = sp.variant === 'amber';
                return (
                  <TouchableOpacity
                    key={sp.key}
                    onPress={() => {
                      triggerHaptic('medium');
                      setSelectedKeyCode((prev) => (prev === sp.key ? '' : sp.key));
                    }}
                    activeOpacity={0.82}
                    style={{
                      flex: 1,
                      minHeight: 50,
                      borderRadius: 12,
                      paddingHorizontal: 8,
                      paddingVertical: 8,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isSel
                        ? isAmber
                          ? '#D97706'
                          : '#DC2626'
                        : isAmber
                          ? 'rgba(120, 53, 15, 0.42)'
                          : 'rgba(127, 29, 29, 0.42)',
                      borderWidth: isSel ? 2 : 1.2,
                      borderColor: isSel ? '#FFFFFF' : isAmber ? '#F59E0B' : '#EF4444'
                    }}
                  >
                    <Text
                      style={{
                        color: isSel ? '#FFFFFF' : isAmber ? '#FDE68A' : '#FECACA',
                        fontSize: 10.5,
                        fontWeight: '900',
                        textAlign: 'center'
                      }}
                      numberOfLines={1}
                    >
                      {isAmber ? `🌲 ${sp.label}` : `🔥 ${sp.label}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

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
                      borderColor: 'rgba(255,255,255,0.3)'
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
              <Text style={{ color: '#6EE7B7', fontSize: 11, fontWeight: '800' }}>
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
                    ? 'rgba(120, 53, 15, 0.88)'
                    : 'rgba(12, 74, 110, 0.78)',
                borderWidth: locationMode === 'MAP' ? 1.8 : 1,
                borderColor: locationMode === 'MAP' ? '#FBBF24' : 'rgba(56, 189, 248, 0.55)'
              }}
            >
              <MapPin size={17} color={locationMode === 'MAP' ? '#FDE68A' : '#7DD3FC'} />
              <Text
                style={{ color: '#FFFFFF', fontSize: 9.5, fontWeight: '900' }}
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
                backgroundColor: 'rgba(18, 12, 16, 0.88)',
                borderWidth: 1,
                borderColor: 'rgba(239, 68, 68, 0.30)',
                opacity: photos.length >= 3 ? 0.45 : 1
              }}
            >
              <Camera size={17} color="#F87171" />
              <Text style={{ color: '#FFFFFF', fontSize: 9.5, fontWeight: '900' }}>TOMAR FOTO</Text>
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
                backgroundColor: 'rgba(18, 12, 16, 0.88)',
                borderWidth: 1,
                borderColor: 'rgba(239, 68, 68, 0.30)',
                opacity: photos.length >= 3 ? 0.45 : 1
              }}
            >
              <ImageIcon size={17} color="#38BDF8" />
              <Text style={{ color: '#FFFFFF', fontSize: 9.5, fontWeight: '900' }}>GALERÍA</Text>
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
            placeholder="Preinforme / Referencia opcional (ej: fuego libre, personas atrapadas...)"
            placeholderTextColor="#94A3B8"
            style={{
              width: '100%',
              height: 43,
              borderRadius: 12,
              backgroundColor: 'rgba(18, 12, 16, 0.88)',
              borderWidth: 1,
              borderColor: 'rgba(255, 255, 255, 0.20)',
              paddingHorizontal: 13,
              color: '#FFFFFF',
              fontSize: 12.5,
              fontWeight: '600'
            }}
          />

          {/* 6. BOTÓN PRINCIPAL DE ENVÍO A CENTRAL */}
          <TouchableOpacity
            disabled={isSubmittingReport || !selectedKeyObj}
            onPress={handleSubmit}
            activeOpacity={0.85}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              backgroundColor: selectedKeyObj ? '#DC2626' : 'rgba(30, 41, 59, 0.90)',
              borderWidth: selectedKeyObj ? 1.5 : 1,
              borderColor: selectedKeyObj ? 'rgba(254, 202, 202, 0.7)' : 'rgba(255,255,255,0.14)',
              opacity: isSubmittingReport ? 0.72 : 1
            }}
          >
            {selectedKeyObj ? <Send size={17} color="#FFFFFF" /> : null}
            <Text
              style={{
                color: selectedKeyObj ? '#FFFFFF' : '#94A3B8',
                fontSize: 12.5,
                fontWeight: '900',
                letterSpacing: 0.5
              }}
            >
              {isSubmittingReport
                ? 'ENVIANDO SOLICITUD A CENTRAL...'
                : !selectedKeyObj
                  ? 'SELECCIONE ARRIBA LA CLAVE RADIAL'
                  : `SOLICITAR DESPACHO ${selectedKeyObj.key}`}
            </Text>
          </TouchableOpacity>
        </View>
      </div>,
      document.body
    );
  };

  const renderMapPickerPortal = () => {
    if (!mapModalOpen || !isWeb || typeof document === 'undefined') return null;

    return createPortal(
      <div
        data-sentinel-no-tab-swipe="1"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 9850,
          backgroundColor: '#060911',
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
            borderBottomColor: 'rgba(255,255,255,0.15)'
          }}
        >
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '900' }}>
              UBICACIÓN DE LA EMERGENCIA
            </Text>
            <Text style={{ color: '#FCD34D', fontSize: 11, fontWeight: '700', marginTop: 1 }}>
              Toque en el mapa el punto exacto o use su GPS actual
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setMapModalOpen(false)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 11,
              backgroundColor: '#1E293B',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.2)',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4
            }}
          >
            <X size={15} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>CERRAR</Text>
          </TouchableOpacity>
        </View>

        <View style={{ flex: 1, position: 'relative', backgroundColor: '#020617' }}>
          <iframe
            key={`req-picker-${mapLayer}-${locationMode}`}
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
                if (fix) setIncidentCoords(fix);
              }}
              style={{
                flex: 1,
                height: 42,
                borderRadius: 11,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: locationMode === 'GPS' ? '#0284C7' : 'rgba(2, 6, 23, 0.90)',
                borderWidth: 1,
                borderColor: locationMode === 'GPS' ? '#BAE6FD' : 'rgba(255,255,255,0.25)'
              }}
            >
              <Crosshair size={15} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>USAR MI GPS</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setMapLayer((prev) => (prev === 'hybrid' ? 'streets' : 'hybrid'))}
              style={{
                flex: 1,
                height: 42,
                borderRadius: 11,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: 'rgba(2, 6, 23, 0.90)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.25)'
              }}
            >
              <Layers size={15} color="#FBBF24" />
              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>
                {mapLayer === 'hybrid' ? 'VER CALLES' : 'VER SATÉLITE'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View
          style={{
            paddingHorizontal: 14,
            paddingTop: 10,
            borderTopWidth: 1,
            borderTopColor: 'rgba(255,255,255,0.15)',
            backgroundColor: '#020617'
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
      </div>,
      document.body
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
            backgroundColor: isDarkMode ? 'rgba(24, 10, 14, 0.74)' : 'rgba(255, 241, 242, 0.92)',
            borderColor: isDispatched
              ? 'rgba(52, 211, 153, 0.65)'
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
                  ? `DESPACHADO POR CENTRAL${activeReport.idServicioVinculado ? ` (#${activeReport.idServicioVinculado})` : ''}`
                  : isReviewed
                    ? 'SOLICITUD EN REVISIÓN POR CENTRAL'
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
            backgroundColor: isDarkMode ? 'rgba(2, 6, 23, 0.65)' : 'rgba(255, 255, 255, 0.78)',
            borderWidth: 1,
            borderColor: isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.1)',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Crosshair size={14} color="#38BDF8" />
            <Text style={{ color: isDarkMode ? '#CBD5E1' : '#334155', fontSize: 11, fontWeight: '800' }}>
              Ubicación GPS en vivo
            </Text>
          </View>
          <Text
            style={{
              color: isTrackingRtdb ? '#10B981' : '#F59E0B',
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
                color: isDarkMode ? '#CBD5E1' : '#334155',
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
                  backgroundColor: isDarkMode ? '#1E293B' : '#E2E8F0',
                  borderWidth: 1,
                  borderColor: isDarkMode ? 'rgba(255,255,255,0.15)' : '#CBD5E1',
                  opacity: isUploadingPhotos ? 0.5 : 1
                }}
              >
                <Camera size={13} color={isDarkMode ? '#FFFFFF' : '#0F172A'} />
                <Text
                  style={{
                    color: isDarkMode ? '#FFFFFF' : '#0F172A',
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
                    borderColor: 'rgba(255,255,255,0.18)'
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
            borderTopColor: isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'
          }}
        >
          {!confirmFinishOpen ? (
            <TouchableOpacity
              onPress={() => setConfirmFinishOpen(true)}
              style={{
                height: 40,
                borderRadius: 11,
                backgroundColor: isDarkMode ? 'rgba(30, 41, 59, 0.85)' : '#E2E8F0',
                borderWidth: 1,
                borderColor: isDarkMode ? 'rgba(255,255,255,0.14)' : '#CBD5E1',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Text
                style={{
                  color: isDarkMode ? '#E2E8F0' : '#0F172A',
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
                  backgroundColor: '#1E293B',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Text style={{ color: '#E2E8F0', fontSize: 11, fontWeight: '800' }}>VOLVER</Text>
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
                  backgroundColor: '#DC2626',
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
    marginBottom: 12,
    position: 'relative'
  }
});
