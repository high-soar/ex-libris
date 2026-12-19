import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { db, resetTestDb } from "../db";
import type { SeriesRecord } from "../types";
import {
  DexieSeriesRepository,
  compareSeriesAsc,
  isValidSeriesRecord,
} from "./seriesRepository";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createValidSeries(
  overrides: Partial<SeriesRecord> = {},
): SeriesRecord {
  return {
    id: "series-1",
    title: "ワンピース",
    titleReading: "わんぴーす",
    authors: ["尾田栄一郎"],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: ["ワンピース"],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

describe("DexieSeriesRepository", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await resetTestDb();
  });

  it("findOrCreateByParsedTitleで新規作成・正規化タイトル名寄せ・未ロック著者マージ・ロック保護・updatedAt非汚染が正しく動作すること (AC-GD-11)", async () => {
    let clock = 1000;
    let seq = 0;
    const repo = new DexieSeriesRepository(db, {
      now: () => clock,
      idGenerator: () => {
        seq += 1;
        return `series-gen-${seq}`;
      },
    });

    // 空白のみのタイトルは拒否すること
    await expect(
      repo.findOrCreateByParsedTitle({
        title: "   ",
        titleReading: "",
        authors: [],
      }),
    ).rejects.toThrow();

    // 初回作成（titleReading 空時は title フォールバック、authors はトリム＋重複排除）
    const created = await repo.findOrCreateByParsedTitle({
      title: "  Ｒｅ：ゼロ〜異世界生活  ",
      titleReading: "   ",
      authors: [" 長月達平 ", "", "長月達平"],
    });
    expect(created).toEqual({
      id: "series-gen-1",
      title: "Ｒｅ：ゼロ〜異世界生活",
      titleReading: "Ｒｅ：ゼロ〜異世界生活",
      authors: ["長月達平"],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["re:ゼロ~異世界生活"],
      metadataLocked: false,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    });

    // 正規化キー一致（半角/全角・波ダッシュ揺れ）で既存へ名寄せ＋未ロック著者マージ（updatedAt は変更しない）
    clock = 2500;
    const matchedWithNewAuthor = await repo.findOrCreateByParsedTitle({
      title: "re:ゼロ～異世界生活",
      titleReading: "re:ぜろ～いせかいせいかつ",
      authors: ["長月達平", "大塚真一郎"],
    });
    expect(matchedWithNewAuthor.id).toBe("series-gen-1");
    expect(matchedWithNewAuthor.authors).toEqual(["長月達平", "大塚真一郎"]);
    expect(matchedWithNewAuthor.addedAt).toBe(1000);
    expect(matchedWithNewAuthor.updatedAt).toBe(1000);

    // 既存著者のみで差分がない場合はそのまま返却し updatedAt も変更しないこと
    clock = 3000;
    const matchedNoDiff = await repo.findOrCreateByParsedTitle({
      title: "Re:ゼロ~異世界生活",
      titleReading: "re:ぜろ~いせかいせいかつ",
      authors: ["大塚真一郎"],
    });
    expect(matchedNoDiff.id).toBe("series-gen-1");
    expect(matchedNoDiff.authors).toEqual(["長月達平", "大塚真一郎"]);
    expect(matchedNoDiff.updatedAt).toBe(1000);

    // metadataLocked === true の場合は新規著者をマージせず保護すること
    await db.series.put({
      ...matchedNoDiff,
      metadataLocked: true,
      updatedAt: 3200,
    });
    clock = 4000;
    const lockedMatch = await repo.findOrCreateByParsedTitle({
      title: "re:ゼロ~異世界生活",
      titleReading: "re:ぜろ~いせかいせいかつ",
      authors: ["新規作画者"],
    });
    expect(lockedMatch.authors).toEqual(["長月達平", "大塚真一郎"]);
    expect(lockedMatch.updatedAt).toBe(3200);

    // deletedAt !== null の論理削除済みシリーズには名寄せせず新規作成すること
    await db.series.put({
      ...lockedMatch,
      deletedAt: 4100,
    });
    clock = 5000;
    const recreated = await repo.findOrCreateByParsedTitle({
      title: "Re:ゼロ~異世界生活",
      titleReading: "re:ぜろ~いせかいせいかつ",
      authors: ["長月達平"],
    });
    expect(recreated.id).toBe("series-gen-2");
    expect(recreated.titleReading).toBe("re:ぜろ~いせかいせいかつ");
    expect(recreated.addedAt).toBe(5000);
    expect(recreated.updatedAt).toBe(5000);
  });

  it("getById・listActive（addedAt昇順・id昇順）・mergeAuthorsIfUnlocked・updateLastReadAtがupdatedAt非汚染で動作すること", async () => {
    const repo = new DexieSeriesRepository();

    await db.series.bulkPut([
      createValidSeries({
        id: "s-b",
        title: "作品B",
        addedAt: 2000,
        updatedAt: 2000,
      }),
      createValidSeries({
        id: "s-a",
        title: "作品A",
        addedAt: 2000,
        updatedAt: 2000,
      }),
      createValidSeries({
        id: "s-0",
        title: "作品0",
        addedAt: 1000,
        updatedAt: 1000,
      }),
      createValidSeries({
        id: "s-deleted",
        title: "削除済み",
        addedAt: 500,
        updatedAt: 500,
        deletedAt: 900,
      }),
    ]);

    const active = await repo.listActive();
    expect(active.map((s) => s.id)).toEqual(["s-0", "s-a", "s-b"]);
    expect(compareSeriesAsc(active[1]!, active[2]!)).toBe(-1);
    expect(compareSeriesAsc(active[2]!, active[1]!)).toBe(1);
    expect(compareSeriesAsc(active[1]!, active[1]!)).toBe(0);

    expect(await repo.getById("  ")).toBeNull();
    expect(await repo.getById("missing")).toBeNull();
    expect((await repo.getById(" s-a "))?.title).toBe("作品A");
    expect((await repo.getById("s-deleted"))?.deletedAt).toBe(900);

    // mergeAuthorsIfUnlocked: 未ロック時は重複排除追加し updatedAt 非汚染
    const merged = await repo.mergeAuthorsIfUnlocked(" s-a ", [
      "尾田栄一郎",
      " 共同著者 ",
      "共同著者",
      "   ",
    ]);
    expect(merged?.authors).toEqual(["尾田栄一郎", "共同著者"]);
    expect(merged?.updatedAt).toBe(2000);

    // 変化なし・空著者配列・未存在・空ID・削除済み・ロック済み
    expect(
      (await repo.mergeAuthorsIfUnlocked("s-a", ["共同著者"]))?.authors,
    ).toEqual(["尾田栄一郎", "共同著者"]);
    expect(
      (await repo.mergeAuthorsIfUnlocked("s-a", ["   "]))?.authors,
    ).toEqual(["尾田栄一郎", "共同著者"]);
    expect(await repo.mergeAuthorsIfUnlocked("  ", ["著者"])).toBeNull();
    expect(await repo.mergeAuthorsIfUnlocked("missing", ["著者"])).toBeNull();
    expect(await repo.mergeAuthorsIfUnlocked("s-deleted", ["著者"])).toBeNull();

    await db.series.put(
      createValidSeries({
        id: "s-locked",
        metadataLocked: true,
        authors: ["固定著者"],
        updatedAt: 7777,
      }),
    );
    const lockedMerged = await repo.mergeAuthorsIfUnlocked("s-locked", [
      "新著者",
    ]);
    expect(lockedMerged?.authors).toEqual(["固定著者"]);
    expect(lockedMerged?.updatedAt).toBe(7777);

    // updateLastReadAt: lastReadAt のみ更新し updatedAt は非汚染
    const readUpdated = await repo.updateLastReadAt(" s-b ", 9999);
    expect(readUpdated?.lastReadAt).toBe(9999);
    expect(readUpdated?.updatedAt).toBe(2000);

    expect(await repo.updateLastReadAt("   ", 9999)).toBeNull();
    expect(await repo.updateLastReadAt("s-b", Number.NaN)).toBeNull();
    expect(await repo.updateLastReadAt("missing", 9999)).toBeNull();
    expect(await repo.updateLastReadAt("s-deleted", 9999)).toBeNull();

    // デフォルト idGenerator (crypto.randomUUID) で新規作成できること
    const defaultGenerated = await repo.findOrCreateByParsedTitle({
      title: "UUID生成テスト作品",
      titleReading: "uuidせいせいてすとさくひん",
      authors: [],
    });
    expect(defaultGenerated.id.length).toBeGreaterThan(0);
  });

  it("破損レコードをgetById/listActive/findOrCreateByParsedTitle/mergeAuthorsIfUnlocked/updateLastReadAtで除外・自動削除すること", async () => {
    const repo = new DexieSeriesRepository(db);

    const invalidCases: SeriesRecord[] = [
      createValidSeries({ id: "   " }),
      createValidSeries({ id: "bad-title", title: "   " }),
      createValidSeries({
        id: "bad-reading",
        titleReading: 123 as unknown as string,
      }),
      createValidSeries({
        id: "bad-authors",
        authors: ["ok", 1 as unknown as string],
      }),
      createValidSeries({
        id: "bad-authors-nonarray",
        authors: "str" as unknown as string[],
      }),
      createValidSeries({
        id: "bad-publisher",
        publisher: null as unknown as string,
      }),
      createValidSeries({ id: "bad-label", label: null as unknown as string }),
      createValidSeries({ id: "bad-tags", tags: [null as unknown as string] }),
      createValidSeries({
        id: "bad-synopsis",
        synopsis: 0 as unknown as string,
      }),
      createValidSeries({
        id: "bad-status",
        publicationStatus: "hiatus" as SeriesRecord["publicationStatus"],
      }),
      createValidSeries({ id: "bad-total", knownTotalVolumes: -1 }),
      createValidSeries({ id: "bad-total-float", knownTotalVolumes: 1.5 }),
      createValidSeries({
        id: "bad-external",
        externalIds: null as unknown as SeriesRecord["externalIds"],
      }),
      createValidSeries({
        id: "bad-external-array",
        externalIds: [] as unknown as SeriesRecord["externalIds"],
      }),
      createValidSeries({
        id: "bad-metadata-status",
        metadataStatus: "invalid" as SeriesRecord["metadataStatus"],
      }),
      createValidSeries({
        id: "bad-source-keys-nonarray",
        sourceTitleKeys: "key" as unknown as string[],
      }),
      createValidSeries({
        id: "bad-source-keys-nonstring",
        sourceTitleKeys: [123 as unknown as string],
      }),
      createValidSeries({
        id: "bad-locked",
        metadataLocked: "false" as unknown as boolean,
      }),
      createValidSeries({
        id: "bad-rep",
        representativeVolumeId: 10 as unknown as string,
      }),
      createValidSeries({
        id: "bad-preset",
        readerPresetJson: 10 as unknown as string,
      }),
      createValidSeries({ id: "bad-lastReadAt", lastReadAt: Number.NaN }),
      createValidSeries({
        id: "bad-addedAt",
        addedAt: Number.POSITIVE_INFINITY,
      }),
      createValidSeries({ id: "bad-updatedAt", updatedAt: Number.NaN }),
      createValidSeries({
        id: "bad-deletedAt",
        deletedAt: Number.NEGATIVE_INFINITY,
      }),
    ];

    for (const invalid of invalidCases) {
      expect(isValidSeriesRecord(invalid)).toBe(false);
    }
    expect(
      isValidSeriesRecord(
        createValidSeries({
          publicationStatus: "ongoing",
          knownTotalVolumes: 12,
          metadataStatus: "resolved",
          representativeVolumeId: "vol-1",
          readerPresetJson: "{}",
          lastReadAt: 500,
          deletedAt: 600,
        }),
      ),
    ).toBe(true);
    expect(
      isValidSeriesRecord(
        createValidSeries({
          publicationStatus: "completed",
          metadataStatus: "not_found",
        }),
      ),
    ).toBe(true);

    await db.series.bulkPut(invalidCases);
    await db.series.put(createValidSeries({ id: "valid-1" }));

    expect((await repo.listActive()).map((s) => s.id)).toEqual(["valid-1"]);
    expect(await db.series.get("bad-title")).toBeUndefined();

    // getById / mergeAuthorsIfUnlocked / updateLastReadAt の個別破損削除
    await db.series.put(createValidSeries({ id: "corrupt-get", title: "" }));
    expect(await repo.getById("corrupt-get")).toBeNull();
    expect(await db.series.get("corrupt-get")).toBeUndefined();

    await db.series.put(createValidSeries({ id: "corrupt-merge", title: "" }));
    expect(
      await repo.mergeAuthorsIfUnlocked("corrupt-merge", ["著者"]),
    ).toBeNull();
    expect(await db.series.get("corrupt-merge")).toBeUndefined();

    await db.series.put(createValidSeries({ id: "corrupt-read", title: "" }));
    expect(await repo.updateLastReadAt("corrupt-read", 1234)).toBeNull();
    expect(await db.series.get("corrupt-read")).toBeUndefined();
  });

  it("全操作がFIFO直列化され前段失敗時も後続キューが停滞しないこと", async () => {
    const repo = new DexieSeriesRepository(db, {
      now: () => 1000,
      idGenerator: () => "fifo-series",
    });

    const txGate = createDeferred<void>();
    const originalTx = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementationOnce(((
      ...args: Parameters<typeof db.transaction>
    ) =>
      txGate.promise.then(() =>
        (originalTx as (...inner: unknown[]) => unknown)(...args),
      )) as unknown as typeof db.transaction);

    const order: string[] = [];
    const op1 = repo
      .findOrCreateByParsedTitle({
        title: "FIFO作品",
        titleReading: "fifoさくひん",
        authors: ["著者A"],
      })
      .then(() => {
        order.push("create");
      });
    const op2 = repo
      .mergeAuthorsIfUnlocked("fifo-series", ["著者B"])
      .then(() => {
        order.push("merge");
      });
    const op3 = repo.updateLastReadAt("fifo-series", 5000).then(() => {
      order.push("read");
    });
    const op4 = repo.getById("fifo-series").then((record) => {
      order.push("get");
      return record;
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    txGate.resolve();
    await op1;
    await op2;
    await op3;
    const record = await op4;

    expect(order).toEqual(["create", "merge", "read", "get"]);
    expect(record?.authors).toEqual(["著者A", "著者B"]);
    expect(record?.lastReadAt).toBe(5000);

    // 前段操作失敗後も後続操作が継続すること
    const failGate = createDeferred<never>();
    vi.spyOn(db.series, "toArray").mockImplementationOnce(
      (() => failGate.promise) as unknown as typeof db.series.toArray,
    );
    const failingList = repo.listActive();
    const followingGet = repo.getById("fifo-series");

    failGate.reject(new Error("transient series error"));
    await expect(failingList).rejects.toThrow("transient series error");
    await expect(followingGet).resolves.toMatchObject({ id: "fifo-series" });
  });

  it("v0.2レガシーレコード読み取り時にmetadataStatusとsourceTitleKeysをupdatedAt非汚染で後方互換補完すること (AC-MD-15)", async () => {
    const repo = new DexieSeriesRepository(db);

    const makeLegacy = (
      id: string,
      overrides: Record<string, unknown>,
    ): SeriesRecord => {
      const base = createValidSeries({ id });
      const { metadataStatus: _ms, sourceTitleKeys: _stk, ...rest } = base;
      return { ...rest, ...overrides } as unknown as SeriesRecord;
    };

    await db.series.bulkPut([
      makeLegacy("legacy-pending", {
        title: "未補完レガシー",
        externalIds: {},
        metadataLocked: false,
        addedAt: 100,
        updatedAt: 500,
      }),
      makeLegacy("legacy-ext", {
        title: "外部IDありレガシー",
        externalIds: { ndlId: "ndl-old" },
        metadataLocked: false,
        addedAt: 200,
        updatedAt: 600,
      }),
      makeLegacy("legacy-locked", {
        title: "ロック済みレガシー",
        externalIds: {},
        metadataLocked: true,
        addedAt: 300,
        updatedAt: 700,
      }),
      makeLegacy("legacy-only-status", {
        title: "部分欠落1",
        metadataStatus: "not_found",
        addedAt: 400,
        updatedAt: 800,
      }),
      makeLegacy("legacy-only-keys", {
        title: "部分欠落2",
        sourceTitleKeys: ["部分欠落2"],
        addedAt: 500,
        updatedAt: 900,
      }),
      makeLegacy("legacy-corrupt", {
        title: "   ",
      }),
    ]);

    const active = await repo.listActive();
    expect(active.map((s) => s.id)).toEqual([
      "legacy-pending",
      "legacy-ext",
      "legacy-locked",
      "legacy-only-status",
      "legacy-only-keys",
    ]);
    expect(active[0]).toMatchObject({
      metadataStatus: "pending",
      sourceTitleKeys: ["未補完レガシー"],
      updatedAt: 500,
    });
    expect(active[1]).toMatchObject({
      metadataStatus: "resolved",
      sourceTitleKeys: ["外部idありレガシー"],
      updatedAt: 600,
    });
    expect(active[2]).toMatchObject({
      metadataStatus: "resolved",
      sourceTitleKeys: ["ロック済みレガシー"],
      updatedAt: 700,
    });
    expect(active[3]).toMatchObject({
      metadataStatus: "not_found",
      sourceTitleKeys: ["部分欠落1"],
    });
    expect(active[4]).toMatchObject({
      metadataStatus: "pending",
      sourceTitleKeys: ["部分欠落2"],
    });

    const got = await repo.getById("legacy-ext");
    expect(got).toMatchObject({
      metadataStatus: "resolved",
      sourceTitleKeys: ["外部idありレガシー"],
    });
  });

  it("applyAutoEnrichedMetadataが未ロック行のみtitle/updatedAt非汚染で更新し、ロック済み・削除済み・未存在時はnullを返すこと (AC-MD-12, AC-MD-13)", async () => {
    const repo = new DexieSeriesRepository(db, { now: () => 9_999 });

    await db.series.bulkPut([
      createValidSeries({
        id: "s-unlocked",
        title: "ファイル由来タイトル",
        titleReading: "ふぁいるゆらいたいとる",
        authors: ["初期著者"],
        metadataStatus: "pending",
        metadataLocked: false,
        updatedAt: 1_234,
      }),
      createValidSeries({
        id: "s-unlocked-nf-1",
        title: "該当なしテスト1",
        titleReading: "しんよみ",
        knownTotalVolumes: 12,
        metadataStatus: "pending",
        metadataLocked: false,
        updatedAt: 1_234,
      }),
      createValidSeries({
        id: "s-unlocked-nf-2",
        title: "該当なしテスト2",
        titleReading: "しんよみ",
        knownTotalVolumes: 12,
        metadataStatus: "pending",
        metadataLocked: false,
        updatedAt: 1_234,
      }),
      createValidSeries({
        id: "s-locked",
        metadataStatus: "pending",
        metadataLocked: true,
        updatedAt: 2_345,
      }),
      createValidSeries({
        id: "s-deleted",
        deletedAt: 3_000,
      }),
    ]);

    const resolved = await repo.applyAutoEnrichedMetadata(" s-unlocked ", {
      metadataStatus: "resolved",
      titleReading: "  しんよみ  ",
      authors: [" 著者X ", "著者X", ""],
      publisher: " 講談社 ",
      label: " ヤンマガKC ",
      tags: [" アクション ", "アクション"],
      synopsis: " あらすじ本文 ",
      publicationStatus: "ongoing",
      knownTotalVolumes: 12,
      externalIds: {
        ndlId: " ndl-1 ",
        anilistId: "   ",
        googleBooksId: "gb-1",
      },
    });
    expect(resolved).toMatchObject({
      id: "s-unlocked",
      title: "ファイル由来タイトル",
      titleReading: "しんよみ",
      authors: ["著者X"],
      publisher: "講談社",
      label: "ヤンマガKC",
      tags: ["アクション"],
      synopsis: "あらすじ本文",
      publicationStatus: "ongoing",
      knownTotalVolumes: 12,
      externalIds: { ndlId: "ndl-1", googleBooksId: "gb-1" },
      metadataStatus: "resolved",
      updatedAt: 1_234,
    });

    // not_found への更新（省略フィールド保持、updatedAt 非変更）
    const notFoundOmitted = await repo.applyAutoEnrichedMetadata(
      "s-unlocked-nf-1",
      {
        metadataStatus: "not_found",
        titleReading: "   ",
      },
    );
    expect(notFoundOmitted).toMatchObject({
      metadataStatus: "not_found",
      titleReading: "しんよみ",
      knownTotalVolumes: 12,
      updatedAt: 1_234,
    });

    const notFoundZero = await repo.applyAutoEnrichedMetadata(
      "s-unlocked-nf-2",
      {
        metadataStatus: "not_found",
        knownTotalVolumes: 0,
      },
    );
    expect(notFoundZero).toMatchObject({
      metadataStatus: "not_found",
      knownTotalVolumes: null,
      updatedAt: 1_234,
    });

    // 既に resolved / not_found の未ロック行（ロックなし手動編集済み含む）は上書きせず null を返す (R1-09)
    expect(
      await repo.applyAutoEnrichedMetadata("s-unlocked", {
        metadataStatus: "resolved",
        publisher: "古い自動補完で上書き不可",
      }),
    ).toBeNull();
    expect((await repo.getById("s-unlocked"))?.publisher).toBe("講談社");
    expect(
      await repo.applyAutoEnrichedMetadata("s-unlocked-nf-1", {
        metadataStatus: "resolved",
        publisher: "not_found上書き不可",
      }),
    ).toBeNull();
    expect((await repo.getById("s-unlocked-nf-1"))?.metadataStatus).toBe(
      "not_found",
    );

    // ロック済み・削除済み・未存在・空IDは null
    expect(
      await repo.applyAutoEnrichedMetadata("s-locked", {
        metadataStatus: "resolved",
        publisher: "上書き不可",
      }),
    ).toBeNull();
    expect((await repo.getById("s-locked"))?.publisher).toBe("");
    expect(
      await repo.applyAutoEnrichedMetadata("s-deleted", {
        metadataStatus: "not_found",
      }),
    ).toBeNull();
    expect(
      await repo.applyAutoEnrichedMetadata("missing", {
        metadataStatus: "not_found",
      }),
    ).toBeNull();
    expect(
      await repo.applyAutoEnrichedMetadata("   ", {
        metadataStatus: "not_found",
      }),
    ).toBeNull();
  });

  it("applyMetadataCandidateが一括置換・初期読み生成・sourceTitleKeys保持・自動ロック・updatedAt更新を行い、タイトル変更後もfindOrCreateByParsedTitleで分裂しないこと (AC-MD-15)", async () => {
    let clock = 5_000;
    const repo = new DexieSeriesRepository(db, {
      now: () => clock,
      idGenerator: () => "new-id",
    });

    await db.series.put(
      createValidSeries({
        id: "s-cand",
        title: "旧タイトル（自炊）",
        titleReading: "きゅうたいとる",
        authors: ["旧誤マッチ著者"],
        publisher: "旧誤マッチ出版",
        label: "旧レーベル",
        tags: ["旧タグ"],
        synopsis: "旧誤マッチあらすじ",
        publicationStatus: "completed",
        knownTotalVolumes: 99,
        externalIds: { ndlId: "old-ndl", anilistId: "old-ani" },
        metadataStatus: "resolved",
        sourceTitleKeys: ["旧タイトル(自炊)"],
        metadataLocked: false,
        updatedAt: 1_000,
      }),
    );

    // 空白タイトル候補は拒否
    await expect(
      repo.applyMetadataCandidate("s-cand", {
        groupKey: "x",
        sources: ["ndl"],
        title: "   ",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
      }),
    ).rejects.toThrow();

    expect(
      await repo.applyMetadataCandidate("  ", {
        groupKey: "x",
        sources: ["ndl"],
        title: "有効タイトル",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
      }),
    ).toBeNull();

    expect(
      await repo.applyMetadataCandidate("missing", {
        groupKey: "x",
        sources: ["ndl"],
        title: "有効タイトル",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
      }),
    ).toBeNull();

    // titleReading なしの場合は title からひらがな読み生成し、旧誤マッチフィールドを一括置換する
    const replaced = await repo.applyMetadataCandidate(" s-cand ", {
      groupKey: "ダンジョン飯",
      sources: ["anilist", "google-books"],
      title: "ダンジョン飯",
      titleReading: null,
      authors: [" 九井諒子 ", "九井諒子"],
      publisher: null,
      label: null,
      tags: ["ファンタジー"],
      synopsis: null,
      publicationStatus: "completed",
      knownTotalVolumes: 14,
      externalIds: { anilistId: "ani-14" },
    });

    expect(replaced).toMatchObject({
      id: "s-cand",
      title: "ダンジョン飯",
      titleReading: "だんじょん飯",
      authors: ["九井諒子"],
      publisher: "",
      label: "",
      tags: ["ファンタジー"],
      synopsis: "",
      publicationStatus: "completed",
      knownTotalVolumes: 14,
      externalIds: { anilistId: "ani-14" },
      metadataStatus: "resolved",
      sourceTitleKeys: ["旧タイトル(自炊)", "ダンジョン飯"],
      metadataLocked: true,
      updatedAt: 5_000,
    });

    // titleReading 付き候補適用（重複キーは追記しない）
    clock = 6_000;
    const withReading = await repo.applyMetadataCandidate("s-cand", {
      groupKey: "ダンジョン飯",
      sources: ["ndl"],
      title: "ダンジョン飯",
      titleReading: "ダンジョンメシ",
      authors: ["九井諒子"],
      publisher: "KADOKAWA",
      label: "ハルタコミックス",
      tags: [],
      synopsis: "あらすじ",
      publicationStatus: "unknown",
      knownTotalVolumes: 0,
      externalIds: { ndlId: "ndl-1" },
    });
    expect(withReading).toMatchObject({
      titleReading: "だんじょんめし",
      publisher: "KADOKAWA",
      label: "ハルタコミックス",
      tags: [],
      synopsis: "あらすじ",
      knownTotalVolumes: null,
      sourceTitleKeys: ["旧タイトル(自炊)", "ダンジョン飯"],
      updatedAt: 6_000,
    });

    // タイトル変更後も旧ファイル名由来のタイトルで findOrCreateByParsedTitle が同一シリーズへ合流すること
    clock = 7_000;
    const syncedNextVolume = await repo.findOrCreateByParsedTitle({
      title: "旧タイトル（自炊）",
      titleReading: "きゅうたいとる",
      authors: ["別名義著者"],
    });
    expect(syncedNextVolume.id).toBe("s-cand");
    expect(syncedNextVolume.authors).toEqual(["九井諒子"]);
    expect(syncedNextVolume.updatedAt).toBe(6_000);
  });

  it("updateManualMetadataとsetMetadataLockedとresetNotFoundMetadataToPendingが仕様通りに動作すること (AC-MD-13, AC-MD-15)", async () => {
    let clock = 8_000;
    const repo = new DexieSeriesRepository(db, { now: () => clock });

    await db.series.bulkPut([
      createValidSeries({
        id: "s-1",
        title: "原題",
        titleReading: "げんだい",
        externalIds: { ndlId: "keep-ndl" },
        metadataStatus: "not_found",
        sourceTitleKeys: ["原題"],
        metadataLocked: false,
        updatedAt: 1_000,
      }),
      createValidSeries({
        id: "s-2",
        metadataStatus: "not_found",
        metadataLocked: false,
        updatedAt: 2_000,
      }),
      createValidSeries({
        id: "s-3-locked",
        metadataStatus: "not_found",
        metadataLocked: true,
        updatedAt: 3_000,
      }),
      createValidSeries({
        id: "s-4-resolved",
        metadataStatus: "resolved",
        metadataLocked: false,
        updatedAt: 4_000,
      }),
      createValidSeries({
        id: "s-5-out-of-scope",
        metadataStatus: "not_found",
        metadataLocked: false,
        updatedAt: 5_000,
      }),
      createValidSeries({
        id: "s-6-deleted",
        metadataStatus: "not_found",
        metadataLocked: false,
        deletedAt: 5_500,
      }),
    ]);

    // バリデーションエラー
    await expect(
      repo.updateManualMetadata("s-1", {
        title: "   ",
        titleReading: "",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        metadataLocked: true,
      }),
    ).rejects.toThrow();

    await expect(
      repo.updateManualMetadata("s-1", {
        title: "有効",
        titleReading: "",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: 0,
        metadataLocked: true,
      }),
    ).rejects.toThrow();

    await expect(
      repo.updateManualMetadata("s-1", {
        title: "有効",
        titleReading: "",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: 1.5,
        metadataLocked: true,
      }),
    ).rejects.toThrow();

    expect(
      await repo.updateManualMetadata("  ", {
        title: "有効",
        titleReading: "",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        metadataLocked: true,
      }),
    ).toBeNull();

    expect(
      await repo.updateManualMetadata("missing", {
        title: "有効",
        titleReading: "",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        metadataLocked: true,
      }),
    ).toBeNull();

    // 手動編集保存（カタカナ読み正規化 + 空読み時はタイトルから自動生成 + sourceTitleKeys 追記）
    const manual1 = await repo.updateManualMetadata("s-1", {
      title: " 新タイトル ",
      titleReading: " シンタイトル ",
      authors: [" 著者A ", "著者B", "著者A", " "],
      publisher: " 新出版 ",
      label: " 新レーベル ",
      tags: [" タグ1 ", "タグ2", "タグ1"],
      synopsis: " 手動あらすじ ",
      publicationStatus: "ongoing",
      knownTotalVolumes: 7,
      metadataLocked: true,
    });
    expect(manual1).toMatchObject({
      title: "新タイトル",
      titleReading: "しんたいとる",
      authors: ["著者A", "著者B"],
      publisher: "新出版",
      label: "新レーベル",
      tags: ["タグ1", "タグ2"],
      synopsis: "手動あらすじ",
      publicationStatus: "ongoing",
      knownTotalVolumes: 7,
      externalIds: { ndlId: "keep-ndl" },
      metadataStatus: "resolved",
      sourceTitleKeys: ["原題", "新タイトル"],
      metadataLocked: true,
      updatedAt: 8_000,
    });

    clock = 8_500;
    const manual2 = await repo.updateManualMetadata("s-1", {
      title: "カタカナタイトル",
      titleReading: "   ",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      metadataLocked: false,
    });
    expect(manual2).toMatchObject({
      title: "カタカナタイトル",
      titleReading: "かたかなたいとる",
      sourceTitleKeys: ["原題", "新タイトル", "カタカナタイトル"],
      metadataLocked: false,
      updatedAt: 8_500,
    });

    // setMetadataLocked
    clock = 9_000;
    expect(await repo.setMetadataLocked("   ", true)).toBeNull();
    expect(await repo.setMetadataLocked("missing", true)).toBeNull();
    expect(await repo.setMetadataLocked("s-6-deleted", true)).toBeNull();
    const locked = await repo.setMetadataLocked(" s-1 ", true);
    expect(locked).toMatchObject({ metadataLocked: true, updatedAt: 9_000 });

    // resetNotFoundMetadataToPending: empty set は 0、対象のみ pending へ戻し updatedAt 非変更
    expect(await repo.resetNotFoundMetadataToPending(new Set())).toBe(0);
    const resetCount = await repo.resetNotFoundMetadataToPending(
      new Set([
        "s-1",
        "s-2",
        "s-3-locked",
        "s-4-resolved",
        "s-6-deleted",
        "non-existent",
      ]),
    );
    expect(resetCount).toBe(1);
    expect(await repo.getById("s-2")).toMatchObject({
      metadataStatus: "pending",
      updatedAt: 2_000,
    });
    expect(await repo.getById("s-3-locked")).toMatchObject({
      metadataStatus: "not_found",
      updatedAt: 3_000,
    });
    expect(await repo.getById("s-5-out-of-scope")).toMatchObject({
      metadataStatus: "not_found",
      updatedAt: 5_000,
    });
    // 該当対象が 0 件の場合も 0 を返す
    expect(
      await repo.resetNotFoundMetadataToPending(new Set(["s-3-locked"])),
    ).toBe(0);
  });

  it("findOrCreateByParsedTitle の refreshParsedTitleIfUnedited が未編集・未ロック衝突シリーズのタイトル等を updatedAt 非汚染で更新し、手動編集済み・ロック済みは保護すること (AC-GD-12)", async () => {
    let clock = 10_000;
    const repo = new DexieSeriesRepository(db, { now: () => clock });

    await db.series.bulkPut([
      createValidSeries({
        id: "s-unedited-not-found",
        title: "3x3_Eyes",
        titleReading: "3x3_eyes",
        authors: ["高田裕三"],
        metadataStatus: "not_found",
        sourceTitleKeys: ["3x3_eyes"],
        metadataLocked: false,
        addedAt: 1_000,
        updatedAt: 1_000,
      }),
      createValidSeries({
        id: "s-unedited-resolved",
        title: "旧_解決済み",
        titleReading: "きゅうかいけつずみ",
        authors: ["著者R"],
        metadataStatus: "resolved",
        sourceTitleKeys: ["旧 解決済み"],
        metadataLocked: false,
        addedAt: 2_000,
        updatedAt: 2_000,
      }),
      createValidSeries({
        id: "s-manually-edited",
        title: "手動_作品",
        titleReading: "しゅどうさくひん",
        authors: ["著者M"],
        metadataStatus: "not_found",
        sourceTitleKeys: ["手動 作品"],
        metadataLocked: false,
        addedAt: 3_000,
        updatedAt: 3_500,
      }),
      createValidSeries({
        id: "s-locked",
        title: "ロック_作品",
        titleReading: "ろっくさくひん",
        authors: ["著者L"],
        metadataStatus: "not_found",
        sourceTitleKeys: ["ロック 作品"],
        metadataLocked: true,
        addedAt: 4_000,
        updatedAt: 4_000,
      }),
    ]);

    // refreshParsedTitleIfUnedited 未指定（false）の場合は title を書き換えない
    const withoutFlag = await repo.findOrCreateByParsedTitle({
      title: "3x3 Eyes",
      titleReading: "3x3 eyes",
      authors: ["高田裕三"],
    });
    expect(withoutFlag.title).toBe("3x3_Eyes");
    expect(withoutFlag.metadataStatus).toBe("not_found");
    expect(withoutFlag.updatedAt).toBe(1_000);

    // refreshParsedTitleIfUnedited: true で未編集・未ロック・not_found の場合:
    // title / titleReading / sourceTitleKeys / authors / metadataStatus("pending") を updatedAt 非汚染で更新
    clock = 20_000;
    const refreshedNotFound = await repo.findOrCreateByParsedTitle({
      title: "3x3 Eyes",
      titleReading: "3x3 eyes",
      authors: ["高田裕三", "新共著者"],
      refreshParsedTitleIfUnedited: true,
    });
    expect(refreshedNotFound).toMatchObject({
      id: "s-unedited-not-found",
      title: "3x3 Eyes",
      titleReading: "3x3 eyes",
      authors: ["高田裕三", "新共著者"],
      sourceTitleKeys: ["3x3_eyes", "3x3 eyes"],
      metadataStatus: "pending",
      addedAt: 1_000,
      updatedAt: 1_000,
    });

    // 同一タイトルになった後の再実行では no-op（updatedAt も維持）
    const refreshedSameTitle = await repo.findOrCreateByParsedTitle({
      title: "3x3 Eyes",
      titleReading: "別読み",
      authors: ["高田裕三"],
      refreshParsedTitleIfUnedited: true,
    });
    expect(refreshedSameTitle.title).toBe("3x3 Eyes");
    expect(refreshedSameTitle.titleReading).toBe("3x3 eyes");
    expect(refreshedSameTitle.updatedAt).toBe(1_000);

    // metadataStatus === "resolved" の未編集シリーズは title と sourceTitleKeys を更新するが、
    // 既存の titleReading と metadataStatus("resolved") は維持し updatedAt 非汚染
    const refreshedResolved = await repo.findOrCreateByParsedTitle({
      title: "旧 解決済み",
      titleReading: "きゅう かいけつずみ",
      authors: ["著者R"],
      refreshParsedTitleIfUnedited: true,
    });
    expect(refreshedResolved).toMatchObject({
      id: "s-unedited-resolved",
      title: "旧 解決済み",
      titleReading: "きゅうかいけつずみ",
      metadataStatus: "resolved",
      sourceTitleKeys: ["旧 解決済み"],
      updatedAt: 2_000,
    });

    // metadataStatus === "pending" の未編集シリーズも title / titleReading / sourceTitleKeys を更新し pending を維持（updatedAt 非汚染）
    await db.series.put(
      createValidSeries({
        id: "s-unedited-pending",
        title: "未解決_作品",
        titleReading: "未解決_作品",
        authors: ["著者P"],
        metadataStatus: "pending",
        sourceTitleKeys: ["未解決_作品"],
        metadataLocked: false,
        addedAt: 2_500,
        updatedAt: 2_500,
      }),
    );
    const refreshedPending = await repo.findOrCreateByParsedTitle({
      title: "未解決 作品",
      titleReading: "みかいけつ さくひん",
      authors: ["著者P"],
      refreshParsedTitleIfUnedited: true,
    });
    expect(refreshedPending).toMatchObject({
      id: "s-unedited-pending",
      title: "未解決 作品",
      titleReading: "みかいけつ さくひん",
      metadataStatus: "pending",
      sourceTitleKeys: ["未解決_作品", "未解決 作品"],
      updatedAt: 2_500,
    });

    // 手動編集済み（updatedAt !== addedAt）は title / metadataStatus を変更しない
    const keptManual = await repo.findOrCreateByParsedTitle({
      title: "手動 作品",
      titleReading: "しゅどう さくひん",
      authors: ["著者M"],
      refreshParsedTitleIfUnedited: true,
    });
    expect(keptManual).toMatchObject({
      id: "s-manually-edited",
      title: "手動_作品",
      metadataStatus: "not_found",
      updatedAt: 3_500,
    });

    // ロック済み（metadataLocked === true）は title / authors / metadataStatus を変更しない
    const keptLocked = await repo.findOrCreateByParsedTitle({
      title: "ロック 作品",
      titleReading: "ろっく さくひん",
      authors: ["著者L", "新規著者"],
      refreshParsedTitleIfUnedited: true,
    });
    expect(keptLocked).toMatchObject({
      id: "s-locked",
      title: "ロック_作品",
      authors: ["著者L"],
      metadataStatus: "not_found",
      updatedAt: 4_000,
    });
  });

  it("setRepresentativeVolumeIdはアクティブ行のみ対象とし、トリム正規化および値変化時のみupdatedAtを更新すること", async () => {
    let clock = 20_000;
    const repo = new DexieSeriesRepository(db, { now: () => clock });

    await db.series.bulkPut([
      createValidSeries({
        id: "s-active",
        title: "代表表紙テスト",
        representativeVolumeId: null,
        updatedAt: 5_000,
      }),
      createValidSeries({
        id: "s-deleted",
        title: "削除済み作品",
        deletedAt: 4_000,
        updatedAt: 4_000,
      }),
      createValidSeries({
        id: "s-corrupt",
        title: "   ",
        updatedAt: 3_000,
      }),
    ]);

    // 空 ID・未存在・論理削除・破損は null
    expect(await repo.setRepresentativeVolumeId("   ", "v-1")).toBeNull();
    expect(await repo.setRepresentativeVolumeId("missing", "v-1")).toBeNull();
    expect(await repo.setRepresentativeVolumeId("s-deleted", "v-1")).toBeNull();
    expect(await repo.setRepresentativeVolumeId("s-corrupt", "v-1")).toBeNull();
    expect(await db.series.get("s-corrupt")).toBeUndefined();

    // 同値（初期 null に対して null / 空白文字列正規化）は updatedAt 非変更
    const sameNull = await repo.setRepresentativeVolumeId(" s-active ", "   ");
    expect(sameNull).toMatchObject({
      id: "s-active",
      representativeVolumeId: null,
      updatedAt: 5_000,
    });

    // 非 null 設定（前後トリム + updatedAt 更新）
    clock = 21_000;
    const setVol = await repo.setRepresentativeVolumeId("s-active", "  vol-2 ");
    expect(setVol).toMatchObject({
      id: "s-active",
      representativeVolumeId: "vol-2",
      updatedAt: 21_000,
    });

    // 同値再設定は updatedAt 非変更
    clock = 22_000;
    const sameVol = await repo.setRepresentativeVolumeId("s-active", "vol-2");
    expect(sameVol).toMatchObject({
      id: "s-active",
      representativeVolumeId: "vol-2",
      updatedAt: 21_000,
    });

    // null 解除（updatedAt 更新）
    clock = 23_000;
    const cleared = await repo.setRepresentativeVolumeId("s-active", null);
    expect(cleared).toMatchObject({
      id: "s-active",
      representativeVolumeId: null,
      updatedAt: 23_000,
    });
  });

  it("setReaderPresetはアクティブ行のみ対象とし、v2正規化JSON保存およびnull解除のupdatedAt境界を厳守すること (AC-RD-25, AC-SD-21)", async () => {
    let clock = 30_000;
    const repo = new DexieSeriesRepository(db, { now: () => clock });

    await db.series.bulkPut([
      createValidSeries({
        id: "s-active",
        title: "プリセット作品",
        readerPresetJson: null,
        updatedAt: 10_000,
      }),
      createValidSeries({
        id: "s-deleted",
        title: "削除済み",
        deletedAt: 5_000,
        updatedAt: 5_000,
      }),
      createValidSeries({
        id: "s-corrupt",
        title: "   ",
        updatedAt: 4_000,
      }),
    ]);

    // 空 ID・未存在・論理削除・破損は null
    expect(await repo.setReaderPreset("   ", null)).toBeNull();
    expect(await repo.setReaderPreset("missing", null)).toBeNull();
    expect(await repo.setReaderPreset("s-deleted", null)).toBeNull();
    expect(await repo.setReaderPreset("s-corrupt", null)).toBeNull();
    expect(await db.series.get("s-corrupt")).toBeUndefined();

    // 既に readerPresetJson === null の状態へ null 指定しても updatedAt を変更しない
    const unchangedNull = await repo.setReaderPreset(" s-active ", null);
    expect(unchangedNull).toMatchObject({
      id: "s-active",
      readerPresetJson: null,
      updatedAt: 10_000,
    });

    // 非 null 設定時は v2 JSON 保存 + updatedAt 更新
    clock = 31_000;
    const presetUpdated = await repo.setReaderPreset(" s-active ", {
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.354,
        whitePoint: 0.92,
        blackPoint: 0.04,
        gamma: 0.85,
      },
    });
    expect(presetUpdated).not.toBeNull();
    expect(presetUpdated!.updatedAt).toBe(31_000);
    expect(JSON.parse(presetUpdated!.readerPresetJson!)).toEqual({
      version: 2,
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.35,
        whitePoint: 0.92,
        blackPoint: 0.04,
        gamma: 0.85,
      },
    });

    // 非 null -> null 解除時は readerPresetJson: null + updatedAt 更新
    clock = 32_000;
    const cleared = await repo.setReaderPreset("s-active", null);
    expect(cleared).toMatchObject({
      id: "s-active",
      readerPresetJson: null,
      updatedAt: 32_000,
    });

    // 端末共通操作設定 (input) が実行時に混入しても v2・5要素専用として保存し input を含めない
    clock = 33_000;
    const withUnexpectedInput = await repo.setReaderPreset("s-active", {
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: true,
      shader: {
        sharpness: 0.2,
        whitePoint: 0.95,
        blackPoint: 0.02,
        gamma: 1.05,
      },
      input: {
        tapPreset: "right-handed",
        volumeKeyPagingMode: "inverted",
      },
    } as unknown as Parameters<typeof repo.setReaderPreset>[1]);
    expect(withUnexpectedInput).not.toBeNull();
    const parsedSavedPreset = JSON.parse(
      withUnexpectedInput!.readerPresetJson!,
    ) as Record<string, unknown>;
    expect(parsedSavedPreset).toEqual({
      version: 2,
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: true,
      shader: {
        sharpness: 0.2,
        whitePoint: 0.95,
        blackPoint: 0.02,
        gamma: 1.05,
      },
    });
    expect("input" in parsedSavedPreset).toBe(false);
  });

  it("破損シリーズ削除およびreaderPresetJson破損の非破壊検出時にstorageスコープへ非機密の警告ログを記録すること", async () => {
    const logger = createDiagnosticLogger(20);
    const repo = new DexieSeriesRepository(db, { logger });

    const validWithBrokenPreset = createValidSeries({
      id: "series-broken-preset",
      title: "極秘プリセット破損漫画",
      readerPresetJson: "{broken-preset-json",
    });
    const corruptForGet = createValidSeries({
      id: "series-corrupt-get",
      title: "",
    });
    const corruptForList = createValidSeries({
      id: "series-corrupt-list",
      title: "",
    });

    await db.series.bulkPut([
      validWithBrokenPreset,
      corruptForGet,
      corruptForList,
    ]);

    // getById: 構造破損行は削除＋deleted 警告
    expect(await repo.getById("series-corrupt-get")).toBeNull();
    expect(await db.series.get("series-corrupt-get")).toBeUndefined();

    // getById: readerPresetJson 破損行は本体を削除せず保持したまま invalid-json / skipped 警告
    const fetchedBrokenPreset = await repo.getById("series-broken-preset");
    expect(fetchedBrokenPreset?.id).toBe("series-broken-preset");
    expect(await db.series.get("series-broken-preset")).toBeDefined();

    // listActive: 残存構造破損行を削除＋deleted 警告、readerPresetJson 破損行は保持＋skipped 警告
    const active = await repo.listActive();
    expect(active.map((s) => s.id)).toEqual(["series-broken-preset"]);
    expect(await db.series.get("series-corrupt-list")).toBeUndefined();
    expect(await db.series.get("series-broken-preset")).toBeDefined();

    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=series, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=series, count=1, reason=invalid-json, action=skipped)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=series, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=series, count=1, reason=invalid-json, action=skipped)",
      }),
    ]);
    const report = logger.formatReport();
    expect(report).not.toContain("極秘プリセット破損漫画");
    expect(report).not.toContain("series-broken-preset");
    expect(report).not.toContain("series-corrupt");
  });
});
