export interface PlayerColour {
  fill: string;
  ink: string;
}

/** Ten distinct, saturated colours that read well over photos, each with a legible text colour. */
export const PALETTE: readonly PlayerColour[] = [
  { fill: '#e11d5f', ink: '#ffffff' },
  { fill: '#0b7fe0', ink: '#ffffff' },
  { fill: '#f59e0b', ink: '#2b1a00' },
  { fill: '#7c4dff', ink: '#ffffff' },
  { fill: '#0b8a5f', ink: '#ffffff' },
  { fill: '#ff6b2c', ink: '#2b1000' },
  { fill: '#00a3b4', ink: '#ffffff' },
  { fill: '#c026d3', ink: '#ffffff' },
  { fill: '#84cc16', ink: '#1a2600' },
  { fill: '#475569', ink: '#ffffff' },
];

/** First palette colour not in `used`; cycles when all ten are taken. */
export function pickColour(used: readonly string[]): PlayerColour {
  const free = PALETTE.find((c) => !used.includes(c.fill));
  return free ?? PALETTE[used.length % PALETTE.length]!;
}
