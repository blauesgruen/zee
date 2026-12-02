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
    return reply({ error: error instanceof Error ? error.message : "Internal server error" }, 500);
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
  return reply({ status: "loaded", person: resolved.person, entries });
}

async function saveEntries(displayName, entries) {
  if (entries.length > 370) return reply({ error: "Too many entries" }, 400);
  const resolved = await resolvePersonData(displayName);
  if (!resolved.person) return reply({ error: "Person must be created before saving", ...resolved.payload }, 409);

  const rows = entries.map((entry) => sanitizeEntry(resolved.person.id, entry));
  if (rows.length) {
    await dbSend("/time_entries?on_conflict=person_id,work_date", "POST", rows, { Prefer: "resolution=merge-duplicates,return=representation" });
  }
  const saved = await dbGet(`/time_entries?person_id=eq.${resolved.person.id}&select=id,work_date,unit_one_count,unit_two_count,unit_one_name,unit_one_minutes,unit_two_name,unit_two_minutes,note,updated_at,version&order=work_date.asc`);
  return reply({ status: "saved", person: resolved.person, entries: saved });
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
  const entries = await dbGet(`/time_entries?work_date=gte.${range.from}&work_date=lte.${range.to}&select=person_id,unit_one_count,unit_two_count,unit_one_minutes,unit_two_minutes`);
  const totals = new Map();
  for (const entry of entries) {
    const personId = String(entry.person_id);
    const current = totals.get(personId) || { totalMinutes: 0, totalUnits: 0 };
    const oneCount = int(entry.unit_one_count, 0, 999);
    const twoCount = int(entry.unit_two_count, 0, 999);
    current.totalUnits += oneCount + twoCount;
    current.totalMinutes += oneCount * int(entry.unit_one_minutes, 0, 1440) + twoCount * int(entry.unit_two_minutes, 0, 1440);
    totals.set(personId, current);
  }
  return reply({
    from: range.from,
    to: range.to,
    people: people.map((person) => {
      const total = totals.get(String(person.id)) || { totalMinutes: 0, totalUnits: 0 };
      return {
        id: person.id,
        displayName: person.display_name,
        accessId: person.access_id,
        totalUnits: total.totalUnits,
        totalMinutes: total.totalMinutes,
        totalFormatted: formatHours(total.totalMinutes)
      };
    })
  });
}

async function chefPersonDetails(personId, from, to) {
  if (!/^[0-9a-f-]{36}$/i.test(personId)) return reply({ error: "Invalid person id" }, 400);
  const range = normalizeRange(from, to);
  const people = await dbGet(`/people?id=eq.${personId}&select=id,display_name,access_id&limit=1`);
  if (!people.length) return reply({ error: "Person not found" }, 404);
  const entries = await dbGet(`/time_entries?person_id=eq.${personId}&work_date=gte.${range.from}&work_date=lte.${range.to}&select=id,work_date,unit_one_count,unit_two_count,unit_one_name,unit_one_minutes,unit_two_name,unit_two_minutes,note,updated_at,version&order=work_date.asc`);
  return reply({ person: people[0], from: range.from, to: range.to, entries });
}

async function findSimilarPeople(accessId) {
  const prefix = accessId.slice(0, 4);
  if (prefix.length < 2) return [];
  return await dbGet(`/people?access_id=ilike.${encodeURIComponent(prefix)}*&select=display_name,access_id&limit=5&order=display_name.asc`);
}

function sanitizeEntry(personId, entry) {
  const date = String(entry.work_date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid date");
  return {
    person_id: personId,
    work_date: date,
    unit_one_count: int(entry.unit_one_count, 0, 999),
    unit_two_count: int(entry.unit_two_count, 0, 999),
    unit_one_name: cleanText(entry.unit_one_name || "Einheit 1", 80),
    unit_one_minutes: int(entry.unit_one_minutes, 0, 1440),
    unit_two_name: cleanText(entry.unit_two_name || "Einheit 2", 80),
    unit_two_minutes: int(entry.unit_two_minutes, 0, 1440),
    note: cleanText(entry.note || "", 500)
  };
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
    throw new Error("Database request failed");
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
  const now = new Date();
  const fallbackFrom = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const fallbackTo = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, "0")}`;
  const start = /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : fallbackFrom;
  const end = /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : fallbackTo;
  return start <= end ? { from: start, to: end } : { from: end, to: start };
}

function formatHours(minutes) {
  const total = int(minutes, 0, 999999);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

