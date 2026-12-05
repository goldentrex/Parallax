/**
 * Minimalist, white-background 1920x1080 motion-graphics scenes for Parallax.
 * Matches the Parallax app accent palette (cyan Near, amber Far, sky accent)
 * with clean Apple/editorial typography, minimal words, and continuous animation.
 * Zero API credits used (pure SVG + sharp + ffmpeg).
 */

export const WIDTH = 1920;
export const HEIGHT = 1080;
export const FPS = 30;

export interface SceneSpec {
  id: string;
  title: string;
  durationSec: number;
  renderFrame: (t: number, durationSec: number) => string;
}

const FONT = "'SF Pro Display', 'Helvetica Neue', Arial, sans-serif";

// Palette adapted from src/client/styles.css onto a crisp white canvas
const C = {
  bg: '#ffffff',
  surface: '#f8fafc',
  surfaceAlt: '#f1f5f9',
  border: '#e2e8f0',
  borderStrong: '#cbd5e1',
  ink: '#0f172a',
  inkSoft: '#475569',
  inkMuted: '#94a3b8',
  near: '#06b6d4', // crisp cyan (matches --near #22d3ee on light bg)
  nearSoft: '#ecfeff',
  far: '#f59e0b', // warm amber (matches --far #fbbf24)
  farSoft: '#fffbeb',
  accent: '#0284c7', // sky blue (matches --accent-strong)
  ok: '#10b981', // emerald aligned state
  okSoft: '#ecfdf5',
  ignore: '#f43f5e',
};

