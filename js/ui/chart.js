/* 演化 · 曲线模块（高度固定 268px）
 * 侧栏固定最近 50 天、历史大图默认固定 100 天；历史不足时保留右侧空白。
 * Y 轴按可见区间的峰值自动取整；点击小图由 chart-history.js 打开可拖动的大图。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;

  const COL = {
    plants: '#4d8a4d',
    herb: '#c58b2f',
    carn: '#b44a46',
    omni: '#8357b8',
    corpses: '#7d7568'
  };
  const SERIES = [
    { key: 'plants', name: '植物', color: COL.plants },
    { key: 'herb', name: '偏草食', color: COL.herb },
    { key: 'carn', name: '偏肉食', color: COL.carn },
    { key: 'omni', name: '偏杂食', color: COL.omni },
    { key: 'corpses', name: '尸体', color: COL.corpses }
  ];
  /* 曲线下方的默认汇总：食性大类，而不是具体物种。
   * 只有切到“分物种”模式时，列表才展开成 S1、S2… */
  const CATS = [
    { key: 'carn', name: '偏肉食', color: COL.carn },
    { key: 'herb', name: '偏草食', color: COL.herb },
    { key: 'omni', name: '偏杂食', color: COL.omni },
    { key: 'plants', name: '植物', color: COL.plants }
  ];

  function fitCanvas(cv) {
    const dpr = window.devicePixelRatio || 1;
    const rect = cv.getBoundingClientRect();
    const w = Math.max(60, Math.round(rect.width));
    const h = Math.max(40, Math.round(rect.height));
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function niceMax(v) {
    if (!(v > 0)) return 1;
    const exp = Math.floor(Math.log10(v));
    const base = Math.pow(10, exp);
    const f = v / base;
    const n = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return n * base;
  }

  function fmtAxis(v) {
    if (v >= 10000) return Math.round(v / 1000) + 'k';
    if (v >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
    return String(Math.round(v));
  }

  function polyline(ctx, pts, color, width) {
    if (!pts.length) return;
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width || 1.2;
    if (pts.length === 1) {
      /* 只有一天时画一个点，避免历史不足两天时看起来像没有数据。 */
      ctx.arc(pts[0].x, pts[0].y, Math.max(1.6, (width || 1.2)), 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }

  function windowRange(state) {
    const hist = state.world.history;
    const n = Math.min(hist.length, C.CHART_WINDOW_DAYS);
    return { start: hist.length - n, end: hist.length };
  }

  /* 共用绘图：小图和大图都走这里，保证刻度/取整规则一致 */
  function plot(state, ctx, W, H, start, end, mode, opts) {
    opts = opts || {};
    const hist = state.world.history;
    if (!hist.length) return null;

    start = Math.max(0, Math.min(hist.length - 1, Math.round(start)));
    end = Math.max(start + 1, Math.min(hist.length, Math.round(end)));
    const n = end - start;
    /* slots 是横轴固定占位的天数。历史不足 slots 天时，线只画到实际最后一天，
     * 右侧保持空白，不再把现有数据拉满整张图。 */
    const slots = Math.max(n, Math.round(opts.slots || n));
    const labels = opts.labels !== false;
    const padL = labels ? 34 : 5;
    const padR = labels ? 8 : 5;
    const padT = labels ? 16 : 6;
    const padB = labels ? 18 : 9;
    const plotW = Math.max(1, W - padL - padR);
    const plotH = Math.max(1, H - padT - padB);

    /* 先确定要画的线，再按可见区间的最高点定 Y 轴 */
    let rows = [];
    let maxV = 0;
    if (mode === 'total') {
      rows = SERIES.map(s => ({ key: s.key, color: s.color, width: s.key === 'plants' ? 1.6 : 1.2 }));
      for (let i = start; i < end; i++) {
        for (const r of rows) maxV = Math.max(maxV, hist[i][r.key] || 0);
      }
    } else {
      const latest = hist[end - 1];
      const list = (latest.species || []).slice().sort((a, b) => b.count - a.count).slice(0, 6);
      rows = list.map(sp => ({ id: sp.id, color: sp.color, width: 1.4, vals: [] }));
      for (let i = start; i < end; i++) {
        const day = hist[i];
        for (const r of rows) {
          const found = (day.species || []).find(x => x.id === r.id);
          const v = found ? found.count : 0;
          r.vals.push(v);
          maxV = Math.max(maxV, v);
        }
      }
    }
    const max = opts.yUnit > 0 ? opts.yUnit * 4 : niceMax(maxV);

    /* 横向网格 + 左侧刻度 */
    ctx.strokeStyle = 'rgba(75,65,52,0.16)';
    ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const y = Math.round(padT + plotH * k / 4) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      if (labels) {
        ctx.font = '9px Consolas, monospace';
        ctx.fillStyle = 'rgba(75,65,52,0.78)';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(fmtAxis(max * (4 - k) / 4), padL - 5, y);
      }
    }

    const denom = Math.max(1, slots - 1);
    const xs = (i) => padL + (i - start) / denom * plotW;
    const ys = (v) => padT + plotH - (max > 0 ? (v / max) * plotH : 0);
    /* 横轴右端按固定天数延伸：历史不足时显示未来空白区，而不是压缩到实际最后一天。 */
    const axisLastDay = opts.domainLastDay != null
      ? opts.domainLastDay
      : hist[end - 1].day + (slots - n);

    /* 固定纵轴时可能把超出的线裁掉；裁剪范围就是绘图区，不影响刻度和日期。 */
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();
    if (mode === 'total') {
      for (const r of rows) {
        const pts = [];
        for (let i = start; i < end; i++) pts.push({ x: xs(i), y: ys(hist[i][r.key] || 0) });
        polyline(ctx, pts, r.color, r.width);
      }
    } else {
      for (const r of rows) {
        const pts = [];
        for (let i = 0; i < r.vals.length; i++) pts.push({ x: xs(start + i), y: ys(r.vals[i]) });
        polyline(ctx, pts, r.color, r.width);
      }
    }
    ctx.restore();

    /* 选中某天：画一条贯穿绘图区的竖线，方便对照下方物种数量表。 */
    let markerIdx = -1;
    if (opts.markerDay != null) {
      for (let i = start; i < end; i++) {
        if (hist[i].day === opts.markerDay) { markerIdx = i; break; }
      }
      if (markerIdx >= 0) {
        const mx = xs(markerIdx);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(96,72,46,0.62)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mx + 0.5, padT);
        ctx.lineTo(mx + 0.5, padT + plotH);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = 'rgba(52,42,32,0.95)';
        ctx.font = '9px Consolas, monospace';
        ctx.textBaseline = 'bottom';
        ctx.textAlign = mx > W - padR - 32 ? 'right' : 'left';
        ctx.fillText('第 ' + hist[markerIdx].day + ' 天', mx + (mx > W - padR - 32 ? -3 : 3), padT - 2);
      }
    }

    /* 基线 */
    ctx.strokeStyle = 'rgba(75,65,52,0.30)';
    ctx.beginPath(); ctx.moveTo(padL, padT + plotH + 0.5); ctx.lineTo(W - padR, padT + plotH + 0.5); ctx.stroke();

    /* x 轴首尾日期 */
    if (labels) {
      ctx.font = '9px Consolas, monospace';
      ctx.fillStyle = 'rgba(75,65,52,0.70)';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillText('第 ' + hist[start].day + ' 天', padL, H - 2);
      ctx.textAlign = 'right';
      ctx.fillText('第 ' + axisLastDay + ' 天', W - padR, H - 2);
    }

    return {
      start: start,
      end: end,
      slots: slots,
      max: max,
      maxV: maxV,
      manual: opts.yUnit > 0,
      markerIndex: markerIdx,
      firstDay: hist[start].day,
      lastDay: hist[end - 1].day,
      axisLastDay: axisLastDay
    };
  }

  EV.UI.Chart = {
    SERIES: SERIES,
    CATS: CATS,
    fitCanvas: fitCanvas,
    niceMax: niceMax,
    plot: plot,
    windowRange: windowRange,

    init(state) {
      const cv = EV.UI.dom.qs('chart');
      const box = cv.parentNode;
      new ResizeObserver(() => { EV.UI.Chart.draw(state); }).observe(box);

      const segs = EV.UI.dom.qs('chart-mode').children;
      for (let i = 0; i < segs.length; i++) {
        segs[i].addEventListener('click', () => {
          state.chartMode = segs[i].getAttribute('data-mode');
          for (let k = 0; k < segs.length; k++) segs[k].classList.toggle('on', k === i);
          EV.UI.Chart.draw(state);
          EV.UI.Chart.renderLegend(state);
          EV.UI.Chart.renderList(state);
        });
      }

      cv.style.cursor = 'zoom-in';
      cv.addEventListener('click', () => {
        if (EV.UI.ChartHistory) EV.UI.ChartHistory.open(state);
      });

      EV.UI.dom.qs('species-list').addEventListener('click', (e) => {
        const row = e.target.closest ? e.target.closest('.sp-row') : null;
        if (!row || !row.hasAttribute('data-id')) return;
        const id = parseInt(row.getAttribute('data-id'), 10);
        state.selection = { type: 'species', id: id };
        EV.UI.Inspector.render(state);
      });

      EV.UI.Chart.renderLegend(state);
      EV.UI.Chart.draw(state);
    },

    refresh(state, force) {
      const now = performance.now();
      if (!force && now - (state._chartT || 0) < 700) return;
      state._chartT = now;
      EV.UI.Chart.draw(state);
      EV.UI.Chart.renderList(state);
      if (EV.UI.ChartHistory) EV.UI.ChartHistory.refresh(state);
    },

    latest(state) {
      const h = state.world.history;
      return h.length ? h[h.length - 1] : { plants: 0, herb: 0, carn: 0, omni: 0, corpses: 0, species: [] };
    },

    draw(state) {
      const cv = EV.UI.dom.qs('chart');
      if (!cv) return;
      const c = fitCanvas(cv);
      const ctx = c.ctx, W = c.w, H = c.h;
      ctx.clearRect(0, 0, W, H);

      const range = windowRange(state);
      const r = plot(state, ctx, W, H, range.start, range.end, state.chartMode, { labels: true, slots: C.CHART_WINDOW_DAYS });
      const rd = EV.UI.dom.qs('chart-read');
      if (rd) {
        if (!r) rd.textContent = '暂无数据';
        else if (state.chartMode === 'total') {
          rd.textContent = '第 ' + r.firstDay + '–' + r.lastDay + ' 天 · 峰值 ' + fmtAxis(r.max);
        } else {
          rd.textContent = '物种 · 第 ' + r.firstDay + '–' + r.lastDay + ' 天';
        }
      }
    },

    renderLegend(state) {
      const box = EV.UI.dom.qs('chart-legend');
      if (!box) return;
      EV.UI.dom.clear(box);
      if (state.chartMode === 'total') {
        for (const s of SERIES) {
          const it = EV.UI.dom.el('span', 'item');
          const dot = EV.UI.dom.el('i', 'dot');
          dot.style.background = s.color;
          it.appendChild(dot);
          it.appendChild(document.createTextNode(s.name));
          box.appendChild(it);
        }
      } else {
        const latest = EV.UI.Chart.latest(state);
        const list = (latest.species || []).slice().sort((a, b) => b.count - a.count).slice(0, 6);
        if (!list.length) { box.textContent = '暂无物种'; return; }
        for (const sp of list) {
          const it = EV.UI.dom.el('span', 'item');
          const dot = EV.UI.dom.el('i', 'dot');
          dot.style.background = sp.color;
          it.appendChild(dot);
          it.appendChild(document.createTextNode(sp.name));
          box.appendChild(it);
        }
      }
    },

    renderList(state) {
      const w = state.world;
      const box = EV.UI.dom.qs('species-list');
      if (!box) return;
      const isSpecies = state.chartMode === 'species';
      const head = box.parentNode ? box.parentNode.querySelector('.sp-head') : null;
      if (head && head.firstElementChild) {
        head.firstElementChild.textContent = isSpecies ? '物种' : '类别';
      }

      const list = EV.Species.sorted(w);
      const plantAnimals = Math.max(1, w.counts.plants + w.counts.animals);
      const selId = state.selection && state.selection.type === 'species' ? state.selection.id : -1;
      const sig = state.chartMode + '|' + list.map(s => s.id + ':' + s.count).join(',') +
        '|' + plantAnimals + '|' + selId;
      if (sig === state._spListSig) return;
      const oldScroll = box.scrollTop;
      const keepScroll = state._spListMode === state.chartMode;
      state._spListMode = state.chartMode;
      state._spListSig = sig;

      EV.UI.dom.clear(box);
      if (isSpecies) {
        if (!list.length) {
          box.appendChild(EV.UI.dom.el('div', 'hint', '暂无物种'));
          return;
        }
        for (const sp of list) {
          const row = EV.UI.dom.el('div', 'sp-row' + (sp.id === selId ? ' sel' : ''));
          row.setAttribute('data-id', sp.id);

          const name = EV.UI.dom.el('div', 'sp-name');
          const dot = EV.UI.dom.el('i', 'dot');
          dot.style.background = sp.color.fill;
          name.appendChild(dot);
          name.appendChild(EV.UI.dom.el('span', 't', 'S' + sp.id + ' · ' + EV.Species.displayName(sp)));
          if (sp.overflowCount > 0) {
            const chip = EV.UI.dom.el('span', 'chip', '溢出 ' + sp.overflowCount);
            chip.style.fontSize = '9px';
            name.appendChild(chip);
          }

          const num = EV.UI.dom.el('div', 'sp-num', String(sp.count));
          const pct = EV.UI.dom.el('div', 'sp-pct', (sp.count / plantAnimals * 100).toFixed(1) + '%');

          const barWrap = EV.UI.dom.el('div', 'sp-bar');
          const bar = EV.UI.dom.el('i');
          bar.style.width = Math.min(100, Math.round(sp.count / plantAnimals * 100)) + '%';
          bar.style.background = sp.color.fill;
          barWrap.appendChild(bar);

          row.appendChild(name);
          row.appendChild(num);
          row.appendChild(pct);
          row.appendChild(barWrap);
          box.appendChild(row);
        }
        box.scrollTop = keepScroll ? oldScroll : 0;
        return;
      }

      const total = Math.max(1, CATS.reduce((sum, c) => sum + (w.counts[c.key] || 0), 0));
      for (const cat of CATS) {
        const count = w.counts[cat.key] || 0;
        const row = EV.UI.dom.el('div', 'sp-row cat-row');
        row.title = cat.name + '：' + count;

        const name = EV.UI.dom.el('div', 'sp-name');
        const dot = EV.UI.dom.el('i', 'dot');
        dot.style.background = cat.color;
        name.appendChild(dot);
        name.appendChild(EV.UI.dom.el('span', 't', cat.name));

        const num = EV.UI.dom.el('div', 'sp-num', String(count));
        const pct = EV.UI.dom.el('div', 'sp-pct', (count / total * 100).toFixed(1) + '%');

        const barWrap = EV.UI.dom.el('div', 'sp-bar');
        const bar = EV.UI.dom.el('i');
        bar.style.width = Math.min(100, Math.round(count / total * 100)) + '%';
        bar.style.background = cat.color;
        barWrap.appendChild(bar);

        row.appendChild(name);
        row.appendChild(num);
        row.appendChild(pct);
        row.appendChild(barWrap);
        box.appendChild(row);
      }
      box.scrollTop = keepScroll ? oldScroll : 0;
    }
  };
})();
