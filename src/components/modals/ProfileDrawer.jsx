import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  View, 
  Text, 
  StyleSheet, 
  Modal, 
  TouchableOpacity, 
  TouchableWithoutFeedback, 
  Image, 
  ScrollView, 
  TextInput, 
  Animated, 
  Easing,
  Dimensions, 
  Platform 
} from 'react-native';
import { 
  X, 
  Lock, 
  LockOpen, 
  Moon, 
  Sun,
  Plane, 
  CheckCircle, 
  AlertCircle,
  HeartPulse,
  Crosshair,
  Sparkles,
  Smartphone,
  Sliders
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAuthStore, formatProfilePhotoUrl } from '../../store/useAuthStore';
import { AutoStatusConfigModal } from './AutoStatusConfigModal';
import { SENTINEL_ONE_VERSION_DISPLAY } from '../../config/version';
import { triggerClickSpark, emitSentinelToast } from '../reactbits/ReactBitsKit';
import { SentinelSlideButton } from '../common/SentinelSlideButton';
import { useLicenseStore } from '../../store/useLicenseStore';
import { useDispatchStore } from '../../store/useDispatchStore';
import {
  hasCommanderPrivileges,
  hasMedSystemAccess,
  isUserActiveCentralOperator,
  formatCanonicalInstitutionTitle,
  normalizeInstitutionType,
  normalizeInstitutionModulesConfig
} from '../../shared/sentinelCore';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const DRAWER_WIDTH = Math.min(320, SCREEN_WIDTH * 0.82);

let drawerKeyframesInjected = false;
function ensureDrawerKeyframes() {
  if (drawerKeyframesInjected || typeof document === 'undefined') return;
  drawerKeyframesInjected = true;
  try {
    const styleEl = document.createElement('style');
    styleEl.id = 'sentinel-profile-drawer-keyframes';
    styleEl.textContent = `
      @keyframes sentinelDrawerBackdropIn {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes sentinelDrawerBackdropOut {
        0% { opacity: 1; }
        100% { opacity: 0; }
      }
      @keyframes sentinelDrawerSlideIn {
        0% { transform: translate3d(-104%, 0, 0); opacity: 0.85; }
        100% { transform: translate3d(0, 0, 0); opacity: 1; }
      }
      @keyframes sentinelDrawerSlideOut {
        0% { transform: translate3d(0, 0, 0); opacity: 1; }
        100% { transform: translate3d(-104%, 0, 0); opacity: 0.85; }
      }
      [data-sentinel-drawer="in"] {
        pointer-events: auto;
        animation: sentinelDrawerSlideIn 285ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      [data-sentinel-drawer="out"] {
        pointer-events: none;
        animation: sentinelDrawerSlideOut 220ms cubic-bezier(0.4, 0, 0.2, 1) both;
      }
    `;
    document.head.appendChild(styleEl);
  } catch (_) {}
}

function readAndroidQuickTilesAddedStateSync() {
  try {
    if (typeof window === 'undefined') {
      return { statusTileAdded: false, gateTileAdded: false };
    }
    if (typeof window.AndroidApp?.getQuickTilesAddedStateJson === 'function') {
      const raw = window.AndroidApp.getQuickTilesAddedStateJson();
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          statusTileAdded: Boolean(parsed?.statusTileAdded),
          gateTileAdded: Boolean(parsed?.gateTileAdded)
        };
      }
    }
    if (window.__SENTINEL_QUICK_TILES_STATE__) {
      return {
        statusTileAdded: Boolean(window.__SENTINEL_QUICK_TILES_STATE__.statusTileAdded),
        gateTileAdded: Boolean(window.__SENTINEL_QUICK_TILES_STATE__.gateTileAdded)
      };
    }
  } catch (_) {}
  return { statusTileAdded: false, gateTileAdded: false };
}

