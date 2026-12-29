import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  Modal,
  Platform,
  Animated,
  Easing,
  Dimensions,
  Linking
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { ProgressiveBlurEdge } from '../components/common/ProgressiveBlurEdge';
import { AnimatedBlurModal } from '../components/common/AnimatedBlurModal';
import { SentinelNavZoomControls } from '../components/common/SentinelNavZoomControls';
import { GeminiLiveRing } from '../components/common/GeminiLiveRing';
import { SentinelSlideButton } from '../components/common/SentinelSlideButton';
import { FirefighterDispatchRequestCard } from '../components/dispatch/FirefighterDispatchRequestCard';
import {
  CountUp,
  ShinyText,
  DecryptedText,
  BlurText,
  StarBorder,
  triggerClickSpark,
  rbCardProps,
  ContextMeter,
  RubberSegment,
  HoldButton,
  FoldSendButton,
  BellToggle,
  SpringCheck,
  SwipeRow,
  SwipeToast,
  AgentGateActions,
  SmoothCollapse,
  emitSentinelToast,
  useSentinelToastBus
} from '../components/reactbits/ReactBitsKit';
import { SENTINEL_ONE_VERSION } from '../config/version';
import {
  Flame,
  Users,
  Calendar,
  FileText,
  Bell,
  RefreshCw,
  MessageSquare,
  Plus,
  Bookmark,
  Info,
  Trash2,
  Edit3,
  X,
  Phone,
  Send,
  Copy,
  Check,
  Satellite,
  CheckCircle2,
  Truck,
  ChevronDown,
  ChevronUp,
  Navigation,
  Eye,
  Menu
} from 'lucide-react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import { ref as rtdbRef, onValue, off } from 'firebase/database';
import { setDoc } from '../config/firestoreMeta';
import { getDb, getRtdb, ensureFirebaseAuth } from '../config/firebase';
import { useAuthStore } from '../store/useAuthStore';
import { useLicenseStore } from '../store/useLicenseStore';
import {
  useDispatchStore,
  CHILEAN_DISPATCH_KEYS,
  SPECIAL_DISPATCH_KEYS,
  DEFAULT_PROTOCOLS
} from '../store/useDispatchStore';
import {
  getInstitutionCompanies,
  resolveCompanyFromVehicleId,
  formatShortPersonName,
  resolveCoreUnitStatusInfo,
  isCanonicalCommander,
  hasAdminModeFlag,
  hasMedSystemAccess,
  hasSciSystemAccess,
  resolvePersonDynamicSciAccess,
  isPersonActiveSciCommanderOrOfficer,
  resolveFirefighterSciAssignmentForDispatch,
  hasCommanderPrivileges,
  isUserActiveCentralOperator,
  parseCanonicalChatMessages,
  buildCanonicalGeoPortalUrl,
  CHILEAN_SUPPORT_1012_SUBKEYS,
  formatSupport1012Key,
  resolvePersonnelAppVersionInfo,
  compareAttendanceIdsDesc,
  compareVehicleIdsCanonical,
  extractAlertViewersList,
  isBitacoraSalidaReturnedOrClosed,
  isOpenBitacoraSupersededByVehicle,
  formatCanonicalInstitutionTitle,
  normalizeInstitutionType,
  normalizeInstitutionModulesConfig,
  buildMobileCustomTonesManifest,
  getEntityMaxTimestamp
} from '../shared/sentinelCore';
import { CachedAvatarImage } from '../components/common/CachedAvatarImage';
import { TacticalDispatchMap } from '../components/dispatch/TacticalDispatchMap';
import { CommanderTacticalNavMap } from '../components/dispatch/CommanderTacticalNavMap';
import { ProfileDrawer } from '../components/modals/ProfileDrawer';
import { SentinelMedEmbeddedModal } from '../components/modals/SentinelMedEmbeddedModal';
import { SentinelSciEmbeddedModal } from '../components/modals/SentinelSciEmbeddedModal';
import { SentinelSpotlightTour } from '../components/onboarding/SentinelSpotlightTour';
import { WhatsNewAutoConfigGuide } from '../components/onboarding/WhatsNewAutoConfigGuide';
import {
  GUIDED_TOUR_SEEN_KEY,
  WHATS_NEW_AUTOCONFIG_SEEN_KEY,
  isSentinelOneEcosystemMode,
  persistOnboardingFlag,
  readOnboardingFlagAsync,
  readOnboardingFlagSync
} from '../components/onboarding/FirstLaunchIntroVideo';
import { FirefighterModal } from '../components/modals/FirefighterModal';
import { AttendanceDetailModal } from '../components/modals/AttendanceDetailModal';
import { OrdenDetailModal } from '../components/modals/OrdenDetailModal';
import {
  ChatModal,
  parseChatMessages,
  resolveChatSenderIdentity,
  formatChatTimestampDisplay
} from '../components/modals/ChatModal';
import { CreateAlertOrderModal } from '../components/modals/CreateAlertOrderModal';
import { VistosAlertOrderModal } from '../components/modals/VistosAlertOrderModal';

function cleanSheetPrefix(s = '') {
  return String(s).replace(/^['"´`‘’]+|['"´`‘’]+$/g, '').trim();
}

// Parseo exacto de fechas de asistencia idéntico a TabScreens.kt (parseDateToDate líneas 3280-3292)
function parseAttendanceDate(dateStr = '') {
  const clean = cleanSheetPrefix(dateStr);
  if (!clean) return null;

  // dd-MM-yyyy o dd/MM/yyyy
  const dmyMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1;
    const year = parseInt(dmyMatch[3], 10);
    return new Date(year, month, day);
  }

  // yyyy-MM-dd o yyyy/MM/dd
  const ymdMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10) - 1;
    const day = parseInt(ymdMatch[3], 10);
    return new Date(year, month, day);
  }

  return null;
}

// Ciclo anual bomberil idéntico a TabScreens.kt (getCycleYear líneas 3294-3302: Diciembre pertenece a year + 1)
function getCycleYear(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return 0;
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth(); // 0 = Enero, 11 = Diciembre
  return month === 11 ? year + 1 : year;
}

// Verificación de Abono idéntica a TabScreens.kt (isAbonoValue líneas 3256-3271)
function isAbonoValue(abono, clave = '', tipo = '') {
  if (typeof abono === 'number' && Math.round(abono) === 1) return true;
  if (typeof abono === 'boolean' && abono === true) return true;
  if (typeof abono === 'string') {
    const s = abono.trim().toUpperCase();
    if (
      s === '1' ||
      s === 'SI' ||
      s === 'SÍ' ||
      s === 'TRUE' ||
      s === 'ABONO' ||
      s.includes('ABONO') ||
      s.includes('EXTRA')
    ) {
      return true;
    }
  }
  const c = String(clave || '').trim().toUpperCase();
  const t = String(tipo || '').trim().toUpperCase();
  return c.includes('ABONO') || c.includes('EXTRA') || t.includes('ABONO') || t.includes('EXTRA');
}

// Cálculo estadístico del ciclo anual idéntico a TabScreens.kt (calculateCycleStats líneas 3314-3351)
function calculateCycleStats(list = []) {
  const validRecords = list.filter((h) => {
    const st = String(h.userEstado || h.estado || '').trim().toUpperCase();
    if (!st || st === 'NO_REGISTRA' || st === 'NO REGISTRA') return false;
    const isPresent = st === 'A' || st === 'ASISTE' || st === 'C' || st === 'CDS';
    const isAbono = isAbonoValue(h.userAbono, h.clave, h.tipo);
    return !(isAbono && !isPresent);
  });

  let obligatorias = 0;
  let obligatoriasAsistidas = 0;
  let abonos = 0;

  validRecords.forEach((h) => {
    const st = String(h.userEstado || h.estado || '').trim().toUpperCase();
    const isPresent = st === 'A' || st === 'ASISTE' || st === 'C' || st === 'CDS';
    const isAbono = isAbonoValue(h.userAbono, h.clave, h.tipo);
    if (isAbono) {
      if (isPresent) abonos += 1;
    } else {
      obligatorias += 1;
      if (isPresent) obligatoriasAsistidas += 1;
    }
  });

  const factor = obligatorias / 100;
  const suma = obligatoriasAsistidas + abonos;
  const rawPercentage = factor > 0 ? suma / factor : (abonos > 0 ? 100 : 0);
  const percentage = Math.min(100, Math.max(0, rawPercentage));

  return {
    obligatorias,
    totalObligatorias: obligatorias,
    obligatoriasAsistidas,
    abonos,
    totalAbonosAsiste: abonos,
    totalEfectivas: suma,
    percentage,
    porcentaje: percentage,
    pct: percentage
  };
}

// Círculo de Progreso de Asistencia idéntico a AttendanceCircle en Components.kt (líneas 481-528)
// Con tamaño ligeramente ampliado (66px) para lectura óptima de "XX.XX%" y línea de progreso circular
function AttendanceCircle({ percentage = 0, size = 66, strokeWidth = 6.5, isDarkMode = true }) {
  const safePct = Number.isFinite(Number(percentage))
    ? Math.max(0, Math.min(100, Number(percentage)))
    : 0;
  const formattedPct = `${safePct.toFixed(2)}%`;
  const progressColor = safePct >= 50 ? (isDarkMode ? '#10B981' : '#15803D') : '#EF4444';
  const trackColor = isDarkMode ? 'rgba(51, 65, 85, 0.38)' : '#CBD5E1';
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (safePct / 100) * circumference;

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative'
      }}
    >
      {Platform.OS === 'web' ? (
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          style={{ position: 'absolute', top: 0, left: 0, transform: 'rotate(-90deg)' }}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={strokeWidth}
          />
          {safePct > 0 ? (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={progressColor}
              strokeWidth={strokeWidth}
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
            />
          ) : null}
        </svg>
      ) : (
        <View
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: strokeWidth,
            borderColor: safePct > 0 ? progressColor : trackColor
          }}
        />
      )}

      <CountUp
        to={safePct}
        decimals={2}
        suffix="%"
        duration={640}
        style={{
          color: isDarkMode ? '#FFFFFF' : '#1E293B',
          fontSize: 11.5,
          fontWeight: '900',
          letterSpacing: -0.3,
          textAlign: 'center'
        }}
        numberOfLines={1}
      />
    </View>
  );
}

// En la tarjeta principal y en el Operador CAD: reutiliza formatShortPersonName de SHARED/sentinelCore.js (Regla #11)
function formatFirefighterName(fullName = '') {
  return formatShortPersonName(fullName);
}

function formatOperatorCadName(rawName = '') {
  const clean = String(rawName).trim();
  if (!clean || clean.toUpperCase() === 'SIN OPERADOR' || clean === '--') return 'SIN OPERADOR';
  return formatShortPersonName(clean) || 'SIN OPERADOR';
}

function getPhotoUri(foto) {
  if (!foto) return null;
  const clean = String(foto).trim().replace(/^['"]|['"]$/g, '');
  if (!clean || clean.toLowerCase().includes('logo.png')) return null;
  if (clean.startsWith('http://') || clean.startsWith('https://') || clean.startsWith('data:')) {
    return clean;
  }
  if (clean.length > 200 && !clean.includes(' ')) {
    return `data:image/jpeg;base64,${clean}`;
  }
  const base = 'https://sisbom-central.web.app/';
  return clean.startsWith('/') ? `${base}${clean.substring(1)}` : `${base}${clean}`;
}

const INTERROGATION_GUIDES = {
  '10-0': [
    { q: '¿Qué es lo que se está quemando?', k: 'SE QUEMA' },
    { q: '¿Sabe si hay personas atrapadas al interior?', k: 'PERSONAS AL INTERIOR' },
    { q: '¿De qué material es la estructura?', k: 'MATERIAL ESTRUCTURA' },
    { q: '¿Hay peligro de propagación a otras casas?', k: 'PELIGRO PROPAGACIÓN' },
    { q: '¿De cuántos pisos es la estructura?', k: 'CANTIDAD PISOS' }
  ],
  '10-1': [
    { q: '¿Qué tipo de vehículo es?', k: 'TIPO VEHÍCULO' },
    { q: '¿Hay peligro para casas o bosques cercanos?', k: 'PELIGRO PROPAGACIÓN' },
    { q: '¿Hay personas dentro del vehículo?', k: 'OCUPANTES AL INTERIOR' },
    { q: '¿Sabe qué tipo de combustible usa?', k: 'TIPO COMBUSTIBLE' }
  ],
  '10-2': [
    { q: '¿Qué se quema (pasto, basura, árboles)?', k: 'QUE SE QUEMA' },
    { q: '¿El fuego está cerca de viviendas?', k: 'PELIGRO VIVIENDAS' },
    { q: '¿Es de fácil acceso?', k: 'ACCESO FÁCIL' },
    { q: '¿Existe peligro de incendio forestal?', k: 'PELIGRO FORESTAL' }
  ],
  '10-3': [
    { q: '¿Qué le ocurrió a la persona?', k: 'SITUACIÓN ACTUAL' },
    { q: '¿Cuántas personas están lesionadas?', k: 'PERSONAS LESIONADAS' },
    { q: '¿La persona responde y respira?', k: 'RESPONDE Y RESPIRA' },
    { q: '¿La persona se encuentra atrapada?', k: 'PERSONA ATRAPADA' }
  ],
  '10-4': [
    { q: '¿Cuántos vehículos están involucrados?', k: 'CANTIDAD VEHÍCULOS' },
    { q: '¿Hay personas atrapadas?', k: 'PERSONAS ATRAPADAS' },
    { q: '¿Ve alguna fuga de combustible o humo?', k: 'FUGA O DERRAME' },
    { q: '¿Qué tipo de vehículos chocaron?', k: 'TIPOS DE VEHÍCULO' }
  ],
  '10-5': [
    { q: '¿Conoce el nombre o número del producto?', k: 'NOMBRE PRODUCTO' },
    { q: '¿Hay fuga o derrame activo en este momento?', k: 'HAY FUGA ACTIVA' },
    { q: '¿Qué cantidad aproximada se derramó?', k: 'CANTIDAD DERRAMADA' },
    { q: '¿Hay personas con síntomas o malestar?', k: 'PERSONAS AFECTADAS' }
  ],
  '10-6': [
    { q: '¿Siente el olor en la calle o adentro?', k: 'LUGAR DEL OLOR' },
    { q: '¿Viene de un cilindro o de la cañería?', k: 'PROCEDENCIA GAS' },
    { q: '¿Es gas licuado o gas natural?', k: 'TIPO DE GAS' },
    { q: '¿Hay personas con algún síntoma?', k: 'PERSONAS CON SÍNTOMAS' }
  ],
  '10-7': [
    { q: '¿Hay fuego en el lugar y dónde?', k: 'LUGAR DEL FUEGO' },
    { q: '¿Hay cables cortados en el suelo?', k: 'CABLES EN EL SUELO' },
    { q: '¿Existe riesgo para las casas cercanas?', k: 'PELIGRO VIVIENDAS' }
  ],
  '10-8': [
    { q: '¿Podría detallar qué está ocurriendo?', k: 'SITUACIÓN ACTUAL' },
    { q: '¿Hay riesgo vital inmediato?', k: 'HAY RIESGO VITAL' },
    { q: '¿Necesita a Carabineros o SAMU?', k: 'REQUIERE APOYO' }
  ],
  '10-9': [
    { q: '¿Qué servicio específico necesita?', k: 'SERVICIO SOLICITADO' },
    { q: '¿Es una situación de urgencia?', k: 'SITUACIÓN URGENCIA' }
  ],
  '10-10': [
    { q: '¿Qué es lo que se está quemando nuevamente?', k: 'QUE SE QUEMA' },
    { q: '¿Hay peligro de propagación?', k: 'PELIGRO PROPAGACIÓN' }
  ],
  '10-12': [
    { q: '¿Con qué oficial deben reportarse?', k: 'OFICIAL A CARGO' },
    { q: '¿Qué material o carro necesitan?', k: 'MATERIAL SOLICITADO' },
    { q: '¿Cuál es el punto de encuentro?', k: 'PUNTO DE ENCUENTRO' },
    { q: '¿En qué frecuencia radial trabajarán?', k: 'FRECUENCIA RADIAL' }
  ],
  '10-15': [
    { q: '¿Qué institución realiza el simulacro?', k: 'INSTITUCIÓN' },
    { q: '¿Qué escenario se está simulando?', k: 'ESCENARIO SIMULADO' },
    { q: '¿Para qué fecha está programado?', k: 'FECHA' },
    { q: '¿A qué hora comenzará?', k: 'HORA' }
  ],
  '9-0': [
    { q: '¿Quién ordena el acuartelamiento?', k: 'ORDENA' },
    { q: '¿Cuál es el grado (1, 2 o 3)?', k: 'GRADO' },
    { q: '¿Instrucciones para el personal?', k: 'INSTRUCCIÓN' }
  ],
  LLAMADO: [
    { q: '¿Quién ordena el llamado?', k: 'ORDENA' },
    { q: '¿Instrucciones para el personal?', k: 'INSTRUCCIÓN' }
  ],
  '10-30': [
    { q: '¿Qué estructura se quema y fase del fuego?', k: 'FASE FUEGO' },
    { q: '¿Hay riesgo inminente de propagación?', k: 'PROPAGACIÓN' },
    { q: '¿Se requiere apoyo de abastecimiento (Cisternas)?', k: 'ABASTECIMIENTO' }
  ],
  'ALARMA FORESTAL': [
    { q: '¿Qué tipo de vegetación se quema y avance?', k: 'VEGETACIÓN' },
    { q: '¿Hay amenaza a viviendas o infraestructura crítica?', k: 'AMENAZA VIVIENDAS' },
    { q: '¿Se solicita apoyo aéreo CONAF o brigadas?', k: 'APOYO CONAF' }
  ]
};

export const MainHomeView = ({
  onLogout,
  isBooting = false,
  onTourActiveChange,
  onTourFinished
}) => {
  const {
    user,
    isDarkMode = true,
    isPinkMode = false,
    isAirplaneMode = false,
    updateStatus,
    setEmergencyResponse
  } = useAuthStore();
  const {
    licenseKey,
    tipoInstitucion,
    modulosSistema,
    nombreMostrar,
    clientName,
    logoUrl,
    comuna,
    region,
    cuartelLat,
    cuartelLng,
    cuarteles,
    totalCompanias,
    telefonosContacto
  } = useLicenseStore();

  const {
    activeDispatch,
    dispatchesList,
    isInitialBootDataReady,
    fullscreenDispatchId,
    urgentBannerMessage,
    isAudioPlaying,
    firefightersList,
    isPersonalRosterLoaded,
    isLoadingPersonalRoster,
    ensureFullPersonalDirectoryLoaded,
    vehiculosList,
    openBitacorasList,
    ordersList,
    alertsList,
    attendanceList,
    isAttendanceLoading,
    centralOperatorName,
    centralOperatorId,
    centralOperatorRadial,
    isCentralActive,
    sirenaOperativa,
    isSirenOut08,
    protocols,
    solicitarAperturaPuerta,
    openDoorIoT,
    confirmInitialKeyFromCentral,
    cancelDraftDispatchFromCentral,
    updateDraftLocationFromCentral,
    dispatchFromCentral,
    registerConforme,
    toggleAlertPin,
    deleteAlert,
    refreshAttendance,
    activeChatAlert,
    setActiveChatAlert,
    dismissFullscreenDispatch,
    clearUrgentBanner,
    stopDispatchSound,
    activeEvacuationAlert,
    isEvacuationAudioLooping,
    acknowledgeEvacuationAlert,
    interCorpsAlert,
    sciRequestsList,
    activeSciNeighborCorps,
    sciChatMessagesRaw,
    sciUnreadCount,
    isSciTabActive,
    localSciIncidentsMap,
    markSciAsRead,
    isRespondingInterCorps,
    respondToInterCorpsAlert,
    offerVoluntarySciSupport,
    sendSciChatMessage
  } = useDispatchStore();

  const [currentTab, setCurrentTab] = useState('actividad'); // 'actividad' | 'ordenes' | 'alertas' | 'sci' | 'asistencia' | 'disponibles'
  const [globalSwipeToast, clearGlobalSwipeToast] = useSentinelToastBus();
  const [bottomNavStretchTick, setBottomNavStretchTick] = useState(0);
  const [sciChatInputText, setSciChatInputText] = useState('');
  const [sendingSciChat, setSendingSciChat] = useState(false);
  const [attendanceHistoryFilter, setAttendanceHistoryFilter] = useState('aprobados'); // 'aprobados' | 'por_aprobar'
  const [selectedAttendanceCycleView, setSelectedAttendanceCycleView] = useState('current'); // 'current' | 'previous'
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState('TODAS');
  const [selectedBomberoModal, setSelectedBomberoModal] = useState(null);
  const [selectedAttendanceModal, setSelectedAttendanceModal] = useState(null);
  const [selectedOrdenModal, setSelectedOrdenModal] = useState(null);
  const [isDispatchRequestModalOpen, setIsDispatchRequestModalOpen] = useState(false);
  const [vistosModalItem, setVistosModalItem] = useState(null);
  const [chatModalVisible, setChatModalVisible] = useState(false);
  const [createModalMode, setCreateModalMode] = useState(null); // null | 'orden' | 'alerta'
  const [editingAlertOrderItem, setEditingAlertOrderItem] = useState(null);
  const [gateState, setGateState] = useState('IDLE'); // 'IDLE' | 'TOCADO'
  const [profileDrawerVisible, setProfileDrawerVisible] = useState(false);
  const [sentinelMedModalVisible, setSentinelMedModalVisible] = useState(false);
  const [sentinelSciModalVisible, setSentinelSciModalVisible] = useState(false);
  const [sentinelSciServiceId, setSentinelSciServiceId] = useState('');
  const [guidedTourVisible, setGuidedTourVisible] = useState(false);
  const [whatsNewGuidePhase, setWhatsNewGuidePhase] = useState('IDLE');
  const [forceOpenAutoConfigTick, setForceOpenAutoConfigTick] = useState(0);
  const autoConfigDrawerBtnRef = useRef(null);
  const tourProfileRef = useRef(null);
  const tourStatusRef = useRef(null);
  const tourActivityRef = useRef(null);
  const tourBottomBarRef = useRef(null);
  const tourTargetRefs = useMemo(
    () => ({
      profile: tourProfileRef,
      status: tourStatusRef,
      activity: tourActivityRef,
      bottomBar: tourBottomBarRef
    }),
    []
  );

  useEffect(() => {
    if (onTourActiveChange) {
      onTourActiveChange(Boolean(guidedTourVisible));
    }
  }, [guidedTourVisible, onTourActiveChange]);

  useEffect(() => {
    if (isBooting) return;
    if (readOnboardingFlagSync(GUIDED_TOUR_SEEN_KEY)) return;
    let cancelled = false;
    let timerId = null;
    readOnboardingFlagAsync(GUIDED_TOUR_SEEN_KEY).then((alreadySeen) => {
      if (cancelled || alreadySeen) return;
      timerId = setTimeout(() => {
        if (!cancelled) {
          setCurrentTab('actividad');
          scrollBodyRef.current?.scrollTo?.({ y: 0, animated: false });
          setGuidedTourVisible(true);
        }
      }, 520);
    });
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [isBooting]);
  const [isCommanderFleetExpanded, setIsCommanderFleetExpanded] = useState(false);
  const [isPersonalExpanded, setIsPersonalExpanded] = useState(false);
  const [isCommanderGpsModalOpen, setIsCommanderGpsModalOpen] = useState(false);
  const [expandedCommanderCompanyIds, setExpandedCommanderCompanyIds] = useState({});
  const [focusedCommanderUnitRequest, setFocusedCommanderUnitRequest] = useState(null);
  const [scrollViewportHeight, setScrollViewportHeight] = useState(0);
  const [bottomBarReservedHeight, setBottomBarReservedHeight] = useState(104);
  const [tabInnerHeight, setTabInnerHeight] = useState(0);
  const lastActiveSalidaUnitsRef = useRef([]);

  // Flujo Oficial de Despacho Táctico idéntico a SENTINEL CAD (KeySelector -> PreDispatchConfirmModal -> DispatchDetails + CompanyUnitsSelector)
  const [showCentralConsole, setShowCentralConsole] = useState(false);
  const [pendingCadKey, setPendingCadKey] = useState(null); // { key, baseKey, supportSubKey, desc } en modal ¿DESPACHAR CLAVE?
  const [cadSirenEnabled, setCadSirenEnabled] = useState(null);
  const [cadActiveCompanies, setCadActiveCompanies] = useState([]);
  const [cadSelectedKey, setCadSelectedKey] = useState(null);
  const [cadSelectedKeyDesc, setCadSelectedKeyDesc] = useState('');

  useEffect(() => {
    if (isSirenOut08 && cadSirenEnabled !== false) {
      setCadSirenEnabled(false);
    }
  }, [isSirenOut08, cadSirenEnabled]);
  const [cadDraftId, setCadDraftId] = useState(null);
  const [confirmingInitialKey, setConfirmingInitialKey] = useState(false);
  const [formClave, setFormClave] = useState('10-0');
  const [formLugar, setFormLugar] = useState('');
  const [formReferencia, setFormReferencia] = useState('');
  const [formCallerName, setFormCallerName] = useState('');
  const [formCallerPhone, setFormCallerPhone] = useState('');
  const [formCallerLoc, setFormCallerLoc] = useState('');
  const [formSupportKey, setFormSupportKey] = useState('');
  const [formSupportCommune, setFormSupportCommune] = useState('');
  const [formAnswers, setFormAnswers] = useState({});
  const [formDetalle, setFormDetalle] = useState('');
  const [cadCoords, setCadCoords] = useState(null);
  const [cadMapLayer, setCadMapLayer] = useState('streets'); // 'streets' | 'satellite'
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [showInterrogationGuide, setShowInterrogationGuide] = useState(true);
  const [selectedUnits, setSelectedUnits] = useState([]);
  const [dispatchingNow, setDispatchingNow] = useState(false);
  // SENTINEL LINK: Solicitud de Ubicación GPS del Alertante (Idéntico a SentinelLinkGeoModal.jsx de SENTINEL CAD)
  const [isSentinelLinkModalOpen, setIsSentinelLinkModalOpen] = useState(false);
  const [sentinelLinkPhoneDigits, setSentinelLinkPhoneDigits] = useState('');
  const [isSentinelLinkCopied, setIsSentinelLinkCopied] = useState(false);
  const [waitingSentinelLinkGeo, setWaitingSentinelLinkGeo] = useState(false);
  const [cadAlertanteGeo, setCadAlertanteGeo] = useState(null);
  const autoClosedSentinelLinkIdsRef = useRef(new Set());
  const addressDebounceRef = useRef(null);
  const cadDraftIdRef = useRef(null);
  const cadMapIframeRef = useRef(null);
  cadDraftIdRef.current = cadDraftId;

  // Animación por tarjeta hoja (sin contenedor padre con opacity < 1 ni transform, para jamás perder backdrop-filter en movimiento)
  const tabFadeAnim = useRef(new Animated.Value(1)).current;
  const tabSlideAnim = useRef(new Animated.Value(0)).current;
  const [isTabAnimating, setIsTabAnimating] = useState(false);
  const [rbStageToken, setRbStageToken] = useState('up-a');
  const rbStageParityRef = useRef(false);
  const [headerContentOffset, setHeaderContentOffset] = useState(
    Platform.OS === 'ios' ? 284 : 278
  );
  const commanderExpandAnim = useRef(new Animated.Value(0)).current;
  const scrollBodyRef = useRef(null);
  const [attendanceRenderLimit, setAttendanceRenderLimit] = useState(20);
  const [disponiblesRenderLimit, setDisponiblesRenderLimit] = useState(24);

  const triggerLeafStageTransition = (direction = 'up') => {
    rbStageParityRef.current = !rbStageParityRef.current;
    setRbStageToken(`${direction}-${rbStageParityRef.current ? 'a' : 'b'}`);
    setBottomNavStretchTick((n) => n + 1);
  };

  const myRadial = String(user?.idRadial ?? '').trim();
  const radialNum = parseInt(myRadial.replace(/\D/g, ''), 10) || 0;
  const userEstado = String(user?.estado || '0-9').trim().toUpperCase();
  const is09 = userEstado === '0-9';
  const is08 = userEstado === '0-8';
  const isRestrictedStatus = ['PERMISO', 'LICENCIA', 'CDS', 'SUSPENDIDO'].includes(userEstado);
  const isRemovableRestrictedStatus = ['PERMISO', 'LICENCIA', 'CDS'].includes(userEstado);
  const [unlockRestrictedToggle, setUnlockRestrictedToggle] = useState(false);
  const lastRestrictedTapTsRef = useRef(0);
  const unlockRestrictedTimerRef = useRef(null);

  useEffect(() => {
    if (!isRemovableRestrictedStatus) {
      setUnlockRestrictedToggle(false);
      if (unlockRestrictedTimerRef.current) {
        clearTimeout(unlockRestrictedTimerRef.current);
        unlockRestrictedTimerRef.current = null;
      }
    }
    return () => {
      if (unlockRestrictedTimerRef.current) {
        clearTimeout(unlockRestrictedTimerRef.current);
        unlockRestrictedTimerRef.current = null;
      }
    };
  }, [isRemovableRestrictedStatus, userEstado]);

  // Reconocimiento reactivo estricto del Operador Central Activo por idRegistro / idRadial (sin falsos positivos por homónimos)
  const isMeCentralOperator = useMemo(() => {
    const opId = String(centralOperatorId ?? '').trim();
    const opName = String(centralOperatorName || '').trim();
    if (!opId && (!opName || opName.toUpperCase() === 'SIN OPERADOR')) return false;
    return isUserActiveCentralOperator(
      user,
      {
        estado: 'activo',
        idRegistro: opId,
        idRadial: String(centralOperatorRadial ?? '').trim(),
        nombreBombero: opName
      },
      firefightersList
    );
  }, [
    user?.idRegistro,
    user?.idRadial,
    user?.nombreBombero,
    user?.nombre,
    centralOperatorId,
    centralOperatorRadial,
    centralOperatorName,
    firefightersList
  ]);

  // Sincronizar modo Operador Central y permiso de Quick Tile de Portón con el puente nativo (iOS + Android)
  const canOpenDoorForNativeTile = useMemo(() => {
    if (!user) return false;
    const myIdReg = String(user.idRegistro || '').trim();
    const liveMe =
      myIdReg && Array.isArray(firefightersList)
        ? firefightersList.find((p) => String(p.idRegistro).trim() === myIdReg) || null
        : null;
    const rad = String(liveMe?.idRadial || user.idRadial || '').trim();
    const cargoUp = String(liveMe?.cargo || user.cargo || '').trim().toUpperCase();
    const isCmd =
      hasCommanderPrivileges(liveMe) ||
      hasCommanderPrivileges(user) ||
      rad === '1' ||
      rad === '01' ||
      cargoUp.includes('COMANDANTE');
    const checkFlag = (v) =>
      v === true ||
      v === 1 ||
      String(v ?? '').trim().toLowerCase() === 'true' ||
      String(v ?? '').trim().toUpperCase() === 'SI';
    const hasPuerta =
      checkFlag(user.puerta) ||
      checkFlag(user.Puerta) ||
      checkFlag(liveMe?.puerta) ||
      checkFlag(liveMe?.Puerta);
    return Boolean(isCmd || isMeCentralOperator || isCentralActive || hasPuerta);
  }, [user, firefightersList, isMeCentralOperator, isCentralActive]);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.AndroidApp?.setGateQuickTileAuthorized) {
        window.AndroidApp.setGateQuickTileAuthorized(Boolean(canOpenDoorForNativeTile));
      }
    } catch (_) {}
  }, [canOpenDoorForNativeTile]);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        if (window.AndroidApp?.setCentralOperatorMode) {
          window.AndroidApp.setCentralOperatorMode(Boolean(isMeCentralOperator));
        }
        if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
          window.webkit.messageHandlers.iOSApp.postMessage({
            action: 'setCentralOperatorMode',
            active: Boolean(isMeCentralOperator)
          });
        }
      }
    } catch (_) {}

    if (isMeCentralOperator) {
      stopDispatchSound();
      if (fullscreenDispatchId) {
        dismissFullscreenDispatch();
      }
    }
  }, [isMeCentralOperator, fullscreenDispatchId]);

  // Escuchar clics o arrastres en el Mapa Táctico de Pre-Despacho (TacticalMapPanoramico de SENTINEL CAD)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return undefined;
    }
    const onMessage = async (event) => {
      try {
        const raw = event?.data;
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'SENTINEL_CAD_MAP_PICK' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
          const pickedLat = Number(msg.lat);
          const pickedLng = Number(msg.lng);
          setCadCoords({ lat: pickedLat, lng: pickedLng });
          setFormLugar('OBTENIENDO DIRECCIÓN...');
          let resolvedAddr = '';
          try {
            const nomRes = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${pickedLat}&lon=${pickedLng}&zoom=18&addressdetails=1`,
              { headers: { 'Accept-Language': 'es' } }
            );
            if (nomRes.ok) {
              const data = await nomRes.json();
              const addr = data?.address || {};
              const poiName = data?.name || addr.amenity || addr.building || addr.shop || '';
              const road = addr.road || addr.street || addr.pedestrian || addr.alley || addr.path || '';
              const house = addr.house_number || '';
              const neigh = addr.neighbourhood || addr.suburb || addr.hamlet || '';
              let streetPart = road;
              if (streetPart && house) streetPart += ` ${house}`;
              if (poiName && streetPart) {
                resolvedAddr = poiName.toLowerCase().includes(streetPart.toLowerCase())
                  ? poiName
                  : `${poiName}, ${streetPart}`;
              } else if (streetPart) {
                resolvedAddr = neigh ? `${streetPart}, ${neigh}` : streetPart;
              } else if (poiName) {
                resolvedAddr = neigh ? `${poiName}, ${neigh}` : poiName;
              }
            }
          } catch (_) {}
          const finalAddr = (resolvedAddr || `COORD: ${pickedLat.toFixed(5)}, ${pickedLng.toFixed(5)}`).toUpperCase();
          setFormLugar(finalAddr);
          if (cadDraftIdRef.current) {
            updateDraftLocationFromCentral(cadDraftIdRef.current, finalAddr, { lat: pickedLat, lng: pickedLng });
          }
        }
      } catch (_) {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Escuchar ubicación fija del alertante en Firestore (`geolocalizaciones_alertantes/{draftId}`) y seguimiento GPS en vivo en RTDB (`telemetria/alertantes/{draftId}`)
  useEffect(() => {
    const targetDraftId = cadDraftId;
    if (!targetDraftId) return undefined;
    const db = getDb();
    const rtdb = getRtdb();
    if (!db && !rtdb) return undefined;

    const handleAlertData = async (data) => {
      if (data && data.lat && data.lng) {
        const isDisc = data.desconectado === true || String(data.estado || '').toLowerCase() === 'desconectado';
        if (isDisc) return;
        const lat = parseFloat(data.lat);
        const lng = parseFloat(data.lng);
        if (!isNaN(lat) && !isNaN(lng)) {
          const acc = data.accuracy || 10;
          setWaitingSentinelLinkGeo(false);

          let fullStr = `COORD: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
              { headers: { 'Accept-Language': 'es' } }
            );
            if (res.ok) {
              const geoJson = await res.json();
              const addr = geoJson.address || {};
              const street = addr.road || addr.street || addr.neighbourhood || '';
              const house = addr.house_number || '';
              if (street) {
                fullStr = `${street} ${house}`.trim().toUpperCase();
              }
            }
          } catch (_) {}

          const alertantePayload = {
            lat,
            lng,
            accuracy: acc,
            address: fullStr,
            telefono: sentinelLinkPhoneDigits
              ? `+569${sentinelLinkPhoneDigits}`
              : data.telefono || data.phone || '',
            timestamp: Date.now()
          };

          setCadAlertanteGeo(alertantePayload);
          if (alertantePayload.telefono && !formCallerPhone) {
            setFormCallerPhone(alertantePayload.telefono);
          }
          try {
            window.AndroidApp?.showToast?.(
              '📍 Ubicación GPS del alertante recibida (Marcador Azul en Mapa)'
            );
          } catch (_) {}

          const idKey = String(targetDraftId);
          if (!autoClosedSentinelLinkIdsRef.current.has(idKey)) {
            autoClosedSentinelLinkIdsRef.current.add(idKey);
            setIsSentinelLinkModalOpen(false);
          }
        }
      }
    };

    const cleanups = [];
    if (db) {
      const unsubFs = onSnapshot(
        doc(db, 'geolocalizaciones_alertantes', String(targetDraftId)),
        (snap) => { if (snap.exists()) handleAlertData(snap.data()); },
        () => {}
      );
      cleanups.push(unsubFs);
    }
    if (rtdb) {
      const alertRef = rtdbRef(rtdb, `telemetria/alertantes/${String(targetDraftId)}`);
      const onAlertValue = (snap) => handleAlertData(snap.val());
      onValue(alertRef, onAlertValue, () => {});
      cleanups.push(() => {
        try { off(alertRef, 'value', onAlertValue); } catch (_) {}
      });
    }

    return () => {
      cleanups.forEach((fn) => { try { fn(); } catch (_) {} });
    };
  }, [cadDraftId, sentinelLinkPhoneDigits, formCallerPhone]);

  // Visibilidad y facultades estrictas de Comandante (`idRadial == "1"`), `modoAdmin: true` en vivo, u `Operador CAD` activo
  const liveCurrentUser = useMemo(() => {
    const myRegId = String(user?.idRegistro || '').trim();
    if (myRegId && Array.isArray(firefightersList)) {
      const liveMe = firefightersList.find((f) => String(f?.idRegistro || '').trim() === myRegId);
      if (liveMe) return { ...user, ...liveMe };
    }
    return user;
  }, [user, firefightersList]);

  const isModoAdmin = useMemo(() => {
    const myRegId = String(user?.idRegistro || '').trim();
    if (myRegId && Array.isArray(firefightersList)) {
      const liveMe = firefightersList.find((f) => String(f?.idRegistro || '').trim() === myRegId);
      if (liveMe && (liveMe.modoAdmin !== undefined || liveMe.ModoAdmin !== undefined || liveMe.modoadmin !== undefined)) {
        return hasAdminModeFlag(liveMe);
      }
    }
    return hasAdminModeFlag(liveCurrentUser);
  }, [user, firefightersList, liveCurrentUser]);

  const effectiveTipoInstitucion = useMemo(
    () => normalizeInstitutionType(tipoInstitucion, nombreMostrar || clientName),
    [tipoInstitucion, nombreMostrar, clientName]
  );

  const [liveInstitutionModules, setLiveInstitutionModules] = useState(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const cached = window.localStorage.getItem('@sentinel_one_v3_modulos_sistema');
        if (cached) {
          return normalizeInstitutionModulesConfig(JSON.parse(cached), effectiveTipoInstitucion);
        }
      }
    } catch (_) {}
    return normalizeInstitutionModulesConfig(modulosSistema, effectiveTipoInstitucion);
  });
  const lastModulosTsRef = useRef(0);
  const lastTonesManifestSigRef = useRef('');

  useEffect(() => {
    let unsubMod = null;
    let unsubTones = null;
    let cancelled = false;

    ensureFirebaseAuth()
      .catch(() => {})
      .finally(() => {
        if (cancelled) return;
        const db = getDb();
        if (!db) return;
        try {
          unsubMod = onSnapshot(
            doc(db, 'configuracion', 'modulos_sistema'),
            (snap) => {
              if (!snap.exists()) return;
              const raw = snap.data() || {};
              const ts = Math.max(Number(raw._metaTimestamp || 0), getEntityMaxTimestamp(raw));
              if (ts > 0 && ts < lastModulosTsRef.current) return;
              if (ts > 0) lastModulosTsRef.current = ts;
              const norm = normalizeInstitutionModulesConfig(raw, effectiveTipoInstitucion);
              setLiveInstitutionModules(norm);
              try {
                if (typeof window !== 'undefined') {
                  window.__SENTINEL_ONE_MODULES_CFG__ = norm.one;
                  window.localStorage?.setItem('@sentinel_one_v3_modulos_sistema', JSON.stringify(norm));
                }
              } catch (_) {}
            },
            () => {}
          );

          unsubTones = onSnapshot(
            doc(db, 'configuracion', 'radio_despacho'),
            (snap) => {
              if (!snap.exists()) return;
              const manifest = buildMobileCustomTonesManifest(snap.data() || {});
              const sig = JSON.stringify(manifest.entries || {});
              if (sig === lastTonesManifestSigRef.current) return;
              lastTonesManifestSigRef.current = sig;
              try {
                if (typeof window !== 'undefined') {
                  window.__SENTINEL_CUSTOM_TONES_MANIFEST__ = manifest;
                  if (typeof window.AndroidApp?.syncCustomInstitutionTones === 'function') {
                    window.AndroidApp.syncCustomInstitutionTones(JSON.stringify(manifest));
                  }
                  if (typeof window.webkit?.messageHandlers?.iOSApp?.postMessage === 'function') {
                    window.webkit.messageHandlers.iOSApp.postMessage({
                      action: 'syncCustomInstitutionTones',
                      manifest
                    });
                  }
                }
              } catch (_) {}
            },
            () => {}
          );
        } catch (_) {}
      });

    return () => {
      cancelled = true;
      try {
        unsubMod?.();
        unsubTones?.();
      } catch (_) {}
    };
  }, [licenseKey, effectiveTipoInstitucion]);

  const oneModulesCfg = useMemo(() => {
    const resolved =
      liveInstitutionModules?.one ||
      normalizeInstitutionModulesConfig(modulosSistema, effectiveTipoInstitucion).one ||
      {};
    try {
      if (typeof window !== 'undefined') {
        window.__SENTINEL_ONE_MODULES_CFG__ = resolved;
      }
    } catch (_) {}
    return resolved;
  }, [liveInstitutionModules, modulosSistema, effectiveTipoInstitucion]);

  const isStrictCommander = Boolean(
    isCanonicalCommander(liveCurrentUser) ||
      isModoAdmin ||
      String(liveCurrentUser?.idRadial ?? myRadial).trim() === '1'
  );
  const showOrdenesTab = oneModulesCfg.ordenes !== false;
  const showAlertasTab = oneModulesCfg.alertas !== false;
  const showAsistenciaTab = oneModulesCfg.asistencia !== false;
  const showSciTab = Boolean(isStrictCommander && isSciTabActive && oneModulesCfg.sci !== false);
  const showDisponiblesTab = Boolean(
    (isMeCentralOperator || isStrictCommander) && oneModulesCfg.disponibles !== false
  );
  const visibleTabs = [
    'actividad',
    ...(showOrdenesTab ? ['ordenes'] : []),
    ...(showAlertasTab ? ['alertas'] : []),
    ...(showSciTab ? ['sci'] : []),
    ...(showAsistenciaTab ? ['asistencia'] : []),
    ...(showDisponiblesTab ? ['disponibles'] : [])
  ];

  useEffect(() => {
    if (!visibleTabs.includes(currentTab)) {
      setCurrentTab('actividad');
    }
  }, [currentTab, showOrdenesTab, showAlertasTab, showSciTab, showAsistenciaTab, showDisponiblesTab]);

  // Guía post-actualización ("Veamos qué hay de nuevo" -> "Seguir guía"): solo en primera apertura tras actualizar y SIEMPRE que NO haya un despacho activo
  const hasActiveEmergencyForWhatsNew = Boolean(
    activeDispatch ||
      (Array.isArray(dispatchesList) && dispatchesList.length > 0) ||
      fullscreenDispatchId ||
      activeEvacuationAlert ||
      interCorpsAlert
  );

  useEffect(() => {
    if (hasActiveEmergencyForWhatsNew && whatsNewGuidePhase !== 'IDLE') {
      setWhatsNewGuidePhase('IDLE');
      setProfileDrawerVisible(false);
    }
  }, [hasActiveEmergencyForWhatsNew, whatsNewGuidePhase]);

  useEffect(() => {
    if (isBooting || !isInitialBootDataReady) return undefined;
    if (guidedTourVisible) return undefined;
    if (hasActiveEmergencyForWhatsNew) return undefined;
    if (oneModulesCfg.estados0809 === false) return undefined;
    if (!isSentinelOneEcosystemMode()) return undefined;
    if (readOnboardingFlagSync(WHATS_NEW_AUTOCONFIG_SEEN_KEY)) return undefined;

    let cancelled = false;
    let timerId = null;

    Promise.all([
      readOnboardingFlagAsync(GUIDED_TOUR_SEEN_KEY),
      readOnboardingFlagAsync(WHATS_NEW_AUTOCONFIG_SEEN_KEY)
    ]).then(([initialTourSeen, whatsNewSeen]) => {
      if (cancelled || !initialTourSeen || whatsNewSeen) return;
      timerId = setTimeout(() => {
        if (!cancelled) {
          setWhatsNewGuidePhase('WELCOME_MODAL');
        }
      }, 480);
    });

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [
    isBooting,
    isInitialBootDataReady,
    guidedTourVisible,
    hasActiveEmergencyForWhatsNew,
    oneModulesCfg.estados0809
  ]);

  useEffect(() => {
    if (!showDisponiblesTab) {
      lastActiveSalidaUnitsRef.current = [];
      if (isCommanderGpsModalOpen) setIsCommanderGpsModalOpen(false);
      if (selectedBomberoModal) setSelectedBomberoModal(null);
      if (isCommanderFleetExpanded) setIsCommanderFleetExpanded(false);
      if (isPersonalExpanded) setIsPersonalExpanded(false);
      if (showCentralConsole) setShowCentralConsole(false);
      if (currentTab === 'disponibles') {
        triggerLeafStageTransition('left');
        setCurrentTab('actividad');
      }
    }
  }, [
    showDisponiblesTab,
    currentTab,
    isCommanderGpsModalOpen,
    selectedBomberoModal,
    isCommanderFleetExpanded,
    isPersonalExpanded,
    showCentralConsole
  ]);

  useEffect(() => {
    if (!showSciTab) {
      const timer = setTimeout(() => {
        if (currentTab === 'sci') {
          triggerLeafStageTransition('left');
          setCurrentTab('actividad');
        }
        if (chatModalVisible && !activeChatAlert) {
          setChatModalVisible(false);
        }
      }, 600);
      return () => clearTimeout(timer);
    }
  }, [currentTab, showSciTab, chatModalVisible, activeChatAlert]);

  const triggerHaptic = (style = 'medium') => {
    try {
      if (Platform.OS !== 'web') {
        if (style === 'heavy') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        else if (style === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      }
    } catch (e) {}
  };

  const switchTabAnimated = (targetTab) => {
    if (targetTab === currentTab) return;
    const prevIdx = visibleTabs.indexOf(currentTab);
    const nextIdx = visibleTabs.indexOf(targetTab);
    const dir = nextIdx >= prevIdx ? 1 : -1;

    triggerHaptic('medium');
    if (targetTab === 'sci' && typeof markSciAsRead === 'function') {
      markSciAsRead();
    }

    // Carga progresiva por scroll en grillas grandes (evita montar cientos de nodos de golpe)
    if (targetTab === 'asistencia') {
      setAttendanceRenderLimit(20);
    } else if (targetTab === 'disponibles') {
      setDisponiblesRenderLimit(24);
    }

    triggerLeafStageTransition(dir >= 0 ? 'right' : 'left');
    setCurrentTab(targetTab);

    if (scrollBodyRef.current && typeof scrollBodyRef.current.scrollTo === 'function') {
      scrollBodyRef.current.scrollTo({ y: 0, animated: false });
    }

    if (Platform.OS !== 'web') {
      tabFadeAnim.stopAnimation();
      tabSlideAnim.stopAnimation();
      setIsTabAnimating(true);
      tabFadeAnim.setValue(0);
      tabSlideAnim.setValue(dir * 32);

      Animated.parallel([
        Animated.timing(tabFadeAnim, {
          toValue: 1,
          duration: 230,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        }),
        Animated.timing(tabSlideAnim, {
          toValue: 0,
          duration: 230,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        })
      ]).start(() => {
        setIsTabAnimating(false);
      });
    }
  };

  // Manejo inteligente del botón/gesto Atrás de Android para no cerrar la aplicación por accidente
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onNativeBack = () => {
      if (fullscreenDispatchId) {
        setFullscreenDispatchId(null);
        return;
      }
      if (whatsNewGuidePhase !== 'IDLE') {
        persistOnboardingFlag(WHATS_NEW_AUTOCONFIG_SEEN_KEY);
        setWhatsNewGuidePhase('IDLE');
        if (profileDrawerVisible) {
          setProfileDrawerVisible(false);
        }
        return;
      }
      if (isCommanderGpsModalOpen) {
        setIsCommanderGpsModalOpen(false);
        return;
      }
      if (isSentinelLinkModalOpen) {
        setIsSentinelLinkModalOpen(false);
        return;
      }
      if (pendingCadKey) {
        setPendingCadKey(null);
        return;
      }
      if (selectedAttendanceModal) {
        setSelectedAttendanceModal(null);
        return;
      }
      if (vistosModalItem) {
        setVistosModalItem(null);
        return;
      }
      if (selectedOrdenModal) {
        setSelectedOrdenModal(null);
        return;
      }
      if (selectedBomberoModal) {
        setSelectedBomberoModal(null);
        return;
      }
      if (chatModalVisible) {
        setChatModalVisible(false);
        return;
      }
      if (createModalMode) {
        setCreateModalMode(null);
        return;
      }
      if (profileDrawerVisible) {
        setProfileDrawerVisible(false);
        return;
      }
      if (sentinelMedModalVisible) {
        setSentinelMedModalVisible(false);
        return;
      }
      if (sentinelSciModalVisible) {
        setSentinelSciModalVisible(false);
        return;
      }
      if (showCentralConsole) {
        setShowCentralConsole(false);
        return;
      }
      if (currentTab !== 'actividad') {
        switchTabAnimated('actividad');
        return;
      }
      if (window.AndroidApp?.minimizeApp) {
        window.AndroidApp.minimizeApp();
      }
    };
    window.addEventListener('sentinelBackButton', onNativeBack);
    return () => {
      window.removeEventListener('sentinelBackButton', onNativeBack);
    };
  }, [
    fullscreenDispatchId,
    isCommanderGpsModalOpen,
    isSentinelLinkModalOpen,
    pendingCadKey,
    selectedAttendanceModal,
    vistosModalItem,
    selectedOrdenModal,
    selectedBomberoModal,
    chatModalVisible,
    createModalMode,
    profileDrawerVisible,
    sentinelMedModalVisible,
    sentinelSciModalVisible,
    showCentralConsole,
    currentTab
  ]);

  // Detección de swipe horizontal confiable en toda la pantalla (incluyendo cuando el dedo inicia sobre tarjetas o dentro del ScrollView)
  const touchStartX = useRef(null);
  const touchStartY = useRef(null);
  const touchLastX = useRef(null);
  const touchLastY = useRef(null);
  const touchStartTime = useRef(0);
  const touchMaxAbsDy = useRef(0);
  const touchSwipeTriggered = useRef(false);
  const lastSwipeTs = useRef(0);
  const swipeStateRef = useRef({});
  swipeStateRef.current = {
    currentTab,
    visibleTabs,
    switchTabAnimated,
    anyModalOpen: Boolean(
      fullscreenDispatchId ||
        isDispatchRequestModalOpen ||
        isCommanderGpsModalOpen ||
        isSentinelLinkModalOpen ||
        pendingCadKey ||
        selectedAttendanceModal ||
        vistosModalItem ||
        selectedOrdenModal ||
        selectedBomberoModal ||
        chatModalVisible ||
        createModalMode ||
        profileDrawerVisible ||
        sentinelMedModalVisible ||
        sentinelSciModalVisible
    )
  };

  const extractTouchPoint = (e) => {
    const ne = e?.nativeEvent || e;
    const t =
      ne?.touches?.[0] ||
      ne?.changedTouches?.[0] ||
      e?.touches?.[0] ||
      e?.changedTouches?.[0] ||
      ne;
    const x = t?.pageX ?? t?.clientX ?? t?.screenX ?? null;
    const y = t?.pageY ?? t?.clientY ?? t?.screenY ?? null;
    return { x, y };
  };

  const isIgnoredSwipeTarget = (e) => {
    try {
      const target = e?.target || e?.nativeEvent?.target;
      if (!target) return false;
      const tag = String(target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (typeof target.closest === 'function') {
        if (target.closest('.leaflet-container')) return true;
        if (target.closest('[data-sentinel-no-tab-swipe="1"]')) return true;
        if (target.closest('input, textarea')) return true;
      }
    } catch (_) {}
    return false;
  };

  const tryExecuteHorizontalSwipe = (dx, dy, maxDy, elapsed, minDx = 46) => {
    const now = Date.now();
    if (touchSwipeTriggered.current) return false;
    if (now - lastSwipeTs.current < 240) return false;
    const {
      currentTab: activeTab,
      visibleTabs: tabs,
      switchTabAnimated: doSwitch,
      anyModalOpen
    } = swipeStateRef.current;
    if (anyModalOpen) return false;

    const isHorizontalSwipe =
      Math.abs(dx) >= minDx &&
      Math.abs(dx) > Math.abs(dy) * 1.38 &&
      maxDy < 90 &&
      elapsed <= 900;

    if (!isHorizontalSwipe) return false;

    const currentIndex = tabs.indexOf(activeTab);
    if (currentIndex === -1) return false;

    if (dx < 0 && currentIndex < tabs.length - 1) {
      touchSwipeTriggered.current = true;
      lastSwipeTs.current = now;
      doSwitch(tabs[currentIndex + 1]);
      return true;
    }
    if (dx > 0 && currentIndex > 0) {
      touchSwipeTriggered.current = true;
      lastSwipeTs.current = now;
      doSwitch(tabs[currentIndex - 1]);
      return true;
    }
    return false;
  };

  const handleTouchStart = (e) => {
    if (swipeStateRef.current.anyModalOpen || isIgnoredSwipeTarget(e)) {
      touchStartX.current = null;
      touchStartY.current = null;
      return;
    }
    const { x, y } = extractTouchPoint(e);
    const screenW = Dimensions.get('window').width || 390;
    // Ignorar únicamente los 14px extremos del borde de gestos del sistema Android
    if (typeof x === 'number' && typeof y === 'number' && x > 14 && x < screenW - 14) {
      touchStartX.current = x;
      touchStartY.current = y;
      touchLastX.current = x;
      touchLastY.current = y;
      touchStartTime.current = Date.now();
      touchMaxAbsDy.current = 0;
      touchSwipeTriggered.current = false;
    } else {
      touchStartX.current = null;
      touchStartY.current = null;
    }
  };

  const handleTouchMove = (e) => {
    if (typeof touchStartX.current !== 'number' || typeof touchStartY.current !== 'number') {
      return;
    }
    const { x, y } = extractTouchPoint(e);
    if (typeof x === 'number' && typeof y === 'number') {
      touchLastX.current = x;
      touchLastY.current = y;
      const absDy = Math.abs(y - touchStartY.current);
      if (absDy > touchMaxAbsDy.current) {
        touchMaxAbsDy.current = absDy;
      }
      const dx = x - touchStartX.current;
      const dy = y - touchStartY.current;
      const elapsed = Date.now() - touchStartTime.current;
      // Si el usuario ya deslizó claramente en horizontal (>= 64px), cambiar de pestaña al instante sin esperar touchend (evita pérdida por touchcancel del ScrollView)
      if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.55 && touchMaxAbsDy.current < 75) {
        tryExecuteHorizontalSwipe(dx, dy, touchMaxAbsDy.current, elapsed, 64);
      }
    }
  };

  const handleTouchEnd = (e) => {
    if (typeof touchStartX.current !== 'number' || typeof touchStartY.current !== 'number') {
      return;
    }
    const { x, y } = extractTouchPoint(e);
    const startX = touchStartX.current;
    const startY = touchStartY.current;
    const endX = typeof x === 'number' ? x : touchLastX.current;
    const endY = typeof y === 'number' ? y : touchLastY.current;
    const elapsed = Date.now() - touchStartTime.current;
    const maxDy = touchMaxAbsDy.current;

    touchStartX.current = null;
    touchStartY.current = null;
    touchLastX.current = null;
    touchLastY.current = null;
    touchMaxAbsDy.current = 0;

    if (typeof endX !== 'number' || typeof endY !== 'number') return;

    const dx = endX - startX;
    const dy = endY - startY;
    tryExecuteHorizontalSwipe(dx, dy, maxDy, elapsed, 44);
  };

  // Listeners nativos en fase de captura (window) para que los TouchableOpacity / tarjetas hijas o touchcancel de Android WebView nunca bloqueen el deslizamiento entre pestañas
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return undefined;
    }
    const onWinTouchStart = (e) => handleTouchStart(e);
    const onWinTouchMove = (e) => handleTouchMove(e);
    const onWinTouchEnd = (e) => handleTouchEnd(e);
    const onWinTouchCancel = (e) => handleTouchEnd(e);
    const onWinClickCapture = (e) => {
      if (Date.now() - lastSwipeTs.current < 340) {
        try {
          e.stopPropagation();
          e.preventDefault();
        } catch (_) {}
      }
    };

    window.addEventListener('touchstart', onWinTouchStart, { capture: true, passive: true });
    window.addEventListener('touchmove', onWinTouchMove, { capture: true, passive: true });
    window.addEventListener('touchend', onWinTouchEnd, { capture: true, passive: true });
    window.addEventListener('touchcancel', onWinTouchCancel, { capture: true, passive: true });
    window.addEventListener('click', onWinClickCapture, true);

    return () => {
      window.removeEventListener('touchstart', onWinTouchStart, { capture: true });
      window.removeEventListener('touchmove', onWinTouchMove, { capture: true });
      window.removeEventListener('touchend', onWinTouchEnd, { capture: true });
      window.removeEventListener('touchcancel', onWinTouchCancel, { capture: true });
      window.removeEventListener('click', onWinClickCapture, true);
    };
  }, []);

  const handleResponseForDispatch = async (serviceId, type) => {
    triggerHaptic('heavy');
    const targetId = String(serviceId || activeDispatch?.idServicio || '').trim();
    if (targetId) {
      await setEmergencyResponse(targetId, type);
    }
  };

  const handleResponse = async (type) => {
    await handleResponseForDispatch(activeDispatch?.idServicio, type);
  };

  const handleTimbrePress = async () => {
    if (gateState !== 'IDLE') return;
    triggerHaptic('success');
    setGateState('TOCADO');
    try {
      window.AndroidApp?.showToast?.('Timbre tocado: Notificación enviada al Operador');
    } catch (_) {}
    await solicitarAperturaPuerta();
    setTimeout(() => {
      setGateState('IDLE');
    }, 30000);
  };

  const allActiveDispatches = useMemo(() => {
    if (Array.isArray(dispatchesList) && dispatchesList.length > 0) {
      return dispatchesList;
    }
    return activeDispatch ? [activeDispatch] : [];
  }, [dispatchesList, activeDispatch]);

  const hasActiveEmergencyForSci = useMemo(
    () =>
      allActiveDispatches.some((d) => {
        if (!d || d.finalizadoAt) return false;
        const st = String(d.estado || 'activa').trim().toLowerCase();
        if (st === 'finalizado' || st === 'finalizada' || st === 'cerrado' || st === 'cancelado') {
          return false;
        }
        const sId = String(d.idServicio || d.id || '').trim();
        const cl = String(d.clave || '').trim().toUpperCase();
        if (['10-9', '6-13', '6-14', '6-15'].includes(cl)) {
          return Boolean(localSciIncidentsMap?.[sId]?.activo === true);
        }
        return true;
      }),
    [allActiveDispatches, localSciIncidentsMap]
  );

  // Acceso permanente (Comandantes 1..3, Capitanes 41..49, modoAdmin, accesoSci) + Acceso temporal dinámico mientras sea reconocido como CI o Staff en SCI durante un despacho activo
  const mySciAccessInfo = useMemo(
    () =>
      resolvePersonDynamicSciAccess(
        liveCurrentUser || user,
        localSciIncidentsMap,
        allActiveDispatches
      ),
    [liveCurrentUser, user, localSciIncidentsMap, allActiveDispatches]
  );
  const canOpenOwnSci = Boolean(hasActiveEmergencyForSci && mySciAccessInfo.hasAccess);

  // Si se cierra el despacho o el bombero deja de ser CI / Staff en SCI, cerrar automáticamente la consola SCI
  const prevCanOpenSciRef = useRef(canOpenOwnSci);
  useEffect(() => {
    if (prevCanOpenSciRef.current && !canOpenOwnSci && sentinelSciModalVisible) {
      setSentinelSciModalVisible(false);
      setSentinelSciServiceId('');
      emitSentinelToast('Mando SCI transferido o finalizado', 'info');
    }
    prevCanOpenSciRef.current = canOpenOwnSci;
  }, [canOpenOwnSci, sentinelSciModalVisible]);

  const myResponse = user?.enServicio;
  const hasAssisted = Boolean(
    myResponse &&
      allActiveDispatches.some((d) => String(myResponse) === String(d.idServicio || d.id))
  );
  const hasDeclined = Boolean(
    myResponse &&
      activeDispatch?.idServicio &&
      String(myResponse) === `-${activeDispatch.idServicio}`
  );
  const inService = Boolean(
    myResponse &&
      String(myResponse).trim() !== '0' &&
      String(myResponse).trim() !== '' &&
      !String(myResponse).trim().startsWith('-') &&
      hasAssisted
  );

  // Jerarquía de visualización según ID Radial, Rol o `modoAdmin: true` (MainScreen.kt)
  const isComandante = Boolean(isStrictCommander || user?.cargo?.toUpperCase().includes('COMANDANTE'));
  const canSeeWhoViewed = Boolean(isStrictCommander || isComandante);

  // Carga bajo demanda de la colección `personal`: solo se suscribe cuando realmente se abre PERSONAL, Mapa de Ubicaciones, Despacho Activo, Alertas/Chat/Vistos, MED o SCI
  useEffect(() => {
    const needsFullRoster = Boolean(
      isPersonalExpanded ||
        isCommanderGpsModalOpen ||
        allActiveDispatches.length > 0 ||
        currentTab === 'alertas' ||
        currentTab === 'sci' ||
        (currentTab === 'ordenes' && canSeeWhoViewed) ||
        chatModalVisible ||
        createModalMode ||
        vistosModalItem ||
        sentinelMedModalVisible ||
        sentinelSciModalVisible
    );
    if (needsFullRoster && typeof ensureFullPersonalDirectoryLoaded === 'function') {
      ensureFullPersonalDirectoryLoaded();
    }
  }, [
    isPersonalExpanded,
    isCommanderGpsModalOpen,
    allActiveDispatches.length,
    currentTab,
    canSeeWhoViewed,
    chatModalVisible,
    createModalMode,
    vistosModalItem,
    sentinelMedModalVisible,
    sentinelSciModalVisible,
    ensureFullPersonalDirectoryLoaded
  ]);
  const isAyudante = myRadial === '25' || user?.cargo?.toUpperCase().includes('AYUDANTE');
  const isSecretario = myRadial === '32' || user?.cargo?.toUpperCase().includes('SECRETARIO');
  const isOperadorCad = user?.cargo?.toUpperCase().includes('OPERADOR') || isMeCentralOperator;
  const canViewAllCompanies = isComandante || isOperadorCad || isAyudante;

  const isCapitan = radialNum >= 40 && radialNum <= 49;
  const capitanCompany = isCapitan ? (radialNum % 10 || 1) : null;

  const isDirector = radialNum >= 70 && radialNum <= 79;
  const directorCompany = isDirector ? (radialNum % 10 || 1) : null;

  const canPublishOrders = isComandante || isAyudante || isOperadorCad;
  const canPublishAlerts = isComandante || isAyudante || isSecretario || isCapitan || isDirector || isOperadorCad;
  const currentUserNameUpper = String(user?.nombreBombero || user?.nombre || '').trim().toUpperCase();
  const currentUserShortUpper = String(formatShortPersonName(currentUserNameUpper) || '').trim().toUpperCase();

  const isAuthoredByCurrentUser = (authorStr = '') => {
    const up = String(authorStr || '').trim().toUpperCase();
    if (!up) return false;
    if (currentUserNameUpper && up.includes(currentUserNameUpper)) return true;
    if (currentUserShortUpper && currentUserShortUpper.length >= 4 && up.includes(currentUserShortUpper)) return true;
    return false;
  };

  const canUserEditOrder = (ord) =>
    Boolean(
      canPublishOrders ||
        isCentralActive ||
        isAuthoredByCurrentUser(ord?.firmaNombre) ||
        isAuthoredByCurrentUser(ord?.quienAlerta)
    );

  const canUserEditAlert = (alerta) =>
    Boolean(
      isComandante ||
        isAyudante ||
        isCentralActive ||
        isOperadorCad ||
        isAuthoredByCurrentUser(alerta?.quienAlerta)
    );

  const handleStartEditOrden = (ord) => {
    if (!ord) return;
    triggerHaptic('medium');
    setSelectedOrdenModal(null);
    setEditingAlertOrderItem(ord);
    setCreateModalMode('orden');
  };

  const handleStartEditAlerta = (alerta) => {
    if (!alerta) return;
    triggerHaptic('medium');
    setSelectedOrdenModal(null);
    setEditingAlertOrderItem(alerta);
    setCreateModalMode('alerta');
  };

  // Colores translúcidos Liquid Glass unificados en todas las tarjetas (mismo desenfoque real de Despachos Activos)
  const glassSurfaceBg = isPinkMode
    ? 'rgba(58, 12, 42, 0.54)'
    : isDarkMode
      ? 'rgba(14, 18, 30, 0.52)'
      : 'rgba(255, 255, 255, 0.70)';
  const gridGlassSurfaceBg = glassSurfaceBg;
  const glassSurfaceBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.36)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(15, 23, 42, 0.12)';
  const accentHighlightHex = isPinkMode ? '#F472B6' : '#F87171';

  const handleMainScroll = (e) => {
    const ne = e?.nativeEvent;
    if (!ne) return;
    const offsetY = ne.contentOffset?.y || 0;
    const viewH = ne.layoutMeasurement?.height || 0;
    const contentH = ne.contentSize?.height || 0;
    if (contentH <= 0 || offsetY + viewH < contentH - 420) return;

    if (currentTab === 'asistencia') {
      const totalHist = Array.isArray(attendanceList) ? attendanceList.length : 0;
      if (attendanceRenderLimit < totalHist + 20) {
        setAttendanceRenderLimit((prev) => prev + 20);
      }
    } else if (currentTab === 'disponibles') {
      const totalDisp = Array.isArray(firefightersList) ? firefightersList.length : 0;
      if (disponiblesRenderLimit < totalDisp + 24) {
        setDisponiblesRenderLimit((prev) => prev + 24);
      }
    }
  };

  const getTopStatusCardColors = () => {
    if (isPinkMode) {
      switch (userEstado) {
        case '0-9':
          return { bg: 'rgba(6, 120, 62, 0.84)', border: 'rgba(52, 211, 153, 0.78)' };
        case '0-8':
          return { bg: 'rgba(136, 19, 55, 0.78)', border: 'rgba(251, 113, 133, 0.72)' };
        case 'PERMISO':
          return { bg: 'rgba(124, 58, 10, 0.80)', border: 'rgba(251, 146, 60, 0.72)' };
        case 'LICENCIA':
          return { bg: 'rgba(8, 82, 128, 0.82)', border: 'rgba(56, 189, 248, 0.72)' };
        case 'CDS':
          return { bg: 'rgba(115, 92, 10, 0.82)', border: 'rgba(250, 204, 21, 0.72)' };
        case 'SUSPENDIDO':
          return { bg: 'rgba(76, 18, 110, 0.80)', border: 'rgba(192, 132, 252, 0.72)' };
        default:
          return { bg: 'rgba(136, 19, 55, 0.78)', border: 'rgba(251, 113, 133, 0.72)' };
      }
    }
    if (isDarkMode) {
      switch (userEstado) {
        case '0-9':
          return { bg: 'rgba(14, 58, 26, 0.68)', border: 'rgba(52, 211, 153, 0.48)' };
        case '0-8':
          return { bg: 'rgba(88, 18, 18, 0.68)', border: 'rgba(248, 113, 113, 0.48)' };
        case 'PERMISO':
          return { bg: 'rgba(88, 48, 8, 0.68)', border: 'rgba(255, 149, 0, 0.50)' };
        case 'LICENCIA':
          return { bg: 'rgba(9, 58, 88, 0.68)', border: 'rgba(56, 189, 248, 0.50)' };
        case 'CDS':
          return { bg: 'rgba(88, 75, 8, 0.68)', border: 'rgba(250, 204, 21, 0.50)' };
        case 'SUSPENDIDO':
          return { bg: 'rgba(56, 12, 80, 0.68)', border: 'rgba(192, 132, 252, 0.50)' };
        default:
          return { bg: 'rgba(88, 18, 18, 0.68)', border: 'rgba(248, 113, 113, 0.48)' };
      }
    } else {
      switch (userEstado) {
        case '0-9':
          return { bg: 'rgba(200, 230, 201, 0.76)', border: 'rgba(102, 187, 106, 0.72)' };
        case '0-8':
          return { bg: 'rgba(255, 205, 210, 0.76)', border: 'rgba(229, 115, 115, 0.72)' };
        case 'PERMISO':
          return { bg: 'rgba(255, 224, 178, 0.76)', border: 'rgba(255, 183, 77, 0.72)' };
        case 'LICENCIA':
          return { bg: 'rgba(179, 229, 252, 0.76)', border: 'rgba(79, 195, 247, 0.72)' };
        case 'CDS':
          return { bg: 'rgba(255, 249, 196, 0.78)', border: 'rgba(255, 241, 118, 0.78)' };
        case 'SUSPENDIDO':
          return { bg: 'rgba(225, 190, 231, 0.76)', border: 'rgba(186, 104, 200, 0.72)' };
        default:
          return { bg: 'rgba(255, 205, 210, 0.76)', border: 'rgba(229, 115, 115, 0.72)' };
      }
    }
  };

  // Órdenes y Alertas (reales de Firestore)
  const effectiveOrders = Array.isArray(ordersList) ? ordersList : [];

  const isConformeByMe = (conformeStr = '') => {
    const list = String(conformeStr)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return list.includes(myRadial) || list.includes(String(user?.idRegistro || ''));
  };

  const unreadOrdersCount = effectiveOrders.filter((o) => !isConformeByMe(o.conforme)).length;
  const unreadAlertsCount = (alertsList || []).filter((a) => !isConformeByMe(a.conforme)).length;

  const handleOpenOrden = async (orden) => {
    triggerHaptic('medium');
    setSelectedOrdenModal(orden);
    if (orden?.id) {
      await registerConforme(orden, myRadial);
    }
  };

  const handleOpenAlerta = async (alerta) => {
    triggerHaptic('medium');
    setSelectedOrdenModal({
      ...alerta,
      isAlertaComunicado: true
    });
    if (alerta?.id) {
      await registerConforme(alerta, myRadial);
    }
  };

  // Resolver lista real de compañías de la institución según la Licencia y Material Mayor (Ley #3 y #7).
  // NUNCA extrae compañías desde `firefightersList` (personal) para evitar que bomberos de prueba agreguen compañías no registradas en la licencia.
  const institutionCompaniesList = useMemo(() => {
    const licenseKeysCount =
      cuarteles && typeof cuarteles === 'object' ? Object.keys(cuarteles).length : 0;
    const isExplicitSingleCompanyLicense =
      Number(totalCompanias || 1) <= 1 && licenseKeysCount <= 1;

    if (isExplicitSingleCompanyLicense) {
      const singleList = getInstitutionCompanies(cuarteles, []);
      const first = singleList[0] || {
        id: '1',
        ordinal: 'PRIMERA',
        name: '1ª COMPAÑÍA',
        alias: '1ª CÍA',
        cuartel: 'CUARTEL CENTRAL'
      };
      return [
        {
          ...first,
          id: String(first.id || '1'),
          filterLabel: `${first.id || '1'}° CIA`
        }
      ];
    }

    const baseList =
      licenseKeysCount > 0
        ? getInstitutionCompanies(cuarteles, [])
        : getInstitutionCompanies(cuarteles, vehiculosList);

    return baseList.map((c) => ({
      ...c,
      id: String(c.id),
      filterLabel: `${c.id}° CIA`
    }));
  }, [vehiculosList, cuarteles, totalCompanias]);

  const hasMultipleCadCompanies = institutionCompaniesList.length > 1;
  const isSingleCompanyInstitution = !hasMultipleCadCompanies;

  // Evaluar si un vehículo está disponible (0-9 DISP, 0-8 F/S o EN {CLAVE}) reutilizando resolveCoreUnitStatusInfo de SHARED/sentinelCore.js (Regla #11)
  const getCadVehicleAvailability = (v) => {
    const activeDispatchesExcludingDraft = allActiveDispatches.filter(
      (d) => !cadDraftId || String(d.idServicio) !== String(cadDraftId)
    );
    return resolveCoreUnitStatusInfo(v, activeDispatchesExcludingDraft, vehiculosList);
  };

  // Calcular protocolo sugerido adaptado a las compañías activas y unidades disponibles (idéntico a adaptUnitsForCompanies de SENTINEL CAD)
  const getRecommendedUnitsForKey = (key, activeComps = cadActiveCompanies) => {
    const effComps = !hasMultipleCadCompanies
      ? [institutionCompaniesList[0]?.id || '1']
      : Array.isArray(activeComps)
        ? activeComps.map(String)
        : [];
    const cleanBaseKey = /^10-12(?:\s|$)/i.test(String(key || '').trim()) ? '10-12' : key;
    const defaultProto =
      DEFAULT_PROTOCOLS[key] ||
      DEFAULT_PROTOCOLS[cleanBaseKey] ||
      { units: [], label: 'Estándar' };
    const rawProto =
      (protocols && (protocols[key] || protocols[cleanBaseKey])) || defaultProto;
    if (effComps.length === 0) {
      return {
        label: rawProto.label || defaultProto.label || 'Estándar',
        units: []
      };
    }
    const baseUnits =
      Array.isArray(rawProto.units) && rawProto.units.length > 0
        ? rawProto.units
        : Array.isArray(defaultProto.units)
          ? defaultProto.units
          : [];
    const basePrefixes = Array.from(
      new Set(
        baseUnits
          .map((u) => String(u || '').replace(/[-\d\s]+/g, '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const fleet = Array.isArray(vehiculosList) ? vehiculosList : [];
    const recommended = [];

    effComps.forEach((compId) => {
      let addedForComp = false;
      baseUnits.forEach((uId) => {
        const normU = String(uId).replace(/-/g, '').trim().toUpperCase();
        const matched = fleet.find(
          (v) => String(v.idCarro || v.id).replace(/-/g, '').trim().toUpperCase() === normU
        );
        const effectiveId = matched ? (matched.idCarro || matched.id) : uId;
        const uCompId = !hasMultipleCadCompanies
          ? String(institutionCompaniesList[0]?.id || '1')
          : String(resolveCompanyFromVehicleId(effectiveId, matched?.compania));
        if (matched && uCompId === String(compId)) {
          addedForComp = true;
          if (getCadVehicleAvailability(matched).isAvailable) {
            recommended.push(effectiveId);
          }
        }
      });
      if (!addedForComp && basePrefixes.length > 0) {
        basePrefixes.forEach((prefix) => {
          const candidate = fleet.find((v) => {
            const normV = String(v.idCarro || v.id).replace(/-/g, '').trim().toUpperCase();
            return normV === `${prefix}${compId}`;
          });
          if (candidate && getCadVehicleAvailability(candidate).isAvailable) {
            recommended.push(candidate.idCarro || candidate.id);
          }
        });
      }
    });

    return {
      label: rawProto.label || defaultProto.label || 'Estándar',
      units: Array.from(new Set(recommended))
    };
  };

  // Conmutar compañía individual o todas (idéntico a toggleCompany y toggleAllCompanies de SENTINEL CAD)
  const handleToggleCadCompany = (compId, isInModal = false) => {
    triggerHaptic('medium');
    const key = String(compId);
    const curr = (cadActiveCompanies || []).map(String);
    const activeKey = pendingCadKey?.key || cadSelectedKey || '10-0';
    let nextCompanies;

    if (curr.includes(key)) {
      nextCompanies = curr.filter((c) => c !== key);
      if (!isInModal) {
        const remainingUnits = (selectedUnits || []).filter((u) => {
          const normU = String(u || '').replace(/-/g, '').trim().toUpperCase();
          const v = (vehiculosList || []).find(
            (veh) => String(veh.idCarro || veh.id || '').replace(/-/g, '').trim().toUpperCase() === normU
          );
          const vComp = String(resolveCompanyFromVehicleId(v?.idCarro || v?.id || u, v?.compania));
          return vComp !== key;
        });
        setSelectedUnits(remainingUnits);
      }
    } else {
      nextCompanies = [...curr, key].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
      if (!isInModal) {
        const newRec = getRecommendedUnitsForKey(activeKey, [key]);
        setSelectedUnits((prev) => Array.from(new Set([...(prev || []), ...newRec.units])));
      }
    }
    setCadActiveCompanies(nextCompanies);
  };

  const handleToggleAllCadCompanies = (isInModal = false) => {
    triggerHaptic('medium');
    const allIds = institutionCompaniesList.map((c) => String(c.id));
    const curr = (cadActiveCompanies || []).map(String);
    const activeKey = pendingCadKey?.key || cadSelectedKey || '10-0';

    if (curr.length === allIds.length && allIds.length > 0) {
      setCadActiveCompanies([]);
      if (!isInModal) setSelectedUnits([]);
    } else {
      const sortedAll = [...allIds].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
      setCadActiveCompanies(sortedAll);
      if (!isInModal) {
        const allRec = getRecommendedUnitsForKey(activeKey, sortedAll);
        setSelectedUnits(allRec.units);
      }
    }
  };

  // Paso 1 CAD: Seleccionar Clave -> Abre Modal ¿DESPACHAR CLAVE? (idéntico a PreDispatchConfirmModal.jsx de SENTINEL CAD)
  const handleSelectCadKey = (key, desc) => {
    triggerHaptic('medium');
    const cleanKey = String(key || '').trim();
    const isBase1012 = cleanKey.toUpperCase() === '10-12' || /^10-12(?:\s|$)/i.test(cleanKey);
    const initialComps = !hasMultipleCadCompanies
      ? [institutionCompaniesList[0]?.id || '1']
      : [];
    setCadActiveCompanies(initialComps);
    setCadSirenEnabled(isSirenOut08 ? false : null);
    setPendingCadKey({
      key: cleanKey,
      baseKey: isBase1012 ? '10-12' : cleanKey,
      supportSubKey: '',
      desc
    });
  };

  const handleSelectPendingCadSupportSubKey = (subKey) => {
    triggerHaptic('light');
    const cleanSub = String(subKey || '').trim().toUpperCase();
    const subMeta = CHILEAN_SUPPORT_1012_SUBKEYS.find((s) => s.key === cleanSub);
    const formattedKey = formatSupport1012Key(cleanSub);
    const nextDesc = subMeta
      ? `Apoyo Otros Cuerpos • ${subMeta.desc}`
      : 'Apoyo Otros Cuerpos';
    setPendingCadKey((prev) =>
      prev
        ? {
            ...prev,
            baseKey: '10-12',
            supportSubKey: cleanSub,
            key: formattedKey,
            desc: nextDesc
          }
        : prev
    );
  };

  // Paso 2 CAD: Confirmar Clave Inicial (Con o Sin Sirena) -> Crea Pre-Despacho y abre Configuración
  const handleConfirmInitialCadKey = async () => {
    if (!pendingCadKey || confirmingInitialKey) return;
    const is1012Pending =
      pendingCadKey?.baseKey === '10-12' ||
      /^10-12(?:\s|$)/i.test(String(pendingCadKey?.key || '').trim());
    const supportSubKey = String(pendingCadKey?.supportSubKey || '').trim().toUpperCase();
    if (is1012Pending && !supportSubKey) {
      triggerHaptic('heavy');
      try {
        window.AndroidApp?.showToast?.('Seleccione por cuál clave se va a apoyo (10-12 x ...).');
      } catch (_) {}
      return;
    }
    const finalWithSiren = isSirenOut08 ? false : cadSirenEnabled;
    if (finalWithSiren !== true && finalWithSiren !== false) {
      triggerHaptic('heavy');
      try {
        window.AndroidApp?.showToast?.('Seleccione CON SIRENA o SIN SIRENA antes de confirmar.');
      } catch (_) {}
      return;
    }

    triggerHaptic('heavy');
    setConfirmingInitialKey(true);
    try {
      const { key, desc } = pendingCadKey;
      const effComps = !hasMultipleCadCompanies
        ? [institutionCompaniesList[0]?.id || '1']
        : cadActiveCompanies;
      const rec = getRecommendedUnitsForKey(key, effComps);
      const res = await confirmInitialKeyFromCentral({
        key,
        claveApoyo: supportSubKey,
        activeCompanies: effComps,
        sirenEnabled: Boolean(finalWithSiren)
      });
      setCadSirenEnabled(Boolean(finalWithSiren));
      setCadSelectedKey(key);
      setCadSelectedKeyDesc(desc);
      setFormClave(key);
      setCadDraftId(res?.draftId || null);
      setSelectedUnits(rec.units);
      setFormLugar('');
      setFormReferencia('');
      setFormCallerName('');
      setFormCallerPhone('');
      setFormCallerLoc('');
      setFormSupportKey(supportSubKey);
      setFormSupportCommune('');
      setFormAnswers({});
      setFormDetalle('');
      setCadCoords(null);
      setCadAlertanteGeo(null);
      setIsSentinelLinkModalOpen(false);
      setSentinelLinkPhoneDigits('');
      setWaitingSentinelLinkGeo(false);
      setPendingCadKey(null);
    } finally {
      setConfirmingInitialKey(false);
    }
  };

  // Cancelar configuración de despacho y anular Pre-Despacho en Firestore
  const handleCancelCadDraft = async () => {
    triggerHaptic('medium');
    if (addressDebounceRef.current) {
      clearTimeout(addressDebounceRef.current);
      addressDebounceRef.current = null;
    }
    const draftToCancel = cadDraftId;
    setCadSelectedKey(null);
    setCadSelectedKeyDesc('');
    setCadDraftId(null);
    setFormLugar('');
    setFormReferencia('');
    setFormCallerName('');
    setFormCallerPhone('');
    setFormCallerLoc('');
    setFormSupportKey('');
    setFormSupportCommune('');
    setFormAnswers({});
    setFormDetalle('');
    setCadCoords(null);
    setCadAlertanteGeo(null);
    setIsSentinelLinkModalOpen(false);
    setSentinelLinkPhoneDigits('');
    setWaitingSentinelLinkGeo(false);
    setSelectedUnits([]);
    if (draftToCancel) {
      await cancelDraftDispatchFromCentral(draftToCancel);
    }
  };

  // SENTINEL LINK: Copiar coordenadas GPS del alertante a la dirección del incidente (Idéntico a copyAlertanteToEmergencyLocation en DispatchDetails.jsx de SENTINEL CAD)
  const handleCopyAlertanteToEmergencyLocation = () => {
    if (!cadAlertanteGeo || isNaN(Number(cadAlertanteGeo.lat)) || isNaN(Number(cadAlertanteGeo.lng))) {
      return;
    }
    triggerHaptic('success');
    const addr = String(
      cadAlertanteGeo.address ||
        `COORD: ${Number(cadAlertanteGeo.lat).toFixed(5)}, ${Number(cadAlertanteGeo.lng).toFixed(5)}`
    ).toUpperCase();
    const coords = {
      lat: Number(cadAlertanteGeo.lat),
      lng: Number(cadAlertanteGeo.lng)
    };
    setFormLugar(addr);
    setCadCoords(coords);
    if (cadDraftIdRef.current) {
      updateDraftLocationFromCentral(cadDraftIdRef.current, addr, coords);
    }
    setIsSentinelLinkModalOpen(false);
    try {
      window.AndroidApp?.showToast?.(`📍 Dirección de la emergencia fijada en: ${addr}`);
    } catch (_) {}
  };

  // SENTINEL LINK: Copiar enlace web al portapapeles (Exige pre-despacho o despacho activo)
  const handleCopySentinelLinkUrl = () => {
    const currentId = String(cadDraftId || '').trim();
    if (!currentId || currentId === 'draft-session' || currentId.startsWith('draft-')) {
      try {
        window.AndroidApp?.showToast?.('Inicie primero un pre-despacho o despacho activo para generar enlace GPS.');
      } catch (_) {}
      return;
    }
    const cleanPhone = sentinelLinkPhoneDigits.replace(/[^0-9]/g, '').slice(0, 8);
    const generatedLink = buildCanonicalGeoPortalUrl({
      licenseKey,
      serviceId: currentId,
      phone: cleanPhone || 'alertante'
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(generatedLink);
      }
      setIsSentinelLinkCopied(true);
      window.AndroidApp?.showToast?.('Enlace copiado al portapapeles');
      setTimeout(() => setIsSentinelLinkCopied(false), 2000);
    } catch (_) {}
  };

  // SENTINEL LINK: Enviar por WhatsApp (Exige pre-despacho o despacho activo)
  const handleSendSentinelLinkWhatsApp = () => {
    const currentId = String(cadDraftId || '').trim();
    if (!currentId || currentId === 'draft-session' || currentId.startsWith('draft-')) {
      try {
        window.AndroidApp?.showToast?.('Inicie primero un pre-despacho o despacho activo para enviar enlace GPS.');
      } catch (_) {}
      return;
    }
    const cleanPhone = sentinelLinkPhoneDigits.replace(/[^0-9]/g, '').slice(0, 8);
    if (cleanPhone.length < 8) {
      try {
        window.AndroidApp?.showToast?.('Ingrese los 8 dígitos del celular (+56 9 XXXXXXXX)');
      } catch (_) {}
      return;
    }
    triggerHaptic('medium');
    setWaitingSentinelLinkGeo(true);
    const generatedLink = buildCanonicalGeoPortalUrl({
      licenseKey,
      serviceId: currentId,
      phone: cleanPhone
    });
    const msgText = `BOMBEROS: Presione el enlace para compartir su ubicacion con la Central: ${generatedLink}`;
    const waAppUrl = `whatsapp://send?phone=569${cleanPhone}&text=${encodeURIComponent(msgText)}`;
    const waWebUrl = `https://api.whatsapp.com/send?phone=569${cleanPhone}&text=${encodeURIComponent(msgText)}`;
    try {
      if (typeof window !== 'undefined' && window.AndroidApp?.openExternalUrl) {
        window.AndroidApp.openExternalUrl(waAppUrl);
        return;
      }
      if (typeof window !== 'undefined' && window.webkit?.messageHandlers?.iOSApp) {
        window.webkit.messageHandlers.iOSApp.postMessage({ action: 'openExternalUrl', url: waAppUrl });
        return;
      }
      if (typeof window !== 'undefined' && window.open) {
        window.open(waWebUrl, '_blank');
      }
    } catch (_) {}
  };

  // SENTINEL LINK: Encolar SMS en `sms_queue` (Exige pre-despacho o despacho activo)
  const handleSendSentinelLinkSms = async () => {
    const currentId = String(cadDraftId || '').trim();
    if (!currentId || currentId === 'draft-session' || currentId.startsWith('draft-')) {
      try {
        window.AndroidApp?.showToast?.('Inicie primero un pre-despacho o despacho activo para enviar enlace GPS.');
      } catch (_) {}
      return;
    }
    const cleanPhone = sentinelLinkPhoneDigits.replace(/[^0-9]/g, '').slice(0, 8);
    if (cleanPhone.length < 8) {
      try {
        window.AndroidApp?.showToast?.('Ingrese los 8 dígitos del celular (+56 9 XXXXXXXX)');
      } catch (_) {}
      return;
    }
    triggerHaptic('medium');
    setWaitingSentinelLinkGeo(true);
    const fullPhone = `+569${cleanPhone}`;
    const queueId = `${Date.now()}_${cleanPhone}`;
    const generatedLink = buildCanonicalGeoPortalUrl({
      licenseKey,
      serviceId: currentId,
      phone: cleanPhone
    });
    const msgText = `BOMBEROS: Presione el enlace para compartir su ubicacion con la Central: ${generatedLink}`;
    setFormCallerPhone(fullPhone);

    try {
      const db = getDb();
      if (db) {
        await ensureFirebaseAuth();
        await setDoc(doc(db, 'sms_queue', queueId), {
          idSms: queueId,
          idDespacho: String(currentId),
          telefono: fullPhone,
          mensaje: msgText,
          enlace: generatedLink,
          estado: 'PENDIENTE',
          timestamp: Date.now()
        });
        if (cadDraftId) {
          await setDoc(
            doc(db, 'despachos', String(cadDraftId)),
            {
              alertante: {
                telefono: fullPhone
              }
            },
            { merge: true }
          );
        }
      }
      try {
        window.AndroidApp?.showToast?.(`SMS encolado para despacho a ${fullPhone}`);
      } catch (_) {}
    } catch (_) {
      try {
        window.AndroidApp?.showToast?.('SMS registrado localmente.');
      } catch (_) {}
    }
  };

  // Reconstruir Pre-Informe Inicial igual que DispatchDetails.jsx en SENTINEL CAD
  const rebuildCadPreReport = (rRef, rName, rLoc, rAnswers) => {
    const lines = [];
    if (String(rRef || '').trim()) lines.push(`REF: ${String(rRef).trim().toUpperCase()}`);
    if (String(rName || '').trim()) lines.push(`ALERTANTE: ${String(rName).trim().toUpperCase()}`);
    if (String(rLoc || '').trim()) lines.push(`EN EL LUGAR: ${String(rLoc).trim().toUpperCase()}`);
    const qEntries = Object.entries(rAnswers || {}).filter(([_, v]) => String(v || '').trim());
    if (qEntries.length > 0) {
      lines.push('--- INFORME INICIAL ---');
      qEntries.forEach(([k, val]) => {
        lines.push(`${k}: ${String(val).trim().toUpperCase()}`);
      });
    }
    setFormDetalle(lines.join('\n'));
  };

  // Georreferenciación inteligente (Photon Komoot con sesgo comunal + Nominatim) idéntica a geoSearch.js de SENTINEL CAD
  const handleSearchCadAddress = async (overrideText = null) => {
    const rawText = typeof overrideText === 'string' ? overrideText : formLugar;
    const clean = String(rawText || '').trim();
    if (!clean || clean.length < 3 || clean.startsWith('COORD:') || clean === 'OBTENIENDO DIRECCIÓN...') return;
    setIsSearchingAddress(true);
    try {
      let foundCoords = null;
      // 1. Photon Geocoder con sesgo de coordenadas comunales (solo si existen coordenadas de cuartel configuradas)
      try {
        const pQuery = `${clean} ${comuna || ''} Chile`.replace(/\s+/g, ' ').trim();
        const biasComp = (institutionCompaniesList || []).find(
          (c) => c?.lat && c?.lng && !isNaN(Number(c.lat)) && !isNaN(Number(c.lng))
        );
        const biasLat = cuartelLat ?? biasComp?.lat ?? null;
        const biasLng = cuartelLng ?? biasComp?.lng ?? null;
        const biasParams =
          biasLat !== null && biasLng !== null && !isNaN(Number(biasLat)) && !isNaN(Number(biasLng))
            ? `&lat=${Number(biasLat)}&lon=${Number(biasLng)}`
            : '';
        const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(pQuery)}${biasParams}&limit=3`;
        const pRes = await fetch(photonUrl);
        if (pRes.ok) {
          const pData = await pRes.json();
          const coords = pData?.features?.[0]?.geometry?.coordinates;
          if (Array.isArray(coords) && coords.length >= 2) {
            foundCoords = { lat: parseFloat(coords[1]), lng: parseFloat(coords[0]) };
          }
        }
      } catch (_) {}

      // 2. Respaldo OpenStreetMap Nominatim
      if (!foundCoords) {
        const qParts = [clean];
        if (comuna) qParts.push(comuna);
        if (region) qParts.push(region);
        qParts.push('Chile');
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=cl&q=${encodeURIComponent(
          qParts.join(', ')
        )}`;
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        const data = await res.json();
        if (Array.isArray(data) && data[0]?.lat && data[0]?.lon) {
          foundCoords = {
            lat: parseFloat(data[0].lat),
            lng: parseFloat(data[0].lon)
          };
        }
      }

      if (foundCoords && !isNaN(foundCoords.lat) && !isNaN(foundCoords.lng)) {
        setCadCoords(foundCoords);
        if (cadDraftIdRef.current) {
          updateDraftLocationFromCentral(cadDraftIdRef.current, clean, foundCoords);
        }
      } else if (cadDraftIdRef.current) {
        updateDraftLocationFromCentral(cadDraftIdRef.current, clean, null);
      }
    } catch (_) {
    } finally {
      setIsSearchingAddress(false);
    }
  };

  // Handler con debounce automático de 750ms idéntico a handleLocationChange en DispatchDetails.jsx de SENTINEL CAD
  const handleCadLocationTextChange = (text) => {
    const newVal = String(text || '').toUpperCase();
    setFormLugar(newVal);
    if (addressDebounceRef.current) {
      clearTimeout(addressDebounceRef.current);
      addressDebounceRef.current = null;
    }
    if (!newVal.trim()) {
      setCadCoords(null);
      if (cadDraftIdRef.current) {
        updateDraftLocationFromCentral(cadDraftIdRef.current, '', null);
      }
      return;
    }
    if (cadDraftIdRef.current) {
      updateDraftLocationFromCentral(cadDraftIdRef.current, newVal, cadCoords);
    }
    if (newVal.trim().length >= 4) {
      addressDebounceRef.current = setTimeout(() => {
        handleSearchCadAddress(newVal);
      }, 750);
    }
  };

  // Paso 3 CAD: Confirmar Salida y Emitir Despacho Táctico Definitivo (idéntico a handleConfirmDispatch en DispatchDetails.jsx)
  const handleDispatchFromCentral = async () => {
    const activeKey = cadSelectedKey || formClave || '10-0';
    const isInternalCall = activeKey === '9-0' || activeKey === 'LLAMADO';
    const cleanLoc = String(formLugar || '').trim().toUpperCase();
    if (
      !isInternalCall &&
      (!cleanLoc ||
        cleanLoc === 'DIRECCIÓN PENDIENTE' ||
        cleanLoc === 'DIRECCION PENDIENTE' ||
        cleanLoc === 'OBTENIENDO DIRECCIÓN...')
    ) {
      try {
        window.AndroidApp?.showToast?.(
          'Debe ingresar la dirección o marcar la ubicación del incidente en el mapa antes de despachar.'
        );
      } catch (_) {}
      return;
    }
    if (!isInternalCall && selectedUnits.length === 0) {
      try {
        window.AndroidApp?.showToast?.(
          'Debe seleccionar al menos un carro / unidad para despachar.'
        );
      } catch (_) {}
      return;
    }
    if (dispatchingNow) return;
    triggerHaptic('heavy');
    setDispatchingNow(true);
    try {
      const effComps = !hasMultipleCadCompanies
        ? [institutionCompaniesList[0]?.id || '1']
        : cadActiveCompanies.length > 0
          ? cadActiveCompanies
          : institutionCompaniesList.map((c) => String(c.id));
      const effectiveDispatchClave =
        /^10-12(?:\s|$)/i.test(String(activeKey || '').trim()) && formSupportKey.trim()
          ? formatSupport1012Key(formSupportKey.trim())
          : activeKey;
      const res = await dispatchFromCentral({
        draftId: cadDraftId,
        clave: effectiveDispatchClave,
        lugar: cleanLoc || 'CUARTEL GENERAL',
        referencia: formReferencia.trim(),
        comuna: formSupportCommune.trim() || comuna || '',
        claveApoyo: formSupportKey.trim(),
        callerName: formCallerName.trim(),
        callerPhone: formCallerPhone.trim(),
        preinforme: formDetalle.trim(),
        sirenEnabled: isSirenOut08 ? false : Boolean(cadSirenEnabled),
        coords: cadCoords,
        alertanteGeo: cadAlertanteGeo,
        activeCompanies: effComps,
        vehiculosSeleccionados: selectedUnits
      });
      if (res?.success) {
        try {
          window.AndroidApp?.showToast?.(`🚨 Despacho ${activeKey} confirmado (${selectedUnits.join(', ')})`);
        } catch (_) {}
        setCadSelectedKey(null);
        setCadSelectedKeyDesc('');
        setCadDraftId(null);
        setFormLugar('');
        setFormReferencia('');
        setFormCallerName('');
        setFormCallerPhone('');
        setFormCallerLoc('');
        setFormSupportKey('');
        setFormSupportCommune('');
        setFormAnswers({});
        setFormDetalle('');
        setCadCoords(null);
        setCadAlertanteGeo(null);
        setSelectedUnits([]);
        setShowCentralConsole(false);
      }
    } finally {
      setDispatchingNow(false);
    }
  };

  const toggleVehicleUnit = (unitName) => {
    triggerHaptic('medium');
    setSelectedUnits((prev) =>
      prev.includes(unitName) ? prev.filter((u) => u !== unitName) : [...prev, unitName]
    );
  };

  // Filtrado de Bomberos en Recursos (Exclusión estricta de personal no activo, idéntico a PersonalView.jsx de SENTINEL CAD)
  const allFirefighters = Array.isArray(firefightersList) ? firefightersList : [];

  const displayedFirefighters = useMemo(() => {
    return allFirefighters
      .filter((f) => {
        if (!f) return false;
        const rawAct = f.activo ?? f.ACTIVO ?? f.Activo;
        if (rawAct !== undefined && rawAct !== null && String(rawAct).trim() !== '') {
          const actStr = String(rawAct).trim().toUpperCase();
          if (
            rawAct === false ||
            rawAct === 0 ||
            actStr === '0' ||
            actStr === 'NO' ||
            actStr === 'FALSE' ||
            actStr === 'FALSO' ||
            actStr === 'INACTIVO'
          ) {
            return false;
          }
        }
        if (isSingleCompanyInstitution) return true;
        if (!canViewAllCompanies && isCapitan) return Number(f.compania) === capitanCompany;
        if (!canViewAllCompanies && isDirector) return Number(f.compania) === directorCompany;

        if (selectedCompanyFilter && selectedCompanyFilter !== 'TODAS') {
          const selectedCompNum = parseInt(String(selectedCompanyFilter).replace(/\D/g, ''), 10);
          if (selectedCompNum > 0) {
            return Number(f.compania) === selectedCompNum;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const numA = parseInt(String(a.idRadial).replace(/\D/g, ''), 10) || 999;
        const numB = parseInt(String(b.idRadial).replace(/\D/g, ''), 10) || 999;
        return numA - numB;
      });
  }, [
    allFirefighters,
    isSingleCompanyInstitution,
    canViewAllCompanies,
    isCapitan,
    capitanCompany,
    isDirector,
    directorCompany,
    selectedCompanyFilter
  ]);

  // Título de sección inferior dentro de TopAppBarView (MainScreen.kt líneas 732-759)
  const renderTabHeaderTitle = (tab) => {
    let prefix = 'DESPACHOS ';
    let highlight = 'ACTIVOS';

    switch (tab) {
      case 'actividad':
        if (isMeCentralOperator || (isStrictCommander && showCentralConsole)) {
          prefix = 'CENTRAL DE ';
          highlight = 'DESPACHO CAD';
        } else {
          prefix = 'DESPACHOS ';
          highlight = 'ACTIVOS';
        }
        break;
      case 'ordenes':
        prefix = 'ORDENES ';
        highlight = 'DEL DIA';
        break;
      case 'alertas':
        prefix = 'MURO ';
        highlight = 'DE COMUNICACIONES';
        break;
      case 'sci':
        prefix = 'COMANDO DE ';
        highlight = 'INCIDENTES SCI';
        break;
      case 'asistencia':
        prefix = 'HISTORIAL ';
        highlight = 'DE ASISTENCIAS';
        break;
      case 'disponibles':
        prefix = 'UNIDADES Y ';
        highlight = 'PERSONAL';
        break;
      default:
        prefix = 'DESPACHOS ';
        highlight = 'ACTIVOS';
    }

    return (
      <Text style={styles.sectionFooterTitle} numberOfLines={1}>
        <Text
          style={[
            styles.titlePrefixGray,
            { color: isDarkMode ? 'rgba(255, 255, 255, 0.55)' : 'rgba(15, 23, 42, 0.55)' }
          ]}
        >
          {prefix}
        </Text>
        <ShinyText
          key={tab}
          text={highlight}
          isDarkMode={isDarkMode}
          isPinkMode={isPinkMode}
          speed={2.2}
          style={[
            styles.titleHighlightWhite,
            { color: isDarkMode ? '#FFFFFF' : '#0F172A' }
          ]}
        />
      </Text>
    );
  };

  // =========================================================================
  // PANEL DE ESTADO DE MATERIAL MAYOR Y GPS A PANTALLA COMPLETA PARA COMANDANTE (idRadial == "1")
  // =========================================================================
  const commanderFleetList = useMemo(
    () => (Array.isArray(vehiculosList) ? vehiculosList : []),
    [vehiculosList]
  );

  // Sincronizar acordeones de compañías cuando el panel de unidades se despliega en cuerpos multi-compañía
  useEffect(() => {
    if (!isCommanderFleetExpanded) return;
    if (!isSingleCompanyInstitution && institutionCompaniesList.length > 0) {
      setExpandedCommanderCompanyIds((prev) => {
        const hasAnyOpen = Object.values(prev || {}).some(Boolean);
        if (hasAnyOpen) return prev;
        const nextOpen = {};
        institutionCompaniesList.forEach((c) => {
          nextOpen[String(c.id)] = true;
        });
        return nextOpen;
      });
    }
  }, [isCommanderFleetExpanded, isSingleCompanyInstitution, institutionCompaniesList]);

  const commanderActiveDispatches = useMemo(
    () =>
      allActiveDispatches.filter(
        (d) => !cadDraftId || String(d.idServicio) !== String(cadDraftId)
      ),
    [allActiveDispatches, cadDraftId]
  );

  // Unidades actualmente con Salida Activa (incluye TANTO unidades en despachos de emergencia activos como salidas especiales 10-9 / 6-14 / 6-13 / 6-15 o bitácora abierta)
  const activeSalidaUnitsList = useMemo(() => {
    const fleet = Array.isArray(commanderFleetList) ? commanderFleetList : [];
    const openBits = Array.isArray(openBitacorasList) ? openBitacorasList : [];

    const openBitByNormUnit = new Map();
    const closedBitIdsSet = new Set();
    openBits.forEach((b) => {
      if (!b) return;
      const bId = String(b.idSalida || b.id || '').trim();
      if (
        isBitacoraSalidaReturnedOrClosed(b) ||
        isOpenBitacoraSupersededByVehicle(b, fleet, commanderActiveDispatches)
      ) {
        if (bId) closedBitIdsSet.add(bId);
        return;
      }
      const rawUnit = String(b.carro || b.idCarro || b.unidad || '')
        .trim()
        .toUpperCase();
      const normU = rawUnit.replace(/[-\s]/g, '');
      if (!normU) return;
      const prev = openBitByNormUnit.get(normU);
      if (
        !prev ||
        Number(b._metaTimestamp || b.timestamp || 0) >=
          Number(prev._metaTimestamp || prev.timestamp || 0)
      ) {
        openBitByNormUnit.set(normU, { ...b, _displayUnit: rawUnit });
      }
    });

    // Mapa de unidades activas en despachos vigentes (`commanderActiveDispatches`) que aún no han dado 6-8
    const activeDispatchUnitMap = new Map();
    commanderActiveDispatches.forEach((d) => {
      if (!d || d.finalizadoAt) return;
      const svcEst = String(d.estado || 'activa').trim().toLowerCase();
      const rawOpFin = String(d.operadorFinal || '').trim();
      const opFin = rawOpFin === 'null' || rawOpFin === '<null>' ? '' : rawOpFin;
      if (
        [
          'cancelada',
          'cancelado',
          'finalizada',
          'finalizado',
          'cerrada',
          'cerrado',
          'terminada',
          'terminado'
        ].includes(svcEst) ||
        Boolean(opFin)
      ) {
        return;
      }

      const rawClave = String(d.clave || '10-0').trim().toUpperCase();
      const claveDisplay =
        rawClave === '10-12' && d.claveApoyo
          ? `10-12 x ${String(d.claveApoyo).trim().toUpperCase()}`
          : rawClave;
      const dispDest = String(
        d.direccion || d.lugar || d.location || d.ubicacionTexto || ''
      ).trim();
      const isEmergencyDisp = !/^(10-9|6-14|6-13|6-15)\b/i.test(claveDisplay);

      const registerDispUnit = (rawUnitName, unitMeta = null) => {
        const displayU = String(rawUnitName || '').trim().toUpperCase();
        const normU = displayU.replace(/[-\s]/g, '');
        if (!normU) return;
        if (unitMeta && typeof unitMeta === 'object') {
          const uSt = String(
            unitMeta.status || unitMeta.estadoMovil || unitMeta.estado || ''
          )
            .trim()
            .toLowerCase();
          if (
            uSt === '6-8' ||
            uSt === 'disponible' ||
            uSt === 'finalizado' ||
            uSt === 'cancelado' ||
            Boolean(
              unitMeta.time68 ||
                unitMeta.h68 ||
                unitMeta.hora68 ||
                unitMeta.tiempos?.h68
            )
          ) {
            return;
          }
          const salId = String(unitMeta.idSalida || unitMeta.bitacoraId || '').trim();
          if (salId && closedBitIdsSet.has(salId)) return;
        }
        if (!activeDispatchUnitMap.has(normU)) {
          const unitCustomDest =
            unitMeta && typeof unitMeta === 'object'
              ? String(
                  unitMeta.dirigirse?.direccion ||
                    unitMeta.dirigirse?.lugar ||
                    ''
                ).trim()
              : '';
          activeDispatchUnitMap.set(normU, {
            displayUnit: displayU,
            claveLabel: claveDisplay,
            destinoText: unitCustomDest || dispDest,
            isEmergencyDispatch: isEmergencyDisp
          });
        }
      };

      if (Array.isArray(d.units) && d.units.length > 0) {
        d.units.forEach((u) => {
          const name =
            typeof u === 'string' ? u : u?.name || u?.carro || u?.idCarro || '';
          registerDispUnit(name, typeof u === 'object' ? u : null);
        });
      } else if (d.unidades && typeof d.unidades === 'object') {
        if (Array.isArray(d.unidades)) {
          d.unidades.forEach((u) => {
            const name =
              typeof u === 'string' ? u : u?.name || u?.carro || u?.idCarro || '';
            registerDispUnit(name, typeof u === 'object' ? u : null);
          });
        } else {
          Object.entries(d.unidades).forEach(([k, uVal]) => {
            if (
              uVal === null ||
              uVal === undefined ||
              uVal === '__DELETE_FIELD__' ||
              uVal === false
            ) {
              return;
            }
            registerDispUnit(k, typeof uVal === 'object' ? uVal : null);
          });
        }
      } else if (d.carros || d.vehiculo) {
        const legacyRaw = d.carros || d.vehiculo || '';
        const legacyArr = Array.isArray(legacyRaw)
          ? legacyRaw
          : String(legacyRaw)
              .split(/[,/]+/)
              .map((x) => x.trim())
              .filter(Boolean);
        legacyArr.forEach((c) => registerDispUnit(c, null));
      }
    });

    const candidateVehicles = [...fleet];
    const seenNorms = new Set(
      fleet
        .map((v) =>
          String(v?.idCarro || v?.nombre || v?.id || '')
            .replace(/[-\s]/g, '')
            .trim()
            .toUpperCase()
        )
        .filter(Boolean)
    );
    openBitByNormUnit.forEach((b, normU) => {
      if (!seenNorms.has(normU)) {
        seenNorms.add(normU);
        candidateVehicles.push({
          idCarro: b._displayUnit || normU,
          id: b._displayUnit || normU,
          estado: '0-9',
          enServicio: String(b.clave || '10-9')
        });
      }
    });
    activeDispatchUnitMap.forEach((dispInfo, normU) => {
      if (!seenNorms.has(normU)) {
        seenNorms.add(normU);
        candidateVehicles.push({
          idCarro: dispInfo.displayUnit || normU,
          id: dispInfo.displayUnit || normU,
          estado: '0-9',
          enServicio: String(dispInfo.claveLabel || '10-0')
        });
      }
    });

    const result = [];
    for (let i = 0; i < candidateVehicles.length; i++) {
      const v = candidateVehicles[i];
      const uKey = String(v?.idCarro || v?.nombre || v?.id || '')
        .trim()
        .toUpperCase();
      const normU = uKey.replace(/[-\s]/g, '');
      if (!uKey || !normU) continue;

      const statusInfo = resolveCoreUnitStatusInfo(
        v,
        commanderActiveDispatches,
        candidateVehicles,
        openBits
      );
      if (statusInfo.is08 || statusInfo.isOut08 || statusInfo.is08Unit) continue;

      const dispatchHit = activeDispatchUnitMap.get(normU) || null;
      const openBit = openBitByNormUnit.get(normU) || null;
      const rawServ = String(v?.enServicio ?? '0').trim();
      const isFreeRaw =
        rawServ === '' || rawServ === '0' || rawServ === '0-9' || rawServ === '0-8';

      const isActivelyOut = Boolean(
        dispatchHit || openBit || (!isFreeRaw && (statusInfo.isBusy || statusInfo.isInService))
      );
      if (!isActivelyOut) continue;

      const rawBitClave = String(openBit?.clave || '').trim().toUpperCase();
      const bClave =
        rawBitClave === '10-12' && openBit?.claveApoyo
          ? `10-12 x ${String(openBit.claveApoyo).trim().toUpperCase()}`
          : rawBitClave;

      const claveLabel = String(
        dispatchHit?.claveLabel ||
          bClave ||
          statusInfo.activeClave ||
          (!isFreeRaw && !/^\d{4}-\d+$/.test(rawServ) ? rawServ : '') ||
          '10-9'
      )
        .trim()
        .toUpperCase();

      const isEmergencyDispatch = Boolean(
        dispatchHit
          ? dispatchHit.isEmergencyDispatch
          : !/^(10-9|6-14|6-13|6-15)\b/i.test(claveLabel)
      );

      const rawDest = String(
        openBit?.dirigirse?.direccion ||
          openBit?.dirigirse?.lugar ||
          openBit?.destino ||
          openBit?.lugar ||
          dispatchHit?.destinoText ||
          openBit?.motivo ||
          v?.dirigirse?.direccion ||
          v?.destino ||
          ''
      ).trim();

      result.push({
        uKey,
        claveLabel,
        destinoText: rawDest,
        isEmergencyDispatch
      });
    }

    result.sort((a, b) => compareVehicleIdsCanonical(a.uKey, b.uKey));
    return result;
  }, [commanderFleetList, openBitacorasList, commanderActiveDispatches]);

  const renderActiveSalidaUnitsCard = () => {
    if (!showDisponiblesTab) return null;

    const hasActiveSalidas = Array.isArray(activeSalidaUnitsList) && activeSalidaUnitsList.length > 0;
    if (hasActiveSalidas) {
      lastActiveSalidaUnitsRef.current = activeSalidaUnitsList;
    }
    const displayUnits = hasActiveSalidas
      ? activeSalidaUnitsList
      : lastActiveSalidaUnitsRef.current;

    if (!Array.isArray(displayUnits) || displayUnits.length === 0) {
      return null;
    }

    const openUnitOnNormalMap = (unitId) => {
      if (!showDisponiblesTab) return;
      triggerHaptic('medium');
      if (typeof ensureFullPersonalDirectoryLoaded === 'function') {
        ensureFullPersonalDirectoryLoaded();
      }
      setFocusedCommanderUnitRequest({ unitId, ts: Date.now() });
      setIsCommanderGpsModalOpen(true);
    };

    const salRb = rbCardProps(1);
    const isSingleUnit = displayUnits.length === 1;
    const isTwoUnits = displayUnits.length === 2;

    return (
      <SmoothCollapse open={hasActiveSalidas} durationMs={300}>
        <View
          dataSet={{ ...salRb.dataSet, rbCascade: '1' }}
          style={[
            styles.glassCard,
            {
              backgroundColor: glassSurfaceBg,
              borderColor: glassSurfaceBorder,
              borderRadius: 20,
              padding: 14,
              marginBottom: 12
            },
            salRb.webStyle
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Truck size={15} color="#EF4444" />
              <Text
                style={{
                  color: isDarkMode ? '#FFFFFF' : '#0F172A',
                  fontSize: 11,
                  fontWeight: '900',
                  letterSpacing: 0.6,
                  flex: 1
                }}
                numberOfLines={1}
              >
                {isSingleUnit ? 'UNIDAD EN SALIDA ACTIVA' : 'UNIDADES EN SALIDA ACTIVA'}
              </Text>
            </View>

            <View
              style={{
                backgroundColor: isDarkMode ? 'rgba(37, 99, 235, 0.24)' : '#DBEAFE',
                borderColor: isDarkMode ? 'rgba(96, 165, 250, 0.45)' : 'rgba(37, 99, 235, 0.48)',
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 8,
                paddingVertical: 3,
                marginLeft: 8
              }}
            >
              <Text
                style={{
                  color: isDarkMode ? '#93C5FD' : '#1D4ED8',
                  fontSize: 9.5,
                  fontWeight: '900'
                }}
              >
                {displayUnits.length} EN SALIDA
              </Text>
            </View>
          </View>

          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: displayUnits.length <= 2 ? 'space-between' : 'flex-start',
              columnGap: displayUnits.length <= 2 ? 0 : '2.3%',
              rowGap: 8
            }}
          >
            {displayUnits.map((item, sIdx) => (
              <TouchableOpacity
                key={item.uKey}
                dataSet={{ rbCascade: '1', rbPress: '1' }}
                activeOpacity={0.82}
                onPress={() => openUnitOnNormalMap(item.uKey)}
                style={[
                  {
                    width: isSingleUnit ? '100%' : isTwoUnits ? '48.6%' : '31.8%',
                    minHeight: isSingleUnit && item.destinoText ? 62 : 54,
                    backgroundColor: item.isEmergencyDispatch
                      ? isDarkMode
                        ? 'rgba(185, 28, 28, 0.24)'
                        : '#FEE2E2'
                      : isDarkMode
                        ? 'rgba(37, 99, 235, 0.26)'
                        : '#DBEAFE',
                    borderColor: item.isEmergencyDispatch
                      ? isDarkMode
                        ? 'rgba(248, 113, 113, 0.55)'
                        : 'rgba(220, 38, 38, 0.48)'
                      : isDarkMode
                        ? 'rgba(59, 130, 246, 0.52)'
                        : 'rgba(37, 99, 235, 0.52)',
                    borderWidth: 1,
                    borderRadius: 14,
                    paddingHorizontal: isSingleUnit ? 12 : 6,
                    paddingVertical: 8,
                    flexDirection: isSingleUnit ? 'row' : 'column',
                    alignItems: 'center',
                    justifyContent: isSingleUnit ? 'space-between' : 'center'
                  },
                  Platform.OS === 'web'
                    ? { '--rb-cascade-delay': `${Math.min(sIdx, 8) * 28}ms` }
                    : null
                ]}
              >
                <View
                  style={{
                    alignItems: isSingleUnit ? 'flex-start' : 'center',
                    flex: isSingleUnit ? 1 : undefined,
                    paddingRight: isSingleUnit ? 8 : 0
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: isSingleUnit ? 'flex-start' : 'center',
                      gap: 5,
                      rowGap: 3
                    }}
                  >
                    <Text
                      style={{
                        color: item.isEmergencyDispatch
                          ? isDarkMode
                            ? '#FFFFFF'
                            : '#991B1B'
                          : isDarkMode
                            ? '#FFFFFF'
                            : '#1E3A8A',
                        fontSize: 14,
                        fontWeight: '900',
                        letterSpacing: 0.3
                      }}
                      numberOfLines={1}
                    >
                      {item.uKey}
                    </Text>
                    <View
                      style={{
                        backgroundColor: item.isEmergencyDispatch
                          ? isDarkMode
                            ? 'rgba(220, 38, 38, 0.38)'
                            : '#FECACA'
                          : isDarkMode
                            ? 'rgba(2, 132, 199, 0.34)'
                            : '#BFDBFE',
                        borderRadius: 6,
                        paddingHorizontal: 6,
                        paddingVertical: 1.5
                      }}
                    >
                      <Text
                        style={{
                          color: item.isEmergencyDispatch
                            ? isDarkMode
                              ? '#FECACA'
                              : '#991B1B'
                            : isDarkMode
                              ? '#7DD3FC'
                              : '#1D4ED8',
                          fontSize: 9,
                          fontWeight: '900'
                        }}
                        numberOfLines={1}
                      >
                        {item.claveLabel}
                      </Text>
                    </View>
                  </View>

                  {item.destinoText ? (
                    <Text
                      style={{
                        color: isDarkMode ? '#CBD5E1' : '#334155',
                        fontSize: 10,
                        fontWeight: '700',
                        marginTop: 3,
                        textAlign: isSingleUnit ? 'left' : 'center'
                      }}
                      numberOfLines={1}
                    >
                      {item.destinoText}
                    </Text>
                  ) : null}
                </View>

                {isSingleUnit ? (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      backgroundColor: '#0284C7',
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 10
                    }}
                  >
                    <Navigation size={13} color="#FFFFFF" />
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 9.5,
                        fontWeight: '900',
                        letterSpacing: 0.4
                      }}
                    >
                      MAPA
                    </Text>
                  </View>
                ) : null}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </SmoothCollapse>
    );
  };

  const activeSelectedBomberoModal = useMemo(() => {
    if (!selectedBomberoModal) return null;
    const selId = String(selectedBomberoModal.idRegistro || '').trim();
    if (!selId) return selectedBomberoModal;
    return (
      allFirefighters.find((f) => String(f?.idRegistro || '').trim() === selId) ||
      selectedBomberoModal
    );
  }, [selectedBomberoModal, allFirefighters]);

  const renderCommanderUnitsStatusPanel = () => {
    if (!showDisponiblesTab) return null;

    const fleetList = commanderFleetList;
    if (!isInitialBootDataReady && fleetList.length === 0) return null;
    const activeDispatchesExcludingDraft = commanderActiveDispatches;

    const resolveUnitStatus = (v) => {
      const statusInfo = resolveCoreUnitStatusInfo(
        v,
        activeDispatchesExcludingDraft,
        fleetList,
        openBitacorasList
      );
      const isOut08 = Boolean(statusInfo.is08 || statusInfo.isOut08 || statusInfo.is08Unit);
      const isBusy = Boolean(statusInfo.isInService || statusInfo.isBusy);
      const isAvailable = Boolean(statusInfo.isAvailable && !isBusy && !isOut08);
      const activeClaveClean = String(statusInfo.activeClave || '')
        .trim()
        .toUpperCase();
      const subLabel = isOut08
        ? '0-8 F/S'
        : isBusy
          ? activeClaveClean && activeClaveClean !== '0-8'
            ? activeClaveClean
            : String(statusInfo.badgeLabel || 'EN SERVICIO').replace(/^EN\s+/i, '').trim()
          : '0-9 DISP.';
      return {
        statusInfo,
        isOut08,
        isBusy,
        isAvailable,
        subLabel
      };
    };

    const availTotalCount = fleetList.filter((v) => resolveUnitStatus(v).isAvailable).length;

    const renderVehiclesThreeColGrid = (units) => {
      if (!Array.isArray(units) || units.length === 0) {
        return (
          <View style={{ paddingVertical: 10, alignItems: 'center' }}>
            <Text style={{ color: '#64748B', fontSize: 10.5, fontWeight: '700' }}>
              Sin unidades registradas en esta compañía.
            </Text>
          </View>
        );
      }

      return (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            rowGap: 8
          }}
        >
          {units.map((v, idx) => {
            const uKey = String(v.idCarro || v.nombre || v.id || `U-${idx}`)
              .trim()
              .toUpperCase();
            const { isOut08, isBusy, subLabel } = resolveUnitStatus(v);
            const isFocusedUnit = focusedCommanderUnitRequest?.unitId === uKey;

            const cardBg = isOut08
              ? isDarkMode
                ? 'rgba(127, 29, 29, 0.34)'
                : '#FEE2E2'
              : isBusy
                ? isDarkMode
                  ? 'rgba(37, 99, 235, 0.28)'
                  : '#DBEAFE'
                : isDarkMode
                  ? 'rgba(15, 23, 42, 0.56)'
                  : '#DCFCE7';

            const cardBorder = isFocusedUnit
              ? '#38BDF8'
              : isOut08
                ? isDarkMode
                  ? 'rgba(239, 68, 68, 0.42)'
                  : 'rgba(220, 38, 38, 0.52)'
                : isBusy
                  ? isDarkMode
                    ? 'rgba(59, 130, 246, 0.50)'
                    : 'rgba(37, 99, 235, 0.52)'
                  : isDarkMode
                    ? 'rgba(16, 185, 129, 0.42)'
                    : 'rgba(22, 163, 74, 0.55)';

            const titleColor = isOut08
              ? isDarkMode
                ? '#FCA5A5'
                : '#991B1B'
              : isBusy
                ? isDarkMode
                  ? '#93C5FD'
                  : '#1E3A8A'
                : isDarkMode
                  ? '#FFFFFF'
                  : '#0F172A';

            const badgeColor = isOut08
              ? isDarkMode
                ? '#F87171'
                : '#B91C1C'
              : isBusy
                ? isDarkMode
                  ? '#60A5FA'
                  : '#1D4ED8'
                : isDarkMode
                  ? '#34D399'
                  : '#14532D';

            return (
              <TouchableOpacity
                key={uKey}
                dataSet={{ rbCascade: '1', rbPress: '1' }}
                activeOpacity={0.82}
                onPress={() => {
                  triggerHaptic('medium');
                  if (typeof ensureFullPersonalDirectoryLoaded === 'function') {
                    ensureFullPersonalDirectoryLoaded();
                  }
                  setFocusedCommanderUnitRequest({ unitId: uKey, ts: Date.now() });
                  setIsCommanderGpsModalOpen(true);
                }}
                style={[
                  {
                    width: '31.8%',
                    height: 54,
                    backgroundColor: cardBg,
                    borderColor: cardBorder,
                    borderWidth: isFocusedUnit ? 1.6 : 1,
                    borderRadius: 14,
                    paddingHorizontal: 6,
                    alignItems: 'center',
                    justifyContent: 'center'
                  },
                  Platform.OS === 'web'
                    ? { '--rb-cascade-delay': `${Math.min(idx, 12) * 22}ms` }
                    : null
                ]}
              >
                <Text
                  style={{
                    color: titleColor,
                    fontSize: 13.5,
                    fontWeight: '900',
                    letterSpacing: 0.3
                  }}
                  numberOfLines={1}
                >
                  {uKey}
                </Text>
                <Text
                  style={{
                    color: badgeColor,
                    fontSize: 8.5,
                    fontWeight: '900',
                    marginTop: 2,
                    letterSpacing: 0.2
                  }}
                  numberOfLines={1}
                >
                  {subLabel}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      );
    };

    const handleToggleFleetExpand = () => {
      triggerHaptic('medium');
      setIsCommanderFleetExpanded((prev) => !prev);
    };

    const cmdRb = rbCardProps(1);
    return (
      <View
        dataSet={{ ...cmdRb.dataSet, rbCascade: '1' }}
        style={[
          styles.glassCard,
          {
            backgroundColor: glassSurfaceBg,
            borderColor: glassSurfaceBorder,
            borderRadius: 20,
            padding: 14,
            marginBottom: 12
          },
          Platform.OS === 'web' ? { '--rb-cascade-delay': '45ms' } : null,
          cmdRb.webStyle
        ]}
      >
        {/* Cabecera interactiva de la tarjeta UNIDADES */}
        <TouchableOpacity
          activeOpacity={0.84}
          onPress={handleToggleFleetExpand}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 10
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Truck size={16} color="#EF4444" />
            <Text
              style={{
                color: isDarkMode ? '#FFFFFF' : '#0F172A',
                fontSize: 13,
                fontWeight: '900',
                letterSpacing: 0.6,
                flex: 1
              }}
              numberOfLines={1}
            >
              UNIDADES
            </Text>
          </View>

          <View
            style={{
              backgroundColor: isDarkMode ? 'rgba(239, 68, 68, 0.20)' : '#FEE2E2',
              borderColor: isDarkMode ? 'rgba(239, 68, 68, 0.35)' : 'rgba(220, 38, 38, 0.45)',
              borderWidth: 1,
              borderRadius: 9,
              paddingHorizontal: 9,
              paddingVertical: 3.5,
              marginLeft: 8
            }}
          >
            <Text
              style={{
                color: isDarkMode ? '#F87171' : '#B91C1C',
                fontSize: 10.5,
                fontWeight: '900'
              }}
            >
              {availTotalCount}/{fleetList.length} DISP.
            </Text>
          </View>
        </TouchableOpacity>

        <ContextMeter
          items={fleetList.map((v, idx) => {
            const uKey = String(v.idCarro || v.nombre || v.id || `U-${idx}`)
              .trim()
              .toUpperCase();
            const st = resolveUnitStatus(v);
            return {
              id: uKey,
              label: uKey,
              status: st.isOut08 ? 'out08' : st.isBusy ? 'busy' : 'available'
            };
          })}
          showLabels
          isDarkMode={isDarkMode}
          isPinkMode={isPinkMode}
          style={{ marginBottom: 11 }}
        />

        {/* Botón único de expansión de Unidades (sin botón VER UBICACIONES) */}
        <TouchableOpacity
          dataSet={{ rbPress: '1' }}
          onPress={handleToggleFleetExpand}
          activeOpacity={0.85}
          style={{
            width: '100%',
            height: 42,
            borderRadius: 12,
            backgroundColor: isDarkMode ? 'rgba(30, 41, 59, 0.92)' : '#F1F5F9',
            borderWidth: 1,
            borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.35)' : '#CBD5E1',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7
          }}
        >
          <Truck size={15} color={isDarkMode ? '#F8FAFC' : '#0F172A'} />
          <Text
            style={{
              color: isDarkMode ? '#F8FAFC' : '#0F172A',
              fontSize: 11,
              fontWeight: '900',
              letterSpacing: 0.5
            }}
          >
            {isCommanderFleetExpanded ? 'MINIMIZAR UNIDADES' : 'VER UNIDADES'}
          </Text>
          {Platform.OS === 'web' ? (
            <span
              className="rb-chevron-rot"
              style={{ transform: isCommanderFleetExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
            >
              <ChevronDown size={15} color="#94A3B8" />
            </span>
          ) : isCommanderFleetExpanded ? (
            <ChevronUp size={15} color="#94A3B8" />
          ) : (
            <ChevronDown size={15} color="#94A3B8" />
          )}
        </TouchableOpacity>

        <SmoothCollapse open={isCommanderFleetExpanded} durationMs={310}>
          <View
            style={{
              marginTop: 12,
              paddingTop: 10,
              borderTopWidth: 1,
              borderTopColor: isDarkMode ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.10)'
            }}
          >
            {isSingleCompanyInstitution ? (
              renderVehiclesThreeColGrid(fleetList)
            ) : (
              <View style={{ gap: 8 }}>
                {institutionCompaniesList.map((comp) => {
                  const compIdStr = String(comp.id);
                  const isCompOpen = Boolean(expandedCommanderCompanyIds[compIdStr]);
                  const compUnits = fleetList.filter(
                    (v) =>
                      String(resolveCompanyFromVehicleId(v.idCarro || v.id, v.compania)) === compIdStr
                  );
                  const compAvailCount = compUnits.filter((v) => resolveUnitStatus(v).isAvailable).length;

                  return (
                    <View
                      key={compIdStr}
                      style={{
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: isCompOpen
                          ? 'rgba(239, 68, 68, 0.40)'
                          : isDarkMode
                            ? 'rgba(148, 163, 184, 0.18)'
                            : '#CBD5E1',
                        backgroundColor: isCompOpen
                          ? isDarkMode
                            ? 'rgba(15, 23, 42, 0.90)'
                            : '#F8FAFC'
                          : isDarkMode
                            ? 'rgba(15, 23, 42, 0.55)'
                            : '#FFFFFF',
                        overflow: 'hidden'
                      }}
                    >
                      <TouchableOpacity
                        onPress={() => {
                          triggerHaptic('medium');
                          setExpandedCommanderCompanyIds((prev) => ({
                            ...prev,
                            [compIdStr]: !prev[compIdStr]
                          }));
                        }}
                        activeOpacity={0.82}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingHorizontal: 12,
                          paddingVertical: 10
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <Truck size={13} color={isCompOpen ? '#EF4444' : '#94A3B8'} />
                          <View style={{ flex: 1 }}>
                            <Text
                              style={{
                                color: isDarkMode ? '#FFFFFF' : '#0F172A',
                                fontSize: 11,
                                fontWeight: '900',
                                letterSpacing: 0.5
                              }}
                              numberOfLines={1}
                            >
                              {comp.name || `${compIdStr}ª COMPAÑÍA`}
                            </Text>
                            {comp.cuartel || comp.alias ? (
                              <Text
                                style={{
                                  color: '#64748B',
                                  fontSize: 9,
                                  fontWeight: '700',
                                  marginTop: 1
                                }}
                                numberOfLines={1}
                              >
                                {comp.cuartel || comp.alias}
                              </Text>
                            ) : null}
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                          <View
                            style={{
                              backgroundColor:
                                compAvailCount > 0
                                  ? isDarkMode
                                    ? 'rgba(16, 185, 129, 0.16)'
                                    : '#DCFCE7'
                                  : isDarkMode
                                    ? 'rgba(239, 68, 68, 0.16)'
                                    : '#FEE2E2',
                              borderColor:
                                compAvailCount > 0
                                  ? isDarkMode
                                    ? 'rgba(16, 185, 129, 0.38)'
                                    : 'rgba(22, 163, 74, 0.52)'
                                  : isDarkMode
                                    ? 'rgba(239, 68, 68, 0.38)'
                                    : 'rgba(220, 38, 38, 0.50)',
                              borderWidth: 1,
                              borderRadius: 7,
                              paddingHorizontal: 7,
                              paddingVertical: 2
                            }}
                          >
                            <Text
                              style={{
                                color:
                                  compAvailCount > 0
                                    ? isDarkMode
                                      ? '#34D399'
                                      : '#14532D'
                                    : isDarkMode
                                      ? '#F87171'
                                      : '#B91C1C',
                                fontSize: 9.5,
                                fontWeight: '900'
                              }}
                            >
                              {compAvailCount}/{compUnits.length} DISP.
                            </Text>
                          </View>
                          {Platform.OS === 'web' ? (
                            <span
                              className="rb-chevron-rot"
                              style={{ transform: isCompOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                            >
                              <ChevronDown size={14} color={isCompOpen ? '#F87171' : '#94A3B8'} />
                            </span>
                          ) : isCompOpen ? (
                            <ChevronUp size={14} color="#F87171" />
                          ) : (
                            <ChevronDown size={14} color="#94A3B8" />
                          )}
                        </View>
                      </TouchableOpacity>

                      <SmoothCollapse open={isCompOpen} durationMs={265}>
                        <View
                          style={{
                            paddingHorizontal: 10,
                            paddingBottom: 10,
                            paddingTop: 6,
                            borderTopWidth: 1,
                            borderTopColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : '#E2E8F0'
                          }}
                        >
                          {renderVehiclesThreeColGrid(compUnits)}
                        </View>
                      </SmoothCollapse>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </SmoothCollapse>
      </View>
    );
  };

  // =========================================================================
  // 1. PESTAÑA ACTIVIDAD / DESPACHO (Con Flujo Oficial SENTINEL CAD + Múltiples Despachos)
  // =========================================================================
  const renderActividadTab = () => {
    const formattedOpName = formatOperatorCadName(centralOperatorName || 'SIN OPERADOR');
    const hasOperator = formattedOpName !== 'SIN OPERADOR';
    const showCadDispatchPanel = Boolean(
      isMeCentralOperator || (isStrictCommander && showCentralConsole)
    );
    const activeProtocolRec = cadSelectedKey
      ? getRecommendedUnitsForKey(cadSelectedKey, cadActiveCompanies)
      : { label: 'Estándar', units: [] };
    const baseGuideKey = /^10-12(?:\s|$)/i.test(String(cadSelectedKey || '').trim())
      ? '10-12'
      : cadSelectedKey;
    const activeGuideQuestions = baseGuideKey ? INTERROGATION_GUIDES[baseGuideKey] || [] : [];
    const effectiveActiveCompanies = !hasMultipleCadCompanies
      ? [institutionCompaniesList[0]?.id || '1']
      : cadActiveCompanies.length > 0
        ? cadActiveCompanies
        : [];
    const baseCadFleet = Array.isArray(vehiculosList) ? vehiculosList : [];

    const groupedUnitsByActiveCompany = institutionCompaniesList
      .filter((comp) => effectiveActiveCompanies.includes(String(comp.id)))
      .map((comp) => {
        const compUnits = baseCadFleet.filter((v) => {
          if (!hasMultipleCadCompanies) return true;
          const vComp = String(resolveCompanyFromVehicleId(v.idCarro || v.id, v.compania));
          return vComp === String(comp.id);
        });
        return { comp, units: compUnits };
      });

    // Mapa táctico interactivo pre-despacho (idéntico a TacticalMapPanoramico.jsx de SENTINEL CAD)
    const firstCompWithCoords = (institutionCompaniesList || []).find(
      (c) => c?.lat && c?.lng && !isNaN(Number(c.lat)) && !isNaN(Number(c.lng))
    );
    const resolvedHqLat = Number(cuartelLat ?? firstCompWithCoords?.lat ?? NaN);
    const resolvedHqLng = Number(cuartelLng ?? firstCompWithCoords?.lng ?? NaN);
    const hasHqCoords =
      Number.isFinite(resolvedHqLat) &&
      Number.isFinite(resolvedHqLng) &&
      Math.abs(resolvedHqLat) > 0.1 &&
      Math.abs(resolvedHqLng) > 0.1;

    const mapCenterLat = Number(cadCoords?.lat || (hasHqCoords ? resolvedHqLat : -33.4489));
    const mapCenterLng = Number(cadCoords?.lng || (hasHqCoords ? resolvedHqLng : -70.6693));
    const hasIncidentPin = Boolean(
      cadCoords && !isNaN(Number(cadCoords.lat)) && !isNaN(Number(cadCoords.lng))
    );
    const hasCallerPin = Boolean(
      cadAlertanteGeo && !isNaN(Number(cadAlertanteGeo.lat)) && !isNaN(Number(cadAlertanteGeo.lng))
    );
    const callerLat = Number(cadAlertanteGeo?.lat || 0);
    const callerLng = Number(cadAlertanteGeo?.lng || 0);
    const cLat = hasHqCoords ? resolvedHqLat : 0;
    const cLng = hasHqCoords ? resolvedHqLng : 0;

    const cadInteractiveMapHtml = `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #0B1120; overflow: hidden; user-select: none; -webkit-user-select: none; }
    .leaflet-control-attribution, .leaflet-control-zoom { display: none !important; }
    .hq-pin {
      width: 24px; height: 24px; border-radius: 50%;
      background: #2563EB; border: 2px solid #FFFFFF;
      box-shadow: 0 0 10px rgba(37,99,235,0.85);
      display: flex; align-items: center; justify-content: center;
      color: #FFFFFF; font-family: sans-serif; font-size: 11px; font-weight: 900;
    }
    .inc-pin {
      width: 28px; height: 28px; border-radius: 50%;
      background: #EF4444; border: 2.5px solid #FFFFFF;
      box-shadow: 0 0 14px rgba(239,68,68,0.95);
      display: flex; align-items: center; justify-content: center;
      color: #FFFFFF; font-size: 14px;
    }
    .caller-pin {
      width: 26px; height: 26px; border-radius: 50%;
      background: #0EA5E9; border: 2.5px solid #FFFFFF;
      box-shadow: 0 0 14px rgba(14,165,233,0.95);
      display: flex; align-items: center; justify-content: center;
      color: #FFFFFF; font-size: 12px; font-weight: 900;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var isSat = ${cadMapLayer === 'satellite' ? 'true' : 'false'};
    var centerLat = ${mapCenterLat};
    var centerLng = ${mapCenterLng};
    var hasPin = ${hasIncidentPin ? 'true' : 'false'};
    var hasCaller = ${hasCallerPin ? 'true' : 'false'};
    var callerLat = ${callerLat};
    var callerLng = ${callerLng};
    var hqLat = ${cLat};
    var hqLng = ${cLng};

    var map = L.map('map', {
      zoomControl: false,
      attributionControl: false
    }).setView([centerLat, centerLng], hasPin ? 16 : 14);

    if (isSat) {
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 }).addTo(map);
    } else {
      L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 19 }).addTo(map);
    }

    if (Math.abs(hqLat) > 0.1 && Math.abs(hqLng) > 0.1) {
      var hqIcon = L.divIcon({
        className: '',
        html: '<div class="hq-pin">C</div>',
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });
      L.marker([hqLat, hqLng], { icon: hqIcon, interactive: false }).addTo(map);
    }

    if (hasCaller) {
      var callerIcon = L.divIcon({
        className: '',
        html: '<div class="caller-pin">📱</div>',
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });
      L.marker([callerLat, callerLng], { icon: callerIcon, interactive: false }).addTo(map);
    }

    var incIcon = L.divIcon({
      className: '',
      html: '<div class="inc-pin">🔥</div>',
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });

    var incMarker = null;
    function notifyParent(lat, lng) {
      try {
        window.parent.postMessage({ type: 'SENTINEL_CAD_MAP_PICK', lat: lat, lng: lng }, '*');
      } catch (e) {}
    }

    function setOrMovePin(lat, lng, emit) {
      if (!incMarker) {
        incMarker = L.marker([lat, lng], { icon: incIcon, draggable: true }).addTo(map);
        incMarker.on('dragend', function(ev) {
          var pos = ev.target.getLatLng();
          notifyParent(pos.lat, pos.lng);
        });
      } else {
        incMarker.setLatLng([lat, lng]);
      }
      if (emit) notifyParent(lat, lng);
    }

    if (hasPin) {
      setOrMovePin(centerLat, centerLng, false);
    }

    map.on('click', function(e) {
      setOrMovePin(e.latlng.lat, e.latlng.lng, true);
    });

    window.addEventListener('message', function(ev) {
      try {
        var d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        if (!d || d.type !== 'SENTINEL_CAD_PREMAP_ACTION') return;
        map.invalidateSize();
        if (d.action === 'ZOOM_IN') map.zoomIn();
        else if (d.action === 'ZOOM_OUT') map.zoomOut();
      } catch (err) {}
    });
  </script>
</body>
</html>`;

    return (
      <View style={styles.tabScrollContainer}>
        {/* TARJETA TÁCTICA DE AVISO SCI PARA EL COMANDANTE (idRadial == 1) */}
        {showSciTab && interCorpsAlert && interCorpsAlert.estado ? (
          <TouchableOpacity
            dataSet={{ rbCard: 'overflow-visible' }}
            activeOpacity={0.9}
            onPress={(e) => {
              triggerClickSpark(e, '#38BDF8');
              switchTabAnimated('sci');
            }}
            style={[
              styles.glassCard,
              {
                position: 'relative',
                overflow: 'visible',
                backgroundColor: isDarkMode ? 'rgba(24, 12, 20, 0.58)' : 'rgba(255, 241, 242, 0.78)',
                borderColor:
                  interCorpsAlert.estado !== 'RECHAZADA'
                    ? 'transparent'
                    : '#EF4444',
                borderWidth: 1,
                padding: 14,
                minHeight: 108,
                justifyContent: 'space-between',
                marginBottom: 12
              }
            ]}
          >
            {interCorpsAlert.estado !== 'RECHAZADA' ? (
              <GeminiLiveRing
                variant={interCorpsAlert.estado === 'PENDIENTE' ? 'emergency' : 'telemetry'}
                borderRadius={20}
              />
            ) : null}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
                <View
                  style={{
                    backgroundColor: 'rgba(14, 165, 233, 0.22)',
                    borderColor: '#0EA5E9',
                    borderWidth: 1,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 6
                  }}
                >
                  <Text style={{ color: '#7DD3FC', fontSize: 9.5, fontWeight: '900' }}>
                    {interCorpsAlert.idSolicitud || interCorpsAlert.idAlerta || 'SCI-2026-0001'}
                  </Text>
                </View>
                <View
                  style={{
                    backgroundColor:
                      interCorpsAlert.estado === 'CONFIRMADA' || interCorpsAlert.estado === 'APOYO_OFRECIDO'
                        ? 'rgba(16, 185, 129, 0.22)'
                        : interCorpsAlert.estado === 'EN_ESPERA'
                          ? 'rgba(245, 158, 11, 0.22)'
                          : interCorpsAlert.estado === 'RECHAZADA'
                            ? 'rgba(239, 68, 68, 0.22)'
                            : 'rgba(245, 158, 11, 0.20)',
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 6
                  }}
                >
                  <Text
                    style={{
                      color:
                        interCorpsAlert.estado === 'CONFIRMADA' || interCorpsAlert.estado === 'APOYO_OFRECIDO'
                          ? isDarkMode
                            ? '#34D399'
                            : '#14532D'
                          : interCorpsAlert.estado === 'EN_ESPERA'
                            ? isDarkMode
                              ? '#FBBF24'
                              : '#92400E'
                            : interCorpsAlert.estado === 'RECHAZADA'
                              ? isDarkMode
                                ? '#F87171'
                                : '#991B1B'
                              : isDarkMode
                                ? '#FDE68A'
                                : '#92400E',
                      fontSize: 9,
                      fontWeight: '900'
                    }}
                  >
                    {interCorpsAlert.estado === 'CONFIRMADA'
                      ? '✓ APOYO CONFIRMADO'
                      : interCorpsAlert.estado === 'APOYO_OFRECIDO'
                        ? '🚒 APOYO OFRECIDO'
                        : interCorpsAlert.estado === 'EN_ESPERA'
                          ? '⏳ EN ESPERA'
                          : interCorpsAlert.estado === 'RECHAZADA'
                            ? '✕ RECHAZADO'
                            : '🚨 SOLICITUD SCI PENDIENTE'}
                  </Text>
                </View>
              </View>

              <View
                style={{
                  backgroundColor: '#0284C7',
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 8
                }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 9.5, fontWeight: '900' }}>
                  ABRIR SCI →
                </Text>
              </View>
            </View>

            <Text
              style={{
                color: isDarkMode ? '#FFFFFF' : '#0F172A',
                fontSize: 13,
                fontWeight: '900',
                marginBottom: 2
              }}
            >
              {interCorpsAlert.cuerpoSolicitante || 'RED INTER-CUERPOS SCI'} • CLAVE {interCorpsAlert.claveEmergencia || '10-12'}
            </Text>
            {interCorpsAlert.direccionEmergencia ? (
              <Text
                style={{
                  color: isDarkMode ? '#CBD5E1' : '#334155',
                  fontSize: 11.5,
                  fontWeight: '600'
                }}
              >
                📍 {interCorpsAlert.direccionEmergencia}
              </Text>
            ) : null}
          </TouchableOpacity>
        ) : null}

        {/* Operador CAD Info Card (Solo visible si el usuario NO es el propio Operador CAD) */}
        {!isMeCentralOperator ? (
          <View
            dataSet={{ rbCard: '1' }}
            style={[
              styles.glassCard,
              {
                backgroundColor: glassSurfaceBg,
                borderColor: glassSurfaceBorder,
                padding: 14,
                minHeight: Array.isArray(telefonosContacto) && telefonosContacto.length > 0 ? 108 : 68,
                justifyContent: 'center',
                marginBottom: 12
              }
            ]}
          >
            <View style={styles.cadOperatorRow}>
              <View style={[styles.cadOperatorLeft, { paddingRight: 0 }]}>
                <View
                  style={[
                    styles.liveStatusDot,
                    { backgroundColor: hasOperator ? (isDarkMode ? '#4ADE80' : '#15803D') : '#94A3B8' }
                  ]}
                />
                <View style={{ flex: 1 }}>
                  <DecryptedText
                    text={`OPERADOR CAD: ${hasOperator && centralOperatorRadial ? `[${centralOperatorRadial}] ${formattedOpName}` : formattedOpName}`}
                    duration={360}
                    style={[
                      styles.cadOperatorText,
                      { color: isDarkMode ? '#FFFFFF' : '#0F172A' }
                    ]}
                    numberOfLines={1}
                  />
                </View>
              </View>
            </View>

            <View style={{ marginTop: 10 }}>
              <SentinelSlideButton
                label="DESLIZAR PARA TOCAR TIMBRE"
                activeLabel="TIMBRE TOCADO — OPERADOR NOTIFICADO"
                variant="red"
                height={46}
                active={gateState === 'TOCADO'}
                isDarkMode={isDarkMode}
                isPinkMode={isPinkMode}
                icon={<Bell size={17} color="#FFFFFF" />}
                onSlideComplete={handleTimbrePress}
              />
            </View>

            {/* Botones directos para Llamar o Hablar por WhatsApp con Central (mismo tamaño exacto) */}
            {Array.isArray(telefonosContacto) && telefonosContacto.length > 0 ? (
              <View
                style={{
                  gap: 8,
                  marginTop: 12,
                  paddingTop: 10,
                  borderTopWidth: 1,
                  borderTopColor: isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'
                }}
              >
                {telefonosContacto.map((telItem, tIdx) => {
                  const rawNum = String(telItem?.numero || '').trim();
                  const cleanDigits = rawNum.replace(/\D/g, '');
                  if (!cleanDigits) return null;
                  const telHref =
                    telItem.telHref ||
                    (telItem.tipo === 'EMERGENCIA_132'
                      ? `tel:${cleanDigits}`
                      : `tel:+${cleanDigits.startsWith('56') ? cleanDigits : `56${cleanDigits}`}`);
                  const waDigits =
                    telItem.whatsappDigits ||
                    (telItem.whatsapp
                      ? cleanDigits.startsWith('56')
                        ? cleanDigits
                        : `56${cleanDigits}`
                      : '');

                  const openExternal = (targetUrl) => {
                    triggerHaptic('medium');
                    try {
                      if (typeof window !== 'undefined' && window.AndroidApp?.openExternalUrl) {
                        window.AndroidApp.openExternalUrl(targetUrl);
                        return;
                      }
                      if (typeof window !== 'undefined' && window.webkit?.messageHandlers?.iOSApp?.postMessage) {
                        window.webkit.messageHandlers.iOSApp.postMessage({
                          action: 'openExternalUrl',
                          url: targetUrl
                        });
                        return;
                      }
                    } catch (_) {}
                    Linking.openURL(targetUrl).catch(() => {});
                  };

                  return (
                    <View
                      key={telItem.id || `tel-central-${tIdx}`}
                      style={{ flexDirection: 'row', gap: 8, width: '100%' }}
                    >
                      <TouchableOpacity
                        onPress={() => openExternal(telHref)}
                        activeOpacity={0.82}
                        style={{
                          flex: 1,
                          height: 44,
                          paddingHorizontal: 10,
                          borderRadius: 12,
                          backgroundColor:
                            telItem.tipo === 'EMERGENCIA_132' ? '#DC2626' : '#0369A1',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 6
                        }}
                      >
                        <Phone size={14} color="#FFFFFF" />
                        <Text
                          numberOfLines={1}
                          style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}
                        >
                          {`LLAMAR ${rawNum}`}
                        </Text>
                      </TouchableOpacity>

                      {telItem.whatsapp && waDigits ? (
                        <TouchableOpacity
                          onPress={() => openExternal(`https://wa.me/${waDigits}`)}
                          activeOpacity={0.82}
                          style={{
                            flex: 1,
                            height: 44,
                            paddingHorizontal: 10,
                            borderRadius: 12,
                            backgroundColor: '#059669',
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6
                          }}
                        >
                          <MessageSquare size={14} color="#FFFFFF" />
                          <Text
                            numberOfLines={1}
                            style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}
                          >
                            WHATSAPP
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Botón dinámico SENTINEL SCI exclusivo para bomberos a quienes se les otorgó privilegio como CI o Staff en un despacho activo (debajo de los teléfonos de la Central) */}
        {hasActiveEmergencyForSci &&
        !mySciAccessInfo.hasPermanentAccess &&
        mySciAccessInfo.hasTemporaryRoleAccess ? (
          <TouchableOpacity
            dataSet={{ rbCard: '1' }}
            activeOpacity={0.84}
            onPress={(e) => {
              triggerHaptic('medium');
              triggerClickSpark(e, '#10B981');
              const authList = Array.isArray(mySciAccessInfo.authorizedDispatches)
                ? mySciAccessInfo.authorizedDispatches
                : [];
              const targetSvcId =
                authList.length === 1
                  ? authList[0].serviceId
                  : authList.length > 1
                    ? ''
                    : mySciAccessInfo.activeServiceId || '';
              setSentinelSciServiceId(targetSvcId);
              setSentinelSciModalVisible(true);
            }}
            style={[
              styles.glassCard,
              {
                backgroundColor: isPinkMode
                  ? 'rgba(88, 18, 62, 0.64)'
                  : isDarkMode
                    ? 'rgba(6, 78, 59, 0.44)'
                    : 'rgba(236, 253, 245, 0.94)',
                borderColor: isDarkMode
                  ? 'rgba(52, 211, 153, 0.72)'
                  : 'rgba(16, 185, 129, 0.68)',
                borderWidth: 1.5,
                paddingVertical: 11,
                paddingHorizontal: 14,
                marginBottom: 12,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10
              }
            ]}
          >
            <Image
              source={
                isDarkMode
                  ? require('../../assets/SENTINEL_SCI.png')
                  : require('../../assets/SENTINEL_SCI_LIGHT.png')
              }
              style={{ width: 148, height: 28 }}
              resizeMode="contain"
            />

            <View
              style={{
                backgroundColor: '#10B981',
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 11,
                maxWidth: '52%'
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: '#FFFFFF',
                  fontSize: 10,
                  fontWeight: '900',
                  letterSpacing: 0.5
                }}
              >
                {(() => {
                  const rawRole = String(mySciAccessInfo.activeRoleLabel || '').toUpperCase();
                  const shortRole = mySciAccessInfo.isActiveCi
                    ? 'CI'
                    : rawRole.includes('SEGURIDAD')
                      ? 'SEGURIDAD'
                      : rawRole.includes('OPERACIONES')
                        ? 'OPERACIONES'
                        : rawRole.includes('ENLACE')
                          ? 'ENLACE'
                          : rawRole.includes('PLANIFICAC')
                            ? 'PLANIFICACIÓN'
                            : rawRole.includes('LOGÍSTICA') || rawRole.includes('LOGISTICA')
                              ? 'LOGÍSTICA'
                              : 'STAFF SCI';
                  const authCount = Array.isArray(mySciAccessInfo.authorizedDispatches)
                    ? mySciAccessInfo.authorizedDispatches.length
                    : 0;
                  if (authCount > 1) return `${shortRole} (${authCount})`;
                  return mySciAccessInfo.activeDispatchClave
                    ? `${shortRole} • ${mySciAccessInfo.activeDispatchClave}`
                    : shortRole;
                })()}
              </Text>
            </View>
          </TouchableOpacity>
        ) : null}

        {/* Tarjeta de Unidades en Salida Activa (solo aparece si hay carros en salida y al presionar abre el mapa normal) */}
        {renderActiveSalidaUnitsCard()}

        {/* =================================================================== */}
        {/* FLUJO OFICIAL DE DESPACHO SENTINEL CAD (CUANDO ES OPERADOR ACTIVO)  */}
        {/* =================================================================== */}
        {showCadDispatchPanel ? (
          <View
            dataSet={{ rbCard: '1' }}
            style={[
              styles.glassCard,
              {
                backgroundColor: glassSurfaceBg,
                borderColor: isPinkMode
                  ? 'rgba(244, 114, 182, 0.42)'
                  : isDarkMode
                    ? 'rgba(239, 68, 68, 0.28)'
                    : 'rgba(15, 23, 42, 0.14)',
                padding: 14,
                marginBottom: 12
              }
            ]}
          >
            {/* Cabecera del Módulo CAD */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
                paddingBottom: 10,
                borderBottomWidth: 1,
                borderBottomColor: isDarkMode ? 'rgba(255,255,255,0.08)' : '#E2E8F0'
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    backgroundColor: 'rgba(239, 68, 68, 0.16)',
                    borderWidth: 1,
                    borderColor: 'rgba(239, 68, 68, 0.4)',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <Flame size={16} color="#EF4444" />
                </View>
                <View>
                  <Text
                    style={{
                      color: isDarkMode ? '#FFFFFF' : '#0F172A',
                      fontSize: 13,
                      fontWeight: '900',
                      letterSpacing: 0.5
                    }}
                  >
                    {!cadSelectedKey ? '1. SELECCIONAR CLAVE' : 'DETALLES DE EMERGENCIA'}
                  </Text>
                  <Text style={{ color: '#94A3B8', fontSize: 10, fontWeight: '700' }}>
                    CENTRAL DE ALARMAS Y DESPACHO SENTINEL CAD
                  </Text>
                </View>
              </View>

              {showCentralConsole && !isMeCentralOperator ? (
                <TouchableOpacity
                  onPress={() => setShowCentralConsole(false)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 8,
                    backgroundColor: 'rgba(239, 68, 68, 0.15)'
                  }}
                >
                  <Text style={{ color: '#F87171', fontSize: 10, fontWeight: '900' }}>CERRAR</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {!cadSelectedKey ? (
              /* =============================================================== */
              /* PASO 1 CAD: GRILLA 3x5 DE CLAVES + 2 BOTONES ESPECIALES         */
              /* =============================================================== */
              <View>
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  {CHILEAN_DISPATCH_KEYS.map((item) => (
                    <TouchableOpacity
                      key={item.key}
                      style={{
                        width: '31.3%',
                        backgroundColor: isDarkMode ? 'rgba(30, 41, 59, 0.65)' : '#F8FAFC',
                        borderWidth: 1,
                        borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.20)' : '#CBD5E1',
                        borderRadius: 12,
                        paddingVertical: 11,
                        paddingHorizontal: 6,
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      onPress={() => handleSelectCadKey(item.key, item.desc)}
                      activeOpacity={0.78}
                    >
                      <Text
                        style={{
                          color: isDarkMode ? '#FFFFFF' : '#0F172A',
                          fontSize: item.key === 'LLAMADO' ? 11.5 : 15,
                          fontWeight: '900',
                          letterSpacing: 0.3
                        }}
                        numberOfLines={1}
                      >
                        {item.key}
                      </Text>
                      <Text
                        style={{
                          color: '#94A3B8',
                          fontSize: 9.5,
                          fontWeight: '700',
                          marginTop: 2,
                          textAlign: 'center'
                        }}
                        numberOfLines={1}
                      >
                        {item.desc}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Botones Especiales CAD: 10-30 Incendio Declarado y Alarma Forestal */}
                <View
                  style={{
                    flexDirection: 'row',
                    gap: 8,
                    marginTop: 10,
                    paddingTop: 10,
                    borderTopWidth: 1,
                    borderTopColor: isDarkMode ? 'rgba(255,255,255,0.08)' : '#E2E8F0'
                  }}
                >
                  {SPECIAL_DISPATCH_KEYS.map((sp) => {
                    const isForestal = sp.key === 'ALARMA FORESTAL';
                    return (
                      <TouchableOpacity
                        key={sp.key}
                        style={{
                          flex: 1,
                          backgroundColor: isForestal
                            ? 'rgba(217, 119, 6, 0.22)'
                            : 'rgba(220, 38, 38, 0.24)',
                          borderWidth: 1.5,
                          borderColor: isForestal ? '#F59E0B' : '#EF4444',
                          borderRadius: 12,
                          paddingVertical: 11,
                          paddingHorizontal: 8,
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                        onPress={() => handleSelectCadKey(sp.key, sp.desc)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={{
                            color: isForestal ? '#FDE68A' : '#FECACA',
                            fontSize: 11,
                            fontWeight: '900',
                            textAlign: 'center',
                            letterSpacing: 0.3
                          }}
                          numberOfLines={1}
                        >
                          {isForestal ? '🌲 10-2 ALARMA FORESTAL' : '🔥 10-30 INCENDIO DECLARADO'}
                        </Text>
                        <Text
                          style={{
                            color: isForestal ? '#FBBF24' : '#F87171',
                            fontSize: 8.5,
                            fontWeight: '800',
                            marginTop: 2
                          }}
                          numberOfLines={1}
                        >
                          {isForestal ? 'EMERGENCIA FORESTAL MAYOR' : 'EMERGENCIA ESTRUCTURAL MAYOR'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ) : (
              /* =============================================================== */
              /* PASO 3 CAD: FORMULARIO TÁCTICO COMPLETO (DispatchDetails.jsx)   */
              /* =============================================================== */
              <View>
                {/* Banner de Clave Seleccionada + Botón Cancelar Pre-Despacho */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: 'rgba(220, 38, 38, 0.14)',
                    borderWidth: 1,
                    borderColor: 'rgba(239, 68, 68, 0.35)',
                    borderRadius: 12,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    marginBottom: 12
                  }}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text
                        style={{
                          color: '#F87171',
                          fontSize: 9,
                          fontWeight: '900',
                          letterSpacing: 0.8
                        }}
                      >
                        CLAVE EN PRE-DESPACHO
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 6,
                          backgroundColor: (!isSirenOut08 && Boolean(cadSirenEnabled))
                            ? 'rgba(239, 68, 68, 0.25)'
                            : 'rgba(100, 116, 139, 0.25)'
                        }}
                      >
                        <Text
                          style={{
                            color: (!isSirenOut08 && Boolean(cadSirenEnabled)) ? '#FCA5A5' : '#CBD5E1',
                            fontSize: 8.5,
                            fontWeight: '900'
                          }}
                        >
                          {isSirenOut08
                            ? '🔕 SIRENA 0-8 (SIN SIRENA)'
                            : cadSirenEnabled
                              ? '🚨 CON SIRENA'
                              : '🔕 SIN SIRENA'}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 18,
                        fontWeight: '900',
                        marginTop: 2
                      }}
                    >
                      {cadSelectedKey}{' '}
                      <Text style={{ color: '#CBD5E1', fontSize: 12, fontWeight: '700' }}>
                        — {cadSelectedKeyDesc}
                      </Text>
                    </Text>
                  </View>

                  <HoldButton
                    label="MANTENER: CANCELAR"
                    holdingLabel="SOLTAR..."
                    durationMs={650}
                    onComplete={handleCancelCadDraft}
                    height={33}
                    fontSize={9.5}
                    color="#DC2626"
                    textColor="#FECACA"
                    bgColor="rgba(239, 68, 68, 0.22)"
                    borderColor="rgba(239, 68, 68, 0.5)"
                  />
                </View>

                {/* Campos especiales para 10-12 (Apoyo a otros Cuerpos: ej. 10-12 x 10-0) */}
                {/^10-12(?:\s|$)/i.test(String(cadSelectedKey || '').trim()) ? (
                  <View style={{ marginBottom: 10 }}>
                    <Text style={styles.consoleLabel}>
                      ¿POR CUÁL CLAVE SE VA A APOYO? {formSupportKey ? `(10-12 x ${formSupportKey})` : '(10-12 x ...)'}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 6, marginBottom: 8 }}>
                      {CHILEAN_SUPPORT_1012_SUBKEYS.map((sub) => {
                        const isPicked = formSupportKey === sub.key;
                        return (
                          <TouchableOpacity
                            key={sub.key}
                            onPress={() => {
                              triggerHaptic('light');
                              setFormSupportKey(sub.key);
                              const nextFmtKey = formatSupport1012Key(sub.key);
                              setCadSelectedKey(nextFmtKey);
                              setCadSelectedKeyDesc(`Apoyo Otros Cuerpos • ${sub.desc}`);
                              setFormClave(nextFmtKey);
                            }}
                            style={{
                              width: '23.5%',
                              height: 36,
                              borderRadius: 9,
                              borderWidth: 1,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: isPicked ? '#DC2626' : 'rgba(15,23,42,0.85)',
                              borderColor: isPicked ? '#F87171' : 'rgba(255,255,255,0.14)'
                            }}
                            activeOpacity={0.8}
                          >
                            <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }} numberOfLines={1}>
                              {sub.short}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.consoleLabel}>COMUNA DE DESTINO</Text>
                        <TextInput
                          style={[
                            styles.consoleInput,
                            {
                              color: isDarkMode ? '#FFFFFF' : '#0F172A',
                              backgroundColor: isDarkMode ? 'rgba(0,0,0,0.35)' : '#F8FAFC',
                              marginBottom: 0
                            }
                          ]}
                          value={formSupportCommune}
                          onChangeText={(t) => setFormSupportCommune(t.toUpperCase())}
                          placeholder="Ej: NANCAGUA"
                          placeholderTextColor="#64748B"
                        />
                      </View>
                    </View>
                  </View>
                ) : null}

                {/* 1. Ubicación del Incidente + Solicitar Ubicación (SENTINEL LINK) + Georreferenciación + Mapa Táctico */}
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6
                  }}
                >
                  <Text style={[styles.consoleLabel, { marginBottom: 0 }]}>
                    1. UBICACIÓN DEL INCIDENTE
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      const activeDraft = String(cadDraftId || '').trim();
                      if (!activeDraft || activeDraft === 'draft-session' || activeDraft.startsWith('draft-')) {
                        try {
                          window.AndroidApp?.showToast?.(
                            'Debe existir un pre-despacho activo para solicitar ubicación GPS al alertante.'
                          );
                        } catch (_) {}
                        return;
                      }
                      triggerHaptic('medium');
                      if (formCallerPhone && !sentinelLinkPhoneDigits) {
                        const digits = formCallerPhone.replace(/[^0-9]/g, '').slice(-8);
                        if (digits) setSentinelLinkPhoneDigits(digits);
                      }
                      setIsSentinelLinkModalOpen(true);
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      backgroundColor: 'rgba(30, 41, 59, 0.90)',
                      borderWidth: 1,
                      borderColor: 'rgba(56, 189, 248, 0.40)',
                      borderRadius: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 4
                    }}
                    activeOpacity={0.8}
                  >
                    <Send size={11} color="#38BDF8" />
                    <Text style={{ color: '#E2E8F0', fontSize: 9.5, fontWeight: '800' }}>
                      SOLICITAR UBICACIÓN
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <TextInput
                    style={[
                      styles.consoleInput,
                      {
                        flex: 1,
                        marginBottom: 0,
                        color: isDarkMode ? '#FFFFFF' : '#0F172A',
                        backgroundColor: isDarkMode ? 'rgba(0,0,0,0.35)' : '#F8FAFC'
                      }
                    ]}
                    value={formLugar}
                    onChangeText={handleCadLocationTextChange}
                    onBlur={() => handleSearchCadAddress()}
                    placeholder={
                      comuna
                        ? `CALLE, PASAJE O SECTOR EN ${comuna.toUpperCase()}...`
                        : 'CALLE, PASAJE O SECTOR...'
                    }
                    placeholderTextColor="#64748B"
                  />
                  <TouchableOpacity
                    onPress={() => handleSearchCadAddress()}
                    disabled={isSearchingAddress}
                    style={{
                      backgroundColor: cadCoords
                        ? 'rgba(16, 185, 129, 0.22)'
                        : 'rgba(59, 130, 246, 0.22)',
                      borderWidth: 1,
                      borderColor: cadCoords ? '#10B981' : '#3B82F6',
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={{
                        color: cadCoords ? '#34D399' : '#93C5FD',
                        fontSize: 10.5,
                        fontWeight: '900'
                      }}
                    >
                      {isSearchingAddress ? '...' : cadCoords ? '✓ GEO' : '📍 BUSCAR'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Tarjeta de Ubicación GPS del Alertante (Idéntica a DispatchDetails.jsx de SENTINEL CAD) */}
                {cadAlertanteGeo ? (
                  <View
                    style={{
                      marginBottom: 10,
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: 'rgba(15, 23, 42, 0.92)',
                      borderWidth: 1,
                      borderColor: 'rgba(56, 189, 248, 0.45)',
                      gap: 6
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        <Satellite size={12} color="#38BDF8" />
                        <Text style={{ color: '#CBD5E1', fontSize: 9.5, fontWeight: '900' }}>
                          UBICACIÓN GPS DEL ALERTANTE
                        </Text>
                      </View>
                      <Text style={{ color: '#38BDF8', fontSize: 9.5, fontWeight: '800' }}>
                        ±{Math.round(cadAlertanteGeo.accuracy || 10)}m
                      </Text>
                    </View>
                    <Text
                      style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}
                      numberOfLines={1}
                    >
                      {cadAlertanteGeo.address ||
                        `COORD: ${Number(cadAlertanteGeo.lat).toFixed(5)}, ${Number(
                          cadAlertanteGeo.lng
                        ).toFixed(5)}`}
                    </Text>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        paddingTop: 6,
                        borderTopWidth: 1,
                        borderTopColor: 'rgba(255,255,255,0.08)'
                      }}
                    >
                      <Text style={{ color: '#94A3B8', fontSize: 9, fontWeight: '700' }}>
                        Posición del llamante (Marcador Azul)
                      </Text>
                      <TouchableOpacity
                        onPress={handleCopyAlertanteToEmergencyLocation}
                        style={{
                          backgroundColor: '#1E293B',
                          borderWidth: 1,
                          borderColor: '#475569',
                          borderRadius: 6,
                          paddingHorizontal: 8,
                          paddingVertical: 4
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={{ color: '#FFFFFF', fontSize: 9, fontWeight: '900' }}>
                          COPIAR A EMERGENCIA
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : null}

                {/* Mapa Táctico Interactivo (Permite tocar o arrastrar el pin igual que TacticalMapPanoramico en SENTINEL CAD) */}
                {cadSelectedKey !== '9-0' && cadSelectedKey !== 'LLAMADO' ? (
                  <View
                    style={{
                      height: 195,
                      borderRadius: 12,
                      overflow: 'hidden',
                      borderWidth: 1,
                      borderColor: hasIncidentPin
                        ? 'rgba(16, 185, 129, 0.45)'
                        : 'rgba(148, 163, 184, 0.22)',
                      marginBottom: 10,
                      position: 'relative',
                      backgroundColor: '#0B1120'
                    }}
                    onTouchStart={(e) => e.stopPropagation?.()}
                    onTouchMove={(e) => e.stopPropagation?.()}
                    onTouchEnd={(e) => e.stopPropagation?.()}
                  >
                    {Platform.OS === 'web' ? (
                      <iframe
                        ref={cadMapIframeRef}
                        key={`cad-map-${cadMapLayer}-${hasIncidentPin ? `${mapCenterLat.toFixed(5)}-${mapCenterLng.toFixed(5)}` : 'init'}`}
                        title="CAD Pre-Dispatch Tactical Map"
                        srcDoc={cadInteractiveMapHtml}
                        style={{ width: '100%', height: '100%', border: 'none' }}
                      />
                    ) : null}

                    {/* Controles de Zoom (+) y (-) abajo a la derecha — Reutilizando 1:1 el diseño oficial de SENTINEL NAV */}
                    <SentinelNavZoomControls
                      compact
                      isDarkMode={isDarkMode}
                      isPinkMode={isPinkMode}
                      onZoomIn={() => {
                        triggerHaptic('light');
                        try {
                          cadMapIframeRef.current?.contentWindow?.postMessage(
                            { type: 'SENTINEL_CAD_PREMAP_ACTION', action: 'ZOOM_IN' },
                            '*'
                          );
                        } catch (_) {}
                      }}
                      onZoomOut={() => {
                        triggerHaptic('light');
                        try {
                          cadMapIframeRef.current?.contentWindow?.postMessage(
                            { type: 'SENTINEL_CAD_PREMAP_ACTION', action: 'ZOOM_OUT' },
                            '*'
                          );
                        } catch (_) {}
                      }}
                      style={{
                        position: 'absolute',
                        right: 8,
                        bottom: 34,
                        zIndex: 20
                      }}
                    />

                    {/* Selector de Capas: Calles / Satelital */}
                    <View
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        flexDirection: 'row',
                        backgroundColor: 'rgba(15, 23, 42, 0.90)',
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: 'rgba(148, 163, 184, 0.25)',
                        padding: 2,
                        gap: 2
                      }}
                    >
                      <TouchableOpacity
                        onPress={() => setCadMapLayer('streets')}
                        style={{
                          minWidth: 68,
                          height: 28,
                          paddingHorizontal: 8,
                          borderRadius: 6,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor:
                            cadMapLayer === 'streets' ? '#2563EB' : 'transparent'
                        }}
                      >
                        <Text
                          style={{
                            color: cadMapLayer === 'streets' ? '#FFFFFF' : '#94A3B8',
                            fontSize: 9,
                            fontWeight: '900'
                          }}
                        >
                          CALLES
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setCadMapLayer('satellite')}
                        style={{
                          minWidth: 68,
                          height: 28,
                          paddingHorizontal: 8,
                          borderRadius: 6,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor:
                            cadMapLayer === 'satellite' ? '#2563EB' : 'transparent'
                        }}
                      >
                        <Text
                          style={{
                            color: cadMapLayer === 'satellite' ? '#FFFFFF' : '#94A3B8',
                            fontSize: 9,
                            fontWeight: '900'
                          }}
                        >
                          SATELITAL
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* Pie informativo de interacción en mapa */}
                    <View
                      style={{
                        position: 'absolute',
                        bottom: 6,
                        left: 8,
                        right: 8,
                        backgroundColor: 'rgba(15, 23, 42, 0.86)',
                        borderRadius: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <Text style={{ color: '#CBD5E1', fontSize: 9, fontWeight: '700' }}>
                        {hasIncidentPin
                          ? `📍 PIN FIJADO (${mapCenterLat.toFixed(4)}, ${mapCenterLng.toFixed(4)})`
                          : '👆 Toque el mapa para fijar el punto exacto de la emergencia'}
                      </Text>
                    </View>
                  </View>
                ) : null}

                {/* Referencia y Datos del Alertante (Idéntico a DispatchDetails.jsx de SENTINEL CAD) */}
                <Text style={styles.consoleLabel}>¿ALGUNA REFERENCIA?</Text>
                <TextInput
                  style={[
                    styles.consoleInput,
                    {
                      color: isDarkMode ? '#FFFFFF' : '#0F172A',
                      backgroundColor: isDarkMode ? 'rgba(0,0,0,0.35)' : '#F8FAFC',
                      marginBottom: 10
                    }
                  ]}
                  value={formReferencia}
                  onChangeText={(t) => {
                    const up = t.toUpperCase();
                    setFormReferencia(up);
                    rebuildCadPreReport(up, formCallerName, formCallerLoc, formAnswers);
                  }}
                  placeholder="FRENTE A... / ESQUINA..."
                  placeholderTextColor="#64748B"
                />

                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.consoleLabel}>NOMBRE ALERTANTE</Text>
                    <TextInput
                      style={[
                        styles.consoleInput,
                        {
                          marginBottom: 0,
                          color: isDarkMode ? '#FFFFFF' : '#0F172A',
                          backgroundColor: isDarkMode ? 'rgba(0,0,0,0.35)' : '#F8FAFC'
                        }
                      ]}
                      value={formCallerName}
                      onChangeText={(t) => {
                        const up = t.toUpperCase();
                        setFormCallerName(up);
                        rebuildCadPreReport(formReferencia, up, formCallerLoc, formAnswers);
                      }}
                      placeholder="QUIÉN LLAMA"
                      placeholderTextColor="#64748B"
                    />
                  </View>

                  <View style={{ width: 112 }}>
                    <Text style={styles.consoleLabel}>¿EN EL LUGAR?</Text>
                    <View
                      style={{
                        flexDirection: 'row',
                        height: 38,
                        borderRadius: 10,
                        overflow: 'hidden',
                        borderWidth: 1,
                        borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.25)' : '#CBD5E1'
                      }}
                    >
                      {['SÍ', 'NO'].map((opt) => {
                        const activeOpt = formCallerLoc === opt;
                        return (
                          <TouchableOpacity
                            key={opt}
                            onPress={() => {
                              const nextVal = activeOpt ? '' : opt;
                              setFormCallerLoc(nextVal);
                              rebuildCadPreReport(formReferencia, formCallerName, nextVal, formAnswers);
                            }}
                            style={{
                              flex: 1,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: activeOpt
                                ? opt === 'SÍ'
                                  ? '#16A34A'
                                  : '#DC2626'
                                : isDarkMode
                                  ? 'rgba(15, 23, 42, 0.7)'
                                  : '#F8FAFC'
                            }}
                          >
                            <Text
                              style={{
                                color: activeOpt ? '#FFFFFF' : '#94A3B8',
                                fontSize: 10.5,
                                fontWeight: '900'
                              }}
                            >
                              {opt}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </View>

                <Text style={styles.consoleLabel}>TELÉFONO ALERTANTE</Text>
                <TextInput
                  style={[
                    styles.consoleInput,
                    {
                      marginBottom: 10,
                      color: isDarkMode ? '#FFFFFF' : '#0F172A',
                      backgroundColor: isDarkMode ? 'rgba(0,0,0,0.35)' : '#F8FAFC'
                    }
                  ]}
                  value={formCallerPhone}
                  onChangeText={setFormCallerPhone}
                  keyboardType="phone-pad"
                  placeholder="+56 9..."
                  placeholderTextColor="#64748B"
                />

                {/* Guía Operador por Clave (Idéntica a DispatchDetails.jsx de SENTINEL CAD) */}
                {activeGuideQuestions.length > 0 ? (
                  <View style={{ marginBottom: 12 }}>
                    <TouchableOpacity
                      onPress={() => setShowInterrogationGuide((v) => !v)}
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        backgroundColor: 'rgba(59, 130, 246, 0.14)',
                        borderWidth: 1,
                        borderColor: 'rgba(59, 130, 246, 0.35)',
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 8
                      }}
                      activeOpacity={0.8}
                    >
                      <View>
                        <Text style={{ color: '#93C5FD', fontSize: 10.5, fontWeight: '900' }}>
                          💬 GUÍA OPERADOR ({cadSelectedKey})
                        </Text>
                        <Text style={{ color: '#64748B', fontSize: 9, fontWeight: '700' }}>
                          "Bomberos va al lugar, por favor responda:"
                        </Text>
                      </View>
                      <Text style={{ color: '#60A5FA', fontSize: 10, fontWeight: '900' }}>
                        {showInterrogationGuide ? 'OCULTAR ▲' : 'MOSTRAR ▼'}
                      </Text>
                    </TouchableOpacity>

                    <SmoothCollapse open={Boolean(showInterrogationGuide)} durationMs={260}>
                      <View
                        style={{
                          marginTop: 8,
                          padding: 10,
                          borderRadius: 10,
                          backgroundColor: isDarkMode ? 'rgba(15, 23, 42, 0.7)' : '#F1F5F9',
                          borderWidth: 1,
                          borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.15)' : '#CBD5E1',
                          gap: 8
                        }}
                      >
                        {activeGuideQuestions.map((item, qIdx) => (
                          <View key={item.k}>
                            <Text
                              style={{
                                color: '#93C5FD',
                                fontSize: 10,
                                fontWeight: '800',
                                marginBottom: 4
                              }}
                            >
                              {qIdx + 1}. {item.q}
                            </Text>
                            <TextInput
                              style={[
                                styles.consoleInput,
                                {
                                  marginBottom: 0,
                                  paddingVertical: 7,
                                  color: isDarkMode ? '#FFFFFF' : '#0F172A',
                                  backgroundColor: isDarkMode ? 'rgba(0,0,0,0.4)' : '#FFFFFF'
                                }
                              ]}
                              value={formAnswers[item.k] || ''}
                              onChangeText={(t) => {
                                const nextAns = { ...formAnswers, [item.k]: t.toUpperCase() };
                                setFormAnswers(nextAns);
                                rebuildCadPreReport(
                                  formReferencia,
                                  formCallerName,
                                  formCallerLoc,
                                  nextAns
                                );
                              }}
                              placeholder="RESPUESTA..."
                              placeholderTextColor="#64748B"
                            />
                          </View>
                        ))}
                      </View>
                    </SmoothCollapse>
                  </View>
                ) : null}

                {/* Pre-Informe (Automático) */}
                <Text style={styles.consoleLabel}>PRE-INFORME (AUTOMÁTICO)</Text>
                <TextInput
                  style={[
                    styles.consoleInput,
                    {
                      minHeight: 58,
                      textAlignVertical: 'top',
                      color: isDarkMode ? '#FFFFFF' : '#0F172A',
                      backgroundColor: isDarkMode ? 'rgba(0,0,0,0.35)' : '#F8FAFC',
                      marginBottom: 12
                    }
                  ]}
                  multiline
                  value={formDetalle}
                  onChangeText={setFormDetalle}
                  placeholder="SE GENERA AUTOMÁTICAMENTE AL RESPONDER LA GUÍA..."
                  placeholderTextColor="#64748B"
                />

                {/* Panel de Activación de Compañías (CompanyActivationPanel.jsx de SENTINEL CAD, SOLO si > 1 compañía) */}
                {hasMultipleCadCompanies ? (
                  <View
                    style={{
                      marginBottom: 12,
                      padding: 10,
                      borderRadius: 12,
                      backgroundColor: isDarkMode ? 'rgba(15, 23, 42, 0.75)' : '#F8FAFC',
                      borderWidth: 1,
                      borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.18)' : '#CBD5E1'
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 8
                      }}
                    >
                      <Text style={[styles.consoleLabel, { marginBottom: 0 }]}>
                        ACTIVACIÓN DE COMPAÑÍAS
                      </Text>
                      <TouchableOpacity
                        onPress={() => handleToggleAllCadCompanies(false)}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                          backgroundColor: 'rgba(239, 68, 68, 0.15)',
                          borderWidth: 1,
                          borderColor: 'rgba(239, 68, 68, 0.35)'
                        }}
                      >
                        <Text style={{ color: '#FCA5A5', fontSize: 9, fontWeight: '900' }}>
                          {effectiveActiveCompanies.length === institutionCompaniesList.length
                            ? 'DESMARCAR TODAS'
                            : 'ACTIVAR TODAS'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {institutionCompaniesList.map((comp) => {
                        const isCompActive = effectiveActiveCompanies.includes(String(comp.id));
                        const compUnits = baseCadFleet.filter(
                          (v) =>
                            String(resolveCompanyFromVehicleId(v.idCarro || v.id, v.compania)) ===
                            String(comp.id)
                        );
                        const availCount = compUnits.filter(
                          (v) => getCadVehicleAvailability(v).isAvailable
                        ).length;
                        const selCount = compUnits.filter((v) =>
                          selectedUnits.includes(
                            String(v.idCarro || v.nombre || v.id).trim().toUpperCase()
                          )
                        ).length;

                        return (
                          <TouchableOpacity
                            key={comp.id}
                            onPress={() => handleToggleCadCompany(comp.id, false)}
                            style={{
                              flex: 1,
                              minWidth: '46%',
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              borderRadius: 10,
                              borderWidth: 1.5,
                              backgroundColor: isCompActive
                                ? 'rgba(220, 38, 38, 0.18)'
                                : isDarkMode
                                  ? 'rgba(30, 41, 59, 0.6)'
                                  : '#FFFFFF',
                              borderColor: isCompActive ? '#EF4444' : '#334155'
                            }}
                            activeOpacity={0.8}
                          >
                            <View
                              style={{
                                flexDirection: 'row',
                                justifyContent: 'space-between',
                                alignItems: 'center'
                              }}
                            >
                              <Text
                                style={{
                                  color: isCompActive ? '#FFFFFF' : '#94A3B8',
                                  fontSize: 11,
                                  fontWeight: '900'
                                }}
                              >
                                {comp.ordinal || comp.name}
                              </Text>
                              <View
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: 4,
                                  backgroundColor: isCompActive ? '#EF4444' : '#475569'
                                }}
                              />
                            </View>
                            <Text
                              style={{
                                color: isCompActive ? '#FCA5A5' : '#64748B',
                                fontSize: 9,
                                fontWeight: '700',
                                marginTop: 2
                              }}
                              numberOfLines={1}
                            >
                              {comp.alias} • {comp.cuartel || 'CUARTEL'}
                            </Text>
                            <Text
                              style={{
                                color: isCompActive ? '#E2E8F0' : '#64748B',
                                fontSize: 8.5,
                                fontWeight: '900',
                                marginTop: 4
                              }}
                            >
                              {selCount} SEL • {availCount}/{compUnits.length} DISP
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {/* Protocolo Sugerido + Grilla de Material Mayor por Compañía (CompanyUnitsSelector.jsx de SENTINEL CAD) */}
                {cadSelectedKey !== '9-0' && cadSelectedKey !== 'LLAMADO' ? (
                  <View style={{ marginBottom: 12 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        backgroundColor: 'rgba(30, 41, 59, 0.7)',
                        borderWidth: 1,
                        borderColor: 'rgba(59, 130, 246, 0.30)',
                        borderRadius: 10,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        marginBottom: 10
                      }}
                    >
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text
                          style={{
                            color: '#93C5FD',
                            fontSize: 9.5,
                            fontWeight: '900',
                            letterSpacing: 0.4
                          }}
                        >
                          PROTOCOLO SUGERIDO PARA {cadSelectedKey} ({activeProtocolRec.label})
                        </Text>
                        <Text
                          style={{
                            color: '#FFFFFF',
                            fontSize: 11,
                            fontWeight: '900',
                            marginTop: 2
                          }}
                        >
                          {activeProtocolRec.units.length > 0
                            ? activeProtocolRec.units.join(' • ')
                            : 'Selección manual de carros'}
                        </Text>
                      </View>
                      {activeProtocolRec.units.length > 0 ? (
                        <TouchableOpacity
                          onPress={() => {
                            triggerHaptic('medium');
                            setSelectedUnits(activeProtocolRec.units);
                          }}
                          style={{
                            backgroundColor: '#2563EB',
                            borderRadius: 8,
                            paddingHorizontal: 10,
                            paddingVertical: 6
                          }}
                        >
                          <Text style={{ color: '#FFFFFF', fontSize: 9.5, fontWeight: '900' }}>
                            ⚡ CARGAR TREN
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>

                    {groupedUnitsByActiveCompany.length === 0 ? (
                      <View
                        style={{
                          padding: 14,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: 'rgba(239, 68, 68, 0.3)',
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                          alignItems: 'center'
                        }}
                      >
                        <Text style={{ color: '#FCA5A5', fontSize: 11, fontWeight: '800' }}>
                          Active al menos una compañía para seleccionar carros.
                        </Text>
                      </View>
                    ) : (
                      groupedUnitsByActiveCompany.map(({ comp, units }) => (
                        <View key={comp.id} style={{ marginBottom: 10 }}>
                          {hasMultipleCadCompanies ? (
                            <View
                              style={{
                                flexDirection: 'row',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                marginBottom: 6
                              }}
                            >
                              <Text
                                style={{
                                  color: '#CBD5E1',
                                  fontSize: 10,
                                  fontWeight: '900',
                                  letterSpacing: 0.6
                                }}
                              >
                                🚒 UNIDADES {comp.name} ({comp.cuartel || 'CUARTEL'})
                              </Text>
                            </View>
                          ) : (
                            <Text style={[styles.consoleLabel, { marginBottom: 6 }]}>
                              2. SELECCIONAR CARROS A DESPACHAR
                            </Text>
                          )}

                          <View style={styles.unitsGrid}>
                            {units.map((v) => {
                              const unitName = String(v.idCarro || v.nombre || v.id)
                                .trim()
                                .toUpperCase();
                              const avail = getCadVehicleAvailability(v);
                              const isSelected = selectedUnits.includes(unitName);
                              const unitDriver = String(
                                v.conductor || v.maquinista || ''
                              ).trim();
                              return (
                                  <TouchableOpacity
                                    key={unitName}
                                    style={[
                                      styles.unitSelectChip,
                                      {
                                        position: 'relative',
                                        height: 74,
                                        paddingHorizontal: 6,
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                      },
                                      isSelected && styles.unitSelectChipActive,
                                      !avail.isAvailable && styles.unitSelectChipDisabled
                                    ]}
                                    disabled={!avail.isAvailable}
                                    onPress={(e) => {
                                      triggerClickSpark(e, '#34D399');
                                      toggleVehicleUnit(unitName);
                                    }}
                                    activeOpacity={0.8}
                                  >
                                    {avail.isAvailable ? (
                                      <View style={{ position: 'absolute', top: 5, right: 5 }}>
                                        <SpringCheck checked={isSelected} size={15} />
                                      </View>
                                    ) : null}
                                    <Text
                                    style={[
                                      styles.unitSelectText,
                                      { fontSize: 15, fontWeight: '900' },
                                      isSelected && { color: '#FFFFFF' },
                                      !avail.isAvailable && { color: '#64748B' }
                                    ]}
                                  >
                                    {unitName}
                                  </Text>
                                  {v.tipo ? (
                                    <Text
                                      style={{
                                        fontSize: 8,
                                        fontWeight: '800',
                                        color: isSelected ? '#E2E8F0' : '#94A3B8',
                                        marginTop: 1
                                      }}
                                      numberOfLines={1}
                                    >
                                      {String(v.tipo).toUpperCase()}
                                    </Text>
                                  ) : null}
                                  <Text
                                    style={{
                                      fontSize: 8.5,
                                      fontWeight: '900',
                                      marginTop: 3,
                                      color: isSelected
                                        ? '#FECACA'
                                        : avail.is08Unit
                                          ? isDarkMode
                                            ? '#F87171'
                                            : '#B91C1C'
                                          : avail.isBusy
                                            ? isDarkMode
                                              ? '#FBBF24'
                                              : '#92400E'
                                            : isDarkMode
                                              ? '#4ADE80'
                                              : '#14532D'
                                    }}
                                  >
                                    {avail.badgeLabel}
                                  </Text>
                                  {unitDriver ? (
                                    <Text
                                      style={{
                                        fontSize: 7.5,
                                        fontWeight: '700',
                                        color: isSelected ? '#FDE68A' : '#64748B',
                                        marginTop: 2
                                      }}
                                      numberOfLines={1}
                                    >
                                      🛞 {unitDriver}
                                    </Text>
                                  ) : null}
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      ))
                    )}
                  </View>
                ) : null}

                {/* Botón Final de Despacho Táctico (Idéntico a DispatchDetails.jsx de SENTINEL CAD) */}
                <TouchableOpacity
                  style={[
                    styles.btnDespacharCentral,
                    ((cadSelectedKey !== '9-0' &&
                      cadSelectedKey !== 'LLAMADO' &&
                      selectedUnits.length === 0) ||
                      dispatchingNow) && {
                      backgroundColor: '#334155'
                    }
                  ]}
                  disabled={
                    (cadSelectedKey !== '9-0' &&
                      cadSelectedKey !== 'LLAMADO' &&
                      selectedUnits.length === 0) ||
                    dispatchingNow
                  }
                  onPress={handleDispatchFromCentral}
                  activeOpacity={0.85}
                >
                  <Text style={styles.btnDespacharCentralText}>
                    {dispatchingNow
                      ? 'EMITIENDO DESPACHO...'
                      : cadSelectedKey === '9-0' || cadSelectedKey === 'LLAMADO'
                        ? `🚨 CONFIRMAR Y EMITIR ${cadSelectedKey}`
                        : `🚨 CONFIRMAR SALIDA (${selectedUnits.length} ${
                            selectedUnits.length === 1 ? 'CARRO' : 'CARROS'
                          })`}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}

        {/* =================================================================== */}
        {/* MODAL PASO 2 CAD: ¿DESPACHAR CLAVE? (Idéntico a PreDispatchConfirmModal.jsx de SENTINEL CAD) */}
        {/* =================================================================== */}
        <AnimatedBlurModal
          visible={Boolean(pendingCadKey)}
          onRequestClose={() => setPendingCadKey(null)}
          blurPx={18}
          saturatePct={150}
          tintColor="rgba(2, 6, 23, 0.72)"
          overlayStyle={{ padding: 16, justifyContent: 'center', alignItems: 'center' }}
        >
          {(() => {
            const isPending1012Flow = Boolean(
              pendingCadKey?.baseKey === '10-12' ||
                /^10-12(?:\s|$)/i.test(String(pendingCadKey?.key || '').trim())
            );
            const pendingSupportSubKey = String(pendingCadKey?.supportSubKey || '')
              .trim()
              .toUpperCase();
            const effectivePendingSiren = isSirenOut08 ? false : cadSirenEnabled;
            const hasSirenChoice =
              effectivePendingSiren === true || effectivePendingSiren === false;
            const canConfirmModal =
              !confirmingInitialKey &&
              hasSirenChoice &&
              (!isPending1012Flow || Boolean(pendingSupportSubKey));

            return (
              <View
                style={{
                  width: '100%',
                  maxWidth: 430,
                  maxHeight: '88%',
                  backgroundColor: '#0F172A',
                  borderRadius: 22,
                  borderWidth: 1,
                  borderColor: 'rgba(239, 68, 68, 0.40)',
                  padding: 18
                }}
              >
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={{ alignItems: 'center', marginBottom: 12 }}>
                    <Text
                      style={{
                        color: '#F87171',
                        fontSize: 10,
                        fontWeight: '900',
                        letterSpacing: 1.2,
                        marginBottom: 3
                      }}
                    >
                      CONFIRMACIÓN DE SALIDA
                    </Text>
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 20,
                        fontWeight: '900',
                        letterSpacing: 0.6
                      }}
                    >
                      ¿DESPACHAR CLAVE?
                    </Text>
                    <Text
                      style={{
                        color: '#94A3B8',
                        fontSize: 10.5,
                        fontWeight: '600',
                        marginTop: 2,
                        textAlign: 'center'
                      }}
                    >
                      {hasMultipleCadCompanies
                        ? 'Seleccione la compañía y configure la salida de unidades.'
                        : 'Configure la salida de unidades.'}
                    </Text>

                    <View
                      style={{
                        marginTop: 10,
                        paddingVertical: 11,
                        paddingHorizontal: 16,
                        borderRadius: 14,
                        backgroundColor: 'rgba(239, 68, 68, 0.14)',
                        borderWidth: 1,
                        borderColor: 'rgba(239, 68, 68, 0.35)',
                        alignItems: 'center',
                        width: '100%'
                      }}
                    >
                      <Text
                        style={{
                          color: '#F87171',
                          fontSize: String(pendingCadKey?.key || '').length > 9 ? 20 : 24,
                          fontWeight: '900',
                          textAlign: 'center'
                        }}
                      >
                        {pendingCadKey?.key}
                      </Text>
                      <Text
                        style={{
                          color: '#E2E8F0',
                          fontSize: 11.5,
                          fontWeight: '800',
                          marginTop: 2,
                          textAlign: 'center'
                        }}
                      >
                        {pendingCadKey?.desc}
                      </Text>
                    </View>
                  </View>

                  {/* Selector de Clave de Apoyo cuando es 10-12 (idéntico a PreDispatchConfirmModal.jsx de SENTINEL CAD) */}
                  {isPending1012Flow ? (
                    <View
                      style={{
                        marginBottom: 12,
                        padding: 10,
                        borderRadius: 14,
                        backgroundColor: 'rgba(2, 6, 23, 0.72)',
                        borderWidth: 1,
                        borderColor: 'rgba(245, 158, 11, 0.40)'
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 8,
                          gap: 6
                        }}
                      >
                        <Text
                          style={{
                            color: '#FCD34D',
                            fontSize: 9.8,
                            fontWeight: '900',
                            letterSpacing: 0.4,
                            flex: 1
                          }}
                        >
                          ¿POR CUÁL CLAVE SE VA A APOYO? (10-12 x ...):
                        </Text>
                        <View
                          style={{
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 999,
                            borderWidth: 1,
                            backgroundColor: pendingSupportSubKey
                              ? 'rgba(16, 185, 129, 0.20)'
                              : 'rgba(245, 158, 11, 0.20)',
                            borderColor: pendingSupportSubKey
                              ? 'rgba(52, 211, 153, 0.45)'
                              : 'rgba(251, 191, 36, 0.45)'
                          }}
                        >
                          <Text
                            style={{
                              color: pendingSupportSubKey ? '#6EE7B7' : '#FCD34D',
                              fontSize: 8.5,
                              fontWeight: '900'
                            }}
                          >
                            {pendingSupportSubKey
                              ? `10-12 x ${pendingSupportSubKey}`
                              : 'ELEGIR CLAVE'}
                          </Text>
                        </View>
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          flexWrap: 'wrap',
                          justifyContent: 'space-between',
                          rowGap: 6
                        }}
                      >
                        {CHILEAN_SUPPORT_1012_SUBKEYS.map((sub) => {
                          const isSubSelected = pendingSupportSubKey === sub.key;
                          const isWideSub = sub.key === 'ALARMA FORESTAL';
                          return (
                            <TouchableOpacity
                              key={sub.key}
                              activeOpacity={0.82}
                              onPress={() => handleSelectPendingCadSupportSubKey(sub.key)}
                              style={{
                                width: isWideSub ? '48.8%' : '23.6%',
                                paddingVertical: 7,
                                paddingHorizontal: 4,
                                borderRadius: 10,
                                borderWidth: 1,
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: isSubSelected
                                  ? '#DC2626'
                                  : 'rgba(15, 23, 42, 0.90)',
                                borderColor: isSubSelected
                                  ? '#F87171'
                                  : 'rgba(255, 255, 255, 0.12)'
                              }}
                            >
                              <Text
                                style={{
                                  color: '#FFFFFF',
                                  fontSize: 10.5,
                                  fontWeight: '900'
                                }}
                                numberOfLines={1}
                              >
                                {sub.short}
                              </Text>
                              <Text
                                style={{
                                  color: isSubSelected ? '#FFE4E6' : '#94A3B8',
                                  fontSize: 7.2,
                                  fontWeight: '700',
                                  marginTop: 1
                                }}
                                numberOfLines={1}
                              >
                                {sub.desc}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}

                  {/* Selector de Compañía Inicial: Oculto si la licencia tiene 1 sola Compañía (Ley #3) */}
                  {hasMultipleCadCompanies ? (
                    <View
                      style={{
                        marginBottom: 12,
                        padding: 10,
                        borderRadius: 14,
                        backgroundColor: 'rgba(2, 6, 23, 0.55)',
                        borderWidth: 1,
                        borderColor: 'rgba(255, 255, 255, 0.10)'
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 8
                        }}
                      >
                        <Text
                          style={{
                            color: '#CBD5E1',
                            fontSize: 10,
                            fontWeight: '900',
                            letterSpacing: 0.6
                          }}
                        >
                          COMPAÑÍA INICIAL:
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <TouchableOpacity
                            onPress={() => handleToggleAllCadCompanies(true)}
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 3,
                              borderRadius: 6,
                              backgroundColor: '#1E293B',
                              borderWidth: 1,
                              borderColor: '#334155'
                            }}
                          >
                            <Text style={{ color: '#93C5FD', fontSize: 8.5, fontWeight: '900' }}>
                              {cadActiveCompanies.length === institutionCompaniesList.length
                                ? 'Desmarcar Todas'
                                : 'Marcar Todas'}
                            </Text>
                          </TouchableOpacity>
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 999,
                              borderWidth: 1,
                              backgroundColor:
                                cadActiveCompanies.length === 0
                                  ? 'rgba(14, 165, 233, 0.20)'
                                  : 'rgba(239, 68, 68, 0.20)',
                              borderColor:
                                cadActiveCompanies.length === 0
                                  ? 'rgba(56, 189, 248, 0.35)'
                                  : 'rgba(239, 68, 68, 0.35)'
                            }}
                          >
                            <Text
                              style={{
                                color:
                                  cadActiveCompanies.length === 0 ? '#7DD3FC' : '#FCA5A5',
                                fontSize: 8.5,
                                fontWeight: '900'
                              }}
                            >
                              {cadActiveCompanies.length === 0
                                ? 'ALERTA GENERAL'
                                : cadActiveCompanies.length === institutionCompaniesList.length
                                  ? 'TODAS ACTIVAS'
                                  : `${[...cadActiveCompanies]
                                      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
                                      .map((c) => `${c}ª`)
                                      .join(', ')} ACTIVA${
                                      cadActiveCompanies.length > 1 ? 'S' : ''
                                    }`}
                            </Text>
                          </View>
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {institutionCompaniesList.map((comp) => {
                          const isSel = cadActiveCompanies.includes(String(comp.id));
                          return (
                            <TouchableOpacity
                              key={comp.id}
                              onPress={() => handleToggleCadCompany(comp.id, true)}
                              style={{
                                flex: 1,
                                minWidth: '45%',
                                paddingVertical: 9,
                                paddingHorizontal: 8,
                                borderRadius: 10,
                                borderWidth: 1.5,
                                alignItems: 'center',
                                backgroundColor: isSel
                                  ? 'rgba(239, 68, 68, 0.25)'
                                  : 'rgba(30, 41, 59, 0.7)',
                                borderColor: isSel ? '#EF4444' : '#334155'
                              }}
                            >
                              <Text
                                style={{
                                  color: isSel ? '#FFFFFF' : '#94A3B8',
                                  fontSize: 12,
                                  fontWeight: '900'
                                }}
                              >
                                {comp.alias}
                              </Text>
                              <Text
                                style={{
                                  color: isSel ? '#FCA5A5' : '#64748B',
                                  fontSize: 8.5,
                                  fontWeight: '700',
                                  marginTop: 1
                                }}
                                numberOfLines={1}
                              >
                                {comp.cuartel || comp.name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <Text
                        style={{
                          color: '#94A3B8',
                          fontSize: 9.5,
                          fontStyle: 'italic',
                          marginTop: 7
                        }}
                      >
                        {cadActiveCompanies.length === 0
                          ? '📢 Alerta general: sonará en todas las compañías de SENTINEL ONE.'
                          : `🎯 Alerta dirigida: sonará únicamente en ${[...cadActiveCompanies]
                              .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
                              .map((c) => `${c}ª Cía`)
                              .join(' y ')}.`}
                      </Text>
                    </View>
                  ) : null}

                  {/* Accionamiento de Sirena (CON SIRENA vs SIN SIRENA, bloqueado en SIN SIRENA cuando la sirena está en 0-8) */}
                  <View
                    style={{
                      marginBottom: 14,
                      padding: 10,
                      borderRadius: 14,
                      backgroundColor: 'rgba(2, 6, 23, 0.55)',
                      borderWidth: 1,
                      borderColor: 'rgba(255, 255, 255, 0.10)'
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 8
                      }}
                    >
                      <Text
                        style={{
                          color: '#CBD5E1',
                          fontSize: 10,
                          fontWeight: '900',
                          letterSpacing: 0.6
                        }}
                      >
                        ACCIONAMIENTO DE SIRENA:
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 999,
                          borderWidth: 1,
                          backgroundColor: isSirenOut08
                            ? 'rgba(239, 68, 68, 0.20)'
                            : effectivePendingSiren === true
                              ? 'rgba(239, 68, 68, 0.20)'
                              : effectivePendingSiren === false
                                ? 'rgba(16, 185, 129, 0.20)'
                                : 'rgba(245, 158, 11, 0.20)',
                          borderColor: isSirenOut08
                            ? 'rgba(239, 68, 68, 0.45)'
                            : effectivePendingSiren === true
                              ? 'rgba(239, 68, 68, 0.40)'
                              : effectivePendingSiren === false
                                ? 'rgba(52, 211, 153, 0.40)'
                                : 'rgba(251, 191, 36, 0.45)'
                        }}
                      >
                        <Text
                          style={{
                            color: isSirenOut08
                              ? '#FCA5A5'
                              : effectivePendingSiren === true
                                ? '#F87171'
                                : effectivePendingSiren === false
                                  ? '#6EE7B7'
                                  : '#FCD34D',
                            fontSize: 8.5,
                            fontWeight: '900'
                          }}
                        >
                          {isSirenOut08
                            ? 'SIRENA EN 0-8 • SIN SIRENA'
                            : effectivePendingSiren === true
                              ? 'CON SIRENA'
                              : effectivePendingSiren === false
                                ? 'SIN SIRENA'
                                : 'SELECCIONAR'}
                        </Text>
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <TouchableOpacity
                        disabled={isSirenOut08}
                        activeOpacity={isSirenOut08 ? 1 : 0.82}
                        onPress={() => {
                          if (isSirenOut08) return;
                          triggerHaptic('medium');
                          setCadSirenEnabled(true);
                        }}
                        style={{
                          flex: 1,
                          paddingVertical: 11,
                          paddingHorizontal: 8,
                          borderRadius: 12,
                          borderWidth: 1.5,
                          alignItems: 'center',
                          opacity: isSirenOut08 ? 0.52 : 1,
                          backgroundColor: isSirenOut08
                            ? 'rgba(15, 23, 42, 0.65)'
                            : effectivePendingSiren === true
                              ? 'rgba(220, 38, 38, 0.25)'
                              : 'rgba(30, 41, 59, 0.6)',
                          borderColor: isSirenOut08
                            ? '#1E293B'
                            : effectivePendingSiren === true
                              ? '#EF4444'
                              : '#334155'
                        }}
                      >
                        <Text style={{ fontSize: 17, marginBottom: 3 }}>
                          {isSirenOut08 ? '🚫' : '🚨'}
                        </Text>
                        <Text
                          style={{
                            color: isSirenOut08
                              ? '#64748B'
                              : effectivePendingSiren === true
                                ? '#FFFFFF'
                                : '#94A3B8',
                            fontSize: 11,
                            fontWeight: '900'
                          }}
                        >
                          {isSirenOut08 ? 'SIRENA 0-8' : 'CON SIRENA'}
                        </Text>
                        <Text
                          style={{
                            color: isSirenOut08
                              ? '#475569'
                              : effectivePendingSiren === true
                                ? '#FCA5A5'
                                : '#64748B',
                            fontSize: 8.5,
                            fontWeight: '700',
                            textAlign: 'center',
                            marginTop: 2
                          }}
                        >
                          {isSirenOut08
                            ? 'Fuera de Servicio (0-8)'
                            : 'Toque de Sirena + Alerta App'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        activeOpacity={0.82}
                        onPress={() => {
                          triggerHaptic('medium');
                          setCadSirenEnabled(false);
                        }}
                        style={{
                          flex: 1,
                          paddingVertical: 11,
                          paddingHorizontal: 8,
                          borderRadius: 12,
                          borderWidth: 1.5,
                          alignItems: 'center',
                          backgroundColor:
                            effectivePendingSiren === false
                              ? 'rgba(16, 185, 129, 0.22)'
                              : 'rgba(30, 41, 59, 0.6)',
                          borderColor:
                            effectivePendingSiren === false ? '#10B981' : '#334155'
                        }}
                      >
                        <Text style={{ fontSize: 17, marginBottom: 3 }}>🔕</Text>
                        <Text
                          style={{
                            color:
                              effectivePendingSiren === false ? '#FFFFFF' : '#94A3B8',
                            fontSize: 11,
                            fontWeight: '900'
                          }}
                        >
                          SIN SIRENA
                        </Text>
                        <Text
                          style={{
                            color:
                              effectivePendingSiren === false ? '#6EE7B7' : '#64748B',
                            fontSize: 8.5,
                            fontWeight: '700',
                            textAlign: 'center',
                            marginTop: 2
                          }}
                        >
                          Solo Alerta App y Radial
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </ScrollView>

                {/* Botones Cancelar y Confirmar Despacho */}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity
                    onPress={() => setPendingCadKey(null)}
                    style={{
                      flex: 1,
                      height: 46,
                      borderRadius: 12,
                      backgroundColor: '#1E293B',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Text style={{ color: '#CBD5E1', fontSize: 11.5, fontWeight: '800' }}>
                      CANCELAR
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    disabled={!canConfirmModal}
                    onPress={handleConfirmInitialCadKey}
                    style={{
                      position: 'relative',
                      overflow: 'hidden',
                      flex: 1.35,
                      height: 46,
                      borderRadius: 12,
                      backgroundColor: canConfirmModal ? '#DC2626' : '#334155',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <StarBorder
                      active={Boolean(canConfirmModal)}
                      primaryColor="#FDE047"
                      secondaryColor="#FFFFFF"
                      speedSec={2.4}
                      borderRadius={12}
                    />
                    <Text
                      style={{
                        color: canConfirmModal ? '#FFFFFF' : '#94A3B8',
                        fontSize: 11.5,
                        fontWeight: '900'
                      }}
                    >
                      {confirmingInitialKey ? 'ACTIVANDO...' : 'CONFIRMAR DESPACHO'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })()}
        </AnimatedBlurModal>

        {/* =================================================================== */}
        {/* MODAL SENTINEL LINK: SOLICITAR UBICACIÓN GPS (SentinelLinkGeoModal.jsx) */}
        {/* =================================================================== */}
        <AnimatedBlurModal
          visible={isSentinelLinkModalOpen}
          onRequestClose={() => setIsSentinelLinkModalOpen(false)}
          blurPx={18}
          saturatePct={150}
          tintColor="rgba(2, 6, 23, 0.72)"
          overlayStyle={{ padding: 18, justifyContent: 'center', alignItems: 'center' }}
        >
            <View
              style={{
                width: '100%',
                maxWidth: 410,
                backgroundColor: '#0F172A',
                borderRadius: 24,
                borderWidth: 1,
                borderColor: 'rgba(14, 165, 233, 0.45)',
                padding: 20,
                gap: 12,
                position: 'relative'
              }}
            >
              {/* Botón Cerrar */}
              <TouchableOpacity
                onPress={() => setIsSentinelLinkModalOpen(false)}
                style={{
                  position: 'absolute',
                  top: 14,
                  right: 14,
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: 'rgba(30, 41, 59, 0.85)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.12)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 10
                }}
              >
                <X size={16} color="#94A3B8" />
              </TouchableOpacity>

              {/* Header con Ícono Satelital */}
              <View style={{ alignItems: 'center' }}>
                <View
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 16,
                    backgroundColor: 'rgba(14, 165, 233, 0.16)',
                    borderWidth: 1,
                    borderColor: 'rgba(14, 165, 233, 0.35)',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 8
                  }}
                >
                  <Satellite size={26} color="#38BDF8" />
                </View>
                <Text
                  style={{
                    color: '#38BDF8',
                    fontSize: 9.5,
                    fontWeight: '900',
                    letterSpacing: 1.1,
                    marginBottom: 2
                  }}
                >
                  MÓDULO DE TELECOMUNICACIONES
                </Text>
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontSize: 18,
                    fontWeight: '900',
                    letterSpacing: 0.4
                  }}
                >
                  SOLICITAR UBICACIÓN GPS
                </Text>
                <Text
                  style={{
                    color: '#94A3B8',
                    fontSize: 10.5,
                    fontWeight: '600',
                    textAlign: 'center',
                    marginTop: 2
                  }}
                >
                  Envíe un enlace web al alertante para capturar sus coordenadas exactas en vivo.
                </Text>
              </View>

              {/* Input Número Celular + Enlace Generado */}
              <View
                style={{
                  backgroundColor: 'rgba(2, 6, 23, 0.80)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.10)',
                  borderRadius: 16,
                  padding: 12,
                  gap: 8
                }}
              >
                <Text
                  style={{
                    color: '#CBD5E1',
                    fontSize: 9.5,
                    fontWeight: '900',
                    letterSpacing: 0.6
                  }}
                >
                  NÚMERO CELULAR DEL ALERTANTE
                </Text>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 10,
                      backgroundColor: 'rgba(30, 41, 59, 0.85)',
                      borderWidth: 1,
                      borderColor: '#334155',
                      borderRadius: 10
                    }}
                  >
                    <Phone size={12} color="#38BDF8" />
                    <Text style={{ color: '#38BDF8', fontSize: 12, fontWeight: '900' }}>+56 9</Text>
                  </View>

                  <TextInput
                    style={{
                      flex: 1,
                      backgroundColor: '#0F172A',
                      borderWidth: 1,
                      borderColor: 'rgba(255,255,255,0.12)',
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      color: '#FFFFFF',
                      fontSize: 15,
                      fontWeight: '900',
                      letterSpacing: 1.5
                    }}
                    keyboardType="phone-pad"
                    maxLength={8}
                    value={sentinelLinkPhoneDigits.replace(/[^0-9]/g, '').slice(0, 8)}
                    onChangeText={(t) =>
                      setSentinelLinkPhoneDigits(t.replace(/[^0-9]/g, '').slice(0, 8))
                    }
                    placeholder="12345678"
                    placeholderTextColor="#475569"
                  />
                </View>

                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 2
                  }}
                >
                  <Text style={{ color: '#94A3B8', fontSize: 9, fontWeight: '800' }}>
                    ENLACE DE GEOLOCALIZACIÓN
                  </Text>
                  <TouchableOpacity
                    onPress={handleCopySentinelLinkUrl}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  >
                    {isSentinelLinkCopied ? (
                      <Check size={12} color="#34D399" />
                    ) : (
                      <Copy size={12} color="#38BDF8" />
                    )}
                    <Text
                      style={{
                        color: isSentinelLinkCopied ? '#34D399' : '#38BDF8',
                        fontSize: 9.5,
                        fontWeight: '900'
                      }}
                    >
                      {isSentinelLinkCopied ? '¡COPIADO!' : 'COPIAR'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View
                  style={{
                    padding: 8,
                    borderRadius: 10,
                    backgroundColor: 'rgba(15, 23, 42, 0.90)',
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.06)'
                  }}
                >
                  <Text style={{ color: '#7DD3FC', fontSize: 10, fontWeight: '700' }}>
                    {buildCanonicalGeoPortalUrl({
                      licenseKey,
                      serviceId: cadDraftId || '',
                      phone: sentinelLinkPhoneDigits.replace(/[^0-9]/g, '').slice(0, 8) || 'alertante'
                    })}
                  </Text>
                </View>
              </View>

              {/* Estado esperando o recibido en tiempo real (con Borde Luminoso Gemini) */}
              {waitingSentinelLinkGeo && !cadAlertanteGeo ? (
                <View
                  style={{
                    position: 'relative',
                    overflow: 'visible',
                    padding: 10,
                    borderRadius: 12,
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    borderWidth: 1,
                    borderColor: 'transparent',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8
                  }}
                >
                  <GeminiLiveRing variant="telemetry" borderRadius={12} />
                  <Satellite size={15} color="#FBBF24" />
                  <Text style={{ color: '#FDE68A', fontSize: 10, fontWeight: '900' }}>
                    ESPERANDO QUE EL ALERTANTE ABRA EL ENLACE...
                  </Text>
                </View>
              ) : null}

              {cadAlertanteGeo ? (
                <View
                  style={{
                    position: 'relative',
                    overflow: 'visible',
                    padding: 12,
                    borderRadius: 14,
                    backgroundColor: 'rgba(8, 47, 73, 0.65)',
                    borderWidth: 1,
                    borderColor: 'transparent',
                    gap: 8
                  }}
                >
                  <GeminiLiveRing variant="telemetry" borderRadius={14} />
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <CheckCircle2 size={13} color="#34D399" />
                      <Text style={{ color: '#38BDF8', fontSize: 9.5, fontWeight: '900' }}>
                        UBICACIÓN GPS DEL ALERTANTE
                      </Text>
                    </View>
                    <Text style={{ color: '#34D399', fontSize: 9.5, fontWeight: '800' }}>
                      ±{Math.round(cadAlertanteGeo.accuracy || 10)}m
                    </Text>
                  </View>

                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>
                    {cadAlertanteGeo.address ||
                      `COORD: ${Number(cadAlertanteGeo.lat).toFixed(5)}, ${Number(
                        cadAlertanteGeo.lng
                      ).toFixed(5)}`}
                  </Text>

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => setIsSentinelLinkModalOpen(false)}
                      style={{
                        flex: 1,
                        height: 40,
                        borderRadius: 10,
                        backgroundColor: '#1E293B',
                        borderWidth: 1,
                        borderColor: 'rgba(255,255,255,0.12)',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '900' }}>
                        VER EN MAPA
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={handleCopyAlertanteToEmergencyLocation}
                      style={{
                        flex: 1,
                        height: 40,
                        borderRadius: 10,
                        backgroundColor: '#059669',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '900' }}>
                        USAR UBICACIÓN
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {/* Botones WhatsApp y Enviar SMS (mismo tamaño exacto) */}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  onPress={handleSendSentinelLinkWhatsApp}
                  style={{
                    flex: 1,
                    height: 44,
                    borderRadius: 12,
                    backgroundColor: '#059669',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                  activeOpacity={0.85}
                >
                  <MessageSquare size={15} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>
                    WHATSAPP
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleSendSentinelLinkSms}
                  style={{
                    flex: 1,
                    height: 44,
                    borderRadius: 12,
                    backgroundColor: '#0284C7',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                  activeOpacity={0.85}
                >
                  <Send size={14} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>
                    ENVIAR SMS
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
        </AnimatedBlurModal>

        {/* =================================================================== */}
        {/* LISTA DE DESPACHOS ACTIVOS PARA BOMBEROS (SIEMPRE VISIBLE EN PANTALLA) */}
        {/* =================================================================== */}
        {allActiveDispatches.length > 0 ? (
          <View style={{ gap: 12 }}>
            {allActiveDispatches.length > 1 ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 4
                }}
              >
                <Text
                  style={{
                    color: '#F87171',
                    fontSize: 11,
                    fontWeight: '900',
                    letterSpacing: 0.8
                  }}
                >
                  🚨 EMERGENCIAS EN CURSO ({allActiveDispatches.length})
                </Text>
              </View>
            ) : null}

            {allActiveDispatches.map((disp, idx) => {
              const dispId = String(disp.idServicio || disp.id || idx);
              const myAssistedThis = Boolean(
                myResponse && String(myResponse).trim() === dispId
              );
              const myDeclinedThis = Boolean(
                myResponse && String(myResponse).trim() === `-${dispId}`
              );
              const localSciForDisp = localSciIncidentsMap?.[dispId] || null;
              const isSciActiveForThisDisp = Boolean(
                localSciForDisp && localSciForDisp.activo === true
              );
              const mySciAssignmentForDisp = resolveFirefighterSciAssignmentForDispatch(
                liveCurrentUser || user,
                disp,
                localSciForDisp,
                openBitacorasList
              );
              const isSpecialDisp = ['10-9', '6-13', '6-14', '6-15'].includes(
                String(disp.clave || '').trim().toUpperCase()
              );

              return (
                <TacticalDispatchMap
                  key={dispId}
                  cardIndex={idx + 2}
                  dispatch={disp}
                  hasAssisted={myAssistedThis}
                  hasDeclined={myDeclinedThis}
                  is08={is08 || isRestrictedStatus}
                  sciAssignment={mySciAssignmentForDisp}
                  showSciTitleBar={Boolean(!isSpecialDisp && mySciAccessInfo.hasPermanentAccess)}
                  isSciActive={isSciActiveForThisDisp}
                  sciCiLabel={String(localSciForDisp?.comandanteIncidente || '').trim()}
                  maydayActive={Boolean(localSciForDisp?.maydayState?.active)}
                  onPressSciTitleBar={() => {
                    triggerHaptic('medium');
                    setSentinelSciServiceId(dispId);
                    setSentinelSciModalVisible(true);
                  }}
                  onAsistir={() =>
                    handleResponseForDispatch(dispId, myAssistedThis ? 'LIBRE' : 'ASISTO')
                  }
                  onNoAsistir={() => handleResponseForDispatch(dispId, 'NO_ASISTO')}
                  onCancelarAsistencia={() => handleResponseForDispatch(dispId, 'LIBRE')}
                />
              );
            })}
          </View>
        ) : (
          <View
            {...(() => {
              const p = rbCardProps(2);
              return {
                dataSet: p.dataSet,
                style: [
                  styles.glassCard,
                  {
                    backgroundColor: glassSurfaceBg,
                    borderColor: glassSurfaceBorder,
                    padding: 14,
                    minHeight: 108,
                    alignItems: 'center',
                    justifyContent: 'center'
                  },
                  p.webStyle
                ]
              };
            })()}
          >
            <Text style={{ fontSize: 28, marginBottom: 6 }}>🚒</Text>
            <BlurText
              text="Sin Despachos Activos"
              style={{
                color: isDarkMode ? '#CBD5E1' : '#475569',
                fontSize: 13,
                fontWeight: '700',
                textAlign: 'center'
              }}
            />
          </View>
        )}

        {/* SOLICITUD DE DESPACHO DESLIZANTE POR CLAVES RADIALES (1:1 SENTINEL SOS PARA BOMBEROS) */}
        {!showCadDispatchPanel && oneModulesCfg.solicitarDespacho !== false ? (
          <View style={{ marginTop: 12 }}>
            <FirefighterDispatchRequestCard
              isDarkMode={isDarkMode}
              isPinkMode={isPinkMode}
              glassSurfaceBg={glassSurfaceBg}
              glassSurfaceBorder={glassSurfaceBorder}
              onModalOpenChange={setIsDispatchRequestModalOpen}
            />
          </View>
        ) : null}
      </View>
    );
  };

  // =========================================================================
  // 2. PESTAÑA ÓRDENES DEL DÍA (TabScreens.kt líneas 489-555: Grilla 2 Columnas)
  // =========================================================================
  const renderOrdenesTab = () => (
    <View style={styles.tabScrollContainer}>
      {effectiveOrders.length === 0 ? (
        <View
          dataSet={{ rbCard: '1' }}
          style={[
            styles.glassCard,
            {
              backgroundColor: glassSurfaceBg,
              borderColor: glassSurfaceBorder,
              padding: 14,
              minHeight: 108,
              alignItems: 'center',
              justifyContent: 'center'
            }
          ]}
        >
          <Text style={{ fontSize: 28, marginBottom: 6 }}>📄</Text>
          <BlurText
            text="Sin Órdenes del Día"
            style={{ color: isDarkMode ? '#CBD5E1' : '#475569', fontSize: 13, fontWeight: '700' }}
          />
        </View>
      ) : (
        <View style={styles.twoColGrid}>
          {effectiveOrders.map((c, idx) => {
            const isSeen = isConformeByMe(c.conforme);
            const numOrden = c.numeroOrden || c.numero || 'S/N';
            const fechaOrd = c.fechaOrden || c.fechaDocumento || c.fecha || '';
            const ordRb = rbCardProps(idx);
            const canEditThisOrder = canUserEditOrder(c);

            return (
              <TouchableOpacity
                key={c.id}
                dataSet={ordRb.dataSet}
                style={[
                  styles.ordenGridCard,
                  {
                    position: 'relative',
                    backgroundColor: gridGlassSurfaceBg,
                    borderColor: isSeen
                      ? 'rgba(74, 222, 128, 0.42)'
                      : glassSurfaceBorder
                  },
                  ordRb.webStyle
                ]}
                onPress={(e) => {
                  triggerClickSpark(e);
                  handleOpenOrden(c);
                }}
                activeOpacity={0.8}
              >
                {canEditThisOrder ? (
                  <TouchableOpacity
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      handleStartEditOrden(c);
                    }}
                    style={{
                      position: 'absolute',
                      top: 9,
                      right: 9,
                      zIndex: 5,
                      width: 28,
                      height: 28,
                      borderRadius: 9,
                      backgroundColor: isDarkMode
                        ? 'rgba(37, 99, 235, 0.18)'
                        : 'rgba(37, 99, 235, 0.12)',
                      borderWidth: 1,
                      borderColor: 'rgba(96, 165, 250, 0.42)',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.75}
                  >
                    <Edit3 size={13.5} color="#60A5FA" />
                  </TouchableOpacity>
                ) : null}

                <View style={styles.ordenIconCircle}>
                  <FileText size={24} color="#EF4444" />
                </View>

                <Text
                  style={[
                    styles.ordenGridTitle,
                    { color: isDarkMode ? '#FFFFFF' : '#0F172A' }
                  ]}
                  numberOfLines={1}
                >
                  N°  {numOrden}
                </Text>

                <Text style={styles.ordenGridDate} numberOfLines={1}>
                  {fechaOrd}
                </Text>

                <View
                  style={[
                    styles.cardThinDivider,
                    {
                      backgroundColor: isDarkMode
                        ? 'rgba(255,255,255,0.08)'
                        : 'rgba(15,23,42,0.08)'
                    }
                  ]}
                />

                <SpringCheck
                  checked={isSeen}
                  label="VISTO"
                  pendingLabel="PENDIENTE"
                  isDarkMode={isDarkMode}
                />

                {canSeeWhoViewed ? (
                  <TouchableOpacity
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      triggerHaptic('light');
                      setVistosModalItem(c);
                    }}
                    activeOpacity={0.78}
                    style={{
                      marginTop: 7,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      paddingHorizontal: 8,
                      paddingVertical: 3.5,
                      borderRadius: 8,
                      backgroundColor: isDarkMode
                        ? 'rgba(14, 165, 233, 0.16)'
                        : 'rgba(14, 165, 233, 0.12)',
                      borderWidth: 1,
                      borderColor: 'rgba(56, 189, 248, 0.42)'
                    }}
                  >
                    <Eye size={11.5} color={isDarkMode ? '#38BDF8' : '#0284C7'} />
                    <Text
                      style={{
                        fontSize: 9.5,
                        fontWeight: '900',
                        color: isDarkMode ? '#7DD3FC' : '#0369A1'
                      }}
                    >
                      Vieron ({extractAlertViewersList(c, firefightersList).length})
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );

  // =========================================================================
  // 3. PESTAÑA ALERTAS Y MURO DE COMUNICACIONES (alertas.html + TabScreens.kt)
  // =========================================================================
  const renderAlertasTab = () => {
    const rawAlerts = Array.isArray(alertsList) ? alertsList : [];
    const myIdReg = String(user?.idRegistro || '').trim();
    const myRadialUpper = String(myRadial || '').trim().toUpperCase();
    const myFullNameUpper = String(user?.nombreBombero || '').trim().toUpperCase();

    // Resolver nombres de destinatarios desde idRegistro (con fallback a idRadial)
    const resolveTargetLabel = (aQuienRaw = 'TC') => {
      const clean = String(aQuienRaw || 'TC').trim();
      if (!clean || clean.toUpperCase() === 'TC' || clean.toUpperCase() === 'SC') {
        return 'Toda la Compañía';
      }
      const ids = clean.split(',').map((s) => s.trim()).filter(Boolean);
      const labels = ids.map((id) => {
        const byReg = (firefightersList || []).find((p) => String(p.idRegistro).trim() === id);
        if (byReg) {
          return `[${byReg.idRadial}] ${formatFirefighterName(byReg.nombre || byReg.nombreBombero)}`;
        }
        const byRad = (firefightersList || []).find((p) => String(p.idRadial).trim() === id);
        if (byRad) {
          return `[${byRad.idRadial}] ${formatFirefighterName(byRad.nombre || byRad.nombreBombero)}`;
        }
        return `Reg #${id}`;
      });
      return labels.join(', ');
    };

    // Filtrar alertas dirigidas a Toda la Compañía o al idRegistro del bombero actual (o creadas por él / Comandante)
    const visibleAlerts = rawAlerts
      .filter((alerta) => {
        const aQuien = String(alerta.aQuienAlerta || 'TC').trim();
        const aQuienUp = aQuien.toUpperCase();
        if (!aQuien || aQuienUp === 'TC' || aQuienUp === 'SC' || isComandante) {
          return true;
        }
        const ids = aQuien.split(',').map((s) => s.trim()).filter(Boolean);
        const isRecipientByReg = Boolean(myIdReg && ids.includes(myIdReg));
        const isRecipientByRad = Boolean(myRadialUpper && ids.map((i) => i.toUpperCase()).includes(myRadialUpper));
        const isAuthor = Boolean(
          myFullNameUpper &&
            String(alerta.quienAlerta || '').toUpperCase().includes(myFullNameUpper)
        );
        return isRecipientByReg || isRecipientByRad || isAuthor;
      })
      .sort((a, b) => {
        const pinsA = String(a.fijar || '')
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        const pinsB = String(b.fijar || '')
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        const aPinned = pinsA.includes(myRadialUpper) || (myIdReg && pinsA.includes(myIdReg));
        const bPinned = pinsB.includes(myRadialUpper) || (myIdReg && pinsB.includes(myIdReg));
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
        const numA = parseInt(String(a.idAlerta || '').replace(/\D/g, ''), 10) || 0;
        const numB = parseInt(String(b.idAlerta || '').replace(/\D/g, ''), 10) || 0;
        return numB - numA;
      });

    return (
      <View style={styles.tabScrollContainer}>
        {visibleAlerts.length === 0 ? (
          <View
            dataSet={{ rbCard: '1' }}
            style={[
              styles.glassCard,
              {
                backgroundColor: glassSurfaceBg,
                borderColor: glassSurfaceBorder,
                padding: 14,
                minHeight: 108,
                alignItems: 'center',
                justifyContent: 'center'
              }
            ]}
          >
            <Text style={{ fontSize: 28, marginBottom: 6 }}>🔔</Text>
            <BlurText
              text="No se registran alertas en el muro de comunicaciones."
              style={{ color: isDarkMode ? '#CBD5E1' : '#475569', fontSize: 13, fontWeight: '700', textAlign: 'center' }}
            />
          </View>
        ) : (
          visibleAlerts.map((alerta, idx) => {
            const alertRb = rbCardProps(idx);
            const isSeen = isConformeByMe(alerta.conforme);
            const pinsList = String(alerta.fijar || '')
              .split(',')
              .map((s) => s.trim().toUpperCase())
              .filter(Boolean);
            const isPinned =
              pinsList.includes(myRadialUpper) || Boolean(myIdReg && pinsList.includes(myIdReg));
            const isChat = String(alerta.duracion || '').trim().toUpperCase() === 'C';
            const isAuthor = isAuthoredByCurrentUser(alerta.quienAlerta);
            const canEdit = canUserEditAlert(alerta);
            const canDelete = isComandante || isCentralActive || isAuthor;
            const targetLabel = resolveTargetLabel(alerta.aQuienAlerta);
            const isWholeCompany =
              !alerta.aQuienAlerta ||
              ['TC', 'SC'].includes(String(alerta.aQuienAlerta).trim().toUpperCase());
            const viewersListForCard = extractAlertViewersList(alerta, firefightersList);
            const conformesCount = viewersListForCard.length;

            // ===============================================================
            // TARJETA DE CONVERSACIÓN / CHAT GRUPAL (duracion == 'C')
            // ===============================================================
            if (isChat) {
              const parsedMsgs = parseChatMessages(alerta.mensajeAlerta || '');
              const lastMsg = parsedMsgs.length > 0 ? parsedMsgs[parsedMsgs.length - 1] : null;
              let lastSenderName = '';
              if (lastMsg) {
                const resolvedSender = resolveChatSenderIdentity(
                  lastMsg.senderId,
                  firefightersList,
                  user
                );
                lastSenderName = resolvedSender.isMe
                  ? 'Tú'
                  : resolvedSender.radial
                    ? `[${resolvedSender.radial}] ${resolvedSender.name}`
                    : resolvedSender.name;
              }

              const openThisChat = () => {
                triggerHaptic('medium');
                setActiveChatAlert(alerta);
                setChatModalVisible(true);
              };

              return (
                <TouchableOpacity
                  key={alerta.id}
                  dataSet={alertRb.dataSet}
                  style={[
                    styles.glassCard,
                    {
                      backgroundColor: glassSurfaceBg,
                      borderColor: isPinned
                        ? '#EF4444'
                        : !isSeen
                          ? '#38BDF8'
                          : glassSurfaceBorder,
                      borderLeftWidth: 4,
                      borderLeftColor: '#EF4444',
                      padding: 14,
                      minHeight: 132,
                      justifyContent: 'space-between',
                      marginBottom: 12
                    },
                    alertRb.webStyle
                  ]}
                  onPress={openThisChat}
                  activeOpacity={0.88}
                >
                  {/* Fila superior: Icono + Título + Acciones Fijar/Eliminar */}
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      marginBottom: 8
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, marginRight: 8 }}>
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 18,
                          backgroundColor: 'rgba(239, 68, 68, 0.15)',
                          borderWidth: 1,
                          borderColor: 'rgba(239, 68, 68, 0.35)',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                      >
                        <MessageSquare size={17} color="#EF4444" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <View
                            style={{
                              backgroundColor: 'rgba(239, 68, 68, 0.16)',
                              paddingHorizontal: 6,
                              paddingVertical: 1.5,
                              borderRadius: 5
                            }}
                          >
                            <Text style={{ color: '#F87171', fontSize: 9, fontWeight: '900' }}>
                              CONVERSACIÓN
                            </Text>
                          </View>
                          {!isSeen ? (
                            <View
                              style={{
                                backgroundColor: '#EF4444',
                                paddingHorizontal: 6,
                                paddingVertical: 1.5,
                                borderRadius: 5
                              }}
                            >
                              <Text style={{ color: '#FFFFFF', fontSize: 8.5, fontWeight: '900' }}>
                                NUEVO MENSAJE
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text
                          style={{
                            color: isDarkMode ? '#FFFFFF' : '#0F172A',
                            fontSize: 13.5,
                            fontWeight: '900',
                            marginTop: 3
                          }}
                          numberOfLines={1}
                        >
                          {alerta.razonAlerta || 'CANAL DE COMUNICACIÓN'}
                        </Text>
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TouchableOpacity
                        onPress={(e) => {
                          e?.stopPropagation?.();
                          toggleAlertPin(alerta);
                        }}
                        style={{ padding: 4 }}
                      >
                        <Bookmark
                          size={16}
                          color={isPinned ? '#EF4444' : '#64748B'}
                          fill={isPinned ? '#EF4444' : 'transparent'}
                        />
                      </TouchableOpacity>
                      {canEdit ? (
                        <TouchableOpacity
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            handleStartEditAlerta(alerta);
                          }}
                          style={{ padding: 4 }}
                          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                        >
                          <Edit3 size={15} color="#60A5FA" />
                        </TouchableOpacity>
                      ) : null}
                      {canDelete ? (
                        <TouchableOpacity
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            deleteAlert(alerta.idAlerta || alerta.id);
                          }}
                          style={{ padding: 4 }}
                        >
                          <Trash2 size={15} color="#EF4444" />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>

                  {/* Destinatarios */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                    <View
                      style={{
                        backgroundColor: isWholeCompany
                          ? 'rgba(59, 130, 246, 0.14)'
                          : 'rgba(245, 158, 11, 0.15)',
                        borderColor: isWholeCompany
                          ? 'rgba(59, 130, 246, 0.35)'
                          : 'rgba(245, 158, 11, 0.4)',
                        borderWidth: 1,
                        borderRadius: 6,
                        paddingHorizontal: 7,
                        paddingVertical: 2
                      }}
                    >
                      <Text
                        style={{
                          color: isWholeCompany ? '#60A5FA' : '#FBBF24',
                          fontSize: 9.5,
                          fontWeight: '800'
                        }}
                        numberOfLines={1}
                      >
                        Para: {targetLabel}
                      </Text>
                    </View>
                  </View>

                  {/* Último mensaje formateado igual a alertas.html / TabScreens.kt */}
                  <View
                    style={{
                      backgroundColor: isDarkMode ? 'rgba(15, 23, 42, 0.65)' : '#F8FAFC',
                      borderRadius: 10,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderWidth: 1,
                      borderColor: isDarkMode ? 'rgba(255,255,255,0.06)' : '#E2E8F0'
                    }}
                  >
                    {lastMsg ? (
                      <Text
                        style={{
                          color: isDarkMode ? '#E2E8F0' : '#1E293B',
                          fontSize: 12,
                          lineHeight: 17
                        }}
                        numberOfLines={2}
                      >
                        <Text style={{ fontWeight: '900', color: '#F87171' }}>
                          {lastSenderName}:{' '}
                        </Text>
                        {lastMsg.texto}
                      </Text>
                    ) : (
                      <Text style={{ color: '#64748B', fontSize: 11.5, fontStyle: 'italic' }}>
                        Sin mensajes aún. Toque para participar.
                      </Text>
                    )}
                  </View>

                  {/* Footer del Chat */}
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginTop: 10
                    }}
                  >
                    <Text style={{ color: '#94A3B8', fontSize: 10, fontWeight: '600' }}>
                      {alerta.fechaAlerta || alerta.fecha || ''}{' '}
                      {alerta.horaAlerta || alerta.hora ? `• ${alerta.horaAlerta || alerta.hora}` : ''} •{' '}
                      {parsedMsgs.length} msj
                    </Text>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      {canSeeWhoViewed ? (
                        <TouchableOpacity
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            triggerHaptic('light');
                            setVistosModalItem(alerta);
                          }}
                          activeOpacity={0.78}
                          style={{
                            height: 30,
                            paddingHorizontal: 9,
                            borderRadius: 8,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            backgroundColor: isDarkMode
                              ? 'rgba(14, 165, 233, 0.16)'
                              : 'rgba(14, 165, 233, 0.12)',
                            borderWidth: 1,
                            borderColor: 'rgba(56, 189, 248, 0.42)'
                          }}
                        >
                          <Eye size={12} color={isDarkMode ? '#38BDF8' : '#0284C7'} />
                          <Text
                            style={{
                              fontSize: 9.5,
                              fontWeight: '900',
                              color: isDarkMode ? '#7DD3FC' : '#0369A1'
                            }}
                          >
                            Vieron ({conformesCount})
                          </Text>
                        </TouchableOpacity>
                      ) : null}

                      <TouchableOpacity
                        style={styles.chatResponderBtn}
                        onPress={openThisChat}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.chatResponderBtnText}>ABRIR CHAT</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            }

            // ===============================================================
            // TARJETA ESTÁNDAR DE ALERTA / COMUNICADO (alertas.html + TabScreens.kt)
            // ===============================================================
            const grado = String(alerta.gradoAlerta || '1').trim();
            const gradeColor =
              grado === '3' ? '#EF4444' : grado === '2' ? '#F59E0B' : '#3B82F6';
            const gradeLabel =
              grado === '3'
                ? 'GRADO 3 • CRÍTICO'
                : grado === '2'
                  ? 'GRADO 2 • CITACIÓN'
                  : 'GRADO 1 • INFO';

            const titleText =
              String(alerta.razonAlerta || '').trim() || 'COMUNICADO OFICIAL';
            const durClean = String(alerta.duracion || 'i').trim();
            const hasExpiry = durClean && durClean.toLowerCase() !== 'i';

            return (
              <TouchableOpacity
                key={alerta.id}
                dataSet={alertRb.dataSet}
                style={[
                  styles.glassCard,
                  {
                    backgroundColor: glassSurfaceBg,
                    borderColor: isPinned
                      ? '#EF4444'
                      : isSeen
                        ? 'rgba(74, 222, 128, 0.38)'
                        : glassSurfaceBorder,
                    borderLeftWidth: 4,
                    borderLeftColor: gradeColor,
                    padding: 14,
                    minHeight: 132,
                    justifyContent: 'space-between',
                    marginBottom: 12
                  },
                  alertRb.webStyle
                ]}
                onPress={(e) => {
                  triggerClickSpark(e);
                  handleOpenAlerta(alerta);
                }}
                activeOpacity={0.86}
              >
                {/* Fila superior: Badges de Grado / Destinatario + Botones Fijar y Eliminar */}
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1, marginRight: 8 }}>
                    <View
                      style={{
                        backgroundColor: `${gradeColor}22`,
                        borderColor: `${gradeColor}66`,
                        borderWidth: 1,
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: 6
                      }}
                    >
                      <Text style={{ color: gradeColor, fontSize: 9, fontWeight: '900' }}>
                        {gradeLabel}
                      </Text>
                    </View>

                    <View
                      style={{
                        backgroundColor: isWholeCompany
                          ? 'rgba(59, 130, 246, 0.12)'
                          : 'rgba(245, 158, 11, 0.15)',
                        borderColor: isWholeCompany
                          ? 'rgba(59, 130, 246, 0.30)'
                          : 'rgba(245, 158, 11, 0.40)',
                        borderWidth: 1,
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: 6,
                        maxWidth: '62%'
                      }}
                    >
                      <Text
                        style={{
                          color: isWholeCompany ? '#60A5FA' : '#FBBF24',
                          fontSize: 9,
                          fontWeight: '800'
                        }}
                        numberOfLines={1}
                      >
                        {isWholeCompany ? 'Toda la Cía' : `Para: ${targetLabel}`}
                      </Text>
                    </View>

                    {hasExpiry ? (
                      <View
                        style={{
                          backgroundColor: 'rgba(148, 163, 184, 0.14)',
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 5
                        }}
                      >
                        <Text style={{ color: '#94A3B8', fontSize: 8.5, fontWeight: '700' }}>
                          Hasta {durClean}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TouchableOpacity
                      onPress={(e) => {
                        e?.stopPropagation?.();
                        toggleAlertPin(alerta);
                      }}
                      style={{ padding: 4 }}
                    >
                      <Bookmark
                        size={16}
                        color={isPinned ? '#EF4444' : '#64748B'}
                        fill={isPinned ? '#EF4444' : 'transparent'}
                      />
                    </TouchableOpacity>
                    {canEdit ? (
                      <TouchableOpacity
                        onPress={(e) => {
                          e?.stopPropagation?.();
                          handleStartEditAlerta(alerta);
                        }}
                        style={{ padding: 4 }}
                        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                      >
                        <Edit3 size={15} color="#60A5FA" />
                      </TouchableOpacity>
                    ) : null}
                    {canDelete ? (
                      <TouchableOpacity
                        onPress={(e) => {
                          e?.stopPropagation?.();
                          deleteAlert(alerta.idAlerta || alerta.id);
                        }}
                        style={{ padding: 4 }}
                      >
                        <Trash2 size={15} color="#EF4444" />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>

                {/* Título de la Alerta */}
                <Text
                  style={{
                    color: isDarkMode ? '#FFFFFF' : '#0F172A',
                    fontSize: 14,
                    fontWeight: '900',
                    marginBottom: 4
                  }}
                >
                  {titleText}
                </Text>

                {/* Vista previa del Mensaje */}
                {alerta.mensajeAlerta ? (
                  <Text
                    style={{
                      color: isDarkMode ? '#CBD5E1' : '#334155',
                      fontSize: 12,
                      lineHeight: 17,
                      marginBottom: 8
                    }}
                    numberOfLines={3}
                  >
                    {String(alerta.mensajeAlerta).replace(/\|/g, '\n')}
                  </Text>
                ) : null}

                <View
                  style={[
                    styles.cardThinDivider,
                    {
                      backgroundColor: isDarkMode
                        ? 'rgba(255,255,255,0.08)'
                        : 'rgba(15,23,42,0.08)',
                      marginVertical: 6
                    }
                  ]}
                />

                {/* Pie de tarjeta: Autor + Fecha/Hora + Estado Conforme */}
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: isDarkMode ? '#94A3B8' : '#475569',
                        fontSize: 10,
                        fontWeight: '700'
                      }}
                      numberOfLines={1}
                    >
                      Por: {alerta.quienAlerta || 'Comandancia'}
                    </Text>
                    <Text style={{ color: '#64748B', fontSize: 9.5, fontWeight: '600', marginTop: 1 }}>
                      {alerta.fechaAlerta || alerta.fecha || ''}{' '}
                      {alerta.horaAlerta || alerta.hora ? `• ${alerta.horaAlerta || alerta.hora}` : ''}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    {canSeeWhoViewed ? (
                      <TouchableOpacity
                        onPress={(e) => {
                          e?.stopPropagation?.();
                          triggerHaptic('light');
                          setVistosModalItem(alerta);
                        }}
                        activeOpacity={0.78}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 8,
                          backgroundColor: isDarkMode
                            ? 'rgba(14, 165, 233, 0.16)'
                            : 'rgba(14, 165, 233, 0.12)',
                          borderWidth: 1,
                          borderColor: 'rgba(56, 189, 248, 0.42)'
                        }}
                      >
                        <Eye size={11.5} color={isDarkMode ? '#38BDF8' : '#0284C7'} />
                        <Text
                          style={{
                            fontSize: 9.5,
                            fontWeight: '900',
                            color: isDarkMode ? '#7DD3FC' : '#0369A1'
                          }}
                        >
                          Vieron ({conformesCount})
                        </Text>
                      </TouchableOpacity>
                    ) : conformesCount > 0 ? (
                      <Text style={{ color: '#64748B', fontSize: 10, fontWeight: '800' }}>
                        ✓ {conformesCount}
                      </Text>
                    ) : null}
                    <SpringCheck
                      checked={isSeen}
                      label="CONFORME"
                      pendingLabel="PENDIENTE"
                      isDarkMode={isDarkMode}
                      onPress={() => {
                        if (!isSeen) {
                          triggerHaptic('medium');
                          registerConforme(alerta);
                          emitSentinelToast('Comunicado marcado como conforme', 'success');
                        }
                      }}
                    />
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </View>
    );
  };

  // =========================================================================
  // 3B. PESTAÑA EXCLUSIVA SCI (Solo Comandante idRadial == "1" cuando hay SCI activo)
  // =========================================================================
  const renderSciTab = () => {
    if (!isStrictCommander) return null;

    const activeRequests = Array.isArray(sciRequestsList) ? sciRequestsList : [];
    const neighborCorps = Array.isArray(activeSciNeighborCorps) ? activeSciNeighborCorps : [];
    const parsedSciChat = parseCanonicalChatMessages(sciChatMessagesRaw || '');
    const primaryReq = activeRequests.length > 0 ? activeRequests[0] : interCorpsAlert || null;

    const handleSendInlineSciChat = async () => {
      if (!sciChatInputText.trim() || sendingSciChat) return;
      setSendingSciChat(true);
      const textToSend = sciChatInputText.trim();
      setSciChatInputText('');
      triggerHaptic('medium');
      await sendSciChatMessage(textToSend, primaryReq);
      setSendingSciChat(false);
    };

    const handleOpenFullSciChatModal = () => {
      triggerHaptic('medium');
      const targetReq = primaryReq || {};
      setActiveChatAlert({
        id: targetReq.idSolicitud || targetReq.idAlerta || 'SCI-CHAT-INTERCUERPOS',
        idSolicitud: targetReq.idSolicitud || targetReq.idAlerta || '',
        idAlerta: targetReq.idSolicitud || targetReq.idAlerta || 'SCI-CHAT-INTERCUERPOS',
        isSciCentralChat: true,
        isSciChat: true,
        idIncidenteSci: targetReq.idIncidenteSci || neighborCorps[0]?.idIncidenteSci || '',
        licenciaSolicitante: targetReq.licenciaSolicitante || neighborCorps[0]?.licenciaSolicitante || '',
        licenciaDestino: targetReq.licenciaDestino || '',
        cuerpoSolicitante: targetReq.cuerpoSolicitante || neighborCorps[0]?.nombreCuerpo || '',
        razonAlerta:
          targetReq.cuerpoSolicitante ||
          neighborCorps[0]?.nombreCuerpo ||
          targetReq.razonAlerta ||
          'COMANDO DE INCIDENTES (SCI)',
        aQuienAlerta: '1',
        duracion: 'C',
        mensajeAlerta: sciChatMessagesRaw || targetReq.mensajesChat || '',
        mensajesChat: sciChatMessagesRaw || targetReq.mensajesChat || ''
      });
      setChatModalVisible(true);
    };

    return (
      <View style={styles.tabScrollContainer}>
        {/* 1. TARJETAS DE SOLICITUDES DE APOYO INTER-CUERPOS (SCI-AAAA-000X) */}
        {activeRequests.length > 0 ? (
          activeRequests.map((req, idx) => {
            const sciRb = rbCardProps(idx);
            const reqId = String(req.idSolicitud || req.idAlerta || req.id || '').trim();
            const tipoSol = String(req.tipoSolicitud || 'ALERTA_PREVENTIVA')
              .trim()
              .toUpperCase();
            const rawCar = String(req.idCarroSolicitado || '').trim().toUpperCase();
            const isUnitRequest =
              tipoSol === 'SOLICITUD_UNIDAD' &&
              Boolean(rawCar) &&
              !['ALERTA GENERAL', 'CUALQUIERA', 'TODOS', 'NINGUNO'].includes(rawCar);
            const estadoUpper = String(req.estado || 'PENDIENTE')
              .trim()
              .toUpperCase();
            const isConfirmed = [
              'CONFIRMADA',
              'OFRECIDA',
              'APOYO_OFRECIDO',
              'DESPACHADA',
              'ACEPTADO',
              'ACEPTADA'
            ].includes(estadoUpper);
            const isWaiting = estadoUpper === 'EN_ESPERA';
            const isRejected = estadoUpper === 'RECHAZADA';

            return (
              <View
                key={reqId}
                dataSet={sciRb.dataSet}
                style={[
                  styles.glassCard,
                  {
                    backgroundColor: glassSurfaceBg,
                    borderColor: isUnitRequest
                      ? '#F59E0B'
                      : isConfirmed
                        ? '#10B981'
                        : '#0EA5E9',
                    borderWidth: 1.2,
                    padding: 14,
                    marginBottom: 12
                  },
                  sciRb.webStyle
                ]}
              >
                {/* Encabezado: Folio SCI-AAAA-000X + Tipo + Estado */}
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8,
                    flexWrap: 'wrap',
                    gap: 6
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View
                      style={{
                        backgroundColor: isUnitRequest ? '#D97706' : '#0284C7',
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 6
                      }}
                    >
                      <Text
                        style={{
                          color: '#FFFFFF',
                          fontSize: 10.5,
                          fontWeight: '900',
                          letterSpacing: 0.5
                        }}
                      >
                        {reqId}
                      </Text>
                    </View>
                    <View
                      style={{
                        backgroundColor: isUnitRequest
                          ? 'rgba(245, 158, 11, 0.16)'
                          : 'rgba(14, 165, 233, 0.16)',
                        borderColor: isUnitRequest
                          ? 'rgba(245, 158, 11, 0.45)'
                          : 'rgba(14, 165, 233, 0.45)',
                        borderWidth: 1,
                        paddingHorizontal: 7,
                        paddingVertical: 2.5,
                        borderRadius: 6
                      }}
                    >
                      <Text
                        style={{
                          color: isUnitRequest ? '#FBBF24' : '#38BDF8',
                          fontSize: 9.5,
                          fontWeight: '900'
                        }}
                      >
                        {isUnitRequest ? '🚒 SOLICITUD DE UNIDAD' : '📡 ALERTA PREVENTIVA SCI'}
                      </Text>
                    </View>
                  </View>

                  <View
                    style={{
                      backgroundColor: isConfirmed
                        ? 'rgba(16, 185, 129, 0.18)'
                        : isWaiting
                          ? 'rgba(245, 158, 11, 0.18)'
                          : isRejected
                            ? 'rgba(239, 68, 68, 0.18)'
                            : 'rgba(239, 68, 68, 0.24)',
                      borderColor: isConfirmed
                        ? '#10B981'
                        : isWaiting
                          ? '#F59E0B'
                          : '#EF4444',
                      borderWidth: 1,
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 6
                    }}
                  >
                    <Text
                      style={{
                        color: isConfirmed
                          ? isDarkMode
                            ? '#34D399'
                            : '#14532D'
                          : isWaiting
                            ? isDarkMode
                              ? '#FBBF24'
                              : '#92400E'
                            : isDarkMode
                              ? '#F87171'
                              : '#991B1B',
                        fontSize: 9.5,
                        fontWeight: '900'
                      }}
                    >
                      {estadoUpper}
                    </Text>
                  </View>
                </View>

                {/* Cuerpo Solicitante + Clave + Dirección + Comandante + Hora */}
                <Text
                  style={{
                    color: isDarkMode ? '#F8FAFC' : '#0F172A',
                    fontSize: 14,
                    fontWeight: '900',
                    marginBottom: 4
                  }}
                >
                  {req.cuerpoSolicitante || 'CUERPO DE BOMBEROS SOLICITANTE'}
                </Text>

                <View style={{ marginBottom: 8, gap: 3 }}>
                  {req.claveEmergencia ? (
                    <Text
                      style={{
                        color: '#F87171',
                        fontSize: 12,
                        fontWeight: '800'
                      }}
                    >
                      🚨 Clave: {req.claveEmergencia}
                    </Text>
                  ) : null}
                  {req.direccionEmergencia ? (
                    <Text
                      style={{
                        color: isDarkMode ? '#CBD5E1' : '#334155',
                        fontSize: 11.5,
                        fontWeight: '700'
                      }}
                    >
                      📍 Ubicación: {req.direccionEmergencia}
                    </Text>
                  ) : null}
                  {req.comandanteSolicitante ? (
                    <Text
                      style={{
                        color: isDarkMode ? '#94A3B8' : '#475569',
                        fontSize: 11,
                        fontWeight: '700'
                      }}
                    >
                      👨‍🚒 Comandante Solicitante: {req.comandanteSolicitante}
                    </Text>
                  ) : null}
                  {req.fechaSolicitud || req.horaSolicitud ? (
                    <Text style={{ color: '#64748B', fontSize: 10.5, fontWeight: '600' }}>
                      🕒 {req.fechaSolicitud || ''} {req.horaSolicitud ? `• ${req.horaSolicitud}` : ''}
                    </Text>
                  ) : null}
                </View>

                {/* Si es SOLICITUD_UNIDAD, destacar carro solicitado y misión táctica */}
                {isUnitRequest ? (
                  <View
                    style={{
                      backgroundColor: isDarkMode
                        ? 'rgba(245, 158, 11, 0.12)'
                        : 'rgba(245, 158, 11, 0.08)',
                      borderColor: 'rgba(245, 158, 11, 0.4)',
                      borderWidth: 1,
                      borderRadius: 10,
                      padding: 10,
                      marginBottom: 10
                    }}
                  >
                    <Text
                      style={{
                        color: '#FBBF24',
                        fontSize: 12.5,
                        fontWeight: '900',
                        marginBottom: 3
                      }}
                    >
                      🚒 UNIDAD REQUERIDA: {req.idCarroSolicitado || 'UNIDAD EN APOYO'}
                    </Text>
                    {req.sectorDestino || req.dirigirse?.lado ? (
                      <Text
                        style={{
                          color: isDarkMode ? '#FDE68A' : '#92400E',
                          fontSize: 11,
                          fontWeight: '800'
                        }}
                      >
                        🎯 Sector / Flanco: {req.sectorDestino || req.dirigirse?.lado}
                      </Text>
                    ) : null}
                    {req.instruccionTactica || req.dirigirse?.instruccion ? (
                      <Text
                        style={{
                          color: isDarkMode ? '#E2E8F0' : '#1E293B',
                          fontSize: 11,
                          fontWeight: '600',
                          marginTop: 2
                        }}
                      >
                        📋 Misión: {req.instruccionTactica || req.dirigirse?.instruccion}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {req.mensajeAlerta ? (
                  <Text
                    style={{
                      color: isDarkMode ? '#CBD5E1' : '#334155',
                      fontSize: 11.5,
                      lineHeight: 16,
                      marginBottom: 10
                    }}
                  >
                    {String(req.mensajeAlerta).replace(/\|/g, '\n')}
                  </Text>
                ) : null}

                {/* Botones de Acción de Comandancia (mismo alto y diseño uniforme) */}
                <View style={{ gap: 8 }}>
                  {!isConfirmed ? (
                    <TouchableOpacity
                      disabled={isRespondingInterCorps}
                      onPress={async () => {
                        triggerHaptic('heavy');
                        await respondToInterCorpsAlert('CONFIRMADA', req);
                      }}
                      style={{
                        width: '100%',
                        height: 42,
                        backgroundColor: '#10B981',
                        borderColor: '#34D399',
                        borderWidth: 1,
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }} numberOfLines={1}>
                        {isUnitRequest
                          ? `✅ CONFIRMAR APOYO (DESPACHAR ${req.idCarroSolicitado || 'UNIDAD'})`
                          : '✅ CONFIRMAR APOYO'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      disabled={isRespondingInterCorps}
                      onPress={async () => {
                        triggerHaptic('medium');
                        await respondToInterCorpsAlert('EN_ESPERA', req);
                      }}
                      style={{
                        flex: 1,
                        height: 42,
                        backgroundColor: isWaiting ? '#D97706' : 'rgba(245, 158, 11, 0.20)',
                        borderColor: '#F59E0B',
                        borderWidth: 1,
                        borderRadius: 10,
                        paddingHorizontal: 8,
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 10.5, fontWeight: '900' }} numberOfLines={1}>
                        {isUnitRequest ? '⏳ EN ESPERA' : '⏳ EN ESPERA'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      disabled={isRespondingInterCorps}
                      onPress={async () => {
                        triggerHaptic('medium');
                        await respondToInterCorpsAlert('RECHAZADA', req);
                      }}
                      style={{
                        flex: 1,
                        height: 42,
                        backgroundColor: isRejected ? '#DC2626' : 'rgba(239, 68, 68, 0.20)',
                        borderColor: '#EF4444',
                        borderWidth: 1,
                        borderRadius: 10,
                        paddingHorizontal: 8,
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 10.5, fontWeight: '900' }} numberOfLines={1}>
                        ❌ RECHAZAR
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            );
          })
        ) : null}

        {/* 3. CHAT DIRECTO SCI INTEGRADO (SIN idRegistro, CON HORA FORMATEADA) */}
        <View
          dataSet={{ rbCard: '1' }}
          style={[
            styles.glassCard,
            {
              backgroundColor: glassSurfaceBg,
              borderColor: 'rgba(239, 68, 68, 0.35)',
              borderWidth: 1.2,
              padding: 14,
              marginBottom: 12
            }
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 10
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <MessageSquare size={17} color="#F87171" />
              <View>
                <Text
                  style={{
                    color: isDarkMode ? '#F8FAFC' : '#0F172A',
                    fontSize: 12.5,
                    fontWeight: '900'
                  }}
                >
                  CANAL DIRECTO COMANDANCIA SCI
                </Text>
                <Text style={{ color: '#94A3B8', fontSize: 10, fontWeight: '600' }}>
                  Comunicación exclusiva Comandante (1) ↔ Puesto de Comando SCI
                </Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={handleOpenFullSciChatModal}
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.16)',
                borderColor: 'rgba(239, 68, 68, 0.45)',
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 9,
                paddingVertical: 5
              }}
              activeOpacity={0.85}
            >
              <Text style={{ color: '#FCA5A5', fontSize: 10, fontWeight: '900' }}>
                PANTALLA COMPLETA
              </Text>
            </TouchableOpacity>
          </View>

          <View
            style={{
              maxHeight: 260,
              minHeight: 110,
              backgroundColor: isDarkMode ? 'rgba(6, 9, 17, 0.75)' : '#F8FAFC',
              borderRadius: 12,
              borderWidth: 1,
              borderColor: isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
              padding: 10,
              marginBottom: 10,
              gap: 8
            }}
          >
            {parsedSciChat.length === 0 ? (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <Text style={{ color: '#64748B', fontSize: 11.5, fontWeight: '600' }}>
                  Sin mensajes aún en el canal directo SCI.
                </Text>
              </View>
            ) : (
              parsedSciChat.slice(-8).map((msg, idx) => {
                const resolved = resolveChatSenderIdentity({
                  rawSenderId: msg.senderId,
                  firefightersList,
                  user,
                  ownCorpShort: nombreMostrar || clientName || '',
                  fallbackSenderLabel:
                    primaryReq?.cuerpoSolicitante ||
                    neighborCorps[0]?.nombreCuerpo ||
                    'COMANDANCIA SCI'
                });
                const formattedTime = formatChatTimestampDisplay(msg.fecha, msg.hora);
                return (
                  <View
                    key={`${msg.id || msg.hora || idx}-${idx}`}
                    style={{
                      alignSelf: resolved.isMe ? 'flex-end' : 'flex-start',
                      maxWidth: '86%',
                      backgroundColor: resolved.isMe
                        ? '#DC2626'
                        : isDarkMode
                          ? '#1E293B'
                          : '#E2E8F0',
                      borderRadius: 12,
                      paddingHorizontal: 10,
                      paddingVertical: 7
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        marginBottom: 2
                      }}
                    >
                      {resolved.radial ? (
                        <View
                          style={{
                            backgroundColor: resolved.isMe
                              ? 'rgba(0,0,0,0.28)'
                              : '#2563EB',
                            borderRadius: 4,
                            paddingHorizontal: 4,
                            paddingVertical: 1
                          }}
                        >
                          <Text
                            style={{
                              color: '#FFFFFF',
                              fontSize: 9,
                              fontWeight: '900'
                            }}
                          >
                            {resolved.radial}
                          </Text>
                        </View>
                      ) : null}
                      <Text
                        style={{
                          color: resolved.isMe
                            ? 'rgba(255,255,255,0.92)'
                            : isDarkMode
                              ? '#93C5FD'
                              : '#1E40AF',
                          fontSize: 10,
                          fontWeight: '800'
                        }}
                      >
                        {resolved.name}
                      </Text>
                    </View>
                    <Text
                      style={{
                        color: resolved.isMe
                          ? '#FFFFFF'
                          : isDarkMode
                            ? '#F8FAFC'
                            : '#0F172A',
                        fontSize: 12.5,
                        lineHeight: 17
                      }}
                    >
                      {msg.texto || msg.text}
                    </Text>
                    {formattedTime ? (
                      <Text
                        style={{
                          color: resolved.isMe
                            ? 'rgba(255,255,255,0.75)'
                            : '#64748B',
                          fontSize: 9,
                          fontWeight: '700',
                          alignSelf: 'flex-end',
                          marginTop: 2
                        }}
                      >
                        {formattedTime}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TextInput
              style={{
                flex: 1,
                minHeight: 40,
                backgroundColor: isDarkMode ? '#0F172A' : '#F1F5F9',
                borderColor: isDarkMode ? 'rgba(255,255,255,0.14)' : '#CBD5E1',
                borderWidth: 1,
                borderRadius: 20,
                paddingHorizontal: 14,
                paddingVertical: 8,
                color: isDarkMode ? '#FFFFFF' : '#0F172A',
                fontSize: 13
              }}
              placeholder="Escribir mensaje al Comando SCI..."
              placeholderTextColor="#64748B"
              value={sciChatInputText}
              onChangeText={setSciChatInputText}
            />
            <FoldSendButton
              disabled={!sciChatInputText.trim() || sendingSciChat}
              sending={sendingSciChat}
              onPress={handleSendInlineSciChat}
              size={40}
              borderRadius={20}
            />
          </View>
        </View>
      </View>
    );
  };

  // =========================================================================
  // 4. PESTAÑA ASISTENCIA (TabScreens.kt líneas 3529-4020: Cálculo Anual Memoizado)
  //    Base memoizada solo por `attendanceList` para que alternar entre ciclos sea O(1) instantáneo
  // =========================================================================
  const attendanceBasePools = useMemo(() => {
    const now = new Date();
    const currentCycleYear = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
    const isDecemberVotingWindow = now.getMonth() === 11 && now.getDate() >= 1 && now.getDate() <= 8;
    const rawItems = Array.isArray(attendanceList) ? attendanceList : [];

    const approvedHistory = rawItems
      .filter((row) => String(row.aprobadoPor || '').trim().length > 0 && !row.anulada)
      .sort(compareAttendanceIdsDesc);

    const historyWithCycle = [];
    approvedHistory.forEach((row) => {
      const parsedDate = parseAttendanceDate(row.fecha);
      const idStr = String(row.idLista || row.id || '').trim();
      if (parsedDate && !isNaN(parsedDate.getTime())) {
        const cYear = getCycleYear(parsedDate);
        if (idStr.startsWith(String(cYear))) {
          historyWithCycle.push({ row, cycleYear: cYear });
        }
      } else if (idStr.startsWith(String(currentCycleYear))) {
        historyWithCycle.push({ row, cycleYear: currentCycleYear });
      } else if (idStr.startsWith(String(currentCycleYear - 1))) {
        historyWithCycle.push({ row, cycleYear: currentCycleYear - 1 });
      }
    });

    let currentCycleRows = historyWithCycle
      .filter((item) => item.cycleYear === currentCycleYear)
      .map((item) => item.row);

    if (currentCycleRows.length === 0 && approvedHistory.length > 0) {
      currentCycleRows = approvedHistory.filter((row) => {
        const parsedDate = parseAttendanceDate(row.fecha);
        const cYear = parsedDate && !isNaN(parsedDate.getTime()) ? getCycleYear(parsedDate) : currentCycleYear;
        return cYear === currentCycleYear;
      });
    }

    const prevCycleRows = historyWithCycle
      .filter((item) => item.cycleYear === currentCycleYear - 1)
      .map((item) => item.row);

    const filterVisibleRows = (pool) =>
      pool.filter((row) => {
        const st = String(row.userEstado || row.estado || '').trim().toUpperCase();
        if (!st || st === 'NO_REGISTRA' || st === 'NO REGISTRA') return false;
        const isAbono = isAbonoValue(row.userAbono, row.clave, row.tipo);
        const isPresent = st === 'A' || st === 'ASISTE' || st === 'C' || st === 'CDS';
        return !(isAbono && !isPresent);
      });

    const pendingSorted = rawItems
      .filter((row) => String(row.aprobadoPor || '').trim().length === 0 && !row.anulada)
      .filter((row) => {
        const st = String(row.userEstado || row.estado || '').trim().toUpperCase();
        return Boolean(st && st !== 'NO_REGISTRA' && st !== 'NO REGISTRA');
      })
      .sort(compareAttendanceIdsDesc);

    return {
      currentCycleYear,
      isDecemberVotingWindow,
      currentStats: calculateCycleStats(currentCycleRows),
      prevCycleStats: calculateCycleStats(prevCycleRows),
      currentVisibleApproved: filterVisibleRows(currentCycleRows),
      prevVisibleApproved: filterVisibleRows(prevCycleRows),
      pendingSorted
    };
  }, [attendanceList]);

  const attendanceComputed = useMemo(() => {
    const {
      currentCycleYear,
      isDecemberVotingWindow,
      currentStats,
      prevCycleStats,
      currentVisibleApproved,
      prevVisibleApproved,
      pendingSorted
    } = attendanceBasePools;

    const activeHistoryCycleYear =
      isDecemberVotingWindow && selectedAttendanceCycleView === 'previous'
        ? currentCycleYear - 1
        : currentCycleYear;

    const displayedApprovedHistory =
      activeHistoryCycleYear === currentCycleYear - 1
        ? prevVisibleApproved
        : currentVisibleApproved;

    const pendingApprovalHistory = pendingSorted.filter((row) => {
      const parsedDate = parseAttendanceDate(row.fecha);
      const idStr = String(row.idLista || row.id || '').trim();
      if (parsedDate && !isNaN(parsedDate.getTime())) {
        const rowCycle = getCycleYear(parsedDate);
        return isDecemberVotingWindow
          ? rowCycle === activeHistoryCycleYear
          : rowCycle === currentCycleYear;
      }
      return idStr.startsWith(String(activeHistoryCycleYear)) || !isDecemberVotingWindow;
    });

    return {
      currentCycleYear,
      activeHistoryCycleYear,
      isDecemberVotingWindow,
      ...currentStats,
      prevCycleStats,
      displayedApprovedHistory,
      pendingApprovalHistory
    };
  }, [attendanceBasePools, selectedAttendanceCycleView]);

  const renderAsistenciaTab = () => {
    const {
      currentCycleYear,
      activeHistoryCycleYear,
      isDecemberVotingWindow,
      totalObligatorias,
      obligatoriasAsistidas,
      totalAbonosAsiste,
      porcentaje,
      prevCycleStats,
      displayedApprovedHistory,
      pendingApprovalHistory
    } = attendanceComputed;

    const fullHistory =
      attendanceHistoryFilter === 'por_aprobar' ? pendingApprovalHistory : displayedApprovedHistory;
    const displayedHistory =
      fullHistory.length > attendanceRenderLimit
        ? fullHistory.slice(0, attendanceRenderLimit)
        : fullHistory;

    // Colores y textos exactos de AttendanceItemCard en TabScreens.kt líneas 3906-3996
    const getAttendanceCardTheme = (rawSt) => {
      const raw = String(rawSt || 'FALTA').trim().toUpperCase();
      let cleanStatus = raw;
      if (raw === 'A' || raw === 'ASISTE') cleanStatus = 'ASISTE';
      else if (raw === 'F' || raw === 'FALTA' || raw === '') cleanStatus = 'FALTA';
      else if (raw === 'L' || raw === 'LICENCIA') cleanStatus = 'LICENCIA';
      else if (raw === 'P' || raw === 'PERMISO') cleanStatus = 'PERMISO';
      else if (raw === 'S' || raw === 'SUSPENDIDO') cleanStatus = 'SUSPENDIDO';
      else if (raw === 'C' || raw === 'CDS') cleanStatus = 'CDS';

      if (isDarkMode) {
        switch (cleanStatus) {
          case 'ASISTE':
            return {
              bg: isPinkMode ? 'rgba(6, 118, 60, 0.80)' : 'rgba(10, 62, 46, 0.50)',
              border: isPinkMode ? 'rgba(52, 211, 153, 0.72)' : 'rgba(16, 185, 129, 0.45)',
              badge: '#10B981',
              text: '✓ ASISTE'
            };
          case 'CDS':
            return {
              bg: isPinkMode ? 'rgba(6, 118, 60, 0.80)' : 'rgba(10, 62, 46, 0.50)',
              border: isPinkMode ? 'rgba(52, 211, 153, 0.72)' : 'rgba(16, 185, 129, 0.45)',
              badge: '#10B981',
              text: '✓ CDS'
            };
          case 'FALTA':
            return {
              bg: 'rgba(78, 18, 24, 0.50)',
              border: 'rgba(239, 68, 68, 0.45)',
              badge: '#EF4444',
              text: '✗ FALTA'
            };
          case 'PERMISO':
            return {
              bg: 'rgba(82, 44, 12, 0.50)',
              border: 'rgba(245, 158, 11, 0.45)',
              badge: '#F59E0B',
              text: '✗ PERMISO'
            };
          case 'LICENCIA':
            return {
              bg: 'rgba(14, 42, 82, 0.50)',
              border: 'rgba(59, 130, 246, 0.45)',
              badge: '#3B82F6',
              text: '✗ LICENCIA'
            };
          case 'SUSPENDIDO':
            return {
              bg: 'rgba(56, 20, 86, 0.50)',
              border: 'rgba(139, 92, 246, 0.45)',
              badge: '#8B5CF6',
              text: 'SUSPENDIDO'
            };
          default:
            return {
              bg: 'rgba(14, 18, 30, 0.52)',
              border: 'rgba(255,255,255,0.16)',
              badge: '#94A3B8',
              text: cleanStatus
            };
        }
      } else {
        switch (cleanStatus) {
          case 'ASISTE':
            return {
              bg: 'rgba(209, 250, 229, 0.62)',
              border: 'rgba(22, 163, 74, 0.52)',
              badge: '#14532D',
              text: '✓ ASISTE'
            };
          case 'CDS':
            return {
              bg: 'rgba(209, 250, 229, 0.62)',
              border: 'rgba(22, 163, 74, 0.52)',
              badge: '#14532D',
              text: '✓ CDS'
            };
          case 'FALTA':
            return {
              bg: 'rgba(254, 226, 226, 0.64)',
              border: 'rgba(239, 68, 68, 0.52)',
              badge: '#991B1B',
              text: '✗ FALTA'
            };
          case 'PERMISO':
            return {
              bg: 'rgba(254, 243, 199, 0.66)',
              border: 'rgba(245, 158, 11, 0.52)',
              badge: '#92400E',
              text: '✗ PERMISO'
            };
          case 'LICENCIA':
            return {
              bg: 'rgba(219, 234, 254, 0.66)',
              border: 'rgba(59, 130, 246, 0.52)',
              badge: '#1E40AF',
              text: '✗ LICENCIA'
            };
          default:
            return {
              bg: 'rgba(243, 232, 255, 0.66)',
              border: 'rgba(139, 92, 246, 0.52)',
              badge: '#6B21A8',
              text: cleanStatus
            };
        }
      }
    };

    return (
      <View style={styles.tabScrollContainer}>
        {/* 1. Tarjeta Resumen Anual idéntica a AsistenciaTab en TabScreens.kt (líneas 3601-3695) */}
        <TouchableOpacity
          dataSet={{ rbCard: '1' }}
          activeOpacity={isDecemberVotingWindow ? 0.85 : 1}
          disabled={!isDecemberVotingWindow}
          onPress={(e) => {
            if (!isDecemberVotingWindow || selectedAttendanceCycleView === 'current') return;
            triggerHaptic('light');
            triggerClickSpark(e);
            setAttendanceRenderLimit(20);
            setSelectedAttendanceCycleView('current');
          }}
          style={[
            styles.glassCard,
            {
              backgroundColor: glassSurfaceBg,
              borderColor:
                isDecemberVotingWindow && selectedAttendanceCycleView === 'current'
                  ? 'rgba(239, 68, 68, 0.55)'
                  : glassSurfaceBorder,
              borderRadius: 20,
              padding: 14,
              minHeight: 96,
              justifyContent: 'center',
              marginBottom: 12
            }
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
              <AttendanceCircle
                percentage={porcentaje}
                size={66}
                strokeWidth={6.5}
                isDarkMode={isDarkMode}
              />

              <View style={{ marginLeft: 12, flex: 1 }}>
                <Text
                  style={{
                    color: isDarkMode ? '#FFFFFF' : '#0F172A',
                    fontSize: 13.5,
                    fontWeight: '800'
                  }}
                  numberOfLines={1}
                >
                  Asistencia {currentCycleYear}
                </Text>
                <Text
                  style={{
                    color: isDarkMode ? 'rgba(255, 255, 255, 0.52)' : 'rgba(15, 23, 42, 0.52)',
                    fontSize: 8.5,
                    fontWeight: '900',
                    letterSpacing: 0.3,
                    marginTop: 2
                  }}
                  numberOfLines={1}
                >
                  RENDIMIENTO ANUAL EN CURSO
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={[
                  styles.v2MiniStatBox,
                  {
                    backgroundColor: isDarkMode
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(15, 23, 42, 0.04)',
                    borderWidth: 1,
                    borderColor: isDarkMode
                      ? 'rgba(255, 255, 255, 0.15)'
                      : 'rgba(15, 23, 42, 0.08)'
                  }
                ]}
              >
                <CountUp
                  to={obligatoriasAsistidas}
                  suffix={` de ${totalObligatorias}`}
                  style={{
                    color: isDarkMode ? '#FFFFFF' : '#0F172A',
                    fontSize: 11.5,
                    fontWeight: '900'
                  }}
                />
                <Text
                  style={{
                    color: isDarkMode ? 'rgba(255, 255, 255, 0.52)' : 'rgba(15, 23, 42, 0.52)',
                    fontSize: 8,
                    fontWeight: '900'
                  }}
                >
                  ASISTE
                </Text>
              </View>

              <View
                style={[
                  styles.v2MiniStatBox,
                  {
                    backgroundColor: isDarkMode
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(15, 23, 42, 0.04)',
                    borderWidth: 1,
                    borderColor: isDarkMode
                      ? 'rgba(255, 255, 255, 0.15)'
                      : 'rgba(15, 23, 42, 0.08)'
                  }
                ]}
              >
                <CountUp
                  to={totalAbonosAsiste}
                  style={{
                    color: isDarkMode ? '#FFFFFF' : '#0F172A',
                    fontSize: 11.5,
                    fontWeight: '900'
                  }}
                />
                <Text
                  style={{
                    color: isDarkMode ? 'rgba(255, 255, 255, 0.52)' : 'rgba(15, 23, 42, 0.52)',
                    fontSize: 8,
                    fontWeight: '900'
                  }}
                >
                  ABONOS
                </Text>
              </View>
            </View>
          </View>
        </TouchableOpacity>

        {/* Tarjeta Ciclo Anterior (Del 1 al 8 de Diciembre — período electoral institucional) */}
        {isDecemberVotingWindow ? (
          <TouchableOpacity
            dataSet={{ rbCard: '1' }}
            activeOpacity={0.85}
            onPress={(e) => {
              if (selectedAttendanceCycleView === 'previous') return;
              triggerHaptic('light');
              triggerClickSpark(e);
              setAttendanceRenderLimit(20);
              setSelectedAttendanceCycleView('previous');
            }}
            style={[
              styles.glassCard,
              {
                backgroundColor: glassSurfaceBg,
                borderColor:
                  selectedAttendanceCycleView === 'previous'
                    ? 'rgba(239, 68, 68, 0.55)'
                    : glassSurfaceBorder,
                borderRadius: 20,
                padding: 14,
                minHeight: 96,
                justifyContent: 'center',
                marginBottom: 12
              }
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                <AttendanceCircle
                  percentage={prevCycleStats.porcentaje}
                  size={66}
                  strokeWidth={6.5}
                  isDarkMode={isDarkMode}
                />
                <View style={{ marginLeft: 12, flex: 1 }}>
                  <Text
                    style={{
                      color: isDarkMode ? '#FFFFFF' : '#0F172A',
                      fontSize: 13,
                      fontWeight: '800'
                    }}
                  >
                    Ciclo Anterior ({currentCycleYear - 1})
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                    <View
                      style={{
                        backgroundColor: prevCycleStats.porcentaje >= 30 ? 'rgba(16, 185, 129, 0.18)' : 'rgba(239, 68, 68, 0.15)',
                        borderColor: prevCycleStats.porcentaje >= 30 ? (isDarkMode ? '#10B981' : '#15803D') : '#EF4444',
                        borderWidth: 1,
                        borderRadius: 4,
                        paddingHorizontal: 5,
                        paddingVertical: 2
                      }}
                    >
                      <Text
                        style={{
                          color: prevCycleStats.porcentaje >= 30 ? (isDarkMode ? '#10B981' : '#14532D') : '#DC2626',
                          fontSize: 8,
                          fontWeight: '800'
                        }}
                      >
                        {prevCycleStats.porcentaje >= 30 ? 'VOTA: SÍ' : 'VOTA: NO'}
                      </Text>
                    </View>
                    <View
                      style={{
                        backgroundColor: prevCycleStats.porcentaje >= 40 ? 'rgba(16, 185, 129, 0.18)' : 'rgba(239, 68, 68, 0.15)',
                        borderColor: prevCycleStats.porcentaje >= 40 ? (isDarkMode ? '#10B981' : '#15803D') : '#EF4444',
                        borderWidth: 1,
                        borderRadius: 4,
                        paddingHorizontal: 5,
                        paddingVertical: 2
                      }}
                    >
                      <Text
                        style={{
                          color: prevCycleStats.porcentaje >= 40 ? (isDarkMode ? '#10B981' : '#14532D') : '#DC2626',
                          fontSize: 8,
                          fontWeight: '800'
                        }}
                      >
                        {prevCycleStats.porcentaje >= 40 ? 'CARGO: SÍ' : 'CARGO: NO'}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View
                  style={[
                    styles.v2MiniStatBox,
                    {
                      backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.04)',
                      borderWidth: 1,
                      borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.15)' : 'rgba(15, 23, 42, 0.08)'
                    }
                  ]}
                >
                  <Text style={{ color: isDarkMode ? '#FFFFFF' : '#0F172A', fontSize: 11.5, fontWeight: '900' }}>
                    {prevCycleStats.obligatoriasAsistidas} de {prevCycleStats.totalObligatorias}
                  </Text>
                  <Text style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.52)' : 'rgba(15, 23, 42, 0.52)', fontSize: 8, fontWeight: '900' }}>
                    ASISTE
                  </Text>
                </View>
                <View
                  style={[
                    styles.v2MiniStatBox,
                    {
                      backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.04)',
                      borderWidth: 1,
                      borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.15)' : 'rgba(15, 23, 42, 0.08)'
                    }
                  ]}
                >
                  <Text style={{ color: isDarkMode ? '#FFFFFF' : '#0F172A', fontSize: 11.5, fontWeight: '900' }}>
                    {prevCycleStats.totalAbonosAsiste}
                  </Text>
                  <Text style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.52)' : 'rgba(15, 23, 42, 0.52)', fontSize: 8, fontWeight: '900' }}>
                    ABONOS
                  </Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>
        ) : null}

        {/* Encabezado HISTORIAL a la izquierda y Sincronizar arriba de Por aprobar a la derecha */}
        <View dataSet={{ rbItem: '1' }} style={styles.historialHeaderBlock}>
          <View style={styles.historialTopRow}>
            <Text style={[styles.historialTitle, { color: isDarkMode ? '#FFFFFF' : '#0F172A' }]}>
              {isDecemberVotingWindow ? `HISTORIAL ${activeHistoryCycleYear}` : 'HISTORIAL'}
            </Text>

            <TouchableOpacity
              style={[
                styles.sincronizarBtn,
                {
                  backgroundColor: isDarkMode ? 'rgba(239, 68, 68, 0.14)' : 'rgba(239, 68, 68, 0.10)',
                  borderColor: isDarkMode ? 'rgba(239, 68, 68, 0.34)' : 'rgba(220, 38, 38, 0.35)'
                }
              ]}
              onPress={(e) => {
                triggerHaptic('medium');
                triggerClickSpark(e, '#F87171');
                refreshAttendance();
              }}
              disabled={isAttendanceLoading}
              activeOpacity={0.75}
            >
              <RefreshCw size={12.5} color="#EF4444" style={{ marginRight: 5 }} />
              <Text style={styles.sincronizarText} numberOfLines={1}>
                {isAttendanceLoading ? 'Sincronizando...' : 'Sincronizar'}
              </Text>
            </TouchableOpacity>
          </View>

          <RubberSegment
            options={[
              { id: 'aprobados', label: 'Aprobados' },
              {
                id: 'por_aprobar',
                label: 'Por aprobar',
                badge: pendingApprovalHistory.length > 0 ? pendingApprovalHistory.length : null
              }
            ]}
            value={attendanceHistoryFilter}
            onChange={(nextId) => {
              triggerHaptic('medium');
              if (attendanceHistoryFilter !== nextId) {
                setAttendanceRenderLimit(20);
                setAttendanceHistoryFilter(nextId);
              }
            }}
            isDarkMode={isDarkMode}
            isPinkMode={isPinkMode}
            height={38}
            style={{ width: '100%' }}
          />
        </View>

        {displayedHistory.length === 0 ? (
          <View
            dataSet={{ rbCard: '1' }}
            style={[
              styles.glassCard,
              {
                backgroundColor: glassSurfaceBg,
                borderColor: glassSurfaceBorder,
                padding: 14,
                minHeight: 108,
                alignItems: 'center',
                justifyContent: 'center'
              }
            ]}
          >
            <BlurText
              text={
                attendanceHistoryFilter === 'por_aprobar'
                  ? 'No hay listas pendientes por aprobar en este momento.'
                  : 'No registra historial de asistencias aprobadas este año.'
              }
              style={{ color: '#64748B', fontSize: 13, fontWeight: '700', textAlign: 'center' }}
            />
          </View>
        ) : (
          <View style={styles.twoColGrid}>
            {displayedHistory.map((item, idx) => {
              const theme = getAttendanceCardTheme(item.userEstado || item.estado);
              const isAbono = isAbonoValue(item.userAbono, item.clave, item.tipo);
              const histRb = rbCardProps(idx + 1);

              return (
                <TouchableOpacity
                  key={item.id || idx}
                  dataSet={histRb.dataSet}
                  style={[
                    styles.v2HistoryCard,
                    {
                      backgroundColor: theme.bg,
                      borderColor: theme.border
                    },
                    histRb.webStyle
                  ]}
                  onPress={(e) => {
                    triggerHaptic('medium');
                    triggerClickSpark(e);
                    setSelectedAttendanceModal(item);
                  }}
                  activeOpacity={0.8}
                >
                  <View style={styles.v2HistoryTop}>
                    <Text
                      style={[
                        styles.v2CardClave,
                        { color: isDarkMode ? '#FFFFFF' : '#0F172A', flex: 1 }
                      ]}
                      numberOfLines={1}
                    >
                      {item.clave || 'CITACIÓN'}
                    </Text>
                    {isAbono ? (
                      <View style={styles.v2AbonoChip}>
                        <Text style={styles.v2AbonoText}>ABONO</Text>
                      </View>
                    ) : null}
                  </View>

                  <Text style={[styles.v2CardStatus, { color: theme.badge, marginTop: 4 }]}>
                    {theme.text}
                  </Text>

                  <Text
                    style={[
                      styles.v2CardDate,
                      {
                        color: isDarkMode ? '#94A3B8' : '#475569',
                        marginTop: 6
                      }
                    ]}
                    numberOfLines={1}
                  >
                    {cleanSheetPrefix(item.fecha)} {cleanSheetPrefix(item.hora)}
                  </Text>

                  <Text
                    style={[
                      styles.v2CardLugar,
                      { color: isDarkMode ? '#94A3B8' : '#475569', marginTop: 2 }
                    ]}
                    numberOfLines={1}
                  >
                    {item.lugar || '(Sin lugar)'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  // =========================================================================
  // 5. PESTAÑA DISPONIBLES / RECURSOS (Exclusiva Comandante idRadial == 1, Modo Admin y Operador CAD activo)
  // =========================================================================
  const renderDisponiblesTab = () => {
    if (!showDisponiblesTab) return null;

    const active09Count = displayedFirefighters.filter(
      (f) => String(f.estado || '').trim().toUpperCase() === '0-9'
    ).length;
    const specialStatusCount = displayedFirefighters.filter((f) =>
      ['PERMISO', 'LICENCIA', 'CDS', 'SUSPENDIDO'].includes(
        String(f.estado || '').trim().toUpperCase()
      )
    ).length;
    const out08Count = Math.max(
      0,
      displayedFirefighters.length - active09Count - specialStatusCount
    );

    const getFirefighterStatusStyle = (est) => {
      const s = String(est || '0-8').trim().toUpperCase();
      if (!isDarkMode) {
        switch (s) {
          case '0-9':
            return {
              color: '#14532D',
              bg: '#DCFCE7',
              border: 'rgba(22, 163, 74, 0.55)'
            };
          case 'PERMISO':
            return {
              color: '#9A3412',
              bg: '#FFEDD5',
              border: 'rgba(234, 88, 12, 0.50)'
            };
          case 'LICENCIA':
            return {
              color: '#075985',
              bg: '#E0F2FE',
              border: 'rgba(2, 132, 199, 0.50)'
            };
          case 'CDS':
            return {
              color: '#854D0E',
              bg: '#FEF9C3',
              border: 'rgba(202, 138, 4, 0.55)'
            };
          case 'SUSPENDIDO':
            return {
              color: '#6B21A8',
              bg: '#F3E8FF',
              border: 'rgba(147, 51, 234, 0.50)'
            };
          default:
            return {
              color: '#991B1B',
              bg: '#FEE2E2',
              border: 'rgba(220, 38, 38, 0.52)'
            };
        }
      }
      switch (s) {
        case '0-9':
          return {
            color: '#4ADE80',
            bg: isPinkMode ? 'rgba(6, 118, 60, 0.82)' : 'rgba(22, 101, 52, 0.50)',
            border: isPinkMode ? 'rgba(74, 222, 128, 0.65)' : 'rgba(74, 222, 128, 0.30)'
          };
        case 'PERMISO':
          return {
            color: '#FB923C',
            bg: 'rgba(154, 52, 18, 0.50)',
            border: 'rgba(251, 146, 60, 0.30)'
          };
        case 'LICENCIA':
          return {
            color: '#38BDF8',
            bg: 'rgba(7, 89, 133, 0.50)',
            border: 'rgba(56, 189, 248, 0.30)'
          };
        case 'CDS':
          return {
            color: '#FACC15',
            bg: 'rgba(133, 77, 14, 0.50)',
            border: 'rgba(250, 204, 21, 0.30)'
          };
        case 'SUSPENDIDO':
          return {
            color: '#C084FC',
            bg: 'rgba(107, 33, 168, 0.50)',
            border: 'rgba(192, 132, 252, 0.30)'
          };
        default:
          return {
            color: '#F87171',
            bg: 'rgba(127, 29, 29, 0.50)',
            border: 'rgba(248, 113, 113, 0.30)'
          };
      }
    };

    const handleOpenFullFleetMap = () => {
      triggerHaptic('medium');
      if (typeof ensureFullPersonalDirectoryLoaded === 'function') {
        ensureFullPersonalDirectoryLoaded();
      }
      setFocusedCommanderUnitRequest(null);
      setIsCommanderGpsModalOpen(true);
    };

    const handleTogglePersonalExpand = () => {
      triggerHaptic('medium');
      setIsPersonalExpanded((prev) => {
        const next = !prev;
        if (next) {
          setDisponiblesRenderLimit(24);
          if (typeof ensureFullPersonalDirectoryLoaded === 'function') {
            ensureFullPersonalDirectoryLoaded();
          }
        }
        return next;
      });
    };

    const mapCardRb = rbCardProps(0);
    const persCardRb = rbCardProps(2);

    return (
      <View style={styles.tabScrollContainer}>
        {/* 1. TARJETA PARA ABRIR MAPA DE UBICACIONES DE UNIDADES Y PERSONAL EN SERVICIO */}
        <TouchableOpacity
          dataSet={{ ...mapCardRb.dataSet, rbCascade: '1', rbPress: '1' }}
          activeOpacity={0.86}
          onPress={handleOpenFullFleetMap}
          style={[
            styles.glassCard,
            {
              backgroundColor: glassSurfaceBg,
              borderColor: glassSurfaceBorder,
              borderRadius: 20,
              padding: 14,
              marginBottom: 12
            },
            Platform.OS === 'web' ? { '--rb-cascade-delay': '0ms' } : null,
            mapCardRb.webStyle
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 6
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Satellite size={16} color="#38BDF8" />
              <Text
                style={{
                  color: isDarkMode ? '#FFFFFF' : '#0F172A',
                  fontSize: 13,
                  fontWeight: '900',
                  letterSpacing: 0.6,
                  flex: 1
                }}
                numberOfLines={1}
              >
                MAPA DE UBICACIONES
              </Text>
            </View>

            <View
              style={{
                backgroundColor: isDarkMode ? 'rgba(14, 165, 233, 0.20)' : '#E0F2FE',
                borderColor: isDarkMode ? 'rgba(56, 189, 248, 0.42)' : 'rgba(2, 132, 199, 0.45)',
                borderWidth: 1,
                borderRadius: 9,
                paddingHorizontal: 9,
                paddingVertical: 3.5,
                marginLeft: 8
              }}
            >
              <Text
                style={{
                  color: isDarkMode ? '#38BDF8' : '#0369A1',
                  fontSize: 10,
                  fontWeight: '900',
                  letterSpacing: 0.3
                }}
              >
                GPS EN VIVO
              </Text>
            </View>
          </View>

          <Text
            style={{
              color: isDarkMode ? '#94A3B8' : '#475569',
              fontSize: 11,
              fontWeight: '700',
              marginBottom: 11
            }}
            numberOfLines={2}
          >
            Ubicación en tiempo real de unidades y personal en servicio
          </Text>

          <View
            style={{
              width: '100%',
              height: 44,
              borderRadius: 12,
              backgroundColor: '#0284C7',
              borderWidth: 1,
              borderColor: '#7DD3FC',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7
            }}
          >
            <Navigation size={15} color="#FFFFFF" />
            <Text
              style={{
                color: '#FFFFFF',
                fontSize: 11,
                fontWeight: '900',
                letterSpacing: 0.5
              }}
            >
              VER UBICACIONES
            </Text>
          </View>
        </TouchableOpacity>

        {/* 2. TARJETA DESPLEGABLE DE UNIDADES (Sin botón VER UBICACIONES) */}
        {renderCommanderUnitsStatusPanel()}

        {/* 3. TARJETA DESPLEGABLE DE PERSONAL (Mismo comportamiento bajo demanda que UNIDADES) */}
        <View
          dataSet={{ ...persCardRb.dataSet, rbCascade: '1' }}
          style={[
            styles.glassCard,
            {
              backgroundColor: glassSurfaceBg,
              borderColor: glassSurfaceBorder,
              borderRadius: 20,
              padding: 14,
              marginBottom: 0
            },
            Platform.OS === 'web' ? { '--rb-cascade-delay': '90ms' } : null,
            persCardRb.webStyle
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.84}
            onPress={handleTogglePersonalExpand}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Users size={16} color={isDarkMode ? '#4ADE80' : '#15803D'} />
              <Text
                style={{
                  color: isDarkMode ? '#FFFFFF' : '#0F172A',
                  fontSize: 13,
                  fontWeight: '900',
                  letterSpacing: 0.6,
                  flex: 1
                }}
                numberOfLines={1}
              >
                PERSONAL
              </Text>
            </View>

            <View
              style={{
                backgroundColor: isDarkMode ? 'rgba(22, 101, 52, 0.40)' : '#DCFCE7',
                borderColor: isDarkMode ? 'rgba(74, 222, 128, 0.40)' : 'rgba(22, 163, 74, 0.58)',
                borderWidth: 1,
                borderRadius: 9,
                paddingHorizontal: 9,
                paddingVertical: 3.5,
                marginLeft: 8
              }}
            >
              {isPersonalRosterLoaded ? (
                <CountUp
                  to={active09Count}
                  suffix={`/${displayedFirefighters.length} DISP.`}
                  style={{
                    color: isDarkMode ? '#4ADE80' : '#14532D',
                    fontSize: 10.5,
                    fontWeight: '900'
                  }}
                />
              ) : (
                <Text
                  style={{
                    color: isDarkMode ? '#4ADE80' : '#14532D',
                    fontSize: 10,
                    fontWeight: '900',
                    letterSpacing: 0.3
                  }}
                >
                  DOTACIÓN
                </Text>
              )}
            </View>
          </TouchableOpacity>

          {isPersonalRosterLoaded ? (
            <ContextMeter
              groups={[
                { id: '09', count: active09Count, status: 'available', label: '0-9 Disp.' },
                ...(specialStatusCount > 0
                  ? [{ id: 'esp', count: specialStatusCount, status: 'warning', label: 'Permiso/Lic.' }]
                  : []),
                { id: '08', count: out08Count, status: 'out08', label: '0-8 F/S' }
              ]}
              showLabels
              isDarkMode={isDarkMode}
              isPinkMode={isPinkMode}
              style={{ marginBottom: 11 }}
            />
          ) : (
            <Text
              style={{
                color: isDarkMode ? '#94A3B8' : '#475569',
                fontSize: 11,
                fontWeight: '700',
                marginBottom: 11
              }}
            >
              Presione para cargar y ver el estado de todos los bomberos
            </Text>
          )}

          <TouchableOpacity
            dataSet={{ rbPress: '1' }}
            onPress={handleTogglePersonalExpand}
            activeOpacity={0.85}
            style={{
              width: '100%',
              height: 42,
              borderRadius: 12,
              backgroundColor: isDarkMode ? 'rgba(30, 41, 59, 0.92)' : '#F1F5F9',
              borderWidth: 1,
              borderColor: isDarkMode ? 'rgba(148, 163, 184, 0.35)' : '#CBD5E1',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7
            }}
          >
            <Users size={15} color={isDarkMode ? '#F8FAFC' : '#0F172A'} />
            <Text
              style={{
                color: isDarkMode ? '#F8FAFC' : '#0F172A',
                fontSize: 11,
                fontWeight: '900',
                letterSpacing: 0.5
              }}
            >
              {isPersonalExpanded ? 'MINIMIZAR PERSONAL' : 'VER PERSONAL'}
            </Text>
            {Platform.OS === 'web' ? (
              <span
                className="rb-chevron-rot"
                style={{ transform: isPersonalExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
              >
                <ChevronDown size={15} color="#94A3B8" />
              </span>
            ) : isPersonalExpanded ? (
              <ChevronUp size={15} color="#94A3B8" />
            ) : (
              <ChevronDown size={15} color="#94A3B8" />
            )}
          </TouchableOpacity>

          <SmoothCollapse open={isPersonalExpanded} durationMs={320}>
            <View
              style={{
                marginTop: 12,
                paddingTop: 10,
                borderTopWidth: 1,
                borderTopColor: isDarkMode ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.10)'
              }}
            >
              {/* Selector de Compañía Dinámico con RubberSegment (Oculto en Cuerpos de 1 sola compañía) */}
              {!isSingleCompanyInstitution && canViewAllCompanies ? (
                <View dataSet={{ rbItem: '1' }} style={{ marginBottom: 12 }}>
                  <RubberSegment
                    options={[
                      ...institutionCompaniesList.map((c) => ({
                        id: c.filterLabel,
                        label: c.filterLabel
                      })),
                      { id: 'TODAS', label: 'TODAS' }
                    ]}
                    value={selectedCompanyFilter}
                    onChange={(nextComp) => {
                      triggerHaptic('medium');
                      if (selectedCompanyFilter !== nextComp) {
                        setDisponiblesRenderLimit(24);
                        setSelectedCompanyFilter(nextComp);
                      }
                    }}
                    isDarkMode={isDarkMode}
                    isPinkMode={isPinkMode}
                    height={38}
                  />
                </View>
              ) : null}

              {isLoadingPersonalRoster && !isPersonalRosterLoaded ? (
                <View style={{ paddingVertical: 18, alignItems: 'center' }}>
                  <Text
                    style={{
                      color: isDarkMode ? '#CBD5E1' : '#475569',
                      fontSize: 11.5,
                      fontWeight: '800'
                    }}
                  >
                    Cargando listado de bomberos...
                  </Text>
                </View>
              ) : (
                <View style={styles.threeColGrid}>
                  {(displayedFirefighters.length > disponiblesRenderLimit
                    ? displayedFirefighters.slice(0, disponiblesRenderLimit)
                    : displayedFirefighters
                  ).map((bombero, idx) => {
                    const st = getFirefighterStatusStyle(bombero.estado);
                    const rawStatusText = String(bombero.estado || '0-8').trim().toUpperCase();
                    const radialText = String(bombero.idRadial || bombero.idRegistro || '—').trim();
                    const dispRb = rbCardProps(idx + 1);
                    const appVerInfo = resolvePersonnelAppVersionInfo(bombero, SENTINEL_ONE_VERSION);

                    return (
                      <TouchableOpacity
                        key={bombero.idRegistro || bombero.idRadial}
                        dataSet={{ ...dispRb.dataSet, rbCascade: '1', rbPress: '1' }}
                        style={[
                          styles.dispGridCard,
                          {
                            backgroundColor: gridGlassSurfaceBg,
                            borderColor: glassSurfaceBorder
                          },
                          Platform.OS === 'web'
                            ? { '--rb-cascade-delay': `${Math.min(idx, 14) * 18}ms` }
                            : null,
                          dispRb.webStyle
                        ]}
                        onPress={(e) => {
                          triggerHaptic('medium');
                          triggerClickSpark(e);
                          setSelectedBomberoModal(bombero);
                        }}
                        activeOpacity={0.78}
                      >
                        <View
                          style={[
                            styles.dispAvatarBox,
                            {
                              borderColor: st.border,
                              backgroundColor: st.bg
                            }
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              color: st.color,
                              fontSize: radialText.length >= 4 ? 12.5 : 15,
                              fontWeight: '900',
                              letterSpacing: 0.3,
                              textAlign: 'center'
                            }}
                          >
                            {radialText}
                          </Text>
                        </View>

                        <Text
                          style={[
                            styles.dispCardName,
                            { color: isDarkMode ? '#FFFFFF' : '#0F172A' }
                          ]}
                          numberOfLines={2}
                        >
                          {bombero.nombre || bombero.nombreBombero}
                        </Text>

                        <Text style={styles.dispCardCargo} numberOfLines={1}>
                          {bombero.cargo || 'Bombero'}
                        </Text>

                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 8,
                            fontWeight: '800',
                            marginTop: 2,
                            color: !appVerInfo.hasApp
                              ? '#64748B'
                              : appVerInfo.isLatest
                                ? isDarkMode
                                  ? '#34D399'
                                  : '#15803D'
                                : isDarkMode
                                  ? '#FBBF24'
                                  : '#B45309'
                          }}
                        >
                          {appVerInfo.shortBadgeText}
                        </Text>

                        <View
                          style={[
                            styles.dispStatusBadge,
                            { backgroundColor: st.bg, borderColor: st.border }
                          ]}
                        >
                          <Text style={[styles.dispStatusBadgeText, { color: st.color }]}>
                            {rawStatusText}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          </SmoothCollapse>
        </View>
      </View>
    );
  };

  const userPhotoUri = getPhotoUri(user?.foto);
  const topCardColors = getTopStatusCardColors();
  const topHeaderPrimaryText = isDarkMode ? '#FFFFFF' : '#0F172A';
  const topHeaderSecondaryText = isDarkMode ? 'rgba(255, 255, 255, 0.70)' : 'rgba(15, 23, 42, 0.70)';
  const institutionFullName = formatCanonicalInstitutionTitle(
    comuna || nombreMostrar || clientName || 'INSTITUCIÓN',
    { tipoInstitucion: effectiveTipoInstitucion }
  ).toUpperCase();

  const hasFloatingFabOnCurrentTab = Boolean(
    (currentTab === 'ordenes' && canPublishOrders) ||
      (currentTab === 'alertas' && canPublishAlerts)
  );
  const effectiveScrollBottomPadding = hasFloatingFabOnCurrentTab
    ? bottomBarReservedHeight + 52
    : bottomBarReservedHeight + 10;
  const canScrollCurrentTab =
    scrollViewportHeight <= 0 || tabInnerHeight <= 0
      ? true
      : headerContentOffset + tabInnerHeight + effectiveScrollBottomPadding >
        scrollViewportHeight + 6;

  useEffect(() => {
    if (!canScrollCurrentTab && scrollBodyRef.current?.scrollTo) {
      scrollBodyRef.current.scrollTo({ y: 0, animated: false });
    }
  }, [canScrollCurrentTab, currentTab]);

  return (
    <View
      style={styles.mainContainer}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* ===================================================================== */}
      {/* FONDO ANIMADO CON CENIZAS VOLANDO (SentinelBackground en App.js)      */}
      {/* + MARCA DE AGUA INSTITUCIONAL EN AMBOS MODOS (OSCURO Y CLARO)         */}
      {/* ===================================================================== */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {logoUrl ? (
          <Image
            source={{ uri: logoUrl }}
            style={[
              styles.institutionalWatermark,
              { opacity: isDarkMode ? 0.18 : 0.14 }
            ]}
            resizeMode="contain"
          />
        ) : null}
      </View>

      {/* ===================================================================== */}
      {/* CORTINA DE BLUR PROGRESIVO SUPERIOR + CABECERA FLOTANTE LIQUID GLASS  */}
      {/* ===================================================================== */}
      {!fullscreenDispatchId ? (
        <ProgressiveBlurEdge
          direction="top"
          height={Math.max(216, headerContentOffset - 16)}
          isDarkMode={isDarkMode}
          isPinkMode={isPinkMode}
          maxBlurPx={15}
          tintAlpha={isDarkMode ? 0.56 : 0.64}
          zIndex={32}
        />
      ) : null}

      <View
        style={styles.fixedHeaderSection}
        onLayout={(e) => {
          const lay = e?.nativeEvent?.layout;
          if (lay && typeof lay.height === 'number' && lay.height > 120) {
            const topY =
              typeof lay.y === 'number' && lay.y > 0
                ? lay.y
                : Platform.OS === 'ios'
                  ? 44
                  : 42;
            const nextOffset = Math.ceil(topY + lay.height + 14);
            if (Math.abs(nextOffset - headerContentOffset) > 2) {
              setHeaderContentOffset(nextOffset);
            }
          }
        }}
      >
        {/* Botón de 3 líneas (Menú lateral izquierdo) al costado izquierdo + Logo SENTINEL ONE centrado */}
        <View style={styles.v2BrandHeader}>
          <TouchableOpacity
            ref={tourProfileRef}
            collapsable={false}
            dataSet={{ rbPress: '1', sentinelNoTabSwipe: '1' }}
            style={[
              styles.v2HamburgerBtn,
              {
                backgroundColor: isPinkMode
                  ? 'rgba(58, 12, 42, 0.72)'
                  : isDarkMode
                    ? 'rgba(15, 23, 42, 0.68)'
                    : 'rgba(255, 255, 255, 0.82)',
                borderColor: isPinkMode
                  ? 'rgba(244, 114, 182, 0.42)'
                  : isDarkMode
                    ? 'rgba(255, 255, 255, 0.18)'
                    : 'rgba(15, 23, 42, 0.14)'
              }
            ]}
            onPress={(e) => {
              triggerHaptic('medium');
              triggerClickSpark(e);
              setProfileDrawerVisible(true);
            }}
            activeOpacity={0.78}
          >
            <Menu size={21} color={topHeaderPrimaryText} strokeWidth={2.5} />
          </TouchableOpacity>

          <Image
            source={
              isDarkMode
                ? require('../../assets/SENTINEL_ONE.png')
                : require('../../assets/SENTINEL_ONE_LIGHT.png')
            }
            style={styles.v2BrandLogoImage}
            resizeMode="contain"
          />
        </View>

        {/* Tarjeta de Estado Superior V2 */}
        <View
          dataSet={{ rbCard: '1' }}
          style={[
            styles.topProfileCard,
            {
              backgroundColor: topCardColors.bg,
              borderColor: topCardColors.border
            }
          ]}
        >
          {/* Nombre del Cuerpo de Bomberos en una sola línea (12sp, Black) */}
          <BlurText
            text={institutionFullName}
            style={[
              styles.cuerpoSingleLineTitle,
              { color: isDarkMode ? 'rgba(255, 255, 255, 0.90)' : 'rgba(15, 23, 42, 0.90)' }
            ]}
            numberOfLines={1}
          />

          <View style={styles.profileRow}>
            {/* Foto + Nombre + Cargo (Solo informativo; la barra lateral se abre exclusivamente con el botón de 3 líneas superior izquierdo) */}
            <View style={styles.profileRowLeft}>
              <View
                style={[
                  styles.shieldAvatarContainer,
                  {
                    borderColor: isDarkMode
                      ? 'rgba(255, 255, 255, 0.30)'
                      : 'rgba(15, 23, 42, 0.20)'
                  }
                ]}
              >
                <CachedAvatarImage
                  uri={userPhotoUri}
                  fallbackUri={logoUrl}
                  style={styles.shieldAvatar}
                />
              </View>

              <View style={styles.profileInfo}>
                <Text
                  style={[styles.profileName, { color: topHeaderPrimaryText }]}
                  numberOfLines={1}
                >
                  {formatFirefighterName(user?.nombreBombero || user?.nombre || 'BOMBERO')}
                </Text>
                <Text
                  style={[styles.profileRank, { color: topHeaderSecondaryText }]}
                  numberOfLines={1}
                >
                  {effectiveTipoInstitucion !== 'BOMBEROS' && !String(user?.idRadial ?? '').trim()
                    ? user?.cargo || 'Funcionario'
                    : `${user?.idRadial || '1'} - ${user?.cargo || 'Voluntario'}`}
                </Text>
              </View>
            </View>
          </View>

          {/* Divisor horizontal + Fila inferior con Título de Pestaña a la izquierda y Botones 09/08 a la derecha */}
          <View
            style={[
              styles.topCardDivider,
              {
                backgroundColor: isDarkMode
                  ? 'rgba(255, 255, 255, 0.15)'
                  : 'rgba(15, 23, 42, 0.12)'
              }
            ]}
          />

          <View style={styles.sectionFooterRow}>
            {renderTabHeaderTitle(currentTab)}

            {oneModulesCfg.estados0809 !== false ? (
            <View ref={tourStatusRef} collapsable={false} style={styles.footerStatusRight}>
              {isRestrictedStatus && !(isRemovableRestrictedStatus && unlockRestrictedToggle) ? (
                isRemovableRestrictedStatus ? (
                  <TouchableOpacity
                    style={[
                      styles.restrictedStatusPill,
                      {
                        backgroundColor:
                          userEstado === 'PERMISO'
                            ? '#FF9500'
                            : userEstado === 'LICENCIA'
                              ? '#34A8DF'
                              : '#D1A100'
                      }
                    ]}
                    onPress={() => {
                      const now = Date.now();
                      const delta = now - lastRestrictedTapTsRef.current;
                      if (delta >= 40 && delta <= 480) {
                        lastRestrictedTapTsRef.current = 0;
                        triggerHaptic('heavy');
                        setUnlockRestrictedToggle(true);
                        if (unlockRestrictedTimerRef.current) {
                          clearTimeout(unlockRestrictedTimerRef.current);
                        }
                        unlockRestrictedTimerRef.current = setTimeout(() => {
                          setUnlockRestrictedToggle(false);
                          unlockRestrictedTimerRef.current = null;
                        }, 10000);
                      } else {
                        lastRestrictedTapTsRef.current = now;
                        triggerHaptic('medium');
                      }
                    }}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.restrictedStatusPillText}>{userEstado}</Text>
                  </TouchableOpacity>
                ) : (
                  <View
                    style={[
                      styles.restrictedStatusPill,
                      {
                        backgroundColor: '#8E24AA'
                      }
                    ]}
                  >
                    <Text style={styles.restrictedStatusPillText}>{userEstado}</Text>
                  </View>
                )
              ) : (
                <RubberSegment
                  options={[
                    {
                      id: '0-9',
                      label: '09',
                      activeColor: isDarkMode ? '#00B050' : '#15803D',
                      idleColor: isDarkMode ? '#4ADE80' : '#14532D',
                      sparkColor: '#34D399'
                    },
                    {
                      id: '0-8',
                      label: '08',
                      activeColor: '#FF3B30',
                      idleColor: '#F87171',
                      sparkColor: '#F87171'
                    }
                  ]}
                  value={is09 ? '0-9' : '0-8'}
                  disabled={inService}
                  onChange={(nextStatus) => {
                    if (inService) return;
                    triggerHaptic('medium');
                    if (unlockRestrictedTimerRef.current) {
                      clearTimeout(unlockRestrictedTimerRef.current);
                      unlockRestrictedTimerRef.current = null;
                    }
                    setUnlockRestrictedToggle(false);
                    updateStatus(nextStatus);
                  }}
                  isDarkMode={isDarkMode}
                  isPinkMode={isPinkMode}
                  height={40}
                  borderRadius={13}
                  fontSize={14.5}
                  inset={2}
                  style={{ width: 118 }}
                />
              )}
            </View>
            ) : null}
          </View>
        </View>
      </View>

      {/* Cuerpo desplazable de borde a borde: las tarjetas inician exactamente debajo de la tarjeta de estado y solo permite hacer scroll cuando realmente hay contenido más allá de la pantalla */}
      <View
        style={styles.scrollBodyViewport}
        onLayout={(e) => {
          const h = e?.nativeEvent?.layout?.height;
          if (typeof h === 'number' && h > 200 && Math.abs(h - scrollViewportHeight) > 1) {
            setScrollViewportHeight(Math.round(h));
          }
        }}
      >
        <View
          ref={tourActivityRef}
          collapsable={false}
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: headerContentOffset,
            left: 14,
            right: 14,
            height: 176
          }}
        />
        <ScrollView
          ref={scrollBodyRef}
          scrollEnabled={canScrollCurrentTab}
          bounces={canScrollCurrentTab}
          alwaysBounceVertical={false}
          overScrollMode={canScrollCurrentTab ? 'auto' : 'never'}
          style={[
            styles.scrollBody,
            Platform.OS === 'web'
              ? {
                  overflowY: canScrollCurrentTab ? 'auto' : 'hidden',
                  overscrollBehaviorY: 'none'
                }
              : null
          ]}
          contentContainerStyle={[
            styles.scrollBodyContent,
            {
              paddingTop: headerContentOffset,
              paddingBottom: effectiveScrollBottomPadding
            }
          ]}
          showsVerticalScrollIndicator={false}
          onScroll={handleMainScroll}
          scrollEventThrottle={64}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {Platform.OS === 'web' ? (
            <View
              dataSet={{ rbStage: rbStageToken }}
              style={{ zIndex: 2 }}
              onLayout={(e) => {
                const h = e?.nativeEvent?.layout?.height;
                if (typeof h === 'number' && Math.abs(h - tabInnerHeight) > 1) {
                  setTabInnerHeight(Math.round(h));
                }
              }}
            >
              {currentTab === 'actividad' && renderActividadTab()}
              {currentTab === 'ordenes' && renderOrdenesTab()}
              {currentTab === 'alertas' && renderAlertasTab()}
              {currentTab === 'sci' && renderSciTab()}
              {currentTab === 'asistencia' && renderAsistenciaTab()}
              {currentTab === 'disponibles' && renderDisponiblesTab()}
            </View>
          ) : (
            <Animated.View
              onLayout={(e) => {
                const h = e?.nativeEvent?.layout?.height;
                if (typeof h === 'number' && Math.abs(h - tabInnerHeight) > 1) {
                  setTabInnerHeight(Math.round(h));
                }
              }}
              style={[
                {
                  opacity: tabFadeAnim,
                  zIndex: 2
                },
                isTabAnimating ? { transform: [{ translateX: tabSlideAnim }] } : null
              ]}
            >
              {currentTab === 'actividad' && renderActividadTab()}
              {currentTab === 'ordenes' && renderOrdenesTab()}
              {currentTab === 'alertas' && renderAlertasTab()}
              {currentTab === 'sci' && renderSciTab()}
              {currentTab === 'asistencia' && renderAsistenciaTab()}
              {currentTab === 'disponibles' && renderDisponiblesTab()}
            </Animated.View>
          )}
        </ScrollView>
      </View>

      {/* Botón Flotante Circular (+) en Órdenes y Alertas (TabScreens.kt líneas 539-554 y 775-792) */}
      {currentTab === 'ordenes' && canPublishOrders ? (
        <TouchableOpacity
          style={styles.fabRedCircle}
          onPress={() => {
            triggerHaptic('medium');
            setEditingAlertOrderItem(null);
            setCreateModalMode('orden');
          }}
          activeOpacity={0.85}
        >
          <Plus size={24} color="#FFFFFF" />
        </TouchableOpacity>
      ) : null}

      {currentTab === 'alertas' && canPublishAlerts ? (
        <TouchableOpacity
          style={styles.fabRedCircle}
          onPress={() => {
            triggerHaptic('medium');
            setEditingAlertOrderItem(null);
            setCreateModalMode('alerta');
          }}
          activeOpacity={0.85}
        >
          <Plus size={24} color="#FFFFFF" />
        </TouchableOpacity>
      ) : null}

      {/* PANTALLA LATERAL IZQUIERDA (DRAWER OFICIAL V2) */}
      <ProfileDrawer
        visible={profileDrawerVisible}
        onClose={() => setProfileDrawerVisible(false)}
        onOpenSentinelMed={() => setSentinelMedModalVisible(true)}
        onLogout={onLogout}
        autoConfigBtnRef={autoConfigDrawerBtnRef}
        highlightAutoConfigGuide={whatsNewGuidePhase === 'DRAWER_SPOTLIGHT'}
        forceOpenAutoConfigTick={forceOpenAutoConfigTick}
        onAutoConfigModalOpenChange={(isOpen) => {
          if (isOpen && whatsNewGuidePhase === 'DRAWER_SPOTLIGHT') {
            setWhatsNewGuidePhase('EXPLAIN_MODAL');
          }
        }}
        onRequestAutoConfigHelp={() => {
          if (!hasActiveEmergencyForWhatsNew) {
            setWhatsNewGuidePhase('EXPLAIN_IMMEDIATE');
          }
        }}
      />

      {/* SISTEMA SENTINEL MED INTEGRADO DENTRO DE SENTINEL ONE (ANDROID + iOS) */}
      <SentinelMedEmbeddedModal
        visible={sentinelMedModalVisible}
        onClose={() => setSentinelMedModalVisible(false)}
      />

      {/* SISTEMA SENTINEL SCI INTEGRADO DENTRO DE SENTINEL ONE (ANDROID + iOS) */}
      <SentinelSciEmbeddedModal
        visible={sentinelSciModalVisible}
        serviceId={sentinelSciServiceId}
        onClose={() => setSentinelSciModalVisible(false)}
      />

      {/* MODAL GPS DE UNIDADES Y PERSONAL EN SERVICIO (EXCLUSIVO COMANDANTE, MODO ADMIN Y OPERADOR CAD) */}
      {showDisponiblesTab ? (
        <CommanderTacticalNavMap
          visible={Boolean(showDisponiblesTab && isCommanderGpsModalOpen)}
          onClose={() => setIsCommanderGpsModalOpen(false)}
          fleetList={commanderFleetList}
          activeDispatches={commanderActiveDispatches}
          openBitacorasList={openBitacorasList}
          firefightersList={allFirefighters}
          cuartelLat={cuartelLat}
          cuartelLng={cuartelLng}
          cuarteles={cuarteles}
          institutionCompaniesList={institutionCompaniesList}
          isDarkMode={isDarkMode}
          focusedUnitRequest={focusedCommanderUnitRequest}
        />
      ) : null}

      {/* MODAL DETALLE DE BOMBERO (EXCLUSIVO COMANDANTE, MODO ADMIN Y OPERADOR CAD) */}
      <FirefighterModal
        visible={Boolean(showDisponiblesTab && activeSelectedBomberoModal)}
        bombero={showDisponiblesTab ? activeSelectedBomberoModal : null}
        onClose={() => setSelectedBomberoModal(null)}
      />

      {/* MODAL DETALLE DE ASISTENCIA (ASISTENCIA) */}
      <AttendanceDetailModal
        visible={Boolean(selectedAttendanceModal)}
        item={selectedAttendanceModal}
        onClose={() => setSelectedAttendanceModal(null)}
      />

      {/* MODAL DE ORDEN DEL DÍA O ALERTA FIRMADA */}
      <OrdenDetailModal
        visible={Boolean(selectedOrdenModal)}
        orden={selectedOrdenModal}
        canEdit={Boolean(
          selectedOrdenModal &&
            (selectedOrdenModal.isAlertaComunicado
              ? canUserEditAlert(selectedOrdenModal)
              : canUserEditOrder(selectedOrdenModal))
        )}
        onEdit={() => {
          if (!selectedOrdenModal) return;
          if (selectedOrdenModal.isAlertaComunicado) {
            handleStartEditAlerta(selectedOrdenModal);
          } else {
            handleStartEditOrden(selectedOrdenModal);
          }
        }}
        canSeeViewers={canSeeWhoViewed}
        viewersCount={
          selectedOrdenModal
            ? extractAlertViewersList(selectedOrdenModal, firefightersList).length
            : 0
        }
        onShowViewers={() => {
          if (selectedOrdenModal) {
            setVistosModalItem(selectedOrdenModal);
          }
        }}
        onClose={() => setSelectedOrdenModal(null)}
      />

      {/* MODAL QUIÉNES VIERON (EXCLUSIVO COMANDANCIA Y MODO ADMIN) */}
      <VistosAlertOrderModal
        visible={Boolean(vistosModalItem)}
        item={vistosModalItem}
        onClose={() => setVistosModalItem(null)}
      />

      {/* MODAL DE CHAT OPERACIONAL EN VIVO */}
      <ChatModal
        visible={chatModalVisible}
        onClose={() => setChatModalVisible(false)}
      />

      {/* MODAL DE CREACIÓN / EDICIÓN DE ORDEN DEL DÍA O ALERTA */}
      <CreateAlertOrderModal
        visible={Boolean(createModalMode)}
        mode={createModalMode || 'orden'}
        editingItem={editingAlertOrderItem}
        onClose={() => {
          setCreateModalMode(null);
          setEditingAlertOrderItem(null);
        }}
      />

      {/* ===================================================================== */}
      {/* CORTINA DE BLUR PROGRESIVO INFERIOR + BARRA DE NAVEGACIÓN LIQUID GLASS */}
      {/* ===================================================================== */}
      {!fullscreenDispatchId ? (
        <ProgressiveBlurEdge
          direction="bottom"
          height={122}
          isDarkMode={isDarkMode}
          isPinkMode={isPinkMode}
          maxBlurPx={16}
          tintAlpha={0.80}
          zIndex={42}
        />
      ) : null}
      <View
        style={styles.v2BottomBarContainer}
        onLayout={(e) => {
          const lay = e?.nativeEvent?.layout;
          if (lay && typeof lay.height === 'number' && lay.height > 40) {
            const bottomOffset = Platform.OS === 'ios' ? 14 : 18;
            const nextReserved = Math.ceil(lay.height + bottomOffset);
            if (Math.abs(nextReserved - bottomBarReservedHeight) > 1) {
              setBottomBarReservedHeight(nextReserved);
            }
          }
        }}
      >
        <View
          ref={tourBottomBarRef}
          collapsable={false}
          dataSet={{ rbTheme: '1' }}
          style={[
            styles.v2BottomBar,
            {
              backgroundColor: isPinkMode
                ? 'rgba(46, 8, 34, 0.68)'
                : isDarkMode
                  ? 'rgba(12, 16, 28, 0.62)'
                  : 'rgba(255, 255, 255, 0.68)',
              borderColor: isPinkMode
                ? 'rgba(244, 114, 182, 0.44)'
                : isDarkMode
                  ? 'rgba(248, 113, 113, 0.30)'
                  : 'rgba(15, 23, 42, 0.12)',
              ...(Platform.OS === 'web'
                ? {
                    boxShadow: isDarkMode
                      ? '0 14px 34px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.15)'
                      : '0 12px 28px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.85)'
                  }
                : {})
            }
          ]}
        >
          {/* Píldora Elástica Deslizante (Rubber / Card Nav) detrás de la pestaña activa */}
          {Platform.OS === 'web'
            ? (() => {
                const activeNavIdx = Math.max(0, visibleTabs.indexOf(currentTab));
                const tabCount = Math.max(1, visibleTabs.length);
                const navAccent =
                  currentTab === 'sci'
                    ? 'linear-gradient(135deg, #0284C7 0%, #0369A1 100%)'
                    : isPinkMode
                      ? 'linear-gradient(135deg, #EC4899 0%, #DB2777 100%)'
                      : 'linear-gradient(135deg, #EF4444 0%, #DC2626 100%)';
                const navBorder =
                  currentTab === 'sci'
                    ? 'rgba(125, 211, 252, 0.55)'
                    : isPinkMode
                      ? 'rgba(251, 207, 232, 0.55)'
                      : 'rgba(254, 202, 202, 0.45)';
                const navShadow =
                  currentTab === 'sci'
                    ? '0 4px 16px rgba(14, 165, 233, 0.42)'
                    : isPinkMode
                      ? '0 4px 16px rgba(236, 72, 153, 0.44)'
                      : '0 4px 16px rgba(239, 68, 68, 0.46)';
                return (
                  <div
                    style={{
                      position: 'absolute',
                      top: 6,
                      bottom: 6,
                      left: `calc(${(activeNavIdx * 100) / tabCount}% + 5px)`,
                      width: `calc(${100 / tabCount}% - 10px)`,
                      transition: 'left 340ms cubic-bezier(0.34, 1.42, 0.64, 1)',
                      pointerEvents: 'none',
                      zIndex: 0
                    }}
                  >
                    <div
                      key={`bnav-pill-${bottomNavStretchTick}`}
                      className={bottomNavStretchTick > 0 ? 'rb-rubber-stretch' : undefined}
                      style={{
                        width: '100%',
                        height: '100%',
                        borderRadius: 18,
                        background: navAccent,
                        border: `1px solid ${navBorder}`,
                        boxShadow: navShadow
                      }}
                    />
                  </div>
                );
              })()
            : null}

          {/* 1. Actividad / Despacho */}
          <TouchableOpacity
            style={styles.v2TabTouchArea}
            onPress={() => {
              triggerHaptic('medium');
              switchTabAnimated('actividad');
            }}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.v2TabPill,
                currentTab === 'actividad' && styles.v2TabPillActive
              ]}
            >
              <Flame
                size={20}
                color={
                  currentTab === 'actividad'
                    ? '#FFFFFF'
                    : isDarkMode
                      ? '#E2E8F0'
                      : '#334155'
                }
                fill={currentTab === 'actividad' ? '#FFFFFF' : 'transparent'}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.v2TabLabel,
                  {
                    color:
                      currentTab === 'actividad'
                        ? '#FFFFFF'
                        : isDarkMode
                          ? '#E2E8F0'
                          : '#334155',
                    fontWeight: currentTab === 'actividad' ? '900' : '700'
                  }
                ]}
              >
                Despachos
              </Text>
            </View>
          </TouchableOpacity>

          {/* 2. Órdenes */}
          {showOrdenesTab ? (
          <TouchableOpacity
            style={styles.v2TabTouchArea}
            onPress={() => {
              triggerHaptic('medium');
              switchTabAnimated('ordenes');
            }}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.v2TabPill,
                currentTab === 'ordenes' && styles.v2TabPillActive
              ]}
            >
              <View style={{ position: 'relative' }}>
                <FileText
                  size={20}
                  color={
                    currentTab === 'ordenes'
                      ? '#FFFFFF'
                      : isDarkMode
                        ? '#E2E8F0'
                        : '#334155'
                  }
                />
                {unreadOrdersCount > 0 ? (
                  <View
                    style={[
                      styles.tabBadgeDot,
                      { borderColor: isDarkMode ? '#0F172A' : '#FFFFFF' }
                    ]}
                  >
                    <Text style={styles.tabBadgeText}>
                      {unreadOrdersCount > 99 ? '99+' : unreadOrdersCount}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={[
                  styles.v2TabLabel,
                  {
                    color:
                      currentTab === 'ordenes'
                        ? '#FFFFFF'
                        : isDarkMode
                          ? '#E2E8F0'
                          : '#334155',
                    fontWeight: currentTab === 'ordenes' ? '900' : '700'
                  }
                ]}
              >
                Órdenes
              </Text>
            </View>
          </TouchableOpacity>
          ) : null}

          {/* 3. Alertas */}
          {showAlertasTab ? (
          <TouchableOpacity
            style={styles.v2TabTouchArea}
            onPress={() => {
              triggerHaptic('medium');
              switchTabAnimated('alertas');
            }}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.v2TabPill,
                currentTab === 'alertas' && styles.v2TabPillActive
              ]}
            >
              <BellToggle
                active={currentTab === 'alertas'}
                unreadCount={unreadAlertsCount}
                activeColor="#FFFFFF"
                idleColor={isDarkMode ? '#E2E8F0' : '#334155'}
                badgeBorderColor={isDarkMode ? '#0F172A' : '#FFFFFF'}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.v2TabLabel,
                  {
                    color:
                      currentTab === 'alertas'
                        ? '#FFFFFF'
                        : isDarkMode
                          ? '#E2E8F0'
                          : '#334155',
                    fontWeight: currentTab === 'alertas' ? '900' : '700'
                  }
                ]}
              >
                Alertas
              </Text>
            </View>
          </TouchableOpacity>
          ) : null}

          {/* 3B. SCI (Exclusivo Comandante idRadial == "1" y solo cuando hay un SCI activo) */}
          {showSciTab ? (
            <TouchableOpacity
              style={styles.v2TabTouchArea}
              onPress={() => {
                triggerHaptic('medium');
                markSciAsRead();
                switchTabAnimated('sci');
              }}
              activeOpacity={0.8}
            >
              <View
                style={[
                  styles.v2TabPill,
                  currentTab === 'sci' && styles.v2TabPillActive
                ]}
              >
                <View style={{ position: 'relative' }}>
                  <Satellite
                    size={20}
                    color={currentTab === 'sci' ? '#FFFFFF' : '#38BDF8'}
                  />
                  {sciUnreadCount > 0 ? (
                    <View
                      style={[
                        styles.tabBadgeDot,
                        { borderColor: isDarkMode ? '#0F172A' : '#FFFFFF' }
                      ]}
                    >
                      <Text style={styles.tabBadgeText}>
                        {sciUnreadCount > 99 ? '99+' : sciUnreadCount}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.v2TabLabel,
                    currentTab === 'sci'
                      ? { color: '#FFFFFF', fontWeight: '900' }
                      : { color: '#38BDF8', fontWeight: '800' }
                  ]}
                >
                  Apoyo SCI
                </Text>
              </View>
            </TouchableOpacity>
          ) : null}

          {/* 4. Asistencia */}
          {showAsistenciaTab ? (
          <TouchableOpacity
            style={styles.v2TabTouchArea}
            onPress={() => {
              triggerHaptic('medium');
              switchTabAnimated('asistencia');
            }}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.v2TabPill,
                currentTab === 'asistencia' && styles.v2TabPillActive
              ]}
            >
              <Calendar
                size={20}
                color={
                  currentTab === 'asistencia'
                    ? '#FFFFFF'
                    : isDarkMode
                      ? '#E2E8F0'
                      : '#334155'
                }
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.v2TabLabel,
                  {
                    color:
                      currentTab === 'asistencia'
                        ? '#FFFFFF'
                        : isDarkMode
                          ? '#E2E8F0'
                          : '#334155',
                    fontWeight: currentTab === 'asistencia' ? '900' : '700'
                  }
                ]}
              >
                Asistencia
              </Text>
            </View>
          </TouchableOpacity>
          ) : null}

          {/* 5. Disponibles (Visible cuando es Comandante idRadial == 1 o Central Activa) */}
          {showDisponiblesTab ? (
            <TouchableOpacity
              style={styles.v2TabTouchArea}
              onPress={() => {
                triggerHaptic('medium');
                switchTabAnimated('disponibles');
              }}
              activeOpacity={0.8}
            >
              <View
                style={[
                  styles.v2TabPill,
                  currentTab === 'disponibles' && styles.v2TabPillActive
                ]}
              >
                <Users
                  size={20}
                  color={
                    currentTab === 'disponibles'
                      ? '#FFFFFF'
                      : isDarkMode
                        ? '#E2E8F0'
                        : '#334155'
                  }
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.v2TabLabel,
                    {
                      color:
                        currentTab === 'disponibles'
                          ? '#FFFFFF'
                          : isDarkMode
                            ? '#E2E8F0'
                            : '#334155',
                      fontWeight: currentTab === 'disponibles' ? '900' : '700'
                    }
                  ]}
                >
                  Recursos
                </Text>
              </View>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* ===================================================================== */}
      {/* ALERTA CRÍTICA DE EVACUACIÓN INMEDIATA (SOLO PERSONAL EN INCIDENTE)   */}
      {/* ===================================================================== */}
      {activeEvacuationAlert && !isAirplaneMode && !isMeCentralOperator ? (
        <View
          style={{
            position: 'absolute',
            top: Platform.OS === 'ios' ? 46 : 42,
            left: 12,
            right: 12,
            zIndex: 9800,
            backgroundColor: '#7F1D1D',
            borderRadius: 18,
            borderWidth: 2.5,
            borderColor: '#FDE047',
            padding: 14,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 10 },
            shadowOpacity: 0.75,
            shadowRadius: 16,
            elevation: 20
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={{ color: '#FDE047', fontSize: 15, fontWeight: '900', letterSpacing: 0.5 }}>
              🚨 ¡EVACUACIÓN INMEDIATA!
            </Text>
            <Text style={{ color: '#FECACA', fontSize: 11, fontWeight: '800' }}>
              {activeEvacuationAlert.clave || 'SCI'}
            </Text>
          </View>
          <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800', lineHeight: 18, marginBottom: 8 }}>
            {activeEvacuationAlert.instrucciones || 'ABANDONAR ZONA DE RIESGO DE INMEDIATO Y DIRIGIRSE AL PUNTO DE EVACUACIÓN'}
          </Text>
          {Number.isFinite(Number(activeEvacuationAlert.lat)) &&
          Number.isFinite(Number(activeEvacuationAlert.lng)) &&
          Math.abs(Number(activeEvacuationAlert.lat)) > 0.0001 ? (
            <Text style={{ color: '#A7F3D0', fontSize: 11.5, fontWeight: '700', marginBottom: 10 }}>
              🛡️ Punto Seguro: {Number(activeEvacuationAlert.lat).toFixed(5)}, {Number(activeEvacuationAlert.lng).toFixed(5)}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {Number.isFinite(Number(activeEvacuationAlert.lat)) &&
            Number.isFinite(Number(activeEvacuationAlert.lng)) &&
            Math.abs(Number(activeEvacuationAlert.lat)) > 0.0001 ? (
              <TouchableOpacity
                onPress={() => {
                  const eLat = Number(activeEvacuationAlert.lat);
                  const eLng = Number(activeEvacuationAlert.lng);
                  const label = encodeURIComponent('PUNTO DE EVACUACION SEGURO');
                  const geoUrl = `geo:${eLat},${eLng}?q=${eLat},${eLng}(${label})`;
                  const iosUrl = `http://maps.apple.com/?daddr=${eLat},${eLng}&dirflg=w`;
                  const webUrl = `https://www.google.com/maps/dir/?api=1&destination=${eLat},${eLng}&travelmode=walking`;
                  try {
                    if (typeof window !== 'undefined' && window.AndroidApp?.openExternalUrl) {
                      window.AndroidApp.openExternalUrl(geoUrl);
                      return;
                    }
                    if (typeof window !== 'undefined' && window.webkit?.messageHandlers?.iOSApp?.postMessage) {
                      window.webkit.messageHandlers.iOSApp.postMessage({ action: 'openExternalUrl', url: iosUrl });
                      return;
                    }
                  } catch (_) {}
                  Linking.openURL(webUrl).catch(() => {});
                }}
                style={{
                  flex: 1,
                  backgroundColor: '#10B981',
                  paddingVertical: 10,
                  paddingHorizontal: 10,
                  borderRadius: 10,
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900' }}>
                  🛡️ RUTA A PUNTO SEGURO
                </Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={() => acknowledgeEvacuationAlert()}
              style={{
                flex: 1,
                backgroundColor: isEvacuationAudioLooping ? '#F59E0B' : 'rgba(0,0,0,0.45)',
                borderWidth: 1,
                borderColor: isEvacuationAudioLooping ? '#FDE68A' : 'rgba(255,255,255,0.25)',
                paddingVertical: 10,
                paddingHorizontal: 10,
                borderRadius: 10,
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900' }}>
                {isEvacuationAudioLooping ? '🔇 SILENCIAR TONO' : '✓ ENTERADO'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* ===================================================================== */}
      {/* BANNER URGENTE DE SOLICITUDES 12-10 / 6-6 / ESCALAMIENTO              */}
      {/* ===================================================================== */}
      {urgentBannerMessage || globalSwipeToast ? (
        <View
          style={{
            position: 'absolute',
            top: Platform.OS === 'ios' ? 50 : 48,
            left: 14,
            right: 14,
            zIndex: 9500,
            gap: 8
          }}
        >
          {urgentBannerMessage ? (
            <SwipeToast
              message={urgentBannerMessage}
              tone="error"
              onDismiss={() => {
                stopDispatchSound();
                clearUrgentBanner();
              }}
            />
          ) : null}
          {globalSwipeToast && !urgentBannerMessage ? (
            <SwipeToast
              key={globalSwipeToast.id}
              message={globalSwipeToast.message}
              tone={globalSwipeToast.tone || 'info'}
              onDismiss={clearGlobalSwipeToast}
            />
          ) : null}
        </View>
      ) : null}

      {/* ===================================================================== */}
      {/* ALERTA DE EMERGENCIA EN PANTALLA COMPLETA (PARIDAD EXACTA V2)         */}
      {/* Idéntico a EmergencyFullscreenOverlay en MainActivity.kt (1825-2097)  */}
      {/* ===================================================================== */}
      {(() => {
        if (!fullscreenDispatchId || isAirplaneMode || isMeCentralOperator) return null;
        const fsDispatch =
          (dispatchesList || []).find((d) => String(d.idServicio) === String(fullscreenDispatchId)) ||
          (activeDispatch && String(activeDispatch.idServicio) === String(fullscreenDispatchId) ? activeDispatch : null);
        if (!fsDispatch) return null;

        const claveUp = String(fsDispatch.clave || '').trim().toUpperCase();
        const isEscalationAlarm =
          !claveUp.startsWith('10-12') &&
          (claveUp.includes('10-30') ||
            claveUp.includes('10_30') ||
            claveUp.includes('FORESTAL') ||
            claveUp === '9-0' ||
            claveUp === '9.0' ||
            claveUp === '9_0' ||
            claveUp.includes('COMANDANCIA') ||
            claveUp.includes('LLAMADO'));

        if ((is08 && !isEscalationAlarm) || isRestrictedStatus || hasAssisted || hasDeclined) {
          return null;
        }

        const fsClave =
          fsDispatch.clave === '10-12' && fsDispatch.claveApoyo
            ? formatSupport1012Key(fsDispatch.claveApoyo)
            : fsDispatch.clave || '10-0';

        const horaLimpia = cleanSheetPrefix(fsDispatch.horaDespacho || fsDispatch.horaStr || '').trim();
        const rawLugar = String(fsDispatch.direccion || fsDispatch.lugar || fsDispatch.location || '').trim();
        const rawLugarUp = rawLugar.toUpperCase();
        const lugarLimpio =
          !rawLugar ||
          rawLugarUp === '---' ||
          rawLugarUp === '-' ||
          rawLugarUp === 'SIN DIRECCIÓN' ||
          rawLugarUp === 'SIN DIRECCION' ||
          rawLugarUp === 'DIRECCIÓN PENDIENTE' ||
          rawLugarUp === 'DIRECCION PENDIENTE' ||
          rawLugarUp.includes('OBTENIENDO') ||
          rawLugarUp.includes('EN PROCESO DE GEORREFERENCI')
            ? ''
            : rawLugar;

        const carrosLimpios = (() => {
          if (typeof fsDispatch.carrosStr === 'string' && fsDispatch.carrosStr.trim()) {
            return fsDispatch.carrosStr.trim();
          }
          if (Array.isArray(fsDispatch.carros) && fsDispatch.carros.length > 0) {
            return fsDispatch.carros.join(' ');
          }
          if (typeof fsDispatch.carros === 'string' && fsDispatch.carros.trim()) {
            return fsDispatch.carros.trim();
          }
          return '';
        })();

        return (
          <View
            dataSet={{ rbCascade: '1' }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 9999,
              backgroundColor: isDarkMode ? '#140202' : '#F8FAFC'
            }}
          >
            {/* LAYER 0: IMMERSIVE FULL-SCREEN MAP CANVAS (100% Edge-to-Edge) */}
            <TacticalDispatchMap
              dispatch={fsDispatch}
              isFullScreen={true}
            />

            {/* LAYER 1: FULLSCREEN TRANSLUCENT OVERLAY (Subtle vignette for readability, keeping map clearly visible) */}
            <LinearGradient
              colors={
                isDarkMode
                  ? ['rgba(0,0,0,0.40)', 'rgba(0,0,0,0.17)', 'rgba(0,0,0,0.08)', 'rgba(0,0,0,0.17)', 'rgba(0,0,0,0.45)']
                  : ['rgba(255,255,255,0.40)', 'rgba(255,255,255,0.17)', 'rgba(255,255,255,0.08)', 'rgba(255,255,255,0.17)', 'rgba(255,255,255,0.45)']
              }
              locations={[0, 0.25, 0.5, 0.75, 1]}
              style={{
                flex: 1,
                justifyContent: 'space-between',
                paddingTop: Platform.OS === 'ios' ? 54 : 46,
                paddingBottom: Platform.OS === 'ios' ? 40 : 34,
                paddingHorizontal: 20
              }}
            >
              {/* LAYER 2: FLOATING TOP HUD (Clean & Minimalist: Logo, Clave, Hora, Dirección si existe, Unidades en ámbar - Sin Íconos ni píldoras extra) */}
              <View style={{ alignItems: 'center', paddingHorizontal: 4 }}>
                {logoUrl ? (
                  <Image
                    source={{ uri: logoUrl }}
                    style={{ width: 84, height: 84, marginBottom: 8 }}
                    resizeMode="contain"
                  />
                ) : null}

                <DecryptedText
                  text={fsClave}
                  duration={420}
                  style={{
                    fontSize: fsClave.length > 5 ? 46 : 60,
                    fontWeight: '900',
                    color: isDarkMode ? '#FFFFFF' : '#0F172A',
                    textAlign: 'center',
                    letterSpacing: 1,
                    textShadowColor: isDarkMode ? '#000000' : 'transparent',
                    textShadowOffset: { width: 0, height: 4 },
                    textShadowRadius: 14
                  }}
                />

                {horaLimpia ? (
                  <Text
                    style={{
                      fontSize: 17,
                      fontWeight: '700',
                      color: isDarkMode ? '#E2E8F0' : '#334155',
                      textAlign: 'center',
                      marginTop: 2,
                      textShadowColor: isDarkMode ? '#000000' : 'transparent',
                      textShadowOffset: { width: 0, height: 2 },
                      textShadowRadius: 6
                    }}
                  >
                    {horaLimpia}
                  </Text>
                ) : null}

                {lugarLimpio ? (
                  <BlurText
                    text={lugarLimpio.toUpperCase()}
                    numberOfLines={2}
                    style={{
                      fontSize: 16,
                      fontWeight: '700',
                      color: isDarkMode ? '#F1F5F9' : '#1E293B',
                      textAlign: 'center',
                      marginTop: 8,
                      textShadowColor: isDarkMode ? '#000000' : 'transparent',
                      textShadowOffset: { width: 0, height: 2 },
                      textShadowRadius: 8
                    }}
                  />
                ) : String(fsDispatch.estado || '').toLowerCase().trim() === 'pre-despacho' ? (
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: '800',
                      color: '#FBBF24',
                      textAlign: 'center',
                      marginTop: 8,
                      letterSpacing: 0.8,
                      textShadowColor: isDarkMode ? '#000000' : 'transparent',
                      textShadowOffset: { width: 0, height: 2 },
                      textShadowRadius: 8
                    }}
                  >
                    PRE-DESPACHO EN PREPARACIÓN...
                  </Text>
                ) : null}

                {carrosLimpios ? (
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: '900',
                      color: '#FBBF24',
                      textAlign: 'center',
                      marginTop: 6,
                      textShadowColor: isDarkMode ? '#000000' : 'transparent',
                      textShadowOffset: { width: 0, height: 2 },
                      textShadowRadius: 6
                    }}
                  >
                    {carrosLimpios}
                  </Text>
                ) : null}
              </View>

              {/* LAYER 3: FLOATING BOTTOM ACTION BUTTONS + LOGO SENTINEL ONE (Clean, accessible, raised above navigation bar — ASISTIR #10B981 / NO ASISTIR #180404 con borde rojo) */}
              <View style={{ width: '100%', alignItems: 'center' }}>
                <AgentGateActions
                  size="lg"
                  showHeader
                  isDarkMode={isDarkMode}
                  gateTitle="EMERGENCIA EN CURSO • CONFIRMAR CONCURRENCIA"
                  approveLabel="ASISTIR"
                  denyLabel="NO ASISTIR"
                  onApprove={() => {
                    triggerHaptic('heavy');
                    stopDispatchSound();
                    const targetId = fsDispatch.idServicio;
                    dismissFullscreenDispatch(targetId);
                    setEmergencyResponse(targetId, 'ASISTO');
                    emitSentinelToast(`Asistencia confirmada a ${fsClave}`, 'success');
                    if (currentTab !== 'actividad') {
                      switchTabAnimated('actividad');
                    }
                  }}
                  onDeny={() => {
                    triggerHaptic('medium');
                    stopDispatchSound();
                    const targetId = fsDispatch.idServicio;
                    dismissFullscreenDispatch(targetId);
                    setEmergencyResponse(targetId, 'NO_ASISTO');
                    emitSentinelToast(`Registrado: No asiste a ${fsClave}`, 'warning');
                  }}
                />

                <Image
                  source={
                    isDarkMode
                      ? require('../../assets/SENTINEL_ONE.png')
                      : require('../../assets/SENTINEL_ONE_LIGHT.png')
                  }
                  style={{
                    height: 36,
                    width: '62%',
                    marginTop: 18,
                    opacity: 0.94
                  }}
                  resizeMode="contain"
                />
              </View>
            </LinearGradient>
          </View>
        );
      })()}

      {/* RECORRIDO GUIADO INTERACTIVO SPOTLIGHT (PRIMERA VEZ POST-LOGIN O DESDE MENÚ LATERAL) */}
      <SentinelSpotlightTour
        visible={Boolean(
          guidedTourVisible &&
            !isBooting &&
            !fullscreenDispatchId &&
            !activeEvacuationAlert
        )}
        targetRefs={tourTargetRefs}
        userEstado={userEstado}
        canOpenMed={Boolean(hasMedSystemAccess(user))}
        isCommanderOrAdmin={Boolean(hasCommanderPrivileges(user))}
        onEnsureHomeTop={() => {
          if (currentTab !== 'actividad') {
            setCurrentTab('actividad');
          }
          scrollBodyRef.current?.scrollTo?.({ y: 0, animated: false });
        }}
        onFinish={(info) => {
          setGuidedTourVisible(false);
          if (onTourFinished) onTourFinished(info);
        }}
      />

      {/* MODAL Y GUÍA AUTOMÁTICA POST-ACTUALIZACIÓN ("Veamos qué hay de nuevo" -> "Seguir guía") */}
      <WhatsNewAutoConfigGuide
        phase={!hasActiveEmergencyForWhatsNew ? whatsNewGuidePhase : 'IDLE'}
        isDarkMode={isDarkMode}
        isPinkMode={isPinkMode}
        targetBtnRef={autoConfigDrawerBtnRef}
        onDismissWelcome={() => {
          persistOnboardingFlag(WHATS_NEW_AUTOCONFIG_SEEN_KEY);
          setWhatsNewGuidePhase('IDLE');
        }}
        onStartGuide={() => {
          persistOnboardingFlag(WHATS_NEW_AUTOCONFIG_SEEN_KEY);
          setWhatsNewGuidePhase('DRAWER_SPOTLIGHT');
          setProfileDrawerVisible(true);
        }}
        onTriggerAutoOpenModal={() => {
          setWhatsNewGuidePhase('EXPLAIN_MODAL');
          setForceOpenAutoConfigTick((t) => t + 1);
        }}
        onFinishGuide={() => {
          persistOnboardingFlag(WHATS_NEW_AUTOCONFIG_SEEN_KEY);
          setWhatsNewGuidePhase('IDLE');
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  mainContainer: {
    flex: 1,
    position: 'relative'
  },
  institutionalWatermark: {
    position: 'absolute',
    right: -20,
    bottom: 98,
    width: 240,
    height: 240,
    opacity: 0.18
  },
  topGradientOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 280
  },
  fixedHeaderSection: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 44 : 42,
    left: 0,
    right: 0,
    paddingHorizontal: 14,
    paddingBottom: 0,
    zIndex: 35
  },
  scrollBodyViewport: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 10
  },
  scrollBody: {
    flex: 1,
    minHeight: 0,
    ...(Platform.OS === 'web'
      ? {
          overflowY: 'auto',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          touchAction: 'pan-y'
        }
      : {})
  },
  scrollBodyContent: {
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'ios' ? 284 : 278,
    paddingBottom: 114
  },
  v2BrandHeader: {
    position: 'relative',
    width: '100%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8
  },
  v2HamburgerBtn: {
    position: 'absolute',
    left: 0,
    zIndex: 6,
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px) saturate(165%)',
          WebkitBackdropFilter: 'blur(16px) saturate(165%)',
          boxShadow: '0 6px 18px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
        }
      : {})
  },
  v2BrandLogoImage: {
    height: 48,
    width: '64%'
  },
  tabScrollContainer: {
    width: '100%'
  },

  // Tarjeta Superior V2 (MainScreen.kt líneas 534-762)
  topProfileCard: {
    borderRadius: 20,
    padding: 14,
    marginBottom: 0,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(20px) saturate(165%)',
          WebkitBackdropFilter: 'blur(20px) saturate(165%)',
          boxShadow: '0 10px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
        }
      : {})
  },
  cuerpoSingleLineTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 0.6,
    marginBottom: 10
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  profileRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1
  },
  shieldAvatarContainer: {
    width: 52,
    height: 52,
    borderRadius: 11,
    borderWidth: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    overflow: 'hidden'
  },
  shieldAvatar: {
    width: '100%',
    height: '100%'
  },
  profileInfo: {
    flex: 1
  },
  profileName: {
    fontSize: 16,
    fontWeight: '700'
  },
  profileRank: {
    fontSize: 12.5,
    fontWeight: '500',
    marginTop: 2
  },
  restrictedStatusPill: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  restrictedStatusPillText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.7
  },
  toggle0908Container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  btn0908Base: {
    width: 48,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btn0908Text: {
    fontSize: 15.5,
    fontWeight: '900'
  },
  topCardDivider: {
    height: 1,
    width: '100%',
    marginTop: 10
  },
  sectionFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 7,
    marginBottom: -5,
    gap: 8
  },
  footerStatusRight: {
    flexShrink: 0,
    marginRight: -6,
    marginTop: -2
  },
  sectionFooterTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    paddingLeft: 4
  },
  titlePrefixGray: {
    fontSize: 13.5,
    fontWeight: '500'
  },
  titleHighlightWhite: {
    fontSize: 13.5,
    fontWeight: '900'
  },

  // GlassCard Base Universal (Liquid Glass con refracción óptica real de una sola pasada Skia 16px)
  glassCard: {
    borderRadius: 20,
    borderWidth: 1,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px) saturate(165%)',
          WebkitBackdropFilter: 'blur(16px) saturate(165%)',
          boxShadow: '0 10px 26px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
        }
      : {})
  },

  // Barra Operador CAD (TabScreens.kt líneas 214-274)
  cadOperatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  cadOperatorLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8
  },
  liveStatusDot: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    marginRight: 10
  },
  cadOperatorText: {
    fontSize: 12.5,
    fontWeight: '900',
    flexShrink: 1
  },
  timbreButton: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center'
  },
  timbreButtonText: {
    fontSize: 11,
    fontWeight: '900'
  },

  // Consola de Despacho Central (TabScreens.kt líneas 53-204)
  consoleLabel: {
    fontSize: 10,
    fontWeight: '900',
    color: '#94A3B8',
    letterSpacing: 0.5,
    marginBottom: 4
  },
  claveChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)'
  },
  claveChipActive: {
    backgroundColor: '#DC2626',
    borderColor: '#EF4444'
  },
  claveChipText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#94A3B8'
  },
  consoleInput: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    marginBottom: 12,
    outlineStyle: 'none'
  },
  unitsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
    marginBottom: 16
  },
  unitSelectChip: {
    width: '31%',
    height: 46,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.40)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  unitSelectChipActive: {
    backgroundColor: '#16A34A',
    borderColor: '#4ADE80'
  },
  unitSelectChipDisabled: {
    backgroundColor: 'rgba(0,0,0,0.20)',
    borderColor: 'rgba(255,255,255,0.04)'
  },
  unitSelectText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#94A3B8'
  },
  btnDespacharCentral: {
    backgroundColor: '#DC2626',
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnDespacharCentralText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 1
  },

  // Grilla 2 Columnas (Órdenes y Asistencia)
  twoColGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10
  },

  // Tarjeta de Orden del Día en Grilla 2 Columnas (Mismo desenfoque Liquid Glass de Despachos Activos)
  ordenGridCard: {
    width: '48.5%',
    minHeight: 158,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    alignItems: 'center',
    justifyContent: 'space-between',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px) saturate(165%)',
          WebkitBackdropFilter: 'blur(16px) saturate(165%)',
          boxShadow: '0 8px 22px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.13)'
        }
      : {})
  },
  ordenIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8
  },
  ordenGridTitle: {
    fontSize: 14,
    fontWeight: '900',
    textAlign: 'center'
  },
  ordenGridDate: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
    textAlign: 'center'
  },
  cardThinDivider: {
    height: 1,
    width: '100%',
    marginVertical: 8
  },
  vistoStatusText: {
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center'
  },

  // Pestaña Alertas (TabScreens.kt líneas 592-768)
  chatResponderBtn: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#0284C7',
    alignItems: 'center',
    justifyContent: 'center'
  },
  chatResponderBtnText: {
    fontSize: 11,
    fontWeight: '900',
    color: '#FFFFFF'
  },
  alertaIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8
  },
  alertaCardTitle: {
    fontSize: 15,
    fontWeight: '900',
    textAlign: 'center',
    paddingHorizontal: 8
  },
  alertaCardDate: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 4,
    textAlign: 'center'
  },

  // Pestaña Asistencia (TabScreens.kt líneas 841-1020)
  v2ProgressCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 5,
    borderColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center'
  },
  v2MiniStatBox: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center'
  },
  historialHeaderBlock: {
    width: '100%',
    marginBottom: 10,
    gap: 8
  },
  historialTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2
  },
  historialTitle: {
    fontSize: 11.5,
    fontWeight: '900',
    color: '#94A3B8',
    letterSpacing: 0.6,
    flexShrink: 0
  },
  historyFilterPillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(14px) saturate(160%)',
          WebkitBackdropFilter: 'blur(14px) saturate(160%)'
        }
      : {})
  },
  historyFilterBtn: {
    flex: 1,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center'
  },
  historyFilterBtnActiveApproved: {
    backgroundColor: '#10B981'
  },
  historyFilterBtnActivePending: {
    backgroundColor: '#F59E0B'
  },
  historyFilterBtnText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.2
  },
  sincronizarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    flexShrink: 0,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(14px) saturate(160%)',
          WebkitBackdropFilter: 'blur(14px) saturate(160%)'
        }
      : {})
  },
  sincronizarText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#EF4444'
  },
  v2HistoryCard: {
    width: '48.5%',
    minHeight: 112,
    borderRadius: 20,
    padding: 13,
    borderWidth: 1,
    justifyContent: 'space-between',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px) saturate(165%)',
          WebkitBackdropFilter: 'blur(16px) saturate(165%)',
          boxShadow: '0 8px 22px rgba(0, 0, 0, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.13)'
        }
      : {})
  },
  v2HistoryTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  v2CardClave: {
    fontSize: 16,
    fontWeight: '900',
    flexShrink: 1,
    marginRight: 4
  },
  v2CardStatus: {
    fontSize: 9,
    fontWeight: '900'
  },
  v2CardDate: {
    fontSize: 11,
    color: '#94A3B8'
  },
  v2AbonoChip: {
    backgroundColor: 'rgba(56, 189, 248, 0.20)',
    borderColor: 'rgba(56, 189, 248, 0.50)',
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4
  },
  v2AbonoText: {
    fontSize: 8,
    fontWeight: '900',
    color: '#38BDF8'
  },
  v2CardLugar: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 4
  },

  // Pestaña Disponibles (TabScreens.kt líneas 1022-1197)
  companyFilterBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12
  },
  compFilterBtn: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(14, 18, 30, 0.54)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(14px) saturate(155%)',
          WebkitBackdropFilter: 'blur(14px) saturate(155%)'
        }
      : {})
  },
  compFilterBtnActive: {
    backgroundColor: '#DC2626',
    borderColor: '#EF4444'
  },
  compFilterText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#94A3B8'
  },
  compFilterTextActive: {
    color: '#FFFFFF'
  },
  threeColGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8
  },
  dispGridCard: {
    width: '31.8%',
    height: 166,
    minHeight: 166,
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'space-between',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(16px) saturate(165%)',
          WebkitBackdropFilter: 'blur(16px) saturate(165%)',
          boxShadow: '0 8px 22px rgba(0, 0, 0, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.13)'
        }
      : {})
  },
  dispAvatarBox: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1.5,
    backgroundColor: 'rgba(0,0,0,0.40)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginBottom: 6
  },
  dispAvatarImg: {
    width: '100%',
    height: '100%'
  },
  dispCardName: {
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 12,
    minHeight: 24,
    paddingHorizontal: 2
  },
  dispCardCargo: {
    fontSize: 9,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 2
  },
  dispStatusBadge: {
    marginTop: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1
  },
  dispStatusBadgeText: {
    fontSize: 9,
    fontWeight: '900'
  },

  // Botón Flotante Circular (+) — Siempre sobre la barra inferior de navegación y safe-area
  fabRedCircle: {
    position: 'absolute',
    right: 20,
    bottom:
      Platform.OS === 'web'
        ? 'calc(98px + max(12px, var(--sentinel-safe-bottom, env(safe-area-inset-bottom, 12px))))'
        : Platform.OS === 'ios'
          ? 118
          : 114,
    zIndex: 58,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 24
  },

  // Barra Inferior de Navegación (BottomNavigationBarView MainScreen.kt líneas 767-948)
  v2BottomBarContainer: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 14 : 18,
    left: 0,
    right: 0,
    zIndex: 50,
    elevation: 20,
    paddingHorizontal: 10,
    paddingTop: 4,
    paddingBottom:
      Platform.OS === 'web'
        ? 'max(12px, var(--sentinel-safe-bottom, env(safe-area-inset-bottom, 12px)))'
        : Platform.OS === 'ios'
          ? 18
          : 12
  },
  v2BottomBar: {
    position: 'relative',
    height: 68,
    borderRadius: 26,
    borderWidth: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 0,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 16,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(20px) saturate(165%)',
          WebkitBackdropFilter: 'blur(20px) saturate(165%)'
        }
      : {})
  },
  v2TabTouchArea: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2
  },
  v2TabPill: {
    minWidth: 0,
    width: '94%',
    height: 52,
    paddingHorizontal: 4,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center'
  },
  v2TabPillActive:
    Platform.OS === 'web'
      ? {}
      : {
          backgroundColor: 'rgba(239, 68, 68, 0.16)',
          borderWidth: 1,
          borderColor: 'rgba(239, 68, 68, 0.35)'
        },
  v2TabLabel: {
    fontSize: 9.5,
    color: '#94A3B8',
    fontWeight: '600',
    marginTop: 2
  },
  tabBadgeDot: {
    position: 'absolute',
    top: -7,
    left: 13,
    backgroundColor: '#EF4444',
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: '#0F172A',
    minWidth: 14,
    height: 14,
    paddingHorizontal: 3.5,
    alignItems: 'center',
    justifyContent: 'center'
  },
  tabBadgeText: {
    fontSize: 8.5,
    lineHeight: 10,
    fontWeight: '900',
    color: '#FFFFFF'
  }
});
