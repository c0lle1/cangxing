import { storage, readFile, hashFile, recognizeReceipt, extractAmounts, exportBackup, importBackup } from './services.js';

const CATEGORIES = ['头像', '半身', '全身', '立绘', '模型', '其他'];
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp']);
const IMAGE_ACCEPT = [...IMAGE_TYPES].join(',');
const DEFAULT_PRICES = { 头像: 120, 半身: 300, 全身: 500, 立绘: 800, 模型: 1500, 其他: 200 };
const STATUS = { confirmed: '已确认', estimated: '预估', gift: '赠图' };
const DIARY_KINDS = { journal: '创作日记', inspiration: '灵感碎片', story: '角色故事' };
const ROUTES = { overview: ['OVERVIEW', '她的私人档案馆'], collection: ['COLLECTION', '稿件收藏'], creations: ['MY CREATIONS', '我的创作'], diary: ['WORDS & WORLDS', '创作日记'], value: ['VALUE & MEMORIES', '身价账本'], profile: ['CHARACTER PROFILE', '角色档案'] };
function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
const money = value => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 }).format(Number(value) || 0);
const number = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(Number(value) || 0);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const id = () => globalThis.crypto?.randomUUID?.() || `oc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const app = document.querySelector('#app');
const modalRoot = document.querySelector('#modal-root');
const toastRoot = document.querySelector('#toast-root');
const imageURLs = new Map();
const avatarURLs = new WeakMap();
let personalData;
let data;
let demo = false;
let route = ROUTES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
let search = '';
let category = '全部';
let sort = 'newest';
let diaryKind = 'all';
let diarySearch = '';
let modal = null;
let upload = null;
let pendingAvatar;
let lastFocus;
let busy = false;
const formBaselines = new WeakMap();

function formSnapshot(form) {
  return JSON.stringify(Array.from(form.elements || []).filter(control => control.name && !['file', 'submit', 'button'].includes(control.type)).map(control => [control.name, control.type === 'checkbox' || control.type === 'radio' ? control.checked : control.value]));
}

function rememberForms(root) {
  root.querySelectorAll('form[data-form]').forEach(form => formBaselines.set(form, formSnapshot(form)));
}

function changedForms(root) {
  return Array.from(root.querySelectorAll('form[data-form]')).some(form => formBaselines.has(form) && formBaselines.get(form) !== formSnapshot(form));
}

function lockForm(form) {
  const controls = Array.from(form.elements || []).map(control => [control, control.disabled]);
  for (const [control] of controls) control.disabled = true;
  return () => { for (const [control, disabled] of controls) control.disabled = disabled; };
}

function hasUnsavedChanges(scope = 'all') {
  if (demo) return false;
  const pageChanged = scope !== 'modal' && (pendingAvatar !== undefined || changedForms(app));
  const modalChanged = scope !== 'page' && (changedForms(modalRoot) || Boolean(upload && (upload.files.length || upload.reading || upload.receiptBusy || upload.receiptText || upload.artist || upload.tags || upload.sameGroup || upload.groupId || upload.date !== upload.initialDate)));
  return Boolean(pageChanged || modalChanged);
}

function requestLeave(scope = 'all') {
  if (busy) { toast('正在保存档案，请稍候再操作。'); return false; }
  return !hasUnsavedChanges(scope) || window.confirm('要放弃尚未保存的内容吗？\n\n确认后将丢弃本次修改；取消可继续编辑。已经保存的档案不会改变。');
}

function requestCloseModal() {
  if (requestLeave('modal')) closeModal();
}

function saveCurrent() {
  if (busy || demo) return;
  const form = modal ? modalRoot.querySelector('form[data-form]') : app.querySelector('form[data-form]');
  if (!form) { toast('当前页面没有需要保存的表单。'); return; }
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

window.herArchive = Object.freeze({ requestLeave, hasUnsavedChanges, saveCurrent });

function icon(name, size = 20) {
  const paths = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
    sparkle: '<path d="m12 3 2.8 6.2L21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z"/>',
    wallet: '<path d="M20 8V5a2 2 0 0 0-2-2H6a3 3 0 0 0 0 6h14v12H6a3 3 0 0 1-3-3V6"/><path d="M16 13h5v4h-5a2 2 0 0 1 0-4Z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M3 16v4a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-4"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    download: '<path d="M12 3v13m-5-5 5 5 5-5M3 17v4h18v-4"/>',
    search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
    edit: '<path d="m15 5 4 4M3 21l4-1L20 7a2.8 2.8 0 0 0-4-4L3 16v5Z"/>',
    shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.sparkle}</svg>`;
}

function originOf(art) { return art?.origin === 'self' ? 'self' : 'commission'; }
function isSelf(art) { return originOf(art) === 'self'; }
function groupKey(art) { return JSON.stringify([originOf(art), art.groupId || art.id]); }
function hasValuation(art) { return art.amount !== null && art.amount !== undefined && Number.isFinite(art.amount); }
function parseTags(value) { return [...new Set(String(value || '').split(/[,，;；\n]/).map(tag => tag.trim()).filter(Boolean))].slice(0, 30); }
function parseAmount(value, optional = false) {
  if (optional && (value === null || value === undefined || String(value).trim() === '')) return null;
  if (value === null || value === undefined || String(value).trim() === '') throw new Error('请填写有效的非负金额。');
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 99999999) throw new Error('请填写 0 至 99,999,999 之间的金额。');
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}
function valuationLabel(art) { return isSelf(art) ? hasValuation(art) ? '自创估价' : '未估价' : STATUS[art.status] || '预估'; }
function amountLabel(art) { return isSelf(art) && !hasValuation(art) ? '未估价' : art.status === 'gift' && !isSelf(art) ? '礼物' : money(art.amount); }
function imageFilename(art) {
  const extension = art.demoImage ? 'svg' : ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico' }[(art.image || art.thumbnail)?.type] || 'png');
  const title = String(art.title || '稿件').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').trim().slice(0, 120) || '稿件';
  return `${title}.${extension}`;
}
function normalize(input) {
  return { profile: input?.profile || {}, settings: { ...input?.settings, prices: { ...DEFAULT_PRICES, ...input?.settings?.prices } }, artworks: Array.isArray(input?.artworks) ? input.artworks.map(art => ({ ...art, origin: originOf(art), ...(isSelf(art) ? { amount: art.amount ?? null, status: 'estimated' } : {}) })) : [], diaryEntries: Array.isArray(input?.diaryEntries) ? input.diaryEntries : [] };
}

function artworkImage(art) {
  if (art.demoImage) return art.demoImage;
  const blob = art.image || art.thumbnail;
  if (!(blob instanceof Blob)) return '';
  const cacheKey = `${art.id}:${blob.size}:${blob.type}`;
  if (!imageURLs.has(cacheKey)) imageURLs.set(cacheKey, URL.createObjectURL(blob));
  return imageURLs.get(cacheKey);
}

function avatarImage() {
  const avatar = pendingAvatar === undefined ? data.profile.avatar : pendingAvatar;
  if (avatar instanceof Blob) {
    if (!avatarURLs.has(avatar)) {
      const url = URL.createObjectURL(avatar);
      avatarURLs.set(avatar, url);
      imageURLs.set(`avatar:${id()}`, url);
    }
    return avatarURLs.get(avatar);
  }
  return demo ? './assets/sample-1.svg' : '';
}

function valuation(artworks = data.artworks) {
  const groups = new Map();
  const rank = { confirmed: 2, estimated: 1, gift: 0 };
  for (const art of artworks) {
    const key = groupKey(art);
    const existing = groups.get(key);
    if (isSelf(art)) {
      // An unvalued variation must never replace an explicitly valued one, even ¥0.
      if (!existing || (hasValuation(art) && (!hasValuation(existing) || art.amount > existing.amount))) groups.set(key, art);
    } else if (!existing || rank[art.status] > rank[existing.status] || (rank[art.status] === rank[existing.status] && Number(art.amount) > Number(existing.amount))) groups.set(key, art);
  }
  let confirmed = 0, estimated = 0, selfValue = 0, gifts = 0, commissions = 0, creations = 0, selfValuedCount = 0, unvaluedCount = 0;
  for (const art of groups.values()) {
    if (isSelf(art)) {
      creations++;
      if (hasValuation(art)) { selfValue += art.amount; selfValuedCount++; }
      else unvaluedCount++;
    } else {
      commissions++;
      if (art.status === 'confirmed') confirmed += Number(art.amount) || 0;
      else if (art.status === 'estimated') estimated += Number(art.amount) || 0;
      else gifts++;
    }
  }
  return { confirmed, estimated, selfValue, total: confirmed + estimated + selfValue, gifts, commissions, creations, selfValuedCount, unvaluedCount, groups: [...groups.values()] };
}

