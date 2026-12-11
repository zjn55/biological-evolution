/* 演化 · 相机
 * 世界坐标 <-> 屏幕坐标，平移与连续缩放（滚轮无档位，按 delta 平滑缩放）。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  EV.Camera = {
    create(w) {
      return {
        x: w.width / 2,
        y: w.height / 2,
        zoom: 1,
        minZoom: 0.10,
        maxZoom: 8,
        steps: [0.35, 0.5, 0.7, 1, 1.4, 2, 2.8, 4, 5.6, 8]
      };
    },

    fit(cam, w, cw, ch) {
      const z = Math.min(cw / w.width, ch / w.height) * 1.02;
      cam.zoom = U.clamp(z, cam.minZoom, cam.maxZoom);
      cam.x = w.width / 2;
      cam.y = w.height / 2;
    },

    toScreen(cam, wx, wy, cw, ch) {
      return {
        x: (wx - cam.x) * cam.zoom + cw / 2,
        y: (wy - cam.y) * cam.zoom + ch / 2
      };
    },

    toWorld(cam, sx, sy, cw, ch) {
      return {
        x: (sx - cw / 2) / cam.zoom + cam.x,
        y: (sy - ch / 2) / cam.zoom + cam.y
      };
    },

    pan(cam, dxScreen, dyScreen) {
      cam.x -= dxScreen / cam.zoom;
      cam.y -= dyScreen / cam.zoom;
    },

    /* 以鼠标位置为锚点连续缩放：factor > 1 放大，< 1 缩小 */
    zoomBy(cam, sx, sy, factor, cw, ch) {
      const before = EV.Camera.toWorld(cam, sx, sy, cw, ch);
      const nz = U.clamp(cam.zoom * factor, cam.minZoom, cam.maxZoom);
      if (Math.abs(nz - cam.zoom) < 1e-6) return;
      cam.zoom = nz;
      const after = EV.Camera.toWorld(cam, sx, sy, cw, ch);
      cam.x += before.x - after.x;
      cam.y += before.y - after.y;
    },

    zoomStep(cam, sx, sy, dir, cw, ch) {
      const steps = cam.steps;
      let idx = 0, best = Infinity;
      for (let i = 0; i < steps.length; i++) {
        const d = Math.abs(steps[i] - cam.zoom);
        if (d < best) { best = d; idx = i; }
      }
      idx = U.clamp(idx + dir, 0, steps.length - 1);
      const nz = steps[idx];
      const before = EV.Camera.toWorld(cam, sx, sy, cw, ch);
      cam.zoom = nz;
      const after = EV.Camera.toWorld(cam, sx, sy, cw, ch);
      cam.x += before.x - after.x;
      cam.y += before.y - after.y;
    }
  };
})();
