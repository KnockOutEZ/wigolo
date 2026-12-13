export function browserSkipReason(error: unknown): string {
  if (!(error instanceof Error)) throw error;
  if (error.message.includes("Executable doesn't exist")) {
    return 'Headless browser engine is not installed';
  }
  const { code, syscall } = error as NodeJS.ErrnoException;
  const permission = code ?? /(?:listen|connect) (EPERM|EACCES)\b/.exec(error.message)?.[1];
  if ((permission === 'EPERM' || permission === 'EACCES') &&
      (!syscall || syscall === 'listen' || syscall === 'connect')) {
    return `Cannot use the local browser server (${permission})`;
  }
  throw error;
}
