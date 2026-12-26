import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BoundWechatGroup,
  CallDncRecord,
  CallRecord,
  Contract,
  ContractAttachment,
  CrmTask,
  Customer,
  CustomerContact,
  CustomerFollowup,
  CustomerPool,
  CustomerPoolLog,
  ImportBatchRecord,
  ImportMappingTemplate,
  LoginVerificationCodeRecord,
  Opportunity,
  OutboundCampaign,
  OutboundCampaignTarget,
  OutboundScript,
  OutboundSeatBinding,
  PaymentRecord,
  ProductSku,
  SalesTeam,
  SavedFilterView,
  StoredAiConfig,
  StoredOutboundConfig,
  StoredUserProfile,
  Subscription,
} from './types';

export interface LocalDbState {
  sales_teams: SalesTeam[];
  user_profiles: StoredUserProfile[];
  customer_pools: CustomerPool[];
  customers: Customer[];
  customer_contacts: CustomerContact[];
  customer_followups: CustomerFollowup[];
  customer_pool_logs: CustomerPoolLog[];
  saved_filter_views: SavedFilterView[];
  // 商用全链路扩展表（002）
  products: ProductSku[];
  opportunities: Opportunity[];
  contracts: Contract[];
  payment_records: PaymentRecord[];
  subscriptions: Subscription[];
  bound_wechat_groups: BoundWechatGroup[];
  crm_tasks: CrmTask[];
  import_batches: ImportBatchRecord[];
  webhook_idempotency: Array<{ key: string; event_type: string; response_json: unknown; created_at: string }>;
  // AI 智能导表与模型配置（003）
  import_mapping_templates: ImportMappingTemplate[];
  contract_attachments: ContractAttachment[];
  ai_provider_config: StoredAiConfig | null;
  // 手机号登录与一次性验证码（004）
  login_verification_codes: LoginVerificationCodeRecord[];
  // 智能外呼中心（017）
  outbound_provider_config: StoredOutboundConfig | null;
  outbound_seat_bindings: OutboundSeatBinding[];
  outbound_scripts: OutboundScript[];
  outbound_campaigns: OutboundCampaign[];
  outbound_campaign_targets: OutboundCampaignTarget[];
  call_records: CallRecord[];
  call_dnc_blacklist: CallDncRecord[];
}

export const DEFAULT_SEED_PASSWORD = process.env.DEFAULT_SEED_PASSWORD || 'Lzf@123456';

function seedHashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export const DEMO_USERS = {
  SYS_ADMIN: '00000000-0000-4000-8000-000000000000',
  BOSS: '00000000-0000-4000-8000-000000000001',
  ADMIN: '00000000-0000-4000-8000-000000000001', // 向后兼容旧引用（老板，现为 boss 角色）
  MANAGER: '00000000-0000-4000-8000-000000000002',
  ZHANG: '00000000-0000-4000-8000-000000000003',
  LI: '00000000-0000-4000-8000-000000000004',
  CS: '00000000-0000-4000-8000-000000000005',
} as const;

export const DEFAULT_USER_PHONES: Record<string, string> = {
  [DEMO_USERS.SYS_ADMIN]: '13800000000',
  [DEMO_USERS.BOSS]: '13800000001',
  [DEMO_USERS.MANAGER]: '13800000002',
  [DEMO_USERS.ZHANG]: '13800000003',
  [DEMO_USERS.LI]: '13800000004',
  [DEMO_USERS.CS]: '13800000005',
};

export const DEMO_POOLS = {
  DEFAULT: '10000000-0000-4000-8000-000000000001',
  QZ_AGENCY: '10000000-0000-4000-8000-000000000002',
  TEAM_SALES_1: '10000000-0000-4000-8000-000000000011',
  TEAM_SALES_2: '10000000-0000-4000-8000-000000000012',
} as const;

export const DEMO_TEAMS = {
  TEAM_1: '90000000-0000-4000-8000-000000000001',
  TEAM_2: '90000000-0000-4000-8000-000000000002',
} as const;

function getDbFilePath(): string {
  const custom = process.env.LOCAL_CRM_DB_PATH?.trim();
  if (custom) {
    return path.isAbsolute(custom) ? custom : path.join(process.cwd(), custom);
  }
  return path.join(process.cwd(), 'data', 'local-crm-db.json');
}

let mutexChain: Promise<unknown> = Promise.resolve();

function daysAgoIso(days: number, hoursOffset = 0): string {
  return new Date(Date.now() - (days * 24 + hoursOffset) * 60 * 60 * 1000).toISOString();
}

function daysFromNowIso(days: number, hoursOffset = 0): string {
  return new Date(Date.now() + (days * 24 + hoursOffset) * 60 * 60 * 1000).toISOString();
}

function dateOnlyFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function normName(name: string): string {
  return name.trim().replace(/[\s()（）·\-_.]+/g, '').toLowerCase();
}

