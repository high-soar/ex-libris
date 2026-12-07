import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SECRET_LONG_PRESS_MS,
  useSecretLongPress,
  type UseSecretLongPressOptions,
} from "./useSecretLongPress";

function SecretLongPressHarness({
  enabled,
  onTrigger,
}: UseSecretLongPressOptions): ReactNode {
  const handlers = useSecretLongPress({
    enabled,
    ...(onTrigger !== undefined ? { onTrigger } : {}),
  });

  return createElement("div", {
    "data-testid": "long-press-target",
    ...handlers,
  });
}

function dispatchPointer(
  target: HTMLElement,
  type:
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "pointercancel"
    | "pointerleave",
  clientX = 0,
  clientY = 0,
  pointerType: "mouse" | "touch" | "pen" = "mouse",
): void {
  const domEventType = type === "pointerleave" ? "pointerout" : type;
  const event = new MouseEvent(domEventType, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(target, event);
}

describe("useSecretLongPress", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("enabled=true かつ onTrigger 指定時に SECRET_LONG_PRESS_MS (800ms) 経過で発火すること", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    render(createElement(SecretLongPressHarness, { enabled: true, onTrigger }));

    const target = screen.getByTestId("long-press-target");
    expect(SECRET_LONG_PRESS_MS).toBe(800);

    dispatchPointer(target, "pointerdown", 100, 100, "touch");

    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS - 1);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it("enabled=false または onTrigger 未指定のときは長押ししても発火しないこと", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    const { rerender } = render(
      createElement(SecretLongPressHarness, { enabled: false, onTrigger }),
    );

    const target = screen.getByTestId("long-press-target");
    dispatchPointer(target, "pointerdown", 50, 50);

    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    rerender(createElement(SecretLongPressHarness, { enabled: true }));
    dispatchPointer(target, "pointerdown", 50, 50);

    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it("20px 以内の移動は長押しを継続し、20px 超過の移動でキャンセルされること（未開始時の pointermove は無視）", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    render(createElement(SecretLongPressHarness, { enabled: true, onTrigger }));

    const target = screen.getByTestId("long-press-target");

    // 未開始時の pointermove は何も起こさない
    dispatchPointer(target, "pointermove", 200, 200);
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    // 20px 以内（hypot(12, 16) === 20）は継続して発火する
    dispatchPointer(target, "pointerdown", 100, 100);
    dispatchPointer(target, "pointermove", 112, 116);
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).toHaveBeenCalledTimes(1);

    // 20px 超過（hypot(15, 15) ≈ 21.21）はキャンセルされる
    dispatchPointer(target, "pointerdown", 100, 100);
    dispatchPointer(target, "pointermove", 115, 115);
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it("pointerup・pointercancel・非タッチ pointerleave で長押しがキャンセルされること", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    render(createElement(SecretLongPressHarness, { enabled: true, onTrigger }));

    const target = screen.getByTestId("long-press-target");

    // 未開始時の pointerup も安全に無視される
    dispatchPointer(target, "pointerup");

    // pointerup によるキャンセル
    dispatchPointer(target, "pointerdown", 10, 10, "mouse");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });
    dispatchPointer(target, "pointerup", 10, 10, "mouse");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    // pointercancel によるキャンセル
    dispatchPointer(target, "pointerdown", 10, 10, "touch");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });
    dispatchPointer(target, "pointercancel", 10, 10, "touch");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    // 非タッチ（mouse / pen）pointerleave によるキャンセル
    dispatchPointer(target, "pointerdown", 10, 10, "mouse");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });
    dispatchPointer(target, "pointerleave", 10, 10, "mouse");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    dispatchPointer(target, "pointerdown", 10, 10, "pen");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });
    dispatchPointer(target, "pointerleave", 10, 10, "pen");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it("タッチ時の pointerleave では長押しがキャンセルされず発火すること", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    render(createElement(SecretLongPressHarness, { enabled: true, onTrigger }));

    const target = screen.getByTestId("long-press-target");

    dispatchPointer(target, "pointerdown", 40, 40, "touch");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });
    dispatchPointer(target, "pointerleave", 40, 40, "touch");
    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });

    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it("連続した pointerdown で旧タイマーがリセットされ、最後の押下から 800ms 後に 1 回だけ発火すること", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    render(createElement(SecretLongPressHarness, { enabled: true, onTrigger }));

    const target = screen.getByTestId("long-press-target");

    dispatchPointer(target, "pointerdown", 10, 10, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // 2 回目の pointerdown で旧タイマーをリセット
    dispatchPointer(target, "pointerdown", 20, 20, "touch");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onTrigger).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  it("contextmenu が enabled=true で抑止され、enabled=false では抑止されないこと", () => {
    const onTrigger = vi.fn();
    const { rerender } = render(
      createElement(SecretLongPressHarness, { enabled: true, onTrigger }),
    );

    const target = screen.getByTestId("long-press-target");
    const prevented = !fireEvent.contextMenu(target);
    expect(prevented).toBe(true);

    rerender(
      createElement(SecretLongPressHarness, { enabled: false, onTrigger }),
    );
    const preventedWhenDisabled = !fireEvent.contextMenu(target);
    expect(preventedWhenDisabled).toBe(false);
  });

  it("アンマウント時に未発火タイマーが解放され、時間経過後も発火しないこと", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();

    const { unmount } = render(
      createElement(SecretLongPressHarness, { enabled: true, onTrigger }),
    );

    const target = screen.getByTestId("long-press-target");
    dispatchPointer(target, "pointerdown", 10, 10, "touch");

    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS / 2);
    });

    unmount();

    act(() => {
      vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
    });
    expect(onTrigger).not.toHaveBeenCalled();
  });
});
