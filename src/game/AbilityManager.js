/**
 * Per-airframe special ability. One active effect at a time, driven from the
 * airframe's `ability` block in `dronesConfig.js`:
 *
 *   boost   temporary thrust multiplier   (physics.abilityThrustMult)
 *   dash    one-shot velocity impulse
 *   shield  incoming damage scale         (combat.playerDamageScale)
 *   cloak   enemy AI ignores the player   (combat.playerCloaked)
 *   repair  instant hull restore
 *   emp     freezes nearby hostiles       (combat.stunEnemies)
 *
 * The manager only mutates public hooks that already exist on the physics and
 * combat classes, so a new ability is a config block plus one `case` here —
 * no new per-frame branches in either subsystem.
 */
export class AbilityManager {
  constructor(physics, combat, ability) {
    this.physics = physics;
    this.combat = combat;
    this.ability = ability;
    this.cooldownLeft = 0;
    this.activeLeft = 0;
    this.shotMarker = 0;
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
    if (this.cooldownLeft > 0) this.cooldownLeft = Math.max(0, this.cooldownLeft - delta);

    if (this.activeLeft > 0) {
      // A cloak is broken by the first shot, not by its timer alone.
      if (this.ability.id === 'cloak' && this.combat.playerShotCount !== this.shotMarker) {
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
    if (ability.id === 'boost') physics.abilityThrustMult = 1;
    else if (ability.id === 'shield') combat.playerDamageScale = 1;
    else if (ability.id === 'cloak') combat.playerCloaked = false;
  }

  // A level is a fresh mission: clear the cooldown and restore any hook the
  // previous level left active (boost, shield, cloak).
  reset() {
    this.endActive();
    this.cooldownLeft = 0;
    this.activeLeft = 0;
    this.shotMarker = 0;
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