function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(x: number): number {
  const c = clamp(x);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(x: number): number {
  const c = clamp(x);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeOutBack(x: number): number {
  const c = clamp(x);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t);
}

function phase(t: number, start: number, dur: number): number {
  return clamp((t - start) / dur);
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function canvas(inner: string, fadeIn = 1, fadeOut = 1): string {
  const opacity = clamp(Math.min(fadeIn, fadeOut));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="14" stdDeviation="20" flood-color="#0f172a" flood-opacity="0.08"/>
    </filter>
    <filter id="softShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#0f172a" flood-opacity="0.06"/>
    </filter>
    <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#e0f2fe"/>
      <stop offset="100%" stop-color="#f8fafc"/>
    </linearGradient>
    <linearGradient id="groundGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#e2e8f0"/>
      <stop offset="100%" stop-color="#cbd5e1"/>
    </linearGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="${C.bg}"/>
  <g opacity="${opacity.toFixed(3)}">
    ${inner}
  </g>
</svg>`;
}

/**
 * Animated viewfinder corner brackets (smoothly draws in from 0..1)
 */
function cornerBox(
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  progress: number,
  strokeW = 5
): string {
  const p = easeOutCubic(progress);
  if (p <= 0.01) return '';
  const pad = lerp(18, 0, p);
  const bx = x - pad;
  const by = y - pad;
  const bw = w + pad * 2;
  const bh = h + pad * 2;
  const arm = Math.min(28, bw * 0.25, bh * 0.25) * p;

  return `<g stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round" fill="none" opacity="${p.toFixed(3)}">
    <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="10" fill="${color}" fill-opacity="${(0.08 * p).toFixed(3)}" stroke="none"/>
    <path d="M ${bx.toFixed(1)} ${(by + arm).toFixed(1)} L ${bx.toFixed(1)} ${by.toFixed(1)} L ${(bx + arm).toFixed(1)} ${by.toFixed(1)}"/>
    <path d="M ${(bx + bw - arm).toFixed(1)} ${by.toFixed(1)} L ${(bx + bw).toFixed(1)} ${by.toFixed(1)} L ${(bx + bw).toFixed(1)} ${(by + arm).toFixed(1)}"/>
    <path d="M ${bx.toFixed(1)} ${(by + bh - arm).toFixed(1)} L ${bx.toFixed(1)} ${(by + bh).toFixed(1)} L ${(bx + arm).toFixed(1)} ${(by + bh).toFixed(1)}"/>
    <path d="M ${(bx + bw - arm).toFixed(1)} ${(by + bh).toFixed(1)} L ${(bx + bw).toFixed(1)} ${(by + bh).toFixed(1)} L ${(bx + bw).toFixed(1)} ${(by + bh - arm).toFixed(1)}"/>
  </g>`;
}

/**
 * Clean architectural plaza illustration with animated perspective shift.
 * `depthShift` = 0 means Reference perspective; 1 means too far back + zoomed in.
 */
function renderCleanScene(opts: {
  clipId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  depthShift: number; // 0 = matched, 1 = compressed background
  walkPhase?: number; // 0..1 person walking across
  nearBox?: number;
  farBox?: number;
  ignorePerson?: number;
  scanX?: number; // -1 = off, 0..1 = scan sweep position
  alignedGlow?: number;
}): string {
  const {
    clipId,
    x,
    y,
    w,
    h,
    depthShift,
    walkPhase = 0,
    nearBox = 0,
    farBox = 0,
    ignorePerson = 0,
    scanX = -1,
    alignedGlow = 0,
  } = opts;

  const sx = w / 720;
  const sy = h / 460;

  // Far landmark (tower) scales up noticeably as you step back & zoom in
  const towerScale = lerp(1.0, 1.32, depthShift);
  const towerCx = lerp(475, 465, depthShift);
  const towerBaseY = 290;

  // Near landmark (foreground arch/sign) stays nearly constant width when zooming to compensate
  const nearScale = lerp(1.0, 0.96, depthShift);
  const nearCx = lerp(185, 195, depthShift);
  const nearBaseY = 395;

  // Walking silhouette
  const personX = lerp(310, 395, walkPhase);
  const stride = Math.sin(walkPhase * Math.PI * 6) * 14;
  const personOpacity = lerp(1, 0.25, ignorePerson);

  const borderColor = alignedGlow > 0.5 ? C.ok : C.border;
  const borderW = alignedGlow > 0.5 ? 3.5 : 2;

  return `<g transform="translate(${x}, ${y})" filter="url(#cardShadow)">
    <rect x="0" y="0" width="${w}" height="${h}" rx="24" fill="${C.bg}" stroke="${borderColor}" stroke-width="${borderW}"/>
    <g transform="scale(${sx.toFixed(4)}, ${sy.toFixed(4)})">
      <clipPath id="${clipId}">
        <rect x="6" y="6" width="708" height="448" rx="20"/>
      </clipPath>
      <g clip-path="url(#${clipId})">
        <!-- Soft daylight sky + distant hills + clean plaza floor -->
        <rect x="0" y="0" width="720" height="295" fill="url(#skyGrad)"/>
        <path d="M 0 295 Q 190 245 380 282 T 720 268 L 720 295 Z" fill="#dbeafe" opacity="0.8"/>
        <rect x="0" y="290" width="720" height="170" fill="url(#groundGrad)"/>
        <line x1="0" y1="290" x2="720" y2="290" stroke="#cbd5e1" stroke-width="2"/>
        <!-- Subtle perspective paving lines -->
        <line x1="360" y1="290" x2="40" y2="460" stroke="#ffffff" stroke-width="1.5" opacity="0.55"/>
        <line x1="360" y1="290" x2="260" y2="460" stroke="#ffffff" stroke-width="1.5" opacity="0.55"/>
        <line x1="360" y1="290" x2="490" y2="460" stroke="#ffffff" stroke-width="1.5" opacity="0.55"/>
        <line x1="360" y1="290" x2="690" y2="460" stroke="#ffffff" stroke-width="1.5" opacity="0.55"/>

        <!-- FAR LANDMARK: Clean minimalist architectural clock tower -->
        <g transform="translate(${towerCx.toFixed(1)}, ${towerBaseY}) scale(${towerScale.toFixed(3)})">
          <rect x="-58" y="-175" width="116" height="175" rx="6" fill="#ffffff" stroke="#94a3b8" stroke-width="3"/>
          <polygon points="-66,-175 0,-220 66,-175" fill="#f59e0b" opacity="0.9"/>
          <circle cx="0" cy="-126" r="24" fill="#f8fafc" stroke="#334155" stroke-width="3.5"/>
          <line x1="0" y1="-126" x2="0" y2="-142" stroke="#0f172a" stroke-width="3" stroke-linecap="round"/>
          <line x1="0" y1="-126" x2="12" y2="-126" stroke="#0f172a" stroke-width="3" stroke-linecap="round"/>
          <path d="M -26 0 L -26 -58 A 26 26 0 0 1 26 -58 L 26 0 Z" fill="#334155"/>
        </g>

        <!-- MOVING PERSON (walks through scene, ignored by Gemini 4) -->
        <g transform="translate(${personX.toFixed(1)}, 318)" opacity="${personOpacity.toFixed(3)}">
          <circle cx="0" cy="-64" r="15" fill="#64748b"/>
          <rect x="-15" y="-44" width="30" height="52" rx="12" fill="#475569"/>
          <line x1="-6" y1="8" x2="${(-6 - stride).toFixed(1)}" y2="54" stroke="#334155" stroke-width="8" stroke-linecap="round"/>
          <line x1="6" y1="8" x2="${(6 + stride).toFixed(1)}" y2="54" stroke="#334155" stroke-width="8" stroke-linecap="round"/>
        </g>
        ${
          ignorePerson > 0.05
            ? `<g transform="translate(${personX.toFixed(1)}, 318)" opacity="${easeOutCubic(ignorePerson).toFixed(3)}">
                <circle cx="0" cy="-12" r="46" fill="none" stroke="${C.ignore}" stroke-width="3" stroke-dasharray="7 6"/>
                <line x1="-32" y1="-44" x2="32" y2="20" stroke="${C.ignore}" stroke-width="3.5" stroke-linecap="round"/>
              </g>`
            : ''
        }

        <!-- NEAR LANDMARK: Minimalist foreground cafe sign -->
        <g transform="translate(${nearCx.toFixed(1)}, ${nearBaseY}) scale(${nearScale.toFixed(3)})">
          <line x1="-54" y1="-175" x2="-66" y2="0" stroke="#334155" stroke-width="7" stroke-linecap="round"/>
          <line x1="54" y1="-175" x2="66" y2="0" stroke="#334155" stroke-width="7" stroke-linecap="round"/>
          <rect x="-56" y="-170" width="112" height="132" rx="10" fill="#0f172a"/>
          <rect x="-42" y="-154" width="84" height="28" rx="6" fill="${C.near}"/>
          <rect x="-34" y="-110" width="68" height="8" rx="4" fill="#94a3b8"/>
          <rect x="-24" y="-92" width="48" height="8" rx="4" fill="#64748b"/>
          <circle cx="0" cy="-58" r="12" fill="#f8fafc"/>
        </g>

        <!-- Animated Gemini anchor boxes -->
        ${cornerBox(
          nearCx - 72 * nearScale,
          nearBaseY - 186 * nearScale,
          144 * nearScale,
          196 * nearScale,
          C.near,
          nearBox
        )}
        ${cornerBox(
          towerCx - 72 * towerScale,
          towerBaseY - 226 * towerScale,
          144 * towerScale,
          232 * towerScale,
          C.far,
          farBox
        )}

        <!-- Optional optical scan beam -->
        ${
          scanX >= 0 && scanX <= 1
            ? `<g opacity="${(Math.sin(scanX * Math.PI) * 0.9).toFixed(3)}">
                <rect x="${(scanX * 720 - 36).toFixed(1)}" y="0" width="36" height="460" fill="${C.near}" opacity="0.16"/>
                <line x1="${(scanX * 720).toFixed(1)}" y1="0" x2="${(scanX * 720).toFixed(1)}" y2="460" stroke="${C.near}" stroke-width="3"/>
              </g>`
            : ''
        }
      </g>
    </g>
  </g>`;
}

/**
 * SCENE 1 (12s): Clean Opening Hook — Pure white Apple-style intro morphing into live perspective mismatch
 */
export const scene1Hook: SceneSpec = {
  id: '01-hook',
  title: 'Opening Hook',
  durationSec: 12,
  renderFrame: (t, dur) => {
    // Phase A (0..3.2s): Centered Parallax dot & wordmark
    const dotScale = easeOutBack(phase(t, 0.15, 0.7));
    const wordP = easeOutCubic(phase(t, 0.5, 0.8));
    const subP = easeOutCubic(phase(t, 1.1, 0.8));

    // Phase B (3.0..4.2s): Unified logo lockup glides smoothly upward & scales cleanly as one block
    const lift = easeInOutCubic(phase(t, 2.9, 1.1));
    const headerY = lerp(470, 124, lift);
    const lockupScale = lerp(1.0, 0.58, lift);
    const subSize = lerp(34, 24, lift);

    // Phase C (3.8..12s): Side-by-side animated scenes appear; right shot smoothly drifts into wrong perspective
    const cardsP = easeOutCubic(phase(t, 3.6, 1.0));
    const drift = easeInOutCubic(phase(t, 4.8, 3.2));
    const walk = phase(t, 3.8, 8.2);
    const boxesP = phase(t, 7.6, 1.0);
    const cueP = easeOutCubic(phase(t, 8.8, 0.9));

    const fadeOut = 1 - phase(t, dur - 0.5, 0.5);

    const inner = `
      <!-- Unified Brand Lockup: cyan dot tightly locked to Parallax wordmark -->
      <g transform="translate(960, ${headerY.toFixed(1)})">
        <g transform="scale(${lockupScale.toFixed(4)})">
          <g transform="translate(-194, -33) scale(${dotScale.toFixed(3)})">
            <circle cx="0" cy="0" r="18" fill="${C.near}"/>
            <circle cx="0" cy="0" r="30" fill="${C.near}" opacity="0.18"/>
          </g>
          <text x="-152" y="0" font-family="${FONT}" font-size="96" font-weight="700" fill="${C.ink}" text-anchor="start" letter-spacing="-2.5" opacity="${wordP.toFixed(3)}">
            Parallax
          </text>
        </g>
        <text x="0" y="${lerp(66, 48, lift).toFixed(1)}" font-family="${FONT}" font-size="${subSize.toFixed(1)}" font-weight="500" fill="${C.inkSoft}" text-anchor="middle" opacity="${subP.toFixed(3)}">
          Match the spot, not just the zoom.
        </text>
      </g>

      <!-- Animated Split Comparison -->
      <g transform="translate(0, ${lerp(60, 0, cardsP).toFixed(1)})" opacity="${cardsP.toFixed(3)}">
        ${renderCleanScene({
          clipId: 'hook-ref',
          x: 110,
          y: 255,
          w: 790,
          h: 505,
          depthShift: 0,
          walkPhase: 0.15,
          nearBox: boxesP,
          farBox: boxesP,
        })}
        <text x="505" y="808" font-family="${FONT}" font-size="24" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">
          Reference photo
        </text>

        ${renderCleanScene({
          clipId: 'hook-trial',
          x: 1020,
          y: 255,
          w: 790,
          h: 505,
          depthShift: drift,
          walkPhase: walk,
          nearBox: boxesP,
          farBox: boxesP,
          ignorePerson: phase(t, 8.0, 0.8),
        })}
        <text x="1415" y="808" font-family="${FONT}" font-size="24" font-weight="600" fill="${drift > 0.4 ? C.far : C.inkSoft}" text-anchor="middle">
          ${drift > 0.4 ? 'Too far back · zoomed in' : 'Your camera'}
        </text>
      </g>

      <!-- Clean floating voice cue pill -->
      <g transform="translate(960, ${lerp(980, 930, cueP).toFixed(1)})" opacity="${cueP.toFixed(3)}" filter="url(#softShadow)">
        <rect x="-310" y="-38" width="620" height="76" rx="38" fill="${C.ink}"/>
        <circle cx="-266" cy="0" r="10" fill="${C.near}"/>
        <text x="12" y="9" font-family="${FONT}" font-size="26" font-weight="600" fill="#ffffff" text-anchor="middle">
          "Step closer, then zoom out a little."
        </text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.35), fadeOut);
  },
};

/**
 * SCENE 1B (3.4s): Crisp transition card introducing the native iOS live demo.
 */
export const scene1bDemoIntro: SceneSpec = {
  id: '01b-demo-intro',
  title: 'Live Demo Intro',
  durationSec: 3.6,
  renderFrame: (t, dur) => {
    const p1 = easeOutCubic(phase(t, 0.12, 0.55));
    const p2 = easeOutCubic(phase(t, 0.45, 0.55));
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    const fadeOut = 1 - phase(t, dur - 0.35, 0.35);

    const inner = `
      <g transform="translate(960, 490)">
        <g transform="translate(0, -108)" opacity="${p1.toFixed(3)}">
          <rect x="-126" y="-24" width="252" height="48" rx="24" fill="${C.okSoft}" stroke="${C.ok}" stroke-width="1.5"/>
          <circle cx="-92" cy="0" r="7" fill="${C.ok}" opacity="${(0.5 + 0.5 * pulse).toFixed(2)}"/>
          <text x="12" y="7" font-family="${FONT}" font-size="18" font-weight="700" fill="${C.ok}" text-anchor="middle" letter-spacing="1.2">LIVE DEMO</text>
        </g>
        <text x="0" y="${lerp(24, 0, p1).toFixed(1)}" font-family="${FONT}" font-size="64" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-1.5" opacity="${p1.toFixed(3)}">
          Recorded on our native iOS app.
        </text>
        <text x="0" y="${(64 + lerp(20, 0, p2)).toFixed(1)}" font-family="${FONT}" font-size="28" font-weight="500" fill="${C.inkSoft}" text-anchor="middle" opacity="${p2.toFixed(3)}">
          Live inside Google Singapore
        </text>
      </g>
    `;
    return canvas(inner, phase(t, 0, 0.25), fadeOut);
  },
};

