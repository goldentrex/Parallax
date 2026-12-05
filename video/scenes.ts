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

    // Phase B (3.0..4.2s): Header glides smoothly upward to make room for the animated split-screen
    const lift = easeInOutCubic(phase(t, 2.9, 1.1));
    const headerY = lerp(470, 128, lift);
    const titleSize = lerp(96, 54, lift);
    const subSize = lerp(34, 24, lift);

    // Phase C (3.8..12s): Side-by-side animated scenes appear; right shot smoothly drifts into wrong perspective
    const cardsP = easeOutCubic(phase(t, 3.6, 1.0));
    const drift = easeInOutCubic(phase(t, 4.8, 3.2));
    const walk = phase(t, 3.8, 8.2);
    const boxesP = phase(t, 7.6, 1.0);
    const cueP = easeOutCubic(phase(t, 8.8, 0.9));

    const fadeOut = 1 - phase(t, dur - 0.5, 0.5);

    const inner = `
      <!-- Animated Brand Lockup -->
      <g transform="translate(960, ${headerY.toFixed(1)})">
        <g transform="translate(-210, ${(-titleSize * 0.34).toFixed(1)}) scale(${dotScale.toFixed(3)})">
          <circle cx="0" cy="0" r="${lerp(18, 12, lift).toFixed(1)}" fill="${C.near}"/>
          <circle cx="0" cy="0" r="${lerp(30, 20, lift).toFixed(1)}" fill="${C.near}" opacity="0.18"/>
        </g>
        <text x="16" y="0" font-family="${FONT}" font-size="${titleSize.toFixed(1)}" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-2" opacity="${wordP.toFixed(3)}">
          Parallax
        </text>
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
  durationSec: 8,
  renderFrame: (t, dur) => {
    const FONT_SERIF = "'Georgia', 'Times New Roman', serif";

    const introP = easeOutCubic(phase(t, 0.15, 0.7));

    // Drop physics starts staggered around t = 3.1s..3.5s
    const pieces = [
      {
        id: 'eq1',
        x: 960,
        y: 300,
        w: 680,
        h: 94,
        appearAt: 0.35,
        dropAt: 3.15,
        vx: -140,
        rotSpeed: -28,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="40" font-style="italic" fill="${C.ink}" text-anchor="middle">h(Z)  =  f · H / Z</text>`,
      },
      {
        id: 'eq2',
        x: 960,
        y: 430,
        w: 980,
        h: 102,
        appearAt: 0.75,
        dropAt: 3.30,
        vx: 165,
        rotSpeed: 24,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="38" font-style="italic" fill="${C.ink}" text-anchor="middle">S<tspan font-size="24" dy="8">near</tspan><tspan dy="-8"> = (f′/f) · Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">/(Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">+ΔZ)   ,   S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8"> = (f′/f) · Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">/(Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">+ΔZ)</tspan></text>`,
      },
      {
        id: 'eq3',
        x: 960,
        y: 572,
        w: 1060,
        h: 106,
        appearAt: 1.15,
        dropAt: 3.45,
        vx: -115,
        rotSpeed: -19,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="38" font-style="italic" fill="${C.accent}" text-anchor="middle">ln(S<tspan font-size="24" dy="8">near</tspan><tspan dy="-8"> / S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8">)  =  ln((Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">+ΔZ)/Z</tspan><tspan font-size="24" dy="8">f</tspan><tspan dy="-8">) − ln((Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">+ΔZ)/Z</tspan><tspan font-size="24" dy="8">n</tspan><tspan dy="-8">)</tspan></text>`,
      },
      {
        id: 'eq4',
        x: 960,
        y: 710,
        w: 760,
        h: 94,
        appearAt: 1.55,
        dropAt: 3.60,
        vx: 130,
        rotSpeed: 32,
        html: `<text x="0" y="10" font-family="${FONT_SERIF}" font-size="38" font-style="italic" fill="${C.ink}" text-anchor="middle">ΔZ = 0  ⇔  S<tspan font-size="24" dy="8">near</tspan><tspan dy="-8">/S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8"> = 1   ·   f′/f = √(S</tspan><tspan font-size="24" dy="8">near</tspan><tspan dy="-8">·S</tspan><tspan font-size="24" dy="8">far</tspan><tspan dy="-8">)</tspan></text>`,
      },
    ];

    // Header also tilts & drops at t = 3.05s
    const headerDropT = Math.max(0, t - 3.05);
    const headerShake = t > 2.85 && t < 3.05 ? Math.sin((t - 2.85) * 90) * 5 : 0;
    const headerDy = 0.5 * 1400 * headerDropT * headerDropT;
    const headerRot = headerDropT * 18;
    const headerOp = introP * (1 - clamp(headerDropT / 1.1));

    const piecesSvg = pieces
      .map((p) => {
        const app = easeOutCubic(phase(t, p.appearAt, 0.55));
        const preShake =
          t > p.dropAt - 0.22 && t < p.dropAt
            ? Math.sin((t - (p.dropAt - 0.22)) * 95) * 6
            : 0;
        const dt = Math.max(0, t - p.dropAt);
        const dx = p.vx * dt + preShake;
        const dy = lerp(24, 0, app) + 0.5 * 1650 * dt * dt;
        const rot = p.rotSpeed * dt + (preShake > 0 ? preShake * 0.2 : 0);
        const op = app * (1 - clamp((dt - 0.55) / 0.65));

        if (op <= 0.01) return '';
        return `<g transform="translate(${(p.x + dx).toFixed(1)}, ${(p.y + dy).toFixed(1)}) rotate(${rot.toFixed(2)})" opacity="${op.toFixed(3)}" filter="url(#softShadow)">
          <rect x="${-p.w / 2}" y="${-p.h / 2}" width="${p.w}" height="${p.h}" rx="18" fill="${C.surface}" stroke="${C.border}" stroke-width="2"/>
          ${p.html}
        </g>`;
      })
      .join('\n');

    // Witty reveal once the equations collapse
    const punch1 = easeOutCubic(phase(t, 4.45, 0.75));
    const punch2 = easeOutCubic(phase(t, 5.45, 0.75));
    const fadeOut = 1 - phase(t, dur - 0.45, 0.45);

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
  durationSec: 12,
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
        <text x="-10" y="-12" font-family="${FONT}" font-size="18" font-weight="700" fill="${C.near}" letter-spacing="1.5">GEMINI AUDIO</text>
        <text x="-10" y="30" font-family="${FONT}" font-size="30" font-weight="700" fill="${C.ink}">"Step closer, then zoom out."</text>
      </g>

      <!-- Quiet bottom tech pills -->
      <g transform="translate(960, 965)" opacity="${stackP.toFixed(3)}">
        <rect x="-350" y="-26" width="210" height="52" rx="26" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="-245" y="7" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Gemini 4 Vision</text>

        <rect x="-105" y="-26" width="210" height="52" rx="26" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="0" y="7" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Gemini 3.8 TTS</text>

        <rect x="140" y="-26" width="210" height="52" rx="26" fill="${C.surface}" stroke="${C.border}" stroke-width="1.5"/>
        <text x="245" y="7" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.inkSoft}" text-anchor="middle">Cloud Run</text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.4), fadeOut);
  },
};

