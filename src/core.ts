import type { CheckReport, LintReport, RulesReport, TetherRule } from "./tether.ts";

/** A ticket docket wants open, built from tether findings. Tracker-neutral. */
export interface DesiredTicket {
  /** Stable identity across runs: `<context>:<rule>:<repo>` or `<context>:<rule>:review`. */
  key: string;
  title: string;
  /** The managed part of the body; docket never touches text outside its markers. */
  body: string;
  /** Tracker accounts of the people the rule's owner resolves to. */
  assignees: string[];
  labels: string[];
}

/** A ticket as the tracker reports it, already filtered to the ones docket made. */
export interface Ticket {
  id: string;
  key: string;
  title: string;
  body: string;
  open: boolean;
  assignees: string[];
  url?: string;
}

export type Action =
  | { kind: "create"; ticket: DesiredTicket }
  | { kind: "update"; id: string; key: string; body: string; addAssignees: string[]; url?: string }
  | { kind: "reopen"; id: string; key: string; body: string; comment: string; url?: string }
  | { kind: "close"; id: string; key: string; comment: string; url?: string };

export const LABEL = "docket";
export const NEEDS_OWNER = "needs-owner";

const BEGIN = (key: string) => `<!-- docket:begin key=${key} -->`;
const END = "<!-- docket:end -->";
const KEY = /<!-- docket:begin key=(\S+) -->/;

export function keyOf(body: string): string | undefined {
  return KEY.exec(body)?.[1];
}

/** The body with the managed section set to `managed`; text outside the markers is kept. */
export function withManaged(body: string, key: string, managed: string): string {
  const section = `${BEGIN(key)}\n${managed.trim()}\n${END}`;
  const start = body.indexOf(BEGIN(key));
  const end = body.indexOf(END, start);
  if (start === -1 || end === -1) return body.trim() ? `${section}\n\n${body.trim()}\n` : `${section}\n`;
  return body.slice(0, start) + section + body.slice(end + END.length);
}

export function managedOf(body: string, key: string): string | undefined {
  const start = body.indexOf(BEGIN(key));
  const end = body.indexOf(END, start);
  if (start === -1 || end === -1) return undefined;
  return body.slice(start + BEGIN(key).length, end).trim();
}

export interface Inputs {
  /** Names this context repo in every key, so two contexts can share a tracker. */
  context: string;
  /** Tracker name, used to pick `accounts.<tracker>` from the team file. */
  tracker: string;
  rules: RulesReport;
  check: CheckReport;
  lint: LintReport;
}

/**
 * What docket wants, and what it knows passes. `settled` holds the keys that this run proved
 * clean (the rule ran and passed, or is no longer overdue, or no longer exists); only those may
 * close a ticket. A rule that was skipped or unavailable proves nothing, so its ticket is left alone.
 */
export function desiredState(inputs: Inputs): { desired: DesiredTicket[]; settled: Set<string> } {
  const { context, tracker, rules, check, lint } = inputs;
  const byId = new Map(rules.rules.map((r) => [r.id, r]));
  const desired: DesiredTicket[] = [];
  const settled = new Set<string>();
  const contextCommit = check.provenance?.context?.commit?.slice(0, 12);

  for (const item of check.items) {
    const key = `${context}:${item.rule}:${item.repo}`;
    if (item.outcome === "pass" || item.outcome === "vacuous") settled.add(key);
    if (item.outcome !== "violation") continue;
    const rule = byId.get(item.rule);
    const repoCommit = check.provenance?.repos?.[item.repo]?.commit?.slice(0, 12);
    desired.push(
      ticket(key, `[${item.rule}] ${item.title} (${item.repo})`, rule, tracker, [
        `**${item.rule}** fails in \`${item.repo}\`${repoCommit ? ` at \`${repoCommit}\`` : ""}.`,
        "",
        "```",
        item.detail.trim() || "(no detail)",
        "```",
        "",
        ...ruleLines(rule, contextCommit),
        "",
        "Fix the code, or change the rule or its baseline in the context repo. docket closes this ticket when the rule passes again.",
      ]),
    );
  }

  const overdue = new Map<string, string>();
  for (const issue of lint.issues) {
    const m = /^(\S+): review overdue since (\S+)/.exec(issue.message);
    if (m && issue.severity === "error") overdue.set(m[1]!, m[2]!);
  }
  for (const rule of rules.rules) {
    const key = `${context}:${rule.id}:review`;
    const since = overdue.get(rule.id);
    if (!since) {
      settled.add(key);
      continue;
    }
    desired.push(
      ticket(key, `[${rule.id}] review overdue: ${rule.title}`, rule, tracker, [
        `The review of **${rule.id}** was due on ${since}.`,
        "",
        ...ruleLines(rule, contextCommit),
        "",
        "Check that the rule still matters and still holds, then move `review_by` forward (or deprecate the rule). docket closes this ticket when the review is no longer overdue.",
      ]),
    );
  }
  return { desired, settled };
}

