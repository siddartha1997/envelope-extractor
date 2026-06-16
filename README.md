# ✉️ Remote Mobile Camera Envelope Recipient Reader

A high-performance logistics automation prototype that transforms a smartphone into a physical, wireless envelope camera for a desktop operator dashboard. The desktop operator maintains review and correction control, while the mobile phone acts as the remote lens streaming real-time video frames.

---

## 🛠️ Unified System Core

- **Workstation Engine**: [React 19](https://react.dev/) + [Vite](https://vite.dev/) styled with responsive [Tailwind CSS utilities](https://tailwindcss.com/) for low-light operator comfort.
- **Backend Hub**: [Express.js](https://expressjs.com/) serving as both the WebRTC signaling coordinator and the live image polling buffer.
- **WebRTC Transport**: Establishes peer-to-peer real-time video streaming with free Google STUN servers (`stun:stun.l.google.com:19302`).
- **Snapshot JPEG Bridge**: A continuous, high-compatibility backup polling mode that compresses smartphone frames at low latency (~3-4 fps) if peer-to-peer UDP WebRTC traffic is restricted by cellular firewalls.
- **AI optical reading**: [Google GenAI SDK (`@google/genai`)](https://github.com/google/generative-ai-js) parsing text directly from the captured frame into structured JSON with the **`gemini-3.5-flash`** model.

---

## 🏗️ Remote Stream Architecture

```
  ┌────────────────────────┐                   ┌────────────────────────┐
  │  MOBILE PHONE CAMERA  │                   │   DESKTOP OPERATOR UI  │
  │                        │                   │                        │
  │  1. Scan QR to join    │                   │  1. Generates Room Code │
  │  2. Requests Rear Lens │                   │  2. Displays QR Code   │
  │     (Facing mode env)  │                   │  3. Awaits Handshake   │
  └───────────┬────────────┘                   └───────────▲────────────┘
              │                                            │
   ═══════════╪════════════════════════════════════════════╪═══════════
              │             NETWORKING TUNNEL              │
              ▼                                            ▼
   ┌────────────────────────────────────────────────────────────────────┐
   │                           EXPRESS SERVER                           │
   │                            (Port 3000)                             │
   │                                                                    │
   │   - Pairing: Tracks room state (Desktop <-> Mobile)                │
   │   - Signaling: Relays WebRTC SDP Offers, Answers & ICE Candidates  │
   │   - Image Bridge: Continuous JPEG polling buffer fallback          │
   │   - Extraction Endpoint: Proxies Base64 frame to Gemini            │
   └───────────────────────────────────┬────────────────────────────────┘
                                       │
                         JSON structured Response Schema
                                       │
                                       ▼
   ┌────────────────────────────────────────────────────────────────────┐
   │                        GEMINI 3.5 FLASH API                        │
   │                                                                    │
   │   - Analyzes layout, isolates recipient details, and returns JSON: │
   │     { "recipient_name": "...", "address": "...", "pincode": "..." }│
   └────────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Instant Deployment & Setup

### 1. Project installation
In your workspace terminal, install all preconfigured dependencies:
```bash
npm install
```

### 2. Configure Your Gemini Key
Ensure your server is initialized with your Google AI Studio Secret Key:
Create a `.env` file in the root:
```env
GEMINI_API_KEY="AIzaSyYourActualSecretKeyHere_xxx"
```
*Note: If running in the Google AI Studio builder, the platform automatically mounts your key safely from your Secrets workspace—no manual file entry required!*

### 3. Run the Unified Workspace Server
Launch the full stack under port 3000:
```bash
npm run dev
```
The application is now hosted locally at: [http://localhost:3000](http://localhost:3000)

---

## 📱 Device Pairing Workflow

1. **Open Operator Room**: Open the website on your desktop computer. The interface automatically creates a custom workstation session and displays an active **QR Pairing Code** (e.g. `ENV5A`).
2. **Scan/Join with Smartphone**: Scan the QR code with your mobile phone, or type the code manually by visiting the site on your phone.
3. **Camera Activation**: Allow camera permissions on the mobile prompt. The phone starts its rear camera (using standard `facingMode: "environment"` to prioritize high-resolution back lenses) and lists all available cameras in a select menu.
4. **Active Stream established**:
   * **WebRTC Mode**: If both devices can punch through the local NAT router, they establish direct peer-to-peer real-time video with sub-millisecond latencies.
   * **Snapshot Fallback Mode**: If WebRTC traffic is blocked by cellular carriers, the phone automatically streams highly efficient base64 JPEGs (scaled to 400px width with 60% quality) which are polled instantly by the desktop.
5. **Operator Capture**: The desktop operator aligns the envelope in the viewfinder and clicks **Capture**. The feed freezes.
6. **Gemini Extraction**: Click **Extract** on the desktop. The image is proxied securely to Gemini to obtain the parsed name, address, and pincode/zipcode, populating the editable review forms instantly.
7. **Next Envelope**: Click **Next** on the desktop side. The workstation state is cleared, and active video streaming immediately resumes on both screens.

---

## 🔒 Crucial Mobile Camera Security Constraint (HTTPS)

Modern mobile operating systems (iOS Safari and Android Chrome) strictly restrict access to system media hardware elements (`getUserMedia`) unless the page is served under a **Secure Context (HTTPS)** or `localhost`. 

### Developer Options for Remote Mobile Testing:
Because local development IP addresses (such as `http://192.168.1.5:3000`) are not HTTPS, the mobile browser will block camera access. Use these simple options for remote streaming verification:

1. **Vite Preview / Development Port forwarding**:
   If you are testing from the AI Studio development server preview link shown in your workspace, the site is **already completely served over secure HTTPS tunnels**! Simply copy or scan the development link, and your smartphone will start its rear camera instantly! No extra configuration is required.
2. **Local tunneling**:
   If hosting strictly on your offline local laptop, use a free secure tunnel utility to inspect mobile cameras:
   ```bash
   npx portkey 3000   # or use: npx localtunnel --port 3000
   ```
   This generates an HTTPS link which you can open on your smartphone browser without secure restrictions!
3. **Mock Fallback presets**:
   If you have no internet access or are unable to map tunnels, you can test the entire workstation capture, review, and Gemini parser flow by clicking the **Development Presets** or **Upload Envelope Image** fallbacks on your desktop dashboard!