/**
 * SCENE 5 (7s): Crisp White Apple-Style Outro
 */
export const scene5Outro: SceneSpec = {
  id: '05-outro',
  title: 'Outro',
  durationSec: 7,
  renderFrame: (t, dur) => {
    const dotP = easeOutBack(phase(t, 0.2, 0.7));
    const titleP = easeOutCubic(phase(t, 0.5, 0.8));
    const subP = easeOutCubic(phase(t, 1.1, 0.8));
    const urlP = easeOutCubic(phase(t, 1.8, 0.9));

    const inner = `
      <g transform="translate(960, 410)">
        <g transform="translate(0, -110) scale(${dotP.toFixed(3)})">
          <circle cx="0" cy="0" r="22" fill="${C.near}"/>
          <circle cx="0" cy="0" r="38" fill="${C.near}" opacity="0.16"/>
        </g>

        <text x="0" y="0" font-family="${FONT}" font-size="110" font-weight="700" fill="${C.ink}" text-anchor="middle" letter-spacing="-3" opacity="${titleP.toFixed(3)}">
          Parallax
        </text>

        <text x="0" y="68" font-family="${FONT}" font-size="34" font-weight="500" fill="${C.inkSoft}" text-anchor="middle" opacity="${subP.toFixed(3)}">
          Stand in the right spot. Nail the shot.
        </text>
      </g>

      <g transform="translate(960, ${lerp(660, 625, urlP).toFixed(1)})" opacity="${urlP.toFixed(3)}" filter="url(#softShadow)">
        <rect x="-410" y="-40" width="820" height="80" rx="40" fill="${C.surface}" stroke="${C.borderStrong}" stroke-width="2"/>
        <text x="0" y="10" font-family="${FONT}" font-size="26" font-weight="600" fill="${C.accent}" text-anchor="middle">
          parallax-153264101156.asia-southeast1.run.app
        </text>
      </g>
    `;

    return canvas(inner, phase(t, 0, 0.4), 1);
  },
};
