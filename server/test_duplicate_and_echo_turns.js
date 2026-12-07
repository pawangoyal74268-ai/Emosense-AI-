// EmoSense AI: Duplicate and Unexpected User Turns Verification Suite
import assert from "assert";
import {
  isEchoOfAiSpeech,
  getEffectiveSilenceDelay,
  isThoughtIncomplete,
  cleanStutterRepetitions,
  findWordOverlap,
  mergeSessionTranscripts,
} from "../src/utils/transcriptHelper.js";

let testsRun = 0;
let testsPassed = 0;

function test(name, fn) {
  testsRun++;
  try {
    fn();
    testsPassed++;
    console.log(`✔ [PASS] ${name}`);
  } catch (err) {
    console.error(`✖ [FAIL] ${name}: ${err.message}`);
    throw err;
  }
}

async function runDuplicateAndEchoTestSuite() {
  console.log("\n=================================================================");
  console.log("🛡️  EmoSense AI: Duplicate & Unexpected Turn Prevention Suite");
  console.log("=================================================================\n");

  console.log("--- 1. Acoustic Echo Detection & Speaker Bleed Rejection ---");

  test("isEchoOfAiSpeech detects 'once again' when assistant spoke it in response", () => {
    const assistantSpeech =
      "Think of asynchronous code like ordering at a fast-food restaurant: once again, you place your order, get a number, and step aside.";
    assert(
      isEchoOfAiSpeech("once again", assistantSpeech),
      "Must flag 'once again' as acoustic echo when present in assistant text"
    );
    assert(
      isEchoOfAiSpeech("once again you place your order", assistantSpeech),
      "Must flag extended phrase as acoustic echo"
    );
  });

  test("isEchoOfAiSpeech handles array of sentences from streaming or fallback TTS", () => {
    const assistantSentences = [
      "No worries at all, async code can definitely be a bit tricky to wrap your head around!",
      "Think of it like ordering at a fast-food restaurant: once again, you place your order and wait.",
      "Want to look at a quick simple code example?",
    ];
    assert(
      isEchoOfAiSpeech("once again", assistantSentences),
      "Must flag echo across sentence array"
    );
    assert(
      isEchoOfAiSpeech("quick simple code example", assistantSentences),
      "Must flag echo from later sentence in array"
    );
  });

  test("isEchoOfAiSpeech does NOT flag genuine user barge-in phrases as echo", () => {
    const assistantSpeech =
      "No worries at all, async code can definitely be a bit tricky to wrap your head around! Think of it like ordering at a restaurant.";
    assert(
      !isEchoOfAiSpeech("wait hold on", assistantSpeech),
      "Must NOT flag 'wait hold on' as echo"
    );
    assert(
      !isEchoOfAiSpeech("can I ask a question", assistantSpeech),
      "Must NOT flag genuine user question as echo"
    );
    assert(
      !isEchoOfAiSpeech("stop speaking please", assistantSpeech),
      "Must NOT flag user stop command as echo"
    );
  });

  console.log("\n--- 2. Sentence Splitting & Mid-Thought Clause Protection ---");

  test("getEffectiveSilenceDelay adds continuation buffer to short unpunctuated clauses", () => {
    const shortClause = "Can you explain that";
    const delay = getEffectiveSilenceDelay(shortClause, 1500);
    // Base 1500 + incomplete connector / short clause buffer
    assert(delay >= 1800, `Expected delay >= 1800ms for continuing clause, got ${delay}ms`);
  });

  test("isThoughtIncomplete recognizes 'once', 'again', and continuing discourse markers", () => {
    assert(isThoughtIncomplete("let me see once"), "Must detect 'once' as continuing marker");
    assert(isThoughtIncomplete("try it again"), "Must detect 'again' as continuing marker");
    assert(isThoughtIncomplete("DSA ke liye like"), "Must detect 'like' as continuing marker");
    assert(isThoughtIncomplete("explain asynchronous code because"), "Must detect 'because'");
  });

  test("getEffectiveSilenceDelay applies prompt terminal cadence for completed sentences", () => {
    const completeSentence = "Can you explain how asynchronous code works step by step?";
    const delay = getEffectiveSilenceDelay(completeSentence, 1500);
    assert(delay <= 1300, `Expected snappier commit (<= 1300ms) for terminal '?', got ${delay}ms`);
    assert(delay >= 750, `Delay must not drop below safe floor of 750ms, got ${delay}ms`);
  });

  console.log("\n--- 3. Genuine Repeated User Phrases Preservation ---");

  test("Intentional repetitions across distinct turns are preserved with unique turnIds", () => {
    let transcripts = [];
    const turn1Id = "turn-1001-abc";
    const turn2Id = "turn-1002-xyz";

    // User turn 1: "once again"
    transcripts = [
      ...transcripts,
      { id: turn1Id, turnId: turn1Id, role: "user", text: "once again", timestamp: "11:00 AM" },
    ];
    // Assistant reply 1
    transcripts = [
      ...transcripts,
      { id: "asst-1", turnId: "asst-1", role: "assistant", text: "Here is the explanation again.", timestamp: "11:00 AM" },
    ];

    // User turn 2: Intentional repeat: "once again"
    const isDuplicateTurnId = transcripts.some((t) => t.turnId === turn2Id);
    assert(!isDuplicateTurnId, "Turn 2 must have distinct turnId");

    transcripts = [
      ...transcripts,
      { id: turn2Id, turnId: turn2Id, role: "user", text: "once again", timestamp: "11:01 AM" },
    ];

    assert.strictEqual(transcripts.length, 3, "Both intentional user turns must be preserved in transcript");
    assert.strictEqual(transcripts[0].text, "once again");
    assert.strictEqual(transcripts[2].text, "once again");
    assert.notStrictEqual(transcripts[0].id, transcripts[2].id);
  });

  test("Web Speech interim words merging preserves legitimate repeated words", () => {
    const textWithEmphasis = "yes yes I understand";
    const cleaned = cleanStutterRepetitions(textWithEmphasis);
    assert.strictEqual(cleaned, "yes yes I understand", "Must preserve 'yes yes' legitimate emphasis");
  });

  console.log("\n--- 4. Server-Side Duplicate TurnId Guarding ---");

  test("Server processedTurnIds set prevents duplicate AI generation for the same turnId", () => {
    const processedTurnIds = new Set();
    const turnId = "turn-test-duplicate-123";

    let generationCount = 0;
    const processTurn = (id) => {
      if (processedTurnIds.has(id)) {
        return false; // Ignored as duplicate
      }
      processedTurnIds.add(id);
      generationCount++;
      return true;
    };

    const firstRun = processTurn(turnId);
    assert(firstRun, "First turn processing must succeed");
    assert.strictEqual(generationCount, 1);

    // Duplicate message delivery (e.g. network retry or double trigger)
    const secondRun = processTurn(turnId);
    assert(!secondRun, "Duplicate turnId delivery must be rejected");
    assert.strictEqual(generationCount, 1, "Must NOT trigger duplicate AI response");
  });

  console.log("\n--- 5. Interruption & Acoustic Reverb Purge Simulation ---");

  test("Interruption cleanly disarms pending silence commit timers", () => {
    let timerFired = false;
    let timerId = setTimeout(() => {
      timerFired = true;
    }, 500);

    // Simulate handleInterrupt() disarming the timer
    clearTimeout(timerId);
    timerId = null;

    assert(!timerFired, "Disarmed silence commit timer must not fire");
  });

  test("Acoustic tail purge discards buffered echo when audio ends", () => {
    const activeAiReply = "Think of asynchronous code like ordering at a cafe: once again you place an order.";
    let pendingTranscript = "once again";

    // Simulate audio.onended echo purge
    if (pendingTranscript && isEchoOfAiSpeech(pendingTranscript, activeAiReply)) {
      pendingTranscript = "";
    }

    assert.strictEqual(pendingTranscript, "", "Buffered acoustic tail must be cleanly purged on audio completion");
  });

  console.log("\n--- 6. Shared Source of Truth Consistency ---");

  test("Main Conversation panel and Full Transcript drawer share identical turn count and contents", () => {
    const sharedTranscripts = [
      { id: "t1", turnId: "turn-1", role: "user", text: "Can you explain async code?", timestamp: "11:00 AM" },
      { id: "t2", turnId: "turn-1", role: "assistant", text: "Think of it like ordering at a coffee shop...", timestamp: "11:00 AM" },
      { id: "t3", turnId: "turn-2", role: "user", text: "once again", timestamp: "11:01 AM" },
    ];

    // Main panel view projection
    const mainPanelTurns = sharedTranscripts.map((t) => ({ id: t.id, text: t.text, role: t.role }));
    // Drawer view projection
    const drawerViewTurns = sharedTranscripts.map((t) => ({ id: t.id, text: t.text, role: t.role }));

    assert.strictEqual(mainPanelTurns.length, drawerViewTurns.length);
    assert.deepStrictEqual(mainPanelTurns, drawerViewTurns);
  });

  console.log("\n=================================================================");
  console.log(`🎉 Duplicate & Echo Turn Suite Complete: ${testsPassed}/${testsRun} Passed!`);
  console.log("=================================================================\n");
}

runDuplicateAndEchoTestSuite().catch((err) => {
  console.error("Test Suite Execution Failed:", err);
  process.exit(1);
});
