import { STATUSES, KINDS, parseMovieKey, isPending } from './domain.js';
import { el, icon, button, api, when, loading, notice, emptyState, catalogLink, hasModal, toast } from './ui.js';
import { cover, badge, openDetail } from './movie.js';

const statusList = [['', '全部求片'], ...Object.entries(STATUSES)];
const kinds = [['', '全部'], ...Object.entries(KINDS)];
function avatar(name) {
  const n = [...name].reduce((sum, c) => sum + c.codePointAt(0), 0);
  return el('span', { class: `avatar hue-${n % 4}`, 'aria-hidden': 'true' }, Array.from(name)[0]);
}
const nudgeText = count => `${count}人催促`;
function nudgeButton(item, refresh) {
  const open = isPending(item.status), sent = Boolean(item.nudged);
  const b = button(sent ? '已催促' : '催促', { style: 'nudge-btn', glyph: sent ? 'check' : 'bell', disabled: !open || sent,
    title: !open ? '本条求片已结束' : sent ? '你已催促过这部影片' : '催促处理，同一浏览器只计一次' });
  if (open && !sent) b.addEventListener('click', async () => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      const { nudges } = await api(`/api/requests/${item.id}/nudge`, { method: 'POST', body: {} });
      toast(`已记录催促，${nudgeText(nudges)}`);
      await refresh();
    } catch (err) { b.disabled = false; toast(err.message); if (err.status === 409 || err.status === 404) refresh(); }
  });
  return b;
}
function card(item, detail, refresh) {
  const note = item.note?.trim();
  const facts = `${KINDS[item.kind]} · ${item.year || '年份未知'}`;
  const title = el('button', { type: 'button', class: 'title-button', title: item.title, onclick: detail }, item.title);
  const poster = el('button', { class: 'card-art', type: 'button', 'aria-label': `查看《${item.title}》进度`, onclick: detail }, cover(item, 'card-cover'));
  const art = el('div', { class: 'card-visual' }, poster, item.nudges > 0 && el('span', { class: 'nudge-count' }, nudgeText(item.nudges)));
  const info = el('div', { class: 'card-copy' },
    el('div', { class: 'card-facts' }, badge(item.status), el('span', { class: 'card-meta', title: facts }, facts)),
    el('h3', {}, title),
    item.original && item.original !== item.title && el('p', { class: 'card-original', title: item.original, dir: 'auto' }, item.original),
    note && el('p', { class: 'card-note', title: note }, icon('comment', 14), el('span', { dir: 'auto' }, note)),
    el('div', { class: 'catalog-id' }, parseMovieKey(item.movieKey) && el('span', {}, 'TMDB'), catalogLink(item.movieKey, true)));
  const lower = el('div', { class: 'card-footer' }, el('div', { class: 'requester' }, avatar(item.nickname), el('div', {}, el('span', { class: 'requester-name', title: item.nickname }, item.nickname), when(item.createdAt, true))),
    el('div', { class: 'card-actions' }, nudgeButton(item, refresh), button('进度', { style: 'progress-btn', glyph: 'clock', 'aria-label': `查看《${item.title}》的处理进度`, onClick: detail })));
  return el('article', { class: 'movie-card', 'data-id': item.id }, el('div', { class: 'card-main' }, art, info), lower);
}
function adminRows(items, open) {
  const rows = items.map(item => el('tr', {},
    el('td', {}, el('div', { class: 'admin-title' }, cover(item), el('div', {}, el('button', { type: 'button', class: 'title-button', onclick: () => open(item) }, item.title),
      el('span', { class: 'table-meta' }, `${KINDS[item.kind]} · ${item.year || '年份未知'} · ${parseMovieKey(item.movieKey) ? item.movieKey : '旧版求片'}${item.nudges > 0 ? ' · ' + nudgeText(item.nudges) : ''}`)))),
    el('td', { class: 'table-name' }, item.nickname), el('td', {}, badge(item.status)), el('td', { class: 'table-date' }, when(item.updatedAt)),
    el('td', { class: 'table-action' }, button('处理', { onClick: () => open(item), 'aria-label': `处理《${item.title}》` }))));
  return el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['影片', '求片人', '状态', '最近更新', '操作'].map((x, i) => el('th', { scope: 'col', class: i === 1 ? 'table-name' : i === 3 ? 'table-date' : '' }, x)))), el('tbody', {}, rows)));
}

