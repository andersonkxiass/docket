#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { desiredState, judged, plan, type Action, type Judged } from "./core.ts";
import { Tether } from "./tether.ts";
import { GitHubTracker } from "./trackers/github.ts";
import { apply, type Tracker } from "./trackers/tracker.ts";

const VERSION = "0.1.0";
const EXIT = { ok: 0, usage: 2, error: 3 } as const;

const HELP = `docket ${VERSION}: keep issue-tracker tickets in step with tether findings

Usage: docket <plan|apply> --tracker github --target <owner/repo> [options]

  plan     show what would change in the tracker (reads it, writes nothing)
  apply    make those changes

One ticket per failing rule and repo, and per rule whose review is overdue. Assignees come from
the rule's owner through the context repo's team file (accounts.<tracker>). A ticket closes when
its rule passes again; a rule that could not run leaves its ticket alone.

Options:
  --tracker <name>       github (more trackers implement src/trackers/tracker.ts)
  --target <where>       github: owner/repo that holds the tickets
  --config <file>        tether.config.yaml (default: found from the current folder up)
  --repo-path <n=dir>    passed to tether (repeatable)
  --tether <command>     how to run tether (default: $TETHER or "tether")
  --context <name>       names this context in ticket keys (default: the context folder's name)
  --json                 machine-readable output
  -h, --help             show this help
  -v, --version          show the version
`;

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        tracker: { type: "string" },
        target: { type: "string" },
        config: { type: "string" },
        "repo-path": { type: "string", multiple: true },
        tether: { type: "string" },
        context: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    console.error(`docket: ${(error as Error).message}`);
    return EXIT.usage;
  }
  const { values, positionals } = parsed;
  const command = positionals[0];
  if (values.version) {
    console.log(VERSION);
    return EXIT.ok;
  }
  if (values.help || !command) {
    process.stdout.write(HELP);
    return values.help ? EXIT.ok : EXIT.usage;
  }
  if (command !== "plan" && command !== "apply") {
    console.error(`docket: unknown command "${command}"`);
    return EXIT.usage;
  }
  if (!values.tracker || !values.target) {
    console.error("docket: --tracker and --target are required");
    return EXIT.usage;
  }

  try {
    const tracker = makeTracker(values.tracker, values.target);
    const tether = new Tether({ command: values.tether ?? process.env.TETHER, cwd: process.cwd(), config: values.config, repoPaths: values["repo-path"] });
    const [rules, check, lint] = await Promise.all([tether.rules(), tether.check(), tether.lint()]);
    const context = values.context ?? basename(rules.root);
    const { desired, settled } = desiredState({ context, tracker: tracker.name, rules, check, lint });
    const actions = plan(context, desired, settled, await tracker.list());
    const verdicts = judged(check);

    if (command === "plan") {
      if (values.json) console.log(JSON.stringify({ context, tracker: tracker.name, target: values.target, actions, judged: verdicts }, null, 2));
      else console.log(`${describe(context, values.target, actions)}\n\n${describeJudged(verdicts)}`);
      return EXIT.ok;
    }
    const results = await apply(tracker, actions);
    const failed = results.filter((r) => r.error);
    if (values.json) console.log(JSON.stringify({ context, tracker: tracker.name, target: values.target, results, judged: verdicts }, null, 2));
    else {
      for (const r of results) console.log(`${r.error ? "FAIL" : "done"} ${line(r.action)}${r.url ? `  ${r.url}` : ""}${r.error ? `\n     ${r.error}` : ""}`);
      if (results.length === 0) console.log("nothing to change");
      console.log(`\n${describeJudged(verdicts)}`);
    }
    return failed.length ? EXIT.error : EXIT.ok;
  } catch (error) {
    console.error(`docket: ${(error as Error).message}`);
    return EXIT.error;
  }
}

function makeTracker(name: string, target: string): Tracker {
  if (name === "github") return new GitHubTracker(target);
  throw new Error(`unknown tracker "${name}" (known: github)`);
}

function line(a: Action): string {
  if (a.kind === "create") {
    const who = a.ticket.assignees.length ? a.ticket.assignees.join(", ") : "no assignee (needs-owner)";
    return `create  ${a.ticket.title}  → ${who}`;
  }
  const extra = a.kind === "update" && a.addAssignees.length ? `  + ${a.addAssignees.join(", ")}` : "";
  return `${a.kind.padEnd(7)} #${a.id} ${a.key}${extra}`;
}

function describe(context: string, target: string, actions: Action[]): string {
  if (actions.length === 0) return `${context} → ${target}: nothing to change`;
  return [`${context} → ${target}: ${actions.length} change(s)`, ...actions.map((a) => `  ${line(a)}`)].join("\n");
}

function describeJudged(j: Judged): string {
  const counts = [
    `${j.passed} passed`,
    ...(j.vacuous ? [`${j.vacuous} had nothing to check`] : []),
    `${j.failed} failed`,
    ...(j.manual ? [`${j.manual} need(s) a person`] : []),
    `${j.notJudged.length} not judged`,
  ];
  return [`rules: ${counts.join(", ")}`, ...j.notJudged.map((n) => `  not judged  ${n.rule} (${n.repo}) ${n.outcome}: ${n.reason}`)].join("\n");
}

const entry = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (entry) process.exitCode = await main(process.argv.slice(2));
