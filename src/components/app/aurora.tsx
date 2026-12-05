'use client';

/**
 * The living background of the whole site: pure black, large soft lights and
 * diagonal beams that travel slowly from one side of the screen to the other.
 *
 * Everything is painted on one small canvas (a few hundred pixels wide) that is
 * stretched over the viewport, so the lights stay silky however large the
 * screen is, and a frame costs next to nothing:
 *
 *  • three "ribbons" — long undulating bands of light whose brightness travels
 *    along them, so the light reads as flowing energy;
 *  • five diagonal beams with a thin bright core and a pulse that runs along
 *    them; each one glides across the screen and fades in and out at the edges.
 *
 * The lights are additive (`lighter`), so where they cross they brighten like
 * real light. Every light is a small pre-rendered sprite that is scaled into
 * place, which is far cheaper than shading a gradient per light per frame.
 *
 * The motion is slow (30–60 s per crossing) and capped at ~30 frames per
 * second. It is only shown where it can be shown smoothly:
 *
 *  • "reduce motion" in the system settings → one still picture;
 *  • a browser without hardware graphics (remote desktops, virtual machines,
 *    blocked graphics drivers) → one still picture, because there every frame
 *    of the whole page is drawn by the processor and would stutter;
 *  • a browser that turns out to be too slow anyway → the picture gets smaller
 *    and is refreshed less often, and if that is not enough it stands still.
 *
 * `?aurora=still` in the address always gives a still picture; `?aurora=animate`
 * forces motion on a machine without a graphics card.
 */
import { useEffect, useRef } from 'react';

type RGB = [number, number, number];

const css = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

/* electric purple · deep violet · bright magenta · neon pink · electric blue */
const PURPLE: RGB = [168, 85, 247];
const VIOLET: RGB = [109, 40, 217];
const MAGENTA: RGB = [217, 70, 239];
const PINK: RGB = [255, 46, 154];
const BLUE: RGB = [59, 130, 246];

interface Ribbon {
  /** End points as fractions of the viewport; they wander a little over time. */
  from: [number, number];
  to: [number, number];
  drift: number;
  /** Height of the wave, as a fraction of the long side. */
  amp: number;
  /** Waves along the ribbon, and how fast they travel (cycles per second). */
  freq: number;
  wave: number;
  /** Speed of the brightness that travels along the ribbon. */
  flow: number;
  /** Radius of one soft light, as a fraction of the long side. */
  radius: number;
  alpha: number;
  a: RGB;
  b: RGB;
  phase: number;
}

const RIBBONS: Ribbon[] = [
  { from: [-0.12, 0.88], to: [1.12, 0.08], drift: 0.09, amp: 0.085, freq: 1.35, wave: 0.012, flow: 0.03, radius: 0.2, alpha: 0.1, a: VIOLET, b: PURPLE, phase: 0 },
  { from: [-0.12, 0.6], to: [1.12, 0.4], drift: 0.11, amp: 0.1, freq: 1.1, wave: -0.009, flow: 0.022, radius: 0.17, alpha: 0.082, a: MAGENTA, b: PINK, phase: 0.37 },
  { from: [-0.15, 1.04], to: [1.15, -0.08], drift: 0.08, amp: 0.07, freq: 1.6, wave: 0.007, flow: 0.016, radius: 0.26, alpha: 0.058, a: BLUE, b: VIOLET, phase: 0.71 },
];

interface Beam {
  /** Degrees; every beam leans the same way, like light through a prism. */
  angle: number;
  /** Width of the soft band, as a fraction of the long side. */
  width: number;
  color: RGB;
  /** Screen crossings per second, and where in its crossing the beam starts. */
  speed: number;
  phase: number;
  alpha: number;
  /** Pulses along the beam per second. */
  pulse: number;
}

const BEAMS: Beam[] = [
  { angle: -33, width: 0.2, color: PURPLE, speed: 1 / 46, phase: 0.05, alpha: 0.75, pulse: 1 / 21 },
  { angle: -29, width: 0.12, color: PINK, speed: 1 / 38, phase: 0.42, alpha: 0.6, pulse: 1 / 17 },
  { angle: -37, width: 0.3, color: VIOLET, speed: 1 / 58, phase: 0.73, alpha: 0.55, pulse: 1 / 27 },
  { angle: -31, width: 0.09, color: MAGENTA, speed: 1 / 33, phase: 0.21, alpha: 0.5, pulse: 1 / 15 },
  { angle: -35, width: 0.16, color: BLUE, speed: 1 / 52, phase: 0.6, alpha: 0.4, pulse: 1 / 24 },
];

const BLOBS = 16;
const TAU = Math.PI * 2;
/** Colour steps pre-rendered along a ribbon. */
const STEPS = 6;
const SPRITE = 64;

