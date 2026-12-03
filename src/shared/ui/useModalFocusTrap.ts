import { type RefObject, useLayoutEffect, useRef } from "react";

export interface UseModalFocusTrapOptions {
  readonly isOpen: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((element) => element.closest("[inert]") === null);
}

function canRestoreFocus(element: HTMLElement | null): element is HTMLElement {
  if (
    element === null ||
    element === document.body ||
    element === document.documentElement ||
    !element.isConnected
  ) {
    return false;
  }
  if (element.hasAttribute("disabled") || element.closest("[inert]") !== null) {
    return false;
  }
  return true;
}

interface SavedScrollStyles {
  readonly htmlOverflow: string;
  readonly htmlOverscrollBehavior: string;
  readonly bodyOverflow: string;
  readonly bodyOverscrollBehavior: string;
}

let activeScrollLockCount = 0;
let savedScrollStyles: SavedScrollStyles = {
  htmlOverflow: "",
  htmlOverscrollBehavior: "",
  bodyOverflow: "",
  bodyOverscrollBehavior: "",
};

function acquireBackgroundScrollLock(): void {
  if (activeScrollLockCount === 0) {
    savedScrollStyles = {
      htmlOverflow: document.documentElement.style.overflow,
      htmlOverscrollBehavior: document.documentElement.style.overscrollBehavior,
      bodyOverflow: document.body.style.overflow,
      bodyOverscrollBehavior: document.body.style.overscrollBehavior,
    };
    document.documentElement.style.overflow = "hidden";
    document.documentElement.style.overscrollBehavior = "none";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
  }
  activeScrollLockCount += 1;
}

function releaseBackgroundScrollLock(): void {
  activeScrollLockCount -= 1;
  if (activeScrollLockCount === 0) {
    document.documentElement.style.overflow = savedScrollStyles.htmlOverflow;
    document.documentElement.style.overscrollBehavior =
      savedScrollStyles.htmlOverscrollBehavior;
    document.body.style.overflow = savedScrollStyles.bodyOverflow;
    document.body.style.overscrollBehavior =
      savedScrollStyles.bodyOverscrollBehavior;
  }
}

function restoreModalFocus(
  previouslyFocused: HTMLElement | null,
  fallbackFocusRef: RefObject<HTMLElement | null> | undefined,
  fallbackFocusRefs:
    ReadonlyArray<RefObject<HTMLElement | null> | undefined> | undefined,
): void {
  if (canRestoreFocus(previouslyFocused)) {
    previouslyFocused.focus();
    return;
  }
  const candidateRefs = [...(fallbackFocusRefs ?? []), fallbackFocusRef];
  for (const candidateRef of candidateRefs) {
    const candidateElement = candidateRef?.current ?? null;
    if (canRestoreFocus(candidateElement)) {
      candidateElement.focus();
      return;
    }
  }
}

export function useModalFocusTrap({
  isOpen,
  containerRef,
  fallbackFocusRef,
  fallbackFocusRefs,
}: UseModalFocusTrapOptions): void {
  const latestFallbackRefsRef = useRef<{
    readonly fallbackFocusRef: RefObject<HTMLElement | null> | undefined;
    readonly fallbackFocusRefs:
      ReadonlyArray<RefObject<HTMLElement | null> | undefined> | undefined;
  }>({
    fallbackFocusRef,
    fallbackFocusRefs,
  });

  useLayoutEffect(() => {
    if (isOpen) {
      latestFallbackRefsRef.current = {
        fallbackFocusRef,
        fallbackFocusRefs,
      };
    }
  }, [isOpen, fallbackFocusRef, fallbackFocusRefs]);

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }

    const container = containerRef.current;
    if (container === null) {
      return;
    }

    acquireBackgroundScrollLock();

    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const initialFocusables = getFocusableElements(container);
    if (initialFocusables.length > 0) {
      initialFocusables[0].focus();
    } else {
      container.focus();
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Tab") {
        return;
      }

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const isInside = active instanceof Node && container.contains(active);

      if (event.shiftKey) {
        if (!isInside || active === first || active === container) {
          event.preventDefault();
          last.focus();
        }
        return;
      }

      if (!isInside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      releaseBackgroundScrollLock();
      const {
        fallbackFocusRef: currentFallbackRef,
        fallbackFocusRefs: currentFallbackRefs,
      } = latestFallbackRefsRef.current;
      restoreModalFocus(
        previouslyFocused,
        currentFallbackRef,
        currentFallbackRefs,
      );
    };
  }, [isOpen, containerRef]);
}
