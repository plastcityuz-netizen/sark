'use client';

/**
 * Lazy entry point for the 3D robot. The WebGL bundle is only fetched when a
 * component that shows the robot is mounted, and never on the server.
 */
import dynamic from 'next/dynamic';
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

export const Robot3D = dynamic(() => import('./robot-3d').then((m) => m.Robot3D), {
  ssr: false,
  loading: () => <RobotPlaceholder />,
});

export type { Robot3DProps };
export type { RobotState } from './robot-state';
export { ROBOT_STATES, ROBOT_STATE_LABELS, ROBOT_STATE_COLORS, robotMood } from './robot-state';