function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(type === 'error' ? 'file' : 'check', 17)}<span>${esc(message)}</span>`;
  toastRoot.append(el);
  setTimeout(() => { el.classList.add('toast-out'); setTimeout(() => el.remove(), 250); }, type === 'error' ? 6500 : 4200);
}

function errorMessage(error) { return error instanceof Error ? error.message : String(error || '操作未完成，请重试。'); }

async function mutate(method, ...args) {
  if (demo) throw new Error('示例为只读。请先点击「建立我的档案」。');
  const result = await storage[method](...args);
  personalData = normalize(result || await storage.getState());
  data = personalData;
  return data;
}

function demoData() {
  return normalize({
    diaryEntries: [
      { id: 'demo-diary-1', kind: 'journal', title: '给她画一件秋天的外套', date: '2026-10-22', tags: ['服装设计', '秋日'], content: '今天想给莉露添一件柔软的外套。\n\n口袋要足够大，能装下沿途捡到的叶子，也能装下她不愿说出口的小秘密。袖口缝一颗淡紫色的星星，像从夜空借来的一点光。' },
      { id: 'demo-diary-2', kind: 'inspiration', title: '如果星星也会写信', date: '2026-10-20', tags: ['一句话', '星空'], content: '也许每一颗流星，都是一封终于找到收信人的信。\n\n想把这个念头留给她，等下次画夜景时再慢慢展开。' },
      { id: 'demo-diary-3', kind: 'story', title: '旧天文台的第一盏灯', date: '2026-10-18', tags: ['世界观', '故事开头'], content: '莉露第一次走进旧天文台时，屋里没有灯。\n\n她把旅途中收集的梦放在窗边，最小的那个忽然亮了起来。从那天开始，迷路的人总能在山顶看见一扇亮着的窗。' },
    ],
    profile: { name: '莉露', englishName: 'LILOU', subtitle: '月光落下的地方，故事正在生长。', birthday: '06-21', createdDate: '2024-06-21', color: '#9a86c8', appearance: '银白长发，淡紫色眼睛。喜欢把小小的星星藏进发间。', personality: '安静、温柔，偶尔会有一点出人意料的执着。', story: '住在旧天文台的少女，收集旅人遗落的梦。每当夜幕降临，她就把它们编成新的星座。' },
    artworks: [
      { id: 'demo-1', title: '月光来信', category: '头像', artist: '薄荷汽水', amount: 280, status: 'confirmed', date: '2026-10-18', tags: ['月光', '日常'], notes: '示例稿件，帮助你预览收藏效果。', demoImage: './assets/sample-1.svg', groupId: 'demo-g1' },
      { id: 'demo-2', title: '花与她的午后', category: '半身', artist: '花间眠', amount: 620, status: 'confirmed', date: '2026-10-09', tags: ['春日', '花园'], notes: '', demoImage: './assets/sample-2.svg', groupId: 'demo-g2' },
      { id: 'demo-3', title: '星河漫游', category: '立绘', artist: '远山', amount: 1280, status: 'confirmed', date: '2026-09-26', tags: ['星空', '设定'], notes: '', demoImage: './assets/sample-3.svg', groupId: 'demo-g3' },
      { id: 'demo-5', origin: 'self', title: '亲手画下的星愿', category: '半身', artist: '我自己', amount: 360, status: 'estimated', date: '2026-10-22', tags: ['自创', '星愿'], notes: '示例自创作品，¥360 为作者自行填写的估价。', demoImage: './assets/sample-5.svg', groupId: 'demo-g5' },
      { id: 'demo-6', origin: 'self', title: '还在生长的小灵感', category: '头像', artist: '我自己', amount: null, status: 'estimated', date: '2026-10-21', tags: ['自创', '练习'], notes: '示例自创作品，尚未填写估价，保留作品但不计入金额。', demoImage: './assets/sample-6.svg', groupId: 'demo-g6' },
      { id: 'demo-4', title: '把云朵送给你', category: '全身', artist: '白桃乌龙', amount: 500, status: 'estimated', date: '2026-09-14', tags: ['云朵'], notes: '示例预估金额，尚未计入已确认身价。', demoImage: './assets/sample-4.svg', groupId: 'demo-g4' },
    ],
  });
}

function setDemo(enabled) {
  if (!requestLeave()) return false;
  demo = enabled;
  data = enabled ? demoData() : personalData;
  pendingAvatar = undefined;
  document.body.dataset.demo = String(demo);
  closeModal();
  render();
  return true;
}

function navigate(next, options = {}) {
  if (!ROUTES[next] || (!options.saved && !requestLeave())) return false;
  closeModal();
  pendingAvatar = undefined;
  route = next;
  if (!['collection', 'creations'].includes(next) && !options.keepSearch) {
    search = '';
    const input = document.querySelector('#search-input');
    if (input) input.value = '';
  }
  if (location.hash !== `#${next}`) history.replaceState(null, '', `#${next}`);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  return true;
}

function render() {
  const [eyebrow, title] = ROUTES[route];
  const globalUpload = document.querySelector('#global-upload');
  if (globalUpload) {
    globalUpload.innerHTML = `<span>＋</span> ${route === 'diary' ? '写一篇' : route === 'creations' ? '上传创作' : '上传稿件'}`;
    globalUpload.setAttribute('aria-label', route === 'diary' ? '写一篇创作日记' : route === 'creations' ? '上传我的创作' : '上传约稿');
  }
  const globalSearch = document.querySelector('#search-input');
  if (globalSearch) {
    globalSearch.value = route === 'diary' ? diarySearch : search;
    globalSearch.placeholder = route === 'diary' ? '寻找一段故事…' : '寻找一份喜欢…';
    globalSearch.setAttribute('aria-label', route === 'diary' ? '搜索创作日记' : '搜索稿件');
  }
  const titleNode = document.querySelector('#page-title');
  const eyebrowNode = document.querySelector('#page-eyebrow');
  if (titleNode) titleNode.textContent = title;
  if (eyebrowNode) eyebrowNode.textContent = eyebrow;
  document.querySelectorAll('[data-route]').forEach(el => {
    const active = el.dataset.route === route;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });
  const nameNode = document.querySelector('#sidebar-name');
  if (nameNode) nameNode.textContent = data.profile.name || '我的 OC';
  const countNode = document.querySelector('#sidebar-count');
  if (countNode) countNode.textContent = `${data.artworks.length} 张珍藏`;
  const nameNodes = document.querySelectorAll('[data-character-name]');
  nameNodes.forEach(el => el.textContent = data.profile.name || '我的 OC');
  const demoBanner = demo ? `<div class="demo-banner"><span>${icon('sparkle', 17)} 你正在浏览示例档案 · 内容仅供预览</span><button class="text-button" data-action="exit-demo">建立我的档案 ${icon('arrow', 15)}</button></div>` : '';
  app.innerHTML = demoBanner + ({ overview: overviewPage, collection: collectionPage, creations: creationsPage, diary: diaryPage, value: valuePage, profile: profilePage }[route])();
  rememberForms(app);
}

function artCard(art, index = 0) {
  const src = artworkImage(art);
  const self = isSelf(art);
  const statusClass = self ? hasValuation(art) ? 'self' : 'unvalued' : art.status;
  return `<button class="art-card" data-action="detail" data-id="${esc(art.id)}" style="--card-index:${index}" aria-label="查看${self ? '自创作品' : '稿件'}：${esc(art.title)}">
    <div class="art-image">${src ? `<img src="${esc(src)}" alt="${esc(art.title)}" loading="lazy">` : `<span class="image-placeholder">${icon('image', 42)}</span>`}<span class="art-category">${esc(art.category)}</span>${self ? '<span class="origin-badge">我的创作</span>' : ''}<span class="art-open">${icon('arrow', 18)}</span></div>
    <div class="art-card-body"><div class="art-title-row"><h3>${esc(art.title || '未命名作品')}</h3><span class="art-price ${self && !hasValuation(art) ? 'unvalued-price' : ''}">${amountLabel(art)}</span></div><div class="art-meta"><span>${esc(self ? '我自己的创作' : art.artist || '未填写画师')}</span><span class="status-dot status-${esc(statusClass)}">${valuationLabel(art)}</span></div>${art.tags?.length ? `<div class="art-tags">${art.tags.slice(0, 3).map(tag => `<span class="tag">${esc(tag)}</span>`).join('')}</div>` : ''}</div>
  </button>`;
}

function statCard(label, value, detail, iconName, modifier = '') {
  return `<div class="stat-card ${modifier}"><div class="stat-top"><span>${esc(label)}</span><span class="stat-icon">${icon(iconName, 19)}</span></div><div class="stat-value">${esc(value)}</div><div class="stat-detail">${esc(detail)}</div></div>`;
}

