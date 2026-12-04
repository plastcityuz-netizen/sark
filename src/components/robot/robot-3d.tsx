'use client';

/**
 * 3D AI assistant — a glossy white-and-black robot rendered with three.js.
 *
 * There is no model file to download: the robot is built from primitives, so it
 * loads in a few kilobytes, never fails on a missing asset and can be animated
 * procedurally. Eight states (see `robot-state.ts`) drive eye shape and colour,
 * pose, gestures and particle effects; changes are blended smoothly.
 *
 * The component is always loaded through the deferred loader in `./index.tsx`
 * so the WebGL bundle never blocks a page, and the render loop pauses while the
 * robot is off-screen, the tab is hidden or the user prefers reduced motion.
 *
 * On the AI CFO stage the robot fills the whole area (`fill`), stands wherever
 * `anchor` says — it walks aside when there is a panel to present — and
 * gestures towards that panel while it speaks. The render resolution follows
 * the device pixel ratio and steps down by itself if frames get slow.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ROBOT_STATE_COLORS, type RobotAnchor, type RobotPresent, type RobotState } from './robot-state';
import { RobotPoster } from './robot-poster';

/* ───────────── Poses ───────────── */

/** Joint angles of one arm. `sz` / `el` are mirrored for the left arm, so positive always means "outwards / up". */
interface ArmPose {
  /** Shoulder swing, negative = forwards. */
  sx: number;
  /** Shoulder raise. */
  sz: number;
  /** Elbow bend in the frontal plane. */
  el: number;
  /** Elbow bend forwards. */
  ex: number;
  /** 0 = fist, 1 = thumb out. */
  thumb: number;
  /** 1 = keep the hand upright (thumb up, fingers to the front) whatever the forearm does. */
  up: number;
}

interface Pose {
  /** Eye colour. */
  eye: number;
  /** Eye shape weights: happy arcs (the signature look), open rings, closed lines, crosses. */
  arc: number;
  ring: number;
  line: number;
  cross: number;
  eyeScale: number;
  /** 0 = closed. */
  eyeOpen: number;
  lookX: number;
  lookY: number;
  /** Voice equaliser on the visor. */
  mouth: number;
  bobAmp: number;
  bobFreq: number;
  /** 1 → hop instead of float (happy). */
  hop: number;
  lean: number;
  sway: number;
  /** Extra turn of the whole body (towards the panel while presenting). */
  bodyYaw?: number;
  headTilt: number;
  headPitch: number;
  headYaw: number;
  headYawAmp: number;
  headYawFreq: number;
  /** Arm on the viewer's left. */
  armA: ArmPose;
  /** Arm on the viewer's right. */
  armB: ArmPose;
  waveA: number;
  waveB: number;
  rings: number;
  dots: number;
  sparkles: number;
  zzz: number;
  glow: number;
  pulseFreq: number;
}

const hex = (c: string) => parseInt(c.slice(1), 16);
const arm = (sx: number, sz: number, el: number, ex = 0, up = 0, thumb = 0.3): ArmPose => ({ sx, sz, el, ex, up, thumb });

/** The brand orange never changes: emblem, ear rings and trims. */
const BRAND = 0xff7900;

const POSES: Record<RobotState, Pose> = {
  // The signature pose: thumbs up, the other hand on the hip.
  idle: {
    eye: hex(ROBOT_STATE_COLORS.idle), arc: 1, ring: 0, line: 0, cross: 0, eyeScale: 1, eyeOpen: 1, lookX: 0, lookY: 0, mouth: 0,
    bobAmp: 0.045, bobFreq: 0.9, hop: 0, lean: 0, sway: 0.07, headTilt: 0.03, headPitch: 0, headYaw: 0.3, headYawAmp: 0.05, headYawFreq: 0.45,
    armA: arm(-0.15, 0.8, -1.75), armB: arm(0, 0.45, 2.9, 0.9, 1, 1), waveA: 0.02, waveB: 0.06,
    rings: 0, dots: 0, sparkles: 0, zzz: 0, glow: 0.8, pulseFreq: 1.6,
  },
  listening: {
    eye: hex(ROBOT_STATE_COLORS.listening), arc: 0, ring: 1, line: 0, cross: 0, eyeScale: 1.1, eyeOpen: 1, lookX: 0, lookY: 0, mouth: 0,
    bobAmp: 0.03, bobFreq: 1.6, hop: 0, lean: 0.08, sway: 0.03, headTilt: 0.1, headPitch: -0.04, headYaw: 0.1, headYawAmp: 0.03, headYawFreq: 1.1,
    armA: arm(-0.15, 0.8, -1.75), armB: arm(0, 2.1, 0.75, 0.35, 0, 0.3), waveA: 0.02, waveB: 0.04,
    rings: 1, dots: 0, sparkles: 0, zzz: 0, glow: 0.95, pulseFreq: 6,
  },
  thinking: {
    eye: hex(ROBOT_STATE_COLORS.thinking), arc: 0, ring: 1, line: 0, cross: 0, eyeScale: 0.95, eyeOpen: 1, lookX: 0.05, lookY: 0.07, mouth: 0,
    bobAmp: 0.03, bobFreq: 0.8, hop: 0, lean: -0.03, sway: 0.03, headTilt: 0.16, headPitch: -0.14, headYaw: 0.1, headYawAmp: 0.08, headYawFreq: 0.6,
    armA: arm(-0.15, 0.8, -1.75), armB: arm(-0.75, 0.2, 2.5, 1.0, 0.6, 0.5), waveA: 0.02, waveB: 0.03,
    rings: 0, dots: 1, sparkles: 0, zzz: 0, glow: 0.75, pulseFreq: 3,
  },
  speaking: {
    eye: hex(ROBOT_STATE_COLORS.speaking), arc: 1, ring: 0, line: 0, cross: 0, eyeScale: 1, eyeOpen: 1, lookX: 0, lookY: 0, mouth: 1,
    bobAmp: 0.05, bobFreq: 2.4, hop: 0, lean: 0.02, sway: 0.05, headTilt: 0.02, headPitch: -0.02, headYaw: 0.12, headYawAmp: 0.06, headYawFreq: 1.3,
    armA: arm(-0.15, 0.8, -1.75), armB: arm(0, 0.45, 2.9, 0.9, 1, 1), waveA: 0.02, waveB: 0.16,
    rings: 0, dots: 0, sparkles: 0, zzz: 0, glow: 1, pulseFreq: 5,
  },
  happy: {
    eye: hex(ROBOT_STATE_COLORS.happy), arc: 1, ring: 0, line: 0, cross: 0, eyeScale: 1.15, eyeOpen: 1, lookX: 0, lookY: 0, mouth: 0,
    bobAmp: 0.22, bobFreq: 2.4, hop: 1, lean: -0.03, sway: 0.12, headTilt: 0, headPitch: -0.08, headYaw: 0.05, headYawAmp: 0.1, headYawFreq: 2.0,
    armA: arm(-0.1, 2.2, -0.6, 0.3, 1, 1), armB: arm(-0.1, 2.2, 0.6, 0.3, 1, 1), waveA: 0.2, waveB: 0.2,
    rings: 0, dots: 0, sparkles: 1, zzz: 0, glow: 1, pulseFreq: 6,
  },
  error: {
    eye: hex(ROBOT_STATE_COLORS.error), arc: 0, ring: 0, line: 0, cross: 1, eyeScale: 1, eyeOpen: 1, lookX: 0, lookY: 0, mouth: 0,
    bobAmp: 0.01, bobFreq: 1, hop: 0, lean: 0.05, sway: 0, headTilt: 0, headPitch: 0.06, headYaw: 0, headYawAmp: 0.22, headYawFreq: 9,
    armA: arm(0, 0.16, -0.12), armB: arm(0, 0.16, 0.12), waveA: 0, waveB: 0,
    rings: 0, dots: 0, sparkles: 0, zzz: 0, glow: 0.5, pulseFreq: 10,
  },
  warning: {
    eye: hex(ROBOT_STATE_COLORS.warning), arc: 0, ring: 1, line: 0, cross: 0, eyeScale: 1.12, eyeOpen: 1, lookX: 0, lookY: 0, mouth: 0,
    bobAmp: 0.035, bobFreq: 1.3, hop: 0, lean: -0.02, sway: 0.03, headTilt: -0.12, headPitch: -0.04, headYaw: 0.05, headYawAmp: 0.04, headYawFreq: 0.8,
    armA: arm(-0.15, 0.8, -1.75), armB: arm(0, 1.35, 1.2, 0.5, 1, 0.2), waveA: 0.02, waveB: 0.07,
    rings: 0.4, dots: 0, sparkles: 0, zzz: 0, glow: 0.9, pulseFreq: 4,
  },
  sleeping: {
    eye: hex(ROBOT_STATE_COLORS.sleeping), arc: 0, ring: 0, line: 1, cross: 0, eyeScale: 1, eyeOpen: 1, lookX: 0, lookY: -0.05, mouth: 0,
    bobAmp: 0.03, bobFreq: 0.36, hop: 0, lean: 0.06, sway: 0, headTilt: 0.1, headPitch: 0.3, headYaw: 0, headYawAmp: 0, headYawFreq: 0.3,
    armA: arm(0, 0.12, -0.06), armB: arm(0, 0.12, 0.06), waveA: 0, waveB: 0,
    rings: 0, dots: 0, sparkles: 0, zzz: 1, glow: 0.2, pulseFreq: 0.6,
  },
};

