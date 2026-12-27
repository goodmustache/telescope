// The globals of Bun and Node that the tools use, declared here because the package has no types of
// either (ARCH-001).
interface ImportMeta {
  readonly dir: string;
  readonly dirname: string;
  readonly main: boolean;
}

type Env = Record<string, string | undefined>;

interface Output {
  toString(): string;
}

interface Stream {
  getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> };
}

interface Child {
  readonly exited: Promise<number>;
  readonly signalCode: string | null;
  readonly stdout: Stream;
  readonly stderr: Stream;
  kill(signal?: string): void;
}

interface SpawnOptions {
  cwd?: string;
  env: Env;
  stdin?: Uint8Array | "ignore" | "inherit" | "pipe";
  stdout?: "ignore" | "inherit" | "pipe";
  stderr?: "ignore" | "inherit" | "pipe";
}

declare const Bun: {
  readonly argv: string[];
  readonly env: Env;
  readonly stdin: { text(): Promise<string> };
  readonly Glob: new (pattern: string) => {
    scanSync(options: { cwd: string; dot?: boolean }): Iterable<string>;
  };
  file(path: string): { text(): Promise<string> };
  spawn(cmd: string[], options: SpawnOptions): Child;
  spawnSync(
    cmd: string[],
    options: SpawnOptions,
  ): { exitCode: number; stdout: Output; stderr: Output };
};

declare const process: {
  readonly env: Env;
  readonly execPath: string;
  exit(status?: number): never;
  on(signal: string, listener: () => void): void;
};

declare const console: {
  log(line: unknown): void;
  error(line: unknown): void;
};

declare const performance: { now(): number };

declare const TextEncoder: new () => { encode(text: string): Uint8Array };

declare const Response: new (body: Stream) => { text(): Promise<string> };
