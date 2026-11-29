import { describe, expect, it } from "vitest";
import type { VolumeRecord } from "../../storage/types";
import {
  compareJapaneseAsc,
  resolveRepresentativeVolume,
  sortSeriesItems,
  type SortableSeriesFields,
} from "./seriesOrdering";

function makeVolume(overrides: Partial<VolumeRecord> = {}): VolumeRecord {
  return {
    id: "v-1",
    seriesId: "s-1",
    rootFolderId: "root-1",
    driveFileId: "df-1",
    parentFolderId: "root-1",
    rawFileName: "sample_01.cbz",
    volumeNumber: 1,
    volumeLabel: "第1巻",
    fileSize: 1000,
    md5Checksum: "md5-1",
    coverStatus: "pending",
    coverBlob: null,
    coverPageIndex: 0,
    coverCropMode: "full",
    coverUpdatedAt: null,
    isTrashed: 0,
    driveModifiedTime: 1000,
    addedAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeSortableSeries(
  overrides: Partial<SortableSeriesFields> & { readonly seriesId: string },
): SortableSeriesFields {
  return {
    title: `作品 ${overrides.seriesId}`,
    titleReading: `さくひん ${overrides.seriesId}`,
    authors: [],
    volumeCount: 1,
    lastReadAt: null,
    latestVolumeAddedAt: 1000,
    seriesAddedAt: 1000,
    ...overrides,
  };
}

describe("seriesOrdering (R1-09, AC-BS-10)", () => {
  it("resolveRepresentativeVolumeが空配列でnull、指定ID一致時は該当巻、不一致時は先頭巻を返すこと", () => {
    const v1 = makeVolume({ id: "v-1" });
    const v2 = makeVolume({ id: "v-2" });

    expect(
      resolveRepresentativeVolume({ representativeVolumeId: "v-2" }, []),
    ).toBeNull();
    expect(
      resolveRepresentativeVolume({ representativeVolumeId: "v-2" }, [v1, v2]),
    ).toBe(v2);
    expect(
      resolveRepresentativeVolume({ representativeVolumeId: "v-missing" }, [
        v1,
        v2,
      ]),
    ).toBe(v1);
    expect(
      resolveRepresentativeVolume({ representativeVolumeId: null }, [v1, v2]),
    ).toBe(v1);
  });

  it("compareJapaneseAscが清音・濁音・半濁音・小書き仮名・数値自然順で五十音昇順比較すること (AC-BS-10)", () => {
    // 五十音順（あ→か→さ）
    expect(compareJapaneseAsc("あいう", "かきく")).toBeLessThan(0);
    expect(compareJapaneseAsc("さしす", "かきく")).toBeGreaterThan(0);

    // 清音・濁音・半濁音・小書き仮名は sensitivity: "base" で同一視されること
    expect(compareJapaneseAsc("はは", "ばば")).toBe(0);
    expect(compareJapaneseAsc("はは", "ぱぱ")).toBe(0);
    expect(compareJapaneseAsc("つ", "っ")).toBe(0);

    // 濁音付き語が次の行へ飛ばされないこと（がっこう < さくら）
    expect(compareJapaneseAsc("がっこう", "さくら")).toBeLessThan(0);

    // 数値自然順（2 < 10）
    expect(compareJapaneseAsc("さくひん2", "さくひん10")).toBeLessThan(0);
    expect(compareJapaneseAsc("さくひん10", "さくひん2")).toBeGreaterThan(0);
  });

  it("sortSeriesItemsが6軸すべてで入力配列を破壊せず決定論的タイブレーク付きで並び替えること (AC-BS-10)", () => {
    const input: SortableSeriesFields[] = [
      makeSortableSeries({
        seriesId: "s-b",
        title: "作品B",
        titleReading: "さくひん2",
        authors: ["  ", "さとうたろう"],
        volumeCount: 2,
        lastReadAt: null,
        latestVolumeAddedAt: 3000,
        seriesAddedAt: 1000,
      }),
      makeSortableSeries({
        seriesId: "s-a",
        title: "作品A",
        titleReading: "あきら",
        authors: ["おおともかつひろ"],
        volumeCount: 5,
        lastReadAt: 2000,
        latestVolumeAddedAt: 2000,
        seriesAddedAt: 1000,
      }),
      makeSortableSeries({
        seriesId: "s-c",
        title: "作品C",
        titleReading: "さくひん10",
        authors: ["  あだち充  "],
        volumeCount: 5,
        lastReadAt: 5000,
        latestVolumeAddedAt: 1000,
        seriesAddedAt: 500,
      }),
      makeSortableSeries({
        seriesId: "s-d",
        title: "作品D",
        titleReading: "さくひん2",
        authors: [],
        volumeCount: 2,
        lastReadAt: null,
        latestVolumeAddedAt: 3000,
        seriesAddedAt: 2000,
      }),
    ];

    expect(
      sortSeriesItems(input, "lastReadDesc").map((item) => item.seriesId),
    ).toEqual(["s-c", "s-a", "s-d", "s-b"]);
    expect(
      sortSeriesItems(input, "addedDesc").map((item) => item.seriesId),
    ).toEqual(["s-d", "s-b", "s-a", "s-c"]);
    expect(
      sortSeriesItems(input, "titleAsc").map((item) => item.seriesId),
    ).toEqual(["s-a", "s-b", "s-d", "s-c"]);
    expect(
      sortSeriesItems(input, "titleDesc").map((item) => item.seriesId),
    ).toEqual(["s-c", "s-d", "s-b", "s-a"]);
    expect(
      sortSeriesItems(input, "authorAsc").map((item) => item.seriesId),
    ).toEqual(["s-c", "s-a", "s-b", "s-d"]);
    expect(
      sortSeriesItems(input, "volumeCountDesc").map((item) => item.seriesId),
    ).toEqual(["s-a", "s-c", "s-b", "s-d"]);
    expect(input.map((item) => item.seriesId)).toEqual([
      "s-b",
      "s-a",
      "s-c",
      "s-d",
    ]);
  });

  it("titleAsc/titleDescのタイブレークがtitleReading→title→seriesIdコードポイント昇順で決定論的に働くこと (AC-BS-10)", () => {
    const items: SortableSeriesFields[] = [
      makeSortableSeries({
        seriesId: "s-2",
        title: "同じタイトル",
        titleReading: "おなじ",
      }),
      makeSortableSeries({
        seriesId: "s-1",
        title: "同じタイトル",
        titleReading: "おなじ",
      }),
      makeSortableSeries({
        seriesId: "s-1",
        title: "同じタイトル",
        titleReading: "おなじ",
      }),
      makeSortableSeries({
        seriesId: "s-3",
        title: "あいう",
        titleReading: "おなじ",
      }),
    ];

    // titleAsc: titleReading 同値 → title 昇順（あいう < 同じタイトル）→ seriesId 昇順（s-1, s-1, s-2）
    expect(
      sortSeriesItems(items, "titleAsc").map((item) => item.seriesId),
    ).toEqual(["s-3", "s-1", "s-1", "s-2"]);

    // seriesId の降順入力（a > b 比較分岐）も昇順へ整列すること
    expect(
      sortSeriesItems([items[1]!, items[0]!], "titleAsc").map(
        (item) => item.seriesId,
      ),
    ).toEqual(["s-1", "s-2"]);
    expect(
      sortSeriesItems([items[0]!, items[1]!], "titleAsc").map(
        (item) => item.seriesId,
      ),
    ).toEqual(["s-1", "s-2"]);

    // titleDesc: titleReading 同値 → title 降順（同じタイトル > あいう）→ seriesId は常に昇順（s-1, s-1, s-2）
    expect(
      sortSeriesItems(items, "titleDesc").map((item) => item.seriesId),
    ).toEqual(["s-1", "s-1", "s-2", "s-3"]);
  });

  it("authorAscで先頭非空著者がないシリーズは常に末尾になり、同著者・両方空著者はtitleAscでタイブレークすること (AC-BS-10)", () => {
    const items: SortableSeriesFields[] = [
      makeSortableSeries({
        seriesId: "s-empty-2",
        title: "無著者B",
        titleReading: "むちょしゃb",
        authors: ["", "   "],
      }),
      makeSortableSeries({
        seriesId: "s-same-2",
        title: "同著者B",
        titleReading: "どうちょしゃb",
        authors: ["山田鐘人"],
      }),
      makeSortableSeries({
        seriesId: "s-empty-1",
        title: "無著者A",
        titleReading: "むちょしゃa",
        authors: [],
      }),
      makeSortableSeries({
        seriesId: "s-same-1",
        title: "同著者A",
        titleReading: "どうちょしゃa",
        authors: ["  山田鐘人  ", "アベツカサ"],
      }),
      makeSortableSeries({
        seriesId: "s-first",
        title: "先頭著者",
        titleReading: "せんとう",
        authors: ["あだち充"],
      }),
    ];

    expect(
      sortSeriesItems(items, "authorAsc").map((item) => item.seriesId),
    ).toEqual(["s-first", "s-same-1", "s-same-2", "s-empty-1", "s-empty-2"]);
  });
});
