import { describe, expect, it } from "vitest";
import { formatCloudBackupCountLabels } from "./cloudBackupDisplay";

describe("formatCloudBackupCountLabels", () => {
  it("全7種のバックアップ件数を正しい単位付きの日本語ラベル配列へ整形すること (AC-ST-21, AC-ST-22, AC-ST-23)", () => {
    expect(
      formatCloudBackupCountLabels({
        roots: 2,
        series: 12,
        volumes: 48,
        progress: 36,
        collections: 4,
        seriesCollections: 15,
        bookmarks: 7,
      }),
    ).toEqual([
      "登録フォルダ 2 件",
      "作品 12 件",
      "巻 48 冊",
      "進捗 36 件",
      "棚 4 件",
      "棚所属 15 件",
      "しおり 7 件",
    ]);
  });
});
