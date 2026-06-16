import React, { useEffect, useRef, useState } from "react";
import { AppStatus } from "../types";
import { resizeImage } from "../utils";
import { Camera, ImageOff, RefreshCw, Upload, VideoOff, Smartphone, QrCode, Copy, Check, Link, Wifi, AlertTriangle, Loader2, RotateCcw, Sparkles, ArrowRight } from "lucide-react";

// Import sample envelopes as static paths
const SAMPLE_ENVELOPES = [
  {
    id: "sample1",
    name: "Sample Envelope 1 (NYC)",
    url: "/src/assets/images/envelope_sample_1.jpg",
    previewName: "John Doe",
  },
  {
    id: "sample2",
    name: "Sample Envelope 2 (SF)",
    url: "/src/assets/images/envelope_sample_2.jpg",
    previewName: "Alice Johnson",
  },
];

interface CameraViewProps {
  status: AppStatus;
  setStatus: (status: AppStatus) => void;
  capturedImage: string | null;
  setCapturedImage: (img: string | null) => void;
  setStatusMessage: (msg: string) => void;
  setError: (msg: string | null) => void;
  cameraActive: boolean;
  setCameraActive: (active: boolean) => void;
  
  // Handlers and states passed down for the integrated step-by-step controller
  onCapture: () => void;
  onExtract: () => void;
  onNext: () => void;
  onRetake: () => void;
  isCaptureDisabled: boolean;
  isExtractDisabled: boolean;
  isNextDisabled: boolean;
}

