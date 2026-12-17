import * as THREE from 'three';

/**
 * Gimbal-lock-free 360-degree quaternion camera orbit controller
 * with smooth exponential damping, zoom, arrow-key orbit, and animated view reset.
 */
export class SmoothOrbitController {
  constructor(camera, domElement) {
    this.camera = camera;
    this.domElement = domElement;

    this.orientation = new THREE.Quaternion();
    this.defaultOrientation = new THREE.Quaternion();

    this.distance = 6.8;
    this.targetDistance = 6.8;
    this.defaultDistance = 6.8;
    this.minDistance = 4.2;
    this.maxDistance = 14.0;

    this.velYaw = 0;
    this.velPitch = 0;
    this.damping = 10.5;
    this.rotateSpeed = 0.0058;
    this.keyOrbitSpeed = 2.2; // rad/s

    this.activePointers = new Map();
    this.prevPinchDist = null;
    this.keysDown = new Set();

    // View reset slerp & 360° showcase auto-orbit state
    this.resetAnim = null;
    this.autoOrbit = false;
    this.autoOrbitTime = 0;

    this._tmpVecZ = new THREE.Vector3();
    this._tmpVecY = new THREE.Vector3();
    this._tmpVecX = new THREE.Vector3();
    this._tmpQuatYaw = new THREE.Quaternion();
    this._tmpQuatPitch = new THREE.Quaternion();

    this._setDefaultPose();
    this.orientation.copy(this.defaultOrientation);
    this.updateResponsiveDistance();
    this.distance = this.defaultDistance;
    this.targetDistance = this.defaultDistance;
    this._applyToCamera();

    this._bindEvents();
  }

