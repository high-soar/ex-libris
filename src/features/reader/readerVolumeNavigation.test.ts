import { describe, expect, it } from "vitest";
import type { ReadingProgressRecord, VolumeRecord } from "../../storage/types";
import {
  clampReaderPageIndex,
  resolveAdjacentVolumeTargetPage,
  resolveAdjacentVolumes,
} from "./readerVolumeNavigation";

function createVolume(overrides: Partial<VolumeRecord> = {}): VolumeRecord {
  return {
    id: "vol-1",
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "作品 第01巻.cbz",
    driveFileId: "drive-1",
    parentFolderId: "folder-1",
    rootFolderId: "root-visible",
    fileSize: 1024,
    md5Checksum: "md5-1",
    driveModifiedTime: 1000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function createProgress(
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  return {
    targetKey: "vol:vol-2",
    volumeId: "vol-2",
    currentPageIndex: 12,
    totalPageCount: 30,
    readStatus: "reading",
    spreadPageOffset: 1,
    lastReadAt: 2000,
    updatedAt: 2000,
    ...overrides,
  };
}

describe("readerVolumeNavigation", () => {
  describe("clampReaderPageIndex", () => {
    it("pageCountが0以下またはpageIndexが非有限値の場合は0を返し、正常時は整数化して範囲クランプすること", () => {
      expect(clampReaderPageIndex(5, 0)).toBe(0);
      expect(clampReaderPageIndex(5, -3)).toBe(0);
      expect(clampReaderPageIndex(Number.NaN, 10)).toBe(0);
      expect(clampReaderPageIndex(Number.POSITIVE_INFINITY, 10)).toBe(0);
      expect(clampReaderPageIndex(Number.NEGATIVE_INFINITY, 10)).toBe(0);
      expect(clampReaderPageIndex(-2, 10)).toBe(0);
      expect(clampReaderPageIndex(25, 10)).toBe(9);
      expect(clampReaderPageIndex(4.8, 10)).toBe(4);
    });
  });

  describe("resolveAdjacentVolumes", () => {
    it("非ゴミ箱かつ可視ルートに属する巻のみをcompareVolumesForDisplay順で並べて前後巻を返すこと", () => {
      const visibleRootIds = new Set(["root-visible"]);
      const vol3 = createVolume({
        id: "vol-3",
        volumeNumber: 3,
        volumeLabel: "第03巻",
        rawFileName: "作品 第03巻.cbz",
      });
      const vol1 = createVolume({
        id: "vol-1",
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rawFileName: "作品 第01巻.cbz",
      });
      const vol2 = createVolume({
        id: "vol-2",
        volumeNumber: 2,
        volumeLabel: "第02巻",
        rawFileName: "作品 第02巻.cbz",
      });
      const trashedBetween = createVolume({
        id: "vol-trashed",
        volumeNumber: 1.5,
        volumeLabel: "第01.5巻",
        isTrashed: 1,
      });
      const hiddenSecret = createVolume({
        id: "vol-secret",
        volumeNumber: 2.5,
        volumeLabel: "第02.5巻",
        rootFolderId: "root-secret",
      });

      const unordered = [vol3, trashedBetween, vol1, hiddenSecret, vol2];

      expect(
        resolveAdjacentVolumes(unordered, "vol-2", visibleRootIds),
      ).toEqual({
        prevVolume: vol1,
        nextVolume: vol3,
      });
      expect(
        resolveAdjacentVolumes(unordered, "vol-1", visibleRootIds),
      ).toEqual({
        prevVolume: null,
        nextVolume: vol2,
      });
      expect(
        resolveAdjacentVolumes(unordered, "vol-3", visibleRootIds),
      ).toEqual({
        prevVolume: vol2,
        nextVolume: null,
      });
    });

    it("現在巻が不在・ゴミ箱・非表示ルート・単巻のみの場合は前後ともnullを返すこと", () => {
      const visibleRootIds = new Set(["root-visible"]);
      const vol1 = createVolume({ id: "vol-1" });
      const trashed = createVolume({ id: "vol-trashed", isTrashed: 1 });
      const hidden = createVolume({
        id: "vol-hidden",
        rootFolderId: "root-secret",
      });

      expect(resolveAdjacentVolumes([vol1], "vol-1", visibleRootIds)).toEqual({
        prevVolume: null,
        nextVolume: null,
      });
      expect(
        resolveAdjacentVolumes(
          [vol1, trashed, hidden],
          "vol-trashed",
          visibleRootIds,
        ),
      ).toEqual({
        prevVolume: null,
        nextVolume: null,
      });
      expect(
        resolveAdjacentVolumes(
          [vol1, trashed, hidden],
          "vol-hidden",
          visibleRootIds,
        ),
      ).toEqual({
        prevVolume: null,
        nextVolume: null,
      });
      expect(resolveAdjacentVolumes([vol1], "missing", visibleRootIds)).toEqual(
        {
          prevVolume: null,
          nextVolume: null,
        },
      );
    });
  });

  describe("resolveAdjacentVolumeTargetPage", () => {
    it("pageCountが0以下の場合は方向や保存進捗に関わらず先頭0ページ・オフセット0を返すこと", () => {
      const saved = createProgress({
        currentPageIndex: 5,
        readStatus: "reading",
        spreadPageOffset: 1,
      });

      expect(resolveAdjacentVolumeTargetPage("next", 0, saved)).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
      expect(resolveAdjacentVolumeTargetPage("prev", -2, saved)).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
    });

    it("next方向ではreadStatus==='reading'のときのみクランプ済み保存位置を再開し、未読・読了・未保存は0ページを返すこと", () => {
      expect(resolveAdjacentVolumeTargetPage("next", 20, null)).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "next",
          20,
          createProgress({ readStatus: "unread", currentPageIndex: 8 }),
        ),
      ).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "next",
          20,
          createProgress({ readStatus: "completed", currentPageIndex: 19 }),
        ),
      ).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "next",
          20,
          createProgress({
            readStatus: "reading",
            currentPageIndex: 9,
            spreadPageOffset: 1,
          }),
        ),
      ).toEqual({
        pageIndex: 9,
        spreadPageOffset: 1,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "next",
          1,
          createProgress({
            readStatus: "reading",
            currentPageIndex: 5,
            spreadPageOffset: 1,
          }),
        ),
      ).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
    });

    it("prev方向ではsaved!==nullなら読了・読書中を問わず範囲クランプした保存位置とずらしを返すこと", () => {
      expect(resolveAdjacentVolumeTargetPage("prev", 20, null)).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "prev",
          20,
          createProgress({
            readStatus: "completed",
            currentPageIndex: 25,
            spreadPageOffset: 0,
          }),
        ),
      ).toEqual({
        pageIndex: 19,
        spreadPageOffset: 0,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "prev",
          15,
          createProgress({
            readStatus: "reading",
            currentPageIndex: -3,
            spreadPageOffset: 1,
          }),
        ),
      ).toEqual({
        pageIndex: 0,
        spreadPageOffset: 1,
      });
      expect(
        resolveAdjacentVolumeTargetPage(
          "prev",
          1,
          createProgress({
            readStatus: "completed",
            currentPageIndex: 3,
            spreadPageOffset: 1,
          }),
        ),
      ).toEqual({
        pageIndex: 0,
        spreadPageOffset: 0,
      });
    });
  });
});
