/* 演化 · 判种（§7）
 * 物种是"分布"不是"点"：质心 + 自适应阈值（cut）+ 食性签名硬门槛。
 * 角色永远由签名派生，不存储在个体上（尸体是唯一例外）。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  function vecLen(kind) { return kind === 1 ? 23 : 13; }

  function geneOnly() { return !!C.SPECIES_GENE_ONLY; }
  function clampCut(v) { return U.clamp(v, C.SPECIES_CUT_MIN, C.SPECIES_CUT_MAX); }

  function geneOf(w, kind, i) {
    const pool = kind === 1 ? w.animals : w.plants;
    if (!pool || !pool.alive[i]) return null;
    return EV.Genome.get(w.gstore, pool.genome[i]);
  }

  const SIM_MEMO = new WeakMap();
  function geneSim(w, kind, i, j) {
    const gi = geneOf(w, kind, i), gj = geneOf(w, kind, j);
    if (!gi || !gj || gi.kind !== gj.kind) return -1;
    /* 一次求偶扫描里，同一次比较常常会被“同类判定 + 可交配判定”各算一遍；
     * 记住上一对基因对象的余弦值，短时间内重复查询直接复用。
     * 基因每次变异都会重建对象，因此用 WeakMap 按对象身份缓存是安全的。 */
    const memo = SIM_MEMO.get(gi);
    if (memo && memo.gj === gj && w.time - memo.t < 3) return memo.v;
    const vi = EV.Genome.vectorOf(gi), vj = EV.Genome.vectorOf(gj);
    const sim = U.cosN(vi, vj, vi.length);
    SIM_MEMO.set(gi, { gj: gj, v: sim, t: w.time });
    return sim;
  }

  /* 有性交配的唯一食性门槛：吃草能力与吃肉能力都要相近。
   * 不再比较物种 ID / 基因余弦；物种视图只作为观察分类，不再当生殖隔离。 */
  function dietSimilar(gi, gj) {
    const tol = C.MATE_DIET_TOL == null ? 0.20 : C.MATE_DIET_TOL;
    const dp = Math.abs((gi.digestPlant || 0) - (gj.digestPlant || 0));
    const dm = Math.abs((gi.digestMeat || 0) - (gj.digestMeat || 0));
    return Math.max(dp, dm) <= tol;
  }

  function recomputeRole(sp) {
    if (!sp.sigCounts) return;
    let bestSig = sp.sig, bestN = -1, kinds = 0, total = 0;
    for (let s = 0; s <= 3; s++) {
      const n = sp.sigCounts[s] || 0;
      total += n;
      if (n > 0) kinds++;
      if (n > bestN) { bestN = n; bestSig = s; }
    }
    if (total === 0) return;   // 空群保留最后的角色，避免灭绝事件被误标成食草
    sp.sig = bestSig;
    /* 物种视图只是观察分类：角色按质心的两种消化能力差值判定，
     * 不再用“兼容两个签名就是杂食”的旧规则。 */
    sp.role = EV.Genome.roleOfDiet(sp.centroid[17], sp.centroid[18], sp.kind);
    sp.geneMixed = !!sp.geneMixed || kinds > 1;
  }

  /* 同食性/同植物家族的离散色位：先拉开前两个物种，再逐步填入中间色。 */
  const COLOR_SLOTS = [0, 0.5, 0.25, 0.75, 0.125, 0.625, 0.375, 0.875];
  const LIGHT_SLOTS = [-7, 3, -3, 7, 0, 5, -5, 1];

  function computeCut(sp) {
    const cut = sp.meanSim - C.SPECIES_RADIUS_COEF * sp.sdSim;
    return U.clamp(cut, C.SPECIES_CUT_MIN, C.SPECIES_CUT_MAX);
  }

  function colorFor(sp) {
    /* 动物：先按食性家族定基色，再按物种 id 加稳定偏移。
     * 食草偏黄绿、肉食偏红、杂食偏紫；同家族内不同物种仍有明显色差。 */
    if (sp.kind === 1) {
      const c = sp.centroid;
      const p = U.clamp(c[17] || 0, 0, 1);       // 植物消化能力
      const m = U.clamp(c[18] || 0, 0, 1);       // 肉类消化能力
      const f0 = U.clamp(c[7] || 0, 0, 1);       // 偏好：体型
      const f1 = U.clamp(c[8] || 0, 0, 1);       // 偏好：速度
      const f2 = U.clamp(c[9] || 0, 0, 1);       // 偏好：攻击
      const f3 = U.clamp(c[10] || 0, 0, 1);      // 偏好：视觉

      const fam = sp.role === 2
        ? { base: 3, span: 26, sat: 68, light: 45 }    // 肉食：红 / 橙红 / 品红
        : sp.role === 3
          ? { base: 282, span: 26, sat: 52, light: 54 } // 杂食：紫 / 蓝紫
          : { base: 76, span: 26, sat: 58, light: 48 }; // 食草：黄绿 / 绿

      /* 同食性家族内按创建顺序取离散色位：先拉开首两个物种，再填入中间色。
       * 这样同家族不会因为“消化值和口味相近”而拿到几乎一样的颜色。 */
      const slot = sp.colorSlot || 0;
      const slotFrac = COLOR_SLOTS[slot & 7];
      const lightShift = LIGHT_SLOTS[slot & 7];
      const flavorShift = (f0 - f1) * 3.0 + (f2 - f3) * 1.5;
      let hue = fam.base + (slotFrac - 0.5) * fam.span + flavorShift;
      hue = (hue + 360) % 360;
      const strength = Math.max(p, m);
      const sat = Math.round(fam.sat + (slot & 1 ? 4 : -4) + 10 * (strength - 0.75));
      const light = Math.round(fam.light + lightShift);
      const hueR = Math.round(hue) % 360;
      return {
        fill: 'hsl(' + hueR + ',' + U.clamp(sat, 38, 82) + '%,' + U.clamp(light, 34, 62) + '%)',
        stroke: 'hsl(' + hueR + ',' + Math.min(84, U.clamp(sat, 38, 82) + 16) + '%,' + Math.max(18, U.clamp(light, 34, 62) - 18) + '%)',
        hue: hueR
      };
    }

    /* 植物：绿色系；同样按物种色位错开，避免同色不同种。 */
    const ranges = [[100, 168], [38, 58], [4, 40], [268, 296]];
    const r = ranges[sp.role] || ranges[0];
    const slot = sp.colorSlot || 0;
    const hue = Math.round(r[0] + (r[1] - r[0]) * COLOR_SLOTS[slot & 7] + (slot & 1 ? 2 : -2));
    const sat = Math.round(42 + 20 * (sp.centroid[0] || 0) + (slot & 1 ? 4 : -4));
    const light = Math.round(42 + 12 * (sp.centroid[2] || 0) + LIGHT_SLOTS[slot & 7]);
    return {
      fill: 'hsl(' + hue + ',' + sat + '%,' + light + '%)',
      stroke: 'hsl(' + hue + ',' + Math.min(80, sat + 18) + '%,' + Math.max(18, light - 18) + '%)',
      hue: hue
    };
  }

  EV.Species = {
    get(w, id) { return w.speciesMap.get(id); },

    create(w, g, v, name) {
      const id = w.nextSpeciesId++;
      const sp = {
        id: id,
        kind: g.kind,
        role: EV.Genome.roleOfGene(g),
        sig: g.sig,
        name: name || ('物种-' + id),
        centroid: new Float32Array(v),
        meanSim: 1,
        sdSim: 0,
        m2: 0,
        cut: geneOnly() ? C.SPECIES_GENE_CUT : C.SPECIES_CUT_MAX,
        count: 0,
        peak: 0,
        bornDay: w.day,
        image: new Float32Array(5),
        imageN: 0,
        overflowCount: 0,
        emptySince: -1,
        parentSpecies: -1,
        color: { fill: '#888', stroke: '#333', hue: 0 },
        founderPair: false,
        births: 0,
        deaths: 0,
        colorSlot: 0,
        geneMixed: false,
        sigCounts: { 0: 0, 1: 0, 2: 0, 3: 0 }
      };
      for (let k = 0; k < w.speciesList.length; k++) {
        const other = w.speciesList[k];
        if (other.kind === sp.kind && other.role === sp.role) {
          sp.colorSlot = Math.max(sp.colorSlot, (other.colorSlot || 0) + 1);
        }
      }
      sp.color = colorFor(sp);
      w.speciesMap.set(id, sp);
      w.speciesList.push(sp);
      if (EV.WorldEvents) EV.WorldEvents.birth(w, sp);
      return sp;
    },

    addMember(w, sp, g, v) {
      const n = sp.count + 1;
      for (let i = 0; i < v.length; i++) {
        sp.centroid[i] += (v[i] - sp.centroid[i]) / n;
      }
      const sim = U.cosN(v, sp.centroid, v.length);
      sp.meanSim += (sim - sp.meanSim) / n;
      sp.m2 += (sim - sp.meanSim) * (sim - sp.meanSim);
      sp.sdSim = n > 1 ? Math.sqrt(sp.m2 / (n - 1)) : 0;
      sp.count = n;
      if (n > sp.peak) sp.peak = n;
      sp.cut = geneOnly() ? C.SPECIES_GENE_CUT : computeCut(sp);
      sp.emptySince = -1;

      if (!sp.sigCounts) sp.sigCounts = { 0: 0, 1: 0, 2: 0, 3: 0 };
      if (sp.sigCounts[g.sig] == null) sp.sigCounts[g.sig] = 0;
      sp.sigCounts[g.sig]++;
      recomputeRole(sp);

      const img = EV.Genome.imageOf(g);
      const k = Math.min(n, 20);
      for (let i = 0; i < 5; i++) sp.image[i] += (img[i] - sp.image[i]) / k;
      sp.imageN = n;
    },

    /* 繁殖相容性：动物不再按物种身份/基因余弦判生殖隔离，
     * 只看“吃草能力 + 吃肉能力”是否相近；物种视图只用于观察。
     * 无性繁殖个体仍不参与有性交配；植物保留原有基因相容规则。 */
    canMate(w, kind, i, j) {
      const pool = kind === 1 ? w.animals : w.plants;
      if (!pool || !pool.alive[i] || !pool.alive[j]) return false;
      if (geneOnly()) {
        const gi = geneOf(w, kind, i), gj = geneOf(w, kind, j);
        if (!gi || !gj || gi.reproMode !== 0 || gj.reproMode !== 0) return false;
        if (kind === 1) return dietSimilar(gi, gj);
        if (pool.speciesId[i] === pool.speciesId[j]) return true;
        return geneSim(w, kind, i, j) >= C.SPECIES_GENE_CUT;
      }
      if (pool.speciesId[i] === pool.speciesId[j]) return true;
      const spI = w.speciesMap.get(pool.speciesId[i]);
      const spJ = w.speciesMap.get(pool.speciesId[j]);
      if (!spI || !spJ || spI.kind !== spJ.kind) return false;
      if (spI.sig !== spJ.sig) return false;       // 食性硬边界不因创始配偶而放宽
      if (spI.count > 1 && spJ.count > 1) return false;

      const gi = EV.Genome.get(w.gstore, pool.genome[i]);
      const gj = EV.Genome.get(w.gstore, pool.genome[j]);
      if (!gi || !gj) return false;
      if (gi.reproMode !== 0 || gj.reproMode !== 0) return false;

      const vi = EV.Genome.vectorOf(gi);
      const vj = EV.Genome.vectorOf(gj);
      return U.cosN(vi, vj, vi.length) >= C.MATE_COMPAT;
    },

    removeMember(sp, g, v) {
      const n = sp.count - 1;
      if (sp.sigCounts && g && sp.sigCounts[g.sig] > 0) sp.sigCounts[g.sig]--;
      if (n <= 0) {
        sp.count = 0;
        sp.meanSim = 1;
        sp.sdSim = 0;
        sp.m2 = 0;
        sp.cut = geneOnly() ? C.SPECIES_GENE_CUT : C.SPECIES_CUT_MAX;
        recomputeRole(sp);
        return;
      }
      for (let i = 0; i < v.length; i++) {
        sp.centroid[i] = (sp.centroid[i] * sp.count - v[i]) / n;
      }
      sp.count = n;
      sp.cut = geneOnly() ? C.SPECIES_GENE_CUT : computeCut(sp);
      recomputeRole(sp);
    },

    /* 新个体诞生时判种（先分池、再签名硬门槛、再余弦、再阈值） */
    assign(w, g, name) {
      const v = EV.Genome.vectorOf(g);
      const kind = g.kind;
      let best = null, bestSim = -1;

      for (let k = 0; k < w.speciesList.length; k++) {
        const sp = w.speciesList[k];
        if (sp.kind !== kind) continue;
        if (!geneOnly() && sp.sig !== g.sig) continue;  // 旧规则：食性硬门槛；基因模式取消
        const sim = U.cosN(v, sp.centroid, v.length);
        if (sim > bestSim) { bestSim = sim; best = sp; }
      }

      const cut = geneOnly() ? C.SPECIES_GENE_CUT : (best ? best.cut : C.SPECIES_CUT_MAX);
      if (best && bestSim >= cut) {
        EV.Species.addMember(w, best, g, v);
        return best.id;
      }

      if (w.speciesList.length < C.SPECIES_CAP) {
        const sp = EV.Species.create(w, g, v, name);
        EV.Species.addMember(w, sp, g, v);
        return sp.id;
      }

      /* 撞顶：塞进余弦最接近的已有物种 + 溢出标记（绝不删旧物种） */
      if (!best) {
        let bs = -1;
        for (let k = 0; k < w.speciesList.length; k++) {
          const sp = w.speciesList[k];
          if (sp.kind !== kind) continue;
          const sim = U.cosN(v, sp.centroid, v.length);
          if (sim > bs) { bs = sim; best = sp; }
        }
      }
      if (best) {
        EV.Species.addMember(w, best, g, v);
        g.overflow = true;
        best.overflowCount++;
        return best.id;
      }
      return 0;
    },

    /* 每天一次：离质心太远或签名不符 -> 重新判种 */
    reclassify(w) {
      const p = w.plants, a = w.animals;
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        const g = EV.Genome.get(w.gstore, p.genome[i]);
        if (!g) continue;
        const sp = w.speciesMap.get(p.speciesId[i]);
        const v = EV.Genome.vectorOf(g);
        const cut = geneOnly() ? C.SPECIES_GENE_CUT : (sp ? sp.cut : C.SPECIES_CUT_MAX);
        if (!sp || U.cosN(v, sp.centroid, v.length) < cut) {
          if (sp) EV.Species.removeMember(sp, g, v);
          const speciesBefore = w.speciesList.length;
          const sid = EV.Species.assign(w, g);
          p.speciesId[i] = sid;
          if (w.speciesList.length > speciesBefore) {
            const nsp = w.speciesMap.get(sid);
            if (nsp) EV.World.founderCohort(w, nsp, g, p.x[i], p.y[i], 0, p.sex[i]);
          }
        }
      }
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        const g = EV.Genome.get(w.gstore, a.genome[i]);
        if (!g) continue;
        const sp = w.speciesMap.get(a.speciesId[i]);
        const v = EV.Genome.vectorOf(g);
        const cut = geneOnly() ? C.SPECIES_GENE_CUT : (sp ? sp.cut : C.SPECIES_CUT_MAX);
        if (!sp || U.cosN(v, sp.centroid, v.length) < cut) {
          if (sp) EV.Species.removeMember(sp, g, v);
          const speciesBefore = w.speciesList.length;
          const sid = EV.Species.assign(w, g);
          a.speciesId[i] = sid;
          if (w.speciesList.length > speciesBefore) {
            const nsp = w.speciesMap.get(sid);
            if (nsp) EV.World.founderCohort(w, nsp, g, a.x[i], a.y[i], 1, a.sex[i]);
          }
        }
      }
    },

    /* 灭绝清理：成员数 0 且持续 1 天才移除 */
    cleanup(w) {
      const list = w.speciesList;
      for (let k = list.length - 1; k >= 0; k--) {
        const sp = list[k];
        if (sp.count > 0) { sp.emptySince = -1; continue; }
        if (sp.emptySince < 0) sp.emptySince = w.day;
        else if (w.day - sp.emptySince >= 1) {
          if (EV.WorldEvents) EV.WorldEvents.extinct(w, sp);
          w.speciesMap.delete(sp.id);
          list.splice(k, 1);
        }
      }
      for (let k = 0; k < list.length; k++) {
        if (!list[k].color) list[k].color = colorFor(list[k]);
      }
    },

    /* 空位回收：把"溢出个体"里最不像当前物种的一个拎出来建种 */
    reclaim(w) {
      if (w.speciesList.length >= C.SPECIES_CAP) return;
      const p = w.plants, a = w.animals;
      let candG = null, candSim = 2, candPool = null, candIdx = -1;

      const scan = (pool) => {
        for (let i = 0; i < pool.cap; i++) {
          if (!pool.alive[i]) continue;
          const g = EV.Genome.get(w.gstore, pool.genome[i]);
          if (!g || !g.overflow) continue;
          const sp = w.speciesMap.get(pool.speciesId[i]);
          if (!sp) continue;
          const v = EV.Genome.vectorOf(g);
          const sim = U.cosN(v, sp.centroid, v.length);
          if (sim < candSim) { candSim = sim; candG = g; candPool = pool; candIdx = i; }
        }
      };
      scan(p); scan(a);
      if (!candG) return;

      const oldSp = w.speciesMap.get(candPool.speciesId[candIdx]);
      const v = EV.Genome.vectorOf(candG);
      if (oldSp) {
        EV.Species.removeMember(oldSp, candG, v);
        if (oldSp.overflowCount > 0) oldSp.overflowCount--;
      }
      candG.overflow = false;
      const sp = EV.Species.create(w, candG, v);
      EV.Species.addMember(w, sp, candG, v);
      candPool.speciesId[candIdx] = sp.id;
      EV.World.founderCohort(w, sp, candG, candPool.x[candIdx], candPool.y[candIdx],
        candPool === a ? 1 : 0, candPool.sex[candIdx]);
    },

    /* 基因模式下的“同类”判定：不看 speciesId 标签，只看基因向量余弦。
     * 旧模式仍保持 speciesId 语义，方便随时把 SPECIES_GENE_ONLY 关掉。 */
    same(w, kind, i, j) {
      const pool = kind === 1 ? w.animals : w.plants;
      if (!pool || !pool.alive[i] || !pool.alive[j]) return false;
      if (!geneOnly()) return pool.speciesId[i] === pool.speciesId[j];
      if (pool.speciesId[i] === pool.speciesId[j]) return true;
      const s = geneSim(w, kind, i, j);
      return s >= C.SPECIES_GENE_CUT;
    },

    /* 个体自己的食性角色。物种质心/创始者的 role 在混合基因群里会失真，
     * 所以代谢、捕食、繁殖、统计一律读个体基因组，而不是 sp.role。 */
    roleAt(w, kind, i) {
      const g = geneOf(w, kind, i);
      if (!g) return kind === 0 ? 0 : 1;
      return EV.Genome.roleOfGene(g);
    },

    sigAt(w, kind, i) {
      const g = geneOf(w, kind, i);
      return g ? g.sig : 0;
    },

    /* UI：物种排序（按成员数降序） */
    sorted(w) {
      return w.speciesList.slice().sort((x, y) => y.count - x.count);
    },

    roleName(sp) {
      if (!sp) return '未知';
      if (sp.kind === 0) return '植物';
      if (geneOnly()) {
        const r = sp.role === 2 ? '肉食' : sp.role === 3 ? '杂食' : '食草';
        return sp.geneMixed ? '基因群（混合，多数' + r + '）' : '基因群（多数' + r + '）';
      }
      return EV.Loci.ROLE_NAME[sp.role] || '异常';
    },

    /* 名称前加分类标签：植物 / 食草动物 / 肉食动物 / 杂食动物。
     * 基因模式下一个群可能混入不同食性，显示为“基因群”，避免用创始者角色误导。 */
    displayName(sp) {
      if (!sp) return '未知';
      const base = sp.name || ('物种-' + sp.id);
      if (sp.kind === 0) return base.indexOf('植物') === 0 ? base : '植物·' + base;
      if (geneOnly()) return '基因群·' + base;
      const tag = sp.role === 2 ? '肉食动物' : sp.role === 3 ? '杂食动物' : '食草动物';
      return base.indexOf(tag) === 0 ? base : tag + '·' + base;
    },

    displayNameFor(kind, role, name) {
      const tag = kind === 0 ? '植物' :
        (role === 2 ? '肉食动物' : role === 3 ? '杂食动物' : '食草动物');
      const base = name || '未命名';
      return base.indexOf(tag) === 0 ? base : tag + '·' + base;
    },


    colorOf(w, id) {
      const sp = w.speciesMap.get(id);
      return sp ? sp.color : { fill: '#999', stroke: '#444', hue: 0 };
    }
  };
})();
