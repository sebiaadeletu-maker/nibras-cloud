#!/usr/bin/env node
// CLI for Nibras reminders. The bridge reads the same JSON file.
const reminders = require("../reminders");

const FILE = process.env.NIBRAS_REMINDERS_FILE || "/app/nibras-reminders.json";

function parseArgs(args) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) {
        opts[key] = true;
      } else {
        opts[key] = value;
        i += 1;
      }
    } else {
      rest.push(arg);
    }
  }
  return { opts, rest };
}

function fmt(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toISOString();
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { opts, rest } = parseArgs(args);
  const state = reminders.loadState(FILE);

  if (cmd === "add") {
    const at = opts.at;
    const text = opts.text || rest.join(" ");
    const kind = opts.kind === "plain" ? "plain" : "wake";
    if (!at || !text) {
      console.error('usage: reminders.js add --at "YYYY-MM-DDTHH:mm:00+02:00" --text "..." [--kind wake|plain]');
      process.exit(1);
    }
    const item = reminders.addReminder(state, { at, text, kind });
    reminders.saveState(FILE, state);
    console.log("added " + item.id + " at " + fmt(item.at) + " kind=" + item.kind);
    return;
  }

  if (cmd === "list") {
    const pending = reminders.listPending(state);
    if (!pending.length) {
      console.log("No pending reminders.");
      return;
    }
    for (const item of pending) {
      console.log([item.id, fmt(item.at), "kind:" + item.kind, item.text].join(" | "));
    }
    return;
  }

  if (cmd === "delete" || cmd === "cancel") {
    const id = opts.id || rest[0];
    if (!id) {
      console.error("usage: reminders.js delete <id>");
      process.exit(1);
    }
    const before = state.reminders.length;
    state.reminders = state.reminders.filter((item) => item.id !== id);
    if (state.reminders.length === before) {
      console.error("reminder not found");
      process.exit(1);
    }
    reminders.saveState(FILE, state);
    console.log("deleted " + id);
    return;
  }

  console.log('commands: add --at "ISO" --text "..." [--kind wake|plain] | list | delete <id>');
}

try {
  main();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
