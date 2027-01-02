/** Escape for use inside single-quoted POSIX shell segments. */
export function escapeShellSingleQuotes(s: string): string {
  return s.replace(/'/g, "'\\''");
}

/** Goes to a folder in a terminal. cmd.exe on Windows has its own quotes, and only changes the drive with /d. */
export function cdCommand(dir: string, local: boolean): string {
  return local && window.serverOperator?.platform === 'win32' ? `cd /d "${dir.replace(/"/g, '')}"` : `cd '${escapeShellSingleQuotes(dir)}'`;
}
