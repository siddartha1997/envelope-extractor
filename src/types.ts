export interface EnvelopeData {
  recipient_name: string;
  address: string;
  pincode: string;
  warning?: string;
}

export interface SessionRecord {
  serialNumber: number;
  recipientName: string;
  address: string;
  pincode: string;
  timestamp: string;
  status: "success" | "partial" | "failed" | "manual";
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export type AppStatus =
  | "ready"              // Initial loaded state or after clicking 'Next'
  | "camera_starting"    // Attempting to stream media from user camera
  | "live"               // Active streaming camera view
  | "captured"           // Frame successfully frozen & displayed (Extract enabled)
  | "extracting"         // Calling server-side Gemini 3.5-flash endpoint
  | "extracted"          // Gemini finished, results rendered in forms
  | "error";             // Camera access blocked or API failed
