// 只读站点交互：本地预览自动刷新 + 搜索（公共站 Pagefind；本地全量预览用轻量索引）。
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
  let localIndexPromise = null;

  async function searchWithPagefind(query) {
    if (!pagefindPromise) {
      pagefindPromise = import('/pagefind/pagefind.js').then(async (pf) => {
        if (typeof pf.init === 'function') await pf.init();
        return pf;
      });
    }
    const pf = await pagefindPromise;
    const search = await pf.search(query);
    const top = (search.results || []).slice(0, 8);
    const data = await Promise.all(top.map((r) => r.data().catch(() => null)));
    return data.filter(Boolean).map((d) => ({
      title: (d.meta && d.meta.title) || d.url,
      url: d.url,
      excerpt: d.excerpt || '',
      html: true,
    }));
  }

  async function searchWithLocalIndex(query) {
    if (!localIndexPromise) {
      localIndexPromise = fetch('/search-index.json', { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw new Error('search-index missing');
          return r.json();
        })
        .then((j) => (j.entries || []).map((e) => ({
          ...e,
          titleLower: String(e.title || '').toLowerCase(),
          textLower: String(e.text || '').toLowerCase(),
        })));
    }
    const entries = await localIndexPromise;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    const matched = [];
    for (const e of entries) {
      const hay = e.titleLower + '\n' + e.textLower;
      if (!terms.every((t) => hay.includes(t))) continue;
      const titleHit = terms.every((t) => e.titleLower.includes(t));
      matched.push({ e, titleHit });
    }
    matched.sort((a, b) => {
      if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1;
      return (b.e.date || '').localeCompare(a.e.date || '');
    });
    return matched.slice(0, 8).map(({ e }) => {
      const term = terms[0];
      const idx = e.textLower.indexOf(term);
      let excerpt = e.text || '';
      if (idx >= 0) {
        const start = Math.max(0, idx - 50);
        const end = Math.min(excerpt.length, idx + 130);
        excerpt = (start > 0 ? '…' : '') + excerpt.slice(start, end) + (end < excerpt.length ? '…' : '');
      } else {
        excerpt = excerpt.slice(0, 160);
      }
      return { title: e.title, url: e.url, excerpt, html: false };
    });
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
  function showMessage(msg) {
    resultsBox.replaceChildren();
    const div = document.createElement('div');
    div.className = 'search-empty';
    div.textContent = msg;
    resultsBox.appendChild(div);
    setOpen(true);
  }
  function renderResults(items) {
    resultsBox.replaceChildren();
    if (items.length === 0) {
      showMessage('没有结果');
      return;
    }
    for (const d of items) {
      const a = document.createElement('a');
      a.className = 'search-result';
      a.href = d.url;
      const title = document.createElement('span');
      title.className = 'sr-title';
      title.textContent = d.title;
      const excerpt = document.createElement('span');
      excerpt.className = 'sr-excerpt';
      if (d.html) excerpt.innerHTML = d.excerpt;
      else excerpt.textContent = d.excerpt;
      a.appendChild(title);
      a.appendChild(excerpt);
      resultsBox.appendChild(a);
    }
    setOpen(true);
  }

  async function runSearch(q) {
    const mySeq = ++seq;
    const query = q.trim();
    if (!query) {
      clearResults();
      return;
    }
    let items;
    try {
      items = await searchWithPagefind(query);
    } catch {
      try {
        items = await searchWithLocalIndex(query);
      } catch {
        if (mySeq === seq) showMessage('搜索索引尚未构建');
        return;
      }
    }
    if (mySeq !== seq) return;
    renderResults(items);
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
