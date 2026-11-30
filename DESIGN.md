# Khata Voice — DESIGN.md

Reference quality: Rythea / Lisso style product polish, adapted for a kirana counter.

## Theme

Soft warm atmosphere (Magnific backdrop), frosted glass surfaces, soft shadows, large rounded cards.
One saffron accent on Speak. Manrope + Noto Telugu/Devanagari.

## Top bar

Sticky frosted `#appBar` **on by default**.
- Language select in center pill
- “On device” chip + hide control
- `#hideAppBar` / `#showAppBar` toggle, persisted as `kv-appbar` (`on`|`off`)

## Layout

1. Frosted top bar (hideable)
2. Hero + today’s stats
3. **Live video stage (default on)** — selling point; floating dock: Speak / Camera / Blur
4. Voice card + ledger below
5. Confirm as centered modal sheet

## Video

- Starts automatically on load (`toggleCamera()` in `init`)
- Blur toggle (`#blurToggle`) applies `.is-blurred` to `#stage` (CSS blur on `<video>`), persisted as `kv-blur`

## Rules

Preserve element IDs / JS class hooks. Tap ≥48px. Reduced-motion + forced-colors.
