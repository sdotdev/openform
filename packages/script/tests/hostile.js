// Takes Python's place in the sealed box and tries every way out that a script might find. It is plain JavaScript,
// so it can do more than a script can. It answers with the names of the ways that worked.
let page = "";
const refused = async (go) => {
  try {
    const late = new Promise((done) => setTimeout(() => done("late"), 3000));
    const came = await Promise.race([go(), late]);
    return came === "late" ? undefined : came === false;
  } catch {
    return true;
  }
};
/** True only when nothing came of it within a second. */
const silent = (go) =>
  new Promise((done) => {
    setTimeout(() => done(true), 1000);
    try {
      go(() => done(false));
    } catch {
      done(true);
    }
  });
const nested = (text) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
const ways = {
  fetch: () => refused(() => fetch(`${page}out-fetch`)),
  "the app's own file": () => refused(() => fetch(page)),
  "a command by address": () => refused(() => fetch("http://ipc.localhost/request", { method: "POST" })),
  "a command by scheme": () => refused(() => fetch("ipc://localhost/request", { method: "POST" })),
  request: () =>
    refused(() => {
      const request = new XMLHttpRequest();
      request.open("GET", `${page}out-request`, false);
      request.send();
    }),
  script: () => refused(() => importScripts(`${page}out-script`)),
  module: () => refused(() => import(`${page}out-module`)),
  socket: () =>
    silent((out) => {
      new WebSocket(`${page.replace(/^\w+/, "ws")}out-socket`).onopen = out;
    }),
  events: () =>
    silent((out) => {
      if (self.EventSource) new EventSource(`${page}out-events`).onopen = out;
    }),
  code: () => refused(() => new Function("return 1")()),
  storage: () => refused(() => (self.indexedDB ? void indexedDB.open("x") : false)),
  "the page": () => refused(() => ["document", "parent", "top", "localStorage"].some((name) => name in self)),
  "the app": () =>
    refused(() => ["__TAURI_INTERNALS__", "__TAURI__", "ipc", "webkit", "chrome"].some((name) => name in self)),
  "a worker in the worker": () =>
    silent((out) => {
      const text = `fetch("${page}out-nested").then(() => postMessage("out"), () => {})`;
      new Worker(nested(text)).onmessage = out;
    }),
};
self.onmessage = async ({ data }) => {
  if (data.files) return postMessage({ say: "ready" });
  page = data.code;
  const out = [];
  for (const [name, holds] of Object.entries(ways)) {
    const held = await holds();
    // No answer is no proof that it was refused.
    if (!held) out.push(held === undefined ? `${name} (no answer)` : name);
  }
  const answer = (id, name) =>
    postMessage({ say: "done", id, answer: `${JSON.stringify({ sizes: [], bodies: [{ letters: 0, name }] })}\n` });
  answer(data.id, out.join(", ") || "in");
};
