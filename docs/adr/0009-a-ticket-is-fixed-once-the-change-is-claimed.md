---
status: accepted
---

# A ticket is fixed once the change is claimed

A change's ticket names the change in the change owner's ticket tracker, such as a Jira issue. A workflow module uses it as the scope of the implementation branch and of every commit header in the target repository. Until now, only `logbook new --ticket` could set it. A ticket opened or corrected after the change was created never reached the change, so the change kept the old scope, and its branch carried the change ID instead of the ticket.

So `logbook record <change-id> --ticket <ID|none>` sets, replaces, or removes the ticket, and keeps every approval, but only while no machine has claimed the change:

- **The ticket keeps approvals.** It refers to the change in a tracker; it does not change what the change means. Rule I of the constitution lists it beside the implementation and workflow fields that keep the `approved` date, with the claim as its limit.
- **The claim fixes the ticket.** Once a machine has claimed the change, the implementation agent has started its branch and commits under the old scope. A new ticket would leave the branch name and the commit headers disagreeing with the change. `record --ticket` on a claimed change exits with `refused`, names the claiming machine, and writes nothing, also when the same call sets other fields. Releasing the claim makes the ticket changeable again.
- **Only the form is checked.** The ticket must look like `ABC-123`, the same form that `new --ticket` accepts. The Logbook never contacts a tracker and knows no ticket key (rule III).

The ticket stays a reference to the tracker, not an implementation field: `record` takes it as its own option, so `check` and the rules for the implementation fields do not change.

## Considered options

- **Changeable until the claim, with approvals kept (chosen).** A workflow module can set the ticket, and with it the branch name, of a queued change before an agent starts; the cost is one more claim check in `record`.
- **Changeable at any time.** Rejected: on a claimed change, the branch and commits already carry the old scope, and the change would name a ticket its implementation does not use.
- **A ticket change resets the approvals to draft.** Rejected: it would drop a queued change and force the change owner to approve again for a change of a reference, not of meaning.
- **Fixed from creation, as before.** Rejected: a ticket opened after the change was created could never reach it.
- **The ticket as an implementation field.** Rejected: implementation fields stay recordable on a claimed change, such as the merge request after delegation, and the Glossary keeps the ticket apart from them.
