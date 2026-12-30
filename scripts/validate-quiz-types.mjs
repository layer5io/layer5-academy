import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

export const SUPPORTED_QUESTION_TYPES = new Set([
  "single-answer",
  "multiple-answers",
  "short-answer",
]);

function extractFrontMatter(markdown) {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return null;
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  const eofEndIdx = normalized.endsWith("\n---") ? normalized.length - 4 : -1;
  const closeIdx = endIdx !== -1 ? endIdx : eofEndIdx;
  if (closeIdx === -1) {
    return null;
  }
  return normalized.slice(4, closeIdx);
}

/**
 * Parses top-level `questions` items from YAML frontmatter and validates each
 * question's `type` against SUPPORTED_QUESTION_TYPES.
 */
export function validateQuizContent(markdown, filePath = "<unknown>") {
  const frontMatter = extractFrontMatter(markdown);
  if (frontMatter === null || !frontMatter.trim()) {
    return { checked: false, errors: [] };
  }

  let data;
  try {
    data = parseYaml(frontMatter);
  } catch (err) {
    return {
      checked: true,
      errors: [`${filePath}: invalid YAML frontmatter: ${err.message}`],
    };
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { checked: false, errors: [] };
  }

  const isTestType = data.type === "test";
  const hasQuestionsKey = Object.hasOwn(data, "questions");

  if (!isTestType && !hasQuestionsKey) {
    return { checked: false, errors: [] };
  }

  const errors = [];
  if (!hasQuestionsKey) {
    errors.push(`${filePath}: test frontmatter is missing 'questions:'`);
    return { checked: true, errors };
  }

  const rawQuestions = data.questions;
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    errors.push(`${filePath}: quiz/test must define at least one question`);
    return { checked: true, errors };
  }

  for (let idx = 0; idx < rawQuestions.length; idx++) {
    const item = rawQuestions[idx];
    const index = idx + 1;

    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(
        `${filePath}: question ${index} is missing a question type. Supported types: ${[...SUPPORTED_QUESTION_TYPES].join(", ")}.`,
      );
      continue;
    }

    const id =
      typeof item.id === "string" || typeof item.id === "number"
        ? String(item.id)
        : null;
    const label = id ? `question ${index} (id: ${id})` : `question ${index}`;

    const hasTypeKey = Object.hasOwn(item, "type");
    const questionType = item.type;

    if (
      !hasTypeKey ||
      questionType === null ||
      questionType === undefined ||
      questionType === ""
    ) {
      errors.push(
        `${filePath}: ${label} is missing a question type. Supported types: ${[...SUPPORTED_QUESTION_TYPES].join(", ")}.`,
      );
      continue;
    }

    if (
      typeof questionType !== "string" ||
      !SUPPORTED_QUESTION_TYPES.has(questionType)
    ) {
      errors.push(
        `${filePath}: ${label} has unsupported type '${String(questionType)}'. Supported types: ${[...SUPPORTED_QUESTION_TYPES].join(", ")}.`,
      );
    }
  }

  return { checked: true, questionCount: rawQuestions.length, errors };
}

function collectMarkdownFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(fullPath);
    }
  }
  return results;
}

export function validateContentDirectory(contentDir, repoRoot = contentDir) {
  const files = collectMarkdownFiles(contentDir).sort();
  let checkedFiles = 0;
  let checkedQuestions = 0;
  const errors = [];

  for (const file of files) {
    const relPath = relative(repoRoot, file);
    const result = validateQuizContent(readFileSync(file, "utf8"), relPath);
    if (result.checked) {
      checkedFiles++;
      checkedQuestions += result.questionCount ?? 0;
      errors.push(...result.errors);
    }
  }

  return { checkedFiles, checkedQuestions, errors };
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain =
      realpathSync(fileURLToPath(import.meta.url)) ===
      realpathSync(process.argv[1]);
  } catch {
    isMain = false;
  }
}
if (isMain) {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const contentDir = join(repoRoot, "content");
  const { checkedFiles, checkedQuestions, errors } = validateContentDirectory(
    contentDir,
    repoRoot,
  );

  if (errors.length > 0) {
    console.error("Quiz question type validation failed:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `Validated ${checkedQuestions} questions across ${checkedFiles} quiz/test files.`,
  );
}
