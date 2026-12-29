import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const SUPPORTED_QUESTION_TYPES = new Set([
  "single-answer",
  "multiple-answers",
  "short-answer",
]);

function decodeDoubleQuotedEscapes(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\" || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const esc = raw[++i];
    switch (esc) {
      case "0":
        out += "\0";
        break;
      case "a":
        out += "\x07";
        break;
      case "b":
        out += "\b";
        break;
      case "t":
      case "\t":
        out += "\t";
        break;
      case "n":
        out += "\n";
        break;
      case "v":
        out += "\v";
        break;
      case "f":
        out += "\f";
        break;
      case "r":
        out += "\r";
        break;
      case "e":
        out += "\x1b";
        break;
      case " ":
      case '"':
      case "/":
      case "\\":
        out += esc;
        break;
      case "N":
        out += "\u0085";
        break;
      case "_":
        out += "\u00a0";
        break;
      case "L":
        out += "\u2028";
        break;
      case "P":
        out += "\u2029";
        break;
      case "x": {
        const hex = raw.slice(i + 1, i + 3);
        if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          i += 2;
        } else {
          out += esc;
        }
        break;
      }
      case "u": {
        const hex = raw.slice(i + 1, i + 5);
        if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          i += 4;
        } else {
          out += esc;
        }
        break;
      }
      case "U": {
        const hex = raw.slice(i + 1, i + 9);
        if (/^[0-9A-Fa-f]{8}$/.test(hex)) {
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          i += 8;
        } else {
          out += esc;
        }
        break;
      }
      default:
        out += esc;
        break;
    }
  }
  return out;
}

function stripInlineComment(raw) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && raw[i + 1] === "'") {
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) {
      if (!(inDouble && raw[i - 1] === "\\")) {
        inDouble = !inDouble;
      }
    } else if (
      ch === "#" &&
      !inSingle &&
      !inDouble &&
      (i === 0 || /\s/.test(raw[i - 1]))
    ) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

function parseYamlScalar(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "";
  }
  const quote = trimmed[0];
  if (quote === '"') {
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === "\\") {
        i++;
        continue;
      }
      if (trimmed[i] === '"') {
        return decodeDoubleQuotedEscapes(trimmed.slice(1, i));
      }
    }
  }
  if (quote === "'") {
    let out = "";
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === "'") {
        if (trimmed[i + 1] === "'") {
          out += "'";
          i++;
          continue;
        }
        return out;
      }
      out += trimmed[i];
    }
  }
  return stripInlineComment(trimmed).trim();
}

function isBlockScalarHeader(rawValue) {
  const cleaned = stripInlineComment(rawValue).trim();
  return /^[|>](?:[+-]\d*|\d+[+-]?)?$/.test(cleaned);
}

function splitTopLevelFlowEntries(innerText) {
  const entries = [];
  let start = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < innerText.length; i++) {
    const ch = innerText[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && innerText[i + 1] === "'") {
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) {
      if (!(inDouble && innerText[i - 1] === "\\")) {
        inDouble = !inDouble;
      }
    } else if (!inSingle && !inDouble) {
      if (ch === "{") {
        braceDepth++;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === "[") {
        bracketDepth++;
      } else if (ch === "]") {
        bracketDepth = Math.max(0, bracketDepth - 1);
      } else if (ch === "," && braceDepth === 0 && bracketDepth === 0) {
        const chunk = innerText.slice(start, i).trim();
        if (chunk) {
          entries.push(chunk);
        }
        start = i + 1;
      }
    }
  }

  const tail = innerText.slice(start).trim();
  if (tail) {
    entries.push(tail);
  }
  return entries;
}

function parseFlowQuestionObject(entryText, index) {
  const question = { index, id: null, type: null, hasTypeKey: false };
  const trimmed = entryText.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return question;
  }

  const fields = splitTopLevelFlowEntries(trimmed.slice(1, -1));
  for (const field of fields) {
    const colonIdx = field.indexOf(":");
    if (colonIdx === -1) {
      continue;
    }
    const key = parseYamlScalar(field.slice(0, colonIdx));
    const rawVal = field.slice(colonIdx + 1);
    if (key === "id") {
      question.id = parseYamlScalar(rawVal);
    } else if (key === "type") {
      question.hasTypeKey = true;
      question.type = parseYamlScalar(rawVal);
    }
  }
  return question;
}

