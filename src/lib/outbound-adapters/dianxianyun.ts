import { HttpError } from '../auth';
import type { OutboundProviderAdapter } from '../outbound-provider';

const PLACEHOLDER_MSG =
  '电线云适配器已预留空接口位置。拿到电线云开放 API 文档后，在 src/lib/outbound-adapters/dianxianyun.ts 中填入请求地址、签名算法与回调字段映射即可直接启用（无需修改页面与数据库）。';

/**
 * 福建中线科技「电线云」智能外呼适配器（预留空接口）
 *
 * TODO 对接清单（拿到厂商文档后按需填入）：
 * 1. 鉴权参数：cfg.api_base_url / cfg.app_id / cfg.api_key / cfg.api_secret
 * 2. 发起人工外呼 / AXB 隐私回拨：在 dialSingleCall() 调厂商外呼接口
 * 3. 下发 AI 批量任务：在 dispatchCampaignBatch() 同步话术 script.external_script_id 与 targets[]
 * 4. 回调验签与字段转换：在 parseWebhookEvent() 验签并映射为 StandardCallCallbackEvent
 */
export const dianxianyunAdapter: OutboundProviderAdapter = {
  providerType: 'dianxianyun',
  displayName: '电线云智能外呼（预留空接口）',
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
