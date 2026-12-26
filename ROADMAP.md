# Roadmap

What is on the radar for docket, in the order we expect to do it. There are no dates: this is a 0.x
preview, and the order changes with feedback. Nothing here is available yet; the
[README](README.md) describes what docket does today.

Need one of these, or something else? Open an issue: the adapters wait for someone who will use them.

## Next: ready for a second tracker

The adapter interface is small, but GitHub Issues shaped a few things that other trackers do
differently. Settle these before writing an adapter:

- **Where a ticket's identity lives.** docket finds its tickets by a hidden HTML comment in the body.
  Trackers that store rich text, such as Jira, may drop it. The adapter should choose where to keep the
  key, such as an issue property.
- **Ticket ids that are not numbers.** When a ticket was copied by hand, docket keeps the one with the
  highest number. That does not work for ids like `PROJ-12`.
- **Custom workflows.** docket knows only open and closed. An adapter needs to be told which statuses
  count as closed, and which transition closes or reopens a ticket.
- **Rules that flap.** A rule that goes back and forth between pass and fail closes and reopens its
  ticket on every run, with a comment each time. Wait for a few passing runs before closing, or stop
  repeating the comment.
- **Finding every ticket.** docket reads the newest 1000 tickets that carry its label. Past that, or
  when a person removes the label, it no longer sees a ticket and may open a second one.
- **A written adapter contract**, with tests any adapter can run, so other people can write one.

## Later

- **Jira adapter**, then ClickUp, Linear and GitLab as people need them.
- **Tracker summary for reports.** A read-only count, by status, of the tickets docket made, written to
  a file that a status page can show next to `tether report`. docket reads tether, never the other way
  around, so tether will not call docket. The counts are not stored in the context repo, where they
  would go stale.

## Not planned

- **Deciding whether code complies.** That is tether's verdict; docket only carries it to the tracker.
- **Mirroring the tracker into the context repo.** The tracker stays the only place for ticket status.
