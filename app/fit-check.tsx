import { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";

// ── Constants ─────────────────────────────────────────────────────────────────

const C = {
  bg:          "#080a07",
  glass:       "rgba(255,255,255,0.08)" as const,
  glassBorder: "rgba(255,255,255,0.15)" as const,
  accent:      "#c2d635",
  textPrimary: "#ffffff",
  textMuted:   "#888",
  red:         "#ef4444",
  amber:       "#f59e0b",
};

// ── Label maps ────────────────────────────────────────────────────────────────

const USAGE_LABELS: Record<string, string> = {
  daily_commuter: "Daily commuter",
  family_car:     "Family car",
  cheap_car:      "Budget car",
  city_car:       "City car",
  workhorse:      "Workhorse",
};

const BODY_LABELS: Record<string, string> = {
  hatchback:   "Hatchback",
  saloon:      "Saloon",
  estate:      "Estate",
  suv:         "SUV",
  coupe:       "Coupé",
  convertible: "Convertible",
  pickup:      "Pickup / Van",
};

const TRANSMISSION_LABELS: Record<string, string> = {
  manual:        "Manual",
  automatic:     "Automatic",
  no_preference: "No preference",
};

const BUDGET_LABELS: Record<string, string> = {
  under_500:  "Under £500",
  "500_1500": "£500 – £1,500",
  "1500_3000":"£1,500 – £3,000",
  no_limit:   "No set limit",
};

const SELLER_LABELS: Record<string, string> = {
  private:     "Private seller",
  indie_dealer:"Independent dealer",
  main_dealer: "Main dealer",
  unsure:      "Not sure yet",
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function FitCheckScreen() {
  const router = useRouter();

  const [persona, setPersona] = useState<Record<string, any> | null>(null);
  const [loadingPersona, setLoadingPersona] = useState(true);
  const [reg, setReg] = useState("");

  useEffect(() => {
    AsyncStorage.getItem("augur_persona").then((raw) => {
      try {
        if (raw) setPersona(JSON.parse(raw));
      } catch { /* ignore */ }
      setLoadingPersona(false);
    });
  }, []);

  const normalisedReg = reg.trim().toUpperCase().replace(/\s+/g, "");
  const canSearch = normalisedReg.length >= 2;

  function handleSearch() {
    if (!canSearch) return;
    router.push(`/fit-results?reg=${normalisedReg}`);
  }

  // ── Persona summary row ──────────────────────────────────────────────────
  function PersonaRow({ label, value }: { label: string; value: string }) {
    return (
      <View style={styles.personaRow}>
        <Text style={styles.personaLabel}>{label}</Text>
        <Text style={styles.personaValue}>{value}</Text>
      </View>
    );
  }

  const bodyTypeStr = persona
    ? ((persona.body_type ?? []) as string[])
        .map((b) => BODY_LABELS[b] ?? b)
        .join(", ") || "Any"
    : "—";

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      {/* ── Intro ── */}
      <Text style={styles.heading}>Is this right for me?</Text>
      <Text style={styles.subheading}>
        Enter a reg plate and Augur will score the car against your saved preferences — body type, transmission, usage, and budget.
      </Text>

      {/* ── Persona summary ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your profile</Text>

        {loadingPersona ? (
          <ActivityIndicator color={C.accent} style={{ marginTop: 12 }} />
        ) : persona ? (
          <>
            <PersonaRow label="Usage"        value={USAGE_LABELS[persona.usage] ?? persona.usage ?? "—"} />
            <PersonaRow label="Body type"    value={bodyTypeStr} />
            <PersonaRow label="Transmission" value={TRANSMISSION_LABELS[persona.transmission] ?? persona.transmission ?? "—"} />
            <PersonaRow label="Budget"       value={BUDGET_LABELS[persona.budget] ?? persona.budget ?? "—"} />
            <PersonaRow label="Seller type"  value={SELLER_LABELS[persona.seller] ?? persona.seller ?? "—"} />
          </>
        ) : (
          <View style={styles.noPersona}>
            <Text style={styles.noPersonaText}>
              You haven't set up your profile yet. Complete the survey so Augur knows what you're looking for.
            </Text>
            <TouchableOpacity
              style={styles.surveyButton}
              onPress={() => router.push("/onboarding")}
            >
              <Text style={styles.surveyButtonText}>Set up profile</Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          style={styles.editLink}
          onPress={() => router.push("/onboarding")}
        >
          <Text style={styles.editLinkText}>Edit preferences</Text>
        </TouchableOpacity>
      </View>

      {/* ── Reg input ── */}
      <View style={styles.inputCard}>
        <Text style={styles.cardTitle}>Car to check</Text>
        <Text style={styles.inputHint}>UK registration plate</Text>
        <TextInput
          style={styles.regInput}
          placeholder="e.g. AB12 CDE"
          placeholderTextColor={C.textMuted}
          value={reg}
          onChangeText={setReg}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={handleSearch}
        />
      </View>

      {/* ── Submit ── */}
      <TouchableOpacity
        style={[styles.submitButton, !canSearch && styles.submitDisabled]}
        onPress={handleSearch}
        disabled={!canSearch}
        activeOpacity={0.8}
      >
        <Text style={styles.submitText}>Check fit</Text>
      </TouchableOpacity>

      <Text style={styles.caveat}>
        Fit score is based on your profile preferences and general knowledge of the vehicle model. It doesn't replace a full vehicle check.
      </Text>
    </ScrollView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: C.bg,
  },
  container: {
    padding: 20,
    paddingBottom: 40,
    gap: 16,
  },

  heading: {
    fontSize: 24,
    fontWeight: "700",
    color: C.textPrimary,
    marginBottom: 4,
  },
  subheading: {
    fontSize: 14,
    color: C.textMuted,
    lineHeight: 20,
    marginBottom: 4,
  },

  // ── Persona card ──────────────────────────────────────────────────────────
  card: {
    backgroundColor: C.glass,
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 14,
    padding: 16,
    gap: 2,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: C.accent,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 10,
  },
  personaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.06)",
  },
  personaLabel: {
    fontSize: 14,
    color: C.textMuted,
  },
  personaValue: {
    fontSize: 14,
    color: C.textPrimary,
    fontWeight: "600",
    flexShrink: 1,
    textAlign: "right",
    marginLeft: 8,
  },

  noPersona: {
    gap: 12,
    paddingVertical: 8,
  },
  noPersonaText: {
    fontSize: 14,
    color: C.textMuted,
    lineHeight: 20,
  },
  surveyButton: {
    backgroundColor: C.accent,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: "center",
  },
  surveyButtonText: {
    fontSize: 14,
    fontWeight: "700",
    color: C.bg,
  },

  editLink: {
    marginTop: 10,
    alignSelf: "flex-end",
  },
  editLinkText: {
    fontSize: 13,
    color: C.accent,
  },

  // ── Input card ────────────────────────────────────────────────────────────
  inputCard: {
    backgroundColor: C.glass,
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 14,
    padding: 16,
  },
  inputHint: {
    fontSize: 13,
    color: C.textMuted,
    marginBottom: 8,
  },
  regInput: {
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 22,
    fontWeight: "700",
    color: C.textPrimary,
    letterSpacing: 4,
    textAlign: "center",
  },

  // ── Submit ────────────────────────────────────────────────────────────────
  submitButton: {
    backgroundColor: C.accent,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: "center",
  },
  submitDisabled: {
    opacity: 0.35,
  },
  submitText: {
    fontSize: 16,
    fontWeight: "700",
    color: C.bg,
  },

  caveat: {
    fontSize: 12,
    color: C.textMuted,
    textAlign: "center",
    lineHeight: 18,
    paddingHorizontal: 8,
  },
});
