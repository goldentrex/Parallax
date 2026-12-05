export type GeminiBackend = 'enterprise' | 'developer';

export interface ServerConfig {
  port: number;
  backend: GeminiBackend;
  gcpProject: string;
  gcpLocation: string;
  gcpFallbackLocation: string;
  apiKey?: string;
  visionModel: string;
  liveVisionModel: string;
  visionFallbackModels: string[];
  ttsModel: string;
  ttsFallbackModel: string;
  maxUploadBytes: number;
  maxNormalizedDimension: number;
  compareTimeoutMs: number;
  liveCompareTimeoutMs: number;
  ttsTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const apiKey = env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim() || undefined;
  const explicitBackend = env.GEMINI_BACKEND?.trim().toLowerCase();

  let backend: GeminiBackend;
  if (explicitBackend === 'developer') {
    backend = 'developer';
  } else if (explicitBackend === 'enterprise') {
    backend = 'enterprise';
  } else if (
    apiKey &&
    env.GOOGLE_GENAI_USE_ENTERPRISE !== 'true' &&
    env.GOOGLE_GENAI_USE_VERTEXAI !== 'true'
  ) {
    backend = 'developer';
  } else {
    backend = 'enterprise';
  }

  return {
    port: Number(env.PORT) || 8080,
    backend,
    gcpProject: env.GOOGLE_CLOUD_PROJECT?.trim() || 'gdp-event-agj4xm',
    gcpLocation: env.GOOGLE_CLOUD_LOCATION?.trim() || 'global',
    gcpFallbackLocation: env.GOOGLE_CLOUD_FALLBACK_LOCATION?.trim() || 'us-central1',
    apiKey,
    visionModel: env.GEMINI_VISION_MODEL?.trim() || 'gemini-4-hydrogen',
    liveVisionModel: env.GEMINI_LIVE_VISION_MODEL?.trim() || 'gemini-3.8-flash',
    visionFallbackModels: env.GEMINI_VISION_FALLBACK_MODELS
      ? env.GEMINI_VISION_FALLBACK_MODELS.split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      : ['gemini-3.8-flash', 'gemini-3.5-flash'],
    ttsModel: env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-lite-tts',
    ttsFallbackModel: env.GEMINI_TTS_FALLBACK_MODEL?.trim() || 'gemini-3.8-flash-tts',
    maxUploadBytes: Number(env.MAX_UPLOAD_BYTES) || 10 * 1024 * 1024,
    maxNormalizedDimension: Number(env.MAX_NORMALIZED_DIMENSION) || 1600,
    compareTimeoutMs: Number(env.COMPARE_TIMEOUT_MS) || 45_000,
    liveCompareTimeoutMs: Number(env.LIVE_COMPARE_TIMEOUT_MS) || 12_000,
    ttsTimeoutMs: Number(env.TTS_TIMEOUT_MS) || 20_000,
  };
}
