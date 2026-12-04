export const SILENCE_TIMEOUT_MS = 30_000;
export function inactivityDeadline(onIdle: () => void, delay = SILENCE_TIMEOUT_MS, schedule = setTimeout, unschedule = clearTimeout) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const stop = () => { if (timer !== undefined) unschedule(timer); timer = undefined; };
  return {
    activity() { if (closed) return; stop(); timer = schedule(() => { timer = undefined; if (!closed) onIdle(); }, delay); },
    dispose() { closed = true; stop(); },
  };
}
