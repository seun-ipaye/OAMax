import { describe, expect, it } from "vitest";
import { DEFAULT_TIME_LIMITS } from "../shared/constants";
import type { Problem, ProblemList, Session, SessionConfig, Submission } from "../shared/types";
import {
  advance,
  createSession,
  currentProblem,
  deadlineFor,
  endSession,
  NoProblemsError,
  outcomeFromSubmissions,
  next,
  applySubmission,
  canGoNext,
  NextLockedError,
} from "./session";

const bank: Problem[] = [1, 2, 3, 4, 5].map((id) => ({
  id,
  slug: `p-${id}`,
  title: `P${id}`,
  difficulty: "Medium",
  tags: ["Array"],
  paidOnly: false,
}));

const hard: Problem = { ...bank[0], id: 9, slug: "p-9", difficulty: "Hard" };

const practice: SessionConfig = { mode: "practice", topics: [], difficulties: [] };
const oa: SessionConfig = {
  ...practice,
  mode: "oa",
  questionCount: 3,
  timeLimits: DEFAULT_TIME_LIMITS,
};

describe("createSession", () => {
  it("pre-picks the full set for OA", () => {
    const s = createSession(oa, 1, bank, 0);
    expect(s.queue).toHaveLength(3);
    expect(currentProblem(s)).toBe(s.queue[0]);
  });

  it("uses the configured OA question count, capped by the pool", () => {
    expect(createSession({ ...oa, questionCount: 2 }, 1, bank, 0).queue).toHaveLength(2);
    expect(createSession({ ...oa, questionCount: 10 }, 1, bank, 0).queue).toHaveLength(bank.length);
  });

  it("stays inside the selected list, in both modes", () => {
    const list: ProblemList = {
      kind: "problem-list",
      slug: "x",
      name: "My list",
      slugs: ["p-2", "p-3"],
    };
    const ids = (s: Session) => s.queue.map((p) => p.id).sort();
    expect(ids(createSession({ ...oa, list }, 1, bank, 0))).toEqual([2, 3]);

    let s = createSession({ ...practice, list }, 1, bank, 0, Math.random, "p-4");
    s = advance(s, "skipped", bank, 0);
    expect(ids(s)).toEqual([2, 3]);
    expect(advance(s, "skipped", bank, 0).status).toBe("finished");

    const none = { ...practice, list: { ...list, slugs: ["not-in-bank"] } };
    expect(() => createSession(none, 1, bank, 0)).toThrow("No free problems in My list match");
  });

  it("picks just one problem for practice", () => {
    expect(createSession(practice, 1, bank, 0).queue).toHaveLength(1);
  });

  it("starts on the problem already open when it matches", () => {
    expect(createSession(practice, 1, bank, 0, Math.random, "p-4").queue).toEqual([bank[3]]);
  });

  it("never gives OA the problem already open", () => {
    for (let i = 0; i < 20; i++) {
      const s = createSession({ ...oa, questionCount: 4 }, 1, bank, 0, Math.random, "p-4");
      expect(s.queue.map((p) => p.slug)).not.toContain("p-4");
    }
  });

  it("ignores the open problem when it doesn't match", () => {
    const s = createSession(
      { ...practice, difficulties: ["Hard"] },
      1,
      [...bank, hard],
      0,
      Math.random,
      "p-4",
    );
    expect(s.queue).toEqual([hard]);
    expect(createSession(practice, 1, bank, 0, Math.random, "unknown").queue[0].slug).not.toBe(
      "unknown",
    );
  });

  it("throws when nothing matches", () => {
    expect(() => createSession({ ...practice, topics: ["Nope"] }, 1, bank, 0)).toThrow(
      NoProblemsError,
    );
  });
});

describe("advance", () => {
  it("OA walks the queue, then finishes with a result per problem", () => {
    let s = createSession(oa, 1, bank, 0);
    for (let i = 0; i < 3; i++) s = advance(s, "failed", bank, i + 1);
    expect(s.status).toBe("finished");
    expect(s.results.map((r) => r.problem)).toEqual(s.queue);
    expect(currentProblem(s)).toBeNull();
  });

  it("practice keeps picking unseen problems until the pool runs out", () => {
    let s = createSession(practice, 1, bank, 0);
    while (s.status === "active") s = advance(s, "accepted", bank, 1);
    expect(s.results).toHaveLength(bank.length);
    expect(new Set(s.results.map((r) => r.problem.id)).size).toBe(bank.length);
  });

  it("carries submissions into the result and resets them", () => {
    let s = createSession(practice, 1, bank, 0);
    s = {
      ...s,
      currentSubmissions: [{ slug: s.queue[0].slug, verdict: "Accepted", submittedAt: 5 }],
    };
    expect(outcomeFromSubmissions(s)).toBe("accepted");
    s = advance(s, outcomeFromSubmissions(s), bank, 10);
    expect(s.results[0]).toMatchObject({ outcome: "accepted", startedAt: 0, endedAt: 10 });
    expect(s.results[0].submissions).toHaveLength(1);
    expect(s.currentSubmissions).toEqual([]);
    expect(s.currentStartedAt).toBe(10);
  });
});

