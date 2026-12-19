import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  type BookshelfFilterCriteria,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import { parseSmartFilterJson } from "../../shared/bookshelf/collectionFilterCodec";
import { db, resetTestDb } from "../db";
import type { CollectionRecord, SeriesCollectionRecord } from "../types";
import {
  DexieCollectionsRepository,
  compareCollectionsAsc,
  compareMembershipsAsc,
  isValidCollectionRecord,
  isValidSeriesCollectionRecord,
} from "./collectionsRepository";

describe("collectionsRepository", () => {
  let currentTime = 1_000;
  let idSeq = 0;

  function createRepo(): DexieCollectionsRepository {
    return new DexieCollectionsRepository(db, {
      now: () => currentTime,
      idGenerator: () => {
        idSeq += 1;
        return `col-${idSeq}`;
      },
    });
  }

  beforeEach(async () => {
    currentTime = 1_000;
    idSeq = 0;
    await resetTestDb();
  });

  afterEach(async () => {
    await resetTestDb();
  });

  it("compareCollectionsAscとcompareMembershipsAscが決定論的に比較すること", () => {
    const base: CollectionRecord = {
      id: "b",
      name: "棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };

    expect(compareCollectionsAsc({ ...base, sortOrder: 0 }, base)).toBeLessThan(
      0,
    );
    expect(
      compareCollectionsAsc({ ...base, createdAt: 50 }, base),
    ).toBeLessThan(0);
    expect(compareCollectionsAsc({ ...base, id: "a" }, base)).toBeLessThan(0);
    expect(compareCollectionsAsc({ ...base, id: "c" }, base)).toBeGreaterThan(
      0,
    );
    expect(compareCollectionsAsc(base, base)).toBe(0);

    const baseMembership: SeriesCollectionRecord = {
      id: "col-1:s-b",
      collectionId: "col-1",
      seriesId: "s-b",
      addedAt: 200,
      updatedAt: 200,
      deletedAt: null,
    };
    expect(
      compareMembershipsAsc(
        { ...baseMembership, addedAt: 100 },
        baseMembership,
      ),
    ).toBeLessThan(0);
    expect(
      compareMembershipsAsc(
        { ...baseMembership, id: "col-1:s-a" },
        baseMembership,
      ),
    ).toBeLessThan(0);
    expect(
      compareMembershipsAsc(
        { ...baseMembership, id: "col-1:s-c" },
        baseMembership,
      ),
    ).toBeGreaterThan(0);
    expect(compareMembershipsAsc(baseMembership, baseMembership)).toBe(0);
  });

  it("createManualCollectionとcreateSmartCollectionがsortOrder連番・名称検証・重複拒否・空条件拒否を行うこと (AC-BS-18, AC-BS-19)", async () => {
    const repo = createRepo();

    const first = await repo.createManualCollection("  お気に入り  ");
    expect(first).toEqual({
      id: "col-1",
      name: "お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    });

    currentTime = 2_000;
    const criteria: BookshelfFilterCriteria = {
      query: "フリーレン",
      rootFolderId: "root-1",
      readStatus: "reading",
      tags: ["ファンタジー"],
    };
    const second = await repo.createSmartCollection("ＳＦ　傑作選", criteria);
    expect(second.id).toBe("col-2");
    expect(second.name).toBe("ＳＦ　傑作選");
    expect(second.kind).toBe("smart");
    expect(second.sortOrder).toBe(1);
    expect(parseSmartFilterJson(second.smartFilterJson)).toEqual({
      status: "valid",
      criteria,
    });

    // 名称不正・重複拒否（NFKC・空白・大文字小文字吸収）
    await expect(repo.createManualCollection("   ")).rejects.toThrow(
      "コレクション名を入力してください。",
    );
    await expect(repo.createManualCollection("あ".repeat(41))).rejects.toThrow(
      "コレクション名は40文字以内で入力してください。",
    );
    await expect(repo.createManualCollection("sf 傑作選")).rejects.toThrow(
      "同じ名前のコレクションが既に存在します。",
    );
    await expect(
      repo.createSmartCollection("お気に入り", criteria),
    ).rejects.toThrow("同じ名前のコレクションが既に存在します。");

    // スマート棚の空条件拒否
    await expect(
      repo.createSmartCollection("空スマート", EMPTY_BOOKSHELF_FILTER_CRITERIA),
    ).rejects.toThrow(
      "スマートコレクションの保存には1つ以上の絞り込み条件が必要です。",
    );

    // デフォルト now / idGenerator でも作成できること
    const defaultRepo = new DexieCollectionsRepository();
    const third = await defaultRepo.createManualCollection("デフォルト生成");
    expect(third.id.length).toBeGreaterThan(0);
    expect(third.sortOrder).toBe(2);

    const active = await repo.listActiveCollections();
    expect(active.map((c) => c.id)).toEqual(["col-1", "col-2", third.id]);
  });

  it("renameCollectionとupdateSmartCollectionFilterが更新・未存在/削除済みnull・種別不一致/重複/空条件拒否を行うこと (AC-BS-18, AC-BS-19)", async () => {
    const repo = createRepo();
    const manual = await repo.createManualCollection("手動棚");
    const smart = await repo.createSmartCollection("スマート棚", {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      tags: ["ファンタジー"],
    });

    currentTime = 3_000;
    // 自身と同じ正規化名へのリネームは許容
    const renamedSelf = await repo.renameCollection(manual.id, "  手動棚  ");
    expect(renamedSelf?.name).toBe("手動棚");
    expect(renamedSelf?.updatedAt).toBe(3_000);

    // 別名へのリネーム
    currentTime = 3_500;
    const renamed = await repo.renameCollection(manual.id, "厳選マンガ");
    expect(renamed?.name).toBe("厳選マンガ");
    expect(renamed?.updatedAt).toBe(3_500);

    // 他アクティブ棚との重複・空名拒否
    await expect(
      repo.renameCollection(manual.id, "スマート棚"),
    ).rejects.toThrow("同じ名前のコレクションが既に存在します。");
    await expect(repo.renameCollection(manual.id, "  ")).rejects.toThrow(
      "コレクション名を入力してください。",
    );

    // 未存在・空IDは null
    expect(await repo.renameCollection("missing", "新名称")).toBeNull();
    expect(await repo.renameCollection("   ", "新名称")).toBeNull();

    // スマート条件更新
    currentTime = 4_000;
    const updatedCriteria: BookshelfFilterCriteria = {
      query: "",
      rootFolderId: null,
      readStatus: "unread",
      tags: ["SF"],
    };
    const updatedSmart = await repo.updateSmartCollectionFilter(
      smart.id,
      updatedCriteria,
    );
    expect(updatedSmart?.updatedAt).toBe(4_000);
    expect(parseSmartFilterJson(updatedSmart?.smartFilterJson ?? null)).toEqual(
      {
        status: "valid",
        criteria: updatedCriteria,
      },
    );

    // 手動棚・空条件は例外、未存在/空IDは null
    await expect(
      repo.updateSmartCollectionFilter(manual.id, updatedCriteria),
    ).rejects.toThrow("手動コレクションの検索条件は更新できません。");
    await expect(
      repo.updateSmartCollectionFilter(
        smart.id,
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
      ),
    ).rejects.toThrow(
      "スマートコレクションの保存には1つ以上の絞り込み条件が必要です。",
    );
    expect(
      await repo.updateSmartCollectionFilter("missing", updatedCriteria),
    ).toBeNull();
    expect(
      await repo.updateSmartCollectionFilter("  ", updatedCriteria),
    ).toBeNull();

    // 論理削除後は null
    await repo.softDeleteCollection(smart.id);
    expect(await repo.renameCollection(smart.id, "復活不可")).toBeNull();
    expect(
      await repo.updateSmartCollectionFilter(smart.id, updatedCriteria),
    ).toBeNull();
  });

  it("moveCollectionOrderが上下移動・端no-op・未存在/削除済みfalse・隣接同値sortOrder連番正規化を正しく処理すること (AC-BS-18)", async () => {
    const repo = createRepo();
    const a = await repo.createManualCollection("棚A");
    currentTime = 2_000;
    const b = await repo.createManualCollection("棚B");
    currentTime = 3_000;
    const c = await repo.createManualCollection("棚C");

    // 先頭を up・末尾を down・未存在・空ID は updatedAt 非変更 no-op で false
    currentTime = 4_000;
    expect(await repo.moveCollectionOrder(a.id, "up")).toBe(false);
    expect(await repo.moveCollectionOrder(c.id, "down")).toBe(false);
    expect(await repo.moveCollectionOrder("missing", "up")).toBe(false);
    expect(await repo.moveCollectionOrder("   ", "down")).toBe(false);
    expect((await db.collections.get(a.id))?.updatedAt).toBe(1_000);
    expect((await db.collections.get(c.id))?.updatedAt).toBe(3_000);

    // 通常スワップ: B を up → [B, A, C]
    currentTime = 5_000;
    expect(await repo.moveCollectionOrder(b.id, "up")).toBe(true);
    let ordered = await repo.listActiveCollections();
    expect(ordered.map((item) => item.id)).toEqual([b.id, a.id, c.id]);
    expect(ordered[0]?.sortOrder).toBe(0);
    expect(ordered[0]?.updatedAt).toBe(5_000);
    expect(ordered[1]?.sortOrder).toBe(1);
    expect(ordered[1]?.updatedAt).toBe(5_000);
    expect(ordered[2]?.updatedAt).toBe(3_000);

    // 隣接2行の sortOrder が同値（将来 LWW 同期衝突等）の場合、createdAt 昇順 [a, b, c] から全体を 0,1,2 へ連番正規化しつつ対象2行を入替
    await db.collections.bulkPut([
      { ...a, sortOrder: 5, updatedAt: 5_000 },
      { ...b, sortOrder: 5, updatedAt: 5_000 },
      { ...c, sortOrder: 5, updatedAt: 5_000 },
    ]);
    currentTime = 6_000;
    expect(await repo.moveCollectionOrder(a.id, "down")).toBe(true);
    ordered = await repo.listActiveCollections();
    expect(ordered.map((item) => item.id)).toEqual([b.id, a.id, c.id]);
    expect(ordered.map((item) => item.sortOrder)).toEqual([0, 1, 2]);
    expect(ordered.map((item) => item.updatedAt)).toEqual([
      6_000, 6_000, 6_000,
    ]);

    // すでに連番で変化しない3行目は updatedAt を不要に変更しないこと（sortOrder: 0, 0, 2 -> createdAt 昇順 [a, b, c] で a を down -> [b, a, c]）
    await db.collections.bulkPut([
      { ...a, sortOrder: 0, updatedAt: 6_000 },
      { ...b, sortOrder: 0, updatedAt: 6_000 },
      { ...c, sortOrder: 2, updatedAt: 6_000 },
    ]);
    currentTime = 7_000;
    expect(await repo.moveCollectionOrder(a.id, "down")).toBe(true);
    ordered = await repo.listActiveCollections();
    expect(ordered.map((item) => item.id)).toEqual([b.id, a.id, c.id]);
    expect(ordered.map((item) => item.sortOrder)).toEqual([0, 1, 2]);
    expect(ordered[0]?.updatedAt).toBe(7_000);
    expect(ordered[1]?.updatedAt).toBe(7_000);
    expect(ordered[2]?.updatedAt).toBe(6_000);
  });

  it("softDeleteCollectionが単一rwトランザクションでカスケード論理削除し、未存在/既削除時はno-op falseを返すこと (AC-BS-18)", async () => {
    const repo = createRepo();
    const manual = await repo.createManualCollection("削除予定棚");
    await repo.setSeriesCollections("series-1", [manual.id]);
    await repo.setSeriesCollections("series-2", [manual.id]);

    // 未存在・空ID
    expect(await repo.softDeleteCollection("missing")).toBe(false);
    expect(await repo.softDeleteCollection("  ")).toBe(false);

    // カスケード論理削除
    currentTime = 8_000;
    expect(await repo.softDeleteCollection(manual.id)).toBe(true);

    const deletedCol = await db.collections.get(manual.id);
    expect(deletedCol?.deletedAt).toBe(8_000);
    expect(deletedCol?.updatedAt).toBe(8_000);

    const m1 = await db.seriesCollections.get(`${manual.id}:series-1`);
    const m2 = await db.seriesCollections.get(`${manual.id}:series-2`);
    expect(m1?.deletedAt).toBe(8_000);
    expect(m1?.updatedAt).toBe(8_000);
    expect(m2?.deletedAt).toBe(8_000);
    expect(m2?.updatedAt).toBe(8_000);
    expect(await repo.listActiveCollections()).toEqual([]);
    expect(await repo.listActiveMemberships()).toEqual([]);

    // 論理削除済みの再削除は updatedAt 非変更 no-op で false
    currentTime = 9_000;
    expect(await repo.softDeleteCollection(manual.id)).toBe(false);
    expect((await db.collections.get(manual.id))?.updatedAt).toBe(8_000);

    // 論理削除済みの同名で新規作成できること
    const recreated = await repo.createManualCollection("削除予定棚");
    expect(recreated.id).not.toBe(manual.id);
    expect(recreated.deletedAt).toBeNull();
  });

  it("setSeriesCollectionsが重複排除・手動アクティブ棚フィルタ・Tombstone復活（元addedAt維持）・論理削除を単一rwトランザクションで同期すること (AC-SD-13, AC-SD-14)", async () => {
    const repo = createRepo();
    const m1 = await repo.createManualCollection("手動1");
    const m2 = await repo.createManualCollection("手動2");
    const mDeleted = await repo.createManualCollection("削除済み手動");
    const smart = await repo.createSmartCollection("スマート", {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      query: "a",
    });
    await repo.softDeleteCollection(mDeleted.id);

    // 空 seriesId は空配列
    expect(await repo.setSeriesCollections("   ", [m1.id])).toEqual([]);
    expect(await repo.listCollectionIdsBySeriesId("   ")).toEqual([]);

    // 重複・smart・論理削除済み・未存在 ID を混在させて渡しても手動アクティブのみ反映
    currentTime = 2_000;
    const firstSync = await repo.setSeriesCollections("series-1", [
      m1.id,
      m1.id,
      smart.id,
      mDeleted.id,
      "non-existent",
      ` ${m2.id} `,
    ]);
    expect(firstSync).toEqual([m1.id, m2.id]);
    expect(await repo.listCollectionIdsBySeriesId("series-1")).toEqual([
      m1.id,
      m2.id,
    ]);

    // m2 を解除し m1 を維持（m1 の updatedAt は変更しない）
    currentTime = 3_000;
    const secondSync = await repo.setSeriesCollections("series-1", [m1.id]);
    expect(secondSync).toEqual([m1.id]);
    const rec1AfterKeep = await db.seriesCollections.get(`${m1.id}:series-1`);
    const rec2AfterRemove = await db.seriesCollections.get(`${m2.id}:series-1`);
    expect(rec1AfterKeep?.addedAt).toBe(2_000);
    expect(rec1AfterKeep?.updatedAt).toBe(2_000);
    expect(rec2AfterRemove?.deletedAt).toBe(3_000);
    expect(rec2AfterRemove?.updatedAt).toBe(3_000);

    // m2 を再追加（Tombstone 復活：元 addedAt=2_000 を維持し updatedAt=4_000・deletedAt=null）
    currentTime = 4_000;
    const thirdSync = await repo.setSeriesCollections("series-1", [
      m1.id,
      m2.id,
    ]);
    expect(thirdSync).toEqual([m1.id, m2.id]);
    const rec2Revived = await db.seriesCollections.get(`${m2.id}:series-1`);
    expect(rec2Revived).toEqual({
      id: `${m2.id}:series-1`,
      collectionId: m2.id,
      seriesId: "series-1",
      addedAt: 2_000,
      updatedAt: 4_000,
      deletedAt: null,
    });

    // 差分ゼロ時は no-op
    currentTime = 5_000;
    await repo.setSeriesCollections("series-1", [m1.id, m2.id]);
    expect(
      (await db.seriesCollections.get(`${m2.id}:series-1`))?.updatedAt,
    ).toBe(4_000);
  });

  it("必須型不正レコードのみ除外・削除し、smartFilterJsonの内容破損レコードはDBから削除せず保持すること (AC-BS-21)", async () => {
    const repo = createRepo();

    // smartFilterJson 内容破損だが構造は有効なスマートコレクション
    const brokenSmart: CollectionRecord = {
      id: "broken-smart",
      name: "破損スマート棚",
      kind: "smart",
      smartFilterJson: "{invalid-json",
      sortOrder: 0,
      createdAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    };
    // 構造不正コレクション
    const corruptCol = {
      id: "corrupt-col",
      name: "",
      kind: "invalid",
      smartFilterJson: 123,
      sortOrder: Number.NaN,
      createdAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    } as unknown as CollectionRecord;

    // 構造不正メンバーシップ（id !== `${collectionId}:${seriesId}`）
    const corruptMembership = {
      id: "wrong-pk",
      collectionId: "broken-smart",
      seriesId: "series-1",
      addedAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    } as unknown as SeriesCollectionRecord;

    const validMembership: SeriesCollectionRecord = {
      id: "m-valid:series-1",
      collectionId: "m-valid",
      seriesId: "series-1",
      addedAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    };

    expect(isValidCollectionRecord(brokenSmart)).toBe(true);
    expect(isValidCollectionRecord(corruptCol)).toBe(false);
    expect(isValidSeriesCollectionRecord(validMembership)).toBe(true);
    expect(isValidSeriesCollectionRecord(corruptMembership)).toBe(false);

    await db.collections.bulkPut([brokenSmart, corruptCol]);
    await db.seriesCollections.bulkPut([validMembership, corruptMembership]);

    // 構造不正レコードの softDeleteCollection は削除して false
    expect(await repo.softDeleteCollection("corrupt-col")).toBe(false);
    expect(await db.collections.get("corrupt-col")).toBeUndefined();

    // 再投入して listActiveCollections でも構造不正のみ除去され、brokenSmart は DB に残ること
    await db.collections.put(corruptCol);
    const activeCols = await repo.listActiveCollections();
    expect(activeCols).toEqual([brokenSmart]);
    expect(await db.collections.get("broken-smart")).toEqual(brokenSmart);
    expect(await db.collections.get("corrupt-col")).toBeUndefined();

    // listActiveMemberships / listCollectionIdsBySeriesId / setSeriesCollections / softDeleteCollection でも構造不正メンバーシップを除去
    const activeMemberships = await repo.listActiveMemberships();
    expect(activeMemberships).toEqual([validMembership]);
    expect(await db.seriesCollections.get("wrong-pk")).toBeUndefined();

    await db.seriesCollections.put(corruptMembership);
    expect(await repo.listCollectionIdsBySeriesId("series-1")).toEqual([
      "m-valid",
    ]);
    expect(await db.seriesCollections.get("wrong-pk")).toBeUndefined();

    // softDeleteCollection 内で紐づく不正メンバーシップも安全に除去されること
    await db.seriesCollections.put(corruptMembership);
    expect(await repo.softDeleteCollection("broken-smart")).toBe(true);
    expect(await db.seriesCollections.get("wrong-pk")).toBeUndefined();

    // setSeriesCollections 内で紐づく不正メンバーシップも安全に除去されること
    const freshManual = await repo.createManualCollection("新規手動");
    await db.seriesCollections.put({
      ...corruptMembership,
      id: "wrong-pk-2",
      collectionId: freshManual.id,
      seriesId: "series-2",
    });
    expect(
      await repo.setSeriesCollections("series-2", [freshManual.id]),
    ).toEqual([freshManual.id]);
    expect(await db.seriesCollections.get("wrong-pk-2")).toBeUndefined();
  });

  it("内部FIFOキューにより並列発行された更新と読み取りが順序通りに直列化され、エラー後もキューが継続すること", async () => {
    const repo = createRepo();

    const p1 = repo.createManualCollection("棚1");
    const p2 = repo
      .createManualCollection("   ")
      .catch((err: Error) => err.message);
    const p3 = repo.createManualCollection("棚2");
    const p4 = repo.listActiveCollections();

    const [r1, r2, r3, r4] = await Promise.all([p1, p2, p3, p4]);
    expect(r1.name).toBe("棚1");
    expect(r2).toBe("コレクション名を入力してください。");
    expect(r3.name).toBe("棚2");
    expect(r4.map((c) => c.name)).toEqual(["棚1", "棚2"]);

    // listActiveMemberships のソート順決定論性（addedAt 昇順 → id 昇順）
    currentTime = 2_000;
    await repo.setSeriesCollections("s-b", [r1.id]);
    await repo.setSeriesCollections("s-a", [r1.id]);
    currentTime = 3_000;
    await repo.setSeriesCollections("s-c", [r2 === "" ? r1.id : r3.id]);
    const memberships = await repo.listActiveMemberships();
    expect(memberships.map((m) => m.id)).toEqual([
      `${r1.id}:s-a`,
      `${r1.id}:s-b`,
      `${r3.id}:s-c`,
    ]);
  });

  it("collectionsおよびseriesCollectionsの破損レコード削除時にstorageスコープへ非機密の警告ログを記録すること", async () => {
    const logger = createDiagnosticLogger(20);
    const repo = new DexieCollectionsRepository(db, { logger });

    await db.collections.bulkPut([
      {
        id: "col-secret-1",
        name: "極秘コレクション名",
        kind: "invalid" as unknown as "manual",
        smartFilterJson: null,
        sortOrder: 0,
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        id: "col-secret-2",
        name: "極秘コレクション2",
        kind: "manual",
        smartFilterJson: null,
        sortOrder: Number.NaN,
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
    ]);
    await db.seriesCollections.put({
      id: "wrong-secret-membership",
      collectionId: "col-secret-1",
      seriesId: "series-secret-9",
      addedAt: 100,
      updatedAt: 100,
      deletedAt: null,
    });

    expect(await repo.softDeleteCollection("col-secret-1")).toBe(false);
    expect(await repo.listActiveCollections()).toEqual([]);
    expect(await repo.listActiveMemberships()).toEqual([]);

    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=collections, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=collections, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=seriesCollections, count=1, reason=invalid-record, action=deleted)",
      }),
    ]);
    const report = logger.formatReport();
    expect(report).not.toContain("極秘コレクション");
    expect(report).not.toContain("col-secret");
    expect(report).not.toContain("series-secret");
  });
});
