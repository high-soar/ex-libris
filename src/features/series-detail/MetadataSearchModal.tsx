import type { ReactNode, RefObject } from "react";
import type {
  MergedMetadataCandidate,
  MetadataProviderSearchError,
} from "../../providers/metadata/types";

export interface MetadataSearchModalProps {
  readonly isOpen: boolean;
  readonly titleQuery: string;
  readonly authorQuery: string;
  readonly candidates: readonly MergedMetadataCandidate[];
  readonly providerErrors: readonly MetadataProviderSearchError[];
  readonly hasSearched: boolean;
  readonly isSearching: boolean;
  readonly isApplying: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onChangeTitleQuery: (value: string) => void;
  readonly onChangeAuthorQuery: (value: string) => void;
  readonly onSearch: () => void;
  readonly onApplyCandidate: (candidate: MergedMetadataCandidate) => void;
  readonly onClose: () => void;
}

export function MetadataSearchModal({
  isOpen,
}: MetadataSearchModalProps): ReactNode {
  if (!isOpen) {
    return null;
  }
  return <div data-testid="metadata-search-modal" />;
}