/**
 * SCENE 2 LIVE STAGE: Animated white-theme Apple-keynote iPhone mockup stage
 * that frames the vertical live demo recording on the left and animates synced
 * step-by-step callouts + live distance/direction radar on the right.
 */
export function buildLiveDemoStageScene(durationSec: number): SceneSpec {
  return {
    id: '02-live-demo-stage',
    title: 'Live iPhone Demo Stage',
    durationSec,
    renderFrame: (t, dur) => {
      // Exact timeline synced to ScreenRecording_12-05-2026 15-03-34_1.MP4 (32.2s):
      // 0.0-4.0s:  Reference photo captured at Google Singapore
      // 4.0-12.5s: Step back (0.56m -> 0.83m lah)
      // 12.5-18.0s: Walk closer (0.15m lah)
      // 18.0-22.0s: Shift left (0.10m lah)
      // 22.0-26.0s: Steady lah — locked on! (green shutter)
      // 26.0-32.2s: Slide-to-compare (Offset 0.04 m from reference)
      const steps = [
        { start: 0.0, end: 4.0, label: 'Reference photo', sub: 'Google Singapore lobby', accent: C.accent },
        { start: 4.0, end: 12.5, label: 'Step back', sub: 'Live ghost overlay + SG voice', accent: C.near },
        { start: 12.5, end: 18.0, label: 'Walk closer', sub: 'Fine-tuning depth ratio', accent: C.near },
        { start: 18.0, end: 22.0, label: 'Shift left', sub: 'Matching lateral framing', accent: C.far },
        { start: 22.0, end: dur + 1, label: 'Locked on · 0.04 m', sub: 'Shutter → Slide to compare', accent: C.ok },
      ];

      let activeIdx = 0;
      for (let i = 0; i < steps.length; i++) {
        if (t >= steps[i].start) activeIdx = i;
      }

      // Live status & animated accuracy bar
      let liveTitle = 'Capturing reference';
      let liveColor = C.accent;
      let accuracyFrac = 0.25;
      let arrowPath = 'M 0 -16 L 0 16 M -10 -4 L 0 -16 L 10 -4'; // up/camera
      let arrowRot = 0;

      if (t < 4.0) {
        liveTitle = 'Reference set';
        liveColor = C.accent;
        accuracyFrac = lerp(0.15, 0.3, phase(t, 0, 4.0));
      } else if (t < 12.5) {
        liveTitle = 'Step back';
        liveColor = C.near;
        accuracyFrac = lerp(0.32, 0.56, phase(t, 4.0, 8.5));
        arrowRot = 180; // down arrow (step back)
      } else if (t < 18.0) {
        liveTitle = 'Walk closer';
        liveColor = C.near;
        accuracyFrac = lerp(0.58, 0.78, phase(t, 12.5, 5.5));
        arrowRot = 0; // up arrow (walk closer)
      } else if (t < 22.0) {
        liveTitle = 'Shift left';
        liveColor = C.far;
        accuracyFrac = lerp(0.8, 0.92, phase(t, 18.0, 4.0));
        arrowRot = -90; // left arrow
      } else if (t < 26.0) {
        liveTitle = 'Steady lah — locked on!';
        liveColor = C.ok;
        accuracyFrac = 1.0;
      } else {
        liveTitle = 'Matched · 0.04 m offset';
        liveColor = C.ok;
        accuracyFrac = 1.0;
      }

      const isLocked = t >= 22.0;
      const pulse = 0.5 + 0.5 * Math.sin(t * 6);
      const introP = easeOutCubic(phase(t, 0, 0.6));
      const fadeOut = 1 - phase(t, dur - 0.45, 0.45);

      const stepsSvg = steps
        .map((s, idx) => {
          const isDone = idx < activeIdx || (idx === 4 && t >= 25.5);
          const isCurrent = idx === activeIdx;
          const y = 264 + idx * 102;
          const cardBg = isCurrent ? C.bg : C.surface;
          const stroke = isCurrent ? s.accent : C.border;
          const strokeW = isCurrent ? 2.5 : 1.5;
          const dotColor = isDone ? C.ok : isCurrent ? s.accent : C.borderStrong;
          const shiftX = isCurrent ? 8 : 0;

          return `<g transform="translate(${(720 + shiftX).toFixed(1)}, ${y})" ${isCurrent ? 'filter="url(#softShadow)"' : ''}>
            <rect x="0" y="0" width="1060" height="84" rx="20" fill="${cardBg}" stroke="${stroke}" stroke-width="${strokeW}"/>
            <circle cx="44" cy="42" r="14" fill="${dotColor}" opacity="${isCurrent || isDone ? '1' : '0.45'}"/>
            ${
              isDone
                ? `<path d="M 38 42 L 42 46 L 51 37" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
                : isCurrent
                  ? `<circle cx="44" cy="42" r="${(20 + 4 * pulse).toFixed(1)}" fill="${s.accent}" opacity="0.22"/>`
                  : ''
            }
            <text x="82" y="39" font-family="${FONT}" font-size="26" font-weight="700" fill="${isCurrent || isDone ? C.ink : C.inkMuted}">${esc(s.label)}</text>
            <text x="82" y="66" font-family="${FONT}" font-size="19" fill="${isCurrent ? C.inkSoft : C.inkMuted}">${esc(s.sub)}</text>
            ${
              isCurrent
                ? `<rect x="920" y="26" width="112" height="32" rx="16" fill="${s.accent}" fill-opacity="0.14"/>
                   <text x="976" y="48" font-family="${FONT}" font-size="15" font-weight="700" fill="${s.accent}" text-anchor="middle">ACTIVE</text>`
                : ''
            }
          </g>`;
        })
        .join('\n');

      const inner = `
        <!-- LEFT: Sleek iPhone Titanium Bezel (always opacity=1 from frame 0 to match overlaid video!) -->
        <g filter="url(#cardShadow)">
          <rect x="157" y="63" width="458" height="954" rx="58" fill="#0f172a" stroke="#334155" stroke-width="3"/>
          <rect x="175" y="81" width="422" height="918" rx="42" fill="#000000"/>
        </g>

        <!-- RIGHT HEADER: Unified Parallax Lockup + Live Pill -->
        <g transform="translate(720, 126)" opacity="${introP.toFixed(3)}">
          <circle cx="14" cy="-14" r="11" fill="${C.near}"/>
          <circle cx="14" cy="-14" r="19" fill="${C.near}" opacity="0.18"/>
          <text x="44" y="0" font-family="${FONT}" font-size="44" font-weight="700" fill="${C.ink}" letter-spacing="-1.2">Parallax</text>

          <rect x="242" y="-34" width="218" height="40" rx="20" fill="${C.okSoft}" stroke="${C.ok}" stroke-width="1.5"/>
          <circle cx="268" cy="-14" r="6" fill="${C.ok}" opacity="${(0.5 + 0.5 * pulse).toFixed(2)}"/>
          <text x="360" y="-8" font-family="${FONT}" font-size="16" font-weight="700" fill="${C.ok}" text-anchor="middle">LIVE IPHONE DEMO</text>

          <text x="0" y="48" font-family="${FONT}" font-size="25" fill="${C.inkSoft}">
            Real-time Singlish coaching &amp; alignment inside Google Singapore.
          </text>
        </g>

        <!-- RIGHT: 5 Synced Step Cards -->
        <g opacity="${introP.toFixed(3)}">
          ${stepsSvg}
        </g>

        <!-- RIGHT BOTTOM: Live Guidance & Alignment Meter Card -->
        <g transform="translate(720, 804)" filter="url(#cardShadow)" opacity="${introP.toFixed(3)}">
          <rect x="0" y="0" width="1068" height="196" rx="26" fill="${isLocked ? C.okSoft : C.bg}" stroke="${liveColor}" stroke-width="2.5"/>

          <!-- Animated direction badge -->
          <g transform="translate(86, 98)">
            <circle cx="0" cy="0" r="44" fill="${liveColor}" fill-opacity="0.14"/>
            <circle cx="0" cy="0" r="32" fill="${liveColor}"/>
            ${
              isLocked
                ? `<path d="M -12 1 L -3 10 L 14 -9" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
                : `<g transform="rotate(${arrowRot})"><path d="${arrowPath}" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>`
            }
          </g>

          <text x="166" y="64" font-family="${FONT}" font-size="17" font-weight="700" fill="${liveColor}" letter-spacing="1.4">
            ${isLocked ? 'ALIGNMENT VERIFIED' : 'LIVE GUIDANCE'}
          </text>
          <text x="166" y="110" font-family="${FONT}" font-size="36" font-weight="700" fill="${C.ink}">
            ${esc(liveTitle)}
          </text>

          <!-- Smooth animated alignment progress bar -->
          <rect x="166" y="138" width="845" height="16" rx="8" fill="${C.border}"/>
          <rect x="166" y="138" width="${Math.round(845 * clamp(accuracyFrac))}" height="16" rx="8" fill="${liveColor}"/>
        </g>
      `;

      return canvas(inner, 1, fadeOut);
    },
  };
}

/**
 * SCENE 2 (Placeholder 5s when no live demo clip is provided yet)
 */
export const scene2LiveDemoPlaceholder: SceneSpec = {
  id: '02-demo-placeholder',
  title: 'Live Demo Slot',
  durationSec: 5,
  renderFrame: (t, dur) => {
    const p = easeOutCubic(phase(t, 0.15, 0.7));
    const pulse = 1 + 0.08 * Math.sin(t * 5);
    const fadeOut = 1 - phase(t, dur - 0.4, 0.4);
    const inner = `
      <g opacity="${p.toFixed(3)}">
        <rect x="260" y="210" width="1400" height="660" rx="32" fill="${C.surface}" stroke="${C.borderStrong}" stroke-width="2.5" stroke-dasharray="14 10"/>
        <g transform="translate(960, 470) scale(${pulse.toFixed(3)})">
          <circle cx="0" cy="0" r="58" fill="${C.nearSoft}" stroke="${C.near}" stroke-width="3"/>
          <polygon points="-14,-22 -14,22 26,0" fill="${C.near}"/>
        </g>
        <text x="960" y="610" font-family="${FONT}" font-size="40" font-weight="700" fill="${C.ink}" text-anchor="middle">
          Your Live Demo Recording
        </text>
        <text x="960" y="665" font-family="${FONT}" font-size="24" fill="${C.inkSoft}" text-anchor="middle">
          Drop video/input/live-demo.mov and re-run with --skip-coded
        </text>
      </g>
    `;
    return canvas(inner, phase(t, 0, 0.3), fadeOut);
  },
};

/**
 * SCENE 2B (8s): MIT Rephotography / Projective Geometry equations appear,
 * then physically tumble & fall apart with gravity -> witty pivot into the visual explanation.
 */
export const scene2bMathDrop: SceneSpec = {
  id: '02b-math-drop',
  title: 'MIT Math Drop',
  durationSec: 7.2,
  renderFrame: (t, dur) => {
    const FONT_SERIF = "'Georgia', 'Times New Roman', serif";

    const introP = easeOutCubic(phase(t, 0.15, 0.65));

    // Synced directly to 02b-math-drop.wav:
    // 0.38s-3.13s: "It's grounded in real MIT projective geometry."
    // 3.60s-5.29s: "Actually, we're not going to bore you with the math."
    // 5.58s-6.70s: "Let's just see how it works."
    const pieces = [
      {
        id: 'eq1',
        x: 960,
        y: 300,
        w: 680,
        h: 94,
        appearAt: 0.3,
        dropAt: 3.12,
        vx: -160,
        rotSpeed: -32,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="40" font-style="italic" fill="${C.ink}" text-anchor="middle">h(Z)  =  f · H / Z</text>`,
      },
      {
        id: 'eq2',
        x: 960,
        y: 430,
        w: 980,
        h: 102,
        appearAt: 0.65,
        dropAt: 3.22,
        vx: 180,
        rotSpeed: 28,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="38" font-style="italic" fill="${C.ink}" text-anchor="middle">S<tspan font-size="24" dy="8">near</tspan><tspan dy="-8"> = (f′/f) · Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">/(Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">+ΔZ)   ,   S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8"> = (f′/f) · Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">/(Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">+ΔZ)</tspan></text>`,
      },
      {
        id: 'eq3',
        x: 960,
        y: 572,
        w: 1060,
        h: 106,
        appearAt: 1.0,
        dropAt: 3.32,
        vx: -135,
        rotSpeed: -24,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="38" font-style="italic" fill="${C.accent}" text-anchor="middle">ln(S<tspan font-size="24" dy="8">near</tspan><tspan dy="-8"> / S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8">)  =  ln((Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">+ΔZ)/Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">) − ln((Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">+ΔZ)/Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">)</tspan></text>`,
      },
      {
        id: 'eq4',
        x: 960,
        y: 710,
        w: 760,
        h: 94,
        appearAt: 1.35,
        dropAt: 3.42,
        vx: 150,
        rotSpeed: 36,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="38" font-style="italic" fill="${C.ink}" text-anchor="middle">ΔZ = 0  ⇔  S<tspan font-size="24" dy="8">near</tspan><tspan dy="-8">/S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8"> = 1   ·   f′/f = √(S</tspan><tspan font-size="24" dy="8">near</tspan><tspan dy="-8">·S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8">)</tspan></text>`,
      },
    ];

    // Header also tilts & drops right at 3.05s
    const headerDropT = Math.max(0, t - 3.05);
    const headerShake = t > 2.88 && t < 3.05 ? Math.sin((t - 2.88) * 95) * 5 : 0;
    const headerDy = 0.5 * 2100 * headerDropT * headerDropT;
    const headerRot = headerDropT * 20;
    const headerOp = introP * (1 - clamp(headerDropT / 0.85));

    const piecesSvg = pieces
      .map((p) => {
        const app = easeOutCubic(phase(t, p.appearAt, 0.5));
        const preShake =
          t > p.dropAt - 0.18 && t < p.dropAt
            ? Math.sin((t - (p.dropAt - 0.18)) * 100) * 6
            : 0;
        const dt = Math.max(0, t - p.dropAt);
        const dx = p.vx * dt + preShake;
        const dy = lerp(24, 0, app) + 0.5 * 2400 * dt * dt;
        const rot = p.rotSpeed * dt + (preShake > 0 ? preShake * 0.2 : 0);
        const op = app * (1 - clamp((dt - 0.35) / 0.45));

        if (op <= 0.01) return '';
        return `<g transform="translate(${(p.x + dx).toFixed(1)}, ${(p.y + dy).toFixed(1)}) rotate(${rot.toFixed(2)})" opacity="${op.toFixed(3)}" filter="url(#softShadow)">
          <rect x="${-p.w / 2}" y="${-p.h / 2}" width="${p.w}" height="${p.h}" rx="18" fill="${C.surface}" stroke="${C.border}" stroke-width="2"/>
          ${p.html}
        </g>`;
      })
      .join('\n');

    // Synced exactly to the spoken sentences:
    // 3.60s: "Actually, we're not going to bore you with the math."
    // 5.55s: "Let's just see how it works."
    const punch1 = easeOutCubic(phase(t, 3.6, 0.55));
    const punch2 = easeOutCubic(phase(t, 5.5, 0.55));
    const fadeOut = 1 - phase(t, dur - 0.4, 0.4);

    const inner = `
      <!-- Grounded research header (also falls away) -->
      <g transform="translate(${(960 + headerShake).toFixed(1)}, ${(148 + headerDy).toFixed(1)}) rotate(${headerRot.toFixed(2)})" opacity="${headerOp.toFixed(3)}">
        <rect x="-310" y="-26" width="620" height="52" rx="26" fill="${C.surfaceAlt}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="0" y="7" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">
          Projective Geometry · MIT Computational Rephotography
        </text>
      </g>

      ${piecesSvg}

      <!-- Clean witty pivot after math falls off-screen -->
      <g transform="translate(960, 495)">
        <text x="0" y="${lerp(28, 0, punch1).toFixed(1)}" font-family="${FONT}" font-size="56" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-1.2" opacity="${punch1.toFixed(3)}">
          We're not going to bore you with the math.
        </text>
        <text x="0" y="${(82 + lerp(24, 0, punch2)).toFixed(1)}" font-family="${FONT}" font-size="44" font-weight="600" fill="${C.near}" text-anchor="middle" letter-spacing="-0.8" opacity="${punch2.toFixed(3)}">
          Let's just see how it works.
        </text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.3), fadeOut);
  },
};

