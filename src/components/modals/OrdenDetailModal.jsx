import React, { useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Image, Platform } from 'react-native';
import { FileText, X, Edit3, Eye } from 'lucide-react-native';
import { useLicenseStore } from '../../store/useLicenseStore';
import { ProgressiveBlurEdge } from '../common/ProgressiveBlurEdge';
import { AnimatedBlurModal } from '../common/AnimatedBlurModal';

export const OrdenDetailModal = ({
  visible,
  orden: rawOrden,
  canEdit = false,
  onEdit = null,
  canSeeViewers = false,
  viewersCount = 0,
  onShowViewers = null,
  onClose
}) => {
  const { clientName, nombreMostrar, comuna, logoUrl } = useLicenseStore();
  const lastOrdenRef = useRef(rawOrden);
  if (rawOrden) {
    lastOrdenRef.current = rawOrden;
  }
  const orden = rawOrden || lastOrdenRef.current;

  if (!orden) return null;

  const isAlerta = Boolean(orden.isAlertaComunicado);
  const ordenNum = orden.numeroOrden || orden.numero || '13/2026';
  const fechaDoc = String(orden.fechaOrden || orden.fechaAlerta || orden.fechaDocumento || orden.fecha || '').replace(/^'+/, '');
  const horaDoc = String(orden.horaAlerta || orden.hora || '').replace(/^'+/, '');
  const alertTitle = String(orden.razonAlerta || 'COMUNICADO OFICIAL').replace(/^'+/, '').trim().toUpperCase();
  const rawBody = orden.mensajeAlerta || orden.cuerpo || orden.mensaje || '';
  const bodyLines = rawBody
    ? String(rawBody).replace(/\|/g, '\n')
    : 'I.- CITASE AL PERSONAL DEL CUERPO DE BOMBEROS A CITACIÓN INSTITUCIONAL SEGÚN REGLAMENTO VIGENTE.';

  const instComuna = (comuna || nombreMostrar || clientName || 'INSTITUCIONAL')
    .replace(/^cuerpo\s+de\s+bomberos\s+de\s+/i, '')
    .trim();
  const instUpper = instComuna.toUpperCase();

  return (
    <AnimatedBlurModal
      visible={Boolean(visible && rawOrden)}
      onRequestClose={onClose}
      blurPx={20}
      saturatePct={155}
      tintColor="rgba(7, 10, 20, 0.82)"
      animationVariant="fade"
      overlayStyle={styles.overlay}
    >
      {/* Barra Superior con Icono, Título y Botón Cerrar Redondo */}
        <View style={styles.topBar}>
          <View style={styles.topBarLeft}>
            <View style={styles.docIconWrapper}>
              <FileText size={18} color="#ffffff" />
            </View>
            <View style={styles.topBarTextCol}>
              <Text style={styles.topBarTitle} numberOfLines={1} ellipsizeMode="tail">
                {isAlerta ? 'COMUNICADO OFICIAL' : `ORDEN DEL DÍA N° ${ordenNum}`}
              </Text>
              <Text style={styles.topBarSub} numberOfLines={1} ellipsizeMode="tail">
                CUERPO DE BOMBEROS DE {instUpper}, {fechaDoc}
              </Text>
            </View>
          </View>

          <View style={styles.topBarActions}>
            {canSeeViewers && typeof onShowViewers === 'function' ? (
              <TouchableOpacity
                onPress={onShowViewers}
                style={styles.roundViewersBtn}
                activeOpacity={0.75}
                hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              >
                <Eye size={15} color="#38BDF8" />
                <Text style={styles.roundViewersText}>{viewersCount}</Text>
              </TouchableOpacity>
            ) : null}

            {canEdit && typeof onEdit === 'function' ? (
              <TouchableOpacity
                onPress={onEdit}
                style={styles.roundEditBtn}
                activeOpacity={0.75}
                hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              >
                <Edit3 size={17} color="#60A5FA" />
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              onPress={onClose}
              style={styles.roundCloseBtn}
              activeOpacity={0.75}
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
            >
              <X size={20} color="#ffffff" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Hoja de Documento Oficial Blanco: pasa limpia por detrás de la barra superior translúcida */}
        <View style={{ flex: 1, minHeight: 0, position: 'relative' }}>
          <ProgressiveBlurEdge
            direction="bottom"
            height={36}
            isDarkMode={true}
            maxBlurPx={12}
            tintAlpha={0.52}
            zIndex={6}
          />
        <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent}>
          <View style={styles.whiteSheet}>
            {isAlerta ? (
              <>
                {/* Comunicado Oficial limpio igual a TabScreens.kt líneas 2816-2865 */}
                <Text style={styles.dateRight}>
                  {instComuna}, {fechaDoc}{horaDoc ? ` • ${horaDoc}` : ''}
                </Text>

                <Text style={[styles.orderCenterTitle, { fontSize: 15, marginVertical: 14 }]}>
                  {alertTitle}
                </Text>

                <View style={styles.orderBody}>
                  <Text
                    style={[
                      styles.bodyParagraph,
                      {
                        fontWeight: '500',
                        fontSize: 13.5,
                        lineHeight: 21,
                        color: '#374151',
                        textAlign: 'justify'
                      }
                    ]}
                  >
                    {bodyLines}
                  </Text>
                </View>

                {orden.quienAlerta ? (
                  <>
                    <View style={[styles.blackDivider, { height: 1, backgroundColor: '#e2e8f0', marginVertical: 12 }]} />
                    <Text style={[styles.sheetFooter, { fontSize: 10, color: '#475569' }]}>
                      EMITIDO POR: {String(orden.quienAlerta).toUpperCase()}
                    </Text>
                  </>
                ) : null}
              </>
            ) : (
              <>
                {/* Membrete Oficial Orden del Día */}
                <View style={styles.headerRow}>
                  <View style={styles.headerLeft}>
                    <Text style={styles.headerTitleDark}>CUERPO DE BOMBEROS</Text>
                    <Text style={styles.headerMotto}>“Abnegación y Sacrificio”</Text>
                    <Text style={styles.headerComandancia}>COMANDANCIA</Text>
                    <Text style={styles.headerCorps}>CUERPO DE BOMBEROS DE {instUpper}</Text>
                  </View>

                  {/* Escudo Oficial */}
                  <Image
                    source={logoUrl ? { uri: logoUrl } : require('../../../assets/LOGO_SENTINEL.png')}
                    style={styles.corpsCrest}
                    resizeMode="contain"
                  />
                </View>

                {/* Línea divisoria negra superior */}
                <View style={styles.blackDivider} />

                {/* Fecha a la derecha */}
                <Text style={styles.dateRight}>{instComuna}, {fechaDoc}</Text>

                {/* Título Central */}
                <Text style={styles.orderCenterTitle}>
                  {`ORDEN DEL DIA N° ${ordenNum}`}
                </Text>

                {/* Cuerpo de la Orden (Texto Institucional en Mayúsculas) */}
                <View style={styles.orderBody}>
                  <Text style={styles.bodyParagraph}>
                    Y SEGÚN LAS FACULTADES QUE ME CONFIERE EL REGLAMENTO GENERAL, DICTO LA SIGUIENTE ORDEN DEL DÍA:
                  </Text>

                  <Text style={styles.bodyParagraph}>
                    {bodyLines.toUpperCase()}
                  </Text>

                  <Text style={styles.bodyParagraphFoot}>
                    TODA MODIFICACION A LA PRESENTE SE HARA DE FORMA ESCRITA O VERBAL{'\n'}
                    COMUNIQUESE Y CUMPLASE.
                  </Text>
                </View>

                {/* Imagen Oficial de Firma y Timbre del Comandante */}
                <View style={styles.officialFirmaContainer}>
                  <Image
                    source={require('../../../assets/firma_comandante.jpg')}
                    style={styles.officialFirmaImage}
                    resizeMode="contain"
                  />
                  {orden.firmaNombre ? (
                    <View style={{ alignItems: 'center', marginTop: 4 }}>
                      <Text style={styles.firmaNombreText}>{orden.firmaNombre.toUpperCase()}</Text>
                      <Text style={styles.firmaCargoText}>{(orden.firmaCargo || 'COMANDANTE').toUpperCase()}</Text>
                    </View>
                  ) : null}
                </View>

                {/* Línea divisoria negra inferior */}
                <View style={styles.blackDivider} />

                {/* Pie de Página Institucional */}
                <Text style={styles.sheetFooter}>
                  DOCUMENTO OFICIAL — COMANDANCIA CUERPO DE BOMBEROS DE {instUpper}
                </Text>
              </>
            )}
          </View>
        </ScrollView>
        </View>
    </AnimatedBlurModal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    padding: 0,
    paddingTop: 40
  },
  topBar: {
    position: 'absolute',
    top: 40,
    left: 0,
    right: 0,
    zIndex: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: 'rgba(12, 18, 32, 0.66)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.10)',
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(24px) saturate(175%)',
          WebkitBackdropFilter: 'blur(24px) saturate(175%)'
        }
      : {})
  },
  topBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
    marginRight: 10
  },
  topBarTextCol: {
    flex: 1,
    minWidth: 0
  },
  docIconWrapper: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  topBarTitle: {
    fontSize: 13,
    fontWeight: '900',
    color: '#ffffff',
    letterSpacing: 0.5
  },
  topBarSub: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94a3b8',
    marginTop: 2
  },
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0
  },
  roundViewersBtn: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 19,
    backgroundColor: 'rgba(14, 165, 233, 0.20)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.48)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    flexShrink: 0
  },
  roundViewersText: {
    fontSize: 11.5,
    fontWeight: '900',
    color: '#7DD3FC'
  },
  roundEditBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(37, 99, 235, 0.20)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  roundCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#242b3d',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  scrollArea: {
    flex: 1,
    minHeight: 0
  },
  scrollContent: {
    padding: 14,
    paddingTop: 78,
    paddingBottom: 44
  },
  whiteSheet: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 8
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start'
  },
  headerLeft: {
    flex: 1,
    paddingRight: 10
  },
  headerTitleDark: {
    fontSize: 13,
    fontWeight: '900',
    color: '#000000',
    letterSpacing: 0.5
  },
  headerMotto: {
    fontSize: 11,
    fontStyle: 'italic',
    fontWeight: '800',
    color: '#b91c1c',
    marginTop: 1
  },
  headerFundado: {
    fontSize: 9.5,
    color: '#555555',
    marginTop: 1
  },
  headerComandancia: {
    fontSize: 12,
    fontWeight: '900',
    color: '#000000',
    marginTop: 3,
    letterSpacing: 0.4
  },
  headerCorps: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#000000',
    letterSpacing: 0.3
  },
  corpsCrest: {
    width: 62,
    height: 62
  },
  blackDivider: {
    height: 2,
    backgroundColor: '#000000',
    marginVertical: 14
  },
  dateRight: {
    fontSize: 12,
    fontWeight: '700',
    color: '#000000',
    textAlign: 'right',
    marginBottom: 8
  },
  orderCenterTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: '#000000',
    textAlign: 'center',
    letterSpacing: 0.8,
    marginVertical: 12
  },
  orderBody: {
    marginVertical: 6
  },
  bodyParagraph: {
    fontSize: 12,
    fontWeight: '700',
    color: '#000000',
    lineHeight: 18,
    letterSpacing: 0.3,
    marginBottom: 14
  },
  bodyParagraphFoot: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#111827',
    lineHeight: 16,
    letterSpacing: 0.2,
    marginTop: 8,
    marginBottom: 16
  },
  officialFirmaContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12
  },
  officialFirmaImage: {
    width: 240,
    height: 120
  },
  firmaNombreText: {
    fontSize: 11,
    fontWeight: '900',
    color: '#000000'
  },
  firmaCargoText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#b91c1c'
  },
  sheetFooter: {
    fontSize: 8,
    fontWeight: '700',
    color: '#4b5563',
    textAlign: 'center',
    letterSpacing: 0.3
  }
});
