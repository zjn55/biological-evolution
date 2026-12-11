/* 演化 · 静态图层缓存
 * 水坑渐变、山地、底色都只画一次，缓存成世界尺寸的离屏画布；
 * 逐帧只是 drawImage + 变换，绝不每帧重画渐变。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  /* 单个水/雪瓣：半径按角度做低频起伏，保证物理圆/椭圆仍在内部，
   * 视觉边界却是有凹凸的有机岸线。 */
  function blobPath(g, x, y, rx, ry, phase, wobble) {
    const N = 22;
    g.beginPath();
    for (let k = 0; k <= N; k++) {
      const a = k / N * Math.PI * 2;
      const rr = 1 + wobble * (
        Math.sin(a * 3 + phase) * 0.52 +
        Math.sin(a * 5 - phase * 1.7) * 0.32 +
        Math.sin(a * 7 + phase * 0.8) * 0.16
      );
      const px = x + Math.cos(a) * rx * rr;
      const py = y + Math.sin(a) * ry * rr;
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
  }

  /* 把一组水坑/雪原合并成一张 alpha 遮罩，再做模糊和着色。
   * 半分辨率绘制：边缘更柔和，显存占用也远低于三张全尺寸画布。 */
  function buildOrganic(g, w, items, kind) {
    if (!items.length) return;
    const S = 0.55;
    const bw = Math.max(1, Math.ceil(w.width * S));
    const bh = Math.max(1, Math.ceil(w.height * S));
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = bw; c.height = bh;
      return c;
    };
    const mask = mk();
    const m = mask.getContext('2d');
    m.scale(S, S);

    for (let i = 0; i < items.length; i++) {
      const s = items[i];
      const phase = s.x * 0.013 + s.y * 0.021 + i * 0.37;
      if (kind === 'puddle') blobPath(m, s.x, s.y, s.r * 1.02, s.r * 1.02, phase, 0.17);
      else blobPath(m, s.x, s.y, s.rx * 0.98, s.ry * 0.98, phase, kind === 'mountain' ? 0.21 : 0.15);
      m.fillStyle = '#fff';
      m.fill();
    }

    const soft = mk();
    const sm = soft.getContext('2d');
    /* 半分辨率下 4px 模糊，放大后约 7px 的柔边，不再有硬圆轮廓。 */
    sm.filter = kind === 'mountain' ? 'blur(3px)' : 'blur(4px)';
    sm.drawImage(mask, 0, 0);

    const tint = mk();
    const tm = tint.getContext('2d');
    tm.scale(S, S);
    if (kind === 'puddle') {
      const wg = tm.createLinearGradient(0, 0, 0, w.height);
      wg.addColorStop(0, 'rgba(169,214,229,0.95)');
      wg.addColorStop(0.55, 'rgba(128,183,205,0.93)');
      wg.addColorStop(1, 'rgba(101,154,177,0.92)');
      tm.fillStyle = wg;
      tm.fillRect(0, 0, w.width, w.height);
      /* 浅水反光：只画在水内，随瓣的位置散开。 */
      for (let i = 0; i < items.length; i++) {
        const s = items[i];
        tm.fillStyle = 'rgba(221,244,250,0.10)';
        tm.beginPath();
        tm.ellipse(s.x - s.r * 0.18, s.y - s.r * 0.30, s.r * 0.44, s.r * 0.17, -0.35, 0, Math.PI * 2);
        tm.fill();
      }
    } else if (kind === 'swamp') {
      const sg = tm.createLinearGradient(0, 0, 0, w.height);
      sg.addColorStop(0, 'rgba(97,124,77,0.94)');
      sg.addColorStop(0.52, 'rgba(78,108,65,0.94)');
      sg.addColorStop(1, 'rgba(62,88,57,0.95)');
      tm.fillStyle = sg;
      tm.fillRect(0, 0, w.width, w.height);
      /* 沼泽泥斑与浅水反光：比水面暗，但保留湿地的绿色。 */
      for (let i = 0; i < items.length; i++) {
        const s = items[i];
        tm.fillStyle = 'rgba(48,64,42,0.18)';
        tm.beginPath();
        tm.ellipse(s.x + s.rx * 0.08, s.y + s.ry * 0.12, s.rx * 0.42, s.ry * 0.34, 0.2, 0, Math.PI * 2);
        tm.fill();
        tm.fillStyle = 'rgba(184,213,176,0.10)';
        tm.beginPath();
        tm.ellipse(s.x - s.rx * 0.16, s.y - s.ry * 0.24, s.rx * 0.30, s.ry * 0.12, -0.35, 0, Math.PI * 2);
        tm.fill();
      }
    } else if (kind === 'mountain') {
      /* 山地是连续地形：灰褐底色 + 顺着坡向的等高线/山脊。
       * 不再画单个石头轮廓，柔边遮罩让山脚自然过渡到草地。 */
      const mg = tm.createLinearGradient(0, 0, 0, w.height);
      mg.addColorStop(0, 'rgba(176,169,150,0.97)');
      mg.addColorStop(0.52, 'rgba(151,144,125,0.97)');
      mg.addColorStop(1, 'rgba(122,119,103,0.98)');
      tm.fillStyle = mg;
      tm.fillRect(0, 0, w.width, w.height);
      /* 山体颗粒：碎石/裸岩斑点，确定性哈希，不闪烁；最终会被山地遮罩裁掉，
       * 只留在地形内部，避免整片山看起来像一块纯色阴影。 */
      const rr = (a, b) => {
        const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
        return v - Math.floor(v);
      };
      for (let i = 0; i < items.length; i++) {
        const s = items[i];
        const rx = s.rx || s.r, ry = s.ry || s.r;
        for (let k = 0; k < 16; k++) {
          const a = rr(i * 7 + k, k * 3.1 + i) * Math.PI * 2;
          const q = Math.sqrt(rr(k * 5.2 + i, i * 2.7 + k)) * 0.76;
          const px = s.x + Math.cos(a) * rx * q;
          const py = s.y + Math.sin(a) * ry * q;
          const sz = 1.0 + rr(i + k * 3, k + i * 2) * 3.2;
          tm.fillStyle = k % 3 === 0 ? 'rgba(214,205,183,0.16)' : 'rgba(58,60,52,0.15)';
          tm.beginPath();
          tm.ellipse(px, py, sz, sz * 0.58, a * 0.7, 0, Math.PI * 2);
          tm.fill();
        }
      }
      /* 低频高程明暗：把 biome.elev 的低分辨率场贴到山体上，
       * 高处偏亮、谷地偏暗，让“山”不只是一块均匀灰色剪纸。 */
      const b = w.terrain.biome;
      if (b && b.elev) {
        const ec = document.createElement('canvas');
        ec.width = b.gw; ec.height = b.gh;
        const ex = ec.getContext('2d');
        const img = ex.createImageData(b.gw, b.gh);
        const data = img.data;
        for (let i = 0; i < b.gw * b.gh; i++) {
          const e = b.elev[i];
          const light = 0.62 + (e - 0.5) * 0.55;
          const v = U.clamp(Math.round(light * 255), 80, 245);
          data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
        }
        ex.putImageData(img, 0, 0);
        tm.save();
        tm.globalCompositeOperation = 'multiply';
        tm.globalAlpha = 0.58;
        tm.drawImage(ec, 0, 0, b.gw, b.gh, 0, 0, w.width, w.height);
        tm.restore();
      }
      /* 按整片山地（group）画山脊，而不是给每个椭圆瓣单独打阴影：
       * 多个瓣只负责有机轮廓，山脊、受光面和背光坡脚按整片地形统一布置，
       * 这样看起来是连绵山地，不是一堆灰色气泡。 */
      const groups = new Map();
      for (let i = 0; i < items.length; i++) {
        const s = items[i];
        const key = s.group || ('m' + i);
        let g = groups.get(key);
        if (!g) { g = []; groups.set(key, g); }
        g.push(s);
      }
      tm.lineJoin = 'round';
      tm.lineCap = 'round';
      for (const [key, arr] of groups) {
        let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, cx = 0, cy = 0, span = 0;
        for (const s of arr) {
          const rx = s.rx || s.r, ry = s.ry || s.r;
          minX = Math.min(minX, s.x - rx); maxX = Math.max(maxX, s.x + rx);
          minY = Math.min(minY, s.y - ry); maxY = Math.max(maxY, s.y + ry);
          cx += s.x; cy += s.y; span += rx;
        }
        cx /= arr.length; cy /= arr.length;
        span /= arr.length;
        const sx = maxX - minX, sy = maxY - minY;
        const ang = (Math.abs(Math.floor(cx * 0.017 + cy * 0.031)) % 100) / 100 * Math.PI;
        const L = Math.max(sx, sy * 1.15) * 0.72;
        const H = Math.max(10, Math.min(sx, sy) * 0.30);
        /* 等高线：三圈随山体倾斜的同心地貌线，提供“坡面”而不是“气泡”的观感。 */
        tm.strokeStyle = 'rgba(74,76,66,0.16)';
        tm.lineWidth = Math.max(0.8, span * 0.010);
        for (let d = 1; d <= 3; d++) {
          const f = d * 0.23;
          tm.beginPath();
          tm.ellipse(cx, cy + H * 0.18, sx * f, sy * f * 0.78, ang * 0.35, 0, Math.PI * 2);
          tm.stroke();
        }
        const pts = [];
        const N = 8;
        for (let k = 0; k <= N; k++) {
          const u = -1 + 2 * k / N;
          const px = cx + Math.cos(ang) * u * L;
          const py = cy + Math.sin(ang) * u * L * 0.35 -
            (k % 2 === 0 ? H * 0.55 : H * 0.10) * (0.65 + 0.35 * Math.sin(k * 2.1 + arr.length));
          pts.push([px, py]);
        }
        /* 主山脊：深色底线 + 左上受光描边，形成有起伏的脊线。 */
        tm.strokeStyle = 'rgba(44,46,40,0.72)';
        tm.lineWidth = Math.max(2.2, span * 0.045);
        tm.beginPath();
        tm.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) {
          const a = pts[k - 1], b = pts[k];
          tm.quadraticCurveTo((a[0] + b[0]) / 2, Math.min(a[1], b[1]) - H * 0.22, b[0], b[1]);
        }
        tm.stroke();
        tm.strokeStyle = 'rgba(240,231,208,0.44)';
        tm.lineWidth = Math.max(1.3, span * 0.016);
        tm.beginPath();
        tm.moveTo(pts[0][0] - 2, pts[0][1] - 3);
        for (let k = 1; k < pts.length; k++) tm.lineTo(pts[k][0] - 2, pts[k][1] - 3);
        tm.stroke();
        /* 两条平行次脊，制造山体纵深，不闭合、不形成独立石头轮廓。 */
        tm.strokeStyle = 'rgba(64,67,58,0.30)';
        tm.lineWidth = Math.max(1, span * 0.022);
        for (let d = 1; d <= 2; d++) {
          const off = d * H * 0.55;
          tm.beginPath();
          tm.moveTo(pts[0][0] + Math.cos(ang + Math.PI / 2) * off * 0.5,
            pts[0][1] + Math.sin(ang + Math.PI / 2) * off * 0.5 + off * 0.35);
          for (let k = 1; k < pts.length; k++) {
            tm.lineTo(pts[k][0] + Math.cos(ang + Math.PI / 2) * off * 0.5,
              pts[k][1] + Math.sin(ang + Math.PI / 2) * off * 0.5 + off * 0.35);
          }
          tm.stroke();
        }
        /* 3 条从峰顶向坡脚散开的短坡线，只在山脊下方，像真实山体的沟谷。 */
        tm.strokeStyle = 'rgba(57,60,52,0.22)';
        tm.lineWidth = Math.max(1, span * 0.018);
        for (let k = 2; k < pts.length - 1; k += 2) {
          const q = pts[k];
          for (let d = -1; d <= 1; d += 2) {
            tm.beginPath();
            tm.moveTo(q[0], q[1]);
            tm.lineTo(q[0] + d * L * 0.16 + Math.cos(ang) * L * 0.10,
              q[1] + H * 0.85 + Math.sin(ang) * L * 0.10);
            tm.stroke();
          }
        }
      }
    } else {
      const sg = tm.createLinearGradient(0, 0, 0, w.height);
      sg.addColorStop(0, 'rgba(249,253,255,0.98)');
      sg.addColorStop(0.55, 'rgba(232,246,252,0.96)');
      sg.addColorStop(1, 'rgba(211,234,245,0.94)');
      tm.fillStyle = sg;
      tm.fillRect(0, 0, w.width, w.height);
      for (let i = 0; i < items.length; i++) {
        const s = items[i];
        if (!s.ice) continue;
        tm.strokeStyle = 'rgba(143,189,210,0.34)';
        tm.lineWidth = 1.3;
        for (let k = 0; k < 3; k++) {
          const a = k * 2.1 + i * 0.7;
          tm.beginPath();
          tm.moveTo(s.x + Math.cos(a) * s.rx * 0.05, s.y + Math.sin(a) * s.ry * 0.05);
          tm.lineTo(s.x + Math.cos(a + 0.28) * s.rx * 0.46, s.y + Math.sin(a + 0.28) * s.ry * 0.44);
          tm.lineTo(s.x + Math.cos(a + 0.55) * s.rx * 0.72, s.y + Math.sin(a + 0.55) * s.ry * 0.34);
          tm.stroke();
        }
      }
    }
    tm.setTransform(1, 0, 0, 1, 0, 0);
    tm.globalCompositeOperation = 'destination-in';
    tm.drawImage(soft, 0, 0);
    g.drawImage(tint, 0, 0, bw, bh, 0, 0, w.width, w.height);
  }

  /* 低分辨率 biome 场放大成底色：冷区偏蓝白、湿区偏绿、干区偏黄褐。 */
  function drawBiome(g, w) {
    const b = w.terrain.biome;
    if (!b) return;
    const c = document.createElement('canvas');
    c.width = b.gw; c.height = b.gh;
    const bc = c.getContext('2d');
    const img = bc.createImageData(b.gw, b.gh);
    const d = img.data;
    for (let i = 0; i < b.gw * b.gh; i++) {
      const cold = b.cold[i], wet = b.wet[i], dry = b.dry[i];
      const elev = b.elev ? b.elev[i] : 0.5;
      let r = 223, gg = 231, bl = 207;
      const wetMix = Math.max(0, (wet - 0.34) / 0.66) * 0.86;
      r += (168 - r) * wetMix; gg += (209 - gg) * wetMix; bl += (150 - bl) * wetMix;
      const dryMix = Math.max(0, (dry - 0.34) / 0.66) * 0.92 * (1 - cold * 0.50);
      r += (238 - r) * dryMix; gg += (216 - gg) * dryMix; bl += (154 - bl) * dryMix;
      const coldMix = Math.max(0, (cold - 0.34) / 0.66) * 0.98;
      r += (203 - r) * coldMix; gg += (226 - gg) * coldMix; bl += (244 - bl) * coldMix;
      /* 低频高程只做很淡的明暗：高处偏灰、低处偏青，
       * 让水/山落到“同一张地貌图”上，而不是和底色完全无关的贴片。 */
      const highMix = Math.max(0, (elev - 0.56) / 0.44) * 0.18;
      r += (188 - r) * highMix; gg += (182 - gg) * highMix; bl += (165 - bl) * highMix;
      const lowMix = Math.max(0, (0.44 - elev) / 0.44) * 0.16;
      r += (185 - r) * lowMix; gg += (215 - gg) * lowMix; bl += (198 - bl) * lowMix;
      d[i * 4] = r; d[i * 4 + 1] = gg; d[i * 4 + 2] = bl; d[i * 4 + 3] = 255;
    }
    bc.putImageData(img, 0, 0);
    g.save();
    g.imageSmoothingEnabled = true;
    g.drawImage(c, 0, 0, b.gw, b.gh, 0, 0, w.width, w.height);
    g.restore();
  }

  EV.Layers = {
    build(w) {
      const c = document.createElement('canvas');
      c.width = w.width;
      c.height = w.height;
      const g = c.getContext('2d');

      /* 先铺 biome 底色，再撒草点；这样“哪块冷/湿/干”是整片色块，
       * 不是靠水坑和雪原的圆自己表达。 */
      drawBiome(g, w);

      /* 草地：细碎草点，避免大片纯色和规则棋盘感；数量跟着世界面积走 */
      let seed = 1234567;
      const nDots = Math.max(2600, Math.min(18000, Math.round(w.width * w.height / 1475)));
      for (let i = 0; i < nDots; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const x = (seed % 100000) / 100000 * w.width;
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const y = (seed % 100000) / 100000 * w.height;
        const r = 0.8 + (seed % 100) / 100 * 2.2;
        g.fillStyle = 'rgba(118,146,94,0.10)';
        g.fillRect(x, y, r, r);
      }

      /* 冰雪、沼泽、山地与水都走“多瓣合并 + 柔边遮罩”，不再逐圆描边。
       * 山地先画，雪盖和湖水面覆盖其上，形成山坡→雪线→水岸的自然过渡。 */
      const swamps = w.terrain.swamps || [];
      buildOrganic(g, w, swamps, 'swamp');
      const mountains = w.terrain.mountains || w.terrain.rocks || [];
      buildOrganic(g, w, mountains, 'mountain');
      const snows = w.terrain.snow || [];
      buildOrganic(g, w, snows, 'snow');
      buildOrganic(g, w, w.terrain.puddles, 'puddle');

      return c;
    }
  };
})();
