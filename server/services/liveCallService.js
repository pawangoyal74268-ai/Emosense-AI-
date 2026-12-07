// EmoSense AI — Real-Time Live Companion Call WebSocket Service
// Provides real-time bidirectional two-way voice streaming with animated avatar synchronization,
// turn-taking, barge-in / interruption support, UserMemory integration, and session persistence.
import { WebSocketServer, WebSocket } from "ws";
import jwt from "jsonwebtoken";
import prisma from "../db.js";
import aiService from "./aiService.js";
import * as memoryService from "./memoryService.js";
import { getJwtSecret, COOKIE_NAME } from "../middleware/auth.js";

/**
 * Extracts authentication token from WebSocket upgrade request:
 * 1. Authorization: Bearer <token>
 * 2. Cookie: emosense_token=<token> or token=<token>
 * 3. URL Query: ?token=<token> or ?emosense_token=<token>
 */
export function extractTokenFromRequest(request) {
  const authHeader = request.headers["authorization"] || request.headers["Authorization"];
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.substring(7).trim();
  }

  const cookieHeader = request.headers["cookie"];
  if (cookieHeader) {
    // Matches both standard COOKIE_NAME ("emosense_token") and fallback "token"
    const match = cookieHeader.match(/(?:^|;\s*)(?:emosense_token|token)=([^;]+)/);
    if (match) return decodeURIComponent(match[1]);
  }

  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    const qToken = url.searchParams.get("token") || url.searchParams.get("emosense_token");
    if (qToken) return qToken;
  } catch {
    // Ignore URL parse error
  }

  return null;
}

/**
 * Verifies JWT token and retrieves authenticated user.
 */
export async function authenticateWebSocketRequest(request) {
  const token = extractTokenFromRequest(request);
  if (!token) return null;

  try {
    const secret = getJwtSecret();
    if (!secret) {
      console.error("[LiveCall] JWT secret is not configured on the server.");
      return null;
    }
    const decoded = jwt.verify(token, secret);
    if (!decoded || !decoded.userId) return null;

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { id: true, email: true, name: true },
    });

    return user;
  } catch (err) {
    console.warn("[LiveCall] Token validation notice:", err.message);
    return null;
  }
}

/**
 * Sets up Live Companion Call WebSocket server on the Express HTTP server instance.
 */
