// deno-lint-ignore-file
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ── Types ─────────────────────────────────────────────────────────────────────

type Message = { role: "user" | "assistant"; content: string };

type IntentType = "specific_vehicle" | "model_query" | "general";

interface Intent {
  type: IntentType;
  reg?: string;       // e.g. "AB12CDE"
  make?: string;
  model?: string;
  year?: number;
}

// ── UK reg plate detection ────────────────────────────────────────────────────

const UK_REG_RE = /\b([A-Z]{2}\d{2}\s?[A-Z]{3})\b/gi;

function extractReg(text: string): string | null {
  const match = text.toUpperCase().match(UK_REG_RE);
  return match ? match[0].replace(/\s/g, "").toUpperCase() : null;
}

function detectIntent(message: string, history: Message[], activeReg: string | null): Intent {
  const combined = message + " " + history.map(m => m.content).join(" ");

  // Check for reg in current message first, then history
  const regInMessage = extractReg(message);
  const reg = regInMessage ?? activeReg ?? extractReg(combined);

  if (reg) return { type: "specific_vehicle", reg: reg.replace(/\s/g, "").toUpperCase() };

  // Simple model detection (we'll let the LLM handle most of this)
  return { type: "general" };
}

// ── MOT token (same pattern as vehicle-lookup) ────────────────────────────────

let _motTokenCache: { value: string; expiresAt: number } | null = null;

async function getMOTToken(): Promise<string> {
  if (_motTokenCache && Date.now() < _motTokenCache.expiresAt) return _motTokenCache.value;

  const params = new URLSearchParams({
    grant_type:    "client_credentials",
    client_id:     Deno.env.get("MOT_CLIENT_ID")!,
    client_secret: Deno.env.get("MOT_CLIENT_SECRET")!,
    scope:         Deno.env.get("MOT_SCOPE")!,
  });

  const res = await fetch(Deno.env.get("MOT_TOKEN_URL")!, {
    method:  "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:    params.toString(),
  });

  if (!res.ok) throw new Error(`Token request failed ${res.status}`);

  const data = await res.json();
  _motTokenCache = { value: data.access_token, expiresAt: Date.now() + 55 * 60 * 1000 };
  return _motTokenCache.value;
}

// ── Vehicle retrieval ─────────────────────────────────────────────────────────

async function fetchVehicleContext(reg: string): Promise<string> {
  try {
    const token = await getMOTToken();
    const res = await fetch(
      `https://history.mot.api.gov.uk/v1/trade/vehicles/registration/${reg}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Api-Key": Deno.env.get("MOT_API_KEY")!,
          Accept: "application/json",
        },
      }
    );

    if (res.status === 404) return `No vehicle found for registration ${reg}.`;
    if (!res.ok) return `Unable to retrieve data for ${reg}.`;

    const data = await res.json();
    const make  = data.make  ?? "Unknown";
    const model = data.model ?? "Unknown";
    const year  = data.firstUsedDate?.substring(0, 4) ?? "Unknown";
    const tests: any[] = data.motTests ?? [];

    const totalTests  = tests.length;
    const passes      = tests.filter((t: any) => t.testResult === "PASSED").length;
    const passRate    = totalTests > 0 ? Math.round((passes / totalTests) * 100) : null;

    // Recurring failures
    const failCounts = new Map<string, number>();
    for (const test of tests) {
      for (const rfr of (test.rfrAndComments ?? [])) {
        if (rfr.type === "FAIL") {
          const txt = (rfr.text ?? "").trim();
          failCounts.set(txt, (failCounts.get(txt) ?? 0) + 1);
        }
      }
    }

    const recurring = Array.from(failCounts.entries())
      .filter(([, c]) => c >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([desc, count]) => `  - "${desc}" (${count}x)`);

    const latestTest = tests[0];
    const lastMot = latestTest
      ? `Last MOT: ${latestTest.completedDate?.substring(0, 10) ?? "unknown"} — ${latestTest.testResult ?? "unknown"}`
      : "No MOT history available.";

    let ctx = `VEHICLE DATA FOR ${reg}:
Make/Model/Year: ${make} ${model} (${year})
MOT history: ${totalTests} test${totalTests !== 1 ? "s" : ""}, ${passRate !== null ? passRate + "% pass rate" : "pass rate unknown"}
${lastMot}`;

    if (recurring.length > 0) {
      ctx += `\nRecurring failures (appeared 2+ MOTs):\n${recurring.join("\n")}`;
    }

    // Advisories from latest test
    const latestAdvisories = (latestTest?.rfrAndComments ?? [])
      .filter((r: any) => r.type === "ADVISORY")
      .slice(0, 3)
      .map((r: any) => `  - ${r.text}`);

    if (latestAdvisories.length > 0) {
      ctx += `\nCurrent advisories:\n${latestAdvisories.join("\n")}`;
    }

    // Recalls via fault-search
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const faultRes = await fetch(
      `${supabaseUrl}/functions/v1/fault-search?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${year}`,
      { headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_ANON_KEY")!}` } }
    );
    if (faultRes.ok) {
      const faultData = await faultRes.json();
      const recalls = (faultData.results ?? []).filter((r: any) => r.provenance === "DVSA Recall");
      if (recalls.length > 0) {
        ctx += `\nActive DVSA recalls: ${recalls.length}`;
        ctx += recalls.slice(0, 3).map((r: any) => `\n  - ${r.concern ?? r.description}`).join("");
      } else {
        ctx += `\nActive DVSA recalls: None found.`;
      }
    }

    return ctx;
  } catch (err: any) {
    return `Unable to retrieve vehicle data: ${err.message}`;
  }
}

