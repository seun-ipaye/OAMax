import type { ProblemList } from "./types";

/** Which LeetCode list a link points at. Study plans and problem lists have separate APIs. */
export type ListRef = Pick<ProblemList, "kind" | "slug">;

/** Lists offered without pasting a link. */
export const PRESET_LISTS: readonly (ListRef & { name: string })[] = [
  { kind: "problem-list", slug: "oizxjoit", name: "Blind 75" },
  { kind: "study-plan", slug: "top-interview-150", name: "Top Interview 150" },
];

export const sameList = (a: ListRef | undefined, b: ListRef) =>
  a?.kind === b.kind && a.slug === b.slug;

const PATH_KINDS: Record<string, ListRef["kind"]> = {
  studyplan: "study-plan",
  "study-plan": "study-plan",
  "problem-list": "problem-list",
  list: "problem-list",
};

/** `envType` on links to a problem opened from inside a list. */
const ENV_KINDS: Record<string, ListRef["kind"]> = {
  "study-plan-v2": "study-plan",
  "problem-list-v2": "problem-list",
};

/** Reads a pasted LeetCode list link, with or without https://. Null if it isn't one. */
export function parseListLink(link: string): ListRef | null {
  const text = link.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.hostname !== "leetcode.com" && url.hostname !== "www.leetcode.com") return null;

  const [page, pathSlug] = url.pathname.split("/").filter(Boolean);
  const query = url.searchParams;
  let kind: ListRef["kind"] | undefined;
  let slug: string | null | undefined;
  if (page === "problems") {
    kind = ENV_KINDS[query.get("envType") ?? ""];
    slug = query.get("envId");
  } else if (page === "problemset") {
    kind = "problem-list";
    slug = query.get("listId");
  } else if (page && Object.hasOwn(PATH_KINDS, page)) {
    kind = PATH_KINDS[page];
    slug = pathSlug ?? (page === "list" ? query.get("selectedList") : null);
  }
  return kind && slug && /^[\w-]+$/.test(slug) ? { kind, slug } : null;
}

/** A list couldn't be loaded. The message is shown to the user as is. */
export class ListError extends Error {}

const NOT_FOUND = "List not found. It may be private or deleted.";
const EMPTY = "That list is empty or needs LeetCode Premium.";
const UNREACHABLE = "Couldn't load the list from LeetCode. Check your connection and try again.";

const GRAPHQL_URL = "https://leetcode.com/graphql/";
const TIMEOUT_MS = 15_000;
const PAGE_SIZE = 100;

const PLAN_QUERY = `query($slug: String!) {
  studyPlanV2Detail(planSlug: $slug) { name planSubGroups { questions { titleSlug } } }
}`;
const DETAIL_QUERY = `query($slug: String!) { favoriteDetailV2(favoriteSlug: $slug) { name } }`;
const QUESTIONS_QUERY = `query($slug: String!, $limit: Int, $skip: Int) {
  favoriteQuestionList(favoriteSlug: $slug, limit: $limit, skip: $skip) {
    hasMore
    questions { titleSlug }
  }
}`;

interface Question {
  titleSlug: string;
}
interface PlanData {
  studyPlanV2Detail: { name: string; planSubGroups: { questions: Question[] }[] } | null;
}
interface DetailData {
  favoriteDetailV2: { name: string } | null;
}
interface QuestionsData {
  favoriteQuestionList: { hasMore: boolean; questions: Question[] } | null;
}

/** Downloads a list's name and problem slugs. Throws ListError if it can't. */
export async function fetchList(ref: ListRef): Promise<ProblemList> {
  const { name, slugs } = await (ref.kind === "study-plan" ? fetchPlan : fetchFavorite)(ref.slug);
  if (slugs.length === 0) throw new ListError(EMPTY);
  return { kind: ref.kind, slug: ref.slug, name, slugs };
}

async function fetchPlan(slug: string) {
  const { studyPlanV2Detail: plan } = await query<PlanData>(PLAN_QUERY, { slug });
  if (!plan) throw new ListError(NOT_FOUND);
  const slugs = plan.planSubGroups.flatMap((g) => g.questions.map((q) => q.titleSlug));
  return { name: plan.name, slugs: [...new Set(slugs)] };
}

async function fetchFavorite(slug: string) {
  // A missing list still answers the questions query, with no questions, so check it exists first.
  const { favoriteDetailV2: detail } = await query<DetailData>(DETAIL_QUERY, { slug });
  if (!detail) throw new ListError(NOT_FOUND);

  const slugs = new Set<string>();
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const { favoriteQuestionList: page } = await query<QuestionsData>(QUESTIONS_QUERY, {
      slug,
      limit: PAGE_SIZE,
      skip,
    });
    const before = slugs.size;
    page?.questions.forEach((q) => slugs.add(q.titleSlug));
    // LeetCode sometimes ignores limit and skip, so also stop when a page brings nothing new.
    if (!page?.hasMore || slugs.size === before) break;
  }
  return { name: detail.name, slugs: [...slugs] };
}

async function query<T>(text: string, variables: Record<string, unknown>): Promise<T> {
  try {
    const res = await fetch(GRAPHQL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: text, variables }),
      credentials: "include", // the user's own private lists need their login
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json()) as { data?: T | null; errors?: unknown };
    if (!res.ok || !body.data || body.errors) throw new Error(`LeetCode replied ${res.status}`);
    return body.data;
  } catch (err) {
    throw new ListError(UNREACHABLE, { cause: err });
  }
}