/** One moment of a presentation: where the arms are and where the robot looks. */
interface Gesture {
  armA: ArmPose;
  armB: ArmPose;
  headYaw: number;
  headPitch: number;
  bodyYaw: number;
  lookX: number;
  lookY: number;
}

/**
 * The robot cycles through these while it explains the statistics panel: it
 * points at the panel, turns back to the user, counts a point on its fingers —
 * the way a person presents a chart.
 */
const GESTURES: Record<RobotPresent, Gesture[]> = {
  // the panel is on the viewer's right
  right: [
    { armA: arm(-0.08, 0.22, -0.3, 0.1), armB: arm(-0.4, 1.2, 0.5, 0.25, 0, 0.25), headYaw: 0.24, headPitch: 0.02, bodyYaw: 0.13, lookX: 0.06, lookY: 0 },
    { armA: arm(-0.15, 0.8, -1.75), armB: arm(-0.55, 0.8, 1.25, 0.35, 0, 0.3), headYaw: 0.06, headPitch: -0.03, bodyYaw: 0.05, lookX: 0, lookY: 0 },
    { armA: arm(-0.1, 0.3, -0.4, 0.1), armB: arm(-0.3, 0.4, 2.2, 0.9, 0.6, 0.5), headYaw: 0.16, headPitch: 0, bodyYaw: 0.09, lookX: 0.04, lookY: 0 },
    { armA: arm(-0.1, 0.3, -0.4, 0.1), armB: arm(-0.45, 1.05, 0.75, 0.2, 0, 0.25), headYaw: 0.27, headPitch: 0.04, bodyYaw: 0.14, lookX: 0.07, lookY: 0 },
  ],
  // the panel is below the robot (phones held upright)
  down: [
    { armA: arm(-0.5, 0.55, -0.9, 0.15, 0, 0.3), armB: arm(-0.5, 0.55, 0.9, 0.15, 0, 0.3), headYaw: 0.05, headPitch: 0.16, bodyYaw: 0, lookX: 0, lookY: -0.05 },
    { armA: arm(-0.2, 0.3, -0.5, 0.1), armB: arm(-0.35, 0.45, 2.0, 0.8, 0.5, 0.4), headYaw: 0.1, headPitch: -0.02, bodyYaw: 0, lookX: 0, lookY: 0 },
    { armA: arm(-0.55, 0.7, -0.6, 0.15, 0, 0.3), armB: arm(-0.55, 0.7, 0.6, 0.15, 0, 0.3), headYaw: 0, headPitch: 0.2, bodyYaw: 0, lookX: 0, lookY: -0.06 },
  ],
};

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mixArm = (a: ArmPose, b: ArmPose, k: number): ArmPose => ({
  sx: mix(a.sx, b.sx, k),
  sz: mix(a.sz, b.sz, k),
  el: mix(a.el, b.el, k),
  ex: mix(a.ex, b.ex, k),
  up: mix(a.up, b.up, k),
  thumb: mix(a.thumb, b.thumb, k),
});

