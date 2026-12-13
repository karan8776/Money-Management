/**
 * Talks to AI models from any provider through their HTTP APIs (no SDKs, nothing bundled per vendor).
 * Three API styles cover almost every provider:
 *  - Google Gemini (generateContent), which has a free tier,
 *  - Anthropic Claude (Messages API),
 *  - OpenAI-compatible chat completions: OpenAI, OpenRouter (free models), Groq (free tier), Mistral,
 *    DeepSeek, Together, a self-hosted Ollama / LM Studio behind https, and so on.
 * The model is free text, so a newly released model works without an app update.
 */

export type ApiStyle = 'gemini' | 'anthropic' | 'openai';
export type ProviderId = 'gemini' | 'openrouter' | 'groq' | 'anthropic' | 'openai' | 'custom';

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  style: ApiStyle;
  /** Fixed API address; for 'custom' the person types it. */
  baseUrl: string;
  /** Has a free tier or free models. */
  free: boolean;
  /** Suggested model; people can type or pick any other. Empty = pick one from the list. */
  defaultModel: string;
  /** Where to get an API key. */
  keyHelp: string;
  /** A key is needed (a local server may not need one). */
  needsKey: boolean;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    style: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    free: true,
    defaultModel: 'gemini-flash-latest',
    keyHelp: 'Free key: aistudio.google.com → Get API key. The free tier allows a few requests a minute, plenty for statements.',
    needsKey: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    style: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    free: true,
    defaultModel: '',
    keyHelp: 'Key: openrouter.ai → Keys. Models ending in “:free” cost nothing; tap “Choose model” to see them.',
    needsKey: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    style: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    free: true,
    defaultModel: '',
    keyHelp: 'Free key: console.groq.com → API Keys. Fast open models with a free tier.',
    needsKey: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    style: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    free: false,
    defaultModel: 'claude-opus-5-5',
    keyHelp: 'Key: platform.claude.com → API keys. Paid per use: reading one statement layout costs about a rupee or two.',
    needsKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    style: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    free: false,
    defaultModel: '',
    keyHelp: 'Key: platform.openai.com → API keys. Paid per use.',
    needsKey: true,
  },
  {
    id: 'custom',
    label: 'Other (OpenAI-compatible)',
    style: 'openai',
    baseUrl: '',
    free: false,
    defaultModel: '',
    keyHelp: 'Any service with an OpenAI-style /chat/completions API: Mistral, DeepSeek, Together, or your own Ollama / LM Studio over https.',
    needsKey: false,
  },
];

export const preset = (id: ProviderId): ProviderPreset => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

export interface AiConfig {
  provider: ProviderId;
  model: string;
  /** Only for 'custom'. */
  baseUrl?: string;
}

export interface ModelInfo {
  id: string;
  name?: string;
  /** Costs nothing to use (free model or free tier). */
  free: boolean;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** Worth trying again (maybe with less at once): a timeout, a dropped connection, a busy or rate-limited service, a garbled reply. */
    readonly retryable = false,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...args) => fetch(...args);
/** For tests. */
export function setFetch(f: Fetch): void {
  fetchImpl = f;
}

const TIMEOUT_MS = 90_000;
const GEMINI_QUICK_THINKING = 512;

function baseUrlOf(config: AiConfig): string {
  const p = preset(config.provider);
  const url = (config.provider === 'custom' ? config.baseUrl ?? '' : p.baseUrl).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) throw new AiError('Enter the API address, e.g. https://api.mistral.ai/v1');
  return url;
}

const geminiModel = (m: string) => m.trim().replace(/^models\//, '');

async function request(url: string, init: RequestInit & { timeoutMs?: number }): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (controller.signal.aborted) throw new AiError('The AI service took too long to answer. Try again.', undefined, true);
    throw new AiError(`Could not reach the AI service. Check the internet connection. (${e instanceof Error ? e.message : String(e)})`, undefined, true);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) throw new AiError(friendlyError(res.status, body, text), res.status, res.status === 429 || res.status >= 500);
  return body;
}

function friendlyError(status: number, body: unknown, text: string): string {
  const detail = errorMessage(body) ?? text.slice(0, 200);
  if (status === 401 || status === 403) return `The API key was not accepted. ${detail}`.trim();
  if (status === 429) return 'Too many requests for now (free tiers allow a few a minute). Wait a minute and try again.';
  if (status === 404) return `Model not found. Pick another model in Settings → AI assistant. ${detail}`.trim();
  if (status === 402) return `This model needs credit on your account. Pick a free model. ${detail}`.trim();
  if (status === 503 || status === 529) return 'The AI service is busy right now. Try again in a minute.';
  return `AI service error ${status}: ${detail}`;
}

function errorMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const err = (body as { error?: unknown }).error;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') return (err as { message: string }).message;
  const msg = (body as { message?: unknown }).message;
  return typeof msg === 'string' ? msg : null;
}

