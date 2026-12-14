import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

// A deliberately small transactional IndexedDB boundary. These tests execute the
// real validators and service methods without reading any user's WKWebView data.
// Native UI/IndexedDB integration is validated separately in the application.
class MemoryDatabase {
  constructor() { this.stores = new Map(); this.failDiaryWrite = false; }
  get objectStoreNames() { return { contains: name => this.stores.has(name) }; }
  createObjectStore(name) { this.stores.set(name, new Map()); }
  transaction(names, mode) {
    const database = this;
    const copies = new Map(names.map(name => [name, structuredClone(this.stores.get(name))]));
    let pending = 0, finished = false;
    const transaction = {
      error: null,
      abort() { if (finished) return; finished = true; queueMicrotask(() => transaction.onabort?.()); },
      objectStore(name) {
        const values = copies.get(name);
        const enqueue = work => {
          const request = {};
          pending++;
          queueMicrotask(() => {
            if (finished) return;
            try {
              request.result = work();
              request.onsuccess?.({ target: request });
            } catch (error) {
              transaction.error = error;
              request.error = error;
              request.onerror?.({ target: request });
              transaction.onerror?.();
              transaction.abort();
            }
            pending--;
            queueMicrotask(() => {
              if (pending || finished) return;
              finished = true;
              if (mode === 'readwrite') for (const [storeName, copy] of copies) database.stores.set(storeName, copy);
              transaction.oncomplete?.();
            });
          });
          return request;
        };
        const put = (value, add = false) => enqueue(() => {
          if (database.failDiaryWrite && value.key === 'diaryEntries') throw new Error('simulated disk write failure');
          const key = name === 'meta' ? value.key : value.id;
          if (add && values.has(key)) throw Object.assign(new Error('duplicate'), { name: 'ConstraintError' });
          values.set(key, structuredClone(value));
        });
        return {
          get: key => enqueue(() => structuredClone(values.get(key))),
          getAll: () => enqueue(() => structuredClone([...values.values()])),
          put: value => put(value), add: value => put(value, true),
          delete: key => enqueue(() => values.delete(key)), clear: () => enqueue(() => values.clear()),
        };
      },
    };
    return transaction;
  }
  close() {}
}
const database = new MemoryDatabase();
let initialized = false, exportedBlob, transactions = 0;
const baseTransaction = database.transaction.bind(database);
database.transaction = (...args) => { transactions++; return baseTransaction(...args); };
const indexedDB = {
  open(name, version) {
    assert.equal(name, 'her-archive-local-v1'); assert.equal(version, 1);
    const request = { result: database };
    queueMicrotask(() => {
      if (!initialized) { initialized = true; request.onupgradeneeded?.(); }
      request.onsuccess?.();
    });
    return request;
  },
};
class FileReader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then(bytes => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload?.();
    }, error => { this.error = error; this.onerror?.(); });
  }
}
const source = (await fs.readFile(new URL('../Web/services.js', import.meta.url), 'utf8'))
  .replace(/^export /gm, '').replaceAll('import.meta.url', "'https://archive.test/services.js'");
const context = vm.createContext({
  Blob, FileReader, indexedDB, crypto: webcrypto, atob, setTimeout() {}, clearTimeout() {},
  document: { createElement() { return { click() {}, remove() {} }; }, body: { append() {} } },
  URL: { createObjectURL(blob) { exportedBlob = blob; return 'blob:backup'; }, revokeObjectURL() {} },
});
vm.runInContext(`${source}\nglobalThis.serviceAPI = { storage, exportBackup, importBackup };`, context);
const { storage, exportBackup, importBackup } = context.serviceAPI;
const file = payload => new Blob([JSON.stringify(payload)], { type: 'application/json' });
const entry = { id: 'diary-one', title: '星光里的她', kind: 'story', content: '第一行\n  第二行保留缩进\n最后一行', date: '2026-11-02', tags: ['星空', '故事'] };
const compare = value => JSON.parse(JSON.stringify(value));
let state = await storage.init();
assert.deepEqual(compare(state.diaryEntries), [], 'legacy archives initialize without diary entries');
await storage.saveProfile({ name: '日记测试角色' });
state = await storage.saveDiaryEntry(entry);
assert.equal(state.profile.name, '日记测试角色');
assert.deepEqual(compare(state.diaryEntries), [entry]);
state = await storage.saveDiaryEntry({ ...entry, title: '新的标题' });
assert.equal(state.diaryEntries.length, 1, 'same ID edits rather than duplicates');
assert.equal(state.diaryEntries[0].title, '新的标题');
state = await storage.saveDiaryEntry({ title: '一点灵感', content: '她有一把会记住歌声的伞。', kind: 'inspiration', date: '2026-11-02' });
assert.equal(state.diaryEntries.length, 2);
assert.ok(state.diaryEntries[1].id, 'new entries receive an ID');
await assert.rejects(storage.saveDiaryEntry({ ...entry, content: '  ' }), /内容/);
await assert.rejects(storage.saveDiaryEntry({ ...entry, date: '2026-02-30' }), /日期/);
assert.equal((await storage.getState()).diaryEntries.length, 2);

