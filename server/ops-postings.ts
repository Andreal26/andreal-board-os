/**
 * Postings from Zoho Projects, as of today. In every DM project the posts live in the "Calendar Post" task list:
 * one task per post (its due date = the posting date) with step subtasks under it (COPY, DESIGN, Correction,
 * INTERNAL / CLIENT APPROVAL …). A post is a task in that list that is not a step and not a container of posts.
 *   Pending today   = open posts due today or earlier (overdue + due today)
 *   Remaining month = open posts due after today, to the end of this month
 *   Undated         = open posts with no due date (can't be tracked until they get one)
 *   Posted          = posts closed, due this month
 */
import { query } from '@/db/client';

const STEP = /^(copy|copy ?writing|design|designing|correction|corrections|internal approval|client approval|approval|edit|editing|video edit(ing)?|shoot|upload|uploading|posting|caption|script|scripting|resize|adaptation|final|qc)$/i;
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const monthEnd = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** "Baldwin Sophia DM Dec 2026" → "Baldwin Sophia" */
export const clientOf = (project: string) => project.replace(/\s+(dm|smo|seo)\b.*$/i, '').replace(/\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b.*$/i, '').trim() || project;

export interface PostRow { id: string; project: string; client: string; name: string; due: string | null; status: string | null; owners: string | null }
export interface PostingSummary {
  today: string; monthEnd: string;
  overdue: number; dueToday: number; pendingToday: number; remainingMonth: number; undated: number; postedMonth: number;
  byClient: { client: string; overdue: number; dueToday: number; remainingMonth: number; undated: number; postedMonth: number }[];
  pendingList: PostRow[];
}

export async function postingSummary(today = todayIst()): Promise<PostingSummary> {
  const rows = await query<{ task_id: string; project: string; name: string; parent_id: string | null; status: string | null; closed: boolean; due_day: string | null; owners: string | null }>(
    `SELECT task_id, project, name, parent_id, status, closed, due_day, owners FROM ops_tasks WHERE tasklist ILIKE '%calendar post%'`);
  const nonStep = rows.filter((r) => !STEP.test(r.name.trim()));
  const containers = new Set(nonStep.map((r) => r.parent_id).filter(Boolean) as string[]);
  const posts = nonStep.filter((r) => !containers.has(r.task_id) && !/cancel/i.test(r.status ?? ''));
  const end = monthEnd(today), start = `${today.slice(0, 8)}01`;
  const open = posts.filter((p) => !p.closed);
  const isOverdue = (p: typeof posts[number]) => !!p.due_day && p.due_day < today;
  const isToday = (p: typeof posts[number]) => p.due_day === today;
  const isRest = (p: typeof posts[number]) => !!p.due_day && p.due_day > today && p.due_day <= end;
  const clients = new Map<string, PostingSummary['byClient'][number]>();
  const c = (project: string) => {
    const k = clientOf(project);
    if (!clients.has(k)) clients.set(k, { client: k, overdue: 0, dueToday: 0, remainingMonth: 0, undated: 0, postedMonth: 0 });
    return clients.get(k)!;
  };
  for (const p of open) {
    if (isOverdue(p)) c(p.project).overdue++;
    else if (isToday(p)) c(p.project).dueToday++;
    else if (isRest(p)) c(p.project).remainingMonth++;
    else if (!p.due_day) c(p.project).undated++;
  }
  const posted = posts.filter((p) => p.closed && p.due_day && p.due_day >= start && p.due_day <= end);
  for (const p of posted) c(p.project).postedMonth++;
  const overdue = open.filter(isOverdue).length, dueToday = open.filter(isToday).length;
  return {
    today, monthEnd: end, overdue, dueToday, pendingToday: overdue + dueToday,
    remainingMonth: open.filter(isRest).length, undated: open.filter((p) => !p.due_day).length, postedMonth: posted.length,
    byClient: [...clients.values()].filter((x) => x.overdue + x.dueToday + x.remainingMonth + x.undated + x.postedMonth > 0)
      .sort((a, b) => b.overdue + b.dueToday - (a.overdue + a.dueToday) || a.client.localeCompare(b.client)),
    pendingList: open.filter((p) => isOverdue(p) || isToday(p)).sort((a, b) => (a.due_day ?? '').localeCompare(b.due_day ?? ''))
      .map((p) => ({ id: p.task_id, project: p.project, client: clientOf(p.project), name: p.name, due: p.due_day, status: p.status, owners: p.owners })),
  };
}

export interface TaskHit { id: string; project: string; tasklist: string | null; name: string; status: string | null; closed: boolean; due: string | null; done: string | null; owners: string | null; depth: number }
/** Task search: keyword in the task name, optionally limited to projects whose name contains `project`. */
export async function searchTasks(q: string, project = '', limit = 300): Promise<TaskHit[]> {
  if (!q.trim() && !project.trim()) return [];
  const rows = await query<{ task_id: string; project: string; tasklist: string | null; name: string; status: string | null; closed: boolean; due_day: string | null; done_day: string | null; owners: string | null; depth: number }>(
    `SELECT task_id, project, tasklist, name, status, closed, due_day, done_day, owners, depth FROM ops_tasks
     WHERE ($1 = '' OR name ILIKE $1) AND ($2 = '' OR project ILIKE $2)
     ORDER BY project, COALESCE(due_day, '9999'), name LIMIT ${limit}`,
    [q.trim() ? `%${q.trim()}%` : '', project.trim() ? `%${project.trim()}%` : '']);
  return rows.map((r) => ({ id: r.task_id, project: r.project, tasklist: r.tasklist, name: r.name, status: r.status, closed: r.closed, due: r.due_day, done: r.done_day, owners: r.owners, depth: r.depth }));
}
