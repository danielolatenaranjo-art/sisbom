import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Modal,
  View,
  StyleSheet,
  Platform,
  Animated,
  Easing,
  TouchableWithoutFeedback
} from 'react-native';

let modalKeyframesInjected = false;
function ensureModalKeyframes() {
  if (modalKeyframesInjected || typeof document === 'undefined') return;
  modalKeyframesInjected = true;
  try {
    const styleEl = document.createElement('style');
    styleEl.id = 'sentinel-blur-modal-keyframes';
    styleEl.textContent = `
      @keyframes sentinelModalBackdropIn {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes sentinelModalBackdropOut {
        0% { opacity: 1; }
        100% { opacity: 0; }
      }
      @keyframes sentinelModalGpuScaleIn {
        0% { opacity: 0; transform: translate3d(0, 26px, 0) scale(0.90); }
        68% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.015); }
        100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
      }
      @keyframes sentinelModalGpuSlideIn {
        0% { opacity: 0; transform: translate3d(0, 56px, 0) scale(0.975); }
        100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
      }
      @keyframes sentinelModalGpuFadeIn {
        0% { opacity: 0; transform: translate3d(0, 26px, 0) scale(0.945); }
        100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
      }
      @keyframes sentinelModalGpuOut {
        0% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
        100% { opacity: 0; transform: translate3d(0, 18px, 0) scale(0.94); }
      }
      [data-sentinel-modal="in-scale"] > *,
      [data-sentinel-modal="in-slide"] > *,
      [data-sentinel-modal="in-fade"] > *,
      [data-sentinel-modal="out"] > * {
        box-sizing: border-box;
        max-width: 100%;
        max-height: 100%;
      }
      [data-sentinel-modal="in-scale"] > * {
        pointer-events: auto;
        animation: sentinelModalGpuScaleIn 300ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      [data-sentinel-modal="in-slide"] > * {
        pointer-events: auto;
        animation: sentinelModalGpuSlideIn 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      [data-sentinel-modal="in-fade"] > * {
        pointer-events: auto;
        animation: sentinelModalGpuFadeIn 295ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      [data-sentinel-modal="out"] > * {
        pointer-events: none;
        animation: sentinelModalGpuOut 215ms cubic-bezier(0.4, 0, 0.2, 1) both;
      }
    `;
    document.head.appendChild(styleEl);
  } catch (_) {}
}

/**
 * Modal Liquid Glass de latencia cero (1 solo commit síncrono con createPortal directo):
 * - Evita `<Modal>` de react-native-web (cuyo `ModalAnimation` envuelve en `opacity: 0` por 2 renders).
 * - Renderiza el fondo `backdrop-filter: blur(12px)` en el Frame 1 (0ms) en `opacity: 1` fijo,
 *   mientras la tarjeta hija flota encima a 120fps en el compositor GPU (`translate3d` / `scale`).
 */
