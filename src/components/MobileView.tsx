import React, { useEffect, useRef, useState } from "react";
import { Camera, RefreshCw, Smartphone, Check, AlertCircle, Video, RotateCcw, Link, Loader2, VideoOff } from "lucide-react";

interface MobileViewProps {
  initialRoomId?: string;
}

export default function MobileView({ initialRoomId = "" }: MobileViewProps) {
  const [roomId, setRoomId] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("room") || initialRoomId;
  });
  
  const [joined, setJoined] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  
  // Media states
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  
  // Connection states
  const [desktopOnline, setDesktopOnline] = useState<boolean>(false);
  const [streamMethod, setStreamMethod] = useState<"webrtc" | "snapshot">("snapshot");
  const [stats, setStats] = useState<{ fps: number; sentCount: number }>({ fps: 0, sentCount: 0 });
  
  // WebRTC Connection Ref
  const peerConnRef = useRef<RTCPeerConnection | null>(null);
  const snapshotIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const statusPollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  
  // Log helper for debugging on mobile screens
  const [logs, setLogs] = useState<string[]>([]);
  const addLog = (msg: string) => {
    setLogs(prev => [ `${new Date().toLocaleTimeString()}: ${msg}`, ...prev.slice(0, 5) ]);
  };

  // Discover and list camera devices
  const discoverCameras = async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        throw new Error("Media Capture APIs are not supported in this browser context (requires HTTPS or local localhost).");
      }
      
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter(d => d.kind === "videoinput");
      setVideoDevices(cameras);
      
      // Auto-select a rear-facing camera if found, otherwise first available
      if (cameras.length > 0) {
        const backCamera = cameras.find(c => c.label.toLowerCase().includes("back") || c.label.toLowerCase().includes("environment"));
        setSelectedDeviceId(backCamera ? backCamera.deviceId : cameras[0].deviceId);
        addLog(`Discovered ${cameras.length} cameras. Preferred: ${backCamera ? backCamera.label : cameras[0].label}`);
      }
    } catch (err: any) {
      addLog(`Camera discovery failed: ${err.message}`);
      setError(`Hardware Discovery Failed: ${err.message}. Ensure you are using HTTPS or localhost.`);
    }
  };

  // Initialize and request camera
  const startCamera = async (deviceId: string) => {
    try {
      addLog("Starting camera tracks...");
      setError(null);
      
      // Stop old tracks
      stopCamera();
      
      const constraints: MediaStreamConstraints = {
        video: deviceId 
          ? { deviceId: { exact: deviceId } } 
          : { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      };
      
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      setCameraActive(true);
      addLog("Local video tracks successfully active.");
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(e => addLog("Play interrupted: " + e.message));
      }
      
      
      
      // If WebRTC is set up, add tracks
      if (peerConnRef.current && stream) {
        addLog("Attaching streaming tracks to existing active WebRTC Peer Connection...");
        stream.getTracks().forEach(track => {
          peerConnRef.current?.addTrack(track, stream);
        });
      }
    } catch (err: any) {
      addLog(`Camera active failed: ${err.message}`);
      setError(`Camera Capture Blocked: ${err.message}. Please approve site camera permissions.`);
      setCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    addLog("Local camera streams suspended.");
  };

  // Handle joining a workspace room
  const handleJoinRoom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!roomId.trim()) {
      setError("Please specify a valid pairing Room Code.");
      return;
    }
    
    setIsConnecting(true);
    setError(null);
    addLog(`Initiating connection handshake to room ID: ${roomId.toUpperCase()}...`);
    
    try {
      const resp = await fetch("/api/room/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: roomId.trim().toUpperCase(), role: "mobile" })
      });
      
      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data.error || "Room registration failed.");
      }
      
      setJoined(true);
      setIsConnecting(false);
      addLog("Successfully joined paired room! Commencing network bridging.");
      
      // Start camera automatically once joined
      await discoverCameras();
      if (selectedDeviceId) {
        await startCamera(selectedDeviceId);
      } else {
        await startCamera("");
      }
      
      // Initialize room status polling and fallback snap loop
      startSignalPollingLoop();
    } catch (err: any) {
      setIsConnecting(false);
      setError(`Handshake Failed: ${err.message}`);
      addLog(`Pairing rejected: ${err.message}`);
    }
  };

  // WebRTC - Prepare peer connection
  const setupWebRTCPeerConnection = async (remoteOffer: any) => {
    try {
      addLog("WebRTC Peer connection requested. Constructing signaling context...");
      // Public STUN servers to punch through household/mobile firewall NATs
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" }
        ]
      });
      
      peerConnRef.current = pc;
      
      // Attach local stream tracks
      if (streamRef.current) {
        addLog("Adding active camera tracks to WebRTC transmitter...");
        streamRef.current.getTracks().forEach(track => {
          pc.addTrack(track, streamRef.current!);
        });
      }
      
      // Handle trickled local ICE candidates
      pc.onicecandidate = async (event) => {
        if (event.candidate) {
          addLog("Local ICE Candidate discovered. Syncing candidate to signaling server...");
          try {
            await fetch(`/api/room/signal/${roomId.toUpperCase()}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                role: "mobile",
                candidate: event.candidate
              })
            });
          } catch (err: any) {
            addLog(`Failed to transmit mobile ICE candidate: ${err.message}`);
          }
        }
      };

      pc.onconnectionstatechange = () => {
        addLog(`WebRTC Network state transition: ${pc.connectionState}`);
        if (pc.connectionState === "connected") {
          setStreamMethod("webrtc");
          addLog("🟢 WEBRTC PEER CONNECTION ACTIVE! Live streaming real-time video feed.");
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          addLog("⚠️ WebRTC degraded. Reverting automatically to fallback snapshot jpeg polling...");
          setStreamMethod("snapshot");
        }
      };

      // Set Remote Offer
      await pc.setRemoteDescription(new RTCSessionDescription(remoteOffer));
      addLog("Remote WebRTC SDP Offer registered. Formulating local Session Answer...");
      
      // Create local Answer
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      
      // Submit Answer back
      await fetch(`/api/room/signal/${roomId.toUpperCase()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "mobile",
          answer: answer
        })
      });
      addLog("Local WebRTC SDP Answer posted to server. Awaiting peer connection state...");
    } catch (err: any) {
      addLog(`WebRTC setup error: ${err.message}. Running snapshot loop instead.`);
      setStreamMethod("snapshot");
    }
  };

  // Unified room signaling, status monitoring, and snapshot streaming loop
  const startSignalPollingLoop = () => {
    // Clear old polling intervals
    if (statusPollIntervalRef.current) clearInterval(statusPollIntervalRef.current);
    if (snapshotIntervalRef.current) clearInterval(snapshotIntervalRef.current);

    let framesSent = 0;
    let webrtcInitAttempted = false;

    // 1. Status Polling loop (every 1 second)
    statusPollIntervalRef.current = setInterval(async () => {
      try {
        const resp = await fetch(`/api/room/status/${roomId.toUpperCase()}`);
        if (!resp.ok) return;
        const roomState = await resp.json();
        
        setDesktopOnline(roomState.desktopActive);
        
        // If desktop has posted an offer, and we haven't initialized WebRTC yet, set it up!
        if (roomState.desktopActive && roomState.offer && !webrtcInitAttempted && streamMethod === "snapshot") {
          webrtcInitAttempted = true;
          // Retrieve desktop candidates and setup connection
          const signalResp = await fetch(`/api/room/signal/${roomId.toUpperCase()}?request_side=mobile`);
          if (signalResp.ok) {
            const signals = await signalResp.json();
            if (signals.offer) {
              await setupWebRTCPeerConnection(signals.offer);
              // Handle trickling candidates
              if (signals.desktopCandidates && signals.desktopCandidates.length > 0) {
                setTimeout(() => {
                  signals.desktopCandidates.forEach((candidate: any) => {
                    peerConnRef.current?.addIceCandidate(new RTCIceCandidate(candidate))
                      .catch(e => console.warn("Failed to add remote candidate:", e));
                  });
                }, 1000);
              }
            }
          }
        }
      } catch (e) {
        console.warn("Handshake poll cycle failed:", e);
      }
    }, 1500);

    // 2. Continuous Snapshot Streaming loop (fallback/backup, running at 3-4 frames per second)
    // Runs constantly as a secondary option, or main option if WebRTC fails to establish
    let lastTime = Date.now();
    snapshotIntervalRef.current = setInterval(async () => {
      // Only capture and post frames if camera is active, desktop is online, and we are either in snapshot mode OR as active backup
      if (!cameraActive || !videoRef.current || !desktopOnline) return;

      try {
        const canvas = document.createElement("canvas");
        const video = videoRef.current;
        // Keep fallback frame sizes lightweight (e.g. 480px width) for low data usage and super fast transmission
        const scale = 400 / Math.max(video.videoWidth || 640, video.videoHeight || 480);
        canvas.width = (video.videoWidth || 640) * scale;
        canvas.height = (video.videoHeight || 480) * scale;

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          // Compress tightly (quality: 0.6) for instantaneous uploads
          const frameBase64 = canvas.toDataURL("image/jpeg", 0.65);
          
          await fetch(`/api/room/frame/${roomId.toUpperCase()}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ image: frameBase64 })
          });
          
          framesSent++;
          const now = Date.now();
          const latency = now - lastTime;
          lastTime = now;
          const currentFps = Math.round(1000 / latency);
          
          setStats({
            fps: currentFps,
            sentCount: framesSent
          });
        }
      } catch (err) {
        console.warn("Snapshot frame post failed:", err);
      }
    }, 280); // ~3.5 frames per second rate
  };

  // Device-level Cleanup triggers
  useEffect(() => {
    const searchParams = new URL(window.location.href).searchParams;
    const searchRoom = searchParams.get("room");
    if (searchRoom) {
      setRoomId(searchRoom.toUpperCase());
      // Prompt join automatically if room is preset in query URL
      addLog(`Found auto-pairing Code in link: ${searchRoom.toUpperCase()}`);
    }

    return () => {
      stopCamera();
      if (statusPollIntervalRef.current) clearInterval(statusPollIntervalRef.current);
      if (snapshotIntervalRef.current) clearInterval(snapshotIntervalRef.current);
      if (peerConnRef.current) {
        peerConnRef.current.close();
      }
    };
  }, []);

  // Re-attach the live MediaStream whenever the <video> element (re)mounts.
  // The element is conditionally rendered on cameraActive, so the ref is null
  // at the moment getUserMedia resolves. This effect closes that timing gap.
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
        videoRef.current.play().catch(e => addLog("Play interrupted: " + e.message));
      }
    }
  }, [cameraActive]);

  // Handle active camera device change
  const handleDeviceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const devId = e.target.value;
    setSelectedDeviceId(devId);
    if (cameraActive) {
      startCamera(devId);
    }
  };

  // Render Pairing Handshake Gate screen
  if (!joined) {
    return (
      <div className="flex-1 w-full max-w-md mx-auto p-6 flex flex-col justify-center min-h-[85vh] text-slate-100" id="mobile-join-form">
        <div className="bg-slate-900/60 border border-slate-800 p-8 rounded-3xl shadow-2xl flex flex-col items-center text-center backdrop-blur-xl">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-slate-950 font-black shadow-lg shadow-emerald-500/20 mb-6">
            <Smartphone size={32} />
          </div>
          
          <h2 className="text-xl font-bold tracking-tight text-white uppercase font-mono">
            Mobile Camera Scanner
          </h2>
          <p className="text-xs text-slate-400 mt-2 max-w-xs leading-relaxed">
            Turn your mobile phone into an automated document and envelope scanner for the desktop operator console.
          </p>

          <form onSubmit={handleJoinRoom} className="w-full mt-8 space-y-4">
            <div className="flex flex-col text-left">
              <label className="text-[10px] uppercase font-mono tracking-wider font-bold text-slate-500 mb-1.5 ml-1">
                Enter Desktop Pairing Code
              </label>
              <input
                type="text"
                placeholder="E.g., ENV7X"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value.toUpperCase())}
                disabled={isConnecting}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3.5 text-center font-mono text-xl font-bold text-emerald-400 uppercase tracking-widest focus:outline-none focus:border-emerald-500 trigger-field focus:ring-1 focus:ring-emerald-500 transition-all placeholder:text-slate-800"
                maxLength={8}
                required
              />
            </div>

            {error && (
              <div className="bg-rose-500/10 border border-rose-500/25 p-3.5 rounded-xl flex items-start gap-2.5 text-left text-xs text-rose-400 animate-pulse">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isConnecting}
              className="w-full flex items-center justify-center gap-2 px-5 py-4 bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-850/50 disabled:text-slate-600 text-slate-950 rounded-xl font-bold text-sm tracking-wide transition-all duration-200 shadow-lg shadow-emerald-500/10 active:scale-[0.98]"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-4.5 h-4.5 animate-spin" />
                  Authenticating Handshake...
                </>
              ) : (
                <>
                  <Link size={16} />
                  Connect to Operator Console
                </>
              )}
            </button>
          </form>

          {/* HTTPS Secure Context warning note */}
          <div className="mt-8 pt-6 border-t border-slate-900 w-full text-[10px] text-slate-500 leading-relaxed text-left">
            <div className="flex items-start gap-1.5">
              <AlertCircle size={12} className="shrink-0 text-slate-600 mt-0.5" />
              <div>
                <strong className="text-slate-400 block mb-0.5">Device Permission Requirement:</strong>
                Active smartphone cameras require a <strong className="text-slate-400">Secure Protocol Context (HTTPS)</strong> or localhost to start stream capture. Use the scan portal under HTTPS or establish a local forwarding tunnel.
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Render Paired Streaming Client screen (The actual Camera feed)
  return (
    <div className="w-full min-h-screen bg-slate-950 flex flex-col p-4 text-slate-100" id="mobile-stream-active">
      {/* Active Room Top status header */}
      <div className="bg-slate-900/80 border border-slate-800 p-4 rounded-2xl flex items-center justify-between shadow-lg mb-4">
        <div className="flex items-center gap-2.5">
          <div className={`w-3 h-3 rounded-full ${cameraActive && desktopOnline ? "bg-emerald-500 animate-pulse" : "bg-amber-500 animate-pulse"}`} />
          <div>
            <h3 className="text-xs font-mono font-bold tracking-wider uppercase text-slate-400">
              Active Stream Mode
            </h3>
            <span className="text-xs font-semibold text-slate-250">
              {desktopOnline ? "Streaming Live to Desktop" : "Awaiting Desktop Connection..."}
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end text-right">
          <span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
            Room Code
          </span>
          <span className="text-sm font-bold font-mono text-emerald-400 bg-slate-950 px-2.5 py-0.5 rounded border border-emerald-500/25 shadow-inner">
            {roomId}
          </span>
        </div>
      </div>

      {/* Main smartphone viewpoint viewfinder box */}
      <div className="relative flex-1 bg-slate-950 border border-slate-850 rounded-3xl overflow-hidden shadow-2xl min-h-[250px] flex items-center justify-center">
        {cameraActive ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
            id="mobile-camera-stream-video"
          />
        ) : (
          <div className="flex flex-col items-center justify-center p-6 text-center text-slate-500">
            <VideoOff className="w-12 h-12 text-slate-700 mb-3" />
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Camera Suspended</h4>
            <p className="text-[11px] mt-1 text-slate-600 max-w-[200px]">
              Tap the start button below or verify camera hardware permissions.
            </p>
          </div>
        )}

        {/* Framing Assistance Overlay box */}
        {cameraActive && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none p-6">
            <div className="w-[85%] h-[55%] border-2 border-dashed border-emerald-500/70 rounded-2xl bg-black/10 flex flex-col items-center justify-center shadow-[0_0_0_9999px_rgba(2,6,23,0.7)]">
              {/* Corner graphics */}
              <div className="absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 border-emerald-400 rounded-tl-lg" />
              <div className="absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 border-emerald-400 rounded-tr-lg" />
              <div className="absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 border-emerald-400 rounded-bl-lg" />
              <div className="absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 border-emerald-400 rounded-br-lg" />
              
              <span className="font-mono text-[9px] uppercase font-bold tracking-widest text-emerald-400 bg-slate-950/80 px-2 py-0.5 rounded border border-emerald-500/30">
                Fit Envelope Here
              </span>
            </div>
          </div>
        )}

        {/* Streaming Tech Overlay Statistics */}
        {cameraActive && (
          <div className="absolute bottom-4 left-4 bg-slate-950/90 backdrop-blur-md px-3 py-1.5 rounded-lg border border-slate-800 text-[10px] font-mono text-slate-400 space-y-0.5">
            <div>
              Transport: <strong className="text-emerald-400 uppercase">{streamMethod}</strong>
            </div>
            <div>
              Network: <strong className={desktopOnline ? "text-emerald-400" : "text-amber-400"}>
                {desktopOnline ? "Connected & Live" : "Unpaired Standby"}
              </strong>
            </div>
            {streamMethod === "snapshot" && (
              <div>
                Stats: {stats.fps} fps | {stats.sentCount} frames
              </div>
            )}
          </div>
        )}
      </div>

      {/* Camera device selection and system control board */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 mt-4 space-y-3 shrink-0">
        <div className="flex flex-col gap-1 text-left">
          <label className="text-[10px] uppercase font-mono tracking-wider font-bold text-slate-500">
            Camera Option / Lens Choice
          </label>
          <select
            value={selectedDeviceId}
            onChange={handleDeviceChange}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-medium text-slate-300 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all select-element"
            id="camera-select-dropdown"
          >
            {videoDevices.length > 0 ? (
              videoDevices.map((d, index) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${index + 1} (${d.deviceId.slice(0, 5)}...)`}
                </option>
              ))
            ) : (
              <option value="">Default Rear/Environment Camera</option>
            )}
          </select>
        </div>

        {/* Toggle options for forcing transport fallback or restarting */}
        <div className="grid grid-cols-2 gap-2">
          {cameraActive ? (
            <button
              onClick={stopCamera}
              className="flex items-center justify-center gap-1.5 py-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-bold transition-all active:scale-[0.98]"
            >
              <VideoOff size={14} />
              Pause Camera
            </button>
          ) : (
            <button
              onClick={() => startCamera(selectedDeviceId)}
              className="flex items-center justify-center gap-1.5 py-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-450 border border-emerald-500/20 text-xs font-bold transition-all active:scale-[0.98]"
            >
              <Video size={14} />
              Resume Camera
            </button>
          )}

          <button
            onClick={() => setStreamMethod(p => p === "webrtc" ? "snapshot" : "webrtc")}
            className="flex items-center justify-center gap-1.5 py-3 rounded-xl bg-slate-950 hover:bg-slate-850 text-slate-300 border border-slate-800 text-xs font-bold transition-all active:scale-[0.98]"
            title="Force switch streaming transport technology"
          >
            <RotateCcw size={12} />
            Force {streamMethod === "webrtc" ? "Snapshot" : "WebRTC"}
          </button>
        </div>
      </div>

      {/* Mobile Activity logs drawer */}
      <div className="bg-slate-900/60 border border-slate-850 rounded-2xl p-3 mt-3 text-[10px] font-mono text-slate-500 max-h-[110px] overflow-y-auto">
        <span className="font-bold text-slate-400 text-[10.5123px] block mb-1">
          Bridge Activity Log
        </span>
        <div className="space-y-0.5">
          {logs.map((log, index) => (
            <div key={index} className="truncate select-text">
              {log}
            </div>
          ))}
        </div>
      </div>

      {/* Disconnect and restart buttons */}
      <button
        onClick={() => {
          stopCamera();
          setJoined(false);
          setRoomId("");
          setError(null);
        }}
        className="text-center text-xs font-medium text-slate-500 underline mt-4 hover:text-slate-400 transition-colors"
      >
        Discard Link & Change Pairing Room Code
      </button>
    </div>
  );
}
