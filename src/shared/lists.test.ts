import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchList, parseListLink, type ListRef } from "./lists";

const plan = (slug: string): ListRef => ({ kind: "study-plan", slug });
const favorite = (slug: string): ListRef => ({ kind: "problem-list", slug });

describe("parseListLink", () => {
  it.each([
    ["https://leetcode.com/studyplan/top-interview-150/", plan("top-interview-150")],
    ["https://leetcode.com/study-plan/leetcode-75/?progress=abc", plan("leetcode-75")],
    ["https://leetcode.com/problem-list/oizxjoit/", favorite("oizxjoit")],
    ["  leetcode.com/problem-list/oizxjoit  ", favorite("oizxjoit")],
    ["http://www.leetcode.com/problem-list/oizxjoit/?a=1#top", favorite("oizxjoit")],
    ["https://leetcode.com/problem-list/oizxjoit/extra/", favorite("oizxjoit")],
    ["https://leetcode.com/list/xi4ci4ig/", favorite("xi4ci4ig")],
    ["https://leetcode.com/list?selectedList=xi4ci4ig", favorite("xi4ci4ig")],
    ["https://leetcode.com/problemset/all/?listId=wpwgkgt", favorite("wpwgkgt")],
    [
      "https://leetcode.com/problems/two-sum/description/?envType=study-plan-v2&envId=leetcode-75",
      plan("leetcode-75"),
    ],
    [
      "https://leetcode.com/problems/two-sum/?envType=problem-list-v2&envId=oizxjoit",
      favorite("oizxjoit"),
    ],
  ])("reads %s", (link, ref) => {
    expect(parseListLink(link)).toEqual(ref);
  });

  it.each([
    "",
    "blind 75",
    "https://leetcode.com/",
    "https://leetcode.com/problem-list/",
    "https://leetcode.com/problems/two-sum/",
    "https://leetcode.com/problems/two-sum/?envType=daily-question&envId=2026-01-01",
    "https://leetcode.com/constructor/foo/",
    "https://leetcode.cn/studyplan/top-interview-150/",
    "https://leetcode.com.evil.com/problem-list/oizxjoit/",
    "https://neetcode.io/problem-list/oizxjoit/",
  ])("rejects %j", (link) => {
    expect(parseListLink(link)).toBeNull();
  });
});

const questions = (...slugs: string[]) => slugs.map((titleSlug) => ({ titleSlug }));

/** Answers each request in turn with the given GraphQL data. */
function stubReplies(...replies: unknown[]) {
  const mock = vi.fn<typeof fetch>();
  for (const data of replies) mock.mockResolvedValueOnce(Response.json({ data }));
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchList", () => {
  it("flattens a study plan's groups, without duplicates", async () => {
    const planSubGroups = [{ questions: questions("a", "b") }, { questions: questions("b", "c") }];
    stubReplies({ studyPlanV2Detail: { name: "Plan", planSubGroups } });
    expect(await fetchList(plan("x"))).toEqual({
      ...plan("x"),
      name: "Plan",
      slugs: ["a", "b", "c"],
    });
  });

  it("pages through a problem list until there's no more", async () => {
    const mock = stubReplies(
      { favoriteDetailV2: { name: "Mine" } },
      { favoriteQuestionList: { hasMore: true, questions: questions("a") } },
      { favoriteQuestionList: { hasMore: false, questions: questions("b") } },
    );
    expect(await fetchList(favorite("x"))).toEqual({
      ...favorite("x"),
      name: "Mine",
      slugs: ["a", "b"],
    });
    const skips = mock.mock.calls.map(
      ([, init]) => JSON.parse(init!.body as string).variables.skip,
    );
    expect(skips).toEqual([undefined, 0, 100]);
  });

  it("stops if pages repeat", async () => {
    const page = { favoriteQuestionList: { hasMore: true, questions: questions("a") } };
    stubReplies({ favoriteDetailV2: { name: "Mine" } }, page, page);
    expect((await fetchList(favorite("x"))).slugs).toEqual(["a"]);
  });

  it("says when a list is missing or private", async () => {
    stubReplies({ studyPlanV2Detail: null });
    await expect(fetchList(plan("x"))).rejects.toThrow(/not found.*private/i);
    stubReplies({ favoriteDetailV2: null });
    await expect(fetchList(favorite("x"))).rejects.toThrow(/not found.*private/i);
  });

  it("says when a list has no problems", async () => {
    stubReplies({ studyPlanV2Detail: { name: "Premium", planSubGroups: [] } });
    await expect(fetchList(plan("x"))).rejects.toThrow(/empty/);
  });

  it.each([
    ["offline", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an HTML error page", async () => new Response("<html>", { status: 403 })],
    ["a GraphQL error", async () => Response.json({ errors: [{}], data: null })],
  ])("says when LeetCode can't be reached: %s", async (_, reply) => {
    vi.stubGlobal("fetch", reply);
    await expect(fetchList(plan("x"))).rejects.toThrow(/Couldn't load/);
  });
});
