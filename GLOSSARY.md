# Nautilus Logbook

The Logbook is the voyage record of Nautilus. It holds the specification, plan, and task list of every change, with their statuses and approvals.

## Language

**Change**:
One unit of work on one target repository. A change recorded in the Logbook is identified by its change ID.
_Avoid_: Work, ticket, feature

**Volume**:
An independent set of recorded changes with its own history, named by the change owner, for example `work`. All changes of one target repository live in the same volume.
_Avoid_: Shelf, store, space

**Logbook root**:
The folder of the Logbook's own repository, which holds the tool and the templates. The machine-local registry of volumes lives in the change owner's config folder, not here. No volume lies inside it: `logbook init` refuses such a path, and `logbook volumes` flags a registered one.

**Sync**:
Bringing a volume in line with its upstream, the remote branch its current branch follows: a pull that fast-forwards or rebases once, and a push that never forces. Write commands, reads after the sync interval, and `logbook sync` run it.
_Avoid_: Mirror, replicate

**Lock**:
The marker a write or sync command holds in one volume so that no second command writes there at the same time. A second command waits up to 10 seconds.
_Avoid_: Claim (for this marker)

**Remote location**:
The address of a change's documents on its volume's remote: the remote URL without credentials, a commit the remote has, and each document's path relative to the volume's root. `show --json` returns it as `remote_location`.

**Change ID**:
The repository key followed by a number, for example `NBR-0001`. The ID follows the repository's current key: after a key change, the change keeps its number under the new key, and its earlier IDs become former change IDs. The number counts per repository key across every repository that holds or held it: the next one is the highest number used with the key plus 1. It is unique across the Logbook and never taken from a ticket.
_Avoid_: Change number, ticket number

**Former change ID**:
An earlier ID of a change, under a former key of its repository, for example `ABC-0001` after `ABC` changed to `XYZ`. It resolves to the same change in every command, and `list` and `show` return it in `former_ids`.
_Avoid_: Old ID, alias

**Cross-volume reference**:
A change ID, current or former, in an open change's document body or prerequisites that resolves to a change in a registered volume other than the volume of the change that holds it. A text that has the form of a change ID but resolves to no change is not one. The Logbook refuses a write that adds one and `check` reports it; done and abandoned changes are exempt (ADR 0010).
_Avoid_: Foreign reference, external link

**Ticket**:
An issue in an external tracker, such as Jira, that a change refers to. A change has at most one ticket, and many changes have none. A change's ticket can be set, replaced, or removed with `logbook record --ticket` until the change is claimed, and keeps every approval; from the claim on, it is fixed (ADR 0009). It is not an implementation field.
_Avoid_: Issue, story

**Target repository**:
The repository a change modifies, identified by its repository ID.
_Avoid_: Repository (unqualified), project, repo

**Repository ID**:
The name that identifies a target repository, in lowercase kebab-case, for example `nautilus-bridge`. It is taken from Charts or, when Charts has none, chosen by the change owner.

**Repository key**:
The short uppercase code that starts every change ID of one target repository, for example `NBR` for the Bridge. It has 3 to 5 characters: an uppercase letter followed by uppercase letters or digits. 3 characters are preferred; 4 or 5 are used only when no fitting 3-character key is free. It is chosen by the change owner and recorded in the repository's key record before or with its first change, and it is unique across all volumes. It can change with `logbook key change`: a change keeps its number and its folder, whose name keeps the key it was created with, and numbers count per key.
_Avoid_: Prefix, project key

**Former key**:
A key a repository held before its current one, kept as a closed key range so that its former change IDs resolve. Another repository takes it only with reuse (`--reuse`), starting after the highest number ever used with it.

**Key record**:
A repository's record of its current key and its key ranges, kept in the repository's folder in its volume as `repository.toml`. `logbook key add` creates it.
_Avoid_: Key registry, key file

**Key range**:
A key, the repository that holds it, and the first and optional last change number it covers. A range without a last number is open; a repository's current key has one open range.

**Specification**:
What a change must achieve and why, recorded as `spec.md`. Its status is the status of the whole change.
_Avoid_: Spec (in prose), requirements document

