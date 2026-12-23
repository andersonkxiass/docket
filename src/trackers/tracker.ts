import type { Action, DesiredTicket, Ticket } from "../core.ts";

/**
 * What a tracker adapter does. Deliberately small: the core decides what to change, the adapter
 * only lists and writes. A new tracker (Jira, ClickUp, Linear, GitLab) implements this.
 */
export interface Tracker {
  readonly name: string;
  /** Tickets docket made (carrying its label and a managed section), open and closed. */
  list(): Promise<Ticket[]>;
  create(ticket: DesiredTicket): Promise<{ id: string; url?: string }>;
  update(id: string, body: string, addAssignees: string[]): Promise<void>;
  reopen(id: string, body: string, comment: string): Promise<void>;
  close(id: string, comment: string): Promise<void>;
}

export async function apply(tracker: Tracker, actions: Action[]): Promise<Array<{ action: Action; url?: string; error?: string }>> {
  const results: Array<{ action: Action; url?: string; error?: string }> = [];
  for (const action of actions) {
    try {
      if (action.kind === "create") {
        const { url } = await tracker.create(action.ticket);
        results.push({ action, url });
      } else {
        if (action.kind === "update") await tracker.update(action.id, action.body, action.addAssignees);
        if (action.kind === "reopen") await tracker.reopen(action.id, action.body, action.comment);
        if (action.kind === "close") await tracker.close(action.id, action.comment);
        results.push({ action, url: action.url });
      }
    } catch (error) {
      results.push({ action, error: (error as Error).message });
    }
  }
  return results;
}
