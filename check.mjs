import { readdir, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const folder = new URL("./listings/", import.meta.url);
const names = await readdir(folder);
if (!names.length || names.length > 32) throw Error("Expected 1 to 32 listings");
const ids = new Set(), items = [];
const text = (v,n) => typeof v === "string" && v.trim() === v && !!v && Buffer.byteLength(v) <= n && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(v);
const id = v => typeof v === "string" && /^[a-z](?:[a-z0-9]|-(?!-)){0,38}[a-z0-9]$|^[a-z]$/.test(v);
const fields = (v,allowed,required) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every(x => allowed.includes(x)) && required.every(x => Object.hasOwn(v,x));
for (const name of names) {
  if (!/^[a-z][a-z0-9-]*\.json$/.test(name)) throw Error("Invalid listing filename");
  const path = new URL(name,folder);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 200000) throw Error("Invalid listing file");
  const bytes = await readFile(path);
  const item = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if (!fields(item,["kind","author","summary","manifest"],["kind","author","summary","manifest"]) || !["widget","plugin","template"].includes(item.kind) || !text(item.author,80) || !text(item.summary,240)) throw Error("Invalid listing");
  const m = item.manifest;
  if (!m || !id(m.id) || name !== m.id+".json" || ids.has(m.id) || !text(m.name,80) || typeof m.version !== "string" || m.version.length > 32 || !/^([0-9]+\.){2}[0-9]+$/.test(m.version)) throw Error("Invalid manifest identity");
  ids.add(m.id);
  if (item.kind === "widget") {
    if (!fields(m,["schemaVersion","id","name","version","permissions","widgets"],["schemaVersion","id","name","version","permissions","widgets"]) || m.schemaVersion !== 2 || !Array.isArray(m.permissions) || !Array.isArray(m.widgets) || !m.widgets.length || m.widgets.length > 12) throw Error("Invalid widget");
    const mapping = {cpu:"system.read",memory:"system.read",uptime:"system.read",media:"media.read",feed:"feed.receive"}, used = new Set(), widgetIds = new Set();
    for (const w of m.widgets) {
      if (!fields(w,["id","label","source","kind"],["id","label","source","kind"]) || !id(w.id) || widgetIds.has(w.id) || !text(w.label,80) || typeof w.source !== "string" || !Object.hasOwn(mapping,w.source) || !["meter","text"].includes(w.kind) || (["uptime","media"].includes(w.source) && w.kind !== "text")) throw Error("Invalid widget entry");
      used.add(mapping[w.source]); widgetIds.add(w.id);
    }
    if (m.permissions.length !== used.size || m.permissions.some(x => !used.has(x)) || new Set(m.permissions).size !== used.size) throw Error("Invalid permissions");
  } else {
    if (!fields(m,["schemaVersion","id","name","version","actions"],["schemaVersion","id","name","version","actions"]) || m.schemaVersion !== 1 || !Array.isArray(m.actions) || !m.actions.length || m.actions.length > 50) throw Error("Invalid actions");
    const actionIds = new Set();
    for (const a of m.actions) {
      if (!fields(a,["id","label","icon","keys","macKeys","page"],["id","label","keys"]) || !id(a.id) || actionIds.has(a.id) || !text(a.label,80) || (a.icon !== undefined && !id(a.icon)) || (a.page !== undefined && !text(a.page,80)) || (item.kind === "template" && !a.page)) throw Error("Invalid action");
      for (const keys of [a.keys,...(a.macKeys === undefined ? [] : [a.macKeys])]) if (!Array.isArray(keys) || !keys.length || keys.length > 5 || keys.some(k => !text(k,32)) || new Set(keys).size !== keys.length || keys.filter(k=>!["Ctrl","Alt","Shift","Meta"].includes(k)).length !== 1 || (keys.length===1 && !/^F([1-9]|1[0-2])$/.test(keys[0]))) throw Error("Invalid shortcut");
      actionIds.add(a.id);
    }
  }
  items.push(item);
}
if (Buffer.byteLength(JSON.stringify(items)) > 200000) throw Error("Collection exceeds size limit");
if (process.argv.includes("--agent")) {
  const agent = process.argv[process.argv.indexOf("--agent")+1];
  for (const item of items) {
    const {mkdtempSync,writeFileSync,rmSync} = await import("node:fs");
    const {tmpdir} = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(),"mobdeck-registry-"));
    try { const file = join(dir,"manifest.json"); writeFileSync(file,JSON.stringify(item.manifest)); execFileSync(agent,["--check-plugin",file],{stdio:"ignore",timeout:10000}); }
    finally { rmSync(dir,{recursive:true,force:true}); }
  }
}
console.log("Validated",items.length,"listings");
