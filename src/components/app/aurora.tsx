'use client';

/**
 * The living background of the whole site: pure black and one very thin line of
 * light. The line comes down from the left, bends softly in the lower left and
 * then rises across the whole screen to the right. A wide soft glow lies above
 * it like light spilling from a blade, violet on the left and pink on the
 * right.
 *
 * The line is always there and only moves: it carries a long swell and a short
 * ripple that both travel to the right, its bend breathes slowly, and a
 * highlight glides along it. The motion is slow and calm, like a single wave on
 * water.
 *
 * How it is painted:
 *
 *  • the glow is soft, so it is painted on a small canvas behind the scenes
 *    (a quarter of the size) as a stack of wide, faint strokes, coloured in
 *    one pass and stretched over the screen — silky, and almost free;
 *  • the line itself is very thin, so it is painted at screen resolution on
 *    top: one hairline with two faint halos.
 *
 * The lights are additive (`lighter`) in the night theme, so where the glow is
 * strongest it reads as real light.
 *
 * The motion follows the display, up to 60 frames per second, and is only shown
 * where it can be shown smoothly:
 *
 *  • "reduce motion" in the system settings → one still picture;
 *  • a browser without hardware graphics (remote desktops, virtual machines,
 *    blocked graphics drivers) → one still picture, because there every frame
 *    of the whole page is drawn by the processor and would stutter;
 *  • a browser that turns out to be too slow anyway → the glow gets smaller
 *    and is refreshed less often, and if that is not enough the picture
 *    stands still.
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

const WHITE: RGB = [255, 255, 255];
/* electric purple · deep violet · bright magenta · neon pink */
const PURPLE: RGB = [168, 85, 247];
const VIOLET: RGB = [109, 40, 217];
const MAGENTA: RGB = [217, 70, 239];
const PINK: RGB = [255, 46, 154];

