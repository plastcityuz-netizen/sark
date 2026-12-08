'use client';

/**
 * The living background of the whole site: pure black, large soft lights and
 * thin lines of light that drift across the screen like slow waves on water.
 *
 * Everything is painted on one small canvas (a few hundred pixels wide) that is
 * stretched over the viewport, so the lights stay silky however large the
 * screen is, and a frame costs next to nothing:
 *
 *  • three "ribbons" — long soft bands of light whose brightness travels along
 *    them, so the light reads as flowing energy;
 *  • seven "waves" — thin neon lines that run from one side of the screen to
 *    the other. Every line carries a long swell and a short ripple that both
 *    travel to the right, a highlight rides along with them, and the whole
 *    field sinks very slowly. Nothing appears or disappears: the lines are
 *    always there, they only move, so the motion reads as one calm current.
 *
 * The lights are additive (`lighter`), so where they cross they brighten like
 * real light. The ribbons are small pre-rendered sprites that are scaled into
 * place, the lines are a few soft strokes each.
 *
 * The motion is slow (a wave needs about 20 s to cross the screen) and follows
 * the display, up to 60 frames per second. It is only shown where it can be
 * shown smoothly:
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
/** 0 below `from`, 1 above `to`, a soft step in between (works in both directions). */
const soft = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/* electric purple · deep violet · bright magenta · neon pink · electric blue · cyan */
const PURPLE: RGB = [168, 85, 247];
const VIOLET: RGB = [109, 40, 217];
const MAGENTA: RGB = [217, 70, 239];
const PINK: RGB = [255, 46, 154];
const BLUE: RGB = [59, 130, 246];
const CYAN: RGB = [34, 211, 238];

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

interface Wave {
  /** Where the line sits in the field, 0 = top … 1 = bottom. */
  offset: number;
  /** Shifts its waves along the line. Each line is a little ahead of the one above, so the crests line up like a real wave front. */
  phase: number;
  /** Size of its waves compared with the others. */
  amp: number;
  /** Speed of the highlight that rides the line (screen widths per second) and where it starts. */
  glint: number;
  glintPhase: number;
  alpha: number;
}

const WAVES: Wave[] = [
  { offset: 0.0, phase: 0.0, amp: 1.0, glint: 0.046, glintPhase: 0.1, alpha: 0.9 },
  { offset: 0.15, phase: 0.5, amp: 0.8, glint: 0.037, glintPhase: 0.55, alpha: 0.7 },
  { offset: 0.29, phase: 1.1, amp: 1.1, glint: 0.05, glintPhase: 0.3, alpha: 1.0 },
  { offset: 0.43, phase: 1.5, amp: 0.9, glint: 0.041, glintPhase: 0.8, alpha: 0.8 },
  { offset: 0.57, phase: 2.1, amp: 1.0, glint: 0.047, glintPhase: 0.15, alpha: 1.0 },
  { offset: 0.71, phase: 2.5, amp: 0.85, glint: 0.035, glintPhase: 0.65, alpha: 0.75 },
  { offset: 0.86, phase: 3.1, amp: 1.05, glint: 0.049, glintPhase: 0.4, alpha: 0.9 },
];

/* the lines live on a band that is taller than the screen and sink through it,
   so a line that leaves at the bottom comes back in at the top out of sight */
const FIELD = 1.3;
/** How fast the whole field sinks, in screen heights per second. */
const TIDE = 1 / 220;
/** Rise of the lines towards the right, in pixels per pixel. */
const TILT = 0.22;
/** The long wave every line carries, and the short one riding on it. */
const SWELL = { amp: 0.034, freq: 1.1, speed: 0.05 };
const RIPPLE = { amp: 0.011, freq: 2.7, speed: 0.085 };
const SEGMENTS = 72;
/** The glow of a line: several strokes, each wider and fainter than the last. */
const GLOW: Array<[number, number]> = [
  [0.046, 0.022],
  [0.034, 0.032],
  [0.024, 0.042],
  [0.015, 0.058],
  [0.007, 0.08],
];
/** The same for the highlight that rides a line. */
const HALO: Array<[number, number]> = [
  [0.028, 0.07],
  [0.016, 0.1],
  [0.008, 0.14],
];
/** Colour of the lines from the left edge of the screen to the right. */
const LINE_COLOURS: Array<[number, RGB]> = [
  [0, PURPLE],
  [0.38, MAGENTA],
  [0.62, PINK],
  [1, CYAN],
];

function colourAt(u: number): RGB {
  const x = Math.min(1, Math.max(0, u));
  for (let i = 1; i < LINE_COLOURS.length; i++) {
    const [u1, c1] = LINE_COLOURS[i];
    if (x <= u1) {
      const [u0, c0] = LINE_COLOURS[i - 1];
      return mix(c0, c1, (x - u0) / (u1 - u0));
    }
  }
  return LINE_COLOURS[LINE_COLOURS.length - 1][1];
}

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

/** How many pictures the pace is judged over. */
const PAUSES = 8;
/**
 * Resolution and frame rate of each quality step. The first step follows the
 * display (up to 60 frames per second), the others are 30, 20, 15 and 10; past
 * the last one the picture stands still.
 */
