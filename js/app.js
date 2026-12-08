/**
 * Rubik's Cube 3D — UI: three.js renderer, orbit controls, animated face
 * turns (drag on the cube, buttons, or keyboard), scramble, and Kociemba
 * solve with step-by-step replay.
 *
 * State is the 54-char facelet string (U R F D L B), which is exactly the
 * format js/kociemba.js consumes. Every move is applied through the solver's
 * own move tables, so the rendered cube and the solver can never drift.
 * Turns are animated by re-parenting the affected layer onto a pivot and
 * rotating it; the state update happens when the animation lands.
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
  var bodies = [], bodyHome = [];
  for (var x = -1; x <= 1; x++) for (var y = -1; y <= 1; y++) for (var z = -1; z <= 1; z++) {
    var body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.set(x, y, z);
    cube.add(body);
    bodies.push(body);
    bodyHome.push(new THREE.Vector3(x, y, z));
  }

  // 54 stickers — colored quads sitting just proud of each cubie face.
  var STICKER = 0.82;
  var OFFSET = BODY / 2 + 0.02;
  var stickerGeo = new THREE.PlaneGeometry(STICKER, STICKER);
  var HEX = { U: 0xffffff, R: 0xc42a1e, F: 0x009a44, D: 0xffd500, L: 0xff5800, B: 0x0045ad };
  var stickers = [];
  for (var s = 0; s < 54; s++) stickers.push(new THREE.Mesh(stickerGeo, new THREE.MeshBasicMaterial({ color: 0xffffff })));

  function setStickerTransform(i) {
    var mesh = stickers[i], slot = SLOT[i], n = slot.normal;
    mesh.position.set(
      slot.pos[0] + n[0] * OFFSET,
      slot.pos[1] + n[1] * OFFSET,
      slot.pos[2] + n[2] * OFFSET
    );
    mesh.rotation.set(0, 0, 0);
    if (n[1] === 1) mesh.rotation.x = -Math.PI / 2;       // +Y (U)
    else if (n[1] === -1) mesh.rotation.x = Math.PI / 2;  // -Y (D)
    else if (n[0] === 1) mesh.rotation.y = Math.PI / 2;   // +X (R)
    else if (n[0] === -1) mesh.rotation.y = -Math.PI / 2; // -X (L)
    else if (n[2] === -1) mesh.rotation.y = Math.PI;      // -Z (B)
  }
  function rebuildStickers() {
    for (var i = 0; i < 54; i++) {
      var mesh = stickers[i];
      if (mesh.parent) mesh.parent.remove(mesh);
      setStickerTransform(i);
      mesh.material.color.setHex(HEX[facelets[i]]);
      cube.add(mesh);
    }
  }
  rebuildStickers();

  // ------------------------------------------------------------------
  // moves — state applied through the solver's move tables (ground truth)
  // ------------------------------------------------------------------
  var FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  var FACE_NORMAL = [
    new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, -1, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, -1)
  ];
  function moveLabel(m) {
    var face = Math.floor(m / 3), power = m % 3 + 1;
    return FACES[face] + (power === 1 ? '' : power === 2 ? '2' : '′');
  }
  function applyMoveState(m) {
    var cc = K.faceletsToCubieCube(facelets);
    var face = Math.floor(m / 3), power = m % 3 + 1;
    for (var k = 0; k < power; k++) cc.multiply(K.moveCube[face]);
    facelets = cc.toFacelets();
  }

  // ------------------------------------------------------------------
  // turn animation + queue
  // ------------------------------------------------------------------
  var pivot = new THREE.Object3D();
  cube.add(pivot);
  var anim = null, queue = [], queueCb = null;

  function beginAnim(m, dur) {
    var face = Math.floor(m / 3), power = m % 3 + 1;
    var n = FACE_NORMAL[face];
    var moved = [];
    for (var b = 0; b < bodies.length; b++)
      if (Math.round(bodies[b].position.dot(n)) === 1) { pivot.add(bodies[b]); moved.push(bodies[b]); }
    for (var i = 0; i < 54; i++) {
      var p = SLOT[i].pos;
      if (Math.round(p[0] * n.x + p[1] * n.y + p[2] * n.z) === 1) { pivot.add(stickers[i]); moved.push(stickers[i]); }
    }
    anim = {
      m: m, moved: moved,
      axis: n.clone(),
      total: -power * Math.PI / 2, // clockwise (power 1) = -90° about the outward normal
      start: performance.now(), dur: dur
    };
  }
  function finishAnim() {
    var q = new THREE.Quaternion().setFromAxisAngle(anim.axis, anim.total);
    for (var i = 0; i < anim.moved.length; i++) {
      var obj = anim.moved[i];
      if (obj.geometry === stickerGeo) {
        // sticker: transform gets rebuilt from the new state anyway
        pivot.remove(obj);
      } else {
        obj.position.applyQuaternion(q);
        obj.quaternion.identity();
        pivot.remove(obj);
        cube.add(obj);
      }
    }
    pivot.quaternion.identity();
    applyMoveState(anim.m);
    anim = null;
    rebuildStickers();
    pump();
  }
  function pump() {
    if (anim) return;
    if (!queue.length) {
      var cb = queueCb; queueCb = null;
      if (cb) cb();
      return;
    }
    var item = queue.shift();
    beginAnim(item.m, item.dur);
  }
  function enqueue(m, dur) { queue.push({ m: m, dur: dur }); pump(); }
  function stopQueue() {
    while (anim) finishAnim();
    queue.length = 0;
    queueCb = null;
  }

  // ------------------------------------------------------------------
  // pointer: drag on the cube turns that face's layer; drag elsewhere orbits
  // ------------------------------------------------------------------
  var ray = new THREE.Raycaster();
  var ndc = new THREE.Vector2();
  var ptr = { mode: null, x0: 0, y0: 0, hit: null };
  var el = renderer.domElement;

  function orbit(dx, dy) {
    var qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx);
    var qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy);
    cube.quaternion.premultiply(qy).premultiply(qx);
  }
  function raycastFace(cx, cy) {
    var r = el.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    var hits = ray.intersectObjects(bodies, false);
    if (!hits.length) return null;
    var hit = hits[0];
    var nWorld = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
    // round to a face axis in cube-local space (orbit rotates the cube)
    var nLocal = nWorld.clone().applyQuaternion(cube.quaternion.clone().invert());
    var ax = [0, 0, 0], c = [nLocal.x, nLocal.y, nLocal.z];
    var ai = c.findIndex ? c.findIndex(function (v) { return Math.abs(v) > 0.9; }) : -1;
    if (ai < 0) return null;
    ax[ai] = c[ai] > 0 ? 1 : -1;
    var faceIdx = -1;
    for (var fi = 0; fi < 6; fi++) {
      var n = FACE_NORMAL[fi];
      if (n.x === ax[0] && n.y === ax[1] && n.z === ax[2]) { faceIdx = fi; break; }
    }
    if (faceIdx < 0) return null;
    return { face: faceIdx, nWorld: nWorld, point: hit.point.clone() };
  }
  el.addEventListener('pointerdown', function (e) {
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
    ptr.x0 = e.clientX; ptr.y0 = e.clientY;
    ptr.hit = raycastFace(e.clientX, e.clientY);
    ptr.mode = ptr.hit ? 'turn' : 'orbit';
  });
  el.addEventListener('pointermove', function (e) {
    if (!ptr.mode) return;
    if (ptr.mode === 'orbit') {
      orbit((e.clientX - ptr.x0) * 0.008, (e.clientY - ptr.y0) * 0.008);
      ptr.x0 = e.clientX; ptr.y0 = e.clientY;
      return;
    }
    if (ptr.mode !== 'turn') return;
    var dx = e.clientX - ptr.x0, dy = e.clientY - ptr.y0;
    if (Math.abs(dx) + Math.abs(dy) < 18) return;
    // Screen drag -> world tangent velocity, then signed rotation about the
    // grabbed face's normal: v = ω (n × p)  =>  ω sign = sign(v · (n × p)).
    var right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    var up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    var v = right.multiplyScalar(dx).add(up.multiplyScalar(-dy));
    var w = v.dot(new THREE.Vector3().crossVectors(ptr.hit.nWorld, ptr.hit.point));
    var m = ptr.hit.face * 3 + (w < 0 ? 0 : 2); // clockwise about outward normal = power 1
    ptr.mode = 'turned';
    stopPlay();
    enqueue(m, 160);
    solutionEl.textContent = '';
    setStatus('Turned ' + moveLabel(m) + '.');
  });
  el.addEventListener('pointerup', function (e) {
    try { el.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
    ptr.mode = null; ptr.hit = null;
  });
  el.addEventListener('pointercancel', function () { ptr.mode = null; ptr.hit = null; });

  function resize() {
    var w = container.clientWidth, h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  window.addEventListener('resize', resize);

  (function animate() {
    requestAnimationFrame(animate);
    if (anim) {
      var t = Math.min(1, (performance.now() - anim.start) / anim.dur);
      var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // easeInOutQuad
      pivot.quaternion.setFromAxisAngle(anim.axis, anim.total * e);
      if (t >= 1) finishAnim();
    }
    renderer.render(scene, camera);
  })();

  // ------------------------------------------------------------------
  // UI state
  // ------------------------------------------------------------------
  var statusEl = document.getElementById('status');
  var solutionEl = document.getElementById('solution');
  function setStatus(t) { statusEl.textContent = t; }
  function setBusy(d) {
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].disabled = d;
  }
  function stopPlay() { stopQueue(); }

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
    solutionEl.textContent = '';
    setStatus('Scrambling…');
    for (var i = 0; i < moves.length; i++) enqueue(moves[i], 70);
    queueCb = function () { setStatus('Scrambled (' + moves.length + ' moves). Hit Solve.'); };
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
      for (var i = 0; i < r.moves.length; i++) enqueue(r.moves[i], 120);
      queueCb = function () { setStatus('Solved! (' + r.moves.length + ' moves)'); };
    }, 30);
  }

  function reset() {
    stopPlay();
    facelets = SOLVED;
    for (var i = 0; i < bodies.length; i++) {
      bodies[i].position.copy(bodyHome[i]);
      bodies[i].quaternion.identity();
    }
    rebuildStickers();
    solutionEl.textContent = '';
    setStatus('Reset to solved.');
  }

  document.getElementById('btn-scramble').addEventListener('click', scramble);
  document.getElementById('btn-solve').addEventListener('click', solve);
  document.getElementById('btn-reset').addEventListener('click', reset);

  // Debug/test hook: exposes live cube state for verification.
  window.RubixApp = {
    get facelets() { return facelets; },
    K: K, SOLVED: SOLVED,
    get cubeQuaternion() { return cube.quaternion.toArray(); },
    get busy() { return !!anim || queue.length > 0; },
  };

  function manualMove(m, label) {
    stopPlay();
    enqueue(m, 160);
    solutionEl.textContent = '';
    setStatus('Applied ' + label + '.');
  }
  var moveBtns = document.querySelectorAll('#moves button');
  for (var b = 0; b < moveBtns.length; b++) {
    (function (btn) {
      btn.addEventListener('click', function () {
        manualMove(parseInt(btn.getAttribute('data-m'), 10), btn.textContent.trim());
      });
    })(moveBtns[b]);
  }

  // Keyboard: U R F D L B turn that face; hold Shift for the prime turn.
  window.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var idx = 'urfdlb'.indexOf(e.key.toLowerCase());
    if (idx < 0) return;
    manualMove(idx * 3 + (e.shiftKey ? 2 : 0), moveLabel(idx * 3 + (e.shiftKey ? 2 : 0)));
  });

  // Pre-build the solver's pruning tables so the first Solve is instant.
  setTimeout(function () {
    try { K.solve(SOLVED); setStatus('Ready — scramble, solve, or turn faces.'); }
    catch (e) { setStatus('Solver init failed: ' + (e && e.message ? e.message : e)); }
  }, 60);
})();