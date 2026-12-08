import { dirname, join } from "node:path";

/** The config folder of a test Logbook root: `config/` beside the root, so no test touches the real `~/.config`. */
export function configHome(root: string): string {
  return join(dirname(root), "config");
}

/** The registry file of a test Logbook root, inside its config folder. */
export function registryPath(root: string): string {
  return join(configHome(root), "nautilus-logbook", "volumes.toml");
}

/** The environment variables that point a spawned Logbook at the config folder of its test root. */
export function registryEnv(root: string): { XDG_CONFIG_HOME: string } {
  return { XDG_CONFIG_HOME: configHome(root) };
}
