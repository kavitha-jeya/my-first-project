/**
 * Lightweight 2D Canvas confetti particle burst in Rubik's Cube colors.
 */
const CONFETTI_COLORS = [
  '#f4f6f8', // White
  '#ffd500', // Yellow
  '#00b85c', // Green
  '#0066ff', // Blue
  '#e62e3d', // Red
  '#ff7b00', // Orange
  '#fbbf24'  // Gold
];

export class ConfettiSystem {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.rafId = null;
    this.lastTime = 0;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  burst(count = 160) {
    const cx = this.width * 0.5;
    const cy = this.height * 0.45;

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 220 + Math.random() * 640;
      const roll = Math.random();
      const shape = roll > 0.72 ? 'star' : roll > 0.32 ? 'ribbon' : 'square';

      this.particles.push({
        x: cx + (Math.random() - 0.5) * 70,
        y: cy + (Math.random() - 0.5) * 45,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 230,
        w: shape === 'ribbon' ? 7 + Math.random() * 6 : 6 + Math.random() * 6,
        h: shape === 'ribbon' ? 11 + Math.random() * 8 : 6 + Math.random() * 6,
        shape,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 10,
        tiltPhase: Math.random() * Math.PI * 2,
        tiltSpeed: 4 + Math.random() * 7,
        alpha: 1,
        life: 0,
        maxLife: 2.8 + Math.random() * 1.4
      });
    }

    if (!this.rafId) {
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame((t) => this._loop(t));
    }
  }

  clear() {
    this.particles = [];
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  _loop(now) {
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    this.ctx.clearRect(0, 0, this.width, this.height);

    const gravity = 560;
    const drag = Math.exp(-1.55 * dt);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife || p.y > this.height + 60) {
        this.particles.splice(i, 1);
        continue;
      }

      p.vx *= drag;
      p.vy = p.vy * drag + gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpeed * dt;
      p.tiltPhase += p.tiltSpeed * dt;

      const fadeStart = p.maxLife * 0.68;
      p.alpha = p.life > fadeStart ? Math.max(0, 1 - (p.life - fadeStart) / (p.maxLife - fadeStart)) : 1;

      const tiltScale = Math.cos(p.tiltPhase);

      this.ctx.save();
      this.ctx.globalAlpha = p.alpha;
      this.ctx.translate(p.x, p.y);
      this.ctx.rotate(p.rot);
      this.ctx.scale(1, tiltScale);
      this.ctx.fillStyle = p.color;
      if (p.shape === 'star') {
        const r = p.w * 0.85;
        this.ctx.shadowColor = p.color;
        this.ctx.shadowBlur = 10;
        this.ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2;
          const b = a + Math.PI / 4;
          this.ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          this.ctx.lineTo(Math.cos(b) * (r * 0.28), Math.sin(b) * (r * 0.28));
        }
        this.ctx.closePath();
        this.ctx.fill();
      } else {
        this.ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
      }
      this.ctx.restore();
    }

    if (this.particles.length > 0) {
      this.rafId = requestAnimationFrame((t) => this._loop(t));
    } else {
      this.rafId = null;
    }
  }

  dispose() {
    this.clear();
    window.removeEventListener('resize', this._onResize);
  }
}
