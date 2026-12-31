#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { spawn } from "node:child_process";
import { isUtf8 } from "node:buffer";
// src/core/history.ts
var VERSION = 1;
var MAX_FILES = 2e5;
function encodeHistory(h) {
	return JSON.stringify({
		v: VERSION,
		repo: h.repo,
		generatedAt: h.generatedAt,
		commits: h.commits.map(({ hash, time }) => [hash, time]),
		files: h.files.map(({ path, changes }) => [path, ...changes.flat()])
	});
}
// src/extractor/parseLog.ts
/** The date is empty or out of range when the commit's own date is malformed. */
var HEADER = /^@([0-9a-f]{40}|[0-9a-f]{64}) (-?\d*)$/;
/** The first raw entry of a commit follows a newline. */
var RAW = /^\n?:(\d{6}) (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([A-Z])$/;
var NUMSTAT = /^(\d+|-)\t(\d+|-)\t/;
/**
* Reads the output of `git log --raw --numstat -z --format=@%H%x20%ct`.
* Chunks may be split anywhere. Throws if the output is cut short.
*/
async function* parseLog(chunks) {
	let commit;
	/** A raw entry waiting for its path, which is the next field. */
	let meta;
	let time = 0;
	for await (const field of splitOnNul(chunks)) {
		if (meta) {
			commit?.raw.push({
				...meta,
				path: decodePath(field)
			});
			meta = void 0;
			continue;
		}
		const text = field.toString();
		const header = HEADER.exec(text);
		if (header) {
			if (commit) yield finish(commit);
			time = toTime(header[2], time);
			commit = {
				hash: header[1],
				time,
				raw: [],
				counts: /* @__PURE__ */ new Map()
			};
			continue;
		}
		if (!commit) unexpected(text);
		const raw = RAW.exec(text);
		if (raw) {
			meta = {
				oldMode: raw[1],
				newMode: raw[2],
				blob: raw[3],
				status: raw[4]
			};
			continue;
		}
		const counts = NUMSTAT.exec(text);
		if (!counts) unexpected(text);
		commit.counts.set(decodePath(field.subarray(counts[0].length)), {
			added: toCount(counts[1]),
			deleted: toCount(counts[2])
		});
	}
	if (meta) throw new Error("git log output ended before a file name");
	if (commit) yield finish(commit);
}
async function* splitOnNul(chunks) {
	let pieces = [];
	for await (const chunk of chunks) {
		let start = 0;
		for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
			pieces.push(chunk.subarray(start, end));
			yield Buffer.concat(pieces);
			pieces = [];
			start = end + 1;
		}
		if (start < chunk.length) pieces.push(chunk.subarray(start));
	}
	if (pieces.length > 0) throw new Error("git log output ended inside a record");
}
/**
* Git names are bytes. In a name that is not UTF-8, bytes above ASCII are
* written as `\xNN`, so that different names stay different.
*/
function decodePath(bytes) {
	if (isUtf8(bytes)) return bytes.toString();
	return Array.from(bytes, (byte) => byte < 128 ? String.fromCharCode(byte) : `\\x${byte.toString(16)}`).join("");
}
/** A missing or unusable date takes the previous commit's time. */
function toTime(text, previous) {
	const time = Number(text);
	return text !== "" && Number.isSafeInteger(time) && time >= 0 ? time : previous;
}
function toCount(text) {
	return text === "-" ? null : Number(text);
}
function finish({ hash, time, raw, counts }) {
	return {
		hash,
		time,
		files: raw.map((entry) => {
			const count = counts.get(entry.path);
			if (!count) throw new Error("git log output has a file without line counts");
			return {
				...entry,
				...count
			};
		})
	};
}
function unexpected(text) {
	throw new Error(`Unexpected git log output: ${JSON.stringify(text.slice(0, 80))}`);
}
// src/extractor/extract.ts
var ExtractError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "ExtractError";
	}
};
var SUBMODULE_MODE = "160000";
var ABSENT_MODE = "000000";
/** How much of git's error output is kept. */
var MAX_STDERR = 4e3;
var NEWLINE = 10;
/** Up to the next space, but without the quote and colon that git may put after it. */
var URL_IN_TEXT = /[a-z0-9+.-]+:\/\/\S*?(?='?:?(?:\s|$))/gi;
/** Inherited variables that would point git at another repository's data. */
var REPO_VARIABLES = [
	"GIT_DIR",
	"GIT_WORK_TREE",
	"GIT_INDEX_FILE",
	"GIT_COMMON_DIR",
	"GIT_OBJECT_DIRECTORY"
];
/** Settings that would otherwise change what `git log` reports. */
var CONFIG = [
	"log.showRoot=true",
	"log.showSignature=false",
	"core.attributesFile=/dev/null",
	"core.bigFileThreshold=512m"
].flatMap((setting) => ["-c", setting]);
var LOG = [
	"log",
	"--first-parent",
	"--diff-merges=first-parent",
	"--reverse",
	"--raw",
	"--numstat",
	"--no-renames",
	"--no-ext-diff",
	"--no-textconv",
	"--no-abbrev",
	"--encoding=UTF-8",
	"--no-relative",
	"-O/dev/null",
	"-z",
	"--format=@%H%x20%ct",
	"HEAD"
];
/** Builds the history of the current branch of a local clone. */
async function extractHistory(repoDir, repoName) {
	if (repoName === "") throw new ExtractError("The repo name is empty");
	await checkRepo(repoDir);
	const git = startGit(repoDir, [...CONFIG, ...LOG]);
	try {
		const { commits, files } = await readLog(repoDir, git.child.stdout);
		await git.done;
		return {
			repo: repoName,
			generatedAt: Math.floor(Date.now() / 1e3),
			commits,
			files
		};
	} catch (error) {
		if (git.child.stdout.readableEnded) await git.done;
		else git.child.kill();
		throw error;
	}
}
async function checkRepo(repoDir) {
	if (await gitText(repoDir, ["rev-parse", "--is-shallow-repository"]).catch((error) => {
		if (!(error instanceof GitExit) || error.message.includes("safe.directory")) throw error;
		throw new ExtractError(`Not a git repository: ${repoDir}\n${error.message}`);
	}) === "true") throw new ExtractError("This is a shallow clone, so most of the history is missing. In GitHub Actions, set \"fetch-depth: 0\" on actions/checkout. Locally, run \"git fetch --unshallow\".");
	await gitText(repoDir, [
		"rev-parse",
		"--verify",
		"--quiet",
		"HEAD"
	]).catch((error) => {
		if (error instanceof GitExit && error.status === 1) throw new ExtractError(`The repository has no commits yet. Make one first: ${repoDir}`);
		throw error;
	});
}
async function readLog(repoDir, output) {
	const commits = [];
	const files = /* @__PURE__ */ new Map();
	for await (const { hash, time, files: changed } of parseLog(output)) {
		const index = commits.push({
			hash,
			time
		}) - 1;
		for (const file of changed) {
			const changes = files.get(file.path);
			const lines = await linesAfter(repoDir, hash, file, changes?.at(-1)?.[1]);
			if (lines === void 0) continue;
			if (changes) changes.push([index, lines]);
			else files.set(file.path, [[index, lines]]);
		}
		if (files.size > 2e5) throw new ExtractError(`The history has more than ${MAX_FILES} files, which is too many`);
	}
	return {
		commits,
		files: Array.from(files, ([path, changes]) => ({
			path,
			changes
		}))
	};
}
/**
* The file's line count after this commit, given its count before.
* `undefined` means there is nothing to record.
*/
async function linesAfter(repoDir, hash, { path, oldMode, newMode, blob, added, deleted }, previous) {
	const isFile = newMode !== ABSENT_MODE && newMode !== SUBMODULE_MODE;
	const wasFile = previous !== void 0 && previous !== -1;
	if (!isFile) return wasFile ? -1 : void 0;
	if (added === null || deleted === null) return -2;
	if (!wasFile || oldMode === SUBMODULE_MODE) return added;
	if (previous === -2) return countLines(repoDir, blob, `${hash}:${path}`);
	return previous + added - deleted;
}
/** Counts lines as numstat does: a last line without a newline still counts. */
async function countLines(repoDir, blob, name) {
	let count = 0;
	let last = NEWLINE;
	const git = startGit(repoDir, [
		"cat-file",
		"blob",
		blob
	]);
	git.child.stdout.on("data", (chunk) => {
		for (let at = chunk.indexOf(NEWLINE); at !== -1; at = chunk.indexOf(NEWLINE, at + 1)) count++;
		last = chunk[chunk.length - 1] ?? last;
	});
	await git.done.catch((error) => {
		throw new ExtractError(`Could not read ${name}\n${error.message}`);
	});
	return last === NEWLINE ? count : count + 1;
}
var GitExit = class extends ExtractError {
	status;
	constructor(status, message) {
		super(message);
		this.status = status;
	}
};
/** The environment, without what would override the repository git is told to use. */
function gitEnv() {
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => !REPO_VARIABLES.includes(name)));
}
/** Runs git directly, never through a shell. */
function startGit(repoDir, args) {
	const env = gitEnv();
	const child = spawn("git", [
		"-C",
		repoDir,
		...args
	], {
		env,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		]
	});
	let stderr = "";
	let isCut = false;
	child.stderr.setEncoding("utf8").on("data", (text) => {
		stderr += text;
		isCut ||= stderr.length > MAX_STDERR;
		stderr = stderr.slice(-4e3);
	});
	const done = new Promise((resolve, reject) => {
		child.on("error", (error) => {
			reject(new ExtractError(`Could not run git: ${error.code === "ENOENT" ? "git is not installed" : error.message}`));
		});
		child.on("close", (status, signal) => {
			if (status === 0) return resolve();
			reject(new GitExit(status, `git ${signal ? `was stopped by ${signal}` : `exited with status ${status}`}\n${(isCut ? stderr.replace(/^[^\n]*/, "") : stderr).trim().replace(URL_IN_TEXT, "<url>")}`));
		});
	});
	done.catch(() => {});
	return {
		child,
		done
	};
}
async function gitText(repoDir, args) {
	const git = startGit(repoDir, args);
	let text = "";
	git.child.stdout.setEncoding("utf8").on("data", (chunk) => {
		text += chunk;
	});
	await git.done;
	return text.trim();
}
// src/extractor/cli.ts
var DEFAULT_OUTPUT = "history.json.gz";
/** `git remote` exits with this status when there is no such remote. */
var NO_SUCH_REMOTE = 2;
var ASK_FOR_REPO = "pass --repo <owner/name>";
var GITHUB_ORIGINS = [
	/^git@github\.com:(.+?)(?:\.git)?$/,
	/^https:\/\/(?:[^/?#]*@)?github\.com\/(.+?)(?:\.git)?$/,
	/^ssh:\/\/git@github\.com\/(.+?)(?:\.git)?$/
];
var REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;
function isRepoName(name) {
	return REPO_NAME.test(name);
}
/** Runs `repo-city` in `cwd` and returns the exit code. */
async function run(argv, cwd) {
	try {
		await writeHistory(argv, cwd);
		return 0;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stderr.write(`repo-city: ${message.trim().replace(/\s*[\r\n]\s*/g, " ")}\n`);
		return 1;
	}
}
async function writeHistory(argv, cwd) {
	const { values } = parseArgs({
		args: [...argv],
		options: {
			out: { type: "string" },
			repo: { type: "string" }
		}
	});
	if (values.repo !== void 0 && !isRepoName(values.repo)) throw new Error("--repo must look like owner/name");
	const history = await extractHistory(cwd, values.repo ?? await originRepo(cwd));
	const data = gzipSync(encodeHistory(history));
	const path = resolve(cwd, values.out ?? DEFAULT_OUTPUT);
	await replaceFile(path, data);
	process.stdout.write(`${history.commits.length} commits, ${history.files.length} files (including deleted)\nWrote ${data.length} bytes to ${path}\n`);
}
/** The GitHub repo that `origin` points to. Never prints the URL: it can hold a token. */
async function originRepo(cwd) {
	const url = await gitText(cwd, [
		"remote",
		"get-url",
		"origin"
	]).catch((error) => {
		if (error instanceof GitExit && error.status === NO_SUCH_REMOTE) throw new Error(`There is no origin remote; ${ASK_FOR_REPO}`);
		throw error;
	});
	for (const pattern of GITHUB_ORIGINS) {
		const name = pattern.exec(url)?.[1];
		if (name !== void 0 && isRepoName(name)) return name;
	}
	throw new Error(`The origin remote is not a GitHub repository; ${ASK_FOR_REPO}`);
}
/** Writes beside the target first, so a failure never leaves a partial file there. */
async function replaceFile(path, data) {
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporary, data, { flag: "wx" });
		await rename(temporary, path);
	} finally {
		await rm(temporary, { force: true });
	}
}
// src/extractor/bin.ts
process.exitCode = await run(process.argv.slice(2), process.cwd());
export {};
