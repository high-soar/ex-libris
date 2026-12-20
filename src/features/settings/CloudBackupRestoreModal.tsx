import { type ReactNode, type RefObject, useRef } from "react";
import type { CloudBackupMetadata } from "../../providers/sync/types";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import {
  formatByteSize,
  formatSyncTimestamp,
} from "../bookshelf/bookshelfViewModel";

export interface CloudBackupRestoreModalProps {
  readonly target: CloudBackupMetadata | null;
  readonly currentActiveRootCount: number;
  readonly currentActiveSeriesCount: number;
  readonly currentActiveVolumeCount: number;
  readonly isRestoring: boolean;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

export function CloudBackupRestoreModal({
  target,
  currentActiveRootCount,
  currentActiveSeriesCount,
  currentActiveVolumeCount,
  isRestoring,
  fallbackFocusRefs,
  onConfirm,
  onClose,
}: CloudBackupRestoreModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  useModalFocusTrap({
    isOpen: target !== null,
    containerRef: dialogRef,
    fallbackFocusRefs,
  });

  if (target === null) {
    return null;
  }

  const hasExistingData =
    currentActiveRootCount > 0 ||
    currentActiveSeriesCount > 0 ||
    currentActiveVolumeCount > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="cloud-backup-restore-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!isRestoring) {
            onClose();
          }
        }}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-testid="cloud-backup-restore-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-backup-restore-modal-title"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-y-auto overscroll-contain rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <h2
          id="cloud-backup-restore-modal-title"
          className="text-base font-bold text-white"
        >
          このバックアップから復元しますか？
        </h2>

        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
              {target.kind === "manual" ? "手動" : "自動"}
            </span>
            <span className="font-medium text-slate-100">
              {formatSyncTimestamp(target.createdAt)}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-300">
            <span>v{target.appVersion}</span>
            <span>{formatByteSize(target.byteSize)}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-800/80 pt-2 text-slate-200">
            <span>登録フォルダ {target.counts.roots} 件</span>
            <span>作品 {target.counts.series} 件</span>
            <span>巻 {target.counts.volumes} 冊</span>
            <span>進捗 {target.counts.progress} 件</span>
            <span>棚 {target.counts.collections} 件</span>
            <span>棚所属 {target.counts.seriesCollections} 件</span>
            <span>しおり {target.counts.bookmarks} 件</span>
          </div>
        </div>

        {hasExistingData && (
          <div
            data-testid="cloud-backup-restore-overwrite-warning"
            role="alert"
            className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200"
          >
            <p className="font-semibold text-rose-100">
              現在の端末データは上書きされます
            </p>
            <p className="mt-1">
              現在保存されているデータ（登録フォルダ {currentActiveRootCount} 件
              / 作品 {currentActiveSeriesCount} 件 / 巻{" "}
              {currentActiveVolumeCount}{" "}
              冊）は選択したバックアップの内容で置換されます。
            </p>
          </div>
        )}

        <div className="mt-3 space-y-2.5 text-xs">
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/25 px-3.5 py-2.5">
            <p className="font-semibold text-amber-200">置換されるもの</p>
            <p className="mt-1 leading-relaxed text-slate-200">
              登録フォルダ・作品・巻メタ（表紙は未抽出へ初期化）・Drive
              巻進捗・棚・棚所属・しおり・リーダー既定設定
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-3.5 py-2.5">
            <p className="font-semibold text-emerald-200">保持されるもの</p>
            <p className="mt-1 leading-relaxed text-slate-200">
              ZIP 目次キャッシュ・ローカル一時 ZIP 履歴・Google Books API
              キー・クラウドバックアップ設定
            </p>
          </div>

          <div className="rounded-xl border border-slate-700/80 bg-slate-950/50 px-3.5 py-2.5 text-slate-300">
            <p className="font-semibold text-slate-100">注意事項</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 leading-relaxed">
              <li>
                Drive 同期カーソルは初期化され、復元後の Drive
                同期は自動起動せず必要時に手動実行となります。
              </li>
              <li>復元後はシークレット館表示 OFF が維持されます。</li>
            </ul>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            data-testid="cancel-restore-cloud-backup-button"
            disabled={isRestoring}
            onClick={onClose}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            キャンセル
          </button>
          <button
            type="button"
            data-testid="confirm-restore-cloud-backup-button"
            disabled={isRestoring}
            onClick={onConfirm}
            className="touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isRestoring ? "復元中..." : "この内容で復元する"}
          </button>
        </div>
      </section>
    </div>
  );
}
