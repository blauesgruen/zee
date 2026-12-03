import "../_shared/worktime.js";

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": Deno.env.get("ZEE_ALLOWED_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: JSON_HEADERS });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const rawBody = await req.text();
    if (rawBody.length > 250000) return reply({ error: "Payload too large" }, 413);
    const body = rawBody ? JSON.parse(rawBody) : {};
    const role = getRole(String(body.accessCode || ""));
    if (!role) return reply({ error: "Invalid access code" }, 401);

    const action = String(body.action || "");
    if (action === "unlock") return reply({ role });
    if (action === "resolvePerson") return await resolvePerson(String(body.displayName || ""), Boolean(body.create));
    if (action === "loadPerson") return await loadPerson(String(body.displayName || ""));
    if (action === "saveEntries") return await saveEntries(String(body.displayName || ""), Array.isArray(body.entries) ? body.entries : []);
    if (action === "syncEntries") return await syncEntries(String(body.displayName || ""), Array.isArray(body.changes) ? body.changes : []);
    if (action === "saveWorktime") return await saveWorktime(String(body.displayName || ""), body.rules, body.expectedRevision);
    if (action === "chefOverview") {
      if (role !== "chef") return reply({ error: "Chef access required" }, 403);
      return await chefOverview(String(body.from || ""), String(body.to || ""));
    }
    if (action === "chefPersonDetails") {
      if (role !== "chef") return reply({ error: "Chef access required" }, 403);
      return await chefPersonDetails(String(body.personId || ""), String(body.from || ""), String(body.to || ""));
    }
    return reply({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error(error);
    const status = error && error.status >= 400 && error.status < 500 ? error.status : error instanceof SyntaxError ? 400 : 500;
    return reply({ error: error instanceof Error ? error.message : "Internal server error" }, status);
  }
});

function getRole(code) {
  const userCode = Deno.env.get("ZEE_USER_ACCESS_CODE") || "";
  const chefCode = Deno.env.get("ZEE_CHEF_ACCESS_CODE") || "";
  if (!code || code.length > 200) return "";
  if (chefCode && safeEqual(code, chefCode)) return "chef";
  if (userCode && safeEqual(code, userCode)) return "user";
  return "";
}

function safeEqual(a, b) {
  const enc = new TextEncoder();
  const left = enc.encode(String(a));
  const right = enc.encode(String(b));
  let diff = left.length ^ right.length;
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

async function resolvePerson(displayName, create) {
  const cleanName = cleanDisplayName(displayName);
  const accessId = normalizeAccessId(cleanName);
  if (!accessId) return reply({ error: "Invalid display name" }, 400);

  const found = await dbGet(`/people?access_id=eq.${encodeURIComponent(accessId)}&select=id,display_name,access_id&limit=1`);
  if (found.length) return reply({ status: "found", person: found[0] });

  const suggestions = await findSimilarPeople(accessId);
  if (!create) return reply({ status: "missing", displayName: cleanName, accessId, suggestions });

  const created = await dbSend("/people", "POST", [{ access_id: accessId, display_name: cleanName }], { Prefer: "return=representation" });
  return reply({ status: "created", person: created[0] });
}

async function loadPerson(displayName) {
  const resolved = await resolvePersonData(displayName);
  if (!resolved.person) return reply(resolved.payload, 404);
  const entries = await dbGet(`/time_entries?person_id=eq.${resolved.person.id}&select=id,work_date,unit_one_count,unit_two_count,unit_one_name,unit_one_minutes,unit_two_name,unit_two_minutes,note,updated_at,version&order=work_date.asc`);
  const settings = await loadWorktimeSettings(resolved.person.id);
  return reply({ status: "loaded", person: resolved.person, entries, worktime: settings });
}

async function loadWorktimeSettings(personId) {
  const rows = await dbGet(`/zee_worktime_settings?person_id=eq.${encodeURIComponent(personId)}&select=rules,revision&limit=1`);
  return rows.length ? { rules: validateRules(rows[0].rules), revision: int(rows[0].revision, 1, 2147483647) } : { rules: [], revision: 0 };
}

async function saveWorktime(displayName, rules, expectedRevision) {
  const resolved = await resolvePersonData(displayName);
  if (!resolved.person) return reply({ error: "Person must be created before saving", ...resolved.payload }, 409);
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) return reply({ error: "Invalid expected revision" }, 400);
  let validRules;
  try { validRules = validateRules(rules); } catch (error) { return reply({ error: error.message }, 400); }
  try {
    const data = await dbSend("/rpc/save_worktime_settings", "POST", {
      p_person_id: resolved.person.id, p_rules: validRules, p_expected_revision: expectedRevision
    }, {});
    const row = Array.isArray(data) ? data[0] : data;
    return reply({ status: "saved", worktime: {
      rules: validateRules(row && row.rules), revision: int(row && row.revision, 1, 2147483647)
    } });
  } catch (error) {
    if (error && (error.status === 409 || error.code === "PT409")) return reply({ error: "Worktime settings changed", code: "revision_conflict" }, 409);
    throw error;
  }
}