/**
 * SCENE 3 (12s): Pure Animated Perspective Physics
 * Top: Top-down camera gliding along a track while lens FOV narrows/widens.
 * Bottom: Synchronized live viewfinder showing the far tower growing/shrinking behind the near sign!
 */
export const scene3Physics: SceneSpec = {
  id: '03-physics',
  title: 'Perspective Physics',
  durationSec: 12,
  renderFrame: (t, dur) => {
    const headP = easeOutCubic(phase(t, 0.2, 0.8));

    // Smooth camera motion: starts aligned (0) -> backs up & zooms in (1) -> glides back into perfect alignment (0)
    const backUp = easeInOutCubic(phase(t, 1.4, 3.6));
    const glideIn = easeInOutCubic(phase(t, 6.4, 3.6));
    const shift = clamp(backUp - glideIn, 0, 1);

    const aligned = t > 9.6 ? easeOutCubic(phase(t, 9.6, 0.9)) : 0;

    // Top-down camera coordinates
    const camX = lerp(420, 210, shift);
    const camY = 395;
    const halfFovRad = (lerp(24, 15.5, shift) * Math.PI) / 180;
    const rayLen = 840;
    const rayTopY = camY - Math.tan(halfFovRad) * rayLen;
    const rayBotY = camY + Math.tan(halfFovRad) * rayLen;

    const coneColor = aligned > 0.4 ? C.ok : shift > 0.25 ? C.far : C.near;

    // Short evolving caption (max 4 words!)
    let caption = 'Zoom scales both.';
    let captionColor = C.ink;
    if (t >= 3.0 && t < 9.5) {
      caption = 'Stepping shifts depth.';
      captionColor = C.far;
    } else if (t >= 9.5) {
      caption = 'Perspective aligned.';
      captionColor = C.ok;
    }

    const fadeOut = 1 - phase(t, dur - 0.5, 0.5);

    const inner = `
      <!-- Minimal headline -->
      <g opacity="${headP.toFixed(3)}">
        <text x="960" y="118" font-family="${FONT}" font-size="52" font-weight="700" fill="${captionColor}" text-anchor="middle" letter-spacing="-1">
          ${esc(caption)}
        </text>
      </g>

      <!-- LEFT CARD: Top-Down Camera Track -->
      <g filter="url(#cardShadow)">
        <rect x="90" y="185" width="960" height="710" rx="28" fill="${C.surface}" stroke="${C.border}" stroke-width="2"/>
      </g>
      <clipPath id="phys-clip">
        <rect x="92" y="187" width="956" height="706" rx="26"/>
      </clipPath>

      <!-- Track rail -->
      <line x1="170" y1="${camY}" x2="990" y2="${camY}" stroke="${C.borderStrong}" stroke-width="3" stroke-dasharray="10 10"/>

      <!-- Clipped FOV Cone -->
      <g clip-path="url(#phys-clip)">
        <polygon points="${camX.toFixed(1)},${camY} ${(camX + rayLen).toFixed(1)},${rayTopY.toFixed(1)} ${(camX + rayLen).toFixed(1)},${rayBotY.toFixed(1)}" fill="${coneColor}" fill-opacity="0.11"/>
        <line x1="${camX.toFixed(1)}" y1="${camY}" x2="${(camX + rayLen).toFixed(1)}" y2="${rayTopY.toFixed(1)}" stroke="${coneColor}" stroke-width="3"/>
        <line x1="${camX.toFixed(1)}" y1="${camY}" x2="${(camX + rayLen).toFixed(1)}" y2="${rayBotY.toFixed(1)}" stroke="${coneColor}" stroke-width="3"/>
      </g>

      <!-- Target spot ring -->
      <circle cx="420" cy="${camY}" r="36" fill="none" stroke="${C.ok}" stroke-width="2.5" stroke-dasharray="6 6" opacity="0.7"/>
      <text x="420" y="${camY + 64}" font-family="${FONT}" font-size="18" font-weight="600" fill="${C.ok}" text-anchor="middle">Target spot</text>

      <!-- Animated Camera Body -->
      <g transform="translate(${camX.toFixed(1)}, ${camY})" filter="url(#softShadow)">
        <rect x="-28" y="-34" width="56" height="68" rx="14" fill="${C.ink}"/>
        <polygon points="28,-16 46,-26 46,26 28,16" fill="${coneColor}"/>
        <circle cx="0" cy="0" r="11" fill="${coneColor}"/>
      </g>

      <!-- Near Landmark Top-Down -->
      <g transform="translate(650, ${camY})">
        <rect x="-12" y="-74" width="24" height="148" rx="12" fill="${C.near}"/>
        <text x="0" y="-96" font-family="${FONT}" font-size="20" font-weight="700" fill="${C.near}" text-anchor="middle">Near</text>
      </g>

      <!-- Far Landmark Top-Down -->
      <g transform="translate(910, ${camY})">
        <rect x="-15" y="-128" width="30" height="256" rx="14" fill="${C.far}"/>
        <text x="0" y="-150" font-family="${FONT}" font-size="20" font-weight="700" fill="${C.far}" text-anchor="middle">Far</text>
      </g>

      <!-- Live Zoom vs Distance Indicator at bottom of Left Card -->
      <g transform="translate(150, 795)">
        <text x="0" y="0" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.inkSoft}">Lens zoom</text>
        <rect x="130" y="-16" width="240" height="14" rx="7" fill="${C.border}"/>
        <rect x="130" y="-16" width="${Math.round(lerp(80, 210, shift))}" height="14" rx="7" fill="${coneColor}"/>

        <text x="430" y="0" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.inkSoft}">Distance</text>
        <rect x="540" y="-16" width="240" height="14" rx="7" fill="${C.border}"/>
        <rect x="540" y="-16" width="${Math.round(lerp(95, 225, shift))}" height="14" rx="7" fill="${C.ink}"/>
      </g>

      <!-- RIGHT CARD: Synchronized Live Viewfinder Preview -->
      ${renderCleanScene({
        clipId: 'phys-view',
        x: 1110,
        y: 235,
        w: 720,
        h: 460,
        depthShift: shift,
        walkPhase: 0.2,
        nearBox: 1,
        farBox: 1,
        alignedGlow: aligned,
      })}

      <text x="1470" y="752" font-family="${FONT}" font-size="24" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">
        What your lens sees
      </text>

      <!-- Alignment checkmark badge -->
      <g transform="translate(1470, 825) scale(${easeOutBack(aligned).toFixed(3)})" opacity="${aligned.toFixed(3)}">
        <rect x="-150" y="-32" width="300" height="64" rx="32" fill="${C.okSoft}" stroke="${C.ok}" stroke-width="2.5"/>
        <text x="0" y="9" font-family="${FONT}" font-size="24" font-weight="700" fill="${C.ok}" text-anchor="middle">✓  Hold there.</text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.4), fadeOut);
  },
};

/**
 * SCENE 4 (12s): Gemini 4 Vision + Gemini Audio Coaching (visual flow, zero clutter)
 */
export const scene4GeminiFlow: SceneSpec = {
  id: '04-gemini-flow',
  title: 'Gemini Vision & Audio',
  durationSec: 14,
  renderFrame: (t, dur) => {
    const headP = easeOutCubic(phase(t, 0.2, 0.8));
    const scan1 = phase(t, 0.8, 2.2);
    const scan2 = phase(t, 1.4, 2.2);
    const lockP = phase(t, 2.8, 1.0);
    const ignoreP = phase(t, 3.4, 0.9);
    const walk = phase(t, 0.5, 5.5);

    // Animated connecting beams to solver pill
    const flowP = easeOutCubic(phase(t, 4.8, 1.2));
    const voiceP = easeOutCubic(phase(t, 6.4, 1.1));
    const stackP = easeOutCubic(phase(t, 8.2, 1.0));

    // Organic animated soundwave bars
    const waveBars = Array.from({ length: 24 }, (_, i) => {
      const env = Math.sin((i / 23) * Math.PI);
      const amp = 10 + 38 * env * (0.4 + 0.6 * Math.abs(Math.sin(t * 7.5 + i * 0.55)));
      const bx = -188 + i * 16;
      return `<rect x="${bx}" y="${(-amp / 2).toFixed(1)}" width="7" height="${amp.toFixed(1)}" rx="3.5" fill="${C.near}"/>`;
    }).join('');

    const fadeOut = 1 - phase(t, dur - 0.5, 0.5);

    const inner = `
      <g opacity="${headP.toFixed(3)}">
        <text x="960" y="110" font-family="${FONT}" font-size="50" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-1">
          Powered by Gemini 4 &amp; Gemini Audio
        </text>
      </g>

      <!-- Top: Scanning Reference & Trial -->
      ${renderCleanScene({
        clipId: 'flow-ref',
        x: 160,
        y: 168,
        w: 640,
        h: 408,
        depthShift: 0,
        walkPhase: 0.1,
        nearBox: lockP,
        farBox: lockP,
        scanX: t < 3.1 ? scan1 : -1,
      })}

      ${renderCleanScene({
        clipId: 'flow-trial',
        x: 1120,
        y: 168,
        w: 640,
        h: 408,
        depthShift: 0.85,
        walkPhase: walk,
        nearBox: lockP,
        farBox: lockP,
        ignorePerson: ignoreP,
        scanX: t >= 1.2 && t < 3.7 ? scan2 : -1,
      })}

      <!-- Center Gemini 4 Badge connecting the two frames -->
      <g transform="translate(960, 372) scale(${easeOutBack(phase(t, 2.2, 0.8)).toFixed(3)})" filter="url(#softShadow)">
        <rect x="-118" y="-44" width="236" height="88" rx="44" fill="${C.ink}"/>
        <circle cx="-78" cy="0" r="9" fill="${C.near}"/>
        <text x="12" y="9" font-family="${FONT}" font-size="25" font-weight="700" fill="#ffffff" text-anchor="middle">Gemini 4</text>
      </g>

      <!-- Animated flow lines down to voice coach -->
      <g opacity="${flowP.toFixed(3)}" stroke="${C.borderStrong}" stroke-width="3" fill="none">
        <path d="M 480 576 C 480 655 960 620 960 695"/>
        <path d="M 1440 576 C 1440 655 960 620 960 695"/>
      </g>

      <!-- Animated Voice Coaching Pill (Gemini Audio) -->
      <g transform="translate(960, ${lerp(820, 775, voiceP).toFixed(1)})" opacity="${voiceP.toFixed(3)}" filter="url(#cardShadow)">
        <rect x="-470" y="-78" width="940" height="156" rx="28" fill="${C.bg}" stroke="${C.near}" stroke-width="2.5"/>
        <g transform="translate(-235, 0)">
          ${waveBars}
        </g>
        <text x="-10" y="-12" font-family="${FONT}" font-size="18" font-weight="700" fill="${C.near}" letter-spacing="1.5">GEMINI AUDIO · SINGLISH</text>
        <text x="-10" y="30" font-family="${FONT}" font-size="28" font-weight="700" fill="${C.ink}">"No bro, go a bit to the right lah!"</text>
      </g>

      <!-- Quiet bottom tech pills -->
      <g transform="translate(960, 965)" opacity="${stackP.toFixed(3)}">
        <rect x="-410" y="-26" width="265" height="52" rx="26" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="-277" y="7" font-family="${FONT}" font-size="19" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Gemini 4 Hydrogen</text>

        <rect x="-125" y="-26" width="290" height="52" rx="26" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="20" y="7" font-family="${FONT}" font-size="19" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Gemini 3.8 Flash-Lite TTS</text>

        <rect x="185" y="-26" width="215" height="52" rx="26" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="292" y="7" font-family="${FONT}" font-size="19" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Google Cloud Run</text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.4), fadeOut);
  },
};

