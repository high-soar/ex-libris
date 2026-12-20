import type { ReactNode } from "react";
import type { CloudBackupMetadata } from "../../providers/sync/types";
import { formatByteSize, formatSyncTimestamp } from "./bookshelfViewModel";

export interface CloudBackupRecoveryBannerProps {
  readonly latestBackup: CloudBackupMetadata | null;
  readonly backupCount: number;
  readonly onOpenRestore: () => void;
  readonly onDismiss: () => void;
}

export function CloudBackupRecoveryBanner({
  latestBackup,
  backupCount,
  onOpenRestore,
  onDismiss,
}: CloudBackupRecoveryBannerProps): ReactNode {
  if (backupCount <= 0) {
    return null;
  }

  return (
    <section
      data-testid="cloud-backup-recovery-banner"
      role="region"
      aria-label="クラウドバックアップ復元のご案内"
      className="w-full max-w-2xl rounded-2xl border border-indigo-400/40 bg-indigo-950/50 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-indigo-300">
            クラウドバックアップ
          </p>
          <h2 className="mt-1 text-base font-bold text-white">
            復元できるバックアップが {backupCount} 件見つかりました
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-300 sm:text-sm">
            Google Drive の{" "}
            <code className="rounded bg-slate-900/80 px-1 py-0.5 font-mono text-[11px] text-indigo-200">
              appDataFolder
            </code>{" "}
            から蔵書設定・読書進捗・棚・しおりを復元できます。
          </p>
          {latestBackup !== null && (
            <p className="mt-1.5 text-xs text-indigo-200/90">
              最新: {formatSyncTimestamp(latestBackup.createdAt)}（
              {latestBackup.kind === "manual" ? "手動" : "自動"} /{" "}
              {formatByteSize(latestBackup.byteSize)} / 作品{" "}
              {latestBackup.counts.series} 件・巻 {latestBackup.counts.volumes}{" "}
              冊）
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-stretch">
          <button
            type="button"
            data-testid="cloud-backup-recovery-restore-button"
            onClick={onOpenRestore}
            className="touch-manipulation rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-400 sm:text-sm"
          >
            バックアップから復元する
          </button>
          <button
            type="button"
            data-testid="cloud-backup-recovery-dismiss-button"
            onClick={onDismiss}
            className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 sm:text-sm"
          >
            あとで
          </button>
        </div>
      </div>
    </section>
  );
}
