import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useServices } from "../../app/serviceContext";
import {
  type GoogleAuthError,
  toGoogleAuthError,
} from "../../bridges/oauth/googleAuthErrors";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type {
  DiagnosticEntry,
  DiagnosticLogger,
} from "../../diagnostics/types";
import type { CoverExtractionProgressSnapshot } from "../../engine/cover/types";
import { isAbortError } from "../../engine/zip/errors";
import { DriveApiError } from "../../providers/gdrive/driveApiErrors";
import { parseDriveFolderInput } from "../../providers/gdrive/driveFolderInput";
import type {
  DriveApiErrorCode,
  DriveFolderMetadata,
} from "../../providers/gdrive/types";
import type { MetadataEnrichmentProgressSnapshot } from "../../providers/metadata/types";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "../../providers/sync/cloudBackupErrors";
import { runCloudBackupRestore } from "../../providers/sync/cloudBackupRestore";
import type { CoverBackupProgressSnapshot } from "../../providers/sync/coverPackTypes";
import {
  BACKUP_SCHEMA_VERSION,
  type CloudBackupErrorCode,
  type CloudBackupMetadata,
} from "../../providers/sync/types";
import { hasAnySecretRoot } from "../../shared/bookshelf/secretIsolation";
import { useSecretModeStore } from "../../shared/bookshelf/secretModeStore";
import {
  DEFAULT_READER_SETTINGS,
  normalizeReaderSettings,
} from "../../shared/reader/readerSettings";
import {
  DEFAULT_READER_INPUT_SETTINGS,
  normalizeReaderInputSettings,
} from "../../shared/reader/tapZone";
import type {
  ReaderDefaultSettingsBundle,
  ReaderInputSettings,
} from "../../shared/reader/types";
import { useRouter } from "../../shared/router/routerContext";
import {
  syncRecoveryStateForSession,
  useCloudBackupStateStore,
} from "../../shared/sync/cloudBackupStateStore";
import {
  INITIAL_COVER_BACKUP_SNAPSHOT,
  useCoverBackupStateStore,
} from "../../shared/sync/coverBackupStateStore";
import {
  INITIAL_COVER_EXTRACTION_SNAPSHOT,
  useCoverExtractionStateStore,
} from "../../shared/sync/coverExtractionStateStore";
import {
  INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
  useMetadataEnrichmentStateStore,
} from "../../shared/sync/metadataEnrichmentStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "../../shared/sync/driveSyncStateStore";
import { db } from "../../storage/db";
import { classifyDatabaseOpenError } from "../../storage/dbLifecycle";
import {
  INITIAL_STORAGE_TABLE_COUNTS,
  type StorageHealthSnapshot,
  getStorageHealthSnapshot,
  useStorageHealthStore,
} from "../../storage/storageHealthStore";
import { refreshStorageDiagnostics } from "../../storage/storagePersistence";
import type {
  DriveSyncRootRecord,
  UpdateWingSettingsInput,
} from "../../storage/types";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import type { ReaderSettings } from "../../webgl/types";
import { resetBookshelfUiState } from "../bookshelf/bookshelfUiStateStore";
import { resetReaderNavigationIntent } from "../reader/readerNavigationIntentStore";
import { AppInfoSection } from "./AppInfoSection";
import { CloudBackupRestoreModal } from "./CloudBackupRestoreModal";
import { formatCloudBackupCountLabels } from "./cloudBackupDisplay";
import {
  type CloudBackupLastSuccessSummary,
  CloudBackupSection,
} from "./CloudBackupSection";
import { CoverBackupDeleteModal } from "./CoverBackupDeleteModal";
import { CoverExtractionSection } from "./CoverExtractionSection";
import { DiagnosticsSection } from "./DiagnosticsSection";
import { DriveFolderPickerModal } from "./DriveFolderPickerModal";
import { DriveSyncExecutionSection } from "./DriveSyncExecutionSection";
import { DriveSyncRootsSection } from "./DriveSyncRootsSection";
import { GoogleAccountSection } from "./GoogleAccountSection";
import { MetadataProviderSection } from "./MetadataProviderSection";
import { ReaderDefaultSettingsSection } from "./ReaderDefaultSettingsSection";
import { SettingsHeader } from "./SettingsHeader";
import { useSettingsNavigationIntentStore } from "./settingsNavigationIntentStore";
import { StorageCacheClearModal } from "./StorageCacheClearModal";
import { StorageDiagnosticsSection } from "./StorageDiagnosticsSection";
import type {
  DiagnosticsCopyStatus,
  DriveFolderBreadcrumbItem,
  GoogleAccountAuthStatus,
  SettingsPageInitialSnapshot,
} from "./types";
import type { CloudBackupSettings } from "../../storage/repositories/cloudBackupSettingsRepository";

export interface SettingsPageProps {
  readonly initialSnapshot?: SettingsPageInitialSnapshot;
  readonly logger?: DiagnosticLogger;
  readonly onRegisterModalBack?: (closeModalFn: (() => void) | null) => void;
}

const ROOT_BREADCRUMB: DriveFolderBreadcrumbItem = {
  id: "root",
  name: "マイドライブ",
};

const DEFAULT_SNAPSHOT_STORAGE_HEALTH: StorageHealthSnapshot = {
  phase: "ready",
  healthKind: "healthy",
  dbVersion: 5,
  persistence: "denied",
  usageBytes: null,
  quotaBytes: null,
  counts: { ...INITIAL_STORAGE_TABLE_COUNTS },
  errorCode: null,
  lastCheckedAt: null,
};

const DRIVE_ERROR_MESSAGES: Record<DriveApiErrorCode, string> = {
  UNAUTHORIZED:
    "Google アカウントの再認証が必要です。ログアウトして再度ログインしてください。",
  FORBIDDEN:
    "このフォルダへアクセスまたは登録する権限がありません（マイドライブ直下は登録できません）。",
  NOT_FOUND: "指定された Google Drive フォルダが見つかりませんでした。",
  NOT_A_FOLDER:
    "指定された対象はフォルダではありません（ファイルは登録できません）。",
  FOLDER_TRASHED: "ゴミ箱内のフォルダは登録できません。",
  RATE_LIMITED:
    "Google Drive API のアクセス上限に達しました。しばらく時間をおいて再試行してください。",
  TOKEN_EXPIRED:
    "同期トークンの有効期限が切れました。再度同期を実行してください。",
  NETWORK_ERROR:
    "Google Drive との通信に失敗しました。通信環境を確認して再試行してください。",
};

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportSettingsWarning(
  logger: DiagnosticLogger,
  logMessage: string,
  error: unknown,
  setError: (message: string) => void,
  uiMessage: string,
): void {
  logger.warn("settings", logMessage, formatErrorMessage(error));
  setError(uiMessage);
}

function formatDriveErrorMessage(error: unknown): string {
  return error instanceof DriveApiError
    ? DRIVE_ERROR_MESSAGES[error.code]
    : formatErrorMessage(error);
}

function formatAuthErrorMessage(error: GoogleAuthError): string {
  if (error.code === "AUTH_NETWORK_ERROR") {
    return "Google アカウントとの通信に失敗しました。通信環境を確認して再試行してください。";
  }
  if (error.code === "AUTH_REQUIRED") {
    return "Google アカウントの再認証が必要です。もう一度ログインしてください。";
  }
  return error.message;
}

function toBackupLastSuccessSummary(
  settings: CloudBackupSettings,
): CloudBackupLastSuccessSummary | null {
  if (
    settings.lastSuccessAt === null ||
    settings.lastSuccessKind === null ||
    settings.lastSuccessByteSize === null ||
    settings.lastSuccessCounts === null
  ) {
    return null;
  }
  return {
    at: settings.lastSuccessAt,
    kind: settings.lastSuccessKind,
    byteSize: settings.lastSuccessByteSize,
    counts: settings.lastSuccessCounts,
  };
}

interface HydratedCoverBackupSummary {
  readonly lastSuccessAt: number;
  readonly syncedCoverCount: number;
  readonly syncedTotalBytes: number;
}

function toCoverBackupSummary(
  settings: CloudBackupSettings,
): HydratedCoverBackupSummary | null {
  if (
    settings.lastCoverBackupAt === null ||
    settings.lastCoverBackupCount === null ||
    settings.lastCoverBackupBytes === null
  ) {
    return null;
  }
  return {
    lastSuccessAt: settings.lastCoverBackupAt,
    syncedCoverCount: settings.lastCoverBackupCount,
    syncedTotalBytes: settings.lastCoverBackupBytes,
  };
}

