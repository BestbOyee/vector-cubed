import * as THREE from 'three';

/*
 * Environment hazards: the interactive layer of the arenas.
 *
 *  - Air-defense turrets sit on high ground, track the player and fire flak.
 *    They are destructible side targets that pay a bounty.
 *  - Biome traps are one-shot set pieces: volcanic magma vents erupt into a
 *    lethal geyser, cyber/storm transformers sustain an EMP arc field, and
 *    arctic ice spires collapse onto whatever is below them.
 *  - Thermal updrafts lift any airframe inside them at up to 12 m/s without
 *    throttle input (volcanic vent columns and canyon chasm thermals).
 *
 * Everything is built with the world (before the CSM material patch) and owns
 * only its own meshes/materials. CombatManager routes player bolt and missile
 * hits in through `damageTarget`, and drives the per-frame update.
 */

const TURRET_COUNT = 4;
const TURRET_HEALTH = 140;
const TURRET_RANGE = 175;
const TURRET_MIN_RANGE = 22;
const TURRET_HIT_RADIUS = 4.4;
const TURRET_BOUNTY = 90;

const VENT_COUNT = 4;
const VENT_HIT_RADIUS = 4.2;
const VENT_GEYSER_TIME = 3.4;
const VENT_DAMAGE_RADIUS = 12;
const VENT_DAMAGE_HEIGHT = 52;

const TRANSFORMER_COUNT = 4;
const TRANSFORMER_HIT_RADIUS = 4.4;
const TRANSFORMER_FIELD_TIME = 9;
const TRANSFORMER_FIELD_RADIUS = 22;

const SPIRE_COUNT = 4;
const SPIRE_HIT_RADIUS = 5.2;
const SPIRE_HEIGHT = 40;
const SPIRE_COLLAPSE_TIME = 1.15;

const UPDRAFT_SPEED = 12;
const UPDRAFT_RADIUS = 11;
const UPDRAFT_HEIGHT = 95;
const CANYON_UPDRAFT_COUNT = 5;

const TRAP_BY_MAP = {
  volcanic: 'vent',
  cyber: 'transformer',
  storm: 'transformer',
  arctic: 'spire',
};

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function slopeAt(getGroundHeight, x, z, sample = 4) {
  const hL = getGroundHeight(x - sample, z);
  const hR = getGroundHeight(x + sample, z);
  const hD = getGroundHeight(x, z - sample);
  const hU = getGroundHeight(x, z + sample);
  return (Math.abs(hL - hR) + Math.abs(hD - hU)) / (2 * sample);
}

