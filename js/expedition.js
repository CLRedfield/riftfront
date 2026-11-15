(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  function pickRandom(arr, count = 1) {
    const pool = [...arr];
    const out = [];
    while (pool.length > 0 && out.length < count) {
      const idx = Math.floor(Math.random() * pool.length);
      out.push(pool.splice(idx, 1)[0]);
    }
    return out;
  }

  function generateActNodes(actNumber) {
    const actCfg = CZ.ACTS[actNumber - 1] || CZ.ACTS[0];
    const rows = [
      [
        {
          id: `a${actNumber}_r0_0`,
          act: actNumber,
          row: 0,
          col: 0,
          type: 'combat',
          title: actNumber === 1 ? '引桥哨卡清障' : actNumber === 2 ? '船闸封锁线' : '主塔外围防线',
          subtitle: '常规交战 · 补充卡牌与废料',
          next: [`a${actNumber}_r1_0`, `a${actNumber}_r1_1`],
        },
      ],
      [
        {
          id: `a${actNumber}_r1_0`,
          act: actNumber,
          row: 1,
          col: 0,
          type: 'chip_bay',
          title: '路侧芯片焊台',
          subtitle: '加装芯片 · 精简牌组',
          next: [`a${actNumber}_r2_0`, `a${actNumber}_r2_1`],
        },
        {
          id: `a${actNumber}_r1_1`,
          act: actNumber,
          row: 1,
          col: 1,
          type: 'event',
          title: '栈桥异常联络',
          subtitle: '现场抉择 · 改装或修车',
          next: [`a${actNumber}_r2_0`, `a${actNumber}_r2_1`],
        },
      ],
      [
        {
          id: `a${actNumber}_r2_0`,
          act: actNumber,
          row: 2,
          col: 0,
          type: 'elite',
          title: '重装封锁分队',
          subtitle: '精英交战 · 掉落车载模组与高阶卡',
          next: [`a${actNumber}_r3_0`, `a${actNumber}_r3_1`],
        },
        {
          id: `a${actNumber}_r2_1`,
          act: actNumber,
          row: 2,
          col: 1,
          type: 'combat',
          title: '桥面巡逻班组',
          subtitle: '常规交战 · 补充卡牌与废料',
          next: [`a${actNumber}_r3_0`, `a${actNumber}_r3_1`],
        },
      ],
      [
        {
          id: `a${actNumber}_r3_0`,
          act: actNumber,
          row: 3,
          col: 0,
          type: 'chip_bay',
          title: '桥墩抢修车间',
          subtitle: '加装芯片 · 修复指挥车 · 删牌',
          next: [`a${actNumber}_r4_0`],
        },
        {
          id: `a${actNumber}_r3_1`,
          act: actNumber,
          row: 3,
          col: 1,
          type: 'supply',
          title: '应急军需车厢',
          subtitle: '指挥官升阶 / 领模组 / 双芯片',
          next: [`a${actNumber}_r4_0`],
        },
      ],
      [
        {
          id: `a${actNumber}_r4_0`,
          act: actNumber,
          row: 4,
          col: 0,
          type: 'boss',
          title: CZ.CARDS[actCfg.bossId]?.name || '守桥重机',
          subtitle: `${actCfg.name} · 关底阻截战`,
          next: [],
        },
      ],
    ];
    return rows;
  }

  CZ.Expedition = {
    startNewRun({ primaryDiv = 'aegis', supportDiv = 'veil', risk = 0 } = {}) {
      const save = CZ.Storage.get();
      const pri = CZ.DIVISION_MAP[primaryDiv] || CZ.DIVISIONS[0];
      const sup = CZ.DIVISION_MAP[supportDiv && supportDiv !== pri.id ? supportDiv : 'veil'] || CZ.DIVISIONS[3];
      const cmd = CZ.COMMANDERS[pri.commanderId];

      const hasScrapBb = CZ.Storage.hasBlackbox('bb_start_scrap');
      const hasArmorBb = CZ.Storage.hasBlackbox('bb_convoy_armor');
      const hasChipBb = CZ.Storage.hasBlackbox('bb_start_chip');
      const hasRankBb = CZ.Storage.hasBlackbox('bb_cmd_rank2');

      const riskMods = CZ.getRiskModifiers(risk);
      const maxHull = Math.round((2600 + (hasArmorBb ? 250 : 0)) * riskMods.playerCoreMul);
      const spareChips = hasChipBb ? [pickRandom(CZ.CHIPS, 1)[0].id] : [];

      const deck = CZ.buildStarterDeck(pri.id, sup.id);
      for (const item of deck) {
        if (!save.meta.discoveredCards.includes(item.cardId)) {
          save.meta.discoveredCards.push(item.cardId);
        }
      }

      const map = {
        1: generateActNodes(1),
        2: generateActNodes(2),
        3: generateActNodes(3),
      };

      const act1Intro = CZ.ACTS[0].introComms;
      const run = {
        active: true,
        seed: Math.floor(Math.random() * 900000) + 100000,
        act: 1,
        row: 0,
        currentNodeId: null,
        visitedNodeIds: [],
        map,
        primaryDiv: pri.id,
        supportDiv: sup.id,
        commanderId: cmd.id,
        commanderRank: hasRankBb ? 2 : 1,
        risk: riskMods.risk,
        hull: maxHull,
        maxHull,
        scrap: 95 + (hasScrapBb ? 60 : 0),
        spareChips,
        relics: [],
        bossShieldPenalty: 0,
        pendingReward: null,
        commsLog: [
          {
            speaker: act1Intro.speaker,
            text: act1Intro.line,
          },
        ],
        deck,
      };

      save.meta.runsPlayed = (save.meta.runsPlayed || 0) + 1;
      save.run = run;
      CZ.Storage.save();
      return run;
    },

    findNode(run, nodeId) {
      if (!run || !run.map) return null;
      for (const actRows of Object.values(run.map)) {
        for (const row of actRows) {
          for (const node of row) {
            if (node.id === nodeId) return node;
          }
        }
      }
      return null;
    },

    getAvailableNodeIds(run) {
      if (!run || !run.active || run.pendingReward) return [];
      const actRows = run.map[run.act];
      if (!actRows) return [];
      if (!run.currentNodeId) {
        return actRows[0].map((n) => n.id);
      }
      const cur = this.findNode(run, run.currentNodeId);
      if (!cur || cur.act !== run.act) {
        return actRows[0].map((n) => n.id);
      }
      return cur.next || [];
    },

    buildBattleConfigForNode(run, node) {
      const actIdx = Math.max(0, Math.min(2, (node.act || run.act || 1) - 1));
      const actCfg = CZ.ACTS[actIdx];
      const isBoss = node.type === 'boss';
      const isElite = node.type === 'elite';

      const mapId = isBoss
        ? actCfg.bossMap
        : actCfg.maps[(node.row + node.col) % actCfg.maps.length];

      const actScaleHp = [0.92, 1.08, 1.24][actIdx];
      const actScaleDmg = [0.92, 1.04, 1.16][actIdx];
      const eliteMul = isElite ? 1.15 : 1.0;

      const bossSpec = isBoss
        ? {
            cardId: actCfg.bossId,
            spawnAt: actIdx === 2 ? 46 : 52,
            powerKind: actIdx === 0 ? 'wrecker' : actIdx === 1 ? 'siren' : 'omega',
            interval: actIdx === 2 ? 11.5 : 13.5,
          }
        : null;

      return {
        id: node.id,
        act: actIdx + 1,
        nodeType: node.type,
        name: `${actCfg.code} · ${node.title}`,
        mapId,
        duration: isBoss ? 195 : 165,
        playerCoreHp: run.maxHull,
        enemyCoreHp: Math.round((isBoss ? 2750 : isElite ? 2350 : 1980) * actScaleHp),
        outpostHp: Math.round((isBoss ? 1280 : 1040) * actScaleHp),
        enemyDeck: isBoss ? actCfg.enemyPools.boss : isElite ? actCfg.enemyPools.elite : actCfg.enemyPools.normal,
        ai: {
          interval: isBoss ? 3.85 : isElite ? 4.1 : 4.55,
          hpMul: +(actScaleHp * eliteMul).toFixed(2),
          damageMul: +(actScaleDmg * (isElite ? 1.08 : 1.0)).toFixed(2),
          startEnergy: isBoss ? 6 : isElite ? 5 : 4,
        },
        boss: bossSpec,
      };
    },

    rollCardDraftOptions(run, isEliteOrBoss = false) {
      const allowedDivs = new Set([run.primaryDiv, run.supportDiv, 'neutral']);
      const flagRateBoost = CZ.Storage.hasBlackbox('bb_flagship_rate') ? 0.22 : 0;
      const pool = CZ.PLAYABLE_CARDS.filter((c) => allowedDivs.has(c.division));
      const rares = pool.filter((c) => c.rarity === 'flagship' || c.rarity === 'rare');
      const commons = pool.filter((c) => c.rarity === 'common' || c.rarity === 'starter');

      const out = [];
      const used = new Set();
      for (let i = 0; i < 3; i++) {
        const wantHigh = isEliteOrBoss || Math.random() < 0.35 + flagRateBoost;
        const src = (wantHigh && rares.length ? rares : commons).filter((c) => !used.has(c.id));
        const pick = src.length ? pickRandom(src, 1)[0] : pickRandom(pool.filter((c) => !used.has(c.id)), 1)[0];
        if (pick) {
          used.add(pick.id);
          out.push(pick.id);
        }
      }
      return out;
    },

    rollChipOffers(count = 3) {
      return pickRandom(CZ.CHIPS, count).map((c) => c.id);
    },

    rollRelicOffer(run) {
      const unowned = CZ.RELICS.filter((r) => !run.relics.includes(r.id));
      const pick = pickRandom(unowned.length ? unowned : CZ.RELICS, 1)[0];
      return pick ? pick.id : null;
    },

    completeBattleNode(run, node, outcome) {
      const save = CZ.Storage.get();
      run.hull = Math.max(0, outcome.playerHull);

      if (!outcome.victory || run.hull <= 0) {
        // Expedition Defeat -> Award partial Blackbox Data!
        const earnedBb = Math.round((25 + (run.act - 1) * 35 + run.visitedNodeIds.length * 8) * CZ.getRiskModifiers(run.risk).blackboxBonusMul);
        save.meta.blackbox += earnedBb;
        run.active = false;
        save.run = null;
        CZ.Storage.save();
        return { runEnded: true, victory: false, earnedBlackbox: earnedBb };
      }

      run.currentNodeId = node.id;
      if (!run.visitedNodeIds.includes(node.id)) run.visitedNodeIds.push(node.id);
      run.row = node.row;

      // Post-battle hull recovery (10% field maintenance)
      run.hull = Math.min(run.maxHull, run.hull + Math.round(run.maxHull * 0.1));

      if (node.type === 'boss') {
        if (CZ.Steam) {
          if (run.deck.length <= 7) CZ.Steam.unlockAchievement('ach_slim_deck');
          if (run.act === 1) CZ.Steam.unlockAchievement('ach_act1_clear');
          if (run.act === 2) CZ.Steam.unlockAchievement('ach_act2_clear');
          if (run.act === 3) {
            CZ.Steam.unlockAchievement('ach_act3_clear');
            CZ.Steam.unlockAchievement(`ach_${run.primaryDiv}_win`);
            if (run.risk >= 5) CZ.Steam.unlockAchievement('ach_risk_5');
            if (run.risk >= 10) CZ.Steam.unlockAchievement('ach_risk_10');
            if (run.risk >= 15) CZ.Steam.unlockAchievement('ach_risk_15');
          }
        }

        if (run.act >= 3) {
          // FULL 3-ACT VICTORY!
          const riskMods = CZ.getRiskModifiers(run.risk);
          const earnedBb = Math.round(160 * riskMods.blackboxBonusMul);
          save.meta.blackbox += earnedBb;
          save.meta.runsWon = (save.meta.runsWon || 0) + 1;
          save.meta.highestRiskCleared = Math.max(save.meta.highestRiskCleared || 0, run.risk);
          run.active = false;
          save.run = null;
          CZ.Storage.save();
          return { runEnded: true, victory: true, earnedBlackbox: earnedBb };
        }

        // Advance to Next Act with Boss Bounty Reward!
        const scrapGain = 110;
        run.scrap += scrapGain;
        run.commanderRank = Math.min(4, run.commanderRank + 1);
        run.hull = Math.min(run.maxHull, run.hull + Math.round(run.maxHull * 0.35));
        run.bossShieldPenalty = 0;
        run.pendingReward = {
          source: 'boss',
          scrapGain,
          draftCards: this.rollCardDraftOptions(run, true),
          chipChoices: this.rollChipOffers(3),
          relicId: this.rollRelicOffer(run),
          advanceToAct: run.act + 1,
        };
        CZ.Storage.save();
        return { runEnded: false, pendingReward: run.pendingReward };
      }

      // Standard or Elite Battle Reward
      const isElite = node.type === 'elite';
      const scrapGain = isElite ? 85 : 55;
      run.scrap += scrapGain;
      run.pendingReward = {
        source: node.type,
        scrapGain,
        draftCards: this.rollCardDraftOptions(run, isElite),
        chipChoices: isElite ? this.rollChipOffers(2) : [this.rollChipOffers(1)[0]],
        relicId: isElite ? this.rollRelicOffer(run) : null,
        advanceToAct: null,
      };
      CZ.Storage.save();
      return { runEnded: false, pendingReward: run.pendingReward };
    },

    socketChipToCard(run, cardUid, chipId) {
      const cardInst = run.deck.find((c) => c.uid === cardUid);
      const chip = CZ.CHIP_MAP[chipId];
      if (!cardInst || !chip) return { ok: false, reason: '找不到目标卡牌或芯片' };
      const cardDef = CZ.CARDS[cardInst.cardId];
      if (!chip.compatible.includes(cardDef.type)) {
        return { ok: false, reason: `该芯片仅支持镶嵌于：${chip.compatible.join('/')}` };
      }
      if (chip.minBaseCost && cardDef.cost < chip.minBaseCost) {
        return { ok: false, reason: '1费卡牌无法继续降低费用' };
      }
      if (cardInst.chips.length >= 2) {
        return { ok: false, reason: '该卡牌双芯片槽已满 (2/2)' };
      }
      cardInst.chips.push(chipId);
      if (cardInst.chips.length === 2 && CZ.Steam) {
        CZ.Steam.unlockAchievement('ach_dual_chip');
      }
      if (CZ.audio) CZ.audio.play('chip_install');
      CZ.Storage.save();
      return { ok: true };
    },

    addCardToDeck(run, cardId) {
      if (!CZ.CARDS[cardId] || run.deck.length >= 14) return false;
      const uid = `dr_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}_${cardId}`;
      run.deck.push({ uid, cardId, chips: [] });
      const save = CZ.Storage.get();
      if (!save.meta.discoveredCards.includes(cardId)) save.meta.discoveredCards.push(cardId);
      CZ.Storage.save();
      return true;
    },

    purgeCardFromDeck(run, cardUid) {
      if (run.deck.length <= 6) return { ok: false, reason: '紧凑轮转牌组最少需保留 6 张牌' };
      const idx = run.deck.findIndex((c) => c.uid === cardUid);
      if (idx < 0) return { ok: false, reason: '未找到该卡牌' };
      if (CZ.CARDS[run.deck[idx].cardId]?.rarity === 'champion') {
        return { ok: false, reason: '主角指挥官英雄卡不可销毁' };
      }
      run.deck.splice(idx, 1);
      CZ.Storage.save();
      return { ok: true };
    },
  };
})();
