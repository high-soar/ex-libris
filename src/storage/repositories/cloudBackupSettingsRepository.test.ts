import { beforeEach, describe, expect, it } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, resetTestDb } from "../db";
import {
  CLOUD_BACKUP_SETTINGS_META_KEY,
  DEFAULT_CLOUD_BACKUP_SETTINGS,
  DexieCloudBackupSettingsRepository,
} from "./cloudBackupSettingsRepository";

const VALID_HASH = "a".repeat(64);
const VALID_COUNTS = {
  roots: 1,
  series: 2,
  volumes: 3,
  progress: 4,
  collections: 5,
  seriesCollections: 6,
  bookmarks: 7,
};

describe("DexieCloudBackupSettingsRepository", () => {
  const testDb = new ExLibrisDatabase("ExLibrisCloudBackupSettingsTestDB");

  beforeEach(async () => {
    await resetTestDb(testDb);
  });

  it("未保存時に既定値を返し、FIFO直列でトグルおよび成功サマリを更新できること (AC-BK-09)", async () => {
    const repo = new DexieCloudBackupSettingsRepository(testDb);
    expect(await repo.getSettings()).toEqual(DEFAULT_CLOUD_BACKUP_SETTINGS);

    const [afterAuto, afterSecret, afterSuccess] = await Promise.all([
      repo.setAutoBackupEnabled(false),
      repo.setIncludeSecretWings(false),
      repo.recordBackupSuccess({
        lastSuccessAt: 1766200000000,
        lastSuccessKind: "manual",
        lastSuccessByteSize: 1234,
        lastSuccessContentHash: VALID_HASH,
        lastSuccessCounts: VALID_COUNTS,
      }),
    ]);

    expect(afterAuto.autoBackupEnabled).toBe(false);
    expect(afterSecret.includeSecretWings).toBe(false);
    expect(afterSuccess).toEqual({
      autoBackupEnabled: false,
      includeSecretWings: false,
      coverBackupEnabled: true,
      lastSuccessAt: 1766200000000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 1234,
      lastSuccessContentHash: VALID_HASH,
      lastSuccessCounts: VALID_COUNTS,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });

    const reloaded = await repo.getSettings();
    expect(reloaded).toEqual(afterSuccess);
    expect(reloaded.lastSuccessCounts).not.toBe(VALID_COUNTS);
  });

  it("破損JSONや不正スキーマ時にlogStorageCorruptionを記録してキーを削除し既定値へフォールバックすること (AC-BK-09)", async () => {
    const logger = createDiagnosticLogger(50);
    const repo = new DexieCloudBackupSettingsRepository(testDb, { logger });

    const invalidPayloads: readonly {
      value: string;
      expectedReason: string;
    }[] = [
      { value: "{broken", expectedReason: "invalid-json" },
      { value: "[]", expectedReason: "invalid-schema" },
      {
        value: JSON.stringify({
          version: 2,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: "yes",
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: -1,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: "other",
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: 1.5,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: "bad-hash",
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: { roots: 1 },
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: "not-object",
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          includeSecretWings: true,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: '{"__proto__":{"x":1}}',
        expectedReason: "invalid-schema",
      },
      {
        value:
          '{"version":1,"autoBackupEnabled":true,"includeSecretWings":true,"lastSuccessAt":null,"lastSuccessKind":null,"lastSuccessByteSize":null,"lastSuccessContentHash":null,"lastSuccessCounts":null,"__proto__":{"polluted":1}}',
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: "yes",
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupAt: -10,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupCount: 1.5,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupBytes: -1,
        }),
        expectedReason: "invalid-schema",
      },
    ];

    for (const item of invalidPayloads) {
      logger.clear();
      await testDb.syncMeta.put({
        key: CLOUD_BACKUP_SETTINGS_META_KEY,
        value: item.value,
      });
      expect(await repo.getSettings()).toEqual(DEFAULT_CLOUD_BACKUP_SETTINGS);
      expect(await testDb.syncMeta.get(CLOUD_BACKUP_SETTINGS_META_KEY)).toBe(
        undefined,
      );
      const warns = logger.getEntries().filter((e) => e.level === "warn");
      expect(warns).toHaveLength(1);
      expect(warns[0]?.scope).toBe("storage");
      expect(warns[0]?.message).toContain(`reason=${item.expectedReason}`);
      expect(warns[0]?.message).toContain("action=deleted");
    }
  });

  it("clearLastBackupSuccessがトグル設定とversion:1互換構造を保ったままlastSuccess*のみをnull化し、既にnullなら不要な書込を行わないこと (AC-BK-09, R1-03)", async () => {
    const repo = new DexieCloudBackupSettingsRepository(testDb);

    // 未保存（全項目 null）のときは syncMeta へ不要な行を作成しない
    const unchanged = await repo.clearLastBackupSuccess();
    expect(unchanged).toEqual(DEFAULT_CLOUD_BACKUP_SETTINGS);
    expect(await testDb.syncMeta.get(CLOUD_BACKUP_SETTINGS_META_KEY)).toBe(
      undefined,
    );

    await repo.setAutoBackupEnabled(false);
    await repo.setIncludeSecretWings(false);
    await repo.recordBackupSuccess({
      lastSuccessAt: 1766200000000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 1234,
      lastSuccessContentHash: VALID_HASH,
      lastSuccessCounts: VALID_COUNTS,
    });

    const cleared = await repo.clearLastBackupSuccess();
    expect(cleared).toEqual({
      autoBackupEnabled: false,
      includeSecretWings: false,
      coverBackupEnabled: true,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });

    const raw = await testDb.syncMeta.get(CLOUD_BACKUP_SETTINGS_META_KEY);
    expect(raw).toBeDefined();
    expect(JSON.parse(raw!.value)).toEqual({
      version: 1,
      autoBackupEnabled: false,
      includeSecretWings: false,
      coverBackupEnabled: true,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });
  });

  it("既存v0.7レコードのcoverBackupEnabled/lastCoverBackup*欠落を破損削除せず既定値へ透過正規化し、表紙トグル・成功サマリ・クリアをFIFO直列更新できること (AC-BK-09)", async () => {
    const logger = createDiagnosticLogger(20);
    const repo = new DexieCloudBackupSettingsRepository(testDb, { logger });

    // v0.7 形式（coverBackupEnabled / lastCoverBackup* 未定義）
    await testDb.syncMeta.put({
      key: CLOUD_BACKUP_SETTINGS_META_KEY,
      value: JSON.stringify({
        version: 1,
        autoBackupEnabled: false,
        includeSecretWings: false,
        lastSuccessAt: 5_000,
        lastSuccessKind: "auto",
        lastSuccessByteSize: 512,
        lastSuccessContentHash: VALID_HASH,
        lastSuccessCounts: VALID_COUNTS,
      }),
    });

    const migrated = await repo.getSettings();
    expect(migrated).toEqual({
      autoBackupEnabled: false,
      includeSecretWings: false,
      coverBackupEnabled: true,
      lastSuccessAt: 5_000,
      lastSuccessKind: "auto",
      lastSuccessByteSize: 512,
      lastSuccessContentHash: VALID_HASH,
      lastSuccessCounts: VALID_COUNTS,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });
    expect(logger.getEntries()).toHaveLength(0);
    expect(
      await testDb.syncMeta.get(CLOUD_BACKUP_SETTINGS_META_KEY),
    ).toBeDefined();

    // 表紙サマリが既に null の場合は不要書込しないこと
    const untouched = await repo.clearLastCoverBackupSuccess();
    expect(untouched.lastCoverBackupAt).toBeNull();

    // FIFO 直列で coverBackupEnabled と lastCoverBackup* を更新し再読込できること
    const [afterToggle, afterCoverSuccess] = await Promise.all([
      repo.setCoverBackupEnabled(false),
      repo.recordCoverBackupSuccess({
        lastCoverBackupAt: 9_000,
        lastCoverBackupCount: 250,
        lastCoverBackupBytes: 4_500_000,
      }),
    ]);
    expect(afterToggle.coverBackupEnabled).toBe(false);
    expect(afterCoverSuccess).toEqual({
      ...migrated,
      coverBackupEnabled: false,
      lastCoverBackupAt: 9_000,
      lastCoverBackupCount: 250,
      lastCoverBackupBytes: 4_500_000,
    });
    expect(await repo.getSettings()).toEqual(afterCoverSuccess);

    // clearLastCoverBackupSuccess はメタ lastSuccess* とトグルを保持し lastCoverBackup* のみ null 化
    const afterClearCover = await repo.clearLastCoverBackupSuccess();
    expect(afterClearCover).toEqual({
      ...migrated,
      coverBackupEnabled: false,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });
  });
});
