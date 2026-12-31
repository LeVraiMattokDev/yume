export const FPS = 60;
/** "Serene View" runs at 118 bpm. Beat 0 is the entry of the drums, beat 56 its last chord. */
export const BEAT = 60 / 118;
export const DROP = 5;
export const beat = (n: number) => DROP + n * BEAT;
export const HIT = beat(56);
export const END = 39.6;

/** First beat of every shot. */
export const SHOT = { pick: beat(0), compare: beat(10), results: beat(16), agents: beat(24), code: beat(29), page: beat(33.5), usage: beat(37), mcp: beat(41.5), phone: beat(46), leave: beat(54) };
