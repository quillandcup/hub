/**
 * Which choices a member picked, read from Kajabi's `answer` and `answerChoice` records however they are tied together (the choice
 * names its answer, the answer lists its choices, both, or the choice names its own question), and the counts-only diagnostics of the
 * `--responses` run. Field names are Kajabi's; every value is invented.
 */
import { describe, expect, it } from "vitest";
import { addChoiceDiagnostics, choiceDiagnostics, formatChoiceDiagnostics, parseSubmission, selectedState } from "@/lib/kajabi/quiz-responses";

type Selected = boolean | string | number | null | undefined;

const answer = (id: string, over: { position: number; type?: string; text?: string | null; choices?: string[] }) => ({
  id,
  type: "answer",
  attributes: { answer: over.text ?? null, fileUrl: null, questionPosition: over.position, questionTitle: `Question ${over.position}`, questionType: over.type ?? "multiple_choice" },
  relationships: { ...(over.choices ? { choices: { data: over.choices.map((c) => ({ id: c, type: "answerChoice" })) } } : {}), result: { data: { id: "5001", type: "result" } } },
});

/** A choice record. `names` is how it is tied: its own question (`question`), its `relationships.answer` (`reverse`). */
const choice = (id: string, title: string, selected: Selected, opts: { answerId?: string; question?: { position: number; type?: string } } = {}) => ({
  id,
  type: "answerChoice",
  attributes: {
    answer: null,
    choiceTitle: title,
    choicePosition: Number(id.replace(/\D/g, "")) || 1,
    choiceImageFileUrl: null,
    ...(selected === undefined ? {} : { selected }),
    ...(opts.question ? { questionPosition: opts.question.position, questionTitle: `Question ${opts.question.position}`, questionType: opts.question.type ?? "multiple_choice" } : {}),
  },
  relationships: { ...(opts.answerId ? { answer: { data: { id: opts.answerId, type: "answer" } } } : {}), result: { data: { id: "5001", type: "result" } } },
});

const doc = (included: unknown[]) => ({
  data: { id: "5001", type: "result", attributes: { contactEmail: "ada.example@example.test", dateSubmittedAt: "2026-05-10T22:38:00.000Z" }, relationships: { quiz: { data: { id: "489124", type: "quiz" } } } },
  included,
});

const labelsOf = (documents: unknown[]) => parseSubmission(documents, "5001")!.answers.map((a) => [a.questionKey, a.optionLabels] as const);

describe("how a choice is tied to its answer", () => {
  it("by the choice's own question: its position says which question it is for", () => {
    const included = [answer("a1", { position: 0 }), choice("c1", "Easy", false, { question: { position: 0 } }), choice("c2", "Hard", true, { question: { position: 0 } })];
    expect(labelsOf([doc(included)])).toEqual([["pos:0", ["Hard"]]]);
  });

  it("by the choice's own relationship to its answer when the choice names no question (reverse link only)", () => {
    const included = [answer("a1", { position: 0 }), choice("c1", "Easy", false, { answerId: "a1" }), choice("c2", "Hard", true, { answerId: "a1" })];
    expect(labelsOf([doc(included)])).toEqual([["pos:0", ["Hard"]]]);
  });

  it("by the answer's list of its choices when the choice names neither (forward link only)", () => {
    const included = [answer("a1", { position: 0, choices: ["c1", "c2"] }), choice("c1", "Easy", true), choice("c2", "Hard", false)];
    expect(labelsOf([doc(included)])).toEqual([["pos:0", ["Easy"]]]);
  });

  it("by both, once", () => {
    const included = [answer("a1", { position: 3, type: "checkboxes", choices: ["c1", "c2"] }), choice("c1", "Easy", true, { answerId: "a1" }), choice("c2", "Hard", true, { answerId: "a1" })];
    expect(labelsOf([doc(included)])).toEqual([["pos:3", ["Easy", "Hard"]]]);
  });

  it("keeps two questions apart when the choices name their answers", () => {
    const included = [
      answer("a1", { position: 0 }),
      answer("a2", { position: 1, type: "checkboxes" }),
      choice("c1", "Easy", true, { answerId: "a1" }),
      choice("c2", "Hard", false, { answerId: "a1" }),
      choice("d1", "Alpha", false, { answerId: "a2" }),
      choice("d2", "Beta", true, { answerId: "a2" }),
    ];
    expect(labelsOf([doc(included)])).toEqual([["pos:0", ["Easy"]], ["pos:1", ["Beta"]]]);
  });

  it("leaves a choice that names no question and has no link alone", () => {
    expect(parseSubmission([doc([answer("a1", { position: 0 }), choice("c1", "Easy", true)])], "5001")).toBeNull();
  });
});

