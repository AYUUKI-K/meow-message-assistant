type AutoReaderOptions = {
  page: Window;
  target: () => HTMLElement | null | undefined;
  surface: () => HTMLElement | null;
  onEnd: (signal: AbortSignal) => Promise<boolean>;
  onChange: (running: boolean, speed: number) => void;
};

/** Native scroll keeps the reading position; a small visual offset fills its rounding gaps. */
export function createAutoReader({ page, target, surface, onEnd, onChange }: AutoReaderOptions) {
  let running = false;
  let speed = 24;
  let frame: number | null = null;
  let previous: number | null = null;
  let lastTarget: HTMLElement | null = null;
  let position = 0;
  let actual = 0;
  let bottom = 0;
  let measuredAt = -Infinity;
  let endSince: number | null = null;
  let correction: Animation | null = null;
  let canCorrect = true;
  let endRequest: AbortController | null = null;
  try {
    const saved = Number(page.localStorage.getItem('meow-reading-speed'));
    if ([16, 24, 40, 64].includes(saved)) speed = saved;
  } catch (_) { /* 可选偏好 */ }
  const resetPosition = () => {
    correction?.cancel();
    correction = null;
    previous = lastTarget = endSince = null;
    measuredAt = -Infinity;
  };
  const pause = () => {
    const wasActive = running;
    running = false;
    if (frame !== null) page.cancelAnimationFrame(frame);
    frame = null;
    endRequest?.abort();
    endRequest = null;
    resetPosition();
    if (wasActive) onChange(running, speed);
  };

  const correctRounding = (offset: number) => {
    if (!canCorrect) return;
    if (correction) {
      correction.currentTime = offset + 2;
      return;
    }
    if (Math.abs(offset) < 0.01) return;
    try {
      correction = surface()?.animate(
        [{ translate: '0 -2px' }, { translate: '0 2px' }],
        { duration: 4, fill: 'both', composite: 'add' },
      ) ?? null;
      correction?.pause();
      if (correction) correction.currentTime = offset + 2;
    } catch {
      correction?.cancel();
      correction = null;
      canCorrect = false;
    }
  };

  const advance = async () => {
    resetPosition();
    const request = endRequest = new AbortController();
    let next = false;
    try { next = await onEnd(request.signal); } catch { /* Keep the current floor. */ }
    if (!running || endRequest !== request) return;
    endRequest = null;
    if (!next) pause();
    else frame = page.requestAnimationFrame(tick);
  };

  const tick = (time: number) => {
    frame = null;
    if (!running) return;
    const element = target();
    if (element === undefined && !page.document.hidden) {
      if (lastTarget) resetPosition();
      frame = page.requestAnimationFrame(tick);
      return;
    }
    if (!element || !element.isConnected || page.document.hidden) { pause(); return; }
    const observed = element.scrollTop;
    if (element !== lastTarget || Math.abs(observed - actual) > 0.01) {
      resetPosition();
      lastTarget = element;
      position = actual = observed;
    }
    // Avoid a large jump after a dropped frame or a throttled tab resumes.
    const elapsed = previous === null ? 0 : Math.min(50, Math.max(0, time - previous));
    previous = time;
    if (time - measuredAt >= 120 || position >= bottom) {
      bottom = Math.max(0, element.scrollHeight - element.clientHeight);
      measuredAt = time;
    }
    const nextPosition = Math.min(bottom, position + speed * elapsed / 1000);
    if (nextPosition !== position) {
      position = nextPosition;
      // Host CSS can request smooth scrolling, which would restart an animation every frame.
      element.scrollTo({ top: position, behavior: 'instant' as ScrollBehavior });
      actual = element.scrollTop;
      const offset = actual - position;
      correctRounding(Math.abs(offset) <= 2 ? offset : 0);
    }
    if (position >= bottom) {
      endSince ??= time;
      // Give late image and iframe sizing time to extend the current floor.
      if (time - endSince >= 220) { void advance(); return; }
    } else {
      endSince = null;
    }
    frame = page.requestAnimationFrame(tick);
  };
  return {
    pause,
    get running() { return running; },
    get speed() { return speed; },
    start() {
      const element = target();
      if (running || (element !== undefined && !element?.isConnected) || page.document.hidden) return;
      running = true;
      onChange(running, speed);
      frame = page.requestAnimationFrame(tick);
    },
    setSpeed(value: number) {
      if (![16, 24, 40, 64].includes(value)) return;
      speed = value;
      try { page.localStorage.setItem('meow-reading-speed', String(speed)); } catch (_) { /* 可选偏好 */ }
      onChange(running, speed);
    },
  };
}
