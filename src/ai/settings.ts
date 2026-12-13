import type { Store } from '@/db/store';
import { deleteSecret, getSecret, setSecret } from '@/platform/secure';

import { preset, PROVIDERS, type AiConfig, type ProviderId } from './providers';

/**
 * The AI assistant's settings belong to this phone only (not synced): the provider and model in the device
 * settings, the API key in the Android Keystore / iOS Keychain, one key per provider so switching keeps them.
 */

const CONFIG_KEY = 'aiConfig';
const secretName = (provider: ProviderId) => `fmm.ai-key.${provider}`;

export interface AiSettings extends AiConfig {
  enabled: boolean;
  /** The model last used with each provider, so switching back restores it. */
  models?: Partial<Record<ProviderId, string>>;
}

const DEFAULT: AiSettings = { enabled: false, provider: 'gemini', model: preset('gemini').defaultModel };

export function aiSettings(store: Store): AiSettings {
  const raw = store.getDevice(CONFIG_KEY);
  if (!raw) return DEFAULT;
  try {
    const parsed = JSON.parse(raw) as AiSettings;
    return PROVIDERS.some((p) => p.id === parsed.provider) ? { ...DEFAULT, ...parsed } : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** The config to use, or null when the assistant is off. */
export function activeAiConfig(store: Store): AiConfig | null {
  const s = aiSettings(store);
  return s.enabled && s.model.trim() ? { provider: s.provider, model: s.model.trim(), baseUrl: s.baseUrl } : null;
}

export function saveAiSettings(store: Store, next: AiSettings): void {
  const models = { ...next.models, [next.provider]: next.model.trim() };
  store.setDevice(CONFIG_KEY, JSON.stringify({ ...next, model: next.model.trim(), models }));
}

/** Switches provider, restoring the model used with it before (or its suggested one). */
export function withProvider(current: AiSettings, provider: ProviderId): AiSettings {
  const models = { ...current.models, [current.provider]: current.model };
  return { ...current, provider, models, model: models[provider] ?? preset(provider).defaultModel };
}

export const getAiKey = (provider: ProviderId) => getSecret(secretName(provider));
export const setAiKey = (provider: ProviderId, key: string) => setSecret(secretName(provider), key.trim());
export const deleteAiKey = (provider: ProviderId) => deleteSecret(secretName(provider));
