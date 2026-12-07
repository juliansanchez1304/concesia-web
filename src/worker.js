import { SYSTEM_PROMPT } from "./prompt.js";

const VERSION = "2026-12-07-c";
const MAX_MESSAGES = 24;
const MAX_CHARS = 1200;
const RATE_LIMIT = 15; // peticiones por minuto y por IP (por instancia del Worker)
const hits = new Map();

const TOOLS = [
  {
    functionDeclarations: [
      {
        name: "registrar_interesado",
        description:
          "Registra los datos de un interesado que ha aceptado que el concesionario le contacte o quiere reservar una prueba de conducción. Llámala una sola vez.",
        parameters: {
          type: "OBJECT",
          properties: {
            nombre: { type: "STRING", description: "Nombre del cliente" },
            telefono: { type: "STRING", description: "Teléfono, si lo ha dado" },
            email: { type: "STRING", description: "Correo electrónico, si lo ha dado" },
            interes: { type: "STRING", description: "Coche o tipo de coche que le interesa" },
            cuando: { type: "STRING", description: "Cuándo le vendría bien, si lo ha dicho" },
            notas: { type: "STRING", description: "Resumen breve de lo que necesita" },
          },
          required: ["nombre"],
        },
      },
    ],
  },
];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > RATE_LIMIT;
}

export function cleanMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) return null;
  const out = [];
  for (const m of raw) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) return null;
    if (typeof m.content !== "string") return null;
    const text = m.content.trim().slice(0, MAX_CHARS);
    if (!text) return null;
    out.push({ role: m.role === "assistant" ? "model" : "user", parts: [{ text }] });
  }
  if (out[out.length - 1].role !== "user") return null;
  return out;
}

async function callGemini(env, contents) {
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents,
      tools: TOOLS,
      generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Gemini ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join("").trim();
  const call = parts.find((p) => p.functionCall)?.functionCall || null;
  return { text, call, modelContent: data?.candidates?.[0]?.content || null };
}

export async function handleChat(request, env) {
  if (!env.GEMINI_API_KEY) return json({ error: "no_configurado", detail: "Falta la clave GEMINI_API_KEY en Cloudflare", v: VERSION }, 503);

  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return json({ error: "origen_no_permitido" }, 403);
  }

  const ip = request.headers.get("cf-connecting-ip") || "desconocida";
  if (limited(ip)) return json({ error: "demasiadas_peticiones" }, 429);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "peticion_invalida" }, 400);
  }
  const contents = cleanMessages(body?.messages);
  if (!contents) return json({ error: "mensajes_invalidos" }, 400);

  try {
    let first = await callGemini(env, contents);
    let lead = null;

    if (first.call && first.call.name === "registrar_interesado") {
      lead = first.call.args || {};
      // Se devuelve a Gemini su propia respuesta tal cual (incluye sus firmas internas),
      // seguida del resultado de la función.
      const modelTurn = first.modelContent || { role: "model", parts: [{ functionCall: first.call }] };
      const followUp = [
        ...contents,
        modelTurn,
        {
          role: "user",
          parts: [
            {
              functionResponse: {
                name: "registrar_interesado",
                response: { resultado: "ok", mensaje: "Datos registrados. Confirma al cliente que un asesor le contactará." },
              },
            },
          ],
        },
      ];
      try {
        first = await callGemini(env, followUp);
      } catch (err) {
        // El interesado ya está recogido: no se pierde aunque falle la frase de cierre.
        console.error("segunda llamada: " + String(err));
        first = { text: "" };
      }
    }

    const reply =
      first.text ||
      (lead
        ? "Perfecto, ya está anotado. Un asesor del concesionario se pondrá en contacto contigo."
        : "Perdona, no he podido responder ahora mismo. ¿Puedes repetirlo?");
    return json({ reply, lead, v: VERSION });
  } catch (err) {
    console.error(String(err));
    // Código de diagnóstico temporal para la fase de demostración (sin datos sensibles).
    const detail = String(err).replace(/AIza[0-9A-Za-z_-]+/g, "[clave]").slice(0, 220);
    return json({ error: "servicio_no_disponible", detail, v: VERSION }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/chat") {
      if (request.method !== "POST") return json({ error: "metodo_no_permitido" }, 405);
      return handleChat(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
