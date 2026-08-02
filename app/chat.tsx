import { useState, useRef, useEffect, useCallback } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Animated,
} from "react-native";
import { useRouter } from "expo-router";

// ── Config ────────────────────────────────────────────────────────────────────

const CHAT_FUNCTION_URL =
  "https://xtwyfppaksarclsdlzti.supabase.co/functions/v1/augur-chat";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh0d3lmcHBha3NhcmNsc2RsenRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE1MDQ0MjIsImV4cCI6MjA5NzA4MDQyMn0.2tF9YmxFky0MT7Y6jn3bCn3GX21FgzPevB84uv8N42A";

// ── Types ─────────────────────────────────────────────────────────────────────

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

// ── Design tokens ─────────────────────────────────────────────────────────────

const C = {
  bg:          "#080a07",
  glass:       "rgba(255,255,255,0.08)" as const,
  glassBorder: "rgba(255,255,255,0.15)" as const,
  userBubble:  "#c2d635",
  aiBubble:    "rgba(255,255,255,0.09)" as const,
  accent:      "#c2d635",
  textPrimary: "#ffffff",
  textMuted:   "#888",
  textDim:     "#555",
};

// ── Suggestion chips ──────────────────────────────────────────────────────────

const SUGGESTIONS = [
  "What do you know about AB12 CDE?",
  "Is a Ford Focus 2015 reliable?",
  "What are common faults on a VW Golf Mk7?",
  "How do I check if a car has active recalls?",
  "What should I look out for on a used BMW 3 Series?",
];

// ── Typing indicator ──────────────────────────────────────────────────────────

function TypingIndicator() {
  const dot1 = useRef(new Animated.Value(0)).current;
  const dot2 = useRef(new Animated.Value(0)).current;
  const dot3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const anim = (dot: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(dot, { toValue: 1, duration: 300, useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0, duration: 300, useNativeDriver: true }),
          Animated.delay(600),
        ])
      );

    const a = anim(dot1, 0);
    const b = anim(dot2, 200);
    const c = anim(dot3, 400);
    a.start(); b.start(); c.start();
    return () => { a.stop(); b.stop(); c.stop(); };
  }, []);

  const dotStyle = (anim: Animated.Value) => ({
    ...typingStyles.dot,
    opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }),
    transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) }],
  });

  return (
    <View style={typingStyles.container}>
      <Animated.View style={dotStyle(dot1)} />
      <Animated.View style={dotStyle(dot2)} />
      <Animated.View style={dotStyle(dot3)} />
    </View>
  );
}

const typingStyles = StyleSheet.create({
  container: { flexDirection: "row", gap: 5, padding: 14, alignItems: "center" },
  dot:       { width: 7, height: 7, borderRadius: 4, backgroundColor: C.textMuted },
});

// ── Message bubble ─────────────────────────────────────────────────────────────

function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === "user";
  return (
    <View style={[bubbleStyles.row, isUser && bubbleStyles.rowUser]}>
      {!isUser && (
        <View style={bubbleStyles.avatar}>
          <Text style={bubbleStyles.avatarText}>A</Text>
        </View>
      )}
      <View style={[bubbleStyles.bubble, isUser ? bubbleStyles.userBubble : bubbleStyles.aiBubble]}>
        <Text style={[bubbleStyles.text, isUser && bubbleStyles.userText]}>
          {message.content}
        </Text>
      </View>
    </View>
  );
}

const bubbleStyles = StyleSheet.create({
  row:        { flexDirection: "row", alignItems: "flex-end", gap: 8, marginBottom: 12 },
  rowUser:    { flexDirection: "row-reverse" },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.accent,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
    marginBottom: 2,
  },
  avatarText: { fontSize: 12, fontWeight: "900", color: C.bg },
  bubble: {
    maxWidth: "78%",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userBubble: {
    backgroundColor: C.userBubble,
    borderBottomRightRadius: 4,
  },
  aiBubble: {
    backgroundColor: C.aiBubble,
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderBottomLeftRadius: 4,
  },
  text:     { fontSize: 15, color: C.textPrimary, lineHeight: 22 },
  userText: { color: C.bg },
});

// ── Main component ────────────────────────────────────────────────────────────

