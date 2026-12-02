import { GeminiServiceError, geminiService } from './gemini-client.ts';
import type { OriginalPhoto } from './project-photos.ts';

/**
 * AI Visual Search uses the single Gemini service shared with Settings and the configurator
 * (same GEMINI_API_KEY, model choice, Free-Tier limits and busy lock). This module only adapts
 * its status and errors to the search API contract.
 */

export function selectGeminiModel(approved: string[], available: { name?: string; supportedActions?: string[] }[]) {
  return approved.find(name => available.some(model =>
    model.name?.replace(/^models\//, '') === name && model.supportedActions?.includes('generateContent'),
  ));
}

export function geminiStatus() {
  const status = geminiService.getStatus();
  return {
    enabled: status.configured,
    requestsToday: status.requestsToday,
    appDailyLimit: status.dailyLimit,
    providerRemaining: null,
  };
}

const searchErrorCode: Partial<Record<GeminiServiceError['code'], string>> = {
  missing_api_key: 'gemini_disabled',
  daily_limit_reached: 'gemini_daily_limit',
  quota_exceeded: 'gemini_quota',
  busy: 'gemini_busy',
  model_unavailable: 'gemini_model_unavailable',
  paid_model_blocked: 'gemini_model_unavailable',
};

export async function describeWithGemini(photo: OriginalPhoto, requestSignal: AbortSignal): Promise<string[]> {
  try {
    return await geminiService.describeSearchTraits(
      { name: photo.metadata.name, mimeType: photo.metadata.type, bytes: photo.bytes },
      requestSignal,
    );
  } catch (error) {
    const code = error instanceof GeminiServiceError ? searchErrorCode[error.code] : undefined;
    throw new Error(code ?? 'gemini_failed');
  }
}
