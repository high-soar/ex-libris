import type { ReactNode, RefObject } from "react";

export interface StorageCacheClearModalProps {
  readonly isOpen: boolean;
  readonly cachedCoverCount: number;
  readonly zipIndexCacheCount: number;
  readonly isClearing: boolean;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

export function StorageCacheClearModal(
  _props: StorageCacheClearModalProps,
): ReactNode {
  return null;
}
