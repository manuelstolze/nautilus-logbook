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

/** The shortest repeated passage, in words, that warns. */
export const REPEAT_WORDS = 20;
const QUOTE_WORDS = 8;

function words(text: string): string[] {
  return text.split(/\s+/).filter((word) => word !== "");
}

function windows(list: string[]): string[] {
  const found: string[] = [];
  for (let start = 0; start + REPEAT_WORDS <= list.length; start += 1)
    found.push(list.slice(start, start + REPEAT_WORDS).join(" "));
  return found;
}

function repeated(task: Task, planWindows: Set<string>): string[] {
  const list = words(task.text);
  const index = windows(list).findIndex((window) => planWindows.has(window));
  if (index < 0) return [];
  return [
    `tasks.md: ${task.id} repeats the plan word for word: "${list.slice(index, index + QUOTE_WORDS).join(" ")}…"`,
  ];
}

/** The warnings for a task list: per task, in task order, size before repetition. */
export function taskWarnings(tasksBody: string, planBody: string): string[] {
  const planWindows = new Set(windows(words(planBody)));
  return parseTasks(tasksBody).flatMap((task) => [...oversized(task), ...repeated(task, planWindows)]);
}
