import type { DiagnosticEntry } from "../../diagnostics/types";
import type { CoverExtractionProgressSnapshot } from "../../engine/cover/types";
import type {
  DriveFolderMetadata,
  DriveSyncResult,
} from "../../providers/gdrive/types";
import type {
  DriveSyncActiveMode,
  DriveSyncUiPhase,
} from "../../shared/sync/driveSyncStateStore";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type { DriveSyncRootRecord } from "../../storage/types";
import type { CoverBackupProgressSnapshot } from "../../providers/sync/coverPackTypes";
import type {
  CloudBackupMetadata,
  CloudBackupUiPhase,
} from "../../providers/sync/types";
import type { MetadataEnrichmentProgressSnapshot } from "../../providers/metadata/types";
import type { ReaderInputSettings } from "../../shared/reader/types";
import type { ReaderSettings } from "../../webgl/types";
import type { CloudBackupLastSuccessSummary } from "./CloudBackupSection";

export type GoogleAccountAuthStatus =
  "unlinked" | "signing-in" | "signing-out" | "connected";

export type DiagnosticsCopyStatus = "idle" | "copied" | "failed";

export interface DriveFolderBreadcrumbItem {
  readonly id: string;
  readonly name: string;
}

export interface SettingsAuthSnapshotState {
  readonly status: GoogleAccountAuthStatus;
  readonly email: string | null;
  readonly hasAppDataScope?: boolean;
  readonly errorMessage?: string | null;
}

export interface SettingsPickerSnapshotState {
  readonly isOpen: boolean;
  readonly breadcrumbs?: readonly DriveFolderBreadcrumbItem[];
  readonly folders?: readonly DriveFolderMetadata[];
  readonly nextPageToken?: string | null;
  readonly isLoading?: boolean;
  readonly isLoadingMore?: boolean;
  readonly isSaving?: boolean;
  readonly errorMessage?: string | null;
}

export interface SettingsSyncSnapshotState {
  readonly phase: DriveSyncUiPhase;
  readonly activeMode?: DriveSyncActiveMode | null;
  readonly lastSyncedAt?: number | null;
  readonly lastResult?: DriveSyncResult | null;
  readonly errorMessage?: string | null;
}

export interface SettingsMetadataSnapshotState {
  readonly hasGoogleBooksApiKey: boolean;
  readonly apiKeyInput?: string;
  readonly isSaving?: boolean;
  readonly feedbackMessage?: string | null;
  readonly errorMessage?: string | null;
}

export interface SettingsReaderDefaultSnapshotState {
  readonly settings: ReaderSettings;
  readonly input?: ReaderInputSettings;
  readonly isSaving?: boolean;
  readonly feedbackMessage?: string | null;
  readonly errorMessage?: string | null;
}

export interface SettingsStorageDiagnosticsSnapshotState extends StorageHealthSnapshot {
  readonly isLoading?: boolean;
  readonly isClearing?: boolean;
  readonly isCacheClearModalOpen?: boolean;
  readonly feedbackMessage?: string | null;
  readonly errorMessage?: string | null;
}

export interface SettingsCloudBackupSnapshotState {
  readonly phase?: CloudBackupUiPhase;
  readonly lastSuccess?: CloudBackupLastSuccessSummary | null;
  readonly autoBackupEnabled?: boolean;
  readonly includeSecretWings?: boolean;
  readonly coverBackupEnabled?: boolean;
  readonly isLoadingSettings?: boolean;
  readonly isSavingSettings?: boolean;
  readonly isAuthorizingAppDataScope?: boolean;
  readonly isRunningManualBackup?: boolean;
  readonly backupList?: readonly CloudBackupMetadata[];
  readonly isLoadingBackupList?: boolean;
  readonly backupListErrorMessage?: string | null;
  readonly restoreTarget?: CloudBackupMetadata | null;
  readonly isRestoringBackup?: boolean;
  readonly feedbackMessage?: string | null;
  readonly errorMessage?: string | null;
}

export interface SettingsCoverBackupSnapshotState {
  readonly snapshot?: CoverBackupProgressSnapshot;
  readonly isDeleteModalOpen?: boolean;
  readonly isDeleting?: boolean;
  readonly feedbackMessage?: string | null;
  readonly errorMessage?: string | null;
}

export interface SettingsPageInitialSnapshot {
  readonly authState: SettingsAuthSnapshotState;
  readonly syncRoots: readonly DriveSyncRootRecord[];
  readonly syncState?: SettingsSyncSnapshotState;
  readonly coverExtractionState?: CoverExtractionProgressSnapshot;
  readonly metadataEnrichmentState?: MetadataEnrichmentProgressSnapshot;
  readonly metadataSettingsState?: SettingsMetadataSnapshotState;
  readonly readerDefaultSettingsState?: SettingsReaderDefaultSnapshotState;
  readonly storageDiagnosticsState?: SettingsStorageDiagnosticsSnapshotState;
  readonly cloudBackupState?: SettingsCloudBackupSnapshotState;
  readonly coverBackupState?: SettingsCoverBackupSnapshotState;
  readonly diagnosticEntries?: readonly DiagnosticEntry[];
  readonly copyStatus?: DiagnosticsCopyStatus;
  readonly folderInput?: string;
  readonly isSubmittingRoot?: boolean;
  readonly isSavingWingSettings?: boolean;
  readonly editingWingFolderId?: string | null;
  readonly syncRootsErrorMessage?: string | null;
  readonly isSecretVisible?: boolean;
  readonly pickerState?: SettingsPickerSnapshotState;
}
