import { parseMovieKey } from './domain.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) if (child != null && child !== false) node.append(child);
  return node;
}
export function icon(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
  svg.setAttribute('class', 'icon'); svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `/icons.svg#${name}`); svg.append(use); return svg;
}
export async function api(path, { method = 'GET', body, signal } = {}) {
  let response;
  try { response = await fetch(path, { method, signal, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch (error) { if (error.name === 'AbortError') throw error; throw new Error('无法连接到服务，请检查网络后重试。'); }
  let data; try { data = await response.json(); } catch { throw new Error('服务器未返回有效数据，请稍后重试。'); }
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败，请重试。'), { status: response.status, data });
  return data;
}
export function button(label, opts = {}) {
  const { style = 'quiet', glyph, onClick, ...props } = opts;
  return el('button', { type: 'button', class: `btn ${style}`, onclick: onClick, ...props }, glyph && icon(glyph, 16), label);
}
export function catalogLink(movieKey, compact = false) {
  const k = parseMovieKey(movieKey);
  if (!k) return el('small', { class: 'legacy-label' }, '旧版求片 · 尚未关联 TMDB');
  const label = compact ? `#${k.id}` : `TMDB #${k.id}`;
  return el('a', { class: 'catalog-link', href: `https://www.themoviedb.org/${k.type}/${k.id}?language=zh-CN`, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${label}（在 TMDB 新窗口打开）` }, label, icon('external', 12));
}
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export function when(iso, compact = false) {
  const date = new Date(iso), full = fullDate.format(date);
  return el('time', { datetime: iso, title: full }, compact ? full.split(' ')[0].replaceAll('/', '.') : full);
}
export function notice(message, type = 'info') { return el('div', { class: `notice ${type}`, role: type === 'error' ? 'alert' : 'status' }, icon(type === 'success' ? 'check' : 'info', 16), el('span', {}, message)); }
export function emptyState(glyph, heading, text, action) {
  return el('div', { class: 'empty-state' }, icon(glyph, 27), el('h3', {}, heading), el('p', {}, text), action);
}
export const loading = (message = '正在读取…') => el('div', { class: 'loading', role: 'status' }, el('i', { class: 'spinner', 'aria-hidden': 'true' }), message);

let active;
export function modal(title, { wide = false, onClose } = {}) {
  if (active) active.close();
  const heading = el('h2', { id: 'dialog-title', tabindex: '-1' }, title);
  const content = el('div', { class: 'dialog-body' });
  const closeButton = button('', { style: 'icon-btn', glyph: 'close', 'aria-label': '关闭弹窗', onClick: () => dialog.close() });
  const dialog = el('dialog', { class: `dialog${wide ? ' wide' : ''}`, 'aria-labelledby': 'dialog-title' }, el('div', { class: 'dialog-head' }, heading, closeButton), content);
  active = dialog;
  document.body.append(dialog); dialog.showModal();
  document.body.classList.add('modal-open');
  dialog.addEventListener('close', () => { if (active === dialog) { active = null; document.body.classList.remove('modal-open'); } dialog.remove(); onClose?.(); }, { once: true });
  let outside = false;
  const beyond = e => { const r = dialog.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
  dialog.addEventListener('pointerdown', e => { outside = e.target === dialog && beyond(e); });
  dialog.addEventListener('click', e => { if (outside && e.target === dialog && beyond(e)) dialog.close(); outside = false; });
  return { dialog, content, heading, title: value => { heading.textContent = value; }, close: () => dialog.close(), open: () => dialog.open };
}
export const hasModal = () => Boolean(active?.open);
let toastTimer;
export function toast(message) {
  let node = $('#toast');
  if (!node) { node = el('div', { id: 'toast', role: 'status', class: 'toast' }); document.body.append(node); }
  node.hidden = false; node.replaceChildren(icon('check', 16), message);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.hidden = true; }, 3600);
}
