import type {
  MergedMetadataCandidate,
  MetadataProviderSearchError,
} from "../../providers/metadata/types";
import type { WingThemePreset } from "../../shared/bookshelf/wingTheme";
import type { CollectionRecord } from "../../storage/types";
import type { SeriesVolumeDisplayMode } from "../bookshelf/bookshelfUiStateStore";
import type { SeriesDetailViewModel } from "../bookshelf/bookshelfViewModel";

export interface SeriesDetailSearchModalSnapshot {
  readonly isOpen: boolean;
  readonly titleQuery?: string;
  readonly authorQuery?: string;
  readonly candidates?: readonly MergedMetadataCandidate[];
  readonly providerErrors?: readonly MetadataProviderSearchError[];
  readonly hasSearched?: boolean;
  readonly isSearching?: boolean;
  readonly isApplying?: boolean;
  readonly errorMessage?: string | null;
}

export interface SeriesDetailEditModalSnapshot {
  readonly isOpen: boolean;
  readonly isSaving?: boolean;
  readonly errorMessage?: string | null;
}

export interface SeriesDetailCollectionsModalSnapshot {
  readonly isOpen: boolean;
  readonly isSaving?: boolean;
  readonly errorMessage?: string | null;
}

export interface SeriesDetailCoverSettingsModalSnapshot {
  readonly isOpen: boolean;
  readonly volumeId?: string | null;
  readonly knownTotalPages?: number | null;
  readonly isSaving?: boolean;
  readonly errorMessage?: string | null;
}

export type SeriesDetailPageInitialSnapshot =
  | { readonly kind: "loading" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "ready";
      readonly viewModel: SeriesDetailViewModel;
      readonly wingThemePreset?: WingThemePreset;
      readonly volumeDisplayMode?: SeriesVolumeDisplayMode;
      readonly isCoverEditMode?: boolean;
      readonly isGoogleConnected?: boolean;
      readonly isSyncing?: boolean;
      readonly manualCollections?: readonly CollectionRecord[];
      readonly assignedCollectionIds?: readonly string[];
      readonly searchModalState?: SeriesDetailSearchModalSnapshot;
      readonly editModalState?: SeriesDetailEditModalSnapshot;
      readonly collectionsModalState?: SeriesDetailCollectionsModalSnapshot;
      readonly coverSettingsModalState?: SeriesDetailCoverSettingsModalSnapshot;
      readonly isSavingMetadata?: boolean;
      readonly metadataActionError?: string | null;
      readonly isSavingReaderPreset?: boolean;
      readonly readerPresetActionError?: string | null;
    };