/** A soft round light: full strength in the middle, nothing at the rim. */
function blobSprite(rgb: RGB): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SPRITE;
  const g = c.getContext('2d');
  if (g) {
    const r = SPRITE / 2;
    const grad = g.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, css(rgb, 1));
    grad.addColorStop(0.45, css(rgb, 0.42));
    grad.addColorStop(1, css(rgb, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, SPRITE, SPRITE);
  }
  return c;
}

/** A beam: a thin white-hot core inside a soft band of colour. */
function beamSprite(rgb: RGB): HTMLCanvasElement {
  const W = 256;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, css(rgb, 0));
    grad.addColorStop(0.26, css(rgb, 0.05));
    grad.addColorStop(0.45, css(rgb, 0.2));
    grad.addColorStop(0.492, css(rgb, 0.5));
    grad.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.508, css(rgb, 0.5));
    grad.addColorStop(0.55, css(rgb, 0.2));
    grad.addColorStop(0.74, css(rgb, 0.05));
    grad.addColorStop(1, css(rgb, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  }
  return c;
}

/** Resolution and frame rate of each quality step; past the last one the picture stands still. */
const LEVELS = [
  { scale: 1, interval: 33 },
  { scale: 0.75, interval: 40 },
  { scale: 0.55, interval: 50 },
  { scale: 0.4, interval: 66 },
  { scale: 0.3, interval: 100 },
];

/**
 * True when the browser draws graphics without a graphics card. Every frame of
 * the page is then drawn by the processor, and a background that changes all
 * the time makes the whole page crawl.
 */
function softwareGraphics(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch {
    return true;
  }
}

