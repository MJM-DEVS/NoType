# Overlay art

One of the overlay styles uses pictures: **Polly** (the cockatoo). The setup guide and the main window show the same bird. Everything around it is drawn in `electron/overlay.html`; the colors come from `electron/lib/overlay-look.js`.

**Radio** used pictures for its case until 3.6. It is drawn in CSS now, so that it fits AMOLED and Frosted Light. Its two renders are still here, unused.

| File in `electron/assets/overlay/` | Made by | From |
|---|---|---|
| `polly.webp`, `polly-tint.webp` | `polly.py` (needs ffmpeg) | three clips of four seconds |
| `radio-walnut.webp`, `radio-white.webp` (unused) | `radio.py` | one render per case |

The renders and clips were generated with AI models in December 2026: `nano-banana-3` for the stills, `muse/video-2-0` for the clips. They are about 10 MB and not in the repository. The scripts expect them in `source/`. NoType ships only the WebP files above.

## Radio

The walnut case came first. The white one is an edit of it that changes the material and nothing else, so one set of positions fits both.

1. *Product render of the front of a long, low vintage tube radio bar, seen perfectly straight on, orthographic. Eight times wider than tall. Cabinet of dark, fine-grained polished walnut with fully rounded ends and a thin aged brass trim line. Left end: one round tuning-eye tube window, a flat dark unlit glass disc in a brass ring. Middle: one very long recessed dial window of black smoked glass, completely empty. Right end: a recessed dark niche with exactly four identical clear glass nixie tubes, unlit. No text, no numbers, no logo, no knobs.* (8:1, 1K, transparent)
2. An edit that makes the four tubes about 1.6 times bigger and the dial window shorter.
3. An edit: *Keep the exact same object, shape, layout, proportions and position of every part. Change only the material of the cabinet.* White: satin lacquer in a cool off-white with petrol green enamelled trim.

## Polly

1. The still: *A small round cockatoo character, designer vinyl toy look with a matte finish, very simple clean shapes. Egg-shaped white body, a crest of four thick rounded feathers in bright mint green folded back on the head, tiny mint green wing tips, big glossy black eyes, a short thick curved charcoal beak that is closed. Three-quarter view turned toward the right. Must read clearly at the size of an icon.* (1:1, 1K, transparent)
2. The clips start from that still on flat magenta. Each prompt is a timeline, and each ends with *The camera is completely locked. The bird keeps exactly the same size, design, colors and lighting, and both feet stay on the same spot. The background stays one flat, uniform, pure magenta.*
   - `talk`: seconds 0 to 2 the beak opens and closes twice while the rest stays still, seconds 2 to 4 the crest rises into a fan.
   - `loud`: the same with the crest up, then the bird turns sad.
   - `think`: a blink and a tilted head, then happy eyes and lifted wings.

The mint parts are split off into `polly-tint.webp`. That is what lets the crest take any accent color.
