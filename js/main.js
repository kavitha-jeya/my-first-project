import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoundEngine } from './audio.js';
import { ConfettiSystem } from './confetti.js';
import { SmoothOrbitController } from './orbitController.js';
import { RubiksCube } from './rubiksCube.js';

const STORAGE_BEST_PREFIX = 'cubeforge_best_ms_';
const STORAGE_MUTE_KEY = 'cubeforge_muted';

class CubeApp {
  constructor() {
    this.container = document.getElementById('canvas-container');
    this.confettiCanvas = document.getElementById('confetti-canvas');

    // HUD elements
    this.statusBadge = document.getElementById('status-badge');
    this.moveCounterEl = document.getElementById('move-counter');
    this.timerEl = document.getElementById('timer-display');
    this.bestTimeEl = document.getElementById('best-time-display');
    this.toastEl = document.getElementById('toast');

    this.sizeButtons = Array.from(document.querySelectorAll('.size-btn'));
    this.btnMute = document.getElementById('btn-mute');
    this.iconSoundOn = document.getElementById('icon-sound-on');
    this.iconSoundOff = document.getElementById('icon-sound-off');

    this.btnScramble = document.getElementById('btn-scramble');
    this.btnUndo = document.getElementById('btn-undo');
    this.btnHint = document.getElementById('btn-hint');
    this.btnSolve = document.getElementById('btn-solve');
    this.btnSolveLabel = document.getElementById('btn-solve-label');
    this.btnReset = document.getElementById('btn-reset');
    this.btnCameraReset = document.getElementById('btn-camera-reset');
    this.btnAutoOrbit = document.getElementById('btn-auto-orbit');

    // Modal elements
    this.winModal = document.getElementById('win-modal');
    this.winBadge = document.getElementById('win-badge');
    this.winTitle = document.getElementById('win-title');
    this.winSubtitle = document.getElementById('win-subtitle');
    this.winTimeEl = document.getElementById('win-time');
    this.winMovesEl = document.getElementById('win-moves');
    this.winModeEl = document.getElementById('win-mode');
    this.winRecordBanner = document.getElementById('win-record-banner');
    this.btnModalScramble = document.getElementById('btn-modal-scramble');
    this.btnModalClose = document.getElementById('btn-modal-close');

    // Subsystems
    this.sound = new SoundEngine();
    const savedMuted = localStorage.getItem(STORAGE_MUTE_KEY) === '1';
    this.sound.setMuted(savedMuted);
    this._syncMuteIcon();

    this.confetti = new ConfettiSystem(this.confettiCanvas);

    // Game state
    this.gameState = 'ready'; // 'ready' | 'scrambling' | 'scrambled' | 'playing' | 'solved'
    this.moveCount = 0;
    this.timerRunning = false;
    this.timerStartPerf = 0;
    this.elapsedMs = 0;
    this.wasScrambled = false;
    this.usedAssist = false;
    this.toastTimeout = null;

    // Three.js scene setup
    this._initScene();

    // Pointer / raycasting state
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.faceGesture = null;

    this._bindEvents();
    this._updateBestTimeDisplay();
    this._updateHud();

    this.lastFrameTime = performance.now();
    this._animate(this.lastFrameTime);
  }

  _initScene() {
    this.scene = new THREE.Scene();

    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, width / Math.max(height, 1), 0.1, 100);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.container.appendChild(this.renderer.domElement);

    // Studio environment reflections for glossy stickers
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.95;
    pmrem.dispose();

    // Symmetric 360-degree studio lighting so all 6 faces glow vividly from every angle
    const hemi = new THREE.HemisphereLight(0xf4f7ff, 0x94a3b8, 1.15);
    this.scene.add(hemi);

    const lightDirs = [
      [7, 9, 8, 1.1],
      [-7, -9, -8, 1.0],
      [-7, 8, -7, 0.85],
      [7, -8, 7, 0.85]
    ];
    for (const [lx, ly, lz, intensity] of lightDirs) {
      const dir = new THREE.DirectionalLight(0xffffff, intensity);
      dir.position.set(lx, ly, lz);
      this.scene.add(dir);
    }

