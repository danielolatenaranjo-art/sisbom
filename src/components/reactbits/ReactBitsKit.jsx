import React, { useEffect, useRef, useState } from 'react';
import { Text, View, Platform } from 'react-native';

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
        transition: opacity 240ms ease;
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
        0% { left: 16px; }
        100% { left: 0px; }
      }
      @keyframes rbStageSlideRightB {
        0% { left: 16px; }
        100% { left: 0px; }
      }
      @keyframes rbStageSlideLeftA {
        0% { left: -16px; }
        100% { left: 0px; }
      }
      @keyframes rbStageSlideLeftB {
        0% { left: -16px; }
        100% { left: 0px; }
      }
      @keyframes rbStageRiseA {
        0% { top: 10px; }
        100% { top: 0px; }
      }
      @keyframes rbStageRiseB {
        0% { top: 10px; }
        100% { top: 0px; }
      }

      [data-rb-stage="right-a"] {
        position: relative;
        animation: rbStageSlideRightA 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="right-b"] {
        position: relative;
        animation: rbStageSlideRightB 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="left-a"] {
        position: relative;
        animation: rbStageSlideLeftA 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="left-b"] {
        position: relative;
        animation: rbStageSlideLeftB 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="up-a"] {
        position: relative;
        animation: rbStageRiseA 165ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-rb-stage="up-b"] {
        position: relative;
        animation: rbStageRiseB 165ms cubic-bezier(0.22, 1, 0.36, 1);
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
    `;
    document.head.appendChild(styleEl);
  }

  if (!pointerDelegationBound) {
    pointerDelegationBound = true;
    let activeSpotCard = null;
    let moveRafId = 0;
    let glareTimerId = null;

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
        // En pantallas táctiles jamás recalcular rectángulos durante el scroll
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
              try {
                activeSpotCard.style.setProperty('--rb-spot-opacity', '0');
                activeSpotCard.classList.remove('rb-glare-sweep');
              } catch (_) {}
            }
            activeSpotCard = card;
            updateCardSpot(card, cx, cy);
            card.classList.add('rb-glare-sweep');
            if (glareTimerId) clearTimeout(glareTimerId);
            glareTimerId = setTimeout(() => {
              try {
                card.style.setProperty('--rb-spot-opacity', '0');
                card.classList.remove('rb-glare-sweep');
              } catch (_) {}
            }, 660);
          });
        }
      },
      { passive: true }
    );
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
  const numIdx = Math.max(0, Number(index) || 0);
  const shouldAnimateEntrance = options.animate !== false && numIdx < 16;
  const cardMode = options.overflowVisible ? 'overflow-visible' : '1';
  const dataSet = { rbCard: cardMode };
  if (shouldAnimateEntrance) {
    dataSet.rbAnim = '1';
  }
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
