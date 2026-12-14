const DB_NAME = 'her-archive-local-v1';
const DB_VERSION = 1;
const BACKUP_SCHEMA = 'her-archive-backup';
const BACKUP_VERSION = 3;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;
const MAX_RECORDS = 5000;
const MAX_DIARY_ENTRIES = 2000;
const DIARY_KINDS = ['journal', 'inspiration', 'story'];
const CATEGORIES = ['头像', '半身', '全身', '立绘', '模型', '其他'];
const STATUSES = ['confirmed', 'estimated', 'gift'];
const ORIGINS = ['commission', 'self'];
const IMAGE_TYPES = /^(image\/(png|jpe?g|gif|webp|avif|bmp|x-icon))$/i;
let databasePromise;

function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function defaultProfile() {
  return {
    name: '未命名的她', englishName: 'HER ARCHIVE',
    subtitle: '每一份喜欢，都值得被收藏。', birthday: '', createdDate: localDate(),
    color: '#8974ac', appearance: '', personality: '', story: '', avatar: null,
  };
}

function defaultSettings() {
  return { prices: { 头像: 120, 半身: 300, 全身: 500, 立绘: 800, 模型: 1500, 其他: 200 } };
}

function userError(error) {
  if (error?.name === 'QuotaExceededError') return new Error('本地存储空间不足。请先导出备份，再清理不需要的稿件。');
  if (error?.name === 'ConstraintError') return new Error('稿件编号重复，请重新选择或导入。');
  if (error?.name === 'SecurityError' || error?.name === 'InvalidStateError') {
    return new Error('应用暂时无法访问本机存储。请退出并重新打开藏星后重试。');
  }
  return error instanceof Error ? error : new Error('本地存储失败，请重试。');
}

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('当前系统无法初始化本机档案存储，请重新打开藏星或更新 macOS。'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('artworks')) db.createObjectStore('artworks', { keyPath: 'id' });
    };
    request.onerror = () => reject(userError(request.error));
    request.onblocked = () => reject(new Error('另一个档案馆窗口正在使用旧版存储，请关闭其他窗口后刷新。'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); databasePromise = undefined; };
      resolve(db);
    };
  }).catch(error => { databasePromise = undefined; throw userError(error); });
  return databasePromise;
}

async function transact(storeNames, mode, callback) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    let result;
    let cause;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => { cause ||= transaction.error; };
    transaction.onabort = () => reject(userError(cause || transaction.error || new Error('存储操作未完成，请重试。')));
    const setResult = value => { result = value; };
    const fail = error => {
      cause = error;
      try { transaction.abort(); } catch { reject(userError(error)); }
    };
    try { callback(transaction, setResult, fail); } catch (error) { fail(error); }
  });
}

function textField(value, field, max = 20000) {
  if (typeof value !== 'string' || value.length > max) throw new Error(`${field}格式不正确或内容过长。`);
  return value;
}