function overviewPage() {
  const v = valuation();
  const name = data.profile.name || '她';
  const start = data.profile.createdDate ? new Date(`${data.profile.createdDate}T00:00:00`) : null;
  const elapsed = start && !Number.isNaN(start.getTime()) ? Math.max(1, Math.floor((Date.now() - start.getTime()) / 86400000) + 1) : 0;
  const recent = [...data.artworks].sort((a, b) => `${b.date || ''}${b.id}`.localeCompare(`${a.date || ''}${a.id}`)).slice(0, 3);
  const avatar = avatarImage();
  return `<div class="page-intro"><div><p class="small-label">EVERY PIECE TELLS HER STORY</p><h2>把关于${esc(name)}的一切，<span class="serif-accent">好好珍藏。</span></h2><p class="muted">约来的珍藏、亲手的创作，都是你们一起走过的时光。</p></div><div class="intro-actions">${!demo ? '<button class="button button-quiet" data-action="demo">查看示例档案</button>' : ''}<span class="date-pill">${icon('calendar', 16)} ${esc(new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()))}</span></div></div>
    <section class="hero-card"><div class="hero-copy"><span class="hero-kicker">${icon('sparkle', 15)} A LITTLE WORLD OF HER OWN</span><h2>${esc(data.profile.name || '属于她的')}<br><em>私人档案馆</em></h2><p>${esc(data.profile.subtitle || '从第一张稿件开始，收集她的模样，记录她的故事，让每一份喜欢都有迹可循。')}</p><div class="hero-actions"><button class="button button-primary" data-action="upload">${icon('plus', 18)} 上传新稿件</button><button class="button button-quiet" data-action="go-creations">我的创作 ${icon('arrow', 16)}</button></div><div class="hero-note">${icon('shield', 14)} 数据保存在这台 Mac，记得导出备份</div></div><div class="hero-art" aria-hidden="true"><img class="hero-orbit-image" src="./assets/hero-orbit.svg" alt=""></div></section>
    <div class="stats-grid">${statCard('总身价（含预估）', money(v.total), '约稿已确认 + 约稿预估 + 自创估价', 'wallet', 'stat-lavender')}${statCard('约稿已确认', money(v.confirmed), '已核对的实际投入', 'heart')}${statCard('约稿待确认预估', money(v.estimated), '来自分类价目表或你填写的预估', 'sparkle')}${statCard('自创估价', money(v.selfValue), `${v.selfValuedCount} 份已估价 · ${v.unvaluedCount} 份未估价`, 'edit')}</div>
    <div class="dashboard-grid"><section class="recent-section"><div class="section-heading"><div><h2>最近的珍藏 <span class="section-en">RECENT COLLECTION</span></h2><p>定格在画布上的，每一个她。</p></div><button class="text-button" data-action="go-collection">查看全部 ${icon('arrow', 17)}</button></div>${recent.length ? `<div class="art-grid">${recent.map(artCard).join('')}</div>` : `<div class="empty-state empty-horizontal"><span class="empty-icon">${icon('image', 32)}</span><div><h3>这里，等待她的第一张稿件</h3><p>上传图片、填写金额，就能建立第一份珍藏。</p></div><div class="empty-actions"><button class="button button-primary" data-action="upload">${icon('plus', 16)} 上传第一张稿件</button><button class="text-button" data-action="demo">先看看示例 ${icon('arrow', 15)}</button></div></div>`}</section><aside class="aside-stack"><section class="profile-card panel"><div class="avatar"><img src="${esc(avatar || './assets/avatar.svg')}" alt="角色头像"></div><h2>${esc(data.profile.name || '还未命名的她')}</h2><p class="profile-english">${esc(data.profile.englishName || 'YOUR ORIGINAL CHARACTER')}</p><p class="profile-quote">${esc(data.profile.subtitle || '每一个设定，都是她的一部分。')}</p><div class="profile-facts"><div><span>生日</span><strong>${esc(data.profile.birthday || '等待记录')}</strong></div><div><span>珍藏稿件</span><strong>${data.artworks.length} 张</strong></div></div><button class="button button-quiet" data-action="go-profile">${data.profile.name ? '查看角色档案' : '写下她的设定'} ${icon('arrow', 15)}</button></section><section class="quote-card panel"><span>✧</span><p>让每一份喜欢，<br>都有迹可循。</p><small>KEEP A LITTLE MAGIC.</small></section></aside></div>
    <div class="privacy-footnote">${icon('heart', 14)} 她的价值，远不止数字。账本记录的是每一份认真喜欢。</div>`;
}

function filteredArtworks(origin = route === 'creations' ? 'self' : 'all') {
  const q = search.trim().toLowerCase();
  const filtered = data.artworks.filter(art => (origin === 'all' || originOf(art) === origin) && (category === '全部' || art.category === category) && (!q || [art.title, art.artist, art.notes, isSelf(art) ? '自创 我的创作' : '约稿', ...(art.tags || [])].join(' ').toLowerCase().includes(q)));
  const sortableAmount = art => isSelf(art) && !hasValuation(art) ? -1 : Number(art.amount) || 0;
  return filtered.sort((a, b) => sort === 'oldest' ? String(a.date || '').localeCompare(String(b.date || '')) : sort === 'amount' ? sortableAmount(b) - sortableAmount(a) : sort === 'title' ? String(a.title).localeCompare(String(b.title), 'zh-CN') : String(b.date || '').localeCompare(String(a.date || '')));
}

function creationsPage() { return collectionPage('self'); }

function collectionPage(origin = 'all') {
  const self = origin === 'self';
  const baseArts = self ? data.artworks.filter(isSelf) : data.artworks;
  const arts = filteredArtworks(origin);
  const v = valuation(baseArts);
  const filtered = Boolean(search || category !== '全部');
  const uploadAction = self ? 'upload-self' : 'upload';
  return `<div class="page-intro"><div><p class="small-label">${self ? 'MADE BY ME, MADE FOR HER' : 'HER MANY LITTLE MOMENTS'}</p><h2>${self ? '亲手为她创造的，也值得被看见。' : '每一个模样，都值得珍藏。'}</h2><p class="muted">${self ? `共 ${baseArts.length} 张自创作品 · 可选填你认可的估价，留空也能保存。` : `共 ${baseArts.length} 张作品，包含约稿与自己的创作。`}${filtered ? ` 找到 ${arts.length} 张。` : ''}</p></div><div class="intro-actions">${!self ? '<button class="button button-secondary" data-action="upload-self">上传自己的作品</button>' : ''}<button class="button button-primary" data-action="${uploadAction}">${icon('plus', 18)} ${self ? '上传我的创作' : '上传约稿'}</button></div></div>${self ? `<div class="creation-summary stats-grid">${statCard('我的创作', `${baseArts.length} 张`, `${v.creations} 份作品 · 多图分组只计一次`, 'image')}${statCard('自创估价合计', money(v.selfValue), '仅来自你亲自填写的估价，已计入总身价', 'edit', 'stat-lavender')}${statCard('尚未估价', `${v.unvaluedCount} 份`, '留空不影响收藏，也不计入金额', 'heart')}</div><div class="creation-note">${icon('sparkle', 17)} 估价由你决定：可以记录创作的时间与心意，也可以先不填。这里不会套用约稿价目表。</div>` : ''}<div class="collection-search"><label class="global-search">${icon('search', 17)}<input id="collection-search" type="search" value="${esc(search)}" placeholder="${self ? '搜索作品名称、标签或笔记' : '搜索名称、画师、标签或笔记'}" aria-label="${self ? '搜索我的创作' : '搜索收藏作品'}"></label></div><div class="collection-toolbar"><div class="filter-chips" aria-label="按作品类型筛选">${['全部', ...CATEGORIES].map(c => `<button class="chip ${category === c ? 'active' : ''}" data-action="filter" data-category="${c}" aria-pressed="${category === c}">${c}${c === '全部' ? ` <span>${baseArts.length}</span>` : ''}</button>`).join('')}</div><label class="sort-label"><span>排序</span><select id="collection-sort" aria-label="作品排序"><option value="newest" ${sort === 'newest' ? 'selected' : ''}>最新收藏</option><option value="oldest" ${sort === 'oldest' ? 'selected' : ''}>最早收藏</option><option value="amount" ${sort === 'amount' ? 'selected' : ''}>金额从高到低</option><option value="title" ${sort === 'title' ? 'selected' : ''}>名称排序</option></select></label></div>${search ? `<div class="search-summary">${icon('search', 15)} 搜索「${esc(search)}」<button class="text-button" data-action="clear-search">清除搜索</button></div>` : ''}${arts.length ? `<div class="art-grid collection-grid">${arts.map(artCard).join('')}</div>` : `<div class="empty-state"><span class="empty-icon">${icon(filtered ? 'search' : self ? 'edit' : 'image', 40)}</span><h3>${filtered ? '暂时没有找到这份珍藏' : self ? '第一份亲手创作，等待你来珍藏' : '她的收藏故事，从这里开始'}</h3><p>${filtered ? '试试其他关键词，或查看全部作品。' : self ? '上传为她画下的图片。估价可以先留空，稍后随时补充。' : '支持批量上传约稿与自己的创作，自动汇总总身价。'}</p><button class="button button-primary" data-action="${filtered ? 'reset-filters' : uploadAction}">${filtered ? '查看全部作品' : self ? '上传我的第一份创作' : '上传第一张稿件'}</button>${!baseArts.length && !demo ? '<button class="text-button" data-action="demo">查看示例档案</button>' : ''}</div>`}`;
}

function valuePage() {
  const v = valuation();
  const groups = v.groups.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return `<div class="page-intro"><div><p class="small-label">EVERY LITTLE LOVE COUNTS</p><h2>每一份投入与创作，都有迹可循。</h2><p class="muted">总身价包含约稿已确认金额、约稿预估和你填写的自创估价；它们分别列出。</p></div><button class="button button-secondary" data-action="export" ${demo ? 'disabled' : ''}>${icon('download', 17)} 导出备份</button></div><div class="valuation-summary stats-grid">${statCard('总身价（含预估）', money(v.total), '约稿已确认 + 约稿预估 + 自创估价', 'wallet', 'stat-lavender')}${statCard('约稿已确认', money(v.confirmed), '已核对的实际投入', 'heart')}${statCard('约稿待确认预估', money(v.estimated), '来自分类价目表或你填写的预估', 'sparkle')}${statCard('自创估价', money(v.selfValue), `${v.selfValuedCount} 份已估价 · ${v.unvaluedCount} 份未估价`, 'edit')}</div><section class="panel price-panel"><div class="section-heading"><div><h2>约稿分类预估价目表</h2><p>仅用于之后上传的约稿。自创作品的估价由你选填，不套用此表。</p></div><span class="badge badge-estimated">可自定义</span></div><form data-form="prices"><div class="price-grid">${CATEGORIES.map(c => `<label class="field"><span>${c}</span><div class="currency-input"><span>¥</span><input name="price-${c}" type="number" min="0" max="99999999" step="0.01" value="${esc(data.settings.prices[c])}" required ${demo ? 'disabled' : ''} aria-label="${c}预估价"></div></label>`).join('')}</div><div class="form-bottom"><span class="help-text">仅影响之后上传的约稿，已有记录保留原金额。</span><button class="button button-primary" type="submit" ${demo ? 'disabled' : ''}>保存价目表</button></div></form></section><section class="panel ledger-panel"><div class="section-heading"><div><h2>身价明细 <span class="section-en">THE LITTLE LEDGER</span></h2><p>约稿按已确认优先，同状态取最高金额；自创同一作品的多张图片只取最高已填估价。</p></div><span class="muted">${v.commissions} 份约稿 · ${v.creations} 份自创</span></div>${groups.length ? `<div class="table-scroll"><table class="ledger-table"><thead><tr><th>稿件 / 作品</th><th>来源</th><th>记录日期</th><th>估价状态</th><th class="align-right">计入金额</th></tr></thead><tbody>${groups.map(art => { const self = isSelf(art); const count = data.artworks.filter(a => groupKey(a) === groupKey(art)).length; return `<tr><td><button class="ledger-art text-button" data-action="detail" data-id="${esc(art.id)}"><span>${esc(art.title)}</span>${count > 1 ? `<small>${count} 张图片 · 同一${self ? '作品' : '委托'}</small>` : `<small>${esc(art.category)}</small>`}</button></td><td>${self ? '我的创作' : esc(art.artist || '约稿')}</td><td>${esc(art.date || '—')}</td><td><span class="badge badge-${self ? hasValuation(art) ? 'self' : 'unvalued' : esc(art.status)}">${valuationLabel(art)}</span></td><td class="align-right amount">${self && !hasValuation(art) ? '<span class="muted">未估价</span>' : money(!self && art.status === 'gift' ? 0 : art.amount)}</td></tr>`; }).join('')}</tbody></table></div>` : `<div class="empty-state compact"><span class="empty-icon">${icon('wallet', 32)}</span><h3>每一份喜欢，都将留在这里</h3><p>上传约稿或自己的创作后，账本会自动汇总。</p><div class="intro-actions"><button class="text-button" data-action="upload">上传约稿 ${icon('arrow', 16)}</button><button class="text-button" data-action="upload-self">上传我的创作 ${icon('arrow', 16)}</button></div></div>`}<p class="help-text">${v.gifts} 份赠图按 ¥0 记录。${v.unvaluedCount} 份未估价的自创作品保留在收藏中，暂不计入金额。</p></section><div class="privacy-footnote">${icon('shield', 14)} 约稿预估来自你的价目表；自创估价由你填写。软件不会判断作品的市场价格。</div>`;
}