/**
 * SCENE 4A (10s): Real Web App Static Photo Comparison (Google Singapore Tree + Signpost)
 * Embeds the actual public/sample/reference.jpg and trial.jpg photos and animates
 * what Gemini 4 Hydrogen inspects (Near Signpost + Far Tree) + correspondence links + guidance pill.
 */
export function buildWebAppStaticScene(refDataUri: string, trialDataUri: string): SceneSpec {
  return {
    id: '04a-webapp-static',
    title: 'Web App Static Photo Check',
    durationSec: 10,
    renderFrame: (t, dur) => {
      const headP = easeOutCubic(phase(t, 0.15, 0.7));
      const photosP = easeOutCubic(phase(t, 0.35, 0.75));
      const scanP = phase(t, 1.1, 2.2);
      const nearLock = phase(t, 2.8, 0.9);
      const farLock = phase(t, 3.6, 0.9);
      const linkP = easeOutCubic(phase(t, 4.6, 0.9));
      const cueP = easeOutCubic(phase(t, 5.6, 0.8));
      const fadeOut = 1 - phase(t, dur - 0.45, 0.45);

      const pw = 510;
      const ph = 680;
      const rx = 250;
      const tx = 1160;
      const py = 188;

      // Exact anchor boxes in 510x680 photo coordinates:
      // Near: Google Signpost | Far: Christmas Tree
      const refNear = { x: rx + 332, y: py + 226, w: 168, h: 350 };
      const triNear = { x: tx + 284, y: py + 210, w: 168, h: 362 };
      const refFar = { x: rx + 118, y: py + 118, w: 232, h: 454 };
      const triFar = { x: tx + 54, y: py + 98, w: 256, h: 478 };

      const inner = `
        <g opacity="${headP.toFixed(3)}">
          <text x="960" y="102" font-family="${FONT}" font-size="48" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-1">
            Also on the Web: Static Photo Analysis
          </text>
          <text x="960" y="146" font-family="${FONT}" font-size="24" fill="${C.inkSoft}" text-anchor="middle">
            Upload any two photos — Gemini 4 Hydrogen locks onto rigid depth anchors.
          </text>
        </g>

        <!-- Reference Photo Card (left) -->
        <g opacity="${photosP.toFixed(3)}" filter="url(#cardShadow)">
          <rect x="${rx - 8}" y="${py - 8}" width="${pw + 16}" height="${ph + 16}" rx="26" fill="${C.bg}" stroke="${C.border}" stroke-width="2"/>
          <clipPath id="web-ref-clip">
            <rect x="${rx}" y="${py}" width="${pw}" height="${ph}" rx="20"/>
          </clipPath>
          <g clip-path="url(#web-ref-clip)">
            <image href="${refDataUri}" x="${rx}" y="${py}" width="${pw}" height="${ph}" preserveAspectRatio="xMidYMid slice"/>
            ${
              t >= 1.1 && t <= 3.3
                ? `<g opacity="${(Math.sin(scanP * Math.PI) * 0.9).toFixed(3)}">
                    <rect x="${(rx + scanP * pw - 28).toFixed(1)}" y="${py}" width="28" height="${ph}" fill="${C.near}" opacity="0.22"/>
                    <line x1="${(rx + scanP * pw).toFixed(1)}" y1="${py}" x2="${(rx + scanP * pw).toFixed(1)}" y2="${py + ph}" stroke="${C.near}" stroke-width="3.5"/>
                  </g>`
                : ''
            }
          </g>
          <rect x="${rx + 16}" y="${py + 16}" width="154" height="36" rx="18" fill="${C.ink}" fill-opacity="0.78"/>
          <text x="${rx + 93}" y="${py + 40}" font-family="${FONT}" font-size="16" font-weight="700" fill="#ffffff" text-anchor="middle">REFERENCE</text>
        </g>

        <!-- Trial Photo Card (right) -->
        <g opacity="${photosP.toFixed(3)}" filter="url(#cardShadow)">
          <rect x="${tx - 8}" y="${py - 8}" width="${pw + 16}" height="${ph + 16}" rx="26" fill="${C.bg}" stroke="${C.border}" stroke-width="2"/>
          <clipPath id="web-tri-clip">
            <rect x="${tx}" y="${py}" width="${pw}" height="${ph}" rx="20"/>
          </clipPath>
          <g clip-path="url(#web-tri-clip)">
            <image href="${trialDataUri}" x="${tx}" y="${py}" width="${pw}" height="${ph}" preserveAspectRatio="xMidYMid slice"/>
            ${
              t >= 1.3 && t <= 3.5
                ? `<g opacity="${(Math.sin(phase(t, 1.3, 2.2) * Math.PI) * 0.9).toFixed(3)}">
                    <rect x="${(tx + phase(t, 1.3, 2.2) * pw - 28).toFixed(1)}" y="${py}" width="28" height="${ph}" fill="${C.near}" opacity="0.22"/>
                    <line x1="${(tx + phase(t, 1.3, 2.2) * pw).toFixed(1)}" y1="${py}" x2="${(tx + phase(t, 1.3, 2.2) * pw).toFixed(1)}" y2="${py + ph}" stroke="${C.near}" stroke-width="3.5"/>
                  </g>`
                : ''
            }
          </g>
          <rect x="${tx + 16}" y="${py + 16}" width="154" height="36" rx="18" fill="${C.ink}" fill-opacity="0.78"/>
          <text x="${tx + 93}" y="${py + 40}" font-family="${FONT}" font-size="16" font-weight="700" fill="#ffffff" text-anchor="middle">TRIAL SHOT</text>
        </g>

        <!-- Animated Bounding Boxes (Far Tree = Amber, Near Signpost = Cyan) -->
        ${cornerBox(refFar.x, refFar.y, refFar.w, refFar.h, C.far, farLock, 5)}
        ${cornerBox(triFar.x, triFar.y, triFar.w, triFar.h, C.far, farLock, 5)}
        ${cornerBox(refNear.x, refNear.y, refNear.w, refNear.h, C.near, nearLock, 5)}
        ${cornerBox(triNear.x, triNear.y, triNear.w, triNear.h, C.near, nearLock, 5)}

        <!-- Center Anchor Legend + Animated Correspondence Links -->
        <g opacity="${linkP.toFixed(3)}">
          <path d="M ${refNear.x + refNear.w} ${refNear.y + 110} C 920 ${refNear.y + 90} 1000 ${triNear.y + 90} ${triNear.x} ${triNear.y + 110}" stroke="${C.near}" stroke-width="3" stroke-dasharray="9 7" fill="none"/>
          <path d="M ${refFar.x + refFar.w} ${refFar.y + 60} C 900 ${refFar.y + 30} 1020 ${triFar.y + 30} ${triFar.x} ${triFar.y + 60}" stroke="${C.far}" stroke-width="3" stroke-dasharray="9 7" fill="none"/>

          <!-- Center Chips -->
          <rect x="815" y="420" width="290" height="58" rx="29" fill="${C.bg}" stroke="${C.near}" stroke-width="2" filter="url(#softShadow)"/>
          <circle cx="848" cy="449" r="9" fill="${C.near}"/>
          <text x="974" y="456" font-family="${FONT}" font-size="20" font-weight="700" fill="${C.ink}" text-anchor="middle">Near · Signpost</text>

          <rect x="815" y="504" width="290" height="58" rx="29" fill="${C.bg}" stroke="${C.far}" stroke-width="2" filter="url(#softShadow)"/>
          <circle cx="848" cy="533" r="9" fill="${C.far}"/>
          <text x="974" y="540" font-family="${FONT}" font-size="20" font-weight="700" fill="${C.ink}" text-anchor="middle">Far · Holiday Tree</text>
        </g>

        <!-- Bottom Guidance Pill -->
        <g transform="translate(960, ${lerp(1005, 954, cueP).toFixed(1)})" opacity="${cueP.toFixed(3)}" filter="url(#softShadow)">
          <rect x="-380" y="-38" width="760" height="76" rx="38" fill="${C.ink}"/>
          <circle cx="-336" cy="0" r="10" fill="${C.near}"/>
          <text x="12" y="9" font-family="${FONT}" font-size="25" font-weight="600" fill="#ffffff" text-anchor="middle">
            "Take one small step back, then aim slightly right."
          </text>
        </g>
      `;

      return canvas(inner, phase(t, 0, 0.35), fadeOut);
    },
  };
}

