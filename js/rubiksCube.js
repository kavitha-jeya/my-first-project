import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const FACE_DEFS = [
  { axis: 'x', dir: 1, key: 'R', color: 0xff1e3c, normal: new THREE.Vector3(1, 0, 0) },
  { axis: 'x', dir: -1, key: 'L', color: 0xff6f00, normal: new THREE.Vector3(-1, 0, 0) },
  { axis: 'y', dir: 1, key: 'U', color: 0xffffff, normal: new THREE.Vector3(0, 1, 0) },
  { axis: 'y', dir: -1, key: 'D', color: 0xffe600, normal: new THREE.Vector3(0, -1, 0) },
  { axis: 'z', dir: 1, key: 'F', color: 0x00d964, normal: new THREE.Vector3(0, 0, 1) },
  { axis: 'z', dir: -1, key: 'B', color: 0x0077ff, normal: new THREE.Vector3(0, 0, -1) }
];

function normalizeTurns(t) {
  let n = ((t % 4) + 4) % 4;
  if (n === 3) n = -1;
  return n;
}

function createGlitterMaps() {
  const size = 256;

  // Normal map for sparkling crystalline micro-facets
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d');
  nCtx.fillStyle = 'rgb(128, 128, 255)';
  nCtx.fillRect(0, 0, size, size);

  // Roughness map (mostly smooth glossy, ultra-mirror at micro-flakes)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  rCtx.fillStyle = 'rgb(46, 46, 46)';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2400; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const flake = Math.random() > 0.72 ? 2.2 : 1.3;

    // Random tilted facet normal so different angles catch sparkles dynamically
    const nx = Math.floor(64 + Math.random() * 128);
    const ny = Math.floor(64 + Math.random() * 128);
    const nz = Math.floor(205 + Math.random() * 50);
    nCtx.fillStyle = `rgb(${nx}, ${ny}, ${nz})`;
    nCtx.fillRect(x, y, flake, flake);

    const rVal = Math.floor(6 + Math.random() * 20);
    rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
    rCtx.fillRect(x, y, flake, flake);
  }

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(1.8, 1.8);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1.8, 1.8);

  return { normalMap, roughnessMap };
}

function createRoundedSquareShape(size, radius) {
  const s = size * 0.5;
  const r = Math.min(radius, s * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-s + r, -s);
  shape.lineTo(s - r, -s);
  shape.quadraticCurveTo(s, -s, s, -s + r);
  shape.lineTo(s, s - r);
  shape.quadraticCurveTo(s, s, s - r, s);
  shape.lineTo(-s + r, s);
  shape.quadraticCurveTo(-s, s, -s, s - r);
  shape.lineTo(-s, -s + r);
  shape.quadraticCurveTo(-s, -s, -s + r, -s);
  return shape;
}

/**
 * Full 3D Rubik's Cube supporting 2x2, 3x3, and 4x4 sizes,
 * live slice dragging, 90-degree snap animation, move history, and solver stack.
 */
