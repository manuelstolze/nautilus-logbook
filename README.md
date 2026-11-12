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

The change documents live in `changes/`, a separate local Git repository that the Logbook ignores. Set it up once with `git init changes`.

Run `npm run logbook -- view` to open a read-only terminal view that refreshes as changes arrive.

See [docs/structure.md](docs/structure.md) for the layout, documents, statuses, and tooling.

## Rules

[CONSTITUTION.md](CONSTITUTION.md) holds the Logbook's mandatory rules, including what the Logbook is and is not responsible for.
