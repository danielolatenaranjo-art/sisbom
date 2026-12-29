import React, { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Dimensions,
  Platform
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Sparkles,
  Sliders,
  MapPin,
  Clock,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  X
} from 'lucide-react-native';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';
import { triggerClickSpark } from '../reactbits/ReactBitsKit';

// Tiempos pausados y cómodos pensados para lectura tranquila de bomberos mayores
const DRAWER_SETTLE_DELAY_MS = 900; // Deja ver primero cómo se abre el menú lateral
const DRAWER_SPOTLIGHT_HOLD_MS = 9500; // 9.5 segundos para leer con total calma antes de abrir solo
const MODAL_UNCOVERED_PAUSE_MS = 2200; // 2.2 segundos viendo la ventana abierta antes del mensaje explicativo

let guideKeyframesInjected = false;
function ensureWhatsNewGuideKeyframes() {
  if (guideKeyframesInjected || typeof document === 'undefined') return;
  guideKeyframesInjected = true;
  try {
    const styleEl = document.createElement('style');
    styleEl.id = 'sentinel-whats-new-guide-keyframes';
    styleEl.textContent = `
      @keyframes sentinelGuideRingPulse {
        0%, 100% {
          transform: scale(1);
          box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.65), 0 0 24px rgba(239, 68, 68, 0.55);
        }
        50% {
          transform: scale(1.024);
          box-shadow: 0 0 0 11px rgba(239, 68, 68, 0), 0 0 32px rgba(239, 68, 68, 0.88);
        }
      }
      @keyframes sentinelGuideCardIn {
        0% {
          opacity: 0;
          transform: translate3d(0, 18px, 0) scale(0.95);
        }
        100% {
          opacity: 1;
          transform: translate3d(0, 0, 0) scale(1);
        }
      }
      @keyframes sentinelGuideCardOut {
        0% {
          opacity: 1;
          transform: translate3d(0, 0, 0) scale(1);
        }
        100% {
          opacity: 0;
          transform: translate3d(0, 12px, 0) scale(0.96);
        }
      }
      @keyframes sentinelGuideProgressFill {
        0% { width: 0%; }
        100% { width: 100%; }
      }
    `;
    document.head.appendChild(styleEl);
  } catch (_) {}
}

function measureButtonRect(refObj) {
  const node = refObj?.current;
  if (!node) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      if (typeof node.getBoundingClientRect === 'function') {
        const r = node.getBoundingClientRect();
        if (r && r.width > 12 && r.height > 12 && r.left >= -8) {
          resolve({
            x: r.left,
            y: r.top,
            width: r.width,
            height: r.height
          });
          return;
        }
      }
      if (typeof node.measureInWindow === 'function') {
        node.measureInWindow((x, y, width, height) => {
          if (width > 12 && height > 12 && x >= -8) {
            resolve({ x, y, width, height });
          } else {
            resolve(null);
          }
        });
        return;
      }
    } catch (_) {}
    resolve(null);
  });
}

