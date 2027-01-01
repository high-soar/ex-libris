/// <reference types="vite/client" />

import type { AppBridge } from "./bridges/app/types";
import type { MockMetadataHttpClient } from "./bridges/http/mockMetadataHttpClient";
import type { MockGoogleAuthAdapter } from "./bridges/oauth/mockGoogleAuthAdapter";
import type { MockVolumeKeyBridge } from "./bridges/volume-key/mockVolumeKeyBridge";
import type { VolumeKeyBridge } from "./bridges/volume-key/types";
import type { CoverExtractionScheduler } from "./engine/cover/types";
import type { MockDriveFolderClient } from "./providers/gdrive/mockDriveFolderClient";
import type { MockDriveSyncClient } from "./providers/gdrive/mockDriveSyncClient";
import type { DriveSyncEngine } from "./providers/gdrive/types";
import type { MetadataRequestController } from "./providers/metadata/metadataRequestController";
import type {
  MetadataEnrichmentScheduler,
  MetadataProviderClient,
} from "./providers/metadata/types";
import type { CoverBackupScheduler } from "./providers/sync/coverPackTypes";
import type { MockDriveAppDataClient } from "./providers/sync/mockDriveAppDataClient";
import type { CloudBackupScheduler } from "./providers/sync/types";
import type { BookmarksRepository } from "./storage/repositories/bookmarksRepository";
import type { CloudBackupSettingsRepository } from "./storage/repositories/cloudBackupSettingsRepository";
import type { CollectionsRepository } from "./storage/repositories/collectionsRepository";
import type { CoverBackupMetaRepository } from "./storage/repositories/coverBackupMetaRepository";
import type { DriveSyncMetaRepository } from "./storage/repositories/driveSyncMetaRepository";
import type { SeriesRepository } from "./storage/repositories/seriesRepository";
import type { VolumesRepository } from "./storage/repositories/volumesRepository";

export interface ExLibrisServicesState {
  isReady: boolean;
  appBridge?: AppBridge;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される音量ボタンブリッジ */
  readonly volumeKeyBridge?: VolumeKeyBridge;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される音量ボタンモックブリッジ */
  readonly mockVolumeKeyBridge?: MockVolumeKeyBridge;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される DB 初期化関数 */
  readonly resetTestDb?: () => Promise<void>;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される OAuth モックアダプタ */
  readonly mockGoogleAuthAdapter?: MockGoogleAuthAdapter;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Drive フォルダモッククライアント */
  readonly mockDriveFolderClient?: MockDriveFolderClient;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Drive 同期エンジン */
  readonly driveSyncEngine?: DriveSyncEngine;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Series Repository */
  readonly seriesRepo?: SeriesRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Volumes Repository */
  readonly volumesRepo?: VolumesRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Bookmarks Repository */
  readonly bookmarksRepo?: BookmarksRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Collections Repository */
  readonly collectionsRepo?: CollectionsRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される DriveSyncMeta Repository */
  readonly driveSyncMetaRepo?: DriveSyncMetaRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Drive 同期モッククライアント */
  readonly mockDriveSyncClient?: MockDriveSyncClient;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される表紙抽出スケジューラ */
  readonly coverExtractionScheduler?: CoverExtractionScheduler;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される表紙抽出自動実行トグル */
  readonly setTestCoverExtractionAutoRun?: (enabled: boolean) => void;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される公開書誌モック HTTP クライアント */
  readonly mockMetadataHttpClient?: MockMetadataHttpClient;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される公開書誌リクエスト制御コントローラ */
  readonly metadataRequestController?: MetadataRequestController;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される Google Books 書誌クライアント */
  readonly googleBooksMetadataClient?: MetadataProviderClient;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される書誌自動補完スケジューラ */
  readonly metadataEnrichmentScheduler?: MetadataEnrichmentScheduler;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される書誌自動補完自動実行トグル */
  readonly setTestMetadataEnrichmentAutoRun?: (enabled: boolean) => void;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開されるクラウドバックアップ設定 Repository */
  readonly cloudBackupSettingsRepo?: CloudBackupSettingsRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される appDataFolder モッククライアント */
  readonly mockDriveAppDataClient?: MockDriveAppDataClient;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開されるクラウドバックアップスケジューラ */
  readonly cloudBackupScheduler?: CloudBackupScheduler;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開されるクラウドバックアップ自動実行トグル */
  readonly setTestCloudBackupAutoRun?: (enabled: boolean) => void;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される表紙バックアップメタ Repository */
  readonly coverBackupMetaRepo?: CoverBackupMetaRepository;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される表紙バックアップスケジューラ */
  readonly coverBackupScheduler?: CoverBackupScheduler;
  /** 非ネイティブかつ DEV / test / WebDriver 環境でのみ公開される表紙バックアップ自動実行トグル */
  readonly setTestCoverBackupAutoRun?: (enabled: boolean) => void;
}

declare global {
  interface Window {
    __exLibrisServices?: ExLibrisServicesState;
  }
}
