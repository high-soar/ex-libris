import { create } from "zustand";
import type { ReadingProgressRecord } from "../../storage/types";
import type { SpreadPageOffset } from "../../webgl/types";
import {
  type AdjacentVolumeTargetPage,
  clampReaderPageIndex,
  resolveAdjacentVolumeTargetPage,
  resolveSavedReaderPage,
} from "./readerVolumeNavigation";
import type { SplitHalfStep } from "./spreadLayout";

export interface UndoJumpTarget {
  readonly pageIndex: number;
  readonly spreadPageOffset: SpreadPageOffset;
  readonly splitHalfStep: SplitHalfStep;
}

export type ReaderNavigationIntent =
  | {
      readonly targetVolumeId: string;
      readonly kind: "tr06-next" | "tr06-prev";
    }
  | {
      readonly targetVolumeId: string;
      readonly kind: "bookmark-jump";
      readonly initialPageIndex: number;
    };

export interface InitialReaderAnchor {
  readonly initialPageIndex: number;
  readonly initialSpreadPageOffset: SpreadPageOffset;
  readonly initialUndoJumpTarget: UndoJumpTarget | null;
}

export interface ReaderNavigationIntentState {
  readonly intent: ReaderNavigationIntent | null;
  readonly setIntent: (intent: ReaderNavigationIntent | null) => void;
  readonly setBookmarkJumpIntent: (
    targetVolumeId: string,
    initialPageIndex: number,
  ) => void;
  readonly consumeForVolume: (
    volumeId: string,
  ) => ReaderNavigationIntent | null;
  readonly clearIntent: () => void;
}

export const useReaderNavigationIntentStore =
  create<ReaderNavigationIntentState>((set, get) => ({
    intent: null,
    setIntent: (intent) => set({ intent }),
    setBookmarkJumpIntent: (targetVolumeId, initialPageIndex) =>
      set({
        intent: {
          targetVolumeId,
          kind: "bookmark-jump",
          initialPageIndex,
        },
      }),
    consumeForVolume: (volumeId) => {
      const current = get().intent;
      if (current === null || current.targetVolumeId !== volumeId) {
        return null;
      }
      set({ intent: null });
      return current;
    },
    clearIntent: () => set({ intent: null }),
  }));

export function resetReaderNavigationIntent(): void {
  useReaderNavigationIntentStore.setState({ intent: null });
}

function toPlainAnchor(
  resolved: AdjacentVolumeTargetPage,
): InitialReaderAnchor {
  return {
    initialPageIndex: resolved.pageIndex,
    initialSpreadPageOffset: resolved.spreadPageOffset,
    initialUndoJumpTarget: null,
  };
}

export function resolveInitialReaderAnchor(
  pageCount: number,
  saved: ReadingProgressRecord | null,
  intent: ReaderNavigationIntent | null,
): InitialReaderAnchor {
  if (pageCount <= 0) {
    return toPlainAnchor({ pageIndex: 0, spreadPageOffset: 0 });
  }

  if (intent?.kind === "bookmark-jump") {
    const targetPageIndex = clampReaderPageIndex(
      intent.initialPageIndex,
      pageCount,
    );
    const savedAnchor =
      saved !== null ? resolveSavedReaderPage(pageCount, saved) : null;
    return {
      initialPageIndex: targetPageIndex,
      initialSpreadPageOffset: savedAnchor?.spreadPageOffset ?? 0,
      initialUndoJumpTarget:
        savedAnchor !== null && savedAnchor.pageIndex !== targetPageIndex
          ? {
              pageIndex: savedAnchor.pageIndex,
              spreadPageOffset: savedAnchor.spreadPageOffset,
              splitHalfStep: 0,
            }
          : null,
    };
  }

  if (intent !== null) {
    const direction = intent.kind === "tr06-next" ? "next" : "prev";
    return toPlainAnchor(
      resolveAdjacentVolumeTargetPage(direction, pageCount, saved),
    );
  }

  if (saved === null) {
    return toPlainAnchor({ pageIndex: 0, spreadPageOffset: 0 });
  }

  return toPlainAnchor(resolveSavedReaderPage(pageCount, saved));
}
