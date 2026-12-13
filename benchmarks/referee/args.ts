export interface Args {
  set?: string;
  build?: string;
  run?: string;
}

/**
 * Every argument must be `--<name> <value>` for a name the command takes. Anything else (an unknown or
 * repeated flag, a stray argument, a value flag with no operand) is an error, so a typo cannot start a run on defaults.
 */
export function parseFlags<N extends string>(argv: string[], names: readonly N[]): Partial<Record<N, string>> {
  const out: Partial<Record<N, string>> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const name = flag.slice(2) as N;
    if (!flag.startsWith('--') || !names.includes(name)) {
      throw new Error(flag.startsWith('-') ? `unknown flag "${flag}"` : `unexpected argument "${flag}"`);
    }
    if (out[name] !== undefined) throw new Error(`${flag} given twice`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    out[name] = value;
  }
  return out;
}

export function parseArgs(argv: string[], names: readonly (keyof Args)[] = ['set', 'build', 'run']): Args {
  return parseFlags(argv, names);
}
