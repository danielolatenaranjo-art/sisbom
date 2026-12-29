import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Platform
} from 'react-native';
import { X, MapPin, Clock, Plus, Trash2, Sliders, HelpCircle } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';
import {
  SmoothCollapse,
  triggerClickSpark,
  emitSentinelToast
} from '../reactbits/ReactBitsKit';
import {
  useAuthStore,
  createDefaultStatusScheduleRule,
  normalizeStatusScheduleConfig
} from '../../store/useAuthStore';

export const AutoStatusConfigModal = ({ visible, onClose, onRequestHelp }) => {
  const {
    isDarkMode,
    isPinkMode = false,
    isComunaAutoAlertEnabled = true,
    setComunaAutoAlertEnabled,
    statusScheduleConfig,
    saveStatusScheduleConfig
  } = useAuthStore();

  const isWeb = Platform.OS === 'web' || typeof document !== 'undefined';

  const [comunaEnabledDraft, setComunaEnabledDraft] = useState(
    isComunaAutoAlertEnabled !== false
  );
  const [scheduleDraft, setScheduleDraft] = useState(() =>
    normalizeStatusScheduleConfig(statusScheduleConfig)
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setComunaEnabledDraft(isComunaAutoAlertEnabled !== false);
      setScheduleDraft(normalizeStatusScheduleConfig(statusScheduleConfig));
    }
  }, [visible, isComunaAutoAlertEnabled, statusScheduleConfig]);

  const triggerHaptic = (style = 'light') => {
    try {
      if (Platform.OS !== 'web') {
        if (style === 'success') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } else if (style === 'medium') {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        } else {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        }
      }
    } catch (_) {}
  };

  const primaryText = isPinkMode ? '#FDF2F8' : isDarkMode ? '#F8FAFC' : '#0F172A';
  const mutedText = isPinkMode ? '#F9A8D4' : isDarkMode ? '#94A3B8' : '#475569';
  const modalCardBg = isPinkMode
    ? 'rgba(42, 8, 30, 0.94)'
    : isDarkMode
      ? 'rgba(13, 19, 33, 0.94)'
      : '#FFFFFF';
  const modalCardBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.44)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.16)'
      : 'rgba(15, 23, 42, 0.14)';
  const sectionCardBg = isPinkMode
    ? 'rgba(68, 14, 48, 0.56)'
    : isDarkMode
      ? 'rgba(30, 41, 59, 0.55)'
      : '#F8FAFC';
  const sectionCardBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.32)'
    : isDarkMode
      ? 'rgba(255, 255, 255, 0.12)'
      : '#CBD5E1';
  const innerCardBg = isPinkMode
    ? 'rgba(28, 5, 20, 0.72)'
    : isDarkMode
      ? 'rgba(2, 6, 23, 0.66)'
      : '#FFFFFF';

  const handleSaveAll = async (e) => {
    if (isSaving) return;
    triggerHaptic('success');
    triggerClickSpark(e, '#10B981');
    setIsSaving(true);
    try {
      if (typeof setComunaAutoAlertEnabled === 'function') {
        await setComunaAutoAlertEnabled(Boolean(comunaEnabledDraft));
      }
      if (typeof saveStatusScheduleConfig === 'function') {
        await saveStatusScheduleConfig(scheduleDraft, {
          evaluateImmediate: true
        });
      }
      emitSentinelToast?.('Configuración automática guardada', 'success');
      if (onClose) onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const renderYesNoBadge = (isYes) => (
    <View
      style={[
        styles.yesNoPill,
        isYes
          ? {
              backgroundColor: isPinkMode
                ? 'rgba(236, 72, 153, 0.32)'
                : isDarkMode
                  ? 'rgba(16, 185, 129, 0.24)'
                  : '#DCFCE7',
              borderColor: isPinkMode ? '#F472B6' : '#10B981'
            }
          : {
              backgroundColor: isDarkMode
                ? 'rgba(148, 163, 184, 0.16)'
                : '#E2E8F0',
              borderColor: isDarkMode
                ? 'rgba(148, 163, 184, 0.32)'
                : '#CBD5E1'
            }
      ]}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: '900',
          letterSpacing: 0.6,
          color: isYes
            ? isPinkMode
              ? '#FBCFE8'
              : isDarkMode
                ? '#34D399'
                : '#15803D'
            : mutedText
        }}
      >
        {isYes ? 'SÍ' : 'NO'}
      </Text>
    </View>
  );

  return (
    <AnimatedBlurModal
      visible={Boolean(visible)}
      onRequestClose={onClose}
      animationVariant="scale"
      dismissOnBackdropPress={true}
      tintColor={
        isPinkMode
          ? 'rgba(18, 4, 15, 0.66)'
          : isDarkMode
            ? 'rgba(4, 7, 15, 0.68)'
            : 'rgba(15, 23, 42, 0.42)'
      }
    >
      <View
        style={[
          styles.modalCard,
          {
            backgroundColor: modalCardBg,
            borderColor: modalCardBorder
          }
        ]}
      >
        {/* CABECERA DEL MODAL */}
        <View style={styles.headerRow}>
          <View style={styles.headerTitleLeft}>
            <View
              style={[
                styles.headerIconBadge,
                {
                  backgroundColor: isPinkMode
                    ? 'rgba(236, 72, 153, 0.22)'
                    : isDarkMode
                      ? 'rgba(56, 189, 248, 0.16)'
                      : '#E0F2FE',
                  borderColor: isPinkMode
                    ? 'rgba(244, 114, 182, 0.45)'
                    : isDarkMode
                      ? 'rgba(56, 189, 248, 0.38)'
                      : '#7DD3FC'
                }
              ]}
            >
              <Sliders
                size={17}
                color={isPinkMode ? '#F472B6' : isDarkMode ? '#38BDF8' : '#0284C7'}
              />
            </View>
            <Text style={[styles.headerTitle, { color: primaryText }]} numberOfLines={1}>
              CONFIGURACIÓN AUTOMÁTICA
            </Text>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {typeof onRequestHelp === 'function' ? (
              <TouchableOpacity
                style={[
                  styles.closeBtn,
                  {
                    backgroundColor: sectionCardBg,
                    borderColor: sectionCardBorder
                  }
                ]}
                onPress={() => {
                  triggerHaptic('light');
                  onRequestHelp();
                }}
                accessibilityLabel="Ver explicación paso a paso"
                activeOpacity={0.75}
              >
                <HelpCircle
                  size={17}
                  color={isPinkMode ? '#F472B6' : isDarkMode ? '#38BDF8' : '#0284C7'}
                />
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={[
                styles.closeBtn,
                {
                  backgroundColor: sectionCardBg,
                  borderColor: sectionCardBorder
                }
              ]}
              onPress={() => {
                triggerHaptic('light');
                if (onClose) onClose();
              }}
              activeOpacity={0.75}
            >
              <X size={16} color={primaryText} />
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* 1. CAMBIO DE ESTADO AL SALIR O ENTRAR A LA COMUNA: SÍ / NO */}
          <TouchableOpacity
            style={[
              styles.toggleOptionCard,
              comunaEnabledDraft
                ? {
                    backgroundColor: isPinkMode
                      ? 'rgba(236, 72, 153, 0.18)'
                      : isDarkMode
                        ? 'rgba(16, 185, 129, 0.13)'
                        : '#ECFDF5',
                    borderColor: isPinkMode
                      ? 'rgba(244, 114, 182, 0.56)'
                      : isDarkMode
                        ? 'rgba(52, 211, 153, 0.45)'
                        : '#6EE7B7'
                  }
                : {
                    backgroundColor: sectionCardBg,
                    borderColor: sectionCardBorder
                  }
            ]}
            onPress={() => {
              triggerHaptic('medium');
              setComunaEnabledDraft((v) => !v);
            }}
            activeOpacity={0.82}
          >
            <View style={styles.optionLeftWrap}>
              <MapPin
                size={18}
                color={
                  comunaEnabledDraft
                    ? isPinkMode
                      ? '#F472B6'
                      : isDarkMode
                        ? '#34D399'
                        : '#059669'
                    : mutedText
                }
                style={{ marginRight: 10, flexShrink: 0 }}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionTitle, { color: primaryText }]}>
                  CAMBIO DE ESTADO AL SALIR O ENTRAR A LA COMUNA
                </Text>
                <Text style={[styles.optionSubtitle, { color: mutedText }]}>
                  Pasa solo a 0-8 al salir de la comuna (si estás 0-9) y vuelve a 0-9 al regresar.
                </Text>
              </View>
            </View>
            {renderYesNoBadge(comunaEnabledDraft)}
          </TouchableOpacity>

          {/* 2. CAMBIO DE HORARIO AUTOMÁTICO: SÍ / NO */}
          <View
            style={[
              styles.scheduleSectionWrap,
              {
                backgroundColor: sectionCardBg,
                borderColor: scheduleDraft.enabled
                  ? isPinkMode
                    ? 'rgba(244, 114, 182, 0.56)'
                    : isDarkMode
                      ? 'rgba(56, 189, 248, 0.45)'
                      : '#38BDF8'
                  : sectionCardBorder
              }
            ]}
          >
            <TouchableOpacity
              style={styles.scheduleHeaderToggle}
              onPress={() => {
                triggerHaptic('medium');
                setScheduleDraft((prev) => ({
                  ...prev,
                  enabled: !prev.enabled,
                  rules:
                    Array.isArray(prev.rules) && prev.rules.length > 0
                      ? prev.rules
                      : [createDefaultStatusScheduleRule(1)]
                }));
              }}
              activeOpacity={0.82}
            >
              <View style={styles.optionLeftWrap}>
                <Clock
                  size={18}
                  color={
                    scheduleDraft.enabled
                      ? isPinkMode
                        ? '#F472B6'
                        : isDarkMode
                          ? '#38BDF8'
                          : '#0284C7'
                      : mutedText
                  }
                  style={{ marginRight: 10, flexShrink: 0 }}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.optionTitle, { color: primaryText }]}>
                    CAMBIO DE HORARIO AUTOMÁTICO
                  </Text>
                  <Text style={[styles.optionSubtitle, { color: mutedText }]}>
                    Cambia automáticamente tu estado en los días y horas que definas.
                  </Text>
                </View>
              </View>
              {renderYesNoBadge(Boolean(scheduleDraft.enabled))}
            </TouchableOpacity>

            <SmoothCollapse open={Boolean(scheduleDraft.enabled)} durationMs={260}>
              <View style={styles.rulesListContainer}>
                {(scheduleDraft.rules || []).map((rule, rIdx) => {
                  const dayDefs = [
                    { d: 1, l: 'L' },
                    { d: 2, l: 'M' },
                    { d: 3, l: 'X' },
                    { d: 4, l: 'J' },
                    { d: 5, l: 'V' },
                    { d: 6, l: 'S' },
                    { d: 0, l: 'D' }
                  ];
                  const oppositeStatus = rule.targetStatus === '0-8' ? '0-9' : '0-8';
                  const updateRule = (patch) => {
                    setScheduleDraft((prev) => ({
                      ...prev,
                      enabled: true,
                      rules: (prev.rules || []).map((item, idx) =>
                        idx === rIdx ? { ...item, ...patch } : item
                      )
                    }));
                  };

                  return (
                    <View
                      key={rule.id || rIdx}
                      style={[
                        styles.ruleCard,
                        {
                          backgroundColor: innerCardBg,
                          borderColor: sectionCardBorder
                        }
                      ]}
                    >
                      <View style={styles.ruleHeaderRow}>
                        <Text style={[styles.ruleIndexTitle, { color: mutedText }]}>
                          HORARIO #{rIdx + 1}
                        </Text>
                        {(scheduleDraft.rules || []).length > 1 ? (
                          <TouchableOpacity
                            onPress={() => {
                              triggerHaptic('light');
                              setScheduleDraft((prev) => ({
                                ...prev,
                                rules: prev.rules.filter((_, idx) => idx !== rIdx)
                              }));
                            }}
                            style={{ padding: 4 }}
                          >
                            <Trash2 size={15} color="#EF4444" />
                          </TouchableOpacity>
                        ) : null}
                      </View>

                      {/* Días L M X J V S D */}
                      <View style={styles.daysRow}>
                        {dayDefs.map((dayItem) => {
                          const selected = (rule.days || []).includes(dayItem.d);
                          return (
                            <TouchableOpacity
                              key={dayItem.d}
                              onPress={() => {
                                triggerHaptic('light');
                                const curDays = Array.isArray(rule.days) ? rule.days : [];
                                const nextDays = selected
                                  ? curDays.filter((x) => x !== dayItem.d)
                                  : [...curDays, dayItem.d];
                                if (nextDays.length > 0) {
                                  updateRule({ days: nextDays });
                                }
                              }}
                              style={[
                                styles.dayBtn,
                                {
                                  backgroundColor: selected
                                    ? isPinkMode
                                      ? '#DB2777'
                                      : '#0284C7'
                                    : isDarkMode
                                      ? 'rgba(30, 41, 59, 0.85)'
                                      : '#F1F5F9',
                                  borderColor: selected
                                    ? isPinkMode
                                      ? '#F472B6'
                                      : '#38BDF8'
                                    : sectionCardBorder
                                }
                              ]}
                            >
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '900',
                                  color: selected ? '#FFFFFF' : primaryText
                                }}
                              >
                                {dayItem.l}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      {/* Estado objetivo: PASAR A 0-8 / PASAR A 0-9 */}
                      <View style={styles.targetStatusRow}>
                        {['0-8', '0-9'].map((stOpt) => {
                          const isSel = rule.targetStatus === stOpt;
                          const activeBg = stOpt === '0-8' ? '#DC2626' : '#16A34A';
                          return (
                            <TouchableOpacity
                              key={stOpt}
                              onPress={() => {
                                triggerHaptic('light');
                                updateRule({ targetStatus: stOpt });
                              }}
                              style={[
                                styles.targetStatusBtn,
                                {
                                  backgroundColor: isSel
                                    ? activeBg
                                    : isDarkMode
                                      ? 'rgba(30, 41, 59, 0.72)'
                                      : '#F1F5F9',
                                  borderColor: isSel
                                    ? stOpt === '0-8'
                                      ? '#F87171'
                                      : '#4ADE80'
                                    : sectionCardBorder
                                }
                              ]}
                            >
                              <Text
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: '900',
                                  color: isSel ? '#FFFFFF' : primaryText
                                }}
                              >
                                PASAR A {stOpt}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      {/* DESDE y HASTA perfectamente encuadrados (box-sizing: border-box, minWidth: 0) */}
                      <View style={styles.timeInputsRow}>
                        <View style={styles.timeCol}>
                          <Text style={[styles.timeFieldLabel, { color: mutedText }]}>
                            DESDE (HH:MM)
                          </Text>
                          {isWeb ? (
                            <input
                              type="time"
                              value={rule.startTime}
                              onChange={(ev) =>
                                updateRule({ startTime: ev.target.value || '08:00' })
                              }
                              style={{
                                boxSizing: 'border-box',
                                width: '100%',
                                maxWidth: '100%',
                                minWidth: 0,
                                height: 38,
                                borderRadius: 10,
                                padding: '0 10px',
                                fontSize: 13.5,
                                fontWeight: 800,
                                border: `1px solid ${
                                  isPinkMode
                                    ? 'rgba(244, 114, 182, 0.42)'
                                    : isDarkMode
                                      ? '#334155'
                                      : '#CBD5E1'
                                }`,
                                backgroundColor: isPinkMode
                                  ? 'rgba(42, 8, 30, 0.85)'
                                  : isDarkMode
                                    ? '#0b0f17'
                                    : '#F8FAFC',
                                color: primaryText,
                                colorScheme: isDarkMode ? 'dark' : 'light'
                              }}
                            />
                          ) : (
                            <TextInput
                              style={[
                                styles.nativeTimeInput,
                                {
                                  backgroundColor: isDarkMode ? '#0b0f17' : '#F8FAFC',
                                  borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                                  color: primaryText
                                }
                              ]}
                              value={rule.startTime}
                              onChangeText={(v) => updateRule({ startTime: v })}
                              placeholder="08:00"
                              maxLength={5}
                            />
                          )}
                        </View>

                        <View style={styles.timeCol}>
                          <Text style={[styles.timeFieldLabel, { color: mutedText }]}>
                            HASTA (HH:MM)
                          </Text>
                          {isWeb ? (
                            <input
                              type="time"
                              value={rule.endTime}
                              onChange={(ev) =>
                                updateRule({ endTime: ev.target.value || '18:00' })
                              }
                              style={{
                                boxSizing: 'border-box',
                                width: '100%',
                                maxWidth: '100%',
                                minWidth: 0,
                                height: 38,
                                borderRadius: 10,
                                padding: '0 10px',
                                fontSize: 13.5,
                                fontWeight: 800,
                                border: `1px solid ${
                                  isPinkMode
                                    ? 'rgba(244, 114, 182, 0.42)'
                                    : isDarkMode
                                      ? '#334155'
                                      : '#CBD5E1'
                                }`,
                                backgroundColor: isPinkMode
                                  ? 'rgba(42, 8, 30, 0.85)'
                                  : isDarkMode
                                    ? '#0b0f17'
                                    : '#F8FAFC',
                                color: primaryText,
                                colorScheme: isDarkMode ? 'dark' : 'light'
                              }}
                            />
                          ) : (
                            <TextInput
                              style={[
                                styles.nativeTimeInput,
                                {
                                  backgroundColor: isDarkMode ? '#0b0f17' : '#F8FAFC',
                                  borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                                  color: primaryText
                                }
                              ]}
                              value={rule.endTime}
                              onChangeText={(v) => updateRule({ endTime: v })}
                              placeholder="18:00"
                              maxLength={5}
                            />
                          )}
                        </View>
                      </View>

                      {/* Volver automáticamente al estado opuesto al terminar */}
                      <TouchableOpacity
                        onPress={() => {
                          triggerHaptic('light');
                          updateRule({ revertOnEnd: !(rule.revertOnEnd !== false) });
                        }}
                        style={styles.revertToggleRow}
                        activeOpacity={0.78}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: mutedText,
                            flex: 1,
                            paddingRight: 8
                          }}
                        >
                          Al llegar las {rule.endTime} cambiar automáticamente a {oppositeStatus}
                        </Text>
                        {renderYesNoBadge(rule.revertOnEnd !== false)}
                      </TouchableOpacity>
                    </View>
                  );
                })}

                <TouchableOpacity
                  onPress={() => {
                    triggerHaptic('light');
                    setScheduleDraft((prev) => ({
                      ...prev,
                      enabled: true,
                      rules: [
                        ...(prev.rules || []),
                        createDefaultStatusScheduleRule((prev.rules?.length || 0) + 1)
                      ]
                    }));
                  }}
                  style={[
                    styles.addRuleBtn,
                    {
                      backgroundColor: innerCardBg,
                      borderColor: sectionCardBorder
                    }
                  ]}
                  activeOpacity={0.8}
                >
                  <Plus
                    size={15}
                    color={isPinkMode ? '#F472B6' : '#0284C7'}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={{ fontSize: 10.5, fontWeight: '900', color: primaryText }}>
                    AGREGAR OTRO HORARIO
                  </Text>
                </TouchableOpacity>
              </View>
            </SmoothCollapse>
          </View>
        </ScrollView>

        {/* PIE DEL MODAL: CANCELAR / GUARDAR */}
        <View style={[styles.footerRow, { borderTopColor: sectionCardBorder }]}>
          <TouchableOpacity
            style={[
              styles.cancelBtn,
              {
                backgroundColor: sectionCardBg,
                borderColor: sectionCardBorder
              }
            ]}
            onPress={() => {
              triggerHaptic('light');
              if (onClose) onClose();
            }}
            activeOpacity={0.78}
          >
            <Text style={[styles.cancelBtnText, { color: primaryText }]}>CANCELAR</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.saveBtn, isSaving && { opacity: 0.65 }]}
            disabled={isSaving}
            onPress={handleSaveAll}
            activeOpacity={0.84}
          >
            <Text style={styles.saveBtnText}>
              {isSaving ? 'GUARDANDO...' : 'GUARDAR'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </AnimatedBlurModal>
  );
};

