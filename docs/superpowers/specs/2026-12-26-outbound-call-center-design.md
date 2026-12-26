# 智能外呼中心（空接口插件架构 + AI 批量扫公海 + 人工一键外呼）设计文档

- **日期**：2026-12-26
- **状态**：已批准并进入实施
- **适用范围**：乐智蜂客户 CRM（本地 PostgreSQL 17 / Supabase / 本地 JSON 三模兼容）

---

## 1. 目标与背景

将类似电线云「智能外呼 + 全渠道呼叫中心」能力无缝嵌入乐智蜂客户 CRM，主打 **「AI 机器人批量扫公海筛选高意向（A/B）→ 进入高意向筛出池 → 销售一键认领或主管派单」**，并同步提供人工一键外呼（公海隐私号加密防飞单 + 个人客户库）、录音转写与 AI 自动复盘写跟进。

### 关键前提（用户已拍板）
1. **外部厂商接口先留空接口插件位**：默认 `unconfigured`（空占位），同时内置 `mock_simulator`（仿真测试通道，立即可跑通体验全流程）、`dianxianyun`（电线云空壳占位）、`aliyun_vms`（阿里云空壳占位）、`custom_http`（通用标准 HTTP 协议）。后续拿到厂商接口文档后只需填入对应适配器文件，无需修改任何页面或数据库表。
2. **AI 机器人批量外呼扫公海与人工一键外呼同步上线**。
3. **主战场聚焦公海筛选高意向**，同时兼顾个人客户库保活跟进。

---

## 2. 插件化适配器架构

- 统一注册中心：`src/lib/outbound-provider.ts`
- 标准接口 `OutboundProviderAdapter`（6 方法）：`testConnection`、`dialSingleCall`、`hangupCall`、`dispatchCampaignBatch`、`controlCampaign`、`parseWebhookEvent`
- 适配器目录：`src/lib/outbound-adapters/`
  - `unconfigured.ts`：默认空占位，返回清晰指引
  - `mock-simulator.ts`：内置代账行业仿真引擎（覆盖 A/B/C/DNC/空号/未接 6 类真实结果与多轮转写）
  - `dianxianyun.ts`：电线云专属空壳占位（含完整 TODO 与字段映射注释）
  - `aliyun-vms.ts`：阿里云智能外呼/云呼叫中心空壳占位
  - `custom-http.ts`：通用标准 HTTP POST + `X-Outbound-Signature` HMAC-SHA256 回调

---

## 3. 核心业务与页面嵌入

1. **智能外呼中心（`/outbound`，5 个 Tab）**：
   - AI 扫公海任务（创建、过滤统计、启动/暂停/终止、仿真模式「模拟外呼一批」）
   - 高意向筛出池（集中展示 AI 筛出的 A/B 客户，一键认领入我库 / 一键指派）
   - 代账行业 AI 话术 SOP 库（内置 3 套乐智蜂模板 + 增删改启停 + 绑定外部话术 ID）
   - 通话记录与 AI 复盘（录音播放占位、双轨对话转写、AI 结构化摘要与一键回写客户画像）
   - 免打扰黑名单 DNC（手动增删 + AI 拒接自动沉淀）
2. **公共客户池（`/pool`）**：批量操作条新增「AI 批量外呼 (N)」（主管/管理员/老板）；单张卡片有电话增加隐私「一键外呼」。
3. **个人客户库（`/my-customers`）与客户 360°（`/customers/[id]`）**：手机号旁新增「一键外呼」；客户 360° 展示近期外呼记录与转写摘要。
4. **全局悬浮外呼条（`AppShell.tsx`）**：显示通道状态、当前通话客户与计时、挂断与仿真结算。
5. **后台配置（`/admin/pool?tab=outbound`）**：切换外呼通道、配置密钥/主叫号/合规外呼时段/防重呼冷却天数、一键测试连通性、复制 Webhook 回调地址、管理员工坐席绑定。

---

## 4. 5 项权限与风控规则

1. **三模兼容 7 张表**：`outbound_provider_configs`、`outbound_seat_bindings`、`outbound_scripts`、`outbound_campaigns`、`outbound_campaign_targets`、`call_records`、`call_dnc_blacklist`，全表开启 RLS。
2. **任务发起权限**：仅 `boss`/`admin`/`sales_manager` 可创建公海/团队池批量 AI 外呼任务；`sales` 可查看可见池高意向并认领，以及对自己名下客户发起人工一键外呼。
3. **高意向保守流转**：默认进入「高意向筛出池」待认领/派单，支持按任务选项升级为「自动建跟进待办」或「自动指派给指定销售」。
4. **D/空号安全处置**：明确拒绝/投诉自动进 DNC 黑名单；空号停机默认打标，仅当勾选「空号自动归档无效」时才改 `pool_status='invalid'`。
5. **Webhook 幂等防重**：`POST /api/webhooks/outbound/[provider]` 按 `external_call_id` 幂等去重，绝不重复写跟进或重复建待办。
