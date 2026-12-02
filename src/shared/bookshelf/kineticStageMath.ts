export type StackRelativePosition =
  "center" | "left" | "right" | "far-left" | "far-right";

export type TouchSwipeAxisLock = "none" | "horizontal" | "vertical";

export interface StackTransformStyle {
  readonly rel: StackRelativePosition;
  readonly transform: string;
  readonly opacity: number;
  readonly zIndex: number;
  readonly filter: string;
}

export const SWIPE_MIN_DISTANCE_PX = 48;
export const SWIPE_HORIZONTAL_RATIO = 1.4;
export const SWIPE_AXIS_LOCK_THRESHOLD_PX = 10;
export const SWIPE_AXIS_LOCK_HORIZONTAL_RATIO = 1.2;

export function computeStackTransform(
  offset: number,
  isTabletOrWider: boolean,
): StackTransformStyle {
  if (offset === 0) {
    return {
      rel: "center",
      transform: "translateX(0%) translateZ(0px) rotateY(0deg)",
      opacity: 1,
      zIndex: 20,
      filter: "brightness(1)",
    };
  }

  const sideShift = isTabletOrWider ? 64 : 62;
  const sign = offset > 0 ? 1 : -1;
  const absOffset = Math.abs(offset);

  if (absOffset === 1) {
    return {
      rel: sign < 0 ? "left" : "right",
      transform: `translateX(${sign * sideShift}%) translateZ(-135px) rotateY(${-sign * 78}deg)`,
      opacity: 0.92,
      zIndex: 12,
      filter: "brightness(0.82)",
    };
  }

  const extra = Math.min(absOffset - 1, 3);
  const shift = sideShift + extra * 14;
  const z = -(170 + extra * 50);
  const opacity = Math.max(0, Number((0.45 - extra * 0.2).toFixed(2)));

  return {
    rel: sign < 0 ? "far-left" : "far-right",
    transform: `translateX(${sign * shift}%) translateZ(${z}px) rotateY(${-sign * 84}deg)`,
    opacity,
    zIndex: 5 - extra,
    filter: "brightness(0.5)",
  };
}

export function evaluateHorizontalSwipeDelta(
  dx: number,
  dy: number,
): -1 | 0 | 1 {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return 0;
  }
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx > SWIPE_MIN_DISTANCE_PX && absDx > absDy * SWIPE_HORIZONTAL_RATIO) {
    return dx < 0 ? 1 : -1;
  }
  return 0;
}

export function resolveTouchSwipeAxisLock(
  dx: number,
  dy: number,
): TouchSwipeAxisLock {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return "none";
  }
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (Math.hypot(absDx, absDy) < SWIPE_AXIS_LOCK_THRESHOLD_PX) {
    return "none";
  }
  if (absDx > absDy * SWIPE_AXIS_LOCK_HORIZONTAL_RATIO) {
    return "horizontal";
  }
  return "vertical";
}
