import { beforeEach, describe, expect, it } from "vitest";
import type { ReadingProgressRecord } from "../../storage/types";
import {
  resetReaderNavigationIntent,
  resolveInitialReaderAnchor,
  useReaderNavigationIntentStore,
} from "./readerNavigationIntentStore";

function createProgress(
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  return {
    targetKey: "vol:vol-1",
    volumeId: "vol-1",
    currentPageIndex: 14,
    totalPageCount: 30,
    readStatus: "reading",
    spreadPageOffset: 1,
    lastReadAt: 5000,
    updatedAt: 5000,
    ...overrides,
  };
}

describe("readerNavigationIntentStore", () => {
  beforeEach(() => {
    resetReaderNavigationIntent();
  });

  it("setBookmarkJumpIntent / setIntent / consumeForVolume / clearIntent / resetReaderNavigationIntent が正しく状態遷移すること", () => {
    expect(useReaderNavigationIntentStore.getState().intent).toBeNull();

    useReaderNavigationIntentStore
      .getState()
      .setBookmarkJumpIntent("vol-1", 18);

    const stored = useReaderNavigationIntentStore.getState().intent;
    expect(stored).toMatchObject({
      kind: "bookmark-jump",
      targetVolumeId: "vol-1",
      targetPageIndex: 18,
    });
    expect(typeof stored?.createdAt).toBe("number");

    // 別巻の consumeForVolume では null を返し、vol-1 の intent は消費しない
    expect(
      useReaderNavigationIntentStore.getState().consumeForVolume("vol-2"),
    ).toBeNull();
    expect(useReaderNavigationIntentStore.getState().intent).toEqual(stored);

    // 一致巻で 1 回のみ消費される
    expect(
      useReaderNavigationIntentStore.getState().consumeForVolume("vol-1"),
    ).toEqual(stored);
    expect(useReaderNavigationIntentStore.getState().intent).toBeNull();
    expect(
      useReaderNavigationIntentStore.getState().consumeForVolume("vol-1"),
    ).toBeNull();

    useReaderNavigationIntentStore.getState().setIntent({
      kind: "tr06-next",
      targetVolumeId: "vol-2",
      createdAt: 1234,
    });
    expect(useReaderNavigationIntentStore.getState().intent?.kind).toBe(
      "tr06-next",
    );

    useReaderNavigationIntentStore.getState().clearIntent();
    expect(useReaderNavigationIntentStore.getState().intent).toBeNull();

    useReaderNavigationIntentStore.getState().setIntent({
      kind: "tr06-prev",
      targetVolumeId: "vol-1",
      createdAt: 5678,
    });
    resetReaderNavigationIntent();
    expect(useReaderNavigationIntentStore.getState().intent).toBeNull();
  });

  describe("resolveInitialReaderAnchor", () => {
    it("pageCountが0以下の場合は常に0ページ・オフセット0・Undoターゲットnullを返すこと", () => {
      const saved = createProgress({
        currentPageIndex: 10,
        spreadPageOffset: 1,
      });

      expect(
        resolveInitialReaderAnchor(0, saved, {
          kind: "bookmark-jump",
          targetVolumeId: "vol-1",
          targetPageIndex: 5,
          createdAt: 1000,
        }),
      ).toEqual({
        initialPageIndex: 0,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });
    });

    it("intentがnullの通常オープン時はsavedがあればクランプ済み進捗を復元し、未保存時は先頭を返すこと", () => {
      expect(resolveInitialReaderAnchor(20, null, null)).toEqual({
        initialPageIndex: 0,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });

      expect(
        resolveInitialReaderAnchor(
          10,
          createProgress({ currentPageIndex: 14, spreadPageOffset: 1 }),
          null,
        ),
      ).toEqual({
        initialPageIndex: 9,
        initialSpreadPageOffset: 1,
        initialUndoJumpTarget: null,
      });

      expect(
        resolveInitialReaderAnchor(
          1,
          createProgress({ currentPageIndex: 3, spreadPageOffset: 1 }),
          null,
        ),
      ).toEqual({
        initialPageIndex: 0,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });
    });

    it("bookmark-jump時は指定頁へジャンプし、savedがありかつ頁が異なる場合のみinitialUndoJumpTargetを返すこと", () => {
      // 未保存時: Undo なし
      expect(
        resolveInitialReaderAnchor(20, null, {
          kind: "bookmark-jump",
          targetVolumeId: "vol-1",
          targetPageIndex: 25,
          createdAt: 1000,
        }),
      ).toEqual({
        initialPageIndex: 19,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });

      // saved あり & 頁異なる: Undo ターゲット生成
      expect(
        resolveInitialReaderAnchor(
          20,
          createProgress({ currentPageIndex: 4, spreadPageOffset: 1 }),
          {
            kind: "bookmark-jump",
            targetVolumeId: "vol-1",
            targetPageIndex: 12,
            createdAt: 1000,
          },
        ),
      ).toEqual({
        initialPageIndex: 12,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: {
          pageIndex: 4,
          spreadPageOffset: 1,
        },
      });

      // saved のクランプ後頁 === ジャンプ先頁: Undo なし
      expect(
        resolveInitialReaderAnchor(
          20,
          createProgress({ currentPageIndex: 25, spreadPageOffset: 0 }),
          {
            kind: "bookmark-jump",
            targetVolumeId: "vol-1",
            targetPageIndex: 19,
            createdAt: 1000,
          },
        ),
      ).toEqual({
        initialPageIndex: 19,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });
    });

    it("tr06-next / tr06-prev 時は隣接巻ルール通りに初期位置を決定しUndoターゲットはnullであること", () => {
      expect(
        resolveInitialReaderAnchor(
          20,
          createProgress({ readStatus: "completed", currentPageIndex: 19 }),
          {
            kind: "tr06-next",
            targetVolumeId: "vol-2",
            createdAt: 1000,
          },
        ),
      ).toEqual({
        initialPageIndex: 0,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });

      expect(
        resolveInitialReaderAnchor(
          20,
          createProgress({
            readStatus: "reading",
            currentPageIndex: 7,
            spreadPageOffset: 1,
          }),
          {
            kind: "tr06-next",
            targetVolumeId: "vol-2",
            createdAt: 1000,
          },
        ),
      ).toEqual({
        initialPageIndex: 7,
        initialSpreadPageOffset: 1,
        initialUndoJumpTarget: null,
      });

      expect(
        resolveInitialReaderAnchor(
          20,
          createProgress({
            readStatus: "completed",
            currentPageIndex: 18,
            spreadPageOffset: 0,
          }),
          {
            kind: "tr06-prev",
            targetVolumeId: "vol-1",
            createdAt: 1000,
          },
        ),
      ).toEqual({
        initialPageIndex: 18,
        initialSpreadPageOffset: 0,
        initialUndoJumpTarget: null,
      });
    });
  });
});
