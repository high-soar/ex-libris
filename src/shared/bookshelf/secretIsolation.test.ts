import { describe, expect, it } from "vitest";
import type {
  CollectionRecord,
  DriveSyncRootRecord,
  VolumeRecord,
} from "../../storage/types";
import { serializeSmartFilterJson } from "./collectionFilterCodec";
import {
  filterCollectionsForVisibility,
  hasAnySecretRoot,
  hasEnabledSecretRoot,
  isSeriesSecretOnly,
  resolveVisibleRootIds,
  resolveVisibleRoots,
} from "./secretIsolation";

function makeRoot(
  overrides: Partial<DriveSyncRootRecord> & { folderId: string },
): DriveSyncRootRecord {
  return {
    folderName: overrides.folderId,
    displayName: null,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

function makeCollection(
  overrides: Partial<CollectionRecord> & { id: string; name: string },
): CollectionRecord {
  return {
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

function makeVolume(
  overrides: Partial<VolumeRecord> & { id: string; rootFolderId: string },
): VolumeRecord {
  return {
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第1巻",
    rawFileName: "vol1.zip",
    driveFileId: `drive-${overrides.id}`,
    parentFolderId: null,
    fileSize: 1024,
    md5Checksum: null,
    driveModifiedTime: 1000,
    coverBlob: null,
    coverStatus: "ready",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe("secretIsolation", () => {
  const normalEnabled = makeRoot({
    folderId: "root-normal",
    enabled: 1,
    isSecret: 0,
  });
  const normalDisabled = makeRoot({
    folderId: "root-normal-disabled",
    enabled: 0,
    isSecret: 0,
  });
  const secretEnabled = makeRoot({
    folderId: "root-secret",
    enabled: 1,
    isSecret: 1,
  });
  const secretDisabled = makeRoot({
    folderId: "root-secret-disabled",
    enabled: 0,
    isSecret: 1,
  });

  const allRoots = [
    normalEnabled,
    normalDisabled,
    secretEnabled,
    secretDisabled,
  ];

  it("resolveVisibleRoots / resolveVisibleRootIds が表示ON/OFFおよびenabled状態に応じて可視ルートを返すこと (AC-BS-38, AC-BS-39)", () => {
    expect(resolveVisibleRoots(allRoots, false).map((r) => r.folderId)).toEqual(
      ["root-normal"],
    );
    expect(resolveVisibleRoots(allRoots, true).map((r) => r.folderId)).toEqual([
      "root-normal",
      "root-secret",
    ]);

    expect(Array.from(resolveVisibleRootIds(allRoots, false))).toEqual([
      "root-normal",
    ]);
    expect(Array.from(resolveVisibleRootIds(allRoots, true))).toEqual([
      "root-normal",
      "root-secret",
    ]);
  });

  it("hasEnabledSecretRoot / hasAnySecretRoot がシークレット館の有無を正確に判定すること (AC-BS-39, AC-ST-14)", () => {
    expect(hasEnabledSecretRoot([])).toBe(false);
    expect(hasEnabledSecretRoot([normalEnabled, secretDisabled])).toBe(false);
    expect(hasEnabledSecretRoot([normalEnabled, secretEnabled])).toBe(true);

    expect(hasAnySecretRoot([])).toBe(false);
    expect(hasAnySecretRoot([normalEnabled, normalDisabled])).toBe(false);
    expect(hasAnySecretRoot([normalEnabled, secretDisabled])).toBe(true);
    expect(hasAnySecretRoot([normalEnabled, secretEnabled])).toBe(true);
  });

  it("filterCollectionsForVisibility が表示OFF時にシークレット専用スマート棚・手動棚のみを除外し、表示ON時は全件返すこと (AC-BS-38)", () => {
    const smartAll = makeCollection({
      id: "col-smart-all",
      name: "未読すべて",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        query: "",
        rootFolderId: null,
        readStatus: "unread",
        tags: [],
      }),
    });
    const smartNormal = makeCollection({
      id: "col-smart-normal",
      name: "通常館のみ",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        query: "",
        rootFolderId: "root-normal",
        readStatus: "all",
        tags: [],
      }),
    });
    const smartSecret = makeCollection({
      id: "col-smart-secret",
      name: "シークレット館固定",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        query: "",
        rootFolderId: "root-secret",
        readStatus: "all",
        tags: [],
      }),
    });
    const smartBroken = makeCollection({
      id: "col-smart-broken",
      name: "破損スマート棚",
      kind: "smart",
      smartFilterJson: "{invalid-json",
    });
    const manualEmpty = makeCollection({
      id: "col-manual-empty",
      name: "空の新規棚",
      kind: "manual",
    });
    const manualNoEntry = makeCollection({
      id: "col-manual-no-entry",
      name: "マップ未登録の手動棚",
      kind: "manual",
    });
    const manualSecretOnly = makeCollection({
      id: "col-manual-secret-only",
      name: "シークレット専用手動棚",
      kind: "manual",
    });
    const manualMixed = makeCollection({
      id: "col-manual-mixed",
      name: "通常＋シークレット混在棚",
      kind: "manual",
    });
    const manualNormalHidden = makeCollection({
      id: "col-manual-normal-hidden",
      name: "無効通常館・全巻ゴミ箱化手動棚",
      kind: "manual",
    });

    const collections = [
      smartAll,
      smartNormal,
      smartSecret,
      smartBroken,
      manualEmpty,
      manualNoEntry,
      manualSecretOnly,
      manualMixed,
      manualNormalHidden,
    ];

    const membershipMap = new Map<string, ReadonlySet<string>>([
      ["col-manual-empty", new Set()],
      ["col-manual-secret-only", new Set(["series-secret-1"])],
      ["col-manual-mixed", new Set(["series-secret-1", "series-normal-1"])],
      ["col-manual-normal-hidden", new Set(["series-normal-disabled"])],
    ]);

    const secretRootIds = new Set(["root-secret"]);
    const secretSeriesIds = new Set(["series-secret-1"]);
    const visibleSeriesIds = new Set(["series-normal-1"]);

    // 表示 ON 時は全コレクションをそのまま返す
    expect(
      filterCollectionsForVisibility({
        collections,
        membershipMap,
        secretRootIds,
        secretSeriesIds,
        visibleSeriesIds,
        isSecretVisible: true,
      }).map((c) => c.id),
    ).toEqual(collections.map((c) => c.id));

    // シークレット館が存在しない（secretRootIds が空）ときは表示 OFF でも全件即返却する (R1-06)
    expect(
      filterCollectionsForVisibility({
        collections,
        membershipMap,
        secretRootIds: new Set(),
        secretSeriesIds: new Set(),
        visibleSeriesIds,
        isSecretVisible: false,
      }).map((c) => c.id),
    ).toEqual(collections.map((c) => c.id));

    // 表示 OFF 時は smartSecret と manualSecretOnly のみ除外され、通常館一時無効化/ゴミ箱化の通常手動棚は保持される (R1-06)
    expect(
      filterCollectionsForVisibility({
        collections,
        membershipMap,
        secretRootIds,
        secretSeriesIds,
        visibleSeriesIds,
        isSecretVisible: false,
      }).map((c) => c.id),
    ).toEqual([
      "col-smart-all",
      "col-smart-normal",
      "col-smart-broken",
      "col-manual-empty",
      "col-manual-no-entry",
      "col-manual-mixed",
      "col-manual-normal-hidden",
    ]);
  });

  it("isSeriesSecretOnly が有効ルートかつ非ゴミ箱巻をもとにシークレット専用シリーズを判定すること (AC-BS-38)", () => {
    // シークレット館所属の有効巻のみ -> true
    expect(
      isSeriesSecretOnly(
        [makeVolume({ id: "v1", rootFolderId: "root-secret" })],
        allRoots,
      ),
    ).toBe(true);

    // 通常館とシークレット館の両方に所属 -> false
    expect(
      isSeriesSecretOnly(
        [
          makeVolume({ id: "v1", rootFolderId: "root-secret" }),
          makeVolume({ id: "v2", rootFolderId: "root-normal" }),
        ],
        allRoots,
      ),
    ).toBe(false);

    // 通常館のみ -> false
    expect(
      isSeriesSecretOnly(
        [makeVolume({ id: "v1", rootFolderId: "root-normal" })],
        allRoots,
      ),
    ).toBe(false);

    // ゴミ箱巻や無効シークレット館・未登録ルートの巻は除外されるため false
    expect(
      isSeriesSecretOnly(
        [
          makeVolume({ id: "v1", rootFolderId: "root-secret", isTrashed: 1 }),
          makeVolume({ id: "v2", rootFolderId: "root-secret-disabled" }),
          makeVolume({ id: "v3", rootFolderId: "unknown-root" }),
        ],
        allRoots,
      ),
    ).toBe(false);

    // 巻が 0 冊 -> false
    expect(isSeriesSecretOnly([], allRoots)).toBe(false);
  });
});
