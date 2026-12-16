import React, { useState, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Platform,
  PanResponder
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { ChevronsRight, CheckCircle2 } from 'lucide-react-native';

export const SentinelSlideButton = ({
  label = 'DESLIZAR PARA CONFIRMAR',
  sublabel = '',
  activeLabel = 'CONFIRMADO',
  variant = 'red', // 'red' | 'emerald' | 'amber'
  height = 50,
  active = false,
  disabled = false,
  isDarkMode = true,
  isPinkMode = false,
  icon = null,
  activeIcon = null,
  style = null,
  onSlideComplete
}) => {
  const isWeb = Platform.OS === 'web' || typeof document !== 'undefined';
  const thumbSize = Math.max(36, height - 8);
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const trackWidthRef = useRef(260);
  const dragStateRef = useRef({
    active: false,
    pointerId: null,
    startX: 0,
    maxTravel: 180,
    currentX: 0
  });

  const triggerConfirmFeedback = () => {
    try {
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(45);
      }
    } catch (_) {}
  };

  const palette = useMemo(() => {
    if (active) {
      return {
        trackBg: isDarkMode ? 'rgba(6, 78, 59, 0.56)' : 'rgba(209, 250, 229, 0.92)',
        trackBorder: isDarkMode ? 'rgba(52, 211, 153, 0.65)' : 'rgba(16, 185, 129, 0.65)',
        fillBg: 'rgba(16, 185, 129, 0.25)',
        thumbBg: '#10B981',
        thumbBorder: '#A7F3D0',
        textColor: isDarkMode ? '#6EE7B7' : '#065F46',
        subColor: isDarkMode ? '#A7F3D0' : '#047857'
      };
    }

    if (variant === 'emerald') {
      return {
        trackBg: isPinkMode
          ? 'rgba(62, 12, 45, 0.62)'
          : isDarkMode
            ? 'rgba(6, 46, 36, 0.62)'
            : 'rgba(236, 253, 245, 0.94)',
        trackBorder: isDarkMode ? 'rgba(52, 211, 153, 0.45)' : 'rgba(16, 185, 129, 0.48)',
        fillBg: isDarkMode ? 'rgba(16, 185, 129, 0.42)' : 'rgba(16, 185, 129, 0.28)',
        thumbBg: '#059669',
        thumbBorder: 'rgba(209, 250, 229, 0.85)',
        textColor: isDarkMode ? '#ECFDF5' : '#064E3B',
        subColor: isDarkMode ? '#6EE7B7' : '#047857'
      };
    }

    if (variant === 'amber') {
      return {
        trackBg: isDarkMode ? 'rgba(69, 26, 3, 0.68)' : 'rgba(254, 243, 199, 0.94)',
        trackBorder: isDarkMode ? 'rgba(251, 191, 36, 0.48)' : 'rgba(217, 119, 6, 0.48)',
        fillBg: isDarkMode ? 'rgba(217, 119, 6, 0.45)' : 'rgba(245, 158, 11, 0.28)',
        thumbBg: '#D97706',
        thumbBorder: 'rgba(254, 243, 199, 0.88)',
        textColor: isDarkMode ? '#FEF3C7' : '#78350F',
        subColor: isDarkMode ? '#FCD34D' : '#92400E'
      };
    }

    // Default 'red'
    return {
      trackBg: isPinkMode
        ? 'rgba(83, 14, 56, 0.68)'
        : isDarkMode
          ? 'rgba(69, 10, 10, 0.66)'
          : 'rgba(254, 226, 226, 0.92)',
      trackBorder: isPinkMode
        ? 'rgba(244, 114, 182, 0.55)'
        : isDarkMode
          ? 'rgba(248, 113, 113, 0.50)'
          : 'rgba(220, 38, 38, 0.45)',
      fillBg: isDarkMode ? 'rgba(220, 38, 38, 0.52)' : 'rgba(239, 68, 68, 0.26)',
      thumbBg: isPinkMode ? '#DB2777' : '#DC2626',
      thumbBorder: 'rgba(255, 255, 255, 0.85)',
      textColor: isDarkMode ? '#FFFFFF' : '#7F1D1D',
      subColor: isDarkMode ? '#FECACA' : '#B91C1C'
    };
  }, [active, variant, isDarkMode, isPinkMode]);

  const computeMaxTravel = () => Math.max(90, (trackWidthRef.current || 260) - thumbSize - 10);

  const finishDrag = (finalX, maxTravel) => {
    dragStateRef.current.active = false;
    setIsDragging(false);
    setOffsetX(0);
    if (!active && !disabled && maxTravel > 0 && finalX >= maxTravel * 0.78) {
      triggerConfirmFeedback();
      if (typeof onSlideComplete === 'function') {
        onSlideComplete();
      }
    }
  };

  // Respaldo nativo React Native (iOS/Android fuera de WebView)
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !isWeb && !active && !disabled,
        onMoveShouldSetPanResponder: (_, g) =>
          !isWeb && !active && !disabled && Math.abs(g.dx) > 4,
        onPanResponderGrant: () => {
          const maxT = computeMaxTravel();
          dragStateRef.current = {
            active: true,
            pointerId: null,
            startX: 0,
            maxTravel: maxT,
            currentX: 0
          };
          setIsDragging(true);
          setOffsetX(0);
        },
        onPanResponderMove: (_, g) => {
          if (!dragStateRef.current.active) return;
          const clamped = Math.max(0, Math.min(dragStateRef.current.maxTravel, g.dx));
          dragStateRef.current.currentX = clamped;
          setOffsetX(clamped);
        },
        onPanResponderRelease: () => {
          if (!dragStateRef.current.active) return;
          finishDrag(dragStateRef.current.currentX, dragStateRef.current.maxTravel);
        },
        onPanResponderTerminate: () => {
          dragStateRef.current.active = false;
          setIsDragging(false);
          setOffsetX(0);
        }
      }),
    [isWeb, active, disabled, thumbSize, onSlideComplete]
  );

  // Handlers WebView / WKWebView Pointer Events (60fps con captura exclusiva de puntero)
  const handleWebPointerDown = (e) => {
    if (active || disabled) return;
    if (e.button !== undefined && e.button !== 0) return;
    try {
      e.stopPropagation?.();
      e.currentTarget?.setPointerCapture?.(e.pointerId);
    } catch (_) {}
    const maxT = computeMaxTravel();
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      maxTravel: maxT,
      currentX: 0
    };
    setIsDragging(true);
    setOffsetX(0);
  };

  const handleWebPointerMove = (e) => {
    if (!dragStateRef.current.active || dragStateRef.current.pointerId !== e.pointerId) return;
    try {
      e.stopPropagation?.();
    } catch (_) {}
    const dx = Math.max(
      0,
      Math.min(dragStateRef.current.maxTravel, e.clientX - dragStateRef.current.startX)
    );
    dragStateRef.current.currentX = dx;
    setOffsetX(dx);
  };

  const handleWebPointerUp = (e) => {
    if (!dragStateRef.current.active || dragStateRef.current.pointerId !== e.pointerId) return;
    try {
      e.stopPropagation?.();
      e.currentTarget?.releasePointerCapture?.(e.pointerId);
    } catch (_) {}
    finishDrag(dragStateRef.current.currentX, dragStateRef.current.maxTravel);
  };

  if (active) {
    return (
      <View
        dataSet={{ sentinelNoTabSwipe: '1' }}
        style={[
          styles.trackBase,
          {
            height,
            borderRadius: Math.min(16, Math.round(height * 0.3)),
            backgroundColor: palette.trackBg,
            borderColor: palette.trackBorder,
            justifyContent: 'center',
            paddingHorizontal: 14
          },
          style
        ]}
      >
        <View style={styles.activeRow}>
          {activeIcon || <CheckCircle2 size={17} color={palette.textColor} />}
          <Text
            numberOfLines={1}
            style={[
              styles.labelText,
              {
                color: palette.textColor,
                fontSize: height >= 54 ? 12 : 11
              }
            ]}
          >
            {activeLabel}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View
      dataSet={{ sentinelNoTabSwipe: '1' }}
      onLayout={(ev) => {
        const w = ev?.nativeEvent?.layout?.width;
        if (w && w > 60) {
          trackWidthRef.current = w;
        }
      }}
      style={[
        styles.trackBase,
        {
          height,
          borderRadius: Math.min(16, Math.round(height * 0.3)),
          backgroundColor: palette.trackBg,
          borderColor: palette.trackBorder,
          opacity: disabled ? 0.52 : 1
        },
        isWeb ? { touchAction: 'none', userSelect: 'none' } : null,
        style
      ]}
    >
      {/* Relleno progresivo al deslizar */}
      <View
        pointerEvents="none"
        style={[
          styles.progressFill,
          {
            backgroundColor: palette.fillBg,
            width: offsetX > 3 ? offsetX + thumbSize + 6 : 0,
            opacity: offsetX > 3 ? 1 : 0
          },
          isWeb && !isDragging
            ? { transition: 'width 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease' }
            : null
        ]}
      />

      {/* Etiqueta central */}
      <View
        pointerEvents="none"
        style={[
          styles.centerLabelWrap,
          { paddingLeft: thumbSize + 12, paddingRight: 10 }
        ]}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.labelText,
            {
              color: palette.textColor,
              fontSize: height >= 54 ? 12 : 10.8
            }
          ]}
        >
          {label}
        </Text>
        {sublabel ? (
          <Text
            numberOfLines={1}
            style={[
              styles.sublabelText,
              {
                color: palette.subColor,
                fontSize: height >= 54 ? 9.8 : 9
              }
            ]}
          >
            {sublabel}
          </Text>
        ) : null}
      </View>

      {/* Pulgar deslizable (tocar sin arrastrar no ejecuta acción) */}
      {isWeb ? (
        <div
          data-sentinel-no-tab-swipe="1"
          onPointerDown={handleWebPointerDown}
          onPointerMove={handleWebPointerMove}
          onPointerUp={handleWebPointerUp}
          onPointerCancel={handleWebPointerUp}
          style={{
            position: 'absolute',
            left: 3,
            top: 3,
            width: thumbSize,
            height: thumbSize,
            borderRadius: Math.min(13, Math.round(thumbSize * 0.28)),
            backgroundColor: palette.thumbBg,
            border: `1.5px solid ${palette.thumbBorder}`,
            boxShadow: '0 4px 12px rgba(0,0,0,0.38)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transform: `translate3d(${offsetX}px, 0, 0)`,
            transition: isDragging
              ? 'none'
              : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
            touchAction: 'none',
            cursor: disabled ? 'not-allowed' : 'grab',
            zIndex: 5
          }}
        >
          {icon || <ChevronsRight size={height >= 54 ? 23 : 19} color="#FFFFFF" />}
        </div>
      ) : (
        <View
          {...panResponder.panHandlers}
          style={[
            styles.thumbBase,
            {
              width: thumbSize,
              height: thumbSize,
              borderRadius: Math.min(13, Math.round(thumbSize * 0.28)),
              backgroundColor: palette.thumbBg,
              borderColor: palette.thumbBorder,
              transform: [{ translateX: offsetX }]
            }
          ]}
        >
          {icon || <ChevronsRight size={height >= 54 ? 23 : 19} color="#FFFFFF" />}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  trackBase: {
    width: '100%',
    borderWidth: 1.2,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center'
  },
  progressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0
  },
  centerLabelWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2
  },
  labelText: {
    fontWeight: '900',
    letterSpacing: 0.55,
    textAlign: 'center'
  },
  sublabelText: {
    fontWeight: '800',
    letterSpacing: 0.45,
    marginTop: 1,
    textAlign: 'center'
  },
  thumbBase: {
    position: 'absolute',
    left: 3,
    top: 3,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5
  },
  activeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7
  }
});
