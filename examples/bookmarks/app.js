import { handroll } from '/_handroll/client.js';
import { toast } from '/_handroll/ui.js';

const $ = (s) => document.querySelector(s);
const list = $('#list');
const search = $('#search');
const dialog = $('#editor');
const form = $('#edit-form');

let all = [];
let tag = null;

// All bookmarks are loaded once and filtered on the device: instant search, and it works with no signal.
// It loads every record: past a few thousand bookmarks, switch to server search and paging.
async function load() {
  const records = [];
  let cursor;
  do {
    const page = await handroll.records.list({ kind: 'bookmark', limit: 200, cursor });
    records.push(...page.records);
    cursor = page.cursor;
  } while (cursor);
  all = records.filter((r) => !r.deleted);
  render();
}

const savedOn = (r) => r.data.added || ''; // imported notes without a date sort last
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

function matches(r, words) {
  const d = r.data;
  const hay = [d.title, d.url, d.note, ...(d.tags || [])].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

function render() {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  const show = document.querySelector('input[name=show]:checked').value;
  const rows = all
    .filter((r) => show === 'all' || (show === 'read') === !!r.data.read)
    .filter((r) => !tag || (r.data.tags || []).includes(tag))
    .filter((r) => matches(r, words))
    .sort((a, b) => savedOn(b).localeCompare(savedOn(a)) || b.created - a.created);
  const items = [];
  let month = null;
  for (const r of rows) {
    const m = monthOf(savedOn(r));
    if (m !== month && !words.length) {
      month = m;
      const h = document.createElement('li');
      h.className = 'month';
      h.setAttribute('role', 'presentation');
      h.textContent = m;
      items.push(h);
    }
    items.push(row(r));
  }
  list.replaceChildren(...items);
  const unread = all.filter((r) => !r.data.read).length;
  $('#count').textContent = `${all.length} saved · ${unread} to read`;
  const empty = $('#empty');
  empty.hidden = rows.length > 0;
  empty.textContent = all.length ? 'Nothing matches. Try fewer words or another tag.' : 'No bookmarks yet. Share a page to Bookmarks, or tap +.';
  renderTags();
}

function renderTags() {
  const counts = new Map();
  for (const r of all) for (const t of r.data.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  const tags = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  $('#tags').replaceChildren(...tags.map(([t, n]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.setAttribute('aria-pressed', String(t === tag));
    b.textContent = `#${t}`;
    const c = document.createElement('span');
    c.textContent = n;
    b.append(c);
    b.addEventListener('click', () => { tag = tag === t ? null : t; render(); });
    return b;
  }));
}

function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

function row(r) {
  const d = r.data;
  const li = document.createElement('li');
  li.className = 'bm' + (d.read ? ' is-read' : '');

  const mono = document.createElement('span');
  mono.className = 'mono';
  mono.setAttribute('aria-hidden', 'true');
  const h = host(d.url);
  mono.textContent = (h.replace(/^(en|news|blog|daily|developer|developers|help|ssd)\./, '')[0] || '?').toUpperCase();
  mono.style.setProperty('--h', hue(h));

  const a = document.createElement('a');
  a.className = 'body';
  a.href = d.url;
  a.target = '_blank';
  a.rel = 'noopener';
  const t = document.createElement('span');
  t.className = 'title';
  t.textContent = d.title;
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = savedOn(r) ? `${h} · ${fmtDate(savedOn(r))}` : h;
  a.append(t, meta);
  if (d.note) {
    const n = document.createElement('span');
    n.className = 'note';
    n.textContent = d.note;
    a.append(n);
  }
  if (d.tags?.length || r.pending) {
    const tg = document.createElement('span');
    tg.className = 'rowtags';
    for (const x of d.tags || []) { const s = document.createElement('span'); s.textContent = `#${x}`; tg.append(s); }
    if (r.pending) { const s = document.createElement('span'); s.className = 'pending'; s.textContent = 'Not synced yet'; tg.append(s); }
    a.append(tg);
  }

  const readBtn = iconButton(d.read ? 'Mark as unread' : 'Mark as read', d.read ? 'check-on' : 'check', () => toggleRead(r));
  readBtn.classList.add('readbtn');
  readBtn.setAttribute('aria-pressed', String(!!d.read));
  const editBtn = iconButton(`Edit ${d.title}`, 'more', () => edit(r));

  li.append(mono, a, readBtn, editBtn);
  return li;
}

const ICONS = {
  check: '<circle cx="12" cy="12" r="9"/>',
  'check-on': '<circle cx="12" cy="12" r="9" class="fill"/><path d="m8 12.5 3 3 5-6" class="tick"/>',
  more: '<circle cx="5" cy="12" r="1.6" class="dot"/><circle cx="12" cy="12" r="1.6" class="dot"/><circle cx="19" cy="12" r="1.6" class="dot"/>',
};
function iconButton(label, icon, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon';
  b.setAttribute('aria-label', label);
  b.title = label;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[icon]; // constant markup, never record data
  b.append(svg);
  b.addEventListener('click', onClick);
  return b;
}

function monthOf(iso) {
  if (!iso) return 'No date';
  return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function fmtDate(iso) {
  const d = new Date(iso + 'T12:00:00');
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

function normalizeUrl(s) {
  s = s.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  return s;
}

async function write(fn, undoLabel) {
  try {
    const { event_id, queued } = await fn();
    await load();
    if (undoLabel) toast(queued ? `${undoLabel} (will sync when online)` : undoLabel,
      queued ? {} : { action: { label: 'Undo', onAction: () => handroll.undo(event_id).then(() => { toast('Undone'); return load(); }, failed) } });
  } catch (e) { failed(e); load(); }
}

function failed(e) {
  if (e.status === 409) toast('Changed somewhere else. Showing the latest.');
  else toast(`Not saved: ${e.message}`);
}

function toggleRead(r) {
  const data = { ...r.data, read: !r.data.read };
  write(() => handroll.records.update(r.id, data, r.version), data.read ? 'Marked as read' : 'Marked as unread');
}

async function edit(r) {
  const isNew = !r;
  const d = r?.data || { url: '', title: '', tags: [], note: '', read: false };
  $('#editor-title').textContent = isNew ? 'Add bookmark' : 'Edit bookmark';
  form.elements.url.value = d.url;
  form.elements.title.value = d.title;
  form.elements.tags.value = (d.tags || []).join(', ');
  form.elements.note.value = d.note || '';
  form.elements.read.checked = !!d.read;
  $('#f-delete').hidden = isNew;
  const { returnValue } = await dialog.api.open();
  if (returnValue === 'delete') {
    return write(() => handroll.records.remove(r.id, r.version), `Deleted “${d.title}”`);
  }
  if (returnValue !== 'save') return;
  const url = normalizeUrl(form.elements.url.value);
  const data = {
    url,
    title: form.elements.title.value.trim() || host(url),
    tags: [...new Set(form.elements.tags.value.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))],
    note: form.elements.note.value.trim(),
    read: form.elements.read.checked,
    added: d.added || new Date().toISOString().slice(0, 10),
  };
  if (!data.note) delete data.note;
  write(() => (isNew ? handroll.records.create('bookmark', data) : handroll.records.update(r.id, data, r.version)),
    isNew ? 'Saved' : 'Changes saved');
}

$('#add').addEventListener('click', () => edit(null));
search.addEventListener('input', render);
for (const radio of document.querySelectorAll('input[name=show]')) radio.addEventListener('change', render);

function online() {
  const s = $('#status');
  s.hidden = navigator.onLine;
  s.textContent = 'Offline. You can still search and save; changes sync when you are back online.';
}
addEventListener('online', online);
addEventListener('offline', online);
online();

handroll.on('change', load);
handroll.on('update-ready', () => { $('#update').hidden = false; });
$('#reload').addEventListener('click', () => handroll.applyUpdate());
handroll.on('write-failed', (e) => { toast(`A change made offline was not saved: ${e.message}`); load(); });
handroll.on('shared', async ({ title, url, text }) => {
  if (!url) { toast('Nothing to save: the share had no link.'); return; }
  const existing = all.find((r) => r.data.url.replace(/\/$/, '') === url.replace(/\/$/, ''));
  if (existing) { toast(`Already saved: ${existing.data.title}`); return; }
  const data = { url, title: (title || '').trim() || host(url), read: false, added: new Date().toISOString().slice(0, 10) };
  if (text && text !== url && !text.includes(url)) data.note = text;
  write(() => handroll.records.create('bookmark', data), `Saved “${data.title}”`);
});

load().catch((e) => {
  $('#empty').hidden = false;
  $('#empty').textContent = e.status === 0 ? 'Offline, and nothing saved on this phone yet. Open the app once with a connection.' : `Could not load: ${e.message}`;
});