function validateRules(value) {
  if (!Array.isArray(value) || value.length > 120) throw new Error("Invalid worktime rules");
  const dates = new Set(); let previous = "";
  return value.map((rule) => {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) throw new Error("Invalid worktime rule");
    onlyKeys(rule, ["from", "mode", "targetMode", "target", "weekdays", "dayTargets"]);
    const from = String(rule.from || "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(from) || dates.has(from) || from <= previous) throw new Error("Rules must have unique ordered effective months");
    dates.add(from); previous = from;
    if (rule.mode !== "work" && rule.mode !== "overtime") throw new Error("Invalid worktime mode");
    if (!["daily", "weekly", "month"].includes(rule.targetMode)) throw new Error("Invalid target mode");
    const weekdays = rule.weekdays == null ? {} : rule.weekdays;
    const dayTargets = rule.dayTargets == null ? {} : rule.dayTargets;
    if (!weekdays || typeof weekdays !== "object" || Array.isArray(weekdays)) throw new Error("Invalid weekday targets");
    if (!dayTargets || typeof dayTargets !== "object" || Array.isArray(dayTargets)) throw new Error("Invalid date targets");
    onlyKeys(weekdays, ["0", "1", "2", "3", "4", "5", "6"]);
    onlyKeys(dayTargets, Object.keys(dayTargets));
    for (const [weekday, target] of Object.entries(weekdays)) if (!/^[0-6]$/.test(weekday) || !validHours(target)) throw new Error("Invalid weekday target");
    for (const [date, target] of Object.entries(dayTargets)) if (!validDate(date) || date.slice(0, 7) < from || !validHours(target)) throw new Error("Invalid date target");
    if (rule.mode === "work" && rule.targetMode === "daily" && [0,1,2,3,4,5,6].some((day) => !Object.prototype.hasOwnProperty.call(weekdays, day))) throw new Error("Daily rules require every weekday target");
    if (rule.mode === "work" && rule.targetMode !== "daily" && !validHours(rule.target)) throw new Error("Work rules require a target");
    if (rule.mode === "overtime" && rule.target != null) throw new Error("Overtime rules cannot have a target");
    return { from, mode: rule.mode, targetMode: rule.targetMode, target: rule.mode === "work" && rule.targetMode !== "daily" ? rule.target : null, weekdays: rule.mode === "work" && rule.targetMode === "daily" ? weekdays : {}, dayTargets: rule.mode === "work" && rule.targetMode === "daily" ? dayTargets : {} };
  });
}

function onlyKeys(object, allowed) { for (const key of Object.keys(object)) if (!allowed.includes(key)) throw new Error("Unknown settings field"); }
function validHours(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 1000000; }
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y,m,d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y,m-1,d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m-1 && date.getUTCDate() === d;
}