function filteredDiaryEntries() {
  const query = diarySearch.trim().toLocaleLowerCase();
  return data.diaryEntries.filter(entry => (diaryKind === 'all' || entry.kind === diaryKind) && (!query || [entry.title, entry.content, ...(entry.tags || [])].join(' ').toLocaleLowerCase().includes(query))).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'zh-CN'));
}

function diaryPage() {
  const entries = filteredDiaryEntries();
  const filters = [['all', '全部'], ...Object.entries(DIARY_KINDS)];
  return `<div class="page-intro"><div><p class="small-label">WORDS & WORLDS</p><h2>把一闪而过的灵感，<span class="serif-accent">写成她的故事。</span></h2><p class="muted">一段文字、一个念头，或是今天想对她说的话。</p></div><button class="button button-primary" data-action="diary-new">${icon('plus', 17)} 写一篇</button></div>
    <section class="panel diary-intro"><div><h3>故事还在慢慢生长</h3><p>记下创作的过程，收好零散的灵感，为她的世界添上新的篇章。</p></div><div class="diary-count"><strong>${data.diaryEntries.length}</strong><span>篇珍藏文字</span></div></section>
    <div class="diary-toolbar"><div class="filter-tabs" role="group" aria-label="日记类型">${filters.map(([kind, label]) => `<button class="chip diary-filter ${diaryKind === kind ? 'active' : ''}" data-action="diary-filter" data-kind="${kind}" aria-pressed="${diaryKind === kind}">${label}<span>${kind === 'all' ? data.diaryEntries.length : data.diaryEntries.filter(entry => entry.kind === kind).length}</span></button>`).join('')}</div><label class="diary-search">${icon('search', 17)}<input id="diary-search" type="search" value="${esc(diarySearch)}" placeholder="搜索标题、正文或标签…" aria-label="搜索日记标题、正文或标签"></label></div>
    ${entries.length ? `<div class="diary-grid">${entries.map(entry => `<button class="diary-card" data-action="diary-edit" data-id="${esc(entry.id)}" aria-label="${demo ? '阅读示例' : '阅读与编辑'}：${esc(entry.title)}"><div class="diary-card-meta"><span class="badge badge-estimated">${DIARY_KINDS[entry.kind] || '创作日记'}</span><time datetime="${esc(entry.date)}">${esc(entry.date.replace(/-/g, '.'))}</time></div><h3 class="diary-card-title">${esc(entry.title)}</h3><p class="diary-card-excerpt">${esc(entry.content.slice(0, 240))}</p><div class="diary-card-footer"><div class="art-tags">${(entry.tags || []).slice(0, 3).map(tag => `<span class="tag">${esc(tag)}</span>`).join('')}</div><span>${number(entry.content.length)} 字符 ${icon('arrow', 14)}</span></div></button>`).join('')}</div>` : `<section class="panel empty-state"><span class="empty-icon">${icon('edit', 34)}</span><h3>${data.diaryEntries.length ? '还没有找到这段故事' : '从第一句话开始，记录她的世界'}</h3><p>${data.diaryEntries.length ? '换一个关键词，或看看其他类型的文字。' : '创作过程、突然想到的设定、尚未写完的故事，都可以留在这里。'}</p><button class="button button-secondary" data-action="${data.diaryEntries.length ? 'diary-reset' : 'diary-new'}">${data.diaryEntries.length ? '查看全部日记' : '写下第一篇'}</button></section>`}`;
}

function openDiaryEditor(entryId = '') {
  if (!requestLeave()) return;
  if (!entryId && demo) setDemo(false);
  const entry = entryId ? data.diaryEntries.find(item => item.id === entryId) : { title: '', kind: 'journal', date: today(), tags: [], content: '' };
  if (!entry) { toast('没有找到这篇文字，请重新打开。', 'error'); return; }
  closeModal();
  openModal('diary', `${modalHeader(entryId ? '继续写下她的故事' : '留住一个属于她的瞬间', demo ? '示例文字仅供预览。' : '写完后点击保存，或按 ⌘S。')}<form class="diary-editor" data-form="diary" data-id="${esc(entryId)}"><div class="modal-body"><div class="form-grid">${field('标题', 'title', entry.title, { required: true, wide: true, max: 120, placeholder: '给这段文字起个名字' })}<label class="field"><span>文字类型</span><select name="kind" ${demo ? 'disabled' : ''}>${Object.entries(DIARY_KINDS).map(([kind, label]) => `<option value="${kind}" ${entry.kind === kind ? 'selected' : ''}>${label}</option>`).join('')}</select></label>${field('记录日期', 'date', entry.date, { type: 'date', required: true })}${field('标签', 'tags', entry.tags.join('，'), { wide: true, max: 1000, placeholder: '例如 世界观，服装设计，故事开头' })}<div class="diary-writing-field field-wide">${field('正文', 'content', entry.content, { textarea: true, required: true, max: 50000, rows: 12, placeholder: '从一句话开始。她的每一个故事，都值得被记住。' })}</div></div><div class="diary-editor-meta"><span>${icon('shield', 14)} 文字仅保存在这台 Mac，完整备份会包含日记。</span><span id="diary-word-count">${number(entry.content.length)} / 50,000 字符</span></div></div><div class="modal-footer">${entryId ? `<button type="button" class="button button-danger-quiet" data-action="diary-delete" data-id="${esc(entryId)}" ${demo ? 'disabled' : ''}>${icon('trash', 16)} 删除</button>` : '<button type="button" class="button button-quiet" data-action="close-modal">取消</button>'}<button type="submit" class="button button-primary" ${demo ? 'disabled' : ''}>${icon('check', 17)} 保存文字</button></div></form>`);
}

async function saveDiary(form) {
  if (demo || busy || !form.reportValidity()) return;
  busy = true;
  let unlock = () => {};
  try {
    const values = new FormData(form);
    const title = String(values.get('title') || '').trim();
    const content = String(values.get('content') || '');
    if (!title || !content.trim()) throw new Error('请填写标题和正文。');
    const entry = { id: form.dataset.id || id(), title, content, kind: String(values.get('kind')), date: String(values.get('date')), tags: parseTags(values.get('tags')) };
    unlock = lockForm(form);
    await mutate('saveDiaryEntry', entry);
    closeModal();
    diarySearch = ''; diaryKind = entry.kind;
    navigate('diary', { saved: true });
    toast('这段文字已妥善珍藏。');
  } catch (error) { toast(errorMessage(error), 'error'); }
  finally { unlock(); busy = false; }
}

function field(label, name, value, options = {}) {
  const attr = `${options.required ? ' required' : ''}${demo ? ' disabled' : ''}`;
  return `<label class="field ${options.wide ? 'field-wide' : ''}"><span>${label}${options.required ? ' <em>*</em>' : ''}</span>${options.textarea ? `<textarea name="${name}" rows="${options.rows || 3}" maxlength="${options.max || 5000}" placeholder="${esc(options.placeholder || '')}"${attr}>${esc(value)}</textarea>` : `<input type="${options.type || 'text'}" name="${name}" value="${esc(value)}" maxlength="${options.max || 200}" placeholder="${esc(options.placeholder || '')}"${attr}>`}${options.help ? `<small class="help-text">${options.help}</small>` : ''}</label>`;
}

