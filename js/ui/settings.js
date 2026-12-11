/* 演化 · 设置弹窗（齿轮按钮）
 * 四个分区：声音 / 模拟参数 / 初始世界 / 帮助。
 * 参数改动即时生效（写 EV.P）；重置世界由 EV.App.reset 负责。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const D = () => EV.UI.dom;

  const PRESET_NAME = { small: '小（1800×1200）', mid: '中（2400×1600）', large: '大（3200×2000）' };

  function randomSeed() {
    try {
      if (window.crypto && window.crypto.getRandomValues) {
        const a = new Uint32Array(1);
        window.crypto.getRandomValues(a);
        return 100000000 + (a[0] % 900000000);
      }
    } catch (e) { /* 回退到 Math.random */ }
    return 100000000 + Math.floor(Math.random() * 900000000);
  }

  EV.UI.Settings = {
    init(state) {
      D().qs('btn-settings').addEventListener('click', () => EV.UI.Settings.open(state));
    },

    open(state) {
      const body = D().el('div');
      const w0 = state.world;

      /* ---------- 声音 ---------- */
      body.appendChild(D().el('h4', null, '声音'));
      const soundRow = D().el('div', 'switch-row');
      const chk = D().el('input');
      chk.type = 'checkbox';
      chk.checked = !!state.soundOn;
      soundRow.appendChild(chk);
      soundRow.appendChild(D().el('span', null, '环境音乐（森林 / 水流 / 鸟鸣 / 雨声）'));
      soundRow.title = '快捷键：M 开关；按住 M + ↑↓ 调音量';
      body.appendChild(soundRow);
      state.soundOn = !!state.soundOn;
      chk.onchange = () => {
        state.soundOn = chk.checked;
        if (state.applySound) state.applySound();
      };

      const volRow = D().el('div', 'switch-row');
      volRow.appendChild(D().el('span', null, '音量'));
      const vol = D().el('input');
      vol.type = 'range'; vol.min = 0; vol.max = 1; vol.step = 0.01;
      vol.value = state.volume;
      volRow.appendChild(vol);
      const volTxt = D().el('span', null, Math.round(state.volume * 100) + '%');
      volRow.appendChild(volTxt);
      vol.oninput = () => {
        state.volume = parseFloat(vol.value);
        volTxt.textContent = Math.round(state.volume * 100) + '%';
        if (state.applySound) state.applySound();
      };
      body.appendChild(volRow);

      /* ---------- 模拟参数 ---------- */
      body.appendChild(D().el('h4', null, '模拟参数'));
      for (const m of EV.PMETA) {
        const row = D().el('div', 'field');
        const labelNode = D().el('div', 'label', m.label);
        labelNode.title = m.hint;
        labelNode.style.cursor = 'help';
        row.appendChild(labelNode);

        const range = D().el('input');
        range.type = 'range';
        range.min = m.min; range.max = m.max; range.step = m.step;
        range.value = EV.P[m.k];

        const num = D().el('input');
        num.type = 'number';
        num.min = m.min; num.max = m.max; num.step = m.step;
        num.value = EV.P[m.k];

        const sync = (v) => {
          const val = U.clamp(parseFloat(v), m.min, m.max);
          EV.P[m.k] = val;
          range.value = val; num.value = val;
        };
        range.oninput = () => sync(range.value);
        num.onchange = () => sync(num.value);

        row.appendChild(range);
        row.appendChild(num);
        body.appendChild(row);
      }

      /* 速度上限 */
      const spRow = D().el('div', 'field');
      const spLabel = D().el('div', 'label', '速度上限 ' + EV.CFG.SPEEDS[EV.P.maxSpeedIndex] + '×');
      spLabel.title = '速度档位：0=1×，126=127×。Tab 会在此上限内循环。';
      spLabel.style.cursor = 'help';
      spRow.appendChild(spLabel);
      const sp = D().el('input');
      sp.type = 'range'; sp.min = 0; sp.max = EV.CFG.SPEEDS.length - 1; sp.step = 1;
      sp.value = EV.P.maxSpeedIndex;
      spRow.appendChild(sp);
      sp.oninput = () => {
        EV.P.maxSpeedIndex = parseInt(sp.value, 10);
        spLabel.textContent = '速度上限 ' + EV.CFG.SPEEDS[EV.P.maxSpeedIndex] + '×';
        if (state.speedIdx > EV.P.maxSpeedIndex) state.speedIdx = EV.P.maxSpeedIndex;
        EV.UI.TimeBar.refresh(state);
      };
      body.appendChild(spRow);

      const paramBtn = D().el('button', 'btn', '恢复默认参数');
      paramBtn.style.marginTop = '4px';
      paramBtn.onclick = () => { EV.UI.Settings.defaults(); };
      body.appendChild(paramBtn);

      /* ---------- 初始世界 ---------- */
      const initialHead = D().el('h4', null, '初始世界');
      const resetTag = D().el('span', 'reset-chip', '需重置世界');
      initialHead.appendChild(resetTag);
      body.appendChild(initialHead);
      body.appendChild(D().el('div', 'reset-note',
        '以下数量、世界尺寸和随机种子只影响“重置世界”后新建的世界；修改它们不会改变当前世界。'));
      const grid = D().el('div', 'count-grid');
      const countInputs = {};
      const mkCount = (label, key) => {
        const box = D().el('label', 'box', label);
        const inp = D().el('input');
        inp.type = 'number'; inp.min = 0; inp.step = 1;
        inp.value = w0.init[key];
        countInputs[key] = inp;
        box.appendChild(inp);
        grid.appendChild(box);
      };
      mkCount('植物', 'plants');
      mkCount('食草', 'herb');
      mkCount('肉食', 'carn');
      mkCount('杂食', 'omni');
      body.appendChild(grid);

      const presetRow = D().el('div', 'switch-row');
      presetRow.style.marginTop = '8px';
      presetRow.appendChild(D().el('span', null, '世界尺寸'));
      const preset = D().el('select', 'speed-box');
      preset.style.flex = '1';
      preset.innerHTML = '<option value="small">' + PRESET_NAME.small + '</option>' +
        '<option value="mid">' + PRESET_NAME.mid + '</option>' +
        '<option value="large">' + PRESET_NAME.large + '</option>' +
        '<option value="custom">自定义</option>';
      preset.value = w0.preset || 'mid';
      presetRow.appendChild(preset);
      body.appendChild(presetRow);

      const sizeGrid = D().el('div', 'size-grid');
      const mkSize = (label, key, min, max) => {
        const box = D().el('label', 'box', label);
        const inp = D().el('input');
        inp.type = 'number'; inp.min = min; inp.max = max; inp.step = 100;
        inp.value = w0[key];
        box.appendChild(inp);
        box.appendChild(D().el('div', 'hint2', min + ' ~ ' + max));
        sizeGrid.appendChild(box);
        return inp;
      };
      const widthIn = mkSize('世界宽', 'width', EV.CFG.WORLD_MIN_W, EV.CFG.WORLD_MAX_W);
      const heightIn = mkSize('世界高', 'height', EV.CFG.WORLD_MIN_H, EV.CFG.WORLD_MAX_H);
      body.appendChild(sizeGrid);

      const markCustom = () => {
        if (preset.value !== 'custom') preset.value = 'custom';
      };
      widthIn.oninput = markCustom;
      heightIn.oninput = markCustom;
      preset.onchange = () => {
        const s = EV.CFG.WORLD_PRESETS[preset.value];
        if (!s) return;
        widthIn.value = s[0];
        heightIn.value = s[1];
      };

      const seedRow = D().el('div', 'switch-row');
      seedRow.appendChild(D().el('span', null, '随机种子'));
      seedRow.appendChild(D().el('span', 'reset-chip small', '需重置'));
      const seed = D().el('input', 'speed-box');
      seed.style.flex = '1';
      seed.value = String(state.seed);
      seed.onchange = () => {
        const v = parseInt(seed.value, 10);
        if (isFinite(v)) state.seed = v;
      };
      seedRow.appendChild(seed);
      const seedRandomBtn = D().el('button', 'icon-btn seed-refresh', '↻');
      seedRandomBtn.title = '随机生成一个种子（需重置世界后生效）';
      seedRandomBtn.setAttribute('aria-label', '随机生成种子');
      seedRandomBtn.onclick = () => {
        const s = randomSeed();
        seed.value = String(s);
        state.seed = s;
      };
      seedRow.appendChild(seedRandomBtn);
      body.appendChild(seedRow);

      const resetBtn = D().el('button', 'btn warn', '按以上设置重置世界');
      resetBtn.style.marginTop = '8px';
      resetBtn.onclick = () => {
        const opts = {
          preset: preset.value,
          width: Math.round(U.clamp(parseFloat(widthIn.value) || w0.width, EV.CFG.WORLD_MIN_W, EV.CFG.WORLD_MAX_W)),
          height: Math.round(U.clamp(parseFloat(heightIn.value) || w0.height, EV.CFG.WORLD_MIN_H, EV.CFG.WORLD_MAX_H)),
          seed: state.seed,
          plants: parseInt(countInputs.plants.value, 10) || 0,
          herb: parseInt(countInputs.herb.value, 10) || 0,
          carn: parseInt(countInputs.carn.value, 10) || 0,
          omni: parseInt(countInputs.omni.value, 10) || 0
        };
        const confirmBody = D().el('div', 'help');
        confirmBody.innerHTML = '重置会丢弃当前世界的全部个体与历史曲线，并按上方数量与尺寸重建。<br>' +
          '确定继续吗？';
        EV.UI.Modal.open('确认重置', confirmBody, [
          { label: '取消', onClick: () => EV.UI.Settings.open(state) },
          {
            label: '确认重置', cls: 'warn', onClick: () => {
              EV.UI.Modal.close();
              if (state.onReset) state.onReset(opts);
            }
          }
        ]);
      };
      body.appendChild(resetBtn);

      /* ---------- 帮助 ---------- */
      body.appendChild(D().el('h4', null, '操作'));
      const help = D().el('div', 'help');
      help.innerHTML =
        '<b>空格</b> 暂停 / 继续<br>' +
        '<b>Tab</b> 全局循环时间流速 1×→2×→…→127×→1×（Shift+Tab 反向）；无需先点速度框<br>' +
        '<b>速度框</b> 点击输入 1~127，滚轮微调<br>' +
        '<b>滚轮</b> 缩放；无工具时 <b>右键 / 中键拖动</b> 平移，<b>R / F</b> 复位视角<br>' +
        '<b>左键单击</b> 选中个体 / 尸体；点击物种列表查看物种<br>' +
        '<b>顶栏 ✎</b> 打开画布底部编辑菜单；再点一次同一个入口按钮即可关闭<br>' +
        '<b>投放物种</b> 打开物种卡片面板；点击预设或自定义卡片后，再点击世界投放<br>' +
        '<b>单击</b>放一个；<b>Shift + 按住左键</b>连续投放；<b>右键</b>退出投放模式<br>' +
        '<b>地形按钮</b> ⛰ 展开地形菜单；再次点击 ⛰ 关闭。水 / 冰雪 / 沼泽 / 山地 / 普通地形会互相覆盖，普通地形也负责清除山地<br>' +
        '<b>Alt + 左键拖动</b> 搬动生物；空白处仍可平移视角<br>' +
        '<b>击杀图标</b> ☠ 点击后移除目标，鼠标悬停可看提示<br>' +
        '<b>历史信息</b> 🕘 查看物种诞生 / 灭绝时间；世界信息可滚动，滚轮缩放为连续细调';
      body.appendChild(help);

      const help2 = D().el('div', 'help');
      help2.style.marginTop = '8px';
      help2.style.color = '#7d8896';
      help2.innerHTML = '世界尺寸可在 900~5000 × 600~3600 内自定义；面板宽 340px（可拖分隔条 270~620）；<br>' +
        '曲线与物种列表每日刷新；个体死亡后，其物种记录仍在列表里，直到成员归零满 1 天。';
      body.appendChild(help2);

      EV.UI.Modal.open('设置', body, [{ label: '关闭', onClick: EV.UI.Modal.close }]);
    },

    defaults() {
      const d = {
        behaviorHz: 10, decisionHz: 1.0,
        mutationScale: 1.0, amplitudeScale: 1.0, metabBase: 13.5,
        photoCoef: 0.88, solarGain: 72, evapBase: 24, shareCoef: 1.00,
        ringRadius: 164, satietyStop: 85, predatorVision: 1.0,
        abilityFree: 30, abilityExp: 2.3, juvenileAbility: 0.75,
        juvenileMetab: 0.50, indCap: 4000, maxSpeedIndex: 126, climateScale: 1.0
      };
      for (const k in d) EV.P[k] = d[k];
      EV.UI.Modal.close();
      EV.UI.Panel.toast(EV.state || {}, '参数已恢复默认');
    }
  };
})();
