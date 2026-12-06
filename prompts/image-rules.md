# Image rules

Rules learned from rejected renders. `/api/generate` appends the ones that apply to every image prompt (`lib/imageRules.js`). A rule ending in `(when: word, word)` applies only when the prompt mentions one of those words; a rule without it always applies. One rule per line starting with `- `. Edit or delete lines freely; the next render picks up the change.

- Chair, bench, stool, ottoman, and sofa seats stay empty: no pillows, throws, books, trays, vases, or decor objects resting on a seat, cushion, or arm. Decor goes on tables, consoles, shelves, or the floor. The one exception is a pillow that is itself a featured product, which sits on the seat alone. (when: chair, bench, stool, ottoman, sofa)
