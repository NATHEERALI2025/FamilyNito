// خادم المساعد الذكي المشترك لبرامج «نيتو». يحمل مفتاح Anthropic سرًا، ويحد عدد الأسئلة لكل تثبيت يوميًا،
// ولا يحفظ الأسئلة أو الصور أو الأجوبة.
import { GUIDES } from "./guides.ts";

const MODEL = Deno.env.get("ASSISTANT_MODEL") || "claude-haiku-5-5";
const DAILY_LIMIT = Number(Deno.env.get("ASSISTANT_DAILY_LIMIT") || 20);
const GLOBAL_LIMIT = Number(Deno.env.get("ASSISTANT_GLOBAL_DAILY_LIMIT") || 500);
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ACTION_ID = /^[a-z][a-z0-9-]{1,40}$/;

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

async function takeQuota(install: string): Promise<number> {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return DAILY_LIMIT; // بدون قاعدة بيانات لا يوجد عدّاد
  const response = await fetch(`${url}/rest/v1/rpc/assistant_take`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ p_install: install, p_limit: DAILY_LIMIT, p_global: GLOBAL_LIMIT }),
  });
  if (!response.ok) throw new Error("quota");
  return Number(await response.json());
}

export function parseAnswer(raw: string, allowed: string[]) {
  const match = raw.match(/\{[\s\S]*\}/);
  try {
    const data = JSON.parse(match ? match[0] : raw);
    const answer = text(data.answer, 4000).trim();
    const actions = Array.isArray(data.actions) ? data.actions.filter((id: unknown) => typeof id === "string" && allowed.includes(id)).slice(0, 3) : [];
    if (answer) return { answer, actions };
  } catch { /* نص عادي */ }
  return { answer: raw.trim().slice(0, 4000), actions: [] };
}

export async function handle(req: Request): Promise<Response> {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  // فحص جاهزية بلا استهلاك: هل المفتاح مضبوط على الخادم؟
  if (req.method === "GET") return reply(200, { ok: true, ready: Boolean(apiKey), model: MODEL });
  if (req.method !== "POST") return reply(405, { error: "POST فقط." });
  if (!apiKey) return reply(503, { error: "المساعد غير مهيأ على الخادم بعد." });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: "طلب غير صالح." }); }
  const app = text(body.app, 30);
  const guide = GUIDES[app];
  const install = text(body.install, 64);
  const question = text(body.question, 1000).trim();
  if (!guide || !/^[0-9a-f-]{36}$/.test(install) || question.length < 3) return reply(400, { error: "طلب غير صالح." });
  const allowed = (Array.isArray(body.actions) ? body.actions : []).filter((id): id is string => typeof id === "string" && ACTION_ID.test(id)).slice(0, 12);
  let remaining: number;
  try { remaining = await takeQuota(install); } catch { return reply(503, { error: "الخادم مشغول. حاول بعد قليل." }); }
  if (remaining < 0) return reply(429, { error: "وصلت للحد اليومي لأسئلة المساعد. حاول غدًا." });

  const content: Array<Record<string, unknown>> = [];
  const image = body.image as { type?: string; data?: string } | null;
  if (image && IMAGE_TYPES.has(String(image.type)) && typeof image.data === "string" && image.data.length < 2_100_000) {
    content.push({ type: "image", source: { type: "base64", media_type: image.type, data: image.data } });
  }
  const version = text(body.version, 20) || "غير معروف";
  const latest = text(body.latestVersion, 20);
  const updateLine = latest && latest !== version
    ? `إصدار البرنامج عند المستخدم ${version} ويتوفر إصدار أحدث ${latest}. إذا كانت المشكلة مما يُصلحه التحديث (أو لست متأكدًا) فاقترح إجراء update-apply «تحديث البرنامج الآن» أولًا.`
    : `إصدار البرنامج عند المستخدم ${version} وهو الأحدث.`;
  content.push({ type: "text", text: `سؤال المستخدم:\n${question}\n\nتقرير الفحص من البرنامج (قد يكون فارغًا):\n${text(body.report, 6000) || "لا يوجد"}\n\nالصفحة المفتوحة: ${text(body.page, 60) || "غير معروفة"}\n\n${updateLine}` });

  const system = `أنت «المساعد الذكي» داخل برنامج ${app} للمستخدمين العرب غير المتخصصين.
اكتب بالعربية الفصحى البسيطة، بخطوات مرقّمة قصيرة، وابدأ بأرجح سبب. لا تطلب كلمات مرور ولا تكررها إن ظهرت.
إذا لم تكن متأكدًا قل ذلك واقترح «فحص وإصلاح الربط». لا تخترع أزرارًا أو قوائم غير موجودة في الدليل.
يمكنك اقتراح إجراءات من هذه القائمة فقط (معرّفاتها): ${allowed.join(", ") || "لا يوجد"}. لا يُنفَّذ أي إجراء إلا إذا ضغطه المستخدم.
أجب بصيغة JSON فقط: {"answer": "نص الجواب", "actions": ["معرّف", ...]}.

دليل البرنامج:
${guide}`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: MODEL, max_tokens: 900, system, messages: [{ role: "user", content }] }),
  });
  if (!response.ok) return reply(502, { error: "المساعد لم يرد الآن. حاول بعد قليل." });
  const data = await response.json();
  const raw = (data.content || []).filter((part: { type: string }) => part.type === "text").map((part: { text: string }) => part.text).join("\n");
  return reply(200, { ...parseAnswer(raw, allowed), remaining });
}

if (import.meta.main) Deno.serve(handle);
