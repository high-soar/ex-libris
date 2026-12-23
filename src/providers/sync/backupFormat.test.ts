import { gzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExLibrisDatabase, resetTestDb } from "../../storage/db";
import * as storageDiagnostics from "../../storage/storageDiagnostics";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  SyncMetaRecord,
  VolumeRecord,
} from "../../storage/types";
import { compressBackupText } from "./backupCompression";
import {
  BACKUP_FORMAT_ID,
  BACKUP_SCHEMA_VERSION,
  buildBackupFileName,
  buildBackupPayload,
  computeBackupContentHash,
  computeBackupCounts,
  decompressAndParseBackup,
  extractBackupData,
  normalizeBackupData,
  parseBackupEnvelope,
  projectVolumeForBackup,
  readRawBackupSourceFromDatabase,
  type RawBackupSourceData,
} from "./backupFormat";
import { CloudBackupError } from "./cloudBackupErrors";
import { validateBackupDataForRestore } from "./cloudBackupRestore";

function makeRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "root-normal",
    folderName: "Comics",
    displayName: "本館",
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "series-1",
    title: "作品A",
    titleReading: "さくひんえー",
    authors: ["著者A"],
    publisher: "出版A",
    label: "レーベルA",
    tags: ["SF"],
    synopsis: "あらすじ",
    publicationStatus: "ongoing",
    knownTotalVolumes: 10,
    externalIds: {
      googleBooksId: "gb-1",
      ndlId: "ndl-1",
      anilistId: "ani-1",
    },
    metadataStatus: "resolved",
    sourceTitleKeys: ["さくひんえー"],
    metadataLocked: false,
    representativeVolumeId: "vol-1",
    readerPresetJson: null,
    lastReadAt: 500,
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeVolume(overrides: Partial<VolumeRecord> = {}): VolumeRecord {
  return {
    id: "vol-1",
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "work_01.cbz",
    driveFileId: "df-1",
    parentFolderId: "root-normal",
    rootFolderId: "root-normal",
    fileSize: 1024,
    md5Checksum: "md5-1",
    driveModifiedTime: 300,
    coverBlob: new Blob(["secret-cover-binary"], { type: "image/webp" }),
    coverStatus: "ready",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: 999,
    isTrashed: 0,
    addedAt: 100,
    updatedAt: 200,
    ...overrides,
  };
}

function makeProgress(
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  return {
    targetKey: "vol:vol-1",
    volumeId: "vol-1",
    currentPageIndex: 2,
    totalPageCount: 20,
    readStatus: "reading",
    spreadPageOffset: 0,
    lastReadAt: 400,
    updatedAt: 400,
    ...overrides,
  };
}

