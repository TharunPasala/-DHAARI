'use strict';
(function (global) {
  const DB_NAME = 'dhaari_v3_offline';
  const DB_VERSION = 1;

  function openOfflineDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) return reject(new Error('IndexedDB not supported'));
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('syncQueue')) db.createObjectStore('syncQueue', { keyPath: 'opId' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveLocal(key, value) {
    try {
      const db = await openOfflineDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('cache', 'readwrite');
        tx.objectStore('cache').put({ key, value, updatedAt: new Date().toISOString() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch { return false; }
  }

  async function loadLocal(key) {
    try {
      const db = await openOfflineDb();
      return new Promise((resolve) => {
        const tx = db.transaction('cache', 'readonly');
        const req = tx.objectStore('cache').get(key);
        req.onsuccess = () => resolve(req.result ? req.result.value : null);
        req.onerror = () => resolve(null);
      });
    } catch { return null; }
  }

  async function queueOperation(userId, opType, payload) {
    const db = await openOfflineDb();
    const op = {
      opId: `OP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId,
      opType,
      payload,
      clientTimestamp: new Date().toISOString(),
      status: 'Waiting to sync',
      retryCount: 0
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction('syncQueue', 'readwrite');
      tx.objectStore('syncQueue').put(op);
      tx.oncomplete = () => resolve(op);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getPendingOps() {
    try {
      const db = await openOfflineDb();
      return new Promise((resolve) => {
        const tx = db.transaction('syncQueue', 'readonly');
        const req = tx.objectStore('syncQueue').getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
    } catch { return []; }
  }

  async function clearSyncedOps(opIds) {
    const db = await openOfflineDb();
    return new Promise((resolve) => {
      const tx = db.transaction('syncQueue', 'readwrite');
      const store = tx.objectStore('syncQueue');
      for (const id of opIds) store.delete(id);
      tx.oncomplete = () => resolve();
    });
  }

  global.DhaariOffline = { saveLocal, loadLocal, queueOperation, getPendingOps, clearSyncedOps };
})(window);
