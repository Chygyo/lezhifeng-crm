import type {
  CallDisposition,
  CallStatus,
  CallTranscriptTurn,
  CustomerTier,
  OutboundCampaign,
  OutboundProviderType,
  OutboundScript,
  StoredOutboundConfig,
} from './types';
import { unconfiguredAdapter } from './outbound-adapters/unconfigured';
import { mockSimulatorAdapter } from './outbound-adapters/mock-simulator';
import { dianxianyunAdapter } from './outbound-adapters/dianxianyun';
import { aliyunVmsAdapter } from './outbound-adapters/aliyun-vms';
import { customHttpAdapter } from './outbound-adapters/custom-http';

export interface OutboundDialRequest {
  customer_id: string;
  contact_id?: string | null;
  company_name: string;
  contact_name?: string | null;
  callee_phone: string;
  caller_number?: string | null;
  seat_no?: string | null;
  ext_number?: string | null;
  operator_id: string;
  operator_name: string;
}

export interface OutboundDispatchTarget {
  target_id: string;
  customer_id: string;
  company_name: string;
  contact_name: string | null;
  phone: string;
}

export interface StandardCallCallbackEvent {
  external_call_id: string;
  provider_type: OutboundProviderType;
  campaign_external_id?: string | null;
  campaign_id?: string | null;
  campaign_target_id?: string | null;
  customer_id?: string | null;
  phone: string;
  direction: 'outbound' | 'inbound';
  call_mode: 'manual' | 'ai_bot';
  status: CallStatus;
  disposition: CallDisposition;
  duration_sec: number;
  recording_url?: string | null;
  transcript: CallTranscriptTurn[];
  detected_tier?: CustomerTier | null;
  ended_at: string;
  raw_payload?: Record<string, unknown> | null;
}

export interface OutboundProviderAdapter {
  providerType: OutboundProviderType;
  displayName: string;
  isPlaceholder: boolean;
  testConnection(cfg: StoredOutboundConfig): Promise<{ ok: boolean; latency_ms: number; message: string }>;
  dialSingleCall(
    cfg: StoredOutboundConfig,
    req: OutboundDialRequest,
  ): Promise<{ external_call_id: string; status: 'initiated' | 'ringing'; caller_number?: string | null; note?: string }>;
  hangupCall(cfg: StoredOutboundConfig, externalCallId: string): Promise<{ ok: boolean; message?: string }>;
  dispatchCampaignBatch(
    cfg: StoredOutboundConfig,
    campaign: OutboundCampaign,
    script: OutboundScript | null,
    targets: OutboundDispatchTarget[],
  ): Promise<{ external_task_id: string; accepted_count: number; note?: string }>;
  controlCampaign(
    cfg: StoredOutboundConfig,
    externalTaskId: string,
    action: 'pause' | 'resume' | 'stop',
  ): Promise<{ ok: boolean; message?: string }>;
  parseWebhookEvent(
    cfg: StoredOutboundConfig,
    headers: Headers,
    rawBody: string,
  ): Promise<StandardCallCallbackEvent>;
}

const ADAPTERS: Record<OutboundProviderType, OutboundProviderAdapter> = {
  unconfigured: unconfiguredAdapter,
  mock_simulator: mockSimulatorAdapter,
  dianxianyun: dianxianyunAdapter,
  aliyun_vms: aliyunVmsAdapter,
  custom_http: customHttpAdapter,
};

export function getOutboundAdapter(providerType: OutboundProviderType): OutboundProviderAdapter {
  return ADAPTERS[providerType] ?? unconfiguredAdapter;
}

export function maskOutboundSecret(secret: string | null | undefined): string | null {
  if (!secret) return null;
  const s = secret.trim();
  if (!s) return null;
  if (s.length <= 6) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}
