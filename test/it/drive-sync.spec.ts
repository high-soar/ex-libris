import { expect, test, type Page } from "@playwright/test";
import {
  readZipIndexCacheRecord,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

async function seedZipIndexCacheRecord(
  page: Page,
  cacheKey: string,
): Promise<void> {
  await page.evaluate(async (key) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const idb = request.result;
        const tx = idb.transaction("zipIndexCache", "readwrite");
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error);
        };
        tx.objectStore("zipIndexCache").put({
          cacheKey: key,
          entries: [
            {
              entryName: "001.png",
              localHeaderOffset: 0,
              compressedSize: 100,
              uncompressedSize: 100,
              compressionMethod: 0,
              crc32: 0,
            },
          ],
          pageCount: 1,
          cachedAt: 1_700_000_000_000,
        });
      };
    });
  }, cacheKey);
}

async function seedVolumeCoverReady(
  page: Page,
  volumeId: string,
  coverUpdatedAt: number,
): Promise<void> {
  await page.evaluate(
    async ({ id, updatedAt }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("ExLibrisDB");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const idb = request.result;
          const tx = idb.transaction("volumes", "readwrite");
          tx.oncomplete = () => {
            idb.close();
            resolve();
          };
          tx.onerror = () => {
            idb.close();
            reject(tx.error);
          };
          const store = tx.objectStore("volumes");
          const getReq = store.get(id);
          getReq.onerror = () => reject(getReq.error);
          getReq.onsuccess = () => {
            const current = getReq.result as
              Record<string, unknown> | undefined;
            if (!current) {
              reject(new Error(`Volume not found: ${id}`));
              return;
            }
            store.put({
              ...current,
              coverBlob: new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], {
                type: "image/webp",
              }),
              coverStatus: "ready",
              coverUpdatedAt: updatedAt,
            });
          };
        };
      });
    },
    { id: volumeId, updatedAt: coverUpdatedAt },
  );
}

async function signInAndRegisterRoots(
  page: Page,
  folderIds: readonly string[],
): Promise<void> {
  await page.getByTestId("header-settings-button").click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
    "連携済み",
  );

  for (let i = 0; i < folderIds.length; i += 1) {
    const folderId = folderIds[i];
    await page.getByTestId("folder-input").fill(folderId);
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(i + 1);
  }
}

