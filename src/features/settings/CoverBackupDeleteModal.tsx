import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import { formatByteSize } from "../bookshelf/bookshelfViewModel";

export interface CoverBackupDeleteModalProps {
  readonly isOpen: boolean;
  readonly syncedCoverCount: number;
  readonly syncedTotalBytes: number;
  readonly isDeleting: boolean;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
  readonly onConfirm: (options: {
    readonly disableAutoUpload: boolean;
  }) => void;
  readonly onClose: () => void;
}

export function CoverBackupDeleteModal({
  isOpen,
  syncedCoverCount,
  syncedTotalBytes,
  isDeleting,
  fallbackFocusRefs,
  onConfirm,
  onClose,
}: CoverBackupDeleteModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const [disableAutoUpload, setDisableAutoUpload] = useState<boolean>(true);

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRefs });

  useEffect(() => {
    if (isOpen) {
      setDisableAutoUpload(true);
    }
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const hasSyncedSummary = syncedCoverCount > 0 || syncedTotalBytes > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="cover-backup-delete-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!isDeleting) {
            onClose();
          }
        }}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-testid="cover-backup-delete-modal"
        role="dialog"
        aria-modal="true"
        aria-label="クラウド上の表紙データを削除"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-y-auto overscroll-contain rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <h2 className="text-base font-bold text-white">
          クラウド上の表紙データを削除しますか？
        </h2>

        <p className="mt-2 text-xs leading-relaxed text-slate-300">
          Google Drive アプリ専用領域（
          <code className="rounded bg-slate-800 px-1 py-0.5 font-mono text-indigo-300">
            appDataFolder
          </code>
          ）に保存された表紙サムネイルのバックアップのみを削除します。
        </p>

        <div className="mt-4 space-y-3 text-xs">
          <div className="rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5">
            <p className="font-semibold text-rose-200">削除されるもの</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-200">
              <li>
                Google Drive 上のすべての表紙差分パックおよび表紙マニフェスト
              </li>
              {hasSyncedSummary && (
                <li>
                  現在の保存サマリ: {syncedCoverCount} 冊 /{" "}
                  {formatByteSize(syncedTotalBytes)}
                </li>
              )}
            </ul>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-3.5 py-2.5">
            <p className="font-semibold text-emerald-200">保持されるもの</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 leading-relaxed text-slate-200">
              <li>軽量メタバックアップ（.json.gz）スナップショット一式</li>
              <li>
                端末ローカルの表紙サムネイルキャッシュ・蔵書・読書進捗・コレクション・しおり・リーダー設定
              </li>
            </ul>
          </div>
        </div>

        <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-700/80 bg-slate-950/50 px-3.5 py-3 text-xs text-slate-200">
          <input
            type="checkbox"
            data-testid="cover-backup-delete-disable-auto-checkbox"
            checked={disableAutoUpload}
            disabled={isDeleting}
            onChange={(event) => {
              setDisableAutoUpload(event.currentTarget.checked);
            }}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <span className="leading-relaxed">
            <span className="block font-semibold text-slate-100">
              削除後に表紙の自動バックアップを OFF にする
            </span>
            <span className="mt-0.5 block text-[11px] text-slate-400">
              削除直後に自動バックアップが再実行されるのを防ぎます。
            </span>
          </span>
        </label>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            data-testid="cancel-delete-cover-backup-button"
            disabled={isDeleting}
            onClick={onClose}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            キャンセル
          </button>
          <button
            type="button"
            data-testid="confirm-delete-cover-backup-button"
            disabled={isDeleting}
            onClick={() => onConfirm({ disableAutoUpload })}
            className="touch-manipulation rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isDeleting ? "削除中..." : "クラウド表紙を削除する"}
          </button>
        </div>
      </section>
    </div>
  );
}