export default function CameraView({
  status,
  setStatus,
  capturedImage,
  setCapturedImage,
  setStatusMessage,
  setError,
  cameraActive,
  setCameraActive,
  onCapture,
  onExtract,
  onNext,
  onRetake,
  isCaptureDisabled,
  isExtractDisabled,
  isNextDisabled,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  
  // Mobile connection states
  const [roomId, setRoomId] = useState<string>("");
  const [mobileConnected, setMobileConnected] = useState<boolean>(false);
  const [pairingUrl, setPairingUrl] = useState<string>("");
  const [streamMethod, setStreamMethod] = useState<"webrtc" | "snapshot">("snapshot");
  
  // Snapshot polling state
  const [lastSnapshot, setLastSnapshot] = useState<string | null>(null);
  const [usingMock, setUsingMock] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  
  // Connection Refs
  const peerConnRef = useRef<RTCPeerConnection | null>(null);
  const desktopPollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const snapshotPollIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // System log helper to trace connection events visually
  const [sysLogs, setSysLogs] = useState<string[]>([]);
  const appendLog = (msg: string) => {
    setSysLogs(prev => [ `${new Date().toLocaleTimeString()}: ${msg}`, ...prev.slice(0, 4) ]);
  };

  // Generate continuous pairing roomId
  const generateRoomId = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // readable characters
    let result = "ENV";
    for (let h = 0; h < 3; h++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  };

  // Setup/Initialize Desktop pairing workspace
  const initializePairing = async () => {
    try {
      const code = generateRoomId();
      setRoomId(code);
      appendLog(`Generated room pairing code: ${code}`);

      // Register the desktop room on the backend
      const resp = await fetch("/api/room/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: code, role: "desktop" })
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data.error || "Failed to create workstation session.");
      }

      // Generate the secure pairing QR link
      const mobileLink = `${window.location.origin}/?mode=mobile&room=${code}`;
      setPairingUrl(mobileLink);

      // Start WebRTC initialization immediately so peer offer is posted
      await setupWebRTC(code);

      // Start long status monitoring poll
      startPolling(code);
    } catch (err: any) {
      appendLog(`Initial pairing setup failed: ${err.message}`);
      setError(`Pairing Service Offline: ${err.message}. Please restart server.`);
    }
  };

  // WebRTC - Unilateral video receiver pipeline
  const setupWebRTC = async (targetRoomId: string) => {
    try {
      appendLog("Initiating WebRTC Context. Constructing unilateral receiver track...");
      
      if (peerConnRef.current) {
        peerConnRef.current.close();
      }

      // Google public STUN servers for NAT punch-through support
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" }
        ]
      });

      peerConnRef.current = pc;

      // Unilateral video specification
      pc.addTransceiver("video", { direction: "recvonly" });

      pc.onicecandidate = async (e) => {
        if (e.candidate) {
          try {
            await fetch(`/api/room/signal/${targetRoomId}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ role: "desktop", candidate: e.candidate })
            });
          } catch (err) {
            console.warn("Failed to transmit ICE candidate to signaling backend:", err);
          }
        }
      };

      pc.onconnectionstatechange = () => {
        appendLog(`WebRTC Channel State: ${pc.connectionState}`);
        if (pc.connectionState === "connected") {
          setStreamMethod("webrtc");
          setCameraActive(true);
          setStatusMessage("Connected! Streaming live high-framerate mobile video feed.");
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          appendLog("⚠️ WebRTC disconnected. Seamlessly fallback to polling snapshots.");
          setStreamMethod("snapshot");
        }
      };

      pc.ontrack = (event) => {
        appendLog("Incoming media track detected. Binding video stream.");
        if (videoRef.current && event.streams[0]) {
          videoRef.current.srcObject = event.streams[0];
          videoRef.current.play().catch(playErr => console.warn("Video element autoplay play stalled:", playErr));
          setStreamMethod("webrtc");
          setCameraActive(true);
          setStatus("live");
        }
      };

      // Generate Offer
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Submit offer to room payload box
      await fetch(`/api/room/signal/${targetRoomId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "desktop", offer: offer })
      });
      
      appendLog("Offered WebRTC channel. Awaiting smartphone response answer...");
    } catch (err: any) {
      appendLog(`WebRTC configuration bypassed: ${err.message}`);
      setStreamMethod("snapshot");
    }
  };

  // Poll status of pairing room (checks if phone is active, answers offer, sends candidates)
  const startPolling = (targetRoomId: string) => {
    if (desktopPollIntervalRef.current) clearInterval(desktopPollIntervalRef.current);
    
    let answerRegistered = false;

    desktopPollIntervalRef.current = setInterval(async () => {
      // Don't poll if we've completed the capture phase or we are not in live view
      if (status !== "ready" && status !== "live" && status !== "camera_starting") return;

      try {
        const resp = await fetch(`/api/room/status/${targetRoomId}`);
        if (!resp.ok) return;
        const roomState = await resp.json();

        const wasConnected = mobileConnected;
        setMobileConnected(roomState.mobileActive);

        if (roomState.mobileActive && !wasConnected) {
          appendLog("📱 Mobile phone successfully paired with this workplace!");
          setStatusMessage("Mobile connected. Initializing remote camera feed...");
        } else if (!roomState.mobileActive && wasConnected) {
          appendLog("⚠️ Mobile phone has disconnected. Awaiting re-pairing...");
          setStatusMessage("Mobile phone disconnected. Waiting for connection...");
          setCameraActive(false);
          // Re-initialize WebRTC context on sudden disconnect
          setupWebRTC(targetRoomId);
        }

        // Handle receiving SDP answer from phone
        if (roomState.mobileActive && roomState.answer && !answerRegistered) {
          answerRegistered = true;
          appendLog("SDP Answer detected. finalising handshake.");
          
          // Poll actual signals for candidates/answer
          const signalResp = await fetch(`/api/room/signal/${targetRoomId}?request_side=desktop`);
          if (signalResp.ok) {
            const signals = await signalResp.json();
            if (signals.answer && peerConnRef.current) {
              await peerConnRef.current.setRemoteDescription(new RTCSessionDescription(signals.answer));
              appendLog("WebRTC Peer connection negotiated successfully.");
              
              if (signals.mobileCandidates && signals.mobileCandidates.length > 0) {
                signals.mobileCandidates.forEach((cand: any) => {
                  peerConnRef.current?.addIceCandidate(new RTCIceCandidate(cand))
                    .catch(e => console.warn("Failed to apply mobile ice candidate:", e));
                });
              }
            }
          }
        }
      } catch (err) {
        console.warn("Poll status tick failed:", err);
      }
    }, 1500);

    // Snapshot background JPEG polling receiver (always active as robust fallback when WebRTC isn't displaying active streams)
    if (snapshotPollIntervalRef.current) clearInterval(snapshotPollIntervalRef.current);
    snapshotPollIntervalRef.current = setInterval(async () => {
      // Only poll frames if desk is ready/live, phone is connected, and we don't have a capture yet or are using snap fallback
      if ((status !== "ready" && status !== "live") || !mobileConnected || capturedImage) return;

      try {
        const frameResp = await fetch(`/api/room/frame/${targetRoomId}`);
        if (frameResp.ok) {
          const frameData = await frameResp.json();
          if (frameData.image) {
            setLastSnapshot(frameData.image);
            
            // If WebRTC is not active, set snapshot fallback active
            if (streamMethod !== "webrtc" || !videoRef.current?.srcObject) {
              setStreamMethod("snapshot");
              setCameraActive(true);
              setStatus("live");
            }
          }
        }
      } catch (e) {
        console.warn("Frame pull failed:", e);
      }
    }, 320); // ~3 frames per second pull
  };

  // Copy pairing link to clipboard
  const handleCopyLink = () => {
    navigator.clipboard.writeText(pairingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    appendLog("Pairing link copied to clipboard.");
  };

  // Capture current frame from remote mobile video
  const captureFrame = async () => {
    try {
      setError(null);
      
      let finalDataUrl = "";
      
      if (streamMethod === "webrtc" && videoRef.current) {
        // Capture directly from the WebRTC video stream
        const video = videoRef.current;
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 480;
        
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          finalDataUrl = canvas.toDataURL("image/jpeg", 0.9);
        }
      } else if (lastSnapshot) {
        // Fallback snapshot capture directly from state payload
        finalDataUrl = lastSnapshot;
      } else {
        throw new Error("No active smartphone camera frames found to capture. Ensure phone is connected and streaming.");
      }

      if (!finalDataUrl) {
        throw new Error("Could not extract frame data from stream canvas feed.");
      }

      // Optimize captured envelope resolution to minimize network overhead and speed up Gemini
      appendLog("Optimizing and freezing captured remote frame...");
      const optimizedUrl = await resizeImage(finalDataUrl, 800);
      
      setCapturedImage(optimizedUrl);
      setUsingMock(false);
      setStatus("captured");
      setStatusMessage("Image captured from remote mobile phone! Press 'Extract' to trigger Gemini evaluation.");
    } catch (err: any) {
      appendLog(`Frame capture failure: ${err.message}`);
      setError(`State Error: ${err.message}`);
    }
  };

  // Load a preset mock envelope image
  const handleLoadMock = (url: string) => {
    setUsingMock(true);
    setStatusMessage("Loading mock envelope sample...");
    
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        try {
          const dataUrl = canvas.toDataURL("image/jpeg");
          const optimizedUrl = await resizeImage(dataUrl, 800);
          setCapturedImage(optimizedUrl);
          setStatus("captured");
          setStatusMessage("Envelope sample loaded & optimized! Click 'Extract' to pull recipient data.");
        } catch (e: any) {
          const fallbackOptimized = await resizeImage(url, 800);
          setCapturedImage(fallbackOptimized);
          setStatus("captured");
          setStatusMessage("Envelope sample loaded (Direct fallback)! Click 'Extract'.");
        }
      }
    };
    img.onerror = async () => {
      const fallbackOptimized = await resizeImage(url, 800);
      setCapturedImage(fallbackOptimized);
      setStatus("captured");
      setStatusMessage("Envelope sample loaded. Click 'Extract' to submit.");
    };
    img.src = url;
  };

  // Trigger file upload from local machine as another custom mock fallback
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setStatusMessage("Reading uploaded envelope file...");
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        setUsingMock(true);
        const rawUrl = reader.result as string;
        const optimizedUrl = await resizeImage(rawUrl, 800);
        setCapturedImage(optimizedUrl);
        setStatus("captured");
        setStatusMessage("Custom envelope image uploaded & scaled! Ready to Extract.");
        setError(null);
      } catch (err: any) {
        setError("Error processing uploaded image: " + err.message);
      } finally {
        e.target.value = "";
      }
    };
    reader.onerror = () => {
      setError("Failed to read the uploaded image file.");
      e.target.value = "";
    };
    reader.readAsDataURL(file);
  };

  // Trigger room refresh / clean restart
  const resetRoomConnection = () => {
    appendLog("Manually resetting workstation room session...");
    setLastSnapshot(null);
    setMobileConnected(false);
    initializePairing();
  };

  // Effects to handle mounting state, initialization and cleaning
  useEffect(() => {
    initializePairing();

    return () => {
      if (desktopPollIntervalRef.current) clearInterval(desktopPollIntervalRef.current);
      if (snapshotPollIntervalRef.current) clearInterval(snapshotPollIntervalRef.current);
      if (peerConnRef.current) peerConnRef.current.close();
    };
  }, []);

  // Watch parental reset states
  useEffect(() => {
    if (status === "ready") {
      setCapturedImage(null);
      setUsingMock(false);
    }
  }, [status]);

  return (
    <div className="flex flex-col h-full bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl" id="camera-view-container">
      
      {/* Dynamic Viewfinder Header */}
      <div className="flex items-center justify-between px-5 py-4 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className={`w-2.5 h-2.5 rounded-full ${cameraActive && mobileConnected ? "bg-emerald-500 animate-pulse" : "bg-slate-600"}`} />
          <span className="font-mono text-xs uppercase tracking-wider text-slate-400 font-semibold">
            {!mobileConnected ? "Unpaired Standby" : cameraActive ? `Streaming Mobile Feed (${streamMethod.toUpperCase()})` : "Suspended"}
          </span>
        </div>
        
        {mobileConnected && (
          <button
            onClick={resetRoomConnection}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-850 bg-slate-950 hover:bg-slate-900 text-slate-400 active:scale-[0.98] transition-all"
            title="Reset Pairing & Generate New QR Code"
          >
            <RefreshCw size={12} />
            Reset Camera
          </button>
        )}
      </div>

      {/* Frame Viewer view or QR Handshake gate */}
      <div className="relative flex-1 min-h-[460px] bg-slate-950 flex items-center justify-center overflow-hidden">
        
        {/* CASE 1: No Mobile connected -> Render QR code and pairing link panel */}
        {!mobileConnected && !capturedImage && (
          <div className="w-full h-full py-8 flex flex-col items-center justify-center bg-slate-950 animate-fade-in z-20">
            <div className="max-w-xs flex flex-col items-center">
              <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mb-4 shadow-inner">
                <Smartphone size={24} className="animate-bounce" />
              </div>

              <h3 className="text-sm font-bold text-slate-200 uppercase tracking-widest font-mono">
                Connect Mobile Camera
              </h3>
              <p className="text-[11px] text-slate-500 mt-1 max-w-[260px] leading-relaxed">
                Scan the QR code below or click the pairing link on your phone to turn it into the physical envelope reader.
              </p>

              {/* QR Image Box */}
              {pairingUrl ? (
                <div className="my-5 p-2.5 bg-white rounded-xl shadow-lg border border-slate-800 flex items-center justify-center">
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(pairingUrl)}`}
                    alt="Scan to pair mobile"
                    className="w-36 h-36 border-0"
                    id="qrcode-pairing-img"
                  />
                </div>
              ) : (
                <div className="w-36 h-36 my-5 flex items-center justify-center border border-slate-800 rounded-xl bg-slate-900/40">
                  <Loader2 className="w-5 h-5 text-slate-650 animate-spin" />
                </div>
              )}

              {/* Pairing short code block for manual pairing */}
              <div className="bg-slate-900 border border-slate-850 rounded-xl px-4 py-2 w-full flex items-center justify-between mb-3.5">
                <div className="text-left">
                  <span className="text-[9px] uppercase tracking-wider font-mono text-slate-500 block">Pairing Code</span>
                  <span className="text-sm font-black font-mono tracking-widest text-emerald-400">{roomId}</span>
                </div>
                <button
                  onClick={handleCopyLink}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-850 text-[10px] font-bold text-slate-300 border border-slate-800 transition-colors active:scale-[0.97]"
                >
                  {copied ? (
                    <>
                      <Check size={11} className="text-emerald-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy size={11} />
                      Copy Link
                    </>
                  )}
                </button>
              </div>

              {/* Waiting status spinner */}
              <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                <Wifi size={12} className="text-amber-500 animate-pulse" />
                <span>Awaiting connection handshake...</span>
              </div>
            </div>
          </div>
        )}

        {/* CASE 2: Connected & Live Stream */}
        {mobileConnected && !capturedImage && (
          <div className="relative w-full h-full flex items-center justify-center bg-slate-950">
            {/* Render video tag for webrtc channel */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover transition-opacity duration-200 ${streamMethod === "webrtc" ? "opacity-100" : "opacity-0 absolute"}`}
              id="raw-camera-video"
            />

            {/* Render image tag for snapshot pull fallback channel */}
            {streamMethod === "snapshot" && lastSnapshot ? (
              <img
                src={lastSnapshot}
                alt="Smartphone stream snapshot"
                className="w-full h-full object-cover"
                id="raw-camera-image"
              />
            ) : streamMethod === "snapshot" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 bg-slate-950 text-slate-500">
                <RefreshCw className="w-8 h-8 text-emerald-500 animate-spin mb-3.5" />
                <h4 className="text-xs font-bold text-slate-450 uppercase tracking-widest">Starting Frame Capture</h4>
                <p className="text-[10px] text-slate-600 mt-1 max-w-[200px] leading-relaxed">
                  Fetching initial image frames from paired smartphone camera...
                </p>
              </div>
            )}

            {/* Overlaid Viewfinder Grid Framing helper */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none p-6">
              <div className="relative w-[85%] h-[60%] sm:w-[75%] sm:h-[50%] border-2 border-emerald-500/80 rounded-xl bg-slate-950/20 shadow-[0_0_0_9999px_rgba(2,6,23,0.65)] flex items-center justify-center">
                <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-emerald-400 -mt-[2px] -ml-[2px] rounded-tl-md" />
                <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-emerald-400 -mt-[2px] -mr-[2px] rounded-tr-md" />
                <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-emerald-400 -mb-[2px] -ml-[2px] rounded-bl-md" />
                <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-emerald-400 -mb-[2px] -mr-[2px] rounded-br-md" />
                
                <span className="font-mono text-[10px] uppercase font-bold tracking-widest text-emerald-400 bg-slate-950/80 px-2.5 py-1 rounded-full backdrop-blur-sm border border-emerald-500/30 shadow-md">
                  Align Envelope on Phone Screen
                </span>
              </div>
            </div>
          </div>
        )}

        {/* CASE 3: Active Captured Frozen frame */}
        {capturedImage && (
          <div className="relative w-full h-full flex items-center justify-center p-2 bg-slate-950">
            <img
              src={capturedImage}
              alt="Envelope capture"
              className="max-w-full max-h-[380px] object-contain border border-slate-800 rounded-lg shadow-lg"
              id="frozen-image-output"
            />
            {usingMock && (
              <span className="absolute top-4 right-4 bg-purple-500/90 text-white font-mono font-bold text-[9px] tracking-widest uppercase px-2.5 py-1 rounded border border-purple-400 shadow-md">
                Mock Preset
              </span>
            )}
          </div>
        )}

      </div>

      {/* Development Presets selector as fallbacks */}
      <div className="p-4 bg-slate-950 border-t border-slate-800">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500 font-bold">
              Development Presets
            </span>
            <label htmlFor="image-file-uploader" className="flex items-center gap-1.5 text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer transition-colors">
              <Upload size={14} />
              <span>Upload Envelope Image</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
                id="image-file-uploader"
              />
            </label>
          </div>
          
          <div className="grid grid-cols-2 gap-2">
            {SAMPLE_ENVELOPES.map((sample) => (
              <button
                key={sample.id}
                onClick={() => handleLoadMock(sample.url)}
                className="flex flex-col items-start p-2.5 text-left border rounded-lg bg-slate-900 hover:bg-slate-800 transition-all border-slate-800 hover:border-slate-700 active:scale-[0.98]"
                id={`btn-load-mock-${sample.id}`}
              >
                <span className="text-xs font-semibold text-slate-300 truncate w-full">
                  {sample.name}
                </span>
                <span className="text-[10px] text-slate-500 font-mono mt-0.5 truncate w-full">
                  Target: {sample.previewName}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* STEP-BY-STEP OPERATOR CONTROLS DECK (placed above the log drawer) */}
      <div className="p-4 bg-slate-950 border-t border-slate-850 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] text-slate-400 uppercase tracking-widest font-bold">
            Step-by-Step Operator Flow
          </span>
          <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
            <span className={`${status === "ready" || status === "live" ? "text-emerald-400 font-bold" : "text-slate-500 opacity-60"}`}>
              1. Capture
            </span>
            <span className="text-slate-600 font-mono text-[9px]">&gt;</span>
            <span className={`${status === "captured" || status === "extracting" ? "text-emerald-400 font-bold" : "text-slate-500 opacity-60"}`}>
              2. Extract
            </span>
            <span className="text-slate-600 font-mono text-[9px]">&gt;</span>
            <span className={`${status === "extracted" ? "text-emerald-400 font-bold" : "text-slate-500 opacity-60"}`}>
              3. Next
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Optional Retake Button inside Camera View */}
          {(status === "captured" || status === "extracted" || status === "error") && (
            <button
              onClick={onRetake}
              className="flex items-center gap-1 px-3 py-2 border border-slate-800 hover:bg-slate-900 text-slate-350 rounded-lg text-xs font-bold transition-all active:scale-[0.98]"
              id="viewfinder-btn-retake"
              title="Retake live image feed"
            >
              <RotateCcw size={12} />
              <span>Retake</span>
            </button>
          )}

          {/* Capture button */}
          <button
            onClick={() => {
              if (status === "live" && cameraActive && mobileConnected) {
                captureFrame();
              } else {
                onCapture();
              }
            }}
            disabled={isCaptureDisabled}
            className={`flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
              isCaptureDisabled
                ? "bg-slate-900/40 text-slate-600 border border-slate-950 cursor-not-allowed opacity-40 animate-none"
                : "bg-slate-800 hover:bg-slate-750 active:scale-[0.98] border border-slate-700 text-slate-100 hover:text-emerald-400 shadow-sm"
            }`}
            id="viewfinder-btn-capture"
          >
            <Camera size={13} />
            <span>Capture</span>
          </button>

          {/* Extract button */}
          <button
            onClick={onExtract}
            disabled={isExtractDisabled}
            className={`flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
              isExtractDisabled
                ? "bg-slate-900/40 text-slate-600 border border-slate-950 cursor-not-allowed opacity-40 animate-none"
                : "bg-emerald-500 text-slate-950 hover:bg-emerald-400 active:scale-[0.98]"
            }`}
            id="viewfinder-btn-extract"
          >
            <Sparkles size={13} />
            <span>Extract</span>
          </button>

          {/* Next button */}
          <button
            onClick={onNext}
            disabled={isNextDisabled}
            className={`flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
              isNextDisabled
                ? "bg-slate-900/40 text-slate-600 border border-slate-950 cursor-not-allowed opacity-40 animate-none"
                : "bg-blue-600 hover:bg-blue-500 text-white active:scale-[0.98] border border-blue-500"
            }`}
            id="viewfinder-btn-next"
          >
            <span>Next</span>
            <ArrowRight size={13} />
          </button>
        </div>
      </div>

      {/* Receiver logs drawer (helps debug network transitions easily) */}
      <div className="bg-slate-950 px-5 py-3 border-t border-slate-900 text-[10px] font-mono text-slate-500 max-h-[100px] overflow-y-auto">
        <span className="font-bold text-slate-400 block mb-1">Bridge Receiver Log</span>
        <div className="space-y-0.5">
          {sysLogs.map((log, idx) => (
            <div key={idx} className="truncate select-text">{log}</div>
          ))}
        </div>
      </div>

    </div>
  );
}