  _setDefaultPose() {
    const eye = new THREE.Vector3(4.3, 3.4, 5.4).normalize();
    const target = new THREE.Vector3(0, 0, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const mat = new THREE.Matrix4().lookAt(eye, target, up);
    this.defaultOrientation.setFromRotationMatrix(mat);
  }

  updateResponsiveDistance() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(h, 1);
    // Pull camera back on narrow portrait screens so the cube clears top/bottom HUD cleanly
    const base = aspect < 0.75 ? 9.2 : aspect < 1.0 ? 8.1 : 6.7;
    const wasDefault = Math.abs(this.targetDistance - this.defaultDistance) < 0.2;
    this.defaultDistance = base;
    if (wasDefault) {
      this.targetDistance = base;
    }
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
          return;
        }
        e.preventDefault();
        this.keysDown.add(e.key);
        this.resetAnim = null;
      }
    };

    this._onKeyUp = (e) => {
      this.keysDown.delete(e.key);
    };

    this._onBlur = () => {
      this.keysDown.clear();
      this.activePointers.clear();
      this.prevPinchDist = null;
    };

    this._onWheel = (e) => {
      e.preventDefault();
      const delta = e.deltaY * 0.0045;
      this.targetDistance = THREE.MathUtils.clamp(
        this.targetDistance + delta,
        this.minDistance,
        this.maxDistance
      );
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    this.domElement.addEventListener('wheel', this._onWheel, { passive: false });
  }

  startPointer(pointerId, clientX, clientY) {
    this.resetAnim = null;
    this.activePointers.set(pointerId, { x: clientX, y: clientY });
    if (this.activePointers.size === 2) {
      this.prevPinchDist = this._getPinchDistance();
    }
  }

  movePointer(pointerId, clientX, clientY) {
    const prev = this.activePointers.get(pointerId);
    if (!prev) return;

    const dx = clientX - prev.x;
    const dy = clientY - prev.y;
    prev.x = clientX;
    prev.y = clientY;

    if (this.activePointers.size === 1) {
      this.velYaw += dx * this.rotateSpeed * 12;
      this.velPitch += dy * this.rotateSpeed * 12;
      this._rotateByDelta(dx * this.rotateSpeed, dy * this.rotateSpeed);
    } else if (this.activePointers.size === 2) {
      const dist = this._getPinchDistance();
      if (this.prevPinchDist !== null && dist > 0) {
        const pinchDelta = (this.prevPinchDist - dist) * 0.018;
        this.targetDistance = THREE.MathUtils.clamp(
          this.targetDistance + pinchDelta,
          this.minDistance,
          this.maxDistance
        );
      }
      this.prevPinchDist = dist;
    }
  }

  endPointer(pointerId) {
    this.activePointers.delete(pointerId);
    if (this.activePointers.size < 2) {
      this.prevPinchDist = null;
    }
  }

  isOrbiting() {
    return this.activePointers.size > 0;
  }

  _getPinchDistance() {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  _rotateByDelta(yawAngle, pitchAngle) {
    if (Math.abs(yawAngle) < 1e-7 && Math.abs(pitchAngle) < 1e-7) return;

    this._tmpVecY.set(0, 1, 0).applyQuaternion(this.orientation).normalize();
    this._tmpVecX.set(1, 0, 0).applyQuaternion(this.orientation).normalize();

    this._tmpQuatYaw.setFromAxisAngle(this._tmpVecY, -yawAngle);
    this._tmpQuatPitch.setFromAxisAngle(this._tmpVecX, -pitchAngle);

    this.orientation.premultiply(this._tmpQuatYaw);
    this.orientation.premultiply(this._tmpQuatPitch);
    this.orientation.normalize();
  }

  setAutoOrbit(enabled) {
    this.autoOrbit = Boolean(enabled);
  }

  isAutoOrbit() {
    return this.autoOrbit;
  }

  resetView(duration = 0.48) {
    this.velYaw = 0;
    this.velPitch = 0;
    this.resetAnim = {
      elapsed: 0,
      duration,
      startQuat: this.orientation.clone(),
      startDist: this.distance,
      endQuat: this.defaultOrientation.clone(),
      endDist: this.defaultDistance
    };
    this.targetDistance = this.defaultDistance;
  }

  update(dt) {
    // Handle animated reset
    if (this.resetAnim) {
      this.resetAnim.elapsed += dt;
      const t = Math.min(this.resetAnim.elapsed / this.resetAnim.duration, 1);
      // Cubic ease out
      const eased = 1 - Math.pow(1 - t, 3);
      this.orientation.slerpQuaternions(this.resetAnim.startQuat, this.resetAnim.endQuat, eased);
      this.distance = THREE.MathUtils.lerp(this.resetAnim.startDist, this.resetAnim.endDist, eased);
      if (t >= 1) {
        this.orientation.copy(this.resetAnim.endQuat);
        this.distance = this.resetAnim.endDist;
        this.resetAnim = null;
      }
      this._applyToCamera();
      return;
    }

    // Keyboard arrow orbit
    let keyX = 0;
    let keyY = 0;
    if (this.keysDown.has('ArrowLeft')) keyX -= 1;
    if (this.keysDown.has('ArrowRight')) keyX += 1;
    if (this.keysDown.has('ArrowUp')) keyY -= 1;
    if (this.keysDown.has('ArrowDown')) keyY += 1;

    if (keyX !== 0 || keyY !== 0) {
      const accel = this.keyOrbitSpeed * 8.5 * dt;
      this.velYaw += keyX * accel;
      this.velPitch += keyY * accel;
    }

    // Apply angular velocity when not actively dragging with pointer
    if (this.activePointers.size === 0) {
      if (Math.abs(this.velYaw) > 1e-4 || Math.abs(this.velPitch) > 1e-4) {
        this._rotateByDelta(this.velYaw * dt, this.velPitch * dt);
      } else if (this.autoOrbit) {
        this.autoOrbitTime += dt;
        this._rotateByDelta(dt * 0.58, Math.sin(this.autoOrbitTime * 0.85) * dt * 0.28);
      }
    }

    // Smooth exponential damping
    const damp = Math.exp(-this.damping * dt);
    this.velYaw *= damp;
    this.velPitch *= damp;
    if (Math.abs(this.velYaw) < 1e-4) this.velYaw = 0;
    if (Math.abs(this.velPitch) < 1e-4) this.velPitch = 0;

    // Smooth zoom interpolation
    const zoomFactor = 1 - Math.exp(-14 * dt);
    this.distance = THREE.MathUtils.lerp(this.distance, this.targetDistance, zoomFactor);

    this._applyToCamera();
  }

  _applyToCamera() {
    this._tmpVecZ.set(0, 0, this.distance).applyQuaternion(this.orientation);
    this._tmpVecY.set(0, 1, 0).applyQuaternion(this.orientation).normalize();

    this.camera.position.copy(this._tmpVecZ);
    this.camera.up.copy(this._tmpVecY);
    this.camera.lookAt(0, 0, 0);
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.domElement.removeEventListener('wheel', this._onWheel);
  }
}
