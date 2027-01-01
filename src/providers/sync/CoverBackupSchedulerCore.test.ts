// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type {
  CoverExtractionProgressSnapshot,
  CoverExtractionVolumeUpdateEvent,
} from "../../engine/cover/types";
import {
  INITIAL_COVER_BACKUP_SNAPSHOT,
  useCoverBackupStateStore,
} from "../../shared/sync/coverBackupStateStore";
import { ExLibrisDatabase, resetTestDb } from "../../storage/db";
import { DexieCloudBackupSettingsRepository } from "../../storage/repositories/cloudBackupSettingsRepository";
import { DexieCoverBackupMetaRepository } from "../../storage/repositories/coverBackupMetaRepository";
import { DexieDriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import { DexieSeriesRepository } from "../../storage/repositories/seriesRepository";
import { DexieVolumesRepository } from "../../storage/repositories/volumesRepository";
import {
  INITIAL_STORAGE_HEALTH_SNAPSHOT,
  type StorageHealthSnapshot,
} from "../../storage/storageHealthStore";
import type {
  DriveSyncRootRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  CoverBackupSchedulerCore,
  type CoverBackupSchedulerDeps,
  NoopCoverBackupScheduler,
} from "./CoverBackupSchedulerCore";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  buildCoverKey,
  buildCoverPack,
  buildCoverPackFileName,
  decompressAndParseCoverManifest,
  encodeCoverManifest,
} from "./coverPackFormat";
import {
  COVER_BACKUP_BATCH_COALESCE_MS,
  COVER_BACKUP_MIN_INTERVAL_MS,
  COVER_BACKUP_REMAINDER_DEBOUNCE_MS,
  COVER_MANIFEST_SCHEMA_VERSION,
  COVER_PACK_FORMAT_VERSION,
  type CoverBackupBucket,
  type CoverBackupPauseReason,
  type CoverManifestPayloadV1,
} from "./coverPackTypes";
import { MockDriveAppDataClient } from "./mockDriveAppDataClient";
import { BACKUP_SCHEMA_VERSION } from "./types";

function makeBytes(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    bytes[i] = (seed + i * 17) & 0xff;
  }
  return bytes;
}

function makeBlob(size: number, seed: number): Blob {
  return new Blob([makeBytes(size, seed)], { type: "image/webp" });
}

function makeRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "root-normal",
    folderName: "SECRET_ROOT_FOLDER_DO_NOT_LOG",
    displayName: "SECRET_WING_DISPLAY_DO_NOT_LOG",
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1_000,
    updatedAt: 2_000,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "series-1",
    title: "SECRET_SERIES_TITLE_DO_NOT_LOG",
    titleReading: "ひみつさくひん",
    authors: ["SECRET_AUTHOR_DO_NOT_LOG"],
    publisher: "出版社",
    label: "レーベル",
    tags: ["SF"],
    synopsis: "あらすじ",
    publicationStatus: "ongoing",
    knownTotalVolumes: 5,
    externalIds: {},
    metadataStatus: "resolved",
    sourceTitleKeys: ["ひみつさくひん"],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: 5_000,
    addedAt: 1_000,
    updatedAt: 2_000,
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
    rawFileName: "SECRET_FILE_01.cbz",
    driveFileId: "df-secret-vol-1",
    parentFolderId: "root-normal",
    rootFolderId: "root-normal",
    fileSize: 4_096,
    md5Checksum: "md5-vol-1",
    driveModifiedTime: 3_000,
    coverBlob: makeBlob(128, 1),
    coverStatus: "ready",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: 4_000,
    isTrashed: 0,
    addedAt: 1_000,
    updatedAt: 2_500,
    ...overrides,
  };
}

function makeStorageHealth(
  overrides: Partial<StorageHealthSnapshot> = {},
): StorageHealthSnapshot {
  return {
    ...INITIAL_STORAGE_HEALTH_SNAPSHOT,
    phase: "ready",
    healthKind: "healthy",
    ...overrides,
  };
}

function makeExtractionSnapshot(
  overrides: Partial<CoverExtractionProgressSnapshot> = {},
): CoverExtractionProgressSnapshot {
  return {
    phase: "idle",
    totalCount: 0,
    readyCount: 0,
    pendingCount: 0,
    errorCount: 0,
    activeVolumeId: null,
    pauseReasons: [],
    ...overrides,
  };
}

interface TestHarness {
  readonly db: ExLibrisDatabase;
  readonly client: MockDriveAppDataClient;
  readonly settingsRepo: DexieCloudBackupSettingsRepository;
  readonly metaRepo: DexieCoverBackupMetaRepository;
  readonly rootsRepo: DexieDriveSyncRootsRepository;
  readonly seriesRepo: DexieSeriesRepository;
  readonly volumesRepo: DexieVolumesRepository;
  readonly logger: ReturnType<typeof createDiagnosticLogger>;
  readonly extraction: {
    snapshot: CoverExtractionProgressSnapshot;
    readonly pause: ReturnType<typeof vi.fn>;
    readonly resume: ReturnType<typeof vi.fn>;
    readonly syncQueue: ReturnType<typeof vi.fn>;
    readonly notifyVolumesRestored: ReturnType<typeof vi.fn>;
    readonly restoredEvents: CoverExtractionVolumeUpdateEvent[];
  };
  storageHealth: StorageHealthSnapshot;
  accountKey: string | null;
  currentTime: number;
  readonly createScheduler: (
    overrides?: Partial<CoverBackupSchedulerDeps>,
  ) => CoverBackupSchedulerCore;
}

