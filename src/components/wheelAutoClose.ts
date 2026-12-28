export const idleDelay = 10_000;
export const blurDelay = 150;

type Wheel = {
  /** The backend closes wheels opened by a native drag. */
  nativeDrag(): boolean;
  /** A drag over the wheel, a running action or tool consent keeps it open. */
  busy(): boolean;
  hasFiles(): boolean;
  hasFocus(): boolean;
  close(): void;
};

/**
 * Closes a wheel that nobody uses.
 *
 * With files it acts like a menu and closes when it loses the focus. Without files it must
 * outlive a click in the file manager, where the user picks what to drop, so it closes after
 * a pause. The pause also covers Wayland compositors that never give the wheel the focus.
 */
export function wheelAutoClose(wheel: Wheel) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    clearTimeout(timer);
  }

  function schedule(delay: number) {
    stop();
    if (wheel.nativeDrag()) return;
    timer = setTimeout(() => {
      if (wheel.busy()) schedule(idleDelay);
      else wheel.close();
    }, delay);
  }

  return {
    stop,
    /** Restarts the pause after the wheel opens, gets the focus or receives input. */
    touch() {
      if (wheel.hasFiles() && wheel.hasFocus()) stop();
      else schedule(idleDelay);
    },
    blur() {
      schedule(wheel.hasFiles() ? blurDelay : idleDelay);
    },
  };
}
