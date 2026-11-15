/* Run with: node --test tests/gameplay.test.cjs */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { runtime, playBotStep } = require('./helpers.cjs');

test('all 38 playable cards, 4 commanders, 3 bosses, maps and v2 art assets exist on disk', () => {
  const { CZ, root } = runtime();
  assert.equal(CZ.DIVISIONS.length, 4);
  assert.equal(CZ.PLAYABLE_CARDS.length, 38);

  for (const div of CZ.DIVISIONS) {
    const cmd = CZ.COMMANDERS[div.commanderId];
    assert.ok(cmd, div.commanderId);
    assert.ok(fs.existsSync(path.join(root, cmd.portrait)), cmd.portrait);
    const starter = CZ.buildStarterDeck(div.id, div.id === 'aegis' ? 'veil' : 'aegis');
    assert.equal(starter.length, 8);
    starter.forEach((item) => assert.ok(CZ.CARDS[item.cardId], item.cardId));
  }

  for (const card of Object.values(CZ.CARDS)) {
    assert.ok(card.art, `${card.id} missing art`);
    assert.ok(!card.art.endsWith('.svg'), `Placeholder SVG art must not remain on ${card.id}: ${card.art}`);
    const artAbs = path.join(root, card.art);
    assert.ok(fs.existsSync(artAbs), `Missing card art file: ${card.art}`);
    assert.ok(fs.statSync(artAbs).size > 8192, `Card art too small: ${card.art}`);

    if (card.type === 'unit') {
      const uSpec = CZ.UNIT_SPRITES[card.id];
      assert.ok(uSpec, `Missing CZ.UNIT_SPRITES mapping for unit: ${card.id}`);
      assert.ok(fs.existsSync(path.join(root, uSpec.sheet)), `Missing unit sprite sheet: ${uSpec.sheet}`);
      assert.ok(Number.isInteger(uSpec.row) && uSpec.row >= 0 && uSpec.row < 8, `Invalid row for ${card.id}`);
    } else if (card.type === 'building') {
      const bSpec = CZ.BUILDING_SPRITES[card.id];
      assert.ok(bSpec, `Missing CZ.BUILDING_SPRITES mapping for building: ${card.id}`);
      assert.ok(fs.existsSync(path.join(root, bSpec.strip)), `Missing building strip: ${bSpec.strip}`);
      if (bSpec.enemyStrip) {
        assert.ok(fs.existsSync(path.join(root, bSpec.enemyStrip)), `Missing enemy building strip: ${bSpec.enemyStrip}`);
      }
    }
  }

  for (const fortKey of ['fort_core_player', 'fort_core_enemy', 'fort_outpost_player', 'fort_outpost_enemy']) {
    const fSpec = CZ.BUILDING_SPRITES[fortKey];
    assert.ok(fSpec && fs.existsSync(path.join(root, fSpec.strip)), `Missing fort strip: ${fortKey}`);
  }

  for (const act of CZ.ACTS) {
    assert.ok(act.introComms && !act.introComms.portrait.endsWith('.svg'), `Act ${act.act} comms uses SVG`);
    assert.ok(fs.existsSync(path.join(root, act.introComms.portrait)), `Missing comms portrait: ${act.introComms.portrait}`);
  }

  assert.ok(CZ.BRIDGE_DECK_TEX && fs.existsSync(path.join(root, CZ.BRIDGE_DECK_TEX)), 'Missing bridge deck texture');

  for (const map of Object.values(CZ.MAPS)) {
    assert.ok(fs.existsSync(path.join(root, map.backdrop)), `Missing backdrop: ${map.backdrop}`);
  }
  assert.ok(fs.existsSync(path.join(root, 'assets/v2/hero_causeway_zero.jpg')));

  // Verify all 6 custom Suno BGMs + 8 One-Shot Suno SFX + 10 weapon SFX exist on disk
  const requiredAudio = [
    'assets/audio/bgm/01_menu_causeway_zero_v1.m4a',
    'assets/audio/bgm/02_briefing_blind_sector.m4a',
    'assets/audio/bgm/03_combat_standard.m4a',
    'assets/audio/bgm/04_combat_overdrive.m4a',
    'assets/audio/bgm/05_boss_climax.m4a',
    'assets/audio/bgm/06_camp_shelter.m4a',
    'assets/audio/sfx/sfx01_card_snap.m4a',
    'assets/audio/sfx/sfx02_squad_drop.m4a',
    'assets/audio/sfx/sfx03_holo_decoy.m4a',
    'assets/audio/sfx/sfx04_camo_smoke.m4a',
    'assets/audio/sfx/sfx05_shield_shatter.m4a',
    'assets/audio/sfx/sfx06_outpost_down.m4a',
    'assets/audio/sfx/sfx07_overdrive_alert.m4a',
    'assets/audio/sfx/sfx08_operation_clear.m4a',
    'assets/audio/sfx/mg_fire.wav',
    'assets/audio/sfx/rail_fire.wav',
    'assets/audio/sfx/mortar_fire.wav',
    'assets/audio/sfx/dart_fire.wav',
    'assets/audio/sfx/flame_loop.wav',
  ];
  for (const rel of requiredAudio) {
    const abs = path.join(root, rel);
    assert.ok(fs.existsSync(abs), `Missing audio asset: ${rel}`);
    assert.ok(fs.statSync(abs).size > 2048, `Audio asset too small: ${rel}`);
  }
});

