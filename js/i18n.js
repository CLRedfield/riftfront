(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  const DICT = {
    'zh-CN': {
      game_title: '零号栈桥',
      game_subtitle: 'CAUSEWAY ZERO // TACTICAL CARD EXPEDITION',
      menu_continue: '继续远征行动',
      menu_new_run: '启动零号远征（三幕肉鸽）',
      menu_skirmish: '战术演习台（自由配卡）',
      menu_blackbox: '黑匣子解密树',
      menu_codex: '干员与芯片图鉴',
      menu_achievements: 'Steam 成就记录',
      menu_settings: '终端设置与存档',
      act_1_name: '第一幕 · 外环断桥',
      act_2_name: '第二幕 · 盲雾隔离带',
      act_3_name: '第三幕 · 零号主栈桥',
      hud_next: '下一张 NEXT',
      hud_mulligan: '战术重调 [R]',
      hud_command: '指挥官超载 [Q]',
      hud_slowmo: '子弹时间 0.2× 瞄准中',
      hud_paused: '战术暂停中',
      hud_deploy_hint: '按住或点击手牌投送至左侧青色许可区 · 悬停建筑可预览黄色仇恨牵引线',
      role_siege: '攻城专精：无视单位，只锁定敌方建筑与核心',
      role_taunt: '强效牵引：迫使范围内敌军与爆破犬转向攻击自身',
      role_flying: '空中单位：可飞越深渊裂口，免疫纯对地近战',
      role_antiair: '防空火控：可锁定并打击空中与地面目标',
      role_stealth: '光学迷彩：隐匿期间无法被敌方远程与炮塔索敌',
      role_phase: '相位越障：无视防爆掩体墙与裂口地形直线突进',
      role_mark: '火控信标：目标受全来源伤害 +25% 并暴露隐匿',
      wall_desc: '实心防爆墙：阻挡地面行军，且阻挡平射直射火力视线',
      chasm_desc: '深渊断口：阻挡地面行军，但飞行单位可越过、远程可隔空射击',
    },
    'en-US': {
      game_title: 'CAUSEWAY ZERO',
      game_subtitle: 'CAUSEWAY ZERO // TACTICAL BRIDGE ROGUELITE',
      menu_continue: 'CONTINUE EXPEDITION',
      menu_new_run: 'NEW EXPEDITION (3-ACT ROGUELITE)',
      menu_skirmish: 'TACTICAL SKIRMISH (CUSTOM DECK)',
      menu_blackbox: 'BLACKBOX UNLOCK TREE',
      menu_codex: 'OPERATOR & CHIP CODEX',
      menu_achievements: 'STEAM ACHIEVEMENTS',
      menu_settings: 'TERMINAL SETTINGS & SAVES',
      act_1_name: 'ACT I · OUTER BROKEN SPAN',
      act_2_name: 'ACT II · BLIND-FOG QUARANTINE',
      act_3_name: 'ACT III · ZERO CORE CAUSEWAY',
      hud_next: 'NEXT RELOAD',
      hud_mulligan: 'MULLIGAN [R]',
      hud_command: 'COMMAND OVERDRIVE [Q]',
      hud_slowmo: 'TACTICAL SLOW-MO 0.2×',
      hud_paused: 'TACTICAL PAUSE',
      hud_deploy_hint: 'Drag or click a card into the cyan Deployment Zone · Hover buildings to preview amber aggro tether lines',
      role_siege: 'Siege Only: Ignores troops; locks exclusively onto enemy structures & Core',
      role_taunt: 'Signal Lure: Forces nearby enemies & demolition hounds to divert onto this target',
      role_flying: 'Aerial Unit: Flies across chasms; untargetable by ground-only melee',
      role_antiair: 'Anti-Air Fire Control: Engages both aerial and ground targets',
      role_stealth: 'Optical Camo: Untargetable by enemy ranged fire & turrets while cloaked',
      role_phase: 'Phase Drive: Ignores blast walls and chasms to advance in a straight line',
      role_mark: 'Laser Tag: Target takes +25% damage from all sources and loses stealth',
      wall_desc: 'Ballistic Blast Wall: Blocks ground movement AND direct line-of-sight gunfire',
      chasm_desc: 'Abyssal Chasm: Blocks ground movement; aerial units fly over & ranged fire shoots across',
    },
  };

  CZ.I18N = DICT;

  CZ.getLang = function () {
    const settings = CZ.Storage && CZ.Storage.get ? CZ.Storage.get().settings : null;
    return (settings && settings.lang) || 'zh-CN';
  };

  CZ.t = function (key, vars) {
    const lang = CZ.getLang();
    const table = DICT[lang] || DICT['zh-CN'];
    let text = table[key] != null ? table[key] : (DICT['zh-CN'][key] || key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      }
    }
    return text;
  };

  CZ.bi = function (zh, en) {
    return CZ.getLang() === 'en-US' && en ? en : zh;
  };
})();
