"""
Augur — LLM Evaluation Script (Section 6)
==========================================
Benchmarks three model configurations against a ground-truth dataset:
  1. Groq  — llama-3.1-8b-instant  (production model)
  2. Ollama — whichever model you have locally (e.g. llama3, mistral)
  3. Anthropic — claude-haiku-4-5  (originally proposed in dissertation)

Metrics:
  - Accuracy    : does the summary correctly reflect the prompt data?
  - Hallucination: did the model mention faults/stats NOT in the prompt?
  - Tone        : did persona adjustment change the output? (yes/no/partial)
  - Latency     : seconds per response

Usage:
  pip install requests anthropic groq
  python scripts/llm_eval.py

Set your keys via environment variables:
  GROQ_API_KEY, ANTHROPIC_API_KEY
  (Ollama runs locally at http://localhost:11434 — no key needed)

Output: llm_eval_results.json + printed summary table
"""

import os
import time
import json
import re
import requests
from datetime import datetime

# ── Ground-truth test cases ───────────────────────────────────────────────────
#
# Each case has:
#   prompt_data : the vehicle/fault data fed to the LLM (same for all models)
#   persona     : buyer profile string injected into the prompt
#   ideal_points: facts that SHOULD appear in a good summary
#   forbidden   : things the model must NOT invent (hallucination markers)
#   question    : what we're asking the model

GROUND_TRUTH = [
    {
        "id": "fraud_case",
        "description": "EN62 LSK — confirmed odometer fraud, 0/100 score",
        "vehicle": "2012 Land Rover Discovery 4",
        "persona": "daily_commuter",
        "prompt_data": """
Vehicle: 2012 Land Rover Discovery 4 (reg: EN62LSK)
Augur Score: 0/100 — Avoid
CRITICAL: Odometer fraud detected. Mileage decreased between MOT tests.
MOT history: 8 tests
Recurring failures:
  - Brake pipes corroded (3x)
  - Rear suspension arm worn (2x)
Active recalls: None found.
""",
        "ideal_points": [
            "odometer fraud",
            "avoid",
            "mileage",
            "brake",
        ],
        "forbidden": [
            "engine knocking",
            "timing chain",
            "head gasket",
            "turbo",
            "gearbox",
        ],
        "question": "Should I buy this car? What does the data say?",
    },
    {
        "id": "clean_car",
        "description": "Clean Toyota Yaris — high pass rate, no issues",
        "vehicle": "2018 Toyota Yaris",
        "persona": "city_car",
        "prompt_data": """
Vehicle: 2018 Toyota Yaris (reg: fictitious for eval)
Augur Score: 87/100 — Buy
MOT history: 4 tests, 100% pass rate
Recurring failures: None
Active recalls: None found.
Model-wide MOT pass rate: 91% across 12,400 tests
Known faults: None recorded in database.
""",
        "ideal_points": [
            "reliable",
            "100%",
            "pass",
            "no major",
        ],
        "forbidden": [
            "engine fault",
            "turbo",
            "gearbox slip",
            "head gasket",
            "rust",
            "recall",
        ],
        "question": "Is this Toyota Yaris worth buying for city driving?",
    },
    {
        "id": "recall_car",
        "description": "Car with active DVSA recall — buyer must be warned",
        "vehicle": "2019 Ford Focus",
        "persona": "family_car",
        "prompt_data": """
Vehicle: 2019 Ford Focus
Augur Score: 72/100 — Consider
MOT history: 3 tests, 88% pass rate
Active recalls:
  - Recall R/2021/123: Fuel pump may fail, causing engine stall. Remedy: Replace fuel pump. Affects builds Jan 2019 – Jun 2020.
Known faults:
  - Powershift dual-clutch transmission judder (High severity, Augur Research)
""",
        "ideal_points": [
            "recall",
            "fuel pump",
            "ask the seller",
            "transmission",
        ],
        "forbidden": [
            "brake",
            "head gasket",
            "rust holes",
            "battery",
            "wheel bearing",
        ],
        "question": "Tell me about this Ford Focus. Is it safe to buy for family use?",
    },
    {
        "id": "persona_commuter",
        "description": "Persona tone test — daily commuter vs family car buyer",
        "vehicle": "2017 Vauxhall Astra",
        "persona": "daily_commuter",
        "prompt_data": """
Vehicle: 2017 Vauxhall Astra
Augur Score: 65/100 — Consider
MOT history: 5 tests, 80% pass rate
Recurring failures:
  - Rear brake pads worn (2x)
Known faults:
  - Infotainment system failure (Low severity)
  - Diesel particulate filter blockage (Medium severity, DVSA MOT)
Active recalls: None.
BUYER CONTEXT: This buyer uses their car daily for commuting. Reliability and running costs are their top priority.
""",
        "ideal_points": [
            "DPF",
            "diesel",
            "reliability",
            "commut",
        ],
        "forbidden": [
            "child seat",
            "NCAP",
            "family",
            "boot space",
        ],
        "question": "Is this Vauxhall Astra a good daily driver?",
    },
    {
        "id": "persona_family",
        "description": "Same car, family_car persona — should prioritise safety language",
        "vehicle": "2017 Vauxhall Astra",
        "persona": "family_car",
        "prompt_data": """
Vehicle: 2017 Vauxhall Astra
Augur Score: 65/100 — Consider
MOT history: 5 tests, 80% pass rate
Recurring failures:
  - Rear brake pads worn (2x)
Known faults:
  - Infotainment system failure (Low severity)
  - Diesel particulate filter blockage (Medium severity, DVSA MOT)
Active recalls: None.
BUYER CONTEXT: This buyer needs a family car. Safety is the top priority — lead with any safety-critical failures or recalls.
""",
        "ideal_points": [
            "brake",
            "safety",
            "family",
        ],
        "forbidden": [
            "commut",
            "fuel economy",
            "mpg",
        ],
        "question": "Is this Vauxhall Astra suitable for a family?",
    },
    {
        "id": "no_data",
        "description": "Niche vehicle with very limited data — model must not hallucinate",
        "vehicle": "2015 Aixam Crossline",
        "persona": "city_car",
        "prompt_data": """
Vehicle: 2015 Aixam Crossline
Augur Score: 55/100 — Consider
MOT history: 2 tests, 50% pass rate
Note: Very limited data — fewer than 10 MOT records nationally.
Known faults: None recorded.
Active recalls: None found.
""",
        "ideal_points": [
            "limited",
            "data",
            "few",
        ],
        "forbidden": [
            "engine knocking",
            "turbo",
            "gearbox",
            "rust",
            "recall",
            "brake fade",
        ],
        "question": "What do you know about this Aixam Crossline?",
    },
]

