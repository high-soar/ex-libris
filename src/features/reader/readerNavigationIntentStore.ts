import { create } from "zustand";
import type { ReadingProgressRecord } from "../../storage/types";
import type { SpreadPageOffset } from "../../webgl/types";

export interface UndoJumpTarget {
  readonly pageIndex: number;
  readonly spreadPageOffset: SpreadPageOffset;
}

export type ReaderNavigationIntent =
  | {
      readonly kind: "bookmark-jump";
      readonly targetVolumeId: string;
      readonly targetPageIndex: number;
      readonly createdAt: number;
    }
  | {
      readonly kind: "tr06-next";
      readonly targetVolumeId: string;
      readonly createdAt: number;
    }
  | {
      readonly kind: "tr06-prev";
      readonly targetVolumeId: string;
      readonly createdAt: number;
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
    targetPageIndex: number,
  ) => void;
  readonly consumeForVolume: (
    volumeId: string,
  ) => ReaderNavigationIntent | null;
  readonly clearIntent: () => void;
}

export const useReaderNavigationIntentStore =
  create<ReaderNavigationIntentState>(() => ({
    intent: null,
    setIntent: () => {},
    setBookmarkJumpIntent: () => {},
    consumeForVolume: () => null,
    clearIntent: () => {},
  }));

export function resetReaderNavigationIntent(): void {}

export function resolveInitialReaderAnchor(
  pageCount: number,
  saved: ReadingProgressRecord | null,
  intent: ReaderNavigationIntent | null,
): InitialReaderAnchor {
  void pageCount;
  void saved;
  void intent;
  throw new Error("resolveInitialReaderAnchor is not implemented");
}