async function saveEntries(displayName, entries) {
  if (entries.length > 370) return reply({ error: "Too many entries" }, 400);
  const resolved = await resolvePersonData(displayName);
  if (!resolved.person) return reply({ error: "Person must be created before saving", ...resolved.payload }, 409);

  const today = berlinToday();
  const rows = entries.map((entry) => {
    const row = sanitizeEntry(resolved.person.id, entry);
    if (row.work_date > today) throw Object.assign(new Error("Future work entries are not allowed"), { status: 400 });
    return row;
  });
  const settings = await loadWorktimeSettings(resolved.person.id);
  for (const row of rows) assertCountsAllowed(row, settings);
  if (rows.length) {
    await dbSend("/time_entries?on_conflict=person_id,work_date", "POST", rows, { Prefer: "resolution=merge-duplicates,return=representation" });
  }
  const saved = await dbGet(`/time_entries?person_id=eq.${resolved.person.id}&select=id,work_date,unit_one_count,unit_two_count,unit_one_name,unit_one_minutes,unit_two_name,unit_two_minutes,note,updated_at,version&order=work_date.asc`);
  return reply({ status: "saved", person: resolved.person, entries: saved });
}

async function syncEntries(displayName, changes) {
  if (!Array.isArray(changes) || changes.length > 370) return reply({ error: "Invalid changes" }, 400);
  const resolved = await resolvePersonData(displayName);
  if (!resolved.person) return reply({ error: "Person must be created before syncing", ...resolved.payload }, 409);
  const today = berlinToday();
  const settings = await loadWorktimeSettings(resolved.person.id);
  const dates = new Set(), mutations = new Set();
  let normalized;
  try {
    normalized = changes.map((change) => {
      if (!change || typeof change !== "object" || Array.isArray(change)) throw new Error("Invalid change");
      const entry = sanitizeEntry(resolved.person.id, change.entry);
      if (entry.work_date > today) throw Object.assign(new Error("Future work entries are not allowed"), { status: 400 });
      assertCountsAllowed(entry, settings);
      if (dates.has(entry.work_date)) throw new Error("Duplicate work date in batch");
      dates.add(entry.work_date);
      const baseVersion = change.baseVersion;
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 0 || baseVersion > 2147483647) throw new Error("Invalid base version");
      const mutationId = String(change.mutationId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(mutationId)) throw new Error("Invalid mutation id");
      if (mutations.has(mutationId)) throw new Error("Duplicate mutation id");
      mutations.add(mutationId);
      const { person_id, ...safeEntry } = entry;
      return { entry: safeEntry, baseVersion, mutationId };
    });
  } catch (error) {
    return reply({ error: error.message }, error.status || 400);
  }
  let data;
  try {
    data = await dbSend("/rpc/sync_time_entries", "POST", {
      p_person_id: resolved.person.id, p_changes: normalized
    }, {});
  } catch (error) {
    if (!(error && (error.code === "PT409" || error.status === 409))) throw error;
    const dates = normalized.map((change) => change.entry.work_date);
    const remote = await dbGet(`/time_entries?person_id=eq.${encodeURIComponent(resolved.person.id)}&work_date=in.(${dates.join(",")})&select=id,work_date,unit_one_count,unit_two_count,unit_one_name,unit_one_minutes,unit_two_name,unit_two_minutes,note,updated_at,version`);
    const byDate = new Map(remote.map((entry) => [entry.work_date, entry]));
    return reply({ error: "Entry conflict", conflicts: normalized.map((change) => ({
      work_date: change.entry.work_date, remote: byDate.get(change.entry.work_date) || null,
      baseVersion: change.baseVersion, mutationId: change.mutationId
    })) }, 409);
  }
  const result = Array.isArray(data) ? data[0] : data;
  if (result && result.status === "conflict") return reply({ error: "Entry conflict", conflicts: result.conflicts || [] }, 409);
  return reply({ status: "saved", person: resolved.person, entries: result && result.entries || [], worktime: await loadWorktimeSettings(resolved.person.id) });
}

