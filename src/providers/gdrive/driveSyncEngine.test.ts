import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetTestDb } from "../../storage/db";
import { DexieCollectionsRepository } from "../../storage/repositories/collectionsRepository";
import { DexieDriveSyncMetaRepository } from "../../storage/repositories/driveSyncMetaRepository";
import { DexieDriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import { DexieReadingProgressRepository } from "../../storage/repositories/readingProgressRepository";
import { DexieSeriesRepository } from "../../storage/repositories/seriesRepository";
import { DexieVolumesRepository } from "../../storage/repositories/volumesRepository";
import { DexieZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import { DriveApiError } from "./driveApiErrors";
import { GOOGLE_DRIVE_FOLDER_MIME_TYPE } from "./driveHttpClient";
import { DefaultDriveSyncEngine } from "./driveSyncEngine";
import { MockDriveSyncClient } from "./mockDriveSyncClient";
import type { DriveSyncClient, DriveSyncFileItem } from "./types";

function createTestContext(options?: {
  readonly client?: DriveSyncClient;
  readonly now?: () => number;
  readonly maxParentBatchSize?: number;
  readonly maxAncestorDepth?: number;
}) {
  const now = options?.now ?? (() => 1_700_000_000_000);
  const mockClient =
    options?.client === undefined ? new MockDriveSyncClient() : null;
  const driveSyncClient = options?.client ?? mockClient!;
  const driveSyncRootsRepo = new DexieDriveSyncRootsRepository(db, { now });
  const driveSyncMetaRepo = new DexieDriveSyncMetaRepository(db);
  const seriesRepo = new DexieSeriesRepository(db, { now });
  const volumesRepo = new DexieVolumesRepository(db, { now });
  const zipIndexCacheRepo = new DexieZipIndexCacheRepository(db, { now });
  const engine = new DefaultDriveSyncEngine({
    driveSyncClient,
    driveSyncRootsRepo,
    driveSyncMetaRepo,
    seriesRepo,
    volumesRepo,
    zipIndexCacheRepo,
    now,
    maxParentBatchSize: options?.maxParentBatchSize,
    maxAncestorDepth: options?.maxAncestorDepth,
  });

  return {
    mockClient,
    driveSyncClient,
    driveSyncRootsRepo,
    driveSyncMetaRepo,
    seriesRepo,
    volumesRepo,
    zipIndexCacheRepo,
    engine,
  };
}

describe("DefaultDriveSyncEngine", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("有効ルートが0件のときはAPI通信を行わずskipped-no-rootsを返し既存データを保護すること (AC-GD-09)", async () => {
    const ctx = createTestContext();
    const tokenSpy = vi.spyOn(ctx.driveSyncClient, "getStartPageToken");
    const listSpy = vi.spyOn(ctx.driveSyncClient, "listItemsInParents");

    // 1件登録して無効化
    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });
    await ctx.engine.sync();
    expect(tokenSpy).toHaveBeenCalledTimes(1);

    await ctx.driveSyncRootsRepo.setEnabled("mock-folder-comics", false);
    tokenSpy.mockClear();
    listSpy.mockClear();

    const result = await ctx.engine.sync();
    expect(result).toEqual({
      mode: "skipped-no-roots",
      scannedRoots: 0,
      upsertedVolumes: 0,
      trashedVolumes: 0,
      invalidatedZipCaches: 0,
      syncedAt: 1_700_000_000_000,
    });
    expect(tokenSpy).not.toHaveBeenCalled();
    expect(listSpy).not.toHaveBeenCalled();
    // 既存 volumes は削除されず保持されていること
    const stored = await ctx.volumesRepo.listByRootFolderIds(
      new Set(["mock-folder-comics"]),
    );
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((vol) => vol.isTrashed === 0)).toBe(true);
  });

  it("フルスキャンでBFS開始前にstartPageTokenを取得し、多段サブフォルダ・バッチ分割・循環ガード・非アーカイブ＆対象外除外・親フォルダ補完・消失巻ゴミ箱化を行うこと (AC-GD-09, AC-GD-10)", async () => {
    const callOrder: string[] = [];
    const mockClient = new MockDriveSyncClient({ pageSize: 2 });
    // 循環参照フォルダ + ルート直下の数字のみファイル + ゴミ箱済みファイルを追加
    mockClient.upsertItem(
      {
        id: "loop-folder",
        name: "Loop",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-action", "loop-folder"],
        size: null,
        md5Checksum: null,
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "root-direct-num",
        name: "02.cbz",
        mimeType: "application/zip",
        parents: ["mock-folder-comics"],
        size: 2048,
        md5Checksum: "md5-root-num",
        modifiedTime: 2000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "null-size-zip",
        name: "サイズ未定 第01巻.zip",
        mimeType: "application/zip",
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 2000,
        trashed: false,
      },
      false,
    );

    const origGetStart = mockClient.getStartPageToken.bind(mockClient);
    const origListItems = mockClient.listItemsInParents.bind(mockClient);
    vi.spyOn(mockClient, "getStartPageToken").mockImplementation(async (s) => {
      callOrder.push("getStartPageToken");
      return origGetStart(s);
    });
    vi.spyOn(mockClient, "listItemsInParents").mockImplementation(
      async (parents, opts) => {
        callOrder.push(`listItemsInParents:${parents.length}`);
        const page = await origListItems(parents, opts);
        // ゴミ箱済み・無関係親の項目が混入しても無視されること
        return {
          ...page,
          files: [
            ...page.files,
            {
              id: "ignored-trashed",
              name: "trashed.cbz",
              mimeType: "application/zip",
              parents: ["mock-folder-comics"],
              size: 10,
              md5Checksum: null,
              modifiedTime: 100,
              trashed: true,
            },
            {
              id: "ignored-orphan",
              name: "orphan.cbz",
              mimeType: "application/zip",
              parents: ["unrelated-parent"],
              size: 10,
              md5Checksum: null,
              modifiedTime: 100,
              trashed: false,
            },
          ],
        };
      },
    );

    const ctx = createTestContext({
      client: mockClient,
      maxParentBatchSize: 2,
    });
    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });

    const result1 = await ctx.engine.sync();
    expect(callOrder[0]).toBe("getStartPageToken");
    expect(result1.mode).toBe("full");
    expect(result1.scannedRoots).toBe(1);
    expect(result1.upsertedVolumes).toBe(6);
    expect(result1.trashedVolumes).toBe(0);

    // 対象外フォルダ・README.txt は取り込まれていないこと
    expect(
      await ctx.volumesRepo.getByDriveFileId("mock-file-outside"),
    ).toBeNull();
    expect(
      await ctx.volumesRepo.getByDriveFileId("mock-file-readme"),
    ).toBeNull();

    // サブフォルダ配下の 01.cbz は親フォルダ "[高橋留美子] めぞん一刻" で補完されていること
    const fallbackVol = await ctx.volumesRepo.getByDriveFileId(
      "mock-file-parent-fallback",
    );
    expect(fallbackVol).not.toBeNull();
    const fallbackSeries = await ctx.seriesRepo.getById(fallbackVol!.seriesId);
    expect(fallbackSeries?.title).toBe("めぞん一刻");
    expect(fallbackSeries?.authors).toEqual(["高橋留美子"]);

    // ルート直下の 02.cbz はルートフォルダ名 "Comics" で補完されないこと
    const rootDirectVol =
      await ctx.volumesRepo.getByDriveFileId("root-direct-num");
    const rootDirectSeries = await ctx.seriesRepo.getById(
      rootDirectVol!.seriesId,
    );
    expect(rootDirectSeries?.title).toBe("02");

    // syncMeta に startPageToken と syncedRootFolderIds が保存されていること
    const meta1 = await ctx.driveSyncMetaRepo.getSyncState();
    expect(meta1.startPageToken).toBe("0");
    expect(meta1.syncedRootFolderIds).toEqual(["mock-folder-comics"]);

    // 別ルート（mock-folder-manga）を追加すると未同期ルート検知で自動フルスキャン切替
    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-manga",
      folderName: "自炊マンガ",
    });
    const result2 = await ctx.engine.sync();
    expect(result2.mode).toBe("full");
    expect(result2.scannedRoots).toBe(2);
    expect(
      await ctx.volumesRepo.getByDriveFileId("mock-file-manga-1"),
    ).not.toBeNull();

    // mock-folder-manga を無効化した上で mock-file-vol2 を削除して forceFullScan
    // -> 有効ルートの消失巻のみ isTrashed=1 となり、無効化ルートの mock-file-manga-1 は保護されること
    await ctx.driveSyncRootsRepo.setEnabled("mock-folder-manga", false);
    mockClient.removeItem("mock-file-vol2", false);
    const result3 = await ctx.engine.sync({ forceFullScan: true });
    expect(result3.mode).toBe("full");
    expect(result3.trashedVolumes).toBe(1);
    expect(
      (await ctx.volumesRepo.getByDriveFileId("mock-file-vol2"))?.isTrashed,
    ).toBe(1);
    expect(
      (await ctx.volumesRepo.getByDriveFileId("mock-file-manga-1"))?.isTrashed,
    ).toBe(0);
    // syncedRootFolderIds は有効ルートのみで上書きされていること
    expect(
      (await ctx.driveSyncMetaRepo.getSyncState()).syncedRootFolderIds,
    ).toEqual(["mock-folder-comics"]);

    // 無効化していたルートを再有効化すると syncedRootFolderIds 不一致で自動フルスキャン
    await ctx.driveSyncRootsRepo.setEnabled("mock-folder-manga", true);
    const result4 = await ctx.engine.sync();
    expect(result4.mode).toBe("full");
    expect(result4.scannedRoots).toBe(2);
  });

  it("changes.list増分同期で複数変更畳み込み・未知親フォルダ遡り（メモ化/ゴミ箱祖先打切り/循環・深度ガード）・無効ルート保護・フォルダ変更＆410自動フルスキャン切替を行うこと (AC-GD-10)", async () => {
    const mockClient = new MockDriveSyncClient({ pageSize: 2 });
    const ctx = createTestContext({
      client: mockClient,
      maxAncestorDepth: 3,
    });

    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });
    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-manga",
      folderName: "自炊マンガ",
    });
    await ctx.engine.sync();

    // mock-folder-manga を一時無効化（この配下の既存巻は増分同期の削除イベントでも保護される）
    await ctx.driveSyncRootsRepo.setEnabled("mock-folder-manga", false);
    // syncedRootFolderIds を mock-folder-comics のみに揃えるため1回差分同期
    const prep = await ctx.engine.sync();
    expect(prep.mode).toBe("incremental");

    // 1. 未知の深層サブフォルダを事前に配置（recordChange=false でフォルダ変更イベント自体は出さない）
    mockClient.upsertItem(
      {
        id: "deep-sub-1",
        name: "新着シリーズ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-action"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    // ゴミ箱祖先フォルダ
    mockClient.upsertItem(
      {
        id: "trashed-ancestor",
        name: "ゴミ箱親",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: true,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "child-of-trashed",
        name: "子フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["trashed-ancestor"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "grandchild-of-trashed",
        name: "孫フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["child-of-trashed"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    // 循環祖先フォルダ
    mockClient.upsertItem(
      {
        id: "cycle-a",
        name: "CycleA",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["cycle-b"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "cycle-b",
        name: "CycleB",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["cycle-a"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    // 深度上限超過フォルダチェーン (depth > 3)
    mockClient.upsertItem(
      {
        id: "d1",
        name: "D1",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "d2",
        name: "D2",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["d1"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "d3",
        name: "D3",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["d2"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "d4",
        name: "D4",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["d3"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );

    // 同一 fileId への連続変更（畳み込みで最新のみ適用）+ メモ化確認用2本目
    mockClient.upsertItem({
      id: "inc-new-1",
      name: "仮タイトル 第01巻.cbz",
      mimeType: "application/zip",
      parents: ["deep-sub-1"],
      size: 1000,
      md5Checksum: "m1",
      modifiedTime: 4000,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "inc-new-1",
      name: "確定タイトル 第01巻.cbz",
      mimeType: "application/zip",
      parents: ["deep-sub-1"],
      size: 2000,
      md5Checksum: "m2",
      modifiedTime: 5000,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "inc-new-2",
      name: "確定タイトル 第02巻.cbz",
      mimeType: "application/zip",
      parents: ["deep-sub-1"],
      size: 2100,
      md5Checksum: "m3",
      modifiedTime: 5100,
      trashed: false,
    });
    // ゴミ箱祖先配下・循環祖先配下・深度超過・親なし・非アーカイブ・対象外フォルダ変更は無視
    mockClient.upsertItem({
      id: "under-trashed",
      name: "ゴミ箱祖先.cbz",
      mimeType: "application/zip",
      parents: ["child-of-trashed"],
      size: 500,
      md5Checksum: null,
      modifiedTime: 5200,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "under-grandchild-trashed",
      name: "ゴミ箱孫.cbz",
      mimeType: "application/zip",
      parents: ["grandchild-of-trashed"],
      size: 500,
      md5Checksum: null,
      modifiedTime: 5200,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "under-cycle",
      name: "循環祖先.cbz",
      mimeType: "application/zip",
      parents: ["cycle-a"],
      size: 500,
      md5Checksum: null,
      modifiedTime: 5200,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "under-deep",
      name: "深度超過.cbz",
      mimeType: "application/zip",
      parents: ["d4"],
      size: 500,
      md5Checksum: null,
      modifiedTime: 5200,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "no-parent-zip",
      name: "親なし.cbz",
      mimeType: "application/zip",
      parents: [],
      size: 500,
      md5Checksum: null,
      modifiedTime: 5200,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "outside-folder-change",
      name: "対象外サブフォルダ",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      parents: ["mock-folder-other"],
      size: null,
      md5Checksum: null,
      modifiedTime: 5200,
      trashed: false,
    });
    // 有効ルート所属の既存巻をルート外へ移動 -> isTrashed=1
    mockClient.upsertItem({
      id: "mock-file-vol2",
      name: "[尾田栄一郎] ONE PIECE 第02巻.zip",
      mimeType: "application/zip",
      parents: ["mock-folder-other"],
      size: 13_456_789,
      md5Checksum: "md5-op-02",
      modifiedTime: 5300,
      trashed: false,
    });
    // 有効ルート所属の既存巻を非アーカイブ拡張子へリネーム -> isTrashed=1
    mockClient.upsertItem({
      id: "mock-file-omnibus",
      name: "AKIRA.txt",
      mimeType: "text/plain",
      parents: ["mock-folder-scifi"],
      size: 45_000_000,
      md5Checksum: "md5-akira-0103",
      modifiedTime: 5400,
      trashed: false,
    });
    // 無効化中ルート所属の既存巻に removed イベントが来ても保護（isTrashed=0 のまま）
    mockClient.removeItem("mock-file-manga-1");
    // 未登録ファイルの削除・非アーカイブ新規は無視
    mockClient.removeItem("never-tracked-id");
    mockClient.upsertItem({
      id: "untracked-txt",
      name: "memo.txt",
      mimeType: "text/plain",
      parents: ["mock-folder-comics"],
      size: 100,
      md5Checksum: null,
      modifiedTime: 5500,
      trashed: false,
    });

    const incResult = await ctx.engine.sync();
    expect(incResult.mode).toBe("incremental");
    expect(incResult.upsertedVolumes).toBe(2);
    expect(incResult.trashedVolumes).toBe(2);

    const incVol1 = await ctx.volumesRepo.getByDriveFileId("inc-new-1");
    expect(incVol1?.rawFileName).toBe("確定タイトル 第01巻.cbz");
    expect(incVol1?.rootFolderId).toBe("mock-folder-comics");
    expect(await ctx.volumesRepo.getByDriveFileId("under-trashed")).toBeNull();
    expect(await ctx.volumesRepo.getByDriveFileId("under-cycle")).toBeNull();
    expect(await ctx.volumesRepo.getByDriveFileId("under-deep")).toBeNull();
    expect(await ctx.volumesRepo.getByDriveFileId("no-parent-zip")).toBeNull();
    expect(
      (await ctx.volumesRepo.getByDriveFileId("mock-file-vol2"))?.isTrashed,
    ).toBe(1);
    expect(
      (await ctx.volumesRepo.getByDriveFileId("mock-file-omnibus"))?.isTrashed,
    ).toBe(1);
    // 無効化中ルート所属の巻は保護されていること
    expect(
      (await ctx.volumesRepo.getByDriveFileId("mock-file-manga-1"))?.isTrashed,
    ).toBe(0);

    // 2. フォルダ変更イベント（有効ルート配下サブフォルダのリネーム）-> 自動フルスキャン切替
    mockClient.upsertItem({
      id: "new-sub-under-root",
      name: "新サブフォルダ",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      parents: ["mock-folder-comics"],
      size: null,
      md5Checksum: null,
      modifiedTime: 6000,
      trashed: false,
    });
    const folderFallback1 = await ctx.engine.sync();
    expect(folderFallback1.mode).toBe("full");

    // 3. 既存親フォルダの removed イベント -> 自動フルスキャン切替
    mockClient.pushChange({
      fileId: "mock-folder-action",
      removed: true,
      file: null,
    });
    const folderFallback2 = await ctx.engine.sync();
    expect(folderFallback2.mode).toBe("full");

    // 4. 既存親フォルダ自身の変更イベント -> 自動フルスキャン切替
    mockClient.pushChange({
      fileId: "mock-folder-action",
      removed: false,
      file: {
        id: "mock-folder-action",
        name: "アクション改",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 6100,
        trashed: false,
      },
    });
    const folderFallback3 = await ctx.engine.sync();
    expect(folderFallback3.mode).toBe("full");

    // 5. 410 TOKEN_EXPIRED 発生 -> 自動フルスキャン切替
    mockClient.expireAllIssuedTokens();
    const expiredFallback = await ctx.engine.sync();
    expect(expiredFallback.mode).toBe("full");
  });

  it("リネーム・移動時の再パース追従 vs 手動ロック/手動編集済み保護、MD5/サイズ変化時のZipIndexCache削除・表紙リセット・LWW updatedAt非汚染を保証すること (AC-GD-11, AC-GD-12)", async () => {
    let clock = 1_700_000_000_000;
    const mockClient = new MockDriveSyncClient();
    const ctx = createTestContext({
      client: mockClient,
      now: () => clock,
    });

    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });
    await ctx.engine.sync();

    const vol1Before =
      (await ctx.volumesRepo.getByDriveFileId("mock-file-vol1"))!;
    const vol2Before =
      (await ctx.volumesRepo.getByDriveFileId("mock-file-vol2"))!;
    const omnibusBefore =
      (await ctx.volumesRepo.getByDriveFileId("mock-file-omnibus"))!;
    const series1Before = (await ctx.seriesRepo.getById(vol1Before.seriesId))!;

    // ZipIndexCache と表紙・ロック・手動編集状態を仕込む
    const oldCacheKey = `gdrive:mock-file-vol1:${vol1Before.md5Checksum}`;
    await ctx.zipIndexCacheRepo.put(oldCacheKey, [
      {
        pageIndex: 0,
        entryName: "001.jpg",
        entryNameByteLength: 7,
        compressionMethod: 0,
        compressedSize: 100,
        uncompressedSize: 100,
        localHeaderOffset: 0,
        physicalEnd: 137,
        crc32: 0,
      },
    ]);
    await db.volumes.put({
      ...vol1Before,
      coverBlob: new Blob(["img"]),
      coverStatus: "ready",
      coverUpdatedAt: clock,
    });
    // vol2 は表紙設定変更済み（updatedAt !== addedAt）だが所属シリーズは metadataLocked = false
    await db.volumes.put({
      ...vol2Before,
      updatedAt: vol2Before.addedAt + 5_000,
    });
    // omnibus 所属シリーズは metadataLocked = true
    const omnibusSeries = (await ctx.seriesRepo.getById(
      omnibusBefore.seriesId,
    ))!;
    await db.series.put({
      ...omnibusSeries,
      metadataLocked: true,
    });

    clock += 60_000;

    // 1. vol1: 未ロック -> リネーム + MD5 変更 -> 再パース追従 + 旧 ZipIndexCache 削除 + 表紙リセット + updatedAt 不変
    mockClient.upsertItem({
      id: "mock-file-vol1",
      name: "[尾田栄一郎] 新シリーズ名 第05巻.cbz",
      mimeType: "application/zip",
      parents: ["mock-folder-action"],
      size: 12_345_678,
      md5Checksum: "md5-op-01-v2",
      modifiedTime: clock,
      trashed: false,
    });
    // 2. vol2: 表紙設定変更済み（updatedAt !== addedAt）かつ未ロック -> リネーム追従し updatedAt 非汚染を維持 (R1-03)
    mockClient.upsertItem({
      id: "mock-file-vol2",
      name: "[別作者] 別タイトル 第99巻.zip",
      mimeType: "application/zip",
      parents: ["mock-folder-action"],
      size: 13_456_789,
      md5Checksum: "md5-op-02",
      modifiedTime: clock,
      trashed: false,
    });
    // 3. omnibus: metadataLocked=true -> リネームされてもシリーズ・巻情報を維持
    mockClient.upsertItem({
      id: "mock-file-omnibus",
      name: "[別作者] ロック無視テスト 第10巻.cbz",
      mimeType: "application/zip",
      parents: ["mock-folder-scifi"],
      size: 45_000_000,
      md5Checksum: "md5-akira-0103",
      modifiedTime: clock,
      trashed: false,
    });

    const incResult = await ctx.engine.sync();
    expect(incResult.mode).toBe("incremental");
    expect(incResult.invalidatedZipCaches).toBe(1);

    // vol1 検証
    const vol1After =
      (await ctx.volumesRepo.getByDriveFileId("mock-file-vol1"))!;
    expect(vol1After.volumeNumber).toBe(5);
    expect(vol1After.volumeLabel).toBe("第05巻");
    expect(vol1After.seriesId).not.toBe(vol1Before.seriesId);
    expect(vol1After.updatedAt).toBe(vol1Before.updatedAt);
    expect(vol1After.coverBlob).toBeNull();
    expect(vol1After.coverStatus).toBe("pending");
    expect(vol1After.coverUpdatedAt).toBeNull();
    expect(await ctx.zipIndexCacheRepo.get(oldCacheKey)).toBeNull();

    // 旧シリーズの updatedAt も汚染されていないこと
    const series1After = (await ctx.seriesRepo.getById(series1Before.id))!;
    expect(series1After.updatedAt).toBe(series1Before.updatedAt);

    // vol2（表紙設定変更済み・未ロック）検証: seriesId/volumeNumber/volumeLabel も追従し updatedAt は非汚染 (R1-03)
    const vol2After =
      (await ctx.volumesRepo.getByDriveFileId("mock-file-vol2"))!;
    expect(vol2After.seriesId).not.toBe(vol2Before.seriesId);
    expect(vol2After.volumeNumber).toBe(99);
    expect(vol2After.volumeLabel).toBe("第99巻");
    expect(vol2After.rawFileName).toBe("[別作者] 別タイトル 第99巻.zip");
    expect(vol2After.updatedAt).toBe(vol2Before.addedAt + 5_000);

    // omnibus（シリーズロック済み）検証: seriesId/volumeNumber/volumeLabel 維持
    const omnibusAfter =
      (await ctx.volumesRepo.getByDriveFileId("mock-file-omnibus"))!;
    expect(omnibusAfter.seriesId).toBe(omnibusBefore.seriesId);
    expect(omnibusAfter.volumeNumber).toBe(omnibusBefore.volumeNumber);
    expect(omnibusAfter.volumeLabel).toBe(omnibusBefore.volumeLabel);
    expect(omnibusAfter.rawFileName).toBe(
      "[別作者] ロック無視テスト 第10巻.cbz",
    );

    // ファイル名・親フォルダ変化なし＋サイズのみ変化の更新（再パースせずキャッシュ無効化）
    mockClient.upsertItem({
      id: "mock-file-vol1",
      name: vol1After.rawFileName,
      mimeType: "application/zip",
      parents: ["mock-folder-action"],
      size: 99_999_999,
      md5Checksum: vol1After.md5Checksum,
      modifiedTime: clock + 1000,
      trashed: false,
    });
    const sizeChangeResult = await ctx.engine.sync();
    expect(sizeChangeResult.invalidatedZipCaches).toBe(1);

    // フルスキャン時の MD5 変化でも invalidatedZipCaches が加算されること
    mockClient.upsertItem(
      {
        id: "mock-file-vol1",
        name: vol1After.rawFileName,
        mimeType: "application/zip",
        parents: ["mock-folder-action"],
        size: 99_999_999,
        md5Checksum: "md5-op-01-v3",
        modifiedTime: clock + 2000,
        trashed: false,
      },
      false,
    );
    const fullInvalidationResult = await ctx.engine.sync({
      forceFullScan: true,
    });
    expect(fullInvalidationResult.mode).toBe("full");
    expect(fullInvalidationResult.invalidatedZipCaches).toBe(1);
  });

  it("内部排他ロックで多重sync()を直列化し、途中失敗やAbortError時はdriveStartPageTokenを一切進めないこと (AC-GD-13)", async () => {
    const events: string[] = [];
    let releaseFirstScan!: () => void;
    const firstScanBlocker = new Promise<void>((resolve) => {
      releaseFirstScan = resolve;
    });

    const mockClient = new MockDriveSyncClient();
    const origGetStart = mockClient.getStartPageToken.bind(mockClient);
    let callCount = 0;
    vi.spyOn(mockClient, "getStartPageToken").mockImplementation(async (s) => {
      callCount += 1;
      events.push(`start-${callCount}`);
      if (callCount === 1) {
        await firstScanBlocker;
      }
      const token = await origGetStart(s);
      events.push(`end-token-${callCount}`);
      return token;
    });

    const ctx = createTestContext({ client: mockClient });
    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });

    const p1 = ctx.engine.sync();
    const p2 = ctx.engine.sync();
    releaseFirstScan();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.mode).toBe("full");
    expect(r2.mode).toBe("incremental");
    // 2回目は1回目の full scan 完了後に開始されるため getStartPageToken は1回のみ
    expect(events).toEqual(["start-1", "end-token-1"]);

    const metaBeforeFail = await ctx.driveSyncMetaRepo.getSyncState();

    // 途中失敗（NETWORK_ERROR）時は startPageToken を進めないこと
    mockClient.setInjectedError(new DriveApiError("NETWORK_ERROR", "offline"));
    await expect(ctx.engine.sync()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    expect(await ctx.driveSyncMetaRepo.getSyncState()).toEqual(metaBeforeFail);

    // AbortError 時も startPageToken を進めないこと
    mockClient.setInjectedError(null);
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      ctx.engine.sync({ signal: aborted.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await ctx.driveSyncMetaRepo.getSyncState()).toEqual(metaBeforeFail);

    // newStartPageToken が null で終了するモック境界でも既存トークンを安全に保持すること
    const nullTokenClient: DriveSyncClient = {
      getStartPageToken: vi.fn(async () => "tok-0"),
      listItemsInParents: vi.fn(async () => ({
        files: [],
        nextPageToken: null,
      })),
      getFileMetadata: vi.fn(async () => null),
      listChanges: vi.fn(async () => ({
        changes: [],
        nextPageToken: null,
        newStartPageToken: null,
      })),
    };
    const ctxNull = createTestContext({ client: nullTokenClient });
    await ctxNull.engine.sync();
    expect(
      (await ctxNull.driveSyncMetaRepo.getSyncState()).startPageToken,
    ).toBe(metaBeforeFail.startPageToken);
  });

  it("changes.listでgetFileMetadataがnullまたはparents空配列を返した場合は即座にルート外と判定し、既存巻のゴミ箱化を行うこと (AC-GD-10)", async () => {
    const fileMap = new Map<string, DriveSyncFileItem>();
    const customClient: DriveSyncClient = {
      getStartPageToken: vi.fn(async () => "tok-1"),
      listItemsInParents: vi.fn(async () => ({
        files: [
          {
            id: "v-1",
            name: "テスト 第01巻.cbz",
            mimeType: "application/zip",
            parents: ["root-1"],
            size: 100,
            md5Checksum: "m1",
            modifiedTime: 1000,
            trashed: false,
          },
        ],
        nextPageToken: null,
      })),
      getFileMetadata: vi.fn(async (id) => fileMap.get(id) ?? null),
      listChanges: vi.fn(async () => ({
        changes: [
          {
            fileId: "v-1",
            removed: false,
            file: {
              id: "v-1",
              name: "テスト 第01巻.cbz",
              mimeType: "application/zip",
              parents: ["inaccessible-parent"],
              size: 100,
              md5Checksum: "m1",
              modifiedTime: 2000,
              trashed: false,
            },
          },
          {
            fileId: "v-2",
            removed: false,
            file: {
              id: "v-2",
              name: "孤立親 第01巻.cbz",
              mimeType: "application/zip",
              parents: ["orphan-parent"],
              size: 100,
              md5Checksum: "m2",
              modifiedTime: 2000,
              trashed: false,
            },
          },
          {
            fileId: "v-3",
            removed: false,
            file: {
              id: "v-3",
              name: "ゴミ箱直接.cbz",
              mimeType: "application/zip",
              parents: ["root-1"],
              size: 100,
              md5Checksum: "m3",
              modifiedTime: 2000,
              trashed: true,
            },
          },
        ],
        nextPageToken: null,
        newStartPageToken: "tok-2",
      })),
    };
    fileMap.set("orphan-parent", {
      id: "orphan-parent",
      name: "Orphan",
      mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
      parents: [],
      size: null,
      md5Checksum: null,
      modifiedTime: 1000,
      trashed: false,
    });

    const ctx = createTestContext({ client: customClient });
    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "root-1",
      folderName: "Root 1",
    });
    await ctx.engine.sync();

    const inc = await ctx.engine.sync();
    expect(inc.mode).toBe("incremental");
    expect(inc.trashedVolumes).toBe(1);
    expect((await ctx.volumesRepo.getByDriveFileId("v-1"))?.isTrashed).toBe(1);
    expect(await ctx.volumesRepo.getByDriveFileId("v-2")).toBeNull();

    // now 省略時の既定 Date.now フォールバック
    const defaultClockEngine = new DefaultDriveSyncEngine({
      driveSyncClient: customClient,
      driveSyncRootsRepo: ctx.driveSyncRootsRepo,
      driveSyncMetaRepo: ctx.driveSyncMetaRepo,
      seriesRepo: ctx.seriesRepo,
      volumesRepo: ctx.volumesRepo,
      zipIndexCacheRepo: ctx.zipIndexCacheRepo,
    });
    const resDefaultClock = await defaultClockEngine.sync();
    expect(Number.isFinite(resDefaultClock.syncedAt)).toBe(true);
  });

  it("changes.listで深度上限超過フォルダの直後に浅い祖先配下の有効ファイルが処理されても祖先キャッシュが汚染されず正常に取り込まれること (AC-GD-10)", async () => {
    const mockClient = new MockDriveSyncClient();
    const ctx = createTestContext({
      client: mockClient,
      maxAncestorDepth: 3,
    });

    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });
    await ctx.engine.sync();

    // 有効ルート配下に深度 4 のフォルダチェーンを作成 (d4 -> d3 -> d2 -> d1 -> mock-folder-comics)
    mockClient.upsertItem(
      {
        id: "d1",
        name: "D1",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "d2",
        name: "D2",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["d1"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "d3",
        name: "D3",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["d2"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "d4",
        name: "D4",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["d3"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );

    // 同一 changes.list バッチ内で先に深度超過ファイル (d4 配下)、直後に浅い祖先 d1 配下の有効ファイルを配置
    mockClient.upsertItem({
      id: "under-deep-first",
      name: "深度超過ファイル 第01巻.cbz",
      mimeType: "application/zip",
      parents: ["d4"],
      size: 500,
      md5Checksum: "md5-deep",
      modifiedTime: 5000,
      trashed: false,
    });
    mockClient.upsertItem({
      id: "under-shallow-d1",
      name: "浅い祖先ファイル 第01巻.cbz",
      mimeType: "application/zip",
      parents: ["d1"],
      size: 600,
      md5Checksum: "md5-shallow",
      modifiedTime: 5100,
      trashed: false,
    });

    const inc = await ctx.engine.sync();
    expect(inc.mode).toBe("incremental");
    expect(inc.upsertedVolumes).toBe(1);
    expect(
      await ctx.volumesRepo.getByDriveFileId("under-deep-first"),
    ).toBeNull();

    const shallowVol =
      await ctx.volumesRepo.getByDriveFileId("under-shallow-d1");
    expect(shallowVol).not.toBeNull();
    expect(shallowVol?.rootFolderId).toBe("mock-folder-comics");
    expect(shallowVol?.parentFolderId).toBe("d1");
    expect(shallowVol?.rawFileName).toBe("浅い祖先ファイル 第01巻.cbz");
  });

  it("多段サブフォルダの中間フォルダ完全削除・ルート外移動が増分同期でフルスキャンフォールバックし配下巻を削除すること (AC-GD-10, R1-22)", async () => {
    const mockClient = new MockDriveSyncClient();
    const ctx = createTestContext({ client: mockClient });

    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });

    // root -> mid-del -> series-del -> file-del.cbz
    mockClient.upsertItem(
      {
        id: "mid-del",
        name: "中間削除フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "series-del",
        name: "作品削除フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mid-del"],
        size: null,
        md5Checksum: null,
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "file-del",
        name: "[著者] 中間削除対象 第01巻.cbz",
        mimeType: "application/zip",
        parents: ["series-del"],
        size: 1000,
        md5Checksum: "md5-del",
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );

    // root -> mid-move -> series-move -> file-move.cbz
    mockClient.upsertItem(
      {
        id: "mid-move",
        name: "中間移動フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "series-move",
        name: "作品移動フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mid-move"],
        size: null,
        md5Checksum: null,
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "file-move",
        name: "[著者] 中間移動対象 第01巻.cbz",
        mimeType: "application/zip",
        parents: ["series-move"],
        size: 2000,
        md5Checksum: "md5-move",
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );

    const full1 = await ctx.engine.sync();
    expect(full1.mode).toBe("full");
    const meta1 = await ctx.driveSyncMetaRepo.getSyncState();
    expect(meta1.syncedFolderIds).toEqual(
      expect.arrayContaining([
        "mid-del",
        "series-del",
        "mid-move",
        "series-move",
      ]),
    );
    expect(meta1.syncedFolderIds).not.toContain("mock-folder-comics");

    // 1) 中間フォルダを完全削除（removed: true, file: null）
    mockClient.removeItem("mid-del", true);
    const afterDelete = await ctx.engine.sync();
    expect(afterDelete.mode).toBe("full");
    expect(
      (await ctx.volumesRepo.getByDriveFileId("file-del"))?.isTrashed,
    ).toBe(1);
    expect(
      (await ctx.volumesRepo.getByDriveFileId("file-move"))?.isTrashed,
    ).toBe(0);
    const meta2 = await ctx.driveSyncMetaRepo.getSyncState();
    expect(meta2.syncedFolderIds).not.toContain("mid-del");
    expect(meta2.syncedFolderIds).toContain("mid-move");

    // 2) 中間フォルダをルート外フォルダへ移動（folder 変更イベント）
    mockClient.upsertItem(
      {
        id: "mid-move",
        name: "中間移動フォルダ",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-other"],
        size: null,
        md5Checksum: null,
        modifiedTime: 2000,
        trashed: false,
      },
      true,
    );
    const afterMove = await ctx.engine.sync();
    expect(afterMove.mode).toBe("full");
    expect(
      (await ctx.volumesRepo.getByDriveFileId("file-move"))?.isTrashed,
    ).toBe(1);
    const meta3 = await ctx.driveSyncMetaRepo.getSyncState();
    expect(meta3.syncedFolderIds).not.toContain("mid-move");
  });

  it("syncedFolderIds未保存の既存DB状態では自動フルスキャンで補完され、増分同期で発見した中間フォルダもsyncedFolderIdsへ追記永続化されること (AC-GD-10, R1-22)", async () => {
    const mockClient = new MockDriveSyncClient();
    const ctx = createTestContext({ client: mockClient });

    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });
    const firstFull = await ctx.engine.sync();
    expect(firstFull.mode).toBe("full");

    // アップグレード直後を模擬: startPageToken / syncedRootFolderIds はあるが syncedFolderIds のみ未保存(null)
    const beforeUpgradeMeta = await ctx.driveSyncMetaRepo.getSyncState();
    await ctx.driveSyncMetaRepo.saveSyncState({
      startPageToken: beforeUpgradeMeta.startPageToken,
      lastDriveSyncAt: beforeUpgradeMeta.lastDriveSyncAt,
      syncedRootFolderIds: beforeUpgradeMeta.syncedRootFolderIds,
      syncedFolderIds: null,
    });
    expect(
      (await ctx.driveSyncMetaRepo.getSyncState()).syncedFolderIds,
    ).toBeNull();

    const upgradedSync = await ctx.engine.sync();
    expect(upgradedSync.mode).toBe("full");
    expect(
      (await ctx.driveSyncMetaRepo.getSyncState()).syncedFolderIds,
    ).toEqual(
      expect.arrayContaining(["mock-folder-action", "mock-folder-scifi"]),
    );

    // 増分同期中に未知の多段中間フォルダ配下ファイルを取り込んだ場合、解決済み中間フォルダも syncedFolderIds へ追記されること
    mockClient.upsertItem(
      {
        id: "inc-mid",
        name: "増分中間",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["mock-folder-comics"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "inc-leaf",
        name: "増分作品",
        mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
        parents: ["inc-mid"],
        size: null,
        md5Checksum: null,
        modifiedTime: 3000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "inc-file",
        name: "[著者] 増分発見 第01巻.cbz",
        mimeType: "application/zip",
        parents: ["inc-leaf"],
        size: 1234,
        md5Checksum: "md5-inc",
        modifiedTime: 3000,
        trashed: false,
      },
      true,
    );

    const incResult = await ctx.engine.sync();
    expect(incResult.mode).toBe("incremental");
    expect(
      (await ctx.driveSyncMetaRepo.getSyncState()).syncedFolderIds,
    ).toEqual(expect.arrayContaining(["inc-mid", "inc-leaf"]));

    // 直後に増分で発見された中間フォルダ inc-mid を完全削除するとフルスキャンへフォールバックし inc-file が isTrashed=1
    mockClient.removeItem("inc-mid", true);
    const afterIncDelete = await ctx.engine.sync();
    expect(afterIncDelete.mode).toBe("full");
    expect(
      (await ctx.volumesRepo.getByDriveFileId("inc-file"))?.isTrashed,
    ).toBe(1);
  });

  it("forceFullScan: true 時のみ未編集・未ロックの既存巻と衝突未編集シリーズを最新パーサーで再解析し、手動編集済み・ロック済み・通常増分/自動フルスキャンは再解析しないこと (AC-GD-12)", async () => {
    const mockClient = new MockDriveSyncClient();
    let clock = 10_000;
    const ctx = createTestContext({ client: mockClient, now: () => clock });

    await ctx.driveSyncRootsRepo.upsertRoot({
      folderId: "mock-folder-comics",
      folderName: "Comics",
    });

    // 旧パーサー時代に分裂・未正規化のまま取り込まれた状態を再現するファイル群を配置
    mockClient.upsertItem(
      {
        id: "reparse-completed",
        name: "[作者A] 再解析作品 第01巻 (完).cbz",
        mimeType: "application/zip",
        parents: ["mock-folder-comics"],
        size: 1000,
        md5Checksum: "md5-rc",
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "reparse-underscore",
        name: "3x3_Eyes_01.cbz",
        mimeType: "application/zip",
        parents: ["mock-folder-comics"],
        size: 1000,
        md5Checksum: "md5-ru",
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "reparse-locked",
        name: "[作者L] ロック作品 第01巻 (完).cbz",
        mimeType: "application/zip",
        parents: ["mock-folder-comics"],
        size: 1000,
        md5Checksum: "md5-rl",
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );
    mockClient.upsertItem(
      {
        id: "reparse-manual-vol",
        name: "[作者M] 手動巻作品 第01巻 (完).cbz",
        mimeType: "application/zip",
        parents: ["mock-folder-comics"],
        size: 1000,
        md5Checksum: "md5-rm",
        modifiedTime: 1000,
        trashed: false,
      },
      false,
    );

    // 初回同期で全件を取り込んだ後、旧パーサー結果を模した DB 状態へ書き戻す
    await ctx.engine.sync();

    const completedVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-completed"))!;
    const oldSplitSeriesId = "series-old-completed";
    await db.series.put({
      id: oldSplitSeriesId,
      title: "再解析作品 (完)",
      titleReading: "再解析作品 (完)",
      authors: ["作者A"],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "not_found",
      sourceTitleKeys: ["再解析作品 (完)"],
      metadataLocked: false,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 5_000,
      updatedAt: 5_000,
      deletedAt: null,
    });
    await db.volumes.put({
      ...completedVol,
      seriesId: oldSplitSeriesId,
      volumeNumber: null,
      volumeLabel: "単巻",
      addedAt: 5_000,
      updatedAt: 5_000,
    });

    const underscoreVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-underscore"))!;
    await db.series.put({
      ...(await ctx.seriesRepo.getById(underscoreVol.seriesId))!,
      title: "3x3_Eyes",
      titleReading: "3x3_eyes",
      metadataStatus: "not_found",
      sourceTitleKeys: ["3x3_eyes"],
      addedAt: 5_000,
      updatedAt: 5_000,
    });
    await db.volumes.put({
      ...underscoreVol,
      addedAt: 5_000,
      updatedAt: 5_000,
    });

    const lockedVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-locked"))!;
    const lockedSeriesId = "series-locked-old";
    await db.series.put({
      id: lockedSeriesId,
      title: "ロック作品 (完)",
      titleReading: "ロック作品 (完)",
      authors: ["作者L"],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "resolved",
      sourceTitleKeys: ["ロック作品 (完)"],
      metadataLocked: true,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 5_000,
      updatedAt: 6_000,
      deletedAt: null,
    });
    await db.volumes.put({
      ...lockedVol,
      seriesId: lockedSeriesId,
      volumeNumber: 99,
      volumeLabel: "第99巻",
      addedAt: 5_000,
      updatedAt: 5_000,
    });

    const manualVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-manual-vol"))!;
    const manualSeriesId = "series-manual-old";
    await db.series.put({
      id: manualSeriesId,
      title: "手動巻作品 (完)",
      titleReading: "手動巻作品 (完)",
      authors: ["作者M"],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["手動巻作品 (完)"],
      metadataLocked: false,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 5_000,
      updatedAt: 5_000,
      deletedAt: null,
    });
    await db.volumes.put({
      ...manualVol,
      seriesId: manualSeriesId,
      volumeNumber: 77,
      volumeLabel: "第77巻",
      addedAt: 5_000,
      updatedAt: 7_000,
    });

    // 1. 通常増分同期（forceFullScan なし）では既存巻・シリーズを再解析しない
    clock = 20_000;
    const incSync = await ctx.engine.sync();
    expect(incSync.mode).toBe("incremental");
    expect(
      (await ctx.volumesRepo.getByDriveFileId("reparse-completed"))?.seriesId,
    ).toBe(oldSplitSeriesId);

    // 2. syncedFolderIds 欠落による自動フルスキャン（forceFullScan なし）でも再解析しない
    const currentMeta = await ctx.driveSyncMetaRepo.getSyncState();
    await ctx.driveSyncMetaRepo.saveSyncState({
      ...currentMeta,
      syncedFolderIds: null,
    });
    clock = 25_000;
    const autoFullSync = await ctx.engine.sync();
    expect(autoFullSync.mode).toBe("full");
    expect(
      (await ctx.volumesRepo.getByDriveFileId("reparse-completed"))?.seriesId,
    ).toBe(oldSplitSeriesId);
    expect((await ctx.seriesRepo.getById(underscoreVol.seriesId))?.title).toBe(
      "3x3_Eyes",
    );

    // 3. forceFullScan: true で未編集・未ロックの既存巻と衝突未編集シリーズが再解析される
    clock = 30_000;
    const forcedSync = await ctx.engine.sync({ forceFullScan: true });
    expect(forcedSync.mode).toBe("full");

    // (完) が除去された新シリーズへ移動し巻数も更新、updatedAt は非汚染
    const reparsedCompletedVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-completed"))!;
    expect(reparsedCompletedVol.seriesId).not.toBe(oldSplitSeriesId);
    expect(reparsedCompletedVol.volumeNumber).toBe(1);
    expect(reparsedCompletedVol.volumeLabel).toBe("第01巻");
    expect(reparsedCompletedVol.updatedAt).toBe(5_000);
    const newCompletedSeries = await ctx.seriesRepo.getById(
      reparsedCompletedVol.seriesId,
    );
    expect(newCompletedSeries?.title).toBe("再解析作品");

    // 同一キー衝突の未編集シリーズ "3x3_Eyes" が "3x3 Eyes" / pending へ更新（updatedAt 非汚染）
    const refreshedUnderscoreSeries = await ctx.seriesRepo.getById(
      underscoreVol.seriesId,
    );
    expect(refreshedUnderscoreSeries).toMatchObject({
      title: "3x3 Eyes",
      metadataStatus: "pending",
      updatedAt: 5_000,
    });

    // metadataLocked === true のシリーズ配下巻は再解析されず保護される
    const keptLockedVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-locked"))!;
    expect(keptLockedVol.seriesId).toBe(lockedSeriesId);
    expect(keptLockedVol.volumeNumber).toBe(99);
    expect(keptLockedVol.volumeLabel).toBe("第99巻");

    // 表紙設定変更済み巻（volume.updatedAt !== volume.addedAt）でも未ロックシリーズなら forceFullScan で再解析追従し updatedAt 非汚染を維持 (R1-03)
    const reparsedCoverEditedVol =
      (await ctx.volumesRepo.getByDriveFileId("reparse-manual-vol"))!;
    expect(reparsedCoverEditedVol.seriesId).not.toBe(manualSeriesId);
    expect(reparsedCoverEditedVol.volumeNumber).toBe(1);
    expect(reparsedCoverEditedVol.volumeLabel).toBe("第01巻");
    expect(reparsedCoverEditedVol.updatedAt).toBe(7_000);
  });

  it("再名寄せで別シリーズへ移動した際にreadingProgress.lastReadAt・空になった旧シリーズのlastReadAtとseriesCollectionsをupdatedAt非汚染で引き継ぐこと (R1-14)", async () => {
    let clock = 10_000;
    const now = () => clock;
    const mockClient = new MockDriveSyncClient({
      items: [
        {
          id: "root-inherit",
          name: "Comics",
          mimeType: GOOGLE_DRIVE_FOLDER_MIME_TYPE,
          parents: [],
          size: null,
          md5Checksum: null,
          modifiedTime: clock,
          trashed: false,
        },
        {
          id: "file-a1",
          name: "旧作A 第01巻.cbz",
          mimeType: "application/zip",
          parents: ["root-inherit"],
          size: 1000,
          md5Checksum: "md5-a1",
          modifiedTime: clock,
          trashed: false,
        },
        {
          id: "file-a2",
          name: "旧作A 第02巻.cbz",
          mimeType: "application/zip",
          parents: ["root-inherit"],
          size: 1000,
          md5Checksum: "md5-a2",
          modifiedTime: clock,
          trashed: false,
        },
        {
          id: "file-b1",
          name: "移動先B 第01巻.cbz",
          mimeType: "application/zip",
          parents: ["root-inherit"],
          size: 1000,
          md5Checksum: "md5-b1",
          modifiedTime: clock,
          trashed: false,
        },
      ],
    });
    const driveSyncRootsRepo = new DexieDriveSyncRootsRepository(db, { now });
    const driveSyncMetaRepo = new DexieDriveSyncMetaRepository(db);
    const seriesRepo = new DexieSeriesRepository(db, { now });
    const volumesRepo = new DexieVolumesRepository(db, { now });
    const zipIndexCacheRepo = new DexieZipIndexCacheRepository(db, { now });
    const readingProgressRepo = new DexieReadingProgressRepository(db, { now });
    const collectionsRepo = new DexieCollectionsRepository(db, { now });

    const engine = new DefaultDriveSyncEngine({
      driveSyncClient: mockClient,
      driveSyncRootsRepo,
      driveSyncMetaRepo,
      seriesRepo,
      volumesRepo,
      zipIndexCacheRepo,
      readingProgressRepo,
      collectionsRepo,
      now,
    });

    await driveSyncRootsRepo.upsertRoot({
      folderId: "root-inherit",
      folderName: "Comics",
    });
    await engine.sync();

    const volA1 = (await volumesRepo.getByDriveFileId("file-a1"))!;
    const volB1 = (await volumesRepo.getByDriveFileId("file-b1"))!;
    const oldSeriesId = volA1.seriesId;
    const targetSeriesId = volB1.seriesId;
    const targetSeriesBefore = (await seriesRepo.getById(targetSeriesId))!;

    // 旧シリーズに手動コレクション2件、移動先シリーズにうち1件を事前登録（重複引き継ぎ防止確認）
    const col1 = await collectionsRepo.createManualCollection("お気に入り");
    const col2 = await collectionsRepo.createManualCollection("名作");
    await collectionsRepo.setSeriesCollections(oldSeriesId, [col1.id, col2.id]);
    await collectionsRepo.setSeriesCollections(targetSeriesId, [col1.id]);

    // 旧シリーズの lastReadAt = 25_000、volA1 の進捗 = 20_000
    await seriesRepo.updateLastReadAt(oldSeriesId, 25_000);
    clock = 20_000;
    await readingProgressRepo.put({
      targetKey: `vol:${volA1.id}`,
      volumeId: volA1.id,
      currentPageIndex: 5,
      totalPageCount: 20,
      readStatus: "reading",
      spreadPageOffset: 0,
    });

    // 1. volA1 のみ 移動先B へリネーム移動（旧シリーズにはまだ volA2 が残る）
    clock = 30_000;
    mockClient.upsertItem({
      id: "file-a1",
      name: "移動先B 第02巻.cbz",
      mimeType: "application/zip",
      parents: ["root-inherit"],
      size: 1000,
      md5Checksum: "md5-a1",
      modifiedTime: clock,
      trashed: false,
    });
    await engine.sync();

    // 旧シリーズにまだ有効巻が残るため、移動巻の progress (20_000) のみ引き継ぎ・コレクション未移行・updatedAt 非汚染
    const targetAfterFirstMove = (await seriesRepo.getById(targetSeriesId))!;
    expect(targetAfterFirstMove.lastReadAt).toBe(20_000);
    expect(targetAfterFirstMove.updatedAt).toBe(targetSeriesBefore.updatedAt);
    expect(
      await collectionsRepo.listCollectionIdsBySeriesId(targetSeriesId),
    ).toEqual([col1.id]);

    // 2. volA2 も 移動先B へリネーム移動（旧シリーズが非ゴミ箱巻 0 冊になる。volA2 進捗 22_000 < oldSeries 25_000 -> 25_000 採用）
    const volA2 = (await volumesRepo.getByDriveFileId("file-a2"))!;
    clock = 22_000;
    await readingProgressRepo.put({
      targetKey: `vol:${volA2.id}`,
      volumeId: volA2.id,
      currentPageIndex: 1,
      totalPageCount: 10,
      readStatus: "reading",
      spreadPageOffset: 0,
    });
    clock = 40_000;
    mockClient.upsertItem({
      id: "file-a2",
      name: "移動先B 第03巻.cbz",
      mimeType: "application/zip",
      parents: ["root-inherit"],
      size: 1000,
      md5Checksum: "md5-a2",
      modifiedTime: clock,
      trashed: false,
    });
    await engine.sync();

    // 旧シリーズが空になったため、oldSeries.lastReadAt (25_000) と col2 が重複なしで引き継がれ、updatedAt 非汚染
    const targetAfterSecondMove = (await seriesRepo.getById(targetSeriesId))!;
    expect(targetAfterSecondMove.lastReadAt).toBe(25_000);
    expect(targetAfterSecondMove.updatedAt).toBe(targetSeriesBefore.updatedAt);
    const targetColIds =
      await collectionsRepo.listCollectionIdsBySeriesId(targetSeriesId);
    expect(new Set(targetColIds)).toEqual(new Set([col1.id, col2.id]));
    expect(targetColIds).toHaveLength(2);

    // 3. 移動先シリーズが既にさらに新しい lastReadAt (50_000) を持つ場合はダウングレードしない
    //    （volC1 進捗 18_000 > oldSeries 15_000 の分岐も併せて検証）
    await seriesRepo.updateLastReadAt(targetSeriesId, 50_000);
    clock = 60_000;
    mockClient.upsertItem({
      id: "file-c1",
      name: "旧作C 第01巻.cbz",
      mimeType: "application/zip",
      parents: ["root-inherit"],
      size: 1000,
      md5Checksum: "md5-c1",
      modifiedTime: clock,
      trashed: false,
    });
    await engine.sync();
    const volC1 = (await volumesRepo.getByDriveFileId("file-c1"))!;
    await seriesRepo.updateLastReadAt(volC1.seriesId, 15_000);
    clock = 18_000;
    await readingProgressRepo.put({
      targetKey: `vol:${volC1.id}`,
      volumeId: volC1.id,
      currentPageIndex: 1,
      totalPageCount: 10,
      readStatus: "reading",
      spreadPageOffset: 0,
    });
    // col1 のみ既に targetSeriesId にあるため追加不要ケースも検証
    await collectionsRepo.setSeriesCollections(volC1.seriesId, [col1.id]);

    clock = 70_000;
    mockClient.upsertItem({
      id: "file-c1",
      name: "移動先B 第04巻.cbz",
      mimeType: "application/zip",
      parents: ["root-inherit"],
      size: 1000,
      md5Checksum: "md5-c1",
      modifiedTime: clock,
      trashed: false,
    });
    await engine.sync();
    expect((await seriesRepo.getById(targetSeriesId))?.lastReadAt).toBe(50_000);
  });
});
