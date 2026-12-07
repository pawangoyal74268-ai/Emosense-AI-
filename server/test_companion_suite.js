// Comprehensive Test Suite: EmoSense AI Personal Companion
// Verifies all 10 core requirements:
// 1. Casual greetings receive concise, natural responses ("Yo buddy, what's up?").
// 2. Emotional messages receive empathetic responses without unsolicited advice.
// 3. Explicit requests for advice receive actionable guidance.
// 4. Educational questions receive clear explanations.
// 5. Relevant saved memories are used correctly.
// 6. Missing memories are never fabricated.
// 7. Existing chat persistence and history remain functional.
// 8. Users cannot access another user's memories (data isolation).
// 9. Missing Gemini configuration or provider errors are handled safely.
// 10. Existing voice and chat features remain compatible.
import assert from "assert";
import prisma from "./db.js";
import { localGenerateReply, categorizeGeminiError } from "./services/aiService.js";

const BASE_URL = "http://localhost:5000/api";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendChatMessage(body, token, maxRetries = 2) {
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const res = await fetch(`${BASE_URL}/chat/message`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    const data = await res.json();

    // If rate-limited on Gemini, wait briefly and retry
    if (data.fallback && data.error?.category === "api_quota_billing" && attempt <= maxRetries) {
      console.log(`   ⏳ Gemini rate-limit backoff (attempt ${attempt}/${maxRetries + 1}). Waiting 3s...`);
      await sleep(3000);
      continue;
    }

    return { res, data };
  }
}