async function resolvePersonData(displayName) {
  const cleanName = cleanDisplayName(displayName);
  const accessId = normalizeAccessId(cleanName);
  const found = await dbGet(`/people?access_id=eq.${encodeURIComponent(accessId)}&select=id,display_name,access_id&limit=1`);
  if (found.length) return { person: found[0] };
  const suggestions = await findSimilarPeople(accessId);
  return { person: null, payload: { status: "missing", displayName: cleanName, accessId, suggestions } };
}

async function chefOverview(from, to) {
  const range = normalizeRange(from, to);
  const people = await dbGet("/people?select=id,display_name,access_id&order=display_name.asc");
  const fetchRange = expandedRange(range);
  const entries = await dbGet(`/time_entries?work_date=gte.${fetchRange.from}&work_date=lte.${fetchRange.to}&select=person_id,work_date,unit_one_count,unit_two_count,unit_one_minutes,unit_two_minutes`);
  const totals = new Map();
  for (const entry of entries) {
    if (entry.work_date < range.from || entry.work_date > range.to) continue;
    const personId = String(entry.person_id);
    const current = totals.get(personId) || { totalMinutes: 0, totalUnits: 0 };
    const oneCount = signedCount(entry.unit_one_count);
    const twoCount = signedCount(entry.unit_two_count);
    current.totalUnits += oneCount + twoCount;
    current.totalMinutes += oneCount * int(entry.unit_one_minutes, 0, 1440) + twoCount * int(entry.unit_two_minutes, 0, 1440);
    totals.set(personId, current);
  }
  return reply({
    from: range.from,
    to: range.to,
    people: await Promise.all(people.map(async (person) => {
      const total = totals.get(String(person.id)) || { totalMinutes: 0, totalUnits: 0 };
    const settings = await loadWorktimeSettings(person.id);
    const balance = calculatePeriod(entries.filter((entry) => String(entry.person_id) === String(person.id)), settings, range);
    return {
        id: person.id,
        displayName: person.display_name,
        accessId: person.access_id,
        totalUnits: total.totalUnits,
        totalMinutes: total.totalMinutes,
        totalFormatted: formatHours(total.totalMinutes),
        actualMinutes: balance ? balance.actualMinutes : total.totalMinutes,
        targetMinutes: balance ? balance.targetMinutes : null,
        balanceMinutes: balance ? balance.balanceMinutes : null,
        complete: balance ? balance.complete : false,
        months: balance ? balance.months : []
      };
    }))
  });
}

async function chefPersonDetails(personId, from, to) {
  if (!/^[0-9a-f-]{36}$/i.test(personId)) return reply({ error: "Invalid person id" }, 400);
  const range = normalizeRange(from, to);
  const people = await dbGet(`/people?id=eq.${personId}&select=id,display_name,access_id&limit=1`);
  if (!people.length) return reply({ error: "Person not found" }, 404);
  const fetchRange = expandedRange(range);
  const entries = await dbGet(`/time_entries?person_id=eq.${personId}&work_date=gte.${fetchRange.from}&work_date=lte.${fetchRange.to}&select=id,work_date,unit_one_count,unit_two_count,unit_one_name,unit_one_minutes,unit_two_name,unit_two_minutes,note,updated_at,version&order=work_date.asc`);
  const settings = await loadWorktimeSettings(personId);
  return reply({ person: people[0], from: range.from, to: range.to, entries: entries.filter((entry) => entry.work_date >= range.from && entry.work_date <= range.to), worktime: settings, summary: calculatePeriod(entries, settings, range) });
}

