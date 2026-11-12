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

The change documents live in `changes/`, a separate Git repository that the Logbook ignores. Set it up once with `git init changes` for a local repository, or with `git clone <url> changes` for a repository of your choice.

The change viewer is `npm run bridge -- view` in `nautilus-bridge`.

See [docs/structure.md](docs/structure.md) for the layout, documents, statuses, and tooling.

## Rules

[CONSTITUTION.md](CONSTITUTION.md) holds the Logbook's mandatory rules, including what the Logbook is and is not responsible for.
