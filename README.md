# ClearDrive AI

> **Experimental Research Prototype — Not a Certified Driving Aid.**
> Do **not** test or interact with this web app while driving. Test strictly with a stationary phone or controlled road footage. Enhanced video cannot replace direct vision, recover clipped white pixels, or remove dense fog.

ClearDrive AI is a mobile-first, single-page web prototype for exploring real-time road visibility enhancement directly in Android Chrome using live camera video.

## Current Phase Status

| Phase | Status | Details |
| --- | --- | --- |
| **Phase 1: Project inspection & setup** | Done | React 19, TypeScript (strict), Vite 6, Tailwind CSS 4, Vercel config |
| **Phase 2: Responsive dark automotive UI** | Done | Mobile-first single-page interface, touch-friendly controls, status banners, safety notice |
| **Phase 3: Live rear camera integration** | Done | `getUserMedia` on user gesture only, `facingMode: 'environment'`, camera switching, background stop, real `rVFC`/`rAF` scheduler & measured FPS/latency |
| **Phase 4: Original & processed preview** | Partial (pass-through wired) | Original `<video>` and Enhanced `<canvas>` paths switch cleanly with original-frame fallback on error |
| **Phase 5: Classical OpenCV.js processing** | Planned | Worker-hosted luminance analysis, bright-region masking, CLAHE contrast stretch, glare compression, low-light lift |
| **Phase 6: ONNX Runtime Web integration** | Interfaces only | Typed contracts in `src/pipeline/ai/types.ts` — no model weights bundled until verified |
| **Phase 7: Testing & optimization** | Pending | Full mobile hardware profiling & tuning |

## What Works Today vs. What Is Experimental

- **Functional now:**
  - Live camera stream requested only when pressing **Start Camera**.
  - Prefers rear camera (`facingMode: { ideal: 'environment' }`) with fallback and **Switch Camera** when multiple inputs exist.
  - Stops all camera tracks on **Stop Camera**, unmount, and tab backgrounding (`visibilitychange` / `pagehide`).
  - Handles insecure origins (`http://`), unsupported browser APIs, permission denial, missing camera, busy device, and overconstrained errors.
  - Real frame scheduling via `requestVideoFrameCallback` (with `requestAnimationFrame` fallback) and bounded queue (`max 1` frame in flight).
  - Real measured FPS, frame interval, callback/draw latency, video resolution, and detected WebGPU/WASM capability status.
  - Original vs Enhanced (`Canvas 2D Pass-through`) preview switch with automatic fallback to original `<video>` on canvas error.
- **Not yet active (pending Phase 5 / Phase 6):**
  - Mode selector (`Auto`, `Headlight`, `Fog`, `Combined`) and intensity sliders store real configuration state, but **image enhancement filters are not active yet**. No fake glare removal, fog removal, or AI detections are simulated.

## Local Setup

Requirements: **Node.js LTS** (includes `npm`).

```bash
npm install
npm run dev
```

Useful scripts:

```bash
npm run dev        # Local dev server (localhost)
npm run dev:https  # Local HTTPS server for LAN phone testing (self-signed cert)
npm run typecheck  # Strict TypeScript check
npm run build      # TypeScript check + production build in dist/
npm run preview    # Preview production dist/ bundle locally
```

## Testing on Android Chrome

`navigator.mediaDevices.getUserMedia` requires a **secure context (`https://` or `localhost`)**. Plain `http://192.168.x.x:5173` URLs are blocked by Android Chrome.

### Option A — Deploy to Vercel (Recommended)
1. Push this repository to GitHub/GitLab/Bitbucket (or run `npx vercel`).
2. Vercel auto-detects Vite using `vercel.json` and serves the static `dist/` build over valid HTTPS.
3. Open the Vercel HTTPS URL on your Android phone in Chrome.
4. Keep the phone **stationary**, tap **Start Camera**, and grant camera permission.

### Option B — Local HTTPS Dev Server (Same Wi-Fi)
1. Run `npm run dev:https` on your PC.
2. Open the displayed `https://<YOUR-LAN-IP>:5173` URL on Android Chrome.
3. Accept the self-signed certificate warning (local testing only).
4. Tap **Start Camera** and approve permission.

### Verification Checklist on Phone
- [ ] Page loads cleanly in portrait and landscape with no horizontal overflow.
- [ ] Camera permission is **not** requested until **Start Camera** is tapped.
- [ ] Rear camera activates and displays live video.
- [ ] **Switch Camera** toggles between rear and front cameras (when available).
- [ ] **Original** and **Enhanced** modes both show live video smoothly.
- [ ] Telemetry shows real FPS, frame latency, resolution, and scheduler (`rVFC` or `rAF`).
- [ ] Pressing **Stop Camera** or switching Chrome tabs stops the camera indicator immediately.
- [ ] Denying permission displays the actionable recovery banner.

## Project Structure

```text
├── index.html
├── package.json
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── vite.config.ts
├── vercel.json
└── src/
    ├── App.tsx
    ├── main.tsx
    ├── index.css
    ├── types/pipeline.ts
    ├── hooks/useCameraStream.ts
    ├── pipeline/
    │   ├── capabilities.ts
    │   ├── frameScheduler.ts
    │   ├── cv/types.ts
    │   └── ai/types.ts
    └── components/
        ├── Header.tsx
        ├── StatusBanner.tsx
        ├── CameraViewport.tsx
        ├── TelemetryBar.tsx
        ├── ControlPanel.tsx
        ├── PipelineStatusStrip.tsx
        └── SafetyDisclaimer.tsx
```

## AI Model Verification Policy (Phase 6)

No ONNX model is downloaded or named in advance. Before integrating any model, every field in `ModelVerificationRecord` (`src/pipeline/ai/types.ts`) must be verified:
- Original research paper / source repository
- Public weights availability
- License compatibility
- ONNX opset compatibility with ONNX Runtime Web
- Input / output tensor shapes
- Download size and mobile inference latency
