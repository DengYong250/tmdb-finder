import { STATUSES, KINDS, parseMovieKey, isPending } from './domain.js';
import { el, icon, button, api, modal, when, notice, loading, catalogLink, toast } from './ui.js';

export function badge(status) {
  return el('span', { class: `badge ${status}` }, el('i', { 'aria-hidden': 'true' }), STATUSES[status] || status);
}
const sleeves = new Map([['movie:410220', 'drowning-love'], ['movie:693134', 'dune'], ['tv:95396', 'severance'], ['movie:120467', 'hotel'], ['movie:129', 'spirited-away'], ['movie:456643', 'aibou'], ['tt11379008', 'martial-universe']]);
export function cover(movie, size = '') {
  const sleeveName = sleeves.get(movie.movieKey);
  const root = el('span', { class: `cover ${size}`, 'aria-hidden': 'true' });
  const fallback = el('span', { class: 'cover-fallback' }, icon(movie.kind === 'series' ? 'series' : 'film', 22));
  if (sleeveName) {
    const ns = 'http://www.w3.org/2000/svg', sleeve = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
    sleeve.setAttribute('viewBox', '0 0 120 180'); sleeve.setAttribute('width', '100%'); sleeve.setAttribute('height', '100%');
    use.setAttribute('href', `/sleeves.svg#${sleeveName}`); sleeve.append(use); fallback.replaceChildren(sleeve);
  }
  root.append(fallback);
  if (movie.poster) {
    const img = el('img', { src: movie.poster, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove(), { once: true }); root.append(img);
  }
  root.dataset.movieKey = movie.movieKey;
  return root;
}
function supportButton(item) {
  const label = (count, counted = false) => `${counted ? '已想看' : '同求'} · ${count}`;
  const countedHint = '你已计入同求人数，无需重复同求';
  if (!isPending(item.status)) return el('span', { class: 'want-count', title: '本条求片已结束' }, icon('user', 13), `${item.supporters} 人想看`);
  const b = button(label(item.supporters, item.supported), { style: 'support-btn', glyph: item.supported ? 'check' : 'plus', disabled: Boolean(item.supported), title: item.supported ? countedHint : '同一浏览器对一部影片只计一次' });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const data = await api(`/api/requests/${item.id}/support`, { method: 'POST', body: {} });
      item.supported = 1; item.supporters = data.supporters;
      b.replaceChildren(icon('check', 14), label(data.supporters, true)); b.title = countedHint;
      document.dispatchEvent(new Event('support-changed')); toast('已记录，你也想看这部影片');
    } catch (err) { b.disabled = false; b.insertAdjacentElement('afterend', notice(err.message, 'error')); }
  });
  return b;
}

export function titleMeta(movie, showId = false) {
  const key = parseMovieKey(movie.movieKey);
  return el('span', { class: 'title-meta' }, KINDS[movie.kind], el('b', {}, '·'), movie.year ? String(movie.year) : '年份未知', showId && key && [el('b', {}, '·'), el('span', { class: 'mono' }, `TMDB #${key.id}`)]);
}
export function titleObject(movie) {
  return el('div', { class: 'title-object' }, cover(movie, 'object-cover'), el('div', { class: 'object-text' }, titleMeta(movie), el('h3', {}, movie.title), movie.original && movie.original !== movie.title && el('p', { dir: 'auto' }, movie.original), catalogLink(movie.movieKey)));
}

export async function openDetail(id, { admin = false, onSaved, onAuthLost, success = '', data: preloaded } = {}) {
  const panel = modal(admin ? '处理求片' : '求片详情');
  async function load() {
    panel.content.replaceChildren(loading());
    try { const data = await api(`/api/requests/${id}`); if (panel.open()) render(data); }
    catch (err) { if (panel.open()) panel.content.replaceChildren(notice(err.message, 'error'), button('重新加载', { onClick: load })); }
  }
  function render(item) {
    const meta = el('div', { class: 'request-line' }, badge(item.status), el('span', { class: 'byline' }, icon('user', 13), item.nickname), when(item.createdAt), !admin && supportButton(item));
    const note = item.note?.trim();
    const info = el('section', { class: 'detail-block' }, titleObject(item), meta, note && el('p', { class: 'request-note' }, note));
    const history = el('section', { class: 'history' }, el('h3', {}, '处理记录'), el('ol', {}, ...item.history.map((e, ix) => {
      const first = ix === item.history.length - 1;
      return el('li', { class: `${ix === 0 ? 'latest ' : ''}${e.status}` }, el('div', { class: 'event-row' }, el('strong', {}, first ? '已提交求片' : STATUSES[e.status]), when(e.createdAt)), el('p', {}, first ? `${item.nickname} 提交了这部影片。` : e.message || '管理员更新了求片状态。'));
    })));
    const children = [success && notice(success, 'success'), info, admin && editor(item), history].filter(Boolean);
    panel.content.replaceChildren(...children);
  }
  function editor(item) {
    const select = el('select', { id: 'update-status', name: 'status' }, ...Object.entries(STATUSES).map(([key, name]) => el('option', { value: key, selected: key === item.status }, name)));
    const note = el('textarea', { id: 'update-note', name: 'message', rows: '2', maxlength: '240', placeholder: '例如：已收到，正在确认版本。' });
    const message = el('div', { class: 'feedback' });
    const save = button('保存更新', { style: 'primary', type: 'submit', glyph: 'check' });
    const form = el('form', { class: 'editor' }, el('h3', {}, '更新进度'), el('label', { for: 'update-status' }, '处理状态'), select, el('label', { for: 'update-note' }, '处理说明', el('small', {}, '选填 · 对访客公开')), note, message, el('div', { class: 'form-actions' }, save));
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (save.disabled) return; save.disabled = true; save.textContent = '正在保存…'; message.replaceChildren();
      try {
        const updated = await api(`/api/admin/requests/${item.id}`, { method: 'PATCH', body: { version: item.version, status: select.value, message: note.value.trim() } });
        onSaved?.(); if (panel.open()) { success = '已保存，访客现在可以看到最新进度。'; render(updated); panel.content.scrollTop = 0; }
        toast('求片状态已更新');
      } catch (err) {
        if (!panel.open()) return;
        if (err.status === 401) { panel.close(); onAuthLost?.(); return; }
        message.replaceChildren(notice(err.message, 'error')); if (err.status === 409) message.append(button('读取最新状态', { onClick: load }));
      } finally { save.disabled = false; save.textContent = '保存更新'; }
    });
    return form;
  }
  if (preloaded) render(preloaded); else await load();
}
