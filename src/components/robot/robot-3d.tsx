'use client';

/**
 * 3D AI assistant — a small procedural robot rendered with three.js.
 *
 * There is no model file to download: the robot is built from primitives, so it
 * loads in a few kilobytes, never fails on a missing asset and can be animated
 * procedurally. Eight states (see `robot-state.ts`) drive eye colour, pose,
 * gestures and particle effects; changes are blended smoothly.
 *
 * The component is always loaded through `next/dynamic` (ssr: false) so the
 * WebGL bundle never blocks a page, and the render loop pauses while the robot
 * is off-screen, the tab is hidden or the user prefers reduced motion.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ROBOT_STATE_COLORS, type RobotState } from './robot-state';

interface Pose {
  /** Eye / glow colour. */
  eye: number;
  bobAmp: number;
  bobFreq: number;
  /** 1 → hop instead of float (happy). */
  hop: number;
  lean: number;
  headTilt: number;
  headPitch: number;
  headYawAmp: number;
  headYawFreq: number;
  /** Shoulder angles; 0 = arms hanging. */
  armL: number;
  armR: number;
  armWave: number;
  eyeOpen: number;
  mouth: number;
  smile: number;
  rings: number;
  dots: number;
  sparkles: number;
  zzz: number;
  glow: number;
  antennaFreq: number;
}

const hex = (c: string) => parseInt(c.slice(1), 16);

const POSES: Record<RobotState, Pose> = {
  idle: { eye: hex(ROBOT_STATE_COLORS.idle), bobAmp: 0.06, bobFreq: 1.0, hop: 0, lean: 0, headTilt: 0, headPitch: 0, headYawAmp: 0.05, headYawFreq: 0.5, armL: 0.16, armR: 0.16, armWave: 0.05, eyeOpen: 1, mouth: 0, smile: 0.0, rings: 0, dots: 0, sparkles: 0, zzz: 0, glow: 0.55, antennaFreq: 1.6 },
  listening: { eye: hex(ROBOT_STATE_COLORS.listening), bobAmp: 0.03, bobFreq: 1.8, hop: 0, lean: 0.13, headTilt: 0.05, headPitch: -0.06, headYawAmp: 0.03, headYawFreq: 1.2, armL: 0.42, armR: 0.42, armWave: 0.04, eyeOpen: 1.12, mouth: 0, smile: 0, rings: 1, dots: 0, sparkles: 0, zzz: 0, glow: 0.9, antennaFreq: 7 },
  thinking: { eye: hex(ROBOT_STATE_COLORS.thinking), bobAmp: 0.035, bobFreq: 0.8, hop: 0, lean: -0.05, headTilt: 0.17, headPitch: -0.16, headYawAmp: 0.1, headYawFreq: 0.7, armL: 0.12, armR: 3.45, armWave: 0.02, eyeOpen: 0.82, mouth: 0, smile: 0, rings: 0, dots: 1, sparkles: 0, zzz: 0, glow: 0.75, antennaFreq: 3.2 },
  speaking: { eye: hex(ROBOT_STATE_COLORS.speaking), bobAmp: 0.045, bobFreq: 2.6, hop: 0, lean: 0.04, headTilt: 0, headPitch: -0.03, headYawAmp: 0.06, headYawFreq: 1.4, armL: 0.62, armR: 0.62, armWave: 0.34, eyeOpen: 1, mouth: 1, smile: 0, rings: 0, dots: 0, sparkles: 0, zzz: 0, glow: 1, antennaFreq: 5 },
  happy: { eye: hex(ROBOT_STATE_COLORS.happy), bobAmp: 0.26, bobFreq: 2.6, hop: 1, lean: -0.04, headTilt: 0, headPitch: -0.1, headYawAmp: 0.1, headYawFreq: 2.2, armL: 2.4, armR: 2.4, armWave: 0.28, eyeOpen: 1, mouth: 0, smile: 1, rings: 0, dots: 0, sparkles: 1, zzz: 0, glow: 1, antennaFreq: 6 },
  error: { eye: hex(ROBOT_STATE_COLORS.error), bobAmp: 0.01, bobFreq: 1, hop: 0, lean: 0.07, headTilt: 0, headPitch: 0.08, headYawAmp: 0.26, headYawFreq: 9, armL: -0.02, armR: -0.02, armWave: 0, eyeOpen: 0.7, mouth: 0, smile: 0, rings: 0, dots: 0, sparkles: 0, zzz: 0, glow: 0.35, antennaFreq: 10 },
  warning: { eye: hex(ROBOT_STATE_COLORS.warning), bobAmp: 0.04, bobFreq: 1.3, hop: 0, lean: -0.03, headTilt: -0.15, headPitch: -0.05, headYawAmp: 0.03, headYawFreq: 0.8, armL: 0.14, armR: 2.55, armWave: 0.07, eyeOpen: 1.05, mouth: 0, smile: 0, rings: 0.35, dots: 0, sparkles: 0, zzz: 0, glow: 0.85, antennaFreq: 4 },
  sleeping: { eye: hex(ROBOT_STATE_COLORS.sleeping), bobAmp: 0.035, bobFreq: 0.38, hop: 0, lean: 0.1, headTilt: 0.11, headPitch: 0.34, headYawAmp: 0, headYawFreq: 0.3, armL: 0.04, armR: 0.04, armWave: 0, eyeOpen: 0.09, mouth: 0, smile: 0, rings: 0, dots: 0, sparkles: 0, zzz: 1, glow: 0.15, antennaFreq: 0.6 },
};

