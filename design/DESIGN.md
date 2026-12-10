# LinkedIn Coach: "Signal" design language

**Claude Design system:** https://claude.ai/artifact/ELQWT1qFatuBEJ9fW1jH9F (tokens, type, components with live previews, voice guide)

**The app is a small, precise instrument for meeting people.** It's drawn like hardware: an aluminium body, modules on a grid, a black LCD where the coach speaks, keys you press, and one signal-orange function key. Inspired by the *approach* of industrial design such as Teenage Engineering's. We don't use their name, logos, product shapes or fonts.

## Files

| File | What |
|---|---|
| `design/tokens.json` | Source of truth: colours (Aluminium + Screen themes), type, spacing, radius |
| `static/theme.css` | Tokens as CSS variables, plus the restyle of every class in `styles.css`. Loaded after `styles.css` |
| `design/preview.html` | Every restyled part on one page, with sample copy in the right voice |
| `static/fonts/` | Font files go here (see Fonts) |

`styles.css` stays as it is. New code should use the `--lc-*` tokens.

## Colour

| Token | Value | Use |
|---|---|---|
| `--lc-surface` | `#ecebe6` | The aluminium body (page) |
| `--lc-panel` | `#e0dfd9` | Module plates: map, cards, the pressed state |
| `--lc-key` | `#f7f7f4` | Raised key faces: buttons, inputs, list rows |
| `--lc-ink` | `#111111` | Every outline and letter (15.9:1) |
| `--lc-signal` | `#ff5f00` | **One per screen**: the primary key, you on the map, the live LED, the score gain |
| `--lc-on-signal` | `#111111` | Text on orange (6.2:1) |
| `--lc-signal-ink` | `#b83f00` | Orange text on aluminium (4.7:1) |
| `--lc-screen` | `#0e0e0e` | The LCD: coach question, best score, "in common" box, toasts |
| `--lc-intent-*` | red / blue / purple / green | LEDs for H hiring, J job, P partner, N networking |

**Why orange, not acid lime:**
- It's Munich's colour: the Tucherpark headline orange `#ff5f00`.
- It's the classic hardware function-key colour, so it reads as "press me".
- It works on both the aluminium body and the black screen.
- It's reserved for *you* and the one action, so it never competes with the intents.

For the black device, set `<html data-theme="dark">` (Screen theme).

## Type

| Face | Use |
|---|---|
| **Geist** | Headlines (lowercase, −0.05em, leading 0.92, ending with a full stop), the coach's question, the interface |
| **Geist Mono** | UPPERCASE labels, section indexes (`01 PROFILE`), metadata, units. The only uppercase in the app |
| **Doto** | Dot-matrix numerals: scores (`084`), ranks (`01`) |

## Shape

- Keys have a 10px corner, a 1px black outline and a **3px bottom edge** that collapses when pressed (`translateY(2px)`). No shadows.
- Modules and the screen have an 18px corner. Knobs, LEDs and map dots are circles. No pills.
- Each section opens with a mono index on a 1px rule: `<div class="lc-index"><span>01</span><span>profile</span></div>`.

## Voice

Terse, lowercase, precise and honest. Numbers do the talking.

| Write | Not |
|---|---|
| “02 questions. 03 people. 00 small talk.” | “Unlock your networking potential!” |
| “084 for bike mechanic at bikeco. +12 from your new headline.” | “Your profile is looking great!” |
| “suggestion. check it before you paste it into linkedin.” | “Perfect profile, guaranteed.” |
| “accept / ignore” · “you can skip this.” | Changes that apply themselves |
| “we read your own profile only, after you say yes. deleted 24 h after the event.” | Consent in small print |
| “anna is hiring. start with the e-bike service she is growing.” | “Top targets” |

Mechanics:
- Lowercase for headlines, keys and the coach. UPPERCASE only in mono labels.
- Zero-pad counts (`042 PEOPLE`, `084`).
- No exclamation marks and no emoji. **Swap the intent emoji in the markup for letters H / J / P / N**: CSS can't do that for you.
- The coach runs on OpenAI (SPEC.md), so don't call it "Claude" or write "powered by Claude".

## Fonts

All three faces are SIL OFL. Download them from fonts.google.com and convert to woff2 if needed. Save them in `static/fonts/` as:
- `Geist-Variable.woff2`
- `GeistMono-Variable.woff2`
- `Doto-Variable.woff2`

`theme.css` doesn't load the Google Fonts CDN, because German courts have ruled that remote Google Fonts leaks visitors' IP addresses. Until the files are in place, the page falls back to Helvetica Neue / Arial and the system mono.

## Changing a token

1. Edit `design/tokens.json`.
2. Mirror the value in `static/theme.css` (`:root`, or `[data-theme="dark"]`).
3. Check `design/preview.html`. Text needs 4.5:1 contrast, or 3:1 at 24px and up.
4. Update the Claude Design system so everyone sees the same values.
