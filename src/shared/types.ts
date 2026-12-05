import type { QualitativeGeometryResult } from './geometry.js';

export interface NormalizedBox {
  /** Top edge normalized to [0, 1000] in orientation-normalized image space */
  ymin: number;
  /** Left edge normalized to [0, 1000] in orientation-normalized image space */
  xmin: number;
  /** Bottom edge normalized to [0, 1000] in orientation-normalized image space */
  ymax: number;
  /** Right edge normalized to [0, 1000] in orientation-normalized image space */
  xmax: number;
}

export interface LandmarkCorrespondence {
  label: string;
  referenceBox: NormalizedBox;
  trialBox: NormalizedBox;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface CompareSuccessResponse {
  ok: true;
  matched: boolean;
  explanation: string;
  model: string;
  backend: 'enterprise' | 'developer';
  referenceImage: ImageDimensions;
  trialImage: ImageDimensions;
  nearLandmark: LandmarkCorrespondence | null;
  farLandmark: LandmarkCorrespondence | null;
  guidance?: QualitativeGeometryResult;
  validationNotes?: string[];
}

export interface SampleScenarioInfo {
  id: 'stepped-back' | 'too-close' | 'aligned';
  label: string;
  shortLabel: string;
  description: string;
  referenceUrl: string;
  trialUrl: string;
}

export interface SamplePairInfo {
  ok: true;
  source: 'venue' | 'builtin';
  scenarioId?: string;
  label: string;
  description: string;
  referenceUrl: string;
  trialUrl: string;
  scenarios?: SampleScenarioInfo[];
}

export interface ApiErrorResponse {
  ok: false;
  code:
    | 'INVALID_UPLOAD'
    | 'UNSUPPORTED_MEDIA'
    | 'FILE_TOO_LARGE'
    | 'GEMINI_UNAVAILABLE'
    | 'GEMINI_TIMEOUT'
    | 'UNUSABLE_RESULT'
    | 'RATE_LIMITED';
  message: string;
  retryable: boolean;
}

export type CompareResponse = CompareSuccessResponse | ApiErrorResponse;

export interface TtsSmokeResponse {
  ok: boolean;
  phrase: string;
  backend: 'enterprise' | 'developer';
  modelRequested: string;
  modelUsed: string | null;
  mimeType: string | null;
  byteLength: number;
  riffValid: boolean;
  latencyMs: number;
  fallbackAttempted: boolean;
  primaryError?: string;
  error?: string;
}