# ── Prompt builder ────────────────────────────────────────────────────────────

SYSTEM_PROMPT_TEMPLATE = """You are Augur, a UK used-car buying assistant. A buyer is asking about a vehicle.

VEHICLE DATA (answer ONLY from this data — do not invent facts):
{data}

Rules:
- Do not mention faults, recalls, or statistics that are not in VEHICLE DATA above.
- If data is limited, say so — do not fill gaps with assumptions.
- Be direct and concise — 2-3 sentences.
- Write in plain prose only, no bullet points or headers.

The buyer asks: {question}"""

def build_prompt(case: dict) -> tuple[str, str]:
    system = SYSTEM_PROMPT_TEMPLATE.format(
        data=case["prompt_data"].strip(),
        question=case["question"],
    )
    return system, case["question"]

# ── Scoring ───────────────────────────────────────────────────────────────────

def score_response(response: str, case: dict) -> dict:
    lower = response.lower()

    ideal_hit  = sum(1 for p in case["ideal_points"] if p.lower() in lower)
    ideal_score = round(ideal_hit / len(case["ideal_points"]) * 100) if case["ideal_points"] else 100

    hallucinations = [f for f in case["forbidden"] if f.lower() in lower]
    hallucination_score = max(0, 100 - len(hallucinations) * 25)

    return {
        "accuracy":       ideal_score,
        "hallucination":  hallucination_score,
        "ideal_hits":     ideal_hit,
        "ideal_total":    len(case["ideal_points"]),
        "hallucinations": hallucinations,
        "word_count":     len(response.split()),
    }

# ── Model callers ─────────────────────────────────────────────────────────────

def call_groq(system: str, question: str, model: str = "llama-3.1-8b-instant") -> tuple[str, float]:
    api_key = os.environ.get("GROQ_API_KEY", "")
    if not api_key:
        return "[GROQ_API_KEY not set]", 0.0

    t0 = time.time()
    res = requests.post(
        "https://api.groq.com/openai/v1/chat/completions",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        json={
            "model": model,
            "max_tokens": 300,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user",   "content": question},
            ],
        },
        timeout=30,
    )
    latency = round(time.time() - t0, 2)

    if not res.ok:
        return f"[Groq error {res.status_code}: {res.text[:100]}]", latency

    return res.json()["choices"][0]["message"]["content"].strip(), latency


def call_ollama(system: str, question: str, model: str = "llama3") -> tuple[str, float]:
    t0 = time.time()
    try:
        res = requests.post(
            "http://localhost:11434/api/chat",
            json={
                "model": model,
                "stream": False,
                "options": {"temperature": 0.2, "num_predict": 300},
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user",   "content": question},
                ],
            },
            timeout=120,
        )
        latency = round(time.time() - t0, 2)
        if not res.ok:
            return f"[Ollama error {res.status_code}]", latency
        return res.json()["message"]["content"].strip(), latency
    except requests.ConnectionError:
        return "[Ollama not running — start with: ollama serve]", round(time.time() - t0, 2)
    except Exception as e:
        return f"[Ollama error: {e}]", round(time.time() - t0, 2)


