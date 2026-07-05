import { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";

// ── Config ────────────────────────────────────────────────────────────────────

const SUPABASE_FUNCTION_URL =
  "https://xtwyfppaksarclsdlzti.supabase.co/functions/v1/vehicle-lookup";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh0d3lmcHBha3NhcmNsc2RsenRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE1MDQ0MjIsImV4cCI6MjA5NzA4MDQyMn0.2tF9YmxFky0MT7Y6jn3bCn3GX21FgzPevB84uv8N42A";

// ── Design tokens ─────────────────────────────────────────────────────────────

const C = {
  bg:          "#080a07",
  glass:       "rgba(255,255,255,0.08)" as const,
  glassBorder: "rgba(255,255,255,0.15)" as const,
  accent:      "#c2d635",
  good:        "#84cc16",
  amber:       "#f59e0b",
  red:         "#ef4444",
  textPrimary: "#ffffff",
  textMuted:   "#888",
  textDim:     "#555",
  danger:      "#e05530",
  warning:     "#e8a020",
};

// ── Types ─────────────────────────────────────────────────────────────────────

type PersonaFit = {
  body_type: string;
  transmission: string;
  scores: {
    body_type: number;
    transmission: number;
    usage: number;
    budget: number;
  };
  total: number;
  label: string;
  matches: string[];
  mismatches: string[];
};

type VehicleResult = {
  vehicle: { make: string; model: string; year: number; reg: string };
  score: number;
  verdict: string;
  summary: string;
  flags: { clockingDetected: boolean; recurringFailures: any[]; cleanStreak: number };
  population: { pass_rate: number; total_tests: number } | null;
  recalls: any[];
  persona_fit: PersonaFit | null;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function cleanText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/['''']/g, "'")
    .replace(/[""]/g, '"')
    .replace(/–|—/g, "-")
    .replace(/[◆■]/g, "'");
}

function fitColor(total: number): string {
  if (total >= 80) return C.accent;
  if (total >= 60) return C.good;
  if (total >= 40) return C.amber;
  return C.red;
}

function verdictColor(verdict: string): string {
  if (verdict === "Buy")     return C.accent;
  if (verdict === "Consider") return C.warning;
  return C.danger;
}

// ── Loading steps ─────────────────────────────────────────────────────────────

const LOADING_STEPS = [
  "Fetching MOT history",
  "Checking active recalls",
  "Analysing fault patterns",
  "Scoring persona fit",
];

// ── Dimension bar ─────────────────────────────────────────────────────────────

function DimensionBar({ label, score, max }: { label: string; score: number; max: number }) {
  const pct = Math.round((score / max) * 100);
  const col = pct >= 80 ? C.accent : pct >= 55 ? C.amber : C.red;
  return (
    <View style={dimStyles.row}>
      <Text style={dimStyles.label}>{label}</Text>
      <View style={dimStyles.track}>
        <View style={[dimStyles.fill, { width: `${pct}%`, backgroundColor: col }]} />
      </View>
      <Text style={[dimStyles.pts, { color: col }]}>{score}/{max}</Text>
    </View>
  );
}

const dimStyles = StyleSheet.create({
  row:   { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8 },
  label: { fontSize: 12, color: C.textMuted, width: 100 },
  track: { flex: 1, height: 5, backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 3, overflow: "hidden" },
  fill:  { height: "100%", borderRadius: 3 },
  pts:   { fontSize: 11, fontWeight: "700", width: 34, textAlign: "right" },
});

// ── Component ─────────────────────────────────────────────────────────────────

export default function FitResultsScreen() {
  const { reg } = useLocalSearchParams<{ reg: string }>();
  const router = useRouter();

  const [data, setData]       = useState<VehicleResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [loadingStep, setLoadingStep] = useState(0);
  const stepTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!reg) return;
    AsyncStorage.getItem("augur_persona").then((raw) => {
      fetchFitCheck(reg, raw ?? null);
    });
  }, [reg]);

  useEffect(() => {
    if (loading) {
      setLoadingStep(0);
      stepTimer.current = setInterval(() => {
        setLoadingStep(s => Math.min(s + 1, LOADING_STEPS.length - 1));
      }, 1600);
    } else {
      if (stepTimer.current) clearInterval(stepTimer.current);
    }
    return () => { if (stepTimer.current) clearInterval(stepTimer.current); };
  }, [loading]);

  const fetchFitCheck = async (reg: string, personaRaw: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ reg: reg.toUpperCase().replace(/\s/g, ""), mode: "fit" });
      if (personaRaw && personaRaw !== "none") qs.set("persona", personaRaw);
      const res = await fetch(`${SUPABASE_FUNCTION_URL}?${qs}`, {
        headers: { Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
    } catch (e: any) {
      setError(e.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  // ── Loading ──────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={styles.centered}>
        <Text style={styles.loadingReg}>{reg}</Text>
        <View style={styles.loadingSteps}>
          {LOADING_STEPS.map((label, i) => {
            const done    = i < loadingStep;
            const current = i === loadingStep;
            return (
              <View key={i} style={styles.loadingRow}>
                <View style={[styles.loadingDot, done && styles.dotDone, current && styles.dotActive]}>
                  {done    && <Text style={styles.loadingCheck}>✓</Text>}
                  {current && <ActivityIndicator size={10} color={C.bg} />}
                </View>
                <Text style={[styles.stepText, done && styles.stepDone, current && styles.stepActive]}>
                  {label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Failed to load: {error}</Text>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backBtnText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!data) return null;

  const fit  = data.persona_fit;
  const fc   = fit ? fitColor(fit.total) : C.textMuted;
  const vc   = verdictColor(data.verdict);
  const noPersona = !fit;

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>

      {/* ── Vehicle header ── */}
      <Text style={styles.vehicleHeader}>
        {data.vehicle.year} {data.vehicle.make} {data.vehicle.model}
        <Text style={styles.vehicleReg}>  ·  {data.vehicle.reg}</Text>
      </Text>

      {/* ── Fit score card ── */}
      <View style={[styles.card, { borderColor: fc, borderWidth: 1.5 }]}>
        <Text style={styles.cardLabel}>Persona Fit</Text>

        {noPersona ? (
          <View style={styles.noPersonaBox}>
            <Text style={styles.noPersonaText}>
              No profile found. Set up your preferences to get a fit score.
            </Text>
            <TouchableOpacity
              style={[styles.ctaBtn, { backgroundColor: C.accent, marginTop: 10 }]}
              onPress={() => router.push("/onboarding")}
            >
              <Text style={[styles.ctaBtnText, { color: C.bg }]}>Set up profile</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Score circle + label */}
            <View style={styles.fitScoreRow}>
              <View style={[styles.fitCircle, { borderColor: fc }]}>
                <Text style={[styles.fitNumber, { color: fc }]}>{fit!.total}</Text>
                <Text style={[styles.fitMax, { color: fc }]}>/100</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fitLabel, { color: fc }]}>{fit!.label.toUpperCase()}</Text>
                <Text style={styles.fitVehicleType}>
                  {fit!.body_type ? `${fit!.body_type.charAt(0).toUpperCase() + fit!.body_type.slice(1)}` : ""}
                  {fit!.transmission ? ` · ${fit!.transmission.charAt(0).toUpperCase() + fit!.transmission.slice(1)}` : ""}
                </Text>
              </View>
            </View>

            {/* Dimension bars */}
            <View style={styles.dimSection}>
              <DimensionBar label="Body type"    score={fit!.scores.body_type}    max={30} />
              <DimensionBar label="Transmission" score={fit!.scores.transmission} max={20} />
              <DimensionBar label="Usage"        score={fit!.scores.usage}        max={30} />
              <DimensionBar label="Budget"       score={fit!.scores.budget}       max={20} />
            </View>

            {/* Matches */}
            {fit!.matches.length > 0 && (
              <View style={styles.matchSection}>
                {fit!.matches.map((m, i) => (
                  <View key={i} style={styles.matchRow}>
                    <Text style={styles.matchIcon}>✓</Text>
                    <Text style={styles.matchText}>{m}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Mismatches */}
            {fit!.mismatches.length > 0 && (
              <View style={styles.mismatchSection}>
                {fit!.mismatches.map((m, i) => (
                  <View key={i} style={styles.mismatchRow}>
                    <Text style={styles.mismatchIcon}>✗</Text>
                    <Text style={styles.mismatchText}>{m}</Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
      </View>

      {/* ── Caveat ── */}
      <View style={styles.caveatBanner}>
        <Text style={styles.caveatText}>
          Fit score is based on general knowledge of this model. It doesn't reflect the specific condition of this vehicle — always check the full report before buying.
        </Text>
      </View>

      {/* ── Reliability card ── */}
      <View style={[styles.card, { borderColor: vc, borderWidth: 1.5 }]}>
        <Text style={styles.cardLabel}>Augur Reliability Score</Text>
        <View style={styles.reliabilityRow}>
          <View style={[styles.reliabilityCircle, { borderColor: vc }]}>
            <Text style={[styles.reliabilityNumber, { color: vc }]}>{data.score}</Text>
            <Text style={[styles.reliabilityMax, { color: vc }]}>/100</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.verdictLabel, { color: vc }]}>{data.verdict.toUpperCase()}</Text>
            <Text style={styles.reliabilitySub}>
              {data.flags.recurringFailures.length > 0
                ? `${data.flags.recurringFailures.length} recurring failure${data.flags.recurringFailures.length > 1 ? "s" : ""}`
                : data.recalls?.length > 0
                ? `${data.recalls.length} active recall${data.recalls.length > 1 ? "s" : ""}`
                : "No major issues found"}
            </Text>
          </View>
        </View>

        {/* AI summary */}
        {data.summary && (
          <Text style={styles.summaryText}>{cleanText(data.summary)}</Text>
        )}
      </View>

      {/* ── Fraud warning ── */}
      {data.flags.clockingDetected && (
        <View style={[styles.card, styles.dangerCard]}>
          <Text style={styles.dangerTitle}>Odometer Fraud Detected</Text>
          <Text style={styles.dangerBody}>
            The mileage decreased between MOT tests — strong evidence the odometer has been tampered with. Avoid this vehicle.
          </Text>
        </View>
      )}

      {/* ── Full report CTA ── */}
      <TouchableOpacity
        style={styles.ctaBtn}
        onPress={() => router.push(`/results?reg=${data.vehicle.reg}`)}
        activeOpacity={0.8}
      >
        <Text style={styles.ctaBtnText}>See full vehicle report</Text>
      </TouchableOpacity>

      {/* ── Edit profile link ── */}
      <TouchableOpacity
        style={styles.editLink}
        onPress={() => router.push("/fit-check")}
      >
        <Text style={styles.editLinkText}>Check a different car</Text>
      </TouchableOpacity>

    </ScrollView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  scroll:  { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, paddingBottom: 48, gap: 12 },
  centered:{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: C.bg, paddingHorizontal: 40 },
  errorText: { color: C.red, fontSize: 16, textAlign: "center", marginBottom: 16 },

  // ── Loading ───────────────────────────────────────────────────────────────
  loadingReg: {
    fontSize: 28,
    fontWeight: "800",
    color: C.textPrimary,
    letterSpacing: 3,
    marginBottom: 36,
    textTransform: "uppercase",
  },
  loadingSteps: { gap: 20, width: "100%" },
  loadingRow:   { flexDirection: "row", alignItems: "center", gap: 14 },
  loadingDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: C.textDim,
    justifyContent: "center",
    alignItems: "center",
  },
  dotDone:       { backgroundColor: C.accent, borderColor: C.accent },
  dotActive:     { backgroundColor: C.accent, borderColor: C.accent },
  loadingCheck:  { fontSize: 13, fontWeight: "900", color: C.bg },
  stepText:      { fontSize: 15, color: C.textDim },
  stepDone:      { color: C.textMuted },
  stepActive:    { color: C.textPrimary, fontWeight: "600" },

  // ── Vehicle header ────────────────────────────────────────────────────────
  vehicleHeader: { fontSize: 13, color: C.textMuted },
  vehicleReg:    { color: C.textDim },

  // ── Card ──────────────────────────────────────────────────────────────────
  card: {
    backgroundColor: C.glass,
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 16,
    padding: 16,
  },
  cardLabel: {
    fontSize: 11,
    color: C.textMuted,
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginBottom: 12,
  },

  // ── Fit score ─────────────────────────────────────────────────────────────
  fitScoreRow: { flexDirection: "row", alignItems: "center", gap: 20, marginBottom: 20 },
  fitCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 3,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
  },
  fitNumber:      { fontSize: 36, fontWeight: "900", letterSpacing: -1, lineHeight: 38 },
  fitMax:         { fontSize: 11, fontWeight: "600", opacity: 0.6 },
  fitLabel:       { fontSize: 22, fontWeight: "900", letterSpacing: 1.5, marginBottom: 4 },
  fitVehicleType: { fontSize: 12, color: C.textMuted },

  dimSection: { marginBottom: 16 },

  // ── Matches / mismatches ──────────────────────────────────────────────────
  matchSection:  { gap: 6, marginBottom: 8 },
  matchRow:      { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  matchIcon:     { fontSize: 13, color: C.accent, marginTop: 1, width: 14 },
  matchText:     { fontSize: 13, color: C.textPrimary, flex: 1, lineHeight: 19 },

  mismatchSection: { gap: 6, marginTop: 4 },
  mismatchRow:     { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  mismatchIcon:    { fontSize: 13, color: C.amber, marginTop: 1, width: 14 },
  mismatchText:    { fontSize: 13, color: C.textMuted, flex: 1, lineHeight: 19 },

  // ── No persona ────────────────────────────────────────────────────────────
  noPersonaBox:  { gap: 4 },
  noPersonaText: { fontSize: 14, color: C.textMuted, lineHeight: 20 },

  // ── Caveat banner ─────────────────────────────────────────────────────────
  caveatBanner: {
    backgroundColor: "rgba(255,180,0,0.08)",
    borderLeftWidth: 3,
    borderLeftColor: C.amber,
    borderRadius: 10,
    padding: 12,
  },
  caveatText: { fontSize: 12, color: C.textMuted, lineHeight: 18 },

  // ── Reliability card ──────────────────────────────────────────────────────
  reliabilityRow: { flexDirection: "row", alignItems: "center", gap: 20, marginBottom: 14 },
  reliabilityCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2.5,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
  },
  reliabilityNumber: { fontSize: 28, fontWeight: "900", letterSpacing: -1, lineHeight: 30 },
  reliabilityMax:    { fontSize: 10, fontWeight: "600", opacity: 0.6 },
  verdictLabel:      { fontSize: 22, fontWeight: "900", letterSpacing: 2, marginBottom: 2 },
  reliabilitySub:    { fontSize: 12, color: C.textMuted },
  summaryText:       { fontSize: 14, color: C.textPrimary, lineHeight: 22 },

  // ── Danger card ───────────────────────────────────────────────────────────
  dangerCard:  { borderLeftWidth: 3, borderLeftColor: C.red },
  dangerTitle: { fontSize: 13, fontWeight: "700", color: C.red, marginBottom: 4 },
  dangerBody:  { fontSize: 14, color: C.textPrimary, lineHeight: 21 },

  // ── CTA ───────────────────────────────────────────────────────────────────
  ctaBtn: {
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: "center",
  },
  ctaBtnText: {
    fontSize: 15,
    fontWeight: "700",
    color: C.textPrimary,
  },

  editLink: { alignSelf: "center", paddingVertical: 8 },
  editLinkText: { fontSize: 13, color: C.accent },

  backBtn: { marginTop: 16, paddingVertical: 10, paddingHorizontal: 24, borderRadius: 8, borderWidth: 1, borderColor: C.glassBorder },
  backBtnText: { color: C.textPrimary, fontSize: 14 },
});
