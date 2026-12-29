// 知识图谱：vis-network 渲染 + 类型筛选 / 节点搜索 / 邻居高亮 / 详情面板。
(function () {
  'use strict';
  const container = document.getElementById('graph-container');
  if (!container) return;
  const panel = document.getElementById('graph-panel');
  const searchInput = document.getElementById('graph-search');
  const searchList = document.getElementById('graph-search-list');
  const resetButton = document.getElementById('graph-reset');
  const typeInputs = [...document.querySelectorAll('.graph-types input[type="checkbox"]')];

  if (!window.vis || !window.vis.Network) {
    container.textContent = '图谱组件加载失败';
    return;
  }

  const TYPES = ['area', 'project', 'daily', 'ref', 'other'];
  const TYPE_LABELS = { area: 'Area', project: 'Project', daily: 'Daily', ref: 'Ref', other: 'Note' };
  const typeOf = (n) => (TYPES.includes(n.type) ? n.type : 'other');
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function hexToRgba(color, alpha) {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color || '');
    if (!hex) return color;
    let h = hex[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const num = parseInt(h, 16);
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
  }
  function readPalette() {
    return {
      text: cssVar('--text') || '#111111',
      muted: cssVar('--muted') || '#667085',
      bg: cssVar('--bg') || '#ffffff',
      surface: cssVar('--surface') || '#f7f7f5',
      line: cssVar('--line') || '#e5e7eb',
      edge: cssVar('--graph-edge') || '#a0a4aa',
      types: {
        area: cssVar('--graph-area') || '#2f6fba',
        project: cssVar('--graph-project') || '#7a4fb5',
        daily: cssVar('--graph-daily') || '#c98a1b',
        ref: cssVar('--graph-ref') || '#2e9a7a',
        other: cssVar('--graph-other') || '#8a8f98',
      },
    };
  }
  let palette = readPalette();

  fetch('/graph.json', { cache: 'no-store' })
    .then((r) => {
      if (!r.ok) throw new Error('graph.json missing');
      return r.json();
    })
    .then((graph) => {
      const nodes = graph.nodes || [];
      const edges = graph.edges || [];
      const backlinks = graph.backlinks || {};
      const nodeById = new Map(nodes.map((n) => [n.id, n]));
      const adjacency = new Map(nodes.map((n) => [n.id, new Set()]));
      const degree = new Map(nodes.map((n) => [n.id, 0]));
      for (const e of edges) {
        if (!nodeById.has(e.from) || !nodeById.has(e.to)) continue;
        adjacency.get(e.from).add(e.to);
        adjacency.get(e.to).add(e.from);
        degree.set(e.from, (degree.get(e.from) || 0) + 1);
        degree.set(e.to, (degree.get(e.to) || 0) + 1);
      }
      // 本地全量 1171 节点只给 top hubs 默认标签，避免文字糊成一团；选中/邻居始终显示。
      const sortedDegrees = [...degree.values()].sort((a, b) => b - a);
      const labelCutoff = nodes.length > 200 ? (sortedDegrees[19] || 1) : 0;

      const state = {
        selected: null,
        activeTypes: new Set(TYPES),
        searchActive: -1,
        searchMatches: [],
      };

      function isVisibleNode(n) {
        return state.activeTypes.has(typeOf(n));
      }
      function highlightSet() {
        if (!state.selected) return null;
        const set = new Set([state.selected]);
        const neighbors = adjacency.get(state.selected);
        if (neighbors) for (const id of neighbors) set.add(id);
        return set;
      }

      const visNodes = new vis.DataSet(nodes.map((n) => ({
        id: n.id,
        label: '',
        title: `${n.title}\n${TYPE_LABELS[typeOf(n)]} · ${n.date || ''}`,
        shape: 'dot',
        size: 7,
        borderWidth: 1.5,
        color: { background: palette.types[typeOf(n)], border: palette.types[typeOf(n)] },
        font: { color: palette.text, size: 12, face: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif' },
        hidden: false,
      })));
      const visEdges = new vis.DataSet(edges.map((e, i) => ({
        id: `e${i}`,
        from: e.from,
        to: e.to,
        arrows: { to: { enabled: true, scaleFactor: 0.35 } },
        width: 1,
        color: { color: hexToRgba(palette.edge, 0.5) },
        hidden: false,
      })));

      container.replaceChildren();
      const network = new vis.Network(container, { nodes: visNodes, edges: visEdges }, {
        nodes: { chosen: false, shape: 'dot', borderWidthSelected: 3 },
        edges: { smooth: { enabled: false }, selectionWidth: 1 },
        interaction: {
          hover: true, dragNodes: true, dragView: true, zoomView: true,
          hoverConnectedEdges: false, tooltipDelay: 180, hideEdgesOnDrag: true,
        },
        physics: {
          enabled: true,
          stabilization: { enabled: true, iterations: nodes.length > 200 ? 110 : 160, updateInterval: 40, fit: true },
          barnesHut: { gravitationalConstant: -9000, springLength: 130, springConstant: 0.04, damping: 0.3 },
        },
      });

      let physicsStopped = false;
      function stopPhysics() {
        if (physicsStopped) return;
        physicsStopped = true;
        network.setOptions({ physics: { enabled: false } });
      }
      network.once('stabilizationIterationsDone', stopPhysics);
      network.once('stabilized', stopPhysics);

      function refreshGraph() {
        const highlight = highlightSet();
        const paletteNow = palette;
        const nodeUpdates = [];
        for (const n of nodes) {
          const hidden = !isVisibleNode(n);
          const dim = !!highlight && !highlight.has(n.id);
          const type = typeOf(n);
          const base = paletteNow.types[type];
          const label = state.selected && highlight && highlight.has(n.id)
            ? n.title
            : (!state.selected && (degree.get(n.id) || 0) >= labelCutoff ? n.title : '');
          const bg = dim ? hexToRgba(base, 0.16) : base;
          const border = state.selected === n.id ? paletteNow.text : bg;
          nodeUpdates.push({
            id: n.id,
            label,
            hidden,
            size: state.selected === n.id ? 11 : (7 + Math.min(9, Math.sqrt(degree.get(n.id) || 0))),
            borderWidth: state.selected === n.id ? 3 : 1.5,
            color: {
              background: bg,
              border,
              highlight: { background: bg, border: paletteNow.text },
              hover: { background: dim ? hexToRgba(base, 0.35) : base, border: paletteNow.text },
            },
            font: { color: dim ? hexToRgba(paletteNow.text, 0.28) : paletteNow.text, size: 12, face: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif' },
          });
        }
        const edgeUpdates = edges.map((e, i) => {
          const a = nodeById.get(e.from);
          const b = nodeById.get(e.to);
          const hidden = !a || !b || !isVisibleNode(a) || !isVisibleNode(b);
          const touched = !!highlight && (e.from === state.selected || e.to === state.selected);
          const bothHighlighted = !!highlight && highlight.has(e.from) && highlight.has(e.to);
          const active = highlight ? touched || bothHighlighted : true;
          const alpha = highlight ? (active ? 0.7 : 0.1) : 0.5;
          return { id: `e${i}`, hidden, color: { color: hexToRgba(paletteNow.edge, alpha) } };
        });
        visNodes.update(nodeUpdates);
        visEdges.update(edgeUpdates);
      }

      function renderPanel() {
        if (!panel) return;
        panel.replaceChildren();
        if (!state.selected) {
          panel.appendChild(el('p', 'panel-empty', '点击节点查看详情；双击节点打开笔记。'));
          return;
        }
        const n = nodeById.get(state.selected);
        if (!n) return;
        const type = typeOf(n);
        const typeRow = el('p', 'panel-type');
        const dot = el('span', `legend-dot legend-${type}`);
        dot.setAttribute('aria-hidden', 'true');
        typeRow.appendChild(dot);
        typeRow.appendChild(document.createTextNode(TYPE_LABELS[type].toUpperCase()));
        panel.appendChild(typeRow);

        const title = el('h2', 'panel-title');
        const link = el('a', '', n.title);
        link.href = n.url;
        title.appendChild(link);
        panel.appendChild(title);

        const dl = el('dl', 'panel-row');
        const addRow = (label, valueNode) => {
          const row = document.createElement('div');
          row.className = 'panel-row';
          const dt = el('dt', '', label);
          const dd = el('dd');
          if (typeof valueNode === 'string') dd.textContent = valueNode;
          else dd.appendChild(valueNode);
          row.appendChild(dt); row.appendChild(dd);
          panel.appendChild(row);
        };
        addRow('类型', TYPE_LABELS[type]);
        addRow('日期', n.date || '—');
        addRow('标签', n.tags && n.tags.length ? n.tags.map((t) => `#${t}`).join(' ') : '—');
        const bl = backlinks[n.id] || [];
        addRow('反链', `${bl.length} 条`);
        panel.appendChild(dl);

        const actions = el('div', 'panel-actions');
        const open = el('a', 'btn btn-primary', '打开笔记');
        open.href = n.url;
        const clear = el('button', 'btn', '清除选中');
        clear.type = 'button';
        clear.addEventListener('click', () => {
          state.selected = null;
          refreshGraph();
          renderPanel();
        });
        actions.appendChild(open);
        actions.appendChild(clear);
        panel.appendChild(actions);
      }

      function clearSelection() {
        if (!state.selected) return;
        state.selected = null;
        refreshGraph();
        renderPanel();
      }
      function selectNode(id, { focus = false } = {}) {
        const n = nodeById.get(id);
        if (!n) return;
        if (!isVisibleNode(n)) {
          const type = typeOf(n);
          state.activeTypes.add(type);
          const input = typeInputs.find((el) => el.value === type);
          if (input) input.checked = true;
        }
        state.selected = id;
        refreshGraph();
        renderPanel();
        if (focus) {
          network.focus(id, { scale: 1.35, animation: { duration: 320, easingFunction: 'easeInOutQuad' } });
          network.selectNodes([id]);
        }
      }

      network.on('click', (params) => {
        if (params.nodes && params.nodes.length === 1) selectNode(params.nodes[0]);
        else clearSelection();
      });
      network.on('doubleClick', (params) => {
        if (params.nodes && params.nodes.length === 1) {
          const n = nodeById.get(params.nodes[0]);
          if (n) location.href = n.url;
        }
      });

      typeInputs.forEach((input) => {
        input.addEventListener('change', () => {
          if (input.checked) state.activeTypes.add(input.value);
          else state.activeTypes.delete(input.value);
          if (state.selected) {
            const n = nodeById.get(state.selected);
            if (n && !isVisibleNode(n)) state.selected = null;
          }
          refreshGraph();
          renderPanel();
        });
      });

      function hideSearchList() {
        if (searchList) searchList.hidden = true;
        state.searchMatches = [];
        state.searchActive = -1;
        if (searchInput) searchInput.removeAttribute('aria-activedescendant');
      }
      function renderSearchList(matches) {
        if (!searchList) return;
        state.searchMatches = matches;
        state.searchActive = matches.length ? 0 : -1;
        searchList.replaceChildren();
        if (matches.length === 0) {
          searchList.hidden = true;
          return;
        }
        matches.forEach((n, i) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.id = `graph-result-${i}`;
          btn.setAttribute('role', 'option');
          btn.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
          btn.textContent = n.title;
          const meta = el('span', 'gs-meta', `${TYPE_LABELS[typeOf(n)]} · ${n.date || ''}`);
          btn.appendChild(meta);
          btn.addEventListener('click', () => {
            selectNode(n.id, { focus: true });
            hideSearchList();
            if (searchInput) searchInput.blur();
          });
          searchList.appendChild(btn);
        });
        searchList.hidden = false;
        if (searchInput) searchInput.setAttribute('aria-activedescendant', 'graph-result-0');
      }
      function updateSearchActive(index) {
        if (!searchList || state.searchMatches.length === 0) return;
        const buttons = [...searchList.querySelectorAll('button')];
        state.searchActive = (index + buttons.length) % buttons.length;
        buttons.forEach((btn, i) => btn.setAttribute('aria-selected', i === state.searchActive ? 'true' : 'false'));
        const active = buttons[state.searchActive];
        if (active) {
          searchInput.setAttribute('aria-activedescendant', active.id);
          active.scrollIntoView({ block: 'nearest' });
        }
      }
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          const q = searchInput.value.trim().toLowerCase();
          if (!q) { hideSearchList(); return; }
          const matches = nodes.filter((n) => {
            const hay = `${n.title} ${(n.tags || []).join(' ')}`.toLowerCase();
            return hay.includes(q);
          }).sort((a, b) => {
            const at = a.title.toLowerCase().startsWith(q) ? 0 : 1;
            const bt = b.title.toLowerCase().startsWith(q) ? 0 : 1;
            return at - bt || a.title.localeCompare(b.title, 'zh-Hans-CN');
          }).slice(0, 8);
          renderSearchList(matches);
        });
        searchInput.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            updateSearchActive(state.searchActive + 1);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            updateSearchActive(state.searchActive - 1);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const n = state.searchMatches[state.searchActive] || state.searchMatches[0];
            if (n) {
              selectNode(n.id, { focus: true });
              hideSearchList();
            }
          } else if (e.key === 'Escape') {
            hideSearchList();
            searchInput.blur();
          }
        });
        searchInput.addEventListener('blur', () => {
          setTimeout(hideSearchList, 120);
        });
      }
      if (resetButton) {
        resetButton.addEventListener('click', () => {
          state.activeTypes = new Set(TYPES);
          typeInputs.forEach((input) => { input.checked = true; });
          state.selected = null;
          if (searchInput) searchInput.value = '';
          hideSearchList();
          refreshGraph();
          renderPanel();
          network.fit({ animation: { duration: 280, easingFunction: 'easeInOutQuad' } });
        });
      }

      // 主题切换时同步图谱配色（CSS token → canvas）
      const themeObserver = new MutationObserver(() => {
        palette = readPalette();
        refreshGraph();
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

      refreshGraph();
      renderPanel();
    })
    .catch(() => {
      container.textContent = '图谱数据加载失败';
    });
})();