const POSE_KEYS = Object.keys(POSES.idle) as Array<keyof Pose>;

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

function letterTexture(letter: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '700 76px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(letter, 48, 52);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export interface Robot3DProps {
  state?: RobotState;
  /** Width and height in pixels. */
  size?: number;
  className?: string;
  /** Drag to rotate the robot. */
  interactive?: boolean;
  onClick?: () => void;
  label?: string;
  /** Image shown when WebGL is unavailable. */
  fallbackSrc?: string;
}

export function Robot3D({ state = 'idle', size = 220, className, interactive = true, onClick, label = 'AI CFO yordamchi', fallbackSrc = '/ai-robot.png' }: Robot3DProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<RobotState>(state);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    camera.position.set(0, 0.25, 7.4);
    camera.lookAt(0, -0.5, 0);

    /* ── lights ── */
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x0b0d12, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 5, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x8175f5, 1.6);
    rim.position.set(-4, 2, -5);
    scene.add(rim);
    const glowLight = new THREE.PointLight(0x36c8d9, 2.4, 6);
    glowLight.position.set(0, 0.2, 1.6);
    scene.add(glowLight);

    /* ── materials ── */
    const shell = new THREE.MeshStandardMaterial({ color: 0xe9eef7, metalness: 0.35, roughness: 0.32 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c2638, metalness: 0.55, roughness: 0.38 });
    const visor = new THREE.MeshStandardMaterial({ color: 0x05070b, metalness: 0.3, roughness: 0.12 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: POSES.idle.eye });
    const smileMat = new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0 });
    const chestMat = new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0.8 });

    /* ── robot ── */
    const root = new THREE.Group();
    scene.add(root);
    const body = new THREE.Group();
    root.add(body);

    const torso = new THREE.Mesh(new RoundedBoxGeometry(1.05, 1.1, 0.82, 6, 0.32), shell);
    torso.position.y = -1.0;
    body.add(torso);
    const belt = new THREE.Mesh(new RoundedBoxGeometry(1.09, 0.16, 0.86, 4, 0.08), dark);
    belt.position.y = -1.36;
    body.add(belt);
    const chestRing = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.02, 10, 48), dark);
    chestRing.position.set(0, -0.86, 0.415);
    body.add(chestRing);
    const chest = new THREE.Mesh(new THREE.CircleGeometry(0.14, 40), chestMat);
    chest.position.set(0, -0.86, 0.42);
    body.add(chest);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.22, 0.2, 28), dark);
    neck.position.y = -0.4;
    body.add(neck);

    const head = new THREE.Group();
    root.add(head);
    const skull = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.94, 0.98, 6, 0.3), shell);
    head.add(skull);
    const face = new THREE.Mesh(new RoundedBoxGeometry(1.04, 0.6, 0.12, 4, 0.14), visor);
    face.position.set(0, -0.01, 0.46);
    head.add(face);

    const eyeGeo = new THREE.CircleGeometry(0.088, 36);
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(-0.25, 0.05, 0.525);
    eyeR.position.set(0.25, 0.05, 0.525);
    head.add(eyeL, eyeR);

    const arcGeo = new THREE.TorusGeometry(0.085, 0.02, 10, 24, Math.PI);
    const arcL = new THREE.Mesh(arcGeo, smileMat);
    const arcR = new THREE.Mesh(arcGeo, smileMat);
    arcL.position.set(-0.25, 0.02, 0.525);
    arcR.position.set(0.25, 0.02, 0.525);
    head.add(arcL, arcR);

    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.05), eyeMat);
    mouth.position.set(0, -0.17, 0.525);
    head.add(mouth);
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.018, 10, 28, Math.PI), smileMat);
    smile.rotation.z = Math.PI;
    smile.position.set(0, -0.12, 0.525);
    head.add(smile);

    const earGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.12, 28);
    const earCapGeo = new THREE.CircleGeometry(0.1, 28);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, dark);
      ear.rotation.z = Math.PI / 2;
      ear.position.set(side * 0.69, 0, 0);
      head.add(ear);
      const cap = new THREE.Mesh(earCapGeo, eyeMat);
      cap.rotation.y = (side * Math.PI) / 2;
      cap.position.set(side * 0.752, 0, 0);
      head.add(cap);
    }

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 12), dark);
    antenna.position.y = 0.62;
    head.add(antenna);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), eyeMat);
    tip.position.y = 0.83;
    head.add(tip);

    const armGeo = new THREE.CapsuleGeometry(0.115, 0.42, 6, 18);
    const handGeo = new THREE.SphereGeometry(0.15, 24, 16);
    const makeArm = (side: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.64, -0.62, 0);
      const arm = new THREE.Mesh(armGeo, shell);
      arm.position.y = -0.33;
      const hand = new THREE.Mesh(handGeo, dark);
      hand.position.y = -0.7;
      pivot.add(arm, hand);
      body.add(pivot);
      return pivot;
    };
    const armPos = makeArm(1);
    const armNeg = makeArm(-1);

    // hover base
    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.05, 12, 56), dark);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = -1.72;
    body.add(baseRing);
    const thrust = new THREE.Mesh(
      new THREE.CircleGeometry(0.5, 40),
      new THREE.MeshBasicMaterial({ map: radialTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)'), color: POSES.idle.eye, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }),
    );
    thrust.rotation.x = Math.PI / 2;
    thrust.position.y = -1.8;
    body.add(thrust);
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.0, 40),
      new THREE.MeshBasicMaterial({ map: radialTexture('rgba(0,0,0,0.55)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -2.35;
    scene.add(shadow);

    /* ── effects ── */
    const ringGeo = new THREE.TorusGeometry(0.8, 0.012, 8, 72);
    const rings = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0, depthWrite: false }));
      m.rotation.x = Math.PI / 2;
      m.position.y = 0;
      root.add(m);
      return m;
    });

    const dotGeo = new THREE.SphereGeometry(0.05, 16, 12);
    const dots = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: POSES.idle.eye, transparent: true, opacity: 0 }));
      root.add(m);
      return m;
    });

    const sparkGeo = new THREE.OctahedronGeometry(0.05);
    const sparkles = Array.from({ length: 10 }, (_, i) => {
      const m = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: i % 2 ? 0xff7900 : 0x25c78a, transparent: true, opacity: 0, depthWrite: false }));
      root.add(m);
      return m;
    });

    const zTex = letterTexture('Z', '#929DB0');
    const zzz = [0, 1, 2].map(() => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, opacity: 0, depthWrite: false }));
      root.add(s);
      return s;
    });

    /* ── animation state ── */
    const cur: Pose = { ...POSES[stateRef.current] };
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

    const resize = () => {
      const w = Math.max(1, wrap.clientWidth);
      const h = Math.max(1, wrap.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // keep the robot fully in frame for wide containers
      camera.fov = w / h < 0.9 ? 30 + (0.9 - w / h) * 26 : 30;
      camera.updateProjectionMatrix();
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

    const io = new IntersectionObserver((entries) => {
      const on = entries[entries.length - 1]?.isIntersecting ?? true;
      if (on && !visible) clock.getDelta();
      visible = on && !document.hidden;
    }, { threshold: 0.05 });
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
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      const t = clock.elapsedTime;
      const target = POSES[stateRef.current];
      const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 6);

      for (const key of POSE_KEYS) {
        if (key === 'eye') continue;
        cur[key] += (target[key] - cur[key]) * k;
      }
      targetColor.setHex(target.eye);
      eyeMat.color.lerp(targetColor, k);
      smileMat.color.copy(eyeMat.color);
      chestMat.color.copy(eyeMat.color);
      (thrust.material as THREE.MeshBasicMaterial).color.copy(eyeMat.color);
      glowLight.color.copy(eyeMat.color);
      glowLight.intensity = 1.2 + cur.glow * 2.2;

      const motion = reducedMotion ? 0 : 1;
      const bob = cur.hop > 0.5 ? Math.abs(Math.sin(t * 5.2)) * cur.bobAmp : Math.sin(t * cur.bobFreq * 2.2) * cur.bobAmp;
      root.position.y = bob * motion;
      root.rotation.x = cur.lean;
      root.rotation.y = userYaw + Math.sin(t * 0.45) * 0.14 * motion;

      head.rotation.z = cur.headTilt + Math.sin(t * 0.8) * 0.02 * motion;
      head.rotation.x = cur.headPitch - pointerY * 0.16 + Math.sin(t * 0.6) * 0.015 * motion;
      head.rotation.y = Math.sin(t * cur.headYawFreq * 2.2) * cur.headYawAmp * motion + pointerX * 0.3;

      armPos.rotation.z = cur.armR + Math.sin(t * 3.1) * cur.armWave * motion;
      armNeg.rotation.z = -cur.armL - Math.sin(t * 3.1 + 1.2) * cur.armWave * motion;

      // blink
      if (t > blinkAt) {
        blinkUntil = t + 0.13;
        blinkAt = t + 2.4 + Math.random() * 3.2;
      }
      const blinking = t < blinkUntil && cur.eyeOpen > 0.3;
      const open = blinking ? 0.1 : cur.eyeOpen;
      const happy = cur.smile > 0.5;
      eyeL.visible = eyeR.visible = !happy;
      arcL.visible = arcR.visible = happy;
      eyeL.scale.set(1, 1.25 * open, 1);
      eyeR.scale.set(1, 1.25 * open, 1);
      smileMat.opacity = cur.smile;

      // mouth: a bar that opens and closes while speaking, a smile otherwise
      const talk = cur.mouth > 0.05 ? 0.45 + Math.abs(Math.sin(t * 13)) * 1.5 + Math.sin(t * 7.3) * 0.35 : 0;
      mouth.visible = cur.mouth > 0.05 && !happy;
      mouth.scale.set(1 + (cur.mouth > 0.05 ? Math.sin(t * 9) * 0.12 : 0), Math.max(0.2, talk) * cur.mouth, 1);
      smile.visible = happy;

      const pulse = 0.5 + 0.5 * Math.sin(t * cur.antennaFreq * 2);
      tip.scale.setScalar(1 + pulse * 0.3 * motion);
      chest.scale.setScalar(0.9 + cur.glow * 0.25 + pulse * 0.05);
      chestMat.opacity = 0.35 + cur.glow * 0.65;
      (thrust.material as THREE.MeshBasicMaterial).opacity = 0.35 + cur.glow * 0.5;
      shadow.scale.setScalar(1 - bob * 0.6);
      shadow.material.opacity = 0.75 - bob * 0.5;

      // listening: sound rings
      rings.forEach((ring, i) => {
        const phase = (t * 0.85 + i / 3) % 1;
        const on = cur.rings;
        ring.visible = on > 0.02;
        ring.scale.setScalar(0.95 + phase * 1.5);
        ring.position.y = 0.02;
        (ring.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.75 * on;
        (ring.material as THREE.MeshBasicMaterial).color.copy(eyeMat.color);
      });

      // thinking: orbiting dots
      dots.forEach((dot, i) => {
        const a = t * 3.2 + (i * Math.PI * 2) / 3;
        dot.visible = cur.dots > 0.02;
        dot.position.set(Math.cos(a) * 0.34, 1.02 + Math.sin(t * 2 + i) * 0.04, Math.sin(a) * 0.34);
        dot.scale.setScalar(cur.dots);
        (dot.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.65 * cur.dots;
        (dot.material as THREE.MeshBasicMaterial).color.copy(eyeMat.color);
      });

      // happy: sparkles rising around the robot
      sparkles.forEach((s, i) => {
        const phase = (t * 0.6 + i * 0.137) % 1;
        const angle = i * 0.63 * Math.PI * 2;
        s.visible = cur.sparkles > 0.02;
        s.position.set(Math.cos(angle) * (0.95 + (i % 3) * 0.18), -1.5 + phase * 3.1, Math.sin(angle) * 0.8);
        s.rotation.y = t * 3 + i;
        s.rotation.x = t * 2 + i;
        s.scale.setScalar((0.6 + (i % 4) * 0.25) * cur.sparkles);
        (s.material as THREE.MeshBasicMaterial).opacity = Math.sin(phase * Math.PI) * 0.95 * cur.sparkles;
      });

      // sleeping: Zzz
      zzz.forEach((z, i) => {
        const phase = (t * 0.28 + i / 3) % 1;
        z.visible = cur.zzz > 0.02;
        z.position.set(0.55 + phase * 0.75, 0.75 + phase * 1.05, 0.2);
        const sc = 0.2 + phase * 0.34;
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
        mesh.geometry?.dispose?.();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) {
          const map = (m as THREE.MeshBasicMaterial).map;
          map?.dispose();
          m.dispose();
        }
      });
      zTex.dispose();
      renderer.dispose();
    };
  }, [interactive]);

  if (failed) {
    return (
      <img
        src={fallbackSrc}
        alt={label}
        width={size}
        height={size}
        className={className}
        style={{ width: size, height: size, objectFit: 'contain' }}
      />
    );
  }

  return (
    <div
      ref={wrapRef}
      role="img"
      aria-label={label}
      onClick={onClick}
      className={className}
      style={{ width: size, height: size, touchAction: interactive ? 'pan-y' : undefined, cursor: onClick ? 'pointer' : interactive ? 'grab' : undefined }}
    >
      <canvas ref={canvasRef} aria-hidden className="block h-full w-full" />
    </div>
  );
}

export default Robot3D;
