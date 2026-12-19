<div align="center">

<img src="public/pwa-512x512.png" alt="WMP Visualizer Logo" width="96" />

# WMP Visualizer (PulseAmp)

### 90s &amp; 2000s Retro Media Player &bull; 21 Real-Time Audio Visualizers &bull; Multi-Platform Audio Capture &bull; Discord Activity Sync

![Status](https://img.shields.io/badge/Status-Active%20Build-10b981?style=for-the-badge)
![Stack](https://img.shields.io/badge/React%2019%20%2B%20Vite%208%20%2B%20Express-0f172a?style=for-the-badge)
![Discord](https://img.shields.io/badge/Discord%20Activity%20%2B%20WebSocket-5865F2?style=for-the-badge)
![License](https://img.shields.io/badge/License-Proprietary-ef4444?style=for-the-badge)

[**Explore Codebase**](https://github.com/htxbby313/WMP-Visualizer) &bull; [**Coleman &amp; Co Holdings**](https://colemanholdingsllc.com) &bull; [**GitHub Profile**](https://github.com/htxbby313)

</div>

---

## 🧭 About WMP Visualizer

**WMP Visualizer** (**PulseAmp**) brings the tactile look and kinetic energy of 90s and 2000s desktop media players — inspired by classic Windows Media Player, Winamp, and iTunes brushed metal — into a modern web app and installable Progressive Web App (PWA).

Every playback source feeds a C1-continuous, beat-reactive canvas stage paired with a 10-band Web Audio graphic equalizer and shared Discord Voice Channel room synchronization.

- **Authentic Retro Chassis Skins:** Switch between **Classic Blue** (`wmp-chrome`), **Brushed Silver** (`itunes-brushed`), **Dark Studio** (`winamp-graphite`), and **Warm Bronze** (`crt-amber`).
- **21 Real-Time Visualizer Engines:** Explore shaders and procedural renders across Classic, Space, Geometric, and Fluid collections with texture-bank blending, auto-cycling, and custom color palettes.
- **Universal Audio Input:** Search the Spotify directory, connect your Spotify account (playlists, remote controls, and Web Playback SDK), search Apple Music 30-second previews, resolve public links, play local audio files or built-in synth demos, or capture live browser-tab / microphone audio.
- **Zero-Friction Sync & Installability:** Works inside Discord Activities via `@discord/embedded-app-sdk`, syncs across shared WebSocket rooms, and installs offline-ready via `vite-plugin-pwa`.

---

## ⚡ Core Sections & Signature Features

### 1. Now Playing Stage &amp; 21 Retro Visualizers
Full-focus media deck featuring fluid quadratic Bezier waveform splines, MilkDrop/WMP-inspired plasma textures, fullscreen support, and skin-adaptive hardware bezels.

<div align="center">
  <img src="docs/screenshots/player-stage.png" alt="WMP Visualizer Now Playing Stage" width="100%" />
</div>

- **4 Visualizer Collections (21 Modes):**
  - **Classic:** Water (`ambience`), Starburst (`wmp-starburst`), Firestorm (`firestorm`), Aurora (`aurora`), Solar Eclipse (`eclipse`), Kaleidoscope (`kaleidoscope`), Pulse Rings (`battery`), Classic Bars (`bars-waves`), and Sound Wave (`scope`).
  - **Space:** Electric Nebula (`electric-nebula`), Planet Earth (`planet-earth`), Star Tunnel (`starfield-tunnel`), and Night Sky (`plenoptic`).
  - **Geometric &amp; Fluid:** Fractal Spiral (`fractal-spiral`), Optical Vortex (`optical-vortex`), Escher Cubes (`escher-cubes`), Mandala (`avs-fractal`), Liquid Chrome (`liquid-chrome`), Liquid Silk (`alchemy`), Color Swirl (`milkdrop-vortex`), and Lava Lamp (`geiss-plasma`).
- **Dynamic Color Control:** Choose from 7 curated palettes (**Auto**, **Blue**, **Green**, **Purple**, **Gold**, **Red**, **Pink**) or dial in any custom HEX hue.
- **4 Built-In Demo Synth Tracks:** Instant audio-reactive playback with *Late Night Drive* (136 BPM), *Midnight Rain* (92 BPM), *City Lights* (162 BPM), and *After Hours* (128 BPM).

---

### 2. Multi-Platform Hub &amp; Live Audio Capture
Connect music from any streaming tab, local audio library, or URL without leaving the deck.

<div align="center">
  <img src="docs/screenshots/platforms-hub.png" alt="WMP Visualizer Multi-Platform Audio Hub" width="100%" />
</div>

- **Live Browser Tab &amp; Mic Capture:** Route real-time audio directly from any playing browser tab or microphone input into the visualizer engine.
- **Spotify Search, Playlists &amp; Web Player:** Search the Spotify directory (`/api/spotify/search`), or sign in with Spotify PKCE OAuth to import your playlists, control playback, and stream full tracks via the Spotify Web Playback SDK.
- **Link Resolver &amp; Apple Music Previews:** Resolve song and playlist links (`/api/resolve-link`) across Spotify, Apple Music, SoundCloud, and YouTube / YouTube Music, or search Apple Music 30-second previews (`/api/catalog/search`).
- **Offline Local Playback:** Drag and load local MP3, WAV, FLAC, or M4A audio files directly in the browser with queue management.

---

### 3. 10-Band Graphic Equalizer &amp; Discord Activity Room Sync
Shape playback frequencies in real time with studio-style faders, or control shared listening sessions with friends inside Discord Voice Channels.

<div align="center">
  <img src="docs/screenshots/equalizer-rack.png" alt="WMP Visualizer 10-Band Graphic Equalizer" width="100%" />
</div>

- **10-Band Graphic Equalizer + Preamp:** Fine-tune `60Hz`, `170Hz`, `310Hz`, `600Hz`, `1K`, `3K`, `6K`, `12K`, `14K`, and `16K` sliders with bypass toggling and 7 instant presets (**Flat**, **Club**, **Techno**, **Rock**, **Full Bass**, **Vocal**, **Soft**).
- **Discord Embedded Activity &amp; Slash Commands:** Runs natively inside Discord Voice Channels (`@discord/embedded-app-sdk` with `/.proxy` routing support) alongside verified Discord interactions (`/api/discord/interactions`) and slash command registration (`/api/discord/register-commands`).
- **`V!` Command Console &amp; WebSocket Rooms:** Synchronize queue, visualizer mode, and colors across listeners with room codes and `V!` text commands (`V!P`, `V!Next`, `V!Prev`, `V!Pause`, `V!Resume`, `V!Queue`, `V!Clear`, `V!Style`, `V!Color`).

---

## 🔒 Proprietary Ownership & Intellectual Property

> **Notice:** This software is the proprietary creation of **Tay Coleman** under **Coleman &amp; Co Holdings LLC**. All source code, visualizer presets, audio engine wiring, UI assets, and architecture contained in this repository are protected under applicable copyright and intellectual property laws. Unauthorized reproduction, redistribution, or commercial white-labeling is strictly prohibited without prior written consent.

---

## 🛠️ Platform Architecture & Quick Start

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react` |
| **Audio &amp; Rendering** | HTML5 Canvas 2D Bezier/Shader-style engine, Web Audio API (`AnalyserNode` + 10-band EQ), built-in synth generator |
| **Backend &amp; Real-Time** | Express (`server.ts`), WebSockets (`ws`), server-side link resolver &amp; audio proxy |
| **Integrations &amp; PWA** | `@discord/embedded-app-sdk`, Spotify PKCE OAuth &amp; Web Playback SDK, `vite-plugin-pwa`, `@oddbird/popover-polyfill` |

### Local Development Setup

```bash
# 1. Clone the repository
git clone https://github.com/htxbby313/WMP-Visualizer.git
cd WMP-Visualizer

# 2. Install dependencies
npm install --legacy-peer-deps

# 3. Configure environment variables
cp .env.example .env
# Populate optional keys in .env:
#   APP_URL
#   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET
#   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN

# 4. Run development server (Express + Vite + WebSockets)
npm run dev
```

### Spotify &amp; Discord Endpoint Paths

When configuring Spotify or Discord developer dashboards against your hosted `APP_URL`:

- **Spotify Redirect URI:** `<APP_URL>/auth/spotify/callback` (local dev defaults to `http://127.0.0.1:3000/auth/spotify/callback`, since Spotify OAuth requires explicit `127.0.0.1` loopback rather than `localhost`; optional `SPOTIFY_REDIRECT_URI` override)
- **Discord Interactions Endpoint:** `<APP_URL>/api/discord/interactions` (slash commands can be registered via `POST /api/discord/register-commands`)
- **Discord OAuth2 Redirect:** `<APP_URL>/auth/discord/callback`
- **Legal URLs:** `<APP_URL>/terms` and `<APP_URL>/privacy`

### Production Build &amp; Type Check

```bash
# Type-check TypeScript
npm run lint

# Build production client & PWA service worker
npm run build

# Start production Express server
npm start
```

---

## 🌐 Quick Links & Resources

- **GitHub Repository:** [github.com/htxbby313/WMP-Visualizer](https://github.com/htxbby313/WMP-Visualizer)
- **Built-in Legal Routes:** `/terms` (Terms of Service) &amp; `/privacy` (Privacy Policy)
- **Parent Holding Company:** [colemanholdingsllc.com](https://colemanholdingsllc.com)

---

## 🏢 Business & Contact Details

- **Product:** WMP Visualizer (PulseAmp)
- **Founder / Owner:** Tay Coleman
- **Entity:** Coleman &amp; Co Holdings LLC
- **Email:** [tay.pickett@icloud.com](mailto:tay.pickett@icloud.com)
- **GitHub:** [@htxbby313](https://github.com/htxbby313)

<div align="center">

<sub>&copy; 2026 Coleman &amp; Co Holdings LLC. All rights reserved.</sub>

</div>
