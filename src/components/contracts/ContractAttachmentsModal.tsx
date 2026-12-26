'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Image as ImageIcon,
  Paperclip,
  RotateCw,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { cn, formatDateTime } from '@/lib/mask';
import type { AppRole, Contract, ContractAttachment } from '@/lib/types';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isImageMime(mime: string, name: string): boolean {
  return mime.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(name);
}

function isWordMime(mime: string, name: string): boolean {
  return (
    mime.includes('wordprocessingml') ||
    mime === 'application/msword' ||
    /\.(docx|doc)$/i.test(name)
  );
}

interface ContractAttachmentsModalProps {
  contract: Contract;
  userRole: AppRole;
  userId: string;
  onClose: () => void;
  onChanged: () => void;
  onToast?: (msg: string) => void;
}

export function ContractAttachmentsModal({
  contract,
  userRole,
  userId,
  onClose,
  onChanged,
  onToast,
}: ContractAttachmentsModalProps) {
  const [attachments, setAttachments] = useState<ContractAttachment[]>(contract.attachments ?? []);
  const [activeId, setActiveId] = useState<string | null>(contract.attachments?.[0]?.id ?? null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const list = contract.attachments ?? [];
    setAttachments(list);
    if (!activeId || !list.some((a) => a.id === activeId)) {
      setActiveId(list[0]?.id ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contract.id, contract.attachments]);

  const active = attachments.find((a) => a.id === activeId) ?? attachments[0] ?? null;

  const canUpload =
    ['boss', 'admin', 'sales_manager', 'finance'].includes(userRole) ||
    (userRole === 'sales' && contract.owner_id === userId);

  const canDelete =
    ['boss', 'admin', 'sales_manager', 'finance'].includes(userRole) ||
    (userRole === 'sales' && contract.owner_id === userId && contract.status === 'draft');

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      const fd = new FormData();
      Array.from(fileList).forEach((f) => fd.append('files', f));
      const res = await fetch(`/api/contracts/${contract.id}/attachments`, {
        method: 'POST',
        body: fd,
      });
      const json = (await res.json().catch(() => ({}))) as {
        attachments?: ContractAttachment[];
        message?: string;
      };
      if (!res.ok) {
        setError(json.message || '补传签约件失败');
        return;
      }
      const added = json.attachments ?? [];
      const next = [...attachments, ...added];
      setAttachments(next);
      if (added[0]) {
        setActiveId(added[0].id);
        setZoom(1);
        setRotation(0);
      }
      onToast?.(`已补传 ${added.length} 份签约原件`);
      onChanged();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (att: ContractAttachment) => {
    if (!window.confirm(`确定要删除签约附件「${att.original_name}」吗？删除后无法恢复。`)) return;
    setError(null);
    setDeletingId(att.id);
    try {
      const res = await fetch(`/api/contracts/${contract.id}/attachments/${att.id}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setError(json.message || '删除附件失败');
        return;
      }
      const next = attachments.filter((a) => a.id !== att.id);
      setAttachments(next);
      setActiveId(next[0]?.id ?? null);
      onToast?.('已删除签约附件');
      onChanged();
    } finally {
      setDeletingId(null);
    }
  };

  const previewUrl = active
    ? `/api/contracts/${contract.id}/attachments/${active.id}?mode=preview`
    : '';
  const downloadUrl = active
    ? `/api/contracts/${contract.id}/attachments/${active.id}?mode=download`
    : '';

  const showImage = Boolean(active && isImageMime(active.mime_type, active.original_name));
  const showIframe = Boolean(
    active &&
      !showImage &&
      (active.mime_type === 'application/pdf' || Boolean(active.preview_path)),
  );
  const isWordWithoutPreview = Boolean(
    active && isWordMime(active.mime_type, active.original_name) && !active.preview_path,
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/45" onClick={onClose} />
      <div className="relative z-10 w-full max-w-5xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* 头部 */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#eef5ff] text-[#2573e8] flex items-center justify-center shrink-0">
              <Paperclip className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                签约原件归档（{attachments.length} 份）
              </div>
              <div className="text-xs text-slate-500 truncate">
                <span className="font-mono mr-2">{contract.contract_no}</span>
                {contract.title}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {canUpload && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".docx,.doc,.pdf,.jpg,.jpeg,.png,.webp"
                  className="hidden"
                  onChange={(e) => void handleUploadFiles(e.target.files)}
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3f8cff] text-white font-medium hover:bg-[#2573e8] disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? '上传中...' : '补传签约件'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
            {error}
          </div>
        )}

        {/* 主体 */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* 左侧文件清单 */}
          <div className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-slate-100 bg-slate-50/60 overflow-y-auto p-3 space-y-1.5 max-h-48 md:max-h-none">
            {attachments.length === 0 ? (
              <div className="text-xs text-slate-400 text-center py-8">
                暂未归档签约原件
              </div>
            ) : (
              attachments.map((att, idx) => {
                const selected = active?.id === att.id;
                const img = isImageMime(att.mime_type, att.original_name);
                return (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => {
                      setActiveId(att.id);
                      setZoom(1);
                      setRotation(0);
                    }}
                    className={cn(
                      'w-full text-left p-2.5 rounded-xl border transition-colors text-xs',
                      selected
                        ? 'border-[#3f8cff] bg-[#eef5ff] text-[#1e40af]'
                        : 'border-slate-200/80 bg-white text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 shrink-0 text-slate-400">
                        {img ? <ImageIcon className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">
                          {idx + 1}. {att.original_name}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-x-2">
                          <span>{formatBytes(att.file_size)}</span>
                          {att.uploaded_by_name && <span>{att.uploaded_by_name}</span>}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateTime(att.created_at)}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* 右侧预览区 */}
          <div className="flex-1 min-h-[380px] flex flex-col bg-slate-100/70">
            {active ? (
              <>
                <div className="px-4 py-2 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700 truncate max-w-[320px]">
                    {active.original_name}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {showImage && (
                      <>
                        <button
                          type="button"
                          onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                          title="缩小"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-11 text-center font-mono text-slate-500">
                          {Math.round(zoom * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                          title="放大"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRotation((r) => (r + 90) % 360)}
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                          title="旋转 90°"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <a
                      href={downloadUrl}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                    >
                      <Download className="w-3.5 h-3.5" /> 下载原件
                    </a>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingId === active.id}
                        onClick={() => void handleDelete(active)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 font-medium disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {deletingId === active.id ? '删除中' : '删除'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-auto flex items-center justify-center p-4 min-h-[360px]">
                  {showImage && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={previewUrl}
                      alt={active.original_name}
                      style={{
                        transform: `scale(${zoom}) rotate(${rotation}deg)`,
                        transformOrigin: 'center center',
                      }}
                      className="max-w-full max-h-[65vh] object-contain rounded shadow bg-white transition-transform"
                    />
                  )}
                  {showIframe && (
                    <iframe
                      title={active.original_name}
                      src={previewUrl}
                      className="w-full h-[65vh] bg-white rounded-lg border border-slate-200 shadow-sm"
                    />
                  )}
                  {isWordWithoutPreview && (
                    <div className="text-center bg-white rounded-xl border border-slate-200 p-8 max-w-sm space-y-3">
                      <FileText className="w-10 h-10 text-[#2573e8] mx-auto" />
                      <div className="text-sm font-semibold text-slate-900">
                        {active.original_name}
                      </div>
                      <p className="text-xs text-slate-500">
                        当前服务器环境未生成该 Word 文档的 PDF 预览副本，请直接下载原件查看。
                      </p>
                      <a
                        href={downloadUrl}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3f8cff] text-white text-xs font-medium hover:bg-[#2573e8]"
                      >
                        <Download className="w-3.5 h-3.5" /> 下载 Word 原件
                      </a>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
                <Paperclip className="w-10 h-10 text-slate-300" />
                <div className="text-sm text-slate-500">该合同尚未上传签约原件</div>
                {canUpload && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3f8cff] text-white text-xs font-medium hover:bg-[#2573e8]"
                  >
                    <Upload className="w-3.5 h-3.5" /> 立即补传签约件
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
