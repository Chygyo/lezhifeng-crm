export type AppRole = 'boss' | 'admin' | 'sales_manager' | 'sales' | 'cs' | 'finance';

export type PoolStatus = 'in_pool' | 'claimed' | 'protected' | 'invalid';

export type CustomerTier = 'A' | 'B' | 'C';

export type CustomerStage = 'lead' | 'demo' | 'trial' | 'won' | 'lost';

export type FollowType = 'phone' | 'wechat' | 'visit' | 'demo' | 'email' | 'note';

export type PoolAction =
  | 'import_to_pool'
  | 'manual_add'
  | 'claim'
  | 'release'
  | 'auto_reclaim_no_first_follow'
  | 'auto_reclaim_inactive'
  | 'admin_assign'
  | 'admin_reclaim'
  | 'protect'
  | 'unprotect'
  | 'mark_invalid';

export interface UserProfile {
  id: string;
  full_name: string;
  phone?: string | null;
  role: AppRole;
  department: string | null;
  team_id?: string | null;
  team_name?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SalesTeam {
  id: string;
  name: string;
  description: string | null;
  manager_id: string | null;
  manager_personal_hold_limit: number;
  monthly_target: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TeamMemberQuotaStat {
  user_id: string;
  full_name: string;
  role: AppRole;
  department: string | null;
  is_active: boolean;
  hold_count: number;
  max_hold_count: number;
  remaining_hold: number;
  protected_count: number;
  warning_count: number;
  opportunity_amount: number;
  contract_amount: number;
  paid_amount: number;
  followup_count: number;
}

export interface SalesTeamWithStats extends SalesTeam {
  manager_name: string | null;
  member_count: number;
  subordinate_count: number;
  manager_hold_count: number;
  manager_max_hold: number;
  members_hold_count: number;
  members_max_hold: number;
  team_total_hold_count: number;
  team_total_max_hold: number;
  protected_count: number;
  warning_count: number;
  opportunity_amount: number;
  contract_amount: number;
  paid_amount: number;
  completion_rate: number;
  pool_id?: string | null;
  pool_name?: string | null;
  pool_available_count?: number;
  members: TeamMemberQuotaStat[];
}

export interface TeamQuotaSummary {
  team_names: string[];
  manager_hold_count: number;
  manager_max_hold: number;
  members_hold_count: number;
  members_max_hold: number;
  team_total_hold_count: number;
  team_total_max_hold: number;
  members: Array<{
    user_id: string;
    full_name: string;
    role: AppRole;
    hold_count: number;
    max_hold_count: number;
    remaining_hold: number;
  }>;
}

export interface StoredUserProfile extends UserProfile {
  password_hash?: string | null;
  password_version?: number;
  failed_login_count?: number;
  locked_until?: string | null;
}

export type VerifyCodeChannel = 'admin_panel' | 'wecom_webhook' | 'aliyun_sms' | 'tencent_sms';

export type VerificationCodeStatus = 'pending' | 'used' | 'expired' | 'revoked';

export interface LoginVerificationCodeRecord {
  id: string;
  phone: string;
  user_id: string | null;
  user_name?: string | null;
  code: string;
  status: VerificationCodeStatus;
  attempts: number;
  channel: VerifyCodeChannel;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface CustomerPool {
  id: string;
  code: string;
  name: string;
  description: string | null;
  team_id?: string | null;
  team_name?: string | null;
  is_active: boolean;
  max_hold_count: number;
  manager_max_hold_count?: number;
  daily_claim_limit: number;
  first_follow_days: number;
  inactive_reclaim_days: number;
  warn_before_days: number;
  cooldown_days: number;
  mask_phone_in_pool: boolean;
  allowed_roles: AppRole[];
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  tenant_id: string;
  pool_id: string;
  pool_status: PoolStatus;
  owner_id: string | null;
  claimed_at: string | null;
  first_follow_at: string | null;
  last_follow_at: string | null;
  reclaim_exempt: boolean;
  reclaim_exempt_reason: string | null;
  reclaim_warned_at: string | null;
  reclaim_count: number;
  credit_code: string | null;
  company_name: string;
  normalized_company_name: string;
  entity_type: string | null;
  taxpayer_type: string | null;
  intended_products: string[];
  tier: CustomerTier | null;
  stage: CustomerStage;
  ai_tags: string[];
  custom_tags: string[];
  ai_reason: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  lead_source: string | null;
  import_batch_id: string | null;
  extra_fields?: Record<string, string>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CustomerContact {
  id: string;
  customer_id: string;
  name: string;
  role_title: string | null;
  phone: string | null;
  wechat_id: string | null;
  is_primary: boolean;
  created_at: string;
  updated_at: string;
}

export interface CustomerFollowup {
  id: string;
  customer_id: string;
  author_id: string;
  author_name?: string;
  follow_type: FollowType;
  content: string;
  next_follow_at: string | null;
  is_public_summary: boolean;
  created_at: string;
}

export interface CustomerPoolLog {
  id: string;
  customer_id: string;
  company_name?: string;
  pool_id: string;
  pool_name?: string;
  action: PoolAction;
  operator_id: string | null;
  operator_name?: string | null;
  from_owner_id: string | null;
  from_owner_name?: string | null;
  to_owner_id: string | null;
  to_owner_name?: string | null;
  reason: string | null;
  cooldown_until: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SavedFilterView {
  id: string;
  owner_id: string;
  name: string;
  scope: 'pool' | 'my_customers';
  is_shared: boolean;
  filter_json: PoolFilterParams;
  created_at: string;
  updated_at: string;
}

export interface PoolFilterParams {
  pool_id?: string | null;
  keyword?: string;
  province?: string;
  city?: string;
  district?: string;
  entity_type?: string;
  intended_products?: string[];
  tier?: string;
  tags?: string[];
  lead_source?: string;
  import_batch_id?: string;
  has_phone?: boolean | null;
  include_claimed?: boolean;
  created_from?: string;
  created_to?: string;
  page?: number;
  page_size?: number;
}

export interface PoolQuota {
  pool_id: string;
  pool_name: string;
  max_hold_count: number;
  current_hold_count: number;
  protected_count: number;
  remaining_hold: number;
  daily_claim_limit: number;
  today_claimed_count: number;
  remaining_daily: number;
  pool_available_count: number;
  today_new_count: number;
  team_quota?: TeamQuotaSummary | null;
}

export interface PoolCustomerItem {
  id: string;
  tenant_id: string;
  pool_id: string;
  pool_name: string;
  pool_team_id?: string | null;
  pool_status: PoolStatus;
  owner_id: string | null;
  owner_name: string | null;
  credit_code: string | null;
  company_name: string;
  entity_type: string | null;
  taxpayer_type: string | null;
  intended_products: string[];
  tier: CustomerTier | null;
  stage: CustomerStage;
  ai_tags: string[];
  custom_tags: string[];
  ai_reason: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  lead_source: string | null;
  import_batch_id: string | null;
  reclaim_count: number;
  created_at: string;
  updated_at: string;
  primary_contact_name: string | null;
  primary_contact_role: string | null;
  primary_contact_phone: string | null;
  is_phone_masked: boolean;
  has_phone: boolean;
  cooldown_until: string | null;
  in_cooldown: boolean;
  can_claim: boolean;
}

export interface ReclaimInfo {
  deadline_at: string | null;
  days_left: number | null;
  reason_type: 'first_follow' | 'inactive' | 'exempt' | null;
  is_warning: boolean;
  is_overdue: boolean;
}

export interface MyCustomerItem extends Customer {
  pool_name: string;
  owner_name: string | null;
  primary_contact: CustomerContact | null;
  latest_followup: CustomerFollowup | null;
  reclaim_info: ReclaimInfo;
}

export interface ClaimFailure {
  customer_id: string;
  company_name?: string;
  code:
    | 'CONCURRENT_LOCKED'
    | 'NOT_FOUND'
    | 'ALREADY_CLAIMED'
    | 'POOL_FORBIDDEN'
    | 'COOLDOWN_ACTIVE'
    | 'HOLD_LIMIT_EXCEEDED'
    | 'DAILY_LIMIT_EXCEEDED'
    | 'INVALID_STATUS'
    | 'NOT_OWNER'
    | 'ALREADY_IN_POOL'
    | 'TEAM_FORBIDDEN';
  message: string;
  cooldown_until?: string | null;
}

export interface BatchActionResult {
  summary: {
    requested: number;
    succeeded: number;
    failed: number;
  };
  succeeded: Array<{
    customer_id: string;
    company_name: string;
    cooldown_until?: string | null;
  }>;
  failed: ClaimFailure[];
}

export interface DedupeMatch {
  customer_id: string;
  company_name: string;
  credit_code: string | null;
  pool_id: string;
  pool_name: string;
  pool_status: PoolStatus;
  owner_id: string | null;
  owner_name: string | null;
  primary_contact_phone_masked: string | null;
  match_type: 'exact_credit_code' | 'similar_name' | 'same_phone';
  match_reason: string;
}

export interface DedupeResult {
  has_exact_match: boolean;
  has_similar_match: boolean;
  matches: DedupeMatch[];
}

export interface ImportPreviewRow {
  row_index: number;
  company_name: string;
  credit_code: string | null;
  entity_type: string | null;
  taxpayer_type: string | null;
  intended_products: string[];
  tier: CustomerTier | null;
  ai_tags: string[];
  ai_reason: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  contact_name: string | null;
  contact_role: string | null;
  contact_phone: string | null;
  additional_phones?: string[];
  lead_source: string | null;
  notes?: string | null;
  extra_fields?: Record<string, string>;
  conflict_status: 'none' | 'exact_in_pool' | 'exact_claimed' | 'exact_protected' | 'similar';
  conflict_customer_id?: string | null;
  conflict_owner_name?: string | null;
  conflict_message?: string | null;
  ai_source: AiSourceLabel;
}

export interface ImportParseResponse {
  batch_id: string;
  file_name: string;
  ai_mode: AiSourceLabel;
  total_rows: number;
  rows: ImportPreviewRow[];
}

// =============================================================================
// AI 多协议配置 & 四步智能导表类型（003）
// =============================================================================

export type AiProviderType = 'gemini' | 'openai_compatible' | 'custom_http';

export type AiSourceLabel = 'gemini' | 'openai_compatible' | 'custom_http' | 'rule_fallback';

export type GeminiKeyMode = 'vertex_express' | 'developer_api' | 'custom';

export interface StoredAiConfig {
  provider_type: AiProviderType;
  enabled: boolean;
  base_url: string | null;
  api_key: string | null;
  model: string;
  timeout_ms: number;
  custom_prompt: string | null;
  updated_by?: string | null;
  updated_at?: string;
}

export interface AiProviderConfigView {
  provider_type: AiProviderType;
  enabled: boolean;
  base_url: string | null;
  has_api_key: boolean;
  api_key_masked: string | null;
  model: string;
  timeout_ms: number;
  custom_prompt: string | null;
  source: 'admin_saved' | 'env' | 'none';
  key_mode: GeminiKeyMode;
  updated_at: string | null;
}

export interface AiTestResult {
  ok: boolean;
  provider: AiProviderType;
  model: string;
  key_mode: GeminiKeyMode;
  latency_ms: number;
  error_summary: string | null;
}

export type ImportTargetField =
  | 'company_name'
  | 'credit_code'
  | 'entity_type'
  | 'taxpayer_type'
  | 'intended_products'
  | 'tier'
  | 'province'
  | 'city'
  | 'district'
  | 'address_composite'
  | 'contact_name'
  | 'contact_role'
  | 'contact_phone'
  | 'contact_wechat'
  | 'contact_composite'
  | 'lead_source'
  | 'notes'
  | 'extra_field'
  | 'ignore';

export const IMPORT_TARGET_FIELD_LABELS: Record<ImportTargetField, string> = {
  company_name: '企业名称（必填）',
  credit_code: '统一社会信用代码',
  entity_type: '主体类型',
  taxpayer_type: '纳税人类型',
  intended_products: '意向产品',
  tier: '客户分级 (A/B/C)',
  province: '省份',
  city: '城市',
  district: '区县',
  address_composite: '复合地址（自动拆省市区）',
  contact_name: '联系人姓名',
  contact_role: '联系人岗位',
  contact_phone: '联系人手机号',
  contact_wechat: '联系人微信号',
  contact_composite: '复合联系人（自动拆姓名/岗位/电话）',
  lead_source: '线索来源',
  notes: '备注（供AI分类参考）',
  extra_field: '保留为客户扩展字段',
  ignore: '忽略此列',
};

export interface ColumnMappingItem {
  source_header: string;
  sample_values: string[];
  target_field: ImportTargetField;
  extra_label?: string;
  confidence: number;
  reason: string;
}

export interface ImportMappingTemplate {
  id: string;
  name: string;
  header_signature: string;
  headers: string[];
  mappings: Array<{
    source_header: string;
    target_field: ImportTargetField;
    extra_label?: string;
  }>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImportSheetSummary {
  name: string;
  row_count: number;
  has_company_col: boolean;
}

export interface ImportInspectResponse {
  session_id: string;
  batch_id: string;
  file_name: string;
  sheet_names: string[];
  sheet_summaries: ImportSheetSummary[];
  selected_sheet: string;
  auto_selected_sheet: boolean;
  detected_header_row: number; // 0-indexed
  banner_rows: string[][];
  total_raw_rows: number;
  headers: string[];
  sample_rows: Array<Record<string, string>>;
  mappings: ColumnMappingItem[];
  header_signature: string;
  matched_template: ImportMappingTemplate | null;
  ai_mode: AiSourceLabel;
  ai_notice: string | null;
  missing_required: ImportTargetField[];
  extra_field_count: number;
  standard_template_headers: string[];
  template_coverage: {
    matched_columns: string[];
    empty_columns: string[];
  };
}

export interface ImportFieldDiff {
  field: string;
  label: string;
  existing_value: string;
  incoming_value: string;
  kind: 'fill_empty' | 'conflict' | 'same';
}

export type SmartRowDecision = 'create' | 'fill_empty' | 'overwrite_pool' | 'skip' | 'force_create';

export interface SmartImportRow extends ImportPreviewRow {
  match_type: 'none' | 'exact_credit_code' | 'exact_name' | 'similar_name' | 'same_phone';
  existing_pool_status?: PoolStatus | null;
  diff_fields: ImportFieldDiff[];
  warnings: string[];
  confidence_score: number;
  decision: SmartRowDecision;
}

export interface SmartTransformResponse {
  session_id: string;
  batch_id: string;
  file_name: string;
  ai_mode: AiSourceLabel;
  ai_notice: string | null;
  summary: {
    total: number;
    new_count: number;
    matched_pool_count: number;
    matched_private_count: number;
    similar_count: number;
    warning_count: number;
  };
  rows: SmartImportRow[];
  template_file: {
    session_id: string;
    file_name: string;
    matched_columns: string[];
    empty_columns: string[];
    download_xlsx_url: string;
    download_csv_url: string;
  };
}

export interface DashboardData {
  mode: 'postgres' | 'supabase' | 'local';
  panel: 'boss' | 'admin' | 'sales';
  user: UserProfile;
  stats: {
    pool_available_count: number;
    today_new_count: number;
    my_hold_count: number;
    my_protected_count: number;
    my_warning_count: number;
    default_max_hold: number;
    // 商用经营指标
    total_contract_amount?: number;
    total_paid_amount?: number;
    pipeline_amount?: number;
    expiring_subscriptions_count?: number;
    unclaimed_groups_count?: number;
    todo_tasks_count?: number;
  };
  warning_customers: MyCustomerItem[];
  recent_logs: CustomerPoolLog[];
  upcoming_tasks?: CrmTask[];
  boss_summary?: {
    total_contract_amount: number;
    total_paid_amount: number;
    unpaid_amount: number;
    collection_rate: number;
    pipeline_amount: number;
    weighted_pipeline_amount: number;
    won_count: number;
    active_subscriptions: number;
    expiring_subscriptions: number;
    unclaimed_groups_count: number;
    funnel: Array<{ stage: OpportunityStage; label: string; count: number; amount: number; probability: number }>;
    product_revenue: Array<{ name: string; sku_code: string; amount: number; count: number }>;
    team_ranking: Array<{
      team_id: string;
      team_name: string;
      manager_name: string | null;
      member_count: number;
      hold_count: number;
      hold_capacity: number;
      protected_count: number;
      opportunity_amount: number;
      contract_amount: number;
      paid_amount: number;
      monthly_target: number;
      completion_rate: number;
    }>;
    sales_ranking: Array<{
      user_id: string;
      full_name: string;
      hold_count: number;
      protected_count: number;
      opportunity_amount: number;
      contract_amount: number;
      paid_amount: number;
      followup_count: number;
    }>;
    pool_health: {
      in_pool: number;
      claimed: number;
      protected: number;
      invalid: number;
    };
    recent_contracts: Contract[];
  };
  admin_summary?: {
    active_users_count: number;
    disabled_users_count: number;
    locked_users_count: number;
    pending_codes_count: number;
    recent_codes: LoginVerificationCodeRecord[];
    ai_status: {
      enabled: boolean;
      provider_type: AiProviderType;
      model: string;
      has_api_key: boolean;
      api_key_masked: string | null;
      source: 'admin_saved' | 'env' | 'none';
    };
    pools_count: number;
    overdue_reclaim_count: number;
    unclaimed_groups_count: number;
    import_batches_count: number;
    recent_import_batches: ImportBatchRecord[];
  };
  my_team?: {
    id: string;
    name: string;
    manager_id: string | null;
    manager_name: string | null;
    member_count: number;
  } | null;
  sales_manager_summary?: {
    team_names: string[];
    team_pool_id?: string | null;
    team_pool_name?: string | null;
    member_count: number;
    manager_hold_count: number;
    manager_max_hold: number;
    members_hold_count: number;
    members_max_hold: number;
    team_total_hold_count: number;
    team_total_max_hold: number;
    team_hold_count: number;
    team_protected_count: number;
    team_warning_count: number;
    team_monthly_target: number;
    team_contract_amount: number;
    team_paid_amount: number;
    team_pipeline_amount: number;
    members: TeamMemberQuotaStat[];
  };
}

export const ROLE_LABELS: Record<AppRole, string> = {
  boss: '老板',
  admin: '系统管理员',
  sales_manager: '销售主管',
  sales: '普通销售',
  cs: '实施客服',
  finance: '财务',
};

export const POOL_STATUS_LABELS: Record<PoolStatus, string> = {
  in_pool: '公海待认领',
  claimed: '跟进中',
  protected: '重点保护 / 已成交',
  invalid: '无效归档',
};

export const STAGE_LABELS: Record<CustomerStage, string> = {
  lead: '线索',
  demo: '演示',
  trial: '试用',
  won: '已成交',
  lost: '流失',
};

export const FOLLOW_TYPE_LABELS: Record<FollowType, string> = {
  phone: '电话沟通',
  wechat: '企业微信',
  visit: '上门拜访',
  demo: '产品演示',
  email: '邮件沟通',
  note: '内部备忘',
};

export const ACTION_LABELS: Record<PoolAction, string> = {
  import_to_pool: '批量导表入池',
  manual_add: '手工录入',
  claim: '从公海认领',
  release: '主动释放回池',
  auto_reclaim_no_first_follow: '未首跟自动回收',
  auto_reclaim_inactive: '超期无跟进回收',
  admin_assign: '主管指派/交接',
  admin_reclaim: '主管强制回收',
  protect: '重点保护加锁',
  unprotect: '解除保护',
  mark_invalid: '标记无效',
};

export const ENTITY_TYPES = ['持证代账机构', '无证财税代理', '自用企业', '渠道合作', '无效主体'] as const;
export const INTENDED_PRODUCTS = ['乐智蜂代账版', 'AI开票独立版', '代账+AI开票双品', '待挖掘'] as const;
export const LEAD_SOURCES = ['泉州摸底名单', '企查查筛选', '渠道推荐', '官网试用', '历史老表格', '手工录入'] as const;
export const REGION_OPTIONS: Record<string, Record<string, string[]>> = {
  福建省: {
    泉州市: ['丰泽区', '鲤城区', '洛江区', '晋江市', '石狮市', '南安市', '惠安县', '安溪县', '永春县', '德化县'],
    厦门市: ['思明区', '湖里区', '集美区', '海沧区', '同安区', '翔安区'],
    福州市: ['鼓楼区', '台江区', '仓山区', '晋安区', '闽侯县'],
    漳州市: ['芗城区', '龙文区', '龙海区'],
  },
  广东省: {
    深圳市: ['南山区', '福田区', '宝安区', '龙岗区'],
    广州市: ['天河区', '海珠区', '白云区', '越秀区'],
  },
};

// =============================================================================
// 商用全链路扩展类型（002）
// =============================================================================

export type OpportunityStage = 'qualification' | 'demo' | 'trial' | 'negotiation' | 'won' | 'lost';
export type ContractStatus = 'draft' | 'active' | 'completed' | 'terminated';
export type PaymentMethod = 'bank_transfer' | 'wechat_pay' | 'alipay' | 'other';
export type SubscriptionStatus = 'trial' | 'active' | 'grace' | 'expired' | 'frozen';
export type WechatGroupStatus = 'unclaimed' | 'bound' | 'unbound';
export type TaxBureauStatus = 'pending' | 'bound' | 'error';
export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'todo' | 'done';

export interface ProductSku {
  id: string;
  product_code: string;
  sku_code: string;
  name: string;
  billing_unit: string;
  unit_price: number;
  menu_template: string[];
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Opportunity {
  id: string;
  customer_id: string;
  company_name?: string;
  owner_id: string;
  owner_name?: string;
  title: string;
  product_codes: string[];
  amount: number;
  stage: OpportunityStage;
  probability: number;
  expected_close_date: string | null;
  lost_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContractItem {
  sku_code: string;
  name: string;
  qty: number;
  unit_price: number;
  amount: number;
}

export interface Contract {
  id: string;
  contract_no: string;
  customer_id: string;
  company_name?: string;
  opportunity_id: string | null;
  owner_id: string;
  owner_name?: string;
  title: string;
  items: ContractItem[];
  total_amount: number;
  paid_amount: number;
  invoiced_amount: number;
  invoice_no: string | null;
  status: ContractStatus;
  signed_date: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
  payments?: PaymentRecord[];
}

export interface PaymentRecord {
  id: string;
  contract_id: string;
  customer_id: string;
  amount: number;
  payment_method: PaymentMethod;
  paid_at: string;
  recorded_by: string | null;
  recorded_by_name?: string | null;
  remark: string | null;
  created_at: string;
}

export interface Subscription {
  id: string;
  customer_id: string;
  company_name?: string;
  tenant_id: string;
  product_code: string;
  sku_code: string;
  product_name: string;
  status: SubscriptionStatus;
  quota_unit: string;
  quota_total: number;
  quota_used: number;
  start_at: string;
  end_at: string;
  grace_until: string | null;
  menu_codes: string[];
  created_at: string;
  updated_at: string;
  days_until_expire?: number;
  is_expiring_soon?: boolean;
  is_quota_low?: boolean;
}

export interface EntitlementSnapshot {
  tenant_id: string;
  customer_id: string;
  company_name: string;
  generated_at: string;
  active_products: Array<{
    product_code: string;
    sku_code: string;
    product_name: string;
    status: SubscriptionStatus;
    end_at: string;
    quota_remaining: number;
    quota_unit: string;
  }>;
  granted_menu_codes: string[];
  has_bookkeeping_access: boolean;
  has_ai_invoice_access: boolean;
}

export interface BoundWechatGroup {
  id: string;
  group_id: string;
  group_name: string;
  customer_id: string | null;
  company_name?: string | null;
  tenant_id: string | null;
  status: WechatGroupStatus;
  bind_code: string | null;
  tax_bureau_status: TaxBureauStatus;
  bound_by: string | null;
  bound_by_name?: string | null;
  bound_at: string | null;
  remark: string | null;
  created_at: string;
  updated_at: string;
}

export interface CrmTask {
  id: string;
  customer_id: string | null;
  company_name?: string | null;
  opportunity_id: string | null;
  assignee_id: string;
  assignee_name?: string;
  title: string;
  due_at: string;
  priority: TaskPriority;
  status: TaskStatus;
  completed_at: string | null;
  remark: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImportBatchRecord {
  id: string;
  file_name: string;
  template_file_name?: string | null;
  pool_id: string | null;
  pool_name?: string | null;
  operator_id: string | null;
  operator_name?: string | null;
  ai_mode: string;
  total_rows: number;
  inserted_count: number;
  filled_count: number;
  skipped_count: number;
  protected_count: number;
  created_at: string;
}

export interface Customer360Data {
  customer: Customer & {
    pool_name: string;
    owner_name: string | null;
    is_phone_masked: boolean;
    can_edit: boolean;
  };
  contacts: Array<CustomerContact & { is_phone_masked: boolean }>;
  followups: CustomerFollowup[];
  pool_logs: CustomerPoolLog[];
  opportunities: Opportunity[];
  contracts: Contract[];
  subscriptions: Subscription[];
  wechat_groups: BoundWechatGroup[];
  tasks: CrmTask[];
  entitlement_snapshot: EntitlementSnapshot | null;
}

export interface GlobalSearchHit {
  id: string;
  company_name: string;
  credit_code: string | null;
  pool_status: PoolStatus;
  owner_name: string | null;
  phone_masked: string | null;
  city: string | null;
}

export interface AnalyticsData {
  scope: 'company' | 'team' | 'personal';
  team_name?: string | null;
  overview: {
    total_contract_amount: number;
    total_paid_amount: number;
    collection_rate: number;
    pipeline_amount: number;
    weighted_pipeline_amount: number;
    won_count: number;
    active_subscriptions: number;
    expiring_subscriptions: number;
  };
  funnel: Array<{ stage: OpportunityStage; label: string; count: number; amount: number; probability: number }>;
  product_revenue: Array<{ name: string; sku_code: string; amount: number; count: number }>;
  team_ranking?: Array<{
    team_id: string;
    team_name: string;
    manager_name: string | null;
    member_count: number;
    hold_count: number;
    hold_capacity: number;
    protected_count: number;
    opportunity_amount: number;
    contract_amount: number;
    paid_amount: number;
    monthly_target: number;
    completion_rate: number;
  }>;
  sales_ranking: Array<{
    user_id: string;
    full_name: string;
    hold_count: number;
    protected_count: number;
    opportunity_amount: number;
    contract_amount: number;
    paid_amount: number;
    followup_count: number;
  }>;
  source_breakdown: Array<{ source: string; total: number; converted: number }>;
  pool_health: {
    in_pool: number;
    claimed: number;
    protected: number;
    invalid: number;
  };
}

export const OPP_STAGE_LABELS: Record<OpportunityStage, string> = {
  qualification: '初步接洽',
  demo: '需求演示',
  trial: '产品试用',
  negotiation: '报价谈判',
  won: '赢单成交',
  lost: '输单关闭',
};

export const OPP_STAGE_PROBABILITY: Record<OpportunityStage, number> = {
  qualification: 10,
  demo: 30,
  trial: 60,
  negotiation: 80,
  won: 100,
  lost: 0,
};

export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  draft: '草稿待签',
  active: '履行中',
  completed: '已结清完结',
  terminated: '已终止',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank_transfer: '对公转账',
  wechat_pay: '微信支付',
  alipay: '支付宝',
  other: '其他方式',
};

export const SUB_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trial: '试用中',
  active: '生效中',
  grace: '宽限期',
  expired: '已到期',
  frozen: '已冻结',
};

export const MENU_CODE_LABELS: Record<string, string> = {
  dashboard: '代账工作台',
  bookkeeping_ledger: '智能账套记账',
  tax_withhold: '扣缴端下载/报税',
  client_accounts: '代账客户管理',
  billing_basic: '代账收费提醒',
  multi_branch: '多门店管理',
  analytics: '经营报表',
  invoice_dashboard: 'AI开票工作台',
  ai_invoice_issue: 'AI识别开票',
  ai_invoice_audit: '发票智能审核',
  wechat_bot_group: '微信群机器人',
  invoice_quota: '开票额度管理',
};

export const WECHAT_STATUS_LABELS: Record<WechatGroupStatus, string> = {
  unclaimed: '待认领群池',
  bound: '已绑定租户',
  unbound: '已解绑',
};

export const TAX_BUREAU_LABELS: Record<TaxBureauStatus, string> = {
  pending: '待绑定税局',
  bound: '税局已连通',
  error: '绑定异常',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: '高优',
  medium: '普通',
  low: '低优',
};
