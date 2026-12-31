import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { db, resetTestDb } from "../../storage/db";
import { DexieDriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import { DexieSeriesRepository } from "../../storage/repositories/seriesRepository";
import { DexieVolumesRepository } from "../../storage/repositories/volumesRepository";
import type {
  DriveSyncRootRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  METADATA_ENRICHMENT_NETWORK_BACKOFF_STEPS_MS,
  MetadataEnrichmentSchedulerCore,
  NoopMetadataEnrichmentScheduler,
  defaultAbortableSleep,
  type MetadataEnrichmentSchedulerDeps,
} from "./MetadataEnrichmentSchedulerCore";
import { MetadataRequestController } from "./metadataRequestController";
import type {
  MetadataBlockingCooldownSummary,
  MetadataCandidate,
  MetadataEnrichmentProgressSnapshot,
  MetadataEnrichmentSeriesUpdateEvent,
  MetadataProviderClient,
  MetadataProviderId,
} from "./types";

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "root-on",
    folderName: "商業コミック",
    displayName: null,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "s-1",
    title: "ダンジョン飯",
    titleReading: "だんじょん飯",
    authors: ["九井諒子"],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: ["ダンジョン飯"],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
    ...overrides,
  };
}

function makeVolume(overrides: Partial<VolumeRecord> = {}): VolumeRecord {
  return {
    id: "v-1",
    seriesId: "s-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "ダンジョン飯 第01巻.cbz",
    driveFileId: "df-1",
    parentFolderId: "root-on",
    rootFolderId: "root-on",
    fileSize: 1_024,
    md5Checksum: "md5-1",
    driveModifiedTime: 1_000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

function makeCandidate(
  overrides: Partial<MetadataCandidate> = {},
): MetadataCandidate {
  return {
    provider: "ndl",
    externalId: "ndl-1",
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "KADOKAWA",
    label: "ハルタコミックス",
    tags: [],
    synopsis: null,
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    isbn: null,
    ...overrides,
  };
}

function makeClient(
  providerId: MetadataProviderId,
  impl: MetadataProviderClient["search"] = async () => [],
): MetadataProviderClient {
  return {
    providerId,
    search: vi.fn(impl),
  };
}

async function waitForSnapshot(
  scheduler: MetadataEnrichmentSchedulerCore,
  predicate: (snapshot: MetadataEnrichmentProgressSnapshot) => boolean = (s) =>
    s.phase === "idle",
): Promise<MetadataEnrichmentProgressSnapshot> {
  const current = scheduler.getSnapshot();
  if (predicate(current)) {
    return current;
  }
  return new Promise((resolve) => {
    const unsubscribe = scheduler.subscribeProgress((snap) => {
      if (predicate(snap)) {
        unsubscribe();
        resolve(snap);
      }
    });
  });
}

function createScheduler(
  overrides: Partial<MetadataEnrichmentSchedulerDeps> = {},
) {
  const logger = createDiagnosticLogger(50);
  const driveSyncRootsRepo = new DexieDriveSyncRootsRepository(db);
  const seriesRepo = new DexieSeriesRepository(db);
  const volumesRepo = new DexieVolumesRepository(db);
  const ndlClient = makeClient("ndl");
  const anilistClient = makeClient("anilist");
  const googleBooksClient = makeClient("google-books");

  const scheduler = new MetadataEnrichmentSchedulerCore({
    driveSyncRootsRepo,
    seriesRepo,
    volumesRepo,
    ndlClient,
    anilistClient,
    googleBooksClient,
    logger,
    sleep: async () => undefined,
    ...overrides,
  });

  return {
    scheduler,
    logger,
    driveSyncRootsRepo,
    seriesRepo,
    volumesRepo,
    ndlClient,
    anilistClient,
    googleBooksClient,
  };
}

describe("MetadataEnrichmentSchedulerCore", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await resetTestDb();
  });

  it("書誌連携ONルート所属の未ロックpendingのみ補完し、OFFルート・ロック済み・ゴミ箱を除外し排他4分類を集計すること (AC-MD-12)", async () => {
    await db.driveSyncRoots.bulkPut([
      makeRoot({ folderId: "root-on", enabled: 1, metadataFetchEnabled: 1 }),
      makeRoot({ folderId: "root-off", enabled: 1, metadataFetchEnabled: 0 }),
      makeRoot({
        folderId: "root-disabled",
        enabled: 0,
        metadataFetchEnabled: 1,
      }),
    ]);

    await db.series.bulkPut([
      makeSeries({
        id: "s-pending-on",
        title: "ダンジョン飯",
        metadataStatus: "pending",
        metadataLocked: false,
        addedAt: 100,
        updatedAt: 1_111,
      }),
      makeSeries({
        id: "s-off-only",
        title: "CG画集",
        metadataStatus: "pending",
        metadataLocked: false,
        addedAt: 200,
        updatedAt: 2_222,
      }),
      makeSeries({
        id: "s-locked-not-found",
        title: "ロック済み作品",
        metadataStatus: "not_found",
        metadataLocked: true,
        addedAt: 300,
        updatedAt: 3_333,
      }),
      makeSeries({
        id: "s-resolved",
        title: "既解決作品",
        metadataStatus: "resolved",
        metadataLocked: false,
        addedAt: 400,
        updatedAt: 4_444,
      }),
      makeSeries({
        id: "s-not-found",
        title: "該当なし作品",
        metadataStatus: "not_found",
        metadataLocked: false,
        addedAt: 500,
        updatedAt: 5_555,
      }),
      makeSeries({
        id: "s-trashed-only",
        title: "ゴミ箱作品",
        metadataStatus: "pending",
        metadataLocked: false,
        addedAt: 600,
        updatedAt: 6_666,
      }),
    ]);

    await db.volumes.bulkPut([
      makeVolume({
        id: "v-1",
        seriesId: "s-pending-on",
        driveFileId: "df-1",
        rootFolderId: "root-on",
      }),
      makeVolume({
        id: "v-2",
        seriesId: "s-off-only",
        driveFileId: "df-2",
        rootFolderId: "root-off",
      }),
      makeVolume({
        id: "v-3",
        seriesId: "s-locked-not-found",
        driveFileId: "df-3",
        rootFolderId: "root-on",
      }),
      makeVolume({
        id: "v-4",
        seriesId: "s-resolved",
        driveFileId: "df-4",
        rootFolderId: "root-on",
      }),
      makeVolume({
        id: "v-5",
        seriesId: "s-not-found",
        driveFileId: "df-5",
        rootFolderId: "root-on",
      }),
      makeVolume({
        id: "v-6",
        seriesId: "s-trashed-only",
        driveFileId: "df-6",
        rootFolderId: "root-on",
        isTrashed: 1,
      }),
    ]);

    const ndlClient = makeClient("ndl", async (q) =>
      q.title === "ダンジョン飯"
        ? [
            makeCandidate({
              provider: "ndl",
              externalId: "ndl-dungeon",
              title: q.title,
              titleReading: "だんじょんめし",
              publisher: "KADOKAWA",
              label: "ハルタコミックス",
            }),
          ]
        : [],
    );
    const anilistClient = makeClient("anilist", async (q) =>
      q.title === "ダンジョン飯"
        ? [
            makeCandidate({
              provider: "anilist",
              externalId: "ani-dungeon",
              title: q.title,
              tags: ["ファンタジー"],
              publicationStatus: "completed",
              knownTotalVolumes: 14,
            }),
          ]
        : [],
    );
    // キーレス Google Books 429 (isRetryable: false) でも他 API 一致なら resolved 保存
    const googleBooksClient = makeClient("google-books", async () => {
      throw new MetadataHttpError("RATE_LIMITED", "共有枠429", {
        httpStatus: 429,
        isRetryable: false,
      });
    });

    const { scheduler, seriesRepo } = createScheduler({
      ndlClient,
      anilistClient,
      googleBooksClient,
    });

    const updates: MetadataEnrichmentSeriesUpdateEvent[] = [];
    const unsubUpdate = scheduler.subscribeSeriesUpdated((ev) => {
      updates.push(ev);
    });

    await scheduler.syncQueue();
    const idleSnap = await waitForSnapshot(scheduler);

    expect(idleSnap).toEqual({
      phase: "idle",
      totalCount: 4,
      resolvedCount: 2,
      pendingCount: 0,
      notFoundCount: 1,
      lockedCount: 1,
      activeSeriesId: null,
      pauseReasons: [],
    });

    // title と updatedAt は非汚染で 3 API 優先マージ結果が保存されていること
    const enriched = await seriesRepo.getById("s-pending-on");
    expect(enriched).toMatchObject({
      title: "ダンジョン飯",
      titleReading: "だんじょんめし",
      publisher: "KADOKAWA",
      label: "ハルタコミックス",
      tags: ["ファンタジー"],
      publicationStatus: "completed",
      knownTotalVolumes: 14,
      externalIds: { ndlId: "ndl-dungeon", anilistId: "ani-dungeon" },
      metadataStatus: "resolved",
      updatedAt: 1_111,
    });
    expect(updates).toHaveLength(1);
    expect(updates[0]?.series.id).toBe("s-pending-on");

    // OFF ルート所属シリーズは pending のまま照会スキップ
    expect(ndlClient.search).toHaveBeenCalledTimes(1);
    expect(await seriesRepo.getById("s-off-only")).toMatchObject({
      metadataStatus: "pending",
      updatedAt: 2_222,
    });

    // 後日 OFF ルートを ON に切り替えると自動でキュー対象となる
    await db.driveSyncRoots.update("root-off", { metadataFetchEnabled: 1 });
    await scheduler.syncQueue();
    const afterOnSnap = await waitForSnapshot(scheduler);
    expect(afterOnSnap.totalCount).toBe(5);
    expect(afterOnSnap.notFoundCount).toBe(2);
    expect(await seriesRepo.getById("s-off-only")).toMatchObject({
      metadataStatus: "not_found",
      updatedAt: 2_222,
    });

    unsubUpdate();
    scheduler.dispose();
  });

  it("キーレスGoogle Books 429単独や全API該当0件でnot_foundへ収束し、retryNotFoundMetadataでpending復帰＆再照会できること (AC-MD-13)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-1",
        title: "無名インディーズ作品",
        metadataStatus: "pending",
        updatedAt: 3_000,
      }),
    );
    await db.volumes.put(makeVolume({ seriesId: "s-1" }));

    let shouldMatch = false;
    const ndlClient = makeClient("ndl", async () =>
      shouldMatch
        ? [
            makeCandidate({
              provider: "ndl",
              externalId: "ndl-found",
              title: "無名インディーズ作品",
            }),
          ]
        : [],
    );
    const anilistClient = makeClient("anilist", async () => {
      // CLIENT_ERROR (404等) も一過性障害ではないため not_found へ収束
      throw new MetadataHttpError("CLIENT_ERROR", "not found", {
        httpStatus: 404,
        isRetryable: false,
      });
    });
    const googleBooksClient = makeClient("google-books", async () => {
      throw new MetadataHttpError("RATE_LIMITED", "keyless 429", {
        httpStatus: 429,
        isRetryable: false,
      });
    });

    const { scheduler, seriesRepo } = createScheduler({
      ndlClient,
      anilistClient,
      googleBooksClient,
    });

    await scheduler.syncQueue();
    const snap1 = await waitForSnapshot(scheduler);
    expect(snap1).toMatchObject({
      phase: "idle",
      totalCount: 1,
      notFoundCount: 1,
      pendingCount: 0,
    });
    expect(await seriesRepo.getById("s-1")).toMatchObject({
      metadataStatus: "not_found",
      updatedAt: 3_000,
    });

    // retryNotFoundMetadata で not_found -> pending 復帰＆再照会
    shouldMatch = true;
    const resetCount = await scheduler.retryNotFoundMetadata();
    expect(resetCount).toBe(1);
    const snap2 = await waitForSnapshot(scheduler);
    expect(snap2).toMatchObject({
      phase: "idle",
      totalCount: 1,
      resolvedCount: 1,
      notFoundCount: 0,
      pendingCount: 0,
    });

    scheduler.dispose();
  });

  it("一過性障害時にnot_foundで汚染せず指数バックオフ（1s→2s→4s、最大3回）で保護し、4回目失敗で一時停止後にsyncQueue/resumeで再開すること (AC-MD-13)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-1",
        title: "通信エラーテスト",
        metadataStatus: "pending",
        updatedAt: 4_000,
      }),
    );
    await db.volumes.put(makeVolume({ seriesId: "s-1" }));

    const sleepCalls: number[] = [];
    const phases: string[] = [];
    let attempt = 0;

    const ndlClient = makeClient("ndl", async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new MetadataHttpError("TIMEOUT", "timeout");
      }
      if (attempt === 2) {
        throw new MetadataHttpError("SERVER_ERROR", "503", { httpStatus: 503 });
      }
      if (attempt === 3) {
        throw new MetadataHttpError("RATE_LIMITED", "429 retryable", {
          httpStatus: 429,
          isRetryable: true,
        });
      }
      if (attempt === 4) {
        throw new Error("unexpected network down");
      }
      return [
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-ok",
          title: "通信エラーテスト",
        }),
      ];
    });

    const { scheduler, logger, seriesRepo } = createScheduler({
      ndlClient,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    const unsub = scheduler.subscribeProgress((s) => {
      phases.push(s.phase);
    });

    await scheduler.syncQueue();
    const suspendedSnap = await waitForSnapshot(scheduler);

    expect(sleepCalls).toEqual([1_000, 2_000, 4_000]);
    expect(phases).toContain("backoff");
    expect(suspendedSnap).toMatchObject({
      phase: "idle",
      pendingCount: 1,
      notFoundCount: 0,
    });
    expect(await seriesRepo.getById("s-1")).toMatchObject({
      metadataStatus: "pending",
      updatedAt: 4_000,
    });
    expect(logger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "metadata-enrichment",
        }),
      ]),
    );

    // syncQueue 再実行で再開し 5 回目で解決すること
    await scheduler.syncQueue();
    const recoveredSnap = await waitForSnapshot(scheduler);
    expect(recoveredSnap).toMatchObject({
      phase: "idle",
      resolvedCount: 1,
      pendingCount: 0,
    });

    unsub();
    scheduler.dispose();
  });

  it("pause(reader/drive-sync/test-harness)・実行中対象外化・resume・resetForTest・disposeでタイマーリークや未ハンドル拒否を残さないこと (AC-MD-14)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.bulkPut([
      makeSeries({ id: "s-1", title: "作品1", addedAt: 100 }),
      makeSeries({ id: "s-2", title: "作品2", addedAt: 200 }),
    ]);
    await db.volumes.bulkPut([
      makeVolume({ id: "v-1", seriesId: "s-1", driveFileId: "df-1" }),
      makeVolume({ id: "v-2", seriesId: "s-2", driveFileId: "df-2" }),
    ]);

    const firstSearchStarted = createDeferred<void>();
    const firstSearchGate = createDeferred<readonly MetadataCandidate[]>();
    let firstAborted = false;

    const ndlClient = makeClient("ndl", async (query) => {
      if (query.title === "作品1" && !firstAborted) {
        firstSearchStarted.resolve();
        return new Promise((resolve, reject) => {
          query.signal?.addEventListener("abort", () => {
            firstAborted = true;
            reject(new MetadataHttpError("ABORTED", "aborted"));
          });
          void firstSearchGate.promise.then(resolve, reject);
        });
      }
      return [
        makeCandidate({
          provider: "ndl",
          externalId: `ndl-${query.title}`,
          title: query.title,
        }),
      ];
    });

    const { scheduler, seriesRepo } = createScheduler({
      ndlClient,
      sleep: defaultAbortableSleep,
    });

    // 1. test-harness 一時停止中はキュー同期しても起動せず paused を維持
    scheduler.pause("test-harness");
    scheduler.pause("test-harness"); // 重複 pause は no-op
    await scheduler.syncQueue();
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      pendingCount: 2,
      pauseReasons: ["test-harness"],
    });
    expect(ndlClient.search).not.toHaveBeenCalled();

    // 存在しない理由の resume は no-op
    scheduler.resume("drive-sync");
    expect(scheduler.getSnapshot().phase).toBe("paused");

    // 2. resume すると s-1 の検索が開始される → reader 一時停止で即座に abort され DB は pending 維持
    scheduler.resume("test-harness");
    await firstSearchStarted.promise;

    scheduler.pause("reader");
    expect(firstAborted).toBe(true);
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      pauseReasons: ["reader"],
    });
    expect((await seriesRepo.getById("s-1"))?.metadataStatus).toBe("pending");

    // 3. drive-sync も重複付与し、reader 解除だけでは再開せず drive-sync も解除して完走すること
    scheduler.pause("drive-sync");
    scheduler.resume("reader");
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      pauseReasons: ["drive-sync"],
    });
    scheduler.pause("storage-maintenance");
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      pauseReasons: ["drive-sync", "storage-maintenance"],
    });
    scheduler.resume("storage-maintenance");
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      pauseReasons: ["drive-sync"],
    });
    scheduler.resume("drive-sync");

    await waitForSnapshot(
      scheduler,
      (s) => s.phase === "idle" && s.resolvedCount === 2,
    );

    // 4. バックオフ待機中に resetForTest() を呼んでもタイマーリークせず初期状態へ戻ること
    await db.series.put(
      makeSeries({
        id: "s-backoff",
        title: "バックオフ中断作品",
        addedAt: 300,
      }),
    );
    await db.volumes.put(
      makeVolume({ id: "v-3", seriesId: "s-backoff", driveFileId: "df-3" }),
    );
    const failOnceClient = makeClient("ndl", async () => {
      throw new MetadataHttpError("NETWORK_ERROR", "offline");
    });
    const backoffScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo,
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: failOnceClient,
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      sleep: defaultAbortableSleep,
    });

    await backoffScheduler.syncQueue();
    await waitForSnapshot(backoffScheduler, (s) => s.phase === "backoff");

    await backoffScheduler.resetForTest();
    expect(backoffScheduler.getSnapshot()).toEqual({
      phase: "idle",
      totalCount: 0,
      resolvedCount: 0,
      pendingCount: 0,
      notFoundCount: 0,
      lockedCount: 0,
      activeSeriesId: null,
      pauseReasons: [],
    });

    // 5. dispose 中・重複 dispose 時の安全ガード
    backoffScheduler.dispose();
    backoffScheduler.dispose();
    backoffScheduler.pause("reader");
    backoffScheduler.resume("reader");
    await expect(backoffScheduler.syncQueue()).resolves.toBeUndefined();
    await expect(backoffScheduler.retryNotFoundMetadata()).resolves.toBe(0);
    scheduler.dispose();
  });

  it("並列syncQueue再同期・実行中シリーズ対象外化・DB失敗・保存失敗・処理中ロック化を安全に捌くこと", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-1", title: "作品1" }));
    await db.volumes.put(makeVolume({ seriesId: "s-1" }));

    // 1. 実行中に別 syncQueue がシリーズを対象外化（ロック化）して進行中処理を中断すること
    const searchStarted = createDeferred<void>();
    const searchGate = createDeferred<readonly MetadataCandidate[]>();
    const ndlClient = makeClient("ndl", async (query) => {
      searchStarted.resolve();
      return new Promise((resolve, reject) => {
        query.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
        void searchGate.promise.then(resolve, reject);
      });
    });

    const { scheduler, logger } = createScheduler({ ndlClient });
    const sync1 = scheduler.syncQueue();
    await sync1;
    expect(scheduler.getSnapshot().totalCount).toBe(1);
    await searchStarted.promise;

    await db.series.update("s-1", { metadataLocked: true });
    // 2重 syncQueue 呼び出しによる再同期パスも同時に踏む
    const syncGate = createDeferred<readonly DriveSyncRootRecord[]>();
    const rootsRepoSpy = vi
      .spyOn(DexieDriveSyncRootsRepository.prototype, "listActive")
      .mockImplementationOnce(() => syncGate.promise);
    const syncA = scheduler.syncQueue();
    const syncB = scheduler.syncQueue();
    syncGate.resolve([makeRoot()]);
    await Promise.all([sync1, syncA, syncB]);
    rootsRepoSpy.mockRestore();

    const snap = await waitForSnapshot(scheduler);
    expect(snap).toMatchObject({
      phase: "idle",
      totalCount: 1,
      lockedCount: 1,
      pendingCount: 0,
    });
    scheduler.dispose();

    // 2. syncQueue / retryNotFoundMetadata の DB 例外・保存失敗・処理中削除・getById 失敗
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-err", title: "保存失敗作品" }));
    await db.volumes.put(makeVolume({ seriesId: "s-err" }));

    const failingDbRootsRepo = {
      listActive: vi.fn(async () => {
        throw new Error("roots failed");
      }),
    };
    const dbErrorScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: failingDbRootsRepo,
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl"),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      logger,
    });
    await dbErrorScheduler.syncQueue();
    expect(await dbErrorScheduler.retryNotFoundMetadata()).toBe(0);
    dbErrorScheduler.dispose();

    // 3. applyAutoEnrichedMetadata 失敗（resolved・not_found 双方）と null 返却（処理中ロック化）
    const saveFailSeries = makeSeries({ id: "s-err", title: "保存失敗作品" });
    const saveFailRepo = {
      getById: vi.fn(async () => saveFailSeries),
      listActive: vi.fn(async () => [saveFailSeries]),
      applyAutoEnrichedMetadata: vi
        .fn()
        .mockRejectedValueOnce("save-string-error")
        .mockResolvedValueOnce(null),
      resetNotFoundMetadataToPending: vi.fn(async () => 0),
    };
    const saveFailScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: saveFailRepo,
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", async () => [
        makeCandidate({ title: "保存失敗作品" }),
      ]),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      logger,
    });
    await saveFailScheduler.syncQueue();
    await waitForSnapshot(saveFailScheduler);
    expect(logger.getEntries().some((e) => e.level === "error")).toBe(true);

    // 2回目: null 返却（処理中にロックされた等）
    await saveFailScheduler.syncQueue();
    await waitForSnapshot(saveFailScheduler);
    expect(saveFailScheduler.getSnapshot().resolvedCount).toBe(0);
    saveFailScheduler.dispose();

    // not_found 側の保存失敗
    const notFoundSaveFailRepo = {
      getById: vi.fn(async () => saveFailSeries),
      listActive: vi.fn(async () => [saveFailSeries]),
      applyAutoEnrichedMetadata: vi
        .fn()
        .mockRejectedValueOnce(new Error("not_found save fail")),
      resetNotFoundMetadataToPending: vi.fn(async () => 0),
    };
    const notFoundSaveFailScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: notFoundSaveFailRepo,
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl"),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      logger,
    });
    await notFoundSaveFailScheduler.syncQueue();
    await waitForSnapshot(notFoundSaveFailScheduler);
    notFoundSaveFailScheduler.dispose();

    // 4. getById での非 Abort エラー・null 返却・プロバイダ単独 ABORTED
    const getFailRepo = {
      getById: vi
        .fn()
        .mockRejectedValueOnce(new Error("getById failed"))
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(saveFailSeries),
      listActive: vi.fn(async () => [saveFailSeries]),
      applyAutoEnrichedMetadata: vi.fn(async () => null),
      resetNotFoundMetadataToPending: vi.fn(async () => 0),
    };
    const getFailScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: getFailRepo,
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", async () => {
        throw new MetadataHttpError("ABORTED", "controller paused");
      }),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      logger,
    });
    await getFailScheduler.syncQueue();
    await waitForSnapshot(getFailScheduler);
    await getFailScheduler.syncQueue();
    await waitForSnapshot(getFailScheduler);
    await getFailScheduler.syncQueue();
    await waitForSnapshot(getFailScheduler);
    getFailScheduler.dispose();

    // 5. syncQueue 実行中の resetForTest / dispose、および保存処理中の dispose
    const syncHangGate = createDeferred<readonly DriveSyncRootRecord[]>();
    const syncHangScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: { listActive: vi.fn(() => syncHangGate.promise) },
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl"),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
    });
    const pendingSync = syncHangScheduler.syncQueue();
    const pendingReset = syncHangScheduler.resetForTest();
    syncHangGate.resolve([makeRoot()]);
    await Promise.all([pendingSync, pendingReset]);

    const syncDisposeGate = createDeferred<readonly DriveSyncRootRecord[]>();
    const syncDisposeScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: { listActive: vi.fn(() => syncDisposeGate.promise) },
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl"),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
    });
    const pendingSync2 = syncDisposeScheduler.syncQueue();
    syncDisposeScheduler.dispose();
    syncDisposeGate.resolve([makeRoot()]);
    await pendingSync2;

    const saveDisposeGate = createDeferred<SeriesRecord | null>();
    const saveDisposeStarted = createDeferred<void>();
    const saveDisposeScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: {
        getById: vi.fn(async () => saveFailSeries),
        listActive: vi.fn(async () => [saveFailSeries]),
        applyAutoEnrichedMetadata: vi.fn(() => {
          saveDisposeStarted.resolve();
          return saveDisposeGate.promise;
        }),
        resetNotFoundMetadataToPending: vi.fn(async () => 0),
      },
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl"),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
    });
    await saveDisposeScheduler.syncQueue();
    await saveDisposeStarted.promise;
    saveDisposeScheduler.dispose();
    saveDisposeGate.resolve(saveFailSeries);
    await Promise.resolve();
  });

  it("NoopMetadataEnrichmentSchedulerとdefaultAbortableSleepが安全に動作すること", async () => {
    const noop = new NoopMetadataEnrichmentScheduler();
    await expect(noop.syncQueue()).resolves.toBeUndefined();
    noop.pause("reader");
    noop.resume("reader");
    await expect(noop.retryNotFoundMetadata()).resolves.toBe(0);
    expect(noop.getSnapshot()).toEqual({
      phase: "idle",
      totalCount: 0,
      resolvedCount: 0,
      pendingCount: 0,
      notFoundCount: 0,
      lockedCount: 0,
      activeSeriesId: null,
      pauseReasons: [],
    });
    const unsub1 = noop.subscribeProgress(() => undefined);
    const unsub2 = noop.subscribeSeriesUpdated(() => undefined);
    unsub1();
    unsub2();
    await expect(noop.resetForTest()).resolves.toBeUndefined();
    noop.dispose();

    // defaultAbortableSleep: ms <= 0、既に aborted、通常完了、途中 abort
    const ctrl1 = new AbortController();
    await expect(
      defaultAbortableSleep(0, ctrl1.signal),
    ).resolves.toBeUndefined();
    ctrl1.abort();
    await expect(
      defaultAbortableSleep(100, ctrl1.signal),
    ).resolves.toBeUndefined();

    vi.useFakeTimers();
    const ctrl2 = new AbortController();
    const pDone = defaultAbortableSleep(50, ctrl2.signal);
    await vi.advanceTimersByTimeAsync(50);
    await expect(pDone).resolves.toBeUndefined();

    const ctrl3 = new AbortController();
    const pAbort = defaultAbortableSleep(1_000, ctrl3.signal);
    ctrl3.abort();
    await expect(pAbort).resolves.toBeUndefined();
  });

  it("バックオフ待機中のsyncQueue()で待機を即時中断して再開・空キュー時idle復帰し、runLoop予期せぬ例外も.catchで捕捉すること (R1-19)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-bo", title: "バックオフ作品" }));
    await db.volumes.put(makeVolume({ id: "v-bo", seriesId: "s-bo" }));

    const logger = createDiagnosticLogger();
    let mode: "fail" | "ok" = "fail";
    const backoffSignals: AbortSignal[] = [];
    const enteredBackoff = createDeferred<void>();

    const scheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", async () => {
        if (mode === "fail") {
          throw new MetadataHttpError("NETWORK_ERROR", "offline");
        }
        return [
          makeCandidate({ title: "バックオフ作品", publisher: "回復出版" }),
        ];
      }),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      logger,
      sleep: (_ms, signal) => {
        backoffSignals.push(signal);
        enteredBackoff.resolve();
        return new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
            return;
          }
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    });

    // 1. 一過性障害で backoff 待機に入った状態で、回復後に syncQueue() を呼ぶと即時再開して resolved になること
    await scheduler.syncQueue();
    await enteredBackoff.promise;
    expect(scheduler.getSnapshot().phase).toBe("backoff");
    expect(backoffSignals[0]?.aborted).toBe(false);

    mode = "ok";
    await scheduler.syncQueue();
    expect(backoffSignals[0]?.aborted).toBe(true);
    await waitForSnapshot(
      scheduler,
      (s) => s.resolvedCount === 1 && s.phase === "idle",
    );
    expect(scheduler.getSnapshot().phase).toBe("idle");
    expect((await db.series.get("s-bo"))?.publisher).toBe("回復出版");
    scheduler.dispose();

    // 2. backoff 待機中に pending が 0 件になった状態で syncQueue() を呼ぶと即時 idle 復帰すること
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-bo-empty", title: "空化作品" }));
    await db.volumes.put(
      makeVolume({ id: "v-bo-empty", seriesId: "s-bo-empty" }),
    );

    const emptyBackoffSignals: AbortSignal[] = [];
    const enteredEmptyBackoff = createDeferred<void>();
    const emptyScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", async () => {
        throw new MetadataHttpError("NETWORK_ERROR", "offline");
      }),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      sleep: (_ms, signal) => {
        emptyBackoffSignals.push(signal);
        enteredEmptyBackoff.resolve();
        return new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    });

    await emptyScheduler.syncQueue();
    await enteredEmptyBackoff.promise;
    expect(emptyScheduler.getSnapshot().phase).toBe("backoff");

    await db.driveSyncRoots.update("root-on", { metadataFetchEnabled: 0 });
    await emptyScheduler.syncQueue();
    expect(emptyBackoffSignals[0]?.aborted).toBe(true);
    expect(emptyScheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      pendingCount: 0,
    });
    emptyScheduler.dispose();

    // 3. runLoop 内で予期しない例外が発生しても未処理 rejection にならず診断エラーログを記録して継続すること
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({ id: "s-loop-err", title: "ループ例外作品" }),
    );
    await db.volumes.put(
      makeVolume({ id: "v-loop-err", seriesId: "s-loop-err" }),
    );

    const loopLogger = createDiagnosticLogger();
    let attempt = 0;
    const loopErrScheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new MetadataHttpError("NETWORK_ERROR", "first-fail");
        }
        return [makeCandidate({ title: "ループ例外作品" })];
      }),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
      logger: loopLogger,
      sleep: async () => {
        throw new Error("unexpected metadata sleep failure");
      },
    });

    await loopErrScheduler.syncQueue();
    await waitForSnapshot(loopErrScheduler, (s) => s.resolvedCount === 1);
    expect(
      loopLogger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "error" &&
            entry.scope === "metadata-enrichment" &&
            entry.detail?.includes("unexpected metadata sleep failure"),
        ),
    ).toBe(true);
    loopErrScheduler.dispose();
  });

  it("syncQueue進行中のresetForTest()で新規runLoopが起動せず外部API照会が発生しないこと (R1-01)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({ id: "s-race", title: "リセット競合作品" }),
    );
    await db.volumes.put(makeVolume({ id: "v-race", seriesId: "s-race" }));

    const syncGate = createDeferred<readonly DriveSyncRootRecord[]>();
    const ndlSearch = vi.fn(async () => [
      makeCandidate({ title: "リセット競合作品" }),
    ]);

    const scheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: { listActive: vi.fn(() => syncGate.promise) },
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", ndlSearch),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
    });

    // syncQueue が listActive で待機中に resetForTest() を呼ぶ
    const pendingSync = scheduler.syncQueue();
    const pendingReset = scheduler.resetForTest();
    // resetForTest 待機中の resume() 呼び出しでもループが起動しないこと
    scheduler.pause("reader");
    scheduler.resume("reader");

    syncGate.resolve([makeRoot()]);
    await Promise.all([pendingSync, pendingReset]);

    expect(ndlSearch).not.toHaveBeenCalled();
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      pendingCount: 0,
      resolvedCount: 0,
    });
    scheduler.dispose();
  });

  it("書誌自動照会の進行中にロックなし手動編集が確定した場合は自動補完結果で上書きしないこと (R1-09)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-manual-race",
        title: "手動競合作品",
        publisher: "",
        metadataStatus: "pending",
        metadataLocked: false,
      }),
    );
    await db.volumes.put(
      makeVolume({ id: "v-manual-race", seriesId: "s-manual-race" }),
    );

    const seriesRepo = new DexieSeriesRepository(db, { now: () => 5_000 });
    const searchStarted = createDeferred<void>();
    const searchGate = createDeferred<readonly MetadataCandidate[]>();

    const scheduler = new MetadataEnrichmentSchedulerCore({
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo,
      volumesRepo: new DexieVolumesRepository(db),
      ndlClient: makeClient("ndl", () => {
        searchStarted.resolve();
        return searchGate.promise;
      }),
      anilistClient: makeClient("anilist"),
      googleBooksClient: makeClient("google-books"),
    });

    const updatedEvents: MetadataEnrichmentSeriesUpdateEvent[] = [];
    scheduler.subscribeSeriesUpdated((e) => updatedEvents.push(e));

    await scheduler.syncQueue();
    await searchStarted.promise;

    // 照会進行中にロック OFF のまま手動編集を保存（metadataStatus -> "resolved"）
    await seriesRepo.updateManualMetadata("s-manual-race", {
      title: "手動競合作品",
      titleReading: "しゅどうきょうごうさくひん",
      authors: ["手動著者"],
      publisher: "手動出版社",
      label: "手動レーベル",
      tags: ["手動タグ"],
      synopsis: "手動あらすじ",
      publicationStatus: "ongoing",
      knownTotalVolumes: 5,
      metadataLocked: false,
    });

    // その後、自動照会が完了しても手動編集を上書きしないこと
    searchGate.resolve([
      makeCandidate({
        title: "手動競合作品",
        publisher: "API出版社",
        authors: ["API著者"],
      }),
    ]);

    await waitForSnapshot(scheduler, (s) => s.phase === "idle");

    const latest = await seriesRepo.getById("s-manual-race");
    expect(latest).toMatchObject({
      publisher: "手動出版社",
      authors: ["手動著者"],
      metadataStatus: "resolved",
      metadataLocked: false,
      updatedAt: 5_000,
    });
    expect(updatedEvents).toHaveLength(0);
    scheduler.dispose();
  });

  it("副題付きタイトルで初回 fulfilled かつ一致 0 件のプロバイダのみ副題除去タイトルで 1 回再照会し、初回成功・失敗プロバイダへは再照会せず厳格一致を維持すること (AC-MD-12)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-sub",
        title: "キングダム -KINGDOM-",
        authors: ["原泰久"],
        metadataStatus: "pending",
        updatedAt: 7_000,
      }),
    );
    await db.volumes.put(makeVolume({ id: "v-sub", seriesId: "s-sub" }));

    // NDL は初回で完全一致成功 -> 再照会しない
    const ndlClient = makeClient("ndl", async (q) =>
      q.title === "キングダム -KINGDOM-"
        ? [
            makeCandidate({
              provider: "ndl",
              externalId: "ndl-k",
              title: "キングダム -KINGDOM-",
              titleReading: "きんぐだむ",
              authors: ["原泰久"],
              publisher: "集英社",
            }),
          ]
        : [],
    );
    // AniList は初回 0 件（fulfilled）-> 副題除去「キングダム」で 1 回再照会し著者一致で採用
    const anilistClient = makeClient("anilist", async (q) =>
      q.title === "キングダム"
        ? [
            makeCandidate({
              provider: "anilist",
              externalId: "ani-k",
              title: "キングダム",
              authors: ["原 泰久"],
              tags: ["歴史", "アクション"],
              publicationStatus: "ongoing",
              knownTotalVolumes: 74,
            }),
          ]
        : [],
    );
    // Google Books は初回 429（rejected）-> 再照会しない
    const googleBooksClient = makeClient("google-books", async () => {
      throw new MetadataHttpError("RATE_LIMITED", "keyless 429", {
        httpStatus: 429,
        isRetryable: false,
      });
    });

    const { scheduler, seriesRepo } = createScheduler({
      ndlClient,
      anilistClient,
      googleBooksClient,
    });

    await scheduler.syncQueue();
    const snap = await waitForSnapshot(scheduler);
    expect(snap).toMatchObject({
      phase: "idle",
      resolvedCount: 1,
      pendingCount: 0,
    });

    expect(ndlClient.search).toHaveBeenCalledTimes(1);
    expect(anilistClient.search).toHaveBeenCalledTimes(2);
    expect(anilistClient.search).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ title: "キングダム" }),
    );
    expect(googleBooksClient.search).toHaveBeenCalledTimes(1);

    const saved = await seriesRepo.getById("s-sub");
    expect(saved).toMatchObject({
      title: "キングダム -KINGDOM-",
      titleReading: "きんぐだむ",
      publisher: "集英社",
      tags: ["歴史", "アクション"],
      publicationStatus: "ongoing",
      knownTotalVolumes: 74,
      externalIds: { ndlId: "ndl-k", anilistId: "ani-k" },
      metadataStatus: "resolved",
      updatedAt: 7_000,
    });

    scheduler.dispose();
  });

  it("自動補完の副題フォールバックで著者不一致棄却・再照会時一過性障害バックオフ・再照会時 ABORTED 中断・ASCII 1 文字縮退抑止が正しく動作すること (AC-MD-12)", async () => {
    // 1. 副題フォールバック候補でも著者不一致なら厳格照合で棄却され not_found へ収束
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-mismatch",
        title: "キングダム -KINGDOM-",
        authors: ["原泰久"],
        metadataStatus: "pending",
      }),
    );
    await db.volumes.put(
      makeVolume({ id: "v-mismatch", seriesId: "s-mismatch" }),
    );

    const mismatchNdl = makeClient("ndl", async (q) =>
      q.title === "キングダム"
        ? [
            makeCandidate({
              provider: "ndl",
              externalId: "ndl-wrong",
              title: "キングダム",
              authors: ["別作家"],
            }),
          ]
        : [],
    );
    const { scheduler: s1, seriesRepo: repo1 } = createScheduler({
      ndlClient: mismatchNdl,
    });
    await s1.syncQueue();
    await waitForSnapshot(s1);
    expect(mismatchNdl.search).toHaveBeenCalledTimes(2);
    expect((await repo1.getById("s-mismatch"))?.metadataStatus).toBe(
      "not_found",
    );
    s1.dispose();

    // 2. 再照会時に一過性障害が発生した場合は not_found にせず pending 維持でバックオフ
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-fb-err",
        title: "キングダム -KINGDOM-",
        authors: ["原泰久"],
        metadataStatus: "pending",
      }),
    );
    await db.volumes.put(makeVolume({ id: "v-fb-err", seriesId: "s-fb-err" }));

    let fbAttempts = 0;
    const fbErrNdl = makeClient("ndl", async (q) => {
      if (q.title === "キングダム") {
        fbAttempts += 1;
        if (fbAttempts === 1) {
          throw new MetadataHttpError("TIMEOUT", "fallback timeout");
        }
        return [
          makeCandidate({
            provider: "ndl",
            externalId: "ndl-fb-ok",
            title: "キングダム",
            authors: ["原泰久"],
          }),
        ];
      }
      return [];
    });
    const sleepCalls: number[] = [];
    const { scheduler: s2, seriesRepo: repo2 } = createScheduler({
      ndlClient: fbErrNdl,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
    });
    await s2.syncQueue();
    await waitForSnapshot(s2);
    expect(sleepCalls).toEqual([1_000]);
    expect((await repo2.getById("s-fb-err"))?.metadataStatus).toBe("resolved");
    s2.dispose();

    // 3. 再照会時に pause("reader") で ABORTED が発生した場合は DB 未更新で即時中断（pending 維持）
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-fb-abort",
        title: "キングダム -KINGDOM-",
        authors: ["原泰久"],
        metadataStatus: "pending",
      }),
    );
    await db.volumes.put(
      makeVolume({ id: "v-fb-abort", seriesId: "s-fb-abort" }),
    );

    const fbStarted = createDeferred<void>();
    const fbAbortNdl = makeClient("ndl", async (q) => {
      if (q.title === "キングダム") {
        fbStarted.resolve();
        return new Promise((_, reject) => {
          q.signal?.addEventListener("abort", () => {
            reject(new MetadataHttpError("ABORTED", "aborted on fallback"));
          });
        });
      }
      return [];
    });
    const { scheduler: s3, seriesRepo: repo3 } = createScheduler({
      ndlClient: fbAbortNdl,
    });
    await s3.syncQueue();
    await fbStarted.promise;
    s3.pause("reader");
    await waitForSnapshot(s3, (snap) => snap.phase === "paused");
    expect((await repo3.getById("s-fb-abort"))?.metadataStatus).toBe("pending");
    s3.dispose();

    // 3b. スケジューラ未停止状態でプロバイダ単独 ABORTED が再照会で返った場合は requeueFront して次回解決できること
    let fbAbortedOnce = false;
    const singleAbortNdl = makeClient("ndl", async (q) => {
      if (q.title === "キングダム") {
        if (!fbAbortedOnce) {
          fbAbortedOnce = true;
          throw new MetadataHttpError("ABORTED", "controller paused first");
        }
        return [
          makeCandidate({
            provider: "ndl",
            externalId: "ndl-requeued-ok",
            title: "キングダム",
            authors: ["原泰久"],
          }),
        ];
      }
      return [];
    });
    const { scheduler: s3b, seriesRepo: repo3b } = createScheduler({
      ndlClient: singleAbortNdl,
    });
    await s3b.syncQueue();
    await waitForSnapshot(s3b);
    expect(fbAbortedOnce).toBe(true);
    expect((await repo3b.getById("s-fb-abort"))?.metadataStatus).toBe(
      "resolved",
    );
    s3b.dispose();

    // 4. ASCII 1 文字縮退タイトル（X-MEN）は副題フォールバックを行わない
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-xmen",
        title: "X-MEN",
        authors: ["Stan Lee"],
        metadataStatus: "pending",
      }),
    );
    await db.volumes.put(makeVolume({ id: "v-xmen", seriesId: "s-xmen" }));

    const xmenNdl = makeClient("ndl", async () => []);
    const { scheduler: s4, seriesRepo: repo4 } = createScheduler({
      ndlClient: xmenNdl,
    });
    await s4.syncQueue();
    await waitForSnapshot(s4);
    expect(xmenNdl.search).toHaveBeenCalledTimes(1);
    expect((await repo4.getById("s-xmen"))?.metadataStatus).toBe("not_found");
    s4.dispose();
  });

  it("ループ先頭のブロッキングクールダウン待機（キュー非消費）・exhausted 長期停止・syncQueue/resume でのブロッキング解除が契約どおり動作すること (AC-MD-16, AC-MD-17)", async () => {
    expect(METADATA_ENRICHMENT_NETWORK_BACKOFF_STEPS_MS).toEqual([
      10_000, 30_000,
    ]);

    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({ id: "s-cd", title: "クールダウン待機作品" }),
    );
    await db.volumes.put(makeVolume({ id: "v-cd", seriesId: "s-cd" }));

    let summary: MetadataBlockingCooldownSummary = {
      hasActiveBlockingCooldown: true,
      remainingMs: 60_000,
      exhausted: false,
      blockedProviders: ["ndl"],
      exhaustedProviders: [],
    };
    const clearAllBlockingCooldowns = vi.fn(
      (options?: { readonly includeActive?: boolean }) => {
        if (options?.includeActive === true || summary.exhausted) {
          summary = {
            hasActiveBlockingCooldown: false,
            remainingMs: 0,
            exhausted: false,
            blockedProviders: [],
            exhaustedProviders: [],
          };
        }
      },
    );
    const requestController = {
      getBlockingCooldownSummary: vi.fn(() => summary),
      clearAllBlockingCooldowns,
    };

    const sleepCalls: number[] = [];
    const ndlClient = makeClient("ndl", async () => [
      makeCandidate({
        provider: "ndl",
        externalId: "ndl-cd-ok",
        title: "クールダウン待機作品",
        publisher: "待機出版",
      }),
    ]);

    // 1. 通常 syncQueue() ではアクティブな通常クールダウンを破棄せず、ループ先頭で remainingMs 待機後に処理再開する
    const { scheduler, seriesRepo, logger } = createScheduler({
      ndlClient,
      requestController,
      sleep: async (ms) => {
        sleepCalls.push(ms);
        summary = {
          hasActiveBlockingCooldown: false,
          remainingMs: 0,
          exhausted: false,
          blockedProviders: [],
          exhaustedProviders: [],
        };
      },
    });

    await scheduler.syncQueue();
    await waitForSnapshot(scheduler, (s) => s.resolvedCount === 1);
    expect(clearAllBlockingCooldowns).not.toHaveBeenCalled();
    expect(sleepCalls).toEqual([60_000]);
    expect((await seriesRepo.getById("s-cd"))?.metadataStatus).toBe("resolved");
    scheduler.dispose();

    // 2. ループ先頭で exhausted === true に到達した場合は通信せずサマリログ 1 行で transientSuspended (phase: "idle") となり、
    // 一時停止中の syncQueue / 別理由残存 resume では解除されず、全理由解除の resume / syncQueue で exhausted のみ解除されて再開する
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-ex", title: "上限到達作品" }));
    await db.volumes.put(makeVolume({ id: "v-ex", seriesId: "s-ex" }));

    let exActiveMs = 60_000;
    let exhaustedFlag = false;
    const exController = {
      getBlockingCooldownSummary: vi.fn(
        (): MetadataBlockingCooldownSummary => ({
          hasActiveBlockingCooldown: !exhaustedFlag && exActiveMs > 0,
          remainingMs: !exhaustedFlag ? exActiveMs : 0,
          exhausted: exhaustedFlag,
          blockedProviders: !exhaustedFlag && exActiveMs > 0 ? ["ndl"] : [],
          exhaustedProviders: exhaustedFlag ? ["ndl"] : [],
        }),
      ),
      clearAllBlockingCooldowns: vi.fn(
        (options?: { readonly includeActive?: boolean }) => {
          if (options?.includeActive === true) {
            exActiveMs = 0;
            exhaustedFlag = false;
          } else if (exhaustedFlag) {
            exhaustedFlag = false;
          }
        },
      ),
    };
    const exNdl = makeClient("ndl", async () => [
      makeCandidate({ title: "上限到達作品" }),
    ]);

    const {
      scheduler: exScheduler,
      seriesRepo: exSeriesRepo,
      logger: exLogger,
    } = createScheduler({
      ndlClient: exNdl,
      requestController: exController,
      sleep: async () => {
        // 待機中に手動検索等で上限到達した実運用ケースを再現（モック迂回なし）
        exActiveMs = 0;
        exhaustedFlag = true;
      },
    });

    await exScheduler.syncQueue();
    await waitForSnapshot(exScheduler, (s) => s.phase === "idle");

    expect(exNdl.search).not.toHaveBeenCalled();
    expect((await exSeriesRepo.getById("s-ex"))?.metadataStatus).toBe(
      "pending",
    );
    expect(
      exLogger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "warn" &&
            entry.scope === "metadata-enrichment" &&
            entry.message.includes("ndl"),
        ),
    ).toBe(true);

    // pause("offline") 中の syncQueue は clearAllBlockingCooldowns を呼ばずループも開始しない
    exScheduler.pause("offline");
    await exScheduler.syncQueue();
    expect(exController.clearAllBlockingCooldowns).not.toHaveBeenCalled();
    expect(exNdl.search).not.toHaveBeenCalled();

    // pause("reader") も重ねた状態で resume("offline") -> 依然 paused のため解除・起動しない
    exScheduler.pause("reader");
    exScheduler.resume("offline");
    expect(exController.clearAllBlockingCooldowns).not.toHaveBeenCalled();
    expect(exNdl.search).not.toHaveBeenCalled();

    // 最後の pauseReason ("reader") を解除すると transientSuspended / exhausted 復帰として既定 clearAllBlockingCooldowns() が呼ばれ再開する
    exScheduler.resume("reader");
    await waitForSnapshot(exScheduler, (s) => s.resolvedCount === 1);
    expect(exController.clearAllBlockingCooldowns).toHaveBeenCalledTimes(1);
    expect(exController.clearAllBlockingCooldowns).toHaveBeenCalledWith();
    expect((await exSeriesRepo.getById("s-ex"))?.metadataStatus).toBe(
      "resolved",
    );
    expect(logger.getEntries()).toBeDefined();
    exScheduler.dispose();
  });

  it("アクティブな段階的クールダウン待機中に pause('reader')→resume('reader') や通常 syncQueue() が発生しても stage・remainingMs を破棄せず残余待機を継続し、resume('offline') 時のみブロッキングを解除（キーレス GB は維持）すること (PR #340 P1 回帰)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({ id: "s-keep", title: "クールダウン保持作品" }),
    );
    await db.volumes.put(makeVolume({ id: "v-keep", seriesId: "s-keep" }));

    let currentTime = 5_000_000;
    const httpClient = new MockMetadataHttpClient();
    let ndlHttpCount = 0;
    let ndlHealthy = false;
    httpClient.setResponse(/^https:\/\/ndl/, () => {
      ndlHttpCount += 1;
      if (!ndlHealthy) {
        return { status: 429, headers: { "Retry-After": "60" } };
      }
      return { status: 200, bodyText: "ok" };
    });
    httpClient.setResponse(/^https:\/\/gb/, { status: 429 });

    const realController = new MetadataRequestController({
      httpClient,
      now: () => currentTime,
      rateLimits: { ndl: 0, anilist: 0, "google-books": 0 },
      logger: createDiagnosticLogger(20),
    });

    // 事前に NDL を Stage 1 (60s) ブロッキングクールダウン、Google Books を 15 分キーレス非ブロッキングクールダウンへ入れる
    await expect(
      realController.request("ndl", { url: "https://ndl/init", method: "GET" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(
      realController.request(
        "google-books",
        { url: "https://gb/init", method: "GET" },
        { cooldownPolicy: "keyless-quota", shouldRetry: () => false },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(ndlHttpCount).toBe(1);
    expect(realController.getProviderCooldownState("ndl")).toMatchObject({
      stage: 1,
      remainingMs: 60_000,
      exhausted: false,
    });
    expect(
      realController.getProviderCooldownState("google-books"),
    ).toMatchObject({
      nonBlocking: true,
      remainingMs: 900_000,
    });

    const sleepHistory: number[] = [];
    const waitSleep = (ms: number, signal: AbortSignal): Promise<void> => {
      sleepHistory.push(ms);
      return new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    };

    const ndlClient = makeClient("ndl", async (query) => {
      await realController.request(
        "ndl",
        { url: "https://ndl/search", method: "GET" },
        { signal: query.signal },
      );
      return [
        makeCandidate({
          provider: "ndl",
          externalId: `ndl-keep-ok-${query.title}`,
          title: query.title,
          publisher: "保持出版",
        }),
      ];
    });

    const { scheduler, seriesRepo } = createScheduler({
      ndlClient,
      requestController: realController,
      sleep: waitSleep,
    });

    // 1. 初期 syncQueue() -> Stage 1 残余 60s のまま backoff 待機に入り、NDL へ追加通信しない
    await scheduler.syncQueue();
    await waitForSnapshot(scheduler, (s) => s.phase === "backoff");
    expect(sleepHistory).toEqual([60_000]);
    expect(ndlHttpCount).toBe(1);

    // 2. 15 秒経過後にリーダー開閉 (pause("reader") -> resume("reader")) -> Stage 1・残余 45s を保持し再送信しない
    currentTime += 15_000;
    scheduler.pause("reader");
    expect(scheduler.getSnapshot().phase).toBe("paused");
    scheduler.resume("reader");
    await waitForSnapshot(scheduler, (s) => s.phase === "backoff");
    expect(realController.getProviderCooldownState("ndl")).toMatchObject({
      stage: 1,
      remainingMs: 45_000,
    });
    expect(sleepHistory).toEqual([60_000, 45_000]);
    expect(ndlHttpCount).toBe(1);

    // 3. さらに 10 秒経過後に他作品編集相当の通常 syncQueue() -> Stage 1・残余 35s を保持し再送信しない
    currentTime += 10_000;
    await scheduler.syncQueue();
    await waitForSnapshot(scheduler, (s) => s.phase === "backoff");
    expect(realController.getProviderCooldownState("ndl")).toMatchObject({
      stage: 1,
      remainingMs: 35_000,
    });
    expect(sleepHistory).toEqual([60_000, 45_000, 35_000]);
    expect(ndlHttpCount).toBe(1);

    // 4. 対象 0 件になった通常 syncQueue() では idle へ戻るが NDL クールダウンは維持される
    await db.series.update("s-keep", { metadataLocked: true });
    await scheduler.syncQueue();
    await waitForSnapshot(
      scheduler,
      (s) => s.phase === "idle" && s.pendingCount === 0,
    );
    expect(realController.getProviderCooldownState("ndl")).toMatchObject({
      stage: 1,
      remainingMs: 35_000,
    });

    // 5. 対象復帰後、pause("offline") -> resume("offline") でアクティブなブロッキングクールダウンが解除され即時回復し、
    // キーレス Google Books の非ブロッキングクールダウンは維持される
    await db.series.update("s-keep", { metadataLocked: false });
    ndlHealthy = true;
    scheduler.pause("offline");
    await scheduler.syncQueue();
    scheduler.resume("offline");
    await waitForSnapshot(scheduler, (s) => s.resolvedCount === 1);

    expect(ndlHttpCount).toBe(2);
    expect((await seriesRepo.getById("s-keep"))?.metadataStatus).toBe(
      "resolved",
    );
    expect(
      realController.getProviderCooldownState("google-books"),
    ).toMatchObject({
      nonBlocking: true,
      remainingMs: 875_000,
    });

    // 6. transientSuspended === false のまま外部要因で exhausted === true になった場合も、
    // 通常 syncQueue() で exhausted が解除されて再開できること
    await db.series.put(
      makeSeries({ id: "s-keep-2", title: "外部上限復帰作品" }),
    );
    await db.volumes.put(
      makeVolume({
        id: "v-keep-2",
        driveFileId: "file-keep-2",
        seriesId: "s-keep-2",
      }),
    );
    ndlHealthy = false;
    for (const waitMs of [0, 60_000, 180_000, 600_000]) {
      currentTime += waitMs;
      await expect(
        realController.request("ndl", {
          url: "https://ndl/ext-ex",
          method: "GET",
        }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    }
    expect(realController.getProviderCooldownState("ndl").exhausted).toBe(true);
    ndlHealthy = true;
    await scheduler.syncQueue();
    await waitForSnapshot(scheduler, (s) => s.resolvedCount === 2);
    expect(realController.getProviderCooldownState("ndl").exhausted).toBe(
      false,
    );

    scheduler.dispose();
  });

  it("シリーズ処理中（初回・副題フォールバック）に主要プロバイダがブロッキングクールダウンまたは exhausted に到達したら他 API 一致でも resolved 保存せず pending 維持すること (AC-MD-16)", async () => {
    // 1. 初回検索で AniList 一致・NDL がブロッキングクールダウン突入 -> resolved 保存せず 60s 待機後に両方一致で保存
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-prot", title: "保護対象作品" }));
    await db.volumes.put(makeVolume({ id: "v-prot", seriesId: "s-prot" }));

    let ndlBlocked = false;
    let ndlCallCount = 0;
    const sleepCalls: number[] = [];
    const rc = {
      getBlockingCooldownSummary: vi.fn(
        (): MetadataBlockingCooldownSummary => ({
          hasActiveBlockingCooldown: ndlBlocked,
          remainingMs: ndlBlocked ? 60_000 : 0,
          exhausted: false,
          blockedProviders: ndlBlocked ? ["ndl"] : [],
          exhaustedProviders: [],
        }),
      ),
      clearAllBlockingCooldowns: vi.fn(() => {
        ndlBlocked = false;
      }),
    };

    const ndlClient = makeClient("ndl", async () => {
      ndlCallCount += 1;
      if (ndlCallCount === 1) {
        ndlBlocked = true;
        throw new MetadataHttpError("RATE_LIMITED", "429", {
          httpStatus: 429,
          isRetryable: true,
        });
      }
      return [
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-prot",
          title: "保護対象作品",
          titleReading: "ほごたいしょうさくひん",
          publisher: "保護出版",
        }),
      ];
    });
    const anilistClient = makeClient("anilist", async () => [
      makeCandidate({
        provider: "anilist",
        externalId: "ani-prot",
        title: "保護対象作品",
        tags: ["アクション"],
      }),
    ]);

    const { scheduler, seriesRepo } = createScheduler({
      ndlClient,
      anilistClient,
      requestController: rc,
      sleep: async (ms) => {
        sleepCalls.push(ms);
        // 待機中は DB が pending のまま汚染されていないことを検証
        expect((await seriesRepo.getById("s-prot"))?.metadataStatus).toBe(
          "pending",
        );
        ndlBlocked = false;
      },
    });

    await scheduler.syncQueue();
    await waitForSnapshot(scheduler, (s) => s.resolvedCount === 1);
    expect(sleepCalls).toEqual([60_000]);
    expect(await seriesRepo.getById("s-prot")).toMatchObject({
      metadataStatus: "resolved",
      publisher: "保護出版",
      tags: ["アクション"],
      externalIds: { ndlId: "ndl-prot", anilistId: "ani-prot" },
    });
    scheduler.dispose();

    // 2. 初回検索で exhausted 到達時は他 API 一致でも resolved 保存せず transientSuspended
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(makeSeries({ id: "s-ex2", title: "処理中上限作品" }));
    await db.volumes.put(makeVolume({ id: "v-ex2", seriesId: "s-ex2" }));

    let hitExhausted = false;
    const rcEx = {
      getBlockingCooldownSummary: vi.fn(
        (): MetadataBlockingCooldownSummary => ({
          hasActiveBlockingCooldown: false,
          remainingMs: 0,
          exhausted: hitExhausted,
          blockedProviders: [],
          exhaustedProviders: hitExhausted ? ["ndl"] : [],
        }),
      ),
      clearAllBlockingCooldowns: vi.fn(() => {
        hitExhausted = false;
      }),
    };
    const { scheduler: sEx, seriesRepo: repoEx } = createScheduler({
      ndlClient: makeClient("ndl", async () => {
        hitExhausted = true;
        throw new MetadataHttpError("SERVER_ERROR", "503", { httpStatus: 503 });
      }),
      anilistClient: makeClient("anilist", async () => [
        makeCandidate({
          provider: "anilist",
          externalId: "ani-ex2",
          title: "処理中上限作品",
        }),
      ]),
      requestController: rcEx,
    });
    await sEx.syncQueue();
    await waitForSnapshot(sEx, (s) => s.phase === "idle");
    expect((await repoEx.getById("s-ex2"))?.metadataStatus).toBe("pending");
    sEx.dispose();

    // 3. 副題フォールバック検索中に主要プロバイダがブロッキングクールダウンへ突入した場合も resolved 保存しない
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-fb-cd",
        title: "キングダム -KINGDOM-",
        authors: ["原泰久"],
      }),
    );
    await db.volumes.put(makeVolume({ id: "v-fb-cd", seriesId: "s-fb-cd" }));

    let fbBlocked = false;
    let fbAttempts = 0;
    const fbSleepCalls: number[] = [];
    const rcFb = {
      getBlockingCooldownSummary: vi.fn(
        (): MetadataBlockingCooldownSummary => ({
          hasActiveBlockingCooldown: fbBlocked,
          remainingMs: fbBlocked ? 60_000 : 0,
          exhausted: false,
          blockedProviders: fbBlocked ? ["anilist"] : [],
          exhaustedProviders: [],
        }),
      ),
      clearAllBlockingCooldowns: vi.fn(() => {
        fbBlocked = false;
      }),
    };
    const { scheduler: sFb, seriesRepo: repoFb } = createScheduler({
      ndlClient: makeClient("ndl", async (q) =>
        q.title === "キングダム -KINGDOM-"
          ? [
              makeCandidate({
                provider: "ndl",
                externalId: "ndl-k-fb",
                title: "キングダム -KINGDOM-",
                authors: ["原泰久"],
              }),
            ]
          : [],
      ),
      anilistClient: makeClient("anilist", async (q) => {
        if (q.title === "キングダム") {
          fbAttempts += 1;
          if (fbAttempts === 1) {
            fbBlocked = true;
            throw new MetadataHttpError("RATE_LIMITED", "429", {
              httpStatus: 429,
              isRetryable: true,
            });
          }
          return [
            makeCandidate({
              provider: "anilist",
              externalId: "ani-k-fb",
              title: "キングダム",
              authors: ["原泰久"],
              tags: ["歴史"],
            }),
          ];
        }
        return [];
      }),
      requestController: rcFb,
      sleep: async (ms) => {
        fbSleepCalls.push(ms);
        expect((await repoFb.getById("s-fb-cd"))?.metadataStatus).toBe(
          "pending",
        );
        fbBlocked = false;
      },
    });

    await sFb.syncQueue();
    await waitForSnapshot(sFb, (s) => s.resolvedCount === 1);
    expect(fbSleepCalls).toEqual([60_000]);
    expect(await repoFb.getById("s-fb-cd")).toMatchObject({
      metadataStatus: "resolved",
      externalIds: { ndlId: "ndl-k-fb", anilistId: "ani-k-fb" },
    });
    sFb.dispose();
  });

  it("一致 0 件かつ NETWORK_ERROR 継続時は 10s → 30s（最大 2 回）で早期に待機停止し、再開時にカウンタをリセットすること (AC-MD-13)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-net",
        title: "ネットワーク断作品",
        metadataStatus: "pending",
      }),
    );
    await db.volumes.put(makeVolume({ id: "v-net", seriesId: "s-net" }));

    let attempts = 0;
    const sleepCalls: number[] = [];
    const ndlClient = makeClient("ndl", async () => {
      attempts += 1;
      if (attempts <= 3) {
        throw new MetadataHttpError("NETWORK_ERROR", "dns failed", {
          isRetryable: true,
        });
      }
      return [
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-net-ok",
          title: "ネットワーク断作品",
        }),
      ];
    });

    const { scheduler, seriesRepo, logger } = createScheduler({
      ndlClient,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    await scheduler.syncQueue();
    const suspendedSnap = await waitForSnapshot(
      scheduler,
      (s) => s.phase === "idle",
    );

    expect(attempts).toBe(3);
    expect(sleepCalls).toEqual([10_000, 30_000]);
    expect(suspendedSnap).toMatchObject({
      phase: "idle",
      pendingCount: 1,
      notFoundCount: 0,
    });
    expect((await seriesRepo.getById("s-net"))?.metadataStatus).toBe("pending");
    expect(
      logger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "warn" &&
            entry.scope === "metadata-enrichment" &&
            entry.message.includes("ネットワーク"),
        ),
    ).toBe(true);

    // 再開時は正常に解決する
    await scheduler.syncQueue();
    await waitForSnapshot(scheduler, (s) => s.resolvedCount === 1);
    expect((await seriesRepo.getById("s-net"))?.metadataStatus).toBe(
      "resolved",
    );
    scheduler.dispose();
  });

  it("resume('offline') と syncQueue() の並行起動中に applyAutoEnrichedMetadata が先行完了しても進捗カウントが欠落せず resolvedCount=1 を維持すること (PR #341 P2 回帰)", async () => {
    // 1. resolveEligibleSeriesContext() の 2 段階目（volumesRepo.listVisibleByEnabledRoots）が遅延する間に
    //    resume('offline') 起点の runLoop が applyAutoEnrichedMetadata まで完了する競合シーケンス
    await db.driveSyncRoots.put(makeRoot());
    await db.series.put(
      makeSeries({
        id: "s-online-race",
        title: "オンライン復帰競合作品",
        metadataStatus: "pending",
      }),
    );
    await db.volumes.put(
      makeVolume({ id: "v-online-race", seriesId: "s-online-race" }),
    );

    const baseVolumesRepo = new DexieVolumesRepository(db);
    const baseSeriesRepo = new DexieSeriesRepository(db);
    const volumesEntered = createDeferred<void>();
    const volumesGate = createDeferred<readonly VolumeRecord[]>();
    const applyCompleted = createDeferred<void>();
    let interceptVolumesOnce = false;

    const volumesRepo: MetadataEnrichmentSchedulerDeps["volumesRepo"] = {
      listVisibleByEnabledRoots: vi.fn(async (enabledRootIds) => {
        const result =
          await baseVolumesRepo.listVisibleByEnabledRoots(enabledRootIds);
        if (interceptVolumesOnce) {
          interceptVolumesOnce = false;
          volumesEntered.resolve();
          return volumesGate.promise.then(() => result);
        }
        return result;
      }),
    };

    const seriesRepo: MetadataEnrichmentSchedulerDeps["seriesRepo"] = {
      getById: (id) => baseSeriesRepo.getById(id),
      listActive: () => baseSeriesRepo.listActive(),
      applyAutoEnrichedMetadata: async (seriesId, patch) => {
        const saved = await baseSeriesRepo.applyAutoEnrichedMetadata(
          seriesId,
          patch,
        );
        applyCompleted.resolve();
        return saved;
      },
      resetNotFoundMetadataToPending: (eligibleIds) =>
        baseSeriesRepo.resetNotFoundMetadataToPending(eligibleIds),
    };

    const ndlClient = makeClient("ndl", async () => [
      makeCandidate({
        provider: "ndl",
        externalId: "ndl-online-race",
        title: "オンライン復帰競合作品",
        publisher: "競合解決出版",
      }),
    ]);

    const { scheduler } = createScheduler({
      volumesRepo,
      seriesRepo,
      ndlClient,
    });

    // オフライン一時停止状態で初期キュー構築
    scheduler.pause("offline");
    await scheduler.syncQueue();
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      totalCount: 1,
      pendingCount: 1,
      resolvedCount: 0,
      pauseReasons: ["offline"],
    });

    // handleOnline 相当: resume("offline") と syncQueue() を連続実行
    interceptVolumesOnce = true;
    scheduler.resume("offline");
    const onlineSyncPromise = scheduler.syncQueue();

    await volumesEntered.promise;
    await applyCompleted.promise;
    // runLoop の finally / activeSeriesId = null が完了した状態で遅延 volumes 読込を解放
    await Promise.resolve();
    volumesGate.resolve([]);
    await onlineSyncPromise;

    const finalSnap = await waitForSnapshot(
      scheduler,
      (s) => s.phase === "idle",
    );
    expect(finalSnap).toMatchObject({
      phase: "idle",
      totalCount: 1,
      resolvedCount: 1,
      pendingCount: 0,
      notFoundCount: 0,
      lockedCount: 0,
    });
    expect(ndlClient.search).toHaveBeenCalledTimes(1);
    scheduler.dispose();

    // 2. seriesRepo.listActive() が旧 pending スナップショットを保持したまま待機中に
    //    applyAutoEnrichedMetadata が完了した場合も、persistMutationSeq 変化検知で再同期され巻き戻らないこと
    await resetTestDb();
    await db.driveSyncRoots.put(makeRoot());
    const stalePending = makeSeries({
      id: "s-stale-list",
      title: "旧一覧競合作品",
      metadataStatus: "pending",
    });
    await db.series.put(stalePending);
    await db.volumes.put(
      makeVolume({ id: "v-stale-list", seriesId: "s-stale-list" }),
    );

    const listStarted = createDeferred<void>();
    const listGate = createDeferred<void>();
    const apply2Completed = createDeferred<void>();
    let interceptListOnce = false;

    const baseSeriesRepo2 = new DexieSeriesRepository(db);
    const seriesRepo2: MetadataEnrichmentSchedulerDeps["seriesRepo"] = {
      getById: (id) => baseSeriesRepo2.getById(id),
      listActive: vi.fn(async () => {
        if (interceptListOnce) {
          interceptListOnce = false;
          const staleSnapshot = await baseSeriesRepo2.listActive();
          listStarted.resolve();
          await listGate.promise;
          return staleSnapshot;
        }
        return baseSeriesRepo2.listActive();
      }),
      applyAutoEnrichedMetadata: async (seriesId, patch) => {
        const saved = await baseSeriesRepo2.applyAutoEnrichedMetadata(
          seriesId,
          patch,
        );
        apply2Completed.resolve();
        return saved;
      },
      resetNotFoundMetadataToPending: (eligibleIds) =>
        baseSeriesRepo2.resetNotFoundMetadataToPending(eligibleIds),
    };

    const ndlClient2 = makeClient("ndl", async () => [
      makeCandidate({
        provider: "ndl",
        externalId: "ndl-stale-list",
        title: "旧一覧競合作品",
      }),
    ]);

    const { scheduler: scheduler2 } = createScheduler({
      seriesRepo: seriesRepo2,
      ndlClient: ndlClient2,
    });

    scheduler2.pause("offline");
    await scheduler2.syncQueue();

    interceptListOnce = true;
    const sync2Promise = scheduler2.syncQueue();
    await listStarted.promise;

    // listActive() が旧 pending を掴んだ状態でオンライン復帰して applyAutoEnrichedMetadata まで完了させる
    scheduler2.resume("offline");
    await apply2Completed.promise;
    await Promise.resolve();
    listGate.resolve();
    await sync2Promise;

    const finalSnap2 = await waitForSnapshot(
      scheduler2,
      (s) => s.phase === "idle",
    );
    expect(finalSnap2).toMatchObject({
      phase: "idle",
      totalCount: 1,
      resolvedCount: 1,
      pendingCount: 0,
      notFoundCount: 0,
      lockedCount: 0,
    });
    expect(ndlClient2.search).toHaveBeenCalledTimes(1);
    scheduler2.dispose();
  });

  it("executeSeriesEnrichment 到達時に DB 側で既に resolved / not_found / locked / deleted へ遷移していた場合も進捗カウンタを整合維持すること (PR #341 P2 防御)", async () => {
    await db.driveSyncRoots.put(makeRoot());
    await db.series.bulkPut([
      makeSeries({
        id: "s-ext-res",
        title: "外部解決作品",
        metadataStatus: "pending",
      }),
      makeSeries({
        id: "s-ext-nf",
        title: "外部該当なし作品",
        metadataStatus: "pending",
      }),
      makeSeries({
        id: "s-ext-lock",
        title: "外部ロック作品",
        metadataStatus: "pending",
      }),
      makeSeries({
        id: "s-ext-del",
        title: "外部削除作品",
        metadataStatus: "pending",
      }),
    ]);
    await db.volumes.bulkPut([
      makeVolume({
        id: "v-ext-res",
        seriesId: "s-ext-res",
        driveFileId: "df-ext-res",
      }),
      makeVolume({
        id: "v-ext-nf",
        seriesId: "s-ext-nf",
        driveFileId: "df-ext-nf",
      }),
      makeVolume({
        id: "v-ext-lock",
        seriesId: "s-ext-lock",
        driveFileId: "df-ext-lock",
      }),
      makeVolume({
        id: "v-ext-del",
        seriesId: "s-ext-del",
        driveFileId: "df-ext-del",
      }),
    ]);

    const { scheduler, ndlClient, anilistClient, googleBooksClient } =
      createScheduler();

    scheduler.pause("reader");
    await scheduler.syncQueue();
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      totalCount: 4,
      pendingCount: 4,
    });

    // syncQueue() を挟まず DB 側が直接変化した状態を再現
    await db.series.update("s-ext-res", { metadataStatus: "resolved" });
    await db.series.update("s-ext-nf", { metadataStatus: "not_found" });
    await db.series.update("s-ext-lock", { metadataLocked: true });
    await db.series.update("s-ext-del", { deletedAt: 5_000 });

    scheduler.resume("reader");
    const snap = await waitForSnapshot(scheduler, (s) => s.phase === "idle");

    expect(ndlClient.search).not.toHaveBeenCalled();
    expect(anilistClient.search).not.toHaveBeenCalled();
    expect(googleBooksClient.search).not.toHaveBeenCalled();
    expect(snap).toMatchObject({
      phase: "idle",
      totalCount: 3,
      resolvedCount: 1,
      notFoundCount: 1,
      lockedCount: 1,
      pendingCount: 0,
    });
    scheduler.dispose();
  });
});
