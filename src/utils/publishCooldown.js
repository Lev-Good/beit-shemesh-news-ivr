'use strict';
const { Mutex } = require('./mutex');

function normalizePhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw || raw.toLowerCase() === 'unknown') return '';
  const digits = raw.replace(/\D/g, '');
  return digits || raw;
}

function parseStore(raw) {
  if (!raw || !String(raw).trim()) return {};
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function createPublishCooldown({ yemot, cooldownMs = 24 * 3600 * 1000, now = Date.now } = {}) {
  const memory = new Map();
  const mutex = new Mutex();

  const filePath = dir => `${String(dir || '').replace(/^\/+|\/+$/g, '')}/publish_cooldown.json`;

  async function loadMerged(dir) {
    const key = String(dir || '').replace(/^\/+|\/+$/g, '');
    const merged = { ...(memory.get(key) || {}) };
    if (yemot && typeof yemot.downloadTextFile === 'function') {
      try {
        const remote = parseStore(await yemot.downloadTextFile(filePath(key)));
        for (const [p, ts] of Object.entries(remote)) {
          const num = Number(ts);
          if (Number.isFinite(num) && (!merged[p] || num > merged[p])) merged[p] = num;
        }
      } catch {}
    }
    const cutoff = now() - cooldownMs;
    const pruned = {};
    for (const [p, ts] of Object.entries(merged)) {
      if (Number.isFinite(ts) && ts > cutoff) pruned[p] = ts;
    }
    memory.set(key, pruned);
    return pruned;
  }

  return {
    async canPublish(dir, phone) {
      if (!cooldownMs || cooldownMs <= 0) return { allowed: true };
      const key = normalizePhone(phone);
      if (!key) return { allowed: true };
      const store = await loadMerged(dir);
      const last = store[key];
      if (last && now() - last < cooldownMs) {
        return { allowed: false, retryAfterMs: cooldownMs - (now() - last) };
      }
      return { allowed: true };
    },

    async recordPublish(dir, phone) {
      if (!cooldownMs || cooldownMs <= 0) return;
      const key = normalizePhone(phone);
      if (!key) return;
      const dirKey = String(dir || '').replace(/^\/+|\/+$/g, '');
      await mutex.runExclusive(async () => {
        const store = await loadMerged(dirKey);
        store[key] = now();
        memory.set(dirKey, store);
        if (yemot && typeof yemot.uploadTextFile === 'function') {
          try {
            await yemot.uploadTextFile(filePath(dirKey), JSON.stringify(store));
          } catch {}
        }
      });
    }
  };
}

module.exports = { createPublishCooldown, normalizePhone };