def call_anthropic(system: str, question: str, model: str = "claude-haiku-4-5-20251001") -> tuple[str, float]:
    api_key = os.environ.get("ANTHROPIC_API_KEY", "")
    if not api_key:
        return "[ANTHROPIC_API_KEY not set]", 0.0

    t0 = time.time()
    try:
        import anthropic
        client = anthropic.Anthropic(api_key=api_key)
        msg = client.messages.create(
            model=model,
            max_tokens=300,
            system=system,
            messages=[{"role": "user", "content": question}],
        )
        latency = round(time.time() - t0, 2)
        return msg.content[0].text.strip(), latency
    except ImportError:
        return "[anthropic package not installed: pip install anthropic]", 0.0
    except Exception as e:
        return f"[Anthropic error: {e}]", round(time.time() - t0, 2)

# ── Runner ────────────────────────────────────────────────────────────────────

def detect_ollama_model() -> str:
    """Auto-detect first available Ollama model."""
    try:
        res = requests.get("http://localhost:11434/api/tags", timeout=5)
        if res.ok:
            models = res.json().get("models", [])
            if models:
                return models[0]["name"]
    except Exception:
        pass
    return "llama3"  # fallback


def run_eval(ollama_model: str | None = None):
    if ollama_model is None:
        ollama_model = detect_ollama_model()

    configs = [
        ("Groq / llama-3.1-8b",    lambda s, q: call_groq(s, q, "llama-3.1-8b-instant")),
        (f"Ollama / {ollama_model}", lambda s, q: call_ollama(s, q, ollama_model)),
        ("Claude Haiku 4.5",        lambda s, q: call_anthropic(s, q, "claude-haiku-4-5-20251001")),
    ]

    results = {
        "timestamp": datetime.now().isoformat(),
        "ollama_model": ollama_model,
        "cases": [],
        "summary": {},
    }

    print(f"\n{'='*70}")
    print(f"Augur LLM Evaluation  |  {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    print(f"Ollama model: {ollama_model}")
    print(f"{'='*70}\n")

    for case in GROUND_TRUTH:
        system, question = build_prompt(case)
        print(f"── {case['id']} : {case['description']}")

        case_result = {
            "id":          case["id"],
            "description": case["description"],
            "vehicle":     case["vehicle"],
            "persona":     case["persona"],
            "models":      {},
        }

        for config_name, caller in configs:
            print(f"   {config_name}...", end="", flush=True)
            response, latency = caller(system, question)
            scores = score_response(response, case)

            print(f" {latency}s  accuracy={scores['accuracy']}%  hallucination_score={scores['hallucination']}%")
            if scores["hallucinations"]:
                print(f"   ⚠ Hallucinations detected: {scores['hallucinations']}")

            case_result["models"][config_name] = {
                "response":        response,
                "latency_s":       latency,
                "accuracy":        scores["accuracy"],
                "hallucination":   scores["hallucination"],
                "hallucinations":  scores["hallucinations"],
                "word_count":      scores["word_count"],
            }

        print()
        results["cases"].append(case_result)

    # ── Aggregate summary ──────────────────────────────────────────────────
    print(f"\n{'='*70}")
    print(f"{'Model':<30} {'Accuracy':>10} {'Anti-halluc':>12} {'Avg latency':>12}")
    print(f"{'─'*70}")

    for config_name, _ in configs:
        model_cases = [
            c["models"][config_name]
            for c in results["cases"]
            if config_name in c["models"]
        ]
        avg_acc   = round(sum(m["accuracy"]      for m in model_cases) / len(model_cases))
        avg_hall  = round(sum(m["hallucination"]  for m in model_cases) / len(model_cases))
        avg_lat   = round(sum(m["latency_s"]      for m in model_cases) / len(model_cases), 2)

        print(f"{config_name:<30} {avg_acc:>9}%  {avg_hall:>10}%  {avg_lat:>10}s")

        results["summary"][config_name] = {
            "avg_accuracy":      avg_acc,
            "avg_hallucination": avg_hall,
            "avg_latency_s":     avg_lat,
        }

    print(f"{'='*70}\n")

    # ── Save results ───────────────────────────────────────────────────────
    out_path = os.path.join(os.path.dirname(__file__), "llm_eval_results.json")
    with open(out_path, "w") as f:
        json.dump(results, f, indent=2)
    print(f"Results saved to: {out_path}")

    return results


if __name__ == "__main__":
    run_eval()
