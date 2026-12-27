import React, { useEffect, useRef, useState } from 'react';
import { Text, View, Platform, Animated, Easing } from 'react-native';

const IS_WEB = Platform.OS === 'web' && typeof document !== 'undefined';

let stylesInjected = false;
let pointerDelegationBound = false;

export function ensureReactBitsRuntime() {
  if (!IS_WEB) return;

  if (!stylesInjected) {
    stylesInjected = true;
    const styleEl = document.createElement('style');
    styleEl.id = 'sentinel-reactbits-runtime';
    styleEl.textContent = `
      /* =====================================================================
         0. OCULTAR BARRAS LATERALES DE SCROLL EN TODA LA APP (ONE / MED / SCI / SOS)
         ===================================================================== */
      * {
        scrollbar-width: none !important;
        -ms-overflow-style: none !important;
      }
      *::-webkit-scrollbar {
        width: 0px !important;
        height: 0px !important;
        display: none !important;
        background: transparent !important;
      }

      /* =====================================================================
         1. TRANSICIÓN GRADUAL ENTRE MODO OSCURO, CLARO Y MODO ROSADO
            Crossfade 100% en Compositor GPU (View Transitions API): captura
            1 sola textura estática y funde sin re-rasterizar tiles ni parpadear.
         ===================================================================== */
      @keyframes rbThemeViewCrossfade {
        0% { opacity: 0; }
        100% { opacity: 1; }
      }
      ::view-transition-group(root) {
        animation-duration: 400ms;
        animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
      }
      ::view-transition-old(root) {
        animation: none;
        mix-blend-mode: normal;
      }
      ::view-transition-new(root) {
        animation: rbThemeViewCrossfade 400ms cubic-bezier(0.22, 1, 0.36, 1) both;
        mix-blend-mode: normal;
      }

      /* =====================================================================
         2. SHINY TEXT (React Bits @react-bits/ShinyText-JS-CSS)
            2 barridos metálicos limpios al entrar/cambiar pestaña -> 0% GPU idle
         ===================================================================== */
      @keyframes rbShinySweep {
        0% { background-position: 200% center; }
        100% { background-position: -200% center; }
      }
      .rb-shiny-dark {
        background: linear-gradient(
          115deg,
          rgba(255,255,255,0.94) 0%,
          rgba(255,255,255,0.94) 38%,
          #fde68a 48%,
          #ffffff 52%,
          rgba(255,255,255,0.94) 64%,
          rgba(255,255,255,0.94) 100%
        );
        background-size: 230% auto;
        -webkit-background-clip: text;
        background-clip: text;
        -webkit-text-fill-color: transparent;
        color: transparent;
        animation: rbShinySweep var(--rb-shiny-dur, 2.2s) cubic-bezier(0.22, 1, 0.36, 1) 2 forwards;
      }
      .rb-shiny-light {
        background: linear-gradient(
          115deg,
          #0f172a 0%,
          #0f172a 38%,
          #dc2626 50%,
          #0f172a 62%,
          #0f172a 100%
        );
        background-size: 230% auto;
        -webkit-background-clip: text;
        background-clip: text;
        -webkit-text-fill-color: transparent;
        color: transparent;
        animation: rbShinySweep var(--rb-shiny-dur, 2.2s) cubic-bezier(0.22, 1, 0.36, 1) 2 forwards;
      }
      .rb-shiny-pink {
        background: linear-gradient(
          115deg,
          #fce7f3 0%,
          #f9a8d4 36%,
          #ffffff 50%,
          #f472b6 64%,
          #fce7f3 100%
        );
        background-size: 230% auto;
        -webkit-background-clip: text;
        background-clip: text;
        -webkit-text-fill-color: transparent;
        color: transparent;
        animation: rbShinySweep var(--rb-shiny-dur, 2.0s) cubic-bezier(0.22, 1, 0.36, 1) 2 forwards;
      }

      /* =====================================================================
         3. BLUR TEXT (React Bits @react-bits/BlurText-JS-CSS)
         ===================================================================== */
      @keyframes rbBlurWordIn {
        0% {
          opacity: 0;
          filter: blur(8px);
          transform: translate3d(0, 5px, 0);
        }
        100% {
          opacity: 1;
          filter: blur(0px);
          transform: none;
        }
      }
      .rb-blur-word {
        display: inline-block;
        opacity: 0;
        animation: rbBlurWordIn 460ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }

      /* =====================================================================
         4. SPOTLIGHT CARD (React Bits @react-bits/SpotlightCard)
            Sin overflow:hidden ni ::after rotado para evitar conflicto
            fast_rounded_corner con backdrop-filter en Skia Android WebView.
         ===================================================================== */
      [data-rb-card] {
        position: relative;
      }
      [data-rb-card="overflow-visible"] {
        overflow: visible !important;
      }
      [data-rb-card]:not([data-rb-card="overflow-visible"])::before {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: inherit;
        pointer-events: none;
        z-index: 1;
        opacity: var(--rb-spot-opacity, 0);
        transition: opacity 120ms ease-out;
        background: radial-gradient(
          220px circle at var(--rb-spot-x, 50%) var(--rb-spot-y, 50%),
          var(--rb-spot-color, rgba(255, 255, 255, 0.14)),
          transparent 74%
        );
      }
      html.sentinel-pink-mode [data-rb-card]:not([data-rb-card="overflow-visible"])::before {
        background: radial-gradient(
          220px circle at var(--rb-spot-x, 50%) var(--rb-spot-y, 50%),
          rgba(244, 114, 182, 0.24),
          transparent 74%
        );
      }

      /* =====================================================================
         5. TRANSICIÓN DE PESTAÑAS CON DESENFOQUE ACTIVO DESDE EL FRAME 0
            Desplaza left / top sobre [data-rb-stage] manteniendo
            transform: none y opacity: 1 en todo el árbol para conservar el
            backdrop-filter encendido desde 0ms durante el movimiento.
         ===================================================================== */
      @keyframes rbStageSlideRightA {
        0% { left: 22px; }
        100% { left: 0px; }
      }
      @keyframes rbStageSlideRightB {
        0% { left: 22px; }
        100% { left: 0px; }
      }
      @keyframes rbStageSlideLeftA {
        0% { left: -22px; }
        100% { left: 0px; }
      }
      @keyframes rbStageSlideLeftB {
        0% { left: -22px; }
        100% { left: 0px; }
      }
      @keyframes rbStageRiseA {
        0% { top: 14px; }
        100% { top: 0px; }
      }
      @keyframes rbStageRiseB {
        0% { top: 14px; }
        100% { top: 0px; }
      }

      [data-rb-stage="right-a"] {
        position: relative;
        animation: rbStageSlideRightA 235ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="right-b"] {
        position: relative;
        animation: rbStageSlideRightB 235ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="left-a"] {
        position: relative;
        animation: rbStageSlideLeftA 235ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="left-b"] {
        position: relative;
        animation: rbStageSlideLeftB 235ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="up-a"] {
        position: relative;
        animation: rbStageRiseA 220ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="up-b"] {
        position: relative;
        animation: rbStageRiseB 220ms cubic-bezier(0.22, 1, 0.36, 1);
      }

      @keyframes rbCascadeIn {
        0% {
          opacity: 0;
          transform: translate3d(0, 14px, 0) scale(0.935);
        }
        68% {
          opacity: 1;
          transform: translate3d(0, -2px, 0) scale(1.012);
        }
        100% {
          opacity: 1;
          transform: none;
        }
      }
      [data-rb-cascade="1"] {
        animation: rbCascadeIn 295ms cubic-bezier(0.22, 1, 0.36, 1) var(--rb-cascade-delay, 0ms) backwards;
      }

      [data-rb-press="1"] {
        transition: transform 165ms cubic-bezier(0.34, 1.45, 0.64, 1);
      }
      [data-rb-press="1"]:active {
        transform: scale(0.972);
      }

      .rb-chevron-rot {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: transform 290ms cubic-bezier(0.34, 1.4, 0.64, 1);
      }

      /* =====================================================================
         6. STAR BORDER (React Bits @react-bits/StarBorder-JS-CSS)
            Anillo perimetral puro en capa independiente pointer-events:none
         ===================================================================== */
      @keyframes rbStarPerimeterSpin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
      .rb-star-perimeter {
        position: absolute;
        inset: -1px;
        border-radius: inherit;
        padding: 1.8px;
        overflow: hidden;
        pointer-events: none;
        z-index: 4;
        -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
        -webkit-mask-composite: xor;
        mask-composite: exclude;
      }
      .rb-star-perimeter-beam {
        position: absolute;
        inset: -145%;
        animation: rbStarPerimeterSpin var(--rb-star-dur, 3.4s) linear infinite;
        pointer-events: none;
      }

      /* =====================================================================
         7. MICRO-INTERACCIONES REACT BITS (BellToggle, HoldButton, FoldSend, Jelly, SpringCheck)
         ===================================================================== */
      @keyframes rbBellRing {
        0% { transform: rotate(0deg); }
        18% { transform: rotate(18deg); }
        36% { transform: rotate(-16deg); }
        54% { transform: rotate(12deg); }
        72% { transform: rotate(-8deg); }
        88% { transform: rotate(4deg); }
        100% { transform: rotate(0deg); }
      }
      .rb-bell-ringing {
        display: inline-flex;
        transform-origin: top center;
        animation: rbBellRing 560ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes rbHoldShake {
        0%, 100% { transform: translateX(0); }
        25% { transform: translateX(-5px); }
        50% { transform: translateX(5px); }
        75% { transform: translateX(-3px); }
      }
      .rb-hold-shake {
        animation: rbHoldShake 260ms ease-in-out;
      }
      @keyframes rbFoldTakeoff {
        0% { transform: translate(0, 0) scale(1) rotate(0deg); opacity: 1; }
        45% { transform: translate(6px, -6px) scale(0.92) rotate(-14deg); opacity: 1; }
        100% { transform: translate(22px, -22px) scale(0.4) rotate(-24deg); opacity: 0; }
      }
      .rb-fold-takeoff {
        animation: rbFoldTakeoff 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      @keyframes rbJellyPop {
        0% { transform: scale(1); }
        35% { transform: scale(1.06, 0.94); }
        68% { transform: scale(0.97, 1.03); }
        100% { transform: scale(1); }
      }
      .rb-jelly-pop {
        animation: rbJellyPop 320ms cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      @keyframes rbSpringCheckPop {
        0% { transform: scale(0.65); }
        55% { transform: scale(1.18); }
        100% { transform: scale(1); }
      }
      .rb-spring-check-pop {
        animation: rbSpringCheckPop 300ms cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      @keyframes rbRubberStretch {
        0% { transform: scaleX(1) scaleY(1); }
        38% { transform: scaleX(1.14) scaleY(0.91); }
        74% { transform: scaleX(0.96) scaleY(1.03); }
        100% { transform: scaleX(1) scaleY(1); }
      }
      .rb-rubber-stretch {
        animation: rbRubberStretch 340ms cubic-bezier(0.34, 1.45, 0.64, 1);
      }
      @keyframes rbToastDropIn {
        0% { opacity: 0; transform: translate3d(0, -16px, 0) scale(0.95); }
        100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
      }
      .rb-toast-drop-in {
        animation: rbToastDropIn 260ms cubic-bezier(0.34, 1.4, 0.64, 1) both;
      }
      @keyframes rbPulseDot {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.45); opacity: 0.45; }
      }
      .rb-pulse-dot {
        animation: rbPulseDot 1.6s ease-in-out infinite;
      }
    `;
    document.head.appendChild(styleEl);
  }

  if (!pointerDelegationBound) {
    pointerDelegationBound = true;
    let activeSpotCard = null;
    let moveRafId = 0;

    const clearActiveSpot = () => {
      if (!activeSpotCard) return;
      try {
        activeSpotCard.style.setProperty('--rb-spot-opacity', '0');
        activeSpotCard.classList.remove('rb-glare-sweep');
      } catch (_) {}
      activeSpotCard = null;
    };

    const updateCardSpot = (card, clientX, clientY) => {
      try {
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--rb-spot-x', `${Math.round(clientX - rect.left)}px`);
        card.style.setProperty('--rb-spot-y', `${Math.round(clientY - rect.top)}px`);
        card.style.setProperty('--rb-spot-opacity', '1');
      } catch (_) {}
    };

    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        if (moveRafId) return;
        const target = e.target;
        const cx = e.clientX;
        const cy = e.clientY;
        moveRafId = requestAnimationFrame(() => {
          moveRafId = 0;
          const card = target?.closest?.('[data-rb-card]');
          if (activeSpotCard && activeSpotCard !== card) {
            activeSpotCard.style.setProperty('--rb-spot-opacity', '0');
          }
          activeSpotCard = card || null;
          if (card) {
            updateCardSpot(card, cx, cy);
          }
        });
      },
      { passive: true }
    );

    window.addEventListener(
      'pointerdown',
      (e) => {
        const sparkEl = e.target?.closest?.('[data-rb-spark]');
        if (sparkEl) {
          const customColor = sparkEl.getAttribute('data-rb-spark');
          triggerClickSpark(e, customColor && customColor !== '1' ? customColor : undefined);
        }

        const card = e.target?.closest?.('[data-rb-card]');
        if (card) {
          const cx = e.clientX;
          const cy = e.clientY;
          requestAnimationFrame(() => {
            if (activeSpotCard && activeSpotCard !== card) {
              clearActiveSpot();
            }
            activeSpotCard = card;
            updateCardSpot(card, cx, cy);
          });
        } else {
          clearActiveSpot();
        }
      },
      { passive: true }
    );

    // Liberación inmediata al soltar el dedo, cancelar toque, hacer scroll o salir de la ventana (0ms pegado)
    window.addEventListener('pointerup', clearActiveSpot, { passive: true });
    window.addEventListener('pointercancel', clearActiveSpot, { passive: true });
    window.addEventListener('blur', clearActiveSpot, { passive: true });
    window.addEventListener('scroll', clearActiveSpot, { passive: true, capture: true });
  }
}

