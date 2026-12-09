<p align="center">
  <img src="public/apple-touch-icon.png" width="88" alt="Spårat">
</p>

<h1 align="center">Spårat</h1>

<p align="center">
  <b>Sweden's trains, simulated live. Little 3d trains included.</b>
</p>

<p align="center">
  <a href="https://xn--sprat-nra.app"><img src="https://img.shields.io/badge/open%20the%20map-sp%C3%A5rat.app-5c64e6?style=for-the-badge" alt="Open the map at spårat.app"></a>
  <img src="https://img.shields.io/badge/android-coming%20soon-3ddc84?style=for-the-badge&logo=android&logoColor=white" alt="Android app coming soon">
  <img src="https://img.shields.io/badge/status-beta-f7c35a?style=for-the-badge" alt="Beta">
  <br>
  <img src="https://img.shields.io/badge/coded%20by-Claude%20Code-d97757?logo=claude&logoColor=white" alt="Coded by Claude Code">
  <img src="https://img.shields.io/badge/three.js-0.186-2f3546?logo=threedotjs" alt="three.js">
  <img src="https://img.shields.io/badge/MapLibre%20GL-6.16-2f3546?logo=maplibre" alt="MapLibre GL">
  <img src="https://img.shields.io/badge/Vite-8-2f3546?logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/data-Trafikverket%20(CC0)-2f3546" alt="Data: Trafikverket, CC0">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-2f3546" alt="AGPL-3.0"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#run-it-yourself">Run it yourself</a>
</p>

![Live trains around Stockholm C](.github/readme/cover.png)

A live map of Sweden's trains, built on Trafikverket's open data. Trains only report their position now and then, so Spårat simulates each one in between: it rolls along the real tracks instead of hopping from dot to dot.

## Features

- **Smooth movement**: every train simulated along the real tracks, by its timetable. [How ↓](#how-it-works)
- **3D trains** in their company's colours, labelled with number and lateness: ![on time](https://img.shields.io/badge/2764-on%20time-4fd394) ![3 to 5 min late](https://img.shields.io/badge/2265-%2B3%E2%80%935%20min-f7c35a) ![6 min or more late](https://img.shields.io/badge/674-%2B6%20min%20or%20more-ff7b72)
- **Statistics** for all of Sweden, and for each company.
- **Rewind** yesterday and today at up to 600×.
- **Disruptions**, listed and drawn on the map.
- **Every train and station a tap away**: route, lateness, departures. Follow, share, save, search, filter.
- **Browser and Android**, one layout for phone and computer, light or dark, Swedish or English.

## Screenshots

<p align="center">
  <img src=".github/readme/rewind.gif" alt="Rewind: Stockholm's morning rush at 600×">
  <br>
  <sub><b>Rewind</b>: Stockholm's morning rush at 600×</sub>
</p>

### On a computer

<table>
  <tr>
    <td align="center" width="50%"><img src=".github/readme/pc-card.png" alt="A train's card on a computer"><br><sub><b>A train's card</b>, following SL Pendeltåg 2575</sub></td>
    <td align="center" width="50%"><img src=".github/readme/pc-disruption.png" alt="A disruption on a computer"><br><sub><b>A disruption</b>, its stretch drawn on the map</sub></td>
  </tr>
</table>

### On a phone

<table>
  <tr>
    <td align="center" width="33%"><img src=".github/readme/sweden.png" alt="All of Sweden on a phone"><br><sub><b>All of Sweden</b>, by lateness</sub></td>
    <td align="center" width="33%"><img src=".github/readme/card.png" alt="A train's card on a phone"><br><sub><b>A train's card</b></sub></td>
    <td align="center" width="33%"><img src=".github/readme/stats.png" alt="Statistics on a phone"><br><sub><b>Statistics</b></sub></td>
  </tr>
</table>

## How it works

### The simulation

| The data gives | Spårat makes of it |
|---|---|
| A position, now and then | A train on the real tracks, to within half a metre |
| A timetable | The way through every junction, and the stops ahead |
| Minutes of silence | A train that keeps going at timetable pace and waits at stops not yet confirmed |
| A fresh report | A smooth catch-up |

The map runs half a minute behind real time, so every train glides instead of jumps. Every change is replayed against recorded traffic:

| Measured | Result |
|---|---|
| Distance from the real train | ![within 6–9 s, 90 % of the time](https://img.shields.io/badge/within%206%E2%80%939%20s-90%20%25%20of%20the%20time-4fd394) |
| Moving trains shown standing | ![under 1 %](https://img.shields.io/badge/under%201%20%25-of%20the%20time-4678ff) |
| Recordings | ![15](https://img.shields.io/badge/15-rush%20hours%20and%20nights-9260f5) |

### From Trafikverket to your screen

<p align="center">
  <b>Trafikverket</b> → <b>fetcher</b> → <b>Cloudflare R2</b> → <b>your browser</b>
</p>

- **One fetcher** ([`fetcher/`](fetcher)) reads Trafikverket's live stream and writes a small file every 5 s.
- **Static files only**: no API key in the page, no server per visitor, Cloudflare's free plan. Cost guards and a monitor keep watch.
- **Stack**: plain JavaScript, Vite, MapLibre GL JS, three.js, Sweden's own map tiles (cut from OpenFreeMap) and Capacitor.

### How it's built

Coded by Claude Code, working from internal docs it keeps up to date:

- **A rulebook**, read every session
- **The plan and its decisions**, each with its reason
- **A to-do list** of everything open
- **Notes** on the data and the code
- **Reviews**, and why suggestions were turned down

## Run it yourself

Needs Node and a free key from [Trafikverket](https://data.trafikverket.se).

```sh
npm install
cp .env.example .env        # put your key after VITE_TRV_KEY=
node tools/rail-trv.mjs     # the tracks, once
node tools/rail-net.mjs     # the network the map runs on, once
npm run dev
```

The key gets built into `dist/`, so never put it on a public server.

## Credits and licence

- Train data: [Trafikverket](https://data.trafikverket.se) (CC0). Map: © OpenStreetMap contributors, OpenFreeMap, OpenMapTiles. The rest is in [NOTICE](NOTICE).
- Not affiliated with Trafikverket or any train company.
- [AGPL-3.0](LICENSE).

<p align="center">
  <a href="https://ko-fi.com/X1C729ZIK7"><img src="https://img.shields.io/badge/Enjoying%20the%20map%3F-Buy%20me%20a%20coffee-5c64e6?style=for-the-badge&logo=kofi&logoColor=white" alt="Buy me a coffee on Ko-fi"></a>
</p>
