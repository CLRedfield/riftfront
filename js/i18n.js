(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  const DICT = {
    'zh-CN': {
      game_title: '零号栈桥',
      game_subtitle: '跨海栈桥即时战术卡牌护送',
      menu_prologue: '序章教学 · 引桥破障',
      menu_continue: '继续当前远征',
      menu_new_run: '编成新远征车队',
      menu_skirmish: '单局战术演习',
      menu_blackbox: '黑匣子整备库',
      menu_codex: '干员与芯片档案',
      menu_achievements: '行动记录与成就',
      menu_settings: '设置与存档管理',
      act_1_name: '第一幕 · 外环断桥',
      act_2_name: '第二幕 · 盲雾隔离带',
      act_3_name: '第三幕 · 零号主桥塔',
      hud_next: '下一张',
      hud_mulligan: '重调手牌 [R]',
      hud_command: '指挥官技能 [Q]',
      hud_slowmo: '战术缓速 0.2×',
      hud_paused: '已暂停',
      hud_deploy_hint: '点击或拖拽手牌至左侧部署区 · 悬停建筑可查看琥珀色仇恨牵引线',
      role_siege: '专攻建筑：忽略敌方士兵，直接扑向敌方前哨、工事与主中枢',
      role_taunt: '仇恨牵引：迫使范围内敌军与爆破犬改向攻击该目标',
      role_flying: '空中单位：可越过桥面断口，不受纯对地近战攻击',
      role_antiair: '对空射击：可同时打击地面与空中目标',
      role_stealth: '光学迷彩：隐匿期间不会被敌方远程单位与哨塔锁定',
      role_phase: '越障移动：直接穿过防爆墙与桥面断口直线前进',
      role_mark: '火控标记：目标受到的伤害提高 25%，并解除隐匿',
      wall_desc: '防爆墙：阻挡地面通行，同时挡住直射火力视线',
      chasm_desc: '桥面断口：阻挡地面通行，飞行单位可越过、远程单位可隔空射击',
    },
    'en-US': {
      game_title: 'CAUSEWAY ZERO',
      game_subtitle: 'Tactical Bridge Convoy Roguelite',
      menu_prologue: 'Prologue Tutorial · Approach Breach',
      menu_continue: 'Continue Expedition',
      menu_new_run: 'Start New Expedition',
      menu_skirmish: 'Skirmish Practice',
      menu_blackbox: 'Blackbox Armory',
      menu_codex: 'Operator & Chip Archive',
      menu_achievements: 'Service Record & Achievements',
      menu_settings: 'Settings & Save Slots',
      act_1_name: 'Act I · Outer Broken Span',
      act_2_name: 'Act II · Blind-Fog Quarantine',
      act_3_name: 'Act III · Central Pylon',
      hud_next: 'Next Card',
      hud_mulligan: 'Mulligan [R]',
      hud_command: 'Commander Skill [Q]',
      hud_slowmo: 'Tactical Slow-Mo 0.2×',
      hud_paused: 'Paused',
      hud_deploy_hint: 'Drag or click a card into the left Deployment Zone · Hover buildings to preview amber aggro lines',
      role_siege: 'Siege Focus: Ignores troops and heads straight for enemy structures & Core',
      role_taunt: 'Aggro Lure: Forces nearby enemies & demolition hounds to divert onto this target',
      role_flying: 'Aerial Unit: Crosses span breaches freely; untargetable by ground-only melee',
      role_antiair: 'Anti-Air Fire: Engages both aerial and ground targets',
      role_stealth: 'Optical Camo: Untargetable by enemy ranged fire & turrets while cloaked',
      role_phase: 'Phase Move: Passes straight through blast walls and span breaches',
      role_mark: 'Laser Mark: Target takes +25% damage from all sources and loses stealth',
      wall_desc: 'Blast Wall: Blocks ground movement and direct line-of-sight gunfire',
      chasm_desc: 'Span Breach: Blocks ground movement; aerial units fly over & ranged fire shoots across',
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
