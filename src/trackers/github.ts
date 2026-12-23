import { LABEL, NEEDS_OWNER, keyOf, withManaged, type DesiredTicket, type Ticket } from "../core.ts";
import { run } from "../tether.ts";
import type { Tracker } from "./tracker.ts";

export type Runner = (args: string[], input?: string) => Promise<{ code: number | null; stdout: string; stderr: string }>;

/** GitHub Issues through the `gh` CLI, so auth is whatever `gh auth` (or GH_TOKEN in CI) provides. */
export class GitHubTracker implements Tracker {
  readonly name = "github";
  private labelsReady = false;

  readonly repo: string;
  private readonly gh: Runner;

  constructor(repo: string, gh: Runner = (args, input) => run("gh", args, process.cwd(), input)) {
    this.repo = repo;
    this.gh = gh;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`--target for github is owner/repo, got "${repo}"`);
  }

  async list(): Promise<Ticket[]> {
    const out = await this.call(["issue", "list", "-R", this.repo, "--label", LABEL, "--state", "all", "--limit", "1000", "--json", "number,title,body,state,assignees,url"]);
    const issues = JSON.parse(out) as Array<{ number: number; title: string; body: string; state: string; assignees: Array<{ login: string }>; url: string }>;
    const tickets: Ticket[] = [];
    for (const i of issues) {
      const key = keyOf(i.body ?? "");
      if (!key) continue;
      tickets.push({ id: String(i.number), key, title: i.title, body: i.body, open: i.state === "OPEN", assignees: i.assignees.map((a) => a.login), url: i.url });
    }
    return tickets;
  }

  async create(ticket: DesiredTicket): Promise<{ id: string; url?: string }> {
    await this.ensureLabels();
    const args = ["issue", "create", "-R", this.repo, "--title", ticket.title, "--body-file", "-"];
    for (const label of ticket.labels) args.push("--label", label);
    for (const a of ticket.assignees) args.push("--assignee", a);
    const url = (await this.call(args, withManaged("", ticket.key, ticket.body))).trim();
    const id = /\/issues\/(\d+)/.exec(url)?.[1];
    if (!id) throw new Error(`gh issue create printed no issue URL: ${url}`);
    return { id, url };
  }

  async update(id: string, body: string, addAssignees: string[]): Promise<void> {
    const args = ["issue", "edit", id, "-R", this.repo, "--body-file", "-"];
    for (const a of addAssignees) args.push("--add-assignee", a);
    await this.call(args, body);
  }

  async reopen(id: string, body: string, comment: string): Promise<void> {
    await this.call(["issue", "reopen", id, "-R", this.repo, "--comment", comment]);
    await this.call(["issue", "edit", id, "-R", this.repo, "--body-file", "-"], body);
  }

  async close(id: string, comment: string): Promise<void> {
    await this.call(["issue", "close", id, "-R", this.repo, "--comment", comment]);
  }

  private async ensureLabels(): Promise<void> {
    if (this.labelsReady) return;
    await this.call(["label", "create", LABEL, "-R", this.repo, "--force", "--color", "5319e7", "--description", "Opened and closed by docket from tether findings"]);
    await this.call(["label", "create", NEEDS_OWNER, "-R", this.repo, "--force", "--color", "d93f0b", "--description", "No assignee: add the owner's account to the team file"]);
    this.labelsReady = true;
  }

  private async call(args: string[], input?: string): Promise<string> {
    const { code, stdout, stderr } = await this.gh(args, input);
    if (code !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} exited ${code}: ${stderr.trim() || stdout.trim()}`);
    return stdout;
  }
}
