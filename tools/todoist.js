#!/usr/bin/env node
// Todoist helper for Nibras. Token comes from TODOIST_API_TOKEN; never printed.
const TOKEN = process.env.TODOIST_API_TOKEN;
const BASE = "https://api.todoist.com/api/v1";

if (!TOKEN) {
  console.error("TODOIST_API_TOKEN missing");
  process.exit(1);
}

async function api(method, path, body) {
  const headers = { Authorization: "Bearer " + TOKEN };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error("HTTP " + res.status + ": " + text.slice(0, 300));
    process.exit(1);
  }
  return text.trim() ? JSON.parse(text) : {};
}

function parseArgs(args) {
  const opts = { due: null, project: null };
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--due") opts.due = args[++i] || null;
    else if (args[i] === "--project") opts.project = args[++i] || null;
    else rest.push(args[i]);
  }
  return { opts, rest };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  if (cmd === "list") {
    const data = await api("GET", "/tasks?limit=200");
    const tasks = data.results || data;
    if (!tasks.length) { console.log("No open tasks."); return; }
    for (const t of tasks) {
      const due = t.due ? (t.due.string || t.due.date || "") : "";
      console.log([t.id, t.content, due ? "due:" + due : "", "p" + (t.priority || 1), "project:" + (t.project_id || "")].filter(Boolean).join(" | "));
    }
    return;
  }

  if (cmd === "projects") {
    const data = await api("GET", "/projects?limit=200");
    const projects = data.results || data;
    for (const p of projects) console.log(p.id + " | " + p.name);
    return;
  }

  if (cmd === "add") {
    const { opts, rest } = parseArgs(args);
    const content = rest.join(" ").trim();
    if (!content) { console.error('usage: todoist.js add "text" [--due "tomorrow"] [--project ID]'); process.exit(1); }
    const body = { content };
    if (opts.due) body.due_string = opts.due;
    if (opts.project) body.project_id = opts.project;
    const t = await api("POST", "/tasks", body);
    console.log("added " + t.id + " | " + t.content);
    return;
  }

  if (cmd === "done") {
    const id = args[0];
    if (!id) { console.error("usage: todoist.js done <id>"); process.exit(1); }
    await api("POST", "/tasks/" + encodeURIComponent(id) + "/close");
    console.log("completed " + id);
    return;
  }

  if (cmd === "delete") {
    const id = args[0];
    if (!id) { console.error("usage: todoist.js delete <id>"); process.exit(1); }
    await api("DELETE", "/tasks/" + encodeURIComponent(id));
    console.log("deleted " + id);
    return;
  }

  console.log('commands: list | projects | add "text" [--due ...] [--project ID] | done <id> | delete <id>');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
