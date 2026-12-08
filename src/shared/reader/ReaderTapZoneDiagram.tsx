import type { ReactNode } from "react";
import type { ReadingDirection } from "../../webgl/types";

export interface ReaderTapZoneDiagramProps {
  readonly readingDirection: ReadingDirection;
  readonly showTempSpreadHint?: boolean;
}

export function ReaderTapZoneDiagram({
  readingDirection,
  showTempSpreadHint = true,
}: ReaderTapZoneDiagramProps): ReactNode {
  const isRtl = readingDirection === "rtl";
  const leftLabel = isRtl ? "← 次へ" : "← 前へ";
  const rightLabel = isRtl ? "前へ →" : "次へ →";
  const nextZoneClass = "bg-indigo-500/15 text-indigo-200";
  const prevZoneClass = "bg-slate-800/50 text-slate-200";

  return (
    <div
      data-testid="reader-tap-zone-diagram"
      data-reading-direction={readingDirection}
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-slate-200"
    >
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-slate-300">
        <span className="font-semibold text-slate-100">
          タップ操作領域（固定）
        </span>
        <span className="shrink-0 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-indigo-300">
          {isRtl ? "右開き (RTL)" : "左開き (LTR)"}
        </span>
      </div>

      <div className="grid h-40 grid-cols-[30%_40%_30%] overflow-hidden rounded-lg border border-slate-700/80 bg-slate-950/80 text-center">
        <div
          data-testid="tap-zone-left"
          className={`flex min-w-0 flex-col items-center justify-center border-r border-slate-700/80 px-1 py-2 ${
            isRtl ? nextZoneClass : prevZoneClass
          }`}
        >
          <span className="text-xs font-semibold leading-tight break-words">
            {leftLabel}
          </span>
          <span className="mt-1 font-mono text-[10px] text-slate-400">
            左 30%
          </span>
        </div>

        <div className="flex min-w-0 flex-col">
          {showTempSpreadHint ? (
            <>
              <div
                data-testid="tap-zone-center-hud"
                className="flex h-[70%] min-w-0 flex-col items-center justify-center border-b border-slate-700/80 bg-slate-900/60 px-1 py-1"
              >
                <span className="text-xs font-semibold leading-tight text-slate-100">
                  HUD開閉
                </span>
                <span className="mt-0.5 font-mono text-[10px] text-slate-400">
                  上中 70%
                </span>
              </div>
              <div
                data-testid="tap-zone-center-temp-spread"
                className="flex h-[30%] min-w-0 flex-col items-center justify-center bg-amber-500/15 px-1 py-0.5 text-amber-200"
              >
                <span className="text-[11px] font-semibold leading-tight">
                  一時見開き
                </span>
                <span className="text-[10px] leading-tight text-amber-300/90">
                  単ページ時
                </span>
              </div>
            </>
          ) : (
            <div
              data-testid="tap-zone-center-hud"
              className="flex h-full min-w-0 flex-col items-center justify-center bg-slate-900/60 px-1 py-2"
            >
              <span className="text-xs font-semibold leading-tight text-slate-100">
                HUD開閉
              </span>
              <span className="mt-0.5 font-mono text-[10px] text-slate-400">
                中央 40%
              </span>
            </div>
          )}
        </div>

        <div
          data-testid="tap-zone-right"
          className={`flex min-w-0 flex-col items-center justify-center border-l border-slate-700/80 px-1 py-2 ${
            isRtl ? prevZoneClass : nextZoneClass
          }`}
        >
          <span className="text-xs font-semibold leading-tight break-words">
            {rightLabel}
          </span>
          <span className="mt-1 font-mono text-[10px] text-slate-400">
            右 30%
          </span>
        </div>
      </div>

      {showTempSpreadHint && (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
          ※ 中央下部 30% は単ページ表示時のみ一時見開き（見開き時はHUD開閉）
        </p>
      )}
    </div>
  );
}