describe("CoverBackupSchedulerCore（アップロード・GC・b1パージ・プリエンプション）", () => {
  let harness: TestHarness;
  const schedulersToDispose: CoverBackupSchedulerCore[] = [];

  beforeEach(async () => {
    const db = new ExLibrisDatabase(
      `CoverBackupSchedulerTest-${Math.random()}`,
    );
    await resetTestDb(db);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const client = new MockDriveAppDataClient();
    const logger = createDiagnosticLogger(200);
    const settingsRepo = new DexieCloudBackupSettingsRepository(db, { logger });
    const metaRepo = new DexieCoverBackupMetaRepository(db, { logger });
    const rootsRepo = new DexieDriveSyncRootsRepository(db, { logger });
    const seriesRepo = new DexieSeriesRepository(db, { logger });
    const volumesRepo = new DexieVolumesRepository(db, { logger });

    const restoredEvents: CoverExtractionVolumeUpdateEvent[] = [];
    const extraction = {
      snapshot: makeExtractionSnapshot(),
      pause: vi.fn(),
      resume: vi.fn(),
      syncQueue: vi.fn(async () => undefined),
      notifyVolumesRestored: vi.fn(
        (events: readonly CoverExtractionVolumeUpdateEvent[]) => {
          restoredEvents.push(...events);
        },
      ),
      restoredEvents,
    };

    let idCounter = 0;
    const h: TestHarness = {
      db,
      client,
      settingsRepo,
      metaRepo,
      rootsRepo,
      seriesRepo,
      volumesRepo,
      logger,
      extraction,
      storageHealth: makeStorageHealth(),
      accountKey: "user@example.com",
      currentTime: 100_000,
      createScheduler(overrides = {}) {
        const scheduler = new CoverBackupSchedulerCore({
          database: db,
          driveAppDataClient: client,
          driveSyncRootsRepo: rootsRepo,
          seriesRepo,
          volumesRepo,
          cloudBackupSettingsRepo: settingsRepo,
          coverBackupMetaRepo: metaRepo,
          coverExtractionScheduler: {
            getSnapshot: () => h.extraction.snapshot,
            pause: extraction.pause,
            resume: extraction.resume,
            syncQueue: extraction.syncQueue,
            notifyVolumesRestored: extraction.notifyVolumesRestored,
          },
          getStorageHealth: () => h.storageHealth,
          getAccountKey: () => h.accountKey,
          logger,
          now: () => h.currentTime,
          idGenerator: () => `idseed${String(++idCounter).padStart(6, "0")}`,
          ...overrides,
        });
        schedulersToDispose.push(scheduler);
        return scheduler;
      },
    };
    harness = h;
  });

  afterEach(async () => {
    for (const scheduler of schedulersToDispose.splice(0)) {
      scheduler.dispose();
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
    await harness.db.delete();
  });

  async function advanceClock(ms: number): Promise<void> {
    harness.currentTime += ms;
    await vi.advanceTimersByTimeAsync(ms);
  }

  async function seedBasicLibrary(
    volumes: readonly VolumeRecord[],
    options: {
      readonly roots?: readonly DriveSyncRootRecord[];
      readonly series?: readonly SeriesRecord[];
    } = {},
  ): Promise<void> {
    await harness.db.driveSyncRoots.bulkPut(options.roots ?? [makeRoot()]);
    await harness.db.series.bulkPut(options.series ?? [makeSeries()]);
    await harness.db.volumes.bulkPut([...volumes]);
  }

  it("抽出稼働中でも閾値到達（件数またはバイト数）時に2sコアレスで代表巻優先の並走パック送信を行い、端数は抽出非稼働後10sデバウンス・15m最小間隔（時計逆行クランプ含む）で送信し0 RTT差分スキップすること (AC-BK-18)", async () => {
    // 代表巻 (vol-rep) と通常巻 3 冊を用意し、batchMinCount=3 で閾値挙動を決定論検証
    const repVol = makeVolume({
      id: "vol-rep",
      volumeNumber: 2,
      driveFileId: "df-rep",
      coverBlob: makeBlob(400, 1),
      updatedAt: 2_500,
    });
    const other1 = makeVolume({
      id: "vol-o1",
      volumeNumber: 1,
      driveFileId: "df-o1",
      coverBlob: makeBlob(400, 2),
      updatedAt: 2_501,
    });
    const other2 = makeVolume({
      id: "vol-o2",
      volumeNumber: 3,
      driveFileId: "df-o2",
      coverBlob: makeBlob(400, 3),
      updatedAt: 2_502,
    });
    const other3 = makeVolume({
      id: "vol-o3",
      volumeNumber: 4,
      driveFileId: "df-o3",
      coverBlob: makeBlob(400, 4),
      updatedAt: 2_503,
    });

    await seedBasicLibrary([repVol, other1, other2], {
      series: [makeSeries({ representativeVolumeId: "vol-rep" })],
    });

    // 抽出稼働中でも batchMinCount=3 到達なら 2s コアレス後に即並走アップロードされること
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "running",
      pendingCount: 5,
    });
    const scheduler = harness.createScheduler({
      batchMinCount: 3,
      batchTargetBytes: 10_000,
    });

    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS - 1);
    expect(harness.client.getCoverCallCounts().uploadCoverFile).toBe(0);

    await advanceClock(1);
    await scheduler.waitForIdle();

    const storedPacks = harness.client.getStoredCoverFiles({
      type: "cover-pack",
      bucket: "b0",
    });
    const storedManifests = harness.client.getStoredCoverFiles({
      type: "cover-manifest",
      bucket: "b0",
    });
    expect(
      storedPacks.map((p) =>
        p.metadata.type === "cover-pack" ? p.metadata.tier : null,
      ),
    ).toContain("rep");
    expect(storedManifests).toHaveLength(1);
    const manifest = await decompressAndParseCoverManifest(
      storedManifests[0]!.bytes,
    );
    expect(manifest.entries).toHaveLength(3);
    // 代表巻は rep パックへ優先梱包されること
    const repEntry = manifest.entries.find(
      (e) => e.coverKey === buildCoverKey(repVol),
    );
    const repPack = manifest.packs.find((p) => p.packId === repEntry?.packId);
    expect(repPack?.tier).toBe("rep");

    // volumes.updatedAt / series.updatedAt は一切汚染されないこと
    expect((await harness.db.volumes.get("vol-rep"))?.updatedAt).toBe(2_500);
    expect((await harness.db.series.get("series-1"))?.updatedAt).toBe(2_000);

    // 差分ゼロ時の再通知は 0 RTT（Drive API 0 コール）でスキップされること
    const callsBeforeSkip = harness.client.getCoverCallCounts();
    harness.extraction.snapshot = makeExtractionSnapshot({ phase: "idle" });
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS + 5_000);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts()).toEqual(callsBeforeSkip);

    // 端数 1 冊追加（抽出稼働中は送信保留、抽出停止後 10s デバウンス＋15m 最小間隔で送信）
    await harness.db.volumes.put(other3);
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "running",
      pendingCount: 1,
    });
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS + 5_000);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts()).toEqual(callsBeforeSkip);

    // 抽出停止後、時計逆行しても初回待機は 15m へクランプされ、残余 10s 経過後に端数送信されること
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "idle",
      pendingCount: 0,
    });
    harness.currentTime -= 50_000;
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts()).toEqual(callsBeforeSkip);

    await advanceClock(COVER_BACKUP_MIN_INTERVAL_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts()).toEqual(callsBeforeSkip);

    await advanceClock(10_000);
    await scheduler.waitForIdle();

    const latestManifests = harness.client.getStoredCoverFiles({
      type: "cover-manifest",
      bucket: "b0",
    });
    expect(latestManifests).toHaveLength(1);
    const updatedManifest = await decompressAndParseCoverManifest(
      latestManifests[0]!.bytes,
    );
    expect(updatedManifest.entries).toHaveLength(4);
  });

  it("1パック完了ごとにUpload-Before-Deleteでマニフェストとローカルキャッシュを更新し、途中中断や再起動後も残り巻から完全レジュームすること (AC-BK-18)", async () => {
    const v1 = makeVolume({
      id: "vol-1",
      volumeNumber: 1,
      driveFileId: "df-1",
      coverBlob: makeBlob(800, 11),
    });
    const v2 = makeVolume({
      id: "vol-2",
      volumeNumber: 2,
      driveFileId: "df-2",
      coverBlob: makeBlob(800, 22),
    });
    const v3 = makeVolume({
      id: "vol-3",
      volumeNumber: 3,
      driveFileId: "df-3",
      coverBlob: makeBlob(800, 33),
    });
    await seedBasicLibrary([v1, v2, v3], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });

    // 1 パックあたり 1 冊程度になる targetBytes を指定し、2 個目のパックアップロード時に reader で中断
    const scheduler1 = harness.createScheduler({
      batchTargetBytes: 1_200,
    });
    let packUploads = 0;
    const origUpload = harness.client.uploadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "uploadCoverFile").mockImplementation(
      async (input, signal) => {
        if (input.type === "cover-pack") {
          packUploads += 1;
          if (packUploads === 2) {
            scheduler1.pause("reader");
          }
        }
        return origUpload(input, signal);
      },
    );

    scheduler1.startManualUpload();
    await scheduler1.waitForIdle();

    // 1 パック目（代表巻）は既にマニフェスト＆ローカルキャッシュへ確定済みであること
    const cacheAfterAbort = await harness.metaRepo.getLocalManifestCache();
    expect(cacheAfterAbort?.buckets.b0?.entries).toHaveLength(1);
    expect(cacheAfterAbort?.buckets.b0?.entries[0]?.coverKey).toBe(
      buildCoverKey(v1),
    );
    expect(scheduler1.getSnapshot().phase).toBe("paused");
    scheduler1.dispose();

    // 再起動相当で別インスタンスを起動し、残り 2 冊のみアップロードして全 3 冊完了すること
    vi.restoreAllMocks();
    const scheduler2 = harness.createScheduler({
      batchTargetBytes: 1_200,
    });
    const uploadsBeforeResume =
      harness.client.getCoverCallCounts().uploadCoverFile;
    scheduler2.startManualUpload();
    await scheduler2.waitForIdle();

    const finalManifests = harness.client.getStoredCoverFiles({
      type: "cover-manifest",
      bucket: "b0",
    });
    expect(finalManifests).toHaveLength(1);
    const finalManifest = await decompressAndParseCoverManifest(
      finalManifests[0]!.bytes,
    );
    expect(finalManifest.entries).toHaveLength(3);
    expect(harness.client.getCoverCallCounts().uploadCoverFile).toBeGreaterThan(
      uploadsBeforeResume,
    );
    // 重複して v1 のパックを再送信していないこと（合計パック数 3 = rep 1 + other 2）
    expect(finalManifest.packs).toHaveLength(3);
  });

  it("includeSecretWingsがON→OFFへ切り替わった直後の表紙同期でb1マニフェストとパックのみを自動即時パージし、ローカルDBのシークレット表紙と非機密ログを完全保護すること (AC-BK-19, AC-BK-10)", async () => {
    const normalRoot = makeRoot({ folderId: "root-normal", isSecret: 0 });
    const secretRoot = makeRoot({
      folderId: "root-secret",
      folderName: "SECRET_ADULT_WING",
      isSecret: 1,
    });
    const normalSeries = makeSeries({ id: "s-norm", title: "NormalTitle" });
    const secretSeries = makeSeries({
      id: "s-sec",
      title: "SECRET_ADULT_TITLE",
    });
    const normalVol = makeVolume({
      id: "vol-norm",
      seriesId: "s-norm",
      rootFolderId: "root-normal",
      driveFileId: "df-norm-1",
      coverBlob: makeBlob(256, 1),
    });
    const secretVol = makeVolume({
      id: "vol-sec",
      seriesId: "s-sec",
      rootFolderId: "root-secret",
      driveFileId: "df-sec-1",
      coverBlob: makeBlob(256, 2),
    });

    await seedBasicLibrary([normalVol, secretVol], {
      roots: [normalRoot, secretRoot],
      series: [normalSeries, secretSeries],
    });

    const scheduler = harness.createScheduler();
    scheduler.startManualUpload();
    await scheduler.waitForIdle();

    expect(
      harness.client.getStoredCoverFiles({ bucket: "b0" }).length,
    ).toBeGreaterThan(0);
    expect(
      harness.client.getStoredCoverFiles({ bucket: "b1" }).length,
    ).toBeGreaterThan(0);

    // includeSecretWings を OFF に変更し notifyCoversChanged を発火 → 15m 待機せず 2s コアレス後に b1 即時パージ
    await harness.settingsRepo.setIncludeSecretWings(false);
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();

    expect(harness.client.getStoredCoverFiles({ bucket: "b1" })).toHaveLength(
      0,
    );
    expect(
      harness.client.getStoredCoverFiles({ bucket: "b0" }).length,
    ).toBeGreaterThan(0);
    const cache = await harness.metaRepo.getLocalManifestCache();
    expect(cache?.buckets.b1).toBeUndefined();
    expect(cache?.buckets.b0?.entries).toHaveLength(1);

    // ローカル IndexedDB のシークレット館 coverBlob は一切変更されないこと
    const localSecret = await harness.db.volumes.get("vol-sec");
    expect(localSecret?.coverBlob).not.toBeNull();
    expect(localSecret?.coverStatus).toBe("ready");

    // 診断ログに機密情報・バケット識別子・シークレット語句が一切漏れないこと
    const logDump = JSON.stringify(harness.logger.getEntries());
    expect(logDump).not.toMatch(
      /SECRET_|df-norm-1|df-sec-1|\bb0\b|\bb1\b|includeSecret|isSecret/i,
    );
  });

  it("2段階自動GCが孤立・参照0パックの即時削除および劣化50%未満・極小512KiB×3以上の再パック（上限2・ローカルcoverBlob優先再利用・不足分のみ取得）を実行すること (AC-BK-20)", async () => {
    const vKeep1 = makeVolume({
      id: "vol-keep-1",
      volumeNumber: 1,
      driveFileId: "df-keep-1",
      coverBlob: makeBlob(300, 1),
    });
    const vKeep2 = makeVolume({
      id: "vol-keep-2",
      volumeNumber: 2,
      driveFileId: "df-keep-2",
      coverBlob: null,
      coverStatus: "pending", // ローカル未保持 → ソースパックから DL 再利用対象
    });
    const vTiny1 = makeVolume({
      id: "vol-tiny-1",
      volumeNumber: 3,
      driveFileId: "df-tiny-1",
      coverBlob: makeBlob(200, 3),
    });
    const vTiny2 = makeVolume({
      id: "vol-tiny-2",
      volumeNumber: 4,
      driveFileId: "df-tiny-2",
      coverBlob: makeBlob(200, 4),
    });
    const vTiny3 = makeVolume({
      id: "vol-tiny-3",
      volumeNumber: 5,
      driveFileId: "df-tiny-3",
      coverBlob: makeBlob(200, 5),
    });
    await seedBasicLibrary([vKeep1, vKeep2, vTiny1, vTiny2, vTiny3], {
      series: [makeSeries({ representativeVolumeId: "vol-keep-1" })],
    });

    // 既存リモート状態をシード:
    // - deadPack: 参照 0 件 → Stage 1 即時削除
    // - orphanPack: マニフェスト未参照の孤立パック → Stage 1 即時削除
    // - degradedPack: 3 冊中 1 冊 (vKeep2, ローカル未保持) のみ生存 (33% < 50%) → Stage 2a 再パック (DL 1 回)
    // - tinyPack 1..3: 各極小パック (vTiny1..3, すべてローカル保持) → Stage 2b 結合再パック (DL 0 回)
    const deadPack = await buildCoverPack({
      packId: "deadpack0001",
      tier: "other",
      createdAt: 10,
      entries: [{ coverKey: "dead|size:1|auto|0", bytes: makeBytes(120, 90) }],
    });
    const orphanPack = await buildCoverPack({
      packId: "orphanpack01",
      tier: "other",
      createdAt: 11,
      entries: [
        { coverKey: "orphan|size:1|auto|0", bytes: makeBytes(120, 91) },
      ],
    });
    const degradedPack = await buildCoverPack({
      packId: "degraded0001",
      tier: "other",
      createdAt: 12,
      entries: [
        { coverKey: buildCoverKey(vKeep2), bytes: makeBytes(240, 2) },
        { coverKey: "deleted-a|size:1|auto|0", bytes: makeBytes(240, 92) },
        { coverKey: "deleted-b|size:1|auto|0", bytes: makeBytes(240, 93) },
      ],
    });
    const keepRepPack = await buildCoverPack({
      packId: "keepreppack1",
      tier: "rep",
      createdAt: 13,
      entries: [{ coverKey: buildCoverKey(vKeep1), bytes: makeBytes(300, 1) }],
    });
    const tiny1 = await buildCoverPack({
      packId: "tinypack0001",
      tier: "other",
      createdAt: 14,
      entries: [{ coverKey: buildCoverKey(vTiny1), bytes: makeBytes(200, 3) }],
    });
    const tiny2 = await buildCoverPack({
      packId: "tinypack0002",
      tier: "other",
      createdAt: 15,
      entries: [{ coverKey: buildCoverKey(vTiny2), bytes: makeBytes(200, 4) }],
    });
    const tiny3 = await buildCoverPack({
      packId: "tinypack0003",
      tier: "other",
      createdAt: 16,
      entries: [{ coverKey: buildCoverKey(vTiny3), bytes: makeBytes(200, 5) }],
    });

    const uploadSeedPack = async (
      bucket: CoverBackupBucket,
      built: Awaited<ReturnType<typeof buildCoverPack>>,
    ) =>
      harness.client.uploadCoverFile({
        type: "cover-pack",
        fileName: buildCoverPackFileName(bucket, built.tier, built.packId),
        bytes: built.bytes,
        schemaVersion: COVER_PACK_FORMAT_VERSION,
        bucket,
        tier: built.tier,
        packId: built.packId,
        createdAt: built.createdAt,
        entryCount: built.entries.length,
        sha256: built.sha256,
      });

    const deadMeta = await uploadSeedPack("b0", deadPack);
    const orphanMeta = await uploadSeedPack("b0", orphanPack);
    const degradedMeta = await uploadSeedPack("b0", degradedPack);
    const keepRepMeta = await uploadSeedPack("b0", keepRepPack);
    const tiny1Meta = await uploadSeedPack("b0", tiny1);
    const tiny2Meta = await uploadSeedPack("b0", tiny2);
    const tiny3Meta = await uploadSeedPack("b0", tiny3);

    const seedManifestPayload: CoverManifestPayloadV1 = {
      format: "ex-libris-cover-manifest",
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: "b0",
      updatedAt: 50,
      packs: [
        {
          packId: deadPack.packId,
          fileId: deadMeta.fileId,
          tier: deadPack.tier,
          byteSize: deadPack.byteSize,
          totalEntryCount: deadPack.entries.length,
          sha256: deadPack.sha256,
          createdAt: deadPack.createdAt,
        },
        {
          packId: degradedPack.packId,
          fileId: degradedMeta.fileId,
          tier: degradedPack.tier,
          byteSize: degradedPack.byteSize,
          totalEntryCount: degradedPack.entries.length,
          sha256: degradedPack.sha256,
          createdAt: degradedPack.createdAt,
        },
        {
          packId: keepRepPack.packId,
          fileId: keepRepMeta.fileId,
          tier: keepRepPack.tier,
          byteSize: keepRepPack.byteSize,
          totalEntryCount: keepRepPack.entries.length,
          sha256: keepRepPack.sha256,
          createdAt: keepRepPack.createdAt,
        },
        {
          packId: tiny1.packId,
          fileId: tiny1Meta.fileId,
          tier: tiny1.tier,
          byteSize: tiny1.byteSize,
          totalEntryCount: tiny1.entries.length,
          sha256: tiny1.sha256,
          createdAt: tiny1.createdAt,
        },
        {
          packId: tiny2.packId,
          fileId: tiny2Meta.fileId,
          tier: tiny2.tier,
          byteSize: tiny2.byteSize,
          totalEntryCount: tiny2.entries.length,
          sha256: tiny2.sha256,
          createdAt: tiny2.createdAt,
        },
        {
          packId: tiny3.packId,
          fileId: tiny3Meta.fileId,
          tier: tiny3.tier,
          byteSize: tiny3.byteSize,
          totalEntryCount: tiny3.entries.length,
          sha256: tiny3.sha256,
          createdAt: tiny3.createdAt,
        },
      ],
      entries: [
        ...deadPack.entries.map((e) => ({
          ...e,
          packId: deadPack.packId,
        })),
        ...degradedPack.entries.map((e) => ({
          ...e,
          packId: degradedPack.packId,
        })),
        ...keepRepPack.entries.map((e) => ({
          ...e,
          packId: keepRepPack.packId,
        })),
        ...tiny1.entries.map((e) => ({ ...e, packId: tiny1.packId })),
        ...tiny2.entries.map((e) => ({ ...e, packId: tiny2.packId })),
        ...tiny3.entries.map((e) => ({ ...e, packId: tiny3.packId })),
      ],
    };
    const encodedSeedManifest = await encodeCoverManifest(seedManifestPayload, {
      idSeed: "seedm001",
    });
    await harness.client.uploadCoverFile({
      type: "cover-manifest",
      fileName: encodedSeedManifest.fileName,
      bytes: encodedSeedManifest.gzipBytes,
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: "b0",
      updatedAt: seedManifestPayload.updatedAt,
      entryCount: encodedSeedManifest.entryCount,
      packCount: encodedSeedManifest.packCount,
      totalPackBytes: encodedSeedManifest.totalPackBytes,
      contentHash: encodedSeedManifest.contentHash,
    });

    const downloadSpy = vi.spyOn(harness.client, "downloadCoverFile");
    const scheduler = harness.createScheduler();
    scheduler.startManualUpload();
    await scheduler.waitForIdle();

    // Stage 1: deadPack / orphanPack が削除されていること
    expect(harness.client.getRawCoverBytes(deadMeta.fileId)).toBeNull();
    expect(harness.client.getRawCoverBytes(orphanMeta.fileId)).toBeNull();
    // Stage 2: degradedPack と tiny1..3 が新パックへ再パックされ旧パック削除済みであること
    expect(harness.client.getRawCoverBytes(degradedMeta.fileId)).toBeNull();
    expect(harness.client.getRawCoverBytes(tiny1Meta.fileId)).toBeNull();
    expect(harness.client.getRawCoverBytes(tiny2Meta.fileId)).toBeNull();
    expect(harness.client.getRawCoverBytes(tiny3Meta.fileId)).toBeNull();
    // 健全な keepRepPack はそのまま保持されること
    expect(harness.client.getRawCoverBytes(keepRepMeta.fileId)).not.toBeNull();

    // tiny1..3 はローカル coverBlob 再利用で DL されず、パック DL は degradedPack 1 回のみ（＋マニフェスト DL 1 回）であること
    const packDownloadIds = downloadSpy.mock.calls
      .map((call) => call[0])
      .filter((fileId) => fileId.startsWith("mock-cover-pack"));
    expect(packDownloadIds).toEqual([degradedMeta.fileId]);

    const finalManifests = harness.client.getStoredCoverFiles({
      type: "cover-manifest",
      bucket: "b0",
    });
    expect(finalManifests).toHaveLength(1);
    const finalManifest = await decompressAndParseCoverManifest(
      finalManifests[0]!.bytes,
    );
    expect(finalManifest.entries).toHaveLength(5);
    expect(finalManifest.packs).toHaveLength(3); // keepRep + compacted degraded + coalesced tiny
  });

  it("7種すべてのpauseReasonsで進行中アップロードを同期abortし、解除後に自動再開すること (AC-BK-24)", async () => {
    const allReasons: readonly CoverBackupPauseReason[] = [
      "reader",
      "drive-sync",
      "storage-maintenance",
      "unauthenticated",
      "missing-scope",
      "offline",
      "test-harness",
    ];
    await seedBasicLibrary([makeVolume()]);

    for (const reason of allReasons) {
      await harness.metaRepo.clearAllForAccountChange();
      await harness.settingsRepo.clearLastCoverBackupSuccess();
      harness.client.reset();
      const scheduler = harness.createScheduler();

      let abortedObserved = false;
      const origList = harness.client.listCoverFiles.bind(harness.client);
      vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
        async (options, signal) =>
          new Promise((resolve, reject) => {
            signal?.addEventListener("abort", () => {
              abortedObserved = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
            scheduler.pause(reason);
            if (!signal?.aborted) {
              void origList(options, signal).then(resolve, reject);
            }
          }),
      );

      scheduler.notifyCoversChanged();
      await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
      await scheduler.waitForIdle();

      expect(abortedObserved).toBe(true);
      expect(scheduler.getSnapshot().pauseReasons).toEqual([reason]);
      expect(scheduler.getSnapshot().phase).toBe("paused");

      // resume 後に自動で再開して完了すること
      scheduler.resume(reason);
      await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
      await scheduler.waitForIdle();

      expect(scheduler.getSnapshot().pauseReasons).toEqual([]);
      expect(
        harness.client.getStoredCoverFiles({
          type: "cover-manifest",
          bucket: "b0",
        }),
      ).toHaveLength(1);
      scheduler.dispose();
    }
  });

  it("空DB・非healthy DB・coverBackupEnabled=false のガードが自動(サイレント)/手動(エラー)で正しく分離動作すること (AC-BK-18)", async () => {
    const scheduler = harness.createScheduler();

    // 1. 非 healthy DB: 自動はサイレント（error にしない）、手動は STORAGE_UNHEALTHY エラー
    harness.storageHealth = makeStorageHealth({
      phase: "ready",
      healthKind: "empty-while-linked",
    });
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("idle");
    expect(scheduler.getSnapshot().errorCode).toBeNull();

    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("STORAGE_UNHEALTHY");

    // 2. 空 DB: 自動はサイレント、手動は EMPTY_DB_SKIPPED
    harness.storageHealth = makeStorageHealth({ healthKind: "healthy" });
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().errorCode).toBe("STORAGE_UNHEALTHY");

    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("EMPTY_DB_SKIPPED");

    // 3. coverBackupEnabled=false のとき自動アップロードはスキップされること
    await seedBasicLibrary([makeVolume()]);
    await harness.settingsRepo.setCoverBackupEnabled(false);
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts().uploadCoverFile).toBe(0);
  });

  it("動的優先段階復元が可視巻パック最優先→代表巻→残り巻の順（途中ビューポート変化追従含む）で復元し、個別破損スキップ・CAS反映・cover-restore調停・updatedAt非汚染を満たすこと (AC-BK-21)", async () => {
    const repVol = makeVolume({
      id: "vol-rep",
      volumeNumber: 1,
      driveFileId: "df-rep",
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
      updatedAt: 7_700,
    });
    const otherVis1 = makeVolume({
      id: "vol-o1",
      volumeNumber: 2,
      driveFileId: "df-o1",
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
      updatedAt: 7_701,
    });
    const otherVis2 = makeVolume({
      id: "vol-o2",
      volumeNumber: 3,
      driveFileId: "df-o2",
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
      updatedAt: 7_702,
    });
    const otherCorruptEntryVol = makeVolume({
      id: "vol-corrupt-entry",
      volumeNumber: 4,
      driveFileId: "df-ce",
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
      updatedAt: 7_703,
    });
    const secretVol = makeVolume({
      id: "vol-sec",
      seriesId: "series-sec",
      rootFolderId: "root-secret",
      volumeNumber: 1,
      driveFileId: "df-sec",
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
      updatedAt: 7_704,
    });

    await seedBasicLibrary(
      [repVol, otherVis1, otherVis2, otherCorruptEntryVol, secretVol],
      {
        roots: [
          makeRoot({ folderId: "root-normal", isSecret: 0 }),
          makeRoot({ folderId: "root-secret", isSecret: 1 }),
        ],
        series: [
          makeSeries({ id: "series-1", representativeVolumeId: "vol-rep" }),
          makeSeries({ id: "series-sec", representativeVolumeId: "vol-sec" }),
        ],
      },
    );

    const repPack = await buildCoverPack({
      packId: "packrep00001",
      tier: "rep",
      createdAt: 10,
      entries: [{ coverKey: buildCoverKey(repVol), bytes: makeBytes(200, 1) }],
    });
    const otherPack1 = await buildCoverPack({
      packId: "packoth00001",
      tier: "other",
      createdAt: 11,
      entries: [
        { coverKey: buildCoverKey(otherVis1), bytes: makeBytes(200, 2) },
        {
          coverKey: buildCoverKey(otherCorruptEntryVol),
          bytes: makeBytes(200, 3),
        },
      ],
    });
    // otherPack1 内の 2 件目エントリペイロード末尾 1 バイトだけ破損させ、1 件目は正常復元・2 件目のみスキップさせる
    const tamperedOtherPack1Bytes = new Uint8Array(otherPack1.bytes);
    tamperedOtherPack1Bytes[tamperedOtherPack1Bytes.byteLength - 1] ^= 0xff;

    const otherPack2 = await buildCoverPack({
      packId: "packoth00002",
      tier: "other",
      createdAt: 12,
      entries: [
        { coverKey: buildCoverKey(otherVis2), bytes: makeBytes(200, 4) },
      ],
    });
    const secretPack = await buildCoverPack({
      packId: "packsec00001",
      tier: "rep",
      createdAt: 13,
      entries: [
        { coverKey: buildCoverKey(secretVol), bytes: makeBytes(200, 5) },
      ],
    });

    const uploadPack = async (
      bucket: CoverBackupBucket,
      built: Awaited<ReturnType<typeof buildCoverPack>>,
      rawBytes = built.bytes,
    ) =>
      harness.client.uploadCoverFile({
        type: "cover-pack",
        fileName: buildCoverPackFileName(bucket, built.tier, built.packId),
        bytes: rawBytes,
        schemaVersion: COVER_PACK_FORMAT_VERSION,
        bucket,
        tier: built.tier,
        packId: built.packId,
        createdAt: built.createdAt,
        entryCount: built.entries.length,
        sha256: built.sha256,
      });

    const repMeta = await uploadPack("b0", repPack);
    const other1Meta = await uploadPack(
      "b0",
      otherPack1,
      tamperedOtherPack1Bytes,
    );
    const other2Meta = await uploadPack("b0", otherPack2);
    const secretMeta = await uploadPack("b1", secretPack);

    const b0ManifestPayload: CoverManifestPayloadV1 = {
      format: "ex-libris-cover-manifest",
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: "b0",
      updatedAt: 50,
      packs: [
        {
          packId: repPack.packId,
          fileId: repMeta.fileId,
          tier: "rep",
          byteSize: repPack.byteSize,
          totalEntryCount: 1,
          sha256: repPack.sha256,
          createdAt: 10,
        },
        {
          packId: otherPack1.packId,
          fileId: other1Meta.fileId,
          tier: "other",
          byteSize: otherPack1.byteSize,
          totalEntryCount: 2,
          sha256: otherPack1.sha256,
          createdAt: 11,
        },
        {
          packId: otherPack2.packId,
          fileId: other2Meta.fileId,
          tier: "other",
          byteSize: otherPack2.byteSize,
          totalEntryCount: 1,
          sha256: otherPack2.sha256,
          createdAt: 12,
        },
      ],
      entries: [
        ...repPack.entries.map((e) => ({ ...e, packId: repPack.packId })),
        ...otherPack1.entries.map((e) => ({ ...e, packId: otherPack1.packId })),
        ...otherPack2.entries.map((e) => ({ ...e, packId: otherPack2.packId })),
      ],
    };
    const encodedB0 = await encodeCoverManifest(b0ManifestPayload, {
      idSeed: "m0b00001",
    });
    await harness.client.uploadCoverFile({
      type: "cover-manifest",
      fileName: encodedB0.fileName,
      bytes: encodedB0.gzipBytes,
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: "b0",
      updatedAt: 50,
      entryCount: encodedB0.entryCount,
      packCount: encodedB0.packCount,
      totalPackBytes: encodedB0.totalPackBytes,
      contentHash: encodedB0.contentHash,
    });

    const b1ManifestPayload: CoverManifestPayloadV1 = {
      format: "ex-libris-cover-manifest",
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: "b1",
      updatedAt: 51,
      packs: [
        {
          packId: secretPack.packId,
          fileId: secretMeta.fileId,
          tier: "rep",
          byteSize: secretPack.byteSize,
          totalEntryCount: 1,
          sha256: secretPack.sha256,
          createdAt: 13,
        },
      ],
      entries: secretPack.entries.map((e) => ({
        ...e,
        packId: secretPack.packId,
      })),
    };
    const encodedB1 = await encodeCoverManifest(b1ManifestPayload, {
      idSeed: "m0b10001",
    });
    await harness.client.uploadCoverFile({
      type: "cover-manifest",
      fileName: encodedB1.fileName,
      bytes: encodedB1.gzipBytes,
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: "b1",
      updatedAt: 51,
      entryCount: encodedB1.entryCount,
      packCount: encodedB1.packCount,
      totalPackBytes: encodedB1.totalPackBytes,
      contentHash: encodedB1.contentHash,
    });

    const scheduler = harness.createScheduler();
    // 最初は otherPack1 に含まれる vol-o1 が画面可視
    scheduler.setViewportVolumeIds("bookshelf", new Set(["vol-o1"]));

    const downloadedPackOrder: string[] = [];
    const origDownload = harness.client.downloadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, options, signal) => {
        if (fileId.startsWith("mock-cover-pack")) {
          downloadedPackOrder.push(fileId);
          // 1 パック目 (other1Meta) 取得時に画面スクロールして vol-o2 が可視になったことを模擬
          if (fileId === other1Meta.fileId) {
            scheduler.setViewportVolumeIds("bookshelf", new Set());
            scheduler.setViewportVolumeIds(
              "series-detail",
              new Set(["vol-o2"]),
            );
          }
        }
        return origDownload(fileId, options, signal);
      },
    );

    // includeSecretBucket: false でメタ復元直後の予約・自動開始
    scheduler.pause("storage-maintenance");
    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    expect(harness.extraction.pause).toHaveBeenCalledWith("cover-restore");
    expect(await harness.metaRepo.getPendingCoverRestore()).toMatchObject({
      includeSecretBucket: false,
      source: "meta-restore",
    });

    scheduler.resume("storage-maintenance");
    await scheduler.waitForIdle();

    // 動的優先順: 可視 other1Meta → 途中可視変化した other2Meta → 代表 repMeta（b1 secretMeta は非取得）
    expect(downloadedPackOrder).toEqual([
      other1Meta.fileId,
      other2Meta.fileId,
      repMeta.fileId,
    ]);

    // 正常巻 3 冊が ready 化され updatedAt 非汚染、破損エントリ 1 冊と b1 シークレット巻は pending のまま
    expect((await harness.db.volumes.get("vol-o1"))?.coverStatus).toBe("ready");
    expect((await harness.db.volumes.get("vol-o1"))?.updatedAt).toBe(7_701);
    expect((await harness.db.volumes.get("vol-o2"))?.coverStatus).toBe("ready");
    expect((await harness.db.volumes.get("vol-rep"))?.coverStatus).toBe(
      "ready",
    );
    expect((await harness.db.volumes.get("vol-rep"))?.updatedAt).toBe(7_700);
    expect(
      (await harness.db.volumes.get("vol-corrupt-entry"))?.coverStatus,
    ).toBe("pending");
    expect((await harness.db.volumes.get("vol-sec"))?.coverStatus).toBe(
      "pending",
    );

    // notifyVolumesRestored・syncQueue・resume("cover-restore") が実行され pendingCoverRestoreJson もクリア済み
    expect(
      harness.extraction.restoredEvents.map((e) => e.volumeId).sort(),
    ).toEqual(["vol-o1", "vol-o2", "vol-rep"]);
    expect(harness.extraction.syncQueue).toHaveBeenCalledTimes(1);
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(scheduler.getSnapshot().pendingRestore).toBe(false);
    expect(scheduler.getSnapshot().phase).toBe("idle");
  });

  it("段階復元途中の中断・再起動後にhydrateAndResumeで残りパックのみレジュームし、キャッシュクリアによる外部pendingCoverRestore解除時は復元を暴発させないこと (AC-BK-22, AC-BK-25)", async () => {
    const v1 = makeVolume({
      id: "vol-1",
      volumeNumber: 1,
      driveFileId: "df-1",
      coverBlob: makeBlob(400, 1),
    });
    const v2 = makeVolume({
      id: "vol-2",
      volumeNumber: 2,
      driveFileId: "df-2",
      coverBlob: makeBlob(400, 2),
    });
    await seedBasicLibrary([v1, v2], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });

    // まず 2 パック（rep 1 + other 1）としてアップロード
    const uploader = harness.createScheduler({ batchTargetBytes: 900 });
    uploader.startManualUpload();
    await uploader.waitForIdle();
    uploader.dispose();

    // ローカル表紙を両方 pending に戻して再インストール相当を再現
    await harness.db.volumes.update("vol-1", {
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    await harness.db.volumes.update("vol-2", {
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });

    // 1 パック目のダウンロード完了直後（2 パック目要求時）に pause("reader") で中断
    const scheduler1 = harness.createScheduler();
    let packDlCount = 0;
    const origDownload = harness.client.downloadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, options, signal) => {
        if (fileId.startsWith("mock-cover-pack")) {
          packDlCount += 1;
          if (packDlCount === 2) {
            scheduler1.pause("reader");
          }
        }
        return origDownload(fileId, options, signal);
      },
    );

    await scheduler1.schedulePostMetaRestore({ includeSecretBucket: true });
    await scheduler1.waitForIdle();

    expect((await harness.db.volumes.get("vol-1"))?.coverStatus).toBe("ready");
    expect((await harness.db.volumes.get("vol-2"))?.coverStatus).toBe(
      "pending",
    );
    expect(await harness.metaRepo.getPendingCoverRestore()).not.toBeNull();
    // 中断時も finally で確実に resume("cover-restore") が実行されること
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");
    scheduler1.dispose();

    // アプリ再起動相当: 新インスタンスで hydrateAndResume() → 残る vol-2 のパックのみ 1 回 DL して完了
    vi.restoreAllMocks();
    const dlSpy2 = vi.spyOn(harness.client, "downloadCoverFile");
    const scheduler2 = harness.createScheduler();
    await scheduler2.hydrateAndResume();
    await scheduler2.waitForIdle();

    const resumedPackDownloads = dlSpy2.mock.calls.filter(([fileId]) =>
      fileId.startsWith("mock-cover-pack"),
    );
    expect(resumedPackDownloads).toHaveLength(1);
    expect((await harness.db.volumes.get("vol-2"))?.coverStatus).toBe("ready");
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();

    // AC-BK-25: storage-maintenance 中に外部から pendingCoverRestoreJson が消去された場合、resume 後に復元暴発せずクラウドパックも保持されること
    await harness.db.volumes.update("vol-1", {
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    scheduler2.pause("storage-maintenance");
    await scheduler2.schedulePostMetaRestore({ includeSecretBucket: true });
    await harness.metaRepo.clearPendingCoverRestore();
    const countsBeforeResume = harness.client.getCoverCallCounts();
    scheduler2.resume("storage-maintenance");
    await scheduler2.waitForIdle();

    expect(harness.client.getCoverCallCounts().downloadCoverFile).toBe(
      countsBeforeResume.downloadCoverFile,
    );
    expect(
      harness.client.getStoredCoverFiles({ type: "cover-pack" }).length,
    ).toBeGreaterThan(0);
    expect((await harness.db.volumes.get("vol-1"))?.coverStatus).toBe(
      "pending",
    );
  });

  it("cancelActiveOperationが復元スキップ時にpendingCoverRestore解除とDrive抽出フォールバックを行い、startManualRestore・deleteAllCloudCovers・clearLocalStateForAccountChange・ストア連動・Noopが仕様通り動作すること (AC-BK-21, AC-BK-22, AC-BK-23, AC-BK-10)", async () => {
    const normalRoot = makeRoot({ folderId: "root-normal", isSecret: 0 });
    const secretRoot = makeRoot({ folderId: "root-secret", isSecret: 1 });
    const normalVol = makeVolume({
      id: "vol-norm",
      seriesId: "s-norm",
      rootFolderId: "root-normal",
      driveFileId: "df-norm",
      coverBlob: makeBlob(220, 10),
    });
    const secretVol = makeVolume({
      id: "vol-sec",
      seriesId: "s-sec",
      rootFolderId: "root-secret",
      driveFileId: "df-sec",
      coverBlob: makeBlob(220, 20),
    });
    await seedBasicLibrary([normalVol, secretVol], {
      roots: [normalRoot, secretRoot],
      series: [
        makeSeries({ id: "s-norm", representativeVolumeId: "vol-norm" }),
        makeSeries({ id: "s-sec", representativeVolumeId: "vol-sec" }),
      ],
    });

    // 既存メタバックアップ .json.gz も同居させておく（deleteAllCloudCovers で絶対保護）
    await harness.client.uploadBackup({
      fileName: "ex-libris-backup-manual-100-aaaabbbb.json.gz",
      gzipBytes: new Uint8Array([1, 2, 3]),
      kind: "manual",
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appVersion: "0.8.0",
      createdAt: 100,
      contentHash: "a".repeat(64),
      counts: {
        roots: 2,
        series: 2,
        volumes: 2,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    });

    const scheduler = harness.createScheduler();
    const unsubStore = scheduler.subscribeProgress((snap) =>
      useCoverBackupStateStore.getState().applySnapshot(snap),
    );

    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(useCoverBackupStateStore.getState().syncedCoverCount).toBe(2);

    // 1. startManualRestore 進行中に cancelActiveOperation でスキップ
    await harness.db.volumes.update("vol-norm", {
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementationOnce(
      async (_fileId, _opts, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    scheduler.startManualRestore();
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().phase).toBe("restoring");
    });
    await scheduler.cancelActiveOperation();
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(harness.extraction.syncQueue).toHaveBeenCalled();
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");
    expect(scheduler.getSnapshot().pendingRestore).toBe(false);
    expect(scheduler.getSnapshot().phase).toBe("idle");

    // 2. 復元エラー終了時も finally で確実に resume("cover-restore") が呼ばれること
    vi.restoreAllMocks();
    harness.client.queueNextCoverListError(
      new CloudBackupError("NETWORK_ERROR", "offline"),
    );
    harness.extraction.resume.mockClear();
    scheduler.startManualRestore();
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("NETWORK_ERROR");
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");

    // 3. deleteAllCloudCovers({ disableAutoUpload: true }): b0/b1 双方全削除・メタ .json.gz とローカル coverBlob 保持・auto OFF 永続化
    await harness.db.volumes.update("vol-norm", {
      coverBlob: makeBlob(220, 10),
      coverStatus: "ready",
    });
    const deleted = await scheduler.deleteAllCloudCovers({
      disableAutoUpload: true,
    });
    expect(deleted.deletedFiles).toBe(4); // b0 manifest+pack + b1 manifest+pack
    expect(harness.client.getStoredCoverFiles()).toHaveLength(0);
    expect(harness.client.getStoredEntries()).toHaveLength(1);
    expect(
      (await harness.db.volumes.get("vol-norm"))?.coverBlob,
    ).not.toBeNull();
    expect((await harness.db.volumes.get("vol-sec"))?.coverBlob).not.toBeNull();
    expect((await harness.settingsRepo.getSettings()).coverBackupEnabled).toBe(
      false,
    );
    expect(await harness.metaRepo.getLocalManifestCache()).toBeNull();
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(useCoverBackupStateStore.getState().syncedCoverCount).toBe(0);

    // 4. clearLocalStateForAccountChange: ローカルキャッシュ・復元マーカー・サマリを一括クリア
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 100,
      source: "manual",
    });
    await scheduler.clearLocalStateForAccountChange();
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(scheduler.getSnapshot().lastSuccessAt).toBeNull();

    // 診断ログに機密情報やバケット名が含まれないこと
    const logDump = JSON.stringify(harness.logger.getEntries());
    expect(logDump).not.toMatch(
      /SECRET_|df-norm|df-sec|\bb0\b|\bb1\b|includeSecret|isSecret/i,
    );

    unsubStore();

    // 5. NoopCoverBackupScheduler の全公開メソッド契約確認
    const noop = new NoopCoverBackupScheduler();
    expect(noop.getSnapshot()).toEqual(INITIAL_COVER_BACKUP_SNAPSHOT);
    const noopUnsub = noop.subscribeProgress(() => undefined);
    noopUnsub();
    noop.pause("reader");
    noop.resume("reader");
    noop.setViewportVolumeIds("bookshelf", new Set(["v1"]));
    noop.notifyCoversChanged();
    noop.startManualUpload();
    await noop.schedulePostMetaRestore({ includeSecretBucket: false });
    noop.startManualRestore();
    await noop.cancelActiveOperation();
    expect(
      await noop.deleteAllCloudCovers({ disableAutoUpload: true }),
    ).toEqual({ deletedFiles: 0 });
    await noop.hydrateAndResume();
    await noop.waitForIdle();
    await noop.clearLocalStateForAccountChange();
    await noop.resetForTest();
    noop.dispose();
  });
});