export default function ChatScreen() {
  const router = useRouter();
  const [messages, setMessages]     = useState<Message[]>([]);
  const [input, setInput]           = useState("");
  const [loading, setLoading]       = useState(false);
  const [activeReg, setActiveReg]   = useState<string | null>(null);
  const listRef = useRef<FlatList>(null);

  const addMessage = useCallback((role: "user" | "assistant", content: string) => {
    const msg: Message = { id: Date.now().toString() + role, role, content };
    setMessages(prev => [...prev, msg]);
    return msg;
  }, []);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
  }, []);

  const sendMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    setInput("");
    addMessage("user", trimmed);
    setLoading(true);
    scrollToBottom();

    try {
      // Build history for context (last 8 messages to keep context manageable)
      const historyForApi = messages.slice(-8).map(m => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch(CHAT_FUNCTION_URL, {
        method:  "POST",
        headers: {
          "Content-Type":  "application/json",
          "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          message:    trimmed,
          history:    historyForApi,
          active_reg: activeReg,
        }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = await res.json();

      // Update active reg if one was detected
      if (data.detected_reg) setActiveReg(data.detected_reg);

      addMessage("assistant", data.response ?? "Sorry, I couldn't get a response.");
    } catch (err: any) {
      addMessage("assistant", "Something went wrong. Check your connection and try again.");
    } finally {
      setLoading(false);
      scrollToBottom();
    }
  }, [messages, loading, activeReg, addMessage, scrollToBottom]);

  // ── Render ─────────────────────────────────────────────────────────────────

  const isEmpty = messages.length === 0;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={90}
    >
      {/* ── Message list ── */}
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={m => m.id}
        renderItem={({ item }) => <MessageBubble message={item} />}
        contentContainerStyle={[styles.listContent, isEmpty && styles.listContentEmpty]}
        ListHeaderComponent={
          isEmpty ? (
            <View style={styles.emptyState}>
              {/* Welcome */}
              <View style={styles.welcomeIcon}>
                <Text style={styles.welcomeEmoji}>🚗</Text>
              </View>
              <Text style={styles.welcomeTitle}>Ask Augur anything</Text>
              <Text style={styles.welcomeSubtitle}>
                I can look up specific cars by reg plate, tell you about model reliability, and explain what the DVSA data means.
              </Text>

              {/* Suggestions */}
              <Text style={styles.suggestionsLabel}>Try asking:</Text>
              {SUGGESTIONS.map((s, i) => (
                <TouchableOpacity
                  key={i}
                  style={styles.suggestionChip}
                  onPress={() => sendMessage(s)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.suggestionText}>{s}</Text>
                  <Text style={styles.suggestionArrow}>›</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null
        }
        ListFooterComponent={
          loading ? (
            <View style={[bubbleStyles.row, { marginBottom: 12 }]}>
              <View style={bubbleStyles.avatar}>
                <Text style={bubbleStyles.avatarText}>A</Text>
              </View>
              <View style={[bubbleStyles.bubble, bubbleStyles.aiBubble]}>
                <TypingIndicator />
              </View>
            </View>
          ) : null
        }
        onContentSizeChange={scrollToBottom}
      />

      {/* ── Active reg badge ── */}
      {activeReg && (
        <View style={styles.regBadge}>
          <Text style={styles.regBadgeText}>Talking about: {activeReg}</Text>
          <TouchableOpacity onPress={() => setActiveReg(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={styles.regBadgeClear}>✕</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── Input bar ── */}
      <View style={styles.inputBar}>
        <TextInput
          style={styles.input}
          placeholder="Ask about a car..."
          placeholderTextColor={C.textMuted}
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => sendMessage(input)}
          returnKeyType="send"
          multiline
          maxLength={500}
        />
        <TouchableOpacity
          style={[styles.sendButton, (!input.trim() || loading) && styles.sendButtonDisabled]}
          onPress={() => sendMessage(input)}
          disabled={!input.trim() || loading}
          activeOpacity={0.8}
        >
          {loading
            ? <ActivityIndicator size={18} color={C.bg} />
            : <Text style={styles.sendIcon}>↑</Text>
          }
        </TouchableOpacity>
      </View>

      {/* ── Clear conversation ── */}
      {messages.length > 0 && !loading && (
        <TouchableOpacity
          style={styles.clearBtn}
          onPress={() => { setMessages([]); setActiveReg(null); }}
        >
          <Text style={styles.clearBtnText}>Clear conversation</Text>
        </TouchableOpacity>
      )}
    </KeyboardAvoidingView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: C.bg,
  },

  // ── Message list ───────────────────────────────────────────────────────────
  listContent: {
    padding: 16,
    paddingBottom: 8,
  },
  listContentEmpty: {
    flexGrow: 1,
    justifyContent: "flex-end",
  },

  // ── Empty / welcome state ──────────────────────────────────────────────────
  emptyState: {
    paddingVertical: 24,
    gap: 4,
  },
  welcomeIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "rgba(194,214,53,0.15)",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  welcomeEmoji:    { fontSize: 26 },
  welcomeTitle:    { fontSize: 22, fontWeight: "700", color: C.textPrimary, marginBottom: 8 },
  welcomeSubtitle: { fontSize: 14, color: C.textMuted, lineHeight: 21, marginBottom: 24 },

  suggestionsLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: C.textMuted,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 10,
  },
  suggestionChip: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: C.glass,
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  suggestionText:  { fontSize: 14, color: C.textPrimary, flex: 1, lineHeight: 20 },
  suggestionArrow: { fontSize: 18, color: C.textMuted, marginLeft: 8 },

  // ── Active reg badge ───────────────────────────────────────────────────────
  regBadge: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(194,214,53,0.12)",
    borderTopWidth: 1,
    borderTopColor: "rgba(194,214,53,0.25)",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  regBadgeText:  { fontSize: 13, color: C.accent, fontWeight: "600" },
  regBadgeClear: { fontSize: 14, color: C.textMuted },

  // ── Input bar ──────────────────────────────────────────────────────────────
  inputBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    backgroundColor: C.bg,
  },
  input: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.07)",
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 15,
    color: C.textPrimary,
    maxHeight: 120,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.accent,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
  },
  sendButtonDisabled: { opacity: 0.35 },
  sendIcon: { fontSize: 18, fontWeight: "900", color: C.bg, lineHeight: 20 },

  // ── Clear button ───────────────────────────────────────────────────────────
  clearBtn: {
    paddingVertical: 6,
    alignItems: "center",
    backgroundColor: C.bg,
  },
  clearBtnText: { fontSize: 12, color: C.textDim },
});
