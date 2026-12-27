import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';
import { useAuthStore } from '../../store/useAuthStore';
import {
  MapPin,
  CheckCircle2,
  Layers,
  Zap,
  Bell,
  ChevronRight
} from 'lucide-react-native';

export function readNativePermissionsStatus() {
  try {
    if (typeof window !== 'undefined') {
      if (window.AndroidApp?.getPermissionsStatusJson) {
        const raw = window.AndroidApp.getPermissionsStatusJson();
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            fineLocation: Boolean(parsed.fineLocation),
            backgroundLocation: Boolean(parsed.backgroundLocation),
            overlay: Boolean(parsed.overlay),
            batteryUnrestricted: Boolean(parsed.batteryUnrestricted),
            notifications: Boolean(parsed.notifications)
          };
        }
      }
      if (window.__SENTINEL_IOS_PERMS__) {
        const p = window.__SENTINEL_IOS_PERMS__;
        return {
          fineLocation: Boolean(p.fineLocation),
          backgroundLocation: Boolean(p.backgroundLocation),
          overlay: true,
          batteryUnrestricted: true,
          notifications: Boolean(p.notifications),
          locNotDetermined: p.locNotDetermined !== false,
          notifNotDetermined: p.notifNotDetermined !== false
        };
      }
    }
  } catch (e) {}
  return {
    fineLocation: false,
    backgroundLocation: false,
    overlay: false,
    batteryUnrestricted: false,
    notifications: false,
    locNotDetermined: true,
    notifNotDetermined: true
  };
}