function profilePage() {
  const p = data.profile;
  const avatar = avatarImage();
  return `<div class="page-intro"><div><p class="small-label">NICE TO MEET HER</p><h2>让她的故事，有一个家。</h2><p class="muted">名字、性格、每一个细节，都是独一无二的她。</p></div></div><div class="profile-layout"><aside class="profile-card panel"><div class="profile-avatar-wrap"><div class="avatar profile-avatar">${avatar ? `<img src="${esc(avatar)}" alt="${esc(p.name || '角色')}的头像">` : icon('heart', 54)}</div><button class="avatar-edit" data-action="avatar" aria-label="更换角色头像" ${demo ? 'disabled' : ''}>${icon('edit', 17)}</button><input id="profile-avatar-input" type="file" accept="${IMAGE_ACCEPT}" hidden></div><h2>${esc(p.name || '还未命名的她')}</h2><p class="profile-english">${esc(p.englishName || 'YOUR ORIGINAL CHARACTER')}</p><p class="profile-quote">${esc(p.subtitle || '“ 在这里，写下她的第一句话。 ”')}</p><div class="profile-facts"><div><span>生日</span><strong>${esc(p.birthday || '等待记录')}</strong></div><div><span>故事开始于</span><strong>${esc(p.createdDate || '等待记录')}</strong></div><div><span>稿件珍藏</span><strong>${data.artworks.length} 张</strong></div></div><div class="profile-card-note">${icon('sparkle', 16)} 每一个设定，都是她的一部分。</div></aside><section class="panel profile-form-panel"><div class="section-heading"><div><h2>她的基本设定</h2><p>慢慢完善也没关系，故事总会继续。</p></div></div><form data-form="profile"><div class="form-grid">${field('角色名字', 'name', p.name, { required: true, placeholder: '她叫什么名字？', max: 50 })}${field('英文名 / 罗马字', 'englishName', p.englishName, { placeholder: '例如 LILOU', max: 60 })}${field('一句话介绍', 'subtitle', p.subtitle, { wide: true, placeholder: '属于她的一句话', max: 180 })}${field('生日', 'birthday', p.birthday, { placeholder: '例如 06-21 或 春分日', max: 40 })}${field('诞生 / 相伴日期', 'createdDate', p.createdDate, { type: 'date', required: true })}${field('外貌特征', 'appearance', p.appearance, { textarea: true, wide: true, placeholder: '发色、瞳色、标志性的配饰……' })}${field('性格与喜好', 'personality', p.personality, { textarea: true, wide: true, placeholder: '她如何说话？喜欢什么？有什么小习惯？' })}${field('世界观与故事', 'story', p.story, { textarea: true, wide: true, rows: 5, placeholder: '写下她从哪里来，又将去往哪里。' })}</div><div class="form-bottom"><span class="help-text">${icon('shield', 14)} 设定仅保存在这台 Mac</span><button type="submit" class="button button-primary" ${demo ? 'disabled' : ''}>${icon('check', 17)} 保存角色档案</button></div></form></section></div><section class="panel backup-panel"><div><h3>把珍藏妥善保存</h3><p class="muted">请定期备份你的档案。备份包含设定、原图、金额、分类与创作日记，可在其他设备导入。</p></div><div class="backup-actions"><button class="button button-secondary" data-action="export" ${demo ? 'disabled' : ''}>${icon('download', 17)} 导出完整备份</button><button class="button button-quiet" data-action="import">${icon('upload', 17)} 导入备份</button></div><input type="file" id="backup-file-input" accept=".json,application/json" hidden></section>`;
}

function openModal(type, content) {
  lastFocus = document.activeElement;
  modal = type;
  modalRoot.innerHTML = `<div class="modal-overlay" data-action="backdrop"><section class="modal modal-${esc(type)}" role="dialog" aria-modal="true" aria-label="${type === 'diary' ? '创作日记编辑' : type === 'upload' ? upload?.origin === 'self' ? '上传我的创作' : '上传新稿件' : type === 'detail' ? '作品详情' : '确认操作'}">${content}</section></div>`;
  rememberForms(modalRoot);
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => modalRoot.querySelector('button, input, select, textarea')?.focus());
}

function closeModal() {
  if (upload) upload.files.forEach(draft => URL.revokeObjectURL(draft.preview));
  modal = null;
  upload = null;
  modalRoot.innerHTML = '';
  document.body.classList.remove('modal-open');
  if (lastFocus?.isConnected) lastFocus.focus();
}

function modalHeader(title, description = '') {
  return `<div class="modal-header"><div><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</div><button class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div>`;
}

function openUpload(origin = 'commission') {
  if (!requestLeave()) return;
  closeModal();
  pendingAvatar = undefined;
  render();
  if (demo) { setDemo(false); toast('已离开示例，开始建立你的私人档案。'); }
  const date = today();
  upload = { origin: origin === 'self' ? 'self' : 'commission', files: [], reading: false, receiptBusy: false, receiptText: '', receiptAmounts: [], receiptError: '', receiptProgress: '', sameGroup: false, groupId: '', artist: '', tags: '', date, initialDate: date };
  renderUpload(true);
}

function assertGroupOrigin(groupId, origin) {
  if (groupId && data.artworks.some(art => (art.groupId || art.id) === groupId && originOf(art) !== origin)) throw new Error('约稿和自创作品不能关联到同一组，请选择相同来源的作品。');
}

function groupOptions(selected = '', excludeId = '', origin = 'commission') {
  const groups = new Map();
  for (const art of data.artworks) if (originOf(art) === origin && art.id !== excludeId && !groups.has(art.groupId || art.id)) groups.set(art.groupId || art.id, art.title || (origin === 'self' ? '未命名作品' : '未命名委托'));
  return `<option value="">${origin === 'self' ? '独立作品（单独估价）' : '独立委托（单独计价）'}</option>${[...groups].map(([key, title]) => `<option value="${esc(key)}" ${selected === key ? 'selected' : ''}>${esc(title)}</option>`).join('')}`;
}

function receiptSection() {
  if (upload.origin === 'self') return '';
  const count = upload.files.length;
  return `<section class="receipt-section"><div class="receipt-heading"><div><h3>${icon('file', 18)} 有付款截图？</h3><p>可选。识别金额后由你核对，再填入稿件。</p></div><button type="button" class="button button-secondary" data-action="receipt" ${upload.receiptBusy ? 'disabled' : ''}>${upload.receiptBusy ? '识别中…' : '上传付款截图'}</button><input id="receipt-file-input" type="file" accept="${IMAGE_ACCEPT}" hidden></div>${upload.receiptBusy ? `<div class="ocr-progress" role="status">${esc(upload.receiptProgress || '正在准备本地识别…')}</div>` : ''}${upload.receiptError ? `<p class="inline-warning" role="alert">${esc(upload.receiptError)}</p>` : ''}${upload.receiptAmounts.length ? `<div class="receipt-results"><span class="help-text">识别候选 · 请核对原始付款金额。点击填入${count > 1 ? '首张' : '稿件'}并标记已确认。</span><div class="receipt-amounts">${upload.receiptAmounts.map((candidate, index) => `<button type="button" class="chip" data-action="apply-receipt" data-index="${index}" ${!count ? 'disabled' : ''}>${money(candidate.amount)} <small>${esc(candidate.label || '候选金额')}</small></button>`).join('')}</div>${count > 1 ? '<p class="help-text">收据总额会填入首张稿件；若多张属于同一委托，请勾选上方分组。</p>' : ''}</div>` : ''}${upload.receiptText ? `<details class="ocr-details"><summary>查看识别文字</summary><pre>${esc(upload.receiptText)}</pre></details>` : ''}<p class="help-text receipt-privacy">识别资源随应用提供；图片仅在本机处理。收据截图不会加入稿件收藏。</p></section>`;
}