function shortAngle(from, to) {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

export class EnvironmentManager {
  constructor({
    scene,
    mapId,
    getGroundHeight = () => 0,
    arenaRadius = 390,
    propColliders = [],
  }) {
    this.scene = scene;
    this.mapId = mapId;
    this.getGroundHeight = getGroundHeight;
    this.arenaRadius = arenaRadius;
    this.propColliders = propColliders;
    this.rng = mulberry32(hashString(`${mapId}:hazards`));

    this.targets = [];
    this.turrets = [];
    this.traps = [];
    this.updraftZones = [];
    this.geometries = [];
    this.materials = [];
    this.combat = null;
    this._clock = 0;
    this._laserOrigin = new THREE.Vector3();

    this._createSharedMaterials();
    this._placeTurrets();
    this._placeTraps();
    this._placeUpdrafts();
  }

  setCombat(combat) {
    this.combat = combat;
  }

  _createSharedMaterials() {
    const track = (material) => {
      this.materials.push(material);
      return material;
    };
    const trackGeo = (geometry) => {
      this.geometries.push(geometry);
      return geometry;
    };

    this.turretMetal = track(new THREE.MeshStandardMaterial({
      color: '#39434f',
      metalness: 0.72,
      roughness: 0.34,
    }));
    this.turretDark = track(new THREE.MeshStandardMaterial({
      color: '#121820',
      metalness: 0.6,
      roughness: 0.42,
    }));
    this.turretGlow = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff3b30').multiplyScalar(2.4),
    }));
    this.flakGlow = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffb37a').multiplyScalar(2.2),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));

    this.ventRock = track(new THREE.MeshStandardMaterial({
      color: '#2a1c18',
      roughness: 0.82,
      metalness: 0.05,
      flatShading: true,
    }));
    this.magmaGlow = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff5a1f').multiplyScalar(2.2),
    }));
    this.geyserMat = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffb15c').multiplyScalar(2.0),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }));

    this.arcGlow = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#67e8f9').multiplyScalar(2.2),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.transformGlow = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#22d3ee').multiplyScalar(2.0),
    }));
    this.spireIce = track(new THREE.MeshStandardMaterial({
      color: '#c7ecff',
      roughness: 0.16,
      metalness: 0.12,
      emissive: '#5aa7c9',
      emissiveIntensity: 0.18,
    }));
    this.thermalMat = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#7dd3fc').multiplyScalar(0.8),
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }));
    this.thermalRingMat = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color('#a5f3fc').multiplyScalar(1.4),
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }));

    this.turretBaseGeo = trackGeo(new THREE.CylinderGeometry(2.2, 2.7, 1.2, 8));
    this.turretColumnGeo = trackGeo(new THREE.CylinderGeometry(1.15, 1.35, 1.8, 8));
    this.turretHeadGeo = trackGeo(new THREE.BoxGeometry(2.4, 1.1, 2.1));
    this.turretBarrelGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 2.6, 8));
    this.turretEyeGeo = trackGeo(new THREE.SphereGeometry(0.3, 10, 8));
    this.flakGeo = trackGeo(new THREE.SphereGeometry(0.9, 8, 6));

    this.ventBaseGeo = trackGeo(new THREE.CylinderGeometry(3.4, 3.9, 0.9, 10));
    this.ventGlowGeo = trackGeo(new THREE.CircleGeometry(2.3, 18));
    this.ventRingGeo = trackGeo(new THREE.TorusGeometry(2.5, 0.14, 6, 26));
    this.geyserGeo = trackGeo(new THREE.CylinderGeometry(2.6, 1.1, VENT_DAMAGE_HEIGHT, 10, 1, true));

    this.transformPoleGeo = trackGeo(new THREE.CylinderGeometry(0.36, 0.52, 5, 8));
    this.transformBoxGeo = trackGeo(new THREE.BoxGeometry(2.3, 2.1, 1.5));
    this.transformCoilGeo = trackGeo(new THREE.TorusGeometry(0.55, 0.1, 6, 16));
    this.fieldRingGeo = trackGeo(new THREE.TorusGeometry(TRANSFORMER_FIELD_RADIUS * 0.5, 0.12, 6, 48));
    this.arcGeo = trackGeo(new THREE.BufferGeometry());

    this.spireGeo = trackGeo(new THREE.ConeGeometry(2.4, SPIRE_HEIGHT, 7));
  }

  _siteIsClear(x, z, spacing) {
    for (const target of this.targets) {
      if (Math.hypot(target.position.x - x, target.position.z - z) < spacing) return false;
    }
    return true;
  }

  _pickSites(count, { mode = 'high', minRadius = 90, maxRadius = 300, minSpacing = 55 } = {}) {
    const candidates = [];
    const maxR = Math.min(maxRadius, this.arenaRadius - 45);
    for (let i = 0; i < 320; i++) {
      const angle = this.rng() * Math.PI * 2;
      const radius = minRadius + Math.sqrt(this.rng()) * (maxR - minRadius);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      if (Math.hypot(x, z) < 80) continue;
      const y = this.getGroundHeight(x, z);
      const slope = slopeAt(this.getGroundHeight, x, z);
      const score = mode === 'low' ? -y - slope * 8 : y - slope * 26;
      candidates.push({ x, y, z, slope, score });
    }
    candidates.sort((a, b) => b.score - a.score);

    const chosen = [];
    for (const candidate of candidates) {
      if (chosen.length >= count) break;
      if (!this._siteIsClear(candidate.x, candidate.z, minSpacing)) continue;
      if (chosen.some((site) => Math.hypot(site.x - candidate.x, site.z - candidate.z) < minSpacing)) {
        continue;
      }
      // Do not bury a turret or trap inside a rock, tree or building: every
      // prop is a collision sphere already, so a horizontal proximity check is
      // enough to keep the site readable from the air.
      let blocked = false;
      for (const collider of this.propColliders) {
        const reach = collider.radius + 4;
        const dx = collider.x - candidate.x;
        const dz = collider.z - candidate.z;
        if (dx * dx + dz * dz < reach * reach) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      chosen.push(candidate);
    }
    return chosen;
  }

  _placeTurrets() {
    const sites = this._pickSites(TURRET_COUNT, {
      mode: 'high',
      minRadius: 85,
      maxRadius: 285,
      minSpacing: 60,
    });
    sites.forEach((site, index) => {
      const turret = this._buildTurret(site, index);
      this.turrets.push(turret);
      this.targets.push(turret);
    });
  }

  _buildTurret(site, index) {
    const group = new THREE.Group();
    group.name = `defense-turret-${index}`;
    group.position.set(site.x, site.y, site.z);

    const base = new THREE.Mesh(this.turretBaseGeo, this.turretDark);
    base.position.y = 0.6;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const column = new THREE.Mesh(this.turretColumnGeo, this.turretMetal);
    column.position.y = 2.0;
    column.castShadow = true;
    group.add(column);

    const head = new THREE.Group();
    head.position.y = 3.1;
    group.add(head);

    const housing = new THREE.Mesh(this.turretHeadGeo, this.turretMetal);
    housing.castShadow = true;
    head.add(housing);

    for (const side of [-1, 1]) {
      const barrel = new THREE.Mesh(this.turretBarrelGeo, this.turretDark);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(side * 0.54, -0.06, 1.25);
      barrel.castShadow = true;
      head.add(barrel);
    }

    const eye = new THREE.Mesh(this.turretEyeGeo, this.turretGlow);
    eye.position.set(0, 0.18, 1.13);
    head.add(eye);

    const flash = new THREE.Mesh(this.flakGeo, this.flakGlow);
    flash.position.set(0, -0.06, 2.55);
    flash.visible = false;
    head.add(flash);

    this.scene.add(group);

    return {
      kind: 'turret',
      position: new THREE.Vector3(site.x, site.y + 3.2, site.z),
      hitRadius: TURRET_HIT_RADIUS,
      alive: true,
      health: TURRET_HEALTH,
      maxHealth: TURRET_HEALTH,
      group,
      head,
      eye,
      flash,
      baseY: site.y,
      cooldown: 1.4 + this.rng() * 1.8,
      burstRemaining: 0,
      burstTimer: 0,
      flashTimer: 0,
    };
  }

  _placeTraps() {
    const trapKind = TRAP_BY_MAP[this.mapId];
    if (!trapKind) return;

    if (trapKind === 'vent') {
      this._pickSites(VENT_COUNT, { mode: 'low', minRadius: 95, maxRadius: 285, minSpacing: 42 })
        .forEach((site, index) => {
          const vent = this._buildVent(site, index);
          this.traps.push(vent);
          this.targets.push(vent);
        });
    } else if (trapKind === 'transformer') {
      this._pickSites(TRANSFORMER_COUNT, { mode: 'high', minRadius: 95, maxRadius: 275, minSpacing: 48 })
        .forEach((site, index) => {
          const transformer = this._buildTransformer(site, index);
          this.traps.push(transformer);
          this.targets.push(transformer);
        });
    } else if (trapKind === 'spire') {
      this._pickSites(SPIRE_COUNT, { mode: 'high', minRadius: 100, maxRadius: 285, minSpacing: 52 })
        .forEach((site, index) => {
          const spire = this._buildSpire(site, index);
          this.traps.push(spire);
          this.targets.push(spire);
        });
    }
  }

  _buildVent(site, index) {
    const group = new THREE.Group();
    group.name = `magma-vent-${index}`;
    group.position.set(site.x, site.y + 0.1, site.z);

    const base = new THREE.Mesh(this.ventBaseGeo, this.ventRock);
    base.position.y = 0.45;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const glow = new THREE.Mesh(this.ventGlowGeo, this.magmaGlow);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.94;
    group.add(glow);

    const ring = new THREE.Mesh(this.ventRingGeo, this.magmaGlow);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.7;
    group.add(ring);

    const geyser = new THREE.Mesh(this.geyserGeo, this.geyserMat);
    geyser.position.y = VENT_DAMAGE_HEIGHT / 2;
    geyser.visible = false;
    group.add(geyser);

    this.scene.add(group);

    return {
      kind: 'vent',
      position: new THREE.Vector3(site.x, site.y + 2.2, site.z),
      hitRadius: VENT_HIT_RADIUS,
      alive: true,
      health: 1,
      baseY: site.y,
      group,
      glow,
      geyser,
      active: false,
      timer: 0,
      damageTimer: 0,
    };
  }

  _buildTransformer(site, index) {
    const group = new THREE.Group();
    group.name = `arc-transformer-${index}`;
    group.position.set(site.x, site.y, site.z);

    const pole = new THREE.Mesh(this.transformPoleGeo, this.turretMetal);
    pole.position.y = 2.5;
    pole.castShadow = true;
    group.add(pole);

    const box = new THREE.Mesh(this.transformBoxGeo, this.turretDark);
    box.position.y = 5.2;
    box.castShadow = true;
    group.add(box);

    const coils = [];
    for (const side of [-1, 1]) {
      const coil = new THREE.Mesh(this.transformCoilGeo, this.transformGlow);
      coil.position.set(side * 0.8, 5.2, 0.82);
      group.add(coil);
      coils.push(coil);
    }

    const fieldRing = new THREE.Mesh(this.fieldRingGeo, this.arcGlow);
    fieldRing.rotation.x = Math.PI / 2;
    fieldRing.position.y = 3;
    fieldRing.visible = false;
    group.add(fieldRing);

    const arcMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color('#a5f3fc').multiplyScalar(1.8),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.materials.push(arcMaterial);
    const arcGeometry = new THREE.BufferGeometry();
    arcGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(26 * 3), 3));
    this.geometries.push(arcGeometry);
    const arcs = new THREE.LineSegments(arcGeometry, arcMaterial);
    arcs.visible = false;
    group.add(arcs);

    this.scene.add(group);

    return {
      kind: 'transformer',
      position: new THREE.Vector3(site.x, site.y + 5.2, site.z),
      hitRadius: TRANSFORMER_HIT_RADIUS,
      alive: true,
      health: 1,
      baseY: site.y,
      group,
      fieldRing,
      arcs,
      arcGeometry,
      coils,
      active: false,
      timer: 0,
      tickTimer: 0,
      arcTimer: 0,
    };
  }

  _buildSpire(site, index) {
    const group = new THREE.Group();
    group.name = `ice-spire-${index}`;
    group.position.set(site.x, site.y, site.z);
    group.rotation.z = 0.16 + this.rng() * 0.12;

    const spire = new THREE.Mesh(this.spireGeo, this.spireIce);
    spire.position.y = SPIRE_HEIGHT / 2;
    spire.castShadow = true;
    spire.receiveShadow = true;
    group.add(spire);

    this.scene.add(group);

    return {
      kind: 'spire',
      position: new THREE.Vector3(site.x, site.y + SPIRE_HEIGHT * 0.45, site.z),
      hitRadius: SPIRE_HIT_RADIUS,
      alive: true,
      health: 1,
      baseY: site.y,
      group,
      falling: false,
      fallTimer: 0,
      fallDirection: this.rng() < 0.5 ? -1 : 1,
      baseRotationZ: group.rotation.z,
    };
  }

  _placeUpdrafts() {
    if (this.mapId === 'volcanic') {
      for (const vent of this.traps) {
        if (vent.kind !== 'vent') continue;
        this._addUpdraft(vent.position.x, vent.position.z, vent.baseY, UPDRAFT_RADIUS);
      }
      return;
    }

    if (this.mapId !== 'canyon') return;

    const sites = this._pickSites(CANYON_UPDRAFT_COUNT, {
      mode: 'low',
      minRadius: 95,
      maxRadius: 280,
      minSpacing: 46,
    });
    for (const site of sites) {
      this._addUpdraft(site.x, site.z, site.y, UPDRAFT_RADIUS + 2);
    }
  }

  _addUpdraft(x, z, groundY, radius) {
    const group = new THREE.Group();
    group.position.set(x, groundY, z);

    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.8, radius, UPDRAFT_HEIGHT, 12, 1, true),
      this.thermalMat
    );
    column.position.y = UPDRAFT_HEIGHT / 2;
    this.geometries.push(column.geometry);
    group.add(column);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.55, radius, 28),
      this.thermalRingMat
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.35;
    this.geometries.push(ring.geometry);
    group.add(ring);

    this.scene.add(group);
    this.updraftZones.push({ x, z, groundY, radius, group, column, ring });
  }

  /**
   * Upward airspeed at a world point. Returns 0 outside a thermal column; inside
   * it ramps to UPDRAFT_SPEED at the core so a hovering drone climbs without
   * touching the throttle.
   */
  getUpdraftAt(x, y, z) {
    let best = 0;
    for (const zone of this.updraftZones) {
      const dy = y - zone.groundY;
      if (dy < -1 || dy > UPDRAFT_HEIGHT) continue;
      const distance = Math.hypot(x - zone.x, z - zone.z);
      if (distance > zone.radius) continue;
      const falloff = 1 - THREE.MathUtils.smoothstep(distance, zone.radius * 0.35, zone.radius);
      // A column is weaker at its very top so the drone is not fired out of it.
      const topFade = 1 - THREE.MathUtils.smoothstep(dy, UPDRAFT_HEIGHT * 0.72, UPDRAFT_HEIGHT);
      best = Math.max(best, UPDRAFT_SPEED * falloff * topFade);
    }
    return best;
  }

  _onTargetDestroyed(target) {
    const combat = this.combat;
    target.alive = false;
    if (combat) {
      combat.spawnExplosion(target.position.clone());
      combat._spawnHullFragments?.(target.position.clone());
      if (target.kind === 'turret') {
        combat.awardBounty(TURRET_BOUNTY);
        combat.score += 300;
      }
    }
  }

  /** Player bolt/missile hit against a turret, trap or spire. */
  damageTarget(target, damage, point) {
    if (!target || !target.alive) return;
    if (target.kind === 'turret') {
      target.health -= Math.max(1, Math.round(damage));
      if (this.combat) {
        this.combat._spawnShieldRipple?.(point, this.combat.playerLightColor, 4.4);
      }
      if (target.health <= 0) {
        target.head.visible = false;
        target.flash.visible = false;
        this._onTargetDestroyed(target);
      }
      return;
    }

    if (target.kind === 'vent') this._triggerVent(target, point);
    else if (target.kind === 'transformer') this._triggerTransformer(target, point);
    else if (target.kind === 'spire') this._triggerSpire(target, point);
  }

  _triggerVent(vent, point) {
    if (!vent.alive || vent.active) return;
    vent.active = true;
    vent.timer = VENT_GEYSER_TIME;
    vent.damageTimer = 0;
    vent.geyser.visible = true;
    vent.geyser.scale.set(1, 0.02, 1);
    vent.geyser.position.y = 0.5;
    vent.glow.material = this.geyserMat;
    this.combat?.spawnExplosion(point ?? vent.position);
    this.combat?.addShake?.(0.5);
  }

  _triggerTransformer(transformer, point) {
    if (!transformer.alive || transformer.active) return;
    transformer.active = true;
    transformer.timer = TRANSFORMER_FIELD_TIME;
    transformer.tickTimer = 0;
    transformer.arcTimer = 0;
    transformer.fieldRing.visible = true;
    transformer.arcs.visible = true;
    this.combat?.spawnExplosion(point ?? transformer.position);
    this.combat?.addShake?.(0.35);
  }

  _triggerSpire(spire, point) {
    if (!spire.alive || spire.falling) return;
    spire.falling = true;
    spire.fallTimer = 0;
    this.combat?.spawnExplosion(point ?? spire.position);
  }

  update(delta, playerPhysics, combat) {
    this._clock += delta;
    this.combat = combat;

    for (const turret of this.turrets) {
      this._updateTurret(turret, delta, playerPhysics, combat);
    }
    for (const trap of this.traps) {
      if (trap.kind === 'vent') this._updateVent(trap, delta, playerPhysics, combat);
      else if (trap.kind === 'transformer') {
        this._updateTransformer(trap, delta, playerPhysics, combat);
      } else if (trap.kind === 'spire') {
        this._updateSpire(trap, delta, playerPhysics, combat);
      }
    }

    for (const zone of this.updraftZones) {
      const pulse = 0.7 + 0.3 * Math.sin(this._clock * 2.2 + zone.x * 0.05);
      zone.column.material.opacity = 0.045 * pulse;
      zone.ring.material.opacity = 0.28 + 0.16 * pulse;
      zone.ring.rotation.z += delta * 0.4;
    }
  }

  _updateTurret(turret, delta, playerPhysics, combat) {
    if (!turret.alive || !combat) return;

    const player = playerPhysics.position;
    const dx = player.x - turret.position.x;
    const dz = player.z - turret.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 1) {
      const desired = Math.atan2(dx, dz);
      turret.head.rotation.y += shortAngle(turret.head.rotation.y, desired) * Math.min(1, delta * 3.2);
    }

    const pulse = 1.6 + Math.sin(this._clock * 5.5 + turret.baseY) * 0.7;
    turret.eye.material = this.turretGlow;
    turret.eye.scale.setScalar(pulse);

    if (turret.flashTimer > 0) {
      turret.flashTimer -= delta;
      turret.flash.visible = turret.flashTimer > 0;
      turret.flash.scale.setScalar(0.7 + (1 - turret.flashTimer / 0.09) * 1.4);
    }

    if (combat.isPlayerDead) {
      turret.burstRemaining = 0;
      return;
    }

    if (turret.burstRemaining > 0) {
      turret.burstTimer -= delta;
      if (turret.burstTimer <= 0) {
        if (distance < TURRET_RANGE && distance > TURRET_MIN_RANGE) {
          turret.burstTimer = 0.16;
          turret.burstRemaining -= 1;
          turret.flashTimer = 0.09;
          turret.flash.visible = true;
          turret.flash.scale.setScalar(0.7);
          this._laserOrigin.set(
            turret.position.x,
            turret.position.y + Math.sin(turret.head.rotation.y) * 2.6,
            turret.position.z
          );
          turret.head.getWorldPosition(this._laserOrigin);
          this._laserOrigin.y += 0.1;
          combat._fireEnemyLaser(this._laserOrigin, player.clone(), {
            spread: 0.055,
            damageScale: 0.55,
          });
        } else {
          turret.burstRemaining = 0;
        }
        if (turret.burstRemaining <= 0) {
          turret.cooldown = 2.1 + this.rng() * 1.4;
        }
      }
      return;
    }

    turret.cooldown -= delta;
    if (turret.cooldown > 0) return;
    if (distance > TURRET_RANGE || distance < TURRET_MIN_RANGE) {
      turret.cooldown = 0.6;
      return;
    }
    turret.burstRemaining = 2;
    turret.burstTimer = 0;
  }

  _updateVent(vent, delta, playerPhysics, combat) {
    if (!vent.active) {
      vent.glow.scale.setScalar(1 + Math.sin(this._clock * 3 + vent.baseY) * 0.06);
      return;
    }

    vent.timer -= delta;
    const progress = 1 - Math.max(0, vent.timer) / VENT_GEYSER_TIME;
    const grow = Math.min(1, progress * 5);
    vent.geyser.scale.set(1, Math.max(0.02, grow), 1);
    vent.geyser.position.y = (VENT_DAMAGE_HEIGHT * grow) / 2;
    vent.geyser.material.opacity = 0.55 * Math.min(1, vent.timer / 0.6);
    this.geyserMat.opacity = vent.geyser.material.opacity;

    vent.damageTimer -= delta;
    if (vent.damageTimer <= 0) {
      vent.damageTimer = 0.28;
      for (const enemy of combat?.enemies ?? []) {
        if (enemy.isDead) continue;
        const dx = enemy.position.x - vent.position.x;
        const dz = enemy.position.z - vent.position.z;
        if (dx * dx + dz * dz > VENT_DAMAGE_RADIUS * VENT_DAMAGE_RADIUS) continue;
        if (enemy.position.y > vent.baseY + VENT_DAMAGE_HEIGHT || enemy.position.y < vent.baseY - 4) {
          continue;
        }
        combat.damageEnemy(enemy, 70, 'magma');
      }
      if (playerPhysics) {
        const p = playerPhysics.position;
        const dx = p.x - vent.position.x;
        const dz = p.z - vent.position.z;
        if (dx * dx + dz * dz < VENT_DAMAGE_RADIUS * VENT_DAMAGE_RADIUS
          && p.y < vent.baseY + VENT_DAMAGE_HEIGHT
          && p.y > vent.baseY - 4) {
          combat?.applyHazardDamage(16, playerPhysics.rotation.y, 'magma');
        }
      }
    }

    if (vent.timer <= 0) {
      vent.active = false;
      vent.alive = false;
      vent.geyser.visible = false;
      vent.glow.material = this.turretDark;
      vent.glow.visible = false;
      vent.group.traverse((object) => {
        if (object.isMesh && object !== vent.geyser) object.visible = false;
      });
      this._onTargetDestroyed(vent);
    }
  }

  _updateTransformer(transformer, delta, playerPhysics, combat) {
    if (!transformer.active) {
      const pulse = 1.3 + Math.sin(this._clock * 4.2) * 0.3;
      transformer.coils.forEach((coil) => coil.scale.setScalar(pulse));
      return;
    }

    transformer.timer -= delta;
    const strength = Math.min(1, transformer.timer / 0.7);
    transformer.fieldRing.material.opacity = 0.35 + 0.4 * strength;
    transformer.fieldRing.rotation.z += delta * 0.8;

    transformer.arcTimer -= delta;
    if (transformer.arcTimer <= 0) {
      transformer.arcTimer = 0.09;
      this._refreshArcs(transformer);
    }

    transformer.tickTimer -= delta;
    if (transformer.tickTimer <= 0) {
      transformer.tickTimer = 0.35;
      for (const enemy of combat?.enemies ?? []) {
        if (enemy.isDead) continue;
        const dist = enemy.position.distanceTo(transformer.position);
        if (dist > TRANSFORMER_FIELD_RADIUS) continue;
        enemy.stunTimer = Math.max(enemy.stunTimer, 1.8);
        combat.damageEnemy(enemy, 6, 'emp');
      }

      if (playerPhysics) {
        const dist = playerPhysics.position.distanceTo(transformer.position);
        if (dist < TRANSFORMER_FIELD_RADIUS) {
          // The player has no stun state: the field scrambles the visor and
          // breaks the lock instead, which is the same loss of systems.
          combat.tempJamTimer = Math.max(combat.tempJamTimer ?? 0, 0.6);
          combat.lockedEnemy = null;
          combat.lockTime = 0;
          combat.muzzleVelocityBonus = 1;
        }
      }
    }

    if (transformer.timer <= 0) {
      transformer.active = false;
      transformer.alive = false;
      transformer.fieldRing.visible = false;
      transformer.arcs.visible = false;
      transformer.coils.forEach((coil) => {
        coil.material = this.turretDark;
      });
      this._onTargetDestroyed(transformer);
    }
  }

  _refreshArcs(transformer) {
    const positions = transformer.arcGeometry.attributes.position.array;
    const radius = TRANSFORMER_FIELD_RADIUS * 0.55;
    for (let i = 0; i < 13; i++) {
      const angle = this.rng() * Math.PI * 2;
      const radiusJitter = radius * (0.55 + this.rng() * 0.6);
      const x = Math.cos(angle) * radiusJitter;
      const z = Math.sin(angle) * radiusJitter;
      const y = 1 + this.rng() * 16;
      const index = i * 6;
      positions[index] = x * 0.75;
      positions[index + 1] = y;
      positions[index + 2] = z * 0.75;
      positions[index + 3] = x;
      positions[index + 4] = y + (this.rng() - 0.5) * 4;
      positions[index + 5] = z;
    }
    transformer.arcGeometry.attributes.position.needsUpdate = true;
  }

  _updateSpire(spire, delta, playerPhysics, combat) {
    if (!spire.falling) return;

    spire.fallTimer += delta;
    const t = Math.min(1, spire.fallTimer / SPIRE_COLLAPSE_TIME);
    const eased = t * t;
    spire.group.rotation.z = spire.baseRotationZ + eased * spire.fallDirection * 1.42;

    if (t >= 1) {
      spire.falling = false;
      spire.alive = false;
      spire.group.visible = false;

      for (const enemy of combat?.enemies ?? []) {
        if (enemy.isDead) continue;
        const dx = enemy.position.x - spire.position.x;
        const dz = enemy.position.z - spire.position.z;
        if (dx * dx + dz * dz > 26 * 26) continue;
        if (enemy.position.y > spire.baseY + SPIRE_HEIGHT + 8) continue;
        combat.damageEnemy(enemy, 160, 'collapse');
      }

      if (playerPhysics) {
        const dx = playerPhysics.position.x - spire.position.x;
        const dz = playerPhysics.position.z - spire.position.z;
        if (dx * dx + dz * dz < 15 * 15
          && playerPhysics.position.y < spire.baseY + SPIRE_HEIGHT + 6) {
          combat?.applyHazardDamage(70, playerPhysics.rotation.y, 'collapse');
        }
      }

      combat?.spawnExplosion(new THREE.Vector3(spire.position.x, spire.baseY + 3, spire.position.z));
      combat?.addShake?.(0.55);
    }
  }

  /** Restore every turret and trap for a fresh mission on the same world. */
  reset() {
    for (const turret of this.turrets) {
      turret.alive = true;
      turret.health = turret.maxHealth;
      turret.cooldown = 1.2 + this.rng() * 1.6;
      turret.burstRemaining = 0;
      turret.flash.visible = false;
      turret.flashTimer = 0;
      turret.head.visible = true;
      turret.eye.visible = true;
      turret.group.visible = true;
    }

    for (const trap of this.traps) {
      trap.alive = true;
      trap.active = false;
      trap.falling = false;
      trap.timer = 0;
      if (trap.kind === 'vent') {
        trap.group.traverse((object) => {
          if (object.isMesh) object.visible = true;
        });
        trap.geyser.visible = false;
        trap.geyser.scale.set(1, 0.02, 1);
        trap.glow.material = this.magmaGlow;
        trap.glow.visible = true;
      } else if (trap.kind === 'transformer') {
        trap.fieldRing.visible = false;
        trap.arcs.visible = false;
        trap.coils.forEach((coil) => {
          coil.material = this.transformGlow;
        });
      } else if (trap.kind === 'spire') {
        trap.group.visible = true;
        trap.group.rotation.z = trap.baseRotationZ;
      }
    }
  }

  dispose() {
    for (const target of this.targets) {
      this.scene.remove(target.group);
    }
    for (const zone of this.updraftZones) {
      this.scene.remove(zone.group);
    }
    this.geometries.forEach((geometry) => geometry.dispose());
    this.materials.forEach((material) => material.dispose());
    this.geometries = [];
    this.materials = [];
    this.targets = [];
    this.turrets = [];
    this.traps = [];
    this.updraftZones = [];
  }
}
