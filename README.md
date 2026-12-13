# 📨 Carrier

[![Test](https://github.com/saibighnesh/Carrier/actions/workflows/test.yml/badge.svg)](https://github.com/saibighnesh/Carrier/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![dependencies: none](https://img.shields.io/badge/dependencies-none-blue.svg)](package.json)

> Send a picture through a text-only chat.

Carrier compresses an image, encodes it as plain text, and lets you paste it into any messenger — even one that blocks photos entirely (like in-flight Wi-Fi chat). The recipient pastes it back and the image reappears. Optionally encrypt it with a password.

**Everything runs in your browser. No servers. No uploads. No tracking.**  
Save the single `index.html` file and it works offline — on a plane, on a train, anywhere.

**Get it:** [download `index.html`](https://raw.githubusercontent.com/saibighnesh/Carrier/main/index.html) (right-click → *Save As*), or clone the repo. That one file *is* the whole app.

---

## Contents

- [Demo](#demo)
- [Features](#features)
- [How to Use](#how-to-use)
  - [Keyboard Shortcuts](#keyboard-shortcuts)
- [How It Works](#how-it-works)
  - [Encryption](#encryption-optional)
  - [Compact encoding](#compact-encoding--the-character-problem)
  - [Loss recovery](#loss-recovery)
  - [How much redundancy? (Auto)](#how-much-redundancy-auto)
  - [Payload format](#payload-format)
- [Tech Stack](#tech-stack)
  - [Browser support](#browser-support)
- [Security Notes](#security-notes)
  - [Browser Privacy and Storage Isolation](#browser-privacy-and-storage-isolation)
  - [Content Security & Defense in Depth](#content-security--defense-in-depth)
- [Security Policy](SECURITY.md)
- [Development](#development)
  - [Accessibility & Interaction Standards](#accessibility--interaction-standards)
- [Reporting Issues](#reporting-issues)
- [Contributing](#contributing)
- [License](#license)

---

## Demo

| Step | What happens |
|------|-------------|
| Drop an image | Carrier compresses it to fit a chat message |
| Lock it *(optional)* | Set a password to encrypt before sending |
| Copy the text | Paste it into any messenger as plain text |
| Recipient pastes | Carrier reassembles and decodes it back into the image |

---

## Features

- **Single file** — one self-contained `index.html`, zero runtime dependencies, nothing to install to run it (just open it). The footer shows which version you're running, and a saved `.txt` stamps its own — the fact that settles "which one of us is out of date" in one glance instead of a guess
- **Compact encoding** — optionally packs 14 bits into each character (drawn from a CJK symbol alphabet) instead of Base64's 6 (2.33× denser), cutting the message count to 43% on apps that count characters. Off by default; both sides need a Carrier that understands it
- **Smart compression** — auto-resizes and re-encodes (WebP → JPEG fallback) to hit a target size, starting from sensible defaults (quality 70, 768px max dimension) you can override
- **Auto-fit** — one click finds the best quality/dimension combo to land in a single message
- **Multi-part chunking** — if the image is still too big, splits into numbered parts (`PXT/id/1/3`, `2/3`, `3/3`) that reassemble in any order. A Compact send tags its parts `PXD/` instead of `PXT/`; the layout is otherwise identical
- **Send-tracking** — a multi-part send marks off each part as it goes out (copied, or saved into a `.txt`). **Copy next message** hands you the one you haven't sent yet, **Copy remaining** dumps everything still outstanding in one paste, and progress shows in the tab title so you can check it from the chat app. If a setting changes mid-send, Carrier says so — the earlier parts belong to a different version and the recipient can't combine the two
- **AES-256-GCM encryption** — optional password lock using browser-native Web Crypto (PBKDF2, 250k iterations); passphrases cap at 128 characters, fixed so a newer sender and older receiver derive the same key
- **Damage detection** — unlocked messages carry a CRC-32, so a part mangled in transit is reported as damaged instead of showing up as a broken image (encrypted messages get this from GCM's authentication tag)
- **Loss recovery (Reed-Solomon)** — optionally add parity parts so the recipient can *rebuild* parts that never arrived, instead of asking you to resend them. Works under both Base64 and Compact, over a field sized to match each. Off by default. **Auto** computes how much redundancy you actually need from the loss rate this device has measured; Light and Strong are fixed ~10% / ~25%
- **Fully offline** — no network calls at all; save the single `index.html` once and it runs with no internet thereafter, on a plane or anywhere else
- **Reassembly progress** — the receive side counts parts as they land (`3/7 parts` in the tab title), names exactly what's missing, and **Copy what's missing** writes the sender a ready-to-send list
- **Accessible** — a skip-to-main-content link for keyboard users, keyboard navigable throughout, controls named by their visible labels, one coherent live-region announcement for the compression stats rather than three overlapping ones, and `Esc` to start over or clear from anywhere in the panel
- **Light & dark themes** — a header toggle switches between them. With no explicit choice Carrier follows your operating system's preference (defaulting to dark); once you pick one it's remembered and overrides the OS, and every other open Carrier tab switches with it. The theme is set before first paint so there's no flash, and the browser's `theme-color` follows the active theme. Every colour in both palettes is checked against WCAG AA contrast by an automated test, so a future retune can't silently drop a control below it
- **Degrades honestly** — where the browser blocks a capability (clipboard, pop-ups, Web Crypto on a non-secure page) Carrier names it and points at the way through, instead of failing mutely or blaming the image

---

## How to Use

### Send
1. Open `index.html` in any modern browser
2. Drop, click to choose, or paste (`Ctrl`/`Cmd`+`V`) an image (JPG, PNG, WebP, GIF, AVIF — BMP, HEIC and HEIF also work if your browser can decode them). One image per send — drop several and Carrier uses the first and tells you which
3. Adjust **Quality** and **Max size**, select your chat app (or pick **Custom…** to set any limit from 20 to 200,000 characters), or click **⚡ Auto-fit to 1 message**. If the pipe is unreliable, set **Recovery** so the recipient can rebuild lost parts
4. Optionally set a password under **Lock it** — send it through a *different* channel than the Carrier text (see [Security Notes](#security-notes)), otherwise the lock adds nothing
5. Copy the text and paste into your chat — if it split into parts, **Copy next message** walks you through them one at a time and marks off what you've already sent (`Ctrl/Cmd+Enter` does the same from the keyboard), and the tab title tracks how many you've sent so you can check it from the chat app
6. Or click **Save as .txt** to download every part as one self-documenting text file — send it as an attachment where that's allowed, or keep it as a backup. Its name tells you what's inside without opening it: the image's own name (in any language), the chat app, `-compact` for Compact encoding, the part count and the date — e.g. `holiday-carrier-whatsapp-3msg-20261210.txt`

### Receive
1. Switch to the **← Receive** tab
2. Paste the Carrier message(s) — any order, all parts in one box — or click **Load .txt file** (or drag a saved `.txt` onto the box) to pull in a backup the sender attached; the tab title counts parts as they land (`3/7 parts`) so you can watch it fill from the chat app
3. Enter the password if it was locked — Carrier puts the caret there for you when a locked message completes
4. Click **Reveal image** → **Download received image** (saved as a timestamped file), or **Receive another** to go straight into the next one

If some parts never arrived and there's no recovery to rebuild them, **Copy what's missing** writes a short, ready-to-send list naming exactly the parts you still need — paste it back to the sender.

A leftover part from an earlier image won't block a fresh paste: **Reveal** uses the most complete set in the box, so you can paste a new message group over the old one without clearing first.

### Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Ctrl` / `Cmd` + `V` | Paste an image to send (with the drop zone focused) |
| `Ctrl` / `Cmd` + `Enter` | **Send:** copy the next message · **Receive:** reveal the image |
| `Esc` | **Send:** start over · **Receive:** clear the inbox |
| `←` / `→` | Switch between the **Send** and **Receive** tabs (with a tab button focused) |
| `Enter` / `Space` | Open the file picker (drop zone focused), or open the focused preview / received image full size in a new tab |

---

## How It Works

The core challenge: every messaging app caps a single message — anywhere from WhatsApp's ~60,000 characters down to SMS's 160 (see [Security Notes](#security-notes) for the per-app figures) — and raw image bytes converted to text are too large to fit. Carrier solves this with three stacked techniques:

```
Image file
    │
    ▼  1. COMPRESS
    │  Canvas resize + WebP/JPEG re-encode until it fits target bytes
    │
    ▼  2. ENCODE
    │  Binary → Base64 (default, safe to paste anywhere), or Compact (14 bits/char) when enabled
    │
    ▼  3. CHUNK  (if still > 1 message)
       Split into PXT/<id>/<n>/<total>/<data> parts  (PXD/ for Compact)
       (+ optional Reed-Solomon parity parts for loss recovery)
```

### Encryption (optional)
When a password is set:
- Salt (16 bytes) + IV (12 bytes) generated randomly per send, and sent inside the payload so the recipient needs only the password
- Key derived via **PBKDF2** (SHA-256, 250,000 iterations)
- Payload encrypted with **AES-256-GCM** (authenticated — wrong password fails loudly)

### Compact encoding — the character problem

Every chat limit is counted in **characters**, and Base64 spends a character on 6 bits. That's a 33% tax on every image, paid in the one currency Carrier is short of.

Density is `log₂(N)` bits per character, so the only lever is the alphabet size *N*. Every ASCII scheme is stuck near the bottom:

| scheme | symbols | bits/char | vs Base64 |
|---|---|---|---|
| Base64 | 64 | 6.000 | — |
| Ascii85 | 85 | 6.409 | +6.8% |
| basE91 | 91 | 6.508 | +8.5% |
| all printable ASCII | 95 | 6.570 | +9.5% |
| Compact v1 (2¹² CJK) | 4096 | 12.000 | +100% |
| **Compact v2 (2¹⁴ CJK)** | **16384** | **14.000** | **+133%** |
| theoretical ceiling (base-20992) | 20992 | 14.358 | +139% |

None of the ASCII options change a message count — and the byte side is closed too: deflate and brotli on WebP-entropy bytes both return ≥100% of the input, so compressing the compressed image is provably empty. Character density is the only open axis.

The audited-safe CJK block holds 20,992 single-code-unit symbols, so the true ceiling is base-20992 radix conversion at 14.358 bits/char. But a non-power-of-two base needs big-integer division across the whole payload — O(n²) naive, O(n log² n) divide-and-conquer, all of it resident. **2¹⁴ = 16,384 symbols reaches 97.5% of that ceiling and stays a streaming bit rotation: O(n) time, O(1) auxiliary space**, every intermediate inside a 32-bit integer. The last 2.49% is not worth a complexity class. Measured: 1 MB round-trips in 20 ms.

The cycle arithmetic: `lcm(14,8) = 56` bits, so 7 bytes ↔ 4 characters exactly, and

```
chars(n) = 1 + ⌈4n/7⌉

Base64    :  7 bytes → 9.33 characters
Compact v2:  7 bytes → 4 characters      (43% — 2.33× denser)
```

The `⌈·⌉` hides a real ambiguity: for `n = 7k+r` the payload occupies `4k + [0,1,2,2,3,3,4][r]` characters — r=2,3 collide and r=4,5 collide — so the character count alone cannot recover `n`. One leading symbol carries `n mod 7`, at offsets disjoint from v1's, so **the first character of any payload states its own version** and decode dispatch is a fact read off the text, never a guess. v1 decoding is kept forever; saved files stay readable.

The symbols are CJK Unified Ideographs `U+4E00..U+8DFF`, chosen for what that block **cannot** do: no case, no combining marks, no canonical or compatibility decomposition (so normalisation can neither rewrite a symbol nor merge two), no whitespace, no markdown-active punctuation, one UTF-16 code unit each, and disjoint from Base64 so the two encodings can never be confused. All of those are asserted in the test suite, not assumed.

A leading symbol carries `byteLength mod 3` — the one fact the character count can't supply, since a 2-byte and a 3-byte tail occupy the same number of characters.

**The cost, plainly.** A CJK character is 3 UTF-8 bytes against Base64's 1. Where a limit is counted in characters this halves the message count; where it's counted in **bytes** it is 1.5× *worse*. And any non-Latin character drops SMS from GSM-7 (160 per segment) to UCS-2 (70) — so Compact makes SMS worse, and Carrier says so when you pick that combination.

**Compatibility.** Compact sends use a `PXD/` prefix (v1 used `PXC/`, still decoded). A Carrier that predates this matches only `[A-Za-z0-9+/=]` and so finds *no* chunks at all — a clean "no Carrier message found" rather than a corrupt image. Both sides need a build that understands it.

**Recovery works under Compact too**, over a second field sized to match — see below.

### Loss recovery

A lost part normally costs a round trip: the recipient works out what's missing, tells you, and you resend. Over a lossy pipe that round trip is the slowest part of the job.

Turning **Recovery** on adds parity parts computed with a Reed–Solomon erasure code. If some parts go missing, the recipient rebuilds them locally — no reply needed.

```
Recovery: Strong          24 data parts + 6 parity parts
Parts 2, 6, 13, 21 lost in transit
      │
      ▼
Receiver has 20 of 24 data parts + 6 parity
      │
      ▼  solve the erasure code
"Rebuilt 4 missing parts from the recovery data — no need to ask for a resend"  →  image, byte-for-byte
```

The code works over **GF(2⁶)** rather than the usual GF(2⁸), and that choice is the whole trick: 64 field elements map exactly onto the 64 Base64 characters, so a parity symbol *is* a Base64 character. Parity parts ride in the ordinary chunk format at ordinary chunk size. GF(2⁸) would have forced parity back through Base64 at +33%.

Coding uses a Cauchy matrix, every square submatrix of which is invertible — so **any** k surviving parts decode, not some privileged subset. It runs per block of 32 parts, because loss is bursty and a local code keeps recovery bounded.

**Under Compact, the same trick runs over GF(2¹⁴).** A Compact character carries 14 bits, not 6, so a parity symbol built for the Base64 field can't ride a dense character — the two fields are different sizes, not just different encodings of the same one. GF(2¹⁴) was initially skipped ("a real change, not a tweak") and left as a stated limitation; it's now built, over a **verified** primitive polynomial (`0x4443` — searched and checked for full closure across all 16,383 non-zero elements, plus 500k+ sampled round-trip and distributivity checks, since a wrong polynomial would decode garbage only on the specific loss patterns that hit the gap). The Cauchy construction, the Gauss-Jordan solve, and the "refuse rather than guess" posture are shared between both fields through one small factory rather than duplicated — two independent copies of erasure-coding logic is exactly the shape of bug that has silently broken settings in this app before (a control that appears to work while quietly doing nothing).

One consequence worth knowing: the parity header's block index is one character wide either way, but a dense character addresses 16,384 blocks against Base64's 64 — so the planner uses a different addressable-block ceiling per codec, and a large Compact send stays fully protected well past the point a same-sized Base64 send would start leaving blocks bare.

### How much redundancy? (Auto)

"Light or Strong?" has a real answer, so **Auto** computes it instead of asking you to guess.

A send of *n* data parts plus *k* parity survives when at most *k* of the *n+k* parts are lost. If the loss rate *p* were known, that's a binomial tail. It isn't known — it's estimated from a handful of past sends — and treating a noisy estimate as exact systematically under-provisions. So *p* carries a **Beta posterior**, and reliability is the **posterior predictive**, integrating over everything *p* might be. That has a closed form:

```
P(lose i of m parts)  =  C(m,i) · B(a+i, b+m−i) / B(a,b)         (Beta-Binomial)

P(survive)            =  Σ P(lose i)  for i = 0..k
```

With little evidence the posterior is wide, the predictive has fatter tails, and Auto asks for more parity on its own — the correct response to uncertainty rather than a safety factor bolted on afterwards. Everything runs in log space through a Lanczos log-gamma, so binomial coefficients that would overflow a double are routine.

Coding is per block and **every** block must survive, so a *B*-block send requires each block at `target^(1/B)`. Asking each block for the whole-image target would silently under-provision long sends — exactly where loss hurts most.

Carrier learns the rate from what actually arrives: each successful reveal records how many parts had to be rebuilt out of how many were sent, updating the posterior conjugately. Only sends that carried recovery count — without parity you'd chase missing parts by hand and reveal at zero, teaching the model that the pipe never loses anything.

The panel shows its reasoning, and the numbers reconcile:

> Auto chose 5 recovery parts per block (+5 messages): about 99.6% chance this arrives complete, at an estimated 6.6% loss rate (4 of 26 parts lost so far).

Fixed levels get the same honest figure, and are told when Auto would do better.

**Cost.** Each parity part is one more message, and every part gets 6 characters shorter to carry the parity header — so Strong on a 24-part send is 30 messages instead of 23. That's why it's off by default: turn it on when the pipe is unreliable, leave it off when it isn't.

**Compatibility.** Parity parts are ordinary chunks whose index runs past `<total>`, and Carrier has always discarded indices outside `[1, total]`. A build that predates this ignores them completely and sees exactly the send it understands.

### Payload format
```
Magic "PXT1" (4 bytes) | flags (1 byte) | body
```

`flags` is a bitfield — bit 0 (`1`) marks an encrypted payload, bit 1 (`2`) marks an appended CRC-32:

| `flags` | Body |
|---|---|
| `0` | `mimeLen(1) │ mime │ imageBytes` — written by Carrier builds predating the checksum |
| `1` | `salt(16) │ iv(12) │ AES-256-GCM ciphertext` |
| `2` | `mimeLen(1) │ mime │ imageBytes │ CRC-32(4, big-endian)` |

The CRC-32 is **appended**, not prepended, so an older Carrier build reads `flags & 1 == 0`, parses the mime exactly as before, and hands the decoder four extra trailing bytes — which WebP (RIFF is length-delimited) and JPEG (data ends at the EOI marker) both ignore. Messages stay readable in both directions across versions.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Encryption | [Web Crypto API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API) — AES-256-GCM, PBKDF2 |
| Compression | `<canvas>` — resize + WebP/JPEG encode, with a binary search over dimension and quality for auto-fit |
| Loss recovery | Reed-Solomon parity over GF(2⁶) (Base64) / GF(2¹⁴) (Compact) |
| Language | Vanilla HTML / CSS / JS |
| Accessibility | WAI-ARIA 1.2 compliant, full keyboard navigation & high-contrast focus rings |
| Dependencies | None — zero runtime and zero dev dependencies |
| Tooling | GitHub Actions CI + a plain-Node test suite (`test/`) |
| Runtime | Any modern browser (Chrome, Firefox, Safari, Edge) — served or opened straight from a saved file (`file://`), fully offline |

### Browser support

The core send/receive flow needs only `crypto.getRandomValues` (for session ids) and canvas WebP encoding (a browser that can't produce WebP falls back to JPEG automatically); password locking additionally needs `crypto.subtle` in a secure context, noted below. In practice that means any evergreen browser works:

| Browser | Minimum |
|---------|---------|
| Chrome / Edge | 79 |
| Firefox | 68 |
| Safari | 14 |

Password locking additionally needs a secure context (`https://` or a `file://` page) for `crypto.subtle`; on a plain `http://` page the password fields disable themselves and say why, while unencrypted send/receive still work. See [Security Notes](#security-notes).

---

## Security Notes

- **Password channel** — send the password through a *different* channel than the Carrier text, otherwise the lock adds nothing
- **Message limit** — pick your chat app from the **Chat app** dropdown (WhatsApp 60,000 · Telegram 4,096 · Slack 4,000 · Discord 2,000 · SMS 160 per GSM-7 segment); the choice is remembered and drives both the fit meter and the chunk size. **Custom…** takes any limit from 20 to 200,000 for an app not in the list — this one isn't remembered between visits
- **Integrity, not authenticity** — the CRC-32 on unlocked messages detects accidental damage. It is not a signature: anyone who can rewrite the text can recompute it. Use a password if you need to know the bytes came from the sender
- **Passphrase length** — both password fields cap at 128 characters and Carrier tells you when you hit it. The cap is deliberately fixed: raising it would mean a newer sender and an older receiver deriving different keys from the same passphrase
- **Secure context** — password locking needs `crypto.subtle`, so open the file directly or serve it over `https://`. A saved file opened straight from disk (`file://`) counts as a secure context, so locking works fully offline; only a plain `http://` page disables the password fields (they say why) — unencrypted send and receive still work there
- **Scope** — this is convenience privacy for everyday use, not a substitute for audited secure-messaging tools like Signal
- **Accessibility** — built with full keyboard accessibility, explicit ARIA role mappings and live announcements, and high-contrast, theme-specific focus rings across all actions. The theme toggle is keyboard-operable and labelled by the action it performs (the themes' AA contrast is covered under Features)

### Browser Privacy and Storage Isolation

Carrier is built with a zero-persistence privacy architecture:
- **No Remote Telemetry or Tracking:** Zero analytics, cookies, tracking pixels, or outbound beacons.
- **Strict Storage Isolation:** Passwords and unencrypted image buffers are processed strictly in volatile memory. Passphrases are never saved to `localStorage`, `sessionStorage`, or IndexedDB. Only non-sensitive UI preferences persist in `localStorage` — the quality and size settings, chat app, codec, recovery level, last-used tab, the chosen light/dark theme, and the learned per-app loss rate — never image data or passwords.
- **Volatile Teardown:** Clearing an image or starting over explicitly resets internal canvas buffers, revokes object URLs via `URL.revokeObjectURL()`, and scrubs active input fields.

### Content Security & Defense in Depth

- **Strict CSP Sandbox:** An inline `<meta http-equiv="Content-Security-Policy">` enforces `default-src 'none'`, `connect-src 'none'`, `base-uri 'none'`, and `form-action 'none'` — plus `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`, needed because the app's HTML, CSS and JS all ship as inline blocks in one file with nothing external to reference instead. Those two directives don't block inline script execution the way a nonce- or hash-based policy would, so XSS resistance here rests on never rendering attacker-controlled bytes as markup, not on the CSP forbidding inline code.
- **Zero Outbound Connections:** All network communication is blocked at the browser engine level; no analytics, fonts, CDNs, or telemetry can execute.
- **Controlled Image Pipeline:** Images are confined to the `data:` and `blob:` schemes (`img-src data: blob:`) — never `http(s):` or any other origin. This isn't a content-type restriction to SVG: the app's own apple-touch-icon already loads non-SVG content (`data:image/png`) through this exact directive. (The manifest is `data:application/manifest+json`, but that's the separate `manifest-src data:` directive, not this one.)

Found a vulnerability? See [SECURITY.md](SECURITY.md) for how to report it responsibly.

---

## Development

Nothing to install — `package.json` declares **no dependencies** (not even dev ones), and the build is plain Node. The shipped `index.html` is assembled from `src/` by a zero-dependency step:

```bash
npm run build            # or: node build.mjs — assemble src/ → index.html
npm run build:check      # fail if the committed index.html is out of sync with src/
```

**Edit `src/`, not `index.html`** — the JavaScript lives as ordered fragment files in `src/app/` (one per section, numbered `00..NN`) that the build concatenates in order, and `src/index.template.html` is the HTML/CSS shell; `index.html` is a committed build artifact (do not hand-edit it). This keeps the shipped app a single self-contained, offline, `file://`-runnable file while the source stays split for maintainability. The wire format (chunking, encryption, Reed-Solomon recovery, Compact encoding) is covered by a plain-Node test suite in `test/`:

```bash
npm test                 # rebuilds index.html (pretest), then runs the whole suite
node test/dense.mjs      # run a single suite while iterating on one area
```

Each `test/*.mjs` file is a standalone script (plain `node:assert`, no framework), so you can run any one of them directly by path. Requires **Node 18+** (the suite is ESM and uses `node:`-prefixed built-ins). CI runs Node 22, pinned in [`.nvmrc`](.nvmrc) — run `nvm use` to match it locally.

`node test/run.mjs` runs every other `test/*.mjs` suite (it skips itself) and exits non-zero on any failure. CI first runs `node build.mjs --check` (to prove `index.html` is in sync with `src/`), then the suite, automatically on pushes/PRs that touch `index.html`, `src/**`, `build.mjs`, `test/**`, or the workflow file itself (`.github/workflows/test.yml`); docs-only changes don't trigger a run, and pushing again before a run finishes cancels the superseded one instead of queuing both to completion.

The GitHub Actions used in CI are pinned by commit SHA (bumped manually when upstream releases). The workflow can also be run on demand from the repository's **Actions** tab (`workflow_dispatch`).

### Accessibility & Interaction Standards

Carrier maintains high-contrast `:focus-visible` keyboard outlines on all interactive controls, programmatic `aria-controls` bindings between buttons and their affected UI containers, `aria-describedby` associations for status notes, and immediate tactile press responses (`:active` scale transforms) across buttons and toggles.

---

## Reporting Issues

Found a bug or have a feature idea? [Open an issue](https://github.com/saibighnesh/Carrier/issues/new/choose) — the bug and feature templates will guide you. For **security vulnerabilities**, don't open a public issue; follow the private disclosure steps in [SECURITY.md](SECURITY.md).

---

## Contributing

Pull requests are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for setup instructions, commit conventions, and code style guidelines.

---

## License

MIT — see [LICENSE](LICENSE).
