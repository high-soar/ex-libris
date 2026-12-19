import { type ReactNode, type RefObject, useRef } from "react";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";

export interface StorageCacheClearModalProps {
  readonly isOpen: boolean;
  readonly cachedCoverCount: number;
  readonly zipIndexCacheCount: number;
  readonly isClearing: boolean;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

export function StorageCacheClearModal({
  isOpen,
  cachedCoverCount,
  zipIndexCacheCount,
  isClearing,
  fallbackFocusRefs,
  onConfirm,
  onClose,
}: StorageCacheClearModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRefs });

  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="storage-cache-clear-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!isClearing) {
            onClose();
          }
        }}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-testid="storage-cache-clear-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="storage-cache-clear-modal-title"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-y-auto overscroll-contain rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <h2
          id="storage-cache-clear-modal-title"
          className="text-base font-bold text-white"
        >
          再生成可能なキャッシュをクリアしますか？
        </h2>

        <p className="mt-2 text-xs leading-relaxed text-slate-300">
          ローカル容量を節約するため、次回表示・閲覧時に自動再生成できるキャッシュデータのみを削除します。
        </p>

        <div className="mt-4 space-y-3 text-xs">
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/25 px-3.5 py-2.5">
            <p className="font-semibold text-amber-200">
              削除されるもの（次回表示時に自動再生成）
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-200">
              <li>表紙サムネイルキャッシュ（現在 {cachedCoverCount} 冊）</li>
              <li>ZIP 目次キャッシュ（現在 {zipIndexCacheCount} 件）</li>
            </ul>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-3.5 py-2.5">
            <p className="font-semibold text-emerald-200">保持されるもの</p>
            <p className="mt-1 leading-relaxed text-slate-200">
              登録フォルダ・蔵書・読書進捗・コレクション・しおり・リーダー設定はそのまま保持されます。
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            data-testid="cancel-clear-storage-cache-button"
            disabled={isClearing}
            onClick={onClose}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            キャンセル
          </button>
          <button
            type="button"
            data-testid="confirm-clear-storage-cache-button"
            disabled={isClearing}
            onClick={onConfirm}
            className="touch-manipulation rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isClearing ? "クリア中..." : "キャッシュをクリアする"}
          </button>
        </div>
      </section>
    </div>
  );
}
