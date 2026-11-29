export interface Args {
  set?: string;
  build?: string;
  run?: string;
}

/** A value flag with no operand (end of argv, or another flag next) is an error, not a silent default. */
export function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (const name of ['set', 'build', 'run'] as const) {
    const i = argv.indexOf(`--${name}`);
    if (i === -1) continue;
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
    out[name] = value;
  }
  return out;
}
