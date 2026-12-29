// 只读站点交互：本地预览自动刷新 + Pagefind 搜索。
(function () {
  const isLocalPreview = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  if (isLocalPreview && location.protocol.startsWith('http')) {
    let currentId = null;
    async function fetchBuildId() {
      try {
        const r = await fetch('/build-id.json?t=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) return null;
        const j = await r.json();
        return j && j.id ? j.id : null;
      } catch {
        return null;
      }
    }
    (async () => {
      currentId = await fetchBuildId();
      setInterval(async () => {
        const id = await fetchBuildId();
        if (!id) return;
        if (currentId && id !== currentId) location.reload();
        else if (!currentId) currentId = id;
      }, 1200);
    })();
  }

  const input = document.getElementById('search-input');
  const resultsBox = document.getElementById('search-results');
  if (!input || !resultsBox) return;
  let pagefindPromise = null;
  async function getPagefind() {
    if (!pagefindPromise) {
      pagefindPromise = import('/pagefind/pagefind.js').then(async (pf) => {
        if (typeof pf.init === 'function') await pf.init();
        return pf;
      });
    }
    return pagefindPromise;
  }
  let seq = 0;
  let timer = null;
  function setOpen(open) {
    resultsBox.hidden = !open;
  }
  function clearResults() {
    resultsBox.replaceChildren();
    setOpen(false);
  }
  async function runSearch(q) {
    const mySeq = ++seq;
    const query = q.trim();
    if (!query) {
      clearResults();
      return;
    }
    let pf;
    try {
      pf = await getPagefind();
    } catch {
      resultsBox.textContent = '搜索索引尚未构建';
      setOpen(true);
      return;
    }
    let search;
    try {
      search = await pf.search(query);
    } catch {
      return;
    }
    if (mySeq !== seq) return;
    const top = (search.results || []).slice(0, 8);
    const data = await Promise.all(top.map((r) => r.data().catch(() => null)));
    if (mySeq !== seq) return;
    resultsBox.replaceChildren();
    const valid = data.filter(Boolean);
    if (valid.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = '没有结果';
      resultsBox.appendChild(empty);
      setOpen(true);
      return;
    }
    for (const d of valid) {
      const a = document.createElement('a');
      a.className = 'search-result';
      a.href = d.url;
      const title = document.createElement('span');
      title.className = 'sr-title';
      title.textContent = (d.meta && d.meta.title) || d.url;
      const excerpt = document.createElement('span');
      excerpt.className = 'sr-excerpt';
      excerpt.innerHTML = d.excerpt || '';
      a.appendChild(title);
      a.appendChild(excerpt);
      resultsBox.appendChild(a);
    }
    setOpen(true);
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => runSearch(input.value), 160);
  });
  input.addEventListener('focus', () => {
    if (input.value.trim()) runSearch(input.value);
  });
  document.addEventListener('click', (e) => {
    if (!resultsBox.contains(e.target) && e.target !== input) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setOpen(false);
      input.blur();
    } else if (e.key === '/' && document.activeElement !== input && !document.activeElement?.matches?.('input,textarea')) {
      e.preventDefault();
      input.focus();
    }
  });
})();
