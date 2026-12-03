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
  idle: '#36C8D9',
  listening: '#36C8D9',
  thinking: '#8175F5',
  speaking: '#FF7900',
  happy: '#25C78A',
  error: '#F0524F',
  warning: '#F5B83D',
  sleeping: '#6F7B90',
};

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
