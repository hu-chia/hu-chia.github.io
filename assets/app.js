// 阅读站交互：本地自动刷新、明暗主题、搜索面板、笔记过滤、阅读进度与目录、标题锚点。
(function () {
  'use strict';

  const root = document.documentElement;
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');

  // ---------- 本地预览：轮询 build-id 自动刷新 ----------
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname) && location.protocol.startsWith('http')) {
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

  // ---------- 明暗主题 ----------
  const themeButton = document.getElementById('theme-toggle');
  function syncThemeButton() {
    if (!themeButton) return;
    const dark = root.getAttribute('data-theme') === 'dark';
    themeButton.setAttribute('aria-label', dark ? '切换到浅色主题' : '切换到深色主题');
    themeButton.title = dark ? '切换到浅色主题' : '切换到深色主题';
  }
  syncThemeButton();
  if (themeButton) {
    themeButton.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      root.setAttribute('data-theme-pref', next);
      try { localStorage.setItem('wiki-theme', next); } catch {
        // localStorage 不可用时仅当前页面生效
      }
      syncThemeButton();
      renderMermaid();
    });
  }
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = (e) => {
      if (root.getAttribute('data-theme-pref') !== 'auto') return;
      root.setAttribute('data-theme', e.matches ? 'dark' : 'light');
      syncThemeButton();
      renderMermaid();
    };
    if (mq.addEventListener) mq.addEventListener('change', onScheme);
    else if (mq.addListener) mq.addListener(onScheme);
  }

  // 快捷键提示：mac 显示 ⌘K，其余显示 Ctrl K
  document.querySelectorAll('[data-kbd]').forEach((el) => {
    el.textContent = isMac ? '⌘K' : 'Ctrl K';
  });

  // ---------- 搜索面板 ----------
  const modal = document.getElementById('search-modal');
  const searchInput = document.getElementById('search-input');
  const resultsBox = document.getElementById('search-results');
  const searchTriggers = [document.getElementById('search-trigger'), ...document.querySelectorAll('[data-search-open]')].filter(Boolean);
  let lastFocus = null;
  let pagefindPromise = null;
  let pagefindFailed = false;
  let localIndexPromise = null;
  let localIndexFailed = false;

  async function getPagefind() {
    if (pagefindFailed) throw new Error('pagefind unavailable');
    if (!pagefindPromise) {
      pagefindPromise = import('/pagefind/pagefind.js')
        .then(async (pf) => {
          if (typeof pf.init === 'function') await pf.init();
          return pf;
        })
        .catch((err) => {
          pagefindFailed = true;
          throw err;
        });
    }
    return pagefindPromise;
  }

  async function searchWithPagefind(query) {
    const pf = await getPagefind();
    const search = await pf.search(query);
    const top = (search.results || []).slice(0, 10);
    const data = await Promise.all(top.map((r) => r.data().catch(() => null)));
    return data.filter(Boolean).map((d) => {
      const meta = d.meta || {};
      const bits = [meta.date, meta.type ? String(meta.type).toUpperCase() : ''].filter(Boolean);
      return {
        title: meta.title || d.url,
        url: d.url,
        excerpt: d.excerpt || '',
        html: true,
        meta: bits.join(' · '),
      };
    });
  }

  async function searchWithLocalIndex(query) {
    if (localIndexFailed) throw new Error('local index unavailable');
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
          tagsLower: (e.tags || []).join(' ').toLowerCase(),
          typeLower: String(e.type || '').toLowerCase(),
        })))
        .catch((err) => {
          localIndexFailed = true;
          throw err;
        });
    }
    const entries = await localIndexPromise;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    const matched = [];
    for (const e of entries) {
      const hay = e.titleLower + '\n' + e.tagsLower + '\n' + e.typeLower + '\n' + e.textLower;
      if (!terms.every((t) => hay.includes(t))) continue;
      const titleHit = terms.every((t) => e.titleLower.includes(t));
      const tagHit = !titleHit && terms.every((t) => (e.titleLower + ' ' + e.tagsLower).includes(t));
      matched.push({ e, titleHit, tagHit });
    }
    matched.sort((a, b) => {
      if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1;
      if (a.tagHit !== b.tagHit) return a.tagHit ? -1 : 1;
      return String(b.e.date || '').localeCompare(String(a.e.date || ''));
    });
    return matched.slice(0, 10).map(({ e }) => {
      const term = terms[0];
      const idx = e.textLower.indexOf(term);
      let excerpt = String(e.text || '');
      if (idx >= 0) {
        const start = Math.max(0, idx - 48);
        const end = Math.min(excerpt.length, idx + 128);
        excerpt = (start > 0 ? '…' : '') + excerpt.slice(start, end) + (end < excerpt.length ? '…' : '');
      } else {
        excerpt = excerpt.slice(0, 160);
      }
      const bits = [e.date, e.type ? String(e.type).toUpperCase() : ''].filter(Boolean);
      return { title: e.title, url: e.url, excerpt, html: false, meta: bits.join(' · ') };
    });
  }

  let searchSeq = 0;
  let searchTimer = null;
  let searchItems = [];
  let activeIndex = -1;

  function setOpen(open) {
    if (!modal) return;
    modal.hidden = !open;
    document.body.classList.toggle('modal-open', open);
    searchTriggers.forEach((el) => el.setAttribute('aria-expanded', open ? 'true' : 'false'));
  }
  function clearResults() {
    searchItems = [];
    activeIndex = -1;
    if (resultsBox) resultsBox.replaceChildren();
    if (searchInput) searchInput.removeAttribute('aria-activedescendant');
  }
  function showMessage(msg) {
    if (!resultsBox) return;
    resultsBox.replaceChildren();
    const div = document.createElement('div');
    div.className = 'search-message';
    div.textContent = msg;
    resultsBox.appendChild(div);
  }
  function updateActive(index) {
    if (!resultsBox) return;
    const nodes = [...resultsBox.querySelectorAll('.search-result')];
    if (nodes.length === 0) return;
    activeIndex = (index + nodes.length) % nodes.length;
    nodes.forEach((node, i) => {
      const selected = i === activeIndex;
      node.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (selected) {
        searchInput.setAttribute('aria-activedescendant', node.id);
        node.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  function renderResults(items) {
    if (!resultsBox) return;
    searchItems = items;
    activeIndex = items.length ? 0 : -1;
    resultsBox.replaceChildren();
    if (items.length === 0) {
      showMessage('没有找到匹配的笔记');
      searchInput.removeAttribute('aria-activedescendant');
      return;
    }
    items.forEach((d, i) => {
      const a = document.createElement('a');
      a.className = 'search-result';
      a.href = d.url;
      a.id = `search-result-${i}`;
      a.setAttribute('role', 'option');
      a.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      const title = document.createElement('span');
      title.className = 'sr-title';
      title.textContent = d.title;
      const excerpt = document.createElement('span');
      excerpt.className = 'sr-excerpt';
      if (d.html) excerpt.innerHTML = d.excerpt;
      else excerpt.textContent = d.excerpt;
      a.appendChild(title);
      if (d.meta) {
        const meta = document.createElement('span');
        meta.className = 'sr-meta';
        meta.textContent = d.meta;
        a.appendChild(meta);
      }
      a.appendChild(excerpt);
      a.addEventListener('mouseenter', () => updateActive(i));
      resultsBox.appendChild(a);
    });
    searchInput.setAttribute('aria-activedescendant', 'search-result-0');
  }

  async function runSearch(q) {
    const mySeq = ++searchSeq;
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
        if (mySeq === searchSeq) {
          searchItems = [];
          showMessage('搜索索引尚未构建');
        }
        return;
      }
    }
    if (mySeq !== searchSeq) return;
    renderResults(items);
  }

  function openSearch() {
    if (!modal) return;
    lastFocus = document.activeElement;
    setOpen(true);
    if (searchInput) {
      searchInput.focus();
      searchInput.select();
    }
  }
  function closeSearch() {
    if (!modal || modal.hidden) return;
    setOpen(false);
    if (lastFocus && typeof lastFocus.focus === 'function') {
      try { lastFocus.focus(); } catch { /* ignore */ }
    }
  }
  if (modal) {
    searchTriggers.forEach((el) => el.addEventListener('click', (e) => {
      e.preventDefault();
      openSearch();
    }));
    modal.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-search-close]')) closeSearch();
    });
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => runSearch(searchInput.value), 140);
      });
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (searchItems.length) updateActive(activeIndex + 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (searchItems.length) updateActive(activeIndex - 1);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const target = searchItems[activeIndex] || searchItems[0];
          if (target) location.href = target.url;
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeSearch();
        } else if (e.key === 'Tab') {
          // 简单的焦点圈：dialog 内只有输入框与结果链接
          const focusables = [...modal.querySelectorAll('a[href], button, input')].filter((el) => !el.hidden && el.offsetParent !== null);
          if (focusables.length) {
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
          }
        }
      });
    }
    document.addEventListener('keydown', (e) => {
      const target = e.target;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (modal.hidden) openSearch(); else closeSearch();
      } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        openSearch();
      } else if (e.key === 'Escape' && !modal.hidden) {
        e.preventDefault();
        closeSearch();
      }
    });
  }

  // ---------- 笔记索引过滤 ----------
  const notesFilter = document.getElementById('notes-filter');
  const notesCount = document.getElementById('notes-count');
  const notesEmpty = document.getElementById('notes-empty');
  if (notesFilter) {
    const rows = [...document.querySelectorAll('#notes-groups li[data-title]')];
    const groups = [...document.querySelectorAll('#notes-groups [data-group]')];
    const total = rows.length;
    const applyFilter = () => {
      const tokens = notesFilter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      let visible = 0;
      for (const row of rows) {
        const hay = `${row.dataset.title || ''} ${row.dataset.tags || ''} ${row.dataset.type || ''}`;
        const hit = tokens.every((t) => hay.includes(t));
        row.hidden = !hit;
        if (hit) visible += 1;
      }
      for (const group of groups) {
        const any = [...group.querySelectorAll('li[data-title]')].some((li) => !li.hidden);
        group.hidden = !any;
      }
      if (notesEmpty) notesEmpty.hidden = visible !== 0;
      if (notesCount) notesCount.textContent = tokens.length ? `${visible} / ${total} 篇` : `${total} 篇`;
    };
    notesFilter.addEventListener('input', applyFilter);
    applyFilter();
  }

  // ---------- 阅读进度 / 目录高亮 / 标题锚点 ----------
  const progressBar = document.getElementById('progress-bar');
  const article = document.querySelector('article.note');
  const header = document.querySelector('.site-header');

  if (article) {
    article.querySelectorAll('h2[id], h3[id], h4[id]').forEach((heading) => {
      const id = heading.id;
      const anchor = document.createElement('a');
      anchor.className = 'heading-anchor';
      anchor.href = `#${encodeURIComponent(id)}`;
      anchor.setAttribute('aria-label', '链接到此节');
      anchor.textContent = '#';
      heading.appendChild(anchor);
    });
  }

  const tocLinks = [...document.querySelectorAll('.toc a[href^="#"]')];
  const tocByHeading = new Map();
  for (const link of tocLinks) {
    let id;
    try { id = decodeURIComponent(link.getAttribute('href').slice(1)); } catch { continue; }
    const heading = document.getElementById(id);
    if (!heading) continue;
    if (!tocByHeading.has(id)) tocByHeading.set(id, []);
    tocByHeading.get(id).push(link);
  }
  const tocHeadings = [...tocByHeading.keys()].map((id) => document.getElementById(id)).filter(Boolean);
  let activeTocId = null;

  let rafPending = false;
  function updateReadingChrome() {
    rafPending = false;
    if (progressBar) {
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      const y = window.scrollY || doc.scrollTop || 0;
      const ratio = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
      progressBar.style.transform = `scaleX(${ratio})`;
    }
    if (tocHeadings.length) {
      const offset = (header ? header.getBoundingClientRect().height : 0) + 80;
      let currentId = tocHeadings[0].id;
      for (const heading of tocHeadings) {
        if (heading.getBoundingClientRect().top <= offset) currentId = heading.id;
        else break;
      }
      if (currentId !== activeTocId) {
        activeTocId = currentId;
        for (const [id, links] of tocByHeading) {
          for (const link of links) link.classList.toggle('active', id === currentId);
        }
      }
    }
  }
  function scheduleUpdate() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(updateReadingChrome);
  }
  if (progressBar || tocHeadings.length) {
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    scheduleUpdate();
  }

  // ---------- Mermaid：仅含图页面由 render-site 注入 /assets/vendor/mermaid.min.js ----------
  // 显式 run（不用 startOnLoad）：主题跟随 <html data-theme>，切换时用 data-src 保存的源码重绘；
  // 解析失败时 suppressErrorRendering 让元素保留原始源码，作为可读回退。
  function mermaidThemeVariables() {
    const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
    const surface = css('--surface') || css('--bg');
    const line = css('--line') || '#d0d5dd';
    const muted = css('--muted') || '#667085';
    const codeBg = css('--code-bg') || '#f5f5f4';
    const text = css('--text');
    return {
      fontFamily: getComputedStyle(document.body).fontFamily || 'sans-serif',
      background: css('--bg'),
      mainBkg: surface, nodeBorder: line, clusterBkg: surface, clusterBorder: line,
      primaryColor: surface, primaryTextColor: text, primaryBorderColor: line,
      secondaryColor: codeBg, secondaryTextColor: text, secondaryBorderColor: line,
      tertiaryColor: codeBg, tertiaryTextColor: text, tertiaryBorderColor: line,
      lineColor: muted, textColor: text, edgeLabelBackground: css('--bg'),
      noteBkgColor: codeBg, noteTextColor: text, noteBorderColor: line,
      actorBkg: surface, actorBorder: line, actorTextColor: text, actorLineColor: muted,
      signalColor: text, signalTextColor: text,
      labelBoxBkgColor: codeBg, labelBoxBorderColor: line, labelTextColor: text,
    };
  }
  async function renderMermaid() {
    const nodes = [...document.querySelectorAll('.note-body pre.mermaid')];
    if (!nodes.length || typeof window.mermaid === 'undefined') return;
    closeMermaidLightbox();
    window.mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      theme: 'base', themeVariables: mermaidThemeVariables(),
    });
    for (const node of nodes) {
      // Pandoc 输出的是 <pre class="mermaid"><code>…</code></pre>，mermaid 读 innerHTML 会把 <code>
      // 当进图源；首次渲染前保存纯文本源码，每次运行都用它重置元素（也用于主题切换重绘）。
      if (node.dataset.src === undefined) node.dataset.src = node.textContent;
      node.textContent = node.dataset.src;
      node.removeAttribute('data-processed');
      delete node.dataset.zoomReady;
    }
    try { await window.mermaid.run({ nodes }); } catch { /* 单图失败保留源码 */ }
    decorateMermaid();
  }
  window.addEventListener('load', renderMermaid);

  // ---------- Mermaid 放大浏览 ----------
  // 渲染后给每张图加「放大」按钮与键盘入口；打开后克隆 svg 进全屏查看器：
  // 适应窗口起始，滚轮以指针为中心缩放，拖拽平移，Esc / 背景 / 按钮关闭。
  const zoomState = { scale: 1, x: 0, y: 0, w: 0, h: 0, trigger: null };
  let mermaidModal = null;
  function ensureMermaidModal() {
    if (mermaidModal) return mermaidModal;
    mermaidModal = document.createElement('div');
    mermaidModal.className = 'mermaid-modal';
    mermaidModal.id = 'mermaid-modal';
    mermaidModal.hidden = true;
    mermaidModal.innerHTML = `
      <div class="mermaid-backdrop" data-mermaid-close></div>
      <div class="mermaid-stage" role="dialog" aria-modal="true" aria-label="图放大查看">
        <div class="mermaid-toolbar">
          <button type="button" class="btn" data-zoom="out" aria-label="缩小">－</button>
          <span class="mermaid-scale" aria-live="polite">100%</span>
          <button type="button" class="btn" data-zoom="in" aria-label="放大">＋</button>
          <button type="button" class="btn" data-zoom="reset">适应窗口</button>
          <span class="mermaid-hint">滚轮缩放 · 拖拽平移 · Esc 关闭</span>
        </div>
        <div class="mermaid-viewport"><div class="mermaid-canvas"></div></div>
      </div>`;
    document.body.appendChild(mermaidModal);
    const viewport = mermaidModal.querySelector('.mermaid-viewport');
    const center = () => { const r = viewport.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
    mermaidModal.addEventListener('click', (e) => {
      if (e.target.closest('[data-mermaid-close]')) { closeMermaidLightbox(); return; }
      const b = e.target.closest('[data-zoom]');
      if (!b) return;
      if (b.dataset.zoom === 'reset') zoomToFit();
      else { const [cx, cy] = center(); zoomAt(b.dataset.zoom === 'in' ? 1.25 : 0.8, cx, cy); }
    });
    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = viewport.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    let drag = null;
    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, ox: zoomState.x, oy: zoomState.y, id: e.pointerId };
      viewport.setPointerCapture(e.pointerId);
      viewport.classList.add('is-dragging');
    });
    viewport.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      zoomState.x = drag.ox + (e.clientX - drag.x);
      zoomState.y = drag.oy + (e.clientY - drag.y);
      applyZoom();
    });
    const endDrag = (e) => {
      if (drag && e.pointerId === drag.id) { drag = null; viewport.classList.remove('is-dragging'); }
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
    document.addEventListener('keydown', (e) => {
      if (mermaidModal.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeMermaidLightbox(); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); const [cx, cy] = center(); zoomAt(1.25, cx, cy); }
      else if (e.key === '-') { e.preventDefault(); const [cx, cy] = center(); zoomAt(0.8, cx, cy); }
      else if (e.key === 'Tab') {
        // 焦点圈：查看器内只有工具栏按钮
        const focusables = [...mermaidModal.querySelectorAll('button')];
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    window.addEventListener('resize', () => { if (!mermaidModal.hidden) zoomToFit(); });
    return mermaidModal;
  }
  function applyZoom() {
    const canvas = mermaidModal.querySelector('.mermaid-canvas');
    canvas.style.transform = `translate(${zoomState.x}px, ${zoomState.y}px) scale(${zoomState.scale})`;
    mermaidModal.querySelector('.mermaid-scale').textContent = `${Math.round(zoomState.scale * 100)}%`;
  }
  function zoomToFit() {
    const r = mermaidModal.querySelector('.mermaid-viewport').getBoundingClientRect();
    const s = Math.max(0.05, Math.min((r.width - 48) / zoomState.w, (r.height - 48) / zoomState.h, 1));
    zoomState.scale = s;
    zoomState.x = (r.width - zoomState.w * s) / 2;
    zoomState.y = (r.height - zoomState.h * s) / 2;
    applyZoom();
  }
  function zoomAt(factor, cx, cy) {
    const next = Math.min(8, Math.max(0.05, zoomState.scale * factor));
    const k = next / zoomState.scale;
    zoomState.x = cx - (cx - zoomState.x) * k;
    zoomState.y = cy - (cy - zoomState.y) * k;
    zoomState.scale = next;
    applyZoom();
  }
  function openMermaidLightbox(svg, trigger) {
    const modal = ensureMermaidModal();
    const clone = svg.cloneNode(true);
    const vb = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
    zoomState.w = vb[2] || svg.getBoundingClientRect().width;
    zoomState.h = vb[3] || svg.getBoundingClientRect().height;
    clone.removeAttribute('width');
    clone.removeAttribute('height');
    // 保留内联 style：mermaid 把配色变量（--_mb 等）写在那里，删掉会退成黑块
    clone.style.width = `${zoomState.w}px`;
    clone.style.height = `${zoomState.h}px`;
    clone.style.maxWidth = 'none';
    modal.querySelector('.mermaid-canvas').replaceChildren(clone);
    zoomState.trigger = trigger;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    zoomToFit();
    modal.querySelector('[data-zoom="reset"]').focus();
  }
  function closeMermaidLightbox() {
    if (!mermaidModal || mermaidModal.hidden) return;
    mermaidModal.hidden = true;
    document.body.classList.remove('modal-open');
    if (zoomState.trigger && typeof zoomState.trigger.focus === 'function') zoomState.trigger.focus();
  }
  function decorateMermaid() {
    for (const pre of document.querySelectorAll('.note-body pre.mermaid')) {
      if (!pre.querySelector('svg') || pre.dataset.zoomReady === '1') continue;
      pre.dataset.zoomReady = '1';
      pre.tabIndex = 0;
      pre.setAttribute('role', 'button');
      pre.setAttribute('aria-label', '放大查看此图');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mermaid-zoom';
      button.textContent = '放大';
      button.setAttribute('aria-label', '放大查看此图');
      pre.appendChild(button);
      button.addEventListener('click', (e) => { e.stopPropagation(); openMermaidLightbox(pre.querySelector('svg'), button); });
      pre.addEventListener('click', (e) => {
        if (e.target.closest('.mermaid-zoom')) return;
        openMermaidLightbox(pre.querySelector('svg'), pre);
      });
      pre.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMermaidLightbox(pre.querySelector('svg'), pre); }
      });
    }
  }
})();