export class RubiksCube {
  constructor(scene, callbacks = {}) {
    this.scene = scene;
    this.callbacks = callbacks;

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.pivot = new THREE.Group();
    this.rootGroup.add(this.pivot);

    this.size = 3;
    this.totalSpan = 2.94;
    this.step = 1;
    this.cubieSize = 0.94;

    this.cubies = [];
    this.pickMeshes = [];

    this.bodyMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x111520,
      roughness: 0.28,
      metalness: 0.36,
      clearcoat: 0.75,
      clearcoatRoughness: 0.16,
      reflectivity: 0.8
    });

    const { normalMap, roughnessMap } = createGlitterMaps();

    this.stickerMaterials = new Map();
    for (const face of FACE_DEFS) {
      this.stickerMaterials.set(
        face.key,
        new THREE.MeshPhysicalMaterial({
          color: face.color,
          roughness: 0.15,
          roughnessMap,
          normalMap,
          normalScale: new THREE.Vector2(0.22, 0.22),
          metalness: 0.1,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          iridescence: 0.28,
          iridescenceIOR: 1.44,
          emissive: new THREE.Color(face.color),
          emissiveIntensity: 0.085
        })
      );
    }

    // Highlight ring around active slice
    this.sliceHighlight = null;

    // Animation & queue state
    this.activeDrag = null;
    this.activeAnim = null;
    this.moveQueue = [];
    this.mode = 'idle'; // 'idle' | 'scrambling' | 'autosolving'

    this.userHistory = [];
    this.solveStack = [];
    this.celebrateTimer = 0;

    this._sharedGeometries = [];
    this.build(3);
  }

  _disposeCubeMeshes() {
    for (const cubie of this.cubies) {
      this.rootGroup.remove(cubie);
      this.pivot.remove(cubie);
    }
    this.cubies = [];
    this.pickMeshes = [];

    for (const geo of this._sharedGeometries) {
      geo.dispose();
    }
    this._sharedGeometries = [];

    if (this.sliceHighlight) {
      this.pivot.remove(this.sliceHighlight);
      this.sliceHighlight.geometry.dispose();
      this.sliceHighlight.material.dispose();
      this.sliceHighlight = null;
    }
  }

  build(size) {
    this.cancelAnimations();
    this._disposeCubeMeshes();

    this.size = size;
    this.step = this.totalSpan / size;
    this.cubieSize = this.step * (size === 4 ? 0.93 : 0.945);

    const bodyGeo = new RoundedBoxGeometry(
      this.cubieSize,
      this.cubieSize,
      this.cubieSize,
      4,
      this.cubieSize * 0.095
    );
    const stickerWidth = this.cubieSize * 0.89;
    const stickerShape = createRoundedSquareShape(stickerWidth, stickerWidth * 0.16);
    const stickerDepth = this.cubieSize * 0.068;
    const stickerGeo = new THREE.ExtrudeGeometry(stickerShape, {
      depth: stickerDepth,
      bevelEnabled: true,
      bevelThickness: this.cubieSize * 0.024,
      bevelSize: this.cubieSize * 0.024,
      bevelSegments: 4
    });
    stickerGeo.center();

    this._sharedGeometries.push(bodyGeo, stickerGeo);

    const halfOffset = (size - 1) / 2;
    const faceOffset = this.cubieSize * 0.5 + stickerDepth * 0.25;

    for (let ix = 0; ix < size; ix++) {
      for (let iy = 0; iy < size; iy++) {
        for (let iz = 0; iz < size; iz++) {
          const isOuter =
            ix === 0 || ix === size - 1 ||
            iy === 0 || iy === size - 1 ||
            iz === 0 || iz === size - 1;
          if (!isOuter) continue;

          const cubie = new THREE.Group();
          cubie.position.set(
            (ix - halfOffset) * this.step,
            (iy - halfOffset) * this.step,
            (iz - halfOffset) * this.step
          );
          cubie.userData.grid = { x: ix, y: iy, z: iz };

          const bodyMesh = new THREE.Mesh(bodyGeo, this.bodyMaterial);
          bodyMesh.userData.cubie = cubie;
          bodyMesh.userData.isBody = true;
          cubie.add(bodyMesh);
          this.pickMeshes.push(bodyMesh);

          const coords = { x: ix, y: iy, z: iz };
          for (const face of FACE_DEFS) {
            const coord = coords[face.axis];
            const isMatchingBoundary =
              (face.dir === 1 && coord === size - 1) ||
              (face.dir === -1 && coord === 0);

            if (!isMatchingBoundary) continue;

            const stickerMesh = new THREE.Mesh(
              stickerGeo,
              this.stickerMaterials.get(face.key)
            );

            stickerMesh.position.copy(face.normal).multiplyScalar(faceOffset);
            if (face.axis === 'x') {
              stickerMesh.rotation.y = face.dir * (Math.PI / 2);
            } else if (face.axis === 'y') {
              stickerMesh.rotation.x = -face.dir * (Math.PI / 2);
            } else if (face.dir === -1) {
              stickerMesh.rotation.y = Math.PI;
            }

            stickerMesh.userData.cubie = cubie;
            stickerMesh.userData.isSticker = true;
            stickerMesh.userData.colorKey = face.key;
            stickerMesh.userData.localNormal = face.normal.clone();

            cubie.add(stickerMesh);
            this.pickMeshes.push(stickerMesh);
          }

          this.rootGroup.add(cubie);
          this.cubies.push(cubie);
        }
      }
    }

    this.userHistory = [];
    this.solveStack = [];
    this.moveQueue = [];
    this.mode = 'idle';
    this.celebrateTimer = 0;
    this._setStickerGlow(0.085);
  }

  _showSliceHighlight(axis, sliceIndex, color = 0x60a5fa) {
    this._hideSliceHighlight();

    const span = this.totalSpan + 0.16;
    const thickness = this.step * 0.98;
    const dims = [span, span, span];
    const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    dims[axisIdx] = thickness;

    const boxGeo = new THREE.BoxGeometry(dims[0], dims[1], dims[2]);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    boxGeo.dispose();

    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72
    });

    this.sliceHighlight = new THREE.LineSegments(edgesGeo, mat);
    const offset = (sliceIndex - (this.size - 1) / 2) * this.step;
    this.sliceHighlight.position[axis] = offset;
    this.pivot.add(this.sliceHighlight);
  }

  _hideSliceHighlight() {
    if (this.sliceHighlight) {
      this.pivot.remove(this.sliceHighlight);
      this.sliceHighlight.geometry.dispose();
      this.sliceHighlight.material.dispose();
      this.sliceHighlight = null;
    }
  }

  _attachSliceToPivot(axis, sliceIndex) {
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.updateMatrixWorld(true);

    for (const cubie of this.cubies) {
      if (cubie.userData.grid[axis] === sliceIndex) {
        this.pivot.attach(cubie);
      }
    }
  }

  _finalizePivot(axis, targetAngle) {
    this.pivot.rotation[axis] = targetAngle;
    this.pivot.updateMatrixWorld(true);

    const halfOffset = (this.size - 1) / 2;
    const children = [...this.pivot.children];

    for (const child of children) {
      if (child === this.sliceHighlight) continue;
      this.rootGroup.attach(child);

      // Snap position cleanly to exact grid coordinate
      const gx = Math.round(child.position.x / this.step + halfOffset);
      const gy = Math.round(child.position.y / this.step + halfOffset);
      const gz = Math.round(child.position.z / this.step + halfOffset);

      child.userData.grid = { x: gx, y: gy, z: gz };
      child.position.set(
        (gx - halfOffset) * this.step,
        (gy - halfOffset) * this.step,
        (gz - halfOffset) * this.step
      );

      // Snap rotation matrix to exact 90-degree orthogonal entries to prevent float drift
      const m = new THREE.Matrix4().makeRotationFromQuaternion(child.quaternion);
      const e = m.elements;
      for (let i = 0; i < 12; i++) {
        if (i % 4 !== 3) {
          e[i] = Math.round(e[i]);
        }
      }
      child.quaternion.setFromRotationMatrix(m).normalize();
    }

    this._hideSliceHighlight();
    this.pivot.rotation.set(0, 0, 0);
  }

  _recordMove(axis, sliceIndex, turns, source) {
    const normTurns = normalizeTurns(turns);
    if (normTurns === 0) return;

    if (source === 'user') {
      this.userHistory.push({ axis, sliceIndex, turns: normTurns });
    }

    // Update algebraic solver stack with inverse move
    const invTurns = normalizeTurns(-normTurns);
    const top = this.solveStack[this.solveStack.length - 1];
    if (top && top.axis === axis && top.sliceIndex === sliceIndex) {
      const merged = normalizeTurns(top.turns + invTurns);
      if (merged === 0) {
        this.solveStack.pop();
      } else {
        top.turns = merged;
      }
    } else {
      this.solveStack.push({ axis, sliceIndex, turns: invTurns });
    }

    if (this.callbacks.onMoveComplete) {
      this.callbacks.onMoveComplete({ axis, sliceIndex, turns: normTurns, source });
    }
  }

  /**
   * Begins interactive slice drag when user drags a picked cubie face.
   */
  beginSliceDrag(axis, sliceIndex, highlight = true) {
    if (this.isBusy()) return false;
    this._attachSliceToPivot(axis, sliceIndex);
    if (highlight) {
      this._showSliceHighlight(axis, sliceIndex, 0x60a5fa);
    }
    this.activeDrag = {
      axis,
      sliceIndex,
      angle: 0,
      lastAngle: 0,
      angularVelocity: 0
    };
    return true;
  }

  updateSliceDrag(angle, dt) {
    if (!this.activeDrag) return;
    if (dt > 0) {
      this.activeDrag.angularVelocity = (angle - this.activeDrag.angle) / dt;
    }
    this.activeDrag.lastAngle = this.activeDrag.angle;
    this.activeDrag.angle = angle;
    this.pivot.rotation[this.activeDrag.axis] = angle;
  }

  endSliceDrag() {
    if (!this.activeDrag) return;
    const { axis, sliceIndex, angle, angularVelocity } = this.activeDrag;
    this.activeDrag = null;

    const quarter = Math.PI / 2;
    // Velocity-assisted 90-degree snap
    const projectedAngle = angle + THREE.MathUtils.clamp(angularVelocity * 0.045, -0.45, 0.45);
    let turns = Math.round(projectedAngle / quarter);
    turns = THREE.MathUtils.clamp(turns, -2, 2);

    const targetAngle = turns * quarter;
    const delta = Math.abs(targetAngle - angle);
    const duration = Math.max(0.08, Math.min(0.2, delta * 0.14));

    this.activeAnim = {
      axis,
      sliceIndex,
      turns,
      source: 'user',
      startAngle: angle,
      targetAngle,
      elapsed: 0,
      duration,
      alreadyAttached: true
    };
  }

  enqueueMove(move, source = 'user', duration = 0.22) {
    this.moveQueue.push({
      axis: move.axis,
      sliceIndex: move.sliceIndex,
      turns: normalizeTurns(move.turns),
      source,
      duration
    });
    this._pumpQueue();
  }

  scramble() {
    if (this.isBusy() || this.activeDrag) return false;

    const moveCounts = { 2: 14, 3: 22, 4: 30 };
    const count = moveCounts[this.size] || 20;
    const axes = ['x', 'y', 'z'];
    const turnChoices = [-1, 1, 2];

    let prevAxis = null;
    this.mode = 'scrambling';
    this.userHistory = [];

    for (let i = 0; i < count; i++) {
      const candidateAxes = axes.filter((a) => a !== prevAxis);
      const axis = candidateAxes[Math.floor(Math.random() * candidateAxes.length)];
      prevAxis = axis;
      const sliceIndex = Math.floor(Math.random() * this.size);
      const turns = turnChoices[Math.floor(Math.random() * turnChoices.length)];
      this.moveQueue.push({
        axis,
        sliceIndex,
        turns,
        source: 'scramble',
        duration: 0.085
      });
    }

    this._pumpQueue();
    return true;
  }

  undoLastMove() {
    if (this.isBusy() || this.activeDrag || this.userHistory.length === 0) return false;
    const last = this.userHistory.pop();
    this.enqueueMove(
      {
        axis: last.axis,
        sliceIndex: last.sliceIndex,
        turns: normalizeTurns(-last.turns)
      },
      'undo',
      0.2
    );
    return true;
  }

  hintNextMove() {
    if (this.isBusy() || this.activeDrag || this.solveStack.length === 0) return false;
    const next = this.solveStack[this.solveStack.length - 1];
    this.enqueueMove(
      {
        axis: next.axis,
        sliceIndex: next.sliceIndex,
        turns: next.turns
      },
      'hint',
      0.34
    );
    return true;
  }

  startAutoSolve() {
    if (this.activeDrag || this.mode === 'scrambling') return false;
    if (this.solveStack.length === 0) return false;

    this.mode = 'autosolving';
    // Copy solveStack from top down into moveQueue
    const steps = [...this.solveStack].reverse();
    for (const m of steps) {
      this.moveQueue.push({
        axis: m.axis,
        sliceIndex: m.sliceIndex,
        turns: m.turns,
        source: 'autosolve',
        duration: 0.16
      });
    }
    this._pumpQueue();
    return true;
  }

  stopAutoSolve() {
    if (this.mode !== 'autosolving') return;
    this.moveQueue = [];
    this.mode = 'idle';
  }

  cancelAnimations() {
    if (this.activeAnim) {
      this._finalizePivot(this.activeAnim.axis, this.activeAnim.startAngle);
      this.activeAnim = null;
    }
    if (this.activeDrag) {
      this._finalizePivot(this.activeDrag.axis, 0);
      this.activeDrag = null;
    }
    this.moveQueue = [];
    this.mode = 'idle';
  }

  _pumpQueue() {
    if (this.activeAnim || this.activeDrag) return;
    if (this.moveQueue.length === 0) {
      const prevMode = this.mode;
      this.mode = 'idle';
      if (prevMode === 'scrambling' && this.callbacks.onScrambleComplete) {
        this.callbacks.onScrambleComplete();
      } else if (prevMode === 'autosolving' && this.callbacks.onAutoSolveComplete) {
        this.callbacks.onAutoSolveComplete();
      }
      return;
    }

    const next = this.moveQueue.shift();
    if (next.turns === 0) {
      this._pumpQueue();
      return;
    }

    this._attachSliceToPivot(next.axis, next.sliceIndex);
    if (next.source === 'hint') {
      this._showSliceHighlight(next.axis, next.sliceIndex, 0xfbbf24);
    }

    const quarter = Math.PI / 2;
    this.activeAnim = {
      axis: next.axis,
      sliceIndex: next.sliceIndex,
      turns: next.turns,
      source: next.source,
      startAngle: 0,
      targetAngle: next.turns * quarter,
      elapsed: 0,
      duration: next.duration,
      alreadyAttached: true
    };
  }

  update(dt) {
    // Handle celebration glow pulse
    if (this.celebrateTimer > 0) {
      this.celebrateTimer = Math.max(0, this.celebrateTimer - dt);
      const wave = Math.sin((1.8 - this.celebrateTimer) * Math.PI * 2.5) * 0.5 + 0.5;
      const fade = Math.min(1, this.celebrateTimer / 0.6);
      this._setStickerGlow(0.085 + 0.38 * wave * fade);
    } else {
      this._setStickerGlow(0.085);
    }

    if (!this.activeAnim) return;

    this.activeAnim.elapsed += dt;
    const t = Math.min(this.activeAnim.elapsed / this.activeAnim.duration, 1);
    // Cubic ease-out
    const eased = 1 - Math.pow(1 - t, 3);
    const angle = THREE.MathUtils.lerp(
      this.activeAnim.startAngle,
      this.activeAnim.targetAngle,
      eased
    );

    this.pivot.rotation[this.activeAnim.axis] = angle;

    if (t >= 1) {
      const finished = this.activeAnim;
      this.activeAnim = null;
      this._finalizePivot(finished.axis, finished.targetAngle);
      if (finished.turns !== 0) {
        this._recordMove(finished.axis, finished.sliceIndex, finished.turns, finished.source);
      }
      this._pumpQueue();
    }
  }

  triggerCelebrationGlow() {
    this.celebrateTimer = 1.8;
  }

  _setStickerGlow(intensity) {
    for (const mat of this.stickerMaterials.values()) {
      mat.emissiveIntensity = intensity;
    }
  }

  isBusy() {
    return Boolean(this.activeAnim || this.moveQueue.length > 0);
  }

  isSolved() {
    const faceBuckets = new Map();
    const tmpDir = new THREE.Vector3();

    for (const cubie of this.cubies) {
      for (const child of cubie.children) {
        if (!child.userData.isSticker) continue;
        tmpDir.copy(child.userData.localNormal).applyQuaternion(cubie.quaternion);
        const key = `${Math.round(tmpDir.x)},${Math.round(tmpDir.y)},${Math.round(tmpDir.z)}`;
        if (!faceBuckets.has(key)) {
          faceBuckets.set(key, new Set());
        }
        faceBuckets.get(key).add(child.userData.colorKey);
      }
    }

    if (faceBuckets.size !== 6) return false;
    for (const colorSet of faceBuckets.values()) {
      if (colorSet.size !== 1) return false;
    }
    return true;
  }

  getCanUndo() {
    return this.userHistory.length > 0 && !this.isBusy() && !this.activeDrag;
  }

  getCanSolve() {
    return this.solveStack.length > 0 && !this.activeDrag;
  }
}
