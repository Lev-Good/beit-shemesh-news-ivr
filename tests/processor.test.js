'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createProcessor } = require('../src/services/processor');
const config = { previewPath: '0/0/6/preview', aiRetryCount: 0, aiRetryDelayMs: 0 };

test('מעבד Gemini, יוצר TTS ומעלה תצוגה מקדימה', async () => {
  const uploaded = []; const yemot = { async downloadFile() { return Buffer.from('audio'); }, async uploadFile(path, audio, filename) { uploaded.push({ path, audio, filename }); return { duration: 4 }; }, async deleteFile() {} };
  const processor = createProcessor({ yemot, gemini: { async rewrite() { return { status: 'ok', text: 'שלום', reason: '' }; } }, tts: { async synthesize(text) { return Buffer.from(text); } }, config });
  const job = processor.start('call-1', 'archive.wav'); await job.promise;
  assert.equal(job.status, 'ready'); assert.equal(job.previewPath, '0/0/6/preview/call_1.wav'); assert.equal(job.duration, 4); assert.equal(uploaded[0].audio.toString(), 'שלום'); assert.equal(uploaded[0].filename, 'call_1.wav');
});

test('הקלטה שקטה חוזרת כ-unprocessable ללא יצירת TTS', async () => {
  let ttsCalls = 0; const yemot = { async downloadFile() { return Buffer.from('silence'); }, async uploadFile() { throw new Error('לא אמור לקרות'); } };
  const processor = createProcessor({ yemot, gemini: { async rewrite() { return { status: 'unprocessable', text: '', reason: 'שקט' }; } }, tts: { async synthesize() { ttsCalls++; } }, config });
  const job = processor.start('silent', 'archive.wav'); await job.promise;
  assert.equal(job.status, 'unprocessable'); assert.equal(ttsCalls, 0);
});

test('כשל AI ו-TTS מסומן failed אחרי מספר הניסיונות', async () => {
  let calls = 0; const yemot = { async downloadFile() { return Buffer.from('audio'); } };
  const processor = createProcessor({ yemot, gemini: { async rewrite() { calls++; return { status: 'ok', text: 'הודעה', reason: '' }; } }, tts: { async synthesize() { throw new Error('TTS offline'); } }, config: { ...config, aiRetryCount: 1 } });
  const job = processor.start('failure', 'archive.wav'); await job.promise;
  assert.equal(job.status, 'failed'); assert.equal(calls, 2);
});

test('כאשר מועבר מספר טלפון הוא משמש כשם הקובץ המועלה לימות', async () => {
  const uploaded = []; const yemot = { async downloadFile() { return Buffer.from('audio'); }, async uploadFile(path, audio, filename) { uploaded.push({ path, filename }); return { duration: 3 }; } };
  const processor = createProcessor({ yemot, gemini: { async rewrite() { return { status: 'ok', text: 'שלום', reason: '' }; } }, tts: { async synthesize(text) { return Buffer.from(text); } }, config });
  const job = processor.start('call-2', 'archive.wav', { previewDir: '2/2/preview', phone: '052-1234567' }); await job.promise;
  assert.equal(job.status, 'ready');
  assert.equal(job.previewPath, '2/2/preview/0521234567_call_2.wav');
  assert.equal(uploaded[0].filename, '0521234567.wav');
});

test('הקובץ שחוזר מה-AI נושא את מספר הטלפון', async () => {
  const uploads = [];
  const yemot = { async downloadFile() { return Buffer.from('x'); }, async uploadFile(p, b, n) { uploads.push([p, n]); return { duration: 3 }; } };
  const proc = require('../src/services/processor').createProcessor({ yemot, gemini: { async rewrite() { return { status: 'ok', text: 'טקסט', reason: '' }; } }, tts: { async synthesize() { return Buffer.from('y'); } }, config: { previewPath: 'prev', aiRetryCount: 0, aiRetryDelayMs: 0, ttsProvider: 'gemini' } });
  const job = proc.start('abc', 'a.wav', { phone: '0521234567' }); await job.promise;
  assert.equal(job.previewPath, 'prev/0521234567_abc.wav'); assert.deepEqual(uploads, [['prev/0521234567_abc.wav', '0521234567.wav']]);
});
