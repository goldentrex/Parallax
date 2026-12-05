import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { SamplePairInfo, SampleScenarioInfo } from '../shared/types.js';

export type SampleSlot = 'reference' | 'trial';
export type SampleScenarioId = 'stepped-back' | 'too-close' | 'aligned';

const VENUE_SAMPLE_CANDIDATE_DIRS = [
  path.resolve(process.cwd(), 'public/sample'),
  path.resolve(process.cwd(), 'dist/public/sample'),
];

const BUILTIN_SCENARIOS: Record<SampleScenarioId, SampleScenarioInfo> = {
  'stepped-back': {
    id: 'stepped-back',
    label: 'Parallax Plaza — Stepped Back & Zoomed In',
    shortLabel: 'Stepped back',
    description:
      'Stepped-back and zoomed-in trial shot with rigid foreground cafe sign, distant clock tower, and a person changing pose.',
    referenceUrl: '/api/sample/reference?scenario=stepped-back',
    trialUrl: '/api/sample/trial?scenario=stepped-back',
  },
  'too-close': {
    id: 'too-close',
    label: 'Parallax Plaza — Too Close & Too Wide',
    shortLabel: 'Too close',
    description:
      'Stepped-closer and zoomed-out trial shot where the foreground cafe sign grows while the distant clock tower stays steady.',
    referenceUrl: '/api/sample/reference?scenario=too-close',
    trialUrl: '/api/sample/trial?scenario=too-close',
  },
  aligned: {
    id: 'aligned',
    label: 'Parallax Plaza — Matched Viewpoint',
    shortLabel: 'Aligned',
    description:
      'Matched camera position and zoom with rigid foreground and background landmarks aligned while the person changes pose.',
    referenceUrl: '/api/sample/reference?scenario=aligned',
    trialUrl: '/api/sample/trial?scenario=aligned',
  },
};

export function resolveSampleScenario(raw?: string): SampleScenarioId {
  if (raw === 'too-close' || raw === 'aligned' || raw === 'stepped-back') {
    return raw;
  }
  return 'stepped-back';
}

const builtinCache = new Map<SampleScenarioId, { reference: Buffer; trial: Buffer }>();

