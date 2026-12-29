// 白名单节点互链图谱（vis-network）。
(function () {
  const container = document.getElementById('graph-container');
  if (!container || !window.vis || !window.vis.Network) return;
  fetch('/graph.json', { cache: 'no-store' })
    .then((r) => {
      if (!r.ok) throw new Error('graph.json missing');
      return r.json();
    })
    .then((graph) => {
      const typeColors = {
        area: { background: '#4e79a7', border: '#2f557a' },
        project: { background: '#b07aa1', border: '#7d5270' },
        daily: { background: '#f28e2b', border: '#b0671a' },
        ref: { background: '#76b7b2', border: '#4f827d' },
      };
      const fallback = { background: '#8a8f98', border: '#666b73' };
      const nodes = new vis.DataSet(graph.nodes.map((n) => ({
        id: n.id,
        label: n.title,
        title: n.title,
        url: n.url,
        shape: 'dot',
        size: 11,
        color: typeColors[n.type] || fallback,
        font: { size: 12 },
      })));
      const edges = new vis.DataSet(graph.edges.map((e) => ({
        from: e.from,
        to: e.to,
        arrows: { to: { enabled: true, scaleFactor: 0.5 } },
        color: { color: '#a0a4aa', opacity: 0.55 },
      })));
      const network = new vis.Network(container, { nodes, edges }, {
        nodes: { borderWidth: 1 },
        edges: { smooth: { type: 'continuous' }, width: 1 },
        physics: {
          stabilization: { iterations: 180 },
          barnesHut: { gravitationalConstant: -9000, springLength: 130, springConstant: 0.04, damping: 0.3 },
        },
        interaction: { hover: true, dragNodes: true, zoomView: true, dragView: true },
      });
      network.on('click', (params) => {
        if (params.nodes.length === 1) {
          const id = params.nodes[0];
          const node = graph.nodes.find((n) => n.id === id);
          if (node) location.href = node.url;
        }
      });
    })
    .catch(() => {
      container.textContent = '图谱数据加载失败';
    });
})();