export function createSeedData(): LocalDbState {
  const nowIso = new Date().toISOString();
  const defaultHash = seedHashPassword(DEFAULT_SEED_PASSWORD);
  const sales_teams: SalesTeam[] = [
    {
      id: DEMO_TEAMS.TEAM_1,
      name: '销售一部',
      description: '负责泉州及闽南重点区域代账与 AI 开票直客拓展。',
      manager_id: DEMO_USERS.MANAGER,
      manager_personal_hold_limit: 80,
      monthly_target: 100000,
      is_active: true,
      created_at: daysAgoIso(90),
      updated_at: nowIso,
    },
    {
      id: DEMO_TEAMS.TEAM_2,
      name: '销售二部',
      description: '负责渠道联运与成长型财税机构拓展。',
      manager_id: null,
      manager_personal_hold_limit: 80,
      monthly_target: 80000,
      is_active: true,
      created_at: daysAgoIso(85),
      updated_at: nowIso,
    },
  ];
  const user_profiles: StoredUserProfile[] = [
    {
      id: DEMO_USERS.SYS_ADMIN,
      full_name: '系统管理员',
      phone: DEFAULT_USER_PHONES[DEMO_USERS.SYS_ADMIN],
      role: 'admin',
      department: '系统运维部',
      is_active: true,
      password_hash: defaultHash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: daysAgoIso(95),
      updated_at: nowIso,
    },
    {
      id: DEMO_USERS.BOSS,
      full_name: '老板',
      phone: DEFAULT_USER_PHONES[DEMO_USERS.BOSS],
      role: 'boss',
      department: '总经办',
      is_active: true,
      password_hash: defaultHash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: daysAgoIso(90),
      updated_at: nowIso,
    },
    {
      id: DEMO_USERS.MANAGER,
      full_name: '林主管（销售）',
      phone: DEFAULT_USER_PHONES[DEMO_USERS.MANAGER],
      role: 'sales_manager',
      department: '销售一部',
      team_id: DEMO_TEAMS.TEAM_1,
      is_active: true,
      password_hash: defaultHash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: daysAgoIso(85),
      updated_at: nowIso,
    },
    {
      id: DEMO_USERS.ZHANG,
      full_name: '张三（销售）',
      phone: DEFAULT_USER_PHONES[DEMO_USERS.ZHANG],
      role: 'sales',
      department: '销售一部',
      team_id: DEMO_TEAMS.TEAM_1,
      is_active: true,
      password_hash: defaultHash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: daysAgoIso(60),
      updated_at: nowIso,
    },
    {
      id: DEMO_USERS.LI,
      full_name: '李四（销售）',
      phone: DEFAULT_USER_PHONES[DEMO_USERS.LI],
      role: 'sales',
      department: '销售二部',
      team_id: DEMO_TEAMS.TEAM_2,
      is_active: true,
      password_hash: defaultHash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: daysAgoIso(55),
      updated_at: nowIso,
    },
    {
      id: DEMO_USERS.CS,
      full_name: '王客服（实施）',
      phone: DEFAULT_USER_PHONES[DEMO_USERS.CS],
      role: 'cs',
      department: '实施交付组',
      is_active: true,
      password_hash: defaultHash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: daysAgoIso(50),
      updated_at: nowIso,
    },
  ];

  const customer_pools: CustomerPool[] = [
    {
      id: DEMO_POOLS.DEFAULT,
      code: 'default_pool',
      name: '公共总客户池',
      description: '全员可见可筛选的默认公共客户池，承接 AI 导表复核入池与手工录入线索。',
      team_id: null,
      is_active: true,
      max_hold_count: 50,
      manager_max_hold_count: 80,
      daily_claim_limit: 20,
      first_follow_days: 3,
      inactive_reclaim_days: 14,
      warn_before_days: 3,
      cooldown_days: 7,
      mask_phone_in_pool: true,
      allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
      created_at: daysAgoIso(60),
      updated_at: nowIso,
    },
    {
      id: DEMO_POOLS.QZ_AGENCY,
      code: 'qz_agency_pool',
      name: '泉州持证代账专项池',
      description: '聚焦泉州各区县持证代账机构摸底名单，首跟要求更严格（2天内首跟，10天无跟进回收）。',
      team_id: null,
      is_active: true,
      max_hold_count: 30,
      manager_max_hold_count: 50,
      daily_claim_limit: 15,
      first_follow_days: 2,
      inactive_reclaim_days: 10,
      warn_before_days: 2,
      cooldown_days: 7,
      mask_phone_in_pool: true,
      allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
      created_at: daysAgoIso(45),
      updated_at: nowIso,
    },
    {
      id: DEMO_POOLS.TEAM_SALES_1,
      code: 'team_pool_sales_1',
      name: '销售一部专属客户池',
      description: '销售一部独立客户池，仅销售一部成员与老板/管理员可见，主管可上传导入至本池。',
      team_id: DEMO_TEAMS.TEAM_1,
      is_active: true,
      max_hold_count: 50,
      manager_max_hold_count: 80,
      daily_claim_limit: 20,
      first_follow_days: 3,
      inactive_reclaim_days: 14,
      warn_before_days: 3,
      cooldown_days: 7,
      mask_phone_in_pool: true,
      allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
      created_at: daysAgoIso(30),
      updated_at: nowIso,
    },
    {
      id: DEMO_POOLS.TEAM_SALES_2,
      code: 'team_pool_sales_2',
      name: '销售二部专属客户池',
      description: '销售二部独立客户池，仅销售二部成员与老板/管理员可见，主管可上传导入至本池。',
      team_id: DEMO_TEAMS.TEAM_2,
      is_active: true,
      max_hold_count: 50,
      manager_max_hold_count: 80,
      daily_claim_limit: 20,
      first_follow_days: 3,
      inactive_reclaim_days: 14,
      warn_before_days: 3,
      cooldown_days: 7,
      mask_phone_in_pool: true,
      allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
      created_at: daysAgoIso(30),
      updated_at: nowIso,
    },
  ];

  const rawCustomers: Array<{
    id: string;
    pool_id: string;
    pool_status: Customer['pool_status'];
    owner_id: string | null;
    claimed_at: string | null;
    first_follow_at: string | null;
    last_follow_at: string | null;
    reclaim_exempt?: boolean;
    reclaim_exempt_reason?: string | null;
    reclaim_count?: number;
    credit_code: string | null;
    company_name: string;
    entity_type: string;
    taxpayer_type: string;
    intended_products: string[];
    tier: Customer['tier'];
    stage: Customer['stage'];
    ai_tags: string[];
    custom_tags?: string[];
    ai_reason: string;
    province: string;
    city: string;
    district: string;
    lead_source: string;
    created_at: string;
    contact: { name: string; role_title: string; phone: string; wechat_id?: string };
    public_followup?: { content: string; author_id: string; created_at: string };
    private_followup?: { content: string; author_id: string; created_at: string; is_public?: boolean };
  }> = [
    // 12 家公海待认领客户（覆盖多区县、主体、产品、分级、标签）
    {
      id: '20000000-0000-4000-8000-000000000001',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350503MA31A00101',
      company_name: '泉州丰泽恒信代理记账有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['代账+AI开票双品'],
      tier: 'A',
      stage: 'lead',
      ai_tags: ['百户以上机构', '高开票量', '泉州重点'],
      ai_reason: '具备财政局代账许可，服务小微企业约 220 户，AI 开票与代账增效需求极高。',
      province: '福建省',
      city: '泉州市',
      district: '丰泽区',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(0, 2),
      contact: { name: '陈建华', role_title: '老板', phone: '13859710101', wechat_id: 'qz_hx_boss' },
      public_followup: { content: '前任沟通：老板对 AI 开票自动审单有兴趣，建议带演示案例再约。', author_id: DEMO_USERS.LI, created_at: daysAgoIso(18) },
    },
    {
      id: '20000000-0000-4000-8000-000000000002',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350582MA31A00202',
      company_name: '晋江市嘉誉财税咨询服务有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'A',
      stage: 'lead',
      ai_tags: ['鞋服客户群', '微信群开票高频'],
      ai_reason: '晋江鞋服外贸客户集中，日常微信群开票沟通频繁，优先推荐独立版 AI 开票切入。',
      province: '福建省',
      city: '泉州市',
      district: '晋江市',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(0, 5),
      contact: { name: '吴晓梅', role_title: '财务主管', phone: '13959820202' },
    },
    {
      id: '20000000-0000-4000-8000-000000000003',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350581MA31A00303',
      company_name: '石狮市启航会计事务所有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '小规模纳税人',
      intended_products: ['乐智蜂代账版'],
      tier: 'B',
      stage: 'lead',
      ai_tags: ['传统手工记账', '有换软件意向'],
      ai_reason: '现用老旧本地单机版代账软件，多人协作效率低，适合推荐共生云代账版。',
      province: '福建省',
      city: '泉州市',
      district: '石狮市',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(2),
      contact: { name: '蔡志明', role_title: '老板', phone: '13600730303' },
    },
    {
      id: '20000000-0000-4000-8000-000000000004',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350502MA31A00404',
      company_name: '泉州鲤城区鑫盛企业管理咨询有限公司',
      entity_type: '无证财税代理',
      taxpayer_type: '小规模纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'B',
      stage: 'lead',
      ai_tags: ['轻资产团队', '价格敏感'],
      ai_reason: '无代账许可证，主打工商注册与开票代办，独立版 AI 开票门槛低易成交。',
      province: '福建省',
      city: '泉州市',
      district: '鲤城区',
      lead_source: '企查查筛选',
      created_at: daysAgoIso(3),
      contact: { name: '郑丽华', role_title: '负责人', phone: '15960540404' },
    },
    {
      id: '20000000-0000-4000-8000-000000000005',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350583MA31A00505',
      company_name: '南安市闽南财税服务有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['代账+AI开票双品'],
      tier: 'A',
      stage: 'lead',
      ai_tags: ['水暖卫浴客群', '多门店'],
      ai_reason: '南安水暖产业带头部代账机构，拥有 3 个业务小组，适合双品打包切入。',
      province: '福建省',
      city: '泉州市',
      district: '南安市',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(1),
      contact: { name: '黄国强', role_title: '总经理', phone: '13799550505' },
    },
    {
      id: '20000000-0000-4000-8000-000000000006',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350521MA31A00606',
      company_name: '惠安县宏达石业贸易有限公司',
      entity_type: '自用企业',
      taxpayer_type: '一般纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'B',
      stage: 'lead',
      ai_tags: ['专职开票岗', '单月超300张'],
      ai_reason: '企业自设财务部，石材贸易开票频繁，独立版 AI 开票可显著减少手工录入错误。',
      province: '福建省',
      city: '泉州市',
      district: '惠安县',
      lead_source: '官网试用',
      created_at: daysAgoIso(4),
      contact: { name: '张文静', role_title: '开票员', phone: '18059760606' },
    },
    {
      id: '20000000-0000-4000-8000-000000000007',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350524MA31A00707',
      company_name: '安溪茶乡财税代理中心',
      entity_type: '无证财税代理',
      taxpayer_type: '小规模纳税人',
      intended_products: ['待挖掘'],
      tier: 'C',
      stage: 'lead',
      ai_tags: ['长尾培育', '电商茶企客户'],
      ai_reason: '服务规模约 40 户中小茶企，建议先以低成本体验活动触达培育。',
      province: '福建省',
      city: '泉州市',
      district: '安溪县',
      lead_source: '历史老表格',
      created_at: daysAgoIso(8),
      contact: { name: '许明哲', role_title: '老板', phone: '13559170707' },
    },
    {
      id: '20000000-0000-4000-8000-000000000008',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350203MA31A00808',
      company_name: '厦门思明智汇云财税科技有限公司',
      entity_type: '渠道合作',
      taxpayer_type: '一般纳税人',
      intended_products: ['代账+AI开票双品'],
      tier: 'A',
      stage: 'lead',
      ai_tags: ['软件代理商', '闽南资源丰富'],
      ai_reason: '厦门本地 ERP/财务软件渠道商，可洽谈乐智蜂双品区域联运合作。',
      province: '福建省',
      city: '厦门市',
      district: '思明区',
      lead_source: '渠道推荐',
      created_at: daysAgoIso(2),
      contact: { name: '刘伟东', role_title: '渠道总监', phone: '18959280808' },
    },
    {
      id: '20000000-0000-4000-8000-000000000009',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: null,
      company_name: '泉州洛江区诚意会计服务部',
      entity_type: '持证代账机构',
      taxpayer_type: '小规模纳税人',
      intended_products: ['乐智蜂代账版'],
      tier: 'B',
      stage: 'lead',
      ai_tags: ['税号待补全', '历史老客户线索'],
      ai_reason: '历史表格导入无统一社会信用代码，已标注「待补全」，联系时需核实营业执照。',
      province: '福建省',
      city: '泉州市',
      district: '洛江区',
      lead_source: '历史老表格',
      created_at: daysAgoIso(10),
      contact: { name: '庄雅琴', role_title: '财务', phone: '13159090909' },
    },
    {
      id: '20000000-0000-4000-8000-000000000010',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350102MA31A01010',
      company_name: '福州鼓楼聚力财务咨询有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'B',
      stage: 'lead',
      ai_tags: ['福州拓客', '多群协作'],
      ai_reason: '具备一定跨城扩客潜力，适合以独立版 AI 开票进行标准化线上演示。',
      province: '福建省',
      city: '福州市',
      district: '鼓楼区',
      lead_source: '企查查筛选',
      created_at: daysAgoIso(5),
      contact: { name: '林晨', role_title: '老板', phone: '15060101010' },
    },
    {
      id: '20000000-0000-4000-8000-000000000011',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350525MA31A01111',
      company_name: '永春县达通商贸有限公司',
      entity_type: '自用企业',
      taxpayer_type: '一般纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'C',
      stage: 'lead',
      ai_tags: ['农产品批零'],
      ai_reason: '单量适中，需进一步确认开票频次与税局 UKey 绑定方式。',
      province: '福建省',
      city: '泉州市',
      district: '永春县',
      lead_source: '企查查筛选',
      created_at: daysAgoIso(7),
      contact: { name: '康敏', role_title: '财务', phone: '13358311111' },
    },
    {
      id: '20000000-0000-4000-8000-000000000012',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'in_pool',
      owner_id: null,
      claimed_at: null,
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350526MA31A01212',
      company_name: '德化县陶瓷之光代理记账有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['代账+AI开票双品'],
      tier: 'B',
      stage: 'lead',
      ai_tags: ['陶瓷出口退税', '德化重点'],
      ai_reason: '聚焦陶瓷外贸与电商企业，出口开票与进销项管理需求清晰。',
      province: '福建省',
      city: '泉州市',
      district: '德化县',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(0, 1),
      reclaim_count: 1,
      contact: { name: '苏庆丰', role_title: '老板', phone: '18659521212' },
    },

    // 4 家跟进中（claimed）：包含预警与超期样本，便于演示保活与自动回收
    {
      id: '20000000-0000-4000-8000-000000000013',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'claimed',
      owner_id: DEMO_USERS.ZHANG,
      claimed_at: daysAgoIso(2, 6), // 距离 3 天首跟上限仅剩不足 1 天（触发预警！）
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350503MA31B01313',
      company_name: '泉州丰泽领航代理记账有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['代账+AI开票双品'],
      tier: 'A',
      stage: 'lead',
      ai_tags: ['高潜首跟预警', '泉州重点'],
      ai_reason: '客户规模 180 户，需尽快完成首次触达防自动掉回公海。',
      province: '福建省',
      city: '泉州市',
      district: '丰泽区',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(15),
      contact: { name: '陈明远', role_title: '老板', phone: '13859731313', wechat_id: 'lh_chen' },
    },
    {
      id: '20000000-0000-4000-8000-000000000014',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'claimed',
      owner_id: DEMO_USERS.ZHANG,
      claimed_at: daysAgoIso(18),
      first_follow_at: daysAgoIso(17),
      last_follow_at: daysAgoIso(12, 8), // 14 天回收期仅剩 1.6 天（触发日常无跟进预警！）
      credit_code: '91350582MA31B01414',
      company_name: '晋江宏图会计事务所有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'B',
      stage: 'demo',
      ai_tags: ['已演示待报价'],
      ai_reason: '已完成线上演示，等待对方内部讨论预算。',
      province: '福建省',
      city: '泉州市',
      district: '晋江市',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(25),
      contact: { name: '林芳', role_title: '财务负责人', phone: '13959841414' },
      private_followup: { content: '已完成 40 分钟 AI 开票演示，客户反馈识别准确率不错，等周五老板拍板。', author_id: DEMO_USERS.ZHANG, created_at: daysAgoIso(12, 8), is_public: false },
    },
    {
      id: '20000000-0000-4000-8000-000000000015',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'claimed',
      owner_id: DEMO_USERS.ZHANG,
      claimed_at: daysAgoIso(6), // 已超过 3 天未首跟，用于演示/测试自动回收
      first_follow_at: null,
      last_follow_at: null,
      credit_code: '91350502MA31B01515',
      company_name: '泉州鲤城博达财税代理有限公司',
      entity_type: '无证财税代理',
      taxpayer_type: '小规模纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'C',
      stage: 'lead',
      ai_tags: ['超期未首跟样本'],
      ai_reason: '认领后超过 3 天未完成首跟，管理台执行自动回收扫描时将退回公海。',
      province: '福建省',
      city: '泉州市',
      district: '鲤城区',
      lead_source: '企查查筛选',
      created_at: daysAgoIso(12),
      contact: { name: '王建军', role_title: '老板', phone: '13659051515' },
    },
    {
      id: '20000000-0000-4000-8000-000000000016',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'claimed',
      owner_id: DEMO_USERS.LI,
      claimed_at: daysAgoIso(3),
      first_follow_at: daysAgoIso(2),
      last_follow_at: daysAgoIso(1),
      credit_code: '91350581MA31B01616',
      company_name: '石狮市鼎诚代账服务有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['乐智蜂代账版'],
      tier: 'A',
      stage: 'trial',
      ai_tags: ['试用进行中'],
      ai_reason: '正在试用共生云代账版，下周跟进转正方案。',
      province: '福建省',
      city: '泉州市',
      district: '石狮市',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(10),
      contact: { name: '杨淑芬', role_title: '老板', phone: '13799561616' },
      private_followup: { content: '已开通 14 天试用账套，客户导入了 15 户测试企业。', author_id: DEMO_USERS.LI, created_at: daysAgoIso(1), is_public: false },
    },

    // 2 家重点保护 / 已成交客户（protected，不占持有额度，免自动回收）
    {
      id: '20000000-0000-4000-8000-000000000017',
      pool_id: DEMO_POOLS.DEFAULT,
      pool_status: 'protected',
      owner_id: DEMO_USERS.ZHANG,
      claimed_at: daysAgoIso(40),
      first_follow_at: daysAgoIso(39),
      last_follow_at: daysAgoIso(20),
      reclaim_exempt: true,
      reclaim_exempt_reason: '已签约 AI 开票独立版年付合同（免回收、不占额度）',
      credit_code: '91350503MA31C01717',
      company_name: '泉州惠安华瑞财税咨询有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['AI开票独立版'],
      tier: 'A',
      stage: 'won',
      ai_tags: ['已成交年付', '增购代账潜力'],
      ai_reason: '老客户活跃度高，后续可推荐增购乐智蜂代账版。',
      province: '福建省',
      city: '泉州市',
      district: '惠安县',
      lead_source: '泉州摸底名单',
      created_at: daysAgoIso(45),
      contact: { name: '王志强', role_title: '老板', phone: '13705971717', wechat_id: 'hr_wang' },
      private_followup: { content: '已完成正式权益开通并拉群交付。', author_id: DEMO_USERS.ZHANG, created_at: daysAgoIso(20), is_public: true },
    },
    {
      id: '20000000-0000-4000-8000-000000000018',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      pool_status: 'protected',
      owner_id: DEMO_USERS.LI,
      claimed_at: daysAgoIso(50),
      first_follow_at: daysAgoIso(49),
      last_follow_at: daysAgoIso(15),
      reclaim_exempt: true,
      reclaim_exempt_reason: '双品战略标杆客户',
      credit_code: '91350583MA31C01818',
      company_name: '南安市诚信联合代理记账有限公司',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['代账+AI开票双品'],
      tier: 'A',
      stage: 'won',
      ai_tags: ['标杆客户', '双品已购'],
      ai_reason: '已完成代账 + AI 开票双品上线交付。',
      province: '福建省',
      city: '泉州市',
      district: '南安市',
      lead_source: '渠道推荐',
      created_at: daysAgoIso(55),
      contact: { name: '洪嘉伟', role_title: '总经理', phone: '15860381818' },
    },
  ];

  const customers: Customer[] = [];
  const customer_contacts: CustomerContact[] = [];
  const customer_followups: CustomerFollowup[] = [];
  const customer_pool_logs: CustomerPoolLog[] = [];

  rawCustomers.forEach((item, idx) => {
    const seq = String(idx + 1).padStart(2, '0');
    customers.push({
      id: item.id,
      tenant_id: `30000000-0000-4000-8000-0000000000${seq}`,
      pool_id: item.pool_id,
      pool_status: item.pool_status,
      owner_id: item.owner_id,
      claimed_at: item.claimed_at,
      first_follow_at: item.first_follow_at,
      last_follow_at: item.last_follow_at,
      reclaim_exempt: Boolean(item.reclaim_exempt),
      reclaim_exempt_reason: item.reclaim_exempt_reason ?? null,
      reclaim_warned_at: null,
      reclaim_count: item.reclaim_count ?? 0,
      credit_code: item.credit_code,
      company_name: item.company_name,
      normalized_company_name: normName(item.company_name),
      entity_type: item.entity_type,
      taxpayer_type: item.taxpayer_type,
      intended_products: item.intended_products,
      tier: item.tier,
      stage: item.stage,
      ai_tags: item.ai_tags,
      custom_tags: item.custom_tags ?? [],
      ai_reason: item.ai_reason,
      province: item.province,
      city: item.city,
      district: item.district,
      lead_source: item.lead_source,
      import_batch_id: null,
      created_by: DEMO_USERS.ADMIN,
      created_at: item.created_at,
      updated_at: item.created_at,
      deleted_at: null,
    });

    customer_contacts.push({
      id: `40000000-0000-4000-8000-0000000000${seq}`,
      customer_id: item.id,
      name: item.contact.name,
      role_title: item.contact.role_title,
      phone: item.contact.phone,
      wechat_id: item.contact.wechat_id ?? null,
      is_primary: true,
      created_at: item.created_at,
      updated_at: item.created_at,
    });

    if (item.public_followup) {
      customer_followups.push({
        id: `50000000-0000-4000-8000-0000000000${seq}`,
        customer_id: item.id,
        author_id: item.public_followup.author_id,
        follow_type: 'phone',
        content: item.public_followup.content,
        next_follow_at: null,
        is_public_summary: true,
        created_at: item.public_followup.created_at,
      });
    }

    if (item.private_followup) {
      customer_followups.push({
        id: `51000000-0000-4000-8000-0000000000${seq}`,
        customer_id: item.id,
        author_id: item.private_followup.author_id,
        follow_type: 'demo',
        content: item.private_followup.content,
        next_follow_at: null,
        is_public_summary: Boolean(item.private_followup.is_public),
        created_at: item.private_followup.created_at,
      });
    }

    customer_pool_logs.push({
      id: `60000000-0000-4000-8000-0000000000${seq}`,
      customer_id: item.id,
      pool_id: item.pool_id,
      action: item.pool_status === 'in_pool' ? 'import_to_pool' : item.pool_status === 'protected' ? 'protect' : 'claim',
      operator_id: item.owner_id ?? DEMO_USERS.ADMIN,
      from_owner_id: null,
      to_owner_id: item.owner_id,
      reason:
        item.pool_status === 'in_pool'
          ? '初始摸底名单入池'
          : item.pool_status === 'protected'
            ? item.reclaim_exempt_reason ?? '签约重点保护'
            : '从公共客户池认领',
      cooldown_until: null,
      metadata: {},
      created_at: item.claimed_at ?? item.created_at,
    });
  });

  const saved_filter_views: SavedFilterView[] = [
    {
      id: '70000000-0000-4000-8000-000000000001',
      owner_id: DEMO_USERS.ADMIN,
      name: '泉州 A 级持证代账',
      scope: 'pool',
      is_shared: true,
      filter_json: {
        province: '福建省',
        city: '泉州市',
        entity_type: '持证代账机构',
        tier: 'A',
      },
      created_at: daysAgoIso(10),
      updated_at: daysAgoIso(10),
    },
    {
      id: '70000000-0000-4000-8000-000000000002',
      owner_id: DEMO_USERS.ZHANG,
      name: 'AI开票高意向（有手机）',
      scope: 'pool',
      is_shared: false,
      filter_json: {
        intended_products: ['AI开票独立版'],
        has_phone: true,
      },
      created_at: daysAgoIso(4),
      updated_at: daysAgoIso(4),
    },
  ];

  const nowSeed = new Date().toISOString();

  const products: ProductSku[] = [
    // 新版合同标准 SKU（对应合同 1.1 采购明细表）
    {
      id: '80000000-0000-4000-8000-000000000101',
      product_code: 'basic_tax',
      sku_code: 'basic_tax_bookkeeping_filing',
      name: '基础财税服务（做账报税）',
      billing_unit: '元/户/年',
      unit_price: 0,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing', 'client_accounts', 'billing_basic'],
      description: '全流程智能做账与纳税申报服务。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000102',
      product_code: 'basic_tax',
      sku_code: 'basic_tax_bookkeeping_only',
      name: '基础财税服务（仅做账）',
      billing_unit: '元/户/年',
      unit_price: 0,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'client_accounts', 'billing_basic'],
      description: '仅开通智能账套与凭证记账功能。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000103',
      product_code: 'basic_tax',
      sku_code: 'basic_tax_filing_only',
      name: '基础财税服务（仅报税）',
      billing_unit: '元/户/年',
      unit_price: 0,
      menu_template: ['dashboard', 'tax_withhold', 'tax_filing', 'client_accounts', 'billing_basic'],
      description: '仅开通一键批量报税与扣缴端申报功能。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000104',
      product_code: 'ai_addon',
      sku_code: 'ai_addon_enable',
      name: 'AI 增值功能（开通）',
      billing_unit: '元/户/年',
      unit_price: 0,
      menu_template: ['ai_addon_copilot', 'analytics'],
      description: '开通 AI 智能助手、自动理票分类及财税问答增值能力。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000105',
      product_code: 'zhifeng_miniapp',
      sku_code: 'zhifeng_miniapp_std',
      name: '智蜂小程序（标准版）',
      billing_unit: '元/套（一次性）',
      unit_price: 5000,
      menu_template: ['zhifeng_miniapp'],
      description: '智蜂代账客户互动小程序标准版，一次性交付。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000106',
      product_code: 'zhifeng_miniapp',
      sku_code: 'zhifeng_miniapp_private',
      name: '智蜂小程序（独立部署版）',
      billing_unit: '元/套（一次性）',
      unit_price: 30000,
      menu_template: ['zhifeng_miniapp', 'multi_branch'],
      description: '支持独立品牌与私有化部署的智蜂小程序，一次性交付。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000107',
      product_code: 'zcc_audit',
      sku_code: 'zcc_risk_check',
      name: '账查查/查账通（账、税合规风险检测）',
      billing_unit: '元/户/年',
      unit_price: 0,
      menu_template: ['zcc_risk_scan', 'analytics'],
      description: '账务与税务数据自动体检、合规风险扫描及查账报告导出。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000108',
      product_code: 'ai_invoice',
      sku_code: 'ai_invoice_batch',
      name: 'AI 开票（智能批量开票服务）',
      billing_unit: '元/户/年',
      unit_price: 0,
      menu_template: ['invoice_dashboard', 'ai_invoice_issue', 'ai_batch_invoice', 'ai_invoice_audit', 'wechat_bot_group', 'invoice_quota'],
      description: '支持微信群机器人识别与智能批量开票服务。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000109',
      product_code: 'c_end',
      sku_code: 'c_end_basic',
      name: '乐智蜂 C 端（基础版）',
      billing_unit: '元/户/年',
      unit_price: 698,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing'],
      description: '一个账套，不限用户数。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000110',
      product_code: 'c_end',
      sku_code: 'c_end_ai',
      name: '乐智蜂 C 端（AI 版）',
      billing_unit: '元/户/年',
      unit_price: 980,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing', 'ai_addon_copilot'],
      description: '含 AI 智能记账，一个账套，不限用户数。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000111',
      product_code: 'c_end',
      sku_code: 'c_end_ai_miniapp',
      name: '乐智蜂 C 端（AI 版+智蜂小程序）',
      billing_unit: '元/户/年',
      unit_price: 1980,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing', 'ai_addon_copilot', 'zhifeng_miniapp'],
      description: '含 AI 版及智蜂小程序，一个账套，不限用户数。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000112',
      product_code: 'ai_addon',
      sku_code: 'ai_trial_2',
      name: '乐智蜂 AI 尝鲜版（2户·年）',
      billing_unit: '元/包/年',
      unit_price: 298,
      menu_template: ['ai_addon_copilot'],
      description: 'AI 增值功能 2 户体验包，后续采购正式版可补差额。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000113',
      product_code: 'ai_addon',
      sku_code: 'ai_trial_5',
      name: '乐智蜂 AI 尝鲜版（5户·年）',
      billing_unit: '元/包/年',
      unit_price: 680,
      menu_template: ['ai_addon_copilot'],
      description: 'AI 增值功能 5 户体验包，后续采购正式版可补差额。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000114',
      product_code: 'agency_mgmt',
      sku_code: 'agency_mgmt_system',
      name: '代账机构管理系统',
      billing_unit: '元/套（一次性）',
      unit_price: 38000,
      menu_template: ['dashboard', 'multi_branch', 'analytics'],
      description: '一次性系统费用 38000 元，第一年免维护费。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000115',
      product_code: 'agency_mgmt',
      sku_code: 'agency_mgmt_maintenance',
      name: '代账机构管理系统维护费',
      billing_unit: '元/年',
      unit_price: 3000,
      menu_template: ['multi_branch'],
      description: '每年维护费 3000 元，第一年免维护费。',
      is_active: true,
      created_at: nowSeed,
      updated_at: nowSeed,
    },
    // 旧版演示 SKU（已归档，仅兼容历史种子合同与订阅）
    {
      id: '80000000-0000-4000-8000-000000000001',
      product_code: 'lzf_bookkeeping',
      sku_code: 'lzf_bookkeeping_std',
      name: '乐智蜂代账标准版',
      billing_unit: '年（含100户账套）',
      unit_price: 3980,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'client_accounts', 'billing_basic'],
      description: '共生云代账核心版，含自动记账、报税与扣缴端下载。',
      is_active: false,
      created_at: daysAgoIso(90),
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000002',
      product_code: 'lzf_bookkeeping',
      sku_code: 'lzf_bookkeeping_pro',
      name: '乐智蜂代账旗舰版',
      billing_unit: '年（含300户账套）',
      unit_price: 8800,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'client_accounts', 'billing_basic', 'multi_branch', 'analytics'],
      description: '面向中大型代账机构，支持多门店权限与经营看板。',
      is_active: false,
      created_at: daysAgoIso(90),
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000003',
      product_code: 'ai_invoice',
      sku_code: 'ai_invoice_solo',
      name: 'AI 开票独立版',
      billing_unit: '年（含2000张/月）',
      unit_price: 1980,
      menu_template: ['invoice_dashboard', 'ai_invoice_issue', 'ai_invoice_audit', 'wechat_bot_group', 'invoice_quota'],
      description: '独立菜单视图，不含代账扣缴端等无关项；支持微信群机器人识别开票。',
      is_active: false,
      created_at: daysAgoIso(80),
      updated_at: nowSeed,
    },
    {
      id: '80000000-0000-4000-8000-000000000004',
      product_code: 'bundle_dual',
      sku_code: 'bundle_dual_pro',
      name: '代账 + AI 开票双品包',
      billing_unit: '年（双品联购）',
      unit_price: 9800,
      menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'client_accounts', 'invoice_dashboard', 'ai_invoice_issue', 'ai_invoice_audit', 'wechat_bot_group', 'analytics'],
      description: '代账旗舰版与 AI 开票独立版打包联购方案。',
      is_active: false,
      created_at: daysAgoIso(70),
      updated_at: nowSeed,
    },
  ];

  const opportunities: Opportunity[] = [
    {
      id: '81000000-0000-4000-8000-000000000001',
      customer_id: '20000000-0000-4000-8000-000000000013',
      owner_id: DEMO_USERS.ZHANG,
      title: '丰泽领航 · 双品包年度采购',
      product_codes: ['bundle_dual_pro'],
      amount: 19600,
      stage: 'qualification',
      probability: 10,
      expected_close_date: dateOnlyFromNow(35),
      lost_reason: null,
      notes: '机构规模约 180 户，需先约老板做双品方案演示。',
      created_at: daysAgoIso(2),
      updated_at: daysAgoIso(1),
    },
    {
      id: '81000000-0000-4000-8000-000000000002',
      customer_id: '20000000-0000-4000-8000-000000000014',
      owner_id: DEMO_USERS.ZHANG,
      title: '晋江宏图 · AI 开票独立版年付',
      product_codes: ['ai_invoice_solo'],
      amount: 5940,
      stage: 'demo',
      probability: 30,
      expected_close_date: dateOnlyFromNow(18),
      lost_reason: null,
      notes: '3 个业务组并行开票，拟签 3 个年付席位。',
      created_at: daysAgoIso(14),
      updated_at: daysAgoIso(5),
    },
    {
      id: '81000000-0000-4000-8000-000000000003',
      customer_id: '20000000-0000-4000-8000-000000000016',
      owner_id: DEMO_USERS.LI,
      title: '石狮鼎诚 · 乐智蜂代账旗舰版',
      product_codes: ['lzf_bookkeeping_pro'],
      amount: 8800,
      stage: 'trial',
      probability: 60,
      expected_close_date: dateOnlyFromNow(10),
      lost_reason: null,
      notes: '14 天试用第 4 天，已导入 15 户测试账套。',
      created_at: daysAgoIso(8),
      updated_at: daysAgoIso(1),
    },
    {
      id: '81000000-0000-4000-8000-000000000004',
      customer_id: '20000000-0000-4000-8000-000000000017',
      owner_id: DEMO_USERS.ZHANG,
      title: '惠安华瑞 · 增购乐智蜂代账标准版',
      product_codes: ['lzf_bookkeeping_std'],
      amount: 7960,
      stage: 'negotiation',
      probability: 80,
      expected_close_date: dateOnlyFromNow(7),
      lost_reason: null,
      notes: '老客户已购 AI 开票，现沟通增购 2 套代账标准版，谈 9 折老带新价。',
      created_at: daysAgoIso(10),
      updated_at: daysAgoIso(1),
    },
    {
      id: '81000000-0000-4000-8000-000000000005',
      customer_id: '20000000-0000-4000-8000-000000000017',
      owner_id: DEMO_USERS.ZHANG,
      title: '惠安华瑞 · AI 开票独立版首购',
      product_codes: ['ai_invoice_solo'],
      amount: 3960,
      stage: 'won',
      probability: 100,
      expected_close_date: dateOnlyFromNow(-20),
      lost_reason: null,
      notes: '已签约并完成上线交付。',
      created_at: daysAgoIso(35),
      updated_at: daysAgoIso(20),
    },
    {
      id: '81000000-0000-4000-8000-000000000006',
      customer_id: '20000000-0000-4000-8000-000000000018',
      owner_id: DEMO_USERS.LI,
      title: '南安诚信联合 · 双品战略合作包',
      product_codes: ['bundle_dual_pro'],
      amount: 19600,
      stage: 'won',
      probability: 100,
      expected_close_date: dateOnlyFromNow(-15),
      lost_reason: null,
      notes: '双门店标杆案例签约。',
      created_at: daysAgoIso(42),
      updated_at: daysAgoIso(15),
    },
  ];

  const contracts: Contract[] = [
    {
      id: '82000000-0000-4000-8000-000000000001',
      contract_no: 'LZF-2026-0001',
      customer_id: '20000000-0000-4000-8000-000000000017',
      opportunity_id: '81000000-0000-4000-8000-000000000005',
      owner_id: DEMO_USERS.ZHANG,
      title: '惠安华瑞 AI 开票独立版年度服务合同',
      items: [{ sku_code: 'ai_invoice_solo', name: 'AI 开票独立版', qty: 2, unit_price: 1980, amount: 3960 }],
      total_amount: 3960,
      paid_amount: 3960,
      invoiced_amount: 3960,
      invoice_no: '2635200000012345',
      status: 'completed',
      signed_date: dateOnlyFromNow(-22),
      start_date: dateOnlyFromNow(-20),
      end_date: dateOnlyFromNow(345),
      created_at: daysAgoIso(22),
      updated_at: daysAgoIso(18),
    },
    {
      id: '82000000-0000-4000-8000-000000000002',
      contract_no: 'LZF-2026-0002',
      customer_id: '20000000-0000-4000-8000-000000000018',
      opportunity_id: '81000000-0000-4000-8000-000000000006',
      owner_id: DEMO_USERS.LI,
      title: '南安诚信联合双品战略年付合同',
      items: [{ sku_code: 'bundle_dual_pro', name: '代账 + AI 开票双品包', qty: 2, unit_price: 9800, amount: 19600 }],
      total_amount: 19600,
      paid_amount: 12000,
      invoiced_amount: 12000,
      invoice_no: '2635200000012888',
      status: 'active',
      signed_date: dateOnlyFromNow(-16),
      start_date: dateOnlyFromNow(-15),
      end_date: dateOnlyFromNow(350),
      created_at: daysAgoIso(16),
      updated_at: daysAgoIso(5),
    },
    {
      id: '82000000-0000-4000-8000-000000000003',
      contract_no: 'LZF-2026-0003',
      customer_id: '20000000-0000-4000-8000-000000000016',
      opportunity_id: '81000000-0000-4000-8000-000000000003',
      owner_id: DEMO_USERS.LI,
      title: '石狮鼎诚乐智蜂代账旗舰版框架合同',
      items: [{ sku_code: 'lzf_bookkeeping_pro', name: '乐智蜂代账旗舰版', qty: 1, unit_price: 8800, amount: 8800 }],
      total_amount: 8800,
      paid_amount: 3000,
      invoiced_amount: 0,
      invoice_no: null,
      status: 'active',
      signed_date: dateOnlyFromNow(-5),
      start_date: dateOnlyFromNow(-4),
      end_date: dateOnlyFromNow(361),
      created_at: daysAgoIso(5),
      updated_at: daysAgoIso(3),
    },
    {
      id: '82000000-0000-4000-8000-000000000004',
      contract_no: 'LZF-2026-0004',
      customer_id: '20000000-0000-4000-8000-000000000014',
      opportunity_id: '81000000-0000-4000-8000-000000000002',
      owner_id: DEMO_USERS.ZHANG,
      title: '晋江宏图 AI 开票独立版报价合同（草稿）',
      items: [{ sku_code: 'ai_invoice_solo', name: 'AI 开票独立版', qty: 3, unit_price: 1980, amount: 5940 }],
      total_amount: 5940,
      paid_amount: 0,
      invoiced_amount: 0,
      invoice_no: null,
      status: 'draft',
      signed_date: null,
      start_date: null,
      end_date: null,
      created_at: daysAgoIso(3),
      updated_at: daysAgoIso(2),
    },
  ];

  const payment_records: PaymentRecord[] = [
    {
      id: '83000000-0000-4000-8000-000000000001',
      contract_id: '82000000-0000-4000-8000-000000000001',
      customer_id: '20000000-0000-4000-8000-000000000017',
      amount: 3960,
      payment_method: 'bank_transfer',
      paid_at: daysAgoIso(20),
      recorded_by: DEMO_USERS.ADMIN,
      remark: '全额对公转账结清',
      created_at: daysAgoIso(20),
    },
    {
      id: '83000000-0000-4000-8000-000000000002',
      contract_id: '82000000-0000-4000-8000-000000000002',
      customer_id: '20000000-0000-4000-8000-000000000018',
      amount: 8000,
      payment_method: 'bank_transfer',
      paid_at: daysAgoIso(15),
      recorded_by: DEMO_USERS.ADMIN,
      remark: '一期首付款',
      created_at: daysAgoIso(15),
    },
    {
      id: '83000000-0000-4000-8000-000000000003',
      contract_id: '82000000-0000-4000-8000-000000000002',
      customer_id: '20000000-0000-4000-8000-000000000018',
      amount: 4000,
      payment_method: 'wechat_pay',
      paid_at: daysAgoIso(5),
      recorded_by: DEMO_USERS.MANAGER,
      remark: '二期进度款（余款 7600 待上线验收后支付）',
      created_at: daysAgoIso(5),
    },
    {
      id: '83000000-0000-4000-8000-000000000004',
      contract_id: '82000000-0000-4000-8000-000000000003',
      customer_id: '20000000-0000-4000-8000-000000000016',
      amount: 3000,
      payment_method: 'alipay',
      paid_at: daysAgoIso(4),
      recorded_by: DEMO_USERS.ADMIN,
      remark: '定金预付款',
      created_at: daysAgoIso(4),
    },
  ];

  const subscriptions: Subscription[] = [
    {
      id: '84000000-0000-4000-8000-000000000001',
      customer_id: '20000000-0000-4000-8000-000000000017',
      tenant_id: '30000000-0000-4000-8000-000000000017',
      product_code: 'ai_invoice',
      sku_code: 'ai_invoice_solo',
      product_name: 'AI 开票独立版',
      status: 'active',
      quota_unit: '张/月',
      quota_total: 4000,
      quota_used: 3680, // 超过 90%，触发额度告急提示
      start_at: daysAgoIso(20),
      end_at: daysFromNowIso(345),
      grace_until: null,
      menu_codes: ['invoice_dashboard', 'ai_invoice_issue', 'ai_invoice_audit', 'wechat_bot_group', 'invoice_quota'],
      created_at: daysAgoIso(20),
      updated_at: daysAgoIso(1),
    },
    {
      id: '84000000-0000-4000-8000-000000000002',
      customer_id: '20000000-0000-4000-8000-000000000018',
      tenant_id: '30000000-0000-4000-8000-000000000018',
      product_code: 'bundle_dual',
      sku_code: 'bundle_dual_pro',
      product_name: '代账 + AI 开票双品包',
      status: 'active',
      quota_unit: '户账套',
      quota_total: 600,
      quota_used: 285,
      start_at: daysAgoIso(15),
      end_at: daysFromNowIso(350),
      grace_until: null,
      menu_codes: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'client_accounts', 'invoice_dashboard', 'ai_invoice_issue', 'ai_invoice_audit', 'wechat_bot_group', 'analytics'],
      created_at: daysAgoIso(15),
      updated_at: daysAgoIso(1),
    },
    {
      id: '84000000-0000-4000-8000-000000000003',
      customer_id: '20000000-0000-4000-8000-000000000016',
      tenant_id: '30000000-0000-4000-8000-000000000016',
      product_code: 'lzf_bookkeeping',
      sku_code: 'lzf_bookkeeping_pro',
      product_name: '乐智蜂代账旗舰版',
      status: 'trial',
      quota_unit: '户账套',
      quota_total: 50,
      quota_used: 15,
      start_at: daysAgoIso(9),
      end_at: daysFromNowIso(5), // 5 天内紧急到期预警
      grace_until: null,
      menu_codes: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'client_accounts', 'billing_basic', 'multi_branch', 'analytics'],
      created_at: daysAgoIso(9),
      updated_at: daysAgoIso(2),
    },
    {
      id: '84000000-0000-4000-8000-000000000004',
      customer_id: '20000000-0000-4000-8000-000000000014',
      tenant_id: '30000000-0000-4000-8000-000000000014',
      product_code: 'ai_invoice',
      sku_code: 'ai_invoice_solo',
      product_name: 'AI 开票独立版',
      status: 'trial',
      quota_unit: '张/月',
      quota_total: 200,
      quota_used: 48,
      start_at: daysAgoIso(12),
      end_at: daysFromNowIso(18), // 30 天内续费提醒
      grace_until: null,
      menu_codes: ['invoice_dashboard', 'ai_invoice_issue', 'ai_invoice_audit', 'wechat_bot_group', 'invoice_quota'],
      created_at: daysAgoIso(12),
      updated_at: daysAgoIso(3),
    },
  ];

  const bound_wechat_groups: BoundWechatGroup[] = [
    {
      id: '85000000-0000-4000-8000-000000000001',
      group_id: 'wxgrp_hr_inv_001',
      group_name: '惠安华瑞-AI开票专属服务群',
      customer_id: '20000000-0000-4000-8000-000000000017',
      tenant_id: '30000000-0000-4000-8000-000000000017',
      status: 'bound',
      bind_code: 'LZF-HR-8801',
      tax_bureau_status: 'bound',
      bound_by: DEMO_USERS.CS,
      bound_at: daysAgoIso(19),
      remark: '机器人正常监听开票指令，数据强隔离至租户 0017。',
      created_at: daysAgoIso(20),
      updated_at: daysAgoIso(19),
    },
    {
      id: '85000000-0000-4000-8000-000000000002',
      group_id: 'wxgrp_cx_dual_002',
      group_name: '南安诚信联合-乐智蜂交付总群',
      customer_id: '20000000-0000-4000-8000-000000000018',
      tenant_id: '30000000-0000-4000-8000-000000000018',
      status: 'bound',
      bind_code: 'LZF-CX-9920',
      tax_bureau_status: 'bound',
      bound_by: DEMO_USERS.CS,
      bound_at: daysAgoIso(14),
      remark: '双品上线已验收，税局连通正常。',
      created_at: daysAgoIso(15),
      updated_at: daysAgoIso(14),
    },
    {
      id: '85000000-0000-4000-8000-000000000003',
      group_id: 'wxgrp_unclaimed_003',
      group_name: '石狮鼎诚财务开票对接群（待认领）',
      customer_id: null,
      tenant_id: null,
      status: 'unclaimed',
      bind_code: 'LZF-SS-3312',
      tax_bureau_status: 'pending',
      bound_by: null,
      bound_at: null,
      remark: '机器人被拉入新群，等待实施客服核实并绑定到对应客户租户。',
      created_at: daysAgoIso(1),
      updated_at: daysAgoIso(1),
    },
    {
      id: '85000000-0000-4000-8000-000000000004',
      group_id: 'wxgrp_unclaimed_004',
      group_name: '晋江宏图测试群-开票机器人',
      customer_id: null,
      tenant_id: null,
      status: 'unclaimed',
      bind_code: 'LZF-JJ-5540',
      tax_bureau_status: 'pending',
      bound_by: null,
      bound_at: null,
      remark: '来自反向事件 Webhook 自动落入待认领群池。',
      created_at: daysAgoIso(0, 6),
      updated_at: daysAgoIso(0, 6),
    },
  ];

  const crm_tasks: CrmTask[] = [
    {
      id: '86000000-0000-4000-8000-000000000001',
      customer_id: '20000000-0000-4000-8000-000000000013',
      opportunity_id: '81000000-0000-4000-8000-000000000001',
      assignee_id: DEMO_USERS.ZHANG,
      title: '完成丰泽领航陈老板首次电话触达（防掉海）',
      due_at: daysAgoIso(0, 4), // 今日已逾期
      priority: 'high',
      status: 'todo',
      completed_at: null,
      remark: '首跟期限即将到期，打完电话请勾选同步写入跟进。',
      created_at: daysAgoIso(2),
      updated_at: daysAgoIso(2),
    },
    {
      id: '86000000-0000-4000-8000-000000000002',
      customer_id: '20000000-0000-4000-8000-000000000014',
      opportunity_id: '81000000-0000-4000-8000-000000000002',
      assignee_id: DEMO_USERS.ZHANG,
      title: '跟进晋江宏图 3 席位 AI 开票报价反馈',
      due_at: daysFromNowIso(0, 5), // 今日待办
      priority: 'high',
      status: 'todo',
      completed_at: null,
      remark: '询问老板对年付方案和电子合同的确认意见。',
      created_at: daysAgoIso(3),
      updated_at: daysAgoIso(3),
    },
    {
      id: '86000000-0000-4000-8000-000000000003',
      customer_id: '20000000-0000-4000-8000-000000000017',
      opportunity_id: '81000000-0000-4000-8000-000000000004',
      assignee_id: DEMO_USERS.ZHANG,
      title: '沟通惠安华瑞 AI 开票额度扩容与增购代账方案',
      due_at: daysFromNowIso(2),
      priority: 'medium',
      status: 'todo',
      completed_at: null,
      remark: '其当月额度已用 92%，是最佳增购切入时机。',
      created_at: daysAgoIso(1),
      updated_at: daysAgoIso(1),
    },
    {
      id: '86000000-0000-4000-8000-000000000004',
      customer_id: '20000000-0000-4000-8000-000000000016',
      opportunity_id: '81000000-0000-4000-8000-000000000003',
      assignee_id: DEMO_USERS.LI,
      title: '回访石狮鼎诚试用体验并确认尾款节点',
      due_at: daysFromNowIso(1),
      priority: 'high',
      status: 'todo',
      completed_at: null,
      remark: '试用仅剩 5 天到期。',
      created_at: daysAgoIso(1),
      updated_at: daysAgoIso(1),
    },
    {
      id: '86000000-0000-4000-8000-000000000005',
      customer_id: '20000000-0000-4000-8000-000000000018',
      opportunity_id: '81000000-0000-4000-8000-000000000006',
      assignee_id: DEMO_USERS.ZHANG,
      title: '整理泉州头部客户 Q4 续费清单',
      due_at: daysAgoIso(1),
      priority: 'low',
      status: 'done',
      completed_at: daysAgoIso(0, 12),
      remark: '已完成并同步给销售主管。',
      created_at: daysAgoIso(4),
      updated_at: daysAgoIso(0, 12),
    },
  ];

  const import_batches: ImportBatchRecord[] = [
    {
      id: '87000000-0000-4000-8000-000000000001',
      file_name: '泉州持证代账机构摸底名单-第一批.xlsx',
      pool_id: DEMO_POOLS.QZ_AGENCY,
      operator_id: DEMO_USERS.ADMIN,
      ai_mode: 'rule_fallback',
      total_rows: 10,
      inserted_count: 8,
      filled_count: 1,
      skipped_count: 1,
      protected_count: 1,
      created_at: daysAgoIso(12),
    },
    {
      id: '87000000-0000-4000-8000-000000000002',
      file_name: '企查查筛选-闽南高潜财税企业.csv',
      pool_id: DEMO_POOLS.DEFAULT,
      operator_id: DEMO_USERS.MANAGER,
      ai_mode: 'rule_fallback',
      total_rows: 15,
      inserted_count: 10,
      filled_count: 2,
      skipped_count: 3,
      protected_count: 2,
      created_at: daysAgoIso(4),
    },
  ];

  return {
    sales_teams,
    user_profiles,
    customer_pools,
    customers,
    customer_contacts,
    customer_followups,
    customer_pool_logs,
    saved_filter_views,
    products,
    opportunities,
    contracts,
    payment_records,
    subscriptions,
    bound_wechat_groups,
    crm_tasks,
    import_batches,
    webhook_idempotency: [],
    import_mapping_templates: [],
    contract_attachments: [],
    ai_provider_config: null,
    login_verification_codes: [],
    outbound_provider_config: {
      provider_type: 'unconfigured',
      enabled: false,
      api_base_url: null,
      app_id: null,
      api_key: null,
      api_secret: null,
      webhook_secret: null,
      default_caller_number: null,
      allowed_time_windows: [
        { start: '09:00', end: '12:00' },
        { start: '14:00', end: '19:30' },
      ],
      cooldown_days: 7,
      max_concurrency: 5,
      extra_config: {},
      updated_by: null,
      updated_at: nowIso,
    },
    outbound_seat_bindings: [],
    outbound_scripts: [
      {
        id: '80000000-0000-4000-8000-000000000001',
        name: '代账机构智能做账提效摸底',
        category: '代账获客',
        target_product: '乐智蜂AI版',
        opening_text: '您好，我是乐智蜂财税数智化顾问。看到咱们机构在做代理记账业务，想问下目前每月给客户理票记账、一键报税这一块，还是会计人工录入居多吗？',
        nodes: [
          { key: 'probe_scale', title: '摸底户数规模', prompt: '咱们机构现在大概服务多少户代账企业呀？一般会计一人带多少户？', keywords_positive: ['100户', '200户', '300户', '很多', '招人', '加班'] },
          { key: 'pitch_ai', title: '切入 AI 自动做账价值', prompt: '我们乐智蜂 AI 版支持票据自动识别生成凭证、扣缴端下载和批量报税，人均带账能力能提升一倍以上，可以给您免费开个体验账套对比看看。', keywords_positive: ['试试', '发资料', '微信', '多少钱', '演示', '感兴趣'] },
          { key: 'objection_price', title: '异议处理：已在用其他软件', prompt: '完全理解，很多老机构原来也在用传统代账软件。我们不强求马上全迁，先用 AI 尝鲜包挑几户最费事的企业跑一个月。', keywords_negative: ['不需要', '别打了', '没兴趣', '挂了'] },
        ],
        tier_rules: { a_min_duration: 45, b_min_duration: 20, a_keywords: ['加微信', '发资料', '演示', '试试', '报价', '多少钱'], b_keywords: ['了解一下', '最近忙', '回头'] },
        external_script_id: null,
        is_active: true,
        created_by: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: '80000000-0000-4000-8000-000000000002',
        name: 'AI 批量开票与微信群机器人推广',
        category: '增值拓客',
        target_product: 'AI开票',
        opening_text: '您好，这边是乐智蜂财税科技。咱们客户平时在微信群里让开票，还是靠会计人工复制抬头进税局一张张开吗？我们现在有微信群 AI 开票机器人。',
        nodes: [
          { key: 'probe_pain', title: '确认开票痛点', prompt: '月末扎堆开票、客户报错抬头作废重开是不是特别消耗时间？', keywords_positive: ['麻烦', '经常', '对', '太累'] },
          { key: 'pitch_bot', title: '介绍群机器人方案', prompt: '直接把机器人拉进现有客户服务群，识别开票信息和金额自动审核批量开票，一年单户只要十几块。', keywords_positive: ['怎么卖', '视频', '加微信', '试试'] },
        ],
        tier_rules: { a_min_duration: 40, b_min_duration: 18, a_keywords: ['演示', '视频', '加微信', '报价', '多少钱'], b_keywords: ['看看', '发我', '有空'] },
        external_script_id: null,
        is_active: true,
        created_by: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: '80000000-0000-4000-8000-000000000003',
        name: '账查查合规体检邀约',
        category: '合规体检',
        target_product: '账查查',
        opening_text: '您好，我是智算通财税风控顾问。年底汇算清缴和金税四期比对越来越严，我们推出了账查查合规风险检测，一键帮客户扫出财税预警点。',
        nodes: [
          { key: 'probe_audit', title: '询问风险体检需求', prompt: '平时您家给重点大客户做年度复盘、查账预警，是靠老会计抽查吗？', keywords_positive: ['抽查', '人工', '担心', '风险'] },
          { key: 'pitch_zcc', title: '邀约体验报告', prompt: '用账查查导入账套几分钟就能出一份合规体检报告，方便加您微信发份样本看看吗？', keywords_positive: ['样本', '加微信', '发过来', '看看'] },
        ],
        tier_rules: { a_min_duration: 40, b_min_duration: 18, a_keywords: ['样本', '报告', '加微信', '价格', '多少钱'], b_keywords: ['考虑', '以后', '了解'] },
        external_script_id: null,
        is_active: true,
        created_by: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    outbound_campaigns: [],
    outbound_campaign_targets: [],
    call_records: [],
    call_dnc_blacklist: [],
  };
}

async function readDbUnsafe(): Promise<LocalDbState> {
  const dbPath = getDbFilePath();
  try {
    const raw = await fs.readFile(dbPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalDbState>;
    // 兼容旧版 local-crm-db.json：自动补齐新增商用表、AI 导入表与手机号认证字段（无损保留原数据）
    const seed = createSeedData();
    let migrated = false;
    const ensure = <K extends keyof LocalDbState>(key: K): LocalDbState[K] => {
      if (Array.isArray(parsed[key])) return parsed[key] as LocalDbState[K];
      migrated = true;
      return seed[key];
    };
    const customers = ensure('customers').map((c) => {
      if (c.extra_fields && typeof c.extra_fields === 'object') return c;
      migrated = true;
      return { ...c, extra_fields: {} };
    });
    const usedPhones = new Set<string>();
    const rawUsers = ensure('user_profiles');
    for (const u of rawUsers) {
      if (u.phone && u.phone.trim()) usedPhones.add(u.phone.trim());
    }
    let lazyDefaultHash: string | null = null;
    const user_profiles = rawUsers.map((u) => {
      let changed = false;
      const next: StoredUserProfile = { ...u };
      if (!next.phone && DEFAULT_USER_PHONES[next.id] && !usedPhones.has(DEFAULT_USER_PHONES[next.id])) {
        next.phone = DEFAULT_USER_PHONES[next.id];
        usedPhones.add(next.phone);
        changed = true;
      }
      if (!next.password_hash) {
        if (!lazyDefaultHash) lazyDefaultHash = seedHashPassword(DEFAULT_SEED_PASSWORD);
        next.password_hash = lazyDefaultHash;
        changed = true;
      }
      if (typeof next.password_version !== 'number' || next.password_version < 1) {
        next.password_version = 1;
        changed = true;
      }
      if (typeof next.failed_login_count !== 'number') {
        next.failed_login_count = 0;
        changed = true;
      }
      if (next.locked_until === undefined) {
        next.locked_until = null;
        changed = true;
      }
      if (changed) migrated = true;
      return next;
    });

    // 无损角色拆分迁移（005）：老板账号 -> boss；补齐独立系统管理员账号（13800000000）
    const chen = user_profiles.find((u) => u.id === DEMO_USERS.BOSS);
    if (chen && chen.full_name.includes('陈总')) {
      if (chen.role === 'admin') chen.role = 'boss';
      chen.full_name = '老板';
      migrated = true;
    }
    const sysAdminPhone = DEFAULT_USER_PHONES[DEMO_USERS.SYS_ADMIN];
    if (
      !user_profiles.some((u) => u.id === DEMO_USERS.SYS_ADMIN) &&
      !user_profiles.some((u) => u.phone === sysAdminPhone)
    ) {
      if (!lazyDefaultHash) lazyDefaultHash = seedHashPassword(DEFAULT_SEED_PASSWORD);
      const nowMig = new Date().toISOString();
      user_profiles.unshift({
        id: DEMO_USERS.SYS_ADMIN,
        full_name: '系统管理员',
        phone: sysAdminPhone,
        role: 'admin',
        department: '系统运维部',
        is_active: true,
        password_hash: lazyDefaultHash,
        password_version: 1,
        failed_login_count: 0,
        locked_until: null,
        created_at: nowMig,
        updated_at: nowMig,
      });
      migrated = true;
    }
    const customer_pools = ensure('customer_pools').map((p) => {
      let next = p;
      let changed = false;
      if (next.allowed_roles.includes('admin') && !next.allowed_roles.includes('boss')) {
        next = { ...next, allowed_roles: ['boss' as const, ...next.allowed_roles] };
        changed = true;
      }
      if (typeof next.manager_max_hold_count !== 'number') {
        next = { ...next, manager_max_hold_count: next.code === 'qz_agency_pool' ? 50 : 80 };
        changed = true;
      }
      if (changed) migrated = true;
      return next;
    });

    // 无损销售团队迁移（007）：补齐 sales_teams 与 user_profiles.team_id
    let sales_teams = ensure('sales_teams');
    if (sales_teams.length === 0) {
      const nowMig = new Date().toISOString();
      const mgrExists = user_profiles.some((u) => u.id === DEMO_USERS.MANAGER);
      sales_teams = [
        {
          id: DEMO_TEAMS.TEAM_1,
          name: '销售一部',
          description: '负责泉州及闽南重点区域代账与 AI 开票直客拓展。',
          manager_id: mgrExists ? DEMO_USERS.MANAGER : null,
          manager_personal_hold_limit: 80,
          monthly_target: 100000,
          is_active: true,
          created_at: nowMig,
          updated_at: nowMig,
        },
        {
          id: DEMO_TEAMS.TEAM_2,
          name: '销售二部',
          description: '负责渠道联运与成长型财税机构拓展。',
          manager_id: null,
          manager_personal_hold_limit: 80,
          monthly_target: 80000,
          is_active: true,
          created_at: nowMig,
          updated_at: nowMig,
        },
      ];
      migrated = true;
    }
    const teamByName = new Map(sales_teams.map((t) => [t.name, t.id]));
    for (const u of user_profiles) {
      if (u.team_id === undefined) {
        u.team_id = u.department ? (teamByName.get(u.department) ?? null) : null;
        migrated = true;
      } else if (u.team_id === null && u.department && teamByName.has(u.department)) {
        u.team_id = teamByName.get(u.department) ?? null;
        migrated = true;
      }
    }

    // 008 迁移：为旧本地库补齐 team_id 字段与团队专属客户池
    for (const p of customer_pools) {
      if (p.team_id === undefined) {
        p.team_id = null;
        migrated = true;
      }
    }
    for (const t of sales_teams) {
      if (!t.is_active) continue;
      if (!customer_pools.some((p) => p.team_id === t.id)) {
        const poolId =
          t.id === DEMO_TEAMS.TEAM_1
            ? DEMO_POOLS.TEAM_SALES_1
            : t.id === DEMO_TEAMS.TEAM_2
              ? DEMO_POOLS.TEAM_SALES_2
              : crypto.randomUUID();
        const code =
          t.id === DEMO_TEAMS.TEAM_1
            ? 'team_pool_sales_1'
            : t.id === DEMO_TEAMS.TEAM_2
              ? 'team_pool_sales_2'
              : `team_pool_${t.id.slice(0, 8)}`;
        customer_pools.push({
          id: poolId,
          code,
          name: `${t.name}专属客户池`,
          description: `${t.name}独立客户池，仅本团队成员与老板/管理员可见，主管可上传导入至本池。`,
          team_id: t.id,
          is_active: true,
          max_hold_count: 50,
          manager_max_hold_count: t.manager_personal_hold_limit,
          daily_claim_limit: 20,
          first_follow_days: 3,
          inactive_reclaim_days: 14,
          warn_before_days: 3,
          cooldown_days: 7,
          mask_phone_in_pool: true,
          allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        migrated = true;
      }
    }

    const aiConfig: StoredAiConfig | null =
      parsed.ai_provider_config !== undefined ? (parsed.ai_provider_config as StoredAiConfig | null) : null;
    if (parsed.ai_provider_config === undefined) migrated = true;

    const state: LocalDbState = {
      sales_teams,
      user_profiles,
      customer_pools,
      customers,
      customer_contacts: ensure('customer_contacts'),
      customer_followups: ensure('customer_followups'),
      customer_pool_logs: ensure('customer_pool_logs'),
      saved_filter_views: ensure('saved_filter_views'),
      products: ensure('products'),
      opportunities: ensure('opportunities'),
      contracts: ensure('contracts'),
      payment_records: ensure('payment_records'),
      subscriptions: ensure('subscriptions'),
      bound_wechat_groups: ensure('bound_wechat_groups'),
      crm_tasks: ensure('crm_tasks'),
      import_batches: ensure('import_batches'),
      webhook_idempotency: ensure('webhook_idempotency'),
      import_mapping_templates: ensure('import_mapping_templates'),
      contract_attachments: ensure('contract_attachments'),
      ai_provider_config: aiConfig,
      login_verification_codes: ensure('login_verification_codes'),
      outbound_provider_config:
        parsed.outbound_provider_config !== undefined
          ? (parsed.outbound_provider_config as StoredOutboundConfig | null)
          : seed.outbound_provider_config,
      outbound_seat_bindings: ensure('outbound_seat_bindings'),
      outbound_scripts: ensure('outbound_scripts'),
      outbound_campaigns: ensure('outbound_campaigns'),
      outbound_campaign_targets: ensure('outbound_campaign_targets'),
      call_records: ensure('call_records'),
      call_dnc_blacklist: ensure('call_dnc_blacklist'),
    };
    if (migrated) {
      await writeDbUnsafe(state);
    }
    return state;
  } catch {
    const seed = createSeedData();
    await writeDbUnsafe(seed);
    return seed;
  }
}

async function writeDbUnsafe(data: LocalDbState): Promise<void> {
  const dbPath = getDbFilePath();
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const tmpPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tmpPath, dbPath);
}

/**
 * 串行化互斥执行，模拟数据库事务隔离，避免本地模式下毫秒级并发抢单发生丢写。
 */
export function withLocalDb<T>(fn: (db: LocalDbState) => Promise<T> | T, mutate = false): Promise<T> {
  const run = mutexChain.then(async () => {
    const db = await readDbUnsafe();
    const result = await fn(db);
    if (mutate) {
      await writeDbUnsafe(db);
    }
    return result;
  });
  mutexChain = run.catch(() => undefined);
  return run;
}

export async function resetLocalDb(): Promise<void> {
  await withLocalDb(async () => {
    const seed = createSeedData();
    await writeDbUnsafe(seed);
  }, false);
}
