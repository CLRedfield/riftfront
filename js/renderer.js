(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});
  if (!CZ.BattleEngine) return;

  const IMG_CACHE = new Map();
  const PATTERN_CACHE = new WeakMap();
  let warmedAssets = false;
  let tintCanvas = null;
  let tintCtx = null;

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function getCachedImage(src) {
    if (!src || typeof Image === 'undefined') return null;
    if (IMG_CACHE.has(src)) return IMG_CACHE.get(src);
    const img = new Image();
    img.src = src;
    IMG_CACHE.set(src, img);
    return img;
  }

  function isImageReady(img) {
    return Boolean(img && img.complete && img.naturalWidth > 0);
  }

  function warmAllBattleAssets() {
    if (warmedAssets || typeof Image === 'undefined') return;
    warmedAssets = true;
    if (CZ.BRIDGE_DECK_TEX) getCachedImage(CZ.BRIDGE_DECK_TEX);
    for (const map of Object.values(CZ.MAPS || {})) {
      if (map.backdrop) getCachedImage(map.backdrop);
    }
    for (const spec of Object.values(CZ.UNIT_SPRITES || {})) {
      if (spec.sheet) getCachedImage(spec.sheet);
    }
    for (const spec of Object.values(CZ.BUILDING_SPRITES || {})) {
      if (spec.sheet) getCachedImage(spec.sheet);
      if (spec.enemySheet) getCachedImage(spec.enemySheet);
      if (spec.strip) getCachedImage(spec.strip);
      if (spec.enemyStrip) getCachedImage(spec.enemyStrip);
    }
  }

  function getTintBuffer(w, h) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const bw = Math.max(256, Math.ceil(w));
    const bh = Math.max(256, Math.ceil(h));
    if (!tintCanvas) {
      tintCanvas = document.createElement('canvas');
      tintCanvas.width = bw;
      tintCanvas.height = bh;
      tintCtx = tintCanvas.getContext && tintCanvas.getContext('2d');
    } else if (tintCanvas.width < bw || tintCanvas.height < bh) {
      tintCanvas.width = bw;
      tintCanvas.height = bh;
    }
    if (!tintCtx || typeof tintCtx.clearRect !== 'function') return null;
    return { canvas: tintCanvas, ctx: tintCtx };
  }

  function drawSpriteWithHitFlash(ctx, img, sx, sy, sw, sh, dx, dy, dw, dh, flashAmount, flashColor) {
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    if (flashAmount <= 0.08) return;
    const buf = getTintBuffer(dw + 4, dh + 4);
    if (!buf) return;
    const bctx = buf.ctx;
    const pw = Math.ceil(dw);
    const ph = Math.ceil(dh);
    bctx.save();
    bctx.globalCompositeOperation = 'source-over';
    bctx.clearRect(0, 0, pw + 2, ph + 2);
    bctx.drawImage(img, sx, sy, sw, sh, 0, 0, pw, ph);
    bctx.globalCompositeOperation = 'source-atop';
    bctx.fillStyle = flashColor || '#ffffff';
    bctx.fillRect(0, 0, pw, ph);
    bctx.restore();

    ctx.save();
    ctx.globalAlpha *= Math.min(0.82, flashAmount * 0.85);
    ctx.drawImage(buf.canvas, 0, 0, pw, ph, dx, dy, dw, dh);
    ctx.restore();
  }

  function hexPolygon(ctx, cx, cy, r, sides = 6, rot = 0) {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = rot + (i / sides) * Math.PI * 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  const proto = CZ.BattleEngine.prototype;

  proto.render = function () {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.save !== 'function') return;

    warmAllBattleAssets();

    ctx.save();
    ctx.clearRect(0, 0, this.width, this.height);

    // Optional camera screen shake
    if (this.shakeTime > 0) {
      const sx = (Math.random() * 2 - 1) * this.shakeMag;
      const sy = (Math.random() * 2 - 1) * this.shakeMag;
      ctx.translate(sx, sy);
    }

    this.drawBackdropAndDeck(ctx);
    this.drawDeploymentZone(ctx);
    this.drawObstacles(ctx);
    this.drawHazardsAndBeams(ctx, 'ground');
    this.drawAllEntities(ctx);
    this.drawProjectiles(ctx);
    this.drawHazardsAndBeams(ctx, 'air');
    this.drawParticlesAndText(ctx);
    this.drawPlacementOverlay(ctx);
    this.drawInspectedHighlight(ctx);

    // Bullet-Time vignette border when aiming in 0.2x Slow-Mo
    const scale = this.getTimeScale();
    if (!this.paused && !this.ended && this.selectedIndex !== null && scale < 0.95) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.55)';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, this.width - 4, this.height - 4);
      ctx.fillStyle = 'rgba(8, 16, 26, 0.84)';
      ctx.fillRect(this.width / 2 - 132, 14, 264, 26);
      ctx.strokeStyle = '#38e8ff';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(this.width / 2 - 132, 14, 264, 26);
      ctx.fillStyle = '#38e8ff';
      ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(scale === 0 ? '⏸ 战术暂停 · 瞄准部署' : '◈ 战术缓速 0.2× · 瞄准部署', this.width / 2, 31);
      ctx.restore();
    }

    ctx.restore();
  };

  proto.drawBackdropAndDeck = function (ctx) {
    const accent = this.map.accent || '#38e8ff';

    // 1. Deep Atmospheric Act Backdrop (Abyss below the Causeway)
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, this.width, this.height);

    const bgImg = getCachedImage(this.map.backdrop);
    if (isImageReady(bgImg)) {
      ctx.save();
      ctx.globalAlpha = 0.44;
      ctx.drawImage(bgImg, 0, 0, this.width, this.height);
      ctx.restore();
    }

    // Atmospheric abyss vignette so the horizontal armored bridge span pops in 3D relief
    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, 'rgba(6, 9, 15, 0.82)');
    grad.addColorStop(0.14, 'rgba(9, 14, 22, 0.38)');
    grad.addColorStop(0.86, 'rgba(9, 14, 22, 0.38)');
    grad.addColorStop(1, 'rgba(5, 8, 14, 0.88)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    const deckLeft = 52;
    const deckRight = this.width - 52;
    const deckW = deckRight - deckLeft;
    const deckTop = 78;
    const deckBottom = this.height - 78;
    const deckH = deckBottom - deckTop;

    // 2. 3D Under-Bridge Steel Girder Fascia & Support Piers (gives unmistakable bridge elevation!)
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
    ctx.fillRect(deckLeft + 6, deckBottom, deckW - 12, 34);

    const skirtH = 22;
    const skirtGrad = ctx.createLinearGradient(0, deckBottom, 0, deckBottom + skirtH);
    skirtGrad.addColorStop(0, '#182230');
    skirtGrad.addColorStop(0.5, '#0d131c');
    skirtGrad.addColorStop(1, '#06090f');
    ctx.fillStyle = skirtGrad;
    ctx.fillRect(deckLeft, deckBottom, deckW, skirtH);

    ctx.strokeStyle = 'rgba(130, 158, 188, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(deckLeft, deckBottom, deckW, skirtH);

    // Diagonal steel truss cross-bracing along bridge underside
    ctx.strokeStyle = 'rgba(110, 138, 168, 0.18)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let tx = deckLeft; tx < deckRight - 24; tx += 48) {
      ctx.moveTo(tx, deckBottom + 1);
      ctx.lineTo(Math.min(deckRight, tx + 24), deckBottom + skirtH - 1);
      ctx.lineTo(Math.min(deckRight, tx + 48), deckBottom + 1);
    }
    ctx.stroke();

    // Heavy structural bridge piers descending into the abyss
    for (const px of [190, 490, 790, 1090]) {
      ctx.fillStyle = '#0c121a';
      ctx.fillRect(px - 22, deckBottom + skirtH, 44, this.height - (deckBottom + skirtH));
      ctx.fillStyle = 'rgba(148, 174, 202, 0.14)';
      ctx.fillRect(px - 18, deckBottom + skirtH, 6, this.height - (deckBottom + skirtH));
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.45;
      ctx.fillRect(px - 8, deckBottom + 7, 16, 4);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // 3. Industrial Steel Causeway Deck Plate (Seamless Tiled Armor Texture + Act Glaze)
    ctx.save();
    ctx.beginPath();
    ctx.rect(deckLeft, deckTop, deckW, deckH);
    ctx.clip();

    ctx.fillStyle = this.map.deckTint || '#18202a';
    ctx.fillRect(deckLeft, deckTop, deckW, deckH);

    const deckImg = getCachedImage(CZ.BRIDGE_DECK_TEX || 'assets/map_bg/rift_bridge_deck_v162.png');
    if (isImageReady(deckImg)) {
      const tileW = 288;
      const tileH = 288;
      ctx.globalAlpha = 0.88;
      for (let ty = deckTop; ty < deckBottom; ty += tileH) {
        for (let tx = deckLeft; tx < deckRight; tx += tileW) {
          ctx.drawImage(deckImg, tx, ty, tileW, tileH);
        }
      }
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = this.map.deckTint || '#18202a';
      ctx.fillRect(deckLeft, deckTop, deckW, deckH);
      ctx.globalAlpha = 1;
    }

    // Subtle structural expansion joints & inner guardrail ambient occlusion
    ctx.strokeStyle = 'rgba(176, 204, 232, 0.09)';
    ctx.lineWidth = 1;
    for (let gx = 128; gx < deckRight - 40; gx += 96) {
      ctx.beginPath();
      ctx.moveTo(gx, deckTop + 10);
      ctx.lineTo(gx, deckBottom - 10);
      ctx.stroke();
    }

    const edgeShadeTop = ctx.createLinearGradient(0, deckTop, 0, deckTop + 28);
    edgeShadeTop.addColorStop(0, 'rgba(4, 7, 12, 0.72)');
    edgeShadeTop.addColorStop(1, 'rgba(4, 7, 12, 0)');
    ctx.fillStyle = edgeShadeTop;
    ctx.fillRect(deckLeft, deckTop, deckW, 28);

    const edgeShadeBot = ctx.createLinearGradient(0, deckBottom - 28, 0, deckBottom);
    edgeShadeBot.addColorStop(0, 'rgba(4, 7, 12, 0)');
    edgeShadeBot.addColorStop(1, 'rgba(4, 7, 12, 0.72)');
    ctx.fillStyle = edgeShadeBot;
    ctx.fillRect(deckLeft, deckBottom - 28, deckW, 28);
    ctx.restore();

    // Outer steel deck frame border
    ctx.strokeStyle = '#090d14';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(deckLeft, deckTop, deckW, deckH);

    // 4. Top & Bottom Armored Hazard Guardrails + Strobe Beacons
    for (const gy of [deckTop, deckBottom - 10]) {
      ctx.fillStyle = '#0f151e';
      ctx.fillRect(deckLeft, gy, deckW, 10);
      ctx.fillStyle = 'rgba(180, 204, 228, 0.18)';
      ctx.fillRect(deckLeft, gy + (gy === deckTop ? 8 : 0), deckW, 2);

      ctx.fillStyle = 'rgba(255, 157, 0, 0.55)';
      for (let hx = deckLeft + 14; hx < deckRight - 24; hx += 38) {
        ctx.fillRect(hx, gy + 3, 16, 4);
      }
      // Periodic navigation beacons
      ctx.fillStyle = accent;
      for (let bx = deckLeft + 70; bx < deckRight - 50; bx += 190) {
        ctx.fillRect(bx, gy + 2, 6, 6);
      }
    }

    // Center Zero-Line tactical divider
    ctx.save();
    ctx.strokeStyle = 'rgba(220, 238, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(this.width / 2, deckTop + 14);
    ctx.lineTo(this.width / 2, deckBottom - 14);
    ctx.stroke();
    ctx.restore();

    // 5. Luminous Dual-Rail Tactical Lane Tracks
    for (let i = 0; i < this.routeCount; i++) {
      const pts = this.lanes[i];
      ctx.save();
      ctx.strokeStyle = 'rgba(12, 20, 30, 0.44)';
      ctx.lineWidth = 52;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      ctx.strokeStyle = 'rgba(56, 232, 255, 0.11)';
      ctx.lineWidth = 40;
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      ctx.strokeStyle = 'rgba(226, 240, 255, 0.22)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    }
  };

  proto.drawDeploymentZone = function (ctx) {
    const selectedItem = this.selectedIndex !== null ? this.hand[this.selectedIndex] : null;
    const selectedCard = selectedItem ? CZ.CARDS[selectedItem.cardId] : null;
    const isUnitOrBld = selectedCard && selectedCard.type !== 'spell';

    const bandH = (this.height - 176) / this.routeCount;
    for (let lane = 0; lane < this.routeCount; lane++) {
      const maxX = this.getFriendlyDeployMaxX(lane);
      const y0 = 88 + lane * bandH;

      ctx.save();
      if (isUnitOrBld) {
        ctx.fillStyle = maxX > 600 ? 'rgba(46, 230, 166, 0.12)' : 'rgba(56, 232, 255, 0.10)';
        ctx.fillRect(125, y0 + 2, maxX - 125, bandH - 4);
      }

      // Always-visible crisp frontier line!
      ctx.strokeStyle = isUnitOrBld
        ? (maxX > 600 ? 'rgba(46, 230, 166, 0.88)' : 'rgba(56, 232, 255, 0.88)')
        : (maxX > 600 ? 'rgba(46, 230, 166, 0.38)' : 'rgba(56, 232, 255, 0.30)');
      ctx.lineWidth = isUnitOrBld ? 2.5 : 1.5;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(maxX, y0 + 4);
      ctx.lineTo(maxX, y0 + bandH - 4);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = maxX > 600 ? 'rgba(46, 230, 166, 0.82)' : 'rgba(56, 232, 255, 0.62)';
      ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(maxX > 600 ? '▲ 已前推部署线' : '部署前沿', maxX - 6, y0 + 15);
      ctx.restore();
    }

    // Building count pill on deck corner
    const bCount = this.entities.filter((e) => e.alive && e.side === 'player' && e.isBuilding && !e.isFort).length;
    ctx.save();
    ctx.fillStyle = 'rgba(9, 14, 22, 0.88)';
    ctx.fillRect(62, 52, 156, 21);
    ctx.strokeStyle = bCount >= this.maxPlayerBuildings ? '#ff9d00' : 'rgba(56, 232, 255, 0.5)';
    ctx.strokeRect(62, 52, 156, 21);
    ctx.fillStyle = bCount >= this.maxPlayerBuildings ? '#ffbe3b' : '#c6d8ec';
    ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`工事在场: ${bCount} / ${this.maxPlayerBuildings}`, 70, 66);
    ctx.restore();
  };

  proto.drawObstacles = function (ctx) {
    for (const obs of this.map.obstacles || []) {
      ctx.save();
      if (obs.kind === 'wall') {
        // 1:1 Hitbox 3D Armored Ballistic Blast Bulkhead (Blocks LOS & Ground)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
        ctx.fillRect(obs.x + 4, obs.y + 6, obs.w, obs.h);

        ctx.fillStyle = '#1b232e';
        ctx.fillRect(obs.x, obs.y, obs.w, obs.h);

        // Raised armor roof plate
        const roofH = Math.max(14, obs.h - 14);
        ctx.fillStyle = '#323e4e';
        ctx.fillRect(obs.x + 3, obs.y + 3, obs.w - 6, roofH);

        // Specular steel top highlight & armor buttresses
        ctx.fillStyle = '#53657c';
        ctx.fillRect(obs.x + 4, obs.y + 4, obs.w - 8, 5);
        ctx.fillStyle = '#232c38';
        for (let bx = obs.x + 18; bx < obs.x + obs.w - 14; bx += 28) {
          ctx.fillRect(bx, obs.y + 6, 6, roofH - 6);
        }

        // Bottom hazard caution skirt + corner amber beacons
        ctx.fillStyle = '#10151d';
        ctx.fillRect(obs.x + 2, obs.y + obs.h - 10, obs.w - 4, 8);
        ctx.fillStyle = '#ff9d00';
        for (let sx = obs.x + 8; sx < obs.x + obs.w - 12; sx += 18) {
          ctx.fillRect(sx, obs.y + obs.h - 8, 9, 4);
        }
        ctx.fillStyle = '#ffbe3b';
        ctx.fillRect(obs.x + 4, obs.y + 4, 5, 5);
        ctx.fillRect(obs.x + obs.w - 9, obs.y + 4, 5, 5);

        ctx.strokeStyle = '#070a10';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);

        // Crisp readable badge
        ctx.fillStyle = 'rgba(9, 13, 20, 0.84)';
        ctx.fillRect(obs.x + 6, obs.y + obs.h / 2 - 10, obs.w - 12, 18);
        ctx.fillStyle = '#f0f6fc';
        ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🧱 防爆墙·挡弹', obs.x + obs.w / 2, obs.y + obs.h / 2 + 3);
      } else {
        // 1:1 Hitbox Torn-Steel Abyssal Chasm (Flyable & Shoot-over!)
        ctx.fillStyle = '#04070c';
        ctx.fillRect(obs.x, obs.y, obs.w, obs.h);

        // Sunken inner rim wall (gives 3D pit depth)
        ctx.fillStyle = '#141d28';
        ctx.fillRect(obs.x + 2, obs.y + 2, obs.w - 4, 10);

        // Subtle abyssal energy glow rising from below
        const chasmGrad = ctx.createRadialGradient(
          obs.x + obs.w / 2, obs.y + obs.h / 2, 4,
          obs.x + obs.w / 2, obs.y + obs.h / 2, Math.max(obs.w, obs.h) * 0.65
        );
        chasmGrad.addColorStop(0, 'rgba(56, 232, 255, 0.16)');
        chasmGrad.addColorStop(1, 'rgba(4, 7, 12, 0)');
        ctx.fillStyle = chasmGrad;
        ctx.fillRect(obs.x, obs.y, obs.w, obs.h);

        // Exposed under-bridge steel cross-girders
        ctx.strokeStyle = 'rgba(84, 118, 152, 0.34)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(obs.x + 4, obs.y + 4);
        ctx.lineTo(obs.x + obs.w - 4, obs.y + obs.h - 4);
        ctx.moveTo(obs.x + obs.w - 4, obs.y + 4);
        ctx.lineTo(obs.x + 4, obs.y + obs.h - 4);
        ctx.moveTo(obs.x + obs.w / 2, obs.y + 2);
        ctx.lineTo(obs.x + obs.w / 2, obs.y + obs.h - 2);
        ctx.stroke();

        // Crisp cyan hazard rim
        ctx.strokeStyle = 'rgba(56, 232, 255, 0.58)';
        ctx.lineWidth = 2;
        ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);

        ctx.fillStyle = 'rgba(6, 11, 18, 0.82)';
        ctx.fillRect(obs.x + 6, obs.y + obs.h / 2 - 10, obs.w - 12, 18);
        ctx.fillStyle = '#7ce8ff';
        ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('✈ 断口·可隔射', obs.x + obs.w / 2, obs.y + obs.h / 2 + 3);
      }
      ctx.restore();
    }
  };

  proto.drawHazardsAndBeams = function (ctx, layer) {
    if (layer === 'ground') {
      for (const h of this.hazardVisuals) {
        const rem = clamp((h.expiresAt - this.elapsed) / (h.duration || 1), 0, 1);
        ctx.save();
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.radius, 0, Math.PI * 2);
        if (h.kind === 'telegraph') {
          ctx.fillStyle = 'rgba(255, 62, 96, 0.16)';
          ctx.fill();
          ctx.strokeStyle = h.color || '#ff3b5c';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([8, 6]);
          ctx.stroke();
          // Shrinking inner lock circle
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(h.x, h.y, h.radius * (1 - rem * 0.75), 0, Math.PI * 2);
          ctx.strokeStyle = h.color || '#ff3b5c';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('⚠ 高危轰击预警', h.x, h.y + 4);
        } else {
          ctx.strokeStyle = h.color || '#38e8ff';
          ctx.globalAlpha = rem * 0.85;
          ctx.lineWidth = 3;
          ctx.stroke();
        }
        ctx.restore();
      }
    } else {
      for (const b of this.beamVisuals) {
        ctx.save();
        ctx.strokeStyle = b.color || '#38e8ff';
        ctx.lineWidth = (b.width || 5) + 4;
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.28;
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();

        ctx.globalAlpha = 0.9;
        ctx.lineWidth = b.width || 5;
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, (b.width || 5) * 0.36);
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();
        ctx.restore();
      }
    }
  };

  proto.drawAllEntities = function (ctx) {
    // Draw ground units & buildings sorted by y, then flying units on top!
    const alive = this.entities.filter((e) => e.alive);
    const ground = alive.filter((e) => !e.flying).sort((a, b) => a.y - b.y);
    const air = alive.filter((e) => e.flying).sort((a, b) => a.y - b.y);

    for (const e of ground) {
      if (e.isBuilding) this.drawBuildingEntity(ctx, e);
      else this.drawUnitEntity(ctx, e);
    }
    for (const e of air) {
      this.drawUnitEntity(ctx, e);
    }
  };

  proto.drawBuildingEntity = function (ctx, e) {
    const isPlayer = e.side === 'player';
    const divColor = isPlayer ? (CZ.DIVISION_MAP[e.division]?.color || '#38e8ff') : '#ff3b5c';
    const stealthed = e.stealthUntil > this.elapsed;

    const specKey = e.isFort
      ? (e.fortType === 'core'
          ? (isPlayer ? 'fort_core_player' : 'fort_core_enemy')
          : (isPlayer ? 'fort_outpost_player' : 'fort_outpost_enemy'))
      : e.cardId;
    const spec = (CZ.BUILDING_SPRITES && CZ.BUILDING_SPRITES[specKey]) || null;
    const sheetPath = spec
      ? (!isPlayer && spec.enemySheet
          ? spec.enemySheet
          : !isPlayer && spec.enemyStrip
            ? spec.enemyStrip
            : spec.sheet || spec.strip)
      : null;
    const sheetRow = spec
      ? (!isPlayer && spec.enemyRow !== undefined ? spec.enemyRow : spec.row || 0)
      : 0;
    const stripImg = getCachedImage(sheetPath);

    ctx.save();
    if (stealthed) ctx.globalAlpha = 0.48;

    // 1. Ground Contact Shadow & Perspective IFF Tactical Pad
    const padRx = e.radius * (e.isFort ? 1.28 : 1.18);
    const padRy = padRx * 0.62;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 6, padRx + 4, padRy + 3, 0, 0, Math.PI * 2);
    ctx.fill();

    // IFF Base Ring (Cyan/Division for Ally, Crimson for Enemy)
    ctx.fillStyle = isPlayer ? 'rgba(24, 38, 54, 0.72)' : 'rgba(56, 18, 28, 0.76)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 4, padRx, padRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = e.isFort ? 2.6 : 2;
    ctx.strokeStyle = divColor;
    ctx.stroke();

    // Subtle taunt pulse ring on Holo-Decoy
    if (e.turretKind === 'decoy' && e.tauntRadius > 0) {
      const pulse = (this.elapsed * 78) % e.tauntRadius;
      ctx.strokeStyle = 'rgba(192, 110, 255, 0.34)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(e.x, e.y, pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Lifetime remaining arc for non-fort buildings
    if (!e.isFort && e.lifetime) {
      const hpFrac = clamp(e.hp / Math.max(1, e.maxHp), 0, 1);
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + 4, padRx + 4, padRy + 3, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpFrac);
      ctx.strokeStyle = divColor;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    let topBarY = e.y - e.radius - 14;

    // 2. Render 4-Frame Animated Isometric Structure Sprite (V2 1024x1024 4x4 sheet, 256x256 cell)
    if (spec && isImageReady(stripImg)) {
      const frame = e.recoil > 0.35
        ? 2
        : e.recoil > 0.08
          ? 3
          : Math.floor(this.elapsed * 3.6 + e.id * 0.7) % 4;
      const cols = spec.cols || 4;
      const rows = spec.rows || (stripImg.naturalHeight > stripImg.naturalWidth * 0.5 ? 4 : 1);
      const cellW = Math.floor((stripImg.naturalWidth || 1024) / cols);
      const cellH = Math.floor((stripImg.naturalHeight || rows * 256) / rows);
      const inset = 2;
      const sx = frame * cellW + inset;
      const sy = sheetRow * cellH + inset;
      const sw = cellW - inset * 2;
      const sh = cellH - inset * 2;
      const drawSize = spec.size || 78;
      const kick = (e.recoil || 0) * 3.5;
      const ang = e.turretAngle !== undefined ? e.turretAngle : (isPlayer ? 0 : Math.PI);
      const kickX = -Math.cos(ang) * kick;
      const kickY = -Math.sin(ang) * kick * 0.5;
      const anchorY = e.y - drawSize * 0.22 + (spec.yOffset || 0) + kickY;

      ctx.save();
      ctx.translate(e.x + kickX, anchorY);
      if (!isPlayer && spec.flipEnemy) {
        ctx.scale(-1, 1);
      }
      drawSpriteWithHitFlash(
        ctx,
        stripImg,
        sx, sy, sw, sh,
        -drawSize / 2, -drawSize / 2, drawSize, drawSize,
        e.hitFlash || 0,
        '#ffffff'
      );
      ctx.restore();

      // Crisp muzzle spark when turret/fort fires
      if ((e.recoil || 0) > 0.55 && (e.damage || 0) > 0) {
        const mx = e.x + Math.cos(ang) * (drawSize * 0.36);
        const my = anchorY - 4 + Math.sin(ang) * (drawSize * 0.22);
        ctx.save();
        ctx.fillStyle = isPlayer ? '#fff4cc' : '#ff9eb0';
        ctx.beginPath();
        ctx.arc(mx, my, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      topBarY = Math.max(16, anchorY - drawSize * 0.42 - 4);
    } else {
      // Headless / pre-load geometric fallback
      const sides = e.isFort && e.fortType === 'core' ? 8 : 6;
      hexPolygon(ctx, e.x, e.y, e.radius, sides, Math.PI / sides);
      ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : (isPlayer ? '#1e2836' : '#2b1b24');
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = divColor;
      ctx.stroke();
    }

    // 3. Hexagonal Shield Dome & Laser Mark Overlays
    if (e.shield > 0) {
      hexPolygon(ctx, e.x, e.y - 2, e.radius + 7, 6, this.elapsed * 0.4);
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.82)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    if (e.markedUntil > this.elapsed) {
      ctx.save();
      ctx.translate(e.x, e.y - 4);
      ctx.rotate(this.elapsed * 2.4);
      ctx.strokeStyle = '#ff3e7f';
      ctx.lineWidth = 2;
      const mr = e.radius + 8;
      ctx.strokeRect(-mr, -mr, mr * 2, mr * 2);
      ctx.restore();
    }

    this.drawEntityStatusAndBars(ctx, e, topBarY);
    ctx.restore();
  };

  proto.drawUnitEntity = function (ctx, e) {
    const isPlayer = e.side === 'player';
    const accent = isPlayer ? (CZ.DIVISION_MAP[e.division]?.color || '#38e8ff') : '#ff3b5c';
    const stealthed = e.stealthUntil > this.elapsed;

    // Detect real walking vs stationary combat/idle via walkPhase delta
    if (e._lastWalkPhase !== e.walkPhase) {
      e._lastWalkPhase = e.walkPhase;
      e._movingUntil = this.elapsed + 0.12;
    }
    const isMoving = this.elapsed < (e._movingUntil || 0);

    const bob = e.flying
      ? Math.sin(this.elapsed * 5.2 + e.id) * 3.5
      : isMoving
        ? -Math.abs(Math.sin((e.walkPhase || 0) * 1.1)) * 2.8
        : Math.sin(this.elapsed * 2.8 + e.id) * 0.8;
    const drawY = e.y + (e.flying ? -18 + bob : bob);

    const spec = (CZ.UNIT_SPRITES && CZ.UNIT_SPRITES[e.cardId]) || null;
    const sheetImg = spec ? getCachedImage(spec.sheet) : null;
    const card = CZ.CARDS[e.cardId];
    const isHeroOrBoss = Boolean(e.isBoss || e.chassis === 'commander' || (card && card.rarity === 'flagship'));

    ctx.save();

    // 1. Ground Shadow & Perspective IFF Ring on the Bridge Deck (stays at ground e.y!)
    const ringRx = Math.max(12, e.radius * 1.18);
    const ringRy = ringRx * 0.56;

    ctx.fillStyle = e.flying ? 'rgba(0, 0, 0, 0.34)' : 'rgba(0, 0, 0, 0.48)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 5, ringRx + 2, ringRy + 1.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Unmistakable Friend-or-Foe Ground Ring
    ctx.save();
    if (stealthed) ctx.globalAlpha = 0.42;
    ctx.fillStyle = isPlayer ? 'rgba(46, 230, 166, 0.14)' : 'rgba(255, 59, 92, 0.22)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y + 3, ringRx, ringRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = isHeroOrBoss ? 2.4 : 1.8;
    ctx.strokeStyle = isPlayer ? accent : '#ff3b5c';
    ctx.stroke();

    // Rotating outer command halo for Champions, Flagships & Act Bosses!
    if (isHeroOrBoss) {
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = e.isBoss ? 2.4 : 1.6;
      ctx.strokeStyle = e.isBoss ? '#ff3b5c' : accent;
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + 3, ringRx + 6, ringRy + 3.5, 0, this.elapsed * 0.8, this.elapsed * 0.8 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // 2. Optical Camo Stealth Shimmer
    if (stealthed) {
      ctx.save();
      ctx.strokeStyle = 'rgba(192, 110, 255, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(e.x, drawY - 4, e.radius + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 0.48;
    }

    const lunge = (e.attackAnim || 0) * 4.5;
    const lungeX = Math.cos(e.facing || 0) * lunge;
    const lungeY = Math.sin(e.facing || 0) * lunge * 0.55;
    let topBarY = drawY - e.radius - 12;

    // 3. Render 4-Frame Animated Chibi Anime Sprite (V2 1024x1024 4x4 sheet, 256x256 cell)
    if (spec && isImageReady(sheetImg)) {
      const walkCycle = [0, 1, 3, 1];
      const col = (e.attackAnim || 0) > 0.42
        ? 2
        : (e.attackAnim || 0) > 0.08
          ? 3
          : isMoving
            ? walkCycle[Math.floor((e.walkPhase || 0) * 1.15) % 4]
            : (Math.floor(this.elapsed * 2.2 + e.id * 0.7) % 2 === 0 ? 0 : 3);

      const cols = spec.cols || 4;
      const rows = spec.rows || 4;
      const cellW = Math.floor((sheetImg.naturalWidth || 1024) / cols);
      const cellH = Math.floor((sheetImg.naturalHeight || 1024) / rows);
      const inset = 2;
      const sx = col * cellW + inset;
      const sy = (spec.row || 0) * cellH + inset;
      const sw = cellW - inset * 2;
      const sh = cellH - inset * 2;

      const drawSize = Math.round(54 * (spec.scale || 1.0));
      const anchorX = e.x + lungeX;
      const anchorY = drawY - drawSize * 0.34 + (spec.yOffset || 0) + lungeY;

      const cosF = Math.cos(e.facing !== undefined ? e.facing : (isPlayer ? 0 : Math.PI));
      const faceLeft = Math.abs(cosF) > 0.05 ? cosF < 0 : !isPlayer;

      ctx.save();
      ctx.translate(anchorX, anchorY);
      if (faceLeft) {
        ctx.scale(-1, 1);
      }
      drawSpriteWithHitFlash(
        ctx,
        sheetImg,
        sx, sy, sw, sh,
        -drawSize / 2, -drawSize / 2, drawSize, drawSize,
        e.hitFlash || 0,
        '#ffffff'
      );
      ctx.restore();

      topBarY = Math.max(14, anchorY - drawSize * 0.42 - 3);
    } else {
      // Graceful geometric fallback (for headless tests or pre-load frame)
      ctx.save();
      ctx.translate(e.x + lungeX, drawY + lungeY);
      ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : (isPlayer ? '#dce5ef' : '#2d222b');
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 4. Tactical Shield Hex Barrier, Laser Vulnerability Reticle & Stun Halo
    if (e.shield > 0) {
      hexPolygon(ctx, e.x, drawY - 4, e.radius + 6, 6, this.elapsed * 0.5);
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.85)';
      ctx.lineWidth = 1.9;
      ctx.stroke();
    }

    if (e.markedUntil > this.elapsed) {
      ctx.save();
      ctx.translate(e.x, drawY - 4);
      ctx.rotate(this.elapsed * 2.6);
      ctx.strokeStyle = '#ff3e7f';
      ctx.lineWidth = 2;
      const mr = e.radius + 8;
      ctx.strokeRect(-mr, -mr, mr * 2, mr * 2);
      ctx.restore();
    }

    if (e.stunnedUntil > this.elapsed) {
      ctx.save();
      ctx.strokeStyle = '#ffd24c';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.ellipse(e.x, topBarY - 6, 12, 5, 0, this.elapsed * 5, this.elapsed * 5 + Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    this.drawEntityStatusAndBars(ctx, e, topBarY);
    ctx.restore();
  };

  proto.drawEntityStatusAndBars = function (ctx, e, barY) {
    const isPlayer = e.side === 'player';
    const barW = e.isBoss ? 74 : Math.max(28, e.radius * 2.2);
    const barH = e.isBoss ? 6 : 4.5;
    const x0 = e.x - barW / 2;

    // HP Bar background
    ctx.fillStyle = 'rgba(5, 8, 14, 0.9)';
    ctx.fillRect(x0 - 1, barY - 1, barW + 2, barH + 2);

    // HP fill
    const hpRatio = clamp(e.hp / Math.max(1, e.maxHp), 0, 1);
    ctx.fillStyle = isPlayer ? '#2ee6a6' : (e.isBoss ? '#ff2a55' : '#ff4d6d');
    ctx.fillRect(x0, barY, barW * hpRatio, barH);

    // Shield over-bar
    if (e.shield > 0) {
      const shRatio = clamp(e.shield / Math.max(180, e.maxShield || 240), 0.08, 1);
      ctx.fillStyle = '#38e8ff';
      ctx.fillRect(x0, barY - 4, barW * shRatio, 2.5);
    }

    // Boss nameplate directly above Boss HP bar!
    if (e.isBoss) {
      const card = CZ.CARDS[e.cardId];
      if (card) {
        ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(5, 8, 14, 0.95)';
        ctx.lineWidth = 3;
        ctx.strokeText(`☠ ${card.name}`, e.x, barY - 7);
        ctx.fillStyle = '#ff9eb0';
        ctx.fillText(`☠ ${card.name}`, e.x, barY - 7);
      }
    }

    // Micro Role & Status Badges (Siege-Only / Flying / Stealth / Mark / Stun)
    const badges = [];
    if (e.targetMode === 'buildings') badges.push({ txt: '拆', bg: '#ff9d00' });
    if (e.flying) badges.push({ txt: '空', bg: '#38e8ff' });
    if (e.stealthUntil > this.elapsed) badges.push({ txt: '隐', bg: '#c06eff' });
    if (e.markedUntil > this.elapsed) badges.push({ txt: '易伤', bg: '#ff3e7f' });
    if (e.stunnedUntil > this.elapsed) badges.push({ txt: '眩', bg: '#ffd24c' });

    if (badges.length > 0) {
      let bx = x0 + barW + 3;
      ctx.font = 'bold 9px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      for (const b of badges.slice(0, 2)) {
        const tw = b.txt.length * 9 + 4;
        ctx.fillStyle = b.bg;
        ctx.fillRect(bx, barY - 3, tw, 10);
        ctx.fillStyle = '#070a0f';
        ctx.fillText(b.txt, bx + 2, barY + 5);
        bx += tw + 2;
      }
    }
  };

  proto.drawProjectiles = function (ctx) {
    for (const p of this.projectiles) {
      ctx.save();
      const ang = Math.atan2(p.ty - p.y, p.tx - p.x);
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      if (p.arc) {
        // Glowing artillery mortar shell + smoke trail
        ctx.fillStyle = 'rgba(255, 157, 0, 0.35)';
        ctx.fillRect(-14, -3.5, 14, 7);
        ctx.fillStyle = '#ff9d00';
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff4d2';
        ctx.beginPath();
        ctx.arc(1, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // High-velocity plasma/coil tracer bolt
        ctx.fillStyle = p.color || '#38e8ff';
        ctx.globalAlpha = 0.35;
        ctx.fillRect(-12, -3.5, 22, 7);
        ctx.globalAlpha = 1;
        ctx.fillRect(-8, -2, 16, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-1, -1, 8, 2);
      }
      ctx.restore();
    }
  };

  proto.drawParticlesAndText = function (ctx) {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      ctx.restore();
    }

    for (const ft of this.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      ctx.font = 'bold 13px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(5, 8, 14, 0.92)';
      ctx.lineWidth = 3.5;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color || '#ffffff';
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  };

  /**
   * Signature Arknights Tactical Placement Overlay:
   * Draws Attack Range, Taunt Ring, LOS Blast-Wall Warnings, Ghost Sprite Preview, AND Live Amber Aggro Tethers (`!`)!
   */
  proto.drawPlacementOverlay = function (ctx) {
    if (this.selectedIndex === null || !this.pointer.inside) return;
    const item = this.hand[this.selectedIndex];
    if (!item) return;
    const card = CZ.CARDS[item.cardId];
    if (!card) return;

    const px = this.pointer.x;
    const py = this.pointer.y;
    const check = this.getPlacementPreview(this.selectedIndex, px, py);
    const pred = this.getAggroPrediction(item, px, py);
    const affordable = this.energy + 1e-6 >= this.getEffectiveCost(item);
    const valid = check.ok && affordable;

    ctx.save();

    if (pred && pred.kind === 'spell') {
      ctx.beginPath();
      ctx.arc(px, py, pred.radius, 0, Math.PI * 2);
      ctx.fillStyle = valid ? 'rgba(56, 232, 255, 0.14)' : 'rgba(255, 77, 109, 0.16)';
      ctx.fill();
      ctx.strokeStyle = valid ? (card.spell?.color || '#38e8ff') : '#ff4d6d';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      for (const e of pred.affected) {
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius + 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffbe3b';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    } else if (pred) {
      // 1. Attack Range Circle
      if (pred.attackRange > 60) {
        ctx.beginPath();
        ctx.arc(px, py, pred.attackRange, 0, Math.PI * 2);
        ctx.strokeStyle = valid ? 'rgba(56, 232, 255, 0.65)' : 'rgba(255, 77, 109, 0.45)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      // 2. Taunt / Signal Lure Ring
      if (pred.tauntRadius > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(px, py, pred.tauntRadius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 190, 59, 0.8)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.stroke();
        ctx.restore();
      }

      // 3. LIVE AMBER AGGRO TETHER LINES + `!` LOCK RETICLES!
      if (valid && pred.pulledEnemies.length > 0) {
        ctx.save();
        ctx.strokeStyle = '#ffbe3b';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -this.elapsed * 32;
        for (const foe of pred.pulledEnemies) {
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(foe.x, foe.y);
          ctx.stroke();

          ctx.save();
          ctx.setLineDash([]);
          ctx.fillStyle = '#ffbe3b';
          ctx.fillRect(foe.x - 9, foe.y - foe.radius - 26, 18, 16);
          ctx.fillStyle = '#070a0f';
          ctx.font = 'bold 12px monospace';
          ctx.textAlign = 'center';
          ctx.fillText('!', foe.x, foe.y - foe.radius - 13);
          ctx.restore();
        }
        ctx.restore();
      }

      // 4. Blast Wall LOS warning highlight
      for (const wall of pred.blockedWalls) {
        ctx.strokeStyle = 'rgba(255, 92, 92, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(wall.x - 2, wall.y - 2, wall.w + 4, wall.h + 4);
      }

      // 5. Holographic Sprite Ghost Preview at Cursor!
      const uSpec = CZ.UNIT_SPRITES && CZ.UNIT_SPRITES[card.id];
      const bSpec = CZ.BUILDING_SPRITES && CZ.BUILDING_SPRITES[card.id];
      if (uSpec && isImageReady(getCachedImage(uSpec.sheet))) {
        const sImg = getCachedImage(uSpec.sheet);
        const cellW = Math.floor((sImg.naturalWidth || 1024) / (uSpec.cols || 4));
        const cellH = Math.floor((sImg.naturalHeight || 1024) / (uSpec.rows || 4));
        const gs = Math.round(52 * (uSpec.scale || 1.0));
        ctx.save();
        ctx.globalAlpha = valid ? 0.70 : 0.35;
        ctx.drawImage(
          sImg,
          2,
          (uSpec.row || 0) * cellH + 2,
          cellW - 4,
          cellH - 4,
          px - gs / 2,
          py - gs * 0.84,
          gs,
          gs
        );
        ctx.restore();
      } else if (bSpec && isImageReady(getCachedImage(bSpec.sheet || bSpec.strip))) {
        const bImg = getCachedImage(bSpec.sheet || bSpec.strip);
        const rows = bSpec.rows || (bImg.naturalHeight > bImg.naturalWidth * 0.5 ? 4 : 1);
        const cellW = Math.floor((bImg.naturalWidth || 1024) / (bSpec.cols || 4));
        const cellH = Math.floor((bImg.naturalHeight || rows * 256) / rows);
        const gs = bSpec.size || 76;
        ctx.save();
        ctx.globalAlpha = valid ? 0.70 : 0.35;
        ctx.drawImage(
          bImg,
          2,
          (bSpec.row || 0) * cellH + 2,
          cellW - 4,
          cellH - 4,
          px - gs / 2,
          py - gs * 0.72,
          gs,
          gs
        );
        ctx.restore();
      }
    }

    // Center placement reticle
    hexPolygon(ctx, px, py, card.type === 'building' ? 22 : 16, 6, 0);
    ctx.fillStyle = valid ? 'rgba(56, 232, 255, 0.22)' : 'rgba(255, 77, 109, 0.30)';
    ctx.fill();
    ctx.strokeStyle = valid ? '#38e8ff' : '#ff4d6d';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Crisp status tag under cursor
    const label = !affordable
      ? `能量不足 (${this.getEffectiveCost(item)}⚡)`
      : !check.ok
        ? check.reason
        : pred && pred.pulledEnemies.length > 0
          ? `✓ 可投送 · 预计牵引 ${pred.pulledEnemies.length} 名敌军`
          : check.willReplaceBuilding
            ? '✓ 可投送 · 将自动回收最早建筑'
            : `✓ 释放投送【${card.name}】`;

    ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    const tw = typeof ctx.measureText === 'function' ? Math.max(120, ctx.measureText(label).width + 18) : 180;
    ctx.fillStyle = 'rgba(8, 12, 18, 0.9)';
    ctx.fillRect(px - tw / 2, py + 24, tw, 22);
    ctx.strokeStyle = valid ? '#38e8ff' : '#ff4d6d';
    ctx.lineWidth = 1;
    ctx.strokeRect(px - tw / 2, py + 24, tw, 22);
    ctx.fillStyle = valid ? '#e8f4ff' : '#ff8fa3';
    ctx.fillText(label, px, py + 39);

    ctx.restore();
  };

  proto.drawInspectedHighlight = function (ctx) {
    if (!this.inspectedEntityId) return;
    const e = this.entities.find((o) => o.id === this.inspectedEntityId && o.alive);
    if (!e) return;
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.radius + 12, 0, Math.PI * 2);
    ctx.stroke();
    if (e.range > 60) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.range, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };
})();