function validDate(value, field, empty = false) {
  if (empty && value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${field}格式应为 YYYY-MM-DD。`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error(`${field}不是有效日期。`);
  return value;
}

function validAmount(value, field = '金额') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 999999999) {
    throw new Error(`${field}必须是 0 至 999,999,999 之间的数字。`);
  }
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validImage(value, optional = false) {
  if (optional && (value === null || value === undefined)) return null;
  if (!(value instanceof Blob) || value.size === 0 || !IMAGE_TYPES.test(value.type)) {
    throw new Error('请选择 PNG、JPG、WebP、GIF、AVIF 或 BMP 格式的图片。');
  }
  if (value.size > MAX_IMAGE_BYTES) throw new Error('单张图片不能超过 40 MB，请压缩后重试。');
  return value;
}

function normalizeProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('角色档案格式不正确。');
  const profile = { ...defaultProfile(), ...value };
  for (const field of ['name', 'englishName', 'subtitle']) textField(profile[field], '角色基本信息', 300);
  for (const field of ['appearance', 'personality', 'story']) textField(profile[field], '角色设定', 50000);
  textField(profile.birthday, '生日', 40);
  validDate(profile.createdDate, '相伴日期');
  if (!/^#[a-f\d]{6}$/i.test(profile.color)) throw new Error('角色代表色格式不正确。');
  profile.avatar = validImage(profile.avatar, true);
  return profile;
}

function normalizeSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('估价设置格式不正确。');
  if (value.prices !== undefined && (!value.prices || typeof value.prices !== 'object' || Array.isArray(value.prices))) throw new Error('分类参考价格式不正确。');
  const prices = { ...defaultSettings().prices, ...value.prices };
  for (const category of CATEGORIES) prices[category] = validAmount(prices[category], `${category}参考价`);
  return { ...value, prices };
}

function normalizeArtwork(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('稿件数据格式不正确。');
  const origin = value.origin === undefined ? 'commission' : value.origin;
  if (!ORIGINS.includes(origin)) throw new Error('作品来源必须是约稿或我的创作。');
  const artwork = {
    title: '未命名稿件', category: '其他', artist: '', amount: origin === 'self' ? null : 0, status: 'estimated',
    date: localDate(), tags: [], notes: '', hash: '', groupId: '', ...value, origin,
  };
  if (!artwork.id) artwork.id = globalThis.crypto?.randomUUID?.() || `art-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  textField(artwork.id, '稿件编号', 200);
  if (!CATEGORIES.includes(artwork.category)) throw new Error('稿件分类不正确。');
  if (origin === 'self') {
    artwork.status = 'estimated';
    if (artwork.amount !== null) artwork.amount = validAmount(artwork.amount, '创作估价');
  } else {
    if (!STATUSES.includes(artwork.status)) throw new Error('稿件金额状态不正确。');
    artwork.amount = validAmount(artwork.amount);
    if (artwork.status === 'gift') artwork.amount = 0;
  }
  validDate(artwork.date, '稿件日期');
  for (const field of ['title', 'artist', 'groupId', 'hash']) textField(artwork[field], '稿件信息', 500);
  textField(artwork.notes, '稿件备注', 50000);
  if (!Array.isArray(artwork.tags) || artwork.tags.length > 100) throw new Error('每份稿件最多可以保存 100 个标签。');
  artwork.tags.forEach(tag => textField(tag, '稿件标签', 100));
  artwork.image = validImage(artwork.image);
  return artwork;
}

function validateArtworkGroups(artworks) {
  const groups = new Map();
  for (const artwork of artworks) {
    const group = artwork.groupId || artwork.id;
    const origin = artwork.origin === undefined ? 'commission' : artwork.origin;
    if (groups.has(group) && groups.get(group) !== origin) throw new Error('约稿与我的创作不能归入同一组，请重新选择所属分组。');
    groups.set(group, origin);
  }
}

function normalizeDiaryEntry(value, requireID = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('创作日记格式不正确。');
  const entry = {
    id: value.id ?? (requireID ? '' : globalThis.crypto?.randomUUID?.() || `diary-${Date.now()}-${Math.random().toString(36).slice(2)}`),
    title: value.title, kind: value.kind ?? 'journal', content: value.content,
    date: value.date ?? localDate(), tags: value.tags ?? [],
  };
  textField(entry.id, '日记编号', 200);
  if (!entry.id.trim()) throw new Error('创作日记缺少有效编号。');
  textField(entry.title, '日记标题', 120);
  if (!entry.title.trim()) throw new Error('请填写日记标题。');
  entry.title = entry.title.trim();
  if (!DIARY_KINDS.includes(entry.kind)) throw new Error('日记类型必须是创作日记、灵感或角色故事。');
  textField(entry.content, '日记内容', 50000);
  if (!entry.content.trim()) throw new Error('请写下日记内容。');
  validDate(entry.date, '日记日期');
  if (!Array.isArray(entry.tags) || entry.tags.length > 30) throw new Error('每篇日记最多可以保存 30 个标签。');
  entry.tags.forEach(tag => textField(tag, '日记标签', 100));
  entry.tags = [...new Set(entry.tags.map(tag => tag.trim()).filter(Boolean))];
  return entry;
}

function normalizeDiaryEntries(value = []) {
  if (!Array.isArray(value) || value.length > MAX_DIARY_ENTRIES) throw new Error('创作日记格式不正确，或数量超过 2,000 篇。');
  const entries = value.map(entry => normalizeDiaryEntry(entry, true));
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('创作日记包含重复编号，原档案未被修改。');
  return entries;
}

async function readState() {
  return transact(['meta', 'artworks'], 'readonly', (transaction, setResult, fail) => {
    const result = { profile: defaultProfile(), settings: defaultSettings(), artworks: [], diaryEntries: [] };
    const meta = transaction.objectStore('meta');
    meta.get('profile').onsuccess = event => { if (event.target.result) result.profile = { ...result.profile, ...event.target.result.value }; };
    meta.get('settings').onsuccess = event => {
      try { if (event.target.result) result.settings = normalizeSettings(event.target.result.value); }
      catch (error) { fail(error); }
    };
    meta.get('diaryEntries').onsuccess = event => {
      try { if (event.target.result) result.diaryEntries = normalizeDiaryEntries(event.target.result.value); }
      catch (error) { fail(error); }
    };
    transaction.objectStore('artworks').getAll().onsuccess = event => {
      try { result.artworks = event.target.result.map(normalizeArtwork); }
      catch (error) { fail(error); }
    };
    setResult(result);
  });
}

export const storage = {
  async init() {
    await transact(['meta'], 'readwrite', transaction => {
      const meta = transaction.objectStore('meta');
      for (const [key, value] of [['profile', defaultProfile()], ['settings', defaultSettings()], ['diaryEntries', []]]) {
        meta.get(key).onsuccess = event => { if (!event.target.result) meta.put({ key, value }); };
      }
    });
    return readState();
  },
  getState: readState,
  async saveProfile(patch) {
    await transact(['meta'], 'readwrite', (transaction, setResult, fail) => {
      const meta = transaction.objectStore('meta');
      meta.get('profile').onsuccess = event => {
        try { meta.put({ key: 'profile', value: normalizeProfile({ ...defaultProfile(), ...event.target.result?.value, ...patch }) }); }
        catch (error) { fail(error); }
      };
    });
    return readState();
  },
  async saveSettings(patch) {
    await transact(['meta'], 'readwrite', (transaction, setResult, fail) => {
      const meta = transaction.objectStore('meta');
      meta.get('settings').onsuccess = event => {
        try {
          const prior = event.target.result?.value || defaultSettings();
          meta.put({ key: 'settings', value: normalizeSettings({ ...prior, ...patch, prices: { ...prior.prices, ...patch?.prices } }) });
        } catch (error) { fail(error); }
      };
    });
    return readState();
  },
  async addArtworks(values) {
    if (!Array.isArray(values) || !values.length) throw new Error('请至少选择一份稿件。');
    if (values.length > MAX_RECORDS) throw new Error('一次最多可保存 5,000 份稿件。');
    const artworks = values.map(normalizeArtwork);
    if (new Set(artworks.map(artwork => artwork.id)).size !== artworks.length) throw new Error('这批稿件包含重复编号。');
    validateArtworkGroups(artworks);
    await transact(['artworks'], 'readwrite', (transaction, setResult, fail) => {
      const store = transaction.objectStore('artworks');
      store.getAll().onsuccess = event => {
        try {
          const existing = event.target.result;
          if (existing.length + artworks.length > MAX_RECORDS) throw new Error('当前档案馆最多可保存 5,000 份稿件，请先备份并整理。');
          validateArtworkGroups([...existing, ...artworks]);
          for (const artwork of artworks) store.add(artwork);
        } catch (error) { fail(error); }
      };
    });
    return readState();
  },
  async updateArtwork(id, patch) {
    await transact(['artworks'], 'readwrite', (transaction, setResult, fail) => {
      const store = transaction.objectStore('artworks');
      store.getAll().onsuccess = event => {
        try {
          const existing = event.target.result;
          const prior = existing.find(artwork => artwork.id === id);
          if (!prior) throw new Error('没有找到这份稿件，它可能已经被删除。');
          const updated = normalizeArtwork({ ...prior, ...patch, id });
          validateArtworkGroups([...existing.filter(artwork => artwork.id !== id), updated]);
          store.put(updated);
        } catch (error) { fail(error); }
      };
    });
    return readState();
  },
  async deleteArtwork(id) {
    await transact(['artworks'], 'readwrite', transaction => transaction.objectStore('artworks').delete(id));
    return readState();
  },
  async saveDiaryEntry(value) {
    const entry = normalizeDiaryEntry(value);
    await transact(['meta'], 'readwrite', (transaction, setResult, fail) => {
      const meta = transaction.objectStore('meta');
      meta.get('diaryEntries').onsuccess = event => {
        try {
          const existing = normalizeDiaryEntries(event.target.result?.value);
          const index = existing.findIndex(prior => prior.id === entry.id);
          if (index >= 0) existing[index] = entry;
          else existing.push(entry);
          meta.put({ key: 'diaryEntries', value: normalizeDiaryEntries(existing) });
        } catch (error) { fail(error); }
      };
    });
    return readState();
  },
  async deleteDiaryEntry(id) {
    textField(id, '日记编号', 200);
    if (!id.trim()) throw new Error('请选择要删除的日记。');
    await transact(['meta'], 'readwrite', (transaction, setResult, fail) => {
      const meta = transaction.objectStore('meta');
      meta.get('diaryEntries').onsuccess = event => {
        try {
          const existing = normalizeDiaryEntries(event.target.result?.value);
          meta.put({ key: 'diaryEntries', value: existing.filter(entry => entry.id !== id) });
        } catch (error) { fail(error); }
      };
    });
    return readState();
  },
  async clearAll() {
    await transact(['meta', 'artworks'], 'readwrite', transaction => {
      transaction.objectStore('artworks').clear();
      const meta = transaction.objectStore('meta');
      meta.clear();
      meta.put({ key: 'profile', value: defaultProfile() });
      meta.put({ key: 'settings', value: defaultSettings() });
      meta.put({ key: 'diaryEntries', value: [] });
    });
    return readState();
  },
};

export function readFile(file) {
  return new Promise((resolve, reject) => {
    if (!(file instanceof Blob)) { reject(new Error('未读取到有效文件。')); return; }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取文件，请重新选择。'));
    reader.onabort = () => reject(new Error('文件读取已取消。'));
    reader.readAsDataURL(file);
  });
}

export async function hashFile(file) {
  if (!globalThis.crypto?.subtle) throw new Error('应用暂时无法校验作品，请重新打开藏星后重试。');
  const buffer = await file.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

const CUES = [
  { re: /实际支付|实际付款|实付款|实付金额|付款金额|支付金额|实收金额|实付|实收|paid|amount\s*paid/gi, score: 0.98 },
  { re: /应付金额|订单总额|总金额|总费用|合计|总计|总额|应付|total/gi, score: 0.87 },
  { re: /商品金额|商品总价|稿费|金额|小计|价格|原价|price|subtotal/gi, score: 0.66 },
  { re: /优惠|折扣|红包|立减|减免|抵扣|退款|运费|定金|订金|尾款|discount|refund|shipping/gi, score: 0.25 },
];

function findCue(text) {
  const hits = [];
  for (const cue of CUES) {
    cue.re.lastIndex = 0;
    let match;
    while ((match = cue.re.exec(text))) hits.push({ label: match[0], score: cue.score, index: match.index, end: match.index + match[0].length });
  }
  // Prefer the most specific cue when short labels overlap with longer ones.
  return hits.filter(hit => !hits.some(other => other !== hit && other.index <= hit.index && other.end >= hit.end && other.end - other.index > hit.end - hit.index))
    .sort((a, b) => a.index - b.index);
}

export function extractAmounts(input) {
  if (typeof input !== 'string') return [];
  const normalized = input.replace(/[０-９]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
    .replace(/[．。]/g, '.').replace(/，/g, ',').replace(/：/g, ':');
  const lines = normalized.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean);
  const candidates = [];
  let order = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    const cues = findCue(line);
    const dateRanges = [];
    for (const match of line.matchAll(/\d{4}\s*[-/年]\s*\d{1,2}\s*[-/月]\s*\d{1,2}(?:日)?|\d{1,2}:\d{2}(?::\d{2})?/g)) {
      dateRanges.push([match.index, match.index + match[0].length]);
    }
    const numberPattern = /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?/g;
    for (const match of line.matchAll(numberPattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (dateRanges.some(([left, right]) => start >= left && start < right)) continue;
      if (/[\d.]/.test(line[start - 1] || '') || /[\d.]/.test(line[end] || '')) continue;
      const before = line.slice(Math.max(0, start - 28), start);
      const after = line.slice(end, end + 12);
      if (/[-−]\s*$/.test(before)) continue;
      const currencyPrefix = /[¥￥]\s*$|(?:RMB|CNY|人民币)\s*:?\s*$/i.test(before);
      const currencySuffix = /^\s*(?:元|块|RMB|CNY|人民币)/i.test(after);
      let cue = cues.filter(hit => hit.end <= start && start - hit.end < 24).slice(-1)[0];
      if (!cue) cue = cues.find(hit => hit.index >= end && hit.index - end < 6);
      if (!cue && lineIndex > 0 && start < 5 && lines[lineIndex - 1].length < 35) cue = findCue(lines[lineIndex - 1]).slice(-1)[0];
      const digits = match[0].replace(/[,\.]/g, '');
      if (digits.length > 9 && !currencyPrefix && !currencySuffix) continue;
      if (/订单号|订单编号|交易号|流水号|手机号|手机号码|电话|order\s*(?:id|no)/i.test(before) && !currencyPrefix && !currencySuffix) continue;
      if (!currencyPrefix && !currencySuffix && !cue) continue;
      if (/^\s*(?:年|月|日|张|件|个|份|%|折)/.test(after) && !currencyPrefix && !currencySuffix) continue;
      const amount = Number(match[0].replace(/,/g, ''));
      if (!Number.isFinite(amount) || amount < 0 || amount > 999999999) continue;
      const confidence = Math.min(0.99, (cue?.score || 0.59) + ((currencyPrefix || currencySuffix) ? 0.01 : 0));
      candidates.push({ amount, label: cue?.label || '图片中的金额', confidence, source: line.slice(0, 220), order: order++ });
    }
  }
  candidates.sort((a, b) => b.confidence - a.confidence || a.order - b.order);
  const seen = new Set();
  return candidates.filter(candidate => {
    if (seen.has(candidate.amount)) return false;
    seen.add(candidate.amount);
    delete candidate.order;
    return true;
  }).slice(0, 12);
}

let tesseractScriptPromise;
let receiptWorker;
let receiptQueue = Promise.resolve();
let progressListener;

function loadTesseract() {
  if (globalThis.Tesseract?.createWorker) return Promise.resolve(globalThis.Tesseract);
  if (tesseractScriptPromise) return tesseractScriptPromise;
  tesseractScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/tesseract.min.js', import.meta.url).href;
    script.async = true;
    script.onload = () => globalThis.Tesseract?.createWorker
      ? resolve(globalThis.Tesseract)
      : reject(new Error('本地文字识别组件未能启动。'));
    script.onerror = () => { script.remove(); reject(new Error('无法加载本地文字识别组件。请确认软件文件完整，或手动填写付款金额。')); };
    document.head.append(script);
  }).catch(error => { tesseractScriptPromise = undefined; throw error; });
  return tesseractScriptPromise;
}

