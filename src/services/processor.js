'use strict';
const { log } = require('../logger');
const { withPhone } = require('../utils/phoneName');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function createProcessor({ yemot, gemini, tts, config }) {
  const jobs = new Map();
  function execute(callId, originalPath, opts = {}) {
    const { previewDir = config.previewPath, promptPath = null, voice = null, phone = null } = typeof opts === 'string' ? { previewDir: opts } : (opts || {});
    const job = { callId, originalPath, status: 'processing', previewPath: null, result: null, error: null, attempts: 0, promise: null }; jobs.set(callId, job);
    job.promise = (async () => {
      for (let attempt = 0; attempt <= config.aiRetryCount; attempt++) {
        job.attempts = attempt + 1;
        try {
          const audio = await yemot.downloadFile(originalPath); const result = await gemini.rewrite(audio, 'audio/wav', promptPath);
          job.result = result;
          if (result.status === 'unprocessable') { job.status = 'unprocessable'; return job; }
          const safeId = String(callId).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 100) || 'call';
          const previewName = withPhone(phone, safeId);
          const targetDir = previewDir || config.previewPath;
          const canUseYemotVoice = typeof yemot.uploadTextFile === 'function';
          const readyWithYemotVoice = async () => {
            const preview = `${targetDir}/${previewName}.tts`;
            await yemot.uploadTextFile(preview, result.text);
            job.previewPath = preview; job.duration = 0; job.status = 'ready'; return job;
          };
          if (config.ttsProvider === 'yemot' && canUseYemotVoice) return await readyWithYemotVoice();
          let spoken;
          try { spoken = await tts.synthesize(result.text, voice); } catch (error) {
            // A used-up daily quota will not recover on a retry, so the line's own voice reads the message instead.
            const outOfQuota = /429|402|RESOURCE_EXHAUSTED|quota/i.test(`${error?.status || ''} ${error?.message || error}`);
            if (!canUseYemotVoice || !(outOfQuota || attempt >= config.aiRetryCount)) throw error;
            log('warn', 'tts_fallback', error, callId);
            return await readyWithYemotVoice();
          }
          const preview = `${targetDir}/${previewName}.wav`;
          const uploadExt = config.ttsProvider === 'edge' ? 'mp3' : 'wav';
          const safePhone = String(phone || '').replace(/[^0-9A-Za-z]/g, '');
          const uploadName = safePhone && safePhone.toLowerCase() !== 'unknown' ? `${safePhone}.${uploadExt}` : `${safeId}.${uploadExt}`;
          const uploaded = await yemot.uploadFile(preview, spoken, uploadName);
          job.previewPath = preview; job.duration = Number(uploaded.duration); job.status = 'ready'; return job;
        } catch (error) { job.error = error; if (attempt < config.aiRetryCount) await sleep(config.aiRetryDelayMs); }
      }
      job.status = 'failed'; log('error', 'processor', job.error, callId); return job;
    })();
    return job;
  }
  return {
    jobs, start: execute,
    async wait(callId, timeoutMs) {
      const job = jobs.get(callId); if (!job) throw new Error('משימת העיבוד לא נמצאה');
      if (job.status !== 'processing') return job;
      await Promise.race([job.promise, new Promise(resolve => setTimeout(resolve, timeoutMs))]); return job;
    },
    async removePreview(callId) { const job = jobs.get(callId); try { if (job?.previewPath) await yemot.deleteFile(job.previewPath); } finally { if (job) job.previewPath = null; jobs.delete(callId); } },
    async discard(callId) { await this.removePreview(callId).catch(() => {}); jobs.delete(callId); },
    forget(callId) { jobs.delete(callId); }
  };
}
module.exports = { createProcessor };
