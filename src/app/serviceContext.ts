import { createContext, useContext } from "react";
import type { AppBridge } from "../bridges/app/types";
import type { MetadataHttpClient } from "../bridges/http/types";
import type { GoogleAuthBridge } from "../bridges/oauth/types";
import type { VolumeKeyBridge } from "../bridges/volume-key/types";
import type { CoverExtractionScheduler } from "../engine/cover/types";
import type {
  DriveFolderClient,
  DriveSyncClient,
  DriveSyncEngine,
} from "../providers/gdrive/types";
import type { MetadataRequestController } from "../providers/metadata/metadataRequestController";
import type {
  MetadataEnrichmentScheduler,
  MetadataProviderClient,
} from "../providers/metadata/types";
import type { CoverBackupScheduler } from "../providers/sync/coverPackTypes";
import type {
  CloudBackupScheduler,
  DriveAppDataClient,
} from "../providers/sync/types";
import type { BookmarksRepository } from "../storage/repositories/bookmarksRepository";
import type { CloudBackupSettingsRepository } from "../storage/repositories/cloudBackupSettingsRepository";
import type { CollectionsRepository } from "../storage/repositories/collectionsRepository";
import type { CoverBackupMetaRepository } from "../storage/repositories/coverBackupMetaRepository";
import type { DriveSyncMetaRepository } from "../storage/repositories/driveSyncMetaRepository";
import type { DriveSyncRootsRepository } from "../storage/repositories/driveSyncRootsRepository";
import type { MetadataSettingsRepository } from "../storage/repositories/metadataSettingsRepository";
import type { ReaderSettingsRepository } from "../storage/repositories/readerSettingsRepository";
import type { ReadingProgressRepository } from "../storage/repositories/readingProgressRepository";
import type { SeriesRepository } from "../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../storage/repositories/volumesRepository";
import type { ZipIndexCacheRepository } from "../storage/repositories/zipIndexCacheRepository";
import type { CoordinatorSessionHandle } from "./coordinatorClient";

export interface ServiceContextValue {
  readonly appBridge: AppBridge;
  readonly volumeKeyBridge: VolumeKeyBridge;
  readonly createCoordinatorSession: () => CoordinatorSessionHandle;
  readonly zipIndexCacheRepo: ZipIndexCacheRepository;
  readonly readingProgressRepo: ReadingProgressRepository;
  readonly readerSettingsRepo: ReaderSettingsRepository;
  readonly googleAuthBridge: GoogleAuthBridge;
  readonly driveSyncRootsRepo: DriveSyncRootsRepository;
  readonly driveFolderClient: DriveFolderClient;
  readonly seriesRepo: SeriesRepository;
  readonly volumesRepo: VolumesRepository;
  readonly bookmarksRepo: BookmarksRepository;
  readonly collectionsRepo: CollectionsRepository;
  readonly driveSyncMetaRepo: DriveSyncMetaRepository;
  readonly driveSyncClient: DriveSyncClient;
  readonly driveSyncEngine: DriveSyncEngine;
  readonly coverExtractionScheduler: CoverExtractionScheduler;
  readonly metadataSettingsRepo: MetadataSettingsRepository;
  readonly metadataHttpClient: MetadataHttpClient;
  readonly metadataRequestController: MetadataRequestController;
  readonly ndlMetadataClient: MetadataProviderClient;
  readonly anilistMetadataClient: MetadataProviderClient;
  readonly googleBooksMetadataClient: MetadataProviderClient;
  readonly metadataEnrichmentScheduler: MetadataEnrichmentScheduler;
  readonly cloudBackupSettingsRepo: CloudBackupSettingsRepository;
  readonly driveAppDataClient: DriveAppDataClient;
  readonly cloudBackupScheduler: CloudBackupScheduler;
  readonly coverBackupMetaRepo: CoverBackupMetaRepository;
  readonly coverBackupScheduler: CoverBackupScheduler;
}

export const ServiceContext = createContext<ServiceContextValue | null>(null);

export function useServices(): ServiceContextValue {
  const context = useContext(ServiceContext);
  if (!context) {
    throw new Error("useServices must be used within a ServiceProvider");
  }
  return context;
}
