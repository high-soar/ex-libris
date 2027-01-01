import type { Meta, StoryObj } from "@storybook/react";
import { ServiceProvider } from "../../app/ServiceProvider";
import type {
  DiagnosticEntry,
  DiagnosticLogger,
} from "../../diagnostics/types";
import { NoopCoverExtractionScheduler } from "../../engine/cover/CoverExtractionSchedulerCore";
import { NoopMetadataEnrichmentScheduler } from "../../providers/metadata/MetadataEnrichmentSchedulerCore";
import { NoopCloudBackupScheduler } from "../../providers/sync/CloudBackupSchedulerCore";
import { NoopCoverBackupScheduler } from "../../providers/sync/CoverBackupSchedulerCore";
import { RouterProvider } from "../../shared/router/RouterProvider";
import { APP_NAME, APP_VERSION } from "../../shared/constants/app";
import { DEFAULT_CUSTOM_TAP_GRID } from "../../shared/reader/tapZone";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import type { DriveSyncRootRecord } from "../../storage/types";
import { SettingsPage } from "./SettingsPage";

const STORY_COVER_SCHEDULER = new NoopCoverExtractionScheduler();
const STORY_METADATA_ENRICHMENT_SCHEDULER =
  new NoopMetadataEnrichmentScheduler();
const STORY_CLOUD_BACKUP_SCHEDULER = new NoopCloudBackupScheduler();
const STORY_COVER_BACKUP_SCHEDULER = new NoopCoverBackupScheduler();

const FIXED_REPORT_TIME = new Date("2026-11-23T00:05:00.000Z");

const FIXED_DIAGNOSTIC_ENTRIES: readonly DiagnosticEntry[] = [
  {
    id: 1,
    timestamp: "2026-11-23T00:00:00.000Z",
    level: "info",
    scope: "app",
    message: "ExLibris shell initialized",
  },
  {
    id: 2,
    timestamp: "2026-11-23T00:01:15.000Z",
    level: "warn",
    scope: "oauth",
    message: "一時的な通信障害のためGoogleセッション復元を保留しました",
    detail: "Authorization: Bearer [REDACTED]",
  },
  {
    id: 3,
    timestamp: "2026-11-23T00:02:30.000Z",
    level: "error",
    scope: "gdrive-folder",
    message: "フォルダ参照 API で 403 レート制限を検知しました",
    detail: "token=[REDACTED] | status=403",
  },
];

const SAMPLE_SYNC_ROOTS: readonly DriveSyncRootRecord[] = [
  {
    folderId: "1AbCdEfGhIjKlMnOpQrStUvWxYz",
    folderName: "自炊マンガ（完結）",
    displayName: "少年・青年マンガ館",
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
  },
  {
    folderId: "2ZyXwVuTsRqPoNmLkJiHgFeDcBa",
    folderName: "週刊誌・定期購読フォルダ",
    displayName: null,
    iconPreset: "novel",
    themePreset: "emerald",
    enabled: 0,
    metadataFetchEnabled: 0,
    isSecret: 0,
    addedAt: 1_730_000_100_000,
    updatedAt: 1_730_000_200_000,
    deletedAt: null,
  },
];

function createDeterministicStoryLogger(
  seedEntries: readonly DiagnosticEntry[],
): DiagnosticLogger {
  const entries = [...seedEntries];
  return {
    log: (level, scope, message, detail) => {
      const entry: DiagnosticEntry = {
        id: entries.length + 1,
        timestamp: FIXED_REPORT_TIME.toISOString(),
        level,
        scope,
        message,
        ...(detail !== undefined ? { detail } : {}),
      };
      entries.push(entry);
      return entry;
    },
    info: (scope, message, detail) => ({
      id: entries.length + 1,
      timestamp: FIXED_REPORT_TIME.toISOString(),
      level: "info",
      scope,
      message,
      ...(detail !== undefined ? { detail } : {}),
    }),
    warn: (scope, message, detail) => ({
      id: entries.length + 1,
      timestamp: FIXED_REPORT_TIME.toISOString(),
      level: "warn",
      scope,
      message,
      ...(detail !== undefined ? { detail } : {}),
    }),
    error: (scope, message, detail) => ({
      id: entries.length + 1,
      timestamp: FIXED_REPORT_TIME.toISOString(),
      level: "error",
      scope,
      message,
      ...(detail !== undefined ? { detail } : {}),
    }),
    getEntries: () => [...entries],
    clear: () => {
      entries.length = 0;
    },
    formatReport: (now = FIXED_REPORT_TIME) => {
      const header = [
        `# ${APP_NAME} Diagnostic Report`,
        `version: v${APP_VERSION}`,
        `generatedAt: ${now.toISOString()}`,
        `entries: ${entries.length}`,
      ];
      if (entries.length === 0) {
        return [...header, "(no diagnostic entries)"].join("\n");
      }
      const lines = entries.map((entry) => {
        const base = `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.scope}] ${entry.message}`;
        return entry.detail !== undefined ? `${base} | ${entry.detail}` : base;
      });
      return [...header, ...lines].join("\n");
    },
  };
}