const LEVELS = [
  { scale: 1, interval: 15 },
  { scale: 0.85, interval: 32 },
  { scale: 0.7, interval: 48 },
  { scale: 0.55, interval: 64 },
  { scale: 0.4, interval: 96 },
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
    let w = 0;
    let h = 0;
    let lineGradient: CanvasGradient | null = null;
    let level = 0;
    let last = 0;
    let fast = 0;
    let stalls = 0;
    let patience = 150;
    /** When the motion was started, in frame time. */
    let begun = 0;
    /** The pauses between the last few pictures, in milliseconds. */
    const pauses: number[] = [];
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
      /* the colour of the lines across the screen, fading out at both edges */
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, css(PURPLE, 0));
      g.addColorStop(0.1, css(PURPLE, 1));
      g.addColorStop(0.38, css(MAGENTA, 1));
      g.addColorStop(0.62, css(PINK, 1));
      g.addColorStop(0.9, css(CYAN, 1));
      g.addColorStop(1, css(CYAN, 0));
      lineGradient = g;
    };

    const draw = (t: number) => {
      const light = isLight();
      const M = Math.max(w, h);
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

      /* lines of light, drifting like waves */
      if (lineGradient) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const wv of WAVES) {
          const cy = ((((wv.offset + t * TIDE) % 1) + 1) % 1) * FIELD - (FIELD - 1) / 2;
          const a = wv.alpha * k * soft(-0.06, 0.08, cy) * soft(1.06, 0.92, cy);
          if (a < 0.01) continue;
          ctx.beginPath();
          for (let j = 0; j <= SEGMENTS; j++) {
            const x = ((j / SEGMENTS) * 1.16 - 0.08) * w; // from a little left of the screen to a little right of it
            const u = x / w;
            const y =
              cy * h -
              TILT * (x - w / 2) +
              SWELL.amp * M * wv.amp * Math.sin(TAU * (u * SWELL.freq - t * SWELL.speed) + wv.phase) +
              RIPPLE.amp * M * wv.amp * Math.sin(TAU * (u * RIPPLE.freq - t * RIPPLE.speed) + wv.phase * 1.7);
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = lineGradient;
          for (const [gw, ga] of GLOW) {
            ctx.globalAlpha = a * ga;
            ctx.lineWidth = gw * M;
            ctx.stroke();
          }
          ctx.globalAlpha = a * 0.62;
          ctx.lineWidth = 0.0022 * M;
          ctx.stroke();

          /* a highlight that rides the wave */
          const gx = ((((t * wv.glint + wv.glintPhase) % 1.5) + 1.5) % 1.5 - 0.25) * w;
          const span = 0.15 * w;
          const c = colourAt(gx / w);
          const hot = light ? c : mix(c, [255, 255, 255], 0.65);
          const glint = ctx.createLinearGradient(gx - span, 0, gx + span, 0);
          glint.addColorStop(0, css(hot, 0));
          glint.addColorStop(0.5, css(hot, 1));
          glint.addColorStop(1, css(hot, 0));
          ctx.strokeStyle = glint;
          for (const [hw, ha] of HALO) {
            ctx.globalAlpha = a * ha;
            ctx.lineWidth = hw * M;
            ctx.stroke();
          }
          ctx.globalAlpha = a * 0.95;
          ctx.lineWidth = 0.0034 * M;
          ctx.stroke();
        }
      }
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
      /* The first seconds belong to the page itself (loading, hydrating): they say
         nothing about the display, so the pace is not judged yet. */
      if (now - begun < 2500) return;
      /* Judge the pace over the last few pictures: one slow frame means nothing,
         a run of slow frames means the display cannot keep up with this step. */
      pauses.push(gap);
      if (pauses.length > PAUSES) pauses.shift();
      const limit = interval * 1.6 + 2;
      /* Two pictures in a row that took a second or more: nothing lighter will help. */
      stalls = gap >= 1000 ? stalls + 1 : 0;
      if (stalls >= 2) {
        stalls = 0;
        pauses.length = 0;
        fast = 0;
        if (level < LEVELS.length - 1) {
          level = LEVELS.length - 1;
          patience = Math.min(patience * 2, 2400);
          resize();
          draw(t);
        } else {
          stop(); // even the lightest picture cannot keep up: keep the last one
        }
        return;
      }
      if (pauses.length < PAUSES) return;
      const slow = pauses.filter((g) => g > limit).length;
      if (slow >= PAUSES / 2) {
        const average = pauses.reduce((sum, g) => sum + g, 0) / PAUSES;
        pauses.length = 0;
        fast = 0;
        if (level < LEVELS.length - 1) {
          // too slow: a smaller picture, refreshed less often — and far too slow
          // means the lighter steps will not help either
          level = average > limit * 2.5 ? LEVELS.length - 1 : level + 1;
          patience = Math.min(patience * 2, 2400);
          resize();
          draw(t);
        } else {
          stop(); // even the lightest picture cannot keep up: keep the last one
        }
      } else if (level > 0 && gap <= limit && ++fast >= patience) {
        // it has been smooth for a while: try the next better step
        level -= 1;
        fast = 0;
        pauses.length = 0;
        resize();
        draw(t);
      }
    };

    const play = () => {
      if (running) return;
      running = true;
      last = 0;
      fast = 0;
      stalls = 0;
      pauses.length = 0;
      begun = performance.now();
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
      <canvas ref={ref} className="aurora__canvas" />
      <div className="aurora__vignette" />
      <div className="aurora__grain" />
    </div>
  );
}
