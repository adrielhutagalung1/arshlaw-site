// Worker kecil untuk testimoni ARSH Education (The Learning Booster).
// Semua halaman lain tetap dilayani sebagai aset statis dari /public.
// Testimoni disimpan di KV (binding TESTIMONIALS). Testimoni baru berstatus "pending"
// dan baru tampil di situs setelah disetujui di /arsh-education/testimonials/admin/.

const PROGRAMS = ["English Phonics", "Mathematics", "Creative Coding", "More than one subject"];
const LIMITS = { name: 60, initials: 8, role: 80, text: 1200 };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function isAdmin(request, env) {
  const key = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!key || !env.ADMIN_KEY_SHA256) return false;
  return (await sha256Hex(key)) === env.ADMIN_KEY_SHA256;
}

async function listAll(env) {
  const items = [];
  let cursor;
  do {
    const page = await env.TESTIMONIALS.list({ prefix: "t:", cursor });
    for (const k of page.keys) {
      const v = await env.TESTIMONIALS.get(k.name, "json");
      if (v) items.push(v);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return items.sort((a, b) => b.created.localeCompare(a.created));
}

const publicView = ({ id, name, initials, role, program, text, created }) => ({ id, name, initials, role, program, text, created });

async function submit(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (body.website) return json({ ok: true }); // honeypot: bot
  const t = {
    name: clean(body.name, LIMITS.name),
    initials: clean(body.initials, LIMITS.initials).toUpperCase().replace(/[^A-Z. ]/g, "").trim(),
    role: clean(body.role, LIMITS.role),
    program: PROGRAMS.includes(body.program) ? body.program : "",
    text: String(body.text ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, LIMITS.text),
  };
  if (t.name.length < 2) return json({ error: "Please write your name or initials." }, 400);
  if (t.text.length < 20) return json({ error: "Please write at least a sentence or two." }, 400);
  if (body.consent !== true) return json({ error: "Please tick the consent box." }, 400);
  const created = new Date().toISOString();
  const id = created.replace(/\D/g, "").slice(0, 14) + "-" + crypto.randomUUID().slice(0, 8);
  await env.TESTIMONIALS.put("t:" + id, JSON.stringify({ id, ...t, status: "pending", created }));
  return json({ ok: true });
}

async function admin(request, env, url) {
  if (!(await isAdmin(request, env))) return json({ error: "Wrong admin key." }, 401);
  if (request.method === "GET") return json({ items: await listAll(env) });
  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
    const key = "t:" + String(body.id || "");
    const item = await env.TESTIMONIALS.get(key, "json");
    if (!item) return json({ error: "Not found." }, 404);
    if (body.action === "delete") { await env.TESTIMONIALS.delete(key); return json({ ok: true }); }
    if (body.action === "approve" || body.action === "hide") {
      item.status = body.action === "approve" ? "approved" : "pending";
      await env.TESTIMONIALS.put(key, JSON.stringify(item));
      return json({ ok: true });
    }
    return json({ error: "Unknown action." }, 400);
  }
  return json({ error: "Method not allowed." }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (p === "/api/testimonials") {
        if (request.method === "GET") {
          const items = (await listAll(env)).filter((t) => t.status === "approved").map(publicView);
          return json({ items });
        }
        if (request.method === "POST") return submit(request, env);
        return json({ error: "Method not allowed." }, 405);
      }
      if (p === "/api/testimonials/admin") return admin(request, env, url);
    } catch (e) {
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};
