/** A task of a task list: its ID and its lines, trimmed of trailing whitespace. */
export type Task = { id: string; text: string };

const TASK_START = /^\s*- (\[[ xX]\] )?\*\*(T\d+)/;

/** Splits a task list into tasks, each with its sub-bullets, up to the next task or a heading. */
export function parseTasks(body: string): Task[] {
  const tasks: { id: string; lines: string[] }[] = [];
  let current: { id: string; lines: string[] } | null = null;
  for (const line of body.split("\n")) {
    const start = TASK_START.exec(line);
    if (start) {
      current = { id: start[2], lines: [line] };
      tasks.push(current);
    } else if (line.startsWith("#")) {
      current = null;
    } else if (current) {
      current.lines.push(line);
    }
  }
  return tasks.map(({ id, lines }) => ({ id, text: lines.join("\n").trimEnd() }));
}
