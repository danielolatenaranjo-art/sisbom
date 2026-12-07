import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

/**
 * Cortina óptica de Blur Progresivo (Progressive Backdrop Blur) acelerada por GPU.
 * Superpone 4 bandas graduales de `backdrop-filter` con máscaras lineales solapadas
 * + velo atmosférico suave para disolver tarjetas, listas y mapas sin cortes duros,
 * manteniendo 60/120 fps y `pointerEvents="none"` (100% táctil debajo).
 */
export const ProgressiveBlurEdge = ({
  direction = 'bottom', // 'top' | 'bottom'
  height = 96,
  isDarkMode = true,
  maxBlurPx = 20,
  tintAlpha = 0.72,
  zIndex = 25,
  style
}) => {
  const isTop = direction === 'top';
  const dirCss = isTop ? 'to top' : 'to bottom';

  const b1 = Math.max(1, +(maxBlurPx * 0.12).toFixed(1));
  const b2 = Math.max(2, +(maxBlurPx * 0.32).toFixed(1));
  const b3 = Math.max(5, +(maxBlurPx * 0.62).toFixed(1));
  const b4 = Math.max(8, +maxBlurPx.toFixed(1));

  const baseRgb = isDarkMode ? '6, 9, 17' : '248, 250, 252';
  const midAlpha = +(tintAlpha * 0.42).toFixed(3);
  const endAlpha = +tintAlpha.toFixed(3);

  const containerPosStyle = isTop
    ? { top: 0, left: 0, right: 0, height, zIndex }
    : { bottom: 0, left: 0, right: 0, height, zIndex };

  if (Platform.OS !== 'web') {
    const colors = isTop
      ? [`rgba(${baseRgb}, ${endAlpha})`, `rgba(${baseRgb}, ${midAlpha})`, `rgba(${baseRgb}, 0)`]
      : [`rgba(${baseRgb}, 0)`, `rgba(${baseRgb}, ${midAlpha})`, `rgba(${baseRgb}, ${endAlpha})`];
    return (
      <View pointerEvents="none" style={[styles.baseWrap, containerPosStyle, style]}>
        <LinearGradient colors={colors} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
      </View>
    );
  }

  const layers = [
    {
      blur: `blur(${b1}px)`,
      mask: `linear-gradient(${dirCss}, rgba(0,0,0,0) 0%, rgba(0,0,0,0.85) 32%, rgba(0,0,0,1) 62%)`
    },
    {
      blur: `blur(${b2}px) saturate(120%)`,
      mask: `linear-gradient(${dirCss}, rgba(0,0,0,0) 18%, rgba(0,0,0,0.85) 54%, rgba(0,0,0,1) 82%)`
    },
    {
      blur: `blur(${b3}px) saturate(140%)`,
      mask: `linear-gradient(${dirCss}, rgba(0,0,0,0) 40%, rgba(0,0,0,0.88) 76%, rgba(0,0,0,1) 96%)`
    },
    {
      blur: `blur(${b4}px) saturate(165%)`,
      mask: `linear-gradient(${dirCss}, rgba(0,0,0,0) 64%, rgba(0,0,0,1) 100%)`
    }
  ];

  const tintGradient = `linear-gradient(${dirCss}, rgba(${baseRgb}, 0) 0%, rgba(${baseRgb}, ${midAlpha}) 58%, rgba(${baseRgb}, ${endAlpha}) 100%)`;

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        ...(isTop ? { top: 0 } : { bottom: 0 }),
        height: typeof height === 'number' ? `${height}px` : height,
        zIndex,
        pointerEvents: 'none',
        overflow: 'visible'
      }}
    >
      {layers.map((layer, idx) => (
        <div
          key={idx}
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            backdropFilter: layer.blur,
            WebkitBackdropFilter: layer.blur,
            maskImage: layer.mask,
            WebkitMaskImage: layer.mask
          }}
        />
      ))}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          backgroundImage: tintGradient
        }}
      />
    </div>
  );
};

const styles = StyleSheet.create({
  baseWrap: {
    position: 'absolute'
  }
});

export default ProgressiveBlurEdge;