/**
 * ClickSpark (React Bits @react-bits/ClickSpark-JS-CSS)
 * Dispara micro-chispas tácticas radiales en una capa superior independiente (sin alterar el layout).
 */
export function triggerClickSpark(eventOrCoords, color) {
  if (!IS_WEB) return;
  try {
    ensureReactBitsRuntime();
    let layer = document.getElementById('sentinel-rb-clickspark-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'sentinel-rb-clickspark-layer';
      layer.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:999999;overflow:hidden;';
      document.body.appendChild(layer);
    }

    const isPink = document.documentElement?.classList?.contains('sentinel-pink-mode');
    const resolvedColor = color || (isPink ? '#F472B6' : '#FBBF24');

    let x = window.innerWidth / 2;
    let y = window.innerHeight / 2;
    if (eventOrCoords) {
      const ne = eventOrCoords.nativeEvent || eventOrCoords;
      const touch = ne?.touches?.[0] || ne?.changedTouches?.[0];
      const cx = touch?.clientX ?? touch?.pageX ?? ne?.clientX ?? ne?.pageX ?? eventOrCoords.x;
      const cy = touch?.clientY ?? touch?.pageY ?? ne?.clientY ?? ne?.pageY ?? eventOrCoords.y;
      if (typeof cx === 'number' && typeof cy === 'number' && (cx > 0 || cy > 0)) {
        x = cx;
        y = cy;
      } else if (eventOrCoords.currentTarget?.getBoundingClientRect) {
        const r = eventOrCoords.currentTarget.getBoundingClientRect();
        x = r.left + r.width / 2;
        y = r.top + r.height / 2;
      }
    }

    const sparkCount = 10;
    for (let i = 0; i < sparkCount; i++) {
      const spark = document.createElement('span');
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.16;
      const distance = 22 + Math.random() * 16;
      const dx = Math.cos(angle) * distance;
      const dy = Math.sin(angle) * distance;
      const deg = (angle * 180) / Math.PI;

      spark.style.cssText = `
        position:absolute;
        left:${Math.round(x)}px;
        top:${Math.round(y)}px;
        width:8px;
        height:2.4px;
        border-radius:99px;
        background:${resolvedColor};
        box-shadow:0 0 6px ${resolvedColor};
        pointer-events:none;
        opacity:1;
        transform:translate(-50%,-50%) rotate(${deg.toFixed(1)}deg) scaleX(1);
        transition:transform 420ms cubic-bezier(0.16,1,0.3,1), opacity 420ms ease;
      `;
      layer.appendChild(spark);

      requestAnimationFrame(() => {
        spark.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px)) rotate(${deg.toFixed(1)}deg) scaleX(0.22)`;
        spark.style.opacity = '0';
      });

      setTimeout(() => {
        try {
          spark.remove();
        } catch (_) {}
      }, 450);
    }
  } catch (_) {}
}

/**
 * Helper para generar atributos dataSet de Spotlight + GlareHover + AnimatedList
 * directamente en la tarjeta hoja (sin contenedor intermedio).
 */
export function rbCardProps(index = 0, options = {}) {
  const cardMode = options.overflowVisible ? 'overflow-visible' : '1';
  const dataSet = { rbCard: cardMode };
  if (options.spark) {
    dataSet.rbSpark = typeof options.spark === 'string' ? options.spark : '1';
  }
  return { dataSet, webStyle: null };
}

/**
 * CountUp (React Bits @react-bits/CountUp-JS-CSS)
 */
export function CountUp({
  to = 0,
  decimals = 0,
  duration = 560,
  prefix = '',
  suffix = '',
  style,
  numberOfLines
}) {
  const targetNum = Number.isFinite(Number(to)) ? Number(to) : 0;
  const [displayVal, setDisplayVal] = useState(targetNum);
  const prevValRef = useRef(targetNum);
  const firstMountRef = useRef(true);

  useEffect(() => {
    const fromVal = firstMountRef.current ? 0 : prevValRef.current;
    firstMountRef.current = false;
    prevValRef.current = targetNum;

    if (Math.abs(targetNum - fromVal) < 0.001 || typeof requestAnimationFrame !== 'function') {
      setDisplayVal(targetNum);
      return undefined;
    }

    let rafId = null;
    const startTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const step = (nowTs) => {
      const now = typeof performance !== 'undefined' ? nowTs : Date.now();
      const progress = Math.min(1, Math.max(0, (now - startTs) / duration));
      const eased = 1 - Math.pow(1 - progress, 4);
      const current = fromVal + (targetNum - fromVal) * eased;
      setDisplayVal(current);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setDisplayVal(targetNum);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [targetNum, duration]);

  const formatted =
    decimals > 0 ? Number(displayVal).toFixed(decimals) : String(Math.round(displayVal));

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {`${prefix}${formatted}${suffix}`}
    </Text>
  );
}

/**
 * ShinyText (React Bits @react-bits/ShinyText-JS-CSS)
 */
export function ShinyText({
  text = '',
  speed = 3.6,
  isDarkMode = true,
  isPinkMode = false,
  disabled = false,
  style,
  numberOfLines
}) {
  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  if (!IS_WEB || disabled) {
    return (
      <Text style={style} numberOfLines={numberOfLines}>
        {text}
      </Text>
    );
  }

  const cls = isPinkMode
    ? 'rb-shiny-pink'
    : isDarkMode
      ? 'rb-shiny-dark'
      : 'rb-shiny-light';

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      <span className={cls} style={{ '--rb-shiny-dur': `${speed}s` }}>
        {text}
      </span>
    </Text>
  );
}

/**
 * DecryptedText (React Bits @react-bits/DecryptedText-JS-CSS)
 */
export function DecryptedText({
  text = '',
  duration = 400,
  style,
  numberOfLines
}) {
  const target = String(text || '');
  const [rendered, setRendered] = useState(target);
  const lastTargetRef = useRef('');

  useEffect(() => {
    if (!target) {
      setRendered('');
      return undefined;
    }
    if (lastTargetRef.current === target) {
      setRendered(target);
      return undefined;
    }
    lastTargetRef.current = target;

    const glyphs = '0123456789ABCDEF-•/#';
    const totalSteps = 14;
    const stepMs = Math.max(18, Math.round(duration / totalSteps));
    let step = 0;

    const timer = setInterval(() => {
      step += 1;
      const lockedCount = Math.floor((step / totalSteps) * target.length);
      let nextStr = '';
      for (let i = 0; i < target.length; i++) {
        const ch = target[i];
        if (ch === ' ' || ch === '•' || ch === ':' || ch === '[' || ch === ']' || i < lockedCount) {
          nextStr += ch;
        } else {
          nextStr += glyphs[Math.floor(Math.random() * glyphs.length)];
        }
      }
      setRendered(nextStr);
      if (step >= totalSteps) {
        clearInterval(timer);
        setRendered(target);
      }
    }, stepMs);

    return () => clearInterval(timer);
  }, [target, duration]);

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {rendered}
    </Text>
  );
}

/**
 * BlurText (React Bits @react-bits/BlurText-JS-CSS)
 */
export function BlurText({
  text = '',
  delayStepMs = 38,
  style,
  numberOfLines
}) {
  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  const clean = String(text || '').trim();
  if (!IS_WEB || !clean) {
    return (
      <Text style={style} numberOfLines={numberOfLines}>
        {clean}
      </Text>
    );
  }

  const words = clean.split(/\s+/);
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {words.map((w, idx) => (
        <span
          key={`${clean}-${idx}`}
          className="rb-blur-word"
          style={{
            animationDelay: `${Math.min(280, idx * delayStepMs)}ms`,
            marginRight: idx < words.length - 1 ? '0.28em' : 0
          }}
        >
          {w}
        </span>
      ))}
    </Text>
  );
}

/**
 * StarBorder (React Bits @react-bits/StarBorder-JS-CSS)
 * Haz luminoso perimetral en órbita continua para despachos y alertas activas.
 */
export function StarBorder({
  active = true,
  primaryColor = '#EF4444',
  secondaryColor = '#FDE047',
  speedSec = 3.4,
  borderRadius = 20
}) {
  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  if (!active || !IS_WEB) return null;

  return (
    <div
      className="rb-star-perimeter"
      style={{
        borderRadius: `${borderRadius}px`,
        '--rb-star-dur': `${speedSec}s`
      }}
    >
      <div
        className="rb-star-perimeter-beam"
        style={{
          background: `conic-gradient(from 0deg, transparent 0deg, transparent 268deg, ${primaryColor} 326deg, ${secondaryColor} 350deg, transparent 360deg)`
        }}
      />
    </div>
  );
}

/**
 * AuroraBackground — Desactivado para mantener el fondo puro de SentinelBackground
 * sin manchas/colores fantasmas ni texturas offscreen filter:blur(58px) en VRAM móvil.
 */
export function AuroraBackground() {
  return null;
}

/**
 * Bus global ligero para SwipeToast en SENTINEL ONE
 */
const sentinelToastListeners = new Set();
export function emitSentinelToast(message, tone = 'info', durationMs = 2600) {
  const clean = String(message || '').trim();
  if (!clean) return;
  const payload = { id: `${Date.now()}_${Math.random()}`, message: clean, tone, durationMs };
  sentinelToastListeners.forEach((fn) => {
    try {
      fn(payload);
    } catch (_) {}
  });
}

export function useSentinelToastBus() {
  const [toast, setToast] = useState(null);
  useEffect(() => {
    let timer = null;
    const handler = (payload) => {
      if (timer) clearTimeout(timer);
      setToast(payload);
      if (payload?.durationMs > 0) {
        timer = setTimeout(() => {
          setToast((cur) => (cur?.id === payload.id ? null : cur));
        }, payload.durationMs);
      }
    };
    sentinelToastListeners.add(handler);
    return () => {
      sentinelToastListeners.delete(handler);
      if (timer) clearTimeout(timer);
    };
  }, []);
  return [toast, () => setToast(null)];
}

/**
 * ContextMeter (React Bits Micro — 100% Real Entities & Status Colors)
 * - Modo `items` (Unidades reales 1:1): dibuja exactamente 1 cápsula por unidad real
 *   (Verde = 0-9 Disponible, Azul = En Servicio, Ámbar = Especial, Rojo = 0-8 Fuera de Servicio; jamás gris falso).
 * - Modo `groups` (Dotación proporcional): segmentos reales proporcionales por estado (0-9 Verde, Permiso/Licencia Ámbar, 0-8 Rojo).
 */
export function ContextMeter({
  items = null,
  groups = null,
  current = 0,
  total = 0,
  showLabels = false,
  isDarkMode = true,
  isPinkMode = false,
  style
}) {
  const resolveStatusColor = (status) => {
    const s = String(status || '').toLowerCase();
    if (s === 'out08' || s === '0-8' || s === 'red' || s === 'offline') {
      return isDarkMode ? '#EF4444' : '#DC2626';
    }
    if (s === 'busy' || s === 'service' || s === 'blue') {
      return isDarkMode ? '#3B82F6' : '#2563EB';
    }
    if (s === 'warning' || s === 'amber' || s === 'permiso') {
      return isDarkMode ? '#F59E0B' : '#D97706';
    }
    return isPinkMode ? '#10B981' : isDarkMode ? '#10B981' : '#16A34A';
  };

  if (Array.isArray(items) && items.length > 0) {
    const canShowUnitLabels = Boolean(showLabels && items.length <= 10);
    return (
      <View style={[{ width: '100%' }, style]}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: items.length > 8 ? 3 : 5,
            width: '100%'
          }}
        >
          {items.map((item, idx) => {
            const barColor = item.color || resolveStatusColor(item.status);
            const isOut08 =
              String(item.status || '').toLowerCase() === 'out08' ||
              String(item.status || '').toLowerCase() === '0-8';
            return (
              <View
                key={String(item.id || item.label || idx)}
                style={{ flex: 1, alignItems: 'center' }}
              >
                <View
                  style={{
                    width: '100%',
                    height: 7,
                    borderRadius: 99,
                    backgroundColor: barColor,
                    ...(IS_WEB
                      ? {
                          boxShadow: isOut08
                            ? '0 0 8px rgba(239, 68, 68, 0.50)'
                            : `0 0 6px ${barColor}55`,
                          transition:
                            'background-color 260ms cubic-bezier(0.22,1,0.36,1), transform 260ms ease'
                        }
                      : null)
                  }}
                />
                {canShowUnitLabels && item.label ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      marginTop: 3,
                      fontSize: items.length >= 8 ? 7.5 : 8.5,
                      fontWeight: '900',
                      letterSpacing: 0.2,
                      color: barColor
                    }}
                  >
                    {item.label}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  if (Array.isArray(groups) && groups.length > 0) {
    const nonZeroGroups = groups.filter((g) => Number(g?.count) > 0);
    if (nonZeroGroups.length === 0) return null;
    return (
      <View style={[{ width: '100%' }, style]}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            height: 7,
            width: '100%'
          }}
        >
          {nonZeroGroups.map((g, idx) => (
            <View
              key={String(g.id || g.label || idx)}
              style={{
                flex: Math.max(0.08, Number(g.count) || 0),
                height: '100%',
                borderRadius: 99,
                backgroundColor: g.color || resolveStatusColor(g.status),
                ...(IS_WEB
                  ? {
                      transition: 'flex 320ms cubic-bezier(0.34,1.3,0.64,1), background-color 240ms ease'
                    }
                  : null)
              }}
            />
          ))}
        </View>
        {showLabels ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              marginTop: 6,
              gap: 8
            }}
          >
            {groups.map((g, idx) => {
              const c = g.color || resolveStatusColor(g.status);
              return (
                <View
                  key={String(g.id || g.label || idx)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                >
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 99,
                      backgroundColor: c
                    }}
                  />
                  <Text
                    style={{
                      fontSize: 9.5,
                      fontWeight: '800',
                      color: isDarkMode ? '#CBD5E1' : '#334155'
                    }}
                  >
                    {g.label}: <Text style={{ fontWeight: '900', color: c }}>{g.count}</Text>
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    );
  }

  // Respaldo exacto sin barra fija de 8: disponible en verde y resto en rojo
  const safeTotal = Math.max(0, Number(total) || 0);
  if (safeTotal === 0) return null;
  const safeCurrent = Math.max(0, Math.min(safeTotal, Number(current) || 0));
  const rest = Math.max(0, safeTotal - safeCurrent);
  return (
    <ContextMeter
      groups={[
        { id: 'avail', count: safeCurrent, status: 'available', label: '0-9' },
        { id: 'unavail', count: rest, status: 'out08', label: '0-8' }
      ]}
      isDarkMode={isDarkMode}
      isPinkMode={isPinkMode}
      style={style}
    />
  );
}

/**
 * RubberSegment (React Bits Micro)
 * Selector segmentado con píldora elástica que se estira al desplazarse y soporta color semántico por opción.
 */
export function RubberSegment({
  options = [],
  value,
  onChange,
  isDarkMode = true,
  isPinkMode = false,
  disabled = false,
  height = 36,
  borderRadius = 12,
  fontSize = 11,
  inset = 3,
  style
}) {
  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  const activeIndex = Math.max(
    0,
    options.findIndex((o) => String(o.id) === String(value))
  );
  const [stretchTick, setStretchTick] = useState(0);
  const prevIdxRef = useRef(activeIndex);

  useEffect(() => {
    if (prevIdxRef.current !== activeIndex) {
      prevIdxRef.current = activeIndex;
      setStretchTick((n) => n + 1);
    }
  }, [activeIndex]);

  const count = Math.max(1, options.length);
  const activeOpt = options[activeIndex] || {};
  const defaultPillBg = isPinkMode
    ? 'rgba(236, 72, 153, 0.90)'
    : isDarkMode
      ? '#DC2626'
      : '#0F172A';
  const pillBg = activeOpt.activeColor || defaultPillBg;
  const pad = Math.max(1, Number(inset) || 3);
  const innerRadius = Math.max(6, borderRadius - pad);

  return (
    <View
      style={[
        {
          position: 'relative',
          flexDirection: 'row',
          alignItems: 'center',
          height,
          borderRadius,
          padding: pad,
          opacity: disabled ? 0.58 : 1,
          backgroundColor: isDarkMode ? 'rgba(15, 23, 42, 0.72)' : 'rgba(15, 23, 42, 0.08)',
          borderWidth: 1,
          borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)'
        },
        style
      ]}
    >
      {IS_WEB ? (
        <div
          key={`pill-wrap`}
          style={{
            position: 'absolute',
            top: pad,
            bottom: pad,
            left: `calc(${(activeIndex * 100) / count}% + ${pad}px)`,
            width: `calc(${100 / count}% - ${pad * 2}px)`,
            transition: 'left 320ms cubic-bezier(0.34, 1.45, 0.64, 1)',
            pointerEvents: 'none'
          }}
        >
          <div
            key={`pill-inner-${stretchTick}`}
            className={stretchTick > 0 ? 'rb-rubber-stretch' : undefined}
            style={{
              width: '100%',
              height: '100%',
              borderRadius: innerRadius,
              background: pillBg,
              boxShadow: `0 2px 12px ${pillBg}66`,
              transition: 'background 220ms ease'
            }}
          />
        </div>
      ) : null}
      {options.map((opt) => {
        const isSel = String(opt.id) === String(value);
        return (
          <View
            key={String(opt.id)}
            style={{ flex: 1, height: '100%', zIndex: 2 }}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={(e) => {
                if (disabled) return;
                triggerClickSpark(e, opt.sparkColor || opt.activeColor);
                onChange?.(opt.id, e);
              }}
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                cursor: disabled ? 'not-allowed' : 'pointer',
                userSelect: 'none',
                borderRadius: innerRadius,
                color: isSel
                  ? '#FFFFFF'
                  : opt.idleColor || (isDarkMode ? '#CBD5E1' : '#334155'),
                fontSize,
                fontWeight: 900,
                letterSpacing: 0.4,
                transition: 'color 180ms ease'
              }}
            >
              <span>{opt.label}</span>
              {opt.badge !== undefined && opt.badge !== null ? (
                <span
                  style={{
                    fontSize: Math.max(8.5, fontSize - 1.5),
                    fontWeight: 900,
                    padding: '1px 5px',
                    borderRadius: 99,
                    background: isSel ? 'rgba(255,255,255,0.24)' : 'rgba(148,163,184,0.22)',
                    color: isSel ? '#FFFFFF' : isDarkMode ? '#CBD5E1' : '#334155'
                  }}
                >
                  {opt.badge}
                </span>
              ) : null}
            </div>
          </View>
        );
      })}
    </View>
  );
}

/**
 * FoldSendButton (React Bits Micro — Paper Plane Fold & Takeoff)
 * Botón de envío cuyo avión de papel despega en diagonal al enviar mensajes o solicitudes.
 */
export function FoldSendButton({
  onPress,
  disabled = false,
  sending = false,
  label = '',
  idleLabel = '',
  size = 44,
  borderRadius = 14,
  activeBg = '#DC2626',
  idleBg = '#334155',
  idleTextColor = '#94A3B8',
  style
}) {
  const [takingOff, setTakingOff] = useState(false);

  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  const handleClick = (e) => {
    if (disabled || sending) return;
    triggerClickSpark(e, '#F87171');
    setTakingOff(true);
    setTimeout(() => setTakingOff(false), 450);
    onPress?.(e);
  };

  const hasLabel = Boolean(label || idleLabel);
  const displayLabel = disabled && idleLabel ? idleLabel : label;

  return (
    <button
      type="button"
      disabled={disabled || sending}
      onClick={handleClick}
      style={{
        position: 'relative',
        overflow: 'hidden',
        width: hasLabel ? '100%' : size,
        height: size,
        borderRadius,
        border: disabled ? '1px solid rgba(148,163,184,0.22)' : '1.5px solid rgba(255,255,255,0.24)',
        background: disabled ? idleBg : activeBg,
        color: disabled ? idleTextColor : '#FFFFFF',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: sending ? 0.78 : 1,
        userSelect: 'none',
        transition: 'transform 150ms ease, background 200ms ease, box-shadow 200ms ease',
        boxShadow: disabled ? 'none' : `0 4px 16px ${activeBg}55`,
        ...(style || {})
      }}
    >
      <span
        className={takingOff ? 'rb-fold-takeoff' : undefined}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="22" y1="2" x2="11" y2="13" />
          <polygon points="22 2 15 22 11 13 2 9 22 2" />
        </svg>
      </span>
      {hasLabel ? (
        <span
          style={{
            fontSize: 12.5,
            fontWeight: 900,
            letterSpacing: 0.5,
            textTransform: 'uppercase'
          }}
        >
          {displayLabel}
        </span>
      ) : null}
    </button>
  );
}

/**
 * BellToggle (React Bits Micro)
 * Campana con oscilación física amortiguada y contador elástico de alertas no leídas.
 */
export function BellToggle({
  active = false,
  unreadCount = 0,
  activeColor = '#F87171',
  idleColor = '#94A3B8',
  badgeBorderColor = '#0F172A',
  ringKey = 0
}) {
  const [ringing, setRinging] = useState(false);
  const prevUnreadRef = useRef(unreadCount);

  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  useEffect(() => {
    if (ringKey > 0 || unreadCount > prevUnreadRef.current || active) {
      setRinging(true);
      const t = setTimeout(() => setRinging(false), 580);
      prevUnreadRef.current = unreadCount;
      return () => clearTimeout(t);
    }
    prevUnreadRef.current = unreadCount;
    return undefined;
  }, [ringKey, unreadCount, active]);

  const color = active ? activeColor : idleColor;

  return (
    <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <span className={ringing ? 'rb-bell-ringing' : undefined} style={{ display: 'inline-flex' }}>
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill={active ? color : 'none'}
          stroke={color}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
      </span>
      {unreadCount > 0 ? (
        <span
          key={`bell-badge-${unreadCount}`}
          className="rb-spring-check-pop"
          style={{
            position: 'absolute',
            top: -7,
            left: 13,
            minWidth: 14,
            height: 14,
            padding: '0 3.5px',
            borderRadius: 99,
            background: '#EF4444',
            border: `1.5px solid ${badgeBorderColor}`,
            color: '#FFFFFF',
            fontSize: 8.5,
            lineHeight: '11px',
            fontWeight: 900,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            whiteSpace: 'nowrap'
          }}
        >
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      ) : null}
    </span>
  );
}

/**
 * SpringCheck (React Bits Micro)
 * Checkbox / Píldora de estado con física de resorte al marcar visto, conforme o seleccionar unidad.
 */
export function SpringCheck({
  checked = false,
  label = '',
  pendingLabel = '',
  isDarkMode = true,
  size = 18,
  onPress
}) {
  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  if (label || pendingLabel) {
    const content = (
      <span
        key={checked ? 'checked' : 'unchecked'}
        className={checked ? 'rb-spring-check-pop' : undefined}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          padding: '3.5px 9px',
          borderRadius: 8,
          border: `1px solid ${checked ? 'rgba(74, 222, 128, 0.45)' : 'rgba(248, 113, 113, 0.45)'}`,
          background: checked ? 'rgba(74, 222, 128, 0.16)' : 'rgba(248, 113, 113, 0.16)',
          color: checked ? (isDarkMode ? '#4ADE80' : '#15803D') : '#F87171',
          fontSize: 10,
          fontWeight: 900,
          cursor: onPress ? 'pointer' : 'default',
          userSelect: 'none'
        }}
        onClick={
          onPress
            ? (e) => {
                e.stopPropagation();
                triggerClickSpark(e, '#4ADE80');
                onPress(e);
              }
            : undefined
        }
      >
        <span>{checked ? `✓ ${label}` : `✕ ${pendingLabel || label}`}</span>
      </span>
    );
    return content;
  }

  return (
    <span
      key={checked ? 'box-on' : 'box-off'}
      className={checked ? 'rb-spring-check-pop' : undefined}
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        border: `1.5px solid ${checked ? '#34D399' : 'rgba(148,163,184,0.42)'}`,
        background: checked ? '#10B981' : 'rgba(15,23,42,0.45)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#FFFFFF',
        fontSize: Math.max(10, size - 6),
        fontWeight: 900
      }}
    >
      {checked ? '✓' : ''}
    </span>
  );
}

/**
 * SwipeRow (React Bits Micro)
 * Fila deslizable horizontalmente para revelar acciones rápidas con resorte (Visto, Fijar, Eliminar).
 */
export function SwipeRow({
  actions = [],
  children,
  marginBottom = 12
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef({ x: 0, y: 0, base: 0, locked: null });

  const validActions = Array.isArray(actions) ? actions.filter(Boolean) : [];
  if (!IS_WEB || validActions.length === 0) {
    return <View style={{ marginBottom }}>{children}</View>;
  }

  const drawerWidth = validActions.length * 64;

  const onPointerDown = (e) => {
    startRef.current = {
      x: e.clientX,
      y: e.clientY,
      base: offsetX,
      locked: null
    };
  };

  const onPointerMove = (e) => {
    if (!startRef.current) return;
    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;

    if (!startRef.current.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        startRef.current.locked = 'x';
        setDragging(true);
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } else {
        startRef.current.locked = 'y';
        return;
      }
    }

    if (startRef.current.locked === 'x') {
      const next = Math.max(-drawerWidth - 14, Math.min(12, startRef.current.base + dx));
      setOffsetX(next);
    }
  };

  const finishDrag = () => {
    if (startRef.current?.locked === 'x') {
      setDragging(false);
      if (offsetX < -drawerWidth * 0.36) {
        setOffsetX(-drawerWidth);
      } else {
        setOffsetX(0);
      }
    }
    startRef.current = { x: 0, y: 0, base: 0, locked: null };
  };

  return (
    <div
      data-sentinel-no-tab-swipe="1"
      style={{
        position: 'relative',
        width: '100%',
        marginBottom,
        borderRadius: 20,
        overflow: 'hidden'
      }}
    >
      {/* Cajón de acciones rápidas revelado al deslizar a la izquierda */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: drawerWidth,
          display: 'flex',
          alignItems: 'stretch',
          justifyContent: 'flex-end',
          gap: 6,
          paddingLeft: 6,
          opacity: Math.abs(offsetX) > 4 ? 1 : 0,
          pointerEvents: offsetX <= -24 ? 'auto' : 'none',
          transition: 'opacity 160ms ease'
        }}
      >
        {validActions.map((act, idx) => (
          <button
            key={String(act.id || act.label || idx)}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerClickSpark(e, act.color || '#38BDF8');
              setOffsetX(0);
              act.onPress?.();
            }}
            style={{
              flex: 1,
              borderRadius: 16,
              border: `1px solid ${act.borderColor || 'rgba(255,255,255,0.22)'}`,
              background: act.bgColor || '#1E293B',
              color: '#FFFFFF',
              fontSize: 10,
              fontWeight: 900,
              letterSpacing: 0.3,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              cursor: 'pointer',
              userSelect: 'none'
            }}
          >
            <span style={{ fontSize: 15 }}>{act.icon || '⚡'}</span>
            <span>{act.label}</span>
          </button>
        ))}
      </div>

      {/* Contenido frontal deslizable */}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClickCapture={(e) => {
          if (offsetX < -20) {
            e.stopPropagation();
            e.preventDefault();
            setOffsetX(0);
          }
        }}
        style={{
          transform: offsetX !== 0 ? `translate3d(${Math.round(offsetX)}px, 0, 0)` : 'none',
          transition: dragging ? 'none' : 'transform 300ms cubic-bezier(0.34, 1.35, 0.64, 1)',
          touchAction: 'pan-y'
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * HoldButton (React Bits Micro)
 * Botón "mantener presionado para confirmar" con llenado líquido y sacudida si se suelta antes.
 */
export function HoldButton({
  label = 'MANTENER',
  holdingLabel = 'SOLTAR PARA CANCELAR',
  durationMs = 750,
  onComplete,
  disabled = false,
  color = '#DC2626',
  textColor = '#FFFFFF',
  borderColor = 'rgba(248, 113, 113, 0.55)',
  bgColor = 'rgba(127, 29, 29, 0.35)',
  height = 44,
  fontSize = 11,
  style
}) {
  const [holding, setHolding] = useState(false);
  const [shaken, setShaken] = useState(false);
  const timerRef = useRef(null);
  const completedRef = useRef(false);

  useEffect(() => {
    ensureReactBitsRuntime();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const startHold = (e) => {
    if (disabled) return;
    e?.stopPropagation?.();
    completedRef.current = false;
    setShaken(false);
    setHolding(true);
    timerRef.current = setTimeout(() => {
      completedRef.current = true;
      setHolding(false);
      triggerClickSpark(e, color);
      onComplete?.();
    }, durationMs);
  };

  const cancelHold = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (holding && !completedRef.current) {
      setHolding(false);
      setShaken(true);
      setTimeout(() => setShaken(false), 280);
    } else {
      setHolding(false);
    }
  };

  return (
    <div
      data-sentinel-no-tab-swipe="1"
      className={shaken ? 'rb-hold-shake' : undefined}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'relative',
        overflow: 'hidden',
        height,
        padding: '0 12px',
        borderRadius: 12,
        border: `1px solid ${borderColor}`,
        background: bgColor,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        userSelect: 'none',
        WebkitUserSelect: 'none',
        touchAction: 'manipulation',
        ...(style || {})
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          width: holding ? '100%' : '0%',
          background: color,
          transition: holding ? `width ${durationMs}ms linear` : 'width 160ms ease-out',
          pointerEvents: 'none'
        }}
      />
      <span
        style={{
          position: 'relative',
          zIndex: 2,
          color: textColor,
          fontSize,
          fontWeight: 900,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          whiteSpace: 'nowrap'
        }}
      >
        {holding ? holdingLabel : label}
      </span>
    </div>
  );
}

/**
 * SwipeToast (React Bits Micro)
 * Toast flotante descartable deslizando a izquierda o derecha.
 */
export function SwipeToast({
  message = '',
  tone = 'warning',
  onDismiss
}) {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);

  if (!message || !IS_WEB) return null;

  const palette =
    tone === 'error'
      ? { bg: 'rgba(127, 29, 29, 0.94)', border: 'rgba(248, 113, 113, 0.65)', text: '#FEE2E2', dot: '#F87171' }
      : tone === 'success'
        ? { bg: 'rgba(6, 78, 59, 0.94)', border: 'rgba(52, 211, 153, 0.65)', text: '#D1FAE5', dot: '#34D399' }
        : tone === 'info'
          ? { bg: 'rgba(15, 23, 42, 0.92)', border: 'rgba(56, 189, 248, 0.55)', text: '#E0F2FE', dot: '#38BDF8' }
          : { bg: 'rgba(15, 23, 42, 0.94)', border: 'rgba(251, 191, 36, 0.60)', text: '#FEF3C7', dot: '#FBBF24' };

  return (
    <div
      data-sentinel-no-tab-swipe="1"
      className="rb-toast-drop-in"
      onPointerDown={(e) => {
        startXRef.current = e.clientX;
        setDragging(true);
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        setDragX(e.clientX - startXRef.current);
      }}
      onPointerUp={() => {
        if (!dragging) return;
        setDragging(false);
        if (Math.abs(dragX) > 65) {
          onDismiss?.();
        }
        setDragX(0);
      }}
      onPointerCancel={() => {
        setDragging(false);
        setDragX(0);
      }}
      style={{
        transform: `translateX(${dragX}px)`,
        opacity: Math.max(0.2, 1 - Math.abs(dragX) / 170),
        transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22,1,0.36,1), opacity 220ms ease',
        background: palette.bg,
        border: `1px solid ${palette.border}`,
        borderRadius: 16,
        padding: '10px 14px',
        color: palette.text,
        fontSize: 12,
        fontWeight: 800,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        boxShadow: '0 10px 28px rgba(0,0,0,0.38)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        touchAction: 'pan-y',
        cursor: 'grab',
        userSelect: 'none'
      }}
    >
      <span
        className="rb-pulse-dot"
        style={{
          width: 8,
          height: 8,
          borderRadius: 99,
          background: palette.dot,
          flexShrink: 0
        }}
      />
      <span style={{ flex: 1, lineHeight: 1.3 }}>{message}</span>
      <span
        onClick={(e) => {
          e.stopPropagation();
          onDismiss?.();
        }}
        style={{
          fontSize: 10,
          fontWeight: 900,
          opacity: 0.85,
          padding: '3px 7px',
          borderRadius: 8,
          background: 'rgba(255,255,255,0.12)',
          cursor: 'pointer'
        }}
      >
        ✕
      </span>
    </div>
  );
}

/**
 * AgentGateActions (React Bits Micro — Human-in-the-Loop Agent Gate)
 * Compuerta táctica con indicador vivo y botones elásticos ASISTIR / NO ASISTIR.
 */
export function AgentGateActions({
  respondedState = null, // null | 'ASISTE' | 'NO_ASISTE'
  onApprove,
  onDeny,
  approveLabel = 'ASISTIR',
  denyLabel = 'NO ASISTIR',
  gateTitle = 'COMPUERTA DE RESPUESTA • CONFIRMAR ASISTENCIA',
  showHeader = true,
  size = 'md', // 'md' | 'lg'
  isDarkMode = true,
  disabled = false
}) {
  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  const isApproved = respondedState === 'ASISTE';
  const isDenied = respondedState === 'NO_ASISTE';
  const btnHeight = size === 'lg' ? 56 : 46;
  const fontSize = size === 'lg' ? 16.5 : 12.5;

  return (
    <div
      style={{
        width: '100%',
        padding: showHeader ? '9px 10px 10px' : 0,
        borderRadius: showHeader ? 16 : 0,
        background: showHeader
          ? isDarkMode
            ? 'rgba(6, 10, 20, 0.56)'
            : 'rgba(255, 255, 255, 0.72)'
          : 'transparent',
        border: showHeader
          ? isDarkMode
            ? '1px solid rgba(255, 255, 255, 0.14)'
            : '1px solid rgba(15, 23, 42, 0.12)'
          : 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: 8
      }}
    >
      {showHeader ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 2px'
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 9.2,
              fontWeight: 900,
              letterSpacing: 0.7,
              color: isDenied
                ? '#F87171'
                : isDarkMode
                  ? '#A7F3D0'
                  : '#065F46'
            }}
          >
            <span
              className="rb-pulse-dot"
              style={{
                width: 6.5,
                height: 6.5,
                borderRadius: 99,
                background: isDenied ? '#EF4444' : '#10B981'
              }}
            />
            <span>{isDenied ? 'RESPUESTA REGISTRADA: NO ASISTE' : gateTitle}</span>
          </span>
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: size === 'lg' ? 12 : 8,
          width: '100%'
        }}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            triggerClickSpark(e, '#34D399');
            onApprove?.(e);
          }}
          className={isApproved ? 'rb-jelly-pop' : undefined}
          style={{
            position: 'relative',
            flex: isApproved ? 1.5 : 1.18,
            height: btnHeight,
            borderRadius: size === 'lg' ? 16 : 13,
            border: '1.5px solid #34D399',
            background: 'linear-gradient(135deg, #059669 0%, #10B981 100%)',
            color: '#FFFFFF',
            fontSize,
            fontWeight: 900,
            letterSpacing: 0.6,
            cursor: disabled ? 'not-allowed' : 'pointer',
            transition:
              'flex 280ms cubic-bezier(0.34,1.45,0.64,1), transform 140ms ease, box-shadow 220ms ease',
            boxShadow: '0 6px 20px rgba(16, 185, 129, 0.38)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6
          }}
        >
          <span>✓ {approveLabel}</span>
        </button>

        {!isDenied ? (
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              triggerClickSpark(e, '#F87171');
              onDeny?.(e);
            }}
            style={{
              flex: 1,
              height: btnHeight,
              borderRadius: size === 'lg' ? 16 : 13,
              border: '1.5px solid rgba(239, 68, 68, 0.78)',
              background: isDarkMode ? 'rgba(127, 29, 29, 0.34)' : 'rgba(254, 226, 226, 0.92)',
              color: isDarkMode ? '#FECACA' : '#B91C1C',
              fontSize: size === 'lg' ? 15.5 : 12,
              fontWeight: 900,
              letterSpacing: 0.5,
              cursor: disabled ? 'not-allowed' : 'pointer',
              transition: 'flex 280ms cubic-bezier(0.34,1.45,0.64,1), transform 140ms ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <span>✕ {denyLabel}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * SmoothCollapse — Acordeón / Expansión fluida de tarjetas (0fr <-> 1fr + fade + micro-slide)
 * - Monta el contenido al abrir y lo desmonta automáticamente tras completar la transición de cierre,
 *   evitando que nada aparezca o desaparezca de golpe y manteniendo el DOM ligero cuando está cerrado.
 */
export function SmoothCollapse({
  open = false,
  durationMs = 300,
  unmountOnExit = true,
  style,
  innerStyle,
  children
}) {
  const [mounted, setMounted] = useState(Boolean(open));
  const [expanded, setExpanded] = useState(Boolean(open));
  const [settled, setSettled] = useState(Boolean(open));
  const nativeAnim = useRef(new Animated.Value(open ? 1 : 0)).current;

  useEffect(() => {
    ensureReactBitsRuntime();
  }, []);

  useEffect(() => {
    let timerId = null;
    let raf1 = null;
    let raf2 = null;

    if (open) {
      setMounted(true);
      setSettled(false);
      if (IS_WEB) {
        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setExpanded(true);
            });
          });
        } else {
          setExpanded(true);
        }
        timerId = setTimeout(() => {
          setSettled(true);
        }, durationMs + 35);
      } else {
        setExpanded(true);
        nativeAnim.stopAnimation();
        Animated.timing(nativeAnim, {
          toValue: 1,
          duration: durationMs,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        }).start(() => setSettled(true));
      }
    } else {
      setSettled(false);
      setExpanded(false);
      if (IS_WEB) {
        if (unmountOnExit) {
          timerId = setTimeout(() => {
            setMounted(false);
          }, Math.max(180, Math.round(durationMs * 0.82)) + 25);
        }
      } else {
        nativeAnim.stopAnimation();
        Animated.timing(nativeAnim, {
          toValue: 0,
          duration: Math.max(170, Math.round(durationMs * 0.78)),
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true
        }).start(({ finished }) => {
          if (finished && unmountOnExit) setMounted(false);
        });
      }
    }

    return () => {
      if (timerId) clearTimeout(timerId);
      if (raf1 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf1);
      if (raf2 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf2);
    };
  }, [open, durationMs, unmountOnExit]);

  if (!mounted && unmountOnExit) return null;

  if (IS_WEB) {
    const closeMs = Math.max(180, Math.round(durationMs * 0.8));
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateRows: expanded ? '1fr' : '0fr',
          opacity: expanded ? 1 : 0,
          transition: expanded
            ? `grid-template-rows ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${Math.round(durationMs * 0.86)}ms ease-out`
            : `grid-template-rows ${closeMs}ms cubic-bezier(0.4, 0, 0.2, 1), opacity ${Math.round(closeMs * 0.82)}ms ease-in`,
          pointerEvents: expanded ? 'auto' : 'none',
          ...(style || {})
        }}
      >
        <div
          style={{
            overflow: settled ? 'visible' : 'hidden',
            minHeight: 0,
            transform: settled ? 'none' : expanded ? 'translate3d(0, 0, 0)' : 'translate3d(0, -8px, 0)',
            transition: expanded
              ? `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
              : `transform ${closeMs}ms cubic-bezier(0.4, 0, 0.2, 1)`,
            ...(innerStyle || {})
          }}
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <Animated.View
      style={[
        style,
        innerStyle,
        {
          opacity: nativeAnim,
          transform: [
            {
              translateY: nativeAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [-8, 0]
              })
            }
          ]
        }
      ]}
    >
      {children}
    </Animated.View>
  );
}
