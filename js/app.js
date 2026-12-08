/**
 * Rubik's Cube 3D — UI: three.js renderer, orbit controls, manual moves,
 * scramble, and Kociemba solve (with step-by-step replay).
 *
 * State is the 54-char facelet string (U R F D L B), which is exactly the
 * format js/kociemba.js consumes. Every move is applied through the solver's
 * own move tables, so the rendered cube and the solver can never drift.
 */
'use strict';
(function () {
  if (typeof THREE === 'undefined' || typeof Kociemba === 'undefined') {
    document.getElementById('status').textContent =
      'Failed to load three.js / solver.';
    return;
  }
  var K = Kociemba;
  var SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
  var facelets = SOLVED;

  // ------------------------------------------------------------------
  // facelet index -> 3D slot (cubie position + outward normal).
  // Derived from the solver's own corner/edge facelet tables, so the
  // rendered layout is guaranteed consistent with the solver's convention.
  // ------------------------------------------------------------------
  var CORNER_POS = [
    [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
    [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]
  ]; // URF UFL ULB UBR DFR DLF DBL DRB
  var EDGE_POS = [
    [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
    [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
    [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]
  ]; // UR UF UL UB DR DF DL DB FR FL BL BR
  var CENTER_POS = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
  var CENTER_FACELET = { U: 4, R: 13, F: 22, D: 31, L: 40, B: 49 };
  var NORMALS = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
  function faceOf(f) { return f < 9 ? 'U' : f < 18 ? 'R' : f < 27 ? 'F' : f < 36 ? 'D' : f < 45 ? 'L' : 'B'; }

  var SLOT = [];
  for (var f = 0; f < 54; f++) {
    var face = faceOf(f), nrm = NORMALS[face], pos = null;
    for (var i = 0; i < 8; i++) if (K.cornerFacelet[i].indexOf(f) >= 0) { pos = CORNER_POS[i]; break; }
    if (!pos) for (var j = 0; j < 12; j++) if (K.edgeFacelet[j].indexOf(f) >= 0) { pos = EDGE_POS[j]; break; }
    if (!pos) for (var ck in CENTER_FACELET) if (CENTER_FACELET[ck] === f) { pos = CENTER_POS[ck]; break; }
    SLOT[f] = { pos: pos, normal: nrm };
  }

  // ------------------------------------------------------------------
  // three.js scene
  // ------------------------------------------------------------------
  var container = document.getElementById('scene');
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11131c);
  var camera = new THREE.PerspectiveCamera(40, container.clientWidth / container.clientHeight, 0.1, 100);
  camera.position.set(5.0, 4.2, 6.2);
  camera.lookAt(0, 0, 0);
  var renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight(0xffffff, 0.85));
  var key = new THREE.DirectionalLight(0xffffff, 0.5);
  key.position.set(6, 10, 8);
  scene.add(key);
  var fill = new THREE.DirectionalLight(0xffffff, 0.2);
  fill.position.set(-6, -3, -8);
  scene.add(fill);

  var cube = new THREE.Group();
  scene.add(cube);

  // 27 cubie bodies (26 visible + hidden core) — dark plastic.
  var BODY = 0.96;
  var bodyGeo = new THREE.BoxGeometry(BODY, BODY, BODY);
  var bodyMat = new THREE.MeshLambertMaterial({ color: 0x0b0b0e });
  for (var x = -1; x <= 1; x++) for (var y = -1; y <= 1; y++) for (var z = -1; z <= 1; z++) {
    var body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.set(x, y, z);
    cube.add(body);
  }

  // 54 stickers — colored quads sitting just proud of each cubie face.
  var STICKER = 0.82;
  var OFFSET = BODY / 2 + 0.02;
  var stickerGeo = new THREE.PlaneGeometry(STICKER, STICKER);
  var HEX = { U: 0xffffff, R: 0xc42a1e, F: 0x009a44, D: 0xffd500, L: 0xff5800, B: 0x0045ad };
  var stickers = [];
  for (var s = 0; s < 54; s++) {
    var slot = SLOT[s];
    var mat = new THREE.MeshBasicMaterial({ color: HEX[faceOf(s)] });
    var mesh = new THREE.Mesh(stickerGeo, mat);
    mesh.position.set(
      slot.pos[0] + slot.normal[0] * OFFSET,
      slot.pos[1] + slot.normal[1] * OFFSET,
      slot.pos[2] + slot.normal[2] * OFFSET
    );
    var n = slot.normal;
    if (n[1] === 1) mesh.rotation.x = -Math.PI / 2;       // +Y (U)
    else if (n[1] === -1) mesh.rotation.x = Math.PI / 2;  // -Y (D)
    else if (n[0] === 1) mesh.rotation.y = Math.PI / 2;   // +X (R)
    else if (n[0] === -1) mesh.rotation.y = -Math.PI / 2; // -X (L)
    else if (n[2] === -1) mesh.rotation.y = Math.PI;      // -Z (B)
    cube.add(mesh);
    stickers[s] = mesh;
  }

  function recolor() {
    for (var i = 0; i < 54; i++) stickers[i].material.color.setHex(HEX[facelets[i]]);
  }
  recolor();

  // ------------------------------------------------------------------
  // orbit (drag to rotate the whole cube)
  // ------------------------------------------------------------------
  var dragging = false, px = 0, py = 0;
  function orbit(dx, dy) {
    var qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx);
    var qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy);
    cube.quaternion.premultiply(qy).premultiply(qx);
  }
  var el = renderer.domElement;
  el.addEventListener('mousedown', function (e) { dragging = true; px = e.clientX; py = e.clientY; });
  window.addEventListener('mousemove', function (e) {
    if (!dragging) return;
    orbit((e.clientX - px) * 0.008, (e.clientY - py) * 0.008);
    px = e.clientX; py = e.clientY;
  });
  window.addEventListener('mouseup', function () { dragging = false; });
  el.addEventListener('touchstart', function (e) {
    if (e.touches.length === 1) { dragging = true; px = e.touches[0].clientX; py = e.touches[0].clientY; }
  }, { passive: true });
  el.addEventListener('touchmove', function (e) {
    if (dragging && e.touches.length === 1) {
      orbit((e.touches[0].clientX - px) * 0.008, (e.touches[0].clientY - py) * 0.008);
      px = e.touches[0].clientX; py = e.touches[0].clientY;
    }
  }, { passive: true });
  el.addEventListener('touchend', function () { dragging = false; });

  function resize() {
    var w = container.clientWidth, h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  window.addEventListener('resize', resize);

  (function animate() {
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
  })();

  // ------------------------------------------------------------------
  // moves — applied through the solver's move tables (ground truth)
  // ------------------------------------------------------------------
  function applyMove(m) {
    var cc = K.faceletsToCubieCube(facelets);
    var face = Math.floor(m / 3), power = m % 3 + 1;
    for (var k = 0; k < power; k++) cc.multiply(K.moveCube[face]);
    facelets = cc.toFacelets();
    recolor();
  }

  // ------------------------------------------------------------------
  // UI state
  // ------------------------------------------------------------------
  var statusEl = document.getElementById('status');
  var solutionEl = document.getElementById('solution');
  var playTimer = null;
  function setStatus(t) { statusEl.textContent = t; }
  function stopPlay() { if (playTimer) { clearInterval(playTimer); playTimer = null; } }
  function setBusy(d) {
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].disabled = d;
  }

  function scramble() {
    stopPlay();
    var moves = [], prev = -1;
    while (moves.length < 25) {
      var m = Math.floor(Math.random() * 18);
      var face = Math.floor(m / 3);
      if (face === prev) continue; // no two turns of the same face in a row
      prev = face;
      moves.push(m);
    }
    for (var i = 0; i < moves.length; i++) applyMove(moves[i]);
    solutionEl.textContent = '';
    setStatus('Scrambled (' + moves.length + ' moves). Hit Solve.');
  }

  function solve() {
    stopPlay();
    setStatus('Solving…');
    setBusy(true);
    // Yield a frame so the "Solving…" status paints before the solver blocks.
    setTimeout(function () {
      var r;
      try {
        r = K.solve(facelets, { timeoutMs: 20000 });
      } catch (e) {
        setBusy(false);
        setStatus('Solver error: ' + (e && e.message ? e.message : e));
        return;
      }
      setBusy(false);
      if (r.error) { setStatus('Could not solve: ' + r.error); return; }
      if (r.moves.length === 0) { setStatus('Already solved.'); solutionEl.textContent = ''; return; }
      solutionEl.textContent = r.text;
      setStatus('Solved in ' + r.moves.length + ' moves — replaying…');
      var i = 0;
      playTimer = setInterval(function () {
        if (i >= r.moves.length) {
          stopPlay();
          setStatus('Solved! (' + r.moves.length + ' moves)');
          return;
        }
        applyMove(r.moves[i]);
        i++;
      }, 170);
    }, 30);
  }

  function reset() {
    stopPlay();
    facelets = SOLVED;
    recolor();
    solutionEl.textContent = '';
    setStatus('Reset to solved.');
  }

  document.getElementById('btn-scramble').addEventListener('click', scramble);
  document.getElementById('btn-solve').addEventListener('click', solve);
  document.getElementById('btn-reset').addEventListener('click', reset);

  // Debug/test hook: exposes live cube state for verification.
  window.RubixApp = { get facelets() { return facelets; }, K: K, SOLVED: SOLVED };

  var moveBtns = document.querySelectorAll('#moves button');
  for (var b = 0; b < moveBtns.length; b++) {
    (function (btn) {
      btn.addEventListener('click', function () {
        stopPlay();
        applyMove(parseInt(btn.getAttribute('data-m'), 10));
        solutionEl.textContent = '';
        setStatus('Applied ' + btn.textContent.trim() + '.');
      });
    })(moveBtns[b]);
  }

  // Pre-build the solver's pruning tables so the first Solve is instant.
  setTimeout(function () {
    try { K.solve(SOLVED); setStatus('Ready — scramble, solve, or turn faces.'); }
    catch (e) { setStatus('Solver init failed: ' + (e && e.message ? e.message : e)); }
  }, 60);
})();