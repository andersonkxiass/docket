import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { desiredState, judged, keyOf, managedOf, plan, withManaged, type Ticket } from "../src/core.ts";
import type { CheckReport, LintReport, RulesReport } from "../src/tether.ts";
import { GitHubTracker, type Runner } from "../src/trackers/github.ts";

const rules: RulesReport = {
  root: "/x/ctx",
  rules: [
    { id: "R-1", title: "one", owner: "role:backend", status: "active", scope: ["app"], file: "rules/r1.md", owners: [{ handle: "ana", roles: ["backend"], accounts: { github: "ana-gh" } }] },
    { id: "R-2", title: "two", owner: "bo", status: "active", scope: ["app"], file: "rules/r2.md", owners: [{ handle: "bo", roles: ["mobile"] }] },
    { id: "R-3", title: "three", owner: "ana", status: "active", scope: ["app"], file: "rules/r3.md" },
  ],
};
const check = (outcomes: Record<string, string>): CheckReport => ({
  provenance: { context: { commit: "c0ffee" }, repos: { app: { commit: "abc123" } } },
  items: Object.entries(outcomes).map(([rule, outcome]) => ({ rule, title: rule, repo: "app", outcome, detail: `${rule} detail` })),
});
const noLint: LintReport = { issues: [] };
const inputs = (outcomes: Record<string, string>, lint = noLint) => ({ context: "ctx", tracker: "github", rules, check: check(outcomes), lint });

describe("desiredState", () => {
  test("one ticket per violation, assigned through accounts.<tracker>; pass and vacuous settle", () => {
    const { desired, settled } = desiredState(inputs({ "R-1": "violation", "R-2": "violation", "R-3": "pass" }));
    assert.deepEqual(desired.map((d) => [d.key, d.assignees, d.labels]), [
      ["ctx:R-1:app", ["ana-gh"], ["docket"]],
      ["ctx:R-2:app", [], ["docket", "needs-owner"]],
    ]);
    assert.ok(settled.has("ctx:R-3:app"));
    assert.ok(!settled.has("ctx:R-1:app"));
    assert.match(desired[0]!.body, /R-1 detail/);
    assert.match(desired[0]!.body, /rules\/r1\.md/);
  });

  test("skipped, unavailable and error settle nothing", () => {
    const { desired, settled } = desiredState(inputs({ "R-1": "skipped", "R-2": "unavailable", "R-3": "error" }));
    assert.deepEqual(desired, []);
    for (const id of ["R-1", "R-2", "R-3"]) assert.ok(!settled.has(`ctx:${id}:app`));
  });

  test("rules that gave no verdict are listed with the reason, apart from passes and manual rules", () => {
    const report = check({ "R-1": "pass", "R-2": "vacuous", "R-3": "violation", "R-4": "manual", "R-5": "skipped", "R-6": "unavailable", "R-7": "error" });
    report.items[4]!.detail = "\nrepo path not found: ../x\nmore";
    report.items[5]!.detail = "";
    const { notJudged, ...counts } = judged(report);
    assert.deepEqual(counts, { passed: 1, vacuous: 1, failed: 1, manual: 1 });
    assert.deepEqual(notJudged.map((n) => [n.rule, n.outcome, n.reason]), [
      ["R-5", "skipped", "repo path not found: ../x"],
      ["R-6", "unavailable", "no detail"],
      ["R-7", "error", "R-7 detail"],
    ]);
  });

  test("an overdue review is a ticket; a rule not overdue settles its review key", () => {
    const lint: LintReport = { issues: [{ severity: "error", file: "rules/r2.md", message: "R-2: review overdue since 2026-01-01" }] };
    const { desired, settled } = desiredState(inputs({}, lint));
    assert.deepEqual(desired.map((d) => d.key), ["ctx:R-2:review"]);
    assert.ok(settled.has("ctx:R-1:review"));
  });
});

