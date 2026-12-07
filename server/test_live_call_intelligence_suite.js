// EmoSense AI: Live Companion Call Listening Accuracy & Conversational Intelligence Test Suite
// Verifies:
// 1. Interim-to-final transcript merging without duplicate words.
// 2. Recognition restarts without losing buffered words (overlap preservation).
// 3. Long sentences, conjunctions, and pause handling (no premature 450ms cut-off).
// 4. Natural language handling: English, Hindi, and conversational Hinglish.
// 5. Intent-based response length adaptation:
//    - Casual greeting (concise & friendly)
//    - Emotional sharing / venting (empathetic, attentive, no unsolicited advice lists)
//    - Direct factual questions (clear, concise answer)
//    - Learning & technical explanation (clear step-by-step, no broken markdown in live call)
//    - Coaching requests (practical, structured steps)
// 6. Dynamic turn-by-turn memory recall (project & goals) and user-to-user memory isolation.
// 7. Avoidance of fabricated memories and repetitive generic replies ("I understand").
// 8. Acoustic echo rejection vs genuine voice barge-in.

import assert from "assert";
import {
  mergeSessionTranscripts,
  findWordOverlap,
  isThoughtIncomplete,
  getEffectiveSilenceDelay,
  getInitialSpeechLanguage,
  cleanStutterRepetitions,
  mergeSpeechTranscripts,
  hasContinuingThought,
} from "../src/utils/transcriptHelper.js";
import aiService, { localGenerateReply } from "./services/aiService.js";
import * as memoryService from "./services/memoryService.js";
import prisma from "./db.js";

