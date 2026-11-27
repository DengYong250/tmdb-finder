import { $, el, icon, button, api, loading, notice, toast } from './ui.js';
import { mountBoard } from './board.js';

const root = $('#workspace'), exit = $('#logout'); let board;
function login(message = '') {
  board?.destroy(); board = undefined; exit.hidden = true; root.setAttribute('aria-busy', 'false');
  const input = el('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true, placeholder: '输入管理员密码' });
  const toggle = button('显示', { style: 'password-toggle', 'aria-controls': input.id, 'aria-pressed': 'false', onClick: () => {
    const show = input.type === 'password'; input.type = show ? 'text' : 'password'; toggle.textContent = show ? '隐藏' : '显示'; toggle.setAttribute('aria-pressed', String(show));
  } });
  const feedback = el('div', { class: 'feedback' }, message && notice(message));
  const submit = button('登录后台', { style: 'primary', type: 'submit', glyph: 'lock' });
  const form = el('form', { class: 'login-panel' }, el('div', { class: 'login-symbol' }, icon('shield', 29)), el('h1', {}, '管理员登录'), el('p', {}, '登录后可处理访客提交的求片，并公开更新进度。'), el('label', { for: 'password' }, '管理员密码'), el('div', { class: 'password-field' }, input, toggle), feedback, submit, el('a', { href: '/', class: 'back-link' }, icon('back', 15), '返回求片广场'));
  form.addEventListener('submit', async e => {
    e.preventDefault(); if (submit.disabled) return; submit.disabled = true; feedback.replaceChildren();
    try { await api('/api/admin/login', { method: 'POST', body: { password: input.value } }); input.value = ''; dashboard(); }
    catch (err) { feedback.replaceChildren(notice(err.message, 'error')); input.focus(); input.select(); }
    finally { submit.disabled = false; }
  });
  root.replaceChildren(form);
}
function dashboard() {
  board?.destroy(); exit.hidden = false; root.setAttribute('aria-busy', 'false');
  const mount = el('div', { id: 'admin-board' });
  root.replaceChildren(el('div', { class: 'admin-heading' }, el('h1', {}, '求片管理'), el('p', {}, '查看访客的求片，更新状态或留下处理说明。')), mount);
  board = mountBoard(mount, { admin: true, onAuthLost: () => login('登录已过期，请重新登录。') });
}
exit.addEventListener('click', async () => {
  exit.disabled = true;
  try { await api('/api/admin/logout', { method: 'POST', body: {} }); login(); toast('已退出管理后台'); }
  catch (err) { toast(err.message); } finally { exit.disabled = false; }
});
async function init() {
  root.replaceChildren(loading('正在检查登录状态…'));
  try { const data = await api('/api/admin/session'); data.authenticated ? dashboard() : login(); }
  catch (err) { root.setAttribute('aria-busy', 'false'); root.replaceChildren(notice(err.message, 'error'), button('重试', { onClick: init })); }
}
init();