function makeCollection(
  overrides: Partial<CollectionRecord> = {},
): CollectionRecord {
  return {
    id: "col-1",
    name: "お気に入り",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeriesCollection(
  overrides: Partial<SeriesCollectionRecord> = {},
): SeriesCollectionRecord {
  return {
    id: "col-1:series-1",
    collectionId: "col-1",
    seriesId: "series-1",
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeBookmark(overrides: Partial<BookmarkRecord> = {}): BookmarkRecord {
  return {
    id: "bm-1",
    volumeId: "vol-1",
    pageIndex: 5,
    note: "メモ",
    createdAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeSource(
  overrides: Partial<RawBackupSourceData> = {},
): RawBackupSourceData {
  return {
    driveSyncRoots: [makeRoot()],
    series: [makeSeries()],
    volumes: [makeVolume()],
    readingProgress: [makeProgress()],
    collections: [makeCollection()],
    seriesCollections: [makeSeriesCollection()],
    bookmarks: [makeBookmark()],
    defaultReaderSettingsJson: JSON.stringify({ version: 3 }),
    ...overrides,
  };
}

describe("backupFormat", () => {
  const testDb = new ExLibrisDatabase("ExLibrisBackupFormatTestDB");

  beforeEach(async () => {
    await resetTestDb(testDb);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("buildBackupFileNameが規約通りのファイル名を生成すること", () => {
    expect(
      buildBackupFileName(
        "manual",
        1766200000000,
        "A1B2-C3D4-E5F6-7890-1234567890ab",
      ),
    ).toBe("ex-libris-backup-manual-1766200000000-a1b2c3d4.json.gz");

    const generated = buildBackupFileName("auto", 1766200000001);
    expect(generated).toMatch(
      /^ex-libris-backup-auto-1766200000001-[a-z0-9]{8}\.json\.gz$/,
    );

    expect(buildBackupFileName("auto", 1766200000002, "---")).toBe(
      "ex-libris-backup-auto-1766200000002-00000000.json.gz",
    );
  });

  it("DBから対象7テーブルとdefaultReaderSettingsJsonのみを読み取り機密メタ・coverBlob・local:*・更新時刻非汚染を保証すること (AC-BK-01)", async () => {
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.driveSyncRoots.put(
      makeRoot({ folderId: "root-deleted", deletedAt: 500, enabled: 0 }),
    );
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    await testDb.readingProgress.put(makeProgress());
    await testDb.readingProgress.put(
      makeProgress({ targetKey: "local:temp.cbz:100", volumeId: null }),
    );
    await testDb.collections.put(makeCollection());
    await testDb.seriesCollections.put(makeSeriesCollection());
    await testDb.bookmarks.put(makeBookmark());
    await testDb.syncMeta.bulkPut([
      { key: "defaultReaderSettingsJson", value: '{"version":3}' },
      { key: "metadataSettingsJson", value: '{"googleBooksApiKey":"SECRET"}' },
      { key: "driveStartPageToken", value: "token-123" },
      { key: "cloudBackupSettingsJson", value: '{"autoBackupEnabled":false}' },
    ]);

    // 後方互換テスト: v4 以前の未定義フィールド入りルートとシリーズ
    await testDb.driveSyncRoots.put({
      folderId: "root-legacy",
      folderName: "Legacy",
      enabled: 1,
      metadataFetchEnabled: 1,
      addedAt: 50,
      updatedAt: 50,
      deletedAt: null,
    } as DriveSyncRootRecord);
    await testDb.series.put({
      id: "series-legacy",
      title: "旧シリーズ",
      titleReading: "きゅうしりーず",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataLocked: false,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 10,
      updatedAt: 10,
      deletedAt: null,
    } as unknown as SeriesRecord);

    const raw = await readRawBackupSourceFromDatabase(testDb);
    expect(raw.defaultReaderSettingsJson).toBe('{"version":3}');
    expect(raw.volumes).toHaveLength(1);
    expect("coverBlob" in raw.volumes[0]!).toBe(false);
    expect("coverStatus" in raw.volumes[0]!).toBe(false);
    expect("coverUpdatedAt" in raw.volumes[0]!).toBe(false);

    const extracted = extractBackupData(raw, true);
    expect(extracted.counts).toEqual({
      roots: 3, // Tombstone 込み
      series: 2,
      volumes: 1,
      progress: 1, // local:* 除外
      collections: 1,
      seriesCollections: 1,
      bookmarks: 1,
    });
    expect(extracted.preFilterActiveRoots).toBe(2);
    expect(extracted.activeRoots).toBe(2);
    expect(extracted.preFilterActiveSeries).toBe(2);
    expect(extracted.activeSeries).toBe(2);

    const serialized = JSON.stringify(extracted.data);
    expect(serialized).not.toContain("SECRET");
    expect(serialized).not.toContain("token-123");
    expect(serialized).not.toContain("local:temp.cbz");
    expect(serialized).not.toContain("coverBlob");

    // DB の updatedAt / deletedAt は一切変化していないこと
    expect((await testDb.volumes.get("vol-1"))?.updatedAt).toBe(200);
    expect((await testDb.driveSyncRoots.get("root-deleted"))?.deletedAt).toBe(
      500,
    );
  });

  it("DB内に破損レコードが混在していても無変更でスキップし抽出を継続すること", async () => {
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.driveSyncRoots.put({
      folderId: "bad-root",
      folderName: "",
    } as DriveSyncRootRecord);
    await testDb.series.put({ id: "bad-series" } as SeriesRecord);
    await testDb.volumes.put({ id: "bad-vol" } as VolumeRecord);
    await testDb.readingProgress.put({
      targetKey: "vol:vol-1",
      volumeId: "vol-1",
      currentPageIndex: 99,
      totalPageCount: 10,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: 1,
      updatedAt: 1,
    });
    await testDb.collections.put({ id: "bad-col" } as CollectionRecord);
    await testDb.seriesCollections.put({
      id: "wrong-key",
      collectionId: "c1",
      seriesId: "s1",
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    });
    await testDb.bookmarks.put({
      id: "bad-bm",
      volumeId: "vol-1",
      pageIndex: -1,
      note: "",
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    });

    const raw = await readRawBackupSourceFromDatabase(testDb);
    expect(raw.defaultReaderSettingsJson).toBeNull();
    const extracted = extractBackupData(raw, true);
    expect(extracted.counts).toEqual({
      roots: 1,
      series: 0,
      volumes: 0,
      progress: 0,
      collections: 0,
      seriesCollections: 0,
      bookmarks: 0,
    });
    // DB は変更しない
    expect(await testDb.driveSyncRoots.get("bad-root")).toBeDefined();
  });

  it("includesSecretWings=false時にシークレット館関連データ・破損スマート棚を完全除外し混在シリーズの代表巻IDをコピー上のみnull化すること (AC-BK-02)", () => {
    const source = makeSource({
      driveSyncRoots: [
        makeRoot({ folderId: "root-normal", isSecret: 0 }),
        makeRoot({ folderId: "root-secret", isSecret: 1 }),
        makeRoot({
          folderId: "root-secret-tombstone",
          isSecret: 1,
          deletedAt: 900,
          enabled: 0,
        }),
      ],
      series: [
        makeSeries({
          id: "series-normal",
          representativeVolumeId: "vol-normal",
        }),
        makeSeries({
          id: "series-secret-only",
          representativeVolumeId: "vol-secret",
        }),
        makeSeries({
          id: "series-secret-trashed-only",
          representativeVolumeId: "vol-secret-trashed",
        }),
        makeSeries({
          id: "series-mixed",
          representativeVolumeId: "vol-mixed-secret",
        }),
        makeSeries({
          id: "series-empty",
          representativeVolumeId: null,
        }),
      ],
      volumes: [
        makeVolume({
          id: "vol-normal",
          seriesId: "series-normal",
          rootFolderId: "root-normal",
          driveFileId: "df-n",
        }),
        makeVolume({
          id: "vol-secret",
          seriesId: "series-secret-only",
          rootFolderId: "root-secret",
          driveFileId: "df-s",
        }),
        makeVolume({
          id: "vol-secret-trashed",
          seriesId: "series-secret-trashed-only",
          rootFolderId: "root-secret-tombstone",
          driveFileId: "df-st",
          isTrashed: 1,
        }),
        makeVolume({
          id: "vol-mixed-normal",
          seriesId: "series-mixed",
          rootFolderId: "root-normal",
          driveFileId: "df-mn",
        }),
        makeVolume({
          id: "vol-mixed-secret",
          seriesId: "series-mixed",
          rootFolderId: "root-secret",
          driveFileId: "df-ms",
        }),
      ],
      readingProgress: [
        makeProgress({ targetKey: "vol:vol-normal", volumeId: "vol-normal" }),
        makeProgress({ targetKey: "vol:vol-secret", volumeId: "vol-secret" }),
        makeProgress({
          targetKey: "vol:vol-orphan",
          volumeId: "vol-orphan",
        }),
        makeProgress({ targetKey: "local:a.cbz:10", volumeId: null }),
      ],
      bookmarks: [
        makeBookmark({ id: "bm-normal", volumeId: "vol-normal" }),
        makeBookmark({ id: "bm-secret", volumeId: "vol-secret" }),
        makeBookmark({ id: "bm-orphan", volumeId: "vol-orphan" }),
      ],
      collections: [
        makeCollection({ id: "col-manual", kind: "manual" }),
        makeCollection({
          id: "col-smart-normal",
          kind: "smart",
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "",
              rootFolderId: "root-normal",
              readStatus: "all",
              tags: [],
            },
          }),
        }),
        makeCollection({
          id: "col-smart-secret",
          kind: "smart",
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "",
              rootFolderId: "root-secret",
              readStatus: "all",
              tags: [],
            },
          }),
        }),
        makeCollection({
          id: "col-smart-all",
          kind: "smart",
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "冒険",
              rootFolderId: null,
              readStatus: "all",
              tags: [],
            },
          }),
        }),
        makeCollection({
          id: "col-smart-invalid",
          kind: "smart",
          smartFilterJson: "{broken-json",
        }),
      ],
      seriesCollections: [
        makeSeriesCollection({
          id: "col-manual:series-normal",
          collectionId: "col-manual",
          seriesId: "series-normal",
        }),
        makeSeriesCollection({
          id: "col-manual:series-secret-only",
          collectionId: "col-manual",
          seriesId: "series-secret-only",
        }),
        makeSeriesCollection({
          id: "col-manual:series-mixed",
          collectionId: "col-manual",
          seriesId: "series-mixed",
        }),
      ],
    });

    const excluded = extractBackupData(source, false);
    expect(excluded.data.driveSyncRoots.map((r) => r.folderId)).toEqual([
      "root-normal",
    ]);
    expect(excluded.data.volumes.map((v) => v.id)).toEqual([
      "vol-mixed-normal",
      "vol-normal",
    ]);
    expect(excluded.data.series.map((s) => s.id)).toEqual([
      "series-empty",
      "series-mixed",
      "series-normal",
    ]);
    const mixedSeries = excluded.data.series.find(
      (s) => s.id === "series-mixed",
    );
    expect(mixedSeries?.representativeVolumeId).toBeNull();
    // 元オブジェクトは変更されていないこと
    expect(
      source.series.find((s) => s.id === "series-mixed")
        ?.representativeVolumeId,
    ).toBe("vol-mixed-secret");
    expect(excluded.data.readingProgress.map((p) => p.targetKey)).toEqual([
      "vol:vol-normal",
    ]);
    expect(excluded.data.bookmarks.map((b) => b.id)).toEqual(["bm-normal"]);
    expect(excluded.data.collections.map((c) => c.id)).toEqual([
      "col-manual",
      "col-smart-all",
      "col-smart-normal",
    ]);
    expect(excluded.data.seriesCollections.map((sc) => sc.id)).toEqual([
      "col-manual:series-mixed",
      "col-manual:series-normal",
    ]);

    // includesSecretWings=true 時は破損スマート棚とシークレット館データも保持されること
    const included = extractBackupData(source, true);
    expect(included.data.collections.map((c) => c.id)).toContain(
      "col-smart-invalid",
    );
    expect(included.data.driveSyncRoots).toHaveLength(3);
  });

  it("computeBackupContentHashが配列順・externalIdsキー順・createdAt/kindに非依存でincludesSecretWingsに依存すること (AC-BK-05)", async () => {
    const dataA = normalizeBackupData({
      driveSyncRoots: [
        makeRoot({ folderId: "r-b" }),
        makeRoot({ folderId: "r-a" }),
      ],
      series: [
        makeSeries({
          id: "s-2",
          externalIds: { googleBooksId: "gb", ndlId: "ndl" },
        }),
        makeSeries({
          id: "s-1",
          externalIds: { anilistId: "ani", ndlId: undefined },
        }),
      ],
      volumes: [
        projectVolumeForBackup(makeVolume({ id: "v-2" })),
        projectVolumeForBackup(makeVolume({ id: "v-1" })),
      ],
      readingProgress: [
        makeProgress({ targetKey: "vol:v-2", volumeId: "v-2" }),
        makeProgress({ targetKey: "vol:v-1", volumeId: "v-1" }),
      ],
      collections: [
        makeCollection({ id: "c-2" }),
        makeCollection({ id: "c-1" }),
      ],
      seriesCollections: [
        makeSeriesCollection({
          id: "c-2:s-2",
          collectionId: "c-2",
          seriesId: "s-2",
        }),
        makeSeriesCollection({
          id: "c-1:s-1",
          collectionId: "c-1",
          seriesId: "s-1",
        }),
      ],
      bookmarks: [makeBookmark({ id: "b-2" }), makeBookmark({ id: "b-1" })],
      defaultReaderSettingsJson: null,
    });

    const dataB = {
      ...dataA,
      driveSyncRoots: [...dataA.driveSyncRoots].reverse(),
      series: [
        {
          ...dataA.series[1]!,
          externalIds: { ndlId: "ndl", googleBooksId: "gb" },
        },
        {
          ...dataA.series[0]!,
          externalIds: { anilistId: "ani" },
        },
      ],
      volumes: [...dataA.volumes].reverse(),
      readingProgress: [...dataA.readingProgress].reverse(),
      collections: [...dataA.collections].reverse(),
      seriesCollections: [...dataA.seriesCollections].reverse(),
      bookmarks: [...dataA.bookmarks].reverse(),
    };

    const hashA = await computeBackupContentHash(true, dataA);
    const hashB = await computeBackupContentHash(true, dataB);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);

    const hashSecretFalse = await computeBackupContentHash(false, dataA);
    expect(hashSecretFalse).not.toBe(hashA);

    const payloadAuto = await buildBackupPayload({
      data: dataA,
      includesSecretWings: true,
      appVersion: "0.7.0",
      kind: "auto",
      createdAt: 1000,
    });
    const payloadManual = await buildBackupPayload({
      data: dataB,
      includesSecretWings: true,
      appVersion: "0.8.0",
      kind: "manual",
      createdAt: 9999,
    });
    expect(payloadAuto.format).toBe(BACKUP_FORMAT_ID);
    expect(payloadAuto.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(payloadAuto.contentHash).toBe(payloadManual.contentHash);
    expect(computeBackupCounts(payloadAuto.data)).toEqual({
      roots: 2,
      series: 2,
      volumes: 2,
      progress: 2,
      collections: 2,
      seriesCollections: 2,
      bookmarks: 2,
    });
  });

  it("decompressAndParseBackupが正常往復し未知プロパティ(coverBlob等)を除去しcontentHash改ざんを検出すること (AC-BK-04)", async () => {
    const extracted = extractBackupData(makeSource(), true);
    const payload = await buildBackupPayload({
      data: extracted.data,
      includesSecretWings: true,
      appVersion: "0.7.0",
      kind: "manual",
      createdAt: 1766200000000,
    });

    // volumes に未知プロパティ coverBlob が混入してもホワイトリスト項目のみ返る
    const rawWithExtra = JSON.stringify({
      ...payload,
      data: {
        ...payload.data,
        volumes: [
          {
            ...payload.data.volumes[0]!,
            coverBlob: "should-be-dropped",
            coverStatus: "ready",
          },
        ],
      },
    });
    const parsedWithExtra = parseBackupEnvelope(rawWithExtra);
    expect("coverBlob" in parsedWithExtra.data.volumes[0]!).toBe(false);
    expect("coverStatus" in parsedWithExtra.data.volumes[0]!).toBe(false);

    const gz = await compressBackupText(JSON.stringify(payload));
    const roundTripped = await decompressAndParseBackup(gz);
    expect(roundTripped).toEqual(payload);

    // contentHash 改ざん
    const tampered = {
      ...payload,
      data: {
        ...payload.data,
        defaultReaderSettingsJson: '{"tampered":true}',
      },
    };
    const tamperedGz = gzipSync(
      new TextEncoder().encode(JSON.stringify(tampered)),
    );
    await expect(decompressAndParseBackup(tamperedGz)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
  });

  it("parseBackupEnvelopeがPrototype Pollution・不正スキーマ・未知schemaVersion・readingProgress値域違反を厳格拒否すること (AC-BK-04)", async () => {
    const extracted = extractBackupData(makeSource(), true);
    const valid = await buildBackupPayload({
      data: extracted.data,
      includesSecretWings: true,
      appVersion: "0.7.0",
      kind: "auto",
      createdAt: 1000,
    });

    const expectCode = (raw: string, code: CloudBackupError["code"]) => {
      try {
        parseBackupEnvelope(raw);
        expect.fail(`Expected CloudBackupError(${code})`);
      } catch (err) {
        expect(err).toBeInstanceOf(CloudBackupError);
        expect((err as CloudBackupError).code).toBe(code);
      }
    };

    expectCode("not-json{", "PAYLOAD_INVALID");
    expectCode("[]", "PAYLOAD_INVALID");
    expectCode('{"__proto__":{"polluted":true}}', "PAYLOAD_INVALID");
    expectCode('{"constructor":{}}', "PAYLOAD_INVALID");
    expectCode('{"prototype":{}}', "PAYLOAD_INVALID");
    expectCode(
      JSON.stringify({ ...valid, format: "other" }),
      "PAYLOAD_INVALID",
    );

    // schemaVersion: 未定義・非整数・< 1 -> PAYLOAD_INVALID / >= 2 安全整数 -> UNSUPPORTED_SCHEMA
    expectCode(
      JSON.stringify({ ...valid, schemaVersion: undefined }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, schemaVersion: 1.5 }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, schemaVersion: 0 }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, schemaVersion: 2 }),
      "UNSUPPORTED_SCHEMA",
    );

    // トップレベル不正
    expectCode(
      JSON.stringify({ ...valid, appVersion: "  " }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, kind: "scheduled" }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, createdAt: "1000" }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, includesSecretWings: "true" }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({ ...valid, contentHash: "ABC123" }),
      "PAYLOAD_INVALID",
    );
    expectCode(JSON.stringify({ ...valid, data: null }), "PAYLOAD_INVALID");
    const withoutData = { ...valid } as Record<string, unknown>;
    delete withoutData.data;
    expectCode(JSON.stringify(withoutData), "PAYLOAD_INVALID");
    expectCode(
      JSON.stringify({
        ...valid,
        data: { ...valid.data, defaultReaderSettingsJson: 123 },
      }),
      "PAYLOAD_INVALID",
    );

    // readingProgress 値域違反 (db-schema.md §3.3 整合)
    const badProgressCases: readonly Record<string, unknown>[] = [
      { ...makeProgress(), targetKey: "local:a.cbz:1", volumeId: null },
      { ...makeProgress(), targetKey: "vol:vol-1", volumeId: "vol-2" },
      { ...makeProgress(), totalPageCount: 0, currentPageIndex: 0 },
      { ...makeProgress(), totalPageCount: 5, currentPageIndex: 5 },
      { ...makeProgress(), readStatus: "unknown" },
      { ...makeProgress(), spreadPageOffset: 2 },
      { ...makeProgress(), lastReadAt: "bad" },
    ];
    for (const bad of badProgressCases) {
      expectCode(
        JSON.stringify({
          ...valid,
          data: { ...valid.data, readingProgress: [bad] },
        }),
        "PAYLOAD_INVALID",
      );
    }

    // 各配列の不正要素
    expectCode(
      JSON.stringify({
        ...valid,
        data: { ...valid.data, driveSyncRoots: "not-array" },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          driveSyncRoots: [{ ...makeRoot(), isSecret: 2 }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          series: [{ ...makeSeries(), externalIds: { ndlId: 123 } }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          series: [{ ...makeSeries(), externalIds: null }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          series: [{ ...makeSeries(), publicationStatus: "invalid" }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    const parsedEmptyExtIds = parseBackupEnvelope(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          series: [{ ...makeSeries(), externalIds: {} }],
        },
      }),
    );
    expect(parsedEmptyExtIds.data.series[0]?.externalIds).toEqual({});
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          volumes: [{ ...projectVolumeForBackup(makeVolume()), isTrashed: 2 }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          collections: [{ ...makeCollection(), kind: "other" }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          seriesCollections: [
            { ...makeSeriesCollection(), id: "wrong:series-1" },
          ],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          bookmarks: [{ ...makeBookmark(), pageIndex: -1 }],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          bookmarks: [null],
        },
      }),
      "PAYLOAD_INVALID",
    );
    expectCode(
      JSON.stringify({
        ...valid,
        data: {
          ...valid.data,
          bookmarks: [{ id: "bm-incomplete" }],
        },
      }),
      "PAYLOAD_INVALID",
    );

    // 同一キー比較の決定的安定性（compareStringsAsc === 0 分岐含む）
    const dupNormalized = normalizeBackupData({
      ...valid.data,
      driveSyncRoots: [
        makeRoot({ folderId: "dup" }),
        makeRoot({ folderId: "dup" }),
      ],
    });
    expect(dupNormalized.driveSyncRoots).toHaveLength(2);
  });

  it("readRawBackupSourceFromDatabaseがdefaultReaderSettingsJson不在・null時は警告なしnullを返し、破損値時はwarn記録の上nullへフォールバックして圧縮〜検証往復を通過すること (AC-BK-01, AC-BK-12)", async () => {
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());

    const corruptionSpy = vi
      .spyOn(storageDiagnostics, "logStorageCorruption")
      .mockImplementation(() => undefined);

    // 1. レコード不在 -> 警告なし・null
    const absent = await readRawBackupSourceFromDatabase(testDb);
    expect(absent.defaultReaderSettingsJson).toBeNull();
    expect(corruptionSpy).not.toHaveBeenCalled();

    // 2. value === null -> 警告なし・null
    await testDb.syncMeta.put({
      key: "defaultReaderSettingsJson",
      value: null,
    } as unknown as SyncMetaRecord);
    const nullValue = await readRawBackupSourceFromDatabase(testDb);
    expect(nullValue.defaultReaderSettingsJson).toBeNull();
    expect(corruptionSpy).not.toHaveBeenCalled();

    // 3. 各種破損値 -> null フォールバック + logStorageCorruption(skipped) + 圧縮/展開/復元前検証往復 PASS
    const corruptedValues: readonly unknown[] = [
      123,
      { version: 3 },
      undefined,
      "{broken-json",
      '{"__proto__":{"polluted":true}}',
      '{"version":3,"input":{"constructor":{}}}',
      '{"version":3,"shader":{"prototype":{}}}',
      "[]",
      '"plain-string"',
      "true",
      '{"version":3,"shader":"invalid"}',
      '{"version":3,"input":123}',
    ];

    for (const badValue of corruptedValues) {
      corruptionSpy.mockClear();
      await testDb.syncMeta.put({
        key: "defaultReaderSettingsJson",
        value: badValue,
      } as unknown as SyncMetaRecord);

      const raw = await readRawBackupSourceFromDatabase(testDb);
      expect(raw.defaultReaderSettingsJson).toBeNull();
      expect(corruptionSpy).toHaveBeenCalledTimes(1);
      expect(corruptionSpy).toHaveBeenCalledWith({
        table: "syncMeta",
        count: 1,
        reason: "invalid-json",
        action: "skipped",
      });

      const extracted = extractBackupData(raw, true);
      const payload = await buildBackupPayload({
        data: extracted.data,
        includesSecretWings: true,
        appVersion: "0.7.0",
        kind: "manual",
        createdAt: 1766200000000,
      });
      const gz = await compressBackupText(JSON.stringify(payload));
      const parsed = await decompressAndParseBackup(gz);
      expect(parsed.data.defaultReaderSettingsJson).toBeNull();
      expect(() => validateBackupDataForRestore(parsed.data)).not.toThrow();

      // 元 DB レコードは読み取り専用トランザクションのため削除されない
      expect(
        await testDb.syncMeta.get("defaultReaderSettingsJson"),
      ).toBeDefined();
    }
  });
});
