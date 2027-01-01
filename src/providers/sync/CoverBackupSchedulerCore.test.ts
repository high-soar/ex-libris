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
  compareManifestFilesDesc,
  compareRestorePackPriority,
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
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts()).toEqual(callsBeforeSkip);

    await advanceClock(
      COVER_BACKUP_REMAINDER_DEBOUNCE_MS - COVER_BACKUP_BATCH_COALESCE_MS,
    );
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

    // 診断ログに機密情報・バケット識別子・シークレット語句・b1 固有ログ行が一切漏れないこと
    const logDump = JSON.stringify(harness.logger.getEntries());
    expect(logDump).not.toMatch(
      /SECRET_|df-norm-1|df-sec-1|\bb0\b|\bb1\b|includeSecret|isSecret|Cover backup cleanup completed/i,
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
    // 一時プリエンプション("reader")中断時は pendingRestore 維持のため "cover-restore" ポーズを保持し、dispose() で確実に解放されること
    expect(harness.extraction.resume).not.toHaveBeenCalledWith("cover-restore");
    scheduler1.dispose();
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");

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
    await noop.clearPendingRestore();
    expect(
      await noop.deleteAllCloudCovers({ disableAutoUpload: true }),
    ).toEqual({ deletedFiles: 0 });
    await noop.hydrateAndResume();
    await noop.waitForIdle();
    await noop.clearLocalStateForAccountChange();
    await noop.resetForTest();
    noop.dispose();
  });

  it("破損・別バケット・未対応マニフェストや破損パックのスキップ、孤立パック・旧マニフェスト掃除、復元パック優先タイブレークを網羅すること (AC-BK-20, AC-BK-21)", async () => {
    const v1 = makeVolume({
      id: "vol-1",
      volumeNumber: 1,
      driveFileId: "df-1",
      coverBlob: makeBlob(160, 1),
    });
    const v2 = makeVolume({
      id: "vol-2",
      volumeNumber: 2,
      driveFileId: "df-2",
      coverBlob: makeBlob(160, 2),
    });
    const v3 = makeVolume({
      id: "vol-3",
      volumeNumber: 3,
      driveFileId: "df-3",
      coverBlob: makeBlob(160, 3),
    });
    const v4 = makeVolume({
      id: "vol-4",
      volumeNumber: 4,
      driveFileId: "df-4",
      coverBlob: makeBlob(160, 4),
    });
    await seedBasicLibrary([v1, v2, v3, v4], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });

    // 1. 全リモートマニフェストが破損／バケット不一致 + 孤立パックあり → マニフェスト null 経路で孤立パック＆旧マニフェスト掃除
    const wrongBucketManifest = await encodeCoverManifest(
      {
        format: "ex-libris-cover-manifest",
        schemaVersion: 1,
        bucket: "b1",
        updatedAt: 200,
        packs: [],
        entries: [],
      },
      { idSeed: "wb000001" },
    );
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "m-wrong-bucket",
        name: "ex-libris-cover-manifest-b0-200-wb000001.json.gz",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 200,
        byteSize: wrongBucketManifest.gzipBytes.byteLength,
        entryCount: 0,
        packCount: 0,
        totalPackBytes: 0,
        contentHash: wrongBucketManifest.contentHash,
      },
      wrongBucketManifest.gzipBytes,
    );
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "m-corrupt-same-ts-a",
        name: "ex-libris-cover-manifest-b0-200-corrupta.json.gz",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 200,
        byteSize: 4,
        entryCount: 0,
        packCount: 0,
        totalPackBytes: 0,
        contentHash: "a".repeat(64),
      },
      new Uint8Array([1, 2, 3, 4]),
    );
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "m-corrupt-same-ts-z",
        name: "ex-libris-cover-manifest-b0-200-corruptz.json.gz",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 200,
        byteSize: 4,
        entryCount: 0,
        packCount: 0,
        totalPackBytes: 0,
        contentHash: "b".repeat(64),
      },
      new Uint8Array([5, 6, 7, 8]),
    );
    const orphanPack = await buildCoverPack({
      packId: "orphan000001",
      tier: "other",
      createdAt: 10,
      entries: [{ coverKey: "gone|size:1|auto|0", bytes: makeBytes(64, 9) }],
    });
    harness.client.seedCoverFile(
      {
        type: "cover-pack",
        fileId: "p-orphan-only",
        name: buildCoverPackFileName("b0", "other", orphanPack.packId),
        schemaVersion: 1,
        bucket: "b0",
        tier: "other",
        packId: orphanPack.packId,
        createdAt: 10,
        byteSize: orphanPack.byteSize,
        entryCount: 1,
        sha256: orphanPack.sha256,
      },
      orphanPack.bytes,
    );
    // ローカル巻を全て pending にしてアップロード 0 件・state.manifest === null で GC 実行
    await harness.db.volumes.toCollection().modify({
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    // deleteCoverFile で 1 回だけ非 Abort エラーを発生させ warn 継続を検証
    harness.client.queueNextCoverDeleteError(
      new CloudBackupError("FORBIDDEN", "denied"),
    );
    const scheduler = harness.createScheduler();
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(
      harness.logger
        .getEntries()
        .some((e) =>
          e.message.includes("Failed to delete obsolete cover file"),
        ),
    ).toBe(true);

    // 2. 正常マニフェスト + 古いマニフェスト並存、かつ変更ゼロ時の旧マニフェスト掃除
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.update("vol-1", {
      coverBlob: makeBlob(160, 1),
      coverStatus: "ready",
    });
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    const validManifestMeta = harness.client.getStoredCoverFiles({
      type: "cover-manifest",
      bucket: "b0",
    })[0]!;
    harness.client.seedCoverFile(
      {
        ...(validManifestMeta.metadata as Extract<
          typeof validManifestMeta.metadata,
          { type: "cover-manifest" }
        >),
        fileId: "m-stale-old",
        updatedAt: 1,
      },
      validManifestMeta.bytes,
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(harness.client.getRawCoverBytes("m-stale-old")).toBeNull();

    // 3. 復元パック優先タイブレーク（rep vs other、createdAt 昇順、packId 昇順）＋既 ready 混在＋破損/欠落パック安全スキップ
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    // vol-1 は既 ready（パック内に含まれていても target===undefined スキップ）、vol-2/3/4 は pending
    await harness.db.volumes.update("vol-2", {
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.db.volumes.update("vol-3", {
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.db.volumes.update("vol-4", {
      coverBlob: null,
      coverStatus: "pending",
    });

    const pOtherLate = await buildCoverPack({
      packId: "pack-z",
      tier: "other",
      createdAt: 30,
      entries: [
        { coverKey: buildCoverKey(v1), bytes: makeBytes(160, 1) },
        { coverKey: buildCoverKey(v2), bytes: makeBytes(160, 2) },
      ],
    });
    const pOtherSameTsB = await buildCoverPack({
      packId: "pack-b",
      tier: "other",
      createdAt: 20,
      entries: [{ coverKey: buildCoverKey(v3), bytes: makeBytes(160, 3) }],
    });
    const pOtherSameTsA = await buildCoverPack({
      packId: "pack-a",
      tier: "other",
      createdAt: 20,
      entries: [{ coverKey: buildCoverKey(v4), bytes: makeBytes(160, 4) }],
    });
    const seedP = (
      fileId: string,
      built: Awaited<ReturnType<typeof buildCoverPack>>,
      rawBytes = built.bytes,
    ) => {
      harness.client.seedCoverFile(
        {
          type: "cover-pack",
          fileId,
          name: buildCoverPackFileName("b0", built.tier, built.packId),
          schemaVersion: 1,
          bucket: "b0",
          tier: built.tier,
          packId: built.packId,
          createdAt: built.createdAt,
          byteSize: rawBytes.byteLength,
          entryCount: built.entries.length,
          sha256: built.sha256,
        },
        rawBytes,
      );
    };
    seedP("fp-z", pOtherLate);
    // fp-b はわざと ELCP ヘッダ破損バイトを配置（PAYLOAD_INVALID スキップ）
    seedP("fp-b", pOtherSameTsB, new Uint8Array([0, 1, 2, 3, 4, 5]));
    // fp-a は未登録 fileId にして NOT_FOUND スキップを発生させる
    const encodedRestoreM = await encodeCoverManifest(
      {
        format: "ex-libris-cover-manifest",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 500,
        packs: [
          {
            packId: pOtherLate.packId,
            fileId: "fp-z",
            tier: "other",
            byteSize: pOtherLate.byteSize,
            totalEntryCount: 2,
            sha256: pOtherLate.sha256,
            createdAt: 30,
          },
          {
            packId: pOtherSameTsB.packId,
            fileId: "fp-b",
            tier: "other",
            byteSize: pOtherSameTsB.byteSize,
            totalEntryCount: 1,
            sha256: pOtherSameTsB.sha256,
            createdAt: 20,
          },
          {
            packId: pOtherSameTsA.packId,
            fileId: "fp-a-missing",
            tier: "other",
            byteSize: pOtherSameTsA.byteSize,
            totalEntryCount: 1,
            sha256: pOtherSameTsA.sha256,
            createdAt: 20,
          },
        ],
        entries: [
          ...pOtherLate.entries.map((e) => ({
            ...e,
            packId: pOtherLate.packId,
          })),
          ...pOtherSameTsB.entries.map((e) => ({
            ...e,
            packId: pOtherSameTsB.packId,
          })),
          ...pOtherSameTsA.entries.map((e) => ({
            ...e,
            packId: pOtherSameTsA.packId,
          })),
        ],
      },
      { idSeed: "restm001" },
    );
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "m-restore-valid",
        name: encodedRestoreM.fileName,
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 500,
        byteSize: encodedRestoreM.gzipBytes.byteLength,
        entryCount: encodedRestoreM.entryCount,
        packCount: encodedRestoreM.packCount,
        totalPackBytes: encodedRestoreM.totalPackBytes,
        contentHash: encodedRestoreM.contentHash,
      },
      encodedRestoreM.gzipBytes,
    );
    // 同じ b0 に UNSUPPORTED_SCHEMA マニフェスト（より新しい updatedAt）を配置 → 復元時は警告スキップして次マニフェスト採用
    const unsupportedGzip = await encodeCoverManifest(
      {
        format: "ex-libris-cover-manifest",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 600,
        packs: [],
        entries: [],
      },
      { idSeed: "unsup001" },
    );
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "m-restore-unsup",
        name: unsupportedGzip.fileName,
        schemaVersion: 99,
        bucket: "b0",
        updatedAt: 600,
        byteSize: 8,
        entryCount: 0,
        packCount: 0,
        totalPackBytes: 0,
        contentHash: "c".repeat(64),
      },
      new Uint8Array([1, 2]),
    );
    const dlOrder: string[] = [];
    const origDl = harness.client.downloadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, opts, sig) => {
        if (fileId === "m-restore-unsup") {
          throw new CloudBackupError("UNSUPPORTED_SCHEMA", "v99");
        }
        if (fileId.startsWith("fp-")) {
          dlOrder.push(fileId);
        }
        return origDl(fileId, opts, sig);
      },
    );

    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    await scheduler.waitForIdle();
    // createdAt 20 の pack-a → pack-b → createdAt 30 の pack-z の順
    expect(dlOrder).toEqual(["fp-a-missing", "fp-b", "fp-z"]);
    expect((await harness.db.volumes.get("vol-2"))?.coverStatus).toBe("ready");
    expect((await harness.db.volumes.get("vol-3"))?.coverStatus).toBe(
      "pending",
    );
    expect((await harness.db.volumes.get("vol-4"))?.coverStatus).toBe(
      "pending",
    );

    // b0 マニフェストが全て破損時は安全にスキップして完了すること
    vi.restoreAllMocks();
    harness.client.reset();
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "m-only-corrupt",
        name: "ex-libris-cover-manifest-b0-100-bad.json.gz",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 100,
        byteSize: 2,
        entryCount: 0,
        packCount: 0,
        totalPackBytes: 0,
        contentHash: "d".repeat(64),
      },
      new Uint8Array([9, 9]),
    );
    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    await scheduler.waitForIdle();
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
  });

  it("コンパクション障害耐性・スキャン除外・走査後Blob変動・b1単独パージの境界条件を安全に処理すること (AC-BK-18, AC-BK-19, AC-BK-20)", async () => {
    const enabledRoot = makeRoot({ folderId: "root-normal", isSecret: 0 });
    const disabledRoot = makeRoot({
      folderId: "root-disabled",
      enabled: 0,
      isSecret: 0,
    });
    const secretRoot = makeRoot({ folderId: "root-secret", isSecret: 1 });
    const emptySeries = makeSeries({ id: "series-empty" });
    const activeSeries = makeSeries({
      id: "series-1",
      representativeVolumeId: "vol-1",
    });

    const v1 = makeVolume({
      id: "vol-1",
      seriesId: "series-1",
      driveFileId: "df-1",
      coverBlob: makeBlob(120, 1),
    });
    const vTrashed = makeVolume({
      id: "vol-trashed",
      seriesId: "series-1",
      driveFileId: "df-trashed",
      isTrashed: 1,
      coverBlob: makeBlob(120, 2),
    });
    const vDisabled = makeVolume({
      id: "vol-disabled",
      seriesId: "series-1",
      rootFolderId: "root-disabled",
      driveFileId: "df-disabled",
      coverBlob: makeBlob(120, 3),
    });
    const vOrphan = makeVolume({
      id: "vol-orphan",
      seriesId: "series-deleted-missing",
      driveFileId: "df-orphan",
      coverBlob: makeBlob(120, 4),
    });
    // 単一エントリ上限 (> 2 MiB) 超過の表紙
    const vOversized = makeVolume({
      id: "vol-oversized",
      seriesId: "series-1",
      volumeNumber: 9,
      driveFileId: "df-oversized",
      coverBlob: new Blob([new Uint8Array(2_097_153)], { type: "image/webp" }),
    });

    await seedBasicLibrary([v1, vTrashed, vDisabled, vOrphan, vOversized], {
      roots: [enabledRoot, disabledRoot, secretRoot],
      series: [emptySeries, activeSeries],
    });
    // 破損レコードを Dexie へ直接挿入して scanLocalLibrary が安全スキップすることを検証
    await harness.db.volumes.put({
      ...makeVolume({ id: "vol-corrupt-row", driveFileId: "df-corrupt-row" }),
      fileSize: -1,
    });

    const scheduler = harness.createScheduler();
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    const mAfterScan = await decompressAndParseCoverManifest(
      harness.client.getStoredCoverFiles({
        type: "cover-manifest",
        bucket: "b0",
      })[0]!.bytes,
    );
    // v1 と vOrphan の 2 冊のみアップロードされ、破損/ゴミ箱/無効ルート/2MiB超は除外されること
    expect(mAfterScan.entries.map((e) => e.coverKey).sort()).toEqual(
      [buildCoverKey(v1), buildCoverKey(vOrphan)].sort(),
    );

    // 走査直後（bulkGet 時）に coverBlob が 0 バイト／削除へ変化した場合の安全スキップ
    const vMutateZero = makeVolume({
      id: "vol-mut-zero",
      volumeNumber: 5,
      driveFileId: "df-mut-zero",
      coverBlob: makeBlob(120, 5),
    });
    const vMutateMissing = makeVolume({
      id: "vol-mut-missing",
      volumeNumber: 6,
      driveFileId: "df-mut-missing",
      coverBlob: makeBlob(120, 6),
    });
    await harness.db.volumes.bulkPut([vMutateZero, vMutateMissing]);
    const origBulkGet = harness.db.volumes.bulkGet.bind(harness.db.volumes);
    vi.spyOn(harness.db.volumes, "bulkGet").mockImplementationOnce((keys) =>
      origBulkGet(keys).then((rows) =>
        rows.map((row) => {
          if (row?.id === "vol-mut-zero") {
            return { ...row, coverBlob: new Blob([], { type: "image/webp" }) };
          }
          if (row?.id === "vol-mut-missing") {
            return undefined;
          }
          return row;
        }),
      ),
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail === "reason=entry-size-out-of-bounds"),
    ).toBe(true);
    vi.restoreAllMocks();

    // Stage 2 コンパクション異常系: ①ソースパック NOT_FOUND スキップ、②ソースパック内エントリ破損欠落スキップ、③ソースパック NETWORK_ERROR 伝播
    const setupDegraded = async (
      tamperEntry: boolean,
      seedPackFile: boolean,
    ) => {
      harness.client.reset();
      await harness.metaRepo.clearAllForAccountChange();
      await harness.db.volumes.clear();
      const vPending = makeVolume({
        id: "vol-deg",
        driveFileId: "df-deg",
        coverBlob: null,
        coverStatus: "pending",
      });
      await harness.db.volumes.put(vPending);
      const degPack = await buildCoverPack({
        packId: "degpack00001",
        tier: "other",
        createdAt: 10,
        entries: [
          { coverKey: buildCoverKey(vPending), bytes: makeBytes(120, 7) },
          { coverKey: "dead1|size:1|auto|0", bytes: makeBytes(120, 8) },
          { coverKey: "dead2|size:1|auto|0", bytes: makeBytes(120, 9) },
        ],
      });
      const rawBytes = new Uint8Array(degPack.bytes);
      if (tamperEntry) {
        // 先頭エントリペイロードを破損させ extractVerifiedCoverPackEntries でスキップさせる
        rawBytes[rawBytes.byteLength - 300] ^= 0xff;
      }
      if (seedPackFile) {
        harness.client.seedCoverFile(
          {
            type: "cover-pack",
            fileId: "fp-deg",
            name: buildCoverPackFileName("b0", "other", degPack.packId),
            schemaVersion: 1,
            bucket: "b0",
            tier: "other",
            packId: degPack.packId,
            createdAt: 10,
            byteSize: rawBytes.byteLength,
            entryCount: 3,
            sha256: degPack.sha256,
          },
          rawBytes,
        );
      }
      const encoded = await encodeCoverManifest(
        {
          format: "ex-libris-cover-manifest",
          schemaVersion: 1,
          bucket: "b0",
          updatedAt: 50,
          packs: [
            {
              packId: degPack.packId,
              fileId: "fp-deg",
              tier: "other",
              byteSize: degPack.byteSize,
              totalEntryCount: 3,
              sha256: degPack.sha256,
              createdAt: 10,
            },
          ],
          entries: degPack.entries.map((e) => ({
            ...e,
            packId: degPack.packId,
          })),
        },
        { idSeed: "degm0001" },
      );
      harness.client.seedCoverFile(
        {
          type: "cover-manifest",
          fileId: "fm-deg",
          name: encoded.fileName,
          schemaVersion: 1,
          bucket: "b0",
          updatedAt: 50,
          byteSize: encoded.gzipBytes.byteLength,
          entryCount: encoded.entryCount,
          packCount: encoded.packCount,
          totalPackBytes: encoded.totalPackBytes,
          contentHash: encoded.contentHash,
        },
        encoded.gzipBytes,
      );
    };

    // ① ソースパック NOT_FOUND
    await setupDegraded(false, false);
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.message === "Compaction source pack unreadable"),
    ).toBe(true);

    // ② ソースパック内エントリ破損欠落
    await setupDegraded(true, true);
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail === "reason=compaction-entry-missing"),
    ).toBe(true);

    // ③ ソースパック非スキップ例外（NETWORK_ERROR）は失敗として報告
    await setupDegraded(false, true);
    const origDl = harness.client.downloadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, opts, sig) => {
        if (fileId === "fp-deg") {
          throw new Error("socket down");
        }
        return origDl(fileId, opts, sig);
      },
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("NETWORK_ERROR");
    vi.restoreAllMocks();

    // ④ b1 のみ存在し b0 が空の状態で includeSecretWings=false にすると b1 パージ後にキャッシュ全クリアされること
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.clear();
    await harness.db.volumes.put(
      makeVolume({
        id: "vol-sec-only",
        rootFolderId: "root-secret",
        driveFileId: "df-sec-only",
        coverBlob: makeBlob(120, 88),
      }),
    );
    await harness.settingsRepo.setIncludeSecretWings(true);
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(harness.client.getStoredCoverFiles({ bucket: "b1" }).length).toBe(2);

    await harness.settingsRepo.setIncludeSecretWings(false);
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(harness.client.getStoredCoverFiles({ bucket: "b1" })).toHaveLength(
      0,
    );
    expect(scheduler.getSnapshot().syncedCoverCount).toBe(0);
    expect(scheduler.getSnapshot().lastSuccessAt).toBeNull();
  });

  it("並行遷移・プリエンプション・削除Single-Flight/部分失敗・hydrate競合・既定DI・resetForTestの全分岐を網羅すること (AC-BK-22, AC-BK-23, AC-BK-24)", async () => {
    await seedBasicLibrary([makeVolume({ coverBlob: makeBlob(180, 1) })]);

    // 1. オプショナル DI をすべて省略した既定コンストラクタ（diagnosticLogger / Date.now / crypto.randomUUID / accountKey=null）
    const defaultScheduler = new CoverBackupSchedulerCore({
      database: harness.db,
      driveAppDataClient: harness.client,
      driveSyncRootsRepo: harness.rootsRepo,
      seriesRepo: harness.seriesRepo,
      volumesRepo: harness.volumesRepo,
      cloudBackupSettingsRepo: harness.settingsRepo,
      coverBackupMetaRepo: harness.metaRepo,
      coverExtractionScheduler: {
        getSnapshot: () => harness.extraction.snapshot,
        pause: harness.extraction.pause,
        resume: harness.extraction.resume,
        syncQueue: harness.extraction.syncQueue,
        notifyVolumesRestored: harness.extraction.notifyVolumesRestored,
      },
      getStorageHealth: () => harness.storageHealth,
    });
    schedulersToDispose.push(defaultScheduler);
    defaultScheduler.startManualUpload();
    await defaultScheduler.waitForIdle();
    expect(defaultScheduler.getSnapshot().syncedCoverCount).toBe(1);
    await defaultScheduler.resetForTest();
    expect(defaultScheduler.getSnapshot()).toEqual(
      INITIAL_COVER_BACKUP_SNAPSHOT,
    );

    // 2. pause/resume 境界: 未保持理由 resume no-op、予約タイマー破棄＆ダーティ保持、複数理由残存、手動復元 pause→resume
    const scheduler = harness.createScheduler();
    scheduler.resume("offline"); // 未保持 → no-op
    scheduler.notifyCoversChanged(); // タイマー予約
    scheduler.pause("offline"); // 予約タイマー破棄＆ダーティ保持
    scheduler.pause("reader");
    scheduler.resume("offline"); // まだ reader 残存
    expect(scheduler.getSnapshot().pauseReasons).toEqual(["reader"]);
    scheduler.resume("reader"); // 全解除 → タイマー再予約
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();

    // 3. 自動アップロード中の notifyCoversChanged（mutationSeq 不一致→完了後再スケジュール）＆自動エラー（warn のみ）
    await harness.metaRepo.clearAllForAccountChange();
    await harness.settingsRepo.clearLastCoverBackupSuccess();
    harness.client.reset();
    let injectedMidMutation = false;
    const origList = harness.client.listCoverFiles.bind(harness.client);
    vi.spyOn(harness.client, "listCoverFiles").mockImplementation(
      async (opts, sig) => {
        if (!injectedMidMutation) {
          injectedMidMutation = true;
          scheduler.notifyCoversChanged();
        }
        return origList(opts, sig);
      },
    );
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    vi.restoreAllMocks();

    // 自動アップロード失敗時は error フェーズへ固着せず warn ログ＆idle 復帰
    await harness.metaRepo.clearAllForAccountChange();
    await harness.settingsRepo.clearLastCoverBackupSuccess();
    harness.client.queueNextCoverListError(
      new CloudBackupError("RATE_LIMITED", "429"),
    );
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("idle");
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail === "mode=auto errorCode=RATE_LIMITED"),
    ).toBe(true);

    // 自動アップロード時に Dexie に pendingCoverRestoreJson があればスキップ
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 100,
      source: "meta-restore",
    });
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().pendingRestore).toBe(true);
    await scheduler.cancelActiveOperation();

    // 4. アカウント不一致キャッシュ自動クリア（upload & hydrateAndResume）
    await harness.metaRepo.saveLocalManifestCache({
      accountKey: "other@example.com",
      buckets: {},
    });
    await scheduler.hydrateAndResume();
    expect(await harness.metaRepo.getLocalManifestCache()).toBeNull();

    // localCache=null で settings.lastCoverBackup* からのフォールバック水和 + paused 状態で pendingRestore あり
    await harness.settingsRepo.recordCoverBackupSuccess({
      lastCoverBackupAt: 50_000,
      lastCoverBackupCount: 7,
      lastCoverBackupBytes: 12_345,
    });
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 50_000,
      source: "manual",
    });
    scheduler.pause("offline");
    await scheduler.hydrateAndResume();
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      syncedCoverCount: 7,
      syncedTotalBytes: 12_345,
      lastSuccessAt: 50_000,
      pendingRestore: true,
    });
    // manual ソースの pendingRestore が resume で manual 復元として再開すること
    // さらに unhealthy DB (db-error) 下での auto/manual restore ガードも確認
    harness.storageHealth = makeStorageHealth({ healthKind: "db-error" });
    scheduler.resume("offline");
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("STORAGE_UNHEALTHY");

    // auto restore unhealthy DB はサイレントスキップ
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 50_001,
      source: "meta-restore",
    });
    await scheduler.hydrateAndResume();
    await scheduler.waitForIdle();
    harness.storageHealth = makeStorageHealth({ healthKind: "healthy" });

    // auto restore 失敗は warn ログ & idle 復帰、syncQueue 例外は warn で吸収
    harness.client.queueNextCoverListError(
      new CloudBackupError("NETWORK_ERROR", "net"),
    );
    await harness.db.volumes.update("vol-1", {
      coverBlob: null,
      coverStatus: "pending",
    });
    await scheduler.hydrateAndResume();
    await scheduler.waitForIdle();
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail === "mode=auto errorCode=NETWORK_ERROR"),
    ).toBe(true);

    harness.extraction.syncQueue.mockRejectedValueOnce(new Error("sync boom"));
    await scheduler.cancelActiveOperation();
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail === "reason=cover-sync-queue"),
    ).toBe(true);

    // 5. startManualUpload 重複抑止 / auto プリエンプション / startManualRestore のアップロードプリエンプション＆ブロック遷移
    await harness.db.volumes.update("vol-1", {
      coverBlob: makeBlob(180, 1),
      coverStatus: "ready",
    });
    await harness.metaRepo.saveLocalManifestCache({
      accountKey: "stale@example.com",
      buckets: {},
    });
    let releaseHold!: () => void;
    const holdPromise = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
      async (opts, sig) => {
        await holdPromise;
        if (sig?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        return origList(opts, sig);
      },
    );
    scheduler.startManualUpload();
    scheduler.startManualUpload(); // 既に manual 実行中のため no-op
    scheduler.startManualRestore(); // upload をプリエンプトして restore 起動
    releaseHold();
    await scheduler.waitForIdle();
    vi.restoreAllMocks();

    // startManualRestore の transition 中に storage-maintenance が入った場合は安全中断
    vi.spyOn(harness.settingsRepo, "getSettings").mockImplementationOnce(
      async () => {
        scheduler.pause("storage-maintenance");
        return harness.settingsRepo.getSettings();
      },
    );
    scheduler.startManualRestore();
    await scheduler.waitForIdle();
    scheduler.resume("storage-maintenance");

    // 6. deleteAllCloudCovers: Single-Flight 重複呼出・deleting 中の cancelActiveOperation 無視・disableAutoUpload=false・部分削除エラー
    await harness.settingsRepo.setCoverBackupEnabled(true);
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(harness.client.getStoredCoverFiles().length).toBe(2);

    let releaseDelete!: () => void;
    const deleteGate = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    const origDelete = harness.client.deleteCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "deleteCoverFile").mockImplementationOnce(
      async (fileId, sig) => {
        await deleteGate;
        return origDelete(fileId, sig);
      },
    );
    const delP1 = scheduler.deleteAllCloudCovers({ disableAutoUpload: false });
    const delP2 = scheduler.deleteAllCloudCovers({ disableAutoUpload: false });
    expect(delP2).toBe(delP1);
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().phase).toBe("deleting");
    });
    await scheduler.cancelActiveOperation(); // deleting 中は no-op
    releaseDelete();
    const delRes = await delP1;
    expect(delRes.deletedFiles).toBe(2);
    expect((await harness.settingsRepo.getSettings()).coverBackupEnabled).toBe(
      true,
    );

    // 部分削除失敗時: 1 件目削除成功後に 2 件目で失敗 → ローカルキャッシュクリア＆error スナップショット＆例外再送出
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    let delAttempt = 0;
    vi.spyOn(harness.client, "deleteCoverFile").mockImplementation(
      async (fileId, sig) => {
        delAttempt += 1;
        if (delAttempt === 2) {
          throw new CloudBackupError("FORBIDDEN", "denied");
        }
        return origDelete(fileId, sig);
      },
    );
    await expect(
      scheduler.deleteAllCloudCovers({ disableAutoUpload: false }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("FORBIDDEN");
    expect(await harness.metaRepo.getLocalManifestCache()).toBeNull();
    vi.restoreAllMocks();

    // 7. schedulePostMetaRestore: savePendingCoverRestore 失敗時の cover-restore 解放、dispose 後ガード、hydrateAndResume の accountEpoch 変化競合
    vi.spyOn(harness.metaRepo, "savePendingCoverRestore").mockRejectedValueOnce(
      new Error("idb write failed"),
    );
    harness.extraction.resume.mockClear();
    await expect(
      scheduler.schedulePostMetaRestore({ includeSecretBucket: false }),
    ).rejects.toThrow("idb write failed");
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");

    // hydrateAndResume 途中のアカウント切替競合
    let clearPromise: Promise<void> = Promise.resolve();
    vi.spyOn(harness.metaRepo, "getPendingCoverRestore").mockImplementationOnce(
      async () => {
        clearPromise = scheduler.clearLocalStateForAccountChange();
        return null;
      },
    );
    await scheduler.hydrateAndResume();
    await clearPromise;
    await scheduler.waitForIdle();

    // dispose 後の各メソッドはすべて安全に no-op であること
    const disposedScheduler = harness.createScheduler();
    // savePendingCoverRestore 中に dispose
    vi.spyOn(
      harness.metaRepo,
      "savePendingCoverRestore",
    ).mockImplementationOnce(async (state) => {
      disposedScheduler.dispose();
      return state;
    });
    await disposedScheduler.schedulePostMetaRestore({
      includeSecretBucket: false,
    });
    disposedScheduler.notifyCoversChanged();
    disposedScheduler.startManualUpload();
    disposedScheduler.startManualRestore();
    await disposedScheduler.schedulePostMetaRestore({
      includeSecretBucket: false,
    });
    await disposedScheduler.hydrateAndResume();
  });

  it("実行中プリエンプション・タイマー競合・abort再送出・復元優先比較の全分岐・b1未キャッシュ時OFF切替を網羅すること (AC-BK-18, AC-BK-19, AC-BK-20, AC-BK-21, AC-BK-24)", async () => {
    const v1 = makeVolume({
      id: "vol-1",
      volumeNumber: 1,
      driveFileId: "df-1",
      coverBlob: makeBlob(180, 1),
    });
    const v2 = makeVolume({
      id: "vol-2",
      volumeNumber: 2,
      driveFileId: "df-2",
      coverBlob: makeBlob(180, 2),
    });
    const v3 = makeVolume({
      id: "vol-3",
      volumeNumber: 3,
      driveFileId: "df-3",
      coverBlob: makeBlob(180, 3),
    });
    await seedBasicLibrary([v1, v2, v3], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });

    const scheduler = harness.createScheduler();

    // 1. 実行中アップロードへの重複 startManualUpload (no-op)、startManualRestore プリエンプション、assertJobActive 中断、resetForTest/dispose 中断
    const origList = harness.client.listCoverFiles.bind(harness.client);
    let releaseUpload!: () => void;
    let enteredList!: () => void;
    const waitList = new Promise<void>((resolve) => {
      enteredList = resolve;
    });
    vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
      async (opts, sig) => {
        enteredList();
        await new Promise<void>((resolve) => {
          releaseUpload = resolve;
          sig?.addEventListener("abort", () => resolve(), { once: true });
        });
        // abort 済みでも正常返却して assertJobActive の throw 経路を踏む
        return origList(opts);
      },
    );
    scheduler.startManualUpload();
    await waitList;
    // ここで activeJobKind === "uploading" & mode === "manual" 確立済み
    scheduler.startManualUpload(); // manual 重複 → no-op
    // 進行中アップロード中に notifyCoversChanged → タイマーがジョブ実行中に発火し pendingRescheduleAfterJob=true
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    // 実行中アップロードを startManualRestore でプリエンプト（さらに storage-maintenance で直後ブロック）
    let releasePreempt!: () => void;
    const waitPreempt = new Promise<void>((resolve) => {
      releasePreempt = resolve;
    });
    scheduler.startManualRestore();
    scheduler.pause("storage-maintenance");
    releaseUpload();
    releasePreempt();
    await waitPreempt;
    await scheduler.waitForIdle();
    scheduler.resume("storage-maintenance");
    vi.restoreAllMocks();

    // 2. 進行中アップロードを schedulePostMetaRestore がプリエンプトし、待機中に dispose される経路
    const sDisposeMid = harness.createScheduler();
    let entered2!: () => void;
    const wait2 = new Promise<void>((resolve) => {
      entered2 = resolve;
    });
    vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
      async (_opts, sig) => {
        entered2();
        await new Promise<void>((resolve) => {
          sig?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new DOMException("Aborted", "AbortError");
      },
    );
    sDisposeMid.startManualUpload();
    await wait2;
    const postPromise = sDisposeMid.schedulePostMetaRestore({
      includeSecretBucket: false,
    });
    sDisposeMid.dispose();
    await postPromise;
    vi.restoreAllMocks();

    // 3. 進行中アップロード中に resetForTest() ＆ dispose()、および paused 中の notifyCoversChanged
    const sReset = harness.createScheduler();
    let entered3!: () => void;
    const wait3 = new Promise<void>((resolve) => {
      entered3 = resolve;
    });
    vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
      async (_opts, sig) => {
        entered3();
        await new Promise<void>((resolve) => {
          sig?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new DOMException("Aborted", "AbortError");
      },
    );
    sReset.startManualUpload();
    await wait3;
    await sReset.resetForTest();
    sReset.pause("offline");
    sReset.notifyCoversChanged(); // pause 中の early return
    await sReset.cancelActiveOperation(); // 非 restoring かつ pendingRestore なしの cancel
    sReset.resume("offline");
    vi.restoreAllMocks();

    // 4. deleting 実行中の pause → notifyCoversChanged → resume（pendingRescheduleAfterJob=true → finalizeJob(null) で再予約）＆ deleting 中の schedulePostMetaRestore
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    const origDelete = harness.client.deleteCoverFile.bind(harness.client);
    let enteredDel!: () => void;
    const waitDel = new Promise<void>((resolve) => {
      enteredDel = resolve;
    });
    let releaseDel!: () => void;
    vi.spyOn(harness.client, "deleteCoverFile").mockImplementationOnce(
      async (fileId, sig) => {
        enteredDel();
        await new Promise<void>((resolve) => {
          releaseDel = resolve;
        });
        return origDelete(fileId, sig);
      },
    );
    const delPromise = scheduler.deleteAllCloudCovers({
      disableAutoUpload: false,
    });
    await waitDel;
    scheduler.pause("offline");
    scheduler.notifyCoversChanged();
    scheduler.resume("offline"); // deleting 実行中なので pendingRescheduleAfterJob=true
    releaseDel();
    await delPromise;
    // finalizeJob(null) が batchCoalesceMs で自動アップロードを再予約し、最小間隔経過後に送信完了することを確認
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    await advanceClock(COVER_BACKUP_MIN_INTERVAL_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getStoredCoverFiles().length).toBeGreaterThan(0);

    // 4b. deleting 実行中の schedulePostMetaRestore（phase を paused にせず pendingRestore だけ永続化）
    let enteredDel2!: () => void;
    const waitDel2 = new Promise<void>((resolve) => {
      enteredDel2 = resolve;
    });
    let releaseDel2!: () => void;
    vi.spyOn(harness.client, "deleteCoverFile").mockImplementationOnce(
      async (fileId, sig) => {
        enteredDel2();
        await new Promise<void>((resolve) => {
          releaseDel2 = resolve;
        });
        return origDelete(fileId, sig);
      },
    );
    const delPromise2 = scheduler.deleteAllCloudCovers({
      disableAutoUpload: false,
    });
    await waitDel2;
    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    releaseDel2();
    await delPromise2;
    // 直後の cancelActiveOperation で pendingRestore のみ保持状態からキャンセル
    await scheduler.cancelActiveOperation();
    vi.restoreAllMocks();

    // 5. hydrateAndResume が manual source の pendingRestore を非 paused 状態でそのまま再開すること
    await harness.db.volumes.update("vol-1", {
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 100,
      source: "manual",
    });
    await scheduler.hydrateAndResume();
    await scheduler.waitForIdle();
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();

    // 6. scheduleUploadTimer コールバック発火時点で pendingRestoreState が立っている場合の早期 return
    await harness.db.volumes.update("vol-1", {
      coverBlob: null,
      coverStatus: "pending",
    });
    scheduler.notifyCoversChanged();
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 200,
      source: "meta-restore",
    });
    let enteredHydrateList!: () => void;
    const waitHydrateList = new Promise<void>((resolve) => {
      enteredHydrateList = resolve;
    });
    let releaseHydrateList!: () => void;
    vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
      async () => {
        enteredHydrateList();
        await new Promise<void>((resolve) => {
          releaseHydrateList = resolve;
        });
        return [];
      },
    );
    await scheduler.hydrateAndResume();
    await waitHydrateList;
    // 予約済みの 2s アップロードタイマーが pendingRestoreState !== null 下で発火し安全に早期 return すること
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    releaseHydrateList();
    await scheduler.waitForIdle();
    vi.restoreAllMocks();

    // 7. 復元優先比較の全分岐（other の後に rep 登場、同 createdAt で packId 昇順両分岐、異 createdAt、manifest 同 updatedAt の fileId 降順両分岐）
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    const v4 = makeVolume({
      id: "vol-4",
      driveFileId: "df-4",
      volumeNumber: 4,
      rawFileName: "04.zip",
      coverBlob: null,
      coverStatus: "pending",
    });
    const v5 = makeVolume({
      id: "vol-5",
      driveFileId: "df-5",
      volumeNumber: 5,
      rawFileName: "05.zip",
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.db.volumes.bulkPut([v4, v5]);
    await harness.db.volumes.toCollection().modify({
      coverBlob: null,
      coverStatus: "pending",
    });
    const packOtherB = await buildCoverPack({
      packId: "pack-b-other",
      tier: "other",
      createdAt: 50,
      entries: [{ coverKey: buildCoverKey(v2), bytes: makeBytes(120, 2) }],
    });
    const packOtherA = await buildCoverPack({
      packId: "pack-a-other",
      tier: "other",
      createdAt: 50,
      entries: [{ coverKey: buildCoverKey(v3), bytes: makeBytes(120, 3) }],
    });
    const packOtherC = await buildCoverPack({
      packId: "pack-c-other",
      tier: "other",
      createdAt: 50,
      entries: [{ coverKey: buildCoverKey(v4), bytes: makeBytes(120, 4) }],
    });
    const packOtherOld = await buildCoverPack({
      packId: "pack-d-other",
      tier: "other",
      createdAt: 10,
      entries: [{ coverKey: buildCoverKey(v5), bytes: makeBytes(120, 5) }],
    });
    const packRepLateId = await buildCoverPack({
      packId: "pack-z-rep",
      tier: "rep",
      createdAt: 100,
      entries: [{ coverKey: buildCoverKey(v1), bytes: makeBytes(120, 1) }],
    });
    for (const [fid, built] of [
      ["fp-o-b", packOtherB],
      ["fp-o-a", packOtherA],
      ["fp-o-c", packOtherC],
      ["fp-o-old", packOtherOld],
      ["fp-z-rep", packRepLateId],
    ] as const) {
      harness.client.seedCoverFile(
        {
          type: "cover-pack",
          fileId: fid,
          name: buildCoverPackFileName("b0", built.tier, built.packId),
          schemaVersion: 1,
          bucket: "b0",
          tier: built.tier,
          packId: built.packId,
          createdAt: built.createdAt,
          byteSize: built.byteSize,
          entryCount: 1,
          sha256: built.sha256,
        },
        built.bytes,
      );
    }
    const encM = await encodeCoverManifest(
      {
        format: "ex-libris-cover-manifest",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 900,
        packs: [
          {
            packId: packOtherB.packId,
            fileId: "fp-o-b",
            tier: "other",
            byteSize: packOtherB.byteSize,
            totalEntryCount: 1,
            sha256: packOtherB.sha256,
            createdAt: 50,
          },
          {
            packId: packOtherA.packId,
            fileId: "fp-o-a",
            tier: "other",
            byteSize: packOtherA.byteSize,
            totalEntryCount: 1,
            sha256: packOtherA.sha256,
            createdAt: 50,
          },
          {
            packId: packOtherC.packId,
            fileId: "fp-o-c",
            tier: "other",
            byteSize: packOtherC.byteSize,
            totalEntryCount: 1,
            sha256: packOtherC.sha256,
            createdAt: 50,
          },
          {
            packId: packOtherOld.packId,
            fileId: "fp-o-old",
            tier: "other",
            byteSize: packOtherOld.byteSize,
            totalEntryCount: 1,
            sha256: packOtherOld.sha256,
            createdAt: 10,
          },
          {
            packId: packRepLateId.packId,
            fileId: "fp-z-rep",
            tier: "rep",
            byteSize: packRepLateId.byteSize,
            totalEntryCount: 1,
            sha256: packRepLateId.sha256,
            createdAt: 100,
          },
        ],
        entries: [
          ...packOtherB.entries.map((e) => ({
            ...e,
            packId: packOtherB.packId,
          })),
          ...packOtherA.entries.map((e) => ({
            ...e,
            packId: packOtherA.packId,
          })),
          ...packOtherC.entries.map((e) => ({
            ...e,
            packId: packOtherC.packId,
          })),
          ...packOtherOld.entries.map((e) => ({
            ...e,
            packId: packOtherOld.packId,
          })),
          ...packRepLateId.entries.map((e) => ({
            ...e,
            packId: packRepLateId.packId,
          })),
        ],
      },
      { idSeed: "prio0001" },
    );
    // 同じ updatedAt で fileId が m → z → a の 3 件を投入し compareManifestFilesDesc の両分岐を通す
    for (const manifestFileId of ["m-same-m", "m-same-z", "m-same-a"]) {
      harness.client.seedCoverFile(
        {
          type: "cover-manifest",
          fileId: manifestFileId,
          name: encM.fileName,
          schemaVersion: 1,
          bucket: "b0",
          updatedAt: 900,
          byteSize: encM.gzipBytes.byteLength,
          entryCount: encM.entryCount,
          packCount: encM.packCount,
          totalPackBytes: encM.totalPackBytes,
          contentHash: encM.contentHash,
        },
        encM.gzipBytes,
      );
    }
    const restoredOrder: string[] = [];
    const origDl = harness.client.downloadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, opts, sig) => {
        if (fileId.startsWith("fp-")) {
          restoredOrder.push(fileId);
        }
        return origDl(fileId, opts, sig);
      },
    );
    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    await scheduler.waitForIdle();
    // rep (pack-z-rep) → createdAt=10 (pack-d-other) → createdAt=50 packId 昇順 (a → b → c)
    expect(restoredOrder).toEqual([
      "fp-z-rep",
      "fp-o-old",
      "fp-o-a",
      "fp-o-b",
      "fp-o-c",
    ]);
    // 比較関数の厳密弱順序（< / > / === 0）を直接検証
    const manifestA = {
      type: "cover-manifest" as const,
      fileId: "m-same-a",
      name: encM.fileName,
      schemaVersion: 1,
      bucket: "b0" as const,
      updatedAt: 900,
      byteSize: encM.gzipBytes.byteLength,
      entryCount: encM.entryCount,
      packCount: encM.packCount,
      totalPackBytes: encM.totalPackBytes,
      contentHash: encM.contentHash,
    };
    const manifestZ = { ...manifestA, fileId: "m-same-z" };
    expect(compareManifestFilesDesc(manifestZ, manifestA)).toBe(-1);
    expect(compareManifestFilesDesc(manifestA, manifestZ)).toBe(1);
    expect(compareManifestFilesDesc(manifestA, manifestA)).toBe(0);
    expect(
      compareRestorePackPriority(
        { tier: "other", createdAt: 50, packId: "pack-a" },
        0,
        { tier: "other", createdAt: 50, packId: "pack-b" },
        0,
      ),
    ).toBe(-1);
    expect(
      compareRestorePackPriority(
        { tier: "other", createdAt: 50, packId: "pack-b" },
        0,
        { tier: "other", createdAt: 50, packId: "pack-a" },
        0,
      ),
    ).toBe(1);
    expect(
      compareRestorePackPriority(
        { tier: "other", createdAt: 50, packId: "pack-a" },
        0,
        { tier: "other", createdAt: 50, packId: "pack-a" },
        0,
      ),
    ).toBe(0);
    vi.restoreAllMocks();

    // パック DL 時の非スキップエラー（RATE_LIMITED）および manifest DL 時の非スキップエラー（UNSUPPORTED_SCHEMA during upload）
    await harness.db.volumes.update("vol-1", {
      coverBlob: null,
      coverStatus: "pending",
    });
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, opts, sig) => {
        if (fileId === "fp-z-rep") {
          throw new CloudBackupError("RATE_LIMITED", "429");
        }
        return origDl(fileId, opts, sig);
      },
    );
    scheduler.startManualRestore();
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("RATE_LIMITED");
    await scheduler.cancelActiveOperation();
    vi.restoreAllMocks();

    // upload 時の manifest DL で UNSUPPORTED_SCHEMA がそのままエラー伝播すること
    await harness.metaRepo.clearAllForAccountChange();
    vi.spyOn(harness.client, "downloadCoverFile").mockRejectedValueOnce(
      new CloudBackupError("UNSUPPORTED_SCHEMA", "future"),
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(scheduler.getSnapshot().phase).toBe("error");
    expect(scheduler.getSnapshot().errorCode).toBe("UNSUPPORTED_SCHEMA");
    vi.restoreAllMocks();

    // 8. deleteFilesBestEffort / collectCompactionEntries の AbortError 再送出経路
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.update("vol-1", {
      coverBlob: makeBlob(180, 1),
      coverStatus: "ready",
    });
    vi.spyOn(harness.client, "deleteCoverFile").mockImplementationOnce(
      async () => {
        scheduler.pause("reader");
        throw new DOMException("Aborted", "AbortError");
      },
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    scheduler.resume("reader");
    vi.restoreAllMocks();

    // collectCompactionEntries 中の AbortError 再送出
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.clear();
    const vAbortDeg = makeVolume({
      id: "vol-abort-deg",
      driveFileId: "df-abort-deg",
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.db.volumes.put(vAbortDeg);
    const degPackAbort = await buildCoverPack({
      packId: "degabort0001",
      tier: "other",
      createdAt: 10,
      entries: [
        { coverKey: buildCoverKey(vAbortDeg), bytes: makeBytes(120, 7) },
        { coverKey: "dead-x|size:1|auto|0", bytes: makeBytes(120, 8) },
        { coverKey: "dead-y|size:1|auto|0", bytes: makeBytes(120, 9) },
      ],
    });
    harness.client.seedCoverFile(
      {
        type: "cover-pack",
        fileId: "fp-abort-deg",
        name: buildCoverPackFileName("b0", "other", degPackAbort.packId),
        schemaVersion: 1,
        bucket: "b0",
        tier: "other",
        packId: degPackAbort.packId,
        createdAt: 10,
        byteSize: degPackAbort.byteSize,
        entryCount: 3,
        sha256: degPackAbort.sha256,
      },
      degPackAbort.bytes,
    );
    const encAbortM = await encodeCoverManifest(
      {
        format: "ex-libris-cover-manifest",
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 50,
        packs: [
          {
            packId: degPackAbort.packId,
            fileId: "fp-abort-deg",
            tier: "other",
            byteSize: degPackAbort.byteSize,
            totalEntryCount: 3,
            sha256: degPackAbort.sha256,
            createdAt: 10,
          },
        ],
        entries: degPackAbort.entries.map((e) => ({
          ...e,
          packId: degPackAbort.packId,
        })),
      },
      { idSeed: "abtm0001" },
    );
    harness.client.seedCoverFile(
      {
        type: "cover-manifest",
        fileId: "fm-abort-deg",
        name: encAbortM.fileName,
        schemaVersion: 1,
        bucket: "b0",
        updatedAt: 50,
        byteSize: encAbortM.gzipBytes.byteLength,
        entryCount: encAbortM.entryCount,
        packCount: encAbortM.packCount,
        totalPackBytes: encAbortM.totalPackBytes,
        contentHash: encAbortM.contentHash,
      },
      encAbortM.gzipBytes,
    );
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, opts, sig) => {
        if (fileId === "fp-abort-deg") {
          scheduler.pause("offline");
          throw new DOMException("Aborted", "AbortError");
        }
        return origDl(fileId, opts, sig);
      },
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    scheduler.resume("offline");
    vi.restoreAllMocks();

    // 9. 単一エントリ上限 (>2MiB) のみの巻がある場合に selected.length === 0 で安全終了すること
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.clear();
    await harness.db.volumes.put(
      makeVolume({
        id: "vol-only-oversized",
        driveFileId: "df-only-oversized",
        coverBlob: new Blob([new Uint8Array(2_097_153)], {
          type: "image/webp",
        }),
      }),
    );
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    expect(harness.client.getStoredCoverFiles()).toHaveLength(0);

    // 10. b1 キャッシュ未保持・prevIncludeSecret===true から includeSecretWings=false への切替パージ
    await harness.db.volumes.clear();
    await harness.db.volumes.put(
      makeVolume({
        id: "vol-b0-only",
        driveFileId: "df-b0-only",
        coverBlob: makeBlob(120, 1),
      }),
    );
    await harness.settingsRepo.setIncludeSecretWings(true);
    scheduler.startManualUpload();
    await scheduler.waitForIdle();
    await harness.settingsRepo.setIncludeSecretWings(false);
    const listSpy = vi.spyOn(harness.client, "listCoverFiles");
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    expect(listSpy).toHaveBeenCalledWith(
      { bucket: "b1" },
      expect.any(AbortSignal),
    );
  });

  it("連続抽出(167ms間隔)中にnotifyCoversChangedが2sタイマーを飢餓させず並走送信を起動し、0 RTTスキップ中の並行変更も取りこぼさないこと (AC-BK-18)", async () => {
    const initialVols = Array.from({ length: 12 }, (_, idx) =>
      makeVolume({
        id: `vol-stream-${idx + 1}`,
        volumeNumber: idx + 1,
        driveFileId: `df-stream-${idx + 1}`,
        coverBlob: idx < 5 ? makeBlob(180, idx + 1) : null,
        coverStatus: idx < 5 ? "ready" : "pending",
      }),
    );
    await seedBasicLibrary(initialVols, {
      series: [makeSeries({ representativeVolumeId: "vol-stream-1" })],
    });
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "running",
      totalCount: 100,
      readyCount: 5,
      pendingCount: 95,
    });

    const scheduler = harness.createScheduler({
      batchMinCount: 5,
      batchTargetBytes: 10_000_000,
    });

    // 167ms 間隔（約 6 冊/秒）で連続通知し続けても初回通知から 2,000ms でタイマーが発火すること
    scheduler.notifyCoversChanged();
    for (let tick = 1; tick <= 12; tick += 1) {
      await advanceClock(167);
      if (tick <= 7) {
        await harness.db.volumes.update(`vol-stream-${5 + tick}`, {
          coverBlob: makeBlob(180, 5 + tick),
          coverStatus: "ready",
        });
      }
      scheduler.notifyCoversChanged();
    }
    await scheduler.waitForIdle();

    // 抽出継続中(running)のまま 2s コアレス並走アップロードが発火済みであること
    expect(
      harness.client.getCoverCallCounts().uploadCoverFile,
    ).toBeGreaterThanOrEqual(2);
    expect(
      harness.client.getStoredCoverFiles({ bucket: "b0", type: "cover-pack" })
        .length,
    ).toBeGreaterThanOrEqual(1);

    // 長い 10s 端数デバウンスタイマー稼働中に追加通知で閾値到達した場合は 2s へ短縮発火すること
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "idle",
      pendingCount: 0,
    });
    await advanceClock(COVER_BACKUP_MIN_INTERVAL_MS);
    await scheduler.waitForIdle();
    await harness.db.volumes.put(
      makeVolume({
        id: "vol-short-1",
        volumeNumber: 20,
        driveFileId: "df-short-1",
        coverBlob: makeBlob(180, 20),
      }),
    );
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    // ここでは 1 冊のみなので 8s 残余デバウンスタイマーが予約中
    const uploadsBeforeShorten =
      harness.client.getCoverCallCounts().uploadCoverFile;
    // 残り 4 冊を追加して閾値(5冊)到達＋再通知 → 残り 8s を待たず 2s で発火
    for (let i = 2; i <= 5; i += 1) {
      await harness.db.volumes.put(
        makeVolume({
          id: `vol-short-${i}`,
          volumeNumber: 20 + i,
          driveFileId: `df-short-${i}`,
          coverBlob: makeBlob(180, 20 + i),
        }),
      );
    }
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts().uploadCoverFile).toBeGreaterThan(
      uploadsBeforeShorten,
    );

    // 0 RTT 差分スキップ走査後（getLocalManifestCache 中）に notifyCoversChanged が並行到着した場合、pendingRescheduleAfterJob=true で次変更を取りこぼさないこと
    const origGetLocalCache = harness.metaRepo.getLocalManifestCache.bind(
      harness.metaRepo,
    );
    let injectedConcurrentChange = false;
    vi.spyOn(harness.metaRepo, "getLocalManifestCache").mockImplementationOnce(
      async () => {
        const res = await origGetLocalCache();
        if (!injectedConcurrentChange) {
          injectedConcurrentChange = true;
          await harness.db.volumes.put(
            makeVolume({
              id: "vol-concurrent-after-0rtt",
              volumeNumber: 99,
              driveFileId: "df-concurrent-after-0rtt",
              coverBlob: makeBlob(180, 99),
            }),
          );
          scheduler.notifyCoversChanged();
        }
        return res;
      },
    );
    const uploadsBefore0Rtt =
      harness.client.getCoverCallCounts().uploadCoverFile;
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    // 並行到着した変更の再予約が 10s デバウンス＋15m 最小間隔後に確実にアップロードされること
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await scheduler.waitForIdle();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await scheduler.waitForIdle();
    await advanceClock(COVER_BACKUP_MIN_INTERVAL_MS);
    await scheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts().uploadCoverFile).toBeGreaterThan(
      uploadsBefore0Rtt,
    );
    const finalCache = await harness.metaRepo.getLocalManifestCache();
    expect(
      finalCache?.buckets.b0?.entries.some((e) =>
        e.coverKey.includes("df-concurrent-after-0rtt"),
      ),
    ).toBe(true);
  });

  it("startManualUpload/startManualRestore遷移とdeleteAllCloudCovers・cancelActiveOperation・clearLocalStateForAccountChange・IndexedDB例外の競合を安全直列化すること (AC-BK-21, AC-BK-22, AC-BK-23)", async () => {
    const v1 = makeVolume({
      id: "vol-1",
      driveFileId: "df-1",
      coverBlob: makeBlob(180, 1),
    });
    await seedBasicLibrary([v1], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });
    const scheduler = harness.createScheduler();
    scheduler.startManualUpload();
    await scheduler.waitForIdle();

    // 1. startManualRestore の getSettings() 待機中に deleteAllCloudCovers が割り込んだ場合、削除が遷移収束を待機し復元が二重起動しないこと
    const origGetSettings = harness.settingsRepo.getSettings.bind(
      harness.settingsRepo,
    );
    let enteredGetSettings!: () => void;
    const waitGetSettings = new Promise<void>((resolve) => {
      enteredGetSettings = resolve;
    });
    let releaseGetSettings!: () => void;
    vi.spyOn(harness.settingsRepo, "getSettings").mockImplementationOnce(
      async () => {
        enteredGetSettings();
        await new Promise<void>((resolve) => {
          releaseGetSettings = resolve;
        });
        return origGetSettings();
      },
    );
    scheduler.startManualRestore();
    await waitGetSettings;
    const deletePromise = scheduler.deleteAllCloudCovers({
      disableAutoUpload: false,
    });
    releaseGetSettings();
    const deleteRes = await deletePromise;
    await scheduler.waitForIdle();
    expect(deleteRes.deletedFiles).toBe(2);
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(scheduler.getSnapshot().phase).toBe("idle");
    vi.restoreAllMocks();

    // 2. startManualRestore の savePendingCoverRestore() 待機中に cancelActiveOperation / clearLocalStateForAccountChange が呼ばれても再書込み・復元暴発しないこと
    const origSavePending = harness.metaRepo.savePendingCoverRestore.bind(
      harness.metaRepo,
    );
    for (const interruptKind of ["cancel", "account-change"] as const) {
      let enteredSave!: () => void;
      const waitSave = new Promise<void>((resolve) => {
        enteredSave = resolve;
      });
      let releaseSave!: () => void;
      vi.spyOn(
        harness.metaRepo,
        "savePendingCoverRestore",
      ).mockImplementationOnce(async (input) => {
        enteredSave();
        await new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
        return origSavePending(input);
      });
      scheduler.startManualRestore();
      await waitSave;
      const interruptPromise =
        interruptKind === "cancel"
          ? scheduler.cancelActiveOperation()
          : scheduler.clearLocalStateForAccountChange();
      releaseSave();
      await interruptPromise;
      await scheduler.waitForIdle();
      expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
      expect(scheduler.getSnapshot().pendingRestore).toBe(false);
      expect(scheduler.getSnapshot().phase).toBe("idle");
      vi.restoreAllMocks();
    }

    // 3. startManualUpload が進行中 auto upload を preempt 中に deleteAllCloudCovers が割り込んだ場合、manual upload が起動しないこと
    let enteredAutoList!: () => void;
    const waitAutoList = new Promise<void>((resolve) => {
      enteredAutoList = resolve;
    });
    let releaseAutoList!: () => void;
    vi.spyOn(harness.client, "listCoverFiles").mockImplementationOnce(
      async (_opts, sig) => {
        enteredAutoList();
        await new Promise<void>((resolve) => {
          releaseAutoList = resolve;
          sig?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new DOMException("Aborted", "AbortError");
      },
    );
    scheduler.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await waitAutoList;
    scheduler.startManualUpload();
    const deleteDuringPreempt = scheduler.deleteAllCloudCovers({
      disableAutoUpload: false,
    });
    releaseAutoList();
    await deleteDuringPreempt;
    await scheduler.waitForIdle();
    expect(harness.client.getStoredCoverFiles()).toHaveLength(0);
    vi.restoreAllMocks();

    // 4. enqueueTransition 内で getSettings() が IndexedDB 例外で reject しても unhandledRejection にならず error 状態へ収束すること
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      vi.spyOn(harness.settingsRepo, "getSettings").mockRejectedValueOnce(
        new Error("idb settings failed"),
      );
      scheduler.startManualRestore();
      await scheduler.waitForIdle();
      expect(unhandled).toHaveLength(0);
      expect(scheduler.getSnapshot().phase).toBe("error");
      expect(scheduler.getSnapshot().errorCode).toBe("NETWORK_ERROR");

      // 制御エポック変更後の遷移 reject は現在スナップショットを error 上書きしないこと
      let enteredReject!: () => void;
      const waitReject = new Promise<void>((resolve) => {
        enteredReject = resolve;
      });
      let rejectSettings!: (err: Error) => void;
      vi.spyOn(harness.settingsRepo, "getSettings").mockImplementationOnce(
        () => {
          enteredReject();
          return new Promise((_, reject) => {
            rejectSettings = reject;
          });
        },
      );
      scheduler.startManualRestore();
      await waitReject;
      const cancelPromise = scheduler.cancelActiveOperation();
      rejectSettings(new Error("stale idb error"));
      await cancelPromise;
      await scheduler.waitForIdle();
      expect(unhandled).toHaveLength(0);
      expect(scheduler.getSnapshot().phase).toBe("idle");
    } finally {
      process.off("unhandledRejection", onUnhandled);
      vi.restoreAllMocks();
    }

    // 5. executeDeleteAllCloudCovers が遷移待機中に dispose() された場合は即時中断し削除 API を呼ばないこと
    const sDisposeDel = harness.createScheduler();
    let enteredSaveDispose!: () => void;
    const waitSaveDispose = new Promise<void>((resolve) => {
      enteredSaveDispose = resolve;
    });
    let releaseSaveDispose!: () => void;
    vi.spyOn(
      harness.metaRepo,
      "savePendingCoverRestore",
    ).mockImplementationOnce(async (input) => {
      enteredSaveDispose();
      await new Promise<void>((resolve) => {
        releaseSaveDispose = resolve;
      });
      return origSavePending(input);
    });
    const listSpy = vi.spyOn(harness.client, "listCoverFiles");
    sDisposeDel.startManualRestore();
    await waitSaveDispose;
    const delDisposedPromise = sDisposeDel.deleteAllCloudCovers({
      disableAutoUpload: false,
    });
    sDisposeDel.dispose();
    releaseSaveDispose();
    expect(await delDisposedPromise).toEqual({ deletedFiles: 0 });
    expect(listSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("段階復元の一時プリエンプション(offline/reader)中はcover-restoreポーズを維持し、認証喪失・エラー・削除・アカウント切替・完了時のみsyncQueue先行で確実に解放すること (AC-COV-13, AC-BK-21)", async () => {
    const v1 = makeVolume({
      id: "vol-1",
      volumeNumber: 1,
      driveFileId: "df-1",
      coverBlob: makeBlob(220, 1),
    });
    const v2 = makeVolume({
      id: "vol-2",
      volumeNumber: 2,
      driveFileId: "df-2",
      coverBlob: makeBlob(220, 2),
    });
    await seedBasicLibrary([v1, v2], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });

    const scheduler = harness.createScheduler();
    scheduler.startManualUpload();
    await scheduler.waitForIdle();

    // 1. 段階復元中に pause("offline") が発火しても "cover-restore" ポーズは維持され、resume("offline") で完走後に初めて解放されること
    await harness.db.volumes.toCollection().modify({
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    const origDl = harness.client.downloadCoverFile.bind(harness.client);
    let packHits = 0;
    vi.spyOn(harness.client, "downloadCoverFile").mockImplementation(
      async (fileId, opts, sig) => {
        if (fileId.startsWith("mock-cover-pack")) {
          packHits += 1;
          if (packHits === 2) {
            scheduler.pause("offline");
          }
        }
        return origDl(fileId, opts, sig);
      },
    );
    harness.extraction.pause.mockClear();
    harness.extraction.resume.mockClear();
    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    await scheduler.waitForIdle();

    expect(harness.extraction.pause).toHaveBeenCalledWith("cover-restore");
    expect(harness.extraction.resume).not.toHaveBeenCalledWith("cover-restore");
    expect(scheduler.getSnapshot().phase).toBe("paused");
    expect(scheduler.getSnapshot().pendingRestore).toBe(true);

    // オンライン復帰で残りパック復元完了 → syncQueue → resume("cover-restore")
    vi.restoreAllMocks();
    const order: string[] = [];
    harness.extraction.syncQueue.mockImplementationOnce(async () => {
      order.push("syncQueue");
    });
    harness.extraction.resume.mockImplementationOnce((reason: string) => {
      order.push(`resume:${reason}`);
    });
    scheduler.resume("offline");
    await scheduler.waitForIdle();
    expect(order).toEqual(["syncQueue", "resume:cover-restore"]);
    expect((await harness.db.volumes.get("vol-2"))?.coverStatus).toBe("ready");

    // 2. pause("offline") で保留中に pause("unauthenticated") が来た場合は即座に "cover-restore" が解放されること
    await harness.db.volumes.toCollection().modify({
      coverBlob: null,
      coverStatus: "pending",
    });
    scheduler.pause("offline");
    await scheduler.schedulePostMetaRestore({ includeSecretBucket: false });
    harness.extraction.resume.mockClear();
    scheduler.pause("unauthenticated");
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");
    scheduler.resume("unauthenticated");
    scheduler.resume("offline");
    await scheduler.waitForIdle();

    // 3. hydrateAndResume() がオフライン停止中に pendingRestore を検出した場合は "cover-restore" ポーズを先行確保すること
    await harness.db.volumes.toCollection().modify({
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 50_000,
      source: "meta-restore",
    });
    const offlineBoot = harness.createScheduler();
    offlineBoot.pause("offline");
    harness.extraction.pause.mockClear();
    harness.extraction.resume.mockClear();
    await offlineBoot.hydrateAndResume();
    expect(harness.extraction.pause).toHaveBeenCalledWith("cover-restore");
    expect(harness.extraction.resume).not.toHaveBeenCalledWith("cover-restore");

    // 4. deleteAllCloudCovers() が holdingCoverRestorePause 解放前に syncQueue() を先行実行すること
    const delOrder: string[] = [];
    harness.extraction.syncQueue.mockImplementationOnce(async () => {
      delOrder.push("syncQueue");
    });
    harness.extraction.resume.mockImplementationOnce((reason: string) => {
      delOrder.push(`resume:${reason}`);
    });
    await offlineBoot.deleteAllCloudCovers({ disableAutoUpload: false });
    expect(delOrder).toEqual(["syncQueue", "resume:cover-restore"]);

    // 5. clearLocalStateForAccountChange() も holdingCoverRestorePause 解放前に syncQueue() を先行実行すること
    await offlineBoot.schedulePostMetaRestore({ includeSecretBucket: false });
    const accOrder: string[] = [];
    harness.extraction.syncQueue.mockImplementationOnce(async () => {
      accOrder.push("syncQueue");
    });
    harness.extraction.resume.mockImplementationOnce((reason: string) => {
      accOrder.push(`resume:${reason}`);
    });
    await offlineBoot.clearLocalStateForAccountChange();
    expect(accOrder).toEqual(["syncQueue", "resume:cover-restore"]);
  });

  it("P2/P3是正: マニフェスト送信直後abort時のキャッシュ確定・b0+b1合算GC上限2・includeSecretWings=false初回スロットリング維持・hydrateアカウント不一致抑止を保証すること (AC-BK-18, AC-BK-19, AC-BK-20, AC-BK-22)", async () => {
    // 1. [P2 #5] uploadCoverFile(cover-manifest) 成功直後に pause("reader") が発火してもローカルキャッシュを確定し、復帰後に重複アップロードしないこと
    const v1 = makeVolume({
      id: "vol-1",
      volumeNumber: 1,
      driveFileId: "df-1",
      coverBlob: makeBlob(200, 1),
    });
    await seedBasicLibrary([v1], {
      series: [makeSeries({ representativeVolumeId: "vol-1" })],
    });
    const sManifestAbort = harness.createScheduler();
    const origUpload = harness.client.uploadCoverFile.bind(harness.client);
    vi.spyOn(harness.client, "uploadCoverFile").mockImplementation(
      async (input, sig) => {
        const res = await origUpload(input, sig);
        if (input.type === "cover-manifest") {
          sManifestAbort.pause("reader");
        }
        return res;
      },
    );
    sManifestAbort.startManualUpload();
    await sManifestAbort.waitForIdle();
    vi.restoreAllMocks();

    // pause("reader") で中断されたがローカルマニフェストキャッシュと syncedCoverCount は確定済み
    const cacheAfterAbort = await harness.metaRepo.getLocalManifestCache();
    expect(cacheAfterAbort?.buckets.b0?.entries).toHaveLength(1);
    expect(sManifestAbort.getSnapshot().syncedCoverCount).toBe(1);

    // 復帰後に自動同期が走っても 0 RTT 差分スキップで重複アップロードが発生しないこと
    const uploadCountBeforeResume =
      harness.client.getCoverCallCounts().uploadCoverFile;
    sManifestAbort.resume("reader");
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await sManifestAbort.waitForIdle();
    expect(harness.client.getCoverCallCounts().uploadCoverFile).toBe(
      uploadCountBeforeResume,
    );

    // アカウント切替(accountEpoch変化)が uploadCoverFile(cover-manifest) 中に起きた場合はキャッシュを書き込まず中断すること
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    const sEpochRace = harness.createScheduler();
    let accSwitchPromise: Promise<void> = Promise.resolve();
    vi.spyOn(harness.client, "uploadCoverFile").mockImplementation(
      async (input, sig) => {
        const res = await origUpload(input, sig);
        if (input.type === "cover-manifest") {
          accSwitchPromise = sEpochRace.clearLocalStateForAccountChange();
        }
        return res;
      },
    );
    sEpochRace.startManualUpload();
    await sEpochRace.waitForIdle();
    await accSwitchPromise;
    expect(await harness.metaRepo.getLocalManifestCache()).toBeNull();
    vi.restoreAllMocks();

    // recordCoverBackupSuccess 待機中のアカウント切替(accountEpoch変化)でもスナップショット上書きせず中断すること
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    const sRecordRace = harness.createScheduler();
    let accSwitchRecordPromise: Promise<void> = Promise.resolve();
    const origRecordSuccess =
      harness.settingsRepo.recordCoverBackupSuccess.bind(harness.settingsRepo);
    vi.spyOn(
      harness.settingsRepo,
      "recordCoverBackupSuccess",
    ).mockImplementationOnce(async (input) => {
      const updated = await origRecordSuccess(input);
      accSwitchRecordPromise = sRecordRace.clearLocalStateForAccountChange();
      return updated;
    });
    sRecordRace.startManualUpload();
    await sRecordRace.waitForIdle();
    await accSwitchRecordPromise;
    expect(sRecordRace.getSnapshot().syncedCoverCount).toBe(0);
    vi.restoreAllMocks();

    // 2. [P2 #6] Stage 2 自動 GC 上限 2 パックが b0 と b1 全体で共有され、1 同期で最大 2 パック超過しないこと
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.clear();
    await harness.db.driveSyncRoots.clear();
    await harness.db.series.clear();
    const rootNorm = makeRoot({ folderId: "root-normal", isSecret: 0 });
    const rootSec = makeRoot({ folderId: "root-secret", isSecret: 1 });
    await harness.db.driveSyncRoots.bulkPut([rootNorm, rootSec]);
    await harness.db.series.bulkPut([
      makeSeries({ id: "series-norm", representativeVolumeId: "vn-1" }),
      makeSeries({ id: "series-sec", representativeVolumeId: "vs-1" }),
    ]);
    const vn1 = makeVolume({
      id: "vn-1",
      seriesId: "series-norm",
      rootFolderId: "root-normal",
      driveFileId: "df-gc-n1",
      coverBlob: makeBlob(200, 1),
    });
    const vn2 = makeVolume({
      id: "vn-2",
      seriesId: "series-norm",
      rootFolderId: "root-normal",
      volumeNumber: 2,
      driveFileId: "df-gc-n2",
      coverBlob: makeBlob(200, 2),
    });
    const vs1 = makeVolume({
      id: "vs-1",
      seriesId: "series-sec",
      rootFolderId: "root-secret",
      driveFileId: "df-gc-s1",
      coverBlob: makeBlob(200, 3),
    });
    const vs2 = makeVolume({
      id: "vs-2",
      seriesId: "series-sec",
      rootFolderId: "root-secret",
      volumeNumber: 2,
      driveFileId: "df-gc-s2",
      coverBlob: makeBlob(200, 4),
    });
    await harness.db.volumes.bulkPut([vn1, vn2, vs1, vs2]);

    const seedDegradedBucket = async (
      bucket: "b0" | "b1",
      vols: readonly [VolumeRecord, VolumeRecord],
    ): Promise<void> => {
      const packs = [];
      const entries = [];
      for (let i = 0; i < vols.length; i += 1) {
        const vol = vols[i]!;
        const built = await buildCoverPack({
          packId: `${bucket}deg000${i + 1}`,
          tier: "other",
          createdAt: 100 + i,
          entries: [
            { coverKey: buildCoverKey(vol), bytes: makeBytes(200, i + 10) },
            {
              coverKey: `dead-${bucket}-${i}-a|size:1|auto|0`,
              bytes: makeBytes(200, 20),
            },
            {
              coverKey: `dead-${bucket}-${i}-b|size:1|auto|0`,
              bytes: makeBytes(200, 21),
            },
          ],
        });
        const fileId = `fp-${bucket}-deg-${i + 1}`;
        harness.client.seedCoverFile(
          {
            type: "cover-pack",
            fileId,
            name: buildCoverPackFileName(bucket, "other", built.packId),
            schemaVersion: 1,
            bucket,
            tier: "other",
            packId: built.packId,
            createdAt: built.createdAt,
            byteSize: built.byteSize,
            entryCount: 3,
            sha256: built.sha256,
          },
          built.bytes,
        );
        packs.push({
          packId: built.packId,
          fileId,
          tier: "other" as const,
          byteSize: built.byteSize,
          totalEntryCount: 3,
          sha256: built.sha256,
          createdAt: built.createdAt,
        });
        entries.push(
          ...built.entries.map((e) => ({ ...e, packId: built.packId })),
        );
      }
      const enc = await encodeCoverManifest(
        {
          format: "ex-libris-cover-manifest",
          schemaVersion: 1,
          bucket,
          updatedAt: 500,
          packs,
          entries,
        },
        { idSeed: `${bucket}m00001` },
      );
      harness.client.seedCoverFile(
        {
          type: "cover-manifest",
          fileId: `fm-${bucket}-deg`,
          name: enc.fileName,
          schemaVersion: 1,
          bucket,
          updatedAt: 500,
          byteSize: enc.gzipBytes.byteLength,
          entryCount: enc.entryCount,
          packCount: enc.packCount,
          totalPackBytes: enc.totalPackBytes,
          contentHash: enc.contentHash,
        },
        enc.gzipBytes,
      );
    };
    await seedDegradedBucket("b0", [vn1, vn2]);
    await seedDegradedBucket("b1", [vs1, vs2]);

    await harness.settingsRepo.setIncludeSecretWings(true);
    const sGcCap = harness.createScheduler();
    const loggerBeforeGc = harness.logger.getEntries().length;
    sGcCap.startManualUpload();
    await sGcCap.waitForIdle();
    const gcLogEntry = harness.logger
      .getEntries()
      .slice(loggerBeforeGc)
      .find((e) => e.message === "Cover backup completed");
    // b0 2 パック＋b1 2 パック＝計 4 劣化パック存在しても 1 同期の compactedPacks は上限 2 に制限されること
    expect(gcLogEntry?.detail).toContain("compactedPacks=2");

    // 3. [P2 #7] includeSecretWings=false && localCache=null で抽出中抑止・10s デバウンスがバイパスされず、また b0 空の連続通知でも b1 list が反復発火しないこと
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.settingsRepo.clearLastCoverBackupSuccess();
    await harness.settingsRepo.setIncludeSecretWings(false);
    await harness.db.volumes.clear();
    await harness.db.volumes.put(
      makeVolume({
        id: "vn-single",
        seriesId: "series-norm",
        rootFolderId: "root-normal",
        driveFileId: "df-single-throttle",
        coverBlob: makeBlob(180, 5),
      }),
    );
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "running",
      totalCount: 50,
      readyCount: 1,
      pendingCount: 49,
    });
    const sThrottle = harness.createScheduler();
    const listBeforeThrottle =
      harness.client.getCoverCallCounts().listCoverFiles;
    sThrottle.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await sThrottle.waitForIdle();
    // 抽出中かつ 1 冊のみ（閾値未満）なので通信 0 回
    expect(harness.client.getCoverCallCounts().listCoverFiles).toBe(
      listBeforeThrottle,
    );

    // 抽出停止直後も 10s 端数デバウンス満了までは通信 0 回
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "idle",
      pendingCount: 0,
    });
    sThrottle.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await sThrottle.waitForIdle();
    expect(harness.client.getCoverCallCounts().listCoverFiles).toBe(
      listBeforeThrottle,
    );

    // 残り 8s（計 10s）経過で初回送信＋初回 b1 確認が 1 回だけ走る
    await advanceClock(
      COVER_BACKUP_REMAINDER_DEBOUNCE_MS - COVER_BACKUP_BATCH_COALESCE_MS,
    );
    await sThrottle.waitForIdle();
    expect(harness.client.getStoredCoverFiles({ bucket: "b0" }).length).toBe(2);

    // b0 に ready 巻 0 冊のまま localCache=null の状態で notifyCoversChanged を繰り返しても初回確認後の b1 list は反復しないこと
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.settingsRepo.clearLastCoverBackupSuccess();
    await harness.db.volumes.update("vn-single", {
      coverBlob: null,
      coverStatus: "pending",
    });
    const sEmptyB0 = harness.createScheduler();
    const b1ListSpy = vi.spyOn(harness.client, "listCoverFiles");
    sEmptyB0.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await sEmptyB0.waitForIdle();
    const b1CallsFirst = b1ListSpy.mock.calls.filter(
      ([opts]) => opts?.bucket === "b1",
    ).length;
    expect(b1CallsFirst).toBe(1);

    sEmptyB0.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await sEmptyB0.waitForIdle();
    const b1CallsSecond = b1ListSpy.mock.calls.filter(
      ([opts]) => opts?.bucket === "b1",
    ).length;
    expect(b1CallsSecond).toBe(1);
    vi.restoreAllMocks();

    // 緊急 b1 パージ(ON→OFF)が抽出稼働中に発火した場合、b1 パージのみ即時実行し b0 の端数 1 冊は抽出中スロットリングを維持すること
    harness.client.reset();
    await harness.metaRepo.clearAllForAccountChange();
    await harness.db.volumes.clear();
    await harness.db.volumes.bulkPut([
      makeVolume({
        id: "vn-urgent-1",
        seriesId: "series-norm",
        rootFolderId: "root-normal",
        driveFileId: "df-urgent-n1",
        coverBlob: makeBlob(180, 11),
      }),
      makeVolume({
        id: "vs-urgent-1",
        seriesId: "series-sec",
        rootFolderId: "root-secret",
        driveFileId: "df-urgent-s1",
        coverBlob: makeBlob(180, 12),
      }),
    ]);
    await harness.settingsRepo.setIncludeSecretWings(true);
    const sUrgent = harness.createScheduler();
    sUrgent.startManualUpload();
    await sUrgent.waitForIdle();
    expect(harness.client.getStoredCoverFiles({ bucket: "b1" }).length).toBe(2);

    // 抽出稼働中に新しい b0 端数巻 1 冊を追加し includeSecretWings を OFF へ切替
    await harness.db.volumes.put(
      makeVolume({
        id: "vn-urgent-2",
        seriesId: "series-norm",
        rootFolderId: "root-normal",
        volumeNumber: 2,
        driveFileId: "df-urgent-n2",
        coverBlob: makeBlob(180, 13),
      }),
    );
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "running",
      totalCount: 20,
      readyCount: 2,
      pendingCount: 18,
    });
    await harness.settingsRepo.setIncludeSecretWings(false);
    sUrgent.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await sUrgent.waitForIdle();
    // b1 は即時パージ済みだが、b0 の新規端数 1 冊は抽出中なのでまだ送信されていないこと
    expect(harness.client.getStoredCoverFiles({ bucket: "b1" })).toHaveLength(
      0,
    );
    const urgentCache = await harness.metaRepo.getLocalManifestCache();
    expect(urgentCache?.buckets.b0?.entries).toHaveLength(1);
    expect(
      urgentCache?.buckets.b0?.entries.some((e) =>
        e.coverKey.includes("df-urgent-n2"),
      ),
    ).toBe(false);

    // 抽出非稼働かつ 15m 最小間隔内の緊急 b1 パージ(ON→OFF)時は b1 パージを即時実行し、未退避 b0 端数 1 冊は 15m 後に自動送信予約されること
    harness.extraction.snapshot = makeExtractionSnapshot({
      phase: "idle",
      pendingCount: 0,
    });
    await harness.settingsRepo.setIncludeSecretWings(true);
    sUrgent.startManualUpload();
    await sUrgent.waitForIdle();
    expect(harness.client.getStoredCoverFiles({ bucket: "b1" }).length).toBe(2);
    await harness.db.volumes.put(
      makeVolume({
        id: "vn-urgent-3",
        seriesId: "series-norm",
        rootFolderId: "root-normal",
        volumeNumber: 3,
        driveFileId: "df-urgent-n3",
        coverBlob: makeBlob(180, 14),
      }),
    );
    await harness.settingsRepo.setIncludeSecretWings(false);
    sUrgent.notifyCoversChanged();
    await advanceClock(COVER_BACKUP_BATCH_COALESCE_MS);
    await sUrgent.waitForIdle();
    // b1 は即時パージ済みだが、新規 b0 端数は 10s デバウンス＋15m 最小間隔でまだ送信されていない
    expect(harness.client.getStoredCoverFiles({ bucket: "b1" })).toHaveLength(
      0,
    );
    const cacheRightAfterUrgent =
      await harness.metaRepo.getLocalManifestCache();
    expect(
      cacheRightAfterUrgent?.buckets.b0?.entries.some((e) =>
        e.coverKey.includes("df-urgent-n3"),
      ),
    ).toBe(false);
    // 予約されたトレーリングタイマー（10s デバウンス + 15m 最小間隔）経過後に新規 b0 端数が自動送信されること
    await advanceClock(COVER_BACKUP_REMAINDER_DEBOUNCE_MS);
    await sUrgent.waitForIdle();
    await advanceClock(COVER_BACKUP_MIN_INTERVAL_MS);
    await sUrgent.waitForIdle();
    const cacheAfterTrailing = await harness.metaRepo.getLocalManifestCache();
    expect(
      cacheAfterTrailing?.buckets.b0?.entries.some((e) =>
        e.coverKey.includes("df-urgent-n3"),
      ),
    ).toBe(true);

    // 4. [P3 #1] hydrateAndResume() がアカウント不一致キャッシュ検出時に旧アカウントの lastCoverBackup* 表示と pendingRestore 自動再開を抑止すること
    await harness.metaRepo.saveLocalManifestCache({
      accountKey: "old-account@example.com",
      buckets: {},
    });
    await harness.settingsRepo.recordCoverBackupSuccess({
      lastCoverBackupAt: 99_999,
      lastCoverBackupCount: 42,
      lastCoverBackupBytes: 88_888,
    });
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 99_999,
      source: "meta-restore",
    });
    const sMismatch = harness.createScheduler();
    await sMismatch.hydrateAndResume();
    await sMismatch.waitForIdle();
    expect(await harness.metaRepo.getLocalManifestCache()).toBeNull();
    expect(sMismatch.getSnapshot()).toMatchObject({
      syncedCoverCount: 0,
      syncedTotalBytes: 0,
      lastSuccessAt: null,
      pendingRestore: false,
    });

    // clearLocalManifestCache() 待機中に accountEpoch が変化しても安全早期リターンすること
    await harness.metaRepo.saveLocalManifestCache({
      accountKey: "old-account@example.com",
      buckets: {},
    });
    let clearMidPromise: Promise<void> = Promise.resolve();
    const origClearLocal = harness.metaRepo.clearLocalManifestCache.bind(
      harness.metaRepo,
    );
    vi.spyOn(
      harness.metaRepo,
      "clearLocalManifestCache",
    ).mockImplementationOnce(async () => {
      await origClearLocal();
      clearMidPromise = sMismatch.clearLocalStateForAccountChange();
    });
    await sMismatch.hydrateAndResume();
    await clearMidPromise;
    await sMismatch.waitForIdle();
    vi.restoreAllMocks();
  });

  it("起動時 storageHealth.phase === 'initializing' の間は pendingRestore で cover-restore 一時停止を先行確保しつつ復元を保留し、ready 遷移後の再 hydrateAndResume で自動開始すること (AC-BK-22)", async () => {
    const v1 = makeVolume({
      id: "vol-init-1",
      driveFileId: "df-init-1",
      coverBlob: makeBlob(200, 1),
      coverStatus: "ready",
    });
    await harness.db.driveSyncRoots.put(makeRoot());
    await harness.db.series.put(makeSeries());
    await harness.db.volumes.put(v1);

    // 1. 事前にクラウドへ 1 パック保存しておく
    const uploader = harness.createScheduler();
    uploader.startManualUpload();
    await uploader.waitForIdle();
    expect(harness.client.getStoredCoverFiles()).toHaveLength(2);

    // 2. ローカル表紙を pending に戻し、pendingCoverRestore を永続化
    await harness.db.volumes.update("vol-init-1", {
      coverBlob: null,
      coverStatus: "pending",
    });
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 50_000,
      source: "meta-restore",
    });

    // 3. storageHealth.phase === "initializing" 下で hydrateAndResume() ->
    //    STORAGE_UNHEALTHY 誤スキップせず cover-restore を先行確保し、offline 解除時も早計起動しない
    harness.storageHealth = makeStorageHealth({ phase: "initializing" });
    harness.extraction.pause.mockClear();
    harness.extraction.resume.mockClear();
    harness.logger.clear();

    const bootScheduler = harness.createScheduler();
    bootScheduler.pause("offline");
    await bootScheduler.hydrateAndResume();
    expect(bootScheduler.getSnapshot().pendingRestore).toBe(true);
    expect(harness.extraction.pause).toHaveBeenCalledWith("cover-restore");
    expect(harness.extraction.resume).not.toHaveBeenCalledWith("cover-restore");

    // initializing 中に offline 解除されても STORAGE_UNHEALTHY で落ちず cover-restore を維持すること
    bootScheduler.resume("offline");
    await bootScheduler.waitForIdle();
    expect(harness.extraction.resume).not.toHaveBeenCalledWith("cover-restore");
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail?.includes("STORAGE_UNHEALTHY")),
    ).toBe(false);

    // unauthenticated / missing-scope 停止中に initializing で hydrate しても cover-restore は確保しないこと
    const unauthBoot = harness.createScheduler();
    unauthBoot.pause("unauthenticated");
    harness.extraction.pause.mockClear();
    await unauthBoot.hydrateAndResume();
    expect(harness.extraction.pause).not.toHaveBeenCalledWith("cover-restore");

    const missingScopeBoot = harness.createScheduler();
    missingScopeBoot.pause("missing-scope");
    harness.extraction.pause.mockClear();
    await missingScopeBoot.hydrateAndResume();
    expect(harness.extraction.pause).not.toHaveBeenCalledWith("cover-restore");

    // 4. storageHealth.phase === "ready" 到達後の再 hydrateAndResume() で自動復元が完走すること
    harness.storageHealth = makeStorageHealth({
      phase: "ready",
      healthKind: "healthy",
    });
    await bootScheduler.hydrateAndResume();
    await bootScheduler.waitForIdle();
    expect((await harness.db.volumes.get("vol-init-1"))?.coverStatus).toBe(
      "ready",
    );
    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(harness.extraction.resume).toHaveBeenCalledWith("cover-restore");
  });

  it("R1-01: clearPendingRestore()がoffline停止中・通常オンライン中・進行中復元/アップロード中・dispose境界で未完了復元とholdingCoverRestorePauseを原子整合すること (AC-BK-21, AC-BK-25)", async () => {
    await harness.db.driveSyncRoots.put(makeRoot({ folderId: "r-clear" }));
    await harness.db.series.put(makeSeries({ id: "s-clear" }));
    const vReady = makeVolume({
      id: "vol-clear-1",
      seriesId: "s-clear",
      rootFolderId: "r-clear",
      parentFolderId: "r-clear",
      driveFileId: "df-clear-1",
      coverStatus: "ready",
      coverBlob: makeBlob(140, 1),
    });
    await harness.db.volumes.put(vReady);

    // 事前アップロードしてクラウドにパックを作成しておく
    const uploader = harness.createScheduler();
    uploader.startManualUpload();
    await uploader.waitForIdle();
    expect(harness.client.getStoredCoverFiles().length).toBeGreaterThanOrEqual(
      2,
    );
    await harness.db.volumes.update("vol-clear-1", {
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });

    // 1. offline 停止中の未完了復元に対するキャッシュクリア手順:
    //    pause("storage-maintenance") -> waitForIdle() -> clearPendingRestore() -> resume("storage-maintenance")
    await harness.metaRepo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: harness.currentTime,
      source: "meta-restore",
    });
    const offlineEvents: string[] = [];
    harness.extraction.pause.mockImplementation((reason: string) => {
      offlineEvents.push(`extract:pause:${reason}`);
    });
    harness.extraction.resume.mockImplementation((reason: string) => {
      offlineEvents.push(`extract:resume:${reason}`);
    });
    harness.extraction.syncQueue.mockImplementation(async () => {
      offlineEvents.push("extract:syncQueue");
    });

    const offlineScheduler = harness.createScheduler();
    offlineScheduler.pause("offline");
    await offlineScheduler.hydrateAndResume();
    expect(offlineScheduler.getSnapshot().pendingRestore).toBe(true);
    expect(offlineScheduler.getSnapshot().phase).toBe("paused");
    expect(offlineEvents).toEqual(["extract:pause:cover-restore"]);

    offlineEvents.length = 0;
    harness.logger.clear();
    offlineScheduler.pause("storage-maintenance");
    await offlineScheduler.waitForIdle();
    await offlineScheduler.clearPendingRestore();
    offlineScheduler.resume("storage-maintenance");

    expect(await harness.metaRepo.getPendingCoverRestore()).toBeNull();
    expect(offlineScheduler.getSnapshot().pendingRestore).toBe(false);
    expect(offlineScheduler.getSnapshot().phase).toBe("idle");
    expect(offlineEvents).toEqual([
      "extract:syncQueue",
      "extract:resume:cover-restore",
    ]);
    // ユーザー手動スキップログ（reason=user-skipped）を汚染しないこと
    expect(
      harness.logger
        .getEntries()
        .some((e) => e.detail?.includes("reason=user-skipped")),
    ).toBe(false);
    // クラウド上の表紙パックは一切削除されないこと
    expect(harness.client.getStoredCoverFiles().length).toBeGreaterThanOrEqual(
      2,
    );

    // offline 解除後に後続 startManualRestore() を実行すると、再び pause("cover-restore") が取得されて完走すること
    offlineEvents.length = 0;
    offlineScheduler.resume("offline");
    offlineScheduler.startManualRestore();
    await offlineScheduler.waitForIdle();
    expect(offlineEvents[0]).toBe("extract:pause:cover-restore");
    expect(offlineEvents).toContain("extract:resume:cover-restore");
    expect((await harness.db.volumes.get("vol-clear-1"))?.coverStatus).toBe(
      "ready",
    );

    // 2. オンライン時: schedulePostMetaRestore -> pause("storage-maintenance") -> clearPendingRestore() -> resume("storage-maintenance")
    //    resume 時に不要な startRestoreJob が発火しないこと、および hasPendingAutoUpload を維持すること
    await harness.db.volumes.update("vol-clear-1", {
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });
    const onlineScheduler = harness.createScheduler();
    onlineScheduler.pause("storage-maintenance");
    await onlineScheduler.schedulePostMetaRestore({
      includeSecretBucket: false,
    });
    expect(onlineScheduler.getSnapshot().pendingRestore).toBe(true);

    const listBefore = harness.client.getCoverCallCounts().listCoverFiles;
    await onlineScheduler.clearPendingRestore();
    onlineScheduler.resume("storage-maintenance");
    await onlineScheduler.waitForIdle();
    expect(harness.client.getCoverCallCounts().listCoverFiles).toBe(listBefore);
    expect(onlineScheduler.getSnapshot().pendingRestore).toBe(false);
    expect(onlineScheduler.getSnapshot().phase).toBe("idle");

    // hasPendingAutoUpload が立っている offline 状態で clearPendingRestore() しても phase="paused" を維持し、hasPendingAutoUpload を消さないこと
    const autoPendingScheduler = harness.createScheduler();
    autoPendingScheduler.pause("offline");
    autoPendingScheduler.notifyCoversChanged();
    await autoPendingScheduler.schedulePostMetaRestore({
      includeSecretBucket: false,
    });
    await autoPendingScheduler.clearPendingRestore();
    expect(autoPendingScheduler.getSnapshot().pendingRestore).toBe(false);
    expect(autoPendingScheduler.getSnapshot().phase).toBe("paused");

    // 3. 進行中アップロード中は uploading フェーズを上書きしないこと、dispose 前後境界
    let resolveUploadGate!: () => void;
    const uploadGate = new Promise<void>((resolve) => {
      resolveUploadGate = resolve;
    });
    const originalListCoverFiles = harness.client.listCoverFiles.bind(
      harness.client,
    );
    let blockNextUploadList = true;
    vi.spyOn(harness.client, "listCoverFiles").mockImplementation(
      async (opts, signal) => {
        if (blockNextUploadList) {
          blockNextUploadList = false;
          await uploadGate;
        }
        return originalListCoverFiles(opts, signal);
      },
    );
    await harness.db.volumes.update("vol-clear-1", {
      coverStatus: "ready",
      coverBlob: makeBlob(140, 2),
      coverUpdatedAt: harness.currentTime,
    });
    const activeUploadScheduler = harness.createScheduler();
    activeUploadScheduler.startManualUpload();
    await vi.waitFor(() => {
      expect(activeUploadScheduler.getSnapshot().phase).toBe("uploading");
    });
    await activeUploadScheduler.clearPendingRestore();
    expect(activeUploadScheduler.getSnapshot().phase).toBe("uploading");
    resolveUploadGate();
    await activeUploadScheduler.waitForIdle();

    // dispose 済み・clearPendingCoverRestore 待機中 dispose でも例外なく終了すること
    let resolveClearDeferred!: () => void;
    const clearDeferred = new Promise<void>((resolve) => {
      resolveClearDeferred = resolve;
    });
    const clearSpy = vi
      .spyOn(harness.metaRepo, "clearPendingCoverRestore")
      .mockImplementationOnce(() => clearDeferred);
    const disposeMidScheduler = harness.createScheduler();
    const midPromise = disposeMidScheduler.clearPendingRestore();
    disposeMidScheduler.dispose();
    resolveClearDeferred();
    await midPromise;
    await disposeMidScheduler.clearPendingRestore();
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });
});
