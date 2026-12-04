'use client';

/**
 * Lazy entry point for the 3D robot. The WebGL bundle is only fetched once a
 * component that shows the robot is mounted and the browser has gone idle, and
 * never on the server — so it never competes with the page's own hydration.
 * Until the robot is ready a same-size placeholder keeps the layout stable.
 */
import { useEffect, useState, type ComponentType } from 'react';
import type { Robot3DProps } from './robot-3d';

function RobotPlaceholder({ size = 220 }: { size?: number }) {
  return (
    <div
      aria-hidden
      className="flex items-center justify-center rounded-full bg-surface-2/60"
      style={{ width: size, height: size }}
    >
      <span className="h-1/2 w-1/2 animate-pulse rounded-full bg-brand/20" />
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

/** Idle period to wait for before loading the robot; it is shown after at most this long. */
const IDLE_TIMEOUT_MS = 1500;

function DeferredRobot(props: Robot3DProps) {
  const [Robot, setRobot] = useState<ComponentType<Robot3DProps> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const show = () => void loadRobot().then((m) => !cancelled && setRobot(() => m.Robot3D));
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
  }, []);

  if (!Robot) return <RobotPlaceholder size={props.size} />;
  return <Robot {...props} />;
}

export const Robot3D = DeferredRobot;

export type { Robot3DProps };
export type { RobotState } from './robot-state';
export { ROBOT_STATES, ROBOT_STATE_LABELS, ROBOT_STATE_COLORS, robotMood } from './robot-state';