/** Colour of the line from the left edge of the screen to the right. */
const LINE_COLOURS: Array<[number, RGB]> = [
  [0, PURPLE],
  [0.2, VIOLET],
  [0.52, MAGENTA],
  [1, PINK],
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

const TAU = Math.PI * 2;
/** Pieces the line is made of. */
const SEGMENTS = 96;

/**
 * The line's two arms, as fractions of the viewport (y grows downwards): where
 * the left arm starts, where the arms meet and where the right arm ends. Both
 * arms continue a little beyond the screen, so the line has no visible ends.
 * On narrow screens the bend moves towards the middle.
 */
const LEFT = { u: -0.06, v: 0.47 };
const BEND = { u: 0.18, v: 0.75 };
const RIGHT = { u: 1.06, v: 0.315 };
/** How softly the two arms meet, in screen heights. */
const ROUND = 0.035;
/** The long wave the line carries, and the short one riding on it. */
const SWELL = { amp: 0.026, freq: 0.85, speed: 0.04 };
const RIPPLE = { amp: 0.007, freq: 2.4, speed: 0.075 };
/** Slow breathing of the whole line and of its bend (periods in seconds). */
const LIFT = { amp: 0.012, period: 41 };
const BREATH = { u: 0.025, v: 0.015, period: 59 };
/** Speed of the highlight that glides along the line (screen widths per second). */
const GLINT = { speed: 0.05, span: 0.11, start: 0.3 };

/**
 * The glow: forty strokes of the same faint strength, each wider than the last,
 * so the light grows evenly from nothing to full strength towards the line.
 * Widths are fractions of the glow unit (see `glowUnit`).
 */
const GLOW_WIDTHS = Array.from({ length: 40 }, (_, i) => ((i + 1) / 40) * 0.25);
/** Strength of one stroke; forty of them add up to three quarters at the line. */
const GLOW_ALPHA = 0.034;
/**
 * How far the glow is lifted above the line, as a share of its width: nearly
 * all of it lies above the line on the left, and it is centred on the line on
 * the right.
 */
const LEAN = { left: 0.38, right: -0.03 };
/** The halos around the hairline: width in CSS pixels, strength. */
const HALO: Array<[number, number]> = [
  [7, 0.07],
  [3.5, 0.13],
  [1.9, 0.22],
];
/** The hairline itself, in CSS pixels. */
const CORE = 1.2;
/** The bloom around the highlight: width in CSS pixels, strength. */
const GLINT_HALO: Array<[number, number]> = [
  [11, 0.1],
  [6, 0.18],
  [3, 0.32],
];

/** How many pictures the pace is judged over. */
const PAUSES = 8;
/**
 * Quality steps. The first step follows the display (up to 60 frames per
 * second), the others are 30, 20, 15 and 10 and paint a smaller glow; past the
 * last one the picture stands still. The hairline keeps its sharpness in every
 * step, because it costs next to nothing.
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
    /* the glow is painted here and stretched over the screen */
    const glow = document.createElement('canvas');
    const gctx = glow.getContext('2d');
    if (!gctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isLight = () => document.documentElement.classList.contains('light');
    let vw = 1;
    let vh = 1;
    let w = 0;
    let h = 0;
    let gw = 0;
    let gh = 0;
    /** The glow is measured in this share of the long side of a canvas. */
    let glowUnit = 1;
    /* all three are made in resize(), which runs before the first picture */
    let glowGradient: CanvasGradient;
    let tintGradient: CanvasGradient;
    let coreGradient: CanvasGradient;
    let level = 0;
    let last = 0;
    let fast = 0;
    let stalls = 0;
    let patience = 150;
    /** When the motion was started, in frame time. */
    let begun = 0;
    /** The pauses between the last few pictures, in milliseconds. */
    const pauses: number[] = [];
    /** The line as (x, y) fractions of the screen, for the current picture. */
    const points = new Float32Array((SEGMENTS + 1) * 2);
    let running = false;
    let raf = 0;
    const start = performance.now();

    const resize = () => {
      vw = Math.max(1, window.innerWidth);
      vh = Math.max(1, window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // the hairline is painted at (almost) screen resolution: at most 3 million pixels
      const sharp = Math.min(dpr, Math.sqrt(3_000_000 / (vw * vh)));
      const lineScale = sharp * Math.max(0.75, LEVELS[level].scale);
      // the glow is soft: a quarter of that is plenty
      const glowScale = sharp * 0.25 * LEVELS[level].scale;
      // on a narrow screen the glow is measured against the short side, so it does not flood the page
      glowUnit = Math.min(1, (1.25 * Math.min(vw, vh)) / Math.max(vw, vh));
      w = Math.max(64, Math.round(vw * lineScale));
      h = Math.max(64, Math.round(vh * lineScale));
      gw = Math.max(48, Math.round(vw * glowScale));
      gh = Math.max(48, Math.round(vh * glowScale));
      canvas.width = w;
      canvas.height = h;
      glow.width = gw;
      glow.height = gh;
      /* the colour of the line across the screen */
      const tinted = (c: CanvasRenderingContext2D, white: number) => {
        const g = c.createLinearGradient(0, 0, c.canvas.width, 0);
        for (const [u, rgb] of LINE_COLOURS) g.addColorStop(u, css(mix(rgb, WHITE, white), 1));
        return g;
      };
      glowGradient = tinted(gctx, 0.12);
      tintGradient = tinted(ctx, 0);
      coreGradient = tinted(ctx, 0.74);
    };

    /** Where the line runs at time `t` (seconds), as fractions of the screen. */
    const trace = (t: number) => {
      const narrow = Math.min(1, Math.max(0, (1.25 - vw / vh) / 0.8));
      const uL = LEFT.u;
      const vL = LEFT.v + 0.05 * narrow + 0.02 * Math.sin((TAU * t) / 43 + 4);
      const uV = BEND.u + 0.22 * narrow + BREATH.u * Math.sin((TAU * t) / BREATH.period + 0.6);
      const vV = BEND.v + BREATH.v * Math.sin((TAU * t) / 47 + 2.1);
      const uR = RIGHT.u;
      const vR = RIGHT.v - 0.05 * narrow + 0.02 * Math.sin((TAU * t) / 51 + 1);
      const m1 = (vV - vL) / (uV - uL);
      const m2 = (vR - vV) / (uR - uV);
      const lift = LIFT.amp * Math.sin((TAU * t) / LIFT.period);
      for (let j = 0; j <= SEGMENTS; j++) {
        const u = uL + ((uR - uL) * j) / SEGMENTS;
        const a = vL + m1 * (u - uL);
        const b = vV + m2 * (u - uV);
        const low = Math.min(a, b);
        points[j * 2] = u;
        points[j * 2 + 1] =
          low -
          ROUND * Math.log(Math.exp(-(a - low) / ROUND) + Math.exp(-(b - low) / ROUND)) +
          lift +
          SWELL.amp * Math.sin(TAU * (u * SWELL.freq - t * SWELL.speed)) +
          RIPPLE.amp * Math.sin(TAU * (u * RIPPLE.freq - t * RIPPLE.speed) + 1.3);
      }
    };

    /** The line on a canvas of the given size, lifted by `lift` (a share of the glow unit). */
    const path = (c: CanvasRenderingContext2D, width: number, height: number, lift: number | ((u: number) => number) = 0) => {
      const unit = Math.max(width, height) * glowUnit;
      c.beginPath();
      for (let j = 0; j <= SEGMENTS; j++) {
        const u = points[j * 2];
        const x = u * width;
        const y = points[j * 2 + 1] * height - (typeof lift === 'function' ? lift(u) : lift) * unit;
        if (j) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
    };

    const draw = (t: number) => {
      const light = isLight();
      const k = light ? 0.42 : 1;
      trace(t);

      /* The glow, on the small canvas: white strokes that build up a soft band,
         then one pass of colour. (The colour is not painted stroke by stroke:
         forty faint strokes of one gradient leave a visible lattice behind.) */
      gctx.globalCompositeOperation = 'source-over';
      gctx.globalAlpha = 1;
      gctx.clearRect(0, 0, gw, gh);
      gctx.lineCap = 'round';
      gctx.lineJoin = 'round';
      gctx.strokeStyle = '#ffffff';
      const unit = Math.max(gw, gh) * glowUnit;
      for (const width of GLOW_WIDTHS) {
        path(gctx, gw, gh, (u) => (LEAN.left + (LEAN.right - LEAN.left) * Math.min(1, Math.max(0, u))) * width);
        gctx.globalAlpha = GLOW_ALPHA * k;
        gctx.lineWidth = width * unit;
        gctx.stroke();
      }
      gctx.globalAlpha = 1;
      gctx.globalCompositeOperation = 'source-in';
      gctx.fillStyle = glowGradient;
      gctx.fillRect(0, 0, gw, gh);
      gctx.globalCompositeOperation = 'source-over';

      /* the ground and the glow, then the line, at screen resolution */
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = light ? '#f6f5fb' : '#050505';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(glow, 0, 0, w, h);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      path(ctx, w, h);
      const px = w / vw; // canvas pixels per CSS pixel
      ctx.strokeStyle = tintGradient;
      for (const [width, alpha] of HALO) {
        ctx.globalAlpha = alpha * (light ? 0.7 : 1);
        ctx.lineWidth = Math.max(0.8, width * px);
        ctx.stroke();
      }
      ctx.globalAlpha = light ? 0.92 : 1;
      ctx.strokeStyle = light ? tintGradient : coreGradient;
      ctx.lineWidth = Math.max(1, CORE * px);
      ctx.stroke();

      /* a highlight that glides along the line */
      const gx = (((((t * GLINT.speed + GLINT.start) % 1.5) + 1.5) % 1.5) - 0.25) * w;
      const span = GLINT.span * w;
      const c = colourAt(gx / w);
      const hot = light ? c : mix(c, WHITE, 0.82);
      const glint = ctx.createLinearGradient(gx - span, 0, gx + span, 0);
      glint.addColorStop(0, css(hot, 0));
      glint.addColorStop(0.5, css(hot, 1));
      glint.addColorStop(1, css(hot, 0));
      ctx.strokeStyle = glint;
      for (const [width, alpha] of GLINT_HALO) {
        ctx.globalAlpha = alpha * (light ? 0.6 : 1);
        ctx.lineWidth = Math.max(1, width * px);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(1, (CORE + 0.5) * px);
      ctx.stroke();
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
