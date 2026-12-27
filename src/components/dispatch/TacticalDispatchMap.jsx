import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  Linking,
  Image,
  Animated,
  Easing
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Check, X, Crosshair, ChevronRight } from 'lucide-react-native';
import { useLicenseStore } from '../../store/useLicenseStore';
import { useAuthStore } from '../../store/useAuthStore';
import { normalizeEvacuarMap } from '../../shared/sentinelCore';
import { GeminiLiveRing } from '../common/GeminiLiveRing';
import {
  StarBorder,
  DecryptedText,
  BlurText,
  ShinyText,
  triggerClickSpark,
  rbCardProps,
  AgentGateActions,
  HoldButton,
  emitSentinelToast
} from '../reactbits/ReactBitsKit';

function latLngToTile(lat, lng, zoom = 15) {
  const n = Math.pow(2, zoom);
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const xTile = Math.floor(xFloat);
  const yTile = Math.floor(yFloat);
  return { xTile, yTile };
}

// Emoji táctico por tipo de unidad bomberil (Idéntico a TabScreens.kt getVehicleEmoji)
export function getVehicleEmoji(carro = '') {
  const upper = String(carro).trim().toUpperCase();
  if (upper.startsWith('B') || upper.startsWith('BX') || upper.startsWith('BF')) return '🚒';
  if (upper.startsWith('R') || upper.startsWith('RX') || upper.startsWith('RH') || upper.startsWith('RS')) return '🚑';
  if (upper.startsWith('Q') || upper.startsWith('M') || upper.startsWith('MX')) return '🪜';
  if (upper.startsWith('Z') || upper.startsWith('BT')) return '🚚';
  if (upper.startsWith('K') || upper.startsWith('J') || upper.startsWith('UT')) return '🚙';
  if (upper.startsWith('H') || upper.startsWith('HZ')) return '☣️';
  return '🚒';
}

// Color táctico según clave radial (Idéntico a Components.kt getClavePinHex)
export function getClavePinHex(clave = '10-0') {
  const cleanKey = String(clave).trim().toUpperCase();
  if (cleanKey === '10-0' || cleanKey.startsWith('10-0') || cleanKey.includes('10-30') || cleanKey.includes('10_30')) return '#DC2626';
  if (cleanKey === '10-1') return '#EA580C';
  if (cleanKey === '10-2' || cleanKey.includes('FORESTAL') || cleanKey.includes('PASTIZAL')) return '#D97706';
  if (cleanKey === '10-3' || cleanKey === '10-8') return '#0284C7';
  if (cleanKey === '10-4') return '#E11D48';
  if (cleanKey === '10-5' || cleanKey.includes('HAZMAT')) return '#7C3AED';
  if (cleanKey === '10-6' || cleanKey.includes('GAS')) return '#0D9488';
  if (cleanKey === '10-7' || cleanKey.includes('ELECTR')) return '#EAB308';
  if (cleanKey === '10-9') return '#C2410C';
  if (cleanKey === '10-10') return '#0369A1';
  if (cleanKey === '10-11') return '#2563EB';
  if (cleanKey === '10-12') return '#4F46E5';
  if (cleanKey === '10-14') return '#059669';
  return '#DC2626';
}

export function isSolicitudActiva(timestamp) {
  if (!timestamp) return false;
  const elapsed = Date.now() - Number(timestamp);
  return elapsed >= 0 && elapsed < 60000;
}

function formatOperatorCadName(fullName = '') {
  const words = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0];
  if (words.length === 2) return `${words[0]} ${words[1]}`;
  return `${words[0]} ${words[words.length - 2]}`;
}

function cleanLugarDisplay(lugar = '') {
  const t = String(lugar).trim();
  if (!t) return '';
  const up = t.toUpperCase();
  if (
    up === '---' ||
    up === '-' ||
    up === 'SIN DIRECCIÓN' ||
    up === 'SIN DIRECCION' ||
    up === 'DIRECCIÓN PENDIENTE' ||
    up === 'DIRECCION PENDIENTE' ||
    up.includes('OBTENIENDO') ||
    up.includes('EN PROCESO DE GEORREFERENCI')
  ) {
    return '';
  }
  return t;
}

