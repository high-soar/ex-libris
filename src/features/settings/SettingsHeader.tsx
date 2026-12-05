import type { ReactNode } from "react";

export interface SettingsHeaderProps {
  readonly isBackBlocked?: boolean;
  readonly onBack: () => void;
}

export function SettingsHeader({
  isBackBlocked = false,
  onBack,
}: SettingsHeaderProps): ReactNode {
  return (
    <header
      style={{ paddingTop: "calc(0.625rem + env(safe-area-inset-top, 0px))" }}
      className="flex items-center gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5 sm:px-6"
    >
      <button
        type="button"
        data-testid="settings-back-button"
        disabled={isBackBlocked}
        onClick={onBack}
        className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
      >
        本棚へ戻る
      </button>
      <h1 className="min-w-0 truncate text-base font-bold tracking-tight text-white sm:text-lg">
        ストレージ連携・設定
      </h1>
    </header>
  );
}
