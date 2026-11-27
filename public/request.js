import { el, icon, button, api, modal, emptyState, loading, notice } from './ui.js';
import { cover, titleMeta, titleObject, openDetail } from './movie.js';

export function openRequest({ initial = '', onCreated } = {}) {
  let timer, controller, sequence = 0, term = initial, cached;
  const panel = modal('搜索影片', { onClose: cancel });
  function cancel() { clearTimeout(timer); controller?.abort(); sequence++; }
  function searchStep() {
    cancel(); panel.title('搜索影片');
    const input = el('input', { type: 'search', name: 'q', value: term, maxlength: '2048', autocomplete: 'off', required: true, 'aria-label': '搜索 TMDB 影片', placeholder: '片名或 TMDB 影片链接' });
    const form = el('form', { class: 'lookup-input' }, icon('search'), input, button('搜索', { style: 'primary', type: 'submit' }));
    const output = el('div', { class: 'lookup-output' });
    const liveHint = '从 TMDB 选择电影或剧集，优先显示中文片名。';
    const sampleHint = '本机演示 · 尚未配置 TMDB 凭据。可试搜「星际穿越」或「绝命毒师」。';
    const intro = el('p', { class: 'intro-copy' }, '输入片名或粘贴 TMDB 影片链接，选择要提交的电影或剧集。');
    panel.content.replaceChildren(intro, form, output);
    api('/api/catalog').then(info => {
      if (!output.querySelector('.results-head')) intro.textContent = info.mode === 'sample' ? sampleHint : info.mode === 'live' ? liveHint : '尚未配置 TMDB 搜索，请联系管理员。';
    }).catch(() => {});
    function startState() {
      output.replaceChildren(el('div', { class: 'search-tip' }, icon('ticket', 24), el('strong', {}, '想看哪一部？'), el('p', {}, '输入中文或英文片名，也可以直接粘贴 TMDB 链接。')));
    }
    async function choose(movie) {
      if (movie.requested) return openDetail(movie.requested.id);
      if (!movie.needsCheck) return confirmStep(movie);
      // Only installations with unmatched historical records need this exact-ID lookup before the form.
      cancel(); const seq = sequence; controller = new AbortController(); output.replaceChildren(loading('正在核对已有求片…'));
      try {
        const info = await api(`/api/search?q=${encodeURIComponent(movie.movieKey)}`, { signal: controller.signal });
        if (!panel.open() || seq !== sequence) return;
        const found = info.items.find(m => m.movieKey === movie.movieKey);
        if (!found) throw new Error('未能确认这部影片，请重新搜索。');
        if (found.requested) openDetail(found.requested.id); else confirmStep(found);
      } catch (err) {
        if (panel.open() && seq === sequence && err.name !== 'AbortError') output.replaceChildren(notice(err.message, 'error'), button('重新搜索', { onClick: run }));
      }
    }
    function render(result) {
      const local = result.source === 'sample'; intro.textContent = local ? sampleHint : liveHint;
      const header = el('div', { class: 'results-head' }, el('strong', {}, local ? '本地样片 · 非实时结果' : 'TMDB 匹配影片'), el('span', { role: 'status' }, `${result.items.length} 部`));
      output.replaceChildren(header);
      if (!result.items.length) {
        output.append(emptyState('search', local ? '演示片目中没有这部影片' : '没有找到匹配的影片', local ? '配置 TMDB 凭据后，即可搜索完整片库。' : '试试原片名，或粘贴该片的 TMDB 链接。'));
        return;
      }
      const list = el('ul', { class: 'matches' });
      for (const movie of result.items) {
        const text = el('span', { class: 'match-text' }, el('strong', {}, movie.title), movie.original !== movie.title && el('span', { class: 'original' }, movie.original), titleMeta(movie, true));
        const pick = el('button', { type: 'button', class: 'match', onclick: () => choose(movie) }, cover(movie), text, movie.requested ? el('span', { class: 'already' }, '已求片') : icon('chevron', 15));
        list.append(el('li', {}, pick));
      }
      output.append(list);
    }
    async function run() {
      cancel(); term = input.value.trim();
      if (!term) { cached = undefined; startState(); return; }
      const seq = sequence; controller = new AbortController();
      output.replaceChildren(loading('正在搜索影片…'));
      try {
        const result = await api(`/api/search?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (seq !== sequence || !panel.open()) return;
        cached = { term, result }; render(result);
      } catch (err) {
        if (err.name === 'AbortError' || seq !== sequence || !panel.open()) return;
        output.replaceChildren(notice(err.message, 'error'), button('重新搜索', { onClick: run }));
      }
    }
    function schedule() {
      cancel(); term = input.value.trim();
      if (!term) { cached = undefined; startState(); return; }
      output.replaceChildren(loading('正在搜索影片…')); timer = setTimeout(run, 380);
    }
    form.addEventListener('submit', e => { e.preventDefault(); run(); });
    input.addEventListener('input', e => { if (!e.isComposing) schedule(); }); input.addEventListener('compositionend', schedule);
    if (cached?.term === term && cached) render(cached.result); else if (term) run(); else startState();
    input.focus();
  }
  function confirmStep(movie) {
    cancel(); panel.title('提交求片');
    const nickname = el('input', { id: 'request-name', name: 'nickname', type: 'text', autocomplete: 'off', maxlength: '24', placeholder: '不填写则显示为「匿名影迷」' });
    const note = el('textarea', { id: 'request-note', name: 'note', rows: '3', maxlength: '240', placeholder: '有想看的版本、语言或季数吗？' });
    const submit = button('确认提交', { style: 'primary', type: 'submit', glyph: 'plus' });
    const feedback = el('div', { class: 'feedback' });
    const form = el('form', { class: 'request-form' },
      el('label', { for: 'request-name' }, '昵称', el('small', {}, '选填')), nickname,
      el('label', { for: 'request-note' }, '求片备注', el('small', {}, '选填 · 最多 240 字')), note,
      el('p', { class: 'field-hint' }, '昵称和备注会公开显示，请勿填写联系方式。'), feedback,
      el('div', { class: 'form-actions' }, button('重新选片', { glyph: 'back', onClick: searchStep }), submit));
    panel.content.replaceChildren(titleObject(movie), form); panel.heading.focus();
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (submit.disabled) return; submit.disabled = true; submit.textContent = '正在提交…'; feedback.replaceChildren();
      try {
        const item = await api('/api/requests', { method: 'POST', body: { movieKey: movie.movieKey, nickname: nickname.value.trim(), note: note.value.trim() } });
        onCreated?.(); if (panel.open()) openDetail(item.id, { data: item, success: '求片已提交，可在求片列表中查看后续进度。' });
      } catch (err) {
        if (!panel.open()) return;
        feedback.replaceChildren(notice(err.message, 'error')); if (err.data?.requestId) feedback.append(button('查看已有求片', { onClick: () => openDetail(err.data.requestId) }));
      } finally { submit.disabled = false; submit.textContent = '确认提交'; }
    });
  }
  searchStep();
}
