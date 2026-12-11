/* 演化 · 输入
 * 画布：左键选择 / 工具落地；Shift + 按住左键连续投放，右键退出工具、无工具时平移；
 * 按住 Alt 左键拖动生物（空白处则平移），中键平移，滚轮缩放；
 * 键盘：空格暂停、Tab 切档、M 开关音乐、按住 M + ↑↓ 调音量、Esc 清除选择与工具。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  function isTyping(e) {
    const t = e.target;
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  function localPos(cv, e) {
    const rect = cv.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function worldPos(state, sx, sy) {
    const r = state.renderer;
    return EV.Camera.toWorld(state.camera, sx, sy, r.w, r.h);
  }

  EV.App = EV.App || {};

  EV.App.Input = {
    init(state) {
      const cv = EV.UI.dom.qs('world');
      const cam = state.camera;
      let panning = false;
      let lastX = 0, lastY = 0;
      let spawnHoldTimer = null;
      let spawnHoldTool = null;
      const spawnHoldPos = { x: 0, y: 0 };
      let paintingTerrain = false;
      let paintX = 0, paintY = 0;
      let mHeld = false;

      const refreshSel = () => {
        EV.UI.Inspector.render(state);
        EV.UI.Chart.renderList(state);
      };

      const stopSpawnHold = () => {
        if (spawnHoldTimer) {
          clearInterval(spawnHoldTimer);
          spawnHoldTimer = null;
        }
        spawnHoldTool = null;
      };

      const startSpawnHold = (sx, sy) => {
        stopSpawnHold();
        spawnHoldPos.x = sx;
        spawnHoldPos.y = sy;
        spawnHoldTool = state.tool;
        spawnHoldTimer = setInterval(() => {
          if (!spawnHoldTimer || !spawnHoldTool ||
              state.tool !== spawnHoldTool ||
              !EV.UI.Tools.isSpawnTool(state.tool) ||
              EV.UI.Modal.isOpen()) {
            stopSpawnHold();
            return;
          }
          const w = worldPos(state, spawnHoldPos.x, spawnHoldPos.y);
          EV.UI.Tools.click(state, w.x, w.y, true, true);
          refreshSel();
        }, 100);
      };

      const setBaseCursor = () => {
        cv.style.cursor = state.tool ? 'crosshair' : 'default';
      };

      cv.addEventListener('contextmenu', (e) => e.preventDefault());

      cv.addEventListener('mousedown', (e) => {
        if (EV.UI.Modal.isOpen()) return;
        const p = localPos(cv, e);

        if (e.button === 2 && state.tool) {
          stopSpawnHold();
          paintingTerrain = false;
          state.hoverWorld = null;
          const wasSpawn = EV.UI.Tools.isSpawnTool(state.tool);
          const wasTerrain = EV.UI.Tools.isTerrainTool(state.tool);
          EV.UI.Tools.setTool(state, null);
          EV.UI.Panel.toast(state, wasSpawn ? '已退出投放模式' : (wasTerrain ? '已退出地形绘制' : '已退出工具模式'));
          e.preventDefault();
          return;
        }
        if (e.button === 1 || e.button === 2) {
          if (EV.Follow) EV.Follow.stop(state);
          panning = true;
          lastX = p.x; lastY = p.y;
          e.preventDefault();
          return;
        }
        if (e.button !== 0) return;

        const w = worldPos(state, p.x, p.y);

        /* Alt + 左键：命中生物就拖动它；空白处仍按平移处理，避免和原来的视角操作冲突 */
        if (e.altKey) {
          const hit = EV.UI.Tools.pick(state, w.x, w.y);
          if (hit && EV.UI.Tools.beginDrag(state, hit, w.x, w.y)) {
            state.selection = { type: hit.type, idx: hit.idx };
            refreshSel();
          } else {
            if (EV.Follow) EV.Follow.stop(state);
            panning = true;
            lastX = p.x; lastY = p.y;
            e.preventDefault();
          }
          return;
        }

        if (state.tool) {
          EV.UI.Tools.click(state, w.x, w.y, e.shiftKey);
          if (EV.UI.Tools.isTerrainTool(state.tool)) {
            paintingTerrain = true;
            paintX = w.x; paintY = w.y;
          }
          refreshSel();
          /* Shift + 按住左键：持续在当前指针位置投放，不需要反复点击 */
          if (e.shiftKey && EV.UI.Tools.isSpawnTool(state.tool)) {
            startSpawnHold(p.x, p.y);
          }
          return;
        }

        const hit = EV.UI.Tools.pick(state, w.x, w.y);
        state.selection = hit ? { type: hit.type, idx: hit.idx } : null;
        refreshSel();
        EV.UI.Panel.badge(state);
      });

      window.addEventListener('mousemove', (e) => {
        if (EV.UI.Modal.isOpen()) {
          state.hoverWorld = null;
          return;
        }
        const p = localPos(cv, e);
        const w = worldPos(state, p.x, p.y);
        state.hoverWorld = EV.UI.Tools.isTerrainTool(state.tool) ? w : null;

        if (paintingTerrain) {
          if (!EV.UI.Tools.isTerrainTool(state.tool)) {
            paintingTerrain = false;
          } else {
            const stepPx = Math.max(8, (state.brushSize || 70) * 0.45);
            const dx = w.x - paintX, dy = w.y - paintY;
            if (dx * dx + dy * dy >= stepPx * stepPx) {
              EV.UI.Tools.paintTerrain(state, w.x, w.y, true);
              paintX = w.x; paintY = w.y;
            }
          }
        }

        if (spawnHoldTimer) {
          spawnHoldPos.x = p.x;
          spawnHoldPos.y = p.y;
        }
        if (panning) {
          EV.Camera.pan(cam, p.x - lastX, p.y - lastY);
          lastX = p.x; lastY = p.y;
          return;
        }
        if (state.drag) {
          EV.UI.Tools.moveDrag(state, w.x, w.y);
        }
      });

      cv.addEventListener('mouseleave', () => {
        if (!paintingTerrain) state.hoverWorld = null;
      });

      window.addEventListener('mouseup', (e) => {
        stopSpawnHold();
        paintingTerrain = false;
        if (panning) { panning = false; return; }
        if (state.drag) {
          EV.UI.Tools.endDrag(state);
          EV.UI.Inspector.render(state);
        }
      });

      cv.addEventListener('wheel', (e) => {
        if (EV.UI.Modal.isOpen()) return;
        e.preventDefault();
        const p = localPos(cv, e);
        /* 兼容像素 / 行 / 页三种 deltaMode；指数缩放让滚轮一格不再是粗档位 */
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : (e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY);
        const factor = Math.max(0.70, Math.min(1.40, Math.exp(-dy * 0.0005)));
        EV.Camera.zoomBy(cam, p.x, p.y, factor, state.renderer.w, state.renderer.h);
      }, { passive: false });

      window.addEventListener('keydown', (e) => {
        if (EV.UI.Modal.isOpen()) {
          if (e.key === 'Escape') EV.UI.Modal.close();
          return;
        }
        if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
          e.preventDefault();
          EV.UI.TimeBar.cycle(state, e.shiftKey ? -1 : 1);
          return;
        }
        if (isTyping(e)) return;

        /* M：短按开关音乐；按住 M 时 ↑↓ 以 5% 步长调音量。
         * M 的 keydown 会重复，只有第一次真正切换，避免按住时反复开关。 */
        if (e.code === 'KeyM' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          mHeld = true;
          e.preventDefault();
          if (!e.repeat) {
            state.soundOn = !state.soundOn;
            if (state.applySound) state.applySound();
            EV.UI.Panel.toast(state, '音乐：' + (state.soundOn ? '开' : '关') +
              ' · 按住 M + ↑↓ 调音量（' + Math.round(state.volume * 100) + '%）', 1600);
          }
          return;
        }
        if (mHeld && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
          e.preventDefault();
          const step = e.shiftKey ? 0.01 : 0.05;
          state.volume = U.clamp(state.volume + (e.code === 'ArrowUp' ? step : -step), 0.05, 1);
          if (state.applySound) state.applySound();
          const now = performance.now();
          if (!state._audioToastAt || now - state._audioToastAt > 140) {
            state._audioToastAt = now;
            EV.UI.Panel.toast(state, '音量 ' + Math.round(state.volume * 100) + '%', 900);
          }
          return;
        }

        if (e.code === 'Space') {
          e.preventDefault();
          state.paused = !state.paused;
          EV.UI.TimeBar.refresh(state);
          return;
        }
        if (e.key === 'Escape') {
          stopSpawnHold();
          paintingTerrain = false;
          state.hoverWorld = null;
          state.selection = null;
          EV.UI.Tools.setTool(state, null);
          EV.UI.Inspector.render(state);
          EV.UI.Chart.renderList(state);
          return;
        }
        if (e.key === 'r' || e.key === 'R' || e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          if (EV.Follow) EV.Follow.stop(state);
          EV.Camera.fit(cam, state.world, state.renderer.w, state.renderer.h);
        }
        if (e.key === 'Alt') {
          cv.style.cursor = 'move';
        }
      });

      window.addEventListener('keyup', (e) => {
        if (e.code === 'KeyM') mHeld = false;
        if (e.key === 'Shift') stopSpawnHold();
        if (e.key === 'Alt') setBaseCursor();
      });

      window.addEventListener('blur', () => {
        mHeld = false;
        stopSpawnHold();
        paintingTerrain = false;
        state.hoverWorld = null;
      });
    }
  };
})();
