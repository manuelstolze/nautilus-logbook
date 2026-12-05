/** Whether a file-system error means that the path does not exist (`ENOENT`). */
export function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
}