describe("what `selected` says", () => {
  it("reads true, false, and strings or numbers that mean them, strictly", () => {
    expect(["true", "TRUE", " 1 ", 1, true].map(selectedState)).toEqual(Array(5).fill("yes"));
    expect(["false", "0", 0, false].map(selectedState)).toEqual(Array(4).fill("no"));
    expect([undefined, null, "", "yes", "maybe", 2, {}].map(selectedState)).toEqual(Array(7).fill("missing"));
  });

  it("picks a choice whose `selected` is the string true or the number 1", () => {
    const included = [answer("a1", { position: 0 }), choice("c1", "Easy", "true", { answerId: "a1" }), choice("c2", "Hard", 0, { answerId: "a1" }), choice("c3", "Both", 1, { answerId: "a1" })];
    expect(labelsOf([doc(included)])).toEqual([["pos:0", ["Easy", "Both"]]]);
  });

  it("records nothing when `selected` is missing everywhere: no pick is guessed", () => {
    const included = [answer("a1", { position: 0, choices: ["c1", "c2"] }), choice("c1", "Easy", undefined, { answerId: "a1" }), choice("c2", "Hard", null, { answerId: "a1" })];
    expect(parseSubmission([doc(included)], "5001")!.answers).toEqual([]);
  });

  it("records nothing when `selected` is false everywhere, even though the answer lists every choice", () => {
    const included = [answer("a1", { position: 0, choices: ["c1", "c2"] }), choice("c1", "Easy", false, { answerId: "a1" }), choice("c2", "Hard", false, { answerId: "a1" })];
    expect(parseSubmission([doc(included)], "5001")!.answers).toEqual([]);
  });

  it("does not take the choices an answer lists as what was picked", () => {
    const included = [answer("a1", { position: 0, choices: ["c1", "c2"] }), choice("c1", "Easy", undefined), choice("c2", "Hard", undefined)];
    expect(parseSubmission([doc(included)], "5001")!.answers).toEqual([]);
  });

  it("keeps what the answer's own text says when no choice says it was picked", () => {
    const included = [answer("a1", { position: 0, text: "Hard", choices: ["c1", "c2"] }), choice("c1", "Easy", undefined, { answerId: "a1" }), choice("c2", "Hard", undefined, { answerId: "a1" })];
    expect(labelsOf([doc(included)])).toEqual([["pos:0", ["Hard"]]]);
  });
});

describe("choiceDiagnostics", () => {
  const checkboxes = [
    answer("a1", { position: 0, type: "checkboxes", choices: ["c1", "c2"] }),
    choice("c1", "Easy", "true", { answerId: "a1" }),
    choice("c2", "Hard", undefined),
  ];
  const single = [answer("a2", { position: 1, text: "Hard" }), choice("d1", "Easy", false, { question: { position: 1 } }), choice("d2", "Hard", false, { question: { position: 1 } })];

  it("counts, per question type, what the records say, with no value in it", () => {
    const docs = [doc([...checkboxes, ...single])];
    const diag = choiceDiagnostics(docs, parseSubmission(docs, "5001"));
    expect(diag.checkboxes).toEqual({
      answers: 1,
      choiceRecords: 2,
      selectedTrue: 1,
      selectedFalse: 0,
      selectedMissing: 1,
      selectedOtherTypes: { string: 1 },
      answersWithChoicesRelationship: 1,
      choicesRelationshipListsEvery: 1,
      choicesRelationshipListsFewer: 0,
      answersWithText: 0,
      choicesLinkedToAnswer: 1,
      answersWithNoSelection: 0,
    });
    expect(diag.multiple_choice).toMatchObject({ answers: 1, choiceRecords: 2, selectedFalse: 2, answersWithText: 1, choicesLinkedToAnswer: 0, answersWithNoSelection: 0 });
    expect(JSON.stringify(diag)).not.toMatch(/Easy|Hard|ada\.example|Question/);
  });

  it("counts an answer whose list names fewer choices than the question has, and an unreadable submission as no selection", () => {
    const included = [answer("a1", { position: 0, choices: ["c1"] }), choice("c1", "Easy", true, { answerId: "a1" }), choice("c2", "Hard", false, { answerId: "a1" })];
    const diag = choiceDiagnostics([doc(included)], null);
    expect(diag.multiple_choice).toMatchObject({ choicesRelationshipListsFewer: 1, choicesRelationshipListsEvery: 0, answersWithNoSelection: 1 });
  });

  it("ignores questions that are not choices, and totals across submissions into printable lines", () => {
    const text = answer("a9", { position: 2, type: "short_answer", text: "Some words." });
    const docs = [doc([...checkboxes, text])];
    const total = {};
    addChoiceDiagnostics(total, choiceDiagnostics(docs, parseSubmission(docs, "5001")));
    addChoiceDiagnostics(total, choiceDiagnostics(docs, parseSubmission(docs, "5001")));
    expect(Object.keys(total)).toEqual(["checkboxes"]);
    const [line] = formatChoiceDiagnostics(total);
    expect(line).toContain('"checkboxes": 2 answers, 4 choice records (selected true 2, false 0, missing 2; not boolean: 2 string)');
    expect(line).not.toMatch(/Easy|Hard|Some words/);
    expect(formatChoiceDiagnostics({})).toEqual(["choice questions: none seen"]);
  });
});