function cleanSheetPrefix(s = '') {
  return String(s).replace(/^['"´`‘’]+|['"´`‘’]+$/g, '').trim();
}

export const TacticalDispatchMap = ({
  dispatch,
  cardIndex = 0,
  hasAssisted = false,
  hasDeclined = false,
  is08 = false,
  isFullScreen = false,
  sciAssignment = null,
  showSciTitleBar = false,
  isSciActive = false,
  sciCiLabel = '',
  maydayActive = false,
  onPressSciTitleBar = null,
  onAsistir = () => {},
  onNoAsistir = () => {},
  onCancelarAsistencia = null
}) => {
  const { cuartelLat = -34.637373, cuartelLng = -71.125741, comuna = '', region = '' } = useLicenseStore();
  const { isDarkMode: isDark = true, isPinkMode = false } = useAuthStore();
  const [nowTick, setNowTick] = useState(Date.now());
  const [geocodedCoords, setGeocodedCoords] = useState(null);
  const [headerHeightPx, setHeaderHeightPx] = useState(106);

  // Animación idéntica a AnimatedVisibility en TabScreens.kt (líneas 664-678):
  // enter = fadeIn(300ms) + slideInVertically(300ms) + expandVertically(300ms)
  // exit  = fadeOut(200ms) + slideOutVertically(200ms) + shrinkVertically(200ms)
  const isButtonsVisible = !is08 || hasAssisted;
  const [shouldRenderButtons, setShouldRenderButtons] = useState(isButtonsVisible);
  const visibilityAnim = useRef(new Animated.Value(isButtonsVisible ? 1 : 0)).current;
  const actionSwitchAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const intervalMs = sciAssignment?.myEra?.endsAt ? 1000 : 10000;
    const timer = setInterval(() => setNowTick(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [Boolean(sciAssignment?.myEra?.endsAt)]);

  useEffect(() => {
    if (isButtonsVisible) {
      setShouldRenderButtons(true);
      Animated.timing(visibilityAnim, {
        toValue: 1,
        duration: 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false
      }).start();
    } else {
      Animated.timing(visibilityAnim, {
        toValue: 0,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false
      }).start(({ finished }) => {
        if (finished) {
          setShouldRenderButtons(false);
        }
      });
    }
  }, [isButtonsVisible]);

  useEffect(() => {
    actionSwitchAnim.setValue(0.92);
    Animated.spring(actionSwitchAnim, {
      toValue: 1,
      friction: 6,
      tension: 120,
      useNativeDriver: false
    }).start();
  }, [hasAssisted, hasDeclined]);

  const rawLat = Number(
    dispatch?.geo?.lat ??
      dispatch?.coords?.lat ??
      dispatch?.geolocalizacion?.lat ??
      dispatch?.ubicacion?.lat ??
      dispatch?.lat ??
      dispatch?.latitud ??
      0
  );
  const rawLng = Number(
    dispatch?.geo?.lng ??
      dispatch?.coords?.lng ??
      dispatch?.geolocalizacion?.lng ??
      dispatch?.ubicacion?.lng ??
      dispatch?.lng ??
      dispatch?.longitud ??
      0
  );
  const cleanLugar = cleanLugarDisplay(
    dispatch?.direccion || dispatch?.lugar || dispatch?.location || dispatch?.ubicacionTexto || ''
  );
  const dispatchComuna = String(dispatch?.comuna || comuna || '').trim();

  const geoOrigen = String(dispatch?.geo?.origen || '').trim().toUpperCase();
  const isDefaultCentralPlaceholder = geoOrigen === 'CENTRAL_DEFECTO';
  const hasDirectCoords = Boolean(
    rawLat !== 0 &&
      rawLng !== 0 &&
      !isNaN(rawLat) &&
      !isNaN(rawLng) &&
      Math.abs(rawLat) > 0.0001 &&
      Math.abs(rawLng) > 0.0001 &&
      (!isDefaultCentralPlaceholder ||
        Math.abs(rawLat - cuartelLat) > 0.00005 ||
        Math.abs(rawLng - cuartelLng) > 0.00005)
  );

  // Si el despacho tiene dirección escrita en CAD pero aún no tiene coordenadas exactas, geocodificar automáticamente
  useEffect(() => {
    if (hasDirectCoords || !cleanLugar || cleanLugar.length < 3) {
      setGeocodedCoords(null);
      return;
    }
    let cancelled = false;
    const coordMatch = cleanLugar.match(/(-?\d{1,2}\.\d{3,})\s*[,;/ ]\s*(-?\d{1,3}\.\d{3,})/);
    if (coordMatch) {
      const pLat = parseFloat(coordMatch[1]);
      const pLng = parseFloat(coordMatch[2]);
      if (!isNaN(pLat) && !isNaN(pLng)) {
        setGeocodedCoords({ lat: pLat, lng: pLng });
        return;
      }
    }

    const qParts = [cleanLugar];
    if (dispatchComuna) qParts.push(dispatchComuna);
    if (region) qParts.push(region);
    qParts.push('Chile');
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=cl&q=${encodeURIComponent(
      qParts.join(', ')
    )}`;
    fetch(url, { headers: { Accept: 'application/json' } })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (Array.isArray(data) && data[0]?.lat && data[0]?.lon) {
          setGeocodedCoords({
            lat: parseFloat(data[0].lat),
            lng: parseFloat(data[0].lon)
          });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [hasDirectCoords, cleanLugar, dispatchComuna, region]);

  const hasValidGps = Boolean(
    hasDirectCoords ||
      (geocodedCoords &&
        Math.abs(geocodedCoords.lat) > 0.0001 &&
        Math.abs(geocodedCoords.lng) > 0.0001)
  );

  const lat = hasDirectCoords
    ? rawLat
    : geocodedCoords?.lat
      ? geocodedCoords.lat
      : cuartelLat;
  const lng = hasDirectCoords
    ? rawLng
    : geocodedCoords?.lng
      ? geocodedCoords.lng
      : cuartelLng;

  const clave = dispatch?.clave || '10-0';
  const claveText =
    clave === '10-12' && dispatch?.claveApoyo
      ? `${clave} (${dispatch.claveApoyo})`
      : clave;
  const pinHex = getClavePinHex(clave);

  const horaStr = cleanSheetPrefix(dispatch?.horaStr || dispatch?.horaDespacho || '') || '--:--';
  const unidadesMap = dispatch?.unidades || {};

  const carrosList = (() => {
    if (Array.isArray(dispatch?.carros) && dispatch.carros.length > 0) {
      return dispatch.carros.map((c) => String(c).trim()).filter(Boolean);
    }
    if (typeof dispatch?.carros === 'string' && dispatch.carros.trim()) {
      return dispatch.carros.split(/[,/ ]+/).map((c) => c.trim()).filter(Boolean);
    }
    return Object.keys(unidadesMap);
  })();

  const hora67 = cleanSheetPrefix(dispatch?.hora67 || '');
  const operadorName = (dispatch?.quienDespacha || dispatch?.operadorInicial || dispatch?.operadorFinal || '').trim();

  // Pre-informe
  const rawPreinforme = String(dispatch?.preinforme || '').trim().replace(/---/g, '').trim();
  const hasPreinforme = rawPreinforme.length > 0 && !rawPreinforme.toLowerCase().includes('a la espera');
  const evacInfo = normalizeEvacuarMap(dispatch);
  const hasEvacPoint = Boolean(
    evacInfo?.evacuacion &&
    Number.isFinite(Number(evacInfo?.lat)) &&
    Number.isFinite(Number(evacInfo?.lng)) &&
    Math.abs(Number(evacInfo.lat)) > 0.0001 &&
    Math.abs(Number(evacInfo.lng)) > 0.0001
  );
  const evacLat = hasEvacPoint ? Number(evacInfo.lat) : 0;
  const evacLng = hasEvacPoint ? Number(evacInfo.lng) : 0;

  const handleOpenExternalMaps = () => {
    if (!hasValidGps && !cleanLugar) return;
    const label = cleanLugar
      ? `${clave}${dispatchComuna ? ` - ${cleanLugar}, ${dispatchComuna}` : ` - ${cleanLugar}`}`
      : `Emergencia ${clave}`;
    const geoUrl = hasValidGps
      ? `geo:${lat},${lng}?q=${lat},${lng}(${encodeURIComponent(label)})`
      : `geo:0,0?q=${encodeURIComponent(label)}`;
    const iosMapsUrl = hasValidGps
      ? `http://maps.apple.com/?ll=${lat},${lng}&q=${encodeURIComponent(label)}`
      : `http://maps.apple.com/?q=${encodeURIComponent(label)}`;
    const webUrl = hasValidGps
      ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`;

    try {
      if (typeof window !== 'undefined' && window.AndroidApp?.openExternalUrl) {
        window.AndroidApp.openExternalUrl(geoUrl);
        return;
      }
      if (typeof window !== 'undefined' && window.webkit?.messageHandlers?.iOSApp) {
        window.webkit.messageHandlers.iOSApp.postMessage({
          action: 'openExternalUrl',
          url: iosMapsUrl
        });
        return;
      }
    } catch (_) {}

    if (Platform.OS === 'web') {
      try {
        window.open(webUrl, '_blank', 'noopener,noreferrer');
        return;
      } catch (_) {}
    }

    Linking.openURL(webUrl).catch(() => {});
  };

  // Exact OSMDroid / GoogleMapsRoadmap color filter from IncidentMapPreview in TabScreens.kt
  // In card mode, center the marker inside the 180px visible map viewport (headerHeightPx + 90px from top)
  const targetMarkerYPx = isFullScreen ? 0 : Math.round((headerHeightPx || 106) + 90);
  const mapHtml = `
    <!DOCTYPE html>
    <html lang="es" class="notranslate" translate="no">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <meta name="google" content="notranslate" />
      <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
      <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
      <style>
        body, html, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: ${isDark ? '#140303' : '#F1F5F9'}; }
        ${
          isDark
            ? `.leaflet-tile-pane { filter: invert(85%) hue-rotate(180deg) saturate(25%) brightness(88%) contrast(115%); }`
            : ''
        }
        ${!hasValidGps ? `#map { filter: blur(4px); }` : ''}
        .kt-marker-wrap {
          position: relative;
          width: 68px;
          height: 68px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .kt-marker-halo {
          position: absolute;
          width: 64px;
          height: 64px;
          border-radius: 50%;
          background: ${pinHex}33;
          border: 1.8px solid ${pinHex}B3;
        }
        .kt-marker-core {
          position: relative;
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: ${pinHex};
          border: 2.5px solid #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-weight: 900;
          font-size: 15px;
          line-height: 1;
        }
        .leaflet-control-attribution { display: none !important; }
      </style>
    </head>
    <body class="notranslate" translate="no">
      <div id="map"></div>
      <script>
        const targetLat = ${lat};
        const targetLng = ${lng};
        const zoomLevel = 14.5;
        const targetYPx = ${targetMarkerYPx};
        const map = L.map('map', {
          center: [targetLat, targetLng],
          zoom: zoomLevel,
          zoomControl: false,
          dragging: false,
          touchZoom: false,
          scrollWheelZoom: false,
          doubleClickZoom: false
        });
        L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=es&x={x}&y={y}&z={z}', {
          maxZoom: 20,
          subdomains: ['0', '1', '2', '3']
        }).addTo(map);
        ${
          hasValidGps
            ? `
        const customIcon = L.divIcon({
          className: 'custom-kt-pin',
          html: '<div class="kt-marker-wrap"><div class="kt-marker-halo"></div><div class="kt-marker-core">!</div></div>',
          iconSize: [68, 68],
          iconAnchor: [34, 34]
        });
        L.marker([targetLat, targetLng], { icon: customIcon }).addTo(map);
        `
            : ''
        }
        ${
          hasEvacPoint
            ? `
        const evacIcon = L.divIcon({
          className: 'custom-evac-pin',
          html: '<div style="display:flex;flex-direction:column;align-items:center;"><div style="background:#10B981;color:#fff;font-weight:900;font-size:10px;padding:3px 7px;border-radius:8px;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.65);white-space:nowrap;">🛡️ EVACUACIÓN</div><div style="width:14px;height:14px;border-radius:50%;background:#10B981;border:2.5px solid #fff;margin-top:2px;"></div></div>',
          iconSize: [110, 42],
          iconAnchor: [55, 36]
        });
        L.marker([${evacLat}, ${evacLng}], { icon: evacIcon }).addTo(map);
        if (${hasValidGps ? 'true' : 'false'}) {
          L.polyline([[targetLat, targetLng], [${evacLat}, ${evacLng}]], {
            color: '#10B981',
            weight: 3.5,
            dashArray: '8, 6',
            opacity: 0.95
          }).addTo(map);
        }
        `
            : ''
        }
        function recenterToVisibleWindow() {
          map.invalidateSize({ animate: false });
          if (targetYPx > 0) {
            const size = map.getSize();
            if (size && size.y > 0) {
              const offsetY = (size.y / 2) - targetYPx;
              const projected = map.project([targetLat, targetLng], zoomLevel);
              const shiftedCenter = map.unproject(L.point(projected.x, projected.y + offsetY), zoomLevel);
              map.setView(shiftedCenter, zoomLevel, { animate: false });
              return;
            }
          }
          map.setView([targetLat, targetLng], zoomLevel, { animate: false });
        }
        recenterToVisibleWindow();
        setTimeout(recenterToVisibleWindow, 80);
        setTimeout(recenterToVisibleWindow, 250);
        setTimeout(recenterToVisibleWindow, 650);
        window.addEventListener('resize', recenterToVisibleWindow);
      </script>
    </body>
    </html>
  `;

  const renderMapWithPendingGlassOverlay = () => (
    <View style={styles.mapLayer} pointerEvents="none">
      {Platform.OS === 'web' ? (
        <iframe
          key={`map_${lat}_${lng}_${hasValidGps ? '1' : '0'}_${hasEvacPoint ? `${evacLat}_${evacLng}` : '0'}_${isDark ? 'd' : 'l'}_${pinHex}_${targetMarkerYPx}`}
          srcDoc={mapHtml}
          style={styles.iframe}
          title="IncidentMapPreview"
          frameBorder="0"
          scrolling="no"
        />
      ) : (
        <View style={styles.nativeMapPlaceholder}>
          {(() => {
            const { xTile, yTile } = latLngToTile(lat, lng, 15);
            return (
              <View style={{ width: 768, height: 768, flexDirection: 'column', opacity: hasValidGps ? 0.72 : 0.45 }}>
                {[-1, 0, 1].map((dy) => (
                  <View key={dy} style={{ flexDirection: 'row', width: 768, height: 256 }}>
                    {[-1, 0, 1].map((dx) => (
                      <Image
                        key={dx}
                        source={{ uri: `https://mt1.google.com/vt/lyrs=m&hl=es&x=${xTile + dx}&y=${yTile + dy}&z=15` }}
                        style={{ width: 256, height: 256 }}
                        resizeMode="cover"
                        blurRadius={hasValidGps ? 0 : 8}
                      />
                    ))}
                  </View>
                ))}
              </View>
            );
          })()}
        </View>
      )}
    </View>
  );

  // Si es pantalla completa (EmergencyFullscreenOverlay de V2), devuelve solo el lienzo inmersivo 100% edge-to-edge sin bordes ni tarjeta
  if (isFullScreen) {
    return (
      <View style={[StyleSheet.absoluteFillObject, { backgroundColor: isDark ? '#140202' : '#F8FAFC' }]}>
        {renderMapWithPendingGlassOverlay()}
      </View>
    );
  }

  const isPreDespacho = String(dispatch?.estado || '').toLowerCase().trim() === 'pre-despacho';

  const cardBorderColor = hasAssisted
    ? '#10B981'
    : isPreDespacho
      ? '#F59E0B'
      : isDark
        ? '#7F1D1D'
        : 'rgba(239, 68, 68, 0.5)';

  const rbProps = rbCardProps(cardIndex, { overflowVisible: true });

  return (
    <View
      dataSet={rbProps.dataSet}
      style={[styles.cardOuterShell, rbProps.webStyle]}
    >
      <View
        style={[
          styles.cardContainer,
          {
            backgroundColor: isPinkMode
              ? 'rgba(58, 12, 42, 0.64)'
              : isDark
                ? 'rgba(14, 18, 30, 0.62)'
                : 'rgba(255, 255, 255, 0.78)',
            borderColor: !hora67 ? 'transparent' : cardBorderColor,
            borderWidth: !hora67 ? 0 : 1
          }
        ]}
      >
        {/* ENCABEZADO-BOTÓN "ACTIVAR SCI" INCLUIDO DENTRO DEL CONTORNO ROJO GIRATORIO DEL DESPACHO */}
        {showSciTitleBar && typeof onPressSciTitleBar === 'function' ? (
          <TouchableOpacity
            activeOpacity={0.82}
            onPress={(e) => {
              triggerClickSpark(e, isSciActive ? '#10B981' : '#EF4444');
              onPressSciTitleBar();
            }}
            style={[
              styles.sciTitleHeaderBtn,
              maydayActive
                ? {
                    backgroundColor: '#DC2626',
                    borderBottomColor: 'rgba(253, 224, 71, 0.75)'
                  }
                : isSciActive
                  ? {
                      backgroundColor: isDark
                        ? 'rgba(6, 78, 59, 0.84)'
                        : 'rgba(209, 250, 229, 0.90)',
                      borderBottomColor: isDark
                        ? 'rgba(52, 211, 153, 0.42)'
                        : 'rgba(16, 185, 129, 0.40)'
                    }
                  : isPinkMode
                    ? {
                        backgroundColor: 'rgba(88, 18, 62, 0.84)',
                        borderBottomColor: 'rgba(244, 114, 182, 0.36)'
                      }
                    : isDark
                      ? {
                          backgroundColor: 'rgba(20, 14, 24, 0.84)',
                          borderBottomColor: 'rgba(239, 68, 68, 0.32)'
                        }
                      : {
                          backgroundColor: 'rgba(254, 242, 242, 0.90)',
                          borderBottomColor: 'rgba(239, 68, 68, 0.26)'
                        }
            ]}
          >
            <View style={styles.sciTitleHeaderLeft}>
              <Crosshair
                size={15}
                strokeWidth={2.6}
                color={
                  maydayActive
                    ? '#FFFFFF'
                    : isSciActive
                      ? isDark
                        ? '#34D399'
                        : '#047857'
                      : isPinkMode
                        ? '#F472B6'
                        : isDark
                          ? '#F87171'
                          : '#DC2626'
                }
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.sciTitleHeaderText,
                  {
                    color: maydayActive
                      ? '#FFFFFF'
                      : isSciActive
                        ? isDark
                          ? '#ECFDF5'
                          : '#064E3B'
                        : isPinkMode
                          ? '#FDF2F8'
                          : isDark
                            ? '#FEF2F2'
                            : '#991B1B'
                  }
                ]}
              >
                {maydayActive
                  ? '🆘 MAYDAY ACTIVO • INGRESAR A SCI'
                  : isSciActive
                    ? sciCiLabel
                      ? `SCI ACTIVO • CI: ${sciCiLabel}`
                      : 'SCI ACTIVO • INGRESAR'
                    : 'ACTIVAR SCI'}
              </Text>
            </View>

            <ChevronRight
              size={16}
              strokeWidth={2.7}
              color={
                maydayActive
                  ? '#FFFFFF'
                  : isSciActive
                    ? isDark
                      ? '#6EE7B7'
                      : '#047857'
                    : isPinkMode
                      ? '#F9A8D4'
                      : isDark
                        ? '#FCA5A5'
                        : '#DC2626'
              }
            />
          </TouchableOpacity>
        ) : null}

      <View style={styles.dispatchBodyWrapper}>
        {/* LAYER 0: MAP AS THE IMMERSIVE BACKGROUND CANVAS (Idéntico a DispatchItemCard en TabScreens.kt) */}
        {renderMapWithPendingGlassOverlay()}

        {/* LAYER 1: CONTENT WITH TOP & BOTTOM GRADIENT OVERLAYS (Idéntico a TabScreens.kt líneas 386-821) */}
        <View style={styles.contentColumn}>
        {/* TOP HEADER: Gradient fading downwards into transparency over the map */}
        <LinearGradient
          onLayout={(e) => {
            const h = e?.nativeEvent?.layout?.height;
            if (typeof h === 'number' && h > 40 && Math.abs(h - headerHeightPx) > 2) {
              setHeaderHeightPx(Math.round(h));
            }
          }}
          colors={
            isDark
              ? ['rgba(14, 18, 30, 0.88)', 'rgba(14, 18, 30, 0.78)', 'rgba(14, 18, 30, 0.56)', 'rgba(14, 18, 30, 0.22)', 'transparent']
              : ['rgba(255, 255, 255, 0.94)', 'rgba(255, 255, 255, 0.86)', 'rgba(255, 255, 255, 0.65)', 'rgba(255, 255, 255, 0.25)', 'transparent']
          }
          style={styles.topGradientBlock}
        >
          <View style={styles.topStatusRow}>
            <ShinyText
              text={
                hasAssisted
                  ? 'SALIENDO A SERVICIO'
                  : isPreDespacho
                    ? '🚨 PRE-DESPACHO EN PREPARACIÓN'
                    : '¡DESPACHO ACTIVO!'
              }
              isDarkMode={isDark}
              isPinkMode={isPinkMode}
              speed={3.0}
              style={[
                styles.statusAlertTitle,
                {
                  color: hasAssisted
                    ? '#10B981'
                    : isPreDespacho
                      ? '#F59E0B'
                      : isDark
                        ? '#EF4444'
                        : '#DC2626'
                }
              ]}
            />
            <Text style={[styles.horaText, { color: isDark ? '#CBD5E1' : '#64748B' }]}>
              {horaStr}
            </Text>
          </View>

          <DecryptedText
            text={claveText}
            duration={380}
            style={[styles.claveText, { color: isDark ? '#FFFFFF' : '#0F172A' }]}
          />

          <BlurText
            text={
              cleanLugar
                ? cleanLugar.toUpperCase()
                : isPreDespacho
                  ? 'CONFIGURANDO UBICACIÓN Y UNIDADES EN CENTRAL...'
                  : 'UBICACIÓN EN PROCESO DE GEORREFERENCIACIÓN'
            }
            style={[styles.direccionText, { color: isDark ? '#E2E8F0' : '#334155' }]}
            numberOfLines={2}
          />
        </LinearGradient>

        {/* CENTER VIEWPORT: 180dp transparent clickable area to view and tap the map (Sin etiqueta flotante extra) */}
        <TouchableOpacity
          style={styles.mapCenterViewport}
          activeOpacity={0.9}
          onPress={handleOpenExternalMaps}
        />

        {/* BOTTOM CONTROLS: Gradient fading upwards into transparency over the map */}
        <LinearGradient
          colors={
            isDark
              ? ['transparent', 'rgba(14, 18, 30, 0.28)', 'rgba(14, 18, 30, 0.68)', 'rgba(14, 18, 30, 0.86)', 'rgba(14, 18, 30, 0.92)']
              : ['transparent', 'rgba(255, 255, 255, 0.30)', 'rgba(255, 255, 255, 0.72)', 'rgba(255, 255, 255, 0.90)', 'rgba(255, 255, 255, 0.96)']
          }
          style={styles.bottomGradientBlock}
        >
          {/* 1. UNIDADES DESPACHADAS (FlowRow de mini-cards igual a TabScreens.kt líneas 513-605) */}
          <View style={styles.unitsFlowRow}>
            {carrosList.length === 0 ? (
              <Text style={[styles.emptyCarrosText, { color: isDark ? '#F87171' : '#DC2626' }]}>
                ---
              </Text>
            ) : carrosList.length === 1 && carrosList[0].toUpperCase() === 'PERSONAL' ? (
              <Text style={[styles.emptyCarrosText, { color: isDark ? '#F87171' : '#DC2626' }]}>
                🧑‍🚒 PERSONAL
              </Text>
            ) : (
              carrosList.map((carroName) => {
                const uData = unidadesMap[carroName] || {};
                const solConductor = String(uData.solicitudConductorAt || '').trim() || isSolicitudActiva(uData.solicitudConductorTimestamp);
                const solPersonal = String(uData.solicitudPersonalAt || '').trim() || isSolicitudActiva(uData.solicitudPersonalTimestamp);
                const emoji = getVehicleEmoji(carroName);

                return (
                  <View
                    key={carroName}
                    style={[
                      styles.unitChipCard,
                      {
                        backgroundColor: isDark ? 'rgba(0, 0, 0, 0.40)' : '#F8FAFC',
                        borderColor: isDark ? 'rgba(255, 255, 255, 0.20)' : '#CBD5E1'
                      }
                    ]}
                  >
                    <Text style={styles.unitEmoji}>{emoji}</Text>
                    <Text style={[styles.unitNameText, { color: isDark ? '#FFFFFF' : '#0F172A' }]}>
                      {carroName}
                    </Text>

                    {solConductor ? (
                      <View style={styles.badge1210}>
                        <Text style={styles.badge1210Text}>12-10</Text>
                      </View>
                    ) : null}

                    {solPersonal ? (
                      <View style={styles.badge66}>
                        <Text style={styles.badge66Text}>6-6</Text>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>

          {/* 1B. ASIGNACIÓN TÁCTICA SCI EN VIVO PARA EL BOMBERO (SECTOR / TAREA DE UNIDAD / AIRE ERA / MAYDAY) */}
          {sciAssignment?.sciActive &&
          (sciAssignment.maydayActive ||
            sciAssignment.mySector ||
            sciAssignment.myUnitSide ||
            sciAssignment.myUnitInstruction ||
            sciAssignment.myEra?.endsAt) ? (
            <View style={{ marginTop: 10, gap: 6 }}>
              {sciAssignment.maydayActive ? (
                <View
                  style={{
                    backgroundColor: 'rgba(220, 38, 38, 0.92)',
                    borderWidth: 1.5,
                    borderColor: '#FDE047',
                    borderRadius: 12,
                    paddingHorizontal: 10,
                    paddingVertical: 8
                  }}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>
                    🆘 ¡MAYDAY ACTIVO EN SECTOR {sciAssignment.maydayState?.sector || 'INTERIOR'}!
                  </Text>
                  {sciAssignment.maydayState?.bomberoLabel ? (
                    <Text style={{ color: '#FEF08A', fontSize: 10.5, fontWeight: '800', marginTop: 1 }}>
                      {sciAssignment.maydayState.bomberoLabel} — {sciAssignment.maydayState.motivo || 'Equipo RIT en acción'}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {sciAssignment.mySector || sciAssignment.myUnitSide || sciAssignment.myUnitInstruction ? (
                <View
                  style={{
                    backgroundColor: isDark ? 'rgba(6, 78, 59, 0.55)' : '#ECFDF5',
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(52, 211, 153, 0.55)' : '#6EE7B7',
                    borderRadius: 12,
                    paddingHorizontal: 10,
                    paddingVertical: 8
                  }}
                >
                  <Text
                    style={{
                      color: isDark ? '#6EE7B7' : '#065F46',
                      fontSize: 9.5,
                      fontWeight: '900',
                      letterSpacing: 0.5
                    }}
                  >
                    🧭 TU ASIGNACIÓN SCI{sciAssignment.ciLabel ? ` • CI: ${sciAssignment.ciLabel}` : ''}
                  </Text>
                  <Text
                    style={{
                      color: isDark ? '#FFFFFF' : '#064E3B',
                      fontSize: 12,
                      fontWeight: '900',
                      marginTop: 2
                    }}
                  >
                    {sciAssignment.mySector
                      ? `SECTOR ${sciAssignment.mySector}`
                      : sciAssignment.myUnitSide
                        ? `${sciAssignment.myUnitId ? `${sciAssignment.myUnitId} • ` : ''}LADO ${sciAssignment.myUnitSide}`
                        : sciAssignment.myUnitId || 'EN TERRENO'}
                    {sciAssignment.myUnitInstruction ? ` — ${sciAssignment.myUnitInstruction}` : ''}
                  </Text>
                </View>
              ) : null}

              {sciAssignment.myEra?.endsAt
                ? (() => {
                    const remSec = Math.max(
                      0,
                      Math.ceil((Number(sciAssignment.myEra.endsAt) - nowTick) / 1000)
                    );
                    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
                    const ss = String(remSec % 60).padStart(2, '0');
                    const isCrit = remSec <= 300;
                    return (
                      <View
                        style={{
                          backgroundColor: isCrit
                            ? 'rgba(185, 28, 28, 0.88)'
                            : isDark
                              ? 'rgba(8, 51, 68, 0.68)'
                              : '#E0F2FE',
                          borderWidth: 1,
                          borderColor: isCrit ? '#FDE047' : '#38BDF8',
                          borderRadius: 12,
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between'
                        }}
                      >
                        <Text
                          style={{
                            color: isCrit ? '#FFFFFF' : isDark ? '#BAE6FD' : '#0C4A6E',
                            fontSize: 10.5,
                            fontWeight: '900'
                          }}
                        >
                          {isCrit ? '🚨 RESERVA CRÍTICA DE AIRE ERA' : '🫁 TU AIRE ERA RESTANTE'}
                        </Text>
                        <Text
                          style={{
                            color: isCrit ? '#FEF08A' : isDark ? '#FFFFFF' : '#0369A1',
                            fontSize: 13.5,
                            fontWeight: '900'
                          }}
                        >
                          {mm}:{ss}
                        </Text>
                      </View>
                    );
                  })()
                : null}
            </View>
          ) : null}

          {/* 2. PRE-INFORME (Debajo de unidades despachadas, igual a TabScreens.kt líneas 608-641) */}
          {hasPreinforme ? (
            <View
              style={[
                styles.preinformeCard,
                {
                  backgroundColor: isDark ? 'rgba(0, 0, 0, 0.30)' : '#F8FAFC',
                  borderColor: isDark ? 'rgba(255, 255, 255, 0.15)' : '#E2E8F0'
                }
              ]}
            >
              <Text style={[styles.preinformeHeader, { color: isDark ? '#94A3B8' : '#64748B' }]}>
                📋 PRE-INFORME:
              </Text>
              <Text style={[styles.preinformeBody, { color: isDark ? '#FFFFFF' : '#0F172A' }]}>
                {rawPreinforme}
              </Text>
            </View>
          ) : null}

          {/* 3. CONTROL DE EMERGENCIA (6-7) */}
          {hora67 ? (
            <View style={styles.control67Banner}>
              <Text style={[styles.control67Text, { color: isDark ? '#34D399' : '#047857' }]}>
                ✓ CONTROL DE EMERGENCIA (6-7): {hora67}
              </Text>
            </View>
          ) : null}

          {/* 4. BOTONES DE ACCIÓN CON ANIMACIÓN EXACTA KOTLIN (AnimatedVisibility 300ms/200ms + Spring) */}
          {shouldRenderButtons ? (
            <Animated.View
              style={[
                styles.actionButtonsWrapper,
                {
                  opacity: visibilityAnim,
                  maxHeight: visibilityAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 68]
                  }),
                  marginTop: visibilityAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 12]
                  }),
                  transform: [
                    {
                      translateY: visibilityAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [22, 0]
                      })
                    },
                    {
                      scale: actionSwitchAnim
                    }
                  ]
                }
              ]}
            >
              {hasAssisted ? (
                <HoldButton
                  label="✓ ASISTIENDO • MANTENER PARA CANCELAR"
                  holdingLabel="SOLTAR PARA SEGUIR ASISTIENDO..."
                  durationMs={680}
                  height={46}
                  fontSize={11.5}
                  color="#D97706"
                  bgColor="rgba(16, 185, 129, 0.22)"
                  borderColor="rgba(52, 211, 153, 0.60)"
                  textColor="#FFFFFF"
                  onComplete={() => {
                    const fn =
                      typeof onCancelarAsistencia === 'function' ? onCancelarAsistencia : onAsistir;
                    fn();
                    emitSentinelToast('Asistencia cancelada', 'warning');
                  }}
                />
              ) : (
                <AgentGateActions
                  respondedState={hasDeclined ? 'NO_ASISTE' : null}
                  isDarkMode={isDark}
                  showHeader
                  gateTitle="COMPUERTA DE RESPUESTA • CONFIRMAR ASISTENCIA"
                  onApprove={() => {
                    onAsistir();
                    emitSentinelToast('Asistencia confirmada — GPS en ruta activo', 'success');
                  }}
                  onDeny={() => {
                    onNoAsistir();
                    emitSentinelToast('Registrado: No asiste al servicio', 'warning');
                  }}
                  approveLabel="ASISTIR"
                  denyLabel="NO ASISTIR"
                />
              )}
            </Animated.View>
          ) : null}
        </LinearGradient>
      </View>
      </View>
      </View>

      {/* CONTORNO ROJO GIRATORIO + HALO QUE MANCHA TODO EL CONTORNO (ENVOLVIENDO TAMBIÉN EL TÍTULO DE SCI) */}
      {!hora67 ? <GeminiLiveRing variant="dispatch-red" borderRadius={20} /> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  cardOuterShell: {
    width: '100%',
    borderRadius: 20,
    position: 'relative',
    overflow: 'visible',
    marginVertical: 2
  },
  cardContainer: {
    width: '100%',
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    marginBottom: 0,
    zIndex: 2,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px) saturate(165%)',
          WebkitBackdropFilter: 'blur(16px) saturate(165%)',
          boxShadow: '0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
        }
      : {})
  },
  mapLayer: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%'
  },
  dispatchBodyWrapper: {
    position: 'relative',
    width: '100%'
  },
  sciTitleHeaderBtn: {
    width: '100%',
    minHeight: 42,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 15
  },
  sciTitleHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingLeft: 16,
    paddingRight: 6
  },
  sciTitleHeaderText: {
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.8,
    textTransform: 'uppercase'
  },
  iframe: {
    width: '100%',
    height: '100%',
    border: 'none',
    pointerEvents: 'none'
  },
  nativeMapPlaceholder: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#140303',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  contentColumn: {
    width: '100%',
    justifyContent: 'space-between',
    zIndex: 10
  },
  topGradientBlock: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14
  },
  topStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4
  },
  statusAlertTitle: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5
  },
  horaText: {
    fontSize: 12,
    fontWeight: '700'
  },
  claveText: {
    fontSize: 34,
    fontWeight: '900',
    lineHeight: 38
  },
  direccionText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
    minHeight: 34,
    marginTop: 2
  },
  mapCenterViewport: {
    height: 172,
    width: '100%'
  },
  bottomGradientBlock: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 14
  },
  unitsFlowRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    minHeight: 36,
    alignItems: 'center'
  },
  unitChipCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 34,
    minWidth: 74,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    gap: 6,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(14px) saturate(160%)',
          WebkitBackdropFilter: 'blur(14px) saturate(160%)'
        }
      : {})
  },
  unitEmoji: {
    fontSize: 15
  },
  unitNameText: {
    fontSize: 13,
    fontWeight: '900'
  },
  badge1210: {
    backgroundColor: 'rgba(245, 158, 11, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.70)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2
  },
  badge1210Text: {
    fontSize: 9,
    fontWeight: '900',
    color: '#FBBF24'
  },
  badge66: {
    backgroundColor: 'rgba(59, 130, 246, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.70)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2
  },
  badge66Text: {
    fontSize: 9,
    fontWeight: '900',
    color: '#60A5FA'
  },
  emptyCarrosText: {
    fontSize: 13,
    fontWeight: '900'
  },
  preinformeCard: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 10
  },
  preinformeHeader: {
    fontSize: 10,
    fontWeight: '700'
  },
  preinformeBody: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2
  },
  control67Banner: {
    marginTop: 10,
    backgroundColor: 'rgba(16, 185, 129, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.30)',
    borderRadius: 8,
    padding: 8,
    alignItems: 'center'
  },
  control67Text: {
    fontSize: 11,
    fontWeight: '900'
  },
  actionButtonsWrapper: {
    width: '100%',
    overflow: 'hidden'
  },
  buttonsRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%'
  },
  btnAsistirKotlin: {
    flex: 1,
    height: 46,
    backgroundColor: '#881A1A',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnAsistirText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#FFFFFF'
  },
  btnNoAsistirKotlin: {
    flex: 1,
    height: 46,
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: 'rgba(239, 68, 68, 0.50)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnNoAsistirDeclinedKotlin: {
    backgroundColor: '#EF4444',
    borderColor: '#EF4444'
  },
  btnNoAsistirText: {
    fontSize: 13,
    fontWeight: '900'
  },
  btnCancelarAsistencia: {
    width: '100%',
    height: 46,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.50)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnCancelarAsistenciaText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#EF4444'
  },
  consoleOperatorBadge: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center'
  },
  consoleOperatorText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5
  }
});
