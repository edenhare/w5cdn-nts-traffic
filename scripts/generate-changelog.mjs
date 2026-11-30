/**
 * @file scripts/generate-changelog.mjs — Build, packaging, or maintenance automation script (generate-changelog.mjs).
 * @project W5CDN NTS Traffic Manager (w5cdn-nts-traffic)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const COMMIT_RE = /^(?<type>[a-z]+)(?:\((?<scope>[^)]+)\))?(?<breaking>!)?:\s*(?<desc>.+)$/;

/**
 * Formats release notes.
 */
export function formatReleaseNotes({ version, repo, commits, prevTag = "", releaseDate }) {
  const dateStr = releaseDate || new Date().toISOString().slice(0, 10);
  const breaking = [];
  const sections = {
    feat: [],
    fix: [],
    perf: [],
    refactor: [],
    docs: [],
    security: [],
    other: [],
  };

  for (const c of commits) {
    const subj = (c.subject || "").trim();
    if (!subj || subj.startsWith("Merge ") || subj.startsWith("chore(release):")) continue;
    const m = COMMIT_RE.exec(subj);
    const shortSha = (c.sha || "").slice(0, 7);
    const shaLink = repo && shortSha ? ` ([\`${shortSha}\`](https://github.com/${repo}/commit/${c.sha}))` : "";
    if (!m || !m.groups) {
      sections.other.push(`- ${subj}${shaLink}`);
      continue;
    }
    const { type, scope, breaking: bang, desc } = m.groups;
    const prefix = scope ? `**${scope}:** ` : "";
    const line = `- ${prefix}${desc}${shaLink}`;
    if (bang || /BREAKING CHANGE:/i.test(c.body || "")) {
      breaking.push(line);
    }
    if (type === "feat") sections.feat.push(line);
    else if (type === "fix") sections.fix.push(line);
    else if (type === "perf") sections.perf.push(line);
    else if (type === "refactor") sections.refactor.push(line);
    else if (type === "docs") sections.docs.push(line);
    else if (type === "security") sections.security.push(line);
    else if (type !== "chore" && type !== "ci" && type !== "test") sections.other.push(line);
  }

  const out = [`## ${version} (${dateStr})`, ""];
  const pushSection = (title, items) => {
    if (!items.length) return;
    out.push(`### ${title}`, "", ...items, "");
  };
  pushSection("Breaking Changes", breaking);
  pushSection("Features", sections.feat);
  pushSection("Bug Fixes", sections.fix);
  pushSection("Security", sections.security);
  pushSection("Performance & Refactoring", [...sections.perf, ...sections.refactor]);
  pushSection("Documentation", sections.docs);
  pushSection("Other Changes", sections.other);

  if (out.length === 2) {
    out.push("- Maintenance release.", "");
  }
  if (repo && prevTag) {
    out.push(`**Full Changelog:** https://github.com/${repo}/compare/${prevTag}...${version}`, "");
  }
  return out.join("\n");
}

/**
 * Gets previous tag.
 * @param toRef — to ref input parameter.
 */
function getPreviousTag(toRef) {
  try {
    return execFileSync("git", ["describe", "--tags", "--abbrev=0", `${toRef}^`], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

/**
 * Reads git commits.
 * @param fromRef — from ref input parameter.
 * @param toRef — to ref input parameter.
 */
function readGitCommits(fromRef, toRef) {
  const range = fromRef ? `${fromRef}..${toRef}` : toRef;
  const raw = execFileSync("git", ["log", range, "--format=%H%x1f%s%x1f%b%x1e"], {
    encoding: "utf-8",
  });
  return raw
    .split("\x1e")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha = "", subject = "", body = ""] = entry.split("\x1f");
      return { sha: sha.trim(), subject: subject.trim(), body: body.trim() };
    });
}

/**
 * Handles main.
 */
function main() {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback = "") => {
    const i = args.indexOf(flag);
    return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
  };
  const version = getArg("--version", "Unreleased");
  const repo = getArg("--repo", "");
  const toRef = getArg("--to", "HEAD");
  const fromRef = getArg("--from", "") || getPreviousTag(toRef);
  const output = getArg("--output", "");
  const notes = formatReleaseNotes({
    version,
    repo,
    prevTag: fromRef,
    commits: readGitCommits(fromRef, toRef),
  });
  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(output, notes, "utf-8");
  } else {
    process.stdout.write(notes);
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  main();
}
