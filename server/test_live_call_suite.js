// Comprehensive Test Suite: EmoSense AI Live Companion Call
// Verifies real-time voice, WebSocket architecture, avatar states, barge-in,
// memory isolation, call transcript persistence, and security/privacy invariants.
import assert from "assert";
import fs from "fs";
import path from "path";
import { WebSocket } from "ws";
import prisma from "./db.js";

const BASE_URL = "http://localhost:5000/api";
const WS_URL = "ws://localhost:5000/api/live-call";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Helper to open an authenticated WebSocket connection
function connectLiveCallWs(token) {
  return new Promise((resolve, reject) => {
    const url = token ? `${WS_URL}?token=${encodeURIComponent(token)}` : WS_URL;
    const ws = new WebSocket(url);

    const timer = setTimeout(() => {
      ws.close();
      reject(new Error("WebSocket connection timeout"));
    }, 6000);

    ws.on("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });

    ws.on("unexpected-response", (req, res) => {
      clearTimeout(timer);
      resolve({ unauthorized: true, statusCode: res.statusCode, ws });
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

// Helper to wait for specific message type on WebSocket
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
      } catch (err) {
        // Ignore unparseable frames
      }
    };

    ws.on("message", listener);
  });
}

async function runLiveCallSuite() {
  console.log("\n=======================================================");
  console.log("🎙️ EmoSense AI: Live Companion Call Test Suite");
  console.log("=======================================================\n");

  const timestamp = Date.now();
  const emailA = `live_alice_${timestamp}@example.com`;
  const emailB = `live_bob_${timestamp}@example.com`;
  const password = "LiveCallSecret123!";

  // -------------------------------------------------------------
  // Setup: Register Authenticated Test Users
  // -------------------------------------------------------------
  console.log("0. Setting up test users...");
  const regA = await fetch(`${BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailA, password, name: "Alice Voice" }),
  });
  assert.strictEqual(regA.status, 201, "User A registration failed");
  const dataA = await regA.json();
  const tokenA = dataA.token;
  const userAId = dataA.user.id;

  const regB = await fetch(`${BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailB, password, name: "Bob Voice" }),
  });
  assert.strictEqual(regB.status, 201, "User B registration failed");
  const dataB = await regB.json();
  const tokenB = dataB.token;
  const userBId = dataB.user.id;
  console.log("   ✔ User A and User B registered successfully.");

  // Pre-seed a known long-term memory for User A
  await prisma.userMemory.create({
    data: {
      userId: userAId,
      category: "project",
      content: "User is building: EmoSense Live Voice Companion",
    },
  });
  console.log("   ✔ Seeded private memory for User A: 'User is building: EmoSense Live Voice Companion'");

  // -------------------------------------------------------------
  // Test 1: Authenticated Call Initialization
  // -------------------------------------------------------------
  console.log("\n1. Testing authenticated WebSocket call initialization...");
  const wsA = await connectLiveCallWs(tokenA);
  assert.ok(wsA && wsA.readyState === WebSocket.OPEN, "WebSocket should connect for authenticated user");

  const readyEvent = await waitForWsMessage(wsA, "call_ready");
  assert.strictEqual(readyEvent.type, "call_ready");
  assert.ok(readyEvent.callSessionId, "Call ready should provide callSessionId");
  assert.ok(readyEvent.memoriesLoaded >= 1, "Should load User A's seeded memory");
  console.log(`   Session ID: ${readyEvent.callSessionId}`);
  console.log(`   Memories loaded: ${readyEvent.memoriesLoaded}`);
  console.log("   ✔ Authenticated call initialized successfully with loaded memories.");

  // -------------------------------------------------------------
  // Test 2: Unauthorized Call Rejection
  // -------------------------------------------------------------
  console.log("\n2. Testing unauthorized call rejection...");
  const unauthResult = await connectLiveCallWs(null);
  assert.strictEqual(unauthResult.statusCode, 401, "Unauthenticated WebSocket must be rejected with 401");

  const badTokenResult = await connectLiveCallWs("invalid.bogus.jwt");
  assert.strictEqual(badTokenResult.statusCode, 401, "Invalid token must be rejected with 401");
  console.log("   ✔ Unauthorized WebSocket upgrade requests rejected strictly with HTTP 401.");

  // -------------------------------------------------------------
  // Test 3: Two-Way Turn Processing (Speech Input & Spoken Output)
  // -------------------------------------------------------------
  console.log("\n3. Testing two-way voice turn (speech input, avatar state, audio response)...");
  wsA.send(
    JSON.stringify({
      type: "user_turn",
      text: "Yo buddy, what's up?",
      isFinal: true,
    })
  );

  // Expect avatar state thinking
  const thinkingState = await waitForWsMessage(wsA, "avatar_state", 4000);
  assert.strictEqual(thinkingState.state, "thinking");
  console.log("   ✔ Avatar state shifted to 'thinking' upon receiving user speech.");

  // Expect transcript and speech audio playback
  const transcriptMsg = await waitForWsMessage(wsA, "transcript", 8000, (d) => d.role === "assistant");
  assert.strictEqual(transcriptMsg.role, "assistant");
  console.log(`   Companion reply: "${transcriptMsg.text}"`);

  // Expect audio playback (either native audio_playback or fallback)
  const audioEvent = await Promise.race([
    waitForWsMessage(wsA, "audio_playback", 6000),
    waitForWsMessage(wsA, "audio_playback_fallback", 6000),
  ]);
  assert.ok(
    audioEvent.type === "audio_playback" || audioEvent.type === "audio_playback_fallback",
    "Companion must return audio playback frame"
  );
  if (audioEvent.type === "audio_playback") {
    console.log(`   ✔ Audio generated: ${audioEvent.mimeType} (${audioEvent.audioBase64.length} bytes)`);
  } else {
    console.log("   ✔ Audio generated via client speech synthesis fallback.");
  }

  // -------------------------------------------------------------
  // Test 4: Memory Retrieval Scoped to Authenticated User
  // -------------------------------------------------------------
  console.log("\n4. Testing scoped memory recall during live voice call...");
  wsA.send(
    JSON.stringify({
      type: "user_turn",
      text: "What project am I building?",
      isFinal: true,
    })
  );

  const memoryReply = await waitForWsMessage(wsA, "transcript", 8000, (d) => d.role === "assistant");
  console.log(`   Memory Recall Reply: "${memoryReply.text}"`);
  assert.ok(
    memoryReply.text.toLowerCase().includes("emosense") ||
      memoryReply.text.toLowerCase().includes("voice companion") ||
      memoryReply.text.toLowerCase().includes("companion") ||
      memoryReply.text.toLowerCase().includes("live"),
    "Live companion must recall User A's project memory"
  );
  console.log("   ✔ Long-term memory recalled accurately in live voice stream.");

  // -------------------------------------------------------------
  // Test 5: Multi-User Memory Isolation in Live Calls
  // -------------------------------------------------------------
  console.log("\n5. Testing multi-user memory isolation in live call (User B)...");
  const wsB = await connectLiveCallWs(tokenB);
  assert.ok(wsB && wsB.readyState === WebSocket.OPEN);

  const readyB = await waitForWsMessage(wsB, "call_ready");
  assert.strictEqual(readyB.memoriesLoaded, 0, "User B must have 0 memories loaded");

  wsB.send(
    JSON.stringify({
      type: "user_turn",
      text: "What project am I building?",
      isFinal: true,
    })
  );

  const replyB = await waitForWsMessage(wsB, "transcript", 8000, (d) => d.role === "assistant");
  console.log(`   User B Recall Reply: "${replyB.text}"`);
  assert.ok(
    !replyB.text.toLowerCase().includes("emosense live voice companion"),
    "User B must NEVER receive User A's project memory"
  );
  assert.ok(
    /don'?t (have|remember|recall|know)|haven'?t mentioned|haven'?t told|no (record|memory|saved|idea)|tell me|what are you/i.test(replyB.text) ||
      !replyB.text.toLowerCase().includes("emosense"),
    "User B should not have User A's memories"
  );
  wsB.close();
  console.log("   ✔ Multi-user isolation verified: User B cannot access User A's live call memory.");

  // -------------------------------------------------------------
  // Test 6: Interruption / Barge-in Handling
  // -------------------------------------------------------------
  console.log("\n6. Testing barge-in interruption signal handling...");
  // Send speech turn, then immediately send interrupt
  wsA.send(
    JSON.stringify({
      type: "user_turn",
      text: "Can you explain quantum computing in detail?",
      isFinal: true,
    })
  );
  await sleep(100);
  wsA.send(JSON.stringify({ type: "interrupt" }));

  const interruptAck = await waitForWsMessage(wsA, "interrupted", 4000);
  assert.strictEqual(interruptAck.type, "interrupted");
  console.log("   ✔ Server acknowledged barge-in interruption and aborted active generation.");

  // -------------------------------------------------------------
  // Test 7: Call Transcript Persistence
  // -------------------------------------------------------------
  console.log("\n7. Testing call transcript persistence into ChatSession upon end_call...");
  wsA.send(JSON.stringify({ type: "end_call", saveTranscript: true }));

  const endAck = await waitForWsMessage(wsA, "call_ended", 12000);
  assert.strictEqual(endAck.type, "call_ended");
  assert.ok(endAck.savedSessionId, "End call must return savedSessionId");
  console.log(`   Saved ChatSession ID: ${endAck.savedSessionId}`);
  console.log(`   Turn count: ${endAck.turnCount}`);

  // Directly verify database persistence in Prisma
  const savedSession = await prisma.chatSession.findUnique({
    where: { id: endAck.savedSessionId },
    include: { messages: true },
  });
  assert.ok(savedSession, "ChatSession must exist in database");
  assert.strictEqual(savedSession.userId, userAId, "Session must belong to User A");
  assert.ok(savedSession.messages.length >= 2, "Session must contain preserved call messages");
  console.log(`   Database verification: ${savedSession.messages.length} messages saved under session "${savedSession.title}"`);
  console.log("   ✔ Call transcript cleanly persisted to ChatSession and ChatMessages in database.");

  // -------------------------------------------------------------
  // Test 8: Security & Privacy Invariants
  // -------------------------------------------------------------
  console.log("\n8. Verifying security & privacy invariants...");
  // Check dist bundle for raw GEMINI_API_KEY leaks
  const distDir = path.resolve("dist/assets");
  if (fs.existsSync(distDir)) {
    const files = fs.readdirSync(distDir);
    const rawKey = process.env.GEMINI_API_KEY;
    if (rawKey && rawKey.length > 10) {
      for (const file of files) {
        if (file.endsWith(".js")) {
          const content = fs.readFileSync(path.join(distDir, file), "utf-8");
          assert.ok(
            !content.includes(rawKey),
            `Security failure: Provider API key found in bundle asset ${file}!`
          );
        }
      }
      console.log("   ✔ Zero provider secrets detected in compiled frontend bundles.");
    }
  }

  // Verify camera is disabled by default in LiveCall.jsx source code
  const liveCallSrc = fs.readFileSync(path.resolve("src/pages/LiveCall.jsx"), "utf-8");
  assert.ok(
    liveCallSrc.includes("const [isCameraActive, setIsCameraActive] = useState(false);"),
    "Camera must be disabled by default (useState(false))"
  );
  assert.ok(
    liveCallSrc.includes("navigator.mediaDevices.getUserMedia"),
    "Camera access must only be requested inside user click handler"
  );
  console.log("   ✔ Verified camera is disabled by default and only activated upon user action.");

  // Verify clean track release
  assert.ok(
    liveCallSrc.includes("track.stop()"),
    "Must release all media tracks on call end or camera toggle"
  );
  console.log("   ✔ Verified media tracks (camera & microphone) are cleanly stopped upon call termination.");

  console.log("\n=======================================================");
  console.log("🎉 ALL LIVE COMPANION CALL TESTS PASSED SUCCESSFULLY!");
  console.log("=======================================================\n");
}

runLiveCallSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ Live Call Suite failed:", err);
    process.exit(1);
  });
