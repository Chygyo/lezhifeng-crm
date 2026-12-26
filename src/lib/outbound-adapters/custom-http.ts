import crypto from 'node:crypto';
import { HttpError } from '../auth';
import type {
  OutboundProviderAdapter,
  StandardCallCallbackEvent,
} from '../outbound-provider';
import type { StoredOutboundConfig } from '../types';

function ensureBaseUrl(cfg: StoredOutboundConfig): string {
  const url = cfg.api_base_url?.trim().replace(/\/$/, '');
  if (!url) {
    throw new HttpError(400, 'VALIDATION_ERROR', '通用 HTTP 外呼协议未配置 API Base URL');
  }
  return url;
}

function buildHeaders(cfg: StoredOutboundConfig): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.api_key?.trim()) {
    h.Authorization = `Bearer ${cfg.api_key.trim()}`;
  }
  if (cfg.app_id?.trim()) {
    h['X-App-Id'] = cfg.app_id.trim();
  }
  return h;
}

function verifyCustomSignature(secret: string | null | undefined, headers: Headers, rawBody: string) {
  const key = secret?.trim();
  if (!key) {
    throw new HttpError(401, 'WEBHOOK_SECRET_MISSING', '未配置 Webhook 验签密钥');
  }
  const sig = headers.get('x-outbound-signature')?.trim() || '';
  if (!sig) {
    throw new HttpError(401, 'MISSING_SIGNATURE', '缺少 X-Outbound-Signature 请求头');
  }
  const expected = crypto.createHmac('sha256', key).update(rawBody).digest('hex');
  const a = Buffer.from(sig.toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(401, 'INVALID_SIGNATURE', 'Webhook HMAC-SHA256 签名验证失败');
  }
}

export const customHttpAdapter: OutboundProviderAdapter = {
  providerType: 'custom_http',
  displayName: '通用标准 HTTP 外呼协议',
  isPlaceholder: false,

  async testConnection(cfg) {
    const start = Date.now();
    try {
      const base = ensureBaseUrl(cfg);
      const resp = await fetch(`${base}/health`, {
        method: 'GET',
        headers: buildHeaders(cfg),
        signal: AbortSignal.timeout(10_000),
      });
      if (!resp.ok) {
        return { ok: false, latency_ms: Date.now() - start, message: `HTTP ${resp.status}: 请检查端点地址与鉴权密钥` };
      }
      return { ok: true, latency_ms: Date.now() - start, message: '通用 HTTP 外呼接口连通正常' };
    } catch (err) {
      return {
        ok: false,
        latency_ms: Date.now() - start,
        message: err instanceof Error ? err.message : '连接失败',
      };
    }
  },

  async dialSingleCall(cfg, req) {
    const base = ensureBaseUrl(cfg);
    const resp = await fetch(`${base}/dial`, {
      method: 'POST',
      headers: buildHeaders(cfg),
      body: JSON.stringify({
        customer_id: req.customer_id,
        company_name: req.company_name,
        contact_name: req.contact_name,
        callee_phone: req.callee_phone,
        caller_number: req.caller_number || cfg.default_caller_number,
        seat_no: req.seat_no,
        ext_number: req.ext_number,
        operator_id: req.operator_id,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new HttpError(502, 'PROVIDER_ERROR', `外呼接口返回 HTTP ${resp.status}: ${txt.slice(0, 180)}`);
    }
    const data = (await resp.json()) as { call_id?: string; external_call_id?: string; caller_number?: string };
    const callId = data.external_call_id || data.call_id;
    if (!callId) {
      throw new HttpError(502, 'PROVIDER_ERROR', '外呼接口未返回 call_id');
    }
    return {
      external_call_id: callId,
      status: 'ringing',
      caller_number: data.caller_number ?? cfg.default_caller_number ?? null,
    };
  },

  async hangupCall(cfg, externalCallId) {
    const base = ensureBaseUrl(cfg);
    const resp = await fetch(`${base}/hangup`, {
      method: 'POST',
      headers: buildHeaders(cfg),
      body: JSON.stringify({ external_call_id: externalCallId }),
      signal: AbortSignal.timeout(10_000),
    });
    return { ok: resp.ok, message: resp.ok ? '已发送挂断指令' : `HTTP ${resp.status}` };
  },

  async dispatchCampaignBatch(cfg, campaign, script, targets) {
    const base = ensureBaseUrl(cfg);
    const resp = await fetch(`${base}/campaigns`, {
      method: 'POST',
      headers: buildHeaders(cfg),
      body: JSON.stringify({
        campaign_id: campaign.id,
        name: campaign.name,
        external_script_id: script?.external_script_id ?? null,
        script_name: script?.name ?? null,
        opening_text: script?.opening_text ?? null,
        allowed_time_windows: campaign.allowed_time_windows,
        max_retry_count: campaign.max_retry_count,
        retry_interval_minutes: campaign.retry_interval_minutes,
        targets,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new HttpError(502, 'PROVIDER_ERROR', `批量任务下发失败 HTTP ${resp.status}: ${txt.slice(0, 180)}`);
    }
    const data = (await resp.json()) as { task_id?: string; external_task_id?: string; accepted_count?: number };
    return {
      external_task_id: data.external_task_id || data.task_id || `http_task_${campaign.id}`,
      accepted_count: data.accepted_count ?? targets.length,
    };
  },

  async controlCampaign(cfg, externalTaskId, action) {
    const base = ensureBaseUrl(cfg);
    const resp = await fetch(`${base}/campaigns/${encodeURIComponent(externalTaskId)}/${action}`, {
      method: 'POST',
      headers: buildHeaders(cfg),
      signal: AbortSignal.timeout(10_000),
    });
    return { ok: resp.ok, message: resp.ok ? `已执行 ${action}` : `HTTP ${resp.status}` };
  },

  async parseWebhookEvent(cfg, headers, rawBody): Promise<StandardCallCallbackEvent> {
    verifyCustomSignature(cfg.webhook_secret, headers, rawBody);
    const data = JSON.parse(rawBody) as Partial<StandardCallCallbackEvent>;
    if (!data.external_call_id || !data.phone) {
      throw new HttpError(400, 'INVALID_WEBHOOK_PAYLOAD', '回调缺少 external_call_id 或 phone');
    }
    return {
      external_call_id: String(data.external_call_id),
      provider_type: 'custom_http',
      campaign_external_id: data.campaign_external_id ?? null,
      campaign_id: data.campaign_id ?? null,
      campaign_target_id: data.campaign_target_id ?? null,
      customer_id: data.customer_id ?? null,
      phone: String(data.phone),
      direction: data.direction === 'inbound' ? 'inbound' : 'outbound',
      call_mode: data.call_mode === 'manual' ? 'manual' : 'ai_bot',
      status: data.status ?? 'completed',
      disposition: data.disposition ?? 'other',
      duration_sec: Math.max(0, Number(data.duration_sec) || 0),
      recording_url: data.recording_url ?? null,
      transcript: Array.isArray(data.transcript) ? data.transcript : [],
      detected_tier: data.detected_tier ?? null,
      ended_at: data.ended_at || new Date().toISOString(),
      raw_payload: (data.raw_payload ?? data) as Record<string, unknown>,
    };
  },
};