export const WhatsNewAutoConfigGuide = ({
  phase = 'IDLE', // 'IDLE' | 'WELCOME_MODAL' | 'DRAWER_SPOTLIGHT' | 'EXPLAIN_MODAL' | 'EXPLAIN_IMMEDIATE'
  isDarkMode = true,
  isPinkMode = false,
  targetBtnRef,
  onStartGuide,
  onDismissWelcome,
  onTriggerAutoOpenModal,
  onFinishGuide
}) => {
  const isWeb = Platform.OS === 'web' || typeof document !== 'undefined';
  if (isWeb) {
    ensureWhatsNewGuideKeyframes();
  }

  const [spotlightRect, setSpotlightRect] = useState(null);
  const [spotlightReady, setSpotlightReady] = useState(false);
  const [explainReady, setExplainReady] = useState(false);
  const [explainStep, setExplainStep] = useState(1); // 1 = Comuna, 2 = Horarios
  const [explainExiting, setExplainExiting] = useState(false);
  const autoAdvanceDoneRef = useRef(false);

  const triggerHaptic = useCallback((style = 'medium') => {
    try {
      if (Platform.OS !== 'web') {
        if (style === 'success') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } else if (style === 'light') {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        } else {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        }
      }
    } catch (_) {}
  }, []);

  // Medición pausada del botón CONFIGURACIÓN AUTOMÁTICA una vez abierta la barra lateral
  useEffect(() => {
    if (phase !== 'DRAWER_SPOTLIGHT') {
      setSpotlightReady(false);
      setSpotlightRect(null);
      autoAdvanceDoneRef.current = false;
      return undefined;
    }

    let cancelled = false;
    let pollTimer = null;
    let autoOpenTimer = null;
    let attempts = 0;

    const tryMeasure = async () => {
      if (cancelled) return;
      attempts += 1;
      const measured = await measureButtonRect(targetBtnRef);
      if (cancelled) return;
      if (measured && measured.x >= 0) {
        const pad = 6;
        setSpotlightRect({
          x: Math.max(4, measured.x - pad),
          y: Math.max(4, measured.y - pad),
          width: measured.width + pad * 2,
          height: measured.height + pad * 2
        });
        setSpotlightReady(true);
        autoOpenTimer = setTimeout(() => {
          if (!cancelled && !autoAdvanceDoneRef.current) {
            autoAdvanceDoneRef.current = true;
            triggerHaptic('medium');
            if (onTriggerAutoOpenModal) onTriggerAutoOpenModal();
          }
        }, DRAWER_SPOTLIGHT_HOLD_MS);
        return;
      }
      if (attempts < 16) {
        pollTimer = setTimeout(tryMeasure, 95);
      } else if (!autoAdvanceDoneRef.current) {
        autoAdvanceDoneRef.current = true;
        if (onTriggerAutoOpenModal) onTriggerAutoOpenModal();
      }
    };

    // Pausa tranquila (900ms) para que primero vean abrirse el menú lateral sin prisa
    const initialDelay = setTimeout(tryMeasure, DRAWER_SETTLE_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(initialDelay);
      if (pollTimer) clearTimeout(pollTimer);
      if (autoOpenTimer) clearTimeout(autoOpenTimer);
    };
  }, [phase, targetBtnRef, onTriggerAutoOpenModal, triggerHaptic]);

  // Pausa de 2.2s con la ventana de Configuración Automática descubierta antes de explicar paso a paso
  useEffect(() => {
    if (phase !== 'EXPLAIN_MODAL' && phase !== 'EXPLAIN_IMMEDIATE') {
      setExplainReady(false);
      setExplainStep(1);
      setExplainExiting(false);
      return undefined;
    }
    setExplainStep(1);
    setExplainExiting(false);
    const delayMs = phase === 'EXPLAIN_IMMEDIATE' ? 120 : MODAL_UNCOVERED_PAUSE_MS;
    const timer = setTimeout(() => {
      setExplainReady(true);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [phase]);

  const primaryText = isPinkMode ? '#FDF2F8' : isDarkMode ? '#F8FAFC' : '#0F172A';
  const mutedText = isPinkMode ? '#FBCFE8' : isDarkMode ? '#CBD5E1' : '#334155';
  const cardBg = isPinkMode
    ? 'rgba(42, 8, 30, 0.97)'
    : isDarkMode
      ? 'rgba(13, 19, 33, 0.97)'
      : '#FFFFFF';
  const cardBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.55)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.20)'
      : 'rgba(15, 23, 42, 0.16)';
  const itemSurfaceBg = isPinkMode
    ? 'rgba(68, 14, 48, 0.62)'
    : isDarkMode
      ? 'rgba(30, 41, 59, 0.68)'
      : '#F1F5F9';
  const itemSurfaceBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.36)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.14)'
      : '#CBD5E1';
  const accentBtnBg = isPinkMode ? '#DB2777' : '#DC2626';

  const handleCloseExplain = (e) => {
    if (explainExiting) return;
    triggerHaptic('success');
    triggerClickSpark(e, isPinkMode ? '#F472B6' : '#10B981');
    setExplainExiting(true);
    setTimeout(() => {
      if (onFinishGuide) onFinishGuide();
    }, 200);
  };

  // FASE 1: MODAL INICIAL "Veamos qué hay de nuevo" -> Botón "Seguir guía"
  if (phase === 'WELCOME_MODAL') {
    return (
      <AnimatedBlurModal
        visible={true}
        onRequestClose={onDismissWelcome}
        animationVariant="scale"
        dismissOnBackdropPress={false}
        tintColor={
          isPinkMode
            ? 'rgba(18, 4, 15, 0.70)'
            : isDarkMode
              ? 'rgba(4, 7, 15, 0.72)'
              : 'rgba(15, 23, 42, 0.46)'
        }
      >
        <View
          style={[
            styles.welcomeCard,
            {
              backgroundColor: cardBg,
              borderColor: cardBorder
            }
          ]}
        >
          <View style={styles.welcomeTopRow}>
            <View
              style={[
                styles.badgePill,
                {
                  backgroundColor: isPinkMode
                    ? 'rgba(236, 72, 153, 0.24)'
                    : isDarkMode
                      ? 'rgba(220, 38, 38, 0.22)'
                      : '#FEE2E2',
                  borderColor: isPinkMode
                    ? 'rgba(244, 114, 182, 0.48)'
                    : isDarkMode
                      ? 'rgba(248, 113, 113, 0.44)'
                      : '#FCA5A5'
                }
              ]}
            >
              <Sparkles
                size={14}
                color={isPinkMode ? '#F472B6' : isDarkMode ? '#F87171' : '#DC2626'}
                style={{ marginRight: 6 }}
              />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '900',
                  letterSpacing: 0.6,
                  color: isPinkMode ? '#FBCFE8' : isDarkMode ? '#FECACA' : '#B91C1C'
                }}
              >
                NUEVA FUNCIÓN
              </Text>
            </View>

            <TouchableOpacity
              onPress={() => {
                triggerHaptic('light');
                if (onDismissWelcome) onDismissWelcome();
              }}
              style={[
                styles.smallCloseBtn,
                {
                  backgroundColor: itemSurfaceBg,
                  borderColor: itemSurfaceBorder
                }
              ]}
              activeOpacity={0.75}
            >
              <X size={16} color={primaryText} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.welcomeTitle, { color: primaryText }]}>
            Veamos qué hay de nuevo
          </Text>

          <Text style={[styles.welcomeBody, { color: mutedText }]}>
            Ahora tu estado <Text style={{ fontWeight: '900', color: primaryText }}>0-8 y 0-9</Text>{' '}
            puede cambiar de forma automática cuando sales de la comuna o durante tus horarios de
            trabajo.{'\n\n'}
            Presiona <Text style={{ fontWeight: '900', color: primaryText }}>Seguir guía</Text> para
            mostrarte paso a paso dónde está y cómo funciona.
          </Text>

          <View style={styles.previewList}>
            <View
              style={[
                styles.previewItem,
                {
                  backgroundColor: itemSurfaceBg,
                  borderColor: itemSurfaceBorder
                }
              ]}
            >
              <MapPin
                size={18}
                color={isPinkMode ? '#F472B6' : isDarkMode ? '#34D399' : '#059669'}
                style={{ marginRight: 10, flexShrink: 0 }}
              />
              <Text style={[styles.previewItemText, { color: primaryText }]}>
                Cambio automático al salir o entrar a la comuna
              </Text>
            </View>

            <View
              style={[
                styles.previewItem,
                {
                  backgroundColor: itemSurfaceBg,
                  borderColor: itemSurfaceBorder
                }
              ]}
            >
              <Clock
                size={18}
                color={isPinkMode ? '#F472B6' : isDarkMode ? '#38BDF8' : '#0284C7'}
                style={{ marginRight: 10, flexShrink: 0 }}
              />
              <Text style={[styles.previewItemText, { color: primaryText }]}>
                Cambio automático por días y horas
              </Text>
            </View>
          </View>

          <View style={styles.welcomeActionsRow}>
            <TouchableOpacity
              onPress={() => {
                triggerHaptic('light');
                if (onDismissWelcome) onDismissWelcome();
              }}
              style={[
                styles.laterBtn,
                {
                  backgroundColor: itemSurfaceBg,
                  borderColor: itemSurfaceBorder
                }
              ]}
              activeOpacity={0.78}
            >
              <Text style={[styles.laterBtnText, { color: mutedText }]}>Más tarde</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={(e) => {
                triggerHaptic('medium');
                triggerClickSpark(e, isPinkMode ? '#F472B6' : '#EF4444');
                if (onStartGuide) onStartGuide();
              }}
              style={[styles.startGuideBtn, { backgroundColor: accentBtnBg }]}
              activeOpacity={0.85}
            >
              <Text style={styles.startGuideBtnText}>Seguir guía</Text>
              <ChevronRight size={18} color="#FFFFFF" style={{ marginLeft: 4 }} />
            </TouchableOpacity>
          </View>
        </View>
      </AnimatedBlurModal>
    );
  }

  // FASE 2: SPOTLIGHT PAUSADO SOBRE EL BOTÓN "CONFIGURACIÓN AUTOMÁTICA" EN LA BARRA LATERAL ABIERTA
  if (phase === 'DRAWER_SPOTLIGHT' && (!spotlightReady || !spotlightRect)) {
    if (isWeb && typeof document !== 'undefined' && document.body) {
      return createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10025,
            pointerEvents: 'auto',
            backgroundColor: 'transparent'
          }}
        />,
        document.body
      );
    }
    return null;
  }

  if (phase === 'DRAWER_SPOTLIGHT' && spotlightReady && spotlightRect) {
    const win = Dimensions.get('window');
    const vw = (typeof window !== 'undefined' && window.innerWidth) || win.width || 390;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || win.height || 844;
    const rx = spotlightRect.x;
    const ry = spotlightRect.y;
    const rw = spotlightRect.width;
    const rh = spotlightRect.height;
    const shadeColor = isPinkMode
      ? 'rgba(18, 4, 15, 0.76)'
      : isDarkMode
        ? 'rgba(3, 6, 14, 0.78)'
        : 'rgba(15, 23, 42, 0.58)';
    const calloutTop =
      ry + rh + 18 + 250 < vh ? ry + rh + 18 : Math.max(20, ry - 255);

    const handleImmediateOpen = () => {
      if (autoAdvanceDoneRef.current) return;
      autoAdvanceDoneRef.current = true;
      triggerHaptic('medium');
      if (onTriggerAutoOpenModal) onTriggerAutoOpenModal();
    };

    if (isWeb && typeof document !== 'undefined' && document.body) {
      return createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10025,
            pointerEvents: 'auto'
          }}
        >
          {/* 4 cuadrantes oscurecidos alrededor del botón remarcado (sin cerrar por toque accidental afuera) */}
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              height: Math.max(0, ry),
              backgroundColor: shadeColor,
              transition: 'opacity 260ms ease'
            }}
          />
          <div
            style={{
              position: 'fixed',
              top: ry + rh,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: shadeColor
            }}
          />
          <div
            style={{
              position: 'fixed',
              top: ry,
              left: 0,
              width: Math.max(0, rx),
              height: rh,
              backgroundColor: shadeColor
            }}
          />
          <div
            style={{
              position: 'fixed',
              top: ry,
              left: rx + rw,
              right: 0,
              height: rh,
              backgroundColor: shadeColor
            }}
          />

          {/* Anillo pulsante remarcando el botón CONFIGURACIÓN AUTOMÁTICA */}
          <div
            onClick={handleImmediateOpen}
            role="button"
            aria-label="Configuración Automática remarcada"
            style={{
              position: 'fixed',
              left: rx,
              top: ry,
              width: rw,
              height: rh,
              borderRadius: 15,
              border: `3px solid ${isPinkMode ? '#F472B6' : '#EF4444'}`,
              cursor: 'pointer',
              animation: 'sentinelGuideRingPulse 1.4s ease-in-out infinite',
              boxSizing: 'border-box'
            }}
          />

          {/* Tarjeta flotante grande y legible indicando dónde queda el botón */}
          <div
            style={{
              position: 'fixed',
              left: 14,
              width: Math.min(352, vw - 28),
              top: calloutTop,
              backgroundColor: cardBg,
              border: `1.5px solid ${cardBorder}`,
              borderRadius: 22,
              padding: '16px 18px',
              boxShadow: '0 22px 54px rgba(0, 0, 0, 0.62)',
              animation: 'sentinelGuideCardIn 320ms cubic-bezier(0.22, 1, 0.36, 1) both',
              boxSizing: 'border-box'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Sliders size={16} color={isPinkMode ? '#F472B6' : '#EF4444'} />
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 900,
                  letterSpacing: '0.06em',
                  color: isPinkMode ? '#F472B6' : '#EF4444'
                }}
              >
                PASO 1 DE 3 • MENÚ LATERAL
              </span>
            </div>

            <div
              style={{
                fontSize: 17,
                fontWeight: 900,
                color: primaryText,
                marginBottom: 7,
                lineHeight: '22px'
              }}
            >
              Aquí está el nuevo botón
            </div>

            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                lineHeight: '20.5px',
                color: mutedText,
                marginBottom: 14
              }}
            >
              Al presionar las <strong style={{ color: primaryText }}>3 líneas</strong> arriba a la
              izquierda se abre este menú. Aquí encontrarás siempre{' '}
              <strong style={{ color: primaryText }}>CONFIGURACIÓN AUTOMÁTICA</strong>.
            </div>

            {/* Barra de avance pausada (9.5s) + botón para avanzar cuando termine de leer */}
            <div
              style={{
                width: '100%',
                height: 5,
                borderRadius: 999,
                overflow: 'hidden',
                marginBottom: 12,
                backgroundColor: isDarkMode
                  ? 'rgba(148, 163, 184, 0.22)'
                  : 'rgba(15, 23, 42, 0.12)'
              }}
            >
              <div
                style={{
                  height: '100%',
                  borderRadius: 999,
                  backgroundColor: isPinkMode ? '#F472B6' : '#EF4444',
                  animation: `sentinelGuideProgressFill ${DRAWER_SPOTLIGHT_HOLD_MS}ms linear forwards`
                }}
              />
            </div>

            <button
              type="button"
              onClick={handleImmediateOpen}
              style={{
                width: '100%',
                height: 44,
                borderRadius: 13,
                border: 'none',
                backgroundColor: accentBtnBg,
                color: '#FFFFFF',
                fontSize: 13.5,
                fontWeight: 900,
                letterSpacing: '0.03em',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                cursor: 'pointer'
              }}
            >
              <span>Abrir Configuración ahora</span>
              <ChevronRight size={17} color="#FFFFFF" />
            </button>
          </div>
        </div>,
        document.body
      );
    }
  }

  // Durante la pausa de 2.2s mientras el bombero observa la ventana recién abierta
  if (phase === 'EXPLAIN_MODAL' && !explainReady) {
    if (isWeb && typeof document !== 'undefined' && document.body) {
      return createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10030,
            pointerEvents: 'auto',
            backgroundColor: 'transparent'
          }}
        />,
        document.body
      );
    }
    return null;
  }

  // FASE 3: EXPLICACIÓN PASO A PASO EN 2 TARJETAS CLARAS Y CON LETRA GRANDE (SIN AUTO-CIERRE)
  if ((phase === 'EXPLAIN_MODAL' || phase === 'EXPLAIN_IMMEDIATE') && explainReady) {
    const isStep1 = explainStep === 1;

    const explainContent = (
      <View
        style={[
          styles.explainCard,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder
          }
        ]}
      >
        <View
          style={[
            styles.badgePill,
            {
              alignSelf: 'flex-start',
              marginBottom: 12,
              backgroundColor: isPinkMode
                ? 'rgba(236, 72, 153, 0.24)'
                : isStep1
                  ? isDarkMode
                    ? 'rgba(16, 185, 129, 0.20)'
                    : '#DCFCE7'
                  : isDarkMode
                    ? 'rgba(56, 189, 248, 0.20)'
                    : '#E0F2FE',
              borderColor: isPinkMode
                ? 'rgba(244, 114, 182, 0.48)'
                : isStep1
                  ? isDarkMode
                    ? 'rgba(52, 211, 153, 0.45)'
                    : '#86EFAC'
                  : isDarkMode
                    ? 'rgba(56, 189, 248, 0.42)'
                    : '#7DD3FC'
            }
          ]}
        >
          {isStep1 ? (
            <MapPin
              size={14}
              color={isPinkMode ? '#F472B6' : isDarkMode ? '#34D399' : '#059669'}
              style={{ marginRight: 6 }}
            />
          ) : (
            <Clock
              size={14}
              color={isPinkMode ? '#F472B6' : isDarkMode ? '#38BDF8' : '#0284C7'}
              style={{ marginRight: 6 }}
            />
          )}
          <Text
            style={{
              fontSize: 11,
              fontWeight: '900',
              letterSpacing: 0.6,
              color: isPinkMode
                ? '#FBCFE8'
                : isStep1
                  ? isDarkMode
                    ? '#A7F3D0'
                    : '#166534'
                  : isDarkMode
                    ? '#BAE6FD'
                    : '#0369A1'
            }}
          >
            {isStep1 ? 'PASO 2 DE 3 • POR UBICACIÓN' : 'PASO 3 DE 3 • POR HORARIO'}
          </Text>
        </View>

        {isStep1 ? (
          <>
            <Text style={[styles.explainTitle, { color: primaryText }]}>
              1. Cambio al salir o entrar a la comuna
            </Text>

            <View
              style={[
                styles.explainOptionBox,
                {
                  backgroundColor: itemSurfaceBg,
                  borderColor: itemSurfaceBorder
                }
              ]}
            >
              <Text style={[styles.explainBulletText, { color: mutedText }]}>
                Esta primera opción ya viene activada en{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>SÍ</Text> para ayudarte:
              </Text>

              <Text style={[styles.explainBulletText, { color: mutedText, marginTop: 10 }]}>
                • Si estás disponible en{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>0-9</Text> y sales de tu
                comuna, la aplicación te cambiará sola a{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>0-8</Text> y te avisará.
              </Text>

              <Text style={[styles.explainBulletText, { color: mutedText, marginTop: 8 }]}>
                • Cuando vuelvas a entrar a tu comuna, te pondrá nuevamente en{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>0-9</Text>.
              </Text>

              <Text style={[styles.explainBulletText, { color: mutedText, marginTop: 10 }]}>
                Si no deseas que cambie solo al viajar, basta con tocarlo para dejarlo en{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>NO</Text>.
              </Text>
            </View>

            <TouchableOpacity
              onPress={() => {
                triggerHaptic('light');
                setExplainStep(2);
              }}
              style={[styles.gotItBtn, { backgroundColor: accentBtnBg, marginTop: 16 }]}
              activeOpacity={0.85}
            >
              <Text style={styles.gotItBtnText}>Siguiente explicación</Text>
              <ChevronRight size={18} color="#FFFFFF" style={{ marginLeft: 6 }} />
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={[styles.explainTitle, { color: primaryText }]}>
              2. Cambio de horario automático
            </Text>

            <View
              style={[
                styles.explainOptionBox,
                {
                  backgroundColor: itemSurfaceBg,
                  borderColor: itemSurfaceBorder
                }
              ]}
            >
              <Text style={[styles.explainBulletText, { color: mutedText }]}>
                Si trabajas o estudias en días y horas fijas, toca la segunda opción para ponerla en{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>SÍ</Text>:
              </Text>

              <Text style={[styles.explainBulletText, { color: mutedText, marginTop: 10 }]}>
                • Marca los <Text style={{ fontWeight: '900', color: primaryText }}>días</Text> (por
                ejemplo, Lunes a Viernes).
              </Text>

              <Text style={[styles.explainBulletText, { color: mutedText, marginTop: 8 }]}>
                • Elige la hora <Text style={{ fontWeight: '900', color: primaryText }}>DESDE</Text>{' '}
                y <Text style={{ fontWeight: '900', color: primaryText }}>HASTA</Text> en que
                pasarás automáticamente a{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>0-8</Text>.
              </Text>

              <Text style={[styles.explainBulletText, { color: mutedText, marginTop: 8 }]}>
                • Al terminar esa hora, volverás solo a{' '}
                <Text style={{ fontWeight: '900', color: primaryText }}>0-9</Text>.
              </Text>
            </View>

            <Text style={[styles.explainTip, { color: mutedText }]}>
              Al terminar tus ajustes, recuerda presionar el botón rojo{' '}
              <Text style={{ fontWeight: '900', color: primaryText }}>GUARDAR</Text>.
            </Text>

            <View style={styles.step2ActionsRow}>
              <TouchableOpacity
                onPress={() => {
                  triggerHaptic('light');
                  setExplainStep(1);
                }}
                style={[
                  styles.backStepBtn,
                  {
                    backgroundColor: itemSurfaceBg,
                    borderColor: itemSurfaceBorder
                  }
                ]}
                activeOpacity={0.78}
              >
                <ChevronLeft size={17} color={primaryText} style={{ marginRight: 2 }} />
                <Text style={[styles.backStepBtnText, { color: primaryText }]}>Anterior</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleCloseExplain}
                style={[styles.finishStepBtn, { backgroundColor: accentBtnBg }]}
                activeOpacity={0.85}
              >
                <CheckCircle2 size={17} color="#FFFFFF" style={{ marginRight: 7 }} />
                <Text style={styles.gotItBtnText}>Entendido</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>
    );

    if (isWeb && typeof document !== 'undefined' && document.body) {
      return createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10030,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 18,
            backgroundColor: isPinkMode
              ? 'rgba(18, 4, 15, 0.58)'
              : isDarkMode
                ? 'rgba(4, 7, 15, 0.62)'
                : 'rgba(15, 23, 42, 0.40)',
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
            opacity: explainExiting ? 0 : 1,
            transition: 'opacity 190ms ease'
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 412,
              animation: explainExiting
                ? 'sentinelGuideCardOut 190ms ease forwards'
                : 'sentinelGuideCardIn 300ms cubic-bezier(0.22, 1, 0.36, 1) both'
            }}
          >
            {explainContent}
          </div>
        </div>,
        document.body
      );
    }

    return (
      <AnimatedBlurModal
        visible={true}
        onRequestClose={handleCloseExplain}
        animationVariant="scale"
      >
        {explainContent}
      </AnimatedBlurModal>
    );
  }

  return null;
};

const styles = StyleSheet.create({
  welcomeCard: {
    width: '100%',
    maxWidth: 412,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 18,
    ...(Platform.OS === 'web'
      ? {
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.60)'
        }
      : {
          elevation: 22
        })
  },
  welcomeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1
  },
  smallCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  welcomeTitle: {
    fontSize: 21,
    fontWeight: '900',
    letterSpacing: 0.2,
    marginBottom: 10
  },
  welcomeBody: {
    fontSize: 14.5,
    fontWeight: '600',
    lineHeight: 21,
    marginBottom: 15
  },
  previewList: {
    gap: 9,
    marginBottom: 18
  },
  previewItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11
  },
  previewItemText: {
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 18,
    flex: 1
  },
  welcomeActionsRow: {
    flexDirection: 'row',
    gap: 10
  },
  laterBtn: {
    flex: 0.9,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  laterBtnText: {
    fontSize: 13.5,
    fontWeight: '800'
  },
  startGuideBtn: {
    flex: 1.4,
    height: 48,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  startGuideBtnText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.3
  },
  explainCard: {
    width: '100%',
    maxWidth: 412,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 18,
    ...(Platform.OS === 'web'
      ? {
          boxShadow: '0 26px 68px rgba(0, 0, 0, 0.65)'
        }
      : {
          elevation: 24
        })
  },
  explainTitle: {
    fontSize: 18.5,
    fontWeight: '900',
    letterSpacing: 0.1,
    lineHeight: 24,
    marginBottom: 13
  },
  explainOptionBox: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 15,
    paddingVertical: 14
  },
  explainBulletText: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 21
  },
  explainTip: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 19,
    marginTop: 13,
    marginBottom: 15
  },
  gotItBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  step2ActionsRow: {
    flexDirection: 'row',
    gap: 10
  },
  backStepBtn: {
    flex: 0.9,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  backStepBtnText: {
    fontSize: 13.5,
    fontWeight: '800'
  },
  finishStepBtn: {
    flex: 1.35,
    height: 48,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  gotItBtnText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.3
  }
});