export const ProfileDrawer = ({
  visible,
  onClose,
  onOpenSentinelMed,
  autoConfigBtnRef,
  highlightAutoConfigGuide = false,
  forceOpenAutoConfigTick = 0,
  onAutoConfigModalOpenChange,
  onRequestAutoConfigHelp
}) => {
  const { 
    user, 
    isDarkMode, 
    setDarkMode,
    isPinkMode = false,
    setPinkMode,
    isAirplaneMode, 
    setAirplaneMode,
    isComunaAutoAlertEnabled = true,
    statusScheduleConfig,
    changePassword,
    refreshUserProfile
  } = useAuthStore();
  const { logoUrl, clientName, nombreMostrar, comuna, tipoInstitucion, modulosSistema } = useLicenseStore();
  const { 
    openDoorIoT, 
    closeCentralOperatorSession, 
    centralOperatorName, 
    centralOperatorId, 
    centralOperatorRadial,
    isCentralActive,
    firefightersList
  } = useDispatchStore();

  const isWeb = Platform.OS === 'web' || typeof document !== 'undefined';
  if (isWeb) {
    ensureDrawerKeyframes();
  }

  const slideAnim = useRef(new Animated.Value(-DRAWER_WIDTH)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [keepMountedForExit, setKeepMountedForExit] = useState(false);
  const [isWebClosing, setIsWebClosing] = useState(false);
  const prevVisibleRef = useRef(Boolean(visible));
  const isClosingRef = useRef(false);
  const closeTimerRef = useRef(null);

  const isClosingNow = isWebClosing || (!visible && (prevVisibleRef.current || keepMountedForExit));
  const shouldRenderDrawer = Boolean(visible || isClosingNow);

  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [autoConfigModalVisible, setAutoConfigModalVisible] = useState(false);
  const drawerScrollRef = useRef(null);
  const lastHandledAutoConfigTickRef = useRef(0);

  useEffect(() => {
    if (typeof onAutoConfigModalOpenChange === 'function') {
      onAutoConfigModalOpenChange(Boolean(autoConfigModalVisible));
    }
  }, [autoConfigModalVisible, onAutoConfigModalOpenChange]);

  useEffect(() => {
    if (highlightAutoConfigGuide && visible) {
      try {
        drawerScrollRef.current?.scrollTo?.({ y: 0, animated: false });
      } catch (_) {}
    }
  }, [highlightAutoConfigGuide, visible]);

  useEffect(() => {
    if (
      forceOpenAutoConfigTick > 0 &&
      forceOpenAutoConfigTick !== lastHandledAutoConfigTickRef.current
    ) {
      lastHandledAutoConfigTickRef.current = forceOpenAutoConfigTick;
      if (visible && !isClosingRef.current) {
        runAnimatedCloseWithCallback(() => {
          setAutoConfigModalVisible(true);
        });
      } else {
        setAutoConfigModalVisible(true);
      }
    }
  }, [forceOpenAutoConfigTick, visible]);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [passError, setPassError] = useState('');
  const [passSuccess, setPassSuccess] = useState('');
  const [isDoorOpening, setIsDoorOpening] = useState(false);
  const [quickTilesAdded, setQuickTilesAdded] = useState(() =>
    readAndroidQuickTilesAddedStateSync()
  );
  const pinkHoldTimerRef = useRef(null);
  const pinkHoldTriggeredRef = useRef(false);
  const lastThemePressEvtRef = useRef(null);

  useEffect(() => {
    return () => {
      if (pinkHoldTimerRef.current) {
        clearTimeout(pinkHoldTimerRef.current);
        pinkHoldTimerRef.current = null;
      }
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const syncTilesState = (evt) => {
      if (evt?.detail && typeof evt.detail === 'object') {
        setQuickTilesAdded({
          statusTileAdded: Boolean(evt.detail.statusTileAdded),
          gateTileAdded: Boolean(evt.detail.gateTileAdded)
        });
        return;
      }
      setQuickTilesAdded(readAndroidQuickTilesAddedStateSync());
    };

    syncTilesState();
    const delayedRefresh = visible ? setTimeout(() => syncTilesState(), 350) : null;

    window.addEventListener('sentinelQuickTilesState', syncTilesState);
    window.addEventListener('focus', syncTilesState);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', syncTilesState);
    }

    return () => {
      if (delayedRefresh) clearTimeout(delayedRefresh);
      window.removeEventListener('sentinelQuickTilesState', syncTilesState);
      window.removeEventListener('focus', syncTilesState);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', syncTilesState);
      }
    };
  }, [visible]);

  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (visible) {
      isClosingRef.current = false;
      prevVisibleRef.current = true;
      setIsWebClosing(false);
      setKeepMountedForExit(true);
      if (!isWeb) {
        slideAnim.stopAnimation();
        fadeAnim.stopAnimation();
        slideAnim.setValue(-DRAWER_WIDTH);
        fadeAnim.setValue(0);
        Animated.parallel([
          Animated.timing(slideAnim, {
            toValue: 0,
            duration: 240,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true
          }),
          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 240,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true
          })
        ]).start();
      }
    } else if (prevVisibleRef.current || keepMountedForExit) {
      prevVisibleRef.current = false;
      isClosingRef.current = true;
      if (!isWeb) {
        slideAnim.stopAnimation();
        fadeAnim.stopAnimation();
        Animated.parallel([
          Animated.timing(slideAnim, {
            toValue: -DRAWER_WIDTH,
            duration: 200,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: true
          }),
          Animated.timing(fadeAnim, {
            toValue: 0,
            duration: 200,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: true
          })
        ]).start(() => {
          isClosingRef.current = false;
          setKeepMountedForExit(false);
        });
      } else {
        setIsWebClosing(true);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          isClosingRef.current = false;
          setIsWebClosing(false);
          setKeepMountedForExit(false);
        }, 180);
      }
    }
  }, [visible]);

  const runAnimatedCloseWithCallback = (afterCloseCb) => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    if (isWeb) {
      setIsWebClosing(true);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        isClosingRef.current = false;
        prevVisibleRef.current = false;
        setIsWebClosing(false);
        setKeepMountedForExit(false);
        if (onClose) onClose();
        if (afterCloseCb) afterCloseCb();
      }, 175);
      return;
    }
    slideAnim.stopAnimation();
    fadeAnim.stopAnimation();
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: -DRAWER_WIDTH,
        duration: 200,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true
      }),
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 200,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true
      })
    ]).start(() => {
      isClosingRef.current = false;
      prevVisibleRef.current = false;
      setKeepMountedForExit(false);
      if (onClose) onClose();
      if (afterCloseCb) afterCloseCb();
    });
  };

  const handleAnimatedClose = () => {
    runAnimatedCloseWithCallback(null);
  };

  const liveUser = useMemo(() => {
    if (!user || !Array.isArray(firefightersList) || firefightersList.length === 0) return null;
    const myIdReg = String(user.idRegistro || '').trim();
    const uName = String(user.nombreBombero || user.nombre || '').trim().toUpperCase();
    return (
      (myIdReg && firefightersList.find(p => String(p.idRegistro).trim() === myIdReg)) ||
      (!myIdReg && uName && firefightersList.find(p => String(p.nombreBombero || p.nombre || '').trim().toUpperCase() === uName)) ||
      null
    );
  }, [user, firefightersList]);

  const triggerHaptic = (style = 'medium') => {
    try {
      if (Platform.OS !== 'web') {
        if (style === 'heavy') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        else if (style === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      }
    } catch (e) {}
  };

  const handleOpenDoor = async () => {
    if (isDoorOpening) return;
    triggerHaptic('success');
    setIsDoorOpening(true);
    const startedAt = Date.now();
    let ok = false;
    try {
      const res = await Promise.race([
        openDoorIoT(),
        new Promise((resolve) => setTimeout(() => resolve({ success: false, timeout: true }), 4200))
      ]);
      ok = Boolean(res?.success);
    } catch (_) {
      ok = false;
    } finally {
      if (!ok) {
        try {
          if (typeof window !== 'undefined' && typeof window.AndroidApp?.showToast === 'function') {
            window.AndroidApp.showToast('Sin conexión para enviar apertura de portón.');
          }
        } catch (_) {}
      }
      const remaining = Math.max(0, (ok ? 1750 : 600) - (Date.now() - startedAt));
      setTimeout(() => {
        setIsDoorOpening(false);
      }, remaining);
    }
  };

  const handleCloseCentralSession = async () => {
    triggerHaptic('heavy');
    await closeCentralOperatorSession();
    handleAnimatedClose();
  };

  const handleChangePassword = async () => {
    triggerHaptic('medium');
    setPassError('');
    setPassSuccess('');

    const res = await changePassword(currentPass, newPass, confirmPass);
    if (!res.success) {
      setPassError(res.error || 'Error al actualizar contraseña');
      return;
    }

    setPassSuccess(res.message || '¡Clave actualizada correctamente!');
    setTimeout(() => {
      setShowPasswordChange(false);
      setCurrentPass('');
      setNewPass('');
      setConfirmPass('');
      setPassSuccess('');
    }, 1500);
  };

  useLayoutEffect(() => {
    if (!isWeb || !shouldRenderDrawer || typeof window === 'undefined') return undefined;
    window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ =
      Number(window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ || 0) + 1;
    return () => {
      window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ = Math.max(
        0,
        Number(window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ || 1) - 1
      );
    };
  }, [isWeb, shouldRenderDrawer]);

  if (!shouldRenderDrawer) {
    return (
      <AutoStatusConfigModal
        visible={autoConfigModalVisible}
        onClose={() => setAutoConfigModalVisible(false)}
        onRequestHelp={onRequestAutoConfigHelp}
      />
    );
  }

  const displayName = liveUser?.nombreBombero || user?.nombreBombero || user?.nombre || 'BOMBERO';
  const displayCargo = liveUser?.cargo || user?.cargo || 'Voluntario';
  const idReg = liveUser?.idRegistro || user?.idRegistro || user?.idRadial || '1';
  const idRad = liveUser?.idRadial || user?.idRadial || '1';

  const isComandante =
    hasCommanderPrivileges(liveUser) ||
    hasCommanderPrivileges(user) ||
    String(idRad).trim() === '1' ||
    String(idRad).trim() === '01' ||
    displayCargo.toUpperCase().includes('COMANDANTE');
  const isMyCentralTurn =
    Boolean(isCentralActive) ||
    isUserActiveCentralOperator(
      liveUser || user,
      {
        estado: centralOperatorId || centralOperatorName ? 'activo' : 'cerrado',
        idRegistro: String(centralOperatorId ?? '').trim(),
        idRadial: String(centralOperatorRadial ?? '').trim(),
        nombreBombero: String(centralOperatorName || '').trim()
      },
      firefightersList
    );

  const hasPuertaPermission =
    user?.puerta === true ||
    user?.Puerta === true ||
    liveUser?.puerta === true ||
    liveUser?.Puerta === true ||
    user?.puerta === 1 ||
    liveUser?.puerta === 1 ||
    String(user?.puerta ?? '').trim().toLowerCase() === 'true' ||
    String(liveUser?.puerta ?? '').trim().toLowerCase() === 'true' ||
    String(user?.puerta ?? '').trim().toUpperCase() === 'SI' ||
    String(liveUser?.puerta ?? '').trim().toUpperCase() === 'SI';

  const effectiveTipo = normalizeInstitutionType(
    tipoInstitucion,
    nombreMostrar || clientName
  );
  const liveOneModules =
    (typeof window !== 'undefined' && window.__SENTINEL_ONE_MODULES_CFG__) ||
    normalizeInstitutionModulesConfig(modulosSistema, effectiveTipo).one ||
    {};
  const allowEstados0809 = liveOneModules.estados0809 !== false;
  const allowPortonRemoto = liveOneModules.portonRemoto !== false;
  const allowModuloMed = liveOneModules.moduloMed !== false;

  const canOpenDoor =
    allowPortonRemoto && (isComandante || isMyCentralTurn || isCentralActive || hasPuertaPermission);
  const hasAndroidQuickTilesBridge = Boolean(
    typeof window !== 'undefined' &&
      typeof window.AndroidApp?.requestAddStatusQuickTile === 'function'
  );
  const showAddStatusTileBtn = Boolean(
    allowEstados0809 && hasAndroidQuickTilesBridge && !quickTilesAdded.statusTileAdded
  );
  const showAddGateTileBtn = Boolean(
    hasAndroidQuickTilesBridge && canOpenDoor && !quickTilesAdded.gateTileAdded
  );
  const showAndroidQuickTilesSection = Boolean(
    showAddStatusTileBtn || showAddGateTileBtn
  );
  const canOpenMed = Boolean(
    allowModuloMed && (hasMedSystemAccess(liveUser) || hasMedSystemAccess(user))
  );
  const canCloseOp = Boolean(centralOperatorName) && (isComandante || isMyCentralTurn || displayCargo.toUpperCase().includes('OPERADOR'));

  const photoUri = formatProfilePhotoUrl(liveUser?.foto || user?.foto);
  const institutionTitle = formatCanonicalInstitutionTitle(
    comuna || nombreMostrar || clientName || 'INSTITUCIÓN',
    { tipoInstitucion: effectiveTipo }
  );
  const hasExplicitRadial = Boolean(
    String(liveUser?.idRadial ?? user?.idRadial ?? '').trim()
  );
  const showRadialBadgeCard = effectiveTipo === 'BOMBEROS' || hasExplicitRadial;

  const unifiedBtnSurface = isPinkMode
    ? {
        backgroundColor: 'rgba(88, 18, 62, 0.48)',
        borderColor: 'rgba(244, 114, 182, 0.36)'
      }
    : isDarkMode
      ? {
          backgroundColor: 'rgba(15, 23, 42, 0.44)',
          borderColor: 'rgba(255, 255, 255, 0.16)'
        }
      : {
          backgroundColor: 'rgba(255, 255, 255, 0.62)',
          borderColor: 'rgba(15, 23, 42, 0.14)'
        };

  const unifiedPrimaryText = isPinkMode ? '#FDF2F8' : isDarkMode ? '#F8FAFC' : '#0F172A';
  const unifiedMutedText = isPinkMode ? '#F9A8D4' : isDarkMode ? '#CBD5E1' : '#475569';

  const drawerPanelElement = (
      <Animated.View
        dataSet={{
          rbTheme: '1',
          ...(isWeb ? { sentinelDrawer: isClosingNow ? 'out' : 'in' } : {})
        }}
        style={[
          styles.drawerPanel,
          {
            zIndex: 2,
            backgroundColor: isPinkMode
              ? 'rgba(42, 8, 30, 0.72)'
              : isDarkMode
                ? 'rgba(10, 15, 26, 0.68)'
                : 'rgba(248, 250, 252, 0.84)',
            borderRightColor: isPinkMode
              ? 'rgba(244, 114, 182, 0.42)'
              : isDarkMode
                ? 'rgba(255, 255, 255, 0.18)'
                : 'rgba(15, 23, 42, 0.12)',
            ...(isWeb ? null : { transform: [{ translateX: slideAnim }] })
          }
        ]}
      >
          <ScrollView 
            ref={drawerScrollRef}
            style={styles.scrollBody} 
            contentContainerStyle={styles.scrollContent} 
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.mainStack}>
              {/* Nombre del Cuerpo de Bomberos justo bajo la barra de notificaciones */}
              <Text
                style={[
                  styles.corpsHeaderTitle,
                  {
                    color: isPinkMode
                      ? 'rgba(252, 231, 243, 0.90)'
                      : isDarkMode
                        ? 'rgba(248, 250, 252, 0.85)'
                        : '#334155'
                  }
                ]}
                numberOfLines={1}
              >
                {institutionTitle}
              </Text>

              {/* Cabecera del Perfil */}
              <View style={styles.headerRow}>
                <View style={styles.headerInfoLeft}>
                  <View style={styles.avatarBorder}>
                    {photoUri ? (
                      <Image source={{ uri: photoUri }} style={styles.avatarImage} />
                    ) : logoUrl ? (
                      <Image source={{ uri: logoUrl }} style={styles.avatarImage} />
                    ) : (
                      <Image source={require('../../../assets/LOGO_SENTINEL.png')} style={styles.avatarImage} />
                    )}
                  </View>

                  <View style={styles.nameContainer}>
                    <Text
                      style={[
                        styles.userNameText,
                        { color: unifiedPrimaryText }
                      ]}
                      numberOfLines={2}
                    >
                      {displayName.toUpperCase()}
                    </Text>
                    <Text style={styles.userCargoText} numberOfLines={1}>
                      {displayCargo.toUpperCase()}
                    </Text>
                  </View>
                </View>

                <TouchableOpacity 
                  style={[styles.closeBtn, unifiedBtnSurface]}
                  onPress={() => {
                    triggerHaptic('light');
                    handleAnimatedClose();
                  }}
                  activeOpacity={0.75}
                >
                  <X size={16} color={unifiedPrimaryText} />
                </TouchableOpacity>
              </View>

              <View
                style={[
                  styles.divider,
                  { backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : '#E2E8F0' }
                ]}
              />

              {/* SECCIÓN 1: IDENTIFICACIÓN OFICIAL (MISMO DISEÑO UNIFICADO DE BOTÓN) */}
              <Text style={[styles.sectionTitle, { marginTop: 0 }]}>IDENTIFICACIÓN OFICIAL</Text>
              <View style={styles.twoColRow}>
                <View dataSet={{ rbTheme: '1' }} style={[styles.unifiedBtn, styles.idUnifiedCard, unifiedBtnSurface]}>
                  <Text style={[styles.idInlineLabel, { color: unifiedMutedText }]}>REGISTRO</Text>
                  <Text style={[styles.idInlineValue, { color: unifiedPrimaryText }]}>{idReg}</Text>
                </View>

                {showRadialBadgeCard ? (
                  <View dataSet={{ rbTheme: '1' }} style={[styles.unifiedBtn, styles.idUnifiedCard, unifiedBtnSurface]}>
                    <Text style={[styles.idInlineLabel, { color: unifiedMutedText }]}>ID RADIAL</Text>
                    <Text style={[styles.idInlineValue, { color: '#EF4444' }]}>{idRad}</Text>
                  </View>
                ) : null}
              </View>

              {/* SECCIÓN 2: MODO VISUAL Y MODO AVIÓN LADO A LADO (SOLO ÍCONO, MISMO DISEÑO DE BOTÓN) */}
              <Text style={styles.sectionTitle}>MODO VISUAL Y NOTIFICACIONES</Text>
              <View style={styles.twoColRow}>
                <TouchableOpacity
                  dataSet={{ rbTheme: '1' }}
                  style={[
                    styles.unifiedBtn,
                    styles.halfBtn,
                    isPinkMode
                      ? {
                          backgroundColor: 'rgba(236, 72, 153, 0.28)',
                          borderColor: 'rgba(244, 114, 182, 0.72)'
                        }
                      : unifiedBtnSurface
                  ]}
                  onPressIn={(e) => {
                    lastThemePressEvtRef.current = {
                      clientX: e?.nativeEvent?.pageX || e?.clientX || 110,
                      clientY: e?.nativeEvent?.pageY || e?.clientY || 320
                    };
                    pinkHoldTriggeredRef.current = false;
                    if (pinkHoldTimerRef.current) {
                      clearTimeout(pinkHoldTimerRef.current);
                      pinkHoldTimerRef.current = null;
                    }
                    // Easter Egg: mantener presionado 5 segundos en Modo Oscuro activa Modo Rosado
                    if (isDarkMode && !isPinkMode && typeof setPinkMode === 'function') {
                      pinkHoldTimerRef.current = setTimeout(() => {
                        pinkHoldTimerRef.current = null;
                        pinkHoldTriggeredRef.current = true;
                        triggerHaptic('success');
                        triggerClickSpark(lastThemePressEvtRef.current, '#F472B6');
                        setPinkMode(true);
                      }, 5000);
                    }
                  }}
                  onPressOut={() => {
                    if (pinkHoldTimerRef.current) {
                      clearTimeout(pinkHoldTimerRef.current);
                      pinkHoldTimerRef.current = null;
                    }
                  }}
                  onPress={(e) => {
                    if (pinkHoldTriggeredRef.current) {
                      pinkHoldTriggeredRef.current = false;
                      return;
                    }
                    triggerHaptic('medium');
                    if (isPinkMode && typeof setPinkMode === 'function') {
                      triggerClickSpark(e, '#60A5FA');
                      setPinkMode(false);
                      return;
                    }
                    triggerClickSpark(e, isDarkMode ? '#FBBF24' : '#60A5FA');
                    setDarkMode(!isDarkMode);
                  }}
                  accessibilityLabel={
                    isPinkMode
                      ? 'Modo visual rosado activo'
                      : isDarkMode
                        ? 'Modo visual oscuro activo'
                        : 'Modo visual claro activo'
                  }
                  activeOpacity={0.8}
                >
                  {isPinkMode ? (
                    <Sparkles size={20} color="#F472B6" />
                  ) : isDarkMode ? (
                    <Moon size={20} color="#60A5FA" />
                  ) : (
                    <Sun size={20} color="#D97706" />
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.unifiedBtn,
                    styles.halfBtn,
                    isAirplaneMode
                      ? {
                          backgroundColor: 'rgba(239, 68, 68, 0.20)',
                          borderColor: 'rgba(248, 113, 113, 0.60)'
                        }
                      : unifiedBtnSurface
                  ]}
                  onPress={() => {
                    triggerHaptic('heavy');
                    setAirplaneMode(!isAirplaneMode);
                  }}
                  accessibilityLabel="Modo avión (0-8 absoluto)"
                  activeOpacity={0.8}
                >
                  <Plane
                    size={20}
                    color={isAirplaneMode ? '#F87171' : unifiedMutedText}
                  />
                </TouchableOpacity>
              </View>

              {allowEstados0809 ? (
                <TouchableOpacity
                  ref={autoConfigBtnRef}
                  dataSet={{ rbTheme: '1' }}
                  style={[
                    styles.unifiedBtn,
                    {
                      marginTop: 8,
                      justifyContent: 'space-between',
                      paddingHorizontal: 14
                    },
                    isComunaAutoAlertEnabled !== false || statusScheduleConfig?.enabled
                      ? {
                          backgroundColor: isPinkMode
                            ? 'rgba(236, 72, 153, 0.20)'
                            : isDarkMode
                              ? 'rgba(16, 185, 129, 0.13)'
                              : 'rgba(16, 185, 129, 0.11)',
                          borderColor: isPinkMode
                            ? 'rgba(244, 114, 182, 0.56)'
                            : isDarkMode
                              ? 'rgba(52, 211, 153, 0.42)'
                              : 'rgba(5, 150, 105, 0.34)'
                        }
                      : unifiedBtnSurface
                  ]}
                  onPress={() => {
                    triggerHaptic('medium');
                    runAnimatedCloseWithCallback(() => {
                      setAutoConfigModalVisible(true);
                    });
                  }}
                  accessibilityLabel="Abrir Configuración Automática de Estado 0-8 / 0-9"
                  activeOpacity={0.82}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                    <Sliders
                      size={16}
                      color={
                        isComunaAutoAlertEnabled !== false || statusScheduleConfig?.enabled
                          ? isPinkMode
                            ? '#F472B6'
                            : isDarkMode
                              ? '#34D399'
                              : '#059669'
                          : unifiedMutedText
                      }
                      style={styles.btnIconLeft}
                    />
                    <Text
                      style={[styles.unifiedBtnText, { color: unifiedPrimaryText }]}
                      numberOfLines={1}
                    >
                      CONFIGURACIÓN AUTOMÁTICA
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor:
                        isComunaAutoAlertEnabled !== false || statusScheduleConfig?.enabled
                          ? isPinkMode
                            ? 'rgba(236, 72, 153, 0.30)'
                            : 'rgba(16, 185, 129, 0.22)'
                          : isDarkMode
                            ? 'rgba(148, 163, 184, 0.16)'
                            : 'rgba(15, 23, 42, 0.08)'
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 9.5,
                        fontWeight: '900',
                        letterSpacing: 0.5,
                        color:
                          isComunaAutoAlertEnabled !== false || statusScheduleConfig?.enabled
                            ? isPinkMode
                              ? '#FBCFE8'
                              : isDarkMode
                                ? '#6EE7B7'
                                : '#047857'
                            : unifiedMutedText
                      }}
                    >
                      {isComunaAutoAlertEnabled !== false || statusScheduleConfig?.enabled ? 'ACTIVO' : 'NO'}
                    </Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              {/* SECCIÓN 3: SEGURIDAD (CAMBIAR CONTRASEÑA) */}
              <Text style={styles.sectionTitle}>SEGURIDAD</Text>
              {!showPasswordChange ? (
                <TouchableOpacity 
                  style={[styles.unifiedBtn, unifiedBtnSurface]}
                  onPress={() => {
                    triggerHaptic('medium');
                    setShowPasswordChange(true);
                  }}
                  activeOpacity={0.8}
                >
                  <Lock size={16} color="#60A5FA" style={styles.btnIconLeft} />
                  <Text style={[styles.unifiedBtnText, { color: unifiedPrimaryText }]}>
                    CAMBIAR CONTRASEÑA
                  </Text>
                </TouchableOpacity>
              ) : (
                <View
                  style={[
                    styles.passChangeCard,
                    {
                      backgroundColor: isDarkMode ? 'rgba(22, 29, 44, 0.86)' : '#F8FAFC',
                      borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.22)' : '#CBD5E1'
                    }
                  ]}
                >
                  <Text style={styles.passInputLabel}>Contraseña Actual</Text>
                  <TextInput
                    style={[
                      styles.passInput,
                      {
                        backgroundColor: isDarkMode ? '#0b0f17' : '#FFFFFF',
                        borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                        color: unifiedPrimaryText
                      }
                    ]}
                    secureTextEntry
                    value={currentPass}
                    onChangeText={setCurrentPass}
                    placeholder="••••"
                    placeholderTextColor="#64748b"
                  />

                  <Text style={styles.passInputLabel}>Contraseña Nueva</Text>
                  <TextInput
                    style={[
                      styles.passInput,
                      {
                        backgroundColor: isDarkMode ? '#0b0f17' : '#FFFFFF',
                        borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                        color: unifiedPrimaryText
                      }
                    ]}
                    secureTextEntry
                    value={newPass}
                    onChangeText={setNewPass}
                    placeholder="••••"
                    placeholderTextColor="#64748b"
                  />

                  <Text style={styles.passInputLabel}>Repetir Contraseña</Text>
                  <TextInput
                    style={[
                      styles.passInput,
                      {
                        backgroundColor: isDarkMode ? '#0b0f17' : '#FFFFFF',
                        borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                        color: unifiedPrimaryText
                      }
                    ]}
                    secureTextEntry
                    value={confirmPass}
                    onChangeText={setConfirmPass}
                    placeholder="••••"
                    placeholderTextColor="#64748b"
                  />

                  {passError ? (
                    <View style={styles.passFeedbackRow}>
                      <AlertCircle size={14} color="#ef4444" />
                      <Text style={styles.passErrorText}>{passError}</Text>
                    </View>
                  ) : null}

                  {passSuccess ? (
                    <View style={styles.passFeedbackRow}>
                      <CheckCircle size={14} color="#10b981" />
                      <Text style={styles.passSuccessText}>{passSuccess}</Text>
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                    <TouchableOpacity 
                      style={[styles.btnCancelPass, unifiedBtnSurface]} 
                      onPress={() => setShowPasswordChange(false)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.btnCancelPassText, { color: unifiedPrimaryText }]}>CANCELAR</Text>
                    </TouchableOpacity>

                    <TouchableOpacity 
                      style={styles.btnSavePass} 
                      onPress={handleChangePassword}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.btnSavePassText}>GUARDAR CLAVE</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* SECCIÓN 4: ACCESOS (SOLO SENTINEL MED; SENTINEL SCI SOLO SE ACTIVA CUANDO HAY DESPACHO) */}
              {canOpenMed ? (
                <>
                  <Text style={styles.sectionTitle}>ACCESOS</Text>
                  <TouchableOpacity
                    style={[
                      styles.unifiedBtn,
                      styles.moduleLogoBtn,
                      unifiedBtnSurface
                    ]}
                    onPress={() => {
                      triggerHaptic('medium');
                      runAnimatedCloseWithCallback(() => {
                        if (onOpenSentinelMed) onOpenSentinelMed();
                      });
                    }}
                    accessibilityLabel="Abrir SENTINEL MED"
                    activeOpacity={0.82}
                  >
                    <Image
                      source={
                        isDarkMode
                          ? require('../../../assets/SENTINEL_MED.png')
                          : require('../../../assets/SENTINEL_MED_LIGHT.png')
                      }
                      style={styles.moduleBtnLogoImage}
                      resizeMode="contain"
                    />
                  </TouchableOpacity>
                </>
              ) : null}

              {/* SECCIÓN 5: APERTURA DE PUERTA DESLIZANTE */}
              {canOpenDoor ? (
                <>
                  <Text style={styles.sectionTitle}>APERTURA DE CUARTEL</Text>
                  <View>
                    <SentinelSlideButton
                      label="DESLIZAR PARA ABRIR PUERTA"
                      activeLabel="ABRIENDO PUERTA..."
                      variant="emerald"
                      height={48}
                      active={isDoorOpening}
                      isDarkMode={isDarkMode}
                      isPinkMode={isPinkMode}
                      icon={<LockOpen size={18} color="#FFFFFF" />}
                      onSlideComplete={handleOpenDoor}
                    />
                  </View>
                </>
              ) : null}

              {/* SECCIÓN 6: BOTONES RÁPIDOS EN CENTRO DE CONTROL DE ANDROID (SE OCULTAN AL QUEDAR AGREGADOS) */}
              {showAndroidQuickTilesSection ? (
                <>
                  <Text style={styles.sectionTitle}>CENTRO DE CONTROL ANDROID</Text>
                  {showAddStatusTileBtn ? (
                    <TouchableOpacity
                      style={[styles.unifiedBtn, unifiedBtnSurface]}
                      onPress={() => {
                        triggerHaptic('medium');
                        try {
                          window.AndroidApp?.requestAddStatusQuickTile?.();
                        } catch (_) {}
                      }}
                      activeOpacity={0.82}
                    >
                      <Smartphone
                        size={16}
                        color={isDarkMode ? '#34D399' : '#059669'}
                        style={styles.btnIconLeft}
                      />
                      <Text style={[styles.unifiedBtnText, { color: unifiedPrimaryText }]}>
                        AGREGAR BOTÓN 0-9 / 0-8
                      </Text>
                    </TouchableOpacity>
                  ) : null}

                  {showAddGateTileBtn ? (
                    <TouchableOpacity
                      style={[
                        styles.unifiedBtn,
                        unifiedBtnSurface,
                        showAddStatusTileBtn && { marginTop: 8 }
                      ]}
                      onPress={() => {
                        triggerHaptic('medium');
                        try {
                          window.AndroidApp?.setGateQuickTileAuthorized?.(true);
                          window.AndroidApp?.requestAddGateQuickTile?.();
                        } catch (_) {}
                      }}
                      activeOpacity={0.82}
                    >
                      <LockOpen
                        size={16}
                        color={isDarkMode ? '#38BDF8' : '#0284C7'}
                        style={styles.btnIconLeft}
                      />
                      <Text style={[styles.unifiedBtnText, { color: unifiedPrimaryText }]}>
                        AGREGAR BOTÓN ABRIR PORTÓN
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              ) : null}
            </View>

            {/* FOOTER DE VERSIÓN CON LOGO SENTINEL ONE OFICIAL + VERSIÓN ACTUAL */}
            <View style={styles.versionFooter}>
              <Image
                source={
                  isDarkMode
                    ? require('../../../assets/SENTINEL_ONE.png')
                    : require('../../../assets/SENTINEL_ONE_LIGHT.png')
                }
                style={styles.footerLogoImage}
                resizeMode="contain"
              />
              <Text style={styles.versionTitle}>{SENTINEL_ONE_VERSION_DISPLAY}</Text>
            </View>
          </ScrollView>
      </Animated.View>
  );

  if (isWeb && typeof document !== 'undefined' && document.body) {
    return (
      <>
        {createPortal(
          <>
            <div
              data-sentinel-backdrop="drawer"
              onClick={handleAnimatedClose}
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 9998,
                backgroundColor: isPinkMode
                  ? 'rgba(18, 4, 15, 0.58)'
                  : isDarkMode
                    ? 'rgba(4, 7, 15, 0.58)'
                    : 'rgba(15, 23, 42, 0.34)',
                backdropFilter: 'blur(12px) saturate(145%)',
                WebkitBackdropFilter: 'blur(12px) saturate(145%)',
                transform: 'none',
                pointerEvents: isClosingNow ? 'none' : 'auto',
                animation: isClosingNow
                  ? 'sentinelDrawerBackdropOut 175ms ease both'
                  : 'sentinelDrawerBackdropIn 130ms cubic-bezier(0.22, 1, 0.36, 1) both'
              }}
            />
            <div
              role="dialog"
              aria-modal="true"
              style={{
                position: 'fixed',
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                zIndex: 9999,
                display: 'flex',
                flexDirection: 'row',
                pointerEvents: 'none'
              }}
            >
              {drawerPanelElement}
            </div>
          </>,
          document.body
        )}
        <AutoStatusConfigModal
          visible={autoConfigModalVisible}
          onClose={() => setAutoConfigModalVisible(false)}
        />
      </>
    );
  }

  return (
    <>
      <Modal visible={shouldRenderDrawer} transparent animationType="none" onRequestClose={handleAnimatedClose}>
        <View style={styles.overlayContainer}>
          <TouchableWithoutFeedback onPress={handleAnimatedClose}>
            <Animated.View style={[styles.backdrop, { opacity: fadeAnim }]} />
          </TouchableWithoutFeedback>
          {drawerPanelElement}
        </View>
      </Modal>
      <AutoStatusConfigModal
        visible={autoConfigModalVisible}
        onClose={() => setAutoConfigModalVisible(false)}
        onRequestHelp={onRequestAutoConfigHelp}
      />
    </>
  );
};

