/**
 * An attempt's answers are joined to the Hub's questions one to one, and the importer never drops one: what is stored plus what is kept
 * unlinked plus what is counted as unreadable or gone is every answer given. Invented data; the first case is a real shape (a quiz
 * edited after the answer: a question inserted, another reworded, a file answer with a placeholder position).
 */
import { describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { claimAnswers } from "@/lib/data/quizzes";
import { answersToJson, type StoredAnswer } from "@/lib/kajabi/quiz-responses";
import { importKajabiQuizResponses } from "@/lib/courses/quiz-response-import";
import { courseRow, lessonRow } from "../helpers/course-fixtures";

const COURSE = "crs_AAAAAAAAAAA1";
const LESSON = "les_AAAAAAAAAAA1";
const ADA = "mbr_AAAAAAAAAAA1";

const answer = (position: number, over: Partial<StoredAnswer>): StoredAnswer => ({ questionKey: `pos:${position}`, prompt: null, text: null, optionKeys: [], optionLabels: [], file: null, position, questionType: null, ...over });
const short = (position: number, prompt: string): StoredAnswer => answer(position, { prompt, text: `words ${position}`, questionType: "short_answer" });

async function build(answers: StoredAnswer[]) {
  const data = new InMemoryDataset({
    courses: [courseRow({ id: COURSE, slug: "academy", title: "Academy", source: "kajabi", source_key: "course-k" })],
    courseLessons: [lessonRow({ id: LESSON, course_id: COURSE, title: "Reflection", source: "kajabi", source_key: "kl-1" })],
    members: [{ id: ADA, name: "Ada Example", email: "ada@example.test" }],
    courseAccess: [{ member_id: ADA, course_id: COURSE, starts_at: "2020-01-01T00:00:00.000Z", ends_at: null, origin: "purchase" } as never],
    kajabiQuizResponses: [{ quiz_kajabi_id: "489121", submission_key: "5001", course_kajabi_id: "course-k", email: "ada@example.test", submitted_at: "2026-05-10T22:38:00.000Z", answers: answersToJson(answers) as never, content_hash: "h", captured_at: "2027-01-01T00:00:00.000Z", deleted_at: null }],
  });
  const repos = createInMemoryRepos(data);
  const open = (key: string, prompt: string) => ({ sourceKey: key, prompt, kind: "short_answer" as const, allowsMultiple: false, options: [] });
  await repos.quizzes.syncImportedQuiz(LESSON, {
    sourceKey: "489121",
    passingPercent: null,
    hideAnswers: false,
    questions: [
      open("e-1", "Share your feelings about this lesson"),
      { sourceKey: "e-2", prompt: "Pick one", kind: "choice", graded: false, allowsMultiple: false, options: [{ sourceKey: "o-1", label: "Yes", isCorrect: false }, { sourceKey: "o-2", label: "No", isCorrect: false }] },
      open("e-3", "How is your energy level?"),
      open("e-4", "What are you currently most excited about?"),
      { sourceKey: "e-5", prompt: "Upload your plan", kind: "file_upload", allowsMultiple: false, options: [] },
    ],
  });
  return { data, repos };
}

const deps = () => ({ copyFile: vi.fn(async () => true), randomId: () => "00000000-0000-4000-8000-000000000001" });

describe("an attempt to a quiz edited after it was answered", () => {
  const given = [
    short(0, "Share your feelings about this lesson"),
    short(1, "How confident are you right now?"),
    short(2, "How is your energy level?"),
    short(3, "What are you currently worried about?"),
    short(4, "What are you currently most excited about?"),
    answer(1073741826, { prompt: "Upload something else", questionType: "file_upload", file: { name: "plan.pdf", bytes: 10, sourceUrl: "https://x.test/p", storagePath: "kajabi-import/489121/5001/plan.pdf", copyFailure: null } }),
  ];

  it("stores the three exact answers, keeps the other three with their own wording, and loses none", async () => {
    const { repos } = await build(given);
    const { courses } = await importKajabiQuizResponses(repos, deps());
    expect(courses[0].answers).toEqual({ imported: 3, unlinked: 3, questionGone: 0, unreadable: 0 });
    const quiz = (await repos.quizzes.quizOfLesson(LESSON))!;
    const [attempt] = await repos.quizzes.attemptsOf(ADA, quiz.id);
    const stored = await repos.quizzes.answersOf(attempt.id);
    const questions = await repos.quizzes.questionsOf(quiz.id);
    expect(stored.map((a) => [questions.find((x) => x.id === a.questionId)!.sourceKey, a.promptSnapshot]).sort()).toEqual([
      ["e-1", "Share your feelings about this lesson"],
      ["e-3", "How is your energy level?"],
      ["e-4", "What are you currently most excited about?"],
    ]);
    expect(attempt.unlinkedAnswers.map((u) => u.prompt)).toEqual(["How confident are you right now?", "What are you currently worried about?", "Upload something else"]);
    // Every answer given is accounted for: stored rows + unlinked entries.
    expect(stored.length + attempt.unlinkedAnswers.length).toBe(given.length);
    expect(courses[0].answers.imported + courses[0].answers.unlinked).toBe(stored.length + attempt.unlinkedAnswers.length);
  });
});

describe("the repository never drops an answer", () => {
  const take = (questionId: string, text: string) => ({ questionId, selectedOptionIds: [], isCorrect: null, answerText: text, file: null, promptSnapshot: `Prompt ${text}` });

  it("keeps the first answer for a question and moves the later ones to the unlinked answers", () => {
    const result = claimAnswers({
      quizId: "q",
      memberId: ADA,
      sourceKey: "s",
      submittedAt: null,
      answers: [take("qques_1", "first"), take("qques_2", "second"), { ...take("qques_1", "third"), fallback: { position: 3, prompt: "Prompt third", kind: "short_answer", text: "third", labels: [], file: null } }, take("qques_1", "fourth")],
      unlinked: [{ position: 9, prompt: "Old", kind: "short_answer", text: "old", labels: [], file: null }],
    });
    expect(result.answers.map((a) => a.answerText)).toEqual(["first", "second"]);
    expect(result.moved).toBe(2);
    expect(result.unlinked.map((u) => [u.position, u.text])).toEqual([[9, "old"], [3, "third"], [0, "fourth"]]);
    expect(result.answers.length + result.unlinked.length - 1).toBe(4);
  });

  it("stores such an attempt with every answer either on a question or unlinked", async () => {
    const { repos, data } = await build([]);
    const quiz = (await repos.quizzes.quizOfLesson(LESSON))!;
    const [q1, q2] = await repos.quizzes.questionsOf(quiz.id);
    await repos.quizzes.importAttempt({ quizId: quiz.id, memberId: ADA, sourceKey: "dup", submittedAt: null, answers: [take(q1.id, "kept"), take(q1.id, "also given"), take(q2.id, "other")] });
    const [attempt] = data.quizAttempts.filter((a) => a.source_key === "dup");
    expect(data.quizAttemptAnswers.filter((a) => a.attempt_id === attempt.id).map((a) => a.answer_text)).toEqual(["kept", "other"]);
    expect(JSON.stringify(attempt.unlinked_answers)).toContain("also given");
  });
});
