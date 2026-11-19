import type { DocumentKind } from "./change.ts";

export type RemoteLocation = {
  remote: string;
  commit: string;
  paths: Record<DocumentKind, string | null>;
};

/** Removes HTTP basic credentials from a remote URL without changing other URL forms. */
export function stripRemoteCredentials(remote: string): string {
  return remote.replace(/^(https?:\/\/)[^/?#@]*@/i, "$1");
}
