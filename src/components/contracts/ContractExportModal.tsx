'use client';

import { useEffect, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { DEFAULT_PARTY_B_NAME, type ContractExportPayload } from '@/lib/contract-document';
import type { Contract, CustomerContact } from '@/lib/types';

export async function downloadContractDoc(payload: ContractExportPayload): Promise<string> {
  const res = await fetch('/api/contracts/export-doc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(errJson.message || `导出失败（HTTP ${res.status}）`);
  }

  const blob = await res.blob();
  const ext = payload.format === 'pdf' ? 'pdf' : 'docx';
  const safeTitle = (payload.title || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, '')
    .trim()
    .slice(0, 120);
  const safeName =
    payload.party_a.company_name
      .replace(/[\\/:*?"<>|\r\n]+/g, '')
      .trim()
      .slice(0, 50) || '未命名客户';
  let filename = safeTitle ? `${safeTitle}.${ext}` : `智算通软件用户服务协议-${safeName}.${ext}`;

  const disposition = res.headers.get('Content-Disposition') || '';
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1]);
    } catch {
      // keep fallback filename
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return filename;
}

interface ContractExportModalProps {
  contract: Contract;
  defaultPartyBName?: string;
  defaultPartyBPhone?: string;
  onClose: () => void;
  onExported?: (msg: string) => void;
}

export function ContractExportModal({
  contract,
  defaultPartyBName = '',
  defaultPartyBPhone = '15905098508',
  onClose,
  onExported,
}: ContractExportModalProps) {
  const [contractNo, setContractNo] = useState(contract.contract_no || '');
  const [partyACompany, setPartyACompany] = useState(contract.company_name || '');
  const [partyAContact, setPartyAContact] = useState('');
  const [partyAPhone, setPartyAPhone] = useState('');
  const [partyBContact, setPartyBContact] = useState(defaultPartyBName || contract.owner_name || '');
  const [partyBPhone, setPartyBPhone] = useState(defaultPartyBPhone || '15905098508');
  const [signedDate, setSignedDate] = useState((contract.signed_date || new Date().toISOString()).slice(0, 10));
  const [startDate, setStartDate] = useState((contract.start_date || contract.signed_date || new Date().toISOString()).slice(0, 10));
  const [endDate, setEndDate] = useState((contract.end_date || '').slice(0, 10));
  const [specialTerms, setSpecialTerms] = useState(contract.special_terms || '');
  const [loadingContact, setLoadingContact] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 自动拉取客户主联系人（脱敏手机号自动留空以便手动核实填入）
  useEffect(() => {
    let active = true;
    const loadCustomer = async () => {
      if (!contract.customer_id) return;
      setLoadingContact(true);
      try {
        const res = await fetch(`/api/customers/${contract.customer_id}`, { cache: 'no-store' });
        if (!res.ok) return;
        const json = (await res.json()) as {
          customer?: { company_name?: string };
          contacts?: Array<CustomerContact & { is_phone_masked?: boolean }>;
        };
        if (!active) return;
        if (json.customer?.company_name) {
          setPartyACompany((prev) => prev || json.customer!.company_name!);
        }
        const primary = json.contacts?.find((c) => c.is_primary) ?? json.contacts?.[0];
        if (primary) {
          setPartyAContact((prev) => prev || primary.name || '');
          if (primary.phone && !primary.is_phone_masked && !primary.phone.includes('*')) {
            setPartyAPhone((prev) => prev || primary.phone || '');
          }
        }
      } catch {
        // ignore network error
      } finally {
        if (active) setLoadingContact(false);
      }
    };
    loadCustomer();
    return () => {
      active = false;
    };
  }, [contract.customer_id]);

  const handleExport = async () => {
    if (!partyACompany.trim()) {
      setErrorMsg('请填写甲方（采购方）公司全称');
      return;
    }
    setErrorMsg(null);
    setExportingDocx(true);
    try {
      const filename = await downloadContractDoc({
        format: 'docx',
        title: contract.title?.trim() || undefined,
        contract_no: contractNo.trim() || undefined,
        signed_date: signedDate || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        party_a: {
          company_name: partyACompany.trim(),
          contact_name: partyAContact.trim() || undefined,
          contact_phone: partyAPhone.trim() || undefined,
        },
        party_b: {
          company_name: DEFAULT_PARTY_B_NAME,
          contact_name: partyBContact.trim() || undefined,
          contact_phone: partyBPhone.trim() || undefined,
        },
        items: contract.items.map((it) => ({
          sku_code: it.sku_code,
          category: it.category,
          name: it.name,
          config_label: it.config_label,
          unit: it.unit,
          billing_mode: it.billing_mode,
          qty: Math.max(Number(it.qty) || 1, 1),
          years: it.billing_mode === 'one_time' || it.billing_months ? null : (it.years ?? 1),
          billing_months: it.billing_months ?? null,
          is_addon: Boolean(it.is_addon),
          unit_price: Math.max(Number(it.unit_price) || 0, 0),
          amount: Math.max(Number(it.amount) || 0, 0),
        })),
        total_amount: contract.total_amount,
        special_terms: specialTerms.trim() || undefined,
      });
      onExported?.(`已导出：${filename}`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导出失败，请稍后重试');
    } finally {
      setExportingDocx(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-xs">
        <div className="px-5 py-3.5 bg-[#122a4d] text-white flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-sm">导出《智算通软件用户服务协议》</h3>
            <p className="text-[13px] text-[#cfe0fa] mt-0.5">
              标准 4 页官方合同 · 总额 ¥{contract.total_amount.toLocaleString()}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-white/70 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block sm:col-span-2">
              <span className="text-slate-600 font-medium">甲方（采购方）公司全称 *</span>
              <input
                value={partyACompany}
                onChange={(e) => setPartyACompany(e.target.value)}
                placeholder="请输入营业执照完整公司名称"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-600">
                甲方对接联系人 {loadingContact && <span className="text-slate-400">（自动带入中…）</span>}
              </span>
              <input
                value={partyAContact}
                onChange={(e) => setPartyAContact(e.target.value)}
                placeholder="联系人姓名"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-600">甲方联系电话</span>
              <input
                value={partyAPhone}
                onChange={(e) => setPartyAPhone(e.target.value)}
                placeholder="手机或座机（脱敏客户请手动填入）"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-slate-600">乙方对接联系人</span>
              <input
                value={partyBContact}
                onChange={(e) => setPartyBContact(e.target.value)}
                placeholder="我方销售/商务姓名"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-600">乙方联系电话</span>
              <input
                value={partyBPhone}
                onChange={(e) => setPartyBPhone(e.target.value)}
                placeholder="15905098508"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-slate-600">合同编号</span>
              <input
                value={contractNo}
                onChange={(e) => setContractNo(e.target.value)}
                placeholder="留空则保留手写下划线"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 font-mono focus:outline-none focus:border-[#3f8cff]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-600">签约日期</span>
              <input
                type="date"
                value={signedDate}
                onChange={(e) => setSignedDate(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-slate-600">服务有效期开始</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-600">服务有效期结束</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>

            <label className="space-y-1 block sm:col-span-2">
              <span className="text-slate-600">第八条 特别约定（补充条款，选填）</span>
              <textarea
                rows={3}
                value={specialTerms}
                onChange={(e) => setSpecialTerms(e.target.value)}
                placeholder="如无特别约定可留空（打印后手写“无”或划斜线）"
                className="w-full p-3 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
              />
            </label>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
          >
            取消
          </button>
          <button
            type="button"
            disabled={exportingDocx}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white font-medium disabled:opacity-50"
          >
            {exportingDocx ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            {exportingDocx ? '导出中...' : '导出合同'}
          </button>
        </div>
      </div>
    </div>
  );
}
