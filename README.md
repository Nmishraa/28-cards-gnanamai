# 🃏 28 Cards-Gnanamai

**Play Live Online:** [https://28count.gnanamai.com](https://28count.gnanamai.com)

![28 Cards-Gnanamai Preview](preview.png)

A real-time multiplayer & AI web implementation of the classic South Asian **28 Card Game** (32-card trick-taking partnership game), built with **TypeScript, Vite, Node.js, Express, and WebSockets**.

---

## ✨ Features

- **Authentic 28 Card Game Rules:** 32-card deck (`J=3, 9=2, A=1, 10=1` — 28 total points), 2v2 partnerships (South+North vs. East+West), two-phase deal (`4 + 4` cards), **16–28 bidding**, concealed trump selection & reveal rules, and match scoring to `+6` game points.
- **Private 4-Player Multiplayer Rooms:**
  - Real-time **Host Join-Approval Queue** (`Accept` / `Decline` / `Room Full` status tracking, strict 4-player max capacity).
  - **Presence & Heartbeat Monitoring:** Automatic departure detection, **20-second disconnect grace period** for seamless reconnection without duplicate seats, **automatic host transfer**, and 60-second empty-room cleanup.
  - Instant WhatsApp & invite-link sharing (`/?room=<CODE>`).
- **Smart AI Bots (Easy / Medium / Hard):** Play solo or fill open multiplayer seats with strategic bidding, trump-selection, and trick-taking AI.
- **Beginner & Experienced Player Modes:**
  - **Beginner Mode:** Interactive tutorial, playing hints, and visible card point badges.
  - **Experienced Mode:** Clean, uncluttered card faces without hints or point badges.
- **Mobile & Desktop Ready:** Responsive casino table layout, smooth dealing/discard animations, sound effects, and Capacitor Android support.

---

## 🚀 Quick Start (Run Locally)

### Prerequisites
- Node.js 20+ and npm

### Install & Run Development Mode
```bash
npm install
npm run dev
```
- **Client (Vite):** `http://localhost:5173`
- **Server (Express + WebSocket):** `http://localhost:3002`

### Run Automated Tests
```bash
npm test
```
Runs the 59-test Vitest suite covering deck integrity, bidding validation (`16–28`), trick/trump resolution, AI decisions, room capacity & host approval, reconnect grace periods, and security sanitization.

### Production Build & Start
```bash
npm run build
npm start
```

---

## 📁 Project Structure

```text
twenty-eight-game/
├── shared/          # Shared TypeScript types, card constants, & 28 game rules
├── server/          # Express HTTP API, WebSocket server, GameEngine, RoomManager, BotAI
├── client/          # Vite frontend, TableView, StartScreen, Modals, SoundEffects, & SEO pages
└── test/            # 59 Vitest unit & integration tests
```

---

## 🔗 Live Links

- **Play Online:** [https://28count.gnanamai.com](https://28count.gnanamai.com)
- **Official Rules:** [https://28count.gnanamai.com/rules](https://28count.gnanamai.com/rules)
- **How to Play:** [https://28count.gnanamai.com/how-to-play](https://28count.gnanamai.com/how-to-play)
- **Strategy Guide:** [https://28count.gnanamai.com/strategy](https://28count.gnanamai.com/strategy)
- **About:** [https://28count.gnanamai.com/about](https://28count.gnanamai.com/about)

---

## 👤 Credits

Created by **Neha** • **Gnanam AI**
