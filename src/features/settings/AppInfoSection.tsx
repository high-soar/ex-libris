import type { ReactNode } from "react";
import { APP_NAME, APP_VERSION } from "../../shared/constants/app";

export function AppInfoSection(): ReactNode {
  return (
    <section
      data-testid="app-info-section"
      aria-labelledby="app-info-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2
            id="app-info-heading"
            className="text-base font-bold text-white sm:text-lg"
          >
            アプリ情報
          </h2>
          <span className="text-xs font-medium text-slate-400">{APP_NAME}</span>
        </div>
        <span
          data-testid="settings-app-version"
          className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-0.5 font-mono text-xs font-medium text-indigo-300"
        >
          v{APP_VERSION}
        </span>
      </div>
    </section>
  );
}