function parseFlowSequenceQuestions(lines, questionsIdx, inlineAfterColon) {
  const chunks = [];
  let started = false;
  let bracketDepth = 0;
  let inSingle = false;
  let inDouble = false;

  const consumeChunk = (rawChunk) => {
    const cleaned = stripInlineComment(rawChunk);
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (ch === "'" && !inDouble) {
        if (inSingle && cleaned[i + 1] === "'") {
          i++;
        } else {
          inSingle = !inSingle;
        }
      } else if (ch === '"' && !inSingle) {
        if (!(inDouble && cleaned[i - 1] === "\\")) {
          inDouble = !inDouble;
        }
      } else if (!inSingle && !inDouble) {
        if (ch === "[") {
          started = true;
          bracketDepth++;
        } else if (ch === "]") {
          bracketDepth--;
          if (started && bracketDepth === 0) {
            chunks.push(cleaned.slice(0, i + 1));
            return true;
          }
        }
      }
    }
    chunks.push(cleaned);
    return false;
  };

  if (!consumeChunk(inlineAfterColon)) {
    for (let i = questionsIdx + 1; i < lines.length; i++) {
      if (consumeChunk(lines[i])) {
        break;
      }
    }
  }

  const flowText = chunks.join("\n").trim();
  const openIdx = flowText.indexOf("[");
  const closeIdx = flowText.lastIndexOf("]");
  if (openIdx === -1 || closeIdx <= openIdx) {
    return [];
  }

  const rawItems = splitTopLevelFlowEntries(flowText.slice(openIdx + 1, closeIdx));
  return rawItems.map((item, idx) => parseFlowQuestionObject(item, idx + 1));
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
  const questionsMatchLineIdx = lines.findIndex((line) =>
    /^questions:/.test(line.trimEnd()),
  );
  const questionsIdx = questionsMatchLineIdx;

  if (!isTestType && questionsIdx === -1) {
    return { checked: false, errors: [] };
  }

  const errors = [];
  if (questionsIdx === -1) {
    errors.push(`${filePath}: test frontmatter is missing 'questions:'`);
    return { checked: true, errors };
  }

  const inlineQuestionsVal = stripInlineComment(
    lines[questionsIdx].slice("questions:".length),
  ).trim();
  const nextNonEmptyLine = lines
    .slice(questionsIdx + 1)
    .find((line) => line.trim() && !line.trim().startsWith("#"));
  const isFlowSequence =
    inlineQuestionsVal.startsWith("[") ||
    (!inlineQuestionsVal && nextNonEmptyLine?.trim().startsWith("["));

  let questions = [];
  if (isFlowSequence) {
    questions = parseFlowSequenceQuestions(
      lines,
      questionsIdx,
      inlineQuestionsVal,
    );
  } else {
    let listIndent = null;
    let propIndent = null;
    let current = null;
    let inNestedBlock = false;
    let blockScalarParentIndent = null;

    for (let i = questionsIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }

      const indent = line.length - line.trimStart().length;
      if (blockScalarParentIndent !== null) {
        if (indent > blockScalarParentIndent) {
          continue;
        }
        blockScalarParentIndent = null;
      }

      if (trimmed.startsWith("#")) {
        continue;
      }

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
            const keyCol = line.indexOf(rest);
            if (keyCol > listIndent) {
              propIndent = keyCol;
            }
            const [, key, rawVal] = kv;
            if (isBlockScalarHeader(rawVal)) {
              blockScalarParentIndent = keyCol;
            } else if (key === "id") {
              current.id = parseYamlScalar(rawVal);
            } else if (key === "type") {
              current.hasTypeKey = true;
              current.type = parseYamlScalar(rawVal);
            } else if (key === "options" && !stripInlineComment(rawVal).trim()) {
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
          if (isBlockScalarHeader(rawVal)) {
            blockScalarParentIndent = indent;
          } else if (key === "id") {
            current.id = parseYamlScalar(rawVal);
          } else if (key === "type") {
            current.hasTypeKey = true;
            current.type = parseYamlScalar(rawVal);
          } else if (!stripInlineComment(rawVal).trim()) {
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
