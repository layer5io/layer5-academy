import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const SUPPORTED_QUESTION_TYPES = new Set([
  "single-answer",
  "multiple-answers",
  "short-answer",
]);

function stripQuotesAndComment(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "";
  }
  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    const endQuote = trimmed.indexOf(quote, 1);
    if (endQuote !== -1) {
      return trimmed.slice(1, endQuote).trim();
    }
  }
  return trimmed.replace(/\s+#.*$/, "").trim();
}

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
 * Parses top-level `questions:` items from YAML frontmatter and validates each
 * question's `type` against SUPPORTED_QUESTION_TYPES.
 */
export function validateQuizContent(markdown, filePath = "<unknown>") {
  const frontMatter = extractFrontMatter(markdown);
  if (!frontMatter) {
    return { checked: false, errors: [] };
  }

  const lines = frontMatter.split("\n");
  const isTestType = lines.some((line) =>
    /^type:\s*["']?test["']?\s*(?:#.*)?$/.test(line.trimEnd()),
  );
  const questionsIdx = lines.findIndex((line) =>
    /^questions:\s*(?:#.*)?$/.test(line.trimEnd()),
  );

  if (!isTestType && questionsIdx === -1) {
    return { checked: false, errors: [] };
  }

  const errors = [];
  if (questionsIdx === -1) {
    errors.push(`${filePath}: test frontmatter is missing 'questions:'`);
    return { checked: true, errors };
  }

  const questions = [];
  let listIndent = null;
  let propIndent = null;
  let current = null;
  let inNestedBlock = false;

  for (let i = questionsIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const indent = line.length - line.trimStart().length;
    if (indent === 0 && !trimmed.startsWith("-")) {
      break;
    }

    if (trimmed.startsWith("- ") || trimmed === "-") {
      if (listIndent === null) {
        listIndent = indent;
      }
      if (indent === listIndent) {
        if (current) {
          questions.push(current);
        }
        current = {
          index: questions.length + 1,
          id: null,
          type: null,
          hasTypeKey: false,
        };
        propIndent = null;
        inNestedBlock = false;

        const rest = trimmed.slice(1).trim();
        const kv = rest.match(/^([A-Za-z0-9_-]+):(.*)$/);
        if (kv) {
          const [, key, rawVal] = kv;
          if (key === "id") {
            current.id = stripQuotesAndComment(rawVal);
          } else if (key === "type") {
            current.hasTypeKey = true;
            current.type = stripQuotesAndComment(rawVal);
          } else if (key === "options" && !rawVal.trim()) {
            inNestedBlock = true;
          }
        }
        continue;
      }
    }

    if (!current) {
      continue;
    }

    if (propIndent === null && indent > listIndent) {
      propIndent = indent;
    }

    if (propIndent !== null && indent === propIndent) {
      inNestedBlock = false;
      const kv = trimmed.match(/^([A-Za-z0-9_-]+):(.*)$/);
      if (kv) {
        const [, key, rawVal] = kv;
        if (key === "id") {
          current.id = stripQuotesAndComment(rawVal);
        } else if (key === "type") {
          current.hasTypeKey = true;
          current.type = stripQuotesAndComment(rawVal);
        } else if (!rawVal.trim()) {
          inNestedBlock = true;
        }
      }
    } else if (propIndent !== null && indent > propIndent) {
      inNestedBlock = true;
    } else if (inNestedBlock && propIndent !== null && indent < propIndent) {
      inNestedBlock = false;
    }
  }

  if (current) {
    questions.push(current);
  }

  if (questions.length === 0) {
    errors.push(`${filePath}: quiz/test must define at least one question`);
    return { checked: true, errors };
  }

  for (const question of questions) {
    const label = question.id
      ? `question ${question.index} (id: ${question.id})`
      : `question ${question.index}`;
    if (!question.hasTypeKey || !question.type) {
      errors.push(
        `${filePath}: ${label} is missing a question type. Supported types: ${[...SUPPORTED_QUESTION_TYPES].join(", ")}.`,
      );
      continue;
    }
    if (!SUPPORTED_QUESTION_TYPES.has(question.type)) {
      errors.push(
        `${filePath}: ${label} has unsupported type '${question.type}'. Supported types: ${[...SUPPORTED_QUESTION_TYPES].join(", ")}.`,
      );
    }
  }

  return { checked: true, questionCount: questions.length, errors };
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

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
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
