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

/** The longest task, in characters, before the write warns. */
export const TASK_LIMIT = 800;

function oversized(task: Task): string[] {
  const length = task.text.length;
  return length > TASK_LIMIT ? [`tasks.md: ${task.id} has ${length} characters, over the limit of ${TASK_LIMIT}`] : [];
}

/** The warnings for a task list: oversized tasks, in task order. */
export function taskWarnings(tasksBody: string, planBody: string): string[] {
  return parseTasks(tasksBody).flatMap((task) => oversized(task));
}
