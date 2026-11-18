# Nautilus Logbook

The Logbook is the voyage record of Nautilus. It holds the specification, plan, and task list of every change, with their statuses and approvals.

## Language

**Change**:
One unit of work on one target repository. A change recorded in the Logbook is identified by its change ID.
_Avoid_: Work, ticket, feature

**Volume**:
An independent set of recorded changes with its own history, named by the change owner, for example `work`. All changes of one target repository live in the same volume.
_Avoid_: Shelf, store, space

**Change ID**:
The repository key followed by a number that the Logbook counts per repository, for example `NBR-0001`. It is unique across the Logbook and never taken from a ticket.
_Avoid_: Change number, ticket number

**Ticket**:
An issue in an external tracker, such as Jira, that a change refers to. A change has at most one ticket, and many changes have none.
_Avoid_: Issue, story

**Target repository**:
The repository a change modifies, identified by its repository ID.
_Avoid_: Repository (unqualified), project, repo

**Repository ID**:
The lowercase kebab-case name that identifies a target repository, chosen when the change is created.

**Repository key**:
The short uppercase code that starts every change ID of one target repository, for example `NBR` for the Bridge. It is taken from Charts or, when Charts has none, chosen by the change owner, and it never changes once a change uses it.
_Avoid_: Prefix, project key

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
A request on the target repository's host to merge a change's branch into its base, such as a GitLab merge request or a GitHub pull request. The implementation agent opens it as a draft once the checks pass and no code review finding is open. A merged merge request makes a recorded change done.
_Avoid_: Pull request, PR, MR (in prose)

## People

**Change owner**:
The one person who drives a change and the only one who approves its documents.
_Avoid_: Owner (unqualified), approver, user

## Approval and status

**Approval**:
The change owner's explicit confirmation of a document. Agents draft and edit, but never approve.
_Avoid_: Sign-off

**Small fix**:
An edit to an approved document that keeps its meaning, such as a typo, wording, formatting, or a broken link, and so needs no new approval.

**Done**:
The final status of a change whose implementation is merged into the target repository.
_Avoid_: Finished, closed

**Abandoned**:
The final status of a change that will not be implemented, with a recorded reason.
_Avoid_: Cancelled, rejected
