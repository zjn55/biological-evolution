/* 演化 · 面板外壳
 * 只负责：面板宽度拖拽、画布左上角徽标、通用 DOM 小工具。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  EV.UI = EV.UI || {};

  EV.UI.dom = {
    qs(id) { return document.getElementById(id); },
    el(tag, cls, text) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    },
    clear(node) { while (node.firstChild) node.removeChild(node.firstChild); },
    pct(v) { return (v * 100).toFixed(0) + '%'; }
  };

  EV.UI.Panel = {
    init(state) {
      const sidebar = EV.UI.dom.qs('sidebar');
      const resizer = EV.UI.dom.qs('resizer');
      let dragging = false;

      resizer.addEventListener('mousedown', (e) => {
        dragging = true;
        e.preventDefault();
        document.body.style.cursor = 'col-resize';
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const w = U.clamp(window.innerWidth - e.clientX, 270, 620);
        sidebar.style.width = w + 'px';
        sidebar.style.flexBasis = w + 'px';
        state.panelWidth = w;
      });
      window.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        document.body.style.cursor = '';
        EV.Renderer.resize(state.renderer);
      });
    },

    badge(state) {
      const sp = EV.UI.dom.qs('badge-speed');
      const st = EV.UI.dom.qs('badge-state');
      const tl = EV.UI.dom.qs('badge-tool');
      if (sp) sp.textContent = EV.CFG.SPEEDS[state.speedIdx] + '×';
      if (st) st.textContent = state.paused ? '暂停' : '运行';
      if (tl) tl.textContent = state.tool ? (state.toolLabel || '') : (state._toast || '');
      const b = EV.UI.dom.qs('badge');
      if (b) b.style.display = (state.paused || state.tool || state._toast) ? 'flex' : 'none';
    },

    toast(state, text, ms) {
      state._toast = text;
      EV.UI.Panel.badge(state);
      clearTimeout(state._toastTimer);
      state._toastTimer = setTimeout(() => {
        state._toast = '';
        EV.UI.Panel.badge(state);
      }, ms || 1600);
    }
  };

  /* 通用弹窗：一次只开一个，点击遮罩关闭 */
  EV.UI.Modal = {
    open(title, bodyNode, buttons) {
      const root = EV.UI.dom.qs('modal-root');
      EV.UI.dom.clear(root);
      root.classList.remove('hidden');

      const box = EV.UI.dom.el('div', 'modal');
      const head = EV.UI.dom.el('div', 'modal-head');
      head.appendChild(EV.UI.dom.el('span', null, title));
      const x = EV.UI.dom.el('button', 'icon-btn tiny', '×');
      x.onclick = EV.UI.Modal.close;
      head.appendChild(x);

      const body = EV.UI.dom.el('div', 'modal-body');
      body.appendChild(bodyNode);

      const foot = EV.UI.dom.el('div', 'modal-foot');
      for (const b of (buttons || [])) {
        const btn = EV.UI.dom.el('button', 'btn' + (b.cls ? ' ' + b.cls : ''), b.label);
        btn.onclick = () => { if (b.onClick) b.onClick(); };
        foot.appendChild(btn);
      }

      box.appendChild(head);
      box.appendChild(body);
      if (buttons && buttons.length) box.appendChild(foot);
      root.appendChild(box);

      root.onmousedown = (e) => { if (e.target === root) EV.UI.Modal.close(); };
      return box;
    },

    close() {
      const root = EV.UI.dom.qs('modal-root');
      if (!root) return;
      root.classList.add('hidden');
      EV.UI.dom.clear(root);
    },

    isOpen() {
      const root = EV.UI.dom.qs('modal-root');
      return root && !root.classList.contains('hidden');
    }
  };
})();