const styles = StyleSheet.create({
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '86%',
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? {
          maxHeight: '86vh',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)'
        }
      : {
          elevation: 22
        })
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 15,
    paddingBottom: 12
  },
  headerTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10
  },
  headerIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10
  },
  headerTitle: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.6,
    flex: 1
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scrollArea: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    gap: 10
  },
  toggleOptionCard: {
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  optionLeftWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10
  },
  optionTitle: {
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.3,
    lineHeight: 15.5
  },
  optionSubtitle: {
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 13.5,
    marginTop: 2
  },
  yesNoPill: {
    minWidth: 44,
    height: 28,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scheduleSectionWrap: {
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden'
  },
  scheduleHeaderToggle: {
    paddingHorizontal: 13,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  rulesListContainer: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 2
  },
  ruleCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 9
  },
  ruleHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  ruleIndexTitle: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7
  },
  daysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 5,
    marginBottom: 9
  },
  dayBtn: {
    flex: 1,
    height: 33,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  targetStatusRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10
  },
  targetStatusBtn: {
    flex: 1,
    height: 35,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  timeInputsRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginBottom: 8
  },
  timeCol: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden'
  },
  timeFieldLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.4,
    marginBottom: 4
  },
  nativeTimeInput: {
    width: '100%',
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 13.5,
    fontWeight: '800'
  },
  revertToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4
  },
  addRuleBtn: {
    width: '100%',
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  footerRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cancelBtnText: {
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.5
  },
  saveBtn: {
    flex: 1.25,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center'
  },
  saveBtnText: {
    fontSize: 11.5,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.6
  }
});
