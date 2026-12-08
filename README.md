# Rubik's Cube 3D

A 3D Rubik's Cube solver and scrambler that runs entirely in the browser.

- **Solver:** Herbert Kociemba's two-phase algorithm (IDA\* search) — solves any
  reachable scramble, typically in ~18–22 moves.
- **Scrambler:** random 25-move scrambles.
  face turns are animated; drag on the cube to turn that face's layer, drag the
  background to orbit, or use buttons / keyboard (U R F D L B, Shift for ′).

No build step, no server-side code — just static files.

**Play it:** https://tedris.github.io/rubix-3d/