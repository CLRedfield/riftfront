(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  CZ.notifyToast = function (title, body = '') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'cz-toast';
    el.innerHTML = `<div style="font-weight:800">${esc(title)}</div>${body ? `<div style="font-size:11.5px;color:#b4c7dc;margin-top:2px">${esc(body)}</div>` : ''}`;
    root.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3400);
  };

  function renderCardHtml(cardItem, opts = {}) {
    const cardId = typeof cardItem === 'string' ? cardItem : cardItem.cardId;
    const chips = typeof cardItem === 'object' && Array.isArray(cardItem.chips) ? cardItem.chips : [];
    const card = CZ.CARDS[cardId];
    if (!card) return '';

    const div = CZ.DIVISION_MAP[card.division] || { color: '#38e8ff', name: '通用工程' };
    const lwCount = chips.filter((c) => c === 'chip_lightweight').length;
    const effCost = Math.max(1, card.cost - lwCount);
    const isEn = CZ.getLang() === 'en-US';
    const displayName = isEn && card.enName ? card.enName : card.name;
    const displayDesc = isEn && card.enSummary ? card.enSummary : card.summary;

    const chipHtml = chips
      .map((cid) => {
        const ch = CZ.CHIP_MAP[cid];
        return ch
          ? `<span class="cz-chip-pill" style="--chip-color:${ch.color}" title="${esc(ch.name)}: ${esc(ch.desc)}">${esc(ch.badge)}</span>`
          : '';
      })
      .join('');

    const tagsHtml = (card.tags || [])
      .slice(0, 2)
      .map((t) => `<span class="cz-card-tag">${esc(t)}</span>`)
      .join('');

    const extraClass = [
      opts.selected ? 'selected' : '',
      opts.unaffordable ? 'unaffordable' : '',
      opts.tutorialPulse ? 'cz-tutorial-pulse' : '',
      opts.className || '',
    ]
      .filter(Boolean)
      .join(' ');

    const dataAttrs = opts.dataAttrs || '';

    return `
      <div class="cz-card ${extraClass}" style="--div-color:${div.color}" ${dataAttrs}>
        <div class="cz-card-art-wrap">
          <div class="cz-card-cost" style="${effCost < card.cost ? 'border-color:#2ee6a6;color:#2ee6a6' : ''}">${effCost}</div>
          ${opts.hotkey ? `<div class="cz-card-hotkey">${esc(opts.hotkey)}</div>` : ''}
          <img src="${esc(card.art)}" alt="${esc(displayName)}" draggable="false">
          ${chipHtml ? `<div class="cz-card-chips">${chipHtml}</div>` : ''}
        </div>
        <div class="cz-card-body">
          <div class="cz-card-name" title="${esc(displayName)}">${esc(displayName)}</div>
          <div class="cz-card-tags">${tagsHtml}</div>
          <div class="cz-card-desc">${esc(displayDesc)}</div>
        </div>
      </div>
    `;
  }

  class CausewayZeroApp {
    constructor() {
      this.screenEl = document.getElementById('screen');
      this.modalEl = document.getElementById('modal-root');
      this.routeObserver?.disconnect();
      this.view = 'menu';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      this.battle = null;
      this.hudTimer = null;
      this.lastHandSig = '';
      this.draggingCardIdx = null;
      this.prologueState = null;

      // Briefing state
      this.briefing = {
        primaryDiv: 'aegis',
        supportDiv: 'veil',
        risk: 0,
      };

      // Chip bay workbench state
      this.workbench = {
        nodeId: null,
        selectedUid: null,
        shopChips: [],
        refreshed: false,
        repaired: false,
        purged: false,
      };

      // Active event state
      this.activeEvent = null;
      this.activeNode = null;
      this.codexFilter = 'all';

      this.bindGlobalKeys();
    }

    init() {
      this.renderMenu();
    }

    destroyBattle() {
      if (this.hudTimer) {
        clearInterval(this.hudTimer);
        this.hudTimer = null;
      }
      if (this.battle) {
        this.battle.destroy();
        this.battle = null;
      }
      this.draggingCardIdx = null;
      this.prologueState = null;
    }

    bindGlobalKeys() {
      window.addEventListener('keydown', (ev) => {
        if (ev.key === 'F11') {
          ev.preventDefault();
          if (CZ.Steam) CZ.Steam.toggleFullscreen();
          return;
        }
        if (this.view !== 'battle' || !this.battle || this.battle.ended) return;
        if (this.prologueState && this.prologueState.briefingOpen) return;

        if (['1', '2', '3', '4'].includes(ev.key)) {
          const idx = Number(ev.key) - 1;
          if (this.battle.selectedIndex === idx) this.battle.selectCard(null);
          else this.battle.selectCard(idx);
          this.syncBattleHud(true);
        } else if (ev.key === 'r' || ev.key === 'R') {
          this.battle.mulliganCard();
          this.syncBattleHud(true);
        } else if (ev.key === 'q' || ev.key === 'Q') {
          this.battle.triggerCommanderSkill();
          this.syncBattleHud(true);
        } else if (ev.key === ' ') {
          ev.preventDefault();
          this.battle.paused = !this.battle.paused;
          this.syncBattleHud(true);
        } else if (ev.key === 'Escape') {
          if (this.battle.selectedIndex !== null) {
            this.battle.selectCard(null);
            this.syncBattleHud(true);
          }
        }
      });

      window.addEventListener('pointerup', (ev) => {
        if (this.draggingCardIdx !== null && this.battle && !this.battle.ended) {
          const idx = this.draggingCardIdx;
          this.draggingCardIdx = null;
          this.battle.pointer.dragging = false;
          const pt = this.battle.canvasPointFromClient(ev.clientX, ev.clientY);
          if (pt.inside) {
            this.battle.playCardAtIndex(idx, pt.x, pt.y);
            this.syncBattleHud(true);
          }
        }
      });

      window.addEventListener('pointermove', (ev) => {
        if (this.draggingCardIdx !== null && this.battle && !this.battle.ended) {
          const pt = this.battle.canvasPointFromClient(ev.clientX, ev.clientY);
          this.battle.pointer.x = pt.x;
          this.battle.pointer.y = pt.y;
          this.battle.pointer.inside = pt.inside;
        }
      });
    }

    // =========================================================================
    // 1. TITLE SCREEN (含序章实战引导入口与抢险车队背景简报)
    // =========================================================================
    renderMenu() {
      this.destroyBattle();
      this.routeObserver?.disconnect();
      this.view = 'menu';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const save = CZ.Storage.get();
      if (CZ.audio) CZ.audio.playBgm('menu');

      const activeRun = save.run && save.run.active ? save.run : null;
      const slotNum = CZ.Storage.getActiveSlot() + 1;
      const isEn = CZ.getLang() === 'en-US';
      const needPrologue = !save.meta.prologueDone && !activeRun;

      const premiseText = isEn
        ? 'Subsea quakes severed landlines and tripped Causeway Zero into automated self-destruct lockdown. Escort the 8-wheeled Armored Command Vehicle carrying the physical override key across three quarantined bridge spans.'
        : CZ.STORY_BEATS.campaignPremise;

      this.screenEl.innerHTML = `
        <div class="cz-title-screen" style="background-image:url('assets/v2/hero_causeway_zero.jpg')">
          <div class="cz-top-bar-tools">
            <span class="cz-badge">存档槽 0${slotNum} · 黑匣子数据: <span style="color:var(--cyan)">${save.meta.blackbox}</span></span>
            <button class="cz-btn sm" id="btn-lang">${save.settings.lang === 'en-US' ? '🌐 中文' : '🌐 EN'}</button>
            <button class="cz-btn sm" id="btn-fs">⛶ 全屏 [F11]</button>
            ${window.czDesktop ? '<button class="cz-btn sm" id="btn-quit">退出游戏</button>' : ''}
          </div>

          <div class="cz-title-panel">
            <div class="cz-telemetry">第 7 抢险车队 · 版本 ${esc(CZ.VERSION)}</div>
            <h1 class="cz-logo-zh">${esc(CZ.t('game_title'))}</h1>
            <div class="cz-logo-en">CAUSEWAY ZERO · 即时战术卡牌远征</div>
            <p style="margin:0;color:#c2d4e8;font-size:13.5px;line-height:1.65">
              ${esc(premiseText)}
            </p>

            <div class="cz-menu-stack">
              ${
                activeRun
                  ? `<button class="cz-btn primary" id="btn-continue">
                       <span>▶ ${esc(CZ.t('menu_continue'))}</span>
                       <span style="font-family:var(--font-mono);font-size:12px">第 ${activeRun.act} 幕 · 车体 ${activeRun.hull}/${activeRun.maxHull}</span>
                     </button>`
                  : ''
              }
              ${
                needPrologue
                  ? `<button class="cz-btn primary" id="btn-prologue">
                       <span>▶ ${esc(CZ.t('menu_prologue'))}</span>
                       <span style="font-size:12px;color:#fff6d6">新手推荐 · 约 1 分钟实战教学</span>
                     </button>`
                  : ''
              }
              <button class="cz-btn ${!activeRun && !needPrologue ? 'primary' : ''}" id="btn-new-run">
                <span>◈ ${esc(CZ.t('menu_new_run'))}</span>
                <span style="font-size:12px;color:var(--cyan)">主副部门混编 · 三幕推进</span>
              </button>
              ${
                !needPrologue
                  ? `<button class="cz-btn" id="btn-prologue">
                       <span>🎯 ${esc(CZ.t('menu_prologue'))}</span>
                       <span style="font-size:12px;color:var(--text-muted)">重温诱饵牵引与破哨教学</span>
                     </button>`
                  : ''
              }
              <button class="cz-btn" id="btn-skirmish">
                <span>⚔ ${esc(CZ.t('menu_skirmish'))}</span>
                <span style="font-size:12px;color:var(--text-muted)">自由组卡 · 4 关实战演习</span>
              </button>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <button class="cz-btn" id="btn-blackbox">🔓 ${esc(CZ.t('menu_blackbox'))} (${save.meta.unlockedNodes.length}/${CZ.BLACKBOX_NODES.length})</button>
                <button class="cz-btn" id="btn-codex">📘 ${esc(CZ.t('menu_codex'))} (42卡)</button>
                <button class="cz-btn" id="btn-ach">🏆 ${esc(CZ.t('menu_achievements'))} (${save.meta.achievements.length}/${CZ.ACHIEVEMENTS.length})</button>
                <button class="cz-btn" id="btn-settings">⚙ ${esc(CZ.t('menu_settings'))}</button>
              </div>
            </div>
          </div>
        </div>
      `;

      const bind = (id, fn) => {
        const el = document.getElementById(id);
        if (el) {
          el.onclick = () => {
            if (CZ.audio) CZ.audio.play('ui_click');
            fn();
          };
        }
      };

      bind('btn-lang', () => {
        save.settings.lang = save.settings.lang === 'en-US' ? 'zh-CN' : 'en-US';
        CZ.Storage.save();
        this.renderMenu();
      });
      bind('btn-fs', () => CZ.Steam && CZ.Steam.toggleFullscreen());
      bind('btn-quit', () => window.czDesktop?.quit());
      bind('btn-continue', () => {
        if (save.run && save.run.pendingReward) this.renderReward();
        else this.renderExpeditionMap();
      });
      bind('btn-prologue', () => this.startPrologueBattle());
      bind('btn-new-run', () => this.renderBriefing());
      bind('btn-skirmish', () => this.renderSkirmish());
      bind('btn-blackbox', () => this.renderBlackbox());
      bind('btn-codex', () => this.renderCodex());
      bind('btn-ach', () => this.renderAchievements());
      bind('btn-settings', () => this.openSettingsModal());
    }

    startPrologueBattle() {
      this.startBattle(CZ.PROLOGUE_CONFIG, {
        isPrologue: true,
        commanderId: CZ.PROLOGUE_CONFIG.commanderId,
        deck: CZ.PROLOGUE_CONFIG.deck,
        noShuffle: true,
        startEnergy: CZ.PROLOGUE_CONFIG.startEnergy,
      });
    }

    // =========================================================================
    // 2. SQUAD BRIEFING (远征车队编成：主战部门 + 协战部门 + 危机等级)
    // =========================================================================
    renderBriefing() {
      this.routeObserver?.disconnect();
      this.view = 'briefing';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      if (CZ.audio) CZ.audio.playBgm('map');
      const save = CZ.Storage.get();
      const maxUnlockedRisk = save.settings.unlockAllSandbox ? 15 : Math.min(15, (save.meta.highestRiskCleared || 0) + 3);
      if (this.briefing.supportDiv === this.briefing.primaryDiv) {
        this.briefing.supportDiv = CZ.DIVISIONS.find((d) => d.id !== this.briefing.primaryDiv).id;
      }

      const pri = CZ.DIVISION_MAP[this.briefing.primaryDiv];
      const sup = CZ.DIVISION_MAP[this.briefing.supportDiv];
      const cmd = CZ.COMMANDERS[pri.commanderId];
      const riskMods = CZ.getRiskModifiers(this.briefing.risk);
      const previewDeck = CZ.buildStarterDeck(pri.id, sup.id);

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <button class="cz-btn sm" id="btn-back">← 返回主界面</button>
              <h2>远征车队编成</h2>
            </div>
            <div style="display:flex;gap:10px;align-items:center">
              ${!save.meta.prologueDone ? `<button class="cz-btn sm amber" id="btn-go-prologue">🎯 先玩 1 分钟序章教学</button>` : ''}
              <button class="cz-btn primary" id="btn-launch">🚀 发车驶入零号引桥（第一幕）</button>
            </div>
          </div>

          <div class="cz-scroll-body">
            <div style="max-width:1340px;margin:0 auto 16px" class="cz-story-box">
              <strong style="color:var(--amber)">行动简报：</strong>护送载有物理停机密钥的【工程指挥车】依次穿过外环断桥、盲雾隔离带与零号主桥塔。指挥车耐久在整趟远征中跨战继承，一旦车体归零则行动失败。
            </div>

            <div class="cz-briefing-grid">
              <div style="display:flex;flex-direction:column;gap:16px">
                <div class="cz-panel-box">
                  <div class="cz-telemetry" style="margin-bottom:10px">一 · 选择主战部门与领队指挥官</div>
                  <div class="cz-div-grid">
                    ${CZ.DIVISIONS.map((d) => {
                      const c = CZ.COMMANDERS[d.commanderId];
                      return `
                        <div class="cz-div-card ${d.id === pri.id ? 'active' : ''}" style="--div-color:${d.color}" data-pri="${d.id}">
                          <img class="cz-div-portrait" src="${esc(c.portrait)}" alt="${esc(c.name)}">
                          <div>
                            <div style="font-weight:800;font-size:15px;color:${d.color}">${esc(d.name)}</div>
                            <div style="font-size:12px;font-weight:700;margin:2px 0">指挥官：${esc(c.name)}</div>
                            <div style="font-size:11px;color:var(--text-muted)">${esc(d.motto)}</div>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>

                  <div style="margin-top:12px;padding:12px;background:#0b1018;border-left:3px solid ${pri.color}">
                    <div style="font-size:13px;font-weight:800;color:${pri.color}">部门特性【${esc(cmd.passiveName)}】：<span style="color:#dce8f5;font-weight:400">${esc(cmd.passiveDesc)}</span></div>
                    <div style="font-size:13px;font-weight:800;color:var(--cyan);margin-top:5px">主动技能【${esc(cmd.skillName)}】(冷却 ${cmd.skillCooldown}s)：<span style="color:#dce8f5;font-weight:400">${esc(cmd.skillDesc)}</span></div>
                  </div>
                </div>

                <div class="cz-panel-box">
                  <div class="cz-telemetry" style="margin-bottom:10px">二 · 选择协战支援部门（混编卡池与 2 张起始支援卡）</div>
                  <div style="display:flex;gap:10px;flex-wrap:wrap">
                    ${CZ.DIVISIONS.filter((d) => d.id !== pri.id)
                      .map(
                        (d) => `
                        <button class="cz-btn ${d.id === sup.id ? 'primary' : ''}" data-sup="${d.id}" style="border-left-color:${d.color}">
                          ${esc(d.name)} · ${esc(d.motto.split('·')[0])}
                        </button>
                      `
                      )
                      .join('')}
                  </div>
                </div>

                <div class="cz-panel-box">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <div class="cz-telemetry">三 · 危机等级：<span style="color:var(--amber);font-size:15px">${riskMods.risk} 级</span></div>
                    <span class="cz-badge" style="color:var(--cyan)">黑匣子数据倍率 ×${riskMods.blackboxBonusMul}</span>
                  </div>
                  <input type="range" id="risk-slider" min="0" max="${maxUnlockedRisk}" value="${riskMods.risk}" style="width:100%;margin:10px 0">
                  <div style="font-size:12px;color:var(--text-muted)">
                    敌军生命 ×${riskMods.enemyHpMul} · 敌军伤害 ×${riskMods.enemyDmgMul} · 敌方出兵速度 ×${riskMods.aiSpeedMul}
                    ${riskMods.risk >= 8 ? ' · 高危限制：指挥车耐久上限 ×0.88' : ''}
                  </div>
                </div>
              </div>

              <div class="cz-panel-box" style="display:flex;flex-direction:column;gap:12px">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <div class="cz-telemetry">起始 8 张轮转牌组（打一补一 · 牌库打空立即重洗）</div>
                  <span class="cz-badge">${esc(pri.name)} × ${esc(sup.name)}</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:center">
                  ${previewDeck.map((item) => renderCardHtml(item)).join('')}
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById('btn-back').onclick = () => this.renderMenu();
      const proBtn = document.getElementById('btn-go-prologue');
      if (proBtn) proBtn.onclick = () => this.startPrologueBattle();

      document.querySelectorAll('[data-pri]').forEach((el) => {
        el.onclick = () => {
          this.briefing.primaryDiv = el.getAttribute('data-pri');
          if (CZ.audio) CZ.audio.play('ui_click');
          this.renderBriefing();
        };
      });
      document.querySelectorAll('[data-sup]').forEach((el) => {
        el.onclick = () => {
          this.briefing.supportDiv = el.getAttribute('data-sup');
          if (CZ.audio) CZ.audio.play('ui_click');
          this.renderBriefing();
        };
      });
      document.getElementById('risk-slider').oninput = (ev) => {
        this.briefing.risk = Number(ev.target.value);
        this.renderBriefing();
      };
      document.getElementById('btn-launch').onclick = () => {
        if (CZ.audio) CZ.audio.play('command_skill');
        CZ.Expedition.startNewRun(this.briefing);
        this.renderExpeditionMap();
      };
    }

    // =========================================================================
    // 3. COMMAND VEHICLE 3-ACT DUAL-BRANCH MAP (三幕推进路线图)
    // =========================================================================
    renderExpeditionMap() {
      this.destroyBattle();
      this.routeObserver?.disconnect();
      this.view = 'expedition_map';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const save = CZ.Storage.get();
      const run = save.run;
      if (!run || !run.active) {
        this.renderMenu();
        return;
      }
      if (run.pendingReward) {
        this.renderReward();
        return;
      }
      if (CZ.audio) CZ.audio.playBgm('map');

      const actCfg = CZ.ACTS[run.act - 1];
      const actRows = run.map[run.act];
      const availSet = new Set(CZ.Expedition.getAvailableNodeIds(run));
      const visitedSet = new Set(run.visitedNodeIds || []);
      const lastComm = run.commsLog[run.commsLog.length - 1] || actCfg.introComms;

      const typeIcons = {
        combat: '⚔ 桥面清障',
        elite: '☠ 重装封锁',
        chip_bay: '🔧 路侧焊台',
        event: '📡 异常联络',
        supply: '📦 应急补给',
        boss: '👑 守桥强敌',
      };

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <button class="cz-btn sm" id="btn-map-menu">← 暂存返回</button>
              <h2>${esc(actCfg.name)}</h2>
              <span class="cz-badge" style="color:var(--amber)">危机 ${run.risk} 级</span>
            </div>
            <div style="display:flex;gap:10px;align-items:center">
              <span class="cz-badge">🚛 指挥车耐久: <strong style="color:var(--mint)">${run.hull} / ${run.maxHull}</strong></span>
              <span class="cz-badge">⚙ 工程废料: <strong style="color:var(--amber)">${run.scrap}</strong></span>
              <span class="cz-badge">💾 备用芯片: <strong style="color:var(--cyan)">${run.spareChips.length}</strong></span>
              <button class="cz-btn sm danger" id="btn-abandon">放弃本局</button>
            </div>
          </div>

          <div class="cz-exp-layout">
            <div class="cz-map-stage">
              <div class="cz-telemetry">车队推进路线图 · 点击发光节点选择本幕行军路线（共三幕）</div>

              <div class="cz-route-board">
                ${actRows
                  .map(
                    (rowNodes, rIdx) => `
                  <div class="cz-route-col">
                    <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted)">路段 0${rIdx + 1}</div>
                    ${rowNodes
                      .map((node) => {
                        const isAvail = availSet.has(node.id);
                        const isVis = visitedSet.has(node.id);
                        const stateCls = isAvail ? 'available' : isVis ? 'visited' : 'locked';
                        return `
                          <button class="cz-node-btn ${stateCls}" data-node="${node.id}" ${isAvail ? '' : 'disabled'}>
                            <div style="font-size:11px;font-weight:800;color:${node.type === 'boss' ? 'var(--crimson)' : node.type === 'elite' ? 'var(--amber)' : 'var(--cyan)'}">${typeIcons[node.type] || node.type}</div>
                            <div style="font-size:14px;font-weight:800;margin:3px 0">${esc(node.title)}</div>
                            <div style="font-size:11px;color:var(--text-muted)">${esc(node.subtitle)}</div>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                `
                  )
                  .join('')}
              </div>

              <div class="cz-comms-box">
                <img src="${esc(actCfg.introComms.portrait)}" style="width:54px;height:54px;border:1px solid var(--crimson);background:#0c1018" alt="">
                <div>
                  <div style="font-size:12px;color:var(--amber);font-weight:800">📻 车载电台记录 · ${esc(lastComm.speaker)}</div>
                  <div style="font-size:13.5px;color:#e6eef8;margin-top:4px;line-height:1.5">${esc(lastComm.text || lastComm.line)}</div>
                </div>
              </div>

              <div class="cz-panel-box">
                <div class="cz-telemetry" style="margin-bottom:8px">已装车战术模组 (${run.relics.length})</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  ${
                    run.relics.length === 0
                      ? '<span style="font-size:12px;color:var(--text-muted)">暂无已装车模组（可通过重装封锁战、应急补给车厢或击败守桥强敌获取）</span>'
                      : run.relics
                          .map((rid) => {
                            const r = CZ.RELIC_MAP[rid];
                            return r
                              ? `<div class="cz-badge" style="border-color:${r.color};padding:6px 10px" title="${esc(r.desc)}">
                                   <span style="color:${r.color}">◆ ${esc(r.name)}</span>
                                   <span style="font-weight:400;color:#b4c7dc;font-size:11px">${esc(r.desc)}</span>
                                 </div>`
                              : '';
                          })
                          .join('')
                  }
                </div>
              </div>
            </div>

            <div class="cz-deck-sidebar">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span class="cz-telemetry">随车轮转牌组 (${run.deck.length} 张)</span>
                <span class="cz-badge">指挥官 ${run.commanderRank} 阶</span>
              </div>

              ${
                run.spareChips.length > 0
                  ? `<button class="cz-btn sm amber" id="btn-quick-chip">🔧 立即加装背包里的 ${run.spareChips.length} 枚备用芯片</button>`
                  : ''
              }

              <div style="display:flex;flex-direction:column;gap:6px">
                ${run.deck
                  .map((item) => {
                    const c = CZ.CARDS[item.cardId];
                    const div = CZ.DIVISION_MAP[c.division] || { color: '#38e8ff' };
                    const effCost = Math.max(1, c.cost - item.chips.filter((x) => x === 'chip_lightweight').length);
                    return `
                      <div class="cz-mini-deck-row" style="--div-color:${div.color}">
                        <img src="${esc(c.art)}" alt="">
                        <div style="flex:1;min-width:0">
                          <div style="font-size:12.5px;font-weight:800">${effCost}⚡ ${esc(c.name)}</div>
                          <div style="display:flex;gap:4px;margin-top:3px">
                            ${[0, 1]
                              .map((slotIdx) => {
                                const cid = item.chips[slotIdx];
                                const ch = cid ? CZ.CHIP_MAP[cid] : null;
                                return ch
                                  ? `<span class="cz-chip-pill" style="--chip-color:${ch.color}" title="${esc(ch.desc)}">${esc(ch.badge)}</span>`
                                  : `<span style="font-size:10px;color:#55687d;border:1px dashed #314052;padding:0 4px">空槽</span>`;
                              })
                              .join('')}
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      // Draw only genuine next-node edges from the expedition data.
      const board = this.screenEl.querySelector('.cz-route-board');
      if (board) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('class', 'cz-route-links');
        svg.setAttribute('aria-hidden', 'true');
        board.prepend(svg);
        const redraw = () => {
          if (!board.isConnected) return;
          const rect = board.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          svg.setAttribute('viewBox', '0 0 ' + rect.width + ' ' + rect.height);
          svg.replaceChildren();
          const buttons = new Map([...board.querySelectorAll('[data-node]')].map(btn => [btn.dataset.node, btn]));
          for (const node of actRows.flat()) {
            const from = buttons.get(node.id);
            if (!from) continue;
            for (const nextId of node.next || []) {
              const dest = buttons.get(nextId);
              if (!dest) continue;
              const x = from.getBoundingClientRect(), y = dest.getBoundingClientRect();
              const x1 = x.right - rect.left, y1 = x.top + x.height / 2 - rect.top;
              const x2 = y.left - rect.left, y2 = y.top + y.height / 2 - rect.top;
              const mid = (x1 + x2) / 2;
              const active = node.id === run.currentNodeId && availSet.has(nextId);
              const visited = visitedSet.has(node.id) && visitedSet.has(nextId);
              const path = document.createElementNS(ns, 'path');
              path.setAttribute('d', 'M ' + x1 + ' ' + y1 + ' L ' + mid + ' ' + y1 + ' L ' + mid + ' ' + y2 + ' L ' + x2 + ' ' + y2);
              path.setAttribute('fill', 'none');
              path.setAttribute('stroke', active ? '#f5ab61' : visited ? '#75dbc3' : '#687c8d');
              path.setAttribute('stroke-width', active ? '2.5' : '1.2');
              if (!active && !visited) path.setAttribute('stroke-dasharray', '4 4');
              svg.append(path);
            }
          }
        };
        redraw();
        if (typeof ResizeObserver === 'function') {
          this.routeObserver = new ResizeObserver(redraw);
          this.routeObserver.observe(board);
        }
      }

      document.getElementById('btn-map-menu').onclick = () => this.renderMenu();
      document.getElementById('btn-abandon').onclick = () => {
        save.run = null;
        CZ.Storage.save();
        CZ.notifyToast('已结束本次远征');
        this.renderMenu();
      };
      const quickBtn = document.getElementById('btn-quick-chip');
      if (quickBtn) {
        quickBtn.onclick = () => {
          this.workbench = {
            nodeId: null,
            selectedUid: run.deck[0]?.uid || null,
            shopChips: [],
            refreshed: true,
            repaired: true,
            purged: true,
          };
          this.renderChipBay(true);
        };
      }

      document.querySelectorAll('[data-node]').forEach((btn) => {
        btn.onclick = () => {
          const nodeId = btn.getAttribute('data-node');
          const node = CZ.Expedition.findNode(run, nodeId);
          if (!node) return;
          if (CZ.audio) CZ.audio.play('ui_click');
          this.enterExpeditionNode(node);
        };
      });
    }

    enterExpeditionNode(node) {
      const run = CZ.Storage.get().run;
      if (!run) return;
      this.activeNode = node;

      if (node.type === 'combat' || node.type === 'elite' || node.type === 'boss') {
        const cfg = CZ.Expedition.buildBattleConfigForNode(run, node);
        this.startBattle(cfg, {
          isExpedition: true,
          node,
          deck: run.deck,
          commanderId: run.commanderId,
          commanderRank: run.commanderRank,
          relics: run.relics,
          risk: run.risk,
          playerHull: run.hull,
          playerMaxHull: run.maxHull,
          bossShieldPenalty: node.type === 'boss' ? run.bossShieldPenalty : 0,
        });
      } else if (node.type === 'chip_bay') {
        this.workbench = {
          nodeId: node.id,
          selectedUid: run.deck[0]?.uid || null,
          shopChips: CZ.Expedition.rollChipOffers(3),
          refreshed: false,
          repaired: false,
          purged: false,
        };
        this.renderChipBay(false);
      } else if (node.type === 'event') {
        this.activeEvent = CZ.EVENTS[Math.floor(Math.random() * CZ.EVENTS.length)];
        this.renderEvent(node);
      } else if (node.type === 'supply') {
        this.renderSupply(node);
      }
    }

    advanceNonCombatNode(nodeId) {
      const run = CZ.Storage.get().run;
      if (!run || !nodeId) return;
      const node = CZ.Expedition.findNode(run, nodeId);
      if (node) {
        run.currentNodeId = node.id;
        if (!run.visitedNodeIds.includes(node.id)) run.visitedNodeIds.push(node.id);
        run.row = node.row;
        CZ.Storage.save();
      }
      this.renderExpeditionMap();
    }

    // =========================================================================
    // 4. DUAL-SLOT ENGINEERING CHIP BAY (路侧芯片焊台)
    // =========================================================================
    renderChipBay(isQuickInventoryOnly = false) {
      this.routeObserver?.disconnect();
      this.view = 'chip_bay';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      if (CZ.audio) CZ.audio.playBgm('camp');
      const run = CZ.Storage.get().run;
      if (!run) return this.renderMenu();

      if (!this.workbench.selectedUid || !run.deck.some((c) => c.uid === this.workbench.selectedUid)) {
        this.workbench.selectedUid = run.deck[0]?.uid || null;
      }
      const selectedInst = run.deck.find((c) => c.uid === this.workbench.selectedUid);
      const canFreeRefresh = !isQuickInventoryOnly && !this.workbench.refreshed && CZ.Storage.hasBlackbox('bb_chip_refresh');

      const compatLabels = { unit: '部队', building: '工事', spell: '战术指令' };

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <h2>🔧 路侧芯片焊台</h2>
              <span class="cz-badge">⚙ 工程废料: <strong style="color:var(--amber)">${run.scrap}</strong></span>
              <span class="cz-badge">🚛 指挥车耐久: <strong style="color:var(--mint)">${run.hull}/${run.maxHull}</strong></span>
            </div>
            <button class="cz-btn primary" id="btn-leave-bay">${isQuickInventoryOnly ? '✓ 完成加装 · 返回路线图' : '✓ 整备完毕 · 继续推进'}</button>
          </div>

          <div class="cz-scroll-body">
            <div class="cz-workbench">
              <div class="cz-panel-box">
                <div class="cz-telemetry" style="margin-bottom:10px">一 · 点击选择要改装或裁撤的卡牌（每张牌可装入 2 枚芯片）</div>
                <div style="display:flex;flex-wrap:wrap;gap:10px">
                  ${run.deck
                    .map((inst) =>
                      renderCardHtml(inst, {
                        selected: inst.uid === this.workbench.selectedUid,
                        dataAttrs: `data-pick-uid="${esc(inst.uid)}"`,
                      })
                    )
                    .join('')}
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:16px">
                <div class="cz-panel-box">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                    <div class="cz-telemetry">二 · 为【${esc(CZ.CARDS[selectedInst?.cardId]?.name || '')}】加装芯片 (${selectedInst?.chips.length || 0}/2 槽)</div>
                    ${canFreeRefresh ? `<button class="cz-btn sm" id="btn-refresh-chips">↻ 免费换一批芯片</button>` : ''}
                  </div>

                  ${
                    run.spareChips.length > 0
                      ? `<div style="margin-bottom:12px">
                           <div style="font-size:12px;color:var(--cyan);margin-bottom:6px">随车备用芯片（免费装入）：</div>
                           <div style="display:flex;flex-direction:column;gap:6px">
                             ${run.spareChips
                               .map((cid, idx) => {
                                 const ch = CZ.CHIP_MAP[cid];
                                 return `
                                   <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:#101926;border:1px solid ${ch.color}">
                                     <div>
                                       <strong style="color:${ch.color}">[${esc(ch.badge)}] ${esc(ch.name)}</strong>
                                       <div style="font-size:11.5px;color:#b8cbe0">${esc(ch.desc)}</div>
                                     </div>
                                     <button class="cz-btn sm primary" data-use-spare="${idx}">免费装入</button>
                                   </div>
                                 `;
                               })
                               .join('')}
                           </div>
                         </div>`
                      : ''
                  }

                  ${
                    !isQuickInventoryOnly
                      ? `<div style="display:flex;flex-direction:column;gap:8px">
                           ${this.workbench.shopChips
                             .map((cid, idx) => {
                               if (!cid) return '';
                               const ch = CZ.CHIP_MAP[cid];
                               const price = 45;
                               const compatTxt = ch.compatible.map((k) => compatLabels[k] || k).join(' / ');
                               return `
                                 <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 12px;background:#121b28;border:1px solid rgba(255,255,255,0.12);border-left:3px solid ${ch.color}">
                                   <div>
                                     <strong style="color:${ch.color}">[${esc(ch.badge)}] ${esc(ch.name)}</strong>
                                     <span style="font-size:11px;color:var(--text-muted);margin-left:6px">适用: ${esc(compatTxt)}</span>
                                     <div style="font-size:11.5px;color:#c2d4e8;margin-top:2px">${esc(ch.desc)}</div>
                                   </div>
                                   <button class="cz-btn sm amber" data-buy-chip="${idx}" ${run.scrap < price ? 'disabled' : ''}>焊接 (${price}⚙)</button>
                                 </div>
                               `;
                             })
                             .join('')}
                         </div>`
                      : ''
                  }
                </div>

                ${
                  !isQuickInventoryOnly
                    ? `<div class="cz-panel-box" style="display:flex;gap:10px;flex-wrap:wrap">
                         <button class="cz-btn" id="btn-repair" ${this.workbench.repaired || run.scrap < 35 || run.hull >= run.maxHull ? 'disabled' : ''}>
                           🛠 抢修车体 +25% 耐久 (35⚙)
                         </button>
                         <button class="cz-btn danger" id="btn-purge" ${this.workbench.purged || run.scrap < 40 || run.deck.length <= 6 ? 'disabled' : ''}>
                           🔥 裁撤选中卡牌 (40⚙ · 加快主力轮转)
                         </button>
                       </div>`
                    : ''
                }
              </div>
            </div>
          </div>
        </div>
      `;

      document.querySelectorAll('[data-pick-uid]').forEach((el) => {
        el.onclick = () => {
          this.workbench.selectedUid = el.getAttribute('data-pick-uid');
          if (CZ.audio) CZ.audio.play('ui_click');
          this.renderChipBay(isQuickInventoryOnly);
        };
      });

      document.querySelectorAll('[data-use-spare]').forEach((btn) => {
        btn.onclick = () => {
          const sIdx = Number(btn.getAttribute('data-use-spare'));
          const cid = run.spareChips[sIdx];
          const res = CZ.Expedition.socketChipToCard(run, this.workbench.selectedUid, cid);
          if (!res.ok) {
            CZ.notifyToast('无法装入芯片', res.reason);
            return;
          }
          run.spareChips.splice(sIdx, 1);
          CZ.Storage.save();
          CZ.notifyToast('芯片已装入卡牌');
          this.renderChipBay(isQuickInventoryOnly);
        };
      });

      document.querySelectorAll('[data-buy-chip]').forEach((btn) => {
        btn.onclick = () => {
          const idx = Number(btn.getAttribute('data-buy-chip'));
          const cid = this.workbench.shopChips[idx];
          if (run.scrap < 45) return;
          const res = CZ.Expedition.socketChipToCard(run, this.workbench.selectedUid, cid);
          if (!res.ok) {
            CZ.notifyToast('无法装入该卡牌', res.reason);
            return;
          }
          run.scrap -= 45;
          this.workbench.shopChips[idx] = null;
          CZ.Storage.save();
          CZ.notifyToast('战术芯片焊接完成');
          this.renderChipBay(isQuickInventoryOnly);
        };
      });

      const refBtn = document.getElementById('btn-refresh-chips');
      if (refBtn) {
        refBtn.onclick = () => {
          this.workbench.refreshed = true;
          this.workbench.shopChips = CZ.Expedition.rollChipOffers(3);
          this.renderChipBay(isQuickInventoryOnly);
        };
      }

      const repBtn = document.getElementById('btn-repair');
      if (repBtn) {
        repBtn.onclick = () => {
          run.scrap -= 35;
          run.hull = Math.min(run.maxHull, run.hull + Math.round(run.maxHull * 0.25));
          this.workbench.repaired = true;
          CZ.Storage.save();
          CZ.notifyToast('指挥车装甲已修复 +25%');
          this.renderChipBay(isQuickInventoryOnly);
        };
      }

      const purgeBtn = document.getElementById('btn-purge');
      if (purgeBtn) {
        purgeBtn.onclick = () => {
          const res = CZ.Expedition.purgeCardFromDeck(run, this.workbench.selectedUid);
          if (!res.ok) {
            CZ.notifyToast('无法裁撤', res.reason);
            return;
          }
          run.scrap -= 40;
          this.workbench.purged = true;
          this.workbench.selectedUid = run.deck[0]?.uid || null;
          CZ.Storage.save();
          CZ.notifyToast('已裁撤 1 张冗余卡牌');
          this.renderChipBay(isQuickInventoryOnly);
        };
      }

      document.getElementById('btn-leave-bay').onclick = () => {
        if (isQuickInventoryOnly) this.renderExpeditionMap();
        else this.advanceNonCombatNode(this.workbench.nodeId);
      };
    }

    // =========================================================================
    // 5. SIGNAL EVENT, SUPPLY CACHE & SPOILS REWARD (含幕间剧情推进)
    // =========================================================================
    renderEvent(node) {
      this.routeObserver?.disconnect();
      this.view = 'event';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      if (CZ.audio) CZ.audio.playBgm('camp');
      const run = CZ.Storage.get().run;
      const evt = this.activeEvent || CZ.EVENTS[0];

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title"><h2>📡 栈桥异常联络</h2></div>
            <span class="cz-badge">🚛 耐久: ${run.hull}/${run.maxHull} · ⚙ 废料: ${run.scrap}</span>
          </div>
          <div class="cz-scroll-body" style="display:flex;align-items:center;justify-content:center">
            <div class="cz-panel-box" style="max-width:680px;width:100%">
              <div class="cz-telemetry">联络频道 · ${esc(evt.speaker)}</div>
              <h2 style="margin:8px 0 12px;font-size:24px">${esc(evt.title)}</h2>
              <p style="font-size:14.5px;line-height:1.68;color:#cddcf0;margin-bottom:22px">${esc(evt.desc)}</p>
              <div style="display:flex;flex-direction:column;gap:12px">
                ${evt.choices
                  .map(
                    (c, i) => `
                  <button class="cz-btn ${i === 0 ? 'amber' : ''}" data-evt-choice="${c.effect}" style="justify-content:flex-start;padding:14px 18px;text-align:left">
                    ${esc(c.label)}
                  </button>
                `
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      document.querySelectorAll('[data-evt-choice]').forEach((btn) => {
        btn.onclick = () => {
          const eff = btn.getAttribute('data-evt-choice');
          this.resolveEventEffect(run, eff);
          this.advanceNonCombatNode(node.id);
        };
      });
    }

    resolveEventEffect(run, effect) {
      if (effect === 'hull_for_dual_chip') {
        run.hull = Math.max(200, run.hull - Math.round(run.maxHull * 0.18));
        const target = run.deck.find((c) => c.chips.length === 0) || run.deck[0];
        const valid = CZ.CHIPS.filter((ch) => ch.compatible.includes(CZ.CARDS[target.cardId].type));
        for (let i = 0; i < 2 && target.chips.length < 2 && valid.length; i++) {
          const pick = valid[Math.floor(Math.random() * valid.length)];
          CZ.Expedition.socketChipToCard(run, target.uid, pick.id);
        }
        CZ.notifyToast('搭电硬焊完成', `【${CZ.CARDS[target.cardId].name}】已装入 2 枚芯片`);
      } else if (effect === 'free_chip_and_gold') {
        const ch = CZ.Expedition.rollChipOffers(1)[0];
        run.spareChips.push(ch);
        run.scrap += 65;
        CZ.notifyToast('回收 1 枚备用芯片与 65 工程废料');
      } else if (effect === 'hull_for_flagship') {
        run.hull = Math.max(200, run.hull - Math.round(run.maxHull * 0.12));
        const flagPool = CZ.PLAYABLE_CARDS.filter((c) => c.rarity === 'flagship' || c.rarity === 'rare');
        const pick = flagPool[Math.floor(Math.random() * flagPool.length)];
        CZ.Expedition.addCardToDeck(run, pick.id);
        CZ.notifyToast(`已接应【${pick.name}】入队`);
      } else if (effect === 'heal_and_purge') {
        run.hull = Math.min(run.maxHull, run.hull + Math.round(run.maxHull * 0.22));
        const removable = run.deck.find((c) => CZ.CARDS[c.cardId].rarity === 'starter' && c.chips.length === 0);
        if (removable && run.deck.length > 6) CZ.Expedition.purgeCardFromDeck(run, removable.uid);
        CZ.notifyToast('已修复车体并裁撤 1 张基础旧牌');
      } else if (effect === 'relic_boss_buff') {
        const rel = CZ.Expedition.rollRelicOffer(run);
        if (rel) run.relics.push(rel);
        run.bossShieldPenalty = (run.bossShieldPenalty || 0) + 260;
        CZ.notifyToast(`已下载模组【${CZ.RELIC_MAP[rel]?.name}】`, '本幕守桥强敌护盾 +260');
      } else if (effect === 'upgrade_commander') {
        run.commanderRank = Math.min(4, run.commanderRank + 1);
        run.scrap += 90;
        CZ.notifyToast(`指挥官升至 ${run.commanderRank} 阶，废料 +90`);
      } else if (effect === 'purge_and_lightweight') {
        const removable = run.deck.find((c) => CZ.CARDS[c.cardId].rarity !== 'champion');
        if (removable && run.deck.length > 6) CZ.Expedition.purgeCardFromDeck(run, removable.uid);
        const heavy = run.deck.find((c) => CZ.CARDS[c.cardId].cost >= 3 && c.chips.length < 2);
        if (heavy) CZ.Expedition.socketChipToCard(run, heavy.uid, 'chip_lightweight');
        CZ.notifyToast('编制已精简，主力卡装入【轻量化 -1⚡】');
      } else {
        run.hull = Math.min(run.maxHull, run.hull + Math.round(run.maxHull * 0.3));
        run.scrap += 75;
        CZ.notifyToast('车体修复 +30%，废料 +75');
      }
      CZ.Storage.save();
    }

    renderSupply(node) {
      this.routeObserver?.disconnect();
      this.view = 'supply';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const run = CZ.Storage.get().run;
      const relicOffer = CZ.Expedition.rollRelicOffer(run);
      const relicDef = CZ.RELIC_MAP[relicOffer];

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <h2>📦 应急军需车厢</h2>
            <span class="cz-badge">决战前整备三选一</span>
          </div>
          <div class="cz-scroll-body" style="display:flex;align-items:center;justify-content:center">
            <div class="cz-panel-box" style="max-width:680px;width:100%;display:flex;flex-direction:column;gap:12px">
              <div class="cz-telemetry">选择一项补给方案（随后迎战本幕守桥强敌）</div>
              <button class="cz-btn primary" id="sup-rank" style="justify-content:flex-start;padding:15px">
                🎖 <strong>指挥官战地升阶 (+1 阶)</strong> · 同时修复指挥车 +25% 耐久
              </button>
              <button class="cz-btn amber" id="sup-relic" style="justify-content:flex-start;padding:15px">
                ◆ <strong>加装车载模组【${esc(relicDef?.name || '副反应堆')}】</strong>：${esc(relicDef?.desc || '')}
              </button>
              <button class="cz-btn" id="sup-chips" style="justify-content:flex-start;padding:15px">
                💾 <strong>拆取 2 枚随机战术芯片</strong>（可在路线图随时免费装入卡牌）
              </button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('sup-rank').onclick = () => {
        run.commanderRank = Math.min(4, run.commanderRank + 1);
        run.hull = Math.min(run.maxHull, run.hull + Math.round(run.maxHull * 0.25));
        CZ.Storage.save();
        this.advanceNonCombatNode(node.id);
      };
      document.getElementById('sup-relic').onclick = () => {
        if (relicOffer && !run.relics.includes(relicOffer)) run.relics.push(relicOffer);
        CZ.Storage.save();
        this.advanceNonCombatNode(node.id);
      };
      document.getElementById('sup-chips').onclick = () => {
        run.spareChips.push(...CZ.Expedition.rollChipOffers(2));
        CZ.Storage.save();
        this.advanceNonCombatNode(node.id);
      };
    }

    renderReward() {
      this.routeObserver?.disconnect();
      this.view = 'reward';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const save = CZ.Storage.get();
      const run = save.run;
      if (!run || !run.pendingReward) return this.renderExpeditionMap();
      const rw = run.pendingReward;

      let actTransitionBeat = null;
      if (rw.advanceToAct === 2) {
        actTransitionBeat = { title: '第一幕桥段已打通 · 驶向盲雾船闸', text: CZ.STORY_BEATS.act1Clear };
      } else if (rw.advanceToAct === 3) {
        actTransitionBeat = { title: '第二幕隔离带已突破 · 逼近零号主桥塔', text: CZ.STORY_BEATS.act2Clear };
      }

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <h2>🏆 路段清障补给</h2>
            <span class="cz-badge" style="color:var(--amber)">已回收工程废料 +${rw.scrapGain}⚙</span>
          </div>
          <div class="cz-scroll-body" style="max-width:1060px;margin:0 auto;display:flex;flex-direction:column;gap:18px">
            ${
              actTransitionBeat
                ? `<div class="cz-story-box">
                     <div style="font-weight:800;color:var(--amber);margin-bottom:4px">🚛 车队推进日志 · ${esc(actTransitionBeat.title)}</div>
                     <div>${esc(actTransitionBeat.text)}</div>
                   </div>`
                : ''
            }

            ${
              rw.relicId && CZ.RELIC_MAP[rw.relicId]
                ? `<div class="cz-panel-box" style="display:flex;justify-content:space-between;align-items:center">
                     <div>
                       <div class="cz-telemetry">缴获车载战术模组</div>
                       <div style="font-size:16px;font-weight:800;color:${CZ.RELIC_MAP[rw.relicId].color};margin-top:4px">◆ ${esc(CZ.RELIC_MAP[rw.relicId].name)}</div>
                       <div style="font-size:12.5px;color:#b8cbe0">${esc(CZ.RELIC_MAP[rw.relicId].desc)}</div>
                     </div>
                     <button class="cz-btn amber" id="btn-claim-relic">装入指挥车</button>
                   </div>`
                : ''
            }

            ${
              rw.chipChoices && rw.chipChoices.length > 0
                ? `<div class="cz-panel-box" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
                     <div>
                       <div class="cz-telemetry">战地缴获芯片（择一收入背包，随时免费装入卡牌）</div>
                     </div>
                     <div style="display:flex;gap:8px;flex-wrap:wrap">
                       ${rw.chipChoices
                         .map((cid) => {
                           const ch = CZ.CHIP_MAP[cid];
                           return ch
                             ? `<button class="cz-btn sm" data-take-chip="${cid}" style="border-left-color:${ch.color}">[${esc(ch.badge)}] ${esc(ch.name)}</button>`
                             : '';
                         })
                         .join('')}
                     </div>
                   </div>`
                : ''
            }

            <div class="cz-panel-box">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
                <div>
                  <div class="cz-telemetry">干员与装备增援（三选一编入牌组 · 当前牌组 ${run.deck.length} 张）</div>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:3px">提示：将牌组维持在 8~10 张能让主力卡更快回到手中；不需要新牌时可直接跳过换取废料。</div>
                </div>
                <button class="cz-btn" id="btn-skip-draft">${rw.advanceToAct ? `跳过选牌 (+25⚙ · 驶入第 ${rw.advanceToAct} 幕)` : '跳过选牌 (+25⚙ 废料 · 继续前进)'}</button>
              </div>

              <div style="display:flex;gap:18px;justify-content:center;flex-wrap:wrap">
                ${(rw.draftCards || [])
                  .map(
                    (cid) => `
                  <div style="display:flex;flex-direction:column;align-items:center;gap:8px">
                    ${renderCardHtml(cid)}
                    <button class="cz-btn sm primary" data-draft-card="${cid}">编入车队</button>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      const finishReward = () => {
        if (rw.relicId && !run.relics.includes(rw.relicId)) {
          run.relics.push(rw.relicId);
        }
        if (rw.chipChoices && rw.chipChoices.length > 0) {
          run.spareChips.push(rw.chipChoices[0]);
        }
        if (rw.advanceToAct) {
          if (actTransitionBeat) {
            run.commsLog.push({ speaker: '车队行车日志', text: actTransitionBeat.text });
          }
          run.act = rw.advanceToAct;
          run.row = 0;
          run.currentNodeId = null;
          const intro = CZ.ACTS[run.act - 1]?.introComms;
          if (intro) run.commsLog.push({ speaker: intro.speaker, text: intro.line });
        }
        run.pendingReward = null;
        CZ.Storage.save();
        this.renderExpeditionMap();
      };

      const relBtn = document.getElementById('btn-claim-relic');
      if (relBtn) {
        relBtn.onclick = () => {
          if (!run.relics.includes(rw.relicId)) run.relics.push(rw.relicId);
          rw.relicId = null;
          CZ.Storage.save();
          CZ.notifyToast('车载模组已安装');
          this.renderReward();
        };
      }

      document.querySelectorAll('[data-take-chip]').forEach((btn) => {
        btn.onclick = () => {
          const cid = btn.getAttribute('data-take-chip');
          run.spareChips.push(cid);
          rw.chipChoices = [];
          CZ.Storage.save();
          CZ.notifyToast(`已将【${CZ.CHIP_MAP[cid]?.name}】收入背包`);
          this.renderReward();
        };
      });

      document.querySelectorAll('[data-draft-card]').forEach((btn) => {
        btn.onclick = () => {
          const cid = btn.getAttribute('data-draft-card');
          CZ.Expedition.addCardToDeck(run, cid);
          finishReward();
        };
      });

      document.getElementById('btn-skip-draft').onclick = () => {
        run.scrap += 25;
        finishReward();
      };
    }

    // =========================================================================
    // 6. FULL-WIDTH TACTICAL COMBAT SCREEN, PROLOGUE COACH & LIVE HUD
    // =========================================================================
    startBattle(levelConfig, opts = {}) {
      this.destroyBattle();
      this.routeObserver?.disconnect();
      this.view = 'battle';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      this.lastHandSig = '';

      if (CZ.audio) {
        CZ.audio.playBgm(levelConfig.boss && opts.node?.type === 'boss' ? 'boss' : 'combat');
      }

      const cmd = CZ.COMMANDERS[opts.commanderId || levelConfig.commanderId || 'cmd_aegis'] || CZ.COMMANDERS.cmd_aegis;
      const isPrologue = Boolean(opts.isPrologue);

      if (isPrologue) {
        this.prologueState = {
          step: 0,
          renderedStep: -1,
          briefingOpen: true,
          stepEnteredAt: 0,
          decoyPlayed: false,
        };
      }

      const briefingCfg = CZ.PROLOGUE_CONFIG.introBriefing;
      const isEn = CZ.getLang() === 'en-US';
      const briefingLines = isEn ? briefingCfg.enLines : briefingCfg.lines;

      this.screenEl.innerHTML = `
        <div class="cz-battle-root">
          <div class="cz-battle-topbar">
            <div class="cz-fort-meter">
              <span style="font-size:12px;font-weight:800;color:var(--mint)">我方指挥车</span>
              <div class="cz-bar-track"><div class="cz-bar-fill" id="hud-p-core-bar" style="width:100%;background:var(--mint)"></div></div>
              <span id="hud-p-core-txt" style="font-family:var(--font-mono);font-size:12px">2600</span>
            </div>

            <div style="display:flex;align-items:center;gap:12px">
              ${isPrologue ? `<span class="cz-badge" style="color:var(--amber)">序章实战教学</span>` : ''}
              <span class="cz-badge" id="hud-clock">03:00</span>
              <span class="cz-badge" id="hud-phase" style="color:var(--cyan)">1.0× 常规推进</span>
              <span class="cz-badge" id="hud-ai-intent" title="敌方哨站即将投入的下一支编制">敌军动向: 侦测中</span>
            </div>

            <div class="cz-fort-meter" style="justify-content:flex-end">
              <span id="hud-e-core-txt" style="font-family:var(--font-mono);font-size:12px">2400</span>
              <div class="cz-bar-track"><div class="cz-bar-fill" id="hud-e-core-bar" style="width:100%;background:var(--crimson)"></div></div>
              <span style="font-size:12px;font-weight:800;color:var(--crimson)">敌桥控中枢</span>
              <button class="cz-btn sm" id="hud-btn-speed">1.0×</button>
              <button class="cz-btn sm" id="hud-btn-pause">⏸</button>
              <button class="cz-btn sm danger" id="hud-btn-exit">${isPrologue ? '退出教学' : '撤离'}</button>
            </div>
          </div>

          <div class="cz-canvas-stage">
            <canvas id="battle-canvas" width="1280" height="720"></canvas>
            ${
              isPrologue
                ? `<div class="cz-prologue-coach" id="prologue-coach"></div>
                   <div class="cz-prologue-briefing" id="prologue-briefing">
                     <div class="cz-prologue-briefing-card">
                       <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px">
                         <img src="${esc(briefingCfg.portrait)}" style="width:60px;height:60px;object-fit:cover;border:1.5px solid var(--amber)" alt="">
                         <div>
                           <div style="font-size:12px;color:var(--amber);font-weight:800">📻 紧急抢险频道 · ${esc(briefingCfg.speaker)}</div>
                           <h3 style="margin:4px 0 0;font-size:20px">${esc(CZ.PROLOGUE_CONFIG.name)}</h3>
                         </div>
                       </div>
                       <p style="font-size:14px;line-height:1.65;color:#dce8f6;margin:0 0 10px">${esc(briefingLines[0])}</p>
                       <p style="font-size:14px;line-height:1.65;color:#ffffff;font-weight:700;margin:0 0 18px">${esc(briefingLines[1])}</p>
                       <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
                         <button class="cz-btn sm" id="btn-skip-prologue-intro">跳过教学，直接编队发车 →</button>
                         <button class="cz-btn primary" id="btn-begin-prologue">▶ 开始引桥破障</button>
                       </div>
                     </div>
                   </div>`
                : ''
            }
            <div class="cz-event-banner" id="hud-banner" style="${isPrologue ? 'top:auto;bottom:12px' : ''}">${esc(CZ.t('hud_deploy_hint'))}</div>
            <div class="cz-inspector-float" id="hud-inspector" style="display:none"></div>
          </div>

          <div class="cz-battle-dock">
            <div class="cz-cmd-cluster">
              <button class="cz-cmd-skill-btn" id="hud-cmd-btn" title="${esc(cmd.skillDesc)}">
                <img src="${esc(cmd.portrait)}" alt="">
                <div style="min-width:0">
                  <div style="font-size:12px;font-weight:800;color:var(--cyan)">${esc(cmd.skillName)}</div>
                  <div id="hud-cmd-cd" style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted)">准备中...</div>
                </div>
              </button>
              <div class="cz-energy-box">
                <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:12px;font-weight:800">
                  <span>⚡ 战术能量</span>
                  <span id="hud-energy-txt" style="color:var(--cyan)">5.0 / 10</span>
                </div>
                <div class="cz-energy-segments" id="hud-energy-segs">
                  ${Array.from({ length: 10 }, () => '<div class="cz-energy-seg"></div>').join('')}
                </div>
              </div>
            </div>

            <div class="cz-hand-row" id="hud-hand"></div>

            <div class="cz-next-cluster">
              <div class="cz-next-slot" id="hud-next-slot"></div>
              <button class="cz-btn amber" id="hud-mulligan-btn" style="flex-direction:column;padding:12px 14px;gap:4px">
                <span>↻ 重调手牌 [R]</span>
                <span id="hud-mulligan-sub" style="font-size:11px;font-family:var(--font-mono)">1⚡ 换下一张</span>
              </button>
            </div>
          </div>
        </div>
      `;

      const canvas = document.getElementById('battle-canvas');
      this.battle = new CZ.BattleEngine(canvas, levelConfig, {
        ...opts,
        onEvent: (ev) => {
          const banner = document.getElementById('hud-banner');
          if (banner) banner.textContent = `◈ ${ev.title}：${ev.text}`;
        },
        onCardPlayed: (info) => {
          if (this.prologueState && this.prologueState.step === 1) {
            const c = CZ.CARDS[info.cardId];
            if (info.cardId === 'veil_decoy' || (c && c.type === 'building')) {
              this.prologueState.decoyPlayed = true;
            }
          }
          this.syncBattleHud(true);
        },
        onHudChange: () => this.syncBattleHud(false),
        onEnd: (result) => this.handleBattleFinished(result, opts),
      });

      if (isPrologue) {
        this.battle.paused = true;
        const beginBtn = document.getElementById('btn-begin-prologue');
        const skipIntroBtn = document.getElementById('btn-skip-prologue-intro');
        if (beginBtn) {
          beginBtn.onclick = () => {
            if (CZ.audio) CZ.audio.play('command_skill');
            const modal = document.getElementById('prologue-briefing');
            if (modal) modal.remove();
            if (this.prologueState) this.prologueState.briefingOpen = false;
            if (this.battle) this.battle.paused = false;
            this.syncBattleHud(true);
          };
        }
        if (skipIntroBtn) {
          skipIntroBtn.onclick = () => this.skipPrologueToBriefing();
        }
      }

      document.getElementById('hud-cmd-btn').onclick = () => {
        this.battle.triggerCommanderSkill();
        this.syncBattleHud(true);
      };
      document.getElementById('hud-mulligan-btn').onclick = () => {
        this.battle.mulliganCard();
        this.syncBattleHud(true);
      };
      document.getElementById('hud-btn-speed').onclick = () => {
        const s = CZ.Storage.get().settings;
        const order = [1, 1.5, 2];
        s.battleSpeed = order[(order.indexOf(s.battleSpeed) + 1) % order.length];
        CZ.Storage.save();
        this.syncBattleHud(true);
      };
      document.getElementById('hud-btn-pause').onclick = () => {
        if (this.prologueState && this.prologueState.briefingOpen) return;
        this.battle.paused = !this.battle.paused;
        this.syncBattleHud(true);
      };
      document.getElementById('hud-btn-exit').onclick = () => {
        if (opts.isPrologue) this.renderMenu();
        else if (opts.isExpedition) this.renderExpeditionMap();
        else this.renderSkirmish();
      };

      this.battle.start();
      this.syncBattleHud(true);
      this.hudTimer = setInterval(() => this.syncBattleHud(false), 100);
    }

    skipPrologueToBriefing() {
      const save = CZ.Storage.get();
      save.meta.prologueDone = true;
      CZ.Storage.save();
      this.destroyBattle();
      this.renderBriefing();
    }

    updatePrologueProgress() {
      const b = this.battle;
      const ps = this.prologueState;
      if (!b || !ps) return new Set();

      // Prevent premature outpost destruction during Steps 0 & 1 so Step 2 always teaches outpost breach cleanly
      const eOutpost = b.forts.enemyOutposts[0];
      if (ps.step < 2 && eOutpost && eOutpost.alive && eOutpost.hp < 140) {
        eOutpost.hp = 140;
      }

      if (ps.step === 0) {
        if (b.stats.cardsPlayed >= 2 || (b.stats.cardsPlayed >= 1 && b.elapsed >= 10)) {
          ps.step = 1;
          ps.stepEnteredAt = b.elapsed;
          b.playCardEffect('enemy', 'veil_hound', 0, 720, { y: 360 });
          b.energy = Math.max(b.energy, 4.0);
          if (!b.hand.some((c) => c.cardId === 'veil_decoy')) {
            const decoyEntry = { uid: 'tut_decoy_inject', cardId: 'veil_decoy', chips: [] };
            if (b.hand.length < b.handLimit) b.hand.push(decoyEntry);
            else b.hand[0] = decoyEntry;
          }
          b.emitEvent('凛铁 · 现场引导', '敌方放出了专拆建筑的【爆破机械犬】！把【全息诱饵桩】拖到车道两侧引开它们');
          this.lastHandSig = '';
        }
      } else if (ps.step === 1) {
        const anyEnemyHound = b.entities.some((e) => e.alive && e.side === 'enemy' && e.cardId === 'veil_hound');
        if (ps.decoyPlayed || b.stats.tauntPulls >= 1 || (b.elapsed - ps.stepEnteredAt >= 12 && !anyEnemyHound)) {
          ps.step = 2;
          ps.stepEnteredAt = b.elapsed;
          b.energy = Math.min(b.maxEnergy, b.energy + 2.0);
          b.emitEvent('凛铁 · 现场引导', '爆破犬已被诱饵牵制！增派部队击毁前方的【敌方1号前哨】推进战线');
          this.lastHandSig = '';
        }
      } else if (ps.step === 2) {
        if (b.stats.outpostsDestroyed >= 1 || (eOutpost && !eOutpost.alive)) {
          ps.step = 3;
          ps.stepEnteredAt = b.elapsed;
          b.commandCd = 0;
          b.mulliganCd = 0;
          b.energy = Math.min(b.maxEnergy, b.energy + 2.0);
          b.emitEvent('凛铁 · 现场引导', '部署线已大幅前推！按 [Q] 开启铁幕护盾，贴前线投兵摧毁右侧【桥控主中枢】');
          this.lastHandSig = '';
        }
      }

      const coachEl = document.getElementById('prologue-coach');
      if (coachEl && ps.renderedStep !== ps.step) {
        ps.renderedStep = ps.step;
        const steps = CZ.PROLOGUE_CONFIG.steps;
        const cur = steps[ps.step] || steps[steps.length - 1];
        const isEn = CZ.getLang() === 'en-US';
        const title = isEn && cur.enTitle ? cur.enTitle : cur.title;
        const text = isEn && cur.enText ? cur.enText : cur.text;

        const pills = steps
          .map((_, idx) => `<span class="cz-step-pill ${idx < ps.step ? 'done' : idx === ps.step ? 'active' : ''}"></span>`)
          .join('');

        coachEl.innerHTML = `
          <img src="${esc(CZ.PROLOGUE_CONFIG.introBriefing.portrait)}" alt="">
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;font-size:12.5px;font-weight:800;color:var(--amber)">
              <span>${esc(title)}</span>
              <span class="cz-step-pills">${pills}</span>
            </div>
            <div style="font-size:13px;color:#edf4fc;margin-top:3px;line-height:1.45">${esc(text)}</div>
          </div>
          <button class="cz-btn sm" id="btn-coach-skip" style="flex-shrink:0">跳过引导 →</button>
        `;
        const skipBtn = document.getElementById('btn-coach-skip');
        if (skipBtn) skipBtn.onclick = () => this.skipPrologueToBriefing();
      }

      const highlightCardIds = new Set();
      if (ps.step === 0) {
        highlightCardIds.add('aegis_shield');
        highlightCardIds.add('aegis_rifle');
      } else if (ps.step === 1) {
        highlightCardIds.add('veil_decoy');
      } else if (ps.step === 2) {
        highlightCardIds.add('champ_aegis');
        highlightCardIds.add('aegis_shield');
        highlightCardIds.add('aegis_rifle');
      }
      return highlightCardIds;
    }

    syncBattleHud(forceHandRebuild = false) {
      const b = this.battle;
      if (!b || this.view !== 'battle') return;

      const highlightCardIds = this.prologueState ? this.updatePrologueProgress() : new Set();

      const pCore = b.forts.playerCore;
      const eCore = b.forts.enemyCore;
      const pBar = document.getElementById('hud-p-core-bar');
      const eBar = document.getElementById('hud-e-core-bar');
      if (pBar) pBar.style.width = `${Math.max(0, (pCore.hp / pCore.maxHp) * 100).toFixed(1)}%`;
      if (eBar) eBar.style.width = `${Math.max(0, (eCore.hp / eCore.maxHp) * 100).toFixed(1)}%`;

      const pTxt = document.getElementById('hud-p-core-txt');
      const eTxt = document.getElementById('hud-e-core-txt');
      if (pTxt) pTxt.textContent = `${Math.ceil(pCore.hp)}${pCore.shield > 0 ? ` (+${Math.ceil(pCore.shield)})` : ''}`;
      if (eTxt) eTxt.textContent = `${Math.ceil(eCore.hp)}${eCore.shield > 0 ? ` (+${Math.ceil(eCore.shield)})` : ''}`;

      const rem = Math.max(0, Math.ceil(b.duration - b.elapsed));
      const mm = String(Math.floor(rem / 60)).padStart(2, '0');
      const ss = String(rem % 60).padStart(2, '0');
      const clockEl = document.getElementById('hud-clock');
      if (clockEl) clockEl.textContent = `${mm}:${ss}`;

      const phaseEl = document.getElementById('hud-phase');
      if (phaseEl) {
        const names = ['1.0× 常规推进', '2.0× 能量提速', '3.0× 决战超载'];
        phaseEl.textContent = b.paused ? '⏸ 已暂停' : names[b.phaseIndex];
        phaseEl.style.color = b.phaseIndex === 2 ? 'var(--crimson)' : b.phaseIndex === 1 ? 'var(--amber)' : 'var(--cyan)';
      }

      const aiIntent = document.getElementById('hud-ai-intent');
      if (aiIntent && b.aiNextCardId) {
        aiIntent.textContent = `敌下一波: ${CZ.CARDS[b.aiNextCardId]?.name || '未知'}`;
      }

      const spdBtn = document.getElementById('hud-btn-speed');
      if (spdBtn) spdBtn.textContent = `${CZ.Storage.get().settings.battleSpeed}×`;

      // Energy
      const eVal = Math.floor(b.energy * 10) / 10;
      const enTxt = document.getElementById('hud-energy-txt');
      if (enTxt) enTxt.textContent = `${eVal.toFixed(1)} / ${b.maxEnergy}`;
      const segWrap = document.getElementById('hud-energy-segs');
      if (segWrap) {
        const fullCount = Math.floor(b.energy + 1e-6);
        Array.from(segWrap.children).forEach((seg, idx) => {
          seg.classList.toggle('filled', idx < fullCount);
        });
      }

      // Commander Overdrive [Q]
      const cmdBtn = document.getElementById('hud-cmd-btn');
      const cmdCd = document.getElementById('hud-cmd-cd');
      if (cmdBtn && cmdCd) {
        cmdBtn.disabled = b.commandCd > 0 || b.paused;
        cmdCd.textContent = b.commandCd > 0 ? `充能中 ${b.commandCd.toFixed(1)}s` : '就绪 · 按 [Q] 释放';
        cmdCd.style.color = b.commandCd > 0 ? 'var(--text-muted)' : 'var(--mint)';
        const pulseQ = Boolean(this.prologueState && this.prologueState.step === 3 && b.stats.commandSkillsUsed === 0 && b.commandCd <= 0);
        cmdBtn.classList.toggle('cz-tutorial-pulse', pulseQ);
      }

      // Mulligan [R]
      const mulBtn = document.getElementById('hud-mulligan-btn');
      const mulSub = document.getElementById('hud-mulligan-sub');
      if (mulBtn && mulSub) {
        mulBtn.disabled = b.mulliganCd > 0 || b.energy < b.mulliganCost || !b.nextCard || b.paused;
        mulSub.textContent = b.mulliganCd > 0 ? `冷却 ${b.mulliganCd.toFixed(1)}s` : `${b.mulliganCost}⚡ 换下一张`;
        const pulseR = Boolean(this.prologueState && this.prologueState.step === 3 && b.stats.mulligansUsed === 0 && b.mulliganCd <= 0);
        mulBtn.classList.toggle('cz-tutorial-pulse', pulseR);
      }

      // Hand Cards
      const sig =
        b.hand.map((x) => `${x.uid}:${x.chips.join(',')}`).join('|') +
        `|sel=${b.selectedIndex}|tut=${Array.from(highlightCardIds).join(',')}`;
      const handWrap = document.getElementById('hud-hand');
      if (handWrap && (forceHandRebuild || sig !== this.lastHandSig)) {
        this.lastHandSig = sig;
        handWrap.innerHTML = b.hand
          .map((item, idx) =>
            renderCardHtml(item, {
              selected: b.selectedIndex === idx,
              unaffordable: b.energy + 1e-6 < b.getEffectiveCost(item),
              tutorialPulse: highlightCardIds.has(item.cardId) && b.energy + 1e-6 >= b.getEffectiveCost(item),
              hotkey: String(idx + 1),
              dataAttrs: `data-hand-idx="${idx}"`,
            })
          )
          .join('');

        handWrap.querySelectorAll('[data-hand-idx]').forEach((cardEl) => {
          const idx = Number(cardEl.getAttribute('data-hand-idx'));
          cardEl.onpointerdown = (ev) => {
            if (ev.button !== undefined && ev.button !== 0) return;
            if (this.prologueState && this.prologueState.briefingOpen) return;
            ev.preventDefault();
            b.selectCard(idx);
            this.draggingCardIdx = idx;
            b.pointer.dragging = true;
            this.syncBattleHud(true);
          };
        });
      } else if (handWrap) {
        handWrap.querySelectorAll('[data-hand-idx]').forEach((cardEl) => {
          const idx = Number(cardEl.getAttribute('data-hand-idx'));
          const item = b.hand[idx];
          if (item) {
            const canAfford = b.energy + 1e-6 >= b.getEffectiveCost(item);
            cardEl.classList.toggle('unaffordable', !canAfford);
            cardEl.classList.toggle('cz-tutorial-pulse', highlightCardIds.has(item.cardId) && canAfford);
          }
        });
      }

      // NEXT Preview Slot
      const nextSlot = document.getElementById('hud-next-slot');
      if (nextSlot) {
        if (b.nextCard) {
          const nc = CZ.CARDS[b.nextCard.cardId];
          const reloadPct = b.hand.length < b.handLimit && b.reloadDuration > 0
            ? Math.round((1 - b.reloadTimer / b.reloadDuration) * 100)
            : 100;
          nextSlot.innerHTML = `
            <div style="font-family:var(--font-mono);font-size:10px;color:var(--cyan);margin-bottom:3px">${esc(CZ.t('hud_next'))}</div>
            <img src="${esc(nc.art)}" alt="" draggable="false">
            <div style="font-size:11px;font-weight:700;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${b.getEffectiveCost(b.nextCard)}⚡ ${esc(nc.name)}</div>
            <div style="height:3px;background:#1a2536;margin-top:3px"><div style="height:100%;width:${reloadPct}%;background:var(--cyan)"></div></div>
          `;
        } else {
          nextSlot.innerHTML = `<div style="font-size:11px;color:var(--text-muted)">全手牌就位</div>`;
        }
      }

      // Floating Battlefield Unit / Terrain Inspector
      const inspEl = document.getElementById('hud-inspector');
      if (inspEl) {
        const info = b.getInspectedInfo();
        if (!info) {
          inspEl.style.display = 'none';
        } else if (info.kind === 'obstacle') {
          inspEl.style.display = 'block';
          const o = info.obstacle;
          inspEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center">
              <strong style="color:var(--amber)">${esc(o.label)}</strong>
              <button class="cz-btn sm" id="insp-close">×</button>
            </div>
            <div style="font-size:12px;color:#c8daee;margin-top:6px">
              ${esc(o.kind === 'wall' ? CZ.t('wall_desc') : CZ.t('chasm_desc'))}
            </div>
          `;
          const cl = document.getElementById('insp-close');
          if (cl) cl.onclick = () => { b.inspectedObstacle = null; this.syncBattleHud(false); };
        } else {
          inspEl.style.display = 'block';
          const e = info.entity;
          inspEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center">
              <strong style="color:${e.side === 'player' ? 'var(--cyan)' : 'var(--crimson)'}">${esc(e.name)} (${e.side === 'player' ? '我方' : '敌方'})</strong>
              <button class="cz-btn sm" id="insp-close">×</button>
            </div>
            <div style="font-family:var(--font-mono);font-size:12px;margin-top:5px">
              生命: ${Math.ceil(e.hp)} / ${e.maxHp} ${e.shield > 0 ? `· 护盾: ${Math.ceil(e.shield)}` : ''} ${e.armor > 0 ? `· 护甲: ${e.armor}` : ''}
            </div>
            <div style="font-size:11.5px;color:#b8cbe0;margin-top:4px">${esc(info.targetRule)}</div>
            ${info.bossNextSkill ? `<div style="font-size:11.5px;color:var(--amber);margin-top:4px">⚠ 强敌下次大招倒计时: ${info.bossNextSkill}s</div>` : ''}
            ${info.statuses.length ? `<div style="font-size:11px;color:var(--violet);margin-top:4px">状态: ${esc(info.statuses.join(' · '))}</div>` : ''}
          `;
          const cl = document.getElementById('insp-close');
          if (cl) cl.onclick = () => { b.inspectedEntityId = null; this.syncBattleHud(false); };
        }
      }
    }

    handleBattleFinished(outcome, opts) {
      this.destroyBattle();
      const save = CZ.Storage.get();

      if (opts.isPrologue) {
        let firstBonus = 0;
        if (outcome.victory && !save.meta.prologueDone) {
          save.meta.prologueDone = true;
          firstBonus = 60;
          save.meta.blackbox += firstBonus;
          CZ.Storage.save();
        } else if (outcome.victory) {
          save.meta.prologueDone = true;
          CZ.Storage.save();
        }
        this.renderPrologueSummary(outcome, firstBonus);
        return;
      }

      if (opts.isExpedition && save.run) {
        const res = CZ.Expedition.completeBattleNode(save.run, opts.node, outcome);
        if (res.runEnded) {
          this.renderRunSummary(res.victory, outcome, res.earnedBlackbox, false);
        } else {
          this.renderReward();
        }
        return;
      }

      // Skirmish mode completion
      if (outcome.victory && opts.skirmishId) {
        if (!save.meta.skirmishCleared.includes(opts.skirmishId)) {
          save.meta.skirmishCleared.push(opts.skirmishId);
          save.meta.blackbox += 35;
          CZ.Storage.save();
        }
      }
      this.renderRunSummary(outcome.victory, outcome, outcome.victory ? 35 : 10, true);
    }

    renderPrologueSummary(outcome, firstBonus = 0) {
      this.routeObserver?.disconnect();
      this.view = 'summary';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      if (CZ.audio) CZ.audio.playBgm('camp');
      const won = Boolean(outcome.victory);

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-scroll-body" style="display:flex;align-items:center;justify-content:center">
            <div class="cz-panel-box" style="max-width:620px;width:100%;text-align:center">
              <div class="cz-telemetry">${won ? '序章行动完成 · 引桥匝道已肃清' : '序章行动受挫'}</div>
              <h1 style="font-size:32px;margin:10px 0;color:${won ? 'var(--cyan)' : 'var(--crimson)'}">
                ${won ? '外侧引桥已打通！' : '指挥车被迫后撤'}
              </h1>

              <div class="cz-story-box" style="margin:14px 0">
                ${esc(won ? CZ.STORY_BEATS.prologueClear : CZ.STORY_BEATS.defeat)}
              </div>

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:16px 0;text-align:left">
                <div class="cz-badge" style="padding:10px">耗时: ${Math.round(outcome.elapsed)} 秒</div>
                <div class="cz-badge" style="padding:10px">部署卡牌: ${outcome.stats.cardsPlayed} 次</div>
                <div class="cz-badge" style="padding:10px">拔除前哨: ${outcome.stats.outpostsDestroyed} 座</div>
                <div class="cz-badge" style="padding:10px;color:var(--cyan)">黑匣子数据: +${firstBonus}</div>
              </div>

              <div style="display:flex;gap:12px;justify-content:center;margin-top:18px;flex-wrap:wrap">
                ${
                  won
                    ? `<button class="cz-btn primary" id="pro-go-briefing">🚀 立即编成远征车队（进入第一幕）</button>
                       <button class="cz-btn" id="pro-go-menu">返回主界面</button>`
                    : `<button class="cz-btn primary" id="pro-retry">↻ 重新尝试序章</button>
                       <button class="cz-btn" id="pro-go-menu">返回主界面</button>`
                }
              </div>
            </div>
          </div>
        </div>
      `;

      const goBrief = document.getElementById('pro-go-briefing');
      if (goBrief) goBrief.onclick = () => this.renderBriefing();
      const retryBtn = document.getElementById('pro-retry');
      if (retryBtn) retryBtn.onclick = () => this.startPrologueBattle();
      document.getElementById('pro-go-menu').onclick = () => this.renderMenu();
    }

    renderRunSummary(victory, outcome, earnedBlackbox, isSkirmish = false) {
      this.routeObserver?.disconnect();
      this.view = 'summary';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      if (CZ.audio) CZ.audio.playBgm('camp');

      const hasTruth = CZ.Storage && CZ.Storage.hasBlackbox && CZ.Storage.hasBlackbox('bb_zero_truth');
      let storyParagraph = '';
      let truthHeading = '';
      if (!isSkirmish) {
        if (victory && hasTruth) {
          truthHeading = '🔓 零号底层黑匣子录音 · 已解密';
          storyParagraph = CZ.STORY_BEATS.victoryTruth;
        } else if (victory) {
          truthHeading = '🚛 第 7 抢险车队 · 终局记录';
          storyParagraph = CZ.STORY_BEATS.victoryStandard;
        } else {
          truthHeading = '📻 车队撤离电报';
          storyParagraph = CZ.STORY_BEATS.defeat;
        }
      }

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-scroll-body" style="display:flex;align-items:center;justify-content:center">
            <div class="cz-panel-box" style="max-width:620px;width:100%;text-align:center">
              <div class="cz-telemetry">${victory ? '抢险任务达成' : '车队信号中断'}</div>
              <h1 style="font-size:34px;margin:10px 0;color:${victory ? 'var(--cyan)' : 'var(--crimson)'}">
                ${victory ? (isSkirmish ? '战术演习通过' : '零号主栈桥已停机贯通！') : '本轮抢险被迫撤回'}
              </h1>
              <p style="color:#b8cbe0;font-size:14px;margin:6px 0">${esc(outcome.reason)}</p>

              ${
                storyParagraph
                  ? `<div class="cz-story-box" style="margin:14px 0">
                       <div style="font-weight:800;color:var(--amber);margin-bottom:4px">${esc(truthHeading)}</div>
                       <div>${esc(storyParagraph)}</div>
                     </div>`
                  : ''
              }

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:18px 0;text-align:left">
                <div class="cz-badge" style="padding:10px">行动耗时: ${Math.round(outcome.elapsed)} 秒</div>
                <div class="cz-badge" style="padding:10px">打出卡牌: ${outcome.stats.cardsPlayed} 次</div>
                <div class="cz-badge" style="padding:10px">拔除前哨: ${outcome.stats.outpostsDestroyed} 座</div>
                <div class="cz-badge" style="padding:10px;color:var(--cyan)">黑匣子数据: +${earnedBlackbox}</div>
              </div>

              <div style="display:flex;gap:12px;justify-content:center;margin-top:18px">
                <button class="cz-btn primary" id="sum-menu">${isSkirmish ? '返回自由演习台' : '返回主界面'}</button>
                <button class="cz-btn" id="sum-bb">前往黑匣子整备树</button>
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById('sum-menu').onclick = () => (isSkirmish ? this.renderSkirmish() : this.renderMenu());
      document.getElementById('sum-bb').onclick = () => this.renderBlackbox();
    }

    // =========================================================================
    // 7. SKIRMISH, BLACKBOX TREE, CODEX, ACHIEVEMENTS, SETTINGS
    // =========================================================================
    renderSkirmish() {
      this.destroyBattle();
      this.routeObserver?.disconnect();
      this.view = 'skirmish';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      if (CZ.audio) CZ.audio.playBgm('map');
      const save = CZ.Storage.get();

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <button class="cz-btn sm" id="sk-back">← 返回主界面</button>
              <h2>⚔ 自由演习台</h2>
            </div>
            <span class="cz-badge">当前演习牌组: ${save.customDeck.length} / 12 张（最少 8 张）</span>
          </div>

          <div class="cz-scroll-body" style="max-width:1320px;margin:0 auto;display:flex;flex-direction:column;gap:18px">
            <div class="cz-panel-box">
              <div class="cz-telemetry" style="margin-bottom:10px">选择演习关卡直接出战（自由验证卡组配合与诱饵牵引）</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">
                ${CZ.LEVELS.map(
                  (lv) => `
                  <div class="cz-panel-box" style="background:#111926;display:flex;flex-direction:column;justify-content:space-between;gap:10px">
                    <div>
                      <div style="font-weight:800;color:var(--cyan)">${esc(lv.name)}</div>
                      <div style="font-size:12px;color:var(--text-muted);margin-top:4px">战场: ${esc(CZ.MAPS[lv.mapId]?.name)} ${lv.boss ? `· 含强敌【${esc(CZ.CARDS[lv.boss.cardId]?.name)}】` : ''}</div>
                    </div>
                    <button class="cz-btn sm primary" data-start-lv="${lv.id}" ${save.customDeck.length < 8 ? 'disabled' : ''}>▶ 开始演习</button>
                  </div>
                `
                ).join('')}
              </div>
            </div>

            <div class="cz-panel-box">
              <div class="cz-telemetry" style="margin-bottom:10px">当前演习牌组（点击卡牌可移除 · 保持 8~12 张）</div>
              <div style="display:flex;flex-wrap:wrap;gap:10px">
                ${save.customDeck.map((cid, idx) => renderCardHtml(cid, { dataAttrs: `data-rem-idx="${idx}"` })).join('')}
              </div>
            </div>

            <div class="cz-panel-box">
              <div class="cz-telemetry" style="margin-bottom:10px">全 38 张战术卡池 + 4 位领队指挥官卡（点击加入演习牌组）</div>
              <div style="display:flex;flex-wrap:wrap;gap:10px">
                ${['champ_aegis', 'champ_chalk', 'champ_helios', 'champ_veil', ...CZ.COLLECTIBLE_IDS]
                  .map((cid) => renderCardHtml(cid, { dataAttrs: `data-add-cid="${cid}"` }))
                  .join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById('sk-back').onclick = () => this.renderMenu();
      document.querySelectorAll('[data-rem-idx]').forEach((el) => {
        el.onclick = () => {
          if (save.customDeck.length <= 8) {
            CZ.notifyToast('演习牌组最少需保留 8 张');
            return;
          }
          save.customDeck.splice(Number(el.getAttribute('data-rem-idx')), 1);
          CZ.Storage.save();
          this.renderSkirmish();
        };
      });
      document.querySelectorAll('[data-add-cid]').forEach((el) => {
        el.onclick = () => {
          if (save.customDeck.length >= 12) {
            CZ.notifyToast('轮转牌组上限为 12 张');
            return;
          }
          const cid = el.getAttribute('data-add-cid');
          const c = CZ.CARDS[cid];
          const maxCopy = c.rarity === 'champion' || c.rarity === 'flagship' ? 1 : 2;
          if (save.customDeck.filter((x) => x === cid).length >= maxCopy) {
            CZ.notifyToast(`该卡牌最多编入 ${maxCopy} 张`);
            return;
          }
          save.customDeck.push(cid);
          CZ.Storage.save();
          this.renderSkirmish();
        };
      });
      document.querySelectorAll('[data-start-lv]').forEach((btn) => {
        btn.onclick = () => {
          const lv = CZ.LEVELS.find((x) => x.id === Number(btn.getAttribute('data-start-lv')));
          if (!lv) return;
          const champCard = save.customDeck.find((id) => CZ.CARDS[id]?.rarity === 'champion');
          const cmdId = champCard ? `cmd_${CZ.CARDS[champCard].division}` : 'cmd_aegis';
          this.startBattle(lv, { skirmishId: lv.id, deck: save.customDeck, commanderId: cmdId });
        };
      });
    }

    renderBlackbox() {
      this.routeObserver?.disconnect();
      this.view = 'blackbox';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const save = CZ.Storage.get();
      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <button class="cz-btn sm" id="bb-back">← 返回主界面</button>
              <h2>🔓 黑匣子整备授权</h2>
            </div>
            <span class="cz-badge" style="color:var(--cyan);font-size:14px">可用黑匣子数据: ${save.meta.blackbox}</span>
          </div>
          <div class="cz-scroll-body" style="max-width:1040px;margin:0 auto">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:14px">
              ${CZ.BLACKBOX_NODES.map((node) => {
                const unlocked = save.meta.unlockedNodes.includes(node.id);
                return `
                  <div class="cz-panel-box" style="border-left:4px solid ${unlocked ? 'var(--mint)' : 'var(--cyan)'}">
                    <div style="display:flex;justify-content:space-between">
                      <strong style="font-size:15px">${esc(node.name)}</strong>
                      <span class="cz-badge" style="color:${unlocked ? 'var(--mint)' : 'var(--amber)'}">${unlocked ? '已解锁' : `${node.cost} 数据`}</span>
                    </div>
                    <p style="font-size:12.5px;color:#b8cbe0;margin:10px 0 14px">${esc(node.desc)}</p>
                    <button class="cz-btn sm ${unlocked ? '' : 'primary'}" data-unlock-bb="${node.id}" ${unlocked || save.meta.blackbox < node.cost ? 'disabled' : ''}>
                      ${unlocked ? '✓ 已永久生效' : '解锁授权'}
                    </button>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;
      document.getElementById('bb-back').onclick = () => this.renderMenu();
      document.querySelectorAll('[data-unlock-bb]').forEach((btn) => {
        btn.onclick = () => {
          const nid = btn.getAttribute('data-unlock-bb');
          const node = CZ.BLACKBOX_NODES.find((x) => x.id === nid);
          if (!node || save.meta.blackbox < node.cost || save.meta.unlockedNodes.includes(nid)) return;
          save.meta.blackbox -= node.cost;
          save.meta.unlockedNodes.push(nid);
          CZ.Storage.save();
          if (CZ.audio) CZ.audio.play('chip_install');
          this.renderBlackbox();
        };
      });
    }

    renderCodex() {
      this.routeObserver?.disconnect();
      this.view = 'codex';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const allCards = ['champ_aegis', 'champ_chalk', 'champ_helios', 'champ_veil', ...CZ.COLLECTIBLE_IDS]
        .map((id) => CZ.CARDS[id])
        .filter((c) => this.codexFilter === 'all' || c.division === this.codexFilter);

      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <button class="cz-btn sm" id="cx-back">← 返回主界面</button>
              <h2>📘 零号栈桥图鉴（42 张卡牌 · 12 种芯片 · 10 件车载模组）</h2>
            </div>
            <div style="display:flex;gap:6px">
              ${[
                ['all', '全部'],
                ['aegis', '磐石重工'],
                ['chalk', '白垩生态'],
                ['helios', '赫利俄斯'],
                ['veil', '帷幕特勤'],
                ['neutral', '通用工程'],
              ]
                .map(
                  ([k, label]) =>
                    `<button class="cz-btn sm ${this.codexFilter === k ? 'primary' : ''}" data-cx-f="${k}">${label}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="cz-scroll-body" style="max-width:1320px;margin:0 auto;display:flex;flex-direction:column;gap:20px">
            <div style="display:flex;flex-wrap:wrap;gap:12px">
              ${allCards.map((c) => renderCardHtml(c.id)).join('')}
            </div>
            <div class="cz-panel-box">
              <div class="cz-telemetry" style="margin-bottom:10px">双槽战术芯片图鉴 (${CZ.CHIPS.length} 种)</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
                ${CZ.CHIPS.map(
                  (ch) => `
                  <div style="padding:9px 12px;background:#101824;border-left:3px solid ${ch.color}">
                    <strong style="color:${ch.color}">[${esc(ch.badge)}] ${esc(ch.name)}</strong>
                    <div style="font-size:12px;color:#b8cbe0;margin-top:3px">${esc(ch.desc)}</div>
                  </div>
                `
                ).join('')}
              </div>
            </div>
          </div>
        </div>
      `;
      document.getElementById('cx-back').onclick = () => this.renderMenu();
      document.querySelectorAll('[data-cx-f]').forEach((btn) => {
        btn.onclick = () => {
          this.codexFilter = btn.getAttribute('data-cx-f');
          this.renderCodex();
        };
      });
    }

    renderAchievements() {
      this.routeObserver?.disconnect();
      this.view = 'achievements';
      if (this.screenEl) this.screenEl.dataset.view = this.view;
      const unlocked = new Set(CZ.Storage.get().meta.achievements || []);
      this.screenEl.innerHTML = `
        <div class="cz-shell">
          <div class="cz-header">
            <div class="cz-header-title">
              <button class="cz-btn sm" id="ach-back">← 返回主界面</button>
              <h2>🏆 行动成就记录 (${unlocked.size} / ${CZ.ACHIEVEMENTS.length})</h2>
            </div>
          </div>
          <div class="cz-scroll-body" style="max-width:1040px;margin:0 auto">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:12px">
              ${CZ.ACHIEVEMENTS.map((a) => {
                const ok = unlocked.has(a.id);
                return `
                  <div class="cz-panel-box" style="opacity:${ok ? 1 : 0.55};border-left:4px solid ${ok ? 'var(--amber)' : 'var(--border-dim)'}">
                    <div style="font-weight:800;color:${ok ? 'var(--amber)' : '#ffffff'}">${ok ? '🏆' : '🔒'} ${esc(a.name)}</div>
                    <div style="font-size:12px;color:#b8cbe0;margin-top:4px">${esc(a.desc)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;
      document.getElementById('ach-back').onclick = () => this.renderMenu();
    }

    openSettingsModal() {
      const save = CZ.Storage.get();
      const s = save.settings;
      const activeSlot = CZ.Storage.getActiveSlot();

      this.modalEl.innerHTML = `
        <div class="cz-modal-backdrop" id="modal-bg">
          <div class="cz-modal-card" onclick="event.stopPropagation()">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
              <h3 style="margin:0">⚙ 游戏设置与多槽位存档</h3>
              <button class="cz-btn sm" id="set-close">关闭</button>
            </div>

            <div style="display:flex;flex-direction:column;gap:12px;font-size:13px">
              <div>
                <div class="cz-telemetry" style="margin-bottom:6px">存档槽位切换</div>
                <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
                  ${[0, 1, 2]
                    .map((idx) => {
                      const info = CZ.Storage.peekSlotSummary(idx);
                      return `
                        <button class="cz-btn sm ${idx === activeSlot ? 'primary' : ''}" data-slot="${idx}">
                          槽位 0${idx + 1} · ${info.empty ? '空' : `通关 ${info.runsWon} 次`}
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </div>

              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>总音量 (${Math.round(s.masterVolume * 100)}%)</span>
                <input type="range" id="set-master" min="0" max="1" step="0.05" value="${s.masterVolume}">
              </label>
              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>音乐音量 (${Math.round(s.bgmVolume * 100)}%)</span>
                <input type="range" id="set-bgm" min="0" max="1" step="0.05" value="${s.bgmVolume}">
              </label>
              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>音效音量 (${Math.round(s.sfxVolume * 100)}%)</span>
                <input type="range" id="set-sfx" min="0" max="1" step="0.05" value="${s.sfxVolume}">
              </label>

              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>选牌瞄准时的战场减速</span>
                <select id="set-slowmo" style="background:#131d2b;color:#fff;padding:5px;border:1px solid var(--cyan)">
                  <option value="slow" ${s.slowMoMode === 'slow' ? 'selected' : ''}>0.2× 战术缓速（推荐）</option>
                  <option value="pause" ${s.slowMoMode === 'pause' ? 'selected' : ''}>0.0× 瞄准时全暂停</option>
                  <option value="off" ${s.slowMoMode === 'off' ? 'selected' : ''}>1.0× 原速不减速</option>
                </select>
              </label>

              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>破哨与爆炸画面微震动</span>
                <input type="checkbox" id="set-shake" ${s.screenShake ? 'checked' : ''}>
              </label>

              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>自由测试开关：解锁全部危机等级与黑匣子权限</span>
                <input type="checkbox" id="set-sandbox" ${s.unlockAllSandbox ? 'checked' : ''}>
              </label>

              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
                <button class="cz-btn sm" id="set-export">📋 复制存档备份码</button>
                <button class="cz-btn sm" id="set-import">📥 导入存档备份码</button>
                <button class="cz-btn sm danger" id="set-reset">重置当前槽位</button>
              </div>
              <label class="cz-save-code">存档备份码（可选择、复制或粘贴）<textarea id="set-save-code" rows="3" spellcheck="false" placeholder="点击复制存档备份码，或在此粘贴后导入"></textarea></label>
            </div>
          </div>
        </div>
      `;

      const close = () => {
        this.modalEl.innerHTML = '';
        this.renderMenu();
      };
      document.getElementById('modal-bg').onclick = close;
      document.getElementById('set-close').onclick = close;

      document.querySelectorAll('[data-slot]').forEach((btn) => {
        btn.onclick = () => {
          CZ.Storage.switchSlot(Number(btn.getAttribute('data-slot')));
          this.openSettingsModal();
        };
      });

      const bindVol = (id, key) => {
        document.getElementById(id).oninput = (ev) => {
          s[key] = Number(ev.target.value);
          CZ.Storage.save();
          if (CZ.audio) CZ.audio.refreshVolumes();
        };
      };
      bindVol('set-master', 'masterVolume');
      bindVol('set-bgm', 'bgmVolume');
      bindVol('set-sfx', 'sfxVolume');

      document.getElementById('set-slowmo').onchange = (ev) => {
        s.slowMoMode = ev.target.value;
        CZ.Storage.save();
      };
      document.getElementById('set-shake').onchange = (ev) => {
        s.screenShake = ev.target.checked;
        CZ.Storage.save();
      };
      document.getElementById('set-sandbox').onchange = (ev) => {
        s.unlockAllSandbox = ev.target.checked;
        CZ.Storage.save();
      };
      document.getElementById('set-export').onclick = () => {
        const code = CZ.Storage.exportSave();
        const field = document.getElementById('set-save-code');
        field.value = code;
        field.focus();
        field.select();
        if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
        CZ.notifyToast('备份码已生成', '可以直接选中并复制。');
      };
      document.getElementById('set-import').onclick = () => {
        const code = document.getElementById('set-save-code').value.trim();
        if (!code) return;
        try {
          CZ.Storage.importSave(code);
          CZ.notifyToast('存档导入成功');
          this.openSettingsModal();
        } catch (err) {
          CZ.notifyToast('存档码无效', err.message);
        }
      };
      document.getElementById('set-reset').onclick = () => {
        if (confirm('确定重置当前存档槽位吗？')) {
          CZ.Storage.resetSlot();
          this.openSettingsModal();
        }
      };
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    CZ.app = new CausewayZeroApp();
    CZ.app.init();
  });
})();
