import * as THREE from 'three';
import { createColliderGrid } from '../utils/colliderGrid';

export class DronePhysics {
  constructor(droneProfile) {
    this.setDroneProfile(droneProfile);

    this.position = new THREE.Vector3(0, 2, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.rotation = new THREE.Euler(0, 0, 0, 'YXZ');
    this.angularVelocity = new THREE.Vector3(0, 0, 0);

    this.throttle = 0.5;

    this.currentPitch = 0;
    this.currentRoll = 0;
    this.currentYaw = 0;

    this.gravityScale = 1.0;
    this.getGroundHeight = () => 0;
    // Thermal updraft sampler, installed with the world. Returns the upward
    // airspeed (m/s) at a world point; `updraftStrength` is the 0..1 readout
    // the HUD uses.
    this.updraftAt = null;
    this.updraftStrength = 0;

    // Base horizontal cruise speed multiplier
    this.cruiseThrustFactor = 3.0;

    // Boost & Airbrake multipliers. Boost is a finite burst: the gauge drains
    // over `boostDuration`, then a full `boostRecharge` cooldown refills it.
    this.boostMultiplier = 2.2;
    this.boostDuration = 3.0;
    this.boostRecharge = 12.0;
    this.boostGauge = 1;
    this.boostCooldown = 0;
    this.boostReady = true;
    this.isBoosting = false;
    this.isBraking = false;

    // Per-axis control feel tuning
    this.controlRates = {
      pitchInput: 3.5,
      rollInput: 4.5,
      yawInput: 2.5,
      pitchRotation: 5.0,
      rollRotation: 6.0,
    };

    // Collision tuning
    this.groundFriction = 0.92;
    this.normalSampleDist = 0.5;
    this.arenaRadius = 390; // overridden per-map in App.jsx
    this.propColliders = [];
    // Broadphase rebuilt with the map, queried every frame instead of walking
    // all ~1 400 prop spheres. Reused array: the collision loop allocates none.
    this.colliderGrid = createColliderGrid(this.propColliders);
    this._nearColliders = [];
    // Temporary thrust multiplier from the airframe's special ability. 1 is
    // neutral; the Speed Boost ability raises it while active.
    this.abilityThrustMult = 1;

    // Flight assist. Auto-level is the default feel: releasing pitch/roll
    // springs the attitude back to level. G switches to ACRO, which holds the
    // last attitude until the opposite input is applied.
    this.autoLevel = true;
    this.invertPitch = false;
    this.controlSensitivity = { pitch: 1, roll: 1, yaw: 1 };
  }

  // Ends a burst and starts the recharge. The gauge restarts at empty so the
  // cooldown always reads as a clean 0 → 1 refill, whether the burst ran out
  // or the player released Shift early.
  _startBoostCooldown() {
    this.boostCooldown = this.boostRecharge;
    this.boostGauge = 0;
    this.boostReady = false;
  }

  /** Refund a fraction of an ongoing boost recharge (Tempest's kill passive). */
  refundBoost(fraction = 0.3) {
    if (this.boostCooldown <= 0) return;
    this.boostCooldown = Math.max(0, this.boostCooldown - this.boostRecharge * fraction);
    this.boostGauge = 1 - this.boostCooldown / this.boostRecharge;
    this.boostReady = this.boostCooldown <= 0;
    if (this.boostReady) this.boostGauge = 1;
  }

  setDroneProfile(profile) {
    this.profile = profile;
    this.mass = profile.mass;
    this.maxThrust = profile.maxThrust;
    this.dragCoeff = profile.dragCoeff;
    this.agility = profile.agility;
  }

  /** Replace the map's prop spheres and rebuild the broadphase once. */
  setPropColliders(colliders) {
    this.propColliders = colliders || [];
    this.colliderGrid = createColliderGrid(this.propColliders);
    this._nearColliders.length = 0;
  }

  update(delta, keys) {
    let maxCollisionImpact = 0;
    let peakCollisionNormal = null;

    // Boost is gated by the gauge, not just the key: a held Shift cannot
    // restart the burst while the 12 s cooldown is still refilling.
    const boostHeld = Boolean(keys.boost);
    this.isBraking = Boolean(keys.airbrake);

    if (!this.isBoosting && boostHeld && this.boostReady) {
      this.isBoosting = true;
    }
    if (this.isBoosting) {
      if (!boostHeld) {
        this.isBoosting = false;
        this._startBoostCooldown();
      } else {
        this.boostGauge = Math.max(0, this.boostGauge - delta / this.boostDuration);
        if (this.boostGauge <= 0) {
          this.isBoosting = false;
          this._startBoostCooldown();
        }
      }
    }
    if (this.boostCooldown > 0) {
      this.boostCooldown = Math.max(0, this.boostCooldown - delta);
      this.boostGauge = 1 - this.boostCooldown / this.boostRecharge;
      this.boostReady = this.boostCooldown <= 0;
      if (this.boostReady) this.boostGauge = 1;
    }

    // Smooth continuous throttle ramping
    if (keys.throttleUp) {
      this.throttle = Math.min(1.0, this.throttle + delta * 0.7);
    }
    if (keys.throttleDown) {
      this.throttle = Math.max(0.0, this.throttle - delta * 1.5);
    }

    // Target inputs are logical actions, so key remapping never touches the
    // flight model. Inverted pitch swaps only the nose axis.
    const pitchAxis = (keys.pitchUp ? 1 : 0) - (keys.pitchDown ? 1 : 0);
    const targetPitch = this.invertPitch ? -pitchAxis : pitchAxis;
    const targetRoll = (keys.rollRight ? 1 : 0) - (keys.rollLeft ? 1 : 0);
    const targetYaw = (keys.yawRight ? 1 : 0) - (keys.yawLeft ? 1 : 0);

    // Smooth control inertia (per-axis rates). ACRO holds the last pitch/roll
    // on release instead of springing back to level.
    if (this.autoLevel || targetPitch !== 0) {
      this.currentPitch = THREE.MathUtils.lerp(this.currentPitch, targetPitch, delta * this.controlRates.pitchInput);
    }
    if (this.autoLevel || targetRoll !== 0) {
      this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, targetRoll, delta * this.controlRates.rollInput);
    }
    this.currentYaw = THREE.MathUtils.lerp(this.currentYaw, targetYaw, delta * this.controlRates.yawInput);

    // --- Gravity ---
    const gravityMultiplier = this.throttle < 0.2 ? 1.6 : 1.0;
    const gravity = new THREE.Vector3(0, -9.81 * this.mass * gravityMultiplier * this.gravityScale, 0);

    // --- Vertical lift (world-space up, throttle-driven) ---
    // The rotor disc loses vertical authority as the airframe pitches, so a
    // nose-down attitude genuinely drops instead of only looking downward.
    const liftMagnitude =
      this.throttle * this.maxThrust * 1.5 * this.abilityThrustMult * Math.cos(this.rotation.x) ** 2;
    const liftForce = new THREE.Vector3(0, liftMagnitude, 0);

    // --- Cruise thrust (with Boost modifier) ---
    // The forward thruster is mounted on the nose: yaw and pitch aim it, roll
    // does not. Keeping the y component is what turns a nose-down throttle
    // increase into a dive; throttle scales the drive as well as the lift.
    let effectiveCruiseFactor = this.cruiseThrustFactor;
    if (this.isBoosting) {
      effectiveCruiseFactor *= this.boostMultiplier;
    }

    const throttleDrive = 0.35 + 0.65 * this.throttle;
    const cruiseMagnitude =
      this.maxThrust * effectiveCruiseFactor * this.abilityThrustMult * throttleDrive;
    const cosPitch = Math.cos(this.rotation.x);
    const cruiseVector = new THREE.Vector3(
      Math.sin(this.rotation.y) * cosPitch,
      -Math.sin(this.rotation.x),
      Math.cos(this.rotation.y) * cosPitch
    ).multiplyScalar(cruiseMagnitude);
    const horizontalThrustForce = cruiseVector;

    // --- Drag & Airbrake Damping ---
    const speed = this.velocity.length();
    let effectiveDragCoeff = this.dragCoeff;
    if (this.isBraking) {
      effectiveDragCoeff *= 5.0; // strong active drag braking
    }
    const dragForce = this.velocity.clone().multiplyScalar(-effectiveDragCoeff * speed);

    const time = Date.now() * 0.001;
    const windForce = new THREE.Vector3(
      Math.sin(time * 1.2) * 1.8 + Math.cos(time * 0.6) * 1.2,
      Math.sin(time * 0.4) * 0.6,
      Math.cos(time * 1.0) * 1.8 + Math.sin(time * 0.8) * 1.0
    );

    const netForce = new THREE.Vector3()
      .add(gravity)
      .add(liftForce)
      .add(horizontalThrustForce)
      .add(dragForce)
      .add(windForce);

    const acceleration = netForce.divideScalar(this.mass);

    this.velocity.addScaledVector(acceleration, delta);

    // --- Thermal updraft ---
    // Converge the vertical airspeed toward the column's lift. This works
    // against gravity without spending throttle, and it cannot sling the
    // drone past +12 m/s; leaving the column hands control back to the model.
    this.updraftStrength = 0;
    if (this.updraftAt) {
      const updraft = this.updraftAt(this.position.x, this.position.y, this.position.z);
      if (updraft > 0.05) {
        this.updraftStrength = Math.min(1, updraft / 12);
        if (this.velocity.y < updraft) {
          this.velocity.y = Math.min(
            updraft,
            this.velocity.y + (updraft - this.velocity.y) * Math.min(1, delta * 1.8)
          );
        }
      }
    }

    // Airbrake additional direct velocity dampening
    if (this.isBraking) {
      this.velocity.multiplyScalar(Math.pow(0.15, delta));
    }

    this.position.addScaledVector(this.velocity, delta);

    // --- Terrain Collision (floor + steep walls) ---
    const groundY = this.getGroundHeight(this.position.x, this.position.z);
    if (this.position.y < groundY) {
      const d = this.normalSampleDist;
      const hL = this.getGroundHeight(this.position.x - d, this.position.z);
      const hR = this.getGroundHeight(this.position.x + d, this.position.z);
      const hD = this.getGroundHeight(this.position.x, this.position.z - d);
      const hU = this.getGroundHeight(this.position.x, this.position.z + d);

      const normal = new THREE.Vector3(
        (hL - hR) / (2 * d),
        1,
        (hD - hU) / (2 * d)
      ).normalize();

      const isWallFace = normal.y < 0.5;

      if (isWallFace) {
        const horizontalNormal = new THREE.Vector3(normal.x, 0, normal.z);
        if (horizontalNormal.lengthSq() > 0.0001) {
          horizontalNormal.normalize();
          const penetration = groundY - this.position.y;
          this.position.addScaledVector(horizontalNormal, penetration + 0.1);

          const velAlongNormal = this.velocity.dot(horizontalNormal);
          if (velAlongNormal < 0) {
            if (-velAlongNormal > maxCollisionImpact) {
              maxCollisionImpact = -velAlongNormal;
              peakCollisionNormal = horizontalNormal.clone();
            }
            this.velocity.sub(horizontalNormal.clone().multiplyScalar(velAlongNormal));
            this.velocity.multiplyScalar(this.groundFriction);
          }
        }
      } else {
        this.position.y = groundY;
        const velAlongNormal = this.velocity.dot(normal);
        if (velAlongNormal < 0) {
          if (-velAlongNormal > maxCollisionImpact) {
            maxCollisionImpact = -velAlongNormal;
            peakCollisionNormal = normal.clone();
          }
          const normalComponent = normal.clone().multiplyScalar(velAlongNormal);
          this.velocity.sub(normalComponent);
          this.velocity.multiplyScalar(this.groundFriction);
        }
      }
    }

    // --- Arena Boundary (invisible edge wall) ---
    const distFromCenter = Math.hypot(this.position.x, this.position.z);
    if (distFromCenter > this.arenaRadius) {
      const inwardNormal = new THREE.Vector3(-this.position.x, 0, -this.position.z).normalize();
      const penetration = distFromCenter - this.arenaRadius;
      this.position.addScaledVector(inwardNormal, penetration);

      const velAlongNormal = this.velocity.dot(inwardNormal);
      if (velAlongNormal < 0) {
        if (-velAlongNormal > maxCollisionImpact) {
          maxCollisionImpact = -velAlongNormal;
          peakCollisionNormal = inwardNormal.clone();
        }
        this.velocity.sub(inwardNormal.clone().multiplyScalar(velAlongNormal));
        this.velocity.multiplyScalar(this.groundFriction);
      }
    }

    // --- Prop Collision (rocks, spires, buildings, landmarks) ---
    // Only the cells under the hull are tested; the exact sphere response is
    // unchanged, so this is a broadphase win with identical contacts.
    const droneRadius = 1.0;
    const near = this._nearColliders;
    const nearCount = this.colliderGrid.queryNear(this.position.x, this.position.z, droneRadius, near);
    for (let k = 0; k < nearCount; k++) {
      const c = this.propColliders[near[k]];
      const dx = this.position.x - c.x;
      const dy = this.position.y - c.y;
      const dz = this.position.z - c.z;
      const minDist = c.radius + droneRadius;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq < minDist * minDist && distSq > 0.0001) {
        const dist = Math.sqrt(distSq);
        const pushNormal = new THREE.Vector3(dx, dy, dz).divideScalar(dist);
        const penetration = minDist - dist;
        this.position.addScaledVector(pushNormal, penetration);

        const velAlongNormal = this.velocity.dot(pushNormal);
        if (velAlongNormal < 0) {
          if (-velAlongNormal > maxCollisionImpact) {
            maxCollisionImpact = -velAlongNormal;
            peakCollisionNormal = pushNormal.clone();
          }
          this.velocity.sub(pushNormal.clone().multiplyScalar(velAlongNormal));
          this.velocity.multiplyScalar(this.groundFriction);
        }
      }
    }

    const sensitivity = this.controlSensitivity;
    this.rotation.x = THREE.MathUtils.lerp(
      this.rotation.x,
      this.currentPitch * 0.5 * this.agility,
      Math.min(1, delta * this.controlRates.pitchRotation * (sensitivity.pitch ?? 1))
    );
    this.rotation.z = THREE.MathUtils.lerp(
      this.rotation.z,
      this.currentRoll * 0.5 * this.agility,
      Math.min(1, delta * this.controlRates.rollRotation * (sensitivity.roll ?? 1))
    );
    this.rotation.y -= this.currentYaw * 1.5 * delta * this.agility * (sensitivity.yaw ?? 1);

    // Surface-normal impact speed and the normal at the strongest hit are
    // reported once per frame; health and death are owned by CombatManager,
    // not the flight model. The normal points from the surface into the drone,
    // so the damage came from the opposite direction.
    return {
      collisionImpact: maxCollisionImpact,
      collisionImpactNormal: peakCollisionNormal
    };
  }
}