export function mountBoard(root, { admin = false, onAuthLost, searchForm: externalSearch } = {}) {
  const state = { status: '', kind: '', sort: 'newest', page: 1, q: '' };
  let sequence = 0, controller, destroyed = false, lastRefresh = 0, searchTimer;
  const tabs = el('div', { class: 'status-tabs', role: 'group', 'aria-label': '按求片状态筛选' });
  const mobileStatuses = el('select', { class: 'status-select', 'aria-label': '求片状态' });
  const tabCounts = new Map();
  function setFilter(key, value) { if (state[key] === value) return; state[key] = value; state.page = 1; load(); }
  for (const [key, label] of statusList) {
    const count = el('span', { class: 'tab-count' }, '—');
    const b = el('button', { type: 'button', class: `status-tab ${key || 'all'}`, 'aria-pressed': String(!key), onclick: () => setFilter('status', key) }, key && el('i', { 'aria-hidden': 'true' }), label, count);
    const option = el('option', { value: key }, label);
    tabs.append(b); mobileStatuses.append(option); tabCounts.set(key, { count, b, option, label });
  }
  mobileStatuses.addEventListener('change', () => setFilter('status', mobileStatuses.value));
  const group = el('div', { class: 'kind-group', role: 'group', 'aria-label': '按影视类型筛选' });
  const kindButtons = kinds.map(([key, name]) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(!key), onclick: () => setFilter('kind', key) }, name); group.append(b); return [key, b];
  });
  const compactKind = externalSearch && el('select', { class: 'kind-select', 'aria-label': '影视类型' },
    ...kinds.map(([key, label]) => el('option', { value: key }, key ? label : '全部类型')));
  compactKind?.addEventListener('change', () => setFilter('kind', compactKind.value));
  const sort = el('select', { 'aria-label': '求片排序' }, ...[['newest', '最近提交'], ['updated', '最近更新'], ['oldest', '最早提交']].map(([k, v]) => el('option', { value: k }, v)));
  sort.addEventListener('change', () => setFilter('sort', sort.value));
  const searchForm = externalSearch ?? el('form', { class: 'board-search', role: 'search', 'aria-label': '筛选已有求片' },
    icon('search', 17), el('input', { type: 'search', maxlength: '120', name: 'q', 'aria-label': '搜索已有求片', placeholder: '搜索已有求片：片名或 TMDB 编号', autocomplete: 'off' }), button('搜索', { type: 'submit', style: 'search-submit' }));
  const field = searchForm.elements.namedItem('q'), formEvents = new AbortController();
  const filterByTitle = () => { clearTimeout(searchTimer); setFilter('q', field.value.trim()); };
  const binding = { signal: formEvents.signal };
  searchForm.addEventListener('submit', e => { e.preventDefault(); filterByTitle(); }, binding);
  field.addEventListener('input', e => { clearTimeout(searchTimer); if (!e.isComposing) searchTimer = setTimeout(filterByTitle, 300); }, binding);
  field.addEventListener('compositionend', () => { clearTimeout(searchTimer); searchTimer = setTimeout(filterByTitle, 300); }, binding);
  const note = el('span', { class: 'board-aside' }, icon('ticket', 16), admin ? '状态更新后对所有访客可见' : '自己求的片，一定要看完哦。');
  const controls = el('div', { class: 'filter-controls' }, group, compactKind, el('label', { class: 'sort-box' }, icon('sort', 16), sort));
  const bar = el('section', { class: externalSearch ? 'board-tools plaza-filters' : 'board-tools', 'aria-label': '求片筛选与排序' });
  if (externalSearch) bar.append(tabs, mobileStatuses, note, controls);
  else bar.append(el('div', { class: 'status-line' }, tabs, mobileStatuses, note), el('div', { class: 'query-line' }, searchForm, controls));
  const output = el('section', { class: 'board-output', 'aria-label': admin ? '管理列表' : '求片列表' }, loading('正在读取求片…'));
  const pageInfo = el('div', { class: 'page-info' }), pager = el('nav', { class: 'pager', 'aria-label': '求片分页' });
  root.replaceChildren(bar, output, el('div', { class: 'board-end' }, pageInfo, pager));
  const open = item => openDetail(item.id, { admin, onAuthLost, onSaved: refresh });
  function sync(data) {
    for (const [key, v] of tabCounts) {
      v.b.setAttribute('aria-pressed', String(state.status === key));
      if (data) { const n = data.counts[key || 'all']; v.count.textContent = n; v.option.textContent = `${v.label} (${n})`; }
    }
    mobileStatuses.value = state.status; sort.value = state.sort;
    if (compactKind) compactKind.value = state.kind;
    for (const [key, btn] of kindButtons) btn.setAttribute('aria-pressed', String(key === state.kind));
  }
  function clear() { clearTimeout(searchTimer); Object.assign(state, { status: '', kind: '', sort: 'newest', page: 1, q: '' }); field.value = ''; load(); }
  function go(page) { state.page = page; load(); bar.scrollIntoView({ block: 'start' }); }
  function refresh() { return load(true); }
  async function load(quiet = false) {
    if (destroyed) return;
    controller?.abort(); controller = new AbortController(); const seq = ++sequence;
    sync(); output.setAttribute('aria-busy', 'true');
    if (!quiet) output.replaceChildren(loading('正在读取求片…'));
    try {
      const data = await api('/api/requests?' + new URLSearchParams(state), { signal: controller.signal });
      if (seq !== sequence || destroyed) return;
      lastRefresh = Date.now(); state.page = data.page; sync(data);
      const filtered = Boolean(state.status || state.kind || state.q);
      if (data.items.length) output.replaceChildren(admin ? adminRows(data.items, open) : el('div', { class: 'movie-grid' }, data.items.map(item => card(item, () => open(item), refresh))));
      else {
        const hint = state.q && !admin ? '换个片名，或点顶部「添加求片」用当前片名搜索 TMDB。' : filtered ? '试试其他片名，或清除当前筛选。' : admin ? '访客提交求片后会出现在这里。' : '点击顶部「添加求片」，从 TMDB 选择你想看的电影或剧集。';
        output.replaceChildren(emptyState('inbox', filtered ? '没有符合条件的求片' : '还没有求片', hint, filtered && button('清除筛选', { onClick: clear })));
      }
      pageInfo.replaceChildren(el('span', { role: 'status' }, `共 ${data.total} 条求片`), data.items.some(x => x.demo) ? el('span', { class: 'demo-hint' }, '本页含预览示例') : '');
      pager.replaceChildren();
      if (data.pages > 1) pager.append(button('上一页', { disabled: data.page <= 1, onClick: () => go(data.page - 1) }), el('span', {}, `${data.page} / ${data.pages}`), button('下一页', { disabled: data.page >= data.pages, onClick: () => go(data.page + 1) }));
    } catch (err) {
      if (seq !== sequence || destroyed || err.name === 'AbortError') return;
      output.replaceChildren(notice(err.message, 'error'), button('重新加载', { onClick: () => load() })); pageInfo.replaceChildren(); pager.replaceChildren();
    } finally { if (seq === sequence && !destroyed) output.setAttribute('aria-busy', 'false'); }
  }
  function autoRefresh() { if (!document.hidden && !hasModal() && Date.now() - lastRefresh > 12000) refresh(); }
  const interval = setInterval(autoRefresh, 45000); window.addEventListener('focus', autoRefresh); document.addEventListener('support-changed', refresh);
  load();
  return { refresh, clear, destroy() { destroyed = true; sequence++; formEvents.abort(); controller?.abort(); clearInterval(interval); clearTimeout(searchTimer); window.removeEventListener('focus', autoRefresh); document.removeEventListener('support-changed', refresh); } };
}
