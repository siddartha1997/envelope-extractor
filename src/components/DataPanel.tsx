import { EnvelopeData } from "../types";
import { User, MapPin, Hash, CheckCircle, Info, Edit, AlertCircle } from "lucide-react";

interface DataPanelProps {
  data: EnvelopeData;
  setData: (data: EnvelopeData) => void;
  status: string;
  error: string | null;
  cameraActive: boolean;
}

export default function DataPanel({ data, setData, status, error, cameraActive }: DataPanelProps) {
  // Input change handler to support operator correction
  const handleFieldChange = (key: keyof EnvelopeData, value: string) => {
    setData({
      ...data,
      [key]: value,
    });
  };

  const isExtracting = status === "extracting";
  const isExtracted = status === "extracted";

  return (
    <div className="flex flex-col h-full bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl" id="data-panel">
      {/* Header Info */}
      <div className="px-5 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Info size={16} className="text-emerald-400" />
          <h2 className="font-mono text-xs uppercase tracking-wider text-slate-300 font-bold">
            Extraction & Review Panel
          </h2>
        </div>
        {isExtracted && (
          <span className="flex items-center gap-1 text-[10px] uppercase font-bold tracking-widest text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
            <CheckCircle size={10} />
            Verified
          </span>
        )}
      </div>

      {/* Main Form content */}
      <div className="flex-1 p-6 space-y-6 overflow-y-auto">
        {/* Status Prompt Block */}
        {status === "ready" && (
          <div className="bg-slate-950 border border-slate-850 p-5 rounded-xl text-center flex flex-col items-center justify-center space-y-2 py-10" id="prompt-ready-banner">
            <div className="w-10 h-10 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-400 font-bold">1</div>
            <h3 className="text-sm font-semibold text-slate-200">Ready to start</h3>
            <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
              Ensure you have allowed camera permission or click a preset sample envelope template to populate the feed.
            </p>
          </div>
        )}

        {status === "live" && cameraActive && (
          <div className="bg-slate-950 border border-slate-850 p-5 rounded-xl text-center flex flex-col items-center justify-center space-y-2 py-10" id="prompt-live-banner">
            <div className="w-10 h-10 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-400 font-bold">2</div>
            <h3 className="text-sm font-semibold text-emerald-400">Camera Active</h3>
            <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
              Verify your envelope is visible in the frame box, then click <strong className="text-slate-300">"Capture"</strong>.
            </p>
          </div>
        )}

        {status === "live" && !cameraActive && (
          <div className="bg-slate-950 border border-slate-850 p-5 rounded-xl text-center flex flex-col items-center justify-center space-y-2 py-10" id="prompt-suspended-banner">
            <div className="w-10 h-10 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-400 font-bold">2</div>
            <h3 className="text-sm font-semibold text-amber-500">Camera Stream Suspended</h3>
            <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
              The camera feed is paused. Press <strong className="text-emerald-400">Start Stream</strong> in the header to resume the live view, or click a mock envelope below.
            </p>
          </div>
        )}

        {status === "captured" && (
          <div className="bg-emerald-500/5 border border-emerald-500/10 p-5 rounded-xl text-center flex flex-col items-center justify-center space-y-2 py-10" id="prompt-captured-banner">
            <div className="w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold">3</div>
            <h3 className="text-sm font-semibold text-emerald-300">Envelope Captured</h3>
            <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
              Press the <strong className="text-emerald-400 font-bold">"Extract"</strong> button below to feed this frame to Gemini for AI segmentation.
            </p>
          </div>
        )}

        {isExtracting && (
          <div className="bg-slate-950 border border-slate-850 p-6 rounded-xl flex flex-col items-center justify-center space-y-4 py-12" id="prompt-extracting-loader">
            <div className="relative">
              <div className="w-12 h-12 rounded-full border-t-2 border-r-2 border-emerald-500 animate-spin" />
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-[10px] font-mono font-bold text-emerald-500">AI</span>
              </div>
            </div>
            <div className="text-center space-y-1">
              <h3 className="text-sm font-semibold text-slate-200">Processing with Gemini</h3>
              <p className="text-xs text-slate-500 max-w-xs">
                Analyzing photo to isolate recipient metadata... (usually takes 2-3 seconds)
              </p>
            </div>
          </div>
        )}

        {/* Form Inputs (Disabled while extracting, editable on mock/success/etc) */}
        <div className={`space-y-4 transition-opacity duration-200 ${isExtracting ? "opacity-40 pointer-events-none" : "opacity-100"}`} id="form-fields-container">
          {/* RECIPIENT NAME field */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-wider text-slate-400 font-mono">
              <User size={12} className="text-slate-500" />
              Recipient Name
            </label>
            <div className="relative">
              <input
                type="text"
                value={data.recipient_name}
                onChange={(e) => handleFieldChange("recipient_name", e.target.value)}
                placeholder={isExtracting ? "Extracting name..." : "Waiting for extraction or input..."}
                className="w-full bg-slate-950 hover:bg-slate-950/80 focus:bg-slate-950 text-slate-100 font-medium text-sm px-4 py-3.5 rounded-xl border border-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none transition-all placeholder:text-slate-650"
                id="field-recipient-name"
              />
              {isExtracted && data.recipient_name && (
                <span className="absolute top-3 right-3 text-emerald-500" title="Extracted successfully">
                  <CheckCircle size={16} />
                </span>
              )}
            </div>
          </div>

          {/* DELIVERABLE ADDRESS field */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-wider text-slate-400 font-mono">
              <MapPin size={12} className="text-slate-500" />
              Deliverable Address
            </label>
            <div className="relative">
              <textarea
                value={data.address}
                onChange={(e) => handleFieldChange("address", e.target.value)}
                placeholder={isExtracting ? "Extracting shipping address..." : "Waiting for extraction or input..."}
                rows={3}
                className="w-full bg-slate-950 hover:bg-slate-950/80 focus:bg-slate-950 text-slate-100 font-medium text-sm px-4 py-3.5 rounded-xl border border-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none transition-all resize-none placeholder:text-slate-650"
                id="field-address"
              />
              {isExtracted && data.address && (
                <span className="absolute top-3 right-3 text-emerald-500" title="Extracted successfully">
                  <CheckCircle size={16} />
                </span>
              )}
            </div>
          </div>

          {/* PINCODE / POSTAL CODE field */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-wider text-slate-400 font-mono">
              <Hash size={12} className="text-slate-500" />
              Pincode / Postal Code
            </label>
            <div className="relative">
              <input
                type="text"
                value={data.pincode}
                onChange={(e) => handleFieldChange("pincode", e.target.value)}
                placeholder={isExtracting ? "Extracting postal code..." : "Waiting for extraction or input..."}
                className="w-full bg-slate-950 hover:bg-slate-950/80 focus:bg-slate-950 text-slate-100 font-medium text-sm px-4 py-3.5 rounded-xl border border-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none transition-all placeholder:text-slate-650"
                id="field-pincode"
              />
              {isExtracted && data.pincode && (
                <span className="absolute top-3 right-3 text-emerald-500" title="Extracted successfully">
                  <CheckCircle size={16} />
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Display descriptive help text or instructions bottom */}
        {isExtracted && !data.warning && (
          <div className="flex gap-2.5 bg-emerald-500/5 border border-emerald-500/10 rounded-xl p-4 text-xs text-emerald-400/90 leading-relaxed">
            <Edit size={16} className="shrink-0 mt-0.5" />
            <p>
              Metadata extracted from photo frame safely. You can manually tweak any field above if Gemini was unable to perfectly decrypt handwritten calligraphy.
            </p>
          </div>
        )}

        {isExtracted && data.warning && (
          <div className="flex gap-2.5 bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 text-xs text-amber-400 leading-relaxed" id="panel-warning-summary">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold block text-amber-300">Sandbox Connection Notice</span>
              <p>{data.warning}</p>
            </div>
          </div>
        )}

        {error && (
          <div className="flex gap-2.5 bg-rose-500/5 border border-rose-500/10 rounded-xl p-4 text-xs text-rose-400 leading-relaxed" id="panel-error-summary">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold block text-rose-300">Task Error</span>
              <p>{error}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
