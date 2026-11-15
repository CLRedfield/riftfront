const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function runtime(seed = 42) {
  let rng = seed >>> 0;
  const math = Object.create(Math);
  math.random = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const store = new Map();
  const timers = new Map();
  const errors = [];
  const events = [];
  let timerId = 0;

  const ctx = vm.createContext({
    console: {
      log() {},
      debug() {},
      warn() {},
      error(...args) {
        errors.push(args.join(' '));
      },
    },
    Math: math,
    performance: { now: () => 0 },
    setTimeout: (fn) => {
      const id = ++timerId;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    localStorage: {
      getItem: (k) => store.get(k) || null,
      setItem: (k, v) => store.set(k, String(v)),
    },
    btoa: (txt) => Buffer.from(txt, 'binary').toString('base64'),
    atob: (txt) => Buffer.from(txt, 'base64').toString('binary'),
    TextEncoder,
    TextDecoder,
    document: {
      addEventListener() {},
      getElementById: () => null,
      fullscreenElement: null,
    },
    Image: class {
      constructor() {
        this.complete = false;
        this.naturalWidth = 0;
      }
    },
  });
  ctx.window = ctx;

  const load = (file) => {
    const code = fs.readFileSync(path.join(root, 'js', file), 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  };

  ['i18n.js', 'data.js', 'steam_bridge.js', 'storage.js', 'engine.js', 'renderer.js', 'expedition.js'].forEach(load);
  ctx.CZ.audio = { play() {}, playBgm() {}, stopBgm() {}, refreshVolumes() {} };

  const CZ = ctx.CZ;
  const create = (level = 0, opts = {}) => {
    const listeners = new Map();
    const canvas = {
      getContext: () => null,
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name) => listeners.delete(name),
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 640, height: 400 }),
    };
    const cfg = typeof level === 'object' ? level : CZ.LEVELS[level];
    const battle = new CZ.BattleEngine(canvas, cfg, {
      deck: (cfg && cfg.deck) || CZ.DEFAULT_DECK,
      onEvent: (e) => events.push(e),
      ...opts,
    });
    return { battle, listeners };
  };

  const flush = () => {
    for (const [id, fn] of [...timers]) {
      timers.delete(id);
      fn();
    }
  };

  return { CZ, RF: CZ, create, errors, events, timers, ctx, flush, root };
}

function playBotStep(b, CZ) {
  if (b.commandCd <= 0) b.triggerCommanderSkill();
  const enemies = b.entities.filter((e) => e.alive && e.side === 'enemy');
  const allies = b.entities.filter((e) => e.alive && e.side === 'player' && !e.isFort);

  for (let i = 0; i < b.hand.length; i++) {
    const item = b.hand[i];
    const card = CZ.CARDS[item.cardId];
    if (!card || b.getEffectiveCost(item) > b.energy) continue;

    if (card.type === 'spell') {
      const pool = card.target === 'friendly' ? allies : enemies;
      const anchor = pool[0] || b.forts.enemyOutposts.find((o) => o.alive) || b.forts.enemyCore;
      if (anchor && b.playCardAtIndex(i, anchor.x, anchor.y)) return;
    } else {
      const threat = enemies.find((e) => e.x < 520);
      const lane = threat ? threat.lane : 0;
      for (const x of [520, 440, 360, 210]) {
        for (const dy of [0, -28, 28]) {
          const y = b.routePointAtX(lane, x).y + dy;
          if (b.getPlacementPreview(i, x, y).ok && b.playCardAtIndex(i, x, y)) return;
        }
      }
    }
  }
}

module.exports = { runtime, playBotStep };
