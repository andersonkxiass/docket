# docket

> **Preview.** Early and changing: the config, rule format and CLI may break between 0.x versions.
> Feedback and issues are welcome.

Keeps issue-tracker tickets in step with [tether](https://github.com/andersonkxiass/tether)
findings. One ticket per rule that fails in a repo, and one per rule whose review is overdue. Each
ticket is assigned to the rule's owner through the context repo's team file, updated while the
finding changes, and closed when the rule passes again.

docket is a reconciler, not an event pipe: each run computes the tickets that should be open now,
compares them with what the tracker has, and applies only the difference. `docket plan` shows that
difference and writes nothing.

docket runs tether, so install both (Node 22.18+):

```sh
npm install -g @andersonk/tether @andersonk/docket     # the commands are `tether` and `docket`
```

```sh
docket plan  --tracker github --target my-org/context-repo     # what would change
docket apply --tracker github --target my-org/context-repo     # do it
```

Run it where tether's verifiers can run for real: in CI, on clean checkouts of the code repos with
their dependencies installed, from the default branch. On a developer machine, uncommitted work
shows up as findings and would become tickets.

## How it decides

- **Input**: `tether rules --json` (rules, with owners resolved through the team file),
  `tether check --json` (one outcome per rule and repo) and `tether lint --json` (overdue reviews).
- **Desired tickets**: every `violation` becomes `<context>:<rule>:<repo>`; every overdue review
  becomes `<context>:<rule>:review`. `<context>` is the context repo's folder name (or
  `--context`), so two context repos can share one tracker.
- **Assignees**: the owner's people, `accounts.<tracker>` from the team file. Nobody with an
  account for that tracker: no assignee and a `needs-owner` label. docket never guesses.
- **Closing**: only when this run proved the rule passes (`pass` or `vacuous`) or the review is no
  longer overdue. A rule that was skipped, unavailable or errored proves nothing, so its ticket is
  left as it is. Tickets of a rule that was deleted are left too; close them by hand.
- **Rules without a verdict**: `plan` and `apply` end with how many rules passed and failed, and list
  each rule that was skipped, unavailable or errored, with the reason. "Nothing to change" does not
  mean those rules pass.
- **People's edits win**: docket owns only the part of the body between its markers
  (`<!-- docket:begin key=… -->` … `<!-- docket:end -->`) and its label. It never changes a title,
  and only adds an assignee to a ticket that has none.

## Trackers

An adapter implements `src/trackers/tracker.ts`: list the tickets docket made, create, update the
body (and add assignees), reopen, close. Everything else lives in the tracker-neutral core.

| Tracker | Target | Auth |
|---|---|---|
| `github` | `owner/repo` | the `gh` CLI (`gh auth login`, or `GH_TOKEN` in CI) |

There is no adapter for Jira, ClickUp, Linear or GitLab yet. What has to be settled first is in the
[roadmap](ROADMAP.md).

## Team file

In the context repo, `tether.config.yaml` names the team file (`team: TEAM.md`); its frontmatter
lists people with `handle`, `roles` and `accounts` per tracker:

```yaml
people:
  - handle: ana
    roles: [backend]
    accounts: { github: ana-gh, jira: 5b10ac8d82e05b22cc7d4ef5 }
```

## Options

`--config`, `--repo-path` and `--tether` (or `$TETHER`) are passed to tether; `--json` prints the
plan or the results for other tools. Exit codes: 0 ok, 2 usage, 3 error (a tracker call or tether
failed).

## Development

Node 22.18 or later runs the TypeScript sources directly. `npm test` runs the core and the GitHub
adapter against a fake `gh`; `npm run typecheck`.

## Related

- [tether](https://github.com/andersonkxiass/tether): rules tied to deterministic verifiers, proven by fixtures and mutants.
- [splice](https://github.com/andersonkxiass/splice): proposes mutants for untested rules with Claude; tether judges each one.
- docket (this repo): keeps issue-tracker tickets in step with tether findings.
