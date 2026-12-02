export type StackRelativePosition =
  "center" | "left" | "right" | "far-left" | "far-right";

export interface StackTransformStyle {
  readonly rel: StackRelativePosition;
  readonly transform: string;
  readonly opacity: number;
  readonly zIndex: number;
  readonly filter: string;
}

export const SWIPE_MIN_DISTANCE_PX = 48;
export const SWIPE_HORIZONTAL_RATIO = 1.4;

export function computeStackTransform(
  _offset: number,
  _isTabletOrWider: boolean,
): StackTransformStyle {
  return {
    rel: "center",
    transform: "",
    opacity: 0,
    zIndex: 0,
    filter: "",
  };
}

export function evaluateHorizontalSwipeDelta(
  _dx: number,
  _dy: number,
): -1 | 0 | 1 {
  return 0;
}