describe("plan", () => {
  const t = (id: string, key: string, open: boolean, body: string, assignees: string[] = []): Ticket => ({ id, key, title: key, body, open, assignees });

  test("creates, updates, reopens and closes; leaves unknown and other contexts alone", () => {
    const { desired, settled } = desiredState(inputs({ "R-1": "violation", "R-2": "violation", "R-3": "pass" }));
    const r2 = desired.find((d) => d.key === "ctx:R-2:app")!;
    const existing = [
      t("1", "ctx:R-2:app", false, withManaged("", r2.key, r2.body)), // closed, failing again
      t("2", "ctx:R-3:app", true, withManaged("", "ctx:R-3:app", "old")), // passes now
      t("3", "ctx:R-9:app", true, withManaged("", "ctx:R-9:app", "x")), // never evaluated
      t("4", "other:R-3:app", true, withManaged("", "other:R-3:app", "x")), // another context
    ];
    const actions = plan("ctx", desired, settled, existing);
    assert.deepEqual(actions.map((a) => [a.kind, a.kind === "create" ? a.ticket.key : a.key]), [
      ["create", "ctx:R-1:app"],
      ["reopen", "ctx:R-2:app"],
      ["close", "ctx:R-3:app"],
    ]);
  });

  test("an unchanged open ticket is left alone; a changed one is updated, keeping human text", () => {
    const { desired, settled } = desiredState(inputs({ "R-1": "violation" }));
    const d = desired[0]!;
    const same = withManaged("Notes from a person.", d.key, d.body);
    assert.deepEqual(plan("ctx", desired, settled, [t("5", d.key, true, same, ["ana-gh"])]), []);

    const stale = withManaged("Notes from a person.", d.key, "old detail");
    const [update] = plan("ctx", desired, settled, [t("5", d.key, true, stale, ["someone"])]);
    assert.equal(update!.kind, "update");
    if (update!.kind !== "update") return;
    assert.deepEqual(update.addAssignees, []); // a person already assigned someone: kept
    assert.equal(managedOf(update.body, d.key), d.body.trim());
    assert.match(update.body, /Notes from a person\./);
  });

  test("an open ticket with no assignee gets the owner's account", () => {
    const { desired, settled } = desiredState(inputs({ "R-1": "violation" }));
    const d = desired[0]!;
    const [update] = plan("ctx", desired, settled, [t("6", d.key, true, withManaged("", d.key, d.body))]);
    assert.ok(update!.kind === "update" && update.addAssignees[0] === "ana-gh");
  });
});

describe("body markers", () => {
  test("round trip", () => {
    const body = withManaged("", "ctx:R-1:app", "hello");
    assert.equal(keyOf(body), "ctx:R-1:app");
    assert.equal(managedOf(body, "ctx:R-1:app"), "hello");
    assert.equal(managedOf(withManaged(body, "ctx:R-1:app", "bye"), "ctx:R-1:app"), "bye");
  });
});

describe("GitHubTracker", () => {
  function fake(responses: Record<string, string>) {
    const calls: Array<{ args: string[]; input?: string }> = [];
    const gh: Runner = async (args, input) => {
      calls.push({ args, input });
      const key = `${args[0]} ${args[1]}`;
      return { code: 0, stdout: responses[key] ?? "", stderr: "" };
    };
    return { gh, calls };
  }

  test("lists only issues with a docket marker", async () => {
    const issues = [
      { number: 7, title: "a", body: withManaged("", "ctx:R-1:app", "x"), state: "OPEN", assignees: [{ login: "ana-gh" }], url: "u7" },
      { number: 8, title: "b", body: "no marker", state: "OPEN", assignees: [], url: "u8" },
    ];
    const { gh } = fake({ "issue list": JSON.stringify(issues) });
    const tickets = await new GitHubTracker("o/r", gh).list();
    assert.deepEqual(tickets.map((t) => [t.id, t.key, t.open, t.assignees]), [["7", "ctx:R-1:app", true, ["ana-gh"]]]);
  });

  test("create makes the labels once, sends the body on stdin and reads the issue number", async () => {
    const { gh, calls } = fake({ "issue create": "https://github.com/o/r/issues/42\n" });
    const tracker = new GitHubTracker("o/r", gh);
    const made = await tracker.create({ key: "ctx:R-1:app", title: "T", body: "B", assignees: ["ana-gh"], labels: ["docket"] });
    await tracker.create({ key: "ctx:R-2:app", title: "T2", body: "B2", assignees: [], labels: ["docket", "needs-owner"] });
    assert.equal(made.id, "42");
    assert.equal(calls.filter((c) => c.args[0] === "label").length, 2);
    const create = calls.find((c) => c.args[1] === "create" && c.args[0] === "issue")!;
    assert.deepEqual(create.args.slice(-4), ["--label", "docket", "--assignee", "ana-gh"]);
    assert.equal(keyOf(create.input!), "ctx:R-1:app");
  });

  test("rejects a target that is not owner/repo", () => {
    assert.throws(() => new GitHubTracker("just-a-name"), /owner\/repo/);
  });
});
