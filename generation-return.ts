type Output = { id: number; text: string; swipe: number };
type Options = {
  page: Window; identity: () => string; enabled: () => boolean;
  output: (id?: number) => Output | null; returnTo: (id: number) => boolean;
  cancelReturn?: () => void;
};

/** Prefer message receipt and final rendering; generation end is only a fallback. */
export function createGenerationReturn({ page, identity, enabled, output, returnTo, cancelReturn }: Options) {
  let active: { key: string; before: Output | null } | null = null;
  let pending: { key: string; id: number; attempts: number } | null = null;
  let delivered: { key: string; message: Output } | null = null;
  let blocked = false;
  let timer = 0;
  const sameOutput = (a: Output | null | undefined, b: Output) => a?.id === b.id && a.text === b.text && a.swipe === b.swipe;
  const cancel = () => {
    cancelReturn?.();
    active = pending = null;
    blocked = false;
    page.clearTimeout(timer); timer = 0;
  };
  const execute = () => {
    timer = 0;
    const request = pending;
    if (!request) return;
    if (blocked || !enabled() || request.key !== identity()) { pending = null; return; }
    const message = output(request.id);
    if (message?.text.trim()) {
      if (delivered?.key === request.key && sameOutput(delivered.message, message)) { pending = null; return; }
      if (returnTo(message.id)) { delivered = { key: request.key, message }; pending = null; return; }
    }
    // The event can precede DOM insertion, especially with non-streaming output.
    if (++request.attempts < 4) timer = page.setTimeout(execute, 100);
    // A matching render event can still complete the request after polling stops.
    else timer = page.setTimeout(() => { pending = null; timer = 0; }, 5000);
  };
  const queue = (id: number) => {
    if (!enabled() || blocked || !Number.isSafeInteger(id) || id < 0) return;
    page.clearTimeout(timer);
    pending = { key: identity(), id, attempts: 0 };
    timer = page.setTimeout(execute, 100);
  };
  return {
    start(type?: string, _options?: unknown, dryRun?: boolean) {
      cancel(); delivered = null;
      blocked = !!dryRun || type === 'quiet' || type === 'impersonate';
      if (!blocked) active = { key: identity(), before: output() };
    },
    received(id?: number, type?: string) {
      if (type === 'first_message' || type === 'quiet' || type === 'impersonate') return;
      // MESSAGE_RECEIVED carries an actual index; GENERATION_ENDED may carry chat.length.
      const target = typeof id === 'number' ? id : output()?.id;
      if (target !== undefined) queue(target);
    },
    rendered(id: number) {
      if (pending?.id === id && pending.key === identity()) queue(id);
    },
    complete() {
      const run = active;
      active = null;
      if (pending || !run || blocked || !enabled() || run.key !== identity()) return;
      const after = output();
      if (!after?.text.trim() || sameOutput(run.before, after)) return;
      if (delivered?.key !== run.key || !sameOutput(delivered.message, after)) queue(after.id);
    },
    interrupt() { if (pending) { cancel(); blocked = true; } },
    stop() { cancel(); blocked = true; },
    cancel,
  };
}