function expandedRange(range) {
  const from = new Date(`${range.from}T12:00:00Z`), to = new Date(`${range.to}T12:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 6); to.setUTCDate(to.getUTCDate() + 6);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

function calculatePeriod(entries, settings, range) {
  const engine = globalThis.Worktime;
  if (!engine || typeof engine.period !== "function") return null;
  const byDate = Object.create(null);
  for (const entry of entries) byDate[entry.work_date] = entry;
  const result = engine.period(byDate, settings, range.from, range.to, (entry) =>
    signedCount(entry.unit_one_count) * int(entry.unit_one_minutes, 0, 1440) + signedCount(entry.unit_two_count) * int(entry.unit_two_minutes, 0, 1440), berlinToday());
  const actualMinutes = result.rows.reduce((sum, row) => sum + row.actual, 0);
  const targetMinutes = result.balance === null ? null : actualMinutes - result.balance;
  return { actualMinutes, targetMinutes, balanceMinutes: result.balance, complete: result.balance !== null, months: result.rows };
}

function berlinToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

async function findSimilarPeople(accessId) {
  const prefix = accessId.slice(0, 4);
  if (prefix.length < 2) return [];
  return await dbGet(`/people?access_id=ilike.${encodeURIComponent(prefix)}*&select=display_name,access_id&limit=5&order=display_name.asc`);
}

function sanitizeEntry(personId, entry) {
  const date = String(entry.work_date || "");
  if (!validDate(date)) throw Object.assign(new Error("Invalid date"), { status: 400 });
  return {
    person_id: personId,
    work_date: date,
    unit_one_count: signedCount(entry.unit_one_count),
    unit_two_count: signedCount(entry.unit_two_count),
    unit_one_name: cleanText(entry.unit_one_name || "Einheit 1", 80),
    unit_one_minutes: int(entry.unit_one_minutes, 0, 1440),
    unit_two_name: cleanText(entry.unit_two_name || "Einheit 2", 80),
    unit_two_minutes: int(entry.unit_two_minutes, 0, 1440),
    note: cleanText(entry.note || "", 500)
  };
}

function signedCount(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(999, Math.max(-999, Math.floor(parsed)));
}

function assertCountsAllowed(entry, settings) {
  if (entry.unit_one_count >= 0 && entry.unit_two_count >= 0) return;
  const rule = globalThis.Worktime && globalThis.Worktime.ruleFor(settings, entry.work_date.slice(0, 7));
  if (!rule || rule.mode !== "overtime") {
    throw Object.assign(new Error("Negative unit counts are allowed only during overtime"), { status: 400 });
  }
}

async function dbGet(path) {
  return await dbFetch(path, { method: "GET" });
}

async function dbSend(path, method, payload, extraHeaders) {
  return await dbFetch(path, { method, body: JSON.stringify(payload), extraHeaders });
}

async function dbFetch(path, init) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Missing Supabase service configuration");
  const headers = new Headers(init.extraHeaders || {});
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  headers.set("Content-Type", "application/json");
  const response = await fetch(`${url}/rest/v1${path}`, { method: init.method, headers, body: init.body });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    console.error(data);
    const error = new Error("Database request failed");
    error.status = response.status;
    error.code = data && data.code;
    throw error;
  }
  return data || [];
}

function cleanDisplayName(value) {
  const cleaned = cleanText(value, 120).replace(/\s+/g, " ").trim();
  if (cleaned.length < 2) throw new Error("Display name too short");
  return cleaned;
}

function normalizeAccessId(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function cleanText(value, maxLength) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, maxLength);
}

function int(value, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

function normalizeRange(from, to) {
  const today = berlinToday();
  const fallbackFrom = `${today.slice(0, 7)}-01`;
  const currentEnd = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
  const fallbackTo = `${today.slice(0, 7)}-${String(currentEnd).padStart(2, "0")}`;
  const start = validDate(from) ? from : fallbackFrom;
  const end = validDate(to) ? to : fallbackTo;
  const [first, last] = start <= end ? [start, end] : [end, start];
  const monthEnd = (month) => `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`;
  return { from: `${first.slice(0, 7)}-01`, to: monthEnd(last.slice(0, 7)) };
}

function formatHours(minutes) {
  const total = int(minutes, 0, 999999);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

