import { GoogleGenAI } from '@google/genai';
import { withLocalDb } from './local-db';
import { createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import type {
  AiProviderConfigView,
  AiProviderType,
  AiTestResult,
  GeminiKeyMode,
  StoredAiConfig,
  UserProfile,
} from './types';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_OPENAI_MODEL = 'deepseek-chat';
const DEFAULT_TIMEOUT_MS = 25000;

export interface ResolvedAiConfig {
  provider_type: AiProviderType;
  enabled: boolean;
  base_url: string | null;
  api_key: string | null;
  model: string;
  timeout_ms: number;
  custom_prompt: string | null;
  source: 'admin_saved' | 'env' | 'none';
  key_mode: GeminiKeyMode;
  updated_at: string | null;
}

export interface AiJsonCallResult<T> {
  data: T;
  provider: AiProviderType;
  model: string;
  latency_ms: number;
}

export interface AiMultimodalPart {
  mimeType: string; // 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'
  dataBase64: string;
}

export function detectGeminiKeyMode(provider: AiProviderType, apiKey: string | null | undefined): GeminiKeyMode {
  if (provider !== 'gemini') return 'custom';
  if (!apiKey) return 'developer_api';
  // Note: AQ.* keys can work on standard Gemini Developer API without Vertex billing
  return 'developer_api';
}

export function maskApiKey(key: string | null | undefined): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`;
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

export function sanitizeErrorMessage(err: unknown, secretKey?: string | null): string {
  let msg = err instanceof Error ? err.message : String(err);
  if (secretKey && secretKey.trim().length >= 6) {
    msg = msg.split(secretKey.trim()).join('[REDACTED_KEY]');
  }
  // 额外清理可能出现在 URL 查询参数中的 key
  msg = msg.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED_KEY]');
  msg = msg.replace(/(AQ\.[A-Za-z0-9._-]{6,})/g, '[REDACTED_KEY]');
  msg = msg.replace(/(AIza[A-Za-z0-9._-]{6,})/g, '[REDACTED_KEY]');
  msg = msg.replace(/(sk-[A-Za-z0-9._-]{8,})/g, '[REDACTED_KEY]');
  return msg.slice(0, 320);
}

function readEnvAiConfig(): ResolvedAiConfig | null {
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || null;
  const genericKey = process.env.AI_PROVIDER_API_KEY?.trim() || null;
  const baseUrl = process.env.AI_PROVIDER_BASE_URL?.trim() || null;
  const envType = process.env.AI_PROVIDER_TYPE?.trim() as AiProviderType | undefined;
  const timeoutRaw = Number(process.env.AI_PROVIDER_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const timeout_ms = Number.isFinite(timeoutRaw) ? Math.min(Math.max(timeoutRaw, 3000), 120000) : DEFAULT_TIMEOUT_MS;

  let provider_type: AiProviderType = 'gemini';
  if (envType === 'gemini' || envType === 'openai_compatible' || envType === 'custom_http') {
    provider_type = envType;
  } else if (!geminiKey && baseUrl && genericKey) {
    provider_type = 'openai_compatible';
  }

  const api_key = provider_type === 'gemini' ? (geminiKey || genericKey) : (genericKey || geminiKey);
  if (!api_key && !baseUrl) {
    return null;
  }

  const model =
    process.env.AI_PROVIDER_MODEL?.trim() ||
    (provider_type === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL);

  return {
    provider_type,
    enabled: true,
    base_url: baseUrl,
    api_key,
    model,
    timeout_ms,
    custom_prompt: process.env.AI_CUSTOM_PROMPT?.trim() || null,
    source: 'env',
    key_mode: detectGeminiKeyMode(provider_type, api_key),
    updated_at: null,
  };
}

export async function getStoredAiConfig(): Promise<ResolvedAiConfig> {
  let saved: StoredAiConfig | null = null;
  if (isSupabaseConfigured()) {
    try {
      const service = createSupabaseServiceClient();
      const { data } = await service
        .from('ai_provider_configs')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();
      if (data) {
        saved = data as StoredAiConfig;
      }
    } catch {
      saved = null;
    }
  } else {
    saved = await withLocalDb((db) => db.ai_provider_config ?? null);
  }

  if (saved) {
    const envFallback = readEnvAiConfig();
    const api_key = saved.api_key?.trim() || envFallback?.api_key || null;
    return {
      provider_type: saved.provider_type,
      enabled: Boolean(saved.enabled),
      base_url: saved.base_url?.trim() || null,
      api_key,
      model: saved.model?.trim() || (saved.provider_type === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL),
      timeout_ms: Math.min(Math.max(Number(saved.timeout_ms) || DEFAULT_TIMEOUT_MS, 3000), 120000),
      custom_prompt: saved.custom_prompt?.trim() || null,
      source: 'admin_saved',
      key_mode: detectGeminiKeyMode(saved.provider_type, api_key),
      updated_at: saved.updated_at ?? null,
    };
  }

  const fromEnv = readEnvAiConfig();
  if (fromEnv) return fromEnv;

  return {
    provider_type: 'gemini',
    enabled: false,
    base_url: null,
    api_key: null,
    model: DEFAULT_GEMINI_MODEL,
    timeout_ms: DEFAULT_TIMEOUT_MS,
    custom_prompt: null,
    source: 'none',
    key_mode: 'developer_api',
    updated_at: null,
  };
}

export async function getPublicAiConfigView(): Promise<AiProviderConfigView> {
  const cfg = await getStoredAiConfig();
  return {
    provider_type: cfg.provider_type,
    enabled: cfg.enabled,
    base_url: cfg.base_url,
    has_api_key: Boolean(cfg.api_key),
    api_key_masked: maskApiKey(cfg.api_key),
    model: cfg.model,
    timeout_ms: cfg.timeout_ms,
    custom_prompt: cfg.custom_prompt,
    source: cfg.source,
    key_mode: cfg.key_mode,
    updated_at: cfg.updated_at,
  };
}

export async function saveAiConfig(
  user: UserProfile,
  input: {
    provider_type: AiProviderType;
    enabled: boolean;
    base_url?: string | null;
    api_key?: string | null;
    clear_api_key?: boolean;
    model: string;
    timeout_ms?: number;
    custom_prompt?: string | null;
  },
): Promise<AiProviderConfigView> {
  const existing = await getStoredAiConfig();
  let nextKey: string | null = existing.source === 'admin_saved' ? existing.api_key : null;
  if (input.clear_api_key) {
    nextKey = null;
  } else if (typeof input.api_key === 'string' && input.api_key.trim().length > 0 && !input.api_key.includes('****')) {
    nextKey = input.api_key.trim();
  } else if (!nextKey && existing.source === 'env' && existing.provider_type === input.provider_type) {
    nextKey = existing.api_key;
  }

  const nowIso = new Date().toISOString();
  const payload: StoredAiConfig = {
    provider_type: input.provider_type,
    enabled: input.enabled,
    base_url: input.base_url?.trim() || null,
    api_key: nextKey,
    model: input.model.trim() || (input.provider_type === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL),
    timeout_ms: Math.min(Math.max(Number(input.timeout_ms) || DEFAULT_TIMEOUT_MS, 3000), 120000),
    custom_prompt: input.custom_prompt?.trim() || null,
    updated_by: user.id,
    updated_at: nowIso,
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { error } = await service.from('ai_provider_configs').upsert({
      id: 'default',
      ...payload,
    });
    if (error) throw new Error(error.message);
  } else {
    await withLocalDb((db) => {
      db.ai_provider_config = payload;
    }, true);
  }

  return getPublicAiConfigView();
}

function stripJsonFences(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  let body = fenceMatch && fenceMatch[1] ? fenceMatch[1].trim() : cleaned;
  const firstBrace = body.indexOf('{');
  const lastBrace = body.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    body = body.slice(firstBrace, lastBrace + 1);
  }
  // 移除不可见控制字符与偶发的尾随逗号
  body = body.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  body = body.replace(/,\s*([}\]])/g, '$1');
  return body;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`AI 请求超时（>${timeoutMs}ms）`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function invokeRawJsonText(
  cfg: ResolvedAiConfig,
  systemPrompt: string,
  userPrompt: string,
  overrideTimeoutMs?: number,
  responseJsonSchema?: Record<string, unknown>,
): Promise<string> {
  const timeoutMs = overrideTimeoutMs ?? cfg.timeout_ms;
  if (!cfg.api_key && cfg.provider_type !== 'custom_http') {
    throw new Error('未配置 API Key');
  }

  if (cfg.provider_type === 'gemini') {
    const apiKey = cfg.api_key!.trim();
    const runGemini = async (vertexai: boolean): Promise<string> => {
      const client = vertexai
        ? new GoogleGenAI({ vertexai: true, apiKey })
        : new GoogleGenAI({ apiKey });
      const callPromise = client.models.generateContent({
        model: cfg.model || DEFAULT_GEMINI_MODEL,
        contents: userPrompt,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          ...(responseJsonSchema ? { responseJsonSchema } : {}),
          temperature: 0.1,
        },
      });
      const resp = await withTimeout(callPromise, timeoutMs);
      const text = resp.text ?? '';
      if (!text.trim()) {
        throw new Error('Gemini 返回内容为空');
      }
      return text;
    };

    try {
      return await runGemini(false);
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err);
      // 仅当 AQ.* Key 在标准 Developer API 明确报鉴权错误时，尝试 Vertex Express 模式兜底
      if (apiKey.startsWith('AQ.') && /401|403|API_KEY_INVALID|UNAUTHENTICATED|PERMISSION_DENIED/i.test(msg)) {
        return await runGemini(true);
      }
      throw err;
    }
  }

  if (cfg.provider_type === 'openai_compatible') {
    const baseUrl = (cfg.base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.api_key}`,
        },
        body: JSON.stringify({
          model: cfg.model || DEFAULT_OPENAI_MODEL,
          response_format: { type: 'json_object' },
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${bodyText.slice(0, 180)}`);
      }
      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content ?? '';
      if (!content.trim()) throw new Error('OpenAI 兼容接口返回内容为空');
      return content;
    } finally {
      clearTimeout(timer);
    }
  }

  // custom_http
  if (!cfg.base_url) {
    throw new Error('自定义 HTTP 接口未填写 Endpoint URL');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.api_key) {
      headers.Authorization = `Bearer ${cfg.api_key}`;
    }
    const resp = await fetch(cfg.base_url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        system_prompt: systemPrompt,
        user_prompt: userPrompt,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${bodyText.slice(0, 180)}`);
    }
    const raw = await resp.text();
    try {
      const parsed = JSON.parse(raw) as { content?: string; text?: string; result?: unknown; data?: unknown };
      if (typeof parsed.content === 'string') return parsed.content;
      if (typeof parsed.text === 'string') return parsed.text;
      if (parsed.result !== undefined) return typeof parsed.result === 'string' ? parsed.result : JSON.stringify(parsed.result);
      if (parsed.data !== undefined) return typeof parsed.data === 'string' ? parsed.data : JSON.stringify(parsed.data);
    } catch {
      // return raw string directly
    }
    return raw;
  } finally {
    clearTimeout(timer);
  }
}

