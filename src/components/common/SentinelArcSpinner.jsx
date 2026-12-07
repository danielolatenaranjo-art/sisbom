import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';

const SPIN_KEYFRAME_ID = 'sentinel-arc-spinner-style';

function ensureWebSpinnerKeyframes() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(SPIN_KEYFRAME_ID)) return;
  const style = document.createElement('style');
  style.id = SPIN_KEYFRAME_ID;
  style.textContent = `
    @keyframes sentinelPureArcSpin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
  `;
  document.head.appendChild(style);
}

/**
 * Loader circular puro sin anillo guía gris de fondo.
 * Muestra únicamente el arco activo giratorio con terminación redondeada.
 */
export const SentinelArcSpinner = ({
  size = 38,
  color = '#EF4444',
  strokeWidth = 3.6,
  style
}) => {
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (Platform.OS === 'web') {
      ensureWebSpinnerKeyframes();
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 760,
        easing: Easing.linear,
        useNativeDriver: true
      })
    );
    loop.start();
    return () => loop.stop();
  }, [spinAnim]);

  if (Platform.OS === 'web') {
    const r = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * r;
    const arcLength = circumference * 0.32;
    return (
      <View
        style={[
          {
            width: size,
            height: size,
            alignItems: 'center',
            justifyContent: 'center'
          },
          style
        ]}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          style={{
            animation: 'sentinelPureArcSpin 0.75s linear infinite',
            overflow: 'visible',
            display: 'block'
          }}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
            strokeDashoffset={0}
          />
        </svg>
      </View>
    );
  }

  const rotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg']
  });

  return (
    <Animated.View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: strokeWidth,
          borderTopColor: color,
          borderRightColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: 'transparent',
          transform: [{ rotate }]
        },
        style
      ]}
    />
  );
};