/**
 * SCENE 4B (12s): Real-World Use Cases
 * Hero animated card: Couple on a trip nailing the exact photo she wanted!
 * Secondary animated cards: Business & Real Estate, Environmental Science, Film & Architecture.
 */
export const scene4bUseCases: SceneSpec = {
  id: '04b-use-cases',
  title: 'Use Cases',
  durationSec: 12,
  renderFrame: (t, dur) => {
    const headP = easeOutCubic(phase(t, 0.15, 0.75));
    const heroP = easeOutCubic(phase(t, 0.5, 0.9));

    // Boyfriend steps into the exact spot (t: 1.4 -> 3.6) -> viewfinder locks & heart pops!
    const stepP = easeInOutCubic(phase(t, 1.4, 2.2));
    const bfX = lerp(195, 290, stepP);
    const snapP = easeOutBack(phase(t, 3.7, 0.8));
    const flashOp = t > 3.7 && t < 4.1 ? Math.sin(((t - 3.7) / 0.4) * Math.PI) * 0.65 : 0;

    // 3 secondary use-case cards slide in staggered
    const c1P = easeOutCubic(phase(t, 4.8, 0.8));
    const c2P = easeOutCubic(phase(t, 6.2, 0.8));
    const c3P = easeOutCubic(phase(t, 7.6, 0.8));

    // Subtle continuous motion inside secondary icons
    const scanSweep = (t * 0.7) % 1;
    const barPulse = 0.5 + 0.5 * Math.sin(t * 2.5);

    const fadeOut = 1 - phase(t, dur - 0.45, 0.45);

    const inner = `
      <g opacity="${headP.toFixed(3)}">
        <text x="960" y="114" font-family="${FONT}" font-size="52" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-1">
          Built for trips — and far beyond.
        </text>
      </g>

      <!-- HERO LEFT CARD: Couple on Vacation -->
      <g transform="translate(100, ${(180 + lerp(36, 0, heroP)).toFixed(1)})" opacity="${heroP.toFixed(3)}" filter="url(#cardShadow)">
        <rect x="0" y="0" width="900" height="780" rx="28" fill="${C.bg}" stroke="${C.border}" stroke-width="2"/>

        <!-- Animated Vacation Illustration -->
        <clipPath id="trip-clip">
          <rect x="24" y="24" width="852" height="530" rx="20"/>
        </clipPath>
        <g clip-path="url(#trip-clip)">
          <!-- Warm sunset/daylight coastal sky -->
          <rect x="24" y="24" width="852" height="360" fill="url(#skyGrad)"/>
          <circle cx="720" cy="128" r="46" fill="#fde68a" opacity="0.85"/>
          <!-- Scenic landmark arch in background -->
          <g transform="translate(560, 384)">
            <rect x="-110" y="-210" width="220" height="210" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="3"/>
            <path d="M -56 0 L -56 -110 A 56 56 0 0 1 56 -110 L 56 0 Z" fill="#e0f2fe" stroke="#94a3b8" stroke-width="2.5"/>
            <rect x="-122" y="-222" width="244" height="20" rx="6" fill="${C.far}"/>
          </g>
          <!-- Promenade floor -->
          <rect x="24" y="384" width="852" height="170" fill="url(#groundGrad)"/>
          <line x1="24" y1="384" x2="876" y2="384" stroke="#cbd5e1" stroke-width="2"/>

          <!-- Boyfriend stepping forward with phone -->
          <g transform="translate(${bfX.toFixed(1)}, 420)">
            <circle cx="0" cy="-94" r="22" fill="#334155"/>
            <rect x="-22" y="-66" width="44" height="76" rx="16" fill="#0f172a"/>
            <!-- Raised arm holding phone -->
            <path d="M 16 -46 L 60 -62" stroke="#0f172a" stroke-width="14" stroke-linecap="round"/>
            <rect x="58" y="-88" width="16" height="36" rx="4" fill="${C.near}" stroke="#0f172a" stroke-width="2.5"/>
            <!-- Legs -->
            <line x1="-8" y1="10" x2="-16" y2="86" stroke="#334155" stroke-width="13" stroke-linecap="round"/>
            <line x1="8" y1="10" x2="18" y2="86" stroke="#334155" stroke-width="13" stroke-linecap="round"/>
          </g>

          <!-- Animated step arrow under boyfriend -->
          ${
            stepP < 0.92
              ? `<g opacity="${(1 - stepP).toFixed(3)}">
                  <path d="M 180 518 L 285 518" stroke="${C.near}" stroke-width="4" stroke-dasharray="8 6"/>
                  <polygon points="285,510 302,518 285,526" fill="${C.near}"/>
                </g>`
              : ''
          }

          <!-- Girlfriend posing happily in front of landmark -->
          <g transform="translate(650, 424)">
            <circle cx="0" cy="-90" r="21" fill="#fb7185"/>
            <path d="M -22 -64 L 22 -64 L 30 16 L -30 16 Z" fill="#f43f5e" rx="10"/>
            <!-- Happy raised hand pose -->
            <path d="M -18 -54 L -48 -88" stroke="#fb7185" stroke-width="11" stroke-linecap="round"/>
            <path d="M 18 -54 L 44 -20" stroke="#fb7185" stroke-width="11" stroke-linecap="round"/>
            <line x1="-9" y1="16" x2="-12" y2="84" stroke="#334155" stroke-width="11" stroke-linecap="round"/>
            <line x1="9" y1="16" x2="14" y2="84" stroke="#334155" stroke-width="11" stroke-linecap="round"/>
          </g>

          <!-- Viewfinder corners snapping around girlfriend + arch -->
          ${cornerBox(435, 148, 325, 368, snapP > 0.3 ? C.ok : C.near, phase(t, 2.2, 1.2), 5)}

          <!-- Camera shutter flash -->
          ${flashOp > 0.01 ? `<rect x="24" y="24" width="852" height="530" fill="#ffffff" opacity="${flashOp.toFixed(3)}"/>` : ''}

          <!-- "Perfect shot" badge + heart -->
          <g transform="translate(600, 108) scale(${clamp(snapP, 0, 1.15).toFixed(3)})" opacity="${clamp(snapP, 0, 1).toFixed(3)}">
            <rect x="-132" y="-28" width="264" height="56" rx="28" fill="${C.ok}"/>
            <text x="0" y="9" font-family="${FONT}" font-size="23" font-weight="700" fill="#ffffff" text-anchor="middle">✓  Perfect shot</text>
          </g>
        </g>

        <!-- Hero Card Caption -->
        <rect x="36" y="590" width="196" height="36" rx="18" fill="${C.nearSoft}"/>
        <text x="134" y="615" font-family="${FONT}" font-size="16" font-weight="700" fill="${C.near}" text-anchor="middle" letter-spacing="1">MAIN USE CASE</text>
        <text x="36" y="676" font-family="${FONT}" font-size="40" font-weight="700" fill="${C.ink}">Travel &amp; Couples</text>
        <text x="36" y="726" font-family="${FONT}" font-size="25" fill="${C.inkSoft}">Finally take the exact photo she actually wanted.</text>
      </g>

      <!-- RIGHT COLUMN: 3 Secondary Use Cases -->
      <!-- Card 1: Business & Real Estate -->
      <g transform="translate(${(1050 + lerp(50, 0, c1P)).toFixed(1)}, 180)" opacity="${c1P.toFixed(3)}" filter="url(#softShadow)">
        <rect x="0" y="0" width="770" height="236" rx="24" fill="${C.surface}" stroke="${C.border}" stroke-width="2"/>
        <!-- Animated Building Icon -->
        <rect x="32" y="36" width="164" height="164" rx="18" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
        <rect x="64" y="72" width="100" height="106" rx="6" fill="#e2e8f0" stroke="${C.ink}" stroke-width="3"/>
        <rect x="82" y="92" width="24" height="24" rx="3" fill="${C.near}"/>
        <rect x="122" y="92" width="24" height="24" rx="3" fill="${C.near}"/>
        <rect x="100" y="138" width="28" height="40" rx="3" fill="${C.ink}"/>
        <line x1="48" y1="${(50 + scanSweep * 136).toFixed(1)}" x2="180" y2="${(50 + scanSweep * 136).toFixed(1)}" stroke="${C.near}" stroke-width="2.5" opacity="0.7"/>

        <text x="232" y="98" font-family="${FONT}" font-size="32" font-weight="700" fill="${C.ink}">Business &amp; Real Estate</text>
        <text x="232" y="146" font-family="${FONT}" font-size="23" fill="${C.inkSoft}">Consistent before-and-after property</text>
        <text x="232" y="180" font-family="${FONT}" font-size="23" fill="${C.inkSoft}">and storefront listings.</text>
      </g>

      <!-- Card 2: Science & Environment -->
      <g transform="translate(${(1050 + lerp(50, 0, c2P)).toFixed(1)}, 452)" opacity="${c2P.toFixed(3)}" filter="url(#softShadow)">
        <rect x="0" y="0" width="770" height="236" rx="24" fill="${C.surface}" stroke="${C.border}" stroke-width="2"/>
        <!-- Animated Glacier/Science Repeat Photography Icon -->
        <rect x="32" y="36" width="164" height="164" rx="18" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
        <polygon points="50,174 100,82 146,174" fill="#cbd5e1"/>
        <polygon points="94,174 136,104 180,174" fill="#94a3b8"/>
        <rect x="54" y="54" width="${Math.round(52 + 62 * barPulse)}" height="10" rx="5" fill="${C.ok}"/>
        <rect x="54" y="70" width="84" height="10" rx="5" fill="${C.far}" opacity="0.75"/>

        <text x="232" y="98" font-family="${FONT}" font-size="32" font-weight="700" fill="${C.ink}">Science &amp; Field Research</text>
        <text x="232" y="146" font-family="${FONT}" font-size="23" fill="${C.inkSoft}">Exact repeat photography for glaciers,</text>
        <text x="232" y="180" font-family="${FONT}" font-size="23" fill="${C.inkSoft}">forests, and urban change.</text>
      </g>

      <!-- Card 3: Film & Architecture -->
      <g transform="translate(${(1050 + lerp(50, 0, c3P)).toFixed(1)}, 724)" opacity="${c3P.toFixed(3)}" filter="url(#softShadow)">
        <rect x="0" y="0" width="770" height="236" rx="24" fill="${C.surface}" stroke="${C.border}" stroke-width="2"/>
        <!-- Animated Viewfinder Frame Icon -->
        <rect x="32" y="36" width="164" height="164" rx="18" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
        ${cornerBox(60, 68, 108, 100, C.far, 1, 4)}
        <circle cx="114" cy="118" r="${(14 + 4 * barPulse).toFixed(1)}" fill="none" stroke="${C.ink}" stroke-width="3"/>
        <circle cx="114" cy="118" r="4" fill="${C.near}"/>

        <text x="232" y="98" font-family="${FONT}" font-size="32" font-weight="700" fill="${C.ink}">Film &amp; Architecture</text>
        <text x="232" y="146" font-family="${FONT}" font-size="23" fill="${C.inkSoft}">Match reference camera framing</text>
        <text x="232" y="180" font-family="${FONT}" font-size="23" fill="${C.inkSoft}">across shoots, days, and lenses.</text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.35), fadeOut);
  },
};

/**
 * SCENE 5 (9.5s): Crisp White Apple-Style Outro (long enough for full narration + fade)
 */
export const scene5Outro: SceneSpec = {
  id: '05-outro',
  title: 'Outro',
  durationSec: 9.5,
  renderFrame: (t, dur) => {
    const dotP = easeOutBack(phase(t, 0.2, 0.7));
    const titleP = easeOutCubic(phase(t, 0.5, 0.8));
    const subP = easeOutCubic(phase(t, 1.1, 0.8));
    const urlP = easeOutCubic(phase(t, 1.8, 0.9));

    const inner = `
      <g transform="translate(960, 425)">
        <!-- Unified Brand Lockup: cyan dot tightly locked left of Parallax -->
        <g transform="scale(1.12)">
          <g transform="translate(-194, -33) scale(${dotP.toFixed(3)})">
            <circle cx="0" cy="0" r="18" fill="${C.near}"/>
            <circle cx="0" cy="0" r="30" fill="${C.near}" opacity="0.18"/>
          </g>
          <text x="-152" y="0" font-family="${FONT}" font-size="96" font-weight="700" fill="${C.ink}" text-anchor="start" letter-spacing="-2.5" opacity="${titleP.toFixed(3)}">
            Parallax
          </text>
        </g>

        <text x="0" y="74" font-family="${FONT}" font-size="34" font-weight="500" fill="${C.inkSoft}" text-anchor="middle" opacity="${subP.toFixed(3)}">
          Stand in the right spot. Nail the shot.
        </text>
      </g>

      <g transform="translate(960, ${lerp(650, 610, urlP).toFixed(1)})" opacity="${urlP.toFixed(3)}" filter="url(#softShadow)">
        <rect x="-410" y="-40" width="820" height="80" rx="40" fill="${C.surface}" stroke="${C.borderStrong}" stroke-width="2"/>
        <text x="0" y="10" font-family="${FONT}" font-size="26" font-weight="600" fill="${C.accent}" text-anchor="middle">
          parallax-153264101156.asia-southeast1.run.app
        </text>
      </g>

      <g transform="translate(960, ${lerp(760, 728, urlP).toFixed(1)})" opacity="${urlP.toFixed(3)}">
        <rect x="-345" y="-28" width="320" height="56" rx="28" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <circle cx="-305" cy="0" r="7" fill="${C.near}"/>
        <text x="-175" y="7" font-family="${FONT}" font-size="21" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Web App · Cloud Run</text>

        <rect x="25" y="-28" width="320" height="56" rx="28" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <circle cx="65" cy="0" r="7" fill="${C.ink}"/>
        <text x="195" y="7" font-family="${FONT}" font-size="21" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Native iOS App · Swift</text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.4), 1);
  },
};
