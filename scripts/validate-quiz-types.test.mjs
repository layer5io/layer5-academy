import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  validateContentDirectory,
  validateQuizContent,
} from "./validate-quiz-types.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("accepts all supported canonical question types", () => {
  const markdown = `---
title: "Sample Quiz"
type: "test"
questions:
  - id: "q1"
    text: "Single choice"
    type: "single-answer"
    options:
      - id: "a"
        text: "Yes"
        isCorrect: true
  - id: "q2"
    text: "Multi choice"
    type: 'multiple-answers'
    options:
      - id: "a"
        text: "One"
        isCorrect: true
      - id: "b"
        text: "Two"
        isCorrect: true
  - id: "q3"
    text: "Short answer"
    type: short-answer # inline comment
    correctAnswer: "hostPath"
---
`;
  const result = validateQuizContent(markdown, "sample/quiz.md");
  assert.equal(result.checked, true);
  assert.equal(result.questionCount, 3);
  assert.deepEqual(result.errors, []);
});

test("rejects unsupported or mistyped question types", () => {
  const markdown = `---
title: "Broken Quiz"
type: "test"
questions:
  - id: "q1"
    text: "Wrong singular"
    type: "multiple-answer"
  - id: "q2"
    text: "Wrong underscore"
    type: "short_answer"
  - id: "q3"
    text: "Missing type"
    marks: 1
---
`;
  const result = validateQuizContent(markdown, "broken/quiz.md");
  assert.equal(result.checked, true);
  assert.equal(result.errors.length, 3);
  assert.match(result.errors[0], /unsupported type 'multiple-answer'/);
  assert.match(result.errors[1], /unsupported type 'short_answer'/);
  assert.match(result.errors[2], /missing a question type/);
});

test("ignores non-quiz markdown pages", () => {
  const markdown = `---
title: "Lesson Page"
type: "page"
---

Body content.
`;
  const result = validateQuizContent(markdown, "lesson/_index.md");
  assert.equal(result.checked, false);
  assert.deepEqual(result.errors, []);
});

test("validates temporary directory and reports errors", () => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-validate-"));
  try {
    mkdirSync(join(dir, "course"), { recursive: true });
    writeFileSync(
      join(dir, "course", "quiz.md"),
      `---
type: "test"
questions:
  - id: "q1"
    type: "multiple-answer"
---
`,
    );
    const result = validateContentDirectory(dir, dir);
    assert.equal(result.checkedFiles, 1);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /course\/quiz\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("all quiz and test files in content/ pass validation", () => {
  const result = validateContentDirectory(join(repoRoot, "content"), repoRoot);
  assert.ok(result.checkedFiles > 0);
  assert.deepEqual(result.errors, []);
});
