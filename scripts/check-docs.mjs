import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function markdownFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...markdownFiles(full));
    else if (entry.isFile() && extname(entry.name) === ".md") found.push(full);
  }
  return found;
}

function slugify(heading) {
  return heading
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

function anchorsFor(text) {
  const anchors = new Set();
  const counts = new Map();
  let fence = null;
  for (const line of text.split("\n")) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (!heading) continue;
    const base = slugify(heading[1]);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    anchors.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return anchors;
}

function stripInlineCode(line) {
  return line.replace(/`[^`]*`/g, (match) => " ".repeat(match.length));
}

function targetsIn(line) {
  const targets = [];
  const withoutCode = stripInlineCode(line);
  for (const match of withoutCode.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    targets.push(match[1]);
  }
  for (const match of withoutCode.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
    targets.push(match[1]);
  }
  return targets;
}

const files = [
  ...markdownFiles(root),
  ...["README.md", "apps/portal/README.md"].map((rel) => join(root, rel)),
];
const uniqueFiles = [...new Set(files)].sort();

const anchorCache = new Map();
function anchors(file) {
  if (!anchorCache.has(file)) anchorCache.set(file, anchorsFor(readFileSync(file, "utf8")));
  return anchorCache.get(file);
}

const errors = [];
let checkedLinks = 0;

for (const file of uniqueFiles) {
  const rel = relative(root, file);
  const text = readFileSync(file, "utf8");
  let fence = null;
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;

    for (const target of targetsIn(line)) {
      if (/^(?:https?:|mailto:|tel:|data:)/i.test(target) || target.startsWith("//")) continue;
      checkedLinks += 1;
      const hashIndex = target.indexOf("#");
      const pathPart = hashIndex === -1 ? target : target.slice(0, hashIndex);
      const fragment = hashIndex === -1 ? "" : decodeURIComponent(target.slice(hashIndex + 1));
      const targetFile = pathPart ? resolve(dirname(file), decodeURIComponent(pathPart)) : file;

      if (!existsSync(targetFile)) {
        errors.push(`${rel}:${index + 1}: missing link target '${target}'`);
        continue;
      }
      if (fragment && extname(targetFile) === ".md" && statSync(targetFile).isFile()) {
        if (!anchors(targetFile).has(fragment)) {
          errors.push(`${rel}:${index + 1}: missing anchor '#${fragment}' in '${pathPart || rel}'`);
        }
      }
    }
  }
}

if (errors.length) {
  console.error(`Documentation check failed with ${errors.length} problem(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Documentation check passed: ${uniqueFiles.length} Markdown files, ${checkedLinks} local links and images.`);