const image = new Blob(['unchanged-original-image'], { type: 'image/png' });
const art = { id: 'commission', title: '约稿', category: '头像', amount: 120, status: 'confirmed', date: '2026-11-02', image };
await storage.addArtworks([art, ...[null, 0, 240].map((amount, index) => ({ ...art, id: `self-${index}`, origin: 'self', amount }))]);
state = await storage.getState();
await exportBackup(state);
const payload = JSON.parse(await exportedBlob.text());
assert.equal(payload.version, 3);
assert.equal(payload.diaryEntries.length, 2);
assert.equal(payload.diaryEntries[0].content, entry.content, 'backup keeps multiline content exactly');
await storage.clearAll();
state = await importBackup(exportedBlob);
assert.equal(state.diaryEntries.length, 2);
assert.equal(state.profile.name, '日记测试角色');
assert.deepEqual(compare(state.artworks.slice(1).map(value => value.amount)), [null, 0, 240]);
assert.equal(await state.artworks[0].image.text(), await image.text());

const beforeInvalid = compare(await storage.getState());
const invalidEntries = [
  [{ ...entry, id: '' }], [entry, entry], [{ ...entry, title: '  ' }],
  [{ ...entry, content: 'x'.repeat(50001) }], [{ ...entry, kind: 'unknown' }],
  [{ ...entry, date: '2026-02-30' }], [{ ...entry, tags: Array(31).fill('tag') }],
  [{ ...entry, tags: ['x'.repeat(101)] }], null,
];
for (const diaryEntries of invalidEntries) {
  const countBefore = transactions;
  await assert.rejects(importBackup(file({ ...payload, diaryEntries })));
  assert.equal(transactions, countBefore, 'invalid diaries reject before opening replacement transaction');
  assert.deepEqual(compare(await storage.getState()), beforeInvalid, 'invalid backup preserves the entire archive');
}
const missingDiary = { ...payload }; delete missingDiary.diaryEntries;
await assert.rejects(importBackup(file(missingDiary)), /日记/);

database.failDiaryWrite = true;
await assert.rejects(importBackup(file({ ...payload, profile: { ...payload.profile, name: '不能留下的替换' } })));
database.failDiaryWrite = false;
assert.deepEqual(compare(await storage.getState()), beforeInvalid, 'write failure rolls back images, profile, settings and diaries together');

for (const version of [1, 2]) {
  const legacy = { ...payload, version }; delete legacy.diaryEntries;
  state = await importBackup(file(legacy));
  assert.deepEqual(compare(state.diaryEntries), [], `v${version} without diaries clears old entries`);
  assert.deepEqual(compare(state.artworks.slice(1).map(value => value.amount)), [null, 0, 240]);
  await storage.saveDiaryEntry(entry);
}
const fullDiary = Array.from({ length: 2000 }, (_, index) => ({ ...entry, id: `entry-${index}` }));
state = await importBackup(file({ ...payload, diaryEntries: fullDiary }));
assert.equal(state.diaryEntries.length, 2000);
await assert.rejects(storage.saveDiaryEntry(entry), /2,000/);
state = await storage.saveDiaryEntry({ ...entry, id: 'entry-0', title: '已满时仍可编辑' });
assert.equal(state.diaryEntries.length, 2000);
assert.equal(state.diaryEntries[0].title, '已满时仍可编辑');
state = await storage.deleteDiaryEntry('entry-0');
assert.equal(state.diaryEntries.length, 1999);
assert.equal(state.artworks.length, 4, 'diary deletion leaves artworks intact');
assert.equal(state.profile.name, '日记测试角色');
console.log('PASS: diary CRUD, validation, limits, exact multiline backup v3, legacy v1/v2 replacement, image/null/zero preservation, preflight rejection and transactional rollback.');