export async function callAiJson<T>(
  systemPrompt: string,
  userPrompt: string,
  opts?: { timeoutMs?: number; retries?: number; responseJsonSchema?: Record<string, unknown> },
): Promise<{ result: AiJsonCallResult<T> | null; errorSummary: string | null }> {
  const cfg = await getStoredAiConfig();
  if (!cfg.enabled) {
    return { result: null, errorSummary: 'AI 模型未启用' };
  }
  if (!cfg.api_key && cfg.provider_type !== 'custom_http') {
    return { result: null, errorSummary: '未配置 API Key' };
  }

  const finalSystem = cfg.custom_prompt
    ? `${systemPrompt}\n\n补充业务规则：\n${cfg.custom_prompt}`
    : systemPrompt;

  const retries = opts?.retries ?? 1;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const startedAt = Date.now();
    try {
      const rawText = await invokeRawJsonText(
        cfg,
        finalSystem,
        userPrompt,
        opts?.timeoutMs,
        opts?.responseJsonSchema,
      );
      const cleaned = stripJsonFences(rawText);
      const parsed = JSON.parse(cleaned) as T;
      return {
        result: {
          data: parsed,
          provider: cfg.provider_type,
          model: cfg.model,
          latency_ms: Date.now() - startedAt,
        },
        errorSummary: null,
      };
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        const msg = String(err instanceof Error ? err.message : err);
        const isAuthError = /401|403|API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED/i.test(msg);
        if (isAuthError) break;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  return {
    result: null,
    errorSummary: sanitizeErrorMessage(lastError, cfg.api_key),
  };
}

async function invokeMultimodalRawJsonText(
  cfg: ResolvedAiConfig,
  systemPrompt: string,
  userPrompt: string,
  parts: AiMultimodalPart[],
  overrideTimeoutMs?: number,
  responseJsonSchema?: Record<string, unknown>,
): Promise<string> {
  const timeoutMs = Math.max(overrideTimeoutMs ?? cfg.timeout_ms, 60000);
  if (!cfg.api_key && cfg.provider_type !== 'custom_http') {
    throw new Error('未配置 API Key');
  }

  if (cfg.provider_type === 'gemini') {
    const apiKey = cfg.api_key!.trim();
    const runGemini = async (vertexai: boolean): Promise<string> => {
      const client = vertexai
        ? new GoogleGenAI({ vertexai: true, apiKey })
        : new GoogleGenAI({ apiKey });
      const callPromise = client.models.generateContent({
        model: cfg.model || DEFAULT_GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              ...parts.map((p) => ({
                inlineData: { mimeType: p.mimeType, data: p.dataBase64 },
              })),
              { text: userPrompt },
            ],
          },
        ],
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          ...(responseJsonSchema ? { responseJsonSchema } : {}),
          temperature: 0.1,
        },
      });
      const resp = await withTimeout(callPromise, timeoutMs);
      const text = resp.text ?? '';
      if (!text.trim()) {
        throw new Error('Gemini 多模态返回内容为空');
      }
      return text;
    };

    try {
      return await runGemini(false);
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err);
      if (apiKey.startsWith('AQ.') && /401|403|API_KEY_INVALID|UNAUTHENTICATED|PERMISSION_DENIED/i.test(msg)) {
        return await runGemini(true);
      }
      throw err;
    }
  }

  if (cfg.provider_type === 'openai_compatible') {
    if (parts.some((p) => p.mimeType === 'application/pdf')) {
      throw new Error('当前 OpenAI 兼容接口不支持直接上传 PDF，请切换为 Gemini 模型或使用电子 PDF 文本提取模式');
    }
    const baseUrl = (cfg.base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.api_key}`,
        },
        body: JSON.stringify({
          model: cfg.model || DEFAULT_OPENAI_MODEL,
          response_format: { type: 'json_object' },
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            {
              role: 'user',
              content: [
                { type: 'text', text: userPrompt },
                ...parts.map((p) => ({
                  type: 'image_url',
                  image_url: { url: `data:${p.mimeType};base64,${p.dataBase64}` },
                })),
              ],
            },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${bodyText.slice(0, 180)}`);
      }
      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content ?? '';
      if (!content.trim()) throw new Error('OpenAI 兼容视觉接口返回内容为空');
      return content;
    } finally {
      clearTimeout(timer);
    }
  }

  if (!cfg.base_url) {
    throw new Error('自定义 HTTP 接口未填写 Endpoint URL');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.api_key) {
      headers.Authorization = `Bearer ${cfg.api_key}`;
    }
    const resp = await fetch(cfg.base_url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        system_prompt: systemPrompt,
        user_prompt: userPrompt,
        attachments: parts,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${bodyText.slice(0, 180)}`);
    }
    const raw = await resp.text();
    try {
      const parsed = JSON.parse(raw) as { content?: string; text?: string; result?: unknown; data?: unknown };
      if (typeof parsed.content === 'string') return parsed.content;
      if (typeof parsed.text === 'string') return parsed.text;
      if (parsed.result !== undefined) return typeof parsed.result === 'string' ? parsed.result : JSON.stringify(parsed.result);
      if (parsed.data !== undefined) return typeof parsed.data === 'string' ? parsed.data : JSON.stringify(parsed.data);
    } catch {
      // return raw string directly
    }
    return raw;
  } finally {
    clearTimeout(timer);
  }
}

export async function callAiMultimodalJson<T>(
  systemPrompt: string,
  userPrompt: string,
  parts: AiMultimodalPart[],
  opts?: { timeoutMs?: number; retries?: number; responseJsonSchema?: Record<string, unknown> },
): Promise<{ result: AiJsonCallResult<T> | null; errorSummary: string | null }> {
  const cfg = await getStoredAiConfig();
  if (!cfg.enabled) {
    return { result: null, errorSummary: 'AI 模型未启用' };
  }
  if (!cfg.api_key && cfg.provider_type !== 'custom_http') {
    return { result: null, errorSummary: '未配置 API Key' };
  }

  const finalSystem = cfg.custom_prompt
    ? `${systemPrompt}\n\n补充业务规则：\n${cfg.custom_prompt}`
    : systemPrompt;

  const retries = opts?.retries ?? 1;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const startedAt = Date.now();
    try {
      const rawText = await invokeMultimodalRawJsonText(
        cfg,
        finalSystem,
        userPrompt,
        parts,
        opts?.timeoutMs,
        opts?.responseJsonSchema,
      );
      const cleaned = stripJsonFences(rawText);
      const parsed = JSON.parse(cleaned) as T;
      return {
        result: {
          data: parsed,
          provider: cfg.provider_type,
          model: cfg.model,
          latency_ms: Date.now() - startedAt,
        },
        errorSummary: null,
      };
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        const msg = String(err instanceof Error ? err.message : err);
        const isAuthError = /401|403|API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED|不支持直接上传 PDF/i.test(msg);
        if (isAuthError) break;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  return {
    result: null,
    errorSummary: sanitizeErrorMessage(lastError, cfg.api_key),
  };
}

export async function testAiConnection(override?: {
  provider_type?: AiProviderType;
  base_url?: string | null;
  api_key?: string | null;
  model?: string;
  timeout_ms?: number;
}): Promise<AiTestResult> {
  const stored = await getStoredAiConfig();
  const provider_type = override?.provider_type ?? stored.provider_type;
  const rawOverrideKey =
    typeof override?.api_key === 'string' && override.api_key.trim().length > 0 && !override.api_key.includes('****')
      ? override.api_key.trim()
      : null;
  const api_key = rawOverrideKey ?? stored.api_key;
  const cfg: ResolvedAiConfig = {
    provider_type,
    enabled: true,
    base_url: override?.base_url !== undefined ? override.base_url : stored.base_url,
    api_key,
    model: override?.model?.trim() || stored.model || (provider_type === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL),
    timeout_ms: Math.min(Math.max(Number(override?.timeout_ms) || stored.timeout_ms || 15000, 3000), 30000),
    custom_prompt: null,
    source: stored.source,
    key_mode: detectGeminiKeyMode(provider_type, api_key),
    updated_at: stored.updated_at,
  };

  const startedAt = Date.now();
  try {
    const raw = await invokeRawJsonText(
      cfg,
      'Return valid JSON only: {"ok":true,"pong":"ready"}',
      'Health check ping. Respond strictly with {"ok":true,"pong":"ready"}.',
      Math.min(cfg.timeout_ms, 15000),
    );
    const cleaned = stripJsonFences(raw);
    JSON.parse(cleaned);
    return {
      ok: true,
      provider: cfg.provider_type,
      model: cfg.model,
      key_mode: cfg.key_mode,
      latency_ms: Date.now() - startedAt,
      error_summary: null,
    };
  } catch (err) {
    return {
      ok: false,
      provider: cfg.provider_type,
      model: cfg.model,
      key_mode: cfg.key_mode,
      latency_ms: Date.now() - startedAt,
      error_summary: sanitizeErrorMessage(err, cfg.api_key),
    };
  }
}
