# Image rules

Rules learned from rejected renders. `/api/generate` appends the ones that apply to every image prompt (`lib/imageRules.js`). A rule ending in `(when: word, word)` applies only when the prompt mentions one of those words; a rule without it always applies. One rule per line starting with `- `. Edit or delete lines freely; the next render picks up the change.

- Chair, bench, stool, ottoman, and sofa seats stay empty: no pillows, throws, books, trays, vases, or decor objects resting on a seat, cushion, or arm. Decor goes on tables, consoles, shelves, or the floor. The one exception is a pillow that is itself a featured product, which sits on the seat alone. (when: chair, bench, stool, ottoman, sofa)
- Windows look real: frames and bars have thickness and depth, set back in a wall opening with a sill, and the view outside stays visible, brighter than the room but never a blank white glow. (when: window)
- Each featured product appears exactly once. Never add a second copy or a near-copy of a featured product to hold decor or a signature detail; use the architecture, the floor, or a clearly different piece instead.
- Small tabletop decor (bowls, trays, vases, candle holders, boxes, sculptures under about 30 inches tall) sits on a table, console, shelf, or bench, never directly on the floor. Only tall floor vases, baskets, and plants or trees stand on the floor. (when: bowl, tray, vase, candle, box, container, sculpture)
- Seating is arranged the way people really place it: a chair sits beside a table, against a wall, or angled toward the other seating, facing into the room. Never park a chair in front of a sofa, banquette, or bench, with its back to it, or facing a corner or a wall. (when: chair, armchair)
- Trays lie flat on the surface they sit on, never propped upright or leaned against a wall like a plate or a picture. (when: tray)