export const AnimatedBlurModal = ({
  visible,
  onRequestClose,
  blurPx = 12,
  saturatePct = 145,
  tintColor = 'rgba(4, 7, 15, 0.66)',
  overlayStyle,
  contentContainerStyle,
  animationVariant = 'scale', // 'scale' | 'slide' | 'fade'
  dismissOnBackdropPress = false,
  enterDurationMs = 300,
  exitDurationMs = 215,
  children
}) => {
  const isWeb = Platform.OS === 'web' || typeof document !== 'undefined';
  if (isWeb) {
    ensureModalKeyframes();
  }

  const [keepMountedForExit, setKeepMountedForExit] = useState(false);
  const prevVisibleRef = useRef(Boolean(visible));
  const progressAnim = useRef(new Animated.Value(0)).current;
  const closeTimerRef = useRef(null);

  const isClosingNow = !visible && (prevVisibleRef.current || keepMountedForExit);
  const shouldRender = Boolean(visible || isClosingNow);

  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (visible) {
      prevVisibleRef.current = true;
      setKeepMountedForExit(true);
      if (!isWeb) {
        progressAnim.stopAnimation();
        progressAnim.setValue(0);
        Animated.timing(progressAnim, {
          toValue: 1,
          duration: enterDurationMs,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        }).start();
      }
    } else if (prevVisibleRef.current || keepMountedForExit) {
      prevVisibleRef.current = false;
      if (!isWeb) {
        progressAnim.stopAnimation();
        Animated.timing(progressAnim, {
          toValue: 0,
          duration: exitDurationMs,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true
        }).start();
      }

      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setKeepMountedForExit(false);
      }, exitDurationMs + 15);
    }

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [visible]);

  useEffect(() => {
    if (!isWeb || !visible || !onRequestClose) return undefined;
    const onKeyUp = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onRequestClose();
      }
    };
    document.addEventListener('keyup', onKeyUp, false);
    return () => document.removeEventListener('keyup', onKeyUp, false);
  }, [isWeb, visible, onRequestClose]);

  useLayoutEffect(() => {
    if (!isWeb || !shouldRender || typeof window === 'undefined') return undefined;
    window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ =
      Number(window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ || 0) + 1;
    return () => {
      window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ = Math.max(
        0,
        Number(window.__SENTINEL_ACTIVE_BLUR_OVERLAYS__ || 1) - 1
      );
    };
  }, [isWeb, shouldRender]);

  if (!shouldRender) return null;

  const safeBlurPx = Math.min(13, Math.max(6, Number(blurPx) || 12));
  const safeSatPct = Math.min(150, Number(saturatePct) || 145);

  if (isWeb && typeof document !== 'undefined' && document.body) {
    const webBackdropStyle = {
      position: 'fixed',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 9998,
      backgroundColor: tintColor,
      backdropFilter: `blur(${safeBlurPx}px) saturate(${safeSatPct}%)`,
      WebkitBackdropFilter: `blur(${safeBlurPx}px) saturate(${safeSatPct}%)`,
      transform: 'none',
      animation: visible
        ? 'sentinelModalBackdropIn 230ms cubic-bezier(0.22, 1, 0.36, 1) both'
        : `sentinelModalBackdropOut ${exitDurationMs}ms ease both`,
      pointerEvents: visible ? 'auto' : 'none',
      cursor: dismissOnBackdropPress ? 'pointer' : 'default'
    };

    return createPortal(
      <>
        <div
          data-sentinel-backdrop="modal"
          style={webBackdropStyle}
          onClick={dismissOnBackdropPress ? onRequestClose : undefined}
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
            flexDirection: 'column',
            pointerEvents: 'none'
          }}
        >
          <View
            dataSet={{ sentinelModal: visible ? `in-${animationVariant}` : 'out' }}
            style={[
              styles.overlayContent,
              overlayStyle,
              contentContainerStyle,
              { pointerEvents: visible ? 'box-none' : 'none' }
            ]}
            pointerEvents={visible ? 'box-none' : 'none'}
          >
            {children}
          </View>
        </div>
      </>,
      document.body
    );
  }

  const contentTransform =
    animationVariant === 'slide'
      ? [
          {
            translateY: progressAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [28, 0]
            })
          }
        ]
      : animationVariant === 'fade'
        ? [
            {
              translateY: progressAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [8, 0]
              })
            }
          ]
        : [
            {
              scale: progressAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0.955, 1]
              })
            },
            {
              translateY: progressAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [10, 0]
              })
            }
          ];

  return (
    <Modal
      visible={shouldRender}
      transparent
      animationType="none"
      onRequestClose={onRequestClose}
    >
      <View style={styles.root}>
        {dismissOnBackdropPress ? (
          <TouchableWithoutFeedback onPress={onRequestClose}>
            <Animated.View
              style={[
                styles.backdrop,
                { backgroundColor: tintColor, opacity: progressAnim }
              ]}
            />
          </TouchableWithoutFeedback>
        ) : (
          <Animated.View
            style={[
              styles.backdrop,
              { backgroundColor: tintColor, opacity: progressAnim }
            ]}
            pointerEvents="auto"
          />
        )}

        <Animated.View
          style={[
            styles.overlayContent,
            overlayStyle,
            contentContainerStyle,
            {
              zIndex: 2,
              opacity: progressAnim,
              transform: contentTransform
            }
          ]}
          pointerEvents="box-none"
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative'
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject
  },
  overlayContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20
  }
});
