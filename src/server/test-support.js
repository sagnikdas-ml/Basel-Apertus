// Test helpers only: a real check-in code service whose outgoing Brevo messages are captured in memory.
import { createCheckinCodes } from './email-otp.js';
import { createFrontDesk } from './front-desk.js';
export function testCheckinCodes(now = Date.now) {
  const sent = [];
  const service = createCheckinCodes({ BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'hotel@example.com' }, async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response('{}', { status: 200 });
  }, now);
  const lastCode = () => sent.at(-1)?.textContent.match(/code is ([A-Z0-9]{4})/)?.[1] || '';
  return { ...service, lastCode };
}
export const testDesk = (guests = [], now = Date.now) => createFrontDesk(guests, now, undefined, { codes: testCheckinCodes(now) });
