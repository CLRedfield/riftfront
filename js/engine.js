(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  const VIRTUAL_W = 1280;
  const VIRTUAL_H = 720;

  function dist(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function segRectIntersect(x1, y1, x2, y2, rx, ry, rw, rh) {
    // Liang-Barsky segment-AABB intersection
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const checks = [
      [-dx, x1 - rx],
      [dx, rx + rw - x1],
      [-dy, y1 - ry],
      [dy, ry + rh - y1],
    ];
    for (const [p, q] of checks) {
      if (Math.abs(p) < 1e-8) {
        if (q < 0) return false;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return t0 <= t1;
  }

  class BattleEngine {
    constructor(canvas, levelConfig, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      this.width = VIRTUAL_W;
      this.height = VIRTUAL_H;

      this.config = JSON.parse(JSON.stringify(levelConfig || CZ.LEVELS[0]));
      this.map = CZ.MAPS[this.config.mapId] || CZ.MAPS.act1_dual_span;
      this.lanes = this.map.lanes;
      this.routeCount = this.lanes.length;

      this.options = options;
      this.onEnd = options.onEnd || null;
      this.onEvent = options.onEvent || null;
      this.onHudChange = options.onHudChange || null;
      this.onCardPlayed = options.onCardPlayed || null;

      // Commander, Relics & Risk setup
      this.commanderId = options.commanderId || this.config.commanderId || 'cmd_aegis';
      this.commander = CZ.COMMANDERS[this.commanderId] || CZ.COMMANDERS.cmd_aegis;
      this.commanderRank = clamp(Number(options.commanderRank) || 1, 1, 4);
      this.relics = new Set(Array.isArray(options.relics) ? options.relics : []);
      this.riskMods = CZ.getRiskModifiers(options.risk || 0);

      // Core state
      this.elapsed = 0;
      this.duration = Number(this.config.duration) || 180;
      this.paused = false;
      this.ended = false;
      this.destroyed = false;
      this.victory = false;

      // Energy & Phase
      this.maxEnergy = 10;
      const rawStartEnergy = options.startEnergy ?? this.config.startEnergy;
      const baseStart = Number.isFinite(Number(rawStartEnergy)) ? Number(rawStartEnergy) : 5;
      const bonusStartEnergy = this.relics.has('rel_aux_reactor') ? 2 : 0;
      this.energy = clamp(baseStart + bonusStartEnergy, 0, this.maxEnergy);
      this.phaseIndex = 0; // 0: 1.0x, 1: 2.0x, 2: 3.0x

      // Commander Active Overdrive [Q]
      const cdMul = this.relics.has('rel_overdrive_core') ? 0.7 : 1.0;
      this.commandMaxCd = +(this.commander.skillCooldown * cdMul).toFixed(1);
      this.commandCd = 4.0; // Ready early so player can feel it

      // Mulligan [R]
      const hasFastMulligan = CZ.Storage && CZ.Storage.hasBlackbox && CZ.Storage.hasBlackbox('bb_mulligan_cd');
      this.mulliganMaxCd = hasFastMulligan ? 6.0 : 10.0;
      this.mulliganCd = 0;
      this.mulliganCost = this.relics.has('rel_quick_loader') ? 0 : 1;

      // Building cap
      this.maxPlayerBuildings = this.commanderId === 'cmd_aegis' ? 4 : 3;

      // Tight 8-12 Card Rotation Deck
      this.handLimit = 4;
      this.reloadDuration = this.relics.has('rel_quick_loader') ? 0.45 : 1.0;
      this.reloadTimer = 0;
      this.hand = [];
      this.nextCard = null;
      this.drawPile = [];
      this.discardPile = [];
      this.noShuffle = Boolean(options.noShuffle || this.config.noShuffle);
      this.initPlayerDeck(options.deck || this.config.deck || CZ.DEFAULT_DECK, this.noShuffle);

      // Selection, Drag & Inspector
      this.selectedIndex = null;
      this.pointer = { x: 420, y: 360, inside: false, dragging: false };
      this.inspectedEntityId = null;
      this.inspectedObstacle = null;

      // Entities, Forts, Projectiles, Visuals, Scheduled Actions
      this.nextEntityId = 1;
      this.entities = [];
      this.projectiles = [];
      this.particles = [];
      this.floatingTexts = [];
      this.hazardVisuals = [];
      this.beamVisuals = [];
      this.timedActions = [];
      this.endTimerId = null;
      this.rafId = null;
      this.lastFrameTs = 0;
      this.shakeTime = 0;
      this.shakeMag = 0;

      // Track Chalk Commander death counter
      this.allyGroundDeaths = 0;

      // Track Relic timers
      this.scannerTimer = 5.5;
      this.bioVatTimer = 7.0;

      // Stats
      this.stats = {
        cardsPlayed: 0,
        mulligansUsed: 0,
        commandSkillsUsed: 0,
        outpostsDestroyed: 0,
        tauntPulls: 0,
        damageDealtToCore: 0,
        lastCoreKillerCardId: null,
        lastCoreKillerChips: [],
      };

      this.initFortifications(options);
      this.initEnemyAI();
      this.bindCanvasEvents();
    }

    initPlayerDeck(rawDeck, noShuffle = false) {
      const normalized = (Array.isArray(rawDeck) && rawDeck.length ? rawDeck : CZ.DEFAULT_DECK).map((entry, i) => {
        if (typeof entry === 'string') {
          return { uid: `dk_${i + 1}_${entry}`, cardId: entry, chips: [] };
        }
        return {
          uid: String(entry.uid || `dk_${i + 1}_${entry.cardId}`),
          cardId: CZ.CARDS[entry.cardId] ? entry.cardId : 'aegis_rifle',
          chips: Array.isArray(entry.chips) ? entry.chips.filter((c) => CZ.CHIP_MAP[c]).slice(0, 2) : [],
        };
      });

      this.deckSize = normalized.length;
      const shuffled = [...normalized];
      if (!noShuffle) {
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
      }

      this.drawPile = shuffled;
      while (this.hand.length < this.handLimit && this.drawPile.length > 0) {
        this.hand.push(this.drawPile.shift());
      }
      this.nextCard = this.drawFromPileRaw();
    }

    drawFromPileRaw() {
      if (this.drawPile.length === 0 && this.discardPile.length > 0) {
        // Instant 0s reshuffle!
        this.drawPile = [...this.discardPile];
        this.discardPile = [];
        for (let i = this.drawPile.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [this.drawPile[i], this.drawPile[j]] = [this.drawPile[j], this.drawPile[i]];
        }
      }
      return this.drawPile.length > 0 ? this.drawPile.shift() : null;
    }

    initFortifications(options) {
      const bbArmor = CZ.Storage && CZ.Storage.hasBlackbox && CZ.Storage.hasBlackbox('bb_convoy_armor') ? 250 : 0;
      const baseMaxPlayerCore = Math.round(((this.config.playerCoreHp || 2600) + bbArmor) * this.riskMods.playerCoreMul);
      const currentHull = options.playerHull ? clamp(Math.round(options.playerHull), 150, baseMaxPlayerCore) : baseMaxPlayerCore;
      const maxPlayerCore = options.playerMaxHull ? Math.round(options.playerMaxHull) : baseMaxPlayerCore;

      const enemyCoreHp = Math.round((this.config.enemyCoreHp || 2400) * this.riskMods.enemyHpMul);
      const outpostHp = Math.round((this.config.outpostHp || 1100) * this.riskMods.enemyHpMul);
      const playerOutpostHp = Math.round(this.config.outpostHp || 1100);
      const domeShield = this.relics.has('rel_prism_dome') ? 600 : 0;

      const midY = VIRTUAL_H / 2;
      this.forts = {
        playerCore: this.spawnFort('player', 'core', '工程指挥车', 96, midY, maxPlayerCore, currentHull, domeShield, 32, 92, 265),
        enemyCore: this.spawnFort('enemy', 'core', '桥控主中枢', VIRTUAL_W - 96, midY, enemyCoreHp, enemyCoreHp, options.bossShieldPenalty || 0, 32, Math.round(95 * this.riskMods.enemyDmgMul), 265),
        playerOutposts: [],
        enemyOutposts: [],
      };

      for (let lane = 0; lane < this.routeCount; lane++) {
        const py = this.routePointAtX(lane, 268).y;
        const ey = this.routePointAtX(lane, VIRTUAL_W - 268).y;
        this.forts.playerOutposts.push(
          this.spawnFort('player', 'outpost', `我方${lane + 1}号前哨`, 268, py, playerOutpostHp, playerOutpostHp, domeShield, 24, 68, 245, lane)
        );
        this.forts.enemyOutposts.push(
          this.spawnFort('enemy', 'outpost', `敌方${lane + 1}号前哨`, VIRTUAL_W - 268, ey, outpostHp, outpostHp, 0, 24, Math.round(68 * this.riskMods.enemyDmgMul), 245, lane)
        );
      }
    }

    spawnFort(side, fortType, name, x, y, maxHp, hp, shield, radius, damage, range, lane = 0) {
      const entity = {
        id: this.nextEntityId++,
        side,
        isBuilding: true,
        isFort: true,
        fortType,
        cardId: fortType === 'core' ? 'fort_core' : 'fort_outpost',
        name,
        lane,
        x,
        y,
        radius,
        maxHp,
        hp,
        shield: shield || 0,
        maxShield: Math.max(shield || 0, 300),
        armor: fortType === 'core' ? 6 : 4,
        damage,
        range,
        attackInterval: 0.95,
        attackCooldown: 0.4,
        canTargetAir: true,
        sfxGroup: 'rail',
        alive: true,
        hitFlash: 0,
        turretAngle: side === 'player' ? 0 : Math.PI,
        recoil: 0,
        markedUntil: 0,
        stealthUntil: 0,
        stunnedUntil: 0,
        slowUntil: 0,
        frenzyUntil: 0,
        chips: [],
      };
      this.entities.push(entity);
      return entity;
    }

    initEnemyAI() {
      const ai = this.config.ai || {};
      this.aiDeck = Array.isArray(this.config.enemyDeck) && this.config.enemyDeck.length
        ? [...this.config.enemyDeck]
        : ['aegis_shield', 'aegis_rifle', 'veil_hound', 'aegis_turret'];
      this.aiEnergy = Number(ai.startEnergy) || 4;
      this.aiInterval = (Number(ai.interval) || 4.4) / this.riskMods.aiSpeedMul;
      this.aiTimer = 2.2;
      this.aiCursor = 0;
      this.aiNextCardId = this.aiDeck[0];
      this.bossSpawned = false;
      this.bossEntity = null;
      this.bossSkillTimer = 999;
    }

    // =========================================================================
    // COORDINATES, LANES, OBSTACLES & LINE OF SIGHT
    // =========================================================================
    canvasPointFromClient(clientX, clientY) {
      if (!this.canvas || typeof this.canvas.getBoundingClientRect !== 'function') {
        return { x: 0, y: 0, inside: false };
      }
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return { x: 0, y: 0, inside: false };

      const scale = Math.min(rect.width / this.width, rect.height / this.height);
      const drawW = this.width * scale;
      const drawH = this.height * scale;
      const offsetX = rect.left + (rect.width - drawW) / 2;
      const offsetY = rect.top + (rect.height - drawH) / 2;

      const rawX = (clientX - offsetX) / scale;
      const rawY = (clientY - offsetY) / scale;
      const inside = rawX >= 0 && rawX <= this.width && rawY >= 0 && rawY <= this.height;
      return {
        x: Math.round(clamp(rawX, 0, this.width)),
        y: Math.round(clamp(rawY, 0, this.height)),
        inside,
      };
    }

    routePointAtX(laneIndex, x) {
      const pts = this.lanes[clamp(laneIndex, 0, this.routeCount - 1)];
      if (x <= pts[0].x) return { x, y: pts[0].y };
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (x <= b.x) {
          const t = (x - a.x) / Math.max(1, b.x - a.x);
          return { x, y: a.y + (b.y - a.y) * t };
        }
      }
      return { x, y: pts[pts.length - 1].y };
    }

    closestLaneAt(x, y) {
      let bestLane = 0;
      let bestDist = Infinity;
      for (let i = 0; i < this.routeCount; i++) {
        const pt = this.routePointAtX(i, x);
        const d = Math.abs(y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          bestLane = i;
        }
      }
      return bestLane;
    }

    getFriendlyDeployMaxX(laneIndex) {
      const enemyOutpost = this.forts.enemyOutposts[clamp(laneIndex, 0, this.routeCount - 1)];
      return enemyOutpost && enemyOutpost.alive ? 565 : 825;
    }

    isInsideObstacle(x, y, pad = 0, filterKind = null) {
      for (const obs of this.map.obstacles || []) {
        if (filterKind && obs.kind !== filterKind) continue;
        if (x >= obs.x - pad && x <= obs.x + obs.w + pad && y >= obs.y - pad && y <= obs.y + obs.h + pad) {
          return obs;
        }
      }
      return null;
    }

    isLineBlocked(x1, y1, x2, y2, ignoreLos = false) {
      if (ignoreLos) return false;
      for (const obs of this.map.obstacles || []) {
        if (obs.kind !== 'wall') continue; // Chasms do NOT block gunfire!
        if (segRectIntersect(x1, y1, x2, y2, obs.x, obs.y, obs.w, obs.h)) {
          return true;
        }
      }
      return false;
    }

    findOpenPoint(x, y, radius = 16, side = 'player') {
      const minX = side === 'player' ? 135 : 460;
      const maxX = side === 'player' ? 820 : VIRTUAL_W - 135;
      for (let ring = 0; ring <= 6; ring++) {
        const r = ring * 18;
        const steps = ring === 0 ? 1 : 8;
        for (let s = 0; s < steps; s++) {
          const ang = (s / steps) * Math.PI * 2;
          const px = clamp(x + Math.cos(ang) * r, minX, maxX);
          const py = clamp(y + Math.sin(ang) * r, 95, VIRTUAL_H - 95);
          if (!this.isInsideObstacle(px, py, radius + 4)) {
            const overlapFort = this.entities.some(
              (e) => e.alive && e.isBuilding && dist(px, py, e.x, e.y) < radius + e.radius + 6
            );
            if (!overlapFort) return { x: Math.round(px), y: Math.round(py) };
          }
        }
      }
      return { x: Math.round(clamp(x, minX, maxX)), y: Math.round(clamp(y, 95, VIRTUAL_H - 95)) };
    }

    // =========================================================================
    // HAND, COST, PLACEMENT PREVIEW & LIVE AGGRO PREDICTION
    // =========================================================================
    getEffectiveCost(cardItem) {
      if (!cardItem) return 99;
      const card = CZ.CARDS[cardItem.cardId];
      if (!card) return 99;
      let cost = card.cost;
      const lwCount = (cardItem.chips || []).filter((c) => c === 'chip_lightweight').length;
      if (lwCount > 0) cost = Math.max(1, cost - lwCount);
      return cost;
    }

    selectCard(index) {
      if (this.ended || this.destroyed) return false;
      if (index === null || index === undefined || index < 0 || index >= this.hand.length) {
        this.selectedIndex = null;
        this.notifyHud();
        return false;
      }
      this.selectedIndex = index;
      this.inspectedEntityId = null;
      this.inspectedObstacle = null;
      if (CZ.audio) CZ.audio.play('card_select');
      this.notifyHud();
      return true;
    }

    getPlacementPreview(handIndex, x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: '坐标无效' };
      if (x < 60 || x > VIRTUAL_W - 60 || y < 78 || y > VIRTUAL_H - 78) {
        return { ok: false, reason: '超出栈桥甲板边界' };
      }
      const item = this.hand[handIndex];
      if (!item) return { ok: false, reason: '未选择手牌' };
      const card = CZ.CARDS[item.cardId];
      if (!card) return { ok: false, reason: '未知卡牌' };

      if (card.type === 'spell') {
        return { ok: true, lane: this.closestLaneAt(x, y), maxX: VIRTUAL_W - 60 };
      }

      const lane = this.closestLaneAt(x, y);
      const maxX = this.getFriendlyDeployMaxX(lane);
      if (x < 125 || x > maxX) {
        return { ok: false, reason: '请投放在蓝色虚线左侧（拔除敌方前哨可前推战线）', lane, maxX };
      }

      const canFlyOrPhase = Boolean(
        (card.unit && (card.unit.flying || card.unit.phaseMovement)) ||
        (item.chips || []).includes('chip_phase_drive')
      );
      const hitObs = this.isInsideObstacle(x, y, card.type === 'building' ? 22 : 14);
      if (hitObs && (card.type === 'building' || !canFlyOrPhase)) {
        return { ok: false, reason: `不可直接投送在【${hitObs.label}】上`, lane, maxX };
      }

      const overlapBuilding = this.entities.find(
        (e) => e.alive && e.isBuilding && dist(x, y, e.x, e.y) < (card.type === 'building' ? 42 : 28)
      );
      if (overlapBuilding) {
        return { ok: false, reason: '与现有建筑/前哨位置重叠', lane, maxX };
      }

      const playerBuildings = this.entities.filter((e) => e.alive && e.side === 'player' && e.isBuilding && !e.isFort);
      const autoReplace = CZ.Storage ? CZ.Storage.get().settings.autoReplaceBuilding : true;
      if (card.type === 'building' && playerBuildings.length >= this.maxPlayerBuildings && !autoReplace) {
        return { ok: false, reason: `我方建筑已达上限 (${this.maxPlayerBuildings})`, lane, maxX };
      }

      return {
        ok: true,
        lane,
        maxX,
        willReplaceBuilding: card.type === 'building' && playerBuildings.length >= this.maxPlayerBuildings ? playerBuildings[0] : null,
      };
    }

    /**
     * Computes live Attack Range, Taunt Radius, LOS Wall Shadow, and exact Enemy Pull Tethers
     * for hovering/dragging a card at (x, y) — powering our signature Arknights tactical overlay!
     */
    getAggroPrediction(cardItem, x, y) {
      if (!cardItem) return null;
      const card = CZ.CARDS[cardItem.cardId];
      if (!card) return null;
      const chips = cardItem.chips || [];

      if (card.type === 'spell') {
        const radius = card.spell?.radius || 135;
        const wantEnemy = card.target !== 'friendly';
        const affected = this.entities.filter(
          (e) => e.alive && (wantEnemy ? e.side === 'enemy' : e.side === 'player' && !e.isFort) && dist(x, y, e.x, e.y) <= radius + e.radius
        );
        return { kind: 'spell', radius, affected, tauntRadius: 0, attackRange: 0, pulledEnemies: [], blockedWalls: [] };
      }

      const baseSpec = card.type === 'building' ? card.building : card.unit;
      const hasTauntChip = chips.includes('chip_holo_taunt');
      const attackRange = (baseSpec.range || 0) + (this.relics.has('rel_siege_optics') && (baseSpec.range || 0) > 90 ? 28 : 0);
      const tauntRadius = Math.max(
        baseSpec.tauntRadius || 0,
        hasTauntChip ? 215 : 0,
        card.type === 'building' ? 175 : 0
      );

      // Which live enemies will lock/divert onto this placement?
      const pulledEnemies = [];
      if (tauntRadius > 0) {
        for (const enemy of this.entities) {
          if (!enemy.alive || enemy.side !== 'enemy' || enemy.isBuilding) continue;
          // Siege-only hounds only divert onto buildings OR holo-taunt emitters!
          if (enemy.targetMode === 'buildings' && card.type !== 'building' && !hasTauntChip) continue;
          if (enemy.flying && card.type === 'unit' && !baseSpec.flying && !hasTauntChip) continue;
          const d = dist(x, y, enemy.x, enemy.y);
          if (d <= tauntRadius + enemy.radius) {
            pulledEnemies.push(enemy);
          }
        }
      }

      // Check nearby blast walls that could block this ranged unit/building's direct fire
      const blockedWalls = [];
      if (attackRange > 95 && !baseSpec.ignoreLos) {
        for (const obs of this.map.obstacles || []) {
          if (obs.kind === 'wall' && dist(x, y, obs.x + obs.w / 2, obs.y + obs.h / 2) <= attackRange + 40) {
            blockedWalls.push(obs);
          }
        }
      }

      return {
        kind: card.type,
        attackRange,
        tauntRadius,
        pulledEnemies,
        blockedWalls,
      };
    }

    // =========================================================================
    // PLAYING CARDS, TACTICAL MULLIGAN [R] & COMMANDER SKILL [Q]
    // =========================================================================
    playCardAtIndex(handIndex, x, y) {
      if (this.paused || this.ended || this.destroyed) return false;
      const item = this.hand[handIndex];
      if (!item) return false;
      const cost = this.getEffectiveCost(item);
      if (this.energy + 1e-6 < cost) return false;

      const preview = this.getPlacementPreview(handIndex, x, y);
      if (!preview.ok) return false;

      // Spend energy & cycle card into discard -> start reload timer
      this.energy = Math.max(0, this.energy - cost);
      this.hand.splice(handIndex, 1);
      this.discardPile.push(item);
      if (this.reloadTimer <= 0) this.reloadTimer = this.reloadDuration;
      this.selectedIndex = null;

      if ((item.chips || []).includes('chip_recycle')) {
        this.energy = Math.min(this.maxEnergy, this.energy + 0.8);
        this.addFloatingText(x, y - 26, '+0.8⚡ 回路返还', '#38e8ff');
      }

      if (preview.willReplaceBuilding && preview.willReplaceBuilding.alive) {
        preview.willReplaceBuilding.alive = false;
        preview.willReplaceBuilding.hp = 0;
        this.addFloatingText(preview.willReplaceBuilding.x, preview.willReplaceBuilding.y - 20, '旧建筑回收替换', '#9fb3c8');
      }

      this.playCardEffect('player', item.cardId, preview.lane, x, {
        y,
        chips: item.chips || [],
        uid: item.uid,
      });

      this.stats.cardsPlayed += 1;
      if (typeof this.onCardPlayed === 'function') {
        this.onCardPlayed({ cardId: item.cardId, lane: preview.lane, x, y });
      }
      this.notifyHud();
      return true;
    }

    mulliganCard(handIndex = null) {
      if (this.paused || this.ended || this.destroyed) return false;
      if (this.mulliganCd > 0) return false;
      const idx = handIndex !== null && handIndex !== undefined
        ? handIndex
        : (this.selectedIndex !== null ? this.selectedIndex : 0);
      if (idx < 0 || idx >= this.hand.length) return false;
      if (!this.nextCard) return false;
      if (this.energy + 1e-6 < this.mulliganCost) return false;

      this.energy = Math.max(0, this.energy - this.mulliganCost);
      this.mulliganCd = this.mulliganMaxCd;

      const cycled = this.hand[idx];
      this.drawPile.push(cycled);
      this.hand[idx] = this.nextCard;
      this.nextCard = this.drawFromPileRaw();
      this.selectedIndex = null;
      this.stats.mulligansUsed += 1;

      if (CZ.audio) CZ.audio.play('mulligan');
      this.emitEvent('战术重调', `已将【${CZ.CARDS[cycled.cardId]?.name}】置入牌库底并换入下一张`);
      this.notifyHud();
      return true;
    }

    // Legacy compatibility alias
    archiveCard(index) {
      return this.mulliganCard(index);
    }

    triggerCommanderSkill() {
      if (this.paused || this.ended || this.destroyed) return false;
      if (this.commandCd > 0) return false;

      this.commandCd = this.commandMaxCd;
      this.stats.commandSkillsUsed += 1;
      if (this.relics.has('rel_overdrive_core')) {
        this.energy = Math.min(this.maxEnergy, this.energy + 1);
      }

      const allies = this.entities.filter((e) => e.alive && e.side === 'player');
      const enemies = this.entities.filter((e) => e.alive && e.side === 'enemy' && !e.isFort);

      if (this.commanderId === 'cmd_aegis') {
        for (const a of allies) {
          if (a.isFort) {
            a.hp = Math.min(a.maxHp, a.hp + 160);
            a.shield += 120;
          } else {
            a.shield += 190;
            a.maxShield = Math.max(a.maxShield || 0, a.shield);
          }
        }
        this.addFloatingText(280, 140, '铁幕空投 · 全员护盾+工事修复！', '#ff9d00');
      } else if (this.commanderId === 'cmd_chalk') {
        for (const a of allies) {
          if (!a.isFort) {
            a.hp = Math.min(a.maxHp, a.hp + 200);
            a.frenzyUntil = Math.max(a.frenzyUntil, this.elapsed + 4.0);
          }
        }
        for (let lane = 0; lane < this.routeCount; lane++) {
          const pt = this.routePointAtX(lane, 310);
          this.spawnCardUnits('player', CZ.CARDS.token_spore_hound, lane, 310, { y: pt.y });
        }
        this.addFloatingText(280, 140, '白垩脉冲 · 全员回血狂热+双线孵化！', '#2ee6a6');
      } else if (this.commanderId === 'cmd_helios') {
        this.energy = Math.min(this.maxEnergy, this.energy + 1.8);
        for (const a of allies) {
          if (!a.isFort) {
            a.shield += 180;
            a.maxShield = Math.max(a.maxShield || 0, a.shield);
          }
        }
        this.addFloatingText(280, 140, '日冕折跃 · +1.8⚡能量 + 全员光盾！', '#38e8ff');
      } else if (this.commanderId === 'cmd_veil') {
        for (const e of this.entities) {
          if (e.alive && e.side === 'enemy') e.tauntLockedId = null;
        }
        for (const a of allies) {
          if (!a.isBuilding) a.stealthUntil = Math.max(a.stealthUntil, this.elapsed + 3.5);
        }
        const sortedEnemies = [...enemies].sort((a, b) => a.x - b.x).slice(0, 3);
        for (const target of sortedEnemies) {
          target.markedUntil = Math.max(target.markedUntil, this.elapsed + 6.0);
          this.addFloatingText(target.x, target.y - 22, '+25% 易伤锁定', '#ff3e7f');
        }
        this.addFloatingText(280, 140, '全域盲雾 · 全员隐匿 + 敌前排易伤！', '#c06eff');
      }

      if (CZ.audio) CZ.audio.play('command_skill');
      this.triggerShake(0.22, 4);
      this.notifyHud();
      return true;
    }

    // =========================================================================
    // CARD EXECUTION (UNITS, BUILDINGS & SPELLS WITH DUAL-CHIP MODIFIERS)
    // =========================================================================
    playCardEffect(side, cardId, laneIndex, x, opts = {}) {
      const card = CZ.CARDS[cardId];
      if (!card) return false;
      const y = Number.isFinite(opts.y) ? opts.y : this.routePointAtX(laneIndex, x).y;
      const chips = side === 'player' && Array.isArray(opts.chips) ? opts.chips : [];

      if (card.type === 'unit') {
        this.spawnCardUnits(side, card, laneIndex, x, { ...opts, y, chips });
        if (side === 'player' && CZ.audio) CZ.audio.play('deploy_unit');
      } else if (card.type === 'building') {
        this.spawnCardBuilding(side, card, laneIndex, x, { ...opts, y, chips });
        if (side === 'player' && CZ.audio) CZ.audio.play('deploy_building');
      } else if (card.type === 'spell') {
        this.castSpell(side, card, x, y, chips);
      }
      return true;
    }

    spawnCardUnits(side, card, laneIndex, x, opts = {}) {
      if (!card || !card.unit) return [];
      const u = card.unit;
      const chips = side === 'player' && Array.isArray(opts.chips) ? opts.chips : [];
      const aiHpMul = side === 'enemy' ? (this.config.ai?.hpMul || 1) * this.riskMods.enemyHpMul : 1;
      const aiDmgMul = side === 'enemy' ? (this.config.ai?.damageMul || 1) * this.riskMods.enemyDmgMul : 1;
      const rankMul = side === 'player' && card.rarity === 'champion' ? 1 + (this.commanderRank - 1) * 0.18 : 1;

      let count = opts.singleUnit ? 1 : (u.count || 1);
      let statCloneBoost = 1;
      const cloneChips = chips.filter((c) => c === 'chip_clone_pod').length;
      if (cloneChips > 0) {
        if (card.rarity === 'flagship' || card.rarity === 'champion' || u.isBoss) {
          statCloneBoost = 1 + 0.3 * cloneChips;
        } else {
          count += cloneChips;
        }
      }

      const spawned = [];
      const baseY = Number.isFinite(opts.y) ? opts.y : this.routePointAtX(laneIndex, x).y;

      for (let i = 0; i < count; i++) {
        const offsetAngle = count === 1 ? 0 : (i / count) * Math.PI * 2;
        const spread = count === 1 ? 0 : 18;
        const rawX = clamp(x + Math.cos(offsetAngle) * spread, 95, VIRTUAL_W - 95);
        const rawY = clamp(baseY + Math.sin(offsetAngle) * spread, 88, VIRTUAL_H - 88);

        let maxHp = Math.round(u.hp * aiHpMul * rankMul * statCloneBoost);
        let damage = Math.round((u.damage || 0) * aiDmgMul * rankMul * statCloneBoost);
        let shield = Math.round((u.shield || 0) * aiHpMul * rankMul);
        let speed = u.speed || 58;
        let attackInterval = u.attackInterval || 1.0;
        let range = u.range || 44;
        let tauntRadius = u.tauntRadius || 0;
        let stealthDuration = u.stealthDuration || 0;
        let ambushMultiplier = u.ambushMultiplier || 1.0;
        let phaseMovement = Boolean(u.phaseMovement);
        let applyMark = u.applyMark || 0;
        let bonusVsBuildings = u.bonusVsBuildings || 1.0;
        let lifesteal = 0;
        let regenPerSec = u.regenPerSec || 0;
        let deathBlast = null;

        if (side === 'player') {
          if (this.relics.has('rel_prism_dome')) shield += 65;
          if (this.relics.has('rel_siege_optics') && range > 90) {
            range += 28;
            bonusVsBuildings *= 1.2;
          }
        }

        // Apply Dual-Slot Chips cleanly per instance
        for (const cid of chips) {
          if (cid === 'chip_camo') {
            stealthDuration = Math.max(stealthDuration, 4.5);
            ambushMultiplier = Math.max(ambushMultiplier, 1.35);
          } else if (cid === 'chip_holo_taunt') {
            maxHp = Math.round(maxHp * 1.28);
            tauntRadius = Math.max(tauntRadius, 215);
          } else if (cid === 'chip_prism_coat') {
            shield += count > 1 ? 135 : 240;
          } else if (cid === 'chip_death_blast') {
            deathBlast = { radius: 135, damage: (deathBlast ? deathBlast.damage : 0) + 195 };
          } else if (cid === 'chip_overclock') {
            attackInterval = +(attackInterval / 1.32).toFixed(3);
            speed = Math.round(speed * 1.15);
          } else if (cid === 'chip_laser_painter') {
            applyMark = Math.max(applyMark, 4.5);
          } else if (cid === 'chip_siege_warhead') {
            bonusVsBuildings *= 1.48;
          } else if (cid === 'chip_phase_drive') {
            phaseMovement = true;
            speed = Math.round(speed * 1.25);
          } else if (cid === 'chip_bio_leech') {
            lifesteal += 0.3;
            regenPerSec += 22;
          }
        }

        if (side === 'player' && u.deployAllyShield) {
          for (const ally of this.entities) {
            if (ally.alive && ally.side === 'player' && !ally.isFort && dist(rawX, rawY, ally.x, ally.y) <= 185) {
              ally.shield += u.deployAllyShield;
              ally.maxShield = Math.max(ally.maxShield || 0, ally.shield);
            }
          }
        }

        if (u.deployShockDamage && i === 0) {
          for (const foe of this.entities) {
            if (foe.alive && foe.side !== side && dist(rawX, rawY, foe.x, foe.y) <= (u.deployShockRadius || 120) + foe.radius) {
              this.dealDamage(foe, u.deployShockDamage, null, '#ff9d00');
            }
          }
          this.createBurst(rawX, rawY, '#ff9d00', 18);
          this.triggerShake(0.18, 3.5);
        }

        const entity = {
          id: this.nextEntityId++,
          side,
          cardId: card.id,
          name: card.name,
          division: card.division,
          isBuilding: false,
          isFort: false,
          isBoss: Boolean(u.isBoss),
          token: Boolean(card.token || opts.isToken),
          lane: clamp(laneIndex, 0, this.routeCount - 1),
          waypointIndex: side === 'player' ? 1 : this.lanes[0].length - 2,
          x: rawX,
          y: rawY,
          radius: u.radius || 12,
          maxHp,
          hp: maxHp,
          shield,
          maxShield: Math.max(shield, 100),
          armor: u.armor || 0,
          damage,
          healAmount: u.healAmount || 0,
          healShield: u.healShield || 0,
          role: u.role || 'combat',
          splashRadius: u.splashRadius || 0,
          range,
          attackInterval,
          attackCooldown: 0.2 + Math.random() * 0.15,
          speed,
          flying: Boolean(u.flying),
          canTargetAir: Boolean(u.canTargetAir || u.flying),
          phaseMovement,
          ignoreLos: Boolean(u.ignoreLos),
          targetMode: u.targetMode || 'any',
          targetPriority: u.targetPriority || 'closest',
          tauntRadius,
          tauntLockedId: null,
          stealthUntil: stealthDuration > 0 ? this.elapsed + stealthDuration : 0,
          ambushMultiplier,
          ambushStun: u.ambushStun || 0,
          markedUntil: 0,
          stunnedUntil: 0,
          slowUntil: 0,
          frenzyUntil: 0,
          poisonUntil: 0,
          poisonDps: 0,
          attackPoisonDps: u.poisonDps || 0,
          attackPoisonDur: u.poisonDuration || 0,
          burnDps: u.burnDps || 0,
          burnDur: u.burnDuration || 0,
          slowOnHit: u.slowDuration || 0,
          thornsRatio: u.thornsRatio || 0,
          regenPerSec,
          lifesteal,
          shieldRegen: u.shieldRegen || 0,
          lastDamagedAt: -10,
          chainTargets: u.chainTargets || 1,
          bonusVsShield: u.bonusVsShield || 1,
          bonusVsBuildings,
          applyMark,
          auraHeal: u.auraHeal || 0,
          auraRadius: u.auraRadius || 140,
          auraTimer: 1.0,
          attackGrantShield: u.attackGrantShield || 0,
          attackEnergyGain: u.attackEnergyGain || 0,
          deathSpawn: u.deathSpawn || null,
          deathBlast,
          emergencyCamoUsed: false,
          chassis: u.chassis || 'trooper',
          sfxGroup: card.sfxGroup || 'mg',
          chips: [...chips],
          alive: true,
          hitFlash: 0,
          walkPhase: Math.random() * Math.PI * 2,
          facing: side === 'player' ? 0 : Math.PI,
          attackAnim: 0,
        };

        this.entities.push(entity);
        spawned.push(entity);

        if (tauntRadius > 0) {
          this.applyImmediateTauntPull(entity);
        }
      }

      this.createBurst(x, baseY, CZ.DIVISION_MAP[card.division]?.color || '#38e8ff', 10);
      return spawned;
    }

    spawnCardBuilding(side, card, laneIndex, x, opts = {}) {
      if (!card || !card.building) return null;
      const b = card.building;
      const chips = side === 'player' && Array.isArray(opts.chips) ? opts.chips : [];
      const aiHpMul = side === 'enemy' ? (this.config.ai?.hpMul || 1) * this.riskMods.enemyHpMul : 1;
      const aiDmgMul = side === 'enemy' ? (this.config.ai?.damageMul || 1) * this.riskMods.enemyDmgMul : 1;
      const servoHp = side === 'player' && this.relics.has('rel_turret_servo') ? 1.25 : 1.0;
      const servoDmg = side === 'player' && this.relics.has('rel_turret_servo') ? 1.18 : 1.0;

      let maxHp = Math.round(b.hp * aiHpMul * servoHp);
      let shield = Math.round((b.shield || 0) * aiHpMul);
      if (side === 'player' && this.commanderId === 'cmd_aegis') shield += 140;
      if (side === 'player' && this.relics.has('rel_prism_dome')) shield += 65;

      let damage = Math.round((b.damage || 0) * aiDmgMul * servoDmg);
      let attackInterval = b.attackInterval || 0.9;
      let pulseInterval = b.pulseInterval || 0;
      let spawnInterval = b.spawnInterval || 0;
      let tauntRadius = Math.max(b.tauntRadius || 0, 165);
      let applyMark = 0;
      let bonusVsBuildings = 1.0;
      let deathBlast = null;

      for (const cid of chips) {
        if (cid === 'chip_holo_taunt') {
          maxHp = Math.round(maxHp * 1.28);
          tauntRadius = Math.max(tauntRadius, 245);
        } else if (cid === 'chip_prism_coat') {
          shield += 240;
        } else if (cid === 'chip_death_blast') {
          deathBlast = { radius: 135, damage: (deathBlast ? deathBlast.damage : 0) + 195 };
        } else if (cid === 'chip_overclock') {
          attackInterval = +(attackInterval / 1.32).toFixed(3);
          if (pulseInterval > 0) pulseInterval = +(pulseInterval / 1.32).toFixed(2);
          if (spawnInterval > 0) spawnInterval = +(spawnInterval / 1.22).toFixed(2);
        } else if (cid === 'chip_laser_painter') {
          applyMark = 4.5;
        } else if (cid === 'chip_siege_warhead') {
          bonusVsBuildings *= 1.48;
        }
      }

      const entity = {
        id: this.nextEntityId++,
        side,
        cardId: card.id,
        name: card.name,
        division: card.division,
        isBuilding: true,
        isFort: false,
        lane: clamp(laneIndex, 0, this.routeCount - 1),
        x,
        y: Number.isFinite(opts.y) ? opts.y : this.routePointAtX(laneIndex, x).y,
        radius: b.radius || 20,
        maxHp,
        hp: maxHp,
        shield,
        maxShield: Math.max(shield, 160),
        armor: b.armor || 4,
        damage,
        range: b.range || 0,
        attackInterval,
        attackCooldown: 0.25,
        canTargetAir: Boolean(b.canTargetAir),
        chainTargets: b.chainTargets || 1,
        tauntRadius,
        lifetime: b.lifetime || 34,
        decayRate: (maxHp / (b.lifetime || 34)) * (side === 'player' && this.relics.has('rel_turret_servo') ? 0.5 : 1.0),
        pulseInterval,
        pulseTimer: pulseInterval > 0 ? 1.0 : 0,
        pulseHeal: b.pulseHeal || 0,
        pulseShield: b.pulseShield || 0,
        pulseRadius: b.pulseRadius || 210,
        spawnInterval,
        spawnTimer: spawnInterval > 0 ? 1.6 : 0,
        spawnCardId: b.spawnCardId || null,
        spawnCount: b.spawnCount || 1,
        spawnSingleUnit: Boolean(b.spawnSingleUnit),
        energyInterval: b.energyInterval || 0,
        energyTimer: b.energyInterval || 0,
        energyAmount: b.energyAmount || 0,
        deathSlowRadius: b.deathSlowRadius || 0,
        deathSlowDuration: b.deathSlowDuration || 0,
        deathBlast,
        applyMark,
        bonusVsBuildings,
        turretKind: b.turretKind || 'vulcan',
        sfxGroup: card.sfxGroup || 'mg',
        turretAngle: side === 'player' ? 0 : Math.PI,
        recoil: 0,
        stealthUntil: 0,
        markedUntil: 0,
        stunnedUntil: 0,
        slowUntil: 0,
        frenzyUntil: 0,
        chips: [...chips],
        alive: true,
        hitFlash: 0,
      };

      this.entities.push(entity);
      this.applyImmediateTauntPull(entity);
      if (b.turretKind === 'decoy' && CZ.audio) CZ.audio.play('taunt_ping');
      this.createBurst(entity.x, entity.y, CZ.DIVISION_MAP[card.division]?.color || '#ff9d00', 14);
      return entity;
    }

    applyImmediateTauntPull(sourceEntity) {
      let pulled = 0;
      for (const foe of this.entities) {
        if (!foe.alive || foe.side === sourceEntity.side || foe.isBuilding) continue;
        if (foe.targetMode === 'buildings' && !sourceEntity.isBuilding && !(sourceEntity.chips || []).includes('chip_holo_taunt')) {
          continue;
        }
        if (dist(sourceEntity.x, sourceEntity.y, foe.x, foe.y) <= sourceEntity.tauntRadius + foe.radius) {
          foe.tauntLockedId = sourceEntity.id;
          pulled++;
        }
      }
      if (pulled > 0 && sourceEntity.side === 'player') {
        this.stats.tauntPulls += pulled;
        this.addFloatingText(sourceEntity.x, sourceEntity.y - 28, `! 牵引 ${pulled} 敌军`, '#ffbe3b');
        if (CZ.Storage) {
          const save = CZ.Storage.get();
          save.meta.totalTauntPulls = (save.meta.totalTauntPulls || 0) + pulled;
          if (save.meta.totalTauntPulls >= 25 && CZ.Steam) CZ.Steam.unlockAchievement('ach_decoy_master');
        }
      }
    }

    castSpell(side, card, x, y, chips = []) {
      const sp = card.spell;
      if (!sp) return;
      const dmgMul = side === 'enemy'
        ? (this.config.ai?.damageMul || 1) * this.riskMods.enemyDmgMul
        : (chips.includes('chip_siege_warhead') ? 1.22 : 1.0);
      const bldExtra = chips.includes('chip_siege_warhead') ? 1.48 : 1.0;
      const applyMarkChip = chips.includes('chip_laser_painter') ? 4.5 : 0;

      const executeWave = () => {
        this.hazardVisuals.push({
          x,
          y,
          radius: sp.radius,
          color: sp.color || '#38e8ff',
          expiresAt: this.elapsed + 0.55,
          duration: 0.55,
          kind: 'spell_ring',
        });
        this.createBurst(x, y, sp.color || '#38e8ff', 18);
        if (CZ.audio) {
          if (sp.grantStealth) CZ.audio.play('stealth');
          else CZ.audio.play('weapon_hit', card.sfxGroup || 'rail');
        }

        if (card.id === 'helios_beam') {
          this.beamVisuals.push({
            x1: x, y1: 0, x2: x, y2: y, width: 34, color: '#38e8ff', expiresAt: this.elapsed + 0.45,
          });
          this.triggerShake(0.2, 4);
        }

        for (const e of this.entities) {
          if (!e.alive) continue;
          if (dist(x, y, e.x, e.y) > sp.radius + e.radius) continue;

          if (e.side === side) {
            if (e.isFort) continue;
            if (sp.heal) {
              e.hp = Math.min(e.maxHp, e.hp + sp.heal);
              this.addFloatingText(e.x, e.y - 18, `+${sp.heal}`, '#2ee6a6');
            }
            if (sp.frenzyDuration) {
              e.frenzyUntil = Math.max(e.frenzyUntil, this.elapsed + sp.frenzyDuration);
            }
            if (sp.grantStealth && !e.isBuilding) {
              e.stealthUntil = Math.max(e.stealthUntil, this.elapsed + sp.grantStealth);
            }
          } else {
            if (sp.revealStealth) e.stealthUntil = 0;
            if (sp.stripShield && e.shield > 0) {
              e.shield = 0;
              if (CZ.audio) CZ.audio.play('shield_break');
            } else if (sp.shieldDamage && e.shield > 0) {
              e.shield = Math.max(0, e.shield - sp.shieldDamage);
            }
            const markDur = Math.max(sp.markDuration || 0, applyMarkChip);
            if (markDur > 0) {
              e.markedUntil = Math.max(e.markedUntil, this.elapsed + markDur);
            }
            if (sp.damage) {
              const raw = sp.damage * dmgMul * (e.isBuilding ? (sp.buildingMultiplier || 0.75) * bldExtra : 1.0);
              this.dealDamage(e, Math.round(raw), { side, cardId: card.id, chips }, sp.color);
            }
            if (sp.stun && !e.isFort) {
              e.stunnedUntil = Math.max(e.stunnedUntil, this.elapsed + sp.stun);
            }
            if (sp.slowDuration && !e.isFort) {
              e.slowUntil = Math.max(e.slowUntil, this.elapsed + sp.slowDuration);
            }
            if (sp.knockback && !e.isBuilding && !e.isBoss) {
              const pushDir = side === 'player' ? 1 : -1;
              const nextX = clamp(e.x + pushDir * sp.knockback, 120, VIRTUAL_W - 120);
              if (!this.isInsideObstacle(nextX, e.y, e.radius)) e.x = nextX;
            }
          }
        }

        if (sp.breakEnemyLocks) {
          for (const foe of this.entities) {
            if (foe.alive && foe.side !== side) foe.tauntLockedId = null;
          }
        }
      };

      const waves = sp.waves || 1;
      executeWave();
      for (let w = 1; w < waves; w++) {
        const ox = x + (Math.random() * 44 - 22);
        const oy = y + (Math.random() * 34 - 17);
        this.scheduleAt(this.elapsed + w * (sp.waveInterval || 0.4), () => {
          const savedX = x;
          const savedY = y;
          void savedX;
          void savedY;
          this.castSingleBarrageWave(side, card, ox, oy, dmgMul, bldExtra, applyMarkChip);
        });
      }
    }

    castSingleBarrageWave(side, card, x, y, dmgMul, bldExtra, applyMarkChip) {
      const sp = card.spell;
      this.createBurst(x, y, sp.color || '#ff9d00', 14);
      if (CZ.audio) CZ.audio.play('weapon_hit', 'mortar');
      for (const e of this.entities) {
        if (!e.alive || e.side === side) continue;
        if (dist(x, y, e.x, e.y) <= sp.radius + e.radius) {
          if (applyMarkChip > 0) e.markedUntil = Math.max(e.markedUntil, this.elapsed + applyMarkChip);
          const raw = sp.damage * dmgMul * (e.isBuilding ? (sp.buildingMultiplier || 0.7) * bldExtra : 1.0);
          this.dealDamage(e, Math.round(raw), { side, cardId: card.id, chips: [] }, sp.color);
        }
      }
    }

    // =========================================================================
    // MAIN SIMULATION UPDATE LOOP
    // =========================================================================
    getTimeScale() {
      if (this.paused || this.ended) return 0;
      const settings = CZ.Storage ? CZ.Storage.get().settings : { battleSpeed: 1, slowMoMode: 'slow' };
      const baseSpeed = Number(settings.battleSpeed) || 1;
      if (this.selectedIndex !== null && (this.pointer.inside || this.pointer.dragging)) {
        if (settings.slowMoMode === 'pause') return 0;
        if (settings.slowMoMode === 'slow') return 0.2;
      }
      return baseSpeed;
    }

    scheduleAt(targetElapsed, fn) {
      this.timedActions.push({ at: targetElapsed, fn });
    }

    updateTimedActions() {
      for (let i = this.timedActions.length - 1; i >= 0; i--) {
        if (this.elapsed >= this.timedActions[i].at) {
          const act = this.timedActions.splice(i, 1)[0];
          try {
            act.fn();
          } catch (err) {
            console.error('TimedAction error:', err);
          }
        }
      }
    }

    update(rawDt) {
      if (this.paused || this.ended || this.destroyed) return;
      const dt = clamp(Number(rawDt) || 0, 0, 0.25);
      if (dt <= 0) return;

      this.elapsed += dt;
      if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);

      // Phase Escalation (1x -> 2x -> 3x)
      const newPhase = this.elapsed >= 125 ? 2 : this.elapsed >= 65 ? 1 : 0;
      if (newPhase !== this.phaseIndex) {
        this.phaseIndex = newPhase;
        const labels = ['1.0× 常规推进', '2.0× 能量提速', '3.0× 决战超载'];
        this.emitEvent('战局提速', `已进入 ${labels[newPhase]}阶段`);
        if (CZ.audio) {
          CZ.audio.play('phase_shift');
          if (newPhase === 2 && !this.bossSpawned) CZ.audio.playBgm('overdrive');
        }
      }

      // Energy regeneration
      const phaseRates = [0.88, 1.48, 2.15];
      let regenRate = phaseRates[this.phaseIndex];
      if (this.commanderId === 'cmd_helios') {
        const hasShielded = this.entities.some((e) => e.alive && e.side === 'player' && !e.isFort && e.shield > 0);
        if (hasShielded) regenRate *= 1.12;
      }
      this.energy = Math.min(this.maxEnergy, this.energy + regenRate * dt);

      // Cooldowns & Tight Card Reload
      if (this.commandCd > 0) this.commandCd = Math.max(0, this.commandCd - dt);
      if (this.mulliganCd > 0) this.mulliganCd = Math.max(0, this.mulliganCd - dt);

      if (this.hand.length < this.handLimit && this.nextCard) {
        this.reloadTimer -= dt;
        if (this.reloadTimer <= 0) {
          this.hand.push(this.nextCard);
          this.nextCard = this.drawFromPileRaw();
          this.reloadTimer = this.hand.length < this.handLimit && this.nextCard ? this.reloadDuration : 0;
          this.notifyHud();
        }
      }

      // Relics periodic effects
      if (this.relics.has('rel_veil_scanner')) {
        this.scannerTimer -= dt;
        if (this.scannerTimer <= 0) {
          this.scannerTimer = 9.0;
          const topEnemy = this.entities
            .filter((e) => e.alive && e.side === 'enemy' && !e.isFort)
            .sort((a, b) => b.hp - a.hp)[0];
          if (topEnemy) {
            topEnemy.markedUntil = Math.max(topEnemy.markedUntil, this.elapsed + 5.0);
            topEnemy.stealthUntil = 0;
            this.addFloatingText(topEnemy.x, topEnemy.y - 22, '雷达锁定 +25%易伤', '#ff3e7f');
          }
        }
      }
      if (this.relics.has('rel_bio_vat')) {
        this.bioVatTimer -= dt;
        if (this.bioVatTimer <= 0) {
          this.bioVatTimer = 11.0;
          const lane = Math.floor(Math.random() * this.routeCount);
          const pt = this.routePointAtX(lane, 295);
          this.spawnCardUnits('player', CZ.CARDS.token_spore_hound, lane, 295, { y: pt.y, isToken: true });
        }
      }

      this.updateTimedActions();
      this.updateEnemyAI(dt);
      this.updateBossLogic(dt);
      this.updateEntities(dt);
      this.updateProjectiles(dt);
      this.updateVisuals(dt);
      this.checkBattleEnd();
    }

    updateEnemyAI(dt) {
      const phaseRates = [0.78, 1.25, 1.75];
      this.aiEnergy = Math.min(10, this.aiEnergy + phaseRates[this.phaseIndex] * this.riskMods.aiSpeedMul * dt);
      this.aiTimer -= dt;
      if (this.aiTimer > 0) return;

      const cardId = this.aiNextCardId || this.aiDeck[this.aiCursor % this.aiDeck.length];
      const card = CZ.CARDS[cardId];
      if (!card) {
        this.aiCursor++;
        this.aiNextCardId = this.aiDeck[this.aiCursor % this.aiDeck.length];
        return;
      }
      if (this.aiEnergy < card.cost) {
        this.aiTimer = 0.6;
        return;
      }

      this.aiEnergy -= card.cost;
      this.aiTimer = this.aiInterval * (0.88 + Math.random() * 0.24);
      this.aiCursor++;
      this.aiNextCardId = this.aiDeck[this.aiCursor % this.aiDeck.length];

      // Pick tactical lane: defend threatened lane or push weaker player outpost
      let lane = Math.floor(Math.random() * this.routeCount);
      const playerPush = this.entities.find((e) => e.alive && e.side === 'player' && !e.isBuilding && e.x > 680);
      if (playerPush) lane = playerPush.lane;

      if (card.type === 'spell') {
        const targets = card.target === 'friendly'
          ? this.entities.filter((e) => e.alive && e.side === 'enemy' && !e.isFort)
          : this.entities.filter((e) => e.alive && e.side === 'player' && !e.isFort);
        const anchor = targets[0] || this.forts.playerOutposts.find((o) => o.alive) || this.forts.playerCore;
        this.playCardEffect('enemy', cardId, lane, anchor.x, { y: anchor.y });
      } else if (card.type === 'building') {
        const enemyBuildings = this.entities.filter((e) => e.alive && e.side === 'enemy' && e.isBuilding && !e.isFort);
        if (enemyBuildings.length >= 3) {
          enemyBuildings[0].alive = false;
        }
        const bx = 860 + Math.random() * 110;
        const by = this.routePointAtX(lane, bx).y + (Math.random() > 0.5 ? 36 : -36);
        const open = this.findOpenPoint(bx, by, 22, 'enemy');
        this.playCardEffect('enemy', cardId, lane, open.x, { y: open.y });
      } else {
        const ux = 960 + Math.random() * 90;
        const uy = this.routePointAtX(lane, ux).y + (Math.random() * 34 - 17);
        const open = this.findOpenPoint(ux, uy, 14, 'enemy');
        this.playCardEffect('enemy', cardId, lane, open.x, { y: open.y });
      }
    }

    updateBossLogic(dt) {
      const bossCfg = this.config.boss;
      if (!bossCfg) return;

      if (!this.bossSpawned) {
        const enemyHurt = this.forts.enemyCore.hp < this.forts.enemyCore.maxHp * 0.92 ||
          this.forts.enemyOutposts.some((o) => !o.alive);
        if (this.elapsed >= (bossCfg.spawnAt || 55) || enemyHurt) {
          this.bossSpawned = true;
          const bossCard = CZ.CARDS[bossCfg.cardId];
          if (bossCard) {
            const lane = 0;
            const pt = this.routePointAtX(lane, VIRTUAL_W - 185);
            const arr = this.spawnCardUnits('enemy', bossCard, lane, VIRTUAL_W - 185, { y: pt.y });
            this.bossEntity = arr[0] || null;
            this.bossSkillTimer = 7.5;
            this.emitEvent('守桥强敌进场', `【${bossCard.name}】已驶入栈桥主航道`);
            if (CZ.audio) {
              CZ.audio.play('phase_shift');
              CZ.audio.playBgm('boss');
            }
          }
        }
        return;
      }

      if (!this.bossEntity || !this.bossEntity.alive) return;
      this.bossSkillTimer -= dt;
      if (this.bossSkillTimer > 0) return;

      this.bossSkillTimer = bossCfg.interval || 13;
      const b = this.bossEntity;
      const kind = bossCfg.powerKind || 'wrecker';

      if (kind === 'wrecker') {
        // Telegraph 1.6s ahead on nearest player cluster
        const target = this.entities.find((e) => e.alive && e.side === 'player' && !e.isFort) || this.forts.playerOutposts.find((o) => o.alive) || this.forts.playerCore;
        const tx = clamp(target.x, 180, 980);
        const ty = target.y;
        this.hazardVisuals.push({ x: tx, y: ty, radius: 115, color: '#ff6a00', expiresAt: this.elapsed + 1.6, duration: 1.6, kind: 'telegraph' });
        this.emitEvent('强敌动作预警', '喀戎正在举起拆桥重锤，即将砸击前排并放出爆破犬');
        this.scheduleAt(this.elapsed + 1.6, () => {
          if (!b.alive || this.ended) return;
          this.createBurst(tx, ty, '#ff6a00', 22);
          this.triggerShake(0.24, 5);
          if (CZ.audio) CZ.audio.play('weapon_hit', 'mortar');
          for (const e of this.entities) {
            if (e.alive && e.side === 'player' && dist(tx, ty, e.x, e.y) <= 115 + e.radius) {
              this.dealDamage(e, Math.round(165 * this.riskMods.enemyDmgMul), b, '#ff6a00');
              if (!e.isFort) e.stunnedUntil = Math.max(e.stunnedUntil, this.elapsed + 1.1);
            }
          }
          this.spawnCardUnits('enemy', CZ.CARDS.veil_hound, b.lane, clamp(b.x - 45, 500, 1100), { y: b.y, singleUnit: true, isToken: true });
        });
      } else if (kind === 'siren') {
        this.hazardVisuals.push({ x: b.x, y: b.y, radius: 190, color: '#2ee6a6', expiresAt: this.elapsed + 1.5, duration: 1.5, kind: 'telegraph' });
        this.emitEvent('强敌动作预警', '塞壬正在释放盲雾干扰，周围敌军将获得光学迷彩与护盾');
        this.scheduleAt(this.elapsed + 1.5, () => {
          if (!b.alive || this.ended) return;
          for (const e of this.entities) {
            if (e.alive && e.side === 'enemy' && !e.isFort && dist(b.x, b.y, e.x, e.y) <= 210) {
              e.shield += 160;
              if (!e.isBoss && !e.isBuilding) e.stealthUntil = Math.max(e.stealthUntil, this.elapsed + 3.5);
            }
          }
          this.spawnCardUnits('enemy', CZ.CARDS.helios_drones, (b.lane + 1) % this.routeCount, clamp(b.x - 30, 560, 1120), { y: b.y, singleUnit: true, isToken: true });
        });
      } else {
        // ZERO-OMEGA orbital sweep + phase hound
        const target = this.entities.find((e) => e.alive && e.side === 'player' && !e.isFort) || this.forts.playerCore;
        const tx = target.x;
        const ty = target.y;
        this.hazardVisuals.push({ x: tx, y: ty, radius: 125, color: '#ff3b5c', expiresAt: this.elapsed + 1.7, duration: 1.7, kind: 'telegraph' });
        this.emitEvent('轨道打击预警', '欧米伽已锁定目标坐标，1.7 秒后落下轨道离子束');
        this.scheduleAt(this.elapsed + 1.7, () => {
          if (!b.alive || this.ended) return;
          this.beamVisuals.push({ x1: tx, y1: 0, x2: tx, y2: ty, width: 38, color: '#ff3b5c', expiresAt: this.elapsed + 0.5 });
          this.createBurst(tx, ty, '#ff3b5c', 24);
          this.triggerShake(0.26, 5.5);
          if (CZ.audio) CZ.audio.play('weapon_hit', 'rail');
          for (const e of this.entities) {
            if (e.alive && e.side === 'player' && dist(tx, ty, e.x, e.y) <= 125 + e.radius) {
              this.dealDamage(e, Math.round(e.isFort ? 135 : 225 * this.riskMods.enemyDmgMul), b, '#ff3b5c');
            }
          }
          b.shield += 260;
          this.spawnCardUnits('enemy', CZ.CARDS.veil_phaser, b.lane, clamp(b.x - 50, 560, 1120), { y: b.y, singleUnit: true, isToken: true });
        });
      }
    }

    // =========================================================================
    // ENTITY AI, TARGETING, STEALTH, MOVEMENT & COMBAT
    // =========================================================================
    isEntityStealthed(e) {
      if (!e || e.stealthUntil <= this.elapsed) return false;
      // Proximity reveal if within 62px of an opposing unit or tower
      const revealed = this.entities.some(
        (other) => other.alive && other.side !== e.side && dist(e.x, e.y, other.x, other.y) <= 62 + e.radius + other.radius
      );
      return !revealed;
    }

    canAttackTarget(attacker, target) {
      if (!target || !target.alive || target.side === attacker.side) return false;
      if (target.flying && !attacker.canTargetAir) return false;
      if (attacker.targetMode === 'buildings' && !target.isBuilding && !(target.chips || []).includes('chip_holo_taunt')) {
        return false;
      }
      if (this.isEntityStealthed(target) && dist(attacker.x, attacker.y, target.x, target.y) > 64 + attacker.radius + target.radius) {
        return false;
      }
      if (attacker.range > 85 && !attacker.ignoreLos && this.isLineBlocked(attacker.x, attacker.y, target.x, target.y, false)) {
        return false;
      }
      return true;
    }

    acquireTarget(e) {
      // Healer logic
      if (e.role === 'healer') {
        let bestAlly = null;
        let bestRatio = 1.0;
        for (const ally of this.entities) {
          if (!ally.alive || ally.side !== e.side || ally.id === e.id || ally.isFort || ally.isBuilding) continue;
          const d = dist(e.x, e.y, ally.x, ally.y);
          if (d <= e.range + 80 && ally.hp < ally.maxHp) {
            const ratio = ally.hp / ally.maxHp;
            if (ratio < bestRatio) {
              bestRatio = ratio;
              bestAlly = ally;
            }
          }
        }
        return bestAlly;
      }

      // 1. Honor explicit Taunt Lock if valid & within chase range
      if (e.tauntLockedId) {
        const locked = this.entities.find((o) => o.id === e.tauntLockedId);
        if (locked && this.canAttackTarget(e, locked) && dist(e.x, e.y, locked.x, locked.y) <= Math.max(e.range + 90, 275)) {
          return locked;
        }
        e.tauntLockedId = null;
      }

      // 2. Scan nearby active Taunt emitters first!
      let bestTaunt = null;
      let bestTauntDist = Infinity;
      for (const cand of this.entities) {
        if (!this.canAttackTarget(e, cand)) continue;
        if ((cand.tauntRadius || 0) <= 0) continue;
        const d = dist(e.x, e.y, cand.x, cand.y);
        if (d <= cand.tauntRadius + e.radius && d < bestTauntDist) {
          bestTauntDist = d;
          bestTaunt = cand;
        }
      }
      if (bestTaunt) {
        if (e.side === 'enemy' && bestTaunt.side === 'player' && e.lastTauntId !== bestTaunt.id) {
          e.lastTauntId = bestTaunt.id;
          this.stats.tauntPulls += 1;
        }
        return bestTaunt;
      }

      // 3. Standard acquisition within vision/aggro range
      const vision = e.isBuilding ? e.range : Math.max(e.range + 75, e.targetMode === 'buildings' ? 420 : 230);
      let best = null;
      let bestScore = Infinity;

      for (const cand of this.entities) {
        if (!this.canAttackTarget(e, cand)) continue;
        const d = dist(e.x, e.y, cand.x, cand.y);
        if (d > vision + cand.radius && !cand.isFort) continue;
        if (cand.isFort && d > Math.max(vision, 260) + cand.radius && e.targetMode !== 'buildings') continue;

        let score = d;
        if (e.targetPriority === 'ranged' && !cand.isBuilding && (cand.range || 0) > 120) {
          score -= 115;
        }
        if (cand.isBuilding && !cand.isFort) {
          score -= 32; // Turrets/decoys naturally draw forward attention
        }
        if (score < bestScore) {
          bestScore = score;
          best = cand;
        }
      }
      return best;
    }

    updateEntities(dt) {
      for (const e of this.entities) {
        if (!e.alive) continue;

        if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt * 5);
        if (e.recoil > 0) e.recoil = Math.max(0, e.recoil - dt * 4);
        if (e.attackAnim > 0) e.attackAnim = Math.max(0, e.attackAnim - dt * 4);

        // Building lifetime decay & periodic pulses/spawns
        if (e.isBuilding && !e.isFort) {
          e.hp -= (e.decayRate || 18) * dt;
          if (e.hp <= 0) {
            this.killEntity(e, null);
            continue;
          }

          if (e.pulseInterval > 0) {
            e.pulseTimer -= dt;
            if (e.pulseTimer <= 0) {
              e.pulseTimer = e.pulseInterval;
              this.triggerBuildingPulse(e);
            }
          }
          if (e.spawnInterval > 0 && e.spawnCardId) {
            e.spawnTimer -= dt;
            if (e.spawnTimer <= 0) {
              e.spawnTimer = e.spawnInterval;
              const spCard = CZ.CARDS[e.spawnCardId];
              if (spCard) {
                const sx = clamp(e.x + (e.side === 'player' ? 28 : -28), 120, VIRTUAL_W - 120);
                for (let k = 0; k < (e.spawnCount || 1); k++) {
                  this.spawnCardUnits(e.side, spCard, e.lane, sx, {
                    y: e.y + (k - 0.5) * 14,
                    singleUnit: e.spawnSingleUnit || spCard.token,
                    isToken: true,
                  });
                }
              }
            }
          }
          if (e.energyInterval > 0 && e.side === 'player') {
            e.energyTimer -= dt;
            if (e.energyTimer <= 0) {
              e.energyTimer = e.energyInterval;
              this.energy = Math.min(this.maxEnergy, this.energy + e.energyAmount);
              this.addFloatingText(e.x, e.y - 24, `+${e.energyAmount}⚡`, '#38e8ff');
            }
          }
        }

        // Poison / Regen / Shield Recharge / Aura Heal
        if (e.poisonUntil > this.elapsed && e.poisonDps > 0) {
          this.dealDamage(e, e.poisonDps * dt, null, '#2ee6a6', true);
          if (!e.alive) continue;
        }
        if (e.regenPerSec > 0 && e.hp < e.maxHp) {
          e.hp = Math.min(e.maxHp, e.hp + e.regenPerSec * dt);
        }
        if (e.shieldRegen > 0 && this.elapsed - e.lastDamagedAt >= 3.2 && e.shield < e.maxShield) {
          e.shield = Math.min(e.maxShield, e.shield + e.shieldRegen * dt);
        }
        if (e.auraHeal > 0) {
          e.auraTimer -= dt;
          if (e.auraTimer <= 0) {
            e.auraTimer = 1.0;
            for (const ally of this.entities) {
              if (ally.alive && ally.side === e.side && !ally.isFort && dist(e.x, e.y, ally.x, ally.y) <= e.auraRadius) {
                ally.hp = Math.min(ally.maxHp, ally.hp + e.auraHeal);
              }
            }
          }
        }

        // Stun check
        if (e.stunnedUntil > this.elapsed) continue;

        const speedMul = (e.frenzyUntil > this.elapsed ? 1.32 : 1.0) * (e.slowUntil > this.elapsed ? 0.65 : 1.0);
        const camoSpeedMul = e.side === 'player' && this.commanderId === 'cmd_veil' && e.stealthUntil > this.elapsed ? 1.2 : 1.0;
        e.attackCooldown = Math.max(0, e.attackCooldown - dt * speedMul);

        const target = this.acquireTarget(e);
        if (target) {
          const d = dist(e.x, e.y, target.x, target.y);
          const angle = Math.atan2(target.y - e.y, target.x - e.x);
          e.facing = angle;
          if (e.isBuilding) e.turretAngle = angle;

          if (d <= e.range + e.radius + target.radius) {
            if (e.attackCooldown <= 0 && (e.damage > 0 || e.healAmount > 0)) {
              this.performAttack(e, target);
              e.attackCooldown = e.attackInterval;
            }
          } else if (!e.isBuilding) {
            this.moveEntityToward(e, target.x, target.y, dt, speedMul * camoSpeedMul);
          }
        } else if (!e.isBuilding) {
          this.advanceEntity(e, dt, speedMul * camoSpeedMul);
        }
      }

      // Soft separation for non-building units
      const mobile = this.entities.filter((e) => e.alive && !e.isBuilding);
      for (let i = 0; i < mobile.length; i++) {
        for (let j = i + 1; j < mobile.length; j++) {
          const a = mobile[i];
          const b = mobile[j];
          if (a.flying !== b.flying) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 0.01;
          const minD = (a.radius + b.radius) * 0.78;
          if (d < minD) {
            const push = (minD - d) * 0.25;
            const nx = dx / d;
            const ny = dy / d;
            if (!this.isInsideObstacle(a.x - nx * push, a.y - ny * push, a.radius * 0.6)) {
              a.x = clamp(a.x - nx * push, 85, VIRTUAL_W - 85);
              a.y = clamp(a.y - ny * push, 80, VIRTUAL_H - 80);
            }
            if (!this.isInsideObstacle(b.x + nx * push, b.y + ny * push, b.radius * 0.6)) {
              b.x = clamp(b.x + nx * push, 85, VIRTUAL_W - 85);
              b.y = clamp(b.y + ny * push, 80, VIRTUAL_H - 80);
            }
          }
        }
      }
    }

    advanceEntity(entity, dt, speedMul = 1) {
      const pts = this.lanes[clamp(entity.lane || 0, 0, this.routeCount - 1)];
      if (entity.side === 'player') {
        while (entity.waypointIndex < pts.length - 1 && entity.x >= pts[entity.waypointIndex].x - 18) {
          entity.waypointIndex++;
        }
        const wp = entity.x >= pts[pts.length - 1].x - 20
          ? { x: this.forts.enemyCore.x, y: this.forts.enemyCore.y }
          : pts[clamp(entity.waypointIndex, 0, pts.length - 1)];
        this.moveEntityToward(entity, wp.x, wp.y, dt, speedMul);
      } else {
        while (entity.waypointIndex > 0 && entity.x <= pts[entity.waypointIndex].x + 18) {
          entity.waypointIndex--;
        }
        const wp = entity.x <= pts[0].x + 20
          ? { x: this.forts.playerCore.x, y: this.forts.playerCore.y }
          : pts[clamp(entity.waypointIndex, 0, pts.length - 1)];
        this.moveEntityToward(entity, wp.x, wp.y, dt, speedMul);
      }
    }

    moveEntityToward(e, tx, ty, dt, speedMul = 1) {
      const dx = tx - e.x;
      const dy = ty - e.y;
      const d = Math.hypot(dx, dy);
      if (d < 1) return;

      const step = (e.speed || 56) * speedMul * dt;
      e.facing = Math.atan2(dy, dx);
      e.walkPhase = (e.walkPhase || 0) + dt * 9 * speedMul;

      const nx = e.x + (dx / d) * step;
      const ny = e.y + (dy / d) * step;

      if (e.flying || e.phaseMovement || !this.isInsideObstacle(nx, ny, e.radius * 0.75)) {
        e.x = clamp(nx, 85, VIRTUAL_W - 85);
        e.y = clamp(ny, 80, VIRTUAL_H - 80);
        return;
      }

      // Smooth obstacle slide around blast walls / chasms
      const obs = this.isInsideObstacle(nx, ny, e.radius * 0.75);
      const obsCenterY = obs.y + obs.h / 2;
      const slideDirY = e.y < obsCenterY ? -1 : 1;
      const altY = clamp(e.y + slideDirY * step * 1.15, 80, VIRTUAL_H - 80);
      if (!this.isInsideObstacle(e.x, altY, e.radius * 0.7)) {
        e.y = altY;
      } else {
        e.x = clamp(e.x + (dx >= 0 ? 1 : -1) * step * 0.5, 85, VIRTUAL_W - 85);
      }
    }

    triggerBuildingPulse(b) {
      this.hazardVisuals.push({
        x: b.x,
        y: b.y,
        radius: b.pulseRadius,
        color: b.pulseHeal > 0 ? '#2ee6a6' : '#38e8ff',
        expiresAt: this.elapsed + 0.45,
        duration: 0.45,
        kind: 'spell_ring',
      });
      for (const ally of this.entities) {
        if (!ally.alive || ally.side !== b.side || ally.isFort) continue;
        if (dist(b.x, b.y, ally.x, ally.y) <= b.pulseRadius + ally.radius) {
          if (b.pulseHeal > 0 && !ally.isBuilding) {
            ally.hp = Math.min(ally.maxHp, ally.hp + b.pulseHeal);
          }
          if (b.pulseShield > 0) {
            ally.shield = Math.min((ally.maxShield || 400) + 180, ally.shield + b.pulseShield);
          }
        }
      }
    }

    performAttack(attacker, target) {
      attacker.recoil = 1.0;
      attacker.attackAnim = 1.0;

      // Healing ray
      if (attacker.role === 'healer') {
        target.hp = Math.min(target.maxHp, target.hp + attacker.healAmount);
        if (attacker.healShield > 0) target.shield += attacker.healShield;
        this.beamVisuals.push({
          x1: attacker.x, y1: attacker.y, x2: target.x, y2: target.y,
          width: 4, color: '#2ee6a6', expiresAt: this.elapsed + 0.2,
        });
        return;
      }

      // Ambush stealth break check
      let dmg = attacker.damage;
      const wasStealthed = attacker.stealthUntil > this.elapsed;
      if (wasStealthed) {
        attacker.stealthUntil = 0;
        let mul = Math.max(1.0, attacker.ambushMultiplier || 1.0);
        if (attacker.side === 'player' && this.commanderId === 'cmd_veil') mul = Math.max(mul, 1.45);
        dmg = Math.round(dmg * mul);
        if (mul > 1.05) this.addFloatingText(target.x, target.y - 22, '破隐暴击!', '#c06eff');
        if (attacker.ambushStun > 0 && !target.isFort) {
          target.stunnedUntil = Math.max(target.stunnedUntil, this.elapsed + attacker.ambushStun);
        }
      }

      // Support on-attack triggers (Photon Harmonist)
      if (attacker.attackGrantShield > 0) {
        const frontAlly = this.entities
          .filter((a) => a.alive && a.side === attacker.side && !a.isFort && a.id !== attacker.id && dist(attacker.x, attacker.y, a.x, a.y) <= 210)
          .sort((a, b) => (attacker.side === 'player' ? b.x - a.x : a.x - b.x))[0];
        if (frontAlly) frontAlly.shield += attacker.attackGrantShield;
      }
      if (attacker.attackEnergyGain > 0 && attacker.side === 'player') {
        this.energy = Math.min(this.maxEnergy, this.energy + attacker.attackEnergyGain);
      }

      if (CZ.audio && attacker.side === 'player') {
        CZ.audio.play('weapon_fire', attacker.sfxGroup || 'mg');
      }

      // Chain-refracting laser attack (Prism Tower / Refract / Archon / Siren)
      if ((attacker.chainTargets || 1) > 1) {
        this.executeChainLaser(attacker, target, dmg);
        return;
      }

      // Melee or instant close-range splash (Flamer)
      if (attacker.range <= 115) {
        this.resolveHit(attacker, target, dmg);
      } else {
        // Spawn crisp fast ballistic projectile
        this.projectiles.push({
          x: attacker.x,
          y: attacker.y - (attacker.flying ? 12 : 4),
          tx: target.x,
          ty: target.y,
          targetId: target.id,
          attacker,
          damage: dmg,
          speed: attacker.sfxGroup === 'mortar' ? 420 : 720,
          arc: attacker.sfxGroup === 'mortar',
          color: CZ.DIVISION_MAP[attacker.division]?.color || (attacker.side === 'player' ? '#38e8ff' : '#ff5252'),
        });
      }
    }

    executeChainLaser(attacker, firstTarget, baseDmg) {
      const hitSet = new Set([firstTarget.id]);
      let prevX = attacker.x;
      let prevY = attacker.y;
      let cur = firstTarget;
      let curDmg = baseDmg;

      for (let hop = 0; hop < attacker.chainTargets && cur; hop++) {
        this.beamVisuals.push({
          x1: prevX, y1: prevY, x2: cur.x, y2: cur.y,
          width: hop === 0 ? 5 : 3.5,
          color: attacker.side === 'player' ? '#38e8ff' : '#ff3b5c',
          expiresAt: this.elapsed + 0.22,
        });
        this.resolveHit(attacker, cur, Math.round(curDmg));
        prevX = cur.x;
        prevY = cur.y;
        curDmg *= 0.78;

        cur = this.entities
          .filter((e) => e.alive && e.side !== attacker.side && !hitSet.has(e.id) && (attacker.canTargetAir || !e.flying) && dist(prevX, prevY, e.x, e.y) <= 165)
          .sort((a, b) => dist(prevX, prevY, a.x, a.y) - dist(prevX, prevY, b.x, b.y))[0];
        if (cur) hitSet.add(cur.id);
      }
    }

    updateProjectiles(dt) {
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        const target = this.entities.find((e) => e.id === p.targetId && e.alive);
        if (target) {
          p.tx = target.x;
          p.ty = target.y;
        }
        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        const d = Math.hypot(dx, dy);
        const step = p.speed * dt;
        if (d <= step + 8) {
          this.projectiles.splice(i, 1);
          if (target && target.alive) {
            this.resolveHit(p.attacker, target, p.damage);
          } else if (p.attacker && p.attacker.splashRadius > 0) {
            this.applySplashDamage(p.attacker, p.tx, p.ty, p.damage, null);
          }
        } else {
          p.x += (dx / d) * step;
          p.y += (dy / d) * step;
        }
      }
    }

    resolveHit(attacker, target, baseDamage) {
      if (!target || !target.alive) return;
      let dmg = baseDamage;
      if (target.isBuilding && attacker && attacker.bonusVsBuildings) {
        dmg = Math.round(dmg * attacker.bonusVsBuildings);
      }
      if (target.shield > 0 && attacker && attacker.bonusVsShield > 1) {
        dmg = Math.round(dmg * attacker.bonusVsShield);
      }

      if (attacker) {
        if (attacker.applyMark > 0) {
          target.markedUntil = Math.max(target.markedUntil, this.elapsed + attacker.applyMark);
          target.stealthUntil = 0;
        }
        if (attacker.attackPoisonDps > 0 && !target.isFort) {
          target.poisonDps = Math.max(target.poisonDps, attacker.attackPoisonDps);
          target.poisonUntil = Math.max(target.poisonUntil, this.elapsed + attacker.attackPoisonDur);
        }
        if (attacker.burnDps > 0 && !target.isFort) {
          target.poisonDps = Math.max(target.poisonDps, attacker.burnDps);
          target.poisonUntil = Math.max(target.poisonUntil, this.elapsed + attacker.burnDur);
        }
        if (attacker.slowOnHit > 0 && !target.isFort) {
          target.slowUntil = Math.max(target.slowUntil, this.elapsed + attacker.slowOnHit);
        }
      }

      const dealt = this.dealDamage(target, dmg, attacker);

      if (attacker && attacker.alive && attacker.lifesteal > 0 && dealt > 0) {
        attacker.hp = Math.min(attacker.maxHp, attacker.hp + dealt * attacker.lifesteal);
      }
      if (target.thornsRatio > 0 && attacker && attacker.alive && !attacker.isBuilding && dist(attacker.x, attacker.y, target.x, target.y) <= 130) {
        this.dealDamage(attacker, Math.max(6, Math.round(dmg * target.thornsRatio)), target, '#2ee6a6', true);
      }

      if (attacker && attacker.splashRadius > 0) {
        this.applySplashDamage(attacker, target.x, target.y, Math.round(dmg * 0.68), target.id);
      }
    }

    applySplashDamage(attacker, cx, cy, splashDmg, excludeId) {
      this.createBurst(cx, cy, CZ.DIVISION_MAP[attacker.division]?.color || '#ff9d00', 8);
      for (const other of this.entities) {
        if (!other.alive || other.side === attacker.side || other.id === excludeId) continue;
        if (other.flying && !attacker.canTargetAir) continue;
        if (dist(cx, cy, other.x, other.y) <= attacker.splashRadius + other.radius) {
          this.dealDamage(other, splashDmg, attacker);
        }
      }
    }

    dealDamage(target, rawAmount, source = null, particleColor = null, isPeriodic = false) {
      if (!target || !target.alive || rawAmount <= 0) return 0;

      let amount = rawAmount;
      // +25% Vulnerability Laser Mark!
      if (target.markedUntil > this.elapsed) {
        amount *= 1.25;
      }

      target.lastDamagedAt = this.elapsed;
      if (!isPeriodic) target.hitFlash = 1.0;

      // Shield absorption first
      if (target.shield > 0) {
        const absorbed = Math.min(target.shield, amount);
        target.shield -= absorbed;
        amount -= absorbed;
        if (target.shield <= 0 && !isPeriodic && CZ.audio) {
          CZ.audio.play('shield_break');
        }
      }

      if (amount > 0) {
        if (!isPeriodic && target.armor > 0) {
          amount = Math.max(amount * 0.35, amount - target.armor);
        }
        target.hp -= amount;
        if (target === this.forts.enemyCore) {
          this.stats.damageDealtToCore += amount;
          if (source) {
            this.stats.lastCoreKillerCardId = source.cardId || null;
            this.stats.lastCoreKillerChips = source.chips || [];
          }
        }
      }

      // Emergency Camo Relic
      if (
        target.side === 'player' &&
        !target.isBuilding &&
        !target.token &&
        !target.emergencyCamoUsed &&
        this.relics.has('rel_emergency_camo') &&
        target.hp > 0 &&
        target.hp / target.maxHp < 0.35
      ) {
        target.emergencyCamoUsed = true;
        target.stealthUntil = Math.max(target.stealthUntil, this.elapsed + 2.8);
        target.hp = Math.min(target.maxHp, target.hp + 90);
        this.addFloatingText(target.x, target.y - 20, '紧急迷彩触发!', '#c06eff');
      }

      if (!isPeriodic && particleColor) {
        this.createBurst(target.x, target.y, particleColor, 6);
      }

      if (target.hp <= 0) {
        target.hp = 0;
        this.killEntity(target, source);
      }
      return amount;
    }

    killEntity(entity, killer) {
      if (!entity.alive) return;
      entity.alive = false;
      entity.hp = 0;

      this.createBurst(entity.x, entity.y, entity.side === 'player' ? '#38e8ff' : '#ff6a00', entity.isBuilding ? 20 : 9);

      // Deathrattle Spawns (Chalk Colossus / Shiso)
      if (entity.deathSpawn && entity.deathSpawn.cardId) {
        const spCard = CZ.CARDS[entity.deathSpawn.cardId];
        if (spCard) {
          for (let i = 0; i < (entity.deathSpawn.count || 1); i++) {
            this.spawnCardUnits(entity.side, spCard, entity.lane, entity.x + (i - 0.5) * 18, {
              y: entity.y + (i - 0.5) * 14,
              singleUnit: Boolean(entity.deathSpawn.singleUnit || spCard.token),
              isToken: true,
            });
          }
        }
      }

      // Chalk Commander Passive: Every 4 allied non-token ground unit deaths spawns a Bionic Hound
      if (entity.side === 'player' && !entity.isBuilding && !entity.token && !entity.flying && this.commanderId === 'cmd_chalk') {
        this.allyGroundDeaths += 1;
        if (this.allyGroundDeaths % 4 === 0) {
          this.spawnCardUnits('player', CZ.CARDS.token_spore_hound, entity.lane, clamp(entity.x - 16, 150, 820), {
            y: entity.y,
            isToken: true,
          });
          this.addFloatingText(entity.x, entity.y - 18, '孢子增殖!', '#2ee6a6');
        }
      }

      // Holo-Decoy death slow
      if (entity.deathSlowRadius > 0) {
        for (const foe of this.entities) {
          if (foe.alive && foe.side !== entity.side && !foe.isFort && dist(entity.x, entity.y, foe.x, foe.y) <= entity.deathSlowRadius) {
            foe.slowUntil = Math.max(foe.slowUntil, this.elapsed + entity.deathSlowDuration);
          }
        }
      }

      // Martyr Siege Charge Chip (`chip_death_blast`)
      if (entity.deathBlast) {
        this.createBurst(entity.x, entity.y, '#ff5252', 20);
        if (CZ.audio) CZ.audio.play('weapon_hit', 'mortar');
        for (const foe of this.entities) {
          if (foe.alive && foe.side !== entity.side && dist(entity.x, entity.y, foe.x, foe.y) <= entity.deathBlast.radius + foe.radius) {
            this.dealDamage(foe, entity.deathBlast.damage, entity, '#ff5252');
          }
        }
      }

      // Enemy Outpost Destroyed -> Advance Deployment Line + Drop +2 Energy!
      if (entity.isFort && entity.fortType === 'outpost' && entity.side === 'enemy') {
        this.stats.outpostsDestroyed += 1;
        const energyDrop = this.relics.has('rel_breach_bounty') ? 3.5 : 2.0;
        this.energy = Math.min(this.maxEnergy, this.energy + energyDrop);
        if (this.relics.has('rel_breach_bounty')) {
          for (const ally of this.entities) {
            if (ally.alive && ally.side === 'player' && !ally.isFort) ally.hp = Math.min(ally.maxHp, ally.hp + 180);
          }
        }
        this.addFloatingText(entity.x, entity.y - 32, `+${energyDrop}⚡ 前哨击破 · 部署线前推`, '#ffbe3b');
        this.emitEvent('敌方前哨击破', `已拔除${entity.name}，回复 +${energyDrop} 能量，该路部署线已前推`);
        if (CZ.audio) CZ.audio.play('outpost_down');
        this.triggerShake(0.32, 6.5);

        if (this.forts.enemyOutposts.every((o) => !o.alive) && CZ.Steam) {
          CZ.Steam.unlockAchievement('ach_outpost_breaker');
        }
      }

      // Core destroyed -> Instant Battle End
      if (entity.isFort && entity.fortType === 'core') {
        this.triggerShake(0.45, 9);
        this.finishBattle(entity.side === 'enemy', entity.side === 'enemy' ? '摧毁敌方桥控主中枢' : '我方工程指挥车损毁', killer);
      }
    }

    // =========================================================================
    // VISUAL PARTICLES, FLOATING TEXT, INSPECTOR & BATTLE COMPLETION
    // =========================================================================
    createBurst(x, y, color = '#ffffff', count = 12) {
      const reduced = CZ.Storage && CZ.Storage.get ? CZ.Storage.get().settings.reducedMotion : false;
      const actual = reduced ? Math.min(3, count) : count;
      for (let i = 0; i < actual; i++) {
        if (this.particles.length >= 300) this.particles.shift();
        const ang = Math.random() * Math.PI * 2;
        const spd = 35 + Math.random() * 125;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          life: 0.28 + Math.random() * 0.28,
          maxLife: 0.56,
          size: 2 + Math.random() * 3.5,
          color,
        });
      }
    }

    addFloatingText(x, y, text, color = '#ffffff') {
      if (this.floatingTexts.length >= 24) this.floatingTexts.shift();
      this.floatingTexts.push({ x, y, text, color, life: 1.35, maxLife: 1.35 });
    }

    triggerShake(duration = 0.2, mag = 4) {
      const s = CZ.Storage && CZ.Storage.get ? CZ.Storage.get().settings : { screenShake: true, reducedMotion: false };
      if (!s.screenShake || s.reducedMotion) return;
      this.shakeTime = Math.max(this.shakeTime, duration);
      this.shakeMag = Math.max(this.shakeMag, mag);
    }

    updateVisuals(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }
      for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
        const ft = this.floatingTexts[i];
        ft.y -= 24 * dt;
        ft.life -= dt;
        if (ft.life <= 0) this.floatingTexts.splice(i, 1);
      }
      this.hazardVisuals = this.hazardVisuals.filter((h) => h.expiresAt > this.elapsed);
      this.beamVisuals = this.beamVisuals.filter((b) => b.expiresAt > this.elapsed);
    }

    inspectAt(x, y) {
      let best = null;
      let bestD = 38;
      for (const e of this.entities) {
        if (!e.alive) continue;
        const d = dist(x, y, e.x, e.y);
        if (d <= e.radius + 18 && d < bestD) {
          bestD = d;
          best = e;
        }
      }
      if (best) {
        this.inspectedEntityId = best.id;
        this.inspectedObstacle = null;
        this.notifyHud();
        return best;
      }
      const obs = this.isInsideObstacle(x, y, 4);
      this.inspectedEntityId = null;
      this.inspectedObstacle = obs || null;
      this.notifyHud();
      return obs;
    }

    getInspectedInfo() {
      if (this.inspectedEntityId) {
        const e = this.entities.find((o) => o.id === this.inspectedEntityId && o.alive);
        if (!e) {
          this.inspectedEntityId = null;
          return null;
        }
        const statuses = [];
        if (e.stealthUntil > this.elapsed) statuses.push(`光学迷彩 ${(e.stealthUntil - this.elapsed).toFixed(1)}s`);
        if (e.markedUntil > this.elapsed) statuses.push(`+25%易伤信标 ${(e.markedUntil - this.elapsed).toFixed(1)}s`);
        if (e.stunnedUntil > this.elapsed) statuses.push(`瘫痪眩晕 ${(e.stunnedUntil - this.elapsed).toFixed(1)}s`);
        if (e.frenzyUntil > this.elapsed) statuses.push(`狂热加速`);
        if (e.poisonUntil > this.elapsed) statuses.push(`腐蚀/灼烧`);
        if (e.tauntRadius > 0) statuses.push(`仇恨牵引 ${e.tauntRadius}`);

        let targetRule = '常规：优先最近陆面目标';
        if (e.role === 'healer') targetRule = '医疗：优先锁定受伤友军';
        else if (e.targetMode === 'buildings') targetRule = '攻城专精：仅锁定敌方建筑与核心（会被诱饵牵引）';
        else if (e.targetPriority === 'ranged') targetRule = '猎杀后排：优先切入敌方远程与辅助';
        else if (e.canTargetAir) targetRule = '防空火控：同时锁定空中与地面目标';

        return {
          kind: 'entity',
          entity: e,
          card: CZ.CARDS[e.cardId] || null,
          statuses,
          targetRule,
          bossNextSkill: e.isBoss && this.bossSkillTimer < 90 ? this.bossSkillTimer.toFixed(1) : null,
        };
      }
      if (this.inspectedObstacle) {
        return { kind: 'obstacle', obstacle: this.inspectedObstacle };
      }
      return null;
    }

    checkBattleEnd() {
      if (this.ended) return;
      if (!this.forts.enemyCore.alive) {
        this.finishBattle(true, '摧毁敌方桥控主中枢');
        return;
      }
      if (!this.forts.playerCore.alive) {
        this.finishBattle(false, '我方工程指挥车损毁');
        return;
      }
      if (this.elapsed >= this.duration) {
        // Tiebreaker: require strictly more outpost kills OR strictly higher core HP ratio (> +5% margin)
        // Doing nothing results in equal outposts & equal core ratios -> defeat!
        const pOut = this.forts.playerOutposts.filter((o) => o.alive).length;
        const eOut = this.forts.enemyOutposts.filter((o) => o.alive).length;
        const pRatio = this.forts.playerCore.hp / this.forts.playerCore.maxHp;
        const eRatio = this.forts.enemyCore.hp / this.forts.enemyCore.maxHp;
        const winByOutposts = pOut > eOut;
        const winByCore = pOut === eOut && pRatio > eRatio + 0.02 && eRatio < 0.995;
        const won = winByOutposts || winByCore;
        this.finishBattle(won, won ? '行动时限结束 · 我方推进占优通过' : '行动时限耗尽 · 未能打通当前桥段');
      }
    }

    finishBattle(victory, reason) {
      if (this.ended || this.destroyed) return;
      this.ended = true;
      this.victory = Boolean(victory);
      this.selectedIndex = null;

      if (CZ.audio) {
        CZ.audio.play(this.victory ? 'victory' : 'defeat');
      }

      if (this.victory && CZ.Steam) {
        CZ.Steam.unlockAchievement('ach_first_blood');
        if (this.phaseIndex === 2) CZ.Steam.unlockAchievement('ach_overdrive_win');
        if (this.config.boss && this.forts.playerCore.hp >= this.forts.playerCore.maxHp) {
          CZ.Steam.unlockAchievement('ach_flawless_core');
        }
        if (
          this.stats.lastCoreKillerCardId === 'veil_hound' &&
          (this.stats.lastCoreKillerChips || []).includes('chip_camo')
        ) {
          CZ.Steam.unlockAchievement('ach_ghost_hound');
        }
      }

      const payload = {
        victory: this.victory,
        reason,
        elapsed: this.elapsed,
        playerHull: Math.max(0, Math.round(this.forts.playerCore.hp)),
        playerMaxHull: this.forts.playerCore.maxHp,
        coreRatio: this.forts.playerCore.hp / this.forts.playerCore.maxHp,
        enemyCoreRatio: this.forts.enemyCore.hp / this.forts.enemyCore.maxHp,
        stats: { ...this.stats },
      };

      this.endTimerId = setTimeout(() => {
        this.endTimerId = null;
        if (!this.destroyed && typeof this.onEnd === 'function') {
          this.onEnd(payload);
        }
      }, 450);
    }

    emitEvent(title, text) {
      if (typeof this.onEvent === 'function') {
        this.onEvent({ title, text, elapsed: this.elapsed });
      }
    }

    notifyHud() {
      if (typeof this.onHudChange === 'function') {
        this.onHudChange();
      }
    }

    // =========================================================================
    // CANVAS POINTER INTERACTION & ANIMATION LOOP
    // =========================================================================
    bindCanvasEvents() {
      if (!this.canvas || typeof this.canvas.addEventListener !== 'function') return;

      this._onPointerMove = (ev) => {
        const pt = this.canvasPointFromClient(ev.clientX, ev.clientY);
        this.pointer.x = pt.x;
        this.pointer.y = pt.y;
        this.pointer.inside = pt.inside;
      };

      this._onPointerDown = (ev) => {
        if (ev.button !== undefined && ev.button !== 0) return;
        const pt = this.canvasPointFromClient(ev.clientX, ev.clientY);
        this.pointer.x = pt.x;
        this.pointer.y = pt.y;
        this.pointer.inside = pt.inside;
        if (!pt.inside) return;

        if (this.selectedIndex !== null) {
          const played = this.playCardAtIndex(this.selectedIndex, pt.x, pt.y);
          if (!played) {
            const prev = this.getPlacementPreview(this.selectedIndex, pt.x, pt.y);
            this.addFloatingText(pt.x, pt.y - 16, prev.reason || '能量不足', '#ff5252');
          }
        } else {
          this.inspectAt(pt.x, pt.y);
        }
      };

      this._onContextMenu = (ev) => {
        if (ev && ev.preventDefault) ev.preventDefault();
        if (this.selectedIndex !== null) {
          this.selectCard(null);
        }
      };

      this.canvas.addEventListener('pointermove', this._onPointerMove);
      this.canvas.addEventListener('pointerdown', this._onPointerDown);
      this.canvas.addEventListener('contextmenu', this._onContextMenu);
    }

    start() {
      if (this.destroyed) return;
      this.lastFrameTs = performance.now();
      const loop = (now) => {
        if (this.destroyed) return;
        const rawSec = Math.min(0.08, Math.max(0, (now - this.lastFrameTs) / 1000));
        this.lastFrameTs = now;
        const scale = this.getTimeScale();
        if (scale > 0) {
          this.update(rawSec * scale);
        }
        if (typeof this.render === 'function' && this.ctx) {
          this.render();
        }
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      if (this.endTimerId !== null) {
        clearTimeout(this.endTimerId);
        this.endTimerId = null;
      }
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.canvas && typeof this.canvas.removeEventListener === 'function') {
        if (this._onPointerMove) this.canvas.removeEventListener('pointermove', this._onPointerMove);
        if (this._onPointerDown) this.canvas.removeEventListener('pointerdown', this._onPointerDown);
        if (this._onContextMenu) this.canvas.removeEventListener('contextmenu', this._onContextMenu);
      }
      this.selectedIndex = null;
    }
  }

  CZ.BattleEngine = BattleEngine;
})();
