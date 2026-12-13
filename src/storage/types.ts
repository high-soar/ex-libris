import type { ZipPageEntry } from "../engine/types";
import type {
  WingIconPreset,
  WingThemePreset,
} from "../shared/bookshelf/wingTheme";

export interface SyncMetaRecord {
  key: string;
  value: string;
}

export interface ZipIndexCacheRecord {
  cacheKey: string;
  pageCount: number;
  entries: ZipPageEntry[];
  cachedAt: number;
}

export type ReadStatus = "unread" | "reading" | "completed";

export interface ReadingProgressRecord {
  targetKey: string;
  volumeId: string | null;
  currentPageIndex: number;
  totalPageCount: number;
  readStatus: ReadStatus;
  spreadPageOffset: 0 | 1;
  lastReadAt: number;
  updatedAt: number;
}

export interface UpdateWingSettingsInput {
  readonly displayName: string | null;
  readonly iconPreset: WingIconPreset;
  readonly themePreset: WingThemePreset;
}

export interface DriveSyncRootRecord {
  folderId: string;
  folderName: string;
  displayName: string | null;
  iconPreset: WingIconPreset;
  themePreset: WingThemePreset;
  enabled: 0 | 1;
  metadataFetchEnabled: 0 | 1;
  isSecret: 0 | 1;
  addedAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type PublicationStatus = "ongoing" | "completed" | "unknown";

export type SeriesMetadataStatus = "pending" | "resolved" | "not_found";

export interface SeriesExternalIds {
  ndlId?: string;
  anilistId?: string;
  googleBooksId?: string;
}

export interface SeriesRecord {
  id: string;
  title: string;
  titleReading: string;
  authors: string[];
  publisher: string;
  label: string;
  tags: string[];
  synopsis: string;
  publicationStatus: PublicationStatus;
  knownTotalVolumes: number | null;
  externalIds: SeriesExternalIds;
  metadataStatus: SeriesMetadataStatus;
  sourceTitleKeys: string[];
  metadataLocked: boolean;
  representativeVolumeId: string | null;
  readerPresetJson: string | null;
  lastReadAt: number | null;
  addedAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type CoverStatus = "pending" | "ready" | "error";
export type CoverCropMode = "auto" | "full" | "left-half" | "right-half";

export interface VolumeRecord {
  id: string;
  seriesId: string;
  volumeNumber: number | null;
  volumeLabel: string;
  rawFileName: string;
  driveFileId: string;
  parentFolderId: string | null;
  rootFolderId: string;
  fileSize: number;
  md5Checksum: string | null;
  driveModifiedTime: number;
  coverBlob: Blob | null;
  coverStatus: CoverStatus;
  coverCropMode: CoverCropMode;
  coverPageIndex: number;
  coverUpdatedAt: number | null;
  isTrashed: 0 | 1;
  addedAt: number;
  updatedAt: number;
}

export type CollectionKind = "manual" | "smart";

export interface CollectionRecord {
  id: string;
  name: string;
  kind: CollectionKind;
  smartFilterJson: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SeriesCollectionRecord {
  id: string;
  collectionId: string;
  seriesId: string;
  addedAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface BookmarkRecord {
  id: string;
  volumeId: string;
  pageIndex: number;
  note: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}
