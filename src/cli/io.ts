export interface CliIo {
  stdout(line: string): void;
  stderr(line: string): void;
}

export function createProcessIo(): CliIo {
  return {
    stdout(line: string): void {
      process.stdout.write(`${line}\n`);
    },
    stderr(line: string): void {
      process.stderr.write(`${line}\n`);
    },
  };
}