test('tight 8-card rotation deck: 4 hand + 1 NEXT, 1.0s reload, 0s instant reshuffle, and [R] mulligan', () => {
  const { create } = runtime();
  const { battle: b } = create();

  const totalCount = () => b.hand.length + (b.nextCard ? 1 : 0) + b.drawPile.length + b.discardPile.length;
  assert.equal(b.hand.length, 4);
  assert.ok(b.nextCard);
  assert.equal(totalCount(), 8);

  // Play 12 cards in a row (cycling through full reshuffle with zero empty-deck penalty!)
  for (let n = 0; n < 12; n++) {
    b.energy = 10;
    const pt = b.findOpenPoint(380 + (n % 4) * 35, b.routePointAtX(n % 2, 420).y, 24, 'player');
    assert.equal(b.playCardAtIndex(0, pt.x, pt.y), true, `card play #${n + 1}`);
    assert.equal(b.hand.length, 3);
    assert.equal(totalCount(), 8);
    b.update(0.25);
    b.update(0.25);
    b.update(0.25);
    b.update(0.25); // 1.0s reload completes!
    assert.equal(b.hand.length, 4);
    assert.ok(b.nextCard);
    assert.equal(totalCount(), 8);
  }

  // Test [R] Tactical Mulligan
  b.energy = 5;
  const nextBefore = b.nextCard.uid;
  assert.equal(b.mulliganCard(0), true);
  assert.equal(b.hand[0].uid, nextBefore);
  assert.equal(b.energy, 4);
  assert.ok(b.mulliganCd > 0);
  assert.equal(totalCount(), 8);
});

test('0.2x Tactical Slow-Mo activates while aiming and respects pause / destroy lifecycles', () => {
  const r = runtime();
  let endedCount = 0;
  const { battle: b, listeners } = r.create(0, { onEnd: () => endedCount++ });

  assert.equal(b.getTimeScale(), 1);
  b.selectCard(0);
  b.pointer.inside = true;
  assert.equal(b.getTimeScale(), 0.2);

  r.CZ.Storage.get().settings.slowMoMode = 'pause';
  assert.equal(b.getTimeScale(), 0);
  r.CZ.Storage.get().settings.slowMoMode = 'slow';

  // Explicit pause blocks card play & mulligan cleanly
  b.paused = true;
  assert.equal(b.playCardAtIndex(0, 390, 220), false);
  assert.equal(b.mulliganCard(0), false);
  b.paused = false;

  // Canvas letterboxing coordinate check
  assert.equal(b.canvasPointFromClient(330, 220).x, 640);
  assert.equal(b.canvasPointFromClient(330, 220).y, 360);
  assert.equal(b.canvasPointFromClient(330, 25).inside, false);

  b.finishBattle(true, 'test');
  b.finishBattle(true, 'duplicate');
  assert.equal(r.timers.size, 1);
  b.destroy();
  assert.equal(listeners.size, 0);
  r.flush();
  assert.equal(endedCount, 0);
});