export function AuroraBackground() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isLight = () => document.documentElement.classList.contains('light');
    const ribbonSprites = RIBBONS.map((r) => Array.from({ length: STEPS }, (_, i) => blobSprite(mix(r.a, r.b, i / (STEPS - 1)))));
    const beamSprites = BEAMS.map((b) => beamSprite(b.color));
    const pulseSprites = BEAMS.map((b) => blobSprite(b.color));
    let w = 0;
    let h = 0;
    let level = 0;
    let last = 0;
    let slow = 0;
    let fast = 0;
    let patience = 150;
    let draws = 0;
    let running = false;
    let raf = 0;
    const start = performance.now();

    const resize = () => {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      // about 230 000 pixels at full quality: soft light needs no more
      const scale = Math.min(0.6, Math.max(0.16, Math.sqrt(230000 / (vw * vh)))) * LEVELS[level].scale;
      w = Math.max(32, Math.round(vw * scale));
      h = Math.max(32, Math.round(vh * scale));
      canvas.width = w;
      canvas.height = h;
    };

    const draw = (t: number) => {
      const light = isLight();
      const M = Math.max(w, h);
      const diag = Math.hypot(w, h);
      const k = light ? 0.42 : 1;

      /* the ground: black, easing into dark purple at the top */
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      const base = ctx.createLinearGradient(0, 0, 0, h);
      if (light) {
        base.addColorStop(0, '#f1ecff');
        base.addColorStop(0.55, '#f6f5fb');
        base.addColorStop(1, '#f6f5fb');
      } else {
        base.addColorStop(0, '#0a0614');
        base.addColorStop(0.5, '#07050c');
        base.addColorStop(1, '#050505');
      }
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);

      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';

      /* ribbons of light */
      RIBBONS.forEach((r, ri) => {
        const fx = (r.from[0] + r.drift * Math.sin(t * 0.021 + r.phase * 9)) * w;
        const fy = (r.from[1] + r.drift * Math.cos(t * 0.017 + r.phase * 7)) * h;
        const tx = (r.to[0] + r.drift * Math.cos(t * 0.019 + r.phase * 5)) * w;
        const ty = (r.to[1] + r.drift * Math.sin(t * 0.023 + r.phase * 11)) * h;
        const len = Math.hypot(tx - fx, ty - fy) || 1;
        const nx = -(ty - fy) / len;
        const ny = (tx - fx) / len;
        for (let i = 0; i < BLOBS; i++) {
          const s = i / (BLOBS - 1);
          const edge = Math.pow(Math.sin(Math.PI * s), 0.7);
          const wave = Math.sin(TAU * (s * r.freq - t * r.wave + r.phase));
          const glow = 0.5 + 0.5 * Math.sin(TAU * (s * 1.3 - t * r.flow + r.phase * 3));
          const x = fx + (tx - fx) * s + nx * wave * r.amp * M;
          const y = fy + (ty - fy) * s + ny * wave * r.amp * M;
          const rad = r.radius * M * (0.62 + 0.38 * Math.sin(Math.PI * s)) * (0.85 + 0.15 * glow);
          ctx.globalAlpha = r.alpha * k * edge * (0.45 + 0.55 * glow);
          ctx.drawImage(ribbonSprites[ri][Math.round(s * (STEPS - 1))], x - rad, y - rad, rad * 2, rad * 2);
        }
      });

      /* diagonal beams, each gliding across the screen */
      BEAMS.forEach((b, bi) => {
        const u = (t * b.speed + b.phase) % 1;
        const a = b.alpha * k * Math.pow(Math.sin(Math.PI * u), 0.8);
        if (a < 0.004) return;
        const bw = b.width * M;
        ctx.save();
        ctx.translate(w / 2 + (u * 2.6 - 1.3) * (w / 2), h / 2 + (u - 0.5) * 0.3 * h);
        ctx.rotate((b.angle * Math.PI) / 180);
        ctx.globalAlpha = a;
        ctx.drawImage(beamSprites[bi], -diag, -bw / 2, diag * 2, bw);
        /* a pulse of light running along the beam */
        const p = ((t * b.pulse + b.phase * 3.7) % 1) * 2.4 - 1.2;
        const pr = 0.25 * M;
        ctx.translate(p * diag, 0);
        ctx.globalAlpha = 0.34 * a;
        ctx.drawImage(pulseSprites[bi], -pr, -bw / 2, pr * 2, bw);
        ctx.restore();
      });
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    };

    const paint = () => draw((performance.now() - start) / 1000);

    const stop = () => {
      running = false;
      window.cancelAnimationFrame(raf);
      canvas.dataset.aurora = 'still';
    };

    const frame = (now: number) => {
      if (!running) return;
      raf = window.requestAnimationFrame(frame);
      const interval = LEVELS[level].interval;
      if (now - last < interval) return; // not time for the next picture yet
      // How long the browser needed to come back after the previous picture.
      const gap = last ? now - last : 0;
      last = now;
      const t = (now - start) / 1000;
      draw(t);
      draws += 1;
      if (draws <= 2) return; // the first pictures come while the page is still loading
      const limit = Math.max(110, interval * 2.5);
      if (gap > limit) {
        fast = 0;
        slow += 1;
        if (slow < 4) return;
        slow = 0;
        if (level < LEVELS.length - 1) {
          // too slow: a smaller picture, refreshed less often — and far too slow
          // means the lighter steps will not help either
          level = gap > limit * 2.5 ? LEVELS.length - 1 : level + 1;
          patience = Math.min(patience * 2, 2400);
          resize();
          draw(t);
        } else {
          // even the lightest picture cannot keep up: keep the last one
          stop();
        }
      } else {
        slow = Math.max(0, slow - 1);
        if (level > 0 && ++fast >= patience) {
          // it has been smooth for a while: try the next better step
          level -= 1;
          fast = 0;
          resize();
          draw(t);
        }
      }
    };

    const play = () => {
      if (running) return;
      running = true;
      last = 0;
      slow = 0;
      fast = 0;
      draws = 0;
      canvas.dataset.aurora = 'motion';
      raf = window.requestAnimationFrame(frame);
    };

    const onResize = () => {
      resize();
      paint(); // a resized canvas is blank
    };
    /* while the tab is in the background nothing is drawn; the long pause must not count as slowness */
    const onVisibility = () => {
      if (!document.hidden) last = 0;
    };
    const onMotion = () => {
      if (reduced.matches) {
        stop();
        paint();
      } else if (forced === 'animate' || !software) {
        play();
      }
    };
    /* a still picture must be repainted when the day theme is switched on or off */
    const theme = new MutationObserver(() => {
      if (!running) paint();
    });

    const forced = new URLSearchParams(window.location.search).get('aurora');
    const software = softwareGraphics();

    resize();
    paint();
    canvas.classList.add('is-ready');
    // "reduce motion" always wins; otherwise the address can only force motion on a machine without a graphics card
    if (!reduced.matches && (forced === 'animate' || (forced !== 'still' && !software))) play();
    else canvas.dataset.aurora = 'still';
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', onMotion);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      stop();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', onMotion);
      theme.disconnect();
    };
  }, []);

  return (
    <div aria-hidden className="aurora">
      {/* what is seen before the canvas starts, and when motion is switched off */}
      <div className="beam b1" style={{ '--beam-rgb': '168 85 247', '--beam-w': '26vmax', '--beam-angle': '-33deg' } as React.CSSProperties} />
      <div className="beam b2" style={{ '--beam-rgb': '255 46 154', '--beam-w': '18vmax', '--beam-angle': '-27deg' } as React.CSSProperties} />
      <canvas ref={ref} className="aurora__canvas" />
      <div className="aurora__vignette" />
      <div className="aurora__grain" />
    </div>
  );
}
