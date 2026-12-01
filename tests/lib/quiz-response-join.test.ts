/**
 * The join of a Kajabi answer to a Hub question (`questionOfAnswer`): by id, else by normalised title in the quiz, ties and near
 * misses by position. Kajabi's answer positions are 0-based and the Hub's `quiz_questions.position` is 1-based. Invented data.
 */
import { describe, expect, it } from "vitest";
import { normTitle, questionOfAnswer } from "@/lib/courses/quiz-response-import";
import type { StoredAnswer } from "@/lib/kajabi/quiz-responses";

const q = (position: number, prompt: string, kind: "choice" | "short_answer" | "file_upload", sourceKey: string | null = null) => ({ id: `qques_${position}`, quizId: "quiz", position, prompt, kind, graded: false, allowsMultiple: false, sourceKey, options: [] });
const answer = (position: number | null, over: Partial<StoredAnswer>): StoredAnswer => ({ questionKey: position === null ? "x" : `pos:${position}`, prompt: null, text: null, optionKeys: [], optionLabels: [], file: null, position, questionType: null, ...over });

const questions = [q(1, "What stood out?", "short_answer", "e-1"), q(2, "How did it feel?", "choice", "e-2"), q(3, "Upload your letter", "file_upload", "e-3")];
const idOf = (a: StoredAnswer, qs = questions) => questionOfAnswer(qs, a)?.id ?? null;

describe("questionOfAnswer: by id, then by title", () => {
  it("prefers the editor's id", () => {
    expect(idOf(answer(7, { questionKey: "e-2" }))).toBe("qques_2");
  });

  it("links an answer whose title is the same although its 0-based position is one less than the Hub's", () => {
    expect(idOf(answer(0, { prompt: "What stood out?", questionType: "short_answer" }))).toBe("qques_1");
    expect(idOf(answer(1, { prompt: "How did it feel?", questionType: "multiple_choice" }))).toBe("qques_2");
    expect(idOf(answer(2, { prompt: "Upload your letter", questionType: "file_upload" }))).toBe("qques_3");
  });

  it("links by title wherever the question now sits, even when the position no longer lines up", () => {
    expect(idOf(answer(0, { prompt: "Upload your letter", questionType: "file_upload" }))).toBe("qques_3");
    expect(idOf(answer(9, { prompt: "How did it feel?" }))).toBe("qques_2");
    expect(idOf(answer(null, { prompt: "How did it feel?" }))).toBe("qques_2");
  });

  it("ignores case, spacing, tags and entities in the title", () => {
    expect(idOf(answer(1, { prompt: "  how DID it   feel? " }))).toBe("qques_2");
    expect(idOf(answer(1, { prompt: "<p>How did <strong>it</strong>&nbsp;feel?</p>" }))).toBe("qques_2");
    const withEntities = [q(1, "Rock & roll: what's \"it\"?", "short_answer")];
    expect(idOf(answer(0, { prompt: "<b>Rock &amp; roll: what&#39;s &quot;it&quot;?</b>" }), withEntities)).toBe("qques_1");
    expect(normTitle("A&nbsp;<i>b</i>\n  C")).toBe("a b c");
  });

  it("accepts the type names Kajabi uses: checkboxes and multiple_choice both mean a choice", () => {
    expect(idOf(answer(1, { prompt: "How did it feel?", questionType: "checkboxes" }))).toBe("qques_2");
    expect(idOf(answer(1, { prompt: "How did it feel?", questionType: "multiple_choice" }))).toBe("qques_2");
  });
});

describe("questionOfAnswer: a title used twice", () => {
  const twice = [q(1, "Anything else?", "short_answer"), q(2, "How did it feel?", "choice"), q(3, "anything  else?", "short_answer")];

  it("is told apart by the answer's position + 1", () => {
    expect(idOf(answer(0, { prompt: "Anything else?" }), twice)).toBe("qques_1");
    expect(idOf(answer(2, { prompt: "Anything else?" }), twice)).toBe("qques_3");
  });

  it("is not linked when no question with that title is at that place, or the answer has no position", () => {
    expect(idOf(answer(1, { prompt: "Anything else?" }), twice)).toBeNull();
    expect(idOf(answer(null, { prompt: "Anything else?" }), twice)).toBeNull();
  });

  it("counts only the questions of the kind the answer names", () => {
    const mixed = [q(1, "Pick", "choice"), q(2, "Pick", "short_answer")];
    expect(idOf(answer(0, { prompt: "Pick", questionType: "short_answer" }), mixed)).toBe("qques_2");
  });
});

describe("questionOfAnswer: never a guess", () => {
  it("leaves an edited title unlinked when it is not roughly alike", () => {
    expect(idOf(answer(1, { prompt: "What did you feel while reading?", questionType: "multiple_choice" }))).toBeNull();
    expect(idOf(answer(0, { prompt: "What stood out? (the old wording)", questionType: "short_answer" }))).toBeNull();
  });

  it("links a lightly edited title at the same place when the kind agrees", () => {
    const longer = [q(1, "What stood out to you most in the lesson today?", "short_answer")];
    expect(idOf(answer(0, { prompt: "What stood out to you most in the lesson?", questionType: "short_answer" }), longer)).toBe("qques_1");
  });

  it("does not use the fallback without a kind, with a kind that disagrees, or without a position", () => {
    const longer = [q(1, "What stood out to you most in the lesson today?", "short_answer")];
    const lightly = "What stood out to you most in the lesson?";
    expect(idOf(answer(0, { prompt: lightly }), longer)).toBeNull();
    expect(idOf(answer(0, { prompt: lightly, questionType: "file_upload" }), longer)).toBeNull();
    expect(idOf(answer(null, { prompt: lightly, questionType: "short_answer" }), longer)).toBeNull();
  });

  it("leaves a question that was deleted unlinked, wherever its position would fall", () => {
    expect(idOf(answer(1, { prompt: "A question that is gone", questionType: "short_answer" }))).toBeNull();
    expect(idOf(answer(7, { prompt: "A question that is gone", questionType: "short_answer" }))).toBeNull();
  });

  it("leaves it unlinked when the title is the same but the kind disagrees, or there is no title", () => {
    expect(idOf(answer(1, { prompt: "How did it feel?", questionType: "file_upload" }))).toBeNull();
    expect(idOf(answer(1, { prompt: null }))).toBeNull();
    expect(idOf(answer(1, { prompt: "<p> </p>" }))).toBeNull();
  });

  it("does not link the old 1-based way: the answer at 0-based position 1 is not the Hub's question 1 unless the title agrees", () => {
    expect(idOf(answer(1, { prompt: "What stood out?" }))).toBe("qques_1");
    expect(idOf(answer(1, { prompt: "Something else entirely", questionType: "short_answer" }))).toBeNull();
  });
});