const meta: Meta<typeof SettingsPage> = {
  title: "Settings/SettingsPage",
  component: SettingsPage,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <ServiceProvider
        coverExtractionScheduler={STORY_COVER_SCHEDULER}
        metadataEnrichmentScheduler={STORY_METADATA_ENRICHMENT_SCHEDULER}
        cloudBackupScheduler={STORY_CLOUD_BACKUP_SCHEDULER}
        coverBackupScheduler={STORY_COVER_BACKUP_SCHEDULER}
      >
        <RouterProvider initialPath="/settings">
          <Story />
        </RouterProvider>
      </ServiceProvider>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof SettingsPage>;

/** Google アカウント未連携・登録フォルダ0件の初期表示状態 */
export const Unlinked: Story = {
  name: "未連携（初期状態）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "unlinked",
        email: null,
      },
      syncRoots: [],
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** OAuth サインイン処理中で戻る操作がブロックされた状態 */
export const AuthProcessing: Story = {
  name: "認証処理中（戻るブロック）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "signing-in",
        email: null,
      },
      syncRoots: [],
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** Google アカウント連携済み・ルートフォルダ複数登録済み状態 */
export const ConnectedWithRoots: Story = {
  name: "連携済み（登録フォルダあり）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      syncState: {
        phase: "completed",
        lastSyncedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        lastResult: {
          mode: "incremental",
          scannedRoots: 1,
          upsertedVolumes: 12,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        },
      },
      coverExtractionState: {
        phase: "running",
        totalCount: 12,
        readyCount: 8,
        pendingCount: 3,
        errorCount: 1,
        activeVolumeId: "vol-9",
        pauseReasons: [],
      },
      metadataEnrichmentState: {
        phase: "idle",
        totalCount: 10,
        resolvedCount: 6,
        pendingCount: 1,
        notFoundCount: 2,
        lockedCount: 1,
        activeSeriesId: null,
        pauseReasons: [],
      },
      metadataSettingsState: {
        hasGoogleBooksApiKey: true,
        feedbackMessage: "Google Books API キーを端末ローカルに保存しました。",
      },
      storageDiagnosticsState: {
        phase: "ready",
        healthKind: "healthy",
        dbVersion: 5,
        persistence: "granted",
        usageBytes: 134_217_728,
        quotaBytes: 2_147_483_648,
        counts: {
          activeRootCount: 2,
          activeSeriesCount: 12,
          activeVolumeCount: 48,
          cachedCoverCount: 40,
          zipIndexCacheCount: 12,
        },
        errorCode: null,
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      cloudBackupState: {
        phase: "completed",
        lastSuccess: {
          at: Date.UTC(2026, 10, 25, 12, 30, 0),
          kind: "manual",
          byteSize: 49_152,
          counts: {
            roots: 2,
            series: 12,
            volumes: 48,
            progress: 36,
            collections: 4,
            seriesCollections: 15,
            bookmarks: 7,
          },
        },
        autoBackupEnabled: true,
        includeSecretWings: true,
        coverBackupEnabled: true,
        feedbackMessage: "手動バックアップを Google Drive に保存しました。",
      },
      coverBackupState: {
        snapshot: {
          ...INITIAL_COVER_BACKUP_SNAPSHOT,
          phase: "idle",
          syncedCoverCount: 40,
          syncedTotalBytes: 2_621_440,
          lastSuccessAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        },
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "copied",
    },
  },
};

/** Google Drive 同期実行中（ログアウト・ルート変更排他中、戻るボタンは非ブロック） */
export const Syncing: Story = {
  name: "Drive同期実行中（排他保護）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      syncState: {
        phase: "syncing",
        activeMode: "incremental",
        lastSyncedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** アプリ内 Drive フォルダ選択モーダルを展開している状態 */
export const FolderPickerOpen: Story = {
  name: "フォルダ選択モーダル展開",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      pickerState: {
        isOpen: true,
        breadcrumbs: [
          { id: "root", name: "マイドライブ" },
          { id: "mock-folder-comics", name: "Comics" },
        ],
        folders: [
          { id: "mock-folder-action", name: "アクション" },
          { id: "mock-folder-scifi", name: "SF" },
        ],
        nextPageToken: "next-page-token-2",
      },
    },
  },
};

