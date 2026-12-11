/* 演化 · 历史曲线大图
 * 弹窗、模式切换、滚轮/拖动时间窗、固定/自动纵轴、点击选日与物种数量表；绘图复用 chart.js 的 plot()。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;
  const D = EV.UI.dom;

  const view = {
    window: 30,
    end: 0,
    mode: 'total',
    followEnd: true,
    drag: null,
    yAuto: false,
    yUnit: null,
    selectedDay: null
  };
  let stateRef = null;
  let canvas = null;
  let read = null;
  let hint = null;
  let legend = null;
  let pick = null;
  let yInput = null;
  let yAutoBtn = null;
  let windowInput = null;
  let resizeObs = null;
  const MIN_WINDOW = 3;

  function fmt(v) {
    if (v >= 10000) return Math.round(v / 1000) + 'k';
    if (v >= 1000) return (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
    return String(Math.round(v));
  }

  function fmtUnit(v) {
    const n = Math.max(0.01, v);
    return n >= 10 ? String(Math.round(n)) : String(Math.round(n * 100) / 100);
  }

  function byDay(h, day) {
    if (day == null) return null;
    for (let i = 0; i < h.length; i++) if (h[i].day === day) return h[i];
    return null;
  }

  function clampWindow(w, h) {
    const v = Math.round(w);
    const max = Math.max(MIN_WINDOW, C.HISTORY_CAP);
    return Math.max(MIN_WINDOW, Math.min(max, v > 0 ? v : MIN_WINDOW));
  }

  function hist() {
    return stateRef ? stateRef.world.history : [];
  }

  function minEnd(h) {
    return Math.min(h.length, Math.max(1, view.window));
  }

  function range(h) {
    let end = view.end;
    if (view.followEnd) end = h.length;
    end = Math.max(minEnd(h), Math.min(h.length, end));
    const start = Math.max(0, end - Math.min(view.window, h.length));
    return { start: start, end: end };
  }

  function draw() {
    if (!stateRef || !canvas || !document.body.contains(canvas)) return;
    const h = hist();
    const c = EV.UI.Chart.fitCanvas(canvas);
    c.ctx.clearRect(0, 0, c.w, c.h);
    const r = range(h);
    const manualUnit = view.yAuto ? 0 : (view.yUnit || 0);
    const out = EV.UI.Chart.plot(stateRef, c.ctx, c.w, c.h, r.start, r.end, view.mode, {
      labels: true,
      yUnit: manualUnit,
      markerDay: view.selectedDay,
      slots: view.window
    });

    if (out) {
      if (view.yAuto) view.yUnit = out.max / 4;
      else if (!view.yUnit) {
        view.yUnit = Math.max(1, Math.round(out.max / 4));
        requestAnimationFrame(draw);
      }
    }
    if (read) {
      read.textContent = out
        ? '第 ' + out.firstDay + '–' + out.lastDay + ' 天 · 共 ' + (out.end - out.start) +
          ' 天 · 峰值 ' + fmt(out.maxV) + ' · 纵轴 0–' + fmt(out.max) +
          (out.axisLastDay > out.lastDay ? ' · 横轴留白至第 ' + out.axisLastDay + ' 天' : '') +
          (out.maxV > out.max + 0.5 ? '（有曲线超出）' : '')
        : '暂无历史数据';
    }
    if (hint) {
      hint.textContent = '滚轮移动 · 横轴天数可输入/± · Ctrl+滚轮缩放 · 拖动平移 · 点击曲线选一天';
    }
    syncScale();
    drawLegend(h, r.end);
    drawPick(h);
  }

  function syncScale() {
    if (yAutoBtn) {
      yAutoBtn.classList.toggle('on', view.yAuto);
      yAutoBtn.textContent = view.yAuto ? '自动中' : '自动';
    }
    if (yInput) {
      yInput.disabled = view.yAuto;
      if (document.activeElement !== yInput) yInput.value = fmtUnit(view.yUnit || 1);
    }
    if (windowInput && document.activeElement !== windowInput) {
      windowInput.value = String(Math.round(view.window));
    }
  }

  /* 横轴可见天数：输入框和 ± 都走这里。默认保持右端不动；
   * 如果当前正跟随最新一天，就仍然贴着历史末尾。 */
  function setWindowDays(v) {
    const h = hist();
    if (!h.length) return;
    const nw = clampWindow(v, h);
    if (nw === view.window) {
      syncScale();
      return;
    }
    view.window = nw;
    let end = view.followEnd ? h.length : view.end;
    end = Math.max(minEnd(h), Math.min(h.length, end));
    view.end = end;
    view.followEnd = end >= h.length;
    draw();
  }

  function drawPick(h) {
    if (!pick) return;
    const pickKey = view.selectedDay + '|' + view.mode;
    const oldList = pick.querySelector ? pick.querySelector('.history-pick-list') : null;
    const oldScroll = oldList ? oldList.scrollTop : 0;
    const keepScroll = view._pickKey === pickKey;
    view._pickKey = pickKey;
    D.clear(pick);
    if (view.selectedDay == null) {
      pick.className = 'history-pick empty';
      pick.appendChild(D.el('div', 'history-pick-empty', '点击曲线选择一天，这里显示该天的食性大类；切到“分物种”后显示具体物种。'));
      return;
    }
    const s = byDay(h, view.selectedDay);
    if (!s) {
      pick.className = 'history-pick empty';
      pick.appendChild(D.el('div', 'history-pick-empty', '第 ' + view.selectedDay + ' 天已经移出历史记录。'));
      return;
    }
    pick.className = 'history-pick';
    const isSpecies = view.mode === 'species';
    const speciesList = (s.species || []).filter(x => x.count > 0).sort((a, b) => b.count - a.count || a.id - b.id);
    const cats = EV.UI.Chart.CATS.map(c => ({
      key: c.key,
      name: c.name,
      color: c.color,
      count: s[c.key] || 0
    }));
    const head = D.el('div', 'history-pick-head');
    const title = D.el('div', 'history-pick-title',
      isSpecies
        ? '第 ' + s.day + ' 天 · 物种 ' + speciesList.length + ' 种'
        : '第 ' + s.day + ' 天 · 食性 4 类');
    const sum = D.el('div', 'history-pick-sum',
      '植物 ' + s.plants + ' · 偏草食 ' + s.herb + ' · 偏肉食 ' + s.carn + ' · 偏杂食 ' + s.omni + ' · 尸体 ' + s.corpses);
    head.appendChild(title);
    head.appendChild(sum);
    pick.appendChild(head);

    const cols = D.el('div', 'history-pick-cols');
    cols.appendChild(D.el('span', 'blank', ''));
    cols.appendChild(D.el('span', null, isSpecies ? '物种' : '类别'));
    cols.appendChild(D.el('span', null, '数量'));
    cols.appendChild(D.el('span', null, '占比'));
    pick.appendChild(cols);

    const body = D.el('div', 'history-pick-list');
    const total = Math.max(1, isSpecies
      ? s.plants + s.herb + s.carn + s.omni
      : cats.reduce((n, c) => n + c.count, 0));
    const list = isSpecies ? speciesList : cats;
    if (!list.length) {
      body.appendChild(D.el('div', 'history-pick-empty', '该天没有存活记录。'));
    } else {
      for (const item of list) {
        const row = D.el('div', 'history-pick-row');
        const dot = D.el('i', 'dot');
        dot.style.background = isSpecies ? (item.color || '#888') : item.color;
        row.appendChild(dot);
        row.appendChild(D.el('span', 'name',
          isSpecies ? 'S' + item.id + ' · ' + item.name : item.name));
        row.appendChild(D.el('span', 'num', String(item.count)));
        row.appendChild(D.el('span', 'pct', (item.count / total * 100).toFixed(1) + '%'));
        body.appendChild(row);
      }
    }
    pick.appendChild(body);
    /* 运行中曲线会持续刷新；同一天、同一模式下重绘时保留滚动位置，
     * 避免用户正在往下翻物种时被刷新弹回顶部。 */
    body.scrollTop = keepScroll ? oldScroll : 0;
  }

  function drawLegend(h, end) {
    if (!legend) return;
    D.clear(legend);
    if (view.mode === 'total') {
      for (const s of EV.UI.Chart.SERIES) {
        const it = D.el('span', 'item');
        const dot = D.el('i', 'dot');
        dot.style.background = s.color;
        it.appendChild(dot);
        it.appendChild(document.createTextNode(s.name));
        legend.appendChild(it);
      }
      return;
    }
    const latest = h[end - 1];
    const list = latest ? (latest.species || []).slice().sort((a, b) => b.count - a.count).slice(0, 6) : [];
    if (!list.length) { legend.textContent = '暂无物种'; return; }
    for (const sp of list) {
      const it = D.el('span', 'item');
      const dot = D.el('i', 'dot');
      dot.style.background = sp.color;
      it.appendChild(dot);
      it.appendChild(document.createTextNode(sp.name));
      legend.appendChild(it);
    }
  }

  function open(state) {
    stateRef = state;
    const h = hist();
    view.end = h.length;
    view.followEnd = true;
    view.mode = state.chartMode === 'species' ? 'species' : 'total';
    view.window = clampWindow(C.CHART_DETAIL_DAYS, h);
    view.drag = null;
    view.selectedDay = null;

    const body = D.el('div', 'history-body');
    const bar = D.el('div', 'history-bar');
    const seg = D.el('div', 'seg');
    const bTotal = D.el('button', null, '总量');
    const bSpecies = D.el('button', null, '分物种');
    bTotal.onclick = () => setMode('total');
    bSpecies.onclick = () => setMode('species');
    seg.appendChild(bTotal);
    seg.appendChild(bSpecies);

    const scale = D.el('div', 'history-scale');
    scale.appendChild(D.el('span', 'k', '纵轴每格'));
    yInput = D.el('input', 'history-yinput');
    yInput.type = 'number';
    yInput.min = '0.01';
    yInput.step = '1';
    yInput.title = '每个横向网格代表的数量；关闭自动后可手动指定';
    yInput.oninput = () => {
      const v = parseFloat(yInput.value);
      if (v > 0) {
        view.yUnit = v;
        view.yAuto = false;
        draw();
      }
    };
    scale.appendChild(yInput);
    yAutoBtn = D.el('button', 'history-yauto', '自动');
    yAutoBtn.title = '开启后纵轴按当前可见区间自动缩放；关闭后固定为手动每格';
    yAutoBtn.onclick = () => {
      view.yAuto = !view.yAuto;
      draw();
    };
    scale.appendChild(yAutoBtn);

    const winBox = D.el('div', 'history-scale');
    winBox.appendChild(D.el('span', 'k', '横轴天数'));
    const winMinus = D.el('button', 'history-yauto', '−');
    winMinus.title = '缩短横轴区间';
    winMinus.onclick = () => setWindowDays(view.window - 5);
    winBox.appendChild(winMinus);
    windowInput = D.el('input', 'history-yinput history-winput');
    windowInput.type = 'number';
    windowInput.min = String(MIN_WINDOW);
    windowInput.step = '1';
    windowInput.title = '横轴显示的天数；最少 3 天';
    windowInput.onchange = () => {
      const v = parseFloat(windowInput.value);
      if (v > 0) setWindowDays(v);
      else syncScale();
    };
    windowInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        windowInput.blur();
      }
    };
    winBox.appendChild(windowInput);
    const winPlus = D.el('button', 'history-yauto', '+');
    winPlus.title = '拉长横轴区间';
    winPlus.onclick = () => setWindowDays(view.window + 5);
    winBox.appendChild(winPlus);

    read = D.el('div', 'history-read', '');
    bar.appendChild(seg);
    bar.appendChild(winBox);
    bar.appendChild(scale);
    bar.appendChild(read);

    const wrap = D.el('div', 'history-canvas-wrap');
    canvas = D.el('canvas', 'history-canvas');
    canvas.id = 'history-chart';
    wrap.appendChild(canvas);

    hint = D.el('div', 'history-hint', '滚轮移动 · 横轴天数可输入/± · Ctrl+滚轮缩放 · 拖动平移 · 点击曲线选一天');
    legend = D.el('div', 'legend history-legend');
    pick = D.el('div', 'history-pick empty');
    body.appendChild(bar);
    body.appendChild(wrap);
    body.appendChild(legend);
    body.appendChild(pick);
    body.appendChild(hint);

    const box = EV.UI.Modal.open('历史曲线', body, []);
    box.classList.add('chart-history-modal');
    setModeButtons();

    /* 拖动平移；没有移动的点击则选中一天并显示竖线。 */
    canvas.addEventListener('pointerdown', (e) => {
      const h = hist();
      if (!h.length) return;
      view.followEnd = false;
      view.end = Math.max(minEnd(h), Math.min(h.length, view.end));
      view.drag = { x: e.clientX, end: view.end, moved: false };
      canvas.classList.add('dragging');
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!view.drag) return;
      if (Math.abs(e.clientX - view.drag.x) > 3) view.drag.moved = true;
      if (!view.drag.moved) return;
      const h = hist();
      const plotW = Math.max(1, canvas.clientWidth - 42);
      const days = (e.clientX - view.drag.x) / plotW * view.window;
      let end = view.drag.end - Math.round(days);
      end = Math.max(minEnd(h), Math.min(h.length, end));
      view.end = end;
      view.followEnd = end >= h.length;
      draw();
    });
    const endDrag = (e, cancelled) => {
      const drag = view.drag;
      if (drag && !drag.moved && !cancelled) selectAt(e.clientX);
      view.drag = null;
      if (canvas) canvas.classList.remove('dragging');
      if (view.end >= hist().length) view.followEnd = true;
    };
    canvas.addEventListener('pointerup', (e) => endDrag(e, false));
    canvas.addEventListener('pointercancel', (e) => endDrag(e, true));

    /* 滚轮：默认平移可见天数区间；Ctrl/Alt + 滚轮缩放区间长度。 */
    canvas.addEventListener('wheel', (e) => {
      const h = hist();
      if (!h.length) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const plotW = Math.max(1, rect.width - 42);
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - 34) / plotW));
      if (e.ctrlKey || e.altKey || e.metaKey) {
        const nw = clampWindow(view.window * (e.deltaY > 0 ? 1.3 : 0.77), h);
        if (nw === view.window) return;
        const r = range(h);
        const anchor = r.start + frac * Math.max(0, r.end - r.start - 1);
        view.window = nw;
        let end = Math.round(anchor + (1 - frac) * (nw - 1)) + 1;
        end = Math.max(minEnd(h), Math.min(h.length, end));
        view.end = end;
        view.followEnd = end >= h.length;
      } else {
        const dir = Math.sign(e.deltaY);
        if (!dir) return;
        const step = e.shiftKey ? 1 : Math.max(1, Math.round(view.window / 12));
        let end = view.end + dir * step;
        end = Math.max(minEnd(h), Math.min(h.length, end));
        view.end = end;
        view.followEnd = end >= h.length;
      }
      draw();
    }, { passive: false });

    function selectAt(clientX) {
      const h = hist();
      if (!h.length) return;
      const rect = canvas.getBoundingClientRect();
      const plotW = Math.max(1, rect.width - 42);
      const frac = Math.max(0, Math.min(1, (clientX - rect.left - 34) / plotW));
      const r = range(h);
      const n = Math.max(1, r.end - r.start);
      const idx = Math.max(r.start, Math.min(r.end - 1, r.start + Math.round(frac * (n - 1))));
      view.selectedDay = h[idx].day;
      draw();
    }

    if (resizeObs) resizeObs.disconnect();
    resizeObs = new ResizeObserver(() => draw());
    resizeObs.observe(wrap);
    draw();
    requestAnimationFrame(() => draw());
  }

  function setMode(m) {
    view.mode = m;
    setModeButtons();
    draw();
  }

  function setModeButtons() {
    if (!canvas) return;
    const box = canvas.closest ? canvas.closest('.chart-history-modal') : null;
    if (!box) return;
    const seg = box.querySelector('.history-bar .seg');
    if (!seg) return;
    const btns = seg.children;
    if (btns.length >= 2) {
      btns[0].classList.toggle('on', view.mode === 'total');
      btns[1].classList.toggle('on', view.mode === 'species');
    }
  }

  function refresh() {
    if (!canvas || !document.body.contains(canvas)) return;
    draw();
  }

  EV.UI.ChartHistory = {
    open: open,
    refresh: refresh,
    draw: draw,
    close() { EV.UI.Modal.close(); }
  };
})();
