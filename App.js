import React, { useEffect, useState, useRef } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  BackHandler,
  Image,
  Animated,
  Easing
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { SentinelBackground } from './src/components/common/SentinelBackground';
import { SentinelArcSpinner } from './src/components/common/SentinelArcSpinner';
import { ensureReactBitsRuntime } from './src/components/reactbits/ReactBitsKit';
import { LicenseActivationView } from './src/views/LicenseActivationView';
import { LoginView } from './src/views/LoginView';
import { MainHomeView } from './src/views/MainHomeView';
import {
  LocationDisclosureModal,
  readNativePermissionsStatus
} from './src/components/modals/LocationDisclosureModal';
import {
  FirstLaunchIntroVideo,
  INTRO_VIDEO_SEEN_KEY,
  GUIDED_TOUR_SEEN_KEY,
  isSentinelOneEcosystemMode,
  readOnboardingFlagAsync,
  readOnboardingFlagSync
} from './src/components/onboarding/FirstLaunchIntroVideo';

import { useLicenseStore } from './src/store/useLicenseStore';
import { useAuthStore } from './src/store/useAuthStore';
import { useDispatchStore } from './src/store/useDispatchStore';

const DISCLOSURE_KEY = '@sentinel_one_location_disclosed_v3';

function persistDisclosureAccepted() {
  try {
    if (typeof window !== 'undefined') {
      if (window.localStorage) {
        window.localStorage.setItem(DISCLOSURE_KEY, 'true');
      }
      if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
        window.webkit.messageHandlers.iOSApp.postMessage({
          action: 'syncStorageCache',
          key: DISCLOSURE_KEY,
          value: 'true'
        });
      }
    }
  } catch (_) {}
  AsyncStorage.setItem(DISCLOSURE_KEY, 'true').catch(() => {});
}

class SentinelRootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: String(error?.message || error || 'Error inesperado de renderizado')
    };
  }

  componentDidCatch(error, info) {
    console.error('[SENTINEL ONE] Root ErrorBoundary:', error, info?.componentStack || '');
  }

  render() {
    if (this.state.hasError) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: '#060911',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 24
          }}
        >
          <Text
            style={{
              color: '#F8FAFC',
              fontSize: 16,
              fontWeight: '800',
              marginBottom: 8,
              textAlign: 'center'
            }}
          >
            REINICIANDO INTERFAZ OPERATIVA
          </Text>
          <Text
            style={{
              color: '#94A3B8',
              fontSize: 12,
              marginBottom: 18,
              textAlign: 'center'
            }}
          >
            {this.state.errorMessage}
          </Text>
          <TouchableOpacity
            onPress={() => {
              this.setState({ hasError: false, errorMessage: '' });
              try {
                if (typeof window !== 'undefined' && window.location?.reload) {
                  window.location.reload();
                }
              } catch (_) {}
            }}
            style={{
              backgroundColor: '#DC2626',
              paddingHorizontal: 20,
              paddingVertical: 11,
              borderRadius: 12
            }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>
              RECARGAR APLICACIÓN
            </Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

function SentinelOneAppContent() {
  const { authorized, logoUrl, init: initLicense } = useLicenseStore();
  const { isAuthenticated, isDarkMode, isPinkMode, init: initAuth, logout } = useAuthStore();
  const { init: initDispatch, isInitialBootDataReady } = useDispatchStore();

  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  const [locationModalVisible, setLocationModalVisible] = useState(false);
  const [showFirstLaunchVideo, setShowFirstLaunchVideo] = useState(false);
  const [introCardReveal, setIntroCardReveal] = useState(0);
  const [introTargetLogoRect, setIntroTargetLogoRect] = useState(null);
  const [suppressBootSpinner] = useState(() => {
    try {
      if (!isSentinelOneEcosystemMode()) return false;
      if (readOnboardingFlagSync(INTRO_VIDEO_SEEN_KEY)) return false;
      if (typeof window !== 'undefined' && window.localStorage) {
        if (window.localStorage.getItem('@sentinel_one_v3_license_cache')) return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  });
  const [isGuidedTourActive, setIsGuidedTourActive] = useState(false);
  const [tourFinishTick, setTourFinishTick] = useState(0);
  const [bgStage, setBgStage] = useState('login');
  const [isBooting, setIsBooting] = useState(true);
  const bootFadeAnim = useRef(new Animated.Value(1)).current;

  // Inicialización de la aplicación con Loader institucional (cenizas + logo del Cuerpo de Bomberos + circulito)
  useEffect(() => {
    let isMounted = true;
    const startup = async () => {
      const startTime = Date.now();
      const [licOk, authOk, introSeen] = await Promise.all([
        initLicense(),
        initAuth(),
        readOnboardingFlagAsync(INTRO_VIDEO_SEEN_KEY)
      ]);
      setBgStage('login');

      const shouldPlayFirstVideo = Boolean(
        !licOk && !introSeen && isSentinelOneEcosystemMode()
      );
      if (isMounted && shouldPlayFirstVideo) {
        setIntroCardReveal(0);
        setShowFirstLaunchVideo(true);
      }

      if (licOk && authOk) {
        initDispatch(false);
        const minWaitPromise = new Promise((r) => setTimeout(r, 850));
        await Promise.all([
          minWaitPromise,
          useDispatchStore.getState().waitForInitialBootData(20000)
        ]);
        // Permitir que React renderice el Operador Central, emergencias activas, carros y personal en MainHomeView debajo del Loader antes de desvanecerlo
        await new Promise((r) => setTimeout(r, 80));
      } else if (!shouldPlayFirstVideo) {
        const elapsed = Date.now() - startTime;
        const remaining = Math.max(0, 650 - elapsed);
        if (remaining > 0) {
          await new Promise((r) => setTimeout(r, remaining));
        }
      } else {
        await new Promise((r) => setTimeout(r, 60));
      }

      if (!isMounted) return;
      Animated.timing(bootFadeAnim, {
        toValue: 0,
        duration: shouldPlayFirstVideo ? 180 : 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true
      }).start(() => {
        if (isMounted) {
          setIsBooting(false);
        }
      });
    };
    startup();
    return () => {
      isMounted = false;
    };
  }, []);

  // ÚNICAMENTE después de iniciar sesión y finalizar el arranque: verificar permisos operativos
  useEffect(() => {
    if (!authorized || !isAuthenticated) {
      setLocationModalVisible(false);
      setBgStage((prev) => (prev === 'wind-gust' || prev === 'logout-emerge-login' ? prev : 'login'));
      return;
    }

    initDispatch(false);

    if (isBooting || !isInitialBootDataReady) return;

    // Mientras corre la presentación guiada de primera vez, esperar a que finalice para no superponer modales
    if (isGuidedTourActive || !readOnboardingFlagSync(GUIDED_TOUR_SEEN_KEY)) {
      setLocationModalVisible(false);
      return;
    }

    let cancelled = false;
    const isIosRuntime =
      typeof window !== 'undefined' &&
      Boolean(window.webkit?.messageHandlers?.iOSApp || window.__SENTINEL_PLATFORM__ === 'ios');

    const isPermsSatisfied = (permsObj) => {
      if (!permsObj) return false;
      if (isIosRuntime) {
        return Boolean(
          permsObj.notifications && (permsObj.backgroundLocation || permsObj.fineLocation)
        );
      }
      return Boolean(
        permsObj.notifications &&
          permsObj.backgroundLocation &&
          permsObj.overlay &&
          permsObj.batteryUnrestricted
      );
    };

    const evaluatePermissions = async () => {
      const currentPerms = readNativePermissionsStatus();
      const allGranted = isPermsSatisfied(currentPerms);
      const localDisclosed =
        (typeof window !== 'undefined' && window.localStorage?.getItem(DISCLOSURE_KEY)) ||
        (await AsyncStorage.getItem(DISCLOSURE_KEY).catch(() => null));

      if (isIosRuntime) {
        const iosNeedsPrompt = Boolean(currentPerms.notifNotDetermined || currentPerms.locNotDetermined);
        if (!iosNeedsPrompt || allGranted) {
          persistDisclosureAccepted();
          if (!cancelled) setLocationModalVisible(false);
          return;
        }
        if (!localDisclosed) {
          if (!cancelled) setLocationModalVisible(true);
        }
        return;
      }

      if (allGranted) {
        persistDisclosureAccepted();
        if (!cancelled) setLocationModalVisible(false);
        return;
      }

      if (!localDisclosed) {
        if (!cancelled) setLocationModalVisible(true);
      }
    };

    const timer = setTimeout(evaluatePermissions, 350);

    const onPermsChanged = () => {
      const updated = readNativePermissionsStatus();
      const done = isIosRuntime
        ? !updated.notifNotDetermined && !updated.locNotDetermined
        : isPermsSatisfied(updated);
      if (done || isPermsSatisfied(updated)) {
        persistDisclosureAccepted();
        setLocationModalVisible(false);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('sentinelPermissionsChanged', onPermsChanged);
    }

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('sentinelPermissionsChanged', onPermsChanged);
      }
    };
  }, [authorized, isAuthenticated, isBooting, isInitialBootDataReady, isGuidedTourActive, tourFinishTick]);

  // Si el usuario inicia sesión tras el arranque inicial y aún se están sincronizando carros / operador CAD,
  // mantener el Loader institucional activo hasta que todas las colecciones estén listas (evita pantallas vacías o sin operador)
  const isAwaitingPostLoginData = Boolean(
    !isBooting && authorized && isAuthenticated && !isInitialBootDataReady
  );
  const showInstitutionalLoader = Boolean(isBooting || isAwaitingPostLoginData);

  const handleIntroVideoComplete = () => {
    setIntroCardReveal(1);
    setShowFirstLaunchVideo(false);
  };

  const triggerWindBurstToLogin = () => {
    setBgStage('wind-gust');
    setTimeout(() => {
      setBgStage('login');
    }, 650);
  };

  const triggerWindBurstToMain = () => {
    setBgStage('wind-gust');
    setTimeout(() => setBgStage('login'), 650);
  };

  const handleAcceptLocation = async () => {
    setLocationModalVisible(false);
    persistDisclosureAccepted();
  };

  const handleDeclineLocation = async () => {
    // Nunca cerrar forzosamente la app (cumplimiento política Broken Functionality Google Play / Apple):
    // registrar que el usuario vio el aviso y permitir continuar operando en la pantalla principal.
    setLocationModalVisible(false);
    persistDisclosureAccepted();
  };

  const handleFullLogout = async () => {
    useDispatchStore.getState().unsubscribeRealtime();
    useDispatchStore.getState().resetBootReadiness?.();
    setBgStage('wind-gust');
    await logout();
    setTimeout(() => setBgStage('login'), 650);
  };

  const chosenUserTheme = isPinkMode ? 'pink' : isDarkMode ? 'dark' : 'light';
  const hasActiveOrRestoringSession = Boolean(
    isAuthenticated ||
      (isBooting &&
        typeof window !== 'undefined' &&
        window.localStorage?.getItem('@sentinel_one_v3_user_session'))
  );
  const activeVisualTheme = hasActiveOrRestoringSession ? chosenUserTheme : 'dark';
  const activeVisualBgColor =
    activeVisualTheme === 'light'
      ? '#F8FAFC'
      : activeVisualTheme === 'pink'
        ? '#1D0617'
        : '#060911';
  const isLightStatusBarActive = activeVisualTheme === 'light';

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        window.AndroidApp?.setStatusBarLightAppearance?.(isLightStatusBarActive);
        window.SentinelAndroidBridge?.setStatusBarLightAppearance?.(isLightStatusBarActive);
        if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
          window.webkit.messageHandlers.iOSApp.postMessage({
            action: 'setStatusBarLightAppearance',
            isLight: isLightStatusBarActive
          });
        }
      }
    } catch (_) {}
  }, [isLightStatusBarActive]);

  return (
    <View style={[styles.container, { backgroundColor: activeVisualBgColor }]}>
      <StatusBar
        style={isLightStatusBarActive ? 'dark' : 'light'}
        translucent
        backgroundColor="transparent"
      />

      <SentinelBackground
        stage={bgStage}
        theme={activeVisualTheme}
      >
        {!authorized ? (
          isBooting ? null : (
            <View style={{ flex: 1 }}>
              <LicenseActivationView
                onActivationSuccess={triggerWindBurstToLogin}
                introMode={showFirstLaunchVideo}
                introCardReveal={introCardReveal}
                onTopLogoRect={setIntroTargetLogoRect}
              />
              {showFirstLaunchVideo ? (
                <FirstLaunchIntroVideo
                  targetLogoRect={introTargetLogoRect}
                  onCardRevealProgress={setIntroCardReveal}
                  onComplete={handleIntroVideoComplete}
                />
              ) : null}
            </View>
          )
        ) : !isAuthenticated ? (
          isBooting ? null : (
            <LoginView
              onLoginSuccess={triggerWindBurstToMain}
            />
          )
        ) : (
          <MainHomeView
            isBooting={showInstitutionalLoader}
            onTourActiveChange={setIsGuidedTourActive}
            onTourFinished={() => setTourFinishTick((n) => n + 1)}
            onLogout={handleFullLogout}
          />
        )}
      </SentinelBackground>

      {/* Loader de inicio con fondo de cenizas conforme al modo elegido por cada bombero, logo del Cuerpo de Bomberos arriba, circulito centrado y abajo logo SENTINEL ONE */}
      {showInstitutionalLoader ? (
        <Animated.View
          style={[
            styles.bootLoaderOverlay,
            {
              backgroundColor: activeVisualBgColor,
              opacity: isAwaitingPostLoginData ? 1 : bootFadeAnim
            }
          ]}
          pointerEvents="auto"
        >
          {suppressBootSpinner && isBooting && !authorized ? null : (
          <SentinelBackground stage="login" theme={activeVisualTheme}>
            <View style={styles.bootLoaderContainer}>
              {/* Zona Superior: Logo del Cuerpo de Bomberos más arriba */}
              <View style={styles.bootTopZone}>
                {logoUrl ? (
                  <Image
                    source={{ uri: logoUrl }}
                    style={styles.bootInstitutionLogo}
                    resizeMode="contain"
                  />
                ) : null}
              </View>

              {/* Zona Central: Loader (circulito sin guía gris) exactamente al centro de la pantalla */}
              <View style={styles.bootCenterZone}>
                <SentinelArcSpinner
                  size={48}
                  strokeWidth={4.2}
                  color="#EF4444"
                />
              </View>

              {/* Zona Inferior: Logo SENTINEL ONE más abajo (adaptado a modo claro u oscuro/rosado) */}
              <View style={styles.bootBottomZone}>
                <Image
                  source={
                    activeVisualTheme === 'light'
                      ? require('./assets/SENTINEL_ONE_LIGHT.png')
                      : require('./assets/LOGO_SENTINEL_LOADER.png')
                  }
                  style={styles.bootSentinelOneBottomLogo}
                  resizeMode="contain"
                />
              </View>
            </View>
          </SentinelBackground>
          )}
        </Animated.View>
      ) : null}

      {/* Modal Requisito de Google Play: Aviso Destacado de Ubicación y Permisos (Solo post-login) */}
      <LocationDisclosureModal
        visible={Boolean(!showInstitutionalLoader && authorized && isAuthenticated && locationModalVisible)}
        onAccept={handleAcceptLocation}
        onDecline={handleDeclineLocation}
      />
    </View>
  );
}

export default function App() {
  return (
    <SentinelRootErrorBoundary>
      <SentinelOneAppContent />
    </SentinelRootErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#060911'
  },
  bootLoaderOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    backgroundColor: '#060911'
  },
  bootLoaderContainer: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 32
  },
  bootTopZone: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 38
  },
  bootCenterZone: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16
  },
  bootBottomZone: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 42
  },
  bootInstitutionLogo: {
    width: 148,
    height: 148
  },
  bootSpinner: {
    transform: [{ scale: 1.35 }]
  },
  bootSentinelOneBottomLogo: {
    width: 240,
    height: 54
  }
});
