import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  StyleSheet,
  Platform,
  Animated,
  Easing,
  TouchableWithoutFeedback
} from 'react-native';

/**
 * Modal con transición progresiva real de desenfoque de fondo (Liquid Glass) en entrada y salida.
 * Evita animationType="fade" de react-native-web (cuyo contenedor padre con opacity < 1 bloquea
 * backdrop-filter hasta el último frame y genera un corte brusco de 0px a 16px).
 */
export const AnimatedBlurModal = ({
  visible,
  onRequestClose,
  blurPx = 18,
  saturatePct = 150,
  tintColor = 'rgba(4, 7, 15, 0.66)',
  overlayStyle,
  contentContainerStyle,
  animationVariant = 'scale', // 'scale' | 'slide' | 'fade'
  dismissOnBackdropPress = false,
  enterDurationMs = 260,
  exitDurationMs = 210,
  children
}) => {
  const [isMounted, setIsMounted] = useState(Boolean(visible));
  const [isEntered, setIsEntered] = useState(false);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const closeTimerRef = useRef(null);
  const raf1Ref = useRef(null);
  const raf2Ref = useRef(null);

  useEffect(() => {
    const cancelPending = () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (typeof cancelAnimationFrame === 'function') {
        if (raf1Ref.current) cancelAnimationFrame(raf1Ref.current);
        if (raf2Ref.current) cancelAnimationFrame(raf2Ref.current);
      }
      raf1Ref.current = null;
      raf2Ref.current = null;
    };

    if (visible) {
      cancelPending();
      setIsMounted(true);
      setIsEntered(false);
      progressAnim.stopAnimation();
      progressAnim.setValue(0);

      if (typeof requestAnimationFrame === 'function') {
        raf1Ref.current = requestAnimationFrame(() => {
          raf2Ref.current = requestAnimationFrame(() => {
            setIsEntered(true);
          });
        });
      } else {
        setTimeout(() => setIsEntered(true), 16);
      }

      Animated.timing(progressAnim, {
        toValue: 1,
        duration: enterDurationMs,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true
      }).start();
    } else if (isMounted) {
      cancelPending();
      setIsEntered(false);
      progressAnim.stopAnimation();
      Animated.timing(progressAnim, {
        toValue: 0,
        duration: exitDurationMs,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true
      }).start();

      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setIsMounted(false);
      }, exitDurationMs + 25);
    }

    return cancelPending;
  }, [visible]);

  if (!isMounted) return null;

  const isWeb = Platform.OS === 'web' || typeof window !== 'undefined';
  const activeDur = visible ? enterDurationMs : exitDurationMs;

  const webBackdropStyle = isWeb
    ? {
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 1,
        backgroundColor: isEntered ? tintColor : 'rgba(4, 7, 15, 0)',
        backdropFilter: isEntered
          ? `blur(${blurPx}px) saturate(${saturatePct}%)`
          : 'blur(0px) saturate(100%)',
        WebkitBackdropFilter: isEntered
          ? `blur(${blurPx}px) saturate(${saturatePct}%)`
          : 'blur(0px) saturate(100%)',
        transition: `backdrop-filter ${activeDur}ms cubic-bezier(0.22, 1, 0.36, 1), -webkit-backdrop-filter ${activeDur}ms cubic-bezier(0.22, 1, 0.36, 1), background-color ${activeDur}ms cubic-bezier(0.22, 1, 0.36, 1)`,
        willChange: 'backdrop-filter, background-color',
        cursor: dismissOnBackdropPress ? 'pointer' : 'default'
      }
    : null;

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
      visible={isMounted}
      transparent
      animationType="none"
      onRequestClose={onRequestClose}
    >
      <View style={styles.root}>
        {isWeb ? (
          <div
            style={webBackdropStyle}
            onClick={dismissOnBackdropPress ? onRequestClose : undefined}
          />
        ) : dismissOnBackdropPress ? (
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