describe("endSession", () => {
  it("OA marks the current and unstarted problems skipped", () => {
    let s = createSession(oa, 1, bank, 0);
    s = advance(s, "accepted", bank, 1);
    s = endSession(s, 2);
    expect(s.status).toBe("finished");
    expect(s.results.map((r) => r.outcome)).toEqual(["accepted", "skipped", "skipped"]);
  });

  it("practice only records the current problem", () => {
    const s = endSession(createSession(practice, 1, bank, 0), 1);
    expect(s.results.map((r) => r.outcome)).toEqual(["skipped"]);
  });

  it("keeps an Accepted on the current problem", () => {
    let s = createSession(practice, 1, bank, 0);
    s = {
      ...s,
      currentSubmissions: [{ slug: currentProblem(s)!.slug, verdict: "Accepted", submittedAt: 1 }],
    };
    expect(endSession(s, 2).results.map((r) => r.outcome)).toEqual(["accepted"]);
  });

  it("marks a current problem with only failed submissions as failed", () => {
    let s = createSession(practice, 1, bank, 0);
    s = {
      ...s,
      currentSubmissions: [
        { slug: currentProblem(s)!.slug, verdict: "Wrong Answer", submittedAt: 1 },
      ],
    };
    expect(endSession(s, 2).results.map((r) => r.outcome)).toEqual(["failed"]);
  });

  it("is a no-op on a finished session", () => {
    const s = endSession(createSession(practice, 1, bank, 0), 1);
    expect(endSession(s, 2)).toBe(s);
  });
});

describe("deadlineFor", () => {
  it("uses the current problem's difficulty limit in OA", () => {
    const limits = { Easy: 10, Medium: 20, Hard: 30 };
    let s = createSession({ ...oa, timeLimits: limits }, 1, bank, 1_000);
    expect(deadlineFor(s)).toBe(1_000 + 20 * 60_000);
    s = advance(s, "failed", bank, 5_000);
    expect(deadlineFor(s)).toBe(5_000 + 20 * 60_000);
  });

  it("is null in practice and once finished", () => {
    expect(deadlineFor(createSession(practice, 1, bank, 0))).toBeNull();
    expect(deadlineFor(endSession(createSession(oa, 1, bank, 0), 1))).toBeNull();
  });
});

describe("mode rules", () => {
  const sub = (slug: string, verdict: Submission["verdict"]): Submission => ({
    slug,
    verdict,
    submittedAt: 1,
  });

  it("practice locks Next until an Accepted", () => {
    let s = createSession(practice, 1, bank, 0);
    expect(() => next(s, bank, 1)).toThrow(NextLockedError);

    s = applySubmission(s, sub(s.queue[0].slug, "Wrong Answer"), bank, 1);
    expect(canGoNext(s)).toBe(false);
    expect(s.index).toBe(0);

    s = applySubmission(s, sub(s.queue[0].slug, "Accepted"), bank, 2);
    expect(canGoNext(s)).toBe(true);
    expect(s.index).toBe(0); // practice never auto-advances

    s = next(s, bank, 3);
    expect(s.results[0]).toMatchObject({ outcome: "accepted" });
    expect(s.results[0].submissions).toHaveLength(2);
  });

  it("practice still allows skipping", () => {
    const s = advance(createSession(practice, 1, bank, 0), "skipped", bank, 1);
    expect(s.results[0].outcome).toBe("skipped");
  });

  it("OA moves on after any submission, right or wrong", () => {
    let s = createSession(oa, 1, bank, 0);
    s = applySubmission(s, sub(s.queue[0].slug, "Wrong Answer"), bank, 1);
    expect(s.index).toBe(1);
    s = applySubmission(s, sub(s.queue[1].slug, "Accepted"), bank, 2);
    expect(s.index).toBe(2);
    expect(s.results.map((r) => r.outcome)).toEqual(["failed", "accepted"]);
  });

  it("OA Next without a submission counts as skipped", () => {
    const s = next(createSession(oa, 1, bank, 0), bank, 1);
    expect(s.results[0].outcome).toBe("skipped");
  });

  it("ignores submissions for a different problem", () => {
    const s = createSession(oa, 1, bank, 0);
    expect(applySubmission(s, sub("not-this-one", "Accepted"), bank, 1)).toBe(s);
  });
});