function buildFallbackParallaxSvg(
  variant: SampleSlot,
  scenario: SampleScenarioId = 'stepped-back'
): string {
  const isTrial = variant === 'trial';
  let signTransform = 'translate(140, 430) scale(1.0)';
  let towerTransform = 'translate(715, 135) scale(1.0)';
  let personArmPath = 'M 555 520 L 495 435 M 605 520 L 650 605';

  if (isTrial) {
    if (scenario === 'stepped-back') {
      // Stepped back + zoomed in: foreground cafe sign ~0.95x, background clock tower ~1.18x
      signTransform = 'translate(155, 445) scale(0.95)';
      towerTransform = 'translate(665, 95) scale(1.18)';
      personArmPath = 'M 555 520 L 515 610 M 605 520 L 645 610';
    } else if (scenario === 'too-close') {
      // Too close + zoomed out: foreground cafe sign ~1.22x, background clock tower ~0.96x
      signTransform = 'translate(112, 392) scale(1.22)';
      towerTransform = 'translate(722, 148) scale(0.96)';
      personArmPath = 'M 555 520 L 500 585 M 605 520 L 660 445';
    } else {
      // Aligned: both near and far landmarks stay ~1.00x in place while person poses differently
      signTransform = 'translate(141, 431) scale(1.0)';
      towerTransform = 'translate(714, 135) scale(1.0)';
      personArmPath = 'M 555 520 L 490 430 M 605 520 L 670 430';
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#cbe4f9"/>
        <stop offset="100%" stop-color="#eef6fc"/>
      </linearGradient>
      <linearGradient id="plaza" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#c9bfae"/>
        <stop offset="100%" stop-color="#9e927f"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="1200" height="500" fill="url(#sky)"/>
    <rect x="0" y="475" width="1200" height="30" fill="#8b8172"/>
    <rect x="0" y="500" width="1200" height="400" fill="url(#plaza)"/>
    <line x1="0" y1="590" x2="1200" y2="590" stroke="#8a7f6d" stroke-width="2"/>
    <line x1="0" y1="700" x2="1200" y2="700" stroke="#8a7f6d" stroke-width="2"/>
    <line x1="0" y1="820" x2="1200" y2="820" stroke="#8a7f6d" stroke-width="2"/>
    <g transform="${towerTransform}">
      <rect x="0" y="0" width="220" height="340" rx="6" fill="#d8cbb8" stroke="#5c5346" stroke-width="4"/>
      <polygon points="-12,0 110,-65 232,0" fill="#8c3b2b" stroke="#4a2018" stroke-width="4"/>
      <circle cx="110" cy="85" r="46" fill="#fffdf7" stroke="#3a332a" stroke-width="6"/>
      <circle cx="110" cy="85" r="5" fill="#222"/>
      <line x1="110" y1="85" x2="110" y2="52" stroke="#222" stroke-width="5" stroke-linecap="round"/>
      <line x1="110" y1="85" x2="138" y2="85" stroke="#222" stroke-width="5" stroke-linecap="round"/>
      <path d="M 55 340 L 55 215 A 55 55 0 0 1 165 215 L 165 340 Z" fill="#3b352e" stroke="#5c5346" stroke-width="4"/>
      <rect x="30" y="150" width="160" height="24" fill="#6b5e4c"/>
      <text x="110" y="167" font-family="Georgia, serif" font-size="14" font-weight="bold" fill="#f7f2e7" text-anchor="middle">OLD TOWN HALL</text>
    </g>
    <g>
      <circle cx="580" cy="455" r="34" fill="#e0ac8b" stroke="#333" stroke-width="3"/>
      <rect x="545" y="492" width="70" height="135" rx="16" fill="#2b6cb0" stroke="#1a365d" stroke-width="3"/>
      <path d="${personArmPath}" stroke="#2b6cb0" stroke-width="18" stroke-linecap="round"/>
      <line x1="562" y1="627" x2="552" y2="760" stroke="#2d3748" stroke-width="20" stroke-linecap="round"/>
      <line x1="598" y1="627" x2="608" y2="760" stroke="#2d3748" stroke-width="20" stroke-linecap="round"/>
    </g>
    <g transform="${signTransform}">
      <line x1="25" y1="15" x2="5" y2="365" stroke="#4a2e16" stroke-width="14" stroke-linecap="round"/>
      <line x1="195" y1="15" x2="215" y2="365" stroke="#4a2e16" stroke-width="14" stroke-linecap="round"/>
      <rect x="18" y="28" width="184" height="275" rx="8" fill="#1e293b" stroke="#7c4a21" stroke-width="10"/>
      <rect x="34" y="46" width="152" height="52" rx="4" fill="#dc2626"/>
      <text x="110" y="80" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#ffffff" text-anchor="middle">CAFE LUNA</text>
      <text x="110" y="138" font-family="Arial, sans-serif" font-size="20" font-weight="bold" fill="#fde68a" text-anchor="middle">ESPRESSO</text>
      <text x="110" y="172" font-family="Arial, sans-serif" font-size="18" fill="#e2e8f0" text-anchor="middle">PASTRIES</text>
      <path d="M 75 205 L 145 205 L 136 258 L 84 258 Z" fill="#f8fafc"/>
      <path d="M 145 215 A 14 14 0 0 1 145 245" fill="none" stroke="#f8fafc" stroke-width="6"/>
      <rect x="68" y="262" width="84" height="8" rx="4" fill="#cbd5e1"/>
    </g>
  </svg>`;
}

const VENUE_TRIAL_FILES: Record<SampleScenarioId, string> = {
  'stepped-back': 'trial.jpg',
  'too-close': 'trial-too-close.jpg',
  aligned: 'trial-aligned.jpg',
};

const VENUE_SCENARIOS: Record<SampleScenarioId, SampleScenarioInfo> = {
  'stepped-back': {
    id: 'stepped-back',
    label: 'Google Lobby — Stepped Back (31mm vs 24mm)',
    shortLabel: 'Stepped back',
    description: '24mm reference vs. 31mm stepped-back shot.',
    referenceUrl: '/api/sample/reference?scenario=stepped-back',
    trialUrl: '/api/sample/trial?scenario=stepped-back',
  },
  'too-close': {
    id: 'too-close',
    label: 'Google Lobby — Zoomed In (31mm vs 24mm)',
    shortLabel: 'Too close',
    description: '24mm reference vs. tighter 31mm shot.',
    referenceUrl: '/api/sample/reference?scenario=too-close',
    trialUrl: '/api/sample/trial?scenario=too-close',
  },
  aligned: {
    id: 'aligned',
    label: 'Google Lobby — Aligned (24mm vs 24mm)',
    shortLabel: 'Aligned',
    description: 'Matched 24mm reference & trial pair.',
    referenceUrl: '/api/sample/reference?scenario=aligned',
    trialUrl: '/api/sample/trial?scenario=aligned',
  },
};

async function findVenueSampleFile(
  slot: SampleSlot,
  scenarioId: SampleScenarioId
): Promise<string | null> {
  const filename =
    slot === 'reference' ? 'reference.jpg' : VENUE_TRIAL_FILES[scenarioId];
  for (const dir of VENUE_SAMPLE_CANDIDATE_DIRS) {
    const candidate = path.join(dir, filename);
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // keep checking
    }
  }
  return null;
}

export async function getSamplePairInfo(
  rawScenario?: string
): Promise<SamplePairInfo> {
  const scenarioId = resolveSampleScenario(rawScenario);
  const venueRef = await findVenueSampleFile('reference', scenarioId);
  const venueTrial = await findVenueSampleFile('trial', scenarioId);

  if (venueRef && venueTrial) {
    const chosen = VENUE_SCENARIOS[scenarioId];
    return {
      ok: true,
      source: 'venue',
      scenarioId,
      label: chosen.label,
      description: chosen.description,
      referenceUrl: rawScenario ? chosen.referenceUrl : '/api/sample/reference',
      trialUrl: rawScenario ? chosen.trialUrl : '/api/sample/trial',
      scenarios: Object.values(VENUE_SCENARIOS),
    };
  }

  const chosen = BUILTIN_SCENARIOS[scenarioId];
  return {
    ok: true,
    source: 'builtin',
    scenarioId,
    label: chosen.label,
    description: chosen.description,
    referenceUrl: rawScenario ? chosen.referenceUrl : '/api/sample/reference',
    trialUrl: rawScenario ? chosen.trialUrl : '/api/sample/trial',
    scenarios: Object.values(BUILTIN_SCENARIOS),
  };
}

export async function getSampleImageBuffer(
  slot: SampleSlot,
  rawScenario?: string
): Promise<Buffer> {
  const scenarioId = resolveSampleScenario(rawScenario);
  const venueFile = await findVenueSampleFile(slot, scenarioId);
  if (venueFile) {
    return fs.readFile(venueFile);
  }

  let cached = builtinCache.get(scenarioId);
  if (!cached) {
    const [reference, trial] = await Promise.all([
      sharp(Buffer.from(buildFallbackParallaxSvg('reference', scenarioId)))
        .jpeg({ quality: 90 })
        .toBuffer(),
      sharp(Buffer.from(buildFallbackParallaxSvg('trial', scenarioId)))
        .jpeg({ quality: 90 })
        .toBuffer(),
    ]);
    cached = { reference, trial };
    builtinCache.set(scenarioId, cached);
  }

  return cached[slot];
}
