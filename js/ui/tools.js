/* 演化 · 投放 / 击杀 / 鼠标拖动
 * 世界信息区只保留“投放物种”按钮和击杀图标；投放面板里放预设物种卡片 + 自定义卡片 + 尸体。
 * 拖动不再占用工具按钮：按住 Alt 左键拖住生物即可移动。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  const LABEL = {
    spawnCorpse: '投放尸体',
    custom: '自定义投放',
    customSpawn: '自定义投放',
    presetSpawn: '投放物种',
    paintRock: '绘制山地',
    paintPuddle: '绘制水',
    paintSnow: '绘制冰雪',
    paintSwamp: '绘制沼泽',
    paintPlain: '普通地形',
    kill: '击杀'
  };
  const TERRAIN_NAME = { plain: '普通地形', rock: '山地', puddle: '水', snow: '冰雪', swamp: '沼泽' };
  const CORPSE_ROLE_NAME = ['植物', '食草', '肉食', '杂食'];
  const ROLE_INDEX = { herb: 1, carn: 2, omni: 3 };
  const ICON = {
    plant_asexual: '🌿',
    plant_tall: '🌳',
    plant_conifer: '🌲',
    plant_short: '🌱',
    herb_large: '🐃',
    herb_small: '🐇',
    carn_solitary: '🐆',
    carn_social: '🐺',
    omni: '🦝',
    corpse: '🥩'
  };

  const ROCKTMP = { x: 0, y: 0 };
  const SPAWN_TOOLS = {
    spawnPlant: 1, spawnHerb: 1, spawnCarn: 1, spawnOmni: 1,
    spawnCorpse: 1, customSpawn: 1, presetSpawn: 1
  };

  function fixed(state, wx, wy) {
    const w = state.world;
    const r = 6;
    EV.Terrain.resolveRock(w.terrain, wx, wy, r, ROCKTMP);
    return { x: U.clamp(ROCKTMP.x, r, w.width - r), y: U.clamp(ROCKTMP.y, r, w.height - r) };
  }

  function nearestGenomeOfRole(state, role) {
    const w = state.world;
    const key = EV.Loci.ROLE_KEY[role] || 'herb';
    return EV.Genome.create(role === 0 ? 0 : 1, key, w.rng);
  }

  function fallbackColor(spec) {
    if (spec.kind === 0) return '#5aa469';
    if (spec.role === 'herb') return '#c9a227';
    if (spec.role === 'carn') return '#c0504d';
    return '#8f6fc9';
  }

  function speciesColor(state, spec) {
    const w = state.world;
    if (!w || !w.speciesList) return fallbackColor(spec);
    for (let i = 0; i < w.speciesList.length; i++) {
      const sp = w.speciesList[i];
      if (sp.name === spec.name && sp.kind === spec.kind) return sp.color.fill;
    }
    return fallbackColor(spec);
  }

  function presetMeta(spec) {
    const g = spec.genes || {};
    if (spec.kind === 0) {
      return '植物 · 高' + (g.height != null ? g.height.toFixed(2) : '—') +
        ' · ' + (g.longevity != null ? g.longevity : '—') + '天';
    }
    const role = EV.Loci.ROLE_NAME[ROLE_INDEX[spec.role] || 3] || '动物';
    return role + ' · 体型' + (g.size != null ? g.size.toFixed(2) : '—') +
      ' · ' + (g.longevity != null ? g.longevity : '—') + '天';
  }

  function presetGenome(state, spec) {
    if (spec.kind === 0) {
      return EV.Genome.createInitialPlant(Object.assign({}, spec.genes, { name: spec.name }));
    }
    return EV.Genome.createCustom(1, spec.role, state.world.rng,
      Object.assign({}, spec.genes, { name: spec.name, temper: spec.temper }));
  }

  function spawnPreset(state, p, spec) {
    const w = state.world;
    if (spec.kind === 0) {
      const g = presetGenome(state, spec);
      if (!EV.Terrain.plantHabitat(w.terrain, p.x, p.y, g.aquatic || 0)) return -2;
      return EV.World.spawnPlant(w, p.x, p.y, g, true, spec.name);
    }
    return EV.World.spawnAnimal(w, p.x, p.y, presetGenome(state, spec), true, spec.name);
  }

  EV.UI.Tools = {
    init(state) {
      const row = EV.UI.dom.qs('edit-bar');
      if (row) {
        row.addEventListener('click', (e) => {
          const b = e.target.closest('button');
          if (!b) return;
          const t = b.getAttribute('data-tool');
          if (t === 'kill') EV.UI.Tools.setTool(state, 'kill');
        });
      }

      const spawnBtn = EV.UI.dom.qs('btn-spawn');
      if (spawnBtn) spawnBtn.addEventListener('click', () => {
        if (state.spawnMenuOpen) EV.UI.Tools.closeSpawnMenu(state);
        else EV.UI.Tools.openSpawnMenu(state);
      });

      const spawnMenu = EV.UI.dom.qs('spawn-menu');
      if (spawnMenu) {
        spawnMenu.addEventListener('click', (e) => {
          const b = e.target.closest('.sm-item');
          if (!b) return;
          const key = b.getAttribute('data-spawn') || '';
          if (key === 'custom') {
            EV.UI.Tools.setTool(state, null);
            EV.UI.Tools.openCustomForm(state);
          } else if (key === 'importSpecies') {
            EV.UI.Tools.setTool(state, null);
            if (EV.UI.Save) EV.UI.Save.openImportSpecies(state);
          } else if (key.indexOf('preset:') === 0) {
            const id = key.slice(7);
            const preset = (state.customPresets || []).find(x => x.id === id);
            if (!preset) return;
            state.customSpec = Object.assign({}, preset.spec, { name: preset.name });
            state.customKind = preset.kind;
            state.customRoleKey = preset.roleKey;
            state.customPresetId = preset.id;
            EV.UI.Tools.setTool(state, 'customSpawn');
          } else if (key === 'corpse') {
            EV.UI.Tools.setTool(state, null);
            EV.UI.Tools.chooseCorpseRole(state);
          } else {
            const parts = key.split(':');
            const kind = parseInt(parts[0], 10);
            const idx = parseInt(parts[1], 10);
            const list = kind === 0 ? EV.Initial.PLANT_SPECS : EV.Initial.ANIMAL_SPECS;
            const spec = list[idx];
            if (!spec) return;
            const role = kind === 0 ? 0 : (ROLE_INDEX[spec.role] || 3);
            const shown = EV.Species.displayNameFor(kind, role, spec.name);
            state.presetSpec = Object.assign({ kind: kind }, spec);
            state.presetName = shown;
            EV.UI.Tools.setTool(state, 'presetSpawn');
          }
        });
      }
      const terrainBtn = EV.UI.dom.qs('btn-terrain');
      if (terrainBtn) terrainBtn.addEventListener('click', () => {
        if (state.terrainMenuOpen) EV.UI.Tools.closeTerrainMenu(state);
        else EV.UI.Tools.openTerrainMenu(state);
      });

      const terrainMenu = EV.UI.dom.qs('terrain-menu');
      if (terrainMenu) {
        terrainMenu.addEventListener('click', (e) => {
          const b = e.target.closest('.tm-item');
          if (!b) return;
          state.terrainKind = b.getAttribute('data-terrain') || 'plain';
          EV.UI.Tools.setTool(state, b.getAttribute('data-tool') || 'paintPlain');
        });
      }
      const brush = EV.UI.dom.qs('terrain-brush');
      if (brush) {
        brush.addEventListener('input', () => {
          state.brushSize = U.clamp(parseInt(brush.value, 10) || 70, 16, 260);
          if (EV.UI.Tools.isTerrainTool(state.tool)) EV.UI.Tools.setTool(state, state.tool);
          else EV.UI.Tools.refreshTerrainMenu(state);
        });
      }

      const editBtn = EV.UI.dom.qs('btn-edit');
      if (editBtn) editBtn.addEventListener('click', () => EV.UI.Tools.toggleEditBar(state));
      const closeBtn = EV.UI.dom.qs('btn-edit-close');
      if (closeBtn) closeBtn.addEventListener('click', () => EV.UI.Tools.showEditBar(state, false));

      EV.UI.Tools.buildSpawnMenu(state);
      EV.UI.Tools.setTool(state, null);
    },

    showEditBar(state, open) {
      state.editOpen = !!open;
      const bar = EV.UI.dom.qs('edit-bar');
      if (bar) bar.classList.toggle('hidden', !open);
      const btn = EV.UI.dom.qs('btn-edit');
      if (btn) {
        btn.classList.toggle('on', !!open);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      if (!open) {
        state.terrainMenuOpen = false;
        state.spawnMenuOpen = false;
        EV.UI.Tools.setTool(state, null);
      }
    },

    toggleEditBar(state) {
      EV.UI.Tools.showEditBar(state, !state.editOpen);
    },

    setTool(state, tool) {
      state.tool = tool;
      const isTerrain = EV.UI.Tools.isTerrainTool(tool);
      if (tool !== null) {
        if (!isTerrain) state.terrainMenuOpen = false;
        if (!EV.UI.Tools.isSpawnTool(tool)) state.spawnMenuOpen = false;
      }
      state.toolLabel = tool ? (LABEL[tool] || '') : '';
      if (tool === 'customSpawn') state.toolLabel = '自定义投放';
      if (tool === 'presetSpawn' && state.presetName) state.toolLabel = '投放 ' + state.presetName;
      if (isTerrain) {
        const kind = TERRAIN_NAME[state.terrainKind] || '普通地形';
        state.toolLabel = '绘制' + kind + ' · 笔刷 ' + Math.round(state.brushSize || 70);
      }

      const row = EV.UI.dom.qs('edit-bar');
      if (row) {
        const btns = row.querySelectorAll('button');
        for (let i = 0; i < btns.length; i++) {
          const t = btns[i].getAttribute('data-tool');
          if (!t) continue;
          btns[i].classList.toggle('on', tool === t);
        }
      }
      const tb = EV.UI.dom.qs('btn-terrain');
      if (tb) tb.classList.toggle('on', isTerrain || !!state.terrainMenuOpen);
      const sb = EV.UI.dom.qs('btn-spawn');
      if (sb) sb.classList.toggle('on', EV.UI.Tools.isSpawnTool(tool) || !!state.spawnMenuOpen);
      const cv = EV.UI.dom.qs('world');
      if (cv) cv.style.cursor = tool ? 'crosshair' : 'default';
      EV.UI.Tools.refreshTerrainMenu(state);
      EV.UI.Tools.refreshSpawnMenu(state);
      EV.UI.Panel.badge(state);
    },

    terrainToolOf(kind) {
      if (kind === 'puddle') return 'paintPuddle';
      if (kind === 'snow') return 'paintSnow';
      if (kind === 'swamp') return 'paintSwamp';
      if (kind === 'plain') return 'paintPlain';
      return 'paintRock';
    },

    refreshTerrainMenu(state) {
      const menu = EV.UI.dom.qs('terrain-menu');
      if (!menu) return;
      const show = !!state.terrainMenuOpen;
      menu.classList.toggle('hidden', !show);
      if (!show) return;

      const items = menu.querySelectorAll('.tm-item');
      for (let i = 0; i < items.length; i++) {
        items[i].classList.toggle('on', items[i].getAttribute('data-tool') === state.tool);
      }
      const brush = EV.UI.dom.qs('terrain-brush');
      const val = EV.UI.dom.qs('terrain-brush-val');
      const size = Math.round(state.brushSize || 70);
      if (brush && document.activeElement !== brush) brush.value = String(size);
      if (val) val.textContent = size + ' px';
    },

    openTerrainMenu(state) {
      state.spawnMenuOpen = false;
      state.terrainMenuOpen = true;
      if (!EV.UI.Tools.isTerrainTool(state.tool)) {
        state.terrainKind = state.terrainKind || 'plain';
        EV.UI.Tools.setTool(state, EV.UI.Tools.terrainToolOf(state.terrainKind));
      } else {
        EV.UI.Tools.setTool(state, state.tool);
      }
    },

    closeTerrainMenu(state) {
      state.terrainMenuOpen = false;
      EV.UI.Tools.setTool(state, EV.UI.Tools.isTerrainTool(state.tool) ? null : state.tool);
    },

    isSpawnTool(tool) {
      return !!SPAWN_TOOLS[tool];
    },

    isTerrainTool(tool) {
      return tool === 'paintRock' || tool === 'paintPuddle' || tool === 'paintSnow' ||
        tool === 'paintSwamp' || tool === 'paintPlain';
    },

    /* 命中检测：返回最近的个体/尸体（含半径容差） */
    pick(state, wx, wy) {
      const w = state.world;
      const pad = 7;
      let best = null, bestScore = -1e9;

      const scan = (pool, type) => {
        for (let i = 0; i < pool.cap; i++) {
          if (!pool.alive[i]) continue;
          const dx = wx - pool.x[i], dy = wy - pool.y[i];
          const rr = (pool.r[i] || 6) + pad;
          const d2 = dx * dx + dy * dy;
          if (d2 > rr * rr) continue;
          const score = -Math.sqrt(d2);
          if (score > bestScore) { bestScore = score; best = { type: type, idx: i, d: Math.sqrt(d2) }; }
        }
      };

      /* 先看动物（更小更显眼），再看尸体，最后植物 */
      const a = w.animals;
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        const dx = wx - a.x[i], dy = wy - a.y[i];
        const rr = a.r[i] + pad;
        const d2 = dx * dx + dy * dy;
        if (d2 > rr * rr) continue;
        const score = -Math.sqrt(d2) - 6;      // 动物优先级略高
        if (score > bestScore) { bestScore = score; best = { type: 'animal', idx: i, d: Math.sqrt(d2) }; }
      }
      const c = w.corpses;
      for (let i = 0; i < c.cap; i++) {
        if (!c.alive[i]) continue;
        const dx = wx - c.x[i], dy = wy - c.y[i];
        const rr = c.r[i] + pad;
        const d2 = dx * dx + dy * dy;
        if (d2 > rr * rr) continue;
        const score = -Math.sqrt(d2) - 2;
        if (score > bestScore) { bestScore = score; best = { type: 'corpse', idx: i, d: Math.sqrt(d2) }; }
      }
      const p = w.plants;
      const s = w.seeds;
      if (s) {
        for (let i = 0; i < s.cap; i++) {
          if (!s.alive[i]) continue;
          const dx = wx - s.x[i], dy = wy - s.y[i];
          const rr = s.r[i] + pad;
          const d2 = dx * dx + dy * dy;
          if (d2 > rr * rr) continue;
          const score = -Math.sqrt(d2);
          if (score > bestScore) { bestScore = score; best = { type: 'seed', idx: i, d: Math.sqrt(d2) }; }
        }
      }
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        const dx = wx - p.x[i], dy = wy - p.y[i];
        const rr = (p.r[i] || 6) + pad;
        const d2 = dx * dx + dy * dy;
        if (d2 > rr * rr) continue;
        const score = -Math.sqrt(d2);
        if (score > bestScore) { bestScore = score; best = { type: 'plant', idx: i, d: Math.sqrt(d2) }; }
      }
      return best;
    },

    /* 投放菜单：和地形菜单同一种形态，横向排布；打开菜单不占画布，选中后直接点世界投放。 */
    buildSpawnMenu(state, force) {
      const list = EV.UI.dom.qs('spawn-menu-list');
      if (!list) return;
      if (list.childElementCount && !force) return;
      EV.UI.dom.clear(list);

      const add = (key, icon, color, name, tip) => {
        const b = EV.UI.dom.el('button', 'sm-item');
        b.type = 'button';
        b.setAttribute('data-spawn', key);
        b.title = tip;
        const ic = EV.UI.dom.el('span', 'sm-icon', icon);
        ic.style.background = color;
        b.appendChild(ic);
        b.appendChild(EV.UI.dom.el('span', 'sm-name', name));
        list.appendChild(b);
      };

      add('custom', '🧬', '#7f8b98', '自定义',
        '打开自定义物种参数，确认后在世界上投放');
      add('importSpecies', '📥', '#71836b', '导入',
        '从存档文件夹的 species 目录导入自定义物种');

      const presets = state.customPresets || [];
      for (let i = 0; i < presets.length; i++) {
        const p = presets[i];
        const icon = p.kind === 0 ? '🌿' : (p.roleKey === 'carn' ? '🐆' : (p.roleKey === 'herb' ? '🐇' : '🦝'));
        add('preset:' + p.id, icon,
          speciesColor(state, { kind: p.kind, role: p.roleKey, name: p.name }),
          p.name, '投放自定义物种「' + p.name + '」');
      }

      for (let i = 0; i < EV.Initial.PLANT_SPECS.length; i++) {
        const spec = EV.Initial.PLANT_SPECS[i];
        const shown = EV.Species.displayNameFor(0, 0, spec.name);
        add('0:' + i, ICON[spec.key] || '🌿',
          speciesColor(state, Object.assign({ kind: 0 }, spec)),
          spec.name, '投放 ' + shown + '（同物种模板属性）');
      }

      add('corpse', ICON.corpse, '#8b6b52', '尸体',
        '先选择尸体原角色，再点击世界投放');

      for (let i = 0; i < EV.Initial.ANIMAL_SPECS.length; i++) {
        const spec = EV.Initial.ANIMAL_SPECS[i];
        const role = ROLE_INDEX[spec.role] || 3;
        const shown = EV.Species.displayNameFor(1, role, spec.name);
        add('1:' + i, ICON[spec.key] || '🐾',
          speciesColor(state, Object.assign({ kind: 1 }, spec)),
          spec.name, '投放 ' + shown + '（同物种模板属性）');
      }
    },

    refreshSpawnMenu(state) {
      const menu = EV.UI.dom.qs('spawn-menu');
      if (!menu) return;
      const show = !!state.spawnMenuOpen;
      menu.classList.toggle('hidden', !show);
      if (!show) return;

      let target = '';
      if (state.tool === 'presetSpawn' && state.presetSpec) {
        const arr = state.presetSpec.kind === 0 ? EV.Initial.PLANT_SPECS : EV.Initial.ANIMAL_SPECS;
        const idx = arr.findIndex(s => s.key === state.presetSpec.key);
        if (idx >= 0) target = state.presetSpec.kind + ':' + idx;
      } else if (state.tool === 'customSpawn') {
        target = state.customPresetId ? ('preset:' + state.customPresetId) : 'custom';
      } else if (state.tool === 'spawnCorpse') {
        target = 'corpse';
      }

      const items = menu.querySelectorAll('.sm-item');
      for (let i = 0; i < items.length; i++) {
        items[i].classList.toggle('on', items[i].getAttribute('data-spawn') === target);
      }
    },

    openSpawnMenu(state) {
      state.terrainMenuOpen = false;
      state.spawnMenuOpen = true;
      if (!EV.UI.Tools.isSpawnTool(state.tool)) EV.UI.Tools.setTool(state, null);
      else EV.UI.Tools.setTool(state, state.tool);
    },

    closeSpawnMenu(state) {
      state.spawnMenuOpen = false;
      EV.UI.Tools.setTool(state, EV.UI.Tools.isSpawnTool(state.tool) ? null : state.tool);
    },

    /* 地形菜单常驻在编辑栏上方：点选即切换，不挡画布，可以一边画山地一边换水坑/普通地形。 */
    /* （菜单内容在 index.html，事件在 init 中绑定，这里只负责落笔。） */

    /* 落笔一次。返回本次改动数量，供连续绘制时判断是否需要提示。 */
    paintTerrain(state, wx, wy, silent) {
      const w = state.world;
      if (!w || !w.terrain) return 0;
      const size = U.clamp(Math.round(state.brushSize || 70), 16, 260);
      const kind = state.terrainKind || 'plain';
      let msg = '';
      const coverNote = (cut) => {
        const parts = [];
        if (cut && (cut.mountains || cut.rocks)) parts.push('山地 ' + (cut.mountains || cut.rocks));
        if (cut && cut.puddles) parts.push('水 ' + cut.puddles);
        if (cut && cut.snow) parts.push('冰雪 ' + cut.snow);
        if (cut && cut.swamps) parts.push('沼泽 ' + cut.swamps);
        return parts.length ? '（覆盖 ' + parts.join(' · ') + '）' : '';
      };

      if (kind === 'rock' || kind === 'mountain') {
        EV.Terrain.addMountain(w.terrain, wx, wy, size);
        msg = '已绘制山地';
      } else if (kind === 'puddle') {
        const cut = EV.Terrain.clearAt(w.terrain, wx, wy, size, ['snow', 'swamps', 'mountains']);
        EV.Terrain.addPuddle(w.terrain, wx, wy, size);
        msg = '已放置水' + coverNote(cut);
      } else if (kind === 'snow') {
        const cut = EV.Terrain.clearAt(w.terrain, wx, wy, size, ['puddles', 'swamps', 'mountains']);
        EV.Terrain.addSnow(w.terrain, wx, wy, size);
        msg = '已放置冰雪' + coverNote(cut);
      } else if (kind === 'swamp') {
        const cut = EV.Terrain.clearAt(w.terrain, wx, wy, size, ['puddles', 'snow', 'mountains']);
        EV.Terrain.addSwamp(w.terrain, wx, wy, size);
        msg = '已放置沼泽' + coverNote(cut);
      } else {
        const cut = EV.Terrain.eraseAt(w.terrain, wx, wy, size);
        msg = '已恢复普通地形' + coverNote(cut);
        if ((cut.mountains || cut.rocks || 0) + cut.puddles + cut.snow + cut.swamps === 0) return 0;
      }

      if (EV.Renderer.invalidate) EV.Renderer.invalidate(state.renderer);
      if (!silent) EV.UI.Panel.toast(state, msg);
      return 1;
    },

    /* 画布点击：执行当前工具；返回 true 表示消费了这次点击。
     * silent 用于 Shift 连续投放，避免每秒多次刷新提示。 */
    click(state, wx, wy, shift, silent) {
      const tool = state.tool;
      if (!tool) return false;
      const w = state.world;
      const p = fixed(state, wx, wy);
      const toast = (msg) => { if (!silent) EV.UI.Panel.toast(state, msg); };

      if (tool === 'spawnPlant') {
        const idx = EV.World.spawnPlant(w, p.x, p.y, EV.Genome.create(0, 'plant', w.rng), true);
        toast(idx >= 0 ? '已投放植物' : '个体上限已满');
      } else if (tool === 'spawnHerb' || tool === 'spawnCarn' || tool === 'spawnOmni') {
        const key = { spawnHerb: 'herb', spawnCarn: 'carn', spawnOmni: 'omni' }[tool];
        const idx = EV.World.spawnAnimal(w, p.x, p.y, EV.Genome.create(1, key, w.rng), true);
        toast(idx >= 0 ? '已投放' + EV.Loci.ROLE_NAME[EV.Loci.ROLE_KEY.indexOf(key)] : '个体上限已满');
      } else if (tool === 'spawnCorpse') {
        const role = state.corpseRole != null ? state.corpseRole : 1;
        const g = nearestGenomeOfRole(state, role);
        const bodyMass = role === 0 ? 18 : 30;
        const idx = EV.World.addCorpse(w, p.x, p.y, 9, 0, role, bodyMass, 1, EV.Genome.imageOf(g));
        toast(idx >= 0 ? '已投放' + CORPSE_ROLE_NAME[role] + '尸体' : '尸体池已满');
      } else if (tool === 'customSpawn') {
        const spec = state.customSpec;
        if (!spec) { EV.UI.Tools.setTool(state, null); return true; }
        let idx;
        if (spec.kind === 0) {
          const g = EV.Genome.createCustom(0, 'plant', w.rng, spec);
          if (!EV.Terrain.plantHabitat(w.terrain, p.x, p.y, g.aquatic || 0)) {
            toast('这里不能扎根：水面/裸岩太深');
            return true;
          }
          idx = EV.World.spawnPlant(w, p.x, p.y, g, true);
        } else {
          idx = EV.World.spawnAnimal(w, p.x, p.y, EV.Genome.createCustom(1, spec.roleKey || 'omni', w.rng, spec), true);
        }
        toast(idx >= 0 ? '已投放自定义个体' : '个体上限已满');
      } else if (tool === 'presetSpawn') {
        const spec = state.presetSpec;
        if (!spec) { EV.UI.Tools.setTool(state, null); return true; }
        const idx = spawnPreset(state, p, spec);
        toast(idx >= 0 ? '已投放' + spec.name : (idx === -2 ? '这里不能扎根：水面/裸岩太深' : '个体上限已满'));
      } else if (EV.UI.Tools.isTerrainTool(tool)) {
        EV.UI.Tools.paintTerrain(state, wx, wy, !!silent);
      } else if (tool === 'kill') {
        const hit = EV.UI.Tools.pick(state, wx, wy);
        if (hit) {
          if (hit.type === 'animal') EV.World.killAnimal(w, hit.idx, 'manual');
          else if (hit.type === 'plant') EV.World.killPlant(w, hit.idx, 'manual');
          else if (hit.type === 'corpse') { EV.Pools.release(w.corpses, hit.idx); w.counts.corpses--; }
          state.selection = null;
          toast('已击杀');
        } else {
          toast('此处没有目标');
        }
      } else {
        return false;
      }

      /* 不再在单次投放后自动退出：右键才是统一退出方式，方便连续放置。 */
      return true;
    },

    /* ---------- Alt + 左键拖动 ---------- */
    beginDrag(state, hit, wx, wy) {
      if (!hit) return false;
      if (hit.type !== 'animal' && hit.type !== 'plant') return false;
      const w = state.world;
      const pool = hit.type === 'animal' ? w.animals : w.plants;
      state.drag = {
        type: hit.type, idx: hit.idx,
        ox: wx - pool.x[hit.idx], oy: wy - pool.y[hit.idx]
      };
      pool.frozen[hit.idx] = 1;
      return true;
    },

    moveDrag(state, wx, wy) {
      const d = state.drag;
      if (!d) return;
      const w = state.world;
      const pool = d.type === 'animal' ? w.animals : w.plants;
      if (!pool.alive[d.idx]) { state.drag = null; return; }
      const p = fixed(state, wx - d.ox, wy - d.oy);
      pool.x[d.idx] = p.x;
      pool.y[d.idx] = p.y;
      EV.World.rebuildAll(w);
    },

    endDrag(state) {
      const d = state.drag;
      if (!d) return;
      const w = state.world;
      const pool = d.type === 'animal' ? w.animals : w.plants;
      if (pool.alive[d.idx]) pool.frozen[d.idx] = 0;
      state.drag = null;
      EV.World.rebuildAll(w);
    },

    /* ---------- 尸体角色 ---------- */
    chooseCorpseRole(state) {
      const body = EV.UI.dom.el('div', 'help');
      body.appendChild(EV.UI.dom.el('div', null, '选择尸体的原角色（只有带食性的动物尸体会被吃）。'));
      const row = EV.UI.dom.el('div', 'btn-row');
      [0, 1, 2, 3].forEach((role) => {
        const b = EV.UI.dom.el('button', 'btn', CORPSE_ROLE_NAME[role] + '尸体');
        b.onclick = () => {
          state.corpseRole = role;
          EV.UI.Tools.setTool(state, 'spawnCorpse');
          EV.UI.Modal.close();
        };
        row.appendChild(b);
      });
      body.appendChild(row);
      EV.UI.Modal.open('投放尸体', body, [{ label: '取消', onClick: EV.UI.Modal.close }]);
    },

    /* ---------- 自定义表单 ---------- */
    openCustomForm(state) {
      const body = EV.UI.dom.el('div');
      const head = EV.UI.dom.el('div', 'help');
      head.textContent = '设置自定义物种参数，点击“启用投放”后，再点击世界投放。留空项按角色默认值。';
      body.appendChild(head);

      let kind = state.customKind != null ? state.customKind : 1;
      let roleKey = state.customRoleKey || 'omni';

      const form = EV.UI.dom.el('div');
      form.style.marginTop = '8px';
      body.appendChild(form);

      const nameRow = EV.UI.dom.el('div', 'field');
      nameRow.appendChild(EV.UI.dom.el('div', 'label', '物种名称'));
      const nameInp = EV.UI.dom.el('input');
      nameInp.type = 'text';
      nameInp.maxLength = 24;
      nameInp.placeholder = '例如：岩缝快步兽';
      nameInp.value = (state.customSpec && state.customSpec.name) || state.customName || '';
      nameRow.appendChild(nameInp);
      nameRow.appendChild(EV.UI.dom.el('div', 'hint2', '保存到菜单时使用；1~24 字'));
      form.appendChild(nameRow);
      const fieldsWrap = EV.UI.dom.el('div');
      form.appendChild(fieldsWrap);

      const top = EV.UI.dom.el('div', 'count-grid');
      const kindBox = EV.UI.dom.el('label', 'box', '类型');
      const kindSel = EV.UI.dom.el('select', 'speed-box');
      kindSel.style.width = '100%';
      kindSel.innerHTML = '<option value="1">动物</option><option value="0">植物</option>';
      kindSel.value = String(kind);
      kindBox.appendChild(kindSel);

      const roleBox = EV.UI.dom.el('label', 'box', '角色');
      const roleSel = EV.UI.dom.el('select', 'speed-box');
      roleSel.style.width = '100%';
      roleSel.innerHTML = '<option value="herb">食草</option><option value="carn">肉食</option><option value="omni">杂食</option>';
      roleSel.value = roleKey;
      roleBox.appendChild(roleSel);

      top.appendChild(kindBox);
      top.appendChild(roleBox);
      body.appendChild(top);

      const fields = {};

      const addNum = (key, label, min, max, step, val) => {
        const row = EV.UI.dom.el('div', 'field');
        row.appendChild(EV.UI.dom.el('div', 'label', label));
        const inp = EV.UI.dom.el('input');
        inp.type = 'number';
        inp.min = min; inp.max = max; inp.step = step;
        inp.value = val;
        row.appendChild(inp);
        row.appendChild(EV.UI.dom.el('div', 'hint2', min + '~' + max));
        fields[key] = inp;
        fieldsWrap.appendChild(row);
      };

      const buildFields = () => {
        EV.UI.dom.clear(fieldsWrap);
        for (const k in fields) delete fields[k];
        const d = EV.Loci.DEF[roleKey] || EV.Loci.DEF.omni;

        if (kind === 1) {
          addNum('size', '体型', 0.4, 6.0, 0.05, EV.Loci.SIZE_DEF[roleKey]);
          addNum('legs', '腿部（移动）', 20, 130, 1, EV.Loci.LEG_DEF[roleKey]);
          addNum('eyes', '眼睛（视觉）', 0, 100, 1, EV.Loci.EYE_DEF[roleKey]);
          addNum('nose', '鼻子（嗅觉）', 0, 100, 1, EV.Loci.NOSE_DEF[roleKey]);
          addNum('attack', '颌牙（攻击）', 0, 100, 1, EV.Loci.ATTACK_DEF[roleKey]);
          addNum('satiety', '胃容量（最大饱腹）', 60, 180, 1, EV.Loci.SATIETY_DEF[roleKey]);
          addNum('digestPlant', '消化器官·植物', 0, 1, 0.01, EV.Loci.DIGEST_DEF[roleKey][0]);
          addNum('digestMeat', '消化器官·肉类', 0, 1, 0.01, EV.Loci.DIGEST_DEF[roleKey][1]);
          addNum('herding', '群居基因', 0, 1, 0.02, EV.Loci.HERDING_DEF[roleKey]);
          addNum('communication', '声音交流', 0, 1, 0.02, EV.Loci.COMM_DEF[roleKey]);
          addNum('fur', '皮毛（保暖/减伤/热区失水）', 0, 1, 0.02, EV.Loci.FUR_DEF[roleKey]);
          addNum('swampAdapt', '沼泽适应（抗减速/抗失水）', 0, 1, 0.01, 0.08);
          addNum('footAquatic', '脚形·水生（水快/陆慢）', 0, 1, 0.01, 0.10);
          addNum('waterAffinity', '水域偏好（概率选向）', 0, 1, 0.01, 0.12);
          addNum('rockAdapt', '山地适应（抗山地减速）', 0, 1, 0.01, 0.10);
          addNum('snowAffinity', '冰雪偏好', 0, 1, 0.01, 0.10);
          addNum('birthEnergy', '出生能量比例', 0.10, 0.90, 0.01, 0.45);
          addNum('fecundity', '性器官（繁衍力）', 0, 100, 1, d.fecundity);
          addNum('birthCount', '每胎', 1, 4, 1, d.birthCount);
          addNum('longevity', '寿命（天）', 8, 600, 1, d.longevity);

          const row = EV.UI.dom.el('div', 'field');
          row.appendChild(EV.UI.dom.el('div', 'label', '繁殖模式'));
          const sel = EV.UI.dom.el('select', 'speed-box');
          sel.style.width = '100%';
          sel.innerHTML = '<option value="0">有性</option><option value="1">无性</option>';
          row.appendChild(sel);
          fields.reproMode = sel;
          fieldsWrap.appendChild(row);
        } else {
          addNum('height', '树干高度', 0.2, 3.0, 0.05, EV.Loci.HEIGHT_DEF.plant);
          addNum('rootAbsorb', '树根吸水能力', 0, 100, 1, EV.Loci.ROOT_ABSORB_DEF.plant);
          addNum('rootStore', '树根储能比例', 0, 100, 1, EV.Loci.ROOT_STORE_DEF.plant);
          addNum('crownRecover', '树冠恢复速度', 0, 100, 1, EV.Loci.ROOT_RECOVER_DEF.plant);
          addNum('crownSolar', '树冠太阳能利用率', 0, 100, 1, EV.Loci.CROWN_SOLAR_DEF.plant);
          addNum('crownEvap', '树冠蒸发率', 0, 100, 1, EV.Loci.CROWN_EVAP_DEF.plant);
          addNum('thorn', '树干刺（0=无刺）', 0, 100, 1, 0);
          addNum('swampTol', '耐涝（沼泽光合/抗缺氧）', 0, 1, 0.01, 0.05);
          addNum('aquatic', '水生适应（水中不溺死/陆根变差）', 0, 1, 0.01, 0.03);
          addNum('seedEnergy', '种子储能', 0, 100, 1, EV.Loci.SEED_ENERGY_DEF.plant);
          addNum('seedMass', '种子体型', 0, 100, 1, EV.Loci.SEED_MASS_DEF.plant);
          addNum('seedWater', '种子吸水需求', 0, 100, 1, EV.Loci.SEED_WATER_DEF.plant);
          addNum('seedMetab', '种子代谢', 0, 100, 1, EV.Loci.SEED_METAB_DEF.plant);
          addNum('seedDispersal', '种子飞散距离', 0, 100, 1, EV.Loci.SEED_DISPERSAL_DEF.plant);
          addNum('seedGermTime', '种子发芽时间', 0, 100, 1, EV.Loci.SEED_GERM_DEF.plant);
          addNum('fecundity', '结实率', 0, 100, 1, d.fecundity);
          addNum('birthCount', '每胎种子', 1, 4, 1, d.birthCount);
          addNum('longevity', '寿命（天）', 8, 600, 1, d.longevity);
          addNum('larvalDays', '幼体期（天）', 0.1, 3.0, 0.05, d.larvalDays);
          const row = EV.UI.dom.el('div', 'field');
          row.appendChild(EV.UI.dom.el('div', 'label', '繁殖模式'));
          const sel = EV.UI.dom.el('select', 'speed-box');
          sel.style.width = '100%';
          sel.innerHTML = '<option value="0">有性</option><option value="1">无性</option>';
          row.appendChild(sel);
          fields.reproMode = sel;
          fieldsWrap.appendChild(row);

          const lrow = EV.UI.dom.el('div', 'field');
          lrow.appendChild(EV.UI.dom.el('div', 'label', '树冠形状'));
          const lsel = EV.UI.dom.el('select', 'speed-box');
          lsel.style.width = '100%';
          lsel.innerHTML = '<option value="0">圆形树冠</option><option value="1">三角形树冠</option><option value="2">塔形/雪松冠（最耐寒）</option><option value="3">林下灌冠（矮宽、耐遮阴）</option>';
          lrow.appendChild(lsel);
          fields.crownShape = lsel;
          fieldsWrap.appendChild(lrow);
        }
      };

      kindSel.onchange = () => {
        kind = parseInt(kindSel.value, 10);
        roleSel.disabled = kind === 0;
        if (kind === 0) roleSel.value = 'plant';
        else if (roleSel.value === 'plant') roleSel.value = 'omni';
        roleKey = roleSel.value;
        buildFields();
      };
      roleSel.onchange = () => { roleKey = roleSel.value; buildFields(); };
      roleSel.disabled = kind === 0;
      if (kind === 0) roleSel.value = 'plant';

      buildFields();

      const saveMsg = EV.UI.dom.el('div', 'save-status', '');
      body.appendChild(saveMsg);

      const readSpec = () => {
        const name = nameInp.value.trim();
        const spec = { kind: kind, roleKey: kind === 0 ? 'plant' : roleKey, name: name || '自定义物种' };
        for (const k in fields) {
          const el = fields[k];
          if (k === 'reproMode') spec.reproMode = parseInt(el.value, 10) || 0;
          else {
            const v = parseFloat(el.value);
            if (isFinite(v)) spec[k] = v;
          }
        }
        return spec;
      };

      const presetId = () => state.customPresetId ||
        ('sp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));

      EV.UI.Modal.open('自定义物种投放', body, [
        {
          label: '返回投放', onClick: () => {
            EV.UI.Modal.close();
            EV.UI.Tools.openSpawnMenu(state);
          }
        },
        {
          label: '保存到菜单', onClick: async () => {
            const name = nameInp.value.trim();
            if (!name) { saveMsg.textContent = '请先填写物种名称（1~24 字）'; saveMsg.style.color = '#ffb0a5'; return; }
            if (name.length > 24) { saveMsg.textContent = '物种名称最多 24 字'; saveMsg.style.color = '#ffb0a5'; return; }
            const spec = readSpec();
            try {
              if (!EV.UI.Save) throw new Error('存档模块未加载');
              EV.UI.Save.validateSpeciesSpec(kind, kind === 0 ? 'plant' : roleKey, spec, '物种参数');
              await EV.UI.Save.ensureDataStore();
              const preset = {
                id: presetId(), name: name, kind: kind,
                roleKey: kind === 0 ? 'plant' : roleKey,
                spec: Object.assign({}, spec, { name: name })
              };
              saveMsg.textContent = '正在写入 data/species…';
              saveMsg.style.color = 'var(--muted)';
              const fname = await EV.UI.Save.saveSpecies(state, preset);
              state.customSpec = Object.assign({}, preset.spec);
              state.customKind = kind;
              state.customRoleKey = preset.roleKey;
              state.customPresetId = preset.id;
              state.customName = name;
              EV.UI.Modal.close();
              EV.UI.Tools.openSpawnMenu(state);
              EV.UI.Panel.toast(state, '已保存物种「' + name + '」到 data/species/' + fname, 2600);
            } catch (e) {
              saveMsg.textContent = '保存失败：' + e.message;
              saveMsg.style.color = '#ffb0a5';
            }
          }
        },
        {
          label: '启用投放', cls: 'warn', onClick: () => {
            state.customSpec = readSpec();
            state.customKind = kind;
            state.customRoleKey = kind === 0 ? 'plant' : roleKey;
            state.customPresetId = null;
            state.customName = nameInp.value.trim();
            EV.UI.Modal.close();
            EV.UI.Tools.setTool(state, 'customSpawn');
          }
        }
      ]);
    }
  };
})();
