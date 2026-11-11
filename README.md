<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/nautilus/lockup-dark.svg">
    <img src="brand/nautilus/lockup.svg" alt="Nautilus" height="120">
  </picture>
</p>

<hr/>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-dark.svg">
    <img src="brand/lockup.svg" alt="Nautilus logbook" height="80">
  </picture>
</p>

The Logbook holds the specification, plan, and task list for each change to a repository. It defines their layout, templates, statuses, and checks.

## Responsible for

- Storing specifications, plans, and task lists, one folder per change.
- Recording each document's status and approval.
- Checking that the documents follow the format and approval order.
- Setting a change to done or abandoned after the change owner confirms.

## Not responsible for

- The process of writing, approving, and implementing changes. That belongs in `nautilus-bridge`.
- Architecture decision records. They live in each repository's own `docs/adr/`.
- Lasting knowledge, such as how-tos or spike results. That belongs in `nautilus-library`.

The change documents live in `changes/`, a separate local Git repository that the Logbook ignores. Set it up once with `git init changes`.

Run `npm run logbook -- view` to open a read-only terminal view that refreshes as changes arrive.

See [docs/structure.md](docs/structure.md) for the layout, documents, statuses, and tooling.