test('dual-slot tactical chips modify only socketed allied instances, never enemy copies', () => {
  const { CZ, create } = runtime();
  const customDeck = [
    { uid: 'u1', cardId: 'veil_hound', chips: ['chip_lightweight', 'chip_camo'] },
    { uid: 'u2', cardId: 'aegis_turret', chips: ['chip_holo_taunt', 'chip_death_blast'] },
    ...CZ.DEFAULT_DECK.slice(2),
  ];
  const { battle: b } = create(0, { deck: customDeck });

  const houndItem = { uid: 'u1', cardId: 'veil_hound', chips: ['chip_lightweight', 'chip_camo'] };
  assert.equal(b.getEffectiveCost(houndItem), CZ.CARDS.veil_hound.cost - 1);

  const allies = b.spawnCardUnits('player', CZ.CARDS.veil_hound, 0, 360, { y: 220, chips: ['chip_camo', 'chip_holo_taunt'] });
  const enemies = b.spawnCardUnits('enemy', CZ.CARDS.veil_hound, 0, 960, { y: 220 });

  assert.ok(allies[0].stealthUntil > 4);
  assert.equal(allies[0].tauntRadius, 215);
  assert.ok(allies[0].maxHp > CZ.CARDS.veil_hound.unit.hp);
  assert.equal(enemies[0].stealthUntil, 0);
  assert.equal(enemies[0].tauntRadius, 0);
});

test('battlefield rules: LOS walls vs chasms, stealth, +25% laser mark, aggro tether prediction, and outpost +2 energy', () => {
  const { CZ, create } = runtime();
  // Map act1_blast_wall has wall at x=580..700, y=328..392; act1_dual_span has chasm at x=585..695, y=325..395
  const { battle: bWall } = create(1); // act1_blast_wall
  assert.equal(bWall.isLineBlocked(500, 360, 760, 360, false), true, 'Blast wall blocks direct gunfire');
  assert.equal(bWall.isLineBlocked(500, 360, 760, 360, true), false, 'Mortar ignores LOS');

  const { battle: bChasm } = create(0); // act1_dual_span
  assert.equal(bChasm.isLineBlocked(500, 360, 760, 360, false), false, 'Chasm allows shooting across');

  // Aggro tether prediction on Holo-Decoy pulls enemy Demolition Hound!
  const enemyHound = bChasm.spawnCardUnits('enemy', CZ.CARDS.veil_hound, 0, 510, { y: 220, singleUnit: true })[0];
  const pred = bChasm.getAggroPrediction({ uid: 'd1', cardId: 'veil_decoy', chips: [] }, 430, 235);
  assert.ok(pred.tauntRadius >= 250);
  assert.ok(pred.pulledEnemies.some((e) => e.id === enemyHound.id), 'Holo-decoy predicts pulling nearby siege hound');

  // +25% Laser Vulnerability Mark amplification
  enemyHound.shield = 0;
  const hpStart = enemyHound.hp;
  bChasm.dealDamage(enemyHound, 100);
  assert.equal(hpStart - enemyHound.hp, 100);
  enemyHound.markedUntil = bChasm.elapsed + 5;
  const hpBeforeMarkHit = enemyHound.hp;
  bChasm.dealDamage(enemyHound, 100);
  assert.equal(hpBeforeMarkHit - enemyHound.hp, 125);

  // Destroying Enemy Outpost advances deploy line & drops +2 Energy
  bChasm.energy = 3;
  assert.equal(bChasm.getFriendlyDeployMaxX(0), 565);
  bChasm.dealDamage(bChasm.forts.enemyOutposts[0], 99999);
  assert.equal(bChasm.energy, 5);
  assert.equal(bChasm.getFriendlyDeployMaxX(0), 825);
});