const styles = StyleSheet.create({
  overlayContainer: {
    flex: 1,
    flexDirection: 'row'
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(2, 6, 14, 0.26)',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)'
        }
      : {})
  },
  drawerPanel: {
    width: DRAWER_WIDTH,
    height: '100%',
    backgroundColor: 'rgba(10, 15, 26, 0.42)',
    borderRightWidth: 1,
    borderRightColor: 'rgba(255, 255, 255, 0.18)',
    shadowColor: '#000',
    shadowOffset: { width: 8, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 22,
    elevation: 20,
    ...(Platform.OS === 'web'
      ? {
          boxShadow: '12px 0 36px rgba(0, 0, 0, 0.48), inset -1px 0 0 rgba(255, 255, 255, 0.14)'
        }
      : {})
  },
  scrollBody: {
    flex: 1,
    minHeight: 0
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingTop:
      Platform.OS === 'web'
        ? 'calc(max(var(--sentinel-safe-top, 0px), 32px) + 6px)'
        : Platform.OS === 'ios'
          ? 48
          : 40,
    paddingBottom:
      Platform.OS === 'web'
        ? 'calc(max(var(--sentinel-safe-bottom, 0px), 16px) + 16px)'
        : 24,
    paddingHorizontal: 16
  },
  mainStack: {
    width: '100%'
  },
  corpsHeaderTitle: {
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.8,
    textAlign: 'center',
    marginBottom: 8
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12
  },
  headerInfoLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: 8
  },
  avatarBorder: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(239, 68, 68, 0.55)',
    overflow: 'hidden',
    backgroundColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover'
  },
  nameContainer: {
    flex: 1
  },
  userNameText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#ffffff',
    letterSpacing: 0.3,
    lineHeight: 17
  },
  userCargoText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#ef4444',
    marginTop: 2,
    letterSpacing: 0.3
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  divider: {
    height: 1,
    marginBottom: 12
  },
  sectionTitle: {
    fontSize: 9.5,
    fontWeight: '900',
    color: '#94a3b8',
    letterSpacing: 0.9,
    marginTop: 12,
    marginBottom: 6
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%'
  },
  unifiedBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12
  },
  moduleLogoBtn: {
    height: 52,
    paddingHorizontal: 14
  },
  moduleBtnLogoImage: {
    width: 162,
    height: 30
  },
  halfBtn: {
    flex: 1,
    width: 'auto'
  },
  idUnifiedCard: {
    flex: 1,
    width: 'auto',
    flexDirection: 'column',
    paddingVertical: 4
  },
  idInlineLabel: {
    fontSize: 8.5,
    fontWeight: '800',
    letterSpacing: 0.6
  },
  idInlineValue: {
    fontSize: 16,
    fontWeight: '900',
    lineHeight: 19,
    marginTop: 1
  },
  btnIconLeft: {
    marginRight: 8
  },
  unifiedBtnText: {
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.6
  },
  passChangeCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14
  },
  passInputLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94a3b8',
    marginBottom: 4,
    marginTop: 6
  },
  passInput: {
    backgroundColor: '#0b0f17',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#ffffff',
    fontSize: 13,
    outlineStyle: 'none'
  },
  passFeedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8
  },
  passErrorText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#ef4444'
  },
  passSuccessText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#10b981'
  },
  btnSavePass: {
    flex: 1,
    height: 44,
    backgroundColor: '#dc2626',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnSavePassText: {
    fontSize: 11,
    fontWeight: '900',
    color: '#ffffff',
    letterSpacing: 0.5
  },
  btnCancelPass: {
    flex: 1,
    height: 44,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnCancelPassText: {
    fontSize: 11,
    fontWeight: '800'
  },
  versionFooter: {
    paddingTop: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  footerLogoImage: {
    width: 164,
    height: 32,
    marginBottom: 4
  },
  versionTitle: {
    fontSize: 11,
    fontWeight: '900',
    color: '#D97706',
    letterSpacing: 0.6
  }
});
