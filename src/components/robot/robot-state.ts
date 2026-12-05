/**
 * The eight states of the 3D assistant. Kept free of three.js imports so the
 * chat, the voice assistant and the dashboard can share the vocabulary without
 * pulling the WebGL bundle into the main chunk.
 */
export type RobotState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'happy'
  | 'error'
  | 'warning'
  | 'sleeping';

export const ROBOT_STATES: RobotState[] = [
  'idle',
  'listening',
  'thinking',
  'speaking',
  'happy',
  'error',
  'warning',
  'sleeping',
];

export const ROBOT_STATE_LABELS: Record<RobotState, string> = {
  idle: 'Kutish',
  listening: 'Eshitish',
  thinking: 'O‘ylash',
  speaking: 'Gapirish',
  happy: 'Xursand',
  error: 'Xato',
  warning: 'Ogohlantirish',
  sleeping: 'Uyqu',
};

/** CSS colour of each state (matches the palette and the 3D materials). */
export const ROBOT_STATE_COLORS: Record<RobotState, string> = {
  idle: '#A855F7',
  listening: '#22D3EE',
  thinking: '#A78BFA',
  speaking: '#F472B6',
  happy: '#34D399',
  error: '#F87171',
  warning: '#FBBF24',
  sleeping: '#8A96AB',
};

/**
 * Where the robot stands on its stage: `x` / `y` run from −1 to 1 (0 is the
 * centre, −1 is the left / top edge) and `zoom` 1 fills the stage height.
 */
export interface RobotAnchor {
  x: number;
  y: number;
  zoom: number;
}

/** The statistics panel sits to the right of / below the robot: it gestures towards it. */
export type RobotPresent = 'right' | 'down';

export interface RobotMoodInput {
  loading?: boolean;
  listening?: boolean;
  speaking?: boolean;
  error?: string | null;
  /** Set after a successful answer to celebrate briefly. */
  celebrate?: boolean;
  /** The answer has caveats: missing data or a fallback note. */
  warning?: boolean;
  /** The assistant has nothing to do (panel closed, no messages). */
  asleep?: boolean;
}

/** Maps the chat / voice state onto one of the eight robot states. */
export function robotMood(input: RobotMoodInput): RobotState {
  if (input.error) return 'error';
  if (input.listening) return 'listening';
  if (input.loading) return 'thinking';
  if (input.speaking) return 'speaking';
  if (input.celebrate) return 'happy';
  if (input.warning) return 'warning';
  if (input.asleep) return 'sleeping';
  return 'idle';
}