    // Soft camera-following specular light so whichever face you inspect glints cleanly
    this.cameraLight = new THREE.DirectionalLight(0xffffff, 0.65);
    this.scene.add(this.cameraLight);

    // Orbiting accent sparkle lights to catch micro-glitter facets on the cube
    this.glintLightA = new THREE.PointLight(0x7dd3fc, 2.8, 22, 1.3);
    this.glintLightB = new THREE.PointLight(0xf0abfc, 2.4, 22, 1.3);
    this.scene.add(this.glintLightA, this.glintLightB);

    this._initSparkleField();

    this.orbit = new SmoothOrbitController(this.camera, this.renderer.domElement);

    this.cube = new RubiksCube(this.scene, {
      onMoveComplete: (info) => this._handleMoveComplete(info),
      onScrambleComplete: () => this._handleScrambleComplete(),
      onAutoSolveComplete: () => this._handleAutoSolveComplete()
    });
  }

  _bindEvents() {
    window.addEventListener('resize', () => this._onResize());

    const dom = this.renderer.domElement;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    window.addEventListener('pointermove', (e) => this._onPointerMove(e));
    window.addEventListener('pointerup', (e) => this._onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this._onPointerUp(e));

    // Size buttons
    for (const btn of this.sizeButtons) {
      btn.addEventListener('click', () => {
        const nextSize = Number(btn.dataset.size);
        if (nextSize === this.cube.size && this.gameState === 'ready') return;
        this.sound.playUiClick();
        this._switchSize(nextSize);
      });
    }

    // Mute toggle
    this.btnMute.addEventListener('click', () => {
      const next = !this.sound.isMuted();
      this.sound.setMuted(next);
      localStorage.setItem(STORAGE_MUTE_KEY, next ? '1' : '0');
      this._syncMuteIcon();
      if (!next) this.sound.playUiClick();
      this.showToast(next ? 'Sound muted' : 'Sound enabled');
    });

    // Action buttons
    this.btnScramble.addEventListener('click', () => {
      this.sound.playUiClick();
      this._startScramble();
    });

    this.btnUndo.addEventListener('click', () => {
      if (this.cube.undoLastMove()) {
        this.sound.playUiClick();
        this._updateHud();
      }
    });

    this.btnHint.addEventListener('click', () => {
      if (this.cube.mode === 'autosolving') return;
      if (!this.cube.getCanSolve()) {
        this.showToast('Cube is already solved!');
        return;
      }
      if (this.cube.hintNextMove()) {
        this.sound.playUiClick();
        this.usedAssist = true;
        if (!this.timerRunning && this.gameState === 'scrambled') {
          this._startTimer();
          this.gameState = 'playing';
        }
        this.showToast('Hint step applied');
        this._updateHud();
      }
    });

    this.btnSolve.addEventListener('click', () => {
      this.sound.playUiClick();
      if (this.cube.mode === 'autosolving') {
        this.cube.stopAutoSolve();
        this.showToast('Auto-solve paused');
        this._updateHud();
        return;
      }
      if (!this.cube.getCanSolve()) {
        this.showToast('Cube is already solved!');
        return;
      }
      this.usedAssist = true;
      if (this.cube.startAutoSolve()) {
        if (!this.timerRunning && this.gameState === 'scrambled') {
          this._startTimer();
          this.gameState = 'playing';
        }
        this.showToast('Auto-solving...');
        this._updateHud();
      }
    });

    this.btnReset.addEventListener('click', () => {
      this.sound.playUiClick();
      this._resetCube();
      this.showToast('Cube reset');
    });

    this.btnCameraReset.addEventListener('click', () => {
      this.sound.playUiClick();
      this._setAutoOrbit(false);
      this.orbit.resetView();
      this.showToast('Camera reset');
    });

    this.btnAutoOrbit.addEventListener('click', () => {
      this.sound.playUiClick();
      const next = !this.orbit.isAutoOrbit();
      this._setAutoOrbit(next);
      this.showToast(next ? '360° showcase orbit on' : '360° showcase orbit off');
    });

    // Modal actions
    this.btnModalScramble.addEventListener('click', () => {
      this.sound.playUiClick();
      this._hideWinModal();
      this._startScramble();
    });

    this.btnModalClose.addEventListener('click', () => {
      this.sound.playUiClick();
      this._hideWinModal();
    });

    this.winModal.addEventListener('click', (e) => {
      if (e.target === this.winModal) {
        this._hideWinModal();
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (this.cube.undoLastMove()) {
          this._updateHud();
        }
      } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
        this.orbit.resetView();
      } else if (e.key.toLowerCase() === 'h' && !e.ctrlKey && !e.metaKey) {
        this.btnHint.click();
      } else if (e.key === 'Escape' && !this.winModal.classList.contains('hidden')) {
        this._hideWinModal();
      }
    });
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.orbit.updateResponsiveDistance();
  }

  _raycastCube(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.cube.pickMeshes, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const cubie = hit.object.userData.cubie;
    if (!cubie) return null;

    const rawNormal = new THREE.Vector3();
    if (hit.object.userData.isSticker) {
      rawNormal.copy(hit.object.userData.localNormal).transformDirection(cubie.matrixWorld);
    } else if (hit.face) {
      rawNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    } else {
      return null;
    }

    // Snap world normal to dominant cardinal axis (±X, ±Y, ±Z)
    const ax = Math.abs(rawNormal.x);
    const ay = Math.abs(rawNormal.y);
    const az = Math.abs(rawNormal.z);
    const normal = new THREE.Vector3();
    if (ax >= ay && ax >= az) {
      normal.x = Math.sign(rawNormal.x) || 1;
    } else if (ay >= ax && ay >= az) {
      normal.y = Math.sign(rawNormal.y) || 1;
    } else {
      normal.z = Math.sign(rawNormal.z) || 1;
    }

    return {
      cubie,
      normal,
      point: hit.point.clone()
    };
  }

  _projectToScreen(worldVec) {
    const projected = worldVec.clone().project(this.camera);
    return {
      x: (projected.x * 0.5 + 0.5) * window.innerWidth,
      y: (-projected.y * 0.5 + 0.5) * window.innerHeight
    };
  }

  _onPointerDown(e) {
    // Allow right-click or middle-click anywhere to orbit immediately
    const forceOrbit = e.button === 2 || e.button === 1;
    const canPickCube =
      !forceOrbit &&
      !this.faceGesture &&
      this.orbit.activePointers.size === 0 &&
      !this.cube.isBusy() &&
      this.gameState !== 'scrambling';

    if (canPickCube) {
      const hit = this._raycastCube(e.clientX, e.clientY);
      if (hit) {
        this.faceGesture = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          lastTime: performance.now(),
          cubie: hit.cubie,
          normal: hit.normal,
          hitPoint: hit.point,
          committed: false,
          axis: null,
          rSign: 1,
          screenUnit: null
        };
        this.container.classList.add('twisting');
        return;
      }
    }

    // If a second finger touches during a face gesture, abort uncommitted face gesture into multi-touch orbit
    if (this.faceGesture && !this.faceGesture.committed) {
      this.faceGesture = null;
      this.container.classList.remove('twisting');
    }

    if (this.orbit.isAutoOrbit()) {
      this._setAutoOrbit(false);
    }

    this.orbit.startPointer(e.pointerId, e.clientX, e.clientY);
    this.container.classList.add('orbiting');
  }

  _setAutoOrbit(enabled) {
    this.orbit.setAutoOrbit(enabled);
    this.btnAutoOrbit.classList.toggle('active-glow', enabled);
    this.btnAutoOrbit.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  }

  _onPointerMove(e) {
    if (this.faceGesture && e.pointerId === this.faceGesture.pointerId) {
      const totalDx = e.clientX - this.faceGesture.startX;
      const totalDy = e.clientY - this.faceGesture.startY;
      const now = performance.now();
      const dt = Math.max((now - this.faceGesture.lastTime) / 1000, 0.001);
      this.faceGesture.lastTime = now;

      if (!this.faceGesture.committed) {
        if (Math.hypot(totalDx, totalDy) < 7) return;

        // Compute the two tangent cardinal axes on the clicked face
        const tangents = [
          new THREE.Vector3(1, 0, 0),
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(0, 0, 1)
        ].filter((v) => Math.abs(v.dot(this.faceGesture.normal)) < 0.5);

        const p0 = this._projectToScreen(this.faceGesture.hitPoint);
        const p1 = this._projectToScreen(this.faceGesture.hitPoint.clone().add(tangents[0]));
        const p2 = this._projectToScreen(this.faceGesture.hitPoint.clone().add(tangents[1]));

        const s1 = { x: p1.x - p0.x, y: p1.y - p0.y };
        const s2 = { x: p2.x - p0.x, y: p2.y - p0.y };

        const len1 = Math.hypot(s1.x, s1.y) || 1;
        const len2 = Math.hypot(s2.x, s2.y) || 1;

        const u1 = { x: s1.x / len1, y: s1.y / len1 };
        const u2 = { x: s2.x / len2, y: s2.y / len2 };

        const dot1 = totalDx * u1.x + totalDy * u1.y;
        const dot2 = totalDx * u2.x + totalDy * u2.y;

        const pickFirst = Math.abs(dot1) >= Math.abs(dot2);
        const chosenTangent = pickFirst ? tangents[0] : tangents[1];
        const chosenUnit = pickFirst ? u1 : u2;

        // Right-hand rule: rotation axis = faceNormal x tangentDirection
        const rotVec = new THREE.Vector3().crossVectors(this.faceGesture.normal, chosenTangent);
        let axis = 'x';
        let rSign = 1;
        if (Math.abs(rotVec.x) > 0.5) {
          axis = 'x';
          rSign = Math.sign(rotVec.x);
        } else if (Math.abs(rotVec.y) > 0.5) {
          axis = 'y';
          rSign = Math.sign(rotVec.y);
        } else {
          axis = 'z';
          rSign = Math.sign(rotVec.z);
        }

        const sliceIndex = this.faceGesture.cubie.userData.grid[axis];
        if (!this.cube.beginSliceDrag(axis, sliceIndex, true)) {
          this.faceGesture = null;
          this.container.classList.remove('twisting');
          return;
        }

        this.faceGesture.committed = true;
        this.faceGesture.axis = axis;
        this.faceGesture.rSign = rSign;
        this.faceGesture.screenUnit = chosenUnit;
      }

      const proj =
        totalDx * this.faceGesture.screenUnit.x +
        totalDy * this.faceGesture.screenUnit.y;
      const pixelsPer90 = THREE.MathUtils.clamp(
        Math.min(window.innerWidth, window.innerHeight) * 0.21,
        90,
        175
      );
      const angle = this.faceGesture.rSign * (proj / pixelsPer90) * (Math.PI / 2);
      this.cube.updateSliceDrag(angle, dt);
      return;
    }

    if (this.orbit.activePointers.has(e.pointerId)) {
      this.orbit.movePointer(e.pointerId, e.clientX, e.clientY);
      return;
    }

    // Hover cursor feedback on desktop
    if (e.pointerType === 'mouse' && !this.cube.isBusy()) {
      const hit = this._raycastCube(e.clientX, e.clientY);
      this.container.classList.toggle('hovering-cube', Boolean(hit));
    }
  }

  _onPointerUp(e) {
    if (this.faceGesture && e.pointerId === this.faceGesture.pointerId) {
      if (this.faceGesture.committed) {
        this.cube.endSliceDrag();
      }
      this.faceGesture = null;
      this.container.classList.remove('twisting');
      return;
    }

    if (this.orbit.activePointers.has(e.pointerId)) {
      this.orbit.endPointer(e.pointerId);
      if (!this.orbit.isOrbiting()) {
        this.container.classList.remove('orbiting');
      }
    }
  }

  _switchSize(size) {
    this._hideWinModal();
    this.confetti.clear();
    this.sizeButtons.forEach((b) => {
      const active = Number(b.dataset.size) === size;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    this.cube.build(size);
    this._resetGameCounters();
    this._updateBestTimeDisplay();
    this._updateHud();
    this.showToast(`${size}×${size} Cube ready`);
  }

  _startScramble() {
    if (this.cube.isBusy() || this.faceGesture) return;
    this._hideWinModal();
    this.confetti.clear();
    this._resetGameCounters();
    this.gameState = 'scrambling';
    this.wasScrambled = true;
    this.cube.scramble();
    this._updateHud();
  }

  _resetCube() {
    this._hideWinModal();
    this.confetti.clear();
    this.cube.build(this.cube.size);
    this._resetGameCounters();
    this._updateHud();
  }

  _resetGameCounters() {
    this.gameState = 'ready';
    this.moveCount = 0;
    this.timerRunning = false;
    this.timerStartPerf = 0;
    this.elapsedMs = 0;
    this.wasScrambled = false;
    this.usedAssist = false;
    this.timerEl.textContent = this._formatTime(0);
    this.moveCounterEl.textContent = '0';
  }

  _startTimer() {
    if (this.timerRunning) return;
    this.timerRunning = true;
    this.timerStartPerf = performance.now() - this.elapsedMs;
  }

  _stopTimer() {
    if (!this.timerRunning) return;
    this.elapsedMs = performance.now() - this.timerStartPerf;
    this.timerRunning = false;
    this.timerEl.textContent = this._formatTime(this.elapsedMs);
  }

  _handleMoveComplete({ source }) {
    if (source === 'scramble') {
      this.sound.playScrambleTick();
      return;
    }

    if (source === 'autosolve') {
      this.sound.playScrambleTick();
      this.moveCount += 1;
      this._updateHud();
      if (this.cube.mode === 'idle' && this.moveCount > 0 && this.cube.isSolved()) {
        this._handleSolved();
      }
      return;
    }

    if (source === 'user' || source === 'hint') {
      this.sound.playSliceTurn();
      this.moveCount += 1;

      if (this.gameState === 'ready' || this.gameState === 'scrambled' || this.gameState === 'solved') {
        this.gameState = 'playing';
        this._startTimer();
      }
    } else if (source === 'undo') {
      this.sound.playSliceTurn(0.8);
      this.moveCount = Math.max(0, this.moveCount - 1);
    }

    this._updateHud();

    if (this.moveCount > 0 && this.cube.isSolved()) {
      this._handleSolved();
    }
  }

  _handleScrambleComplete() {
    this.gameState = 'scrambled';
    this.moveCount = 0;
    this.elapsedMs = 0;
    this.timerRunning = false;
    this.timerEl.textContent = this._formatTime(0);
    this.moveCounterEl.textContent = '0';
    this._updateHud();
    this.showToast('Scrambled! Timer starts on your first move');
  }

  _handleAutoSolveComplete() {
    this._updateHud();
    if (this.cube.isSolved()) {
      this._handleSolved();
    }
  }

  _handleSolved() {
    this._stopTimer();
    this.gameState = 'solved';
    this.sound.playSolveFanfare();
    this.cube.triggerCelebrationGlow();
    this.confetti.burst(150);

    let isNewBest = false;
    if (this.wasScrambled && !this.usedAssist && this.elapsedMs > 0) {
      const key = `${STORAGE_BEST_PREFIX}${this.cube.size}`;
      const prevBest = Number(localStorage.getItem(key));
      if (!prevBest || this.elapsedMs < prevBest) {
        localStorage.setItem(key, String(Math.round(this.elapsedMs)));
        isNewBest = true;
        this._updateBestTimeDisplay();
      }
    }

    this._updateHud();
    this._showWinModal(isNewBest);
  }

  _showWinModal(isNewBest) {
    this.winTimeEl.textContent = this._formatTime(this.elapsedMs);
    this.winMovesEl.textContent = String(this.moveCount);
    this.winModeEl.textContent = `${this.cube.size}×${this.cube.size}`;

    if (this.usedAssist) {
      this.winBadge.textContent = 'Assisted Solve';
      this.winTitle.textContent = 'Cube Completed';
      this.winSubtitle.textContent = 'Solve without hints or auto-solve to set a personal best.';
    } else if (!this.wasScrambled) {
      this.winBadge.textContent = 'Free Play';
      this.winTitle.textContent = 'Back to Solved!';
      this.winSubtitle.textContent = 'Hit Scramble to start an official timed solve.';
    } else {
      this.winBadge.textContent = 'Cube Solved!';
      this.winTitle.textContent = isNewBest ? 'Record Breaker!' : 'Brilliant Solve';
      this.winSubtitle.textContent = 'Every face aligned to perfection.';
    }

    this.winRecordBanner.classList.toggle('hidden', !isNewBest);
    this.winModal.classList.remove('hidden');
  }

  _hideWinModal() {
    this.winModal.classList.add('hidden');
  }

  _updateBestTimeDisplay() {
    const key = `${STORAGE_BEST_PREFIX}${this.cube.size}`;
    const bestMs = Number(localStorage.getItem(key));
    this.bestTimeEl.textContent = bestMs > 0 ? this._formatTime(bestMs) : '--:--.-';
  }

  _updateHud() {
    this.moveCounterEl.textContent = String(this.moveCount);

    const isScrambling = this.cube.mode === 'scrambling';
    const isAutoSolving = this.cube.mode === 'autosolving';

    this.btnScramble.disabled = isScrambling || isAutoSolving;
    this.btnUndo.disabled = !this.cube.getCanUndo() || isScrambling || isAutoSolving;
    this.btnHint.disabled = isScrambling || isAutoSolving || !this.cube.getCanSolve();
    this.btnSolve.disabled = isScrambling || (!isAutoSolving && !this.cube.getCanSolve());

    if (isAutoSolving) {
      this.btnSolve.classList.add('active-danger');
      this.btnSolveLabel.textContent = 'Stop';
    } else {
      this.btnSolve.classList.remove('active-danger');
      this.btnSolveLabel.textContent = 'Auto-Solve';
    }

    this.sizeButtons.forEach((b) => {
      b.disabled = isScrambling || isAutoSolving;
    });

    // Status badge
    this.statusBadge.classList.remove('scrambled', 'solving', 'solved');
    if (isScrambling) {
      this.statusBadge.textContent = 'Scrambling';
      this.statusBadge.classList.add('scrambled');
    } else if (isAutoSolving) {
      this.statusBadge.textContent = 'Auto-Solving';
      this.statusBadge.classList.add('solving');
    } else if (this.gameState === 'scrambled') {
      this.statusBadge.textContent = 'Scrambled';
      this.statusBadge.classList.add('scrambled');
    } else if (this.gameState === 'playing') {
      this.statusBadge.textContent = 'Solving';
      this.statusBadge.classList.add('solving');
    } else if (this.gameState === 'solved') {
      this.statusBadge.textContent = 'Solved';
      this.statusBadge.classList.add('solved');
    } else {
      this.statusBadge.textContent = 'Ready';
    }
  }

  _syncMuteIcon() {
    const muted = this.sound.isMuted();
    this.iconSoundOn.classList.toggle('hidden', muted);
    this.iconSoundOff.classList.toggle('hidden', !muted);
    this.btnMute.classList.toggle('muted', muted);
    this.btnMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  showToast(message, durationMs = 2100) {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    clearTimeout(this.toastTimeout);
    this.toastTimeout = setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, durationMs);
  }

  _formatTime(ms) {
    const clamped = Math.max(0, ms);
    const totalTenths = Math.floor(clamped / 100);
    const tenths = totalTenths % 10;
    const totalSeconds = Math.floor(totalTenths / 10);
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60);
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }

  _initSparkleField() {
    // Procedural 4-point diamond star texture for crisp shimmering sparkles
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 64;
    texCanvas.height = 64;
    const ctx = texCanvas.getContext('2d');
    const c = 32;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, 28);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.25, 'rgba(220, 238, 255, 0.75)');
    grad.addColorStop(0.6, 'rgba(147, 197, 253, 0.18)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    // Crisp cross flare
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.ellipse(c, c, 24, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(c, c, 1.8, 24, 0, 0, Math.PI * 2);
    ctx.fill();

    const sparkleTex = new THREE.CanvasTexture(texCanvas);

    const count = 240;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    this._sparkleBaseColors = new Float32Array(count * 3);
    this._sparklePhases = new Float32Array(count);

    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0x93c5fd),
      new THREE.Color(0xc4b5fd),
      new THREE.Color(0xfde68a),
      new THREE.Color(0x67e8f9)
    ];

    for (let i = 0; i < count; i++) {
      // Distribute in a spherical shell around the cube (radius 4.6 .. 15)
      const radius = 4.6 + Math.random() * 10.4;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);

      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = radius * Math.cos(phi);

      const col = palette[Math.floor(Math.random() * palette.length)];
      this._sparkleBaseColors[i * 3] = col.r;
      this._sparkleBaseColors[i * 3 + 1] = col.g;
      this._sparkleBaseColors[i * 3 + 2] = col.b;
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;

      this._sparklePhases[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.28,
      map: sparkleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.sparkleField = new THREE.Points(geo, mat);
    this.scene.add(this.sparkleField);
  }

  _updateSparkles(nowMs, dt) {
    const t = nowMs * 0.001;

    // Orbit glint lights gently so cube glitter facets shimmer continuously
    if (this.glintLightA && this.glintLightB) {
      this.glintLightA.position.set(
        Math.cos(t * 0.75) * 5.6,
        Math.sin(t * 0.55) * 3.8 + 1.2,
        Math.sin(t * 0.75) * 5.6
      );
      this.glintLightB.position.set(
        Math.cos(-t * 0.6 + 2.1) * 5.8,
        Math.cos(t * 0.48) * 3.5 - 1.0,
        Math.sin(-t * 0.6 + 2.1) * 5.8
      );
    }

    if (!this.sparkleField) return;
    this.sparkleField.rotation.y += dt * 0.045;
    this.sparkleField.rotation.x += dt * 0.015;

    const colorAttr = this.sparkleField.geometry.getAttribute('color');
    const arr = colorAttr.array;
    const base = this._sparkleBaseColors;
    const phases = this._sparklePhases;
    const boost = this.cube.celebrateTimer > 0 ? 1.45 : 1.0;

    for (let i = 0; i < phases.length; i++) {
      // Twinkle curve with bright occasional diamond glints
      const s = Math.sin(t * 2.4 + phases[i]);
      const twinkle = (0.28 + 0.72 * Math.pow(s * 0.5 + 0.5, 2.2)) * boost;
      arr[i * 3] = base[i * 3] * twinkle;
      arr[i * 3 + 1] = base[i * 3 + 1] * twinkle;
      arr[i * 3 + 2] = base[i * 3 + 2] * twinkle;
    }
    colorAttr.needsUpdate = true;
  }

  _animate(now) {
    const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;

    if (this.timerRunning) {
      this.elapsedMs = now - this.timerStartPerf;
      this.timerEl.textContent = this._formatTime(this.elapsedMs);
    }

    this._updateSparkles(now, dt);
    this.orbit.update(dt);
    if (this.cameraLight) {
      this.cameraLight.position.copy(this.camera.position);
    }
    this.cube.update(dt);

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame((t) => this._animate(t));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new CubeApp();
});
