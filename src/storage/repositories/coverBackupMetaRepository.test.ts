import { beforeEach, describe, expect, it } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, resetTestDb } from "../db";
import {
  COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
  DexieCoverBackupMetaRepository,
  type LocalCoverBucketManifestCache,
  PENDING_COVER_RESTORE_META_KEY,
} from "./coverBackupMetaRepository";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function makeBucketCache(
  overrides: Partial<LocalCoverBucketManifestCache> = {},
): LocalCoverBucketManifestCache {
  return {
    manifestFileId: "cm-file-1",
    updatedAt: 1_000,
    packs: [
      {
        packId: "pack-1",
        fileId: "cp-file-1",
        tier: "rep",
        byteSize: 65_536,
        totalEntryCount: 1,
        sha256: HASH_A,
        createdAt: 900,
      },
    ],
    entries: [
      {
        coverKey: "drive-1|md5:abc|auto|0",
        packId: "pack-1",
        byteSize: 20_000,
        sha256: HASH_B,
      },
    ],
    ...overrides,
  };
}

describe("DexieCoverBackupMetaRepository", () => {
  const testDb = new ExLibrisDatabase("ExLibrisCoverBackupMetaTestDB");

  beforeEach(async () => {
    await resetTestDb(testDb);
  });

  it("coverBackupLocalManifestJsonのFIFO直列読み書き・バケット単位更新・アカウント切替隔離・防御コピーを行えること (AC-BK-22)", async () => {
    const repo = new DexieCoverBackupMetaRepository(testDb);
    expect(await repo.getLocalManifestCache()).toBeNull();

    const b0 = makeBucketCache({ manifestFileId: "cm-b0-1", updatedAt: 1_000 });
    const b1 = makeBucketCache({ manifestFileId: "cm-b1-1", updatedAt: 2_000 });

    const [afterB0, afterB1] = await Promise.all([
      repo.setBucketManifestCache("alice@example.com", "b0", b0),
      repo.setBucketManifestCache("alice@example.com", "b1", b1),
    ]);
    expect(afterB0?.accountKey).toBe("alice@example.com");
    expect(afterB0?.buckets.b0?.manifestFileId).toBe("cm-b0-1");
    expect(afterB0?.buckets.b1).toBeUndefined();

    expect(afterB1?.accountKey).toBe("alice@example.com");
    expect(afterB1?.buckets.b0?.manifestFileId).toBe("cm-b0-1");
    expect(afterB1?.buckets.b1?.manifestFileId).toBe("cm-b1-1");

    // b1 のみ null で削除しても b0 は維持されること
    const afterRemoveB1 = await repo.setBucketManifestCache(
      "alice@example.com",
      "b1",
      null,
    );
    expect(afterRemoveB1?.buckets.b0?.manifestFileId).toBe("cm-b0-1");
    expect(afterRemoveB1?.buckets.b1).toBeUndefined();

    // 最後の b0 も null にすると syncMeta キー自体が削除され null を返すこと
    expect(
      await repo.setBucketManifestCache("alice@example.com", "b0", null),
    ).toBeNull();
    expect(
      await testDb.syncMeta.get(COVER_BACKUP_LOCAL_MANIFEST_META_KEY),
    ).toBeUndefined();

    // 別アカウント切替時は旧アカウントの他バケットを持ち越さないこと
    await repo.saveLocalManifestCache({
      accountKey: "alice@example.com",
      buckets: { b0, b1 },
    });
    const bobCache = await repo.setBucketManifestCache(
      "bob@example.com",
      "b0",
      makeBucketCache({ manifestFileId: "cm-bob-b0" }),
    );
    expect(bobCache?.accountKey).toBe("bob@example.com");
    expect(bobCache?.buckets.b0?.manifestFileId).toBe("cm-bob-b0");
    expect(bobCache?.buckets.b1).toBeUndefined();

    // saveLocalManifestCache の防御コピーと clearLocalManifestCache
    const reloaded = await repo.getLocalManifestCache();
    expect(reloaded).toEqual(bobCache);
    expect(reloaded?.buckets.b0).not.toBe(bobCache?.buckets.b0);
    await repo.clearLocalManifestCache();
    expect(await repo.getLocalManifestCache()).toBeNull();
  });

  it("pendingCoverRestoreJsonのFIFO直列読み書き・削除およびclearAllForAccountChangeによる一括クリアを行えること (AC-BK-22)", async () => {
    const repo = new DexieCoverBackupMetaRepository(testDb);
    expect(await repo.getPendingCoverRestore()).toBeNull();

    const saved = await repo.savePendingCoverRestore({
      includeSecretBucket: true,
      requestedAt: 10_000,
      source: "meta-restore",
    });
    expect(saved).toEqual({
      includeSecretBucket: true,
      requestedAt: 10_000,
      source: "meta-restore",
    });
    expect(await repo.getPendingCoverRestore()).toEqual(saved);

    const updated = await repo.savePendingCoverRestore({
      includeSecretBucket: false,
      requestedAt: 20_000,
      source: "manual",
    });
    expect(updated).toEqual({
      includeSecretBucket: false,
      requestedAt: 20_000,
      source: "manual",
    });

    await repo.clearPendingCoverRestore();
    expect(await repo.getPendingCoverRestore()).toBeNull();

    // 両キー保存後に clearAllForAccountChange で単一トランザクション一括削除されること
    await repo.saveLocalManifestCache({
      accountKey: "alice@example.com",
      buckets: { b0: makeBucketCache() },
    });
    await repo.savePendingCoverRestore({
      includeSecretBucket: true,
      requestedAt: 30_000,
      source: "meta-restore",
    });
    await repo.clearAllForAccountChange();
    expect(await repo.getLocalManifestCache()).toBeNull();
    expect(await repo.getPendingCoverRestore()).toBeNull();
    expect(
      await testDb.syncMeta.get(COVER_BACKUP_LOCAL_MANIFEST_META_KEY),
    ).toBeUndefined();
    expect(
      await testDb.syncMeta.get(PENDING_COVER_RESTORE_META_KEY),
    ).toBeUndefined();
  });

  it("破損JSON・Prototype Pollution禁止キー・不正スキーマ時に非機密logStorageCorruptionを記録してキー削除＋nullフォールバックすること (AC-BK-10, AC-BK-22)", async () => {
    const logger = createDiagnosticLogger(100);
    const repo = new DexieCoverBackupMetaRepository(testDb, { logger });

    const invalidManifestPayloads: readonly {
      readonly value: string;
      readonly expectedReason: string;
    }[] = [
      { value: "{broken", expectedReason: "invalid-json" },
      { value: "[]", expectedReason: "invalid-schema" },
      {
        value:
          '{"version":1,"accountKey":"secret-user@example.com","__proto__":{"x":1},"buckets":{}}',
        expectedReason: "invalid-schema",
      },
      {
        value:
          '{"version":1,"accountKey":null,"constructor":{"x":1},"buckets":{}}',
        expectedReason: "invalid-schema",
      },
      {
        value:
          '{"version":1,"accountKey":null,"prototype":{"x":1},"buckets":{}}',
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({ version: 2, accountKey: null, buckets: {} }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({ version: 1, accountKey: "   ", buckets: {} }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: "not-object",
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: { secretBucket: makeBucketCache() },
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({ version: 1, accountKey: null }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: { b0: { updatedAt: 1_000, packs: [], entries: [] } },
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: { b0: null },
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: {
            b0: { ...makeBucketCache(), manifestFileId: "" },
          },
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: {
            b0: { ...makeBucketCache(), updatedAt: -1 },
          },
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          accountKey: null,
          buckets: {
            b0: {
              ...makeBucketCache(),
              entries: [
                {
                  coverKey: "secret-drive-id|md5:x|auto|0",
                  packId: "unknown-pack",
                  byteSize: 100,
                  sha256: HASH_B,
                },
              ],
            },
          },
        }),
        expectedReason: "invalid-schema",
      },
    ];

    for (const item of invalidManifestPayloads) {
      logger.clear();
      await testDb.syncMeta.put({
        key: COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
        value: item.value,
      });
      expect(await repo.getLocalManifestCache()).toBeNull();
      expect(
        await testDb.syncMeta.get(COVER_BACKUP_LOCAL_MANIFEST_META_KEY),
      ).toBeUndefined();
      const warns = logger.getEntries().filter((e) => e.level === "warn");
      expect(warns).toHaveLength(1);
      expect(warns[0]?.scope).toBe("storage");
      expect(warns[0]?.message).toContain(`reason=${item.expectedReason}`);
      expect(warns[0]?.message).toContain("action=deleted");
      expect(JSON.stringify(warns)).not.toContain("secret-user");
      expect(JSON.stringify(warns)).not.toContain("secret-drive-id");
    }

    const invalidPendingPayloads: readonly {
      readonly value: string;
      readonly expectedReason: string;
    }[] = [
      { value: "{broken", expectedReason: "invalid-json" },
      { value: "null", expectedReason: "invalid-schema" },
      {
        value:
          '{"version":1,"includeSecretBucket":true,"requestedAt":1,"source":"manual","__proto__":{"p":1}}',
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          includeSecretBucket: true,
          requestedAt: 1,
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 2,
          includeSecretBucket: true,
          requestedAt: 1,
          source: "manual",
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          includeSecretBucket: "yes",
          requestedAt: 1,
          source: "manual",
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          includeSecretBucket: true,
          requestedAt: -5,
          source: "manual",
        }),
        expectedReason: "invalid-schema",
      },
      {
        value: JSON.stringify({
          version: 1,
          includeSecretBucket: true,
          requestedAt: 100,
          source: "unknown-source",
        }),
        expectedReason: "invalid-schema",
      },
    ];

    for (const item of invalidPendingPayloads) {
      logger.clear();
      await testDb.syncMeta.put({
        key: PENDING_COVER_RESTORE_META_KEY,
        value: item.value,
      });
      expect(await repo.getPendingCoverRestore()).toBeNull();
      expect(
        await testDb.syncMeta.get(PENDING_COVER_RESTORE_META_KEY),
      ).toBeUndefined();
      const warns = logger.getEntries().filter((e) => e.level === "warn");
      expect(warns).toHaveLength(1);
      expect(warns[0]?.scope).toBe("storage");
      expect(warns[0]?.message).toContain(`reason=${item.expectedReason}`);
      expect(warns[0]?.message).toContain("action=deleted");
    }
  });
});
