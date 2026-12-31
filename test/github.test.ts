import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, expect, test } from "vitest";
import { cli, commit, component, git, readText, repo, temporaryFolder, write, type Files } from "./fixture.js";

const servers: Server[] = [];
afterAll(() => servers.forEach((server) => server.close()));

interface Comment {
  id: number;
  body: string;
  user: { type: string };
  author_association: string;
}

/** The part of GitHub's API that is used. A fork gets a token that can read but not write. */
async function github({ fork = false, comments = [] as Comment[], author = { type: "Bot", association: "NONE" } } = {}) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk) => (data += chunk));
    request.on("end", () => {
      const { method, url = "" } = request;
      requests.push(`${method} ${url.split("?")[0]}`);
      const reply = (status: number, body: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      };
      if (method === "GET") return reply(200, comments);
      if (fork) return reply(403, { message: "Resource not accessible by integration" });
      const { body } = JSON.parse(data) as { body: string };
      if (method === "POST") {
        comments.push({ id: comments.length + 1, body, user: { type: author.type }, author_association: author.association });
        return reply(201, comments.at(-1));
      }
      const comment = comments.find(({ id }) => url.endsWith(`/comments/${id}`))!;
      comment.body = body;
      return reply(200, comment);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, comments, requests };
}

const button = (text: string): Files => ({ "src/CheckoutButton.tsx": component(`<button>${text}</button>`) });

function pullRequest(before: Files = button("Pay now"), after: Files = button("Complete purchase")) {
  const dir = repo(before, after);
  const events = temporaryFolder();
  const push = async (url: string, more: NodeJS.ProcessEnv = {}, base = git(dir, "rev-parse", "main")) => {
    const shas = { base: { sha: base }, head: { sha: git(dir, "rev-parse", "HEAD") } };
    write(events, { "event.json": JSON.stringify({ pull_request: { number: 7, ...shas } }), "summary.md": "" });
    const result = await cli(["--format", "github"], dir, {
      GITHUB_API_URL: url,
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: path.join(events, "event.json"),
      GITHUB_REPOSITORY: "me/app",
      GITHUB_RUN_ID: "5",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_STEP_SUMMARY: path.join(events, "summary.md"),
      GITHUB_TOKEN: "token",
      ...more,
    });
    return { ...result, summary: readText(path.join(events, "summary.md")) };
  };
  const again = (files: Files, message: string): void => {
    write(dir, files);
    commit(dir, message);
  };
  return { dir, push, again };
}

const EMPTY = "- [ ] Wording approved";
const TICKED = "- [x] Wording approved";
const CLEARED = "The box was ticked before. It is empty again";

test.for([
  ["the job's own token", { type: "Bot", association: "NONE" }],
  ["a personal token", { type: "User", association: "MEMBER" }],
] as const)("one comment with %s, which is up to date", async ([, author]) => {
  const outsider = { id: 99, body: "<!-- copy-diff not yours", user: { type: "User" }, author_association: "NONE" };
  const { url, comments } = await github({ comments: [outsider], author });
  const { push, again } = pullRequest();
  expect((await push(url)).code).toBe(0);
  expect(comments).toHaveLength(2);
  expect(comments[1]!.body).toContain("### copy-diff: 1 wording change");
  expect(comments[1]!.body).toContain("**Checkout button**");
  expect(comments[1]!.body).toContain("| Button | Pay now | Complete purchase |");
  expect(comments[1]!.body).toContain(EMPTY);
  expect(comments[1]!.body).toContain("`src/CheckoutButton.tsx:4`");

  again(button("Pay now"), "the wording is as before");
  await push(url);
  expect(comments).toHaveLength(2);
  expect(comments[1]!.body).toContain("### copy-diff: no wording changes");
  expect(comments[1]!.body).not.toContain("Wording approved");
  expect(comments[0]!.body).toBe(outsider.body);
});

