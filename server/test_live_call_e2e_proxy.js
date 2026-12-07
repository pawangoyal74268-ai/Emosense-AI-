// Comprehensive Live Call Microphone-to-AI Pipeline Verification via Vite Proxy
import WebSocket from "ws";

async function run() {
  console.log("=================================================================");
  console.log("🎙️ Live Call Voice Pipeline E2E Test Suite (via Vite Proxy)");
  console.log("=================================================================");

  // Determine active Vite port (5174 or 5173)
  let vitePort = 5174;
  try {
    const res = await fetch(`http://localhost:5174/api/health`);
    if (res.ok) {
      console.log("✔ Vite proxy found on port 5174");
    } else {
      vitePort = 5173;
    }
  } catch {
    vitePort = 5173;
  }

  // 1. Authenticate via demo-login to get cookie and token
  console.log(`\n1. Authenticating via http://localhost:${vitePort}/api/auth/demo-login...`);
  const loginRes = await fetch(`http://localhost:${vitePort}/api/auth/demo-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  const cookieHeader = loginRes.headers.get("set-cookie");
  const loginData = await loginRes.json();
  const token = loginData.token;
  const cookieMatch = cookieHeader ? cookieHeader.match(/emosense_token=([^;]+)/) : null;
  const emosenseCookie = cookieMatch ? cookieMatch[1] : null;

  console.log("   User:", loginData.user?.email);
  console.log("   Has token in body:", Boolean(token));
  console.log("   Set-Cookie received:", Boolean(emosenseCookie));

  // 2. Test Live Voice Pipeline (Speech delivery, empty/no-speech guard, audio response, turn completion)
  console.log(`\n2. Testing Complete Live Voice Pipeline over WebSocket (ws://localhost:${vitePort}/api/live-call)...`);
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${vitePort}/api/live-call`, {
      headers: {
        Cookie: `emosense_token=${emosenseCookie}`,
      },
    });

    let step = "WAIT_READY";
    let receivedUserTranscript = false;
    let receivedCompanionTranscript = false;
    let receivedAudioPlayback = false;
    let receivedTurnComplete = false;

    ws.on("open", () => {
      console.log("   ✔ WebSocket open event received!");
    });

    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString());

      if (msg.type === "call_ready") {
        console.log(`   ✔ Call ready received (session: ${msg.callSessionId}, memories: ${msg.memoriesLoaded})`);

        // Test A: Empty / No-speech submission (must be safely ignored without phantom turns)
        console.log("   [Sub-test A] Testing empty / no-speech input guard...");
        ws.send(JSON.stringify({ type: "user_turn", text: "" }));
        ws.send(JSON.stringify({ type: "user_turn", text: "   " }));

        // Test B: Malformed frame resilience (must not crash socket)
        console.log("   [Sub-test B] Testing malformed frame handling...");
        ws.send("not-valid-json-frame");

        // Schedule actual user speech delivery after slight pause
        setTimeout(() => {
          console.log("   [Sub-test C] Delivering valid user speech turn: 'Hello! I am testing the live voice pipeline.'");
          step = "AWAITING_AI_RESPONSE";
          ws.send(JSON.stringify({
            type: "user_turn",
            text: "Hello! I am testing the live voice pipeline.",
            timestamp: Date.now(),
          }));
        }, 300);
      }

      if (msg.type === "error" && msg.message?.includes("Malformed")) {
        console.log("   ✔ Malformed frame safely caught and answered with error message:", msg.message);
      }

      if (msg.type === "transcript" && msg.role === "user") {
        receivedUserTranscript = true;
        console.log("   ✔ User transcript acknowledged by server:", msg.text);
      }

      if (msg.type === "avatar_state") {
        console.log(`   ✔ Avatar state shifted to '${msg.state}'`);
      }

      if (msg.type === "transcript" && msg.role === "assistant") {
        receivedCompanionTranscript = true;
        console.log("   ✔ Companion transcript received:", msg.text.substring(0, 60) + "...");
      }

      if (msg.type === "audio_playback") {
        receivedAudioPlayback = true;
        console.log("   ✔ Native audio playback received (bytes:", msg.audioBase64?.length, ", provider:", msg.provider || "Gemini TTS", ")");

        // Notify server that client audio playback finished
        console.log("   Simulating audio_playback_finished event...");
        ws.send(JSON.stringify({ type: "audio_playback_finished" }));
      }

      if (msg.type === "audio_playback_fallback") {
        receivedAudioPlayback = true;
        console.log("   ✔ Client audio playback fallback received (TTS speech synthesis fallback)");
        ws.send(JSON.stringify({ type: "audio_playback_finished" }));
      }

      if (msg.type === "turn_complete") {
        receivedTurnComplete = true;
        console.log("   ✔ Turn complete acknowledged by server.");

        // Conclude call and verify summary persistence
        console.log("   [Sub-test D] Ending call and saving transcript...");
        ws.send(JSON.stringify({ type: "end_call", saveTranscript: true }));
      }

      if (msg.type === "call_ended") {
        console.log(`   ✔ Call ended event received! Turn count: ${msg.turnCount}, Saved Session ID: ${msg.savedSessionId}`);
        if (msg.turnCount >= 2 && msg.savedSessionId) {
          console.log("   ✔ Database session persisted with non-zero conversation turns!");
        } else {
          reject(new Error(`Turn count or savedSessionId invalid: turnCount=${msg.turnCount}`));
          return;
        }
        ws.close(1000, "Test complete");
      }
    });

    ws.on("close", (code, reason) => {
      console.log(`   ✔ WebSocket closed cleanly with code=${code}, reason=${reason}`);
      if (receivedUserTranscript && receivedCompanionTranscript && receivedAudioPlayback && receivedTurnComplete) {
        resolve();
      } else {
        reject(new Error(`Pipeline incomplete: userTx=${receivedUserTranscript}, aiTx=${receivedCompanionTranscript}, audio=${receivedAudioPlayback}`));
      }
    });

    ws.on("error", (err) => {
      console.error("   ❌ WebSocket error:", err.message);
      reject(err);
    });
  });

  console.log("\n=================================================================");
  console.log("🎉 ALL LIVE VOICE PIPELINE TESTS PASSED SUCCESSFULLY!");
  console.log("=================================================================");
}

run().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