export function setupLiveCallServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", async (request, socket, head) => {
    socket.on("error", (err) => {
      console.warn("[LiveCall] Client upgrade socket error:", err.message);
    });

    let pathname = "";
    try {
      const parsedUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);
      pathname = parsedUrl.pathname;
    } catch {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }

    // Only handle /api/live-call endpoints
    if (pathname !== "/api/live-call" && pathname !== "/api/live-call/") {
      return;
    }

    console.log(`[LiveCall] WebSocket upgrade connection request on ${pathname}`);

    // Authenticate user before WebSocket upgrade
    const user = await authenticateWebSocketRequest(request);
    if (!user) {
      console.warn("[LiveCall] Rejected unauthorized WebSocket upgrade request on /api/live-call (no valid session)");
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 26\r\n\r\n{\"error\":\"Unauthorized\"}\r\n");
      return;
    }

    console.log(`[LiveCall] WebSocket upgrade authorized for user: ${user.id.substring(0, 8)}...`);

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request, user);
    });
  });

  wss.on("connection", async (ws, request, user) => {
    const callSessionId = `call-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const userAudit = `${user.id.substring(0, 8)}...`;
    console.log(`[LiveCall] Connection established for user ${userAudit} (session: ${callSessionId})`);

    // Per-connection call state
    const transcriptHistory = [];
    const processedTurnIds = new Set();
    let isProcessingTurn = false;
    let abortController = null;

    // 1. Retrieve authenticated user's relevant memories and recent context
    let userMemories = [];
    let recentChatContext = [];
    try {
      userMemories = await memoryService.getRelevantMemories(user.id, "live companion call check-in", 5);

      // Load last session's recent messages for natural continuity
      const lastSession = await prisma.chatSession.findFirst({
        where: { userId: user.id },
        orderBy: { updatedAt: "desc" },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 6,
          },
        },
      });

      if (lastSession && Array.isArray(lastSession.messages)) {
        recentChatContext = lastSession.messages
          .reverse()
          .map((m) => ({ role: m.role, content: m.content }));
      }
    } catch (err) {
      console.warn("[LiveCall] Memory preload notice:", err.message);
    }

    // Load persisted user voice settings
    let sessionVoiceSettings = await memoryService.getUserVoiceSettings(user.id);

    // Send call ready event to client
    const sendEvent = (event) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(event));
      }
    };

    sendEvent({
      type: "call_ready",
      callSessionId,
      userName: user.name || user.email.split("@")[0],
      memoriesLoaded: userMemories.length,
      recentContextTurns: recentChatContext.length,
      voiceSettings: sessionVoiceSettings,
      timestamp: Date.now(),
    });

    // Handle incoming client messages
    ws.on("message", async (rawMessage) => {
      let data = null;
      try {
        data = JSON.parse(rawMessage.toString());
      } catch {
        sendEvent({ type: "error", message: "Malformed JSON frame received." });
        return;
      }

      const { type } = data;

      // Handle 1: Barge-in / Interruption
      if (type === "interrupt") {
        console.log(`[LiveCall] User barge-in / interruption signal received for session ${callSessionId}`);
        if (abortController) {
          abortController.abort();
          abortController = null;
        }
        isProcessingTurn = false;
        sendEvent({ type: "interrupted", timestamp: Date.now() });
        sendEvent({ type: "avatar_state", state: "listening", timestamp: Date.now() });
        return;
      }

      // Handle 1b: Voice Settings Dynamic Update
      if (type === "update_voice_settings" && data.voiceSettings) {
        sessionVoiceSettings = { ...sessionVoiceSettings, ...data.voiceSettings };
        console.log(`[LiveCall] Dynamic voice update: ${sessionVoiceSettings.geminiVoice} (${sessionVoiceSettings.voiceGender})`);
        return;
      }

      // Handle 2: User Speech Turn (Audio payload or recognized text)
      if (type === "user_turn" || type === "speech_input" || type === "audio_turn") {
        let userText = (data.text || "").trim();
        const turnId = data.turnId || `turn-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        // Deduplication guard: ignore duplicate deliveries of the same turnId
        if (data.turnId && processedTurnIds.has(data.turnId)) {
          console.log(`[LiveCall] Duplicate turn ignored (already processing/processed): ${data.turnId}`);
          return;
        }
        if (data.turnId) {
          processedTurnIds.add(data.turnId);
          if (processedTurnIds.size > 100) {
            const oldest = processedTurnIds.values().next().value;
            processedTurnIds.delete(oldest);
          }
        }

        const clientSentAt = data.clientTurnSentAt || data.timestamp || 0;
        const wsNetworkMs = clientSentAt ? Math.max(0, Math.round(Date.now() - clientSentAt)) : 0;
        const speechMetrics = (data && typeof data.speechMetrics === "object") ? data.speechMetrics : {};

        if (data.voiceSettings) {
          sessionVoiceSettings = { ...sessionVoiceSettings, ...data.voiceSettings };
        }

        // If currently processing a previous turn, abort it first to support clean turn-taking
        if (abortController) {
          abortController.abort();
          abortController = null;
        }

        abortController = new AbortController();
        const currentTurnController = abortController;
        isProcessingTurn = true;

        // If client provided audioBase64 from selected hardware device (e.g. Bluetooth microphone)
        if (!userText && data.audioBase64) {
          // Payload validation: enforce 7MB base64 limit (~5MB decoded audio)
          if (typeof data.audioBase64 !== "string" || data.audioBase64.length > 7 * 1024 * 1024) {
            sendEvent({
              type: "error",
              message: "Audio payload exceeds maximum allowed size (5MB).",
              turnId,
            });
            isProcessingTurn = false;
            return;
          }

          // Format validation: verify allowed MIME prefixes
          const rawMime = (data.mimeType || "audio/webm").toLowerCase();
          const isAllowedMime = /audio\/(webm|wav|ogg|mp4|aac|x-m4a)/.test(rawMime);
          if (!isAllowedMime) {
            sendEvent({
              type: "error",
              message: "Unsupported audio format. Expected WebM, WAV, Ogg, or AAC.",
              turnId,
            });
            isProcessingTurn = false;
            return;
          }

          sendEvent({
            type: "transcription_progress",
            status: "transcribing",
            turnId,
          });

          const tTranscribeStart = performance.now();
          let transcribeTimeoutId = null;
          try {
            const audioBuffer = Buffer.from(data.audioBase64, "base64");
            transcribeTimeoutId = setTimeout(() => {
              if (!currentTurnController.signal.aborted) {
                currentTurnController.abort(new Error("Audio transcription timed out"));
              }
            }, 15000);

            const transcription = await aiService.transcribeAudio(
              audioBuffer,
              data.mimeType || "audio/webm",
              `turn_${turnId}.webm`,
              {
                signal: currentTurnController.signal,
                speechLanguage: data.speechLanguage || "en-IN",
              }
            );
            clearTimeout(transcribeTimeoutId);

            if (currentTurnController.signal.aborted) {
              console.log(`[LiveCall] Audio transcription aborted for turn ${turnId}`);
              return;
            }

            if (transcription && transcription.transcript && transcription.transcript.trim()) {
              userText = transcription.transcript.trim();
              const transcribeDurationMs = Math.round(performance.now() - tTranscribeStart);
              console.log(`[LiveCall] Audio transcribed successfully (${transcribeDurationMs}ms, provider: ${transcription.provider}): "${userText}"`);
              sendEvent({
                type: "transcription_progress",
                status: "completed",
                turnId,
                transcript: userText,
                provider: transcription.provider,
                durationMs: transcribeDurationMs,
              });
            } else {
              console.warn(`[LiveCall] Audio transcription returned empty for turn ${turnId}`);
              sendEvent({
                type: "transcription_error",
                message: "No clear speech detected in recorded audio.",
                turnId,
              });
              sendEvent({ type: "avatar_state", state: "listening", turnId });
              isProcessingTurn = false;
              return;
            }
          } catch (transcribeErr) {
            if (transcribeTimeoutId) clearTimeout(transcribeTimeoutId);
            if (transcribeErr.name === "AbortError" || currentTurnController.signal.aborted) {
              console.log(`[LiveCall] Audio transcription aborted for turn ${turnId}`);
              return;
            }
            console.error(`[LiveCall] Audio transcription failed for turn ${turnId}:`, transcribeErr.message);
            sendEvent({
              type: "transcription_error",
              message: transcribeErr.message.includes("timed out")
                ? "Audio transcription timed out. Please try speaking again."
                : "Could not transcribe audio from microphone. Please try again or switch to browser recognition.",
              turnId,
            });
            sendEvent({ type: "avatar_state", state: "listening", turnId });
            isProcessingTurn = false;
            return;
          }
        }

        if (!userText || userText.length < 2) {
          isProcessingTurn = false;
          sendEvent({ type: "avatar_state", state: "listening", turnId });
          return;
        }

        // Record user message
        transcriptHistory.push({
          role: "user",
          content: userText,
          timestamp: new Date().toISOString(),
        });

        sendEvent({
          type: "transcript",
          role: "user",
          text: userText,
          turnId,
          isFinal: true,
          timestamp: Date.now(),
        });

        sendEvent({ type: "avatar_state", state: "thinking", turnId });

        let aiTimeoutId = null;
        try {
          // Combine recent chat context with current live call turns
          const combinedHistory = [
            ...recentChatContext,
            ...transcriptHistory.slice(0, -1).map((t) => ({ role: t.role, content: t.content })),
          ];

          // Dynamically retrieve user-scoped memories relevant to this specific utterance
          let turnMemories = Array.isArray(userMemories) ? [...userMemories] : [];
          try {
            const dynamicMemories = await memoryService.getRelevantMemories(user.id, userText, 5);
            if (Array.isArray(dynamicMemories) && dynamicMemories.length > 0) {
              const combined = [...dynamicMemories, ...turnMemories];
              const unique = Array.from(new Map(combined.map((m) => [m.id || m.text, m])).values()).slice(0, 5);
              turnMemories = unique;
            }
          } catch (memErr) {
            console.debug("[LiveCall] Dynamic memory lookup notice:", memErr.message);
          }

          // Generate companion response using Gemini with low-latency live call configuration
          const tAiStart = performance.now();
          aiTimeoutId = setTimeout(() => {
            if (!currentTurnController.signal.aborted) {
              currentTurnController.abort(new Error("AI response generation timed out"));
            }
          }, 15000);

          const aiResponse = await aiService.generateChatReply(userText, combinedHistory, {
            userId: user.id,
            memories: turnMemories,
            isLiveCall: true,
          });
          clearTimeout(aiTimeoutId);
          aiTimeoutId = null;

          const tAiEnd = performance.now();
          const aiGenMs = Math.round(tAiEnd - tAiStart);

          if (currentTurnController.signal.aborted) {
            console.log(`[LiveCall] Turn aborted due to user interruption (session: ${callSessionId})`);
            return;
          }

          const rawReply = aiResponse.reply || "I'm right here with you.";
          // Ensure voice replies have no markdown symbols (asterisks, hashtags, backticks)
          const replyText = rawReply.replace(/[*_#`~•]/g, "").trim();
          const detectedMood = aiResponse.detectedMood || "calm";
          const detectedStress = aiResponse.detectedStress || 2;

          // Record assistant message
          transcriptHistory.push({
            role: "assistant",
            content: replyText,
            detectedMood,
            detectedStress,
            timestamp: new Date().toISOString(),
          });

          const tTextReceived = Date.now();
          const tTtsStart = performance.now();
          const tTtsStartEpoch = Date.now();

          // Deliver assistant text immediately to client BEFORE awaiting TTS synthesis
          sendEvent({
            type: "transcript",
            role: "assistant",
            text: replyText,
            turnId,
            detectedMood,
            detectedStress,
            timestamp: tTextReceived,
            timings: {
              wsNetworkMs,
              aiGenMs,
              tSpeechFinalized: clientSentAt,
              tTranscriptionDone: clientSentAt + wsNetworkMs,
              tTextReceived,
              tTtsStart: tTtsStartEpoch,
              lastSpeechToCommitMs: speechMetrics.lastSpeechToCommitMs || 0,
              recogToFirstInterimMs: speechMetrics.recogToFirstInterimMs || 0,
            },
          });

          // Transition avatar state to speaking as companion reply is ready
          sendEvent({ type: "avatar_state", state: "speaking", turnId });

          // Generate spoken audio via fast Gemini TTS with live-call low latency config
          const activeVoice =
            data.voiceName ||
            data.voiceSettings?.geminiVoice ||
            sessionVoiceSettings?.geminiVoice ||
            "Kore";

          let speechAudio = null;
          try {
            speechAudio = await aiService.generateSpeechAudio(replyText, {
              isLiveCall: true,
              voiceName: activeVoice,
              signal: currentTurnController.signal,
            });
          } catch (audioErr) {
            console.warn("[LiveCall] Gemini speech generation notice:", audioErr.message);
          }
          const tTtsEnd = performance.now();
          const tAudioReadyEpoch = Date.now();
          const ttsGenMs = Math.round(tTtsEnd - tTtsStart);
          const serverTotalMs = Math.round(tTtsEnd - tAiStart);

          if (currentTurnController.signal.aborted) {
            console.log(`[LiveCall] Turn ${turnId} aborted before audio playback dispatch.`);
            return;
          }

          const turnTimings = {
            wsNetworkMs,
            aiGenMs,
            ttsGenMs,
            serverTotalMs,
            tSpeechFinalized: clientSentAt,
            tTranscriptionDone: clientSentAt + wsNetworkMs,
            tTextReceived,
            tTtsStart: tTtsStartEpoch,
            tAudioReady: tAudioReadyEpoch,
            ttsProvider: speechAudio && speechAudio.audioBase64 ? speechAudio.provider : "client-speech-synthesis",
            isStreamed: Boolean(speechAudio?.isStreamed),
            lastSpeechToCommitMs: speechMetrics.lastSpeechToCommitMs || 0,
            recogToFirstInterimMs: speechMetrics.recogToFirstInterimMs || 0,
          };

          const ttsDiag = typeof aiService.getLastTtsDiagnostics === "function" ? aiService.getLastTtsDiagnostics() : {};

          if (speechAudio && speechAudio.audioBase64) {
            sendEvent({
              type: "audio_playback",
              turnId,
              audioBase64: speechAudio.audioBase64,
              mimeType: speechAudio.mimeType || "audio/wav",
              provider: speechAudio.provider,
              model: speechAudio.model,
              voice: speechAudio.voiceName || activeVoice,
              voiceSettings: sessionVoiceSettings,
              text: replyText,
              timings: turnTimings,
              diagnostics: {
                engine: "gemini-tts",
                model: speechAudio.model,
                voiceIdentifier: speechAudio.voiceName || activeVoice,
                fallbackReason: null,
              },
            });
          } else {
            // Graceful fallback to client speech synthesis if TTS is unavailable or rate-limited
            const fallbackReason = ttsDiag.lastFailureReason || (ttsDiag.cooldownActive ? "rate_limit_cooldown_429" : "fallback_required");
            sendEvent({
              type: "audio_playback_fallback",
              turnId,
              text: replyText,
              useClientSpeech: true,
              voice: activeVoice,
              fallbackReason,
              voiceSettings: sessionVoiceSettings,
              timings: turnTimings,
              diagnostics: {
                engine: "browser-speech-synthesis",
                model: "browser-sapi",
                voiceIdentifier: activeVoice,
                fallbackReason,
              },
            });
          }

          sendEvent({ type: "turn_complete", turnId, timestamp: Date.now() });
        } catch (err) {
          if (aiTimeoutId) clearTimeout(aiTimeoutId);
          if (!currentTurnController.signal.aborted) {
            console.error("[LiveCall] Turn processing error:", err.message);
            sendEvent({
              type: "error",
              message: err.message.includes("timed out")
                ? "AI response timed out. Please try speaking again."
                : "Unable to process voice turn right now. Please try again.",
              turnId,
            });
            sendEvent({ type: "avatar_state", state: "listening", turnId });
          }
        } finally {
          isProcessingTurn = false;
        }
        return;
      }

      // Handle 3: End Call & Transcript Persistence
      if (type === "end_call") {
        console.log(`[LiveCall] End call requested for session ${callSessionId} (turns: ${transcriptHistory.length})`);
        let savedSession = null;

        if (data.saveTranscript !== false && transcriptHistory.length > 0) {
          try {
            const dateStr = new Date().toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            });

            savedSession = await prisma.chatSession.create({
              data: {
                userId: user.id,
                title: `Live Companion Call — ${dateStr}`,
                messages: {
                  create: transcriptHistory.map((m) => ({
                    role: m.role,
                    content: m.content,
                    detectedMood: m.detectedMood || null,
                    detectedStress: m.detectedStress || null,
                  })),
                },
              },
            });

            // Extract candidate personal facts from the call
            const userDialogue = transcriptHistory
              .filter((m) => m.role === "user")
              .map((m) => m.content)
              .join(". ");

            const candidateFacts = memoryService.extractCandidateFacts(userDialogue);
            if (candidateFacts.length > 0) {
              await memoryService.saveCandidateMemories(user.id, candidateFacts, savedSession.id);
            }

            console.log(`[LiveCall] Call transcript saved as ChatSession ${savedSession.id} (${candidateFacts.length} candidate memories extracted)`);
          } catch (dbErr) {
            console.error("[LiveCall] Failed to persist call transcript:", dbErr.message);
          }
        }

        sendEvent({
          type: "call_ended",
          callSessionId,
          savedSessionId: savedSession?.id || null,
          turnCount: transcriptHistory.length,
          timestamp: Date.now(),
        });

        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, "Call ended by user");
          }
        }, 150);
        return;
      }
    });

    ws.on("close", (code, reason) => {
      const reasonStr = reason ? reason.toString() : "none";
      console.log(`[LiveCall] Connection closed for user ${userAudit} (session: ${callSessionId}, code: ${code}, reason: ${reasonStr})`);
      if (abortController) {
        abortController.abort();
        abortController = null;
      }
    });

    ws.on("error", (err) => {
      console.warn(`[LiveCall] WebSocket error for user ${userAudit}:`, err.message);
    });
  });

  return wss;
}

export default setupLiveCallServer;
