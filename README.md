<p align="center">
  <img src="public/apple-touch-icon.png" width="88" alt="Spårat">
</p>

<h1 align="center">Spårat</h1>

<p align="center">
  <b>Every train in Sweden, gliding along the real tracks.</b>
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

Spårat is a live map of Sweden's trains, built on Trafikverket's open data. That data is lumpy: a train reports its position now and then, sometimes minutes apart. Spårat simulates every train between those reports, so instead of dots hopping across a map, you watch trains roll along the real tracks, ease into stations and pick up speed again.

## Features

- **Smooth, simulated movement**: every train runs on Trafikverket's own track network, follows its timetable through each junction, and waits at stops it hasn't been seen leaving. [How it works ↓](#how-it-works)
- **Rewind**: drag back through yesterday and today and replay the whole country at up to 600×, each train leaving a trail in the colour of its lateness.
- **3D trains** in their company's colours, at toy size or real size, labelled with their number and lateness: ![on time](https://img.shields.io/badge/2764-on%20time-4fd394) ![3 to 5 min late](https://img.shields.io/badge/2265-%2B3%E2%80%935%20min-f7c35a) ![6 min or more late](https://img.shields.io/badge/674-%2B6%20min%20or%20more-ff7b72)
- **The train card**: speed on a speedometer, stops and platforms, lateness along the way, Trafikverket's own notes, and "Why are we standing?", one honest sentence from the data when a train has stopped.
- **Follow a train** with the camera, or **share it** as a link that opens Spårat right on it.
- **Station boards** with departures and arrivals. Press and hold a station for its next three departures.
- **Statistics** for all of Sweden: a heat map, punctuality, cancellations, the fastest train right now and the busiest stations, with a page for each company.
- **Search, Saved and filters**: find any train, station or company, star your regular trains and trips, and show only the companies or kinds of train you care about.
- **Disruptions** from Trafikverket, in one list and on the map.
- **Trains across the border** to and from Oslo and Copenhagen.
- **The sun's line**: night shades its way across Sweden as the day turns.
- **On any screen**: in the browser or as an Android app. On a phone the cards slide up from the bottom; on a computer they sit beside the map, with keyboard and mouse.
- **Your way**: light, dark or automatic, your own accent colour, Swedish or English.

## Screenshots

<p align="center">
  <img src=".github/readme/rewind.gif" alt="Rewind: Stockholm's morning rush at 600×">
  <br>
  <sub><b>Rewind</b>: Stockholm's morning rush, 06:54 to 09:04, at 600×</sub>
</p>

<table>
  <tr>
    <td align="center" width="33%"><img src=".github/readme/sweden.png" alt="All of Sweden"><br><sub><b>All of Sweden</b>, coloured by lateness</sub></td>
    <td align="center" width="33%"><img src=".github/readme/card.png" alt="A train's card"><br><sub><b>A train's card</b>, following SJ 189</sub></td>
    <td align="center" width="33%"><img src=".github/readme/stats.png" alt="Statistics"><br><sub><b>Statistics</b> for the whole country</sub></td>
  </tr>
</table>

## How it works

### The simulation

| The data gives | Spårat makes of it |
|---|---|
| A position, now and then | A train on Trafikverket's own track network, simplified to within half a metre |
| A timetable | The right way at every junction, and the stops ahead |
| Minutes of silence | A train that keeps going at its timetable's pace, and waits at any stop it hasn't been seen leaving |
| A fresh report | A smooth catch-up, with no jumps |

The map is drawn half a minute behind real time. That half minute is what lets every train glide instead of jump.

Every change to the movement is replayed against recordings of real traffic and measured:

| Measured | Result |
|---|---|
| Where the drawn train is, 90 % of the time | ![within 6 s](https://img.shields.io/badge/within%206%20s%20of%20travel%20of%20the%20real%20one-4fd394) |
| Moving trains shown standing still | ![under 1 %](https://img.shields.io/badge/under%201%20%25%20of%20the%20time-4fd394) |
| Recordings it's held to | ![15](https://img.shields.io/badge/15%2C%20rush%20hours%20and%20nights%20included-5c64e6) |

### From Trafikverket to your screen

```
Trafikverket ──live stream──▶ fetcher ──a small file every 5 s──▶ Cloudflare R2 ──▶ every visitor
```

- **One fetcher for everyone.** A single Node process ([`fetcher/`](fetcher)) holds Trafikverket's live stream open and writes a small file every five seconds, plus the history that Rewind plays back.
- **Static all the way.** Visitors only read plain files, so the page carries no API key and no server works per visitor. It all runs on Cloudflare's free plan, with cost guards and a monitor ([`guard/`](guard), [`monitor/`](monitor)) that send a mail the moment anything runs wild.
- **The stack:** plain JavaScript and Vite. MapLibre GL JS draws the map and three.js the trains, in the same view. The map is Sweden cut out of OpenFreeMap as PMTiles, and Capacitor packs it all into the Android app.

### How it's built

Spårat is coded by Claude Code. What keeps it solid is how the work is set up:

- **A rulebook** Claude reads at the start of every session. It has hard rules on testing, branching, data formats and when to build at all, and each rule records why it exists and the day it was learned.
- **One branch per change, one check before `main`.** The check works out from imports and data which of its 60+ test tools a change can touch, and runs just those.
- **Filmed frame by frame.** Every animation is filmed at phone and desktop size, and each frame is looked at before it ships.
- **Replayed against reality.** Any change to how trains move is measured on the recorded traffic and held to its baseline numbers.
- **Reviewed from outside.** Independent code reviews, and every suggestion that was turned down is logged with the reason.
- **Old apps keep working.** The data files only ever gain fields, and a check holds them to that.

## Run it yourself

You'll need Node and a free key from Trafikverket ([data.trafikverket.se](https://data.trafikverket.se): Kom igång → Registrera → Skapa nyckel).

```sh
npm install
cp .env.example .env        # put your key after VITE_TRV_KEY=
node tools/rail-trv.mjs     # Trafikverket's tracks, once
node tools/rail-net.mjs     # the network the map runs on, once
npm run dev
```

The dev page talks to Trafikverket directly with your key, and Vite builds that key into everything it makes, so keep `dist/` off public servers. The public setup goes through the fetcher instead.

## Credits and licence

- Train positions, timetables and stations: [Trafikverket's open data](https://data.trafikverket.se) (CC0).
- Map: © OpenStreetMap contributors, OpenFreeMap and OpenMapTiles. Fonts, styles and libraries are all listed in [NOTICE](NOTICE).
- Spårat is an independent project, not affiliated with Trafikverket or any train company.
- [AGPL-3.0](LICENSE): run a changed version for others, and share its source with them.

<p align="center">
  <a href="https://ko-fi.com/X1C729ZIK7"><img src="https://img.shields.io/badge/Enjoying%20the%20map%3F-Buy%20me%20a%20coffee-5c64e6?style=for-the-badge&logo=kofi&logoColor=white" alt="Buy me a coffee on Ko-fi"></a>
</p>