export function recognizeReceipt(file, onProgress = () => {}) {
  const recognize = async () => {
    validImage(file);
    progressListener = onProgress;
    try {
      onProgress({ status: '正在准备本地文字识别', progress: 0 });
      const Tesseract = await loadTesseract();
      if (!receiptWorker) {
        const vendor = new URL('./vendor/', import.meta.url).href;
        let rejectInitialization;
        let initializationTimer;
        const initializationError = new Promise((resolve, reject) => { rejectInitialization = reject; });
        const pendingWorker = Tesseract.createWorker('chi_sim+eng', 1, {
          workerPath: `${vendor}worker.min.js`, corePath: vendor,
          langPath: `${vendor}lang`, gzip: true, workerBlobURL: false,
          errorHandler: error => rejectInitialization(new Error(String(error))),
          logger: event => {
            const labels = {
              'loading tesseract core': '正在加载识别引擎',
              'initializing tesseract': '正在初始化识别引擎',
              'loading language traineddata': '正在加载中文字库',
              'initializing api': '正在准备图片',
              'recognizing text': '正在识别付款截图',
            };
            progressListener?.({ ...event, status: labels[event.status] || '正在准备文字识别' });
          },
        });
        const timeout = new Promise((resolve, reject) => {
          initializationTimer = setTimeout(() => reject(new Error('文字识别组件加载超时。')), 90000);
        });
        try { receiptWorker = await Promise.race([pendingWorker, initializationError, timeout]); }
        catch (error) {
          // If initialization resolves after a timeout, release its memory.
          pendingWorker.then(worker => worker.terminate()).catch(() => {});
          throw error;
        } finally { clearTimeout(initializationTimer); }
        await receiptWorker.setParameters({ preserve_interword_spaces: '1' });
      }
      const result = await receiptWorker.recognize(file);
      const text = result?.data?.text || '';
      onProgress({ status: '识别完成，请核对金额', progress: 1 });
      return { text, amounts: extractAmounts(text) };
    } catch (error) {
      if (receiptWorker) { try { await receiptWorker.terminate(); } catch {} receiptWorker = undefined; }
      if (error?.message?.includes('请选择') || error?.message?.includes('40 MB')) throw error;
      throw new Error('付款截图识别未完成。请确认软件文件完整，或手动填写并确认金额。');
    } finally { progressListener = undefined; }
  };
  const task = receiptQueue.then(recognize, recognize);
  receiptQueue = task.catch(() => {});
  return task;
}

