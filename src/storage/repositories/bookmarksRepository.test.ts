import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { db, resetTestDb } from "../db";
import type { BookmarkRecord } from "../types";
import {
  BOOKMARK_NOTE_MAX_LENGTH,
  DexieBookmarksRepository,
  compareBookmarksByUpdatedDesc,
  compareBookmarksByVolumePageAsc,
  isValidBookmarkRecord,
  normalizeBookmarkNote,
} from "./bookmarksRepository";

describe("bookmarksRepository", () => {
  let currentTime = 1_000;
  let idSeq = 0;

  function createRepo(): DexieBookmarksRepository {
    return new DexieBookmarksRepository(db, {
      now: () => currentTime,
      idGenerator: () => {
        idSeq += 1;
        return `bm-${idSeq}`;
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

  it("normalizeBookmarkNoteが改行・タブの単一スペース畳み込み、残余制御文字除去、トリム、空文字許容、100文字上限と非文字列拒否を行うこと (AC-RD-33)", () => {
    expect(BOOKMARK_NOTE_MAX_LENGTH).toBe(100);
    expect(normalizeBookmarkNote("")).toBe("");
    expect(normalizeBookmarkNote("   \r\n\t\t   ")).toBe("");
    expect(
      normalizeBookmarkNote(
        "  第1話\r\n\t戦闘シーン\n\n開始\u0000\u001f\u007f\u009f！  ",
      ),
    ).toBe("第1話 戦闘シーン 開始！");

    const maxNote = "あ".repeat(BOOKMARK_NOTE_MAX_LENGTH);
    expect(normalizeBookmarkNote(` ${maxNote}\n`)).toBe(maxNote);

    expect(() => normalizeBookmarkNote("あ".repeat(101))).toThrow(
      "しおりメモは100文字以内で入力してください。",
    );
    expect(() => normalizeBookmarkNote(null as unknown as string)).toThrow(
      "しおりメモは文字列で指定してください。",
    );
    expect(() => normalizeBookmarkNote(123 as unknown as string)).toThrow(
      "しおりメモは文字列で指定してください。",
    );
  });

  it("upsertBookmarkが入力検証・新規作成・アクティブ更新(id/createdAt維持)・重複アクティブ整理・Tombstone復活を行うこと (AC-RD-33)", async () => {
    const repo = createRepo();

    // 不正入力拒否
    await expect(
      repo.upsertBookmark({ volumeId: "   ", pageIndex: 0, note: "a" }),
    ).rejects.toThrow("巻IDは空にできません。");
    await expect(
      repo.upsertBookmark({
        volumeId: null as unknown as string,
        pageIndex: 0,
        note: "a",
      }),
    ).rejects.toThrow("巻IDは空にできません。");
    await expect(
      repo.upsertBookmark({ volumeId: "vol-1", pageIndex: -1, note: "a" }),
    ).rejects.toThrow("ページ番号は0以上の整数で指定してください。");
    await expect(
      repo.upsertBookmark({ volumeId: "vol-1", pageIndex: 1.5, note: "a" }),
    ).rejects.toThrow("ページ番号は0以上の整数で指定してください。");
    await expect(
      repo.upsertBookmark({
        volumeId: "vol-1",
        pageIndex: 0,
        note: "a".repeat(101),
      }),
    ).rejects.toThrow("しおりメモは100文字以内で入力してください。");

    // 1. 新規登録（空メモ 1タップ登録）
    const created = await repo.upsertBookmark({
      volumeId: " vol-1 ",
      pageIndex: 4,
      note: "",
    });
    expect(created).toEqual({
      id: "bm-1",
      volumeId: "vol-1",
      pageIndex: 4,
      note: "",
      createdAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    });

    // 2. 同一 (volumeId, pageIndex) への再 Upsert は id と createdAt を維持して上書き
    currentTime = 2_000;
    const updated = await repo.upsertBookmark({
      volumeId: "vol-1",
      pageIndex: 4,
      note: "  見開き\nクライマックス  ",
    });
    expect(updated).toEqual({
      id: "bm-1",
      volumeId: "vol-1",
      pageIndex: 4,
      note: "見開き クライマックス",
      createdAt: 1_000,
      updatedAt: 2_000,
      deletedAt: null,
    });

    // 3. 万が一重複アクティブ行（LWW 同期直後等）がある場合は updatedAt 最大 -> id 昇順を代表として更新し非代表を論理削除
    await db.bookmarks.bulkPut([
      {
        id: "dup-b",
        volumeId: "vol-dup",
        pageIndex: 2,
        note: "古い",
        createdAt: 100,
        updatedAt: 500,
        deletedAt: null,
      },
      {
        id: "dup-a",
        volumeId: "vol-dup",
        pageIndex: 2,
        note: "同率優先",
        createdAt: 200,
        updatedAt: 800,
        deletedAt: null,
      },
      {
        id: "dup-c",
        volumeId: "vol-dup",
        pageIndex: 2,
        note: "同率後順",
        createdAt: 300,
        updatedAt: 800,
        deletedAt: null,
      },
    ]);
    currentTime = 3_000;
    const mergedDup = await repo.upsertBookmark({
      volumeId: "vol-dup",
      pageIndex: 2,
      note: "統合メモ",
    });
    expect(mergedDup).toEqual({
      id: "dup-a",
      volumeId: "vol-dup",
      pageIndex: 2,
      note: "統合メモ",
      createdAt: 200,
      updatedAt: 3_000,
      deletedAt: null,
    });
    expect(await db.bookmarks.get("dup-b")).toMatchObject({
      updatedAt: 3_000,
      deletedAt: 3_000,
    });
    expect(await db.bookmarks.get("dup-c")).toMatchObject({
      updatedAt: 3_000,
      deletedAt: 3_000,
    });
    expect(await repo.listByVolumeId("vol-dup")).toEqual([mergedDup]);

    // 4. Tombstone のみの場合は最新 updatedAt (同値時 id 昇順) の Tombstone を元 id/createdAt 維持で復活
    await db.bookmarks.bulkPut([
      {
        id: "tomb-old",
        volumeId: "vol-revive",
        pageIndex: 9,
        note: "古い削除",
        createdAt: 10,
        updatedAt: 100,
        deletedAt: 100,
      },
      {
        id: "tomb-b",
        volumeId: "vol-revive",
        pageIndex: 9,
        note: "最新B",
        createdAt: 30,
        updatedAt: 500,
        deletedAt: 500,
      },
      {
        id: "tomb-a",
        volumeId: "vol-revive",
        pageIndex: 9,
        note: "最新A",
        createdAt: 20,
        updatedAt: 500,
        deletedAt: 500,
      },
    ]);
    currentTime = 4_000;
    const revived = await repo.upsertBookmark({
      volumeId: "vol-revive",
      pageIndex: 9,
      note: "復活メモ",
    });
    expect(revived).toEqual({
      id: "tomb-a",
      volumeId: "vol-revive",
      pageIndex: 9,
      note: "復活メモ",
      createdAt: 20,
      updatedAt: 4_000,
      deletedAt: null,
    });

    // デフォルト now / idGenerator でも動作すること
    const defaultRepo = new DexieBookmarksRepository();
    const defaultCreated = await defaultRepo.upsertBookmark({
      volumeId: "vol-default",
      pageIndex: 0,
      note: "デフォルト",
    });
    expect(defaultCreated.id.length).toBeGreaterThan(0);
    expect(defaultCreated.deletedAt).toBeNull();
  });

  it("softDeleteBookmarkがアクティブ行を論理削除し、未存在・空ID・既削除・破損行ではupdatedAtを変更せずfalseを返すこと (AC-RD-33)", async () => {
    const repo = createRepo();
    const created = await repo.upsertBookmark({
      volumeId: "vol-1",
      pageIndex: 3,
      note: "メモ",
    });

    // 未存在・空・非文字列
    expect(await repo.softDeleteBookmark("missing")).toBe(false);
    expect(await repo.softDeleteBookmark("   ")).toBe(false);
    expect(await repo.softDeleteBookmark(null as unknown as string)).toBe(
      false,
    );

    // 初回削除は true
    currentTime = 5_000;
    expect(await repo.softDeleteBookmark(created.id)).toBe(true);
    expect(await db.bookmarks.get(created.id)).toEqual({
      ...created,
      updatedAt: 5_000,
      deletedAt: 5_000,
    });
    expect(await repo.listByVolumeId("vol-1")).toEqual([]);
    expect(await repo.listActive()).toEqual([]);

    // 既削除の再削除は updatedAt 非変更で false
    currentTime = 6_000;
    expect(await repo.softDeleteBookmark(created.id)).toBe(false);
    expect((await db.bookmarks.get(created.id))?.updatedAt).toBe(5_000);

    // 削除後の同一 (volumeId, pageIndex) 再登録は元 id/createdAt で復活
    currentTime = 7_000;
    const revived = await repo.upsertBookmark({
      volumeId: "vol-1",
      pageIndex: 3,
      note: "再登録",
    });
    expect(revived).toEqual({
      id: created.id,
      volumeId: "vol-1",
      pageIndex: 3,
      note: "再登録",
      createdAt: 1_000,
      updatedAt: 7_000,
      deletedAt: null,
    });

    // 破損レコードの削除は DB 除去の上で false
    await db.bookmarks.put({
      id: "corrupt-bm",
      volumeId: "vol-1",
      pageIndex: -5,
      note: "invalid",
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    });
    expect(await repo.softDeleteBookmark("corrupt-bm")).toBe(false);
    expect(await db.bookmarks.get("corrupt-bm")).toBeUndefined();
  });

  it("listByVolumeIdとlistActiveが決定論ソートと破損レコード除外・自動削除を行うこと (AC-RD-33, AC-BS-41)", async () => {
    const repo = createRepo();

    expect(await repo.listByVolumeId("   ")).toEqual([]);
    expect(await repo.listActive()).toEqual([]);

    const validRecords: BookmarkRecord[] = [
      {
        id: "b-p5-old",
        volumeId: "vol-1",
        pageIndex: 5,
        note: "p5 old",
        createdAt: 10,
        updatedAt: 200,
        deletedAt: null,
      },
      {
        id: "b-p5-new-b",
        volumeId: "vol-1",
        pageIndex: 5,
        note: "p5 new B",
        createdAt: 10,
        updatedAt: 300,
        deletedAt: null,
      },
      {
        id: "b-p5-new-a",
        volumeId: "vol-1",
        pageIndex: 5,
        note: "p5 new A",
        createdAt: 10,
        updatedAt: 300,
        deletedAt: null,
      },
      {
        id: "b-p1",
        volumeId: "vol-1",
        pageIndex: 1,
        note: "p1",
        createdAt: 10,
        updatedAt: 400,
        deletedAt: null,
      },
      {
        id: "b-deleted",
        volumeId: "vol-1",
        pageIndex: 2,
        note: "deleted",
        createdAt: 10,
        updatedAt: 900,
        deletedAt: 900,
      },
      {
        id: "b-vol2",
        volumeId: "vol-2",
        pageIndex: 0,
        note: "vol2",
        createdAt: 10,
        updatedAt: 350,
        deletedAt: null,
      },
    ];
    const corruptByLength = {
      id: "corrupt-len",
      volumeId: "vol-1",
      pageIndex: 3,
      note: "x".repeat(101),
      createdAt: 10,
      updatedAt: 100,
      deletedAt: null,
    } as unknown as BookmarkRecord;
    const corruptByNaN = {
      id: "corrupt-nan",
      volumeId: "vol-2",
      pageIndex: 1,
      note: "ok",
      createdAt: Number.NaN,
      updatedAt: 100,
      deletedAt: null,
    } as unknown as BookmarkRecord;
    const corruptByDeleted = {
      id: "corrupt-del",
      volumeId: "vol-1",
      pageIndex: 6,
      note: "ok",
      createdAt: 10,
      updatedAt: 100,
      deletedAt: "invalid",
    } as unknown as BookmarkRecord;

    expect(isValidBookmarkRecord(validRecords[0]!)).toBe(true);
    expect(isValidBookmarkRecord(corruptByLength)).toBe(false);
    expect(isValidBookmarkRecord(corruptByNaN)).toBe(false);
    expect(isValidBookmarkRecord(corruptByDeleted)).toBe(false);

    await db.bookmarks.bulkPut([
      ...validRecords,
      corruptByLength,
      corruptByNaN,
      corruptByDeleted,
    ]);

    // listByVolumeId: pageIndex 昇順 -> updatedAt 降順 -> id 昇順 + vol-1 内の不正行自動削除
    const byVol1 = await repo.listByVolumeId("vol-1");
    expect(byVol1.map((r) => r.id)).toEqual([
      "b-p1",
      "b-p5-new-a",
      "b-p5-new-b",
      "b-p5-old",
    ]);
    expect(await db.bookmarks.get("corrupt-len")).toBeUndefined();
    expect(await db.bookmarks.get("corrupt-del")).toBeUndefined();
    // 論理削除行は DB に保持
    expect(await db.bookmarks.get("b-deleted")).toBeDefined();

    // upsertBookmark 内でも破損行が掃除されること
    await db.bookmarks.put(corruptByLength);
    currentTime = 10_000;
    await repo.upsertBookmark({
      volumeId: "vol-1",
      pageIndex: 3,
      note: "正常化",
    });
    expect(await db.bookmarks.get("corrupt-len")).toBeUndefined();

    // listActive: updatedAt 降順 -> id 昇順 + corruptByNaN 自動削除
    const activeAll = await repo.listActive();
    expect(activeAll.map((r) => r.id)).toEqual([
      "bm-1",
      "b-p1",
      "b-vol2",
      "b-p5-new-a",
      "b-p5-new-b",
      "b-p5-old",
    ]);
    expect(await db.bookmarks.get("corrupt-nan")).toBeUndefined();
  });

  it("内部FIFOキューにより並列発行された更新と読み取りが順序通りに直列化され、エラー後もキューが継続すること", async () => {
    const repo = createRepo();

    const p1 = repo.upsertBookmark({
      volumeId: "vol-fifo",
      pageIndex: 1,
      note: "first",
    });
    const p2 = repo
      .upsertBookmark({
        volumeId: "vol-fifo",
        pageIndex: 2,
        note: "a".repeat(101),
      })
      .catch((err: Error) => err.message);
    const p3 = repo.upsertBookmark({
      volumeId: "vol-fifo",
      pageIndex: 3,
      note: "second",
    });
    const p4 = repo.listByVolumeId("vol-fifo");

    const [r1, r2, r3, r4] = await Promise.all([p1, p2, p3, p4]);
    expect(r1.note).toBe("first");
    expect(r2).toBe("しおりメモは100文字以内で入力してください。");
    expect(r3.note).toBe("second");
    expect(r4.map((item) => item.pageIndex)).toEqual([1, 3]);
  });

  it("compareBookmarksByUpdatedDesc と compareBookmarksByVolumePageAsc の同値・大小分岐および isValidBookmarkRecord の全境界を判定すること", () => {
    const base: BookmarkRecord = {
      id: "bm-b",
      volumeId: "vol-1",
      pageIndex: 2,
      note: "",
      createdAt: 100,
      updatedAt: 200,
      deletedAt: null,
    };

    expect(
      compareBookmarksByUpdatedDesc(base, { ...base, updatedAt: 100 }),
    ).toBeLessThan(0);
    expect(
      compareBookmarksByUpdatedDesc(base, { ...base, id: "bm-c" }),
    ).toBeLessThan(0);
    expect(
      compareBookmarksByUpdatedDesc(base, { ...base, id: "bm-a" }),
    ).toBeGreaterThan(0);
    expect(compareBookmarksByUpdatedDesc(base, { ...base })).toBe(0);

    expect(
      compareBookmarksByVolumePageAsc(base, { ...base, pageIndex: 3 }),
    ).toBeLessThan(0);
    expect(
      compareBookmarksByVolumePageAsc(base, { ...base, id: "bm-a" }),
    ).toBeGreaterThan(0);

    expect(isValidBookmarkRecord({ ...base, deletedAt: 300 })).toBe(true);
    expect(isValidBookmarkRecord({ ...base, id: " " })).toBe(false);
    expect(isValidBookmarkRecord({ ...base, volumeId: "" })).toBe(false);
    expect(isValidBookmarkRecord({ ...base, pageIndex: -1 })).toBe(false);
    expect(isValidBookmarkRecord({ ...base, pageIndex: 1.5 })).toBe(false);
    expect(
      isValidBookmarkRecord({ ...base, note: 123 as unknown as string }),
    ).toBe(false);
    expect(isValidBookmarkRecord({ ...base, updatedAt: Number.NaN })).toBe(
      false,
    );
  });

  it("破損しおり削除時にstorageスコープへ非機密の警告ログを記録すること", async () => {
    const logger = createDiagnosticLogger(20);
    const repo = new DexieBookmarksRepository(db, { logger });

    await db.bookmarks.bulkPut([
      {
        id: "bm-secret-id-1",
        volumeId: "vol-secret-1",
        pageIndex: -1,
        note: "極秘しおりメモA",
        createdAt: 10,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        id: "bm-secret-id-2",
        volumeId: "vol-secret-2",
        pageIndex: 0,
        note: "極秘しおりメモB",
        createdAt: Number.NaN,
        updatedAt: 100,
        deletedAt: null,
      },
    ]);

    expect(await repo.listByVolumeId("vol-secret-1")).toEqual([]);
    expect(await repo.softDeleteBookmark("bm-secret-id-2")).toBe(false);

    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=bookmarks, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=bookmarks, count=1, reason=invalid-record, action=deleted)",
      }),
    ]);
    const report = logger.formatReport();
    expect(report).not.toContain("bm-secret-id");
    expect(report).not.toContain("vol-secret");
    expect(report).not.toContain("極秘しおりメモ");
  });
});
