'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Plus, X } from 'lucide-react';
import { cn } from '@/lib/mask';
import { INTENDED_PRODUCTS } from '@/lib/types';

const PRODUCT_TAG_STYLE_MAP: Record<string, string> = {
  乐智蜂基础版: 'bg-[#eef5ff] text-[#2573e8] border-[#c8dfff]',
  乐智蜂AI版: 'bg-violet-50 text-violet-700 border-violet-200',
  智蜂小程序: 'bg-teal-50 text-teal-700 border-teal-200',
  账查查: 'bg-amber-50 text-amber-700 border-amber-200',
  AI开票: 'bg-sky-50 text-sky-700 border-sky-200',
  代账机构管理系统: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  待挖掘: 'bg-slate-50 text-slate-400 border-dashed border-slate-300',
};

export function getProductTagClass(tag: string): string {
  return PRODUCT_TAG_STYLE_MAP[tag] || 'bg-slate-100 text-slate-600 border-slate-200';
}

export function normalizeProductTags(tags: string[] | null | undefined): string[] {
  if (!tags || tags.length === 0) return [];
  return Array.from(new Set(tags.map((s) => s.trim()).filter(Boolean)));
}

function isPlaceholderOnly(tags: string[]): boolean {
  return tags.length === 0 || (tags.length === 1 && tags[0] === '待挖掘');
}

function toggleTag(current: string[], tag: string): string[] {
  const clean = normalizeProductTags(current);
  if (clean.includes(tag)) {
    return clean.filter((t) => t !== tag);
  }
  const withoutPlaceholder = tag === '待挖掘' ? clean : clean.filter((t) => t !== '待挖掘');
  return [...withoutPlaceholder, tag];
}

function addCustomTag(current: string[], raw: string): string[] {
  const val = raw.trim().slice(0, 40);
  if (!val) return normalizeProductTags(current);
  const clean = normalizeProductTags(current).filter((t) => t !== '待挖掘');
  if (clean.includes(val)) return clean;
  return [...clean, val];
}

interface ProductTagBadgesProps {
  products: string[] | null | undefined;
  maxVisible?: number;
  size?: 'xs' | 'sm';
  className?: string;
}

