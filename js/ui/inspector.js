/* 演化 · 查看模块（占剩余高度，内部滚动）
 * 支持 个体（动物/植物）、物种、尸体 三类对象；点击画布对象或物种列表进入。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const D = () => EV.UI.dom;

  const TEMPER_NAME = { boldness: '胆量', aggression: '攻击性', flight: '逃跑倾向', ambush: '伏击', sociability: '群居性', explore: '探索性' };
  const BONUS_NAME = {
    sizeB: '体型', speedB: '腿部', attackB: '攻击', visionB: '眼睛', fecB: '性器官',
    hpB: '生命', metabB: '代谢', heightB: '树干', solarB: '树冠太阳能', absorbB: '树根吸水', capB: '树冠容量'
  };
  const SEX_NAME = ['无性', '雄', '雌'];
  const VEC_ANIMAL_LABELS = [
    '体型', '腿', '眼', '鼻', '攻击', '生殖', '同类相食',
    '味型', '腿味', '攻味', '眼味', '鼻味',
    '寿命', '幼体期', '繁殖方式', '每胎', '变异率', '植食消化', '肉食消化',
    '出生能量', '群居', '通讯', '饱食'
  ];
  const VEC_PLANT_LABELS = [
    '树干高', '根吸水', '根储能', '冠恢复', '冠太阳能', '冠蒸发', '冠形状',
    '结实率', '寿命', '幼体期', '繁殖方式', '变异率', '每胎种子',
    '种子储能', '种子结构', '种子需水', '种子代谢', '飞散距离', '发芽时间'
  ];

  /* 基因按“影响的部位/器官”分组，基因弹窗按这个顺序展示。
   * 每个基因只出现一次；分组里没列到的基因最后落到“其他”。 */
  const GENE_GROUPS_ANIMAL = [
    { name: '整体 / 体型', keys: ['size'] },
    { name: '腿 / 运动', keys: ['legs'] },
    { name: '眼 / 视觉', keys: ['eyes'] },
    { name: '鼻 / 嗅觉', keys: ['nose'] },
    { name: '颌牙 / 攻击', keys: ['attack'] },
    { name: '皮毛 / 体表', keys: ['fur'] },
    { name: '脚形 / 水陆', keys: ['footAquatic', 'waterAffinity'] },
    { name: '地形适应', keys: ['swampAdapt', 'rockAdapt', 'snowAffinity'] },
    { name: '胃 / 消化', keys: ['satiety', 'digestPlant', 'digestMeat'] },
    { name: '生殖器官', keys: ['fecundity', 'birthCount', 'reproMode', 'birthEnergy'] },
    { name: '群居 / 发声 / 同类相食', keys: ['herding', 'communication', 'cannibalism'] },
    { name: '寿命 / 成长', keys: ['longevity', 'larvalDays'] },
    { name: '变异', keys: ['mutationRate'] }
  ];

  const GENE_GROUPS_PLANT = [
    { name: '形态 / 高度', keys: ['height', 'crownShape'] },
    { name: '光合 / 树冠', keys: ['crownSolar', 'crownRecover'] },
    { name: '根系 / 水分', keys: ['rootAbsorb', 'rootStore', 'crownEvap', 'swampTol', 'aquatic'] },
    { name: '种子扩散', keys: ['seedEnergy', 'seedMass', 'seedWater', 'seedMetab', 'seedDispersal', 'seedGermTime'] },
    { name: '防御', keys: ['thorn'] },
    { name: '生殖', keys: ['fecundity', 'birthCount', 'reproMode'] },
    { name: '寿命 / 成长', keys: ['longevity', 'larvalDays'] },
    { name: '变异', keys: ['mutationRate'] }
  ];

  /* 基因悬浮说明：统一挂在 body 上，避免被弹窗滚动区域裁掉。 */
  let geneTipEl = null, geneTipText = '';
  function ensureGeneTip() {
    if (geneTipEl) return geneTipEl;
    geneTipEl = D().el('div', 'gene-tip');
    geneTipEl.style.display = 'none';
    document.body.appendChild(geneTipEl);
    return geneTipEl;
  }
  function positionGeneTip(x, y) {
    const el = ensureGeneTip();
    const pad = 12;
    el.style.left = '0px'; el.style.top = '0px';
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x + 14, top = y + 16;
    if (left + w > window.innerWidth - pad) left = window.innerWidth - w - pad;
    if (left < pad) left = pad;
    if (top + h > window.innerHeight - pad) top = y - h - 12;
    if (top < pad) top = pad;
    el.style.left = left + 'px'; el.style.top = top + 'px';
  }
  function showGeneTip(text, x, y) {
    if (!text) return;
    const el = ensureGeneTip();
    if (geneTipText !== text) { el.textContent = text; geneTipText = text; }
    el.style.display = 'block';
    positionGeneTip(x, y);
  }
  function hideGeneTip() {
    if (geneTipEl) geneTipEl.style.display = 'none';
  }
  function attachTip(el, text) {
    if (!text || !el) return;
    el.classList.add('has-tip');
    el.setAttribute('aria-label', text);
    el.addEventListener('mouseenter', e => showGeneTip(text, e.clientX, e.clientY));
    el.addEventListener('mousemove', e => positionGeneTip(e.clientX, e.clientY));
    el.addEventListener('mouseleave', hideGeneTip);
  }
  function geneDesc(kind, k) {
    const t = EV.Loci.GENE_DESC || {};
    const own = t[kind === 1 ? 'animal' : 'plant'] || {};
    if (own[k]) return own[k];
    return (t.common && t.common[k]) || '';
  }
  function bonusDesc(k) { return (EV.Loci.GENE_DESC && EV.Loci.GENE_DESC.bonus && EV.Loci.GENE_DESC.bonus[k]) || ''; }
  function temperDesc(k) { return (EV.Loci.GENE_DESC && EV.Loci.GENE_DESC.temper && EV.Loci.GENE_DESC.temper[k]) || ''; }
  document.addEventListener('mousedown', hideGeneTip, true);
  document.addEventListener('wheel', hideGeneTip, { capture: true, passive: true });
  window.addEventListener('blur', hideGeneTip);

  function geneLabel(kind, k) {
    const table = EV.Loci.GENE_LABEL[kind === 1 ? 'animal' : 'plant'];
    return (table && table[k]) || k;
  }

  function fmtGene(kind, k, v) {
    if (k === 'reproMode') return v ? '无性' : '有性';
    if (k === 'crownShape') return v === 3 ? '林下灌冠' : (v === 2 ? '塔形/雪松冠' : (v === 1 ? '三角形' : '圆形'));
    if (k === 'fur') return (v * 100).toFixed(0) + '%' + (v >= 0.65 ? '（厚毛）' : (v <= 0.25 ? '（薄毛）' : '（中等）'));
    if (k === 'swampAdapt' || k === 'swampTol') return (v * 100).toFixed(0) + '%';
    if (k === 'longevity') return Math.round(v) + ' 天';
    if (k === 'larvalDays') return v.toFixed(2) + ' 天';
    if (k === 'fecundity') return v.toFixed(0) + (kind === 1 ? '（性器官强度）' : '（结实率）');
    if (k === 'birthCount') return Math.round(v) + ' 个';
    if (k === 'seedGermTime') return v.toFixed(0) + ' / 100（' + (0.3 + 2.2 * v / 100).toFixed(2) + ' 天）';
    if (k === 'seedDispersal') return v.toFixed(0) + ' / 100（' + (30 + 130 * v / 100).toFixed(0) + ' px）';
    if (k === 'seedWater') return v.toFixed(0) + ' / 100（' + (2 + 18 * v / 100).toFixed(1) + ' 水）';
    if (k === 'seedMetab') return v.toFixed(0) + ' / 100（' + (0.08 + 0.32 * v / 100).toFixed(3) + ' /天）';
    if (k === 'seedEnergy') return v.toFixed(0) + ' / 100';
    if (k === 'mutationRate') return (v * 100).toFixed(0) + '%';
    if (k === 'herding' || k === 'communication' || k === 'cannibalism' ||
      k === 'digestPlant' || k === 'digestMeat') return (v * 100).toFixed(0) + '%';
    if (typeof v === 'number') return Math.abs(v) < 10 ? v.toFixed(2) : v.toFixed(1);
    return String(v);
  }

  /* 全基因页：把该生物所有可遗传的基因摊平列出，不再只给一部分。
   * 按“眼睛 / 鼻子 / 颌牙 / 皮毛 / 脚形 / 胃 / 生殖器官……”分组，
   * 每组一个小标题，方便直接跳到关注的部位。 */
  function allGeneBox(g, kind) {
    const box = D().el('div');
    const list = kind === 1
      ? [].concat(EV.Loci.ANIMAL, EV.Loci.COMMON)
      : [].concat(EV.Loci.PLANT, EV.Loci.COMMON);
    const byKey = Object.create(null);
    for (const l of list) {
      if (l.k === 'flavor') continue;
      byKey[l.k] = l;
    }
    const groups = kind === 1 ? GENE_GROUPS_ANIMAL : GENE_GROUPS_PLANT;
    const used = Object.create(null);
    for (const group of groups) {
      const rows = [];
      for (const k of group.keys) {
        const l = byKey[k];
        if (!l) continue;
        used[k] = 1;
        rows.push([geneLabel(kind, k), fmtGene(kind, k, g[k]), geneDesc(kind, k)]);
      }
      if (!rows.length) continue;
      box.appendChild(subhead(group.name, 'gene-group'));
      box.appendChild(kv(rows));
    }
    const rest = list.filter(l => l.k !== 'flavor' && !used[l.k]);
    if (rest.length) {
      box.appendChild(subhead('其他', 'gene-group'));
      box.appendChild(kv(rest.map(l => [geneLabel(kind, l.k), fmtGene(kind, l.k, g[l.k]), geneDesc(kind, l.k)])));
    }
    return box;
  }

  function kv(rows) {
    const box = D().el('div', 'kv');
    for (const r of rows) {
      const k = D().el('div', 'k', r[0]);
      if (r[2]) attachTip(k, r[2]);
      box.appendChild(k);
      const v = D().el('div', 'v', r[1]);
      box.appendChild(v);
    }
    return box;
  }

  function bar(label, value, max, color, text) {
    const row = D().el('div', 'bar-row');
    row.appendChild(D().el('div', 'k', label));
    const wrap = D().el('div', 'bar-wrap');
    const fill = D().el('i');
    fill.style.width = Math.max(0, Math.min(100, value / Math.max(1e-6, max) * 100)) + '%';
    fill.style.background = color;
    wrap.appendChild(fill);
    row.appendChild(wrap);
    row.appendChild(D().el('div', 'num', text != null ? text : Math.round(value) + '/' + Math.round(max)));
    return row;
  }

  /* 环形仪表：把 0~max 的比值画成圆环，中心显示短数值。
   * 动态量统一走这一套：环负责“余量/强度”，中心负责精确值，
   * 标签只写属性名，所以一行能并排放下多个属性，扫一眼就能比较。
   * it.center 可传任意短文本（如 32.0°、1.5 天、—），未传时显示百分比。 */
  function gaugeGrid(items, opts) {
    const box = D().el('div', opts && opts.cls ? 'gauges ' + opts.cls : 'gauges');
    for (const it of items) {
      const p = U.clamp((it.value / Math.max(1e-6, it.max)) * 100, 0, 100);
      const cell = D().el('div', 'gauge');
      cell.title = it.label + '：' + (it.detail || it.center || (Math.round(p) + '%'));
      const ring = D().el('div', 'gauge-ring');
      const color = it.color || '#a87d54';
      ring.style.background = 'conic-gradient(' + color + ' 0 ' + p.toFixed(1) +
        '%, var(--line-soft, #414c5a) ' + p.toFixed(1) + '% 100%)';
      const hole = D().el('div', 'gauge-hole');
      hole.appendChild(D().el('b', 'gauge-num', it.center != null ? it.center : (Math.round(p) + '%')));
      ring.appendChild(hole);
      cell.appendChild(ring);
      const label = D().el('div', 'gauge-label');
      if (it.icon) label.appendChild(D().el('i', 'gauge-icon ico-' + it.icon));
      label.appendChild(document.createTextNode(it.label));
      cell.appendChild(label);
      if (it.sub) cell.appendChild(D().el('div', 'gauge-sub', it.sub));
      box.appendChild(cell);
    }
    return box;
  }

  /* 繁殖周期不再单独做卡片；只返回两组数据：
   * items 直接并进总圆环网格，rows 直接并进总数值表。
   * 这样繁衍周期和生命、饱腹、速度等数值在同一块区域里，不再多一个外框。 */
  function reproData(o) {
    const ratio = U.clamp(o.ratio || 0, 0, 1);
    const items = [{
      label: '周期进度',
      value: ratio * 100,
      max: 100,
      color: o.color || '#4a9d6a',
      /* 圆环中心显示进度百分比，下方小字显示当前周期天数；
       * 这样“繁衍周期”可以单独做成一个环，不再重复显示天数。 */
      center: Math.round(ratio * 100) + '%',
      sub: o.cycle != null ? o.cycle.toFixed(1) + '天' : Math.round(ratio * 100) + '%',
      detail: o.cycle != null ? o.cycle.toFixed(1) + ' 天 · ' + Math.round(ratio * 100) + '%' : null
    }];
    if (o.sub) {
      items.push({
        label: o.sub.label,
        value: o.sub.value,
        max: Math.max(1, o.sub.max),
        color: o.sub.color || '#a87d54',
        sub: Math.round(U.clamp(o.sub.value / Math.max(1e-6, o.sub.max), 0, 1) * 100) + '%'
      });
    }
    const rows = [];
    if (o.cycle != null) rows.push(['繁衍周期', o.cycle.toFixed(1) + ' 天']);
    rows.push(['繁殖阶段', o.title + (o.status ? ' · ' + o.status : '')]);
    if (o.left) rows.push(['周期进度', o.left]);
    if (o.right) rows.push(['下一次', o.right]);
    if (o.note) rows.push(['繁殖参数', o.note]);
    return { items: items, rows: rows };
  }

  /* 比例堆叠条：性别构成、繁殖方式、能量去向这类“整体切成几块”的数据。 */
  function stackBar(segments, showValue) {
    const wrap = D().el('div', 'stack-wrap');
    const total = Math.max(1e-6, segments.reduce((n, s) => n + Math.max(0, s.value), 0));
    const barBox = D().el('div', 'stack');
    for (const s of segments) {
      if (!(s.value > 0)) continue;
      const seg = D().el('i', 'stack-seg');
      seg.style.width = (s.value / total * 100).toFixed(2) + '%';
      seg.style.background = s.color;
      seg.title = s.name + '：' + Math.round(s.value);
      barBox.appendChild(seg);
    }
    wrap.appendChild(barBox);
    const legend = D().el('div', 'stack-legend');
    for (const s of segments) {
      const item = D().el('span', 'item');
      const dot = D().el('i', 'dot');
      dot.style.background = s.color;
      item.appendChild(dot);
      item.appendChild(document.createTextNode(s.name + (showValue === false ? '' : ' ' + Math.round(s.value))));
      legend.appendChild(item);
    }
    wrap.appendChild(legend);
    return wrap;
  }

  /* 比例圆环：性别构成、繁殖方式这种“一个圆切成几块”的数据。
   * 与单个属性的圆环同一套视觉，不再单独造横向堆叠条。 */
  function donutChart(segments, centerText) {
    const wrap = D().el('div', 'donut-wrap');
    const total = Math.max(1e-6, segments.reduce((n, s) => n + Math.max(0, s.value), 0));
    const ring = D().el('div', 'donut-ring');
    const stops = [];
    let at = 0;
    for (const s of segments) {
      if (!(s.value > 0)) continue;
      const next = at + s.value / total * 100;
      stops.push(s.color + ' ' + at.toFixed(2) + '% ' + next.toFixed(2) + '%');
      at = next;
    }
    ring.style.background = stops.length
      ? 'conic-gradient(' + stops.join(',') + ')'
      : 'var(--line-soft)';
    const hole = D().el('div', 'donut-hole');
    hole.appendChild(D().el('b', null, centerText || ''));
    ring.appendChild(hole);
    wrap.appendChild(ring);

    const legend = D().el('div', 'stack-legend');
    for (const s of segments) {
      const item = D().el('span', 'item');
      const dot = D().el('i', 'dot');
      dot.style.background = s.color;
      item.appendChild(dot);
      item.appendChild(document.createTextNode(s.name + ' ' + Math.round(s.value)));
      legend.appendChild(item);
    }
    wrap.appendChild(legend);
    return wrap;
  }

  /* 判种向量圆环：每一维仍按 0~1 画成圆环，和状态属性保持同一种视觉语言。 */
  function vecRings(values, labels, color) {
    const items = [];
    for (let k = 0; k < values.length; k++) {
      const v = Number(values[k]) || 0;
      items.push({
        label: labels[k] || ('维 ' + k),
        value: U.clamp(v * 100, 0, 100),
        max: 100,
        color: color || '#a87d54',
        sub: v.toFixed(2)
      });
    }
    return gaugeGrid(items);
  }  /* 大数字卡片：适合成员数、诞生日、累计出生/死亡这种单值。 */
  function statTiles(items) {
    const box = D().el('div', 'stat-tiles');
    for (const it of items) {
      const cell = D().el('div', 'stat-tile');
      cell.appendChild(D().el('div', 'num', it.value));
      cell.appendChild(D().el('div', 'lab', it.label));
      if (it.sub) cell.appendChild(D().el('div', 'sub', it.sub));
      box.appendChild(cell);
    }
    return box;
  }

  /* 判种向量条：0~1 的每一维都画成短条，不再只给前 8 个数字。 */
  function vecBars(values, labels, color) {
    const box = D().el('div', 'vec-bars');
    for (let k = 0; k < values.length; k++) {
      const v = Number(values[k]) || 0;
      const p = U.clamp(v * 100, 0, 100);
      const row = D().el('div', 'vec-row');
      row.title = (labels[k] || ('维 ' + k)) + '：' + v.toFixed(4);
      row.appendChild(D().el('div', 'k', labels[k] || ('维 ' + k)));
      const wrap = D().el('div', 'bar-wrap');
      const fill = D().el('i');
      fill.style.width = p.toFixed(1) + '%';
      fill.style.background = color || '#a87d54';
      wrap.appendChild(fill);
      row.appendChild(wrap);
      row.appendChild(D().el('div', 'num', v.toFixed(2)));
      box.appendChild(row);
    }
    return box;
  }

  function chips(items) {
    const box = D().el('div', 'chips');
    for (const it of items) {
      const c = D().el('span', 'chip' + (it.cls ? ' ' + it.cls : ''), it.text);
      if (it.tip) attachTip(c, it.tip);
      box.appendChild(c);
    }
    return box;
  }

  function subhead(text, cls) {
    return D().el('div', cls ? 'subhead ' + cls : 'subhead', text);
  }

  function sexName(s) { return SEX_NAME[s] || '—'; }

  /* 动物繁殖信息：计算周期进度、状态和剩余时间。
   * 不生成独立卡片，结果由 renderAnimal 并进总圆环网格和总数值表。 */
  function animalReproInfo(w, a, i, g, adult) {
    const C = EV.CFG;
    const period = Math.max(0.1, a.reproPeriod[i] || 0);
    const canBreed = EV.Aging.canBreed(w, i);
    const pregnant = a.pregNeed[i] > 0;
    const gest = Math.max(0.1, C.GESTATION);
    let title = '繁殖周期';
    let status = '';
    let color = '#4a9d6a';
    let ratio = 0;
    let left = '';
    let right = '';
    let note = '基因周期 ' + period.toFixed(1) + ' 天 · 每胎 ' + Math.round(g.birthCount) + ' 个';
    let sub = null;

    if (!adult) {
      status = '幼体 · 未成熟';
      left = '成年后才进入繁殖';
      right = '约第 ' + (a.juvDays[i] || 0).toFixed(1) + ' 天成年';
      color = '#8e7cc3';
    } else if (!canBreed) {
      status = '衰老后期 · 已停止';
      left = '器官功能不足';
      right = '不再繁殖';
      color = '#9a8f84';
    } else if (pregnant) {
      title = '孕育周期';
      color = '#b06ab3';
      sub = {
        label: '孕育能量',
        value: a.pregEnergy[i],
        max: Math.max(1, a.pregNeed[i]),
        color: '#b06ab3'
      };
      if (a.pregDays[i] > 0) {
        status = '孕育中';
        ratio = 1 - Math.max(0, a.pregDays[i]) / gest;
        left = '已孕育 ' + Math.max(0, gest - a.pregDays[i]).toFixed(1) + ' / ' + gest.toFixed(1) + ' 天';
        right = '约第 ' + (w.day + Math.max(0, a.pregDays[i])).toFixed(1) + ' 天生产';
      } else {
        status = '孕期已满 · 等能量';
        ratio = 1;
        left = '孕期已满，能量不足';
        right = '攒够 ' + a.pregNeed[i].toFixed(1) + ' 能量后生产';
      }
    } else if (a.repro[i] === 1) {
      status = a.reproCd[i] > 0 ? '无性 · 恢复中' : '无性 · 可繁殖';
      if (a.reproCd[i] > 0) {
        const total = Math.max(period, a.reproCd[i]);
        ratio = 1 - a.reproCd[i] / total;
        left = '恢复 ' + Math.max(0, total - a.reproCd[i]).toFixed(1) + ' / ' + total.toFixed(1) + ' 天';
        right = '约第 ' + (w.day + a.reproCd[i]).toFixed(1) + ' 天';
      } else {
        ratio = 1;
        left = '无需配偶';
        right = '现在 · 第 ' + w.day.toFixed(1) + ' 天';
      }
      note += ' · 无性克隆';
    } else if (a.reproCd[i] > 0) {
      status = '繁殖恢复';
      const total = Math.max(period, a.reproCd[i]);
      ratio = 1 - a.reproCd[i] / total;
      left = '还需 ' + a.reproCd[i].toFixed(1) + ' / ' + total.toFixed(1) + ' 天';
      right = '约第 ' + (w.day + a.reproCd[i]).toFixed(1) + ' 天可再繁殖';
    } else {
      status = a.sex[i] === 1 ? '雄性 · 可交配' : '雌性 · 可受孕';
      ratio = 1;
      left = a.sex[i] === 1 ? '已就绪 · 可立即交配' : '已就绪 · 可立即受孕';
      right = '现在 · 第 ' + w.day.toFixed(1) + ' 天';
      if (a.courtCd[i] > 0) {
        status = '求偶被拒 · 冷却中';
        right = '约第 ' + (w.day + a.courtCd[i]).toFixed(1) + ' 天再求偶';
      }
    }
    return reproData({
      title: title, status: status, color: color, ratio: ratio,
      cycle: period, left: left, right: right, sub: sub, note: note
    });
  }

  /* 植物结实周期：与动物繁殖一样，只返回可并入总网格的圆环和文字行。 */
  function plantReproInfo(w, p, i, g) {
    const period = Math.max(0.1, p.reproPeriod[i] || 0);
    const remain = Math.max(0, p.fertCd[i] || 0);
    const ratio = remain > 0 ? 1 - remain / period : 1;
    const target = Math.max(1, EV.Expr.plantSeedYield(g));
    const buf = p.seedBuf && p.seedBuf[i] ? p.seedBuf[i].length : 0;
    const male = p.sex[i] === 1;
    const status = male ? '雄株 · 提供花粉' : (remain > 0 ? '结实中' : '种子释放');
    return reproData({
      title: '结实周期',
      status: status,
      color: male ? '#c58b2f' : '#4a9d6a',
      ratio: ratio,
      cycle: period,
      left: remain > 0
        ? '还需 ' + remain.toFixed(1) + ' / 周期 ' + period.toFixed(1) + ' 天'
        : '本轮结实完成',
      right: remain > 0
        ? '约第 ' + (w.day + remain).toFixed(1) + ' 天释放'
        : '现在释放 · 第 ' + w.day.toFixed(1) + ' 天',
      sub: { label: '体内种子', value: buf, max: target, color: male ? '#c58b2f' : '#5da66b' },
      note: '每胎 ' + target.toFixed(1) + ' 粒 · ' + (p.repro[i] === 0 ? '有性' : '无性')
    });
  }

  function dangerTail(a, i) {
    const j = a.threatIdx[i];
    if (a.danger[i] <= 0.005) return ' · 未见捕食者';
    if (j < 0 || !a.alive[j]) return ' · 来自同类声音警报，威胁坐标 ' + a.threatDist[i].toFixed(0) + ' px';
    return ' · 最近捕食者 S' + a.speciesId[j] + ' 相距 ' + a.threatDist[i].toFixed(0) + ' px';
  }

  /* 当前真正参与决策的视野：年龄（幼体/老年）+ 伤势会缩小，肉食/杂食再乘捕食者感知 */
  function currentVision(w, a, i) {
    const hpR = a.hp[i] / Math.max(1, a.hpMax[i]);
    let v = EV.Aging.vision(w, i) * (1 - 0.75 * (1 - hpR));
    const role = EV.Species.roleAt(w, 1, i);
    if (role === 2 || role === 3) v *= EV.P.predatorVision;
    return v;
  }

  /* 竞争圈内的植物数量：半径按当前树高计算，和 SimPlant.slowAll 完全一致。 */
  function ringCounts(w, i) {
    const p = w.plants;
    const ring = EV.SimPlant && EV.SimPlant.compRingRadius
      ? EV.SimPlant.compRingRadius(p.h[i])
      : EV.P.ringRadius;
    const grid = w.grids.plants;
    let same = 0, diff = 0;
    if (!grid) return { same: 0, diff: 0, ring: ring };
    const n = EV.Grid.query(grid, p.x[i], p.y[i], ring);
    const buf = grid.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i || !p.alive[j]) continue;
      if (U.dist2(p.x[i], p.y[i], p.x[j], p.y[j]) > ring * ring) continue;
      if (EV.Species.same(w, 0, j, i)) same++;
      else diff++;
    }
    return { same: same, diff: diff, ring: ring };
  }

  /* 物种栖息偏好：取当前存活成员的结构平均值。没有成员时返回 0。 */
  function speciesHabitat(w, sp) {
    const pool = sp.kind === 1 ? w.animals : w.plants;
    let n = 0, water = 0, swamp = 0, snow = 0, rock = 0, foot = 0, fur = 0, cold = 0, shade = 0;
    for (let i = 0; i < pool.cap; i++) {
      if (!pool.alive[i] || pool.speciesId[i] !== sp.id) continue;
      n++;
      if (sp.kind === 1) {
        foot += pool.footAquatic ? pool.footAquatic[i] : 0;
        water += pool.waterAffinity ? pool.waterAffinity[i] : 0;
        swamp += pool.swampAdapt ? pool.swampAdapt[i] : 0;
        snow += pool.snowAffinity ? pool.snowAffinity[i] : 0;
        rock += pool.rockAdapt ? pool.rockAdapt[i] : 0;
        fur += pool.fur ? pool.fur[i] : 0;
      } else {
        water += pool.aquatic ? pool.aquatic[i] : 0;
        swamp += pool.swampTol ? pool.swampTol[i] : 0;
        cold += pool.coldHardiness ? pool.coldHardiness[i] : 0;
        shade += pool.shadeTol ? pool.shadeTol[i] : 0;
      }
    }
    const avg = (v) => n > 0 ? v / n : 0;
    if (sp.kind === 1) {
      return [
        { label: '水域', value: avg(water) * 100, max: 100, color: '#3d8fd1', icon: 'water' },
        { label: '沼泽', value: avg(swamp) * 100, max: 100, color: '#6f8f5a', icon: 'swamp' },
        { label: '冰雪', value: Math.max(avg(snow), avg(fur) * 0.85) * 100, max: 100, color: '#89a9c9', icon: 'snow' },
        { label: '山地', value: avg(rock) * 100, max: 100, color: '#8a7a68', icon: 'rock' },
        { label: '陆地', value: U.clamp(1 - 0.62 * avg(foot) - 0.58 * avg(swamp) -
          0.30 * avg(snow) - 0.25 * avg(rock), 0, 1) * 100, max: 100, color: '#a87d54', icon: 'land' },
        { label: '脚形', value: avg(foot) * 100, max: 100, color: '#4f9aaa', icon: 'foot' }
      ];
    }
    return [
      { label: '水生', value: avg(water) * 100, max: 100, color: '#3d8fd1' },
      { label: '耐涝', value: avg(swamp) * 100, max: 100, color: '#6f8f5a' },
      { label: '耐寒', value: avg(cold) * 100, max: 100, color: '#89a9c9' },
      { label: '耐荫', value: avg(shade) * 100, max: 100, color: '#8f7fc0' }
    ];
  }

  EV.UI.Inspector = {
    init(state) {
      D().qs('inspect-clear').addEventListener('click', () => {
        state.selection = null;
        EV.UI.Inspector.render(state);
      });
      const followBtn = D().qs('inspect-follow');
      if (followBtn) {
        followBtn.addEventListener('click', () => {
          const sel = state.selection;
          if (!sel || (sel.type !== 'animal' && sel.type !== 'plant')) return;
          if (state.follow && state.follow.type === sel.type && state.follow.idx === sel.idx) {
            EV.Follow.stop(state);
          } else {
            EV.Follow.start(state);
            EV.UI.Inspector.render(state);
          }
        });
      }
    },

    refreshFollow(state, sel) {
      const btn = D().qs('inspect-follow');
      if (!btn) return;
      const can = !!sel && (sel.type === 'animal' || sel.type === 'plant');
      btn.classList.toggle('hidden', !can);
      if (!can) return;
      const on = !!state.follow && state.follow.type === sel.type && state.follow.idx === sel.idx;
      btn.textContent = on ? '取消跟随' : '跟随';
      btn.classList.toggle('on', on);
      btn.title = on ? '停止跟随，镜头停在当前位置' : '跟随所选个体：镜头锁定并让它保持在屏幕中央';
    },

    render(state) {
      const body = D().qs('inspect-body');
      const title = D().qs('inspect-title');
      if (!body) return;
      D().clear(body);

      const sel = state.selection;
      const w = state.world;
      if (!sel) {
        title.textContent = '查看';
        this.refreshFollow(state, null);
        body.appendChild(D().el('div', 'hint', '暂停后点击世界中的个体 / 尸体，或点击物种列表中的一行。'));
        return;
      }

      this.refreshFollow(state, sel);

      if (sel.type === 'animal') {
        if (!w.animals.alive[sel.idx]) { state.selection = null; EV.UI.Inspector.render(state); return; }
        this.renderAnimal(state, body, title, sel.idx);
      } else if (sel.type === 'plant') {
        if (!w.plants.alive[sel.idx]) { state.selection = null; EV.UI.Inspector.render(state); return; }
        this.renderPlant(state, body, title, sel.idx);
      } else if (sel.type === 'corpse') {
        if (!w.corpses.alive[sel.idx]) { state.selection = null; EV.UI.Inspector.render(state); return; }
        this.renderCorpse(state, body, title, sel.idx);
      } else if (sel.type === 'seed') {
        if (!w.seeds || !w.seeds.alive[sel.idx]) { state.selection = null; EV.UI.Inspector.render(state); return; }
        this.renderSeed(state, body, title, sel.idx);
      } else if (sel.type === 'species') {
        const sp = w.speciesMap.get(sel.id);
        if (!sp) { state.selection = null; EV.UI.Inspector.render(state); return; }
        this.renderSpecies(state, body, title, sp);
      }
    },

    /* ---------- 动物个体 ---------- */
    renderAnimal(state, body, title, i) {
      const w = state.world, a = w.animals;
      const g = EV.Genome.get(w.gstore, a.genome[i]);
      const sp = w.speciesMap.get(a.speciesId[i]);
      const adult = a.age[i] >= a.juvDays[i];
      const ag = EV.Aging.describe(w, i);
      title.textContent = 'S' + a.speciesId[i] + ' ' + (sp ? EV.Species.displayName(sp) : '未知') + ' · ' + sexName(a.sex[i]);

      /* 决策解释放在标题下方，点开就能先看到“为什么做这件事”。
       * 新增“移动目的/攻击目标”：不是只显示意图名，而是显示当前承诺
       * 的目的地、距离、锁定状态，以及正在追的猎物。 */
      const gi = EV.Behavior.goalInfo(w, i);
      body.appendChild(kv([
        ['当前意图', EV.Behavior.intentName(a.intent[i]) + ' · ' + (a.actMode[i] ? '移动' : '静止') +
          (EV.Terrain.waterCover(w.terrain, a.x[i], a.y[i]) > 0.45 ? ' · 游泳中' : '')],
        ['主要任务', EV.Behavior.mainTaskName(w, i)],
        ['移动目的', gi.move],
        ['攻击目标', gi.attack || '无'],
        ['决策原因', EV.Behavior.describe(w, i)]
      ]));

      /* 图形化状态栏：圆环看生命余量、饱腹/水分、年龄和当前状态。
       * 进食剩余属于“消化状态”，放在状态行里，不再单独占一个部位行。 */
      const C = EV.CFG;
      const maxSpeed = Math.max(1, EV.Aging.speedNow(w, i));
      const crowdStress = EV.Behavior.crowdStressAt ? EV.Behavior.crowdStressAt(w, i, a.x[i], a.y[i]) : 0;
      const eatLeft = a.eatT[i] > 0 ? a.eatT[i] : 0;
      const vitals = [
        { label: '健康', value: a.hp[i], max: a.hpMax[i], color: '#c0504d', center: Math.round(a.hp[i]) + '',
          sub: Math.round(a.hp[i]) + '/' + Math.round(a.hpMax[i]) },
        { label: '饱腹', value: a.sat[i], max: a.satMax[i], color: '#c9a227', center: Math.round(a.sat[i]) + '',
          sub: Math.round(a.sat[i]) + '/' + Math.round(a.satMax[i]) },
        { label: '进食剩余', value: eatLeft, max: Math.max(0.1, EV.CFG.EAT_DWELL), color: '#4a9d6a',
          center: eatLeft > 0 ? eatLeft.toFixed(1) + 's' : '—', sub: '当前进食' },
        { label: '水分', value: a.water[i], max: a.wMax[i], color: '#3d8fd1', center: Math.round(a.water[i]) + '',
          sub: Math.round(a.water[i]) + '/' + Math.round(a.wMax[i]) },
        { label: '年龄', value: a.age[i], max: Math.max(1, ag.longevity), color: '#8e7cc3', center: a.age[i].toFixed(0),
          sub: a.age[i].toFixed(0) + '/' + ag.longevity.toFixed(0) },
        { label: '危险感', value: a.danger[i] * 100, max: 100, color: '#d35400', center: Math.round(a.danger[i] * 100) + '%',
          sub: '0~100%' },
        { label: '舒适感', value: (a.comfort[i] || 0) * 100, max: 100, color: '#5f9e8f',
          center: Math.round((a.comfort[i] || 0) * 100) + '%',
          sub: '0~100%' + (crowdStress > 0.01 ? ' · 拥挤 ' + Math.round(crowdStress * 100) + '%' : '') }
      ];
      for (const it of vitals) it.sec = '状态';
      const repro = animalReproInfo(w, a, i, g, adult);
      const allGauges = vitals.slice();
      const textRows = repro.rows.filter(r => r[0] !== '繁衍周期' && r[0] !== '周期进度');
      allGauges.push({
        label: '速度', value: a.speedNow[i], max: maxSpeed, color: '#4a9d6a', sec: '运动',
        center: Math.round(a.speedNow[i]) + '',
        sub: Math.round(a.speedNow[i]) + '/' + Math.round(maxSpeed)
      });
      repro.items.forEach(it => { it.sec = '生殖'; });
      allGauges.push.apply(allGauges, repro.items);
      if (a.reproPeriod && a.reproPeriod[i] > 0) {
        const cycleDays = a.reproPeriod[i];
        allGauges.push({
          label: '繁衍周期', value: cycleDays, max: Math.max(5, cycleDays * 2), color: '#4a9d6a', sec: '生殖',
          center: cycleDays.toFixed(1) + '天', sub: '当前周期'
        });
      }
      if (g && g.birthCount != null) {
        allGauges.push({
          label: '每胎数量', value: g.birthCount, max: 4, color: '#b08a4a', sec: '生殖',
          center: Math.round(g.birthCount) + '个', sub: '每胎'
        });
      }

      /* 水坑与沼泽减速直接按当前地形/能力算，和 actuator 里的公式保持一致。 */
      const surf = EV.Terrain.surfaceCovers(w.terrain, a.x[i], a.y[i]);
      const foot = U.clamp(a.footAquatic ? a.footAquatic[i] : 0, 0, 1);
      const footFloor = U.clamp(C.FOOT_BUDGET_FLOOR != null ? C.FOOT_BUDGET_FLOOR : 0.12, 0.02, 0.30);
      const landShare = footFloor + (1 - 2 * footFloor) * (1 - foot);
      const waterShare = footFloor + (1 - 2 * footFloor) * foot;
      const waterSpeed = waterShare * (1 + C.AQUATIC_SPEED_BONUS * foot);
      const swampAdapt = U.clamp(a.swampAdapt ? a.swampAdapt[i] : 0, 0, 1);
      const furAdapt = U.clamp(a.fur ? a.fur[i] : 0, 0, 1);
      const snowAdapt = Math.max(U.clamp(a.snowAffinity ? a.snowAffinity[i] : 0, 0, 1), furAdapt * 0.85);
      const rockAdapt = U.clamp(a.rockAdapt ? a.rockAdapt[i] : 0, 0, 1);
      const landAdapt = U.clamp(1 - 0.62 * foot - 0.58 * swampAdapt - 0.30 * snowAdapt -
        0.25 * rockAdapt, 0.12, 1);

      /* 栖息适应：五类环境各画一个圆环，环外标签加图形图标，先看形状再看百分比。 */
      const habItems = [
        { key: 'water', label: '水域', value: foot * 100, color: '#3d8fd1', icon: 'water',
          shape: '蓝鳍与尾鳍' },
        { key: 'swamp', label: '沼泽', value: swampAdapt * 100, color: '#6f8f5a', icon: 'swamp',
          shape: '宽桨尾与蹼足' },
        { key: 'snow', label: '冰雪', value: snowAdapt * 100, color: '#89a9c9', icon: 'snow',
          shape: '白色雪缘与白毛' },
        { key: 'rock', label: '山地', value: rockAdapt * 100, color: '#8a7a68', icon: 'rock',
          shape: '三角岩板' },
        { key: 'land', label: '陆地', value: landAdapt * 100, color: '#a87d54', icon: 'land',
          shape: '叶尾' }
      ];
      const bestHab = habItems.slice().sort((x2, y2) => y2.value - x2.value)[0];
      allGauges.push.apply(allGauges, habItems.map(function (q) {
        return { label: q.label, value: q.value, max: 100, color: q.color, icon: q.icon, sec: '地形适应' };
      }));
      const habNote = D().el('div', 'inspect-note', '主导栖息：' + bestHab.label + ' ' +
        Math.round(bestHab.value) + '%；外形提示为' + bestHab.shape +
        '（适应度≥72% 且明显领先时才显示，越高附件越大；放大世界后可见）。');

      const swimFactor = U.clamp(waterSpeed, 0, 1);
      const waterPen = U.clamp(1 - swimFactor, 0, 1) * surf.water;
      const swampPen = C.SWAMP_SLOW_PENALTY * surf.swamp * (1 - swampAdapt);
      const snowAff = U.clamp(a.snowAffinity ? a.snowAffinity[i] : 0, 0, 1);
      const snowPen = U.clamp(C.SNOW_SLOW * surf.snow * (1 - 0.55 * snowAff), 0, 1);
      const rockPen = U.clamp(C.ROCK_SLOW * surf.rock * (1 - C.ROCK_ADAPT_RELIEF * rockAdapt), 0, 1);
      const dry = U.clamp(1 - surf.water - surf.swamp, 0, 1);
      const swampEff = U.clamp((swampAdapt - C.SWAMP_ADAPT_BASE) / (1 - C.SWAMP_ADAPT_BASE), 0, 1);
      const landPen = U.clamp(dry * (1 - landShare * (1 - C.SWAMP_LAND_PENALTY * swampEff)), 0, 1);
      allGauges.push(
        { label: '水坑', value: waterPen * 100, max: 100, color: '#3d8fd1', sec: '地形惩罚',
          sub: Math.round(waterPen * 100) + '%', icon: 'water' },
        { label: '沼泽', value: swampPen * 100, max: 100, color: '#6f8f5a', sec: '地形惩罚',
          sub: Math.round(swampPen * 100) + '%', icon: 'swamp' },
        { label: '冰雪', value: snowPen * 100, max: 100, color: '#89a9c9', sec: '地形惩罚',
          sub: Math.round(snowPen * 100) + '%', icon: 'snow' },
        { label: '山地', value: rockPen * 100, max: 100, color: '#8a7a68', sec: '地形惩罚',
          sub: Math.round(rockPen * 100) + '%', icon: 'rock' },
        { label: '陆地', value: landPen * 100, max: 100, color: '#a87d54', sec: '地形惩罚',
          sub: Math.round(landPen * 100) + '%', icon: 'land' }
      );
      const moveNote = D().el('div', 'inspect-note', '地形惩罚按当前脚下覆盖 × 对应适应计算：水坑看脚形，沼泽看沼泽适应，冰雪看雪偏好，山地看岩地适应，陆地看脚形预算与沼泽专化。');

      const btns = D().el('div', 'btn-row');
      const geneBtn = D().el('button', 'btn', '🧬 基因');
      geneBtn.onclick = () => {
        const box = allGeneBox(g, 1);
        box.appendChild(subhead('性别加成（' + (a.sex[i] === 1 ? '雄性套' : a.sex[i] === 2 ? '雌性套' : '未表达') + '）', 'gene-group'));
        const set = a.sex[i] === 2 ? g.sbF : g.sbM;
        const bonusGroups = [
          ['体型 / 生命', ['sizeB', 'hpB']],
          ['腿 / 速度', ['speedB']],
          ['颌牙 / 攻击', ['attackB']],
          ['眼 / 视觉', ['visionB']],
          ['生殖', ['fecB']],
          ['代谢', ['metabB']]
        ];
        for (const pair of bonusGroups) {
          const items = [];
          for (const k of pair[1]) {
            const l = EV.Loci.SEX_ANIMAL.find(q => q.k === k);
            if (!l) continue;
            const v = set[l.k];
            items.push({ text: (BONUS_NAME[l.k] || l.k) + ' ' + (v > 0 ? '+' : '') + (v * 100).toFixed(0) + '%', cls: v > 0 ? 'pos' : (v < 0 ? 'neg' : ''), tip: bonusDesc(l.k) });
          }
          if (!items.length) continue;
          box.appendChild(subhead(pair[0], 'gene-subgroup'));
          box.appendChild(chips(items));
        }
        box.appendChild(subhead('性格', 'gene-group'));
        const tc = [];
        for (const k in EV.Loci.TEMPER_DEF.herb) tc.push({ text: TEMPER_NAME[k] + ' ' + Math.round(g[k]), tip: temperDesc(k) });
        box.appendChild(chips(tc));
        EV.UI.Modal.open('基因 · S' + a.speciesId[i] + ' 个体 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };

      /* 属性页：只放最终算出来、不会天天变的静态值。 */
      const propBtn = D().el('button', 'btn', '📋 属性');
      propBtn.onclick = () => {
        const box = D().el('div');
        box.appendChild(kv([
          ['体型', a.size[i].toFixed(2)],
          ['躯体量', a.bodyMass[i].toFixed(1)],
          ['生命上限', a.hpMax[i].toFixed(1)],
          ['最大饱腹', a.satMax[i].toFixed(1)],
          ['水分上限', a.wMax[i].toFixed(1)],
          ['满速', EV.Aging.speedNow(w, i).toFixed(1) + ' px/s（基因基准 ' + a.speedBase[i].toFixed(1) + '，年龄 ×' + ag.speed.toFixed(2) + '，寒冷 ×' + EV.Aging.coldSpeedMul(w, i).toFixed(2) + '，世界 ×' + (EV.CFG.ANIMAL_SPEED_SCALE == null ? 1 : EV.CFG.ANIMAL_SPEED_SCALE).toFixed(2) + '）'],
          ['视觉范围', (EV.Aging.vision(w, i)).toFixed(0) + ' px（基因基准 ' + a.vision[i].toFixed(0) + '，年龄 ×' + ag.sense.toFixed(2) + '）'],
          ['嗅觉范围', EV.Aging.scent(w, i).toFixed(0) + ' px（基因基准 ' + a.scent[i].toFixed(0) + '，年龄 ×' + ag.sense.toFixed(2) + '）'],
          ['攻击', EV.Aging.attack(w, i).toFixed(1) + '（基因基准 ' + a.attack[i].toFixed(1) + '，年龄 ×' + ag.power.toFixed(2) +
            '，健康 ×' + ((EV.CFG.COMBAT_HP_MIN == null ? 0.55 : EV.CFG.COMBAT_HP_MIN) +
              (1 - (EV.CFG.COMBAT_HP_MIN == null ? 0.55 : EV.CFG.COMBAT_HP_MIN)) * (a.hp[i] / Math.max(1, a.hpMax[i]))).toFixed(2) + '）'],
          ['战斗力', EV.Aging.combatPower(w, i).toFixed(0) + '（当前生命 × 当前攻击 × ' +
            EV.Aging.attackRate(w, i).toFixed(1) + ' 次/秒）'],
          ['年龄阶段', ag.stage + ' · ' + ag.age.toFixed(1) + ' / ' + ag.longevity.toFixed(0) + ' 天（' + (ag.ratio * 100).toFixed(0) + '%）'],
          ['皮毛', (a.fur[i] * 100).toFixed(0) + '%（保暖 ×' + (a.fur[i] * EV.CFG.FUR_COLD_REDUCE * 100).toFixed(0) + '%，热区失水 ×' + (1 + EV.CFG.FUR_HEAT_WATER * (a.fur[i] || 0)).toFixed(2) + '，减伤 ' + (a.fur[i] * EV.CFG.FUR_DAMAGE_REDUCE * 100).toFixed(0) + '%）'],
          ['沼泽适应', ((a.swampAdapt ? a.swampAdapt[i] : 0) * 100).toFixed(0) + '%（沼泽减速与高湿失水的抵消比例）'],
          ['脚形·水生', ((a.footAquatic ? a.footAquatic[i] : 0) * 100).toFixed(0) + '%（陆地 ' +
            (landShare * 100).toFixed(0) + '%，水中 ' + (waterSpeed * 100).toFixed(0) + '%）'],
          ['水域偏好', ((a.waterAffinity ? a.waterAffinity[i] : 0) * 100).toFixed(0) + '%（只影响概率选向）'],
          ['山地适应', ((a.rockAdapt ? a.rockAdapt[i] : 0) * 100).toFixed(0) + '%（山地减速抵消与路线偏好）'],
          ['冰雪偏好', ((a.snowAffinity ? a.snowAffinity[i] : 0) * 100).toFixed(0) + '%'],
          ['每日代谢', a.metab[i].toFixed(2)],
          ['繁衍周期', a.reproPeriod[i].toFixed(1) + ' 天'],
          ['每胎数量', Math.round(g.birthCount) + ' 个'],
          ['性器官强度', a.fecundity[i].toFixed(0) + ' / 100'],
          ['寿命', g.longevity.toFixed(0) + ' 天'],
          ['成年时间', a.juvDays[i].toFixed(1) + ' 天'],
          ['出生能量', (g.birthEnergy * 100).toFixed(0) + '% 成年躯体量'],
          ['死亡掉落能量', '约 ' + EV.World.corpseNutrition(1, a.bodyMass[i], Math.max(0, a.sat[i] / Math.max(1, a.satMax[i]))).toFixed(1)]
        ]));
        EV.UI.Modal.open('属性 · S' + a.speciesId[i] + ' 个体 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };

      const kinBtn = D().el('button', 'btn', '👪 亲属');
      kinBtn.onclick = () => {
        const box = D().el('div');
        const who = (idx, expectLabel) => {
          if (idx < 0) return '—（无记录）';
          const sex = sexName(a.sex[idx]);
          if (!a.alive[idx]) return '#' + idx + ' ' + sex + ' · 已死亡';
          return '#' + idx + ' ' + sex + ' · S' + a.speciesId[idx] + ' · ' +
            a.x[idx].toFixed(0) + ',' + a.y[idx].toFixed(0);
        };
        box.appendChild(kv([
          ['母本', who(a.parentA[i])],
          ['父本', who(a.parentB[i])],
          ['配偶', who(a.spouse[i])],
          ['胎儿的父本', a.sex[i] === 2 ? who(a.pregFather[i]) : '仅雌性显示'],
          ['群居跟随', (a.parentA[i] >= 0 || a.parentB[i] >= 0)
            ? '优先跟随在世的父母（配偶优先；不贴紧）'
            : '无父母记录，自己活动']
        ]));
        const kids = [];
        for (let k = 0; k < a.cap; k++) {
          if (!a.alive[k]) continue;
          if (a.parentA[k] === i || a.parentB[k] === i) kids.push(k);
        }
        box.appendChild(subhead('子代（' + kids.length + ' 个存活）'));
        if (kids.length) {
          box.appendChild(chips(kids.slice(0, 12).map(k => ({ text: '#' + k + ' ' + sexName(a.sex[k]) }))));
          if (kids.length > 12) box.appendChild(D().el('div', 'hint', '仅显示前 12 个'));
        } else {
          box.appendChild(D().el('div', 'hint', '暂无存活子代记录'));
        }
        EV.UI.Modal.open('亲属 · S' + a.speciesId[i] + ' 个体 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };
      btns.appendChild(geneBtn); btns.appendChild(propBtn); btns.appendChild(kinBtn);

      /* 体表/体温、感官和身体能力分开入组。 */
      const heatWater = 1 + EV.CFG.TEMP_HEAT_WATER * (a.heatStress[i] || 0) *
        (1 + EV.CFG.FUR_HEAT_WATER * (a.fur[i] || 0));
      const thornLeft = (a.avoidPlant[i] > 0 && w.time < a.avoidUntil[i])
        ? a.avoidUntil[i] - w.time : 0;
      allGauges.push(
        { label: '体温', value: (a.temp[i] || 0) + 10, max: 50, color: '#d08a3e', sec: '体表与体温',
          center: Math.round(a.temp[i] || 0) + '°', sub: '热区失水 ×' + heatWater.toFixed(2) },
        { label: '冷应激', value: (a.coldStress[i] || 0) * 100, max: 100, color: '#5b8db8', sec: '体表与体温',
          center: Math.round((a.coldStress[i] || 0) * 100) + '%', sub: '低温压力' },
        { label: '热应激', value: (a.heatStress[i] || 0) * 100, max: 100, color: '#d35400', sec: '体表与体温',
          center: Math.round((a.heatStress[i] || 0) * 100) + '%', sub: '高温压力' },
        { label: '皮毛', value: (a.fur[i] || 0) * 100, max: 100, color: '#a87d54', sec: '体表与体温',
          center: Math.round((a.fur[i] || 0) * 100) + '%', sub: '保温/隔热' },
        { label: '刺痛回避', value: thornLeft, max: Math.max(0.1, EV.CFG.THORN_AVOID_TIME), color: '#b06ab3', sec: '感官',
          center: thornLeft > 0 ? Math.round(thornLeft) + 's' : '—', sub: '剩余回避' }
      );
      textRows.push(
        ['声音传播', a.commRange[i] > 0 ? a.commRange[i].toFixed(0) + ' px' : '不发声'],
        ['求偶方式', a.commRange[i] > 0 ? '叫声 + 嗅觉/视觉' : '不发声 · 嗅觉/视觉'],
        ['饥饿阈值', '饱腹 < ' + (EV.CFG.HUNGER_SAT * 100).toFixed(0) + '% 才积极捕食；饱腹 0 后扣 HP'],
        ['身体恢复', a.sat[i] > 0 ? '饱腹非零，HP 缓慢恢复中（' + EV.CFG.ANIMAL_HP_REGEN.toFixed(2) + '/天）' : '饱腹为 0，停止恢复'],
        ['年龄阶段', ag.stage + ' · ' + a.age[i].toFixed(1) + ' / ' + ag.longevity.toFixed(0) + ' 天' + (adult ? '' : '（幼体）')],
        ['位置', a.x[i].toFixed(0) + ', ' + a.y[i].toFixed(0)]
      );

      /* 能力与感知按部位入组：力量/年龄速度算运动，感知/嗅觉/视觉算感官。 */
      const scentNow = EV.Aging.scent(w, i);
      const visionNow = currentVision(w, a, i);
      allGauges.push(
        { label: '力量', value: ag.power * 100, max: 150, color: '#c0504d', sec: '运动',
          center: '×' + ag.power.toFixed(2), sub: '年龄折减' },
        { label: '年龄速度', value: ag.speed * 100, max: 150, color: '#4a9d6a', sec: '运动',
          center: '×' + ag.speed.toFixed(2), sub: '年龄折减' },
        { label: '感知', value: ag.sense * 100, max: 150, color: '#8e7cc3', sec: '感官',
          center: '×' + ag.sense.toFixed(2), sub: '年龄折减' },
        { label: '嗅觉', value: scentNow, max: Math.max(1, a.scent[i] * 1.25, scentNow), color: '#d08a3e', sec: '感官',
          center: Math.round(scentNow) + '', sub: '基准 ' + a.scent[i].toFixed(0) },
        { label: '视觉', value: visionNow, max: Math.max(1, a.vision[i] * 1.25, visionNow), color: '#5f9e8f', sec: '感官',
          center: Math.round(visionNow) + '', sub: '基准 ' + a.vision[i].toFixed(0) }
      );

      /* 按部位分组渲染：每段一个小标题，圆环固定 7 列一行，不足的留空。 */
      const secOrder = ['状态', '运动', '体表与体温', '感官', '生殖', '地形适应', '地形惩罚'];
      const bySec = Object.create(null);
      for (const it of allGauges) {
        const s = it.sec || '状态';
        (bySec[s] || (bySec[s] = [])).push(it);
      }
      for (const name of secOrder) {
        const items = bySec[name];
        if (!items || !items.length) continue;
        body.appendChild(subhead(name, 'row-head'));
        body.appendChild(gaugeGrid(items, { cls: 'g7' }));
      }
      body.appendChild(kv(textRows));

      /* 基础数值：不画圆环，用数字卡片放“当前战斗力 / 死亡掉落 / 攻击 / 体型”。 */
      const dropEnergy = EV.World.corpseNutrition(1, a.bodyMass[i],
        Math.max(0, a.sat[i] / Math.max(1, a.satMax[i])));
      body.appendChild(subhead('基础数值', 'row-head'));
      body.appendChild(statTiles([
        { label: '战斗力', value: EV.Aging.combatPower(w, i).toFixed(0), sub: '生命×攻击×频率' },
        { label: '死亡掉落', value: '约 ' + dropEnergy.toFixed(1), sub: '能量' },
        { label: '攻击', value: EV.Aging.attack(w, i).toFixed(1), sub: '当前咬合' },
        { label: '体型', value: a.size[i].toFixed(2), sub: '躯体 ' + a.bodyMass[i].toFixed(1) }
      ]));

      body.appendChild(habNote);
      body.appendChild(moveNote);
      body.appendChild(D().el('div', 'hint', '地图虚线：蓝色 = 当前视觉范围，橙色 = 嗅觉半径，紫色 = 声音传播范围。'));
      body.appendChild(btns);

      const acts = D().el('div', 'btn-row');
      const b1 = D().el('button', 'btn', '克隆一个');
      b1.onclick = () => {
        const ng = EV.Genome.clone(g);
        const idx = EV.World.spawnAnimal(state.world, a.x[i] + 14, a.y[i] + 14, ng, true);
        EV.UI.Panel.toast(state, idx >= 0 ? '已克隆投放' : '个体上限已满');
      };
      const b2 = D().el('button', 'btn', '变异投放');
      b2.onclick = () => {
        const ng = EV.Genome.cloneAndMutate(g, w.rng);
        const idx = EV.World.spawnAnimal(state.world, a.x[i] + 22, a.y[i] - 16, ng, true);
        EV.UI.Panel.toast(state, idx >= 0 ? '已投放变异个体' : '个体上限已满');
      };
      const b3 = D().el('button', 'btn warn', '删除');
      b3.onclick = () => {
        EV.World.killAnimal(w, i, 'manual', true);
        state.selection = null;
        EV.UI.Inspector.render(state);
      };
      acts.appendChild(b1); acts.appendChild(b2); acts.appendChild(b3);
      body.appendChild(acts);
    },

    /* ---------- 植物个体 ---------- */
    renderPlant(state, body, title, i) {
      const w = state.world, p = w.plants;
      const g = EV.Genome.get(w.gstore, p.genome[i]);
      const sp = w.speciesMap.get(p.speciesId[i]);
      title.textContent = 'S' + p.speciesId[i] + ' ' + (sp ? EV.Species.displayName(sp) : '植物') + ' · ' + sexName(p.sex[i]);

      /* 图形化状态栏：把树根储能、树冠、水分、年龄和当前日照放在圆环里。 */
      const light = EV.World.daylight(w);
      const vitals = [
        { label: '树根能量', value: p.nutrition[i], max: p.nutritionMax[i], color: '#d9a441',
          center: Math.round(p.nutrition[i]) + '', sub: Math.round(p.nutrition[i]) + '/' + Math.round(p.nutritionMax[i]) },
        { label: '树冠结构', value: p.crown[i], max: Math.max(1, p.crownMax[i]), color: '#5da66b',
          center: Math.round(U.clamp(p.crown[i] / Math.max(1, p.crownMax[i]), 0, 1) * 100) + '%',
          sub: Math.round(p.crown[i]) + '/' + Math.round(p.crownMax[i]) },
        { label: '水分', value: p.water[i], max: p.wMax[i], color: '#3d8fd1',
          center: Math.round(p.water[i]) + '', sub: Math.round(p.water[i]) + '/' + Math.round(p.wMax[i]) },
        { label: '树根储能', value: p.rootStore[i], max: Math.max(1, p.rootCap[i]), color: '#c58b2f',
          center: Math.round(p.rootStore[i]) + '', sub: Math.round(p.rootStore[i]) + '/' + Math.round(p.rootCap[i]) },
        { label: '年龄', value: p.age[i], max: Math.max(1, g.longevity), color: '#8e7cc3',
          center: p.age[i].toFixed(0), sub: p.age[i].toFixed(0) + '/' + g.longevity.toFixed(0) },
        { label: '日照', value: light, max: 1, color: '#d7b35d',
          center: (light * 100).toFixed(0) + '%', sub: '当前光照' }
      ];
      const repro = plantReproInfo(w, p, i, g);
      const allGauges = vitals.slice();
      for (const it of allGauges) it.sec = '状态';
      const textRows = repro.rows.slice();
      if (p.nutrition[i] <= 0) {
        textRows.push(['饥饿状态', '树根能量为 0 · 立即枯死']);
      }
      for (const it of repro.items) it.sec = '生殖';
      allGauges.push.apply(allGauges, repro.items);

      const ring = ringCounts(w, i);
      const btns = D().el('div', 'btn-row');
      const geneBtn = D().el('button', 'btn', '🧬 基因');
      geneBtn.onclick = () => {
        const box = allGeneBox(g, 0);
        const set = p.sex[i] === 2 ? g.sbF : g.sbM;
        const bonusGroups = [
          ['形态 / 高度', ['heightB']],
          ['光合 / 树冠', ['solarB', 'capB']],
          ['根系 / 水分', ['absorbB']],
          ['生殖', ['fecB']],
          ['代谢', ['metabB']]
        ];
        box.appendChild(subhead('性别加成', 'gene-group'));
        for (const pair of bonusGroups) {
          const items = [];
          for (const k of pair[1]) {
            const l = EV.Loci.SEX_PLANT.find(q => q.k === k);
            if (!l) continue;
            const v = set[l.k];
            items.push({ text: (BONUS_NAME[l.k] || l.k) + ' ' + (v > 0 ? '+' : '') + (v * 100).toFixed(0) + '%', cls: v > 0 ? 'pos' : (v < 0 ? 'neg' : ''), tip: bonusDesc(l.k) });
          }
          if (!items.length) continue;
          box.appendChild(subhead(pair[0], 'gene-subgroup'));
          box.appendChild(chips(items));
        }
        EV.UI.Modal.open('基因 · S' + p.speciesId[i] + ' 植株 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };

      const propBtn = D().el('button', 'btn', '📋 属性');
      propBtn.onclick = () => {
        const box = D().el('div');
        const depth = p.rootDepth && p.rootDepth[i] > 0
          ? p.rootDepth[i] : EV.SimPlant.rootDepthFor(p.h[i]);
        const lay = EV.SimPlant.rootLayers(depth);
        box.appendChild(kv([
          ['树干高度', p.h[i].toFixed(2)],
          ['根系深度', (depth * 100).toFixed(0) + '%（浅 ' + (lay.s * 100).toFixed(0) +
            '% · 中 ' + (lay.m * 100).toFixed(0) + '% · 深 ' + (lay.d * 100).toFixed(0) + '%）'],
          ['三层水分份额', '浅 ' + ((p.shareS[i] || 0) * 100).toFixed(0) +
            '% · 中 ' + ((p.shareM[i] || 0) * 100).toFixed(0) +
            '% · 深 ' + ((p.shareD[i] || 0) * 100).toFixed(0) + '%'],
          ['结构躯体量', p.bodyMass[i].toFixed(1)],
          ['树根储能上限', p.rootCap[i].toFixed(1)],
          ['树冠结构上限（可长到）', p.crownMax[i].toFixed(1)],
          ['原本树冠上限', p.crownBase[i].toFixed(1)],
          ['树冠恢复基因', p.crownRecoverGene[i].toFixed(0) + ' / 100'],
          ['被啃后启动恢复', p.regrowDelay[i].toFixed(2) + ' 天'],
          ['树冠生长上限', (EV.CFG.CROWN_GROW_RATE * 100).toFixed(0) + '% / 天'],
          ['树冠生长成本', EV.CFG.CROWN_GROW_COST.toFixed(2) + ' 能量 / 点'],
          ['树根吸水能力', p.rootAbsorb[i].toFixed(0) + ' / 100'],
          ['水生适应', ((p.aquatic ? p.aquatic[i] : 0) * 100).toFixed(0) + '%（水中不溺死、吸水更强；陆地根系 ' +
            ((1 - EV.CFG.AQUATIC_LAND_ROOT * (p.aquatic ? p.aquatic[i] : 0)) * 100).toFixed(0) + '%）'],
          ['树冠太阳能利用率', (p.crownSolarEff[i] * 100).toFixed(0) + '%（加成 ×' + p.sunBonus[i].toFixed(2) + '）'],
          ['满日照光合潜力', (p.crownMax[i] * p.crownSolarEff[i] * p.crownShapeSolar[i] * EV.P.photoCoef * p.sunBonus[i] * EV.CFG.CROWN_PHOTO_RATE).toFixed(1) + ' 能量/天'],
          ['树干蒸发', p.trunkEvapBase[i].toFixed(1)],
          ['满冠蒸发', (p.crownEvapEff[i] * p.crownMax[i] * p.crownShapeEvap[i]).toFixed(1)],
          ['繁衍周期', p.reproPeriod[i].toFixed(1) + ' 天'],
          ['每胎种子', EV.Expr.plantSeedYield(g).toFixed(1) + ' 粒'],
          ['种子储能', EV.Expr.seedTraits(g, p.sex[i]).energy.toFixed(1) + ' / 粒'],
          ['种子结构量', EV.Expr.seedTraits(g, p.sex[i]).mass.toFixed(1) + ' / 粒'],
          ['种子发芽需水', EV.Expr.seedTraits(g, p.sex[i]).waterNeed.toFixed(1)],
          ['种子每日代谢', EV.Expr.seedTraits(g, p.sex[i]).metab.toFixed(3)],
          ['寿命', g.longevity.toFixed(0) + ' 天'],
          ['每日代谢', p.metab[i].toFixed(2)],
          ['死亡掉落营养', '约 ' + EV.World.corpseNutrition(0, p.bodyMass[i], Math.max(0, p.nutrition[i] / Math.max(1, p.nutritionMax[i])), p.nutrition[i]).toFixed(1)]
        ]));
        EV.UI.Modal.open('属性 · S' + p.speciesId[i] + ' 植株 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };
      btns.appendChild(geneBtn);
      btns.appendChild(propBtn);

      const crownRatio = p.crown[i] / Math.max(1, p.crownMax[i]);
      const rootRatio = p.rootStore[i] / Math.max(1, p.rootCap[i]);
      const phaseText = crownRatio < 0.999
        ? '树冠生长中（' + (crownRatio * 100).toFixed(0) + '%）'
        : (rootRatio < 0.999 ? '树冠已长满 · 树根储能中' : '树冠已长满 · 树根储能已满');
      const waterHere = EV.Terrain.waterCover(w.terrain, p.x[i], p.y[i]);
      const groundHere = EV.Terrain.groundwaterAt(w.terrain, p.x[i], p.y[i]);
      const regrowLeft = p.regrowCd[i] > 0 ? p.regrowCd[i] : 0;
      allGauges.push(
        { label: '恢复倒计时', value: regrowLeft, max: Math.max(0.1, p.regrowDelay[i]), color: '#b06ab3', sec: '环境与防御',
          center: regrowLeft > 0 ? regrowLeft.toFixed(1) + '天' : '可长', sub: '被啃后' },
        { label: '有效高度', value: p.h[i], max: Math.max(1.5, p.h[i] * 1.2), color: '#a87d54', sec: '环境与防御',
          center: p.h[i].toFixed(1), sub: '树干' },
        { label: '竞争圈', value: ring.same + ring.diff, max: 60, color: '#8a7a68', sec: '环境与防御',
          center: (ring.same + ring.diff) + '', sub: '同' + ring.same + ' 异' + ring.diff },
        { label: '刺表达', value: (p.thornEff[i] || 0) * 100, max: 100, color: '#b06ab3', sec: '环境与防御',
          center: Math.round((p.thornEff[i] || 0) * 100) + '%', sub: p.thornSharp[i] > 0 ? '锋利' : '未达阈值' },
        { label: '耐遮阴', value: (p.shadeTol[i] || 0) * 100, max: 100, color: '#5da66b', sec: '环境与防御',
          center: Math.round((p.shadeTol[i] || 0) * 100) + '%', sub: '遮阴补偿' },
        { label: '耐寒', value: (p.coldHardiness[i] || 0) * 100, max: 100, color: '#89a9c9', sec: '环境与防御',
          center: Math.round((p.coldHardiness[i] || 0) * 100) + '%', sub: '低温光合' },
        { label: '耐涝', value: (p.swampTol[i] || 0) * 100, max: 100, color: '#6f8f5a', sec: '环境与防御',
          center: Math.round((p.swampTol[i] || 0) * 100) + '%', sub: '沼泽缺氧' },
        { label: '体温', value: (p.temp[i] || 0) + 10, max: 50, color: '#d08a3e', sec: '环境与防御',
          center: Math.round(p.temp[i] || 0) + '°', sub: '环境' },
        { label: '地表水', value: waterHere * 100, max: 100, color: '#3d8fd1', sec: '环境与防御',
          center: Math.round(waterHere * 100) + '%', sub: '脚下水面' },
        { label: '地下水', value: groundHere * 100, max: 100, color: '#4f7f9e', sec: '环境与防御',
          center: Math.round(groundHere * 100) + '%', sub: '根层可用' }
      );
      textRows.push(
        ['生长 / 储能', phaseText],
        ['当前光合上限', p.quota[i].toFixed(1) + ' 能量/天'],
        ['基础日代谢', p.metab[i].toFixed(2) + ' 能量/天'],
        ['光合 / 代谢', (p.quota[i] / Math.max(0.1, p.metab[i])).toFixed(2) + '×'],
        ['树冠形状', p.crownShape[i] === 3 ? '林下灌冠（矮宽、耐遮阴、低蒸发）'
          : (p.crownShape[i] === 2 ? '塔形/雪松冠（最耐寒）'
          : (p.crownShape[i] === 1 ? '三角形（较耐寒）' : '圆形（不耐寒）'))],
        ['树干刺', '基因 ' + (p.thornGene[i] || 0).toFixed(0) + ' / 100 · 有效表达 ' +
          ((p.thornEff[i] || 0) * 100).toFixed(0) + '%' +
          (p.thornSharp[i] > 0 ? '（锋利，会刺伤取食者）' : '（低于伤害阈值，不伤动物）')],
        ['物种', 'S' + p.speciesId[i] + (sp ? ' ' + EV.Species.displayName(sp) : '')]
      );

      const fullPhoto = p.crownMax[i] * p.crownSolarEff[i] * p.crownShapeSolar[i] *
        EV.P.photoCoef * p.sunBonus[i] * EV.CFG.CROWN_PHOTO_RATE;
      const flowMax = Math.max(1, p.intake[i], p.evap[i]);
      allGauges.push(
        { label: '光合配额', value: p.quota[i], max: Math.max(1, fullPhoto), color: '#d7b35d', sec: '光合与水',
          center: p.quota[i].toFixed(1), sub: '满照 ' + fullPhoto.toFixed(1) },
        { label: '实际吸水', value: p.intake[i], max: flowMax, color: '#3d8fd1', sec: '光合与水',
          center: p.intake[i].toFixed(1), sub: '水/天' },
        { label: '蒸发', value: p.evap[i], max: flowMax, color: '#c07a45', sec: '光合与水',
          center: p.evap[i].toFixed(1), sub: '水/天' },
        { label: '太阳能利用', value: p.crownSolarEff[i] * 100, max: 100, color: '#5da66b', sec: '光合与水',
          center: Math.round(p.crownSolarEff[i] * 100) + '%', sub: '加成 ×' + p.sunBonus[i].toFixed(2) },
        { label: '吸水能力', value: p.rootAbsorb[i], max: 100, color: '#4f7f9e', sec: '光合与水',
          center: p.rootAbsorb[i].toFixed(0), sub: '0~100' },
        { label: '低温光合', value: (p.coldFactor[i] || 1) * 100, max: 100, color: '#7fa6c9', sec: '光合与水',
          center: Math.round((p.coldFactor[i] || 1) * 100) + '%', sub: '当前折减' },
        { label: '低温代谢', value: (p.metabCold[i] || 1) * 100, max: 200, color: '#b06ab3', sec: '光合与水',
          center: Math.round((p.metabCold[i] || 1) * 100) + '%', sub: '维持成本' },
        { label: '水分份额', value: p.share[i] * 100, max: 100, color: '#3d8fd1', sec: '光合与水',
          center: Math.round(p.share[i] * 100) + '%', sub: '竞争后' }
      );

      const secOrder = ['状态', '生殖', '光合与水', '环境与防御'];
      const bySec = Object.create(null);
      for (const it of allGauges) {
        const s = it.sec || '状态';
        (bySec[s] || (bySec[s] = [])).push(it);
      }
      for (const name of secOrder) {
        const items = bySec[name];
        if (!items || !items.length) continue;
        body.appendChild(subhead(name, 'row-head'));
        body.appendChild(gaugeGrid(items, { cls: 'g7' }));
      }
      body.appendChild(kv(textRows));
      body.appendChild(btns);

      const items = [];
      const set = p.sex[i] === 2 ? g.sbF : g.sbM;
      for (const l of EV.Loci.SEX_PLANT) {
        const v = set[l.k];
        if (Math.abs(v) < 0.005) continue;
        items.push({ text: (BONUS_NAME[l.k] || l.k) + ' ' + (v > 0 ? '+' : '') + (v * 100).toFixed(0) + '%', cls: v > 0 ? 'pos' : 'neg' });
      }
      body.appendChild(subhead('性别加成'));
      body.appendChild(items.length ? chips(items) : D().el('div', 'hint', '无显著加成'));

      const acts = D().el('div', 'btn-row');
      const b1 = D().el('button', 'btn', '克隆一株');
      b1.onclick = () => {
        const idx = EV.World.spawnPlant(w, p.x[i] + 12, p.y[i] + 12, EV.Genome.clone(g), true);
        EV.UI.Panel.toast(state, idx >= 0 ? '已克隆' : '上限已满');
      };
      const b2 = D().el('button', 'btn warn', '删除');
      b2.onclick = () => {
        EV.World.killPlant(w, i, 'manual', true);
        state.selection = null;
        EV.UI.Inspector.render(state);
      };
      acts.appendChild(b1); acts.appendChild(b2);
      body.appendChild(acts);
    },

    /* ---------- 种子 ---------- */
    renderSeed(state, body, title, i) {
      const w = state.world, s = w.seeds;
      const g = EV.Genome.get(w.gstore, s.genome[i]);
      const sp = w.speciesMap.get(s.speciesId[i]);
      title.textContent = '种子 · S' + s.speciesId[i] + (sp ? ' ' + EV.Species.displayName(sp) : '');

      const vitals = [
        { label: '种子储能', value: s.energy[i], max: Math.max(1, s.energyMax[i]), color: '#d9a441', sub: Math.round(s.energy[i]) + '/' + Math.round(s.energyMax[i]) },
        { label: '吸水', value: s.water[i], max: Math.max(1, s.waterNeed[i]), color: '#3d8fd1', sub: Math.round(s.water[i]) + '/' + Math.round(s.waterNeed[i]) },
        { label: '发芽进度', value: s.water[i], max: Math.max(1, s.waterNeed[i]), color: '#5da66b', sub: Math.round(s.water[i] / Math.max(1, s.waterNeed[i]) * 100) + '%' }
      ];
      body.appendChild(gaugeGrid(vitals));

      const btns = D().el('div', 'btn-row');
      const geneBtn = D().el('button', 'btn', '🧬 基因');
      geneBtn.onclick = () => {
        const box = allGeneBox(g, 0);
        EV.UI.Modal.open('基因 · 种子 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };
      const propBtn = D().el('button', 'btn', '📋 属性');
      propBtn.onclick = () => {
        const t = EV.Expr.seedTraits(g, s.sex[i]);
        const box = D().el('div');
        box.appendChild(kv([
          ['种子储能上限', t.energy.toFixed(2)],
          ['种子结构量', t.mass.toFixed(2)],
          ['发芽所需水', t.waterNeed.toFixed(2)],
          ['发芽最短时间', t.germDays.toFixed(2) + ' 天'],
          ['每日种子代谢', t.metab.toFixed(3)],
          ['飞散距离', t.dispersal.toFixed(0) + ' px'],
          ['母株支付成本', t.cost.toFixed(2) + ' 能量'],
          ['物种', 'S' + s.speciesId[i] + (sp ? ' ' + EV.Species.displayName(sp) : '')],
          ['性别', sexName(s.sex[i])],
          ['水生适应', ((s.aquatic ? s.aquatic[i] : 0) * 100).toFixed(0) + '%'],
          ['脚下水面', (EV.Terrain.waterCover(w.terrain, s.x[i], s.y[i]) * 100).toFixed(0) + '%（陆生种子落水会溺死）'],
          ['状态', s.flyT[i] > 0 ? '飞散中' : (s.landed[i] ? '已落地' : '未落地')]
        ]));
        EV.UI.Modal.open('属性 · 种子 #' + i, box, [{ label: '关闭', cls: '', onClick: EV.UI.Modal.close }]);
      };
      btns.appendChild(geneBtn); btns.appendChild(propBtn);
      body.appendChild(btns);

      body.appendChild(subhead('种子状态'));
      body.appendChild(kv([
        ['状态', s.flyT[i] > 0 ? '飞散中 · 剩余 ' + s.flyT[i].toFixed(2) + ' 秒' : '已落地 · 等待发芽'],
        ['储能', s.energy[i].toFixed(2) + ' / ' + s.energyMax[i].toFixed(2)],
        ['水分', s.water[i].toFixed(2) + ' / ' + Math.max(1, s.waterNeed[i]).toFixed(2)],
        ['每日代谢', s.metab[i].toFixed(3) + ' 能量/天'],
        ['年龄', s.age[i].toFixed(2) + ' 天'],
        ['发芽时间', s.germDays[i].toFixed(2) + ' 天'],
        ['飞散距离', s.dispersal[i].toFixed(0) + ' px'],
        ['位置', s.x[i].toFixed(0) + ', ' + s.y[i].toFixed(0)]
      ]));

      const acts = D().el('div', 'btn-row');
      const del = D().el('button', 'btn warn', '删除');
      del.onclick = () => {
        EV.World.killSeed(w, i, 'manual');
        state.selection = null;
        EV.UI.Inspector.render(state);
      };
      acts.appendChild(del);
      body.appendChild(acts);
    },

    /* ---------- 尸体 ---------- */
    renderCorpse(state, body, title, i) {
      const w = state.world, c = w.corpses;
      title.textContent = '尸体 · 原 S' + c.speciesId[i];
      const age = Math.max(0, w.day - c.bornDay[i]);
      const freshLeft = Math.max(0, EV.CFG.CORPSE_FRESH - age);
      body.appendChild(gaugeGrid([
        {
          label: '营养余量', value: c.nutrition[i], max: Math.max(1, c.init[i]), color: '#c9a227',
          sub: Math.round(c.nutrition[i]) + '/' + Math.round(c.init[i])
        },
        {
          label: '新鲜度', value: freshLeft, max: Math.max(1, EV.CFG.CORPSE_FRESH), color: '#c0504d',
          sub: freshLeft > 0 ? '剩余 ' + freshLeft.toFixed(1) + ' 天' : '已衰减'
        }
      ]));
      body.appendChild(kv([
        ['原角色', EV.Loci.ROLE_NAME[c.role[i]] || '—'],
        ['死亡原因', EV.World.deathCauseName(c.cause ? c.cause[i] : 0, c.role[i])],
        ['死亡日', '第 ' + c.bornDay[i] + ' 天'],
        ['半径', c.r[i].toFixed(1)]
      ]));
      body.appendChild(subhead('可食画像'));
      body.appendChild(gaugeGrid([
        { label: '体型', value: c.i0[i] * 100, max: 100, color: '#8f6fc9' },
        { label: '速度', value: c.i1[i] * 100, max: 100, color: '#8f6fc9' },
        { label: '攻击', value: c.i2[i] * 100, max: 100, color: '#8f6fc9' },
        { label: '视觉', value: c.i3[i] * 100, max: 100, color: '#8f6fc9' },
        { label: '嗅觉', value: c.i4[i] * 100, max: 100, color: '#8f6fc9' }
      ]));
    },

    /* ---------- 物种 ---------- */
    renderSpecies(state, body, title, sp) {
      const w = state.world;
      title.textContent = '物种 · S' + sp.id + ' ' + EV.Species.displayName(sp);

      let males = 0, females = 0, neutral = 0, sexual = 0, asexual = 0;
      const pool = sp.kind === 1 ? w.animals : w.plants;
      for (let i = 0; i < pool.cap; i++) {
        if (!pool.alive[i]) continue;
        if (pool.speciesId[i] !== sp.id) continue;
        if (pool.sex[i] === 1) males++;
        else if (pool.sex[i] === 2) females++;
        else neutral++;
        if (pool.repro[i] === 0) sexual++; else asexual++;
      }

      body.appendChild(statTiles([
        { label: '成员数', value: String(sp.count), sub: sp.kind === 1 ? '动物' : '植物' },
        { label: '诞生日', value: '第 ' + sp.bornDay + ' 天', sub: '物种记录' },
        { label: '平均相似度', value: sp.meanSim.toFixed(3), sub: '± ' + sp.sdSim.toFixed(3) },
        { label: '累计出生', value: String(sp.births), sub: '个体' },
        { label: '累计死亡', value: String(sp.deaths), sub: '个体' },
        { label: '裁断阈值', value: sp.cut.toFixed(3), sub: '向量余弦下限' }
      ]));

      const speciesMeta = [
        ['类型', sp.kind === 1 ? '动物' : '植物'],
        ['角色', EV.Species.roleName(sp)],
        ['食性签名', sp.sig + '（' + (sp.sig & 1 ? '消化植物 ' : '') + (sp.sig & 2 ? '消化肉类' : '') + '）']
      ];
      if (sp.founderPair) {
        speciesMeta.push(['创始群', '单个体成种后已补足到 ' + (EV.CFG.FOUNDER_POP_TARGET || 6) + ' 个']);
      }
      body.appendChild(kv(speciesMeta));

      body.appendChild(subhead('栖息偏好（存活成员平均）'));
      body.appendChild(gaugeGrid(speciesHabitat(w, sp)));

      /* 性别 / 繁殖方式用圆环，和个体属性保持同一种视觉；绝对数量放图例。 */
      body.appendChild(subhead('性别构成'));
      body.appendChild(donutChart([
        { name: '雄性', value: males, color: '#c58b2f' },
        { name: '雌性', value: females, color: '#b06ab3' },
        { name: '无性', value: neutral, color: '#8a9aa8' }
      ], String(males + females + neutral)));
      body.appendChild(subhead('繁殖方式'));
      body.appendChild(donutChart([
        { name: '有性', value: sexual, color: '#4a9d6a' },
        { name: '无性', value: asexual, color: '#8a9aa8' }
      ], String(sexual + asexual)));

      body.appendChild(subhead('判种向量（' + sp.centroid.length + ' 维 · 0~1）'));
      body.appendChild(vecRings(
        sp.centroid,
        sp.kind === 1 ? VEC_ANIMAL_LABELS : VEC_PLANT_LABELS,
        sp.color ? sp.color.fill : '#a87d54'
      ));

      const btns = D().el('div', 'btn-row');
      const b1 = D().el('button', 'btn', '选一个成员查看');
      b1.onclick = () => {
        const pl = sp.kind === 1 ? w.animals : w.plants;
        for (let i = 0; i < pl.cap; i++) {
          if (pl.alive[i] && pl.speciesId[i] === sp.id) {
            state.selection = { type: sp.kind === 1 ? 'animal' : 'plant', idx: i };
            EV.UI.Inspector.render(state);
            return;
          }
        }
      };
      btns.appendChild(b1);
      body.appendChild(btns);

      if (sp.overflowCount > 0) {
        body.appendChild(subhead('腾挪'));
        body.appendChild(chips([{ text: '超出物种上限的个体：' + sp.overflowCount + '（等空位重开）' }]));
      }
    }
  };
})();
