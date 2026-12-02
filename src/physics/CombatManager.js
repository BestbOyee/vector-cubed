import * as THREE from 'three';

export class CombatManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.hazardZones = options.hazardZones || [];
    this.getGroundHeight = options.getGroundHeight || (() => 0);
    this.arenaRadius = options.arenaRadius ?? 390;
    this.initialPlayerPosition = options.playerPosition
      ? options.playerPosition.clone()
      : new THREE.Vector3(0, 0, 0);
    this.hazardDamageTimer = 0;

    this.playerHealth = 1000;
    this.playerMaxHealth = 1000;
    this.collisionMinSpeed = 8;
    this.collisionDamagePerMps = 6;
    // Damage recorded during a frame; drained by update() into one HUD event.
    this.pendingDamage = [];
    this.kills = 0;
    this.score = 0;
    this.isPlayerDead = false;
    this.respawnTimer = 0;

    this.projectiles = [];
    this.playerLaserSpeed = 135;
    this.enemyLaserSpeed = 70;
    this.laserCooldown = 0;

    this.playerBoltGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.8, 8);
    this.playerBoltGeo.rotateX(Math.PI / 2);
    // Bolt colours are pushed above 1.0 in linear space so the HDR bloom pass
    // picks them up; terrain stays under its threshold and renders matte.
    this.playerBoltMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8').multiplyScalar(4),
    });

    this.enemyBoltGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.8, 8);
    this.enemyBoltGeo.rotateX(Math.PI / 2);
    // Red carries little luminance, so it needs a higher multiplier than cyan
    // to cross the same bloom threshold.
    this.enemyBoltMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ef4444').multiplyScalar(6),
    });

    this.explosions = [];
    this.enemies = [];
    this.initEnemies();
  }

  // Spawn on a 120–220 m ring around the player, at local terrain height + 15,
  // and keep every point inside the playable arena (radius − 40). Near the
  // arena edge the ring is biased inward so it still fits.
  _ringSpawnPositions(playerPos, count) {
    const maxRadius = Math.max(60, this.arenaRadius - 40);
    const playerRadius = Math.hypot(playerPos.x, playerPos.z);
    const inwardAngle = Math.atan2(-playerPos.z, -playerPos.x);
    const nearEdge = playerRadius > maxRadius - 220;
    const baseAngle = Math.random() * Math.PI * 2;
    const positions = [];

    for (let i = 0; i < count; i++) {
      let chosen = null;

      for (let attempt = 0; attempt < 40; attempt++) {
        const angle = nearEdge
          ? inwardAngle + (Math.random() - 0.5) * Math.PI
          : baseAngle + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
        const distance = 120 + Math.random() * 100;
        const x = playerPos.x + Math.cos(angle) * distance;
        const z = playerPos.z + Math.sin(angle) * distance;

        if (Math.hypot(x, z) <= maxRadius) {
          chosen = { x, z };
          break;
        }
      }

      if (!chosen) {
        const x = playerPos.x + Math.cos(inwardAngle) * 120;
        const z = playerPos.z + Math.sin(inwardAngle) * 120;
        const radial = Math.hypot(x, z);
        const scale = radial > maxRadius ? maxRadius / radial : 1;
        chosen = { x: x * scale, z: z * scale };
      }

      positions.push(new THREE.Vector3(
        chosen.x,
        this.getGroundHeight(chosen.x, chosen.z) + 15,
        chosen.z
      ));
    }

    return positions;
  }

  initEnemies() {
    const starts = this._ringSpawnPositions(this.initialPlayerPosition, 3);

    starts.forEach((pos, index) => {
      const droneGroup = this._createEnemyDroneMesh();
      droneGroup.position.copy(pos);
      this.scene.add(droneGroup);

      this.enemies.push({
        id: index + 1,
        mesh: droneGroup,
        position: pos.clone(),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(0, 0, 0),
        patrolCenter: pos.clone(),
        patrolAngle: Math.random() * Math.PI * 2,
        patrolRadius: 35 + Math.random() * 20,
        health: 60,
        maxHealth: 60,
        isDead: false,
        respawnTimer: 0,
        fireCooldown: 1.5 + Math.random() * 1.5,
        rotors: droneGroup.userData.rotors || []
      });
    });
  }

  _createEnemyDroneMesh() {
    const group = new THREE.Group();
    const darkMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.85, roughness: 0.25 });
    const redMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#b91c1c', emissiveIntensity: 0.7 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 1.0), darkMat);
    body.castShadow = true;
    group.add(body);

    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.15, 0.3), redMat);
    eye.position.set(0, 0.05, 0.45);
    group.add(eye);

    const rotors = [];
    const bladeMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.6 });
    const armPositions = [
      { x: -1.5, z: -0.9 },
      { x: 1.5, z: -0.9 },
      { x: 1.5, z: 0.9 },
      { x: -1.5, z: 0.9 }
    ];

    armPositions.forEach((pos) => {
      const dist = Math.hypot(pos.x, pos.z);
      const angle = Math.atan2(pos.x, pos.z);

      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, dist, 8), darkMat);
      arm.position.set(pos.x / 2, 0, pos.z / 2);
      arm.rotation.x = Math.PI / 2;
      arm.rotation.z = -angle;
      group.add(arm);

      const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 10), redMat);
      mount.position.set(pos.x, 0.05, pos.z);
      group.add(mount);

      const rotor = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.03, 0.2), bladeMat);
      rotor.position.set(pos.x, 0.16, pos.z);
      group.add(rotor);
      rotors.push(rotor);
    });

    group.userData.rotors = rotors;
    return group;
  }

  // ------------------------------------------------------------
  // Fire Player Laser — nose-fixed, with forgiving aim-assist
  // ------------------------------------------------------------
  firePlayerLaser(playerPos, playerRot, playerVel) {
    if (this.isPlayerDead || this.laserCooldown > 0) return false;

    const forwardDir = new THREE.Vector3(0, 0, 1).applyEuler(playerRot).normalize();
    const spawnPos = playerPos.clone().add(forwardDir.clone().multiplyScalar(1.2));

    // Aim Assist: snap toward nearest enemy within a forgiving cone
    const ASSIST_CONE_RAD = THREE.MathUtils.degToRad(24);
    const ASSIST_MAX_RANGE = 115;
    let fireDir = forwardDir.clone();
    let bestAngle = ASSIST_CONE_RAD;
    let bestEnemy = null;

    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      const toEnemy = new THREE.Vector3().subVectors(enemy.position, spawnPos);
      const dist = toEnemy.length();
      if (dist > ASSIST_MAX_RANGE) continue;
      toEnemy.normalize();
      const angle = forwardDir.angleTo(toEnemy);
      if (angle < bestAngle) {
        bestAngle = angle;
        bestEnemy = enemy;
      }
    }

    if (bestEnemy) {
      fireDir = new THREE.Vector3().subVectors(bestEnemy.position, spawnPos).normalize();
    }

    const boltVel = fireDir.multiplyScalar(this.playerLaserSpeed).add(playerVel.clone().multiplyScalar(0.3));

    const mesh = new THREE.Mesh(this.playerBoltGeo, this.playerBoltMat);
    mesh.position.copy(spawnPos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), boltVel.clone().normalize());
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      position: spawnPos,
      velocity: boltVel,
      isEnemy: false,
      damage: 20,
      life: 2.2
    });

    this.laserCooldown = 0.16;
    return true;
  }

  // ------------------------------------------------------------
  // Fire Enemy Laser — now with real spread/inaccuracy
  // ------------------------------------------------------------
  _fireEnemyLaser(enemyPos, targetPos) {
    const dir = new THREE.Vector3().subVectors(targetPos, enemyPos).normalize();

    const spread = 0.06;
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();

    const spawnPos = enemyPos.clone().add(dir.clone().multiplyScalar(1.4));
    const boltVel = dir.multiplyScalar(this.enemyLaserSpeed);

    const mesh = new THREE.Mesh(this.enemyBoltGeo, this.enemyBoltMat);
    mesh.position.copy(spawnPos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), boltVel.clone().normalize());
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      position: spawnPos,
      velocity: boltVel,
      isEnemy: true,
      damage: 20,
      life: 2.5,
      source: enemyPos.clone()
    });

  }

  // Hit direction is expressed relative to the drone's heading so the HUD can
  // place an indicator without knowing the world-to-screen mapping:
  // 0° = front, +90° = right, ±180° = rear, -90° = left. `null` means the hit
  // had no meaningful horizontal direction (floor slam or hazard underfoot).
  _damageAngle(worldDir, playerYaw) {
    if (!worldDir) return null;
    const length = Math.hypot(worldDir.x, worldDir.z);
    if (length < 0.05) return null;

    const nx = worldDir.x / length;
    const nz = worldDir.z / length;
    // Object forward is local +Z. With +Y up that makes the pilot's right local
    // -X (and the chase camera's screen-right, which also looks along +Z).
    const forwardX = Math.sin(playerYaw);
    const forwardZ = Math.cos(playerYaw);
    const rightX = -Math.cos(playerYaw);
    const rightZ = Math.sin(playerYaw);

    const forward = nx * forwardX + nz * forwardZ;
    const right = nx * rightX + nz * rightZ;
    return THREE.MathUtils.radToDeg(Math.atan2(right, forward));
  }

  _recordDamage(kind, amount, worldDir, playerYaw) {
    this.pendingDamage.push({
      kind,
      amount,
      angle: this._damageAngle(worldDir, playerYaw)
    });
  }

  applyCollisionImpact(impactSpeed, playerPos, impactNormal = null, playerYaw = 0) {
    if (this.isPlayerDead || impactSpeed <= this.collisionMinSpeed) return false;

    const damage = Math.round((impactSpeed - this.collisionMinSpeed) * this.collisionDamagePerMps);
    if (damage <= 0) return false;

    // The surface normal points into the drone; damage came from the surface.
    const hitDir = impactNormal ? impactNormal.clone().multiplyScalar(-1) : null;
    this._recordDamage('collision', damage, hitDir, playerYaw);

    this.playerHealth = Math.max(0, this.playerHealth - damage);
    if (this.playerHealth <= 0) {
      this.isPlayerDead = true;
      this.respawnTimer = 3.0;
      this.spawnExplosion(playerPos);
    }
    return true;
  }

  spawnExplosion(pos) {
    const count = 35;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = [];

    for (let i = 0; i < count; i++) {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y;
      positions[i * 3 + 2] = pos.z;

      velocities.push(new THREE.Vector3(
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 22 + 4,
        (Math.random() - 0.5) * 22
      ));
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#fb923c',
      size: 1.1,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending
    });

    const points = new THREE.Points(geo, mat);
    this.scene.add(points);

    this.explosions.push({ points, velocities, life: 0.9, maxLife: 0.9 });
  }

  update(delta, playerPhysics) {
    if (this.laserCooldown > 0) this.laserCooldown -= delta;

    let hitRegistered = false;
    let playerHitRegistered = false;
    let hazardHit = false;

    // 1. Projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= delta;
      p.position.addScaledVector(p.velocity, delta);
      p.mesh.position.copy(p.position);

      let destroyed = false;

      if (p.position.y <= this.getGroundHeight(p.position.x, p.position.z) + 0.1) destroyed = true;

      if (!destroyed) {
        if (!p.isEnemy) {
          for (const enemy of this.enemies) {
            if (enemy.isDead) continue;
            if (p.position.distanceTo(enemy.position) < 4.5) {
              enemy.health -= p.damage;
              hitRegistered = true;

              if (enemy.health <= 0) {
                enemy.isDead = true;
                enemy.respawnTimer = 6.0;
                enemy.mesh.visible = false;
                this.kills += 1;
                this.score += 250;
                this.spawnExplosion(enemy.position);
              }
              destroyed = true;
              break;
            }
          }
        } else if (!this.isPlayerDead) {
          if (p.position.distanceTo(playerPhysics.position) < 2.0) {
            this.playerHealth = Math.max(0, this.playerHealth - p.damage);
            playerHitRegistered = true;

            const hitDir = new THREE.Vector3().subVectors(
              p.source || p.position,
              playerPhysics.position
            );
            this._recordDamage('laser', p.damage, hitDir, playerPhysics.rotation.y);

            if (this.playerHealth <= 0) {
              this.isPlayerDead = true;
              this.respawnTimer = 3.0;
              this.spawnExplosion(playerPhysics.position);
            }
            destroyed = true;
          }
        }
      }

      if (destroyed || p.life <= 0) {
        this.scene.remove(p.mesh);
        // Bolt geometry and materials are shared by every projectile, so they
        // must not be disposed per hit; dispose() releases them once.
        this.projectiles.splice(i, 1);
      }
    }

    // 2. Environmental Hazard Damage (e.g. lava zones)
    if (this.hazardZones.length > 0 && !this.isPlayerDead) {
      const groundY = this.getGroundHeight(playerPhysics.position.x, playerPhysics.position.z);
      const playerLowAltitude = playerPhysics.position.y < groundY + 6;
      let inHazard = false;

      if (playerLowAltitude) {
        for (const zone of this.hazardZones) {
          const dx = playerPhysics.position.x - zone.x;
          const dz = playerPhysics.position.z - zone.z;
          if (dx * dx + dz * dz < zone.radius * zone.radius) {
            inHazard = true;
            break;
          }
        }
      }

      if (inHazard) {
        this.hazardDamageTimer -= delta;
        if (this.hazardDamageTimer <= 0) {
          this.playerHealth = Math.max(0, this.playerHealth - 10);
          hazardHit = true;
          // Hazards damage from below the drone: no horizontal direction.
          this._recordDamage('hazard', 10, null, playerPhysics.rotation.y);
          this.hazardDamageTimer = 0.5;

          if (this.playerHealth <= 0 && !this.isPlayerDead) {
            this.isPlayerDead = true;
            this.respawnTimer = 3.0;
            this.spawnExplosion(playerPhysics.position);
          }
        }
      } else {
        this.hazardDamageTimer = 0;
      }
    }

    // 3. Enemy AI
    for (const enemy of this.enemies) {
      if (enemy.isDead) {
        enemy.respawnTimer -= delta;
        if (enemy.respawnTimer <= 0) {
          const spawn = this._ringSpawnPositions(playerPhysics.position, 1)[0];
          enemy.isDead = false;
          enemy.health = enemy.maxHealth;
          enemy.position.copy(spawn);
          enemy.patrolCenter.copy(spawn);
          enemy.patrolAngle = Math.random() * Math.PI * 2;
          enemy.fireCooldown = 1.5 + Math.random() * 1.5;
          enemy.mesh.position.copy(enemy.position);
          enemy.mesh.visible = true;
        }
        continue;
      }

      enemy.rotors.forEach((r, idx) => {
        r.rotation.y += 35 * delta * (idx % 2 === 0 ? 1 : -1);
      });

      const distToPlayer = enemy.position.distanceTo(playerPhysics.position);
      const playerIsHigh = playerPhysics.position.y > 28;

      if (!this.isPlayerDead && distToPlayer < 140) {
        const dirToPlayer = new THREE.Vector3().subVectors(playerPhysics.position, enemy.position).normalize();

        const targetRotationY = Math.atan2(dirToPlayer.x, dirToPlayer.z);
        enemy.rotation.y = THREE.MathUtils.lerp(enemy.rotation.y, targetRotationY, delta * (playerIsHigh ? 2.8 : 2.2));
        enemy.mesh.rotation.y = enemy.rotation.y;

        const desiredDistance = playerIsHigh ? 26 : 30;
        const chaseSpeed = playerIsHigh ? 13 : 11;

        if (distToPlayer > desiredDistance + 8) {
          enemy.position.addScaledVector(dirToPlayer, chaseSpeed * delta);
        } else if (distToPlayer < desiredDistance - 8) {
          enemy.position.addScaledVector(dirToPlayer, -chaseSpeed * 0.6 * delta);
        }

        if (playerIsHigh) {
          enemy.position.y = THREE.MathUtils.lerp(enemy.position.y, playerPhysics.position.y - 3, delta * 1.4);
        } else {
          enemy.position.y = THREE.MathUtils.lerp(enemy.position.y, playerPhysics.position.y + 1.5, delta * 1.4);
        }

        enemy.fireCooldown -= delta;

        const forward = new THREE.Vector3(0, 0, 1).applyEuler(enemy.mesh.rotation);
        const aimAlignment = forward.dot(dirToPlayer);

        if (enemy.fireCooldown <= 0 && aimAlignment > 0.93 && distToPlayer < 85) {
          this._fireEnemyLaser(enemy.position, playerPhysics.position);
          enemy.fireCooldown = 2.2 + Math.random() * 1.4;
        }
      } else {
        enemy.patrolAngle += delta * 0.45;
        const targetX = enemy.patrolCenter.x + Math.cos(enemy.patrolAngle) * enemy.patrolRadius;
        const targetZ = enemy.patrolCenter.z + Math.sin(enemy.patrolAngle) * enemy.patrolRadius;

        const moveDir = new THREE.Vector3(targetX - enemy.position.x, 0, targetZ - enemy.position.z).normalize();
        enemy.position.x += moveDir.x * 10 * delta;
        enemy.position.z += moveDir.z * 10 * delta;
        enemy.rotation.y = Math.atan2(moveDir.x, moveDir.z);
        enemy.mesh.rotation.y = enemy.rotation.y;
      }

      enemy.mesh.position.copy(enemy.position);
    }

    // 4. Explosions
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i];
      exp.life -= delta;
      const positions = exp.points.geometry.attributes.position.array;

      for (let j = 0; j < exp.velocities.length; j++) {
        positions[j * 3] += exp.velocities[j].x * delta;
        positions[j * 3 + 1] += exp.velocities[j].y * delta;
        positions[j * 3 + 2] += exp.velocities[j].z * delta;
        exp.velocities[j].y -= 9.81 * delta * 0.5;
      }

      exp.points.geometry.attributes.position.needsUpdate = true;
      exp.points.material.opacity = Math.max(0, exp.life / exp.maxLife);

      if (exp.life <= 0) {
        this.scene.remove(exp.points);
        exp.points.geometry.dispose();
        exp.points.material.dispose();
        this.explosions.splice(i, 1);
      }
    }

    // 5. Player Respawn
    if (this.isPlayerDead) {
      this.respawnTimer -= delta;
      if (this.respawnTimer <= 0) {
        this.isPlayerDead = false;
        this.playerHealth = this.playerMaxHealth;
        playerPhysics.position.set(0, 2, 0);
        playerPhysics.velocity.set(0, 0, 0);
        playerPhysics.rotation.set(0, 0, 0);
        playerPhysics.throttle = 0;
      }
    }

    // One HUD event per frame: the largest hit wins, so a big collision is not
    // hidden by a simultaneous bolt or hazard tick.
    let damageEvent = null;
    if (this.pendingDamage.length > 0) {
      damageEvent = this.pendingDamage.reduce((best, hit) => (hit.amount > best.amount ? hit : best));
      this.pendingDamage = [];
    }

    return {
      hitRegistered,
      playerHitRegistered,
      hazardHit,
      damageEvent,
      isDead: this.isPlayerDead,
      respawnCountdown: Math.ceil(this.respawnTimer)
    };
  }

  getRadarEnemies() {
    return this.enemies
      .filter((e) => !e.isDead)
      .map((e) => ({ x: e.position.x, z: e.position.z, y: e.position.y }));
  }

  dispose() {
    this.projectiles.forEach((p) => this.scene.remove(p.mesh));
    this.enemies.forEach((e) => this.scene.remove(e.mesh));
    this.explosions.forEach((e) => this.scene.remove(e.points));
    this.projectiles = [];
    this.enemies = [];
    this.explosions = [];

    this.playerBoltGeo.dispose();
    this.enemyBoltGeo.dispose();
    this.playerBoltMat.dispose();
    this.enemyBoltMat.dispose();
  }
}