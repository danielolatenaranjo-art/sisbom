/**
 * ============================================================================
 * SENTINEL V3 - NÚCLEO COMPARTIDO DEL ECOSISTEMA (SHARED CORE)
 * ============================================================================
 * Reutilizable en los 8 módulos oficiales (Web React/Vite y Móvil React Native):
 * 1. SENTINEL CAD  (Central de Alarmas y Despacho)
 * 2. SENTINEL ONE  (App Móvil Operativa para Bomberos - iOS / Android)
 * 3. SENTINEL CORE (Control Operativo de Registro y Estadísticas - Capitanías / Comandancia)
 * 4. SENTINEL LINK (Enlace Telecomunicaciones Alertante ↔ Central: App Android SMS/CallerID + Web GPS)
 * 5. SENTINEL SCI  (Sistema de Comando de Incidentes - Tablet / PC: Mapa Táctico, Fuego, Viento/Clima)
 * 6. SENTINEL NAV  (Navegador Táctico en Carros Bomba - Tablet Android: Ruta Óptima y Grifos)
 * 7. SENTINEL CREW (Control y Lista de Asistencia de Bomberos)
 * 8. SENTINEL MED  (Departamento Médico: Fichas Médicas de Bomberos y Atención de Pacientes)
 *
 * LEYES FUNDAMENTALES EN ESTE NÚCLEO:
 * 1. NOMENCLATURA DE COMPAÑÍAS POR UNIDAD:
 *    - Todas las unidades de la 1ª Compañía terminan en 1 (B-1, BX-1, R-1, Z-1, BF-1...).
 *    - Todas las unidades de la 2ª Compañía terminan en 2 (B-2, BX-2, R-2, Z-2...).
 *    - Todas las unidades de la 3ª Compañía terminan en 3 (B-3, BX-3, R-3...), y así sucesivamente.
 *    - El último número del `idCarro` indica siempre la compañía a la que pertenece, además de su
 *      campo canónico `compania` administrado desde SENTINEL CORE.
 * 2. CONTROL MONOTÓNICO POR TIMESTAMP ("MAYOR TIMESTAMP GANA"):
 *    - Todo cambio de estado o de datos genera metadatos con timestamp numérico en milisegundos.
 *    - Ante cualquier cruce entre estado local y snapshot de red (internet lento), siempre prevalece
 *      el dato con el timestamp MAYOR, impidiendo retrocesos de estado o pérdida de datos.
 * 3. DUAL-READ / CANONICAL-WRITE:
 *    - Lectura compatible con datos históricos V2 y canónicos V3.
 *    - Escritura 100% ceñida a `SHARED/ESQUEMA_CANONICO_V3.md`.
 */

// ============================================================================
// 1. UTILIDADES DE TIEMPO Y FORMATO (EPOCH <-> HH:MM / DD-MM-YYYY)
// ============================================================================

export function getLocalTimeString(dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function getLocalDateString(dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

export function getLocalISODateString(dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatEpochToHHMM(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const clean = val.replace(/['"]/g, '').trim();
    if (clean.includes(':')) return clean.substring(0, 5);
  }
  const num = Number(val);
  if (!isNaN(num) && num > 1000000000) {
    return getLocalTimeString(new Date(num));
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return getLocalTimeString(new Date(val.seconds * 1000));
  }
  return '';
}

export function formatEpochToDDMMYYYY(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const clean = val.replace(/['"]/g, '').trim();
    if (/^\d{2}-\d{2}-\d{4}$/.test(clean)) return clean;
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const [y, m, d] = clean.split('-');
      return `${d}-${m}-${y}`;
    }
  }
  const num = Number(val);
  if (!isNaN(num) && num > 1000000000) {
    return getLocalDateString(new Date(num));
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return getLocalDateString(new Date(val.seconds * 1000));
  }
  return '';
}

export function formatDateInputDDMMYYYY(raw = '') {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

export function calculateAgeFromDDMMYYYY(dateStr = '', refDate = new Date()) {
  const match = String(dateStr || '').trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;

  const dd = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  const yyyy = parseInt(match[3], 10);
  if (yyyy < 1900 || mm < 1 || mm > 12 || dd < 1) return null;

  const birth = new Date(yyyy, mm - 1, dd);
  if (birth.getFullYear() !== yyyy || birth.getMonth() !== mm - 1 || birth.getDate() !== dd) {
    return null;
  }

  const ref = refDate instanceof Date ? refDate : new Date(refDate || Date.now());
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  if (today.getTime() < birth.getTime()) return null;

  let years = today.getFullYear() - birth.getFullYear();
  let months = today.getMonth() - birth.getMonth();
  let days = today.getDate() - birth.getDate();

  if (days < 0) {
    months -= 1;
    const daysInPrevMonth = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
    const prevAnchorDay = Math.min(birth.getDate(), daysInPrevMonth);
    days = daysInPrevMonth - prevAnchorDay + today.getDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  if (years < 0) return null;

  const formatted = `${years} ${years === 1 ? 'año' : 'años'}, ${months} ${months === 1 ? 'mes' : 'meses'}, ${days} ${days === 1 ? 'día' : 'días'}`;
  return { years, months, days, formatted };
}

export function parseToEpochMs(val, fallbackHoraStr = '', fallbackFechaStr = '') {
  if (typeof val === 'number' && !isNaN(val) && val > 1000000000) {
    return val;
  }
  if (typeof val === 'object' && val !== null && typeof val.seconds === 'number') {
    return val.seconds * 1000;
  }
  if (typeof val === 'string' && /^\d{10,15}$/.test(val.trim())) {
    return Number(val.trim());
  }
  const parseDateStr = (dStr) => {
    const clean = String(dStr || '').replace(/['"]/g, '').trim();
    if (!clean) return null;
    const m1 = clean.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
    if (m1) return { y: parseInt(m1[3], 10), m: parseInt(m1[2], 10), d: parseInt(m1[1], 10) };
    const m2 = clean.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
    if (m2) return { y: parseInt(m2[1], 10), m: parseInt(m2[2], 10), d: parseInt(m2[3], 10) };
    return null;
  };
  const timeStr = (typeof val === 'string' && val.includes(':')) ? val.trim() : String(fallbackHoraStr || '').trim();
  if (timeStr && timeStr.includes(':')) {
    const [hh, mm] = timeStr.replace(/['"]/g, '').split(':').map(n => parseInt(n, 10));
    if (!isNaN(hh) && !isNaN(mm)) {
      const parsedD = parseDateStr(fallbackFechaStr);
      if (parsedD && !isNaN(parsedD.y) && !isNaN(parsedD.m) && !isNaN(parsedD.d)) {
        return new Date(parsedD.y, parsedD.m - 1, parsedD.d, hh, mm, 0, 0).getTime();
      }
      // Si no hay fecha de respaldo explícita y val era nulo/vacío, no inventar fecha "hoy" para registros vacíos
      if (!val && !fallbackFechaStr) return null;
      const base = new Date();
      base.setHours(hh, mm, 0, 0);
      return base.getTime();
    }
  }
  return null;
}


// ============================================================================
// 2. RESOLUCIÓN CANÓNICA DE COMPAÑÍAS Y UNIDADES (SENTINEL CORE / CAD / ONE)
// Regla Bomberil Chilena:
// - Todas las unidades de la 1ª Compañía terminan en 1 (B-1, BX-1, R-1, Z-1...)
// - Todas las unidades de la 2ª Compañía terminan en 2 (B-2, BX-2, R-2, Z-2...)
// - Todas las unidades de la 3ª Compañía terminan en 3 (B-3, BX-3, R-3...), etc.
// - El último número del `idCarro` es al que le corresponde de la compañía.
// ============================================================================

export function getCompanyOrdinalWord(compId) {
  const num = parseInt(String(compId).replace(/\D/g, ''), 10);
  const ordinals = {
    1: 'PRIMERA',
    2: 'SEGUNDA',
    3: 'TERCERA',
    4: 'CUARTA',
    5: 'QUINTA',
    6: 'SEXTA',
    7: 'SÉPTIMA',
    8: 'OCTAVA',
    9: 'NOVENA',
    10: 'DÉCIMA',
    11: 'DÉCIMO PRIMERA',
    12: 'DÉCIMO SEGUNDA'
  };
  return ordinals[num] || `${compId}ª`;
}

/**
 * Extrae el número de compañía a partir del último número del `idCarro` (ej. "B-1" -> 1, "BX-2" -> 2, "BT-3" -> 3)
 * o desde el campo canónico `compania` si fue provisto explícitamente.
 */
export function resolveCompanyFromVehicleId(idCarro, explicitCompania = null) {
  const cleanId = String(idCarro || '').trim().toUpperCase();
  const matches = cleanId.match(/\d+/g);
  if (matches && matches.length > 0) {
    const lastNum = parseInt(matches[matches.length - 1], 10);
    if (!isNaN(lastNum) && lastNum > 0) {
      return lastNum;
    }
  }
  if (explicitCompania !== undefined && explicitCompania !== null && String(explicitCompania).trim() !== '') {
    const parsed = parseInt(String(explicitCompania).replace(/\D/g, ''), 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return 1;
}

function resolveCompanyIdFromKeyOrData(key, data) {
  const rawAlias = String(data?.alias ?? data?.numero ?? data?.id ?? '').replace(/\D/g, '').trim();
  if (rawAlias) return rawAlias;
  const keyDigits = String(key || '').replace(/\D/g, '').trim();
  if (keyDigits) return keyDigits;
  const combined = `${String(key || '')} ${String(data?.nombre || '')}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const wordMap = [
    ['decimo segunda', '12'], ['decimosegunda', '12'],
    ['decimo primera', '11'], ['decimoprimera', '11'],
    ['decima', '10'],
    ['novena', '9'],
    ['octava', '8'],
    ['septima', '7'],
    ['sexta', '6'],
    ['quinta', '5'],
    ['cuarta', '4'],
    ['tercera', '3'],
    ['segunda', '2'],
    ['primera', '1']
  ];
  for (const [word, num] of wordMap) {
    if (combined.includes(word)) return num;
  }
  return '1';
}

/**
 * Resuelve las compañías activas de la institución a partir de `cuarteles` (licencia)
 * y de las unidades reales registradas (`vehicles`), donde el último número de `idCarro`
 * y el campo canónico `compania` determinan la compañía de cada carro.
 */
export function getInstitutionCompanies(cuarteles, vehicles) {
  const compMap = new Map();

  // 1. Compañías declaradas en la licencia (`saas_clientes.companias` / `cuarteles`)
  if (cuarteles && typeof cuarteles === 'object' && Object.keys(cuarteles).length > 0) {
    Object.entries(cuarteles).forEach(([key, data]) => {
      if (!data || typeof data !== 'object') return;
      const safeId = resolveCompanyIdFromKeyOrData(key, data);
      const prev = compMap.get(safeId);
      const defaultCuartel = safeId === '1' ? 'CUARTEL CENTRAL' : `CUARTEL ${safeId}ª CÍA`;
      const incomingName = String(data?.nombre || '').trim();
      const incomingCuartel = String(data?.cuartel || '').trim();
      const incomingLat = data?.lat ?? data?.latitud ?? data?.latCuartel ?? data?.cuartel_lat ?? data?.cuartelLat ?? null;
      const incomingLng = data?.lng ?? data?.longitud ?? data?.lngCuartel ?? data?.cuartel_long ?? data?.cuartel_lng ?? data?.cuartelLng ?? null;

      compMap.set(safeId, {
        id: safeId,
        ordinal: getCompanyOrdinalWord(safeId),
        name: incomingName || prev?.name || `${safeId}ª COMPAÑÍA`,
        alias: `${safeId}ª CÍA`,
        cuartel: incomingCuartel || prev?.cuartel || defaultCuartel,
        lat: incomingLat ?? prev?.lat ?? null,
        lng: incomingLng ?? prev?.lng ?? null
      });
    });
  }

  // 2. Compañías determinadas por la flota real de carros (último número de idCarro / campo compania)
  if (Array.isArray(vehicles) && vehicles.length > 0) {
    vehicles.forEach(v => {
      const unitId = v?.idCarro || v?.id || '';
      const compNum = resolveCompanyFromVehicleId(unitId, v?.compania);
      const safeId = String(compNum || 1);
      if (!compMap.has(safeId)) {
        compMap.set(safeId, {
          id: safeId,
          ordinal: getCompanyOrdinalWord(safeId),
          name: `${safeId}ª COMPAÑÍA`,
          alias: `${safeId}ª CÍA`,
          cuartel: safeId === '1' ? 'CUARTEL CENTRAL' : `CUARTEL ${safeId}ª CÍA`,
          lat: null,
          lng: null
        });
      }
    });
  }

  if (compMap.size > 0) {
    return Array.from(compMap.values()).sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10));
  }

  return [
    {
      id: '1',
      ordinal: 'PRIMERA',
      name: '1ª COMPAÑÍA',
      alias: '1ª CÍA',
      cuartel: 'CUARTEL CENTRAL',
      lat: null,
      lng: null
    }
  ];
}

export function isSingleCompanyInstitution(cuarteles, vehicles) {
  return getInstitutionCompanies(cuarteles, vehicles).length <= 1;
}

/**
 * Función transversal del ecosistema SENTINEL (`sentinelCore`) para resolver el estado operativo
 * y disponibilidad real de un carro (`0-9 DISP`, `0-8 F/S` o `EN {CLAVE}`).
 * Reutilizable en SENTINEL CAD (Despacho, Agregar Unidad Refuerzo, Mapa Táctico, Material Mayor),
 * SENTINEL CORE, SENTINEL ONE y SENTINEL SCI.
 */
export function resolveCoreUnitStatusInfo(
  unitOrId,
  activeServicesList = [],
  allVehiclesList = [],
  bitacoraMapOrList = null,
  hasLoadedServices = true
) {
  const vehiclesList = Array.isArray(allVehiclesList) ? allVehiclesList : [];
  const servicesList = Array.isArray(activeServicesList) ? activeServicesList : [];

  const unitObj = (typeof unitOrId === 'object' && unitOrId !== null)
    ? unitOrId
    : vehiclesList.find(
        v => String(v.idCarro || v.id || '').replace(/-/g, '').trim().toUpperCase() === String(unitOrId || '').replace(/-/g, '').trim().toUpperCase()
      ) || { idCarro: String(unitOrId || '') };

  const unitId = String(unitObj.idCarro || unitObj.id || '').trim().toUpperCase();
  const normUnitId = unitId.replace(/-/g, '');
  const rawServ = String(unitObj.enServicio ?? '0').trim();
  const rawEst = String(unitObj.estado ?? '0-9').trim().toLowerCase();

  // 1. Verificar si está 0-8 Fuera de Servicio
  const is08 = rawEst === '0' || rawEst === '0-8' || rawEst === 'false' || rawServ === '0-8';
  if (is08) {
    return {
      isAvailable: false,
      is08: true,
      is08Unit: true,
      isOut08: true,
      isInService: false,
      isBusy: false,
      category: 'fuera',
      activeClave: '0-8',
      activeServiceId: null,
      badgeLabel: '0-8 F/S'
    };
  }

  // Helper Dual-Read para evaluar si un despacho `s` mantiene activa a `normUnitId`
  // (soporta `s.units` de CAD/SCI, `s.unidades` mapa u objeto canónico V3 y `s.carros` / `s.vehiculo` legado V2)
  const isUnitActiveInServiceDoc = (s) => {
    if (!s || typeof s !== 'object') return false;
    const svcEst = String(s.estado || 'activa').trim().toLowerCase();
    const rawOpFin = String(s.operadorFinal || '').trim();
    const opFin = rawOpFin === 'null' || rawOpFin === '<null>' ? '' : rawOpFin;
    if (
      ['cancelada', 'cancelado', 'finalizada', 'finalizado', 'cerrada', 'cerrado', 'terminada', 'terminado'].includes(svcEst) ||
      Boolean(opFin) ||
      Number(s.finalizadoAt) > 0
    ) {
      return false;
    }

    // A) Arreglo `s.units` (formato interno CAD / SCI)
    if (Array.isArray(s.units) && s.units.length > 0) {
      return s.units.some((u) => {
        const uName = String(typeof u === 'string' ? u : u?.name || u?.carro || u?.idCarro || '')
          .replace(/-/g, '')
          .trim()
          .toUpperCase();
        if (uName !== normUnitId) return false;
        if (typeof u === 'object' && u !== null) {
          const uSt = String(u.status || u.estadoMovil || u.estado || '').trim().toLowerCase();
          if (uSt === '6-8' || uSt === 'disponible' || uSt === 'finalizado' || Boolean(u.time68 || u.h68 || u.tiempos?.h68)) {
            return false;
          }
        }
        return true;
      });
    }

    // B) Mapa u arreglo `s.unidades` (esquema canónico Firestore `despachos/{idServicio}`)
    if (s.unidades && typeof s.unidades === 'object') {
      if (Array.isArray(s.unidades)) {
        const hit = s.unidades.find((u) => {
          const uName = String(typeof u === 'string' ? u : u?.name || u?.carro || u?.idCarro || '')
            .replace(/-/g, '')
            .trim()
            .toUpperCase();
          return uName === normUnitId;
        });
        if (hit) {
          if (typeof hit === 'object' && hit !== null) {
            const uSt = String(hit.status || hit.estadoMovil || hit.estado || '').trim().toLowerCase();
            if (uSt === '6-8' || uSt === 'disponible' || uSt === 'finalizado' || Boolean(hit.time68 || hit.h68 || hit.tiempos?.h68)) {
              return false;
            }
          }
          return true;
        }
      } else {
        for (const [k, uVal] of Object.entries(s.unidades)) {
          if (uVal === null || uVal === undefined || uVal === '__DELETE_FIELD__' || uVal === false) continue;
          const kNorm = String(k || '').replace(/-/g, '').trim().toUpperCase();
          if (kNorm !== normUnitId) continue;
          if (typeof uVal === 'object') {
            const uSt = String(uVal.status || uVal.estadoMovil || uVal.estado || '').trim().toLowerCase();
            if (
              uSt === '6-8' ||
              uSt === 'disponible' ||
              uSt === 'finalizado' ||
              Boolean(uVal.time68 || uVal.h68 || uVal.hora68 || uVal.tiempos?.h68)
            ) {
              return false;
            }
            const salId = String(uVal.idSalida || uVal.bitacoraId || '').trim();
            if (salId && bitacoraMapOrList && typeof bitacoraMapOrList.forEach === 'function') {
              let closedByBitacora = false;
              bitacoraMapOrList.forEach((b) => {
                if (String(b?.idSalida || b?.id || '').trim() === salId) {
                  if (Boolean(b?.tiempos?.h68 || b?.h68 || b?.hora68)) {
                    closedByBitacora = true;
                  }
                }
              });
              if (closedByBitacora) return false;
            }
          }
          return true;
        }
      }
    }

    // C) Respaldo legado `s.carros` / `s.vehiculo` solo cuando el documento no trae `s.units` ni `s.unidades` poblados
    const hasCanonicalMap =
      s.unidades && typeof s.unidades === 'object' && !Array.isArray(s.unidades) && Object.keys(s.unidades).length > 0;
    if (!hasCanonicalMap) {
      const legacyRaw = s.carros || s.vehiculo || '';
      const legacyArr = Array.isArray(legacyRaw)
        ? legacyRaw
        : String(legacyRaw)
            .split(/[,/]+/)
            .map((x) => x.trim())
            .filter(Boolean);
      if (legacyArr.some((c) => String(c).replace(/-/g, '').trim().toUpperCase() === normUnitId)) {
        return true;
      }
    }

    return false;
  };

  // 2. Buscar si la unidad está asignada activamente en algún despacho de `activeServicesList`
  const activeSvcByUnit = servicesList.find((s) => isUnitActiveInServiceDoc(s));
  if (activeSvcByUnit) {
    const clave = String(activeSvcByUnit.clave || activeSvcByUnit.key || 'ACTO').trim().toUpperCase();
    return {
      isAvailable: false,
      is08: false,
      is08Unit: false,
      isOut08: false,
      isInService: true,
      isBusy: true,
      category: 'emergencia',
      activeClave: clave,
      activeServiceId: String(activeSvcByUnit.id || activeSvcByUnit.idServicio || ''),
      badgeLabel: `EN ${clave}`
    };
  }

  // 3. Si `enServicio` tiene un valor distinto de disponible ("0" / "0-9" / "")
  const isFreeRaw = rawServ === '0' || rawServ === '0-9' || rawServ === '';
  if (!isFreeRaw) {
    // ¿Es un ID de servicio tipo "2026-0008"?
    if (/^\d{4}-\d+$/.test(rawServ)) {
      const matchingSvc = servicesList.find(s => String(s.id || s.idServicio).trim() === rawServ);
      if (matchingSvc) {
        const inActiveUnits = isUnitActiveInServiceDoc(matchingSvc);
        if (inActiveUnits) {
          const clave = String(matchingSvc.clave || matchingSvc.key || 'ACTO').trim().toUpperCase();
          return {
            isAvailable: false,
            is08: false,
            is08Unit: false,
            isOut08: false,
            isInService: true,
            isBusy: true,
            category: 'emergencia',
            activeClave: clave,
            activeServiceId: rawServ,
            badgeLabel: `EN ${clave}`
          };
        }
      }

      if (!hasLoadedServices) {
        let bitClave = '';
        if (bitacoraMapOrList && typeof bitacoraMapOrList.forEach === 'function') {
          bitacoraMapOrList.forEach(b => {
            if (b?.idServicio === rawServ && b?.clave) bitClave = b.clave;
          });
        }
        const labelClave = bitClave ? String(bitClave).toUpperCase() : 'SERVICIO';
        return {
          isAvailable: false,
          is08: false,
          is08Unit: false,
          isOut08: false,
          isInService: true,
          isBusy: true,
          category: 'emergencia',
          activeClave: labelClave,
          activeServiceId: rawServ,
          badgeLabel: `EN ${labelClave}`
        };
      }

      return {
        isAvailable: true,
        is08: false,
        is08Unit: false,
        isOut08: false,
        isInService: false,
        isBusy: false,
        category: 'disponible',
        activeClave: null,
        activeServiceId: null,
        badgeLabel: '0-9 DISP'
      };
    }

    const cleanClave = rawServ === '1' ? 'ACTO' : rawServ.toUpperCase();
    const unitMetaTs = Number(unitObj?._metaTimestamp || 0);

    // Si es una salida especial ("6-14", "10-9", "6-13") y tenemos bitácoras cargadas,
    // verificar que tenga al menos una bitácora abierta sin timestamp de cierre 6-8 (h68 / tiempos.h68).
    // Si todas las bitácoras de ese carro están cerradas con 6-8 (y la asignación del vehículo no acaba de
    // ocurrir hace <120s con _metaTimestamp posterior al último cierre mientras llega el snapshot de bitácora),
    // el carro está disponible (0-9).
    if ((cleanClave === '6-14' || cleanClave === '10-9' || cleanClave === '6-13') && bitacoraMapOrList && typeof bitacoraMapOrList.forEach === 'function') {
      let hasAnyBitacoraForCarro = false;
      let hasOpenBitacoraForCarro = false;
      let maxClosedBitacoraTs = 0;
      bitacoraMapOrList.forEach(b => {
        const bCarro = String(b?.carro || b?.idCarro || '').replace(/-/g, '').trim().toUpperCase();
        if (bCarro === normUnitId) {
          hasAnyBitacoraForCarro = true;
          const closedTs = Number(b?.tiempos?.h68 || b?.h68 || 0);
          const rawH68Str = String(b?.hora68 || b?.time68 || '').trim();
          const hasH68Str = Boolean(rawH68Str && rawH68Str !== '--:--' && rawH68Str !== '-');
          const isClosed = closedTs > 0 || hasH68Str || String(b?.unitStatus || b?.status || '').trim() === '6-8';
          if (!isClosed) {
            hasOpenBitacoraForCarro = true;
          } else {
            const candidateTs = Math.max(closedTs, Number(b?._metaTimestamp || 0));
            if (candidateTs > maxClosedBitacoraTs) {
              maxClosedBitacoraTs = candidateTs;
            }
          }
        }
      });
      const isFreshVehicleAssignmentInFlight =
        unitMetaTs > 0 &&
        unitMetaTs > maxClosedBitacoraTs &&
        Math.abs(Date.now() - unitMetaTs) < 120_000;

      if (hasAnyBitacoraForCarro && !hasOpenBitacoraForCarro && !isFreshVehicleAssignmentInFlight) {
        return {
          isAvailable: true,
          is08: false,
          is08Unit: false,
          isOut08: false,
          isInService: false,
          isBusy: false,
          category: 'disponible',
          activeClave: null,
          activeServiceId: null,
          badgeLabel: '0-9 DISP'
        };
      }
    }

    return {
      isAvailable: false,
      is08: false,
      is08Unit: false,
      isOut08: false,
      isInService: true,
      isBusy: true,
      category: 'emergencia',
      activeClave: cleanClave,
      activeServiceId: rawServ,
      badgeLabel: `EN ${cleanClave}`
    };
  }

  // 4. Respaldo canónico para salidas especiales activas ("6-14", "10-9", "6-13") en `bitacora`:
  // Si el carro aún tiene una salida especial del día abierta sin 6-8 (`!h68`, últimas 24h) pero `vehiculos.enServicio`
  // llegó desfasado o quedó en "0", mantener la unidad como `EN {CLAVE}` hasta que se registre su 6-8 real.
  if (bitacoraMapOrList && typeof bitacoraMapOrList.forEach === 'function') {
    const MAX_OPEN_SPECIAL_AGE_MS = 24 * 60 * 60 * 1000;
    const nowMs = Date.now();
    let newestOpenSpecialClave = '';
    let newestOpenSpecialTs = 0;

    bitacoraMapOrList.forEach(b => {
      if (!b || typeof b !== 'object') return;
      const bCarro = String(b.carro || b.idCarro || '').replace(/-/g, '').trim().toUpperCase();
      if (bCarro !== normUnitId) return;
      const bSvcId = String(b.idServicio || '').trim();
      const bClave = String(b.clave || b.tipo || '').trim().toUpperCase();
      if (bSvcId || (bClave !== '6-14' && bClave !== '10-9' && bClave !== '6-13')) return;

      const closedTs = Number(b.tiempos?.h68 || b.h68 || 0);
      const rawH68Str = String(b.hora68 || b.time68 || '').trim();
      const hasH68Str = Boolean(rawH68Str && rawH68Str !== '--:--' && rawH68Str !== '-');
      if (closedTs > 0 || hasH68Str || String(b.unitStatus || b.status || '').trim() === '6-8') return;

      const startTs = Number(b.tiempos?.h60 || b.h60 || b._metaTimestamp || 0);
      if (!startTs || (nowMs - startTs) > MAX_OPEN_SPECIAL_AGE_MS) return;

      if (startTs >= newestOpenSpecialTs) {
        newestOpenSpecialTs = startTs;
        newestOpenSpecialClave = bClave;
      }
    });

    if (newestOpenSpecialClave) {
      return {
        isAvailable: false,
        is08: false,
        is08Unit: false,
        isOut08: false,
        isInService: true,
        isBusy: true,
        category: 'emergencia',
        activeClave: newestOpenSpecialClave,
        activeServiceId: newestOpenSpecialClave,
        badgeLabel: `EN ${newestOpenSpecialClave}`
      };
    }
  }

  return {
    isAvailable: true,
    is08: false,
    is08Unit: false,
    isOut08: false,
    isInService: false,
    isBusy: false,
    category: 'disponible',
    activeClave: null,
    activeServiceId: null,
    badgeLabel: '0-9 DISP'
  };
}

// ============================================================================
// 3. MOTOR DE METADATOS CON TIMESTAMP ANTI-RETROCESOS ("EL MAYOR TIMESTAMP GANA")
// ============================================================================

const STATUS_PROGRESSION_ORDER = {
  pending_departure: 0,
  despachado: 0,
  en_trayecto: 1,
  'en trayecto': 1,
  en_lugar: 2,
  'en lugar': 2,
  '6-15': 2.5,
  '6-15 hospital': 2.5,
  retorno: 3,
  finalizado: 4,
  'en cuartel': 4,
  disponible: 5,
  '6-8': 5
};

/**
 * Calcula el timestamp máximo (más reciente) de cualquier documento o entidad
 * revisando todos sus campos temporales y metadatos.
 */
export function getEntityMaxTimestamp(entity = {}) {
  if (!entity || typeof entity !== 'object') return 0;
  const candidates = [
    entity._metaTimestamp,
    entity.lastLocalUpdate,
    entity.timestamp,
    entity.finalizadoAt,
    entity.h67,
    entity.createdAt,
    entity.epoch68,
    entity.epoch610,
    entity.epoch69,
    entity.epoch63,
    entity.epoch60,
    entity.tiempos?.h68,
    entity.tiempos?.h610,
    entity.tiempos?.h69,
    entity.tiempos?.h63,
    entity.tiempos?.h60,
    entity.tiempos?.h615,
    entity.solicitudConductorTimestamp,
    entity.solicitudPersonalTimestamp,
    entity.aprobadoAt,
    entity.queuedAt,
    entity.evacuar?.updatedAt,
    entity.evacuar?.triggeredAt,
    entity.evacuationAlert?.triggeredAt
  ];

  if (entity._fieldTimestamps && typeof entity._fieldTimestamps === 'object') {
    Object.values(entity._fieldTimestamps).forEach(ts => candidates.push(ts));
  }

  if (entity.unidades && typeof entity.unidades === 'object') {
    Object.values(entity.unidades).forEach(u => {
      if (u && typeof u === 'object') {
        candidates.push(u.solicitudConductorTimestamp, u.solicitudPersonalTimestamp, u._metaTimestamp);
      }
    });
  }

  let maxTs = 0;
  for (const c of candidates) {
    const num = Number(c);
    if (!isNaN(num) && num > maxTs) {
      maxTs = num;
    }
  }
  return maxTs;
}

/**
 * Fusiona dos estados de una unidad (local vs remoto de Firestore) garantizando
 * que SIEMPRE gane el proceso con el MAYOR timestamp y que los estados de salida
 * (6-0 -> 6-3 -> 6-9 -> 6-10 -> 6-8) jamás retrocedan por un snapshot atrasado.
 */
export function mergeServiceUnitByHigherTimestamp(localUnit = {}, remoteUnit = {}) {
  if (!localUnit || !localUnit.name) return remoteUnit;
  if (!remoteUnit || !remoteUnit.name) return localUnit;

  const localTs = getEntityMaxTimestamp(localUnit);
  const remoteTs = getEntityMaxTimestamp(remoteUnit);

  // Si ambos tienen idSalida distintos, pertenecen a dos salidas diferentes del mismo carro:
  // nunca mezclar sus tiempos monotónicamente; prevalece íntegramente la salida más reciente.
  const localSalidaId = String(localUnit.idSalida || '').trim();
  const remoteSalidaId = String(remoteUnit.idSalida || '').trim();
  if (localSalidaId && remoteSalidaId && localSalidaId !== remoteSalidaId) {
    return localTs >= remoteTs ? localUnit : remoteUnit;
  }

  // Si una de las unidades es un placeholder inicial en blanco (pending_departure sin idSalida, sin 6-0 y sin dotación)
  // y la otra ya estaba cerrada (6-8), prevalece la nueva pendiente sin arrastrar la salida anterior cerrada.
  // Si ambas están abiertas (!isRemoteClosed && !isLocalClosed), JAMÁS descartar la unidad que ya trae idSalida, 6-0 o dotación
  // aunque exista desfase de reloj entre el PC (SENTINEL CAD) y el móvil/tablet (SENTINEL LINK / NAV).
  const localHasCrewOrInfo = Boolean(
    String(localUnit.driverRad || '').trim() ||
    String(localUnit.obacRad || '').trim() ||
    String(localUnit.count || '').trim() ||
    (Array.isArray(localUnit.tripulacion) && localUnit.tripulacion.length > 0)
  );
  const remoteHasCrewOrInfo = Boolean(
    String(remoteUnit.driverRad || '').trim() ||
    String(remoteUnit.obacRad || '').trim() ||
    String(remoteUnit.count || '').trim() ||
    (Array.isArray(remoteUnit.tripulacion) && remoteUnit.tripulacion.length > 0)
  );
  const isLocalFreshPending =
    !localSalidaId &&
    !localUnit.epoch60 &&
    !localUnit.departureTime &&
    !localHasCrewOrInfo &&
    (!localUnit.status || localUnit.status === 'pending_departure');
  const isRemoteFreshPending =
    !remoteSalidaId &&
    !remoteUnit.epoch60 &&
    !remoteUnit.departureTime &&
    !remoteHasCrewOrInfo &&
    (!remoteUnit.status || remoteUnit.status === 'pending_departure');
  const isLocalClosed = Boolean(localUnit.epoch68 || localUnit.time68 || localUnit.status === '6-8' || localUnit.status === 'disponible');
  const isRemoteClosed = Boolean(remoteUnit.epoch68 || remoteUnit.time68 || remoteUnit.status === '6-8' || remoteUnit.status === 'disponible');

  if (isLocalFreshPending && isRemoteClosed) {
    return localUnit;
  }
  if (isRemoteFreshPending && isLocalClosed) {
    return remoteUnit;
  }

  const localFieldTs = localUnit._fieldTimestamps || {};
  const remoteFieldTs = remoteUnit._fieldTimestamps || {};

  // Los timestamps progresivos de salida (6-0, 6-3, 6-15, 6-9, 6-10, 6-8) son monotónicos:
  // si ya existe un timestamp en cualquiera de los dos, se conserva el mayor (nunca vuelve a null).
  const epoch60 = Math.max(Number(localUnit.epoch60 || 0), Number(remoteUnit.epoch60 || 0)) || null;
  const epoch63 = Math.max(Number(localUnit.epoch63 || 0), Number(remoteUnit.epoch63 || 0)) || null;
  const epoch615 = Math.max(Number(localUnit.epoch615 || 0), Number(remoteUnit.epoch615 || 0)) || null;
  const epoch69 = Math.max(Number(localUnit.epoch69 || 0), Number(remoteUnit.epoch69 || 0)) || null;
  const epoch610 = Math.max(Number(localUnit.epoch610 || 0), Number(remoteUnit.epoch610 || 0)) || null;
  const epoch68 = Math.max(Number(localUnit.epoch68 || 0), Number(remoteUnit.epoch68 || 0)) || null;

  const departureTime = formatEpochToHHMM(epoch60) || localUnit.departureTime || remoteUnit.departureTime || '';
  const arrivalTime = formatEpochToHHMM(epoch63) || localUnit.arrivalTime || remoteUnit.arrivalTime || '';
  const departureTime615 = formatEpochToHHMM(epoch615) || localUnit.departureTime615 || remoteUnit.departureTime615 || '';
  const time69 = formatEpochToHHMM(epoch69) || localUnit.time69 || remoteUnit.time69 || '';
  const time610 = formatEpochToHHMM(epoch610) || localUnit.time610 || remoteUnit.time610 || '';
  const time68 = formatEpochToHHMM(epoch68) || localUnit.time68 || remoteUnit.time68 || '';

  // Resolver estado sin retroceso
  const localOrder = STATUS_PROGRESSION_ORDER[localUnit.status] ?? 0;
  const remoteOrder = STATUS_PROGRESSION_ORDER[remoteUnit.status] ?? 0;
  let status = localOrder >= remoteOrder ? localUnit.status : remoteUnit.status;
  if (epoch68 || time68) status = '6-8';
  else if (epoch610 || time610) status = 'finalizado';
  else if (epoch69 || time69) status = 'retorno';
  else if ((epoch615 || departureTime615) && (!epoch63 || !epoch615 || epoch615 >= epoch63)) status = '6-15';
  else if (epoch63 || arrivalTime) status = 'en_lugar';
  else if (epoch60 || departureTime) status = 'en_trayecto';

  // Función auxiliar por campo: gana el campo con mayor timestamp de modificación;
  // si un lado tiene dato y el otro está vacío, se preserva el dato no vacío a menos que el vacío tenga un timestamp explícito mayor.
  const pickField = (fieldName) => {
    const lVal = localUnit[fieldName];
    const rVal = remoteUnit[fieldName];
    const lFts = Number(localFieldTs[fieldName] || localTs || 0);
    const rFts = Number(remoteFieldTs[fieldName] || remoteTs || 0);

    const lHas = lVal !== undefined && lVal !== null && String(lVal).trim() !== '';
    const rHas = rVal !== undefined && rVal !== null && String(rVal).trim() !== '';

    if (lHas && !rHas) {
      return (Number(remoteFieldTs[fieldName] || 0) > lFts) ? rVal : lVal;
    }
    if (!lHas && rHas) {
      return (Number(localFieldTs[fieldName] || 0) > rFts) ? lVal : rVal;
    }
    return lFts >= rFts ? lVal : rVal;
  };

  const mergedFieldTimestamps = {
    ...remoteFieldTs,
    ...localFieldTs
  };
  Object.keys(mergedFieldTimestamps).forEach(k => {
    mergedFieldTimestamps[k] = Math.max(Number(localFieldTs[k] || 0), Number(remoteFieldTs[k] || 0));
  });

  const mergedTripulacion = (() => {
    const lTrip = Array.isArray(localUnit.tripulacion) && localUnit.tripulacion.length > 0 ? localUnit.tripulacion : null;
    const rTrip = Array.isArray(remoteUnit.tripulacion) && remoteUnit.tripulacion.length > 0 ? remoteUnit.tripulacion : null;
    if (lTrip && !rTrip) return lTrip;
    if (!lTrip && rTrip) return rTrip;
    if (lTrip && rTrip) {
      const lFts = Number(localFieldTs.tripulacion || localTs || 0);
      const rFts = Number(remoteFieldTs.tripulacion || remoteTs || 0);
      return lFts >= rFts ? lTrip : rTrip;
    }
    return [];
  })();

  return {
    ...remoteUnit,
    ...localUnit,
    name: localUnit.name || remoteUnit.name,
    idSalida: localUnit.idSalida || remoteUnit.idSalida || '',
    status,
    driverRad: pickField('driverRad') || '',
    driverName: pickField('driverName') || '',
    obacRad: pickField('obacRad') || '',
    obacName: pickField('obacName') || '',
    count: pickField('count') || '',
    tripulacion: mergedTripulacion,
    tripInfo: pickField('tripInfo') || '',
    report: pickField('report') || '',
    observation: pickField('observation') || '',
    kmVal: pickField('kmVal') || '',
    departureTime,
    arrivalTime,
    departureTime615,
    time69,
    time610,
    time68,
    epoch60,
    epoch63,
    epoch615,
    epoch69,
    epoch610,
    epoch68,
    is615: status === '6-15' || Boolean((epoch615 || departureTime615) && !epoch69 && !time69 && !epoch610 && !time610 && !epoch68 && !time68),
    solicitudConductorTimestamp: Math.max(
      Number(localUnit.solicitudConductorTimestamp || 0),
      Number(remoteUnit.solicitudConductorTimestamp || 0)
    ) || null,
    solicitudPersonalTimestamp: Math.max(
      Number(localUnit.solicitudPersonalTimestamp || 0),
      Number(remoteUnit.solicitudPersonalTimestamp || 0)
    ) || null,
    dirigirse: pickField('dirigirse') || null,
    _metaTimestamp: Math.max(localTs, remoteTs),
    _fieldTimestamps: mergedFieldTimestamps
  };
}

// ============================================================================
// 4. LECTORES DUALES (DUAL-READ: COMPATIBLE CON HISTÓRICO V2 Y CANÓNICO V3)
// ============================================================================

/**
 * Extrae el código radial desde un campo que puede ser objeto canónico V3 `{ idRadial, nombre }`
 * o string histórico V2 `"112"` o `"1 - CRISTIAN LOPEZ MELLA"`.
 */
export function extractPersonRadial(val) {
  if (!val) return '';
  if (typeof val === 'object') {
    const rawRad = String(val.idRadial || val.codigoRadial || val.id || '').trim();
    const sepMatch = rawRad.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/);
    return sepMatch ? sepMatch[1].trim() : rawRad;
  }
  const str = String(val).trim();
  const sepMatch = str.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/);
  return sepMatch ? sepMatch[1].trim() : str;
}

export function extractPersonName(val) {
  if (!val) return '';
  if (typeof val === 'object') {
    const explicitName = String(val.nombre || val.nombreBombero || '').trim();
    if (explicitName) return explicitName;
    const rawRad = String(val.idRadial || val.codigoRadial || '').trim();
    const sepMatch = rawRad.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/);
    return sepMatch ? sepMatch[2].trim() : '';
  }
  const str = String(val).trim();
  const sepMatch = str.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/);
  return sepMatch ? sepMatch[2].trim() : '';
}

/**
 * Formatea el nombre de una persona mostrando el primer nombre y el penúltimo nombre registrado
 * (ej. "CRISTIAN ANDRES LOPEZ MELLA" -> "CRISTIAN LOPEZ").
 * Si la cadena incluye un prefijo separado por " - " (ej. "1 - CRISTIAN ANDRES LOPEZ MELLA" o
 * "COMANDANTE - CRISTIAN ANDRES LOPEZ MELLA"), preserva el prefijo y formatea la parte del nombre.
 */
export function formatShortPersonName(rawName) {
  if (!rawName) return '';
  let str = '';
  if (typeof rawName === 'object') {
    str = String(rawName.nombre || rawName.nombreBombero || '').trim();
  } else {
    str = String(rawName).trim();
  }
  if (!str) return '';

  const formatWords = (part) => {
    const clean = String(part || '').trim();
    if (!clean) return '';
    const parenMatch = clean.match(/^(.*?)\s*(\([^)]*\))$/);
    if (parenMatch) {
      const base = parenMatch[1].trim();
      const suffix = parenMatch[2].trim();
      const words = base.split(/\s+/).filter(Boolean);
      const shortBase = words.length >= 3 ? `${words[0]} ${words[words.length - 2]}` : words.join(' ');
      return `${shortBase} ${suffix}`.trim();
    }
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length >= 3) {
      return `${words[0]} ${words[words.length - 2]}`;
    }
    return words.join(' ');
  };

  const dashIdx = str.indexOf(' - ');
  if (dashIdx !== -1) {
    const prefix = str.slice(0, dashIdx).trim();
    const rest = str.slice(dashIdx + 3).trim();
    if (!rest) return prefix;
    return `${prefix} - ${formatWords(rest)}`;
  }

  return formatWords(str);
}

/**
 * Normaliza un documento de `bitacora/{idSalida}` leyendo tanto el esquema canónico V3
 * (`SHARED/ESQUEMA_CANONICO_V3.md`: `conductor: { idRadial, nombre }`, `obac: { idRadial, nombre }`,
 * `cuantosBomberos`, `tripulacion: []`, `tiempos: { h60, h63, h68, h69, h610, h615 }`, `estadoMovil`)
 * como el esquema histórico V2 (`hora60`, `fecha60`, `idCarro`, `lugar`, `cuantosBomberos`, `km`).
 */
export function normalizeBitacoraDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const idSalida = String(raw.idSalida || raw.ID || docId || '').trim();
  const idServicio = String(raw.idServicio || raw.idDespacho || '').trim();
  const carro = String(raw.carro || raw.idCarro || '').trim().toUpperCase();
  const compania = resolveCompanyFromVehicleId(carro, raw.compania);
  const clave = String(raw.clave || raw.key || '').trim();
  const subclave = String(raw.subclave || '').trim();
  const claveApoyo = String(raw.claveApoyo || '').trim();
  const direccion = String(raw.direccion || raw.lugar || '').trim();

  const conductorRadial = extractPersonRadial(raw.conductor || raw.driverRad);
  const conductorNombre = extractPersonName(raw.conductor);
  const obacRadial = extractPersonRadial(raw.obac || raw.obacRad);
  const obacNombre = extractPersonName(raw.obac);

  const rawTripulacion = raw.tripulacion;
  const tripulacionArray = Array.isArray(rawTripulacion) ? rawTripulacion : [];
  const cuantosBomberosVal = raw.cuantosBomberos !== undefined && raw.cuantosBomberos !== null
    ? raw.cuantosBomberos
    : (typeof rawTripulacion === 'string' || typeof rawTripulacion === 'number'
      ? rawTripulacion
      : (raw.cantidadTripulantes ?? raw.tripulantes ?? (tripulacionArray.length > 0 ? tripulacionArray.length : '')));

  const kmLlegada = parseInt(String(raw.kmLlegada ?? raw.km ?? '0').replace(/\D/g, ''), 10) || 0;

  const baseRefDate = String(
    raw.fecha60 || raw.fechaDespacho || raw.fecha || raw.fecha63 || raw.fecha69 || raw.fecha610 || raw.fecha68 || ''
  ).trim();

  const h60 = parseToEpochMs(raw.tiempos?.h60 ?? raw.h60, raw.hora60, raw.fecha60 || baseRefDate);
  const h63 = parseToEpochMs(raw.tiempos?.h63 ?? raw.h63, raw.hora63, raw.fecha63 || baseRefDate);
  const h69 = parseToEpochMs(raw.tiempos?.h69 ?? raw.h69, raw.hora69, raw.fecha69 || baseRefDate);
  const h610 = parseToEpochMs(raw.tiempos?.h610 ?? raw.h610, raw.hora610, raw.fecha610 || baseRefDate);
  const h68 = parseToEpochMs(raw.tiempos?.h68 ?? raw.h68, raw.hora68, raw.fecha68 || baseRefDate);
  const h615 = parseToEpochMs(raw.tiempos?.h615 ?? raw.h615, raw.hora615, raw.fecha615 || baseRefDate);

  const hora60 = formatEpochToHHMM(h60) || String(raw.hora60 || '').replace(/['"]/g, '').trim();
  const hora63 = formatEpochToHHMM(h63) || String(raw.hora63 || '').replace(/['"]/g, '').trim();
  const hora615 = formatEpochToHHMM(h615) || String(raw.hora615 || '').replace(/['"]/g, '').trim();
  const hora69 = formatEpochToHHMM(h69) || String(raw.hora69 || '').replace(/['"]/g, '').trim();
  const hora610 = formatEpochToHHMM(h610) || String(raw.hora610 || '').replace(/['"]/g, '').trim();
  const hora68 = formatEpochToHHMM(h68) || String(raw.hora68 || '').replace(/['"]/g, '').trim();

  const fecha60 = formatEpochToDDMMYYYY(h60) || String(raw.fecha60 || baseRefDate).trim();
  const fecha63 = formatEpochToDDMMYYYY(h63) || String(raw.fecha63 || '').trim();
  const fecha69 = formatEpochToDDMMYYYY(h69) || String(raw.fecha69 || '').trim();
  const fecha610 = formatEpochToDDMMYYYY(h610) || String(raw.fecha610 || '').trim();
  const fecha68 = formatEpochToDDMMYYYY(h68) || String(raw.fecha68 || '').trim();

  const preinforme = String(
    raw.preinforme ??
    raw.preInforme ??
    raw.preInforme60 ??
    raw.preinformeUnidad ??
    raw.motivo ??
    raw.motivoSalida ??
    ''
  ).trim();
  const informe63 = String(raw.informe63 ?? raw.informePreliminar ?? raw.report ?? '').trim();
  const rawObs = String(raw.observacion ?? raw.observaciones ?? '').trim();
  const observacion = /^LIBERACI[OÓ]N\s+URGENTE/i.test(rawObs) ? '' : rawObs;

  let unitStatus = 'pending_departure';
  let estadoMovil = String(raw.estadoMovil || '').trim();
  if (h68 || hora68) {
    unitStatus = '6-8';
    if (!estadoMovil) estadoMovil = 'en cuartel';
  } else if (h610 || hora610) {
    unitStatus = 'finalizado';
    if (!estadoMovil) estadoMovil = 'en cuartel';
  } else if (h69 || hora69) {
    unitStatus = 'retorno';
    if (!estadoMovil) estadoMovil = 'retorno';
  } else if ((h615 || hora615) && (!h63 || !h615 || h615 >= h63)) {
    unitStatus = '6-15';
    if (!estadoMovil) estadoMovil = '6-15 hospital';
  } else if (h63 || hora63) {
    unitStatus = 'en_lugar';
    if (!estadoMovil) estadoMovil = 'en lugar';
  } else if (h60 || hora60) {
    unitStatus = 'en_trayecto';
    if (!estadoMovil) estadoMovil = 'en trayecto';
  }

  const maxTs = Math.max(
    h68 || 0,
    h610 || 0,
    h69 || 0,
    h63 || 0,
    h60 || 0,
    h615 || 0,
    Number(raw.aprobadoCapitaniaAt || 0),
    Number(raw.aprobadoComandanciaAt || 0),
    Number(raw.observadoAt || 0),
    Number(raw.dirigirse?.updatedAt || raw.dirigirse?.timestampOrden || 0),
    Number(raw._metaTimestamp || 0)
  );

  const aprobadoCapitaniaPor = String(raw.aprobadoCapitaniaPor || '').trim().toUpperCase();
  const aprobadoCapitaniaAt = parseToEpochMs(raw.aprobadoCapitaniaAt) || null;
  const aprobadoComandanciaPor = String(raw.aprobadoComandanciaPor || raw.aprobadoPor || '').trim().toUpperCase();
  const aprobadoComandanciaAt = parseToEpochMs(raw.aprobadoComandanciaAt ?? raw.aprobadoAt) || null;
  const observacionComandancia = String(raw.observacionComandancia || '').trim();
  const observadoPor = String(raw.observadoPor || '').trim().toUpperCase();
  const observadoAt = parseToEpochMs(raw.observadoAt) || null;
  const estadoRevision = normalizeCoreReviewState(raw);

  const rawDirigirse = raw.dirigirse && typeof raw.dirigirse === 'object' ? raw.dirigirse : null;
  const dirLat = Number(rawDirigirse?.lat ?? rawDirigirse?.latitude ?? 0);
  const dirLng = Number(rawDirigirse?.long ?? rawDirigirse?.lng ?? rawDirigirse?.lon ?? rawDirigirse?.longitude ?? 0);
  const dirSinRuta = rawDirigirse?.sinRuta === true;
  const dirUpdatedAt =
    Number(rawDirigirse?.updatedAt || rawDirigirse?.timestampOrden || raw._metaTimestamp || 0) || 0;
  const dirigirse = dirSinRuta
    ? {
        lat: 0,
        long: 0,
        lng: 0,
        sinRuta: true,
        lado: String(rawDirigirse?.lado || rawDirigirse?.sector || '').trim().toUpperCase(),
        instruccion: String(rawDirigirse?.instruccion || rawDirigirse?.tarea || 'SIN RUTA').trim(),
        ...(rawDirigirse?.origen ? { origen: String(rawDirigirse.origen).trim().toUpperCase() } : {}),
        updatedAt: dirUpdatedAt
      }
    : !isNaN(dirLat) && !isNaN(dirLng) && (dirLat !== 0 || dirLng !== 0)
      ? {
          lat: dirLat,
          long: dirLng,
          lng: dirLng,
          sinRuta: false,
          lado: String(rawDirigirse?.lado || rawDirigirse?.sector || '').trim().toUpperCase(),
          instruccion: String(rawDirigirse?.instruccion || rawDirigirse?.tarea || '').trim(),
          ...(rawDirigirse?.origen ? { origen: String(rawDirigirse.origen).trim().toUpperCase() } : {}),
          updatedAt: dirUpdatedAt
        }
      : null;

  return {
    idSalida,
    idServicio,
    carro,
    compania,
    clave,
    subclave,
    claveApoyo,
    direccion,
    conductorObj: { idRadial: conductorRadial, nombre: conductorNombre },
    obacObj: { idRadial: obacRadial, nombre: obacNombre },
    conductor: conductorRadial,
    obac: obacRadial,
    cuantosBomberos: cuantosBomberosVal,
    tripulacion: tripulacionArray,
    tripulantes: String(cuantosBomberosVal ?? ''),
    kmLlegada,
    estadoMovil,
    tiempos: { h60, h63, h68, h69, h610, h615 },
    h60,
    h63,
    h69,
    h610,
    h68,
    h615,
    preinforme,
    informe63,
    observacion,
    dirigirse,
    hora60,
    hora63,
    hora615,
    hora69,
    hora610,
    hora68,
    fecha60,
    fecha63,
    fecha69,
    fecha610,
    fecha68,
    unitStatus,
    estadoRevision,
    aprobadoCapitaniaPor,
    aprobadoCapitaniaAt,
    aprobadoComandanciaPor,
    aprobadoComandanciaAt,
    observacionComandancia,
    observadoPor,
    observadoAt,
    _metaTimestamp: maxTs
  };
}

/**
 * Convierte un registro normalizado de `bitacora` en el objeto `unit` en memoria que usa EmergencyControlView,
 * aplicando fusión por Mayor Timestamp (`mergeServiceUnitByHigherTimestamp`) para impedir retrocesos.
 */
export function bitacoraToServiceUnit(bitacoraNorm, existingUnit = {}, dispatchUnitMeta = {}) {
  const b = bitacoraNorm || {};
  const ex = existingUnit || {};
  const meta = dispatchUnitMeta || {};

  const departureTime = b.hora60 || ex.departureTime || '';
  const arrivalTime = b.hora63 || ex.arrivalTime || '';
  const departureTime615 = b.hora615 || formatEpochToHHMM(b.tiempos?.h615) || ex.departureTime615 || '';
  const time69 = b.hora69 || ex.time69 || '';
  const time610 = b.hora610 || ex.time610 || '';
  const time68 = b.hora68 || ex.time68 || '';

  const rawMovil = String(b.estadoMovil || '').trim().toLowerCase();
  const returnedToScene = rawMovil === 'en lugar' || rawMovil === '6-3';
  let status = ex.status || 'pending_departure';
  if (time68 || b.tiempos?.h68) {
    status = '6-8';
  } else if (time610 || b.tiempos?.h610) {
    status = 'finalizado';
  } else if (time69 || b.tiempos?.h69) {
    status = 'retorno';
  } else if (!returnedToScene && (departureTime615 || b.tiempos?.h615) && (!b.tiempos?.h63 || !b.tiempos?.h615 || b.tiempos.h615 >= b.tiempos.h63)) {
    status = '6-15';
  } else if (arrivalTime || b.tiempos?.h63) {
    status = 'en_lugar';
  } else if (departureTime || b.tiempos?.h60) {
    status = 'en_trayecto';
  }

  const remoteCandidate = {
    name: b.carro || ex.name || '',
    idSalida: b.idSalida || meta.idSalida || ex.idSalida || '',
    status,
    driverRad: b.conductor || b.conductorObj?.nombre || '',
    driverName: b.conductorObj?.nombre || ex.driverName || '',
    obacRad: b.obac || b.obacObj?.nombre || '',
    obacName: b.obacObj?.nombre || ex.obacName || '',
    count: b.cuantosBomberos !== undefined && b.cuantosBomberos !== '' ? String(b.cuantosBomberos) : '',
    tripulacion: Array.isArray(b.tripulacion) ? b.tripulacion : (Array.isArray(ex.tripulacion) ? ex.tripulacion : []),
    tripInfo: b.preinforme || '',
    report: b.informe63 || '',
    observation: b.observacion || '',
    kmVal: b.kmLlegada ? String(b.kmLlegada) : '',
    departureTime,
    arrivalTime,
    departureTime615,
    time69,
    time610,
    time68,
    epoch60: b.tiempos?.h60 || null,
    epoch63: b.tiempos?.h63 || null,
    epoch615: b.tiempos?.h615 || ex.epoch615 || null,
    epoch69: b.tiempos?.h69 || null,
    epoch610: b.tiempos?.h610 || null,
    epoch68: b.tiempos?.h68 || null,
    is615: status === '6-15',
    solicitudConductorTimestamp: meta.solicitudConductorTimestamp || ex.solicitudConductorTimestamp || null,
    solicitudPersonalTimestamp: meta.solicitudPersonalTimestamp || ex.solicitudPersonalTimestamp || null,
    dirigirse: b.dirigirse || meta.dirigirse || ex.dirigirse || null,
    _metaTimestamp: b._metaTimestamp || 0
  };

  return mergeServiceUnitByHigherTimestamp(ex, remoteCandidate);
}

// ============================================================================
// 5. CONSTRUCTORES CANÓNICOS ESTRICTOS (CANONICAL-WRITE: 100% ESQUEMA_CANONICO_V3.md)
// ============================================================================

/**
 * 1. Colección `despachos/{idServicio}` — Campos canónicos de ESQUEMA_CANONICO_V3.md
 */
export const CANONICAL_DISPATCH_KEYS = new Set([
  'idServicio',
  'clave',
  'subclave',
  'claveApoyo',
  'direccion',
  'referencia',
  'comuna',
  'geo',
  'alertante',
  'alertanteGeo',
  'companias',
  'unidades',
  'estado',
  'createdAt',
  'h67',
  'finalizadoAt',
  'operadorInicial',
  'operadorFinal',
  'preinforme',
  'informeObac',
  'observacion',
  'idLista',
  'idListaPrincipal',
  'obacRad',
  'obacServicio',
  'sirena',
  'visibleMovil',
  'pushSent',
  'evacuar',
  '_allowFinalizedEdit',
  '_metaTimestamp',
  '_fieldTimestamps'
]);

export function sanitizeCanonicalUnidadesMap(unidadesInput = {}, unitsArray = []) {
  const cleanMap = {};

  if (unidadesInput && typeof unidadesInput === 'object' && !Array.isArray(unidadesInput)) {
    const currentYear = new Date().getFullYear();
    Object.entries(unidadesInput).forEach(([carro, val]) => {
      if (!carro) return;
      const uObj = (typeof val === 'object' && val !== null) ? val : {};
      const strFallback = typeof val === 'string' && parseBitacoraIdParts(val.trim(), currentYear)
        ? val.trim()
        : '';
      const entry = {
        idSalida: uObj.idSalida ? String(uObj.idSalida).trim() : strFallback
      };
      if (uObj.solicitudConductorTimestamp !== undefined) {
        entry.solicitudConductorTimestamp = uObj.solicitudConductorTimestamp ? Number(uObj.solicitudConductorTimestamp) : null;
      }
      if (uObj.solicitudPersonalTimestamp !== undefined) {
        entry.solicitudPersonalTimestamp = uObj.solicitudPersonalTimestamp ? Number(uObj.solicitudPersonalTimestamp) : null;
      }
      if (uObj.dirigirse && typeof uObj.dirigirse === 'object') {
        entry.dirigirse = uObj.dirigirse;
      }
      cleanMap[carro] = entry;
    });
  }

  if (Array.isArray(unitsArray)) {
    unitsArray.forEach(u => {
      const name = typeof u === 'string' ? u : (u?.name || u?.carro || '');
      if (!name) return;
      const existing = cleanMap[name] || {};
      const entry = {
        idSalida: String((typeof u === 'object' ? u.idSalida : '') || existing.idSalida || '').trim()
      };
      const condTs = (typeof u === 'object' ? u.solicitudConductorTimestamp : null) || existing.solicitudConductorTimestamp;
      const persTs = (typeof u === 'object' ? u.solicitudPersonalTimestamp : null) || existing.solicitudPersonalTimestamp;
      const dirObj = (typeof u === 'object' ? u.dirigirse : null) || existing.dirigirse;
      if (condTs) entry.solicitudConductorTimestamp = Number(condTs);
      if (persTs) entry.solicitudPersonalTimestamp = Number(persTs);
      if (dirObj && typeof dirObj === 'object') entry.dirigirse = dirObj;
      cleanMap[name] = entry;
    });
  }

  return cleanMap;
}

/**
 * 2. Colección `bitacora/{idSalida}` — Estructura exacta de `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 79-128):
 * - `idSalida`, `idServicio`, `carro`, `compania`, `clave`, `subclave`, `claveApoyo`,
 * - `conductor: { idRadial, nombre }`, `obac: { idRadial, nombre }`,
 * - `cuantosBomberos`, `tripulacion: []`, `kmLlegada`, `estadoMovil`,
 * - `tiempos: { h60, h63, h68, h69, h610, h615 }`,
 * - `observacion`, `preinforme`, `informe63`
 */
export function buildCanonicalBitacoraPayload(svc = {}, unit = {}, vehicles = [], personnelList = []) {
  // Soporte para invocación directa `buildCanonicalBitacoraPayload(singleObj)` desde MaterialMayorView
  const isSingleArg = (!unit || Object.keys(unit).length === 0) && (svc.carro || svc.idCarro || svc.idSalida);
  const sourceSvc = isSingleArg ? svc : svc;
  const sourceUnit = isSingleArg ? svc : unit;

  const idSalida = String(sourceUnit.idSalida || sourceUnit.bitacoraId || '').trim();
  const rawCandidateSvc = isSingleArg
    ? (sourceUnit.idServicio || '')
    : (sourceSvc?.isSpecialExit
        ? ''
        : (String(sourceSvc?.idServicio || '').trim() ||
            String(sourceUnit?.idServicio || '').trim() ||
            String(sourceSvc?.id || '').trim()));
  const cleanCandidateSvc = String(rawCandidateSvc || '').trim();
  const idServicio = (
    !cleanCandidateSvc ||
    /^(?:SPECIAL-|IC_|(?:10|6)-\d+(?:-\d{4}-\d+)?$)/i.test(cleanCandidateSvc)
  ) ? '' : cleanCandidateSvc;
  const carro = String(sourceUnit.name || sourceUnit.carro || sourceUnit.idCarro || '').trim().toUpperCase();

  const vMatch = (Array.isArray(vehicles) ? vehicles : []).find(
    v => String(v.idCarro || v.id || '').replace(/-/g, '').toUpperCase() === carro.replace(/-/g, '').toUpperCase()
  );
  // El último número del ID de carro determina la compañía (o el campo canónico `compania`)
  const companiaNum = resolveCompanyFromVehicleId(carro, sourceUnit.compania ?? vMatch?.compania);

  const resolvePersonObj = (rawVal) => {
    if (!rawVal) return { idRadial: '', nombre: '' };
    if (typeof rawVal === 'object' && rawVal.idRadial !== undefined) {
      const rawIdStr = String(rawVal.idRadial || '').trim();
      const rawNomStr = String(rawVal.nombre || rawVal.nombreBombero || '').trim();
      if (rawNomStr) {
        return {
          idRadial: extractPersonRadial(rawIdStr),
          nombre: rawNomStr.toUpperCase()
        };
      }
      rawVal = rawIdStr;
    }
    const rawStr = String(rawVal).trim().toUpperCase();
    // Si el usuario ingresó formato "124 - BRIGIDA ADASME" o "124 • BRIGIDA ADASME", separar radial de nombre
    const sepMatch = rawStr.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/);
    const radCandidate = sepMatch ? sepMatch[1].trim() : rawStr;
    const pList = Array.isArray(personnelList) ? personnelList : [];
    let pMatch = pList.find(
      p => String(p.idRadial || p.codigoRadial || '').trim().toUpperCase() === radCandidate
    );
    if (!pMatch) {
      pMatch = pList.find(
        p => String(p.idRegistro || p.id || '').trim().toUpperCase() === radCandidate
      );
    }
    if (!pMatch && rawStr.length > 2) {
      pMatch = pList.find(
        p => String(p.nombreBombero || p.nombre || `${p.nombres || ''} ${p.apellidos || ''}`).trim().toUpperCase().includes(rawStr)
      );
    }
    const finalRad = pMatch
      ? String(pMatch.idRadial || pMatch.codigoRadial || radCandidate).trim().toUpperCase()
      : radCandidate;
    const fullName = pMatch
      ? (pMatch.nombreBombero || `${pMatch.nombres || ''} ${pMatch.apellidos || ''}`.trim())
      : (sepMatch ? sepMatch[2].trim() : '');
    return {
      idRadial: finalRad,
      nombre: String(fullName || '').trim().toUpperCase()
    };
  };

  const conductorObj = resolvePersonObj(sourceUnit.driverRad ?? sourceUnit.conductorObj ?? sourceUnit.conductor);
  const obacObj = resolvePersonObj(sourceUnit.obacRad ?? sourceUnit.obacObj ?? sourceUnit.obac);

  const rawCount = sourceUnit.count ?? sourceUnit.cuantosBomberos ?? sourceUnit.cantidadTripulantes ?? sourceUnit.tripulantes ?? '';
  const rawCountStr = String(rawCount ?? '').trim().toUpperCase();
  const isPureNumericCount = /^\d+$/.test(rawCountStr);
  const cuantosBomberos = rawCountStr === '' ? 0 : (isPureNumericCount ? parseInt(rawCountStr, 10) : rawCountStr);

  const kmLlegadaNum = parseInt(
    String(sourceUnit.kmVal ?? sourceUnit.kmLlegada ?? vMatch?.kmActual ?? '0').replace(/\D/g, ''),
    10
  ) || 0;

  const baseRefDate = String(
    sourceUnit.fecha60 ||
    sourceUnit.fechaDespacho ||
    sourceUnit.fecha ||
    sourceSvc.fechaDespacho ||
    sourceSvc.fecha ||
    sourceUnit.fecha63 ||
    sourceUnit.fecha69 ||
    sourceUnit.fecha610 ||
    sourceUnit.fecha68 ||
    ''
  ).trim();

  const h60 = parseToEpochMs(
    sourceUnit.epoch60 ?? sourceUnit.h60 ?? sourceUnit.tiempos?.h60,
    sourceUnit.departureTime ?? sourceUnit.hora60,
    sourceUnit.fecha60 || baseRefDate
  );
  const h63 = parseToEpochMs(
    sourceUnit.epoch63 ?? sourceUnit.h63 ?? sourceUnit.tiempos?.h63,
    sourceUnit.arrivalTime ?? sourceUnit.hora63,
    sourceUnit.fecha63 || baseRefDate
  );
  const h69 = parseToEpochMs(
    sourceUnit.epoch69 ?? sourceUnit.h69 ?? sourceUnit.tiempos?.h69,
    sourceUnit.time69 ?? sourceUnit.hora69,
    sourceUnit.fecha69 || baseRefDate
  );
  const h610 = parseToEpochMs(
    sourceUnit.epoch610 ?? sourceUnit.h610 ?? sourceUnit.tiempos?.h610,
    sourceUnit.time610 ?? sourceUnit.hora610,
    sourceUnit.fecha610 || baseRefDate
  );
  const h68 = parseToEpochMs(
    sourceUnit.epoch68 ?? sourceUnit.h68 ?? sourceUnit.tiempos?.h68,
    sourceUnit.time68 ?? sourceUnit.hora68,
    sourceUnit.fecha68 || baseRefDate
  );
  const h615 = parseToEpochMs(
    sourceUnit.epoch615 ?? sourceUnit.h615 ?? sourceUnit.tiempos?.h615,
    sourceUnit.departureTime615,
    sourceUnit.fecha615 || baseRefDate
  );

  const explicitReturnedToScene =
    sourceUnit.is615 === false &&
    (sourceUnit.status === 'en_lugar' ||
      String(sourceUnit.estadoMovil || '').trim().toLowerCase() === 'en lugar' ||
      sourceUnit.estadoMovil === '6-3');

  let estadoMovil = 'en cuartel';
  if (h68) estadoMovil = 'en cuartel';
  else if (h610) estadoMovil = 'en cuartel';
  else if (h69) estadoMovil = 'retorno';
  else if (explicitReturnedToScene && h63) estadoMovil = 'en lugar';
  else if (h615 && (!h63 || h615 >= h63)) estadoMovil = '6-15 hospital';
  else if (h63) estadoMovil = 'en lugar';
  else if (h60) estadoMovil = 'en trayecto';

  return {
    idSalida,
    idServicio,
    carro,
    compania: companiaNum,
    clave: String(sourceSvc.clave || sourceSvc.key || sourceUnit.clave || '10-0').trim(),
    subclave: String(sourceSvc.subclave || sourceUnit.subclave || '').trim(),
    claveApoyo: String(sourceSvc.claveApoyo || sourceUnit.claveApoyo || '').trim(),
    direccion: String(sourceSvc.direccion || sourceSvc.location || sourceUnit.direccion || '').trim(),
    conductor: conductorObj,
    obac: obacObj,
    cuantosBomberos: typeof rawCount === 'string' && isNaN(Number(rawCount.trim())) && rawCount.trim() !== ''
      ? rawCount.trim()
      : cuantosBomberos,
    tripulacion: Array.isArray(sourceUnit.tripulacion)
      ? sourceUnit.tripulacion
          .map((m) => ({
            idRadial: String(m?.idRadial || m?.id || '').trim().toUpperCase(),
            nombre: String(m?.nombre || m?.nombreBombero || '').trim().toUpperCase()
          }))
          .filter((m) => Boolean(m.idRadial || m.nombre))
      : [],
    kmLlegada: kmLlegadaNum,
    estadoMovil,
    tiempos: {
      h60: h60 || null,
      h63: h63 || null,
      h68: h68 || null,
      h69: h69 || null,
      h610: h610 || null,
      h615: h615 || null
    },
    observacion: String(sourceUnit.observation ?? sourceUnit.observacion ?? sourceUnit.observaciones ?? '').trim(),
    preinforme: String(sourceUnit.tripInfo ?? sourceUnit.preinforme ?? sourceUnit.preinformeUnidad ?? '').trim(),
    informe63: String(sourceUnit.report ?? sourceUnit.informe63 ?? '').trim(),
    ...((sourceUnit.dirigirse && typeof sourceUnit.dirigirse === 'object')
      ? { dirigirse: sourceUnit.dirigirse }
      : (sourceSvc.dirigirse && typeof sourceSvc.dirigirse === 'object')
        ? { dirigirse: sourceSvc.dirigirse }
        : {}),
    ...(sourceUnit.estadoRevision !== undefined ? { estadoRevision: normalizeCoreReviewState(sourceUnit) } : {}),
    ...(sourceUnit.aprobadoCapitaniaPor !== undefined ? { aprobadoCapitaniaPor: String(sourceUnit.aprobadoCapitaniaPor || '').trim().toUpperCase() } : {}),
    ...(sourceUnit.aprobadoCapitaniaAt !== undefined ? { aprobadoCapitaniaAt: sourceUnit.aprobadoCapitaniaAt ? Number(sourceUnit.aprobadoCapitaniaAt) : null } : {}),
    ...(sourceUnit.aprobadoComandanciaPor !== undefined ? { aprobadoComandanciaPor: String(sourceUnit.aprobadoComandanciaPor || '').trim().toUpperCase() } : {}),
    ...(sourceUnit.aprobadoComandanciaAt !== undefined ? { aprobadoComandanciaAt: sourceUnit.aprobadoComandanciaAt ? Number(sourceUnit.aprobadoComandanciaAt) : null } : {}),
    ...(sourceUnit.observacionComandancia !== undefined ? { observacionComandancia: String(sourceUnit.observacionComandancia || '').trim() } : {}),
    ...(sourceUnit.observadoPor !== undefined ? { observadoPor: String(sourceUnit.observadoPor || '').trim().toUpperCase() } : {}),
    ...(sourceUnit.observadoAt !== undefined ? { observadoAt: sourceUnit.observadoAt ? Number(sourceUnit.observadoAt) : null } : {})
  };
}

/**
 * 3. Colección `vehiculos/{idCarro}` — Estructura canónica de `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 134-151):
 * `idCarro`, `compania`, `patente`, `estado`, `enServicio`, `kmActual`, `observacion`, `notas`
 * Lista para crear/administrar unidades desde SENTINEL CORE y actualizar su estado en SENTINEL CAD.
 */
export const CANONICAL_VEHICLE_KEYS = new Set([
  'idCarro',
  'compania',
  'patente',
  'tipo',
  'estado',
  'enServicio',
  'kmActual',
  'observacion',
  'notas'
]);

/**
 * Construye un documento completo de unidad (`vehiculos/{idCarro}`) para SENTINEL CORE / SENTINEL CAD.
 * Garantiza que `compania` corresponda al último número de `idCarro` (ej. B-1 -> 1, B-2 -> 2, B-3 -> 3).
 */
export function buildCanonicalVehicleDoc(raw = {}) {
  const idCarro = String(raw.idCarro || raw.id || '').trim().toUpperCase();
  const compania = resolveCompanyFromVehicleId(idCarro, raw.compania);
  const rawEstado = String(raw.estado ?? '0-9').trim();
  const estado = (rawEstado === '1' || rawEstado === '0-9') ? '0-9' : ((rawEstado === '0' || rawEstado === '0-8') ? '0-8' : rawEstado);

  return {
    idCarro,
    compania,
    patente: String(raw.patente || '').trim().toUpperCase(),
    estado,
    enServicio: String(raw.enServicio ?? '0').trim(),
    kmActual: parseInt(String(raw.kmActual ?? raw.km ?? '0').replace(/\D/g, ''), 10) || 0,
    observacion: String(raw.observacion ?? raw.motivo08 ?? '').trim(),
    notas: String(raw.notas || '').trim()
  };
}

export function sanitizeCanonicalVehicleUpdate(partial = {}, fallbackIdCarro = '') {
  const clean = {};
  const targetId = partial.idCarro || fallbackIdCarro;
  if (partial.idCarro !== undefined) {
    clean.idCarro = String(partial.idCarro).trim().toUpperCase();
  }
  if (partial.compania !== undefined || targetId) {
    clean.compania = resolveCompanyFromVehicleId(targetId, partial.compania);
  }
  if (partial.patente !== undefined) clean.patente = String(partial.patente).trim().toUpperCase();
  if (partial.tipo !== undefined) clean.tipo = String(partial.tipo).trim().toUpperCase();
  if (partial.estado !== undefined) {
    const rawEst = String(partial.estado).trim();
    clean.estado = rawEst === '1' ? '0-9' : (rawEst === '0' ? '0-8' : rawEst);
  }
  if (partial.enServicio !== undefined) clean.enServicio = String(partial.enServicio).trim();
  if (partial.kmActual !== undefined) clean.kmActual = parseInt(String(partial.kmActual).replace(/\D/g, ''), 10) || 0;
  if (partial.observacion !== undefined || partial.motivo08 !== undefined) {
    clean.observacion = String(partial.observacion ?? partial.motivo08 ?? '').trim();
  }
  if (partial.notas !== undefined) clean.notas = String(partial.notas).trim();
  return clean;
}

/**
 * 4. Colección `personal/{idRegistro}` — Campos canónicos de `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 155-195)
 */
export function sanitizeCanonicalPersonnelUpdate(partial = {}) {
  const clean = {};
  if (partial.idRegistro !== undefined) clean.idRegistro = String(partial.idRegistro).trim();
  if (partial.rut !== undefined) clean.rut = String(partial.rut).trim();
  if (partial.idRadial !== undefined || partial.codigoRadial !== undefined) {
    clean.idRadial = String(partial.idRadial ?? partial.codigoRadial).trim();
  }
  if (partial.nombreBombero !== undefined) clean.nombreBombero = String(partial.nombreBombero).trim();
  if (partial.foto !== undefined) clean.foto = String(partial.foto).trim();
  if (partial.numeroRadio !== undefined) clean.numeroRadio = String(partial.numeroRadio).trim();
  if (partial.compania !== undefined) clean.compania = parseInt(String(partial.compania).replace(/\D/g, ''), 10) || 1;
  if (partial.cargo !== undefined) clean.cargo = String(partial.cargo).trim();
  if (partial.ordenEnLista !== undefined) clean.ordenEnLista = Number(partial.ordenEnLista) || 0;
  if (partial.activo !== undefined) clean.activo = Boolean(partial.activo);
  if (partial.personalMedico !== undefined || partial.personal_medico !== undefined) {
    clean.personalMedico = hasMedicalStaffFlag(partial);
  }
  if (partial.modoAdmin !== undefined) {
    clean.modoAdmin = hasAdminModeFlag(partial);
  }
  if (partial.accesoSci !== undefined || partial.acceso_sci !== undefined) {
    clean.accesoSci = hasSciAccessFlag(partial);
  }
  if (partial.accesoCore !== undefined) {
    clean.accesoCore = Boolean(partial.accesoCore);
  }
  if (partial.alcanceCore !== undefined) {
    const scopeUp = String(partial.alcanceCore || '').trim().toUpperCase();
    clean.alcanceCore = scopeUp === 'COMANDANCIA' ? 'COMANDANCIA' : 'CAPITANIA';
  }
  if (partial.pestanasCore !== undefined) {
    const rawTabs = Array.isArray(partial.pestanasCore)
      ? partial.pestanasCore
      : String(partial.pestanasCore || '').split(',');
    clean.pestanasCore = rawTabs
      .map((t) => String(t || '').trim().toLowerCase())
      .filter((t) => CORE_ALL_TAB_IDS.includes(t));
  }
  if (partial.conductor !== undefined || partial.esConductor !== undefined) {
    clean.conductor = Boolean(partial.conductor ?? partial.esConductor);
  }
  if (partial.estado !== undefined) clean.estado = String(partial.estado).trim();
  if (partial.enServicio !== undefined) clean.enServicio = String(partial.enServicio).trim();
  if (partial.telefono !== undefined) clean.telefono = String(partial.telefono).trim();
  if (partial.email !== undefined || partial.correo !== undefined) {
    clean.email = String(partial.email ?? partial.correo ?? '').trim();
  }
  if (partial.deviceId !== undefined || partial.fcmToken !== undefined) {
    clean.deviceId = String(partial.deviceId ?? partial.fcmToken ?? '').trim();
  }
  if (partial.platform !== undefined) {
    clean.platform = String(partial.platform || '').trim().toLowerCase();
  }
  if (partial.appPlatform !== undefined) {
    clean.appPlatform = String(partial.appPlatform || '').trim().toLowerCase();
  }
  if (partial.appVersion !== undefined) {
    clean.appVersion = String(partial.appVersion || '').trim();
  }
  if (partial._changedByCentral !== undefined) {
    clean._changedByCentral = Boolean(partial._changedByCentral);
  }
  return clean;
}

/**
 * 5. Colección `asistencia/{idLista}` — Esquema Canónico de `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 209-253)
 */
export function buildCanonicalAttendanceDoc(raw = {}) {
  const idLista = String(raw.idLista || raw.idAsistencia || '').trim();
  const parsedId = parseAttendanceIdParts(idLista);
  const companiaNum = parseInt(String(raw.compania ?? parsedId.compania ?? 1).replace(/\D/g, ''), 10) || 1;
  const aprobadoComandanciaPor = String(raw.aprobadoComandanciaPor ?? raw.aprobadoPor ?? '').trim();
  const aprobadoComandanciaAt = raw.aprobadoComandanciaAt
    ? Number(raw.aprobadoComandanciaAt)
    : (raw.aprobadoAt ? Number(raw.aprobadoAt) : null);
  const estadoRevision = normalizeCoreReviewState({
    ...raw,
    aprobadoComandanciaPor,
    aprobadoPor: aprobadoComandanciaPor,
  });

  return {
    idLista,
    compania: companiaNum,
    idServicio: String(raw.idServicio || '').trim(),
    clave: String(raw.clave || '10-0').trim(),
    subclave: String(raw.subclave || '').trim(),
    evento: String(raw.evento || raw.clave || '').trim(),
    direccion: String(raw.direccion || '').trim(),
    timestamp: Number(raw.timestamp || raw.createdAt || Date.now()),
    abono: String(raw.abono || 'NO').trim(),
    obac: (raw.obac && typeof raw.obac === 'object')
      ? { idRadial: String(raw.obac.idRadial || ''), nombre: String(raw.obac.nombre || '') }
      : { idRadial: '', nombre: '' },
    listaPor: (raw.listaPor && typeof raw.listaPor === 'object')
      ? { idRadial: String(raw.listaPor.idRadial || ''), nombre: String(raw.listaPor.nombre || '') }
      : { idRadial: '', nombre: String(raw.registradoPor || '') },
    estadoRevision,
    aprobadoCapitaniaPor: String(raw.aprobadoCapitaniaPor || '').trim(),
    aprobadoCapitaniaAt: raw.aprobadoCapitaniaAt ? Number(raw.aprobadoCapitaniaAt) : null,
    aprobadoComandanciaPor,
    aprobadoComandanciaAt,
    observacionComandancia: String(raw.observacionComandancia || '').trim(),
    observadoPor: String(raw.observadoPor || '').trim(),
    observadoAt: raw.observadoAt ? Number(raw.observadoAt) : null,
    aprobadoPor: estadoRevision === 'APROBADO' ? aprobadoComandanciaPor : '',
    aprobadoAt: estadoRevision === 'APROBADO' ? aprobadoComandanciaAt : null,
    anulada: Boolean(raw.anulada),
    anuladaPor: String(raw.anuladaPor || '').trim(),
    observacion: String(raw.observacion || '').trim()
  };
}

/**
 * 6. Colección `prueba_radial/{id115}` — Esquema Canónico de `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 257-283)
 */
export function buildCanonicalRadialTestDoc(raw = {}) {
  const ts = Number(raw.timestamp || Date.now());
  const d = new Date(ts);
  const defaultTurno = d.getHours() < 14 ? 'MANANA' : 'TARDE';
  return {
    id115: String(raw.id115 || raw.idPrueba || '').trim(),
    turno: String(raw.turno || defaultTurno).trim().toUpperCase(),
    timestamp: ts,
    totalPersonal: Number(raw.totalPersonal ?? raw.totalEvaluados ?? 0),
    operador: String(raw.operador || 'OPERADOR CENTRAL').trim()
  };
}

/**
 * 7. Colección `sirena/{idToqueSirena}` — Esquema Canónico de `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 287-298)
 */
export function buildCanonicalSirenControlDoc(raw = {}) {
  return {
    idToqueSirena: String(raw.idToqueSirena || raw.idToque || '').trim(),
    timestamp: Number(raw.timestamp || Date.now()),
    razonDeToque: String(raw.razonDeToque || raw.clave || '12-4 PRUEBA DE SIRENA').trim(),
    sono: raw.sono !== undefined ? Boolean(raw.sono) : true,
    operador: String(raw.operador || 'OPERADOR CENTRAL').trim()
  };
}

// ============================================================================
// 6. TELECOMUNICACIONES E IoT (SENTINEL LINK — BLOQUES 6 Y 7 DE ESQUEMA_CANONICO_V3.md)
// ============================================================================

/**
 * Normaliza un número telefónico chileno o de red fija/móvil para Caller ID y cola SMS.
 */
export function sanitizeChileanPhone(rawPhone = '') {
  const raw = String(rawPhone || '').trim();
  if (!raw) return '';
  if (raw.toUpperCase() === 'LLAMADA ENTRANTE' || raw.toUpperCase() === 'DESCONOCIDO' || raw.toUpperCase() === 'EN LLAMADA') {
    return raw.toUpperCase();
  }
  const digits = raw.replace(/\D/g, '');
  if (!digits) return raw;
  if (digits.length === 8) return `+569${digits}`;
  if (digits.length === 9 && digits.startsWith('9')) return `+56${digits}`;
  if (digits.length === 11 && digits.startsWith('56')) return `+${digits}`;
  return raw.startsWith('+') ? `+${digits}` : digits;
}

/**
 * Formatea cualquier número móvil chileno al formato visual oficial `+56 9 XXXX XXXX`.
 */
export function formatChileanPhoneDisplay(rawPhone = '') {
  const raw = String(rawPhone || '').trim();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  let sub = '';
  if (digits.length === 11 && digits.startsWith('569')) {
    sub = digits.slice(3);
  } else if (digits.length === 9 && digits.startsWith('9')) {
    sub = digits.slice(1);
  } else if (digits.length === 8) {
    sub = digits;
  } else if (digits.startsWith('569') && digits.length > 3) {
    sub = digits.slice(3, 11);
  } else {
    return sanitizeChileanPhone(raw);
  }
  if (sub.length === 8) {
    return `+56 9 ${sub.slice(0, 4)} ${sub.slice(4, 8)}`;
  }
  if (sub.length > 4) {
    return `+56 9 ${sub.slice(0, 4)} ${sub.slice(4)}`;
  }
  return sub ? `+56 9 ${sub}` : '';
}

/**
 * Máscara interactiva en tiempo real para inputs de teléfono móvil chileno (`+56 9 XXXX XXXX`).
 */
export function formatChileanMobileInputMask(rawInput = '') {
  const raw = String(rawInput || '');
  if (!raw.trim()) return '';
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  let sub = '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('+56') || digits.startsWith('569')) {
    if (digits === '56' || digits === '569' || digits === '5') {
      return '';
    }
    sub = digits.startsWith('569') ? digits.slice(3, 11) : digits.replace(/^56/, '').replace(/^9/, '').slice(0, 8);
  } else if (digits.length === 9 && digits.startsWith('9')) {
    sub = digits.slice(1, 9);
  } else {
    sub = digits.slice(0, 8);
  }

  if (!sub) return '';
  if (sub.length <= 4) return `+56 9 ${sub}`;
  return `+56 9 ${sub.slice(0, 4)} ${sub.slice(4, 8)}`;
}

export function isValidChileanMobileDisplay(rawPhone = '') {
  return /^\+56 9 \d{4} \d{4}$/.test(formatChileanPhoneDisplay(rawPhone));
}

/**
 * 8. Colección `solicitudes_puerta/{idSolicitud}` — Esquema Canónico (`SHARED/ESQUEMA_CANONICO_V3.md` líneas 406-418)
 */
export function buildCanonicalDoorRequestDoc(raw = {}) {
  const ts = Number(raw.timestamp || Date.now());
  const idSolicitud = String(raw.idSolicitud || raw.id || `SOL-${Math.floor(ts / 1000)}`).trim();
  const compNum = parseInt(String(raw.compania ?? 1).replace(/\D/g, ''), 10) || 1;
  return {
    idSolicitud,
    idRegistro: String(raw.idRegistro || '').trim(),
    nombreBombero: String(raw.nombreBombero || raw.solicitante || '').trim().toUpperCase(),
    compania: compNum,
    estado: String(raw.estado || 'pendiente').trim().toLowerCase(),
    timestamp: ts
  };
}

/**
 * 9. Colección `llamadas/central` (Caller ID Telefónico en Vivo — `SHARED/ESQUEMA_CANONICO_V3.md` líneas 422-432)
 */
export function buildCanonicalLiveCallDoc(raw = {}) {
  const estado = String(raw.estado || 'TIMBRANDO').trim().toUpperCase();
  const activo = raw.activo !== undefined
    ? Boolean(raw.activo)
    : (estado === 'TIMBRANDO' || estado === 'ATENDIDA' || estado === 'EN_LLAMADA');
  return {
    activo,
    telefono: sanitizeChileanPhone(raw.telefono || raw.rawTelefono || ''),
    estado,
    timestamp: Number(raw.timestamp || Date.now())
  };
}

/**
 * 10. Colección `historial_llamadas/{idLlamada}` (Auditoría Telefónica 132 — `SHARED/ESQUEMA_CANONICO_V3.md` líneas 436-448)
 */
export function buildCanonicalCallHistoryDoc(raw = {}) {
  const ts = Number(raw.timestamp || Date.now());
  const idLlamada = String(raw.idLlamada || raw.id || `LLAM-${Math.floor(ts / 1000)}`).trim();
  const tsTermino = raw.timestampTermino ? Number(raw.timestampTermino) : null;
  return {
    idLlamada,
    telefono: sanitizeChileanPhone(raw.telefono || ''),
    estado: String(raw.estado || 'ATENDIDA').trim().toUpperCase(),
    timestamp: ts,
    timestampTermino: tsTermino,
    operador: String(raw.operador || '').trim().toUpperCase()
  };
}

export function normalizeCallHistoryDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const ts = parseToEpochMs(raw.timestamp, raw.hora, raw.fecha) || Date.now();
  const tsTermino = parseToEpochMs(raw.timestampTermino, raw.horaTermino, raw.fechaTermino) || null;
  const idLlamada = String(raw.idLlamada || raw.id || docId || `LLAM-${Math.floor(ts / 1000)}`).trim();
  return {
    idLlamada,
    telefono: sanitizeChileanPhone(raw.telefono || raw.rawTelefono || ''),
    estado: String(raw.estado || 'FINALIZADA').trim().toUpperCase(),
    timestamp: ts,
    timestampTermino: tsTermino,
    operador: String(raw.operador || raw.nombre || '').trim().toUpperCase(),
    horaStr: formatEpochToHHMM(ts) || String(raw.hora || '').substring(0, 5),
    fechaStr: formatEpochToDDMMYYYY(ts) || String(raw.fecha || '')
  };
}

/**
 * 11. Colección `sms_queue/{idSms}` (Cola de Despacho de Enlaces GPS — `SHARED/ESQUEMA_CANONICO_V3.md` líneas 452-465)
 */
export function buildCanonicalSmsQueueDoc(raw = {}) {
  const ts = Number(raw.timestamp || Date.now());
  const idSms = String(raw.idSms || raw.id || `SMS-${Math.floor(ts / 1000)}`).trim();
  return {
    idSms,
    idDespacho: String(raw.idDespacho || raw.idServicio || '').trim(),
    telefono: sanitizeChileanPhone(raw.telefono || ''),
    mensaje: String(raw.mensaje || 'BOMBEROS: Presione el enlace para compartir su ubicacion con la Central').trim(),
    enlace: String(raw.enlace || '').trim(),
    estado: String(raw.estado || 'PENDIENTE').trim().toUpperCase(),
    timestamp: ts
  };
}

export function normalizeSmsQueueDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const ts = parseToEpochMs(raw.timestamp, raw.hora, raw.fecha) || Date.now();
  const idSms = String(raw.idSms || raw.id || docId || `SMS-${Math.floor(ts / 1000)}`).trim();
  return {
    idSms,
    idDespacho: String(raw.idDespacho || raw.idServicio || '').trim(),
    telefono: sanitizeChileanPhone(raw.telefono || ''),
    mensaje: String(raw.mensaje || '').trim(),
    enlace: String(raw.enlace || '').trim(),
    estado: String(raw.estado || 'PENDIENTE').trim().toUpperCase(),
    timestamp: ts,
    horaStr: formatEpochToHHMM(ts) || String(raw.hora || '').substring(0, 5),
    fechaStr: formatEpochToDDMMYYYY(ts) || String(raw.fecha || '')
  };
}

/**
 * Normaliza el estado operativo de la Sirena Mayor del Cuartel ('0-9' En Servicio | '0-8' Fuera de Servicio).
 */
export function normalizeStationSirenStatus(rawVal = '0-9') {
  if (rawVal === false || rawVal === 0) return '0-8';
  if (rawVal === true || rawVal === 1) return '0-9';
  const clean = String(rawVal ?? '0-9').trim().toUpperCase();
  if (
    clean === '0-8' ||
    clean === '08' ||
    clean === '0' ||
    clean === 'FALSE' ||
    clean === 'FUERA' ||
    clean === 'FUERA DE SERVICIO' ||
    clean === 'FUERA_DE_SERVICIO' ||
    clean === 'INACTIVA' ||
    clean === 'DESHABILITADA'
  ) {
    return '0-8';
  }
  return '0-9';
}

/**
 * Determina si la Sirena Mayor se encuentra en estado 0-8 (Fuera de Servicio)
 * a partir de un string/booleano o del documento `accesos/central`.
 */
export function isStationSirenOut08(centralOrStatus = null) {
  if (centralOrStatus === null || centralOrStatus === undefined) return false;
  if (typeof centralOrStatus !== 'object') {
    return normalizeStationSirenStatus(centralOrStatus) === '0-8';
  }
  const rawField =
    centralOrStatus.sirenaOperativa ??
    centralOrStatus.sirenaEstado ??
    centralOrStatus.estadoSirena ??
    '0-9';
  return normalizeStationSirenStatus(rawField) === '0-8';
}

/**
 * 12. Normalizador Dual-Read para `accesos/central` (Sesión Activa de Operador Central CAD ↔ SENTINEL LINK)
 */
export function normalizeCentralSessionDoc(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const estado = String(raw.estado || 'cerrado').trim().toLowerCase();
  const idInicioRaw = raw.idInicio ?? raw.idAcceso ?? raw.idIngreso ?? '';
  const idInicioNum = parseInt(String(idInicioRaw).replace(/\D/g, ''), 10);
  const tsIngreso = parseToEpochMs(
    raw.timestampIngreso ?? raw.timestampInicio ?? raw.timestamp,
    raw.horaIngreso,
    raw.fechaIngreso
  );
  const tsCierre = parseToEpochMs(
    raw.timestampCierre,
    raw.horaCierre,
    raw.fechaCierre
  );
  const sirenaOperativa = normalizeStationSirenStatus(
    raw.sirenaOperativa ?? raw.sirenaEstado ?? raw.estadoSirena ?? '0-9'
  );

  return {
    idInicio: !isNaN(idInicioNum) && idInicioNum > 0 ? idInicioNum : String(idInicioRaw || ''),
    idAcceso: String(idInicioRaw || ''),
    idRegistro: String(raw.idRegistro ?? '').trim(),
    idRadial: String(raw.idRadial ?? '').trim(),
    nombreBombero: String(raw.nombreBombero || raw.operador || '').trim().toUpperCase(),
    cargo: String(raw.cargo || 'OPERADOR CENTRAL').trim().toUpperCase(),
    estado,
    timestampIngreso: tsIngreso,
    timestampCierre: tsCierre,
    puerta: Boolean(raw.puerta),
    sirenaOperativa,
    isSirenOut08: sirenaOperativa === '0-8',
    timestampSirenaOperativa: Number(raw.timestampSirenaOperativa || 0) || null,
    horaIngresoStr: formatEpochToHHMM(tsIngreso) || String(raw.horaIngreso || '').substring(0, 5),
    fechaIngresoStr: formatEpochToDDMMYYYY(tsIngreso) || String(raw.fechaIngreso || '')
  };
}

/**
 * 12B. Evaluador estricto de identidad del Operador Central activo (`accesos/central`).
 * Impide colisiones por homonimia (ej. dos voluntarios llamados "José Gonzalez" con idRadial "71" vs "C1")
 * o por comparación cruzada entre `idRegistro` e `idRadial`.
 */
export function isUserActiveCentralOperator(user, centralData, personnelList = null) {
  if (!user || typeof user !== 'object' || !centralData || typeof centralData !== 'object') {
    return false;
  }
  const estado = String(centralData.estado || '').trim().toLowerCase();
  if (!estado || estado === 'cerrado' || estado === 'inactivo' || estado === 'finalizado') {
    return false;
  }

  const myReg = String(user.idRegistro ?? user.id ?? '').trim();
  const myRad = String(user.idRadial ?? '').trim();

  const opReg = String(centralData.idRegistro ?? '').trim();
  let opRad = String(centralData.idRadial ?? '').trim();

  if (opReg && !opRad && Array.isArray(personnelList) && personnelList.length > 0) {
    const matchedOp = personnelList.find(
      (p) => p && String(p.idRegistro ?? p.id ?? '').trim().toUpperCase() === opReg.toUpperCase()
    );
    if (matchedOp) {
      opRad = String(matchedOp.idRadial ?? '').trim();
    }
  }

  // 1. Regla primaria canónica: si accesos/central registra idRegistro, exigir coincidencia exacta con user.idRegistro
  if (opReg) {
    if (!myReg) return false;
    if (opReg.toUpperCase() !== myReg.toUpperCase()) return false;
    if (opRad && myRad && opRad.toUpperCase() !== myRad.toUpperCase()) return false;
    return true;
  }

  // 2. Respaldo secundario si un documento legado carece de idRegistro pero posee idRadial explícito
  if (opRad) {
    if (!myRad) return false;
    return opRad.toUpperCase() === myRad.toUpperCase();
  }

  // 3. Respaldo legado extremo sin IDs: solo aceptar si existe una única persona con ese nombre completo exacto en personal
  const rawOpName = String(centralData.nombreBombero || centralData.operador || '').trim();
  if (!rawOpName || rawOpName.toUpperCase() === 'SIN OPERADOR' || !myReg) {
    return false;
  }
  const normFull = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  const targetFull = normFull(rawOpName);
  if (!targetFull) return false;

  if (Array.isArray(personnelList) && personnelList.length > 0) {
    const exactMatches = personnelList.filter(
      (p) => p && normFull(p.nombreBombero || p.nombre) === targetFull
    );
    if (exactMatches.length !== 1) return false;
    return (
      String(exactMatches[0].idRegistro ?? exactMatches[0].id ?? '').trim().toUpperCase() ===
      myReg.toUpperCase()
    );
  }

  return false;
}

// ============================================================================
// 7. CONFIGURACIÓN Y LICENCIA MULTI-CUERPO (SENTINEL SAAS — BLOQUE 4 DE ESQUEMA_CANONICO_V3.md)
// ============================================================================

/**
 * Formatea un número telefónico institucional según su tipo ('EMERGENCIA_132' | 'FIJO' | 'MOVIL').
 */
export function formatInstitutionPhoneDisplay(rawNum = '', tipo = '') {
  const cleanRaw = String(rawNum || '').trim();
  if (!cleanRaw) return '';
  const digits = cleanRaw.replace(/\D/g, '');
  const upperTipo = String(tipo || '').trim().toUpperCase();

  if (upperTipo === 'EMERGENCIA_132' || upperTipo === '132' || /^\d{3,4}$/.test(digits)) {
    return digits || cleanRaw;
  }

  // Detectar móvil chileno (+56 9 XXXX XXXX)
  const isMobileDigits =
    (digits.length === 11 && digits.startsWith('569')) ||
    (digits.length === 9 && digits.startsWith('9')) ||
    upperTipo === 'MOVIL';

  if (isMobileDigits) {
    return formatChileanPhoneDisplay(cleanRaw);
  }

  // Formatear teléfono fijo chileno (+56 XX XXX XXXX / +56 2 XXXX XXXX)
  let localDigits = digits;
  if (localDigits.startsWith('56') && localDigits.length >= 10) {
    localDigits = localDigits.slice(2);
  } else if (localDigits.startsWith('0')) {
    localDigits = localDigits.replace(/^0+/, '');
  }

  if (localDigits.length === 9 && localDigits.startsWith('2')) {
    return `+56 2 ${localDigits.slice(1, 5)} ${localDigits.slice(5, 9)}`;
  }
  if (localDigits.length === 9) {
    return `+56 ${localDigits.slice(0, 2)} ${localDigits.slice(2, 5)} ${localDigits.slice(5, 9)}`;
  }
  if (localDigits.length >= 7) {
    return `+56 ${localDigits}`;
  }
  return cleanRaw;
}

/**
 * Normaliza la lista de números de teléfono de contacto disponibles de un Cuerpo de Bomberos
 * (`132`, teléfono fijo, teléfono móvil y soporte WhatsApp) en `saas_clientes/{licencia}`.
 */
export function normalizeInstitutionPhonesList(raw = {}) {
  if (!raw || typeof raw !== 'object') return [];
  const rawList = Array.isArray(raw.telefonosContacto)
    ? raw.telefonosContacto
    : Array.isArray(raw.telefonos)
      ? raw.telefonos
      : [];

  const entries = [...rawList];

  // Dual-Read para posibles campos individuales legados
  if (entries.length === 0) {
    if (raw.telefono132) {
      entries.push({ tipo: 'EMERGENCIA_132', etiqueta: 'EMERGENCIA 132', numero: raw.telefono132, whatsapp: false });
    }
    if (raw.telefonoFijo || raw.telefonoCentral) {
      entries.push({
        tipo: 'FIJO',
        etiqueta: 'CENTRAL FIJO',
        numero: raw.telefonoFijo || raw.telefonoCentral,
        whatsapp: false
      });
    }
    if (raw.telefonoMovil || raw.whatsappCentral) {
      entries.push({
        tipo: 'MOVIL',
        etiqueta: 'CENTRAL MÓVIL',
        numero: raw.telefonoMovil || raw.whatsappCentral,
        whatsapp: true
      });
    }
  }

  const normalized = [];
  const seenKeys = new Set();

  entries.forEach((item, idx) => {
    if (!item) return;
    const obj = typeof item === 'string' ? { numero: item } : item;
    const rawNumero = String(obj.numero || obj.telefono || obj.phone || '').trim();
    const digits = rawNumero.replace(/\D/g, '');
    if (!digits) return;

    let tipo = String(obj.tipo || '').trim().toUpperCase();
    if (!['EMERGENCIA_132', 'FIJO', 'MOVIL'].includes(tipo)) {
      if (/^\d{3,4}$/.test(digits)) {
        tipo = 'EMERGENCIA_132';
      } else if (
        (digits.length === 11 && digits.startsWith('569')) ||
        (digits.length === 9 && digits.startsWith('9'))
      ) {
        tipo = 'MOVIL';
      } else {
        tipo = 'FIJO';
      }
    }

    const numeroDisplay = formatInstitutionPhoneDisplay(rawNumero, tipo);
    if (!numeroDisplay) return;

    const defaultLabel =
      tipo === 'EMERGENCIA_132'
        ? `EMERGENCIA ${digits}`
        : tipo === 'MOVIL'
          ? 'CENTRAL MÓVIL'
          : 'CENTRAL FIJO';

    const etiqueta = String(obj.etiqueta || obj.label || obj.nombre || defaultLabel)
      .trim()
      .toUpperCase();

    const fullE164Digits =
      tipo === 'EMERGENCIA_132'
        ? digits
        : digits.startsWith('56')
          ? digits
          : digits.length === 9
            ? `56${digits}`
            : digits;

    const telHref = tipo === 'EMERGENCIA_132' ? `tel:${digits}` : `tel:+${fullE164Digits}`;
    const whatsapp =
      tipo === 'EMERGENCIA_132'
        ? false
        : obj.whatsapp !== undefined
          ? Boolean(obj.whatsapp)
          : tipo === 'MOVIL';
    const whatsappDigits = whatsapp && fullE164Digits.length >= 10 ? fullE164Digits : '';

    const dedupKey = `${tipo}|${fullE164Digits}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);

    normalized.push({
      id: String(obj.id || `tel_${idx + 1}_${fullE164Digits}`).trim(),
      tipo,
      etiqueta,
      numero: numeroDisplay,
      whatsapp,
      telHref,
      whatsappDigits
    });
  });

  return normalized;
}

/**
 * Normaliza un documento `saas_clientes/{licencia}` en modo Dual-Read (compatible con V2 y V3).
 */
export function normalizeSaasClientDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const licencia = String(raw.licencia || raw.key || docId || '').trim().toUpperCase();
  const nombreCliente = String(raw.nombreCliente || raw.nombreMostrar || licencia).trim();
  const nombreMostrar = String(raw.nombreMostrar || raw.nombreCliente || licencia).trim().toUpperCase();
  const comuna = String(raw.comuna || '').trim().toUpperCase();
  const region = String(raw.region || '').trim().toUpperCase();
  const logoUrl = String(raw.logoUrl || '').trim();
  const estadoSuscripcion = String(raw.estadoSuscripcion || raw.estado || 'activo').trim().toLowerCase();
  const avisoPagoHasta = String(raw.avisoPagoHasta || '').trim();

  // Cuartel General (Canónico V3 + fallback raíz V2 + coordenadas anidadas)
  const cgRaw = (raw.cuartelGeneral && typeof raw.cuartelGeneral === 'object') ? raw.cuartelGeneral : {};
  const cgCoords = (cgRaw.coordenadas && typeof cgRaw.coordenadas === 'object')
    ? cgRaw.coordenadas
    : ((cgRaw.geo && typeof cgRaw.geo === 'object') ? cgRaw.geo : {});
  const rootCoords = (raw.coordenadas && typeof raw.coordenadas === 'object')
    ? raw.coordenadas
    : ((raw.geo && typeof raw.geo === 'object') ? raw.geo : {});
  const rawLat =
    cgRaw.lat ??
    cgRaw.latitud ??
    cgCoords.lat ??
    cgCoords.latitude ??
    raw.lat ??
    raw.latitud ??
    raw.latCuartel ??
    raw.cuartelLat ??
    raw.cuartel_lat ??
    rootCoords.lat ??
    rootCoords.latitude ??
    null;
  const rawLng =
    cgRaw.lng ??
    cgRaw.lon ??
    cgRaw.longitud ??
    cgCoords.lng ??
    cgCoords.lon ??
    cgCoords.longitude ??
    raw.lng ??
    raw.lon ??
    raw.longitud ??
    raw.lngCuartel ??
    raw.cuartelLng ??
    raw.cuartel_long ??
    raw.cuartel_lng ??
    rootCoords.lng ??
    rootCoords.lon ??
    rootCoords.longitude ??
    null;
  let lat = rawLat !== null && rawLat !== '' && !isNaN(Number(rawLat)) ? Number(rawLat) : null;
  let lng = rawLng !== null && rawLng !== '' && !isNaN(Number(rawLng)) ? Number(rawLng) : null;

  // Compañías / Cuarteles (Canónico V3 `companias` + espejo `cuarteles`)
  const rawCompanias = (raw.companias && typeof raw.companias === 'object')
    ? raw.companias
    : ((raw.cuarteles && typeof raw.cuarteles === 'object') ? raw.cuarteles : {});
  const companias = {};
  Object.entries(rawCompanias).forEach(([k, v]) => {
    if (!v || typeof v !== 'object') return;
    const alias = resolveCompanyIdFromKeyOrData(k, v);
    const prev = companias[alias];
    const vCoords = (v.coordenadas && typeof v.coordenadas === 'object')
      ? v.coordenadas
      : ((v.geo && typeof v.geo === 'object') ? v.geo : ((v.ubicacion && typeof v.ubicacion === 'object') ? v.ubicacion : {}));
    const cLat =
      v.lat ??
      v.latitud ??
      v.latCuartel ??
      v.cuartelLat ??
      v.cuartel_lat ??
      vCoords.lat ??
      vCoords.latitude ??
      null;
    const cLng =
      v.lng ??
      v.lon ??
      v.longitud ??
      v.lngCuartel ??
      v.cuartelLng ??
      v.cuartel_long ??
      v.cuartel_lng ??
      vCoords.lng ??
      vCoords.lon ??
      vCoords.longitude ??
      null;
    const incomingNombre = String(v.nombre || '').trim();
    const incomingCuartel = String(v.cuartel || '').trim();
    const incomingDir = String(v.direccion || '').trim();
    companias[alias] = {
      alias,
      nombre: incomingNombre || prev?.nombre || `${getCompanyOrdinalWord(alias)} Compañía`,
      cuartel: incomingCuartel || prev?.cuartel || (alias === '1' ? 'Cuartel Primera Compañía' : `Cuartel ${alias}ª Compañía`),
      lat: cLat !== null && cLat !== '' && !isNaN(Number(cLat)) ? Number(cLat) : (prev?.lat ?? lat),
      lng: cLng !== null && cLng !== '' && !isNaN(Number(cLng)) ? Number(cLng) : (prev?.lng ?? lng),
      direccion: incomingDir || prev?.direccion || ''
    };
  });

  // Si `cuartelGeneral` no traía coordenadas explícitas pero una Compañía/Cuartel sí las tiene, heredar la primera coordenada válida
  if (lat === null || lng === null || Math.abs(lat) < 0.001 || Math.abs(lng) < 0.001) {
    const firstWithCoords =
      companias['1'] && companias['1'].lat !== null && companias['1'].lng !== null
        ? companias['1']
        : Object.values(companias).find(
            (c) => c && c.lat !== null && c.lng !== null && !isNaN(Number(c.lat)) && !isNaN(Number(c.lng))
          );
    if (firstWithCoords) {
      if (lat === null || Math.abs(lat) < 0.001) lat = Number(firstWithCoords.lat);
      if (lng === null || Math.abs(lng) < 0.001) lng = Number(firstWithCoords.lng);
    }
  }

  const cuartelGeneral = {
    nombre: String(cgRaw.nombre || 'Cuartel General').trim(),
    lat,
    lng,
    direccion: String(cgRaw.direccion || '').trim()
  };

  if (Object.keys(companias).length === 0) {
    companias['1'] = {
      alias: '1',
      nombre: 'Primera Compañía',
      cuartel: 'Cuartel General',
      lat,
      lng,
      direccion: cuartelGeneral.direccion
    };
  }

  const totalCompanias = Math.max(
    parseInt(String(raw.totalCompanias ?? raw.limiteCompanias ?? Object.keys(companias).length), 10) || 1,
    Object.keys(companias).length
  );

  // Dispositivos (Canónico V3 `dispositivos: { [hwid]: { alias, autorizado } }` — Autorización global por equipo para todo el ecosistema)
  const dispositivos = {};
  const rawDevices = (raw.dispositivos && typeof raw.dispositivos === 'object') ? raw.dispositivos : {};
  Object.entries(rawDevices).forEach(([hwidKey, devVal]) => {
    const cleanHwid = String(hwidKey || '').trim().toUpperCase();
    if (!cleanHwid) return;
    if (typeof devVal === 'string') {
      dispositivos[cleanHwid] = { alias: '', autorizado: true };
    } else if (devVal && typeof devVal === 'object') {
      dispositivos[cleanHwid] = {
        alias: String(devVal.alias || '').trim(),
        autorizado: devVal.autorizado !== false
      };
    }
  });

  if (Array.isArray(raw.hardwareUUIDs)) {
    raw.hardwareUUIDs.forEach((h) => {
      const cleanHwid = String(h || '').trim().toUpperCase();
      if (cleanHwid && !dispositivos[cleanHwid]) {
        dispositivos[cleanHwid] = { alias: '', autorizado: true };
      }
    });
  }

  const hardwareUUIDs = Object.keys(dispositivos).filter((h) => dispositivos[h]?.autorizado !== false);

  // El ecosistema SENTINEL V3 se comercializa y habilita como paquete integral unificado
  const modulos = {
    central: true,
    comandancia: true,
    apk: true,
    material: true,
    lista: true,
    cad: true,
    core: true,
    one: true,
    link: true,
    sci: true,
    nav: true,
    crew: true,
    med: true,
    sos: true
  };

  const licenciaSos = buildCanonicalSosLicenseCode(raw.licenciaSos || comuna || nombreMostrar || nombreCliente || licencia);
  const telefonosContacto = normalizeInstitutionPhonesList(raw);

  // Firebase Config
  const fc = (raw.firebaseConfig && typeof raw.firebaseConfig === 'object') ? raw.firebaseConfig : {};
  const cleanProjectId = String(fc.projectId || '').trim();
  const firebaseConfig = {
    apiKey: String(fc.apiKey || '').trim(),
    authDomain: String(fc.authDomain || '').trim(),
    projectId: cleanProjectId,
    databaseURL: String(
      fc.databaseURL || (cleanProjectId ? `https://${cleanProjectId}-default-rtdb.firebaseio.com` : '')
    ).trim(),
    storageBucket: String(fc.storageBucket || '').trim(),
    messagingSenderId: String(fc.messagingSenderId || '').trim(),
    appId: String(fc.appId || '').trim(),
    ...(fc.androidAppId ? { androidAppId: String(fc.androidAppId).trim() } : {}),
    ...(fc.iosAppId ? { iosAppId: String(fc.iosAppId).trim() } : {})
  };

  // Google Sheets Bitácora (Canónico V3 `googleSheetsBitacora` + fallback V2)
  const gsObj = (raw.googleSheetsBitacora && typeof raw.googleSheetsBitacora === 'object') ? raw.googleSheetsBitacora : {};
  const googleSheetsBitacora = {
    enabled: gsObj.enabled !== undefined
      ? Boolean(gsObj.enabled)
      : (raw.googleSheetsBitacoraEnabled !== undefined ? Boolean(raw.googleSheetsBitacoraEnabled) : true),
    url: String(gsObj.url ?? raw.googleSheetsBitacoraUrl ?? '').trim(),
    token: String(gsObj.token ?? raw.googleSheetsBitacoraToken ?? '').trim()
  };

  // Solicitud de Alerta Inter-Cuerpos SCI hacia SENTINEL ONE del Comandante (idRadial == "1", Grado 3) y estado de confirmación
  const alertaIntercuerpoSci =
    raw.alertaIntercuerpoSci && typeof raw.alertaIntercuerpoSci === 'object'
      ? {
          id: String(raw.alertaIntercuerpoSci.idAlerta || raw.alertaIntercuerpoSci.id || '').trim(),
          idAlerta: String(raw.alertaIntercuerpoSci.idAlerta || raw.alertaIntercuerpoSci.id || '').trim(),
          tipo: String(raw.alertaIntercuerpoSci.tipo || 'alerta').trim().toLowerCase(),
          fechaAlerta: String(
            raw.alertaIntercuerpoSci.fechaAlerta || `'${getLocalDateString(new Date(raw.alertaIntercuerpoSci.timestamp || Date.now()))}`
          ).trim(),
          horaAlerta: String(
            raw.alertaIntercuerpoSci.horaAlerta || `'${getLocalTimeString(new Date(raw.alertaIntercuerpoSci.timestamp || Date.now()))}`
          ).trim(),
          razonAlerta: String(
            raw.alertaIntercuerpoSci.razonAlerta ||
              `SOLICITUD DE ALERTA POR CLAVE ${raw.alertaIntercuerpoSci.claveEmergencia || '10-0'} PARA UNIDADES EN APOYO`
          )
            .trim()
            .toUpperCase(),
          mensajeAlerta: String(
            raw.alertaIntercuerpoSci.mensajeAlerta ||
              raw.alertaIntercuerpoSci.mensajeSolicitud ||
              `Solicitud de Alerta por Clave ${raw.alertaIntercuerpoSci.claveEmergencia || '10-0'} para Unidades en Apoyo`
          ).trim(),
          quienAlerta: String(
            raw.alertaIntercuerpoSci.quienAlerta ||
              `SCI - ${raw.alertaIntercuerpoSci.cuerpoSolicitante || raw.alertaIntercuerpoSci.licenciaSolicitante || 'COMANDANCIA'}`
          )
            .trim()
            .toUpperCase(),
          gradoAlerta: '3',
          duracion: String(raw.alertaIntercuerpoSci.duracion ?? 'i').trim(),
          aQuienAlerta: String(raw.alertaIntercuerpoSci.aQuienAlerta || '1').trim(),
          conforme: String(raw.alertaIntercuerpoSci.conforme || '').trim(),
          fijar: String(raw.alertaIntercuerpoSci.fijar || '').trim(),
          licenciaSolicitante: String(raw.alertaIntercuerpoSci.licenciaSolicitante || '').trim().toUpperCase(),
          cuerpoSolicitante: String(raw.alertaIntercuerpoSci.cuerpoSolicitante || '').trim(),
          comunaSolicitante: String(raw.alertaIntercuerpoSci.comunaSolicitante || '').trim(),
          licenciaApoyo: String(raw.alertaIntercuerpoSci.licenciaApoyo || licencia).trim().toUpperCase(),
          cuerpoApoyo: String(raw.alertaIntercuerpoSci.cuerpoApoyo || nombreCliente).trim(),
          idServicioOrigen: String(raw.alertaIntercuerpoSci.idServicioOrigen || '').trim(),
          claveEmergencia: String(raw.alertaIntercuerpoSci.claveEmergencia || '10-0').trim().toUpperCase(),
          direccionEmergencia: String(raw.alertaIntercuerpoSci.direccionEmergencia || '').trim().toUpperCase(),
          geoEmergencia: raw.alertaIntercuerpoSci.geoEmergencia || null,
          comandanteSolicitante: String(raw.alertaIntercuerpoSci.comandanteSolicitante || '').trim().toUpperCase(),
          mensajeSolicitud: String(
            raw.alertaIntercuerpoSci.mensajeSolicitud ||
              raw.alertaIntercuerpoSci.mensajeAlerta ||
              `Solicitud de Alerta por Clave ${raw.alertaIntercuerpoSci.claveEmergencia || '10-0'} para Unidades en Apoyo`
          ).trim(),
          estado: String(raw.alertaIntercuerpoSci.estado || 'PENDIENTE').trim().toUpperCase(), // 'PENDIENTE' | 'CONFIRMADA' | 'RECHAZADA' | 'FINALIZADA'
          confirmadoPor: String(raw.alertaIntercuerpoSci.confirmadoPor || '').trim().toUpperCase(),
          confirmadoAt: Number(raw.alertaIntercuerpoSci.confirmadoAt || 0) || null,
          commanderToken: String(raw.alertaIntercuerpoSci.commanderToken || '').trim(),
          commanderAuth:
            raw.alertaIntercuerpoSci.commanderAuth && typeof raw.alertaIntercuerpoSci.commanderAuth === 'object'
              ? {
                  email: String(raw.alertaIntercuerpoSci.commanderAuth.email || '').trim(),
                  password: String(raw.alertaIntercuerpoSci.commanderAuth.password || '').trim(),
                  idRegistro: String(raw.alertaIntercuerpoSci.commanderAuth.idRegistro || '').trim(),
                  idRadial: String(raw.alertaIntercuerpoSci.commanderAuth.idRadial || '1').trim()
                }
              : null,
          unidadesDisponibles: Array.isArray(raw.alertaIntercuerpoSci.unidadesDisponibles)
            ? raw.alertaIntercuerpoSci.unidadesDisponibles
            : [],
          companiasApoyo:
            raw.alertaIntercuerpoSci.companiasApoyo && typeof raw.alertaIntercuerpoSci.companiasApoyo === 'object'
              ? raw.alertaIntercuerpoSci.companiasApoyo
              : null,
          totalCompaniasApoyo: Number(raw.alertaIntercuerpoSci.totalCompaniasApoyo || 0) || null,
          solicitudesUnidades:
            raw.alertaIntercuerpoSci.solicitudesUnidades &&
            typeof raw.alertaIntercuerpoSci.solicitudesUnidades === 'object'
              ? raw.alertaIntercuerpoSci.solicitudesUnidades
              : {},
          chatDirecto:
            raw.alertaIntercuerpoSci.chatDirecto &&
            typeof raw.alertaIntercuerpoSci.chatDirecto === 'object'
              ? {
                  idAlerta: String(raw.alertaIntercuerpoSci.chatDirecto.idAlerta || ''),
                  razonAlerta: String(raw.alertaIntercuerpoSci.chatDirecto.razonAlerta || '').trim().toUpperCase(),
                  mensajeAlerta: String(raw.alertaIntercuerpoSci.chatDirecto.mensajeAlerta || '').trim(),
                  quienAlerta: String(raw.alertaIntercuerpoSci.chatDirecto.quienAlerta || '').trim().toUpperCase(),
                  gradoAlerta: '3',
                  duracion: String(raw.alertaIntercuerpoSci.chatDirecto.duracion ?? 'C').trim(),
                  aQuienAlerta: String(raw.alertaIntercuerpoSci.chatDirecto.aQuienAlerta || '').trim(),
                  conforme: String(raw.alertaIntercuerpoSci.chatDirecto.conforme || '').trim(),
                  fijar: String(raw.alertaIntercuerpoSci.chatDirecto.fijar || '1').trim(),
                  updatedAt: Number(raw.alertaIntercuerpoSci.chatDirecto.updatedAt || Date.now())
                }
              : null,
          chatIntercuerpos:
            raw.alertaIntercuerpoSci.chatIntercuerpos &&
            typeof raw.alertaIntercuerpoSci.chatIntercuerpos === 'object'
              ? {
                  idAlerta: String(raw.alertaIntercuerpoSci.chatIntercuerpos.idAlerta || 'SCI_CHAT_INTERCUERPOS'),
                  razonAlerta: String(
                    raw.alertaIntercuerpoSci.chatIntercuerpos.razonAlerta || 'RED INTER-CUERPOS SCI'
                  )
                    .trim()
                    .toUpperCase(),
                  mensajeAlerta: String(raw.alertaIntercuerpoSci.chatIntercuerpos.mensajeAlerta || '').trim(),
                  quienAlerta: String(raw.alertaIntercuerpoSci.chatIntercuerpos.quienAlerta || '').trim().toUpperCase(),
                  gradoAlerta: '3',
                  duracion: String(raw.alertaIntercuerpoSci.chatIntercuerpos.duracion ?? 'C').trim(),
                  aQuienAlerta: String(raw.alertaIntercuerpoSci.chatIntercuerpos.aQuienAlerta || '').trim(),
                  conforme: String(raw.alertaIntercuerpoSci.chatIntercuerpos.conforme || '').trim(),
                  fijar: String(raw.alertaIntercuerpoSci.chatIntercuerpos.fijar || '1').trim(),
                  updatedAt: Number(raw.alertaIntercuerpoSci.chatIntercuerpos.updatedAt || Date.now())
                }
              : null,
          timestamp: Number(raw.alertaIntercuerpoSci.timestamp || Date.now()),
          updatedAt: Number(raw.alertaIntercuerpoSci.updatedAt || Date.now())
        }
      : null;

  return {
    key: licencia,
    licencia,
    licenciaSos,
    nombreCliente,
    nombreMostrar,
    comuna,
    region,
    logoUrl,
    telefonosContacto,
    estadoSuscripcion,
    avisoPagoHasta,
    lat,
    lng,
    cuartelGeneral,
    totalCompanias,
    companias,
    cuarteles: companias,
    dispositivos,
    hardwareUUIDs,
    modulos,
    firebaseConfig,
    googleSheetsBitacora,
    googleSheetsBitacoraEnabled: googleSheetsBitacora.enabled,
    googleSheetsBitacoraUrl: googleSheetsBitacora.url,
    googleSheetsBitacoraToken: googleSheetsBitacora.token,
    alertaIntercuerpoSci,
    updatedAt: Number(raw.updatedAt || Date.now())
  };
}

/**
 * Construye el payload canónico de `saas_clientes/{licencia}` cumpliendo `SHARED/ESQUEMA_CANONICO_V3.md` (Bloque 4)
 * y preservando espejos de lectura rápida para todos los módulos del ecosistema.
 */
export function buildCanonicalSaasClientDoc(raw = {}) {
  const norm = normalizeSaasClientDoc(raw.licencia || raw.key || '', raw);
  if (!norm) return {};
  return {
    licencia: norm.licencia,
    licenciaSos: norm.licenciaSos,
    nombreCliente: norm.nombreCliente,
    nombreMostrar: norm.nombreMostrar,
    comuna: norm.comuna,
    region: norm.region,
    logoUrl: norm.logoUrl,
    telefonosContacto: norm.telefonosContacto.map((t) => ({
      id: t.id,
      tipo: t.tipo,
      etiqueta: t.etiqueta,
      numero: t.numero,
      whatsapp: Boolean(t.whatsapp)
    })),
    estadoSuscripcion: norm.estadoSuscripcion,
    avisoPagoHasta: norm.avisoPagoHasta,
    lat: norm.cuartelGeneral.lat,
    lng: norm.cuartelGeneral.lng,
    cuartelGeneral: norm.cuartelGeneral,
    totalCompanias: norm.totalCompanias,
    companias: norm.companias,
    cuarteles: norm.companias,
    dispositivos: norm.dispositivos,
    hardwareUUIDs: norm.hardwareUUIDs,
    modulos: norm.modulos,
    firebaseConfig: norm.firebaseConfig,
    googleSheetsBitacora: norm.googleSheetsBitacora,
    googleSheetsBitacoraEnabled: norm.googleSheetsBitacora.enabled,
    googleSheetsBitacoraUrl: norm.googleSheetsBitacora.url,
    googleSheetsBitacoraToken: norm.googleSheetsBitacora.token,
    updatedAt: Date.now()
  };
}

// ============================================================================
// 8. CONTROL DE LISTAS DE ASISTENCIA (SENTINEL CREW — BLOQUE 3 DE ESQUEMA_CANONICO_V3.md)
// ============================================================================

/**
 * Extrae el año de ciclo, compañía opcional y número correlativo secuencial de un `idLista`
 * soportando:
 * - Multi-compañía V3: `"AAAA-C{compania}-00000"` (`"2026-C1-00001"`, `"2026-C3-00048"`)
 * - 1 Compañía V3: `"AAAA-00000"` (`"2026-00453"`, `"2026-0453"`)
 * - Legado V2: `"AAAA000"` (`"20260453"`, `"2026453"`).
 */
export function parseAttendanceIdParts(idLista = '') {
  const s = String(idLista || '').trim();
  if (!s) return { cycleYear: null, compania: null, seq: 0 };
  const multiMatch = s.match(/^(\d{4})-C(\d+)-(\d+)$/i);
  if (multiMatch) {
    return {
      cycleYear: parseInt(multiMatch[1], 10) || null,
      compania: parseInt(multiMatch[2], 10) || null,
      seq: parseInt(multiMatch[3], 10) || 0,
    };
  }
  if (/^\d{4}-\d+$/.test(s)) {
    const [yrStr, seqStr] = s.split('-');
    return {
      cycleYear: parseInt(yrStr, 10) || null,
      compania: null,
      seq: parseInt(seqStr, 10) || 0,
    };
  }
  if (/^\d{7,10}$/.test(s)) {
    return {
      cycleYear: parseInt(s.substring(0, 4), 10) || null,
      compania: null,
      seq: parseInt(s.substring(4), 10) || 0,
    };
  }
  return {
    cycleYear: null,
    compania: null,
    seq: parseInt(s.replace(/\D/g, ''), 10) || 0,
  };
}

/**
 * Compara dos documentos o identificadores de asistencia ordenando del más reciente al más antiguo
 * unificando los formatos `"AAAA-C{N}-00000"`, `"AAAA-00000"` y `"AAAA000"`.
 */
export function compareAttendanceIdsDesc(a, b) {
  const idA = typeof a === 'object' ? (a?.idLista || a?.serviceId || a?.id || '') : a;
  const idB = typeof b === 'object' ? (b?.idLista || b?.serviceId || b?.id || '') : b;
  const pA = parseAttendanceIdParts(idA);
  const pB = parseAttendanceIdParts(idB);
  if (pA.cycleYear && pB.cycleYear && pA.cycleYear !== pB.cycleYear) {
    return pB.cycleYear - pA.cycleYear;
  }
  const compA = (typeof a === 'object' ? Number(a?.compania) : 0) || pA.compania || null;
  const compB = (typeof b === 'object' ? Number(b?.compania) : 0) || pB.compania || null;
  if (compA && compB && compA !== compB && typeof a === 'object' && typeof b === 'object') {
    const tsA = Number(a?.timestamp || a?.timestampCreacion || 0);
    const tsB = Number(b?.timestamp || b?.timestampCreacion || 0);
    if (tsA > 0 && tsB > 0 && tsA !== tsB) {
      return tsB - tsA;
    }
  }
  if (pB.seq !== pA.seq) {
    return pB.seq - pA.seq;
  }
  if (compA && compB && compA !== compB) {
    return compA - compB;
  }
  return String(idB).localeCompare(String(idA));
}

/**
 * Formatea un identificador de lista (`"2026-C3-00015"`, `"2026-00453"`, `"20260453"`) a su número correlativo corto (`"15"`, `"453"`).
 */
export function formatAttendanceIdShort(idLista = '') {
  const s = String(idLista || '').trim();
  if (!s) return '';
  if (s.includes(',')) {
    return s
      .split(',')
      .map((part) => formatAttendanceIdShort(part.trim()))
      .filter(Boolean)
      .join(', ');
  }
  const { cycleYear, seq } = parseAttendanceIdParts(s);
  if (cycleYear && seq > 0) {
    return String(seq);
  }
  return s;
}

/**
 * Calcula el siguiente correlativo canónico de lista de asistencia:
 * - Cuerpo de 1 sola compañía (`isSingleCompany !== false`): `AAAA-00000` (ej: `"2026-00454"`)
 * - Cuerpo multi-compañía (`isSingleCompany === false`): `AAAA-C{compania}-00000` (ej: `"2026-C1-00454"`, `"2026-C3-00001"`)
 *   calculando el correlativo únicamente sobre las listas de esa misma compañía.
 */
export function calculateNextCanonicalAttendanceId(historyArray = [], dateObj = new Date(), options = {}) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const cycleYear = m === 12 ? y + 1 : y;
  const yearPrefix = String(cycleYear);

  const opts = typeof options === 'number'
    ? { compania: options, isSingleCompany: false }
    : (options && typeof options === 'object' ? options : {});
  const targetComp = parseInt(String(opts.compania ?? 1).replace(/\D/g, ''), 10) || 1;
  const isSingleCompany = opts.isSingleCompany !== undefined ? Boolean(opts.isSingleCompany) : true;

  let maxSeq = 0;
  if (Array.isArray(historyArray)) {
    historyArray.forEach((h) => {
      const idStr = typeof h === 'string'
        ? h.trim()
        : String(h?.idLista || h?.serviceId || h?.id || '').trim();
      if (!idStr) return;
      const parsed = parseAttendanceIdParts(idStr);
      if (parsed.cycleYear !== cycleYear || parsed.seq <= 0) return;

      if (!isSingleCompany) {
        const rawDocComp = typeof h === 'object' ? parseInt(String(h?.compania ?? '').replace(/\D/g, ''), 10) : NaN;
        const itemComp = parsed.compania || (!isNaN(rawDocComp) && rawDocComp > 0 ? rawDocComp : 1);
        if (itemComp !== targetComp) return;
      }

      if (parsed.seq > maxSeq) maxSeq = parsed.seq;
    });
  }

  const nextSeq = maxSeq + 1;
  const paddedSeq = String(nextSeq).padStart(5, '0');
  if (!isSingleCompany) {
    return `${yearPrefix}-C${targetComp}-${paddedSeq}`;
  }
  return `${yearPrefix}-${paddedSeq}`;
}

/**
 * Resuelve el número de compañía canónico (`1`, `2`, `3`...) de un documento de asistencia,
 * soportando documentos multi-compañía (`compania` o `AAAA-C{N}-00000`) y documentos históricos.
 */
export function resolveAttendanceCompany(raw = {}, personalList = []) {
  if (!raw || typeof raw !== 'object') return 1;
  const parsedId = parseAttendanceIdParts(raw.idLista || raw.serviceId || raw.id || '');
  if (parsedId.compania && parsedId.compania > 0) return parsedId.compania;
  const directComp = parseInt(String(raw.compania ?? '').replace(/\D/g, ''), 10);
  if (!isNaN(directComp) && directComp > 0) return directComp;

  if (Array.isArray(personalList) && personalList.length > 0) {
    const matchRefComp = (refVal) => {
      const rad = extractPersonRadial(refVal);
      const name = extractPersonName(refVal);
      const found = personalList.find((p) => {
        const pRad = String(p?.idRadial || '').trim().toUpperCase();
        const pReg = String(p?.idRegistro || p?.id || '').trim().toUpperCase();
        const pNom = String(p?.nombreBombero || p?.nombre || '').trim().toUpperCase();
        return (rad && (pRad === rad.toUpperCase() || pReg === rad.toUpperCase())) ||
          (name && pNom && pNom === name.toUpperCase());
      });
      const c = parseInt(String(found?.compania ?? '').replace(/\D/g, ''), 10);
      return !isNaN(c) && c > 0 ? c : null;
    };

    const byListaPor = matchRefComp(raw.listaPor || raw.registradoPor);
    if (byListaPor) return byListaPor;
    const byObac = matchRefComp(raw.obac);
    if (byObac) return byObac;

    const ffs = Array.isArray(raw.firefighters) ? raw.firefighters : [];
    for (const ff of ffs) {
      const regId = String(ff?.idRegistro || ff?.id || '').trim();
      if (!regId) continue;
      const found = personalList.find((p) => String(p?.idRegistro || p?.id || '').trim() === regId);
      const c = parseInt(String(found?.compania ?? '').replace(/\D/g, ''), 10);
      if (!isNaN(c) && c > 0) return c;
    }
  }

  return 1;
}

/**
 * Normaliza en modo Dual-Read un documento de `asistencia/{idLista}` (compatible con V2 y V3).
 */
export function normalizeAttendanceDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const idLista = String(raw.idLista || raw.serviceId || docId || '').trim();
  const idServicio = String(raw.idServicio || raw.idDespacho || '').trim();
  const clave = String(raw.clave || raw.serviceKey || '').trim().toUpperCase();
  const subclave = String(raw.subclave || '').trim().toUpperCase();
  const evento = String(raw.evento || raw.Evento || subclave || clave || '').trim();
  const direccion = String(raw.direccion || raw.lugar || raw.Lugar || '').trim();

  const ts = parseToEpochMs(raw.timestamp ?? raw.createdAt, raw.hora, raw.fecha) || Date.now();
  const fechaStr = formatEpochToDDMMYYYY(ts) || String(raw.fecha || '').trim();
  const horaStr = formatEpochToHHMM(ts) || String(raw.hora || '').trim();

  const rawAbono = raw.abono ?? (raw.esAbono === 1 || raw.esAbono === true ? 'SÍ' : 'NO');
  const isAbonoBool = String(rawAbono).toUpperCase() === 'SÍ' || String(rawAbono).toUpperCase() === 'SI' || rawAbono === 1 || rawAbono === true;
  const abono = isAbonoBool ? 'SÍ' : 'NO';

  const extractPersonRef = (field) => {
    if (!field) return { idRadial: '', nombre: '', display: '' };
    if (typeof field === 'object') {
      const idRadial = String(field.idRadial || field.codigoRadial || '').trim();
      const nombre = String(field.nombre || field.nombreBombero || '').trim().toUpperCase();
      const display = idRadial && nombre ? `${idRadial} - ${nombre}` : (nombre || idRadial);
      return { idRadial, nombre, display };
    }
    const str = String(field).trim().toUpperCase();
    if (str.includes(' - ')) {
      const [rad, ...rest] = str.split(' - ');
      const nombre = rest.join(' - ').trim();
      return { idRadial: rad.trim(), nombre, display: str };
    }
    return { idRadial: '', nombre: str, display: str };
  };

  const obacObj = extractPersonRef(raw.obac);
  const listaPorObj = extractPersonRef(raw.listaPor || raw.registradoPor);

  const aprobadoCapitaniaPor = String(raw.aprobadoCapitaniaPor || '').trim().toUpperCase();
  const aprobadoCapitaniaAt = parseToEpochMs(raw.aprobadoCapitaniaAt) || null;
  const aprobadoComandanciaPor = String(raw.aprobadoComandanciaPor || raw.aprobadoPor || raw.aprobadaPor || '').trim().toUpperCase();
  const aprobadoComandanciaAt = parseToEpochMs(raw.aprobadoComandanciaAt ?? raw.aprobadoAt, '', raw.fechaAprobacion) || null;
  const observacionComandancia = String(raw.observacionComandancia || '').trim();
  const observadoPor = String(raw.observadoPor || '').trim().toUpperCase();
  const observadoAt = parseToEpochMs(raw.observadoAt) || null;
  const estadoRevision = normalizeCoreReviewState({
    ...raw,
    aprobadoComandanciaPor,
    aprobadoPor: aprobadoComandanciaPor,
  });
  const aprobadoPor = estadoRevision === 'APROBADO' ? aprobadoComandanciaPor : '';
  const aprobadoAt = estadoRevision === 'APROBADO' ? aprobadoComandanciaAt : null;
  const compania = resolveAttendanceCompany({ ...raw, idLista });

  const rawAnulada = raw.anulada;
  const anulada =
    rawAnulada === true ||
    rawAnulada === 1 ||
    String(rawAnulada || '').trim().toUpperCase() === 'SI' ||
    String(rawAnulada || '').trim().toUpperCase() === 'SÍ' ||
    String(rawAnulada || '').trim().toLowerCase() === 'true';

  const anuladaPor = String(raw.anuladaPor || '').trim();
  const observacion = String(raw.observacion || raw.obs || '').trim();

  return {
    idLista,
    compania,
    serviceId: idLista,
    shortId: formatAttendanceIdShort(idLista),
    idServicio,
    clave,
    serviceKey: clave,
    subclave,
    evento,
    Evento: evento,
    direccion,
    Lugar: direccion,
    timestamp: ts,
    fecha: fechaStr,
    hora: horaStr,
    abono,
    esAbono: isAbonoBool ? 1 : 0,
    obac: { idRadial: obacObj.idRadial, nombre: obacObj.nombre },
    obacDisplay: obacObj.display,
    listaPor: { idRadial: listaPorObj.idRadial, nombre: listaPorObj.nombre },
    listaPorDisplay: listaPorObj.display,
    estadoRevision,
    aprobadoCapitaniaPor,
    aprobadoCapitaniaAt,
    aprobadoComandanciaPor,
    aprobadoComandanciaAt,
    observacionComandancia,
    observadoPor,
    observadoAt,
    aprobadoPor,
    aprobadoAt,
    anulada,
    anuladaPor,
    observacion,
    obs: observacion,
    isLocalDraft: Boolean(raw.isLocalDraft),
    firefighters: Array.isArray(raw.firefighters) ? raw.firefighters : null,
    _metaTimestamp: Number(raw._metaTimestamp || 0)
  };
}

/**
 * Construye un documento canónico para la subcolección `asistencia/{idLista}/bomberos/{idRegistro}`
 * según `SHARED/ESQUEMA_CANONICO_V3.md` (líneas 244-253).
 */
export function buildCanonicalAttendanceFirefighterDoc(raw = {}) {
  const rawEstado = String(raw.estado || raw.status || 'FALTA').trim().toUpperCase();
  const estado = rawEstado === 'LICENCIA MÉDICA' ? 'LICENCIA MEDICA' : rawEstado;
  return {
    idRegistro: String(raw.idRegistro || raw.id || '').trim(),
    nombreBombero: String(raw.nombreBombero || raw.nombreCompleto || raw.nombre || '').trim().toUpperCase(),
    ordenEnLista: Number(raw.ordenEnLista ?? raw.orden ?? 999) || 999,
    estado
  };
}

/**
 * Normaliza en modo Dual-Read un registro de `asistencia/{idLista}/bomberos/{idRegistro}`.
 */
export function normalizeAttendanceFirefighterDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const rawEstado = String(raw.estado || raw.status || 'FALTA').trim().toUpperCase();
  const estado = rawEstado === 'LICENCIA MÉDICA' ? 'LICENCIA MEDICA' : rawEstado;
  return {
    idRegistro: String(raw.idRegistro || docId || '').trim(),
    nombreBombero: String(raw.nombreBombero || raw.nombre || '').trim().toUpperCase(),
    ordenEnLista: Number(raw.ordenEnLista ?? raw.orden ?? 999) || 999,
    estado,
    _metaTimestamp: Number(raw._metaTimestamp || 0)
  };
}

// ============================================================================
// 9. FICHA CLÍNICA Y HOJA DE ATENCIÓN RESCATE (SENTINEL MED & SENTINEL CORE)
// ============================================================================

export const MED_ANTECEDENTES_PERSONALES = [
  { key: 'hta', label: 'HTA' },
  { key: 'dm', label: 'DM' },
  { key: 'resistenciaInsulina', label: 'RESIS. INSULINA' },
  { key: 'epi', label: 'EPI' },
  { key: 'cardiopatia', label: 'CARDIOPATIA' },
  { key: 'epoc', label: 'EPOC' },
  { key: 'saludMental', label: 'SALUD MENTAL' },
  { key: 'asma', label: 'ASMA' },
  { key: 'hitt4', label: 'HIT4' },
  { key: 'tabaco', label: 'TABACO' },
  { key: 'alcohol', label: 'ALCOHOL' },
  { key: 'ocasional', label: 'OCASIONAL' },
  { key: 'drogas', label: 'DROGAS' },
  { key: 'ninguna', label: 'NINGUNA' }
];

export const MED_ANTECEDENTES_FAMILIARES = [
  { key: 'hta', label: 'HTA' },
  { key: 'dm', label: 'DM' },
  { key: 'epi', label: 'EPI' },
  { key: 'cardiopatia', label: 'CARDIOPATIA' },
  { key: 'epoc', label: 'EPOC' },
  { key: 'saludMental', label: 'SALUD MENTAL' },
  { key: 'asma', label: 'ASMA' },
  { key: 'hitt4', label: 'HIT4' },
  { key: 'tabaco', label: 'TABACO' },
  { key: 'alcohol', label: 'ALCOHOL' },
  { key: 'drogas', label: 'DROGAS' },
  { key: 'otras', label: 'OTRAS' }
];

export const MED_ALERGIAS_OPCIONES = [
  { key: 'noAplica', label: 'NO' },
  { key: 'medicamentos', label: 'MEDICAMENTOS' },
  { key: 'alimentos', label: 'ALIMENTOS' },
  { key: 'picaduras', label: 'PICADURAS' },
  { key: 'latex', label: 'LATEX' },
  { key: 'otros', label: 'OTROS' }
];

export const MED_VACUNAS_INMUNO = [
  { key: 'fiebreAmarilla', label: 'FIEBRE AMARILLA' },
  { key: 'hepatitisA', label: 'HEPATITIS A' },
  { key: 'hepatitisB', label: 'HEPATITIS B' },
  { key: 'viruelaMono', label: 'VIRUELA DEL MONO' },
  { key: 'influenza', label: 'INFLUENZA' },
  { key: 'covid19', label: 'COVID-19' },
  { key: 'toxoideTetanico', label: 'TOXOIDE TETANICO' }
];

export const MED_ANTECEDENTES_MORBIDOS_PACIENTE = [
  { key: 'hta', label: 'HTA' },
  { key: 'dm', label: 'DM' },
  { key: 'dlp', label: 'DLP' },
  { key: 'epi', label: 'EPI' },
  { key: 'hitt4', label: 'HIT4' },
  { key: 'noAplica', label: 'NO APLICA' }
];

export const MED_LUGARES_SUCESO = [
  'VIA PUBLICA',
  'TRABAJO',
  'LICEO/ESCUELA',
  'DOMICILIO',
  'URGENCIA',
  'AGRICOLA',
  'OTRO'
];

export const MED_MAPA_CORPORAL_TIPOS = [
  { key: 'DOLOR', label: 'DOLOR', short: 'D', color: '#F59E0B' },
  { key: 'GOLPE', label: 'GOLPE / CONTUSIÓN', short: 'G', color: '#38BDF8' },
  { key: 'HERIDA', label: 'HERIDA / SANGRADO', short: 'H', color: '#EF4444' },
  { key: 'FRACTURA', label: 'FRACTURA / DEFORMIDAD', short: 'F', color: '#F97316' },
  { key: 'QUEMADURA', label: 'QUEMADURA', short: 'Q', color: '#EC4899' },
  { key: 'OTRO', label: 'OTRO DAÑO', short: 'O', color: '#14B8A6' }
];

export const MED_CINCINNATI_INTERVENCIONES = {
  0: { codigo: '0/3', interpretacion: 'SIN SIGNOS OBSERVABLES DE ACV', nivel: 'VERDE' },
  1: { codigo: '1/3', interpretacion: 'ALTA SOSPECHA - ACTIVAR CR Y MONITOREO', nivel: 'AMARILLO' },
  2: { codigo: '2/3', interpretacion: 'MUY ALTA SOSPECHA - ACTIVAR CODIGO ACV', nivel: 'NARANJA' },
  3: { codigo: '3/3', interpretacion: 'SOSPECHA CRITICA - TRASLADO INMEDIATO Y NOTIFICACION DIRECTA', nivel: 'ROJO' }
};

export function classifyBmiObesity(imcValue) {
  const num = Number(imcValue || 0);
  if (!num || !Number.isFinite(num) || num <= 0) {
    return { categoria: '', label: 'SIN CALCULO', esObesidad: false };
  }
  if (num < 18.5) return { categoria: 'BAJO_PESO', label: 'BAJO PESO (IMC < 18,5)', esObesidad: false };
  if (num < 25) return { categoria: 'PESO_NORMAL', label: 'PESO NORMAL (IMC 18,5 - 24,9)', esObesidad: false };
  if (num < 30) return { categoria: 'SOBREPESO', label: 'SOBREPESO (IMC 25 - 29,9)', esObesidad: false };
  return { categoria: 'OBESIDAD', label: 'OBESIDAD (IMC >= 30)', esObesidad: true };
}

export function evaluateCincinnatiScale(caidaFacial = 0, debilidadBrazo = 0, dificultadHabla = 0) {
  const f = Number(caidaFacial) ? 1 : 0;
  const b = Number(debilidadBrazo) ? 1 : 0;
  const h = Number(dificultadHabla) ? 1 : 0;
  const puntaje = Math.min(3, Math.max(0, f + b + h));
  const meta = MED_CINCINNATI_INTERVENCIONES[puntaje] || MED_CINCINNATI_INTERVENCIONES[0];
  return {
    caidaFacial: f,
    debilidadBrazo: b,
    dificultadHabla: h,
    puntaje,
    ...meta
  };
}

function normalizeBoolFlags(rawObj = {}, keys = []) {
  const src = (rawObj && typeof rawObj === 'object') ? rawObj : {};
  const out = {};
  keys.forEach((k) => {
    out[k] = Boolean(src[k]);
  });
  return out;
}

/**
 * Normaliza en modo Dual-Read la Ficha Clínica de un Bombero leyendo
 * `personal/{idRegistro}/salud/actual` + datos base de `personal/{idRegistro}`.
 */
export function normalizeFirefighterHealthDoc(idRegistro, rawSalud = {}, rawPersonal = {}) {
  const s = (rawSalud && typeof rawSalud === 'object') ? rawSalud : {};
  const p = (rawPersonal && typeof rawPersonal === 'object') ? rawPersonal : {};

  const cleanId = String(idRegistro || s.idRegistro || p.idRegistro || p.id || '').trim();
  const rawDb = (s.datosBombero && typeof s.datosBombero === 'object') ? s.datosBombero : {};
  const rawPersonaDir =
    typeof p.direccion === 'string'
      ? p.direccion
      : (p.direccion && typeof p.direccion === 'object')
        ? [p.direccion.calle, p.direccion.numero, p.direccion.comuna, p.direccion.region].filter(Boolean).join(' ')
        : '';
  const rawFechaNac = String(rawDb.fechaNacimiento || s.fechaNacimiento || p.fechaNacimiento || '').trim();
  const maskedFechaNac = rawFechaNac ? formatDateInputDDMMYYYY(rawFechaNac) : '';
  const computedAge = calculateAgeFromDDMMYYYY(maskedFechaNac);
  const datosBombero = {
    nombre: String(rawDb.nombre || s.nombreBombero || p.nombreBombero || '').trim().toUpperCase(),
    rut: String(rawDb.rut || s.rut || p.rut || '').trim(),
    fechaNacimiento: maskedFechaNac,
    edad: computedAge ? computedAge.formatted : String(rawDb.edad ?? s.edad ?? p.edad ?? '').trim(),
    telefono: sanitizeChileanPhone(rawDb.telefono || s.telefono || p.telefono || p.fono || ''),
    correo: String(rawDb.correo || rawDb.email || s.correo || s.email || p.email || p.correo || '').trim(),
    direccion: String(rawDb.direccion || (typeof s.direccion === 'string' ? s.direccion : '') || rawPersonaDir || '').trim().toUpperCase()
  };
  const sangre = String(s.sangre || s.grupoSanguineo || p.grupoSanguineo || p.sangre || '').trim().toUpperCase();

  // Sección 1.- Antecedentes Médicos Personales
  const antPerRaw = (s.antecedentesPersonales && typeof s.antecedentesPersonales === 'object') ? s.antecedentesPersonales : {};
  const antecedentesPersonales = {
    ...normalizeBoolFlags(antPerRaw, MED_ANTECEDENTES_PERSONALES.map((x) => x.key)),
    debilidadOLimitaciones: Boolean(antPerRaw.debilidadOLimitaciones),
    otrosLimitaciones: String(antPerRaw.otrosLimitaciones || s.otrosLimitaciones || '').trim().toUpperCase()
  };

  // Sección 1.1.- Antecedentes Médicos Familiares
  const antFamRaw = (s.antecedentesFamiliares && typeof s.antecedentesFamiliares === 'object') ? s.antecedentesFamiliares : {};
  const antecedentesFamiliares = {
    ...normalizeBoolFlags(antFamRaw, MED_ANTECEDENTES_FAMILIARES.map((x) => x.key)),
    otrasCual: String(antFamRaw.otrasCual || s.antecedentesFamiliaresOtras || '').trim().toUpperCase()
  };

  // Sección 2.- Medicamentos Actuales (tabla + resumen plano)
  const medsTableRaw = Array.isArray(s.medicamentosActuales) ? s.medicamentosActuales : [];
  const medicamentosActuales = medsTableRaw
    .map((m) => ({
      medicamento: String(m?.medicamento || '').trim().toUpperCase(),
      dosis: String(m?.dosis || '').trim().toUpperCase(),
      frecuencia: String(m?.frecuencia || '').trim().toUpperCase(),
      motivo: String(m?.motivo || '').trim().toUpperCase()
    }))
    .filter((m) => m.medicamento || m.dosis || m.frecuencia || m.motivo);
  const medsJoined = medicamentosActuales
    .map((m) => [m.medicamento, m.dosis, m.frecuencia, m.motivo].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('; ');
  const medicamentos = String(s.medicamentos || medsJoined || '').trim().toUpperCase();

  // Sección 3.- Alergias (checkboxes + especificar + resumen plano)
  const algDetRaw = (s.alergiasDetalle && typeof s.alergiasDetalle === 'object') ? s.alergiasDetalle : {};
  const alergiasDetalle = {
    ...normalizeBoolFlags(algDetRaw, MED_ALERGIAS_OPCIONES.map((x) => x.key)),
    especificar: String(algDetRaw.especificar || '').trim().toUpperCase()
  };
  const activeAlergiaLabels = MED_ALERGIAS_OPCIONES
    .filter((x) => x.key !== 'noAplica' && alergiasDetalle[x.key])
    .map((x) => x.label);
  const alergiasFlat = alergiasDetalle.noAplica
    ? 'NO REFIERE'
    : [activeAlergiaLabels.join(', '), alergiasDetalle.especificar].filter(Boolean).join(' - ');
  const alergias = String(s.alergias || alergiasFlat || '').trim().toUpperCase();

  // Sección 4.- Antecedentes Quirúrgicos
  const qxRaw = (s.antecedentesQuirurgicos && typeof s.antecedentesQuirurgicos === 'object') ? s.antecedentesQuirurgicos : {};
  const cirugiasList = Array.isArray(qxRaw.cirugias)
    ? qxRaw.cirugias.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
    : [];
  const antecedentesQuirurgicos = {
    noAplica: Boolean(qxRaw.noAplica) && cirugiasList.length === 0,
    cirugias: cirugiasList
  };

  // Sección 5.- Inmuno-Profilaxis (mapa por vacuna con fechas DD-MM-YYYY)
  const inmRaw = (s.inmunoProfilaxis && typeof s.inmunoProfilaxis === 'object') ? s.inmunoProfilaxis : {};
  const inmunoProfilaxis = {};
  MED_VACUNAS_INMUNO.forEach(({ key }) => {
    const fechas = Array.isArray(inmRaw[key]) ? inmRaw[key] : (Array.isArray(inmRaw[key]?.fechas) ? inmRaw[key].fechas : []);
    inmunoProfilaxis[key] = fechas.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 7);
  });

  // Crónicas derivadas de checkboxes + texto legado
  const checkedPersonalCronicas = MED_ANTECEDENTES_PERSONALES
    .filter((x) => x.key !== 'ninguna' && antecedentesPersonales[x.key])
    .map((x) => x.label);
  const cronicas = String(
    s.cronicas ||
    s.enfermedadesCronicas ||
    (antecedentesPersonales.ninguna ? 'NINGUNA' : checkedPersonalCronicas.join(', ')) ||
    ''
  ).trim().toUpperCase();

  const previsionSalud = String(s.previsionSalud || s.prevision || p.previsionSalud || p.prevision || '').trim().toUpperCase();
  const seguroAccidentes = String(s.seguroAccidentes || '').trim().toUpperCase();
  const detalleSeguro = String(s.detalleSeguro || '').trim().toUpperCase();
  const contactoNombre = String(s.contactoNombre || s.contactoEmergenciaNombre || p.contactoEmergencia || s.contactoEmergencia || '').trim().toUpperCase();
  const contactoFono = sanitizeChileanPhone(s.contactoFono || s.contactoEmergenciaTelefono || p.telefonoEmergencia || s.telefonoEmergencia || '');
  const contactoParentesco = String(s.contactoEmergenciaParentesco || s.contactoParentesco || '').trim().toUpperCase();
  const observaciones = String(s.observaciones || s.observacionesMedicas || '').trim().toUpperCase();

  // Licencia médica (soporta tanto objeto V2/MED { activa, inicio, fin, tipoReposo, observaciones } como timestamp/string CORE)
  const rawLicencia = s.licenciaMedica ?? p.licenciaMedica ?? p.licenciaHasta ?? null;
  const isObjLic = rawLicencia && typeof rawLicencia === 'object';
  const licFinStr = isObjLic ? String(rawLicencia.fin || '') : (typeof rawLicencia === 'string' ? rawLicencia : String(p.licenciaHasta || ''));
  const licInicioStr = isObjLic ? String(rawLicencia.inicio || '') : String(p.licenciaDesde || '');
  const licenciaMedicaTs = isObjLic
    ? parseToEpochMs(rawLicencia.finTimestamp || rawLicencia.fin, '', licFinStr)
    : parseToEpochMs(rawLicencia, '', licFinStr);

  const isLicenciaActiva = Boolean(
    (isObjLic && String(rawLicencia.activa || '').toUpperCase() === 'SI') ||
    p.enLicenciaMedica === true ||
    (licenciaMedicaTs && licenciaMedicaTs >= Date.now() - 86400000) ||
    String(p.estado || '').toUpperCase().includes('LICENCIA')
  );

  const motivoLicencia = String(
    (isObjLic ? (rawLicencia.tipoReposo || rawLicencia.observaciones) : '') ||
    s.motivoLicencia ||
    p.motivoLicencia ||
    ''
  ).trim().toUpperCase();

  const licenciaMedicaObj = {
    activa: isLicenciaActiva ? 'SI' : 'NO',
    inicio: licInicioStr,
    fin: licFinStr || formatEpochToDDMMYYYY(licenciaMedicaTs) || '',
    tipoReposo: motivoLicencia,
    observaciones: isObjLic ? String(rawLicencia.observaciones || motivoLicencia).toUpperCase() : motivoLicencia,
    finTimestamp: licenciaMedicaTs || null
  };

  const aptitudOperativa = String(s.aptitudOperativa || '').trim().toUpperCase();

  // Sección 6.- Control Antropometría y Signos Vitales Base
  const svRaw = (s.signosVitalesBase && typeof s.signosVitalesBase === 'object') ? s.signosVitalesBase : {};
  const antroRaw = (s.controlAntropometria && typeof s.controlAntropometria === 'object') ? s.controlAntropometria : {};
  const pesoKg = Number(antroRaw.pesoKg ?? svRaw.pesoKg ?? s.pesoKg ?? 0) || null;
  const rawTallaMts = Number(antroRaw.tallaMts ?? 0) || 0;
  const tallaCm = Number(antroRaw.tallaCm ?? svRaw.tallaCm ?? s.tallaCm ?? s.alturaCm ?? (rawTallaMts > 0 ? Math.round(rawTallaMts * 100) : 0)) || null;
  const tallaMts = tallaCm ? Number((tallaCm / 100).toFixed(2)) : (rawTallaMts || null);
  let imc = Number(antroRaw.imc ?? svRaw.imc ?? s.imc ?? 0) || null;
  if (!imc && pesoKg && tallaCm && tallaCm > 50) {
    const m = tallaCm / 100;
    imc = Number((pesoKg / (m * m)).toFixed(1));
  }
  const clasifImc = classifyBmiObesity(imc);

  const signosVitalesBase = {
    paSistolica: Number(antroRaw.paSistolica ?? svRaw.paSistolica ?? 0) || null,
    paDiastolica: Number(antroRaw.paDiastolica ?? svRaw.paDiastolica ?? 0) || null,
    fc: Number(antroRaw.fc ?? svRaw.fc ?? 0) || null,
    fr: Number(antroRaw.fr ?? svRaw.fr ?? 0) || null,
    spo2: Number(antroRaw.satO2 ?? antroRaw.spo2 ?? svRaw.spo2 ?? 0) || null,
    temperatura: Number(antroRaw.temperatura ?? svRaw.temperatura ?? 0) || null,
    hgt: Number(antroRaw.hgt ?? svRaw.hgt ?? 0) || null,
    pesoKg,
    tallaCm,
    tallaMts,
    imc,
    clasificacionImc: clasifImc.categoria,
    comentarios: String(antroRaw.comentarios || s.comentariosAntropometria || '').trim().toUpperCase(),
    timestamp: parseToEpochMs(svRaw.timestamp) || null
  };

  const ultimaActualizacion =
    Number(s.ultimaActualizacion || 0) ||
    parseToEpochMs(s.timestamp ?? s._metaTimestamp, '', s.fechaActualizacion) ||
    null;
  const metaTs = Math.max(Number(ultimaActualizacion || 0), Number(s._metaTimestamp || 0));
  const proximoControlTimestamp = parseToEpochMs(s.proximoControlTimestamp, '', s.proximoControlFecha) || null;
  const fechaConfeccionFicha = String(s.fechaConfeccionFicha || '').trim();

  return {
    id: cleanId,
    idRegistro: cleanId,
    fechaConfeccionFicha,
    ultimaActualizacion,
    datosBombero,
    sangre,
    grupoSanguineo: sangre,
    alergias,
    alergiasDetalle,
    cronicas,
    enfermedadesCronicas: cronicas,
    medicamentos,
    medicamentosActuales,
    antecedentesPersonales,
    antecedentesFamiliares,
    antecedentesQuirurgicos,
    inmunoProfilaxis,
    previsionSalud,
    prevision: previsionSalud,
    seguroAccidentes,
    detalleSeguro,
    contactoNombre,
    contactoEmergencia: contactoNombre,
    contactoEmergenciaNombre: contactoNombre,
    contactoFono,
    telefonoEmergencia: contactoFono,
    contactoEmergenciaTelefono: contactoFono,
    contactoEmergenciaParentesco: contactoParentesco,
    observaciones,
    observacionesMedicas: observaciones,
    aptitudOperativa,
    pesoKg,
    alturaCm: tallaCm,
    tallaCm,
    tallaMts,
    imc,
    clasificacionImc: clasifImc.categoria,
    esObesidad: clasifImc.esObesidad,
    ultimaEvaluacionMedica: String(s.ultimaEvaluacionMedica || '').trim(),
    licenciaMedica: licenciaMedicaObj,
    licenciaMedicaTs,
    licenciaHastaStr: formatEpochToDDMMYYYY(licenciaMedicaTs) || licFinStr,
    motivoLicencia,
    isLicenciaActiva,
    signosVitalesBase,
    controlAntropometria: signosVitalesBase,
    proximoControlTimestamp,
    proximoControlStr: formatEpochToDDMMYYYY(proximoControlTimestamp),
    actualizadoPor: String(s.actualizadoPor || '').trim().toUpperCase(),
    timestamp: ultimaActualizacion,
    fechaActualizacionStr: ultimaActualizacion ? formatEpochToDDMMYYYY(ultimaActualizacion) : '',
    _metaTimestamp: metaTs
  };
}

/**
 * Construye el payload canónico para `personal/{idRegistro}/salud/actual`.
 */
export function buildCanonicalFirefighterHealthDoc(raw = {}) {
  const nowMs = Number(raw.ultimaActualizacion || raw._metaTimestamp || raw.timestamp || Date.now());
  const norm = normalizeFirefighterHealthDoc(raw.idRegistro || raw.id, raw, raw);
  return {
    idRegistro: norm.idRegistro,
    fechaConfeccionFicha: '',
    ultimaActualizacion: nowMs,
    datosBombero: norm.datosBombero,
    sangre: norm.sangre,
    grupoSanguineo: norm.sangre,
    alergias: norm.alergias,
    alergiasDetalle: norm.alergiasDetalle,
    cronicas: norm.cronicas,
    enfermedadesCronicas: norm.cronicas,
    medicamentos: norm.medicamentos,
    medicamentosActuales: norm.medicamentosActuales,
    antecedentesPersonales: norm.antecedentesPersonales,
    antecedentesFamiliares: norm.antecedentesFamiliares,
    antecedentesQuirurgicos: norm.antecedentesQuirurgicos,
    inmunoProfilaxis: norm.inmunoProfilaxis,
    previsionSalud: norm.previsionSalud,
    prevision: norm.previsionSalud,
    seguroAccidentes: norm.seguroAccidentes,
    detalleSeguro: norm.detalleSeguro,
    contactoNombre: norm.contactoNombre,
    contactoEmergenciaNombre: norm.contactoNombre,
    contactoFono: norm.contactoFono,
    contactoEmergenciaTelefono: norm.contactoFono,
    contactoEmergenciaParentesco: norm.contactoEmergenciaParentesco,
    observaciones: norm.observaciones,
    observacionesMedicas: norm.observaciones,
    aptitudOperativa: norm.aptitudOperativa,
    pesoKg: norm.pesoKg,
    alturaCm: norm.alturaCm,
    tallaCm: norm.tallaCm,
    tallaMts: norm.tallaMts,
    imc: norm.imc,
    clasificacionImc: norm.clasificacionImc,
    ultimaEvaluacionMedica: '',
    licenciaMedica: norm.licenciaMedica,
    licenciaMedicaTs: norm.licenciaMedicaTs || null,
    motivoLicencia: norm.motivoLicencia || '',
    isLicenciaActiva: norm.isLicenciaActiva,
    signosVitalesBase: norm.signosVitalesBase,
    controlAntropometria: norm.controlAntropometria,
    proximoControlTimestamp: norm.proximoControlTimestamp || null,
    actualizadoPor: norm.actualizadoPor,
    timestamp: nowMs,
    _metaTimestamp: nowMs
  };
}

/**
 * Calcula el siguiente correlativo canónico `AAAA-00000` (ej: `"2026-00001"`)
 * para hojas de atención de rescate en `despachos/{idServicio}/atencion_rescate`.
 */
export function calculateNextCanonicalMedicalRecordId(recordsArray = [], dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const yearPrefix = String(d.getFullYear());
  let maxSeq = 0;

  if (Array.isArray(recordsArray)) {
    recordsArray.forEach((r) => {
      const idStr = String(r?.idAtencion || r?.idFicha || r?.id || '').trim();
      if (idStr.startsWith(`${yearPrefix}-`)) {
        const seq = parseInt(idStr.split('-')[1], 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });
  }

  return `${yearPrefix}-${String(maxSeq + 1).padStart(5, '0')}`;
}

/**
 * Construye un documento canónico de Hoja de Atención de Unidad de Rescate
 * (`despachos/{idServicio}/atencion_rescate/{idAtencion}`) compatible con SENTINEL MED y SENTINEL CORE.
 */
export function buildCanonicalPatientCareDoc(raw = {}) {
  const nowMs = Number(raw.timestamp || Date.now());
  const idAtencion = String(raw.idAtencion || raw.idFicha || raw.id || `${new Date(nowMs).getFullYear()}-00001`).trim();
  const idServicio = String(raw.idServicio || raw.idDespacho || '').trim();
  const carro = String(raw.carro || raw.unidadMovil || raw.unidad || '').trim().toUpperCase();
  const compania = resolveCompanyFromVehicleId(carro, raw.compania || raw.companiaPaciente);

  const pacRaw = (raw.paciente && typeof raw.paciente === 'object') ? raw.paciente : raw;
  const dmRaw = (raw.datosMedicos && typeof raw.datosMedicos === 'object') ? raw.datosMedicos : {};
  const morbRaw = (dmRaw.antecedentesMorbidos && typeof dmRaw.antecedentesMorbidos === 'object') ? dmRaw.antecedentesMorbidos : {};
  const embRaw = (dmRaw.embarazo && typeof dmRaw.embarazo === 'object') ? dmRaw.embarazo : {};
  const procInvRaw = (raw.procedimientosInvasivos && typeof raw.procedimientosInvasivos === 'object') ? raw.procedimientosInvasivos : {};
  const tipoAccRaw = (raw.tipoAccidente && typeof raw.tipoAccidente === 'object') ? raw.tipoAccidente : {};
  const abcRaw = (raw.evaluacionABCDE && typeof raw.evaluacionABCDE === 'object') ? raw.evaluacionABCDE : raw;
  const svRaw = (raw.signosVitales && typeof raw.signosVitales === 'object') ? raw.signosVitales : raw;
  const cincRaw = (raw.escalaCincinnati && typeof raw.escalaCincinnati === 'object') ? raw.escalaCincinnati : raw;
  const trRaw = (raw.traslado615 && typeof raw.traslado615 === 'object') ? raw.traslado615 : raw;
  const atPorRaw =
    raw.atendidoPor && typeof raw.atendidoPor === 'object'
      ? raw.atendidoPor
      : typeof raw.atendidoPor === 'string' && raw.atendidoPor.trim()
        ? {
            idRadial: extractPersonRadial(raw.atendidoPor),
            nombre: String(raw.atendidoPor).trim().toUpperCase()
          }
        : {};
  const firmasRaw = (raw.firmas && typeof raw.firmas === 'object') ? raw.firmas : {};

  const rawGO = raw.glasgowOcular ?? abcRaw.glasgowOcular;
  const rawGV = raw.glasgowVerbal ?? abcRaw.glasgowVerbal;
  const rawGM = raw.glasgowMotor ?? abcRaw.glasgowMotor;
  const glasgowOcular = rawGO !== undefined && rawGO !== null && rawGO !== ''
    ? Math.min(4, Math.max(1, parseInt(String(rawGO), 10) || 1))
    : null;
  const glasgowVerbal = rawGV !== undefined && rawGV !== null && rawGV !== ''
    ? Math.min(5, Math.max(1, parseInt(String(rawGV), 10) || 1))
    : null;
  const glasgowMotor = rawGM !== undefined && rawGM !== null && rawGM !== ''
    ? Math.min(6, Math.max(1, parseInt(String(rawGM), 10) || 1))
    : null;
  const rawGT = raw.glasgowTotal ?? abcRaw.glasgow;
  const glasgowNum =
    glasgowOcular && glasgowVerbal && glasgowMotor
      ? Math.min(15, Math.max(3, glasgowOcular + glasgowVerbal + glasgowMotor))
      : rawGT !== undefined && rawGT !== null && rawGT !== ''
        ? Math.min(15, Math.max(3, parseInt(String(rawGT), 10) || 3))
        : null;

  const normalizeSiNoCheckbox = (val) => {
    if (val === true) return 'SI';
    const clean = String(val || '').trim().toUpperCase();
    if (clean === 'SI' || clean === 'SÍ' || clean === 'TRUE' || clean === '1') return 'SI';
    return 'NO';
  };

  const normalizeVitalEntry = (entry = {}, fallbackTs = nowMs) => {
    const rawEvaEntry = entry?.evaDolor;
    const evaEntryNum =
      rawEvaEntry !== undefined && rawEvaEntry !== null && rawEvaEntry !== ''
        ? Math.min(10, Math.max(0, parseInt(String(rawEvaEntry), 10) || 0))
        : null;
    const paSistNum = Number(entry?.paSistolica ?? 0) || null;
    const paDiastNum = Number(entry?.paDiastolica ?? 0) || null;
    const pamExplicit = Number(entry?.pam ?? entry?.paMedia ?? 0) || null;
    const pamNum = pamExplicit || calculateMeanArterialPressure(paSistNum, paDiastNum);
    return {
      hora: String(entry?.hora ?? '').trim(),
      fc: Number(entry?.fc ?? 0) || null,
      fr: Number(entry?.fr ?? 0) || null,
      paSistolica: paSistNum,
      paDiastolica: paDiastNum,
      pam: pamNum,
      spo2: Number(entry?.spo2 ?? 0) || null,
      temperatura: Number(entry?.temperatura ?? 0) || null,
      hgt: Number(entry?.hgt ?? entry?.glucemia ?? 0) || null,
      evaDolor: evaEntryNum,
      timestamp: Number(entry?.timestamp || fallbackTs)
    };
  };

  const hasVitalMeasurement = (v = {}) =>
    Boolean(
      v.hora ||
        v.fc ||
        v.fr ||
        v.paSistolica ||
        v.paDiastolica ||
        v.pam ||
        v.spo2 ||
        v.temperatura ||
        v.hgt ||
        (v.evaDolor !== null && v.evaDolor !== undefined)
    );

  const rawVitalList = Array.isArray(raw.signosVitalesLista) ? raw.signosVitalesLista : [];
  let signosVitalesLista = rawVitalList.map((entry, idx) =>
    normalizeVitalEntry(entry || {}, nowMs + idx)
  );
  if (signosVitalesLista.length === 0) {
    signosVitalesLista = [
      normalizeVitalEntry(
        {
          hora: svRaw.hora ?? raw.horaVitales ?? '',
          fc: svRaw.fc ?? raw.fc,
          fr: svRaw.fr ?? raw.fr,
          paSistolica: svRaw.paSistolica ?? raw.paSistolica,
          paDiastolica: svRaw.paDiastolica ?? raw.paDiastolica,
          pam: svRaw.pam ?? raw.pam ?? svRaw.paMedia ?? raw.paMedia,
          spo2: svRaw.spo2 ?? raw.spo2,
          temperatura: svRaw.temperatura ?? raw.temperatura,
          hgt: svRaw.hgt ?? raw.glucemia,
          evaDolor: svRaw.evaDolor ?? raw.evaDolor,
          timestamp: svRaw.timestamp || nowMs
        },
        nowMs
      )
    ];
  }

  const populatedVitals = signosVitalesLista.filter(hasVitalMeasurement);
  const summaryVital =
    populatedVitals.length > 0
      ? populatedVitals[populatedVitals.length - 1]
      : signosVitalesLista[0];

  const evaNum = summaryVital.evaDolor;

  const triageCanon = String(raw.triageStart ?? raw.triage ?? '').trim().toUpperCase();
  const nombrePac = String(pacRaw.nombre ?? raw.nombrePaciente ?? pacRaw.nombrePaciente ?? '').trim().toUpperCase();
  const rutPac = String(pacRaw.rut || raw.documentoPaciente || pacRaw.rutPaciente || '').trim().toUpperCase();
  const edadPac = (pacRaw.edad ?? raw.edadPaciente) !== undefined && (pacRaw.edad ?? raw.edadPaciente) !== '' && (pacRaw.edad ?? raw.edadPaciente) !== null
    ? Number(pacRaw.edad ?? raw.edadPaciente) || 0
    : null;
  const sexoPac = String(pacRaw.sexo ?? raw.sexoPaciente ?? '').trim().toUpperCase();
  const alergiasPac = String(pacRaw.alergias || raw.alergiasConocidas || '').trim().toUpperCase();

  const diagnostico = String(dmRaw.diagnostico || raw.diagnostico || raw.motivoConsulta || '').trim().toUpperCase();
  const embarazoAplica = normalizeSiNoCheckbox(embRaw.aplica);
  const datosMedicos = {
    diagnostico,
    antecedentesMorbidos: normalizeBoolFlags(morbRaw, MED_ANTECEDENTES_MORBIDOS_PACIENTE.map((x) => x.key)),
    otrosAntecedentes: String(dmRaw.otrosAntecedentes || pacRaw.antecedentes || '').trim().toUpperCase(),
    estadoEtilico: normalizeSiNoCheckbox(dmRaw.estadoEtilico ?? raw.estadoEtilico),
    embarazo: {
      aplica: embarazoAplica,
      meses: embarazoAplica === 'SI' ? String(embRaw.meses || '').trim() : ''
    },
    observacion: String(dmRaw.observacion || '').trim().toUpperCase()
  };

  const normInvasivoSiNo = (obj = {}) => ({
    activo: normalizeSiNoCheckbox(obj.activo),
    numero: String(obj.numero || '').trim().toUpperCase(),
    lugar: String(obj.lugar || '').trim().toUpperCase()
  });

  const procedimientosInvasivos = {
    vvp1: normInvasivoSiNo(procInvRaw.vvp1),
    vvp2: normInvasivoSiNo(procInvRaw.vvp2),
    sondaFoley: {
      activo: normalizeSiNoCheckbox(procInvRaw.sondaFoley?.activo),
      numero: String(procInvRaw.sondaFoley?.numero || '').trim().toUpperCase()
    },
    sng: {
      activo: normalizeSiNoCheckbox(procInvRaw.sng?.activo),
      numero: String(procInvRaw.sng?.numero || '').trim().toUpperCase()
    },
    oxigenoterapia: {
      activo: normalizeSiNoCheckbox(procInvRaw.oxigenoterapia?.activo),
      fio2: String(procInvRaw.oxigenoterapia?.fio2 || '').trim().toUpperCase()
    },
    insumosUtilizados: String(procInvRaw.insumosUtilizados || raw.insumosUtilizados || '').trim().toUpperCase()
  };

  const tratamientosRaw = Array.isArray(raw.tratamientos) ? raw.tratamientos : [];
  const tratamientos = tratamientosRaw
    .map((t) => ({
      medicamento: String(t?.medicamento || '').trim().toUpperCase(),
      dosis: String(t?.dosis || '').trim().toUpperCase(),
      horario: String(t?.horario || '').trim().toUpperCase()
    }))
    .filter((t) => t.medicamento || t.dosis || t.horario);
  const medsJoin = tratamientos
    .map((t) => [t.medicamento, t.dosis, t.horario].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('; ');
  const medicamentosAdministrados = String(raw.medicamentosAdministrados || medsJoin || '').trim().toUpperCase();

  const lugarSuceso = String(raw.lugarSuceso || '').trim().toUpperCase();
  const lugarSucesoOtro = lugarSuceso === 'OTRO' ? String(raw.lugarSucesoOtro || '').trim().toUpperCase() : '';
  const transitoOtro = Boolean(tipoAccRaw.transito?.otro);
  const otrosOtro = Boolean(tipoAccRaw.otros?.otro || tipoAccRaw.otros?.texto);
  const tipoAccidente = {
    transito: {
      activo: Boolean(tipoAccRaw.transito?.activo),
      volcamiento: Boolean(tipoAccRaw.transito?.volcamiento),
      atropello: Boolean(tipoAccRaw.transito?.atropello),
      colision: Boolean(tipoAccRaw.transito?.colision),
      choque: Boolean(tipoAccRaw.transito?.choque),
      otro: transitoOtro,
      otroTexto: transitoOtro ? String(tipoAccRaw.transito?.otroTexto || '').trim().toUpperCase() : ''
    },
    trauma: {
      activo: Boolean(tipoAccRaw.trauma?.activo),
      armaBlanca: Boolean(tipoAccRaw.trauma?.armaBlanca),
      agresionFisica: Boolean(tipoAccRaw.trauma?.agresionFisica),
      electrico: Boolean(tipoAccRaw.trauma?.electrico),
      quemadura: Boolean(tipoAccRaw.trauma?.quemadura),
      armaFuego: Boolean(tipoAccRaw.trauma?.armaFuego)
    },
    otros: {
      texto: otrosOtro ? String(tipoAccRaw.otros?.texto || raw.mecanismoLesion || '').trim().toUpperCase() : '',
      otro: otrosOtro,
      agresionSexual: Boolean(tipoAccRaw.otros?.agresionSexual),
      intoxicacion: Boolean(tipoAccRaw.otros?.intoxicacion),
      explosion: Boolean(tipoAccRaw.otros?.explosion),
      ahogamiento: Boolean(tipoAccRaw.otros?.ahogamiento),
      caidaNivel: Boolean(tipoAccRaw.otros?.caidaNivel),
      caidaAltura: Boolean(tipoAccRaw.otros?.caidaAltura),
      caidaAlturaMts: Boolean(tipoAccRaw.otros?.caidaAltura) ? String(tipoAccRaw.otros?.caidaAlturaMts || '').trim() : '',
      ahorcamiento: Boolean(tipoAccRaw.otros?.ahorcamiento)
    }
  };

  const viaAerea = String(abcRaw.viaAerea || raw.viaAerea || '').trim().toUpperCase();
  const ventilacion = String(abcRaw.ventilacion || raw.ventilacion || '').trim().toUpperCase();
  const circulacion = String(abcRaw.circulacion || raw.circulacion || '').trim().toUpperCase();
  const pupilas = String(abcRaw.pupilas || raw.neurologico || '').trim().toUpperCase();
  const exposicionLesiones = String(abcRaw.exposicionLesiones || raw.exposicionLesiones || raw.motivoConsulta || abcRaw.lesiones || '').trim().toUpperCase();
  const motivoConsulta = String(raw.motivoConsulta || diagnostico || exposicionLesiones || '').trim().toUpperCase();

  const fc = summaryVital.fc;
  const fr = summaryVital.fr;
  const paSistolica = summaryVital.paSistolica;
  const paDiastolica = summaryVital.paDiastolica;
  const pam = summaryVital.pam;
  const spo2 = summaryVital.spo2;
  const temperatura = summaryVital.temperatura;
  const hgt = summaryVital.hgt;
  const horaVitales = summaryVital.hora;

  const parseCincBit = (val) => {
    if (val === true || val === 1 || val === '1') return 1;
    if (val === false || val === 0 || val === '0') return 0;
    return null;
  };
  const cf = parseCincBit(cincRaw.caidaFacial);
  const dbBit = parseCincBit(cincRaw.debilidadBrazo);
  const dh = parseCincBit(cincRaw.dificultadHabla);
  const hasAnyCinc = cf !== null || dbBit !== null || dh !== null;
  const cincinnatiEval = hasAnyCinc
    ? evaluateCincinnatiScale(cf || 0, dbBit || 0, dh || 0)
    : {
        caidaFacial: null,
        debilidadBrazo: null,
        dificultadHabla: null,
        puntaje: null,
        codigo: '',
        interpretacion: ''
      };
  const escalaCincinnati = {
    ...cincinnatiEval,
    caidaFacial: cf,
    debilidadBrazo: dbBit,
    dificultadHabla: dh,
    tiempoTranscurrido: String(cincRaw.tiempoTranscurrido || '').trim().toUpperCase()
  };

  const rawReqTraslado = trRaw.requiereTraslado;
  const requiereTraslado =
    rawReqTraslado === true ||
    (rawReqTraslado === undefined &&
      (String(raw.estadoTraslado || '').trim().toUpperCase() === 'EN_TRASLADO_6_15' ||
        String(raw.estadoTraslado || '').trim().toUpperCase() === 'ENTREGADO_HOSPITAL'));
  const estadoTraslado = String(
    raw.estadoTraslado || (requiereTraslado ? 'EN_TRASLADO_6_15' : 'SIN_TRASLADO')
  )
    .trim()
    .toUpperCase();
  const medioTraslado = String(trRaw.medioTraslado || raw.unidadTraslado || '').trim().toUpperCase();
  const centroAsistencial = String(trRaw.centroAsistencial || raw.centroAsistencialDestino || '').trim().toUpperCase();
  const recibidoPorNombre = String(
    raw.recibidoPorNombre ?? trRaw.responsableRecepcion ?? raw.medicoReceptor ?? ''
  )
    .trim()
    .toUpperCase();
  const responsableRecepcion = recibidoPorNombre;
  const evaluadorNombre = String(
    firmasRaw.quienRealizoParte ||
      firmasRaw.responsable ||
      atPorRaw.nombre ||
      raw.responsableParte ||
      raw.responsable ||
      raw.evaluador ||
      raw.creadoPor ||
      raw.registradoPor ||
      raw.atendidoPorNombre ||
      raw.operador ||
      ''
  )
    .trim()
    .toUpperCase();

  const mapaRaw = raw.mapaCorporal && typeof raw.mapaCorporal === 'object' ? raw.mapaCorporal : {};
  const rawHallazgos = Array.isArray(mapaRaw.hallazgos) ? mapaRaw.hallazgos : [];
  const validTipoKeys = new Set(MED_MAPA_CORPORAL_TIPOS.map((t) => t.key));
  const hallazgosCorporal = rawHallazgos
    .filter((h) => h && typeof h === 'object')
    .map((h, idx) => {
      const vistaClean =
        String(h.vista || 'FRONTAL').trim().toUpperCase() === 'POSTERIOR' ? 'POSTERIOR' : 'FRONTAL';
      const rawTipo = String(h.tipo || 'DOLOR').trim().toUpperCase();
      const tipoClean = validTipoKeys.has(rawTipo) ? rawTipo : 'OTRO';
      const numX = Number(h.xPct);
      const numY = Number(h.yPct);
      const xPct = Number.isFinite(numX) ? Math.min(100, Math.max(0, Number(numX.toFixed(2)))) : 50;
      const yPct = Number.isFinite(numY) ? Math.min(100, Math.max(0, Number(numY.toFixed(2)))) : 50;
      return {
        id: String(h.id || `les_${nowMs}_${idx}`).trim(),
        vista: vistaClean,
        tipo: tipoClean,
        zona: String(h.zona || '').trim().toUpperCase(),
        xPct,
        yPct,
        detalle: String(h.detalle || '').trim().toUpperCase(),
        timestamp: Number(h.timestamp || nowMs)
      };
    });
  const mapaCorporal = {
    activo: Boolean(mapaRaw.activo || hallazgosCorporal.length > 0),
    hallazgos: hallazgosCorporal
  };

  const rawHistMod = Array.isArray(raw.historialModificaciones) ? raw.historialModificaciones : [];
  const historialModificaciones = rawHistMod
    .filter((m) => m && typeof m === 'object')
    .map((m, idx) => {
      const mTs = Number(m.timestamp || nowMs);
      const dObj = new Date(mTs);
      const secPad = String(dObj.getSeconds()).padStart(2, '0');
      const fallbackFechaHora = `${formatEpochToDDMMYYYY(mTs)} ${getLocalTimeString(dObj)}:${secPad}`;
      const cambiosArr = Array.isArray(m.cambios)
        ? m.cambios.map((c) => String(c || '').trim()).filter(Boolean)
        : String(m.resumenCambios || '')
            .split('•')
            .map((c) => c.trim())
            .filter(Boolean);
      return {
        idModificacion: String(m.idModificacion || `MOD-${mTs}-${idx}`).trim(),
        timestamp: mTs,
        fechaHoraStr: String(m.fechaHoraStr || fallbackFechaHora).trim(),
        modificadoPor: String(m.modificadoPor || m.usuario || 'OPERADOR').trim().toUpperCase(),
        idRadial: String(m.idRadial || '').trim().toUpperCase(),
        motivo: String(m.motivo || '').trim().toUpperCase(),
        resumenCambios: String(m.resumenCambios || cambiosArr.join(' • ')).trim(),
        cambios: cambiosArr
      };
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  const historiaEvolucion = String(raw.historiaEvolucion || raw.observaciones || raw.observacionesClinicas || '').trim().toUpperCase();

  const procedimientos = Array.isArray(raw.procedimientos)
    ? raw.procedimientos.map((p) => String(p).trim().toUpperCase()).filter(Boolean)
    : String(raw.procedimientos || '')
        .split(',')
        .map((p) => p.trim().toUpperCase())
        .filter(Boolean);

  const rawPacFechaNac = String(pacRaw.fechaNacimiento || '').trim();
  const maskedPacFechaNac = rawPacFechaNac ? formatDateInputDDMMYYYY(rawPacFechaNac) : '';
  const computedPacAge = calculateAgeFromDDMMYYYY(maskedPacFechaNac);

  return {
    id: idAtencion,
    idFicha: idAtencion,
    idAtencion,
    idServicio,
    idDespacho: idServicio,
    clave: String(raw.clave || raw.claveServicio || raw.claveEmergencia || '').trim().toUpperCase(),
    claveEmergencia: String(raw.claveEmergencia || raw.clave || raw.claveServicio || '').trim().toUpperCase(),
    direccion: String(raw.direccion || raw.direccionIncidente || raw.lugar || '').trim().toUpperCase(),
    direccionIncidente: String(raw.direccionIncidente || raw.direccion || raw.lugar || '').trim().toUpperCase(),
    carro,
    unidadMovil: carro,
    compania,
    companiaPaciente: String(raw.companiaPaciente || compania || '').trim().toUpperCase(),
    timestamp: nowMs,
    tipoPaciente: String(raw.tipoPaciente ?? '').trim().toUpperCase(),
    idRegistroBombero: String(raw.idRegistroBombero || raw.idBomberoAccidentado || '').trim(),
    idBomberoAccidentado: String(raw.idBomberoAccidentado || raw.idRegistroBombero || '').trim(),
    nombrePaciente: nombrePac,
    documentoPaciente: rutPac,
    edadPaciente: computedPacAge ? computedPacAge.years : edadPac,
    sexoPaciente: sexoPac,
    alergiasConocidas: alergiasPac,
    paciente: {
      nombre: nombrePac,
      rut: rutPac,
      direccion: String(pacRaw.direccion || raw.direccionPaciente || '').trim().toUpperCase(),
      edad: computedPacAge ? computedPacAge.years : edadPac,
      edadDetalle: computedPacAge ? computedPacAge.formatted : String(pacRaw.edadDetalle || '').trim(),
      sexo: sexoPac,
      nacionalidad: String(pacRaw.nacionalidad ?? '').trim().toUpperCase(),
      prevision: String(pacRaw.prevision || pacRaw.previsionSalud || '').trim().toUpperCase(),
      telefono: sanitizeChileanPhone(pacRaw.telefono || ''),
      fechaNacimiento: maskedPacFechaNac,
      grupoSanguineo: String(pacRaw.grupoSanguineo || pacRaw.sangre || '').trim().toUpperCase(),
      alergias: alergiasPac,
      antecedentes: datosMedicos.otrosAntecedentes
    },
    datosMedicos,
    triage: triageCanon,
    triageStart: triageCanon,
    motivoConsulta,
    mecanismoLesion: String(raw.mecanismoLesion || tipoAccidente.otros.texto || '').trim().toUpperCase(),
    lugarSuceso,
    lugarSucesoOtro,
    tipoAccidente,
    viaAerea,
    ventilacion,
    circulacion,
    neurologico: pupilas,
    exposicionLesiones,
    glasgowOcular,
    glasgowVerbal,
    glasgowMotor,
    glasgowTotal: glasgowNum,
    evaluacionABCDE: {
      viaAerea,
      ventilacion,
      circulacion,
      glasgow: glasgowNum,
      pupilas,
      exposicionLesiones
    },
    escalaCincinnati,
    fc,
    fr,
    paSistolica,
    paDiastolica,
    pam,
    spo2,
    temperatura,
    glucemia: hgt,
    evaDolor: evaNum,
    signosVitales: {
      hora: horaVitales,
      fc,
      fr,
      paSistolica,
      paDiastolica,
      pam,
      spo2,
      temperatura,
      hgt,
      evaDolor: evaNum,
      timestamp: Number(summaryVital.timestamp || nowMs)
    },
    signosVitalesLista,
    procedimientos,
    procedimientosInvasivos,
    tratamientos,
    medicamentosAdministrados,
    estadoTraslado,
    centroAsistencialDestino: centroAsistencial,
    unidadTraslado: medioTraslado,
    medicoReceptor: responsableRecepcion,
    recibidoPorNombre,
    mapaCorporal,
    historialModificaciones,
    traslado615: {
      requiereTraslado,
      medioTraslado,
      centroAsistencial,
      responsableRecepcion,
      timestampEntrega: trRaw.timestampEntrega ? Number(trRaw.timestampEntrega) : null
    },
    evaluador: evaluadorNombre,
    atendidoPor: {
      idRadial: String(atPorRaw.idRadial || raw.operadorRadial || '').trim().toUpperCase(),
      nombre: evaluadorNombre
    },
    firmas: {
      visadoDepMed: String(firmasRaw.visadoDepMed || '').trim().toUpperCase(),
      quienRealizoParte: String(firmasRaw.quienRealizoParte || evaluadorNombre).trim().toUpperCase(),
      obacNombre: String(firmasRaw.obacNombre || raw.obacNombre || '').trim().toUpperCase(),
      obacIdRegistro: String(firmasRaw.obacIdRegistro || '').trim(),
      obacIdRadial: String(firmasRaw.obacIdRadial || '').trim().toUpperCase(),
      firmadoPorObacAt: firmasRaw.firmadoPorObacAt ? Number(firmasRaw.firmadoPorObacAt) : null
    },
    historiaEvolucion,
    observaciones: historiaEvolucion,
    observacionesClinicas: historiaEvolucion,
    _metaTimestamp: Math.max(nowMs, Number(raw._metaTimestamp || 0))
  };
}

/**
 * Normaliza en modo Dual-Read una Hoja de Atención de Unidad de Rescate
 * almacenada exclusivamente en `despachos/{idServicio}/atencion_rescate/{idAtencion}`.
 */
export function normalizePatientCareDoc(docId, raw = {}, fallbackIdServicio = '') {
  if (!raw || typeof raw !== 'object') return null;
  const canonical = buildCanonicalPatientCareDoc({
    ...raw,
    idServicio: raw.idServicio || raw.idDespacho || fallbackIdServicio || '',
    idAtencion: raw.idAtencion || raw.idFicha || raw.id || docId
  });
  return {
    ...canonical,
    fechaStr: formatEpochToDDMMYYYY(canonical.timestamp),
    horaStr: formatEpochToHHMM(canonical.timestamp)
  };
}

/**
 * Compara dos instantáneas de una Hoja de Atención de Paciente y devuelve el listado legible
 * de todos los campos modificados (`antes -> después`) para el registro de auditoría clínica.
 */
export function computePatientCareModificationDiff(prevRaw = {}, nextRaw = {}) {
  const prev = buildCanonicalPatientCareDoc(prevRaw || {});
  const next = buildCanonicalPatientCareDoc(nextRaw || {});
  const changes = [];

  const fmtVal = (v) => {
    if (v === null || v === undefined || v === '') return 'VACÍO';
    const s = String(v).trim();
    if (!s) return 'VACÍO';
    return s.length > 48 ? `${s.slice(0, 45)}...` : s;
  };

  const diffField = (label, a, b) => {
    const cleanA = String(a ?? '').trim().toUpperCase();
    const cleanB = String(b ?? '').trim().toUpperCase();
    if (cleanA !== cleanB) {
      changes.push(`${label}: "${fmtVal(cleanA)}" → "${fmtVal(cleanB)}"`);
    }
  };

  diffField('UNIDAD / CARRO', prev.carro, next.carro);
  diffField('CLAVE SERVICIO', prev.clave, next.clave);

  // Paciente
  diffField('NOMBRE PACIENTE', prev.paciente?.nombre, next.paciente?.nombre);
  diffField('RUT PACIENTE', prev.paciente?.rut, next.paciente?.rut);
  diffField('FECHA NACIMIENTO', prev.paciente?.fechaNacimiento, next.paciente?.fechaNacimiento);
  diffField('DIRECCIÓN PACIENTE', prev.paciente?.direccion, next.paciente?.direccion);
  diffField('NACIONALIDAD', prev.paciente?.nacionalidad, next.paciente?.nacionalidad);
  diffField('PREVISIÓN', prev.paciente?.prevision, next.paciente?.prevision);
  diffField('TELÉFONO PACIENTE', prev.paciente?.telefono, next.paciente?.telefono);
  diffField('GRUPO SANGUÍNEO', prev.paciente?.grupoSanguineo, next.paciente?.grupoSanguineo);
  diffField('ALERGIAS', prev.paciente?.alergias, next.paciente?.alergias);

  // Datos Médicos
  diffField('DIAGNÓSTICO', prev.datosMedicos?.diagnostico, next.datosMedicos?.diagnostico);
  const morbPrev = MED_ANTECEDENTES_MORBIDOS_PACIENTE.filter((m) => prev.datosMedicos?.antecedentesMorbidos?.[m.key])
    .map((m) => m.label)
    .join(', ');
  const morbNext = MED_ANTECEDENTES_MORBIDOS_PACIENTE.filter((m) => next.datosMedicos?.antecedentesMorbidos?.[m.key])
    .map((m) => m.label)
    .join(', ');
  diffField('ANTECEDENTES MÓRBIDOS', morbPrev, morbNext);
  diffField('OTROS ANTECEDENTES', prev.datosMedicos?.otrosAntecedentes, next.datosMedicos?.otrosAntecedentes);
  diffField('ESTADO ETÍLICO', prev.datosMedicos?.estadoEtilico, next.datosMedicos?.estadoEtilico);
  diffField(
    'EMBARAZO',
    prev.datosMedicos?.embarazo?.aplica === 'SI'
      ? `SÍ (${prev.datosMedicos?.embarazo?.meses || '?'}M)`
      : 'NO',
    next.datosMedicos?.embarazo?.aplica === 'SI'
      ? `SÍ (${next.datosMedicos?.embarazo?.meses || '?'}M)`
      : 'NO'
  );
  diffField('OBSERVACIÓN MÉDICA', prev.datosMedicos?.observacion, next.datosMedicos?.observacion);

  // Mapa Corporal
  const fmtHallazgos = (doc) =>
    (doc.mapaCorporal?.hallazgos || [])
      .map(
        (h) =>
          `${h.tipo} EN ${h.zona || 'CUERPO'} (${h.vista})${h.detalle ? ` [${h.detalle}]` : ''}`
      )
      .join('; ');
  diffField('MAPA CORPORAL', fmtHallazgos(prev), fmtHallazgos(next));

  // Procedimientos Invasivos, Tratamientos e Insumos
  const invSummary = (inv = {}) =>
    [
      inv.vvp1?.activo === 'SI' ? `VVP#1(${inv.vvp1.numero || '-'}/${inv.vvp1.lugar || '-'})` : '',
      inv.vvp2?.activo === 'SI' ? `VVP#2(${inv.vvp2.numero || '-'}/${inv.vvp2.lugar || '-'})` : '',
      inv.sondaFoley?.activo === 'SI' ? `FOLEY(${inv.sondaFoley.numero || '-'})` : '',
      inv.sng?.activo === 'SI' ? `SNG(${inv.sng.numero || '-'})` : '',
      inv.oxigenoterapia?.activo === 'SI' ? `O2(${inv.oxigenoterapia.fio2 || '-'})` : ''
    ]
      .filter(Boolean)
      .join(', ');
  diffField('PROCEDIMIENTOS INVASIVOS', invSummary(prev.procedimientosInvasivos), invSummary(next.procedimientosInvasivos));
  diffField('INSUMOS UTILIZADOS', prev.procedimientosInvasivos?.insumosUtilizados, next.procedimientosInvasivos?.insumosUtilizados);

  const tratSummary = (list = []) =>
    list.map((t) => [t.medicamento, t.dosis, t.horario].filter(Boolean).join(' ')).join('; ');
  diffField('TRATAMIENTO / MEDICAMENTOS', tratSummary(prev.tratamientos), tratSummary(next.tratamientos));

  // Lugar de Suceso y Mecanismo / Trauma
  diffField(
    'LUGAR DE SUCESO',
    prev.lugarSuceso === 'OTRO' ? `OTRO (${prev.lugarSucesoOtro || ''})` : prev.lugarSuceso,
    next.lugarSuceso === 'OTRO' ? `OTRO (${next.lugarSucesoOtro || ''})` : next.lugarSuceso
  );

  const accJsonPrev = JSON.stringify(prev.tipoAccidente || {});
  const accJsonNext = JSON.stringify(next.tipoAccidente || {});
  if (accJsonPrev !== accJsonNext) {
    changes.push('TIPO DE ACCIDENTE / TRAUMA: SELECCIÓN ACTUALIZADA');
  }

  // Signos Vitales
  const fmtVitalRow = (v = {}) =>
    [
      v.hora || '',
      v.fc ? `FC:${v.fc}` : '',
      v.fr ? `FR:${v.fr}` : '',
      v.paSistolica || v.paDiastolica ? `PA:${v.paSistolica || '-'}/${v.paDiastolica || '-'}` : '',
      v.pam ? `PAM:${v.pam}` : '',
      v.spo2 ? `SPO2:${v.spo2}%` : '',
      v.temperatura ? `T:${v.temperatura}` : '',
      v.hgt ? `HGT:${v.hgt}` : '',
      v.evaDolor !== null && v.evaDolor !== undefined ? `EVA:${v.evaDolor}` : ''
    ]
      .filter(Boolean)
      .join(' ');
  const prevVitals = (prev.signosVitalesLista || []).map(fmtVitalRow).filter(Boolean);
  const nextVitals = (next.signosVitalesLista || []).map(fmtVitalRow).filter(Boolean);
  if (prevVitals.join(' | ') !== nextVitals.join(' | ')) {
    if (nextVitals.length !== prevVitals.length) {
      changes.push(
        `SIGNOS VITALES: ${prevVitals.length} → ${nextVitals.length} CONTROLES (${nextVitals[nextVitals.length - 1] || 'VACÍO'})`
      );
    } else {
      changes.push(`SIGNOS VITALES ACTUALIZADOS (${nextVitals[nextVitals.length - 1] || 'VACÍO'})`);
    }
  }

  // Escalas Neurológicas
  diffField(
    'ESCALA GLASGOW',
    prev.glasgowTotal ? `${prev.glasgowTotal}/15 (O:${prev.glasgowOcular} V:${prev.glasgowVerbal} M:${prev.glasgowMotor})` : '',
    next.glasgowTotal ? `${next.glasgowTotal}/15 (O:${next.glasgowOcular} V:${next.glasgowVerbal} M:${next.glasgowMotor})` : ''
  );
  diffField(
    'ESCALA CINCINNATI',
    prev.escalaCincinnati?.puntaje !== null && prev.escalaCincinnati?.puntaje !== undefined
      ? `${prev.escalaCincinnati.codigo || '0/3'} ${prev.escalaCincinnati.tiempoTranscurrido || ''}`.trim()
      : '',
    next.escalaCincinnati?.puntaje !== null && next.escalaCincinnati?.puntaje !== undefined
      ? `${next.escalaCincinnati.codigo || '0/3'} ${next.escalaCincinnati.tiempoTranscurrido || ''}`.trim()
      : ''
  );

  // Evolución Clínica, Persona que Recibe al Paciente y Responsable del Parte
  diffField('HISTORIA / EVOLUCIÓN CLÍNICA', prev.historiaEvolucion, next.historiaEvolucion);
  diffField('RECIBIDO POR', prev.recibidoPorNombre, next.recibidoPorNombre);
  diffField('RESPONSABLE DEL PARTE', prev.firmas?.quienRealizoParte, next.firmas?.quienRealizoParte);

  return changes;
}

/**
 * Construye un registro canónico de Monitoreo / Rehabilitación Táctica de Bombero
 * en `personal/{idRegistro}/controles_salud/{idControl}`.
 */
export function buildCanonicalRehabCheckDoc(raw = {}) {
  const nowMs = Number(raw.timestamp || Date.now());
  const idControl = String(raw.idControl || raw.id || `CTRL-${nowMs}`).trim();
  const idBombero = String(raw.idRegistro || raw.idBombero || '').trim();
  const faseControl = String(raw.faseControl || raw.contexto || '').trim().toUpperCase();
  const condicionSalida = String(raw.condicionSalida || raw.estadoRehab || '').trim().toUpperCase();
  const hidratacion = String(raw.hidratacionAdministrada || raw.hidratacion || '').trim().toUpperCase();
  const cohb = Number(raw.cohb ?? raw.carboxihemoglobina ?? 0) || null;
  const glucemia = Number(raw.glucemia ?? raw.hgt ?? 0) || null;

  return {
    id: idControl,
    idControl,
    idRegistro: idBombero,
    idBombero,
    nombreBombero: String(raw.nombreBombero || '').trim().toUpperCase(),
    idRadial: String(raw.idRadial || '').trim().toUpperCase(),
    compania: String(raw.compania || '1').trim().toUpperCase(),
    idServicio: String(raw.idServicio || raw.idDespacho || '').trim(),
    idDespacho: String(raw.idDespacho || raw.idServicio || '').trim(),
    contexto: faseControl,
    faseControl,
    paSistolica: Number(raw.paSistolica ?? 0) || null,
    paDiastolica: Number(raw.paDiastolica ?? 0) || null,
    pam:
      Number(raw.pam ?? raw.paMedia ?? 0) ||
      calculateMeanArterialPressure(raw.paSistolica, raw.paDiastolica) ||
      null,
    fc: Number(raw.fc ?? 0) || null,
    fr: Number(raw.fr ?? 0) || null,
    spo2: Number(raw.spo2 ?? 0) || null,
    temperatura: Number(raw.temperatura ?? 0) || null,
    hgt: glucemia,
    glucemia,
    carboxihemoglobina: cohb,
    cohb,
    nivelFatiga:
      raw.nivelFatiga !== undefined && raw.nivelFatiga !== null && raw.nivelFatiga !== ''
        ? Number(raw.nivelFatiga) || null
        : null,
    minutosExposicionScba:
      raw.minutosExposicionScba !== undefined &&
      raw.minutosExposicionScba !== null &&
      raw.minutosExposicionScba !== ''
        ? Number(raw.minutosExposicionScba) || 0
        : null,
    hidratacion,
    hidratacionAdministrada: hidratacion,
    estadoRehab: condicionSalida,
    condicionSalida,
    observaciones: String(raw.observaciones || '').trim().toUpperCase(),
    evaluador: String(raw.evaluador || '').trim().toUpperCase(),
    timestamp: nowMs,
    _metaTimestamp: nowMs
  };
}

export function normalizeRehabCheckDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const canonical = buildCanonicalRehabCheckDoc({
    ...raw,
    idControl: raw.idControl || raw.id || docId
  });
  return {
    ...canonical,
    fechaStr: formatEpochToDDMMYYYY(canonical.timestamp),
    horaStr: formatEpochToHHMM(canonical.timestamp)
  };
}

// ============================================================================
// 10. REGLAS CANÓNICAS DE LOGIN UNIFICADO Y AUTORIDAD DE COMANDANTE (ID RADIAL 1)
// ============================================================================

/**
 * Regla Canónica del Ecosistema SENTINEL V3:
 * Si el usuario al que se anexa tiene `idRadial === "1"`, significa canónicamente
 * que es el Comandante del Cuerpo de Bomberos.
 */
export function isCanonicalCommander(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return false;
  const rad = String(personDoc.idRadial ?? '').trim().toUpperCase();
  return rad === '1';
}

/**
 * Evalúa si un registro de `personal/{idRegistro}` posee habilitado `modoAdmin: true`
 * (compatible con booleano `true`, string `"True"`/`"true"`/`"verdadero"`/`"SI"` o numérico `1`).
 */
export function hasAdminModeFlag(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return false;
  const rawVal =
    personDoc.modoAdmin ??
    personDoc.ModoAdmin ??
    personDoc['modo admin'] ??
    personDoc.modoadmin;
  if (rawVal === undefined || rawVal === null || rawVal === false || rawVal === 0) return false;
  if (rawVal === true || rawVal === 1) return true;
  const str = String(rawVal).trim().toLowerCase();
  return str === 'true' || str === 'verdadero' || str === '1' || str === 'si' || str === 'sí' || str === 's';
}

/**
 * Evalúa si un registro de `personal/{idRegistro}` posee habilitado `personalMedico: true`
 * (`true` / `"true"` / `"verdadero"`). Si es `false`, `"falso"` o no existe, retorna `false`.
 */
export function hasMedicalStaffFlag(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return false;
  const rawVal =
    personDoc.personalMedico ??
    personDoc.personal_medico ??
    personDoc.PersonalMedico ??
    personDoc['personal medico'] ??
    personDoc['personal médico'] ??
    personDoc.personalmedico;
  if (rawVal === undefined || rawVal === null || rawVal === false || rawVal === 0) return false;
  if (rawVal === true) return true;
  const str = String(rawVal).trim().toLowerCase();
  return str === 'true' || str === 'verdadero';
}

/**
 * Evalúa si un bombero está autorizado para ingresar al sistema restringido de SENTINEL MED
 * (es Comandante `idRadial === "1"`, o posee `personalMedico: true` o `modoAdmin: true` en `personal/{idRegistro}`).
 */
export function hasMedSystemAccess(personDoc = {}) {
  return (
    isCanonicalCommander(personDoc) ||
    hasMedicalStaffFlag(personDoc) ||
    hasAdminModeFlag(personDoc)
  );
}

/**
 * Evalúa si un registro de `personal/{idRegistro}` posee habilitado `accesoSci: true`
 * (`true` / `"true"` / `"verdadero"` / `"1"`).
 */
export function hasSciAccessFlag(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return false;
  const rawVal =
    personDoc.accesoSci ??
    personDoc.acceso_sci ??
    personDoc.AccesoSci ??
    personDoc.autorizadoSci;
  if (rawVal === undefined || rawVal === null || rawVal === false || rawVal === 0) return false;
  if (rawVal === true || rawVal === 1) return true;
  const str = String(rawVal).trim().toLowerCase();
  return str === 'true' || str === 'verdadero' || str === '1';
}

/**
 * Evalúa si un bombero está autorizado para abrir el Puesto de Comando Táctico `SENTINEL SCI` desde `SENTINEL ONE` o tablet SCI
 * (Comandante `idRadial === "1"`, Ayudante General `idRadial === "24"` / Acceso Total, `modoAdmin: true` o `accesoSci: true`).
 */
export function hasSciSystemAccess(personDoc = {}) {
  return (
    isCanonicalCommander(personDoc) ||
    hasAdminModeFlag(personDoc) ||
    isCoreFullAccessUser(personDoc) ||
    hasSciAccessFlag(personDoc)
  );
}

/**
 * Evalúa si un bombero posee todas las facultades operativas del Comandante en la app
 * (`idRadial === "1"` o `modoAdmin: true` en `personal/{idRegistro}`).
 * Nota: `verifyCommanderAuthorization` para autorizar dispositivos mantiene estricto `idRadial === "1"`.
 */
export function hasCommanderPrivileges(personDoc = {}) {
  return isCanonicalCommander(personDoc) || hasAdminModeFlag(personDoc);
}

/**
 * Estados oficiales del flujo de visación en 2 niveles (Capitanía -> Comandancia)
 * aplicable a Servicios / Bitácora (`bitacora/{idSalida}`) y Listas de Asistencia (`asistencia/{idLista}`).
 */
export const CORE_REVIEW_STATES = {
  PENDIENTE_CAPITANIA: 'PENDIENTE_CAPITANIA',
  PENDIENTE_COMANDANCIA: 'PENDIENTE_COMANDANCIA',
  OBSERVADO: 'OBSERVADO',
  APROBADO: 'APROBADO',
};

/**
 * Fecha oficial de entrada en vigencia automática de la doble aprobación obligatoria
 * (Capitanía -> Comandancia) para Listas de Asistencia en SENTINEL CORE:
 * 1 de enero de 2027 a las 00:00:00 (hora local).
 * Antes de esta fecha, Comandancia puede revisar, editar y aprobar directamente cualquier lista.
 */
export const CORE_ATTENDANCE_DOUBLE_APPROVAL_START_EPOCH_MS = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();

export function isAttendanceDoubleApprovalEnforced(nowEpochMs = Date.now()) {
  const ts = Number(nowEpochMs);
  const effectiveNow = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
  return effectiveNow >= CORE_ATTENDANCE_DOUBLE_APPROVAL_START_EPOCH_MS;
}

/**
 * Normaliza en modo Dual-Read el estado de visación de un Servicio (`bitacora`) o Lista (`asistencia`).
 */
export function normalizeCoreReviewState(raw = {}) {
  if (!raw || typeof raw !== 'object') return CORE_REVIEW_STATES.PENDIENTE_CAPITANIA;
  const explicit = String(raw.estadoRevision || '').trim().toUpperCase();
  if (
    explicit === CORE_REVIEW_STATES.PENDIENTE_CAPITANIA ||
    explicit === CORE_REVIEW_STATES.PENDIENTE_COMANDANCIA ||
    explicit === CORE_REVIEW_STATES.OBSERVADO ||
    explicit === CORE_REVIEW_STATES.APROBADO
  ) {
    return explicit;
  }
  const hasCmdApproval =
    String(raw.aprobadoComandanciaPor || raw.aprobadoPor || raw.aprobadaPor || '').trim() !== '';
  if (hasCmdApproval) return CORE_REVIEW_STATES.APROBADO;

  const hasObs = String(raw.observacionComandancia || raw.observadoPor || '').trim() !== '';
  const obsTs = Number(raw.observadoAt || 0);
  const capTs = Number(raw.aprobadoCapitaniaAt || 0);
  if (hasObs && (!capTs || obsTs >= capTs)) {
    return CORE_REVIEW_STATES.OBSERVADO;
  }

  const hasCapApproval = String(raw.aprobadoCapitaniaPor || '').trim() !== '';
  if (hasCapApproval) return CORE_REVIEW_STATES.PENDIENTE_COMANDANCIA;

  return CORE_REVIEW_STATES.PENDIENTE_CAPITANIA;
}

/**
 * Catálogo canónico de las 11 pestañas de SENTINEL CORE.
 */
export const CORE_ALL_TAB_IDS = [
  'dashboard',
  'personal',
  'asistencia',
  'vehiculos',
  'sos',
  'accesos',
  'bitacora',
  'despachos',
  'informes',
  'victimas',
  'alertas',
  'radio',
];

export const CORE_CAPITANIA_DEFAULT_TABS = ['bitacora', 'asistencia'];

/**
 * Evalúa si un registro corresponde al Comandante (`idRadial === "1"`) o al Ayudante General (`idRadial === "24"`),
 * quienes poseen Acceso Total fijo en SENTINEL CORE y son los únicos autorizados para gestionar `Permisos`
 * y modificar registros ya aprobados definitivamente.
 */
export function isCoreFullAccessUser(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return false;
  const rad = String(personDoc.idRadial ?? '').trim().toUpperCase();
  return rad === '1' || rad === '24';
}

/**
 * Infiere el alcance jurisdiccional en SENTINEL CORE (`"COMANDANCIA"` vs `"CAPITANIA"`).
 */
export function inferDefaultCoreScope(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return 'CAPITANIA';
  if (isCoreFullAccessUser(personDoc) || hasAdminModeFlag(personDoc)) return 'COMANDANCIA';
  const explicit = String(personDoc.alcanceCore || '').trim().toUpperCase();
  if (explicit === 'COMANDANCIA' || explicit === 'CAPITANIA') return explicit;
  const cargo = String(personDoc.cargo || '').trim().toUpperCase();
  if (
    cargo.includes('COMANDAN') ||
    cargo.includes('AYUDANTE GENERAL') ||
    cargo.includes('INSPECTOR') ||
    cargo.includes('SUPERINTEND')
  ) {
    return 'COMANDANCIA';
  }
  return 'CAPITANIA';
}

/**
 * Resuelve de forma unificada los permisos efectivos de un usuario para SENTINEL CORE:
 * `{ hasCoreAccess, isFullAccess, canManageCorePermissions, alcanceCore, compania, allowedTabs }`.
 */
export function resolveCoreUserPermissions(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') {
    return {
      hasCoreAccess: false,
      isFullAccess: false,
      canManageCorePermissions: false,
      alcanceCore: 'CAPITANIA',
      compania: 1,
      allowedTabs: [],
    };
  }

  const compania = parseInt(String(personDoc.compania ?? 1).replace(/\D/g, ''), 10) || 1;
  if (isCoreFullAccessUser(personDoc) || hasAdminModeFlag(personDoc)) {
    return {
      hasCoreAccess: true,
      isFullAccess: true,
      canManageCorePermissions: true,
      alcanceCore: 'COMANDANCIA',
      compania,
      allowedTabs: [...CORE_ALL_TAB_IDS],
    };
  }

  const parseBoolFlag = (v) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v === 1;
    const s = String(v).trim().toUpperCase();
    if (['1', 'SI', 'SÍ', 'S', 'TRUE', 'VERDADERO'].includes(s)) return true;
    if (['0', 'NO', 'N', 'FALSE', 'FALSO'].includes(s)) return false;
    return null;
  };

  const explicitAcceso = parseBoolFlag(personDoc.accesoCore);
  const legacyAcceso = parseBoolFlag(personDoc.autorizadoAdmin);
  const cargoUp = String(personDoc.cargo || '').trim().toUpperCase();
  const implicitCommander = explicitAcceso === null && legacyAcceso === null && cargoUp.includes('COMANDAN');
  const rawAccessFlag = explicitAcceso !== null ? explicitAcceso : (legacyAcceso !== null ? legacyAcceso : implicitCommander);

  const alcanceCore = inferDefaultCoreScope(personDoc);

  const hasExplicitPestanas = Array.isArray(personDoc.pestanasCore);
  const rawTabsSource = hasExplicitPestanas ? personDoc.pestanasCore : personDoc.modulosComandancia;
  let parsedTabs = [];
  if (Array.isArray(rawTabsSource)) {
    parsedTabs = rawTabsSource.map((t) => String(t || '').trim().toLowerCase()).filter((t) => CORE_ALL_TAB_IDS.includes(t));
  } else if (typeof rawTabsSource === 'string' && rawTabsSource.trim() !== '') {
    parsedTabs = rawTabsSource
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter((t) => CORE_ALL_TAB_IDS.includes(t));
  }

  let allowedTabs = parsedTabs;
  const legacy9 = ['dashboard', 'personal', 'asistencia', 'vehiculos', 'accesos', 'bitacora', 'despachos', 'victimas', 'alertas'];
  if (alcanceCore === 'COMANDANCIA' && legacy9.every((m) => allowedTabs.includes(m))) {
    if (!allowedTabs.includes('sos')) allowedTabs = [...allowedTabs, 'sos'];
    if (!allowedTabs.includes('radio')) allowedTabs = [...allowedTabs, 'radio'];
    if (!allowedTabs.includes('informes')) allowedTabs = [...allowedTabs, 'informes'];
  }
  if (!hasExplicitPestanas) {
    if (allowedTabs.length === 0 && rawAccessFlag) {
      allowedTabs = alcanceCore === 'CAPITANIA' ? [...CORE_CAPITANIA_DEFAULT_TABS] : [...CORE_ALL_TAB_IDS];
    }
  }

  // En Capitanía nunca corresponden las pestañas Despachos, Informe Institucional ni Radio CAD (exclusivas de Comandancia)
  if (alcanceCore === 'CAPITANIA') {
    allowedTabs = allowedTabs.filter((t) => t !== 'despachos' && t !== 'radio' && t !== 'informes');
  }

  const hasCoreAccess = Boolean(rawAccessFlag && allowedTabs.length > 0);

  return {
    hasCoreAccess,
    isFullAccess: false,
    canManageCorePermissions: false,
    alcanceCore,
    compania,
    allowedTabs: hasCoreAccess ? allowedTabs : [],
  };
}

/**
 * Formatea el título institucional canónico para la tarjeta de Login unificada
 * (ej: "Chépica" -> "CUERPO DE BOMBEROS DE CHÉPICA").
 */
export function formatCanonicalInstitutionTitle(rawName = '') {
  if (!rawName) return 'CUERPO DE BOMBEROS';
  const name = String(rawName).trim();
  const clean = name
    .replace(/^cuerpo\s+de\s+bomberos\s+de\s+/i, '')
    .replace(/^cuerpo\s+de\s+bomberos\s+/i, '')
    .replace(/^cb\s+de\s+/i, '')
    .replace(/^cb\s+/i, '')
    .trim();
  if (!clean) return 'CUERPO DE BOMBEROS';
  return `CUERPO DE BOMBEROS DE ${clean.toUpperCase()}`;
}

/**
 * Formatea la etiqueta de compañía para selectores y badges (ej: 1 -> "1ª Compañía").
 */
export function formatCompanyLabel(compId, customName = '') {
  if (customName && String(customName).trim()) {
    return String(customName).trim();
  }
  const num = parseInt(String(compId || '1').replace(/\D/g, ''), 10) || 1;
  return `${num}ª Compañía`;
}

/**
 * Normaliza en modo Dual-Read un documento de `personal/{idRegistro}` (compatible con V2 y V3).
 */
export function normalizeFirefighterDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return {};
  const getVal = (...keys) => {
    for (const k of keys) {
      if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '') return raw[k];
    }
    return undefined;
  };

  const idRegistro = String(getVal('idRegistro', 'IDREGISTRO', 'id') ?? docId ?? '').trim();
  const idRadial = String(
    getVal('idRadial', 'IDRADIAL', 'IdRadial', 'codigoRadial', 'numeroRadial', 'radio', 'RADIO') ?? idRegistro
  )
    .trim()
    .toUpperCase();
  const nombreBombero = String(
    getVal('nombreBombero', 'NOMBREBOMBERO', 'nombreCompleto', 'nombre', 'NOMBRE') ||
      `${raw.nombres || ''} ${raw.apellidos || ''}`
  )
    .trim()
    .toUpperCase();
  const cargo = String(getVal('cargo', 'CARGO', 'Cargo', 'rango', 'RANGO') || 'VOLUNTARIO')
    .trim()
    .toUpperCase();

  let compania = parseInt(String(getVal('compania', 'COMPANIA', 'Compania', 'company') ?? '').replace(/\D/g, ''), 10);
  if (isNaN(compania) || compania <= 0) {
    const cargoMatch = cargo.match(/(\d+)\s*[°ªº]?\s*(?:C[IÍ]A|COMPA[ÑN][IÍ]A)/i);
    if (cargoMatch) {
      compania = parseInt(cargoMatch[1], 10) || 1;
    } else {
      compania = 1;
    }
  }

  const rawActivoVal = getVal('activo', 'ACTIVO', 'Activo');
  const rawActivoStr = String(rawActivoVal ?? 'SI').trim().toUpperCase();
  const isActivo =
    rawActivoVal === undefined ||
    rawActivoVal === null ||
    rawActivoVal === '' ||
    rawActivoVal === true ||
    rawActivoVal === 1 ||
    rawActivoStr === '1' ||
    rawActivoStr === 'SI' ||
    rawActivoStr === 'SÍ' ||
    rawActivoStr === 'S' ||
    rawActivoStr === 'TRUE' ||
    rawActivoStr === 'ACTIVO';

  const rawCondVal = getVal('conductor', 'CONDUCTOR', 'Conductor', 'esConductor', 'ESCONDUCTOR');
  const rawCondStr = String(rawCondVal ?? '').trim().toUpperCase();
  const isConductor =
    rawCondVal === true ||
    rawCondVal === 1 ||
    rawCondStr === '1' ||
    rawCondStr === 'SI' ||
    rawCondStr === 'SÍ' ||
    rawCondStr === 'S' ||
    rawCondStr === 'TRUE' ||
    cargo.includes('CONDUCTOR') ||
    cargo.includes('MAQUINISTA');

  // Lectura de estado 100% idéntica a `PersonalView.jsx` de `SENTINEL CAD` (línea 124)
  const rawState = String(getVal('estado', 'ESTADO', 'estadoBase', 'ESTADOBASE') || '0-9').trim().toUpperCase();
  const normalizedEstado =
    rawState === '1'
      ? '0-9'
      : rawState === '0'
      ? '0-8'
      : rawState;

  const rawEnServicio = getVal('enServicio', 'ENSERVICIO', 'EnServicio');

  return {
    ...raw,
    id: idRegistro,
    idRegistro,
    rut: String(raw.rut || '').trim(),
    idRadial,
    nombreBombero,
    foto: String(raw.foto || '').trim(),
    numeroRadio: String(raw.numeroRadio ?? raw.radio ?? '').trim(),
    radio: String(raw.radio ?? raw.numeroRadio ?? '').trim(),
    compania,
    cargo,
    ordenEnLista: Number(raw.ordenEnLista ?? raw.orden ?? 999) || 999,
    activo: isActivo,
    conductor: isConductor,
    isConductor,
    personalMedico: hasMedicalStaffFlag(raw),
    modoAdmin: hasAdminModeFlag(raw),
    accesoSci: hasSciAccessFlag(raw),
    ...(raw.accesoCore !== undefined ? { accesoCore: Boolean(raw.accesoCore) } : {}),
    ...(raw.alcanceCore !== undefined ? { alcanceCore: String(raw.alcanceCore || '').trim().toUpperCase() === 'COMANDANCIA' ? 'COMANDANCIA' : 'CAPITANIA' } : {}),
    ...(Array.isArray(raw.pestanasCore) ? { pestanasCore: raw.pestanasCore.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean) } : {}),
    estado: normalizedEstado,
    enServicio: String(rawEnServicio ?? '0').trim(),
    contrasena: String(raw.contrasena ?? raw.password ?? '').trim(),
    _metaTimestamp: Number(raw._metaTimestamp || 0)
  };
}

/**
 * Normaliza en modo Dual-Read un documento de `despachos/{idServicio}` (compatible con V2 y V3).
 */
export function normalizeDispatchDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return {};
  const idServicio = String(raw.idServicio || raw.id || docId || '').trim();
  const rawClave = String(raw.clave || raw.key || '').trim();
  const claveApoyo = extractSupport1012SubKey(rawClave, raw.claveApoyo || raw.supportKey || '');
  const clave = /^10-12(?:\s*[xX]\s*.+)?$/i.test(rawClave)
    ? formatSupport1012Key(claveApoyo)
    : rawClave.toUpperCase();
  const subclave = String(raw.subclave || raw.evento || '').trim();
  const direccion = String(raw.direccion || raw.lugar || raw.location || '').trim().toUpperCase();
  const ts = parseToEpochMs(
    raw.createdAt ?? raw.timestamp ?? raw.h67,
    raw.horaDespacho ?? raw.hora,
    raw.fechaDespacho ?? raw.fecha
  ) || Date.now();

  let vehiculo = String(raw.vehiculo || raw.idCarro || '').trim().toUpperCase();
  if (!vehiculo && raw.unidades && typeof raw.unidades === 'object' && !Array.isArray(raw.unidades)) {
    vehiculo = Object.keys(raw.unidades).join(', ');
  } else if (!vehiculo && Array.isArray(raw.unidades)) {
    vehiculo = raw.unidades.map((u) => (typeof u === 'string' ? u : u?.name || u?.carro || '')).filter(Boolean).join(', ');
  }

  return {
    ...raw,
    id: idServicio,
    idServicio,
    clave,
    claveApoyo,
    subclave,
    evento: String(raw.evento || subclave || clave).trim(),
    direccion,
    lugar: direccion,
    vehiculo,
    timestamp: ts,
    fechaDespacho: formatEpochToDDMMYYYY(ts) || String(raw.fechaDespacho || raw.fecha || '').trim(),
    horaDespacho: formatEpochToHHMM(ts) || String(raw.horaDespacho || raw.hora || '').trim(),
    obac: raw.obac || '',
    idLista: String(raw.idLista || '').trim(),
    idListaPrincipal: String(raw.idListaPrincipal || '').trim(),
    estado: String(raw.estado || 'activa').trim(),
    unidades: (raw.unidades && typeof raw.unidades === 'object') ? raw.unidades : {},
    geo: raw.geo || (raw.coords ? { lat: Number(raw.coords.lat), lng: Number(raw.coords.lng) } : null),
    alertanteGeo: raw.alertanteGeo || raw.alertante?.geo || raw.geolocalizacionAlertante || null,
    visibleMovil: raw.visibleMovil !== false,
    _metaTimestamp: Number(raw._metaTimestamp || 0),
    _fieldTimestamps: (raw._fieldTimestamps && typeof raw._fieldTimestamps === 'object') ? raw._fieldTimestamps : {}
  };
}

/**
 * Configuración canónica del flujo de Anexado de Licencia, Autorización de Comandante (idRadial == "1")
 * y comportamiento posterior por cada uno de los 8 módulos del ecosistema SENTINEL V3 (sin HWID).
 */
export const SENTINEL_UNIFIED_AUTH_MODES = {
  CAD: {
    moduleId: 'CAD',
    requiresCommanderAuth: true,
    postAuthMode: 'OPERATOR_LOGIN',
    subtitle: 'CENTRAL DE ALARMAS Y DESPACHOS',
    logoFile: '/sentinel_cad_logo.png'
  },
  CORE: {
    moduleId: 'CORE',
    requiresCommanderAuth: true,
    postAuthMode: 'OPERATOR_LOGIN',
    subtitle: 'CONTROL OPERATIVO Y COMANDANCIA',
    logoFile: '/sentinel_core_logo.png'
  },
  MED: {
    moduleId: 'MED',
    requiresCommanderAuth: true,
    postAuthMode: 'PUBLIC_RESCUE_OBAC_SIGN',
    subtitle: 'DEPARTAMENTO MÉDICO',
    logoFile: '/SENTINEL MED.png'
  },
  SCI: {
    moduleId: 'SCI',
    requiresCommanderAuth: true,
    postAuthMode: 'OPERATOR_LOGIN',
    subtitle: 'SISTEMA DE COMANDO DE INCIDENTES',
    logoFile: '/sentinel_sci_logo.png'
  },
  LINK: {
    moduleId: 'LINK',
    requiresCommanderAuth: true,
    postAuthMode: 'OPERATOR_LOGIN',
    subtitle: 'ENLACE TELEFÓNICO Y ACCESO CENTRAL',
    logoFile: '/sentinel_link_logo.png'
  },
  NAV: {
    moduleId: 'NAV',
    requiresCommanderAuth: true,
    postAuthMode: 'LOCK_SINGLE_VEHICLE',
    subtitle: 'NAVEGADOR TÁCTICO VEHICULAR',
    logoFile: '/sentinel_nav_logo.png'
  },
  ONE: {
    moduleId: 'ONE',
    requiresCommanderAuth: false,
    postAuthMode: 'FIREFIGHTER_LOGIN',
    subtitle: 'APLICACIÓN OPERATIVA PERSONAL',
    logoFile: '/sentinel_one_logo.png'
  },
  CREW: {
    moduleId: 'CREW',
    requiresCommanderAuth: true,
    postAuthMode: 'DIRECT_ATTENDANCE_OBAC_SIGN',
    subtitle: 'CONTROL Y REGISTRO DE ASISTENCIA',
    logoFile: '/sentinel_crew_logo.png'
  },
  SOS: {
    moduleId: 'SOS',
    requiresCommanderAuth: false,
    postAuthMode: 'COMMUNITY_USER_LOGIN',
    subtitle: 'RED COMUNITARIA DE EMERGENCIAS',
    logoFile: './SENTINEL SOS.png'
  }
};

/**
 * Busca y valida un bombero/usuario en la colección `personal` por `idRegistro`, `idRadial` o `rut`,
 * comprobando su `contrasena` (o validación positiva previa en Firebase Auth) y estado `activo`.
 */
export function matchPersonnelCredentials(
  personnelList = [],
  username = '',
  password = '',
  optionsOrFirebaseAuthConfirmed = false
) {
  const u = String(username || '').trim();
  const p = String(password || '').trim();
  if (!u || !p) {
    return { matched: false, user: null, error: 'Complete todos los campos' };
  }

  const isObjOpts =
    optionsOrFirebaseAuthConfirmed && typeof optionsOrFirebaseAuthConfirmed === 'object';
  const firebaseAuthConfirmed = isObjOpts
    ? Boolean(optionsOrFirebaseAuthConfirmed.firebaseAuthConfirmed)
    : Boolean(optionsOrFirebaseAuthConfirmed);
  const allowRadialFallback = isObjOpts
    ? optionsOrFirebaseAuthConfirmed.allowRadialFallback !== false
    : true;

  const list = Array.isArray(personnelList) ? personnelList : [];
  const uLower = u.toLowerCase();
  const uCleanRut = u.replace(/[^0-9kK]/g, '').toLowerCase();

  const matchesIdRegistro = (x) => {
    if (!x || typeof x !== 'object') return false;
    const idReg = String(x.idRegistro ?? x.id ?? '').trim().toLowerCase();
    return Boolean(idReg && idReg === uLower);
  };

  const matchesFallbackIdentity = (x) => {
    if (!x || typeof x !== 'object') return false;
    const idRad = String(x.idRadial ?? '').trim().toLowerCase();
    const rutClean = String(x.rut ?? '').replace(/[^0-9kK]/g, '').toLowerCase();
    return (
      (allowRadialFallback && idRad && idRad === uLower) ||
      (uCleanRut && rutClean && rutClean === uCleanRut)
    );
  };

  // Prioridad absoluta a idRegistro (Ley #10: el "Usuario" es su idRegistro)
  let found = list.find(
    (x) => matchesIdRegistro(x) && String(x.contrasena ?? x.password ?? '').trim() === p
  );

  if (!found) {
    found = list.find(
      (x) => matchesFallbackIdentity(x) && String(x.contrasena ?? x.password ?? '').trim() === p
    );
  }

  if (!found && firebaseAuthConfirmed) {
    found = list.find((x) => matchesIdRegistro(x)) || list.find((x) => matchesFallbackIdentity(x));
  }

  if (!found) {
    return { matched: false, user: null, error: 'Credenciales incorrectas' };
  }

  const isActivoRaw = String(found.activo ?? 'SI').trim().toUpperCase();
  const isActivo =
    found.activo === true ||
    isActivoRaw === 'SI' ||
    isActivoRaw === 'SÍ' ||
    isActivoRaw === '1' ||
    isActivoRaw === 'S' ||
    isActivoRaw === 'TRUE';

  if (!isActivo) {
    return { matched: false, user: null, error: 'Usuario Inactivo' };
  }

  return { matched: true, user: found, error: '' };
}

/**
 * Valida la autorización de un módulo por parte del Comandante:
 * El "Usuario" ingresado es estrictamente su `idRegistro` (junto con su "Clave de Acceso").
 * Si el usuario (`idRegistro`) encontrado en `personal` posee `idRadial === "1"`, significa que es el Comandante y se autoriza.
 */
export function verifyCommanderAuthorization(
  personnelList = [],
  username = '',
  password = '',
  firebaseAuthConfirmed = false
) {
  const u = String(username || '').trim().toLowerCase();
  const p = String(password || '').trim();
  if (!u || !p) {
    const msg = 'Complete Usuario y Clave de Acceso';
    return {
      ok: false,
      authorized: false,
      person: null,
      commander: null,
      reason: msg,
      error: msg
    };
  }

  const list = Array.isArray(personnelList) ? personnelList : [];
  const matchesIdRegistro = (x) => {
    if (!x || typeof x !== 'object') return false;
    const idReg = String(x.idRegistro ?? x.id ?? '').trim().toLowerCase();
    return Boolean(idReg && idReg === u);
  };

  let found = list.find(
    (x) => matchesIdRegistro(x) && String(x.contrasena ?? x.password ?? '').trim() === p
  );

  if (!found && firebaseAuthConfirmed) {
    found = list.find((x) => matchesIdRegistro(x));
  }

  if (!found) {
    const msg = 'Usuario (idRegistro) o Clave de Acceso incorrectos';
    return {
      ok: false,
      authorized: false,
      person: null,
      commander: null,
      reason: msg,
      error: msg
    };
  }

  if (!isCanonicalCommander(found)) {
    const msg = 'Acceso denegado: El usuario ingresado no posee ID Radial = 1 (Comandante)';
    return {
      ok: false,
      authorized: false,
      person: null,
      commander: null,
      reason: msg,
      error: msg
    };
  }

  return {
    ok: true,
    authorized: true,
    person: found,
    commander: found,
    reason: '',
    error: ''
  };
}

// ============================================================================
// 11. COMANDO DE INCIDENTES (SENTINEL SCI V3), APOYO INTER-CUERPOS Y ÓRDENES NAV/ONE
// ============================================================================

/**
 * Calcula la distancia geodésica en metros (fórmula de Haversine) entre dos coordenadas GPS.
 */
export function calculateHaversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const nLat1 = Number(lat1);
  const nLng1 = Number(lng1);
  const nLat2 = Number(lat2);
  const nLng2 = Number(lng2);
  if (
    isNaN(nLat1) ||
    isNaN(nLng1) ||
    isNaN(nLat2) ||
    isNaN(nLng2) ||
    (nLat1 === 0 && nLng1 === 0) ||
    (nLat2 === 0 && nLng2 === 0)
  ) {
    return null;
  }
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(nLat2 - nLat1);
  const dLng = toRad(nLng2 - nLng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(nLat1)) * Math.cos(toRad(nLat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Construye un documento canónico de Orden Táctica Georreferenciada para una unidad
 * (leído en vivo por SENTINEL NAV en el carro y SENTINEL ONE en teléfonos).
 */
export function buildCanonicalSciTacticalOrderDoc(raw = {}) {
  const nowMs = Date.now();
  const idCarro = String(raw.idCarro || raw.unidad || raw.unitName || '').trim().toUpperCase();
  const origenCuerpo = String(raw.origenCuerpo || raw.clientName || 'LOCAL').trim().toUpperCase();
  const licenciaOrigen = String(raw.licenciaOrigen || raw.licenseKey || '').trim().toUpperCase();
  const sectorAsignado = String(raw.sectorAsignado ?? raw.sector ?? '').trim().toUpperCase();
  const instruccionTactica = String(raw.instruccionTactica || raw.instruccion || '').trim();
  const lat = Number(raw.lat ?? raw.destinoTactico?.lat ?? 0);
  const lng = Number(raw.lng ?? raw.destinoTactico?.lng ?? 0);
  const etiqueta = String(
    raw.etiqueta || raw.destinoTactico?.etiqueta || `POSICIÓN ${idCarro}${sectorAsignado ? ` (${sectorAsignado})` : ''}`
  ).trim().toUpperCase();

  return {
    idCarro,
    origenCuerpo,
    licenciaOrigen,
    idServicio: String(raw.idServicio || raw.serviceId || '').trim(),
    claveServicio: String(raw.claveServicio || raw.clave || '10-0').trim().toUpperCase(),
    sectorAsignado,
    lat: !isNaN(lat) && (lat !== 0 || lng !== 0) ? lat : null,
    lng: !isNaN(lng) && (lat !== 0 || lng !== 0) ? lng : null,
    destinoTactico: !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0)
      ? { lat, lng, etiqueta }
      : null,
    instruccionTactica,
    alertaEvacuacion: Boolean(raw.alertaEvacuacion),
    motivoEvacuacion: String(raw.motivoEvacuacion || '').trim(),
    emitidoPor: String(raw.emitidoPor || 'COMANDANTE INCIDENTE SCI').trim().toUpperCase(),
    estadoOrden: String(raw.estadoOrden || 'ACTIVA').trim().toUpperCase(),
    timestampOrden: Number(raw.timestampOrden || nowMs),
    updatedAt: nowMs,
    _metaTimestamp: nowMs
  };
}

/**
 * Construye un documento canónico de Solicitud de Apoyo Inter-Cuerpos (sin campos duplicados).
 * Compatible en Dual-Read con `SENTINEL SCI`, `SENTINEL ONE`, `SENTINEL CAD` y `SENTINEL NAV`.
 */
export function buildCanonicalInterCorpsSupportDoc(raw = {}) {
  const nowMs = Date.now();
  const licenciaSolicitante = String(raw.licenciaSolicitante || '').trim().toUpperCase();
  const cuerpoSolicitante = String(raw.cuerpoSolicitante || licenciaSolicitante).trim().toUpperCase();
  const licenciaApoyo = String(raw.licenciaApoyo || raw.licenciaDestino || '').trim().toUpperCase();
  const cuerpoApoyo = String(raw.cuerpoApoyo || raw.cuerpoDestino || licenciaApoyo).trim().toUpperCase();
  const idServicioOrigen = String(raw.idServicioOrigen || raw.idServicio || raw.serviceId || '').trim();
  const idCarroSolicitado = String(raw.idCarroSolicitado || raw.idCarro || raw.unitName || '').trim().toUpperCase();
  const tipoSolicitud = String(raw.tipoSolicitud || 'SOLICITUD_UNIDAD').trim().toUpperCase();
  const estado = String(raw.estado || 'PENDIENTE').trim().toUpperCase();

  const idSolicitud = String(
    raw.idSolicitud ||
      raw.id ||
      `APOYO_${licenciaSolicitante}_${licenciaApoyo}_${(idCarroSolicitado || 'ALERTA').replace(/[^A-Z0-9]/g, '')}_${idServicioOrigen || nowMs}`
  ).trim();

  const geoRaw = raw.geoEmergencia || raw.geo || null;

  return {
    idSolicitud,
    idIncidenteSci: String(
      raw.idIncidenteSci ||
        (licenciaSolicitante && idServicioOrigen
          ? buildCanonicalCentralSciIncidentId(licenciaSolicitante, idServicioOrigen)
          : '')
    ).trim(),
    licenciaSolicitante,
    cuerpoSolicitante,
    comunaSolicitante: String(raw.comunaSolicitante || '').trim().toUpperCase(),
    licenciaApoyo,
    cuerpoApoyo,
    comunaApoyo: String(raw.comunaApoyo || '').trim().toUpperCase(),
    idServicioOrigen,
    claveEmergencia: String(raw.claveEmergencia || raw.clave || '10-0').trim().toUpperCase(),
    direccionEmergencia: String(raw.direccionEmergencia || raw.lugar || raw.direccion || '').trim().toUpperCase(),
    geoEmergencia:
      geoRaw && typeof geoRaw === 'object' && !isNaN(Number(geoRaw.lat)) && !isNaN(Number(geoRaw.lng ?? geoRaw.long))
        ? {
            lat: Number(geoRaw.lat),
            lng: Number(geoRaw.lng ?? geoRaw.long)
          }
        : null,
    idCarroSolicitado,
    sectorDestino: String(raw.sectorDestino || 'ESPERA').trim().toUpperCase(),
    dirigirse:
      raw.dirigirse && typeof raw.dirigirse === 'object' && !isNaN(Number(raw.dirigirse.lat))
        ? {
            lat: Number(raw.dirigirse.lat),
            lng: Number(raw.dirigirse.lng ?? raw.dirigirse.long ?? 0),
            lado: String(raw.dirigirse.lado || raw.sectorDestino || '').trim().toUpperCase(),
            instruccion: String(raw.dirigirse.instruccion || raw.instruccionTactica || '').trim()
          }
        : null,
    instruccionTactica: String(raw.instruccionTactica || 'Presentarse en Puesto de Comando / Área de Espera SCI').trim(),
    comandanteSolicitante: String(raw.comandanteSolicitante || raw.comandanteSci || '').trim().toUpperCase(),
    tipoSolicitud,
    estado,
    etaMinutos: raw.etaMinutos !== undefined ? Number(raw.etaMinutos) : null,
    distanciaKm: raw.distanciaKm !== undefined ? Number(raw.distanciaKm) : null,
    confirmadoPor: String(raw.confirmadoPor || '').trim().toUpperCase(),
    confirmadoAt: Number(raw.confirmadoAt || raw.fechaRespuesta || 0) || null,
    commanderToken: String(raw.commanderToken || '').trim(),
    commanderAuth:
      raw.commanderAuth && typeof raw.commanderAuth === 'object'
        ? {
            email: String(raw.commanderAuth.email || '').trim(),
            password: String(raw.commanderAuth.password || '').trim(),
            idRegistro: String(raw.commanderAuth.idRegistro || '').trim(),
            idRadial: String(raw.commanderAuth.idRadial || '1').trim()
          }
        : null,
    unidadesDisponibles: Array.isArray(raw.unidadesDisponibles || raw.vehiculosDisponibles)
      ? raw.unidadesDisponibles || raw.vehiculosDisponibles
      : [],
    createdAt: Number(raw.createdAt || nowMs),
    updatedAt: nowMs,
    _metaTimestamp: nowMs
  };
}

/**
 * Normaliza un documento de `sci_apoyos_intercuerpos` o `sci_incidentes/{id}/solicitudes` para lectura segura en SCI, CAD, ONE y NAV.
 */
export function normalizeInterCorpsSupportDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const built = buildCanonicalInterCorpsSupportDoc({ ...raw, idSolicitud: docId || raw.idSolicitud || raw.id });
  return {
    ...built,
    id: built.idSolicitud,
    _metaTimestamp: getEntityMaxTimestamp(raw) || Number(raw.updatedAt || raw.createdAt || 0)
  };
}

/**
 * Construye un documento de Alerta u Orden del Día con la estructura canónica exacta de `SENTINEL CAD` (`AlertasView.jsx`).
 * Cuando se emite hacia otro Cuerpo de Bomberos (`isInterCorps === true` o destinatario Comandante), se forma en:
 * - `gradoAlerta: "3"` (Crítico, activa `importante.mp3` y prioridad máxima en SENTINEL ONE)
 * - `aQuienAlerta: "1"` (personal con `idRadial == "1"`, es decir, el Comandante, o su `idRegistro` si se resuelve)
 */
export function buildCanonicalCadAlertDoc(raw = {}) {
  const nowMs = Number(raw.timestamp || Date.now());
  const dObj = new Date(nowMs);
  const dStr = getLocalDateString(dObj);
  const tStr = getLocalTimeString(dObj);

  const idAlerta = String(raw.idAlerta || raw.id || nowMs).replace(/^['"]+|['"]+$/g, '').trim();
  const fechaRaw = String(raw.fechaAlerta || raw.fecha || dStr).replace(/^['"]+|['"]+$/g, '').trim();
  const horaRaw = String(raw.horaAlerta || raw.hora || tStr).replace(/^['"]+|['"]+$/g, '').trim();

  const razonAlerta = String(raw.razonAlerta || raw.razon || raw.titulo || 'COMUNICADO OFICIAL')
    .replace(/^['"]+|['"]+$/g, '')
    .trim()
    .toUpperCase();
  const mensajeAlerta = String(raw.mensajeAlerta || raw.mensaje || raw.cuerpo || '').trim();
  const quienAlerta = String(raw.quienAlerta || raw.creadoPor || raw.autor || 'COMANDANCIA - SCI')
    .replace(/^['"]+|['"]+$/g, '')
    .trim()
    .toUpperCase();

  // Por defecto Grado 3 para alertas críticas / inter-cuerpos, o el grado indicado ('1' | '2' | '3')
  const gradoAlerta = String(raw.gradoAlerta || raw.grado || '3').replace(/^['"]+|['"]+$/g, '').trim() || '3';
  const duracion = raw.duracion !== undefined && raw.duracion !== null ? String(raw.duracion).trim() : 'i';

  // Destinatario canónico: '1' (Comandante idRadial == "1", o lista de IDs separados por coma) o 'TC' (Toda la Compañía)
  const aQuienAlerta = String(raw.aQuienAlerta || raw.destinatario || raw.destinatarios || '1')
    .replace(/^['"]+|['"]+$/g, '')
    .trim() || '1';

  const conforme = Array.isArray(raw.conforme)
    ? raw.conforme.join(', ')
    : String(raw.conforme || '').replace(/^['"]+|['"]+$/g, '').trim();
  const fijar = Array.isArray(raw.fijar)
    ? raw.fijar.join(', ')
    : String(raw.fijar || '').replace(/^['"]+|['"]+$/g, '').trim();

  return {
    id: idAlerta,
    idAlerta,
    tipo: String(raw.tipo || (raw.numeroOrden ? 'orden' : 'alerta')).trim().toLowerCase(),
    fechaAlerta: `'${fechaRaw}`,
    horaAlerta: `'${horaRaw}`,
    razonAlerta,
    mensajeAlerta,
    quienAlerta,
    gradoAlerta,
    duracion,
    aQuienAlerta,
    conforme,
    fijar,
    timestamp: nowMs,
    _metaTimestamp: nowMs
  };
}

/**
 * Normaliza en modo Dual-Read un documento de `alertas/{idAlerta}` con la misma estructura exacta de `SENTINEL CAD` (`AlertasView.jsx`).
 */
export function normalizeCanonicalCadAlertDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const cleanPrefix = (val) => String(val ?? '').replace(/^['"]+|['"]+$/g, '').trim();
  const idAlerta = cleanPrefix(raw.idAlerta || raw.id || docId);
  const tipo = String(raw.tipo || (raw.numeroOrden ? 'orden' : 'alerta')).trim().toLowerCase();
  const timestamp = Number(raw.timestamp || raw.createdAt || 0) || 0;
  const fechaAlerta = cleanPrefix(
    raw.fechaAlerta || raw.fecha || (timestamp ? formatEpochToDDMMYYYY(timestamp) : '') || getLocalDateString()
  );
  const horaAlerta = cleanPrefix(
    raw.horaAlerta || raw.hora || (timestamp ? formatEpochToHHMM(timestamp) : '') || getLocalTimeString()
  );
  const fijarStr = Array.isArray(raw.fijar) ? raw.fijar.join(', ') : cleanPrefix(raw.fijar || '');
  const conformeStr = Array.isArray(raw.conforme) ? raw.conforme.join(', ') : cleanPrefix(raw.conforme || '');
  const quienStr = cleanPrefix(raw.quienAlerta || raw.creadoPor || raw.autor || 'CENTRAL DE ALARMAS');

  let rawDuracion = 'i';
  if (raw.eliminada === true || raw.estado === 'eliminada' || String(raw.oculta) === '1') {
    rawDuracion = '';
  } else if (raw.duracion !== undefined && raw.duracion !== null) {
    rawDuracion = cleanPrefix(raw.duracion);
  }

  return {
    id: idAlerta,
    idAlerta,
    tipo,
    gradoAlerta: cleanPrefix(raw.gradoAlerta || raw.grado || '1') || '1',
    aQuienAlerta: cleanPrefix(raw.aQuienAlerta || raw.destinatario || raw.destinatarios || 'TC') || 'TC',
    quienAlerta: quienStr,
    razonAlerta: cleanPrefix(raw.razonAlerta || raw.razon || raw.titulo || ''),
    mensajeAlerta: String(raw.mensajeAlerta || raw.mensaje || raw.cuerpo || '').trim(),
    fechaAlerta,
    horaAlerta,
    duracion: rawDuracion,
    conforme: conformeStr,
    fijar: fijarStr,
    numeroOrden: cleanPrefix(raw.numeroOrden || raw.numero || ''),
    fechaOrden: cleanPrefix(raw.fechaOrden || fechaAlerta),
    firmaNombre: cleanPrefix(raw.firmaNombre || raw.firmante || ''),
    firmaCargo: cleanPrefix(raw.firmaCargo || raw.cargoFirmante || ''),
    timestamp,
    _metaTimestamp: Math.max(timestamp, Number(raw._metaTimestamp || 0))
  };
}

/**
 * Busca en la colección `personal` al Comandante (`idRadial == "1"`, o `isCanonicalCommander`)
 * y devuelve su `idRegistro` permanente para asignarlo en `aQuienAlerta` (regla oficial de `SENTINEL CAD` y `SENTINEL ONE`:
 * `aQuienAlerta` almacena el `idRegistro` de la persona).
 */
export function resolveCommanderIdRegistroFromPersonal(personnelList = [], fallbackUser = null) {
  const list = Array.isArray(personnelList) ? personnelList : [];

  // 1. Buscar en personal por idRadial === "1"
  const byRadialOne = list.find((p) => {
    if (!p || typeof p !== 'object') return false;
    const rad = String(p.idRadial || p.radial || '').trim();
    return rad === '1' || parseInt(rad, 10) === 1;
  });
  if (byRadialOne && (byRadialOne.idRegistro || byRadialOne.id)) {
    return String(byRadialOne.idRegistro || byRadialOne.id).trim();
  }

  // 2. Respaldo por cargo Comandante en personal
  const byCmdCargo = list.find((p) => isCanonicalCommander(p));
  if (byCmdCargo && (byCmdCargo.idRegistro || byCmdCargo.id)) {
    return String(byCmdCargo.idRegistro || byCmdCargo.id).trim();
  }

  // 3. Si el usuario actual tiene idRadial == "1", usar su idRegistro
  if (fallbackUser && isCanonicalCommander(fallbackUser) && fallbackUser.idRegistro) {
    return String(fallbackUser.idRegistro).trim();
  }

  return '';
}

/**
 * Formatea una entrada de mensaje de chat canónico según `SENTINEL CAD` (`AlertasView.jsx`) y `SENTINEL ONE` (`ChatModal.jsx`):
 * `"DD-MM-YYYY/HH:MM/idRegistro: mensaje |"`
 */
export function formatCanonicalChatEntry({
  senderId = '1',
  texto = '',
  fecha = '',
  hora = ''
} = {}) {
  const cleanMsg = String(texto || '').trim().replace(/\|/g, ' ');
  if (!cleanMsg) return '';
  const dStr = String(fecha || getLocalDateString()).replace(/^['"]+|['"]+$/g, '').trim();
  const tStr = String(hora || getLocalTimeString()).replace(/^['"]+|['"]+$/g, '').trim();
  const sId = String(senderId || '1').trim();
  return `${dStr}/${tStr}/${sId}: ${cleanMsg} |`;
}

/**
 * Concatena un nuevo mensaje al `mensajeAlerta` de una alerta de conversación (`duracion: "C"`).
 */
export function appendCanonicalChatMessage(existingMensajeAlerta = '', entryOrParams = '') {
  const entry =
    typeof entryOrParams === 'string'
      ? entryOrParams.trim()
      : formatCanonicalChatEntry(entryOrParams);
  if (!entry) return String(existingMensajeAlerta || '').trim();
  const existing = String(existingMensajeAlerta || '').trim();
  if (!existing) return entry;
  if (existing.endsWith('|')) return `${existing} ${entry}`;
  return `${existing} | ${entry}`;
}

/**
 * Parsea `mensajeAlerta` de una alerta de conversación (`duracion: "C"`) separada por `|`
 * (idéntico a `parseChatMessages` en `SENTINEL CAD` `AlertasView.jsx` líneas 198-258 y `SENTINEL ONE` `ChatModal.jsx`).
 */
export function parseCanonicalChatMessages(
  rawMensaje = '',
  fallbackSender = 'COMANDANCIA',
  fallbackDate = '',
  fallbackTime = ''
) {
  if (!rawMensaje) return [];
  const rawParts = String(rawMensaje)
    .split('|')
    .map((m) => m.trim())
    .filter(Boolean);

  return rawParts.map((msg, idx) => {
    // 1. Formato canónico estándar: DD-MM-YYYY/HH:MM/idRegistro: mensaje (ej. "05-11-2026/12:18/224 ([23] DANIEL OLATE - NANCAGUA): comandante")
    const match1 = msg.match(/^(\d{2}-\d{2}-\d{4})\/(\d{2}:\d{2})\/(.*?):\s*([\s\S]*)$/);
    if (match1) {
      const dateStr = match1[1].trim();
      const timeStr = match1[2].trim();
      const senderId = match1[3].trim();
      const textPart = match1[4].trim();
      return {
        id: `${dateStr}-${timeStr}-${senderId}-${idx}`,
        fecha: dateStr,
        hora: timeStr,
        senderId,
        texto: textPart
      };
    }

    // 2. Formato con corchetes: [DD-MM-YYYY/HH:MM/idRegistro]: mensaje
    const match2 = msg.match(/^\[([^/]+)\/([^/]+)\/([^\]]+)\]:\s*([\s\S]*)$/);
    if (match2) {
      const dateStr = match2[1].trim();
      const timeStr = match2[2].trim();
      const senderId = match2[3].trim();
      const textPart = match2[4].trim();
      return {
        id: `${dateStr}-${timeStr}-${senderId}-${idx}`,
        fecha: dateStr,
        hora: timeStr,
        senderId,
        texto: textPart
      };
    }

    // 3. Formato corto: HH:MM/idRegistro: mensaje
    const match3 = msg.match(/^(\d{2}:\d{2})\/(.*?):\s*([\s\S]*)$/);
    if (match3) {
      const timeStr = match3[1].trim();
      const senderId = match3[2].trim();
      const textPart = match3[3].trim();
      return {
        id: `${timeStr}-${senderId}-${idx}`,
        fecha: fallbackDate,
        hora: timeStr,
        senderId,
        texto: textPart
      };
    }

    const firstColon = msg.indexOf(':');
    if (firstColon !== -1 && msg.includes('/')) {
      const metaPart = msg.substring(0, firstColon).trim();
      const textPart = msg.substring(firstColon + 1).trim();
      const metaSegments = metaPart.split('/');
      if (metaSegments.length >= 3) {
        const dateStr = metaSegments[0].trim();
        const timeStr = metaSegments[1].trim();
        const senderId = metaSegments.slice(2).join('/').trim();
        return {
          id: `${dateStr}-${timeStr}-${senderId}-${idx}`,
          fecha: dateStr,
          hora: timeStr,
          senderId,
          texto: textPart
        };
      }
      if (metaSegments.length === 2) {
        const timeStr = metaSegments[0].trim();
        const senderId = metaSegments[1].trim();
        return {
          id: `${timeStr}-${senderId}-${idx}`,
          fecha: fallbackDate,
          hora: timeStr,
          senderId,
          texto: textPart
        };
      }
    }

    if (firstColon !== -1) {
      return {
        id: `colon-${idx}`,
        fecha: fallbackDate,
        hora: fallbackTime,
        senderId: msg.substring(0, firstColon).trim(),
        texto: msg.substring(firstColon + 1).trim()
      };
    }

    return {
      id: `raw-${idx}`,
      fecha: fallbackDate,
      hora: fallbackTime,
      senderId: fallbackSender,
      texto: msg
    };
  });
}

/**
 * Construye el documento canónico para la subcolección `personal/{idRegistro}/estados/{timestamp}`
 * (ESQUEMA_CANONICO_V3.md). Registra todo cambio de estado operativo (0-9, 0-8, PERMISO, LICENCIA, CDS, SUSPENDIDO)
 * junto con el timestamp Unix en ms, el estado nuevo, el estado anterior, el origen ('ONE' | 'CAD' | 'CORE') y quién lo modificó.
 */
export function buildCanonicalPersonStatusHistoryDoc(raw = {}) {
  const nowMs = Number(raw.timestamp || Date.now()) || Date.now();
  const idEstado = String(raw.idEstado || raw.id || nowMs).trim();
  const estado = String(raw.estado || '0-9').trim().toUpperCase();
  const estadoAnterior = String(raw.estadoAnterior || '').trim().toUpperCase();
  const origen = String(raw.origen || 'ONE').trim().toUpperCase();
  const modificadoPor = String(raw.modificadoPor || '').trim();
  const enServicio = String(raw.enServicio ?? '0').trim() || '0';

  return {
    idEstado,
    estado,
    estadoAnterior,
    origen,
    modificadoPor,
    enServicio,
    timestamp: nowMs,
    _metaTimestamp: nowMs
  };
}

/**
 * Calcula el siguiente ID correlativo oficial para una Solicitud de Apoyo SCI:
 * Formato: `SCI-AAAA-000X` (ej. `SCI-2026-0001`, `SCI-2026-0002`).
 * Recibe una lista de documentos o IDs existentes para encontrar el mayor correlativo del año actual.
 */
export function calculateNextCanonicalSciRequestId(existingDocsOrIds = [], yearOverride = null) {
  const year = Number(yearOverride || new Date().getFullYear());
  const prefix = `SCI-${year}-`;
  let maxSeq = 0;

  (Array.isArray(existingDocsOrIds) ? existingDocsOrIds : []).forEach((item) => {
    const rawId =
      typeof item === 'string'
        ? item.trim().toUpperCase()
        : String(item?.idSolicitud || item?.idAlerta || item?.id || '').trim().toUpperCase();
    if (rawId.startsWith(prefix)) {
      const seqPart = rawId.slice(prefix.length).replace(/\D/g, '');
      const num = parseInt(seqPart, 10);
      if (!isNaN(num) && num > maxSeq) {
        maxSeq = num;
      }
    }
  });

  const nextSeq = String(maxSeq + 1).padStart(4, '0');
  return `${prefix}${nextSeq}`;
}

/**
 * Construye el documento canónico de una Solicitud de Apoyo en la subcolección
 * `sisbom-central/sci_incidentes/{LICENCIA_SOLICITANTE}_{idServicio}/solicitudes/{idSolicitud}` (Opción B pura, sin campos duplicados).
 * - `idSolicitud` lleva siempre el formato correlativo `SCI-AAAA-000X` (ej. `SCI-2026-0001`).
 * - Visible única y exclusivamente para el Comandante (`idRadial == "1"`) en la pestaña `SCI` de `SENTINEL ONE` (sin mezclarse con `alertas`).
 */
export function buildCanonicalCentralSciRequestDoc(raw = {}) {
  const nowMs = Number(raw.timestamp || raw.updatedAt || Date.now()) || Date.now();
  const dObj = new Date(nowMs);
  const year = dObj.getFullYear();

  const rawId = String(raw.idSolicitud || raw.id || '').trim().toUpperCase();
  const idSolicitud = rawId
    ? rawId
    : `SCI-${year}-${String(raw.correlativo || 1).padStart(4, '0')}`;

  const cleanOwnLic = String(raw.licenciaSolicitante || '').trim().toUpperCase();
  const cleanSvcId = String(raw.idServicioOrigen || raw.idServicio || '').trim();
  const idIncidenteSci =
    String(raw.idIncidenteSci || '').trim() ||
    (cleanOwnLic && cleanSvcId ? buildCanonicalCentralSciIncidentId(cleanOwnLic, cleanSvcId) : '');

  const geoRaw = raw.geoEmergencia || raw.geo || null;

  return {
    idSolicitud,
    idIncidenteSci,
    sciActivo: raw.sciActivo !== undefined ? Boolean(raw.sciActivo) : true,
    soloComandante: true,
    idRadialDestinatario: '1', // Exclusivo Comandante (idRadial == "1")
    tipoSolicitud: String(raw.tipoSolicitud || 'ALERTA_PREVENTIVA').trim().toUpperCase(), // 'ALERTA_PREVENTIVA' | 'SOLICITUD_UNIDAD' | 'APOYO_OFRECIDO'
    licenciaSolicitante: cleanOwnLic,
    cuerpoSolicitante: String(raw.cuerpoSolicitante || '').trim().toUpperCase(),
    comunaSolicitante: String(raw.comunaSolicitante || '').trim().toUpperCase(),
    logoSolicitante: String(raw.logoSolicitante || '').trim(),
    licenciaApoyo: String(raw.licenciaApoyo || raw.licenciaDestino || '').trim().toUpperCase(),
    cuerpoApoyo: String(raw.cuerpoApoyo || raw.cuerpoDestino || '').trim().toUpperCase(),
    comunaApoyo: String(raw.comunaApoyo || '').trim().toUpperCase(),
    idServicioOrigen: cleanSvcId,
    claveEmergencia: String(raw.claveEmergencia || raw.clave || '10-0').trim().toUpperCase(),
    direccionEmergencia: String(raw.direccionEmergencia || raw.lugar || raw.direccion || '').trim().toUpperCase(),
    geoEmergencia:
      geoRaw &&
      typeof geoRaw === 'object' &&
      !isNaN(Number(geoRaw.lat)) &&
      !isNaN(Number(geoRaw.lng ?? geoRaw.long))
        ? {
            lat: Number(geoRaw.lat),
            lng: Number(geoRaw.lng ?? geoRaw.long)
          }
        : null,
    idCarroSolicitado: String(raw.idCarroSolicitado || raw.idCarro || '').trim().toUpperCase(),
    sectorDestino: String(raw.sectorDestino || '').trim().toUpperCase(),
    instruccionTactica: String(raw.instruccionTactica || '').trim(),
    dirigirse:
      raw.dirigirse &&
      typeof raw.dirigirse === 'object' &&
      !isNaN(Number(raw.dirigirse.lat)) &&
      !isNaN(Number(raw.dirigirse.lng ?? raw.dirigirse.long))
        ? {
            lat: Number(raw.dirigirse.lat),
            lng: Number(raw.dirigirse.lng ?? raw.dirigirse.long),
            lado: String(raw.dirigirse.lado || raw.sectorDestino || '').trim().toUpperCase(),
            instruccion: String(raw.dirigirse.instruccion || raw.instruccionTactica || '').trim()
          }
        : null,
    comandanteSolicitante: String(raw.comandanteSolicitante || raw.comandanteSci || '').trim().toUpperCase(),
    estado: String(raw.estado || 'PENDIENTE').trim().toUpperCase(), // 'ALERTA' | 'PENDIENTE' | 'CONFIRMADA' | 'APOYO_OFRECIDO' | 'EN_ESPERA' | 'RECHAZADA' | 'CANCELADA'
    confirmadoPor: String(raw.confirmadoPor || '').trim().toUpperCase(),
    confirmadoAt: Number(raw.confirmadoAt || raw.fechaRespuesta || 0) || null,
    unidadesDisponibles: Array.isArray(raw.unidadesDisponibles || raw.vehiculosDisponibles)
      ? raw.unidadesDisponibles || raw.vehiculosDisponibles
      : [],
    commanderToken: String(raw.commanderToken || '').trim(),
    commanderAuth:
      raw.commanderAuth && typeof raw.commanderAuth === 'object'
        ? {
            email: String(raw.commanderAuth.email || '').trim(),
            password: String(raw.commanderAuth.password || '').trim(),
            idRadial: '1'
          }
        : null,
    mensajesChat: String(raw.mensajesChat || '').trim(),
    evacuar: raw.evacuar && typeof raw.evacuar === 'object'
      ? buildCanonicalEvacuarMap(raw.evacuar)
      : (raw.evacuationAlert && typeof raw.evacuationAlert === 'object'
          ? buildCanonicalEvacuarMap({
              evacuacion: Boolean(raw.evacuationAlert.active),
              lat: raw.evacuationAlert.lat ?? null,
              lng: raw.evacuationAlert.lng ?? null,
              instrucciones: raw.evacuationAlert.instrucciones || raw.evacuationAlert.motivo || '',
              triggeredAt: raw.evacuationAlert.triggeredAt || null,
              emitidoPor: raw.evacuationAlert.emitidoPor || ''
            })
          : null),
    evacuationAlert:
      raw.evacuationAlert && typeof raw.evacuationAlert === 'object'
        ? {
            active: Boolean(raw.evacuationAlert.active),
            targetSector: String(raw.evacuationAlert.targetSector || 'TODOS').trim().toUpperCase(),
            motivo: String(raw.evacuationAlert.motivo || '').trim(),
            triggeredAt: Number(raw.evacuationAlert.triggeredAt || 0) || null,
            emitidoPor: String(raw.evacuationAlert.emitidoPor || '').trim().toUpperCase()
          }
        : null,
    fechaSolicitud: String(raw.fechaSolicitud || getLocalDateString(dObj)).replace(/^['"]+|['"]+$/g, ''),
    horaSolicitud: String(raw.horaSolicitud || getLocalTimeString(dObj)).replace(/^['"]+|['"]+$/g, ''),
    createdAt: Number(raw.createdAt || nowMs),
    updatedAt: nowMs,
    _metaTimestamp: nowMs
  };
}

/**
 * Calcula el ID canónico del documento de Incidente SCI activo en `sisbom-central/sci_incidentes/{docId}` (Opción B):
 * Formato: `{LICENCIA_SOLICITANTE}_{idServicio}` (ej. `SB-CBNC-OH_2026-00012`).
 */
export function buildCanonicalCentralSciIncidentId(licenciaSolicitante = '', idServicio = '') {
  const cleanLic = String(licenciaSolicitante || 'SCI')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_');
  const cleanSvc = String(idServicio || 'ACTIVO')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_');
  return `${cleanLic}_${cleanSvc}`;
}

/**
 * Construye el documento canónico de la Colección Raíz `sci_incidentes/{LICENCIA_SOLICITANTE}_{idServicio}`
 * en `sisbom-central` (Opción B pura, sin campos duplicados con distintos nombres).
 * Compatible al 100% con `SENTINEL ONE`, `SENTINEL SCI` y `SENTINEL NAV`.
 */
export function buildCanonicalCentralSciIncidentDoc(raw = {}) {
  const nowMs = Number(raw.updatedAt || raw.timestamp || Date.now()) || Date.now();
  const cleanLic = String(raw.licenciaSolicitante || '').trim().toUpperCase();
  const cleanSvc = String(raw.idServicio || raw.id || 'SCI-ACTIVO').trim();
  const docId =
    raw.idIncidenteSci && String(raw.idIncidenteSci).includes('_')
      ? String(raw.idIncidenteSci).trim()
      : buildCanonicalCentralSciIncidentId(cleanLic, cleanSvc);

  const geoRaw = raw.geoEmergencia || raw.geo || null;
  const geoEmergencia =
    geoRaw &&
    typeof geoRaw === 'object' &&
    !isNaN(Number(geoRaw.lat)) &&
    !isNaN(Number(geoRaw.lng ?? geoRaw.long))
      ? {
          lat: Number(geoRaw.lat),
          lng: Number(geoRaw.lng ?? geoRaw.long)
        }
      : null;

  const evacRaw = raw.evacuationAlert && typeof raw.evacuationAlert === 'object' ? raw.evacuationAlert : {};
  const evacCanonical = buildCanonicalEvacuarMap(
    raw.evacuar && typeof raw.evacuar === 'object'
      ? raw.evacuar
      : {
          evacuacion: Boolean(evacRaw.active),
          lat: evacRaw.lat ?? null,
          lng: evacRaw.lng ?? null,
          instrucciones: evacRaw.instrucciones || evacRaw.motivo || '',
          triggeredAt: evacRaw.triggeredAt || null,
          emitidoPor: evacRaw.emitidoPor || raw.comandanteSci || 'CI SCI'
        }
  );
  const maydayRaw = raw.maydayState && typeof raw.maydayState === 'object' ? raw.maydayState : {};

  return {
    idIncidenteSci: docId,
    activo: raw.activo !== undefined ? Boolean(raw.activo) : true,
    soloComandante: true,
    idRadialDestinatario: '1',
    licenciaSolicitante: cleanLic,
    cuerpoSolicitante: String(raw.cuerpoSolicitante || cleanLic).trim().toUpperCase(),
    comunaSolicitante: String(raw.comunaSolicitante || '').trim().toUpperCase(),
    logoSolicitante: String(raw.logoSolicitante || '').trim(),
    idServicio: cleanSvc,
    claveEmergencia: String(raw.claveEmergencia || raw.clave || '10-0').trim().toUpperCase(),
    direccionEmergencia: String(raw.direccionEmergencia || raw.lugar || raw.direccion || '').trim().toUpperCase(),
    geoEmergencia,
    comandanteSci: String(raw.comandanteSci || 'CI SCI').trim().toUpperCase(),
    cuerposAlertados: Array.isArray(raw.cuerposAlertados)
      ? Array.from(
          new Set(raw.cuerposAlertados.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean))
        )
      : [],
    unidadesEnServicio: Array.isArray(raw.unidadesEnServicio)
      ? Array.from(
          new Set(raw.unidadesEnServicio.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean))
        )
      : [],
    evacuar: evacCanonical,
    evacuationAlert: {
      active: Boolean(evacCanonical.evacuacion || evacRaw.active),
      targetSector: String(evacRaw.targetSector || 'TODOS').trim().toUpperCase(),
      motivo: String(evacCanonical.instrucciones || evacRaw.motivo || '').trim(),
      lat: evacCanonical.lat,
      lng: evacCanonical.lng,
      triggeredAt: (evacCanonical.evacuacion || evacRaw.active)
        ? Number(evacCanonical.triggeredAt || evacRaw.triggeredAt || nowMs)
        : null,
      emitidoPor: String(evacCanonical.emitidoPor || evacRaw.emitidoPor || raw.comandanteSci || 'CI SCI').trim().toUpperCase()
    },
    maydayState: {
      active: Boolean(maydayRaw.active),
      triggeredAt: maydayRaw.active ? Number(maydayRaw.triggeredAt || nowMs) : null,
      bomberoRadial: String(maydayRaw.bomberoRadial || '').trim().toUpperCase(),
      bomberoNombre: String(maydayRaw.bomberoNombre || maydayRaw.firefighterName || '').trim().toUpperCase(),
      sector: String(maydayRaw.sector || 'ZONA CALIENTE').trim().toUpperCase(),
      motivo: String(maydayRaw.motivo || maydayRaw.reason || '').trim()
    },
    exclusionZones: raw.exclusionZones && typeof raw.exclusionZones === 'object' ? raw.exclusionZones : null,
    sectorSides: raw.sectorSides && typeof raw.sectorSides === 'object' ? raw.sectorSides : {},
    mapAnnotations: Array.isArray(raw.mapAnnotations) ? raw.mapAnnotations : [],
    unitTacticalOrders:
      raw.unitTacticalOrders && typeof raw.unitTacticalOrders === 'object' ? raw.unitTacticalOrders : {},
    updatedAt: nowMs,
    _metaTimestamp: nowMs
  };
}

// ============================================================================
// 9. PORTAL CANÓNICO MULTITENANT DE GEOLOCALIZACIÓN 132 (geo.sistemasentinel.cl)
// ============================================================================

export const CANONICAL_GEO_PORTAL_URL = 'https://geo.sistemasentinel.cl';

/**
 * Construye el enlace canónico multitenant de captura GPS del alertante (132)
 * compatible con cualquier licencia activa en `sisbom-central/saas_clientes/{licenseKey}`.
 */
export function buildCanonicalGeoPortalUrl({ licenseKey = '', serviceId = '', phone = '' } = {}) {
  const cleanLic = String(licenseKey || '').trim().toUpperCase();
  const rawId = String(serviceId || '').trim();
  const lowerId = rawId.toLowerCase();
  const isRealServiceId =
    Boolean(rawId) &&
    lowerId !== 'draft-session' &&
    lowerId !== 'direct_alert' &&
    lowerId !== 'sin_id' &&
    !lowerId.startsWith('draft-');
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-8) || 'alertante';
  const params = new URLSearchParams();
  if (cleanLic) {
    params.set('l', cleanLic);
  }
  if (isRealServiceId) {
    params.set('id', rawId);
  }
  params.set('t', cleanPhone);
  return `${CANONICAL_GEO_PORTAL_URL}/?${params.toString()}`;
}

// ============================================================================
// 10. CORRELATIVOS CANÓNICOS DE DESPACHOS (`AAAA-00000`)
// ============================================================================

/**
 * Formatea un año y correlativo en el ID canónico `AAAA-00000` (5 dígitos).
 */
export function formatCanonicalDispatchId(year, correlative) {
  const numYear = parseInt(year, 10) || new Date().getFullYear();
  const numSeq = Math.max(1, parseInt(correlative, 10) || 1);
  return `${numYear}-${String(numSeq).padStart(5, '0')}`;
}

/**
 * Parsea un ID de despacho (canónico `AAAA-00000`, 4 dígitos `AAAA-0000`, compacto `AAAA00000`
 * o legado numérico puro `"1"`..`"99999"`). Ignora identificadores que no son despachos (`SPECIAL-*`, claves `10-X`, `SCI-*`).
 */
export function parseDispatchIdParts(rawId, fallbackYear = null) {
  const clean = String(rawId || '').trim();
  if (!clean || /^(SPECIAL-|SCI-|10-\d+|6-\d+|IC_)/i.test(clean)) {
    return null;
  }

  const dashMatch = clean.match(/^(\d{4})-(\d{1,6})$/);
  if (dashMatch) {
    const year = parseInt(dashMatch[1], 10);
    const seq = parseInt(dashMatch[2], 10);
    if (year >= 2020 && !isNaN(seq) && seq > 0 && seq < 100000) {
      return {
        year,
        seq,
        isLegacyNumeric: false,
        canonicalId: formatCanonicalDispatchId(year, seq)
      };
    }
  }

  const pureMatch = clean.match(/^(\d{1,5})$/);
  if (pureMatch) {
    const seq = parseInt(pureMatch[1], 10);
    if (!isNaN(seq) && seq > 0 && seq < 100000) {
      const resolvedYear = fallbackYear ? parseInt(fallbackYear, 10) : null;
      return {
        year: resolvedYear,
        seq,
        isLegacyNumeric: true,
        canonicalId: resolvedYear ? formatCanonicalDispatchId(resolvedYear, seq) : clean
      };
    }
  }

  return null;
}


/**
 * Calcula el siguiente correlativo canónico `AAAA-00000` exclusivamente a partir de registros/IDs de `despachos`.
 */
export function calculateNextCanonicalDispatchId(recordsOrIds = [], dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const targetYear = d.getFullYear();
  let maxSeq = 0;

  if (Array.isArray(recordsOrIds)) {
    recordsOrIds.forEach((item) => {
      const rawId = typeof item === 'string'
        ? item
        : (item?.idServicio || item?.idDespacho || item?.id || '');
      const createdTs = (item && typeof item === 'object')
        ? Number(item.createdAt || item.timestamp || item._metaTimestamp || 0)
        : 0;
      const itemYear = createdTs > 1000000000 ? new Date(createdTs).getFullYear() : targetYear;
      const parsed = parseDispatchIdParts(rawId, itemYear);
      if (parsed && parsed.year === targetYear && parsed.seq > maxSeq) {
        maxSeq = parsed.seq;
      }
    });
  }

  return formatCanonicalDispatchId(targetYear, maxSeq + 1);
}

// ============================================================================
// 11. CORRELATIVOS CANÓNICOS DE BITÁCORA (`AAAA-00000`)
// ============================================================================

/**
 * Formatea un año y correlativo en el ID canónico de bitácora `AAAA-00000` (5 dígitos).
 */
export function formatCanonicalBitacoraId(year, correlative) {
  const numYear = parseInt(year, 10) || new Date().getFullYear();
  const numSeq = Math.max(1, parseInt(correlative, 10) || 1);
  return `${numYear}-${String(numSeq).padStart(5, '0')}`;
}

/**
 * Parsea un `idSalida` de bitácora (canónico `AAAA-00000`, legado 4 dígitos `AAAA-0000`
 * o legado numérico puro `"1"`..`"99999"`). Rechaza tokens no canónicos, prefijos de claves
 * y sufijos compuestos con nombre de carro (ej. `"2026-00134-B-1"`).
 */
export function parseBitacoraIdParts(rawId, fallbackYear = null) {
  const clean = String(rawId || '').trim();
  if (!clean || /^(SPECIAL-|SCI-|10-\d+|6-\d+|IC_|__DELETE_FIELD__)/i.test(clean)) {
    return null;
  }

  const dashMatch = clean.match(/^(\d{4})-(\d{1,6})$/);
  if (dashMatch) {
    const year = parseInt(dashMatch[1], 10);
    const seq = parseInt(dashMatch[2], 10);
    if (year >= 2020 && !isNaN(seq) && seq > 0 && seq < 100000) {
      return {
        year,
        seq,
        isLegacyNumeric: false,
        canonicalId: formatCanonicalBitacoraId(year, seq)
      };
    }
  }

  const pureMatch = clean.match(/^(\d{1,5})$/);
  if (pureMatch) {
    const seq = parseInt(pureMatch[1], 10);
    if (!isNaN(seq) && seq > 0 && seq < 100000) {
      const resolvedYear = fallbackYear ? parseInt(fallbackYear, 10) : null;
      return {
        year: resolvedYear,
        seq,
        isLegacyNumeric: true,
        canonicalId: resolvedYear ? formatCanonicalBitacoraId(resolvedYear, seq) : clean
      };
    }
  }

  return null;
}


/**
 * Ordena registros o IDs de bitácora de mayor a menor según año y correlativo secuencial.
 */
export function compareBitacoraIdsDesc(a, b) {
  const idA = (a && typeof a === 'object') ? (a.idSalida || a.ID || a.id || '') : a;
  const idB = (b && typeof b === 'object') ? (b.idSalida || b.ID || b.id || '') : b;
  const yearA = (a && typeof a === 'object')
    ? (Number(a.tiempos?.h60 || a.h60 || a._metaTimestamp || 0) > 1000000000
        ? new Date(Number(a.tiempos?.h60 || a.h60 || a._metaTimestamp)).getFullYear()
        : null)
    : null;
  const yearB = (b && typeof b === 'object')
    ? (Number(b.tiempos?.h60 || b.h60 || b._metaTimestamp || 0) > 1000000000
        ? new Date(Number(b.tiempos?.h60 || b.h60 || b._metaTimestamp)).getFullYear()
        : null)
    : null;

  const pA = parseBitacoraIdParts(idA, yearA);
  const pB = parseBitacoraIdParts(idB, yearB);

  if (pA?.year && pB?.year && pA.year !== pB.year) {
    return pB.year - pA.year;
  }
  const seqA = pA?.seq || 0;
  const seqB = pB?.seq || 0;
  if (seqB !== seqA) {
    return seqB - seqA;
  }
  return String(idB || '').localeCompare(String(idA || ''));
}

/**
 * Calcula el siguiente correlativo canónico `AAAA-00000` para `bitacora/{idSalida}` a partir
 * de un Array, Map o Set de registros o identificadores de bitácora.
 */
export function calculateNextCanonicalBitacoraId(recordsOrIds = [], dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const targetYear = d.getFullYear();
  let maxSeq = 0;

  if (recordsOrIds && typeof recordsOrIds.forEach === 'function') {
    recordsOrIds.forEach((item) => {
      const rawId = typeof item === 'string'
        ? item
        : (item?.idSalida || item?.ID || item?.id || '');
      const createdTs = (item && typeof item === 'object')
        ? Number(item?.tiempos?.h60 || item?.h60 || item?._metaTimestamp || 0)
        : 0;
      const itemYear = createdTs > 1000000000 ? new Date(createdTs).getFullYear() : targetYear;
      const parsed = parseBitacoraIdParts(rawId, itemYear);
      if (parsed && parsed.year === targetYear && parsed.seq > maxSeq) {
        maxSeq = parsed.seq;
      }
    });
  }

  return formatCanonicalBitacoraId(targetYear, maxSeq + 1);
}

// ============================================================================
// 12. MAPA CANÓNICO DE EVACUACIÓN (`evacuar`) Y FILTRO ESTRICTO DE INCIDENTE ACTIVO
// ============================================================================

/**
 * Construye el mapa canónico `evacuar` para `despachos/{idServicio}`, `sci_incidentes/{idServicio}`
 * y `sisbom-central/sci_incidentes/{LICENCIA}_{idServicio}`:
 * {
 *   evacuacion: Boolean,
 *   lat: Number | null,
 *   lng: Number | null,
 *   instrucciones: String,
 *   triggeredAt: Number | null,
 *   emitidoPor: String,
 *   updatedAt: Number
 * }
 */
export function buildCanonicalEvacuarMap(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const nowMs = Number(src.updatedAt || src.timestamp || Date.now()) || Date.now();
  const evacuacion = Boolean(
    src.evacuacion !== undefined
      ? src.evacuacion
      : src.active !== undefined
        ? src.active
        : false
  );
  const rawLat = src.lat ?? src.latitude ?? src.latitud ?? null;
  const rawLng = src.lng ?? src.long ?? src.lon ?? src.longitude ?? src.longitud ?? null;
  const latNum = rawLat !== null && rawLat !== '' && !isNaN(Number(rawLat)) ? Number(rawLat) : null;
  const lngNum = rawLng !== null && rawLng !== '' && !isNaN(Number(rawLng)) ? Number(rawLng) : null;
  const hasValidGeo =
    latNum !== null &&
    lngNum !== null &&
    (Math.abs(latNum) > 0.0001 || Math.abs(lngNum) > 0.0001);

  const rawInstr = String(
    src.instrucciones ??
      src.motivo ??
      src.mensaje ??
      (evacuacion
        ? 'ABANDONAR ZONA DE RIESGO DE INMEDIATO Y DIRIGIRSE AL PUNTO DE EVACUACIÓN'
        : '')
  ).trim();

  const triggeredAt = evacuacion
    ? Number(src.triggeredAt || nowMs) || nowMs
    : null;

  return {
    evacuacion,
    lat: hasValidGeo ? latNum : null,
    lng: hasValidGeo ? lngNum : null,
    instrucciones: rawInstr,
    triggeredAt,
    emitidoPor: String(src.emitidoPor || 'COMANDANTE INCIDENTE').trim().toUpperCase(),
    updatedAt: nowMs
  };
}

/**
 * Normaliza en modo Dual-Read el mapa `evacuar` (con respaldo a `evacuationAlert` legado).
 */
export function normalizeEvacuarMap(docOrMap = {}) {
  if (!docOrMap || typeof docOrMap !== 'object') {
    return buildCanonicalEvacuarMap({ evacuacion: false, instrucciones: '', updatedAt: 0 });
  }

  const directEvac =
    docOrMap.evacuar && typeof docOrMap.evacuar === 'object'
      ? docOrMap.evacuar
      : docOrMap.evacuacion !== undefined
        ? docOrMap
        : null;

  const legacyEvac =
    docOrMap.evacuationAlert && typeof docOrMap.evacuationAlert === 'object'
      ? docOrMap.evacuationAlert
      : null;

  if (directEvac && legacyEvac) {
    const directTs = Number(directEvac.updatedAt || directEvac.triggeredAt || 0);
    const legacyTs = Number(legacyEvac.updatedAt || legacyEvac.triggeredAt || 0);
    if (legacyTs > directTs && directEvac.evacuacion === undefined) {
      return buildCanonicalEvacuarMap({
        evacuacion: Boolean(legacyEvac.active),
        lat: legacyEvac.lat ?? null,
        lng: legacyEvac.lng ?? null,
        instrucciones: legacyEvac.instrucciones || legacyEvac.motivo || '',
        triggeredAt: legacyEvac.triggeredAt || null,
        emitidoPor: legacyEvac.emitidoPor || '',
        updatedAt: legacyTs
      });
    }
  }

  if (directEvac) {
    return buildCanonicalEvacuarMap({
      evacuacion: Boolean(directEvac.evacuacion),
      lat: directEvac.lat ?? legacyEvac?.lat ?? null,
      lng: directEvac.lng ?? directEvac.long ?? legacyEvac?.lng ?? null,
      instrucciones: directEvac.instrucciones ?? legacyEvac?.motivo ?? '',
      triggeredAt: directEvac.triggeredAt ?? legacyEvac?.triggeredAt ?? null,
      emitidoPor: directEvac.emitidoPor || legacyEvac?.emitidoPor || 'COMANDANTE INCIDENTE',
      updatedAt: Number(directEvac.updatedAt || directEvac.triggeredAt || 0)
    });
  }

  if (legacyEvac) {
    return buildCanonicalEvacuarMap({
      evacuacion: Boolean(legacyEvac.active),
      lat: legacyEvac.lat ?? null,
      lng: legacyEvac.lng ?? null,
      instrucciones: legacyEvac.instrucciones || legacyEvac.motivo || '',
      triggeredAt: legacyEvac.triggeredAt || null,
      emitidoPor: legacyEvac.emitidoPor || 'COMANDANTE INCIDENTE',
      updatedAt: Number(legacyEvac.updatedAt || legacyEvac.triggeredAt || 0)
    });
  }

  return buildCanonicalEvacuarMap({ evacuacion: false, instrucciones: '', updatedAt: 0 });
}

/**
 * Determina si una unidad (`unitId`) se encuentra activamente trabajando en un incidente activo
 * (asignada en `dispatch.unidades` o con bitácora abierta sin 6-8 para ese `idServicio`).
 */
export function isUnitInActiveIncident(unitId = '', dispatch = null, bitacorasMapOrList = null) {
  const cleanUnit = String(unitId || '').replace(/-/g, '').trim().toUpperCase();
  if (!cleanUnit || !dispatch || typeof dispatch !== 'object') return false;

  const estadoDisp = String(dispatch.estado || 'activa').trim().toLowerCase();
  if (
    dispatch.finalizadoAt ||
    estadoDisp === 'cerrado' ||
    estadoDisp === 'cerrada' ||
    estadoDisp === 'finalizado' ||
    estadoDisp === 'finalizada' ||
    estadoDisp === 'cancelada' ||
    estadoDisp === 'anulada'
  ) {
    return false;
  }

  const svcId = String(dispatch.idServicio || dispatch.id || '').trim();
  const unidadesMap = dispatch.unidades && typeof dispatch.unidades === 'object' ? dispatch.unidades : {};
  let matchedSalidaId = '';
  let inDispatchMap = false;

  Object.entries(unidadesMap).forEach(([k, val]) => {
    if (String(k || '').replace(/-/g, '').trim().toUpperCase() === cleanUnit) {
      inDispatchMap = true;
      if (val && typeof val === 'object' && val.idSalida) {
        matchedSalidaId = String(val.idSalida).trim();
      } else if (typeof val === 'string') {
        matchedSalidaId = val.trim();
      }
    }
  });

  if (Array.isArray(dispatch.units)) {
    dispatch.units.forEach((u) => {
      const uName = String(typeof u === 'string' ? u : (u?.name || u?.carro || '')).replace(/-/g, '').trim().toUpperCase();
      if (uName === cleanUnit) {
        if (typeof u === 'object' && (u.epoch68 || u.time68 || u.status === '6-8')) {
          inDispatchMap = false;
        } else {
          inDispatchMap = true;
          if (typeof u === 'object' && u.idSalida) matchedSalidaId = String(u.idSalida).trim();
        }
      }
    });
  }

  if (bitacorasMapOrList && typeof bitacorasMapOrList.forEach === 'function') {
    let foundOpenBitacora = false;
    let foundClosedBitacora = false;
    bitacorasMapOrList.forEach((b) => {
      if (!b || typeof b !== 'object') return;
      const bCarro = String(b.carro || b.idCarro || '').replace(/-/g, '').trim().toUpperCase();
      if (bCarro !== cleanUnit) return;
      const bSalida = String(b.idSalida || b.ID || b.id || '').trim();
      const bSvc = String(b.idServicio || b.idDespacho || '').trim();
      if ((matchedSalidaId && bSalida === matchedSalidaId) || (svcId && bSvc === svcId)) {
        const isClosed = Boolean(b?.tiempos?.h68 || b?.h68 || b?.hora68 || b?.unitStatus === '6-8');
        if (isClosed) foundClosedBitacora = true;
        else foundOpenBitacora = true;
      }
    });
    if (foundOpenBitacora) return true;
    if (foundClosedBitacora) return false;
  }

  return inDispatchMap;
}

/**
 * Determina estrictamente si un bombero (`user`) se encuentra activamente en el incidente (`dispatch`):
 * - `enServicio == idServicio` (confirmó asistencia al despacho y NO declinó `"-idServicio"` ni está en `"0"`), O
 * - Figura en `dispatch.asistentes`, O
 * - Es Conductor, OBAC o Tripulante en una `bitacora` abierta (sin `h68`) de ese incidente.
 */
export function isFirefighterInActiveIncident(user = null, dispatch = null, bitacorasMapOrList = null) {
  if (!user || typeof user !== 'object' || !dispatch || typeof dispatch !== 'object') return false;

  const estadoDisp = String(dispatch.estado || 'activa').trim().toLowerCase();
  if (
    dispatch.finalizadoAt ||
    estadoDisp === 'cerrado' ||
    estadoDisp === 'cerrada' ||
    estadoDisp === 'finalizado' ||
    estadoDisp === 'finalizada' ||
    estadoDisp === 'cancelada' ||
    estadoDisp === 'anulada'
  ) {
    return false;
  }

  const svcId = String(dispatch.idServicio || dispatch.id || '').trim();
  if (!svcId) return false;

  const myRegId = String(user.idRegistro ?? user.id ?? '').trim();
  const myRadial = String(user.idRadial ?? user.codigoRadial ?? '').trim().toUpperCase();
  const myEnServicio = String(user.enServicio ?? '').trim();

  // Si declinó explícitamente este despacho ("-2026-00133"), NO está en el incidente
  if (myEnServicio === `-${svcId}`) {
    return false;
  }

  // 1. Confirmación canónica directa: enServicio == idServicio
  if (myEnServicio && myEnServicio !== '0' && myEnServicio === svcId) {
    return true;
  }

  // 2. Lista de asistentes en el documento de despacho
  if (Array.isArray(dispatch.asistentes)) {
    const inAsistentes = dispatch.asistentes.some((a) => {
      if (!a) return false;
      if (typeof a === 'string' || typeof a === 'number') {
        const cleanA = String(a).trim();
        return (myRegId && cleanA === myRegId) || (myRadial && cleanA.toUpperCase() === myRadial);
      }
      const aReg = String(a.idRegistro ?? a.id ?? '').trim();
      const aRad = String(a.idRadial ?? '').trim().toUpperCase();
      return (myRegId && aReg === myRegId) || (myRadial && aRad === myRadial);
    });
    if (inAsistentes) return true;
  }

  // 3. Tripulación activa (Conductor, OBAC o Tripulación) en una bitácora abierta sin 6-8 del incidente
  if (bitacorasMapOrList && typeof bitacorasMapOrList.forEach === 'function') {
    let inActiveCrew = false;
    bitacorasMapOrList.forEach((b) => {
      if (!b || typeof b !== 'object' || inActiveCrew) return;
      const bSvc = String(b.idServicio || b.idDespacho || '').trim();
      if (bSvc !== svcId) return;
      const isClosed = Boolean(b?.tiempos?.h68 || b?.h68 || b?.hora68 || b?.unitStatus === '6-8');
      if (isClosed) return;

      const condRad = extractPersonRadial(b.conductorObj || b.conductor).toUpperCase();
      const obacRad = extractPersonRadial(b.obacObj || b.obac).toUpperCase();
      if (myRadial && (condRad === myRadial || obacRad === myRadial)) {
        inActiveCrew = true;
        return;
      }
      if (Array.isArray(b.tripulacion)) {
        const matchedMember = b.tripulacion.some((m) => {
          const mRad = extractPersonRadial(m).toUpperCase();
          const mReg = String(m?.idRegistro || '').trim();
          return (myRadial && mRad === myRadial) || (myRegId && mReg === myRegId);
        });
        if (matchedMember) inActiveCrew = true;
      }
    });
    if (inActiveCrew) return true;
  }

  return false;
}

/**
 * Resuelve en tiempo real la lista deduplicada y ordenada de bomberos que marcaron ASISTIR
 * a un servicio específico (`dispatch`), cruzando `personal.enServicio`, `dispatch.asistentes`,
 * telemetría RTDB `telemetria/bomberos` y subcolección histórica `asistencias`.
 */
export function resolveAttendingFirefightersForService(
  dispatch = null,
  personnelList = [],
  bomberosTelemetryMap = {},
  legacyAsistenciasList = []
) {
  if (!dispatch || typeof dispatch !== 'object') return [];
  const svcId = String(dispatch.idServicio || dispatch.id || '').trim();
  if (!svcId) return [];

  const estadoDisp = String(dispatch.estado || 'activa').trim().toLowerCase();
  if (
    dispatch.finalizadoAt ||
    ['cerrado', 'cerrada', 'finalizado', 'finalizada', 'cancelada', 'anulada'].includes(estadoDisp)
  ) {
    return [];
  }

  const pList = Array.isArray(personnelList) ? personnelList : [];
  const byRegId = new Map();
  const byRadial = new Map();

  pList.forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const reg = String(p.idRegistro ?? p.id ?? '').trim();
    const rad = String(p.idRadial ?? p.codigoRadial ?? '').trim().toUpperCase();
    if (reg) byRegId.set(reg.toUpperCase(), p);
    if (rad) byRadial.set(rad, p);
  });

  const declinedSet = new Set();
  if (Array.isArray(dispatch.noAsistentes)) {
    dispatch.noAsistentes.forEach((item) => {
      if (!item) return;
      if (typeof item === 'string' || typeof item === 'number') {
        declinedSet.add(String(item).trim().toUpperCase());
      } else if (typeof item === 'object') {
        const r1 = String(item.idRegistro ?? item.id ?? '').trim().toUpperCase();
        const r2 = String(item.idRadial ?? '').trim().toUpperCase();
        if (r1) declinedSet.add(r1);
        if (r2) declinedSet.add(r2);
      }
    });
  }

  const isPersonCanceledOrDeclined = (personDoc) => {
    if (!personDoc) return false;
    if (personDoc.activo === false) return true;
    const rawServ = String(personDoc.enServicio ?? '0').trim();
    if (!rawServ || rawServ === '0' || rawServ.startsWith('-')) return true;
    const est = String(personDoc.estado ?? '0-9').trim().toUpperCase();
    if (est === '0-8' || est === '0') return true;
    return false;
  };

  const resultByKey = new Map();

  const upsertAttendee = (personDoc, fallback = {}, hasLiveGps = false) => {
    const reg = String(personDoc?.idRegistro ?? personDoc?.id ?? fallback.idRegistro ?? '').trim();
    const rad = String(personDoc?.idRadial ?? fallback.idRadial ?? '').trim().toUpperCase();
    const rawName = String(
      personDoc?.nombreBombero ?? personDoc?.nombre ?? fallback.nombre ?? ''
    ).trim().toUpperCase();
    if (!reg && !rad && !rawName) return;

    if (reg && declinedSet.has(reg.toUpperCase())) return;
    if (rad && declinedSet.has(rad)) return;

    const uniqueKey = reg ? `REG:${reg.toUpperCase()}` : rad ? `RAD:${rad}` : `NAME:${rawName}`;
    const existing = resultByKey.get(uniqueKey);
    const shortName = formatShortPersonName(rawName || (rad ? `BOMBERO ${rad}` : 'BOMBERO')).toUpperCase();
    const isConductor = Boolean(
      personDoc?.conductor === true ||
      String(personDoc?.conductor ?? '').trim().toLowerCase() === 'true' ||
      String(personDoc?.conductor ?? '').trim() === '1'
    );
    const compania = Number(personDoc?.compania ?? fallback.compania ?? 1) || 1;
    const cargo = String(personDoc?.cargo ?? fallback.cargo ?? 'BOMBERO').trim().toUpperCase();

    resultByKey.set(uniqueKey, {
      key: uniqueKey,
      idRegistro: reg,
      idRadial: rad,
      nombre: rawName || shortName,
      shortName,
      cargo,
      compania,
      isConductor: Boolean(existing?.isConductor || isConductor),
      hasLiveGps: Boolean(existing?.hasLiveGps || hasLiveGps)
    });
  };

  // 1. Fuente primaria canónica V3: `personal/{idRegistro}.enServicio === svcId`
  pList.forEach((p) => {
    if (!p || p.activo === false) return;
    const rawServ = String(p.enServicio ?? '').trim();
    if (!rawServ || rawServ === '0' || rawServ.startsWith('-')) return;
    const cleanServ = rawServ.replace(/^\++/, '').trim();
    if (cleanServ === svcId) {
      upsertAttendee(p, {}, false);
    }
  });

  // 2. Telemetría en vivo RTDB: `telemetria/bomberos/{idRegistro}` con `idServicio === svcId`
  if (bomberosTelemetryMap && typeof bomberosTelemetryMap === 'object') {
    const now = Date.now();
    Object.entries(bomberosTelemetryMap).forEach(([idKey, b]) => {
      if (!b || typeof b !== 'object') return;
      const bTs = Number(b.updatedAt || b.timestamp || 0);
      if (bTs > 0 && now - bTs > 45 * 60 * 1000) return;
      const bSvc = String(b.idServicio || b.enServicio || '').replace(/^\++/, '').trim();
      if (bSvc !== svcId) return;

      const regKey = String(b.idRegistro || idKey || '').trim().toUpperCase();
      const radKey = String(b.idRadial || '').trim().toUpperCase();
      const matchedPerson = (regKey && byRegId.get(regKey)) || (radKey && byRadial.get(radKey)) || null;
      if (matchedPerson && isPersonCanceledOrDeclined(matchedPerson)) return;

      const hasCoords = Boolean(Number(b.lat) && Number(b.lng));
      upsertAttendee(
        matchedPerson,
        {
          idRegistro: String(b.idRegistro || idKey || '').trim(),
          idRadial: radKey,
          nombre: String(b.nombre || '').trim().toUpperCase()
        },
        hasCoords
      );
    });
  }

  // 3. Arreglo `dispatch.asistentes` (respetando cancelaciones posteriores en `personal.enServicio`)
  if (Array.isArray(dispatch.asistentes)) {
    dispatch.asistentes.forEach((item) => {
      if (!item) return;
      if (typeof item === 'string' || typeof item === 'number') {
        const token = String(item).trim().toUpperCase();
        const matched = byRegId.get(token) || byRadial.get(token) || null;
        if (matched) {
          if (!isPersonCanceledOrDeclined(matched)) upsertAttendee(matched);
        }
        return;
      }
      if (typeof item === 'object') {
        const reg = String(item.idRegistro ?? item.id ?? '').trim().toUpperCase();
        const rad = String(item.idRadial ?? '').trim().toUpperCase();
        const matched = (reg && byRegId.get(reg)) || (rad && byRadial.get(rad)) || null;
        if (matched && isPersonCanceledOrDeclined(matched)) return;
        upsertAttendee(matched, {
          idRegistro: reg,
          idRadial: rad,
          nombre: String(item.nombreBombero || item.nombre || '').trim().toUpperCase(),
          compania: item.compania
        });
      }
    });
  }

  // 4. Compatibilidad Dual-Read con subcolección histórica `asistencias`
  if (Array.isArray(legacyAsistenciasList)) {
    legacyAsistenciasList.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const st = String(item.estado || item.respuesta || 'ASISTO').trim().toUpperCase();
      if (st.includes('NO') || st === 'DECLINADO') return;
      const reg = String(item.idRegistro ?? item.bomberoId ?? item.id ?? '').trim().toUpperCase();
      const rad = String(item.idRadial ?? '').trim().toUpperCase();
      const matched = (reg && byRegId.get(reg)) || (rad && byRadial.get(rad)) || null;
      if (matched && isPersonCanceledOrDeclined(matched)) return;
      upsertAttendee(matched, {
        idRegistro: reg,
        idRadial: rad,
        nombre: String(item.nombreBombero || item.nombre || '').trim().toUpperCase(),
        compania: item.compania
      });
    });
  }

  return Array.from(resultByKey.values()).sort((a, b) => {
    const aNum = parseInt(String(a.idRadial || '').replace(/\D/g, ''), 10);
    const bNum = parseInt(String(b.idRadial || '').replace(/\D/g, ''), 10);
    const aValid = !isNaN(aNum) && aNum > 0;
    const bValid = !isNaN(bNum) && bNum > 0;
    if (aValid && bValid && aNum !== bNum) return aNum - bNum;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return String(a.shortName || '').localeCompare(String(b.shortName || ''), 'es');
  });
}

// ============================================================================
// 13. COMUNIDAD Y ALERTAMIENTO TEMPRANO (SENTINEL SOS ↔ SENTINEL CORE ↔ CAD ↔ ONE)
// ============================================================================

/**
 * Normaliza un nombre de comuna/cliente a slug alfanumérico limpio para códigos SOS{COMUNA}
 * (ej. "Placilla" -> "PLACILLA", "San Fernando" -> "SANFERNANDO", "Chépica" -> "CHEPICA").
 */
export function normalizeSosComunaSlug(raw = '') {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[ÁÀÄÂ]/g, 'A')
    .replace(/[ÉÈËÊ]/g, 'E')
    .replace(/[ÍÌÏÎ]/g, 'I')
    .replace(/[ÓÒÖÔ]/g, 'O')
    .replace(/[ÚÙÜÛ]/g, 'U')
    .replace(/^CUERPO\s+DE\s+BOMBEROS\s+(DE\s+)?/i, '')
    .replace(/[^A-Z0-9Ñ]/g, '');
}

/**
 * Genera el código de licencia comunitaria canónico `SOS{COMUNA}` (ej. `SOSPLACILLA`).
 */
export function buildCanonicalSosLicenseCode(comunaOrClient = '') {
  const raw = String(comunaOrClient || '').trim().toUpperCase();
  if (raw.startsWith('SOS') && raw.length > 3) {
    return `SOS${normalizeSosComunaSlug(raw.slice(3))}`;
  }
  const slug = normalizeSosComunaSlug(raw);
  return slug ? `SOS${slug}` : '';
}

/**
 * Extrae el USUARIO canónico de SENTINEL SOS desde un RUT chileno:
 * RUT sin puntos ni dígito verificador (ej. "21.883.493-K" -> "21883493").
 */
export function extractSosUsernameFromRut(rawRut = '') {
  const clean = String(rawRut || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean.includes('-')) {
    return clean.split('-')[0].replace(/\D/g, '');
  }
  const alnum = clean.replace(/[^0-9K]/g, '');
  if (!alnum) return '';
  // Si trae K al final o 9+ caracteres con dígito verificador concatenado, quitar el último carácter DV
  if (alnum.endsWith('K') || alnum.length >= 9) {
    return alnum.slice(0, -1).replace(/\D/g, '');
  }
  return alnum.replace(/\D/g, '');
}

/**
 * Normaliza la entrada del campo "Usuario" al iniciar sesión en SENTINEL SOS:
 * - Si escribe "21883493" -> conserva "21883493" íntegro (no elimina el último dígito).
 * - Si escribe "21.883.493-K" -> extrae "21883493".
 */
export function normalizeSosLoginUsername(rawInput = '') {
  const clean = String(rawInput || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean.includes('-')) {
    return clean.split('-')[0].replace(/\D/g, '');
  }
  const alnum = clean.replace(/[^0-9K]/g, '');
  if (alnum.endsWith('K')) {
    return alnum.slice(0, -1).replace(/\D/g, '');
  }
  return alnum.replace(/\D/g, '');
}

/**
 * Normaliza el primer apellido para la clave por defecto de SENTINEL SOS:
 * MAYÚSCULAS, sin tildes en vocales, CONSERVANDO siempre la letra Ñ (ej. "Núñez" -> "NUÑEZ").
 */
export function normalizeSosSurnameForPassword(rawSurname = '') {
  const firstWord = String(rawSurname || '').trim().split(/\s+/)[0] || '';
  return firstWord
    .toUpperCase()
    .replace(/[ÁÀÄÂ]/g, 'A')
    .replace(/[ÉÈËÊ]/g, 'E')
    .replace(/[ÍÌÏÎ]/g, 'I')
    .replace(/[ÓÒÖÔ]/g, 'O')
    .replace(/[ÚÙÜÛ]/g, 'U')
    .replace(/[^A-ZÑ]/g, '');
}

/**
 * Genera la Clave de Acceso oficial por defecto para SENTINEL SOS:
 * Primer apellido en MAYÚSCULAS + últimos 4 dígitos del USUARIO (ej. "Núñez" + "21.883.493-K" -> "NUÑEZ3493").
 */
export function generateSosDefaultPassword(apellidoOrNombre = '', rutOrUsername = '') {
  const username = extractSosUsernameFromRut(rutOrUsername) || normalizeSosLoginUsername(rutOrUsername);
  const surname = normalizeSosSurnameForPassword(apellidoOrNombre);
  const last4 = username.slice(-4);
  if (!surname || !last4) return '';
  return `${surname}${last4}`;
}

export function buildSosFirebaseAuthEmail(username = '') {
  const cleanUser = normalizeSosLoginUsername(username);
  return cleanUser ? `sos.${cleanUser}@sisbom.com` : '';
}

export function buildSosFirebaseAuthPassword(rawPassword = '') {
  const clean = String(rawPassword || '').trim().toUpperCase();
  return clean ? `${clean}_secure_sisbom` : '';
}

/**
 * Catálogo oficial de incidentes para SENTINEL SOS (comunidad):
 * La UI comunitaria muestra únicamente `nombreComunidad` y `descripcionComunidad` (SIN claves 10-X).
 * Internamente incluye `claveSugeridaCad` para pre-clasificar el incidente al llegar a SENTINEL CAD.
 */
export const SOS_INCIDENT_CATEGORIES = [
  {
    id: 'INCENDIO_ESTRUCTURAL',
    nombreComunidad: 'Incendio Estructural',
    descripcionComunidad: 'Casa, edificio, local comercial o bodega en fuego o con humo',
    claveSugeridaCad: '10-0',
    prioridad: 'CRITICA',
    color: '#ef4444'
  },
  {
    id: 'INCENDIO_FORESTAL',
    nombreComunidad: 'Incendio Forestal',
    descripcionComunidad: 'Bosque, cerro o plantación con propagación rápida',
    claveSugeridaCad: 'ALARMA FORESTAL',
    prioridad: 'CRITICA',
    color: '#f97316'
  },
  {
    id: 'INCENDIO_PASTIZAL',
    nombreComunidad: 'Incendio de Pastizal / Basura',
    descripcionComunidad: 'Pastizal, matorral, rastrojo o quema descontrolada',
    claveSugeridaCad: '10-2',
    prioridad: 'ALTA',
    color: '#f59e0b'
  },
  {
    id: 'ACCIDENTE_VEHICULAR',
    nombreComunidad: 'Accidente Vehicular',
    descripcionComunidad: 'Choque, colisión, volcamiento o atropello con posibles atrapados',
    claveSugeridaCad: '10-4',
    prioridad: 'CRITICA',
    color: '#ef4444'
  },
  {
    id: 'RESCATE_PERSONA',
    nombreComunidad: 'Rescate de Persona',
    descripcionComunidad: 'Persona atrapada, caída en altura, pozo o accidente grave',
    claveSugeridaCad: '10-3',
    prioridad: 'CRITICA',
    color: '#ec4899'
  },
  {
    id: 'EMANACION_GAS',
    nombreComunidad: 'Emanación de Gas',
    descripcionComunidad: 'Olor a gas, fuga de cilindro, cañería o sospecha de monóxido',
    claveSugeridaCad: '10-6',
    prioridad: 'ALTA',
    color: '#eab308'
  },
  {
    id: 'INCENDIO_VEHICULO',
    nombreComunidad: 'Incendio de Vehículo',
    descripcionComunidad: 'Auto, camión, bus o maquinaria agrícola en llamas',
    claveSugeridaCad: '10-1',
    prioridad: 'ALTA',
    color: '#f97316'
  },
  {
    id: 'EMERGENCIA_ELECTRICA',
    nombreComunidad: 'Emergencia Eléctrica',
    descripcionComunidad: 'Cables cortados en vía pública, poste o transformador con chispas',
    claveSugeridaCad: '10-7',
    prioridad: 'MEDIA',
    color: '#38bdf8'
  },
  {
    id: 'MATERIALES_PELIGROSOS',
    nombreComunidad: 'Derrame / Material Peligroso',
    descripcionComunidad: 'Derrame químico, combustible o sustancia tóxica o inflamable',
    claveSugeridaCad: '10-5',
    prioridad: 'ALTA',
    color: '#a855f7'
  },
  {
    id: 'OTRA_EMERGENCIA',
    nombreComunidad: 'Otra Emergencia',
    descripcionComunidad: 'Otra situación urgente que requiere apoyo de Bomberos',
    claveSugeridaCad: '10-8',
    prioridad: 'MEDIA',
    color: '#64748b'
  }
];

export function resolveSosIncidentCategory(categoryIdOrName = '') {
  const clean = String(categoryIdOrName || '').trim().toUpperCase();
  return (
    SOS_INCIDENT_CATEGORIES.find(
      (c) =>
        c.id === clean ||
        c.nombreComunidad.toUpperCase() === clean ||
        c.claveSugeridaCad === clean
    ) || SOS_INCIDENT_CATEGORIES[SOS_INCIDENT_CATEGORIES.length - 1]
  );
}

/**
 * Construye documento canónico `usuarios_sos/{idUsuarioSos}` (creado desde SENTINEL CORE).
 */
export function buildCanonicalSosUserDoc(raw = {}) {
  const nowMs = Date.now();
  const idUsuarioSos =
    normalizeSosLoginUsername(raw.idUsuarioSos || raw.usuario || '') ||
    extractSosUsernameFromRut(raw.rut || '');
  const nombreCompleto = String(
    raw.nombreCompleto ||
      [raw.nombres, raw.apellidoPaterno, raw.apellidoMaterno].filter(Boolean).join(' ') ||
      raw.nombre ||
      ''
  )
    .trim()
    .toUpperCase();

  const dirRaw = raw.direccion && typeof raw.direccion === 'object' ? raw.direccion : {};
  const geoRaw = raw.geoDomicilio && typeof raw.geoDomicilio === 'object' ? raw.geoDomicilio : (raw.geo || {});
  const vulnRaw = raw.vulnerabilidadHogar && typeof raw.vulnerabilidadHogar === 'object' ? raw.vulnerabilidadHogar : {};
  const ceRaw = raw.contactoEmergencia && typeof raw.contactoEmergencia === 'object' ? raw.contactoEmergencia : {};

  const lat = geoRaw.lat !== undefined && geoRaw.lat !== null && geoRaw.lat !== '' && !isNaN(Number(geoRaw.lat))
    ? Number(geoRaw.lat)
    : null;
  const lng = (geoRaw.lng ?? geoRaw.long) !== undefined && (geoRaw.lng ?? geoRaw.long) !== null && (geoRaw.lng ?? geoRaw.long) !== '' && !isNaN(Number(geoRaw.lng ?? geoRaw.long))
    ? Number(geoRaw.lng ?? geoRaw.long)
    : null;

  return {
    idUsuarioSos,
    rut: String(raw.rut || '').trim().toUpperCase(),
    nombreCompleto,
    nombres: String(raw.nombres || '').trim().toUpperCase(),
    apellidoPaterno: String(raw.apellidoPaterno || '').trim().toUpperCase(),
    apellidoMaterno: String(raw.apellidoMaterno || '').trim().toUpperCase(),
    telefono: formatChileanPhoneDisplay(raw.telefono || ''),
    cargo: String(raw.cargo || 'VECINO RED PREVENTIVA').trim().toUpperCase(),
    sector: String(raw.sector || '').trim().toUpperCase(),
    direccion: {
      calle: String(dirRaw.calle || (typeof raw.direccion === 'string' ? raw.direccion : '')).trim().toUpperCase(),
      numero: String(dirRaw.numero || '').trim().toUpperCase(),
      comuna: String(dirRaw.comuna || raw.comuna || '').trim().toUpperCase(),
      region: String(dirRaw.region || raw.region || '').trim().toUpperCase(),
      referenciaAcceso: String(dirRaw.referenciaAcceso || raw.referenciaAcceso || '').trim().toUpperCase()
    },
    geoDomicilio: lat !== null && lng !== null && (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
      ? { lat, lng }
      : null,
    vulnerabilidadHogar: {
      electrodependiente: Boolean(vulnRaw.electrodependiente),
      movilidadReducida: Boolean(vulnRaw.movilidadReducida),
      adultoMayorSolo: Boolean(vulnRaw.adultoMayorSolo),
      detalle: String(vulnRaw.detalle || '').trim().toUpperCase()
    },
    contactoEmergencia: {
      nombre: String(ceRaw.nombre || '').trim().toUpperCase(),
      telefono: formatChileanPhoneDisplay(ceRaw.telefono || '')
    },
    activo: raw.activo !== undefined ? Boolean(raw.activo) : true,
    authUid: String(raw.authUid || '').trim(),
    deviceId: String(raw.deviceId || '').trim(),
    tokenFcm: String(raw.tokenFcm || '').trim(),
    tokensFcm: Array.from(
      new Set(
        [
          ...(Array.isArray(raw.tokensFcm) ? raw.tokensFcm : []),
          raw.tokenFcm || ''
        ]
          .map((t) => String(t || '').trim())
          .filter((t) => t.length > 20)
      )
    ).slice(-8),
    creadoPor: String(raw.creadoPor || 'COMANDANCIA').trim().toUpperCase(),
    createdAt: Number(raw.createdAt || nowMs),
    ultimoAccesoAt: raw.ultimoAccesoAt ? Number(raw.ultimoAccesoAt) : null,
    _metaTimestamp: Number(raw._metaTimestamp || nowMs)
  };
}

export function normalizeSosUserDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const built = buildCanonicalSosUserDoc({ ...raw, idUsuarioSos: raw.idUsuarioSos || docId });
  const { contrasena, password, ...safeDoc } = built;
  return {
    ...safeDoc,
    id: safeDoc.idUsuarioSos || String(docId || '').trim(),
    _metaTimestamp: getEntityMaxTimestamp(raw) || safeDoc._metaTimestamp || 0
  };
}

/**
 * Calcula siguiente correlativo canónico `SOS-AAAA-00000` para `sos_reportes`.
 */
export function calculateNextCanonicalSosReportId(recordsOrIds = [], dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const targetYear = d.getFullYear();
  let maxSeq = 0;

  if (recordsOrIds && typeof recordsOrIds.forEach === 'function') {
    recordsOrIds.forEach((item) => {
      const rawId = typeof item === 'string' ? item : (item?.idReporte || item?.id || '');
      const m = String(rawId || '').trim().match(/^SOS-(\d{4})-(\d{1,6})$/i);
      if (m) {
        const y = parseInt(m[1], 10);
        const seq = parseInt(m[2], 10);
        if (y === targetYear && !isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });
  }

  return `SOS-${targetYear}-${String(maxSeq + 1).padStart(5, '0')}`;
}

/**
 * Genera un identificador canónico único y libre de colisiones para `sos_reportes/{idReporte}`.
 * Dado que las Reglas de Seguridad aíslan a cada vecino (`reportante.authUid == request.auth.uid`),
 * un correlativo secuencial calculado localmente colisionaría entre distintos vecinos o historiales largos.
 * Formato: `SOS-AAAA-UUUU-TTTTTTTRR` (<= 26 caracteres, compatible con Firestore Rules <= 64 y claves RTDB).
 */
export function generateUniqueCanonicalSosReportId(idUsuarioSos = '', dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const targetYear = d.getFullYear();
  const userTail =
    String(idUsuarioSos || '')
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase()
      .slice(-4)
      .padStart(4, '0') || '0000';
  const timeTail = String(Date.now()).slice(-7);
  const randTail = String(Math.floor(10 + Math.random() * 90));
  return `SOS-${targetYear}-${userTail}-${timeTail}${randTail}`;
}

/**
 * Construye documento canónico `sos_reportes/{idReporte}`.
 */
export function buildCanonicalSosReportDoc(raw = {}) {
  const nowMs = Number(raw.createdAt || Date.now()) || Date.now();
  const cat = resolveSosIncidentCategory(raw.tipoIncidenteId || raw.tipoIncidenteNombre || raw.claveSugeridaCad);
  const idReporte = String(raw.idReporte || raw.id || `SOS-${new Date(nowMs).getFullYear()}-${String(nowMs).slice(-5)}`).trim();

  const geoIncRaw = raw.geoIncidente && typeof raw.geoIncidente === 'object' ? raw.geoIncidente : {};
  const geoIncLat = Number(geoIncRaw.lat);
  const geoIncLng = Number(geoIncRaw.lng ?? geoIncRaw.long);
  const hasGeoInc = !isNaN(geoIncLat) && !isNaN(geoIncLng) && (Math.abs(geoIncLat) > 0.0001 || Math.abs(geoIncLng) > 0.0001);

  const geoRepRaw = raw.geoReportanteInicial && typeof raw.geoReportanteInicial === 'object' ? raw.geoReportanteInicial : {};
  const geoRepLat = Number(geoRepRaw.lat);
  const geoRepLng = Number(geoRepRaw.lng ?? geoRepRaw.long);
  const hasGeoRep = !isNaN(geoRepLat) && !isNaN(geoRepLng) && (Math.abs(geoRepLat) > 0.0001 || Math.abs(geoRepLng) > 0.0001);

  const repRaw = raw.reportante && typeof raw.reportante === 'object' ? raw.reportante : {};
  const rawOrigenSistema = String(raw.origenSistema || '').trim().toUpperCase();
  const geoOrigenUpper = String(geoIncRaw.origen || '').trim().toUpperCase();
  const repIdUpper = String(repRaw.idUsuarioSos || '').trim().toUpperCase();
  const repCargoUpper = String(repRaw.cargo || '').trim().toUpperCase();
  const isFromOne =
    rawOrigenSistema === 'SENTINEL_ONE' ||
    geoOrigenUpper.includes('BOMBERO_ONE') ||
    repIdUpper.startsWith('BOM_') ||
    repCargoUpper.includes('BOMBERO SENTINEL ONE');
  const origenSistema = isFromOne ? 'SENTINEL_ONE' : 'SENTINEL_SOS';

  const fotos = Array.isArray(raw.fotos)
    ? raw.fotos
        .filter((f) => f && f.url)
        .map((f) => ({
          url: String(f.url).trim(),
          storagePath: String(f.storagePath || '').trim(),
          uploadedAt: Number(f.uploadedAt || nowMs)
        }))
    : [];

  return {
    idReporte,
    origenSistema,
    estado: String(raw.estado || 'PENDIENTE').trim().toUpperCase(),
    tipoIncidenteId: cat.id,
    tipoIncidenteNombre: String(raw.tipoIncidenteNombre || cat.nombreComunidad).trim().toUpperCase(),
    claveSugeridaCad: String(raw.claveSugeridaCad || cat.claveSugeridaCad).trim().toUpperCase(),
    direccionIncidente: String(raw.direccionIncidente || '').trim().toUpperCase(),
    referenciaIncidente: String(raw.referenciaIncidente || '').trim().toUpperCase(),
    detalle: String(raw.detalle || '').trim().toUpperCase(),
    enElLugar: Boolean(raw.enElLugar),
    geoIncidente: hasGeoInc
      ? {
          lat: geoIncLat,
          lng: geoIncLng,
          accuracy: Number(geoIncRaw.accuracy ?? 12) || 12,
          origen: String(
            geoIncRaw.origen ||
              (isFromOne
                ? raw.enElLugar
                  ? 'GPS_BOMBERO_ONE'
                  : 'MAPA_BOMBERO_ONE'
                : raw.enElLugar
                  ? 'GPS_USUARIO'
                  : 'MAPA_USUARIO')
          )
            .trim()
            .toUpperCase()
        }
      : null,
    geoReportanteInicial: hasGeoRep
      ? {
          lat: geoRepLat,
          lng: geoRepLng,
          accuracy: Number(geoRepRaw.accuracy ?? 12) || 12
        }
      : null,
    reportante: {
      idUsuarioSos: String(repRaw.idUsuarioSos || '').trim(),
      authUid: String(repRaw.authUid || '').trim(),
      idRadial: String(repRaw.idRadial || '').trim().toUpperCase(),
      compania: repRaw.compania ? Number(repRaw.compania) || 0 : 0,
      rut: String(repRaw.rut || '').trim().toUpperCase(),
      nombre: String(repRaw.nombre || repRaw.nombreCompleto || '').trim().toUpperCase(),
      telefono: formatChileanPhoneDisplay(repRaw.telefono || ''),
      cargo: String(repRaw.cargo || '').trim().toUpperCase(),
      sector: String(repRaw.sector || '').trim().toUpperCase(),
      direccionDomicilio: String(repRaw.direccionDomicilio || '').trim().toUpperCase(),
      geoDomicilio: repRaw.geoDomicilio && typeof repRaw.geoDomicilio === 'object' ? repRaw.geoDomicilio : null,
      vulnerabilidadHogar:
        repRaw.vulnerabilidadHogar && typeof repRaw.vulnerabilidadHogar === 'object'
          ? repRaw.vulnerabilidadHogar
          : null
    },
    fotos,
    idServicioVinculado: raw.idServicioVinculado ? String(raw.idServicioVinculado).trim() : null,
    mensajeCentral: String(
      raw.mensajeCentral ||
        (raw.idServicioVinculado || String(raw.estado || '').trim().toUpperCase() === 'DESPACHADO'
          ? 'Bomberos al lugar'
          : '')
    ).trim(),
    motivoCierre: String(raw.motivoCierre || '').trim().toUpperCase(),
    atendidoPor: String(raw.atendidoPor || '').trim().toUpperCase(),
    createdAt: nowMs,
    atendidoAt: raw.atendidoAt ? Number(raw.atendidoAt) : null,
    finalizadoAt: raw.finalizadoAt ? Number(raw.finalizadoAt) : null,
    _metaTimestamp: Number(raw._metaTimestamp || Date.now())
  };
}

export function normalizeSosReportDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const built = buildCanonicalSosReportDoc({ ...raw, idReporte: raw.idReporte || docId });
  return {
    ...built,
    id: built.idReporte,
    _metaTimestamp: getEntityMaxTimestamp(raw) || built._metaTimestamp || 0
  };
}

/**
 * Construye y normaliza documentos de `alertas_comunidad/{idAlerta}` y sus respuestas rápidas.
 */
export function buildCanonicalCommunityAlertDoc(raw = {}) {
  const nowMs = Number(raw.createdAt || Date.now()) || Date.now();
  const idAlerta = String(raw.idAlerta || raw.id || `ALR-SOS-${nowMs}`).trim();
  const geoRaw = raw.geoObjetivo && typeof raw.geoObjetivo === 'object' ? raw.geoObjetivo : {};
  const psRaw = raw.puntoSeguro && typeof raw.puntoSeguro === 'object' ? raw.puntoSeguro : {};

  return {
    idAlerta,
    tipo: String(raw.tipo || 'EVACUACION').trim().toUpperCase(), // EVACUACION | PREVENTIVA | PELIGRO_HUMO | CORTE_RUTA | INFORMATIVA
    severidad: String(raw.severidad || (String(raw.tipo || 'EVACUACION').toUpperCase() === 'EVACUACION' ? 'CRITICA' : 'ALTA')).trim().toUpperCase(),
    titulo: String(raw.titulo || 'ALERTA OFICIAL DE EMERGENCIA').trim().toUpperCase(),
    mensaje: String(raw.mensaje || '').trim(),
    instrucciones: String(raw.instrucciones || '').trim(),
    sectoresDestino: Array.isArray(raw.sectoresDestino) && raw.sectoresDestino.length > 0
      ? raw.sectoresDestino.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)
      : ['TODOS'],
    geoObjetivo: !isNaN(Number(geoRaw.lat)) && !isNaN(Number(geoRaw.lng ?? geoRaw.long))
      ? {
          lat: Number(geoRaw.lat),
          lng: Number(geoRaw.lng ?? geoRaw.long),
          radioMetros: Number(geoRaw.radioMetros || 1000) || 1000
        }
      : null,
    puntoSeguro: !isNaN(Number(psRaw.lat)) && !isNaN(Number(psRaw.lng ?? psRaw.long))
      ? {
          nombre: String(psRaw.nombre || 'PUNTO DE REUNIÓN SEGURO').trim().toUpperCase(),
          lat: Number(psRaw.lat),
          lng: Number(psRaw.lng ?? psRaw.long)
        }
      : null,
    idServicio: raw.idServicio ? String(raw.idServicio).trim() : null,
    emitidoPor: String(raw.emitidoPor || 'CENTRAL DE ALARMAS').trim().toUpperCase(),
    activa: raw.activa !== undefined ? Boolean(raw.activa) : true,
    createdAt: nowMs,
    expiraAt: raw.expiraAt ? Number(raw.expiraAt) : null,
    finalizadaAt: raw.finalizadaAt ? Number(raw.finalizadaAt) : null,
    _metaTimestamp: Number(raw._metaTimestamp || nowMs)
  };
}

export function normalizeCommunityAlertDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const built = buildCanonicalCommunityAlertDoc({ ...raw, idAlerta: raw.idAlerta || docId });
  return {
    ...built,
    id: built.idAlerta,
    _metaTimestamp: getEntityMaxTimestamp(raw) || built._metaTimestamp || 0
  };
}

export function buildCanonicalCommunityAlertResponseDoc(raw = {}) {
  const nowMs = Date.now();
  const rawEstado = String(raw.estado || 'A_SALVO').trim().toUpperCase();
  const estado =
    rawEstado === 'NECESITA_AYUDA'
      ? 'NECESITA_AYUDA'
      : rawEstado === 'EVACUANDO'
        ? 'EVACUANDO'
        : 'A_SALVO';
  const geoRaw = raw.geo && typeof raw.geo === 'object' ? raw.geo : {};
  const lat = Number(geoRaw.lat);
  const lng = Number(geoRaw.lng ?? geoRaw.long);
  const hasGeo = !isNaN(lat) && !isNaN(lng) && (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001);

  return {
    idAlerta: String(raw.idAlerta || '').trim(),
    idUsuarioSos: String(raw.idUsuarioSos || '').trim(),
    authUid: String(raw.authUid || '').trim(),
    nombreCompleto: String(raw.nombreCompleto || raw.nombre || '').trim().toUpperCase(),
    telefono: formatChileanPhoneDisplay(raw.telefono || ''),
    sector: String(raw.sector || '').trim().toUpperCase(),
    estado,
    vulnerabilidadHogar:
      raw.vulnerabilidadHogar && typeof raw.vulnerabilidadHogar === 'object' ? raw.vulnerabilidadHogar : null,
    geo: hasGeo ? { lat, lng, accuracy: Number(geoRaw.accuracy ?? 12) || 12 } : null,
    nota: String(raw.nota || '').trim().toUpperCase(),
    timestamp: Number(raw.timestamp || nowMs),
    _metaTimestamp: Number(raw._metaTimestamp || nowMs)
  };
}

export function normalizeCommunityAlertResponseDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const built = buildCanonicalCommunityAlertResponseDoc({ ...raw, idUsuarioSos: raw.idUsuarioSos || docId });
  return {
    ...built,
    id: built.idUsuarioSos || String(docId || '').trim(),
    _metaTimestamp: getEntityMaxTimestamp(raw) || built._metaTimestamp || 0
  };
}

/**
 * Genera la clave canónica en RTDB (`telemetria/sos/{key}`) para transmitir el GPS en vivo
 * de una persona que presionó "NECESITO AYUDA" ante una alerta comunitaria de evacuación.
 */
export function buildSosEvacHelpRtdbKey(idAlerta, idUsuarioSos) {
  const cleanAlert = String(idAlerta || '').trim().replace(/[.#$/[\]\s]/g, '_');
  const cleanUser = String(idUsuarioSos || '').trim().replace(/[.#$/[\]\s]/g, '_');
  if (!cleanAlert || !cleanUser) return '';
  return `EVAC_${cleanAlert}_${cleanUser}`;
}

/**
 * Construye y normaliza una orden canónica de llamada saliente remota desde `SENTINEL CAD`
 * hacia el dispositivo Android de `SENTINEL LINK` (`llamadas/central_saliente`).
 */
export function buildCanonicalOutboundCallOrderDoc(raw = {}) {
  const nowMs = Number(raw.timestamp || Date.now()) || Date.now();
  const idOrden = String(raw.idOrden || raw.id || `DIAL-${nowMs}`).trim();
  return {
    idOrden,
    telefono: sanitizeChileanPhone(raw.telefono || raw.phone || ''),
    nombreDestino: String(raw.nombreDestino || raw.nombre || '').trim().toUpperCase(),
    idReporte: String(raw.idReporte || '').trim(),
    origen: String(raw.origen || 'SENTINEL_CAD_SOS').trim().toUpperCase(),
    operador: String(raw.operador || '').trim().toUpperCase(),
    estado: String(raw.estado || 'PENDIENTE').trim().toUpperCase(),
    timestamp: nowMs,
    _metaTimestamp: Number(raw._metaTimestamp || nowMs)
  };
}

export function normalizeOutboundCallOrderDoc(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const built = buildCanonicalOutboundCallOrderDoc(raw);
  return {
    ...built,
    _metaTimestamp: getEntityMaxTimestamp(raw) || built._metaTimestamp || 0
  };
}

// ============================================================================
// 14. IDENTIFICACIÓN Y LIBERACIÓN TRANSVERSAL DE PERSONAL EN SALIDAS / SERVICIOS
//     (CAD ↔ NAV ↔ ONE ↔ SCI)
// ============================================================================

const EXTERNAL_NON_FIREFIGHTER_ROLES_SET = new Set([
  'BRIGADIER',
  'BRIGADIERES',
  'PER. SALUD',
  'PER SALUD',
  'PERSONAL DE SALUD',
  'PACIENTE',
  'PACIENTES',
  'ACOMPAÑANTE',
  'ACOMPANANTE',
  'ACOMPAÑANTES',
  'ACOMPANANTES',
  'CIVIL',
  'CIVILES',
  'TENS',
  'MÉDICO',
  'MEDICO',
  'PARAMÉDICO',
  'PARAMEDICO'
]);

function normalizePersonComparisonText(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function isExternalNonFirefighterToken(raw = '') {
  const clean = normalizePersonComparisonText(raw);
  if (!clean) return false;
  if (EXTERNAL_NON_FIREFIGHTER_ROLES_SET.has(clean)) return true;
  if (
    clean.startsWith('BRIGADIER') ||
    clean.includes('PER. SALUD') ||
    clean.includes('PER SALUD') ||
    clean.includes('PERSONAL DE SALUD') ||
    clean.startsWith('PACIENT') ||
    clean.startsWith('ACOMPA') ||
    clean.startsWith('CIVIL')
  ) {
    return true;
  }
  return false;
}

/**
 * Determina si una salida en `bitacora` ya retornó al cuartel (`6-10`) o quedó disponible (`6-8`),
 * momento en el cual finaliza la participación activa y el GPS de los bomberos identificados en ella.
 */
export function isBitacoraSalidaReturnedOrClosed(bitDoc = null) {
  if (!bitDoc || typeof bitDoc !== 'object') return true;
  const h68 = Number(bitDoc?.tiempos?.h68 ?? bitDoc?.h68 ?? bitDoc?.epoch68 ?? 0);
  const h610 = Number(bitDoc?.tiempos?.h610 ?? bitDoc?.h610 ?? bitDoc?.epoch610 ?? 0);
  if ((!isNaN(h68) && h68 > 0) || (!isNaN(h610) && h610 > 0)) return true;

  const st = String(bitDoc?.unitStatus || bitDoc?.status || bitDoc?.estadoMovil || '')
    .trim()
    .toLowerCase();
  if (st === '6-8' || st === '6-10' || st === 'finalizado' || st === 'disponible' || st === 'en cuartel') {
    // Ojo: en bitácoras recién creadas desde algunos flujos legacy `estadoMovil` puede venir vacío o '6-0';
    // si aún no tiene `h60` ni salida y dice 'en cuartel' sin `h610`/`h68`, verificar tiempos textuales:
    if (st === 'en cuartel') {
      const has60 = Number(bitDoc?.tiempos?.h60 ?? bitDoc?.h60 ?? bitDoc?.epoch60 ?? 0) > 0;
      if (has60 && !bitDoc?.hora610 && !bitDoc?.time610 && !bitDoc?.hora68 && !bitDoc?.time68) {
        return false;
      }
    }
    return true;
  }

  const str68 = String(bitDoc?.hora68 || bitDoc?.time68 || '').trim();
  const str610 = String(bitDoc?.hora610 || bitDoc?.time610 || '').trim();
  if ((str68 && str68 !== '--:--' && str68 !== '-') || (str610 && str610 !== '--:--' && str610 !== '-')) {
    return true;
  }
  return false;
}

/**
 * Empareja cualquier representación de un bombero identificado en `CAD`, `NAV` o `ONE`
 * (objeto `{ idRegistro, idRadial, nombre }`, radial `"12"` / `"012"`, `"12 - JUAN PÉREZ"` o nombre)
 * contra el listado `personnelList` de la institución.
 */
export function matchPersonTokenToPersonnelDoc(rawTokenOrObj, personnelList = []) {
  if (!rawTokenOrObj || !Array.isArray(personnelList) || personnelList.length === 0) return null;

  let candReg = '';
  let candRad = '';
  let candName = '';

  if (typeof rawTokenOrObj === 'object') {
    if (rawTokenOrObj.isExternal) return null;
    candReg = String(rawTokenOrObj.idRegistro ?? rawTokenOrObj.bomberoId ?? '').trim();
    const rawRadField = String(rawTokenOrObj.idRadial ?? rawTokenOrObj.codigoRadial ?? rawTokenOrObj.id ?? '').trim();
    const rawNameField = String(rawTokenOrObj.nombre ?? rawTokenOrObj.nombreBombero ?? '').trim();

    if (isExternalNonFirefighterToken(rawRadField) || isExternalNonFirefighterToken(rawNameField)) {
      return null;
    }

    const sepMatch = rawRadField.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/i);
    if (sepMatch) {
      candRad = sepMatch[1].trim().toUpperCase();
      candName = rawNameField || sepMatch[2].trim();
    } else {
      candRad = rawRadField.toUpperCase();
      candName = rawNameField;
    }
  } else {
    const rawStr = String(rawTokenOrObj).trim();
    if (!rawStr || rawStr.toUpperCase() === '[OBJECT OBJECT]' || rawStr.toUpperCase() === 'S/R') {
      return null;
    }
    if (isExternalNonFirefighterToken(rawStr)) return null;

    const sepMatch = rawStr.match(/^([A-Z0-9-]+)\s*(?:•|-)\s*(.+)$/i);
    if (sepMatch) {
      candRad = sepMatch[1].trim().toUpperCase();
      candName = sepMatch[2].trim();
    } else {
      candRad = rawStr.toUpperCase();
      candName = rawStr;
    }
  }

  // 1. Coincidencia exacta por idRegistro explícito
  if (candReg) {
    const byReg = personnelList.find(
      (p) => String(p?.idRegistro ?? p?.id ?? '').trim() === candReg
    );
    if (byReg) return byReg;
  }

  // 2. Coincidencia exacta por idRadial (y equivalencia numérica sin ceros a la izquierda: "05" === "5")
  if (candRad && candRad !== 'S/R') {
    const exactRad = personnelList.find((p) => {
      const pRad = String(p?.idRadial ?? p?.numeroRadial ?? p?.nRadial ?? p?.radio ?? '').trim().toUpperCase();
      return pRad && pRad === candRad;
    });
    if (exactRad) return exactRad;

    if (/^\d+$/.test(candRad)) {
      const candNum = parseInt(candRad, 10);
      const numRad = personnelList.find((p) => {
        const pRad = String(p?.idRadial ?? p?.numeroRadial ?? '').trim();
        return /^\d+$/.test(pRad) && parseInt(pRad, 10) === candNum;
      });
      if (numRad) return numRad;
    }

    // Respaldo: si se pasó un idRegistro directamente como string (ej. en `asistentes`)
    const byRegFallback = personnelList.find(
      (p) => String(p?.idRegistro ?? p?.id ?? '').trim().toUpperCase() === candRad
    );
    if (byRegFallback) return byRegFallback;
  }

  // 3. Coincidencia por nombre completo o nombre corto normalizado si no tenía radial válido
  const normCandName = normalizePersonComparisonText(candName);
  if (normCandName && normCandName.length >= 5 && !/^\d+$/.test(normCandName)) {
    const byFullName = personnelList.find((p) => {
      const pFull = normalizePersonComparisonText(
        p?.nombreBombero || p?.nombre || `${p?.nombres || ''} ${p?.apellidos || ''}`
      );
      return pFull && pFull === normCandName;
    });
    if (byFullName) return byFullName;

    const shortMatches = personnelList.filter((p) => {
      const pShort = normalizePersonComparisonText(
        formatShortPersonName(p?.nombreBombero || p?.nombre || '')
      );
      return pShort && pShort === normCandName;
    });
    if (shortMatches.length === 1) return shortMatches[0];
  }

  return null;
}


/**
 * Extrae todos los bomberos identificados (Conductor, OBAC, Tripulación y Asistentes)
 * desde un objeto `unit`, `bitacora` o `despacho`, emparejándolos contra `personnelList`.
 */
export function extractIdentifiedPersonnelFromSalida(unitOrBitDoc, personnelList = []) {
  if (!unitOrBitDoc || typeof unitOrBitDoc !== 'object') return [];
  const rawTokens = [];

  const pushIfPresent = (val) => {
    if (val !== undefined && val !== null && val !== '') {
      rawTokens.push(val);
    }
  };

  pushIfPresent(unitOrBitDoc.conductorObj);
  pushIfPresent(unitOrBitDoc.conductor);
  pushIfPresent(unitOrBitDoc.driverRad);
  pushIfPresent(unitOrBitDoc.conductorRadial);
  pushIfPresent(unitOrBitDoc.obacObj);
  pushIfPresent(unitOrBitDoc.obac);
  pushIfPresent(unitOrBitDoc.obacRad);
  pushIfPresent(unitOrBitDoc.obacRadial);
  pushIfPresent(unitOrBitDoc.aCargo);

  const arrayFields = [
    unitOrBitDoc.tripulacion,
    unitOrBitDoc.crewMembers,
    unitOrBitDoc.bomberos,
    unitOrBitDoc.listaBomberos,
    unitOrBitDoc.asistentes
  ];
  arrayFields.forEach((arr) => {
    if (Array.isArray(arr)) {
      arr.forEach((item) => pushIfPresent(item));
    }
  });

  const matchedById = new Map();
  rawTokens.forEach((tok) => {
    const pDoc = matchPersonTokenToPersonnelDoc(tok, personnelList);
    if (pDoc) {
      const docId = String(pDoc.idRegistro ?? pDoc.id ?? '').trim();
      if (docId && !matchedById.has(docId)) {
        matchedById.set(docId, pDoc);
      }
    }
  });

  return Array.from(matchedById.values());
}

/**
 * Verifica si un bombero (`user`) figura identificado como Conductor, OBAC o Tripulante
 * en alguna salida `bitacora` actualmente abierta (sin `6-10` ni `6-8`).
 * Soporta `options` opcionales retrocompatibles (`{ finalizedServiceIdsSet, activeServiceIdsSet, vehiclesList }`)
 * para descartar bitácoras huérfanas cuyo despacho padre ya fue finalizado o cuyo carro ya retornó a `"0"`.
 */
export function isFirefighterIdentifiedInOpenSalida(user = null, bitacorasMapOrList = null, options = {}) {
  const emptyResult = { active: false, idServicio: '', idSalida: '', carro: '' };
  if (!user || typeof user !== 'object' || !bitacorasMapOrList) return emptyResult;

  const finalizedSet = options?.finalizedServiceIdsSet instanceof Set ? options.finalizedServiceIdsSet : null;
  const activeSet = options?.activeServiceIdsSet instanceof Set ? options.activeServiceIdsSet : null;
  const vehiclesList = Array.isArray(options?.vehiclesList) ? options.vehiclesList : null;
  const nowMs = Date.now();
  const MAX_UNCONFIRMED_ORPHAN_AGE_MS = 18 * 60 * 60 * 1000;

  const myRegId = String(user.idRegistro ?? user.id ?? '').trim();
  const myRadial = String(user.idRadial ?? user.codigoRadial ?? '').trim().toUpperCase();
  const myRadialNum = /^\d+$/.test(myRadial) ? parseInt(myRadial, 10) : null;
  const myNormName = normalizePersonComparisonText(user.nombreBombero || user.nombre || '');
  const myShortName = normalizePersonComparisonText(formatShortPersonName(user.nombreBombero || user.nombre || ''));

  const matchesMe = (tok) => {
    if (!tok) return false;
    if (typeof tok === 'object') {
      if (tok.isExternal) return false;
      const tReg = String(tok.idRegistro ?? tok.bomberoId ?? '').trim();
      if (myRegId && tReg && tReg === myRegId) return true;
    }
    const tRad = extractPersonRadial(tok).trim().toUpperCase();
    if (myRadial && tRad) {
      if (tRad === myRadial) return true;
      if (myRadialNum !== null && /^\d+$/.test(tRad) && parseInt(tRad, 10) === myRadialNum) return true;
    }
    const tName = normalizePersonComparisonText(extractPersonName(tok));
    if (tName && tName.length >= 5 && !isExternalNonFirefighterToken(tName)) {
      if (myNormName && tName === myNormName) return true;
      if (myShortName && myShortName.length >= 5 && tName === myShortName) return true;
    }
    return false;
  };

  let found = null;
  const inspectDoc = (b) => {
    if (found || !b || typeof b !== 'object') return;
    if (isBitacoraSalidaReturnedOrClosed(b)) return;
    // Ignorar borradores sin hora de salida 6-0
    const ts60 = Number(b?.tiempos?.h60 ?? b?.h60 ?? b?.epoch60 ?? 0) || 0;
    const has60 = ts60 > 0 || Boolean(String(b?.hora60 || b?.departureTime || '').trim());
    if (!has60) return;

    const rawParentSvc = String(b.idServicio || b.idDespacho || '').trim();
    const upperParentSvc = rawParentSvc.toUpperCase();
    const isDispatchPattern = /^\d{4}-\d+$/.test(upperParentSvc);

    // 1. Si el despacho padre ya fue finalizado o no figura entre los despachos activos, esta bitácora es huérfana
    if (upperParentSvc) {
      if (finalizedSet && finalizedSet.has(upperParentSvc)) return;
      if (isDispatchPattern && activeSet && !activeSet.has(upperParentSvc)) return;
    }

    const lastActivityTs = Math.max(
      ts60,
      Number(b?.tiempos?.h63 ?? b?.h63 ?? 0) || 0,
      Number(b?.tiempos?.h69 ?? b?.h69 ?? 0) || 0,
      Number(b?.tiempos?.h615 ?? b?.h615 ?? 0) || 0,
      Number(b?._metaTimestamp || 0) || 0
    );

    // 2. Si el carro ya figura disponible en cuartel (`enServicio === "0"`) con timestamp posterior (o fuera de ventana de vuelo de 90s), no reinyectar servicio
    const carro = String(b.carro || b.idCarro || '').trim().toUpperCase();
    const carroNorm = carro.replace(/-/g, '');
    if (vehiclesList && carroNorm) {
      const vDoc = vehiclesList.find(
        (v) => String(v?.idCarro || v?.id || '').replace(/-/g, '').trim().toUpperCase() === carroNorm
      );
      if (vDoc) {
        const vServ = String(vDoc.enServicio ?? '0').trim().toUpperCase();
        const vMeta = Number(vDoc._metaTimestamp || 0) || 0;
        if ((!vServ || vServ === '0' || vServ === '0-9') && ((vMeta > 0 && lastActivityTs > 0 && vMeta > lastActivityTs) || (lastActivityTs > 0 && (nowMs - lastActivityTs) > 90000))) {
          return;
        }
      }
    }

    // 3. Salvaguarda universal contra bitácoras huérfanas antiguas (>18h sin actividad y sin despacho activo vivo)
    const isConfirmedLiveDispatch = Boolean(upperParentSvc && activeSet && activeSet.has(upperParentSvc));
    if (!isConfirmedLiveDispatch && lastActivityTs > 0 && (nowMs - lastActivityTs) > MAX_UNCONFIRMED_ORPHAN_AGE_MS) {
      return;
    }

    const candidates = [
      b.conductorObj,
      b.conductor,
      b.driverRad,
      b.obacObj,
      b.obac,
      b.obacRad,
      ...(Array.isArray(b.tripulacion) ? b.tripulacion : []),
      ...(Array.isArray(b.crewMembers) ? b.crewMembers : [])
    ];

    if (candidates.some(matchesMe)) {
      const idSalida = String(b.idSalida || b.ID || b.id || '').trim();
      const idServicio = String(b.idServicio || b.idDespacho || b.clave || idSalida).trim();
      found = {
        active: true,
        idServicio: idServicio || idSalida,
        idSalida,
        carro
      };
    }
  };

  if (Array.isArray(bitacorasMapOrList)) {
    bitacorasMapOrList.forEach(inspectDoc);
  } else if (typeof bitacorasMapOrList.forEach === 'function') {
    bitacorasMapOrList.forEach(inspectDoc);
  } else if (typeof bitacorasMapOrList === 'object') {
    Object.values(bitacorasMapOrList).forEach(inspectDoc);
  }

  return found || emptyResult;
}

// ============================================================================
// DELIMITACIÓN DE SECTORES GEOGRÁFICOS EN MAPA (`configuracion/sectores_mapa`)
// ============================================================================

/**
 * Normaliza un sector delimitado por polígono en el mapa táctico de SENTINEL CAD.
 */
export function normalizeMapSectorPolygon(raw = {}, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const nombre = String(raw.nombre || raw.name || '').trim().toUpperCase();
  if (!nombre) return null;

  const rawPoints = Array.isArray(raw.puntos)
    ? raw.puntos
    : Array.isArray(raw.points)
      ? raw.points
      : Array.isArray(raw.coordenadas)
        ? raw.coordenadas
        : [];

  const puntos = rawPoints
    .map((pt) => {
      if (Array.isArray(pt) && pt.length >= 2) {
        return { lat: Number(pt[0]), lng: Number(pt[1]) };
      }
      if (pt && typeof pt === 'object') {
        return { lat: Number(pt.lat ?? pt.latitude), lng: Number(pt.lng ?? pt.lon ?? pt.longitude) };
      }
      return null;
    })
    .filter((pt) => pt && !isNaN(pt.lat) && !isNaN(pt.lng) && (Math.abs(pt.lat) > 0.001 || Math.abs(pt.lng) > 0.001));

  if (puntos.length < 3) return null;

  return {
    id: String(raw.id || `SEC-${idx + 1}`).trim(),
    nombre,
    color: String(raw.color || '#f59e0b').trim() || '#f59e0b',
    puntos,
    createdAt: Number(raw.createdAt || Date.now()),
    updatedAt: Number(raw.updatedAt || raw.createdAt || Date.now())
  };
}

/**
 * Normaliza la lista completa del documento `configuracion/sectores_mapa`.
 */
export function normalizeMapSectorsDoc(rawDoc = {}) {
  const list = Array.isArray(rawDoc)
    ? rawDoc
    : Array.isArray(rawDoc?.sectores)
      ? rawDoc.sectores
      : [];
  return list
    .map((item, idx) => normalizeMapSectorPolygon(item, idx))
    .filter(Boolean);
}

/**
 * Algoritmo Ray-Casting exacto para determinar si `(lat, lng)` cae dentro de un polígono `puntos`.
 */
export function isPointInSectorPolygon(lat, lng, puntos = []) {
  const y = Number(lat);
  const x = Number(lng);
  if (isNaN(y) || isNaN(x) || !Array.isArray(puntos) || puntos.length < 3) return false;

  let inside = false;
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    const yi = Number(puntos[i].lat);
    const xi = Number(puntos[i].lng);
    const yj = Number(puntos[j].lat);
    const xj = Number(puntos[j].lng);
    if (isNaN(yi) || isNaN(xi) || isNaN(yj) || isNaN(xj)) continue;

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function estimatePolygonRelativeArea(puntos = []) {
  if (!Array.isArray(puntos) || puntos.length < 3) return Infinity;
  let area = 0;
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    area +=
      (Number(puntos[j].lng) + Number(puntos[i].lng)) *
      (Number(puntos[j].lat) - Number(puntos[i].lat));
  }
  return Math.abs(area / 2);
}

/**
 * Encuentra el sector delimitado que contiene `(lat, lng)`.
 * Si hay sectores anidados/superpuestos, prioriza el polígono más específico (menor área).
 */
export function findMatchingMapSector(lat, lng, sectores = []) {
  if (!Array.isArray(sectores) || sectores.length === 0) return null;
  const normalized = sectores
    .map((s, i) => (s?.puntos ? s : normalizeMapSectorPolygon(s, i)))
    .filter(Boolean);

  const matches = normalized.filter((sec) => isPointInSectorPolygon(lat, lng, sec.puntos));
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  matches.sort((a, b) => estimatePolygonRelativeArea(a.puntos) - estimatePolygonRelativeArea(b.puntos));
  return matches[0];
}

/**
 * Combina la vía/calle/POI geocodificada con el nombre oficial del Sector delimitado en CAD,
 * reemplazando barrios/aldeas erróneas de OpenStreetMap (ej. `"CAMPANARIO, LA DEHESA ABAJO"` -> `"CAMPANARIO, VILLA CARRANZA"`).
 */
export function applyDelimitedSectorToAddress(streetOrPoiPart = '', sectorName = '') {
  const cleanSector = String(sectorName || '').trim().toUpperCase();
  const cleanStreet = String(streetOrPoiPart || '')
    .split(',')[0]
    .trim()
    .toUpperCase();

  if (!cleanSector) return cleanStreet;
  if (!cleanStreet || cleanStreet.startsWith('COORD:')) {
    return `SECTOR ${cleanSector}`;
  }
  if (cleanStreet.includes(cleanSector)) {
    return cleanStreet;
  }
  return `${cleanStreet}, ${cleanSector}`;
}

// ============================================================================
// CLAVES DE APOYO 10-12 ("10-12 x 10-0", "10-12 x 10-2", etc.)
// ============================================================================
export const CHILEAN_SUPPORT_1012_SUBKEYS = [
  { key: '10-0', short: '10-0', desc: 'Incendio Estructural' },
  { key: '10-1', short: '10-1', desc: 'Incendio Vehicular' },
  { key: '10-2', short: '10-2', desc: 'Pastizales / Basura' },
  { key: '10-3', short: '10-3', desc: 'Rescate Personas' },
  { key: '10-4', short: '10-4', desc: 'Rescate Vehicular' },
  { key: '10-5', short: '10-5', desc: 'Hazmat' },
  { key: '10-6', short: '10-6', desc: 'Emanación Gas' },
  { key: '10-7', short: '10-7', desc: 'Eléctrico' },
  { key: '10-8', short: '10-8', desc: 'No Clasificado' },
  { key: '10-9', short: '10-9', desc: 'Otros Servicios' },
  { key: '10-10', short: '10-10', desc: 'Rebrote' },
  { key: '10-30', short: '10-30', desc: 'Incendio Declarado' },
  { key: 'ALARMA FORESTAL', short: 'FORESTAL', desc: 'Alarma Forestal' }
];

export function extractSupport1012SubKey(rawClave = '', explicitSupportKey = '') {
  const explicitClean = String(explicitSupportKey || '').trim().toUpperCase();
  if (explicitClean && explicitClean !== '10-12') {
    return explicitClean;
  }
  const str = String(rawClave || '').trim();
  const match = str.match(/^10-12\s*[xX]\s*(.+)$/i);
  if (match && match[1]) {
    return String(match[1]).trim().toUpperCase();
  }
  const parenMatch = str.match(/^10-12\s*\((.+)\)$/i);
  if (parenMatch && parenMatch[1]) {
    return String(parenMatch[1]).trim().toUpperCase();
  }
  return '';
}

export function formatSupport1012Key(supportSubKey = '') {
  const cleanSub = String(supportSubKey || '')
    .replace(/^10-12\s*[xX]\s*/i, '')
    .trim()
    .toUpperCase();
  if (!cleanSub || cleanSub === '10-12') {
    return '10-12';
  }
  return `10-12 x ${cleanSub}`;
}

// ============================================================================
// TELEMETRÍA DE MONITOR MULTIPARÁMETRO (EDAN iM20 — LAN WI-FI NAV + RTDB)
// ============================================================================
/**
 * Calcula la Presión Arterial Media (PAM / MAP en mmHg) a partir de PAS y PAD:
 * PAM = round((PAS + 2 * PAD) / 3)
 */
export function calculateMeanArterialPressure(paSist, paDiast) {
  if (paSist === null || paSist === undefined || paSist === '') return null;
  if (paDiast === null || paDiast === undefined || paDiast === '') return null;
  const s = Number(String(paSist).replace(',', '.').trim());
  const d = Number(String(paDiast).replace(',', '.').trim());
  if (!Number.isFinite(s) || !Number.isFinite(d)) return null;
  if (s < 25 || s > 320 || d < 10 || d > 240 || s < d) return null;
  return Math.round((s + 2 * d) / 3);
}

function sanitizeVitalMetricRange(val, min, max, decimals = 0) {
  if (val === null || val === undefined || val === '') return '';
  const str = String(val).replace(',', '.').trim();
  if (!str || str === '--' || str === '-1' || str === '-100') return '';
  const num = Number(str);
  if (!Number.isFinite(num) || num < min || num > max) return '';
  return decimals > 0 ? num.toFixed(decimals).replace(/\.0+$/, (m) => (decimals === 1 ? '.0' : m)) : String(Math.round(num));
}

export function normalizePatientMonitorTelemetry(idCarroKey = '', raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cleanUnit = String(src.idCarro || idCarroKey || '')
    .trim()
    .toUpperCase()
    .replace(/^MON_/, '');

  const now = Date.now();
  const updatedAt = Number(src.updatedAt || src.timestamp || 0) || 0;
  const lastNibpAt = Number(src.lastNibpAt || 0) || 0;
  const isNibpStale = lastNibpAt > 0 && now - lastNibpAt > 20 * 60_000;

  const fc = sanitizeVitalMetricRange(src.fc ?? src.hr ?? src.pr, 15, 300, 0);
  const fr = sanitizeVitalMetricRange(src.fr ?? src.rr ?? src.resp, 2, 120, 0);
  const paSist = isNibpStale ? '' : sanitizeVitalMetricRange(src.paSist ?? src.nibpSys ?? src.sys, 25, 320, 0);
  const paDiast = isNibpStale ? '' : sanitizeVitalMetricRange(src.paDiast ?? src.nibpDia ?? src.dia, 10, 240, 0);
  const explicitPam = isNibpStale ? '' : sanitizeVitalMetricRange(src.pam ?? src.nibpMap ?? src.map, 15, 260, 0);
  const computedPam = !explicitPam && paSist && paDiast ? calculateMeanArterialPressure(paSist, paDiast) : null;
  const pam = explicitPam || (computedPam ? String(computedPam) : '');
  const satO2 = sanitizeVitalMetricRange(src.satO2 ?? src.spo2, 10, 100, 0);
  const temp = sanitizeVitalMetricRange(src.temp ?? src.temperatura ?? src.t1, 24, 45, 1);
  const etco2 = sanitizeVitalMetricRange(src.etco2, 1, 150, 0);

  const solicitudNibpAt = Number(src.solicitudNibpAt || 0) || 0;
  const solicitudNibpPor = String(src.solicitudNibpPor || '').trim();
  const alertaCriticaAt = Number(src.alertaCriticaAt || 0) || 0;
  const alertaCriticaMotivo = String(src.alertaCriticaMotivo || '').trim();
  const rawCritActive = Boolean(src.alertaCriticaActiva);
  const alertaCriticaActiva =
    rawCritActive && alertaCriticaAt > 0 && now - alertaCriticaAt <= 300_000;
  const isFresh = updatedAt > 0 && now - updatedAt <= 45_000;
  const hasAnyVital = Boolean(fc || fr || paSist || paDiast || pam || satO2 || temp);
  const isActuallyConnected = Boolean(
    hasAnyVital &&
      (src.conectado ?? src.connected ?? isFresh) &&
      (updatedAt === 0 || now - updatedAt <= 60_000)
  );

  return {
    idCarro: cleanUnit,
    modelo: String(src.modelo || src.model || 'EDAN iM20').trim(),
    monitorIp: String(src.monitorIp || '').trim(),
    navGatewayIp: String(src.navGatewayIp || src.hotspotIp || '').trim(),
    tcpPort: Number(src.tcpPort || 2575) || 2575,
    conectado: isActuallyConnected,
    isFresh,
    hasAnyVital,
    fc,
    fr,
    paSist,
    paDiast,
    pam,
    satO2,
    temp,
    etco2,
    updatedAt,
    lastNibpAt,
    solicitudNibpAt,
    solicitudNibpPor,
    alertaCriticaActiva,
    alertaCriticaMotivo: alertaCriticaActiva ? alertaCriticaMotivo : '',
    alertaCriticaAt,
    origen: String(src.origen || 'RTDB').trim()
  };
}

function parseClinicalNumber(val, min, max) {
  if (val === null || val === undefined || val === '') return null;
  const str = String(val).replace(',', '.').trim();
  if (!str || str === '--' || str === '-1' || str === '-100') return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

/**
 * Evaluador clínico transversal de Gravedad Prehospitalaria (SENTINEL MED + SENTINEL NAV)
 * alineado con el Curso de Soporte Vital Básico (SVB) de la Academia Nacional de Bomberos de Chile (ANB).
 *
 * Evalúa simultáneamente telemetría en vivo del monitor (EDAN iM20), última fila de signos vitales
 * de la Hoja de Atención, Escala de Coma de Glasgow, Escala de Cincinnati, Triage ROJO y alerta manual PCR/DEA.
 */
export function evaluatePatientCriticalSeverity(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const rawMonitor = src.monitor && typeof src.monitor === 'object' ? src.monitor : null;
  const mon = rawMonitor ? normalizePatientMonitorTelemetry(rawMonitor.idCarro || '', rawMonitor) : null;
  const now = Date.now();
  const monVitalsUsable = Boolean(
    mon &&
      mon.hasAnyVital &&
      (mon.isFresh || (mon.conectado && mon.updatedAt === 0))
  );

  const vital = src.vital && typeof src.vital === 'object' ? src.vital : null;

  const fc =
    (monVitalsUsable ? parseClinicalNumber(mon.fc, 15, 300) : null) ??
    parseClinicalNumber(vital?.fc, 15, 300);
  const satO2 =
    (monVitalsUsable ? parseClinicalNumber(mon.satO2, 10, 100) : null) ??
    parseClinicalNumber(vital?.spo2 ?? vital?.satO2, 10, 100);
  const paSist =
    (monVitalsUsable ? parseClinicalNumber(mon.paSist, 25, 320) : null) ??
    parseClinicalNumber(vital?.paSistolica ?? vital?.paSist, 25, 320);
  const paDiast =
    (monVitalsUsable ? parseClinicalNumber(mon.paDiast, 10, 240) : null) ??
    parseClinicalNumber(vital?.paDiastolica ?? vital?.paDiast, 10, 240);
  const explicitPam =
    (monVitalsUsable ? parseClinicalNumber(mon.pam, 15, 260) : null) ??
    parseClinicalNumber(vital?.pam ?? vital?.paMedia, 15, 260);
  const pam =
    explicitPam ??
    (paSist !== null && paDiast !== null ? calculateMeanArterialPressure(paSist, paDiast) : null);
  const fr =
    (monVitalsUsable ? parseClinicalNumber(mon.fr, 1, 120) : null) ??
    parseClinicalNumber(vital?.fr, 1, 120);
  const temp =
    (monVitalsUsable ? parseClinicalNumber(mon.temp, 24, 45) : null) ??
    parseClinicalNumber(vital?.temperatura ?? vital?.temp, 24, 45);
  const hgt = parseClinicalNumber(vital?.hgt ?? vital?.glucemia ?? src.hgt, 10, 900);

  const glasgowNum = parseClinicalNumber(src.glasgowTotal, 3, 15);
  const cincinnatiNum = parseClinicalNumber(
    typeof src.cincinnatiScore === 'object' ? src.cincinnatiScore?.puntaje : src.cincinnatiScore,
    0,
    3
  );
  const triageCanon = String(src.triageStart || '').trim().toUpperCase();

  const manualActive = Boolean(src.alertaManualActiva || mon?.alertaCriticaActiva);
  const manualReason = String(
    src.alertaManualMotivo || mon?.alertaCriticaMotivo || ''
  ).trim();

  const triggers = [];
  const criticalKeysMap = {
    fc: false,
    satO2: false,
    pa: false,
    pam: false,
    fr: false,
    temp: false,
    hgt: false,
    glasgow: false,
    cincinnati: false,
    triage: false,
    manual: false
  };

  if (manualActive) {
    criticalKeysMap.manual = true;
    const isManualRelayOnly =
      !src.alertaManualActiva && Boolean(mon?.alertaCriticaActiva) && manualReason;
    triggers.push({
      id: 'manual_critical',
      metric: 'ALERTA',
      shortLabel: manualReason || 'PACIENTE GRAVE / PARO CARDÍACO',
      detail: isManualRelayOnly
        ? `Alerta crítica desde MED: ${manualReason}`
        : manualReason || 'Emergencia vital activada manualmente (Paciente en estado grave)',
      protocolId: /PCR|DEA|PARO|RCP|DESFIBRILADOR/i.test(manualReason) ? 'pcr_dea' : 'abcde',
      guideTab: /PCR|DEA|PARO|RCP|DESFIBRILADOR/i.test(manualReason) ? 'rcp_dea' : 'abcde',
      svbAction:
        'Verificar si responde y respira normal (<10s). Si NO responde y NO respira normal: iniciar compresiones RCP 30:2 (100-120/min) y conectar el desfibrilador de inmediato.'
    });
  }

  if (satO2 !== null && satO2 < 90) {
    criticalKeysMap.satO2 = true;
    triggers.push({
      id: 'spo2_low',
      metric: 'SpO₂',
      shortLabel: `SpO₂ ${Math.round(satO2)}%`,
      detail: `Oxigenación baja crítica (SpO₂ ${Math.round(satO2)}% < 90%)`,
      protocolId: 'hipoxemia',
      guideTab: 'protocolos',
      svbAction:
        'Abrir vía respiratoria (frente-mentón, o solo tracción de mandíbula si hubo golpe/accidente) y dar oxígeno a 10-15 L/min con mascarilla con reservorio.'
    });
  }

  if (fc !== null && (fc < 45 || fc > 135)) {
    criticalKeysMap.fc = true;
    const isBrady = fc < 45;
    triggers.push({
      id: isBrady ? 'fc_low' : 'fc_high',
      metric: 'FC',
      shortLabel: `FC ${Math.round(fc)} lpm`,
      detail: isBrady
        ? `Pulso muy lento crítico (FC ${Math.round(fc)} lpm < 45)`
        : `Pulso muy rápido crítico (FC ${Math.round(fc)} lpm > 135)`,
      protocolId: isBrady ? 'pcr_dea' : 'shock',
      guideTab: isBrady ? 'rcp_dea' : 'protocolos',
      svbAction: isBrady
        ? 'Revisar pulso en el cuello y conciencia de inmediato; tener el desfibrilador listo al lado del paciente y dar oxígeno.'
        : 'Buscar sangrado externo u oculto, comprimir heridas sangrantes, dar oxígeno y abrigar al paciente.'
    });
  }

  const lowPa = paSist !== null && paSist < 90;
  const highPa = (paSist !== null && paSist >= 180) || (paDiast !== null && paDiast >= 120);
  const lowPam = pam !== null && pam < 65;
  const highPam = pam !== null && pam > 135;

  if (lowPa || lowPam) {
    if (lowPa) criticalKeysMap.pa = true;
    if (lowPam) criticalKeysMap.pam = true;
    const paTxt = paSist !== null ? `P/A ${Math.round(paSist)}/${paDiast !== null ? Math.round(paDiast) : '--'}` : '';
    const pamTxt = pam !== null ? `PAM ${Math.round(pam)}` : '';
    const joined = [paTxt, pamTxt].filter(Boolean).join(' · ');
    triggers.push({
      id: 'shock_hypotension',
      metric: 'P/A·PAM',
      shortLabel: joined || 'Presión Baja Crítica',
      detail: `Presión arterial baja crítica (${joined})`,
      protocolId: 'shock',
      guideTab: 'protocolos',
      svbAction:
        'Controlar sangrados externos (compresión firme o torniquete), mantener acostado boca arriba, dar oxígeno 10-15 L/min y abrigar bien.'
    });
  } else if (highPa || highPam) {
    if (highPa) criticalKeysMap.pa = true;
    if (highPam) criticalKeysMap.pam = true;
    const paTxt = paSist !== null ? `P/A ${Math.round(paSist)}/${paDiast !== null ? Math.round(paDiast) : '--'}` : '';
    const pamTxt = pam !== null ? `PAM ${Math.round(pam)}` : '';
    const joined = [paTxt, pamTxt].filter(Boolean).join(' · ');
    triggers.push({
      id: 'hypertensive_crisis',
      metric: 'P/A·PAM',
      shortLabel: joined || 'Presión Alta Crítica',
      detail: `Presión arterial muy alta (${joined})`,
      protocolId: 'acv_hta',
      guideTab: 'protocolos',
      svbAction:
        'Revisar si desvía la cara, cae un brazo o cuesta hablar (Escala de Cincinnati), mantener semisentado a 30°, en calma, NO dar pastillas bajo la lengua y repetir presión en 5 min.'
    });
  }

  if (fr !== null && (fr < 8 || fr > 28)) {
    criticalKeysMap.fr = true;
    const isBradypnea = fr < 8;
    triggers.push({
      id: isBradypnea ? 'fr_low' : 'fr_high',
      metric: 'FR',
      shortLabel: `FR ${Math.round(fr)} rpm`,
      detail: isBradypnea
        ? `Respiración muy lenta crítica (FR ${Math.round(fr)} rpm < 8)`
        : `Dificultad respiratoria severa (FR ${Math.round(fr)} rpm > 28)`,
      protocolId: 'hipoxemia',
      guideTab: 'protocolos',
      svbAction: isBradypnea
        ? 'Asistir respiración con bolsa de ventilación manual conectada a oxígeno 15 L/min: 1 ventilación suave cada 6 segundos.'
        : 'Administrar oxígeno a 10-15 L/min y sentar semisentado si no hubo golpe ni accidente.'
    });
  }

  if (glasgowNum !== null && glasgowNum <= 9) {
    criticalKeysMap.glasgow = true;
    triggers.push({
      id: 'glasgow_low',
      metric: 'GLASGOW',
      shortLabel: `Glasgow ${Math.round(glasgowNum)}/15`,
      detail: `Compromiso severo de conciencia (Glasgow ${Math.round(glasgowNum)}/15)`,
      protocolId: 'conciencia',
      guideTab: 'protocolos',
      svbAction:
        'Proteger la vía respiratoria (poner de costado si no hubo golpe, limpiar secreciones), medir azúcar en sangre y revisar pupilas.'
    });
  }

  if (cincinnatiNum !== null && cincinnatiNum >= 2) {
    criticalKeysMap.cincinnati = true;
    triggers.push({
      id: 'cincinnati_acv',
      metric: 'ACV',
      shortLabel: `Cincinnati ${Math.round(cincinnatiNum)}/3`,
      detail: `Alta sospecha de accidente vascular cerebral (Cincinnati ${Math.round(cincinnatiNum)}/3)`,
      protocolId: 'acv_hta',
      guideTab: 'protocolos',
      svbAction:
        'Anotar la HORA EXACTA de inicio de síntomas, mantener cabeza a 30°, medir azúcar en sangre y avisar urgencia neurológica a la ambulancia.'
    });
  }

  if (hgt !== null && (hgt < 60 || hgt >= 350)) {
    criticalKeysMap.hgt = true;
    const isHypo = hgt < 60;
    triggers.push({
      id: isHypo ? 'hgt_low' : 'hgt_high',
      metric: 'HGT',
      shortLabel: `HGT ${Math.round(hgt)} mg/dL`,
      detail: isHypo
        ? `Azúcar baja crítica (${Math.round(hgt)} mg/dL < 60)`
        : `Azúcar muy alta (${Math.round(hgt)} mg/dL >= 350)`,
      protocolId: 'hgt_convulsion',
      guideTab: 'protocolos',
      svbAction: isHypo
        ? 'Si está despierto y traga bien: dar agua con azúcar. Si está inconsciente: NADA por la boca, poner de costado (si no hubo golpe) y trasladar urgente.'
        : 'Vigilar nivel de conciencia y respiración; mantener vía respiratoria despejada y traslado prioritario.'
    });
  }

  if (temp !== null && (temp < 35.0 || temp >= 39.5)) {
    criticalKeysMap.temp = true;
    const isHypothermia = temp < 35.0;
    triggers.push({
      id: isHypothermia ? 'temp_low' : 'temp_high',
      metric: 'T°',
      shortLabel: `T° ${temp.toFixed(1)}°C`,
      detail: isHypothermia
        ? `Enfriamiento corporal (${temp.toFixed(1)}°C < 35.0°C)`
        : `Fiebre muy alta (${temp.toFixed(1)}°C >= 39.5°C)`,
      protocolId: 'shock',
      guideTab: 'protocolos',
      svbAction: isHypothermia
        ? 'Retirar ropa húmeda, cubrir con manta térmica aluminizada (incluyendo cabeza) y calefaccionar cabina.'
        : 'Desabrigar, aplicar paños tibios o frescos en cuello, axilas e ingles (sin hielo directo) y vigilar convulsiones.'
    });
  }

  if (triageCanon === 'ROJO' && triggers.length === 0) {
    criticalKeysMap.triage = true;
    triggers.push({
      id: 'triage_rojo',
      metric: 'PRIORIDAD',
      shortLabel: 'Prioridad Roja',
      detail: 'Paciente categorizado en Prioridad Roja Inmediata',
      protocolId: 'abcde',
      guideTab: 'abcde',
      svbAction:
        'Reevaluar respiración, pulso y conciencia cada 3 a 5 minutos, conectar el monitor y mantener oxígeno continuo.'
    });
  }

  // Deduplicate if manual relay duplicated the exact same shortLabel already calculated locally
  const dedupedTriggers = [];
  const seenIds = new Set();
  for (const t of triggers) {
    if (
      t.id === 'manual_critical' &&
      !src.alertaManualActiva &&
      triggers.length > 1
    ) {
      // Si ya tenemos los signos vitales locales causando la alerta, priorizamos el detalle real
      // salvo que el motivo manual sea explícitamente PCR / DEA.
      if (!/PCR|DEA|PARO|RCP/i.test(manualReason)) {
        continue;
      }
    }
    if (!seenIds.has(t.id)) {
      seenIds.add(t.id);
      dedupedTriggers.push(t);
    }
  }

  const isCritical = dedupedTriggers.length > 0;
  const primary = dedupedTriggers[0] || null;
  const summaryLabel = dedupedTriggers
    .slice(0, 3)
    .map((t) => t.shortLabel)
    .join(' · ');
  const signature = dedupedTriggers.map((t) => t.id).sort().join('|');

  return {
    isCritical,
    triggers: dedupedTriggers,
    criticalKeysMap,
    summaryLabel: summaryLabel || (isCritical ? 'PACIENTE EN ESTADO GRAVE' : ''),
    primaryActionSvb: primary?.svbAction || '',
    recommendedGuideTab: primary?.guideTab || 'abcde',
    recommendedProtocolId: primary?.protocolId || 'abcde',
    signature
  };
}

/**
 * Extrae el día y mes de nacimiento desde cualquier formato canónico o histórico
 * (`"DD-MM-YYYY"`, `"DD/MM/YYYY"`, `"YYYY-MM-DD"`, epoch ms o Timestamp Firestore).
 * Retorna `{ day, month, normalizedStr }` o `null` si no es válido.
 */
export function parseBirthDayAndMonth(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return null;

  if (typeof rawVal === 'object' && typeof rawVal.seconds === 'number') {
    const d = new Date(rawVal.seconds * 1000);
    if (!isNaN(d.getTime())) {
      const day = d.getDate();
      const month = d.getMonth() + 1;
      return {
        day,
        month,
        normalizedStr: `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}`
      };
    }
    return null;
  }

  if (typeof rawVal === 'number' || (/^\d{10,13}$/.test(String(rawVal).trim()))) {
    const num = Number(rawVal);
    if (Number.isFinite(num) && num > 0) {
      const ms = num < 10_000_000_000 ? num * 1000 : num;
      const d = new Date(ms);
      if (!isNaN(d.getTime())) {
        const day = d.getDate();
        const month = d.getMonth() + 1;
        return {
          day,
          month,
          normalizedStr: `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}`
        };
      }
    }
  }

  const clean = String(rawVal)
    .replace(/^['"`´\s]+|['"`´\s]+$/g, '')
    .trim();
  if (!clean) return null;

  const dmy = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        day,
        month,
        normalizedStr: `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}`
      };
    }
  }

  const ymd = clean.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (ymd) {
    const month = parseInt(ymd[2], 10);
    const day = parseInt(ymd[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        day,
        month,
        normalizedStr: `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}`
      };
    }
  }

  return null;
}

/**
 * Resuelve de forma transversal la plataforma móvil (Android / iOS) y la versión instalada de SENTINEL ONE
 * en el teléfono de cada voluntario (`personal/{idRegistro}`), reutilizable en SENTINEL ONE y SENTINEL CORE.
 */
export function resolvePersonnelAppVersionInfo(person = {}, latestExpectedVersion = '') {
  if (!person || typeof person !== 'object') {
    return {
      hasApp: false,
      version: '',
      displayVersion: 'SIN APP',
      os: '',
      osLabel: '',
      isLatest: false,
      isLegacyUnversioned: false,
      badgeText: 'SIN APP',
      shortBadgeText: 'SIN APP'
    };
  }

  const rawVer = String(
    person.appVersion ?? person.versionApp ?? person.oneVersion ?? ''
  )
    .trim()
    .replace(/^[vV]\.?\s*/, '');

  const rawPlat = String(
    person.appPlatform ?? person.platform ?? ''
  )
    .trim()
    .toLowerCase();
  const hasApns = /^[0-9a-f]{64}$/i.test(String(person.apnsToken || '').trim());
  const rawDevId = String(person.deviceId ?? person.fcmToken ?? person.tokenFcm ?? '').trim();
  const hasPushToken = rawDevId.length >= 20 || hasApns;

  let os = '';
  let osLabel = '';
  if (rawPlat === 'ios' || rawPlat === 'iphone' || rawPlat === 'ipad' || (!rawPlat && hasApns)) {
    os = 'ios';
    osLabel = 'iOS';
  } else if (rawPlat === 'android' || (!rawPlat && rawDevId.length >= 20)) {
    os = 'android';
    osLabel = 'Android';
  } else if (rawPlat === 'web') {
    os = 'web';
    osLabel = 'Web';
  }

  const cleanExpected = String(latestExpectedVersion || '')
    .trim()
    .replace(/^[vV]\.?\s*/, '');

  if (rawVer) {
    const displayVersion = `V.${rawVer}`;
    const isLatest = cleanExpected ? rawVer === cleanExpected : true;
    const badgeText = osLabel ? `${osLabel} • ${displayVersion}` : displayVersion;
    return {
      hasApp: true,
      version: rawVer,
      displayVersion,
      os,
      osLabel,
      isLatest,
      isLegacyUnversioned: false,
      badgeText,
      shortBadgeText: osLabel ? `${osLabel} ${displayVersion}` : displayVersion
    };
  }

  if (hasPushToken || os) {
    const fallbackOs = osLabel || 'Móvil';
    return {
      hasApp: true,
      version: '',
      displayVersion: 'ANT.',
      os: os || 'mobile',
      osLabel: fallbackOs,
      isLatest: false,
      isLegacyUnversioned: true,
      badgeText: `${fallbackOs} • S/V (<3.3.8)`,
      shortBadgeText: `${fallbackOs} (Ant.)`
    };
  }

  return {
    hasApp: false,
    version: '',
    displayVersion: 'SIN APP',
    os: '',
    osLabel: '',
    isLatest: false,
    isLegacyUnversioned: false,
    badgeText: 'SIN APP',
    shortBadgeText: 'SIN APP'
  };
}

/**
 * Comparador canónico determinista para ordenar unidades / carros de forma 100% fija e invariante
 * ante actualizaciones de Firestore (JS SDK, REST o HashMap nativo Android), cambios de estado (6-0..6-10),
 * telemetría GPS o asignación/cancelación de órdenes tácticas SCI.
 *
 * Orden:
 *   1. Unidades propias antes que unidades de apoyo inter-cuerpos.
 *   2. En apoyo inter-cuerpos, agrupa por Cuerpo/Licencia de origen.
 *   3. Número de Compañía ascendente (1ª Cía -> 2ª Cía -> 3ª Cía, vía `resolveCompanyFromVehicleId`).
 *   4. Prefijo y número natural del carro normalizado sin guiones (`B1`, `BF1`, `BT1`, `BX1`, `K1`, `R1`, `RS1`, `Z1`).
 */
export function compareVehicleIdsCanonical(unitA, unitB) {
  const isObjA = unitA !== null && typeof unitA === 'object';
  const isObjB = unitB !== null && typeof unitB === 'object';

  const isExtA = Boolean(isObjA && (unitA.isInterCorps || unitA.isExternalSupport));
  const isExtB = Boolean(isObjB && (unitB.isInterCorps || unitB.isExternalSupport));
  if (isExtA !== isExtB) return isExtA ? 1 : -1;

  if (isExtA && isExtB) {
    const corpA = String(
      unitA?.interCorpsRequest?.licenciaApoyo ||
        unitA?.interCorpsRequest?.comunaApoyo ||
        unitA?.origenCuerpo ||
        unitA?.cuerpoApoyo ||
        ''
    )
      .trim()
      .toUpperCase();
    const corpB = String(
      unitB?.interCorpsRequest?.licenciaApoyo ||
        unitB?.interCorpsRequest?.comunaApoyo ||
        unitB?.origenCuerpo ||
        unitB?.cuerpoApoyo ||
        ''
    )
      .trim()
      .toUpperCase();
    if (corpA !== corpB) {
      return corpA.localeCompare(corpB, 'es', { numeric: true, sensitivity: 'base' });
    }
  }

  const rawIdA = String(
    isObjA ? unitA.idCarro ?? unitA.name ?? unitA.unidad ?? unitA.carro ?? unitA.id ?? '' : unitA ?? ''
  )
    .trim()
    .toUpperCase();
  const rawIdB = String(
    isObjB ? unitB.idCarro ?? unitB.name ?? unitB.unidad ?? unitB.carro ?? unitB.id ?? '' : unitB ?? ''
  )
    .trim()
    .toUpperCase();

  const compA = resolveCompanyFromVehicleId(rawIdA, isObjA ? unitA.compania ?? unitA.companiaNum : null);
  const compB = resolveCompanyFromVehicleId(rawIdB, isObjB ? unitB.compania ?? unitB.companiaNum : null);
  if (compA !== compB) return compA - compB;

  const normA = rawIdA.replace(/[^A-Z0-9]/g, '');
  const normB = rawIdB.replace(/[^A-Z0-9]/g, '');
  const cmpNorm = normA.localeCompare(normB, 'es', { numeric: true, sensitivity: 'base' });
  if (cmpNorm !== 0) return cmpNorm;

  const cmpRaw = rawIdA.localeCompare(rawIdB, 'es', { numeric: true, sensitivity: 'base' });
  if (cmpRaw !== 0) return cmpRaw;

  const salA = String(isObjA ? unitA.idSalida ?? '' : '').trim();
  const salB = String(isObjB ? unitB.idSalida ?? '' : '').trim();
  return salA.localeCompare(salB, 'es', { numeric: true, sensitivity: 'base' });
}

// ============================================================================
// BLOQUE 11: CONFIGURACIÓN MULTITENANT DE RADIO VHF / PTT Y TONOS DE DESPACHO
// Documento Firestore por institución: `configuracion/radio_despacho`
// Archivos de audio en Firebase Storage: `orders/radio_tonos/{slotId}_{ts}.{ext}`
// ============================================================================

export const RADIO_PTT_METHODS = [
  {
    id: 'SERIAL_ASCII',
    label: 'Módem Serial por Comando ASCII (Interfaz Digital)',
    shortLabel: 'Serial ASCII',
    description: 'Envía comandos de texto ASCII por puerto COM para activar y cortar PTT (ej. LU78_N / Ce78_T5 a 9600 bps) y emite el audio por la tarjeta de sonido del PC.',
    requiresComPort: true,
    defaultBaudRate: 9600,
    defaultPttOnCmd: 'LU78_N',
    defaultPttOffCmd: 'Ce78_T5',
    defaultPreDelayMs: 600,
    defaultPostDelayMs: 250,
  },
  {
    id: 'SERIAL_RTS',
    label: 'Interfaz Serial por Línea RTS (Motorola / Kenwood Estándar)',
    shortLabel: 'Serial RTS',
    description: 'Activa el pin RTS del cable USB-Serial mientras se reproduce el tono por la salida de audio del PC y lo libera al finalizar.',
    requiresComPort: true,
    defaultBaudRate: 9600,
    defaultPttOnCmd: '',
    defaultPttOffCmd: '',
    defaultPreDelayMs: 450,
    defaultPostDelayMs: 200,
  },
  {
    id: 'SERIAL_DTR',
    label: 'Interfaz Serial por Línea DTR',
    shortLabel: 'Serial DTR',
    description: 'Activa el pin DTR del adaptador USB-Serial durante la reproducción del tono y lo baja al finalizar.',
    requiresComPort: true,
    defaultBaudRate: 9600,
    defaultPttOnCmd: '',
    defaultPttOffCmd: '',
    defaultPreDelayMs: 450,
    defaultPostDelayMs: 200,
  },
  {
    id: 'SERIAL_RTS_DTR',
    label: 'Interfaz Serial por Líneas RTS + DTR Simultáneas',
    shortLabel: 'Serial RTS+DTR',
    description: 'Activa ambos pines RTS y DTR durante la transmisión del tono radial.',
    requiresComPort: true,
    defaultBaudRate: 9600,
    defaultPttOnCmd: '',
    defaultPttOffCmd: '',
    defaultPreDelayMs: 450,
    defaultPostDelayMs: 200,
  },
  {
    id: 'SOLO_AUDIO_PC',
    label: 'Salida de Audio Directa VOX (Sin Puerto COM)',
    shortLabel: 'Solo Audio (VOX)',
    description: 'Reproduce únicamente el tono por la salida de audio del PC hacia una radio o consola con VOX automático, sin usar puerto COM.',
    requiresComPort: false,
    defaultBaudRate: 9600,
    defaultPttOnCmd: '',
    defaultPttOffCmd: '',
    defaultPreDelayMs: 150,
    defaultPostDelayMs: 150,
  },
];

export const RADIO_TONE_SLOTS = [
  { id: '10-0', group: 'CLAVES', code: '10-0', label: 'Incendio Estructural' },
  { id: '10-1', group: 'CLAVES', code: '10-1', label: 'Incendio de Vehículo' },
  { id: '10-2', group: 'CLAVES', code: '10-2', label: 'Incendio de Pastizal / Basura' },
  { id: 'ALARMA_FORESTAL', group: 'CLAVES', code: 'ALARMA FORESTAL', label: 'Alarma de Incendio Forestal' },
  { id: '10-3', group: 'CLAVES', code: '10-3', label: 'Rescate de Personas' },
  { id: '10-4', group: 'CLAVES', code: '10-4', label: 'Rescate Vehicular' },
  { id: '10-5', group: 'CLAVES', code: '10-5', label: 'Materiales Peligrosos (Hazmat)' },
  { id: '10-6', group: 'CLAVES', code: '10-6', label: 'Emanación de Gases' },
  { id: '10-7', group: 'CLAVES', code: '10-7', label: 'Accidente Eléctrico' },
  { id: '10-8', group: 'CLAVES', code: '10-8', label: 'Otro Servicio No Clasificado' },
  { id: '10-9', group: 'CLAVES', code: '10-9', label: 'Otros Servicios / Comisión' },
  { id: '10-10', group: 'CLAVES', code: '10-10', label: 'Rebrote de Incendio' },
  { id: '10-11', group: 'CLAVES', code: '10-11', label: 'Servicio Aéreo' },
  { id: '10-12', group: 'CLAVES', code: '10-12', label: 'Apoyo a Otros Cuerpos' },
  { id: '10-13', group: 'CLAVES', code: '10-13', label: 'Atentado Terrorista / Artefacto' },
  { id: '10-14', group: 'CLAVES', code: '10-14', label: 'Caída de Aeronave' },
  { id: '10-15', group: 'CLAVES', code: '10-15', label: 'Simulacro' },
  { id: '10-30', group: 'CLAVES', code: '10-30', label: 'Incendio Declarado / Alarma General' },
  { id: '9-0', group: 'CLAVES', code: '9-0', label: 'Acuartelamiento General' },
  { id: 'LLAMADO_COMANDANCIA', group: 'CLAVES', code: 'LLAMADO', label: 'Llamado de Comandancia' },
  { id: 'ALERTA_PERSONAL', group: 'CLAVES', code: 'ALERTA', label: 'Alerta Radial (Solo Radio)' },
];

export const CONSOLA_DESPACHO_KEY_CATALOG = [
  { clave: '10-0', descripcion: 'Incendio Estructural', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-1', descripcion: 'Incendio Vehicular', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-2', descripcion: 'Pastizales / Basura', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-3', descripcion: 'Rescate Personas', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-4', descripcion: 'Rescate Vehicular', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-5', descripcion: 'Hazmat', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-6', descripcion: 'Emanación Gas', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-7', descripcion: 'Eléctrico', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-8', descripcion: 'No Clasificado', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-9', descripcion: 'Otros Servicios', tipoAccion: 'DESPACHO', modoEmision: 'SOLO_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-10', descripcion: 'Rebrote', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-11', descripcion: 'Servicio Aéreo', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: false },
  { clave: '10-12', descripcion: 'Apoyo Otros Cuerpos', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-13', descripcion: 'Artefacto / Atentado', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: false },
  { clave: '10-14', descripcion: 'Caída de Aeronave', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: false },
  { clave: '10-15', descripcion: 'Simulacro', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '9-0', descripcion: 'Acuartelamiento', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: 'LLAMADO', descripcion: 'Comandancia', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'GRID', color: 'default', defaultTemplate: true },
  { clave: '10-30', descripcion: '10-30 Incendio Declarado', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'WIDE', color: 'red', defaultTemplate: true },
  { clave: 'ALARMA FORESTAL', descripcion: '10-2 Alarma Forestal', tipoAccion: 'DESPACHO', modoEmision: 'RADIO_Y_ONE', layout: 'WIDE', color: 'amber', defaultTemplate: true },
  { clave: 'ALERTA', descripcion: 'Alerta Radial (Solo Radio)', tipoAccion: 'SOLO_RADIO', modoEmision: 'SOLO_RADIO', layout: 'WIDE', color: 'cyan', defaultTemplate: false },
];

export function normalizeRadioToneSlotId(rawKey = '') {
  const k = String(rawKey || '').trim().toUpperCase();
  if (!k) return '';
  if (k.startsWith('CONS_BTN__') || k.startsWith('BTN__')) return k;
  if (k === 'ALARMA FORESTAL' || k === 'ALARMA_FORESTAL' || k.includes('FORESTAL')) return 'ALARMA_FORESTAL';
  if (k === 'LLAMADO' || k === 'LLAMADO COMANDANCIA' || k === 'LLAMADO_COMANDANCIA' || k.includes('COMANDANCIA')) {
    return 'LLAMADO_COMANDANCIA';
  }
  if (k === 'ALERTA' || k === 'ALERTA_PERSONAL' || k === '11-5') return 'ALERTA_PERSONAL';
  if (k.startsWith('10-12')) return '10-12';
  const exact = RADIO_TONE_SLOTS.find((s) => s.id === k || s.code === k);
  if (exact) return exact.id;
  const m10 = k.match(/^(10-\d{1,2}|9-0)\b/);
  if (m10) return m10[1];
  return k.replace(/\s+/g, '_');
}

export function normalizeRadioDispatchConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validMethodIds = new Set(RADIO_PTT_METHODS.map((m) => m.id));
  const rawMethod = String(src.metodoPtt || 'SERIAL_ASCII').trim().toUpperCase();
  const metodoPtt = validMethodIds.has(rawMethod) ? rawMethod : 'SERIAL_ASCII';
  const methodDef = RADIO_PTT_METHODS.find((m) => m.id === metodoPtt) || RADIO_PTT_METHODS[0];

  const rawModoPuerto = String(src.modoPuerto || 'AUTO').trim().toUpperCase();
  const modoPuerto = rawModoPuerto === 'MANUAL' ? 'MANUAL' : 'AUTO';
  const puertoManual = String(src.puertoManual || '').trim().toUpperCase();

  const parsedBaud = parseInt(String(src.baudRate ?? methodDef.defaultBaudRate), 10);
  const baudRate = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(parsedBaud)
    ? parsedBaud
    : methodDef.defaultBaudRate;

  const rawEnding = String(src.lineEnding || 'NONE').trim().toUpperCase();
  const lineEnding = ['NONE', 'LF', 'CR', 'CRLF'].includes(rawEnding) ? rawEnding : 'NONE';

  const pttOnCmd =
    src.pttOnCmd !== undefined
      ? String(src.pttOnCmd)
      : methodDef.defaultPttOnCmd;
  const pttOffCmd =
    src.pttOffCmd !== undefined
      ? String(src.pttOffCmd)
      : methodDef.defaultPttOffCmd;

  const pttPreDelayMs = Math.min(
    5000,
    Math.max(0, Number.isFinite(Number(src.pttPreDelayMs)) ? Math.round(Number(src.pttPreDelayMs)) : methodDef.defaultPreDelayMs)
  );
  const pttPostDelayMs = Math.min(
    3000,
    Math.max(0, Number.isFinite(Number(src.pttPostDelayMs)) ? Math.round(Number(src.pttPostDelayMs)) : methodDef.defaultPostDelayMs)
  );
  const maxPttDurationSec = Math.min(
    60,
    Math.max(3, Number.isFinite(Number(src.maxPttDurationSec)) ? Math.round(Number(src.maxPttDurationSec)) : 25)
  );

  const rawMomento = String(src.momentoEmision || 'PRE_DESPACHO').trim().toUpperCase();
  const momentoEmision = ['PRE_DESPACHO', 'DESPACHO', 'MANUAL'].includes(rawMomento)
    ? rawMomento
    : 'PRE_DESPACHO';

  const rawTonos = src.tonos && typeof src.tonos === 'object' ? src.tonos : {};
  const tonos = {};
  Object.entries(rawTonos).forEach(([slotKey, item]) => {
    if (!item || typeof item !== 'object') return;
    const url = String(item.url || item.downloadUrl || '').trim();
    if (!url.startsWith('https://')) return;
    const cleanSlot = normalizeRadioToneSlotId(slotKey);
    if (!cleanSlot) return;
    tonos[cleanSlot] = {
      slotId: cleanSlot,
      url,
      storagePath: String(item.storagePath || '').trim(),
      fileName: String(item.fileName || `${cleanSlot}.wav`).trim(),
      mimeType: String(item.mimeType || 'audio/wav').trim(),
      sizeBytes: Math.max(0, Number(item.sizeBytes || 0) || 0),
      durationSec: Math.max(0, Math.round((Number(item.durationSec || 0) || 0) * 100) / 100),
      updatedAt: Number(item.updatedAt || src.updatedAt || 0) || 0,
    };
  });

  const validBtnColors = ['cyan', 'amber', 'red', 'emerald', 'purple'];
  const rawBotones = Array.isArray(src.botonesDespacho) ? src.botonesDespacho : [];
  const seenBtnIds = new Set();
  const botonesDespacho = [];
  rawBotones.slice(0, 24).forEach((btn, idx) => {
    if (!btn || typeof btn !== 'object') return;
    const rawLabel = String(btn.label || btn.nombre || '').trim().toUpperCase();
    if (!rawLabel) return;
    let cleanId = String(btn.id || `BTN_${idx + 1}`)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_');
    if (!cleanId) cleanId = `BTN_${idx + 1}`;
    if (seenBtnIds.has(cleanId)) return;
    seenBtnIds.add(cleanId);

    const rawUrl = String(btn.url || btn.audioUrl || btn.downloadUrl || '').trim();
    const url = rawUrl.startsWith('https://') ? rawUrl : '';
    const linkedSlotId = btn.slotId ? normalizeRadioToneSlotId(btn.slotId) : '';
    const rawColor = String(btn.color || 'cyan').trim().toLowerCase();
    const color = validBtnColors.includes(rawColor) ? rawColor : 'cyan';

    botonesDespacho.push({
      id: cleanId,
      label: rawLabel.slice(0, 40),
      visible: btn.visible !== false,
      color,
      slotId: linkedSlotId,
      url,
      storagePath: String(btn.storagePath || '').trim(),
      fileName: String(btn.fileName || '').trim(),
      mimeType: String(btn.mimeType || 'audio/wav').trim(),
      sizeBytes: Math.max(0, Number(btn.sizeBytes || 0) || 0),
      durationSec: Math.max(0, Math.round((Number(btn.durationSec || 0) || 0) * 100) / 100),
      updatedAt: Number(btn.updatedAt || src.updatedAt || 0) || 0,
    });
  });

  const rawModoAudio = String(src.modoAudioDespacho || '').trim().toUpperCase();
  const modoAudioDespacho =
    rawModoAudio === 'RADIO_Y_ONE' || rawModoAudio === 'SOLO_ONE'
      ? rawModoAudio
      : src.enabled === true
        ? 'RADIO_Y_ONE'
        : 'SOLO_ONE';
  const enabled = modoAudioDespacho === 'RADIO_Y_ONE';

  const validConsoleColors = ['default', 'red', 'amber', 'cyan', 'emerald', 'purple'];
  const rawConsola = Array.isArray(src.botonesConsola) ? src.botonesConsola : [];
  const seenConsoleIds = new Set();
  const botonesConsola = [];
  rawConsola.slice(0, 48).forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const rawClave = String(item.clave || item.label || item.key || '').trim().toUpperCase();
    if (!rawClave) return;
    let cleanId = String(item.id || `CON_${idx + 1}`)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_');
    if (!cleanId) cleanId = `CON_${idx + 1}`;
    if (seenConsoleIds.has(cleanId)) return;
    seenConsoleIds.add(cleanId);

    const rawTipo = String(item.tipoAccion || '').trim().toUpperCase();
    const tipoAccion = rawTipo === 'SOLO_RADIO' ? 'SOLO_RADIO' : 'DESPACHO';

    const rawEmision = String(item.modoEmision || '').trim().toUpperCase();
    const modoEmision =
      tipoAccion === 'SOLO_RADIO'
        ? 'SOLO_RADIO'
        : rawEmision === 'SOLO_ONE'
          ? 'SOLO_ONE'
          : 'RADIO_Y_ONE';

    const rawLayout = String(item.layout || '').trim().toUpperCase();
    const layout =
      rawLayout === 'WIDE' || rawLayout === 'GRID'
        ? rawLayout
        : rawClave === '10-30' || rawClave === 'ALARMA FORESTAL' || tipoAccion === 'SOLO_RADIO'
          ? 'WIDE'
          : 'GRID';

    const rawCol = String(item.color || 'default').trim().toLowerCase();
    const color = validConsoleColors.includes(rawCol)
      ? rawCol
      : tipoAccion === 'SOLO_RADIO'
        ? 'cyan'
        : 'default';

    const rawUrl = String(item.url || item.audioUrl || item.downloadUrl || '').trim();
    const url = rawUrl.startsWith('https://') ? rawUrl : '';
    const linkedSlotId = item.slotId ? normalizeRadioToneSlotId(item.slotId) : '';

    botonesConsola.push({
      id: cleanId,
      clave: rawClave.slice(0, 32),
      descripcion: String(item.descripcion || item.desc || rawClave).trim().slice(0, 64),
      tipoAccion,
      modoEmision,
      layout,
      color,
      visible: item.visible !== false,
      slotId: linkedSlotId,
      url,
      storagePath: String(item.storagePath || '').trim(),
      fileName: String(item.fileName || '').trim(),
      mimeType: String(item.mimeType || 'audio/wav').trim(),
      sizeBytes: Math.max(0, Number(item.sizeBytes || 0) || 0),
      durationSec: Math.max(0, Math.round((Number(item.durationSec || 0) || 0) * 100) / 100),
      updatedAt: Number(item.updatedAt || src.updatedAt || 0) || 0,
    });
  });

  const resolvedTs = Number(src._metaTimestamp || src.updatedAt || 0) || 0;

  return {
    enabled,
    modoAudioDespacho,
    metodoPtt,
    modoPuerto,
    puertoManual,
    baudRate,
    lineEnding,
    pttOnCmd,
    pttOffCmd,
    pttPreDelayMs,
    pttPostDelayMs,
    maxPttDurationSec,
    momentoEmision,
    emitirEnEscalamiento: src.emitirEnEscalamiento !== false,
    emitirEnSalidasSinSirena: src.emitirEnSalidasSinSirena !== false,
    usarRespaldoCategoria: false,
    tonos,
    botonesDespacho,
    botonesConsola,
    updatedAt: Number(src.updatedAt || resolvedTs) || 0,
    _metaTimestamp: resolvedTs,
    updatedBy: String(src.updatedBy || '').trim(),
  };
}

export function buildCanonicalRadioDispatchConfig(raw = {}) {
  const norm = normalizeRadioDispatchConfig(raw);
  const nowTs = Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : Date.now();
  return {
    ...norm,
    usarRespaldoCategoria: false,
    updatedAt: nowTs,
    _metaTimestamp: nowTs,
  };
}

export function resolveActiveRadioDispatchButtons(radioConfig = {}) {
  const consola = resolveConsolaDespachoForCad(radioConfig);
  return consola.soloRadioButtons;
}

export function resolveConsolaDespachoForCad(radioConfig = {}) {
  const cfg = normalizeRadioDispatchConfig(radioConfig);
  const tonos = cfg.tonos || {};
  const radioEnabled = Boolean(cfg.enabled && cfg.modoAudioDespacho === 'RADIO_Y_ONE');

  const activeButtons = (cfg.botonesConsola || [])
    .filter((b) => {
      if (!b || b.visible === false || !b.clave) return false;
      // Si la institución opera en modo SOLO POR SENTINEL ONE, los botones exclusivos de radio no aplican
      if (!radioEnabled && b.tipoAccion === 'SOLO_RADIO') return false;
      return true;
    })
    .map((b) => {
      const autoSlot = normalizeRadioToneSlotId(b.slotId || b.clave);
      const linked = !b.url && autoSlot ? tonos[autoSlot] : null;
      const effectiveUrl = b.url || linked?.url || '';
      const effectiveFileName = b.fileName || linked?.fileName || '';
      const effectiveDurationSec = b.durationSec || linked?.durationSec || 0;
      const nativeSlotId = b.url
        ? `CONS_BTN__${b.id}`
        : linked?.url
          ? autoSlot
          : `CONS_BTN__${b.id}`;

      return {
        ...b,
        label: b.clave,
        effectiveUrl,
        effectiveFileName,
        effectiveDurationSec,
        nativeSlotId,
        hasAudio: Boolean(effectiveUrl),
        emitRadioOnDispatch: Boolean(
          radioEnabled && b.tipoAccion === 'DESPACHO' && b.modoEmision !== 'SOLO_ONE'
        ),
      };
    });

  return {
    radioEnabled,
    modoAudioDespacho: cfg.modoAudioDespacho,
    gridButtons: activeButtons.filter((b) => b.layout !== 'WIDE'),
    wideButtons: activeButtons.filter((b) => b.layout === 'WIDE'),
    soloRadioButtons: activeButtons.filter((b) => b.tipoAccion === 'SOLO_RADIO'),
    allVisibleButtons: activeButtons,
    totalConfigured: (cfg.botonesConsola || []).length,
    totalVisible: activeButtons.length,
  };
}

export function resolveRadioToneForDispatchKey(radioConfig = {}, rawClave = '', claveApoyo = '') {
  const cfg = normalizeRadioDispatchConfig(radioConfig);
  const tonos = cfg.tonos || {};
  const cleanReqKey = String(rawClave || '').trim().toUpperCase();
  const slotId = normalizeRadioToneSlotId(rawClave);
  if (!slotId && !cleanReqKey) return null;

  // 1. Prioridad máxima: Botón configurado en Consola de Despachos (botonesConsola)
  const consoleList = Array.isArray(cfg.botonesConsola) ? cfg.botonesConsola : [];
  if (consoleList.length > 0) {
    const baseLookup = cleanReqKey.startsWith('10-12') ? '10-12' : cleanReqKey;
    const matchedBtn = consoleList.find(
      (b) =>
        b.tipoAccion === 'DESPACHO' &&
        (b.clave === cleanReqKey ||
          b.clave === baseLookup ||
          (slotId && normalizeRadioToneSlotId(b.clave) === slotId))
    );
    if (matchedBtn) {
      if (matchedBtn.modoEmision === 'SOLO_ONE') {
        return null; // Este botón alerta únicamente por SENTINEL ONE (sin audio radial)
      }
      if (matchedBtn.url) {
        return {
          slotId: `CONS_BTN__${matchedBtn.id}`,
          resolvedSlotId: `CONS_BTN__${matchedBtn.id}`,
          url: matchedBtn.url,
          storagePath: matchedBtn.storagePath,
          fileName: matchedBtn.fileName || `${matchedBtn.clave}.wav`,
          mimeType: matchedBtn.mimeType || 'audio/wav',
          sizeBytes: matchedBtn.sizeBytes || 0,
          durationSec: matchedBtn.durationSec || 0,
          updatedAt: matchedBtn.updatedAt || 0,
          requestedKey: cleanReqKey || slotId,
          matchType: 'CONSOLE_BUTTON',
        };
      }
      const btnSlot = normalizeRadioToneSlotId(matchedBtn.slotId || matchedBtn.clave);
      if (btnSlot && tonos[btnSlot]?.url) {
        return {
          ...tonos[btnSlot],
          resolvedSlotId: btnSlot,
          requestedKey: cleanReqKey || slotId,
          matchType: 'CONSOLE_LINKED_SLOT',
        };
      }
      // Si el botón existe en Consola pero no tiene sonido propio ni tono individual para su clave, no usar tonos familiares
      if (claveApoyo && baseLookup === '10-12') {
        const apoyoBtn = consoleList.find(
          (b) =>
            b.tipoAccion === 'DESPACHO' &&
            b.modoEmision !== 'SOLO_ONE' &&
            normalizeRadioToneSlotId(b.clave) === normalizeRadioToneSlotId(claveApoyo)
        );
        if (apoyoBtn?.url) {
          return {
            slotId: `CONS_BTN__${apoyoBtn.id}`,
            resolvedSlotId: `CONS_BTN__${apoyoBtn.id}`,
            url: apoyoBtn.url,
            storagePath: apoyoBtn.storagePath,
            fileName: apoyoBtn.fileName || `${apoyoBtn.clave}.wav`,
            mimeType: apoyoBtn.mimeType || 'audio/wav',
            sizeBytes: apoyoBtn.sizeBytes || 0,
            durationSec: apoyoBtn.durationSec || 0,
            updatedAt: apoyoBtn.updatedAt || 0,
            requestedKey: cleanReqKey || slotId,
            matchType: 'SUPPORT_KEY',
          };
        }
      }
      return null;
    }
  }

  if (!slotId) return null;

  // 2. Tono individual exacto para la clave (sin respaldos por familia)
  if (tonos[slotId]?.url) {
    return {
      ...tonos[slotId],
      resolvedSlotId: slotId,
      requestedKey: String(rawClave || slotId).trim().toUpperCase(),
      matchType: 'EXACT',
    };
  }

  if (claveApoyo && slotId === '10-12') {
    const apoyoSlot = normalizeRadioToneSlotId(claveApoyo);
    if (apoyoSlot && tonos[apoyoSlot]?.url) {
      return {
        ...tonos[apoyoSlot],
        resolvedSlotId: apoyoSlot,
        requestedKey: String(rawClave || slotId).trim().toUpperCase(),
        matchType: 'SUPPORT_KEY',
      };
    }
  }

  return null;
}

export function guessRadioToneSlotFromFilename(filename = '') {
  const base = String(filename || '')
    .trim()
    .replace(/\.[^.]+$/, '')
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (!base) return '';

  if (base.includes('FORESTAL')) return 'ALARMA_FORESTAL';
  if (base.includes('COMANDANCIA') || base.includes('COMANDO') || base.includes('LLAMADO')) return 'LLAMADO_COMANDANCIA';
  if (base.includes('ALERTA') || base === '11_5' || base === 'C11_5') return 'ALERTA_PERSONAL';
  if (base === '9_0' || base === 'C9_0') return '9-0';

  // Detectar c10_0, 10_0, c10_30, 10_12, etc. (ordenando primero 2 dígitos para no confundir 10_10 con 10_1)
  const twoDigit = base.match(/(?:^|C)10_(10|11|12|13|14|15|30)(?:$|[^0-9])/);
  if (twoDigit) return `10-${twoDigit[1]}`;
  const oneDigit = base.match(/(?:^|C)10_([0-9])(?:$|[^0-9])/);
  if (oneDigit) return `10-${oneDigit[1]}`;

  return '';
}

// ============================================================================
// 19. TRIPULACIÓN ESTANDARIZADA: CANTIDAD NUMÉRICA DE BOMBEROS + BOTONES EXTRAS
//     (HOMOLOGADO ENTRE SENTINEL CAD, SENTINEL LINK, SENTINEL NAV Y SENTINEL CORE)
// ============================================================================

export const CANONICAL_CREW_EXTERNAL_ROLES = [
  { id: 'BRIGADIER', label: 'Brigadier', token: 'BRIGADIER' },
  { id: 'PER_SALUD', label: 'Per. Salud', token: 'PER. SALUD' },
  { id: 'PACIENTE', label: 'Paciente', token: 'PACIENTE' },
  { id: 'ACOMPANANTE', label: 'Acompañante', token: 'ACOMPAÑANTE' },
  { id: 'CIVIL', label: 'Civil', token: 'CIVIL' }
];

function mapRawExternalRoleToCanonicalId(rawRoleStr = '') {
  const norm = normalizePersonComparisonText(rawRoleStr).replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (!norm) return '';
  if (norm.startsWith('BRIG')) return 'BRIGADIER';
  if (
    norm.includes('SALUD') ||
    norm === 'TENS' ||
    norm.startsWith('TENS ') ||
    norm.startsWith('PARAM') ||
    norm.startsWith('MEDIC') ||
    norm.startsWith('ENFERM') ||
    norm.startsWith('SAMU')
  ) {
    return 'PER_SALUD';
  }
  if (norm.startsWith('PACIENT')) return 'PACIENTE';
  if (norm.startsWith('ACOMP')) return 'ACOMPANANTE';
  if (norm.startsWith('CIVIL')) return 'CIVIL';
  return '';
}

/**
 * Dual-Read: Parsea `cuantosBomberos` / `count` / `tripulantes` separando con exactitud
 * la cantidad numérica de Bomberos de tripulación y el mapa de extras tipificados.
 */
export function parseCanonicalCrewCountAndExtras(rawVal) {
  const emptyExtras = {
    BRIGADIER: 0,
    PER_SALUD: 0,
    PACIENTE: 0,
    ACOMPANANTE: 0,
    CIVIL: 0
  };

  if (rawVal === null || rawVal === undefined) {
    return { firefighterCount: 0, hasExplicitCount: false, extras: { ...emptyExtras }, totalExtras: 0 };
  }
  if (typeof rawVal === 'number' && !isNaN(rawVal)) {
    const n = Math.max(0, Math.floor(rawVal));
    return { firefighterCount: n, hasExplicitCount: true, extras: { ...emptyExtras }, totalExtras: 0 };
  }

  const str = String(rawVal).trim();
  if (!str) {
    return { firefighterCount: 0, hasExplicitCount: false, extras: { ...emptyExtras }, totalExtras: 0 };
  }

  if (/^\d+$/.test(str)) {
    return {
      firefighterCount: Math.max(0, parseInt(str, 10) || 0),
      hasExplicitCount: true,
      extras: { ...emptyExtras },
      totalExtras: 0
    };
  }

  let firefighterCount = 0;
  let hasExplicitCount = false;
  const extras = { ...emptyExtras };
  const segments = str.split(/\s*\+\s*|\s*,\s*/);

  segments.forEach((seg, idx) => {
    const cleanSeg = seg.trim();
    if (!cleanSeg) return;

    const pureBombMatch = cleanSeg.match(/^(\d+)(?:\s*(?:BOMBEROS?|VOLUNTARIOS?))?$/i);
    if (pureBombMatch) {
      if (idx === 0 || !hasExplicitCount) {
        firefighterCount += Math.max(0, parseInt(pureBombMatch[1], 10) || 0);
        hasExplicitCount = true;
      }
      return;
    }

    const qtyAndRoleMatch = cleanSeg.match(/^(\d+)\s*([A-ZÁÉÍÓÚÑa-záéíóúñ.\s]+)$/);
    if (qtyAndRoleMatch) {
      const qty = Math.max(1, parseInt(qtyAndRoleMatch[1], 10) || 1);
      const roleId = mapRawExternalRoleToCanonicalId(qtyAndRoleMatch[2]);
      if (roleId) {
        extras[roleId] = (extras[roleId] || 0) + qty;
      }
      return;
    }

    const roleOnlyId = mapRawExternalRoleToCanonicalId(cleanSeg);
    if (roleOnlyId) {
      extras[roleOnlyId] = (extras[roleOnlyId] || 0) + 1;
    }
  });

  const totalExtras = Object.values(extras).reduce((acc, n) => acc + (Number(n) || 0), 0);
  return {
    firefighterCount,
    hasExplicitCount,
    extras,
    totalExtras
  };
}

/**
 * Canonical-Write: Formatea la cantidad numérica de Bomberos de tripulación + extras estandarizados
 * (ej. "3", "3 + 2 BRIGADIER + PER. SALUD", "PER. SALUD + PACIENTE").
 */
export function formatCanonicalCrewCountAndExtras(firefighterCountInput, extrasMap = {}, options = {}) {
  const emptyWhenBlank = options.emptyWhenBlank !== false;
  const rawStr =
    firefighterCountInput === null || firefighterCountInput === undefined
      ? ''
      : String(firefighterCountInput).trim();
  const hasDigits = rawStr !== '' && !isNaN(Number(rawStr));
  const baseCount = hasDigits ? Math.max(0, Math.floor(Number(rawStr))) : 0;

  const extraParts = [];
  CANONICAL_CREW_EXTERNAL_ROLES.forEach((role) => {
    const qty = Math.max(0, Math.floor(Number(extrasMap?.[role.id] ?? extrasMap?.[role.token] ?? 0) || 0));
    if (qty > 0) {
      extraParts.push(qty === 1 ? role.token : `${qty} ${role.token}`);
    }
  });

  if (extraParts.length === 0) {
    if (!hasDigits && emptyWhenBlank) return '';
    return String(baseCount);
  }

  if (baseCount > 0) {
    return `${baseCount} + ${extraParts.join(' + ')}`;
  }
  return extraParts.join(' + ');
}

/**
 * Detecta si un reporte `sos_reportes/{idReporte}` proviene de un Bombero en SENTINEL ONE
 * (`SENTINEL_ONE`) o de un Vecino en SENTINEL SOS (`SENTINEL_SOS`).
 */
export function isSosReportFromSentinelOne(report = {}) {
  if (!report || typeof report !== 'object') return false;
  const origSys = String(report.origenSistema || '').trim().toUpperCase();
  if (origSys === 'SENTINEL_ONE') return true;
  if (origSys === 'SENTINEL_SOS') return false;
  const geoOrigen = String(report.geoIncidente?.origen || '').trim().toUpperCase();
  const repId = String(report.reportante?.idUsuarioSos || '').trim().toUpperCase();
  const repCargo = String(report.reportante?.cargo || '').trim().toUpperCase();
  return (
    geoOrigen.includes('BOMBERO_ONE') ||
    repId.startsWith('BOM_') ||
    repCargo.includes('BOMBERO SENTINEL ONE')
  );
}

/**
 * Resuelve la dirección exacta de la emergencia de un reporte SOS / Solicitud ONE,
 * evitando confundir el domicilio particular del vecino con el punto GPS real del incidente.
 */
export function resolveCanonicalSosIncidentAddress(
  report = {},
  { resolvedAddress = '', matchedSectorName = '' } = {}
) {
  if (!report || typeof report !== 'object') return 'UBICACIÓN GPS EN MAPA';
  const isFromOne = isSosReportFromSentinelOne(report);
  const rep = report.reportante || {};
  const geoOrigen = String(report.geoIncidente?.origen || '').trim().toUpperCase();
  const isDomicilioFallback = geoOrigen === 'DOMICILIO_RESPALDO';

  const lat = Number(report.geoIncidente?.lat);
  const lng = Number(report.geoIncidente?.lng);
  const hasCoords =
    !isNaN(lat) && !isNaN(lng) && (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001);

  const cleanSector = String(matchedSectorName || '').trim().toUpperCase();
  const cleanExternalAddr = String(resolvedAddress || '').trim().toUpperCase();
  const cleanStoredAddr = String(report.direccionIncidente || '').trim().toUpperCase();

  let baseAddr = cleanExternalAddr || cleanStoredAddr;
  // Descartar valores antiguos contaminados con "SECTOR 1ª COMPAÑÍA" o "SECTOR CUERPO DE BOMBEROS"
  if (
    /^SECTOR\s+(\d+ª?\s*COMPAÑ[IÍ]A|CUERPO\s+DE\s+BOMBEROS)\b/i.test(baseAddr)
  ) {
    baseAddr = '';
  }

  if (baseAddr) {
    return cleanSector ? applyDelimitedSectorToAddress(baseAddr, cleanSector) : baseAddr;
  }

  if (!isFromOne && isDomicilioFallback && rep.direccionDomicilio) {
    const dom = String(rep.direccionDomicilio).trim().toUpperCase();
    return cleanSector ? applyDelimitedSectorToAddress(dom, cleanSector) : dom;
  }

  if (cleanSector) {
    return hasCoords
      ? `SECTOR ${cleanSector} (${lat.toFixed(5)}, ${lng.toFixed(5)})`
      : `SECTOR ${cleanSector}`;
  }

  if (!isFromOne && isDomicilioFallback && rep.sector) {
    const homeSec = String(rep.sector).trim().toUpperCase();
    return hasCoords
      ? `SECTOR ${homeSec} (${lat.toFixed(5)}, ${lng.toFixed(5)})`
      : `SECTOR ${homeSec}`;
  }

  if (hasCoords) {
    return `COORD: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }

  return 'UBICACIÓN GPS EN MAPA';
}

/**
 * Construye de forma 100% homologada entre SENTINEL LINK y SENTINEL CAD
 * la ficha operativa pre-cargada hacia `despachos/{idServicio}` desde `sos_reportes/{idReporte}`.
 */
export function buildCanonicalSosToCadPrefill(
  report = {},
  { resolvedAddress = '', matchedSectorName = '', liveRtdb = null } = {}
) {
  if (!report || typeof report !== 'object') return null;
  const idReporte = String(report.idReporte || report.id || '').trim();
  const isFromOne = isSosReportFromSentinelOne(report);
  const rep = report.reportante || {};
  const nowMs = Date.now();

  const incCoords =
    report.geoIncidente?.lat && report.geoIncidente?.lng
      ? {
          lat: Number(report.geoIncidente.lat),
          lng: Number(report.geoIncidente.lng),
          accuracy: Number(report.geoIncidente.accuracy || 12)
        }
      : liveRtdb?.lat && liveRtdb?.lng
        ? {
            lat: Number(liveRtdb.lat),
            lng: Number(liveRtdb.lng),
            accuracy: Number(liveRtdb.accuracy || 12)
          }
        : null;

  const cleanSector = String(matchedSectorName || '').trim().toUpperCase();
  const location = resolveCanonicalSosIncidentAddress(report, {
    resolvedAddress,
    matchedSectorName: cleanSector
  });

  // Determinar si la emergencia ocurre efectivamente en el hogar del vecino SOS
  const geoOrigen = String(report.geoIncidente?.origen || '').trim().toUpperCase();
  let isAtResidentHome = !isFromOne && geoOrigen === 'DOMICILIO_RESPALDO';
  if (
    !isFromOne &&
    !isAtResidentHome &&
    report.enElLugar &&
    incCoords &&
    rep.geoDomicilio?.lat &&
    rep.geoDomicilio?.lng
  ) {
    const dLat = (incCoords.lat - Number(rep.geoDomicilio.lat)) * 111320;
    const dLng =
      (incCoords.lng - Number(rep.geoDomicilio.lng)) *
      111320 *
      Math.cos((incCoords.lat * Math.PI) / 180);
    const distMeters = Math.sqrt(dLat * dLat + dLng * dLng);
    if (distMeters <= 130) {
      isAtResidentHome = true;
    }
  }

  const vuln = rep.vulnerabilidadHogar || {};
  const vulnTags = [
    vuln.electrodependiente ? 'ELECTRODEPENDIENTE' : '',
    vuln.movilidadReducida ? 'MOVILIDAD REDUCIDA' : '',
    vuln.adultoMayorSolo ? 'ADULTO MAYOR SOLO' : '',
    vuln.detalle ? String(vuln.detalle).trim().toUpperCase() : ''
  ].filter(Boolean);
  const vulnSummary = vulnTags.join(' • ');

  const refParts = [];
  const explicitRef = String(report.referenciaIncidente || '').trim().toUpperCase();
  if (explicitRef) {
    refParts.push(explicitRef);
  }
  if (cleanSector && !location.includes(cleanSector)) {
    refParts.push(`SECTOR ${cleanSector}`);
  } else if (!isFromOne && isAtResidentHome && rep.sector) {
    const homeSec = String(rep.sector).trim().toUpperCase();
    if (homeSec && !location.includes(homeSec)) {
      refParts.push(`SECTOR ${homeSec}`);
    }
  }
  if (!isFromOne && isAtResidentHome && vulnSummary) {
    refParts.push(`HOGAR: ${vulnSummary}`);
  }
  const reference = refParts.join(' • ');

  const rawName = String(rep.nombre || rep.nombreCompleto || '').trim().toUpperCase();
  const callerName = isFromOne
    ? rawName
      ? /\(BOMBERO\)/i.test(rawName)
        ? rawName
        : `${rawName} (BOMBERO)`
      : 'BOMBERO SENTINEL ONE'
    : rawName || 'VECINO SENTINEL SOS';

  const callerPhone = String(rep.telefono || '').trim();
  const callerLocation = report.enElLugar ? 'SÍ (EN EL LUGAR)' : 'NO (UBICACIÓN EN MAPA)';
  const suggestedSosKey = String(report.claveSugeridaCad || '10-0').trim().toUpperCase();
  const sosIncidentType = String(report.tipoIncidenteNombre || suggestedSosKey).trim().toUpperCase();
  const cleanDetalle = String(report.detalle || '').trim().toUpperCase();

  const originHeader = isFromOne
    ? `ORIGEN: SOLICITUD BOMBERO SENTINEL ONE • ${sosIncidentType}`
    : `ORIGEN: ALERTA VECINO SENTINEL SOS • ${sosIncidentType}`;

  const preLines = [originHeader];
  if (reference) preLines.push(`REF: ${reference}`);
  if (callerName) preLines.push(`ALERTANTE: ${callerName}`);
  preLines.push(`EN EL LUGAR: ${callerLocation}`);
  if (cleanDetalle || (!isFromOne && isAtResidentHome && vulnSummary)) {
    preLines.push('--- INFORME INICIAL ---');
    if (cleanDetalle) preLines.push(cleanDetalle);
    if (!isFromOne && isAtResidentHome && vulnSummary) {
      preLines.push(`VULNERABILIDAD HOGAR: ${vulnSummary}`);
    }
  }

  const alertanteGeo =
    liveRtdb?.lat && liveRtdb?.lng
      ? {
          lat: Number(liveRtdb.lat),
          lng: Number(liveRtdb.lng),
          accuracy: Number(liveRtdb.accuracy || 10),
          address: location,
          telefono: callerPhone,
          timestamp: Number(liveRtdb.updatedAt || nowMs)
        }
      : report.geoReportanteInicial?.lat && report.geoReportanteInicial?.lng
        ? {
            lat: Number(report.geoReportanteInicial.lat),
            lng: Number(report.geoReportanteInicial.lng),
            accuracy: Number(report.geoReportanteInicial.accuracy || 10),
            address: location,
            telefono: callerPhone,
            timestamp: Number(report.createdAt || nowMs)
          }
        : incCoords
          ? {
              lat: incCoords.lat,
              lng: incCoords.lng,
              accuracy: incCoords.accuracy || 12,
              address: location,
              telefono: callerPhone,
              timestamp: Number(report.createdAt || nowMs)
            }
          : null;

  return {
    origenSistema: isFromOne ? 'SENTINEL_ONE' : 'SENTINEL_SOS',
    isFromOne,
    linkedSosReportId: idReporte,
    suggestedSosKey,
    sosIncidentType,
    originHeader,
    initialDetail: cleanDetalle,
    location,
    coords: incCoords,
    reference,
    callerName,
    callerPhone,
    callerLocation,
    alertanteGeo,
    preReport: preLines.join('\n')
  };
}

/**
 * Extrae y deduplica la lista completa de bomberos que vieron una Alerta, Conversación u Orden del Día
 * soportando Dual-Read (`vistos` map con timestamp, `conforme` CSV/array y `leidoPor` array).
 */
export function extractAlertViewersList(alertOrOrder = {}, personnelList = []) {
  if (!alertOrOrder || typeof alertOrOrder !== 'object') return [];
  const people = Array.isArray(personnelList) ? personnelList : [];

  const findPerson = (rawToken) => {
    const tok = String(rawToken || '').trim();
    if (!tok) return null;
    const tokUpper = tok.toUpperCase();
    const byReg = people.find((p) => String(p?.idRegistro || '').trim().toUpperCase() === tokUpper);
    if (byReg) return byReg;
    const byRad = people.find((p) => String(p?.idRadial || '').trim().toUpperCase() === tokUpper);
    if (byRad) return byRad;
    return null;
  };

  const viewersMap = new Map();

  const registerToken = (rawToken, seenAtMs = 0) => {
    const cleanTok = String(rawToken || '').trim();
    if (!cleanTok) return;
    const person = findPerson(cleanTok);
    const dedupKey = person?.idRegistro
      ? `REG:${String(person.idRegistro).trim()}`
      : person?.idRadial
        ? `RAD:${String(person.idRadial).trim().toUpperCase()}`
        : `RAW:${cleanTok.toUpperCase()}`;

    const ts = Number(seenAtMs || 0) || 0;
    const prev = viewersMap.get(dedupKey);
    if (prev) {
      if (ts > prev.seenAtMs) prev.seenAtMs = ts;
      if (!prev.person && person) prev.person = person;
      return;
    }

    const nombreRaw = person
      ? person.nombreBombero || person.nombre || 'VOLUNTARIO'
      : `ID ${cleanTok}`;
    viewersMap.set(dedupKey, {
      key: dedupKey,
      rawToken: cleanTok,
      person: person || null,
      idRegistro: person ? String(person.idRegistro || '').trim() : '',
      idRadial: person ? String(person.idRadial || '').trim() : cleanTok,
      nombre: String(nombreRaw).trim().toUpperCase(),
      shortName: person ? formatShortPersonName(nombreRaw) : `VOLUNTARIO (${cleanTok})`,
      cargo: person ? String(person.cargo || 'VOLUNTARIO').trim().toUpperCase() : 'VOLUNTARIO',
      compania: person ? Number(person.compania || 1) || 1 : 1,
      foto: person ? String(person.foto || '').trim() : '',
      seenAtMs: ts
    });
  };

  // 1. Mapa `vistos` ({ [idRegistro_o_idRadial]: timestampMs })
  if (alertOrOrder.vistos && typeof alertOrOrder.vistos === 'object' && !Array.isArray(alertOrOrder.vistos)) {
    Object.entries(alertOrOrder.vistos).forEach(([k, v]) => {
      registerToken(k, Number(v || 0) || 0);
    });
  }

  // 2. Campo `conforme` (CSV o Array)
  const rawConf = alertOrOrder.conforme;
  if (Array.isArray(rawConf)) {
    rawConf.forEach((tok) => registerToken(tok, 0));
  } else if (typeof rawConf === 'string' && rawConf.trim()) {
    rawConf
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((tok) => registerToken(tok, 0));
  }

  // 3. Campo `leidoPor` (Array nativo Android NotificationActionReceiver)
  if (Array.isArray(alertOrOrder.leidoPor)) {
    alertOrOrder.leidoPor.forEach((tok) => registerToken(tok, 0));
  }

  return Array.from(viewersMap.values()).sort((a, b) => {
    if (a.seenAtMs !== b.seenAtMs && (a.seenAtMs > 0 || b.seenAtMs > 0)) {
      return b.seenAtMs - a.seenAtMs;
    }
    const radA = parseInt(String(a.idRadial || '').replace(/\D/g, ''), 10) || 9999;
    const radB = parseInt(String(b.idRadial || '').replace(/\D/g, ''), 10) || 9999;
    return radA - radB;
  });
}

// ============================================================================
// INFORME INSTITUCIONAL DIARIO (20:00 HRS — SENTINEL CAD -> SENTINEL CORE)
// ============================================================================

export const INSTITUTIONAL_REPORT_SERVICE_KEYS = [
  '10-0',
  '10-1',
  '10-2',
  '10-3',
  '10-4',
  '10-5',
  '10-6',
  '10-7',
  '10-8',
  '10-9',
  '10-10',
  '10-12',
  '10-30'
];

function stripAccentsUpper(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function compareRadialTokensNatural(aRad = '', bRad = '') {
  const aClean = String(aRad || '').trim().toUpperCase();
  const bClean = String(bRad || '').trim().toUpperCase();
  const aNum = parseInt(aClean.replace(/\D/g, ''), 10);
  const bNum = parseInt(bClean.replace(/\D/g, ''), 10);
  const aHas = !isNaN(aNum);
  const bHas = !isNaN(bNum);
  if (aHas && bHas && aNum !== bNum) return aNum - bNum;
  return aClean.localeCompare(bClean, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Clasifica universalmente un registro activo de `personal` en una de las 3 categorías
 * reglamentarias del Informe Institucional de Cuerpos de Bomberos de Chile:
 * - `'OFICIAL_GENERAL'` (Comandantes, Superintendente, Vicesuperintendente, Secretario/Tesorero/Intendente General)
 * - `'OFICIAL_COMPANIA'` (Directores, Capitanes, Tenientes, Ayudantes/Secretarios/Tesoreros/Intendentes de Compañía)
 * - `'INSPECTOR_AYUDANTE'` (Inspectores de Comandancia, Ayudantes Generales, Ayudantes de Comandancia/Superintendencia)
 * - `null` (Voluntarios, Maquinistas, Conductores, Honorarios sin cargo de oficialidad, Inactivos)
 */
export function classifyInstitutionalOfficerCategory(personDoc = {}) {
  if (!personDoc || typeof personDoc !== 'object') return null;

  const rawAct = personDoc.activo ?? personDoc.ACTIVO ?? personDoc.Activo;
  if (
    rawAct === false ||
    rawAct === 0 ||
    ['0', 'NO', 'FALSE', 'FALSO', 'INACTIVO', 'BAJA'].includes(String(rawAct ?? '').trim().toUpperCase())
  ) {
    return null;
  }

  const radial = String(personDoc.idRadial ?? personDoc.codigoRadial ?? '').trim().toUpperCase();
  if (!radial || radial === '0' || radial === 'S/R' || /^C\d+$/.test(radial)) {
    return null;
  }

  const cargoNorm = stripAccentsUpper(personDoc.cargo || personDoc.rango || '');
  const inspNorm = stripAccentsUpper(personDoc.inspector || '');

  // 1. Inspectores o Ayudantes del Cuerpo (Comandancia / Superintendencia / Generales)
  if (
    inspNorm ||
    cargoNorm.includes('INSPECTOR') ||
    (cargoNorm.includes('AYUDANTE') &&
      (cargoNorm.includes('GENERAL') ||
        cargoNorm.includes('COMANDAN') ||
        cargoNorm.includes('SUPERINTEND') ||
        cargoNorm.includes('CUERPO')))
  ) {
    return 'INSPECTOR_AYUDANTE';
  }

  // 2. Oficiales Generales
  if (
    cargoNorm.includes('COMANDANTE') ||
    cargoNorm.includes('VICESUPERINTENDENTE') ||
    cargoNorm.includes('VICE SUPERINTENDENTE') ||
    cargoNorm.includes('SUPERINTENDENTE') ||
    cargoNorm.includes('SECRETARIO GENERAL') ||
    cargoNorm.includes('PROSECRETARIO GENERAL') ||
    cargoNorm.includes('TESORERO GENERAL') ||
    cargoNorm.includes('PROTESORERO GENERAL') ||
    cargoNorm.includes('INTENDENTE GENERAL')
  ) {
    return 'OFICIAL_GENERAL';
  }

  // 3. Oficiales de Compañía
  if (
    cargoNorm.includes('DIRECTOR') ||
    cargoNorm.includes('CAPITAN') ||
    cargoNorm.includes('TENIENTE') ||
    cargoNorm.includes('AYUDANTE') ||
    cargoNorm.includes('SECRETARIO') ||
    cargoNorm.includes('TESORERO') ||
    cargoNorm.includes('INTENDENTE')
  ) {
    return 'OFICIAL_COMPANIA';
  }

  return null;
}

/**
 * Clasifica el motivo de una salida de material mayor a NO servicio (`10-9` administrativa, `6-14`, `6-15`).
 */
export function classifyNonServiceSalidaMotivo(bitacoraItem = {}) {
  const clave = String(bitacoraItem?.clave || bitacoraItem?.key || '').trim().toUpperCase();
  const rawMotivo = String(
    bitacoraItem?.preinforme ||
      bitacoraItem?.preinformeUnidad ||
      bitacoraItem?.observacion ||
      bitacoraItem?.observaciones ||
      bitacoraItem?.informe63 ||
      ''
  ).trim();
  const rawDir = String(bitacoraItem?.direccion || bitacoraItem?.lugar || '').trim();
  const combined = stripAccentsUpper(`${clave} ${rawMotivo} ${rawDir}`);

  if (clave === '6-14' || /\b6-?14\b|COMBUSTIBLE|PETROLEO|BENCINA|COPEC|SHELL|ARAMCO|PETROBRAS/.test(combined)) {
    return { categoria: '6-14', motivoLimpio: rawMotivo.toUpperCase() || '6-14 CARGA DE COMBUSTIBLE' };
  }
  if (clave === '6-15' || /\b6-?15\b|TALLER|MANTENCI|MECANIC|REVISION\s*TECNICA|HOSPITAL|CESFAM|POSTA/.test(combined)) {
    return { categoria: '6-15', motivoLimpio: rawMotivo.toUpperCase() || '6-15 TRASLADO / TALLER' };
  }
  if (/COMANDAN/.test(combined)) {
    return {
      categoria: 'TRAMITES_COMANDANCIA',
      motivoLimpio: rawMotivo.toUpperCase() || 'TRÁMITES DE COMANDANCIA'
    };
  }
  if (/SUPERINTEND|SUOERINTEND|INTENDENC/.test(combined)) {
    return {
      categoria: 'TRAMITES_SUPERINTENDENCIA',
      motivoLimpio: rawMotivo.toUpperCase() || 'TRÁMITES DE SUPERINTENDENCIA'
    };
  }
  if (/COMPANIA|\bCIA\b|CUARTEL/.test(combined)) {
    return {
      categoria: 'TRAMITES_COMPANIA',
      motivoLimpio: rawMotivo.toUpperCase() || 'TRÁMITES DE COMPAÑÍA'
    };
  }
  return {
    categoria: 'OTRO',
    motivoLimpio: (rawMotivo || rawDir || 'SALIDA ADMINISTRATIVA 10-9').toUpperCase()
  };
}

export function formatInstitutionalReportLongDateEs(dateIso = '') {
  const m = String(dateIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dt = m
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)
    : new Date();
  const dayNames = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
  const monthNames = [
    'ENERO',
    'FEBRERO',
    'MARZO',
    'ABRIL',
    'MAYO',
    'JUNIO',
    'JULIO',
    'AGOSTO',
    'SEPTIEMBRE',
    'OCTUBRE',
    'NOVIEMBRE',
    'DICIEMBRE'
  ];
  return `${dayNames[dt.getDay()]} ${String(dt.getDate()).padStart(2, '0')} DE ${monthNames[dt.getMonth()]} DE ${dt.getFullYear()}`;
}

function extractBaseEmergencyKey(rawClave = '') {
  const clean = String(rawClave || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean.startsWith('10-12')) return '10-12';
  const m = clean.match(/^(10-\d+|9-0)/);
  if (m) return m[1];
  const basePart = clean.split(/[\s./xX-]+/).filter(Boolean);
  if (basePart.length >= 2 && (basePart[0] === '10' || basePart[0] === '9')) {
    return `${basePart[0]}-${basePart[1]}`;
  }
  return clean;
}

/**
 * Calcula automáticamente todas las secciones del Informe Institucional Diario (20:00 hrs)
 * a partir de los vehículos, personal, despachos y bitácoras de la institución activa.
 */
export function computeInstitutionalDailyReport({
  dateIso = '',
  referenceTimestamp = Date.now(),
  vehicles = [],
  personnel = [],
  activeServices = [],
  historicalServices = [],
  bitacoraList = [],
  previousReports = [],
  institutionName = '',
  operador = null,
  equiposFueraServicio = [],
  observacionCentral = ''
} = {}) {
  const resolvedIso =
    /^\d{4}-\d{2}-\d{2}$/.test(String(dateIso || '').trim())
      ? String(dateIso).trim()
      : getLocalISODateString(new Date(referenceTimestamp || Date.now()));
  const [yr, mo, dy] = resolvedIso.split('-').map((n) => parseInt(n, 10));

  const dayStartMs = new Date(yr, mo - 1, dy, 0, 0, 0, 0).getTime();
  const dayEndMs = new Date(yr, mo - 1, dy, 23, 59, 59, 999).getTime();
  // Ventana nocturna desde las 20:00 hrs del día anterior para no perder emergencias ocurridas tras el cierre 0-0 anterior
  const prevNight20Ms = new Date(yr, mo - 1, dy - 1, 20, 0, 0, 0).getTime();

  const alreadyReportedServices = new Set();
  const alreadyReportedSalidas = new Set();
  (Array.isArray(previousReports) ? previousReports : []).forEach((rep) => {
    const repIso = String(rep?.fechaIso || rep?.idInforme || '').trim();
    if (!repIso || repIso === resolvedIso) return;
    (Array.isArray(rep?.idsServiciosIncluidos) ? rep.idsServiciosIncluidos : []).forEach((id) => {
      if (id) alreadyReportedServices.add(String(id).trim());
    });
    (Array.isArray(rep?.idsSalidasIncluidas) ? rep.idsSalidasIncluidas : []).forEach((id) => {
      if (id) alreadyReportedSalidas.add(String(id).trim());
    });
  });

  const isTimestampInReportWindow = (ts, targetDateStr = '', alreadyIncluded = false) => {
    if (alreadyIncluded) return false;
    const numTs = Number(ts || 0);
    if (numTs > 100000000000) {
      return numTs >= prevNight20Ms && numTs <= dayEndMs;
    }
    if (targetDateStr) {
      const targetDdmmyyyy = `${String(dy).padStart(2, '0')}-${String(mo).padStart(2, '0')}-${yr}`;
      const normD = formatEpochToDDMMYYYY(targetDateStr) || String(targetDateStr).trim();
      return normD === targetDdmmyyyy || normD === resolvedIso;
    }
    return false;
  };

  // 1. Catálogo ordenado de unidades de la institución
  const sortedVehicles = [...(Array.isArray(vehicles) ? vehicles : [])]
    .filter((v) => v && String(v.idCarro || v.id || '').trim())
    .sort((a, b) => compareVehicleIdsCanonical(a.idCarro || a.id, b.idCarro || b.id));

  const unitIdsCatalog = [];
  const unitCompanyById = new Map();
  const seenUnitNorm = new Set();
  sortedVehicles.forEach((v) => {
    const rawId = String(v.idCarro || v.id || '').trim().toUpperCase();
    const normKey = rawId.replace(/-/g, '');
    if (!rawId || seenUnitNorm.has(normKey)) return;
    seenUnitNorm.add(normKey);
    unitIdsCatalog.push(rawId);
    unitCompanyById.set(rawId, resolveCompanyFromVehicleId(rawId, v.compania));
  });

  const resolveCanonicalCarroId = (carroRaw = '') => {
    const clean = String(carroRaw || '').trim().toUpperCase();
    if (!clean) return '';
    const norm = clean.replace(/-/g, '');
    const match = unitIdsCatalog.find((u) => u.replace(/-/g, '') === norm);
    return match || clean;
  };

  // 2. Despachos (Servicios de Emergencia) dentro de la jornada
  const allServicesMap = new Map();
  [...(Array.isArray(historicalServices) ? historicalServices : []), ...(Array.isArray(activeServices) ? activeServices : [])].forEach(
    (svc) => {
      if (!svc || typeof svc !== 'object') return;
      const idServicio = String(svc.idServicio || svc.id || '').trim();
      if (!idServicio || idServicio === 'draft-session') return;
      const est = String(svc.estado || '').trim().toLowerCase();
      const hasUnits =
        (Array.isArray(svc.units) && svc.units.length > 0) ||
        (svc.unidades && typeof svc.unidades === 'object' && Object.keys(svc.unidades).length > 0);
      // Ignorar borradores de pre-despacho cancelados sin unidades
      if ((est === 'pre-despacho' && !hasUnits) || ((est === 'finalizado' || est === 'finalizada') && !hasUnits && !svc.h67)) {
        return;
      }
      const ts =
        parseToEpochMs(svc.createdAt) ||
        parseToEpochMs(svc.timestamp) ||
        parseToEpochMs(svc.h67) ||
        0;
      if (!isTimestampInReportWindow(ts, svc.fechaDespacho || svc.fecha, alreadyReportedServices.has(idServicio))) {
        return;
      }
      allServicesMap.set(idServicio, {
        idServicio,
        timestamp: ts || dayStartMs,
        clave: String(svc.clave || svc.key || '').trim().toUpperCase(),
        claveApoyo: String(svc.claveApoyo || '').trim().toUpperCase(),
        direccion: String(svc.direccion || svc.location || '').trim().toUpperCase(),
        unidadesSet: new Set(
          [
            ...(Array.isArray(svc.units) ? svc.units.map((u) => resolveCanonicalCarroId(u?.name || u?.idCarro)) : []),
            ...(svc.unidades && typeof svc.unidades === 'object'
              ? Object.keys(svc.unidades).map((k) => resolveCanonicalCarroId(k))
              : [])
          ].filter(Boolean)
        )
      });
    }
  );

  // 3. Bitácoras (Salidas a Servicio vs. Salidas a No Servicio) dentro de la jornada
  const serviceExitsByCarro = new Map();
  const nonServiceExitsByCarro = new Map();
  unitIdsCatalog.forEach((uId) => {
    serviceExitsByCarro.set(uId, 0);
    nonServiceExitsByCarro.set(uId, 0);
  });

  const nonServiceMotivos = {
    c614: 0,
    c615: 0,
    tramitesComandancia: 0,
    tramitesSuperintendencia: 0,
    tramitesCompania: 0,
    otrosCount: 0,
    otrosMap: new Map()
  };
  const detalleSalidasNoServicio = [];
  const idsSalidasIncluidas = [];
  const seenBitacoraIds = new Set();
  const countedServiceUnitPairs = new Set();

  (Array.isArray(bitacoraList) ? bitacoraList : []).forEach((rawBit) => {
    if (!rawBit || typeof rawBit !== 'object') return;
    const idSalida = String(rawBit.idSalida || rawBit.id || '').trim();
    if (idSalida && seenBitacoraIds.has(idSalida)) return;
    if (idSalida) seenBitacoraIds.add(idSalida);

    const carro = resolveCanonicalCarroId(rawBit.carro || rawBit.idCarro);
    if (!carro) return;

    const ts60 =
      parseToEpochMs(rawBit.tiempos?.h60) ||
      parseToEpochMs(rawBit.h60) ||
      parseToEpochMs(rawBit.epoch60) ||
      parseToEpochMs(rawBit.timestamp) ||
      parseToEpochMs(rawBit._metaTimestamp) ||
      0;
    const dateHint = rawBit.fechaBase || rawBit.fecha60 || rawBit.fecha || '';

    if (!isTimestampInReportWindow(ts60, dateHint, idSalida && alreadyReportedSalidas.has(idSalida))) {
      return;
    }

    if (idSalida) idsSalidasIncluidas.push(idSalida);

    const idServicio = String(rawBit.idServicio || '').trim();
    const clave = String(rawBit.clave || rawBit.key || '').trim().toUpperCase();
    const isNonServiceSpecial =
      !idServicio || clave === '6-14' || clave === '6-15';

    if (!isNonServiceSpecial) {
      serviceExitsByCarro.set(carro, (serviceExitsByCarro.get(carro) || 0) + 1);
      countedServiceUnitPairs.add(`${idServicio}|${carro}`);
      if (!allServicesMap.has(idServicio)) {
        allServicesMap.set(idServicio, {
          idServicio,
          timestamp: ts60 || dayStartMs,
          clave: clave || '10-0',
          claveApoyo: String(rawBit.claveApoyo || '').trim().toUpperCase(),
          direccion: String(rawBit.direccion || rawBit.lugar || '').trim().toUpperCase(),
          unidadesSet: new Set([carro])
        });
      } else {
        allServicesMap.get(idServicio).unidadesSet.add(carro);
      }
    } else {
      nonServiceExitsByCarro.set(carro, (nonServiceExitsByCarro.get(carro) || 0) + 1);
      const { categoria, motivoLimpio } = classifyNonServiceSalidaMotivo(rawBit);
      if (categoria === '6-14') nonServiceMotivos.c614 += 1;
      else if (categoria === '6-15') nonServiceMotivos.c615 += 1;
      else if (categoria === 'TRAMITES_COMANDANCIA') nonServiceMotivos.tramitesComandancia += 1;
      else if (categoria === 'TRAMITES_SUPERINTENDENCIA') nonServiceMotivos.tramitesSuperintendencia += 1;
      else if (categoria === 'TRAMITES_COMPANIA') nonServiceMotivos.tramitesCompania += 1;
      else {
        nonServiceMotivos.otrosCount += 1;
        nonServiceMotivos.otrosMap.set(
          motivoLimpio,
          (nonServiceMotivos.otrosMap.get(motivoLimpio) || 0) + 1
        );
      }

      detalleSalidasNoServicio.push({
        idSalida: idSalida || `SAL-${detalleSalidasNoServicio.length + 1}`,
        timestamp: ts60 || dayStartMs,
        hora: ts60 ? formatEpochToHHMM(ts60) : '--:--',
        carro,
        compania: unitCompanyById.get(carro) || resolveCompanyFromVehicleId(carro),
        clave: clave || '10-9',
        direccion: String(rawBit.direccion || rawBit.lugar || '').trim().toUpperCase(),
        motivo: motivoLimpio,
        categoriaMotivo: categoria
      });
    }
  });

  // Si algún despacho activo/histórico tiene unidades asignadas cuya bitácora aún no estaba en bitacoraList local, contabilizarlas sin duplicar
  allServicesMap.forEach((svc) => {
    svc.unidadesSet.forEach((carro) => {
      const pairKey = `${svc.idServicio}|${carro}`;
      if (!countedServiceUnitPairs.has(pairKey)) {
        countedServiceUnitPairs.add(pairKey);
        serviceExitsByCarro.set(carro, (serviceExitsByCarro.get(carro) || 0) + 1);
      }
    });
  });

  // Contabilizar tipos de servicio (10-0 .. 10-30)
  const tiposServicio = {};
  INSTITUTIONAL_REPORT_SERVICE_KEYS.forEach((k) => {
    tiposServicio[k] = 0;
  });
  const otrosTiposMap = new Map();
  const detalleServicios = Array.from(allServicesMap.values())
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
    .map((svc) => {
      const baseKey = extractBaseEmergencyKey(svc.clave);
      if (baseKey in tiposServicio) {
        tiposServicio[baseKey] += 1;
      } else if (baseKey) {
        otrosTiposMap.set(baseKey, (otrosTiposMap.get(baseKey) || 0) + 1);
      }
      const displayClave =
        baseKey === '10-12' && svc.claveApoyo
          ? formatSupport1012Key(svc.claveApoyo)
          : svc.clave || baseKey || 'SERVICIO';
      return {
        idServicio: svc.idServicio,
        timestamp: svc.timestamp,
        hora: svc.timestamp ? formatEpochToHHMM(svc.timestamp) : '--:--',
        clave: displayClave,
        claveBase: baseKey,
        direccion: svc.direccion || 'SIN DIRECCIÓN',
        unidades: Array.from(svc.unidadesSet).sort(compareVehicleIdsCanonical)
      };
    });

  detalleSalidasNoServicio.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  const buildUnitCountArray = (countsMap) => {
    const allIds = Array.from(new Set([...unitIdsCatalog, ...Array.from(countsMap.keys())])).sort(
      compareVehicleIdsCanonical
    );
    return allIds.map((idCarro) => ({
      idCarro,
      compania: unitCompanyById.get(idCarro) || resolveCompanyFromVehicleId(idCarro),
      salidas: Number(countsMap.get(idCarro) || 0)
    }));
  };

  const unidadesServicioConteo = buildUnitCountArray(serviceExitsByCarro);
  const totalSalidasServicioUnidades = unidadesServicioConteo.reduce((acc, u) => acc + u.salidas, 0);
  const totalServicios = detalleServicios.length;

  const unidadesNoServicioConteo = buildUnitCountArray(nonServiceExitsByCarro);
  const totalSalidasNoServicio = unidadesNoServicioConteo.reduce((acc, u) => acc + u.salidas, 0);

  // 4. Unidades y Equipos Fuera de Servicio (0-8) al momento del informe
  const unidades08 = sortedVehicles
    .filter((v) => {
      const est = String(v.estado ?? '').trim().toUpperCase();
      return est === '0-8' || est === '0' || est === 'FUERA DE SERVICIO';
    })
    .map((v) => {
      const idCarro = String(v.idCarro || v.id || '').trim().toUpperCase();
      return {
        idCarro,
        compania: resolveCompanyFromVehicleId(idCarro, v.compania),
        motivo: String(v.motivo08 || v.observacion || v.notas || 'MANTENCIÓN / FUERA DE SERVICIO')
          .trim()
          .toUpperCase()
      };
    });

  const cleanEquipos08 = (Array.isArray(equiposFueraServicio) ? equiposFueraServicio : [])
    .map((eq) =>
      typeof eq === 'string'
        ? { nombre: eq.trim().toUpperCase(), motivo: '0-8 FUERA DE SERVICIO' }
        : {
            nombre: String(eq?.nombre || '').trim().toUpperCase(),
            motivo: String(eq?.motivo || '0-8 FUERA DE SERVICIO').trim().toUpperCase()
          }
    )
    .filter((eq) => Boolean(eq.nombre));

  // 5. Oficiales e Inspectores / Ayudantes Fuera de Servicio (Estado != 0-9)
  const oficialesGenerales = [];
  const oficialesCompania = [];
  const inspectoresAyudantes = [];
  const catalogoOficiales = {
    oficialesGenerales: [],
    oficialesCompania: [],
    inspectoresAyudantes: []
  };

  (Array.isArray(personnel) ? personnel : []).forEach((p) => {
    const cat = classifyInstitutionalOfficerCategory(p);
    if (!cat) return;

    const idRadial = String(p.idRadial ?? p.codigoRadial ?? '').trim().toUpperCase();
    const rawNombre = String(p.nombreBombero || p.nombre || `${p.nombres || ''} ${p.apellidos || ''}`).trim();
    const cargo = String(p.cargo || p.inspector || 'OFICIAL').trim().toUpperCase();
    const compania = parseInt(String(p.compania ?? '1').replace(/\D/g, ''), 10) || 1;
    const rawEst = String(p.estadoBase || p.estado || '0-9').trim().toUpperCase();
    const isAvailable09 =
      rawEst === '0-9' || rawEst === '1' || rawEst === 'DISPONIBLE' || rawEst === 'EN CUARTEL';

    const entry = {
      idRegistro: String(p.idRegistro || p.id || '').trim(),
      idRadial,
      nombre: rawNombre.toUpperCase(),
      shortName: formatShortPersonName(rawNombre).toUpperCase(),
      cargo,
      inspector: String(p.inspector || '').trim().toUpperCase(),
      compania,
      estado: isAvailable09 ? '0-9' : rawEst || '0-8',
      motivo: String(p.motivoLicencia || '').trim().toUpperCase()
    };

    if (cat === 'OFICIAL_GENERAL') {
      catalogoOficiales.oficialesGenerales.push(entry);
      if (!isAvailable09) oficialesGenerales.push(entry);
    } else if (cat === 'OFICIAL_COMPANIA') {
      catalogoOficiales.oficialesCompania.push(entry);
      if (!isAvailable09) oficialesCompania.push(entry);
    } else if (cat === 'INSPECTOR_AYUDANTE') {
      catalogoOficiales.inspectoresAyudantes.push(entry);
      if (!isAvailable09) inspectoresAyudantes.push(entry);
    }
  });

  const sortOfficers = (arr) => arr.sort((a, b) => compareRadialTokensNatural(a.idRadial, b.idRadial));
  sortOfficers(oficialesGenerales);
  sortOfficers(oficialesCompania);
  sortOfficers(inspectoresAyudantes);
  sortOfficers(catalogoOficiales.oficialesGenerales);
  sortOfficers(catalogoOficiales.oficialesCompania);
  sortOfficers(catalogoOficiales.inspectoresAyudantes);

  const instTitle = formatCanonicalInstitutionTitle(institutionName || 'CUERPO DE BOMBEROS');
  const fechaLarga = formatInstitutionalReportLongDateEs(resolvedIso);
  const mensajeCierreRadial = `LA CENTRAL DE ALARMAS DEL ${instTitle}, FINALIZA INFORME INSTITUCIONAL CORRESPONDIENTE AL DÍA ${fechaLarga}, QUEDANDO ESTA CENTRAL CON CLAVE 0-0, SOLO LLAMADAS DE EMERGENCIAS.`;

  const opObj = {
    idRegistro: String(operador?.idRegistro || operador?.id || '').trim(),
    idRadial: String(operador?.idRadial || '').trim(),
    nombre: String(operador?.nombreBombero || operador?.nombre || 'CENTRAL DE ALARMAS').trim().toUpperCase()
  };

  return {
    idInforme: resolvedIso,
    fechaIso: resolvedIso,
    fechaLarga,
    timestamp: Number(referenceTimestamp || Date.now()),
    ventanaInicioTimestamp: prevNight20Ms,
    ventanaFinTimestamp: Number(referenceTimestamp || Date.now()),
    operador: opObj,
    claveCentralCierre: '0-0',
    salidaServicio: {
      noSeRegistra: totalServicios === 0 && totalSalidasServicioUnidades === 0,
      totalSalidasUnidades: totalSalidasServicioUnidades,
      totalServicios,
      unidadesConteo: unidadesServicioConteo,
      tiposServicio,
      otrosTipos: Array.from(otrosTiposMap.entries()).map(([clave, cantidad]) => ({ clave, cantidad })),
      detalleServicios
    },
    salidaNoServicio: {
      noSeRegistra: totalSalidasNoServicio === 0,
      totalSalidas: totalSalidasNoServicio,
      unidadesConteo: unidadesNoServicioConteo,
      motivos: {
        c614: nonServiceMotivos.c614,
        c615: nonServiceMotivos.c615,
        tramitesComandancia: nonServiceMotivos.tramitesComandancia,
        tramitesSuperintendencia: nonServiceMotivos.tramitesSuperintendencia,
        tramitesCompania: nonServiceMotivos.tramitesCompania,
        otrosCount: nonServiceMotivos.otrosCount,
        otrosDetalle: Array.from(nonServiceMotivos.otrosMap.entries()).map(([motivo, cantidad]) => ({
          motivo,
          cantidad
        }))
      },
      detalleSalidas: detalleSalidasNoServicio
    },
    unidadesFueraServicio: {
      noSeRegistra: unidades08.length === 0 && cleanEquipos08.length === 0,
      unidades: unidades08,
      equipos: cleanEquipos08
    },
    oficialesFueraServicio: {
      oficialesGenerales,
      oficialesCompania,
      inspectoresAyudantes
    },
    catalogoOficiales,
    idsServiciosIncluidos: Array.from(allServicesMap.keys()),
    idsSalidasIncluidas,
    observacionCentral: String(observacionCentral || '').trim().toUpperCase(),
    mensajeCierreRadial
  };
}

/**
 * Construye el documento canónico listo para guardar en `informes_institucionales/{fechaIso}`.
 */
export function buildCanonicalInstitutionalReportDoc(raw = {}) {
  const nowMs = Date.now();
  const fechaIso =
    /^\d{4}-\d{2}-\d{2}$/.test(String(raw.fechaIso || raw.idInforme || '').trim())
      ? String(raw.fechaIso || raw.idInforme).trim()
      : getLocalISODateString(new Date(raw.timestamp || nowMs));

  const cleanOfficerEntry = (o = {}) => ({
    idRegistro: String(o.idRegistro || '').trim(),
    idRadial: String(o.idRadial || '').trim().toUpperCase(),
    nombre: String(o.nombre || '').trim().toUpperCase(),
    shortName: String(o.shortName || formatShortPersonName(o.nombre || '')).trim().toUpperCase(),
    cargo: String(o.cargo || '').trim().toUpperCase(),
    compania: Number(o.compania || 1) || 1,
    estado: String(o.estado || '0-8').trim().toUpperCase(),
    motivo: String(o.motivo || '').trim().toUpperCase()
  });

  const tiposServicio = {};
  INSTITUTIONAL_REPORT_SERVICE_KEYS.forEach((k) => {
    tiposServicio[k] = Number(raw.salidaServicio?.tiposServicio?.[k] || 0) || 0;
  });

  return {
    idInforme: fechaIso,
    fechaIso,
    timestamp: Number(raw.timestamp || nowMs),
    ventanaInicioTimestamp: Number(raw.ventanaInicioTimestamp || nowMs),
    ventanaFinTimestamp: Number(raw.ventanaFinTimestamp || raw.timestamp || nowMs),
    operador: {
      idRegistro: String(raw.operador?.idRegistro || '').trim(),
      idRadial: String(raw.operador?.idRadial || '').trim().toUpperCase(),
      nombre: String(raw.operador?.nombre || 'CENTRAL DE ALARMAS').trim().toUpperCase()
    },
    claveCentralCierre: String(raw.claveCentralCierre || '0-0').trim().toUpperCase(),
    salidaServicio: {
      noSeRegistra: Boolean(raw.salidaServicio?.noSeRegistra),
      totalSalidasUnidades: Number(raw.salidaServicio?.totalSalidasUnidades || 0) || 0,
      totalServicios: Number(raw.salidaServicio?.totalServicios || 0) || 0,
      unidadesConteo: (Array.isArray(raw.salidaServicio?.unidadesConteo)
        ? raw.salidaServicio.unidadesConteo
        : []
      ).map((u) => ({
        idCarro: String(u?.idCarro || '').trim().toUpperCase(),
        compania: Number(u?.compania || 1) || 1,
        salidas: Number(u?.salidas || 0) || 0
      })),
      tiposServicio,
      otrosTipos: (Array.isArray(raw.salidaServicio?.otrosTipos) ? raw.salidaServicio.otrosTipos : []).map(
        (x) => ({
          clave: String(x?.clave || '').trim().toUpperCase(),
          cantidad: Number(x?.cantidad || 0) || 0
        })
      ),
      detalleServicios: (Array.isArray(raw.salidaServicio?.detalleServicios)
        ? raw.salidaServicio.detalleServicios
        : []
      ).map((s) => ({
        idServicio: String(s?.idServicio || '').trim(),
        timestamp: Number(s?.timestamp || 0) || 0,
        clave: String(s?.clave || '').trim().toUpperCase(),
        direccion: String(s?.direccion || '').trim().toUpperCase(),
        unidades: (Array.isArray(s?.unidades) ? s.unidades : []).map((u) =>
          String(u || '').trim().toUpperCase()
        )
      }))
    },
    salidaNoServicio: {
      noSeRegistra: Boolean(raw.salidaNoServicio?.noSeRegistra),
      totalSalidas: Number(raw.salidaNoServicio?.totalSalidas || 0) || 0,
      unidadesConteo: (Array.isArray(raw.salidaNoServicio?.unidadesConteo)
        ? raw.salidaNoServicio.unidadesConteo
        : []
      ).map((u) => ({
        idCarro: String(u?.idCarro || '').trim().toUpperCase(),
        compania: Number(u?.compania || 1) || 1,
        salidas: Number(u?.salidas || 0) || 0
      })),
      motivos: {
        c614: Number(raw.salidaNoServicio?.motivos?.c614 || 0) || 0,
        c615: Number(raw.salidaNoServicio?.motivos?.c615 || 0) || 0,
        tramitesComandancia: Number(raw.salidaNoServicio?.motivos?.tramitesComandancia || 0) || 0,
        tramitesSuperintendencia: Number(raw.salidaNoServicio?.motivos?.tramitesSuperintendencia || 0) || 0,
        tramitesCompania: Number(raw.salidaNoServicio?.motivos?.tramitesCompania || 0) || 0,
        otrosCount: Number(raw.salidaNoServicio?.motivos?.otrosCount || 0) || 0,
        otrosDetalle: (Array.isArray(raw.salidaNoServicio?.motivos?.otrosDetalle)
          ? raw.salidaNoServicio.motivos.otrosDetalle
          : []
        ).map((m) => ({
          motivo: String(m?.motivo || '').trim().toUpperCase(),
          cantidad: Number(m?.cantidad || 0) || 0
        }))
      },
      detalleSalidas: (Array.isArray(raw.salidaNoServicio?.detalleSalidas)
        ? raw.salidaNoServicio.detalleSalidas
        : []
      ).map((d) => ({
        idSalida: String(d?.idSalida || '').trim(),
        timestamp: Number(d?.timestamp || 0) || 0,
        carro: String(d?.carro || '').trim().toUpperCase(),
        clave: String(d?.clave || '10-9').trim().toUpperCase(),
        direccion: String(d?.direccion || '').trim().toUpperCase(),
        motivo: String(d?.motivo || '').trim().toUpperCase(),
        categoriaMotivo: String(d?.categoriaMotivo || 'OTRO').trim().toUpperCase()
      }))
    },
    unidadesFueraServicio: {
      noSeRegistra: Boolean(raw.unidadesFueraServicio?.noSeRegistra),
      unidades: (Array.isArray(raw.unidadesFueraServicio?.unidades)
        ? raw.unidadesFueraServicio.unidades
        : []
      ).map((u) => ({
        idCarro: String(u?.idCarro || '').trim().toUpperCase(),
        compania: Number(u?.compania || 1) || 1,
        motivo: String(u?.motivo || '').trim().toUpperCase()
      })),
      equipos: (Array.isArray(raw.unidadesFueraServicio?.equipos)
        ? raw.unidadesFueraServicio.equipos
        : []
      ).map((eq) => ({
        nombre: String(eq?.nombre || '').trim().toUpperCase(),
        motivo: String(eq?.motivo || '').trim().toUpperCase()
      }))
    },
    oficialesFueraServicio: {
      oficialesGenerales: (Array.isArray(raw.oficialesFueraServicio?.oficialesGenerales)
        ? raw.oficialesFueraServicio.oficialesGenerales
        : []
      ).map(cleanOfficerEntry),
      oficialesCompania: (Array.isArray(raw.oficialesFueraServicio?.oficialesCompania)
        ? raw.oficialesFueraServicio.oficialesCompania
        : []
      ).map(cleanOfficerEntry),
      inspectoresAyudantes: (Array.isArray(raw.oficialesFueraServicio?.inspectoresAyudantes)
        ? raw.oficialesFueraServicio.inspectoresAyudantes
        : []
      ).map(cleanOfficerEntry)
    },
    idsServiciosIncluidos: (Array.isArray(raw.idsServiciosIncluidos) ? raw.idsServiciosIncluidos : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean),
    idsSalidasIncluidas: (Array.isArray(raw.idsSalidasIncluidas) ? raw.idsSalidasIncluidas : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean),
    observacionCentral: String(raw.observacionCentral || '').trim().toUpperCase(),
    mensajeCierreRadial: String(raw.mensajeCierreRadial || '').trim().toUpperCase(),
    _metaTimestamp: Number(raw._metaTimestamp || nowMs)
  };
}

/**
 * Normalizador Dual-Read para documentos de `informes_institucionales`.
 */
export function normalizeInstitutionalReportDoc(docId, raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const canonical = buildCanonicalInstitutionalReportDoc({
    ...raw,
    idInforme: raw.idInforme || docId,
    fechaIso: raw.fechaIso || docId,
    _metaTimestamp: raw._metaTimestamp || raw.timestamp || 0
  });
  return {
    ...canonical,
    id: String(docId || canonical.idInforme),
    fechaLarga: formatInstitutionalReportLongDateEs(canonical.fechaIso),
    fechaFormateada: formatEpochToDDMMYYYY(canonical.timestamp) || canonical.fechaIso,
    horaFormateada: formatEpochToHHMM(canonical.timestamp) || '20:00'
  };
}

/**
 * Genera el HTML A4 oficial de alta legibilidad para descargar / imprimir el Informe Institucional
 * tanto desde SENTINEL CAD (botón superior izquierdo "Descargar") como desde SENTINEL CORE.
 */
export function buildInstitutionalReportOfficialHtml(reportDoc = {}, { institutionName = '', logoUrl = '' } = {}) {
  const rep = normalizeInstitutionalReportDoc(reportDoc?.idInforme || reportDoc?.fechaIso || '', reportDoc) || {};
  const instTitle = formatCanonicalInstitutionTitle(institutionName || 'CUERPO DE BOMBEROS');
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const resolvedLogo = logoUrl || (typeof window !== 'undefined' ? `${window.location.origin}/Logo.png` : '/Logo.png');
  const serv = rep.salidaServicio || {};
  const noServ = rep.salidaNoServicio || {};
  const u08 = rep.unidadesFueraServicio || {};
  const off = rep.oficialesFueraServicio || {};

  const renderUnitChips = (list = [], highlightPositive = true) => {
    if (!Array.isArray(list) || list.length === 0) {
      return '<span class="empty-pill">SIN UNIDADES REGISTRADAS</span>';
    }
    return list
      .map((u) => {
        const count = Number(u.salidas || 0);
        const active = highlightPositive && count > 0;
        return `<div class="unit-chip ${active ? 'active' : ''}">
          <span class="u-name">${esc(u.idCarro)}</span>
          <span class="u-val">${count}</span>
        </div>`;
      })
      .join('');
  };

  const serviceKeysHtml = INSTITUTIONAL_REPORT_SERVICE_KEYS.map((k) => {
    const val = Number(serv.tiposServicio?.[k] || 0);
    return `<div class="unit-chip ${val > 0 ? 'active-red' : ''}">
      <span class="u-name">${esc(k)}</span>
      <span class="u-val">${val}</span>
    </div>`;
  }).join('');

  const renderOfficersList = (arr = []) => {
    if (!Array.isArray(arr) || arr.length === 0) {
      return '<div class="no-reg-box">NO SE REGISTRA (TODOS 0-9 EN SERVICIO)</div>';
    }
    return `<div class="officers-grid">${arr
      .map(
        (o) => `<div class="officer-pill">
          <span class="o-rad">${esc(o.idRadial)}</span>
          <span class="o-info"><b>${esc(o.cargo)}</b> • ${esc(o.shortName || o.nombre)}</span>
          <span class="o-st">${esc(o.estado)}${o.motivo ? ` (${esc(o.motivo)})` : ''}</span>
        </div>`
      )
      .join('')}</div>`;
  };

  const motivos = noServ.motivos || {};
  const otrosMotivosHtml =
    Array.isArray(motivos.otrosDetalle) && motivos.otrosDetalle.length > 0
      ? motivos.otrosDetalle
          .map((m) => `<span class="motive-extra">${esc(m.motivo)}: <b>${Number(m.cantidad || 0)}</b></span>`)
          .join(' ')
      : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Informe_Institucional_${esc(rep.fechaIso)}</title>
<style>
  @page { size: A4 portrait; margin: 9mm 11mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-family: 'Segoe UI', Roboto, Arial, sans-serif; font-size: 10px; line-height: 1.35; }
  .header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2.5px solid #991b1b; padding-bottom: 8px; margin-bottom: 10px; }
  .header-left { display: flex; align-items: center; gap: 11px; }
  .logo { width: 52px; height: 52px; object-fit: contain; }
  .inst-title { font-size: 14px; font-weight: 900; color: #0f172a; letter-spacing: -0.2px; margin: 0; text-transform: uppercase; }
  .doc-sub { font-size: 10.5px; font-weight: 800; color: #991b1b; margin-top: 2px; text-transform: uppercase; letter-spacing: 0.4px; }
  .header-right { text-align: right; }
  .folio { font-size: 11px; font-weight: 900; color: #0f172a; font-family: Consolas, monospace; }
  .badge { display: inline-block; margin-top: 3px; background: #991b1b; color: #ffffff; font-size: 8.5px; font-weight: 800; padding: 2px 8px; border-radius: 99px; letter-spacing: 0.5px; }
  .meta-bar { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; margin-bottom: 10px; }
  .meta-card { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 7px; padding: 6px 8px; }
  .meta-lbl { font-size: 8px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px; }
  .meta-val { font-size: 10.5px; font-weight: 900; color: #0f172a; margin-top: 1px; }
  .sec { border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 9px; overflow: hidden; }
  .sec-hd { background: #0f172a; color: #ffffff; padding: 5px 10px; display: flex; align-items: center; justify-content: space-between; font-size: 9.5px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.4px; }
  .sec-badge-ok { background: #16a34a; color: #ffffff; padding: 1.5px 7px; border-radius: 99px; font-size: 8px; font-weight: 900; }
  .sec-badge-warn { background: #dc2626; color: #ffffff; padding: 1.5px 7px; border-radius: 99px; font-size: 8px; font-weight: 900; }
  .sec-body { padding: 8px 10px; background: #ffffff; }
  .sub-lbl { font-size: 8.5px; font-weight: 800; color: #475569; text-transform: uppercase; margin-bottom: 5px; letter-spacing: 0.3px; }
  .chips-wrap { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
  .unit-chip { display: inline-flex; align-items: center; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; background: #f8fafc; }
  .unit-chip .u-name { padding: 3px 6px; font-weight: 800; font-size: 9px; color: #334155; font-family: Consolas, monospace; }
  .unit-chip .u-val { padding: 3px 6px; background: #e2e8f0; font-weight: 900; font-size: 9px; color: #0f172a; font-family: Consolas, monospace; min-width: 20px; text-align: center; }
  .unit-chip.active { border-color: #2563eb; background: #eff6ff; }
  .unit-chip.active .u-name { color: #1e40af; }
  .unit-chip.active .u-val { background: #2563eb; color: #ffffff; }
  .unit-chip.active-red { border-color: #dc2626; background: #fef2f2; }
  .unit-chip.active-red .u-name { color: #991b1b; }
  .unit-chip.active-red .u-val { background: #dc2626; color: #ffffff; }
  .motivos-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; margin-top: 4px; }
  .motivo-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 6px; background: #f8fafc; display: flex; align-items: center; justify-content: space-between; font-size: 8.5px; font-weight: 800; }
  .motivo-box.has { border-color: #d97706; background: #fffbeb; color: #92400e; }
  .motive-extra { display: inline-block; margin-top: 5px; margin-right: 5px; padding: 2.5px 7px; border-radius: 5px; background: #eff6ff; border: 1px solid #93c5fd; color: #1e3a8a; font-size: 8.5px; font-weight: 700; }
  .mini-table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 8.5px; }
  .mini-table th { background: #f1f5f9; color: #334155; text-align: left; padding: 3.5px 6px; border: 1px solid #cbd5e1; font-weight: 800; text-transform: uppercase; }
  .mini-table td { padding: 3.5px 6px; border: 1px solid #cbd5e1; color: #0f172a; }
  .no-reg-box { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; font-weight: 800; font-size: 8.5px; padding: 4px 8px; border-radius: 6px; display: inline-block; }
  .officers-grid { display: flex; flex-wrap: wrap; gap: 5px; }
  .officer-pill { display: inline-flex; align-items: center; gap: 5px; border: 1px solid #fca5a5; background: #fef2f2; border-radius: 6px; padding: 3px 7px; font-size: 8.5px; }
  .officer-pill .o-rad { background: #dc2626; color: #ffffff; font-weight: 900; padding: 1px 5px; border-radius: 4px; font-family: Consolas, monospace; }
  .officer-pill .o-st { color: #991b1b; font-weight: 900; }
  .officer-group { margin-bottom: 6px; }
  .officer-group:last-child { margin-bottom: 0; }
  .closing-box { margin-top: 10px; border: 2px solid #991b1b; background: #fef2f2; border-radius: 8px; padding: 8px 11px; text-align: center; font-weight: 900; font-size: 9.5px; color: #7f1d1d; text-transform: uppercase; letter-spacing: 0.3px; }
  .footer { margin-top: 10px; padding-top: 6px; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; font-size: 8px; color: #64748b; font-weight: 700; }
</style>
</head>
<body>
  <div class="header">
    <div class="header-left">
      <img class="logo" src="${esc(resolvedLogo)}" alt="Escudo" onerror="this.style.display='none'" />
      <div>
        <h1 class="inst-title">${esc(instTitle)}</h1>
        <div class="doc-sub">INFORME INSTITUCIONAL DIARIO • CENTRAL DE ALARMAS</div>
      </div>
    </div>
    <div class="header-right">
      <div class="folio">FOLIO INF-${esc(rep.fechaIso)}</div>
      <span class="badge">CLAVE DE CIERRE ${esc(rep.claveCentralCierre || '0-0')}</span>
    </div>
  </div>

  <div class="meta-bar">
    <div class="meta-card">
      <div class="meta-lbl">Correspondiente al Día</div>
      <div class="meta-val">${esc(rep.fechaLarga)}</div>
    </div>
    <div class="meta-card">
      <div class="meta-lbl">Hora de Emisión</div>
      <div class="meta-val">${esc(rep.horaFormateada)} HRS</div>
    </div>
    <div class="meta-card">
      <div class="meta-lbl">Operador Central</div>
      <div class="meta-val">${esc(rep.operador?.idRadial ? `[${rep.operador.idRadial}] ` : '')}${esc(rep.operador?.nombre || 'CENTRAL')}</div>
    </div>
    <div class="meta-card">
      <div class="meta-lbl">Resumen Operativo</div>
      <div class="meta-val">${Number(serv.totalServicios || 0)} Serv. • ${Number(noServ.totalSalidas || 0)} No Serv.</div>
    </div>
  </div>

  <div class="sec">
    <div class="sec-hd">
      <span>1. Salida de Material Mayor a Servicio y Tipo de Servicio</span>
      <span class="${serv.noSeRegistra ? 'sec-badge-ok' : 'sec-badge-warn'}">
        ${serv.noSeRegistra ? 'NO SE REGISTRA' : `${serv.totalServicios} SERVICIO(S) • ${serv.totalSalidasUnidades} SALIDA(S)`}
      </span>
    </div>
    <div class="sec-body">
      <div class="sub-lbl">Salidas por Unidad a Emergencia</div>
      <div class="chips-wrap">${renderUnitChips(serv.unidadesConteo, true)}</div>
      <div class="sub-lbl" style="margin-top:6px;">Tipo de Servicio (Claves Radiales)</div>
      <div class="chips-wrap" style="margin-bottom:0;">${serviceKeysHtml}</div>
      ${
        Array.isArray(serv.detalleServicios) && serv.detalleServicios.length > 0
          ? `<table class="mini-table">
              <thead><tr><th style="width:14%;">Servicio</th><th style="width:10%;">Hora</th><th style="width:14%;">Clave</th><th style="width:40%;">Dirección / Lugar</th><th style="width:22%;">Unidades</th></tr></thead>
              <tbody>
                ${serv.detalleServicios
                  .map(
                    (s) => `<tr>
                      <td><b>${esc(s.idServicio)}</b></td>
                      <td>${esc(formatEpochToHHMM(s.timestamp) || '--:--')}</td>
                      <td><b>${esc(s.clave)}</b></td>
                      <td>${esc(s.direccion)}</td>
                      <td>${esc((s.unidades || []).join(', ') || '-')}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : ''
      }
    </div>
  </div>

  <div class="sec">
    <div class="sec-hd">
      <span>2. Salida de Material Mayor a No Servicio y Motivo</span>
      <span class="${noServ.noSeRegistra ? 'sec-badge-ok' : 'sec-badge-warn'}">
        ${noServ.noSeRegistra ? 'NO SE REGISTRA' : `${noServ.totalSalidas} SALIDA(S) REGISTRADA(S)`}
      </span>
    </div>
    <div class="sec-body">
      <div class="sub-lbl">Salidas por Unidad a No Servicio</div>
      <div class="chips-wrap">${renderUnitChips(noServ.unidadesConteo, true)}</div>
      <div class="sub-lbl" style="margin-top:6px;">Desglose por Motivo</div>
      <div class="motivos-grid">
        <div class="motivo-box ${motivos.c614 > 0 ? 'has' : ''}"><span>6-14 Combustible</span><b>${Number(motivos.c614 || 0)}</b></div>
        <div class="motivo-box ${motivos.c615 > 0 ? 'has' : ''}"><span>6-15 Taller/Trasl.</span><b>${Number(motivos.c615 || 0)}</b></div>
        <div class="motivo-box ${motivos.tramitesComandancia > 0 ? 'has' : ''}"><span>Trám. Comandancia</span><b>${Number(motivos.tramitesComandancia || 0)}</b></div>
        <div class="motivo-box ${motivos.tramitesSuperintendencia > 0 ? 'has' : ''}"><span>Trám. Superintend.</span><b>${Number(motivos.tramitesSuperintendencia || 0)}</b></div>
        <div class="motivo-box ${motivos.tramitesCompania > 0 ? 'has' : ''}"><span>Trám. Compañía</span><b>${Number(motivos.tramitesCompania || 0)}</b></div>
      </div>
      ${otrosMotivosHtml ? `<div>${otrosMotivosHtml}</div>` : ''}
      ${
        Array.isArray(noServ.detalleSalidas) && noServ.detalleSalidas.length > 0
          ? `<table class="mini-table">
              <thead><tr><th style="width:12%;">Hora</th><th style="width:12%;">Unidad</th><th style="width:12%;">Clave</th><th style="width:32%;">Destino</th><th style="width:32%;">Motivo / Actividad</th></tr></thead>
              <tbody>
                ${noServ.detalleSalidas
                  .map(
                    (d) => `<tr>
                      <td>${esc(formatEpochToHHMM(d.timestamp) || '--:--')}</td>
                      <td><b>${esc(d.carro)}</b></td>
                      <td>${esc(d.clave)}</td>
                      <td>${esc(d.direccion || '-')}</td>
                      <td><b>${esc(d.motivo || '-')}</b></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : ''
      }
    </div>
  </div>

  <div class="sec">
    <div class="sec-hd">
      <span>3. Unidades y Equipos Fuera de Servicio (0-8)</span>
      <span class="${u08.noSeRegistra ? 'sec-badge-ok' : 'sec-badge-warn'}">
        ${u08.noSeRegistra ? 'NO SE REGISTRA' : `${(u08.unidades?.length || 0) + (u08.equipos?.length || 0)} EN CLAVE 0-8`}
      </span>
    </div>
    <div class="sec-body">
      ${
        u08.noSeRegistra
          ? '<div class="no-reg-box">NO SE REGISTRA — TODAS LAS UNIDADES Y EQUIPOS OPERATIVOS (0-9)</div>'
          : `<div class="officers-grid">
              ${(u08.unidades || [])
                .map(
                  (u) => `<div class="officer-pill">
                    <span class="o-rad">${esc(u.idCarro)}</span>
                    <span class="o-info"><b>${esc(u.compania)}ª CÍA</b> • ${esc(u.motivo || 'FUERA DE SERVICIO')}</span>
                  </div>`
                )
                .join('')}
              ${(u08.equipos || [])
                .map(
                  (eq) => `<div class="officer-pill">
                    <span class="o-rad">${esc(eq.nombre)}</span>
                    <span class="o-info">${esc(eq.motivo || '0-8 FUERA DE SERVICIO')}</span>
                  </div>`
                )
                .join('')}
            </div>`
      }
    </div>
  </div>

  <div class="sec">
    <div class="sec-hd">
      <span>4. Oficiales e Inspectores / Ayudantes Fuera de Servicio</span>
      <span class="${
        (off.oficialesGenerales?.length || 0) +
          (off.oficialesCompania?.length || 0) +
          (off.inspectoresAyudantes?.length || 0) ===
        0
          ? 'sec-badge-ok'
          : 'sec-badge-warn'
      }">
        ${
          (off.oficialesGenerales?.length || 0) +
            (off.oficialesCompania?.length || 0) +
            (off.inspectoresAyudantes?.length || 0) ===
          0
            ? 'TODOS 0-9 EN SERVICIO'
            : `${
                (off.oficialesGenerales?.length || 0) +
                (off.oficialesCompania?.length || 0) +
                (off.inspectoresAyudantes?.length || 0)
              } FUERA DE SERVICIO`
        }
      </span>
    </div>
    <div class="sec-body">
      <div class="officer-group">
        <div class="sub-lbl">Oficiales Generales Fuera de Servicio</div>
        ${renderOfficersList(off.oficialesGenerales)}
      </div>
      <div class="officer-group">
        <div class="sub-lbl">Oficiales de Compañía Fuera de Servicio</div>
        ${renderOfficersList(off.oficialesCompania)}
      </div>
      <div class="officer-group">
        <div class="sub-lbl">Inspectores o Ayudantes Fuera de Servicio</div>
        ${renderOfficersList(off.inspectoresAyudantes)}
      </div>
    </div>
  </div>

  ${
    rep.observacionCentral
      ? `<div class="sec"><div class="sec-hd"><span>Observaciones Adicionales de Central</span></div><div class="sec-body"><b>${esc(rep.observacionCentral)}</b></div></div>`
      : ''
  }

  <div class="closing-box">
    ${esc(rep.mensajeCierreRadial)}
  </div>

  <div class="footer">
    <span>SISTEMA SENTINEL V3 • CENTRAL DE ALARMAS Y COMANDANCIA</span>
    <span>EMITIDO: ${esc(rep.fechaFormateada)} ${esc(rep.horaFormateada)} HRS • OPERADOR: ${esc(rep.operador?.nombre || 'CENTRAL')}</span>
  </div>
</body>
</html>`;
}

// ============================================================================
// 22. FICHA CLÍNICA DE BRIGADIERES — BRIGADA JUVENIL (SENTINEL MED & CORE)
// ============================================================================

export const MED_CARGOS_BRIGADA = [
  'ASPIRANTE A BRIGADIER',
  'BRIGADIER',
  'BRIGADIER MAYOR',
  'AYUDANTE DE BRIGADA',
  'TENIENTE DE BRIGADA',
  'CAPITÁN DE BRIGADA'
];

export const MED_APTITUD_BRIGADA_OPTIONS = [
  { value: 'APTO', label: 'APTO PARA INSTRUCCIÓN / BRIGADA' },
  { value: 'OBSERVACION', label: 'APTO CON OBSERVACIÓN / RESTRICCIÓN FÍSICA' },
  { value: 'NO_APTO', label: 'NO APTO TEMPORAL' }
];

export const MED_AUTORIZACION_APODERADO_OPTIONS = [
  { value: 'AUTORIZADO', label: 'AUTORIZADO POR APODERADO' },
  { value: 'CON_RESTRICCION', label: 'AUTORIZADO CON RESTRICCIÓN' },
  { value: 'PENDIENTE', label: 'PENDIENTE DE FIRMA / AUTORIZACIÓN' }
];

/**
 * Calcula el siguiente ID canónico `BRIG-AAAA-00000` (ej: `"BRIG-2026-00001"`)
 * para la colección `brigadieres_salud/{idBrigadier}`.
 */
export function calculateNextCanonicalBrigadierId(recordsArray = [], dateObj = new Date()) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj || Date.now());
  const yearPrefix = `BRIG-${d.getFullYear()}-`;
  let maxSeq = 0;

  if (Array.isArray(recordsArray)) {
    recordsArray.forEach((item) => {
      const idStr =
        typeof item === 'string'
          ? item.trim().toUpperCase()
          : String(item?.idBrigadier || item?.id || '').trim().toUpperCase();
      if (idStr.startsWith(yearPrefix)) {
        const seq = parseInt(idStr.slice(yearPrefix.length), 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });
  }

  return `${yearPrefix}${String(maxSeq + 1).padStart(5, '0')}`;
}

/**
 * Normaliza en modo Dual-Read una Ficha Clínica de Brigadier (`brigadieres_salud/{idBrigadier}`).
 */
export function normalizeBrigadierHealthDoc(idBrigadier, raw = {}) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const cleanId = String(idBrigadier || s.idBrigadier || s.id || '').trim();
  const baseHealth = normalizeFirefighterHealthDoc(cleanId, s, s);

  const rawDatos =
    s.datosBrigadier && typeof s.datosBrigadier === 'object'
      ? s.datosBrigadier
      : s.datosBombero && typeof s.datosBombero === 'object'
        ? s.datosBombero
        : {};
  const rawApod = s.apoderado && typeof s.apoderado === 'object' ? s.apoderado : {};

  const rawFechaNac = String(
    rawDatos.fechaNacimiento || s.fechaNacimiento || baseHealth.datosBombero?.fechaNacimiento || ''
  ).trim();
  const maskedFechaNac = rawFechaNac ? formatDateInputDDMMYYYY(rawFechaNac) : '';
  const computedAge = calculateAgeFromDDMMYYYY(maskedFechaNac);

  const nombre = String(
    rawDatos.nombre || s.nombreBrigadier || s.nombreCompleto || baseHealth.datosBombero?.nombre || ''
  )
    .trim()
    .toUpperCase();
  const rut = String(rawDatos.rut || s.rut || baseHealth.datosBombero?.rut || '').trim().toUpperCase();
  const sexoRaw = String(rawDatos.sexo || s.sexo || '').trim().toUpperCase();
  const sexo = sexoRaw === 'M' || sexoRaw === 'F' || sexoRaw === 'OTRO' ? sexoRaw : '';

  const datosBrigadier = {
    nombre,
    rut,
    fechaNacimiento: maskedFechaNac,
    edad: computedAge ? computedAge.formatted : String(rawDatos.edad ?? s.edad ?? '').trim(),
    sexo,
    telefono: sanitizeChileanPhone(rawDatos.telefono || s.telefono || ''),
    correo: String(rawDatos.correo || rawDatos.email || s.correo || s.email || '').trim(),
    direccion: String(rawDatos.direccion || baseHealth.datosBombero?.direccion || '')
      .trim()
      .toUpperCase(),
    establecimientoEducacional: String(
      rawDatos.establecimientoEducacional || s.establecimientoEducacional || ''
    )
      .trim()
      .toUpperCase(),
    cursoEscolar: String(rawDatos.cursoEscolar || s.cursoEscolar || '').trim().toUpperCase()
  };

  const apoderado = {
    nombre: String(rawApod.nombre || s.apoderadoNombre || baseHealth.contactoNombre || '')
      .trim()
      .toUpperCase(),
    rut: String(rawApod.rut || s.apoderadoRut || '').trim().toUpperCase(),
    parentesco: String(
      rawApod.parentesco || s.apoderadoParentesco || baseHealth.contactoEmergenciaParentesco || ''
    )
      .trim()
      .toUpperCase(),
    telefono: sanitizeChileanPhone(
      rawApod.telefono || s.apoderadoTelefono || baseHealth.contactoFono || ''
    ),
    telefonoAlternativo: sanitizeChileanPhone(
      rawApod.telefonoAlternativo || s.apoderadoTelefonoAlternativo || ''
    ),
    autorizacionMedica: String(rawApod.autorizacionMedica || 'AUTORIZADO').trim().toUpperCase(),
    observacionesApoderado: String(rawApod.observacionesApoderado || '').trim().toUpperCase()
  };

  const compNum = parseInt(String(s.compania || s.companiaId || '1').replace(/\D/g, ''), 10) || 1;
  const cargoBrigada =
    String(s.cargoBrigada || s.cargo || 'BRIGADIER').trim().toUpperCase() || 'BRIGADIER';
  const rawIngreso = String(s.fechaIngresoBrigada || '').trim();
  const fechaIngresoBrigada = rawIngreso ? formatDateInputDDMMYYYY(rawIngreso) : '';
  const seguroEscolar = String(s.seguroEscolar || '').trim().toUpperCase();
  const aptitudBrigada = String(
    s.aptitudBrigada || s.aptitudOperativa || baseHealth.aptitudOperativa || 'APTO'
  )
    .trim()
    .toUpperCase();

  const createdAt =
    Number(s.createdAt || 0) ||
    Number(baseHealth.ultimaActualizacion || 0) ||
    Number(s.timestamp || s._metaTimestamp || 0) ||
    Date.now();
  const ultimaActualizacion =
    Number(baseHealth.ultimaActualizacion || 0) || Number(s._metaTimestamp || createdAt);
  const metaTs = Math.max(Number(s._metaTimestamp || 0), Number(ultimaActualizacion || 0));

  return {
    ...baseHealth,
    id: cleanId,
    idBrigadier: cleanId,
    idRegistro: cleanId,
    esBrigadier: true,
    activo: s.activo !== false,
    compania: compNum,
    companiaId: String(compNum),
    companiaCanon: `${compNum}ª COMPAÑÍA`,
    cargoBrigada,
    cargo: cargoBrigada,
    fechaIngresoBrigada,
    nombreBrigadier: nombre,
    nombreCompleto: nombre,
    nombreCorto: formatShortPersonName(nombre || cleanId),
    rut,
    datosBrigadier,
    datosBombero: {
      ...baseHealth.datosBombero,
      nombre,
      rut,
      fechaNacimiento: maskedFechaNac,
      edad: datosBrigadier.edad,
      telefono: datosBrigadier.telefono,
      correo: datosBrigadier.correo,
      direccion: datosBrigadier.direccion
    },
    apoderado,
    contactoNombre: apoderado.nombre,
    contactoFono: apoderado.telefono,
    contactoEmergenciaParentesco: apoderado.parentesco,
    seguroEscolar,
    aptitudBrigada,
    aptitudOperativa: aptitudBrigada,
    createdAt,
    ultimaActualizacion,
    timestamp: ultimaActualizacion,
    _metaTimestamp: metaTs
  };
}

/**
 * Construye el payload canónico para `brigadieres_salud/{idBrigadier}`.
 */
export function buildCanonicalBrigadierHealthDoc(raw = {}) {
  const nowMs = Number(raw.ultimaActualizacion || raw._metaTimestamp || raw.timestamp || Date.now());
  const norm = normalizeBrigadierHealthDoc(raw.idBrigadier || raw.id, {
    ...raw,
    ultimaActualizacion: nowMs,
    _metaTimestamp: nowMs
  });
  const createdAt = Number(raw.createdAt || norm.createdAt || nowMs);

  return {
    idBrigadier: norm.idBrigadier,
    compania: norm.compania,
    activo: norm.activo !== false,
    cargoBrigada: norm.cargoBrigada,
    fechaIngresoBrigada: norm.fechaIngresoBrigada,
    datosBrigadier: norm.datosBrigadier,
    apoderado: norm.apoderado,
    sangre: norm.sangre,
    grupoSanguineo: norm.sangre,
    previsionSalud: norm.previsionSalud,
    prevision: norm.previsionSalud,
    seguroEscolar: norm.seguroEscolar,
    aptitudBrigada: norm.aptitudBrigada,
    alergias: norm.alergias,
    alergiasDetalle: norm.alergiasDetalle,
    cronicas: norm.cronicas,
    enfermedadesCronicas: norm.cronicas,
    medicamentos: norm.medicamentos,
    medicamentosActuales: norm.medicamentosActuales,
    antecedentesPersonales: norm.antecedentesPersonales,
    antecedentesFamiliares: norm.antecedentesFamiliares,
    antecedentesQuirurgicos: norm.antecedentesQuirurgicos,
    inmunoProfilaxis: norm.inmunoProfilaxis,
    contactoNombre: norm.apoderado.nombre,
    contactoFono: norm.apoderado.telefono,
    contactoEmergenciaParentesco: norm.apoderado.parentesco,
    observaciones: norm.observaciones,
    observacionesMedicas: norm.observaciones,
    pesoKg: norm.pesoKg,
    alturaCm: norm.alturaCm,
    tallaCm: norm.tallaCm,
    tallaMts: norm.tallaMts,
    imc: norm.imc,
    clasificacionImc: norm.clasificacionImc,
    signosVitalesBase: norm.signosVitalesBase,
    controlAntropometria: norm.controlAntropometria,
    actualizadoPor: norm.actualizadoPor,
    createdAt,
    ultimaActualizacion: nowMs,
    timestamp: nowMs,
    _metaTimestamp: nowMs
  };
}















