import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";

export const SECRET_LONG_PRESS_MS = 800;
const SECRET_LONG_PRESS_MOVE_TOLERANCE_PX = 20;

export interface UseSecretLongPressOptions {
  readonly enabled: boolean;
  readonly onTrigger?: () => void;
}

export interface SecretLongPressHandlers {
  readonly onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onPointerUp: () => void;
  readonly onPointerCancel: () => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onContextMenu: (event: MouseEvent<HTMLDivElement>) => void;
}

export function useSecretLongPress({
  enabled,
  onTrigger,
}: UseSecretLongPressOptions): SecretLongPressHandlers {
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    startPointRef.current = null;
  }, []);

  useEffect(() => cancelLongPress, [cancelLongPress]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!enabled || onTrigger === undefined) {
        return;
      }
      cancelLongPress();
      startPointRef.current = { x: event.clientX, y: event.clientY };
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        startPointRef.current = null;
        onTrigger();
      }, SECRET_LONG_PRESS_MS);
    },
    [cancelLongPress, enabled, onTrigger],
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (startPointRef.current === null) {
        return;
      }
      const dx = event.clientX - startPointRef.current.x;
      const dy = event.clientY - startPointRef.current.y;
      if (Math.hypot(dx, dy) > SECRET_LONG_PRESS_MOVE_TOLERANCE_PX) {
        cancelLongPress();
      }
    },
    [cancelLongPress],
  );

  const onPointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") {
        return;
      }
      cancelLongPress();
    },
    [cancelLongPress],
  );

  const onContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (enabled) {
        event.preventDefault();
      }
    },
    [enabled],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: cancelLongPress,
    onPointerCancel: cancelLongPress,
    onPointerLeave,
    onContextMenu,
  };
}