test.describe("SCN-04: 指定フォルダDriveスキャン・changes.list差分同期・ファイル名パーサー・IndexedDB永続化結合検証", () => {
  test("(1) SCR-04ルート登録→フルスキャン(mode: full)で多段サブフォルダ取込・対象外除外・単巻+合本/親フォルダ補完の同一series束ね", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);

    // 単巻+合本（AKIRA）および親フォルダ補完+明示タイトル（めぞん一刻）の同一 series 束ねを検証するため初期ツリーへ追加
    await page.evaluate(() => {
      const client = window.__exLibrisServices?.mockDriveSyncClient;
      if (!client) {
        throw new Error("mockDriveSyncClient is not available");
      }
      client.upsertItem(
        {
          id: "mock-file-akira-vol1",
          name: "[大友克洋] AKIRA 第01巻.cbz",
          mimeType: "application/octet-stream",
          parents: ["mock-folder-scifi"],
          size: 14_000_000,
          md5Checksum: "md5-akira-01",
          modifiedTime: Date.parse("2026-11-25T09:05:00.000Z"),
          trashed: false,
        },
        false,
      );
      client.upsertItem(
        {
          id: "mock-file-maison-vol2",
          name: "[高橋留美子] めぞん一刻 第02巻.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-action"],
          size: 10_500_000,
          md5Checksum: "md5-maison-02",
          modifiedTime: Date.parse("2026-11-25T09:06:00.000Z"),
          trashed: false,
        },
        false,
      );
    });

    const snapshot = await page.evaluate(async () => {
      const services = window.__exLibrisServices;
      if (
        !services?.driveSyncEngine ||
        !services.seriesRepo ||
        !services.volumesRepo ||
        !services.driveSyncMetaRepo
      ) {
        throw new Error("Drive sync services are not available");
      }

      const result = await services.driveSyncEngine.sync();
      const seriesList = await services.seriesRepo.listActive();
      const volumesBySeries = await Promise.all(
        seriesList.map(async (series) => ({
          title: series.title,
          authors: series.authors,
          volumes: (await services.volumesRepo!.listBySeriesId(series.id)).map(
            (vol) => ({
              driveFileId: vol.driveFileId,
              volumeNumber: vol.volumeNumber,
              volumeLabel: vol.volumeLabel,
              rootFolderId: vol.rootFolderId,
              isTrashed: vol.isTrashed,
            }),
          ),
        })),
      );

      const excludedReadme =
        await services.volumesRepo.getByDriveFileId("mock-file-readme");
      const excludedOutside =
        await services.volumesRepo.getByDriveFileId("mock-file-outside");
      const excludedUnregisteredRoot =
        await services.volumesRepo.getByDriveFileId("mock-file-manga-1");
      const syncMeta = await services.driveSyncMetaRepo.getSyncState();

      return {
        result,
        volumesBySeries,
        excludedReadme,
        excludedOutside,
        excludedUnregisteredRoot,
        syncMeta,
      };
    });

    expect(snapshot.result.mode).toBe("full");
    expect(snapshot.result.scannedRoots).toBe(1);
    expect(snapshot.result.upsertedVolumes).toBe(6);
    expect(snapshot.result.trashedVolumes).toBe(0);
    expect(snapshot.result.invalidatedZipCaches).toBe(0);

    // 非アーカイブ(.txt)・対象外フォルダ(.cbz)・未登録ルート配下(.cbz)が除外されること
    expect(snapshot.excludedReadme).toBeNull();
    expect(snapshot.excludedOutside).toBeNull();
    expect(snapshot.excludedUnregisteredRoot).toBeNull();

    // 3シリーズへ正規化名寄せ・ソートされること
    expect(snapshot.volumesBySeries).toHaveLength(3);

    const akira = snapshot.volumesBySeries.find((s) => s.title === "AKIRA");
    expect(akira).toBeDefined();
    expect(akira?.authors).toEqual(["大友克洋"]);
    expect(akira?.volumes).toEqual([
      {
        driveFileId: "mock-file-akira-vol1",
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rootFolderId: "mock-folder-comics",
        isTrashed: 0,
      },
      {
        driveFileId: "mock-file-omnibus",
        volumeNumber: 1,
        volumeLabel: "第01-03巻 合本",
        rootFolderId: "mock-folder-comics",
        isTrashed: 0,
      },
    ]);

    const onePiece = snapshot.volumesBySeries.find(
      (s) => s.title === "ONE PIECE",
    );
    expect(onePiece).toBeDefined();
    expect(onePiece?.authors).toEqual(["尾田栄一郎"]);
    expect(onePiece?.volumes.map((v) => v.volumeLabel)).toEqual([
      "第01巻",
      "第02巻",
    ]);

    const maison = snapshot.volumesBySeries.find(
      (s) => s.title === "めぞん一刻",
    );
    expect(maison).toBeDefined();
    expect(maison?.authors).toEqual(["高橋留美子"]);
    expect(maison?.volumes.map((v) => v.driveFileId)).toEqual([
      "mock-file-parent-fallback",
      "mock-file-maison-vol2",
    ]);
    expect(maison?.volumes.map((v) => v.volumeLabel)).toEqual([
      "第01巻",
      "第02巻",
    ]);

    expect(snapshot.syncMeta.startPageToken).not.toBeNull();
    expect(snapshot.syncMeta.lastDriveSyncAt).toBeGreaterThan(0);
    expect(snapshot.syncMeta.syncedRootFolderIds).toEqual([
      "mock-folder-comics",
    ]);

    expect(pageErrors).toEqual([]);
  });

  test("(2) 2回目同期のchanges.list増分差分(新規追加・リネーム追従・ゴミ箱/ルート外移動・MD5変化キャッシュ破棄・updatedAt非汚染)および410 TOKEN_EXPIRED自動フルスキャン復帰", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);

    // 1回目: フルスキャン実行 + 事前スナップショット取得
    const beforeIncremental = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const initialResult = await services.driveSyncEngine!.sync();
      const vol1 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol1");
      const vol2 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol2");
      const series = vol1
        ? await services.seriesRepo!.getById(vol1.seriesId)
        : null;
      return {
        initialResult,
        vol1Id: vol1?.id ?? "",
        vol1UpdatedAt: vol1?.updatedAt ?? -1,
        vol2UpdatedAt: vol2?.updatedAt ?? -1,
        seriesId: series?.id ?? "",
        seriesUpdatedAt: series?.updatedAt ?? -1,
      };
    });

    expect(beforeIncremental.initialResult.mode).toBe("full");
    expect(beforeIncremental.vol1Id).not.toBe("");

    // MD5 変化検証用: 旧 zipIndexCache および既存表紙(ready)を実 IndexedDB へ仕込む
    const oldCacheKey = "gdrive:mock-file-vol1:md5-op-01";
    await seedZipIndexCacheRecord(page, oldCacheKey);
    await seedVolumeCoverReady(
      page,
      beforeIncremental.vol1Id,
      1_700_000_000_123,
    );
    expect(await readZipIndexCacheRecord(page, oldCacheKey)).not.toBeNull();

    // 変更イベントを投入し、2回目同期(changes.list 増分同期)を実行
    const incrementalSnapshot = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;

      // 1) 新規巻追加
      client.upsertItem({
        id: "mock-file-vol3",
        name: "[尾田栄一郎] ONE PIECE 第03巻.cbz",
        mimeType: "application/octet-stream",
        parents: ["mock-folder-action"],
        size: 14_111_222,
        md5Checksum: "md5-op-03",
        modifiedTime: Date.parse("2026-11-25T10:00:00.000Z"),
        trashed: false,
      });

      // 2) 未手動編集時のリネーム追従
      client.upsertItem({
        id: "mock-file-vol2",
        name: "[尾田栄一郎] ONE PIECE 第02巻 特装版.zip",
        mimeType: "application/zip",
        parents: ["mock-folder-action"],
        size: 13_456_789,
        md5Checksum: "md5-op-02",
        modifiedTime: Date.parse("2026-11-25T10:01:00.000Z"),
        trashed: false,
      });

      // 3) ゴミ箱移動
      client.trashItem("mock-file-parent-fallback");

      // 4) ルート外フォルダへ移動
      client.upsertItem({
        id: "mock-file-omnibus",
        name: "[大友克洋] AKIRA 第01-03巻 合本.cbz",
        mimeType: "application/octet-stream",
        parents: ["mock-folder-other"],
        size: 45_000_000,
        md5Checksum: "md5-akira-0103",
        modifiedTime: Date.parse("2026-11-25T10:02:00.000Z"),
        trashed: false,
      });

      // 5) MD5 変化（ファイル上書き）
      client.upsertItem({
        id: "mock-file-vol1",
        name: "[尾田栄一郎] ONE PIECE 第01巻 (一般コミック).cbz",
        mimeType: "application/octet-stream",
        parents: ["mock-folder-action"],
        size: 12_999_999,
        md5Checksum: "md5-op-01-v2",
        modifiedTime: Date.parse("2026-11-25T10:03:00.000Z"),
        trashed: false,
      });

      const result = await services.driveSyncEngine!.sync();
      const vol1 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol1");
      const vol2 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol2");
      const vol3 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol3");
      const trashedFallback = await services.volumesRepo!.getByDriveFileId(
        "mock-file-parent-fallback",
      );
      const movedOutside =
        await services.volumesRepo!.getByDriveFileId("mock-file-omnibus");
      const series = vol1
        ? await services.seriesRepo!.getById(vol1.seriesId)
        : null;
      const syncMeta = await services.driveSyncMetaRepo!.getSyncState();

      return {
        result,
        vol1,
        vol2,
        vol3,
        trashedFallback,
        movedOutside,
        series,
        syncMeta,
      };
    });

    expect(incrementalSnapshot.result.mode).toBe("incremental");
    expect(incrementalSnapshot.result.upsertedVolumes).toBe(3);
    expect(incrementalSnapshot.result.trashedVolumes).toBe(2);
    expect(incrementalSnapshot.result.invalidatedZipCaches).toBe(1);

    // 新規巻追加
    expect(incrementalSnapshot.vol3).not.toBeNull();
    expect(incrementalSnapshot.vol3?.seriesId).toBe(beforeIncremental.seriesId);
    expect(incrementalSnapshot.vol3?.volumeNumber).toBe(3);
    expect(incrementalSnapshot.vol3?.volumeLabel).toBe("第03巻");

    // 未手動編集時のリネーム追従 & updatedAt 非汚染
    expect(incrementalSnapshot.vol2?.rawFileName).toBe(
      "[尾田栄一郎] ONE PIECE 第02巻 特装版.zip",
    );
    expect(incrementalSnapshot.vol2?.volumeLabel).toBe("第02巻 特装版");
    expect(incrementalSnapshot.vol2?.updatedAt).toBe(
      beforeIncremental.vol2UpdatedAt,
    );

    // ゴミ箱移動 / ルート外移動 -> isTrashed = 1
    expect(incrementalSnapshot.trashedFallback?.isTrashed).toBe(1);
    expect(incrementalSnapshot.movedOutside?.isTrashed).toBe(1);

    // MD5 変化 -> 旧 zipIndexCache 削除 & coverStatus = "pending" リセット & updatedAt 非汚染
    expect(await readZipIndexCacheRecord(page, oldCacheKey)).toBeNull();
    expect(incrementalSnapshot.vol1?.md5Checksum).toBe("md5-op-01-v2");
    expect(incrementalSnapshot.vol1?.coverStatus).toBe("pending");
    expect(incrementalSnapshot.vol1?.coverBlob).toBeNull();
    expect(incrementalSnapshot.vol1?.coverUpdatedAt).toBeNull();
    expect(incrementalSnapshot.vol1?.updatedAt).toBe(
      beforeIncremental.vol1UpdatedAt,
    );
    expect(incrementalSnapshot.series?.updatedAt).toBe(
      beforeIncremental.seriesUpdatedAt,
    );

    // 410 TOKEN_EXPIRED 発生時の自動フルスキャン復帰 + 次回増分同期再開
    const recoverySnapshot = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;
      const tokenBefore = (await services.driveSyncMetaRepo!.getSyncState())
        .startPageToken;

      client.expireAllIssuedTokens();
      // changeLog には載せずツリーへ追加し、フルスキャン復帰でのみ取り込まれることを証明
      client.upsertItem(
        {
          id: "mock-file-vol4",
          name: "[尾田栄一郎] ONE PIECE 第04巻.cbz",
          mimeType: "application/octet-stream",
          parents: ["mock-folder-action"],
          size: 15_000_000,
          md5Checksum: "md5-op-04",
          modifiedTime: Date.parse("2026-11-25T10:10:00.000Z"),
          trashed: false,
        },
        false,
      );

      const fallbackResult = await services.driveSyncEngine!.sync();
      const vol4 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol4");
      const tokenAfter = (await services.driveSyncMetaRepo!.getSyncState())
        .startPageToken;
      const followUpResult = await services.driveSyncEngine!.sync();

      return {
        tokenBefore,
        tokenAfter,
        fallbackResult,
        vol4,
        followUpResult,
      };
    });

    expect(recoverySnapshot.fallbackResult.mode).toBe("full");
    expect(recoverySnapshot.vol4).not.toBeNull();
    expect(recoverySnapshot.vol4?.volumeNumber).toBe(4);
    expect(recoverySnapshot.tokenAfter).not.toBeNull();
    expect(recoverySnapshot.tokenAfter).not.toBe(recoverySnapshot.tokenBefore);
    expect(recoverySnapshot.followUpResult.mode).toBe("incremental");

    expect(pageErrors).toEqual([]);
  });

  test("(3) SCR-04ルート一時無効化→再有効化で既存volumes/coverBlob非破壊＆listVisibleByEnabledRoots表示切替・リロード後IndexedDB永続化", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, [
      "mock-folder-comics",
      "mock-folder-manga",
    ]);

    const initialSync = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const result = await services.driveSyncEngine!.sync();
      const vol1 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol1");
      return {
        result,
        vol1Id: vol1?.id ?? "",
      };
    });
    expect(initialSync.result.mode).toBe("full");
    expect(initialSync.result.scannedRoots).toBe(2);
    expect(initialSync.vol1Id).not.toBe("");

    // Comics 配下巻へ表紙 Blob(ready) を設定
    const coverTimestamp = 1_700_000_123_456;
    await seedVolumeCoverReady(page, initialSync.vol1Id, coverTimestamp);

    // SCR-04 UI で Comics ルートを一時無効化 (enabled = 0)
    await page
      .getByRole("button", { name: "Comics の同期を無効にする" })
      .click();
    await expect(
      page.getByRole("button", { name: "Comics の同期を有効にする" }),
    ).toHaveAttribute("aria-pressed", "false");

    // 無効化中に増分同期を実行しても Comics 配下の volumes / coverBlob が破壊されず、有効ルートクエリから除外されること
    const whileDisabled = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const syncResult = await services.driveSyncEngine!.sync();
      const vol1 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol1");
      const visibleEnabledOnly =
        await services.volumesRepo!.listVisibleByEnabledRoots(
          new Set(["mock-folder-manga"]),
        );
      return {
        syncResult,
        vol1IsTrashed: vol1?.isTrashed ?? -1,
        vol1CoverStatus: vol1?.coverStatus ?? null,
        vol1CoverUpdatedAt: vol1?.coverUpdatedAt ?? null,
        vol1CoverSize: vol1?.coverBlob ? vol1.coverBlob.size : -1,
        visibleDriveFileIds: visibleEnabledOnly.map((v) => v.driveFileId),
      };
    });

    expect(whileDisabled.syncResult.mode).toBe("incremental");
    expect(whileDisabled.vol1IsTrashed).toBe(0);
    expect(whileDisabled.vol1CoverStatus).toBe("ready");
    expect(whileDisabled.vol1CoverUpdatedAt).toBe(coverTimestamp);
    expect(whileDisabled.vol1CoverSize).toBe(4);
    expect(whileDisabled.visibleDriveFileIds).toEqual(["mock-file-manga-1"]);

    // SCR-04 UI で Comics ルートを再有効化 (enabled = 1)
    await page
      .getByRole("button", { name: "Comics の同期を有効にする" })
      .click();
    await expect(
      page.getByRole("button", { name: "Comics の同期を無効にする" }),
    ).toHaveAttribute("aria-pressed", "true");

    const afterReEnable = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const visibleBoth = await services.volumesRepo!.listVisibleByEnabledRoots(
        new Set(["mock-folder-comics", "mock-folder-manga"]),
      );
      const syncResult = await services.driveSyncEngine!.sync();
      const vol1 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol1");
      return {
        visibleDriveFileIds: visibleBoth.map((v) => v.driveFileId),
        syncResult,
        vol1CoverStatus: vol1?.coverStatus ?? null,
        vol1CoverSize: vol1?.coverBlob ? vol1.coverBlob.size : -1,
      };
    });

    expect(afterReEnable.visibleDriveFileIds).toContain("mock-file-vol1");
    expect(afterReEnable.visibleDriveFileIds).toContain("mock-file-manga-1");
    // 再有効化ルートは syncedRootFolderIds から外れていたためフルスキャンで安全に再同期されつつ既存表紙が維持される
    expect(afterReEnable.syncResult.mode).toBe("full");
    expect(afterReEnable.vol1CoverStatus).toBe("ready");
    expect(afterReEnable.vol1CoverSize).toBe(4);

    // ページリロード後も IndexedDB の series / volumes / syncMeta が永続化されていること
    await page.reload();
    await waitForServicesReady(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("sync-root-item")).toHaveCount(2);

    const afterReload = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const seriesList = await services.seriesRepo!.listActive();
      const visible = await services.volumesRepo!.listVisibleByEnabledRoots(
        new Set(["mock-folder-comics", "mock-folder-manga"]),
      );
      const vol1 =
        await services.volumesRepo!.getByDriveFileId("mock-file-vol1");
      const syncMeta = await services.driveSyncMetaRepo!.getSyncState();
      return {
        seriesTitles: seriesList.map((s) => s.title),
        visibleDriveFileIds: visible.map((v) => v.driveFileId),
        vol1CoverStatus: vol1?.coverStatus ?? null,
        vol1CoverUpdatedAt: vol1?.coverUpdatedAt ?? null,
        vol1CoverSize: vol1?.coverBlob ? vol1.coverBlob.size : -1,
        syncMeta,
      };
    });

    expect(afterReload.seriesTitles).toEqual(
      expect.arrayContaining([
        "AKIRA",
        "ONE PIECE",
        "めぞん一刻",
        "ジョジョの奇妙な冒険",
      ]),
    );
    expect(afterReload.visibleDriveFileIds).toEqual(
      expect.arrayContaining([
        "mock-file-vol1",
        "mock-file-vol2",
        "mock-file-omnibus",
        "mock-file-parent-fallback",
        "mock-file-manga-1",
      ]),
    );
    expect(afterReload.vol1CoverStatus).toBe("ready");
    expect(afterReload.vol1CoverUpdatedAt).toBe(coverTimestamp);
    expect(afterReload.vol1CoverSize).toBe(4);
    expect(afterReload.syncMeta.startPageToken).not.toBeNull();
    expect(afterReload.syncMeta.lastDriveSyncAt).toBeGreaterThan(0);
    expect(afterReload.syncMeta.syncedRootFolderIds).toEqual([
      "mock-folder-comics",
      "mock-folder-manga",
    ]);

    expect(pageErrors).toEqual([]);
  });

  test("(4) 多段サブフォルダ構成で中間フォルダの完全削除およびルート外移動が増分同期でフルスキャンフォールバックし配下巻がisTrashed=1になること (R1-22)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);

    // 多段構成を 2 系統構築:
    // A: mock-folder-comics -> mid-delete -> series-delete -> deep-delete-vol.cbz（完全削除検証）
    // B: mock-folder-comics -> mid-move -> series-move -> deep-move-vol.cbz（ルート外移動検証）
    const initialSnapshot = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;
      const modifiedTime = Date.parse("2026-11-26T09:00:00.000Z");

      client.upsertItem(
        {
          id: "mock-folder-mid-delete",
          name: "中間フォルダA",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-comics"],
          size: null,
          md5Checksum: null,
          modifiedTime,
          trashed: false,
        },
        false,
      );
      client.upsertItem(
        {
          id: "mock-folder-series-delete",
          name: "作品フォルダA",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-mid-delete"],
          size: null,
          md5Checksum: null,
          modifiedTime,
          trashed: false,
        },
        false,
      );
      client.upsertItem(
        {
          id: "mock-file-deep-delete",
          name: "[著者A] 多段削除テスト 第01巻.cbz",
          mimeType: "application/octet-stream",
          parents: ["mock-folder-series-delete"],
          size: 5_000_000,
          md5Checksum: "md5-deep-delete-01",
          modifiedTime,
          trashed: false,
        },
        false,
      );

      client.upsertItem(
        {
          id: "mock-folder-mid-move",
          name: "中間フォルダB",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-comics"],
          size: null,
          md5Checksum: null,
          modifiedTime,
          trashed: false,
        },
        false,
      );
      client.upsertItem(
        {
          id: "mock-folder-series-move",
          name: "作品フォルダB",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-mid-move"],
          size: null,
          md5Checksum: null,
          modifiedTime,
          trashed: false,
        },
        false,
      );
      client.upsertItem(
        {
          id: "mock-file-deep-move",
          name: "[著者B] 多段移動テスト 第01巻.cbz",
          mimeType: "application/octet-stream",
          parents: ["mock-folder-series-move"],
          size: 6_000_000,
          md5Checksum: "md5-deep-move-01",
          modifiedTime,
          trashed: false,
        },
        false,
      );

      const fullResult = await services.driveSyncEngine!.sync();
      const syncMeta = await services.driveSyncMetaRepo!.getSyncState();
      const volDelete = await services.volumesRepo!.getByDriveFileId(
        "mock-file-deep-delete",
      );
      const volMove = await services.volumesRepo!.getByDriveFileId(
        "mock-file-deep-move",
      );
      return { fullResult, syncMeta, volDelete, volMove };
    });

    expect(initialSnapshot.fullResult.mode).toBe("full");
    expect(initialSnapshot.volDelete?.isTrashed).toBe(0);
    expect(initialSnapshot.volMove?.isTrashed).toBe(0);
    expect(initialSnapshot.syncMeta.syncedFolderIds).toEqual(
      expect.arrayContaining([
        "mock-folder-mid-delete",
        "mock-folder-series-delete",
        "mock-folder-mid-move",
        "mock-folder-series-move",
      ]),
    );

    // 1) 中間フォルダAを完全削除（removed: true, file: null）-> 増分同期でフルスキャンフォールバックし配下巻が isTrashed=1
    const afterDelete = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;
      client.removeItem("mock-folder-mid-delete", true);

      const syncResult = await services.driveSyncEngine!.sync();
      const volDelete = await services.volumesRepo!.getByDriveFileId(
        "mock-file-deep-delete",
      );
      const volMove = await services.volumesRepo!.getByDriveFileId(
        "mock-file-deep-move",
      );
      const syncMeta = await services.driveSyncMetaRepo!.getSyncState();
      return { syncResult, volDelete, volMove, syncMeta };
    });

    expect(afterDelete.syncResult.mode).toBe("full");
    expect(afterDelete.volDelete?.isTrashed).toBe(1);
    expect(afterDelete.volMove?.isTrashed).toBe(0);
    expect(afterDelete.syncMeta.syncedFolderIds).not.toContain(
      "mock-folder-mid-delete",
    );

    // 2) 中間フォルダBをルート外（mock-folder-other）へ移動 -> 増分同期でフルスキャンフォールバックし配下巻が isTrashed=1
    const afterMove = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;
      client.upsertItem(
        {
          id: "mock-folder-mid-move",
          name: "中間フォルダB",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-other"],
          size: null,
          md5Checksum: null,
          modifiedTime: Date.parse("2026-11-26T10:00:00.000Z"),
          trashed: false,
        },
        true,
      );

      const syncResult = await services.driveSyncEngine!.sync();
      const volMove = await services.volumesRepo!.getByDriveFileId(
        "mock-file-deep-move",
      );
      const syncMeta = await services.driveSyncMetaRepo!.getSyncState();
      return { syncResult, volMove, syncMeta };
    });

    expect(afterMove.syncResult.mode).toBe("full");
    expect(afterMove.volMove?.isTrashed).toBe(1);
    expect(afterMove.syncMeta.syncedFolderIds).not.toContain(
      "mock-folder-mid-move",
    );

    expect(pageErrors).toEqual([]);
  });

  test("(5) (完)・先頭/区切り_・巻副題(+/＋/親サブフォルダ前方一致)・成人向け命名の正確な名寄せと著者/タイトル抽出 (#151)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);

    const snapshot = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;
      const baseTime = Date.parse("2026-12-04T09:00:00.000Z");

      client.setItems([
        {
          id: "mock-folder-comics",
          name: "Comics",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["root"],
          size: null,
          md5Checksum: null,
          modifiedTime: baseTime,
          trashed: false,
        },
        {
          id: "mock-folder-sangokushi",
          name: "[横山光輝] 三国志",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-comics"],
          size: null,
          md5Checksum: null,
          modifiedTime: baseTime,
          trashed: false,
        },
        {
          id: "mock-folder-doujin-cg",
          name: "同人CG集",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["mock-folder-comics"],
          size: null,
          md5Checksum: null,
          modifiedTime: baseTime,
          trashed: false,
        },
        // 1) 先頭/区切り _ + (完) の名寄せ
        {
          id: "p151-sora-01",
          name: "_[水無月すう]そらのおとしもの_01.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 10_000_000,
          md5Checksum: "md5-sora-01",
          modifiedTime: baseTime + 1_000,
          trashed: false,
        },
        {
          id: "p151-sora-20",
          name: "[水無月すう] そらのおとしもの 20 (完).cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 10_200_000,
          md5Checksum: "md5-sora-20",
          modifiedTime: baseTime + 2_000,
          trashed: false,
        },
        // 2) 単語区切り _ の名寄せ
        {
          id: "p151-3x3-01",
          name: "3x3_Eyes_01.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 11_000_000,
          md5Checksum: "md5-3x3-01",
          modifiedTime: baseTime + 3_000,
          trashed: false,
        },
        {
          id: "p151-3x3-02",
          name: "3x3 Eyes 02.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 11_200_000,
          md5Checksum: "md5-3x3-02",
          modifiedTime: baseTime + 4_000,
          trashed: false,
        },
        // 3) 巻副題（半角 + / 全角 ＋ / 親サブフォルダ前方一致）の同一シリーズ名寄せ
        {
          id: "p151-san-01",
          name: "三国志 01 + 「進攻玄徳軍」.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-sangokushi"],
          size: 12_000_000,
          md5Checksum: "md5-san-01",
          modifiedTime: baseTime + 5_000,
          trashed: false,
        },
        {
          id: "p151-san-02",
          name: "三国志 02 ＋ 「桃園の誓い」.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-sangokushi"],
          size: 12_100_000,
          md5Checksum: "md5-san-02",
          modifiedTime: baseTime + 6_000,
          trashed: false,
        },
        {
          id: "p151-san-03",
          name: "三国志 赤壁の戦い 03.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-sangokushi"],
          size: 12_200_000,
          md5Checksum: "md5-san-03",
          modifiedTime: baseTime + 7_000,
          trashed: false,
        },
        // 4) 成人向け命名（カテゴリフォルダ誤集約防止・[サークル (著者)] 維持・(原作名) 保持・イベント/無修正/特典タグ除去）
        {
          id: "p151-adult-01",
          name: "(同人CG集) [サークルA (著者A)] 作品名X (原作名Y) [DL版].cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-doujin-cg"],
          size: 20_000_000,
          md5Checksum: "md5-adult-01",
          modifiedTime: baseTime + 8_000,
          trashed: false,
        },
        {
          id: "p151-adult-02",
          name: "(C100) [サークルB (著者B)] 作品名Z (オリジナル) [無修正] 【DLsite限定特典付き】.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-doujin-cg"],
          size: 21_000_000,
          md5Checksum: "md5-adult-02",
          modifiedTime: baseTime + 9_000,
          trashed: false,
        },
      ]);

      const syncResult = await services.driveSyncEngine!.sync();
      const seriesList = await services.seriesRepo!.listActive();
      const detailed = await Promise.all(
        seriesList.map(async (series) => ({
          title: series.title,
          authors: series.authors,
          volumes: (await services.volumesRepo!.listBySeriesId(series.id)).map(
            (v) => ({
              driveFileId: v.driveFileId,
              volumeNumber: v.volumeNumber,
              volumeLabel: v.volumeLabel,
            }),
          ),
        })),
      );
      return { syncResult, detailed };
    });

    expect(snapshot.syncResult.mode).toBe("full");
    expect(snapshot.syncResult.upsertedVolumes).toBe(9);
    expect(snapshot.detailed).toHaveLength(5);

    const sora = snapshot.detailed.find((s) => s.title === "そらのおとしもの");
    expect(sora).toBeDefined();
    expect(sora?.authors).toEqual(["水無月すう"]);
    expect(sora?.volumes).toEqual([
      { driveFileId: "p151-sora-01", volumeNumber: 1, volumeLabel: "第01巻" },
      { driveFileId: "p151-sora-20", volumeNumber: 20, volumeLabel: "第20巻" },
    ]);

    const eyes = snapshot.detailed.find((s) => s.title === "3x3 Eyes");
    expect(eyes).toBeDefined();
    expect(eyes?.volumes).toEqual([
      { driveFileId: "p151-3x3-01", volumeNumber: 1, volumeLabel: "第01巻" },
      { driveFileId: "p151-3x3-02", volumeNumber: 2, volumeLabel: "第02巻" },
    ]);

    const sangokushi = snapshot.detailed.find((s) => s.title === "三国志");
    expect(sangokushi).toBeDefined();
    expect(sangokushi?.authors).toEqual(["横山光輝"]);
    expect(sangokushi?.volumes).toEqual([
      { driveFileId: "p151-san-01", volumeNumber: 1, volumeLabel: "第01巻" },
      { driveFileId: "p151-san-02", volumeNumber: 2, volumeLabel: "第02巻" },
      { driveFileId: "p151-san-03", volumeNumber: 3, volumeLabel: "第03巻" },
    ]);

    const adultX = snapshot.detailed.find(
      (s) => s.title === "作品名X (原作名Y)",
    );
    expect(adultX).toBeDefined();
    expect(adultX?.authors).toEqual(["サークルA (著者A)"]);
    expect(adultX?.volumes).toEqual([
      { driveFileId: "p151-adult-01", volumeNumber: null, volumeLabel: "単巻" },
    ]);

    const adultZ = snapshot.detailed.find((s) => s.title === "作品名Z");
    expect(adultZ).toBeDefined();
    expect(adultZ?.authors).toEqual(["サークルB (著者B)"]);
    expect(adultZ?.volumes).toEqual([
      { driveFileId: "p151-adult-02", volumeNumber: null, volumeLabel: "単巻" },
    ]);

    expect(pageErrors).toEqual([]);
  });

  test("(6) SCR-04強制フルスキャン実行時に未ロック既存巻(表紙設定変更済み含む)と衝突未編集シリーズがupdatedAt非汚染で再解析・再名寄せ・lastReadAt/手動棚引き継ぎされ、metadataLockedが保護される (#151, R1-03, R1-14)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);

    // 旧パーサーで取り込み済みの IndexedDB 状態（同一キー衝突未編集シリーズ・旧分離シリーズ・ロック済みシリーズ・手動編集済み巻）を投入
    const seeded = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const client = services.mockDriveSyncClient!;
      const baseTime = Date.parse("2026-12-04T09:00:00.000Z");

      client.setItems([
        {
          id: "mock-folder-comics",
          name: "Comics",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["root"],
          size: null,
          md5Checksum: null,
          modifiedTime: baseTime,
          trashed: false,
        },
        {
          id: "reparse-3x3-01",
          name: "3x3_Eyes_01.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 10_000_000,
          md5Checksum: "md5-reparse-3x3-01",
          modifiedTime: baseTime + 1_000,
          trashed: false,
        },
        {
          id: "reparse-sora-01",
          name: "_[水無月すう]そらのおとしもの_01 (完).cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 11_000_000,
          md5Checksum: "md5-reparse-sora-01",
          modifiedTime: baseTime + 2_000,
          trashed: false,
        },
        {
          id: "locked-vol-01",
          name: "ロック対象_旧表記_01.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 12_000_000,
          md5Checksum: "md5-locked-01",
          modifiedTime: baseTime + 3_000,
          trashed: false,
        },
        {
          id: "manual-vol-01",
          name: "手動編集対象_旧表記_01.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 13_000_000,
          md5Checksum: "md5-manual-01",
          modifiedTime: baseTime + 4_000,
          trashed: false,
        },
      ]);

      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("ExLibrisDB");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const idb = req.result;
          const tx = idb.transaction(
            ["series", "volumes", "collections", "seriesCollections"],
            "readwrite",
          );
          tx.oncomplete = () => {
            idb.close();
            resolve();
          };
          tx.onerror = () => {
            idb.close();
            reject(tx.error);
          };

          const seriesStore = tx.objectStore("series");
          const volumesStore = tx.objectStore("volumes");
          const collectionsStore = tx.objectStore("collections");
          const membershipsStore = tx.objectStore("seriesCollections");

          // A) 同一キー衝突する未編集・未ロックシリーズ (3x3_Eyes, not_found -> 3x3 Eyes, pending)
          seriesStore.put({
            id: "series-legacy-3x3",
            title: "3x3_Eyes",
            titleReading: "3x3_eyes",
            authors: [],
            publisher: "",
            label: "",
            tags: [],
            synopsis: "",
            publicationStatus: "unknown",
            knownTotalVolumes: null,
            externalIds: {},
            metadataStatus: "not_found",
            sourceTitleKeys: ["3x3 eyes"],
            metadataLocked: false,
            representativeVolumeId: null,
            readerPresetJson: null,
            lastReadAt: null,
            addedAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          volumesStore.put({
            id: "vol-legacy-3x3-01",
            seriesId: "series-legacy-3x3",
            volumeNumber: null,
            volumeLabel: "旧ラベル",
            rawFileName: "3x3_Eyes_01.cbz",
            driveFileId: "reparse-3x3-01",
            parentFolderId: "mock-folder-comics",
            rootFolderId: "mock-folder-comics",
            fileSize: 10_000_000,
            md5Checksum: "md5-reparse-3x3-01",
            driveModifiedTime: baseTime + 1_000,
            coverBlob: null,
            coverStatus: "pending",
            coverCropMode: "auto",
            coverPageIndex: 0,
            coverUpdatedAt: null,
            isTrashed: 0,
            addedAt: baseTime + 100,
            updatedAt: baseTime + 100,
          });

          // B) 旧表記で別シリーズになっていた未編集・未ロック巻 -> 新シリーズ "そらのおとしもの" へ再名寄せ
          //    R1-14: 既存 lastReadAt と手動コレクション所属が移動先へ引き継がれることも結合検証
          seriesStore.put({
            id: "series-legacy-sora",
            title: "_[水無月すう]そらのおとしもの (完)",
            titleReading: "_[水無月すう]そらのおとしもの (完)",
            authors: [],
            publisher: "",
            label: "",
            tags: [],
            synopsis: "",
            publicationStatus: "unknown",
            knownTotalVolumes: null,
            externalIds: {},
            metadataStatus: "not_found",
            sourceTitleKeys: ["_[水無月すう]そらのおとしもの (完)"],
            metadataLocked: false,
            representativeVolumeId: null,
            readerPresetJson: null,
            lastReadAt: baseTime + 50_000,
            addedAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          collectionsStore.put({
            id: "col-reparse-fav",
            name: "再名寄せ引き継ぎ棚",
            kind: "manual",
            smartFilterJson: null,
            sortOrder: 0,
            createdAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          membershipsStore.put({
            id: "col-reparse-fav:series-legacy-sora",
            collectionId: "col-reparse-fav",
            seriesId: "series-legacy-sora",
            addedAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          volumesStore.put({
            id: "vol-legacy-sora-01",
            seriesId: "series-legacy-sora",
            volumeNumber: null,
            volumeLabel: "単巻",
            rawFileName: "_[水無月すう]そらのおとしもの_01 (完).cbz",
            driveFileId: "reparse-sora-01",
            parentFolderId: "mock-folder-comics",
            rootFolderId: "mock-folder-comics",
            fileSize: 11_000_000,
            md5Checksum: "md5-reparse-sora-01",
            driveModifiedTime: baseTime + 2_000,
            coverBlob: null,
            coverStatus: "pending",
            coverCropMode: "auto",
            coverPageIndex: 0,
            coverUpdatedAt: null,
            isTrashed: 0,
            addedAt: baseTime + 200,
            updatedAt: baseTime + 200,
          });

          // C) metadataLocked: true のシリーズ（再解析・上書きから保護）
          seriesStore.put({
            id: "series-locked",
            title: "ロック対象_旧表記",
            titleReading: "ろっくたいしょう",
            authors: ["手動ロック著者"],
            publisher: "",
            label: "",
            tags: [],
            synopsis: "",
            publicationStatus: "unknown",
            knownTotalVolumes: null,
            externalIds: {},
            metadataStatus: "not_found",
            sourceTitleKeys: ["ロック対象 旧表記"],
            metadataLocked: true,
            representativeVolumeId: null,
            readerPresetJson: null,
            lastReadAt: null,
            addedAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          volumesStore.put({
            id: "vol-locked-01",
            seriesId: "series-locked",
            volumeNumber: null,
            volumeLabel: "ロック保護ラベル",
            rawFileName: "ロック対象_旧表記_01.cbz",
            driveFileId: "locked-vol-01",
            parentFolderId: "mock-folder-comics",
            rootFolderId: "mock-folder-comics",
            fileSize: 12_000_000,
            md5Checksum: "md5-locked-01",
            driveModifiedTime: baseTime + 3_000,
            coverBlob: null,
            coverStatus: "pending",
            coverCropMode: "auto",
            coverPageIndex: 0,
            coverUpdatedAt: null,
            isTrashed: 0,
            addedAt: baseTime + 300,
            updatedAt: baseTime + 300,
          });

          // D) 手動編集済み巻 (updatedAt > addedAt)（再解析から保護）
          seriesStore.put({
            id: "series-manual",
            title: "手動編集対象_旧表記",
            titleReading: "しゅどうへんしゅう",
            authors: [],
            publisher: "",
            label: "",
            tags: [],
            synopsis: "",
            publicationStatus: "unknown",
            knownTotalVolumes: null,
            externalIds: {},
            metadataStatus: "not_found",
            sourceTitleKeys: ["手動編集対象_別キー"],
            metadataLocked: false,
            representativeVolumeId: null,
            readerPresetJson: null,
            lastReadAt: null,
            addedAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          volumesStore.put({
            id: "vol-manual-01",
            seriesId: "series-manual",
            volumeNumber: 99,
            volumeLabel: "手動カスタム巻ラベル",
            rawFileName: "手動編集対象_旧表記_01.cbz",
            driveFileId: "manual-vol-01",
            parentFolderId: "mock-folder-comics",
            rootFolderId: "mock-folder-comics",
            fileSize: 13_000_000,
            md5Checksum: "md5-manual-01",
            driveModifiedTime: baseTime + 4_000,
            coverBlob: null,
            coverStatus: "pending",
            coverCropMode: "auto",
            coverPageIndex: 0,
            coverUpdatedAt: null,
            isTrashed: 0,
            addedAt: baseTime + 400,
            updatedAt: baseTime + 999,
          });
        };
      });

      return { baseTime };
    });

    // SCR-04「強制フルスキャン」ボタンを押下して forceFullScan: true を実行
    await page.getByTestId("settings-sync-full-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
      { timeout: 15_000 },
    );

    const afterForceScan = await page.evaluate(async () => {
      const services = window.__exLibrisServices!;
      const series3x3 = await services.seriesRepo!.getById("series-legacy-3x3");
      const vol3x3 =
        await services.volumesRepo!.getByDriveFileId("reparse-3x3-01");

      const volSora =
        await services.volumesRepo!.getByDriveFileId("reparse-sora-01");
      const seriesSoraNew = volSora
        ? await services.seriesRepo!.getById(volSora.seriesId)
        : null;
      const legacySoraVolumes =
        await services.volumesRepo!.listBySeriesId("series-legacy-sora");
      const soraNewCollectionIds = seriesSoraNew
        ? await services.collectionsRepo!.listCollectionIdsBySeriesId(
            seriesSoraNew.id,
          )
        : [];

      const seriesLocked = await services.seriesRepo!.getById("series-locked");
      const volLocked =
        await services.volumesRepo!.getByDriveFileId("locked-vol-01");

      const seriesManual = await services.seriesRepo!.getById("series-manual");
      const volManual =
        await services.volumesRepo!.getByDriveFileId("manual-vol-01");

      return {
        series3x3,
        vol3x3,
        volSora,
        seriesSoraNew,
        legacySoraVolumes,
        soraNewCollectionIds,
        seriesLocked,
        volLocked,
        seriesManual,
        volManual,
      };
    });

    // A) 同一キー衝突未編集シリーズ: 3x3_Eyes -> 3x3 Eyes、not_found -> pending、updatedAt 非汚染
    expect(afterForceScan.series3x3?.title).toBe("3x3 Eyes");
    expect(afterForceScan.series3x3?.titleReading).toBe("3x3 eyes");
    expect(afterForceScan.series3x3?.metadataStatus).toBe("pending");
    expect(afterForceScan.series3x3?.updatedAt).toBe(seeded.baseTime);
    expect(afterForceScan.vol3x3?.seriesId).toBe("series-legacy-3x3");
    expect(afterForceScan.vol3x3?.volumeNumber).toBe(1);
    expect(afterForceScan.vol3x3?.volumeLabel).toBe("第01巻");
    expect(afterForceScan.vol3x3?.updatedAt).toBe(seeded.baseTime + 100);

    // B) 未編集・未ロック既存巻の再名寄せ: 新シリーズ "そらのおとしもの" へ移動・updatedAt 非汚染・旧シリーズ 0 巻化
    //    R1-14: lastReadAt ＆ 手動コレクション所属が移動先シリーズへ引き継がれること
    expect(afterForceScan.seriesSoraNew?.id).not.toBe("series-legacy-sora");
    expect(afterForceScan.seriesSoraNew?.title).toBe("そらのおとしもの");
    expect(afterForceScan.seriesSoraNew?.authors).toEqual(["水無月すう"]);
    expect(afterForceScan.seriesSoraNew?.lastReadAt).toBe(
      seeded.baseTime + 50_000,
    );
    expect(afterForceScan.soraNewCollectionIds).toContain("col-reparse-fav");
    expect(afterForceScan.volSora?.volumeNumber).toBe(1);
    expect(afterForceScan.volSora?.volumeLabel).toBe("第01巻");
    expect(afterForceScan.volSora?.updatedAt).toBe(seeded.baseTime + 200);
    expect(afterForceScan.legacySoraVolumes).toHaveLength(0);

    // C) metadataLocked: true のシリーズと所属巻は保護される
    expect(afterForceScan.seriesLocked?.title).toBe("ロック対象_旧表記");
    expect(afterForceScan.seriesLocked?.metadataStatus).toBe("not_found");
    expect(afterForceScan.seriesLocked?.updatedAt).toBe(seeded.baseTime);
    expect(afterForceScan.volLocked?.seriesId).toBe("series-locked");
    expect(afterForceScan.volLocked?.volumeLabel).toBe("ロック保護ラベル");
    expect(afterForceScan.volLocked?.updatedAt).toBe(seeded.baseTime + 300);

    // D) R1-03 (AC-GD-12): 表紙設定変更等で updatedAt > addedAt となった未ロック巻 (metadataLocked: false) は
    //    再解析・リネーム追従対象となり、updatedAt は非汚染で保持されること
    expect(afterForceScan.seriesManual?.title).toBe("手動編集対象 旧表記");
    expect(afterForceScan.volManual?.seriesId).toBe("series-manual");
    expect(afterForceScan.volManual?.volumeNumber).toBe(1);
    expect(afterForceScan.volManual?.volumeLabel).toBe("第01巻");
    expect(afterForceScan.volManual?.updatedAt).toBe(seeded.baseTime + 999);

    expect(pageErrors).toEqual([]);
  });
});
