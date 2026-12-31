export const FPS = 60;
/** The music: one beat of "Home", and the downbeat on which the window appears. */
export const BEAT = 0.8554;
export const T0 = 4.6;
export const beat = (n: number) => T0 + n * BEAT;

export const CUT = {
  picker: T0,
  compare: beat(7), // 10.59
  agents: beat(16), // 18.29
  code: beat(20), // 21.71
  usage: beat(25), // 25.99
  mcp: beat(27.5), // 28.12
  phone: beat(29), // 29.41
  leave: beat(35.2), // 34.71
  moon: beat(36), // 35.39
};
export const END = 40.5;