test("the tick stays for the same wording, and goes away with new wording", async () => {
  const { url, comments } = await github();
  const { push, again } = pullRequest();
  await push(url);
  // GitHub saves a ticked box with its own line breaks.
  comments[0]!.body = comments[0]!.body.replace(EMPTY, TICKED).replaceAll("\n", "\r\n");

  again({ "src/CheckoutButton.tsx": `// Only the code is different.\n${component("<button>Complete purchase</button>")}` }, "no new wording");
  await push(url);
  expect(comments[0]!.body).toContain(TICKED);
  expect(comments[0]!.body).toContain("`src/CheckoutButton.tsx:5`");

  again(button("Buy it now"), "new wording");
  await push(url);
  expect(comments[0]!.body).toContain(EMPTY);
  expect(comments[0]!.body).toContain(CLEARED);

  // The reason stays until somebody ticks the box again.
  await push(url);
  expect(comments[0]!.body).toContain(CLEARED);
  comments[0]!.body = comments[0]!.body.replace(EMPTY, TICKED);
  await push(url);
  expect(comments[0]!.body).toContain(TICKED);
  expect(comments[0]!.body).not.toContain(CLEARED);
});

test("more than 50 changes: the comment has a link to all of them", async () => {
  const many = (word: string): Files => ({ "src/List.tsx": component(`<ul>${Array.from({ length: 60 }, (_, i) => `<li>${word} number ${i}</li>`).join("")}</ul>`, "List") });
  const { url, comments } = await github();
  const { summary } = await pullRequest(many("Old"), many("New")).push(url);
  expect(comments[0]!.body).toContain("### copy-diff: 60 wording changes");
  expect(comments[0]!.body).toContain("**10 more changes** are not shown here. See the [full list](https://github.com/me/app/actions/runs/5).");
  expect(comments[0]!.body.match(/^\| List item/gm)).toHaveLength(50);
  expect(summary.match(/^\| List item/gm)).toHaveLength(60);
});

test("a change without wording near it gets no comment, and one with a file that cannot be read does", async () => {
  const { url, comments } = await github();
  const server = pullRequest({ "server.ts": "export const max = 5;\n" }, { "server.ts": "export const max = 6;\n" });
  expect((await server.push(url)).summary).toContain("no wording changes");
  expect(comments).toEqual([]);
  await pullRequest(button("Pay now"), { "src/CheckoutButton.tsx": "export const A = () => <p>Pay</div>;\n" }).push(url);
  expect(comments[0]!.body).toContain("**Could not read 1 file.** The wording in it may have changed too:");
});

test("a pull request from a fork still shows the result in the job summary", async () => {
  const { url, comments, requests } = await github({ fork: true });
  const { code, stdout, summary } = await pullRequest().push(url);
  expect(code).toBe(0);
  expect(requests).toContain("POST /repos/me/app/issues/7/comments");
  expect(comments).toEqual([]);
  expect(summary).toContain("| Button | Pay now | Complete purchase |");
  expect(summary).not.toContain("Wording approved");
  expect(stdout).toContain("this job may not write comments");
});

test("without a token, GitHub is not asked", async () => {
  const { url, requests } = await github();
  const { summary, stdout } = await pullRequest().push(url, { GITHUB_TOKEN: "" });
  expect(summary).toContain("1 wording change");
  expect(stdout).toContain("GITHUB_TOKEN is not set");
  expect(requests).toEqual([]);
});

test("a check that cannot finish corrects the older comment", async () => {
  const { url, comments } = await github();
  const { push } = pullRequest();
  await push(url);
  const { code, summary } = await push(url, {}, "0".repeat(40));
  expect(code).toBe(2);
  expect(summary).toContain("could not finish");
  expect(comments).toHaveLength(1);
  expect(comments[0]!.body).toContain("could not finish");
});

test("pull_request_target is refused", async () => {
  const { url, requests } = await github();
  const { code, stderr } = await pullRequest().push(url, { GITHUB_EVENT_NAME: "pull_request_target" });
  expect(code).toBe(2);
  expect(stderr).toContain('Use the "pull_request" trigger');
  expect(requests).toEqual([]);
});