// ── Model-level retrieval ─────────────────────────────────────────────────────

async function fetchModelContext(make: string, model: string, year?: number): Promise<string> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const qs = new URLSearchParams({ make, model });
  if (year) qs.set("year", String(year));

  const res = await fetch(
    `${supabaseUrl}/functions/v1/fault-search?${qs}`,
    { headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_ANON_KEY")!}` } }
  );

  if (!res.ok) return `Unable to retrieve model data for ${make} ${model}.`;

  const data = await res.json();
  const pop   = data.population;
  const faults = (data.results ?? []).filter((r: any) => r.provenance !== "DVSA Recall");
  const recalls = (data.results ?? []).filter((r: any) => r.provenance === "DVSA Recall");

  let ctx = `MODEL DATA: ${make} ${model}${year ? ` (~${year})` : ""}`;

  if (pop) {
    ctx += `\nMOT pass rate: ${Math.round(pop.pass_rate * 100)}% across ${pop.total_tests?.toLocaleString() ?? "many"} tests`;
  }

  if (faults.length > 0) {
    ctx += `\nKnown faults:\n${faults.slice(0, 5).map((f: any) => `  - ${f.description} (${f.severity ?? "unknown"} severity, source: ${f.provenance})`).join("\n")}`;
  }

  if (recalls.length > 0) {
    ctx += `\nActive recalls (${recalls.length}):\n${recalls.slice(0, 3).map((r: any) => `  - ${r.concern ?? r.description}`).join("\n")}`;
  }

  return ctx;
}

// ── Groq call ─────────────────────────────────────────────────────────────────

async function groqChat(
  apiKey: string,
  systemPrompt: string,
  history: Message[],
  userMessage: string
): Promise<string> {
  const messages = [
    { role: "system" as const, content: systemPrompt },
    ...history.map(m => ({ role: m.role, content: m.content })),
    { role: "user" as const, content: userMessage },
  ];

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method:  "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type":  "application/json",
      },
      body: JSON.stringify({
        model:      "llama-3.1-8b-instant",
        max_tokens: 400,
        messages,
        temperature: 0.3,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      return data?.choices?.[0]?.message?.content ?? "I couldn't generate a response. Please try again.";
    }

    if (res.status !== 429) break;
    if (attempt < 3) await new Promise(r => setTimeout(r, 1000 * attempt));
  }

  return "I'm having trouble connecting right now. Please try again in a moment.";
}

// ── Main handler ──────────────────────────────────────────────────────────────

export default {
  fetch: async (req: Request) => {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400, headers: corsHeaders });
    }

    const message:   string    = body.message ?? "";
    const history:   Message[] = body.history ?? [];
    const activeReg: string | null = body.active_reg ?? null;

    if (!message.trim()) {
      return Response.json({ error: "Message required" }, { status: 400, headers: corsHeaders });
    }

    const apiKey = Deno.env.get("GROQ_API_KEY")!;

    // ── Intent detection ──────────────────────────────────────────────────────
    const intent = detectIntent(message, history, activeReg);

    // ── Data retrieval ────────────────────────────────────────────────────────
    let dataContext = "";
    let detectedReg: string | null = null;

    if (intent.type === "specific_vehicle" && intent.reg) {
      detectedReg = intent.reg;
      dataContext = await fetchVehicleContext(intent.reg);
    } else if (intent.make && intent.model) {
      dataContext = await fetchModelContext(intent.make, intent.model, intent.year);
    }

    // ── System prompt ─────────────────────────────────────────────────────────
    const systemPrompt = `You are Augur, a knowledgeable UK used-car assistant. You help buyers make informed decisions using real DVSA MOT data and recall records.

${dataContext ? `RETRIEVED DATA (ground your response in this):\n${dataContext}\n\n` : ""}RULES — follow these strictly:
- Only state facts about specific vehicles or models if they appear in RETRIEVED DATA above.
- If RETRIEVED DATA is empty, you can use general automotive knowledge but say "based on general knowledge" not specific statistics.
- Never invent fault names, recall numbers, pass rate percentages, or MOT statistics.
- If someone asks about a specific reg, explain what the data shows and what it means for buying that car.
- Be conversational and concise — 2-4 sentences unless more detail is clearly needed.
- If asked about things outside your data (price, insurance, tax), you can give general guidance and note it's not from DVSA records.
- When citing data, say things like "DVSA records show..." or "The MOT history for this car shows..."`;

    // ── Generate response ─────────────────────────────────────────────────────
    const response = await groqChat(apiKey, systemPrompt, history, message);

    return Response.json({
      response,
      detected_reg: detectedReg,
      has_vehicle_data: !!dataContext && intent.type === "specific_vehicle",
    }, { headers: corsHeaders });
  },
};
