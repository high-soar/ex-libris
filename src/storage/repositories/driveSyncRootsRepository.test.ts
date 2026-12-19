import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { db, resetTestDb } from "../db";
import type { DriveSyncRootRecord } from "../types";
import {
  DexieDriveSyncRootsRepository,
  compareDriveSyncRootsAsc,
  normalizeDriveSyncRootRecordOnRead,
} from "./driveSyncRootsRepository";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("DexieDriveSyncRootsRepository", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await resetTestDb();
  });

  it("upsertRoot・listActive・countEnabled・setEnabled・removeRootのTombstone論理削除と再登録復活が正しく動作すること (AC-ST-02, AC-ST-04)", async () => {
    let clock = 1000;
    const repo = new DexieDriveSyncRootsRepository(db, {
      now: () => clock,
    });

    expect(await repo.listActive()).toEqual([]);
    expect(await repo.countEnabled()).toBe(0);

    // 空白のみの入力は拒否すること
    await expect(
      repo.upsertRoot({ folderId: "  ", folderName: "Comics" }),
    ).rejects.toThrow();
    await expect(
      repo.upsertRoot({ folderId: "f1", folderName: "   " }),
    ).rejects.toThrow();

    // 1件目・2件目・3件目を登録（同値 addedAt タイブレーク確認含む）
    clock = 2000;
    const r2 = await repo.upsertRoot({
      folderId: " folder-b ",
      folderName: " マンガB ",
    });
    expect(r2).toEqual({
      folderId: "folder-b",
      folderName: "マンガB",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 2000,
      updatedAt: 2000,
      deletedAt: null,
    });

    const r1 = await repo.upsertRoot({
      folderId: "folder-a",
      folderName: "マンガA",
    });
    expect(r1.addedAt).toBe(2000);

    clock = 1500;
    await repo.upsertRoot({
      folderId: "folder-0",
      folderName: "マンガ0",
    });

    // listActive は addedAt 昇順・同値時は folderId 昇順
    expect((await repo.listActive()).map((r) => r.folderId)).toEqual([
      "folder-0",
      "folder-a",
      "folder-b",
    ]);
    expect(await repo.countEnabled()).toBe(3);
    expect(compareDriveSyncRootsAsc(r1, r2)).toBe(-1);
    expect(compareDriveSyncRootsAsc(r2, r1)).toBe(1);
    expect(compareDriveSyncRootsAsc(r1, r1)).toBe(0);

    // アクティブな既存ルートを再登録した場合も addedAt を維持しつつ folderName を更新すること
    clock = 2500;
    const renamedA = await repo.upsertRoot({
      folderId: "folder-a",
      folderName: "マンガA改",
    });
    expect(renamedA).toEqual({
      folderId: "folder-a",
      folderName: "マンガA改",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 2000,
      updatedAt: 2500,
      deletedAt: null,
    });
    clock = 2600;
    await repo.upsertRoot({
      folderId: "folder-a",
      folderName: "マンガA",
    });

    // setEnabled(false) で一時無効化（listActive には残るが countEnabled は減る）
    clock = 3000;
    const disabledA = await repo.setEnabled(" folder-a ", false);
    expect(disabledA).toEqual({
      folderId: "folder-a",
      folderName: "マンガA",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 0,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 2000,
      updatedAt: 3000,
      deletedAt: null,
    });
    expect(await repo.listActive()).toHaveLength(3);
    expect(await repo.countEnabled()).toBe(2);

    // setEnabled(true) で再有効化、未登録・空IDは null
    clock = 3500;
    expect(await repo.setEnabled("folder-a", true)).toMatchObject({
      enabled: 1,
      updatedAt: 3500,
    });
    expect(await repo.setEnabled("missing-folder", true)).toBeNull();
    expect(await repo.setEnabled("   ", true)).toBeNull();
    expect(await repo.countEnabled()).toBe(3);

    // removeRoot で物理削除せず Tombstone (enabled: 0, deletedAt: now) を残すこと
    clock = 4000;
    await repo.removeRoot(" folder-b ");
    await repo.removeRoot("missing-folder");
    await repo.removeRoot("  ");
    const tombstoned = await db.driveSyncRoots.get("folder-b");
    expect(tombstoned).toEqual({
      folderId: "folder-b",
      folderName: "マンガB",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 0,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 2000,
      updatedAt: 4000,
      deletedAt: 4000,
    });
    // 既に Tombstone 済みの行へ再度 removeRoot / setEnabled しても状態を壊さないこと
    clock = 4100;
    await repo.removeRoot("folder-b");
    expect((await db.driveSyncRoots.get("folder-b"))?.deletedAt).toBe(4000);
    expect(await repo.setEnabled("folder-b", true)).toBeNull();

    expect((await repo.listActive()).map((r) => r.folderId)).toEqual([
      "folder-0",
      "folder-a",
    ]);
    expect(await repo.countEnabled()).toBe(2);

    // Tombstone 済み folderId を再登録すると元の addedAt を維持したまま復活すること
    clock = 5000;
    const revived = await repo.upsertRoot({
      folderId: "folder-b",
      folderName: "マンガB（再登録）",
    });
    expect(revived).toEqual({
      folderId: "folder-b",
      folderName: "マンガB（再登録）",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 2000,
      updatedAt: 5000,
      deletedAt: null,
    });
    expect((await repo.listActive()).map((r) => r.folderId)).toEqual([
      "folder-0",
      "folder-a",
      "folder-b",
    ]);
    expect(await repo.countEnabled()).toBe(3);
  });

  it("setMetadataFetchEnabledとupsertRootのmetadataFetchEnabled既定・保持・明示指定が正しく動作すること (AC-MD-07)", async () => {
    let clock = 1000;
    const repo = new DexieDriveSyncRootsRepository(db, {
      now: () => clock,
    });

    // 新規登録時: 省略時は 1、明示指定時はその値
    const defaultRoot = await repo.upsertRoot({
      folderId: "root-default",
      folderName: "商業マンガ",
    });
    expect(defaultRoot.metadataFetchEnabled).toBe(1);

    clock = 1500;
    const explicitOffRoot = await repo.upsertRoot({
      folderId: "root-cg",
      folderName: "CG集",
      metadataFetchEnabled: 0,
    });
    expect(explicitOffRoot.metadataFetchEnabled).toBe(0);

    // setMetadataFetchEnabled で ON/OFF 切替・updatedAt 更新・前後空白トリム
    clock = 2000;
    const toggledOff = await repo.setMetadataFetchEnabled(
      " root-default ",
      false,
    );
    expect(toggledOff).toEqual({
      folderId: "root-default",
      folderName: "商業マンガ",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 2000,
      deletedAt: null,
    });

    clock = 2500;
    const toggledOn = await repo.setMetadataFetchEnabled("root-cg", true);
    expect(toggledOn).toMatchObject({
      folderId: "root-cg",
      metadataFetchEnabled: 1,
      updatedAt: 2500,
    });

    // 未存在・空IDは null を返すこと
    expect(
      await repo.setMetadataFetchEnabled("missing-root", false),
    ).toBeNull();
    expect(await repo.setMetadataFetchEnabled("   ", false)).toBeNull();

    // upsertRoot でリネーム再登録しても既存の metadataFetchEnabled=0 を維持すること
    clock = 3000;
    const renamedKeepOff = await repo.upsertRoot({
      folderId: "root-default",
      folderName: "商業マンガ改",
    });
    expect(renamedKeepOff.metadataFetchEnabled).toBe(0);

    // 論理削除後の Tombstone 行への setMetadataFetchEnabled は null を返すこと
    clock = 3500;
    await repo.removeRoot("root-default");
    expect(await repo.setMetadataFetchEnabled("root-default", true)).toBeNull();

    // Tombstone 済み行を省略指定で再登録復活させても既存の metadataFetchEnabled=0 を維持すること
    clock = 4000;
    const revivedKeepOff = await repo.upsertRoot({
      folderId: "root-default",
      folderName: "商業マンガ復活",
    });
    expect(revivedKeepOff).toEqual({
      folderId: "root-default",
      folderName: "商業マンガ復活",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 4000,
      deletedAt: null,
    });

    // upsertRoot で明示的に metadataFetchEnabled=1 を渡した場合は上書き適用すること
    clock = 4500;
    const overriddenOn = await repo.upsertRoot({
      folderId: "root-default",
      folderName: "商業マンガ復活",
      metadataFetchEnabled: 1,
    });
    expect(overriddenOn.metadataFetchEnabled).toBe(1);
  });

  it("updateWingSettingsで館メタ設定を更新し、バリデーション・LWW updatedAt・未存在/Tombstone・再登録引き継ぎが正しく動作すること (AC-ST-12)", async () => {
    let clock = 1000;
    const repo = new DexieDriveSyncRootsRepository(db, {
      now: () => clock,
    });

    await repo.upsertRoot({
      folderId: "wing-1",
      folderName: "Comics",
    });

    // 正常更新: 前後トリム・NFKC・制御文字除去・アイコン/照明プリセット更新・updatedAt 更新
    clock = 2000;
    const updated = await repo.updateWingSettings(" wing-1 ", {
      displayName: "  ＡＢＣマンガ館\u0007  ",
      iconPreset: "hall",
      themePreset: "sapphire",
    });
    expect(updated).toEqual({
      folderId: "wing-1",
      folderName: "Comics",
      displayName: "ABCマンガ館",
      iconPreset: "hall",
      themePreset: "sapphire",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 2000,
      deletedAt: null,
    });

    // 30文字ちょうどは成功
    clock = 2500;
    const exact30 = "あ".repeat(30);
    const updated30 = await repo.updateWingSettings("wing-1", {
      displayName: exact30,
      iconPreset: "novel",
      themePreset: "emerald",
    });
    expect(updated30?.displayName).toBe(exact30);
    expect(updated30?.updatedAt).toBe(2500);

    // 31文字超過・不正プリセットは例外送出し DB を変更しないこと
    clock = 2600;
    await expect(
      repo.updateWingSettings("wing-1", {
        displayName: "あ".repeat(31),
        iconPreset: "novel",
        themePreset: "emerald",
      }),
    ).rejects.toThrow("30文字以内");
    await expect(
      repo.updateWingSettings("wing-1", {
        displayName: "有効名",
        iconPreset: "unknown-icon" as unknown as "manga",
        themePreset: "emerald",
      }),
    ).rejects.toThrow("iconPreset");
    await expect(
      repo.updateWingSettings("wing-1", {
        displayName: "有効名",
        iconPreset: "manga",
        themePreset: "unknown-theme" as unknown as "amber",
      }),
    ).rejects.toThrow("themePreset");
    const afterInvalid = await db.driveSyncRoots.get("wing-1");
    expect(afterInvalid?.displayName).toBe(exact30);
    expect(afterInvalid?.updatedAt).toBe(2500);

    // 未存在・空IDは null を返すこと
    expect(
      await repo.updateWingSettings("missing-wing", {
        displayName: "館",
        iconPreset: "art",
        themePreset: "rose",
      }),
    ).toBeNull();
    expect(
      await repo.updateWingSettings("   ", {
        displayName: "館",
        iconPreset: "art",
        themePreset: "rose",
      }),
    ).toBeNull();

    // アクティブ既存ルートへ upsertRoot しても館メタ設定を維持すること
    clock = 3000;
    const renamedActive = await repo.upsertRoot({
      folderId: "wing-1",
      folderName: "ComicsRenamed",
    });
    expect(renamedActive).toEqual({
      folderId: "wing-1",
      folderName: "ComicsRenamed",
      displayName: exact30,
      iconPreset: "novel",
      themePreset: "emerald",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 3000,
      deletedAt: null,
    });

    // 論理削除（Tombstone）後は updateWingSettings が null を返し、再登録（upsertRoot）で館メタ設定を引き継いで復活すること
    clock = 3500;
    await repo.removeRoot("wing-1");
    expect(
      await repo.updateWingSettings("wing-1", {
        displayName: "削除後更新",
        iconPreset: "star",
        themePreset: "violet",
      }),
    ).toBeNull();

    clock = 4000;
    const revived = await repo.upsertRoot({
      folderId: "wing-1",
      folderName: "ComicsRevived",
    });
    expect(revived).toEqual({
      folderId: "wing-1",
      folderName: "ComicsRevived",
      displayName: exact30,
      iconPreset: "novel",
      themePreset: "emerald",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 4000,
      deletedAt: null,
    });

    // 空文字・空白・null 指定時は displayName を null に正規化すること
    clock = 4500;
    const cleared = await repo.updateWingSettings("wing-1", {
      displayName: "   ",
      iconPreset: "art",
      themePreset: "rose",
    });
    expect(cleared?.displayName).toBeNull();
    expect(cleared?.iconPreset).toBe("art");
    expect(cleared?.themePreset).toBe("rose");
    expect(cleared?.updatedAt).toBe(4500);
  });

  it("version(4)既存レコードの館メタ3属性欠落(undefined)を破損削除せず透過補完しupdatedAtを汚染しないこと", async () => {
    let clock = 5000;
    const repo = new DexieDriveSyncRootsRepository(db, {
      now: () => clock,
    });

    // 既存 v0.3 形式（displayName / iconPreset / themePreset が undefined）
    const legacyRecord = {
      folderId: "legacy-root",
      folderName: "旧マンガフォルダ",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 100,
      updatedAt: 250,
      deletedAt: null,
    } as unknown as DriveSyncRootRecord;

    expect(normalizeDriveSyncRootRecordOnRead(legacyRecord)).toEqual({
      folderId: "legacy-root",
      folderName: "旧マンガフォルダ",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 100,
      updatedAt: 250,
      deletedAt: null,
    });

    await db.driveSyncRoots.put(legacyRecord);

    // listActive / countEnabled が透過補完して返却し、DB の updatedAt を汚染しないこと
    const listed = await repo.listActive();
    expect(listed).toEqual([
      {
        folderId: "legacy-root",
        folderName: "旧マンガフォルダ",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 250,
        deletedAt: null,
      },
    ]);
    expect(await repo.countEnabled()).toBe(1);
    const rawAfterRead = await db.driveSyncRoots.get("legacy-root");
    expect(rawAfterRead?.updatedAt).toBe(250);

    // legacy レコードに対する setEnabled / updateWingSettings も正常動作すること
    clock = 6000;
    const disabledLegacy = await repo.setEnabled("legacy-root", false);
    expect(disabledLegacy).toEqual({
      folderId: "legacy-root",
      folderName: "旧マンガフォルダ",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 0,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 100,
      updatedAt: 6000,
      deletedAt: null,
    });
  });

  it("破損レコードをlistActive/countEnabled/setEnabled/setMetadataFetchEnabled/updateWingSettings/removeRoot/upsertRootで除外・自動削除し、deletedAt!==nullかつenabled===1の不整合行をcountEnabledから除外すること", async () => {
    let clock = 9000;
    const repo = new DexieDriveSyncRootsRepository(undefined, {
      now: () => clock,
    });

    const corruptedRows: DriveSyncRootRecord[] = [
      {
        folderId: "   ",
        folderName: "BlankId",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-name",
        folderName: "   ",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-enabled",
        folderName: "BadEnabled",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 2 as 0 | 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-metadata-fetch",
        folderName: "BadMetadataFetch",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 2 as 0 | 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-addedAt",
        folderName: "BadAdded",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: Number.NaN,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-updatedAt",
        folderName: "BadUpdated",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: Number.POSITIVE_INFINITY,
        deletedAt: null,
      },
      {
        folderId: "bad-deletedAt",
        folderName: "BadDeleted",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: Number.NaN,
      },
      {
        folderId: 123 as unknown as string,
        folderName: "NumericId",
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-nonstring-name",
        folderName: 456 as unknown as string,
        displayName: null,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-displayName-type",
        folderName: "BadDisplayNameType",
        displayName: 999 as unknown as string,
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-displayName-blank",
        folderName: "BadDisplayNameBlank",
        displayName: "   ",
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-displayName-long",
        folderName: "BadDisplayNameLong",
        displayName: "あ".repeat(31),
        iconPreset: "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-iconPreset",
        folderName: "BadIconPreset",
        displayName: null,
        iconPreset: "unknown" as unknown as "manga",
        themePreset: "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        folderId: "bad-themePreset",
        folderName: "BadThemePreset",
        displayName: null,
        iconPreset: "manga",
        themePreset: "neon" as unknown as "amber",
        enabled: 1,
        metadataFetchEnabled: 1,
        isSecret: 0,
        addedAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
    ];
    await db.driveSyncRoots.bulkPut(corruptedRows);

    // 不整合: deletedAt !== null なのに enabled === 1 になっているレコード（Tombstone なので countEnabled に含めてはならない）
    await db.driveSyncRoots.put({
      folderId: "tombstone-enabled-1",
      folderName: "DeletedButOne",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 100,
      updatedAt: 200,
      deletedAt: 200,
    });
    await db.driveSyncRoots.put({
      folderId: "valid-enabled",
      folderName: "ValidEnabled",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 300,
      updatedAt: 300,
      deletedAt: null,
    });
    await db.driveSyncRoots.put({
      folderId: "valid-disabled",
      folderName: "ValidDisabled",
      displayName: null,
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 0,
      metadataFetchEnabled: 0,
      isSecret: 0,
      addedAt: 400,
      updatedAt: 400,
      deletedAt: null,
    });

    // countEnabled は deletedAt === null && enabled === 1 のみカウントし破損行を削除する
    expect(await repo.countEnabled()).toBe(1);
    expect(await db.driveSyncRoots.get("bad-name")).toBeUndefined();
    expect(await db.driveSyncRoots.get("bad-metadata-fetch")).toBeUndefined();
    expect(await db.driveSyncRoots.get("bad-displayName-long")).toBeUndefined();
    expect(await db.driveSyncRoots.get("bad-iconPreset")).toBeUndefined();
    expect(await db.driveSyncRoots.get("bad-themePreset")).toBeUndefined();
    expect(await db.driveSyncRoots.get("tombstone-enabled-1")).toBeDefined();

    // listActive でも破損行が混在していた場合に除外・自動削除する
    await db.driveSyncRoots.put(corruptedRows[1]!);
    expect((await repo.listActive()).map((r) => r.folderId)).toEqual([
      "valid-enabled",
      "valid-disabled",
    ]);
    expect(await db.driveSyncRoots.get("bad-name")).toBeUndefined();

    // 個別 setEnabled / setMetadataFetchEnabled / updateWingSettings / removeRoot / upsertRoot も破損レコードを安全処理する
    await db.driveSyncRoots.put(corruptedRows[2]!);
    expect(await repo.setEnabled("bad-enabled", true)).toBeNull();
    expect(await db.driveSyncRoots.get("bad-enabled")).toBeUndefined();

    await db.driveSyncRoots.put(corruptedRows[3]!);
    expect(
      await repo.setMetadataFetchEnabled("bad-metadata-fetch", false),
    ).toBeNull();
    expect(await db.driveSyncRoots.get("bad-metadata-fetch")).toBeUndefined();

    await db.driveSyncRoots.put(corruptedRows[12]!);
    expect(
      await repo.updateWingSettings("bad-iconPreset", {
        displayName: "修復試行",
        iconPreset: "manga",
        themePreset: "amber",
      }),
    ).toBeNull();
    expect(await db.driveSyncRoots.get("bad-iconPreset")).toBeUndefined();

    await db.driveSyncRoots.put(corruptedRows[4]!);
    await repo.removeRoot("bad-addedAt");
    expect(await db.driveSyncRoots.get("bad-addedAt")).toBeUndefined();

    await db.driveSyncRoots.put(corruptedRows[5]!);
    clock = 9500;
    const fixedUpsert = await repo.upsertRoot({
      folderId: "bad-updatedAt",
      folderName: "RepairedFolder",
    });
    expect(fixedUpsert).toEqual({
      folderId: "bad-updatedAt",
      folderName: "RepairedFolder",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 9500,
      updatedAt: 9500,
      deletedAt: null,
    });
  });

  it("全操作がFIFO直列化され前段失敗時も後続キューが停滞しないこと", async () => {
    const repo = new DexieDriveSyncRootsRepository(db);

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
      .upsertRoot({ folderId: "fifo-root", folderName: "FIFO" })
      .then(() => {
        order.push("upsert");
      });
    const op2 = repo
      .updateWingSettings("fifo-root", {
        displayName: "FIFO館",
        iconPreset: "star",
        themePreset: "violet",
      })
      .then(() => {
        order.push("wing");
      });
    const op3 = repo.setEnabled("fifo-root", false).then(() => {
      order.push("disable");
    });
    const op4 = repo.countEnabled().then((count) => {
      order.push("count");
      return count;
    });
    const op5 = repo.listActive().then((items) => {
      order.push("list");
      return items;
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    txGate.resolve();
    await op1;
    await op2;
    await op3;
    const count = await op4;
    const list = await op5;

    expect(order).toEqual(["upsert", "wing", "disable", "count", "list"]);
    expect(count).toBe(0);
    expect(list).toHaveLength(1);
    expect(list[0]?.enabled).toBe(0);
    expect(list[0]?.displayName).toBe("FIFO館");

    // 前段操作が失敗しても後続キューが継続実行されること
    const failGate = createDeferred<never>();
    vi.spyOn(db.driveSyncRoots, "toArray").mockImplementationOnce(
      (() => failGate.promise) as unknown as typeof db.driveSyncRoots.toArray,
    );
    const failingCount = repo.countEnabled();
    const followingList = repo.listActive();

    failGate.reject(new Error("transient indexeddb error"));
    await expect(failingCount).rejects.toThrow("transient indexeddb error");
    await expect(followingList).resolves.toHaveLength(1);
  });

  it("setSecretでシークレット館ON化時にmetadataFetchEnabled=0へ連動更新し、OFF復帰・Tombstone保持・透過正規化・破損検出が正しく動作すること (AC-ST-14)", async () => {
    let clock = 1000;
    const repo = new DexieDriveSyncRootsRepository(db, {
      now: () => clock,
    });

    // 1. 新規登録時は既定 isSecret: 0、明示指定 isSecret: 1 / 0 も反映
    const normalRoot = await repo.upsertRoot({
      folderId: "root-normal",
      folderName: "通常館",
    });
    expect(normalRoot.isSecret).toBe(0);
    expect(normalRoot.metadataFetchEnabled).toBe(1);

    clock = 1500;
    const explicitSecretRoot = await repo.upsertRoot({
      folderId: "root-secret-init",
      folderName: "初期シークレット館",
      isSecret: 1,
    });
    expect(explicitSecretRoot.isSecret).toBe(1);

    // 2. setSecret(true) で isSecret=1 かつ metadataFetchEnabled=0 へ自動連動、updatedAt 更新
    clock = 2000;
    const turnedOn = await repo.setSecret(" root-normal ", true);
    expect(turnedOn).toEqual({
      folderId: "root-normal",
      folderName: "通常館",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 1000,
      updatedAt: 2000,
      deletedAt: null,
    });

    // 3. シークレット ON のまま手動で書誌連携を ON へ戻せること
    clock = 2500;
    const reEnabledMeta = await repo.setMetadataFetchEnabled(
      "root-normal",
      true,
    );
    expect(reEnabledMeta).toMatchObject({
      isSecret: 1,
      metadataFetchEnabled: 1,
      updatedAt: 2500,
    });

    // 4. setSecret(false) へ戻す際は metadataFetchEnabled を変更しないこと
    clock = 3000;
    const turnedOff = await repo.setSecret("root-normal", false);
    expect(turnedOff).toMatchObject({
      isSecret: 0,
      metadataFetchEnabled: 1,
      updatedAt: 3000,
    });

    // metadataFetchEnabled=0 の状態で OFF に戻しても 0 のまま維持されること
    clock = 3200;
    await repo.setSecret("root-normal", true);
    clock = 3400;
    const turnedOffKeepZero = await repo.setSecret("root-normal", false);
    expect(turnedOffKeepZero).toMatchObject({
      isSecret: 0,
      metadataFetchEnabled: 0,
      updatedAt: 3400,
    });

    // 5. 未存在・空文字・論理削除済み（Tombstone）は null を返すこと
    expect(await repo.setSecret("missing-folder", true)).toBeNull();
    expect(await repo.setSecret("   ", true)).toBeNull();

    clock = 4000;
    await repo.removeRoot("root-secret-init");
    expect(await repo.setSecret("root-secret-init", false)).toBeNull();

    // 6. Tombstone 済みシークレット館を upsertRoot で再登録すると既存の isSecret: 1 が保持されること
    clock = 4500;
    const revivedSecret = await repo.upsertRoot({
      folderId: "root-secret-init",
      folderName: "再登録シークレット館",
    });
    expect(revivedSecret.isSecret).toBe(1);
    expect(revivedSecret.deletedAt).toBeNull();

    // 7. version(4) 既存レコード（isSecret: undefined）は読み取り時に透過正規化で 0 になること
    const legacyRecord = {
      folderId: "legacy-v4",
      folderName: "旧バージョン館",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      addedAt: 500,
      updatedAt: 500,
      deletedAt: null,
    } as unknown as DriveSyncRootRecord;
    expect(normalizeDriveSyncRootRecordOnRead(legacyRecord)).toEqual({
      ...legacyRecord,
      isSecret: 0,
    });

    // 8. 不正な isSecret 値は破損レコードとして null 扱い＆削除されること
    const corruptRecord: DriveSyncRootRecord = {
      folderId: "bad-secret",
      folderName: "破損館",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 2 as 0 | 1,
      addedAt: 600,
      updatedAt: 600,
      deletedAt: null,
    };
    expect(normalizeDriveSyncRootRecordOnRead(corruptRecord)).toBeNull();
    await db.driveSyncRoots.put(corruptRecord);
    expect(await repo.setSecret("bad-secret", true)).toBeNull();
    expect(await db.driveSyncRoots.get("bad-secret")).toBeUndefined();
  });

  it("破損ルートフォルダの削除・スキップ時にstorageスコープへ非機密の警告ログを記録すること", async () => {
    const logger = createDiagnosticLogger(20);
    const repo = new DexieDriveSyncRootsRepository(db, { logger });

    const corruptForList: DriveSyncRootRecord = {
      folderId: "secret-folder-id-1",
      folderName: "極秘フォルダ名A",
      displayName: "極秘館名A",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 9 as 0 | 1,
      metadataFetchEnabled: 1,
      isSecret: 1,
      addedAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };
    const corruptForFind: DriveSyncRootRecord = {
      ...corruptForList,
      folderId: "secret-folder-id-2",
      folderName: "極秘フォルダ名B",
    };
    const corruptForUpsert: DriveSyncRootRecord = {
      ...corruptForList,
      folderId: "secret-folder-id-3",
      folderName: "極秘フォルダ名C",
    };

    await db.driveSyncRoots.bulkPut([corruptForList, corruptForFind]);
    expect(await repo.setEnabled("secret-folder-id-2", false)).toBeNull();
    expect(await repo.listActive()).toEqual([]);

    await db.driveSyncRoots.put(corruptForUpsert);
    await repo.upsertRoot({
      folderId: "secret-folder-id-3",
      folderName: "再登録フォルダ",
    });

    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=driveSyncRoots, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=driveSyncRoots, count=1, reason=invalid-record, action=deleted)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=driveSyncRoots, count=1, reason=invalid-record, action=skipped)",
      }),
    ]);
    const report = logger.formatReport();
    expect(report).not.toContain("secret-folder-id");
    expect(report).not.toContain("極秘フォルダ名");
    expect(report).not.toContain("極秘館名");
  });
});
