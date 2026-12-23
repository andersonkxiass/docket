import { spawn } from "node:child_process";

/** The tether --json shape docket was written against. */
export const TETHER_SCHEMA = 1;

export interface Person {
  handle: string;
  roles: string[];
  accounts?: Record<string, string>;
}

export interface TetherRule {
  id: string;
  title: string;
  owner: string;
  status: string;
  scope: string[];
  /** Relative to the context root. */
  file: string;
  /** Present when the context repo has a team file. */
  owners?: Person[];
}

export interface RulesReport {
  root: string;
  rules: TetherRule[];
}

export interface CheckItem {
  rule: string;
  title: string;
  repo: string;
  outcome: string;
  detail: string;
}

export interface CheckReport {
  provenance?: { context?: { commit?: string }; repos?: Record<string, { commit?: string }> };
  items: CheckItem[];
}

export interface LintReport {
  issues: Array<{ severity: string; file: string; message: string }>;
}

export class TetherError extends Error {}

/** Talks to tether only through its CLI and --json output. */
export class Tether {
  readonly command: string[];
  readonly cwd: string;
  readonly baseArgs: string[];

  constructor(options: { command?: string; cwd: string; config?: string; repoPaths?: string[] }) {
    this.command = (options.command ?? "tether").split(" ").filter(Boolean);
    this.cwd = options.cwd;
    this.baseArgs = [
      ...(options.config ? ["--config", options.config] : []),
      ...(options.repoPaths ?? []).flatMap((p) => ["--repo-path", p]),
    ];
  }

  async rules(): Promise<RulesReport> {
    return (await this.json(["rules"], [0])) as unknown as RulesReport;
  }

  /** Exit 1 (violation) and 3 (a verifier could not run) are answers, not failures. */
  async check(): Promise<CheckReport> {
    return (await this.json(["check"], [0, 1, 3])) as unknown as CheckReport;
  }

  /** Exit 1 means lint found errors (an overdue review is one): still an answer. */
  async lint(): Promise<LintReport> {
    return (await this.json(["lint"], [0, 1])) as unknown as LintReport;
  }

  private async json(args: string[], okCodes: number[]): Promise<Record<string, unknown>> {
    const [bin, ...pre] = this.command;
    const { code, stdout, stderr } = await run(bin!, [...pre, ...args, ...this.baseArgs, "--json"], this.cwd);
    if (code === null || !okCodes.includes(code)) {
      throw new TetherError(`tether ${args[0]} exited ${code}: ${stderr.trim() || stdout.trim()}`);
    }
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(stdout);
    } catch {
      throw new TetherError(`tether ${args[0]} did not print JSON: ${stdout.slice(0, 200)}`);
    }
    if (data.schemaVersion !== TETHER_SCHEMA) {
      throw new TetherError(`tether speaks schemaVersion ${String(data.schemaVersion)}; docket needs ${TETHER_SCHEMA}`);
    }
    return data;
  }
}

export function run(
  bin: string,
  args: string[],
  cwd: string,
  input?: string,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { cwd, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout!.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr!.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) => reject(new Error(`cannot run ${bin}: ${error.message}`)));
    child.on("close", (code) => resolvePromise({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }));
    if (input !== undefined) child.stdin!.end(input);
  });
}