/** 認証失敗および不正フォルダ URL/ID エラー表示状態 */
export const ErrorState: Story = {
  name: "エラー表示状態",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "unlinked",
        email: null,
        errorMessage:
          "Google アカウントとの通信に失敗しました。通信環境を確認して再試行してください。",
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      folderInput: "https://drive.google.com/drive/folders/root",
      syncRootsErrorMessage:
        "マイドライブ直下（root）や無効なフォルダ URL / ID は登録できません。",
      metadataSettingsState: {
        hasGoogleBooksApiKey: false,
        errorMessage: "Google Books API キーの保存に失敗しました。",
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "failed",
    },
  },
};

/** 登録済みルートフォルダの館設定インライン編集パネルを展開している状態 */
export const WingSettingsEditing: Story = {
  name: "館設定インライン編集中",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      editingWingFolderId: SAMPLE_SYNC_ROOTS[0].folderId,
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** シークレット館設定済みかつシークレット館の表示が ON の状態 */
export const WithSecretWingVisible: Story = {
  name: "シークレット館設定済み（表示ON）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: [
        SAMPLE_SYNC_ROOTS[0],
        {
          folderId: "3SecretWingFolderId999",
          folderName: "秘密の書庫フォルダ",
          displayName: "プライベート館",
          iconPreset: "archive",
          themePreset: "violet",
          enabled: 1,
          metadataFetchEnabled: 0,
          isSecret: 1,
          addedAt: 1_730_000_300_000,
          updatedAt: 1_730_000_400_000,
          deletedAt: null,
        },
      ],
      isSecretVisible: true,
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** リーダー既定設定にカスタマイズ値・保存完了メッセージが設定された決定論表示状態 */
export const ReaderDefaultSettingsConfigured: Story = {
  name: "リーダー既定設定カスタマイズ済み",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      readerDefaultSettingsState: {
        settings: {
          readingDirection: "ltr",
          spreadMode: "single",
          splitSpreadPages: true,
          autoCrop: true,
          shader: {
            sharpness: 0.35,
            whitePoint: 0.94,
            blackPoint: 0.04,
            gamma: 0.9,
          },
        },
        input: {
          tapPreset: "right-handed",
          customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
          volumeKeyPagingMode: "standard",
        },
        isSaving: false,
        feedbackMessage: "リーダー既定設定を保存しました。",
        errorMessage: null,
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** 再生成可能キャッシュ一括クリア確認モーダルを展開している状態 */
export const StorageCacheClearModalOpen: Story = {
  name: "キャッシュクリア確認モーダル展開",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      storageDiagnosticsState: {
        phase: "ready",
        healthKind: "healthy",
        dbVersion: 5,
        persistence: "denied",
        usageBytes: 67_108_864,
        quotaBytes: 1_073_741_824,
        counts: {
          activeRootCount: 2,
          activeSeriesCount: 12,
          activeVolumeCount: 48,
          cachedCoverCount: 40,
          zipIndexCacheCount: 12,
        },
        errorCode: null,
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        isCacheClearModalOpen: true,
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** ストレージ障害（スキーマ移行エラー）診断表示状態 */
export const StorageDatabaseError: Story = {
  name: "ストレージ障害（移行エラー診断）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: [],
      storageDiagnosticsState: {
        phase: "error",
        healthKind: "migration-error",
        dbVersion: 5,
        persistence: "denied",
        usageBytes: null,
        quotaBytes: null,
        counts: {
          activeRootCount: 0,
          activeSeriesCount: 0,
          activeVolumeCount: 0,
          cachedCoverCount: 0,
          zipIndexCacheCount: 0,
        },
        errorCode: "VersionError",
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

const STORY_RESTORE_BACKUP_LIST = [
  {
    fileId: "bk-story-manual-1",
    name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
    kind: "manual" as const,
    schemaVersion: 1,
    appVersion: "0.7.0",
    createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
    byteSize: 49_152,
    contentHash: "a".repeat(64),
    counts: {
      roots: 2,
      series: 12,
      volumes: 48,
      progress: 36,
      collections: 4,
      seriesCollections: 15,
      bookmarks: 7,
    },
  },
  {
    fileId: "bk-story-future-2",
    name: "ex-libris-backup-auto-1764077400000-b2c3d4e5.json.gz",
    kind: "auto" as const,
    schemaVersion: 2,
    appVersion: "1.0.0",
    createdAt: Date.UTC(2026, 10, 25, 13, 30, 0),
    byteSize: 32_768,
    contentHash: "b".repeat(64),
    counts: {
      roots: 2,
      series: 12,
      volumes: 48,
      progress: 36,
      collections: 4,
      seriesCollections: 15,
      bookmarks: 7,
    },
  },
];

/** 空DB・連携済みで上部復元ジャンプ案内とスナップショット一覧を表示している状態 */
export const CloudBackupRestoreJumpAndList: Story = {
  name: "空DB（上部復元案内・スナップショット一覧）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: [],
      storageDiagnosticsState: {
        phase: "ready",
        healthKind: "empty-while-linked",
        dbVersion: 5,
        persistence: "denied",
        usageBytes: 0,
        quotaBytes: 1_073_741_824,
        counts: {
          activeRootCount: 0,
          activeSeriesCount: 0,
          activeVolumeCount: 0,
          cachedCoverCount: 0,
          zipIndexCacheCount: 0,
        },
        errorCode: null,
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      cloudBackupState: {
        phase: "idle",
        lastSuccess: null,
        autoBackupEnabled: true,
        includeSecretWings: true,
        backupList: STORY_RESTORE_BACKUP_LIST,
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** クラウドバックアップ復元確認モーダルを展開している状態 */
export const CloudBackupRestoreModalOpen: Story = {
  name: "バックアップ復元確認モーダル展開",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      storageDiagnosticsState: {
        phase: "ready",
        healthKind: "healthy",
        dbVersion: 5,
        persistence: "denied",
        usageBytes: 67_108_864,
        quotaBytes: 1_073_741_824,
        counts: {
          activeRootCount: 2,
          activeSeriesCount: 12,
          activeVolumeCount: 48,
          cachedCoverCount: 40,
          zipIndexCacheCount: 12,
        },
        errorCode: null,
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      cloudBackupState: {
        phase: "idle",
        autoBackupEnabled: true,
        includeSecretWings: true,
        backupList: STORY_RESTORE_BACKUP_LIST,
        restoreTarget: STORY_RESTORE_BACKUP_LIST[0],
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** クラウドから表紙パックを段階復元している状態（非ブロッキング・CoverExtractionSectionクラウド復元中） */
export const CoverBackupRestoringAndSyncing: Story = {
  name: "表紙パック段階復元中（非ブロッキング継続）",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      coverExtractionState: {
        phase: "paused",
        totalCount: 48,
        readyCount: 16,
        pendingCount: 32,
        errorCount: 0,
        activeVolumeId: null,
        pauseReasons: ["cover-restore"],
      },
      storageDiagnosticsState: {
        phase: "ready",
        healthKind: "healthy",
        dbVersion: 5,
        persistence: "granted",
        usageBytes: 67_108_864,
        quotaBytes: 2_147_483_648,
        counts: {
          activeRootCount: 2,
          activeSeriesCount: 12,
          activeVolumeCount: 48,
          cachedCoverCount: 16,
          zipIndexCacheCount: 12,
        },
        errorCode: null,
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      cloudBackupState: {
        phase: "idle",
        autoBackupEnabled: true,
        includeSecretWings: true,
        coverBackupEnabled: true,
      },
      coverBackupState: {
        snapshot: {
          ...INITIAL_COVER_BACKUP_SNAPSHOT,
          phase: "restoring",
          mode: "auto",
          processedCount: 16,
          totalCount: 48,
          pendingRestore: true,
        },
        feedbackMessage:
          "クラウドからの表紙復元を開始しました（本棚へ戻っても裏で継続します）。",
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};

/** クラウド表紙データ削除確認モーダルを展開している状態 */
export const CoverBackupDeleteModalOpen: Story = {
  name: "クラウド表紙削除確認モーダル展開",
  args: {
    logger: createDeterministicStoryLogger(FIXED_DIAGNOSTIC_ENTRIES),
    initialSnapshot: {
      authState: {
        status: "connected",
        email: "reader@example.com",
        hasAppDataScope: true,
      },
      syncRoots: SAMPLE_SYNC_ROOTS,
      storageDiagnosticsState: {
        phase: "ready",
        healthKind: "healthy",
        dbVersion: 5,
        persistence: "granted",
        usageBytes: 134_217_728,
        quotaBytes: 2_147_483_648,
        counts: {
          activeRootCount: 2,
          activeSeriesCount: 12,
          activeVolumeCount: 48,
          cachedCoverCount: 40,
          zipIndexCacheCount: 12,
        },
        errorCode: null,
        lastCheckedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      },
      cloudBackupState: {
        phase: "idle",
        autoBackupEnabled: true,
        includeSecretWings: true,
        coverBackupEnabled: true,
      },
      coverBackupState: {
        snapshot: {
          ...INITIAL_COVER_BACKUP_SNAPSHOT,
          phase: "idle",
          syncedCoverCount: 40,
          syncedTotalBytes: 2_621_440,
          lastSuccessAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        },
        isDeleteModalOpen: true,
      },
      diagnosticEntries: FIXED_DIAGNOSTIC_ENTRIES,
      copyStatus: "idle",
    },
  },
};