function uploadContent() {
  const count = upload.files.length;
  const self = upload.origin === 'self';
  return `${modalHeader(self ? '珍藏亲手为她创造的模样' : '珍藏她的一个新模样', self ? '上传你自己创作的图片。自创估价可选填，留空也能保存。' : '上传约稿图片，记录每一份喜欢。支持一次选择多张稿件。')}<form data-form="upload"><div class="modal-body">${self ? '<p class="creation-note">创作来源：我自己 · 估价由你填写，不套用约稿价目表；填写后自动计入总身价。</p>' : ''}<div class="upload-dropzone ${upload.reading ? 'is-loading' : ''}" data-action="choose-images" role="button" tabindex="0" aria-label="选择或拖入${self ? '自创作品' : '稿件'}图片"><span class="upload-symbol">${icon(self ? 'edit' : 'upload', 28)}</span><h3>${upload.reading ? '正在整理图片…' : count ? '继续添加图片' : self ? '把你为她画下的作品拖到这里' : '把她的新稿件拖到这里'}</h3><p>或 <span>点击选择图片</span> · PNG / JPG / WebP / GIF / AVIF / BMP</p><small>单张不超过 25 MB · 原图保存在这台 Mac</small><input id="artwork-file-input" type="file" accept="${IMAGE_ACCEPT}" multiple hidden></div>${count ? `<div class="upload-common form-grid">${self ? '' : `<label class="field"><span>画师（批量填写）</span><input id="upload-artist" type="text" maxlength="100" value="${esc(upload.artist)}" placeholder="可选，稍后也能编辑"></label>`}<label class="field"><span>${self ? '创作' : '收藏'}日期</span><input id="upload-date" type="date" value="${esc(upload.date)}" required></label><label class="field ${self ? '' : 'field-wide'}"><span>标签（批量填写，可选）</span><input id="upload-tags" type="text" maxlength="1000" value="${esc(upload.tags)}" placeholder="例如 日常，星空；用逗号分隔"></label></div><div class="upload-list">${upload.files.map((draft, index) => `<div class="upload-row" data-draft="${esc(draft.id)}"><img src="${esc(draft.preview)}" alt="${esc(draft.title)}的预览"><div class="upload-row-main"><div class="upload-title-line"><input class="upload-title" data-draft-field="title" data-draft-id="${esc(draft.id)}" aria-label="第${index + 1}张${self ? '作品' : '稿件'}名称" value="${esc(draft.title)}" maxlength="120" required><button type="button" class="icon-button" data-action="remove-upload" data-id="${esc(draft.id)}" aria-label="移除${esc(draft.title)}">${icon('close', 16)}</button></div><div class="upload-row-fields ${self ? 'upload-row-fields-self' : ''}"><label class="field"><span>作品类型</span><select data-draft-field="category" data-draft-id="${esc(draft.id)}" aria-label="第${index + 1}张作品类型">${CATEGORIES.map(c => `<option ${draft.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label class="field"><span>${self ? '自创估价（元，可选）' : '金额（元）'}</span><input data-draft-field="amount" data-draft-id="${esc(draft.id)}" type="number" min="0" max="99999999" step="0.01" aria-label="第${index + 1}张${self ? '作品自创估价，可留空' : '稿件金额'}" value="${esc(draft.amount ?? '')}" ${self ? 'placeholder="留空表示未估价"' : `${draft.status === 'gift' ? 'disabled' : ''} required`}></label>${self ? '' : `<label class="field"><span>金额状态</span><select data-draft-field="status" data-draft-id="${esc(draft.id)}" aria-label="第${index + 1}张稿件金额状态">${Object.entries(STATUS).map(([key, label]) => `<option value="${key}" ${draft.status === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`}</div><small class="help-text">${draft.categoryTouched ? '类型已由你指定' : '根据画幅建议类型 · 请核对'}${self ? ' · 自创估价由你决定，留空不计金额，填 0 表示估价为 ¥0' : draft.status === 'estimated' ? '，金额来自你的分类价目表' : draft.status === 'gift' ? ' · 赠图按 ¥0 记录' : ' · 请确认此金额为实际投入'}</small></div></div>`).join('')}</div><div class="commission-group"><label class="checkbox-label"><input type="checkbox" id="upload-same-group" ${upload.sameGroup ? 'checked' : ''}> ${self ? '这些图片属于同一份自创作品（过程 / 差分 / 成图）' : '这些图片属于同一份委托（草稿 / 差分 / 成图）'}</label><p class="help-text">${self ? '同一作品只取最高已填估价，未估价的图片不会覆盖已填金额。' : '勾选后只计一次，优先使用已确认金额，同状态按最高金额计算。'}</p><label class="field"><span>${self ? '或关联已有自创作品' : '或关联已有委托'}</span><select id="upload-existing-group">${groupOptions(upload.groupId, '', upload.origin)}</select></label></div>` : ''}${receiptSection()}<div class="upload-summary" id="upload-summary">${uploadSummary()}</div></div><div class="modal-footer"><button type="button" class="button button-quiet" data-action="close-modal">取消</button><button class="button button-primary" type="submit" ${!count || upload.reading || busy ? 'disabled' : ''}>${icon('check', 17)} ${self ? '保存' : '珍藏'}${count ? ` ${count} 张${self ? '作品' : '稿件'}` : '作品'}</button></div></form>`;
}

function uploadSummary() {
  if (!upload.files.length) return `<span class="muted">${upload.origin === 'self' ? '估价可以留空。填写后会自动计入总身价。' : '选择图片后，身价会在这里自动汇总。'}</span>`;
  const groupId = upload.groupId || (upload.sameGroup ? '__new_upload_batch__' : '');
  const draftArts = upload.files.map(d => ({ ...d, origin: upload.origin || 'commission', groupId: groupId || d.id }));
  const before = valuation(data.artworks);
  const after = valuation([...data.artworks, ...draftArts]);
  return `<div><strong>${upload.files.length} 张新${upload.origin === 'self' ? '作品' : '稿件'}</strong><span> · 总身价变化 ${money(after.total - before.total)}</span>${upload.origin === 'self' ? `<span> · 自创估价变化 ${money(after.selfValue - before.selfValue)}</span>` : `<span> · 已确认变化 ${money(after.confirmed - before.confirmed)}</span><span> · 约稿预估变化 ${money(after.estimated - before.estimated)}</span>`}</div><small>${upload.origin === 'self' ? '未填写估价的图片也会妥善收藏，不计入金额。' : '保存后会自动更新档案馆与身价账本。'}</small>`;
}

function renderUpload(first = false) {
  if (!upload) return;
  if (first) openModal('upload', uploadContent());
  else {
    const scroll = modalRoot.querySelector('.modal-body')?.scrollTop || 0;
    modalRoot.querySelector('.modal').innerHTML = uploadContent();
    const body = modalRoot.querySelector('.modal-body');
    if (body) body.scrollTop = scroll;
  }
}

async function imageDimensions(file) {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight }); img.onerror = () => reject(new Error('图片无法读取，请换一个文件。')); img.src = url; });
  } finally { URL.revokeObjectURL(url); }
}

function inferredCategory(width, height) {
  const ratio = height / Math.max(1, width);
  return ratio < 1.18 ? '头像' : ratio < 1.65 ? '半身' : ratio < 2.2 ? '全身' : '立绘';
}

async function addFiles(fileList) {
  if (!upload || upload.reading) return;
  const currentUpload = upload;
  currentUpload.reading = true;
  renderUpload();
  const knownHashes = new Set([...data.artworks, ...currentUpload.files].map(a => a.hash).filter(Boolean));
  let duplicateCount = 0, failedCount = 0;
  try {
    for (const file of Array.from(fileList)) {
      if (upload !== currentUpload) return;
      if (!IMAGE_TYPES.has(file.type)) { toast(`${file.name} 格式暂不支持，请使用 PNG、JPG、WebP、GIF、AVIF 或 BMP。`, 'error'); failedCount++; continue; }
      if (file.size > 25 * 1024 * 1024) { toast(`${file.name} 超过 25 MB，未添加。`, 'error'); failedCount++; continue; }
      try {
        const [hash, dimensions] = await Promise.all([hashFile(file), imageDimensions(file)]);
        if (upload !== currentUpload) return;
        if (knownHashes.has(hash)) { duplicateCount++; continue; }
        knownHashes.add(hash);
        const suggested = inferredCategory(dimensions.width, dimensions.height);
        currentUpload.files.push({ origin: currentUpload.origin, id: id(), title: file.name.replace(/\.[^.]+$/, ''), category: suggested, categoryTouched: false, amount: currentUpload.origin === 'self' ? null : Number(data.settings.prices[suggested]) || 0, status: 'estimated', file, image: file, hash, preview: URL.createObjectURL(file) });
      } catch { failedCount++; }
    }
  } finally {
    currentUpload.reading = false;
    if (upload === currentUpload) renderUpload();
  }
  if (duplicateCount) toast(`已跳过 ${duplicateCount} 张相同图片，避免重复收藏。`);
  if (failedCount) toast(`${failedCount} 个文件未能读取，请使用有效图片。`, 'error');
}

async function readReceipt(file) {
  if (!upload || !file || upload.origin === 'self') return;
  if (!IMAGE_TYPES.has(file.type) || file.size > 25 * 1024 * 1024) { toast('请选择 25 MB 以内的 PNG、JPG、WebP、GIF、AVIF 或 BMP 图片。', 'error'); return; }
  const currentUpload = upload;
  currentUpload.receiptBusy = true;
  currentUpload.receiptError = '';
  currentUpload.receiptText = '';
  currentUpload.receiptAmounts = [];
  renderUpload();
  try {
    const result = await recognizeReceipt(file, progress => {
      if (upload !== currentUpload) return;
      currentUpload.receiptProgress = `${progress.status || '正在识别'}${typeof progress.progress === 'number' ? ` · ${Math.round(progress.progress * 100)}%` : ''}`;
      const node = modalRoot.querySelector('.ocr-progress');
      if (node) node.textContent = currentUpload.receiptProgress;
    });
    if (upload !== currentUpload) return;
    currentUpload.receiptText = result.text || '';
    const amounts = result.amounts?.length ? result.amounts : extractAmounts(result.text || '');
    currentUpload.receiptAmounts = amounts.map(a => typeof a === 'number' ? { amount: a, label: '候选金额' } : a).filter(a => Number.isFinite(Number(a.amount)) && Number(a.amount) >= 0).slice(0, 6);
    if (!currentUpload.receiptAmounts.length) currentUpload.receiptError = '未能找到可靠金额。你可以在上方直接填写实际付款金额。';
  } catch (error) {
    currentUpload.receiptError = `识别暂时不可用：${errorMessage(error)}。你仍可以手动填写金额。`;
  } finally {
    currentUpload.receiptBusy = false;
    if (upload === currentUpload) renderUpload();
  }
}

