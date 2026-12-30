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
    assert.match(result.errors[0], /course[/\\]quiz\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("all quiz and test files in content/ pass validation", () => {
  const result = validateContentDirectory(join(repoRoot, "content"), repoRoot);
  assert.ok(result.checkedFiles > 0);
  assert.deepEqual(result.errors, []);
});

test("rejects quoted trailing whitespace and decodes YAML escapes", () => {
  const trailingSpaceMd = `---
type: "test"
questions:
  - id: "q1"
    type: "short-answer "
---
`;
  const trailingRes = validateQuizContent(trailingSpaceMd, "quiz.md");
  assert.equal(trailingRes.errors.length, 1);
  assert.match(trailingRes.errors[0], /unsupported type 'short-answer '/);

  const unicodeEscapeMd = `---
type: "test"
questions:
  - id: "q1"
    type: "short\\u002danswer"
---
`;
  const unicodeRes = validateQuizContent(unicodeEscapeMd, "quiz.md");
  assert.deepEqual(unicodeRes.errors, []);
});

test("supports YAML flow sequences on questions", () => {
  const validFlowMd = `---
type: "test"
questions: [{id: q1, text: "Example?", type: short-answer}]
---
`;
  const validRes = validateQuizContent(validFlowMd, "quiz.md");
  assert.equal(validRes.checked, true);
  assert.equal(validRes.questionCount, 1);
  assert.deepEqual(validRes.errors, []);

  const invalidFlowMd = `---
type: "test"
questions:
  [
    {id: "q1", type: "true-false"},
  ]
---
`;
  const invalidRes = validateQuizContent(invalidFlowMd, "quiz.md");
  assert.equal(invalidRes.errors.length, 1);
  assert.match(invalidRes.errors[0], /unsupported type 'true-false'/);
});

test("ignores block scalar bodies when parsing question fields", () => {
  const blockBeforeTypeMd = `---
type: "test"
questions:
  - id: "q1"
    text: |
      Some explanation mentioning
      type: "single-answer"
    type: "short-answer"
---
`;
  assert.deepEqual(validateQuizContent(blockBeforeTypeMd, "quiz.md").errors, []);

  const blockFirstWithoutTypeMd = `---
type: "test"
questions:
  - text: |
      id: "fake"
      type: "single-answer"
    id: "q1"
    marks: 1
---
`;
  const missingRes = validateQuizContent(blockFirstWithoutTypeMd, "quiz.md");
  assert.equal(missingRes.errors.length, 1);
  assert.match(missingRes.errors[0], /missing a question type/);
});

test("validates quizzes with quoted top-level keys", () => {
  const quotedMistypedMd = `---
"type": test
"questions":
  - "id": "q1"
    "type": short_answer
---
`;
  const mistypedRes = validateQuizContent(quotedMistypedMd, "quoted/quiz.md");
  assert.equal(mistypedRes.checked, true);
  assert.equal(mistypedRes.errors.length, 1);
  assert.match(mistypedRes.errors[0], /unsupported type 'short_answer'/);

  const quotedValidMd = `---
'type': 'test'
'questions':
  - 'id': 'q1'
    'type': 'short-answer'
---
`;
  const validRes = validateQuizContent(quotedValidMd, "quoted/valid.md");
  assert.equal(validRes.checked, true);
  assert.equal(validRes.questionCount, 1);
  assert.deepEqual(validRes.errors, []);
});

test("supports block sequences containing flow mappings", () => {
  const validBlockFlowMd = `---
type: test
questions:
  - {id: q1, type: short-answer}
  - {id: q2, type: single-answer}
---
`;
  const validRes = validateQuizContent(validBlockFlowMd, "flow/quiz.md");
  assert.equal(validRes.checked, true);
  assert.equal(validRes.questionCount, 2);
  assert.deepEqual(validRes.errors, []);

  const invalidBlockFlowMd = `---
type: test
questions:
  - {id: q1, type: short_answer}
  - {id: q2, text: "No type"}
---
`;
  const invalidRes = validateQuizContent(invalidBlockFlowMd, "flow/bad.md");
  assert.equal(invalidRes.checked, true);
  assert.equal(invalidRes.errors.length, 2);
  assert.match(
    invalidRes.errors[0],
    /question 1 \(id: q1\) has unsupported type 'short_answer'/,
  );
  assert.match(
    invalidRes.errors[1],
    /question 2 \(id: q2\) is missing a question type/,
  );
});

test("reports malformed YAML frontmatter", () => {
  const brokenYamlMd = `---
type: test
questions:
  - id: [unterminated
---
`;
  const res = validateQuizContent(brokenYamlMd, "broken/yaml.md");
  assert.equal(res.checked, true);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0], /invalid YAML frontmatter/);
});

test("matches Hugo frontmatter boundaries with BOM, leading blanks, and delimiter whitespace", () => {
  const cases = [
    "\uFEFF---\ntype: test\nquestions:\n  - id: q1\n    type: short_answer\n---\n",
    "\n\n---\ntype: test\nquestions:\n  - id: q1\n    type: short_answer\n---\n",
    "---   \ntype: test\nquestions:\n  - id: q1\n    type: short_answer\n---\n",
    "---\ntype: test\nquestions:\n  - id: q1\n    type: short_answer\n---\t \n",
  ];
  for (const md of cases) {
    const res = validateQuizContent(md, "boundary/quiz.md");
    assert.equal(res.checked, true);
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /unsupported type 'short_answer'/);
  }
});

test("resolves YAML merge keys and case-insensitive top-level keys like Hugo", () => {
  const mergeKeyValidMd = `---
type: test
defaults: &defaults
  type: short-answer
questions:
  - <<: *defaults
    id: q1
---
`;
  const mergeRes = validateQuizContent(mergeKeyValidMd, "merge/quiz.md");
  assert.equal(mergeRes.checked, true);
  assert.equal(mergeRes.questionCount, 1);
  assert.deepEqual(mergeRes.errors, []);

  const casedTopLevelMd = `---
Type: test
Questions:
  - id: q1
    type: short-answer
  - id: q2
    type: short_answer
---
`;
  const casedRes = validateQuizContent(casedTopLevelMd, "cased/quiz.md");
  assert.equal(casedRes.checked, true);
  assert.equal(casedRes.errors.length, 1);
  assert.match(casedRes.errors[0], /unsupported type 'short_answer'/);
});
