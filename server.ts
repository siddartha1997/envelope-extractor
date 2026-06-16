import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

// Load environment variables for local development
dotenv.config();

const PORT = 3000;

// Lazy-loaded Gemini Client helper to prevent startup crashes when API keys or credentials aren't set up yet
let geminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  if (!geminiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is not defined in the environment variables. " +
        "Please add GEMINI_API_KEY properly in your local setup (.env file) " +
        "or through the Settings > Secrets tab on AI Studio."
      );
    }
    // Correct named parameter initialization for @google/genai according to guidelines
    geminiClient = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return geminiClient;
}

async function startServer() {
  if (!process.env.GEMINI_API_KEY) {
    console.warn("Warning: Gemini API key is not set. Extraction will not function.");
  }
  const app = express();

  // Middleware to support JSON payloads up to 50MB (important for holding base64-encoded envelope images)
  app.use(express.json({ limit: "50mb" }));

  // Basic API Health Check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", message: "Envelope Extractor backend is healthy!" });
  });

  // --- MOBILE DEVICE STREAMING BRIDGE STATE ---
  interface RoomState {
    roomId: string;
    desktopActive: boolean;
    mobileActive: boolean;
    offer: any;
    answer: any;
    desktopCandidates: any[];
    mobileCandidates: any[];
    lastFrame: string | null;
    lastFrameTime: number;
    lastActiveTime: number;
  }
  const activeRooms = new Map<string, RoomState>();

  // Helper to cleanup stale un-utilized pairing rooms (> 5 minutes inactive)
  setInterval(() => {
    const expiredCutoff = Date.now() - 5 * 60 * 1000;
    for (const [id, room] of activeRooms.entries()) {
      if (room.lastActiveTime < expiredCutoff) {
        if (process.env.NODE_ENV !== "production") console.log(`Cleaning up expired dormant room session: ${id}`);
        activeRooms.delete(id);
      }
    }
  }, 60 * 1000);

  // Endpoint: Join/Register room from either desktop or mobile
  app.post("/api/room/join", (req, res) => {
    const { roomId, role } = req.body;
    if (!roomId || !role) {
      return res.status(400).json({ success: false, error: "Missing roomId or role" });
    }

    const code = roomId.toUpperCase();
    let room = activeRooms.get(code);

    if (!room) {
      room = {
        roomId: code,
        desktopActive: false,
        mobileActive: false,
        offer: null,
        answer: null,
        desktopCandidates: [],
        mobileCandidates: [],
        lastFrame: null,
        lastFrameTime: 0,
        lastActiveTime: Date.now()
      };
      activeRooms.set(code, room);
    }

    if (role === "desktop") {
      room.desktopActive = true;
      // Reset WebRTC state on desktop session initialization
      room.offer = null;
      room.answer = null;
      room.desktopCandidates = [];
      room.mobileCandidates = [];
    } else if (role === "mobile") {
      room.mobileActive = true;
    }

    room.lastActiveTime = Date.now();
    if (process.env.NODE_ENV !== "production") console.log(`[Room ${code}] Registered and active: role=${role} list=(Desk:${room.desktopActive}, Mob:${room.mobileActive})`);
    res.json({ success: true, roomId: code });
  });

  // Endpoint: Pull general connection status & signaling existence
  app.get("/api/room/status/:roomId", (req, res) => {
    const code = req.params.roomId.toUpperCase();
    const room = activeRooms.get(code);
    if (!room) {
      return res.status(404).json({ error: "Room session not found." });
    }

    room.lastActiveTime = Date.now();
    res.json({
      roomId: room.roomId,
      desktopActive: room.desktopActive,
      mobileActive: room.mobileActive,
      offer: room.offer ? true : false,
      answer: room.answer ? true : false
    });
  });

  // Endpoint: Submit signaling offer, answer or candidate
  app.post("/api/room/signal/:roomId", (req, res) => {
    const code = req.params.roomId.toUpperCase();
    const room = activeRooms.get(code);
    if (!room) {
      return res.status(404).json({ error: "Room session not found." });
    }

    const { role, offer, answer, candidate } = req.body;
    room.lastActiveTime = Date.now();

    if (role === "desktop") {
      if (offer) room.offer = offer;
      if (candidate) room.desktopCandidates.push(candidate);
    } else if (role === "mobile") {
      if (answer) room.answer = answer;
      if (candidate) room.mobileCandidates.push(candidate);
    }

    res.json({ success: true });
  });

  // Endpoint: Dynamic signal retrieval
  app.get("/api/room/signal/:roomId", (req, res) => {
    const code = req.params.roomId.toUpperCase();
    const requestSide = req.query.request_side; // 'desktop' or 'mobile'
    const room = activeRooms.get(code);
    if (!room) {
      return res.status(404).json({ error: "Room session not found." });
    }

    room.lastActiveTime = Date.now();

    if (requestSide === "desktop") {
      // Desktop retrieves signals sent by mobile
      res.json({
        answer: room.answer,
        mobileCandidates: room.mobileCandidates
      });
    } else {
      // Mobile retrieves signals sent by desktop
      res.json({
        offer: room.offer,
        desktopCandidates: room.desktopCandidates
      });
    }
  });

  // Endpoint: POST continuous snap JPEG frame from smartphone
  app.post("/api/room/frame/:roomId", (req, res) => {
    const code = req.params.roomId.toUpperCase();
    const room = activeRooms.get(code);
    if (!room) {
      return res.status(404).json({ error: "Room session not found." });
    }

    const { image } = req.body;
    if (image) {
      room.lastFrame = image;
      room.lastFrameTime = Date.now();
      room.lastActiveTime = Date.now();
    }
    res.json({ success: true });
  });

  // Endpoint: GET raw frozen snap frame on desktop
  app.get("/api/room/frame/:roomId", (req, res) => {
    const code = req.params.roomId.toUpperCase();
    const room = activeRooms.get(code);
    if (!room) {
      return res.status(404).json({ error: "Room session not found." });
    }

    res.json({
      image: room.lastFrame,
      time: room.lastFrameTime
    });
  });

      // Gemini extraction API endpoint
  app.post("/api/extract", async (req, res) => {
    try {
      const { image, model } = req.body;

      if (!image) {
        return res.status(400).json({ error: "Missing required 'image' field in request body." });
      }

      // Allowed models
      const allowedModels = ["gemini-3.5-flash", "gemini-2.5-flash", "gemini-3.1-flash-lite"];
      const selectedModel = allowedModels.includes(model) ? model : "gemini-3.5-flash";

      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ error: "Extraction service is not configured. Please contact the administrator." });
      }

      if (process.env.NODE_ENV !== "production") console.log("Analyzing image request received. Preparing image input for Gemini.");

      // Parse data URL metadata if available
      let base64Data = image;
      let mimeType = "image/jpeg"; // default fallback

      if (image.startsWith("data:")) {
        const matches = image.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
        if (matches && matches.length === 3) {
          mimeType = matches[1];
          base64Data = matches[2];
        }
      }

      const imagePart = {
        inlineData: {
          data: base64Data,
          mimeType: mimeType,
        },
      };

      const prompt = `Analyze this envelope image and extract only the recipient details. Ignore sender details. Return JSON with exactly these keys: recipient_name, address, pincode. If a value is unclear, return an empty string. Return only valid JSON.`;

      // Lazy-load client to fail fast on this route rather than crashing at boot
      let extractedData: any = null;
      let usage: any = null;
      let isFallback = false;

      const MAX_RETRIES = 5;

      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
          const ai = getGeminiClient();

          if (process.env.NODE_ENV !== "production") console.log(`Extraction request attempt ${attempt + 1}/${MAX_RETRIES} to ${selectedModel}`);
          
          // Define a 90-second timeout promise to handle sandbox networking proxy bottlenecks gracefully
          let timeoutId: NodeJS.Timeout | null = null;
          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutId = setTimeout(() => {
              reject(new Error("Gemini API connection timeout (90s limit exceeded)"));
            }, 90000);
          });

          // Correct format according to standard gemini-api guidelines: contents: { parts: [...] }
          const apiCallPromise = ai.models.generateContent({
            model: selectedModel,
            contents: {
              parts: [
                imagePart,
                { text: prompt },
              ]
            },
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  recipient_name: { 
                    type: Type.STRING,
                    description: "Name of the recipient. If unclear, return an empty string."
                  },
                  address: { 
                    type: Type.STRING,
                    description: "The street address, city, state, or regional shipping address of the recipient. If unclear, return an empty string."
                  },
                  pincode: { 
                    type: Type.STRING,
                    description: "The pincode, postal code, or ZIP code. If unclear, return an empty string."
                  },
                },
                required: ["recipient_name", "address", "pincode"],
              },
            },
          });

          // Race the actual Gemini request against our 60-second timeout
          const response = await Promise.race([apiCallPromise, timeoutPromise]);
          
          // Clear the active timeout if Gemini completed successfully within the limit
          if (timeoutId) {
            clearTimeout(timeoutId);
          }

          // Retrieve generated structured text output directly through the `.text` property
          const responseText = response.text;
          if (!responseText) {
            throw new Error("Gemini returned an empty response text.");
          }

          if (process.env.NODE_ENV !== "production") console.log("Extraction parsed successfully, text output:", responseText);
          extractedData = JSON.parse(responseText.trim());
          usage = response.usageMetadata;
          break; // Success! Exit retry loop

        } catch (gemError: any) {
          console.error(`Gemini API error (attempt ${attempt + 1}/${MAX_RETRIES}):`, gemError);
          
          // Check if this error is specifically retriable (e.g., 503 Service Unavailable)
          const isRetriable = gemError?.status === "UNAVAILABLE" || gemError?.code === 503 || gemError?.message?.includes("timeout");

          if (attempt === MAX_RETRIES - 1 || !isRetriable) {
            console.warn(`All retries exhausted or non-retriable error.`);
            return res.status(500).json({ error: "Extraction failed. Please enter details manually." });
          } else {
            // Exponential backoff: 2s, 4s, 8s, 16s...
            const delay = Math.pow(2, attempt) * 1000;
            if (process.env.NODE_ENV !== "production") console.log(`Retrying in ${delay}ms...`);
            await new Promise(resolve => setTimeout(resolve, delay));
          }
        }
      }

      // Return results to UI
      res.json({ data: extractedData, usage });
      
    } catch (err: any) {
      console.error("Gemini API or extraction failure:", err);
      res.status(500).json({ 
        error: err.message || "An error occurred during Gemini extraction.",
        details: "Please verify that your GEMINI_API_KEY is correct and active, and the captured image includes readable envelope print."
      });
    }
  });

  // Serve static assets and tie together the Vite Dev server
  if (process.env.NODE_ENV !== "production") {
    console.log("Running in development mode. Initializing Vite middleware...");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Running in production mode. Serving prebuilt static assets...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Envelope Extractor service successfully hosted and running on port ${PORT}`);
  });
}

startServer();
