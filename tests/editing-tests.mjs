import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

// Exercise the actual application at its DOM boundary, without opening or
// modifying a user's persistent archive. Native window behavior is tested in UI.
const source = (await fs.readFile(new URL('../Web/app.js', import.meta.url), 'utf8'))
  .replace(/^import .*?;\n/, '').replace(/\nstart\(\);\s*$/, '');
const listeners = new Map();
function element() {
  let html = '';
  return {
    value: '', forms: [], dataset: {}, elements: [], isConnected: false,
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; this.forms.forEach(form => { form.isConnected = false; }); this.forms = []; },
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, querySelectorAll() { return this.forms; },
    querySelector() { return this.forms[0] || null; },
    append() {}, setAttribute() {}, removeAttribute() {}, focus() {}, remove() {},
  };
}
const nodes = new Map();
const document = {
  querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); },
  querySelectorAll() { return []; },
  addEventListener(name, callback) { const callbacks = listeners.get(name) || []; callbacks.push(callback); listeners.set(name, callbacks); },
  createElement: element,
  body: { dataset: {}, classList: { add() {}, remove() {} }, append() {} },
};
let confirmation = false, prompts = 0, dateValue = '2026-11-02T23:59:00';
class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [dateValue])); } }
const state = { profile: { name: '测试角色', createdDate: '2026-11-02' }, settings: {}, artworks: [], diaryEntries: [] };
let saves = 0;
let saveGate = null;
function deferred() {
  let resolve, reject;
  const promise = new Promise((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}
async function waitForSave(method) { if (saveGate?.method === method) await saveGate.promise; }
const imageReads = [];
class TestImage {
  constructor() { this.naturalWidth = 200; this.naturalHeight = 200; }
  set src(value) { imageReads.push(this); }
}
const context = vm.createContext({
  document, Blob, URL, Intl, Date: TestDate, crypto: webcrypto, Event, Image: TestImage,
  FormData: class { constructor(form) { this.values = Object.fromEntries(form.elements.filter(control => !control.disabled).map(control => [control.name, control.value])); } get(key) { return this.values[key] ?? null; } },
  location: { hash: '#profile' }, history: { replaceState() {} },
  window: { confirm() { prompts++; return confirmation; }, addEventListener() {}, scrollTo() {} },
  setTimeout() {}, requestAnimationFrame() {},
  storage: {
    async saveProfile(patch) { saves++; await waitForSave('saveProfile'); state.profile = { ...state.profile, ...patch }; return state; },
    async updateArtwork(id, patch) { await waitForSave('updateArtwork'); state.artworks = state.artworks.map(art => art.id === id ? { ...art, ...patch } : art); return state; },
    async addArtworks(artworks) { await waitForSave('addArtworks'); state.artworks.push(...artworks); return state; },
    async saveSettings(patch) { await waitForSave('saveSettings'); state.settings = { ...state.settings, ...patch }; return state; },
    async saveDiaryEntry(entry) { await waitForSave('saveDiaryEntry'); state.diaryEntries = [...state.diaryEntries.filter(item => item.id !== entry.id), entry]; return state; },
    async deleteDiaryEntry(id) { state.diaryEntries = state.diaryEntries.filter(item => item.id !== id); return state; },
    async getState() { return state; },
  },
  readFile() {}, hashFile() {}, recognizeReceipt() {}, extractAmounts() {}, exportBackup() {}, importBackup() {},
});
vm.runInContext(`${source}\nglobalThis.editAPI = {
  rememberForms, hasUnsavedChanges, requestLeave, requestCloseModal, navigate,
  saveCurrent, today, imageFilename, openUpload, saveProfile, saveArtwork, saveUpload, handleAction,
  saveDiary, diaryPage, openDiaryEditor, filteredDiaryEntries, valuation,
  setDiaryFilter(kind, query) { diaryKind = kind; diarySearch = query; },
  getData() { return data; },
  getUpload() { return upload; },
  getState() { return { route, modal, upload, pendingAvatar }; },
  setState(value) { if ('modal' in value) modal = value.modal; if ('upload' in value) upload = value.upload; if ('busy' in value) busy = value.busy; if ('avatar' in value) pendingAvatar = value.avatar; route = value.route || route; },
  init(value) { data = personalData = normalize(value); }
};`, context);
const api = context.editAPI;
api.init(state);
const page = document.querySelector('#app');
const modal = document.querySelector('#modal-root');
function form(kind, fields) {
  const result = { dataset: { form: kind }, isConnected: true, elements: Object.entries(fields).map(([name, value]) => ({ name, value, type: 'text', disabled: false })), reportValidity() { return true; }, closest() { return result; } };
  result.dispatchEvent = event => { event.target = result; };
  return result;
}
let profile = form('profile', { name: '测试角色', createdDate: '2026-11-02', story: '原来的故事' });
page.forms = [profile]; api.rememberForms(page);
assert.equal(api.hasUnsavedChanges(), false);
assert.equal(api.requestLeave(), true);
assert.equal(prompts, 0, 'pristine forms do not prompt');
profile.elements[2].value = '还没写完的新故事';
assert.equal(api.hasUnsavedChanges(), true);
assert.equal(api.navigate('collection'), false);
assert.equal(api.getState().route, 'profile');
assert.equal(page.forms[0].elements[2].value, '还没写完的新故事', 'cancelled navigation preserves exact input');
assert.equal(prompts, 1);
profile.elements[2].value = '原来的故事';
assert.equal(api.hasUnsavedChanges(), false, 'reverting a field clears dirty status');
api.setState({ avatar: new Blob(['avatar'], { type: 'image/png' }) });
assert.equal(api.hasUnsavedChanges(), true, 'selected but unsaved avatar is protected');
assert.equal(api.hasUnsavedChanges('modal'), false, 'modal close does not discard page changes');
api.setState({ avatar: undefined });

const detail = form('artwork', { title: '保存前', amount: '10' });
modal.forms = [detail]; api.rememberForms(modal); api.setState({ modal: 'detail' });
detail.elements[0].value = '我刚改的标题';
api.requestCloseModal();
assert.equal(api.getState().modal, 'detail');
assert.equal(modal.forms[0].elements[0].value, '我刚改的标题', 'Esc/backdrop cancellation preserves edit form');
confirmation = true; api.requestCloseModal();
assert.equal(api.getState().modal, null);
assert.equal(api.hasUnsavedChanges(), false);

api.setState({ modal: 'upload', upload: { files: [{}], date: '2026-11-02', initialDate: '2026-11-02' } });
confirmation = false; api.requestCloseModal();
assert.equal(api.getState().upload.files.length, 1, 'cancel keeps selected images');
assert.equal(api.hasUnsavedChanges(), true);
api.setState({ busy: true });
const beforeBusyPrompt = prompts;
assert.equal(api.requestLeave(), false);
assert.equal(prompts, beforeBusyPrompt, 'in-progress saves cannot be discarded');
api.setState({ busy: false });
confirmation = true; api.requestCloseModal();

page.forms = [profile]; api.rememberForms(page); profile.elements[2].value = '已经保存的新故事';
await api.saveProfile(profile);
assert.equal(saves, 1);
assert.equal(state.profile.story, '已经保存的新故事');
assert.equal(api.hasUnsavedChanges(), false, 'successful save clears the dirty form');
const beforeSavedLeave = prompts;
assert.equal(api.requestLeave(), true);
assert.equal(prompts, beforeSavedLeave, 'leaving after save does not prompt');

let submitted = 0;
const pageForm = { dispatchEvent(event) { assert.equal(event.type, 'submit'); submitted++; } };
const modalForm = { dispatchEvent(event) { assert.equal(event.type, 'submit'); submitted += 10; } };
page.forms = [pageForm]; modal.forms = [modalForm];
api.saveCurrent(); assert.equal(submitted, 1, 'CmdS targets the visible page form');
api.setState({ modal: 'detail' }); api.saveCurrent(); assert.equal(submitted, 11, 'CmdS targets the foreground modal');
api.setState({ modal: 'confirm' }); modal.forms = []; api.saveCurrent();
assert.equal(submitted, 11, 'confirmation dialogs cannot accidentally submit the page behind them');
api.setState({ modal: null }); page.forms = [];

dateValue = '2026-11-02T23:59:00'; api.openUpload('self');
assert.equal(api.getUpload().date, '2026-11-02');
dateValue = '2026-11-03T00:01:00'; api.openUpload('self');
assert.equal(api.getUpload().date, '2026-11-03', 'a new upload after midnight uses the new date');
assert.equal(api.hasUnsavedChanges(), false, 'an empty upload is safe to close');
api.requestCloseModal();

for (const [mime, extension] of [['image/bmp', 'bmp'], ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['image/gif', 'gif'], ['image/avif', 'avif']]) {
  assert.equal(api.imageFilename({ title: '她/的新:模样', image: new Blob(['image'], { type: mime }) }), `她_的新_模样.${extension}`);
}

// Cancelling deletion must retain the original form node, including its input.
confirmation = false;
api.init({ ...state, artworks: [{ id: 'delete-cancel', title: '旧标题', amount: 10 }] });
modal.forms = [detail]; api.setState({ modal: 'detail' });
const button = { dataset: { action: 'delete-artwork', id: 'delete-cancel' } };
await api.handleAction({ target: { matches() { return false; }, closest() { return button; } }, preventDefault() {} });
assert.equal(modal.forms[0], detail);
assert.equal(detail.elements[0].value, '我刚改的标题');

// Delay the actual storage promises to inspect the live form while saving.
// FormData above follows the browser rule that disabled fields are omitted,
// so these checks also catch accidentally locking before reading the values.
async function checkSaveLock(method, targetForm, startSave, fail = false) {
  targetForm.elements.push({ name: 'previously-disabled', value: 'unchanged', type: 'text', disabled: true });
  const priorDisabled = targetForm.elements.map(control => control.disabled);
  saveGate = { method, ...deferred() };
  const saving = startSave();
  assert.ok(targetForm.elements.every(control => control.disabled), `${method} locks input during the pending write`);
  assert.equal(api.requestLeave(), false, `${method} cannot be discarded while writing`);
  if (fail) saveGate.reject(new Error('测试写入失败'));
  else saveGate.resolve();
  await saving;
  assert.deepEqual(targetForm.elements.map(control => control.disabled), priorDisabled, `${method} restores each original disabled state`);
  saveGate = null;
}

api.setState({ route: 'profile', modal: null, upload: null, avatar: undefined });
profile = form('profile', { name: '延迟保存角色', createdDate: '2026-11-03', story: '锁定前读入的故事' });
page.forms = [profile]; api.rememberForms(page);
await checkSaveLock('saveProfile', profile, () => api.saveProfile(profile));
assert.equal(state.profile.story, '锁定前读入的故事');

profile = form('profile', { name: '延迟保存角色', createdDate: '2026-11-03', story: '原故事' });
page.forms = [profile]; api.rememberForms(page);
profile.elements[2].value = '保存失败后仍需保留的故事';
await checkSaveLock('saveProfile', profile, () => api.saveProfile(profile), true);
assert.equal(page.forms[0], profile, 'failed save retains the original form');
assert.equal(profile.elements[2].value, '保存失败后仍需保留的故事');
assert.equal(api.hasUnsavedChanges(), true, 'failed save remains dirty and editable');

state.artworks = [{ id: 'delayed-art', origin: 'self', title: '旧名称', category: '头像', amount: null, date: '2026-11-03', tags: [], notes: '', groupId: 'delayed-art' }];
api.init(state); page.forms = [];
const delayedArt = form('artwork', { title: '写入前的创作名称', category: '头像', amount: '', date: '2026-11-03', tags: '自创', notes: '锁定前读入的作品备注', groupId: '' });
delayedArt.dataset.id = 'delayed-art'; modal.forms = [delayedArt]; api.setState({ modal: 'detail' });
await checkSaveLock('updateArtwork', delayedArt, () => api.saveArtwork(delayedArt));
assert.equal(state.artworks[0].title, '写入前的创作名称');
assert.equal(state.artworks[0].notes, '锁定前读入的作品备注');
assert.equal(state.artworks[0].amount, null, 'locking preserves an optional unvalued estimate');

const uploadImage = new Blob(['image'], { type: 'image/png' });
const delayedUpload = form('upload', { title: '新自创作品', amount: '35' });
modal.forms = [delayedUpload];
api.setState({ modal: 'upload', upload: { origin: 'self', files: [{ id: 'delayed-upload', title: '新自创作品', category: '头像', amount: 35, status: 'estimated', file: uploadImage, preview: URL.createObjectURL(uploadImage), hash: 'test-upload' }], reading: false, date: '2026-11-03', initialDate: '2026-11-03', artist: '', tags: '', sameGroup: false, groupId: '' } });
await checkSaveLock('addArtworks', delayedUpload, () => api.saveUpload(delayedUpload));
assert.equal(state.artworks.find(art => art.id === 'delayed-upload').amount, 35);

const prices = form('prices', { 'price-头像': '130', 'price-半身': '310', 'price-全身': '510', 'price-立绘': '810', 'price-模型': '1510', 'price-其他': '210' });
page.forms = [prices]; api.setState({ route: 'value', modal: null, upload: null });
const submit = listeners.get('submit')[0];
await checkSaveLock('saveSettings', prices, () => submit({ target: prices, preventDefault() {} }));
assert.equal(state.settings.prices.头像, 130, 'price values are read before disabling controls');

// Drive the real asynchronous avatar change handler with controlled image
// decoding, then replace its page before decoding finishes.
const change = listeners.get('change')[0];
function prepareAvatar(file) {
  const avatarForm = form('profile', { name: '头像测试', createdDate: '2026-11-03', story: '保留这段输入' });
  page.forms = [avatarForm]; api.rememberForms(page);
  api.setState({ route: 'profile', modal: null, upload: null, avatar: undefined, busy: false });
  const input = { id: 'profile-avatar-input', files: [file], isConnected: true };
  return { avatarForm, input, pending: change({ target: input }) };
}
const staleAvatar = prepareAvatar(new Blob(['old-avatar'], { type: 'image/png' }));
assert.equal(imageReads.length, 1);
api.navigate('collection');
imageReads.shift().onload(); await staleAvatar.pending;
assert.equal(api.getState().pendingAvatar, undefined, 'avatar decoding cannot update a page after navigating away');

const busyAvatar = prepareAvatar(new Blob(['busy-avatar'], { type: 'image/png' }));
api.setState({ busy: true });
imageReads.shift().onload(); await busyAvatar.pending;
assert.equal(api.getState().pendingAvatar, undefined, 'avatar decoding cannot mutate a save already in progress');
api.setState({ busy: false });

const currentAvatarFile = new Blob(['current-avatar'], { type: 'image/png' });
const currentAvatar = prepareAvatar(currentAvatarFile);
imageReads.shift().onload(); await currentAvatar.pending;
assert.equal(api.getState().pendingAvatar, currentAvatarFile, 'the same connected profile still accepts its avatar');
assert.equal(currentAvatar.avatarForm.elements[2].value, '保留这段输入', 'avatar preview retains typed story text');
assert.equal(api.hasUnsavedChanges(), true);

api.setState({ route: 'diary', modal: null, avatar: undefined });
page.forms = []; modal.forms = [];
state.diaryEntries = [
  { id: 'diary-old', title: '角色故事', kind: 'story', content: '正文里的独有词', date: '2026-11-01', tags: ['世界观'] },
  { id: 'diary-new', title: '<script>标题</script>', kind: 'journal', content: '保留\n换行 <b>原文</b>', date: '2026-11-03', tags: ['秋日'] },
  { id: 'diary-idea', title: '灵感', kind: 'inspiration', content: '风把信带来了', date: '2026-11-02', tags: ['特别标签'] },
];
api.init(state); api.setDiaryFilter('all', '');
assert.equal(api.filteredDiaryEntries().map(item => item.id).join(','), 'diary-new,diary-idea,diary-old');
assert.match(api.diaryPage(), /&lt;script&gt;标题&lt;\/script&gt;/);
assert.doesNotMatch(api.diaryPage(), /<script>标题<\/script>/, 'diary content is escaped');
api.setDiaryFilter('story', '独有词'); assert.equal(api.filteredDiaryEntries()[0].id, 'diary-old');
api.setDiaryFilter('all', '特别标签'); assert.equal(api.filteredDiaryEntries()[0].id, 'diary-idea', 'tags are searchable');
api.setDiaryFilter('journal', '独有词'); assert.equal(api.filteredDiaryEntries().length, 0);
api.setDiaryFilter('all', '');
const valueBeforeDiary = api.valuation().total;
const diaryForm = form('diary', { title: '新故事', kind: 'story', content: '第一行\n  保留第二行的缩进', date: '2026-11-03', tags: '故事，故事，夜晚' });
diaryForm.dataset.id = ''; modal.forms = [diaryForm]; api.rememberForms(modal); api.setState({ modal: 'diary' });
await checkSaveLock('saveDiaryEntry', diaryForm, () => api.saveDiary(diaryForm));
assert.equal(api.getData().diaryEntries.length, 4);
const savedDiary = api.getData().diaryEntries.find(item => item.title === '新故事');
assert.equal(savedDiary.content, '第一行\n  保留第二行的缩进');
assert.equal(savedDiary.tags.join(','), '故事,夜晚');
assert.equal(api.getState().route, 'diary');
assert.equal(api.hasUnsavedChanges(), false);
assert.equal(api.valuation().total, valueBeforeDiary, 'writing a diary never changes existing artwork values');

const failedDiary = form('diary', { title: '未存好的故事', kind: 'journal', content: '原来的文字', date: '2026-11-03', tags: '' });
failedDiary.dataset.id = savedDiary.id; modal.forms = [failedDiary]; api.rememberForms(modal); api.setState({ modal: 'diary' });
failedDiary.elements[2].value = '保存失败也要保留这段文字';
await checkSaveLock('saveDiaryEntry', failedDiary, () => api.saveDiary(failedDiary), true);
assert.equal(modal.forms[0], failedDiary);
assert.equal(api.hasUnsavedChanges(), true);
const diaryDeleteButton = { dataset: { action: 'diary-delete', id: savedDiary.id } };
confirmation = false;
await api.handleAction({ target: { matches() { return false; }, closest() { return diaryDeleteButton; } }, preventDefault() {} });
assert.equal(modal.forms[0], failedDiary, 'cancelled diary deletion preserves unsaved text');
assert.equal(state.diaryEntries.length, 4);
confirmation = true;
await api.handleAction({ target: { matches() { return false; }, closest() { return diaryDeleteButton; } }, preventDefault() {} });
assert.equal(state.diaryEntries.length, 3);
assert.equal(api.valuation().total, valueBeforeDiary);

console.log('PASS: dirty/reverted forms, navigation/modal cancellation, CmdS target, delayed form locking, stale avatar decoding, diary filtering/search, escaped text, multiline save, failure retention, deletion cancellation, and unchanged artwork totals.');