const NUM_KEYS = [
  'arc', 'ring', 'line', 'cross', 'eyeScale', 'eyeOpen', 'lookX', 'lookY', 'mouth', 'bobAmp', 'bobFreq', 'hop', 'lean', 'sway',
  'headTilt', 'headPitch', 'headYaw', 'headYawAmp', 'headYawFreq', 'waveA', 'waveB', 'rings', 'dots', 'sparkles', 'zzz', 'glow', 'pulseFreq',
] as const;
const ARM_KEYS = ['sx', 'sz', 'el', 'ex', 'up', 'thumb'] as const;

/* ───────────── Geometry helpers ───────────── */

/** A point on the front of a solid of revolution (optionally squashed in z), given its x / y in world units. */
type Surface = (x: number, y: number, lift?: number) => THREE.Vector3;

function lathe(profile: Array<[number, number]>, zScale = 1, segments = 48): THREE.BufferGeometry {
  const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y)));
  const pts = curve.getPoints(40).map((p) => new THREE.Vector2(Math.max(p.x, 0.0005), p.y));
  const geo = new THREE.LatheGeometry(pts, segments);
  if (zScale !== 1) geo.scale(1, 1, zScale);
  geo.computeVertexNormals();
  return geo;
}

/** The same profile as `lathe`, as a function of x / y — used to lay decals and glowing lines on the surface. */
function latheSurface(profile: Array<[number, number]>, zScale = 1): Surface {
  const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y)));
  const pts = curve.getPoints(240).map((p) => new THREE.Vector2(Math.max(p.x, 0), p.y));
  return (x, y, lift = 1) => {
    let r = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if ((a.y >= y && y >= b.y) || (a.y <= y && y <= b.y)) {
        const span = b.y - a.y;
        r = a.x + (b.x - a.x) * (Math.abs(span) < 1e-6 ? 0 : (y - a.y) / span);
        break;
      }
    }
    const w = Math.sqrt(Math.max(0, r * r - x * x));
    return new THREE.Vector3(x * lift, y * lift, w * zScale * lift);
  };
}

/** A superellipse-shaped decal that hugs `surface`. */
function patchGeometry(surface: Surface, cx: number, cy: number, a: number, b: number, n: number, lift: number, rings = 12, segs = 72): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const c = surface(cx, cy, lift);
  positions.push(c.x, c.y, c.z);
  for (let i = 1; i <= rings; i++) {
    const r = i / rings;
    for (let j = 0; j < segs; j++) {
      const th = (j / segs) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const ox = Math.sign(cs) * Math.abs(cs) ** (2 / n) * a * r;
      const oy = Math.sign(sn) * Math.abs(sn) ** (2 / n) * b * r;
      const p = surface(cx + ox, cy + oy, lift);
      positions.push(p.x, p.y, p.z);
    }
  }
  const at = (ring: number, j: number) => 1 + (ring - 1) * segs + (j % segs);
  for (let j = 0; j < segs; j++) indices.push(0, at(1, j), at(1, j + 1));
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const p0 = at(i, j);
      const p1 = at(i, j + 1);
      const p2 = at(i + 1, j);
      const p3 = at(i + 1, j + 1);
      indices.push(p0, p2, p3, p0, p3, p1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** A tube that lies on `surface` and follows the 2D polyline `pts`. */
function surfaceTube(surface: Surface, pts: Array<[number, number]>, radius: number, lift: number, closed = false): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(
    pts.map(([x, y]) => surface(x, y, lift)),
    closed,
  );
  return new THREE.TubeGeometry(curve, Math.max(8, pts.length * 5), radius, 10, closed);
}

