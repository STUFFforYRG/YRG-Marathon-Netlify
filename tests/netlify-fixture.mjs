// Test-only implementation of the subset of libSQL /v2/pipeline used by the poll.
// Each pipeline owns its stream until close. No network or remote database access.
// Protocols: tursodatabase/libsql docs/HTTP_V2_SPEC.md and docs/HRANA_3_SPEC.md.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";

function decode(arg) {
  switch (arg?.type) {
    case "null": return null;
    case "integer": {
      assert.equal(typeof arg.value, "string");
      assert.match(arg.value, /^-?\d+$/);
      const value = BigInt(arg.value);
      assert.equal(value, BigInt.asIntN(64, value));
      return value;
    }
    case "float": assert(Number.isFinite(arg.value)); return arg.value;
    case "text": assert.equal(typeof arg.value, "string"); return arg.value;
    case "blob": assert.equal(typeof arg.base64, "string"); return Buffer.from(arg.base64, "base64");
    default: throw Error("Expected a typed Hrana argument");
  }
}

function encode(value) {
  if (value === null) return {type: "null"};
  if (typeof value === "bigint") return {type: "integer", value: value.toString()};
  if (typeof value === "number") return {type: "float", value};
  if (typeof value === "string") return {type: "text", value};
  return {type: "blob", base64: Buffer.from(value).toString("base64")};
}

function execute(db, stmt) {
  assert.equal(typeof stmt.sql, "string");
  assert(stmt.sql_id == null && !stmt.named_args?.length, "Only positional SQL is supported");
  assert(stmt.want_rows === undefined || typeof stmt.want_rows === "boolean");
  const args = (stmt.args ?? []).map(decode);
  const statement = db.prepare(stmt.sql);
  assert.equal(statement.sourceSQL.trim(), stmt.sql.trim(), "One statement per step");
  // Node binds omitted parameters to NULL. The wire protocol rejects them.
  const bare = stmt.sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\//g, " ");
  assert(!/\?\d|[:@$]\w/.test(bare), "Use anonymous ? parameters");
  assert.equal((bare.match(/\?/g) ?? []).length, args.length, "Parameter count mismatch");
  statement.setReadBigInts(true);
  statement.setReturnArrays(true);
  const cols = statement.columns().map(c => ({name: c.name, decltype: c.type ?? null}));
  const output = statement.all(...args);
  const rows = stmt.want_rows === false ? [] : output.map(row => row.map(encode));
  const writes = /^\s*(INSERT|REPLACE|UPDATE|DELETE)\b/i.test(bare);
  const changes = writes ? db.prepare("SELECT changes() AS n").get().n : 0;
  const inserted = /^\s*(INSERT|REPLACE)\b/i.test(bare) && changes > 0;
  const rowid = inserted ? db.prepare("SELECT CAST(last_insert_rowid() AS TEXT) AS id").get().id : null;
  return {cols, rows, affected_row_count: changes, last_insert_rowid: rowid};
}

function error(e) {
  return {message: e.message, code: e.code ?? "FIXTURE_ERROR"};
}

function batch(db, {steps}) {
  assert(Array.isArray(steps));
  const step_results = [], step_errors = [];
  function passes(cond) {
    if (cond.type === "not") return !passes(cond.cond);
    if (cond.type === "and" || cond.type === "or") {
      const values = cond.conds.map(passes);
      return cond.type === "and" ? values.every(Boolean) : values.some(Boolean);
    }
    assert(cond.type === "ok" || cond.type === "error", "Unknown batch condition");
    assert(Number.isInteger(cond.step) && cond.step >= 0 && cond.step < step_results.length);
    return (cond.type === "ok" ? step_results : step_errors)[cond.step] !== null;
  }
  for (const {stmt, condition} of steps) {
    let result = null, failure = null;
    // A failed statement does not automatically abort execution of later steps.
    if (condition == null || passes(condition)) {
      try { result = execute(db, stmt); }
      catch (e) { failure = error(e); }
    }
    step_results.push(result);
    step_errors.push(failure);
  }
  return {step_results, step_errors};
}

export function createFixture(filename, token = "fake-test-token") {
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
  const log = [];
  function rollback() {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
  function operation(request) {
    try {
      const {type} = request;
      if (type === "close") {
        rollback();
        return {type: "ok", response: {type}};
      }
      assert(type === "execute" || type === "batch");
      const result = type === "execute" ? execute(db, request.stmt) : batch(db, request.batch);
      return {type: "ok", response: {type, result}};
    } catch (e) {
      return {type: "error", error: error(e)};
    }
  }
  async function fetch(input, init) {
    const request = new Request(input, init);
    assert.equal(request.url, "https://poll-test.turso.io/v2/pipeline", "Unexpected external request");
    assert.equal(request.method, "POST");
    assert.match(request.headers.get("content-type") ?? "", /^application\/json(?:;|$)/i);
    if (request.headers.get("authorization") !== "Bearer " + token) {
      return Response.json({message: "Unauthorized"}, {status: 401});
    }
    const body = await request.json();
    assert(body.baton == null, "This fixture expects a fresh stream");
    assert(Array.isArray(body.requests));
    assert.equal(body.requests.at(-1)?.type, "close");
    assert(body.requests.slice(0, -1).every(req => req.type !== "close"));
    log.push(body);
    try {
      return Response.json({baton: null, base_url: null, results: body.requests.map(operation)});
    } finally {
      rollback();
    }
  }
  return {fetch, db, log, close() { if (db.isOpen) db.close(); }};
}