export async function exportBackup(providedState) {
  const state = providedState || await readState();
  const profile = normalizeProfile(state.profile);
  const settings = normalizeSettings(state.settings);
  const artworks = state.artworks.map(normalizeArtwork);
  const diaryEntries = normalizeDiaryEntries(state.diaryEntries);
  validateArtworkGroups(artworks);
  const payload = {
    schema: BACKUP_SCHEMA, version: BACKUP_VERSION, exportedAt: new Date().toISOString(),
    profile: { ...profile, avatar: profile.avatar ? await readFile(profile.avatar) : null },
    settings, artworks: [], diaryEntries,
  };
  // Process one image at a time to avoid allocating many parallel base64 buffers.
  for (const artwork of artworks) payload.artworks.push({ ...artwork, image: await readFile(artwork.image) });
  const file = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  if (file.size > MAX_BACKUP_BYTES) throw new Error('当前完整备份超过 256 MB。请先压缩大图，或减少稿件后重试。');
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  const name = (profile.name.trim() || '她的档案馆').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').slice(0, 60);
  anchor.download = `${name}-完整备份-${localDate()}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function decodeImage(data, optional = false) {
  if (optional && data === null) return null;
  if (typeof data !== 'string') throw new Error('备份中的图片数据不完整。');
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(data);
  if (!match || match[2].length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 4) throw new Error('备份包含不支持或过大的图片。');
  let binary;
  try { binary = atob(match[2]); } catch { throw new Error('备份中的图片无法解码。'); }
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return validImage(new Blob([bytes], { type: match[1] }));
}

export async function importBackup(file) {
  if (!(file instanceof Blob) || file.size === 0) throw new Error('请选择完整的 JSON 备份文件。');
  if (file.size > MAX_BACKUP_BYTES) throw new Error('备份文件超过 256 MB，请分开整理稿件后重新导出。');
  let payload;
  try { payload = JSON.parse(await file.text()); } catch { throw new Error('备份无法读取，请选择由档案馆导出的 JSON 文件。'); }
  if (!payload || payload.schema !== BACKUP_SCHEMA || ![1, 2, BACKUP_VERSION].includes(payload.version)) throw new Error('这不是受支持的档案馆备份文件。');
  if (!payload.profile || !payload.settings || !Array.isArray(payload.artworks) || payload.artworks.length > MAX_RECORDS) {
    throw new Error('备份结构不完整，或稿件数量超过 5,000 份。');
  }
  if (payload.version === BACKUP_VERSION && !Array.isArray(payload.diaryEntries)) throw new Error('新版备份缺少完整的创作日记，原档案未被修改。');
  const profile = normalizeProfile({ ...payload.profile, avatar: decodeImage(payload.profile.avatar, true) });
  const settings = normalizeSettings(payload.settings);
  const diaryEntries = normalizeDiaryEntries(payload.diaryEntries);
  const ids = new Set();
  const artworks = payload.artworks.map(value => {
    if (!value || typeof value.id !== 'string' || !value.id.trim()) throw new Error('备份中的稿件缺少有效编号。');
    if (ids.has(value.id)) throw new Error('备份包含重复的稿件编号，原档案未被修改。');
    ids.add(value.id);
    if (!Object.prototype.hasOwnProperty.call(value, 'amount')) throw new Error('备份中的作品缺少金额字段。');
    return normalizeArtwork({ ...value, image: decodeImage(value.image) });
  });
  validateArtworkGroups(artworks);
  // Validation and image decoding finish before opening the single replacement transaction.
  await transact(['meta', 'artworks'], 'readwrite', transaction => {
    const meta = transaction.objectStore('meta');
    const store = transaction.objectStore('artworks');
    store.clear();
    meta.clear();
    meta.put({ key: 'profile', value: profile });
    meta.put({ key: 'settings', value: settings });
    meta.put({ key: 'diaryEntries', value: diaryEntries });
    for (const artwork of artworks) store.add(artwork);
  });
  return readState();
}