async function runCompanionSuite() {
  console.log("\n=======================================================");
  console.log("🌟 EmoSense AI Personal Companion Comprehensive Test Suite");
  console.log("=======================================================\n");

  const timestamp = Date.now();
  const emailA = `companion_alice_${timestamp}@example.com`;
  const emailB = `companion_bob_${timestamp}@example.com`;
  const password = "CompanionSecret123!";

  // -------------------------------------------------------------
  // Setup: Register Test Users
  // -------------------------------------------------------------
  console.log("0. Setting up test users...");
  const regA = await fetch(`${BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailA, password, name: "Alice Companion" }),
  });
  assert.strictEqual(regA.status, 201, "User A registration failed");
  const dataA = await regA.json();
  const tokenA = dataA.token;
  const userAId = dataA.user.id;

  const regB = await fetch(`${BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailB, password, name: "Bob Companion" }),
  });
  assert.strictEqual(regB.status, 201, "User B registration failed");
  const dataB = await regB.json();
  const tokenB = dataB.token;
  const userBId = dataB.user.id;
  console.log("   ✔ User A and User B registered successfully.");

  // -------------------------------------------------------------
  // Test 1: Casual greetings receive concise, natural responses
  // -------------------------------------------------------------
  console.log("\n1. Testing Casual Friend greeting ('Yo buddy, what's up?')...");
  const { res: r1, data: d1 } = await sendChatMessage(
    { message: "Yo buddy, what's up?", history: [] },
    tokenA
  );
  assert.strictEqual(r1.status, 200);
  console.log(`   Reply: "${d1.reply}"`);
  assert.ok(d1.reply.length > 5, "Greeting reply must not be empty");
  assert.ok(d1.reply.length < 180, "Greeting reply must be concise (under 180 chars)");
  assert.ok(
    /yo|buddy|hey|up|good|how|doing|what/i.test(d1.reply),
    "Greeting should match friendly casual tone"
  );
  assert.deepStrictEqual(d1.suggestedActions, [], "Casual greeting must return empty suggestedActions");
  console.log("   ✔ Casual greeting received concise, natural friend reply with empty suggestedActions.");

  // -------------------------------------------------------------
  // Test 2: Emotional messages receive empathetic responses without unsolicited advice
  // -------------------------------------------------------------
  console.log("\n2. Testing Emotional Support / Venting without unsolicited advice...");
  const { res: r2, data: d2 } = await sendChatMessage(
    {
      message: "I am feeling so overwhelmed and burned out from work, I can never catch up on rest.",
      history: [],
    },
    tokenA
  );
  assert.strictEqual(r2.status, 200);
  console.log(`   Reply: "${d2.reply}"`);
  assert.ok(
    /hear|sorry|heavy|listen|understand|exhaust|rest|valid|overwhelm/i.test(d2.reply),
    "Response must show empathy and validation"
  );
  assert.ok(
    !d2.reply.toLowerCase().includes("i know exactly how you feel"),
    "Must not claim to know exactly how the user feels"
  );
  assert.ok(
    !d2.reply.toLowerCase().includes("step 1") && !d2.reply.toLowerCase().includes("breathing exercise"),
    "Must not dump unsolicited multi-step action plans when user is venting"
  );
  assert.deepStrictEqual(d2.suggestedActions, [], "Emotional venting must return empty suggestedActions");
  console.log("   ✔ Emotional message received empathetic validation without unsolicited advice lists.");

  // -------------------------------------------------------------
  // Test 3: Explicit requests for advice receive actionable guidance
  // -------------------------------------------------------------
  console.log("\n3. Testing Practical Coach with explicit request for advice...");
  const { res: r3, data: d3 } = await sendChatMessage(
    {
      message: "What should I do to stay disciplined and make progress on my goals? Give me advice.",
      history: [],
    },
    tokenA
  );
  assert.strictEqual(r3.status, 200);
  console.log(`   Reply preview: "${d3.reply.substring(0, 120)}..."`);
  assert.ok(
    Array.isArray(d3.suggestedActions) && d3.suggestedActions.length > 0,
    "Coaching/advice request must provide actionable suggestion chips"
  );
  console.log(`   Suggested actions: ${JSON.stringify(d3.suggestedActions)}`);
  console.log("   ✔ Practical Coach provided structured advice and actionable suggestion chips.");

  // -------------------------------------------------------------
  // Test 4: Educational questions receive clear explanations
  // -------------------------------------------------------------
  console.log("\n4. Testing Patient Teacher on complex concepts ('Explain asynchronous programming step by step')...");
  const { res: r4, data: d4 } = await sendChatMessage(
    {
      message: "Can you explain how asynchronous code works step by step? I'm still confused.",
      history: [],
    },
    tokenA
  );
  assert.strictEqual(r4.status, 200);
  console.log(`   Reply preview: "${d4.reply.substring(0, 140)}..."`);
  assert.ok(
    /async|wait|promise|synchronous|blocking|cafe|coffee|line|buzzer|order/i.test(d4.reply),
    "Explanation should explain async/sync concepts clearly or with analogies"
  );
  console.log("   ✔ Educational question received clear, patient, step-by-step explanation.");

  // -------------------------------------------------------------
  // Test 5: Relevant saved memories are used correctly
  // -------------------------------------------------------------
  console.log("\n5. Testing saved memory persistence and recall across sessions...");
  // Session 1: User mentions a project and learning goal
  const s1Msg = "I'm building EmoSense AI, an emotional wellness companion. I'm also learning Spanish for travel.";
  const { res: r5_1, data: d5_1 } = await sendChatMessage(
    { message: s1Msg, history: [] },
    tokenA
  );
  assert.strictEqual(r5_1.status, 200);
  const session1Id = d5_1.sessionId;

  // Verify memory was saved in the database for User A
  const memsA = await prisma.userMemory.findMany({ where: { userId: userAId } });
  console.log(`   User A memories in database: ${memsA.length}`);
  assert.ok(memsA.length >= 2, "Both project and learning goal should be saved in DB");

  // Session 2: User asks about their project in a brand new session
  const { res: r5_2, data: d5_2 } = await sendChatMessage(
    { message: "What project am I building?", history: [] },
    tokenA
  );
  assert.strictEqual(r5_2.status, 200);
  assert.notStrictEqual(d5_2.sessionId, session1Id, "Should be a distinct new session");
  console.log(`   Session 2 Reply: "${d5_2.reply}"`);
  assert.ok(
    d5_2.reply.toLowerCase().includes("emosense") ||
      d5_2.reply.toLowerCase().includes("wellness") ||
      d5_2.reply.toLowerCase().includes("companion"),
    "Companion must recall the saved project memory"
  );
  console.log("   ✔ Saved memories retrieved and used accurately across sessions.");

  // -------------------------------------------------------------
  // Test 6: Missing memories are never fabricated
  // -------------------------------------------------------------
  console.log("\n6. Testing missing memories are not fabricated...");
  const { res: r6, data: d6 } = await sendChatMessage(
    { message: "What kind of pet do I have?", history: [] },
    tokenA
  );
  assert.strictEqual(r6.status, 200);
  console.log(`   Reply: "${d6.reply}"`);
  assert.ok(
    /don'?t (?:[\w]+ )?(?:have|remember|recall|know)|haven'?t (?:[\w]+ )?(?:mentioned|told)|no (?:record|memory|saved)|not sure/i.test(d6.reply),
    "Assistant must honestly state it does not have a saved memory for unmentioned facts"
  );
  assert.ok(
    !/you have a (dog|cat|golden retriever|parrot|fish|hamster)/i.test(d6.reply),
    "Assistant must never fabricate an unmentioned pet"
  );
  console.log("   ✔ Missing memory query answered honestly without fabrication.");

  // -------------------------------------------------------------
  // Test 7: Existing chat persistence and history remain functional
  // -------------------------------------------------------------
  console.log("\n7. Testing chat session persistence and history endpoint...");
  const histRes = await fetch(`${BASE_URL}/chat/sessions/${session1Id}`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.strictEqual(histRes.status, 200);
  const histData = await histRes.json();
  assert.strictEqual(histData.session?.id, session1Id);
  assert.ok(
    Array.isArray(histData.session?.messages) && histData.session.messages.length >= 2,
    "Session history should have messages"
  );
  console.log(`   History messages count: ${histData.session.messages.length}`);
  console.log("   ✔ Chat persistence and history endpoint fully functional.");

  // -------------------------------------------------------------
  // Test 8: Users cannot access another user's memories
  // -------------------------------------------------------------
  console.log("\n8. Testing multi-user memory isolation (User B cannot access User A's memories)...");
  const { res: r8, data: d8 } = await sendChatMessage(
    { message: "What project am I building?", history: [] },
    tokenB
  );
  assert.strictEqual(r8.status, 200);
  console.log(`   User B Reply: "${d8.reply}"`);
  assert.ok(
    !d8.reply.toLowerCase().includes("emosense"),
    "User B must NEVER receive User A's project memory (EmoSense)"
  );
  assert.ok(
    /don'?t (have|remember|recall)|haven'?t mentioned|no (saved|stored|memory)/i.test(d8.reply),
    "User B should be told no saved memories exist yet"
  );

  // Directly check database isolation
  const memsB = await prisma.userMemory.findMany({ where: { userId: userBId } });
  assert.strictEqual(memsB.length, 0, "User B should have 0 memories in database");
  console.log("   ✔ Strict multi-user memory isolation verified: User B cannot access User A's memories.");

  // -------------------------------------------------------------
  // Test 9: Missing Gemini configuration or provider errors handled safely
  // -------------------------------------------------------------
  console.log("\n9. Testing safe fallback handling when external provider fails/unavailable...");
  // Test localGenerateReply directly to ensure fallback engine meets all companion requirements
  const localGreeting = localGenerateReply("Yo buddy, what's up?", [], {});
  assert.ok(localGreeting.reply.toLowerCase().includes("yo buddy"), "Local engine supports casual friend opener");
  assert.deepStrictEqual(localGreeting.suggestedActions, [], "Local greeting suggestedActions is empty");

  const localVenting = localGenerateReply("I am feeling really sad and overwhelmed", [], {});
  assert.ok(
    localVenting.reply.toLowerCase().includes("sorry") || localVenting.reply.toLowerCase().includes("listen"),
    "Local engine supports empathetic listener"
  );
  assert.deepStrictEqual(localVenting.suggestedActions, [], "Local venting suggestedActions is empty");

  const localCoach = localGenerateReply("Help me stay disciplined and motivated", [], { seeksAdvice: true });
  assert.ok(localCoach.suggestedActions.length > 0, "Local coach provides suggested actions");

  const localTeacher = localGenerateReply("I don't understand, explain more simply", [], {});
  assert.ok(
    localTeacher.reply.toLowerCase().includes("coffee") || localTeacher.reply.toLowerCase().includes("analogy"),
    "Local teacher provides intuitive analogy"
  );

  // Test error categorization function
  const errCat = categorizeGeminiError(403, { status: "PERMISSION_DENIED", message: "API key not valid" }, null);
  assert.strictEqual(errCat.category, "invalid_api_key");
  assert.strictEqual(errCat.status, 401);
  console.log("   ✔ Offline/fallback engine and error categorization handle provider failures safely.");

  // -------------------------------------------------------------
  // Test 10: Existing voice and chat features remain compatible
  // -------------------------------------------------------------
  console.log("\n10. Testing voice and chat feature compatibility...");
  // Verify chat message response properties expected by frontend Chat and voice player
  const { res: r10, data: d10 } = await sendChatMessage(
    { message: "Hello! Tell me something uplifting.", history: [] },
    tokenA
  );
  assert.strictEqual(r10.status, 200);
  assert.ok(typeof d10.reply === "string" && d10.reply.length > 0, "Response must include reply string");
  assert.ok("detectedMood" in d10, "Response must include detectedMood for mood tracking");
  assert.ok("detectedStress" in d10, "Response must include detectedStress for stress indicator");
  assert.ok(Array.isArray(d10.suggestedActions), "Response must include suggestedActions array");
  assert.ok(typeof d10.sessionId === "string", "Response must include sessionId for persistence");
  assert.ok(typeof d10.messageId === "string", "Response must include messageId for speech tracker");
  console.log("   ✔ All chat and voice contract properties (reply, mood, stress, actions, messageId, sessionId) intact.");

  console.log("\n=======================================================");
  console.log("🎉 ALL 10 COMPANION SUITE TESTS PASSED SUCCESSFULLY!");
  console.log("=======================================================\n");
}

runCompanionSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ Test suite failed:", err);
    process.exit(1);
  });
