import { $, hasModal } from './ui.js';
import { mountBoard } from './board.js';
import { openRequest } from './request.js';

const search = $('#plaza-query'), add = $('#add-request');
const board = mountBoard($('#board'), { searchForm: search });
function start() {
  if (!hasModal()) openRequest({ initial: search.elements.q.value.trim(), onCreated: board.clear });
}
add.addEventListener('click', start);
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.altKey && !e.isComposing) { e.preventDefault(); start(); }
});
