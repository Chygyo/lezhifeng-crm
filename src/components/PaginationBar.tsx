'use client';

import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  RotateCw,
} from 'lucide-react';
import { cn } from '@/lib/mask';

export interface PaginationBarProps {
  allSelected: boolean;
  disableSelectAll?: boolean;
  selectedCount: number;
  onToggleAll: () => void;
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  onRefresh?: () => void;
  loading?: boolean;
  leftExtra?: React.ReactNode;
}

function buildPageNumbers(current: number, totalPages: number): Array<number | 'ellipsis-l' | 'ellipsis-r'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis-l' | 'ellipsis-r'> = [];
  if (current <= 4) {
    for (let i = 1; i <= 6; i++) pages.push(i);
    pages.push('ellipsis-r');
    pages.push(totalPages);
  } else if (current >= totalPages - 3) {
    pages.push(1);
    pages.push('ellipsis-l');
    for (let i = totalPages - 5; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    pages.push('ellipsis-l');
    for (let i = current - 1; i <= current + 2; i++) pages.push(i);
    pages.push('ellipsis-r');
    pages.push(totalPages);
  }
  return pages;
}

export function PaginationBar({
  allSelected,
  disableSelectAll = false,
  selectedCount,
  onToggleAll,
  page,
  pageSize,
  total,
  onPageChange,
  onRefresh,
  loading = false,
  leftExtra,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const [jumpValue, setJumpValue] = useState(String(safePage));

  useEffect(() => {
    setJumpValue(String(safePage));
  }, [safePage]);

  const commitJump = () => {
    const parsed = parseInt(jumpValue.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setJumpValue(String(safePage));
      return;
    }
    const target = Math.min(Math.max(1, parsed), totalPages);
    setJumpValue(String(target));
    if (target !== safePage) {
      onPageChange(target);
    }
  };

  const pageItems = buildPageNumbers(safePage, totalPages);

  return (
    <div className="sticky bottom-0 z-20 bg-white border-t border-[#e5ebf3] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 rounded-b-xl">
      {/* 左侧全选与批量扩展槽 */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <label
          className={cn(
            'inline-flex items-center gap-2 select-none',
            disableSelectAll ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer hover:text-slate-900',
          )}
        >
          <input
            type="checkbox"
            checked={allSelected}
            disabled={disableSelectAll}
            onChange={onToggleAll}
            className="w-[18px] h-[18px] rounded border-slate-300 text-[#3f8cff] focus:ring-[#3f8cff]/30 disabled:opacity-50"
          />
          <span>选择全部</span>
        </label>
        {selectedCount > 0 && (
          <span className="px-2.5 py-0.5 rounded bg-[#eef5ff] text-[#2573e8] font-medium">
            已选 {selectedCount} 项
          </span>
        )}
        {leftExtra}
      </div>

      {/* 右侧分页控制区 */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="刷新列表"
            className="w-8 h-8 rounded border border-transparent hover:bg-slate-100 text-slate-500 hover:text-[#3f8cff] inline-flex items-center justify-center transition-colors mr-1 disabled:opacity-50"
          >
            <RotateCw className={cn('w-4 h-4', loading && 'animate-spin')} />
          </button>
        )}

        <button
          type="button"
          onClick={() => onPageChange(1)}
          disabled={safePage <= 1 || loading}
          title="首页"
          className="w-8 h-8 rounded bg-[#f0f3f8] text-slate-500 hover:bg-[#e4ecf7] hover:text-slate-800 inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronsLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          disabled={safePage <= 1 || loading}
          title="上一页"
          className="w-8 h-8 rounded bg-[#f0f3f8] text-slate-500 hover:bg-[#e4ecf7] hover:text-slate-800 inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {pageItems.map((it) => {
          if (typeof it !== 'number') {
            return (
              <span key={it} className="px-1 text-slate-400 select-none">
                ...
              </span>
            );
          }
          const isCurrent = it === safePage;
          return (
            <button
              key={it}
              type="button"
              onClick={() => {
                if (!isCurrent) onPageChange(it);
              }}
              disabled={loading}
              className={cn(
                'min-w-[32px] h-8 px-2 rounded text-[14px] font-medium inline-flex items-center justify-center transition-colors',
                isCurrent
                  ? 'bg-[#3f8cff] text-white shadow-sm'
                  : 'bg-[#f0f3f8] text-slate-600 hover:bg-[#dbe9ff] hover:text-[#2573e8]',
              )}
            >
              {it}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
          disabled={safePage >= totalPages || loading}
          title="下一页"
          className="w-8 h-8 rounded bg-[#f0f3f8] text-slate-500 hover:bg-[#e4ecf7] hover:text-slate-800 inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(totalPages)}
          disabled={safePage >= totalPages || loading}
          title="末页"
          className="w-8 h-8 rounded bg-[#f0f3f8] text-slate-500 hover:bg-[#e4ecf7] hover:text-slate-800 inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronsRight className="w-4 h-4" />
        </button>

        <div className="inline-flex items-center gap-1.5 ml-2 text-slate-500">
          <span>前往</span>
          <input
            type="text"
            inputMode="numeric"
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value.replace(/\D/g, ''))}
            onBlur={commitJump}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitJump();
              }
            }}
            className="w-14 h-8 px-2 text-center text-[14px] rounded bg-[#f0f3f8] border border-transparent focus:border-[#3f8cff] focus:bg-white focus:outline-none text-slate-800 font-medium"
          />
          <span>页</span>
        </div>

        <span className="ml-2 text-slate-500 whitespace-nowrap">
          共 {total} 条记录
        </span>
      </div>
    </div>
  );
}
