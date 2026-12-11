import type { ReactNode } from "react";
import type { ReadingDirection } from "../../webgl/types";
import type { TapZoneGrid, TapZonePreset } from "./types";

export interface ReaderTapZoneDiagramProps {
  readonly readingDirection: ReadingDirection;
  readonly tapPreset?: TapZonePreset;
  readonly customTapGrid?: TapZoneGrid;
  readonly showTempSpreadHint?: boolean;
  readonly interactive?: boolean;
  readonly disabled?: boolean;
  readonly hudGuardMessage?: string | null;
  readonly onTapCell?: (cellIndex: number) => void;
}

const NEXT_ZONE_CLASS = "bg-indigo-500/15 text-indigo-200";
const PREV_ZONE_CLASS = "bg-slate-800/50 text-slate-200";

function resolveDirectionZones(readingDirection: ReadingDirection) {
  const isRtl = readingDirection === "rtl";
  return {
    directionBadge: isRtl ? "右開き (RTL)" : "左開き (LTR)",
    left: {
      label: isRtl ? "← 次へ" : "← 前へ",
      toneClass: isRtl ? NEXT_ZONE_CLASS : PREV_ZONE_CLASS,
    },
    right: {
      label: isRtl ? "前へ →" : "次へ →",
      toneClass: isRtl ? PREV_ZONE_CLASS : NEXT_ZONE_CLASS,
    },
  } as const;
}

function SideTapZone({
  testId,
  borderClass,
  toneClass,
  label,
  ratioText,
}: {
  readonly testId: string;
  readonly borderClass: string;
  readonly toneClass: string;
  readonly label: string;
  readonly ratioText: string;
}): ReactNode {
  return (
    <div
      data-testid={testId}
      className={`flex min-w-0 flex-col items-center justify-center border-slate-700/80 px-1 py-2 ${borderClass} ${toneClass}`}
    >
      <span className="text-xs font-semibold leading-tight break-words">
        {label}
      </span>
      <span className="mt-1 font-mono text-[10px] text-slate-400">
        {ratioText}
      </span>
    </div>
  );
}

export function ReaderTapZoneDiagram({
  readingDirection,
  showTempSpreadHint = true,
}: ReaderTapZoneDiagramProps): ReactNode {
  const zones = resolveDirectionZones(readingDirection);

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
          {zones.directionBadge}
        </span>
      </div>

      <div className="grid h-40 grid-cols-[30%_40%_30%] overflow-hidden rounded-lg border border-slate-700/80 bg-slate-950/80 text-center">
        <SideTapZone
          testId="tap-zone-left"
          borderClass="border-r"
          toneClass={zones.left.toneClass}
          label={zones.left.label}
          ratioText="左 30%"
        />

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

        <SideTapZone
          testId="tap-zone-right"
          borderClass="border-l"
          toneClass={zones.right.toneClass}
          label={zones.right.label}
          ratioText="右 30%"
        />
      </div>

      {showTempSpreadHint && (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
          ※ 中央下部 30% は単ページ表示時のみ一時見開き（見開き時はHUD開閉）
        </p>
      )}
    </div>
  );
}
