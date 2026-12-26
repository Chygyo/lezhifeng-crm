'use client';

import { useMemo, useState } from 'react';
import { Search, Check } from 'lucide-react';

interface Option {
  id: string;
  company_name: string;
}

export function SearchableCustomerSelect({
  options,
  value,
  onChange,
  placeholder = '输入关键词搜索客户...',
  allowEmpty = false,
  emptyLabel = '不关联客户',
}: {
  options: Option[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const selectedLabel = useMemo(() => {
    if (!value) return allowEmpty ? emptyLabel : '';
    return options.find((o) => o.id === value)?.company_name ?? '';
  }, [options, value, allowEmpty, emptyLabel]);

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase();
    if (!kw) return options.slice(0, 50);
    return options.filter((o) => o.company_name.toLowerCase().includes(kw)).slice(0, 50);
  }, [options, query]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[38px] px-3 py-2 text-left text-[14px] rounded-lg border border-slate-200 bg-white hover:border-indigo-300 flex items-center justify-between gap-2 truncate"
      >
        <span className={selectedLabel ? 'text-slate-900 truncate' : 'text-slate-400 truncate'}>
          {selectedLabel || placeholder}
        </span>
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 mt-1 z-40 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-100">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入企业名称过滤..."
              className="w-full h-9 px-3 text-[14px] rounded border border-slate-200 focus:outline-none focus:border-indigo-400"
            />
          </div>
          <div className="max-h-56 overflow-y-auto py-1 text-[14px]">
            {allowEmpty && (
              <button
                type="button"
                onClick={() => { onChange(''); setOpen(false); setQuery(''); }}
                className="w-full px-3.5 py-2 text-left text-slate-500 hover:bg-slate-50"
              >
                {emptyLabel}
              </button>
            )}
            {filtered.length === 0 ? (
              <div className="px-3.5 py-3 text-center text-slate-400">未找到匹配客户</div>
            ) : (
              filtered.map((o) => (
                <button
                  type="button"
                  key={o.id}
                  onClick={() => { onChange(o.id); setOpen(false); setQuery(''); }}
                  className="w-full px-3.5 py-2 text-left hover:bg-indigo-50 flex items-center justify-between gap-2"
                >
                  <span className="truncate text-slate-800">{o.company_name}</span>
                  {o.id === value && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