/** 只读紧凑产品标签胶囊（适合公海卡片、只读详情页、预览抽屉） */
export function ProductTagBadges({
  products,
  maxVisible,
  size = 'xs',
  className,
}: ProductTagBadgesProps) {
  const clean = useMemo(() => normalizeProductTags(products), [products]);
  const fullTitle = clean.length > 0 ? clean.join('、') : '待挖掘';

  if (isPlaceholderOnly(clean)) {
    return (
      <span
        className={cn(
          'inline-flex items-center rounded border border-dashed border-slate-300 bg-slate-50/80 text-slate-400 leading-none',
          size === 'xs' ? 'px-2 py-0.5 text-[12.5px]' : 'px-2.5 py-1 text-[13px]',
          className,
        )}
      >
        待挖掘
      </span>
    );
  }

  const visible = typeof maxVisible === 'number' && maxVisible > 0 ? clean.slice(0, maxVisible) : clean;
  const overflow = clean.length - visible.length;

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)} title={fullTitle}>
      {visible.map((tag) => (
        <span
          key={tag}
          className={cn(
            'inline-flex items-center rounded-md border font-medium leading-none whitespace-nowrap max-w-full truncate',
            size === 'xs' ? 'px-2 py-0.5 text-[12.5px]' : 'px-2.5 py-1 text-[13px]',
            getProductTagClass(tag),
          )}
        >
          {tag}
        </span>
      ))}
      {overflow > 0 && (
        <span
          className={cn(
            'inline-flex items-center rounded-md border border-slate-200 bg-white text-slate-500 font-medium font-mono leading-none shrink-0',
            size === 'xs' ? 'px-2 py-0.5 text-[12px]' : 'px-2 py-1 text-[12.5px]',
          )}
          title={clean.slice(visible.length).join('、')}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}

interface IntendedProductTagEditorProps {
  products: string[] | null | undefined;
  onChange: (next: string[]) => Promise<void> | void;
  disabled?: boolean;
  size?: 'xs' | 'sm';
  emptyLabel?: string;
  popoverAlign?: 'left' | 'right';
}

/** 可原地增删改的意向产品标签编辑器（带快捷浮层面板） */
export function IntendedProductTagEditor({
  products,
  onChange,
  disabled = false,
  size = 'xs',
  emptyLabel = '意向产品',
  popoverAlign = 'left',
}: IntendedProductTagEditorProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const clean = useMemo(() => normalizeProductTags(products), [products]);
  const realTags = useMemo(() => clean.filter((t) => t !== '待挖掘'), [clean]);
  const standardSet = useMemo(() => new Set<string>(INTENDED_PRODUCTS), []);
  const extraSelectedTags = useMemo(
    () => realTags.filter((t) => !standardSet.has(t)),
    [realTags, standardSet],
  );

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const commit = async (next: string[]) => {
    if (saving || disabled) return;
    setSaving(true);
    try {
      await onChange(normalizeProductTags(next));
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustom = async () => {
    const val = customInput.trim();
    if (!val) return;
    const next = addCustomTag(clean, val);
    setCustomInput('');
    if (next.length !== realTags.length || !next.every((t, i) => t === realTags[i])) {
      await commit(next);
    }
    inputRef.current?.focus();
  };

  return (
    <div ref={wrapperRef} className="relative flex flex-wrap items-center gap-1 min-w-0">
      {realTags.map((tag) => (
        <span
          key={tag}
          className={cn(
            'inline-flex items-center gap-1 rounded-md border font-medium leading-none whitespace-nowrap transition-colors',
            size === 'xs' ? 'pl-2 pr-1.5 py-1 text-[12.5px]' : 'pl-2.5 pr-1.5 py-1 text-[13px]',
            getProductTagClass(tag),
          )}
        >
          <span className="truncate max-w-[140px]">{tag}</span>
          {!disabled && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void commit(realTags.filter((t) => t !== tag))}
              title={`移除「${tag}」`}
              className="rounded hover:bg-black/10 p-0.5 opacity-65 hover:opacity-100 disabled:opacity-30 transition-opacity"
            >
              <X className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
            </button>
          )}
        </span>
      ))}

      {!disabled && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={saving}
          title={realTags.length > 0 ? '添加或修改意向产品标签' : '添加意向产品标签'}
          className={cn(
            'inline-flex items-center gap-0.5 rounded-md border border-dashed transition-colors leading-none shrink-0',
            open
              ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8]'
              : 'border-slate-300 bg-white/80 text-slate-500 hover:border-[#3f8cff] hover:text-[#2573e8] hover:bg-[#eef5ff]/60',
            size === 'xs'
              ? realTags.length > 0
                ? 'px-2 py-1 text-[12.5px]'
                : 'px-2.5 py-1 text-[12.5px]'
              : 'px-2.5 py-1 text-[13px]',
          )}
        >
          {saving ? (
            <Loader2 className={cn('animate-spin', size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3')} />
          ) : (
            <Plus className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
          )}
          {realTags.length === 0 ? <span>{emptyLabel}</span> : size === 'sm' ? <span>添加</span> : null}
        </button>
      )}

      {open && (
        <div
          className={cn(
            'absolute top-full mt-1.5 z-30 w-80 rounded-xl border border-slate-200 bg-white shadow-xl p-3.5 space-y-2.5 text-xs',
            popoverAlign === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800 text-[14px]">选择意向产品标签</span>
            <div className="flex items-center gap-1.5 text-[12px] text-slate-400">
              {saving ? (
                <span className="inline-flex items-center gap-1 text-[#2573e8]">
                  <Loader2 className="w-3 h-3 animate-spin" /> 保存中
                </span>
              ) : (
                <span>可多选 · 点击即保存</span>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-0.5 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {INTENDED_PRODUCTS.map((tag) => {
              const active = realTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  disabled={saving}
                  onClick={() => void commit(toggleTag(realTags, tag))}
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-[13px] font-medium transition-all disabled:opacity-50',
                    active
                      ? cn(getProductTagClass(tag), 'ring-1 ring-current/30 shadow-sm')
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50',
                  )}
                >
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>{tag}</span>
                </button>
              );
            })}
          </div>

          {extraSelectedTags.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1">
              <div className="text-[12px] text-slate-400">自定义 / 历史标签</div>
              <div className="flex flex-wrap gap-1.5">
                {extraSelectedTags.map((tag) => (
                  <span
                    key={tag}
                    className={cn(
                      'inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-md border text-[13px]',
                      getProductTagClass(tag),
                    )}
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void commit(realTags.filter((t) => t !== tag))}
                      className="p-0.5 rounded hover:bg-black/10 opacity-70 hover:opacity-100"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5">
            <input
              ref={inputRef}
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddCustom();
                }
              }}
              maxLength={40}
              placeholder="输入自定义产品标签…"
              className="flex-1 min-w-0 h-9 px-2.5 rounded-md border border-slate-200 text-[13px] focus:outline-none focus:border-[#3f8cff]"
            />
            <button
              type="button"
              disabled={!customInput.trim() || saving}
              onClick={() => void handleAddCustom()}
              className="h-9 px-3 rounded-md bg-[#3f8cff] hover:bg-[#2573e8] text-white text-[13px] font-medium disabled:opacity-40 shrink-0"
            >
              添加
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface IntendedProductTagPickerProps {
  value: string[];
  onChange: (next: string[]) => void;
  className?: string;
}

/** 表单内多选意向产品标签选择器（用于新增客户抽屉 / 编辑资料面板） */
export function IntendedProductTagPicker({
  value,
  onChange,
  className,
}: IntendedProductTagPickerProps) {
  const [customInput, setCustomInput] = useState('');
  const clean = useMemo(() => normalizeProductTags(value).filter((t) => t !== '待挖掘'), [value]);
  const standardSet = useMemo(() => new Set<string>(INTENDED_PRODUCTS), []);
  const customTags = useMemo(() => clean.filter((t) => !standardSet.has(t)), [clean, standardSet]);

  const handleAdd = () => {
    const val = customInput.trim();
    if (!val) return;
    onChange(addCustomTag(clean, val));
    setCustomInput('');
  };

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap gap-1.5">
        {INTENDED_PRODUCTS.map((tag) => {
          const active = clean.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              onClick={() => onChange(toggleTag(clean, tag))}
              className={cn(
                'inline-flex items-center gap-1 px-3 py-1.5 rounded-md border text-[13px] font-medium transition-all',
                active
                  ? cn(getProductTagClass(tag), 'ring-1 ring-current/30 shadow-sm')
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50',
              )}
            >
              {active && <Check className="w-3.5 h-3.5 shrink-0" />}
              <span>{tag}</span>
            </button>
          );
        })}
        {customTags.map((tag) => (
          <span
            key={tag}
            className={cn(
              'inline-flex items-center gap-1 pl-3 pr-1.5 py-1.5 rounded-md border text-[13px] font-medium',
              getProductTagClass(tag),
            )}
          >
            <span>{tag}</span>
            <button
              type="button"
              onClick={() => onChange(clean.filter((t) => t !== tag))}
              title={`移除「${tag}」`}
              className="rounded hover:bg-black/10 p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex items-center gap-1.5 max-w-sm">
        <input
          value={customInput}
          onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          maxLength={40}
          placeholder="其他自定义产品标签，回车添加"
          className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-[#3f8cff]"
        />
        <button
          type="button"
          disabled={!customInput.trim()}
          onClick={handleAdd}
          className="h-9 px-3.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[13px] font-medium disabled:opacity-40 shrink-0"
        >
          添加
        </button>
      </div>
    </div>
  );
}