function openDetail(artId) {
  const art = data.artworks.find(a => a.id === artId);
  if (!art) return;
  const self = isSelf(art);
  const src = artworkImage(art);
  const sameGroup = data.artworks.filter(a => a.id !== art.id && groupKey(a) === groupKey(art));
  const selectedGroup = sameGroup.length ? art.groupId || art.id : '';
  openModal('detail', `${modalHeader(self ? '一份亲手为她创作的珍藏' : '一份关于她的珍藏', self ? '估价由你填写；留空表示未估价，填 0 表示估价为 ¥0。' : '图片与信息都保留在你的私人档案馆。')}<div class="detail-layout"><div class="detail-preview">${src ? `<img src="${esc(src)}" alt="${esc(art.title)}">` : icon('image', 50)}<button class="button button-secondary" data-action="download-image" data-id="${esc(art.id)}">${icon('download', 16)} 下载原图</button></div><form data-form="artwork" data-id="${esc(art.id)}"><div class="modal-body"><p class="detail-origin"><span class="badge badge-${self ? 'self' : 'confirmed'}">${self ? '我的创作 · 作者：我自己' : '约稿收藏'}</span></p><div class="form-grid">${field(self ? '作品名称' : '稿件名称', 'title', art.title, { required: true, wide: true, max: 120 })}${self ? '' : field('画师', 'artist', art.artist, { max: 100 })}<label class="field"><span>作品类型</span><select name="category" ${demo ? 'disabled' : ''}>${CATEGORIES.map(c => `<option ${art.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label class="field"><span>${self ? '自创估价（元，可选）' : '金额（元）'}</span><input name="amount" type="number" min="0" max="99999999" step="0.01" value="${esc(art.amount ?? '')}" ${self ? 'placeholder="留空表示未估价"' : 'required'} ${demo || (!self && art.status === 'gift') ? 'disabled' : ''}></label>${self ? '' : `<label class="field"><span>金额状态</span><select name="status" id="detail-status" ${demo ? 'disabled' : ''}>${Object.entries(STATUS).map(([key, label]) => `<option value="${key}" ${art.status === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`}${field(self ? '创作日期' : '收藏日期', 'date', art.date, { type: 'date', required: true })}${field('标签', 'tags', (art.tags || []).join('，'), { placeholder: '用逗号分隔，例如 日常，星空', max: 1000 })}<label class="field field-wide"><span>${self ? '所属自创作品' : '所属委托'}</span><select name="groupId" ${demo ? 'disabled' : ''}>${groupOptions(selectedGroup, art.id, originOf(art))}</select><small class="help-text">${self ? '同一作品的多张图片只取最高已填估价；未估价不会覆盖已填金额。' : '草稿、成图、差分关联同一委托后，身价只计算一次。'}</small></label>${field(self ? '关于这份创作' : '关于这张稿件', 'notes', art.notes, { textarea: true, wide: true, rows: 3, placeholder: self ? '记录创作灵感、花费的时间，或者想送给她的话。' : '记录委托要求、使用授权，或者喜欢它的理由。' })}</div><p class="help-text">${self ? '自创估价由你决定，会计入总身价；未估价仅保留作品，不计入金额。' : '已确认表示你已核对实付金额；预估单独列出并计入总身价；赠图金额为 ¥0。'}</p></div><div class="modal-footer"><button type="button" class="button button-danger-quiet" data-action="delete-artwork" data-id="${esc(art.id)}" ${demo ? 'disabled' : ''}>${icon('trash', 16)} 删除</button><button class="button button-primary" type="submit" ${demo ? 'disabled' : ''}>${icon('check', 17)} 保存修改</button></div></form></div>`);
}

function confirmDialog(title, description, action, payload = '') {
  openModal('confirm', `${modalHeader(title)}<div class="modal-body"><p class="confirm-description">${description}</p></div><div class="modal-footer"><button class="button button-quiet" data-action="close-modal">取消</button><button class="button ${action === 'confirm-delete' ? 'button-danger' : 'button-primary'}" data-action="${action}" data-id="${esc(payload)}">${action === 'confirm-delete' ? '确认删除' : '确认导入并替换'}</button></div>`);
}

async function saveUpload(form) {
  if (!upload?.files.length || upload.reading || busy) return;
  if (!form.reportValidity()) return;
  busy = true;
  const currentUpload = upload;
  const origin = currentUpload.origin || 'commission';
  const self = origin === 'self';
  const group = currentUpload.groupId || (currentUpload.sameGroup ? id() : '');
  let unlock = () => {};
  try {
    assertGroupOrigin(group, origin);
    const artworks = currentUpload.files.map(draft => ({ id: draft.id, origin, title: draft.title.trim() || (self ? '未命名作品' : '未命名稿件'), category: draft.category, artist: self ? '我自己' : String(currentUpload.artist || '').trim(), amount: !self && draft.status === 'gift' ? 0 : parseAmount(draft.amount, self), status: self ? 'estimated' : draft.status, date: currentUpload.date || today(), tags: parseTags(currentUpload.tags), notes: '', image: draft.file, hash: draft.hash, groupId: group || draft.id, createdAt: new Date().toISOString() }));
    unlock = lockForm(form);
    await mutate('addArtworks', artworks);
    currentUpload.files.forEach(draft => URL.revokeObjectURL(draft.preview));
    closeModal();
    category = '全部'; search = ''; sort = 'newest';
    const searchInput = document.querySelector('#search-input');
    if (searchInput) searchInput.value = '';
    navigate(self ? 'creations' : 'collection', { saved: true });
    toast(`已${self ? '保存' : '珍藏'} ${artworks.length} 张${self ? '自创作品' : '稿件'}，总身价已更新。`);
  } catch (error) { toast(errorMessage(error), 'error'); }
  finally { unlock(); busy = false; }
}

async function saveProfile(form) {
  if (demo || busy || !form.reportValidity()) return;
  busy = true;
  let unlock = () => {};
  try {
    const values = new FormData(form);
    const profile = Object.fromEntries(['name', 'englishName', 'subtitle', 'birthday', 'createdDate', 'appearance', 'personality', 'story'].map(key => [key, String(values.get(key) || '').trim()]));
    if (!profile.name) throw new Error('请写下她的名字。');
    if (pendingAvatar !== undefined) profile.avatar = pendingAvatar;
    unlock = lockForm(form);
    await mutate('saveProfile', profile);
    pendingAvatar = undefined;
    render();
    toast('她的设定已妥善保存。');
  } catch (error) { toast(errorMessage(error), 'error'); }
  finally { unlock(); busy = false; }
}

async function saveArtwork(form) {
  if (demo || busy || !form.reportValidity()) return;
  busy = true;
  let unlock = () => {};
  try {
    const art = data.artworks.find(art => art.id === form.dataset.id);
    if (!art) throw new Error('这份作品已不存在，请刷新后重试。');
    const self = isSelf(art);
    const values = new FormData(form);
    const title = String(values.get('title') || '').trim();
    if (!title) throw new Error('请填写作品名称。');
    const status = self ? 'estimated' : String(values.get('status'));
    const amount = !self && status === 'gift' ? 0 : parseAmount(values.get('amount'), self);
    const selectedGroup = String(values.get('groupId') || '');
    const hasGroupedImages = data.artworks.some(other => other.id !== art.id && groupKey(other) === groupKey(art));
    // A group may use this artwork's own id. Choosing "independent" must then
    // allocate a fresh group rather than silently keeping its siblings attached.
    const groupId = selectedGroup || (hasGroupedImages ? id() : art.groupId || art.id);
    assertGroupOrigin(groupId, originOf(art));
    const patch = { origin: originOf(art), title, artist: self ? '我自己' : String(values.get('artist') || '').trim(), category: String(values.get('category')), amount, status, date: String(values.get('date')), tags: parseTags(values.get('tags')), notes: String(values.get('notes') || '').trim(), groupId };
    unlock = lockForm(form);
    await mutate('updateArtwork', form.dataset.id, patch);
    closeModal(); render(); toast('作品已更新，总身价已重新计算。');
  } catch (error) { toast(errorMessage(error), 'error'); }
  finally { unlock(); busy = false; }
}

let pendingBackup = null;
async function chooseBackup(file) {
  if (!file) return;
  if (!requestLeave()) return;
  closeModal();
  pendingAvatar = undefined;
  render();
  if (demo) setDemo(false);
  pendingBackup = file;
  confirmDialog('导入备份，继续她的故事', `将使用「${esc(file.name)}」替换本机应用的角色档案、全部稿件与创作日记。当前有 ${personalData.artworks.length} 张稿件、${personalData.diaryEntries.length} 篇日记，建议先导出完整备份。旧版备份不含日记，导入后日记将为空。只有验证通过的备份才会写入。`, 'confirm-import');
}

async function handleAction(event) {
  if (event.target.matches('input[type="file"]')) return;
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'backdrop' && event.target !== button) return;
  event.preventDefault();
  if (button.disabled || busy) return;
  try {
    if (action === 'upload') openUpload('commission');
    else if (action === 'upload-self') openUpload('self');
    else if (action === 'diary-new') openDiaryEditor();
    else if (action === 'diary-edit') openDiaryEditor(button.dataset.id);
    else if (action === 'diary-filter') { diaryKind = DIARY_KINDS[button.dataset.kind] ? button.dataset.kind : 'all'; render(); }
    else if (action === 'diary-reset') { diaryKind = 'all'; diarySearch = ''; render(); }
    else if (action === 'diary-delete') {
      const entry = data.diaryEntries.find(item => item.id === button.dataset.id);
      if (entry && window.confirm(`要删除「${entry.title}」吗？\n\n这篇文字会从当前档案中移除，此操作无法撤销。`)) {
        busy = true;
        try { await mutate('deleteDiaryEntry', entry.id); closeModal(); render(); toast('这篇文字已删除。'); }
        finally { busy = false; }
      }
    }
    else if (action === 'close-modal' || action === 'backdrop') requestCloseModal();
    else if (action === 'go-profile') navigate('profile');
    else if (action === 'go-collection') navigate('collection');
    else if (action === 'go-creations') navigate('creations');
    else if (action === 'demo') { if (setDemo(true)) toast('正在预览示例，示例内容不会写入你的档案。'); }
    else if (action === 'exit-demo') { if (setDemo(false)) toast('已回到你的私人档案。'); }
    else if (action === 'detail') openDetail(button.dataset.id);
    else if (action === 'filter') { category = button.dataset.category; render(); }
    else if (action === 'clear-search') { search = ''; const input = document.querySelector('#search-input'); if (input) input.value = ''; render(); }
    else if (action === 'reset-filters') { category = '全部'; search = ''; const input = document.querySelector('#search-input'); if (input) input.value = ''; render(); }
    else if (action === 'choose-images') modalRoot.querySelector('#artwork-file-input')?.click();
    else if (action === 'remove-upload') {
      const draft = upload.files.find(d => d.id === button.dataset.id);
      if (draft) URL.revokeObjectURL(draft.preview);
      upload.files = upload.files.filter(d => d.id !== button.dataset.id);
      renderUpload();
    }
    else if (action === 'receipt') modalRoot.querySelector('#receipt-file-input')?.click();
    else if (action === 'apply-receipt') {
      if (upload.origin === 'self') return;
      const candidate = upload.receiptAmounts[Number(button.dataset.index)];
      if (!candidate || !upload.files.length) return;
      upload.files[0].amount = Number(candidate.amount);
      upload.files[0].status = 'confirmed';
      renderUpload();
      toast('候选金额已填入首张稿件，保存前请再核对。');
    }
    else if (action === 'avatar') document.querySelector('#profile-avatar-input')?.click();
    else if (action === 'export') {
      if (hasUnsavedChanges()) { toast('请先保存当前修改，再导出完整备份。'); return; }
      await exportBackup(data); toast('请选择完整备份的保存位置。');
    }
    else if (action === 'import') {
      let input = document.querySelector('#backup-file-input');
      if (!input) { input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json'; input.id = 'backup-file-input'; input.hidden = true; document.body.append(input); }
      input.click();
    }
    else if (action === 'delete-artwork') {
      const art = data.artworks.find(a => a.id === button.dataset.id);
      // Keep the current form and its typed values intact when deletion is cancelled.
      if (art && window.confirm(`要移除「${art.title}」吗？\n\n图片和信息会从当前档案中删除，身价也会重新计算。此操作无法撤销。`)) {
        busy = true;
        try { await mutate('deleteArtwork', art.id); closeModal(); render(); toast('稿件已删除，身价账本已更新。'); }
        finally { busy = false; }
      }
    }
    else if (action === 'confirm-delete') { await mutate('deleteArtwork', button.dataset.id); closeModal(); render(); toast('稿件已删除，身价账本已更新。'); }
    else if (action === 'confirm-import') {
      if (!pendingBackup) return;
      busy = true;
      button.disabled = true; button.textContent = '正在验证并导入…';
      try {
        const result = await importBackup(pendingBackup);
        personalData = normalize(result || await storage.getState()); data = personalData;
        pendingBackup = null; pendingAvatar = undefined;
        closeModal(); render(); toast('备份已导入，欢迎继续她的故事。');
      } finally { busy = false; if (button.isConnected) { button.disabled = false; button.textContent = '确认导入并替换'; } }
    }
    else if (action === 'download-image') {
      const art = data.artworks.find(a => a.id === button.dataset.id);
      const url = art && artworkImage(art);
      if (!url) return;
      const link = document.createElement('a'); link.href = url;
      link.download = imageFilename(art); link.click();
    }
  } catch (error) { toast(errorMessage(error), 'error'); }
}

function updateUploadField(target) {
  if (!upload) return;
  const draft = upload.files.find(d => d.id === target.dataset.draftId);
  if (draft && target.dataset.draftField) {
    const key = target.dataset.draftField;
    draft[key] = key === 'amount' ? target.value.trim() === '' ? null : Number(target.value) : target.value;
    if (key === 'category') {
      draft.categoryTouched = true;
      if (upload.origin !== 'self' && draft.status === 'estimated') draft.amount = Number(data.settings.prices[draft.category]) || 0;
      renderUpload();
    } else if (key === 'status' && upload.origin !== 'self') {
      if (draft.status === 'gift') draft.amount = 0;
      else if (draft.amount === 0 && draft.status === 'estimated') draft.amount = Number(data.settings.prices[draft.category]) || 0;
      renderUpload();
    }
  } else if (target.id === 'upload-artist') upload.artist = target.value;
  else if (target.id === 'upload-date') upload.date = target.value;
  else if (target.id === 'upload-tags') upload.tags = target.value;
  else if (target.id === 'upload-same-group') { upload.sameGroup = target.checked; renderUpload(); }
  else if (target.id === 'upload-existing-group') { upload.groupId = target.value; renderUpload(); }
  const summary = modalRoot.querySelector('#upload-summary');
  if (summary) summary.innerHTML = uploadSummary();
}

document.addEventListener('click', event => {
  const nav = event.target.closest('[data-route]');
  if (nav) { event.preventDefault(); navigate(nav.dataset.route); return; }
  if (event.target.closest('#global-upload')) { event.preventDefault(); if (route === 'diary') openDiaryEditor(); else openUpload(route === 'creations' ? 'self' : 'commission'); return; }
  handleAction(event);
});

document.addEventListener('input', event => {
  const target = event.target;
  if (target.id === 'diary-search' || (target.id === 'search-input' && route === 'diary')) {
    const cursor = target.selectionStart;
    diarySearch = target.value;
    render();
    const next = document.querySelector(target.id === 'diary-search' ? '#diary-search' : '#search-input');
    next?.focus(); next?.setSelectionRange(cursor, cursor);
  } else if (target.id === 'search-input' || target.id === 'collection-search') {
    const isLocal = target.id === 'collection-search';
    const cursor = target.selectionStart;
    const previousSearch = search;
    search = target.value;
    const globalSearch = document.querySelector('#search-input');
    if (globalSearch) globalSearch.value = search;
    if (!['collection', 'creations'].includes(route)) {
      if (!navigate('collection', { keepSearch: true })) { search = previousSearch; target.value = previousSearch; return; }
    } else render();
    if (isLocal) { const next = app.querySelector('#collection-search'); next?.focus(); next?.setSelectionRange(cursor, cursor); }
  } else if (modal === 'diary' && target.name === 'content') {
    const counter = modalRoot.querySelector('#diary-word-count');
    if (counter) counter.textContent = `${number(target.value.length)} / 50,000 字符`;
  } else if (modal === 'upload') updateUploadField(target);
});

document.addEventListener('change', async event => {
  const target = event.target;
  try {
    if (target.id === 'collection-sort') { sort = target.value; render(); }
    else if (target.id === 'artwork-file-input') await addFiles(target.files);
    else if (target.id === 'receipt-file-input') await readReceipt(target.files[0]);
    else if (target.id === 'profile-avatar-input' && target.files[0]) {
      const file = target.files[0];
      const profileForm = app.querySelector('form[data-form="profile"]');
      const avatarRoute = route;
      if (busy || demo || avatarRoute !== 'profile' || !profileForm) return;
      if (!IMAGE_TYPES.has(file.type) || file.size > 25 * 1024 * 1024) throw new Error('请选择 25 MB 以内的 PNG、JPG、WebP、GIF、AVIF 或 BMP 头像图片。');
      await imageDimensions(file);
      if (busy || demo || route !== avatarRoute || !target.isConnected || !profileForm.isConnected || app.querySelector('form[data-form="profile"]') !== profileForm || target.files[0] !== file) return;
      // Keep unsaved text fields while replacing only the avatar preview.
      pendingAvatar = file;
      const avatar = app.querySelector('.profile-avatar');
      if (avatar) avatar.innerHTML = `<img src="${esc(avatarImage())}" alt="角色头像预览">`;
      toast('头像已选择，点击「保存角色档案」后生效。');
    }
    else if (target.id === 'backup-file-input') { await chooseBackup(target.files[0]); target.value = ''; }
    else if (target.id === 'detail-status') {
      const amount = target.closest('form').querySelector('[name="amount"]');
      amount.disabled = target.value === 'gift';
      if (target.value === 'gift') amount.value = '0';
    }
    else if (modal === 'upload') updateUploadField(target);
  } catch (error) { toast(errorMessage(error), 'error'); }
});

document.addEventListener('submit', async event => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (form.dataset.form === 'upload') await saveUpload(form);
  else if (form.dataset.form === 'diary') await saveDiary(form);
  else if (form.dataset.form === 'profile') await saveProfile(form);
  else if (form.dataset.form === 'artwork') await saveArtwork(form);
  else if (form.dataset.form === 'prices' && !demo) {
    if (busy || !form.reportValidity()) return;
    busy = true;
    let unlock = () => {};
    try {
      const values = new FormData(form);
      const prices = Object.fromEntries(CATEGORIES.map(c => [c, Math.round(Number(values.get(`price-${c}`)) * 100) / 100]));
      if (Object.values(prices).some(v => !Number.isFinite(v) || v < 0)) throw new Error('请填写有效的非负价格。');
      unlock = lockForm(form);
      await mutate('saveSettings', { prices }); render(); toast('价目表已保存，下次上传将使用新预估价。');
    } catch (error) { toast(errorMessage(error), 'error'); }
    finally { unlock(); busy = false; }
  }
});

modalRoot.addEventListener('dragover', event => {
  if (modal !== 'upload') return;
  event.preventDefault(); modalRoot.querySelector('.upload-dropzone')?.classList.add('dragover');
});
modalRoot.addEventListener('dragleave', event => {
  if (!modalRoot.contains(event.relatedTarget)) modalRoot.querySelector('.upload-dropzone')?.classList.remove('dragover');
});
modalRoot.addEventListener('drop', event => {
  if (modal !== 'upload') return;
  event.preventDefault(); modalRoot.querySelector('.upload-dropzone')?.classList.remove('dragover');
  addFiles(event.dataTransfer.files);
});

document.addEventListener('keydown', event => {
  if (event.metaKey && event.key.toLowerCase() === 's') { event.preventDefault(); saveCurrent(); return; }
  if (!modal) return;
  if (event.key === 'Escape' && !busy) { event.preventDefault(); requestCloseModal(); return; }
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.upload-dropzone')) { event.preventDefault(); modalRoot.querySelector('#artwork-file-input')?.click(); }
  if (event.key === 'Tab') {
    const controls = [...modalRoot.querySelectorAll('button:not([disabled]),input:not([disabled]):not([hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')].filter(el => el.getClientRects().length);
    if (!controls.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

window.addEventListener('hashchange', () => { const next = location.hash.slice(1); if (ROUTES[next]) navigate(next); });
window.addEventListener('beforeunload', () => { for (const url of imageURLs.values()) URL.revokeObjectURL(url); });

async function start() {
  try {
    await storage.init();
    personalData = normalize(await storage.getState());
    data = personalData;
    render();
  } catch (error) {
    app.innerHTML = `<div class="empty-state"><span class="empty-icon">${icon('shield', 36)}</span><h2>暂时无法打开私人档案</h2><p>${esc(errorMessage(error))}</p><p class="help-text">请使用正常浏览模式，并允许此网站在本机保存数据。</p><button class="button button-primary" onclick="location.reload()">重新加载</button></div>`;
  }
}

start();
