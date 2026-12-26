import { HttpError } from '../auth';
import type { OutboundProviderAdapter } from '../outbound-provider';

const UNCONFIGURED_MSG =
  '当前外呼通道尚未接入外部接口（空接口占位中）。请前往「系统管理 → 外呼接口与坐席」填入真实厂商密钥，或先切换为「内置仿真测试通道」体验完整流程。';

export const unconfiguredAdapter: OutboundProviderAdapter = {
  providerType: 'unconfigured',
  displayName: '未接入（空接口占位）',
  isPlaceholder: true,

  async testConnection() {
    return {
      ok: false,
      latency_ms: 0,
      message: UNCONFIGURED_MSG,
    };
  },

  async dialSingleCall() {
    throw new HttpError(400, 'OUTBOUND_NOT_CONFIGURED', UNCONFIGURED_MSG);
  },

  async hangupCall() {
    throw new HttpError(400, 'OUTBOUND_NOT_CONFIGURED', UNCONFIGURED_MSG);
  },

  async dispatchCampaignBatch() {
    throw new HttpError(400, 'OUTBOUND_NOT_CONFIGURED', UNCONFIGURED_MSG);
  },

  async controlCampaign() {
    throw new HttpError(400, 'OUTBOUND_NOT_CONFIGURED', UNCONFIGURED_MSG);
  },

  async parseWebhookEvent() {
    throw new HttpError(400, 'OUTBOUND_NOT_CONFIGURED', UNCONFIGURED_MSG);
  },
};