export interface Judged {
  passed: number;
  /** Passed because there was nothing to look at. */
  vacuous: number;
  failed: number;
  /** Rules only a person can check. */
  manual: number;
  /** Rules that gave no verdict here, so "no tickets" says nothing about them. */
  notJudged: Array<{ rule: string; repo: string; outcome: string; reason: string }>;
}

/** What the run knows about each rule and repo, so a rule that could not run is never read as a pass. */
export function judged(check: CheckReport): Judged {
  const result: Judged = { passed: 0, vacuous: 0, failed: 0, manual: 0, notJudged: [] };
  for (const { rule, repo, outcome, detail } of check.items) {
    if (outcome === "pass") result.passed++;
    else if (outcome === "vacuous") result.vacuous++;
    else if (outcome === "violation") result.failed++;
    else if (outcome === "manual") result.manual++;
    else {
      const first = detail.split("\n").map((l) => l.trim()).find(Boolean) ?? "no detail";
      result.notJudged.push({ rule, repo, outcome, reason: first.length > 200 ? `${first.slice(0, 200)}...` : first });
    }
  }
  return result;
}

function ruleLines(rule: TetherRule | undefined, contextCommit: string | undefined): string[] {
  if (!rule) return [];
  return [`Rule: \`${rule.file}\`${contextCommit ? ` (context \`${contextCommit}\`)` : ""} · owner: \`${rule.owner}\``];
}

function ticket(key: string, title: string, rule: TetherRule | undefined, tracker: string, lines: string[]): DesiredTicket {
  const assignees = [...new Set((rule?.owners ?? []).map((p) => p.accounts?.[tracker]).filter((a): a is string => !!a))].sort();
  return { key, title, body: lines.join("\n"), assignees, labels: assignees.length ? [LABEL] : [LABEL, NEEDS_OWNER] };
}

/**
 * The actions that bring the tracker to the desired state. Only tickets whose key starts with
 * `<context>:` are considered; titles and assignees set by people are never changed (docket only
 * adds an assignee to a ticket that has none).
 */
export function plan(context: string, desired: DesiredTicket[], settled: Set<string>, existing: Ticket[]): Action[] {
  const mine = existing.filter((t) => t.key.startsWith(`${context}:`));
  const byKey = new Map<string, Ticket>();
  for (const t of mine) {
    const seen = byKey.get(t.key);
    // Duplicates (a ticket copied by hand): prefer the open one, then the newest id.
    if (!seen || (t.open && !seen.open) || (t.open === seen.open && Number(t.id) > Number(seen.id))) byKey.set(t.key, t);
  }
  const actions: Action[] = [];
  const wanted = new Set<string>();
  for (const d of desired) {
    wanted.add(d.key);
    const t = byKey.get(d.key);
    if (!t) {
      actions.push({ kind: "create", ticket: d });
      continue;
    }
    const body = withManaged(t.body, d.key, d.body);
    if (!t.open) {
      actions.push({ kind: "reopen", id: t.id, key: d.key, body, comment: "Failing again.", url: t.url });
      continue;
    }
    const addAssignees = t.assignees.length === 0 ? d.assignees : [];
    if (managedOf(t.body, d.key) !== d.body.trim() || addAssignees.length) {
      actions.push({ kind: "update", id: t.id, key: d.key, body, addAssignees, url: t.url });
    }
  }
  for (const t of byKey.values()) {
    if (!t.open || wanted.has(t.key) || !settled.has(t.key)) continue;
    actions.push({ kind: "close", id: t.id, key: t.key, comment: "The rule passes again (checked by docket).", url: t.url });
  }
  return actions;
}
