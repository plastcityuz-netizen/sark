'use client';

/**
 * Lazy entry point for the 3D robot. The WebGL bundle is only fetched once a
 * component that shows the robot is mounted — after the browser has gone idle,
 * or right after the first paint when the robot is the page's main content
 * (`eager`) — and never on the server, so it never competes with the page's own
 * hydration. Until the robot is ready a still image of it stands in the same
 * place, so the layout never shifts and the assistant is visible at once.
 */
import { useEffect, useState, type ComponentType } from 'react';
import type { Robot3DProps } from './robot-3d';
import { RobotPoster } from './robot-poster';

export interface LazyRobotProps extends Robot3DProps {
  /** Fetch the robot as soon as the page has painted instead of waiting for the browser to go idle. */
  eager?: boolean;
}

function RobotPlaceholder({ size = 220, fill, className, label = 'AI CFO yordamchi', fallbackSrc = '/ai-robot.png', anchor }: Robot3DProps) {
  const box = fill ? { width: '100%', height: '100%' } : { width: size, height: size };
  return (
    <div role="img" aria-label={label} className={`relative overflow-hidden ${className ?? ''}`} style={box}>
      <RobotPoster src={fallbackSrc} alt={label} anchor={anchor} animated />
    </div>
  );
}

type RobotModule = typeof import('./robot-3d');
let robotModule: Promise<RobotModule> | null = null;

/** The chunk is fetched once per page load, however many robots are mounted. */
function loadRobot(): Promise<RobotModule> {
  robotModule ??= import('./robot-3d');
  return robotModule;
}

/** Starts fetching the robot chunk ahead of time (e.g. while hovering the AI CFO link). */
export function preloadRobot(): void {
  if (typeof window !== 'undefined') void loadRobot().catch(() => undefined);
}

/** Idle period to wait for before loading the robot; it is shown after at most this long. */
const IDLE_TIMEOUT_MS = 1500;

function DeferredRobot({ eager, ...props }: LazyRobotProps) {
  const [Robot, setRobot] = useState<ComponentType<Robot3DProps> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const show = () => void loadRobot().then((m) => !cancelled && setRobot(() => m.Robot3D));
    if (eager) {
      // after the first paint, so the page itself is interactive before WebGL starts
      const raf = window.requestAnimationFrame(() => {
        const timer = window.setTimeout(show, 0);
        cleanup = () => window.clearTimeout(timer);
      });
      let cleanup: (() => void) | undefined;
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(raf);
        cleanup?.();
      };
    }
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(show, 200);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    const handle = window.requestIdleCallback(show, { timeout: IDLE_TIMEOUT_MS });
    return () => {
      cancelled = true;
      window.cancelIdleCallback(handle);
    };
  }, [eager]);

  if (!Robot) return <RobotPlaceholder {...props} />;
  return <Robot {...props} />;
}

export const Robot3D = DeferredRobot;

export type { Robot3DProps } from './robot-3d';
export type { RobotState, RobotAnchor, RobotPresent } from './robot-state';
export { ROBOT_STATES, ROBOT_STATE_LABELS, ROBOT_STATE_COLORS, robotMood } from './robot-state';
