import React, { useEffect } from 'react';
import { Platform, View } from 'react-native';

let geminiCssInjected = false;

function ensureGeminiCssInjected() {
  if (geminiCssInjected || Platform.OS !== 'web' || typeof document === 'undefined') {
    return;
  }
  geminiCssInjected = true;
  if (document.getElementById('sentinel-one-gemini-ring-styles')) return;

  const styleEl = document.createElement('style');
  styleEl.id = 'sentinel-one-gemini-ring-styles';
  styleEl.textContent = `
    @keyframes sentinelOneGeminiOrbit {
      0% { transform: translate(-50%, -50%) rotate(0deg); }
      100% { transform: translate(-50%, -50%) rotate(360deg); }
    }
    .sentinel-one-gemini-ring {
      position: absolute !important;
      inset: -1px;
      margin: 0 !important;
      padding: 0 !important;
      overflow: visible !important;
      pointer-events: none !important;
      z-index: 15;
    }
    .sentinel-one-gemini-ring--flush {
      inset: 0 !important;
    }
    .sentinel-one-gemini-ring > .sgr-halo {
      display: block;
      position: absolute;
      inset: -1px;
      margin: 0 !important;
      border-radius: inherit;
      filter: blur(10px);
      opacity: 0.52;
      pointer-events: none;
      transform: translateZ(0);
    }
    .sentinel-one-gemini-ring > .sgr-halo > i,
    .sentinel-one-gemini-ring > .sgr-line {
      display: block;
      position: absolute;
      inset: 0;
      margin: 0 !important;
      border-radius: inherit;
      overflow: hidden;
      pointer-events: none;
      -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      mask-composite: exclude;
    }
    .sentinel-one-gemini-ring > .sgr-halo > i {
      padding: 2.5px;
    }
    .sentinel-one-gemini-ring > .sgr-line {
      padding: 1.5px;
    }
    .sentinel-one-gemini-ring > .sgr-halo > i::before,
    .sentinel-one-gemini-ring > .sgr-line::before {
      content: '';
      position: absolute;
      left: 50%;
      top: 50%;
      width: max(220%, 1000px);
      height: max(220%, 1000px);
      background: conic-gradient(
        from 0deg,
        #fbbc04 0deg,
        #ea4335 48deg,
        rgba(161, 66, 244, 0.58) 98deg,
        rgba(138, 180, 248, 0.26) 148deg,
        #4285f4 205deg,
        #34a853 275deg,
        #2dd4bf 322deg,
        #fbbc04 360deg
      );
      animation: sentinelOneGeminiOrbit 4.8s linear infinite;
      will-change: transform;
    }
    .sentinel-one-gemini-ring--emergency > .sgr-halo > i::before,
    .sentinel-one-gemini-ring--emergency > .sgr-line::before {
      background: conic-gradient(
        from 0deg,
        #ea4335 0deg,
        #fbbc04 62deg,
        #34a853 128deg,
        #4285f4 198deg,
        rgba(234, 67, 53, 0.34) 265deg,
        #f43f5e 318deg,
        #ea4335 360deg
      );
      animation: sentinelOneGeminiOrbit 3.8s linear infinite;
    }
  `;
  document.head.appendChild(styleEl);
}

export const GeminiLiveRing = ({
  variant = 'telemetry', // 'telemetry' | 'emergency'
  borderRadius = 20,
  flushInside = false,
}) => {
  useEffect(() => {
    ensureGeminiCssInjected();
  }, []);

  if (Platform.OS !== 'web') {
    return (
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius,
          borderWidth: 1.5,
          borderColor: variant === 'emergency' ? '#EA4335' : '#4285F4',
          zIndex: 15,
        }}
      />
    );
  }

  ensureGeminiCssInjected();

  return (
    <div
      aria-hidden="true"
      className={`sentinel-one-gemini-ring ${
        variant === 'emergency' ? 'sentinel-one-gemini-ring--emergency' : ''
      } ${flushInside ? 'sentinel-one-gemini-ring--flush' : ''}`}
      style={{ borderRadius: `${borderRadius}px` }}
    >
      <span className="sgr-halo">
        <i />
      </span>
      <span className="sgr-line" />
    </div>
  );
};

export default GeminiLiveRing;
