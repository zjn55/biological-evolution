/* 演化 · 地形：水坑、山地、环境湿度（§2）
 * 水坑水量恒定无限，取水不扣库存；湿度只由"离水坑的距离"决定。
 * 山地是一整片可通行的起伏地形，不再是独立的大石块。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const SURF_OUT = { water: 0, rock: 0, snow: 0, swamp: 0 };
  const STEER_W = new Float64Array(5);

  /* 点到线段的最近距离平方：视线遮挡、避障探测共用。 */
  function segCircleHit(x1, y1, x2, y2, cx, cy, r) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 1e-9 ? ((cx - x1) * dx + (cy - y1) * dy) / len2 : 0;
    t = U.clamp(t, 0, 1);
    const px = x1 + dx * t, py = y1 + dy * t;
    const ddx = cx - px, ddy = cy - py;
    return ddx * ddx + ddy * ddy <= r * r;
  }

  /* ---------- 低频噪声：只用来决定“哪一块偏冷/偏湿/偏干”，不参与逐帧模拟 ---------- */
  function hash2(ix, iy, seed) {
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function noise2(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
    return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
  }

  function fbm(x, y, seed, octaves) {
    let v = 0, amp = 0.5, sum = 0;
    for (let k = 0; k < octaves; k++) {
      v += amp * noise2(x, y, seed + k * 131);
      sum += amp;
      x = x * 2.03 + 11.7;
      y = y * 2.03 - 7.3;
      amp *= 0.5;
    }
    return sum > 0 ? v / sum : 0;
  }

  /* 噪声地形：先算一张低分辨率“地形分数图”，再按分位数取阈值，
   * 最后用相互重叠的小圆/椭圆去填充同一片连通噪声区。
   * 这样地形不是随机撒点，也不是一颗颗完整圆，而是有连续山脊/湖岸的噪声块。 */
  function scoreThreshold(scores, keepRatio) {
    const a = Array.from(scores).sort((x, y) => x - y);
    const q = U.clamp(1 - keepRatio, 0, 1);
    return a[U.clamp(Math.floor(q * Math.max(0, a.length - 1)), 0, a.length - 1)];
  }

  /* 去掉只有一个邻居的孤立像元；保留真正连成片的噪声块。 */
  function despeckle(mask, gw, gh) {
    const out = new Uint8Array(mask.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const k = y * gw + x;
        if (!mask[k]) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && mask[ny * gw + nx]) n++;
          }
        }
        if (n >= 2) out[k] = 1;
      }
    }
    return out;
  }

  /* 4 邻接连通块标记；同一块的填充瓣共享一个 group，
   * 山脊渲染才能按整片山而不是按单个圆去画。 */
  function labelMask(mask, gw, gh) {
    const labels = new Int32Array(mask.length);
    const queue = new Int32Array(mask.length);
    let next = 1;
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || labels[start]) continue;
      let head = 0, tail = 0;
      queue[tail++] = start;
      labels[start] = next;
      while (head < tail) {
        const k = queue[head++];
        const x = k % gw, y = (k / gw) | 0;
        if (x > 0) { const q = k - 1; if (mask[q] && !labels[q]) { labels[q] = next; queue[tail++] = q; } }
        if (x + 1 < gw) { const q = k + 1; if (mask[q] && !labels[q]) { labels[q] = next; queue[tail++] = q; } }
        if (y > 0) { const q = k - gw; if (mask[q] && !labels[q]) { labels[q] = next; queue[tail++] = q; } }
        if (y + 1 < gh) { const q = k + gw; if (mask[q] && !labels[q]) { labels[q] = next; queue[tail++] = q; } }
      }
      next++;
    }
    return labels;
  }

  function addNoiseShapes(t, mask, gw, gh, cw, ch, seed, kind) {
    const labels = labelMask(mask, gw, gh);
    const prefix = kind === 'water' ? 'ntw' : kind === 'mountain' ? 'ntm' :
      kind === 'snow' ? 'nts' : 'ntg';
    const base = Math.min(cw, ch);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const k = y * gw + x;
        if (!mask[k]) continue;
        const group = prefix + labels[k];
        const hx = hash2(x, y, seed ^ 0x68bc21eb);
        const hy = hash2(x, y, seed ^ 0x2f6b1a3d);
        const hr = hash2(x, y, seed ^ 0x51ed270b);
        const jx = (hx - 0.5) * cw * 0.26;
        const jy = (hy - 0.5) * ch * 0.26;
        if (kind === 'water') {
          const r = base * (0.90 + hr * 0.16);
          t.puddles.push({
            x: U.clamp((x + 0.5) * cw + jx, r, t.width - r),
            y: U.clamp((y + 0.5) * ch + jy, r, t.height - r),
            r: r, group: group, kind: 'lake'
          });
        } else if (kind === 'mountain') {
          const rx = cw * (0.92 + hr * 0.14);
          const ry = ch * (0.88 + hr * 0.14);
          t.mountains.push({
            x: U.clamp((x + 0.5) * cw + jx, rx, t.width - rx),
            y: U.clamp((y + 0.5) * ch + jy, ry, t.height - ry),
            r: Math.min(rx, ry) * 0.76, rx: rx, ry: ry,
            group: group, mountain: 1
          });
        } else if (kind === 'snow') {
          const rx = cw * (0.98 + hr * 0.08);
          const ry = ch * (0.76 + hr * 0.12);
          t.snow.push({
            x: U.clamp((x + 0.5) * cw + jx, rx, t.width - rx),
            y: U.clamp((y + 0.5) * ch + jy, ry, t.height - ry),
            rx: rx, ry: ry, ice: 1, group: group
          });
        } else {
          const rx = cw * (0.98 + hr * 0.10);
          const ry = ch * (0.78 + hr * 0.12);
          t.swamps.push({
            x: U.clamp((x + 0.5) * cw + jx, rx, t.width - rx),
            y: U.clamp((y + 0.5) * ch + jy, ry, t.height - ry),
            rx: rx, ry: ry, group: group
          });
        }
      }
    }
  }


  function fieldAt(arr, gw, gh, cw, ch, x, y) {
    const fx = U.clamp(x / cw - 0.5, 0, gw - 1);
    const fy = U.clamp(y / ch - 0.5, 0, gh - 1);
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const ix2 = Math.min(gw - 1, ix + 1), iy2 = Math.min(gh - 1, iy + 1);
    const tx = fx - ix, ty = fy - iy;
    const a = arr[iy * gw + ix], b = arr[iy * gw + ix2];
    const c = arr[iy2 * gw + ix], d = arr[iy2 * gw + ix2];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  EV.Terrain = {
    create(width, height, rng) {
      const t = { width: width, height: height, puddles: [], mountains: [], snow: [], swamps: [] };
      /* 旧代码/旧存档仍可能读 t.rocks；它只作为 mountains 的别名，不再有独立石头模型。 */
      t.rocks = t.mountains;

      /* 地形全部使用独立随机流：生成多少块水/雪/石头，不消耗 world.rng，
       * 否则换一套地形就会连带改变动物出生性别和基因序列。 */
      const baseSeed = (rng && rng.seed != null ? rng.seed : 20261120) >>> 0;
      EV.Terrain.buildBiome(t, baseSeed ^ 0x2f6b1a3d);

      /* 当前正式生成：噪声分数图 → 连通阈值 → 用重叠瓣填充。
       * 不再随机撒湖心或手写山瓣；所有地形都由同一张低频噪声图决定。 */
      EV.Terrain.buildNoiseTerrain(t, baseSeed);
      t.humidity = function (x, y) { return EV.Terrain.humidityOf(t, x, y); };
      return t;


    },

    buildNoiseTerrain(t, seed) {
      seed = (seed == null ? 20261120 : seed) >>> 0;
      const cell = U.clamp(Math.round(Math.min(t.width, t.height) / 22), 80, 160);
      const gw = Math.max(4, Math.ceil(t.width / cell));
      const gh = Math.max(3, Math.ceil(t.height / cell));
      const cw = t.width / gw, ch = t.height / gh;
      const n = gw * gh;
      const waterScore = new Float32Array(n);
      const mountainScore = new Float32Array(n);
      const swampScore = new Float32Array(n);
      const snowScore = new Float32Array(n);
      const nrng = EV.RNG.create((seed ^ 0x9e3779b9) >>> 0);
      const wantSwamp = nrng.next() < 0.78;
      const wantSnow = nrng.next() < 0.72;
      const waterKeep = U.clamp(0.065 + nrng.range(-0.012, 0.012), 0.045, 0.095);
      const mountainKeep = U.clamp(0.12 + nrng.range(-0.018, 0.018), 0.085, 0.155);
      const swampKeep = U.clamp(0.070 + nrng.range(-0.012, 0.012), 0.045, 0.095);
      const snowKeep = U.clamp(0.080 + nrng.range(-0.014, 0.014), 0.050, 0.105);

      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          const wx = (x + 0.5) * cw, wy = (y + 0.5) * ch;
          const b = EV.Terrain.biomeAt(t, wx, wy);
          const e = b.elev == null ? 0.5 : b.elev;
          const wet = b.wet, dry = b.dry, cold = b.cold;
          const k = y * gw + x;
          /* 水优先看低洼，其次看湿区；山看高地 + 干区；雪看冷区。
           * 加一点低频哈希抖动，避免阈值把边界切得像等高线台阶。 */
          const jitter = (hash2(x, y, seed ^ 0x243f6a88) - 0.5) * 0.035;
          waterScore[k] = (1 - e) * 1.55 + wet * 0.95 - dry * 0.32 + jitter;
          mountainScore[k] = e * 1.65 + dry * 0.55 - wet * 0.24 + jitter;
          swampScore[k] = (1 - e) * 0.82 + wet * 1.25 - dry * 0.18 + jitter;
          snowScore[k] = cold * 1.55 + e * 0.20 - wet * 0.14 + jitter;
        }
      }

      const waterT = scoreThreshold(waterScore, waterKeep);
      const mountainT = scoreThreshold(mountainScore, mountainKeep);
      const swampT = scoreThreshold(swampScore, swampKeep);
      const snowT = scoreThreshold(snowScore, snowKeep);
      const waterMask = new Uint8Array(n);
      const mountainMask = new Uint8Array(n);
      const swampMask = new Uint8Array(n);
      const snowMask = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        if (waterScore[k] >= waterT) waterMask[k] = 1;
      }
      let water = despeckle(waterMask, gw, gh);
      if (!water.some(v => v)) {
        let best = 0;
        for (let k = 1; k < n; k++) if (waterScore[k] > waterScore[best]) best = k;
        water[best] = 1;
      }
      for (let k = 0; k < n; k++) {
        if (!water[k] && mountainScore[k] >= mountainT) mountainMask[k] = 1;
      }
      let mountain = despeckle(mountainMask, gw, gh);
      if (!mountain.some(v => v)) {
        let best = -1;
        for (let k = 0; k < n; k++) {
          if (water[k]) continue;
          if (best < 0 || mountainScore[k] > mountainScore[best]) best = k;
        }
        if (best >= 0) mountain[best] = 1;
      }
      if (wantSwamp) {
        for (let k = 0; k < n; k++) {
          if (!water[k] && !mountain[k] && swampScore[k] >= swampT) swampMask[k] = 1;
        }
      }
      const swamp = wantSwamp ? despeckle(swampMask, gw, gh) : null;
      if (wantSnow) {
        for (let k = 0; k < n; k++) {
          if (!water[k] && (!swamp || !swamp[k]) && snowScore[k] >= snowT) snowMask[k] = 1;
        }
      }
      const snow = wantSnow ? despeckle(snowMask, gw, gh) : null;

      addNoiseShapes(t, water, gw, gh, cw, ch, seed, 'water');
      addNoiseShapes(t, mountain, gw, gh, cw, ch, seed, 'mountain');
      if (swamp) addNoiseShapes(t, swamp, gw, gh, cw, ch, seed, 'swamp');
      if (snow) addNoiseShapes(t, snow, gw, gh, cw, ch, seed, 'snow');
      t.kinds = ['water'].concat(swamp ? ['swamp'] : [], snow ? ['snow'] : [], ['mountain']);
      t.noise = { gw: gw, gh: gh, cw: cw, ch: ch, water: water, mountain: mountain, swamp: swamp, snow: snow };
      t.surfaceDirty = true;
      return t;
    },

    /* 建立低分辨率生物群系场：cold / wet / dry / elev 四张 Float32 网格。
     * 温度、湿度、底色和初始物种选址都读这套场；改尺寸或读档时可重建。 */
    buildBiome(t, seed) {
      seed = (seed == null ? 20261120 : seed) >>> 0;
      const gw = U.clamp(Math.round(t.width / 118), 18, 72);
      const gh = U.clamp(Math.round(t.height / 118), 12, 48);
      const cw = t.width / gw, ch = t.height / gh;
      const cold = new Float32Array(gw * gh);
      const wet = new Float32Array(gw * gh);
      const dry = new Float32Array(gw * gh);
      const elev = new Float32Array(gw * gh);
      const ice = {
        x: t.width * (0.31 + (hash2(3, 11, seed) - 0.5) * 0.08),
        y: t.height * (0.16 + (hash2(5, 17, seed) - 0.5) * 0.05),
        rx: t.width * 0.30,
        ry: t.height * 0.21
      };
      let cSum = 0, wSum = 0, dSum = 0;
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          const wx = (x + 0.5) * cw, wy = (y + 0.5) * ch;
          const nc = fbm(wx * 0.0021, wy * 0.0021, seed ^ 0x1a2b3c4d, 4);
          const nw = fbm(wx * 0.0029 + 31.7, wy * 0.0029 + 7.3, seed ^ 0x51ed270b, 3);
          const nd = fbm(wx * 0.0031 - 17.2, wy * 0.0031 + 21.5, seed ^ 0x7f4a7c15, 3);
          const ne = fbm(wx * 0.0018 + 4.1, wy * 0.0018 - 3.7, seed ^ 0x243f6a88, 5);
          const dx = (wx - ice.x) / Math.max(1, ice.rx);
          const dy = (wy - ice.y) / Math.max(1, ice.ry);
          const blob = Math.exp(-((dx * dx + dy * dy) * 1.65));
          const c = U.clamp(0.34 + (nc - 0.5) * 1.35 + blob * 1.05, 0, 1);
          const w = U.clamp(0.20 + (nw - 0.46) * 2.35, 0, 1);
          const d = U.clamp(0.16 + (nd - 0.48) * 2.45 + (1 - w) * 0.10 - c * 0.24, 0, 1);
          const e = U.clamp(0.50 + (ne - 0.50) * 1.62, 0, 1);
          const k = y * gw + x;
          cold[k] = c; wet[k] = w; dry[k] = d; elev[k] = e;
          cSum += c; wSum += w; dSum += d;
        }
      }
      t.biome = {
        gw: gw, gh: gh, cw: cw, ch: ch, cold: cold, wet: wet, dry: dry, elev: elev, ice: ice,
        coldPct: cSum / (gw * gh), wetPct: wSum / (gw * gh), dryPct: dSum / (gw * gh)
      };
      return t.biome;
    },

    biomeAt(t, x, y) {
      const b = t.biome;
      if (!b) return { cold: 0, wet: 0, dry: 0, elev: 0.5 };
      return {
        cold: fieldAt(b.cold, b.gw, b.gh, b.cw, b.ch, x, y),
        wet: fieldAt(b.wet, b.gw, b.gh, b.cw, b.ch, x, y),
        dry: fieldAt(b.dry, b.gw, b.gh, b.cw, b.ch, x, y),
        elev: fieldAt(b.elev, b.gw, b.gh, b.cw, b.ch, x, y)
      };
    },

    /* ---------- 编辑地形：给绘制工具用的增删接口 ---------- */
    /* 绘制山地：和湖泊/雪原一样由一个主瓣 + 多个重叠瓣组成，
     * 清理由 group 一次删掉整片，不会留下零散石块。 */
    addMountain(t, x, y, r) {
      r = U.clamp(r, 28, 320);
      const seq = (t.editSeq = (t.editSeq || 0) + 1);
      const arng = EV.RNG.create(((Math.floor(x) * 73856093) ^ (Math.floor(y) * 19349663) ^
        (seq * 83492791)) >>> 0);
      const group = 'em' + (t.editToken || (t.editToken = (Math.random() * 1e9) | 0)) + '_' + seq;
      const main = {
        x: U.clamp(x, r * 0.9, t.width - r * 0.9),
        y: U.clamp(y, r * 0.78, t.height - r * 0.78),
        r: r * 0.70, rx: r * 0.92, ry: r * 0.76, group: group, mountain: 1
      };
      t.mountains.push(main);
      t.surfaceDirty = true;
      const lobes = 5 + arng.int(4);
      for (let k = 0; k < lobes; k++) {
        const ang = k / lobes * U.TAU + arng.range(-0.28, 0.28);
        const reach = r * arng.range(0.44, 0.88);
        const lr = r * arng.range(0.22, 0.42);
        t.mountains.push({
          x: U.clamp(x + Math.cos(ang) * reach, lr, t.width - lr),
          y: U.clamp(y + Math.sin(ang) * reach, lr, t.height - lr),
          r: lr, rx: lr * arng.range(1.05, 1.30), ry: lr * arng.range(0.75, 1.02),
          group: group, mountain: 1
        });
      }
      return main;
    },

    /* 旧接口保留：绘制工具和外部脚本仍可调用，但生成的是山地地形。 */
    addRock(t, x, y, r) {
      return EV.Terrain.addMountain(t, x, y, r);
    },

    addPuddle(t, x, y, r) {
      r = U.clamp(r, 14, 520);
      const seq = (t.editSeq = (t.editSeq || 0) + 1);
      const arng = EV.RNG.create(((Math.floor(x) * 73856093) ^ (Math.floor(y) * 19349663) ^
        (seq * 83492791)) >>> 0);
      const group = 'ew' + (t.editToken || (t.editToken = (Math.random() * 1e9) | 0)) + '_' + seq;
      const main = {
        x: U.clamp(x, r * 0.82, t.width - r * 0.82),
        y: U.clamp(y, r * 0.82, t.height - r * 0.82),
        r: r * 0.82, group: group, kind: 'lake'
      };
      t.puddles.push(main);
      t.surfaceDirty = true;
      const lobes = 4 + arng.int(4);
      for (let k = 0; k < lobes; k++) {
        const ang = k / lobes * U.TAU + arng.range(-0.25, 0.25);
        const reach = r * arng.range(0.42, 0.66);
        const lr = r * arng.range(0.28, 0.50);
        t.puddles.push({
          x: U.clamp(x + Math.cos(ang) * reach, lr, t.width - lr),
          y: U.clamp(y + Math.sin(ang) * reach, lr, t.height - lr),
          r: lr, group: group, kind: 'lake'
        });
      }
      t.surfaceDirty = true;
      return main;
    },

    addSnow(t, x, y, r) {
      r = U.clamp(r, 24, 520);
      const seq = (t.editSeq = (t.editSeq || 0) + 1);
      const arng = EV.RNG.create(((Math.floor(x) * 83492791) ^ (Math.floor(y) * 73856093) ^
        (seq * 19349663)) >>> 0);
      const group = 'es' + (t.editToken || (t.editToken = (Math.random() * 1e9) | 0)) + '_' + seq;
      const main = {
        x: U.clamp(x, r * 1.10, t.width - r * 1.10),
        y: U.clamp(y, r * 0.58, t.height - r * 0.58),
        rx: r * 1.10, ry: r * 0.58, ice: 0, group: group
      };
      t.snow.push(main);
      t.surfaceDirty = true;
      const lobes = 4 + arng.int(4);
      for (let k = 0; k < lobes; k++) {
        const ang = k / lobes * U.TAU + arng.range(-0.24, 0.24);
        const reach = r * arng.range(0.48, 0.74);
        const rx = r * arng.range(0.48, 0.76);
        const ry = rx * arng.range(0.40, 0.62);
        t.snow.push({
          x: U.clamp(x + Math.cos(ang) * reach, rx, t.width - rx),
          y: U.clamp(y + Math.sin(ang) * reach, ry, t.height - ry),
          rx: rx, ry: ry, ice: arng.next() < 0.30 ? 1 : 0, group: group
        });
      }
      return main;
    },

    addSwamp(t, x, y, r) {
      r = U.clamp(r, 18, 520);
      const seq = (t.editSeq = (t.editSeq || 0) + 1);
      const arng = EV.RNG.create(((Math.floor(x) * 19349663) ^ (Math.floor(y) * 83492791) ^
        (seq * 73856093)) >>> 0);
      const group = 'eg' + (t.editToken || (t.editToken = (Math.random() * 1e9) | 0)) + '_' + seq;
      const rx = r * 1.15, ry = r * 0.72;
      const main = {
        x: U.clamp(x, rx * 0.8, t.width - rx * 0.8),
        y: U.clamp(y, ry * 0.8, t.height - ry * 0.8),
        rx: rx, ry: ry, group: group
      };
      t.swamps.push(main);
      t.surfaceDirty = true;
      const lobes = 5 + arng.int(4);
      for (let k = 0; k < lobes; k++) {
        const ang = k / lobes * U.TAU + arng.range(-0.22, 0.22);
        const reach = r * arng.range(0.46, 0.74);
        const lrx = r * arng.range(0.42, 0.72);
        const lry = lrx * arng.range(0.58, 0.86);
        t.swamps.push({
          x: U.clamp(x + Math.cos(ang) * reach, lrx * 0.7, t.width - lrx * 0.7),
          y: U.clamp(y + Math.sin(ang) * reach, lry * 0.7, t.height - lry * 0.7),
          rx: lrx, ry: lry, group: group
        });
      }
      return main;
    },

    /* 删除指定类型的连通瓣组；用于“后画的地形覆盖先画的地形”。
     * types 缺省时清空全部地面覆盖与石头。 */
    clearAt(t, x, y, r, types) {
      const all = !types;
      const want = (k) => all || types.indexOf(k) >= 0;
      const out = { rocks: 0, mountains: 0, puddles: 0, snow: 0, swamps: 0 };

      const keys = (list, ellipse) => {
        const hit = new Set();
        list = list || [];
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          const reach = ellipse ? Math.max(s.rx || s.r || 0, s.ry || s.r || 0) : (s.r || 0);
          if (U.dist(x, y, s.x, s.y) <= r + reach * 0.55) hit.add(s.group || ('#' + i));
        }
        if (hit.size > 0) {
          const keep = [];
          for (let i = 0; i < list.length; i++) {
            const s = list[i];
            if (!hit.has(s.group || ('#' + i))) keep.push(s);
          }
          list.length = 0;
          for (let i = 0; i < keep.length; i++) list.push(keep[i]);
        }
        return hit.size;
      };

      if (want('mountains') || want('rocks')) {
        out.mountains = keys(t.mountains || t.rocks, true);
        out.rocks = out.mountains;
      }
      if (want('puddles')) out.puddles = keys(t.puddles, false);
      if (want('snow')) out.snow = keys(t.snow, true);
      if (want('swamps')) out.swamps = keys(t.swamps, true);
      if (out.rocks + out.puddles + out.snow + out.swamps > 0) t.surfaceDirty = true;
      return out;
    },

    /* 橡皮入口保留为“清除全部”：现在地形工具栏用普通地形代替橡皮。 */
    eraseAt(t, x, y, r) {
      return EV.Terrain.clearAt(t, x, y, r, null);
    },

    /* 同一坐标的地表覆盖：一次扫描同时给出水、山地、雪、沼泽。
     * 水面返回 1（内部）到 0（岸外），不再是“可以站立的圆”。 */
    surfaceCovers(t, x, y) {
      let water = 0, rock = 0, snow = 0, swamp = 0, puddle = 0;
      for (let i = 0; i < t.puddles.length; i++) {
        const p = t.puddles[i];
        const d = U.dist(x, y, p.x, p.y);
        if (d <= p.r) { water = 1; puddle = 1; break; }
        if (d < p.r + 6) {
          const v = 1 - (d - p.r) / 6;
          if (v > water) water = v;
        }
        /* 岸外 30px 的土壤水渐变：不改变水面本身，只给地下水一个
         * 从 2 倍到 1 倍的平滑过渡，避免“岸上突然和湖底一样湿”。 */
        const band = C.PUDDLE_SOIL_BAND || 30;
        if (d < p.r + band) {
          const v = 1 - (d - p.r) / band;
          if (v > puddle) puddle = v;
        }
      }
      rock = EV.Terrain.mountainCover(t, x, y);
      snow = EV.Terrain.snowCover(t, x, y);
      swamp = EV.Terrain.swampCover(t, x, y);
      return { water: water, rock: rock, snow: snow, swamp: swamp, puddle: puddle };
    },

    waterCover(t, x, y) {
      return EV.Terrain.surfaceCovers(t, x, y).water;
    },

    /* 最近岸线：水由若干圆水塘组成，直接用圆心到个体的反向延长线求出口，
     * 比按 8 个方向扫 1000px 更准，也能处理直径超过探测半径的大湖。
     * 连续穿过重叠水塘最多迭代 6 次，返回真正离开水面的点；找不到返回 null。 */
    shorePoint(t, x, y, r, out) {
      out = out || {};
      let px = x, py = y;
      for (let iter = 0; iter < 6; iter++) {
        let hit = null, minExit = Infinity;
        for (let i = 0; i < t.puddles.length; i++) {
          const p = t.puddles[i];
          const d = U.dist(px, py, p.x, p.y);
          if (d > p.r + 2) continue;
          const exit = p.r + (r || 0) + 6 - d;
          if (exit < minExit) { minExit = exit; hit = p; }
        }
        if (!hit) break;
        const d = U.dist(px, py, hit.x, hit.y);
        let ux, uy;
        if (d < 0.5) { ux = (px + py) % 2 ? 1 : -1; uy = 0; }
        else { ux = (px - hit.x) / d; uy = (py - hit.y) / d; }
        px = hit.x + ux * (hit.r + (r || 0) + 6);
        py = hit.y + uy * (hit.r + (r || 0) + 6);
        px = U.clamp(px, 10, t.width - 10);
        py = U.clamp(py, 10, t.height - 10);
        if (EV.Terrain.waterCover(t, px, py) <= 0.05) {
          out.x = px; out.y = py;
          return out;
        }
      }
      return null;
    },

    rockCover(t, x, y) {
      return EV.Terrain.surfaceCovers(t, x, y).rock;
    },

    /* 低分辨率地表网格：仅供“前方是什么地形”的概率选向使用。
     * 精确物理仍走 surfaceCovers，网格只负责动物每步的 5 个探针。 */
    rebuildSurface(t) {
      const cell = 64;
      const gw = Math.max(1, Math.ceil(t.width / cell));
      const gh = Math.max(1, Math.ceil(t.height / cell));
      const cw = t.width / gw, ch = t.height / gh;
      const water = new Float32Array(gw * gh);
      const rock = new Float32Array(gw * gh);
      const snow = new Float32Array(gw * gh);
      const swamp = new Float32Array(gw * gh);
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          const c = EV.Terrain.surfaceCovers(t, (gx + 0.5) * cw, (gy + 0.5) * ch);
          const k = gy * gw + gx;
          water[k] = c.water; rock[k] = c.rock; snow[k] = c.snow; swamp[k] = c.swamp;
        }
      }
      t.surface = { gw: gw, gh: gh, cw: cw, ch: ch, water: water, rock: rock, snow: snow, swamp: swamp };
      t.surfaceDirty = false;
      return t.surface;
    },

    surfaceAt(t, x, y) {
      if (!t.surface || t.surfaceDirty) EV.Terrain.rebuildSurface(t);
      const g = t.surface;
      const fx = U.clamp(x / g.cw - 0.5, 0, g.gw - 1);
      const fy = U.clamp(y / g.ch - 0.5, 0, g.gh - 1);
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const ix2 = Math.min(g.gw - 1, ix + 1), iy2 = Math.min(g.gh - 1, iy + 1);
      const tx = fx - ix, ty = fy - iy;
      /* 双线性插值内联，并复用同一个返回对象：
       * 选向/移动每帧会调用几千次，闭包和临时对象是主要垃圾来源。 */
      const k00 = iy * g.gw + ix, k10 = iy * g.gw + ix2, k01 = iy2 * g.gw + ix, k11 = iy2 * g.gw + ix2;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      SURF_OUT.water = g.water[k00] * w00 + g.water[k10] * w10 + g.water[k01] * w01 + g.water[k11] * w11;
      SURF_OUT.rock = g.rock[k00] * w00 + g.rock[k10] * w10 + g.rock[k01] * w01 + g.rock[k11] * w11;
      SURF_OUT.snow = g.snow[k00] * w00 + g.snow[k10] * w10 + g.snow[k01] * w01 + g.snow[k11] * w11;
      SURF_OUT.swamp = g.swamp[k00] * w00 + g.swamp[k10] * w10 + g.swamp[k01] * w01 + g.swamp[k11] * w11;
      return SURF_OUT;
    },

    /* 地下水/土壤有效水：普通地面是基准，湿区抬升、干区压低；
     * 石头最干，冰雪把水冻住，沼泽接近饱和，湖面下是 1.0。 */
    groundwaterAt(t, x, y, cov) {
      const b = EV.Terrain.biomeAt(t, x, y);
      let gw = C.GW_PLAIN + b.wet * C.GW_WET_BONUS - b.dry * C.GW_DRY_PENALTY - b.cold * C.GW_COLD_PENALTY;
      /* 慢档植物已经算过一次地表覆盖，直接复用，避免同一坐标扫两遍水坑/石头。 */
      const c = cov || EV.Terrain.surfaceCovers(t, x, y);
      /* 冲突地形按“更极端者覆盖”处理；水最后应用，保证湖底饱和。 */
      /* 纯地形要达到明确倍率：山地/冰雪 0.8×、沼泽 1.5×、水面 2×。
       * 覆盖度不足的边缘仍按覆盖比例混合，避免地形边界出现硬切。 */
      gw += (C.GW_ROCK - gw) * c.rock;
      gw += (C.GW_SNOW - gw) * c.snow;
      gw += (C.GW_SWAMP - gw) * c.swamp;
      gw += (C.GW_WATER - gw) * c.water;
      /* 水坑岸外 30px：按到岸线的距离线性补水，最近处达到普通地形的 2 倍。
       * 水面/沼泽/山地的覆盖已经先算过，所以这里只补“岸外土壤”这一段。 */
      if (c.puddle > 0) gw += (C.GW_WATER - gw) * c.puddle;
      return U.clamp(gw, 0.04, 1.0);
    },

    /* 植物能否在这里扎根：山地不是裸岩，坡面有薄土，耐旱/低矮植物可以生长。
     * 水面也允许种子先发芽；能不能长期活由根系适应与生境适宜度共同决定，
     * 不再在这里用单一地形阈值一刀切。 */
    plantHabitat(t, x, y, aquatic) {
      return true;
    },

    /* 当前所在地的“主导栖息地”。用于物种偏好、捕食跨界惩罚和界面显示。
     * 以覆盖度最高的地形为准；都很低时算普通陆地。 */
    habitatAt(t, x, y) {
      const c = EV.Terrain.surfaceCovers(t, x, y);
      let best = 'land', v = 0.32;
      if (c.water > v) { best = 'water'; v = c.water; }
      if (c.swamp > v) { best = 'swamp'; v = c.swamp; }
      if (c.snow > v) { best = 'snow'; v = c.snow; }
      if (c.rock > v) { best = 'rock'; v = c.rock; }
      return best;
    },

    /* 0=普通陆地，1=水，2=沼泽，3=冰雪，4=岩石。
     * 只用于食物/速度的栖息地缓存，避免行为层对每个候选重复扫描全部地形。 */
    habitatCodeFromSurf(c) {
      let code = 0, v = 0.32;
      if (c.water > v) { code = 1; v = c.water; }
      if (c.swamp > v) { code = 2; v = c.swamp; }
      if (c.snow > v) { code = 3; v = c.snow; }
      if (c.rock > v) { code = 4; v = c.rock; }
      return code;
    },

    habitatCodeAt(t, x, y) {
      return EV.Terrain.habitatCodeFromSurf(EV.Terrain.surfaceCovers(t, x, y));
    },

    /* 身体结构对某个栖息地的适应度 0~1。没有对应结构的个体会在跨界捕食时吃亏。 */
    habitatAdapt(prefs, habitat) {
      prefs = prefs || {};
      const foot = U.clamp(prefs.footAquatic || 0, 0, 1);
      const swamp = U.clamp(prefs.swampAdapt || 0, 0, 1);
      const snow = U.clamp(prefs.snowAffinity || 0, 0, 1);
      const rock = U.clamp(prefs.rockAdapt || 0, 0, 1);
      const fur = U.clamp(prefs.fur || 0, 0, 1);
      if (habitat === 'water') return foot;
      if (habitat === 'swamp') return swamp;
      if (habitat === 'snow') return Math.max(snow, fur * 0.85);
      if (habitat === 'rock') return rock;
      /* 普通陆地：水生/沼泽/雪地专化越强，离开本栖息地越不灵活。 */
      return U.clamp(1 - 0.62 * foot - 0.58 * swamp - 0.30 * snow - 0.25 * rock, 0.12, 1);
    },

    /* 捕食跨界系数：同栖息地为 1；跨栖息地最多乘 (1 - HABITAT_CROSS_HUNT)。
     * 双向都生效：沼泽里的捕食者出去难，外面的捕食者进沼泽也难；
     * 只有身体结构真正适应目标栖息地时，才会拿回一部分成功率。 */
    crossHuntFactor(prefs, fromHab, toHab) {
      if (!fromHab || !toHab || fromHab === toHab) return 1;
      const adapt = EV.Terrain.habitatAdapt(prefs, toHab);
      const penalty = C.HABITAT_CROSS_HUNT * (1 - C.HABITAT_ADAPT_RELIEF * adapt);
      return U.clamp(1 - penalty, 0.10, 1);
    },


    biasSteer(t, x, y, desired, prefs, rng, probe) {
      prefs = prefs || {};
      probe = probe || 44;
      const OFF = [-0.78, -0.42, 0, 0.42, 0.78];
      const waterAff = U.clamp(prefs.waterAffinity || 0, 0, 1);
      const rockAdapt = U.clamp(prefs.rockAdapt || 0, 0, 1);
      const snowAff = U.clamp(prefs.snowAffinity || 0, 0, 1);
      const foot = U.clamp(prefs.footAquatic || 0, 0, 1);
      const swampAdapt = U.clamp(prefs.swampAdapt || 0, 0, 1);
      const fur = U.clamp(prefs.fur || 0, 0, 1);
      const weights = STEER_W;
      let total = 0;
      /* 水/沼专化越强，越不愿意走向完全干燥的地形。它不是硬墙：
       * 远处有食物/配偶时仍可穿过，但概率明显降低。
       * 这里以“水域偏好基因”为主；脚形/沼泽适应只有明显超过普通陆行足时
       * 才追加一点习性权重，避免把普通的陆生物种也困在湿地里。 */
      const footOver = U.clamp((foot - 0.55) / 0.45, 0, 1);
      const swampOver = U.clamp((swampAdapt - 0.70) / 0.30, 0, 1);
      const wetAff = U.clamp(waterAff + footOver * 0.35 + swampOver * 0.20, 0, 1);
      for (let i = 0; i < OFF.length; i++) {
        const a = U.normAngle(desired + OFF[i]);
        const px = x + Math.cos(a) * probe, py = y + Math.sin(a) * probe;
        let score = Math.cos(OFF[i]) * 0.85;
        if (px < 10 || py < 10 || px > t.width - 10 || py > t.height - 10) {
          score -= 3.0;
        } else {
          const c = EV.Terrain.surfaceAt(t, px, py);
          if (c.water > 0.25) score += (-0.55 + 1.85 * waterAff + 0.35 * foot) * c.water;
          if (c.rock > 0.25) score += (-0.55 + 1.85 * rockAdapt) * c.rock;
          if (c.snow > 0.25) score += (-0.30 + 1.45 * snowAff + 0.25 * fur) * c.snow;
          if (c.swamp > 0.25) score += (-0.45 + 1.55 * swampAdapt) * c.swamp;
          if (c.water < 0.20 && c.swamp < 0.20) score -= C.HABITAT_DRY_AVOID * wetAff;
        }
        /* 温度 0.62 左右：偏好明显时能稳定偏向，偏好低时只轻微避让。 */
        const wgt = Math.exp(score / 0.62);
        weights[i] = wgt; total += wgt;
      }
      let pick = rng.next() * total;
      for (let i = 0; i < OFF.length; i++) {
        pick -= weights[i];
        if (pick <= 0) return U.normAngle(desired + OFF[i]);
      }
      return desired;
    },

    /* 山地覆盖强度：0 平地，1 山脊中心。和雪原/沼泽一样按椭圆归一化，
     * 一整片山地由多个重叠瓣取最大值，因此边缘连续、没有圆形石块边界。 */
    mountainCover(t, x, y) {
      let best = 0;
      const list = t.mountains || t.rocks || [];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.deco) continue;
        if (s.rx || s.ry) {
          const dx = (x - s.x) / Math.max(1, s.rx || s.r);
          const dy = (y - s.y) / Math.max(1, s.ry || s.r);
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < 1) {
            const v = 1 - d;
            if (v > best) best = v;
          }
        } else {
          const d = U.dist(x, y, s.x, s.y);
          if (d < s.r) {
            const v = 1 - d / Math.max(1, s.r);
            if (v > best) best = v;
          }
        }
      }
      return best;
    },

    /* 冰雪覆盖强度：0 无雪，1 雪原中心。用椭圆归一化距离，便于编辑器画出长条雪带。 */
    snowCover(t, x, y) {
      let best = 0;
      const list = t.snow || [];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const dx = (x - s.x) / Math.max(1, s.rx);
        const dy = (y - s.y) / Math.max(1, s.ry);
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < C.TEMP_SNOW_RADIUS) {
          const v = 1 - d / C.TEMP_SNOW_RADIUS;
          if (v > best) best = v;
        }
      }
      return best;
    },

    /* 沼泽覆盖强度：0 无沼泽，1 沼泽中心；椭圆归一化距离。 */
    swampCover(t, x, y) {
      let best = 0;
      const list = t.swamps || [];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const dx = (x - s.x) / Math.max(1, s.rx);
        const dy = (y - s.y) / Math.max(1, s.ry);
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1) {
          const v = 1 - d;
          if (v > best) best = v;
        }
      }
      return best;
    },

    /* 世界温度（°C）：纬度基准 + 昼夜温差 - 噪声冷区 - 冰雪局部降温。
     * light 由 World.daylight 归一化传入，0=夜，1=正午。 */
    temperatureAt(t, x, y, light, snowCov) {
      const lat = Math.min(1, Math.abs(y - t.height * 0.5) / Math.max(1, t.height * 0.5));
      const base = C.TEMP_EQUATOR - (C.TEMP_EQUATOR - C.TEMP_POLE) *
        Math.pow(lat, C.TEMP_LAT_POW);
      const day = (light == null ? 0.5 : light) - 0.5;
      const snowCool = C.TEMP_SNOW_COOL * (snowCov == null ? EV.Terrain.snowCover(t, x, y) : snowCov);
      let biomeCool = 0;
      if (t.biome) biomeCool = C.TEMP_BIOME_COLD *
        fieldAt(t.biome.cold, t.biome.gw, t.biome.gh, t.biome.cw, t.biome.ch, x, y);
      return base + C.TEMP_DAY_SWING * day - snowCool - biomeCool;
    },

    humidityOf(t, x, y) {
      /* 这里的“湿度”现在是植物可用的地下水/土壤有效水，
       * 不再由水坑距离单独决定；湖面只有水生植物能利用。 */
      return EV.Terrain.groundwaterAt(t, x, y);
    },

    /* 最近水源：水坑或沼泽；返回靠岸的饮水点，而不是圆心。 */
    nearestPuddle(t, x, y) {
      let bi = -1, bd = Infinity, kind = 'puddle';
      for (let i = 0; i < t.puddles.length; i++) {
        const p = t.puddles[i];
        const d = U.dist(x, y, p.x, p.y);
        if (d < bd) { bd = d; bi = i; kind = 'puddle'; }
      }
      const swamps = t.swamps || [];
      for (let i = 0; i < swamps.length; i++) {
        const s = swamps[i];
        const d = U.dist(x, y, s.x, s.y);
        if (d < bd) { bd = d; bi = i; kind = 'swamp'; }
      }
      if (bi < 0) return null;

      if (kind === 'swamp') {
        const s = swamps[bi];
        const ang = bd > 1e-6
          ? Math.atan2((y - s.y) / Math.max(1, s.ry), (x - s.x) / Math.max(1, s.rx))
          : 0;
        return {
          index: bi, kind: 'swamp',
          x: s.x + Math.cos(ang) * (s.rx + 3),
          y: s.y + Math.sin(ang) * (s.ry + 3),
          r: Math.max(s.rx, s.ry), dist: bd
        };
      }
      const p = t.puddles[bi];
      /* 饮水点在岸线外：先退 9px（水面渐变带宽 6px，9px 处覆盖已经是 0），
       * 如果落在同组另一个水瓣内部，就沿同一方向继续往岸外走，直到真正出水。 */
      const dx = bd > 1e-6 ? (x - p.x) / bd : 1;
      const dy = bd > 1e-6 ? (y - p.y) / bd : 0;
      let sx = p.x + dx * (p.r + 9);
      let sy = p.y + dy * (p.r + 9);
      let guard = 0;
      while (EV.Terrain.waterCover(t, sx, sy) > 0.30 && guard < 40) {
        sx += dx * 8; sy += dy * 8; guard++;
      }
      return {
        index: bi, kind: p.kind === 'river' ? 'river' : 'puddle', x: sx, y: sy, r: p.r, dist: bd
      };
    },

    /* 岸边饮水判定：水坑与沼泽都算水源 */
    nearWater(t, x, y, margin) {
      margin = margin || 0;
      for (let i = 0; i < t.puddles.length; i++) {
        const p = t.puddles[i];
        if (U.dist(x, y, p.x, p.y) <= p.r + margin) return true;
      }
      const swamps = t.swamps || [];
      for (let i = 0; i < swamps.length; i++) {
        const s = swamps[i];
        const reach = Math.max(s.rx, s.ry);
        if (U.dist(x, y, s.x, s.y) <= reach + margin) return true;
      }
      return false;
    },

    inWater(t, x, y) {
      return EV.Terrain.waterCover(t, x, y) > 0.55 || EV.Terrain.swampCover(t, x, y) > 0.55;
    },

    /* 石头现在可以通行：山石只通过 rockCover 大幅减速，不再把身体推出去。
     * 这里只保留地图边界，避免动物走出世界。 */
    resolveRock(t, x, y, r, out) {
      let hit = false;
      if (x < r) { x = r; hit = true; }
      if (x > t.width - r) { x = t.width - r; hit = true; }
      if (y < r) { y = r; hit = true; }
      if (y > t.height - r) { y = t.height - r; hit = true; }
      out.x = x; out.y = y;
      return hit;
    },

    /* 两个人的视线是否被山地挡住：山脊能遮断视线，但不会整片山地都当墙。
     * 用每个瓣的核心半径判定，山脚仍可透视。 */
    segmentBlocked(t, x1, y1, x2, y2, pad) {
      pad = pad || 0;
      const list = t.mountains || t.rocks || [];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.deco) continue;
        if (segCircleHit(x1, y1, x2, y2, s.x, s.y, s.r * 0.72 + pad)) return true;
      }
      return false;
    },

    /* 一个半径为 r 的圆能否站在该位置：岩石已可攀爬，只检查地图边界。 */
    blockedAt(t, x, y, r) {
      return x < r || y < r || x > t.width - r || y > t.height - r;
    },

    /* 沿 dir 前进 dist 的通道是否能让半径 r 的身体通过。
     * 采三段而不是只测终点，避免一步跨过薄石头。 */
    clearAhead(t, x, y, r, dir, dist) {
      const cx = Math.cos(dir), cy = Math.sin(dir);
      for (let k = 1; k <= 3; k++) {
        const s = dist * k / 3;
        if (EV.Terrain.blockedAt(t, x + cx * s, y + cy * s, r)) return false;
      }
      return true;
    },

    /* 普通避障转向：前方被挡时，按最小偏角找一条能走的方向。
     * 小体型半径小，天然能穿过大个体过不去的窄缝；这里只负责把身体引过去。 */
    steerOpen(t, x, y, r, desired, dist) {
      const OFF = [0, 0.08, -0.08, 0.16, -0.16, 0.28, -0.28, 0.45, -0.45, 0.55, -0.55, 0.85, -0.85, 1.15, -1.15, 1.5, -1.5, 1.9, -1.9, 2.4, -2.4];
      for (let i = 0; i < OFF.length; i++) {
        const a = U.normAngle(desired + OFF[i]);
        if (EV.Terrain.clearAhead(t, x, y, r, a, dist)) return a;
      }
      return desired;
    },

    /* 逃跑时的避障转向：除了躲石头，还偏向“我过得去、大捕食者过不去”的窄缝，
     * 以及能让视线断掉的岩石后方。只在当前可达方向上做局部搜索，不跑全图寻路。 */
    escapeSteer(t, x, y, r, desired, threatX, threatY, predR) {
      const OFF = [0, 0.07, -0.07, 0.14, -0.14, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1, 1.45, -1.45, 1.8, -1.8, 2.2, -2.2, 2.7, -2.7];
      const probe = Math.max(26, r + 34);
      let bestA = desired, bestScore = -1e9;
      const largeR = Math.max(r + 2.5, predR || r * 2.3);
      for (let i = 0; i < OFF.length; i++) {
        const off = OFF[i];
        const a = U.normAngle(desired + off);
        if (!EV.Terrain.clearAhead(t, x, y, r, a, probe)) continue;
        const px = x + Math.cos(a) * probe, py = y + Math.sin(a) * probe;
        const tight = largeR > r + 1.5 && !EV.Terrain.clearAhead(t, x, y, largeR, a, probe);
        const cover = EV.Terrain.segmentBlocked(t, px, py, threatX, threatY, 0);
        const score = Math.cos(off) * 2.0 + (tight ? 1.25 : 0) + (cover ? 0.85 : 0) - Math.abs(off) * 0.10;
        if (score > bestScore) { bestScore = score; bestA = a; }
      }
      return bestA;
    },

    randomPoint(t, rng, margin) {
      margin = margin || 30;
      return { x: rng.range(margin, t.width - margin), y: rng.range(margin, t.height - margin) };
    }
  };
})();
