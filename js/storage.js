(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  const ACTIVE_SLOT_KEY = 'causeway_zero_v2_active_slot';
  const SLOT_PREFIX = 'causeway_zero_v2_slot_';

  function clamp(val, min, max, fallback) {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  }

  function defaultSave() {
    return {
      version: 2,
      updatedAt: Date.now(),
      settings: {
        lang: 'zh-CN',
        sound: true,
        masterVolume: 0.85,
        bgmVolume: 0.65,
        sfxVolume: 0.85,
        battleSpeed: 1,
        slowMoMode: 'slow', // 'slow' (0.2x) | 'pause' (0.0x) | 'off' (1.0x)
        screenShake: true,
        reducedMotion: false,
        autoReplaceBuilding: true,
        unlockAllSandbox: false,
      },
      meta: {
        prologueDone: false,
        blackbox: 80,
        unlockedNodes: [],
        highestRiskCleared: 0,
        runsPlayed: 0,
        runsWon: 0,
        totalTauntPulls: 0,
        skirmishCleared: [],
        discoveredCards: [...(CZ.DEFAULT_DECK || [])],
        achievements: [],
      },
      customDeck: [...(CZ.DEFAULT_DECK || [])],
      run: null,
    };
  }

  function sanitizeDeckList(list) {
    if (!Array.isArray(list)) return [...CZ.DEFAULT_DECK];
    const counts = {};
    const out = [];
    for (const id of list) {
      if (typeof id !== 'string' || !CZ.CARDS[id] || CZ.CARDS[id].enemyOnly || CZ.CARDS[id].token) continue;
      const limit = CZ.CARDS[id].rarity === 'champion' || CZ.CARDS[id].rarity === 'flagship' ? 1 : 2;
      counts[id] = (counts[id] || 0) + 1;
      if (counts[id] <= limit && out.length < 12) out.push(id);
    }
    if (out.length < 8) {
      for (const fallbackId of CZ.DEFAULT_DECK) {
        if (out.length >= 8) break;
        if (!out.includes(fallbackId)) out.push(fallbackId);
      }
    }
    return out;
  }

  function sanitizeSave(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid save payload');
    const base = defaultSave();
    const s = raw.settings || {};
    const validSpeeds = [1, 1.5, 2];
    const validSlowMo = ['slow', 'pause', 'off'];
    const validLang = ['zh-CN', 'en-US'];

    base.updatedAt = Number(raw.updatedAt) || Date.now();
    base.settings = {
      lang: validLang.includes(s.lang) ? s.lang : 'zh-CN',
      sound: typeof s.sound === 'boolean' ? s.sound : true,
      masterVolume: clamp(s.masterVolume, 0, 1, 0.85),
      bgmVolume: clamp(s.bgmVolume, 0, 1, 0.65),
      sfxVolume: clamp(s.sfxVolume, 0, 1, 0.85),
      battleSpeed: validSpeeds.includes(Number(s.battleSpeed)) ? Number(s.battleSpeed) : 1,
      slowMoMode: validSlowMo.includes(s.slowMoMode) ? s.slowMoMode : 'slow',
      screenShake: typeof s.screenShake === 'boolean' ? s.screenShake : true,
      reducedMotion: typeof s.reducedMotion === 'boolean' ? s.reducedMotion : false,
      autoReplaceBuilding: typeof s.autoReplaceBuilding === 'boolean' ? s.autoReplaceBuilding : true,
      unlockAllSandbox: typeof s.unlockAllSandbox === 'boolean' ? s.unlockAllSandbox : false,
    };

    const m = raw.meta || {};
    const validBb = new Set((CZ.BLACKBOX_NODES || []).map((n) => n.id));
    const validAch = new Set((CZ.ACHIEVEMENTS || []).map((a) => a.id));

    base.meta = {
      prologueDone: Boolean(m.prologueDone),
      blackbox: Math.max(0, Math.floor(clamp(m.blackbox, 0, 999999, 80))),
      unlockedNodes: Array.isArray(m.unlockedNodes) ? [...new Set(m.unlockedNodes.filter((id) => validBb.has(id)))] : [],
      highestRiskCleared: Math.floor(clamp(m.highestRiskCleared, 0, 15, 0)),
      runsPlayed: Math.floor(clamp(m.runsPlayed, 0, 999999, 0)),
      runsWon: Math.floor(clamp(m.runsWon, 0, 999999, 0)),
      totalTauntPulls: Math.floor(clamp(m.totalTauntPulls, 0, 9999999, 0)),
      skirmishCleared: Array.isArray(m.skirmishCleared)
        ? [...new Set(m.skirmishCleared.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 20))].sort((a, b) => a - b)
        : [],
      discoveredCards: Array.isArray(m.discoveredCards)
        ? [...new Set([...CZ.DEFAULT_DECK, ...m.discoveredCards.filter((id) => CZ.CARDS[id])])]
        : [...CZ.DEFAULT_DECK],
      achievements: Array.isArray(m.achievements) ? [...new Set(m.achievements.filter((id) => validAch.has(id)))] : [],
    };

    base.customDeck = sanitizeDeckList(raw.customDeck);

    if (raw.run && typeof raw.run === 'object' && raw.run.active && Array.isArray(raw.run.deck) && raw.run.deck.length >= 4) {
      base.run = {
        active: true,
        seed: Number(raw.run.seed) || 1024,
        act: clamp(raw.run.act, 1, 3, 1),
        row: clamp(raw.run.row, 0, 5, 0),
        currentNodeId: raw.run.currentNodeId || null,
        visitedNodeIds: Array.isArray(raw.run.visitedNodeIds) ? raw.run.visitedNodeIds.slice(0, 40) : [],
        map: raw.run.map || null,
        primaryDiv: CZ.DIVISION_MAP[raw.run.primaryDiv] ? raw.run.primaryDiv : 'aegis',
        supportDiv: CZ.DIVISION_MAP[raw.run.supportDiv] ? raw.run.supportDiv : 'veil',
        commanderId: CZ.COMMANDERS[raw.run.commanderId] ? raw.run.commanderId : 'cmd_aegis',
        commanderRank: clamp(raw.run.commanderRank, 1, 4, 1),
        risk: clamp(raw.run.risk, 0, 15, 0),
        hull: clamp(raw.run.hull, 1, 9999, 2600),
        maxHull: clamp(raw.run.maxHull, 500, 9999, 2600),
        scrap: Math.floor(clamp(raw.run.scrap, 0, 99999, 80)),
        spareChips: Array.isArray(raw.run.spareChips) ? raw.run.spareChips.filter((id) => CZ.CHIP_MAP[id]) : [],
        relics: Array.isArray(raw.run.relics) ? [...new Set(raw.run.relics.filter((id) => CZ.RELIC_MAP[id]))] : [],
        bossShieldPenalty: clamp(raw.run.bossShieldPenalty, 0, 5000, 0),
        pendingReward: raw.run.pendingReward || null,
        commsLog: Array.isArray(raw.run.commsLog) ? raw.run.commsLog.slice(-12) : [],
        deck: raw.run.deck
          .filter((item) => item && CZ.CARDS[item.cardId])
          .map((item, i) => ({
            uid: String(item.uid || `u_${i + 1}`),
            cardId: item.cardId,
            chips: Array.isArray(item.chips) ? item.chips.filter((cid) => CZ.CHIP_MAP[cid]).slice(0, 2) : [],
          })),
      };
    } else {
      base.run = null;
    }

    return base;
  }

  // A Steam Auto-Cloud download is already on disk before launch.
  // Keep the newest valid slot; do not replace a newer cloud copy with a default.
  function readSlotRaw(slot) {
    let local = null, disk = null;
    try { local = localStorage.getItem(SLOT_PREFIX + slot); } catch (_) {}
    try { disk = window.czDesktop?.readSlot(slot) || null; } catch (_) {}
    function valid(raw) {
      try {
        const obj = JSON.parse(raw);
        return obj && obj.version === 2 && Number.isFinite(obj.updatedAt) && obj.settings && obj.meta ? obj : null;
      } catch (_) { return null; }
    }
    const a = valid(local), b = valid(disk);
    if (b && (!a || b.updatedAt > a.updatedAt)) {
      try { localStorage.setItem(SLOT_PREFIX + slot, disk); } catch (_) {}
      return disk;
    }
    if (a) {
      if (!b || a.updatedAt > b.updatedAt) {
        try { window.czDesktop?.writeSlot(slot, local); } catch (_) {}
      }
      return local;
    }
    return local;
  }

  let currentSlot = 0;
  let cache = null;

  try {
    const savedSlot = Number(localStorage.getItem(ACTIVE_SLOT_KEY));
    if ([0, 1, 2].includes(savedSlot)) currentSlot = savedSlot;
  } catch (_) {}

  CZ.Storage = {
    getActiveSlot() {
      return currentSlot;
    },

    switchSlot(slotIndex) {
      if (![0, 1, 2].includes(Number(slotIndex))) return this.get();
      currentSlot = Number(slotIndex);
      cache = null;
      try {
        localStorage.setItem(ACTIVE_SLOT_KEY, String(currentSlot));
      } catch (_) {}
      return this.get();
    },

    peekSlotSummary(slotIndex) {
      try {
        const raw = readSlotRaw(slotIndex);
        if (!raw) return { slot: slotIndex, empty: true };
        const parsed = sanitizeSave(JSON.parse(raw));
        return {
          slot: slotIndex,
          empty: false,
          blackbox: parsed.meta.blackbox,
          runsWon: parsed.meta.runsWon,
          achievements: parsed.meta.achievements.length,
          activeRun: parsed.run ? `第${parsed.run.act}幕 · ${CZ.DIVISION_MAP[parsed.run.primaryDiv]?.name || ''}` : null,
          updatedAt: parsed.updatedAt,
        };
      } catch (_) {
        return { slot: slotIndex, empty: true };
      }
    },

    get() {
      if (cache) return cache;
      try {
        const raw = readSlotRaw(currentSlot);
        if (raw) {
          cache = sanitizeSave(JSON.parse(raw));
          if (CZ.Steam?.reconcileAchievements) CZ.Steam.reconcileAchievements(cache.meta.achievements);
          return cache;
        }
      } catch (_) {}
      cache = defaultSave();
      this.save();
      return cache;
    },

    save() {
      if (!cache) cache = defaultSave();
      cache.updatedAt = Date.now();
      const json = JSON.stringify(cache);
      try {
        localStorage.setItem(SLOT_PREFIX + currentSlot, json);
      } catch (_) {}
      if (CZ.Steam) CZ.Steam.syncCloudSave(currentSlot, json);
      return cache;
    },

    resetSlot() {
      cache = defaultSave();
      return this.save();
    },

    hasBlackbox(nodeId) {
      const s = this.get();
      return s.settings.unlockAllSandbox || s.meta.unlockedNodes.includes(nodeId);
    },

    exportSave() {
      const json = JSON.stringify(this.get());
      if (typeof TextEncoder !== 'undefined') {
        const bytes = new TextEncoder().encode(json);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
      }
      return btoa(unescape(encodeURIComponent(json)));
    },

    importSave(encoded) {
      if (typeof encoded !== 'string' || !encoded.trim()) throw new Error('Empty save string');
      let jsonText;
      try {
        const bin = atob(encoded.trim());
        if (typeof TextDecoder !== 'undefined') {
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          jsonText = new TextDecoder().decode(bytes);
        } else {
          jsonText = decodeURIComponent(escape(bin));
        }
      } catch (_) {
        throw new Error('Malformed base64 save code');
      }
      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object' || (!parsed.version && !parsed.settings && !parsed.meta)) {
        throw new Error('Unrecognized save schema');
      }
      cache = sanitizeSave(parsed);
      return this.save();
    },
  };
})();
