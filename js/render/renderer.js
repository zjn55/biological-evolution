/* 演化 · 渲染（Canvas 2D）
 * 只画视口内对象；静止图层用离屏缓存；绘制顺序：
 * 背景 -> 水坑与山地 -> 尸体 -> 植物 -> 动物 -> 选中高亮与辅助圈。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  function rgb(a, b, t) {
    return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' +
      Math.round(a[1] + (b[1] - a[1]) * t) + ',' +
      Math.round(a[2] + (b[2] - a[2]) * t) + ')';
  }

  const DAY_COL = [240, 243, 233];
  const NIGHT_COL = [104, 114, 132];

  EV.Renderer = {
    create(canvas) {
      return {
        canvas: canvas,
        ctx: canvas.getContext('2d'),
        w: 0, h: 0, dpr: 1,
        layer: null, layerFor: null
      };
    },

    resize(r) {
      const cw = Math.max(1, r.canvas.clientWidth);
      const ch = Math.max(1, r.canvas.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      if (r.w === cw && r.h === ch && r.dpr === dpr) return;
      r.w = cw; r.h = ch; r.dpr = dpr;
      r.canvas.width = Math.round(cw * dpr);
      r.canvas.height = Math.round(ch * dpr);
    },

    build(r, w) {
      r.layer = EV.Layers.build(w);
      r.layerFor = w;
    },

    invalidate(r) {
      if (!r) return;
      r.layer = null;
      r.layerFor = null;
    },

    draw(r, w, cam, state) {
      if (!r.layer || r.layerFor !== w) EV.Renderer.build(r, w);
      const ctx = r.ctx;
      const cw = r.w, ch = r.h, zoom = cam.zoom;

      ctx.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      /* 昼夜底色 */
      let ln = 0;
      if (w && state.showSun) ln = EV.World.daylight(w) / 0.94;
      ctx.fillStyle = rgb(NIGHT_COL, DAY_COL, U.clamp01(ln));
      ctx.fillRect(0, 0, cw, ch);

      ctx.save();
      ctx.translate(cw / 2, ch / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-cam.x, -cam.y);
      ctx.imageSmoothingEnabled = true;

      if (r.layer) ctx.drawImage(r.layer, 0, 0);

      /* 地形笔刷预览：只在小范围里跟随鼠标，不改变真实地形 */
      if (state.hoverWorld && EV.UI.Tools.isTerrainTool(state.tool)) {
        const hx = state.hoverWorld.x, hy = state.hoverWorld.y;
        const br = U.clamp(Math.round(state.brushSize || 70), 16, 260);
        const isRock = state.tool === 'paintRock';
        const isPuddle = state.tool === 'paintPuddle';
        const isSnow = state.tool === 'paintSnow';
        ctx.save();
        ctx.setLineDash([5 / zoom, 4 / zoom]);
        ctx.lineWidth = 1.4 / zoom;
        ctx.strokeStyle = isRock ? 'rgba(90,96,102,0.85)'
          : (isPuddle ? 'rgba(52,124,160,0.90)' : (isSnow ? 'rgba(100,164,190,0.90)' : 'rgba(150,88,60,0.90)'));
        ctx.fillStyle = isRock ? 'rgba(140,146,150,0.14)'
          : (isPuddle ? 'rgba(110,190,220,0.16)' : (isSnow ? 'rgba(220,244,252,0.24)' : 'rgba(180,120,90,0.10)'));
        ctx.beginPath();
        ctx.arc(hx, hy, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (!isRock && !isPuddle && !isSnow) {
          ctx.strokeStyle = 'rgba(120,80,54,0.65)';
          ctx.beginPath();
          ctx.arc(hx, hy, Math.max(4, br * 0.45), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      const pad = 30;
      const x0 = cam.x - cw / (2 * zoom) - pad, x1 = cam.x + cw / (2 * zoom) + pad;
      const y0 = cam.y - ch / (2 * zoom) - pad, y1 = cam.y + ch / (2 * zoom) + pad;

      const sel = state.selection;
      const selType = sel ? sel.type : null;
      const selIdx = sel ? sel.idx : -1;

      /* ---- 尸体：方形，越老越淡越小 ---- */
      const cp = w.corpses;
      for (let i = 0; i < cp.cap; i++) {
        if (!cp.alive[i]) continue;
        const x = cp.x[i], y = cp.y[i];
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const ratio = U.clamp01(cp.nutrition[i] / Math.max(0.01, cp.init[i]));
        const size = 1.9 * Math.cbrt(cp.nutrition[i]) + 1.2 / zoom;
        ctx.globalAlpha = 0.25 + 0.75 * ratio;
        ctx.fillStyle = '#8b8577';
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
        ctx.strokeStyle = 'rgba(70,64,54,0.75)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(x - size / 2, y - size / 2, size, size);
        ctx.globalAlpha = 1;
      }

      /* ---- 种子：小菱形，飞散中的种子带方向拖影 ---- */
      const sd = w.seeds;
      for (let i = 0; i < sd.cap; i++) {
        if (!sd.alive[i]) continue;
        const x = sd.x[i], y = sd.y[i];
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const size = Math.max(1.2 / zoom, sd.r[i] * 1.3);
        const col = EV.Species.colorOf(w, sd.speciesId[i]);
        ctx.globalAlpha = sd.landed[i] ? 0.9 : 0.65;
        if (sd.flyT[i] > 0) {
          ctx.strokeStyle = col.fill;
          ctx.lineWidth = Math.max(0.6, size * 0.5);
          ctx.beginPath();
          ctx.moveTo(x - sd.vx[i] * 0.06, y - sd.vy[i] * 0.06);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        ctx.fillStyle = '#7a5a2e';
        ctx.beginPath();
        ctx.ellipse(x, y, size, size * 0.72, 0.65, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = col.fill;
        ctx.lineWidth = Math.max(0.5, 1.1 / zoom);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      /* ---- 植物：批量圆 ---- */
      const p = w.plants;
      let lastFill = '';
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        const x = p.x[i], y = p.y[i];
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const col = EV.Species.colorOf(w, p.speciesId[i]);
        if (col.fill !== lastFill) { ctx.fillStyle = col.fill; lastFill = col.fill; }
        const juv = p.age[i] < p.juvDays[i];
        /* 树形：树干高度由树干基因决定；树冠大小随“树冠营养 / 原本树冠上限”实时变化。
         * crownBase 保持出生时的基因冠幅，crownMax 是允许长大的 2 倍上限；
         * 冠幅线性到 2 倍时，渲染半径最多约 1.41 倍（面积 2 倍）。 */
        const crownLive = U.clamp(p.crown[i] / Math.max(1, p.crownBase[i]), 0, C.PLANT_CROWN_CAP_MULT);
        const crownScale = Math.sqrt(crownLive);
        const hPx = Math.max(2.0 / zoom, p.h[i] * 13.0 * (juv ? 0.7 : 1));
        const crownRef = p.r[i] * C.PLANT_CROWN * (juv ? 0.7 : 1) * crownScale;
        const totalH = Math.max(4.0 / zoom, hPx + crownRef * 1.55);
        const isShrub = p.crownShape[i] === 3;
        const aquatic = U.clamp(p.aquatic ? p.aquatic[i] : 0, 0, 1);
        const swampTol = U.clamp(p.swampTol ? p.swampTol[i] : 0, 0, 1);
        const waterForm = aquatic >= 0.55;
        const swampForm = !waterForm && swampTol >= 0.55;
        /* 水生植物几乎不表达树干：整株贴在水面，只留极短叶柄。
         * 沼泽植物只保留很短的基部，避免一棵普通大树突兀地插在湿地里。 */
        let trunkH = totalH * (isShrub ? 0.14 : 0.54);
        if (waterForm) trunkH = Math.max(0.35 / zoom, totalH * 0.012);
        else if (swampForm) trunkH = totalH * 0.13;
        const leafH = totalH - trunkH;
        const crown = Math.max(0.8 / zoom, leafH * 0.52);
        const trunkW = Math.max(1.1 / zoom, Math.min(6.5, p.r[i] * 0.34 * (juv ? 0.8 : 1)));
        const baseHalf = Math.max(0.85 / zoom, trunkW * 0.62);
        const topHalf = Math.max(0.55 / zoom, trunkW * 0.34);
        /* 树根：埋在地下的浅色根须，用来区分“树干/树根”三部分模型。 */
        ctx.strokeStyle = col.stroke;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = Math.max(0.6, trunkW * 0.20);
        for (let k = 0; k < 3; k++) {
          const dir = k === 0 ? -1 : 1;
          const len = trunkW * (1.2 + k * 0.55);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + dir * len, y + trunkW * (k === 0 ? 0.18 : 0.30));
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = col.stroke;
        ctx.beginPath();
        ctx.moveTo(x - baseHalf, y);
        /* 树干顶端伸进叶冠一点，避免树冠与树干之间出现细缝；上细下粗更像树。 */
        ctx.lineTo(x - topHalf, y - trunkH - crown * 0.15);
        ctx.lineTo(x + topHalf, y - trunkH - crown * 0.15);
        ctx.lineTo(x + baseHalf, y);
        ctx.closePath();
        ctx.fill();

        /* 树干刺：有效刺强超过伤害阈值才可见；越高大的树表达越少。
         * 小刺在画面里也会很小，且不触发伤害。 */
        if (!waterForm && p.thornEff[i] > C.THORN_HARMFUL) {
          const n = 2 + Math.round(6 * p.thornEff[i]);
          const len = Math.max(1.2 / zoom, trunkW * (0.55 + 0.85 * p.thornEff[i]));
          ctx.strokeStyle = col.stroke;
          ctx.lineWidth = Math.max(0.45 / zoom, trunkW * 0.12);
          for (let k = 0; k < n; k++) {
            const yy = y - trunkH * (0.10 + 0.80 * (k + 0.5) / n);
            const dir = k % 2 === 0 ? -1 : 1;
            ctx.beginPath();
            ctx.moveTo(x + dir * (k % 2 === 0 ? baseHalf : topHalf) * 0.55, yy);
            ctx.lineTo(x + dir * (baseHalf + len), yy - len * 0.42);
            ctx.stroke();
          }
        }
        if (crownLive > 0.01) {
          ctx.fillStyle = col.fill;
          if (waterForm) {
            /* 水生叶形：水面上铺开的椭圆浮叶 + 少量挺水小叶。
             * 不画高树干，整株看起来是“长在水里”，而不是一棵树浮在水面上。 */
            const pads = 3 + Math.round(aquatic * 3);
            for (let k = 0; k < pads; k++) {
              const ang = k / pads * U.TAU + 0.35;
              const rr = crown * (0.34 + 0.30 * (k % 2));
              const px = x + Math.cos(ang) * rr;
              const py = y - crown * 0.10 + Math.sin(ang) * rr * 0.42;
              ctx.beginPath();
              ctx.ellipse(px, py, crown * 0.46, crown * 0.25, ang * 0.35, 0, Math.PI * 2);
              ctx.fill();
            }
            /* 中心叶柄/小花：极短，强调不是树干。 */
            ctx.fillStyle = col.stroke;
            ctx.beginPath();
            ctx.ellipse(x, y - crown * 0.20, Math.max(0.5 / zoom, crown * 0.10),
              Math.max(0.8 / zoom, crown * 0.16), 0, 0, Math.PI * 2);
            ctx.fill();
          } else if (swampForm) {
            /* 沼泽叶形：从短基部抽出的细长挺水叶，像莎草/芦苇；
             * 叶尖略弯，和水面留出层次，不再用普通圆冠。 */
            const blades = 5 + Math.round(swampTol * 4);
            const baseY = y - trunkH;
            for (let k = 0; k < blades; k++) {
              const u = blades === 1 ? 0 : (k / (blades - 1) - 0.5);
              const bx = x + u * crown * 0.42;
              const tipX = bx + u * crown * 0.22;
              const tipY = baseY - totalH * (0.58 + 0.34 * ((k * 7) % blades) / blades);
              const half = Math.max(0.55 / zoom, crown * 0.075);
              ctx.beginPath();
              ctx.moveTo(bx - half, baseY);
              ctx.quadraticCurveTo(bx - half * 0.5, baseY - (baseY - tipY) * 0.55, tipX, tipY);
              ctx.quadraticCurveTo(bx + half * 0.5, baseY - (baseY - tipY) * 0.55, bx + half, baseY);
              ctx.closePath();
              ctx.fill();
            }
          } else if (p.crownShape[i] === 2) {
            /* 塔形/雪松冠：三层收窄的三角冠，层间留缝，像寒带针叶树。 */
            const apex = y - totalH;
            const base = y - trunkH;
            const tiers = 3;
            for (let k = 0; k < tiers; k++) {
              const top = apex + (base - apex) * (k / (tiers + 0.55));
              const bot = apex + (base - apex) * ((k + 1.35) / (tiers + 0.55));
              const half = crown * (0.48 + 0.60 * ((k + 1) / tiers));
              ctx.beginPath();
              ctx.moveTo(x, top);
              ctx.lineTo(x - half, Math.min(base, bot));
              ctx.lineTo(x + half, Math.min(base, bot));
              ctx.closePath();
              ctx.fill();
            }
          } else if (p.crownShape[i] === 1) {
            /* 三角叶冠：高度从树干顶到树顶，底边比叶高略宽。 */
            const apex = y - totalH;
            const base = y - trunkH;
            const half = crown * 1.06;
            ctx.beginPath();
            ctx.moveTo(x, apex);
            ctx.lineTo(x - half, base);
            ctx.lineTo(x + half, base);
            ctx.closePath();
            ctx.fill();
          } else if (p.crownShape[i] === 3) {
            /* 林下灌冠：矮树干，三团低矮宽冠几乎盖住树干，形成一丛灌木。 */
            const base = y - trunkH;
            const cw = crown * 1.25;
            ctx.beginPath();
            ctx.ellipse(x, base - cw * 0.34, cw * 0.92, cw * 0.52, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.ellipse(x - cw * 0.58, base - cw * 0.20, cw * 0.54, cw * 0.36, -0.18, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.ellipse(x + cw * 0.58, base - cw * 0.20, cw * 0.54, cw * 0.36, 0.18, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(x, y - trunkH - crown, crown, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (p.nutrition[i] < p.nutritionMax[i] * 0.3 || selType === 'plant' && selIdx === i) {
          ctx.strokeStyle = col.stroke;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.lineCap = 'butt';

      /* ---- 动物：圆 + 速度箭头 ---- */
      const a = w.animals;
      lastFill = '';
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        const x = a.x[i], y = a.y[i];
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const col = EV.Species.colorOf(w, a.speciesId[i]);
        if (col.fill !== lastFill) { ctx.fillStyle = col.fill; lastFill = col.fill; }
        const juv = a.age[i] < a.juvDays[i];
        const rr = Math.max(3.0 / zoom, a.r[i] * 1.7 * (juv ? 0.7 : 1));
        /* 栖息适应度：取身体结构里最高的一项作为“主导环境”，
         * 水/沼泽/雪/岩/陆分别用不同的外形附件表达，附件大小和透明度跟着适应度走。
         * 这里只读视觉数据，不改变任何移动、捕食或碰撞判定。 */
        const footV = U.clamp01(a.footAquatic ? a.footAquatic[i] : 0);
        const swampV = U.clamp01(a.swampAdapt ? a.swampAdapt[i] : 0);
        const snowAffV = U.clamp01(a.snowAffinity ? a.snowAffinity[i] : 0);
        const furV = U.clamp01(a.fur ? a.fur[i] : 0);
        const snowV = Math.max(snowAffV, furV * 0.85);
        const rockV = U.clamp01(a.rockAdapt ? a.rockAdapt[i] : 0);
        const landV = U.clamp(1 - 0.62 * footV - 0.58 * swampV - 0.30 * snowV - 0.25 * rockV, 0.12, 1);
        let habKey = 'land', habV = landV;
        if (footV > habV) { habKey = 'water'; habV = footV; }
        if (swampV > habV) { habKey = 'swamp'; habV = swampV; }
        if (snowV > habV) { habKey = 'snow'; habV = snowV; }
        if (rockV > habV) { habKey = 'rock'; habV = rockV; }
        let secondV = 0;
        const habScores = [footV, swampV, snowV, rockV, landV];
        for (let hk = 0; hk < habScores.length; hk++) {
          if (habScores[hk] < habV && habScores[hk] > secondV) secondV = habScores[hk];
        }
        /* 只给“明显专化”的个体加外形，避免把普通个体全画成一堆符号。 */
        const showHabShape = habV >= 0.72 && habV - secondV >= 0.16 && rr * zoom >= 7;
        /* 体形：按“肉食消化占比”连续变化——纯食草最圆，杂食介于中间，纯肉食最扁长。
         * 用占比而不是 meatD-plantD，是为了让 0.60/0.58 的杂食不会被差值抹平而误判成圆。
         * 只改视觉轮廓，碰撞半径仍用圆半径 r，不影响捕食距离。 */
        const plantD = a.digestPlant[i] || 0;
        const meatD = a.digestMeat[i] || 0;
        const totalD = plantD + meatD;
        const meatShare = totalD > 0.0001 ? meatD / totalD : 0;
        const carnBias = U.clamp((meatShare - 0.06) / 0.88, 0, 1);
        const ang = a.dir[i];
        const rx = rr * (1 + 0.45 * carnBias);
        let ry = rr * (1 - 0.22 * carnBias);
        /* 水面覆盖超过 45% 视为游泳：压扁身体、画环形水波和尾迹。
         * 这里只读取 64px 地表网格，不参与物理判定。 */
        const swim = EV.Terrain.surfaceAt(w.terrain, x, y).water > 0.45;
        if (swim) ry *= 0.78;

        if (swim && rr > 2.0) {
          ctx.save();
          ctx.globalAlpha = 0.38;
          ctx.strokeStyle = '#d7f0f7';
          ctx.lineWidth = Math.max(0.6, rr * 0.10);
          for (let wring = 0; wring < 2; wring++) {
            const wr = rr * (1.35 + wring * 0.32);
            ctx.beginPath();
            ctx.ellipse(x, y, wr * 1.22, wr * 0.62, ang, 0.25, Math.PI - 0.25);
            ctx.stroke();
          }
          ctx.globalAlpha = 0.26;
          ctx.beginPath();
          ctx.moveTo(x - Math.cos(ang) * rr * 1.2, y - Math.sin(ang) * rr * 1.2);
          ctx.lineTo(x - Math.cos(ang - 0.30) * rr * 2.1, y - Math.sin(ang - 0.30) * rr * 2.1);
          ctx.moveTo(x - Math.cos(ang) * rr * 1.2, y - Math.sin(ang) * rr * 1.2);
          ctx.lineTo(x - Math.cos(ang + 0.30) * rr * 2.1, y - Math.sin(ang + 0.30) * rr * 2.1);
          ctx.stroke();
          ctx.restore();
        }

        /* 栖息地外形：先画在身体后面的“鳍/桨尾/叶尾”，再从身体轮廓上叠“雪缘/岩壳”。
         * 形状只表主导栖息地；适应度越高，附件越长、越不透明。
         * 只对可见尺寸绘制，避免缩小时把世界变成一堆小符号。 */
        if (showHabShape) {
          if (habKey === 'water') {
            ctx.save();
            const alpha = 0.42 + 0.50 * habV;
            ctx.strokeStyle = 'rgba(62,155,210,' + alpha.toFixed(2) + ')';
            ctx.fillStyle = 'rgba(62,155,210,' + (alpha * 0.66).toFixed(2) + ')';
            ctx.lineWidth = Math.max(0.6, rr * 0.08);
            const fin = rr * (0.28 + 0.72 * habV);
            for (let side = -1; side <= 1; side += 2) {
              const sa = ang + side * Math.PI * 0.5;
              ctx.beginPath();
              ctx.moveTo(x + Math.cos(ang) * rr * 0.30 + Math.cos(sa) * rr * 0.30,
                y + Math.sin(ang) * rr * 0.30 + Math.sin(sa) * rr * 0.30);
              ctx.lineTo(x + Math.cos(sa) * (rx + fin) + Math.cos(ang) * rr * 0.25,
                y + Math.sin(sa) * (ry + fin) + Math.sin(ang) * rr * 0.25);
              ctx.lineTo(x - Math.cos(ang) * rr * 0.38 + Math.cos(sa) * rr * 0.24,
                y - Math.sin(ang) * rr * 0.38 + Math.sin(sa) * rr * 0.24);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            }
            /* 分叉尾：两条后掠的尾鳍，中间留缺口，区别于沼泽的整片桨尾。 */
            const tailLen = rr * (0.92 + 0.72 * habV);
            for (let side = -1; side <= 1; side += 2) {
              const ta = ang + Math.PI + side * 0.34;
              ctx.beginPath();
              ctx.moveTo(x - Math.cos(ang) * rr * 0.42, y - Math.sin(ang) * rr * 0.42);
              ctx.lineTo(x + Math.cos(ta) * tailLen, y + Math.sin(ta) * tailLen);
              ctx.lineTo(x - Math.cos(ang) * rr * 0.78 + Math.cos(ta + side * 0.30) * rr * 0.34,
                y - Math.sin(ang) * rr * 0.78 + Math.sin(ta + side * 0.30) * rr * 0.34);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            }
            ctx.restore();
          } else if (habKey === 'swamp') {
            ctx.save();
            const alpha = 0.34 + 0.50 * habV;
            ctx.strokeStyle = 'rgba(91,127,48,' + alpha.toFixed(2) + ')';
            ctx.fillStyle = 'rgba(91,127,48,' + (alpha * 0.55).toFixed(2) + ')';
            ctx.lineWidth = Math.max(0.6, rr * 0.08);
            const padL = rr * (0.95 + 0.55 * habV);
            const padW = rr * (0.36 + 0.30 * habV);
            const baseX = x - Math.cos(ang) * rr * 0.55;
            const baseY = y - Math.sin(ang) * rr * 0.55;
            const nx = Math.cos(ang + Math.PI * 0.5);
            const ny = Math.sin(ang + Math.PI * 0.5);
            /* 宽桨尾：两片外扩的大叶瓣，尾端中央留一个 V 形缺口。
             * 水的尾是窄分叉，陆地的尾是单叶，三者轮廓不混。 */
            ctx.beginPath();
            ctx.moveTo(baseX + nx * rr * 0.10, baseY + ny * rr * 0.10);
            ctx.lineTo(x - Math.cos(ang) * (rr * 0.55 + padL * 0.55) + nx * padW,
              y - Math.sin(ang) * (rr * 0.55 + padL * 0.55) + ny * padW);
            ctx.lineTo(x - Math.cos(ang) * (rr * 0.55 + padL) + nx * padW * 0.55,
              y - Math.sin(ang) * (rr * 0.55 + padL) + ny * padW * 0.55);
            ctx.lineTo(x - Math.cos(ang) * (rr * 0.55 + padL * 0.68),
              y - Math.sin(ang) * (rr * 0.55 + padL * 0.68));
            ctx.lineTo(x - Math.cos(ang) * (rr * 0.55 + padL) - nx * padW * 0.55,
              y - Math.sin(ang) * (rr * 0.55 + padL) - ny * padW * 0.55);
            ctx.lineTo(x - Math.cos(ang) * (rr * 0.55 + padL * 0.55) - nx * padW,
              y - Math.sin(ang) * (rr * 0.55 + padL * 0.55) - ny * padW);
            ctx.lineTo(baseX - nx * rr * 0.10, baseY - ny * rr * 0.10);
            ctx.closePath();
            ctx.fill(); ctx.stroke();
            /* 中脉：从根部连到 V 形缺口，强调这是整片桨尾。 */
            ctx.strokeStyle = 'rgba(58,84,30,' + (alpha * 0.80).toFixed(2) + ')';
            ctx.lineWidth = Math.max(0.5, rr * 0.05);
            ctx.beginPath();
            ctx.moveTo(baseX, baseY);
            ctx.lineTo(x - Math.cos(ang) * (rr * 0.55 + padL * 0.68),
              y - Math.sin(ang) * (rr * 0.55 + padL * 0.68));
            ctx.stroke();
            /* 蹼足：两条短分叉，只在放大到能看清时出现。 */
            if (rr >= 5.0) {
              for (let side = -1; side <= 1; side += 2) {
                const sa = ang + side * Math.PI * 0.5;
                const bx = x - Math.cos(ang) * rr * 0.34 + Math.cos(sa) * rr * 0.52;
                const by = y - Math.sin(ang) * rr * 0.34 + Math.sin(sa) * rr * 0.52;
                for (let toe = -1; toe <= 1; toe++) {
                  const ta = ang + Math.PI + side * Math.PI * 0.5 + toe * 0.34;
                  ctx.beginPath();
                  ctx.moveTo(bx, by);
                  ctx.lineTo(bx + Math.cos(ta) * rr * (0.48 + 0.22 * habV),
                    by + Math.sin(ta) * rr * (0.48 + 0.22 * habV));
                  ctx.stroke();
                }
              }
            }
            ctx.restore();
          } else if (habKey === 'land') {
            /* 陆地专化：一条短叶尾，和沼泽的宽桨尾、水的三角鳍区分开。 */
            ctx.save();
            const alpha = 0.35 + 0.55 * habV;
            ctx.strokeStyle = 'rgba(188,204,108,' + alpha.toFixed(2) + ')';
            ctx.fillStyle = 'rgba(188,204,108,' + (alpha * 0.72).toFixed(2) + ')';
            ctx.lineWidth = Math.max(0.55, rr * 0.07);
            const leaf = rr * (0.56 + 0.40 * habV);
            const cx = x - Math.cos(ang) * (rr * 0.80 + leaf * 0.50);
            const cy = y - Math.sin(ang) * (rr * 0.80 + leaf * 0.50);
            ctx.beginPath();
            ctx.ellipse(cx, cy, leaf, rr * (0.24 + 0.12 * habV), ang, 0, Math.PI * 2);
            ctx.fill(); ctx.stroke();
            /* 叶脉：一条深色中脉，让单叶尾不会和沼泽桨尾混淆。 */
            ctx.strokeStyle = 'rgba(70,88,35,' + (alpha * 0.85).toFixed(2) + ')';
            ctx.lineWidth = Math.max(0.5, rr * 0.05);
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang) * leaf * 0.92, cy + Math.sin(ang) * leaf * 0.92);
            ctx.lineTo(cx - Math.cos(ang) * leaf * 0.92, cy - Math.sin(ang) * leaf * 0.92);
            ctx.stroke();
            ctx.restore();
          }
        }

        /* 雄性小尾巴：只在繁殖期后仍保留的一小段尾尖，不影响栖息地外形。 */
        if (a.sex[i] === 1 && rr > 2.5) {
          const tail = rr * (1.55 + 0.40 * carnBias);
          ctx.strokeStyle = col.stroke;
          ctx.lineWidth = Math.max(0.7, rr * 0.20);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - Math.cos(ang) * tail, y - Math.sin(ang) * tail);
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = col.stroke;
        ctx.lineWidth = Math.max(0.8, rr * 0.14);
        ctx.stroke();

        /* 冰雪主导：白色雪缘 + 更长的白毛，和普通厚毛区分。 */
        if (showHabShape && habKey === 'snow') {
          ctx.save();
          ctx.strokeStyle = 'rgba(246,251,255,' + (0.20 + 0.58 * habV).toFixed(2) + ')';
          ctx.lineWidth = Math.max(0.7, rr * (0.06 + 0.10 * habV));
          ctx.beginPath();
          ctx.ellipse(x, y, rx + 0.5, ry + 0.5, ang, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        /* 岩地主导：背部一块三角岩板，不做整圈六边形，避免像齿轮。 */
        if (showHabShape && habKey === 'rock') {
          ctx.save();
          ctx.fillStyle = 'rgba(104,96,80,' + (0.20 + 0.35 * habV).toFixed(2) + ')';
          ctx.strokeStyle = 'rgba(70,64,53,' + (0.30 + 0.45 * habV).toFixed(2) + ')';
          ctx.lineWidth = Math.max(0.6, rr * 0.07);
          const pA0 = ang + Math.PI * 0.5;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(ang) * rr * 0.30, y + Math.sin(ang) * rr * 0.30);
          ctx.lineTo(x - Math.cos(ang) * rr * 0.55 + Math.cos(pA0) * rr * 0.62,
            y - Math.sin(ang) * rr * 0.55 + Math.sin(pA0) * rr * 0.62);
          ctx.lineTo(x - Math.cos(ang) * rr * 0.98, y - Math.sin(ang) * rr * 0.98);
          ctx.lineTo(x - Math.cos(ang) * rr * 0.55 - Math.cos(pA0) * rr * 0.62,
            y - Math.sin(ang) * rr * 0.55 - Math.sin(pA0) * rr * 0.62);
          ctx.closePath();
          ctx.fill(); ctx.stroke();
          ctx.restore();
        }

        /* 皮毛：毛越厚，身体外缘的短毛越明显；只在放大到看得见时画。 */
        const fur = a.fur ? U.clamp01(a.fur[i]) : 0;
        if (fur > 0.18 && rr > 2.2) {
          ctx.save();
          ctx.globalAlpha = 0.18 + 0.34 * fur;
          ctx.strokeStyle = showHabShape && habKey === 'snow'
            ? 'rgba(246,250,255,' + (0.35 + 0.45 * fur).toFixed(2) + ')'
            : col.stroke;
          ctx.lineWidth = Math.max(0.55, rr * 0.08);
          const nFur = showHabShape && habKey === 'snow' ? 10 : 8;
          for (let k = 0; k < nFur; k++) {
            const fa = ang + k / nFur * Math.PI * 2;
            const px = x + Math.cos(fa) * rx * 0.92;
            const py = y + Math.sin(fa) * ry * 0.92;
            const fl = rr * (0.24 + 0.34 * fur);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + Math.cos(fa) * fl, py + Math.sin(fa) * fl);
            ctx.stroke();
          }
          ctx.restore();
        }

        /* 速度箭头（短一点；箭头尖表示朝向） */
        const spd = EV.Aging.speedNow(w, i);
        const len = rr * (0.35 + spd / 300);
        ctx.strokeStyle = col.stroke;
        ctx.lineWidth = Math.max(0.7, rr * 0.20);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * (rr + len), y + Math.sin(ang) * (rr + len));
        ctx.stroke();
        const tx = x + Math.cos(ang) * (rr + len), ty = y + Math.sin(ang) * (rr + len);
        const hl = Math.max(2, rr * 0.55);
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - Math.cos(ang - 0.45) * hl, ty - Math.sin(ang - 0.45) * hl);
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - Math.cos(ang + 0.45) * hl, ty - Math.sin(ang + 0.45) * hl);
        ctx.stroke();

        /* 受伤 / 高亮描边 */
        if (a.hp[i] < a.hpMax[i] * 0.85 || a.hurt[i] > 0) {
          ctx.strokeStyle = a.hurt[i] > 0 ? '#c0392b' : 'rgba(40,40,30,0.8)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
          ctx.stroke();
        }

        /* 进食倒计时圆环：吃一口后从 0 开始填充，填满才是下一口；
         * 旧版直接画剩余时间，刚咬完就接近满环，看起来像“进度一开始就很多”。 */
        if (a.eatT[i] > 0) {
          const p = 1 - U.clamp(a.eatT[i] / Math.max(0.01, a.eatMax[i] || C.EAT_DWELL), 0, 1);
          const er = Math.max(rr + 3.5, a.r[i] + 5);
          ctx.save();
          ctx.strokeStyle = 'rgba(190, 132, 42, 0.92)';
          ctx.lineWidth = Math.max(1.2, 1.8 / Math.max(1, zoom * 0.35));
          ctx.beginPath();
          ctx.arc(x, y, er, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
          ctx.stroke();
          ctx.restore();
        }

        /* 性别不再画小圆点：雄性靠身后的小尾巴区分，雌性没有尾巴 */
      }

      /* ---- 选中高亮 ---- */
      if (selType === 'plant' && selIdx >= 0 && p.alive[selIdx]) {
        const x = p.x[selIdx], y = p.y[selIdx];
        ctx.strokeStyle = '#1c6dd0';
        ctx.lineWidth = 2 / zoom;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(6, p.r[selIdx] + 4), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(28,109,208,0.45)';
        ctx.lineWidth = 1.2 / zoom;
        ctx.beginPath();
        ctx.arc(x, y, EV.P.ringRadius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (selType === 'animal' && selIdx >= 0 && a.alive[selIdx]) {
        const x = a.x[selIdx], y = a.y[selIdx];
        const hpR = a.hp[selIdx] / Math.max(1, a.hpMax[selIdx]);
        let vr = EV.Aging.vision(w, selIdx) * (1 - 0.75 * (1 - hpR));
        const role = EV.Species.roleAt(w, 1, selIdx);
        if (role === 2 || role === 3) vr *= EV.P.predatorVision;
        vr = Math.max(1, vr);
        const sr = Math.max(1, EV.Aging.scent(w, selIdx));
        const cr = a.commRange[selIdx] || 0;
        const zf = Math.max(0.1, zoom);
        ctx.save();
        ctx.setLineDash([6 / zf, 4 / zf]);
        ctx.lineWidth = 1.5 / zf;
        ctx.strokeStyle = 'rgba(28,109,208,0.55)';
        ctx.beginPath();
        ctx.arc(x, y, vr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(211,126,32,0.50)';
        ctx.beginPath();
        ctx.arc(x, y, sr, 0, Math.PI * 2);
        ctx.stroke();
        if (cr > 0) {
          ctx.strokeStyle = 'rgba(143,111,201,0.60)';
          ctx.beginPath();
          ctx.arc(x, y, cr, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        ctx.strokeStyle = '#1c6dd0';
        ctx.lineWidth = 2 / zoom;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(7, a.r[selIdx] + 5), 0, Math.PI * 2);
        ctx.stroke();

        /* 目的地/攻击目标连线：只画选中个体，避免影响群体观察。
         * 逃跑时 tx/ty 是威胁位置，画成“背向威胁的短箭头”，不再画
         * 一条朝捕食者前进的线；其余目标画到真实目标点。 */
        const gi = EV.Behavior.goalInfo(w, selIdx);
        if (gi.kind) {
          ctx.save();
          const zf = Math.max(0.1, zoom);
          if (gi.kind === EV.Behavior.GK.FLEE) {
            const ex = x + Math.cos(a.dir[selIdx]) * Math.max(42, a.r[selIdx] + 34);
            const ey = y + Math.sin(a.dir[selIdx]) * Math.max(42, a.r[selIdx] + 34);
            ctx.setLineDash([5 / zf, 3 / zf]);
            ctx.lineWidth = 1.4 / zf;
            ctx.strokeStyle = 'rgba(211,126,32,0.85)';
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath(); ctx.moveTo(ex, ey);
            ctx.lineTo(ex - Math.cos(a.dir[selIdx] - 0.45) * 7 / zf,
              ey - Math.sin(a.dir[selIdx] - 0.45) * 7 / zf);
            ctx.moveTo(ex, ey);
            ctx.lineTo(ex - Math.cos(a.dir[selIdx] + 0.45) * 7 / zf,
              ey - Math.sin(a.dir[selIdx] + 0.45) * 7 / zf);
            ctx.stroke();
          } else if (!a.goalDone[selIdx] && gi.dist > 2) {
            ctx.setLineDash([6 / zf, 4 / zf]);
            ctx.lineWidth = 1.3 / zf;
            ctx.strokeStyle = gi.kind === EV.Behavior.GK.HUNT ?
              'rgba(192,57,43,0.80)' : 'rgba(31,122,111,0.78)';
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(gi.x, gi.y); ctx.stroke();
            ctx.setLineDash([]);
            const rr = Math.max(5, 7 / zf);
            ctx.lineWidth = 1.8 / zf;
            ctx.beginPath(); ctx.arc(gi.x, gi.y, rr, 0, Math.PI * 2); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(gi.x - rr, gi.y); ctx.lineTo(gi.x + rr, gi.y);
            ctx.moveTo(gi.x, gi.y - rr); ctx.lineTo(gi.x, gi.y + rr);
            ctx.stroke();
          }
          ctx.restore();
        }
        if (gi.attackIdx >= 0 && a.alive[gi.attackIdx]) {
          const tx2 = a.x[gi.attackIdx], ty2 = a.y[gi.attackIdx];
          ctx.save();
          ctx.setLineDash([4 / Math.max(0.1, zoom), 3 / Math.max(0.1, zoom)]);
          ctx.lineWidth = 1.6 / Math.max(0.1, zoom);
          ctx.strokeStyle = 'rgba(192,57,43,0.92)';
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx2, ty2); ctx.stroke();
          ctx.restore();
        }
      } else if (selType === 'corpse' && selIdx >= 0 && w.corpses.alive[selIdx]) {
        const x = w.corpses.x[selIdx], y = w.corpses.y[selIdx];
        ctx.strokeStyle = '#1c6dd0';
        ctx.lineWidth = 2 / zoom;
        ctx.strokeRect(x - 10, y - 10, 20, 20);
      } else if (selType === 'seed' && selIdx >= 0 && w.seeds.alive[selIdx]) {
        const x = w.seeds.x[selIdx], y = w.seeds.y[selIdx];
        ctx.strokeStyle = '#1c6dd0';
        ctx.lineWidth = 2 / zoom;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(6, w.seeds.r[selIdx] + 4), 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();

      /* 季候色 + 天气粒子：屏幕空间，不随镜头缩放。 */
      EV.Renderer.weather(ctx, r, w, state);

      /* 夜间压暗（不是全黑） */
      if (state.showSun && state.showNight) {
        const dark = 1 - U.clamp01(ln);
        if (dark > 0.05) {
          ctx.fillStyle = 'rgba(34,48,74,' + (0.42 * dark).toFixed(3) + ')';
          ctx.fillRect(0, 0, cw, ch);
        }
      }

      /* 选中个体的读数标签（屏幕坐标，不挡主体） */
      if (selType === 'animal' && selIdx >= 0 && a.alive[selIdx]) {
        EV.Renderer.label(ctx, r, cam, a.x[selIdx], a.y[selIdx],
          EV.Behavior.intentName(a.intent[selIdx]) + ' · ' + Math.round(a.sat[selIdx]) + '/100');
      } else if (selType === 'plant' && selIdx >= 0 && p.alive[selIdx]) {
        EV.Renderer.label(ctx, r, cam, p.x[selIdx], p.y[selIdx],
          '份额 ' + (p.share[selIdx] * 100).toFixed(0) + '%');
      }
    },

    /* 天气与季节的屏幕空间表现。只做视觉，不参与模拟。 */
    weather(ctx, r, w, state) {
      if (!w || !EV.Climate) return;
      const cw = r.w, ch = r.h;
      const season = EV.Climate.season(w);
      const kind = EV.Climate.precipitationKind(w);
      const weather = EV.Climate.weather(w);
      const t = w.time;

      if (season && season.tint) {
        ctx.fillStyle = season.tint;
        ctx.fillRect(0, 0, cw, ch);
      }

      if (kind === 'rain') {
        ctx.save();
        ctx.strokeStyle = 'rgba(170, 212, 236, 0.52)';
        ctx.lineWidth = 1.25;
        const n = Math.min(150, Math.max(48, Math.round(cw * ch / 13000)));
        for (let i = 0; i < n; i++) {
          const speed = 240 + (i % 5) * 26;
          const x = (i * 73 + t * 34) % (cw + 36) - 18;
          const y = (i * 47 + t * speed) % (ch + 42) - 21;
          const len = 10 + (i % 4) * 4;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - 3.2, y + len);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(65, 102, 132, 0.075)';
        ctx.fillRect(0, 0, cw, ch);
        ctx.restore();
      } else if (kind === 'snow') {
        ctx.save();
        const n = Math.min(130, Math.max(36, Math.round(cw * ch / 17000)));
        for (let i = 0; i < n; i++) {
          const x = (i * 89 + Math.sin(t * 0.12 + i) * 14) % (cw + 22) - 10;
          const y = (i * 61 + t * (54 + (i % 4) * 11)) % (ch + 24) - 12;
          const rr = 1.1 + (i % 3) * 0.7;
          ctx.fillStyle = 'rgba(244, 250, 255, ' + (0.48 + (i % 4) * 0.10).toFixed(2) + ')';
          ctx.beginPath();
          ctx.arc(x, y, rr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(190, 219, 238, 0.065)';
        ctx.fillRect(0, 0, cw, ch);
        ctx.restore();
      } else if (weather && weather.key === 'drought') {
        ctx.save();
        ctx.strokeStyle = 'rgba(235, 174, 92, 0.16)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 18; i++) {
          const y = (i * 53 + t * 18) % ch;
          const x = (i * 127 + Math.sin(t * 0.18 + i) * 32) % cw;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + 24, y - 5, x + 48, y + 1);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(220, 150, 62, 0.045)';
        ctx.fillRect(0, 0, cw, ch);
        ctx.restore();
      }
    },

    label(ctx, r, cam, wx, wy, text) {
      const s = EV.Camera.toScreen(cam, wx, wy, r.w, r.h);
      ctx.font = '11px "Microsoft YaHei", system-ui, sans-serif';
      const tw = ctx.measureText(text).width;
      let x = s.x + 10, y = s.y - 12;
      if (x + tw > r.w - 6) x = s.x - tw - 10;
      if (y < 12) y = s.y + 20;
      ctx.fillStyle = 'rgba(20,24,30,0.72)';
      ctx.fillRect(x - 4, y - 10, tw + 8, 15);
      ctx.fillStyle = '#e8edf2';
      ctx.fillText(text, x, y + 1);
    }
  };
})();
