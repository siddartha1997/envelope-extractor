import React, { useState } from "react";
import CameraView from "./components/CameraView";
import DataPanel from "./components/DataPanel";
import MobileView from "./components/MobileView";
import { AppStatus, EnvelopeData, SessionRecord } from "./types";
import { resizeImage } from "./utils";
import { Camera, RefreshCw, Sparkles, ArrowRight, RotateCcw, Box, Check, HelpCircle, Database, Trash2, Download } from "lucide-react";

// Determine row status mapping success, partial or failed based on fields populated
function determineRowStatus(name: string, address: string, pincode: string, isManual: boolean): "success" | "partial" | "manual" {
  const n = (name || "").trim();
  const a = (address || "").trim();
  const p = (pincode || "").trim();
  
  if (isManual || (!n && !a && !p)) {
    return "manual";
  }
  if (!n || !a || !p) {
    return "partial";
  }
  return "success";
}

const INITIAL_DATA: EnvelopeData = {
  recipient_name: "",
  address: "",
  pincode: "",
};

export default function App() {
  // Check if this viewport is loading the mobile pairing view
  const isMobileMode = typeof window !== "undefined" && 
    (window.location.search.includes("mode=mobile") || window.location.pathname.startsWith("/mobile"));

  if (isMobileMode) {
    return <MobileView />;
  }

  const [status, setStatus] = useState<AppStatus>("ready");
  const [statusMessage, setStatusMessage] = useState<string>("Initializing workspace camera feed...");
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [extractedData, setExtractedData] = useState<EnvelopeData>(INITIAL_DATA);
  const [error, setError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [sessionRecords, setSessionRecords] = useState<SessionRecord[]>([]);
  const [currentUsage, setCurrentUsage] = useState<any>(null);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [showClearModal, setShowClearModal] = useState<boolean>(false);

  // Core triggers

  // Capture current remote mobile video feed frame
  const handleCaptureClick = async () => {
    const rawVideo = document.getElementById("raw-camera-video") as HTMLVideoElement;
    const rawImage = document.getElementById("raw-camera-image") as HTMLImageElement;
    
    if (!rawVideo && !rawImage) {
      setError("No active smartphone video feed or frame snapshot found yet. Ensure phone is connected and streaming.");
      return;
    }

    try {
      let dataUrl = "";
      
      // Try to capture from active WebRTC stream
      if (rawVideo && rawVideo.videoWidth > 0) {
        const canvas = document.createElement("canvas");
        canvas.width = rawVideo.videoWidth;
        canvas.height = rawVideo.videoHeight;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(rawVideo, 0, 0, canvas.width, canvas.height);
          dataUrl = canvas.toDataURL("image/jpeg", 0.9);
        }
      } else if (rawImage && rawImage.src) {
        // Capture from snapshot image polled from backend
        dataUrl = rawImage.src;
      }

      if (!dataUrl) {
        throw new Error("Could not capture frame buffer from live streaming viewport.");
      }

      // Optimize resolution to prevent HeadersTimeoutError and accelerate Gemini latency
      const optimizedUrl = await resizeImage(dataUrl, 800);
      setCapturedImage(optimizedUrl);
      
      setStatus("captured");
      setStatusMessage("Frame captured & optimized. Press 'Extract' to run Gemini AI analysis.");
    } catch (err: any) {
      setError("Frame capture exception: " + err.message);
    }
  };

  // Submit base64 frozen picture frame to server
  const handleExtractClick = async () => {
    if (!capturedImage) {
      setError("Please capture or select an envelope preview before Extracting details.");
      return;
    }
    if (!selectedModel) {
      setError("Please select a model to proceed.");
      return;
    }

    try {
      setError(null);
      setStatus("extracting");
      setStatusMessage("Calling Gemini AI models for optical reading...");

      const response = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: capturedImage, model: selectedModel }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server responded with status ${response.status}`);
      }

      const responseJson = await response.json();
      
      const { data, usage } = responseJson;
      setCurrentUsage(usage);

      setExtractedData({
        recipient_name: data.recipient_name || "",
        address: data.address || "",
        pincode: data.pincode || "",
        warning: data.warning || undefined,
      });

      setStatus("extracted");
      setStatusMessage("Extraction complete! Review or manually adjust details.");
    } catch (err: any) {
      console.error(err);
      setStatus("error");
      setError(err.message || "An unexpected network or extraction error has occurred.");
      setStatusMessage("Extraction failed. Tweak your image frame or check API Key settings.");
    }
  };

  // Move to next envelope sorting task and store the data in the local session records
  const handleNextClick = () => {
    // 1. Determine status
    const rowStatus = determineRowStatus(
      extractedData.recipient_name,
      extractedData.address,
      extractedData.pincode,
      status === "error"
    );

    // 2. Format Timestamp
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const formattedTimestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const newRecord: SessionRecord = {
      serialNumber: sessionRecords.length + 1,
      recipientName: (extractedData.recipient_name || "").trim(),
      address: (extractedData.address || "").trim(),
      pincode: (extractedData.pincode || "").trim(),
      timestamp: formattedTimestamp,
      status: rowStatus,
      inputTokens: currentUsage?.promptTokenCount || 0,
      outputTokens: currentUsage?.candidatesTokenCount || 0,
      totalTokens: currentUsage?.totalTokenCount || 0,
    };

    setSessionRecords(prev => [...prev, newRecord]);

    setError(null);
    setCapturedImage(null);
    setExtractedData(INITIAL_DATA);
    setCurrentUsage(null);
    setStatus("ready");
    setStatusMessage("Record appended to session table. Ready for next package.");
  };

  const handleClearSession = (e: React.MouseEvent) => {
    e.preventDefault();
    if (sessionRecords.length === 0) return;
    setShowClearModal(true);
  };

  const executeClearSession = () => {
    setSessionRecords([]);
    setCurrentUsage(null);
    setCapturedImage(null);
    setExtractedData(INITIAL_DATA);
    setError(null);
    setStatus("ready");
    setStatusMessage("Session table cleared and workspace reset.");
    setShowClearModal(false);
  };

  const handleDownloadXLSX = () => {
    if (sessionRecords.length === 0) return;
    const XLSX = (window as any).XLSX;
    if (!XLSX) {
      setError("The Excel generation library failed to load. Please refresh the page and try again.");
      return;
    }

    // Headers row
    const headers = ["Serial Number", "Recipient Name", "Address", "Pin Code", "Timestamp", "Status", "Input Tokens", "Output Tokens", "Total Tokens"];

    // Rows mapping
    const rows = sessionRecords.map(r => [
      r.serialNumber,
      r.recipientName || "N/A",
      r.address || "N/A",
      r.pincode || "N/A",
      r.timestamp,
      r.status.toUpperCase(),
      r.inputTokens || 0,
      r.outputTokens || 0,
      r.totalTokens || 0
    ]);

    // Footer row: total envelopes: N
    const footerRow = [
      `Total Envelopes: ${sessionRecords.length}`,
      "",
      "",
      "",
      "",
      ""
    ];

    const aoa = [headers, ...rows, footerRow];

    // Create worksheet
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Auto-fit column widths based on contents
    const maxCols = headers.length;
    const colsWidths = [];
    for (let c = 0; c < maxCols; c++) {
      let maxLen = headers[c].length;
      for (let r = 0; r < aoa.length; r++) {
        const val = aoa[r][c];
        if (val !== undefined && val !== null) {
          const len = String(val).length;
          if (len > maxLen) {
            maxLen = len;
          }
        }
      }
      colsWidths.push({ wch: maxLen + 4 }); // add simple padding margin
    }
    ws["!cols"] = colsWidths;

    // Apply styles to cell objects inside ws for capabilities that support it
    // Header styling
    for (let c = 0; c < maxCols; c++) {
      const cellRef = XLSX.utils.encode_cell({ r: 0, c: c });
      if (ws[cellRef]) {
        ws[cellRef].s = {
          font: { bold: true, color: { rgb: "FFFFFF" } },
          fill: { fgColor: { rgb: "0F172A" } },
          alignment: { horizontal: "center" }
        };
      }
    }

    // Shading for odd/even rows
    for (let r = 1; r <= sessionRecords.length; r++) {
      const isEven = r % 2 === 0;
      const bgColor = isEven ? "F1F5F9" : "FFFFFF"; // slate-100 shading
      for (let c = 0; c < maxCols; c++) {
        const cellRef = XLSX.utils.encode_cell({ r: r, c: c });
        if (ws[cellRef]) {
          ws[cellRef].s = {
            fill: { fgColor: { rgb: bgColor } },
            font: { color: { rgb: "000000" } }
          };
        }
      }
    }

    // Styling the custom footer row
    const footerRowIdx = sessionRecords.length + 1;
    for (let c = 0; c < maxCols; c++) {
      const cellRef = XLSX.utils.encode_cell({ r: footerRowIdx, c: c });
      if (ws[cellRef]) {
        ws[cellRef].s = {
          font: { bold: true, italic: true, color: { rgb: "1E293B" } },
          fill: { fgColor: { rgb: "E2E8F0" } }
        };
      }
    }

    // Pack inside a workbook
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Envelope Extraction Data");

    // File name formatting: envelope_data_YYYYMMDD_HHMMSS.xlsx
    const date = new Date();
    const padVal = (num: number) => String(num).padStart(2, "0");
    const yyyymmdd = `${date.getFullYear()}${padVal(date.getMonth() + 1)}${padVal(date.getDate())}`;
    const hhmmss = `${padVal(date.getHours())}${padVal(date.getMinutes())}${padVal(date.getSeconds())}`;
    const filename = `envelope_data_${yyyymmdd}_${hhmmss}.xlsx`;

    XLSX.writeFile(wb, filename);
  };

  // Optional Retake Frame trigger
  const handleRetakeClick = () => {
    setError(null);
    setCapturedImage(null);
    setExtractedData(INITIAL_DATA);
    setStatus("ready");
    setStatusMessage("Restaring live viewfinder feed...");
  };

  // Button disabled configurations
  const isCaptureDisabled = (status !== "live" && status !== "ready") || !cameraActive;
  const isExtractDisabled = status !== "captured";
  const isNextDisabled = status !== "captured" && status !== "extracted" && status !== "error";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans" id="app-root">
      {/* Visual Station Header Toolbar */}
      <header className="bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-slate-950 font-black shadow-lg shadow-emerald-500/20">
              <Box size={18} />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-100 uppercase tracking-widest font-mono">
                Envelope Recipient Reader
              </h1>
              <p className="text-[10px] text-slate-400">
                Logistics & Sorting Operational Workstation Sandbox
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-[10px] font-mono tracking-wider text-slate-500 flex items-center gap-2">
              Gemini model:
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="bg-slate-950 text-emerald-400 font-bold rounded border border-slate-800 px-2 py-1 outline-none focus:border-emerald-500/50"
              >
                <option value="" disabled>-- Select Model --</option>
                <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
              </select>
              <p className="text-[10px] text-slate-500 mt-1">Please select the model to proceed</p>
            </label>
          </div>
        </div>
      </header>

      {/* Primary Workstation Interactive Split Layout */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col gap-6 overflow-hidden">
        
        {/* Status Line Bar */}
        <section className="bg-slate-900 border border-slate-800 px-5 py-3 rounded-xl flex items-center justify-between shadow-md" id="status-line-bar">
          <div className="flex items-center gap-2 text-slate-300">
            <span className="text-[11px] font-mono font-bold uppercase text-slate-500 tracking-widest">
              Station Status:
            </span>
            <span className="text-xs font-semibold text-slate-200" id="current-status-text">
              {statusMessage}
            </span>
          </div>

          {/* Activity status badges */}
          <div className="flex gap-2">
            {status === "live" && (
              <span className="text-[9px] uppercase tracking-widest font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 animate-pulse">
                Live Preview
              </span>
            )}
            {status === "captured" && (
              <span className="text-[9px] uppercase tracking-widest font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/25">
                Saved Capture
              </span>
            )}
            {status === "extracting" && (
              <span className="text-[9px] uppercase tracking-widest font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/25">
                AI Extracting
              </span>
            )}
            {status === "extracted" && (
              <span className="text-[9px] uppercase tracking-widest font-bold px-2 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/25">
                Ready to review
              </span>
            )}
            {status === "error" && (
              <span className="text-[9px] uppercase tracking-widest font-bold px-2 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/25">
                Exception State
              </span>
            )}
          </div>
        </section>

        {/* Workspace Panels Grid split */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 min-h-0">
          
          {/* Left panel: camera or image preview */}
          <div className="h-full min-h-[500px]">
            <CameraView
              status={status}
              setStatus={setStatus}
              capturedImage={capturedImage}
              setCapturedImage={setCapturedImage}
              setStatusMessage={setStatusMessage}
              setError={setError}
              cameraActive={cameraActive}
              setCameraActive={setCameraActive}
              onCapture={handleCaptureClick}
              onExtract={handleExtractClick}
              onNext={handleNextClick}
              onRetake={handleRetakeClick}
              isCaptureDisabled={isCaptureDisabled}
              isExtractDisabled={isExtractDisabled}
              isNextDisabled={isNextDisabled}
            />
          </div>

          {/* Right panel: Extracted detail values */}
          <div className="h-full min-h-[500px]">
            <DataPanel
              data={extractedData}
              setData={setExtractedData}
              status={status}
              error={error}
              cameraActive={cameraActive}
            />
          </div>

        </div>

        {/* Session Batch Records and Export section */}
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col gap-4" id="session-records-section">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Database size={16} className="text-emerald-400" />
              <div>
                <h3 className="font-mono text-xs uppercase tracking-wider text-slate-300 font-bold">
                  Session Batch Logs
                </h3>
                <p className="text-[10px] text-slate-500 font-semibold">
                  {sessionRecords.length === 0 
                    ? "No uploads parsed this session yet." 
                    : `${sessionRecords.length} record${sessionRecords.length === 1 ? "" : "s"} captured this session.`}
                  <span className="mx-2 text-slate-700">|</span>
                  <span className="text-emerald-500 font-mono">
                    Total Tokens: {sessionRecords.reduce((sum, r) => sum + (r.totalTokens || 0), 0).toLocaleString()}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Clear Session Button */}
              <button
                onClick={handleClearSession}
                disabled={sessionRecords.length === 0}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border ${
                  sessionRecords.length === 0
                    ? "bg-slate-950/40 text-slate-600 border-slate-950/50 cursor-not-allowed opacity-55"
                    : "bg-slate-950 hover:bg-slate-900 text-rose-400 hover:text-rose-350 border-slate-800"
                }`}
                id="btn-clear-session"
              >
                <Trash2 size={13} />
                <span>Clear Session</span>
              </button>

              {/* Download XLSX Button */}
              <button
                onClick={handleDownloadXLSX}
                disabled={sessionRecords.length === 0}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all relative ${
                  sessionRecords.length === 0
                    ? "bg-slate-950/40 text-slate-650 border border-slate-950/50 cursor-not-allowed opacity-55"
                    : "bg-emerald-500 text-slate-950 hover:bg-emerald-400 shadow-lg shadow-emerald-500/10"
                }`}
                id="btn-download-xlsx"
              >
                <Download size={13} />
                <span>Download XLSX</span>
                {sessionRecords.length > 0 && (
                  <span className="flex items-center justify-center bg-slate-950 text-emerald-400 text-[10px] font-mono px-1.5 py-0.5 rounded-full border border-emerald-500/20 font-bold ml-1">
                    {sessionRecords.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="border border-slate-850 bg-slate-950/60 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950 border-b border-slate-850 font-mono text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    <th className="py-2.5 px-4 w-12 text-center">S.No</th>
                    <th className="py-2.5 px-4 min-w-[120px]">Recipient Name</th>
                    <th className="py-2.5 px-4 min-w-[200px]">Address</th>
                    <th className="py-2.5 px-4 w-28">Pin Code</th>
                    <th className="py-2.5 px-4 w-40">Time</th>
                    <th className="py-2.5 px-4 w-32 text-center">Input/Output/Total</th>
                    <th className="py-2.5 px-4 w-24 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900">
                  {sessionRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500 text-xs font-medium">
                        No data recorded yet. Process an envelope and click <strong className="text-slate-400">"Next"</strong> to log.
                        <div className="text-[10px] text-slate-600 mt-2.5 italic">
                          Note: Session data resides in memory. Persist to cloud databases like Google Sheets or Firestore in production.
                        </div>
                      </td>
                    </tr>
                  ) : (
                    sessionRecords.map((record, index) => {
                      const isLatest = index === sessionRecords.length - 1;
                      return (
                        <tr
                          key={record.serialNumber}
                          className={`transition-colors duration-250 ${
                            isLatest 
                              ? "bg-emerald-500/5 hover:bg-emerald-500/10 border-l-2 border-emerald-500" 
                              : "hover:bg-slate-900/40"
                          }`}
                        >
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400 text-center">
                            {record.serialNumber}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-200">
                            {record.recipientName || <span className="text-slate-600 italic">Unspecified</span>}
                          </td>
                          <td className="py-2.5 px-4 text-slate-300 truncate max-w-xs" title={record.address}>
                            {record.address || <span className="text-slate-600 italic">Unspecified</span>}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-350">
                            {record.pincode || <span className="text-slate-600 italic">Unspecified</span>}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[10px] text-slate-400">
                            {record.timestamp}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-xs text-center text-slate-300">
                            {record.inputTokens} / {record.outputTokens} / {record.totalTokens}
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            <span className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider ${
                              record.status === "success"
                                ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                                : record.status === "partial"
                                ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                : "bg-rose-500/10 text-rose-450 border border-rose-500/20"
                            }`}>
                              {record.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

      </main>

      {/* Operator Footer help note */}
      <footer className="bg-slate-900/40 border-t border-slate-900 py-3 text-center text-[10px] text-slate-500">
        Envelope Recipient Parsing Sandbox • Built for Local Workstation Testing • Gemini 3.5 Flash Integration
      </footer>

      {/* Custom Confirmation Modal Dialog (Iframe Sandbox Compliant) */}
      {showClearModal && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in" id="clear-session-modal">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-slate-200">
              <div className="w-10 h-10 rounded-full bg-rose-500/10 flex items-center justify-center shrink-0 border border-rose-500/20 text-rose-450">
                <Trash2 size={18} />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-100 uppercase tracking-wider font-mono">
                  Clear All Session Logs?
                </h4>
                <p className="text-[11px] text-slate-400">
                  This action is irreversible.
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-350 leading-relaxed">
              Are you sure you want to permanently delete all <strong className="text-slate-100">{sessionRecords.length}</strong> captured records and reset the active workspace?
            </p>

            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setShowClearModal(false)}
                className="flex-1 px-4 py-2 bg-slate-950 hover:bg-slate-850 rounded-lg text-xs font-bold text-slate-400 border border-slate-800 hover:text-slate-300 transition-all active:scale-[0.98]"
                id="btn-modal-cancel"
              >
                Cancel
              </button>
              <button
                onClick={executeClearSession}
                className="flex-1 px-4 py-2 bg-rose-600 hover:bg-rose-500 rounded-lg text-xs font-bold text-white transition-all active:scale-[0.98] shadow-lg shadow-rose-650/10"
                id="btn-modal-confirm"
              >
                Yes, Clear All
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
