/* 演化 · 执行器（§9.6）
 * 只做四件事：转向、步进、到达判定、绕障；不改意图，只负责把身体动起来。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;
  const C = EV.CFG;

  const OUT = { x: 0, y: 0 };
  /* 目标类型编号与 behavior.js 保持一致；执行器只做局部判断，不反向
   * 依赖行为层对象，避免模块初始化顺序问题。 */
  const GK_COMFORT = 6;
  const GK_HERD = 7;
  const GK_EXPLORE = 8;

  /* 动物之间的轻量分离：只把“自己”推出重叠，不直接改动对方。
   * 同种之间用 1.50 倍半径和，让群居个体保持可见的个人空间，不会叠成一团；
   * 这个距离仍小于 CONTACT_MULT 的咬合/交配接触距离，不会阻断繁殖或捕食。 */
  function separateAnimal(w, i) {
    const a = w.animals;
    const n = EV.Grid.query(w.grids.animals, a.x[i], a.y[i], a.r[i] + 44);
    const buf = w.grids.animals.buf;
    for (let k = 0; k < n; k++) {
      const j = buf[k];
      if (j === i || !a.alive[j] || a.frozen[j]) continue;
      const dx = a.x[i] - a.x[j], dy = a.y[i] - a.y[j];
      const same = a.speciesId[i] === a.speciesId[j];
      const minD = (a.r[i] + a.r[j]) * (same ? C.SAME_SPECIES_SEPARATION : 1.02);
      const d2 = dx * dx + dy * dy;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2);
      if (d < 0.001) {
        const ang = w.rng.range(0, U.TAU);
        a.x[i] += Math.cos(ang) * minD;
        a.y[i] += Math.sin(ang) * minD;
      } else {
        a.x[i] += dx / d * (minD - d);
        a.y[i] += dy / d * (minD - d);
      }
    }
    a.x[i] = U.clamp(a.x[i], a.r[i], w.width - a.r[i]);
    a.y[i] = U.clamp(a.y[i], a.r[i], w.height - a.r[i]);
  }

  function targetPos(w, a, i, out) {
    const t = a.tType[i], idx = a.tIdx[i];
    if (t === 1) {
      const p = w.plants;
      if (!p.alive[idx]) return false;
      out.x = p.x[idx]; out.y = p.y[idx]; return true;
    }
    if (t === 2) {
      const b = w.animals;
      if (!b.alive[idx]) return false;
      out.x = b.x[idx]; out.y = b.y[idx]; return true;
    }
    if (t === 3) {
      const c = w.corpses;
      if (!c.alive[idx]) return false;
      out.x = c.x[idx]; out.y = c.y[idx]; return true;
    }
    if (t === 5) {
      const s = w.seeds;
      if (!s || !s.alive[idx] || !s.landed[idx]) return false;
      out.x = s.x[idx]; out.y = s.y[idx]; return true;
    }
    if (t === 4) { out.x = a.tx[i]; out.y = a.ty[i]; return true; }
    return false;
  }

  /* 是否已经贴到目标：摄食/追击到接触距离就停下，不再顶着植物或猎物往前挤。 */
  function atTargetContact(w, a, i) {
    const t = a.tType[i], idx = a.tIdx[i];
    let out = null;
    if (t === 1 && w.plants.alive[idx]) out = w.plants;
    else if (t === 2 && w.animals.alive[idx]) out = w.animals;
    else if (t === 3 && w.corpses.alive[idx]) out = w.corpses;
    else if (t === 5 && w.seeds && w.seeds.alive[idx] && w.seeds.landed[idx]) out = w.seeds;
    if (!out) return false;
    const d = U.dist(a.x[i], a.y[i], out.x[idx], out.y[idx]);
    return d <= (a.r[i] + out.r[idx]) * C.CONTACT_MULT + 1.5;
  }

  /* 世界边界主动转向：接近边界且朝外走时，把方向扳回内侧；
   * 只在靠近边界时生效，不替代岩石/窄缝的绕障。 */
  function boundarySteer(w, a, i, desired) {
    const margin = Math.max(22, a.r[i] + 18);
    let ax = 0, ay = 0;
    if (a.x[i] < margin) ax += (margin - a.x[i]) / margin;
    if (a.x[i] > w.width - margin) ax -= (a.x[i] - (w.width - margin)) / margin;
    if (a.y[i] < margin) ay += (margin - a.y[i]) / margin;
    if (a.y[i] > w.height - margin) ay -= (a.y[i] - (w.height - margin)) / margin;
    if (Math.abs(ax) < 1e-6 && Math.abs(ay) < 1e-6) return desired;
    let dx = Math.cos(desired), dy = Math.sin(desired);
    /* 朝外分量越大，回拉越强；切向分量保留，避免贴着边界来回抽搐。 */
    dx += ax * 1.65 + (w.width * 0.5 - a.x[i]) / Math.max(1, w.width * 0.5) * 0.10;
    dy += ay * 1.65 + (w.height * 0.5 - a.y[i]) / Math.max(1, w.height * 0.5) * 0.10;
    if (Math.abs(dx) + Math.abs(dy) < 1e-6) return desired;
    return Math.atan2(dy, dx);
  }

  const STEER_PREFS = { waterAffinity: 0, rockAdapt: 0, snowAffinity: 0, footAquatic: 0, swampAdapt: 0, fur: 0 };

  EV.Actuator = {
    contact(w, i, j) {
      const a = w.animals;
      const d = U.dist(a.x[i], a.y[i], a.x[j], a.y[j]);
      return d <= (a.r[i] + a.r[j]) * C.CONTACT_MULT + 2.0;
    },

    step(w, i, dt) {
      const a = w.animals;
      if (a.frozen[i]) return;

      const intent = a.intent[i];
      /* 年龄曲线已包含幼体、壮年、老年三段的体能变化，不再额外乘幼体固定倍率。 */
      let speed = EV.Aging.speedNow(w, i);
      const hpR = a.hp[i] / a.hpMax[i];
      speed *= (1 - 0.75 * (1 - hpR));
      /* 脚下地表：水/山石/雪同时取，避免三次全表扫描。
       * 水陆速度由脚形连续插值；山石可通行但大幅减速；岩地适应能抵消一部分。 */
      /* 用低分辨率地表网格做速度判定：与选向共用同一份 64px 采样，
       * 比每次精确扫描所有水坑/石头便宜得多，物理碰撞仍走精确几何。 */
      const surf = EV.Terrain.surfaceAt(w.terrain, a.x[i], a.y[i]);
      const foot = U.clamp(a.footAquatic ? a.footAquatic[i] : 0, 0, 1);
      const rockAdapt = U.clamp(a.rockAdapt ? a.rockAdapt[i] : 0, 0, 1);
      const swampAdapt = U.clamp(a.swampAdapt ? a.swampAdapt[i] : 0, 0, 1);
      /* 脚型 = 一份固定的移动预算，按 footAquatic 分给陆地和水中。
       * landShare + waterShare 恒等于 1，不再出现“水里快、陆地也快”的全能型；
       * 两侧各留 FOOT_BUDGET_FLOOR（默认 12%）的最低能力：
       * 鱼上岸只能蹦几下回水，陆生动物落水也能勉强划到岸边。 */
      const floor = U.clamp(C.FOOT_BUDGET_FLOOR != null ? C.FOOT_BUDGET_FLOOR : 0.12, 0.02, 0.30);
      const landShare = floor + (1 - 2 * floor) * (1 - foot);
      const waterShare = floor + (1 - 2 * floor) * foot;
      /* 脚形越像鳍，水面速度越高；这一加成只在湿地面生效，
       * 陆地份额仍按总预算下降，不会变成“水陆双快”。 */
      const waterSpeed = waterShare * (1 + C.AQUATIC_SPEED_BONUS * foot);
      const wet = U.clamp(surf.water + surf.swamp * 0.55, 0, 1);
      speed *= landShare * (1 - wet) + waterSpeed * wet;
      if (surf.rock > 0) {
        speed *= 1 - C.ROCK_SLOW * surf.rock * (1 - C.ROCK_ADAPT_RELIEF * rockAdapt);
      }
      if (surf.snow > 0) {
        const snowAff = U.clamp(a.snowAffinity ? a.snowAffinity[i] : 0, 0, 1);
        speed *= 1 - C.SNOW_SLOW * surf.snow * (1 - 0.55 * snowAff);
      }
      /* 沼泽拖慢移动：无适应基因时最多减速 50%，满适应基因可完全抵消。 */
      const swamp = surf.swamp;
      if (swamp > 0) {
        speed *= 1 - C.SWAMP_SLOW_PENALTY * swamp * (1 - swampAdapt);
      }
      /* 沼泽适应是“湿脚”，离开湿地后反而笨重；干燥陆地全额生效。
       * 同样只算超过基础值的专化部分，避免把普通陆生动物一起惩罚。
       * 与水生脚形叠加后，双专化个体在干地会明显变慢。 */
      const dry = U.clamp(1 - surf.water - surf.swamp, 0, 1);
      const swampEff = U.clamp((swampAdapt - C.SWAMP_ADAPT_BASE) / (1 - C.SWAMP_ADAPT_BASE), 0, 1);
      if (dry > 0 && swampEff > 0) speed *= 1 - C.SWAMP_LAND_PENALTY * swampEff * dry;
      /* 陆生脚形掉进水里、舒适感已经很低，并且确实在往岸边迁：允许一阵
       * 应急划水。倍率仍低于陆地速度，只是不让 10% 游速把 100px 的岸拖成
       * 半分钟。正常水中觅食/追击不享受这个加成。 */
      if (surf.water > 0.5 && foot < 0.5 && a.comfort && a.comfort[i] < 0.30 &&
        a.intent[i] === EV.Behavior.I.WANDER && a.goalKind[i] === GK_COMFORT) {
        speed *= 1 + C.WATER_ESCAPE_BOOST * surf.water;
      }
      if (a.pregDays[i] > 0) speed *= C.GESTATION_SPEED;

      const satR = a.sat[i] / a.satMax[i];
      const fastIntent = intent === EV.Behavior.I.CHASE || intent === EV.Behavior.I.FLEE ||
        intent === EV.Behavior.I.COUNTER;
      if (!fastIntent) {
        if (satR >= 0.85) speed *= C.SAT_SPEED_HIGH;
        else if (satR < 0.25) speed *= C.SAT_SPEED_LOW;
      }

      let desired = a.dir[i];
      let wantMove = true;
      let slowIdle = false;

      if (intent === EV.Behavior.I.REST) {
        wantMove = false;
      } else if (intent === EV.Behavior.I.FEED || intent === EV.Behavior.I.CHASE ||
        intent === EV.Behavior.I.COURT || intent === EV.Behavior.I.COUNTER) {
        if (!targetPos(w, a, i, OUT)) { wantMove = false; }
        else {
          desired = Math.atan2(OUT.y - a.y[i], OUT.x - a.x[i]);
          /* 已经咬到目标：停下做进食/撕咬动作，由周围圆环显示倒计时。 */
          if ((intent === EV.Behavior.I.FEED || intent === EV.Behavior.I.CHASE ||
            intent === EV.Behavior.I.COUNTER) &&
            atTargetContact(w, a, i)) wantMove = false;
        }
      } else if (intent === EV.Behavior.I.DRINK) {
        if (!targetPos(w, a, i, OUT)) { wantMove = false; }
        else {
          if (U.dist(a.x[i], a.y[i], OUT.x, OUT.y) <= 8) wantMove = false;
          desired = Math.atan2(OUT.y - a.y[i], OUT.x - a.x[i]);
        }
      } else if (intent === EV.Behavior.I.FLEE) {
        if (a.tx[i] >= 0) desired = Math.atan2(a.y[i] - a.ty[i], a.x[i] - a.tx[i]);
        else if (!targetPos(w, a, i, OUT)) wantMove = false;
        else desired = Math.atan2(a.y[i] - OUT.y, a.x[i] - OUT.x);
      } else if (intent === EV.Behavior.I.GUARD) {
        const d = U.dist(a.x[i], a.y[i], a.tx[i], a.ty[i]);
        if (d < 24) {
          const pdot = w.rng.inCircle(a.tx[i], a.ty[i], C.GUARD_RADIUS * 0.5);
          a.tx[i] = U.clamp(pdot.x, 20, w.width - 20);
          a.ty[i] = U.clamp(pdot.y, 20, w.height - 20);
        }
        desired = Math.atan2(a.ty[i] - a.y[i], a.tx[i] - a.x[i]);
      } else if (intent === EV.Behavior.I.WANDER) {
        if (a.tType[i] === 4) {
          /* 沿承诺目的地前进。每步只允许很小的偏航（GOAL_NOISE），
           * 不再用旧版 0.45 弧度的每帧随机扰动；否则目的地明明没变，
           * 个体也会像被随机掉头一样走成锯齿甚至原地打转。 */
          const gx = a.tx[i], gy = a.ty[i];
          const gd = U.dist(a.x[i], a.y[i], gx, gy);
          desired = Math.atan2(gy - a.y[i], gx - a.x[i]);
          const far = U.clamp(gd / 120, 0, 1);
          desired = U.normAngle(desired + w.rng.gauss() * C.GOAL_NOISE * (0.25 + 0.75 * far));
          if (gd <= Math.max(10, a.r[i] + C.GOAL_ARRIVE_PAD)) {
            /* 到达后只标记，不在这里随机找下一个方向；由行为层下一次
             * decide 决定继续觅食、休息还是生成新的游荡点。 */
            a.goalDone[i] = 1;
            wantMove = false;
          }
        } else {
          slowIdle = satR >= 0.60;
          if (w.time >= a.sweepEnd[i]) {
            if (slowIdle) {
              /* 吃饱后的小游荡：保留当前群居/食物方向，只做轻微偏转，
               * 不再每秒随机掉头，否则群居个体会走散。 */
              a.sweepDir[i] = U.normAngle(a.sweepDir[i] + w.rng.gauss() * C.SWEEP_NOISE * 0.5);
              a.sweepEnd[i] = w.time + w.rng.range(C.IDLE_MIN, C.IDLE_MAX);
            } else {
              a.sweepDir[i] = U.normAngle(a.sweepDir[i] + C.SWEEP_TURN + w.rng.gauss() * C.SWEEP_NOISE);
              a.sweepEnd[i] = w.time + w.rng.range(C.SWEEP_MIN, C.SWEEP_MAX);
            }
          }
          desired = a.sweepDir[i];
        }
      }

      /* 群居基因的移动偏置：不是只在“闲逛”时聚群，去食物/水/栖息地的路上也带一点
       * 三力方向（聚合/同向/分离）。权重由行为层按 herding 基因写入 flockW；
       * 逃跑、追击和求偶不混入，避免为合群而送死或错过配偶。 */
      if (!fastIntent && intent !== EV.Behavior.I.COURT &&
        a.flockW && a.flockW[i] > 0 && (a.flockX[i] || a.flockY[i])) {
        const fb = U.clamp(a.flockW[i], 0, 0.45);
        const ux = Math.cos(desired) * (1 - fb) + a.flockX[i] * fb;
        const uy = Math.sin(desired) * (1 - fb) + a.flockY[i] * fb;
        if (ux * ux + uy * uy > 1e-6) desired = Math.atan2(uy, ux);
      }

      if (intent === EV.Behavior.I.COURT) speed *= 0.9;
      if (intent === EV.Behavior.I.WANDER && a.tType[i] !== 4) {
        if (slowIdle) speed *= C.IDLE_SPEED;
      }

      /* 障碍规避：普通行动绕开石头；逃逸时额外寻找“自己能过、大体型过不去”的窄缝，
       * 以及能把捕食者视线隔断的岩石阴影。只在接近障碍时改写方向，不做全图寻路。 */
      if (wantMove) {
        if (intent === EV.Behavior.I.FLEE) {
          const pi = a.threatIdx[i];
          const predR = pi >= 0 && a.alive[pi] ? a.r[pi] : Math.max(a.r[i] * 2.3, 12);
          desired = EV.Terrain.escapeSteer(w.terrain, a.x[i], a.y[i], a.r[i],
            desired, a.tx[i], a.ty[i], predR);
        } else {
          desired = EV.Terrain.steerOpen(w.terrain, a.x[i], a.y[i], a.r[i],
            desired, Math.max(18, a.r[i] + 16));
        }
        desired = boundarySteer(w, a, i, desired);
        /* 地形偏好只给“没有明确目的地”的探索/守食轻微偏航。
         * 舒适迁岸、饮水、逃跑、求偶、追击都以目标为准，不再被
         * softmax 偏好把方向拉成弧线；否则目标在正前方也会绕大圈。 */
        const gk = a.goalKind[i];
        const softBias = (intent === EV.Behavior.I.WANDER &&
          (gk === 0 || gk === GK_EXPLORE || gk === GK_HERD)) || intent === EV.Behavior.I.GUARD;
        if (softBias) {
          STEER_PREFS.waterAffinity = a.waterAffinity[i];
          STEER_PREFS.rockAdapt = a.rockAdapt[i];
          STEER_PREFS.snowAffinity = a.snowAffinity[i];
          STEER_PREFS.footAquatic = a.footAquatic[i];
          STEER_PREFS.swampAdapt = a.swampAdapt[i];
          STEER_PREFS.fur = a.fur[i];
          desired = EV.Terrain.biasSteer(w.terrain, a.x[i], a.y[i], desired, STEER_PREFS,
            w.rng, Math.max(34, a.r[i] + 26));
        }
      }

      /* 转向：每步最多约 29°，不做瞬时掉头 */
      const diff = U.angleDelta(a.dir[i], desired);
      const maxTurn = C.TURN_RATE * dt;
      a.dir[i] = U.normAngle(a.dir[i] + U.clamp(diff, -maxTurn, maxTurn));

      if (a.detourT[i] > 0) {
        a.detourT[i] -= dt;
        a.dir[i] = a.detourDir[i];
      }

      if (!wantMove || speed <= 0.01) {
        a.actMode[i] = a.eatT[i] > 0 ? 2 : 0;
        a.moveFrac[i] = 0;
        a.speedNow[i] = 0;
        return;
      }

      let len = speed * dt;
      /* 穿透保护：单步位移超过 (半径 + 6) 的一半就拆成多个子步 */
      const stepMax = (a.r[i] + 6) * 0.5;
      const subs = Math.min(4, Math.max(1, Math.ceil(len / stepMax)));
      const seg = len / subs;

      const ox = a.x[i], oy = a.y[i];
      for (let s = 0; s < subs; s++) {
        const nx = a.x[i] + Math.cos(a.dir[i]) * seg;
        const ny = a.y[i] + Math.sin(a.dir[i]) * seg;
        a.x[i] = nx; a.y[i] = ny;

        /* 石头与边界 */
        if (EV.Terrain.resolveRock(w.terrain, a.x[i], a.y[i], a.r[i], OUT)) {
          a.x[i] = OUT.x; a.y[i] = OUT.y;
        }
        separateAnimal(w, i);
        /* 植物是圆形障碍（唯一的植物->动物交互） */
        const n = EV.Grid.query(w.grids.plants, a.x[i], a.y[i], a.r[i] + 34);
        const buf = w.grids.plants.buf;
        for (let k = 0; k < n; k++) {
          const pi = buf[k];
          if (!w.plants.alive[pi]) continue;
          const dx = a.x[i] - w.plants.x[pi], dy = a.y[i] - w.plants.y[pi];
          /* 水面植物是浮叶/水草，不该像树干一样把游泳动物硬挡住；
           * 只保留很小的核心排斥，避免整片湖被水草变成移动迷宫。 */
          const soft = surf.water > 0.4 ? 0.28 : 1;
          const minD = (a.r[i] + w.plants.r[pi]) * soft;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD) {
            const d = Math.sqrt(d2) || 1;
            a.x[i] = w.plants.x[pi] + dx / d * minD;
            a.y[i] = w.plants.y[pi] + dy / d * minD;
          }
        }
      }
      const movedDist = U.dist(ox, oy, a.x[i], a.y[i]);
      a.actMode[i] = movedDist > 0.05 ? 1 : 0;
      a.moveFrac[i] = U.clamp(speed / Math.max(1, a.speedBase[i]), 0, 1);
      a.speedNow[i] = movedDist / Math.max(1e-6, dt);

      /* 被挡住：短暂侧向绕障，方向围绕“当前目标”而不是随机罗盘。
       * 绕障只持续 0.4 秒，结束后重新转向目标；不会清掉目标本身。 */
      if (movedDist < len * 0.5) {
        a.blockT[i] += dt;
        if (a.blockT[i] > 0.3) {
          a.detourT[i] = 0.4;
          const side = a.goalSide[i] || (U.angleDelta(a.dir[i], desired) >= 0 ? 1 : -1);
          a.detourDir[i] = U.normAngle(a.dir[i] + side * Math.PI / 2 + w.rng.gauss() * 0.06);
          a.blockT[i] = 0;
        }
      } else a.blockT[i] = 0;

      /* 连续卡住按 0.9 秒时间窗判断。这里不再随机改写 a.dir：
       * 只记录 goalStuck，并给一个朝目标另一侧的绕障方向。是否放弃
       * 目标由 behavior.handleGoalStatus 在下一秒决策时判断。这样慢速
       * 游泳/行走的个体会一直朝岸/目标走，而不是每几帧被随机掉头。 */
      a.stuckT[i] += dt;
      if (a.stuckT[i] >= 0.9) {
        const window = a.stuckT[i];
        const expected = Math.max(2, speed * window * 0.18);
        if (U.dist(a.stuckX[i], a.stuckY[i], a.x[i], a.y[i]) < expected) {
          if (a.goalKind[i]) a.goalStuck[i] = Math.min(255, a.goalStuck[i] + 1);
          a.goalSide[i] = -(a.goalSide[i] || 1);
          a.detourT[i] = Math.min(1.2, Math.max(0.5, window * 0.75));
          a.detourDir[i] = U.normAngle(a.dir[i] + (a.goalSide[i] || 1) * Math.PI / 2 +
            w.rng.gauss() * 0.05);
        }
        a.stuckT[i] = 0;
        a.stuckX[i] = a.x[i];
        a.stuckY[i] = a.y[i];
      }
    }
  };
})();