export const LocationDisclosureModal = ({ visible, onAccept, onDecline }) => {
  const { isDarkMode, isPinkMode } = useAuthStore();
  const [perms, setPerms] = useState(() => readNativePermissionsStatus());
  const isIos =
    typeof window !== 'undefined' &&
    Boolean(window.webkit?.messageHandlers?.iOSApp || window.__SENTINEL_PLATFORM__ === 'ios');

  const refreshPerms = useCallback(() => {
    const next = readNativePermissionsStatus();
    setPerms(next);
    return next;
  }, []);

  useEffect(() => {
    if (!visible) return;

    const checkAndAutoClose = () => {
      const updated = refreshPerms();
      const satisfied = isIos
        ? Boolean(!updated.locNotDetermined && !updated.notifNotDetermined)
        : Boolean(
            updated.notifications &&
              updated.backgroundLocation &&
              updated.overlay &&
              updated.batteryUnrestricted
          );
      if (satisfied) {
        if (onAccept) onAccept(updated);
        return true;
      }
      return false;
    };

    if (checkAndAutoClose()) return;

    const handler = () => {
      checkAndAutoClose();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('sentinelPermissionsChanged', handler);
    }
    const interval = setInterval(checkAndAutoClose, 1000);

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('sentinelPermissionsChanged', handler);
      }
      clearInterval(interval);
    };
  }, [visible, refreshPerms, onAccept]);

  const handleRequestNotifications = () => {
    try {
      if (typeof window !== 'undefined') {
        if (window.AndroidApp?.requestNotificationsPermission) {
          window.AndroidApp.requestNotificationsPermission();
          return;
        }
        if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
          window.webkit.messageHandlers.iOSApp.postMessage({
            action: 'requestNotificationsPermission'
          });
          return;
        }
      }
    } catch (e) {}
  };

  const handleRequestGpsAlways = () => {
    try {
      if (typeof window !== 'undefined') {
        if (window.AndroidApp?.requestLocationAlways) {
          window.AndroidApp.requestLocationAlways();
          return;
        }
        if (window.webkit?.messageHandlers?.iOSApp?.postMessage) {
          window.webkit.messageHandlers.iOSApp.postMessage({ action: 'requestLocationAlways' });
          return;
        }
      }
    } catch (e) {}
  };

  const handleRequestOverlay = () => {
    try {
      if (typeof window !== 'undefined' && window.AndroidApp?.requestOverlayPermission) {
        window.AndroidApp.requestOverlayPermission();
      }
    } catch (e) {}
  };

  const handleRequestBattery = () => {
    try {
      if (typeof window !== 'undefined' && window.AndroidApp?.requestBatteryUnrestricted) {
        window.AndroidApp.requestBatteryUnrestricted();
      }
    } catch (e) {}
  };

  const isIosLocationOk = Boolean(perms.backgroundLocation || perms.fineLocation);

  const allRequiredGranted = isIos
    ? Boolean(perms.notifications && isIosLocationOk)
    : Boolean(
        perms.notifications &&
          perms.backgroundLocation &&
          perms.overlay &&
          perms.batteryUnrestricted
      );

  const getPrimaryButtonLabel = () => {
    if (isIos) return 'Continuar';
    if (allRequiredGranted) return 'CONTINUAR A LA APP';
    if (!perms.notifications) return 'ACTIVAR NOTIFICACIONES';
    if (!perms.backgroundLocation) return 'ACTIVAR UBICACIÓN (TODO EL TIEMPO)';
    if (!perms.overlay) return 'ACTIVAR MOSTRAR SOBRE OTRAS APPS';
    if (!perms.batteryUnrestricted) return 'ACTIVAR BATERÍA SIN RESTRICCIÓN';
    return 'ACEPTAR Y ACTIVAR PERMISOS';
  };

  const handlePrimaryAction = () => {
    const current = refreshPerms();

    if (isIos && typeof window !== 'undefined' && window.webkit?.messageHandlers?.iOSApp?.postMessage) {
      if (onAccept) onAccept(current);
      try {
        window.webkit.messageHandlers.iOSApp.postMessage({
          action: 'requestInitialIosPermissions'
        });
      } catch (_) {}
      return;
    }

    if (typeof window !== 'undefined' && window.AndroidApp) {
      if (!current.notifications) {
        handleRequestNotifications();
        return;
      }
      if (!current.backgroundLocation) {
        handleRequestGpsAlways();
        return;
      }
      if (!current.overlay) {
        handleRequestOverlay();
        return;
      }
      if (!current.batteryUnrestricted) {
        handleRequestBattery();
        return;
      }
    }

    if (onAccept) onAccept(current);
  };

  const themeColors = isPinkMode
    ? {
        tint: 'rgba(18, 4, 15, 0.64)',
        cardBg: 'rgba(46, 8, 33, 0.90)',
        cardBorder: 'rgba(244, 114, 182, 0.44)',
        iconCircleBg: 'rgba(236, 72, 153, 0.22)',
        iconCircleBorder: 'rgba(244, 114, 182, 0.42)',
        iconColor: '#F9A8D4',
        title: '#FDF2F8',
        body: '#FCE7F3',
        muted: '#FBCFE8',
        divider: 'rgba(244, 114, 182, 0.24)',
        permPendingBg: 'rgba(68, 12, 48, 0.60)',
        permPendingBorder: 'rgba(244, 114, 182, 0.34)',
        permActiveBg: 'rgba(88, 18, 62, 0.56)',
        permActiveBorder: 'rgba(52, 211, 153, 0.52)',
        permIconBg: 'rgba(236, 72, 153, 0.20)',
        permIconColor: '#F9A8D4',
        pillBg: '#DB2777',
        pillBorder: 'rgba(251, 207, 232, 0.55)',
        acceptPendingBg: '#DB2777',
        acceptPendingBorder: 'rgba(251, 207, 232, 0.55)',
        declineBg: 'rgba(88, 18, 62, 0.36)',
        declineBorder: 'rgba(244, 114, 182, 0.30)',
        declineText: '#F9A8D4'
      }
    : isDarkMode
      ? {
          tint: 'rgba(4, 7, 15, 0.72)',
          cardBg: 'rgba(11, 17, 32, 0.88)',
          cardBorder: 'rgba(255, 255, 255, 0.16)',
          iconCircleBg: 'rgba(255, 255, 255, 0.06)',
          iconCircleBorder: 'rgba(255, 255, 255, 0.14)',
          iconColor: '#E2E8F0',
          title: '#FFFFFF',
          body: '#CBD5E1',
          muted: '#94A3B8',
          divider: 'rgba(255, 255, 255, 0.10)',
          permPendingBg: 'rgba(30, 41, 59, 0.55)',
          permPendingBorder: 'rgba(255, 255, 255, 0.12)',
          permActiveBg: 'rgba(30, 41, 59, 0.75)',
          permActiveBorder: 'rgba(16, 185, 129, 0.35)',
          permIconBg: 'rgba(255, 255, 255, 0.06)',
          permIconColor: '#CBD5E1',
          pillBg: 'rgba(255, 255, 255, 0.12)',
          pillBorder: 'rgba(255, 255, 255, 0.20)',
          acceptPendingBg: '#1E293B',
          acceptPendingBorder: 'rgba(255, 255, 255, 0.22)',
          declineBg: 'rgba(255, 255, 255, 0.04)',
          declineBorder: 'rgba(255, 255, 255, 0.10)',
          declineText: '#94A3B8'
        }
      : {
          tint: 'rgba(15, 23, 42, 0.36)',
          cardBg: 'rgba(255, 255, 255, 0.94)',
          cardBorder: 'rgba(15, 23, 42, 0.12)',
          iconCircleBg: '#FEF2F2',
          iconCircleBorder: 'rgba(220, 38, 38, 0.22)',
          iconColor: '#DC2626',
          title: '#0F172A',
          body: '#334155',
          muted: '#475569',
          divider: 'rgba(15, 23, 42, 0.10)',
          permPendingBg: '#F8FAFC',
          permPendingBorder: '#CBD5E1',
          permActiveBg: '#ECFDF5',
          permActiveBorder: 'rgba(16, 185, 129, 0.45)',
          permIconBg: '#E2E8F0',
          permIconColor: '#334155',
          pillBg: '#DC2626',
          pillBorder: '#B91C1C',
          acceptPendingBg: '#DC2626',
          acceptPendingBorder: '#B91C1C',
          declineBg: '#F1F5F9',
          declineBorder: '#CBD5E1',
          declineText: '#475569'
        };

  return (
    <AnimatedBlurModal
      visible={Boolean(visible)}
      onRequestClose={isIos ? () => {} : onDecline}
      blurPx={20}
      saturatePct={160}
      tintColor={themeColors.tint}
      overlayStyle={styles.overlay}
    >
      <View
        style={[
          styles.card,
          {
            backgroundColor: themeColors.cardBg,
            borderColor: themeColors.cardBorder
          }
        ]}
      >
          {/* Cabecera */}
          <View style={styles.header}>
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: themeColors.iconCircleBg,
                  borderColor: themeColors.iconCircleBorder
                }
              ]}
            >
              <MapPin size={22} color={themeColors.iconColor} />
            </View>
            <View style={styles.headerText}>
              <Text style={[styles.title, { color: themeColors.title }]}>
                {isIos ? 'Permisos de la aplicación' : 'Aviso de uso de ubicación y permisos'}
              </Text>
            </View>
          </View>

          <View style={[styles.headerDivider, { backgroundColor: themeColors.divider }]} />

          {/* Contenido con texto justificado de lado a lado */}
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
          >
            <Text style={[styles.sectionHeading, { color: themeColors.title }]}>
              ¿Por qué Sentinel One solicita notificaciones y ubicación?
            </Text>

            <Text style={[styles.justifiedParagraph, { color: themeColors.body }]}>
              Sentinel One recibe alertas de emergencia y recopila datos de ubicación en tiempo real para permitir el despacho, el cálculo de rutas al cuartel o incidente y la confirmación de llegada y seguridad del bombero, incluso cuando la aplicación está en segundo plano durante una emergencia activa.
            </Text>

            <Text style={[styles.justifiedParagraph, { color: themeColors.body }]}>
              <Text style={[styles.boldLabel, { color: themeColors.title }]}>Despacho y seguridad: </Text>
              Permite recibir el tono de alarma y conocer el arribo de bomberos y su ubicación en el perímetro de la emergencia.
            </Text>

            <Text style={[styles.justifiedParagraph, { color: themeColors.body }]}>
              <Text style={[styles.boldLabel, { color: themeColors.title }]}>Privacidad protegida: </Text>
              Sus datos de ubicación son de uso exclusivo institucional para emergencias y jamás se comparten con terceros ni fines publicitarios.
            </Text>

            <View style={[styles.sectionDivider, { backgroundColor: themeColors.divider }]} />

            {/* Lista de Permisos según Sistema Operativo */}
            <Text style={[styles.sectionTitle, { color: themeColors.title }]}>
              {isIos
                ? 'A continuación el sistema solicitará los siguientes permisos:'
                : 'Active estos 4 permisos en su teléfono para continuar:'}
            </Text>

            {isIos ? (
              <>
                <View
                  style={[
                    styles.permCard,
                    {
                      backgroundColor: themeColors.permPendingBg,
                      borderColor: themeColors.permPendingBorder
                    }
                  ]}
                >
                  <View style={[styles.permIconBox, { backgroundColor: themeColors.permIconBg }]}>
                    <Bell size={18} color={themeColors.permIconColor} />
                  </View>
                  <View style={styles.permInfo}>
                    <Text style={[styles.permTitle, { color: themeColors.title }]}>1. Notificaciones de Emergencia</Text>
                    <Text style={[styles.permDesc, { color: themeColors.muted }]}>
                      Permite recibir alarmas de despacho, citaciones y avisos operativos de la Central de Alarmas.
                    </Text>
                  </View>
                </View>

                <View
                  style={[
                    styles.permCard,
                    {
                      backgroundColor: themeColors.permPendingBg,
                      borderColor: themeColors.permPendingBorder
                    }
                  ]}
                >
                  <View style={[styles.permIconBox, { backgroundColor: themeColors.permIconBg }]}>
                    <MapPin size={18} color={themeColors.permIconColor} />
                  </View>
                  <View style={styles.permInfo}>
                    <Text style={[styles.permTitle, { color: themeColors.title }]}>2. Ubicación en Emergencias</Text>
                    <Text style={[styles.permDesc, { color: themeColors.muted }]}>
                      Permite calcular distancia y ruta hacia el cuartel o emergencia y coordinar la llegada de unidades.
                    </Text>
                  </View>
                </View>
              </>
            ) : (
              <>
                {/* 1. Notificaciones de Emergencia (Android) */}
                <TouchableOpacity
                  style={[
                    styles.permCard,
                    {
                      backgroundColor: perms.notifications ? themeColors.permActiveBg : themeColors.permPendingBg,
                      borderColor: perms.notifications ? themeColors.permActiveBorder : themeColors.permPendingBorder
                    }
                  ]}
                  activeOpacity={0.8}
                  onPress={handleRequestNotifications}
                >
                  <View style={[styles.permIconBox, { backgroundColor: themeColors.permIconBg }]}>
                    <Bell size={18} color={themeColors.permIconColor} />
                  </View>
                  <View style={styles.permInfo}>
                    <Text style={[styles.permTitle, { color: themeColors.title }]}>1. Notificaciones de Emergencia</Text>
                    <Text style={[styles.permDesc, { color: themeColors.muted }]}>
                      Permite sonar y mostrar alertas de despacho y cambios de estado.
                    </Text>
                  </View>
                  {perms.notifications ? (
                    <CheckCircle2 size={20} color="#10B981" />
                  ) : (
                    <View
                      style={[
                        styles.activatePill,
                        { backgroundColor: themeColors.pillBg, borderColor: themeColors.pillBorder }
                      ]}
                    >
                      <Text style={styles.activatePillText}>Activar</Text>
                      <ChevronRight size={13} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>

                {/* 2. Ubicación GPS: Permitir todo el tiempo (Android) */}
                <TouchableOpacity
                  style={[
                    styles.permCard,
                    {
                      backgroundColor: perms.backgroundLocation ? themeColors.permActiveBg : themeColors.permPendingBg,
                      borderColor: perms.backgroundLocation ? themeColors.permActiveBorder : themeColors.permPendingBorder
                    }
                  ]}
                  activeOpacity={0.8}
                  onPress={handleRequestGpsAlways}
                >
                  <View style={[styles.permIconBox, { backgroundColor: themeColors.permIconBg }]}>
                    <MapPin size={18} color={themeColors.permIconColor} />
                  </View>
                  <View style={styles.permInfo}>
                    <Text style={[styles.permTitle, { color: themeColors.title }]}>2. Ubicación GPS: &quot;Permitir todo el tiempo&quot;</Text>
                    <Text style={[styles.permDesc, { color: themeColors.muted }]}>
                      {perms.fineLocation && !perms.backgroundLocation
                        ? 'Falta el permiso en segundo plano. Presione aquí y en Ubicación elija "Permitir todo el tiempo".'
                        : 'Al abrirse los ajustes de Ubicación, debe elegir la opción "Permitir todo el tiempo".'}
                    </Text>
                  </View>
                  {perms.backgroundLocation ? (
                    <CheckCircle2 size={20} color="#10B981" />
                  ) : (
                    <View
                      style={[
                        styles.activatePill,
                        { backgroundColor: themeColors.pillBg, borderColor: themeColors.pillBorder }
                      ]}
                    >
                      <Text style={styles.activatePillText}>Activar</Text>
                      <ChevronRight size={13} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>

                {/* 3. Mostrar sobre otras aplicaciones (Exclusivo Android) */}
                <TouchableOpacity
                  style={[
                    styles.permCard,
                    {
                      backgroundColor: perms.overlay ? themeColors.permActiveBg : themeColors.permPendingBg,
                      borderColor: perms.overlay ? themeColors.permActiveBorder : themeColors.permPendingBorder
                    }
                  ]}
                  activeOpacity={0.8}
                  onPress={handleRequestOverlay}
                >
                  <View style={[styles.permIconBox, { backgroundColor: themeColors.permIconBg }]}>
                    <Layers size={18} color={themeColors.permIconColor} />
                  </View>
                  <View style={styles.permInfo}>
                    <Text style={[styles.permTitle, { color: themeColors.title }]}>3. Mostrar sobre otras aplicaciones</Text>
                    <Text style={[styles.permDesc, { color: themeColors.muted }]}>
                      Busque &quot;SENTINEL ONE&quot; en la lista y active el interruptor para ver la alarma sobre pantalla bloqueada.
                    </Text>
                  </View>
                  {perms.overlay ? (
                    <CheckCircle2 size={20} color="#10B981" />
                  ) : (
                    <View
                      style={[
                        styles.activatePill,
                        { backgroundColor: themeColors.pillBg, borderColor: themeColors.pillBorder }
                      ]}
                    >
                      <Text style={styles.activatePillText}>Activar</Text>
                      <ChevronRight size={13} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>

                {/* 4. Encendido y segundo plano 24/7 (Exclusivo Android) */}
                <TouchableOpacity
                  style={[
                    styles.permCard,
                    {
                      backgroundColor: perms.batteryUnrestricted ? themeColors.permActiveBg : themeColors.permPendingBg,
                      borderColor: perms.batteryUnrestricted ? themeColors.permActiveBorder : themeColors.permPendingBorder
                    }
                  ]}
                  activeOpacity={0.8}
                  onPress={handleRequestBattery}
                >
                  <View style={[styles.permIconBox, { backgroundColor: themeColors.permIconBg }]}>
                    <Zap size={18} color={themeColors.permIconColor} />
                  </View>
                  <View style={styles.permInfo}>
                    <Text style={[styles.permTitle, { color: themeColors.title }]}>4. Batería sin restricciones 24/7</Text>
                    <Text style={[styles.permDesc, { color: themeColors.muted }]}>
                      Presione &quot;Permitir&quot; para que el teléfono no apague la alarma en la noche.
                    </Text>
                  </View>
                  {perms.batteryUnrestricted ? (
                    <CheckCircle2 size={20} color="#10B981" />
                  ) : (
                    <View
                      style={[
                        styles.activatePill,
                        { backgroundColor: themeColors.pillBg, borderColor: themeColors.pillBorder }
                      ]}
                    >
                      <Text style={styles.activatePillText}>Activar</Text>
                      <ChevronRight size={13} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>
              </>
            )}
          </ScrollView>

          {/* Botones de Acción */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={[
                styles.acceptButton,
                {
                  backgroundColor: themeColors.acceptPendingBg,
                  borderColor: themeColors.acceptPendingBorder
                },
                (allRequiredGranted || isIos) &&
                  (isPinkMode
                    ? { backgroundColor: '#DB2777', borderColor: 'rgba(251, 207, 232, 0.6)' }
                    : styles.acceptButtonReady)
              ]}
              activeOpacity={0.85}
              onPress={handlePrimaryAction}
            >
              <Text style={styles.acceptButtonText}>{getPrimaryButtonLabel()}</Text>
            </TouchableOpacity>

            {!isIos ? (
              <TouchableOpacity
                style={[
                  styles.declineButton,
                  {
                    backgroundColor: themeColors.declineBg,
                    borderColor: themeColors.declineBorder
                  }
                ]}
                activeOpacity={0.75}
                onPress={onDecline}
              >
                <Text style={[styles.declineButtonText, { color: themeColors.declineText }]}>AHORA NO</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
    </AnimatedBlurModal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'stretch',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingTop: 38,
    paddingBottom: 16
  },
  card: {
    flex: 1,
    width: '100%',
    backgroundColor: 'rgba(11, 17, 32, 0.68)',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 18,
    justifyContent: 'space-between',
    ...(typeof window !== 'undefined'
      ? {
          backdropFilter: 'blur(26px) saturate(180%)',
          WebkitBackdropFilter: 'blur(26px) saturate(180%)',
          boxShadow: '0 22px 48px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
        }
      : {})
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12
  },
  headerText: {
    flex: 1
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.2
  },
  headerDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    marginVertical: 14
  },
  scrollArea: {
    flex: 1,
    minHeight: 0
  },
  scrollContent: {
    paddingBottom: 8
  },
  sectionHeading: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8
  },
  justifiedParagraph: {
    fontSize: 12.5,
    lineHeight: 19,
    color: '#CBD5E1',
    textAlign: 'justify',
    marginBottom: 10
  },
  boldLabel: {
    fontWeight: '800',
    color: '#FFFFFF'
  },
  sectionDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    marginVertical: 10
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 10
  },
  permCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 9
  },
  permCardPending: {
    backgroundColor: 'rgba(30, 41, 59, 0.55)',
    borderColor: 'rgba(255, 255, 255, 0.12)'
  },
  permCardActive: {
    backgroundColor: 'rgba(30, 41, 59, 0.75)',
    borderColor: 'rgba(16, 185, 129, 0.35)'
  },
  permIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12
  },
  permInfo: {
    flex: 1,
    paddingRight: 8
  },
  permTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#F8FAFC'
  },
  permDesc: {
    fontSize: 11.2,
    lineHeight: 15.5,
    color: '#94A3B8',
    marginTop: 2
  },
  activatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.20)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8
  },
  activatePillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    marginRight: 2
  },
  footer: {
    paddingTop: 12,
    gap: 10
  },
  acceptButton: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center'
  },
  acceptButtonReady: {
    backgroundColor: '#059669',
    borderColor: 'rgba(16, 185, 129, 0.5)'
  },
  acceptButtonText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: 0.6
  },
  declineButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  declineButtonText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.5
  }
});
