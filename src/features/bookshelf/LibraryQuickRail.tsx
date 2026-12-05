import { type ReactNode, useEffect, useRef } from "react";

export interface LibraryQuickRailItem {
  readonly id: string;
  readonly code: string;
  readonly title: string;
}

export interface LibraryQuickRailProps {
  readonly items: readonly LibraryQuickRailItem[];
  readonly activeStackId: string;
  readonly prefersReducedMotion?: boolean;
  readonly onSelectStack: (stackId: string) => void;
}

export function LibraryQuickRail({
  items,
  activeStackId,
  prefersReducedMotion = false,
  onSelectStack,
}: LibraryQuickRailProps): ReactNode {
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    const activeButton = itemRefs.current.get(activeStackId);
    if (
      activeButton !== undefined &&
      typeof activeButton.scrollIntoView === "function"
    ) {
      activeButton.scrollIntoView({
        behavior: prefersReducedMotion ? "auto" : "smooth",
        inline: "center",
        block: "nearest",
      });
    }
  }, [activeStackId, prefersReducedMotion]);

  return (
    <nav
      aria-label="クイック書架レール"
      data-testid="library-quick-rail"
      className="library-quick-rail shrink-0 border-t border-slate-800/90 bg-slate-950/90 px-3 py-2 backdrop-blur-sm sm:px-6"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-1.5 overflow-x-auto pb-0.5">
        {items.map((item) => {
          const isActive = item.id === activeStackId;
          return (
            <button
              key={item.id}
              ref={(node) => {
                if (node !== null) {
                  itemRefs.current.set(item.id, node);
                } else {
                  itemRefs.current.delete(item.id);
                }
              }}
              type="button"
              data-testid="quick-rail-item"
              data-stack-id={item.id}
              aria-current={isActive ? "true" : undefined}
              onClick={() => onSelectStack(item.id)}
              className={`quick-rail-chip flex shrink-0 touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 ${
                isActive
                  ? "brass-plaque shadow-md"
                  : "border-slate-800 bg-slate-900/90 text-slate-300 hover:border-[#d9a05b]/45 hover:text-amber-100"
              }`}
            >
              <span
                className={`font-mono text-[10px] ${
                  isActive ? "text-[#2a1b0a]/80" : "text-slate-500"
                }`}
              >
                {item.code}
              </span>
              <span className="max-w-[10rem] truncate font-medium">
                {item.title}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
