import type { Meta, StoryObj } from "@storybook/react";
import { StorageDiagnosticsSection } from "./StorageDiagnosticsSection";

const noop = () => {};

const FIXED_CHECKED_AT = Date.UTC(2026, 10, 25, 12, 30, 0);

const meta: Meta<typeof StorageDiagnosticsSection> = {
  title: "Settings/StorageDiagnosticsSection",
  component: StorageDiagnosticsSection,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <div className="mx-auto max-w-3xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    isLoading: false,
    isClearing: false,
    isSyncing: false,
    isBackBlocked: false,
    feedbackMessage: null,
    errorMessage: null,
    onRefresh: noop,
    onOpenClearCacheModal: noop,
  },
};

export default meta;
type Story = StoryObj<typeof StorageDiagnosticsSection>;

/** 正常・永続化許可・キャッシュが存在する標準状態 */
export const HealthyWithCache: Story = {
  name: "正常（キャッシュあり・永続化許可）",
  args: {
    snapshot: {
      phase: "ready",
      healthKind: "healthy",
      dbVersion: 5,
      persistence: "granted",
      usageBytes: 134_217_728,
      quotaBytes: 2_147_483_648,
      counts: {
        activeRootCount: 2,
        activeSeriesCount: 128,
        activeVolumeCount: 1_024,
        cachedCoverCount: 840,
        zipIndexCacheCount: 95,
      },
      errorCode: null,
      lastCheckedAt: FIXED_CHECKED_AT,
    },
  },
};

/** 永続化拒否（ベストエフォート）かつ Google 連携済み・DB 空の要確認状態 */
export const EmptyWhileLinkedAndDenied: Story = {
  name: "要確認（DB空・永続化拒否）",
  args: {
    snapshot: {
      phase: "ready",
      healthKind: "empty-while-linked",
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 2_048,
      quotaBytes: 524_288_000,
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 0,
        activeVolumeCount: 0,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
      errorCode: null,
      lastCheckedAt: FIXED_CHECKED_AT,
    },
  },
};

/** スキーマ移行エラー発生時（使用量取得不可・キャッシュクリア非活性） */
export const MigrationError: Story = {
  name: "移行エラー（使用量取得不可）",
  args: {
    snapshot: {
      phase: "error",
      healthKind: "migration-error",
      dbVersion: 5,
      persistence: "unavailable",
      usageBytes: null,
      quotaBytes: null,
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 0,
        activeVolumeCount: 0,
        cachedCoverCount: 12,
        zipIndexCacheCount: 4,
      },
      errorCode: "VersionError",
      lastCheckedAt: FIXED_CHECKED_AT,
    },
  },
};

/** DB 障害発生時の警告・エラーコード表示状態 */
export const DatabaseError: Story = {
  name: "DB障害（エラーコード表示）",
  args: {
    snapshot: {
      phase: "error",
      healthKind: "db-error",
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 512,
      quotaBytes: 1_048_576,
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 0,
        activeVolumeCount: 0,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
      errorCode: "OpenFailedError",
      lastCheckedAt: FIXED_CHECKED_AT,
    },
  },
};

/** キャッシュクリア完了フィードバック表示状態（キャッシュ 0 件でボタン非活性） */
export const CacheClearedFeedback: Story = {
  name: "キャッシュクリア完了フィードバック",
  args: {
    snapshot: {
      phase: "ready",
      healthKind: "healthy",
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 4_194_304,
      quotaBytes: 1_073_741_824,
      counts: {
        activeRootCount: 2,
        activeSeriesCount: 128,
        activeVolumeCount: 1_024,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
      errorCode: null,
      lastCheckedAt: FIXED_CHECKED_AT,
    },
    feedbackMessage:
      "キャッシュをクリアしました（表紙 840 冊 / ZIP 目次 95 件）。",
  },
};

/** 診断更新中・クリアエラー表示状態 */
export const ClearingAndError: Story = {
  name: "クリア実行中・エラー表示",
  args: {
    isClearing: true,
    isBackBlocked: true,
    snapshot: {
      phase: "ready",
      healthKind: "healthy",
      dbVersion: 5,
      persistence: "granted",
      usageBytes: 16_777_216,
      quotaBytes: 536_870_912,
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 12,
        activeVolumeCount: 64,
        cachedCoverCount: 50,
        zipIndexCacheCount: 10,
      },
      errorCode: null,
      lastCheckedAt: FIXED_CHECKED_AT,
    },
    errorMessage:
      "キャッシュのクリアに失敗しました。時間をおいて再試行してください。",
  },
};