export function SettingsPage({
  initialSnapshot,
  logger = diagnosticLogger,
  onRegisterModalBack,
}: SettingsPageProps): ReactNode {
  const {
    googleAuthBridge,
    driveSyncRootsRepo,
    driveFolderClient,
    driveSyncMetaRepo,
    driveSyncEngine,
    coverExtractionScheduler,
    metadataRequestController,
    metadataEnrichmentScheduler,
    metadataSettingsRepo,
    readerSettingsRepo,
    cloudBackupSettingsRepo,
    driveAppDataClient,
    cloudBackupScheduler,
    coverBackupScheduler,
    seriesRepo,
    volumesRepo,
    zipIndexCacheRepo,
  } = useServices();
  const { back, setBackBlocked } = useRouter();

  const storeSyncPhase = useDriveSyncStateStore((state) => state.phase);
  const storeSyncActiveMode = useDriveSyncStateStore(
    (state) => state.activeMode,
  );
  const storeLastSyncedAt = useDriveSyncStateStore(
    (state) => state.lastSyncedAt,
  );
  const storeLastSyncResult = useDriveSyncStateStore(
    (state) => state.lastResult,
  );
  const storeSyncErrorMessage = useDriveSyncStateStore(
    (state) => state.errorMessage,
  );
  const storeCompletedSyncCount = useDriveSyncStateStore(
    (state) => state.completedSyncCount,
  );
  const hydrateLastSyncedAt = useDriveSyncStateStore(
    (state) => state.hydrateLastSyncedAt,
  );
  const runDriveSync = useDriveSyncStateStore((state) => state.runDriveSync);

  const storeCoverPhase = useCoverExtractionStateStore((state) => state.phase);
  const storeCoverTotalCount = useCoverExtractionStateStore(
    (state) => state.totalCount,
  );
  const storeCoverReadyCount = useCoverExtractionStateStore(
    (state) => state.readyCount,
  );
  const storeCoverPendingCount = useCoverExtractionStateStore(
    (state) => state.pendingCount,
  );
  const storeCoverErrorCount = useCoverExtractionStateStore(
    (state) => state.errorCount,
  );
  const storeCoverActiveVolumeId = useCoverExtractionStateStore(
    (state) => state.activeVolumeId,
  );
  const storeCoverPauseReasons = useCoverExtractionStateStore(
    (state) => state.pauseReasons,
  );

  const storeEnrichmentPhase = useMetadataEnrichmentStateStore(
    (state) => state.phase,
  );
  const storeEnrichmentTotalCount = useMetadataEnrichmentStateStore(
    (state) => state.totalCount,
  );
  const storeEnrichmentResolvedCount = useMetadataEnrichmentStateStore(
    (state) => state.resolvedCount,
  );
  const storeEnrichmentPendingCount = useMetadataEnrichmentStateStore(
    (state) => state.pendingCount,
  );
  const storeEnrichmentNotFoundCount = useMetadataEnrichmentStateStore(
    (state) => state.notFoundCount,
  );
  const storeEnrichmentLockedCount = useMetadataEnrichmentStateStore(
    (state) => state.lockedCount,
  );
  const storeEnrichmentActiveSeriesId = useMetadataEnrichmentStateStore(
    (state) => state.activeSeriesId,
  );
  const storeEnrichmentPauseReasons = useMetadataEnrichmentStateStore(
    (state) => state.pauseReasons,
  );

  const storeStoragePhase = useStorageHealthStore((state) => state.phase);
  const storeStorageHealthKind = useStorageHealthStore(
    (state) => state.healthKind,
  );
  const storeStorageDbVersion = useStorageHealthStore(
    (state) => state.dbVersion,
  );
  const storeStoragePersistence = useStorageHealthStore(
    (state) => state.persistence,
  );
  const storeStorageUsageBytes = useStorageHealthStore(
    (state) => state.usageBytes,
  );
  const storeStorageQuotaBytes = useStorageHealthStore(
    (state) => state.quotaBytes,
  );
  const storeStorageCounts = useStorageHealthStore((state) => state.counts);
  const storeStorageErrorCode = useStorageHealthStore(
    (state) => state.errorCode,
  );
  const storeStorageLastCheckedAt = useStorageHealthStore(
    (state) => state.lastCheckedAt,
  );

  const storeBackupPhase = useCloudBackupStateStore((state) => state.phase);
  const storeBackupLastSuccessAt = useCloudBackupStateStore(
    (state) => state.lastSuccessAt,
  );
  const storeBackupLastSuccessKind = useCloudBackupStateStore(
    (state) => state.lastSuccessKind,
  );
  const storeBackupLastSuccessByteSize = useCloudBackupStateStore(
    (state) => state.lastSuccessByteSize,
  );
  const storeBackupLastSuccessCounts = useCloudBackupStateStore(
    (state) => state.lastSuccessCounts,
  );

  const storeCoverBackupPhase = useCoverBackupStateStore(
    (state) => state.phase,
  );
  const storeCoverBackupMode = useCoverBackupStateStore((state) => state.mode);
  const storeCoverBackupPauseReasons = useCoverBackupStateStore(
    (state) => state.pauseReasons,
  );
  const storeCoverBackupProcessedCount = useCoverBackupStateStore(
    (state) => state.processedCount,
  );
  const storeCoverBackupTotalCount = useCoverBackupStateStore(
    (state) => state.totalCount,
  );
  const storeCoverBackupSyncedCount = useCoverBackupStateStore(
    (state) => state.syncedCoverCount,
  );
  const storeCoverBackupSyncedBytes = useCoverBackupStateStore(
    (state) => state.syncedTotalBytes,
  );
  const storeCoverBackupLastSuccessAt = useCoverBackupStateStore(
    (state) => state.lastSuccessAt,
  );
  const storeCoverBackupPendingRestore = useCoverBackupStateStore(
    (state) => state.pendingRestore,
  );
  const storeCoverBackupErrorCode = useCoverBackupStateStore(
    (state) => state.errorCode,
  );
  const storeCoverBackupErrorMessage = useCoverBackupStateStore(
    (state) => state.errorMessage,
  );
  const storeCoverBackupSnapshotRevision = useCoverBackupStateStore(
    (state) => state.snapshotRevision,
  );

  const storeIsSecretVisible = useSecretModeStore(
    (state) => state.isSecretVisible,
  );
  const toggleSecretVisible = useSecretModeStore(
    (state) => state.toggleSecretVisible,
  );
  const hideSecretMode = useSecretModeStore((state) => state.hideSecretMode);

  const [authStatus, setAuthStatus] = useState<GoogleAccountAuthStatus>(() => {
    if (initialSnapshot !== undefined) {
      return initialSnapshot.authState.status;
    }
    return googleAuthBridge.getCachedSession() !== null
      ? "connected"
      : "unlinked";
  });
  const [authEmail, setAuthEmail] = useState<string | null>(() => {
    if (initialSnapshot !== undefined) {
      return initialSnapshot.authState.email;
    }
    return googleAuthBridge.getCachedSession()?.email ?? null;
  });
  const [hasAppDataScope, setHasAppDataScope] = useState<boolean>(() => {
    if (initialSnapshot !== undefined) {
      return initialSnapshot.authState.hasAppDataScope ?? false;
    }
    return googleAuthBridge.getCachedSession()?.hasAppDataScope ?? false;
  });
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(
    initialSnapshot?.authState.errorMessage ?? null,
  );

  const [syncRoots, setSyncRoots] = useState<readonly DriveSyncRootRecord[]>(
    () => initialSnapshot?.syncRoots ?? [],
  );
  const [folderInput, setFolderInput] = useState<string>(
    initialSnapshot?.folderInput ?? "",
  );
  const [isSubmittingRoot, setIsSubmittingRoot] = useState<boolean>(
    initialSnapshot?.isSubmittingRoot ?? false,
  );
  const [isSavingWingSettings, setIsSavingWingSettings] = useState<boolean>(
    initialSnapshot?.isSavingWingSettings ?? false,
  );
  const [isMutatingSyncRoot, setIsMutatingSyncRoot] = useState<boolean>(false);
  const [editingWingFolderId, setEditingWingFolderId] = useState<string | null>(
    initialSnapshot?.editingWingFolderId ?? null,
  );
  const [syncRootsErrorMessage, setSyncRootsErrorMessage] = useState<
    string | null
  >(initialSnapshot?.syncRootsErrorMessage ?? null);

  const [diagnosticEntries, setDiagnosticEntries] = useState<
    readonly DiagnosticEntry[]
  >(() =>
    initialSnapshot !== undefined
      ? (initialSnapshot.diagnosticEntries ?? [])
      : logger.getEntries(),
  );
  const [copyStatus, setCopyStatus] = useState<DiagnosticsCopyStatus>(
    initialSnapshot?.copyStatus ?? "idle",
  );

  const [isPickerOpen, setIsPickerOpen] = useState<boolean>(
    initialSnapshot?.pickerState?.isOpen ?? false,
  );
  const [pickerBreadcrumbs, setPickerBreadcrumbs] = useState<
    readonly DriveFolderBreadcrumbItem[]
  >(initialSnapshot?.pickerState?.breadcrumbs ?? [ROOT_BREADCRUMB]);
  const [pickerFolders, setPickerFolders] = useState<
    readonly DriveFolderMetadata[]
  >(initialSnapshot?.pickerState?.folders ?? []);
  const [pickerNextPageToken, setPickerNextPageToken] = useState<string | null>(
    initialSnapshot?.pickerState?.nextPageToken ?? null,
  );
  const [isPickerLoading, setIsPickerLoading] = useState<boolean>(
    initialSnapshot?.pickerState?.isLoading ?? false,
  );
  const [isPickerLoadingMore, setIsPickerLoadingMore] = useState<boolean>(
    initialSnapshot?.pickerState?.isLoadingMore ?? false,
  );
  const [isPickerSaving, setIsPickerSaving] = useState<boolean>(
    initialSnapshot?.pickerState?.isSaving ?? false,
  );
  const [pickerErrorMessage, setPickerErrorMessage] = useState<string | null>(
    initialSnapshot?.pickerState?.errorMessage ?? null,
  );

  const [hasGoogleBooksApiKey, setHasGoogleBooksApiKey] = useState<boolean>(
    initialSnapshot?.metadataSettingsState?.hasGoogleBooksApiKey ?? false,
  );
  const [googleBooksApiKeyInput, setGoogleBooksApiKeyInput] = useState<string>(
    initialSnapshot?.metadataSettingsState?.apiKeyInput ?? "",
  );
  const [isSavingMetadataSettings, setIsSavingMetadataSettings] =
    useState<boolean>(
      initialSnapshot?.metadataSettingsState?.isSaving ?? false,
    );
  const [metadataSettingsFeedbackMessage, setMetadataSettingsFeedbackMessage] =
    useState<string | null>(
      initialSnapshot?.metadataSettingsState?.feedbackMessage ?? null,
    );
  const [metadataSettingsErrorMessage, setMetadataSettingsErrorMessage] =
    useState<string | null>(
      initialSnapshot?.metadataSettingsState?.errorMessage ?? null,
    );
  const [readerDefaultSettings, setReaderDefaultSettings] =
    useState<ReaderSettings>(() =>
      normalizeReaderSettings(
        initialSnapshot?.readerDefaultSettingsState?.settings ??
          DEFAULT_READER_SETTINGS,
      ),
    );
  const [readerInputSettings, setReaderInputSettings] =
    useState<ReaderInputSettings>(() =>
      normalizeReaderInputSettings(
        initialSnapshot?.readerDefaultSettingsState?.input ??
          DEFAULT_READER_INPUT_SETTINGS,
      ),
    );
  const [isLoadingReaderSettings, setIsLoadingReaderSettings] =
    useState<boolean>(initialSnapshot === undefined);
  const [isSavingReaderSettings, setIsSavingReaderSettings] = useState<boolean>(
    initialSnapshot?.readerDefaultSettingsState?.isSaving ?? false,
  );
  const [readerSettingsFeedbackMessage, setReaderSettingsFeedbackMessage] =
    useState<string | null>(
      initialSnapshot?.readerDefaultSettingsState?.feedbackMessage ?? null,
    );
  const [readerSettingsErrorMessage, setReaderSettingsErrorMessage] = useState<
    string | null
  >(initialSnapshot?.readerDefaultSettingsState?.errorMessage ?? null);
  const [isLoadingStorageDiagnostics, setIsLoadingStorageDiagnostics] =
    useState<boolean>(
      initialSnapshot?.storageDiagnosticsState?.isLoading ?? false,
    );
  const [isClearingStorageCache, setIsClearingStorageCache] = useState<boolean>(
    initialSnapshot?.storageDiagnosticsState?.isClearing ?? false,
  );
  const [isCacheClearModalOpen, setIsCacheClearModalOpen] = useState<boolean>(
    initialSnapshot?.storageDiagnosticsState?.isCacheClearModalOpen ?? false,
  );
  const [
    storageDiagnosticsFeedbackMessage,
    setStorageDiagnosticsFeedbackMessage,
  ] = useState<string | null>(
    initialSnapshot?.storageDiagnosticsState?.feedbackMessage ?? null,
  );
  const [storageDiagnosticsErrorMessage, setStorageDiagnosticsErrorMessage] =
    useState<string | null>(
      initialSnapshot?.storageDiagnosticsState?.errorMessage ?? null,
    );
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(
    initialSnapshot?.cloudBackupState?.autoBackupEnabled ?? true,
  );
  const [includeSecretWings, setIncludeSecretWings] = useState<boolean>(
    initialSnapshot?.cloudBackupState?.includeSecretWings ?? true,
  );
  const [coverBackupEnabled, setCoverBackupEnabled] = useState<boolean>(
    initialSnapshot?.cloudBackupState?.coverBackupEnabled ?? true,
  );
  const [hydratedBackupLastSuccess, setHydratedBackupLastSuccess] =
    useState<CloudBackupLastSuccessSummary | null>(null);
  const [hydratedCoverBackupSummary, setHydratedCoverBackupSummary] =
    useState<HydratedCoverBackupSummary | null>(null);
  const [isLoadingCloudBackupSettings, setIsLoadingCloudBackupSettings] =
    useState<boolean>(
      initialSnapshot !== undefined
        ? (initialSnapshot.cloudBackupState?.isLoadingSettings ?? false)
        : true,
    );
  const [isSavingCloudBackupSettings, setIsSavingCloudBackupSettings] =
    useState<boolean>(
      initialSnapshot?.cloudBackupState?.isSavingSettings ?? false,
    );
  const [isAuthorizingAppDataScope, setIsAuthorizingAppDataScope] =
    useState<boolean>(
      initialSnapshot?.cloudBackupState?.isAuthorizingAppDataScope ?? false,
    );
  const [isRunningManualBackup, setIsRunningManualBackup] = useState<boolean>(
    initialSnapshot?.cloudBackupState?.isRunningManualBackup ?? false,
  );
  const [backupList, setBackupList] = useState<readonly CloudBackupMetadata[]>(
    () => initialSnapshot?.cloudBackupState?.backupList ?? [],
  );
  const [isLoadingBackupList, setIsLoadingBackupList] = useState<boolean>(
    initialSnapshot?.cloudBackupState?.isLoadingBackupList ?? false,
  );
  const [backupListErrorMessage, setBackupListErrorMessage] = useState<
    string | null
  >(initialSnapshot?.cloudBackupState?.backupListErrorMessage ?? null);
  const [restoreTarget, setRestoreTarget] =
    useState<CloudBackupMetadata | null>(
      initialSnapshot?.cloudBackupState?.restoreTarget ?? null,
    );
  const [isRestoringBackup, setIsRestoringBackup] = useState<boolean>(
    initialSnapshot?.cloudBackupState?.isRestoringBackup ?? false,
  );
  const [cloudBackupFeedbackMessage, setCloudBackupFeedbackMessage] = useState<
    string | null
  >(initialSnapshot?.cloudBackupState?.feedbackMessage ?? null);
  const [cloudBackupErrorMessage, setCloudBackupErrorMessage] = useState<
    string | null
  >(initialSnapshot?.cloudBackupState?.errorMessage ?? null);
  const [isCoverDeleteModalOpen, setIsCoverDeleteModalOpen] = useState<boolean>(
    initialSnapshot?.coverBackupState?.isDeleteModalOpen ?? false,
  );
  const [isDeletingCloudCovers, setIsDeletingCloudCovers] = useState<boolean>(
    initialSnapshot?.coverBackupState?.isDeleting ?? false,
  );
  const [coverBackupFeedbackMessage, setCoverBackupFeedbackMessage] = useState<
    string | null
  >(initialSnapshot?.coverBackupState?.feedbackMessage ?? null);
  const [coverBackupErrorMessage, setCoverBackupErrorMessage] = useState<
    string | null
  >(initialSnapshot?.coverBackupState?.errorMessage ?? null);

  const hasSnapshot = initialSnapshot !== undefined;
  const effectiveIsSecretVisible = hasSnapshot
    ? (initialSnapshot.isSecretVisible ?? false)
    : storeIsSecretVisible;
  const effectiveSyncPhase = hasSnapshot
    ? (initialSnapshot.syncState?.phase ?? "idle")
    : storeSyncPhase;
  const effectiveSyncActiveMode = hasSnapshot
    ? (initialSnapshot.syncState?.activeMode ?? null)
    : storeSyncActiveMode;
  const effectiveLastSyncedAt = hasSnapshot
    ? (initialSnapshot.syncState?.lastSyncedAt ?? null)
    : storeLastSyncedAt;
  const effectiveLastSyncResult = hasSnapshot
    ? (initialSnapshot.syncState?.lastResult ?? null)
    : storeLastSyncResult;
  const effectiveSyncErrorMessage = hasSnapshot
    ? (initialSnapshot.syncState?.errorMessage ?? null)
    : storeSyncErrorMessage;
  const effectiveCoverExtractionState: CoverExtractionProgressSnapshot =
    hasSnapshot
      ? (initialSnapshot.coverExtractionState ??
        INITIAL_COVER_EXTRACTION_SNAPSHOT)
      : {
          phase: storeCoverPhase,
          totalCount: storeCoverTotalCount,
          readyCount: storeCoverReadyCount,
          pendingCount: storeCoverPendingCount,
          errorCount: storeCoverErrorCount,
          activeVolumeId: storeCoverActiveVolumeId,
          pauseReasons: storeCoverPauseReasons,
        };
  const effectiveMetadataEnrichmentState: MetadataEnrichmentProgressSnapshot =
    hasSnapshot
      ? (initialSnapshot.metadataEnrichmentState ??
        INITIAL_METADATA_ENRICHMENT_SNAPSHOT)
      : {
          phase: storeEnrichmentPhase,
          totalCount: storeEnrichmentTotalCount,
          resolvedCount: storeEnrichmentResolvedCount,
          pendingCount: storeEnrichmentPendingCount,
          notFoundCount: storeEnrichmentNotFoundCount,
          lockedCount: storeEnrichmentLockedCount,
          activeSeriesId: storeEnrichmentActiveSeriesId,
          pauseReasons: storeEnrichmentPauseReasons,
        };
  const effectiveStorageDiagnosticsSnapshot: StorageHealthSnapshot = hasSnapshot
    ? (initialSnapshot.storageDiagnosticsState ??
      DEFAULT_SNAPSHOT_STORAGE_HEALTH)
    : {
        phase: storeStoragePhase,
        healthKind: storeStorageHealthKind,
        dbVersion: storeStorageDbVersion,
        persistence: storeStoragePersistence,
        usageBytes: storeStorageUsageBytes,
        quotaBytes: storeStorageQuotaBytes,
        counts: storeStorageCounts,
        errorCode: storeStorageErrorCode,
        lastCheckedAt: storeStorageLastCheckedAt,
      };
  const storeBackupLastSuccess: CloudBackupLastSuccessSummary | null =
    storeBackupLastSuccessAt !== null &&
    storeBackupLastSuccessKind !== null &&
    storeBackupLastSuccessByteSize !== null &&
    storeBackupLastSuccessCounts !== null
      ? {
          at: storeBackupLastSuccessAt,
          kind: storeBackupLastSuccessKind,
          byteSize: storeBackupLastSuccessByteSize,
          counts: storeBackupLastSuccessCounts,
        }
      : null;
  const effectiveBackupPhase = hasSnapshot
    ? (initialSnapshot.cloudBackupState?.phase ?? "idle")
    : storeBackupPhase;
  const effectiveBackupLastSuccess = hasSnapshot
    ? (initialSnapshot.cloudBackupState?.lastSuccess ?? null)
    : (storeBackupLastSuccess ?? hydratedBackupLastSuccess);
  const effectiveCoverBackupState: CoverBackupProgressSnapshot = hasSnapshot
    ? (initialSnapshot.coverBackupState?.snapshot ??
      INITIAL_COVER_BACKUP_SNAPSHOT)
    : {
        phase: storeCoverBackupPhase,
        mode: storeCoverBackupMode,
        pauseReasons: storeCoverBackupPauseReasons,
        processedCount: storeCoverBackupProcessedCount,
        totalCount: storeCoverBackupTotalCount,
        syncedCoverCount:
          storeCoverBackupLastSuccessAt !== null
            ? storeCoverBackupSyncedCount
            : (hydratedCoverBackupSummary?.syncedCoverCount ??
              storeCoverBackupSyncedCount),
        syncedTotalBytes:
          storeCoverBackupLastSuccessAt !== null
            ? storeCoverBackupSyncedBytes
            : (hydratedCoverBackupSummary?.syncedTotalBytes ??
              storeCoverBackupSyncedBytes),
        lastSuccessAt:
          storeCoverBackupLastSuccessAt ??
          hydratedCoverBackupSummary?.lastSuccessAt ??
          null,
        pendingRestore: storeCoverBackupPendingRestore,
        errorCode: storeCoverBackupErrorCode,
        errorMessage: storeCoverBackupErrorMessage,
      };
  const isSyncing = effectiveSyncPhase === "syncing";
  const enabledRootCount = syncRoots.filter(
    (root) => root.enabled === 1,
  ).length;
  const secretRootCount = syncRoots.filter(
    (root) => root.isSecret === 1,
  ).length;

  const isAuthBusy =
    authStatus === "signing-in" || authStatus === "signing-out";
  const isSavingSyncRoot =
    isSubmittingRoot ||
    isPickerSaving ||
    isSavingWingSettings ||
    isMutatingSyncRoot;
  const isBackBlocked =
    isAuthBusy ||
    isAuthorizingAppDataScope ||
    isSavingSyncRoot ||
    isSavingMetadataSettings ||
    isSavingReaderSettings ||
    isClearingStorageCache ||
    isRunningManualBackup ||
    isSavingCloudBackupSettings ||
    isRestoringBackup ||
    isDeletingCloudCovers;

  const isMountedRef = useRef<boolean>(true);
  const authFlowEpochRef = useRef<number>(0);
  const rootsMutationSeqRef = useRef<number>(0);
  const metadataSettingsMutationSeqRef = useRef<number>(0);
  const readerSettingsMutationSeqRef = useRef<number>(0);
  const cloudBackupSettingsMutationSeqRef = useRef<number>(0);
  const storageRefreshSeqRef = useRef<number>(0);
  const backupListRequestSeqRef = useRef<number>(0);
  const storeCoverBackupPauseReasonsKey =
    storeCoverBackupPauseReasons.join(",");
  const prevCompletedSyncCountRef = useRef<number>(storeCompletedSyncCount);
  const prevCoverBackupSnapshotRevisionRef = useRef<number>(
    storeCoverBackupSnapshotRevision,
  );
  const prevCoverBackupPhaseRef = useRef(storeCoverBackupPhase);
  const prevCoverBackupModeRef = useRef(storeCoverBackupMode);
  const prevCoverBackupPauseReasonsKeyRef = useRef<string>(
    storeCoverBackupPauseReasonsKey,
  );
  const coverBackupStoreAuthoritativeRef = useRef<boolean>(
    storeCoverBackupLastSuccessAt !== null,
  );
  const prevBackupListAccountKeyRef = useRef<string | null>(null);
  const prevAccountEmailRef = useRef<string | null>(null);
  const pendingAccountSessionResetRef = useRef<boolean>(false);
  const confirmedEmptyBackupListAccountKeyRef = useRef<string | null>(null);
  const isCancellingCoverBackupRef = useRef<boolean>(false);
  const cancelCoverBackupRequestedRef = useRef<boolean>(false);
  const pickerEpochRef = useRef<number>(0);
  const addInputAbortRef = useRef<AbortController | null>(null);
  const pickerAbortRef = useRef<AbortController | null>(null);
  const backupListAbortRef = useRef<AbortController | null>(null);
  const openFolderPickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const refreshStorageDiagnosticsButtonRef = useRef<HTMLButtonElement | null>(
    null,
  );
  const clearStorageCacheButtonRef = useRef<HTMLButtonElement | null>(null);
  const cloudBackupSectionRef = useRef<HTMLElement | null>(null);
  const refreshBackupListButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteCoverBackupButtonRef = useRef<HTMLButtonElement | null>(null);
  const storageCacheClearFallbackFocusRefs = useMemo(
    () => [clearStorageCacheButtonRef, refreshStorageDiagnosticsButtonRef],
    [],
  );
  const cloudBackupRestoreFallbackFocusRefs = useMemo(
    () => [refreshBackupListButtonRef],
    [],
  );
  const coverBackupDeleteFallbackFocusRefs = useMemo(
    () => [deleteCoverBackupButtonRef],
    [],
  );

  const [pendingCloudBackupScrollSync, setPendingCloudBackupScrollSync] =
    useState<boolean>(false);

  const isAuthBusyRef = useRef<boolean>(isAuthBusy);
  isAuthBusyRef.current = isAuthBusy;
  const isAuthorizingAppDataScopeRef = useRef<boolean>(
    isAuthorizingAppDataScope,
  );
  isAuthorizingAppDataScopeRef.current = isAuthorizingAppDataScope;
  const isSyncingRef = useRef<boolean>(isSyncing);
  isSyncingRef.current = isSyncing;
  const isSavingSyncRootRef = useRef<boolean>(isSavingSyncRoot);
  isSavingSyncRootRef.current = isSavingSyncRoot;
  const isSavingMetadataSettingsRef = useRef<boolean>(isSavingMetadataSettings);
  isSavingMetadataSettingsRef.current = isSavingMetadataSettings;
  const isLoadingReaderSettingsRef = useRef<boolean>(isLoadingReaderSettings);
  isLoadingReaderSettingsRef.current = isLoadingReaderSettings;
  const isSavingReaderSettingsRef = useRef<boolean>(isSavingReaderSettings);
  isSavingReaderSettingsRef.current = isSavingReaderSettings;
  const isLoadingStorageDiagnosticsRef = useRef<boolean>(
    isLoadingStorageDiagnostics,
  );
  isLoadingStorageDiagnosticsRef.current = isLoadingStorageDiagnostics;
  const isClearingStorageCacheRef = useRef<boolean>(isClearingStorageCache);
  isClearingStorageCacheRef.current = isClearingStorageCache;
  const isLoadingCloudBackupSettingsRef = useRef<boolean>(
    isLoadingCloudBackupSettings,
  );
  isLoadingCloudBackupSettingsRef.current = isLoadingCloudBackupSettings;
  const isSavingCloudBackupSettingsRef = useRef<boolean>(
    isSavingCloudBackupSettings,
  );
  isSavingCloudBackupSettingsRef.current = isSavingCloudBackupSettings;
  const isRunningManualBackupRef = useRef<boolean>(isRunningManualBackup);
  isRunningManualBackupRef.current = isRunningManualBackup;
  const isLoadingBackupListRef = useRef<boolean>(isLoadingBackupList);
  isLoadingBackupListRef.current = isLoadingBackupList;
  const isRestoringBackupRef = useRef<boolean>(isRestoringBackup);
  isRestoringBackupRef.current = isRestoringBackup;
  const isDeletingCloudCoversRef = useRef<boolean>(isDeletingCloudCovers);
  isDeletingCloudCoversRef.current = isDeletingCloudCovers;
  const restoreTargetRef = useRef<CloudBackupMetadata | null>(restoreTarget);
  restoreTargetRef.current = restoreTarget;
  const autoBackupEnabledRef = useRef<boolean>(autoBackupEnabled);
  autoBackupEnabledRef.current = autoBackupEnabled;
  const includeSecretWingsRef = useRef<boolean>(includeSecretWings);
  includeSecretWingsRef.current = includeSecretWings;
  const coverBackupEnabledRef = useRef<boolean>(coverBackupEnabled);
  coverBackupEnabledRef.current = coverBackupEnabled;
  const hasAppDataScopeRef = useRef<boolean>(hasAppDataScope);
  hasAppDataScopeRef.current = hasAppDataScope;
  const hydratedBackupLastSuccessRef =
    useRef<CloudBackupLastSuccessSummary | null>(hydratedBackupLastSuccess);
  hydratedBackupLastSuccessRef.current = hydratedBackupLastSuccess;
  const effectiveBackupPhaseRef = useRef(effectiveBackupPhase);
  effectiveBackupPhaseRef.current = effectiveBackupPhase;
  const effectiveCoverBackupPhaseRef = useRef(effectiveCoverBackupState.phase);
  effectiveCoverBackupPhaseRef.current = effectiveCoverBackupState.phase;
  const effectiveCoverBackupPendingRestoreRef = useRef<boolean>(
    effectiveCoverBackupState.pendingRestore,
  );
  effectiveCoverBackupPendingRestoreRef.current =
    effectiveCoverBackupState.pendingRestore;
  const effectiveStoragePhaseRef = useRef(
    effectiveStorageDiagnosticsSnapshot.phase,
  );
  effectiveStoragePhaseRef.current = effectiveStorageDiagnosticsSnapshot.phase;
  const effectiveStorageHealthKindRef = useRef(
    effectiveStorageDiagnosticsSnapshot.healthKind,
  );
  effectiveStorageHealthKindRef.current =
    effectiveStorageDiagnosticsSnapshot.healthKind;
  const effectiveStorageCountsRef = useRef(
    effectiveStorageDiagnosticsSnapshot.counts,
  );
  effectiveStorageCountsRef.current =
    effectiveStorageDiagnosticsSnapshot.counts;
  const isBackBlockedRef = useRef<boolean>(isBackBlocked);
  isBackBlockedRef.current = isBackBlocked;

  const authStatusRef = useRef<GoogleAccountAuthStatus>(authStatus);
  authStatusRef.current = authStatus;
  const syncRootsRef = useRef<readonly DriveSyncRootRecord[]>(syncRoots);
  syncRootsRef.current = syncRoots;
  const folderInputRef = useRef<string>(folderInput);
  folderInputRef.current = folderInput;
  const googleBooksApiKeyInputRef = useRef<string>(googleBooksApiKeyInput);
  googleBooksApiKeyInputRef.current = googleBooksApiKeyInput;
  const readerDefaultSettingsRef = useRef<ReaderSettings>(
    readerDefaultSettings,
  );
  readerDefaultSettingsRef.current = readerDefaultSettings;
  const readerInputSettingsRef =
    useRef<ReaderInputSettings>(readerInputSettings);
  readerInputSettingsRef.current = readerInputSettings;
  const pickerBreadcrumbsRef =
    useRef<readonly DriveFolderBreadcrumbItem[]>(pickerBreadcrumbs);
  pickerBreadcrumbsRef.current = pickerBreadcrumbs;
  const pickerNextPageTokenRef = useRef<string | null>(pickerNextPageToken);
  pickerNextPageTokenRef.current = pickerNextPageToken;

  const syncDiagnosticsFromLogger = useCallback(() => {
    setDiagnosticEntries(logger.getEntries());
  }, [logger]);

  const backupListAccountKey =
    authStatus === "connected" && hasAppDataScope
      ? `${authEmail}:appdata`
      : null;
  const backupListAccountKeyRef = useRef<string | null>(backupListAccountKey);
  backupListAccountKeyRef.current = backupListAccountKey;

  const updateHydratedBackupLastSuccess = useCallback(
    (next: CloudBackupLastSuccessSummary | null) => {
      hydratedBackupLastSuccessRef.current = next;
      setHydratedBackupLastSuccess(next);
    },
    [],
  );

  const clearBackupBaselineIfIdle = useCallback(() => {
    updateHydratedBackupLastSuccess(null);
    void cloudBackupScheduler
      .clearLastSuccess({ onlyIfIdle: true })
      .catch(() => {
        logger.warn(
          "backup",
          "Failed to clear backup baseline after empty backup list",
          "reason=clear-baseline-failed",
        );
        if (isMountedRef.current) {
          syncDiagnosticsFromLogger();
        }
      });
  }, [
    cloudBackupScheduler,
    logger,
    syncDiagnosticsFromLogger,
    updateHydratedBackupLastSuccess,
  ]);

  const resetCloudBackupSessionUiState = useCallback(() => {
    pendingAccountSessionResetRef.current = false;
    confirmedEmptyBackupListAccountKeyRef.current = null;
    setCloudBackupFeedbackMessage(null);
    setCloudBackupErrorMessage(null);
    setCoverBackupFeedbackMessage(null);
    setCoverBackupErrorMessage(null);
    setHydratedCoverBackupSummary(null);
    updateHydratedBackupLastSuccess(null);
  }, [updateHydratedBackupLastSuccess]);

  const runStorageDiagnosticsRefresh = useCallback(
    async (options: { readonly clearNotices?: boolean } = {}) => {
      storageRefreshSeqRef.current += 1;
      const requestSeq = storageRefreshSeqRef.current;
      if (options.clearNotices === true) {
        setStorageDiagnosticsFeedbackMessage(null);
        setStorageDiagnosticsErrorMessage(null);
      }
      isLoadingStorageDiagnosticsRef.current = true;
      setIsLoadingStorageDiagnostics(true);

      try {
        await refreshStorageDiagnostics({
          driveSyncRootsRepo,
          seriesRepo,
          logger,
          isStillActive: () => isMountedRef.current,
        });
      } finally {
        if (
          isMountedRef.current &&
          storageRefreshSeqRef.current === requestSeq
        ) {
          isLoadingStorageDiagnosticsRef.current = false;
          setIsLoadingStorageDiagnostics(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [driveSyncRootsRepo, logger, seriesRepo, syncDiagnosticsFromLogger],
  );

  const isStorageActionBlocked = useCallback(
    () =>
      isLoadingStorageDiagnosticsRef.current ||
      isClearingStorageCacheRef.current ||
      isRestoringBackupRef.current ||
      isSyncingRef.current ||
      isBackBlockedRef.current,
    [],
  );

  const handleRefreshStorageDiagnostics = useCallback(() => {
    if (isStorageActionBlocked()) {
      return;
    }
    void runStorageDiagnosticsRefresh({ clearNotices: true });
  }, [isStorageActionBlocked, runStorageDiagnosticsRefresh]);

  const handleOpenStorageCacheClearModal = useCallback(() => {
    if (isStorageActionBlocked()) {
      return;
    }
    setStorageDiagnosticsFeedbackMessage(null);
    setStorageDiagnosticsErrorMessage(null);
    setIsCacheClearModalOpen(true);
  }, [isStorageActionBlocked]);

  const handleCloseStorageCacheClearModal = useCallback(() => {
    if (isClearingStorageCacheRef.current) {
      return;
    }
    setIsCacheClearModalOpen(false);
  }, []);

  const handleConfirmClearStorageCache = useCallback(async () => {
    if (isClearingStorageCacheRef.current) {
      return;
    }
    isClearingStorageCacheRef.current = true;
    isBackBlockedRef.current = true;
    setIsClearingStorageCache(true);
    setStorageDiagnosticsFeedbackMessage(null);
    setStorageDiagnosticsErrorMessage(null);

    coverExtractionScheduler.pause("storage-maintenance");
    cloudBackupScheduler.pause("storage-maintenance");
    coverBackupScheduler.pause("storage-maintenance");
    let clearResult: {
      readonly clearedCoverCount: number;
      readonly clearedZipCount: number;
    } | null = null;
    try {
      await coverBackupScheduler.waitForIdle();
      try {
        await coverBackupScheduler.clearPendingRestore();
        const clearedCoverCount = await volumesRepo.clearAllCoverBlobs();
        const clearedZipCount = await zipIndexCacheRepo.clearAll();
        logger.info(
          "storage",
          `Storage cache cleared (covers=${clearedCoverCount}, zipCache=${clearedZipCount})`,
        );
        clearResult = { clearedCoverCount, clearedZipCount };
      } catch (error: unknown) {
        logger.warn(
          "storage",
          "ストレージキャッシュのクリアに失敗しました",
          classifyDatabaseOpenError(error).errorCode,
        );
      }

      try {
        await coverExtractionScheduler.syncQueue();
      } catch (syncError: unknown) {
        logger.warn(
          "storage",
          "キャッシュクリア後の表紙抽出キュー同期に失敗しました",
          classifyDatabaseOpenError(syncError).errorCode,
        );
      }

      await refreshStorageDiagnostics({
        driveSyncRootsRepo,
        seriesRepo,
        logger,
        isStillActive: () => isMountedRef.current,
      });

      if (!isMountedRef.current) {
        return;
      }
      setIsCacheClearModalOpen(false);
      if (clearResult !== null) {
        setStorageDiagnosticsFeedbackMessage(
          `キャッシュをクリアしました（表紙 ${clearResult.clearedCoverCount} 冊 / ZIP 目次 ${clearResult.clearedZipCount} 件）。`,
        );
      } else {
        setStorageDiagnosticsErrorMessage(
          "キャッシュのクリアに失敗しました。しばらく時間をおいて再試行してください。",
        );
      }
    } finally {
      coverExtractionScheduler.resume("storage-maintenance");
      cloudBackupScheduler.resume("storage-maintenance");
      coverBackupScheduler.resume("storage-maintenance");
      if (isMountedRef.current) {
        isClearingStorageCacheRef.current = false;
        setIsClearingStorageCache(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    cloudBackupScheduler,
    coverBackupScheduler,
    coverExtractionScheduler,
    driveSyncRootsRepo,
    logger,
    seriesRepo,
    syncDiagnosticsFromLogger,
    volumesRepo,
    zipIndexCacheRepo,
  ]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      addInputAbortRef.current?.abort();
      addInputAbortRef.current = null;
      pickerAbortRef.current?.abort();
      pickerAbortRef.current = null;
      backupListAbortRef.current?.abort();
      backupListAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    setBackBlocked(isBackBlocked);
    return () => {
      setBackBlocked(false);
    };
  }, [isBackBlocked, setBackBlocked]);

  useEffect(() => {
    if (initialSnapshot !== undefined) {
      return;
    }

    let isActive = true;
    const mountAuthEpoch = authFlowEpochRef.current;

    const unsubscribe = googleAuthBridge.subscribeSession((nextSession) => {
      if (isAuthBusyRef.current || isAuthorizingAppDataScopeRef.current) {
        return;
      }
      syncRecoveryStateForSession(nextSession);
      if (nextSession === null) {
        setAuthStatus("unlinked");
        setAuthEmail(null);
        setHasAppDataScope(false);
      } else {
        setAuthStatus("connected");
        setAuthEmail(nextSession.email);
        setHasAppDataScope(nextSession.hasAppDataScope);
        setAuthErrorMessage(null);
      }
      syncDiagnosticsFromLogger();
    });

    if (googleAuthBridge.getCachedSession() === null) {
      void googleAuthBridge
        .getSession()
        .then((session) => {
          if (!isActive || authFlowEpochRef.current !== mountAuthEpoch) {
            return;
          }
          syncRecoveryStateForSession(session);
          if (session !== null) {
            setAuthStatus("connected");
            setAuthEmail(session.email);
            setHasAppDataScope(session.hasAppDataScope);
            setAuthErrorMessage(null);
          }
          syncDiagnosticsFromLogger();
        })
        .catch((error: unknown) => {
          if (!isActive || authFlowEpochRef.current !== mountAuthEpoch) {
            return;
          }
          logger.warn(
            "oauth",
            "Google セッションの確認に失敗しました",
            formatErrorMessage(error),
          );
          syncDiagnosticsFromLogger();
        });
    }

    void hydrateLastSyncedAt(driveSyncMetaRepo, logger);

    const initialRootsSeq = rootsMutationSeqRef.current;
    void driveSyncRootsRepo
      .listActive()
      .then((roots) => {
        if (!isActive || rootsMutationSeqRef.current !== initialRootsSeq) {
          return;
        }
        setSyncRoots(roots);
      })
      .catch((error: unknown) => {
        if (!isActive || rootsMutationSeqRef.current !== initialRootsSeq) {
          return;
        }
        logger.warn(
          "settings",
          "登録済みルートフォルダの読み込みに失敗しました",
          formatErrorMessage(error),
        );
        setSyncRootsErrorMessage(
          "登録済みルートフォルダの読み込みに失敗しました。",
        );
        syncDiagnosticsFromLogger();
      });

    const initialMetadataSeq = metadataSettingsMutationSeqRef.current;
    void metadataSettingsRepo
      .getSettings()
      .then((settings) => {
        if (
          !isActive ||
          metadataSettingsMutationSeqRef.current !== initialMetadataSeq
        ) {
          return;
        }
        setHasGoogleBooksApiKey(settings.googleBooksApiKey !== null);
      })
      .catch((error: unknown) => {
        if (
          !isActive ||
          metadataSettingsMutationSeqRef.current !== initialMetadataSeq
        ) {
          return;
        }
        logger.warn(
          "settings",
          "書誌 API 設定の読み込みに失敗しました",
          formatErrorMessage(error),
        );
        setMetadataSettingsErrorMessage(
          "書誌 API 設定の読み込みに失敗しました。",
        );
        syncDiagnosticsFromLogger();
      });

    const finishReaderSettingsLoading = () => {
      isLoadingReaderSettingsRef.current = false;
      setIsLoadingReaderSettings(false);
    };
    const initialReaderSettingsSeq = readerSettingsMutationSeqRef.current;
    isLoadingReaderSettingsRef.current = true;
    setIsLoadingReaderSettings(true);
    void readerSettingsRepo
      .getDefaultSettingsBundle()
      .then((bundle) => {
        if (
          !isActive ||
          readerSettingsMutationSeqRef.current !== initialReaderSettingsSeq
        ) {
          return;
        }
        setReaderDefaultSettings(normalizeReaderSettings(bundle.settings));
        setReaderInputSettings(normalizeReaderInputSettings(bundle.input));
        finishReaderSettingsLoading();
      })
      .catch((error: unknown) => {
        if (
          !isActive ||
          readerSettingsMutationSeqRef.current !== initialReaderSettingsSeq
        ) {
          return;
        }
        reportSettingsWarning(
          logger,
          "リーダー既定設定の読み込みに失敗しました",
          error,
          setReaderSettingsErrorMessage,
          "リーダー既定設定の読み込みに失敗しました。",
        );
        syncDiagnosticsFromLogger();
        finishReaderSettingsLoading();
      });

    const finishCloudBackupSettingsLoading = () => {
      isLoadingCloudBackupSettingsRef.current = false;
      setIsLoadingCloudBackupSettings(false);
    };
    const initialCloudBackupSettingsSeq =
      cloudBackupSettingsMutationSeqRef.current;
    isLoadingCloudBackupSettingsRef.current = true;
    setIsLoadingCloudBackupSettings(true);
    void cloudBackupSettingsRepo
      .getSettings()
      .then((settings) => {
        if (
          !isActive ||
          cloudBackupSettingsMutationSeqRef.current !==
            initialCloudBackupSettingsSeq
        ) {
          return;
        }
        setAutoBackupEnabled(settings.autoBackupEnabled);
        setIncludeSecretWings(settings.includeSecretWings);
        setCoverBackupEnabled(settings.coverBackupEnabled);
        if (!coverBackupStoreAuthoritativeRef.current) {
          setHydratedCoverBackupSummary(toCoverBackupSummary(settings));
        }
        const lastSuccess = toBackupLastSuccessSummary(settings);
        if (lastSuccess !== null) {
          const currentAccountKey = backupListAccountKeyRef.current;
          if (
            currentAccountKey !== null &&
            confirmedEmptyBackupListAccountKeyRef.current ===
              currentAccountKey &&
            !isRestoringBackupRef.current &&
            !isRunningManualBackupRef.current
          ) {
            clearBackupBaselineIfIdle();
          } else {
            updateHydratedBackupLastSuccess(lastSuccess);
          }
        }
        finishCloudBackupSettingsLoading();
      })
      .catch((error: unknown) => {
        if (
          !isActive ||
          cloudBackupSettingsMutationSeqRef.current !==
            initialCloudBackupSettingsSeq
        ) {
          return;
        }
        reportSettingsWarning(
          logger,
          "バックアップ設定の読み込みに失敗しました",
          error,
          setCloudBackupErrorMessage,
          "バックアップ設定の読み込みに失敗しました。",
        );
        syncDiagnosticsFromLogger();
        finishCloudBackupSettingsLoading();
      });

    void runStorageDiagnosticsRefresh();

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [
    clearBackupBaselineIfIdle,
    cloudBackupSettingsRepo,
    driveSyncMetaRepo,
    driveSyncRootsRepo,
    googleAuthBridge,
    hydrateLastSyncedAt,
    initialSnapshot,
    logger,
    metadataSettingsRepo,
    readerSettingsRepo,
    runStorageDiagnosticsRefresh,
    syncDiagnosticsFromLogger,
    updateHydratedBackupLastSuccess,
  ]);

  useEffect(() => {
    const previousCount = prevCompletedSyncCountRef.current;
    prevCompletedSyncCountRef.current = storeCompletedSyncCount;
    if (hasSnapshot || storeCompletedSyncCount <= previousCount) {
      return;
    }
    void runStorageDiagnosticsRefresh();
  }, [hasSnapshot, runStorageDiagnosticsRefresh, storeCompletedSyncCount]);

  useEffect(() => {
    const previousRevision = prevCoverBackupSnapshotRevisionRef.current;
    const previousPhase = prevCoverBackupPhaseRef.current;
    const previousMode = prevCoverBackupModeRef.current;
    const previousPauseReasonsKey = prevCoverBackupPauseReasonsKeyRef.current;
    prevCoverBackupSnapshotRevisionRef.current =
      storeCoverBackupSnapshotRevision;
    prevCoverBackupPhaseRef.current = storeCoverBackupPhase;
    prevCoverBackupModeRef.current = storeCoverBackupMode;
    prevCoverBackupPauseReasonsKeyRef.current = storeCoverBackupPauseReasonsKey;

    if (hasSnapshot || previousRevision === storeCoverBackupSnapshotRevision) {
      return;
    }
    if (
      storeCoverBackupLastSuccessAt !== null ||
      (previousRevision > 0 &&
        storeCoverBackupPhase === "idle" &&
        previousPauseReasonsKey === storeCoverBackupPauseReasonsKey)
    ) {
      coverBackupStoreAuthoritativeRef.current = true;
      setHydratedCoverBackupSummary(null);
    }
    if (storeCoverBackupPhase === "error") {
      setCoverBackupFeedbackMessage(null);
      return;
    }
    if (
      storeCoverBackupPhase === "idle" &&
      !cancelCoverBackupRequestedRef.current &&
      !isDeletingCloudCoversRef.current
    ) {
      if (previousPhase === "uploading" && previousMode === "manual") {
        setCoverBackupFeedbackMessage("表紙のバックアップが完了しました。");
      } else if (
        previousPhase === "restoring" &&
        !storeCoverBackupPendingRestore
      ) {
        setCoverBackupFeedbackMessage("クラウドからの表紙復元が完了しました。");
      }
    }
  }, [
    hasSnapshot,
    storeCoverBackupLastSuccessAt,
    storeCoverBackupMode,
    storeCoverBackupPauseReasonsKey,
    storeCoverBackupPendingRestore,
    storeCoverBackupPhase,
    storeCoverBackupSnapshotRevision,
  ]);

  const handleCloseFolderPicker = useCallback(() => {
    if (isSavingSyncRootRef.current) {
      return;
    }
    pickerEpochRef.current += 1;
    pickerAbortRef.current?.abort();
    pickerAbortRef.current = null;
    setIsPickerOpen(false);
    setIsPickerLoading(false);
    setIsPickerLoadingMore(false);
    setPickerErrorMessage(null);
  }, []);

  const handleCloseRestoreBackupModal = useCallback(() => {
    if (isRestoringBackupRef.current) {
      return;
    }
    setRestoreTarget(null);
  }, []);

  const handleCloseCoverDeleteModal = useCallback(() => {
    if (isDeletingCloudCoversRef.current) {
      return;
    }
    setIsCoverDeleteModalOpen(false);
  }, []);

  const activeModalCloseHandler = isPickerOpen
    ? handleCloseFolderPicker
    : isCacheClearModalOpen
      ? handleCloseStorageCacheClearModal
      : restoreTarget !== null
        ? handleCloseRestoreBackupModal
        : isCoverDeleteModalOpen
          ? handleCloseCoverDeleteModal
          : null;

  useEffect(() => {
    if (activeModalCloseHandler === null) {
      onRegisterModalBack?.(null);
      return;
    }
    onRegisterModalBack?.(activeModalCloseHandler);
    return () => {
      onRegisterModalBack?.(null);
    };
  }, [activeModalCloseHandler, onRegisterModalBack]);

  useEffect(() => {
    if (activeModalCloseHandler === null) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isBackBlockedRef.current) {
        return;
      }
      event.preventDefault();
      activeModalCloseHandler();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeModalCloseHandler]);

  const handleSignIn = useCallback(async () => {
    if (isAuthBusyRef.current || isBackBlockedRef.current) {
      return;
    }
    isAuthBusyRef.current = true;
    authFlowEpochRef.current += 1;
    setAuthStatus("signing-in");
    setAuthErrorMessage(null);

    try {
      const session = await googleAuthBridge.signIn();
      if (!isMountedRef.current) {
        return;
      }
      syncRecoveryStateForSession(session);
      setAuthStatus("connected");
      setAuthEmail(session.email);
      setHasAppDataScope(session.hasAppDataScope);
      setAuthErrorMessage(null);
      resetCloudBackupSessionUiState();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      syncRecoveryStateForSession(null);
      const authError = toGoogleAuthError(
        error,
        "Google アカウント連携に失敗しました",
      );
      if (authError.code === "AUTH_CANCELLED") {
        logger.info("oauth", "Google アカウント連携がキャンセルされました");
        setAuthStatus("unlinked");
        setAuthEmail(null);
        setHasAppDataScope(false);
        setAuthErrorMessage(null);
      } else {
        logger.error(
          "oauth",
          "Google アカウント連携に失敗しました",
          authError.message,
        );
        setAuthStatus("unlinked");
        setAuthEmail(null);
        setHasAppDataScope(false);
        setAuthErrorMessage(formatAuthErrorMessage(authError));
      }
    } finally {
      if (isMountedRef.current) {
        isAuthBusyRef.current = false;
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    googleAuthBridge,
    logger,
    resetCloudBackupSessionUiState,
    syncDiagnosticsFromLogger,
  ]);

  const handleSignOut = useCallback(async () => {
    if (
      isAuthBusyRef.current ||
      isAuthorizingAppDataScopeRef.current ||
      isSyncingRef.current ||
      isBackBlockedRef.current
    ) {
      return;
    }
    isAuthBusyRef.current = true;
    authFlowEpochRef.current += 1;
    setAuthStatus("signing-out");
    setAuthErrorMessage(null);

    try {
      await googleAuthBridge.signOut();
      if (!isMountedRef.current) {
        return;
      }
      syncRecoveryStateForSession(null);
      setAuthStatus("unlinked");
      setAuthEmail(null);
      setHasAppDataScope(false);
      setAuthErrorMessage(null);
      resetCloudBackupSessionUiState();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      const authError = toGoogleAuthError(
        error,
        "Google アカウントの連携解除に失敗しました",
      );
      logger.error(
        "oauth",
        "Google アカウントの連携解除に失敗しました",
        authError.message,
      );
      const latestSession = googleAuthBridge.getCachedSession();
      syncRecoveryStateForSession(latestSession);
      if (latestSession === null) {
        setAuthStatus("unlinked");
        setAuthEmail(null);
        setHasAppDataScope(false);
      } else {
        setAuthStatus("connected");
        setAuthEmail(latestSession.email);
        setHasAppDataScope(latestSession.hasAppDataScope);
      }
      setAuthErrorMessage(authError.message);
    } finally {
      if (isMountedRef.current) {
        isAuthBusyRef.current = false;
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    googleAuthBridge,
    logger,
    resetCloudBackupSessionUiState,
    syncDiagnosticsFromLogger,
  ]);

  const handleChangeFolderInput = useCallback((value: string) => {
    setFolderInput(value);
    setSyncRootsErrorMessage(null);
  }, []);

  const syncBackgroundQueues = useCallback(() => {
    void coverExtractionScheduler.syncQueue();
    void metadataEnrichmentScheduler.syncQueue();
  }, [coverExtractionScheduler, metadataEnrichmentScheduler]);

  const isRootMutationBlocked = useCallback(
    () =>
      isAuthBusyRef.current ||
      isSyncingRef.current ||
      isSavingSyncRootRef.current ||
      isClearingStorageCacheRef.current ||
      isRunningManualBackupRef.current ||
      isSavingCloudBackupSettingsRef.current ||
      isRestoringBackupRef.current ||
      isDeletingCloudCoversRef.current ||
      isAuthorizingAppDataScopeRef.current,
    [],
  );

  const handleAddFolderByInput = useCallback(async () => {
    if (isRootMutationBlocked() || authStatusRef.current !== "connected") {
      return;
    }

    const folderId = parseDriveFolderInput(folderInputRef.current);
    if (folderId === null) {
      logger.warn(
        "settings",
        "無効な Google Drive フォルダ URL / ID が入力されました",
      );
      setSyncRootsErrorMessage(
        "マイドライブ直下（root）や無効なフォルダ URL / ID は登録できません。",
      );
      syncDiagnosticsFromLogger();
      return;
    }

    isSavingSyncRootRef.current = true;
    setIsSubmittingRoot(true);
    setSyncRootsErrorMessage(null);
    rootsMutationSeqRef.current += 1;

    const controller = new AbortController();
    addInputAbortRef.current = controller;

    try {
      const metadata = await driveFolderClient.resolveFolderById(
        folderId,
        controller.signal,
      );
      if (!isMountedRef.current) {
        return;
      }
      await driveSyncRootsRepo.upsertRoot({
        folderId: metadata.id,
        folderName: metadata.name,
      });
      if (!isMountedRef.current) {
        return;
      }
      const nextRoots = await driveSyncRootsRepo.listActive();
      if (!isMountedRef.current) {
        return;
      }
      setSyncRoots(nextRoots);
      setFolderInput("");
      syncBackgroundQueues();
      cloudBackupScheduler.notifyDataChanged();
      void runStorageDiagnosticsRefresh();
    } catch (error: unknown) {
      if (!isMountedRef.current || isAbortError(error)) {
        return;
      }
      logger.warn(
        "settings",
        "ルートフォルダの検証または登録に失敗しました",
        formatErrorMessage(error),
      );
      setSyncRootsErrorMessage(formatDriveErrorMessage(error));
    } finally {
      if (addInputAbortRef.current === controller) {
        addInputAbortRef.current = null;
      }
      if (isMountedRef.current) {
        isSavingSyncRootRef.current = false;
        setIsSubmittingRoot(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    cloudBackupScheduler,
    driveFolderClient,
    driveSyncRootsRepo,
    isRootMutationBlocked,
    logger,
    runStorageDiagnosticsRefresh,
    syncBackgroundQueues,
    syncDiagnosticsFromLogger,
  ]);

  const handleToggleRootEnabled = useCallback(
    async (folderId: string, nextEnabled: boolean) => {
      if (isRootMutationBlocked()) {
        return;
      }
      isSavingSyncRootRef.current = true;
      setIsMutatingSyncRoot(true);
      rootsMutationSeqRef.current += 1;
      const previousRoots = syncRootsRef.current;

      setSyncRoots((prev) =>
        prev.map((root) =>
          root.folderId === folderId
            ? { ...root, enabled: nextEnabled ? 1 : 0 }
            : root,
        ),
      );
      setSyncRootsErrorMessage(null);

      try {
        await driveSyncRootsRepo.setEnabled(folderId, nextEnabled);
        if (!isMountedRef.current) {
          return;
        }
        const nextRoots = await driveSyncRootsRepo.listActive();
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(nextRoots);
        syncBackgroundQueues();
        cloudBackupScheduler.notifyDataChanged();
        coverBackupScheduler.notifyCoversChanged();
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(previousRoots);
        logger.warn(
          "settings",
          "ルートフォルダの有効状態更新に失敗しました",
          formatErrorMessage(error),
        );
        setSyncRootsErrorMessage(
          "ルートフォルダの有効状態更新に失敗しました。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingSyncRootRef.current = false;
          setIsMutatingSyncRoot(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      cloudBackupScheduler,
      coverBackupScheduler,
      driveSyncRootsRepo,
      isRootMutationBlocked,
      logger,
      syncBackgroundQueues,
      syncDiagnosticsFromLogger,
    ],
  );

  const handleToggleRootMetadataFetch = useCallback(
    async (folderId: string, nextEnabled: boolean) => {
      if (isRootMutationBlocked()) {
        return;
      }
      isSavingSyncRootRef.current = true;
      setIsMutatingSyncRoot(true);
      rootsMutationSeqRef.current += 1;
      const previousRoots = syncRootsRef.current;

      setSyncRoots((prev) =>
        prev.map((root) =>
          root.folderId === folderId
            ? { ...root, metadataFetchEnabled: nextEnabled ? 1 : 0 }
            : root,
        ),
      );
      setSyncRootsErrorMessage(null);

      try {
        await driveSyncRootsRepo.setMetadataFetchEnabled(folderId, nextEnabled);
        if (!isMountedRef.current) {
          return;
        }
        const nextRoots = await driveSyncRootsRepo.listActive();
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(nextRoots);
        void metadataEnrichmentScheduler.syncQueue();
        cloudBackupScheduler.notifyDataChanged();
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(previousRoots);
        logger.warn(
          "settings",
          "ルートフォルダの書誌連携設定更新に失敗しました",
          formatErrorMessage(error),
        );
        setSyncRootsErrorMessage(
          "ルートフォルダの書誌連携設定更新に失敗しました。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingSyncRootRef.current = false;
          setIsMutatingSyncRoot(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      cloudBackupScheduler,
      driveSyncRootsRepo,
      isRootMutationBlocked,
      logger,
      metadataEnrichmentScheduler,
      syncDiagnosticsFromLogger,
    ],
  );

  const handleToggleRootSecret = useCallback(
    async (folderId: string, nextSecret: boolean) => {
      if (isRootMutationBlocked()) {
        return;
      }
      isSavingSyncRootRef.current = true;
      setIsMutatingSyncRoot(true);
      rootsMutationSeqRef.current += 1;
      const previousRoots = syncRootsRef.current;

      setSyncRoots((prev) =>
        prev.map((root) =>
          root.folderId === folderId
            ? {
                ...root,
                isSecret: nextSecret ? 1 : 0,
                ...(nextSecret ? { metadataFetchEnabled: 0 as const } : {}),
              }
            : root,
        ),
      );
      setSyncRootsErrorMessage(null);

      try {
        const updated = await driveSyncRootsRepo.setSecret(
          folderId,
          nextSecret,
        );
        if (!isMountedRef.current) {
          return;
        }
        if (updated === null) {
          setSyncRoots(previousRoots);
          logger.warn(
            "settings",
            "シークレット館設定の更新対象ルートフォルダが見つかりませんでした",
            folderId,
          );
          setSyncRootsErrorMessage(
            "シークレット館設定の更新に失敗しました（対象フォルダが見つかりません）。",
          );
          return;
        }
        const nextRoots = await driveSyncRootsRepo.listActive();
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(nextRoots);
        void metadataEnrichmentScheduler.syncQueue();
        cloudBackupScheduler.notifyDataChanged();
        coverBackupScheduler.notifyCoversChanged();
        if (!hasAnySecretRoot(nextRoots)) {
          hideSecretMode();
        }
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(previousRoots);
        logger.warn(
          "settings",
          "ルートフォルダのシークレット館設定更新に失敗しました",
          formatErrorMessage(error),
        );
        setSyncRootsErrorMessage(
          "ルートフォルダのシークレット館設定更新に失敗しました。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingSyncRootRef.current = false;
          setIsMutatingSyncRoot(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      cloudBackupScheduler,
      coverBackupScheduler,
      driveSyncRootsRepo,
      hideSecretMode,
      isRootMutationBlocked,
      logger,
      metadataEnrichmentScheduler,
      syncDiagnosticsFromLogger,
    ],
  );

  const handleToggleWingEditor = useCallback(
    (folderId: string | null) => {
      if (isRootMutationBlocked()) {
        return;
      }
      setSyncRootsErrorMessage(null);
      setEditingWingFolderId(folderId);
    },
    [isRootMutationBlocked],
  );

  const handleUpdateWingSettings = useCallback(
    async (folderId: string, input: UpdateWingSettingsInput) => {
      if (isRootMutationBlocked()) {
        return;
      }
      isSavingSyncRootRef.current = true;
      setIsSavingWingSettings(true);
      rootsMutationSeqRef.current += 1;
      const previousRoots = syncRootsRef.current;

      setSyncRoots((prev) =>
        prev.map((root) =>
          root.folderId === folderId
            ? {
                ...root,
                displayName: input.displayName,
                iconPreset: input.iconPreset,
                themePreset: input.themePreset,
              }
            : root,
        ),
      );
      setSyncRootsErrorMessage(null);

      try {
        const updated = await driveSyncRootsRepo.updateWingSettings(
          folderId,
          input,
        );
        if (!isMountedRef.current) {
          return;
        }
        if (updated === null) {
          setSyncRoots(previousRoots);
          logger.warn(
            "settings",
            "館設定の更新対象ルートフォルダが見つかりませんでした",
            folderId,
          );
          setSyncRootsErrorMessage(
            "館設定の保存に失敗しました（対象フォルダが見つかりません）。",
          );
          return;
        }
        const nextRoots = await driveSyncRootsRepo.listActive();
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(nextRoots);
        setEditingWingFolderId(null);
        cloudBackupScheduler.notifyDataChanged();
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(previousRoots);
        logger.warn(
          "settings",
          "館設定の保存に失敗しました",
          formatErrorMessage(error),
        );
        setSyncRootsErrorMessage("館設定の保存に失敗しました。");
      } finally {
        if (isMountedRef.current) {
          isSavingSyncRootRef.current = false;
          setIsSavingWingSettings(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      cloudBackupScheduler,
      driveSyncRootsRepo,
      isRootMutationBlocked,
      logger,
      syncDiagnosticsFromLogger,
    ],
  );

  const handleRemoveRoot = useCallback(
    async (folderId: string) => {
      if (isRootMutationBlocked()) {
        return;
      }
      isSavingSyncRootRef.current = true;
      setIsMutatingSyncRoot(true);
      rootsMutationSeqRef.current += 1;
      const previousRoots = syncRootsRef.current;

      setSyncRoots((prev) => prev.filter((root) => root.folderId !== folderId));
      setSyncRootsErrorMessage(null);

      try {
        await driveSyncRootsRepo.removeRoot(folderId);
        coverExtractionScheduler.pause("storage-maintenance");
        cloudBackupScheduler.pause("storage-maintenance");
        coverBackupScheduler.pause("storage-maintenance");
        try {
          await coverBackupScheduler.waitForIdle();
          try {
            await volumesRepo.clearCoverBlobsByRootFolderId(folderId);
          } catch (clearError: unknown) {
            logger.warn(
              "storage",
              "ルート解除時の表紙キャッシュ解放に失敗しました",
              classifyDatabaseOpenError(clearError).errorCode,
            );
          }
          await coverExtractionScheduler.syncQueue();
          void metadataEnrichmentScheduler.syncQueue();
          await refreshStorageDiagnostics({
            driveSyncRootsRepo,
            seriesRepo,
            logger,
            isStillActive: () => isMountedRef.current,
          });
        } finally {
          coverExtractionScheduler.resume("storage-maintenance");
          cloudBackupScheduler.resume("storage-maintenance");
          coverBackupScheduler.resume("storage-maintenance");
        }
        cloudBackupScheduler.notifyDataChanged();
        coverBackupScheduler.notifyCoversChanged();
        if (!isMountedRef.current) {
          return;
        }
        const nextRoots = await driveSyncRootsRepo.listActive();
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(nextRoots);
        setEditingWingFolderId((prev) => (prev === folderId ? null : prev));
        if (!hasAnySecretRoot(nextRoots)) {
          hideSecretMode();
        }
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(previousRoots);
        logger.warn(
          "settings",
          "ルートフォルダの削除に失敗しました",
          formatErrorMessage(error),
        );
        setSyncRootsErrorMessage("ルートフォルダの削除に失敗しました。");
      } finally {
        if (isMountedRef.current) {
          isSavingSyncRootRef.current = false;
          setIsMutatingSyncRoot(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      cloudBackupScheduler,
      coverBackupScheduler,
      coverExtractionScheduler,
      driveSyncRootsRepo,
      hideSecretMode,
      isRootMutationBlocked,
      logger,
      metadataEnrichmentScheduler,
      seriesRepo,
      syncDiagnosticsFromLogger,
      volumesRepo,
    ],
  );

  const loadFolderPage = useCallback(
    async (
      parentFolderId: string,
      options: { readonly pageToken?: string; readonly append?: boolean } = {},
    ) => {
      pickerEpochRef.current += 1;
      const requestEpoch = pickerEpochRef.current;
      pickerAbortRef.current?.abort();
      const controller = new AbortController();
      pickerAbortRef.current = controller;

      const append = options.append === true;
      if (append) {
        setIsPickerLoadingMore(true);
      } else {
        setIsPickerLoading(true);
        setIsPickerLoadingMore(false);
        setPickerFolders([]);
        setPickerNextPageToken(null);
      }
      setPickerErrorMessage(null);

      try {
        const page = await driveFolderClient.listChildFolders(parentFolderId, {
          ...(options.pageToken !== undefined
            ? { pageToken: options.pageToken }
            : {}),
          signal: controller.signal,
        });
        if (!isMountedRef.current || pickerEpochRef.current !== requestEpoch) {
          return;
        }
        setPickerFolders((prev) =>
          append ? [...prev, ...page.folders] : page.folders,
        );
        setPickerNextPageToken(page.nextPageToken);
      } catch (error: unknown) {
        if (
          !isMountedRef.current ||
          pickerEpochRef.current !== requestEpoch ||
          isAbortError(error)
        ) {
          return;
        }
        logger.warn(
          "settings",
          "Google Drive フォルダ一覧の取得に失敗しました",
          formatErrorMessage(error),
        );
        setPickerErrorMessage(formatDriveErrorMessage(error));
      } finally {
        if (pickerAbortRef.current === controller) {
          pickerAbortRef.current = null;
        }
        if (isMountedRef.current && pickerEpochRef.current === requestEpoch) {
          setIsPickerLoading(false);
          setIsPickerLoadingMore(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [driveFolderClient, logger, syncDiagnosticsFromLogger],
  );

  const handleOpenFolderPicker = useCallback(() => {
    if (isRootMutationBlocked() || authStatusRef.current !== "connected") {
      return;
    }
    setIsPickerOpen(true);
    setPickerBreadcrumbs([ROOT_BREADCRUMB]);
    void loadFolderPage(ROOT_BREADCRUMB.id);
  }, [isRootMutationBlocked, loadFolderPage]);

  const handleNavigateBreadcrumb = useCallback(
    (index: number) => {
      if (
        isSavingSyncRootRef.current ||
        index < 0 ||
        index >= pickerBreadcrumbsRef.current.length - 1
      ) {
        return;
      }
      const nextBreadcrumbs = pickerBreadcrumbsRef.current.slice(0, index + 1);
      setPickerBreadcrumbs(nextBreadcrumbs);
      const target = nextBreadcrumbs[nextBreadcrumbs.length - 1];
      void loadFolderPage(target.id);
    },
    [loadFolderPage],
  );

  const handleOpenFolder = useCallback(
    (folder: DriveFolderMetadata) => {
      if (isSavingSyncRootRef.current) {
        return;
      }
      const nextBreadcrumbs = [
        ...pickerBreadcrumbsRef.current,
        { id: folder.id, name: folder.name },
      ];
      setPickerBreadcrumbs(nextBreadcrumbs);
      void loadFolderPage(folder.id);
    },
    [loadFolderPage],
  );

  const handleLoadMore = useCallback(() => {
    const token = pickerNextPageTokenRef.current;
    if (token === null || isSavingSyncRootRef.current) {
      return;
    }
    const current =
      pickerBreadcrumbsRef.current[pickerBreadcrumbsRef.current.length - 1];
    void loadFolderPage(current.id, { pageToken: token, append: true });
  }, [loadFolderPage]);

  const savePickedFolder = useCallback(
    async (folder: DriveFolderMetadata) => {
      if (isSavingSyncRootRef.current) {
        return;
      }
      if (folder.id.trim().toLowerCase() === "root") {
        setPickerErrorMessage("マイドライブ直下（root）は登録できません。");
        return;
      }

      isSavingSyncRootRef.current = true;
      setIsPickerSaving(true);
      setPickerErrorMessage(null);
      rootsMutationSeqRef.current += 1;

      try {
        await driveSyncRootsRepo.upsertRoot({
          folderId: folder.id,
          folderName: folder.name,
        });
        if (!isMountedRef.current) {
          return;
        }
        const nextRoots = await driveSyncRootsRepo.listActive();
        if (!isMountedRef.current) {
          return;
        }
        setSyncRoots(nextRoots);
        syncBackgroundQueues();
        cloudBackupScheduler.notifyDataChanged();
        void runStorageDiagnosticsRefresh();
        pickerEpochRef.current += 1;
        pickerAbortRef.current?.abort();
        pickerAbortRef.current = null;
        setIsPickerOpen(false);
        setIsPickerLoading(false);
        setIsPickerLoadingMore(false);
        setSyncRootsErrorMessage(null);
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        logger.warn(
          "settings",
          "選択フォルダの保存に失敗しました",
          formatErrorMessage(error),
        );
        setPickerErrorMessage("ルートフォルダの保存に失敗しました。");
      } finally {
        if (isMountedRef.current) {
          isSavingSyncRootRef.current = false;
          setIsPickerSaving(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      cloudBackupScheduler,
      driveSyncRootsRepo,
      logger,
      runStorageDiagnosticsRefresh,
      syncBackgroundQueues,
      syncDiagnosticsFromLogger,
    ],
  );

  const handleSelectFolder = useCallback(
    (folder: DriveFolderMetadata) => {
      void savePickedFolder(folder);
    },
    [savePickedFolder],
  );

  const handleConfirmCurrentFolder = useCallback(() => {
    const current =
      pickerBreadcrumbsRef.current[pickerBreadcrumbsRef.current.length - 1];
    void savePickedFolder({ id: current.id, name: current.name });
  }, [savePickedFolder]);

  const runManualSync = useCallback(
    (forceFullScan: boolean) => {
      void runDriveSync({
        driveSyncEngine,
        forceFullScan,
        logger,
      }).finally(() => {
        if (isMountedRef.current) {
          syncDiagnosticsFromLogger();
        }
      });
    },
    [driveSyncEngine, logger, runDriveSync, syncDiagnosticsFromLogger],
  );

  const handleRunIncrementalSync = useCallback(() => {
    runManualSync(false);
  }, [runManualSync]);

  const handleRunFullScan = useCallback(() => {
    runManualSync(true);
  }, [runManualSync]);

  const handleRetryFailedCovers = useCallback(() => {
    void coverExtractionScheduler.retryFailedCovers();
  }, [coverExtractionScheduler]);

  const handleRetryNotFoundMetadata = useCallback(() => {
    void metadataEnrichmentScheduler.retryNotFoundMetadata();
  }, [metadataEnrichmentScheduler]);

  const handleChangeGoogleBooksApiKeyInput = useCallback((value: string) => {
    if (isRestoringBackupRef.current) {
      return;
    }
    setGoogleBooksApiKeyInput(value);
    setMetadataSettingsFeedbackMessage(null);
    setMetadataSettingsErrorMessage(null);
  }, []);

  const handleSaveGoogleBooksApiKey = useCallback(async () => {
    if (isSavingMetadataSettingsRef.current || isRestoringBackupRef.current) {
      return;
    }
    const trimmed = googleBooksApiKeyInputRef.current.trim();
    if (trimmed.length === 0) {
      return;
    }

    isSavingMetadataSettingsRef.current = true;
    metadataSettingsMutationSeqRef.current += 1;
    setIsSavingMetadataSettings(true);
    setMetadataSettingsFeedbackMessage(null);
    setMetadataSettingsErrorMessage(null);

    try {
      const saved = await metadataSettingsRepo.saveGoogleBooksApiKey(trimmed);
      metadataRequestController.clearCooldown("google-books");
      if (!isMountedRef.current) {
        return;
      }
      setHasGoogleBooksApiKey(saved.googleBooksApiKey !== null);
      setGoogleBooksApiKeyInput("");
      setMetadataSettingsFeedbackMessage(
        "Google Books API キーを端末ローカルに保存しました。",
      );
      logger.info("metadata", "Google Books API キーを保存しました");
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      logger.warn(
        "metadata",
        "Google Books API キーの保存に失敗しました",
        formatErrorMessage(error),
      );
      setMetadataSettingsErrorMessage(
        "Google Books API キーの保存に失敗しました。",
      );
    } finally {
      if (isMountedRef.current) {
        isSavingMetadataSettingsRef.current = false;
        setIsSavingMetadataSettings(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    logger,
    metadataRequestController,
    metadataSettingsRepo,
    syncDiagnosticsFromLogger,
  ]);

  const handleClearGoogleBooksApiKey = useCallback(async () => {
    if (isSavingMetadataSettingsRef.current || isRestoringBackupRef.current) {
      return;
    }

    isSavingMetadataSettingsRef.current = true;
    metadataSettingsMutationSeqRef.current += 1;
    setIsSavingMetadataSettings(true);
    setMetadataSettingsFeedbackMessage(null);
    setMetadataSettingsErrorMessage(null);

    try {
      await metadataSettingsRepo.clearGoogleBooksApiKey();
      metadataRequestController.clearCooldown("google-books");
      if (!isMountedRef.current) {
        return;
      }
      setHasGoogleBooksApiKey(false);
      setGoogleBooksApiKeyInput("");
      setMetadataSettingsFeedbackMessage(
        "Google Books API キーを削除しました（キーレスモードへ復帰）。",
      );
      logger.info("metadata", "Google Books API キーを削除しました");
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      logger.warn(
        "metadata",
        "Google Books API キーの削除に失敗しました",
        formatErrorMessage(error),
      );
      setMetadataSettingsErrorMessage(
        "Google Books API キーの削除に失敗しました。",
      );
    } finally {
      if (isMountedRef.current) {
        isSavingMetadataSettingsRef.current = false;
        setIsSavingMetadataSettings(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    logger,
    metadataRequestController,
    metadataSettingsRepo,
    syncDiagnosticsFromLogger,
  ]);

  const applyLocalReaderSettingsUpdate = useCallback((updater: () => void) => {
    if (
      isLoadingReaderSettingsRef.current ||
      isSavingReaderSettingsRef.current ||
      isRestoringBackupRef.current ||
      isBackBlockedRef.current
    ) {
      return;
    }
    updater();
    setReaderSettingsFeedbackMessage(null);
    setReaderSettingsErrorMessage(null);
  }, []);

  const handleChangeReaderDefaultSettings = useCallback(
    (next: ReaderSettings) => {
      applyLocalReaderSettingsUpdate(() => {
        setReaderDefaultSettings(normalizeReaderSettings(next));
      });
    },
    [applyLocalReaderSettingsUpdate],
  );

  const handleChangeReaderInputSettings = useCallback(
    (next: ReaderInputSettings) => {
      applyLocalReaderSettingsUpdate(() => {
        setReaderInputSettings(normalizeReaderInputSettings(next));
      });
    },
    [applyLocalReaderSettingsUpdate],
  );

  const handleResetReaderDefaultShader = useCallback(() => {
    applyLocalReaderSettingsUpdate(() => {
      setReaderDefaultSettings((prev) =>
        normalizeReaderSettings({
          ...prev,
          shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
        }),
      );
    });
  }, [applyLocalReaderSettingsUpdate]);

  const handleSaveReaderDefaultSettings = useCallback(async () => {
    if (
      isLoadingReaderSettingsRef.current ||
      isSavingReaderSettingsRef.current ||
      isRestoringBackupRef.current ||
      isBackBlockedRef.current
    ) {
      return;
    }
    const targetBundle: ReaderDefaultSettingsBundle = {
      settings: normalizeReaderSettings(readerDefaultSettingsRef.current),
      input: normalizeReaderInputSettings(readerInputSettingsRef.current),
    };
    isSavingReaderSettingsRef.current = true;
    readerSettingsMutationSeqRef.current += 1;
    setIsSavingReaderSettings(true);
    setReaderSettingsFeedbackMessage(null);
    setReaderSettingsErrorMessage(null);

    try {
      const saved =
        await readerSettingsRepo.saveDefaultSettingsBundle(targetBundle);
      if (!isMountedRef.current) {
        return;
      }
      setReaderDefaultSettings(normalizeReaderSettings(saved.settings));
      setReaderInputSettings(normalizeReaderInputSettings(saved.input));
      setReaderSettingsFeedbackMessage("リーダー既定設定を保存しました。");
      logger.info("settings", "リーダー既定設定を保存しました");
      cloudBackupScheduler.notifyDataChanged();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      reportSettingsWarning(
        logger,
        "リーダー既定設定の保存に失敗しました",
        error,
        setReaderSettingsErrorMessage,
        "リーダー既定設定の保存に失敗しました。",
      );
    } finally {
      if (isMountedRef.current) {
        isSavingReaderSettingsRef.current = false;
        setIsSavingReaderSettings(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    cloudBackupScheduler,
    logger,
    readerSettingsRepo,
    syncDiagnosticsFromLogger,
  ]);

  const scrollToCloudBackupSection = useCallback(() => {
    const section = cloudBackupSectionRef.current;
    if (!section) {
      return;
    }
    if (typeof section.scrollIntoView === "function") {
      section.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    section.focus({ preventScroll: true });
  }, []);

  const loadBackupList = useCallback(
    async (options?: { readonly clearBaselineOnEmpty?: boolean }) => {
      if (
        hasSnapshot ||
        authStatusRef.current !== "connected" ||
        !hasAppDataScopeRef.current
      ) {
        return;
      }
      const clearBaselineOnEmpty = options?.clearBaselineOnEmpty ?? true;
      const requestAccountKey = backupListAccountKeyRef.current;
      backupListAbortRef.current?.abort();
      const controller = new AbortController();
      backupListAbortRef.current = controller;
      backupListRequestSeqRef.current += 1;
      const requestSeq = backupListRequestSeqRef.current;
      const initialLastSuccessAt =
        cloudBackupScheduler.getSnapshot().lastSuccessAt;
      isLoadingBackupListRef.current = true;
      setIsLoadingBackupList(true);
      setBackupListErrorMessage(null);

      try {
        const list = await driveAppDataClient.listBackups(controller.signal);
        if (
          !isMountedRef.current ||
          backupListRequestSeqRef.current !== requestSeq ||
          controller.signal.aborted
        ) {
          return;
        }
        setBackupList(list);
        if (list.length > 0 || !clearBaselineOnEmpty) {
          confirmedEmptyBackupListAccountKeyRef.current = null;
        } else if (
          !isRestoringBackupRef.current &&
          !isRunningManualBackupRef.current
        ) {
          const currentSnapshot = cloudBackupScheduler.getSnapshot();
          const hasExistingLastSuccess =
            currentSnapshot.lastSuccessAt !== null ||
            hydratedBackupLastSuccessRef.current !== null;
          if (
            currentSnapshot.phase !== "running" &&
            currentSnapshot.lastSuccessAt === initialLastSuccessAt
          ) {
            confirmedEmptyBackupListAccountKeyRef.current = requestAccountKey;
            if (hasExistingLastSuccess) {
              clearBackupBaselineIfIdle();
            }
          }
        }
      } catch (error: unknown) {
        if (
          !isMountedRef.current ||
          backupListRequestSeqRef.current !== requestSeq ||
          isAbortError(error) ||
          controller.signal.aborted
        ) {
          return;
        }
        const code =
          error instanceof CloudBackupError ? error.code : "NETWORK_ERROR";
        logger.warn("backup", "Backup list fetch failed", `errorCode=${code}`);
        setBackupListErrorMessage(getCloudBackupErrorMessage(code));
      } finally {
        if (backupListAbortRef.current === controller) {
          backupListAbortRef.current = null;
        }
        if (
          isMountedRef.current &&
          backupListRequestSeqRef.current === requestSeq
        ) {
          isLoadingBackupListRef.current = false;
          setIsLoadingBackupList(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      clearBackupBaselineIfIdle,
      cloudBackupScheduler,
      driveAppDataClient,
      hasSnapshot,
      logger,
      syncDiagnosticsFromLogger,
    ],
  );

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    const prevEmail = prevAccountEmailRef.current;
    prevAccountEmailRef.current = authEmail;
    if (prevEmail === null || prevEmail === authEmail) {
      return;
    }
    confirmedEmptyBackupListAccountKeyRef.current = null;
    if (isRestoringBackupRef.current || isDeletingCloudCoversRef.current) {
      pendingAccountSessionResetRef.current = true;
    } else {
      resetCloudBackupSessionUiState();
    }
  }, [authEmail, hasSnapshot, resetCloudBackupSessionUiState]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    const prevAccountKey = prevBackupListAccountKeyRef.current;
    prevBackupListAccountKeyRef.current = backupListAccountKey;
    if (prevAccountKey === backupListAccountKey) {
      return;
    }
    if (prevAccountKey !== null) {
      backupListAbortRef.current?.abort();
      backupListAbortRef.current = null;
      backupListRequestSeqRef.current += 1;
      isLoadingBackupListRef.current = false;
      setIsLoadingBackupList(false);
      setBackupList([]);
      setBackupListErrorMessage(null);
      confirmedEmptyBackupListAccountKeyRef.current = null;
      if (isRestoringBackupRef.current || isDeletingCloudCoversRef.current) {
        pendingAccountSessionResetRef.current = true;
      } else {
        setRestoreTarget(null);
        setIsCoverDeleteModalOpen(false);
        resetCloudBackupSessionUiState();
      }
    }
    if (backupListAccountKey !== null) {
      void loadBackupList();
    }
  }, [
    backupListAccountKey,
    hasSnapshot,
    loadBackupList,
    resetCloudBackupSessionUiState,
  ]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    if (
      useSettingsNavigationIntentStore
        .getState()
        .consumePendingSection("cloud-backup")
    ) {
      scrollToCloudBackupSection();
      if (backupListAccountKeyRef.current !== null) {
        setPendingCloudBackupScrollSync(true);
      }
    }
  }, [hasSnapshot, scrollToCloudBackupSection]);

  useEffect(() => {
    if (hasSnapshot || !pendingCloudBackupScrollSync) {
      return;
    }
    if (
      backupListAccountKey !== null &&
      (isLoadingBackupList ||
        isLoadingBackupListRef.current ||
        effectiveStorageDiagnosticsSnapshot.phase === "initializing")
    ) {
      return;
    }
    setPendingCloudBackupScrollSync(false);
    if (activeModalCloseHandler !== null) {
      return;
    }
    scrollToCloudBackupSection();
  }, [
    activeModalCloseHandler,
    backupListAccountKey,
    effectiveStorageDiagnosticsSnapshot.phase,
    hasSnapshot,
    isLoadingBackupList,
    pendingCloudBackupScrollSync,
    scrollToCloudBackupSection,
  ]);

  const handleRefreshBackupList = useCallback(() => {
    if (
      authStatusRef.current !== "connected" ||
      !hasAppDataScopeRef.current ||
      isLoadingBackupListRef.current ||
      isRestoringBackupRef.current ||
      isSyncingRef.current ||
      isClearingStorageCacheRef.current ||
      isBackBlockedRef.current
    ) {
      return;
    }
    void loadBackupList();
  }, [loadBackupList]);

  const handleSelectRestoreBackup = useCallback(
    (metadata: CloudBackupMetadata) => {
      if (
        authStatusRef.current !== "connected" ||
        !hasAppDataScopeRef.current ||
        isSyncingRef.current ||
        isBackBlockedRef.current ||
        isRestoringBackupRef.current ||
        effectiveBackupPhaseRef.current === "running" ||
        isClearingStorageCacheRef.current ||
        effectiveStoragePhaseRef.current !== "ready" ||
        effectiveStorageHealthKindRef.current === "db-error" ||
        effectiveStorageHealthKindRef.current === "migration-error" ||
        metadata.schemaVersion !== BACKUP_SCHEMA_VERSION
      ) {
        return;
      }
      setCloudBackupFeedbackMessage(null);
      setCloudBackupErrorMessage(null);
      setRestoreTarget(metadata);
    },
    [],
  );

  const handleConfirmRestoreBackup = useCallback(async () => {
    const target = restoreTargetRef.current;
    if (
      target === null ||
      isRestoringBackupRef.current ||
      authStatusRef.current !== "connected" ||
      !hasAppDataScopeRef.current ||
      isSyncingRef.current ||
      isClearingStorageCacheRef.current ||
      effectiveBackupPhaseRef.current === "running" ||
      effectiveStoragePhaseRef.current !== "ready" ||
      effectiveStorageHealthKindRef.current === "db-error" ||
      effectiveStorageHealthKindRef.current === "migration-error" ||
      target.schemaVersion !== BACKUP_SCHEMA_VERSION
    ) {
      return;
    }

    isRestoringBackupRef.current = true;
    isBackBlockedRef.current = true;
    setIsRestoringBackup(true);
    setCloudBackupFeedbackMessage(null);
    setCloudBackupErrorMessage(null);

    try {
      const result = await runCloudBackupRestore({
        metadata: target,
        database: db,
        driveAppDataClient,
        cloudBackupScheduler,
        coverBackupScheduler,
        coverExtractionScheduler,
        metadataEnrichmentScheduler,
        getStorageHealth: getStorageHealthSnapshot,
        hideSecretMode,
        resetBookshelfUiState,
        resetDriveSyncState,
        resetReaderNavigationIntent,
        refreshStorageDiagnostics: () =>
          refreshStorageDiagnostics({
            driveSyncRootsRepo,
            seriesRepo,
            logger,
          }),
        logger,
      });

      useCloudBackupStateStore.getState().clearRecoveryState();
      rootsMutationSeqRef.current += 1;
      readerSettingsMutationSeqRef.current += 1;
      cloudBackupSettingsMutationSeqRef.current += 1;

      if (!isMountedRef.current) {
        return;
      }
      setEditingWingFolderId(null);
      setSyncRootsErrorMessage(null);
      setReaderSettingsFeedbackMessage(null);
      setReaderSettingsErrorMessage(null);
      setCloudBackupFeedbackMessage(
        `バックアップを復元しました（${formatCloudBackupCountLabels(result.counts).join(" / ")}）。本棚へ戻るか、必要に応じて Google Drive 蔵書同期を実行してください（クラウドに表紙バックアップがある場合は裏で表紙を順次復元します）。`,
      );

      const [rootsResult, readerResult, backupSettingsResult] =
        await Promise.allSettled([
          driveSyncRootsRepo.listActive(),
          readerSettingsRepo.getDefaultSettingsBundle(),
          cloudBackupSettingsRepo.getSettings(),
        ]);
      if (!isMountedRef.current) {
        return;
      }
      isLoadingReaderSettingsRef.current = false;
      setIsLoadingReaderSettings(false);
      isLoadingCloudBackupSettingsRef.current = false;
      setIsLoadingCloudBackupSettings(false);
      if (rootsResult.status === "fulfilled") {
        setSyncRoots(rootsResult.value);
      } else {
        logger.warn(
          "backup",
          "Post-restore roots reload failed",
          "reason=roots-reload",
        );
      }
      if (readerResult.status === "fulfilled") {
        setReaderDefaultSettings(
          normalizeReaderSettings(readerResult.value.settings),
        );
        setReaderInputSettings(
          normalizeReaderInputSettings(readerResult.value.input),
        );
      } else {
        logger.warn(
          "backup",
          "Post-restore reader settings reload failed",
          "reason=reader-settings-reload",
        );
      }
      if (backupSettingsResult.status === "fulfilled") {
        const settings = backupSettingsResult.value;
        setAutoBackupEnabled(settings.autoBackupEnabled);
        setIncludeSecretWings(settings.includeSecretWings);
        setCoverBackupEnabled(settings.coverBackupEnabled);
        setHydratedCoverBackupSummary(toCoverBackupSummary(settings));
        updateHydratedBackupLastSuccess(toBackupLastSuccessSummary(settings));
      } else {
        logger.warn(
          "backup",
          "Post-restore backup settings reload failed",
          "reason=backup-settings-reload",
        );
      }
      await loadBackupList();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      const code =
        error instanceof CloudBackupError ? error.code : "RESTORE_FAILED";
      setCloudBackupErrorMessage(getCloudBackupErrorMessage(code));
    } finally {
      isRestoringBackupRef.current = false;
      if (isMountedRef.current) {
        setIsRestoringBackup(false);
        setRestoreTarget(null);
        if (pendingAccountSessionResetRef.current) {
          resetCloudBackupSessionUiState();
        }
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    cloudBackupScheduler,
    cloudBackupSettingsRepo,
    coverBackupScheduler,
    coverExtractionScheduler,
    driveAppDataClient,
    driveSyncRootsRepo,
    hideSecretMode,
    loadBackupList,
    logger,
    metadataEnrichmentScheduler,
    readerSettingsRepo,
    resetCloudBackupSessionUiState,
    seriesRepo,
    syncDiagnosticsFromLogger,
    updateHydratedBackupLastSuccess,
  ]);

  const handleAuthorizeAppDataScope = useCallback(async () => {
    if (
      isAuthBusyRef.current ||
      isAuthorizingAppDataScopeRef.current ||
      isSyncingRef.current ||
      isRunningManualBackupRef.current ||
      isRestoringBackupRef.current ||
      isClearingStorageCacheRef.current ||
      isBackBlockedRef.current ||
      authStatusRef.current !== "connected"
    ) {
      return;
    }
    isAuthorizingAppDataScopeRef.current = true;
    isBackBlockedRef.current = true;
    setIsAuthorizingAppDataScope(true);
    setCloudBackupFeedbackMessage(null);
    setCloudBackupErrorMessage(null);

    try {
      const session = await googleAuthBridge.authorizeAppDataScope();
      if (!isMountedRef.current) {
        return;
      }
      syncRecoveryStateForSession(session);
      setAuthStatus("connected");
      setAuthEmail(session.email);
      setHasAppDataScope(session.hasAppDataScope);
      if (session.hasAppDataScope) {
        setCloudBackupFeedbackMessage("バックアップ権限を許可しました。");
        logger.info("oauth", "Google drive.appdata 権限を許可しました");
      } else {
        setCloudBackupFeedbackMessage(
          "バックアップ権限は許可されませんでした。既存の閲覧・同期は継続できます。",
        );
        logger.info("oauth", "Google drive.appdata 権限は許可されませんでした");
      }
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      const authError = toGoogleAuthError(
        error,
        "バックアップ権限の許可に失敗しました",
      );
      if (authError.code === "AUTH_CANCELLED") {
        logger.info("oauth", "Google drive.appdata 認可がキャンセルされました");
      } else {
        logger.warn(
          "oauth",
          "Google drive.appdata 権限の許可に失敗しました",
          authError.message,
        );
        setCloudBackupErrorMessage(formatAuthErrorMessage(authError));
      }
      const latestSession = googleAuthBridge.getCachedSession();
      syncRecoveryStateForSession(latestSession);
      const nextEmail = latestSession?.email ?? null;
      if (
        prevAccountEmailRef.current !== null &&
        prevAccountEmailRef.current !== nextEmail
      ) {
        confirmedEmptyBackupListAccountKeyRef.current = null;
        updateHydratedBackupLastSuccess(null);
      }
      prevAccountEmailRef.current = nextEmail;
      if (latestSession === null) {
        setAuthStatus("unlinked");
        setAuthEmail(null);
        setHasAppDataScope(false);
      } else {
        setAuthStatus("connected");
        setAuthEmail(latestSession.email);
        setHasAppDataScope(latestSession.hasAppDataScope);
      }
    } finally {
      if (isMountedRef.current) {
        isAuthorizingAppDataScopeRef.current = false;
        setIsAuthorizingAppDataScope(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    googleAuthBridge,
    logger,
    syncDiagnosticsFromLogger,
    updateHydratedBackupLastSuccess,
  ]);

  const persistCloudBackupToggle = useCallback(
    async (
      nextEnabled: boolean,
      options: {
        readonly previous: boolean;
        readonly applyOptimistic: (value: boolean) => void;
        readonly save: (value: boolean) => Promise<CloudBackupSettings>;
        readonly logMessage: string;
        readonly clearNotices: () => void;
        readonly setError: (message: string) => void;
        readonly onSuccess: () => void;
      },
    ) => {
      if (
        isSyncingRef.current ||
        isLoadingCloudBackupSettingsRef.current ||
        isSavingCloudBackupSettingsRef.current ||
        isRunningManualBackupRef.current ||
        isRestoringBackupRef.current ||
        isClearingStorageCacheRef.current ||
        isBackBlockedRef.current
      ) {
        return;
      }
      isSavingCloudBackupSettingsRef.current = true;
      cloudBackupSettingsMutationSeqRef.current += 1;
      isBackBlockedRef.current = true;
      setIsSavingCloudBackupSettings(true);
      options.clearNotices();
      options.applyOptimistic(nextEnabled);

      try {
        const saved = await options.save(nextEnabled);
        if (!isMountedRef.current) {
          return;
        }
        setAutoBackupEnabled(saved.autoBackupEnabled);
        setIncludeSecretWings(saved.includeSecretWings);
        setCoverBackupEnabled(saved.coverBackupEnabled);
        options.onSuccess();
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        options.applyOptimistic(options.previous);
        reportSettingsWarning(
          logger,
          options.logMessage,
          error,
          options.setError,
          "バックアップ設定の保存に失敗しました。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingCloudBackupSettingsRef.current = false;
          setIsSavingCloudBackupSettings(false);
          syncDiagnosticsFromLogger();
        }
      }
    },
    [logger, syncDiagnosticsFromLogger],
  );

  const handleToggleAutoBackup = useCallback(
    (nextEnabled: boolean) => {
      void persistCloudBackupToggle(nextEnabled, {
        previous: autoBackupEnabledRef.current,
        applyOptimistic: (value) => {
          autoBackupEnabledRef.current = value;
          setAutoBackupEnabled(value);
        },
        save: (value) => cloudBackupSettingsRepo.setAutoBackupEnabled(value),
        logMessage: "自動バックアップ設定の保存に失敗しました",
        clearNotices: () => {
          setCloudBackupFeedbackMessage(null);
          setCloudBackupErrorMessage(null);
        },
        setError: setCloudBackupErrorMessage,
        onSuccess: () => {
          if (nextEnabled) {
            cloudBackupScheduler.notifyDataChanged();
          }
        },
      });
    },
    [cloudBackupScheduler, cloudBackupSettingsRepo, persistCloudBackupToggle],
  );

  const handleToggleIncludeSecretWings = useCallback(
    (nextEnabled: boolean) => {
      void persistCloudBackupToggle(nextEnabled, {
        previous: includeSecretWingsRef.current,
        applyOptimistic: (value) => {
          includeSecretWingsRef.current = value;
          setIncludeSecretWings(value);
        },
        save: (value) => cloudBackupSettingsRepo.setIncludeSecretWings(value),
        logMessage: "シークレット館包含設定の保存に失敗しました",
        clearNotices: () => {
          setCloudBackupFeedbackMessage(null);
          setCloudBackupErrorMessage(null);
        },
        setError: setCloudBackupErrorMessage,
        onSuccess: () => {
          cloudBackupScheduler.notifyDataChanged();
          coverBackupScheduler.notifyCoversChanged();
        },
      });
    },
    [
      cloudBackupScheduler,
      cloudBackupSettingsRepo,
      coverBackupScheduler,
      persistCloudBackupToggle,
    ],
  );

  const handleToggleCoverBackup = useCallback(
    (nextEnabled: boolean) => {
      void persistCloudBackupToggle(nextEnabled, {
        previous: coverBackupEnabledRef.current,
        applyOptimistic: (value) => {
          coverBackupEnabledRef.current = value;
          setCoverBackupEnabled(value);
        },
        save: (value) => cloudBackupSettingsRepo.setCoverBackupEnabled(value),
        logMessage: "表紙バックアップ設定の保存に失敗しました",
        clearNotices: () => {
          setCoverBackupFeedbackMessage(null);
          setCoverBackupErrorMessage(null);
        },
        setError: setCoverBackupErrorMessage,
        onSuccess: () => {
          if (nextEnabled) {
            coverBackupScheduler.notifyCoversChanged();
          }
        },
      });
    },
    [cloudBackupSettingsRepo, coverBackupScheduler, persistCloudBackupToggle],
  );

  const handleRunManualBackup = useCallback(async () => {
    const counts = effectiveStorageCountsRef.current;
    if (
      authStatusRef.current !== "connected" ||
      !hasAppDataScopeRef.current ||
      isSyncingRef.current ||
      isBackBlockedRef.current ||
      isRunningManualBackupRef.current ||
      isRestoringBackupRef.current ||
      isClearingStorageCacheRef.current ||
      effectiveBackupPhaseRef.current === "running" ||
      effectiveStoragePhaseRef.current !== "ready" ||
      effectiveStorageHealthKindRef.current !== "healthy" ||
      (counts.activeRootCount === 0 && counts.activeSeriesCount === 0)
    ) {
      return;
    }
    isRunningManualBackupRef.current = true;
    isBackBlockedRef.current = true;
    setIsRunningManualBackup(true);
    setCloudBackupFeedbackMessage(null);
    setCloudBackupErrorMessage(null);

    try {
      const result = await cloudBackupScheduler.runManualBackup();
      if (!isMountedRef.current) {
        return;
      }
      if (result.status === "uploaded") {
        confirmedEmptyBackupListAccountKeyRef.current = null;
        setCloudBackupFeedbackMessage(
          "手動バックアップを Google Drive に保存しました。",
        );
        if (result.metadata !== undefined) {
          updateHydratedBackupLastSuccess({
            at: result.metadata.createdAt,
            kind: result.metadata.kind,
            byteSize: result.metadata.byteSize,
            counts: result.metadata.counts,
          });
        }
        void loadBackupList({ clearBaselineOnEmpty: false });
      } else if (result.status === "skipped-empty-db") {
        setCloudBackupErrorMessage(
          getCloudBackupErrorMessage("EMPTY_DB_SKIPPED"),
        );
      } else if (result.status === "skipped-unhealthy") {
        setCloudBackupErrorMessage(
          getCloudBackupErrorMessage("STORAGE_UNHEALTHY"),
        );
      } else if (result.status === "error") {
        setCloudBackupErrorMessage(
          getCloudBackupErrorMessage(result.errorCode ?? "NETWORK_ERROR"),
        );
      }
    } finally {
      if (isMountedRef.current) {
        isRunningManualBackupRef.current = false;
        setIsRunningManualBackup(false);
        syncDiagnosticsFromLogger();
      }
    }
  }, [
    cloudBackupScheduler,
    loadBackupList,
    syncDiagnosticsFromLogger,
    updateHydratedBackupLastSuccess,
  ]);

  const canExecuteCoverCloudAction = useCallback(
    (options: { readonly requireNonEmptyAndIdle: boolean }) => {
      if (
        authStatusRef.current !== "connected" ||
        !hasAppDataScopeRef.current ||
        isSyncingRef.current ||
        isBackBlockedRef.current ||
        effectiveStoragePhaseRef.current !== "ready" ||
        effectiveStorageHealthKindRef.current === "db-error" ||
        effectiveStorageHealthKindRef.current === "migration-error"
      ) {
        return false;
      }
      if (!options.requireNonEmptyAndIdle) {
        return true;
      }
      const counts = effectiveStorageCountsRef.current;
      const isEmptyDb =
        counts.activeRootCount === 0 && counts.activeSeriesCount === 0;
      const phase = effectiveCoverBackupPhaseRef.current;
      const isJobActive =
        phase === "uploading" || phase === "restoring" || phase === "deleting";
      return !isEmptyDb && !isJobActive;
    },
    [],
  );

  const handleStartManualCoverBackup = useCallback(() => {
    if (
      !canExecuteCoverCloudAction({ requireNonEmptyAndIdle: true }) ||
      effectiveStorageHealthKindRef.current !== "healthy"
    ) {
      return;
    }
    setCoverBackupErrorMessage(null);
    setCoverBackupFeedbackMessage(
      "表紙のバックアップを開始しました（バックグラウンドで継続されます）。",
    );
    coverBackupScheduler.startManualUpload();
  }, [canExecuteCoverCloudAction, coverBackupScheduler]);

  const handleStartManualCoverRestore = useCallback(() => {
    if (!canExecuteCoverCloudAction({ requireNonEmptyAndIdle: true })) {
      return;
    }
    setCoverBackupErrorMessage(null);
    setCoverBackupFeedbackMessage(
      "クラウドからの表紙復元を開始しました（バックグラウンドで継続されます）。",
    );
    coverBackupScheduler.startManualRestore();
  }, [canExecuteCoverCloudAction, coverBackupScheduler]);

  const handleCancelCoverBackupOperation = useCallback(async () => {
    if (
      isCancellingCoverBackupRef.current ||
      isDeletingCloudCoversRef.current ||
      isBackBlockedRef.current
    ) {
      return;
    }
    const wasRestoring =
      effectiveCoverBackupPhaseRef.current === "restoring" ||
      effectiveCoverBackupPendingRestoreRef.current;
    isCancellingCoverBackupRef.current = true;
    cancelCoverBackupRequestedRef.current = true;
    setCoverBackupErrorMessage(null);
    try {
      await coverBackupScheduler.cancelActiveOperation();
      if (!isMountedRef.current) {
        return;
      }
      setCoverBackupFeedbackMessage(
        wasRestoring
          ? "クラウド表紙復元をスキップしました（未復元分は通常の Drive 抽出へ切り替わります）。"
          : "表紙のバックアップを中止しました。",
      );
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      reportSettingsWarning(
        logger,
        "表紙バックアップ操作の中止に失敗しました",
        error,
        setCoverBackupErrorMessage,
        "表紙バックアップ操作の中止に失敗しました。",
      );
    } finally {
      cancelCoverBackupRequestedRef.current = false;
      isCancellingCoverBackupRef.current = false;
      if (isMountedRef.current) {
        syncDiagnosticsFromLogger();
      }
    }
  }, [coverBackupScheduler, logger, syncDiagnosticsFromLogger]);

  const handleOpenCoverDeleteModal = useCallback(() => {
    if (!canExecuteCoverCloudAction({ requireNonEmptyAndIdle: false })) {
      return;
    }
    setCoverBackupFeedbackMessage(null);
    setCoverBackupErrorMessage(null);
    setIsCoverDeleteModalOpen(true);
  }, [canExecuteCoverCloudAction]);

  const handleConfirmDeleteCloudCovers = useCallback(
    async (options: { readonly disableAutoUpload: boolean }) => {
      if (!canExecuteCoverCloudAction({ requireNonEmptyAndIdle: false })) {
        return;
      }
      isDeletingCloudCoversRef.current = true;
      isBackBlockedRef.current = true;
      setIsDeletingCloudCovers(true);
      setCoverBackupFeedbackMessage(null);
      setCoverBackupErrorMessage(null);

      type DeleteOutcome =
        | { readonly ok: true; readonly deletedFiles: number }
        | { readonly ok: false; readonly errorCode: CloudBackupErrorCode };
      let outcome: DeleteOutcome;
      try {
        try {
          const result =
            await coverBackupScheduler.deleteAllCloudCovers(options);
          outcome = { ok: true, deletedFiles: result.deletedFiles };
        } catch (error: unknown) {
          outcome = {
            ok: false,
            errorCode:
              error instanceof CloudBackupError ? error.code : "NETWORK_ERROR",
          };
        }

        cloudBackupSettingsMutationSeqRef.current += 1;
        let reloadedSettings: CloudBackupSettings | null = null;
        try {
          reloadedSettings = await cloudBackupSettingsRepo.getSettings();
        } catch {
          logger.warn(
            "backup",
            "Post-cover-delete settings reload failed",
            "reason=backup-settings-reload",
          );
        }

        if (!isMountedRef.current) {
          return;
        }
        if (reloadedSettings !== null) {
          setAutoBackupEnabled(reloadedSettings.autoBackupEnabled);
          setIncludeSecretWings(reloadedSettings.includeSecretWings);
          setCoverBackupEnabled(reloadedSettings.coverBackupEnabled);
          setHydratedCoverBackupSummary(toCoverBackupSummary(reloadedSettings));
        }
        if (outcome.ok) {
          setHydratedCoverBackupSummary(null);
          setCoverBackupFeedbackMessage(
            `クラウド上の表紙データを削除しました（${outcome.deletedFiles} ファイル）。`,
          );
        } else {
          setCoverBackupErrorMessage(
            getCloudBackupErrorMessage(outcome.errorCode),
          );
        }
      } finally {
        isDeletingCloudCoversRef.current = false;
        if (isMountedRef.current) {
          setIsDeletingCloudCovers(false);
          setIsCoverDeleteModalOpen(false);
          if (pendingAccountSessionResetRef.current) {
            resetCloudBackupSessionUiState();
          }
          syncDiagnosticsFromLogger();
        }
      }
    },
    [
      canExecuteCoverCloudAction,
      cloudBackupSettingsRepo,
      coverBackupScheduler,
      logger,
      resetCloudBackupSessionUiState,
      syncDiagnosticsFromLogger,
    ],
  );

  const handleCopyDiagnostics = useCallback(async () => {
    const report = logger.formatReport();
    if (!navigator.clipboard) {
      setCopyStatus("failed");
      return;
    }
    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }, [logger]);

  const handleClearDiagnostics = useCallback(() => {
    logger.clear();
    setDiagnosticEntries(logger.getEntries());
    setCopyStatus("idle");
  }, [logger]);

  const showBackupRestoreJumpBanner =
    authStatus === "connected" &&
    hasAppDataScope &&
    effectiveStorageDiagnosticsSnapshot.phase === "ready" &&
    effectiveStorageDiagnosticsSnapshot.counts.activeRootCount === 0 &&
    effectiveStorageDiagnosticsSnapshot.counts.activeSeriesCount === 0 &&
    effectiveStorageDiagnosticsSnapshot.healthKind !== "db-error" &&
    effectiveStorageDiagnosticsSnapshot.healthKind !== "migration-error" &&
    backupList.length > 0 &&
    !isRestoringBackup;

  const isAnyModalOpen =
    isPickerOpen ||
    isCacheClearModalOpen ||
    restoreTarget !== null ||
    isCoverDeleteModalOpen;

  return (
    <div
      data-testid="settings-page"
      className="flex min-h-screen flex-col bg-slate-950 text-slate-100"
    >
      <div
        data-testid="settings-main-content"
        inert={isAnyModalOpen}
        className="flex flex-1 flex-col"
      >
        <SettingsHeader isBackBlocked={isBackBlocked} onBack={back} />
        <main
          style={{
            paddingBottom: "calc(2rem + env(safe-area-inset-bottom, 0px))",
          }}
          className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6"
        >
          <GoogleAccountSection
            status={authStatus}
            email={authEmail}
            errorMessage={authErrorMessage}
            isSyncing={isSyncing}
            isAuthorizingAppDataScope={isAuthorizingAppDataScope}
            isBackBlocked={isBackBlocked}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
          />
          {showBackupRestoreJumpBanner && (
            <section
              data-testid="settings-backup-restore-jump-banner"
              role="status"
              aria-label="バックアップ復元のご案内"
              className="flex flex-col gap-3 rounded-2xl border border-indigo-500/40 bg-indigo-950/40 px-4 py-3.5 text-xs text-indigo-100 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-indigo-100">
                  Google Drive に保存済みバックアップが {backupList.length}{" "}
                  件見つかりました
                </p>
                <p className="mt-0.5 text-xs text-indigo-200/80">
                  下の「クラウドバックアップ」欄から選択して復元できます。
                </p>
              </div>
              <button
                type="button"
                data-testid="settings-backup-restore-jump-button"
                onClick={scrollToCloudBackupSection}
                className="shrink-0 touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/25 px-3.5 py-2 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/35 sm:text-sm"
              >
                復元欄へ移動
              </button>
            </section>
          )}
          <DriveSyncRootsSection
            roots={syncRoots}
            isConnected={authStatus === "connected"}
            folderInput={folderInput}
            isSubmitting={isSubmittingRoot}
            isAuthBusy={isAuthBusy}
            isSyncing={isSyncing}
            isSavingSyncRoot={isSavingSyncRoot}
            isClearingStorageCache={isClearingStorageCache}
            isRunningManualBackup={isRunningManualBackup}
            isSavingCloudBackupSettings={isSavingCloudBackupSettings}
            isRestoringBackup={isRestoringBackup}
            isDeletingCloudCovers={isDeletingCloudCovers}
            isAuthorizingAppDataScope={isAuthorizingAppDataScope}
            isSecretVisible={effectiveIsSecretVisible}
            editingWingFolderId={editingWingFolderId}
            errorMessage={syncRootsErrorMessage}
            openFolderPickerButtonRef={openFolderPickerButtonRef}
            onChangeFolderInput={handleChangeFolderInput}
            onAddFolderByInput={handleAddFolderByInput}
            onOpenFolderPicker={handleOpenFolderPicker}
            onToggleRootEnabled={handleToggleRootEnabled}
            onToggleRootMetadataFetch={handleToggleRootMetadataFetch}
            onToggleRootSecret={handleToggleRootSecret}
            onToggleSecretVisible={toggleSecretVisible}
            onToggleWingEditor={handleToggleWingEditor}
            onSaveWingSettings={handleUpdateWingSettings}
            onRemoveRoot={handleRemoveRoot}
          />
          <DriveSyncExecutionSection
            authStatus={authStatus}
            enabledRootCount={enabledRootCount}
            syncPhase={effectiveSyncPhase}
            activeMode={effectiveSyncActiveMode}
            lastSyncedAt={effectiveLastSyncedAt}
            lastResult={effectiveLastSyncResult}
            errorMessage={effectiveSyncErrorMessage}
            isBackBlocked={isBackBlocked}
            onRunIncrementalSync={handleRunIncrementalSync}
            onRunFullScan={handleRunFullScan}
          />
          <CoverExtractionSection
            authStatus={authStatus}
            enabledRootCount={enabledRootCount}
            syncPhase={effectiveSyncPhase}
            isBackBlocked={isBackBlocked}
            extractionState={effectiveCoverExtractionState}
            onRetryFailedCovers={handleRetryFailedCovers}
          />
          <MetadataProviderSection
            hasGoogleBooksApiKey={hasGoogleBooksApiKey}
            apiKeyInput={googleBooksApiKeyInput}
            isSaving={isSavingMetadataSettings}
            feedbackMessage={metadataSettingsFeedbackMessage}
            errorMessage={metadataSettingsErrorMessage}
            enrichmentState={effectiveMetadataEnrichmentState}
            syncPhase={effectiveSyncPhase}
            isBackBlocked={isBackBlocked}
            isRestoringBackup={isRestoringBackup}
            onChangeApiKeyInput={handleChangeGoogleBooksApiKeyInput}
            onSaveApiKey={handleSaveGoogleBooksApiKey}
            onClearApiKey={handleClearGoogleBooksApiKey}
            onRetryNotFoundMetadata={handleRetryNotFoundMetadata}
          />
          <ReaderDefaultSettingsSection
            settings={readerDefaultSettings}
            inputSettings={readerInputSettings}
            isLoading={isLoadingReaderSettings}
            isSaving={isSavingReaderSettings}
            isRestoringBackup={isRestoringBackup}
            isBackBlocked={isBackBlocked}
            feedbackMessage={readerSettingsFeedbackMessage}
            errorMessage={readerSettingsErrorMessage}
            onChangeSettings={handleChangeReaderDefaultSettings}
            onChangeInputSettings={handleChangeReaderInputSettings}
            onResetShader={handleResetReaderDefaultShader}
            onSave={() => {
              void handleSaveReaderDefaultSettings();
            }}
          />
          <StorageDiagnosticsSection
            snapshot={effectiveStorageDiagnosticsSnapshot}
            isLoading={isLoadingStorageDiagnostics}
            isClearing={isClearingStorageCache}
            isSyncing={isSyncing}
            isBackBlocked={isBackBlocked}
            feedbackMessage={storageDiagnosticsFeedbackMessage}
            errorMessage={storageDiagnosticsErrorMessage}
            refreshButtonRef={refreshStorageDiagnosticsButtonRef}
            clearCacheButtonRef={clearStorageCacheButtonRef}
            onRefresh={handleRefreshStorageDiagnostics}
            onOpenClearCacheModal={handleOpenStorageCacheClearModal}
          />
          <CloudBackupSection
            authStatus={authStatus}
            hasAppDataScope={hasAppDataScope}
            storagePhase={effectiveStorageDiagnosticsSnapshot.phase}
            healthKind={effectiveStorageDiagnosticsSnapshot.healthKind}
            activeRootCount={
              effectiveStorageDiagnosticsSnapshot.counts.activeRootCount
            }
            activeSeriesCount={
              effectiveStorageDiagnosticsSnapshot.counts.activeSeriesCount
            }
            secretRootCount={secretRootCount}
            syncPhase={effectiveSyncPhase}
            backupPhase={effectiveBackupPhase}
            lastSuccess={effectiveBackupLastSuccess}
            autoBackupEnabled={autoBackupEnabled}
            includeSecretWings={includeSecretWings}
            coverBackupEnabled={coverBackupEnabled}
            coverBackupState={effectiveCoverBackupState}
            isLoadingSettings={isLoadingCloudBackupSettings}
            isSavingSettings={isSavingCloudBackupSettings}
            isAuthorizingAppDataScope={isAuthorizingAppDataScope}
            isRunningManualBackup={isRunningManualBackup}
            isClearingStorageCache={isClearingStorageCache}
            isDeletingCloudCovers={isDeletingCloudCovers}
            isBackBlocked={isBackBlocked}
            backupList={backupList}
            isLoadingBackupList={isLoadingBackupList}
            backupListErrorMessage={backupListErrorMessage}
            isRestoringBackup={isRestoringBackup}
            sectionRef={cloudBackupSectionRef}
            refreshBackupListButtonRef={refreshBackupListButtonRef}
            deleteCoverBackupButtonRef={deleteCoverBackupButtonRef}
            feedbackMessage={cloudBackupFeedbackMessage}
            errorMessage={cloudBackupErrorMessage}
            coverBackupFeedbackMessage={coverBackupFeedbackMessage}
            coverBackupErrorMessage={coverBackupErrorMessage}
            onAuthorizeAppDataScope={() => {
              void handleAuthorizeAppDataScope();
            }}
            onToggleAutoBackup={handleToggleAutoBackup}
            onToggleIncludeSecretWings={handleToggleIncludeSecretWings}
            onToggleCoverBackup={handleToggleCoverBackup}
            onRunManualBackup={() => {
              void handleRunManualBackup();
            }}
            onRefreshBackupList={handleRefreshBackupList}
            onSelectRestoreBackup={handleSelectRestoreBackup}
            onStartManualCoverBackup={handleStartManualCoverBackup}
            onStartManualCoverRestore={handleStartManualCoverRestore}
            onCancelCoverBackupOperation={() => {
              void handleCancelCoverBackupOperation();
            }}
            onOpenDeleteCoverBackupModal={handleOpenCoverDeleteModal}
          />
          <DiagnosticsSection
            entries={diagnosticEntries}
            copyStatus={copyStatus}
            onCopyDiagnostics={handleCopyDiagnostics}
            onClearDiagnostics={handleClearDiagnostics}
          />
          <AppInfoSection />
        </main>
      </div>

      <DriveFolderPickerModal
        isOpen={isPickerOpen}
        breadcrumbs={pickerBreadcrumbs}
        folders={pickerFolders}
        nextPageToken={pickerNextPageToken}
        isLoading={isPickerLoading}
        isLoadingMore={isPickerLoadingMore}
        isSaving={isSavingSyncRoot}
        errorMessage={pickerErrorMessage}
        fallbackFocusRef={openFolderPickerButtonRef}
        onNavigateBreadcrumb={handleNavigateBreadcrumb}
        onOpenFolder={handleOpenFolder}
        onSelectFolder={handleSelectFolder}
        onConfirmCurrentFolder={handleConfirmCurrentFolder}
        onLoadMore={handleLoadMore}
        onClose={handleCloseFolderPicker}
      />

      <StorageCacheClearModal
        isOpen={isCacheClearModalOpen}
        cachedCoverCount={
          effectiveStorageDiagnosticsSnapshot.counts.cachedCoverCount
        }
        zipIndexCacheCount={
          effectiveStorageDiagnosticsSnapshot.counts.zipIndexCacheCount
        }
        isClearing={isClearingStorageCache}
        fallbackFocusRefs={storageCacheClearFallbackFocusRefs}
        onConfirm={() => {
          void handleConfirmClearStorageCache();
        }}
        onClose={handleCloseStorageCacheClearModal}
      />

      <CloudBackupRestoreModal
        target={restoreTarget}
        currentActiveRootCount={
          effectiveStorageDiagnosticsSnapshot.counts.activeRootCount
        }
        currentActiveSeriesCount={
          effectiveStorageDiagnosticsSnapshot.counts.activeSeriesCount
        }
        currentActiveVolumeCount={
          effectiveStorageDiagnosticsSnapshot.counts.activeVolumeCount
        }
        isRestoring={isRestoringBackup}
        fallbackFocusRefs={cloudBackupRestoreFallbackFocusRefs}
        onConfirm={() => {
          void handleConfirmRestoreBackup();
        }}
        onClose={handleCloseRestoreBackupModal}
      />

      <CoverBackupDeleteModal
        isOpen={isCoverDeleteModalOpen}
        syncedCoverCount={effectiveCoverBackupState.syncedCoverCount}
        syncedTotalBytes={effectiveCoverBackupState.syncedTotalBytes}
        isDeleting={isDeletingCloudCovers}
        fallbackFocusRefs={coverBackupDeleteFallbackFocusRefs}
        onConfirm={(options) => {
          void handleConfirmDeleteCloudCovers(options);
        }}
        onClose={handleCloseCoverDeleteModal}
      />
    </div>
  );
}
