# 上传签约合同自动录单（Contract Upload Auto-Entry）设计文档

- **日期**：2026-12-26
- **状态**：已批准并进入实施
- **适用范围**：乐智蜂客户 CRM（报价与合同中心、客户 360°、本地 PostgreSQL 17 / Supabase / 本地 JSON 三模兼容）

---

## 1. 目标与背景

销售或财务拿到基于官方《智算通软件用户服务协议》模板签署完成的合同后，可直接在 CRM 内上传 **Word（`.docx`/`.doc`）、PDF（电子版或扫描件）或图片（1~10 张拍照/扫描图）**。系统自动提取合同核心信息，进入「左原件预览 + 右表单核对」工作台，一键完成：

1. 新建正式生效合同或绑定已有草稿转生效；
2. 智能匹配甲方客户（已有绑定 / 公海直转保护 / 新客户自动建档保护 / 他人客户防撞拦截）；
3. 签约原件与预览副本电子归档到合同记录下；
4. 可选顺手登记回款（主管/管理员/老板/财务）或推送回款确认待办（普通销售）。

### 非目标（Non-goals）
- 本期不做多份不同合同的批量异步队列导入；
- 不改造现有「智能报价与签约开单」（`QuoteAndContractBuilder.tsx`）的正向阶梯算价逻辑；
- 不接入外部云 OSS，沿用服务器本地 `data/` 持久化目录。

### 安全与业务红线（Anti-goals）
- 绝不跳过人工核对直接落库；
- 绝不允许普通销售越权抢占他人客户、窥探范围外合同号信息，或删除已生效合同的签约凭证；
- 绝不允许未鉴权或路径穿越读取/下载合同原件。

---

## 2. 方案对比与选定

| 方案 | 思路 | 取舍结论 |
|------|------|----------|
| **方案 A（选定）** | 混合双引擎解析 + 独立「上传合同录单」核对工作台 | Word 精确结构化提取（毫秒级、零 AI 成本）；PDF/图片走多模态 AI 识别；独立核对流不污染算价器，支持原件对照与归档。 |
| 方案 B | 全部走 AI 识别并回填现有报价器 | 会被正向阶梯算价覆盖特批成交价，且缺少原件对照与附件归档体验。 |
| 方案 C | 初期支持多份合同批量队列 | 手机多图分组与任务队列复杂度高，不符合当前“签一单录一单”主场景，可后续平滑扩展。 |

---

## 3. 交互流程（3 步闭环）

1. **上传签约件**（`/contracts?tab=upload` 及台账页快捷按钮）：
   - 单次仅限同一份合同：1 份 `.docx`/`.doc`（≤15MB）、1 份 `.pdf`（≤20MB），或 1~10 张图片（`.jpg/.jpeg/.png/.webp`，单张 ≤10MB、总计 ≤30MB，支持排序/删除）。
   - 开放角色：`boss` / `admin` / `sales_manager` / `sales` / `finance`。
2. **左原件右表核对工作台**：
   - 左侧固定预览区：多图切换/缩放/旋转 90°；PDF 内嵌预览；Word 优先展示 LibreOffice 转换的预览 PDF（缺失 `soffice` 时降级显示摘要 + 下载）。
   - 右侧分块表单：合同关联模式、甲方客户与归属、合同基本信息、采购产品明细（支持年/月增购/一次性及存量订阅绑定）、第八条特别约定、可选联动回款。
3. **归档查看与后续维护**：
   - `/contracts` 合同台账与 `/customers/[id]` 客户 360° 均展示「签约件 (N)」入口，弹出 `ContractAttachmentsModal` 支持预览、下载、补传与按权限删除。

---

## 4. 7 项核心业务规则拍板

1. **既有客户归属一致性**：命中系统已有归属客户时，合同归属默认锁定跟随 `customer.owner_id`；仅 `boss`/`admin`/`sales_manager`（团队内）显式勾选「同时将客户改派给所选销售」才改派并记 `admin_assign` 日志。财务代录已有客户时保持原负责人不变；新建或公海客户时，优先按合同 T1 乙方联系人电话/姓名自动预选归属销售。
2. **公海客户免配额直转保护 & 财务豁免**：命中公海池（`in_pool`）客户时，确认录单直接原子转为 `protected` 并归属目标销售，绕过持有上限、每日认领上限与 7 天冷却期；特许 `finance` 上传合同时匹配全公司公海池。落在其他团队不可见专属池或其他销售名下的客户一律拦截并提示。
3. **合同编号全局防重与脱敏**：
   - 命中权限范围内 `draft` → 默认推荐 `activate_draft`（允许覆盖正式合同号）；
   - 命中权限范围内 `active`/`completed`/`terminated` → 提醒仅补传附件（`attach_only`）或换号新建（`create`）；
   - 命中权限范围外合同 → 脱敏提示「该合同编号已被占用，请核对或更换编号」，绝不泄露对方客户与金额。
