import React, { useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView
} from 'react-native';
import { Eye, CheckCircle2, X } from 'lucide-react-native';
import { useAuthStore } from '../../store/useAuthStore';
import { useLicenseStore } from '../../store/useLicenseStore';
import { useDispatchStore } from '../../store/useDispatchStore';
import {
  extractAlertViewersList,
  formatEpochToHHMM,
  formatEpochToDDMMYYYY,
  isSingleCompanyInstitution
} from '../../shared/sentinelCore';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';
import { CachedAvatarImage } from '../common/CachedAvatarImage';

export const VistosAlertOrderModal = ({ visible, item: rawItem, onClose }) => {
  const { isDarkMode = true, colorTheme } = useAuthStore();
  const isPinkMode = colorTheme === 'pink';
  const { logoUrl, cuarteles, totalCompanias } = useLicenseStore();
  const { firefightersList, vehiculosList, allAlertsList } = useDispatchStore();

  const lastItemRef = useRef(rawItem);
  if (rawItem) {
    lastItemRef.current = rawItem;
  }
  const baseItem = rawItem || lastItemRef.current;

  // Tomar siempre la versión en vivo del store para que se actualice en tiempo real si alguien más lo ve
  const liveItem = useMemo(() => {
    if (!baseItem) return null;
    const targetId = String(baseItem.idAlerta || baseItem.id || '').trim();
    if (!targetId) return baseItem;
    return (
      (allAlertsList || []).find(
        (a) => String(a.idAlerta || a.id || '').trim() === targetId
      ) || baseItem
    );
  }, [baseItem, allAlertsList]);

  const viewers = useMemo(
    () => extractAlertViewersList(liveItem, firefightersList),
    [liveItem, firefightersList]
  );

  const isSingleCompany = useMemo(() => {
    const cCount = cuarteles && typeof cuarteles === 'object' ? Object.keys(cuarteles).length : 0;
    if (Number(totalCompanias || 1) <= 1 && cCount <= 1) return true;
    return isSingleCompanyInstitution(cuarteles, vehiculosList);
  }, [cuarteles, totalCompanias, vehiculosList]);

  if (!liveItem) return null;

  const isOrder =
    String(liveItem.tipo || '').toLowerCase() === 'orden' ||
    Boolean(liveItem.numeroOrden);
  const isChat = String(liveItem.duracion || '').trim().toUpperCase() === 'C';

  const docTitle = isOrder
    ? `ORDEN DEL DÍA N° ${liveItem.numeroOrden || liveItem.numero || 'S/N'}`
    : isChat
      ? `CONVERSACIÓN: ${liveItem.razonAlerta || 'CANAL OPERACIONAL'}`
      : String(liveItem.razonAlerta || 'COMUNICADO OFICIAL').trim().toUpperCase();

  const cardBg = isPinkMode
    ? 'rgba(54, 10, 38, 0.92)'
    : isDarkMode
      ? 'rgba(15, 23, 42, 0.94)'
      : 'rgba(255, 255, 255, 0.96)';
  const cardBorder = isPinkMode
    ? 'rgba(244, 114, 182, 0.45)'
    : isDarkMode
      ? 'rgba(56, 189, 248, 0.35)'
      : 'rgba(15, 23, 42, 0.14)';
  const primaryText = isDarkMode ? '#FFFFFF' : '#0F172A';
  const secondaryText = isDarkMode ? '#94A3B8' : '#475569';
  const rowBg = isPinkMode
    ? 'rgba(80, 16, 56, 0.48)'
    : isDarkMode
      ? 'rgba(30, 41, 59, 0.55)'
      : '#F8FAFC';
  const rowBorder = isDarkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)';
  const accentColor = isPinkMode ? '#F472B6' : '#38BDF8';

  return (
    <AnimatedBlurModal
      visible={Boolean(visible && rawItem)}
      onRequestClose={onClose}
      blurPx={18}
      saturatePct={150}
      tintColor="rgba(4, 7, 15, 0.72)"
      dismissOnBackdropPress={true}
      overlayStyle={styles.overlay}
    >
      <View
        style={[
          styles.card,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder
          }
        ]}
      >
        {/* Cabecera */}
        <View
          style={[
            styles.header,
            {
              borderBottomColor: rowBorder
            }
          ]}
        >
          <View style={styles.headerLeft}>
            <View
              style={[
                styles.iconBox,
                {
                  backgroundColor: isPinkMode
                    ? 'rgba(244, 114, 182, 0.18)'
                    : 'rgba(56, 189, 248, 0.16)',
                  borderColor: isPinkMode
                    ? 'rgba(244, 114, 182, 0.42)'
                    : 'rgba(56, 189, 248, 0.38)'
                }
              ]}
            >
              <Eye size={18} color={accentColor} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.headerTag, { color: accentColor }]}>
                QUIÉNES VIERON • {viewers.length} {viewers.length === 1 ? 'BOMBERO' : 'BOMBEROS'}
              </Text>
              <Text style={[styles.headerTitle, { color: primaryText }]} numberOfLines={1}>
                {docTitle}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={onClose}
            style={[
              styles.closeBtn,
              {
                backgroundColor: isDarkMode ? 'rgba(30, 41, 59, 0.85)' : '#E2E8F0'
              }
            ]}
            activeOpacity={0.75}
          >
            <X size={18} color={isDarkMode ? '#CBD5E1' : '#334155'} />
          </TouchableOpacity>
        </View>

        {/* Lista de Bomberos que vieron */}
        <ScrollView
          style={styles.listScroll}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {viewers.length === 0 ? (
            <View style={styles.emptyBox}>
              <Eye size={28} color={secondaryText} />
              <Text style={[styles.emptyTitle, { color: primaryText }]}>
                Sin visualizaciones registradas aún
              </Text>
              <Text style={[styles.emptySub, { color: secondaryText }]}>
                Aquí aparecerán automáticamente los bomberos a medida que abran o marquen conforme esta publicación.
              </Text>
            </View>
          ) : (
            viewers.map((v) => {
              const seenTimeStr =
                v.seenAtMs > 0
                  ? `${formatEpochToHHMM(v.seenAtMs)} • ${formatEpochToDDMMYYYY(v.seenAtMs)}`
                  : 'VISTO';
              return (
                <View
                  key={v.key}
                  style={[
                    styles.viewerRow,
                    {
                      backgroundColor: rowBg,
                      borderColor: rowBorder
                    }
                  ]}
                >
                  <View style={styles.avatarWrap}>
                    <CachedAvatarImage
                      uri={v.foto}
                      fallbackUri={logoUrl}
                      style={styles.avatarImg}
                    />
                  </View>

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.nameLine}>
                      {v.idRadial ? (
                        <View style={styles.radialPill}>
                          <Text style={styles.radialPillText}>{v.idRadial}</Text>
                        </View>
                      ) : null}
                      <Text
                        style={[styles.viewerName, { color: primaryText }]}
                        numberOfLines={1}
                      >
                        {v.nombre}
                      </Text>
                    </View>
                    <Text
                      style={[styles.viewerSub, { color: secondaryText }]}
                      numberOfLines={1}
                    >
                      {v.cargo}
                      {!isSingleCompany ? ` • ${v.compania}ª CÍA` : ''}
                    </Text>
                  </View>

                  <View style={styles.seenBadgeCol}>
                    <CheckCircle2 size={15} color="#34D399" />
                    <Text style={styles.seenTimeText} numberOfLines={1}>
                      {seenTimeStr}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      </View>
    </AnimatedBlurModal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 28
  },
  card: {
    width: '100%',
    maxWidth: 430,
    maxHeight: '82%',
    borderRadius: 24,
    borderWidth: 1.2,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.45,
    shadowRadius: 22,
    elevation: 18
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    gap: 10
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTag: {
    fontSize: 9.5,
    fontWeight: '900',
    letterSpacing: 0.6
  },
  headerTitle: {
    fontSize: 13.5,
    fontWeight: '900',
    marginTop: 2
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center'
  },
  listScroll: {
    maxHeight: 440
  },
  listContent: {
    padding: 14,
    gap: 8
  },
  emptyBox: {
    paddingVertical: 32,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  emptyTitle: {
    fontSize: 13,
    fontWeight: '900',
    textAlign: 'center'
  },
  emptySub: {
    fontSize: 11.5,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 16
  },
  viewerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10
  },
  avatarWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(52, 211, 153, 0.55)',
    backgroundColor: 'rgba(15, 23, 42, 0.5)'
  },
  avatarImg: {
    width: '100%',
    height: '100%'
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  radialPill: {
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderColor: 'rgba(52, 211, 153, 0.45)',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 5.5,
    paddingVertical: 1
  },
  radialPillText: {
    color: '#34D399',
    fontSize: 9.5,
    fontWeight: '900'
  },
  viewerName: {
    fontSize: 12,
    fontWeight: '900',
    flex: 1
  },
  viewerSub: {
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2
  },
  seenBadgeCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 2
  },
  seenTimeText: {
    color: '#34D399',
    fontSize: 8.5,
    fontWeight: '800'
  }
});

export default VistosAlertOrderModal;
