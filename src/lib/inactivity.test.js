import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inactivityDeadline, SILENCE_TIMEOUT_MS } from './inactivity.ts';
test('microphone inactivity deadline stops at 30 seconds and speech resets the timer', () => {
  let now = 0, fired = 0, id = 0; const tasks = new Map();
  const schedule = (fn, ms) => { tasks.set(++id, { fn, at: now + ms }); return id; };
  const unschedule = id => tasks.delete(id);
  const advance = ms => { now += ms; for (const [id, task] of tasks) if (task.at <= now) { tasks.delete(id); task.fn(); } };
  const idle = inactivityDeadline(() => fired++, SILENCE_TIMEOUT_MS, schedule, unschedule);
  idle.activity(); advance(29000); assert.equal(fired, 0);
  idle.activity(); advance(29999); assert.equal(fired, 0); advance(1); assert.equal(fired, 1);
  idle.dispose(); idle.activity(); advance(60000); assert.equal(fired, 1); assert.equal(tasks.size, 0);
});
