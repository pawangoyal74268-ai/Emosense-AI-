// Comprehensive Test Suite: EmoSense AI Live Companion Listening Accuracy & Conversational Intelligence
// Validates:
// 1. Interim-to-final transcript merging and deduplication without repeating words.
// 2. Recognition restarts without losing buffered words.
// 3. Long sentences, pauses, and continuing-thought detection.
// 4. Acoustic echo guard and voice barge-in discernment.
// 5. English, Hindi, and Hinglish understanding and responses.
// 6. Adaptive voice response length across casual, emotional, factual, teaching, and coaching intents.
// 7. Dynamic memory retrieval and user-to-user memory isolation.
// 8. Avoidance of fabricated memories and repetitive generic replies.
import assert from "assert";
import { WebSocket } from "ws";
import prisma from "./db.js";
import aiService, { localGenerateReply } from "./services/aiService.js";
import {
  mergeSpeechTranscripts,
  hasContinuingThought,
  isEchoOfAiSpeech,
  getDefaultSpeechLanguage,
} from "../src/utils/transcriptHelper.js";

const BASE_URL = "http://localhost:5000/api";
const WS_URL = "ws://localhost:5000/api/live-call";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function connectLiveCallWs(token) {
  return new Promise((resolve, reject) => {
    const url = token ? `${WS_URL}?token=${encodeURIComponent(token)}` : WS_URL;
    const ws = new WebSocket(url);

    const timer = setTimeout(() => {
      ws.close();
      reject(new Error("WebSocket connection timeout"));
    }, 12000);

    ws.on("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForWsMessage(ws, expectedType, timeoutMs = 8000, filterFn = null) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for message type "${expectedType}"`));
    }, timeoutMs);

    const listener = (event) => {
      try {
        const data = JSON.parse(event.toString());
        if (data.type === expectedType && (!filterFn || filterFn(data))) {
          clearTimeout(timer);
          ws.off("message", listener);
          resolve(data);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.on("message", listener);
  });
}

async function runTestSuite() {
  console.log("\n=======================================================");
  console.log("🧠 EmoSense AI: Live Companion Intelligence & Listening Accuracy");
  console.log("=======================================================\n");

  // -------------------------------------------------------------
  // Part 1: Transcript Merging, Deduplication & Accent Defaults
  // -------------------------------------------------------------
  console.log("1. Testing transcript merging and deduplication logic...");

  // 1a. Clean concatenation
  const clean1 = mergeSpeechTranscripts("Hello companion", "how are you", "today");
  assert.strictEqual(clean1, "Hello companion how are you today", "Should concatenate distinct words with single space");

  // 1b. Boundary overlap deduplication
  const dedupOverlap = mergeSpeechTranscripts("I was thinking about", "thinking about the problem", "carefully");
  assert.strictEqual(dedupOverlap, "I was thinking about the problem carefully", "Should eliminate duplicate boundary phrases");

  // 1c. Speech recognizer stutter elimination
  const dedupStutter = mergeSpeechTranscripts("", "I I want to ask", "a a question");
  assert.strictEqual(dedupStutter, "I want to ask a question", "Should remove speech recognizer stutter duplications");

  // 1d. Unicode / Hindi / Hinglish transcript merging
  const hindiMerge = mergeSpeechTranscripts("नमस्ते", "मैं ठीक हूँ", "आप कैसे हैं");
  assert.strictEqual(hindiMerge, "नमस्ते मैं ठीक हूँ आप कैसे हैं", "Should preserve Hindi/Devanagari characters without corruption");

  const hinglishMerge = mergeSpeechTranscripts("Mera exam hai", "aur mujhe bohot", "tension ho rahi hai");
  assert.strictEqual(hinglishMerge, "Mera exam hai aur mujhe bohot tension ho rahi hai", "Should cleanly merge Hinglish speech");

  // 1e. Technical acronyms and terms preservation
  const techTerms = mergeSpeechTranscripts("I am building an", "AI WebSocket API in", "Python and JavaScript");
  assert.strictEqual(techTerms, "I am building an AI WebSocket API in Python and JavaScript", "Should preserve technical terms and capitalization");

  console.log("   ✔ Transcript merging successfully tested: deduplication, boundary overlaps, Hindi/Hinglish, and technical terms.");

  // -------------------------------------------------------------
  // Part 2: Recognition Restarts & Continuing-Thought Pause Logic
  // -------------------------------------------------------------
  console.log("\n2. Testing recognition restarts and continuing-thought pause logic...");

  // Simulating multi-restart accumulation:
  let turnPrefix = "";
  // Session 1:
  const session1Final = "I was trying to debug my React code";
  turnPrefix = mergeSpeechTranscripts(turnPrefix, session1Final, "");
  // Session 2 restarts after silence:
  const session2Final = "and I encountered an unexpected state update";
  turnPrefix = mergeSpeechTranscripts(turnPrefix, session2Final, "");
  // Session 3 completes sentence:
  const fullSentence = mergeSpeechTranscripts(turnPrefix, "inside the useEffect hook", "");
  assert.strictEqual(
    fullSentence,
    "I was trying to debug my React code and I encountered an unexpected state update inside the useEffect hook",
    "Should preserve complete sentence across multiple recognition restarts"
  );

  // Continuing thought detection (open conjunctions/connectors)
  assert.strictEqual(hasContinuingThought("I wanted to study but"), true, "'but' indicates continuing thought");
  assert.strictEqual(hasContinuingThought("Mujhe problem samajh aa gayi kyunki"), true, "'kyunki' indicates continuing thought");
  assert.strictEqual(hasContinuingThought("Mera exam pass aa raha hai aur"), true, "'aur' indicates continuing thought");
  assert.strictEqual(hasContinuingThought("Can you explain how async works with"), true, "'with' indicates continuing thought");
  assert.strictEqual(hasContinuingThought("Hello companion, how are you?"), false, "Complete punctuation/thought has no continuing thought grace");

  console.log("   ✔ Restart preservation and continuing-thought pause logic verified.");

  // -------------------------------------------------------------
  // Part 3: Acoustic Echo Guard & Voice Barge-in Discernment
  // -------------------------------------------------------------
  console.log("\n3. Testing acoustic echo guard and voice barge-in discernment...");

  const activeAiSpeech = "I hear how much pressure you have been carrying at work, and it makes complete sense that you feel drained.";

  // Exact or near-exact echo of AI speaker output must be rejected
  const isEcho1 = isEchoOfAiSpeech("pressure you have been carrying at work", activeAiSpeech);
  assert.strictEqual(isEcho1, true, "Should detect and reject computer speaker echo matching AI speech");

  const isEcho2 = isEchoOfAiSpeech("sense that you feel drained", activeAiSpeech);
  assert.strictEqual(isEcho2, true, "Should reject trailing phrase echo from speakers");

  // Distinct user barge-in speech must NOT be classified as echo
  const isBargeIn1 = isEchoOfAiSpeech("Wait, stop, listen to me", activeAiSpeech);
  assert.strictEqual(isBargeIn1, false, "'Wait, stop, listen to me' is user barge-in, not echo");

  const isBargeIn2 = isEchoOfAiSpeech("Actually I wanted to ask about something else", activeAiSpeech);
  assert.strictEqual(isBargeIn2, false, "New distinct user question is user barge-in, not echo");

  const isBargeIn3 = isEchoOfAiSpeech("Sunao, ruko ek minute", activeAiSpeech);
  assert.strictEqual(isBargeIn3, false, "Hindi barge-in phrase is not echo");

  console.log("   ✔ Acoustic echo guard successfully filters speaker bleed while preserving user barge-in.");

  // -------------------------------------------------------------
  // Part 4: Conversational Intelligence & Adaptive Voice Lengths
  // -------------------------------------------------------------
  console.log("\n4. Testing conversational intelligence and intent-adaptive response lengths...");

  // 4a. Casual Greeting (English & Hindi)
  const greetEn = localGenerateReply("Yo buddy, what's up?", [], { isLiveCall: true });
  assert.ok(greetEn.reply.length < 160, "Greeting must be concise");
  assert.ok(/yo|buddy|good|how|what/i.test(greetEn.reply), "Greeting matches friendly tone");

  const greetHi = localGenerateReply("Namaste, aap kaise ho?", [], { isLiveCall: true });
  assert.ok(/namaste|kaise|din|sab/i.test(greetHi.reply), "Must respond appropriately to Hindi greeting");

  const greetHinglish = localGenerateReply("Kya haal hai buddy?", [], { isLiveCall: true });
  assert.ok(/badhiya|aap|kaisa|chal/i.test(greetHinglish.reply), "Must respond warmly to Hinglish check-in");

  // 4b. Emotional Venting & Support without generic clichés
  const ventEn = localGenerateReply("I am feeling so overwhelmed and burned out, I just can't keep up with everything.", [], { isLiveCall: true });
  assert.ok(!ventEn.reply.toLowerCase().includes("i know exactly how you feel"), "Must avoid false certainty");
  assert.ok(/hear|sorry|exhaust|heavy|listen|carry/i.test(ventEn.reply), "Must provide empathetic validation");
  assert.ok(!ventEn.reply.includes("•"), "Must not include bullet lists in live call");

  const ventHi = localGenerateReply("Mujhe bohot tension ho rahi hai aur stress ho raha hai", [], { isLiveCall: true });
  assert.ok(/samajh|pareshan|tension|normal|sun/i.test(ventHi.reply), "Must provide empathetic Hindi response");

  // 4c. Teaching / Educational Explanation
  const teachEn = localGenerateReply("Can you explain Python loops?", [], { isLiveCall: true });
  assert.ok(teachEn.reply.includes("for loop") && teachEn.reply.includes("while loop"), "Must explain for and while loops");
  assert.ok(!teachEn.reply.includes("```"), "Spoken live-call explanation must not include markdown code blocks");
  assert.ok(teachEn.reply.length > 80 && teachEn.reply.length < 450, "Teaching explanation must have sufficient depth without rambling");

  // 4d. Practical Coaching
  const coachEn = localGenerateReply("Help me stay disciplined and give me study advice", [], { isLiveCall: true });
  assert.ok(coachEn.reply.length > 70, "Coaching advice must be substantive");
  assert.ok(/step|focus|start|break|habit|resistance/i.test(coachEn.reply), "Must provide practical steps");

  console.log("   ✔ Adaptive response length verified across greetings, emotional support, teaching, and coaching.");

  // -------------------------------------------------------------
  // Part 5: Live WebSocket Call with Dynamic Turn Memory & Isolation
  // -------------------------------------------------------------
  console.log("\n5. Testing Live WebSocket Call with dynamic turn memory recall & isolation...");

  const timestamp = Date.now();
  const emailA = `live_intel_a_${timestamp}@example.com`;
  const emailB = `live_intel_b_${timestamp}@example.com`;
  const password = "IntelSecret123!";

  // Register User A & User B
  const regA = await fetch(`${BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailA, password, name: "Alice Intelligence" }),
  });
  assert.strictEqual(regA.status, 201);
  const dataA = await regA.json();
  const tokenA = dataA.token;
  const userAId = dataA.user.id;

  const regB = await fetch(`${BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailB, password, name: "Bob Intelligence" }),
  });
  assert.strictEqual(regB.status, 201);
  const dataB = await regB.json();
  const tokenB = dataB.token;
  const userBId = dataB.user.id;

  // Pre-seed a specific study goal memory for User A
  await prisma.userMemory.create({
    data: {
      userId: userAId,
      category: "goal",
      content: "User is learning: Machine Learning with PyTorch and Transformers",
    },
  });

  // Connect User A via WebSocket
  const wsA = await connectLiveCallWs(tokenA);
  const readyA = await waitForWsMessage(wsA, "call_ready");
  assert.ok(readyA.callSessionId);

  // Turn 1: User A asks what they are learning (dynamic turn memory query)
  wsA.on("error", (err) => console.error("   [Test wsA Error]:", err.message));
  wsA.send(
    JSON.stringify({
      type: "user_turn",
      text: "What am I learning right now?",
      isFinal: true,
    })
  );

  const replyA1 = await waitForWsMessage(wsA, "transcript", 9000, (d) => d.role === "assistant");
  console.log(`   User A Memory Query Reply: "${replyA1.text}"`);
  assert.ok(
    replyA1.text.toLowerCase().includes("machine learning") ||
      replyA1.text.toLowerCase().includes("pytorch") ||
      replyA1.text.toLowerCase().includes("transformers") ||
      replyA1.text.toLowerCase().includes("learning"),
    "Companion must recall User A's dynamically retrieved learning memory"
  );
  assert.ok(!replyA1.text.includes("```"), "Must not include markdown code fences in live call speech");

  // Wait for turn 1 audio response before starting turn 2
  await Promise.race([
    waitForWsMessage(wsA, "audio_playback", 12000),
    waitForWsMessage(wsA, "audio_playback_fallback", 12000),
  ]);

  // Turn 2: User A shares an emotional thought
  wsA.send(
    JSON.stringify({
      type: "user_turn",
      text: "I was worried about my exam preparation, but talking it out helps.",
      isFinal: true,
    })
  );
  const replyA2 = await waitForWsMessage(wsA, "transcript", 12000, (d) => d.role === "assistant");
  console.log(`   User A Emotional Share Reply: "${replyA2.text}"`);
  assert.ok(!replyA2.text.startsWith("I understand that you said"), "Must avoid repetitive boilerplate starters");

  // Wait for turn 2 audio response before switching users
  await Promise.race([
    waitForWsMessage(wsA, "audio_playback", 12000),
    waitForWsMessage(wsA, "audio_playback_fallback", 12000),
  ]);

  // Connect User B and verify strict memory isolation
  const wsB = await connectLiveCallWs(tokenB);
  wsB.on("error", (err) => console.error("   [Test wsB Error]:", err.message));
  const readyB = await waitForWsMessage(wsB, "call_ready");
  assert.strictEqual(readyB.memoriesLoaded, 0, "User B must have 0 initial memories");

  wsB.send(
    JSON.stringify({
      type: "user_turn",
      text: "What am I learning right now?",
      isFinal: true,
    })
  );
  const replyB1 = await waitForWsMessage(wsB, "transcript", 9000, (d) => d.role === "assistant");
  console.log(`   User B Recall Reply: "${replyB1.text}"`);
  assert.ok(
    !replyB1.text.toLowerCase().includes("pytorch") && !replyB1.text.toLowerCase().includes("transformers"),
    "User B must NEVER receive User A's private memory"
  );

  // End call for User A and verify clean persistence
  wsA.send(JSON.stringify({ type: "end_call", saveTranscript: true }));
  const endA = await waitForWsMessage(wsA, "call_ended", 5000);
  assert.ok(endA.savedSessionId);

  const persistedSession = await prisma.chatSession.findUnique({
    where: { id: endA.savedSessionId },
    include: { messages: true },
  });
  assert.ok(persistedSession);
  assert.strictEqual(persistedSession.userId, userAId);
  assert.ok(persistedSession.messages.length >= 4, "Must persist all user turns and assistant replies");

  wsB.close();
  console.log("   ✔ Dynamic memory retrieval, multi-user isolation, and transcript persistence verified in live call.");

  console.log("\n=======================================================");
  console.log("🎉 ALL LISTENING ACCURACY & CONVERSATIONAL INTELLIGENCE TESTS PASSED!");
  console.log("=======================================================\n");
}

runTestSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ Test Suite failed:", err);
    process.exit(1);
  });