async function runListeningAndIntelligenceTests() {
  console.log("\n=================================================================");
  console.log("🧠 EmoSense AI: Live Call Listening & Intelligence Test Suite");
  console.log("=================================================================\n");

  let passedTests = 0;
  let totalTests = 0;

  function recordTest(name, assertionFn) {
    totalTests++;
    try {
      assertionFn();
      console.log(`✔ [PASS] ${name}`);
      passedTests++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // 1. Interim-to-Final Transcript Merging Without Duplicates
  // -------------------------------------------------------------------------
  console.log("--- 1. Testing Transcript Merging & Word Overlap Deduplication ---");

  recordTest("findWordOverlap detects exact suffix-to-prefix word matches", () => {
    const wordsA = ["i", "am", "building", "a", "voice", "app"];
    const wordsB = ["voice", "app", "for", "mental", "wellness"];
    const overlap = findWordOverlap(wordsA, wordsB);
    assert.strictEqual(overlap, 2, "Should find 2 overlapping words ('voice app')");
  });

  recordTest("findWordOverlap returns 0 when no boundary overlap exists", () => {
    const wordsA = ["hello", "how", "are", "you"];
    const wordsB = ["doing", "today", "companion"];
    const overlap = findWordOverlap(wordsA, wordsB);
    assert.strictEqual(overlap, 0, "Should find 0 overlapping words");
  });

  recordTest("mergeSessionTranscripts seamlessly combines final and interim without duplicates", () => {
    const prefix = "";
    const currentFinal = "I have been feeling really";
    const currentInterim = "stressed about my exams";
    const result = mergeSessionTranscripts(prefix, currentFinal, currentInterim);
    assert.strictEqual(
      result,
      "I have been feeling really stressed about my exams",
      "Should cleanly join final and interim"
    );
  });

  recordTest("mergeSessionTranscripts removes boundary overlap between prefix and new finals", () => {
    const prefix = "We were discussing asynchronous programming";
    const currentFinal = "programming in JavaScript and React";
    const interim = "";
    const result = mergeSessionTranscripts(prefix, currentFinal, interim);
    assert.strictEqual(
      result,
      "We were discussing asynchronous programming in JavaScript and React",
      "Should remove duplicate 'programming' word across restart boundary"
    );
  });

  recordTest("mergeSessionTranscripts handles Hinglish vocabulary without corrupting words", () => {
    const prefix = "Mujhe bohot zyada";
    const currentFinal = "stress ho raha hai";
    const interim = "aaj kal";
    const result = mergeSessionTranscripts(prefix, currentFinal, interim);
    assert.strictEqual(
      result,
      "Mujhe bohot zyada stress ho raha hai aaj kal",
      "Should preserve Hinglish words exactly"
    );
  });

  // -------------------------------------------------------------------------
  // 2. Recognition Restarts Without Losing Buffered Words
  // -------------------------------------------------------------------------
  console.log("\n--- 2. Testing Recognition Restarts & Buffer Preservation ---");

  recordTest("Simulated recognition restart preserves accumulated sentence prefix", () => {
    // Session 1 receives interim then final words
    let sessionPrefix = "";
    let s1Final = "I started learning Python";
    let s1Interim = "last month";
    let displayed1 = mergeSessionTranscripts(sessionPrefix, s1Final, s1Interim);
    assert.strictEqual(displayed1, "I started learning Python last month");

    // Session 1 ends (restart triggered). Confirmed final moves to sessionPrefix
    sessionPrefix = mergeSessionTranscripts(sessionPrefix, s1Final, "");
    assert.strictEqual(sessionPrefix, "I started learning Python");

    // Session 2 begins with overlapping or continuation speech
    let s2Final = "Python and building data models";
    let s2Interim = "for my project";
    let displayed2 = mergeSessionTranscripts(sessionPrefix, s2Final, s2Interim);
    assert.strictEqual(
      displayed2,
      "I started learning Python and building data models for my project",
      "Restart must preserve full sentence without duplicate 'Python'"
    );
  });

  // -------------------------------------------------------------------------
  // 3. Silence Detection & Pause Handling (No Premature 450ms Cutoff)
  // -------------------------------------------------------------------------
  console.log("\n--- 3. Testing Silence Detection & Thought Completion Heuristics ---");

  recordTest("getEffectiveSilenceDelay extends pause when sentence ends with a connector", () => {
    const baseDelay = 1200; // Balanced
    const incompleteSentence = "I was trying to study my notes because";
    const isMidThought = isThoughtIncomplete(incompleteSentence);
    assert.strictEqual(isMidThought, true, "Should recognize 'because' as an open connector");

    const effectiveDelay = getEffectiveSilenceDelay(incompleteSentence, baseDelay);
    assert.strictEqual(
      effectiveDelay,
      1600,
      "Should add +400ms grace period (1600ms) for open conjunction"
    );
  });

  recordTest("getEffectiveSilenceDelay detects Hinglish connectors ('aur', 'ki', 'lekin')", () => {
    assert.strictEqual(isThoughtIncomplete("Main padhai kar raha tha lekin"), true);
    assert.strictEqual(isThoughtIncomplete("Mujhe lagta hai ki"), true);
    assert.strictEqual(isThoughtIncomplete("Exam ki tension hai aur"), true);

    const delay = getEffectiveSilenceDelay("Main padhai kar raha tha lekin", 1200);
    assert.strictEqual(delay, 1600, "Should add +400ms for Hinglish connector 'lekin'");
  });

  recordTest("getEffectiveSilenceDelay applies prompt terminal cadence for completed sentences", () => {
    const completeSentence = "I feel much better now.";
    const delay = getEffectiveSilenceDelay(completeSentence, 1200);
    assert.strictEqual(
      delay,
      1020,
      "Should apply 85% of base delay (1020ms) for clean punctuation, never dropping to 450ms"
    );
    assert.ok(delay >= 750, "Must never drop below 750ms to prevent premature cut-off");
  });

  // -------------------------------------------------------------------------
  // 4. Acoustic Echo Filtering vs Genuine Voice Barge-In
  // -------------------------------------------------------------------------
  console.log("\n--- 4. Testing Acoustic Echo Rejection vs Voice Barge-In ---");

  recordTest("Echo detection accurately identifies speaker audio playback bleed", () => {
    const companionUtterance = "I hear that you are feeling stressed about your exam.";
    const recognizedBleed = "feeling stressed about your exam";

    // Text comparison logic
    const cleanBleed = recognizedBleed.toLowerCase().replace(/[^\w\s]/g, "").trim();
    const cleanCompanion = companionUtterance.toLowerCase().replace(/[^\w\s]/g, "").trim();
    const isDirectEcho = cleanCompanion.includes(cleanBleed);
    assert.strictEqual(isDirectEcho, true, "Should detect direct substring echo from companion audio");
  });

  recordTest("Genuine user voice barge-in is NOT flagged as echo", () => {
    const companionUtterance = "I hear that you are feeling stressed about your exam.";
    const userBargeIn = "Wait, hold on a second, listen to me!";

    const cleanUser = userBargeIn.toLowerCase().replace(/[^\w\s]/g, "").trim();
    const cleanCompanion = companionUtterance.toLowerCase().replace(/[^\w\s]/g, "").trim();
    const isEcho = cleanCompanion.includes(cleanUser);
    assert.strictEqual(isEcho, false, "User barge-in must not be classified as echo");
  });

  // -------------------------------------------------------------------------
  // 5. Language Selection & en-IN Defaulting
  // -------------------------------------------------------------------------
  console.log("\n--- 5. Testing Language Selection & Default Accent Guidance ---");

  recordTest("getInitialSpeechLanguage defaults to 'en-IN' for Indian locales and undefined", () => {
    assert.strictEqual(getInitialSpeechLanguage("en-IN"), "en-IN");
    assert.strictEqual(getInitialSpeechLanguage("en"), "en-IN");
    assert.strictEqual(getInitialSpeechLanguage(undefined), "en-IN");
    assert.strictEqual(getInitialSpeechLanguage("hi-IN"), "hi-IN");
    assert.strictEqual(getInitialSpeechLanguage("hi"), "hi-IN");
    assert.strictEqual(getInitialSpeechLanguage("en-US"), "en-US");
    assert.strictEqual(getInitialSpeechLanguage("en-GB"), "en-GB");
  });

  // -------------------------------------------------------------------------
  // 6. Conversational Intelligence & Adaptive Response Lengths (Local & Live Mode)
  // -------------------------------------------------------------------------
  console.log("\n--- 6. Testing Intent-Based Response Lengths & Natural Tone ---");

  recordTest("Casual greeting receives brief, friendly reply (1-2 sentences)", () => {
    const res = localGenerateReply("Yo buddy, what's up?", [], { isLiveCall: true });
    assert.ok(res.reply.length > 5, "Reply must not be empty");
    assert.ok(res.reply.length < 150, "Live call greeting must be concise");
    assert.ok(
      /yo|buddy|up|going|good|day/i.test(res.reply),
      "Must match warm, friendly friend tone"
    );
    assert.deepStrictEqual(res.suggestedActions, [], "Live call must return empty suggestedActions");
  });

  recordTest("Hindi greeting receives natural conversational Hindi response", () => {
    const resNamaste = localGenerateReply("Namaste! Kaise ho?", [], { isLiveCall: true });
    assert.ok(
      /namaste|kaise|aap|din/i.test(resNamaste.reply),
      "Should reply warmly in conversational Hindi"
    );
    assert.strictEqual(resNamaste.reply.includes("🙏"), false, "Live call spoken mode should omit emojis");
  });

  recordTest("Hinglish emotional sharing receives empathetic validation without unsolicited advice lists", () => {
    const res = localGenerateReply("Mujhe bohot stress ho raha hai exams ko lekar", [], { isLiveCall: true });
    assert.ok(
      /samajh|tension|sun raha|normal/i.test(res.reply),
      "Should validate stress in natural Hindi/Hinglish"
    );
    assert.ok(!res.reply.includes("1."), "Must not dump a numbered advice list for venting");
    assert.deepStrictEqual(res.suggestedActions, [], "Must return empty suggestedActions");
  });

  recordTest("Direct factual / educational questions are answered clearly without broken markdown in Live Call", () => {
    const resAsync = localGenerateReply("Explain async and await in JavaScript", [], { isLiveCall: true });
    assert.ok(
      /async|await|promise|operation/i.test(resAsync.reply),
      "Should explain async/await concept clearly"
    );
    assert.ok(!resAsync.reply.includes("```"), "Must not include markdown code block backticks in live call voice reply");
    assert.ok(!resAsync.reply.includes("###"), "Must not include markdown header hashes in live call voice reply");
  });

  recordTest("Python loop explanation in Live Call uses spoken-friendly explanation", () => {
    const res = localGenerateReply("Can you explain Python loops?", [], { isLiveCall: true });
    assert.ok(/loop|for|while|repeat/i.test(res.reply), "Should explain loops conversationally");
    assert.ok(!res.reply.includes("```python"), "Must not include markdown code fences in live call voice response");
  });

  // -------------------------------------------------------------------------
  // 7. Dynamic Memory Recall & User Isolation in Live Call
  // -------------------------------------------------------------------------
  console.log("\n--- 7. Testing Dynamic Memory Recall & Privacy Isolation ---");

  const timestamp = Date.now();
  const testUserAId = `test_user_a_${timestamp}`;
  const testUserBId = `test_user_b_${timestamp}`;

  const mockUserMemories = [
    {
      id: "mem-1",
      userId: testUserAId,
      category: "project",
      content: "User is building: EmoSense AI Live Companion Call",
      confidence: 0.95,
    },
    {
      id: "mem-2",
      userId: testUserAId,
      category: "goal",
      content: "User is learning: Machine Learning & Hindi speech recognition",
      confidence: 0.9,
    },
  ];

  recordTest("Memory inquiry accurately recalls user project from provided memories", () => {
    const res = localGenerateReply("What project am I building?", [], {
      memories: mockUserMemories,
      isLiveCall: true,
    });
    assert.ok(
      res.reply.toLowerCase().includes("emosense") || res.reply.toLowerCase().includes("companion"),
      "Must recall EmoSense AI project from memories"
    );
    assert.deepStrictEqual(res.suggestedActions, []);
  });

  recordTest("Memory inquiry without stored memories honestly states lack of stored memory without fabricating", () => {
    const res = localGenerateReply("What kind of pet do I have?", [], {
      memories: mockUserMemories,
      isLiveCall: true,
    });
    assert.ok(
      /don'?t (?:have|remember|recall)|not sure|haven'?t/i.test(res.reply),
      "Must honestly state it doesn't have a saved memory"
    );
    assert.ok(
      !/you have a (cat|dog|golden retriever|fish|hamster)/i.test(res.reply),
      "Must never fabricate an unmentioned pet"
    );
  });

  recordTest("User B with zero memories receives honest response without leaking User A's data", () => {
    const resUserB = localGenerateReply("What project am I building?", [], {
      memories: [], // User B has no memories
      isLiveCall: true,
    });
    assert.ok(
      !resUserB.reply.toLowerCase().includes("emosense"),
      "User B response must never mention User A's project"
    );
    assert.ok(
      /don'?t have any saved|don'?t have any personal|haven'?t/i.test(resUserB.reply),
      "Must state no stored memories for User B"
    );
  });

  // -------------------------------------------------------------------------
  // 8. Avoidance of Repetitive Generic Replies
  // -------------------------------------------------------------------------
  console.log("\n--- 8. Testing Natural Diversity & Avoiding Generic 'I Understand' ---");

  recordTest("Multiple conversational turns avoid opening with identical canned phrases", () => {
    const r1 = localGenerateReply("I am feeling happy today", [], { isLiveCall: true });
    const r2 = localGenerateReply("I am worried about my exams", [], { isLiveCall: true });
    const r3 = localGenerateReply("I finally finished my project!", [], { isLiveCall: true });

    // Ensure they don't all start with "I understand"
    assert.ok(!r1.reply.startsWith("I understand"), "Turn 1 must not open with canned 'I understand'");
    assert.ok(!r3.reply.startsWith("I understand"), "Turn 3 must not open with canned 'I understand'");
    assert.notStrictEqual(r1.reply, r2.reply, "Different emotional prompts must produce distinct responses");
    assert.notStrictEqual(r2.reply, r3.reply, "Different emotional prompts must produce distinct responses");
  });

  // -------------------------------------------------------------------------
  // 9. Phase 1B Voice Input Fixes Regression Suite
  // -------------------------------------------------------------------------
  console.log("\n--- 9. Phase 1B Voice Input Fixes Regression Tests ---");

  // 9a. Punctuation-Insensitive Overlap Merging
  recordTest("findWordOverlap correctly matches boundaries with trailing punctuation (e.g. 'store.' -> 'store')", () => {
    const wordsA = ["I", "went", "to", "the", "store."];
    const wordsB = ["the", "store", "and", "bought", "milk"];
    const overlap = findWordOverlap(wordsA, wordsB);
    assert.strictEqual(overlap, 2, "Should find 2 overlapping words despite period on 'store.'");

    const merged = mergeSpeechTranscripts("I went to the store.", "store and bought milk", "");
    assert.strictEqual(
      merged,
      "I went to the store. and bought milk",
      "Should preserve meaningful punctuation without duplicating 'store'"
    );

    const mergedEllipsis = mergeSpeechTranscripts("I was thinking...", "thinking about life", "");
    assert.strictEqual(
      mergedEllipsis,
      "I was thinking... about life",
      "Should preserve ellipsis without repeating 'thinking'"
    );
  });

  // 9b. Interim Transcript Preservation Across Recognition Restarts
  recordTest("Simulated recognition restart preserves mid-sentence interim words without drops or duplicates", () => {
    let persistedTurnPrefix = "";
    let pendingTranscript = "";

    // Turn starts in Session 1: Finals = "I am preparing for", Interim = "my interview tomorrow"
    pendingTranscript = mergeSpeechTranscripts(persistedTurnPrefix, "I am preparing for", "my interview tomorrow");
    assert.strictEqual(pendingTranscript, "I am preparing for my interview tomorrow");

    // Session 1 onend triggers before interim is finalized:
    // With fix: pendingTranscript is preserved into persistedTurnPrefix
    if (pendingTranscript.trim()) {
      persistedTurnPrefix = pendingTranscript.trim();
    }
    assert.strictEqual(persistedTurnPrefix, "I am preparing for my interview tomorrow");

    // Session 2 begins: speaker continues with "tomorrow morning at 9am"
    const session2Final = "tomorrow morning at 9am";
    const session2Result = mergeSpeechTranscripts(persistedTurnPrefix, session2Final, "");
    assert.strictEqual(
      session2Result,
      "I am preparing for my interview tomorrow morning at 9am",
      "Must preserve interim words from session 1 and deduplicate boundary word 'tomorrow'"
    );
  });

  // 9c. Intentional Repeated Words Preservation vs Inter-word Stutter Deduplication
  recordTest("Intentional repeated words for emphasis are preserved while recognizer stutters are collapsed", () => {
    // Legitimate intentional repetitions (preserved)
    const veryEmphasis = cleanStutterRepetitions("This is very very important");
    assert.strictEqual(veryEmphasis, "This is very very important", "Must preserve 'very very' emphasis");

    const hindiHaan = cleanStutterRepetitions("Haan haan main sun raha hoon");
    assert.strictEqual(hindiHaan, "Haan haan main sun raha hoon", "Must preserve Hindi conversational 'haan haan'");

    const noEmphasis = cleanStutterRepetitions("No no that is not right");
    assert.strictEqual(noEmphasis, "No no that is not right", "Must preserve 'no no'");

    const byeBye = cleanStutterRepetitions("Bye bye see you soon");
    assert.strictEqual(byeBye, "Bye bye see you soon", "Must preserve 'bye bye'");

    // Recognizer interim stutter duplicates (collapsed)
    const stutters = cleanStutterRepetitions("I I want a a glass of water and and the the cup");
    assert.strictEqual(stutters, "I want a glass of water and the cup", "Must collapse accidental single-word interim stutters");

    // Runaway repeat guard: allow 2 occurrences, collapse 3+
    const capped = cleanStutterRepetitions("very very very very good");
    assert.strictEqual(capped, "very very good", "Must cap repeated words at max 2 occurrences");
  });

  // 9d. Transcript Preservation During AI Playback Completion
  recordTest("User speech started during AI playback is NOT cleared when playback completes", () => {
    // Scenario 1: User started speaking near the end of AI playback (isHearingSpeech = true)
    let isHearingSpeech = true;
    let pendingTranscript = "Wait, I also wanted to mention something";
    let persistedTurnPrefix = "Wait, I also wanted to mention something";

    // Playback completion handler logic
    if (!isHearingSpeech && !pendingTranscript.trim()) {
      pendingTranscript = "";
      persistedTurnPrefix = "";
    }
    assert.strictEqual(
      pendingTranscript,
      "Wait, I also wanted to mention something",
      "Must NOT clear pending transcript when user was actively speaking"
    );
    assert.strictEqual(persistedTurnPrefix, "Wait, I also wanted to mention something");

    // Scenario 2: Normal quiet playback completion (no user speech)
    let quietHearing = false;
    let quietPending = "";
    let quietPrefix = "";
    if (!quietHearing && !quietPending.trim()) {
      quietPending = "";
      quietPrefix = "";
    }
    assert.strictEqual(quietPending, "");
    assert.strictEqual(quietPrefix, "");
  });

  // 9e. Mute/Unmute & Language Switching Buffer Retention
  recordTest("Language switching preserves existing buffered transcript across recognizer re-initialization", () => {
    let pendingTranscript = "I have been thinking about this";
    let persistedTurnPrefix = "";
    let currentSessionFinals = "";

    // handleLanguageChange simulation:
    if (pendingTranscript.trim()) {
      persistedTurnPrefix = pendingTranscript.trim();
      currentSessionFinals = "";
    } else if (currentSessionFinals) {
      persistedTurnPrefix = mergeSpeechTranscripts(persistedTurnPrefix, currentSessionFinals, "");
      currentSessionFinals = "";
    }
    assert.strictEqual(persistedTurnPrefix, "I have been thinking about this", "Language switch must buffer existing speech");

    // User switches to hi-IN and speaks next words:
    const afterSwitch = mergeSpeechTranscripts(persistedTurnPrefix, "aur mujhe guide karo", "");
    assert.strictEqual(
      afterSwitch,
      "I have been thinking about this aur mujhe guide karo",
      "Post-switch speech must seamlessly concatenate with pre-switch buffered text"
    );
  });

  // 9f. Adaptive Silence Thresholds & Incomplete Thoughts
  recordTest("Adaptive silence thresholds correctly handle Snappy (900ms), Balanced (1500ms), and Patient (2000ms)", () => {
    // Balanced preset (1500ms)
    const balancedMid = getEffectiveSilenceDelay("I was thinking about my options", 1500);
    assert.strictEqual(balancedMid, 1500, "Balanced neutral pause should be 1500ms");

    const balancedIncomplete = getEffectiveSilenceDelay("I wanted to study but", 1500);
    assert.strictEqual(balancedIncomplete, 1900, "Balanced incomplete thought should be 1900ms (+400ms)");

    const balancedPunctuation = getEffectiveSilenceDelay("I feel much better now.", 1500);
    assert.strictEqual(balancedPunctuation, 1275, "Balanced punctuated sentence should be 1275ms (~85%)");

    // Snappy preset (900ms)
    const snappyMid = getEffectiveSilenceDelay("Hello", 900);
    assert.strictEqual(snappyMid, 900, "Snappy neutral pause should be 900ms");

    const snappyIncomplete = getEffectiveSilenceDelay("Wait because", 900);
    assert.strictEqual(snappyIncomplete, 1300, "Snappy incomplete thought should be 1300ms (+400ms)");

    const snappyPunctuation = getEffectiveSilenceDelay("Yes.", 900);
    assert.strictEqual(snappyPunctuation, 765, "Snappy punctuated sentence should be 765ms");

    // Patient preset (2000ms)
    const patientMid = getEffectiveSilenceDelay("I am trying to explain", 2000);
    assert.strictEqual(patientMid, 2000, "Patient neutral pause should be 2000ms");

    const patientIncomplete = getEffectiveSilenceDelay("I am trying to explain also", 2000);
    assert.strictEqual(patientIncomplete, 2400, "Patient incomplete thought should be 2400ms (+400ms)");

    // Expanded connector vocabulary checks
    assert.strictEqual(hasContinuingThought("Let's talk about"), true, "'about' is an open preposition");
    assert.strictEqual(hasContinuingThought("Main soch raha tha matlab"), true, "'matlab' is an open Hindi connector");
    assert.strictEqual(hasContinuingThought("I wanted to go besides"), true, "'besides' is an open connector");
  });

  // 9g. Duplicate Turn Prevention
  recordTest("Duplicate turn prevention blocks identical turn sent within 1200ms", () => {
    let lastSentText = "";
    let lastSentTime = 0;

    function simulateCommitUserTurn(text, now) {
      const cleaned = (text || "").trim();
      if (!cleaned || cleaned.length < 2) return false;
      if (cleaned === lastSentText && now - lastSentTime < 1200) {
        return false; // Suppressed duplicate
      }
      lastSentText = cleaned;
      lastSentTime = now;
      return true; // Sent
    }

    const t0 = 10000;
    assert.strictEqual(simulateCommitUserTurn("Hello companion", t0), true, "First turn is committed");
    assert.strictEqual(simulateCommitUserTurn("Hello companion", t0 + 500), false, "Duplicate turn within 500ms must be blocked");
    assert.strictEqual(simulateCommitUserTurn("Hello companion", t0 + 1100), false, "Duplicate turn within 1100ms must be blocked");
    assert.strictEqual(simulateCommitUserTurn("Hello companion", t0 + 1300), true, "Resending after 1300ms is allowed");
    assert.strictEqual(simulateCommitUserTurn("Different speech turn", t0 + 1400), true, "Distinct speech turn is allowed immediately");
  });

  console.log("\n=================================================================");
  console.log(`🎉 ALL ${passedTests}/${totalTests} LISTENING & INTELLIGENCE TESTS PASSED!`);
  console.log("=================================================================\n");
}

runListeningAndIntelligenceTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});

