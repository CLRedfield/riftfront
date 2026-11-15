(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  const BGM_TRACKS = {
    menu: 'assets/audio/bgm/01_menu_causeway_zero_v1.m4a',
    map: 'assets/audio/bgm/02_briefing_blind_sector.m4a',
    camp: 'assets/audio/bgm/06_camp_shelter.m4a',
    combat: 'assets/audio/bgm/03_combat_standard.m4a',
    overdrive: 'assets/audio/bgm/04_combat_overdrive.m4a',
    boss: 'assets/audio/bgm/05_boss_climax.m4a',
  };

  const SFX_FILES = {
    // Weapon fire & impact samples
    mg_fire: 'assets/audio/sfx/mg_fire.wav',
    mg_hit: 'assets/audio/sfx/mg_hit.wav',
    rail_fire: 'assets/audio/sfx/rail_fire.wav',
    rail_hit: 'assets/audio/sfx/rail_hit.wav',
    mortar_fire: 'assets/audio/sfx/mortar_fire.wav',
    mortar_hit: 'assets/audio/sfx/mortar_hit.wav',
    dart_fire: 'assets/audio/sfx/dart_fire.wav',
    dart_hit: 'assets/audio/sfx/dart_hit.wav',
    flame_fire: 'assets/audio/sfx/flame_loop.wav',
    flame_hit: 'assets/audio/sfx/flame_hit.wav',

    // Custom Suno v6 One-Shot Tactical SFX (零号栈桥_Audio)
    card_snap: 'assets/audio/sfx/sfx01_card_snap.m4a',
    squad_drop: 'assets/audio/sfx/sfx02_squad_drop.m4a',
    holo_decoy: 'assets/audio/sfx/sfx03_holo_decoy.m4a',
    camo_smoke: 'assets/audio/sfx/sfx04_camo_smoke.m4a',
    shield_shatter: 'assets/audio/sfx/sfx05_shield_shatter.m4a',
    outpost_down_sfx: 'assets/audio/sfx/sfx06_outpost_down.m4a',
    overdrive_alert: 'assets/audio/sfx/sfx07_overdrive_alert.m4a',
    operation_clear: 'assets/audio/sfx/sfx08_operation_clear.m4a',
  };

  // Auto onset-crop & clean fade-out window (seconds) for Suno One-Shot samples
  const SFX_TRIM_WINDOWS = {
    card_snap: 0.48,
    squad_drop: 0.95,
    holo_decoy: 1.15,
    camo_smoke: 1.15,
    shield_shatter: 0.95,
    outpost_down_sfx: 1.75,
    overdrive_alert: 1.35,
    operation_clear: 3.4,
  };

  function trimAudioBuffer(ctx, buf, maxSec) {
    if (!buf || !maxSec || typeof ctx.createBuffer !== 'function') return buf;
    const sr = buf.sampleRate || 44100;
    const numCh = buf.numberOfChannels || 1;
    const total = buf.length;
    let onset = 0;
    const threshold = 0.008;

    outer: for (let i = 0; i < total; i += 1) {
      for (let c = 0; c < numCh; c += 1) {
        if (Math.abs(buf.getChannelData(c)[i]) >= threshold) {
          onset = Math.max(0, i - Math.floor(sr * 0.005));
          break outer;
        }
      }
    }

    const outLen = Math.max(1, Math.min(total - onset, Math.floor(sr * maxSec)));
    const fadeSamples = Math.min(Math.floor(sr * 0.14), Math.floor(outLen * 0.35));
    const trimmed = ctx.createBuffer(numCh, outLen, sr);
    for (let c = 0; c < numCh; c += 1) {
      const srcData = buf.getChannelData(c);
      const dstData = trimmed.getChannelData(c);
      for (let i = 0; i < outLen; i += 1) {
        let env = 1;
        if (fadeSamples > 0 && i >= outLen - fadeSamples) {
          const t = (outLen - 1 - i) / fadeSamples;
          env = t * t;
        }
        dstData[i] = srcData[onset + i] * env;
      }
    }
    return trimmed;
  }

  class TacticalAudioMixer {
    constructor() {
      this.ctx = null;
      this.buffers = new Map();
      this.loadingBuffers = false;
      this.currentBgmKey = null;
      this.currentBgmAudio = null;
      this.lastPlayAt = new Map();
    }

    getSettings() {
      return CZ.Storage && CZ.Storage.get
        ? CZ.Storage.get().settings
        : { sound: true, masterVolume: 0.85, bgmVolume: 0.65, sfxVolume: 0.85 };
    }

    ensureContext() {
      if (typeof window === 'undefined') return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!this.ctx) {
        try {
          this.ctx = new AC();
        } catch (_) {
          return null;
        }
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.loadingBuffers) {
        this.loadingBuffers = true;
        this.preloadSfxBuffers();
      }
      return this.ctx;
    }

    preloadSfxBuffers() {
      if (typeof fetch !== 'function' || !this.ctx) return;
      for (const [key, relPath] of Object.entries(SFX_FILES)) {
        fetch(relPath)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
          .then((ab) => this.ctx.decodeAudioData(ab))
          .then((buf) => {
            const maxSec = SFX_TRIM_WINDOWS[key];
            this.buffers.set(key, maxSec ? trimAudioBuffer(this.ctx, buf, maxSec) : buf);
          })
          .catch(() => {});
      }
    }

    playBgm(trackKey) {
      if (typeof Audio === 'undefined') return;
      const s = this.getSettings();
      const src = BGM_TRACKS[trackKey] || BGM_TRACKS.menu;
      if (!s.sound || s.masterVolume <= 0 || s.bgmVolume <= 0) {
        this.stopBgm();
        this.currentBgmKey = trackKey;
        return;
      }
      if (this.currentBgmKey === trackKey && this.currentBgmAudio) {
        this.currentBgmAudio.volume = Math.max(0, Math.min(1, s.masterVolume * s.bgmVolume * 0.65));
        if (this.currentBgmAudio.paused) this.currentBgmAudio.play().catch(() => {});
        return;
      }

      const prev = this.currentBgmAudio;
      if (prev) {
        try {
          prev.pause();
        } catch (_) {}
      }

      this.currentBgmKey = trackKey;
      try {
        const audio = new Audio(src);
        audio.loop = true;
        audio.volume = Math.max(0, Math.min(1, s.masterVolume * s.bgmVolume * 0.65));
        this.currentBgmAudio = audio;
        audio.play().catch(() => {});
      } catch (_) {}
    }

    refreshVolumes() {
      const s = this.getSettings();
      if (!this.currentBgmAudio) {
        if (this.currentBgmKey && s.sound && s.masterVolume > 0 && s.bgmVolume > 0) {
          this.playBgm(this.currentBgmKey);
        }
        return;
      }
      if (!s.sound || s.masterVolume <= 0 || s.bgmVolume <= 0) {
        this.currentBgmAudio.pause();
      } else {
        this.currentBgmAudio.volume = Math.max(0, Math.min(1, s.masterVolume * s.bgmVolume * 0.65));
        if (this.currentBgmAudio.paused) this.currentBgmAudio.play().catch(() => {});
      }
    }

    stopBgm() {
      if (this.currentBgmAudio) {
        try {
          this.currentBgmAudio.pause();
        } catch (_) {}
        this.currentBgmAudio = null;
      }
    }

    playSample(key, gainMul = 1, pitchSpread = 0.06) {
      const s = this.getSettings();
      if (!s.sound || s.masterVolume <= 0 || s.sfxVolume <= 0) return false;
      const ctx = this.ensureContext();
      if (!ctx) return false;
      const buf = this.buffers.get(key);
      if (!buf) return false;

      const now = ctx.currentTime;
      const minGap = key.endsWith('_hit') ? 0.045 : 0.055;
      const prev = this.lastPlayAt.get(key) || 0;
      if (now - prev < minGap) return true;
      this.lastPlayAt.set(key, now);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 1 + (Math.random() * 2 - 1) * pitchSpread;
      const gain = ctx.createGain();
      gain.gain.value = Math.min(1, s.masterVolume * s.sfxVolume * gainMul);
      if (key === 'flame_fire') {
        gain.gain.setValueAtTime(gain.gain.value * 0.7, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      }
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      if (key === 'flame_fire') src.stop(now + 0.36);
      return true;
    }

    play(eventName, detail) {
      const s = this.getSettings();
      if (!s.sound || s.masterVolume <= 0 || s.sfxVolume <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const minGap = 0.035;
      if (now - (this.lastPlayAt.get(eventName) || 0) < minGap) return;
      this.lastPlayAt.set(eventName, now);

      // Route weapon samples first
      if (eventName === 'weapon_fire') {
        const g = detail || 'mg';
        if (this.playSample(`${g}_fire`, g === 'mortar' ? 0.75 : 0.55)) return;
      }
      if (eventName === 'weapon_hit') {
        const g = detail || 'mg';
        if (this.playSample(`${g}_hit`, 0.48)) return;
      }

      const vol = Math.min(0.65, s.masterVolume * s.sfxVolume * 0.42);
      const tone = (freqStart, freqEnd, dur, type = 'triangle', gainPeak = vol, delay = 0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freqStart, now + delay);
        if (freqEnd !== freqStart) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(24, freqEnd), now + delay + dur);
        }
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.linearRampToValueAtTime(gainPeak, now + delay + Math.min(0.014, dur * 0.25));
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + dur + 0.01);
      };

      switch (eventName) {
        case 'ui_click':
          tone(920, 620, 0.045, 'triangle', vol * 0.45);
          break;
        case 'card_select':
          if (!this.playSample('card_snap', 0.68, 0.04)) {
            tone(740, 1180, 0.06, 'sine', vol * 0.55);
          }
          break;
        case 'deploy_unit':
          if (!this.playSample('squad_drop', 0.78, 0.05)) {
            this.playSample('mortar_hit', 0.28, 0.12);
            tone(190, 62, 0.14, 'sine', vol * 0.85);
          }
          break;
        case 'deploy_building':
          if (!this.playSample('squad_drop', 0.85, 0.03)) {
            tone(150, 55, 0.18, 'sawtooth', vol * 0.65);
          }
          tone(780, 1040, 0.08, 'sine', vol * 0.32, 0.08);
          break;
        case 'taunt_ping':
          if (!this.playSample('holo_decoy', 0.78, 0.04)) {
            tone(880, 880, 0.08, 'sine', vol * 0.5);
            tone(1174, 1174, 0.11, 'sine', vol * 0.45, 0.08);
          }
          break;
        case 'stealth':
          if (!this.playSample('camo_smoke', 0.8, 0.04)) {
            tone(980, 260, 0.22, 'sine', vol * 0.55);
          }
          break;
        case 'shield_break':
          if (!this.playSample('shield_shatter', 0.85, 0.05)) {
            this.playSample('rail_hit', 0.42, 0.1);
            tone(1420, 320, 0.16, 'sawtooth', vol * 0.45);
          }
          break;
        case 'outpost_down':
          if (!this.playSample('outpost_down_sfx', 0.95, 0.02)) {
            this.playSample('mortar_hit', 0.9, 0.04);
            tone(120, 34, 0.42, 'sawtooth', vol * 0.95);
          }
          break;
        case 'mulligan':
          this.playSample('card_snap', 0.55, 0.08);
          tone(480, 760, 0.08, 'triangle', vol * 0.4);
          break;
        case 'command_skill':
          if (!this.playSample('overdrive_alert', 0.85, 0.02)) {
            this.playSample('rail_fire', 0.65, 0.04);
            tone(392, 784, 0.22, 'sawtooth', vol * 0.55);
          }
          break;
        case 'phase_shift':
          if (!this.playSample('overdrive_alert', 0.75, 0.04)) {
            tone(440, 660, 0.12, 'triangle', vol * 0.6);
          }
          break;
        case 'chip_install':
          this.playSample('card_snap', 0.72, 0.03);
          tone(660, 990, 0.09, 'sine', vol * 0.5);
          break;
        case 'victory':
          if (!this.playSample('operation_clear', 0.92, 0)) {
            tone(523.25, 523.25, 0.14, 'triangle', vol * 0.7, 0);
            tone(659.25, 659.25, 0.14, 'triangle', vol * 0.7, 0.11);
            tone(783.99, 783.99, 0.16, 'triangle', vol * 0.75, 0.22);
            tone(1046.5, 1046.5, 0.38, 'sine', vol * 0.85, 0.34);
          }
          break;
        case 'defeat':
          tone(392, 349, 0.22, 'sawtooth', vol * 0.6, 0);
          tone(330, 220, 0.42, 'sawtooth', vol * 0.65, 0.2);
          break;
        case 'achievement':
          this.playSample('holo_decoy', 0.55, 0.06);
          tone(784, 1046, 0.12, 'sine', vol * 0.55, 0);
          tone(1046, 1568, 0.24, 'sine', vol * 0.6, 0.1);
          break;
        default:
          tone(620, 480, 0.05, 'triangle', vol * 0.35);
      }
    }
  }

  CZ.audio = new TacticalAudioMixer();
})();