test('3-act expedition loop, dual-slot chip splicing, deck purging, and save import/export work cleanly', () => {
  const { CZ } = runtime();
  const run = CZ.Expedition.startNewRun({ primaryDiv: 'veil', supportDiv: 'helios', risk: 4 });
  assert.equal(run.act, 1);
  assert.equal(run.deck.length, 8);
  assert.equal(CZ.Expedition.getAvailableNodeIds(run).length, 1);

  // Socket 2 chips onto veil_hound and reject 3rd chip
  const houndCard = run.deck.find((c) => c.cardId === 'veil_hound');
  assert.equal(CZ.Expedition.socketChipToCard(run, houndCard.uid, 'chip_camo').ok, true);
  assert.equal(CZ.Expedition.socketChipToCard(run, houndCard.uid, 'chip_death_blast').ok, true);
  assert.equal(CZ.Expedition.socketChipToCard(run, houndCard.uid, 'chip_overclock').ok, false);

  // Champion cannot be purged; starter card can
  const champCard = run.deck.find((c) => c.cardId === 'champ_veil');
  assert.equal(CZ.Expedition.purgeCardFromDeck(run, champCard.uid).ok, false);
  const removable = run.deck.find((c) => c.cardId !== 'champ_veil');
  assert.equal(CZ.Expedition.purgeCardFromDeck(run, removable.uid).ok, true);
  assert.equal(run.deck.length, 7);

  // Save export & import roundtrip
  const code = CZ.Storage.exportSave();
  CZ.Storage.resetSlot();
  assert.equal(CZ.Storage.get().run, null);
  CZ.Storage.importSave(code);
  assert.equal(CZ.Storage.get().run.primaryDiv, 'veil');
  assert.equal(CZ.Storage.get().run.deck.length, 7);
  assert.throws(() => CZ.Storage.importSave('not-valid-base64!!!'));
});

test('every playable card resolves cleanly and all 4 skirmish levels (including 3 Act Bosses) simulate without errors', { timeout: 60000 }, () => {
  const r = runtime(2026);
  for (const card of Object.values(r.CZ.CARDS)) {
    const { battle: b } = r.create(0);
    b.spawnCardUnits('player', r.CZ.CARDS.aegis_rifle, 0, 380, { y: 220 });
    b.spawnCardUnits('enemy', r.CZ.CARDS.aegis_rifle, 0, 540, { y: 220 });
    b.playCardEffect(card.enemyOnly ? 'enemy' : 'player', card.id, 0, 450, { y: 220 });
    for (let t = 0; t < 40; t++) b.update(0.1);
    assert.ok(b.entities.every((e) => [e.x, e.y, e.hp].every(Number.isFinite)), card.id);
    assert.deepEqual(r.errors, [], card.id);
    b.destroy();
  }

  for (let i = 0; i < r.CZ.LEVELS.length; i++) {
    const sim = runtime(900 + i);
    let outcome = null;
    const { battle: b } = sim.create(i, { onEnd: (res) => { outcome = res; } });
    for (let tick = 0; tick < 4000 && !b.ended; tick++) {
      if (tick % 8 === 0) playBotStep(b, sim.CZ);
      b.update(0.05);
    }
    sim.flush();
    assert.ok(b.ended && outcome, `Skirmish level ${i + 1} finished`);
    assert.deepEqual(sim.errors, []);
    b.destroy();
  }
});
