import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GoogleAuthSession } from "../../bridges/oauth/types";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { db, resetTestDb } from "../../storage/db";
import { DexieDriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import { DexieSeriesRepository } from "../../storage/repositories/seriesRepository";
import { DexieVolumesRepository } from "../../storage/repositories/volumesRepository";
import { DexieZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import type { SeriesRecord, VolumeRecord } from "../../storage/types";
import type { RandomAccessReader } from "../types";
import {
  buildSyntheticZip,
  createMemoryReader,
} from "../zip/__fixtures__/zipBuilder";
import { ZipArchiveError } from "../zip/errors";
import {
  CoverExtractionSchedulerCore,
  NoopCoverExtractionScheduler,
  defaultAbortableSleep,
  type CoverExtractionSchedulerDeps,
} from "./CoverExtractionSchedulerCore";
import type {
  CoverExtractionProgressSnapshot,
  CoverExtractionVolumeUpdateEvent,
  CoverWorkerClientHandle,
  EncodeCoverWebpResult,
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

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "s-1",
    title: "作品A",
    titleReading: "さくひんa",
    authors: [],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: ["作品a"],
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

function makeVolume(
  zipSize: number,
  overrides: Partial<VolumeRecord> = {},
): VolumeRecord {
  return {
    id: "v-1",
    seriesId: "s-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "作品A 第01巻.cbz",
    driveFileId: "df-1",
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: zipSize,
    md5Checksum: "md5-1",
    driveModifiedTime: 1000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1000,
    updatedAt: 1500,
    ...overrides,
  };
}

function makeZipBytes(payload = new Uint8Array([1, 2, 3, 4])): Uint8Array {
  return buildSyntheticZip({
    entries: [{ name: "001.jpg", data: payload, compressionMethod: 0 }],
  });
}

async function waitForIdle(
  scheduler: CoverExtractionSchedulerCore,
  predicate: (s: CoverExtractionProgressSnapshot) => boolean = (s) =>
    s.phase === "idle",
): Promise<CoverExtractionProgressSnapshot> {
  if (predicate(scheduler.getSnapshot())) {
    return scheduler.getSnapshot();
  }
  return new Promise((resolve) => {
    const unsub = scheduler.subscribeProgress((snap) => {
      if (predicate(snap)) {
        unsub();
        resolve(snap);
      }
    });
  });
}

function createMockWorkerClient(
  encodeImpl?: CoverWorkerClientHandle["api"]["encodeCoverWebp"],
) {
  let broken = false;
  const dispose = vi.fn();
  const encodeCoverWebp = vi.fn(
    encodeImpl ??
      (async () => ({
        blob: new Blob([new Uint8Array([7, 8, 9])], { type: "image/webp" }),
        width: 200,
        height: 300,
      })),
  );
  const handle: CoverWorkerClientHandle = {
    api: { encodeCoverWebp },
    isBroken: () => broken,
    dispose,
  };
  return {
    handle,
    encodeCoverWebp,
    dispose,
    setBroken: (next: boolean) => {
      broken = next;
    },
  };
}

describe("CoverExtractionSchedulerCore", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(async () => {
    await resetTestDb();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function seedEnabledRoot(folderId = "root-1") {
    await db.driveSyncRoots.put({
      folderId,
      folderName: "Comics",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    });
  }

  function createBaseDeps(
    zipBytes: Uint8Array,
    overrides: Partial<CoverExtractionSchedulerDeps> = {},
  ): CoverExtractionSchedulerDeps {
    const session: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.token",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    return {
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(db),
      seriesRepo: new DexieSeriesRepository(db),
      volumesRepo: new DexieVolumesRepository(db),
      zipIndexCacheRepo: new DexieZipIndexCacheRepository(db),
      googleAuthBridge: {
        getCachedSession: () => session,
      },
      createRangeReader: (volume) =>
        createMemoryReader(zipBytes, `gdrive:${volume.driveFileId}`),
      createWorkerClient: () => createMockWorkerClient().handle,
      logger: createDiagnosticLogger(),
      now: () => 10_000,
      sleep: async () => undefined,
      ...overrides,
    };
  }

  it("background-lowは①代表表紙巻→②収録巻→孤立巻の順で167ms開始間隔処理し、viewport-highは0ms優先・画面外降格・待機即時起床すること (AC-COV-02, AC-COV-03)", async () => {
    await seedEnabledRoot();
    const zipBytes = makeZipBytes();

    await db.series.bulkPut([
      makeSeries({ id: "s-old", title: "旧作", lastReadAt: 1000 }),
      makeSeries({
        id: "s-recent",
        title: "最近",
        lastReadAt: 5000,
        representativeVolumeId: "v-rec-2",
      }),
    ]);

    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-rec-1",
        seriesId: "s-recent",
        volumeNumber: 1,
        driveFileId: "df-rec-1",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-rec-2",
        seriesId: "s-recent",
        volumeNumber: 2,
        driveFileId: "df-rec-2",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-old-1",
        seriesId: "s-old",
        volumeNumber: 1,
        driveFileId: "df-old-1",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-orphan",
        seriesId: "s-missing",
        volumeNumber: 1,
        driveFileId: "df-orphan",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-already-error",
        seriesId: "s-old",
        volumeNumber: 2,
        driveFileId: "df-err",
        coverStatus: "error",
      }),
    ]);

    let nowMs = 1_000;
    const sleepCalls: number[] = [];
    const processedOrder: string[] = [];
    const sleepGates: Array<{
      ms: number;
      signal: AbortSignal;
      resolve: () => void;
    }> = [];

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        now: () => nowMs,
        sleep: (ms, signal) => {
          sleepCalls.push(ms);
          return new Promise<void>((resolve) => {
            if (signal.aborted) {
              resolve();
              return;
            }
            const onAbort = () => resolve();
            signal.addEventListener("abort", onAbort, { once: true });
            sleepGates.push({
              ms,
              signal,
              resolve: () => {
                signal.removeEventListener("abort", onAbort);
                nowMs += ms;
                resolve();
              },
            });
          });
        },
        createRangeReader: (volume) => {
          processedOrder.push(volume.id);
          return createMemoryReader(zipBytes, `gdrive:${volume.driveFileId}`);
        },
      }),
    );

    const volumeEvents: CoverExtractionVolumeUpdateEvent[] = [];
    const unsubVol = scheduler.subscribeVolumeUpdated((ev) =>
      volumeEvents.push(ev),
    );

    // 初期は v-orphan を viewport-high に設定 → その後すぐ v-old-1 へ変更（v-orphan は画面外降格）
    scheduler.setViewportVolumeIds("bookshelf", new Set(["v-orphan"]));
    scheduler.setViewportVolumeIds("bookshelf", new Set(["v-old-1"]));
    // 初期 syncQueue 起動（最初の 1 冊 v-old-1 は viewport-high 0ms で即処理、次に v-rec-2 の前の 167ms スリープで待機）
    await scheduler.syncQueue();

    // 1冊目 (v-old-1) 投入後、background-low (v-rec-2) の前に 167ms 待機に入るはず
    await vi.waitFor(() => {
      expect(processedOrder).toEqual(["v-old-1"]);
      expect(sleepGates).toHaveLength(1);
    });
    expect(sleepCalls).toEqual([167]);

    // 167ms 待機中に v-rec-1 を series-detail で viewport-high 昇格 → タイマー即時起床で v-rec-1 が 0ms 実行されること
    scheduler.setViewportVolumeIds("series-detail", new Set(["v-rec-1"]));
    await vi.waitFor(() => {
      expect(processedOrder).toEqual(["v-old-1", "v-rec-1"]);
      expect(sleepGates).toHaveLength(2);
    });

    // 以降の background-low スリープを順次消化（残りは代表表紙 v-rec-2 → 孤立巻 v-orphan の順、error 巻は自動投入されない）
    sleepGates[1]!.resolve();
    await vi.waitFor(() => {
      expect(processedOrder).toEqual(["v-old-1", "v-rec-1", "v-rec-2"]);
      expect(sleepGates).toHaveLength(3);
    });

    sleepGates[2]!.resolve();
    const finalSnap = await waitForIdle(scheduler);

    expect(processedOrder).toEqual([
      "v-old-1",
      "v-rec-1",
      "v-rec-2",
      "v-orphan",
    ]);
    expect(finalSnap).toMatchObject({
      phase: "idle",
      totalCount: 5,
      readyCount: 4,
      pendingCount: 0,
      errorCount: 1,
      activeVolumeId: null,
    });
    expect(volumeEvents).toHaveLength(4);
    expect(volumeEvents.every((e) => e.coverStatus === "ready")).toBe(true);

    // updatedAt が一切汚染されていないこと
    const updatedVol = await db.volumes.get("v-rec-2");
    expect(updatedVol?.updatedAt).toBe(1500);

    unsubVol();
    scheduler.dispose();
  });

  it("zipIndexCacheの0RTT再利用・還元保存・破損キャッシュ1回限り自己修復・非一致サイズリーダー時のスキップが動作すること (AC-COV-04)", async () => {
    await seedEnabledRoot();
    const zipBytes = makeZipBytes();
    const zipIndexCacheRepo = new DexieZipIndexCacheRepository(db);

    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-miss",
        driveFileId: "df-miss",
        md5Checksum: "md5-miss",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-hit",
        driveFileId: "df-hit",
        md5Checksum: null,
        volumeNumber: 2,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-repair",
        driveFileId: "df-repair",
        md5Checksum: "md5-repair",
        volumeNumber: 3,
      }),
      makeVolume(zipBytes.byteLength + 999, {
        id: "v-mock-size",
        driveFileId: "df-mock-size",
        md5Checksum: "md5-mock",
        volumeNumber: 4,
      }),
    ]);

    const readsByVolume = new Map<string, number>();

    // v-hit 用に有効キャッシュを先行投入
    const validEntries = [
      {
        pageIndex: 0,
        entryName: "001.jpg",
        entryNameByteLength: 7,
        compressionMethod: 0 as const,
        compressedSize: 4,
        uncompressedSize: 4,
        localHeaderOffset: 0,
        physicalEnd: 37 + 4,
        crc32: 0,
      },
    ];
    await zipIndexCacheRepo.put(
      `gdrive:df-hit:${zipBytes.byteLength}`,
      validEntries,
    );

    // v-repair 用に壊れたオフセットのキャッシュを先行投入（LFH シグネチャ不一致で CORRUPT_ZIP → 1回自己修復）
    await zipIndexCacheRepo.put("gdrive:df-repair:md5-repair", [
      {
        ...validEntries[0]!,
        localHeaderOffset: 10,
        physicalEnd: 50,
      },
    ]);

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        zipIndexCacheRepo,
        createRangeReader: (volume) => {
          const spy = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: spy.sourceId,
            totalSize: spy.totalSize,
            async readRange(offset, length, signal) {
              readsByVolume.set(
                volume.id,
                (readsByVolume.get(volume.id) ?? 0) + 1,
              );
              return spy.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    await scheduler.syncQueue();
    const snap = await waitForIdle(scheduler);
    expect(snap.readyCount).toBe(4);
    expect(snap.errorCount).toBe(0);

    // v-miss: 1回目 parseZipDirectory + 2回目 readCompressedPageSlice = 2 RTT、かつ zipIndexCache へ還元保存
    expect(readsByVolume.get("v-miss")).toBe(2);
    expect(
      await zipIndexCacheRepo.get("gdrive:df-miss:md5-miss"),
    ).not.toBeNull();

    // v-hit: zipIndexCache ヒットにより parseZipDirectory 省略 = 1 RTT (0 RTT 目次)
    expect(readsByVolume.get("v-hit")).toBe(1);

    // v-repair: キャッシュ由来LFH失敗(1) → delete → 再 parseZipDirectory(2) → 正常LFH取得(3)
    expect(readsByVolume.get("v-repair")).toBe(3);
    const repairedCache = await zipIndexCacheRepo.get(
      "gdrive:df-repair:md5-repair",
    );
    expect(repairedCache?.[0]?.localHeaderOffset).toBe(0);

    // v-mock-size: reader.totalSize !== volume.fileSize のため zipIndexCache を読み書きしない
    expect(
      await zipIndexCacheRepo.get("gdrive:df-mock-size:md5-mock"),
    ).toBeNull();

    scheduler.dispose();
  });

  it("429/403 Rate Limitで即座に並列3→1へ減速・兄弟タスクをpending復帰し5s→15s→45s段階クールダウン・超過時pending待機停止・20冊連続成功で並列3自動回復すること (AC-COV-06)", async () => {
    await seedEnabledRoot();
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));

    // 25 冊投入（1..20 で並列 1→3 回復、21..25 で並列 3 再開を観測）
    const volumes = Array.from({ length: 25 }, (_, i) =>
      makeVolume(zipBytes.byteLength, {
        id: `v-rl-${String(i + 1).padStart(2, "0")}`,
        driveFileId: `df-rl-${String(i + 1).padStart(2, "0")}`,
        volumeNumber: i + 1,
      }),
    );
    await db.volumes.bulkPut(volumes);

    const logger = createDiagnosticLogger();
    const backoffWaits: number[] = [];
    const phasesSeen: string[] = [];
    let currentTime = 1_000;

    // フェーズ 1: 並列 3 が起動した瞬間に v-rl-01 が 429、兄弟 v-rl-02 / v-rl-03 がインフライト待機中
    const siblingSignals: AbortSignal[] = [];
    const threeInFlight = createDeferred<void>();
    const releaseFirst429 = createDeferred<void>();
    let initialReads = 0;
    let phase:
      "initial-burst" | "exhaust-stages" | "post-resume-check" | "recover-20" =
      "initial-burst";
    let inFlightNow = 0;
    let maxConcurrencyDuringPostResume = 0;
    let maxConcurrencyAfter20 = 0;
    let completedCountAtMeasure = 0;
    const holdAfter20Gate = createDeferred<void>();
    const reached3After20 = createDeferred<void>();
    const heldIdsAfter20 = new Set<string>();

    // 21..23 の並列 3 同時インフライトを確実に計測するためのゲート
    const baseVolumesRepo = new DexieVolumesRepository(db);
    const saveCoverErrorSpy = vi.spyOn(baseVolumesRepo, "saveCoverError");

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        volumesRepo: baseVolumesRepo,
        now: () => currentTime,
        sleep: async (ms) => {
          currentTime += ms;
          if (ms >= 1_000) {
            backoffWaits.push(ms);
          }
        },
        createRangeReader: (volume) => {
          const spy = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: spy.sourceId,
            totalSize: spy.totalSize,
            async readRange(offset, length, signal) {
              inFlightNow += 1;
              try {
                if (phase === "initial-burst") {
                  initialReads += 1;
                  if (volume.id !== "v-rl-01" && signal) {
                    siblingSignals.push(signal);
                  }
                  if (initialReads === 3) {
                    threeInFlight.resolve();
                  }
                  if (volume.id === "v-rl-01") {
                    await releaseFirst429.promise;
                    phase = "exhaust-stages";
                    throw new ZipArchiveError("READ_ERROR", "429", undefined, {
                      httpStatus: 429,
                      isRateLimited: true,
                    });
                  }
                  // 兄弟タスクは abort を待つ
                  return await new Promise<Uint8Array>((_resolve, reject) => {
                    signal?.addEventListener(
                      "abort",
                      () => reject(new DOMException("Aborted", "AbortError")),
                      { once: true },
                    );
                  });
                }

                if (phase === "exhaust-stages") {
                  // Stage 2 (15s) -> Stage 3 (45s) -> Stage > 3 (transientSuspended) を 403 RL で連続発生
                  throw new ZipArchiveError("READ_ERROR", "403 RL", undefined, {
                    httpStatus: 403,
                    isRateLimited: true,
                  });
                }

                if (phase === "post-resume-check") {
                  maxConcurrencyDuringPostResume = Math.max(
                    maxConcurrencyDuringPostResume,
                    inFlightNow,
                  );
                  // 1 冊目を成功させた後、2 冊目で一旦 429 を起こし consecutiveRateLimitSuccesses リセット確認
                  if (volume.id === "v-rl-02") {
                    phase = "recover-20";
                    throw new ZipArchiveError("READ_ERROR", "429", undefined, {
                      httpStatus: 429,
                      isRateLimited: true,
                    });
                  }
                  return await spy.readRange(offset, length, signal);
                }

                // phase === "recover-20":
                // v-rl-02 .. v-rl-21 の 20 冊連続成功中は並列 1、v-rl-22 .. v-rl-24 は並列 3 に回復するはず
                if (completedCountAtMeasure < 21) {
                  maxConcurrencyDuringPostResume = Math.max(
                    maxConcurrencyDuringPostResume,
                    inFlightNow,
                  );
                } else {
                  maxConcurrencyAfter20 = Math.max(
                    maxConcurrencyAfter20,
                    inFlightNow,
                  );
                  if (
                    !heldIdsAfter20.has(volume.id) &&
                    heldIdsAfter20.size < 3
                  ) {
                    heldIdsAfter20.add(volume.id);
                    if (heldIdsAfter20.size === 3) {
                      reached3After20.resolve();
                    }
                    await holdAfter20Gate.promise;
                  }
                }
                return await spy.readRange(offset, length, signal);
              } finally {
                inFlightNow -= 1;
              }
            },
          };
        },
      }),
    );

    scheduler.subscribeProgress((s) => phasesSeen.push(s.phase));
    scheduler.subscribeVolumeUpdated((ev) => {
      if (ev.coverStatus === "ready") {
        completedCountAtMeasure += 1;
      }
    });

    // 初期3並列を確実に同時起動するため viewport-high に 3 冊設定
    scheduler.setViewportVolumeIds(
      "bookshelf",
      new Set(["v-rl-01", "v-rl-02", "v-rl-03"]),
    );
    await scheduler.syncQueue();
    await threeInFlight.promise;
    expect(siblingSignals).toHaveLength(2);

    // v-rl-01 に 429 を発生させると兄弟 2 冊が同期 abort され、5s -> 15s -> 45s 超過で transientSuspended (idle, pending 維持) になる
    releaseFirst429.resolve();
    const suspendedSnap = await waitForIdle(scheduler);

    expect(siblingSignals.every((s) => s.aborted)).toBe(true);
    expect(phasesSeen).toContain("backoff");
    expect(backoffWaits).toEqual([5_000, 15_000, 45_000]);
    expect(saveCoverErrorSpy).not.toHaveBeenCalled();
    expect(suspendedSnap).toMatchObject({
      phase: "idle",
      totalCount: 25,
      readyCount: 0,
      pendingCount: 25,
      errorCount: 0,
      activeVolumeId: null,
    });
    expect((await db.volumes.get("v-rl-01"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-rl-02"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-rl-03"))?.coverStatus).toBe("pending");

    // 非機密 warn ログ確認（stage/cooldownMs/concurrency=1 および reason=rate-limit-exhausted、volumeId/driveFileId 非露出）
    const warnLogs = logger
      .getEntries()
      .filter((e) => e.level === "warn" && e.scope === "cover");
    expect(
      warnLogs.some(
        (e) =>
          e.detail?.includes("stage=1") &&
          e.detail?.includes("cooldownMs=5000") &&
          e.detail?.includes("concurrency=1"),
      ),
    ).toBe(true);
    expect(
      warnLogs.some((e) => e.detail?.includes("reason=rate-limit-exhausted")),
    ).toBe(true);
    expect(
      warnLogs.every(
        (e) => !e.detail?.includes("v-rl-") && !e.detail?.includes("df-rl-"),
      ),
    ).toBe(true);

    // 復帰: syncQueue() で transientSuspended 解除＆stage=0 リセット、ただし並列 1 のまま安全再開
    // v-rl-01 成功 -> v-rl-02 で 429 (Stage 1 = 5000ms のみ、連続成功カウンタ 0 リセット) -> v-rl-02..v-rl-21 の 20 冊連続成功後に並列 3 回復！
    backoffWaits.length = 0;
    phase = "post-resume-check";
    scheduler.setViewportVolumeIds(
      "bookshelf",
      new Set(volumes.map((v) => v.id)),
    );
    await scheduler.syncQueue();

    await reached3After20.promise;
    expect(maxConcurrencyDuringPostResume).toBe(1);
    expect(maxConcurrencyAfter20).toBe(3);
    expect(backoffWaits).toEqual([5_000]);

    holdAfter20Gate.resolve();
    const finalSnap = await waitForIdle(scheduler);
    expect(finalSnap).toMatchObject({
      phase: "idle",
      totalCount: 25,
      readyCount: 25,
      pendingCount: 0,
      errorCount: 0,
    });
    expect(saveCoverErrorSpy).not.toHaveBeenCalled();

    scheduler.dispose();
  });

  it("未認証時はpending維持でpause('unauthenticated')し、有効セッション下401や恒久エラーは当該巻のみerror化すること (AC-COV-06)", async () => {
    await seedEnabledRoot();
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-unauth",
        driveFileId: "df-unauth",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-401-active-session",
        driveFileId: "df-401",
        volumeNumber: 2,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-oob-page",
        driveFileId: "df-oob",
        volumeNumber: 3,
        coverPageIndex: 99,
      }),
    ]);

    let currentSession: GoogleAuthSession | null = null;
    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        googleAuthBridge: {
          getCachedSession: () => currentSession,
        },
        createRangeReader: (volume) => {
          if (volume.id === "v-unauth" && currentSession === null) {
            return {
              sourceId: `gdrive:${volume.driveFileId}`,
              totalSize: volume.fileSize,
              async readRange() {
                throw new ZipArchiveError("READ_ERROR", "auth req", undefined, {
                  isUnauthorized: true,
                });
              },
            };
          }
          if (volume.id === "v-401-active-session") {
            return {
              sourceId: `gdrive:${volume.driveFileId}`,
              totalSize: volume.fileSize,
              async readRange() {
                throw new ZipArchiveError("READ_ERROR", "401", undefined, {
                  httpStatus: 401,
                  isUnauthorized: true,
                });
              },
            };
          }
          return createMemoryReader(zipBytes, `gdrive:${volume.driveFileId}`);
        },
      }),
    );

    await scheduler.syncQueue();
    const pausedSnap = await waitForIdle(
      scheduler,
      (s) => s.phase === "paused",
    );
    expect(pausedSnap.pauseReasons).toEqual(["unauthenticated"]);
    expect((await db.volumes.get("v-unauth"))?.coverStatus).toBe("pending");

    // セッション回復後に syncQueue() を呼ぶと "unauthenticated" が自動解除されて続行されること
    currentSession = {
      email: "user@example.com",
      accessToken: "ya29.recovered",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    await scheduler.syncQueue();
    const doneSnap = await waitForIdle(scheduler);

    expect(doneSnap).toMatchObject({
      phase: "idle",
      totalCount: 3,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 2,
      pauseReasons: [],
    });
    expect((await db.volumes.get("v-unauth"))?.coverStatus).toBe("ready");
    expect((await db.volumes.get("v-401-active-session"))?.coverStatus).toBe(
      "error",
    );
    expect((await db.volumes.get("v-oob-page"))?.coverStatus).toBe("error");

    scheduler.dispose();
  });

  it("pause/resumeによる同期abort()・複数理由管理・syncQueue並列直列化・ルート無効化時即時abort()・retryFailedCoversが動作すること (AC-COV-07)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-1",
        driveFileId: "df-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-2",
        driveFileId: "df-2",
        volumeNumber: 2,
        coverStatus: "error",
      }),
    ]);

    const readStarted = createDeferred<AbortSignal>();
    const readSignals: AbortSignal[] = [];
    let blockFirstRead = true;

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: (volume) => {
          const spy = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: spy.sourceId,
            totalSize: spy.totalSize,
            async readRange(offset, length, signal) {
              if (signal) {
                readSignals.push(signal);
              }
              if (blockFirstRead && volume.id === "v-1") {
                blockFirstRead = false;
                readStarted.resolve(signal!);
                return new Promise<Uint8Array>((_resolve, reject) => {
                  signal?.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                });
              }
              return spy.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    // 並列 syncQueue() 呼び出し
    await Promise.all([scheduler.syncQueue(), scheduler.syncQueue()]);
    const firstSignal = await readStarted.promise;
    expect(firstSignal.aborted).toBe(false);

    // pause("reader") で進行中 fetch が同期 abort され pending 維持、さらに "drive-sync" 追加
    scheduler.pause("reader");
    scheduler.pause("reader"); // 重複呼び出しは冪等
    scheduler.pause("drive-sync");
    expect(firstSignal.aborted).toBe(true);
    expect(scheduler.getSnapshot().phase).toBe("paused");
    expect(scheduler.getSnapshot().pauseReasons).toEqual([
      "reader",
      "drive-sync",
    ]);

    // "reader" だけ解除しても "drive-sync" が残っているため一時停止維持
    scheduler.resume("reader");
    expect(scheduler.getSnapshot().phase).toBe("paused");

    // 存在しない reason の resume は無害
    scheduler.resume("test-harness");

    // ルートを無効化して syncQueue → 対象 0 件になる
    await db.driveSyncRoots.update("root-1", { enabled: 0 });
    await scheduler.syncQueue();
    expect(scheduler.getSnapshot().totalCount).toBe(0);
    expect(scheduler.getSnapshot().phase).toBe("idle");

    // ルート再有効化 & "drive-sync" 解除 → v-1 が完了する
    await db.driveSyncRoots.update("root-1", { enabled: 1 });
    await scheduler.syncQueue();
    scheduler.resume("drive-sync");
    await waitForIdle(scheduler);
    expect((await db.volumes.get("v-1"))?.coverStatus).toBe("ready");

    // retryFailedCovers: v-2 について "pending" イベントを即時配信し、再抽出で ready になること
    const updatedEvents: CoverExtractionVolumeUpdateEvent[] = [];
    scheduler.subscribeVolumeUpdated((ev) => updatedEvents.push(ev));

    const retriedCount = await scheduler.retryFailedCovers({ seriesId: "s-1" });
    expect(retriedCount).toBe(1);
    expect(updatedEvents[0]).toEqual({
      volumeId: "v-2",
      seriesId: "s-1",
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });

    await waitForIdle(scheduler);
    expect((await db.volumes.get("v-2"))?.coverStatus).toBe("ready");

    scheduler.dispose();
  });

  it("進行中activeVolumeIdのルート無効化時即時abort()・破損Worker自動再生成・resetForTest・デフォルトsleep・NoopSchedulerが動作すること (AC-COV-07, AC-COV-08)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-active",
        driveFileId: "df-active",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-worker-recover",
        driveFileId: "df-w",
        volumeNumber: 2,
      }),
    ]);

    const firstReadGate = createDeferred<AbortSignal>();
    let blockActive = true;
    let workerCreations = 0;
    const createdWorkers: Array<ReturnType<typeof createMockWorkerClient>> = [];

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        sleep: undefined, // デフォルト sleep を使用
        now: undefined, // デフォルト Date.now を使用
        logger: undefined, // デフォルト diagnosticLogger を使用
        createWorkerClient: () => {
          workerCreations += 1;
          const idx = workerCreations;
          const mock = createMockWorkerClient(async () => {
            if (idx === 1) {
              mock.setBroken(true);
              throw new ZipArchiveError("DECODE_FAILED", "worker crashed");
            }
            return {
              blob: new Blob([new Uint8Array([1, 2])], { type: "image/webp" }),
              width: 100,
              height: 150,
            };
          });
          createdWorkers.push(mock);
          return mock.handle;
        },
        createRangeReader: (volume): RandomAccessReader => {
          const spy = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: spy.sourceId,
            totalSize: spy.totalSize,
            async readRange(offset, length, signal) {
              if (blockActive && volume.id === "v-active") {
                blockActive = false;
                firstReadGate.resolve(signal!);
                return new Promise<Uint8Array>((_resolve, reject) => {
                  signal?.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                });
              }
              return spy.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    await scheduler.syncQueue();
    const activeSignal = await firstReadGate.promise;

    // 進行中の巻が有効なまま syncQueue() を再実行しても二重エンキュー・abort されないこと
    await scheduler.syncQueue();
    expect(activeSignal.aborted).toBe(false);

    // 所属ルートを無効化して syncQueue() → 即時 abort() されること
    await db.driveSyncRoots.update("root-1", { enabled: 0 });
    await scheduler.syncQueue();
    expect(activeSignal.aborted).toBe(true);

    // ルート再有効化 → v-active は worker1 クラッシュで error 化、v-worker-recover で worker2 が再生成されて成功すること
    await db.driveSyncRoots.update("root-1", { enabled: 1 });
    scheduler.setViewportVolumeIds(
      "bookshelf",
      new Set(["v-active", "v-worker-recover"]),
    );
    await scheduler.syncQueue();
    await waitForIdle(scheduler);

    expect(workerCreations).toBe(2);
    expect(createdWorkers[0]?.dispose).toHaveBeenCalledTimes(1);
    expect((await db.volumes.get("v-active"))?.coverStatus).toBe("error");
    expect((await db.volumes.get("v-worker-recover"))?.coverStatus).toBe(
      "ready",
    );

    // resetForTest() で全状態初期化
    await scheduler.resetForTest();
    expect(scheduler.getSnapshot()).toEqual({
      phase: "idle",
      totalCount: 0,
      readyCount: 0,
      pendingCount: 0,
      errorCount: 0,
      activeVolumeId: null,
      pauseReasons: [],
    });

    // dispose 後の操作は無害にスキップされること
    scheduler.dispose();
    scheduler.pause("reader");
    scheduler.resume("reader");
    scheduler.setViewportVolumeIds("bookshelf", new Set(["v-1"]));
    await scheduler.syncQueue();
    expect(await scheduler.retryFailedCovers()).toBe(0);

    // NoopCoverExtractionScheduler の全メソッド検証
    const noop = new NoopCoverExtractionScheduler();
    await noop.syncQueue();
    noop.setViewportVolumeIds("bookshelf", new Set(["v-1"]));
    noop.pause("reader");
    noop.resume("reader");
    expect(await noop.retryFailedCovers()).toBe(0);
    expect(noop.getSnapshot().phase).toBe("idle");
    const unsub1 = noop.subscribeProgress(() => undefined);
    const unsub2 = noop.subscribeVolumeUpdated(() => undefined);
    unsub1();
    unsub2();
    await noop.resetForTest();
    noop.dispose();
  });

  it("defaultAbortableSleep・スロットル待機中pause・事前スキップ・DECODE_FAILED自己修復・非Error例外・sync中dispose・実行中resetForTestを網羅すること (AC-COV-08)", async () => {
    // 1. defaultAbortableSleep: ms<=0 / 既abort / 通常タイマー完了 / 途中abort
    const preAborted = new AbortController();
    preAborted.abort();
    await defaultAbortableSleep(0, new AbortController().signal);
    await defaultAbortableSleep(50, preAborted.signal);

    vi.useFakeTimers();
    const normalSleep = defaultAbortableSleep(
      100,
      new AbortController().signal,
    );
    vi.advanceTimersByTime(100);
    await normalSleep;

    const midAbortCtrl = new AbortController();
    const midSleep = defaultAbortableSleep(1000, midAbortCtrl.signal);
    midAbortCtrl.abort();
    await midSleep;
    vi.useRealTimers();

    // 2. 事前スキップ（getById 時点で ready 変化）＋ DECODE_FAILED キャッシュ自己修復 ＋ 非 Error 例外 ＋ saveCoverReady/saveCoverError が null を返す整合ガード
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    const zipIndexCacheRepo = new DexieZipIndexCacheRepository(db);
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-pre-ready",
        driveFileId: "df-pre-ready",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-decode-repair",
        driveFileId: "df-decode-repair",
        md5Checksum: "md5-dr",
        volumeNumber: 2,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-string-err",
        driveFileId: "df-str-err",
        volumeNumber: 3,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-stale-save",
        driveFileId: "df-stale",
        volumeNumber: 4,
      }),
    ]);

    await zipIndexCacheRepo.put("gdrive:df-decode-repair:md5-dr", [
      {
        pageIndex: 0,
        entryName: "001.jpg",
        entryNameByteLength: 7,
        compressionMethod: 0,
        compressedSize: 4,
        uncompressedSize: 4,
        localHeaderOffset: 0,
        physicalEnd: 41,
        crc32: 0,
      },
    ]);

    let decodeRepairCount = 0;
    const baseVolumesRepo = new DexieVolumesRepository(db);
    const wrappedVolumesRepo: CoverExtractionSchedulerDeps["volumesRepo"] = {
      getById: async (id) => {
        if (id === "v-pre-ready") {
          await db.volumes.update("v-pre-ready", { coverStatus: "ready" });
        }
        return baseVolumesRepo.getById(id);
      },
      listVisibleByEnabledRoots: (ids) =>
        baseVolumesRepo.listVisibleByEnabledRoots(ids),
      saveCoverReady: async (input) => {
        if (input.volumeId === "v-stale-save") {
          return null;
        }
        return baseVolumesRepo.saveCoverReady(input);
      },
      saveCoverError: async (input) => {
        if (input.volumeId === "v-string-err") {
          return null;
        }
        return baseVolumesRepo.saveCoverError(input);
      },
      resetErrorCoversToPending: (input) =>
        baseVolumesRepo.resetErrorCoversToPending(input),
      resetSeriesCoversToPending: (input) =>
        baseVolumesRepo.resetSeriesCoversToPending(input),
    };

    const scheduler1 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: wrappedVolumesRepo,
        zipIndexCacheRepo,
        createWorkerClient: () =>
          createMockWorkerClient(async () => {
            decodeRepairCount += 1;
            if (decodeRepairCount === 1) {
              throw new ZipArchiveError("DECODE_FAILED", "stale decode");
            }
            return {
              blob: new Blob([new Uint8Array([1, 2])], { type: "image/webp" }),
              width: 100,
              height: 100,
            };
          }).handle,
        createRangeReader: (volume) => {
          if (volume.id === "v-string-err") {
            return {
              sourceId: `gdrive:${volume.driveFileId}`,
              totalSize: volume.fileSize,
              async readRange() {
                throw "non-error-string-failure";
              },
            };
          }
          return createMemoryReader(zipBytes, `gdrive:${volume.driveFileId}`);
        },
      }),
    );

    await scheduler1.syncQueue();
    await waitForIdle(scheduler1);
    expect((await db.volumes.get("v-decode-repair"))?.coverStatus).toBe(
      "ready",
    );
    scheduler1.dispose();
    scheduler1.dispose(); // 2回目 dispose は冪等

    // 3. スロットル待機中に pause() で throttleAbortController.abort() ＋ 実行中ループありで resetForTest()
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-t1",
        driveFileId: "df-t1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-t2",
        driveFileId: "df-t2",
        volumeNumber: 2,
      }),
    ]);

    const throttleStarted = createDeferred<AbortSignal>();
    const scheduler2 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        now: () => 5_000,
        sleep: (_ms, signal) => {
          throttleStarted.resolve(signal);
          return new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        },
      }),
    );

    await scheduler2.syncQueue();
    const throttleSignal = await throttleStarted.promise;
    expect(throttleSignal.aborted).toBe(false);
    scheduler2.pause("reader");
    expect(throttleSignal.aborted).toBe(true);

    // 実行中ループ中に resetForTest() を呼んで安全に停止待機できること
    scheduler2.resume("reader");
    await scheduler2.resetForTest();
    expect(scheduler2.getSnapshot().phase).toBe("idle");

    // 4. syncQueue の DB 読込中に dispose() された場合は安全に中断すること
    const rootsGate = createDeferred<void>();
    const scheduler3 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        driveSyncRootsRepo: {
          listActive: async () => {
            await rootsGate.promise;
            return [];
          },
        },
      }),
    );
    const pendingSync = scheduler3.syncQueue();
    scheduler3.dispose();
    rootsGate.resolve();
    await pendingSync;
    expect(scheduler3.getSnapshot().totalCount).toBe(0);

    // 5. 非代表巻が active 中の setViewportVolumeIds + viewport-high 巻の中断復帰 + await 解決直後の assertEpochActive 中断 + getById 例外
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-rep",
        driveFileId: "df-rep",
        volumeNumber: 1,
        coverStatus: "ready",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-other-1",
        driveFileId: "df-other-1",
        volumeNumber: 2,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-get-err",
        driveFileId: "df-get-err",
        volumeNumber: 3,
      }),
    ]);

    const encodeGate = createDeferred<void>();
    const encodeStarted = createDeferred<void>();
    let firstEncode = true;
    const baseRepo2 = new DexieVolumesRepository(db);
    const scheduler4 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: async (id) => {
            if (id === "v-get-err") {
              throw new Error("db read failure");
            }
            return baseRepo2.getById(id);
          },
          listVisibleByEnabledRoots: (ids) =>
            baseRepo2.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseRepo2.saveCoverReady(input),
          saveCoverError: (input) => baseRepo2.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo2.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo2.resetSeriesCoversToPending(input),
        },
        createWorkerClient: () =>
          createMockWorkerClient(async () => {
            if (firstEncode) {
              firstEncode = false;
              encodeStarted.resolve();
              await encodeGate.promise;
            }
            return {
              blob: new Blob([new Uint8Array([1, 2])], { type: "image/webp" }),
              width: 100,
              height: 100,
            };
          }).handle,
      }),
    );

    scheduler4.setViewportVolumeIds("bookshelf", new Set(["v-other-1"]));
    await scheduler4.syncQueue();
    await encodeStarted.promise;

    // 非代表巻 v-other-1 が active 中に setViewportVolumeIds を再呼び出し（otherOrder の active スキップ分岐）
    scheduler4.setViewportVolumeIds("bookshelf", new Set(["v-other-1"]));
    // encodeCoverWebp が通常解決した直後に assertEpochActive で中断し、viewport-high へ先頭復帰すること
    scheduler4.pause("reader");
    encodeGate.resolve();
    await vi.waitFor(() => {
      expect(scheduler4.getSnapshot().activeVolumeId).toBeNull();
    });

    // 再開すると v-other-1 が完了し、続く v-get-err は getById 例外でも安全に処理完了して idle に戻ること
    scheduler4.resume("reader");
    await waitForIdle(scheduler4);
    expect((await db.volumes.get("v-other-1"))?.coverStatus).toBe("ready");
    scheduler4.dispose();
  });

  it("background-lowスロットル待機中にsyncQueue()で全ルート無効化・空キュー化してもundefined実行せず安全にidleへ遷移すること", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-1",
        driveFileId: "df-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-2",
        driveFileId: "df-2",
        volumeNumber: 2,
      }),
    ]);

    const baseVolumesRepo = new DexieVolumesRepository(db);
    const getByIdArgs: Array<string | undefined> = [];
    const throttleStarted = createDeferred<AbortSignal>();
    const manualSleepRelease = createDeferred<void>();

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        now: () => 5_000,
        volumesRepo: {
          getById: async (id) => {
            getByIdArgs.push(id);
            return baseVolumesRepo.getById(id);
          },
          listVisibleByEnabledRoots: (ids) =>
            baseVolumesRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseVolumesRepo.saveCoverReady(input),
          saveCoverError: (input) => baseVolumesRepo.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseVolumesRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseVolumesRepo.resetSeriesCoversToPending(input),
        },
        sleep: (_ms, signal) => {
          throttleStarted.resolve(signal);
          return new Promise<void>((resolve) => {
            const onAbort = () => resolve();
            signal.addEventListener("abort", onAbort, { once: true });
            void manualSleepRelease.promise.then(() => {
              signal.removeEventListener("abort", onAbort);
              resolve();
            });
          });
        },
      }),
    );

    await scheduler.syncQueue();
    const throttleSignal = await throttleStarted.promise;
    expect(throttleSignal.aborted).toBe(false);

    // スロットル待機中に全ルート無効化 → syncQueue() で空キュー化
    await db.driveSyncRoots.update("root-1", { enabled: 0 });
    await scheduler.syncQueue();

    // スロットル待機が即座に中断され、idle へ遷移して getById(undefined) が呼ばれないこと
    expect(throttleSignal.aborted).toBe(true);
    manualSleepRelease.resolve();
    const finalSnap = await waitForIdle(scheduler);
    expect(finalSnap).toMatchObject({
      phase: "idle",
      totalCount: 0,
      readyCount: 0,
      pendingCount: 0,
      errorCount: 0,
      activeVolumeId: null,
    });
    expect(getByIdArgs).toEqual(["v-1"]);
    expect(getByIdArgs).not.toContain(undefined);

    scheduler.dispose();
  });

  it("saveCoverReady/saveCoverError待機中にsyncQueue()やdispose()が並走しても二重計上・ゴースト計上・破棄後更新が起きないこと", async () => {
    const zipBytes = makeZipBytes();

    // ① saveCoverReady 待機中に syncQueue() が完了した場合（二重計上なし）
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-ready-race",
        driveFileId: "df-ready-race",
        volumeNumber: 1,
      }),
    );

    const baseRepo1 = new DexieVolumesRepository(db);
    const readySaveStarted = createDeferred<void>();
    const readySaveGate = createDeferred<void>();
    const scheduler1 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: (id) => baseRepo1.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo1.listVisibleByEnabledRoots(ids),
          saveCoverReady: async (input) => {
            const saved = await baseRepo1.saveCoverReady(input);
            readySaveStarted.resolve();
            await readySaveGate.promise;
            return saved;
          },
          saveCoverError: (input) => baseRepo1.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo1.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo1.resetSeriesCoversToPending(input),
        },
      }),
    );

    await scheduler1.syncQueue();
    await readySaveStarted.promise;
    // DB は既に ready になっているため syncQueue() が readyCount: 1 を反映する
    await scheduler1.syncQueue();
    readySaveGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snap1 = await waitForIdle(scheduler1);
    expect(snap1).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    scheduler1.dispose();

    // ② saveCoverError 待機中に syncQueue() でルート無効化された場合（ゴースト計上なし）
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-err-race",
        driveFileId: "df-err-race",
        volumeNumber: 1,
      }),
    );

    const baseRepo2 = new DexieVolumesRepository(db);
    const errorSaveStarted = createDeferred<void>();
    const errorSaveGate = createDeferred<void>();
    const scheduler2 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: (id) => baseRepo2.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo2.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseRepo2.saveCoverReady(input),
          saveCoverError: async (input) => {
            const saved = await baseRepo2.saveCoverError(input);
            errorSaveStarted.resolve();
            await errorSaveGate.promise;
            return saved;
          },
          resetErrorCoversToPending: (input) =>
            baseRepo2.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo2.resetSeriesCoversToPending(input),
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange() {
            throw new ZipArchiveError("CORRUPT_ZIP", "broken zip");
          },
        }),
      }),
    );

    await scheduler2.syncQueue();
    await errorSaveStarted.promise;
    await db.driveSyncRoots.update("root-1", { enabled: 0 });
    await scheduler2.syncQueue();
    errorSaveGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snap2 = await waitForIdle(scheduler2);
    expect(snap2).toMatchObject({
      phase: "idle",
      totalCount: 0,
      readyCount: 0,
      pendingCount: 0,
      errorCount: 0,
    });
    scheduler2.dispose();

    // ③-a saveCoverReady 待機中に dispose() された場合（破棄後のカウント加算なし）
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-ready-dispose",
        driveFileId: "df-ready-dispose",
        volumeNumber: 1,
      }),
    );

    const baseRepo3 = new DexieVolumesRepository(db);
    const readyDisposeStarted = createDeferred<void>();
    const readyDisposeGate = createDeferred<void>();
    const scheduler3 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: (id) => baseRepo3.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo3.listVisibleByEnabledRoots(ids),
          saveCoverReady: async (input) => {
            const saved = await baseRepo3.saveCoverReady(input);
            readyDisposeStarted.resolve();
            await readyDisposeGate.promise;
            return saved;
          },
          saveCoverError: (input) => baseRepo3.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo3.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo3.resetSeriesCoversToPending(input),
        },
      }),
    );

    await scheduler3.syncQueue();
    await readyDisposeStarted.promise;
    scheduler3.dispose();
    readyDisposeGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scheduler3.getSnapshot().readyCount).toBe(0);

    // ③-b saveCoverError 待機中に dispose() された場合（破棄後のカウント加算なし）
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-err-dispose",
        driveFileId: "df-err-dispose",
        volumeNumber: 1,
      }),
    );

    const baseRepo4 = new DexieVolumesRepository(db);
    const errorDisposeStarted = createDeferred<void>();
    const errorDisposeGate = createDeferred<void>();
    const scheduler4 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: (id) => baseRepo4.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo4.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseRepo4.saveCoverReady(input),
          saveCoverError: async (input) => {
            const saved = await baseRepo4.saveCoverError(input);
            errorDisposeStarted.resolve();
            await errorDisposeGate.promise;
            return saved;
          },
          resetErrorCoversToPending: (input) =>
            baseRepo4.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo4.resetSeriesCoversToPending(input),
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange() {
            throw new ZipArchiveError("CORRUPT_ZIP", "broken zip");
          },
        }),
      }),
    );

    await scheduler4.syncQueue();
    await errorDisposeStarted.promise;
    scheduler4.dispose();
    errorDisposeGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scheduler4.getSnapshot().errorCount).toBe(0);
  });

  it("saveCoverReady/saveCoverErrorがrejectしてもactiveVolumeIdが残留せず診断エラー記録の上で次巻へ継続すること (R1-02)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.bulkPut([
      makeSeries({ id: "s-1" }),
      makeSeries({ id: "s-empty", title: "空シリーズ" }),
    ]);
    const zipBytes = makeZipBytes();
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-ready-fail",
        driveFileId: "df-ready-fail",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-error-fail",
        driveFileId: "df-error-fail",
        volumeNumber: 2,
        addedAt: 2000,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-ok",
        driveFileId: "df-ok",
        volumeNumber: 3,
      }),
    ]);

    const baseRepo = new DexieVolumesRepository(db);
    const logger = createDiagnosticLogger();
    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        volumesRepo: {
          getById: (id) => baseRepo.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: async (input) => {
            if (input.volumeId === "v-ready-fail") {
              throw new Error("QuotaExceededError on saveCoverReady");
            }
            return baseRepo.saveCoverReady(input);
          },
          saveCoverError: async (input) => {
            if (input.volumeId === "v-error-fail") {
              throw new Error("QuotaExceededError on saveCoverError");
            }
            return baseRepo.saveCoverError(input);
          },
          resetErrorCoversToPending: (input) =>
            baseRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo.resetSeriesCoversToPending(input),
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange(offset, length) {
            if (volume.id === "v-error-fail") {
              throw new ZipArchiveError("CORRUPT_ZIP", "broken zip");
            }
            const end = Math.min(offset + length, zipBytes.byteLength);
            return zipBytes.subarray(offset, end);
          },
        }),
      }),
    );

    await scheduler.syncQueue();
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().phase).toBe("idle");
      expect(scheduler.getSnapshot().readyCount).toBe(1);
    });

    expect(scheduler.getSnapshot().activeVolumeId).toBeNull();
    expect(scheduler.getSnapshot().pendingCount).toBe(0);
    // DB 上は保存失敗した 2 巻が error 汚染されず pending 維持（v-ok のみ ready）
    expect((await db.volumes.get("v-ready-fail"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-error-fail"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-ok"))?.coverStatus).toBe("ready");

    const errorLogs = logger
      .getEntries()
      .filter((entry) => entry.level === "error" && entry.scope === "cover");
    expect(errorLogs.length).toBeGreaterThanOrEqual(2);
    expect(
      errorLogs.some((entry) =>
        entry.detail?.includes("QuotaExceededError on saveCoverReady"),
      ),
    ).toBe(true);
    expect(
      errorLogs.some((entry) =>
        entry.detail?.includes("QuotaExceededError on saveCoverError"),
      ),
    ).toBe(true);

    scheduler.dispose();

    // saveCoverReady が reject した時点で既に dispose 済みならエラーログも状態更新も発火しないこと
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-dispose-on-fail",
        driveFileId: "df-dispose-on-fail",
        volumeNumber: 1,
      }),
    );
    const failStarted = createDeferred<void>();
    const failGate = createDeferred<void>();
    const disposeLogger = createDiagnosticLogger();
    const disposeScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger: disposeLogger,
        volumesRepo: {
          getById: (id) => baseRepo.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: async () => {
            failStarted.resolve();
            await failGate.promise;
            throw new Error("late persistence failure after dispose");
          },
          saveCoverError: (input) => baseRepo.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo.resetSeriesCoversToPending(input),
        },
      }),
    );
    await disposeScheduler.syncQueue();
    await failStarted.promise;
    disposeScheduler.dispose();
    failGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(disposeLogger.getEntries()).toHaveLength(0);
  });

  it("runLoop内で予期しない例外が発生しても未処理rejectionにならず診断エラーログを記録すること (R1-02)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    const zipBytes = makeZipBytes();
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-1",
        driveFileId: "df-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-2",
        driveFileId: "df-2",
        volumeNumber: 2,
      }),
    ]);

    const logger = createDiagnosticLogger();
    let sleepCount = 0;
    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        now: () => 1000,
        sleep: async () => {
          sleepCount += 1;
          if (sleepCount === 1) {
            throw new Error("unexpected sleep failure");
          }
        },
      }),
    );

    await scheduler.syncQueue();
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().readyCount).toBe(2);
      expect(scheduler.getSnapshot().phase).toBe("idle");
    });

    expect(
      logger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "error" &&
            entry.scope === "cover" &&
            entry.detail?.includes("unexpected sleep failure"),
        ),
    ).toBe(true);

    scheduler.dispose();
  });

  it("オフライン通信断・AUTH_NETWORK_ERROR・5xxは指数バックオフ再試行し上限到達後も恒久errorにせずpending維持で待機停止すること (R1-03, AC-COV-06)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    const zipBytes = makeZipBytes();
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-net-1",
        driveFileId: "df-net-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-net-2",
        driveFileId: "df-net-2",
        volumeNumber: 2,
      }),
    ]);

    const sleepCalls: number[] = [];
    const logger = createDiagnosticLogger();
    let mode: "offline" | "503" | "recover" = "offline";
    let readAttempts = 0;
    let currentTime = 1_000;

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        now: () => currentTime,
        sleep: async (ms) => {
          if (ms >= 1_000) {
            sleepCalls.push(ms);
          }
          currentTime += ms;
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange(offset, length) {
            readAttempts += 1;
            if (mode === "offline") {
              throw new ZipArchiveError(
                "READ_ERROR",
                "Failed to fetch (offline / AUTH_NETWORK_ERROR)",
              );
            }
            if (mode === "503") {
              throw new ZipArchiveError(
                "READ_ERROR",
                "503 Service Unavailable",
                undefined,
                {
                  httpStatus: 503,
                  isRateLimited: false,
                },
              );
            }
            const end = Math.min(offset + length, zipBytes.byteLength);
            return zipBytes.subarray(offset, end);
          },
        }),
      }),
    );

    // 1. オフライン継続時: 1000 -> 2000 -> 4000ms バックオフ後、計4回失敗で pending 維持のまま待機停止 (idle)
    await scheduler.syncQueue();
    await vi.waitFor(() => {
      expect(readAttempts).toBeGreaterThanOrEqual(4);
      expect(scheduler.getSnapshot().phase).toBe("idle");
    });

    expect(sleepCalls).toEqual([1000, 2000, 4000]);
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      readyCount: 0,
      pendingCount: 2,
      errorCount: 0,
      activeVolumeId: null,
    });
    expect((await db.volumes.get("v-net-1"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-net-2"))?.coverStatus).toBe("pending");

    // 2. 5xx (503) で再試行しても同様に恒久 error 汚染しない
    mode = "503";
    sleepCalls.length = 0;
    readAttempts = 0;
    currentTime += 1_000;
    await scheduler.syncQueue();
    await vi.waitFor(() => {
      expect(readAttempts).toBeGreaterThanOrEqual(4);
      expect(scheduler.getSnapshot().phase).toBe("idle");
    });
    expect(sleepCalls).toEqual([1000, 2000, 4000]);
    expect(scheduler.getSnapshot().errorCount).toBe(0);
    expect((await db.volumes.get("v-net-1"))?.coverStatus).toBe("pending");

    // 3. 通信回復後に syncQueue() すると全巻が正常に ready 完了すること
    mode = "recover";
    await scheduler.syncQueue();
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().readyCount).toBe(2);
      expect(scheduler.getSnapshot().phase).toBe("idle");
    });
    expect((await db.volumes.get("v-net-1"))?.coverStatus).toBe("ready");
    expect((await db.volumes.get("v-net-2"))?.coverStatus).toBe("ready");

    scheduler.dispose();
  });

  it("syncQueueおよびretryFailedCovers内のDexie障害をCore内でcatchしlogger.errorへ記録してresolveすること (R1-08)", async () => {
    const zipBytes = makeZipBytes();
    const logger = createDiagnosticLogger();
    const baseRepo = new DexieVolumesRepository(db);

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        driveSyncRootsRepo: {
          listActive: vi.fn(async () => {
            throw new Error("IndexedDB unavailable");
          }),
        },
        volumesRepo: {
          getById: (id) => baseRepo.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseRepo.saveCoverReady(input),
          saveCoverError: (input) => baseRepo.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo.resetSeriesCoversToPending(input),
        },
      }),
    );

    await expect(scheduler.syncQueue()).resolves.toBeUndefined();
    await expect(scheduler.retryFailedCovers()).resolves.toBe(0);

    const errorLogs = logger
      .getEntries()
      .filter((entry) => entry.level === "error" && entry.scope === "cover");
    expect(errorLogs).toHaveLength(2);
    expect(errorLogs[0]?.detail).toContain("IndexedDB unavailable");
    expect(errorLogs[1]?.detail).toContain("IndexedDB unavailable");

    scheduler.dispose();
  });

  it("バックオフ待機中のsyncQueue()で待機を即時中断して再開し、キュー空化時はidleへ復帰すること (R1-19)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    const zipBytes = makeZipBytes();
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-bo-1",
        driveFileId: "df-bo-1",
        volumeNumber: 1,
      }),
    );

    let mode: "fail" | "recover" = "fail";
    const backoffSignals: AbortSignal[] = [];
    const enteredBackoff = createDeferred<void>();

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        now: () => 10_000,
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
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange(offset, length) {
            if (mode === "fail") {
              throw new ZipArchiveError("READ_ERROR", "offline");
            }
            const end = Math.min(offset + length, zipBytes.byteLength);
            return zipBytes.subarray(offset, end);
          },
        }),
      }),
    );

    // 1. バックオフ待機中に回復して syncQueue() → 即時中断＆再開して ready 完了
    await scheduler.syncQueue();
    await enteredBackoff.promise;
    expect(scheduler.getSnapshot().phase).toBe("backoff");
    expect(backoffSignals[0]?.aborted).toBe(false);

    mode = "recover";
    scheduler.setViewportVolumeIds("bookshelf", new Set(["v-bo-1"]));
    await scheduler.syncQueue();
    expect(backoffSignals[0]?.aborted).toBe(true);
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().readyCount).toBe(1);
      expect(scheduler.getSnapshot().phase).toBe("idle");
    });
    scheduler.dispose();

    // 2. バックオフ待機中に有効ルート無効化でキューが空になった状態で syncQueue() → 即時 idle 復帰
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-bo-empty",
        driveFileId: "df-bo-empty",
        volumeNumber: 1,
      }),
    );

    const emptyBackoffSignals: AbortSignal[] = [];
    const enteredEmptyBackoff = createDeferred<void>();
    const emptyScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        sleep: (_ms, signal) => {
          emptyBackoffSignals.push(signal);
          enteredEmptyBackoff.resolve();
          return new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange() {
            throw new ZipArchiveError("READ_ERROR", "offline");
          },
        }),
      }),
    );

    await emptyScheduler.syncQueue();
    await enteredEmptyBackoff.promise;
    expect(emptyScheduler.getSnapshot().phase).toBe("backoff");

    await db.driveSyncRoots.update("root-1", { enabled: 0 });
    await emptyScheduler.syncQueue();
    expect(emptyBackoffSignals[0]?.aborted).toBe(true);
    expect(emptyScheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      pendingCount: 0,
    });
    emptyScheduler.dispose();
  });

  it("extractAndEncodeがvolume.coverCropModeをencodeCoverWebpへ渡し、saveCoverReady/saveCoverErrorへexpectedCoverCropMode/expectedCoverPageIndexを渡すこと (AC-COV-09, AC-COV-10)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    const zipBytes = makeZipBytes();
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-crop-ok",
        driveFileId: "df-crop-ok",
        volumeNumber: 1,
        coverCropMode: "right-half",
        coverPageIndex: 0,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-crop-err",
        driveFileId: "df-crop-err",
        volumeNumber: 2,
        coverCropMode: "left-half",
        coverPageIndex: 9,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-crop-stale",
        driveFileId: "df-crop-stale",
        volumeNumber: 3,
        coverCropMode: "auto",
        coverPageIndex: 0,
      }),
    ]);

    const baseVolumesRepo = new DexieVolumesRepository(db);
    const saveCoverReadySpy = vi.fn(
      baseVolumesRepo.saveCoverReady.bind(baseVolumesRepo),
    );
    const saveCoverErrorSpy = vi.fn(
      baseVolumesRepo.saveCoverError.bind(baseVolumesRepo),
    );

    const staleEncodeStarted = createDeferred<void>();
    const staleEncodeRelease = createDeferred<void>();
    let encodeCallIndex = 0;

    const worker = createMockWorkerClient(async (_data, _method, options) => {
      encodeCallIndex += 1;
      if (encodeCallIndex === 2) {
        staleEncodeStarted.resolve();
        await staleEncodeRelease.promise;
      }
      return {
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }),
        width: options?.cropMode === "right-half" ? 180 : 200,
        height: 300,
      };
    });

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: (id) => baseVolumesRepo.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseVolumesRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: saveCoverReadySpy,
          saveCoverError: saveCoverErrorSpy,
          resetErrorCoversToPending: (input) =>
            baseVolumesRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseVolumesRepo.resetSeriesCoversToPending(input),
        },
        createWorkerClient: () => worker.handle,
      }),
    );

    await scheduler.syncQueue();
    await staleEncodeStarted.promise;

    // 抽出進行中に v-crop-stale の設定を DB 側で変更 -> 整合ガードで旧結果が破棄されること
    await db.volumes.update("v-crop-stale", { coverCropMode: "full" });
    staleEncodeRelease.resolve();

    await waitForIdle(scheduler);

    expect(worker.encodeCoverWebp).toHaveBeenNthCalledWith(
      1,
      expect.any(Uint8Array),
      0,
      expect.objectContaining({ cropMode: "right-half" }),
    );
    expect(saveCoverReadySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        volumeId: "v-crop-ok",
        expectedCoverCropMode: "right-half",
        expectedCoverPageIndex: 0,
      }),
    );
    expect(saveCoverErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        volumeId: "v-crop-err",
        expectedCoverCropMode: "left-half",
        expectedCoverPageIndex: 9,
      }),
    );
    expect((await db.volumes.get("v-crop-ok"))?.coverStatus).toBe("ready");
    expect((await db.volumes.get("v-crop-err"))?.coverStatus).toBe("error");
    // 旧結果が上書きされず pending のまま保護されること
    expect((await db.volumes.get("v-crop-stale"))?.coverStatus).toBe("pending");

    scheduler.dispose();
  });

  it("reextractSeriesCoversが対象シリーズ有効巻をupdatedAt非汚染でpending戻し・進行中ジョブ即時abort・pendingイベント配信・再抽出を行い、Dexie障害時は0返却すること (AC-COV-10)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    const zipBytes = makeZipBytes();
    const existingBlob = new Blob([new Uint8Array([9])], {
      type: "image/webp",
    });
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-re-1",
        driveFileId: "df-re-1",
        volumeNumber: 1,
        coverStatus: "ready",
        coverBlob: existingBlob,
        coverUpdatedAt: 2_000,
        updatedAt: 1_500,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-re-2",
        driveFileId: "df-re-2",
        volumeNumber: 2,
        coverStatus: "ready",
        coverBlob: existingBlob,
        coverUpdatedAt: 2_000,
        updatedAt: 1_600,
      }),
    ]);

    const events: CoverExtractionVolumeUpdateEvent[] = [];
    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes),
    );
    scheduler.subscribeVolumeUpdated((event) => events.push(event));

    const resetCount = await scheduler.reextractSeriesCovers("s-1");
    expect(resetCount).toBe(2);
    expect(
      events.filter((e) => e.coverStatus === "pending").map((e) => e.volumeId),
    ).toEqual(["v-re-1", "v-re-2"]);

    await waitForIdle(scheduler);
    expect((await db.volumes.get("v-re-1"))?.coverStatus).toBe("ready");
    expect((await db.volumes.get("v-re-1"))?.updatedAt).toBe(1_500);
    expect((await db.volumes.get("v-re-2"))?.coverStatus).toBe("ready");
    expect((await db.volumes.get("v-re-2"))?.updatedAt).toBe(1_600);

    scheduler.dispose();
    expect(await scheduler.reextractSeriesCovers("s-1")).toBe(0);

    // 進行中ジョブが含まれる場合に即時 abort されること
    await db.volumes.update("v-re-1", {
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });
    const firstReadStarted = createDeferred<void>();
    let firstSignal: AbortSignal | undefined;
    let attempt = 0;

    const abortScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: (volume) => {
          const base = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              attempt += 1;
              if (attempt === 1) {
                firstSignal = signal;
                firstReadStarted.resolve();
                return new Promise<Uint8Array>((_resolve, reject) => {
                  signal?.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                });
              }
              return base.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    await abortScheduler.syncQueue();
    await firstReadStarted.promise;

    const reextractedDuringActive =
      await abortScheduler.reextractSeriesCovers("s-1");
    expect(reextractedDuringActive).toBe(2);
    expect(firstSignal?.aborted).toBe(true);
    await waitForIdle(abortScheduler);
    expect((await db.volumes.get("v-re-1"))?.coverStatus).toBe("ready");
    abortScheduler.dispose();

    // Dexie 失敗時は logger.error 記録の上 0 を返すこと
    const logger = createDiagnosticLogger();
    const failScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        driveSyncRootsRepo: {
          listActive: vi.fn(async () => {
            throw new Error("DB failed on reextract");
          }),
        },
      }),
    );
    await expect(failScheduler.reextractSeriesCovers("s-1")).resolves.toBe(0);
    expect(
      logger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "error" &&
            entry.scope === "cover" &&
            entry.detail?.includes("DB failed on reextract"),
        ),
    ).toBe(true);
    failScheduler.dispose();

    const noop = new NoopCoverExtractionScheduler();
    expect(await noop.reextractSeriesCovers("s-1")).toBe(0);
  });

  it("notifyVolumesPendingが進行中旧設定ジョブを即時abortしpendingイベント配信・再キュー投入を行い、空配列/disposed/Noopでも安全動作すること (AC-COV-10)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    const zipBytes = makeZipBytes();
    const vol1 = makeVolume(zipBytes.byteLength, {
      id: "v-np-1",
      driveFileId: "df-np-1",
      volumeNumber: 1,
      coverCropMode: "auto",
    });
    await db.volumes.put(vol1);

    const firstReadStarted = createDeferred<void>();
    let firstSignal: AbortSignal | undefined;
    let readAttempt = 0;
    const observedCropModes: (string | undefined)[] = [];
    const worker = createMockWorkerClient(async (_data, _method, options) => {
      observedCropModes.push(options?.cropMode);
      return {
        blob: new Blob([new Uint8Array([4, 5])], { type: "image/webp" }),
        width: 200,
        height: 300,
      };
    });

    const events: CoverExtractionVolumeUpdateEvent[] = [];
    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createWorkerClient: () => worker.handle,
        createRangeReader: (volume) => {
          const base = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              readAttempt += 1;
              if (readAttempt === 1) {
                firstSignal = signal;
                firstReadStarted.resolve();
                return new Promise<Uint8Array>((_resolve, reject) => {
                  signal?.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                });
              }
              return base.readRange(offset, length, signal);
            },
          };
        },
      }),
    );
    scheduler.subscribeVolumeUpdated((event) => events.push(event));

    // 空配列は no-op
    await scheduler.notifyVolumesPending([]);
    expect(events).toHaveLength(0);

    await scheduler.syncQueue();
    await firstReadStarted.promise;

    const volumesRepo = new DexieVolumesRepository(db);
    const updated = await volumesRepo.updateCoverSettings({
      volumeId: "v-np-1",
      coverCropMode: "left-half",
      coverPageIndex: 0,
    });
    await scheduler.notifyVolumesPending(updated);

    expect(firstSignal?.aborted).toBe(true);
    expect(
      events.some(
        (e) => e.volumeId === "v-np-1" && e.coverStatus === "pending",
      ),
    ).toBe(true);

    await waitForIdle(scheduler);
    expect(observedCropModes).toEqual(["left-half"]);
    expect((await db.volumes.get("v-np-1"))?.coverStatus).toBe("ready");

    // 非進行中の巻に対する notifyVolumesPending も正常に再抽出されること
    const updatedAgain = await volumesRepo.updateCoverSettings({
      volumeId: "v-np-1",
      coverCropMode: "full",
      coverPageIndex: 0,
    });
    await scheduler.notifyVolumesPending(updatedAgain);
    await waitForIdle(scheduler);
    expect(observedCropModes).toEqual(["left-half", "full"]);

    scheduler.dispose();
    await expect(
      scheduler.notifyVolumesPending(updatedAgain),
    ).resolves.toBeUndefined();

    const noop = new NoopCoverExtractionScheduler();
    await expect(
      noop.notifyVolumesPending(updatedAgain),
    ).resolves.toBeUndefined();
  });

  it("saveCoverReady/saveCoverError/handlePersistenceFailure待機中に世代更新と再キュー投入が並走しても旧エポック復帰でpending誤削除・旧イベント上書きせず再抽出を完了すること (AC-COV-10)", async () => {
    const zipBytes = makeZipBytes();

    // 1. saveCoverReady 待機中に updateCoverSettings + notifyVolumesPending が並走するケース
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-race-ready",
        driveFileId: "df-race-ready",
        volumeNumber: 1,
        coverCropMode: "auto",
        coverPageIndex: 0,
      }),
    );

    const baseRepo1 = new DexieVolumesRepository(db);
    const saveReadyStarted = createDeferred<void>();
    const saveReadyRelease = createDeferred<void>();
    let saveReadyAttempt = 0;
    const observedCropModes1: (string | undefined)[] = [];
    const worker1 = createMockWorkerClient(async (_data, _method, options) => {
      observedCropModes1.push(options?.cropMode);
      return {
        blob: new Blob([new Uint8Array([1, 2])], { type: "image/webp" }),
        width: options?.cropMode === "left-half" ? 150 : 200,
        height: 300,
      };
    });

    const events1: CoverExtractionVolumeUpdateEvent[] = [];
    const scheduler1 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createWorkerClient: () => worker1.handle,
        volumesRepo: {
          getById: (id) => baseRepo1.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo1.listVisibleByEnabledRoots(ids),
          saveCoverReady: async (input) => {
            saveReadyAttempt += 1;
            if (saveReadyAttempt === 1) {
              saveReadyStarted.resolve();
              await saveReadyRelease.promise;
              // 仮に整合ガード通過済みの旧結果が返っても旧エポックならイベント・削除をスキップすること
              const current = await baseRepo1.getById(input.volumeId);
              return current
                ? {
                    ...current,
                    coverStatus: "ready",
                    coverBlob: input.coverBlob,
                    coverUpdatedAt: 9_999,
                  }
                : null;
            }
            return baseRepo1.saveCoverReady(input);
          },
          saveCoverError: (input) => baseRepo1.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo1.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo1.resetSeriesCoversToPending(input),
        },
      }),
    );
    scheduler1.subscribeVolumeUpdated((ev) => events1.push(ev));

    await scheduler1.syncQueue();
    await saveReadyStarted.promise;

    const updated1 = await baseRepo1.updateCoverSettings({
      volumeId: "v-race-ready",
      coverCropMode: "left-half",
      coverPageIndex: 0,
    });
    await scheduler1.notifyVolumesPending(updated1);
    // 旧エポックの saveCoverReady を解放
    saveReadyRelease.resolve();

    const snap1 = await waitForIdle(scheduler1);
    expect(observedCropModes1).toEqual(["auto", "left-half"]);
    expect(snap1).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    // 旧エポックの ready(coverUpdatedAt: 9999) が配信されていないこと
    expect(events1.some((e) => e.coverUpdatedAt === 9_999)).toBe(false);
    expect(events1.filter((e) => e.coverStatus === "ready")).toHaveLength(1);
    expect((await db.volumes.get("v-race-ready"))?.coverStatus).toBe("ready");
    scheduler1.dispose();

    // 2. saveCoverError 待機中に updateCoverSettings(coverPageIndex 修正) + notifyVolumesPending が並走するケース
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-race-error",
        driveFileId: "df-race-error",
        volumeNumber: 1,
        coverCropMode: "auto",
        coverPageIndex: 99,
      }),
    );

    const baseRepo2 = new DexieVolumesRepository(db);
    const saveErrorStarted = createDeferred<void>();
    const saveErrorRelease = createDeferred<void>();
    let saveErrorAttempt = 0;

    const events2: CoverExtractionVolumeUpdateEvent[] = [];
    const scheduler2 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        volumesRepo: {
          getById: (id) => baseRepo2.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo2.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseRepo2.saveCoverReady(input),
          saveCoverError: async (input) => {
            saveErrorAttempt += 1;
            if (saveErrorAttempt === 1) {
              saveErrorStarted.resolve();
              await saveErrorRelease.promise;
              const current = await baseRepo2.getById(input.volumeId);
              return current
                ? {
                    ...current,
                    coverStatus: "error",
                    coverBlob: null,
                    coverUpdatedAt: 8_888,
                  }
                : null;
            }
            return baseRepo2.saveCoverError(input);
          },
          resetErrorCoversToPending: (input) =>
            baseRepo2.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo2.resetSeriesCoversToPending(input),
        },
      }),
    );
    scheduler2.subscribeVolumeUpdated((ev) => events2.push(ev));

    await scheduler2.syncQueue();
    await saveErrorStarted.promise;

    const updated2 = await baseRepo2.updateCoverSettings({
      volumeId: "v-race-error",
      coverCropMode: "auto",
      coverPageIndex: 0,
    });
    await scheduler2.notifyVolumesPending(updated2);
    saveErrorRelease.resolve();

    const snap2 = await waitForIdle(scheduler2);
    expect(snap2).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    // 旧エポックの error イベントが配信されていないこと
    expect(events2.some((e) => e.coverStatus === "error")).toBe(false);
    expect(events2.filter((e) => e.coverStatus === "ready")).toHaveLength(1);
    expect((await db.volumes.get("v-race-error"))?.coverStatus).toBe("ready");
    scheduler2.dispose();

    // 3. handlePersistenceFailure（saveCoverReady 失敗）待機中に reextractSeriesCovers が並走するケース
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-1" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-race-persist-fail",
        driveFileId: "df-race-persist-fail",
        volumeNumber: 1,
        coverCropMode: "auto",
        coverPageIndex: 0,
      }),
    );

    const baseRepo3 = new DexieVolumesRepository(db);
    const persistFailStarted = createDeferred<void>();
    const persistFailRelease = createDeferred<void>();
    let persistAttempt = 0;
    const logger3 = createDiagnosticLogger();

    const scheduler3 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger: logger3,
        volumesRepo: {
          getById: (id) => baseRepo3.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseRepo3.listVisibleByEnabledRoots(ids),
          saveCoverReady: async (input) => {
            persistAttempt += 1;
            if (persistAttempt === 1) {
              persistFailStarted.resolve();
              await persistFailRelease.promise;
              throw new Error("stale persistence error");
            }
            return baseRepo3.saveCoverReady(input);
          },
          saveCoverError: (input) => baseRepo3.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo3.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo3.resetSeriesCoversToPending(input),
        },
      }),
    );

    await scheduler3.syncQueue();
    await persistFailStarted.promise;

    await scheduler3.reextractSeriesCovers("s-1");
    persistFailRelease.resolve();

    const snap3 = await waitForIdle(scheduler3);
    expect(snap3).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    expect(
      logger3
        .getEntries()
        .some((entry) => entry.detail?.includes("stale persistence error")),
    ).toBe(false);
    expect((await db.volumes.get("v-race-persist-fail"))?.coverStatus).toBe(
      "ready",
    );
    scheduler3.dispose();
  });

  it("coverPageIndexが範囲外の場合はfromIndexCache=trueでも正常なzipIndexCacheを削除・再解析せず即error確定すること (R1-02)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));
    const volume = makeVolume(zipBytes.byteLength, {
      id: "v-oob-cached",
      driveFileId: "df-oob-cached",
      md5Checksum: "md5-oob-cached",
      coverPageIndex: 5,
    });
    await db.volumes.put(volume);

    const cacheRepo = new DexieZipIndexCacheRepository(db);
    const cacheKey = `gdrive:${volume.driveFileId}:${volume.md5Checksum}`;
    const validEntries = [
      {
        pageIndex: 0,
        entryName: "001.jpg",
        entryNameByteLength: 7,
        compressedSize: 4,
        uncompressedSize: 4,
        compressionMethod: 0 as const,
        localHeaderOffset: 0,
        physicalEnd: 41,
        crc32: 0,
      },
    ];
    await cacheRepo.put(cacheKey, validEntries);

    const deleteSpy = vi.spyOn(cacheRepo, "delete");
    const readRangeSpy = vi.fn();

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        zipIndexCacheRepo: cacheRepo,
        createRangeReader: (vol) => ({
          sourceId: `gdrive:${vol.driveFileId}`,
          totalSize: vol.fileSize,
          async readRange(offset, length, signal) {
            readRangeSpy(offset, length);
            return createMemoryReader(
              zipBytes,
              `gdrive:${vol.driveFileId}`,
            ).readRange(offset, length, signal);
          },
        }),
      }),
    );

    await scheduler.syncQueue();
    const snap = await waitForIdle(scheduler);

    expect(snap).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 0,
      pendingCount: 0,
      errorCount: 1,
    });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(readRangeSpy).not.toHaveBeenCalled();
    expect(await cacheRepo.get(cacheKey)).toEqual(validEntries);
    expect((await db.volumes.get("v-oob-cached"))?.coverStatus).toBe("error");
    scheduler.dispose();
  });

  it("reextractSeriesCoversはloadEnabledRootIds待機前に対象シリーズの進行中巻を同期abortし、他シリーズの進行中巻は中断しないこと (R1-10)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.bulkPut([
      makeSeries({ id: "s-1", title: "作品1" }),
      makeSeries({ id: "s-2", title: "作品2" }),
    ]);
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-s1-1",
        seriesId: "s-1",
        driveFileId: "df-s1-1",
        coverStatus: "pending",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-s2-1",
        seriesId: "s-2",
        driveFileId: "df-s2-1",
        coverStatus: "ready",
        coverBlob: new Blob([new Uint8Array([1])], { type: "image/webp" }),
        coverUpdatedAt: 1000,
      }),
    ]);

    const readStarted = createDeferred<void>();
    const readRelease = createDeferred<void>();
    let capturedSignal: AbortSignal | null = null;
    let readCount = 0;

    const baseRootsRepo = new DexieDriveSyncRootsRepository(db);
    let gateListActive = false;
    const listActiveRelease = createDeferred<void>();

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        driveSyncRootsRepo: {
          listActive: async () => {
            if (gateListActive) {
              await listActiveRelease.promise;
            }
            return baseRootsRepo.listActive();
          },
        },
        createRangeReader: (vol) => ({
          sourceId: `gdrive:${vol.driveFileId}`,
          totalSize: vol.fileSize,
          async readRange(offset, length, signal) {
            if (vol.id === "v-s1-1" && readCount === 0) {
              readCount += 1;
              capturedSignal = signal ?? null;
              readStarted.resolve();
              await readRelease.promise;
              if (signal?.aborted) {
                throw new DOMException("Aborted", "AbortError");
              }
            }
            return createMemoryReader(
              zipBytes,
              `gdrive:${vol.driveFileId}`,
            ).readRange(offset, length, signal);
          },
        }),
      }),
    );

    await scheduler.syncQueue();
    await readStarted.promise;

    // 1. 他シリーズ ("s-2") の reextractSeriesCovers では s-1 の進行中ジョブを中断しない
    gateListActive = true;
    const otherPromise = scheduler.reextractSeriesCovers("s-2");
    expect((capturedSignal as AbortSignal | null)?.aborted).toBe(false);
    expect(scheduler.getSnapshot().activeVolumeId).toBe("v-s1-1");

    // 2. 対象シリーズ ("s-1") の reextractSeriesCovers は listActive 解決前に同期 abort する
    const targetPromise = scheduler.reextractSeriesCovers("s-1");
    expect((capturedSignal as AbortSignal | null)?.aborted).toBe(true);
    expect(scheduler.getSnapshot().activeVolumeId).toBeNull();

    gateListActive = false;
    listActiveRelease.resolve();
    readRelease.resolve();

    await Promise.all([otherPromise, targetPromise]);
    const snap = await waitForIdle(scheduler);
    expect(snap).toMatchObject({
      phase: "idle",
      totalCount: 2,
      readyCount: 2,
      pendingCount: 0,
      errorCount: 0,
    });
    scheduler.dispose();
  });

  it("notifyVolumesPendingはsyncQueue後にDB上でready/error確定済みかつpendingキュー外の巻の最新状態を再配信してUI固着を防ぐこと (R1-10)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-1" }));

    const readyBlob = new Blob([new Uint8Array([9, 9])], {
      type: "image/webp",
    });
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-settled-ready",
        driveFileId: "df-sr",
        coverStatus: "ready",
        coverBlob: readyBlob,
        coverUpdatedAt: 2222,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-settled-error",
        driveFileId: "df-se",
        coverStatus: "error",
        coverBlob: null,
        coverUpdatedAt: 3333,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-trashed-pending",
        driveFileId: "df-tp",
        coverStatus: "pending",
        isTrashed: 1,
      }),
    ]);

    const events: CoverExtractionVolumeUpdateEvent[] = [];
    const baseRepo = new DexieVolumesRepository(db);
    const logger = createDiagnosticLogger();
    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        logger,
        volumesRepo: {
          getById: async (id) => {
            if (id === "v-getbyid-fail") {
              throw new Error("db getById error");
            }
            return baseRepo.getById(id);
          },
          listVisibleByEnabledRoots: (ids) =>
            baseRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: (input) => baseRepo.saveCoverReady(input),
          saveCoverError: (input) => baseRepo.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseRepo.resetSeriesCoversToPending(input),
        },
      }),
    );
    scheduler.subscribeVolumeUpdated((event) => {
      events.push(event);
    });

    const staleVolumes = [
      makeVolume(zipBytes.byteLength, {
        id: "v-settled-ready",
        coverStatus: "pending",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-settled-error",
        coverStatus: "pending",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-trashed-pending",
        coverStatus: "pending",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-missing",
        coverStatus: "pending",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-getbyid-fail",
        coverStatus: "pending",
      }),
    ];

    await scheduler.notifyVolumesPending(staleVolumes);

    const readyEvents = events.filter((e) => e.volumeId === "v-settled-ready");
    expect(readyEvents.map((e) => e.coverStatus)).toEqual(["pending", "ready"]);
    expect(readyEvents[1]?.coverUpdatedAt).toBe(2222);

    const errorEvents = events.filter((e) => e.volumeId === "v-settled-error");
    expect(errorEvents.map((e) => e.coverStatus)).toEqual(["pending", "error"]);
    expect(errorEvents[1]?.coverUpdatedAt).toBe(3333);

    // ゴミ箱巻や削除済み巻は ready/error 再配信しない
    expect(
      events
        .filter((e) => e.volumeId === "v-trashed-pending")
        .map((e) => e.coverStatus),
    ).toEqual(["pending"]);
    expect(
      events
        .filter((e) => e.volumeId === "v-missing")
        .map((e) => e.coverStatus),
    ).toEqual(["pending"]);

    // getById 失敗時はログ記録して例外を漏らさない
    expect(
      logger
        .getEntries()
        .some((entry) => entry.detail?.includes("db getById error")),
    ).toBe(true);

    scheduler.dispose();
  });

  it("pause('storage-maintenance')で進行中抽出を中断し停止維持中のsyncQueueで件数のみ最新化・resumeで安全再開すること (AC-COV-11)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "series-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "vol-maint-1",
        driveFileId: "df-maint-1",
        coverStatus: "pending",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "vol-maint-2",
        driveFileId: "df-maint-2",
        coverStatus: "ready",
        coverBlob: new Blob(["existing"], { type: "image/webp" }),
        coverUpdatedAt: 2_000,
      }),
    ]);

    const firstReadGate = createDeferred<void>();
    let firstReadSignal: AbortSignal | undefined;
    let readCalls = 0;

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: () => ({
          sourceId: "maint-reader",
          totalSize: zipBytes.byteLength,
          readRange: async (offset, length, signal) => {
            readCalls += 1;
            if (readCalls === 1) {
              firstReadSignal = signal;
              await new Promise<void>((resolve, reject) => {
                const onAbort = () =>
                  reject(new DOMException("Aborted", "AbortError"));
                if (signal?.aborted) {
                  onAbort();
                  return;
                }
                signal?.addEventListener("abort", onAbort, { once: true });
                void firstReadGate.promise.then(() => {
                  signal?.removeEventListener("abort", onAbort);
                  resolve();
                });
              });
            }
            return zipBytes.slice(offset, offset + length);
          },
        }),
      }),
    );

    await scheduler.syncQueue();
    await vi.waitFor(() => {
      expect(readCalls).toBe(1);
    });

    // storage-maintenance 一時停止 -> 進行中 Range 通信が同期 abort される
    scheduler.pause("storage-maintenance");
    expect(firstReadSignal?.aborted).toBe(true);
    expect(scheduler.getSnapshot().pauseReasons).toContain(
      "storage-maintenance",
    );
    expect(scheduler.getSnapshot().phase).toBe("paused");

    // 停止維持のまま coverBlob を解放して syncQueue() -> 件数のみ最新化されワーカーは起動しない
    const volumesRepo = new DexieVolumesRepository(db);
    await db.volumes.update("vol-maint-2", {
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    await scheduler.syncQueue();
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      totalCount: 2,
      readyCount: 0,
      pendingCount: 2,
      errorCount: 0,
      pauseReasons: ["storage-maintenance"],
    });
    expect(readCalls).toBe(1);

    // resume("storage-maintenance") で 2 冊とも自動再開・抽出完了する
    scheduler.resume("storage-maintenance");
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot()).toMatchObject({
        phase: "idle",
        totalCount: 2,
        readyCount: 2,
        pendingCount: 0,
        errorCount: 0,
        pauseReasons: [],
      });
    });
    expect((await volumesRepo.getById("vol-maint-1"))?.coverStatus).toBe(
      "ready",
    );
    expect((await volumesRepo.getById("vol-maint-2"))?.coverStatus).toBe(
      "ready",
    );
    scheduler.dispose();
  });

  it("Drive Rangeを最大3並列で実行しつつ単一cover.workerへのencodeCoverWebp投入はFIFO直列(同時1枚)を維持し、プリエンプション時に待機中エンコードを同期遮断すること (AC-COV-03, AC-COV-12)", async () => {
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-par" }));

    // 各巻に固有バイト長を持たせて encode 順序を判別可能にする
    const zips = [1, 2, 3, 4].map((n) =>
      makeZipBytes(new Uint8Array(Array.from({ length: n + 10 }, () => n))),
    );
    await db.volumes.bulkPut(
      zips.map((z, idx) =>
        makeVolume(z.byteLength, {
          id: `v-par-${idx + 1}`,
          seriesId: "s-par",
          driveFileId: `df-par-${idx + 1}`,
          volumeNumber: idx + 1,
        }),
      ),
    );

    const zipById = new Map(zips.map((z, idx) => [`v-par-${idx + 1}`, z]));
    const firstReadGate = createDeferred<void>();
    const threeReadsActive = createDeferred<void>();
    let activeReads = 0;
    let maxConcurrentReads = 0;
    const startedFirstReadIds = new Set<string>();

    let activeEncodes = 0;
    let maxConcurrentEncodes = 0;
    const encodeOrder: number[] = [];
    const firstEncodeStarted = createDeferred<void>();
    const firstEncodeRelease = createDeferred<void>();
    let encodeCallNum = 0;
    let nowMs = 1_000;
    const pacingSleeps: number[] = [];

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zips[0]!, {
        now: () => nowMs,
        sleep: async (ms) => {
          pacingSleeps.push(ms);
          nowMs += ms;
        },
        createRangeReader: (volume) => {
          const bytes = zipById.get(volume.id)!;
          const base = createMemoryReader(
            bytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              activeReads += 1;
              maxConcurrentReads = Math.max(maxConcurrentReads, activeReads);
              try {
                if (
                  !startedFirstReadIds.has(volume.id) &&
                  startedFirstReadIds.size < 3
                ) {
                  startedFirstReadIds.add(volume.id);
                  if (startedFirstReadIds.size === 3) {
                    threeReadsActive.resolve();
                  }
                  await firstReadGate.promise;
                }
                return await base.readRange(offset, length, signal);
              } finally {
                activeReads -= 1;
              }
            },
          };
        },
        createWorkerClient: () =>
          createMockWorkerClient(async (data) => {
            activeEncodes += 1;
            maxConcurrentEncodes = Math.max(
              maxConcurrentEncodes,
              activeEncodes,
            );
            encodeOrder.push(data.byteLength - 10);
            encodeCallNum += 1;
            try {
              if (encodeCallNum === 1) {
                firstEncodeStarted.resolve();
                await firstEncodeRelease.promise;
              }
              return {
                blob: new Blob([new Uint8Array([1, 2])], {
                  type: "image/webp",
                }),
                width: 200,
                height: 300,
              };
            } finally {
              activeEncodes -= 1;
            }
          }).handle,
      }),
    );

    // 1. background-low で最大 3 並列かつ開始間隔 167ms ペーシング
    await scheduler.syncQueue();
    await threeReadsActive.promise;
    expect(maxConcurrentReads).toBe(3);
    expect(pacingSleeps.slice(0, 2)).toEqual([167, 167]);
    expect(scheduler.getSnapshot().activeVolumeId).toBe("v-par-1");

    // 3 並列の Range 読込を一斉解放 → 3 件が同時に encodeQueue へ到達しても Worker 同時実行数は常に 1
    firstReadGate.resolve();
    await firstEncodeStarted.promise;
    // マイクロタスクを数回進めて他 2 件が encodeQueue 待機に入るのを待つ
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(maxConcurrentEncodes).toBe(1);
    expect(encodeOrder).toHaveLength(1);

    // 待機中の 2 件が encodeQueue にある状態で pause("reader") → 待機中 2 件は同期遮断され encodeCoverWebp へ投入されない！
    // 投入済み 1 件は解決後に結果破棄され DB は pending のまま
    scheduler.pause("reader");
    firstEncodeRelease.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(encodeOrder).toHaveLength(1);
    expect((await db.volumes.get("v-par-1"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-par-2"))?.coverStatus).toBe("pending");
    expect((await db.volumes.get("v-par-3"))?.coverStatus).toBe("pending");

    // resume("reader") で全 4 巻が完走し、最大エンコード並列数は終始 1 を維持
    scheduler.resume("reader");
    const finalSnap = await waitForIdle(scheduler);
    expect(maxConcurrentEncodes).toBe(1);
    expect(finalSnap).toMatchObject({
      phase: "idle",
      totalCount: 4,
      readyCount: 4,
      pendingCount: 0,
      errorCount: 0,
    });

    scheduler.dispose();
  });

  it("並列実行中のpause全abort・片側ルート無効化の個別abort継続・自発AbortError復帰・pause/resume時のアクティブ段階維持・runSyncPass中競合再同期が正しく動作すること (AC-COV-06, AC-COV-07)", async () => {
    await seedEnabledRoot("root-1");
    await seedEnabledRoot("root-2");
    const zipBytes = makeZipBytes();
    await db.series.bulkPut([
      makeSeries({ id: "s-r1", title: "作品R1", lastReadAt: 2000 }),
      makeSeries({ id: "s-r2", title: "作品R2", lastReadAt: 1000 }),
    ]);
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-r1",
        seriesId: "s-r1",
        driveFileId: "df-r1",
        rootFolderId: "root-1",
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-r2",
        seriesId: "s-r2",
        driveFileId: "df-r2",
        rootFolderId: "root-2",
      }),
    ]);

    const r1Started = createDeferred<AbortSignal>();
    const r2Started = createDeferred<AbortSignal>();
    const r2Release = createDeferred<void>();
    let r2FirstCall = true;
    let spontaneousAbortOnce = true;

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: (volume) => {
          const base = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              if (volume.id === "v-r1") {
                r1Started.resolve(signal!);
                return await new Promise<Uint8Array>((_resolve, reject) => {
                  signal?.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                });
              }
              if (volume.id === "v-r2" && r2FirstCall) {
                r2FirstCall = false;
                r2Started.resolve(signal!);
                await r2Release.promise;
                if (spontaneousAbortOnce) {
                  spontaneousAbortOnce = false;
                  throw new DOMException("Transient abort", "AbortError");
                }
              }
              return await base.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    scheduler.setViewportVolumeIds("bookshelf", new Set(["v-r1", "v-r2"]));
    await scheduler.syncQueue();
    const sig1 = await r1Started.promise;
    const sig2 = await r2Started.promise;
    expect(sig1.aborted).toBe(false);
    expect(sig2.aborted).toBe(false);

    // 1. root-1 のみ無効化して syncQueue() -> v-r1 のみ同期 abort され、健全な root-2 の v-r2 は継続・自発 AbortError 復帰して ready 完了する
    await db.driveSyncRoots.update("root-1", { enabled: 0 });
    await scheduler.syncQueue();
    expect(sig1.aborted).toBe(true);
    expect(sig2.aborted).toBe(false);

    r2Release.resolve();
    const snapAfterR2 = await waitForIdle(scheduler);
    expect(snapAfterR2).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    expect((await db.volumes.get("v-r2"))?.coverStatus).toBe("ready");
    expect((await db.volumes.get("v-r1"))?.coverStatus).toBe("pending");
    scheduler.dispose();

    // 2. アクティブクールダウン段階中の pause("reader")->resume("reader") が stage と並列 1 を破壊しないこと、
    //    および transientSuspended からの resume() で安全再開すること
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-cd" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-cd-1",
        seriesId: "s-cd",
        driveFileId: "df-cd-1",
      }),
    );

    const cooldownWaits: number[] = [];
    const stage1Entered = createDeferred<void>();
    const stage1Gate = createDeferred<void>();
    let rlMode: "429-always" | "ok" = "429-always";
    let rlSleepIdx = 0;
    let cdNowMs = 1_000;

    const cdScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        now: () => cdNowMs,
        sleep: (ms, signal) => {
          cooldownWaits.push(ms);
          rlSleepIdx += 1;
          if (rlSleepIdx === 1) {
            stage1Entered.resolve();
            return new Promise<void>((resolve) => {
              const onAbort = () => {
                cdNowMs += 500;
                resolve();
              };
              signal.addEventListener("abort", onAbort, { once: true });
              void stage1Gate.promise.then(() => {
                signal.removeEventListener("abort", onAbort);
                cdNowMs += ms;
                resolve();
              });
            });
          }
          cdNowMs += ms;
          return Promise.resolve();
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange(offset, length, signal) {
            if (rlMode === "429-always") {
              throw new ZipArchiveError("READ_ERROR", "429", undefined, {
                httpStatus: 429,
                isRateLimited: true,
              });
            }
            return createMemoryReader(
              zipBytes,
              `gdrive:${volume.driveFileId}`,
            ).readRange(offset, length, signal);
          },
        }),
      }),
    );

    await cdScheduler.syncQueue();
    await stage1Entered.promise;
    expect(cooldownWaits).toEqual([5_000]);

    // Stage 1 待機中に pause("reader") -> resume("reader") しても stage 1 が維持され、次の 429 は Stage 2 (15s) -> Stage 3 (45s) -> transientSuspended へ進む
    cdScheduler.pause("reader");
    stage1Gate.resolve();
    cdScheduler.resume("reader");
    const cdSuspended = await waitForIdle(cdScheduler);
    expect(cooldownWaits).toEqual([5_000, 15_000, 45_000]);
    expect(cdSuspended).toMatchObject({
      phase: "idle",
      pendingCount: 1,
      errorCount: 0,
    });

    // transientSuspended 中に pause("reader") -> resume("reader") で stage=0 リセット＋自動再開して ready 完了
    rlMode = "ok";
    cdScheduler.pause("reader");
    cdScheduler.resume("reader");
    const cdRecovered = await waitForIdle(cdScheduler);
    expect(cdRecovered).toMatchObject({
      phase: "idle",
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    cdScheduler.dispose();

    // 3. runSyncPass の DB 読込中に active タスクが永続化完了しても、世代変化検知による自動再同期で readyCount/totalCount が欠落しないこと
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-race" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-sync-race",
        seriesId: "s-race",
        driveFileId: "df-sync-race",
      }),
    );

    const baseSeriesRepo = new DexieSeriesRepository(db);
    const saveGate = createDeferred<void>();
    const saveWaiting = createDeferred<void>();
    const listSeriesGate = createDeferred<void>();
    const listSeriesWaiting = createDeferred<void>();
    let holdSeriesOnce = false;
    let holdSaveOnce = true;
    const baseVolumesRepo = new DexieVolumesRepository(db);

    const raceScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        seriesRepo: {
          listActive: async () => {
            const list = await baseSeriesRepo.listActive();
            if (holdSeriesOnce) {
              holdSeriesOnce = false;
              listSeriesWaiting.resolve();
              await listSeriesGate.promise;
            }
            return list;
          },
        },
        volumesRepo: {
          getById: (id) => baseVolumesRepo.getById(id),
          listVisibleByEnabledRoots: (ids) =>
            baseVolumesRepo.listVisibleByEnabledRoots(ids),
          saveCoverReady: async (input) => {
            if (holdSaveOnce) {
              holdSaveOnce = false;
              saveWaiting.resolve();
              await saveGate.promise;
            }
            return baseVolumesRepo.saveCoverReady(input);
          },
          saveCoverError: (input) => baseVolumesRepo.saveCoverError(input),
          resetErrorCoversToPending: (input) =>
            baseVolumesRepo.resetErrorCoversToPending(input),
          resetSeriesCoversToPending: (input) =>
            baseVolumesRepo.resetSeriesCoversToPending(input),
        },
      }),
    );

    await raceScheduler.syncQueue();
    await saveWaiting.promise;

    // saveCoverReady 実行前に syncQueue() を開始し、古い pending 一覧を読ませた直後に seriesRepo.listActive で停止させる
    holdSeriesOnce = true;
    const midSyncPromise = raceScheduler.syncQueue();
    await listSeriesWaiting.promise;

    // この間に saveCoverReady を完了させる（stateMutationSeq が進む）
    saveGate.resolve();
    await vi.waitFor(() => {
      expect(raceScheduler.getSnapshot().readyCount).toBe(1);
    });

    // 止めていた古い runSyncPass を解放しても、stateMutationSeq 不一致により自動再同期され readyCount=1 / totalCount=1 が維持される
    listSeriesGate.resolve();
    await midSyncPromise;
    expect(raceScheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    raceScheduler.dispose();
  });

  it("pause('cover-restore')とnotifyVolumesRestoredにより復元済み巻をキューから即時除外・進捗整合・イベント配信し、resumeで未復元巻のみ通常抽出へフォールバックすること (AC-COV-13, AC-COV-14)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.put(makeSeries({ id: "s-cr" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-cr-1",
        seriesId: "s-cr",
        driveFileId: "df-cr-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-cr-2",
        seriesId: "s-cr",
        driveFileId: "df-cr-2",
        volumeNumber: 2,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-cr-3",
        seriesId: "s-cr",
        driveFileId: "df-cr-3",
        volumeNumber: 3,
      }),
    ]);

    const readVolumeIds: string[] = [];
    const firstReadGate = createDeferred<AbortSignal>();
    let blockFirst = true;

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: (volume) => {
          const base = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              readVolumeIds.push(volume.id);
              if (blockFirst && volume.id === "v-cr-1") {
                blockFirst = false;
                firstReadGate.resolve(signal!);
                return await new Promise<Uint8Array>((_resolve, reject) => {
                  signal?.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                });
              }
              return await base.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    const emittedEvents: CoverExtractionVolumeUpdateEvent[] = [];
    scheduler.subscribeVolumeUpdated((ev) => emittedEvents.push(ev));

    // 空配列呼び出しは no-op
    scheduler.notifyVolumesRestored([]);
    expect(emittedEvents).toHaveLength(0);

    await scheduler.syncQueue();
    const firstSig = await firstReadGate.promise;

    // 1. cover-restore 一時停止で進行中通信を同期 abort
    scheduler.pause("cover-restore");
    expect(firstSig.aborted).toBe(true);
    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      totalCount: 3,
      readyCount: 0,
      pendingCount: 3,
      pauseReasons: ["cover-restore"],
    });

    // 2. パック復元で v-cr-1, v-cr-2 を DB 反映し notifyVolumesRestored を呼ぶ（重複・未知 ID 混入でも二重計上しない）
    const volumesRepo = new DexieVolumesRepository(db);
    const restoredBlob = new Blob([new Uint8Array([5, 6, 7])], {
      type: "image/webp",
    });
    const applied = await volumesRepo.applyRestoredCoversBatch([
      {
        volumeId: "v-cr-1",
        expectedDriveFileId: "df-cr-1",
        expectedMd5Checksum: "md5-1",
        expectedFileSize: zipBytes.byteLength,
        expectedCoverCropMode: "auto",
        expectedCoverPageIndex: 0,
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_000,
      },
      {
        volumeId: "v-cr-2",
        expectedDriveFileId: "df-cr-2",
        expectedMd5Checksum: "md5-1",
        expectedFileSize: zipBytes.byteLength,
        expectedCoverCropMode: "auto",
        expectedCoverPageIndex: 0,
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_000,
      },
    ]);
    expect(applied).toHaveLength(2);

    scheduler.notifyVolumesRestored([
      ...applied,
      applied[0]!,
      {
        volumeId: "v-unknown",
        seriesId: "s-unknown",
        coverStatus: "ready",
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_000,
      },
    ]);

    expect(scheduler.getSnapshot()).toMatchObject({
      phase: "paused",
      totalCount: 3,
      readyCount: 2,
      pendingCount: 1,
      errorCount: 0,
      pauseReasons: ["cover-restore"],
    });
    expect(emittedEvents.map((e) => e.volumeId)).toEqual([
      "v-cr-1",
      "v-cr-2",
      "v-cr-1",
      "v-unknown",
    ]);

    // 3. 復元終了: syncQueue() -> resume("cover-restore") で未復元の v-cr-3 のみ通常 Drive 抽出されること
    readVolumeIds.length = 0;
    await scheduler.syncQueue();
    scheduler.resume("cover-restore");
    const afterFallback = await waitForIdle(scheduler);
    expect(afterFallback).toMatchObject({
      phase: "idle",
      totalCount: 3,
      readyCount: 3,
      pendingCount: 0,
      errorCount: 0,
      pauseReasons: [],
    });
    expect(readVolumeIds.every((id) => id === "v-cr-3")).toBe(true);
    expect(readVolumeIds.length).toBeGreaterThan(0);

    // 4. 非 pause 下で実行中タスクへ notifyVolumesRestored が来た場合も同期 abort して即時反映・空キュー化できること
    await db.volumes.update("v-cr-3", {
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });
    const activeRestoreSigGate = createDeferred<AbortSignal>();
    const activeScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange(_offset, _length, signal) {
            activeRestoreSigGate.resolve(signal!);
            return await new Promise<Uint8Array>((_resolve, reject) => {
              signal?.addEventListener(
                "abort",
                () => reject(new DOMException("Aborted", "AbortError")),
                { once: true },
              );
            });
          },
        }),
      }),
    );
    await activeScheduler.syncQueue();
    const activeSig = await activeRestoreSigGate.promise;
    activeScheduler.notifyVolumesRestored([
      {
        volumeId: "v-cr-3",
        seriesId: "s-cr",
        coverStatus: "ready",
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_100,
      },
    ]);
    expect(activeSig.aborted).toBe(true);
    expect(activeScheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      totalCount: 3,
      readyCount: 3,
      pendingCount: 0,
      activeVolumeId: null,
    });

    // dispose 後および NoopCoverExtractionScheduler でも無害動作
    activeScheduler.dispose();
    activeScheduler.notifyVolumesRestored(applied);
    const noop = new NoopCoverExtractionScheduler();
    noop.notifyVolumesRestored(applied);

    scheduler.dispose();
  });

  it("drainEncodeQueue内でWorker生成やencodeCoverWebpが同期例外を送出してもencodeInFlightがデッドロックせず後続巻が正常完了すること (AC-COV-12)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();

    // 1. createWorkerClient が初回のみ同期例外を送出しても、並走待機中の次巻がデッドロックせず ready 完了すること
    await db.series.put(makeSeries({ id: "s-sync-throw-1" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-sync-1",
        seriesId: "s-sync-throw-1",
        driveFileId: "df-sync-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-sync-2",
        seriesId: "s-sync-throw-1",
        driveFileId: "df-sync-2",
        volumeNumber: 2,
      }),
    ]);

    let createAttempts = 0;
    const scheduler1 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createWorkerClient: () => {
          createAttempts += 1;
          if (createAttempts === 1) {
            throw new Error("Worker construction failed synchronously");
          }
          return createMockWorkerClient().handle;
        },
      }),
    );
    scheduler1.setViewportVolumeIds(
      "bookshelf",
      new Set(["v-sync-1", "v-sync-2"]),
    );
    await scheduler1.syncQueue();
    const snap1 = await waitForIdle(scheduler1);
    expect(snap1).toMatchObject({
      phase: "idle",
      totalCount: 2,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 1,
    });
    expect(createAttempts).toBe(2);
    scheduler1.dispose();

    // 2. 直前エンコード完了時の .then() 経由 drainEncodeQueue() で次巻の encodeCoverWebp が同期例外を送出しても、
    //    当該巻のみ error 確定し、さらに後続の 3 冊目がデッドロックせず ready 完了すること
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-sync-throw-2" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-chain-1",
        seriesId: "s-sync-throw-2",
        driveFileId: "df-chain-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-chain-2",
        seriesId: "s-sync-throw-2",
        driveFileId: "df-chain-2",
        volumeNumber: 2,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-chain-3",
        seriesId: "s-sync-throw-2",
        driveFileId: "df-chain-3",
        volumeNumber: 3,
      }),
    ]);

    const firstEncodeStarted = createDeferred<void>();
    const firstEncodeGate = createDeferred<EncodeCoverWebpResult>();
    const allSlicesRead = createDeferred<void>();
    let sliceReadCount = 0;
    let encodeCallCount = 0;

    const scheduler2 = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        createRangeReader: (volume) => {
          const base = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              const bytes = await base.readRange(offset, length, signal);
              // 2 回目の Range（ページスライス）読込完了数を追跡
              if (offset === 0 && length < zipBytes.byteLength) {
                sliceReadCount += 1;
                if (sliceReadCount === 3) {
                  allSlicesRead.resolve();
                }
              }
              return bytes;
            },
          };
        },
        createWorkerClient: () =>
          createMockWorkerClient(() => {
            encodeCallCount += 1;
            if (encodeCallCount === 1) {
              firstEncodeStarted.resolve();
              return firstEncodeGate.promise;
            }
            if (encodeCallCount === 2) {
              throw new Error("prepareDecodeTransfer synchronous failure");
            }
            return Promise.resolve({
              blob: new Blob([new Uint8Array([1, 2, 3])], {
                type: "image/webp",
              }),
              width: 240,
              height: 350,
            });
          }).handle,
      }),
    );

    scheduler2.setViewportVolumeIds(
      "bookshelf",
      new Set(["v-chain-1", "v-chain-2", "v-chain-3"]),
    );
    await scheduler2.syncQueue();
    await firstEncodeStarted.promise;
    await allSlicesRead.promise;
    // 2 冊目・3 冊目が encodeQueue へ積まれた状態で 1 冊目を完了させる
    await Promise.resolve();
    firstEncodeGate.resolve({
      blob: new Blob([new Uint8Array([9, 8, 7])], { type: "image/webp" }),
      width: 240,
      height: 350,
    });

    const snap2 = await waitForIdle(scheduler2);
    expect(snap2).toMatchObject({
      phase: "idle",
      totalCount: 3,
      readyCount: 2,
      pendingCount: 0,
      errorCount: 1,
    });
    expect(encodeCallCount).toBe(3);
    scheduler2.dispose();
  });

  it("notifyVolumesRestoredが初期syncQueue並走中もstateMutationSeqを進めて古いpending上書きを防ぎ、backoff待機中の全件復元完了時に即idle遷移すること (AC-COV-14)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    const restoredBlob = new Blob([new Uint8Array([4, 5, 6])], {
      type: "image/webp",
    });

    // 1. 初期 syncQueue() の DB 読込並走中（pendingVolumesById が空の状態）に notifyVolumesRestored() が来ても
    //    stateMutationSeq 更新により古い pending スナップショットで上書き回帰しないこと
    await db.series.put(makeSeries({ id: "s-nr-race" }));
    await db.volumes.put(
      makeVolume(zipBytes.byteLength, {
        id: "v-nr-race",
        seriesId: "s-nr-race",
        driveFileId: "df-nr-race",
      }),
    );

    const baseSeriesRepo = new DexieSeriesRepository(db);
    const baseVolumesRepo = new DexieVolumesRepository(db);
    const listSeriesWaiting = createDeferred<void>();
    const listSeriesGate = createDeferred<void>();
    let holdSeriesOnce = true;

    const raceScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        seriesRepo: {
          listActive: async () => {
            const list = await baseSeriesRepo.listActive();
            if (holdSeriesOnce) {
              holdSeriesOnce = false;
              listSeriesWaiting.resolve();
              await listSeriesGate.promise;
            }
            return list;
          },
        },
      }),
    );
    raceScheduler.pause("cover-restore");

    const initialSyncPromise = raceScheduler.syncQueue();
    await listSeriesWaiting.promise;

    // 初期 syncQueue が古い pending を読んだ直後（まだ pendingVolumesById は空）にバッチ復元＋通知を実行
    const applied = await baseVolumesRepo.applyRestoredCoversBatch([
      {
        volumeId: "v-nr-race",
        expectedDriveFileId: "df-nr-race",
        expectedMd5Checksum: "md5-1",
        expectedFileSize: zipBytes.byteLength,
        expectedCoverCropMode: "auto",
        expectedCoverPageIndex: 0,
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_200,
      },
    ]);
    expect(applied).toHaveLength(1);
    raceScheduler.notifyVolumesRestored(applied);

    listSeriesGate.resolve();
    await initialSyncPromise;

    expect(raceScheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
    });
    raceScheduler.dispose();

    // 2. 非 pause 下の backoff 待機中に残件すべてが notifyVolumesRestored() で復元完了したら
    //    backoff スリープを即時中断して phase="idle" へ遷移すること（残件がある間は backoff を維持）
    await resetTestDb();
    await seedEnabledRoot("root-1");
    await db.series.put(makeSeries({ id: "s-nr-bo" }));
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-nr-bo-1",
        seriesId: "s-nr-bo",
        driveFileId: "df-nr-bo-1",
        volumeNumber: 1,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-nr-bo-2",
        seriesId: "s-nr-bo",
        driveFileId: "df-nr-bo-2",
        volumeNumber: 2,
      }),
    ]);

    const backoffSignalDeferred = createDeferred<AbortSignal>();
    const backoffScheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        sleep: async (ms, signal) => {
          if (ms === 5_000) {
            backoffSignalDeferred.resolve(signal);
            await new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => resolve(), { once: true });
            });
            return;
          }
        },
        createRangeReader: (volume) => ({
          sourceId: `gdrive:${volume.driveFileId}`,
          totalSize: volume.fileSize,
          async readRange() {
            throw new ZipArchiveError("READ_ERROR", "429", undefined, {
              httpStatus: 429,
              isRateLimited: true,
            });
          },
        }),
      }),
    );

    await backoffScheduler.syncQueue();
    const backoffSignal = await backoffSignalDeferred.promise;
    expect(backoffScheduler.getSnapshot()).toMatchObject({
      phase: "backoff",
      readyCount: 0,
      pendingCount: 2,
    });

    // 2 冊のうち 1 冊のみ復元 -> 残り 1 冊があるため backoff を維持
    backoffScheduler.notifyVolumesRestored([
      {
        volumeId: "v-nr-bo-1",
        seriesId: "s-nr-bo",
        coverStatus: "ready",
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_300,
      },
    ]);
    expect(backoffSignal.aborted).toBe(false);
    expect(backoffScheduler.getSnapshot()).toMatchObject({
      phase: "backoff",
      readyCount: 1,
      pendingCount: 1,
    });

    // 最後の 1 冊も復元完了 -> 即座に backoff スリープを中断し phase="idle" へ遷移
    backoffScheduler.notifyVolumesRestored([
      {
        volumeId: "v-nr-bo-2",
        seriesId: "s-nr-bo",
        coverStatus: "ready",
        coverBlob: restoredBlob,
        coverUpdatedAt: 9_400,
      },
    ]);
    expect(backoffSignal.aborted).toBe(true);
    expect(backoffScheduler.getSnapshot()).toMatchObject({
      phase: "idle",
      totalCount: 2,
      readyCount: 2,
      pendingCount: 0,
    });
    backoffScheduler.dispose();
  });

  it("background-lowスロットル待機中にviewport-high昇格と即時降格が起きた場合でも167ms開始間隔を素通りせず残余時間を再待機すること (AC-COV-03)", async () => {
    await seedEnabledRoot("root-1");
    const zipBytes = makeZipBytes();
    await db.series.bulkPut([
      makeSeries({ id: "s-th-1", updatedAt: 20_000 }),
      makeSeries({ id: "s-th-2", updatedAt: 10_000 }),
    ]);
    await db.volumes.bulkPut([
      makeVolume(zipBytes.byteLength, {
        id: "v-th-1",
        seriesId: "s-th-1",
        driveFileId: "df-th-1",
        updatedAt: 20_000,
      }),
      makeVolume(zipBytes.byteLength, {
        id: "v-th-2",
        seriesId: "s-th-2",
        driveFileId: "df-th-2",
        updatedAt: 10_000,
      }),
    ]);

    let virtualNow = 10_000;
    const sleepCalls: number[] = [];
    const firstSleepStarted = createDeferred<void>();
    const firstReadStarted = createDeferred<void>();
    const firstReadGate = createDeferred<void>();
    const startTimesByVol = new Map<string, number>();

    const scheduler = new CoverExtractionSchedulerCore(
      createBaseDeps(zipBytes, {
        now: () => virtualNow,
        sleep: async (ms, signal) => {
          sleepCalls.push(ms);
          if (sleepCalls.length === 1) {
            firstSleepStarted.resolve();
            await new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => resolve(), { once: true });
            });
            return;
          }
          virtualNow += ms;
        },
        createRangeReader: (volume) => {
          const base = createMemoryReader(
            zipBytes,
            `gdrive:${volume.driveFileId}`,
          );
          return {
            sourceId: base.sourceId,
            totalSize: base.totalSize,
            async readRange(offset, length, signal) {
              if (!startTimesByVol.has(volume.id)) {
                startTimesByVol.set(volume.id, virtualNow);
              }
              if (volume.id === "v-th-1") {
                firstReadStarted.resolve();
                await firstReadGate.promise;
              }
              return await base.readRange(offset, length, signal);
            },
          };
        },
      }),
    );

    await scheduler.syncQueue();
    await Promise.all([firstReadStarted.promise, firstSleepStarted.promise]);
    expect(sleepCalls).toEqual([167]);

    // 50ms のみ経過した時点で viewport-high 昇格（スロットル中断）→ 同一ターン内で即降格（空集合）
    virtualNow = 10_050;
    scheduler.setViewportVolumeIds("bookshelf", new Set(["v-th-2"]));
    scheduler.setViewportVolumeIds("bookshelf", new Set());

    firstReadGate.resolve();
    const finalSnap = await waitForIdle(scheduler);
    expect(finalSnap).toMatchObject({
      phase: "idle",
      readyCount: 2,
      pendingCount: 0,
    });

    // 残余 117ms (167 - 50) の再待機が行われ、v-th-2 が 10_167 に開始されること
    expect(sleepCalls).toEqual([167, 117]);
    expect(startTimesByVol.get("v-th-1")).toBe(10_000);
    expect(startTimesByVol.get("v-th-2")).toBe(10_167);
    scheduler.dispose();
  });
});
