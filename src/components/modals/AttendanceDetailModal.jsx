import React, { useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { CheckCircle, XCircle, X } from 'lucide-react-native';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';
import { formatAttendanceIdShort, normalizeCoreReviewState } from '../../shared/sentinelCore';

export const AttendanceDetailModal = ({ visible, item: rawItem, onClose }) => {
  const lastItemRef = useRef(rawItem);
  if (rawItem) {
    lastItemRef.current = rawItem;
  }
  const item = rawItem || lastItemRef.current;
  if (!item) return null;

  const rawSt = String(item.userEstado || item.estado || 'ASISTE').toUpperCase();
  const isPresent = ['A', 'ASISTE', 'CDS'].includes(rawSt);
  const checkIsAbono = (abonoVal, clave = '', tipo = '') => {
    if (typeof abonoVal === 'number') return Math.round(abonoVal) === 1;
    if (typeof abonoVal === 'boolean') return abonoVal === true;
    if (typeof abonoVal === 'string') {
      const s = abonoVal.trim().toUpperCase();
      if (s === '1' || s === 'SI' || s === 'SÍ' || s === 'TRUE' || s === 'ABONO' || s.includes('ABONO') || s.includes('EXTRA')) {
        return true;
      }
      if (s === '0' || s === 'NO' || s === 'FALSE' || s === 'OBLIGATORIA') {
        return false;
      }
    }
    const c = String(clave || '').trim().toUpperCase();
    const t = String(tipo || '').trim().toUpperCase();
    return c.includes('ABONO') || c.includes('EXTRA') || t.includes('ABONO') || t.includes('EXTRA');
  };
  const isAbono = checkIsAbono(item.userAbono ?? item.abono, item.clave, item.tipo);
  const formatPersonDisplay = (val, fallback = '') => {
    if (!val) return fallback;
    if (typeof val === 'object') {
      const rad = String(val.idRadial || val.codigoRadial || val.id || '').trim();
      const nom = String(val.nombre || val.nombreBombero || '').trim();
      if (rad && nom) return `${rad} - ${nom}`;
      return nom || rad || fallback;
    }
    const str = String(val).trim();
    if (!str || str === '[object Object]') return fallback;
    const bracketMatch = str.match(/^\[([^\]]+)\]\s*(.+)$/);
    if (bracketMatch) {
      return `${bracketMatch[1].trim()} - ${bracketMatch[2].trim()}`;
    }
    return str;
  };

  const obacDisplay = formatPersonDisplay(item.obac, 'NO ESPECIFICADO');
  const listaPorDisplay = formatPersonDisplay(item.listaPasadaPor || item.listaPor, 'AYUDANTE');
  const aprobadoCapitaniaClean = formatPersonDisplay(item.aprobadoCapitaniaPor, '');
  const aprobadoPorClean = formatPersonDisplay(item.aprobadoComandanciaPor || item.aprobadoPor, '');
  const revState = normalizeCoreReviewState(item);
  const isApproved = revState === 'APROBADO' && aprobadoPorClean.length > 0;

  const statusText = (() => {
    switch (rawSt) {
      case 'A':
      case 'ASISTE':
        return '✓ ASISTE';
      case 'CDS':
        return '★ COMISIÓN DE SERVICIO';
      case 'P':
      case 'PERMISO':
        return 'PERMISO AUTORIZADO';
      case 'L':
      case 'LICENCIA':
        return 'LICENCIA MÉDICA';
      case 'S':
      case 'SUSPENDIDO':
        return 'SUSPENDIDO';
      default:
        return '✕ FALTA';
    }
  })();

  const formatShortListId = (rawVal) => {
    const clean = String(rawVal || '').replace(/^['"#\s]+|['"\s]+$/g, '').trim();
    if (!clean) return '1';
    const shortParsed = formatAttendanceIdShort(clean);
    if (shortParsed && /^\d+$/.test(shortParsed)) return shortParsed;
    const yearMatch = clean.match(/^(?:19|20)\d{2}(?:[-_]C\d+)?[-_]?(\d+)$/i);
    if (yearMatch && yearMatch[1]) {
      const seq = parseInt(yearMatch[1], 10);
      return Number.isFinite(seq) && seq > 0 ? String(seq) : yearMatch[1];
    }
    const numOnly = parseInt(clean.replace(/\D/g, ''), 10);
    return Number.isFinite(numOnly) && numOnly > 0 ? String(numOnly) : clean;
  };

  const formattedIdLista = `N° ${formatShortListId(
    item.nroLista || item.numeroLista || item.idLista || item.id
  )}`;

  return (
    <AnimatedBlurModal
      visible={Boolean(visible && rawItem)}
      onRequestClose={onClose}
      blurPx={14}
      saturatePct={150}
      tintColor="rgba(4, 7, 15, 0.66)"
      dismissOnBackdropPress={true}
      overlayStyle={styles.overlay}
    >
      <View style={styles.card}>
        <LinearGradient
          colors={['rgba(24, 20, 34, 0.66)', 'rgba(13, 16, 26, 0.76)']}
          style={styles.gradient}
        >
            {/* Header del Modal */}
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <View style={[styles.claveBadge, isPresent ? styles.claveAsiste : styles.claveFalta]}>
                  <Text style={styles.claveBadgeText} numberOfLines={1}>
                    {item.clave || 'CITACIÓN'}
                  </Text>
                </View>
                <View style={styles.headerTextCol}>
                  <Text
                    style={styles.headerTitle}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    DETALLE DE ASISTENCIA
                  </Text>
                  <Text style={styles.headerSub} numberOfLines={1}>
                    LISTA {formattedIdLista}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={onClose}
                style={styles.closeBtn}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <X size={19} color="#cbd5e1" />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={styles.scrollContent}>
              {/* Estado de Asistencia */}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>ESTADO:</Text>
                <View style={[styles.statusPill, isPresent ? styles.pillGreen : styles.pillRed]}>
                  {isPresent ? (
                    <CheckCircle size={14} color="#34d399" style={{ marginRight: 6 }} />
                  ) : (
                    <XCircle size={14} color="#f87171" style={{ marginRight: 6 }} />
                  )}
                  <Text style={[styles.statusPillText, isPresent ? styles.textGreen : styles.textRed]}>
                    {statusText}
                  </Text>
                </View>
              </View>

              {/* Fecha y Hora */}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>FECHA Y HORA:</Text>
                <Text style={styles.infoValue}>
                  {item.fecha || '---'} • {item.hora || '--:--'}
                </Text>
              </View>

              {/* Lugar / Dirección */}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>LUGAR:</Text>
                <Text style={styles.infoValue} numberOfLines={2}>
                  {(item.lugar || 'CUARTEL GENERAL').toUpperCase()}
                </Text>
              </View>

              {/* Abono */}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>MODALIDAD:</Text>
                <View style={[styles.abonoBadge, isAbono ? styles.abonoYes : styles.abonoNo]}>
                  <Text style={[styles.abonoText, isAbono ? styles.abonoTextYes : styles.abonoTextNo]}>
                    {isAbono ? 'ABONO' : 'OBLIGATORIA'}
                  </Text>
                </View>
              </View>

              {/* OBAC (Oficial / Bombero a Cargo) */}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>OBAC:</Text>
                <Text style={styles.infoValue}>
                  {obacDisplay}
                </Text>
              </View>

              {/* Lista pasada por */}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>LISTA POR:</Text>
                <Text style={styles.infoValue}>
                  {listaPorDisplay}
                </Text>
              </View>

              {/* Visación Capitanía y Aprobación Comandancia */}
              {aprobadoCapitaniaClean ? (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>VISADO CAPITANÍA:</Text>
                  <Text style={[styles.infoValue, { color: '#38bdf8' }]}>
                    {aprobadoCapitaniaClean}
                  </Text>
                </View>
              ) : null}

              {isApproved ? (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>APROBADO CMD.:</Text>
                  <Text style={[styles.infoValue, { color: '#34d399' }]}>
                    {aprobadoPorClean}
                  </Text>
                </View>
              ) : (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>REVISIÓN:</Text>
                  <Text style={[styles.infoValue, { color: '#fbbf24' }]}>
                    {revState === 'PENDIENTE_COMANDANCIA'
                      ? 'EN REVISIÓN COMANDANCIA'
                      : 'EN REVISIÓN CAPITANÍA'}
                  </Text>
                </View>
              )}

              {/* Detalle / Observación */}
              <View style={styles.detailSection}>
                <Text style={styles.detailSectionLabel}>DETALLE DE LA ACTUACIÓN:</Text>
                <View style={styles.detailBox}>
                  <Text style={styles.detailText}>
                    {item.detalle ||
                      (isApproved
                        ? 'Acto de servicio o citación institucional registrada y aprobada en el Libro de Guardia Digital.'
                        : 'Acto de servicio o citación institucional pendiente de revisión y aprobación.')}
                  </Text>
                </View>
              </View>
            </ScrollView>

            {/* Botón Cerrar */}
            <TouchableOpacity style={styles.closeButton} onPress={onClose} activeOpacity={0.8}>
              <Text style={styles.closeButtonText}>CERRAR DETALLE</Text>
            </TouchableOpacity>
          </LinearGradient>
        </View>
    </AnimatedBlurModal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20
  },
  card: {
    width: '100%',
    maxWidth: 390,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.18)',
    ...(typeof window !== 'undefined'
      ? {
          boxShadow: '0 22px 48px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
        }
      : {})
  },
  gradient: {
    padding: 20,
    maxHeight: 560,
    borderRadius: 21
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)'
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
    marginRight: 10
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0
  },
  claveBadge: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1.5,
    flexShrink: 0,
    maxWidth: '46%'
  },
  claveAsiste: {
    backgroundColor: '#064e3b',
    borderColor: '#10b981'
  },
  claveFalta: {
    backgroundColor: '#450a0a',
    borderColor: '#ef4444'
  },
  claveBadgeText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#ffffff'
  },
  headerTitle: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#ffffff',
    letterSpacing: 0.3
  },
  headerSub: {
    fontSize: 11,
    color: '#94a3b8',
    fontWeight: '700',
    marginTop: 1
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    backgroundColor: 'rgba(255,255,255,0.08)'
  },
  scrollContent: {
    maxHeight: 380
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)'
  },
  infoLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#94a3b8',
    letterSpacing: 0.5
  },
  infoValue: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
    textAlign: 'right',
    maxWidth: '60%'
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1
  },
  pillGreen: {
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderColor: '#10b981'
  },
  pillRed: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#ef4444'
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '900'
  },
  textGreen: {
    color: '#34d399'
  },
  textRed: {
    color: '#f87171'
  },
  abonoBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6
  },
  abonoYes: {
    backgroundColor: '#6366f1'
  },
  abonoNo: {
    backgroundColor: '#334155'
  },
  abonoText: {
    fontSize: 10,
    fontWeight: '900'
  },
  abonoTextYes: {
    color: '#ffffff'
  },
  abonoTextNo: {
    color: '#94a3b8'
  },
  detailSection: {
    marginTop: 14
  },
  detailSectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#94a3b8',
    marginBottom: 6,
    letterSpacing: 0.5
  },
  detailBox: {
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)'
  },
  detailText: {
    fontSize: 12,
    color: '#cbd5e1',
    lineHeight: 18
  },
  closeButton: {
    marginTop: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)'
  },
  closeButtonText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 1
  }
});