**Plan**:
How a change will be made and checked, recorded as `plan.md`.

**Change diagram**:
A Mermaid diagram in a plan that shows the areas a change affects and how they connect, with new, changed, and removed parts marked. A plan without one says why.
_Avoid_: Architecture diagram, plan diagram

**Task list**:
The ordered tasks that implement a plan, recorded as `tasks.md`.
_Avoid_: Todo list, backlog

**Merge request**:
A request on the target repository's host to merge a change's branch into its base, such as a GitLab merge request or a GitHub pull request. A merged merge request makes a recorded change done.
_Avoid_: Pull request, PR, MR (in prose)

## People

**Change owner**:
The one person who drives a change and the only one who approves its documents.
_Avoid_: Owner (unqualified), approver, user

**Module owner**:
The person who approves changes to a Nautilus module's constitution, the module's mandatory rules. For the Logbook, the module owner approves every change to `CONSTITUTION.md`.
_Avoid_: Repository owner (for this role), owner (unqualified)

## Approval and status

**Approval**:
The change owner's explicit confirmation of a document. Agents draft and edit, but never approve.
_Avoid_: Sign-off

**Draft**:
The status of a document that the change owner has not approved, or that went back to draft after a change to its meaning. Every change starts as a draft.

**Approved**:
The status of a document the change owner has approved, recorded with the date in `approved`. Only small fixes and the implementation and workflow fields keep it.

**Small fix**:
An edit to an approved document that keeps its meaning, such as a typo, wording, formatting, or a broken link, and so needs no new approval.

**Done**:
The final status of a change whose implementation is merged into the target repository. Only a small fix may still change its documents.
_Avoid_: Finished, closed

**Abandoned**:
The final status of a change that will not be implemented, with a recorded reason. Only a small fix may still change its documents.
_Avoid_: Cancelled, rejected

## Implementation and workflow state

**Implementation fields**:
The fields in a specification that record facts about a change's implementation: `remote`, `branch`, `merge-request`, `merge-request-status`, `harness-type`, `harness-model`, and `review-request`. The Bridge writes them, the Logbook checks only their form, and setting them needs no new approval.

**Harness type**:
The program that runs a change's implementation agent, as the change owner chose it, recorded in the implementation field `harness-type`. The Logbook checks only its form and does not know which harness types exist.
_Avoid_: Agent (for this choice), agent kind

**Harness model**:
The model the harness runs for a delegated change, chosen per harness type. The Logbook records it as given.

**Review request**:
The change owner's recorded choice that the change's delegation asks for an advisory review of its merge request.

**Prerequisite**:
A recorded change that must be done before another recorded change may be delegated or resumed: it blocks delegation and resuming. It is recorded only on the change it blocks, and it may belong to another target repository in the same volume; while the change is open, never to a change in another volume. A prerequisite that is abandoned keeps blocking until the change owner removes it from the specification. Prerequisites are part of a change's meaning.
_Avoid_: Dependency, blocker, linked change

**Workflow fields**:
The fields in a specification that record workflow state for the Bridge's watcher, not the change's meaning: the queue flag `queued`, the claim `claimed-by`, and `target-machine`. Setting or removing them needs no new approval.

**Queued change**:
A recorded change with an approved specification, plan, and task list that the change owner has flagged for the Bridge's watcher, recorded as `queued: yes`. It may name a target machine. The change owner can remove the flag until the change is claimed for delegation.
_Avoid_: Auto change, scheduled change

**Target machine**:
The machine, named by the change owner when they queue a change, whose watcher alone may delegate it, recorded in `target-machine`. The Logbook checks only its form.
_Avoid_: pinned machine, assigned machine

**Claim**:
The record that one machine has taken a change for delegation, recorded in `claimed-by` with the machine name. A change has at most one claim. When the change's volume has an upstream, the claim counts only once it is pushed there; without one, the local commit is the claim. Claims never expire; only the change owner releases one.
_Avoid_: Lock, lease, reservation

**Machine name**:
The name of one of the change owner's machines, such as `laptop-1`, that the Logbook records in a claim. The Logbook checks only its form.
