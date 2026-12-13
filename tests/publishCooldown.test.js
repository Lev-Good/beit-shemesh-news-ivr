'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPublishCooldown } = require('../src/utils/publishCooldown');
const { createCallFlow } = require('../src/yemot/callFlow');

function createMockYemot() {
  const files = {};
  return {
    files,
    async downloadTextFile(path) { return files[path] || ''; },
    async uploadTextFile(path, contents) { files[path] = contents; }
  };
}

test('הגבלת 24 שעות חוסמת פרסום נוסף ומשחררת אחרי 24 שעות', async () => {
  let clock = 1_700_000_000_000;
  const yemot = createMockYemot();
  const cooldown = createPublishCooldown({ yemot, cooldownMs: 24 * 3600 * 1000, now: () => clock });

  assert.equal((await cooldown.canPublish('2/1', '052-1234567')).allowed, true);
  await cooldown.recordPublish('2/1', '052-1234567');

  const blocked = await cooldown.canPublish('2/1', '0521234567');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);

  // לאחר 23 שעות עדיין חסום
  clock += 23 * 3600 * 1000;
  assert.equal((await cooldown.canPublish('2/1', '0521234567')).allowed, false);

  // לאחר 24 שעות בדיוק מותר שוב
  clock += 3600 * 1000;
  assert.equal((await cooldown.canPublish('2/1', '0521234567')).allowed, true);
});

test('המגבלה נשמרת בימות ושורדת הפעלה מחדש של השרת', async () => {
  const clock = 1_700_000_000_000;
  const yemot = createMockYemot();
  const firstInstance = createPublishCooldown({ yemot, cooldownMs: 24 * 3600 * 1000, now: () => clock });
  await firstInstance.recordPublish('1', '0501112222');

  // מופע חדש לגמרי (כמו אחרי Restart ב-Render)
  const restartedInstance = createPublishCooldown({ yemot, cooldownMs: 24 * 3600 * 1000, now: () => clock + 60_000 });
  const check = await restartedInstance.canPublish('1', '0501112222');
  assert.equal(check.allowed, false);
  assert.equal((await restartedInstance.canPublish('2/1', '0501112222')).allowed, true);
});

test('זרימת שיחה: פרסום חוסם שיחה חוזרת תוך 24 שעות, וניתוק ללא פרסום לא חוסם', async () => {
  const clock = 1_700_000_000_000;
  const yemot = {
    ...createMockYemot(),
    async copyFile() {},
    async deleteFile() {}
  };
  const publishCooldown = createPublishCooldown({ yemot, cooldownMs: 24 * 3600 * 1000, now: () => clock });
  const processor = {
    start(id) { return { status: 'ready', previewPath: `preview/${id}.wav`, result: { text: 'הודעה' } }; },
    async discard() {},
    async removePreview() {}
  };
  const publisher = { async publish() { return { number: 1 }; } };
  const rateLimiter = { allow() { return true; } };
  const config = { publishPath: '1', archivePath: '0/0/6/archive', maxRecordingSeconds: 120, maxWaitSeconds: 0.01 };
  const flow = createCallFlow({ yemot, processor, publisher, rateLimiter, publishCooldown, config, logger() {} });

  let cooldownMessages = 0;
  let records = 0;
  const makeIo = (choice = '1') => ({
    async record() { records++; return 'rec.wav'; },
    async waiting() { return '0'; },
    async waitMore() { return '2'; },
    async preview() { return choice; },
    async aiFailure() { return '2'; },
    async unprocessable() {},
    async noRecording() {},
    async rateLimited() {},
    async publishCooldown() { cooldownMessages++; },
    async published() {},
    async error() {}
  });

  // שלוחת מנהלים (0/0/6 -> 1) ללא enforceCooldown אינה מוגבלת ל-24 שעות
  const r1 = await flow.run({ callId: 'c1', phone: '0549998888' }, makeIo('1'));
  assert.equal(r1.state, 'published');
  const r2 = await flow.run({ callId: 'c2', phone: '0549998888' }, makeIo('1'));
  assert.equal(r2.state, 'published');
  assert.equal(cooldownMessages, 0);
  assert.equal(records, 2);

  // במת המאזינים (2/2 -> 2/1) עם enforceCooldown חוסמת שיחה שנייה תוך 24 שעות
  const r3 = await flow.run({ callId: 'c3', phone: '0549998888' }, makeIo('1'), { publish: '2/1', archive: '2/2/archive', preview: '2/2/preview', enforceCooldown: true });
  assert.equal(r3.state, 'published');
  const r4 = await flow.run({ callId: 'c4', phone: '0549998888' }, makeIo('1'), { publish: '2/1', archive: '2/2/archive', preview: '2/2/preview', enforceCooldown: true });
  assert.equal(r4.state, 'cooldown_limited');
  assert.equal(cooldownMessages, 1);
  assert.equal(records, 3);
});
