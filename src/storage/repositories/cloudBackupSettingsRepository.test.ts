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
      lastSuccessAt: 1766200000000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 1234,
      lastSuccessContentHash: VALID_HASH,
      lastSuccessCounts: VALID_COUNTS,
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
    const repoWithClear = repo as unknown as {
      clearLastBackupSuccess: () => Promise<
        Awaited<ReturnType<typeof repo.getSettings>>
      >;
    };

    // 未保存（全項目 null）のときは syncMeta へ不要な行を作成しない
    const unchanged = await repoWithClear.clearLastBackupSuccess();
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

    const cleared = await repoWithClear.clearLastBackupSuccess();
    expect(cleared).toEqual({
      autoBackupEnabled: false,
      includeSecretWings: false,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
    });

    const raw = await testDb.syncMeta.get(CLOUD_BACKUP_SETTINGS_META_KEY);
    expect(raw).toBeDefined();
    expect(JSON.parse(raw!.value)).toEqual({
      version: 1,
      autoBackupEnabled: false,
      includeSecretWings: false,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
    });
  });
});
