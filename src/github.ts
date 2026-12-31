import { readFileSync } from "node:fs";
import type { PullRequest } from "./git.js";
import { AGAIN, APPROVED, fingerprint, markdown, type Box } from "./report.js";
import { SetupError, type Report } from "./types.js";

const MARKER = "<!-- copy-diff";
/** GitHub takes 65,536 characters in a comment, and 1 MB in a job summary. */
const [COMMENT, SUMMARY] = [60_000, 900_000];
const SHOWN = 50;

/** The pull request that started this GitHub Actions job, if there is one. */
export function currentPullRequest(env: NodeJS.ProcessEnv = process.env): PullRequest | undefined {
  if (!env.GITHUB_EVENT_PATH) return undefined;
  if (env.GITHUB_EVENT_NAME === "pull_request_target") {
    // There, the checked out version is the base branch, so the change itself would not be seen.
    throw new SetupError('Use the "pull_request" trigger. With "pull_request_target", GitHub checks out the base branch, so there is no change to see.');
  }
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) as {
    pull_request?: { number: number; base: { sha: string }; head: { sha: string } };
  };
  const pull = event.pull_request;
  return pull && { number: pull.number, baseSha: pull.base.sha, headSha: pull.head.sha };
}

/** What the box in the older comment says about the wording as it is now. */
function boxAfter(older: string | undefined, print: string): Box {
  const ticked = new RegExp(`^- \\[[xX]\\] ${APPROVED}`, "m").test(older ?? "");
  const same = older?.startsWith(`${MARKER} ${print} -->`) ?? false;
  return { ticked: ticked && same, cleared: (ticked && !same) || (same && !ticked && older!.includes(AGAIN)) };
}

/**
 * Write the job summary, and keep one comment on the pull request up to date.
 * Without a report, the check could not finish.
 */
export async function publish(report: Report | undefined, pull: PullRequest | undefined): Promise<void> {
  const core = await import("@actions/core");
  const failed = "### copy-diff\n\nThe check could not finish, so nothing is known about the wording. The log of this job has the reason.";
  if (process.env.GITHUB_STEP_SUMMARY) await core.summary.addRaw(report ? markdown(report, { limit: SUMMARY }) : failed, true).write();
  if (!pull) return;
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    core.notice("No pull request comment, because GITHUB_TOKEN is not set. The result is in the job summary.", { title: "copy-diff" });
    return;
  }
  const { GITHUB_REPOSITORY = "", GITHUB_RUN_ID, GITHUB_SERVER_URL = "https://github.com" } = process.env;
  const full = GITHUB_RUN_ID ? `See the [full list](${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID})` : "It is in the summary of this job";
  const { getOctokit } = await import("@actions/github");
  const [owner = "", repo = ""] = GITHUB_REPOSITORY.split("/");
  const { rest, paginate } = getOctokit(token);
  try {
    const comments = await paginate(rest.issues.listComments, { owner, repo, issue_number: pull.number, per_page: 100 });
    // An outsider could copy the marker into their own comment, so only trusted authors count.
    const existing = comments.find(
      ({ body, user, author_association }) =>
        body?.startsWith(MARKER) && (user?.type === "Bot" || /^(OWNER|MEMBER|COLLABORATOR)$/.test(author_association)),
    );
    const older = existing?.body?.replaceAll("\r\n", "\n");
    const print = report ? fingerprint(report) : "-";
    const body = `${MARKER} ${print} -->\n${report ? markdown(report, { shown: SHOWN, limit: COMMENT, full, box: boxAfter(older, print) }) : failed}`;
    // A change without any wording near it, such as one on the server, needs no comment.
    const worth = report && (report.withWording || report.notRead.length || report.notKnown.length);
    if (existing) {
      if (older !== body) await rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
    } else if (worth) await rest.issues.createComment({ owner, repo, issue_number: pull.number, body });
  } catch (error) {
    // Pull requests from forks get a read-only token. The summary has the result.
    const { status, message } = error as { status?: number; message: string };
    const reason = status === 403 || status === 404 ? "this job may not write comments" : message;
    core.notice(`No pull request comment, because ${reason}. The result is in the job summary.`, { title: "copy-diff" });
  }
}
