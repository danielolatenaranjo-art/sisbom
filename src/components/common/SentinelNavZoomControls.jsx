import React from 'react';
import { View, TouchableOpacity, Platform } from 'react-native';
import { Plus, Minus } from 'lucide-react-native';

/**
 * Controles de Zoom (+) y (-) reutilizados 1:1 del diseño oficial de SENTINEL NAV
 * (`CarPlayTacticalMap.jsx` `.nav-liquid-glass`: cápsula vertical `w-16 p-1 rounded-2xl gap-1`
 * con botones apilados `w-14 h-11 rounded-xl` e íconos `Plus`/`Minus` `strokeWidth={2.8}`),
 * adaptados automáticamente a Modo Oscuro, Modo Claro y Modo Rosado de SENTINEL ONE.
 */
export const SentinelNavZoomControls = ({
  onZoomIn,
  onZoomOut,
  isDarkMode = true,
  isPinkMode = false,
  compact = false,
  style
}) => {
  const capsuleBg = isPinkMode
    ? 'rgba(42, 8, 30, 0.90)'
    : isDarkMode
      ? 'rgba(12, 18, 31, 0.90)'
      : 'rgba(255, 255, 255, 0.92)';

  const capsuleBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.40)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.20)'
      : 'rgba(15, 23, 42, 0.20)';

  const btnBg = isPinkMode
    ? 'rgba(255, 255, 255, 0.10)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(15, 23, 42, 0.06)';

  const btnBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.24)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.10)'
      : 'rgba(15, 23, 42, 0.10)';

  const iconColor = isPinkMode ? '#FDF2F8' : isDarkMode ? '#FFFFFF' : '#0F172A';

  const outerWidth = compact ? 48 : 64;
  const btnWidth = compact ? 40 : 56;
  const btnHeight = compact ? 34 : 44;
  const iconSize = compact ? 17 : 20;

  return (
    <View
      dataSet={{ sentinelNoTabSwipe: '1' }}
      style={[
        {
          width: outerWidth,
          padding: 4,
          borderRadius: compact ? 13 : 16,
          backgroundColor: capsuleBg,
          borderWidth: 1,
          borderColor: capsuleBorder,
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: isDarkMode ? 0.5 : 0.18,
          shadowRadius: 14,
          elevation: 10,
          ...(Platform.OS === 'web'
            ? {
                backdropFilter: 'blur(16px) saturate(165%)',
                WebkitBackdropFilter: 'blur(16px) saturate(165%)',
                boxShadow: isDarkMode
                  ? '0 10px 26px rgba(0, 0, 0, 0.54), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
                  : '0 10px 24px rgba(15, 23, 42, 0.20), inset 0 1px 0 rgba(255, 255, 255, 0.95)'
              }
            : {})
        },
        style
      ]}
    >
      <TouchableOpacity
        dataSet={{ rbPress: '1' }}
        onPress={onZoomIn}
        activeOpacity={0.78}
        style={{
          width: btnWidth,
          height: btnHeight,
          borderRadius: compact ? 10 : 12,
          backgroundColor: btnBg,
          borderWidth: 1,
          borderColor: btnBorder,
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <Plus size={iconSize} color={iconColor} strokeWidth={2.8} />
      </TouchableOpacity>

      <TouchableOpacity
        dataSet={{ rbPress: '1' }}
        onPress={onZoomOut}
        activeOpacity={0.78}
        style={{
          width: btnWidth,
          height: btnHeight,
          borderRadius: compact ? 10 : 12,
          backgroundColor: btnBg,
          borderWidth: 1,
          borderColor: btnBorder,
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <Minus size={iconSize} color={iconColor} strokeWidth={2.8} />
      </TouchableOpacity>
    </View>
  );
};
