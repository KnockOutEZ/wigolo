export function browserSkipReason(error: unknown): string {
  if (!(error instanceof Error)) throw error;
  if (error.message.includes("Executable doesn't exist")) {
    return 'Headless browser engine is not installed';
  }
  const { code, syscall } = error as NodeJS.ErrnoException;
  const match = /\b(spawn(?: .*?)?|listen|connect) (EPERM|EACCES)\b/.exec(error.message);
  const permission = code ?? match?.[2];
  if (permission !== 'EPERM' && permission !== 'EACCES') throw error;
  const operation = syscall ?? match?.[1];
  if (operation === 'spawn' || operation?.startsWith('spawn ')) {
    return `Cannot launch the headless browser engine (${permission})`;
  }
  if (!operation || operation === 'listen' || operation === 'connect') {
    return `Cannot use the local browser server (${permission})`;
  }
  throw error;
}