export interface CompletionRequest {
  system: string;
  prompt: string;
  /** Ask for a JSON reply where the API supports it. */
  json?: boolean;
  maxTokens?: number;
  /** Keep the model's hidden "thinking" short (Gemini), so a long list doesn't run past the time limit. */
  quick?: boolean;
  timeoutMs?: number;
}

/** Sends one prompt and returns the model's text reply. */
export async function complete(config: AiConfig, apiKey: string | null, req: CompletionRequest): Promise<string> {
  const p = preset(config.provider);
  const model = config.model.trim();
  if (!model) throw new AiError('Choose a model in Settings → AI assistant.');
  if (p.needsKey && !apiKey) throw new AiError(`Add your ${p.label} API key in Settings → AI assistant.`);
  const base = baseUrlOf(config);
  const maxTokens = req.maxTokens ?? 8000;

  if (p.style === 'gemini') {
    const send = (thinking: boolean) =>
      request(`${base}/models/${encodeURIComponent(geminiModel(model))}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey ?? '' },
        timeoutMs: req.timeoutMs,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          generationConfig: {
            maxOutputTokens: maxTokens,
            ...(req.json ? { responseMimeType: 'application/json' } : {}),
            // The smallest budget every Gemini thinking model accepts; models that don't think refuse the setting.
            ...(thinking ? { thinkingConfig: { thinkingBudget: GEMINI_QUICK_THINKING } } : {}),
          },
        }),
      });
    let raw: unknown;
    try {
      raw = await send(!!req.quick);
    } catch (e) {
      if (!(req.quick && e instanceof AiError && e.status === 400 && /think/i.test(e.message))) throw e;
      raw = await send(false);
    }
    const body = raw as GeminiResponse;
    const candidate = body?.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).filter((x) => !x.thought && typeof x.text === 'string').map((x) => x.text).join('');
    if (!text) throw new AiError(body?.promptFeedback?.blockReason ? `The model declined: ${body.promptFeedback.blockReason}` : 'The model gave an empty answer. Try again or pick another model.', undefined, true);
    return text;
  }

  if (p.style === 'anthropic') {
    const body = (await request(`${base}/messages`, {
      method: 'POST',
      timeoutMs: req.timeoutMs,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey ?? '',
        'anthropic-version': '2023-06-01',
        // Needed by the web preview (a browser); ignored by the phone app.
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system: req.system, messages: [{ role: 'user', content: req.prompt }] }),
    })) as AnthropicResponse;
    if (body?.stop_reason === 'refusal') throw new AiError('The model declined this request. Try another model.');
    const text = (body?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    if (!text) throw new AiError('The model gave an empty answer. Try again or pick another model.', undefined, true);
    return text;
  }

  const body = (await request(`${base}/chat/completions`, {
    method: 'POST',
    timeoutMs: req.timeoutMs,
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.prompt },
      ],
    }),
  })) as OpenAiResponse;
  const content = body?.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c.text ?? '').join('') : '';
  if (!text) throw new AiError('The model gave an empty answer. Try again or pick another model.', undefined, true);
  return text;
}

/** Models the key can use, free ones first. */
export async function listModels(config: AiConfig, apiKey: string | null): Promise<ModelInfo[]> {
  const p = preset(config.provider);
  if (p.needsKey && !apiKey) throw new AiError(`Add your ${p.label} API key first.`);
  const base = baseUrlOf(config);
  let models: ModelInfo[];

  if (p.style === 'gemini') {
    const body = (await request(`${base}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey ?? '' }, timeoutMs: 20_000 })) as {
      models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[];
    };
    models = (body?.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && !/embedding|aqa|imagen|veo|tts|image|audio|live/i.test(m.name))
      .map((m) => ({ id: geminiModel(m.name), name: m.displayName, free: true }));
  } else if (p.style === 'anthropic') {
    const body = (await request(`${base}/models?limit=100`, {
      headers: { 'x-api-key': apiKey ?? '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      timeoutMs: 20_000,
    })) as { data?: { id: string; display_name?: string }[] };
    models = (body?.data ?? []).map((m) => ({ id: m.id, name: m.display_name, free: false }));
  } else {
    const body = (await request(`${base}/models`, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {}, timeoutMs: 20_000 })) as {
      data?: { id: string; name?: string; pricing?: { prompt?: string; completion?: string } }[];
    };
    models = (body?.data ?? [])
      .filter((m) => !/embed|whisper|tts|dall-e|image|moderation|audio|transcribe|guard/i.test(m.id))
      .map((m) => ({
        id: m.id,
        name: m.name,
        free:
          m.id.endsWith(':free') ||
          (m.pricing ? Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0 : p.id === 'groq'),
      }));
  }
  return models.sort((a, b) => Number(b.free) - Number(a.free) || a.id.localeCompare(b.id));
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
}
interface AnthropicResponse {
  stop_reason?: string;
  content?: { type: string; text?: string }[];
}
interface OpenAiResponse {
  choices?: { message?: { content?: string | { type: string; text?: string }[] } }[];
}
