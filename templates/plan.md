---
status: draft
---

# Plan: <title>

## Context and evidence

- **Current behavior:** <observed behavior and source paths>
- **Approved outcome:** <relevant specification requirements>
- **Applicable instructions:** <paths and constraints, or None>
- **Assumptions:** <unverified points and how to check them, or None>

## Decisions

- **D1** — <decision>. Why: <reason>. Rejected: <alternative, or None>.
- <or None when the change made no decisions>

## Approach

<Describe how the change meets the requirements, including error handling and boundaries where relevant.>

- **Affected files or areas:** <paths and responsibilities>
- **Diagram:** <Mermaid diagram of the affected areas and how they connect, with new, changed, and removed parts marked, or None and why.>

  ```mermaid
  flowchart LR
    New["new area"]:::new --> Changed["changed area"]:::changed
    Changed --> Same["unchanged area"]
    Changed -.-> Removed["removed area"]:::removed
    classDef new fill:#d4f7d4,stroke:#2e7d32
    classDef changed fill:#fff3b0,stroke:#b58900
    classDef removed fill:#f9d0d0,stroke:#c62828,stroke-dasharray:4 4
  ```
- **Interfaces and dependencies:** <changes and compatibility impact, or None>
- **Data or migration impact:** <impact and handling, or None>
- **Documentation and decisions:** <updates needed, or None>

## Verification

| Acceptance criterion | Test or check | Expected result |
| --- | --- | --- |
| <criterion> | <command or manual check> | <observable result> |

<Include relevant failure and boundary cases. Mark checks that require external access or change owner action.>

## Risks and open points

<Risks, decisions, or missing information and the action needed, or None.>