4. **中途增购与非标行兼容**：识别 `X 个月` 及增购说明，拉取客户活跃订阅供绑定 `addon_target_subscription_id`；非在售 15 个标准 SKU 的产品行标黄提醒人工映射到标准 SKU，保留实付总金额不变。
5. **录单状态与新客分池**：上传录单统一落为 `active` 正式合同（不从这里建草稿）；新客自动建档优先落入目标 `owner_id` 所在团队专属池，无团队池则落默认公共池。
6. **附件权限与分阶段容错**：
   - 补传：本人合同 / 本团队 / 老板、管理员、财务均可；
   - 删除：草稿允许创建人/负责人及管理层删除；已生效/已完成合同仅 `boss`/`admin`/`sales_manager`（本团队）/`finance` 可删除，普通 `sales` 禁止删除凭证；
   - 容错：阶段 1（客户 + 合同 + 附件归档）失败整体补偿回滚并保留暂存文件；阶段 2（可选同步登记/推送回款）失败不回滚阶段 1，返回 `payment_warning`。
7. **Word 可视化预览与上限**：上传 `.docx`/`.doc` 时通过 `soffice` 生成 `.preview.pdf` 副本供在线预览（原件完整保留供下载）；单份合同累计附件上限 20 个。

---

## 5. 混合双引擎解析架构

- **Word（`.docx`/`.doc`）**：`.doc` 先经 `soffice` 转为 `.docx`；`scripts/parse-contract-docx.py` 使用 `python-docx` 先接受修订再解析 T0（封面编号/日期）、T1（甲乙方）、T2（采购明细表，含 `☑/✓/√/■` 复选框、AI 尝鲜版纵向合并单元格、附加行、大小写总金额）、1.3 条有效期、T3 特别约定、T4 签章日期兜底。非标准版式自动降级为 AI 文本提取。
- **PDF**：Gemini 启用时通过 `callAiMultimodalJson` 原生直传 PDF base64；否则或失败时用 `scripts/parse-contract-pdf-text.py extract-pdf`（`pypdf`）抽取文本，文本充足走 `callAiJson`，纯扫描件给出明确指引。
- **图片（1~10 张）**：`scripts/parse-contract-pdf-text.py prepare-image` 用 Pillow 按 EXIF 纠偏并压缩至长边 ≤1800px JPEG（原图保留归档），再经 `callAiMultimodalJson` 一次提取整份合同。

---

## 6. 数据表、存储安全与 API 契约

### 数据库表 `public.contract_attachments`
- 迁移文件：`supabase/migrations/20261226000016_contract_attachments.sql`（同步 `docs/sql/016_contract_attachments.sql`）
- 字段：`id`, `contract_id` (FK ON DELETE CASCADE), `file_name`, `original_name`, `mime_type`, `file_size`, `storage_path`, `preview_path`, `page_order`, `uploaded_by`, `created_at`
- 索引：`idx_contract_attachments_contract_id (contract_id, page_order)`
- RLS：与 `contracts` 一致，启用 `TO authenticated` + `crm_private.current_user_role()` + `(SELECT auth.uid())`。

### 本地存储与安全
- 暂存目录：`data/contract-upload-staging/<session_id>/`（绑定上传人 `user_id`，24h TTL 自动清理）
- 归档目录：`data/signed-contracts/<contract_id>/`（删除合同时同步清理）
- 防护：文件魔数校验、`path.resolve` 路径穿越拦截、`X-Content-Type-Options: nosniff`、`Cache-Control: no-store`、全路由 RBAC 鉴权。

### 6 个 API 路由
1. `POST /api/contracts/upload/parse`：上传文件并执行解析与智能匹配
2. `GET /api/contracts/upload/session/[sessionId]/file/[fileIndex]`：暂存原件/预览 PDF 流式预览（仅会话本人）
3. `POST /api/contracts/upload/commit`：确认录单（支持 `create` / `activate_draft` / `attach_only`）、归档附件与可选联动回款
4. `POST /api/contracts/[id]/attachments`：已有合同补传签约件
5. `GET /api/contracts/[id]/attachments/[attachmentId]`：归档附件预览/下载
6. `DELETE /api/contracts/[id]/attachments/[attachmentId]`：按角色与合同状态删除归档附件
