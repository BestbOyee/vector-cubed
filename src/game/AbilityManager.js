/**
 * Per-airframe special ability. One active effect at a time, driven from the
 * airframe's `ability` block in `game/airframes.js`:
 *
 *   OVERCHARGE         instant reload + fire-rate multiplier  (combat.playerFireRateScale)
 *   RADIAL_PULSE       swat bolts + stun hostiles in radius   (combat.deflectEnemyFire/stunEnemies)
 *   WARP_DASH          blink forward along the nose           (physics.position)
 *   RIOT_AEGIS         incoming damage scale                  (combat.playerDamageScale)
 *   THERMAL_CLOAK      enemy AI ignores the player            (combat.playerCloaked)
 *   CHRONOS_DILATION   hostile-only time dilation             (combat.enemyTimeScale)
 *   SINGULARITY        vortex pull then detonation            (combat.startSingularity)
 *   boost/dash/shield/cloak/repair/emp — legacy generic ids kept for saved
 *   builds and the Battle Royale rig path.
 *
 * The manager only mutates public hooks that already exist on the physics and
 * combat classes, so a new ability is a config block plus one `case` here — no
 * new per-frame branches in either subsystem.
 */
import * as THREE from 'three';

const FORWARD = new THREE.Vector3(0, 0, 1);

export class AbilityManager {
  constructor(physics, combat, ability, passive = null) {
    this.physics = physics;
    this.combat = combat;
    this.ability = ability;
    this.passive = passive;
    this.cooldownLeft = 0;
    this.activeLeft = 0;
    this.shotMarker = 0;
    this.killMarker = combat.kills ?? 0;
    // Monotonic count of successful triggers. The flight loop watches it to
    // confirm an activation without duplicating the input handler's logic.
    this.activations = 0;
  }

  get ready() {
    return this.cooldownLeft <= 0 && this.activeLeft <= 0;
  }

  trigger() {
    if (!this.ability || !this.ready || this.combat.isPlayerDead) return false;

    const { ability, physics, combat } = this;
    this.activeLeft = ability.duration ?? 0;
    this.cooldownLeft = ability.cooldown ?? 10;

    switch (ability.id) {
      case 'OVERCHARGE':
        if (ability.instantReload) {
          combat.ammo = combat.magSize;
          combat.isReloading = false;
          combat.reloadTimer = 0;
        }
        combat.playerFireRateScale = ability.fireRateMult ?? 1.35;
        break;
      case 'RADIAL_PULSE':
        combat.deflectEnemyFire?.(ability.radius ?? 25);
        combat.stunEnemies(ability.stun ?? 1.5, ability.radius ?? 25);
        break;
      case 'WARP_DASH': {
        const forward = FORWARD.clone().applyEuler(physics.rotation);
        const destination = physics.position.clone().addScaledVector(forward, ability.distance ?? 65);
        // Keep the blink inside the arena and above the terrain so it can never
        // strand the frame in a wall or outside the boundary wall.
        const lateral = Math.hypot(destination.x, destination.z);
        const limit = (physics.arenaRadius ?? 390) - 8;
        if (lateral > limit) {
          const scale = limit / lateral;
          destination.x *= scale;
          destination.z *= scale;
        }
        destination.y = Math.max(
          destination.y,
          physics.getGroundHeight(destination.x, destination.z) + 4
        );
        physics.position.copy(destination);
        physics.velocity.multiplyScalar(0.4);
        break;
      }
      case 'RIOT_AEGIS':
        combat.playerDamageScale = ability.damageScale ?? 0.2;
        break;
      case 'THERMAL_CLOAK':
        combat.playerCloaked = true;
        this.shotMarker = combat.playerShotCount;
        break;
      case 'CHRONOS_DILATION':
        combat.enemyTimeScale = ability.enemyTimeScale ?? 0.4;
        break;
      case 'SINGULARITY':
        combat.startSingularity?.({
          radius: ability.radius ?? 30,
          damage: ability.damage ?? 400,
          duration: ability.duration ?? 2.5,
        });
        break;
      case 'boost':
        physics.abilityThrustMult = ability.thrust ?? 1.5;
        break;
      case 'dash': {
        // Dash along current motion, or forward when nearly stationary.
        const dir = physics.velocity.clone();
        if (dir.lengthSq() < 1) {
          dir.set(0, 0, 1).applyEuler(physics.rotation);
          dir.y = 0;
        }
        dir.normalize();
        physics.velocity.addScaledVector(dir, ability.impulse ?? 20);
        break;
      }
      case 'shield':
        combat.playerDamageScale = ability.scale ?? 0.2;
        break;
      case 'cloak':
        combat.playerCloaked = true;
        this.shotMarker = combat.playerShotCount;
        break;
      case 'repair':
        combat.playerHealth = Math.min(
          combat.playerMaxHealth,
          combat.playerHealth + combat.playerMaxHealth * (ability.heal ?? 0.25)
        );
        break;
      case 'emp':
        combat.stunEnemies(ability.duration ?? 3, ability.radius ?? 50);
        break;
      default:
        break;
    }

    this.activations += 1;
    return true;
  }

  update(delta) {
    // Passive: Tempest refunds boost on every hull it destroys.
    if (this.passive?.id === 'BOOST_REFUND') {
      const kills = this.combat.kills ?? 0;
      if (kills > this.killMarker) {
        this.physics.refundBoost?.(this.passive.fraction ?? 0.3);
        this.killMarker = kills;
      }
    }

    if (this.cooldownLeft > 0) this.cooldownLeft = Math.max(0, this.cooldownLeft - delta);

    if (this.activeLeft > 0) {
      // A cloak that breaks on firing ends on the first shot, not on the timer.
      const breaksOnFire = this.ability.cloak && this.ability.breaksOnFire !== false;
      if (breaksOnFire && this.combat.playerShotCount !== this.shotMarker) {
        this.activeLeft = 0;
        this.endActive();
        return;
      }
      this.activeLeft = Math.max(0, this.activeLeft - delta);
      if (this.activeLeft === 0) this.endActive();
    }
  }

  endActive() {
    const { ability, physics, combat } = this;
    if (ability.id === 'OVERCHARGE') combat.playerFireRateScale = 1;
    else if (ability.id === 'RIOT_AEGIS' || ability.id === 'shield') combat.playerDamageScale = 1;
    else if (ability.id === 'CHRONOS_DILATION') combat.enemyTimeScale = 1;
    else if (ability.cloak || ability.id === 'cloak') combat.playerCloaked = false;
    else if (ability.id === 'boost') physics.abilityThrustMult = 1;
  }

  // A level is a fresh mission: clear the cooldown and restore any hook the
  // previous level left active (boost, shield, cloak, dilation, overcharge).
  reset() {
    this.endActive();
    this.cooldownLeft = 0;
    this.activeLeft = 0;
    this.shotMarker = 0;
    this.killMarker = this.combat.kills ?? 0;
    this.combat.playerDamageScale = 1;
    this.combat.playerFireRateScale = 1;
    this.combat.enemyTimeScale = 1;
    this.combat.playerCloaked = false;
  }

  snapshot() {
    const { ability } = this;
    return {
      id: ability?.id ?? null,
      name: ability?.name ?? '',
      description: ability?.description ?? '',
      cooldown: ability?.cooldown ?? 0,
      ready: this.ready,
      active: this.activeLeft > 0,
      cooldownLeft: this.cooldownLeft,
      // 0..1 arc for the HUD ring/bar.
      charge: ability ? 1 - this.cooldownLeft / Math.max(0.001, ability.cooldown) : 0,
    };
  }
}
