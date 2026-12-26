import { HttpError } from '../auth';
import type { OutboundProviderAdapter } from '../outbound-provider';

const PLACEHOLDER_MSG =
  '阿里云智能外呼/云呼叫中心适配器已预留空接口位置。拿到阿里云 AccessKey 与实例/话术 ID 后，在 src/lib/outbound-adapters/aliyun-vms.ts 中填入 SDK/OpenAPI 调用即可启用。';

/**
 * 阿里云智能外呼 / 云呼叫中心适配器（预留空接口）
 *
 * TODO 对接清单：
 * 1. 使用 cfg.app_id（InstanceId/AppKey）、cfg.api_key（AccessKeyId）、cfg.api_secret（AccessKeySecret）
 * 2. 人工外呼：调用 StartCall / ClickToDial
 * 3. AI 批量外呼：调用 CreateJobGroup + AssignJobs
 * 4. 回调解析：验签并将话单/录音/对话转写映射为 StandardCallCallbackEvent
 */
export const aliyunVmsAdapter: OutboundProviderAdapter = {
  providerType: 'aliyun_vms',
  displayName: '阿里云智能外呼/云呼叫中心（预留空接口）',
  isPlaceholder: true,

  async testConnection() {
    return {
      ok: false,
      latency_ms: 0,
      message: PLACEHOLDER_MSG,
    };
  },

  async dialSingleCall() {
    throw new HttpError(400, 'ADAPTER_NOT_IMPLEMENTED', PLACEHOLDER_MSG);
  },

  async hangupCall() {
    throw new HttpError(400, 'ADAPTER_NOT_IMPLEMENTED', PLACEHOLDER_MSG);
  },

  async dispatchCampaignBatch() {
    throw new HttpError(400, 'ADAPTER_NOT_IMPLEMENTED', PLACEHOLDER_MSG);
  },

  async controlCampaign() {
    throw new HttpError(400, 'ADAPTER_NOT_IMPLEMENTED', PLACEHOLDER_MSG);
  },

  async parseWebhookEvent() {
    throw new HttpError(400, 'ADAPTER_NOT_IMPLEMENTED', PLACEHOLDER_MSG);
  },
};
