'use client';

/**
 * The still image of the robot, placed exactly where the 3D robot stands.
 *
 * It is shown the instant a stage is mounted — before the WebGL chunk has
 * loaded — and stays as the fallback when WebGL is not available, so the
 * assistant is never an empty box.
 */
import type { RobotAnchor } from './robot-state';

export interface RobotPosterProps {
  src: string;
  alt: string;
  anchor?: RobotAnchor;
  /** Slides to the anchor instead of jumping. */
  animated?: boolean;
}

export function RobotPoster({ src, alt, anchor, animated = false }: RobotPosterProps) {
  const x = anchor?.x ?? 0;
  const y = anchor?.y ?? 0;
  const zoom = anchor?.zoom ?? 1;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        draggable={false}
        className={`absolute top-1/2 left-1/2 h-full max-w-none select-none object-contain ${animated ? 'transition-transform duration-700 ease-out' : ''}`}
        style={{ aspectRatio: '1 / 1', transform: `translate(-50%, -50%) translate(${x * 50}%, ${y * 50}%) scale(${zoom})` }}
      />
    </div>
  );
}