function radialTexture(inner: string, outer: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function letterTexture(letter: string, color: string, glow?: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '800 196px "Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 30;
    ctx.fillStyle = glow;
    ctx.fillText(letter, 128, 138);
    ctx.shadowBlur = 12;
    ctx.fillText(letter, 128, 138);
    ctx.shadowBlur = 0;
  }
  ctx.fillStyle = color;
  ctx.fillText(letter, 128, 138);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface Robot3DProps {
  state?: RobotState;
  /** Width and height in pixels (ignored when `fill` is set). */
  size?: number;
  /** Fill the parent element instead of using `size`. */
  fill?: boolean;
  className?: string;
  /** Drag to rotate the robot. */
  interactive?: boolean;
  onClick?: () => void;
  label?: string;
  /** Image shown when WebGL is unavailable. */
  fallbackSrc?: string;
  /** Where the robot stands inside its stage; it walks there. */
  anchor?: RobotAnchor;
  /** A statistics panel is being presented to the right of / below the robot. */
  present?: RobotPresent | null;
  /** `high` renders at up to 2× device resolution (the AI CFO stage); `low` keeps small launchers cheap. */
  quality?: 'low' | 'high';
}

const CENTER: RobotAnchor = { x: 0, y: 0, zoom: 1 };

export function Robot3D({
  state = 'idle',
  size = 220,
  fill = false,
  className,
  interactive = true,
  onClick,
  label = 'AI CFO yordamchi',
  fallbackSrc = '/ai-robot.png',
  anchor = CENTER,
  present = null,
  quality = 'low',
}: Robot3DProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<RobotState>(state);
  const anchorRef = useRef<RobotAnchor>(anchor);
  const presentRef = useRef<RobotPresent | null>(present);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    anchorRef.current = anchor;
  }, [anchor]);

  useEffect(() => {
    presentRef.current = present;
  }, [present]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: quality === 'high' ? 'high-performance' : 'low-power' });
    } catch {
      setFailed(true);
      return;
    }
    // Sharp on any screen: render at the device's own resolution (capped at 2×),
    // and step down if frames get slow (see the frame loop).
    const maxRatio = Math.min(window.devicePixelRatio || 1, quality === 'high' ? 2 : 1.5);
    let pixelRatio = maxRatio;
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
    camera.position.set(0, -0.42, 11.3);
    camera.lookAt(0, -0.62, 0);

    /* ── reflections + lights ── */
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.7;
    pmrem.dispose();
    room.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose?.();
      (mesh.material as THREE.Material | undefined)?.dispose?.();
    });

    scene.add(new THREE.HemisphereLight(0xffffff, 0x1a1626, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(3, 5, 7);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc9d2ff, 0.5);
    fill.position.set(-5, 1.5, 4);
    scene.add(fill);
    const rimViolet = new THREE.DirectionalLight(0xa855f7, 2.4);
    rimViolet.position.set(-4, 3, -6);
    scene.add(rimViolet);
    const rimOrange = new THREE.DirectionalLight(0xff7900, 1.5);
    rimOrange.position.set(5, 0, -5);
    scene.add(rimOrange);
    const glowLight = new THREE.PointLight(0xff7900, 1.6, 5);
    glowLight.position.set(0, 0.9, 1.7);
    scene.add(glowLight);

    /* ── materials ── */
    const white = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.24, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
    const black = new THREE.MeshPhysicalMaterial({ color: 0x0c0d11, roughness: 0.32, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.2 });
    const visorMat = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.4 });
    const accent = new THREE.MeshBasicMaterial({ color: BRAND, toneMapped: false });
    const eyeMaterial = () => new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0, toneMapped: false });
    const eyeMats = { arc: eyeMaterial(), ring: eyeMaterial(), line: eyeMaterial(), cross: eyeMaterial() };
    const glowTex = radialTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)');
    const bTex = letterTexture('B', '#ffb054', '#ff7900');
    const halo = (color: number, scale: number, opacity = 0.55) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.scale.set(scale, scale, 1);
      return s;
    };
    const letter = (tex: THREE.Texture, w: number) =>
      new THREE.Mesh(new THREE.PlaneGeometry(w, w), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, depthWrite: false }));

    /* ── robot ── */
    const root = new THREE.Group();
    scene.add(root);
    const body = new THREE.Group();
    root.add(body);

    // torso: barrel chest with a black shield and the glowing “B”, dark waist
    const chestProfile: Array<[number, number]> = [[0.001, 0.58], [0.38, 0.56], [0.7, 0.46], [0.9, 0.26], [0.94, 0.0], [0.88, -0.26], [0.7, -0.46], [0.48, -0.55], [0.001, -0.58]];
    const chest = new THREE.Mesh(lathe(chestProfile, 0.72), white);
    chest.position.y = -0.56;
    body.add(chest);
    const chestSurface = latheSurface(chestProfile, 0.72);
    const shield = new THREE.Mesh(patchGeometry(chestSurface, 0, 0.13, 0.5, 0.33, 3.4, 1.012), black);
    shield.position.y = -0.56;
    body.add(shield);
    const chestB = letter(bTex, 0.6);
    const bPos = chestSurface(0, 0.14, 1.03);
    chestB.position.set(bPos.x, bPos.y - 0.56, bPos.z);
    chestB.rotation.x = -0.2;
    body.add(chestB);
    const chestHalo = halo(BRAND, 1.3, 0.3);
    const hPos = chestSurface(0, 0.14, 1.05);
    chestHalo.position.set(hPos.x, hPos.y - 0.56, hPos.z);
    body.add(chestHalo);

    const waist = new THREE.Mesh(lathe([[0.001, 0.26], [0.44, 0.22], [0.58, 0.04], [0.56, -0.16], [0.42, -0.27], [0.001, -0.29]], 0.8), black);
    waist.position.y = -1.0;
    body.add(waist);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.2, 32), black);
    neck.position.y = -0.04;
    body.add(neck);

    // legs
    const shinProfile: Array<[number, number]> = [[0.001, 0.04], [0.25, 0.02], [0.29, -0.12], [0.35, -0.42], [0.42, -0.64], [0.405, -0.72], [0.001, -0.74]];
    const thighGeo = new THREE.CapsuleGeometry(0.33, 0.26, 8, 24);
    const kneeGeo = new THREE.SphereGeometry(0.27, 28, 18);
    const shinGeo = lathe(shinProfile, 1, 36);
    const shoeGeo = new THREE.SphereGeometry(1, 36, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    const soleGeo = new THREE.CylinderGeometry(1, 1, 0.14, 40);
    const trimGeo = new THREE.CylinderGeometry(1, 1, 0.04, 40);
    const legs: Array<{ group: THREE.Group; side: number }> = [];
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.45, -1.2, 0);
      leg.rotation.z = side * 0.12;
      const thigh = new THREE.Mesh(thighGeo, white);
      thigh.position.y = -0.3;
      const knee = new THREE.Mesh(kneeGeo, black);
      knee.position.y = -0.68;
      knee.scale.set(1, 0.9, 1.05);
      const shin = new THREE.Mesh(shinGeo, white);
      shin.position.y = -0.66;
      const foot = new THREE.Group();
      foot.position.set(0, -1.4, 0.16);
      foot.rotation.y = side * 0.3;
      const shoe = new THREE.Mesh(shoeGeo, white);
      shoe.scale.set(0.52, 0.4, 0.72);
      shoe.position.y = -0.07;
      const trim = new THREE.Mesh(trimGeo, accent);
      trim.scale.set(0.535, 1, 0.735);
      trim.position.y = -0.085;
      const sole = new THREE.Mesh(soleGeo, black);
      sole.scale.set(0.545, 1, 0.745);
      sole.position.y = -0.17;
      foot.add(shoe, trim, sole);
      leg.add(thigh, knee, shin, foot);
      body.add(leg);
      legs.push({ group: leg, side });
    }

    // arms
    const shoulderGeo = new THREE.SphereGeometry(0.3, 28, 18);
    const upperGeo = new THREE.CapsuleGeometry(0.24, 0.16, 8, 20);
    const elbowGeo = new THREE.SphereGeometry(0.225, 24, 16);
    const foreGeo = new THREE.CapsuleGeometry(0.27, 0.12, 8, 20);
    const wristGeo = new THREE.CylinderGeometry(0.245, 0.245, 0.13, 28);
    const fistGeo = new RoundedBoxGeometry(0.52, 0.5, 0.42, 5, 0.15);
    const fingerGeo = new THREE.CapsuleGeometry(0.072, 0.25, 6, 12);
    const thumbGeo = new THREE.CapsuleGeometry(0.115, 0.16, 6, 14);
    const makeArm = (side: number) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 1.03, -0.3, 0);
      const ball = new THREE.Mesh(shoulderGeo, black);
      const upper = new THREE.Mesh(upperGeo, white);
      upper.position.y = -0.28;
      const elbow = new THREE.Group();
      elbow.position.y = -0.5;
      const joint = new THREE.Mesh(elbowGeo, black);
      const fore = new THREE.Mesh(foreGeo, white);
      fore.position.y = -0.28;
      const wrist = new THREE.Group();
      wrist.position.y = -0.56;
      const band = new THREE.Mesh(wristGeo, black);
      const fist = new THREE.Mesh(fistGeo, white);
      fist.position.y = -0.28;
      wrist.add(band, fist);
      for (let i = 0; i < 4; i++) {
        const finger = new THREE.Mesh(fingerGeo, white);
        finger.rotation.z = Math.PI / 2;
        finger.position.set(0, -0.14 - i * 0.108, 0.2);
        wrist.add(finger);
      }
      const thumb = new THREE.Group();
      thumb.position.set(side * -0.06, -0.48, 0.08);
      const thumbMesh = new THREE.Mesh(thumbGeo, white);
      thumbMesh.position.y = -0.16;
      thumb.add(thumbMesh);
      wrist.add(thumb);
      elbow.add(joint, fore, wrist);
      shoulder.add(ball, upper, elbow);
      body.add(shoulder);
      return { shoulder, elbow, wrist, thumb };
    };
    const armA = makeArm(-1);
    const armB = makeArm(1);

    // head: white shell, glossy black visor with glowing eyes, headphones with the “B”
    const head = new THREE.Group();
    head.position.y = 0.8;
    root.add(head);
    const headProfile: Array<[number, number]> = [[0.001, 0.9], [0.35, 0.845], [0.68, 0.68], [0.92, 0.42], [1.03, 0.05], [0.95, -0.32], [0.72, -0.63], [0.4, -0.84], [0.001, -0.9]];
    const skull = new THREE.Mesh(lathe(headProfile, 0.86, 64), white);
    head.add(skull);
    const headSurface = latheSurface(headProfile, 0.86);
    const bezel = new THREE.Mesh(patchGeometry(headSurface, 0, -0.03, 0.9, 0.585, 3, 1.008), black);
    const visor = new THREE.Mesh(patchGeometry(headSurface, 0, -0.03, 0.86, 0.545, 3, 1.016), visorMat);
    head.add(bezel, visor);

    type EyeShape = keyof typeof eyeMats;
    const eyeMeshes: Array<{ group: THREE.Group; shapes: Partial<Record<EyeShape, THREE.Mesh>>; pivot: THREE.Vector3; x: number; y: number }> = [];
    const eyeHalo: THREE.Sprite[] = [];
    const makeEye = (cx: number, cy: number) => {
      const pivot = headSurface(cx, cy, 1.045);
      const group = new THREE.Group();
      group.position.copy(pivot);
      const add = (shape: EyeShape, pts: Array<[number, number]>, radius: number, closed = false, blink = true) => {
        const open = surfaceTube(headSurface, pts, radius, 1.045, closed);
        open.translate(-pivot.x, -pivot.y, -pivot.z);
        if (blink) {
          // the closed eye: the same tube flattened towards its centre line
          const flat = surfaceTube(headSurface, pts.map(([x, y]) => [x, cy + (y - cy) * 0.1]), radius, 1.045, closed);
          const source = flat.getAttribute('position');
          const target = new THREE.Float32BufferAttribute(new Float32Array(source.array), 3);
          target.applyMatrix4(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
          open.morphAttributes.position = [target];
          flat.dispose();
        }
        const mesh = new THREE.Mesh(open, eyeMats[shape]);
        mesh.updateMorphTargets();
        group.add(mesh);
        return mesh;
      };
      const arcPts: Array<[number, number]> = [];
      for (let i = 0; i <= 10; i++) {
        const a = ((22 + (136 * i) / 10) * Math.PI) / 180;
        arcPts.push([cx + Math.cos(a) * 0.27, cy - 0.13 + Math.sin(a) * 0.235]);
      }
      const ringPts: Array<[number, number]> = Array.from({ length: 18 }, (_, i) => {
        const a = (i / 18) * Math.PI * 2;
        return [cx + Math.cos(a) * 0.21, cy + Math.sin(a) * 0.21] as [number, number];
      });
      const linePts: Array<[number, number]> = [[cx - 0.22, cy], [cx, cy], [cx + 0.22, cy]];
      const crossPts: Array<[number, number]> = [[cx - 0.165, cy - 0.165], [cx, cy], [cx + 0.165, cy + 0.165]];
      const crossPts2: Array<[number, number]> = [[cx - 0.165, cy + 0.165], [cx, cy], [cx + 0.165, cy - 0.165]];
      const shapes: Partial<Record<EyeShape, THREE.Mesh>> = {
        arc: add('arc', arcPts, 0.078),
        ring: add('ring', ringPts, 0.05, true),
        line: add('line', linePts, 0.05, false, false),
      };
      const crossA = add('cross', crossPts, 0.05, false, false);
      const crossB = add('cross', crossPts2, 0.05, false, false);
      crossA.userData.extra = true;
      crossB.userData.extra = true;
      shapes.cross = crossA;
      group.add(crossB);
      const glow = halo(POSES.idle.eye, 1.25, 0.3);
      glow.position.set(pivot.x, pivot.y, pivot.z + 0.03);
      head.add(glow);
      eyeHalo.push(glow);
      head.add(group);
      eyeMeshes.push({ group, shapes, pivot, x: cx, y: cy });
    };
    makeEye(-0.37, 0.04);
    makeEye(0.37, 0.04);

    // voice equaliser on the visor (speaking)
    const mouth = new THREE.Group();
    const mouthPos = headSurface(0, -0.36, 1.04);
    mouth.position.copy(mouthPos);
    const barGeo = new THREE.PlaneGeometry(0.055, 0.22);
    const bars = [-2, -1, 0, 1, 2].map((i) => {
      const bar = new THREE.Mesh(barGeo, eyeMats.arc);
      bar.position.x = i * 0.085;
      mouth.add(bar);
      return bar;
    });
    head.add(mouth);

    // headphones: band over the skull, ear cups with the glowing ring and “B”
    const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.1, 14, 64, Math.PI), black);
    band.scale.set(1.06, 0.94, 2.1);
    head.add(band);
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(1, 0.02, 8, 64, Math.PI), accent);
    stripe.scale.set(1.165, 1.045, 1);
    head.add(stripe);
    const earGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.34, 48);
    const earBaseGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.16, 40);
    const earRingGeo = new THREE.TorusGeometry(0.34, 0.038, 12, 56);
    const earHalo: THREE.Sprite[] = [];
    for (const side of [-1, 1]) {
      const ear = new THREE.Group();
      ear.position.set(side * 1.12, -0.08, 0);
      ear.rotation.y = -side * 0.42;
      const base = new THREE.Mesh(earBaseGeo, black);
      base.rotation.z = Math.PI / 2;
      base.position.x = -side * 0.16;
      const cup = new THREE.Mesh(earGeo, black);
      cup.rotation.z = Math.PI / 2;
      const ring = new THREE.Mesh(earRingGeo, accent);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = side * 0.175;
      const b = letter(bTex, 0.58);
      b.rotation.y = (side * Math.PI) / 2;
      b.position.x = side * 0.18;
      const glow = halo(BRAND, 0.5, 0.06);
      glow.position.x = side * 0.2;
      ear.add(base, cup, ring, b, glow);
      earHalo.push(glow);
      head.add(ear);
    }

    // contact shadow under the feet
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.7, 40),
      new THREE.MeshBasicMaterial({ map: radialTexture('rgba(0,0,0,0.6)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -3.03;
    scene.add(shadow);

    /* ── effects ── */
    const ringGeo = new THREE.TorusGeometry(1.25, 0.014, 8, 80);
    const rings = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0, depthWrite: false }));
      m.rotation.x = Math.PI / 2;
      root.add(m);
      return m;
    });

    const dotGeo = new THREE.SphereGeometry(0.06, 16, 12);
    const dots = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0 }));
      root.add(m);
      return m;
    });

    const sparkGeo = new THREE.OctahedronGeometry(0.06);
    const sparkles = Array.from({ length: 12 }, (_, i) => {
      const m = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: i % 2 ? BRAND : 0x25c78a, transparent: true, opacity: 0, depthWrite: false }));
      root.add(m);
      return m;
    });

    const zTex = letterTexture('Z', '#aab4c6');
    const zzz = [0, 1, 2].map(() => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, opacity: 0, depthWrite: false }));
      root.add(s);
      return s;
    });

    /* ── animation state ── */
    const cur: Pose = { ...POSES[stateRef.current], armA: { ...POSES[stateRef.current].armA }, armB: { ...POSES[stateRef.current].armB }, bodyYaw: 0 };
    const targetColor = new THREE.Color(cur.eye);
    let blinkAt = 2.5;
    let blinkUntil = 0;
    let userYaw = 0;
    let yawVelocity = 0;
    let dragging = false;
    let lastX = 0;
    let pointerX = 0;
    let pointerY = 0;
    let visible = true;
    let raf = 0;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const clock = new THREE.Clock();

    // where the robot stands, and how fast it is getting there
    const curAnchor = { ...anchorRef.current };
    const anchorVel = { x: 0, y: 0, zoom: 0 };
    let walk = 0;
    let stepPhase = 0;
    let viewW = 1;
    let viewH = 1;
    let lastFrameAt = 0;
    let slowFrames = 0;
    let fastFrames = 0;

    const resize = () => {
      viewW = Math.max(1, wrap.clientWidth);
      viewH = Math.max(1, wrap.clientHeight);
      renderer.setSize(viewW, viewH, false);
      camera.aspect = viewW / viewH;
      // keep the robot fully in frame for narrow containers
      camera.fov = viewW / viewH < 0.9 ? 30 + (0.9 - viewW / viewH) * 26 : 30;
      camera.setViewOffset(viewW, viewH, -curAnchor.x * viewW * 0.5, -curAnchor.y * viewH * 0.5, viewW, viewH);
    };
    resize();
    const ro = new ResizeObserver(() => {
      resize();
      if (reducedMotion || !visible) renderer.render(scene, camera);
    });
    ro.observe(wrap);

    const onVisibility = () => {
      visible = !document.hidden;
      if (visible) clock.getDelta();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const io = new IntersectionObserver(
      (entries) => {
        const on = entries[entries.length - 1]?.isIntersecting ?? true;
        if (on && !visible) clock.getDelta();
        visible = on && !document.hidden;
      },
      { threshold: 0.05 },
    );
    io.observe(wrap);

    /* ── pointer: look at the cursor, drag to rotate ── */
    const onPointerMove = (e: PointerEvent) => {
      const rect = wrap.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      if (dragging) {
        const dx = e.clientX - lastX;
        lastX = e.clientX;
        yawVelocity = dx * 0.012;
        userYaw = THREE.MathUtils.clamp(userYaw + yawVelocity, -1.3, 1.3);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!interactive) return;
      dragging = true;
      lastX = e.clientX;
      wrap.setPointerCapture?.(e.pointerId);
    };
    const onPointerUp = (e: PointerEvent) => {
      dragging = false;
      wrap.releasePointerCapture?.(e.pointerId);
    };
    const onPointerLeave = () => {
      pointerX = 0;
      pointerY = 0;
    };
    wrap.addEventListener('pointermove', onPointerMove);
    wrap.addEventListener('pointerdown', onPointerDown);
    wrap.addEventListener('pointerup', onPointerUp);
    wrap.addEventListener('pointercancel', onPointerUp);
    wrap.addEventListener('pointerleave', onPointerLeave);

    /* ── frame ── */
    const qIdentity = new THREE.Quaternion();
    const qThumbUp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
    const qParent = new THREE.Quaternion();
    const target: Pose = { ...POSES.idle, armA: POSES.idle.armA, armB: POSES.idle.armB, bodyYaw: 0 };
    const ANCHOR_KEYS = ['x', 'y', 'zoom'] as const;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      const t = clock.elapsedTime;
      const motion = reducedMotion ? 0 : 1;
      const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 6);

      // adaptive resolution: stay sharp, but never let the page stutter
      const now = performance.now();
      const frameMs = lastFrameAt ? now - lastFrameAt : 16;
      lastFrameAt = now;
      if (frameMs < 250) {
        slowFrames = frameMs > 27 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
        fastFrames = frameMs < 14 ? fastFrames + 1 : 0;
        if (slowFrames > 40 && pixelRatio > 1) {
          pixelRatio = Math.max(1, pixelRatio - 0.25);
          slowFrames = 0;
          fastFrames = 0;
          renderer.setPixelRatio(pixelRatio);
          renderer.setSize(viewW, viewH, false);
        } else if (fastFrames > 900 && pixelRatio < maxRatio) {
          pixelRatio = Math.min(maxRatio, pixelRatio + 0.25);
          fastFrames = 0;
          renderer.setPixelRatio(pixelRatio);
          renderer.setSize(viewW, viewH, false);
        }
      }

      // the pose this frame is heading for: the state, plus the presentation gestures
      const state = stateRef.current;
      const base = POSES[state];
      Object.assign(target, base);
      target.bodyYaw = base.bodyYaw ?? 0;
      const present = presentRef.current;
      if (present && (state === 'speaking' || state === 'idle' || state === 'warning')) {
        const list = GESTURES[present];
        const ph = t / 2.8;
        const i = Math.floor(ph) % list.length;
        const f = ph - Math.floor(ph);
        // hold each gesture, then move to the next one like a person would
        const g = Math.min(1, Math.max(0, (f - 0.62) / 0.38));
        const blend = g * g * (3 - 2 * g);
        const g0 = list[i];
        const g1 = list[(i + 1) % list.length];
        target.armA = mixArm(g0.armA, g1.armA, blend);
        target.armB = mixArm(g0.armB, g1.armB, blend);
        target.headYaw = base.headYaw + mix(g0.headYaw, g1.headYaw, blend);
        target.headPitch = base.headPitch + mix(g0.headPitch, g1.headPitch, blend);
        target.bodyYaw = mix(g0.bodyYaw, g1.bodyYaw, blend);
        target.lookX = mix(g0.lookX, g1.lookX, blend);
        target.lookY = mix(g0.lookY, g1.lookY, blend);
        target.waveB = base.waveB + 0.06;
      }

      for (const key of NUM_KEYS) cur[key] += (target[key] - cur[key]) * k;
      cur.bodyYaw = (cur.bodyYaw ?? 0) + ((target.bodyYaw ?? 0) - (cur.bodyYaw ?? 0)) * k;
      for (const key of ARM_KEYS) {
        cur.armA[key] += (target.armA[key] - cur.armA[key]) * k;
        cur.armB[key] += (target.armB[key] - cur.armB[key]) * k;
      }
      targetColor.setHex(base.eye);
      for (const m of Object.values(eyeMats)) m.color.lerp(targetColor, k);
      glowLight.color.copy(eyeMats.arc.color);
      glowLight.intensity = 0.6 + cur.glow * 1.4;

      // walking to another spot on the stage: a critically damped spring, with steps
      const goal = anchorRef.current;
      if (reducedMotion) {
        curAnchor.x = goal.x;
        curAnchor.y = goal.y;
        curAnchor.zoom = goal.zoom;
        anchorVel.x = anchorVel.y = anchorVel.zoom = 0;
      } else {
        const x = 5.5 * dt;
        const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
        for (const key of ANCHOR_KEYS) {
          const change = curAnchor[key] - goal[key];
          const temp = (anchorVel[key] + 5.5 * change) * dt;
          anchorVel[key] = (anchorVel[key] - 5.5 * temp) * exp;
          curAnchor[key] = goal[key] + (change + temp) * exp;
        }
      }
      const walkGoal = Math.min(1, Math.abs(anchorVel.x) * 2.4);
      walk += (walkGoal - walk) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 10));
      if (walk > 0.01) stepPhase += dt * (4 + 5.5 * walk);
      const stride = Math.sin(stepPhase) * walk * motion;
      for (const leg of legs) {
        leg.group.rotation.x = stride * leg.side * 0.34;
        leg.group.position.y = -1.2 + Math.max(0, Math.cos(stepPhase) * leg.side) * 0.08 * walk * motion;
      }
      camera.zoom = Math.max(0.2, curAnchor.zoom);
      camera.setViewOffset(viewW, viewH, -curAnchor.x * viewW * 0.5, -curAnchor.y * viewH * 0.5, viewW, viewH);

      const breath = Math.sin(t * 1.7) * motion;
      const bob = cur.hop > 0.5 ? Math.abs(Math.sin(t * 5.2)) * cur.bobAmp : Math.sin(t * cur.bobFreq * 2.2) * cur.bobAmp;
      root.position.y = (bob + Math.abs(Math.sin(stepPhase)) * 0.06 * walk) * motion;
      root.rotation.x = cur.lean;
      root.rotation.z = -Math.sign(anchorVel.x) * 0.05 * walk * motion;
      root.rotation.y = 0.28 + userYaw + Math.sin(t * 0.45) * cur.sway * motion + (cur.bodyYaw ?? 0);
      body.rotation.z = (Math.sin(t * 0.7) * 0.012 + stride * 0.04) * motion;
      chest.position.y = -0.56 + breath * 0.012;
      armA.shoulder.position.y = -0.3 + breath * 0.014;
      armB.shoulder.position.y = -0.3 + breath * 0.014;

      const talkNod = cur.mouth * Math.sin(t * 9.5) * 0.025 * motion;
      head.rotation.z = cur.headTilt + Math.sin(t * 0.8) * 0.02 * motion;
      head.rotation.x = cur.headPitch - pointerY * 0.16 + Math.sin(t * 0.6) * 0.015 * motion + talkNod;
      head.rotation.y = cur.headYaw + Math.sin(t * cur.headYawFreq * 2.2) * cur.headYawAmp * motion + pointerX * 0.3;

      const wave = Math.sin(t * 3.1) * motion;
      armA.shoulder.rotation.set(cur.armA.sx - stride * 0.22, 0, -cur.armA.sz - wave * cur.waveA * 0.5);
      armA.elbow.rotation.set(cur.armA.ex, 0, -cur.armA.el - wave * cur.waveA);
      armB.shoulder.rotation.set(cur.armB.sx + stride * 0.22, 0, cur.armB.sz + wave * cur.waveB * 0.5);
      armB.elbow.rotation.set(cur.armB.ex, 0, cur.armB.el + wave * cur.waveB);
      // the hand follows the forearm unless the pose asks for an upright fist (thumbs-up)
      qParent.copy(armA.shoulder.quaternion).multiply(armA.elbow.quaternion).invert();
      armA.wrist.quaternion.copy(qIdentity).slerp(qParent.multiply(qThumbUp), cur.armA.up);
      qParent.copy(armB.shoulder.quaternion).multiply(armB.elbow.quaternion).invert();
      armB.wrist.quaternion.copy(qIdentity).slerp(qParent.multiply(qThumbUp), cur.armB.up);
      armA.thumb.scale.setScalar(0.4 + 0.6 * cur.armA.thumb);
      armB.thumb.scale.setScalar(0.4 + 0.6 * cur.armB.thumb);

      // blink
      if (t > blinkAt) {
        blinkUntil = t + 0.13;
        blinkAt = t + 2.4 + Math.random() * 3.2;
      }
      const blinking = t < blinkUntil && cur.eyeOpen > 0.3;
      const open = blinking ? 0.06 : cur.eyeOpen;
      const weights: Record<EyeShape, number> = { arc: cur.arc, ring: cur.ring, line: cur.line, cross: cur.cross };
      for (const eye of eyeMeshes) {
        const moved = headSurface(eye.x + cur.lookX, eye.y + cur.lookY, 1.045);
        eye.group.position.set(moved.x, moved.y, moved.z);
        eye.group.scale.setScalar(cur.eyeScale);
        for (const shape of Object.keys(weights) as EyeShape[]) {
          const w = weights[shape];
          for (const mesh of eye.group.children as THREE.Mesh[]) {
            if (mesh.material !== eyeMats[shape]) continue;
            mesh.visible = w > 0.02;
            if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[0] = 1 - open;
          }
        }
      }
      for (const m of Object.values(eyeMats)) m.opacity = Math.max(weights.arc, weights.ring, weights.line, weights.cross);
      for (const glow of eyeHalo) {
        glow.material.color.copy(eyeMats.arc.color);
        glow.material.opacity = (0.1 + cur.glow * 0.2) * Math.max(weights.arc, weights.line * 0.6, weights.ring * 0.45, weights.cross * 0.6);
      }

      // voice equaliser
      mouth.visible = cur.mouth > 0.03;
      bars.forEach((bar, i) => {
        const level = 0.25 + Math.abs(Math.sin(t * (9 + i * 1.7) + i * 1.3)) * 0.75 * (1 - Math.abs(i - 2) * 0.14);
        bar.scale.set(1, Math.max(0.12, level) * cur.mouth, 1);
      });

      const pulse = 0.5 + 0.5 * Math.sin(t * cur.pulseFreq * 2);
      chestB.material.opacity = 0.8 + 0.2 * pulse;
      chestHalo.material.opacity = (0.14 + cur.glow * 0.14) + pulse * 0.06;
      for (const glow of earHalo) glow.material.opacity = (0.03 + cur.glow * 0.04) + pulse * 0.02;
      shadow.scale.setScalar(1 - bob * 0.35);
      (shadow.material as THREE.MeshBasicMaterial).opacity = 0.85 - bob * 0.4;

      // listening: sound rings around the head
      rings.forEach((ring, i) => {
        const phase = (t * 0.85 + i / 3) % 1;
        const on = cur.rings;
        ring.visible = on > 0.02;
        ring.scale.setScalar(0.95 + phase * 1.1);
        ring.position.y = 0.98;
        const mat = ring.material as THREE.MeshBasicMaterial;
        mat.opacity = (1 - phase) * 0.75 * on;
        mat.color.copy(eyeMats.arc.color);
      });

      // thinking: orbiting dots above the head
      dots.forEach((dot, i) => {
        const a = t * 3.2 + (i * Math.PI * 2) / 3;
        dot.visible = cur.dots > 0.02;
        dot.position.set(Math.cos(a) * 0.5, 2.15 + Math.sin(t * 2 + i) * 0.05, Math.sin(a) * 0.5);
        dot.scale.setScalar(cur.dots);
        const mat = dot.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.35 + 0.65 * cur.dots;
        mat.color.copy(eyeMats.arc.color);
      });

      // happy: sparkles rising around the robot
      sparkles.forEach((s, i) => {
        const phase = (t * 0.6 + i * 0.137) % 1;
        const angle = i * 0.63 * Math.PI * 2;
        s.visible = cur.sparkles > 0.02;
        s.position.set(Math.cos(angle) * (1.45 + (i % 3) * 0.2), -2.9 + phase * 5, Math.sin(angle) * 1.1);
        s.rotation.y = t * 3 + i;
        s.rotation.x = t * 2 + i;
        s.scale.setScalar((0.6 + (i % 4) * 0.25) * cur.sparkles);
        (s.material as THREE.MeshBasicMaterial).opacity = Math.sin(phase * Math.PI) * 0.95 * cur.sparkles;
      });

      // sleeping: Zzz
      zzz.forEach((z, i) => {
        const phase = (t * 0.28 + i / 3) % 1;
        z.visible = cur.zzz > 0.02;
        z.position.set(0.85 + phase * 0.85, 1.75 + phase * 1.15, 0.3);
        const sc = 0.26 + phase * 0.4;
        z.scale.set(sc, sc, 1);
        z.material.opacity = Math.sin(phase * Math.PI) * 0.9 * cur.zzz;
      });

      // drag inertia, then spring back
      if (!dragging) {
        userYaw += yawVelocity;
        yawVelocity *= 0.92;
        userYaw *= 1 - Math.min(1, dt * 1.6);
        userYaw = THREE.MathUtils.clamp(userYaw, -1.3, 1.3);
      }

      renderer.render(scene, camera);
    };
    frame();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      wrap.removeEventListener('pointermove', onPointerMove);
      wrap.removeEventListener('pointerdown', onPointerDown);
      wrap.removeEventListener('pointerup', onPointerUp);
      wrap.removeEventListener('pointercancel', onPointerUp);
      wrap.removeEventListener('pointerleave', onPointerLeave);
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        // sprites share one module-level geometry: leave it alone
        if (mesh.geometry && !(obj as THREE.Sprite).isSprite) mesh.geometry.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
      });
      glowTex.dispose();
      bTex.dispose();
      zTex.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
  }, [interactive, quality]);

  const box = fill ? { width: '100%', height: '100%' } : { width: size, height: size };

  if (failed) {
    return (
      <div role="img" aria-label={label} className={`relative overflow-hidden ${className ?? ''}`} style={box}>
        <RobotPoster src={fallbackSrc} alt={label} anchor={anchor} animated />
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      role="img"
      aria-label={label}
      onClick={onClick}
      className={`relative overflow-hidden ${className ?? ''}`}
      style={{ ...box, touchAction: interactive ? 'pan-y' : undefined, cursor: onClick ? 'pointer' : interactive ? 'grab' : undefined }}
    >
      <canvas ref={canvasRef} aria-hidden className="animate-canvas block h-full w-full" />
    </div>
  );
}

export default Robot3D;
